# Living World RPG — mulai dari sini

Engine-first RPG dunia hidup deterministik, dibangun mengikuti **BLUEPRINT.md**
(Blueprint Teknis Lengkap Hybrid Living World RPG v1.0). Keputusan platform dan
scope per milestone ada di **SPEC.md** — baca SPEC dulu sebelum mengubah arsitektur.

## Status: M2.3.0 — Memory Core Foundation ✅ (diterima setelah audit Pegi; 368/368 GitHub Actions Node CI, source/published/generated bundle dua run identik; snapshot integrity review-fix selesai)

M2.3.0: Memory Core Foundation diterima — MemoryRecord append-only + Working Memory bounded (maks. 8), event/replay resmi, dan validasi snapshot dua arah record↔MEMORY_STORED (detail di `specs/M2.3.0-MEMORY-CORE-FOUNDATION.md` dan `changelog/M2.3.0-ACCEPTANCE.md`). M2.2.3: Emotion Replay Compatibility; M2.2.2: Emotion Dynamics Foundation. M2.2.1: emosi per NPC sebagai fondasi data terpisah (detail di SPEC.md §M2.2.1 dan `living-world/character/emotion.js`). M2.1: personality lima trait per NPC (SPEC.md §M2.1.0, `living-world/character/personality.js`). M1.1.1 maintenance: teks status Buat Dunia Baru diperbaiki dan label Advance Time diperjelas.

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
- `tests/` — suites M0.1.2 (111 tes) + character-schema/factory/integration (41 tes) + character-rules M1.0.1 (10 tes) + character-rules-hardening M1.0.2 (17 tes) + character-simulation M1.1 (16 tes) + personality M2.1/M2.1.1 (39 tes) + emotion M2.2.1 (43 tes) + emotion dynamics M2.2.2 (27 tes) + emotion replay M2.2.3 (17 tes) + memory M2.3.0 (21 tes) + memory-simulation M2.3.0 (26 tes) = 368 tes;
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


### M2.2.1 — Emotion Data Foundation

- Emosi fondasi data per NPC: `{characterId, valence (int 0..100, default 50 netral), arousal (int 0..100, default 20), lastUpdatedTick (int>=0), lastStimulusType (string|null, default null)}` tersimpan di `WorldState.emotions` — satu sumber definisi/validasi di `character/emotion.js`. Valence/arousal adalah konvensi simulasi internal, bukan klaim ilmiah tentang emosi manusia. Character Schema v1 & legacy `character.psychology` tidak diubah; emosi tidak ditulis ke psychology.
- Baseline deterministik TANPA RNG (tidak menggeser stream mana pun): NPC populasi baru memperoleh entri dengan `lastUpdatedTick` = tick pembuatan eksplisit, dalam transaksi `NPC_POPULATION_CREATED` yang sama (payload `emotions` aditif).
- Validasi ketat: decimal/NaN/Infinity/string angka/tipe salah/di luar rentang/field hilang/properti asing ditolak; collection menolak duplikat, entri yatim, dan karakter tanpa entri. State validator memeriksa `emotions` bila hadir (pola personalities).
- Migrasi snapshot pra-m2.2.0 saat restore (version-gated, sesudah checksum asli terverifikasi): karakter tanpa entri memperoleh baseline tick 0; entri yang ada divalidasi dan dipertahankan. Deterministik & idempotent; personality/lifeStates/karakter tidak diubah; kegagalan tanpa mutasi parsial. World kosong tetap valid tanpa entri emosi.
- Replay aditif: reducer menerapkan `emotions` hanya bila payload membawanya (divalidasi penuh & atomik); event historis tanpa `emotions` direplay persis seperti M2.1.1 — emosi tidak dikarang saat replay (kompatibilitas replay penuh ditangani M2.2.3).
- API baca: `WorldManager.getEmotion(characterId)` / `getEmotions()` (clone read-only). Emosi BELUM memengaruhi scheduler/keputusan NPC (batasan M2.2.1; tanpa stimulus/decay); UI menampilkan emosi pada detail NPC (hanya membaca state).

Pengujian source langsung:
`node ai/run-source-tests.mjs`

Bundle M2.2.1 terbaru (`ai/m0-test-bundle.js`, 272 tes) dibangun dari source
Perchance dengan esbuild dan terverifikasi di Worker dua run identik;
salinan source untuk review Pegi dipublikasikan ke GitHub sebagai salinan
pemeriksaan (bukan sumber runtime).


## Status milestone terbaru — M2.3.0 Memory Core Foundation

**Diterima setelah audit Pegi.** Engine `m2.3.0`, suite `M2.3.0`, 368/368 tes pada source, published bundle, dan generated bundle melalui GitHub Actions (Node.js 22.24.0; dua run identik per job). Golden M0 `32c31f71fe07a438`, tick 43650. Snapshot schema tetap 1; tidak ada migration atau default memory sintetis.

- Long-term MemoryRecord append-only dengan ID deterministik `mem_<event.id>`, provenance, dan timestamp world clock.
- Working memory berupa daftar terurut maksimal 8 referensi ke record milik owner yang sama.
- API resmi: `storeMemory`, `setWorkingMemory`, dan read APIs clone-only pada WorldManager.
- Replay reducers: `MEMORY_STORED` dan `WORKING_MEMORY_UPDATED`.
- Snapshot integrity review-fix mengikat record ↔ event `MEMORY_STORED` dua arah: ID, payload, target, timestamp, dan urutan event sumber; event tanpa record maupun record tanpa event ditolak. Snapshot hasil manipulasi tetap ditolak walau checksum dihitung ulang.
- Tidak termasuk: perception/awareness, automatic memory formation, retrieval, consolidation, compression, forgetting/retention, beliefs, cognition, AI/LLM memory, atau memory-driven action selection.

Implementasi: [7285283](https://github.com/mezzo18/hybrid-living-world-rpg/commit/7285283a9404891f992524b2e52ab321e3340518), review-fix: [fbf56b8](https://github.com/mezzo18/hybrid-living-world-rpg/commit/fbf56b8a890726245c148fa038af9a7a6289583b), bundle final: [b4c27ba](https://github.com/mezzo18/hybrid-living-world-rpg/commit/b4c27bad5cb72eafe760faaa4b8dac4c43a3605e), CI: [51745530418](https://github.com/mezzo18/hybrid-living-world-rpg/actions/runs/51745530418). Rincian audit ada di `changelog/M2.3.0-ACCEPTANCE.md`.

## Aturan main untuk sesi berikutnya

1. Patuhi SPEC.md: event adalah jalur resmi perubahan; AI tidak menulis state langsung;
   tidak ada `Math.random()`/`Date.now()` di logika simulasi.
2. Semua perubahan state harus lewat transaksi (WorldManager.dispatch / advance*);
   snapshot harus bisa di-restore persis (hash sama).
3. Naik milestone sesuai urutan SPEC (M1 Character → M2 Psychology/Memory → …).
   Tambah tes di `living-world/tests/` untuk setiap sistem baru, lalu jalankan tes.
4. `BLUEPRINT.md` adalah acuan eksternal (Pegi share) — jangan diedit isinya;
   perubahan keputusan catat di SPEC.md.

## Cara verifikasi cepat

Buka generator → klik "Jalankan Tes M0" → semua tes `PASS`. Lalu: majukan 60 menit
(revision +1, event TIME_ADVANCED tercatat), Simpan, muat ulang halaman, klik Muat →
hash dunia sama seperti sebelum simpan.

## Dites AI lain

Protokol lengkap ada di `AI-TEST.md`. Singkatnya: AI browser membuka
`?m0test=1` dan membaca panel JSON; AI sandbox menjalankan satu file
`ai/m0-test-bundle.js`; AI teks memverifikasi tempelan JSON terhadap
`ai/m0-golden.json` (m2.2.0: 272/272 tes, skenario finalHash `32c31f71fe07a438`, tick 43650, integrasi A/B `35ed6058a4c17d20`).

Untuk pembaca web yang tidak bisa menjalankan JavaScript di iframe (parameter
top-level `?m0test=1` terbukti tidak diteruskan ke iframe), ada jalur publik
tanpa JS: laporan `https://user.uploads.dev/file/6dc6e89f26bf4352f7388abe79a079c8.json`,
bundle `https://user.uploads.dev/file/eb223469eb1613cc47dac577ba098533.js`, dan salinan teksnya
`https://user.uploads.dev/file/7e0887ac87d4ad1b49d167e58caa9da4.txt`
— semuanya terverifikasi bisa di-fetch langsung (HTTP 200).
