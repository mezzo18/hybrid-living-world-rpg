# MASTER TECHNICAL ARCHITECTURE
## Hybrid Living World RPG
### Universal Modular Living World Simulation Engine

**Dokumen:** Master Architecture & Strict Implementation Directive  
**Versi rancangan:** 1.0-draft  
**Tanggal:** 25 Desember 2026  
**Pemilik proyek:** mezzo18  
**Arsitek dan auditor:** Pegi  
**Implementer:** Sane  
**Baseline repository:** `22973c1000fcd67bde1b86bf026f0211212417ff`  
**Status:** DRAFT — menunggu persetujuan mezzo18  
**Izin implementasi:** BELUM DIBERIKAN

---

# BAGIAN I — ATURAN DASAR PROYEK

## 1. Tujuan akhir

Bangun satu Universal Modular Living World Simulation Engine yang dapat menjalankan dunia RPG secara mandiri.

Engine harus dapat mendukung:

1. Text RPG.
2. Top-down 2D Pixel RPG.
3. Isometric RPG.
4. 3D RPG.
5. Presentation adapter lain yang kompatibel.

Seluruh presentasi menggunakan simulasi dan World State yang sama.

Mengubah tampilan dari Text RPG menjadi Pixel RPG tidak boleh menciptakan dunia baru, menghapus sejarah NPC, mereset waktu, atau mengganti sistem keputusan karakter.

Engine harus mampu menjalankan kehidupan NPC, hubungan sosial, kelompok, ekonomi, lingkungan, konflik, dan perubahan dunia tanpa mengharuskan pemain memberikan perintah kepada setiap NPC.

**Tujuan bukan membuat NPC yang sekadar menghasilkan dialog. Tujuan adalah membuat simulasi dunia yang memiliki sebab-akibat dan perkembangan mandiri.**

## 2. Pembagian wewenang

| Pihak | Wewenang |
|---|---|
| mezzo18 | Visi, kebutuhan produk, prioritas, persetujuan scope, keputusan akhir |
| Pegi | Arsitektur, desain mekanisme, schema, API, kontrak, tes, audit, dokumentasi |
| Sane | Implementasi, integrasi, pengujian awal, perbaikan, laporan hasil |

Aturan:

- Sane tidak boleh mengubah scope secara sepihak.
- Sane tidak boleh mengganti algoritma yang sudah ditentukan tanpa persetujuan.
- Sane boleh mengajukan keberatan teknis dengan bukti kode, risiko, dan alternatif.
- Pegi harus memberikan instruksi yang cukup detail agar Sane tidak perlu menebak.
- mezzo18 tidak perlu mengerjakan keputusan teknis yang menjadi tanggung jawab Pegi.

## 3. Batas runtime dan repository

**Runtime: Perchance.**

**GitHub: salinan pemeriksaan, audit, dan dokumentasi.**

Sane dilarang:

- Menganggap GitHub sebagai sumber runtime.
- Menginstruksikan runtime mengambil atau mengeksekusi source code dari GitHub.
- Mengganti runtime ke server Node.js atau PostgreSQL tanpa persetujuan mezzo18.
- Menganggap akses baca dokumentasi sebagai izin mengubah repository.

Gunakan fondasi implementasi yang sudah ada:

- JavaScript ESM.
- Struktur modular `living-world/`.
- Pengujian Node/browser/Worker sesuai jalur yang sudah tersedia.
- Build bundle melalui proses build yang dapat direproduksi.
- Perchance sebagai lingkungan eksekusi aktual.

Blueprint lama yang menyebut TypeScript, Node.js sebagai runtime utama, PostgreSQL, atau Zod tidak boleh dijadikan alasan untuk mengganti platform implementasi saat ini. Adaptasi platform yang berlaku adalah `SPEC.md` dan source yang telah berjalan.

## 4. Aturan implementasi mutlak

Sane dilarang:

1. Menghapus tes lama agar tes baru lulus.
2. Mengubah golden hash hanya untuk menghilangkan kegagalan.
3. Menyederhanakan validasi tanpa alasan dan persetujuan.
4. Menambahkan field WorldState tanpa kontrak.
5. Membuat perubahan langsung pada data milik sistem lain.
6. Menyimpan hasil AI sebagai fakta tanpa validasi dan provenance.
7. Menggunakan `Math.random()` untuk logika simulasi.
8. Menggunakan waktu komputer di dalam algoritma domain.
9. Menggunakan hasil renderer sebagai sumber kebenaran simulasi.
10. Mengubah raw replay agar mengarang kejadian yang tidak tercatat.
11. Menandai pekerjaan diterima hanya berdasarkan laporan sendiri.
12. Menyembunyikan kegagalan atau mengganti hasil tes dengan laporan lama.

Setiap perubahan harus dapat ditelusuri ke spesifikasi, source, event, dan bukti tes.

---

# BAGIAN II — AUDIT BASELINE DAN KOMPATIBILITAS

## 5. Fondasi yang harus dipertahankan

Baseline yang diperiksa memiliki struktur berikut:

### Core
- `living-world/core/world-clock.js`
- `living-world/core/world-manager.js`
- `living-world/core/event-bus.js`
- `living-world/core/event-replay.js`
- `living-world/core/seeded-rng.js`
- `living-world/core/state-validator.js`
- `living-world/core/transaction-manager.js`

### Character
- `living-world/character/character-schema.js`
- `living-world/character/character-validator.js`
- `living-world/character/character-factory.js`
- `living-world/character/character-repository.js`
- `living-world/character/character-simulation.js`
- `living-world/character/personality.js`
- `living-world/character/emotion.js`
- `living-world/character/emotion-simulation.js`
- `living-world/character/memory.js`
- `living-world/character/memory-simulation.js`

### Shared
- `living-world/shared/contracts/system-contract.js`
- `living-world/shared/types/`
- `living-world/shared/utilities/`

### Persistence
- `living-world/persistence/`

### Tests
- `living-world/tests/`

Sane harus membaca implementasi aktual yang berkaitan sebelum mengubah file.

Jangan menganggap daftar ini menjamin source di lingkungan kerja Sane identik dengan commit baseline. Sane harus melaporkan hash/revisi source yang benar-benar sedang dikerjakan.

## 6. Status fondasi

| Sistem | Status baseline |
|---|---|
| World Clock | Sudah ada |
| Seeded RNG | Sudah ada |
| World Manager | Sudah ada |
| Event & Transaction | Sudah ada |
| State Validation | Sudah ada |
| Snapshot & Replay | Sudah ada |
| Character Schema | Sudah ada |
| Basic Life Simulation | Sudah ada |
| Personality Foundation | Diterima |
| Emotion Foundation | Diterima |
| Emotion Dynamics | Diterima |
| Emotion Replay Compatibility | Diterima |
| Memory Core M2.3.0 | Diterima |
| Memory Retrieval M2.3.1 | Desain disetujui, belum diimplementasikan |
| Beliefs & Knowledge | Belum tersedia |
| Cognition & Autonomy | Belum tersedia |
| Relationships & Society | Belum tersedia |
| Spatial Simulation | Belum tersedia |
| Economy & Ecology | Belum tersedia |
| Conflict & War | Belum tersedia |
| Presentation Adapters | Belum tersedia |

Jangan mengimplementasikan ulang sistem yang sudah diterima tanpa temuan bug atau kebutuhan kompatibilitas yang dibuktikan.

## 7. Kompatibilitas wajib

Semua modul baru wajib mempertahankan:

- Identitas world dan character.
- Validasi WorldState.
- Transaksi atomik.
- Event history.
- Seeded RNG dan state RNG.
- Snapshot integrity.
- Raw event replay.
- Snapshot migration yang eksplisit.
- Golden scenario lama.
- Test suite lama.

Perubahan schema harus memiliki versi dan migration policy.

Perubahan event harus memiliki reducer yang dapat merekonstruksi perubahan secara deterministik.

Jika sebuah event tidak didukung oleh replay, replay harus gagal secara eksplisit, bukan berpura-pura sukses.

---

# BAGIAN III — WORLD TIME DAN SIMULATION SCHEDULER

## 8. Keputusan waktu dunia

Dunia berjalan ketika pemain sedang aktif bermain.

NPC tetap melakukan aktivitas tanpa menunggu interaksi pemain.

World Time lebih cepat daripada Real Time.

Dunia berhenti ketika:

- Pemain melakukan pause.
- Pemain menutup game.
- Pemain meninggalkan sesi.
- Runtime kehilangan status sesi aktif.

Dunia kembali berjalan saat pemain memulai atau melanjutkan sesi.

Tidak boleh ada offline catch-up.

## 9. Pemisahan waktu

Wajib ada pemisahan konsep:

### World Time
Waktu fiktif di dunia RPG.

Saat ini `WorldClock` menggunakan tick berupa integer menit sejak epoch dunia.

### Real Time
Waktu nyata yang digunakan adapter sesi untuk menghitung berapa banyak waktu game yang boleh dimajukan.

Real Time bukan sumber kebenaran dunia.

### Simulation Time
Waktu yang benar-benar diproses oleh sistem simulasi ketika World Time bergerak.

Sistem domain hanya boleh menggunakan World Time dan data simulasi yang tervalidasi.

## 10. Time Acceleration

Kecepatan awal yang diusulkan adalah 12×.

Ini adalah nilai eksperimen awal, bukan nilai final yang tidak dapat diubah.

Contoh pada 12×:

| Real Time | World Time |
|---|---|
| 1 menit | 12 menit |
| 5 menit | 1 jam |
| 30 menit | 6 jam |
| 2 jam | 1 hari |

Nilai akselerasi harus configurable.

Pegi wajib merancang batas minimum, maksimum, perubahan kecepatan, dan persistensi konfigurasi sebelum spesifikasi implementasi driver diberikan.

## 11. Session Time Driver

Buat adapter khusus untuk mengubah waktu sesi menjadi permintaan kemajuan World Time.

Lokasi modul yang diusulkan:

`living-world/session/session-time-driver.js`

Tanggung jawab:

1. Mendeteksi sesi aktif.
2. Mengukur elapsed Real Time melalui clock adapter.
3. Menggunakan faktor akselerasi.
4. Menghitung integer world minutes.
5. Mempertahankan fractional remainder agar pembulatan tidak membuang waktu.
6. Mengirim permintaan advancement ke World Simulation Engine.
7. Berhenti saat pause/offline.
8. Mengatur ulang titik referensi waktu ketika sesi dilanjutkan.

Rumus awal:

\[
G=\left\lfloor\frac{E\times R+Q}{60000}\right\rfloor
\]

Keterangan:

- \(E\): elapsed Real Time dalam milidetik.
- \(R\): acceleration ratio, awalnya 12.
- \(Q\): fractional remainder dari perhitungan sebelumnya.
- \(G\): integer World Time dalam menit.

Sisa pecahan harus dipertahankan untuk perhitungan berikutnya.

Implementasi akhir harus menghindari akumulasi kesalahan floating-point. Pegi harus menentukan representasi fixed-point/integer yang tepat dalam spesifikasi driver.

**PENTING:** fungsi ini adalah adapter sesi. Rumus akselerasi tidak boleh dimasukkan ke `WorldClock` atau mengubah semantik deterministic core.

Clock host harus diinjeksi sebagai dependency. Jangan membuat domain simulation membaca waktu perangkat sendiri.

## 12. Aturan pause dan offline

Ketika pause atau offline:

- Driver berhenti mengirim permintaan advancement.
- World Time tidak berubah.
- Scheduler tidak menjalankan NPC.
- Needs tidak bertambah.
- Emotion decay tidak berlangsung.
- Job tidak diproses.
- Produksi tidak berjalan.
- Hubungan dan kelompok tidak mengalami perubahan.
- Tidak ada event simulasi yang dibuat.

Saat sesi kembali aktif, driver menetapkan titik referensi Real Time yang baru.

**Jangan menghitung waktu sejak pemain terakhir keluar.**

## 13. Advance Time

Advance Time adalah operasi resmi yang memajukan seluruh dunia.

Contoh:

Pemain tidur selama 8 jam.

Engine harus:

1. Memvalidasi permintaan tidur.
2. Menentukan durasi game yang diminta.
3. Membuat target World Time.
4. Memproses seluruh scheduler dan kejadian yang jatuh tempo.
5. Memproses NPC lain sesuai aktivitasnya.
6. Memproses perubahan needs, kondisi, dan domain terkait.
7. Mencatat event dan causal chain.
8. Menyelesaikan advancement secara konsisten.
9. Mengembalikan hasil dan World Time terbaru.

Advance Time tidak boleh hanya mengubah `currentTime`.

Semua aktivitas yang seharusnya terjadi selama periode tersebut harus diproses menurut scheduler.

## 14. Scheduler Architecture

Lokasi yang diusulkan:

`living-world/core/world-scheduler.js`

Scheduler harus menggunakan deterministic event scheduling.

Setiap sistem mendaftarkan pekerjaan berdasarkan:

- `systemId`
- `scheduledTick`
- `priority`
- `targetId` atau scope
- `scheduleKey`
- `payload`

Kontrak ini masih perlu spesifikasi final mengenai schema dan aturan prioritas sebelum implementasi.

Aturan wajib:

1. Jadwal yang sama tidak boleh diproses dua kali.
2. Kejadian dengan tick lebih awal diproses lebih dahulu.
3. Kejadian pada tick sama memakai urutan prioritas yang ditentukan.
4. Jika prioritas sama, gunakan tie-break stabil.
5. Sistem tidak boleh bergantung pada urutan iterasi object yang tidak ditentukan.
6. Setiap scheduled task harus memiliki identitas deterministik.
7. Kegagalan task harus menghasilkan kebijakan error yang eksplisit.
8. Task yang tidak valid tidak boleh merusak state.
9. Scheduler harus dapat direplay.
10. Scheduler harus dapat diuji tanpa UI.

### Perbedaan antara scheduler dan host loop

Host loop hanya mengirim permintaan kemajuan waktu.

Scheduler adalah bagian engine yang menentukan kejadian dunia mana yang harus dijalankan.

Host loop tidak boleh menentukan keputusan NPC.

## 15. Batas simulasi waktu

Engine harus dapat menerima kemajuan waktu dalam satuan menit.

Sistem Character yang ada sekarang memproses kehidupan NPC per jam. Jangan mengubah laju kebutuhan dan aksi secara diam-diam.

Spesifikasi perlu menentukan:

- Cara mempertahankan batas jam yang sudah ada.
- Cara memproses waktu parsial sebelum jam berikutnya.
- Cara menjalankan event pada batas jam.
- Cara memproses beberapa jam dalam satu Advance Time.
- Cara memproses perubahan tanggal dan hari.
- Cara menangani beberapa event pada tick yang sama.
- Cara memastikan hasil simulasi tidak bergantung pada frekuensi callback UI.

Acceptance test wajib membandingkan advancement berdurasi sama dengan ukuran chunk berbeda. Final domain state harus sama jika seluruh input dan kejadian simulasi sama.

Jika event log memerlukan grouping berbeda karena batas transaksi, perbedaan tersebut harus dijelaskan; jangan mengklaim event log identik bila tidak.

---

# BAGIAN IV — ARSITEKTUR DOMAIN ENGINE

## 16. Domain ownership

Setiap sistem memiliki satu pemilik data.

| Domain | Pemilik |
|---|---|
| Identity, Biology, Needs, Lifecycle, Skills | Character Engine |
| Personality, Emotion, Motivation | Psychology Engine |
| Memory | Memory Engine |
| Beliefs dan Knowledge | Knowledge Engine |
| Goals, Plans, Decisions | Cognition Engine |
| Relationships, Groups, Factions, Politics | Society Engine |
| Position, Movement, Spatial Occupancy | Spatial Engine |
| Inventory, Money, Jobs, Trade | Economy Engine |
| Environment, Natural Resources, Weather | Ecology Engine |
| Event History | Event System |
| World Time | World Core |
| AI Provider/Dialogue Context | AI Integration |

Peta ownership saat ini di `system-contract.js` harus diaudit dan diperluas melalui perubahan eksplisit.

Jangan membiarkan dua sistem menjadi pemilik kebenaran data yang sama.

## 17. Shared Data Contract

Semua modul harus memiliki kontrak standar.

Minimal:

```text
moduleId
moduleVersion
contractVersion
ownedDomains
dependencies
publicReadAPI
publicCommandAPI
publishedEvents
subscribedEvents
validationRules
replayReducers
migrationPolicy
schedulerPolicy
```

Bentuk final adalah keputusan Pegi setelah memeriksa kontrak runtime yang ada.

Tidak boleh membuat registry yang hanya menjadi daftar dekoratif tanpa validasi.

## 18. Command dan event

Alur mutasi standar:

```text
Request
  ↓
Command Validation
  ↓
Ownership Check
  ↓
Precondition Check
  ↓
Transaction Draft
  ↓
Domain Mutation
  ↓
State Validation
  ↓
Event Commit
  ↓
Event Publication
  ↓
Result
```

Jika satu langkah gagal, state lama harus tetap utuh.

Event harus menyimpan fakta yang diperlukan untuk replay.

Jangan menyimpan hanya nama aksi jika hasil aksi dapat berubah karena algoritma atau data eksternal. Payload harus cukup untuk merekonstruksi hasil deterministik.

## 19. RNG

- Gunakan Seeded RNG.
- Pisahkan stream RNG per domain atau identitas yang stabil jika diperlukan.
- Jangan biarkan penambahan satu NPC mengubah hasil random NPC lain tanpa alasan desain.
- Jangan gunakan RNG untuk proses yang sebenarnya dapat dihitung deterministik.
- RNG state harus dapat dipulihkan melalui snapshot.
- Replay tidak boleh melakukan undian ulang untuk hasil yang sudah dicatat.

## 20. Transaction dan atomicity

Setiap command yang mengubah beberapa domain harus memiliki batas transaksi yang jelas.

Contoh: transfer barang dan pembayaran.

Jika pembayaran gagal, transfer barang juga harus gagal.

Jangan melakukan commit sebagian.

Untuk operasi besar seperti Advance Time, Pegi harus merancang strategi transaksi, chunking, checkpoint, dan recovery. Tidak boleh mengorbankan konsistensi demi menghindari proses yang panjang.

---

# BAGIAN V — URUTAN PEMBANGUNAN SELURUH SISTEM

Urutan ini adalah dependency plan. Tidak berarti Sane boleh mulai mengerjakan semuanya sebelum spesifikasi tiap batch lengkap.

## Fase 0 — Core Hardening dan Session/Time Architecture

Lingkup:

- Audit World Core.
- Audit scheduler Character yang sudah ada.
- Session state.
- Session Time Driver.
- Time acceleration.
- Pause/offline.
- Advance Time integration.
- World Scheduler.
- Scheduler replay dan persistence.

Tujuan: memastikan seluruh domain baru kelak berjalan di atas mekanisme waktu dan penjadwalan yang benar.

Pegi harus menentukan apakah komponen yang sudah ada cukup diperluas atau perlu dipisah menjadi modul baru. Rewrite tidak diizinkan tanpa bukti.

## Fase 1 — Memory Retrieval

Milestone:

`M2.3.1 — Deterministic Memory Retrieval Foundation`

Gunakan spesifikasi yang sudah disetujui mezzo18.

API:

`retrieveMemories(manager, query)`

Sane harus mempertahankan seluruh kontrak M2.3.1 yang sudah ada, termasuk:

- Query tertutup.
- Owner isolation.
- AND antar dimensi filter.
- OR dalam array filter.
- Ranking priority/newest/oldest/insertion.
- Tie-break ID code-point.
- Limit default 8, maksimum 32.
- Deep clone.
- Read-only.
- Tidak mengubah Working Memory.
- Tidak menggunakan AI, RNG, atau waktu sistem.

Jangan memperluas scope M2.3.1 menjadi cognition atau semantic retrieval.

## Fase 2 — Memory Consolidation dan Retention

Sistem berikutnya:

1. Memory importance/relevance policy.
2. Consolidation candidate selection.
3. Memory grouping.
4. Compression/summarization yang tidak menghapus provenance.
5. Retention policy.
6. Forgetting/decay policy jika memang disetujui.
7. Historical trace dan replay.

Pegi harus menentukan algoritma, batas kapasitas, prioritas, dan aturan kehilangan informasi secara eksplisit.

Jangan mengimplementasikan penghapusan memory hanya berdasarkan umur tanpa model retention yang disetujui.

## Fase 3 — Perception, Beliefs, dan Knowledge

Perception:

- Menerima informasi dari observasi dan interaksi yang sah.
- Membedakan informasi yang disaksikan langsung dengan yang diterima dari pihak lain.
- Memvalidasi konteks dan sumber.
- Menghasilkan candidate memory atau knowledge input.

Beliefs:

- Menyimpan proposisi yang dipercaya NPC.
- Memiliki provenance.
- Memiliki tingkat keyakinan yang didefinisikan oleh model.
- Mendukung informasi bertentangan.
- Memiliki kebijakan update yang eksplisit.

Knowledge:

- Memisahkan fakta dunia dari pengetahuan individual.
- Membatasi akses informasi berdasarkan pengalaman, komunikasi, dan observasi.
- Mendukung rumor dan informasi salah.

NPC tidak boleh otomatis mengetahui semua World State.

## Fase 4 — Cognition dan Autonomy

Subdomain:

1. Goal Engine.
2. Goal hierarchy.
3. Candidate Action Generator.
4. Decision Evaluator.
5. Planner.
6. Plan Execution.
7. Interruption.
8. Replanning.
9. Outcome Evaluation.
10. Learning/update.

Alur dasar:

```text
Current State
  ↓
Needs / Motivation
  ↓
Goal Evaluation
  ↓
Candidate Action Generation
  ↓
Knowledge & Memory Context
  ↓
Decision Evaluation
  ↓
Plan Construction
  ↓
Precondition Validation
  ↓
Action Execution
  ↓
Outcome Evaluation
  ↓
Memory / Goal Update
```

Sane tidak boleh mengarang bobot decision scoring.

Pegi harus menetapkan rumus, normalisasi, tie-break, pengaruh personality/emotion, dan kebijakan seeded randomness melalui spesifikasi terpisah.

Setiap keputusan harus dapat ditelusuri ke kondisi dan alasan simulasi.

## Fase 5 — Relationships

Cakupan:

- Relationship identity.
- Directional relationship.
- Trust.
- Familiarity.
- Affinity.
- Respect.
- Obligation.
- Conflict.
- Social knowledge.
- Relationship history.

A terhadap B tidak otomatis sama dengan B terhadap A.

Perubahan hubungan harus disebabkan oleh event/interaksi yang sah.

Jangan membuat angka hubungan berubah secara acak hanya agar NPC terlihat hidup.

## Fase 6 — Groups dan Society

Cakupan:

- Group membership.
- Role.
- Leadership.
- Shared goals.
- Group resources.
- Norms.
- Institutions.
- Authority.
- Laws.
- Factions.
- Politics.
- Group decision.
- Group conflict.

Kelompok tidak boleh menghapus otonomi individu.

Anggota dapat mengikuti, menolak, mempertanyakan, keluar, atau bertindak berbeda sesuai aturan dan kondisi.

## Fase 7 — Spatial Simulation

Cakupan:

- Coordinate system.
- World units.
- World bounds.
- Regions.
- Areas.
- Locations.
- Position.
- Orientation.
- Occupancy.
- Footprint.
- Distance.
- Adjacency.
- Terrain.
- Obstacles.
- Traversal.
- Navigation.
- Pathfinding.
- Collision bila dibutuhkan.
- Interaction dengan world objects.

Spatial Engine tidak boleh mengetahui pixel coordinate, camera zoom, atau sprite size sebagai aturan dunia.

Pegi harus menentukan model koordinat dan unit sebelum implementasi.

## Fase 8 — Action dan Interaction Integration

Cakupan:

- Action Registry.
- Action Proposal.
- Intent.
- Target Resolution.
- Preconditions.
- Capability Validation.
- Resource Validation.
- Execution.
- Interruption.
- Failure.
- Consequence.
- Causal Events.

NPC hanya boleh melakukan aksi yang memenuhi kondisi dan kemampuan.

Aksi harus melewati jalur transaksi resmi.

## Fase 9 — Inventory, Resources, Jobs, dan Production

Cakupan:

- Item definitions.
- Inventory.
- Containers.
- Ownership.
- Capacity.
- Transfer.
- Resource consumption.
- Resource production.
- Workstations.
- Job assignment.
- Skill requirements.
- Production recipes.
- Maintenance.
- Spoilage bila dibutuhkan.

Transfer dan produksi harus atomik.

Tidak boleh ada barang yang hilang atau terduplikasi akibat transaksi gagal.

## Fase 10 — Economy dan Ecology

Economy:

- Currency.
- Pricing.
- Trade.
- Payment.
- Debt.
- Market.
- Supply/demand.
- Transactions.
- Economic consequences.

Ecology:

- Weather.
- Seasons.
- Temperature.
- Environmental conditions.
- Resource regeneration.
- Plants.
- Organisms.
- Ecosystem interactions.

Keduanya harus memakai World Time dan Scheduler.

Tidak boleh ada perubahan lingkungan berdasarkan Real Time ketika pemain offline.

## Fase 11 — Conflict, Combat, dan War

Cakupan:

- Conflict state.
- Threat assessment.
- Goals.
- Individual response.
- Group coordination.
- Tactical decision.
- Spatial resolution.
- Logistics.
- Retreat.
- Surrender.
- Diplomacy.
- Aftermath.
- Consequences.

Konflik harus menggunakan sistem yang sudah ada.

Jangan membuat Combat Engine sebagai sistem terisolasi yang mengabaikan karakter, psikologi, memori, hubungan, spatial, dan ekonomi.

## Fase 12 — Quest dan World Narrative

Cakupan:

- Quest state.
- Objectives.
- Conditions.
- World events.
- Narrative triggers.
- Dynamic story progression.

Quest tidak boleh memaksa semua NPC mengikuti hasil cerita yang sudah ditentukan.

World Narrative harus membaca fakta simulasi, bukan menjadi pemilik fakta tersebut.

## Fase 13 — Headless Emergent Simulation

Jalankan dunia tanpa renderer.

Buktikan skenario lintas sistem.

Contoh:

NPC kehilangan pekerjaan.

1. Status pekerjaan berubah melalui event.
2. Income dan resource ekonomi berubah.
3. Kebutuhan karakter terus diproses.
4. Psychology menerima stimulus yang valid.
5. Memory menyimpan pengalaman.
6. Belief/Knowledge memperbarui informasi yang dimiliki NPC.
7. Cognition mengevaluasi tujuan baru.
8. NPC dapat mencari pekerjaan lain.
9. Hubungan sosial dapat ikut berubah.
10. Kelompok dan ekonomi dapat menerima dampak lebih luas.

Hasil harus muncul dari interaksi sistem, bukan skrip hasil akhir yang telah ditentukan.

## Fase 14 — Text RPG Adapter

Cakupan:

- Player Input.
- Intent.
- Command Translation.
- Observation.
- Dialogue Context.
- Result Presentation.
- World Inspector.

Input pemain harus melewati validasi engine.

AI boleh membantu interpretasi bahasa, tetapi hasilnya tetap menjadi candidate command, bukan mutasi langsung.

## Fase 15 — Top-down Pixel RPG Adapter

Cakupan:

- World-to-screen mapping.
- Tile presentation.
- Sprite presentation.
- Camera.
- Animation.
- Input handling.
- Visual interaction.
- UI synchronization.

Renderer hanya membaca state dan mengirim command.

Renderer tidak menjadi pemilik World Time, NPC position, movement rules, atau collision outcome.

## Fase 16 — Isometric, 3D, dan Scaling

Cakupan:

- Isometric adapter.
- 3D adapter.
- Asset pipeline.
- Performance profiling.
- Spatial indexing.
- Simulation fidelity.
- LOD.
- Population scaling.
- Persistence expansion.

LOD tidak boleh mengubah sebab-akibat secara diam-diam.

Setiap tingkat simulasi harus memiliki aturan transisi dan pengujian.

---

# BAGIAN VI — STANDAR SPESIFIKASI TEKNIS WAJIB

## 21. Setiap sistem harus memiliki dokumen spesifikasi sendiri

Tidak cukup membuat daftar fitur.

Pegi harus memberikan detail berikut sebelum Sane memulai sistem:

### A. Objective dan Scope
- Masalah yang diselesaikan.
- Tujuan sistem.
- Batas tanggung jawab.
- Non-goals.
- Hubungan dengan visi universal engine.

### B. Existing Code Audit
- File existing yang harus dibaca.
- Fungsi existing yang akan digunakan.
- Fungsi yang tidak boleh diubah.
- Masalah kompatibilitas yang diketahui.
- Risiko perubahan.

### C. Data Schema
Untuk setiap object:
- Nama schema.
- Field.
- Tipe.
- Required/optional.
- Default.
- Range.
- Enum.
- Uniqueness.
- Referential integrity.
- Validation error.
- Migration policy.

### D. Data Ownership
- Sistem pemilik.
- Sistem pembaca.
- Sistem yang boleh mengirim request mutasi.
- Jalur mutasi resmi.
- Larangan direct mutation.

### E. API
Untuk setiap fungsi:
- Nama.
- Signature.
- Parameter.
- Return type.
- Error type/code.
- Side effect.
- Read-only atau mutating.
- Transaction boundary.
- Idempotency behavior.

### F. Algoritma
Wajib menjelaskan:
- Input.
- Kondisi awal.
- Langkah pemrosesan.
- Rumus.
- Batas.
- Prioritas.
- Tie-break.
- Output.
- Failure behavior.
- Contoh perhitungan.

### G. Execution Flow
Tuliskan langkah berurutan dari pemanggilan API sampai hasil akhir.

### H. State Transition
Jelaskan state sebelum dan sesudah proses, termasuk keadaan gagal.

### I. Event Contract
- Event name.
- Payload schema.
- Timestamp policy.
- Target IDs.
- Cause/provenance.
- Reducer.
- Replay behavior.
- Duplicate prevention.

### J. Transaction
- Apa yang termasuk satu transaksi.
- Apa yang terjadi jika gagal.
- Rollback.
- Atomicity.
- Cross-domain transaction rules.

### K. Scheduler Integration
- Event yang dijadwalkan.
- Frekuensi.
- Due-time.
- Priority.
- Tie-break.
- Rescheduling.
- Cancellation.
- Pause behavior.
- Advance Time behavior.

### L. Determinism
- RNG usage.
- Stream ownership.
- Stable iteration.
- Stable sorting.
- Replay.
- Chunk-size independence.
- Floating-point policy.

### M. File Structure
Sebutkan:
- File yang dibuat.
- File yang diubah.
- File yang tidak boleh disentuh.
- Tanggung jawab masing-masing file.
- Public exports.

### N. Testing
Setiap tes harus memiliki:
- ID.
- Tujuan.
- Input.
- Initial state.
- Operation.
- Expected output.
- Expected event.
- Expected state/hash behavior.
- Failure expectation.

### O. Acceptance Criteria
Harus dapat diuji dan dinyatakan PASS/FAIL.

### P. Implementation Sequence
Langkah pengerjaan dengan urutan dependensi.

### Q. Rollback dan Recovery
Checkpoint lokal, pemulihan, dan cara menghindari kerusakan pada hasil sistem sebelumnya.

### R. Open Decisions
Semua hal yang belum diputuskan harus disebutkan, disertai:
- Alternatif.
- Risiko.
- Rekomendasi Pegi.
- Metode eksperimen.
- Pihak yang berwenang menyetujui.

**Jika satu sistem belum memiliki detail yang cukup, sistem itu belum boleh diserahkan untuk implementasi.**

---

# BAGIAN VII — STANDAR PENGUJIAN

## 22. Lapisan pengujian wajib

Setiap sistem harus melewati:

1. Unit Test.
2. Schema Validation Test.
3. Contract Test.
4. Ownership Test.
5. Transaction Test.
6. Replay Test.
7. Snapshot/Migration Test.
8. Determinism Test.
9. Scheduler Test.
10. Integration Test.
11. Regression Test.
12. Emergent Scenario Test jika sistem sudah terhubung dengan domain lain.

## 23. Pengujian determinisme

Wajib membandingkan:

- Seed sama, input sama.
- Seed berbeda, input sama.
- Urutan request yang berbeda jika secara kontrak harus ekuivalen.
- Restore lalu lanjut simulasi.
- Raw replay.
- Browser versus Worker.
- Source versus generated bundle.
- Dua kali eksekusi.

Untuk sistem waktu, wajib menguji:

- 60 menit dalam satu advancement.
- 60 advancement masing-masing 1 menit.
- 4 advancement masing-masing 15 menit.
- Advancement lintas batas jam.
- Advancement lintas hari.
- Pause di tengah sesi.
- Keluar dan kembali.
- Advance Time melalui tidur.

Final domain state harus konsisten bila seluruh input simulasi ekuivalen.

## 24. Test hasil emergent

Pengujian tidak boleh hanya menguji fungsi secara terpisah.

Buat skenario yang memeriksa hubungan sebab-akibat.

Setiap skenario harus memeriksa:

- Event penyebab.
- Perubahan state.
- Sistem yang menerima dampak.
- Urutan kejadian.
- Hasil akhir.
- Causal trace.
- Determinisme.

---

# BAGIAN VIII — METODE PENGERJAAN SANE

## 25. Workflow batch lokal

Sane tidak perlu menghentikan pengerjaan untuk menunggu mezzo18 melakukan push GitHub.

Urutannya:

1. Baca seluruh spesifikasi batch.
2. Audit source yang relevan.
3. Buat implementation plan.
4. Implementasikan sistem pertama.
5. Jalankan tes sistem pertama.
6. Simpan checkpoint lokal.
7. Implementasikan sistem berikutnya.
8. Jalankan tes sistem berikutnya.
9. Simpan checkpoint lokal.
10. Lanjutkan sampai seluruh batch selesai.
11. Jalankan integration, regression, replay, dan determinism tests.
12. Siapkan seluruh source, bundle, laporan, dan checkpoint.
13. Serahkan hasil kepada mezzo18.
14. mezzo18 memublikasikan ke GitHub.
15. Pegi mengaudit source dan bukti.
16. Sane memperbaiki temuan jika ada.
17. mezzo18 memublikasikan revisi.
18. Pegi mengaudit ulang.
19. Setelah lolos, Pegi memperbarui changelog dan status penerimaan.

## 26. Checkpoint lokal

Setiap sistem yang selesai harus memiliki checkpoint lokal.

Checkpoint sekurang-kurangnya mencakup:
- Source sebelum sistem.
- Source setelah sistem.
- Daftar perubahan.
- Hasil tes.
- Status tes.
- Versi bundle sementara jika dibutuhkan.

Jika Sane tidak memiliki kemampuan membuat commit lokal, gunakan snapshot atau patch yang dapat dipulihkan.

Jangan mengklaim checkpoint tersimpan jika tidak ada artefaknya.

## 27. Format laporan Sane

Untuk setiap sistem:

```text
SYSTEM:
SPEC VERSION:
IMPLEMENTATION STATUS:

FILES CREATED:
FILES MODIFIED:
FILES UNCHANGED:

IMPLEMENTATION SUMMARY:
ALGORITHM USED:
API ADDED:
EVENTS ADDED:
SCHEMA CHANGED:
MIGRATION:

UNIT TEST:
CONTRACT TEST:
TRANSACTION TEST:
REPLAY TEST:
DETERMINISM TEST:
INTEGRATION TEST:
REGRESSION TEST:

CHECKPOINT:
SOURCE HASH:
BUNDLE HASH:

KNOWN LIMITATIONS:
DEVIATIONS FROM SPEC:
UNRESOLVED ISSUES:
```

Semua tes yang belum dijalankan harus ditulis NOT RUN.

Tidak boleh mengubah NOT RUN menjadi PASS berdasarkan perkiraan.

---

# BAGIAN IX — KONTROL SCOPE DAN PERUBAHAN

## 28. Jika Sane menemukan konflik

Sane harus berhenti pada bagian yang terdampak dan mengirim:

1. Spesifikasi yang bertentangan.
2. File dan fungsi yang terlibat.
3. Bukti konflik.
4. Dampak jika tetap dilanjutkan.
5. Alternatif teknis.
6. Rekomendasi.

Sane tidak boleh diam-diam mengganti rancangan.

Pegi menganalisis dan memberikan revisi.

Jika perubahan mengubah visi atau scope produk, mezzo18 harus menyetujuinya.

## 29. Klasifikasi perubahan

- **Bug fix:** memperbaiki pelanggaran spesifikasi.
- **Hardening:** memperketat validasi atau integritas tanpa mengubah perilaku yang disetujui.
- **Architecture change:** mengubah kontrak atau tanggung jawab modul.
- **Scope change:** menambah atau mengurangi kemampuan yang diminta.
- **Experimental change:** perubahan yang harus diuji sebelum diputuskan.

Setiap perubahan harus diberi kategori.

## 30. Larangan menyatukan semua sistem tanpa batas

Sane boleh mengerjakan banyak sistem dalam satu batch, tetapi tidak boleh membuat satu perubahan besar yang tidak dapat dipisahkan atau dipulihkan.

Setiap sistem harus memiliki:
- Batas file.
- Batas data.
- Batas transaksi.
- Tes sendiri.
- Checkpoint sendiri.
- Laporan sendiri.

Integrasi dilakukan berdasarkan kontrak, bukan dengan menggabungkan seluruh kode menjadi satu file besar.

---

# BAGIAN X — DOKUMEN TEKNIS TURUNAN YANG WAJIB DISELESAIKAN PEGI

Dokumen induk ini belum menggantikan spesifikasi implementasi rinci tiap sistem.

Pegi harus menyelesaikan dokumen berikut sebelum batch implementasi terkait diberikan kepada Sane:

| No. | Dokumen | Isi |
|---|---|---|
| 1 | Core Architecture Specification | World Core, state, ownership, transaction |
| 2 | World Time & Session Specification | Real Time, World Time, acceleration, pause, offline |
| 3 | Scheduler Specification | Queue, priority, due events, ordering, replay |
| 4 | Shared Contract Specification | Module API, event, command, ownership |
| 5 | Persistence & Migration Specification | Snapshot, versioning, restore, compatibility |
| 6 | Memory Retrieval Specification | M2.3.1 yang telah disetujui |
| 7 | Memory Consolidation Specification | Compression, retention, forgetting |
| 8 | Perception Specification | Observation, information access, provenance |
| 9 | Belief & Knowledge Specification | Beliefs, knowledge, confidence, contradictions |
| 10 | Cognition Specification | Goals, decisions, scoring, planning |
| 11 | Relationships Specification | Directional relationship and updates |
| 12 | Society Specification | Groups, roles, leadership, politics |
| 13 | Spatial Specification | Coordinates, movement, navigation, collision |
| 14 | Action Specification | Intent, validation, execution, consequences |
| 15 | Inventory & Resource Specification | Ownership, containers, transfer |
| 16 | Jobs & Production Specification | Work, recipes, production |
| 17 | Economy Specification | Money, trade, market, payment |
| 18 | Ecology Specification | Environment, weather, regeneration |
| 19 | Conflict & War Specification | Combat, group conflict, logistics |
| 20 | Narrative Specification | Quest, event triggers, world narrative |
| 21 | AI Integration Specification | Provider, context, validation, restrictions |
| 22 | Presentation API Specification | Text, Pixel, Isometric, 3D adapters |
| 23 | Integration Test Specification | Cross-domain scenarios |
| 24 | Performance & LOD Specification | Scaling, fidelity, optimization |

Urutan final dokumen mengikuti dependency audit.

Setiap dokumen harus memiliki nomor versi dan status persetujuan.

---

# BAGIAN XI — GATE SEBELUM SANE BOLEH MULAI

## 31. Gate A — Architecture Approval

Sebelum implementasi:
- Master architecture ditinjau mezzo18.
- Batas domain disetujui.
- World Time policy disetujui.
- Dependency order disetujui.
- Runtime boundary disetujui.

## 32. Gate B — Batch Specification Approval

Sebelum setiap batch:
- Seluruh sistem dalam batch memiliki spesifikasi lengkap.
- API dan schema final.
- Algoritma ditentukan atau diberi status experimental yang eksplisit.
- File dan urutan implementasi jelas.
- Test cases tersedia.
- Acceptance criteria tersedia.
- Non-goals tersedia.
- Risiko dan migrasi dijelaskan.

## 33. Gate C — Implementation Start

Sane hanya boleh mulai ketika Pegi memberikan:

```text
IMPLEMENTATION AUTHORIZATION

Batch:
Specification version:
Approved by mezzo18:
Required files:
Required tests:
Acceptance criteria:
Explicit non-goals:
Known risks:

STATUS: AUTHORIZED
```

Jika belum ada status AUTHORIZED, Sane tidak boleh memulai batch tersebut.

## 34. Gate D — Audit dan Acceptance

Sebuah sistem belum diterima hanya karena:
- Kodenya sudah ada.
- UI menampilkan hasil.
- Sane melaporkan PASS.
- Bundle berhasil dibuat.

Penerimaan membutuhkan pemeriksaan source, hasil tes, determinisme, integrasi, regresi, dan kompatibilitas sesuai acceptance criteria.

Pegi hanya boleh menyatakan ACCEPTED setelah bukti mencukupi.

---

# BAGIAN XII — STATUS DAN TINDAKAN BERIKUTNYA

## 35. Posisi dokumen ini

Dokumen ini menetapkan:

- Visi engine.
- Pembagian wewenang.
- Batas runtime.
- Fondasi yang harus dipertahankan.
- World Time policy.
- Session Time Driver architecture.
- Scheduler architecture.
- Domain ownership.
- Urutan pembangunan.
- Standar spesifikasi.
- Standar pengujian.
- Metode kerja Sane.
- Kontrol scope.
- Gate implementasi.

Dokumen ini **belum merupakan izin untuk membangun seluruh sistem**.

## 36. Langkah berikutnya

Setelah mezzo18 menyetujui arsitektur ini, Pegi harus menyelesaikan spesifikasi teknis pertama:

**Batch 1 — World Time, Session, Scheduler, dan Memory Retrieval.**

Urutan desain:

1. Audit kontrak `WorldClock` dan `WorldManager`.
2. Desain Session State dan Time Driver.
3. Desain World Scheduler dan event ordering.
4. Desain integrasi Advance Time dengan scheduler.
5. Integrasi dengan Character Life Simulation yang sudah ada.
6. Pertahankan pause/offline semantics.
7. Masukkan M2.3.1 Memory Retrieval yang sudah disetujui.
8. Buat seluruh test matrix.
9. Tinjau spesifikasi sebelum memberikan izin kepada Sane.

M2.3.1 tidak boleh diperluas diam-diam. Jika integrasi scheduler tidak menjadi dependensi retrieval, keduanya tetap terpisah.

**STATUS AKHIR: DRAFT — MENUNGGU PERSETUJUAN MEZZO18.**

Tidak ada implementasi baru yang diotorisasi oleh dokumen ini sampai Gate A dan Gate B terpenuhi.