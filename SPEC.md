# SPEC — Hybrid Living World RPG (adaptasi Perchance)

Acuan desain lengkap: `BLUEPRINT.md` (Blueprint v1.0 dari Pegi share).
Arsitektur induk: `MASTER-ARCHITECTURE.md` — aturan tertinggi pekerjaan proyek
ini (versi rancangan tertulis di dalamnya apa adanya, termasuk status draf/gate);
file ini adalah pemetaan adaptasi platformnya di Perchance.
File ini mencatat pemetaan blueprint → implementasi di generator ini, dan scope tiap milestone.
Jika SPEC dan BLUEPRINT bertentangan soal *perilaku/arsitektur*, BLUEPRINT menang (di bawah MASTER-ARCHITECTURE.md).
Jika soal *stack/runtime*, SPEC menang karena Perchance berjalan di iframe browser.

## Prinsip yang tidak boleh dilanggar (blueprint §1, §3, §19)

1. Dunia adalah satu sistem yang saling memengaruhi; perubahan mengalir dari satu
   event valid melalui sistem terkait (bukan AI mengarang perubahan terpisah).
2. World Core = sumber kebenaran state. World Orchestrator (nanti) = urutan proses.
   Event & Transaction System = jalur resmi perubahan dunia.
3. AI tidak boleh mengubah state dunia langsung. AI menghasilkan usulan/output
   terstruktur → validasi skema + fakta dunia → engine yang mengeksekusi → hasil
   disimpan sebagai input eksternal agar replay deterministik (§13.4).
4. NPC tidak mengubah dunia langsung; NPC mengusulkan ActionProposal, engine
   memvalidasi precondition/sumber daya/aturan (§3.5, §12).
5. Determinism wajib (§21): seeded RNG (tidak ada `Math.random()` di simulasi),
   world clock (bukan waktu komputer), urutan pemrosesan stabil, versi ruleset dicatat.
6. Setiap modul punya kepemilikan data jelas (§3.2). Modul lain tidak mengedit
   domain milik modul lain tanpa API/transaksi.

## Pemetaan stack

| Blueprint (asli) | Di generator ini (Perchance) |
|---|---|
| TypeScript, Node.js 20+ | ES modules JavaScript di `src/living-world/` |
| Interface TS (kontrak §3) | Typedef JSDoc di `shared/types/*.js` |
| PostgreSQL + JSONB | kv-plugin (IndexedDB per-browser), snapshot JSON |
| pgvector (semantic memory, opsional) | ditunda sampai Memory Engine (M2+) |
| Zod validation | validator manual di transaction-manager (tanpa dependensi) |
| Node Test Runner | harness tes mandiri `tests/run-tests.js`, dijalankan dari UI / page_eval |
| Provider adapter AI (§13.3) | nanti: adapter di atas generateText (ai-text-plugin) |
| UI Web/VN terpisah (§2) | `index.html` + panel World Inspector |
| Multiplayer | di luar cakupan v1 (§24) — tidak dibangun |

Struktur folder mengikuti blueprint §26 dengan prefix `living-world/`:

```
src/living-world/
  shared/types/{world,character,event,action}.js
  shared/contracts/system-contract.js
  shared/utilities/{stable-stringify,hash}.js
  core/{seeded-rng,world-clock,event-bus,transaction-manager,state-validator,event-replay,world-manager}.js
  persistence/{database,world-repository}.js
  tests/{assert,clock.test,world.test,determinism.test,run-tests}.js
  index.js
```

## M0 — Technical Foundation (scope saat ini)

Sumber: blueprint §4, §20 Tahap 0, §21, §26.

- Kontrak bersama: WorldState, WorldTime, WorldEvent, ActionProposal (typedef).
- SeededRNG: mulberry32 + hash seed (string/angka), fork deterministik, get/set state.
- WorldClock: kalender konfigurabel (daftar hari per bulan), advance absolut dalam
  satuan menit internal; `tick` = total menit sejak Tahun 1 Bulan 1 Hari 1 00:00.
- EventBus: subscribe topik eksak / `*`, urutan registrasi, handler menerima clone,
  error handler diisolasi (dicatat, tidak menghentikan publish).
- TransactionManager: validasi kontrak event (id unik, worldId cocok, timestamp valid,
  cause), eksekusi mutator pada draft clone → atomik (gagal = state lama utuh),
  append ke eventLog, revision +1 hanya pada commit sukses.
- WorldManager: buat dunia, `advanceMinutes/Hours/Days` (event TIME_ADVANCED per
  panggilan advance), `dispatch` event record-only, snapshot/restore + checksum hash,
  `nextEventSeq` deterministik (tanpa wall-clock).
- Persistence: WorldRepository di atas database adapter (Memory untuk tes,
  KV/IndexedDB untuk UI). Snapshot = `{kind, version, state, rngState, stateHash}`.
- Tes: clock (60 menit, lintas hari/bulan/tahun, diff), world (advance tidak mengubah
  data lain, event duplikat ditolak, rollback mutator, snapshot round-trip, repository,
  event bus), determinism (dua run identik, replay dari snapshot tengah jalan, RNG).

Definition of Done M0 (blueprint §20 Tahap 0 + §4.3):
buat dunia → majukan tepat 60 menit → data lain tidak berubah; simpan → muat kembali
di sesi baru → state & hash identik.

Catatan penyederhanaan M0 (sengaja, didokumentasikan):
- `eventLog`, `seed`, `calendar`, `nextEventSeq` disimpan di WorldState agar snapshot
  mandiri & replay mudah. Blueprint §3.1 adalah gambaran konseptual; pemisahan tabel
  per entitas adalah urusan PostgreSQL yang tidak ada di sini.
- CharacterState didefinisikan sebagai typedef penuh (§3.2, §5, §6) tetapi belum
  diinstansiasi — itu M1. Di M0 `characters` selalu array kosong.
- TIME_ADVANCED dibuat sekali per panggilan advance (bukan per menit).

## M0.1.1 — Core Integrity & Persistence Hardening (selesai 2026-12-23)

Instruksi: `SPEC-M0.1.1.md` (dari M0.1.0, tanpa sistem baru, tanpa LLM).

- Transaction integrity: draft state divalidasi utuh sebelum commit
  (`core/state-validator.js#validateWorldState`, terpisah dari TransactionManager);
  nested transaction ditolak eksplisit; RNG di-rollback bila transaksi gagal;
  duplikat event ID ditolak; hasil transaksi menambah `errorDetails` terstruktur
  (API string `errors` lama tetap). Event tetap hanya terbit setelah commit.
- Snapshot integrity: metadata menambah `schemaVersion` + `engineVersion`
  (field `version` lama dipertahankan; snapshot M0.1.0 tetap bisa dimuat);
  restore memvalidasi penuh (schema/engine/worldId/ruleset/tick/invariant/rngState/
  checksum) sebelum state aktif disentuh; serialisasi kanonik menolak circular.
  Bentuk WorldState tidak berubah — golden skenario tetap `32c31f71fe07a438`.
- Persistence: repository menambah `appendEvents`/`loadEvents`/
  `loadLatestSnapshot`/`getWorldMetadata`. Adapter memori tidak durable;
  adapter kv/IndexedDB durable hanya dalam profil browser. Tidak ada atomisitas
  lintas-kunci snapshot↔events (eventLog di dalam snapshot adalah sumber kebenaran).
- Tes: 69 total (34 lama utuh + 11 transaction + 12 snapshot + 9 persistence +
  3 integration). Skenario integrasi A/B (§5) identik di semua komponen.
- Artefak publik M0.1.1 (laporan/bundle/txt) ditautkan di AI-TEST.md; versi
  engine berikutnya wajib regenerasi bersamaan.

## M0.1.2 — Strict Data Contract & Replay Foundation (selesai 2026-12-23)

Targeted hardening di atas M0.1.1 (tanpa sistem baru, tanpa rebuild arsitektur):

- **Strict event contract** (`core/transaction-manager.js`): field wajib
  (`id`, `worldId`, `type`, `timestamp`, `cause.type`, `targetIds`, `payload`)
  harus hadir bertipe benar. Field hadir-tapi-salah-tipe DITOLAK, tidak lagi
  diam-diam diganti default. Default hanya untuk field opsional yang absen:
  `effects → []`, `cause.eventIds → []`. `actorId`/`seed` bila hadir wajib string;
  entri `effects` wajib objek polos dengan `system` string tidak kosong +
  `description` string. Kebijakan cause: referensi bersifat informasional
  (boleh menunjuk event eksternal yang belum ada; event akar tetap sah);
  self-reference dan duplikat internal di `cause.eventIds` ditolak.
- **Strict canonical serialization** (`shared/utilities/stable-stringify.js`):
  hanya null/string/boolean/angka finite/array rapat/objek polos
  (prototipe `Object.prototype` atau `null`). Ditolak eksplisit: undefined,
  NaN/Infinity, BigInt/Symbol/Function, Date/Map/Set/RegExp, class instance &
  prototipe kustom, circular, array sparse/extra-props, kunci simbol,
  non-enumerable, getter/setter (descriptor diperiksa, getter tidak pernah
  dipanggil). Encoding JSON polos identik byte-per-byte dengan M0.1.1 —
  golden skenario standar tetap `32c31f71fe07a438`, integrasi tetap `35ed6058a4c17d20`.
- **RNG strictness** (`core/seeded-rng.js`): `setState` memvalidasi seluruh input
  dulu (seed string tidak kosong/angka finite; state integer uint32; calls
  integer ≥ 0) tanpa koersi, lalu commit atomik. Input invalid melempar error
  dan state RNG sebelumnya utuh. Output `getState()` lama tetap valid.
- **Replay semantics** (`core/event-replay.js`): *restore-and-continue*
  (snapshot + rngState, nama eksplisit `WorldManager.restoreAndContinue`) kini
  dibedakan tegas dari *true event replay* (`replayEvents`). Replay menerapkan
  event tercatat lewat registry reducer (default hanya `TIME_ADVANCED` dari
  `payload.toTime` yang wajib cocok dengan timestamp), menolak duplikat,
  worldId asing, dan urutan tick menurun, melaporkan `firstFailure` pertama,
  tidak pernah menerbitkan ke bus eksternal. Tipe tanpa reducer yang persisten
  (mis. `RNG_DRAW`) dilaporkan `REPLAY_UNSUPPORTED` secara jujur. Field lama
  `replayChecks`/`replayOk` dipertahankan sebagai alias `restoreChecks`/`restoreOk`.
- **Persistence honesty**: tiga tingkatan tidak boleh dicampur — memori
  (non-durable, tes saja), kv/IndexedDB (durable hanya dalam profil browser,
  tunduk eviction; terbukti simpan→reload→muat identik), dan durable server
  persistence (TIDAK diklaim/tidak tersedia untuk engine ini).
- Breaking tightening yang disengaja (terdokumentasi): event salah-tipe yang
  dulu diterima kini ditolak; nilai JS eksotis yang dulu ter-serialisasi
  diam-diam (`Date→{}`, properti undefined terbuang, sparse array) kini ditolak;
  `setState` tidak valid kini throw atomik. Data historis valid & golden tidak berubah.
- Tes: **111 total** (34 lama + 11 transaction + 12 snapshot + 9 persistence +
  3 integration + 15 event-contract + 11 serialization + 7 rng-state +
  9 event-replay). Artefak publik M0.1.2 diregenerasi & ditautkan di AI-TEST.md.

## M1.0 — Character Schema (selesai 2026-12-23, termasuk Addendum Repository Reality)

Fondasi data karakter saja — tanpa autonomy/needs/emosi dinamis/dialog/simulasi psikologi.

- **Kontrak tunggal aktif** di `src/living-world/character/`: `character-schema.js`
  (kontrak + `normalizeWorldRules` + `CHARACTER_SCHEMA_VERSION = 1`),
  `character-validator.js` (satu sumber kebenaran validasi; error terstruktur
  `{code, path, expected, actual}`; gerbang canonical menolak getter/class/dll
  tanpa memanggilnya), `character-factory.js` (`createCharacter(input, worldContext, rules?)`
  + `generateCharacterId(seq)` deterministik dari input eksplisit; tidak mengarang
  konten wajib, hanya mengisi hal teknis terdokumentasi), `character-repository.js`
  (adapter di atas database abstraction M0.1.2 yang sama — memori/kv, bukan server),
  `register-character.js` (integrasi §8 hanya lewat TransactionManager).
- **Bentuk karakter**: `{identity, biological, psychology, capabilities, social,
  lifecycle, metadata}`. Satuan eksplisit: `ageTicks` (menit), `heightMeters`,
  `massKg`. Closed schema: field tak dikenal ditolak; `identity.origin` adalah
  objek bebas asal-usul yang tetap wajib JSON polos. WorldRules yang absen
  berarti aspek itu "tidak dibatasi" secara eksplisit (bukan aturan universal
  yang dikarang engine); sanity minimum selalu berlaku. Capability/personality
  scale hanya ditegakkan bila ruleset mendefinisikannya.
- **Typedef lama** `shared/types/character.js` ditandai LEGACY Blueprint reference
  (arsip, bukan kontrak runtime, tidak dipakai validasi). `DATA_OWNERSHIP`
  ditambah minimal: `capabilities` → character-engine, `temperament` →
  psychology-engine, `social` → society-engine. Schema menyimpan data/referensi
  domain-domain itu; tidak menjalankannya.
- **Integrasi WorldState**: bentuk `WorldState.characters` tidak berubah.
  `state-validator.js` kini memvalidasi SETIAP entri karakter dengan
  `validateCharacter` (delegasi, bukan duplikasi aturan) + mempertahankan
  keunikan ID dan pemeriksaan JSON-safe. Ruleset eksplisit dapat diberikan
  lewat `options.characterRules` (WorldManager constructor / restore /
  TransactionManager constructor); tidak ada global mutable rules.
  `registerCharacter` = validasi → dispatchNew `CHARACTER_CREATED` →
  state-validator atas draft → commit; event terbit hanya setelah commit.
- **Versioning terpisah**: `engineVersion` kini `m1.0.0` (versi snapshot engine),
  `metadata.schemaVersion: 1` adalah versi kontrak karakter. Kebijakan snapshot:
  lini `m0.*` dan `m1.*` diterima, lini tak dikenal ditolak. Snapshot M0 kompatibel
  hanya bila `characters: []` (bentuk runtime aktual M0); entri legacy datar
  nonkosong ditolak eksplisit, bukan dimigrasi diam-diam. `migrateCharacter()`
  saat ini hanya menerima schemaVersion 1 (validasi + clone dalam).
- **Bentuk WorldState tidak berubah** — golden standar tetap `32c31f71fe07a438`,
  integrasi tetap `35ed6058a4c17d20`. Tes 152 total (111 M0.1.2 utuh +
  17 character-schema + 11 character-factory/repository + 13 character-integration),
  browser & Worker identik. Artefak publik M1.0 diregenerasi & ditautkan di AI-TEST.md.
- Keterbatasan yang dinyatakan: replay `CHARACTER_CREATED` = `REPLAY_UNSUPPORTED`
  secara default; repository karakter bersifat memori/kv lokal (bukan durable server).

### M1.0.1 — Ruleset Consistency Hardening (selesai 2026-12-23)

- **Satu sumber aturan per WorldManager**: `characterRules` dari constructor
  diteruskan ke TransactionManager yang sama. `registerCharacter` tidak pernah
  memakai aturan berbeda: rules berbeda dari milik manager ditolak eksplisit
  (`CHARACTER_INVALID @ worldRules`, kesetaraan kanonik); manager tanpa rules
  mengadopsinya dari registrasi sukses pertama (baru setelah commit).
- **Restore**: checksum hanya membuktikan integritas terhadap dirinya sendiri,
  bukan kesesuaian ruleset. `restore(..., {characterRules})` /
  `restoreAndContinue` memvalidasi karakter terhadap ruleset itu; tanpa ruleset
  hanya validasi struktural yang diklaim (`characterRules: null` pada hasilnya).
  `loadSnapshot` mewarisi rules manager aktif dan menolak rules opsi yang
  bertentangan; restore gagal tidak mengubah state/aturan aktif. Ruleset tidak
  pernah ditulis ke snapshot.
- **capabilityScale (keputusan §3)**: nilai kemampuan tidak negatif adalah
  invariant schema universal (perilaku M1.0 dipertahankan); ruleset menentukan
  skala di atas invariant itu dan `capabilityScale` ber-min negatif tidak valid.
- Tes: +10 character-rules (total 162; 152 sebelumnya utuh), browser & Worker identik,
  golden M0 tetap `32c31f71fe07a438`. Tidak ada Math.random()/waktu sistem di jalur karakter.

### M1.0.2 — World Ruleset Adoption & Constructor Safety (selesai 2026-12-23)

- **Constructor (§1)**: `WorldManager({transactionManager, characterRules})` kini
  menyelesaikan ruleset secara eksplisit sebelum manager dibuat — TM tanpa
  ruleset + `characterRules` eksplisit → ruleset **diinjeksi** ke TM (tidak
  lagi diabaikan diam-diam); TM ber-ruleset + `characterRules` berbeda secara
  kanonik → constructor **menolak** (throw); TM ber-ruleset tanpa
  `characterRules` → diwarisi. Invariant selalu: `manager.characterRules`
  setara kanonik `manager.transactions.characterRules`.
- **Restore (§2)**: konsistensi TM-vs-`characterRules` diperiksa SEBELUM
  manager baru dibuat, dan satu `effectiveRules` yang sama dipakai untuk
  validasi snapshot maupun konstruksi manager. Restore dengan TM tanpa
  ruleset + `characterRules` eksplisit kini benar-benar memakai ruleset itu
  di kedua sisi. Restore/loadSnapshot yang gagal tidak mengubah manager aktif.
- **Adopsi aman (§3)**: pada adopsi ruleset pertama (`registerCharacter` saat
  manager belum punya ruleset), sebelum dispatch apa pun: (1) ruleset baru
  divalidasi; (2) **seluruh** karakter lama di state divalidasi terhadap
  ruleset baru termasuk worldId = worldId manager; (3) kandidat divalidasi.
  Satu pelanggaran → adopsi ditolak total: state, rules manager & TM tidak
  berubah, tidak ada event, karakter lama tidak diperbaiki/dihapus/diubah.
  Error adopsi menyertakan `characterId` + path `characters[<indeks>].…`.
  Adopsi tetap hanya berlaku setelah commit registrasi sukses.
- Tes: +17 character-rules-hardening (total 179; 162 sebelumnya utuh),
  §A constructor ×5, §B restore ×4, §C adopsi ×8 (termasuk kasus worldId
  karakter lama yang disimulasikan langsung di state karena jalur publik
  telah menolak worldId asing sejak M1.0). Browser & Worker identik dua run;
  golden M0 tetap `32c31f71fe07a438` / integrasi `35ed6058a4c17d20`.
  Tanpa refactor besar, tanpa perubahan kontrak Character Schema v1.

## M1.1.0 — Character Foundation / Basic Life Simulation (core implemented; source CI 195/195 PASS)

Tujuan mengikuti Blueprint §5 dan §20: NPC dapat dibuat secara deterministik dan
menjalankan rutinitas dasar selama simulasi dunia tanpa pemain. Ini belum M2
Psychology/Memory dan belum M3 Cognition/Autonomy.

Keputusan implementasi:
- Kontrak identitas CharacterState M1.0 tetap tertutup dan tidak dicampur dengan
  data simulasi yang berubah setiap jam. Data dinamis disimpan sebagai ekstensi
  WorldState.lifeStates, satu record per characterId; snapshot lama yang belum
  memiliki field ini tetap valid.
- Generator memakai SeededRNG.fork('m1-npc-' + sequence). Nama, umur, jenis
  kelamin, tinggi, dan massa berasal dari seed + nomor urut; stream RNG utama
  tidak bergeser hanya karena NPC dibuat.
- Populasi dibuat atomik: karakter dan life state didaftarkan dalam satu event
  NPC_POPULATION_CREATED. Lokasi dasar (village-home, village-workshop)
  dibuat melalui transaksi tersendiri.
- Kebutuhan tahap awal: hunger, thirst, fatigue (skala 0–100; makin tinggi =
  makin mendesak). Laju awal adalah parameter simulasi untuk dikalibrasi, bukan
  klaim angka fisiologi universal.
- Persediaan makanan dan air terbatas. EAT/DRINK hanya memulihkan kebutuhan bila
  unit persediaan tersedia. SLEEP dan REST memulihkan fatigue; WORK memerlukan
  job dan lokasi kerja valid.
- Scheduler menghitung perubahan per jam dunia. Untuk simulasi batch, satu event
  TIME_ADVANCED mencakup rentang waktu, seluruh outcome tindakan per NPC/per jam,
  life state akhir, dan pembaruan usia karakter; waktu + seluruh perubahan hidup
  dikomit atomik. API tick scheduler tunggal tetap tersedia sebagai
  NPC_SCHEDULE_TICK. Reducer TIME_ADVANCED mendukung replay data life-state M1.1.
- Action Registry hanya menjalankan handler mutasi draft; WorldManager tetap
  menjadi pemilik commit, validasi, dan event publication. Tidak ada AI atau
  Math.random() dalam simulasi.

Batas scope yang disengaja:
- Belum ada pathfinding/perjalanan, jadwal kompleks, produksi upah, ekonomi,
  inventori umum, relasi sosial dinamis, penyakit, psikologi, memori, goal
  planning, maupun LLM. WORK adalah aktivitas dasar dan belum menciptakan uang
  atau barang. Lokasi berubah langsung sebagai abstraksi tahap awal.
- Angka kebutuhan, persediaan awal, dan prioritas scheduler adalah baseline
  teknis yang perlu diuji/kalibrasi; bukan model biologis realistis final.

Acceptance target:
- Generator deterministik dan tidak menggeser RNG global.
- 10 NPC berhasil hidup selama 30 hari dunia (720 jam), dengan state valid,
  kebutuhan terikat pada 0..100, kegiatan dan jam kerja berjalan.
- Dua simulasi seed sama menghasilkan hash/event log sama; seed berbeda
  menghasilkan dunia berbeda.
- Seluruh tes M0/M1 sebelumnya tetap lulus, plus tes source-native M1.1.0.

Status verifikasi terakhir pada commit e6dacc116f22ffbf380f62cf21268e94e7664630:
- Source-native Node 22.24.0: 195/195 PASS, dua eksekusi identik.
- Golden M0 tetap 32c31f71fe07a438, final tick 43650.
- Bundle historis M1.0.2: 179/179 PASS, dua eksekusi identik.
- Preview UI M1.1: runtime browser/Perchance terverifikasi setelah integrasi dari GitHub (commit 9781e2f) — panel NPC berfungsi (10 NPC, 30 hari, 7200 tindakan), suite 195/195 di browser & Worker, golden tetap. Dua perbaikan adaptasi Perchance: path impor UI dan pemetaan els npc*.
- Workflow build bundle M1.1 otomatis dari source dan menguji hasil build; commit bundle terjadi hanya pada event push. (Workflow CI hanya di repo GitHub; bundle Perchance diregenerasi lokal saat integrasi.)

## M1.1.1 — Maintenance (UI, tanpa perubahan engine)

- Perbaikan teks status Buat Dunia Baru: sebelumnya menampilkan fragmen kode
  mentah `"" + worldId + ""` karena string status memakai `\"` di dalam
  literal single-quote yang dirusak lapisan templating Perchance. Kini memakai
  worldId & seed aktual: `Dunia baru <worldId> dibuat (seed <seed>). ...`
  Mekanisme pembuatan world/RNG/state tidak diubah.
- Advance Time diperjelas hanya memajukan waktu dunia; simulasi kebutuhan &
  aktivitas NPC tetap melalui Simulasikan 30 Hari. Fungsi tombol tidak berubah.

## M2.1.0 — Personality Foundation (217/217 PASS di browser, bundle & Worker)

Fondasi data personality saja — belum memengaruhi keputusan NPC, dan tidak ada
Emotion/Belief/Memory/Goal/Relationship/Social/Moral/LLM/dynamic mutation.

- **Lokasi & schema:** `WorldState.personalities` (opsional, pola `lifeStates`):
  `[{characterId, traits}]`, traits = lima trait wajib integer 0..100
  (sociability, curiosity, caution, persistence, cooperativeness), default
  netral 50. Satu sumber definisi & validasi: `character/personality.js`.
  Character Schema v1 tidak diubah (legacy `psychology.personality.traits`
  tetap array ruleset-driven M1.0); initial WorldState tidak berubah sehingga
  Golden M0 tetap `32c31f71fe07a438` (tick 43650) dan integrasi tetap
  `35ed6058a4c17d20`.
- **Generasi:** `SeededRNG` fork dari parent baru ber-seed dunia (calls=0)
  dengan label `personality:<npcId>`; 5 undian `nextInt(20, 81)`. Nilai hanya
  bergantung pada (seed dunia, characterId): deterministik, tidak menggeser
  stream RNG manager, NPC lama tidak berubah saat populasi ditambahkan.
- **Validasi:** state-validator mendelegasikan ke `validatePersonalityEntry`
  (field tertutup, trait hilang/desimal/string/null/NaN/Infinity/di luar
  0..100 ditolak dengan path field; referensi karakter & duplikat ditegakkan).
  Validator lama tidak dilonggarkan.
- **Event & replay:** payload `NPC_POPULATION_CREATED` dan `LOCATIONS_CREATED`
  kini persisten lengkap (aditif, field lama tetap); reducer replay baru
  merekonstruksi karakter/lifeStates/personalities/lokasi dari payload —
  personality tidak pernah diundi ulang. Event lama tanpa payload lengkap
  gagal replay secara eksplisit.
- **Snapshot & migrasi:** `ENGINE_VERSION` m1.1.0 → m2.1.0; kebijakan snapshot
  diperluas ke lini m2.*. Restore snapshot pra-M2.1 (engineVersion absen/m0/m1)
  mengisi entri yang belum ada dengan default 50×5 (version-gated; checksum
  diverifikasi terhadap state asli dulu). Snapshot m2.* diterima apa adanya
  (hash restore identik). Terbukti juga pada snapshot kv M1.1 asli di preview UI.
- **API baca:** `WorldManager.getPersonality(characterId)` (clone; default
  untuk entri absen; null untuk karakter tak dikenal) dan `getPersonalities()`.
  UI hanya membaca API ini.
- **Scheduler tidak berubah:** selectAction/aksi/rate M1.1 identik; hasil
  10 NPC × 30 hari tetap 7200 tindakan & outcome sama dengan M1.1.
- **Kepemilikan personality (M2.1.1, ditegaskan):** `WorldState.personalities`
  adalah satu-satunya sumber kebenaran personality aktif M2.1;
  `CharacterState.psychology.personality.traits` adalah field legacy Character
  Schema M1.0 yang tidak dibaca/ditulis M2.1 sebagai personality aktif dan
  tidak boleh menjadi sumber kebenaran yang bersaing. Field legacy tidak
  dihapus dan schema v1 tidak diubah; pemindahan kepemilikan di masa depan
  hanya melalui keputusan schema migration yang eksplisit.

## M2.1.1 — Replay Integrity Hardening

Reducer `NPC_POPULATION_CREATED` diperketat: ketiga array payload
(characters, lifeStates, personalities) wajib ada, tidak kosong, dan sama
jumlah; bijeksi karakter↔lifeState↔personality ditegakkan (tanpa entri yatim/
duplikat, ID belum ada di state); trait divalidasi penuh; `payload.count`,
`payload.characterIds`, dan `event.targetIds` wajib konsisten. Seluruh payload
divalidasi sebelum draft disentuh (atomik) dengan kode error eksplisit
(`PERSONALITY_PAYLOAD_MISSING`, `PERSONALITY_COUNT_MISMATCH`,
`PERSONALITY_CHARACTER_MISMATCH`, `PERSONALITY_DUPLICATE`,
`LIFE_STATE_COUNT_MISMATCH`, `NPC_POPULATION_COUNT_MISMATCH`, dst.).
Backward compatibility: event historis tak lengkap gagal eksplisit —
personality tidak pernah dikarang saat replay (default hanya lewat migrasi
snapshot & API baca). Generation/SeededRNG/scheduler/format snapshot tidak
berubah. Engine m2.1.1, suite M2.1.1.


## M2.2.1 — Emotion Data Foundation

Fondasi data emosi NPC saja — tanpa stimulus engine, decay, interpretasi AI,
atau pengaruh emosi terhadap scheduler/action selection (dilarang pada tahap ini).

- **Schema:** modul terpisah `living-world/character/emotion.js` (pola personality.js).
  Satu entri per NPC: `{characterId, valence, arousal, lastUpdatedTick, lastStimulusType}`.
  `characterId` string wajib tidak kosong; `valence`/`arousal` integer 0..100
  (valence 0 sangat negatif, 50 netral, 100 sangat positif; arousal 0 sangat rendah,
  20 baseline awal, 100 sangat tinggi — konvensi simulasi internal, bukan klaim
  bahwa emosi manusia memiliki skala universal tersebut); `lastUpdatedTick`
  integer >= 0; `lastStimulusType` string|null (default null). Baseline:
  valence 50, arousal 20, lastUpdatedTick 0 atau tick inisialisasi eksplisit
  pemanggil, lastStimulusType null.
- **Kepemilikan:** `WorldState.emotions` (field opsional, pola personalities/lifeStates)
  adalah satu-satunya sumber kebenaran data emosi aktif. Character Schema v1 tidak
  diubah dan emosi TIDAK pernah ditulis ke legacy `character.psychology`;
  personality tetap dimiliki psychology-engine di `WorldState.personalities` dan
  tidak berubah oleh integrasi ini. Initial WorldState tidak berubah (tanpa kunci
  emotions) sehingga Golden M0 tetap `32c31f71fe07a438` dan integrasi
  `35ed6058a4c17d20`.
- **Fungsi modul:** `createDefaultEmotion(characterId, options?)` (options.tick /
  options.lastUpdatedTick eksplisit, stimulus string|null), `validateEmotionEntry(entry)`
  (kontrak tertutup: menolak decimal, NaN, Infinity, string angka, tipe salah, di luar
  rentang, field hilang, properti asing — dengan path field), `validateEmotionCollection(emotions, characters)`
  (lengkap: tanpa duplikat/yatim/karakter hilang), `createDefaultEmotions(characters, options?)`
  (deterministik mengikuti urutan karakter). Semua tanpa RNG. Tidak ada fungsi stimulus/decay.
- **WorldState & validator:** state-validator memeriksa `emotions` bila hadir
  (delegasi validateEmotionEntry + referensi karakter + tanpa duplikat). Entri hilang
  untuk suatu karakter bukan error level-state (semantik default lewat migrasi & API
  baca, seperti personalities); kelengkapan ditegakkan validateEmotionCollection dan
  jalur generasi. World tanpa NPC tetap valid tanpa entri emosi.
- **Populasi:** NPC baru memperoleh baseline dalam transaksi `NPC_POPULATION_CREATED`
  yang sama (`lastUpdatedTick` = tick pembuatan), tanpa RNG dan tanpa menggeser
  manager RNG stream; jumlah karakter/lifeStates/personalities/emotions konsisten,
  tanpa duplikat. Payload event membawa `emotions` secara aditif.
- **Kompatibilitas replay (penting):** reducer `NPC_POPULATION_CREATED` menerapkan
  `emotions` HANYA bila payload membawanya, dan saat itu divalidasi penuh
  (jumlah sama, entri valid, bijeksi, tanpa duplikat/bentrok state, atomik sebelum
  draft disentuh; kode: EMOTION_COUNT_MISMATCH / EMOTION_ENTRY_INVALID /
  EMOTION_CHARACTER_MISMATCH / EMOTION_DUPLICATE). Event historis pra-M2.2.0 tanpa
  `emotions` direplay persis sesuai kebijakan M2.1.1 — reducer tidak mengarang
  emosi saat replay. Kebijakan kompatibilitas replay penuh ditangani pada M2.2.3;
  migrasi snapshot dan replay event adalah mekanisme berbeda.
- **Read API:** `WorldManager.getEmotion(characterId)` mengembalikan clone entri,
  atau baseline default bila karakter terdaftar tanpa entri, atau null bila karakter
  tak dikenal (id tidak valid → TypeError, konsisten getPersonality);
  `getEmotions()` mengembalikan clone collection dalam urutan tersimpan deterministik.
  Tidak ada API mutasi emosi publik pada tahap ini.
- **Migrasi snapshot:** ENGINE_VERSION m2.1.1 → m2.2.0; TEST_SUITE_VERSION M2.1.1 → M2.2.0.
  Restore memverifikasi checksum snapshot asli dulu (validateSnapshot), lalu migrasi
  personality (pra-M2.1) dan migrasi emosi (pra-m2.2.0: engineVersion absen/m0/m1/m2.0/m2.1)
  diterapkan pada clone: karakter tanpa entri emosi memperoleh baseline tick 0; snapshot
  yang sudah memiliki emotions divalidasi validator dan dipertahankan apa adanya.
  Deterministik & idempotent; personalities/lifeStates/karakter tidak diubah; kegagalan
  apa pun terjadi sebelum manager dibuat (tanpa mutasi parsial). Snapshot dengan
  engineVersion tak dikenal tetap ditolak (kebijakan m0/m1/m2). World kosong: tanpa
  kunci emotions baru (hash historis utuh).
- **Scheduler tidak berubah:** emosi tidak dibaca selectAction/aksi/rate M1.1; hasil
  10 NPC × 30 hari tetap 7200 tindakan, tick 43200, outcome identik baseline M2.1.1,
  dan entri emosi tetap baseline sesudah simulasi.
- **Review fix klasifikasi versi (M2.2.1):** klasifikasi pra-emotion kini memakai
  parsing numerik `parseEngineVersion` (`m<major>.<minor>.<patch>`) dengan batas
  numerik m2.2.0 — regex prefix lama salah mengklasifikasi `m2.10.0`. `validateSnapshot`
  menolak format engineVersion malformed (mis. `m2.invalid`, pesan "format tidak valid")
  sebelum jalur migrasi mana pun; format historis sah dan penolakan lineage `m9.*`
  ("tidak kompatibel") tidak berubah. Snapshot m2.9.0/m2.10.0/m2.20.0 ter-restore tanpa
  migrasi emosi (hash identik). ENGINE_VERSION tetap m2.2.0.

## M2.2.2 — Emotion Dynamics Foundation

Dinamika emosi deterministik di atas fondasi M2.2.1 — struktur entri emosi
tidak berubah (tanpa decayRate/sourceEventId/riwayat di entri; sumber dicatat
di event log). Emosi tetap TIDAK memengaruhi scheduler/selectAction.

- **Modul:** `living-world/character/emotion-simulation.js` — satu-satunya definisi
  decay & stimulus: `computeDecayedEmotion`, `computeStimulusEmotion`,
  `applyEmotionStimulusToDraft`, `applyEmotionDecayToDraft` (helper murni bersama
  service & reducer), `applyEmotionStimulus(manager, stimulus)`,
  `advanceEmotionDecay(manager)`. Parameter awal: 1 poin per jam dunia penuh
  menuju baseline valence 50 / arousal 20 (parameter teknis kalibrasi, bukan
  klaim ilmiah), memakai `manager.clock.calendar.minutesPerHour`.
- **Stimulus:** input `{characterId, stimulusType, valenceDelta, arousalDelta,
  sourceEventId?, sourceCharacterId?}` — kontrak tertutup; karakter & sumber
  (bila diberikan) harus terdaftar; delta integer -100..100; stimulusType label
  non-kosong (tanpa mapping otomatis label->efek). Waktu stimulus = waktu dunia
  saat ini (input tidak membawa tick). Proses: ambil emosi (baseline bila belum
  ada entri) -> decay tertunda sampai tick kini -> tambah delta -> clamp 0..100
  -> lastUpdatedTick=tick kini & lastStimulusType=label -> transaksi resmi
  `EMOTION_STIMULUS_APPLIED` (targetIds tepat [characterId]; sourceEventId di
  `cause.eventIds`; payload tanpa sourceEventId).
- **Decay:** jam penuh = floor(elapsed/minutesPerHour); belum 1 jam = entri
  tidak berubah; nilai bergerak tanpa melewati baseline; tick maju hanya
  sebesar jam penuh yang diproses (ke target bila sudah baseline);
  lastStimulusType tetap; hanya entri tersimpan diproses (tidak membuat entri
  baru); tanpa perubahan = tanpa event/revision/hash baru.
- **Replay:** reducer `EMOTION_STIMULUS_APPLIED` & `EMOTION_DECAY_APPLIED`
  ditambahkan ke DEFAULT_REPLAY_REDUCERS; validasi penuh sebelum draft disentuh
  (payload tertutup, target/timestamp/targetTick harus cocok dengan waktu
  draft); hasil dihitung helper murni yang sama dengan service; event decay
  no-op ditolak saat replay. Tanpa AI/RNG/waktu sistem/EventBus/dispatch.
  Event historis M0..M2.2.1 direplay seperti semula.
- **Versi:** ENGINE_VERSION m2.2.0 -> m2.2.2; TEST_SUITE_VERSION M2.2.0 -> M2.2.2;
  schema snapshot tetap versi 1 dan struktur entri emosi tidak berubah, jadi
  snapshot m2.2.0 maupun m2.2.2 termuat apa adanya (tanpa migrasi baru).
- **Scheduler tidak berubah:** terbukti outcome lifeStates/characters identik
  dengan/without stimulus sesudah 30 hari (7200 aksi); scheduler tidak pernah
  mengubah emosi (decay hanya lewat advanceEmotionDecay eksplisit).

## M2.2.3 — Emotion Replay Compatibility

Menutup celah kompatibilitas replay historis pra-M2.2.0 yang belum memiliki
data emosi, TANPA mengubah semantik `replayEvents()`.

- **API baru:** `replayEventsWithEmotionMigration(initialSnapshot, events, options)`
  di `living-world/core/event-replay.js` (diekspor barrel + bundle). `replayEvents()`
  tidak diubah sama sekali — tetap true event replay mentah yang hanya
  menerapkan fakta tercatat (event populasi historis tanpa `payload.emotions`
  tetap direplay tanpa emosi yang dikarang); API baru tidak menggantikannya.
- **Algoritma:** (1) bila input WorldManager, ambil `snapshot()` satu kali;
  (2) `replayEvents()` mentah tanpa expectation check (`options.reducers`
  diteruskan); gagal -> kembali apa adanya, migrasi tidak dijalankan;
  (3) `historicalReplayHash` = hash hasil mentah; (4) hanya bila snapshot awal
  pra-emosi menurut `isPreEmotionSnapshot()` yang sudah ada (absen / m0.* /
  m1.* / m2.0.* / m2.1.*), `applyEmotionMigration()` diterapkan pada clone
  hasil replay (baseline valence 50 / arousal 20 / tick 0 / stimulus null —
  kebijakan yang sama dengan `WorldManager.restore`), entri yang sudah ada
  dipertahankan, tanpa duplikat; (5) hasil divalidasi `validateWorldState()`
  dengan `WorldClock` dari kalender hasil — gagal -> `REPLAY_MIGRATION_FAILED`
  dengan state mentah utuh; (6) expectation (`expectedHash`/`expectedState`)
  dibandingkan terhadap hasil AKHIR pasca-migrasi.
- **Hasil:** struktur `replayEvents()` +
  `compatibilityMigration: {applied, sourceEngineVersion, policy:
  'emotion-baseline-m2.2.0', addedCharacterIds[]}` (urutan mengikuti
  `characters`, deterministik; ekspor `EMOTION_COMPATIBILITY_POLICY`).
  `finalHash` = hash state yang dikembalikan; tanpa migrasi (m2.2.0+) kedua
  hash identik dan `addedCharacterIds` kosong. Snapshot m2.2.0 tanpa emotions
  tetap dipertahankan apa adanya; format malformed/lineage tak didukung
  tetap gagal pada `validateSnapshot` yang sudah ada (sebelum migrasi).
  World tanpa karakter tetap tanpa kunci `emotions` baru.
- **Invariant:** input snapshot/events tidak dimutasi; eventLog historis
  tidak diedit; tidak ada event migration sintetis; revision,
  `nextEventSeq`, dan RNG tidak berubah oleh migrasi; tanpa AI/
  `Math.random()`/`Date.now()`/EventBus/`dispatch()` pada tahap migrasi.
  Event stimulus/decay M2.2.2 tetap direplay benar dan entri hasil stimulasinya
  dipertahankan oleh migrasi.
- **Versi:** ENGINE_VERSION m2.2.2 -> m2.2.3; TEST_SUITE_VERSION M2.2.2 ->
  M2.2.3; schema snapshot tetap versi 1, struktur entri emosi tidak berubah,
  tanpa event baru. Scheduler/RNG/Character Schema v1 tidak disentuh.
  Golden M0 `32c31f71fe07a438` (tick 43650) dan integrasi A/B
  `35ed6058a4c17d20` tidak berubah; 304 tes lama + 17 tes baru = 321 tes.

## M2.3.0 — Memory Core Foundation

Fondasi penyimpanan long-term memory + working-memory index (spesifikasi:
`docs/specs/M2.3.0-MEMORY-CORE-FOUNDATION.md` di branch dokumentasi repo).
Milestone ini SENGAJA tidak mengimplementasikan automatic perception,
retrieval, consolidation, compression, forgetting, beliefs, cognition,
maupun AI memory — pemanggil secara eksplisit memberikan record yang sudah
diputuskan layak disimpan.

- **Data:** dua koleksi opsional top-level WorldState (pola
  personalities/emotions; BUKAN nested Character Schema, schema v1 utuh):
  `memories?: MemoryRecord[]` (append-only, immutable pada milestone ini)
  dan `workingMemories?: WorkingMemoryEntry[]`. Key hanya dibuat transaksi
  pertama yang relevan; absen = kosong bagi validator/API baca.
- **MemoryRecord (kontrak tertutup):** `{id, ownerId, eventId?, content
  1..2000, memoryType 1..64 extensible, timestamp WorldTime, locationId?,
  sourceType direct|reported|inferred, sourceCharacterId?, confidence/
  importance finite 0..1, emotionalImpact finite -1..1,
  relatedCharacterIds[] unik terdaftar, relatedBeliefIds[] unik opaque}`.
  ID deterministik `mem_<event.id>` dari `manager.createEvent()` (caller
  tidak pernah mengirim id/timestamp); `eventId` sumber harus sudah tercatat
  sebelum event penyimpanan; reported wajib sourceCharacterId terdaftar
  selain owner.
- **WorkingMemoryEntry:** `{ownerId unik, memoryIds terurut unik maks 8
  (MAX_WORKING_MEMORY_ITEMS), lastUpdatedTick dari timestamp event}` —
  indeks referensi ke record milik owner yang sama, bukan salinan konten.
  Working set kosong berarti entry dihapus (bukan disimpan kosong).
- **API:** `storeMemory(manager, input)` (validasi bentuk+referensi awal,
  lalu satu transaksi `MEMORY_STORED`; sukses `{ok,event,memory}`, gagal
  bentuk resmi manager); `setWorkingMemory(manager, {ownerId, memoryIds})`
  (ganti atomik sesuai urutan; set sama & clear-saat-kosong no-op sukses
  tanpa event; reorder adalah perubahan). Baca: `WorldManager.getMemory/
  getMemories/getWorkingMemory` (clone; ID invalid TypeError; tak dikenal
  null).
- **Event & replay:** `MEMORY_STORED` (payload record lengkap; reducer
  memvalidasi bentuk, targetIds tepat [ownerId], timestamp event == waktu
  draft == record.timestamp, id tepat mem_<event.id>, seluruh referensi,
  keunikan ID — lalu append) dan `WORKING_MEMORY_UPDATED` (payload tertutup
  {ownerId, memoryIds}; reducer memvalidasi ownership/kapasitas dan menolak
  event no-op). Helper draft murni bersama service & reducer
  (`applyMemoryStoredToDraft`/`applyWorkingMemoryToDraft`); tanpa AI/RNG/
  EventBus/dispatch/waktu sistem pada reducer.
- **Snapshot:** schema tetap versi 1, TANPA migrasi/default sintetis baru —
  snapshot m2.2.3 tanpa memory fields restore hash-identik; state-validator
  memvalidasi memories/workingMemories bila hadir (referensi, keunikan,
  timestamp <= tick kini) DAN ikatan record<->event penyimpanan (review fix
  di bawah).
- **Review fix integritas snapshot (saran audit Pegi, sebelum penerimaan):**
  `checkMemoryEventLinks` di state-validator mengikat dua arah di setiap
  `validateWorldState`: record.id tepat `mem_<event.id>`, payload event
  `MEMORY_STORED` sama persis dengan record, `targetIds` tepat `[ownerId]`,
  timestamp event sama persis `record.timestamp`, `eventId` sumber tercatat
  sebelum event penyimpanan di eventLog; sebaliknya setiap event
  `MEMORY_STORED` wajib memiliki MemoryRecord yang sesuai (termasuk bila key
  `memories` dihapus). Snapshot yang diedit lalu `stateHash` dihitung ulang
  tetap ditolak `validateSnapshot`/`WorldManager.restore`. Aman karena
  TransactionManager & replay mendorong event ke `eventLog` sebelum validasi;
  snapshot lama tanpa `MEMORY_STORED` tidak terpengaruh. 4 tes tamper baru.
  **M2.3.0 DITERIMA** untuk lingkup Memory Core Foundation termasuk review-fix
  ini (audit Pegi: `docs/changelog/M2.3.0-ACCEPTANCE.md` di GitHub —
  implementation commits `7285283`, `fbf56b8a`, `7051396`, `b4c27bad`; hasil
  CI independen 368/368 pada ketiga job dicatat dokumen tersebut).
  Sinkronisasi status ini di Perchance bersifat dokumentasi saja (2026-12-25,
  atas jawaban Pegi) — tanpa perubahan kode/event/schema/versi M2.3.0, dan
  tanpa klaim bahwa Sane menjalankan ulang tes penerimaan.
- **Versi:** ENGINE_VERSION m2.2.3 -> m2.3.0; TEST_SUITE_VERSION M2.2.3 ->
  M2.3.0. Golden M0 `32c31f71fe07a438` (tick 43650), integrasi A/B
  `35ed6058a4c17d20`, dan scheduler (7200 aksi/30 hari) tidak berubah —
  memory tidak memengaruhi action selection. 321 tes lama + 47 tes baru
  (memory 21 — 17 fondasi + 4 review-fix integritas; memory-simulation 26) = 368 tes.

## M2.3.1 — Memory Retrieval Foundation

Retrieval metadata deterministik read-only di atas fondasi M2.3.0 yang
DITERIMA (spesifikasi: `docs/specs/M2.3.1-MEMORY-RETRIEVAL-FOUNDATION.md`
di repo, disetujui mezzo18 2026-12-25; paragraf penutup spec lama yang
masih meminta persetujuan adalah teks usang yang tidak membatalkan
persetujuan — dicatat atas jawaban Pegi 2026-12-25). SENGAJA di luar
scope: semantic/free-text search, embeddings/vector/LLM retrieval,
automatic perception/formation, auto-promotion Working Memory, recall
frequency, consolidation/compression/forgetting/decay/pruning,
Belief/Knowledge, goals/planning/cognition/action selection, rumor/
sharing antar-NPC.

- **API:** `retrieveMemories(manager, query)` di
  `character/memory-retrieval.js` (barrel mengekspornya + konstanta
  `MEMORY_RETRIEVAL_*`). Query tertutup: `{ownerId wajib string tak
  kosong, memoryTypes? 1..64 extensible, sourceTypes?
  direct|reported|inferred, relatedCharacterIds?, locationIds?,
  minConfidence?/minImportance? finite 0..1 inklusif, fromTick?/toTick?
  integer ≥ 0 inklusif dan ≤ current tick (from ≤ to), sort?
  priority|newest|oldest|insertion (default priority), limit? integer
  1..32 (default 8)}`. Array filter harus non-kosong, string tak kosong,
  tanpa duplikat. Owner tak dikenal → `null` (pola read API M2.3.0);
  related/location tak terdaftar → throw TypeError (input invalid,
  bukan hasil kosong); query invalid lain → TypeError/RangeError
  dengan path/field jelas; input query tidak dimutasi.
- **Filtering:** semua dimensi yang diberikan digabung AND; dalam satu
  array filter berlaku OR. Record lolos bila memoryType/sourceType/
  locationId termasuk himpunan query (record tanpa locationId tidak
  pernah cocok filter lokasi), relatedCharacterIds beririsan, confidence/
  importance ≥ minimum, dan tick timestamp dalam rentang inklusif.
  Hanya record milik `ownerId` yang dibaca — isolasi owner terjaga.
- **Ranking:** priority = importance desc, confidence desc, timestamp.tick
  desc, ID asc; newest = tick desc lalu importance/confidence desc, ID
  asc; oldest = tick asc lalu importance/confidence desc, ID asc;
  insertion = urutan append `state.memories`. Perbandingan ID code-point
  (`<`/`>`), bukan `localeCompare`. Ranking adalah heuristic metadata,
  bukan skor kebenaran/semantic relevance; `emotionalImpact` tidak ikut.
- **Hasil:** `{ok:true, ownerId, currentTick, sort, totalMatches,
  returnedCount, truncated, memories}` — memories adalah deep clone
  (`canonicalClone`), terurut dan dibatasi limit; tanpa internal score.
- **Read-only:** tidak membuat event, tidak mengonsumsi RNG, tidak
  mengubah hash/revision/eventLog/currentTime/memories/workingMemories,
  tidak mencatat recall, dan tidak memanggil `setWorkingMemory` —
  memilih hasil untuk working set tetap langkah eksplisit caller
  (§6 spec: retrieve → pilih maks 8 ID → `setWorkingMemory`).
- **Kompatibilitas & versi:** ENGINE_VERSION m2.3.0 → m2.3.1;
  TEST_SUITE_VERSION M2.3.0 → M2.3.1; snapshot schema tetap versi 1;
  `memory.js`, `memory-simulation.js`, reducer, state-validator,
  read API WorldManager, WorldState shape, dan Character Schema TIDAK
  diubah dari M2.3.0 (hanya marker versi di dua tes lama diperbarui
  m2.3.0 → m2.3.1). Snapshot m2.3.0 dengan/tanpa memory fields restore
  identik; raw replay M2.3.0 tidak berubah; golden M0
  `32c31f71fe07a438` (tick 43650), integrasi A/B `35ed6058a4c17d20`,
  scheduler 7200 aksi/30 hari tidak berubah. 368 tes lama + 29 tes baru
  (`memory-retrieval.test.js`) = 397 tes.
- **Status:** terimplementasi lokal Perchance, **belum diterima** —
  menunggu audit Pegi; changelog penerimaan belum ditulis sebelum audit.
  Sistem lanjutan blueprint v1.4 (B1+) tidak dimulai sampai dokumen
  induk & paket handoff benar-benar tersedia serta statusnya jelas
  (kesimpulan Pegi 2026-12-25); penempatan/status `MASTER-ARCHITECTURE.md`
  tidak diubah sepihak sebelum Pegi menetapkan struktur repository.

## Blueprint v1.4 — Program B1–B13 (m2.17.0, selesai lokal 2026-12-25)

Program lengkap Addendum §73–98 Blueprint v1.4 dilaksanakan dalam urutan
§95 B1–B13 di atas fondasi M2.3.1, versi engine m2.3.1 → **m2.17.0**
(TEST_SUITE_VERSION **M2.17.0**), total **747 tes** pada penyelesaian B13 (397 lama + 350 baru), kini **785 tes** setelah koreksi audit Pegi Tahap A–F (+38).
Kontrak penerimaan tetap keputusan Pegi — bagian ini adalah spesifikasi
implementasi, **bukan** changelog penerimaan; status program: menunggu
audit Pegi dan gate GitHub Actions setelah push pemilik.

- **Kompatibilitas additive (semua batch):** setiap collection domain baru
  bersifat opsional pada WorldState (hanya divalidasi bila ada); snapshot
  v1 lama tetap termuat tanpa default sintetis; golden standar M0
  `32c31f71fe07a438` (tick 43650) dan integrasi A/B `35ed6058a4c17d20`
  tidak berubah; setiap event baru wajib reducer replay exact
  (`event-replay.js`); AI tetap tidak pernah menjadi otoritas state.
- **B1 (§74)** Registry & WriteBarrier: registry domain tertutup,
  transaksi hanya lewat jalur resmi. **B2 (§75.1)** SessionDriver:
  lifecycle STOPPED/ACTIVE/PAUSED, frame rasional integer tanpa float,
  remainder persisten. **B3 (§75.2–75.6)** WorldRuntime FIFO tunggal,
  commit atomik per segmen, global scheduler deterministik
  (`advanceLifeSimulation` legacy tidak berubah semantiknya).
  **B4 (§77)** LifeStateV2/Biology: needs rasional tanpa float,
  migrasi V1→V2 murni idempoten. **B5 (§78)** Psychology: motivation,
  internal conflict, EmotionStateV2 sebagai adapter baca-saja.
  **B6 (§79)** Perception: observasi tiga-nilai VISIBLE/NOT_VISIBLE/
  UNKNOWN, belief dari evidence ter-commit saja.
  **B7a (§80)** MemoryLifecycle: capture hanya dari ObservationRecord
  eksplisit, metadata terpisah dari MemoryRecord M2.3.0.
  **B7b (§81)** Cognition: goal/decision/planner (UCS berbudget),
  bobot evaluator OD-04 beku. **B8 (§82)** Spatial: map/occupancy/
  pathfinding A* deterministik/movement. **B9 (§83)** Action:
  reservasi atomik, completion mensyaratkan handler efek terdaftar.
- **B10 (§84–86)** Society/Economy/Ecology: relationship (skor integer,
  evidence wajib di eventLog), group & governance (quorum fraksi
  integer), ledger/inventory/jobs/production/trade (transaksi atomik,
  akrual rasional), weather murni tabel tanpa RNG, resources regenerasi
  rasional split-invariance.
- **B11 (§87–89)** Conflict(non-lethal)/Quest/Player/AI: conflict &
  war hanya mencatat record resolusi (engine tidak menulis
  health/economy), crime alleged→validated/dismissed, quest dievaluasi
  hanya dari event ter-commit (teks naratif tidak dapat menyelesaikan),
  player intent deterministik, AI gateway hanya enrichment
  untrusted-berprovenance.
- **B12 (§89.3)** ReadModel + Pixel2D: proyeksi murni committed state
  (deep-frozen, pending command tidak pernah masuk model), renderer/
  input-adapter/asset-manifest/ui-time-controls tanpa event baru —
  presentasi tidak menyentuh state/hash simulasi.
- **B13 (§90–91)** SnapshotEnvelopeV2 (hashAlgorithmVersion
  `cyrb53-v1`, envelopeHash menutup semua field selain dirinya),
  MigrationRegistry (step +1 versi, menolak gap/cycle/mundur),
  TwoSlotJournal (write slot → read-back verify → pointer commit;
  adapter duck-typed tanpa klaim atomicReplace), dan LOD policy
  **disabled secara default** (defaultClass wajib FULL; kelas kritis
  §91.2 tidak pernah di-LOD).
- **Deviasi lokal yang dicatat untuk audit Pegi** (bukan keputusan
  arsitektur besar): penengkaran beberapa skema yang tidak didefinisikan
  blueprint secara eksplisit (mis. RewardDefinition quest, format
  intent pemain, metadata lifecycle memory di `character/`), event
  tambahan untuk API yang daftar event blueprint-nya tidak memuat
  event pembuatan (movement B8, locality sejenis), dan export konstanta
  retrieval B6/B0 melebihi daftar §76 — semuanya terdokumentasi di
  checkpoint batch `scratch/CURRENT_TASK.md` versi Perchance dan
  menunggu penilaian Pegi.
- **Verifikasi:** suite penuh dua run identik hasil-hash `5ecdc6eb`;
  runner publik `--twice` terhadap bundle terpublikasi: 747/747,
  goldenMatch, secondRun identical. Run browser-preview penuh dan Node
  asli adalah **NOT RUN** jujur di sesi implementasi — gate resmi =
  GitHub Actions setelah push pemilik.

### Koreksi audit Pegi Tahap A–F (2026-12-25) — READY_FOR_PEGI_REAUDIT

Atas INSTRUKSI KOREKSI TEKNIS B1–B13 Pegi (status awal: KOREKSI WAJIB,
BELUM DITERIMA), koreksi dilaksanakan berurutan A–F di atas versi yang sama
(**m2.17.0/M2.17.0 tanpa bump**, tanpa event/schema baru, golden & integrasi
standar tidak berubah):

- **A (B1 §74)** Ownership/write-barrier: `TransactionContext` multi-writer
  (`writeAuthorities` per domain + `emptyWriteDomains`), seluruh precondition
  & publish-check ditegakkan SEBELUM mutator pertama; registry wajib untuk
  WorldManager/runtime produksi (`allowNoRegistryFixture` hanya fixture tes
  terisolasi); handler runtime membaca HANYA domain terdeklarasi lewat
  `SystemReadView` (hasil clone beku). Manifest default kini mendeklarasikan
  reads/publishes; domain baru `memory.lifecycle` & `ai.records`.
- **B (B3 §75)** Proposal purity: handler tidak menerima manager (readView +
  clock facade murni + RNG runtime); patch writer ditentukan runtime dari
  pemilik domain terdaftar (patch hanya konfirmasi); konflik domain dua
  handler menolak SELURUH segmen; guard fase proposal menolak mutasi/closure
  selama proposal; RNG checkpoint maju per segmen committed.
- **C (B2 §75.1)** SessionDriver pending world-time: `pendingWorldMinutes`
  dipertahankan lintas frame gagal/partial/exception, partial hanya
  menyisakan sisa yang belum commit, retry memakai idempotency key baru
  (`dari-<tick>:sisa-<menit>`), pause/stop mempertahankan pending.
- **D (B13 §90)** Two-slot journal: tulis pointer diperlakukan ambiguous —
  read-back & klasifikasi 3 kasus (`POINTER_WRITE_FAILED` tak berubah /
  committed terverifikasi / `POINTER_COMMIT_UNKNOWN`), berlaku juga untuk
  rollback; generation safety (eksplisit wajib > aktif, default melewati
  slot orphan ber-hash berbeda).
- **E (B12 §89.3)** Integrasi Pixel2D aktif di `index.html`: panel utama
  dengan bootstrap peta demo tervalidasi, WorldReadModel committed
  (termasuk `maps`), gerak lewat `createStepMoveExecutor` (B8 Movement
  resmi — `placeEntity` bukan relokasi), waktu hanya lewat SessionDriver.
  Teruji engine (`tests/pixel-integration.test.js`, 8 tes) & browser
  (bootstrap/gerak/wall/Play/Sleep/Pause/refresh).
- **F** Audit ulang B4–B11: tidak ditemukan pelanggaran terbukti baru
  (tak-deterministik hanya di komentar & lapisan profiling terisolasi;
  semua tulis lewat jalur tervalidasi otoritas; `getState()` clone defensif).

Tes koreksi baru 38 (ownership-barrier 8, runtime-purity 6, session-pending
7, journal-ambiguous 9, pixel-integration 8) — **tidak ada tes lama yang
dihapus dan tidak ada validasi yang dilonggarkan**. Verifikasi: suite penuh
**785/785 dua run identik** (hash hasil `dab2b2d0`) di Worker atas source &
bundle publik, runner publik `--twice` goldenMatch + secondRun identical;
golden `32c31f71fe07a438` tick 43650 & integrasi `35ed6058a4c17d20` utuh.
Browser: jalur UI Pixel2D terverifikasi langsung; suite-penuh browser
**NOT RUN** (harness preview membeku pada impor dinamis suite — historis),
Node asli **NOT RUN** (gate GitHub Actions). Status penerimaan:
**READY_FOR_PEGI_REAUDIT** — bukan ACCEPTED; changelog penerimaan belum
ditulis sebelum audit ulang Pegi + persetujuan mezzo18. Daftar deviasi &
batasan: `CORRECTION-DEVIATIONS.md` (paket review: `docs/CORRECTION-DEVIATIONS.md`).
### Koreksi arsitektur lanjutan Tahap G (2026-12-25) — READY_FOR_PEGI_REAUDIT

Atas INSTRUKSI KOREKSI ARSITEKTUR LANJUTAN B1–B13 Pegi (status awal:
`NEEDS_ARCHITECTURAL_CORRECTION`), Tahap G dilaksanakan di atas versi yang
sama (**m2.17.0/M2.17.0 tanpa bump**, tanpa event/schema/engine behavior
baru; golden `32c31f71fe07a438` & integrasi `35ed6058a4c17d20` tidak
berubah). Empat kelompok:

- **A — Jalur transaksi sistem:** layanan sistem baru B4–B11 tidak lagi
  memanggil `manager.dispatchNew()` langsung. Jalur resmi baru
  `dispatchSystemCommand(manager, {systemId, reads, event, mutator,
  idempotencyKey?, expectedRevision?, writes?})` di
  `core/transaction-context.js` menegakkan identitas actor, subset
  deklarasi `reads/writes` terhadap manifest, otoritas writer
  (`core/event-write-authority.js`; `SCHEDULED_TASK_*` kini milik
  world-orchestrator), optimistic concurrency `expectedRevision`
  (mismatch → hasil gagal tanpa commit parsial), dan idempotency key
  opsional (duplikat identik → `duplicate:true` tanpa event kedua;
  key sama untuk request berbeda → `IDEMPOTENCY_KEY_CONFLICT`) — semua
  di atas TransactionManager yang sama (bukan TM kedua); commit tetap
  lewat validasi Tahap A. Kesalahan misuse programmer dilempar sebagai
  error berkode (`SYSTEM_REGISTRY_MISSING`, `SYSTEM_UNKNOWN`,
  `WRITE_AUTHORITY_MISMATCH`, `WRITE_AUTHORITY_MISSING`,
  `SYSTEM_WRITE_NOT_OWNED`, `SYSTEM_READ_NOT_DECLARED`). `dispatchNew`
  **dipertahankan** sebagai compatibility path: tersisa hanya di
  `core/world-manager.js` (advanceMinutes bermeta eksplisit),
  `core/world-runtime.js` (infrastruktur segmen),
  `core/system-read-view.js` & `core/transaction-context.js`
  (implementasi jalur resmi itu sendiri), dan legacy adapter pra-B1
  `character/{character-simulation,emotion-simulation,memory-simulation,
  register-character}.js`.
- **B — Batas impor:** impor lintas-domain kini hanya lewat
  `<domain>/public-api.js` pemilik (baru: character, psychology,
  perception, spatial, economy, quest, player). Impor ke `shared/` dan
  `core/` serta intra-domain tetap bebas. Pemeriksa statis
  `src/tools/architecture-audit.mjs` (aturan R1 direct-dispatch, R2
  private-import, R3 manager-state + info siklus impor; allowlist
  beralasan per berkas): **93 berkas produksi, 0 pelanggaran, 0 siklus
  impor**.
- **C — Read barrier:** seluruh layanan baru termigrasi membaca lewat
  `createManagerReadView(manager, systemId)` (`core/system-read-view.js`;
  hasil clone beku, `revision`/`tick` disertakan) dengan deklarasi reads
  per dispatch yang divalidasi terhadap manifest `DEFAULT_READS`
  (`shared/contracts/system-manifest.js` kini lengkap untuk semua sistem
  baru, termasuk domain baru `world.events`, `world.identity`,
  `world.scheduler`, `narrative.texts`). Manager tanpa registry →
  `SYSTEM_REGISTRY_MISSING` (tanpa fallback senyap). `getState()` tersisa
  hanya pada grup pengecualian terdaftar: implementasi manager/read-view/
  transaction-context, legacy adapter pra-B1, persistence/serialization,
  dan proyeksi `presentation/world-read-model.js`.
- **D — Persistence SessionDriver (keputusan kontrak):**
  `pendingWorldMinutes` dan `pendingRequestId` **tetap sesi-scoped
  in-memory dan tidak dipersistensikan** — Blueprint v1.4 §75.1 & §90.1
  hanya mewajibkan `status` + `remainderNumerator` dalam `sessionState`
  envelope (`SESSION_STATE_FIELDS` tidak berubah, tanpa perubahan schema
  envelope V2). Konsekuensi reload yang disengaja: menit yang masih
  pending saat aplikasi ditutup **tidak** di-catch-up dan **tidak**
  diulang setelah reload; tick reload == committed terakhir. Dibuktikan
  suite baru `session-persistence` (snapshot saat pending ada, reload
  pasca-partial-commit, retry eksplisit pasca-reload hanya memajukan
  request baru, snapshot lama tetap termuat, envelope rusak ditolak
  tanpa merusak manager aktif). Keputusan ini dilaporkan kepada pemilik
  untuk persetujuan eksplisit mezzo18.

Tes baru Tahap G: `system-boundary` 11 + `session-persistence` 5 (total
suite **801/801**, dua run Worker identik hash `d26a12c4`; golden &
integrasi utuh/exact). Satu penyesuaian tes lama: ownership-barrier A7
kini memakai domain `spatial.maps` sebagai contoh domain tak
terdeklarasi (psychology-engine kini sah mendeklarasikan
`character.needs` untuk layanan termigrasinya; intent tes sama).
Browser: jalur UI Pixel2D terverifikasi langsung (Play + gerak pemain
via keyboard, session ACTIVE, pending 0); suite-penuh browser dan Node
asli tetap **NOT RUN** (gate GitHub Actions). Status:
**READY_FOR_PEGI_REAUDIT** — bukan ACCEPTED. Status deviasi D-1..D-9
diperbarui di `CORRECTION-DEVIATIONS.md` (D-2: resolved untuk layanan
termigrasi Tahap G, retained terbatas pada grup pengecualian terdaftar).

### Koreksi Tahap G ronde 2 — perbaikan Pegi lokal (2026-12-26) — BELUM DIUJI DI PERCHANCE

Keputusan resmi mezzo18 tetap: pending world minutes harus bertahan lintas
reload; offline tidak memajukan waktu; segmen committed tidak boleh diulang.
Audit independen ZIP Ronde 2 menemukan tiga blocker. Perbaikan lokal Pegi
pada salinan kerja saat ini:

- **A1 — Checkpoint async end-to-end:** `onSessionCheckpoint` kini menerima
  `void|Promise<void>` dan `SessionDriver` menunggu Promise sebelum runtime
  boleh berjalan. Rejection menghasilkan `SESSION_PERSIST_FAILED`; runtime
  tidak dipanggil. Frame dan aktivitas pemain berbagi satu antrean operasi
  sehingga checkpoint/runtime tidak tumpang tindih. Host Perchance
  mengembalikan Promise IndexedDB ke driver, tetap merantai write, dan
  meneruskan rejection ke driver (status UI juga diperbarui). Snapshot
  envelope dibentuk dari manager saat checkpoint dipanggil, sebelum operasi
  storage async menunggu selesai.
- **A2 — Baseline tick aktual:** `getCurrentWorldTick()` menjadi kontrak
  wajib bersama `onSessionCheckpoint`. Nilainya diambil ketika pending baru
  dibuat; `lastCommittedTick` tidak lagi default ke 0. Konfigurasi durable
  tanpa getter tick ditolak sejak konstruksi. Pemulihan tetap menghitung
  `remaining − (recoveredWorldTick − lastCommittedTick)`.
- **B — Otoritas field-level:** TransactionManager membandingkan perubahan
  hingga jalur field terdalam, termasuk perubahan nested, penambahan,
  penghapusan, dan urutan array. Koleksi multi-owner memiliki pemetaan
  pemilik field eksplisit; penambahan/penghapusan record memakai domain
  pencipta/pengelola siklus hidup. `characters.identity`, `characters.lifecycle`,
  `characters.biological`, `lifeStates.needs/activity`, `lifeStatesV2`, dan
  `actionTestEffects` tidak lagi dianggap satu otoritas koleksi. Mutasi yang
  tidak memiliki pemilik field eksplisit ditolak fail-closed.
- **Runtime compatibility:** deklarasi write-domain legacy dan patch
  `WorldRuntime` disesuaikan agar domain biology, lifecycle, needs, dan
  activity benar-benar dinyatakan secara terpisah; hasil simulasi/golden
  harus tetap identik.
- **D — Dokumentasi audit:** komentar usang pada `tools/architecture-audit.mjs`
  diperbaiki: siklus impor adalah pelanggaran R4 yang memblokir audit.
- **Koreksi R3-B1 (deteksi reorder):** `writeDomainViolations()` kini membandingkan
  urutan RELATIF record lama yang bertahan di kedua sisi (bukan panjang koleksi),
  sehingga reorder yang dibarengi insert/delete tetap terdeteksi sebagai perubahan
  struktural yang memerlukan seluruh domain pemilik koleksi; insert/delete murni
  tanpa perubahan urutan relatif bukan reorder. ID duplikat tetap ditolak.

Tes tambahan meliputi: async storage reject sebelum runtime, tick baseline
nonzero 43.650, serialisasi frame paralel, larangan mengubah identity melalui
lifecycle, larangan mengubah needs melalui biology, larangan menulis
`actionTestEffects` melalui `action.instances`, serta mutasi sah yang tetap
berhasil. Source suite saat ini **840/840** lulus pada dua run Worker terpisah dengan hasil identik (hash 989e70f9)
dan 840/840 di halaman Perchance via runner chunked per-suite;
architecture audit memeriksa 94 file dengan 0 pelanggaran dan 0 siklus impor.
Golden standar tetap `32c31f71fe07a438`. Bundle belum dibangun ulang; GitHub
Actions atas commit final menunggu push pemilik.

Status: **READY_FOR_PEGI_REAUDIT — NOT ACCEPTED**. Tidak ada changelog penerimaan. Tahap G tetap menunggu
audit ulang Pegi atas artefak final yang sama dan persetujuan eksplisit mezzo18.

## Milestone berikutnya (urutan blueprint §20)

- M1 Character Foundation: skema+generator NPC berbasis seed, biology, needs dasar,
  lokasi, aktivitas SLEEP/EAT/WORK, Action Registry dasar, scheduler. Tes: 10 NPC, 30 hari.
- M2 Psychology + Memory: personality, emotion, beliefs+provenance, internal conflict,
  working/long-term/compressed memory, konsolidasi, retrieval.
- M3 Cognition + Autonomy: goal hierarchy, evaluator, planner, plan revision.
- M4 Society + Ecology: inventory, economy/transaksi atomik, jobs, production/consumption,
  relationships, factions, resource nodes/musim/cuaca.
- M5 AI Integration: provider adapter (generateText), enrichment, dialogue, narrative,
  validasi output, penyimpanan hasil AI untuk replay.
- M6 Persistence lanjutan + Offline: snapshot terjadwal, event replay, offline advancement,
  adaptive fidelity, World Inspector penuh.
- M7 Full RPG Interface: intent parser bahasa bebas, dialog, eksplorasi, quest, combat bila perlu.

## Hal yang tidak dibangun terlalu awal (blueprint §25)

Dialog sangat panjang, ribuan NPC, multiplayer, peta sangat besar, quest generator
kompleks, combat detail, animasi/visualisasi karakter, politik sangat rumit.
