# CleanGo REST API

Base URL lokal: `http://127.0.0.1:3001`.

Error JSON: `{ "message": "Pesan error", "code": "APP_ERROR" }`.

## Authentication

- `POST /api/auth/login` — kontrak login frontend admin (`username`, `password`, `remember`)
- `POST /api/customer/auth/register`
- `POST /api/customer/auth/login`
- `GET /api/customer/auth/me` — Bearer token
- `POST /api/admin/auth/login`
- `GET /api/admin/auth/me` — Bearer token admin

Akun dummy lokal dari `database.sql`: `admin@cleango.id` / `321321`.
Password disimpan sebagai hash bcrypt.

## Customer catalog

- `GET /api/customer/categories`
- `GET /api/customer/categories/:id`
- `GET /api/customer/services?search=&category=`
- `GET /api/customer/services/:id`

Hanya data aktif yang dikembalikan.

## Admin categories

- `GET /api/admin/categories`
- `GET /api/admin/categories/:id`
- `POST /api/admin/categories`
- `PATCH /api/admin/categories/:id`
- `DELETE /api/admin/categories/:id`

## Admin services

- `GET /api/admin/services?search=&category=`
- `GET /api/admin/services/:id`
- `POST /api/admin/services`
- `PATCH /api/admin/services/:id`
- `DELETE /api/admin/services/:id`

Admin endpoint membutuhkan Bearer token dengan role admin. Controller
memvalidasi nama, harga `>= 0`, durasi `> 0`, kategori, ID, query, dan boolean.
Semua SQL hanya berada pada model dan memakai placeholder `?`.

## Web admin resources

Seluruh endpoint berikut membutuhkan Bearer token admin dan menyediakan
`GET` daftar, `GET /:id`, `POST`, `PATCH /:id`, serta `DELETE /:id`:

- `/api/services` — layanan, harga, durasi, kategori, status, dan fasilitas
- `/api/faqs` — pertanyaan, jawaban, kategori, dan status publikasi
- `/api/staff` — nama petugas, nomor WhatsApp, wilayah, dan status kerja
- `GET /api/orders` dan `GET /api/orders/:id` — data pesanan untuk dashboard admin

ID pada respons dikirim sebagai string agar sesuai dengan dynamic route Next.js.
Validasi gagal memakai status `400` dengan `errors` per kolom.

## Booking pelanggan

Rute di bagian ini memerlukan Bearer token pelanggan. Daftar, detail, dan perubahan menggunakan kepemilikan booking dari akun yang terautentikasi.

| Metode dan rute | Kegunaan |
| --- | --- |
| `GET /api/customer/bookings/availability?date=YYYY-MM-DD&service=...` | Cek ketersediaan slot. Parameter `service` opsional dan menerima ID atau slug. |
| `GET /api/customer/bookings` | Daftar booking pelanggan beserta status pembayaran. |
| `POST /api/customer/bookings` | Buat atau gunakan ulang reservasi dengan `serviceId`, `date`, dan `time`. Alamat utama dipakai bila `addressId` tidak dikirim. |
| `GET /api/customer/bookings/:id` | Ambil detail dan periksa pembayaran digital yang masih perlu direkonsiliasi. |
| `POST /api/customer/bookings/:id/cancel` | Batalkan booking yang memenuhi syarat. |
| `POST /api/customer/bookings/:id/reschedule` | Ubah `date` dan `time` untuk booking yang memenuhi syarat. |
| `POST /api/customer/bookings/:id/pay` | Lanjutkan pembayaran dengan `method` bernilai `cash` atau `qris`. |
| `GET /api/customer/bookings/:id/tracking` | Ambil status pelacakan dan estimasi untuk booking milik pelanggan. |
| `GET /api/customer/bookings/:id/review` | Ambil ulasan booking. |
| `POST`, `PUT`, atau `PATCH /api/customer/bookings/:id/review` | Buat atau sunting ulasan sesuai metode. |
| `POST /api/customer/bookings/:id/review/photos` | Tambahkan foto ulasan. |
| `DELETE /api/customer/bookings/:id/review/photos/:photoId` | Hapus foto dari ulasan booking. |

Pembayaran QRIS memakai Midtrans. Lihat [kontrak pembayaran dan webhook](MIDTRANS.md) untuk rekonsiliasi dan format respons pembayaran.

## Chatbot Boo

- `GET /api/customer/chat/suggestions` mengembalikan saran pertanyaan. Bearer token opsional.
- `POST /api/customer/chat` menerima JSON dengan `message` serta `history`, `orderReference`, atau `faqIds` sesuai konteks. Bearer token diperlukan untuk jawaban yang mengakses pesanan pelanggan. Gunakan ID yang dikembalikan dalam `faqChoices` saat pelanggan memilih nomor FAQ.
- `POST /api/customer/chat/analyze-image` memerlukan Bearer token pelanggan. Kirim isi berkas langsung sebagai body dengan `Content-Type` JPEG, PNG, atau WebP, maksimal 5 MiB. Hasilnya berupa penilaian visual tanpa mengubah tarif.

## Notifikasi pelanggan

Rute notifikasi memerlukan Bearer token pelanggan.

- `GET /api/customer/notifications` mengambil notifikasi milik akun.
- `PATCH /api/customer/notifications/:id/read` menandai satu notifikasi sebagai dibaca.
- `POST /api/customer/notifications/devices` mendaftarkan token perangkat push.
- `DELETE /api/customer/notifications/devices` menghapus pendaftaran token perangkat tersebut.
