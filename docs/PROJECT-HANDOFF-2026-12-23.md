# Project Handoff — Hybrid Living World RPG
## Snapshot dokumentasi 2026-12-23

Dokumen ini adalah titik mulai untuk melanjutkan pekerjaan setelah percakapan panjang atau ketika konteks chat baru digunakan. Baca dokumen ini bersama `SPEC.md`, `README.md`, dan dokumen arsitektur universal.

## 1. Identitas dan arah proyek

Repositori: `mezzo18/hybrid-living-world-rpg`

Runtime/implementasi: Perchance (JavaScript ES modules di lingkungan browser/iframe).

Visi: **Universal Modular Living World Simulation Engine** — satu engine simulasi dunia deterministik yang dapat disajikan sebagai Text RPG, Pixel RPG, dan kelak bentuk presentasi/genre lain melalui adapter. Simulasi tidak boleh dikunci pada renderer.

Dokumen arsitektur tambahan:
- `docs/architecture/UNIVERSAL-MODULAR-LIVING-WORLD-ENGINE.md`

## 2. Status implementasi yang terlihat pada main saat snapshot dibuat

Berdasarkan `README.md`, `SPEC.md`, dan `AI-TEST.md` pada branch `main` yang diperiksa saat dokumentasi ini dibuat:

- README menandai **M2.2.1 — Emotion Data Foundation + review fix klasifikasi versi** selesai.
- Source dan bundle pada commit implementasi `7ce94d2f9e793d7f8469606244e19dbc74c3ecd2` diverifikasi GitHub Actions: 277/277 lulus pada source, published bundle, dan generated bundle; setiap suite dijalankan dua kali dengan hasil identik.
- Node.js 22.24.0 benar-benar digunakan oleh GitHub Actions. Ini membuktikan eksekusi Node di CI, bukan eksekusi lokal ChatGPT atau Perchance.
- Golden M0 `32c31f71fe07a438` tetap cocok; integration A/B `35ed6058a4c17d20` dilaporkan tidak berubah.
- Review fix menggunakan parsing numerik versi snapshot; `m2.10.0` dan `m2.20.0` tidak lagi salah diklasifikasikan sebagai pra-emotion. `validateSnapshot` menolak format malformed sebelum migrasi.
- Engine version tetap `m2.2.0`; nomor milestone dan engine version tidak selalu identik.
- Batas M2.2.1 tetap: belum ada stimulus/decay emosi atau pengaruh emosi pada scheduler/keputusan NPC.
- Detail temuan, perubahan, commit, bukti tes, dan keputusan penerimaan tercatat di `docs/changelog/M2.2.1-REVIEW-FIX.md`.
- AI-TEST tetap membedakan restore-and-continue dari true event replay; jangan menyebut keduanya sebagai hal yang sama.

Status ini berdasarkan source/diff dan log CI yang diaudit; hasil browser/Worker tambahan tetap ditandai sebagai laporan dari sesi Perchance.

## 3. Aturan kerja dan batas tanggung jawab

### Implementasi
- Prechance mengerjakan kode runtime, UI, dan pengujian di lingkungan Perchance.
- User mengirimkan laporan/perubahan implementasi dan memublikasikannya ke GitHub.
- ChatGPT tidak boleh menyuruh Prechance mengambil kode dari GitHub sebagai sumber runtime kecuali user secara eksplisit mengubah alur ini.
- GitHub adalah salinan audit/review untuk ChatGPT, bukan sumber eksekusi Perchance.

### Audit dan dokumentasi
- ChatGPT memeriksa perubahan GitHub setelah user menyatakan perubahan sudah dipush.
- ChatGPT membedakan pemeriksaan source code dari eksekusi tes yang benar-benar dijalankan.
- ChatGPT bertanggung jawab memperbarui dokumentasi proyek setelah satu bagian/milestone selesai, dengan bukti yang tersedia.
- Update dokumentasi harus dipisahkan dari branch kerja implementasi agar tidak tertimpa oleh push Prechance.

## 4. Strategi pemisahan dokumentasi Git

- Perubahan dokumentasi ChatGPT dibuat di branch khusus: `docs/project-documentation`.
- Jangan menggabungkan dokumentasi ke branch implementasi secara otomatis.
- Gunakan file baru dengan path unik untuk catatan arsitektur, keputusan, dan snapshot handoff.
- Jangan mengedit file implementasi atau file yang dikelola Prechance hanya untuk menambahkan catatan.
- Sebelum setiap commit dokumentasi, periksa branch target dan isi file/path agar tidak menimpa perubahan yang baru masuk.
- Penggabungan branch dokumentasi ke `main` harus dilakukan secara sadar melalui review/PR atau keputusan eksplisit user.
- Jika branch implementasi bergerak maju, dokumentasi branch dapat diperbarui dengan perubahan terbaru melalui proses merge/rebase yang diperiksa, bukan force-push.
- Jangan pernah mengklaim perubahan telah masuk GitHub sebelum tool mengonfirmasi commit/branch berhasil.

## 5. Keputusan arsitektur universal yang telah dibahas

1. Satu World Core, satu WorldState, satu simulasi untuk semua presentation mode.
2. Text RPG dan Pixel RPG harus dapat menggunakan dunia yang sama.
3. Top-down 2D adalah kandidat renderer Pixel pertama, bukan batasan engine.
4. Isometric dan 3D adalah adapter masa depan.
5. Spatial simulation (koordinat, region, navigasi, collision, interaksi ruang) terpisah dari renderer.
6. Domain system modular: Character, Psychology, Memory, Cognition, Relationship, Society, Economy, Ecology, Conflict/War, dan lain-lain.
7. Modul baru memakai kontrak yang jelas: identitas/versi, dependencies/capabilities, owned state, APIs/commands, subscriptions/events, validators, transaction boundaries, replay compatibility, migrations, dan test hooks.
8. NPC dan kelompok harus menghasilkan perilaku emergent dari kondisi, tujuan, pengetahuan, hubungan, kemampuan, sumber daya, dan situasi — bukan skrip manual satu karakter satu karakter.
9. War/Conflict menjadi contoh modul yang mengorkestrasi data dari modul lain melalui event/command, tanpa mengambil alih state milik modul tersebut.
10. AI boleh memperkaya dialog/narasi/interpretasi, tetapi tidak menjadi otoritas perubahan state.
11. Core dapat berevolusi dengan versioning; klaim yang benar adalah sebagian besar domain system dapat ditambahkan tanpa menulis ulang core, bukan core tidak pernah berubah.

Rincian lengkap ada di dokumen Universal Modular Living World Engine.

## 6. Catatan penting tentang blueprint induk

- Blueprint Teknis Lengkap — Hybrid Living World RPG v1.0 adalah dokumen induk awal yang diberikan user.
- Arah universal harus diintegrasikan ke blueprint tersebut tanpa menghapus struktur/keputusan lama yang masih berlaku.
- Pada audit terbaru, `docs/BLUEPRINT.md` tersedia di branch `docs/project-documentation`. Laporan implementasi menyatakan file ini byte-identik dengan `src/BLUEPRINT.md` pada proyek Perchance.
- File blueprint tersebut berada di branch dokumentasi; jangan menyimpulkan bahwa file sudah ada di `main` sebelum PR dokumentasi digabung.
- Dokumen arsitektur tambahan yang dibuat di sini bukan pengganti blueprint v1.0.

## 7. Aturan teknis yang wajib dipertahankan

- Deterministic seeded RNG; jangan gunakan `Math.random()` untuk simulasi.
- Jangan menggeser RNG stream utama saat membuat data modul baru; gunakan fork stream yang stabil per entitas/tujuan bila sesuai.
- World clock, bukan jam komputer.
- Stable ordering dan canonical serialization/hash.
- Transaction atomik: validasi sebelum commit; kegagalan tidak boleh meninggalkan mutasi parsial.
- Snapshot migration harus version-gated dan terpisah dari event replay.
- Event replay tidak boleh mengarang data historis yang tidak ada pada payload lama.
- Character Schema v1 tidak diubah tanpa rencana migrasi eksplisit.
- State ownership per modul harus ditegakkan.
- UI, renderer, NPC, dan AI tidak boleh memutasi WorldState secara langsung.

## 8. Langkah kerja berikutnya

1. Review dokumen arsitektur universal ini bersama blueprint v1.0 asli.
2. Simpan kembali Blueprint v1.0 asli ke repository pada path yang disepakati, atau buat versi integrasi baru tanpa menghapus sumber aslinya.
3. Audit kontrak modul yang sudah ada di `living-world/shared/contracts/system-contract.js` dan bandingkan dengan kebutuhan Module Manifest di dokumen arsitektur.
4. Jangan menghentikan atau merombak milestone berjalan hanya karena arah universal diperluas; perubahan fondasi harus kompatibel dan berbasis audit.
5. Setelah satu milestone implementasi selesai dan diverifikasi, perbarui catatan milestone/handoff secara terpisah pada branch dokumentasi.

## 9. Bukti dan batas verifikasi snapshot

Sumber yang diperiksa:
- `README.md`, `SPEC.md`, `AI-TEST.md`, `living-world/character/emotion.js`, `living-world/core/state-validator.js`, dan `living-world/tests/emotion.test.js` pada commit implementasi M2.2.1 review fix.
- Diff commit `7ce94d2f9e793d7f8469606244e19dbc74c3ecd2`.
- Log GitHub Actions run `51393286218`, termasuk source, published bundle, dan generated bundle jobs.

GitHub Actions menjalankan Node.js 22.24.0 dan menghasilkan 277/277 tes lulus pada ketiga jalur, dua kali identik. Sesi dokumentasi ini tidak menjalankan Perchance atau browser preview secara langsung; hasil browser/Worker berasal dari laporan implementasi Perchance.

---
Snapshot diperbarui setelah review M2.2.1 pada 2026-12-24. Perbarui lagi berdasarkan bukti baru; jangan menganggap status ini selalu terbaru.
