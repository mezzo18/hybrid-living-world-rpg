# Living World RPG — mulai dari sini

Engine-first RPG dunia hidup deterministik, dibangun mengikuti **BLUEPRINT.md**
(Blueprint Teknis Lengkap Hybrid Living World RPG v1.0). Keputusan platform dan
scope per milestone ada di **SPEC.md** — baca SPEC dulu sebelum mengubah arsitektur.

## Status: M2.1.0 — Personality Foundation ✅ (234/234 browser, bundle & Worker; golden tidak berubah)

M1.1.1 maintenance: teks status Buat Dunia Baru diperbaiki (sebelumnya menampilkan fragmen kode mentah) dan label Advance Time diperjelas hanya memajukan waktu dunia. M2.1: personality lima trait per NPC sebagai fondasi data (detail di SPEC.md §M2.1.0 dan `living-world/character/personality.js`).

## Status sebelumnya: M1.1.0 — Character Foundation / Basic Life Simulation ✅ terintegrasi ke Perchance (195/195 browser & Worker; panel preview NPC terverifikasi)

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
- `core/event-replay.js` — true event replay (`replayEvents`, registry reducer; default TIME_ADVANCED + LOCATIONS_CREATED + NPC_POPULATION_CREATED sejak M2.1) (M0.1.2).
- `character/` — Character Schema M1.0: `character-schema.js` (kontrak + WorldRules), `character-validator.js` (satu sumber kebenaran validasi), `character-factory.js`, `character-repository.js` (adapter di atas persistence existing), `register-character.js` (integrasi transaksi). Typedef lama di `shared/types/character.js` kini arsip legacy Blueprint, bukan kontrak runtime.
- `core/world-manager.js` — buat dunia, majukan waktu, dispatch event, snapshot/restore.
- `persistence/` — repository snapshot di atas memori (tes, tidak durable) dan kv/IndexedDB (UI, durable dalam profil browser).
- `tests/` — suites M0.1.2 (111 tes) + character-schema/factory/integration (41 tes) + character-rules M1.0.1 (10 tes) + character-rules-hardening M1.0.2 (17 tes) + character-simulation M1.1 (16 tes) + personality M2.1/M2.1.1 (39 tes) = 234 tes;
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

Implementasi sengaja belum mencakup emosi/belief/memori, autonomous planning,
pathfinding, ekonomi/upah, produksi, inventori umum, maupun AI. Rincian dan
asumsi simulasi ada di SPEC.md.

### M2.1.0 — Personality Foundation

- Personality fondasi data: lima trait integer 0..100 (sociability, curiosity,
  caution, persistence, cooperativeness; default netral 50) tersimpan di
  `WorldState.personalities` — satu-satunya sumber definisi/validasi di
  `character/personality.js`. Schema karakter M1.0 tidak diubah.
- Generasi deterministik per NPC dari fork RNG `personality:<npcId>` (rentang
  20..80) tanpa menggeser stream RNG manager; tercatat dalam event
  `NPC_POPULATION_CREATED`; replay merekonstruksi dari payload persisten.
- Migrasi snapshot pra-M2.1 saat restore: entri hilang memperoleh default 50×5.
- Personality BELUM memengaruhi scheduler/keputusan NPC (batasan M2.1);
  UI menampilkan trait pada detail NPC (hanya membaca state).

Pengujian source langsung:
`node ai/run-source-tests.mjs`

Bundle M2.1 terbaru (`ai/m0-test-bundle.js`, 234 tes) dibangun dari source
Perchance dengan esbuild dan terverifikasi di Worker dua run identik;
salinan source untuk review ChatGPT dipublikasikan ke GitHub sebagai salinan
pemeriksaan (bukan sumber runtime).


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
`ai/m0-golden.json` (m2.1.1: 234/234 tes, skenario finalHash `32c31f71fe07a438`, tick 43650, integrasi A/B `35ed6058a4c17d20`).

Untuk pembaca web yang tidak bisa menjalankan JavaScript di iframe (parameter
top-level `?m0test=1` terbukti tidak diteruskan ke iframe), ada jalur publik
tanpa JS: laporan `https://user.uploads.dev/file/1630e9a19ab0960f8117b87f96f21fbb.json`,
bundle `https://user.uploads.dev/file/c1e23bd87d9aff95cc9a44b0205bd31d.js`, dan salinan teksnya
`https://user.uploads.dev/file/84d0ba656e949c5695973aca9d062da6.txt`
— semuanya terverifikasi bisa di-fetch langsung (HTTP 200).
