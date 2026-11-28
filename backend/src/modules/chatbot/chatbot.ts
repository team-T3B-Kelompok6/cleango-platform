import { clarification, policyUnavailable, replyFromCatalog } from './chatbot-catalog.js';
import { findFaq, listPublishedFaqs } from '../faq/faq.model.js';
import { countChatOrders, findChatOrder, listChatOrders } from './chatbot.model.js';
import type { ChatOrder } from '../../types/chatbot-knowledge.js';
import { askGroq, minimizeChatText, type ChatSource } from './groq-chat.js';
import { getEnv } from '../../config/env.js';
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
  offTopicReply,
  policyTopicsFor,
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
  assigned: 'Cleaner ditugaskan',
  departed: 'Cleaner berangkat',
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

// Tunai tidak menunggu transfer; status pending berarti dibayar di lokasi.
function paymentLabel(order: ChatOrder): string {
  const status = order.paymentStatus ?? '';
  const isCash = order.paymentMethod === 'cash';
  if (isCash) {
    if (status === 'paid') return 'Lunas (tunai)';
    if (status === 'pending' || status === '') return 'Tunai, dibayar di lokasi';
  }
  return paymentStatus[status] ?? 'Belum tercatat';
}

// awaiting_payment pada pesanan tunai bukan tunggakan; ubah labelnya.
function orderStatusLabel(order: ChatOrder): string {
  if (order.status === 'awaiting_payment' && order.paymentMethod === 'cash')
    return 'Bayar tunai di lokasi';
  return orderStatus[order.status] ?? 'Belum tersedia';
}
const tokens = chatTokens;
export function orderReferenceIn(value: string): string | undefined {
  return (
    value.match(
      /(?:pesanan|order|booking|reservasi)(?:\s*(?:nomor|kode|id|#))*\s*[:#]?\s*([a-z]{1,12}[-/]\d[\w-]*|\d{1,18})\b/i,
    )?.[1] ?? value.match(/\b(?:CL|CG|INV|BOOK)-\d[\w-]*\b/i)?.[0]
  );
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
    ? 'Untuk pengajuan refund manual, hubungi CS 082140636747 melalui Pusat Bantuan. Pembatalan tidak memicu refund otomatis. Boo tidak memproses refund; persetujuan, jumlah, dan waktunya harus dikonfirmasi kepada CS.\n\n'
    : '';
  const reply = (
    answer: string,
    source: ChatReply['source'] = 'support',
    sources: ChatSource[] = [],
  ): ChatReply => ({
    answer:
      (refundGuidance + answer).length <= 2500
        ? refundGuidance + answer
        : (refundGuidance + answer).slice(0, 2350).trimEnd() +
          '\n\nInformasi lebih lengkap dapat diperiksa pada halaman layanan atau Pusat Bantuan.',
    source,
    sources: sources.map(({ id, title }) => ({ id, title })),
    model: null,
    usage: null,
    attempts: 0,
    latencyMs: Date.now() - started,
  });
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
      answer: generated.answer,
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
    needsContext(question) && previousTopic ? [previousTopic] : [];
  const promotionQuestion = /\b(?:promo|diskon|voucher|kupon)\b/i.test(
    question,
  );
  const directReference =
    input.orderReference ??
    (promotionQuestion &&
    !/\b(?:pesanan|order|booking|reservasi)\b/i.test(question)
      ? undefined
      : orderReferenceIn(originalQuestion));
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
    /^(?:lalu|terus|bagaimana|gimana|kapan|apakah|yang itu|statusnya|sudah|belum)/i.test(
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
  const asksOrderCount =
    /\b(?:berapa|brp|jumlah|total)\b/i.test(question) &&
    /\b(?:pesanan|order|booking|reservasi)(?:ku)?\b/i.test(question) &&
    !/\b(?:harga|rupiah|biaya|menit|jam|hari|refund|lama|durasi)\b/i.test(question);
  if (asksOrderCount) {
    if (!customerId) return reply('Masuk ke akun CleanGo untuk melihat jumlah pesanan Anda.');
    if (!databaseEnabled) return reply(pendingOrderReply);
    try {
      const totals = await countChatOrders(customerId);
      if (/\b(?:batal|dibatalkan|batalkan|cancel)\b/i.test(question))
        return reply(`Ada ${totals.cancelled} pesanan dibatalkan pada akun Anda.`, 'order');
      if (/\b(?:selesai|tuntas)\b/i.test(question))
        return reply(`Ada ${totals.completed} pesanan selesai pada akun Anda.`, 'order');
      if (/\b(?:berjalan|aktif|diproses|dikerjakan|berlangsung)\b/i.test(question))
        return reply(`Ada ${totals.ongoing} pesanan sedang berjalan pada akun Anda.`, 'order');
      return reply(`Ada ${totals.all} pesanan pada akun Anda.`, 'order');
    } catch {
      return reply('Data jumlah pesanan belum dapat dihubungi. Silakan coba lagi.');
    }
  }
  const asksOrderHistory =
    !directReference &&
    /\b(?:riwayat|daftar|semua)\b/i.test(question) &&
    /\b(?:pesanan|order|booking|reservasi)(?:ku)?\b/i.test(question);
  if (asksOrderHistory) {
    if (!customerId) return reply('Masuk ke akun CleanGo untuk melihat riwayat pesanan Anda.');
    if (!databaseEnabled) return reply(pendingOrderReply);
    const page = Number(question.match(/\b(?:halaman|page)\s+([1-9]\d{0,3})\b/i)?.[1] ?? '1');
    const pageSize = 5;
    try {
      const rows = await listChatOrders(customerId, pageSize + 1, (page - 1) * pageSize);
      if (!rows.length) return reply('Belum ada pesanan pada halaman ini.', 'order');
      const lines = rows.slice(0, pageSize).map(
        (order) => `- ${order.bookingCode} · ${order.service} · ${orderStatusLabel(order)} · ${order.date} ${order.time} WIB · ${paymentLabel(order)}`,
      );
      if (rows.length > pageSize) {
        lines.push(`\nKetik “riwayat pesanan halaman ${page + 1}” untuk melihat pesanan berikutnya.`);
      }
      return reply([`Riwayat pesanan halaman ${page}`, ...lines].join('\n'), 'order');
    } catch {
      return reply('Riwayat pesanan belum dapat dihubungi. Silakan coba lagi.');
    }
  }
  if (capabilityQuestion) return reply(chatCapabilities(databaseEnabled));
  const complaintSources = knowledgeFor(question).filter(
    (source) => source.id === 'knowledge:complaint',
  );
  if (
    complaintSources.length &&
    !/\b(?:harga|tarif|promo|status|cek|lacak|tracking)\b/i.test(question)
  ) {
    return respondFromSources(complaintSources, complaintSources, []);
  }
  const contextQuestion = chatSearchText(
    [question, ...contextHistory].join(' '),
  );
  if (
    needsContext(question) &&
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
    if ((isPrivate || followupPrivate) && !generalStatusQuestion)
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
  if ((isPrivate || followupPrivate) && !generalStatusQuestion) {
    if (!customerId)
      return reply(
        'Untuk mengecek pesanan pribadi, masuk menggunakan akun pelanggan yang terhubung ke server CleanGo. Sesi demo lokal belum dapat digunakan untuk membaca pesanan server.',
      );
    const reference =
      directReference ??
      [...previousQuestions].reverse().map(orderReferenceIn).find(Boolean);
    try {
      const order = await findChatOrder(customerId, reference);
      if (!order)
        return reply(
          'Pesanan tidak ditemukan pada akun Anda. Periksa nomor pesanan di aplikasi. Pesanan yang masih tersimpan lokal belum tersedia di server.',
        );
      // Deterministic response: no order details, customer ID, or payment data go to Groq.
      return reply(
        `Pesanan ${order.bookingCode}${reference ? '' : ' (terbaru pada akun Anda)'}: ${order.service}. Status: ${orderStatusLabel(order)}. Jadwal: ${order.date}, ${order.time} WIB. Pembayaran: ${paymentLabel(order)}.`,
        'order',
      );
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
