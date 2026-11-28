Sumber Brain: D:/LX/Luxios-Brain/brain/vault/Backup Protocol.md
SHA256: CBE5F4CF8428D216A2C62242A6A67BA819F8022A905A15FDAD6884488911714E

# Protokol Perubahan dan Backup

[[brain/README|Brain Index]] · [[brain/Knowledge Map|Knowledge Map]] · [[memory/owner-preferences|Preferensi pemilik]]

## Sebelum mengubah

1. Ikuti [[brain/CORE|CORE]] terlebih dahulu. Untuk recall, baca Notes Index dan catatan relevan; Brain Index/Knowledge Map hanya bila topik belum ditemukan. Baca protokol backup ini sebelum perubahan persisten serta aturan proyek terkait.
2. Sebelum perubahan file, konfigurasi, data, atau struktur yang sudah ada, buat salinan kondisi awal di `brain/vault/backup/` dengan path relatif asal dan timestamp.
3. Backup untuk hal penting/berisiko (misalnya konfigurasi, data, proyek, atau perubahan yang sulit dipulihkan) boleh dan harus dibuat segera tanpa meminta izin; backup saja tidak mengubah sumber.
4. Jangan menimpa backup. Buat folder sesi/timestamp baru; pertahankan backup sebelumnya.
5. Sebelum mengubah sumber, beri tahu pemilik dengan format: **"Saya akan mengubah [hal spesifik] dan backup-nya ada di `D:\LX\Luxios-Brain\brain\vault\backup\[folder timestamp]\`."**
6. Jika pemilik sudah secara jelas meminta perubahan spesifik, permintaan itu menjadi izin untuk perubahan tersebut setelah backup terverifikasi; jangan tanya izin yang sama lagi. Tanyakan dulu jika cakupan, target, atau dampak masih ambigu. Jangan perluas perubahan ke hal lain.

## Pengecualian dan batas

- Backup penting boleh dibuat diam-diam dan langsung, tanpa menunggu suruhan atau izin; ini hanya menyalin kondisi awal dan tidak mengubah sumber.
- Permintaan eksplisit pemilik untuk perubahan spesifik memberi izin mengerjakan perubahan tersebut setelah backup. Untuk perubahan yang belum diminta atau cakupan yang belum jelas, sampaikan rencana dan tunggu persetujuan/penjelasan sebelum mengubah sumber.
- Jika backup tidak dapat dibuat atau diverifikasi, jangan lanjut mengubah sumber. Jelaskan kendalanya dan minta arahan.
- Jangan mengklaim backup aman sebelum memeriksa keberadaan dan isi salinannya.
- Untuk perubahan yang tidak menghasilkan file/data persisten, misalnya jawaban chat biasa, backup tidak diperlukan.
- Tindakan sensitif, penghapusan, transaksi, publikasi, perubahan jaringan, dan tindakan eksternal tetap butuh persetujuan spesifik; backup bukan izin untuk tindakan tersebut.

## Retensi backup (ditetapkan 26 Oktober 2026)

- `brain\vault\Detention\`: backup usang/tidak digunakan. Masa tahan 1 bulan, dihitung dari tanggal file masuk Detention (bukan tanggal backup dibuat). Setelah 1 bulan, hapus hanya jika tidak dibutuhkan; cek dulu isinya.
- `brain\vault\VIP\`: backup pemulihan/keamanan penting. Tidak dihapus otomatis.
- Pemindahan ke Detention/VIP adalah relokasi, bukan penimpaan. Jangan menghapus backup tanpa persetujuan spesifik pemilik.
- Log masuk Detention (26 Oktober 2026, tanggal jatuh tempo tinjau 26 November 2026):
  - `Detention\2026-10-23T*` (42 folder backup sesi tema/logo/SSH/Brain 23 Oktober).
  - `Detention\2026-10-26T-cleanGo-prd-v23\...\PRD_CleanGo-v2.2-before-v2.3.md`.
- Backup sebelum retensi ini: `backup\2026-10-26T-retention-rule\`.

## Aturan tes dan pelajaran

- Simpan tes sementara/eksperimen bug di `D:\LX\Tes Bug\<nama-bug>\`, satu folder bernama jelas untuk tiap bug. Jangan memenuhi proyek atau Brain dengan artefak tes sementara.
- Jangan menyalin tes ke lokasi itu jika tes memang harus hidup di proyek untuk regresi/CI atau merupakan bagian perubahan yang diminta. Pertahankan tes penting dalam proyek; aturan ini menargetkan eksperimen sementara.
- Setelah investigasi, catat temuan yang sudah terverifikasi dan dapat dipakai ulang sebagai pelajaran ringkas di Brain, dengan tautan `[[wikilink]]` ke bug/proyek terkait. Jangan menyimpan dugaan sebagai fakta.
- Hapus artefak tes sementara hanya setelah memastikan isinya milik tes tersebut dan tidak ada data pengguna/perubahan proyek yang ikut terhapus. Jika perlu menghapus hasil tes, backup dulu bila masih bernilai.

## Setelah perubahan

1. Verifikasi backup, perubahan, dan tautan `[[wikilink]]`.
2. Beri tahu pemilik apa yang berubah, lokasi backup, dan hasil verifikasi.
3. Simpan protokol ini sebagai rujukan. Pada pekerjaan berikutnya ikuti urutan CORE; baca protokol ini sebelum perubahan persisten dan catatan Brain yang relevan sesuai kebutuhan.
