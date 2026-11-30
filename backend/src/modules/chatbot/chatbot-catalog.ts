import { listPublishedFaqs } from '../faq/faq.model.js';
import { findServices, findServiceInclusions } from '../catalog/service.model.js';
import { listChatPromos } from './chatbot.model.js';
import { type ChatSource, minimizeChatText } from './groq-chat.js';
import { knowledgeFor, policyTopicsFor } from './chatbot-knowledge.js';
import type { ChatReply } from './chatbot.js';
import { chatTokens as tokens } from './chatbot-text.js';

export const policyUnavailable = (topics: string[], reason: string): ChatSource => ({
  id: 'availability:policy',
  title: 'Status kebijakan resmi',
  text: `${reason} Ketentuan ${topics.join(', ')} belum dipastikan. Silakan konfirmasi melalui Pusat Bantuan agar admin dapat memeriksa ketentuan yang berlaku, ya. Saya belum bisa memastikan persetujuan atau pengembalian uang melalui chat.`,
});

const money = (value: number) => 'Rp' + Number(value).toLocaleString('id-ID');

export const clarification =
  'Boleh jelaskan sedikit lagi, ya? Mau dibantu soal layanan, booking, pembayaran, promo, atau tracking CleanGo?';

export async function replyFromCatalog({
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
}: {
  needsServices: boolean;
  needsPromos: boolean;
  contextQuestion: string;
  requestedPolicies: string[];
  guidanceIds: string[];
  generalSources: ChatSource[];
  founderQuestion: boolean;
  reply: (
    answer: string,
    source?: ChatReply['source'],
    sources?: ChatSource[],
  ) => ChatReply;
  question: string;
  respondFromSources: (
    sources: ChatSource[],
    fallback: ChatSource[],
    history: string[],
  ) => Promise<ChatReply>;
  contextHistory: string[];
}): Promise<ChatReply> {

  const [faqResult, serviceResult, promoResult] = await Promise.allSettled([
    listPublishedFaqs(),
    needsServices
      ? findServices({ search: null, categoryId: null, activeOnly: true })
      : Promise.resolve([]),
    needsPromos ? listChatPromos() : Promise.resolve([]),
  ]);
  const words = tokens(contextQuestion);
  const faqSources: ChatSource[] = [];
  if (faqResult.status === 'fulfilled')
    for (const faq of faqResult.value.filter((item) => item.published)) {
      const title = minimizeChatText(faq.question);
      const topics = knowledgeFor(title);
      const policyMatch = policyTopicsFor(title, false).some((topic) =>
        requestedPolicies.includes(topic),
      );
      const businessFaq =
        topics.some((source) =>
          ['knowledge:price', 'knowledge:promo', 'knowledge:policy'].includes(
            source.id,
          ),
        ) ||
        (topics.some((source) => source.id === 'knowledge:service') &&
          !topics.some((source) => guidanceIds.includes(source.id)));
      if (
        !policyMatch &&
        (needsServices ||
          needsPromos ||
          requestedPolicies.length ||
          businessFaq)
      )
        continue;
      if (
        policyMatch ||
        topics.some((topic) =>
          generalSources.some((source) => source.id === topic.id),
        ) ||
        tokens(title).filter((word) => words.includes(word)).length >= 2
      )
        faqSources.push({
          id: `faq:${faq.id}`,
          title,
          text: minimizeChatText(faq.answer),
        });
    }
  const faqTopics = new Set(
    faqSources.flatMap((source) =>
      knowledgeFor(source.title).map((topic) => topic.id),
    ),
  );
  generalSources = generalSources.filter((source) => !faqTopics.has(source.id));
  const candidates: ChatSource[] = [...generalSources, ...faqSources];
  const promoFallback: ChatSource[] = [];
  if (
    founderQuestion &&
    !generalSources.some((source) => source.id === 'knowledge:team') &&
    !candidates.some(
      (source) =>
        source.id.startsWith('faq:') &&
        /dibuat|didirikan|pembuat|pendiri|founder/i.test(source.title),
    )
  )
    return reply(
      'Informasi tentang pembuat atau pendiri CleanGo belum tersedia di sumber resmi Boo. Silakan konfirmasi kepada admin melalui Pusat Bantuan.',
    );
  const requestedNames = [
    ...contextQuestion.matchAll(/([\p{L}]+)\s+cleaning\b/giu),
  ]
    .map((match) => match[1]!.toLowerCase())
    .filter(
      (word) =>
        ![
          'layanan',
          'harga',
          'biaya',
          'jasa',
          'selesai',
          'pengerjaan',
          'proses',
          'waktu',
          'durasi',
          'estimasi',
        ].includes(word),
    );
  const serviceWords = tokens(contextQuestion).filter(
    (word) =>
      ![
        'layanan',
        'cleaning',
        'clean',
        'pembersihan',
        'harga',
        'biaya',
        'durasi',
      ].includes(word),
  );
  const availableServices =
    serviceResult.status === 'fulfilled' ? serviceResult.value : [];
  const subjects = tokens(contextQuestion).filter((word) =>
    [
      'motor',
      'mobil',
      'ac',
      'sofa',
      'kasur',
      'karpet',
      'setrika',
      'fogging',
    ].includes(word),
  );
  const missingSubjects = subjects.filter(
    (word) =>
      !availableServices.some((service) => tokens(service.name).includes(word)),
  );
  const missingNames = requestedNames.filter(
    (word) =>
      !availableServices.some((service) => tokens(service.name).includes(word)),
  );
  const areaQuestion =
    /luas|ukuran|\bbrp\s*x|berapa\s*(?:x|kali)|m2|m²|meter/i.test(question);
  const matchedServices = availableServices.filter((service) =>
    subjects.length
      ? subjects.some((word) => tokens(service.name).includes(word))
      : !serviceWords.length ||
        (!requestedNames.length &&
          /daftar|jenis layanan|layanan apa|apa saja|semua layanan/i.test(
            question,
          )) ||
        serviceWords.some(
          (word) =>
            tokens(service.name).includes(word) ||
            (!requestedNames.length &&
              tokens(service.categoryName).includes(word)),
        ),
  );
  if (
    needsServices &&
    serviceResult.status === 'fulfilled' &&
    (missingNames.length || missingSubjects.length)
  )
    return reply(
      `Detail layanan ${[...missingNames.map((name) => `${name} cleaning`), ...missingSubjects].join(', ')} belum tersedia di katalog aktif. Saya tidak dapat menyamakannya dengan layanan lain atau memastikan harga dan cakupannya. Silakan konfirmasi kepada admin.`,
      'faq',
    );
  const serviceDetails = new Map<number, string>();
  const unavailableDetails = new Set<number>();
  if (
    needsServices &&
    (areaQuestion ||
      /cakupan|termasuk|include|rincian|tugas|dibersihkan|dikerjakan|membersihkan|beda|detail|jelaskan/i.test(
        question,
      ))
  ) {
    // Read at most three displayed services; simple price questions need no extra queries.
    const displayedServices = matchedServices.slice(0, 3);
    const results = await Promise.allSettled(
      displayedServices.map((service) => findServiceInclusions(service.id)),
    );
    for (const [index, result] of results.entries()) {
      const service = displayedServices[index]!;
      if (result.status === 'fulfilled')
        serviceDetails.set(
          service.id,
          result.value.map((item) => item.description).join('; '),
        );
      else unavailableDetails.add(service.id);
    }
  }
  if (
    areaQuestion &&
    !unavailableDetails.size &&
    matchedServices.length &&
    matchedServices.every(
      (service) =>
        !/luas|ukuran|m²|\bm2\b|meter|\d+\s*[x×]\s*\d+/i.test(
          `${service.description ?? ''} ${serviceDetails.get(service.id) ?? ''}`,
        ),
    )
  )
    return reply(
      `Batas luas atau ukuran area untuk ${matchedServices.map((service) => service.name).join(', ')} belum tercantum pada katalog. Harga dan durasi saja tidak menentukan luas yang dicakup. Silakan konfirmasi ukuran rumah Anda kepada admin.`,
      'faq',
    );
  if (
    needsServices &&
    serviceResult.status === 'fulfilled' &&
    !matchedServices.length
  )
    return reply(
      'Saya belum menemukan layanan yang cocok dengan nama itu di katalog aktif. Boleh kirim nama layanan yang tampil di aplikasi, ya? Untuk layanan khusus, Anda juga bisa konfirmasi melalui Pusat Bantuan.',
    );
  if (serviceResult.status === 'fulfilled')
    for (const service of matchedServices)
      candidates.push({
        id: `service:${service.id}`,
        title: service.name,
        text: minimizeChatText(
          `${service.name}. Kategori: ${service.categoryName}. Harga katalog ${money(service.price)}. Durasi layanan ${service.durationMinutes} menit. ${service.description ?? ''}${serviceDetails.get(service.id) ? ` Rincian pekerjaan: ${serviceDetails.get(service.id)}.` : ''}${unavailableDetails.has(service.id) ? ' Rincian pekerjaan sedang tidak dapat dihubungi; cakupan lengkap belum dapat dipastikan.' : ''}`,
        ),
      });
  if (unavailableDetails.size)
    candidates.push({
      id: 'availability:service-details',
      title: 'Status rincian pekerjaan',
      text: 'Rincian pekerjaan sedang tidak dapat dihubungi; konfirmasi cakupan lengkap melalui halaman layanan atau admin.',
    });
  if (needsServices && serviceResult.status === 'rejected')
    candidates.push({
      id: 'availability:services',
      title: 'Status katalog',
      text: 'Katalog layanan sedang tidak dapat dihubungi. Harga dan ketersediaan layanan belum dapat dipastikan; periksa halaman layanan atau Pusat Bantuan.',
    });
  if (needsPromos) {
    if (promoResult.status === 'rejected')
      candidates.push({
        id: 'availability:promos',
        title: 'Status promo',
        text: 'Data promo sedang tidak dapat dihubungi. Promo aktif belum dapat dipastikan. Silakan periksa checkout atau hubungi admin.',
      });
    else if (!promoResult.value.length)
      candidates.push({
        id: 'availability:promos',
        title: 'Promo aktif',
        text: 'Saat pengecekan ini tidak ditemukan promo aktif dengan periode dan kuota yang tersedia di database. Periksa kembali saat checkout.',
      });
    else
      for (const promo of promoResult.value) {
        const terms = `${promo.name}. Kode ${promo.code}. Diskon ${promo.discountType === 'percentage' ? `${promo.discountValue}%` : money(promo.discountValue)}${promo.maximumDiscount !== null ? `, maksimum ${money(promo.maximumDiscount)}` : ''}. Minimum transaksi ${money(promo.minimumOrder)}. Berakhir ${promo.endsAt} (waktu server database). Syarat akhir dan kuota divalidasi saat checkout; promo ini belum diterapkan oleh chatbot.`;
        const source = {
          id: `promo:${promo.code}`,
          title: `Promo ${promo.code}`,
          text: minimizeChatText(terms),
        };
        promoFallback.push(source);
        candidates.push({
          ...source,
          text: minimizeChatText(`${terms} ${promo.description ?? ''}`),
        });
      }
  }
  const policyFaqs = faqSources
    .filter((source) =>
      policyTopicsFor(source.title, false).some((topic) =>
        requestedPolicies.includes(topic),
      ),
    )
    .slice(0, 3);
  const missingPolicies = requestedPolicies.filter(
    (topic) =>
      !policyFaqs.some((source) =>
        policyTopicsFor(source.title, false).includes(topic),
      ),
  );
  if (missingPolicies.length)
    candidates.push(
      policyUnavailable(
        missingPolicies,
        faqResult.status === 'rejected'
          ? 'FAQ resmi sedang tidak dapat dihubungi.'
          : 'Ketentuan ini belum tercantum pada FAQ resmi.',
      ),
    );
  const ranked = candidates
    .map((source) => {
      const sourceWords = new Set(tokens(`${source.title} ${source.text}`));
      return {
        source,
        score: words.reduce(
          (n, word) => n + (sourceWords.has(word) ? 1 : 0),
          0,
        ),
      };
    })
    .filter(
      (item) =>
        item.score > 0 ||
        item.source.id.startsWith('faq:') ||
        generalSources.some((source) => source.id === item.source.id) ||
        (needsServices && item.source.id.startsWith('service:')) ||
        item.source.id.startsWith('availability:') ||
        (needsPromos && item.source.id.startsWith('promo:')),
    )
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map((item) => item.source);
  if (!ranked.length) return reply(clarification);
  const sources = ranked;
  // Provider failure must not dump loosely related context or internal instructions.
  const matchedFaqs = ranked
    .filter((source) => source.id.startsWith('faq:'))
    .slice(0, 1);
  const fallback: ChatSource[] = [];
  if (needsServices)
    fallback.push(
      ...(serviceResult.status === 'fulfilled'
        ? candidates
            .filter((source) => source.id.startsWith('service:'))
            .slice(0, 3)
        : candidates.filter((source) => source.id === 'availability:services')),
    );
  if (needsPromos)
    fallback.push(
      ...[
        ...promoFallback,
        ...candidates.filter((source) => source.id === 'availability:promos'),
      ].slice(0, 3),
    );
  if (requestedPolicies.length) {
    fallback.push(...policyFaqs);
    fallback.push(
      ...candidates.filter((source) => source.id === 'availability:policy'),
    );
  }
  fallback.push(
    ...(needsServices || needsPromos || requestedPolicies.length
      ? generalSources
          .filter((source) => guidanceIds.includes(source.id))
          .slice(0, 2)
      : matchedFaqs.length
        ? matchedFaqs
        : generalSources.slice(0, 2)),
  );
  return respondFromSources(
    sources,
    fallback.length ? fallback : generalSources.slice(0, 2),
    contextHistory,
  );
}
