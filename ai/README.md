# CleanGo — CS AI dan algoritma operasional

**Boo Customer Service AI** memakai Groq untuk chat dan, jika diaktifkan, analisis foto.
ETA perjalanan, risiko terlambat, dan perkiraan selesai memakai algoritma di Express.

## Runtime aktif

- CS AI dan analisis foto: `backend/src/modules/chatbot/`.
- Routing OSRM dan aturan jadwal: `backend/src/modules/tracking/tracking.controller.ts`.
- Rumus waktu selesai: `backend/src/lib/work-estimate.ts`.
- Jalankan backend, frontend, MySQL/Laragon, dan Flutter seperti biasa. **Python tidak perlu dijalankan.**
- Key Groq tetap di backend. Tidak ada key di aplikasi Flutter atau bundle web.
- [Alur lengkap, rumus, file, dan batasan](docs/CS_AI_DAN_ALGORITMA.md).

## Cleanup eksperimen ML

Kode Python/Flask, model Joblib, metrik, dan dokumentasi eksperimen ML tersedia di
riwayat Git. Salinan dataset olahan dipindahkan ke arsip lokal PBL di luar repositori.
Untuk konfigurasi dan pengujian Boo, lihat [panduan AI-04](docs/AI-04.md).
