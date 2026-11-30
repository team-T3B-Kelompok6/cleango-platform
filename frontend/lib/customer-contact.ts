/** Kontak customer: tampilan kanonik 08 dan tautan WhatsApp 62. */

/** Nomor HP Indonesia kanonik; teks berhuruf/@ dan format lain ditolak. */
function canonicalPhone(value: unknown) {
  const raw = String(value ?? '').trim();
  if (!raw || /[A-Za-z@]/.test(raw)) return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 9 || digits.length > 15) return '';
  const canonical = digits.startsWith('62')
    ? '0' + digits.slice(2)
    : digits.startsWith('0')
      ? digits
      : '0' + digits;
  return canonical.startsWith('08') ? canonical : '';
}

/** Tampilan seragam: 08..., untuk 08/62/+62/legacy 8. */
export function displayPhone(value: unknown) {
  return canonicalPhone(value);
}

/** Nomor siap kirim untuk wa.me: 62... */
export function waPhone(value: unknown) {
  const canonical = canonicalPhone(value);
  return canonical ? '62' + canonical.slice(1) : '';
}
