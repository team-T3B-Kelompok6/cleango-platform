import { clarification, policyUnavailable, replyFromCatalog } from './chatbot-catalog.js';
import { findFaq, listPublishedFaqs } from '../faq/faq.model.js';
import { countChatOrders, findChatOrder, listChatOrders } from './chatbot.model.js';
import type { ChatOrder } from '../../types/chatbot-knowledge.js';
import { orderCollectionIntent, orderDetailFields, orderGroupLabels, orderPosition } from './chatbot-order-intent.js';
import { askGroq, minimizeChatText, type ChatSource } from './groq-chat.js';
import { getEnv } from '../../config/env.js';
import { getCustomerTrackingSnapshot } from '../tracking/tracking.controller.js';
import { estimateWorkCompletion } from '../../lib/work-estimate.js';
import {
  chatSearchText,
  chatTokens,
  isOffTopicChat,
  normalizeChatText,
  smallTalkReply,
} from './chatbot-text.js';
import {
  chatCapabilities,
  chatSafetyReply,
  knowledgeFor,
  pendingOrderReply,
  paymentMethodGuide,
  offTopicReply,
  policyTopicsFor,
  publicSupportFor,
} from './chatbot-knowledge.js';

export interface ChatInput {
  message: string;
  history: { role: 'user' | 'assistant'; content: string }[];
  orderReference?: string;
  faqIds?: string[];
}
export interface ChatReply {
  answer: string;
  faqChoices?: { id: string; question: string }[];
  faqNextPage?: number;
  source: 'groq' | 'faq' | 'order' | 'support';
  sources: { id: string; title: string }[];
  model: string | null;
  usage: { promptTokens: number; completionTokens: number } | null;
  attempts: number;
  latencyMs: number;
}
const help =
  'Informasi tersebut belum tersedia. Silakan buka Pusat Bantuan atau hubungi admin melalui aplikasi CleanGo.';
const orderStatus: Record<string, string> = {
  awaiting_payment: 'Menunggu pembayaran',
  confirmed: 'Dikonfirmasi',
  assigned: 'Ditugaskan, menunggu cleaner berangkat',
  departed: 'Ditugaskan & Berangkat',
  en_route: 'Cleaner dalam perjalanan',
  in_progress: 'Sedang dikerjakan',
  completed: 'Selesai',
  cancelled: 'Dibatalkan',
  rescheduled: 'Dijadwalkan ulang',
};
const paymentStatus: Record<string, string> = {
  pending: 'Menunggu pembayaran',
  paid: 'Lunas',
  failed: 'Gagal',
  expired: 'Kedaluwarsa',
  refunded: 'Dikembalikan',
};
const jakartaDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Jakarta',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const jakartaTime = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const rupiah = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

function formatAnswer(value: string): string {
  const formatted = value.replace(/\r\n?/g, '\n')
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return formatted.split('\n\n').flatMap((paragraph) => {
    if (paragraph.length < 250 || paragraph.includes('\n')) return [paragraph];
    const lines: string[] = [];
    let chunk = '';
    for (const sentence of paragraph.split(/(?<=[.!?])\s+(?=\p{Lu})/u)) {
      if (chunk.length >= 140) {
        lines.push(chunk);
        chunk = '';
      }
      chunk = chunk ? `${chunk} ${sentence}` : sentence;
    }
    return [...lines, chunk];
  }).join('\n\n');
}

function orderDetails(order: ChatOrder, fields: ReturnType<typeof orderDetailFields>) {
  const heading = `Pesanan ${order.bookingCode} · ${normalizeChatText(order.service)}`;
  const status = `Status: ${orderStatusLabel(order)}`;
  const schedule = `Jadwal: ${order.date}, ${order.time} WIB`;
  const payment = `Pembayaran: ${paymentLabel(order)}`;
  const result = [heading, [status, schedule, payment].join('\n')];
  if (fields.full || fields.price || fields.payment) {
    const charges = [
      ['Harga layanan', order.servicePrice],
      ['Biaya aplikasi', order.platformFee],
      ['Potongan', order.discountAmount],
      ['Total pesanan', order.totalAmount],
    ] as const;
    const shown = charges.flatMap(([label, amount]) =>
      typeof amount === 'number' && Number.isFinite(amount) && amount >= 0
        ? [`${label}: ${rupiah.format(amount)}`]
        : [],
    );
    if (shown.length) result.push(shown.join('\n'));
    else if (fields.price) result.push('Rincian biaya belum tercatat. Cek detail pesanan di aplikasi.');
    if (fields.payment && order.paymentMethod === 'qris' && order.paymentStatus !== 'paid')
      result.push('Cek transaksi dari detail pesanan sebelum mencoba membayar lagi.');
  }
  if (fields.full || fields.cleaner || fields.work) {
    const info: string[] = [];
    if (order.cleanerName || fields.cleaner)
      info.push(order.cleanerName ? `Cleaner: ${normalizeChatText(order.cleanerName)}` : 'Cleaner belum tercatat pada pesanan ini.');
    const minutes = order.serviceDurationMinutes;
    if (typeof minutes === 'number' && minutes > 0) info.push(`Durasi layanan: ${minutes} menit`);
    const estimated = order.status === 'in_progress'
      ? estimateWorkCompletion(order.startedAtMs, minutes)
      : null;
    if (estimated) {
      const date = new Date(estimated);
      info.push(`Perkiraan selesai: ${jakartaDate.format(date)}, ${jakartaTime.format(date)} WIB`);
    } else if (fields.work && ['confirmed', 'assigned', 'departed', 'en_route', 'in_progress'].includes(order.status)) {
      info.push('Perkiraan jam selesai tersedia setelah waktu mulai dan durasi pengerjaan tercatat.');
    } else if (fields.work && !minutes) {
      info.push('Durasi layanan belum tercatat.');
    }
    if (info.length) result.push(info.join('\n'));
  }
  return result.join('\n\n');
}

// Tunai tidak menunggu transfer; status pending berarti dibayar di lokasi.
function paymentLabel(order: ChatOrder): string {
  const status = order.paymentStatus ?? '';
  const isCash = order.paymentMethod === 'cash';
  if (isCash) {
    if (status === 'paid') return 'Lunas (tunai)';
    if (status === 'pending' || status === '') return 'Tunai, dibayar di lokasi';
  }
  const label = paymentStatus[status] ?? 'Belum tercatat';
  return order.paymentMethod === 'qris' ? `QRIS, ${label}` : label;
}

// awaiting_payment pada pesanan tunai bukan tunggakan; ubah labelnya.
function orderStatusLabel(order: ChatOrder): string {
  if (order.status === 'awaiting_payment') {
    if (order.paymentStatus === 'paid') return 'Menunggu pembaruan konfirmasi pesanan';
    if (order.paymentMethod === 'cash') return 'Dijadwalkan, bayar tunai di lokasi';
    if (order.paymentStatus === 'expired') return 'Pembayaran kedaluwarsa';
  }
  if (order.status === 'confirmed' && order.date > jakartaDate.format()) {
    return 'Dikonfirmasi (booking terjadwal)';
  }
  return orderStatus[order.status] ?? 'Belum tersedia';
}
const tokens = chatTokens;
export function orderReferenceIn(value: string): string | undefined {
  const reference = value.match(
      /(?:pesanan|order|booking|reservasi)(?:\s*(?:nomor|kode|id|#))*\s*[:#]?\s*([a-z]{1,12}[-/]\d[\w-]*|\d{1,18})\b/i,
    )?.[1];
  return reference && !/^ke-\d+$/i.test(reference)
    ? reference
    : value.match(/\b(?:CL|CG|INV|BOOK)-\d[\w-]*\b/i)?.[0];
}

// Menu numbering belongs to the displayed IDs, never the latest database order.
async function handleFaqFlow(
  originalQuestion: string,
  input: ChatInput,
  reply: (answer: string, source?: ChatReply['source'], sources?: ChatSource[]) => ChatReply,
): Promise<ChatReply | undefined> {
  const faqMenu = /^faq(?:\s+halaman\s+(\d+))?[?!. ]*$/i.exec(originalQuestion);
  const faqNumber = /^-?\d+(?:\.\d+)?$/.test(originalQuestion);
  if (!input.orderReference && (faqMenu || faqNumber || /^faq lainnya$/i.test(originalQuestion))) {
    const faqIds = input.faqIds ?? [];
    if (faqNumber && !faqIds.length)
      return reply('Buka FAQ terlebih dahulu, lalu ketik nomor dari daftar yang ditampilkan.');
    const index = Number(originalQuestion) - 1;
    if (faqNumber && (!Number.isInteger(index) || index < 0 || index >= faqIds.length))
      return reply(`Nomor di luar daftar FAQ. Pilih 1–${faqIds.length}, atau buka FAQ kembali.`);
    if (!getEnv().CHATBOT_DATABASE_ENABLED)
      return reply('FAQ resmi belum terhubung ke Boo. Silakan buka Pusat Bantuan atau coba lagi nanti.');
    if (!faqMenu && !faqNumber)
      return reply('Buka FAQ kembali untuk melihat daftar terbaru.');
    try {
      if (faqNumber) {
        const faq = await findFaq(Number(faqIds[index]));
        return faq?.published
          ? reply(faq.answer, 'faq', [{ id: `faq:${faq.id}`, title: faq.question, text: faq.answer }])
          : reply('FAQ pilihan tidak tersedia lagi. Buka FAQ untuk melihat daftar terbaru.');
      }
      const faqs = (await listPublishedFaqs()).filter((faq) => faq.published);
      if (!faqs.length) return reply('Belum ada FAQ yang dipublikasikan. Silakan buka Pusat Bantuan.');
      const page = Number(faqMenu![1] ?? 1);
      if (!Number.isSafeInteger(page) || page < 1 || page > Math.ceil(faqs.length / 5))
        return reply('Halaman FAQ tidak tersedia. Ketik FAQ untuk membuka daftar terbaru.');
      const choices = faqs.slice((page - 1) * 5, page * 5).map(({ id, question }) => ({ id, question }));
      const nextPage = page * 5 < faqs.length ? page + 1 : undefined;
      return {
        ...reply(`FAQ — halaman ${page}\n${choices.map((faq, i) => `${i + 1}. ${faq.question}`).join('\n')}\n\nKetik nomor 1–${choices.length} untuk membaca jawaban.${nextPage ? ` Ketik FAQ halaman ${nextPage} untuk FAQ lainnya.` : ''}`, 'faq'),
        faqChoices: choices,
        ...(nextPage ? { faqNextPage: nextPage } : {}),
      };
    } catch {
      return reply('FAQ resmi sedang tidak dapat dihubungi. Coba lagi nanti atau buka Pusat Bantuan.');
    }
  }
  return undefined;
}

export async function replyToChat(
  input: ChatInput,
  customerId?: number,
): Promise<ChatReply> {
  const started = Date.now();
  const refundGuidance = policyTopicsFor(input.message, false).includes('refund')
    ? 'Untuk pengajuan refund manual, hubungi CS 082140636747 melalui Pusat Bantuan. Pembatalan tidak memicu refund otomatis. Boo tidak memproses refund; persetujuan, jumlah, dan waktunya harus dikonfirmasi kepada CS.'
    : '';
  const reply = (
    answer: string,
    source: ChatReply['source'] = 'support',
    sources: ChatSource[] = [],
  ): ChatReply => {
    const message = formatAnswer(refundGuidance ? `${answer}\n\n${refundGuidance}` : answer);
    return {
      answer: message.length <= 2500
        ? message
        : message.slice(0, 2350).trimEnd() +
          '\n\nInformasi lebih lengkap dapat diperiksa pada halaman layanan atau Pusat Bantuan.',
      source,
      sources: sources.map(({ id, title }) => ({ id, title })),
      model: null,
      usage: null,
      attempts: 0,
      latencyMs: Date.now() - started,
    };
  };
  const originalQuestion = normalizeChatText(input.message);
  const question = chatSearchText(originalQuestion);
  const safetyReply =
    chatSafetyReply(originalQuestion) ?? chatSafetyReply(question);
  if (safetyReply) return reply(safetyReply);
  const faqReply = await handleFaqFlow(originalQuestion, input, reply);
  if (faqReply) return faqReply;
  const socialReply = smallTalkReply(originalQuestion);
  if (socialReply) return reply(socialReply);
  if (isOffTopicChat(question)) return reply(offTopicReply);
  const publicSources = input.orderReference || orderReferenceIn(originalQuestion)
    ? []
    : publicSupportFor(question);
  if (publicSources.length) {
    return reply(publicSources.map(({ text }) => text).join('\n\n'), 'faq', publicSources);
  }
  const respondFromSources = async (
    sources: ChatSource[],
    fallback: ChatSource[],
    history: string[],
  ): Promise<ChatReply> => {
    // Availability and policies are server facts, not conclusions for the LLM to guess.
    if (
      policyTopicsFor([question, ...history].join(' ')).length ||
      (fallback.some((source) => source.id.startsWith('service:')) &&
        fallback.some((source) => source.id.startsWith('promo:'))) ||
      [...sources, ...fallback].some((source) =>
        source.id.startsWith('availability:'),
      )
    ) {
      return fallback.length
        ? reply(
            fallback.map((source) => source.text).join('\n\n'),
            'faq',
            fallback,
          )
        : reply(help);
    }
    const generated = await askGroq(originalQuestion, history, sources);
    if (!generated)
      return fallback.length
        ? reply(
            fallback.map((source) => source.text).join('\n\n'),
            'faq',
            fallback,
          )
        : reply(help);
    return {
      answer: formatAnswer(generated.answer),
      source: 'groq',
      sources: sources
        .filter((source) => generated.sourceIds.includes(source.id))
        .map(({ id, title }) => ({ id, title })),
      model: generated.model,
      usage: {
        promptTokens: generated.promptTokens,
        completionTokens: generated.completionTokens,
      },
      attempts: generated.attempts,
      latencyMs: Date.now() - started,
    };
  };
  const previousQuestions = input.history
    .filter((item) => item.role === 'user')
    .slice(-3)
    .map((item) => normalizeChatText(item.content));
  const needsContext = (text: string) =>
    /(?:\b(?:itu|tadi|tersebut)\b|harganya|durasinya|luasnya|ukurannya|^(?:(?:berapa )?(?:harga|biaya|tarif|durasi|luas|ukuran)(?:nya)?(?: berapa)?|berapa lama)(?:\s+(?:ya|dong|saja))?[?!. ]*$)/i.test(
      chatSearchText(text),
    ) &&
    !/cleango|promo|diskon|voucher|booking|bayar|[\p{L}]+\s+cleaning/iu.test(
      chatSearchText(text),
    );
  const previousTopic = [...previousQuestions]
    .reverse()
    .find((text) => !needsContext(text));
  const contextHistory =
    needsContext(question) && previousTopic &&
    !orderReferenceIn(previousTopic) &&
    !/\b(?:pesanan|booking|order)\s+saya\b/.test(chatSearchText(previousTopic))
      ? [previousTopic]
      : [];
  const promotionQuestion = /\b(?:promo|diskon|voucher|kupon)\b/i.test(
    question,
  );
  const directReference =
    input.orderReference ??
    (promotionQuestion &&
    !/\b(?:pesanan|order|booking|reservasi)\b/i.test(question)
      ? undefined
      : orderReferenceIn(originalQuestion));
  const lastAssistant = input.history.at(-1)?.role === 'assistant'
    ? input.history.at(-1)?.content ?? ''
    : '';
  const lastUserOrder = previousQuestions.at(-1) ?? '';
  const previousReference = orderReferenceIn(lastUserOrder);
  const previousOrderTopic = Boolean(previousReference || orderPosition(chatSearchText(lastUserOrder)) !== null ||
    /\b(?:pesanan|order|booking)(?:ku|nya|\s+saya)\b/i.test(chatSearchText(lastUserOrder)));
  const replyReference = previousOrderTopic && /^Pesanan\s+/i.test(lastAssistant)
    ? orderReferenceIn(lastAssistant.split('\n')[0] ?? '')
    : undefined;
  const contextReference = previousReference ?? replyReference;
  const fields = orderDetailFields(question);
  const mentionsOrder = /\b(?:pesanan|order)(?:ku|nya)?\b|\b(?:booking|reservasi)(?:ku|nya|\s+(?:saya|yang|ini|itu))\b|\b(?:detail|status|rincian)\s+(?:booking|reservasi)\b/.test(question);
  const position = !directReference && (mentionsOrder || previousOrderTopic ||
    /^(?:Pilih pesanan yang mau dicek|Riwayat pesanan)/i.test(lastAssistant))
    ? orderPosition(question)
    : null;
  const shortOrderFollowup = /^(?:(?:lalu|terus|yang tadi|kalau)\s+)?(?:detailnya|rinciannya|totalnya|harganya|biayanya|tagihannya|pembayarannya|durasinya|jadwal|kapan selesai|siapa (?:cleaner|petugas)|sudah (?:lunas|bayar)|belum (?:lunas|bayar))(?:\s|[?!.]|$)/.test(question);
  const requestsOrderDetail =
    Object.values(fields).some(Boolean) &&
    (Boolean(directReference) || mentionsOrder ||
      (fields.cleaner && /\b(?:cleanernya|petugasnya|cleaner saya|petugas saya)\b/.test(question)) ||
      (previousOrderTopic && shortOrderFollowup));
  const trackingQuestion =
    /\b(?:lacak|tracking)\s+(?:(?:posisi|lokasi)\s+)?(?:pesanan|order|booking|cleaner|petugas)(?:ku|nya)?\b/i.test(question) ||
    /^(?:(?:boo|tolong|cek|sekarang|lagi|kak)\s+)*(?:(?:di\s*mana|posisi|lokasi|eta|kapan|berapa menit).{0,24}(?:cleaner|petugas)|(?:cleaner|petugas)(?:nya|ku)?\b.{0,24}(?:di\s*mana|sampai|tiba|posisi))\b/i.test(question);
  const isPrivate =
    Boolean(directReference) ||
    /(?:status|cek|lacak|tracking|posisi|kapan|sampai|sudah|telat|terlambat|lunas).{0,40}(?:pesanan|order|cleaner|petugas|booking)(?:ku|\s+saya)?|(?:pesanan|order|booking)(?:ku|\s+saya)|(?:sudah|belum)\s+(?:bayar|lunas)|cleaner\s+saya|petugas\s+saya/i.test(
      question,
    );
  const followupPrivate =
    question.length < 70 &&
    !/promo|diskon|voucher|harga|tarif|biaya|layanan|cleaning|cara (?:booking|bayar|pesan)|tentang cleango/i.test(
      question,
    ) &&
    /^(?:lalu|terus|bagaimana|gimana|kapan|apakah|yang (?:itu|tadi)|statusnya|sudah|belum)/i.test(
      question,
    ) &&
    previousQuestions
      .slice(-1)
      .some(
        (value) =>
          Boolean(orderReferenceIn(value)) ||
          /pesanan(?:ku|\s+saya)|orderReference|status pesanan/i.test(
            chatSearchText(value),
          ),
      );
  const generalStatusQuestion =
    !directReference &&
    !/(?:pesanan|order|cleaner|petugas)(?:ku|\s+saya)/i.test(question) &&
    /arti|maksud|tahap|apa itu|jelaskan.*status|status.*apa saja|cara.*(?:cek|lihat|melihat).*status/i.test(
      question,
    );
  const capabilityQuestion =
    /apa.*(?:bisa|dapat).*(?:laku|bantu)|(?:bisa|dapat)\s+(?:ngapain|apa)|kemampuan|bantu apa|siapa (?:kamu|boo)|(?:fitur|fungsi) (?:kamu|boo|chatbot)|kamu (?:ini )?siapa/i.test(
      question,
    );
  const databaseEnabled = getEnv().CHATBOT_DATABASE_ENABLED;
  const previousOrderQuestion = chatSearchText(previousQuestions.at(-1) ?? '');
  const collection = directReference || position !== null ||
    (requestsOrderDetail && (fields.full || fields.work || fields.cleaner ||
      (fields.price && !/\btotal\s+(?:pesanan|order|booking|reservasi)\b/.test(question))))
    ? null
    : orderCollectionIntent(question, previousOrderQuestion);
  const explicitLatest = /\b(?:terbaru|terakhir|paling baru)\b/.test(question);
  const detailReference = directReference ?? (position === null &&
    (followupPrivate || trackingQuestion || requestsOrderDetail) && !explicitLatest
    ? contextReference
    : undefined);
  const asksForInstructions = !input.orderReference &&
    /^(?:(?:hai|boo|kak|tolong)\W+)*(?:cara|(?:bagaimana|gimana)\s+(?:cara|membatalkan|mengubah|membayar|memesan)|apa\s+(?:kebijakan|ketentuan|syarat))\b/.test(question);
  const personalStatus = (isPrivate || followupPrivate || trackingQuestion || requestsOrderDetail || position !== null) &&
    !generalStatusQuestion && !asksForInstructions;
  if (!personalStatus && !collection && /\bqris\b/.test(question) && /\btunai\b/.test(question) && /\b(?:beda|bedanya|perbedaan|bandingkan)\b/.test(question)) {
    return reply(paymentMethodGuide.text, 'faq', [paymentMethodGuide]);
  }
  if (collection && /\b(?:bulan|minggu|tahun)\s+(?:ini|lalu|depan)\b|\b(?:hari ini|kemarin|sejak|tanggal)\b/.test(question)) {
    return reply('Boo bisa menghitung seluruh riwayat akun berdasarkan status. Untuk rentang tanggal tertentu, silakan periksa riwayat di halaman Pesanan, ya.');
  }
  if (collection && collection.kind === 'count') {
    if (!customerId) return reply('Masuk ke akun CleanGo untuk melihat jumlah pesanan Anda.');
    if (!databaseEnabled) return reply(pendingOrderReply);
    try {
      const totals = await countChatOrders(customerId);
      const counts = collection.groups.length
        ? collection.groups.map((group) => `Ada ${totals[group]} pesanan ${orderGroupLabels[group]} pada akun Anda.`)
        : [`Ada ${totals.all} pesanan pada akun Anda.`];
      return reply(counts.join('\n'), 'order');
    } catch {
      return reply('Data jumlah pesanan belum dapat dihubungi. Silakan coba lagi.');
    }
  }
  const complaintSources = knowledgeFor(question).filter(
    (source) => source.id === 'knowledge:complaint',
  );
  if (
    complaintSources.length && !trackingQuestion && !directReference && !collection &&
    !/\b(?:harga|tarif|promo|status|cek|lacak|tracking)\b/i.test(question)
  ) {
    return respondFromSources(complaintSources, complaintSources, []);
  }

  if (!explicitLatest && collection?.kind === 'list') {
    if (!customerId) return reply('Masuk ke akun CleanGo untuk melihat riwayat pesanan Anda.');
    if (!databaseEnabled) return reply(pendingOrderReply);
    const pageIn = (text: string) => text.match(/\b(?:halaman|page)\s+([1-9]\d{0,3})\b/i)?.[1];
    const page = Number(pageIn(question) ?? (/^(?:lanjut|berikutnya)[?!. ]*$/.test(question) ? Number(pageIn(previousOrderQuestion) ?? '1') + 1 : 1));
    const pageSize = 5;
    try {
      const group = collection ? collection.groups[0] : undefined;
      if (collection && collection.groups.length > 1)
        return reply('Pilih satu status untuk daftar, ya. Kamu juga bisa minta jumlah untuk beberapa status sekaligus.');
      const title = `Riwayat pesanan${group ? ` ${orderGroupLabels[group]}` : ''}`;
      const offset = (page - 1) * pageSize;
      const rows = group
        ? await listChatOrders(customerId, pageSize + 1, offset, undefined, group)
        : await listChatOrders(customerId, pageSize + 1, offset);
      if (!rows.length) return reply(
        page === 1 && group ? `Belum ada pesanan ${orderGroupLabels[group]} pada akun Anda.` : 'Belum ada pesanan pada halaman ini.',
        'order',
      );
      const lines = rows.slice(0, pageSize).map(
        (order, index) => `${offset + index + 1}. ${order.bookingCode} · ${normalizeChatText(order.service)}\n${orderStatusLabel(order)} · ${order.date} ${order.time} WIB · ${paymentLabel(order)}`,
      );
      if (rows.length > pageSize) {
        lines.push(`\nKetik “${title.toLowerCase()} halaman ${page + 1}” untuk melihat pesanan berikutnya.`);
      }
      return reply([`${title} halaman ${page}`, ...lines].join('\n\n'), 'order');
    } catch {
      return reply('Riwayat pesanan belum dapat dihubungi. Silakan coba lagi.');
    }
  }
  if (capabilityQuestion) return reply(chatCapabilities(databaseEnabled));
  const contextQuestion = chatSearchText(
    [question, ...contextHistory].join(' '),
  );
  if (
    !personalStatus && needsContext(question) &&
    !contextHistory.length &&
    !directReference &&
    (!knowledgeFor(question).length ||
      /^(?:berapa|harga|biaya|tarif|durasi|luas|ukuran)/i.test(question))
  )
    return reply(
      'Layanan mana yang ingin ditanyakan, ya? Kirim nama yang tampil di aplikasi supaya saya bisa bantu cek harga, durasi, atau cakupannya.',
    );
  const matchedKnowledge = knowledgeFor(contextQuestion);
  let generalSources = matchedKnowledge.filter(
    (source) =>
      ![
        'knowledge:price',
        'knowledge:promo',
        'knowledge:service',
        'knowledge:policy',
      ].includes(source.id),
  );
  const explainsEta =
    generalSources.some((source) => source.id === 'knowledge:eta') &&
    /beda|arti|maksud|apa itu/i.test(question) &&
    !/\b(?:basic|home|deep|office|kost|sofa|ac|cuci)\b/i.test(question);
  const requestedPolicies = policyTopicsFor(contextQuestion);
  const guidanceIds = [
    'knowledge:booking',
    'knowledge:payment',
    'knowledge:address',
    'knowledge:checkout',
    'knowledge:schedule',
  ];
  const generalGuidance =
    generalSources.some((source) => guidanceIds.includes(source.id)) &&
    !/\b(?:harga|tarif|biaya|durasi|luas|ukuran|basic|home|deep|office|kost|sofa|kasur|ac|cuci|setrika|fogging|karpet|motor|mobil)\b|[\p{L}]+\s+cleaning\b/iu.test(
      contextQuestion,
    );
  const needsServices =
    !explainsEta &&
    !generalGuidance &&
    (!requestedPolicies.length ||
      /\b(?:harga|tarif|durasi|basic|home|deep|office|kost|sofa|kasur|ac|cuci)\b/i.test(
        contextQuestion,
      )) &&
    /layanan|harga|tarif|biaya|bersih|\bclean(?:ing)?\b|cuci|sofa|kasur|rumah|kantor|kost|setrika|ironing|fogging|karpet|motor|mobil|\bac\b|durasi|berapa lama|luas|ukuran/i.test(
      contextQuestion,
    );
  const needsPromos = /\b(?:promo|diskon|voucher|kupon|potongan)\b/i.test(
    contextQuestion,
  );
  // Static knowledge explains app steps, never fills gaps in business tables.
  if (needsServices || needsPromos || requestedPolicies.length)
    generalSources = generalSources.filter((source) =>
      guidanceIds.includes(source.id),
    );
  if (!databaseEnabled) {
    if (personalStatus)
      return reply(pendingOrderReply);
    const sources: ChatSource[] = [];
    if (needsServices)
      sources.push({
        id: 'availability:services',
        title: 'Status katalog',
        text: 'Data katalog belum terhubung ke Boo, masih menunggu integrasi database. Harga, durasi, cakupan, bahan, dan ketersediaan layanan belum dipastikan. Silakan periksa detail layanan atau Pusat Bantuan, ya.',
      });
    if (needsPromos)
      sources.push({
        id: 'availability:promos',
        title: 'Status promo',
        text: 'Data promo belum terhubung ke Boo. Saya belum dapat memastikan ada atau tidaknya promo aktif. Silakan periksa checkout atau Pusat Bantuan, ya.',
      });
    if (requestedPolicies.length)
      sources.push(
        policyUnavailable(
          requestedPolicies,
          'FAQ resmi belum terhubung ke Boo.',
        ),
      );
    sources.push(...generalSources.slice(0, 2));
    if (!sources.length)
      return reply(
        tokens(question).length >= 3 ? offTopicReply : clarification,
      );
    return respondFromSources(sources, sources, contextHistory);
  }
  if (personalStatus) {
    if (!customerId)
      return reply(
        'Untuk mengecek pesanan pribadi, masuk menggunakan akun pelanggan yang terhubung ke server CleanGo. Sesi demo lokal belum dapat digunakan untuk membaca pesanan server.',
      );
    const reference = detailReference;
    try {
      let order: ChatOrder | null;
      if (reference || explicitLatest) {
        order = await findChatOrder(customerId, reference);
      } else if (position !== null) {
        if (/^(?:Pilih pesanan yang mau dicek|Riwayat pesanan)/i.test(lastAssistant)) {
          const line = lastAssistant.split('\n').find((text) => text.startsWith(`${position}. `));
          const displayedReference = line ? orderReferenceIn(line) : undefined;
          if (!displayedReference) return reply('Nomor itu tidak ada di daftar terakhir. Pilih nomor yang tampil atau kirim kode pesanan.', 'order');
          order = await findChatOrder(customerId, displayedReference);
        } else {
          const [selected] = await listChatOrders(customerId, 1, position - 1, undefined, 'ongoing');
          if (!selected) return reply('Pesanan aktif pada urutan itu belum ada. Ketik “riwayat pesanan” untuk melihat daftar lengkap.', 'order');
          order = selected;
        }
      } else {
        const active = await listChatOrders(customerId, 2, 0, undefined, 'ongoing');
        if (active.length > 1) {
          const examples = active.map((item, index) =>
            `${index + 1}. ${item.bookingCode} · ${normalizeChatText(item.service)}`,
          ).join('\n');
          return reply(`Pilih pesanan yang mau dicek:\n\n${examples}\n\nKetik “yang ke-1”, “yang ke-2”, atau kode pesanan.`, 'order');
        }
        order = active[0] ?? await findChatOrder(customerId);
      }
      if (!order)
        return reply(
          'Pesanan tidak ditemukan pada akun Anda. Periksa nomor pesanan di aplikasi. Pesanan yang masih tersimpan lokal belum tersedia di server.',
        );
      // Transaction and tracking data stay in the server response.
      const status = orderDetails(order, fields);
      if (!trackingQuestion || !['departed', 'en_route'].includes(order.status))
        return reply(status, 'order');
      try {
        const snapshot = await getCustomerTrackingSnapshot(customerId, order.bookingCode);
        const updated = snapshot.locationUpdatedAt
          ? ` GPS terakhir diperbarui pukul ${jakartaTime.format(new Date(snapshot.locationUpdatedAt))} WIB.`
          : '';
        const tracking = snapshot.etaMinutes === null
          ? snapshot.routeMessage ?? 'ETA belum tersedia.'
          : `Perkiraan tiba sekitar ${snapshot.etaMinutes} menit lagi.`;
        return reply(`${status}\n\n${tracking}${updated}\n\nBuka Lacak Pesanan untuk melihat peta.`, 'order');
      } catch {
        return reply(`${status}\nData pelacakan belum tersedia. Coba cek kembali di Lacak Pesanan.`, 'order');
      }
    } catch {
      return reply(
        'Data pesanan belum dapat dihubungi. Coba lagi atau buka Pusat Bantuan; status pesanan tidak berubah.',
      );
    }
  }
  const founderQuestion =
    /cleango/i.test(question) &&
    /(?:dibuat|didirikan|pembuat|pendiri|founder)/i.test(question);
  // Carry a topic only for an incomplete follow-up, never for a new explicit topic.
  if (
    !matchedKnowledge.length &&
    !/cleango|boo\b|halo|hai\b|hello|terima kasih|layanan|bersih|clean|cuci|sofa|kasur|rumah|kantor|\bac\b|harga|biaya|tarif|promo|diskon|voucher|bayar|payment|qris|dana|gopay|tunai|booking|pesan|jadwal|batal|refund|kebijakan|bantuan|admin|alamat|durasi|berapa lama/i.test(
      contextQuestion,
    )
  )
    return reply(tokens(question).length >= 3 ? offTopicReply : clarification);
  return replyFromCatalog({
    needsServices,
    needsPromos,
    contextQuestion,
    requestedPolicies,
    guidanceIds,
    generalSources,
    founderQuestion,
    reply,
    question,
    respondFromSources,
    contextHistory,
  });
}
