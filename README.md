# Living World RPG — mulai dari sini

Engine-first RPG dunia hidup deterministik, dibangun mengikuti **BLUEPRINT.md**
(Blueprint Teknis Lengkap Hybrid Living World RPG v1.0). Keputusan platform dan
scope per milestone ada di **SPEC.md** — baca SPEC dulu sebelum mengubah arsitektur.

## Status: Blueprint v1.4 B1–B13 + Koreksi Audit Pegi Tahap A–F + Koreksi Arsitektur Lanjutan Tahap G ✅ terimplementasi lokal (engine m2.17.0, 801/801 tes — **READY_FOR_PEGI_REAUDIT**, menunggu audit ulang Pegi) (801/801 bundle Worker x2 identik hash `d26a12c4` + runner publik --twice goldenMatch; golden `32c31f71fe07a438` & integrasi `35ed6058a4c17d20` tidak berubah). M2.3.1 adalah fondasi batch B0 di bawah program ini; M2.3.0: **DITERIMA** untuk lingkup Memory Core Foundation termasuk review-fix integritas snapshot (audit Pegi: `docs/changelog/M2.3.0-ACCEPTANCE.md` di GitHub; CI independen 368/368 pada ketiga job — status penerimaan ditetapkan Pegi, bukan klaim Sane menjalankan ulang tes penerimaan). Penerimaan program B1–B13 + koreksi menunggu audit ulang Pegi; changelog penerimaan BELUM ditulis sebelum audit ulang tersebut (status koreksi: READY_FOR_PEGI_REAUDIT, bukan ACCEPTED — rincian & deviasi: `CORRECTION-DEVIATIONS.md`).

M2.3.1: retrieval deterministik read-only — `retrieveMemories(manager, query)` di `living-world/character/memory-retrieval.js` menyaring MemoryRecord milik satu owner (filter AND antar-dimensi, OR dalam array; sort priority/newest/oldest/insertion; limit default 8 maks 32; hasil deep clone) tanpa mengubah state/event/RNG/Working Memory (SPEC.md §M2.3.1). M2.3.0: fondasi memory — long-term MemoryRecord append-only + working-memory index maks 8, hanya via transaksi/event resmi (SPEC.md §M2.3.0, `living-world/character/memory.js` + `memory-simulation.js`). M2.2.3: kompatibilitas replay emosi — `replayEvents` mentah tidak berubah, API baru `replayEventsWithEmotionMigration` menambahkan baseline hanya untuk snapshot pra-m2.2.0 dengan dua hash berbeda (SPEC.md §M2.2.3, `living-world/core/event-replay.js`). M2.2.2: dinamika emosi — stimulus terstruktur + decay deterministik (SPEC.md §M2.2.2, `living-world/character/emotion-simulation.js`). M2.2.1: emosi per NPC sebagai fondasi data terpisah (SPEC.md §M2.2.1, `living-world/character/emotion.js`). M2.1: personality lima trait per NPC (SPEC.md §M2.1.0, `living-world/character/personality.js`). M1.1.1 maintenance: teks status Buat Dunia Baru diperbaiki dan label Advance Time diperjelas.

Program Blueprint v1.4 (kontrak §73–98, urutan §95; seluruhnya additif — collections state baru opsional, golden/integrasi standar tidak pernah berubah): B1 Registry/WriteBarrier (§74), B2 SessionDriver (§75.1), B3 WorldRuntime+Scheduler (§75.2–75.6), B4 LifeStateV2/Biology (§77), B5 Psychology (§78), B6 Perception (§79), B7a Memory Lifecycle (§80), B7b Cognition (§81), B8 Spatial (§82), B9 Action System (§83), B10 Society/Economy/Ecology (§84–86), B11 Conflict non-lethal/Quest/Player/AI Gateway (§87–89.2), B12 WorldReadModel + Pixel2D adapter (§89.3), B13 SnapshotEnvelopeV2 + Migration Registry + Two-Slot Recovery + LOD disabled default (§90–91) — 747 tes pada penyelesaian B13, kini **785 tes** setelah koreksi audit Pegi Tahap A–F (+38: ownership-barrier 8, runtime-purity 6, session-pending 7, journal-ambiguous 9, pixel-integration 8). Koreksi: A ownership/write-barrier multi-writer + read barrier, B proposal purity & RNG checkpoint per segmen, C SessionDriver pending world-time, D journal ambiguous pointer commit + generation safety, E integrasi Pixel2D aktif di `index.html`, F audit B4–B11 tanpa pelanggaran terbukti baru. Rincian arsitektur & keputusan lokal ada di SPEC.md §Blueprint v1.4.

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
- `core/event-replay.js` — true event replay (`replayEvents`, registry reducer `DEFAULT_REPLAY_REDUCERS` — sejak M2.1 default memuat TIME_ADVANCED + LOCATIONS_CREATED + NPC_POPULATION_CREATED, kini diperluas seluruh reducer B1–B13 = 128 event type) (M0.1.2); sejak M2.2.3 juga `replayEventsWithEmotionMigration` (lapisan kompatibilitas di atas replay mentah, tanpa mengubah semantiknya); sejak M2.3.0 juga reducer MEMORY_STORED + WORKING_MEMORY_UPDATED.
- `character/` — Character Schema M1.0: `character-schema.js` (kontrak + WorldRules), `character-validator.js` (satu sumber kebenaran validasi), `character-factory.js`, `character-repository.js` (adapter di atas persistence existing), `register-character.js` (integrasi transaksi). Typedef lama di `shared/types/character.js` kini arsip legacy Blueprint, bukan kontrak runtime.
- `core/world-manager.js` — buat dunia, majukan waktu, dispatch event, snapshot/restore.
- `persistence/` — repository snapshot di atas memori (tes, tidak durable) dan kv/IndexedDB (UI, durable dalam profil browser).
- `tests/` — suites M0.1.2 (111 tes) + character-schema/factory/integration (41 tes) + character-rules M1.0.1 (10 tes) + character-rules-hardening M1.0.2 (17 tes) + character-simulation M1.1 (16 tes) + personality M2.1/M2.1.1 (39 tes) + emotion M2.2.1 (43 tes) + emotion-simulation M2.2.2 (27 tes) + emotion-replay M2.2.3 (17 tes) + memory M2.3.0 (21 tes; 17 fondasi + 4 review-fix integritas snapshot) + memory-simulation M2.3.0 (26 tes) + memory-retrieval M2.3.1 (29 tes) + suites Blueprint v1.4 B1–B13 (350 tes baru) + suites koreksi audit Pegi (ownership-barrier 8 + runtime-purity 6 + session-pending 7 + journal-ambiguous 9 + pixel-integration 8 = 38) = 785 tes;
  jalankan dari UI ("Jalankan Tes M0") atau `await LivingWorldM0.runM0Tests()` di console preview.

UI di `index.html`: buat dunia (seed + worldId), maju 60 menit / 1 jam / 24 jam /
30 hari, simpan-muat ke IndexedDB browser sendiri, ekspor-impor snapshot JSON,
event log, World Inspector (JSON state + hash), hasil tes M0. Panel **Pixel2D (aplikasi utama sejak koreksi Tahap E)**: bootstrap peta demo 16×12 + wall, populasi & penempatan tervalidasi, WorldRuntime + SessionDriver (Play/Pause/Resume/Sleep lewat TimeControls), gerak WASD/panah via PlayerIntent + executor Movement B8 resmi, renderer hanya membaca WorldReadModel committed (termasuk `maps`).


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

- Review fix klasifikasi versi (M2.2.1): batas migrasi emosi dibandingkan secara NUMERIK terhadap m2.2.0 (`parseEngineVersion`) — m2.10.0/m2.20.0 bukan lagi pra-emotion; `validateSnapshot` menolak format engineVersion malformed (mis. `m2.invalid`). Versi engine tetap m2.2.0; schema emosi/personality/scheduler/RNG/replay tidak berubah.


### M2.2.2 — Emotion Dynamics Foundation

- Stimulus: `applyEmotionStimulus(manager, {characterId, stimulusType, valenceDelta, arousalDelta, sourceEventId?, sourceCharacterId?})` — delta integer eksplisit dari caller (label stimulus tidak pernah dipetakan otomatis ke efek), decay tertunda diterapkan dulu, clamp 0..100, lewat transaksi `EMOTION_STIMULUS_APPLIED` (targetIds tepat satu; sourceEventId di `cause.eventIds`).
- Decay: `advanceEmotionDecay(manager)` — 1 poin per jam dunia penuh (`clock.calendar.minutesPerHour`) menuju valence 50 / arousal 20 tanpa melewati baseline; hanya entri tersimpan; tanpa perubahan = tanpa event. Tidak ada perubahan struktur entri emosi.
- Replay: kedua reducer memakai helper murni yang sama dengan service (validasi penuh sebelum draft disentuh); event historis tetap kompatibel. Snapshot tetap schema versi 1.
- Emosi BELUM memengaruhi scheduler/selectAction (batasan M2.2.2).

### M2.3.0 — Memory Core Foundation

- Long-term memory: `WorldState.memories` — MemoryRecord append-only immutable berprovenance (sourceType direct/reported/inferred, timestamp dunia, confidence/importance/emotionalImpact, referensi karakter/lokasi/event sumber tervalidasi). ID deterministik `mem_<event.id>`; caller tidak pernah memilih ID/timestamp. Schema+validator satu sumber di `character/memory.js`.
- Working memory: `WorldState.workingMemories` — satu entry terurut per owner, maksimum 8 referensi (MAX_WORKING_MEMORY_ITEMS) ke record miliknya sendiri; clear menghapus entry. Keduanya key opsional yang hanya muncul pada transaksi pertama — snapshot lama tanpa fields restore hash-identik (tanpa migrasi/default sintetis).
- API resmi saja yang boleh bermutasi: `storeMemory(manager, input)` + `setWorkingMemory(manager, {ownerId, memoryIds})` lewat event `MEMORY_STORED`/`WORKING_MEMORY_UPDATED` (reducer replay memvalidasi penuh; event working no-op ditolak saat replay). Baca: `getMemory`/`getMemories`/`getWorkingMemory` (clone read-only).
- SENGAJA belum ada di M2.3.0: automatic perception/formation, retrieval (ditambahkan M2.3.1), consolidation, compression, forgetting/retention, beliefs, cognition, AI-generated memory (batasan M2.3.0). Memory tidak memengaruhi scheduler/action selection.
- Review fix integritas snapshot (saran audit Pegi sebelum penerimaan; versi tetap m2.3.0): state-validator mengikat setiap record ke event `MEMORY_STORED` penyimpanannya dua arah (payload sama persis, targetIds, timestamp, urutan eventId sumber, dan sebaliknya setiap event wajib ada record-nya) — snapshot yang diedit lalu checksum-nya dihitung ulang tetap ditolak restore. +4 tes tamper (memory 17→21). **M2.3.0 DITERIMA** untuk lingkup ini (audit Pegi di `docs/changelog/M2.3.0-ACCEPTANCE.md`; implementation commits `7285283` feat, `fbf56b8a` fix, `7051396` CI bundle, `b4c27bad` bundle regen; CI independen 368/368 tiga job). Sinkronisasi status ini dokumentasi saja (2026-12-25, atas jawaban Pegi) — kode/event/schema/versi M2.3.0 tidak diubah oleh sinkronisasi ini.

### M2.3.1 — Memory Retrieval Foundation

- Retrieval terstruktur read-only: `retrieveMemories(manager, query)` (`living-world/character/memory-retrieval.js`) — query tertutup `{ownerId wajib, memoryTypes?, sourceTypes? (direct|reported|inferred), relatedCharacterIds?, locationIds?, minConfidence?/minImportance? 0..1 inklusif, fromTick?/toTick? inklusif ≤ tick kini, sort? priority|newest|oldest|insertion (default priority), limit? 1..32 (default 8)}`. Filter digabung AND antar-dimensi, OR dalam satu array; related/location tak terdaftar = input invalid (throw); owner tak dikenal → `null` (pola `getMemories`).
- Ranking deterministik: priority = importance desc → confidence desc → tick desc → ID asc (code-point, bukan localeCompare); newest/oldest serupa per kontrak spec; insertion = urutan append. Hasil `{ok, ownerId, currentTick, sort, totalMatches, returnedCount, truncated, memories}` — memories deep clone per owner (isolasi owner terjaga).
- Read-only murni: tanpa event baru, tanpa konsumsi RNG, tanpa perubahan hash/revision/eventLog/Working Memory; tidak ada auto-promotion — caller memilih hasil lalu memanggil `setWorkingMemory` secara eksplisit (dua langkah terpisah). Tanpa semantic search/embeddings/LLM; `emotionalImpact` tidak ikut ranking.
- Kompatibilitas: ENGINE_VERSION m2.3.0 → m2.3.1, suite M2.3.0 → M2.3.1; snapshot schema tetap versi 1; `memory.js`, `memory-simulation.js`, reducer, state-validator, WorldState shape, dan Character Schema **tidak diubah** dari M2.3.0. 368 tes lama tetap lulus; golden M0 `32c31f71fe07a438`, integrasi `35ed6058a4c17d20`, scheduler 7200 aksi tidak berubah. +29 tes (`memory-retrieval.test.js`) = 397 tes.
- **Belum diterima** — menunggu audit Pegi. Changelog penerimaan M2.3.1 belum ditulis sebelum audit tersebut. Catatan status terkini: setelah dokumen induk v1.4 & paket handoff tersedia dan statusnya jelas (kesimpulan Pegi 2026-12-25), program B1–B13 diimplementasikan lengkap secara lokal (lihat §Blueprint v1.4 di SPEC.md); penerimaan program menunggu audit Pegi.

### M2.2.3 — Emotion Replay Compatibility

- `replayEvents()` TIDAK diubah (tetap replay mentah: event historis tanpa `payload.emotions` tetap tanpa emosi karangan). API baru `replayEventsWithEmotionMigration(initialSnapshot, events, options)` di `core/event-replay.js`: replay mentah dulu, lalu hanya untuk snapshot awal pra-emosi (`isPreEmotionSnapshot`: absen/m0/m1/m2.0/m2.1) baseline emosi ditambahkan via `applyEmotionMigration()` yang sama dengan restore — entri tercatat (termasuk hasil stimulus/decay) dipertahankan.
- Hasil membedakan `historicalReplayHash` (mentah) dan `finalHash` (pasca-migrasi) + `compatibilityMigration{applied, sourceEngineVersion, policy: 'emotion-baseline-m2.2.0', addedCharacterIds}`; snapshot m2.2.0+ apa adanya (kedua hash identik). Migrasi tervalidasi penuh, atomik (gagal -> `REPLAY_MIGRATION_FAILED`, state mentah utuh), tanpa event sintetis dan tanpa mengubah eventLog/revision/nextEventSeq/RNG.

Pengujian source langsung:
`node ai/run-source-tests.mjs`

Bundle terbaru (`ai/m0-test-bundle.js`, engine m2.17.0, 747 tes) dibangun dari source
Perchance dengan esbuild dan terverifikasi di Worker dua run identik +
runner publik `--twice` terhadap bundle terpublikasi; salinan source
untuk review Pegi dipublikasikan ke GitHub sebagai salinan
pemeriksaan (bukan sumber runtime).


## Aturan main untuk sesi berikutnya

1. Patuhi SPEC.md: event adalah jalur resmi perubahan; AI tidak menulis state langsung;
   tidak ada `Math.random()`/`Date.now()` di logika simulasi.
2. Semua perubahan state harus lewat transaksi (WorldManager.dispatch / advance*);
   snapshot harus bisa di-restore persis (hash sama).
3. Naik milestone sesuai urutan SPEC (M1 Character → M2 Psychology/Memory → …).
   Tambah tes di `living-world/tests/` untuk setiap sistem baru, lalu jalankan tes.
4. `BLUEPRINT.md` adalah acuan eksternal (Pegi share) — jangan diedit isinya;
   perubahan keputusan catat di SPEC.md.
5. `MASTER-ARCHITECTURE.md` adalah arsitektur induk proyek (pemilik mezzo18,
   arsitek/auditor Pegi, implementer Sane) — patuhi sebagai aturan tertinggi;
   `SPEC.md` adalah pemetaan adaptasi platformnya di Perchance. Status yang
   tertulis di dalam dokumen induk (draf/gate) berlaku apa adanya dan hanya
   berubah atas persetujuan mezzo18 melalui Pegi.

## Cara verifikasi cepat

Buka generator → klik "Jalankan Tes M0" → semua tes `PASS`. Lalu: majukan 60 menit
(revision +1, event TIME_ADVANCED tercatat), Simpan, muat ulang halaman, klik Muat →
hash dunia sama seperti sebelum simpan.

## Dites AI lain

Protokol lengkap ada di `AI-TEST.md`. Singkatnya: AI browser membuka
`?m0test=1` dan membaca panel JSON; AI sandbox menjalankan satu file
`ai/m0-test-bundle.js`; AI teks memverifikasi tempelan JSON terhadap
`ai/m0-golden.json` (m2.17.0: 747/747 tes, skenario finalHash `32c31f71fe07a438`, tick 43650, integrasi A/B `35ed6058a4c17d20`).

Untuk pembaca web yang tidak bisa menjalankan JavaScript di iframe (parameter
top-level `?m0test=1` terbukti tidak diteruskan ke iframe), ada jalur publik
tanpa JS: laporan `https://user.uploads.dev/file/bb74966fc872d9ec35a063f41588d740.json`,
bundle `https://user.uploads.dev/file/11db2648566a29ed462e942477a264d7.js`, dan salinan teksnya
`https://user.uploads.dev/file/65de7b3b79323fd92c9a27cec396f0ce.txt`
— semuanya terverifikasi bisa di-fetch langsung (HTTP 200).
