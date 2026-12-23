# Living World RPG — mulai dari sini

Engine-first RPG dunia hidup deterministik, dibangun mengikuti **BLUEPRINT.md**
(Blueprint Teknis Lengkap Hybrid Living World RPG v1.0). Keputusan platform dan
scope per milestone ada di **SPEC.md** — baca SPEC dulu sebelum mengubah arsitektur.

## Status: M1.1.0 — Character Foundation / Basic Life Simulation ✅ core source 195/195 PASS; UI + bundle pipeline verification pending

Sudah terimplementasi di `living-world/`:

- `shared/types/` — kontrak data bersama (typedef JSDoc): WorldState, WorldTime,
  WorldEvent, ActionProposal, CharacterState (lengkap untuk M1).
- `shared/contracts/system-contract.js` — ID sistem + peta kepemilikan data (§3.2).
- `shared/utilities/` — stable stringify (JSON kanonik, kunci terurut) + hash cyrb53.
- `core/seeded-rng.js` — RNG deterministik (mulberry32), tanpa `Math.random()`.
- `core/world-clock.js` — kalender konfigurabel, tick = menit sejak epoch dunia.
- `core/event-bus.js` — pub/sub berurutan, error handler terisolasi.
- `core/transaction-manager.js` — validasi event + commit atomik via draft clone.
- `core/state-validator.js` — validasi invariant state & snapshot (M0.1.1).
- `core/event-replay.js` — true event replay minimal (`replayEvents`, registry reducer; default hanya TIME_ADVANCED) (M0.1.2).
- `character/` — Character Schema M1.0: `character-schema.js` (kontrak + WorldRules), `character-validator.js` (satu sumber kebenaran validasi), `character-factory.js`, `character-repository.js` (adapter di atas persistence existing), `register-character.js` (integrasi transaksi). Typedef lama di `shared/types/character.js` kini arsip legacy Blueprint, bukan kontrak runtime.
- `core/world-manager.js` — buat dunia, majukan waktu, dispatch event, snapshot/restore.
- `persistence/` — repository snapshot di atas memori (tes, tidak durable) dan kv/IndexedDB (UI, durable dalam profil browser).
- `tests/` — suites M0.1.2 (111 tes) + character-schema/factory/integration (41 tes) + character-rules M1.0.1 (10 tes) + character-rules-hardening M1.0.2 (17 tes) = 179 tes;
  jalankan dari UI ("Jalankan Tes M0") atau `await LivingWorldM0.runM0Tests()` di console preview.

UI di `index.html`: buat dunia (seed + worldId), maju 60 menit / 1 jam / 24 jam /
30 hari, simpan-muat ke IndexedDB browser sendiri, ekspor-impor snapshot JSON,
event log, World Inspector (JSON state + hash), hasil tes M0.


### M1.1.0 — pekerjaan yang sedang dibangun

- Generator NPC berbasis SeededRNG fork per sequence; tidak mengonsumsi stream
  RNG dunia utama.
- Life state dinamis dipisahkan dari Character Schema v1 yang tertutup:
  hunger, thirst, fatigue, health, inventory dasar, lokasi, job, aktivitas.
- Lokasi awal residential/workplace, Action Registry EAT/DRINK/SLEEP/WORK/REST,
  dan scheduler deterministik per jam dunia.
- Pembuatan populasi atomik: karakter dan life state masuk dalam transaksi yang sama.
- Acceptance target: 10 NPC × 30 hari, dua run seed sama identik.

Implementasi sengaja belum mencakup psikologi/memori, autonomous planning,
pathfinding, ekonomi/upah, produksi, inventori umum, maupun AI. Rincian dan
asumsi simulasi ada di SPEC.md.

Pengujian source langsung:
`node ai/run-source-tests.mjs`

Bundle historis M1.0 (regresi lama, belum berisi M1.1):
`node ai/run-tests.mjs ./ai/m0-test-bundle.js --twice`

Bundle M1.1 terbaru dibangun otomatis dari source melalui GitHub Actions ke
`ai/m1-test-bundle.js`; workflow menguji source, bundle M1.1, dan bundle historis
secara terpisah.


## Aturan main untuk sesi berikutnya

1. Patuhi SPEC.md: event adalah jalur resmi perubahan; AI tidak menulis state langsung;
   tidak ada `Math.random()`/`Date.now()` di logika simulasi.
2. Semua perubahan state harus lewat transaksi (WorldManager.dispatch / advance*);
   snapshot harus bisa di-restore persis (hash sama).
3. Naik milestone sesuai urutan SPEC (M1 Character → M2 Psychology/Memory → …).
   Tambah tes di `living-world/tests/` untuk setiap sistem baru, lalu jalankan tes.
4. `BLUEPRINT.md` adalah acuan eksternal (ChatGPT share) — jangan diedit isinya;
   perubahan keputusan catat di SPEC.md.

## Cara verifikasi cepat

Buka generator → klik "Jalankan Tes M0" → semua tes `PASS`. Lalu: majukan 60 menit
(revision +1, event TIME_ADVANCED tercatat), Simpan, muat ulang halaman, klik Muat →
hash dunia sama seperti sebelum simpan.

## Dites AI lain

Protokol lengkap ada di `AI-TEST.md`. Singkatnya: AI browser membuka
`?m0test=1` dan membaca panel JSON; AI sandbox menjalankan satu file
`ai/m0-test-bundle.js`; AI teks memverifikasi tempelan JSON terhadap
`ai/m0-golden.json` (m1.0.0: 179/179 tes, skenario finalHash `32c31f71fe07a438`, tick 43650, integrasi A/B `35ed6058a4c17d20`).

Untuk pembaca web yang tidak bisa menjalankan JavaScript di iframe (parameter
top-level `?m0test=1` terbukti tidak diteruskan ke iframe), ada jalur publik
tanpa JS: laporan `https://user.uploads.dev/file/df45908f99278f9f2fdf94197e1b1999.json`,
bundle `https://user.uploads.dev/file/a59c22587bb02910d784c03325fcb1db.js`, dan salinan teksnya
`https://user.uploads.dev/file/eb1afb48939d0929ba18c71796e16b36.txt`
— semuanya terverifikasi bisa di-fetch langsung (HTTP 200).
