# Uji Perchance — Perbaikan Pegi Tahap G Ronde 3

Status artefak: `READY_FOR_PERCHANCE_RUNTIME_TEST_NOT_ACCEPTED`.
ZIP ini berisi koreksi atas temuan audit R2. Tes lokal Node telah dijalankan;
runtime Perchance dan GitHub Actions belum dijalankan untuk R3.

## 1. Pasang source patch

Gunakan source dari ZIP `hybrid-living-world-rpg-tahapg2-pegi-repair-r3.zip`.
Pastikan `perchance/index.html`, `living-world/`, dan tes berasal dari ZIP yang sama.
Jangan menggunakan `ai/m0-test-bundle.js` lama untuk menguji patch; bundle publik
belum dibangun ulang dari source R3.

## 2. Tes source engine dari halaman Perchance

1. Buka halaman Perchance dari source patch R3.
2. Klik **Jalankan Tes Engine**.
3. Tunggu seluruh suite selesai. Pada OPPO A5s RAM 3 GB, preview mungkin perlu
   waktu lebih lama; jangan menganggap halaman gagal sebelum hasil/watchdog jelas.
4. Simpan JSON laporan hasil tes dari panel hasil.

Kriteria lulus:

- `total`: `833`
- `passed`: `833`
- `failed`: `0`
- golden seed `12345`: `32c31f71fe07a438`
- golden tick: `43650`

Tes regresi baru mencakup:
- Reorder `characters` tanpa seluruh otoritas domain harus ditolak atomik.
- Penambahan record pada koleksi multi-owner harus diperiksa per-field.
- Pause menunggu frame/checkpoint aktif sebelum mengembalikan status `PAUSED`.
- Snapshot world+session yang sudah ditangkap tidak boleh membaca ulang manager
  setelah masuk antrean IndexedDB.

Jika total berbeda, jangan menyimpulkan lulus berdasarkan angka lama.
Sertakan JSON lengkap dan console error bila ada kegagalan.

## 3. Smoke test persistence dan session di UI

1. Buat atau muat dunia, lalu klik **Siapkan Dunia Pixel2D**.
2. Klik **Play** dan biarkan sesi aktif sedikitnya 5–6 detik.
3. Pastikan tick dunia bertambah.
4. Klik **Pause** dan tunggu status pause selesai. Setelah status `PAUSED`
   dilaporkan, pastikan tick tidak bertambah lagi.
5. Klik **Resume**, lalu gunakan **Sleep 480**. Pastikan tick maju 480 menit
   melalui SessionDriver.
6. Tunggu status checkpoint selesai, lalu refresh halaman.
7. Siapkan kembali Pixel2D. Pastikan tick hasil muat sama dengan tick terakhir
   yang benar-benar tersimpan; tidak ada offline catch-up.
8. Setelah reload, status sesi harus mulai `STOPPED`; pengguna harus menekan
   Play secara eksplisit.

Kriteria lulus:
- Checkpoint tidak dilaporkan berhasil sebelum Promise storage selesai.
- Snapshot dunia dan session state diambil pada titik capture yang sama.
- Pause baru dinyatakan selesai setelah operasi frame sebelumnya selesai.
- Setelah status PAUSED, tidak ada frame yang memanggil runtime.
- Setelah reload, world snapshot dan session state konsisten.
- Tidak ada segmen committed yang dijalankan ulang.

## 4. Bukti yang harus dikirim untuk audit

- JSON hasil `833/833` dari Perchance.
- Console error/warning yang relevan (jika ada).
- Tick dan status sesi sebelum refresh serta setelah reload.
- Konfirmasi storage yang dipakai (kv-plugin/IndexedDB atau fallback memory).
- Bukti tes Pause saat frame/checkpoint sedang tertunda bila harness menyediakan
  cara menjalankan skenario tersebut.

Jika Perchance memakai fallback memory, reload tidak membuktikan durable
persistence. Uji reload hanya valid sebagai bukti durable bila UI menunjukkan
kv-plugin/IndexedDB pada profil browser tersebut.

## 5. Batas penerimaan

Lulus Node lokal bukan pengganti tes Perchance. Setelah bukti runtime tersedia,
Pegi mengaudit ulang artefak yang sama. Status tetap bukan `ACCEPTED` sampai
mezzo18 memberi persetujuan eksplisit. Jangan membuat changelog penerimaan
sebelum tahap tersebut.
