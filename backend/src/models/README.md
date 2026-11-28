# models

Folder ini hanya memuat definisi tabel dan relasi Drizzle ORM — bukan query, bukan logika bisnis.

- **Skema & relasi** → `src/models/` (di sini)
- **Query data** → `src/repositories/`
- **Aturan bisnis** → `src/services/`
- **Tipe DTO & kontrak** → `src/types/`

Jangan taruh query SQL mentah, pemanggilan `db.execute`, atau aturan bisnis di folder ini.
