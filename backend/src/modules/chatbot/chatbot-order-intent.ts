import type { ChatOrderGroup } from '../../types/chatbot-knowledge.js';

export const orderGroupLabels: Record<ChatOrderGroup, string> = {
  ongoing: 'sedang berjalan',
  awaiting: 'menunggu pembayaran',
  completed: 'selesai',
  cancelled: 'dibatalkan',
  rescheduled: 'dijadwalkan ulang',
};

export function orderPosition(question: string): number | null {
  const match = /(?:\b(?:pesanan|order|booking|reservasi)(?:\s+saya)?\s+|^\s*)(?:yang\s+)?(?:(?:ke[ -]*|urutan\s+)([1-9]\d{0,2})|(pertama|kedua|ketiga))\b(?!\s+kali\b)/.exec(question);
  if (!match) return null;
  return match[1] ? Number(match[1]) : ['pertama', 'kedua', 'ketiga'].indexOf(match[2]!) + 1;
}

export function orderDetailFields(question: string) {
  return {
    full: /\b(?:detail|rincian|ringkasan|rangkuman)(?:nya)?\b/.test(question),
    price: /\b(?:total(?:nya)?|tagihan(?:nya)?|harga(?:nya)?|nominal|biaya(?:nya)?|potongan|diskon)\b/.test(question),
    payment: /\b(?:bayar|pembayaran|lunas|qris|tunai)(?:nya)?\b/.test(question),
    schedule: /\b(?:jadwal|jam berapa|tanggal berapa|kapan booking)\b/.test(question),
    work: /\b(?:durasi(?:nya)?|berapa lama|selesai(?:nya)?\s+(?:kapan|jam berapa)|kapan\s+(?:akan\s+)?selesai|estimasi selesai|sisa pengerjaan)\b/.test(question),
    cleaner: /\b(?:siapa\s+(?:nama\s+)?(?:cleaner|petugas)(?:nya)?|nama\s+(?:cleaner|petugas)(?:nya)?|cleaner(?:nya)?\s+siapa)\b/.test(question),
  };
}

const orderNoun = /\b(?:pesanan|order|booking|reservasi)(?:ku|nya)?\b/;
const countWords = /\b(?:berapa|jumlah|total)\b/;
const listWords =
  /\b(?:riwayat|daftar|semua|tampilkan|lihat|mana saja|apa saja)\b/;
const guidanceWords =
  /\b(?:cara|panduan|kebijakan|ketentuan|arti|maksud|syarat|aturan)\b/;
const groups: Record<ChatOrderGroup, RegExp> = {
  ongoing: /\b(?:berjalan|aktif|diproses|dikerjakan|berlangsung|terjadwal)\b/,
  awaiting: /\b(?:menunggu pembayaran|belum bayar|belum dibayar|belum lunas)\b/,
  completed: /\b(?:selesai|tuntas|kelar)\b/,
  cancelled: /\b(?:batal|dibatalkan|batalkan|cancel|cancelled|dicancel)\b/,
  rescheduled: /\b(?:dijadwalkan ulang|rescheduled)\b/,
};

function classifyCollection(question: string) {
  // Separate compound questions so policy and price words do not consume a count.
  const orderPart =
    question.split(
      /[?;]|\b(?:dan|terus)\s+(?=(?:bagaimana|cara|apa kebijakan|berapa harga)\b)/,
    )[0] ?? '';
  if (
    guidanceWords.test(orderPart) ||
    /\b(?:harga|rupiah|biaya|menit|lama|durasi|refund)\b|\bberapa\s+(?:jam|hari)\b/.test(
      orderPart,
    )
  )
    return null;
  const selected = (Object.keys(groups) as ChatOrderGroup[]).filter((group) =>
    groups[group].test(orderPart),
  );
  const asksForTimingOrStatus =
    /\b(?:kapan|kenapa|status|apakah|sudah selesai belum)\b/.test(orderPart);
  const kind = countWords.test(orderPart)
    ? 'count'
    : listWords.test(orderPart) || (selected.length && !asksForTimingOrStatus)
      ? 'list'
      : null;
  if (!kind) return null;
  return { kind, groups: selected } as const;
}

export function orderCollectionIntent(
  question: string,
  previousQuestion?: string,
) {
  const direct = classifyCollection(question);
  if (orderNoun.test(question)) return direct;
  if (!previousQuestion || !orderNoun.test(previousQuestion)) return null;
  const previous = classifyCollection(previousQuestion);
  if (!previous) return null;
  if (/^(?:lanjut|berikutnya|halaman \d+)[?!. ]*$/.test(question)) {
    return previous.kind === 'list' ? previous : null;
  }
  if (
    !/^(?:(?:kalau|kalo|terus|lalu)\s+)?(?:yang\s+)?(?:sudah\s+)?(?:berapa\s+)?(?:aktif|berjalan|selesai|kelar|batal|dibatalkan|dijadwalkan ulang|menunggu pembayaran)(?:\s+(?:ada )?berapa)?[?!. ]*$/.test(
      question,
    )
  )
    return null;
  return direct
    ? ({
        ...direct,
        kind: countWords.test(question) ? 'count' : previous.kind,
      } as const)
    : null;
}
