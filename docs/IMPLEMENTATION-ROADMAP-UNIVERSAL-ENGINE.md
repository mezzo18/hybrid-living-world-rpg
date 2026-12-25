# Implementation Roadmap — Universal Modular Living World Engine
## Urutan implementasi berdasarkan dependensi sistem

- Status: **rancangan urutan implementasi**; belum menjadi status bahwa fitur-fitur di bawah sudah dibuat.
- Tanggal: 2026-12-23
- Repository: `mezzo18/hybrid-living-world-rpg`
- Dokumen terkait:
  - `SPEC.md` — spesifikasi dan milestone implementasi yang sudah berjalan.
  - `docs/architecture/UNIVERSAL-MODULAR-LIVING-WORLD-ENGINE.md` — visi dan batas arsitektur.
  - `docs/PROJECT-HANDOFF-2026-12-23.md` — konteks dan aturan kerja.

## 1. Aturan membaca roadmap

Roadmap ini adalah **urutan dependensi jangka panjang**, bukan perintah untuk mengganti nomor milestone yang sedang berjalan secara mendadak.

- Milestone yang sudah selesai tetap selesai; tidak diulang hanya karena visi proyek berkembang.
- Pekerjaan aktif diteruskan jika masih kompatibel dengan arsitektur universal.
- Sebelum setiap fase besar, audit kode aktual dan dependensi. Pecah menjadi submilestone kecil dengan Definition of Done dan tes.
- Jangan membangun renderer/gameplay visual sebelum kontrak simulasi dan spatial domain cukup stabil.
- Modul baru harus dapat diuji headless tanpa UI atau renderer.
- Bila audit menemukan fondasi yang kurang, buat hardening/migrasi kecil yang terukur; hindari rewrite besar tanpa bukti kebutuhan.

## 2. Urutan implementasi utama

<text>Ringkasan dependensi:</text>

```text
Fondasi deterministik + state/event/transaksi
                 |
                 v
Character & Life
                 |
                 v
Psychology + Emotion + Memory
                 |
                 v
Beliefs / Knowledge / Perception
                 |
                 v
Cognition: Goals -> Decisions -> Planning
                 |
                 v
Relationships -> Groups / Society
                 |
                 v
Spatial Simulation <----> Action / Interaction
                 |
                 v
Economy + Ecology + Factions / Politics
                 |
                 v
Conflict / War (komposisi lintas modul)
                 |
                 v
Headless Scenario & World Simulation
                 |
           +-----+------+
           v            v
       Text Adapter   Top-down Pixel Adapter
           |            |
           +-----+------+
                 v
       Isometric / 3D / genre adapters
                 |
                 v
     Scale, LOD, persistence expansion
```

Diagram ini menunjukkan ketergantungan konseptual, bukan keharusan semua modul dibangun sepenuhnya satu per satu. Spatial dapat mulai dirancang lebih awal, tetapi integrasi navigasi/aksi harus mengikuti kontrak Character dan Action.

## 3. Fase dan Definition of Done

### Fase 0 — Pertahankan dan rapikan fondasi yang sudah ada

**Status awal yang tercatat:** M0/M1, Personality M2.1, Emotion Data Foundation M2.2.1 telah dilaporkan selesai dalam README/SPEC/AI-TEST pada branch main saat audit dokumentasi.

Lingkup:
- WorldState, world clock, seeded RNG, event bus, transaction manager.
- State validator, snapshot, restore, event replay yang didukung.
- Character Schema, life state, personality, emotion data.
- Golden tests, deterministic runs, atomicity, versioned migration.

DoD:
- Golden/regression tidak berubah tanpa alasan dan bukti yang terdokumentasi.
- Snapshot restore dan event replay dibedakan secara eksplisit.
- Perubahan data baru mempunyai validator, ownership, migration/replay policy, dan tes.
- Tidak ada fitur presentation yang menjadi ketergantungan core.

**Catatan:** jangan mengulang implementasi M2.2.1. Lanjutkan submilestone emotion berikutnya sesuai SPEC setelah audit status terbaru.

### Fase 1 — Lengkapi fondasi psikologi dan memori

Urutan internal yang disarankan:
1. Emotion dynamics: stimulus, decay, batas/rentang, determinisme, dan sumber stimulus.
2. Event/replay/migration integrity untuk perubahan emosi.
3. Memory foundation: working memory dan long-term memory dengan provenance/source, waktu, relevansi, dan batas kapasitas.
4. Memory retrieval, consolidation, compression, decay/retention policy bila diperlukan.
5. Beliefs/knowledge: fakta yang diketahui agen, sumber, tingkat keyakinan, konflik informasi, dan pembaruan keyakinan.
6. Motivations/values/internal conflict bila belum tercakup dalam personality/psychology yang berjalan.

Alasan dependensi: cognition harus mengambil keputusan berdasarkan kondisi dan informasi yang jelas; ia tidak boleh membaca narasi bebas sebagai fakta dunia.

DoD:
- Data tiap domain dimiliki modul yang jelas.
- Memory membedakan fakta dunia dari apa yang diketahui/diyakini NPC.
- Provenance dapat ditelusuri.
- Stimulus dan perubahan state tervalidasi serta deterministik.
- Tes mencakup data hilang, data salah, replay, migrasi, dan kasus informasi bertentangan.

### Fase 2 — Cognition dan autonomy individual

Urutan:
1. Goal model: tujuan, subtujuan, prioritas, status, dan tenggat simulasi.
2. Perception/knowledge access: agen hanya menggunakan informasi yang secara sah tersedia baginya.
3. Candidate action generation melalui Action Registry.
4. Decision evaluator: menilai kandidat dari tujuan, kebutuhan, personality, emotion, memory, belief, kemampuan, risiko, dan aturan.
5. Planner: mengurutkan tindakan menjadi rencana multi-langkah.
6. Plan execution dan interruption: validasi ulang precondition, kegagalan, perubahan situasi, dan revisi rencana.
7. Learning/update: hasil tindakan dapat memperbarui memory/goal melalui API resmi.

Prinsip:
- NPC mengusulkan tindakan; engine memvalidasi dan mengeksekusi.
- Jangan meng-hardcode keputusan khusus untuk setiap NPC.
- Gunakan aturan deterministik dan seeded randomness yang terisolasi bila diperlukan untuk variasi yang sah.
- Pisahkan pemilihan tindakan dari eksekusi tindakan.

DoD:
- NPC dapat memilih beberapa jenis tindakan berdasarkan state berbeda.
- Dua agen dengan kondisi/pengetahuan/tujuan berbeda dapat mengambil keputusan berbeda.
- Input dan seed identik menghasilkan replay identik.
- Tindakan ilegal/tidak mungkin ditolak tanpa mutasi parsial.
- Planner dapat bereaksi pada perubahan kondisi dan kegagalan tindakan.

### Fase 3 — Relationships, Groups, dan Society

Urutan:
1. Relationship individual dan perspektif dua arah (A terhadap B tidak otomatis sama dengan B terhadap A).
2. Trust, familiarity, obligation, affinity/conflict, dan knowledge antar karakter sesuai model yang tervalidasi.
3. Group membership, roles, shared goals, norms, resources, leadership.
4. Group decision/coordination: komunikasi, proposal, persetujuan, penolakan, kepatuhan, konflik internal.
5. Factions, institutions, authority, laws/norms, political structures.
6. Social events dan perubahan hubungan/keanggotaan melalui event resmi.

Alasan dependensi: perilaku kelompok dan politik membutuhkan agen individual yang sudah memiliki tujuan, memori, pengetahuan, dan pengambilan keputusan.

DoD:
- Hubungan bersifat directional bila domain memang memerlukannya.
- Keanggotaan dan peran kelompok tervalidasi.
- Kelompok tidak menghapus otonomi individu.
- Agen dapat mengikuti, menolak, ragu, keluar, atau bertindak mandiri sesuai aturan dan kondisi.
- Group coordination deterministik dan dapat diuji tanpa AI naratif.

### Fase 4 — Spatial Simulation dan interaksi dunia

Spatial dirancang sebagai domain independen renderer. Perancangan kontrak dapat dimulai lebih awal; integrasi gameplay dilakukan setelah Character/Action cukup matang.

Urutan:
1. Coordinate system, unit, world bounds, region/area/location.
2. Position, orientation, occupancy, entity footprint bila diperlukan.
3. Distance, range, adjacency, visibility/line-of-sight bila diperlukan.
4. Traversal, movement rules, terrain, obstacles.
5. Navigation/pathfinding dan route planning.
6. Collision/physical interaction sesuai tingkat simulasi yang benar-benar diperlukan.
7. Object interaction: pintu, container, workstation, resource node, furniture, dan objek dunia.
8. Spatial event/command contract dan integration ke Action/Cognition.

Prinsip:
- World coordinate bukan pixel coordinate.
- Tilemap hanya salah satu cara memetakan ruang ke tampilan.
- Renderer tidak menghitung hasil movement/collision sebagai sumber kebenaran.
- Pathfinding dan spatial queries harus bisa dijalankan headless.

DoD:
- NPC dapat berpindah melalui aturan ruang yang tervalidasi.
- Jarak, jangkauan, dan hambatan konsisten di semua presentation mode.
- Perubahan renderer tidak mengubah hasil navigasi.
- Tes mencakup jalur valid/tidak valid, hambatan, batas area, dan determinisme.

### Fase 5 — Economy, Inventory, Jobs, dan Ecology

Urutan yang disarankan:
1. Resource/inventory model dan transfer atomik.
2. Ownership, containers, capacity, item/resource definitions.
3. Jobs, workstations, task assignment, skills/capabilities.
4. Production, consumption, crafting, maintenance, spoilage bila diperlukan.
5. Economy: prices/value, trade, payment/debt, market rules.
6. Ecology: resource nodes, regeneration, seasons, weather, environmental conditions.
7. Supply/logistics dan ketergantungan antar-lokasi.

Alasan dependensi: ekonomi dan ekologi memerlukan identitas resource, lokasi, agen, pekerjaan, serta transaksi yang dapat dipercaya.

DoD:
- Tidak ada duplikasi/hilangnya resource saat transfer atau transaksi gagal.
- Produksi dan konsumsi dapat direplay.
- Jobs memerlukan capability dan resource yang sesuai.
- Ekologi memiliki aturan waktu dan perubahan yang deterministik.
- Modul lain berinteraksi melalui API/event, bukan mengedit inventory/economy state secara langsung.

### Fase 6 — Conflict, Combat, dan War

Modul ini dibangun setelah fondasi agen, kelompok, spatial, dan resource siap. Tidak perlu membangun perang sebagai kumpulan skrip hasil yang sudah ditentukan.

Urutan:
1. Conflict model: pihak, tujuan, status, ruleset, escalation/de-escalation.
2. Threat/incident perception dan informasi yang diketahui tiap agen.
3. Individual response menggunakan cognition, emotion, memory, capability, relationships.
4. Group command/coordination dan respons yang tidak selalu seragam.
5. Spatial conflict resolution: movement, range, cover/terrain, access, retreat.
6. Resource/supply/logistics dan konsekuensi ekonomi.
7. Politics/diplomacy, negotiation, surrender, aftermath.
8. Consequence events ke health/life, emotion, memory, relationships, groups, economy, politics, dan environment.

Perilaku emergent yang diharapkan sebagai kemungkinan, bukan daftar aksi wajib:
- bertahan, mundur, atau melarikan diri;
- melindungi keluarga/rekan;
- mengikuti atau menolak perintah;
- membantu kelompok atau bertindak sendiri;
- mengorganisasi kelompok kecil;
- memilih sasaran berdasarkan tujuan, informasi, kemampuan, dan situasi.

DoD:
- Hasil tidak ditentukan satu skrip universal per karakter.
- Variasi perilaku dapat dijelaskan dari state/input agen.
- Semua konsekuensi melalui event/transaction dan domain owner masing-masing.
- Skenario perang yang sama dan seed/input sama dapat direplay identik.
- Uji variasi lintas kepribadian/tujuan/kondisi tanpa mengandalkan output narasi AI.

### Fase 7 — Headless world simulation dan skenario emergent

Sebelum visual Pixel RPG menjadi fokus utama:
1. Buat skenario dunia kecil yang berjalan tanpa renderer.
2. Jalankan NPC, kelompok, ekonomi, ecology, dan konflik sesuai modul yang sudah tersedia.
3. Buat inspector untuk state, event, goals, plans, memory references, dan causal trace.
4. Uji banyak seed, replay, invariant, dan performa.
5. Bedakan bug simulasi dari masalah presentation.

DoD:
- World simulation dapat berjalan dan diuji tanpa UI.
- Skenario menunjukkan hubungan sebab-akibat lintas sistem.
- Setiap perubahan state dapat ditelusuri ke command/event yang sah.
- Hasil identik untuk seed dan input identik.
- Tidak ada modul yang membutuhkan renderer untuk menjalankan aturan domain.

### Fase 8 — Presentation adapters: Text RPG dan Pixel RPG

Keduanya memakai engine dan world state yang sama.

Urutan:
1. Tetapkan Presentation API dan Input/Command API.
2. Text adapter: tampilkan observasi dunia, status, interaksi, dan hasil tindakan.
3. Player intent parser: ubah input teks menjadi command/intent terstruktur; AI opsional hanya membantu interpretasi.
4. Top-down Pixel adapter: map spatial coordinates ke kamera/tile/sprite, tampilkan entitas/objek, terima input pemain.
5. Sinkronisasi UI: status, inventory, dialog, map, inspector, dan feedback tindakan.
6. Uji parity: command yang setara dari Text dan Pixel menghasilkan perubahan simulasi yang sama.
7. Pastikan pindah mode tidak reset dunia, NPC, seed, event log, atau scheduler.

DoD:
- Text RPG dan Pixel RPG membaca satu state dunia.
- Input melalui dua adapter melewati validasi engine yang sama.
- Renderer tidak memiliki aturan simulasi otoritatif.
- Menonaktifkan renderer tidak menghentikan simulasi.
- Presentasi dapat diganti tanpa migrasi WorldState, kecuali ada perubahan domain yang memang versioned.

### Fase 9 — Adapter lanjutan dan skalabilitas

Urutan setelah dua adapter awal stabil:
1. Isometric adapter.
2. 3D adapter.
3. Additional genre-specific presentation/input adapters.
4. Performance profiling dan indexing.
5. Simulation fidelity/LOD untuk agen/lokasi jauh.
6. Persistence yang lebih kuat, offline advancement, dan world lifecycle skala besar bila dibutuhkan.

LOD tidak boleh mengubah sebab-akibat atau hasil dunia secara diam-diam. Setiap strategi agregasi harus memiliki aturan transisi, event, dan pengujian determinisme.

## 4. Urutan modul ringkas dan dependensi

| Modul | Bergantung terutama pada | Harus siap sebelum |
|---|---|---|
| Core/event/transaction | — | semua modul |
| Character/life | Core | autonomy, spatial actor |
| Psychology/emotion | Character + Core | cognition |
| Memory/beliefs/knowledge | Character + Psychology + provenance | perception/cognition |
| Cognition/planning | Character + Psychology + Memory + Action Registry | group autonomy, emergent conflict |
| Relationships | Character + Memory/knowledge | groups/society |
| Groups/factions/politics | Relationships + Cognition | large-scale conflict/war |
| Spatial | Core + world entities; integrasi Action | navigation, pixel adapter, conflict |
| Inventory/economy/jobs | Character + transactions + spatial locations | logistics, war consequences |
| Ecology | World clock + spatial/resources | economy/environmental simulation |
| Conflict/war | Cognition + Groups + Spatial + Economy + Character | large-scale war scenarios |
| Headless scenarios | domain modules implemented | renderer parity validation |
| Text/Pixel adapters | Presentation API + commands + spatial as needed | Isometric/3D adapters |
| LOD/scale | stable domain semantics + replay | large population/world scale |

Catatan: beberapa domain dapat dikembangkan paralel setelah kontraknya stabil. Tabel menunjukkan dependensi minimum, bukan larangan kerja paralel.

## 5. Aturan pemecahan milestone

Setiap fase besar harus dipecah menjadi submilestone kecil dengan format:
- Objective dan batas scope.
- Existing files/modules to inspect.
- Exact data contract dan ownership.
- Event/command/API yang ditambah.
- Migration/replay compatibility.
- Unit, contract, integration, deterministic, replay, dan regression tests.
- Browser Preview / Worker / runner verification sesuai jalur yang tersedia.
- Golden hash dan baseline comparison bila relevan.
- Definition of Done yang dapat diperiksa.
- Daftar yang secara eksplisit **tidak** dikerjakan pada submilestone itu.

Satu submilestone tidak boleh menyelundupkan sistem dari fase berikutnya. Jika dependensi baru ditemukan, dokumentasikan sebagai perubahan rencana sebelum implementasi.

## 6. Posisi milestone aktif

Saat dokumen ini disusun, README/SPEC/AI-TEST pada main melaporkan M2.2.1 Emotion Data Foundation selesai (272/272 tes). Maka:
- Jangan mengulang M0/M1/M2.1/M2.2.1.
- Audit laporan dan commit terbaru sebelum menentukan task implementasi selanjutnya.
- Secara urutan, pekerjaan berikutnya adalah menyelesaikan rangkaian Emotion (dynamics, replay/integrity, integration) yang telah direncanakan di SPEC, lalu lanjutkan Memory/Beliefs dan Cognition sesuai dependensi.
- Roadmap ini tidak menggantikan SPEC dan tidak mengubah kode.

## 7. Hal yang sengaja belum dikunci

- ECS atau model entity-component final.
- Rumus numerik personality/emotion/decision scoring.
- Detail model combat/war.
- Format final module manifest.
- Koordinat/physics/collision detail sebelum kebutuhan spatial diuji.
- Engine grafis, library pixel, asset pipeline, dan platform deployment.
- LOD dan skala maksimum populasi.
- Multiplayer dan server-authoritative architecture.

Keputusan tersebut harus dibuat ketika ada kebutuhan dan bukti implementasi, bukan ditebak terlalu awal.

## 8. Prinsip pengaman proyek

1. Jangan mengorbankan determinisme demi kemudahan renderer.
2. Jangan membuat NPC menjadi chatbot yang menentukan seluruh state.
3. Jangan menambahkan sistem domain dengan akses langsung ke state modul lain.
4. Jangan mengklaim fitur selesai hanya karena tercantum di roadmap.
5. Jangan memaksa seluruh arsitektur selesai sebelum milestone kecil yang kompatibel bisa berjalan.
6. Jangan mengubah urutan milestone aktif tanpa audit dampak dan migrasi.
7. Pertahankan Blueprint v1.0 asli; roadmap ini adalah lapisan urutan implementasi, bukan penggantinya.

---
Roadmap ini adalah rencana dependensi yang dapat direvisi melalui audit dan keputusan terdokumentasi. Status implementasi aktual tetap ditentukan oleh kode dan hasil pengujian yang dapat diperiksa.
