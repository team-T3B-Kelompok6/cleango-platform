export interface PasswordResetEmailContent {
  html: string;
  text: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderPasswordResetEmail(
  resetUrl: string,
  ttlMinutes: number,
): PasswordResetEmailContent {
  const href = escapeHtml(resetUrl);
  const ttl =
    Number.isFinite(ttlMinutes) && ttlMinutes > 0 ? Math.round(ttlMinutes) : 0;
  const ttlHtml = ttl
    ? `<p style="margin:0 0 24px;font-size:13px;line-height:1.6;color:#4a5a52;">Tautan ini berlaku ${ttl} menit dan hanya dapat dipakai sekali.</p>`
    : '';
  const ttlText = ttl
    ? `Tautan ini berlaku ${ttl} menit dan hanya dapat dipakai sekali.`
    : '';

  const html = `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Atur ulang kata sandi CleanGo</title>
</head>
<body style="margin:0;padding:24px;background:#ecf7f1;font-family:Arial,Helvetica,sans-serif;color:#1f2a24;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;">
<tr>
<td style="padding:32px 24px;">
<p style="margin:0 0 24px;font-size:20px;font-weight:700;letter-spacing:0.5px;color:#0a805b;">cleango</p>
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:#1f2a24;">Atur ulang kata sandi CleanGo</h1>
<p style="margin:0 0 24px;font-size:15px;line-height:1.6;">Kami menerima permintaan untuk mengatur ulang kata sandi akun CleanGo Anda. Tekan tombol di bawah ini untuk membuat kata sandi baru.</p>
<p style="margin:0 0 24px;"><a href="${href}" style="display:inline-block;padding:14px 24px;border-radius:8px;background:#0a805b;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none;">Atur ulang</a></p>
<p style="margin:0 0 8px;font-size:13px;line-height:1.6;color:#4a5a52;">Jika tombol tidak berfungsi, buka tautan berikut:</p>
<p style="margin:0 0 24px;font-size:13px;line-height:1.6;word-break:break-all;"><a href="${href}" style="color:#0a805b;">${href}</a></p>
${ttlHtml}<p style="margin:0;font-size:13px;line-height:1.6;color:#4a5a52;">Jika Anda tidak meminta pengaturan ulang kata sandi, abaikan email ini.</p>
</td>
</tr>
</table>
</body>
</html>`;

  const text = [
    'Atur ulang kata sandi CleanGo',
    '',
    'Buka tautan berikut untuk membuat kata sandi baru:',
    resetUrl,
    '',
    ...(ttlText ? [ttlText, ''] : []),
    'Jika Anda tidak meminta pengaturan ulang kata sandi, abaikan email ini.',
  ].join('\n');

  return { html, text };
}
