# CORRECTION-DEVIATIONS — Koreksi Audit Pegi B1–B13 (Tahap A–F + Tahap G)

Dokumen ini memisahkan secara eksplisit (§9 instruksi koreksi):

1. **Spesifikasi rancangan** — Blueprint v1.4 (§73–98 dalam
   `Hybrid-Living-World-RPG-Master-Architecture-Blueprint-v1.4.md`, salinan asli
   disertakan di paket review sebagai `docs/BLUEPRINT-V1.4-ADDENDUM.md`) dan
   INSTRUKSI KOREKSI TEKNIS B1–B13 Pegi. Spesifikasi tidak diubah oleh dokumen ini.
2. **Implementasi** — program B1–B13 (m2.17.0) ditambah koreksi Tahap A–F di
   atas versi yang sama (`src/living-world/`, `index.html`).
3. **Catatan deviasi** — bagian 3–5 di bawah: keputusan implementasi lokal yang
   menyimpang dari pembacaan harfiah spesifikasi, beserta alasan & bukti.
4. **Laporan tes** — bagian 6. Angka tes bukan keputusan penerimaan.
5. **Keputusan penerimaan** — bagian 7: **READY_FOR_PEGI_REAUDIT**. Ini bukan
   ACCEPTED; changelog penerimaan tidak ditulis sebelum audit ulang Pegi dan
   persetujuan mezzo18.

## 1. Ringkasan koreksi A–F

- **A (B1, blocker):** `TransactionContext` kini multi-writer
  (`writeAuthorities` opsional kompatibel sistem-tunggal; `emptyWriteDomains`
  untuk domain terdeklarasi tanpa patch). Precondition memvalidasi aktor
  terdaftar, deklarasi unik, tepat satu writer/domain, writer terdaftar +
  `assertCanWrite(writer, domain, ctx)`, dan revision — semuanya **sebelum**
  mutator pertama. `context.write` menandai patch dengan writer dari konteks.
  `TransactionManager.executePlan` memvalidasi ulang penuh sebelum mutator:
  actor = koordinator terdaftar, `patch.writerSystemId` wajib sama dengan
  otoritas pemilik (tidak memilih bebas), publish-check per `eventWriters`
  hanya bila manifest mendeklarasikan publishes non-kosong.
  `SystemRegistry.getDomainOwner(domainId)` ditambahkan. `WorldManager` selalu
  terikat registry (default bootstrap penuh; `registry: null` hanya fixture
  tes eksplisit `allowNoRegistryFixture: true`). Jalur tunggal
  `dispatch/dispatchNew` tervalidasi otoritas via peta baru
  `core/event-write-authority.js` (128 event type terpetakan otomatis →
  writer+domains, dibangun dari `DEFAULT_REPLAY_REDUCERS`; dua event
  multi-jalur di D-3 sengaja di luar peta); meta pemanggil (`writerSystemId`/
  `writeDomains`/`writeAuthorities`) hanya konfirmasi dan wajib sama.
  Modul baru `core/system-read-view.js`: `read(domainId)` menegakkan
  `manifest.reads` (`SYSTEM_READ_NOT_DECLARED`), hasil clone beku,
  `DEFAULT_DOMAIN_ACCESSORS` eksplisit per collection aktual.
  Manifest default kini mendeklarasikan reads (world-core, character-engine)
  dan publishes (world-orchestrator `SCHEDULED_TASK_*`, character-engine
  `TIME_ADVANCED`, replayModes); domain baru `memory.lifecycle`
  (memory-engine) dan `ai.records` (ai-engine).
- **B (B3, blocker):** Kontrak handler runtime
  `executeProposal(readView, {boundaryTick, fromTick, isRecovery, tasks, clock, rng})`
  — **tidak ada `manager`**. Adapter legacy ditulis ulang membaca domain
  terdeklarasi via readView. Writer patch ditentukan runtime dari pemilik
  domain (`patch.writerSystemId` hanya konfirmasi; beda →
  `WRITE_AUTHORITY_MISMATCH`). Konflik domain dua handler →
  `CONTRACT_PATCH_CONFLICT` menolak seluruh segmen. Guard `_proposalPhase`:
  semua jalur mutasi publik ditolak selama fase proposal
  (`RUNTIME_PROPOSAL_PHASE`). RNG checkpoint per segmen committed.
  `executeCommand` kini juga menerima SystemReadView.
- **C (B2, blocker):** SessionDriver pending-world-time (lihat API berubah).
- **D (B13, blocker):** Two-slot journal ambiguous pointer commit +
  generation safety (lihat API berubah).
- **E (B12, high):** Panel Pixel2D aktif di `index.html` (bootstrap peta demo
  16×12 + wall, populasi & penempatan tervalidasi, WorldRuntime legacy +
  SessionDriver, read model committed termasuk `maps`, keyboard
  WASD/panah via PlayerIntent + `createStepMoveExecutor`, tombol
  Play/Pause/Resume/Sleep via TimeControls; sleep lewat SessionDriver,
  bukan executor sleep legacy). `tests/pixel-integration.test.js` (8 tes).
- **F:** Audit ulang B4–B11 (lihat bagian 5). Tidak ditemukan pelanggaran
  terbukti baru; tidak ada perubahan kode tambahan dari audit F.

## 2. API / schema / event yang berubah pada koreksi

Schema & daftar event **tidak berubah** (tetap 128 reducer terdaftar; golden
dan integrasi standar tidak berubah). Yang berubah adalah penegakan & API
pendukung:

| API | Perubahan |
|---|---|
| `TransactionContext` | opsi `writeAuthorities`, `emptyWriteDomains`; `context.write` menandai writer dari konteks |
| `TransactionManager.executePlan` | validasi multi-writer penuh sebelum mutator |
| `SystemRegistry.getDomainOwner(domainId)` | baru |
| `createSystemReadView` / `DEFAULT_DOMAIN_ACCESSORS` | baru (`core/system-read-view.js`, diekspor barrel) |
| `createStepMoveExecutor` / `STEP_MOVE_DELTAS` | baru (`perchance/pixel2d/input-adapter.js`, diekspor barrel) |
| `WorldManager.dispatch/dispatchNew(input, mutator, meta)` | meta `{writerSystemId, writeDomains, writeAuthorities}` tervalidasi vs peta otoritas |
| `createWorldRuntime` | menolak registry null/kosong/tak valid; handler menerima readView+clock facade+rng (bukan manager) |
| `createSessionDriver` | state/status: `pendingWorldMinutes`, `pendingRequestId`, `pendingAttemptSeq`, `pendingLastCommittedTick`; `onFrame()` mengembalikan `ok`, `committedMinutes`, `pendingWorldMinutes` (+`error` bila gagal); retry idempotency key baru |
| `buildWorldReadModel` | field aditif `maps` (clone terurut dari `state.maps`) |
| Two-slot journal (`saveEnvelope`/`rollbackToPreviousSlot`) | hasil dapat memuat `ambiguousCommitRecovered`; reason baru `POINTER_COMMIT_UNKNOWN`, `GENERATION_UNSAFE`, `POINTER_READ_FAILED`, `POINTER_WRITE_FAILED` (+`pointerUnchanged`) |
| Manifest default | deklarasi `reads`/`publishes`; domain `memory.lifecycle`, `ai.records` |
| Versi | **tetap m2.17.0 / M2.17.0** (deviasi D-6) |

## 3. Deviasi implementasi (dengan alasan & bukti)

- **D-1 — `placeEntity` bukan relokasi; langkah Pixel2D memakai B8 Movement.**
  `canOccupy` menolak aktor yang sudah terpasang di tempat lain
  (`ENTITY_ELSEWHERE`), sehingga `placeEntity` hanya untuk penempatan awal
  (komentar suite movement B8 sendiri mencatat "placeEntity bukan relokasi").
  Executor gerak resmi `createStepMoveExecutor` menjalankan satu langkah
  lewat `startMovement` + `advanceMovement` (jalur resmi & replayable);
  langkah terblokir okupan dibatalkan (`cancelMovement`) agar intent berikut
  dapat mencoba lagi; posisi tidak berubah pada kegagalan. Bukti:
  `tests/pixel-integration.test.js` E3–E6 + verifikasi browser (wall menolak,
  posisi tetap). Label `startedTick` movement dibuat unik per
  (entity, state) karena `createMovementId(entityId, startedTick)` dan
  key-press tidak memajukan tick dunia — deterministik dari state committed.
- **D-2 — Read barrier ditegakkan penuh untuk proposal handler runtime;
  service API lama tetap membaca committed state via `getState()`.**
  Handler B3 wajib SystemReadView (membaca domain tak terdeklarasi ditolak).
  Service domain B4–B11 (jalur transaksi lama) membaca prasyarat dari
  `manager.getState()` — clone defensif, bukan referensi state hidup — namun
  **semua tulisannya** lewat `dispatch/dispatchNew` yang kini tervalidasi
  writer pemilik sebelum mutator. Migrasi pembacaan service lama ke
  readView belum dilakukan; ini dicatat sebagai batasan (bagian 5), bukan
  jalur tulis bebas.
  **Status Tahap G: RESOLVED untuk layanan B4–B11 yang termigrasi.**
  Seluruh layanan baru kini membaca lewat `createManagerReadView` dengan
  deklarasi reads tervalidasi manifest dan menulis lewat
  `dispatchSystemCommand` (actor + reads/writes + otoritas +
  expectedRevision + idempotency opsional). `getState()` tertahan hanya
  pada grup pengecualian terdaftar beralasan (implementasi
  manager/read-view/transaction-context, legacy adapter pra-B1,
  persistence/serialization, proyeksi read model) — ditegakkan
  pemeriksaan statis `src/tools/architecture-audit.mjs` (R3). Batasan
  lama di atas dengan ini dicabut untuk layanan termigrasi; legacy
  adapter tetap pada jalur lama secara sadar-terdokumentasi.
- **D-3 — `TIME_ADVANCED` & `NPC_SCHEDULE_TICK` tidak masuk peta otoritas
  event.** Kedua event ditulis dua jalur sah berbeda (world-core
  `advanceMinutes`; character-engine `advanceLifeSimulation` multi-writer
  needs+identity dan `tickCharacterScheduler`), jadi meta eksplisit per situs
  wajib dan tervalidasi (`WRITE_AUTHORITY_MISSING` bila absen). Peta memuat
  128 event type lain yang terpetakan otomatis dari registry reducer.
  Tahap G: `dispatchSystemCommand` menangani event di luar peta lewat
  `writes` eksplisit milik actor (termasuk TIME_ADVANCED oleh world-core);
  kedua event ini tetap tanpa entri peta — keputusan tidak berubah.
- **D-4 — Fixture tes lama memakai `allowNoRegistryFixture`.**
  Konstruktor WorldManager menolak registry null secara default; fixture
  unit terisolasi lama yang memang menguji kontrak transaksi tanpa registry
  lulus flag eksplisit. Jalur produksi & `createWorldRuntime` tetap menolak
  registry null/kosong/tanpa `world-orchestrator`. Tidak ada validasi yang
  dilonggarkan — flag hanya mengizinkan ketiadaan registry, bukan bypass
  penulisan (dispatch tanpa meta tetap ditolak pada jalur itu).
- **D-5 — `performance/profiling.js` memakai host clock.** Lapisan
  pengukuran kinerja headless (terdokumentasi di header file): elapsed
  tidak pernah masuk WorldState/hash dan tidak dipakai domain. Satu-satunya
  pengecualian `Date.now`/`performance.now` di luar komentar; domain
  simulasi bebas keduanya (grep audit F).
- **D-6 — Versi tidak dibump (tetap m2.17.0/M2.17.0).** Koreksi dinyatakan
  sebagai tahap audit di atas m2.17.0 agar golden, marker suite historis,
  dan artefak B13 tetap dapat dibandingkan byte-per-byte oleh auditor.
  `ENGINE_VERSION`/`TEST_SUITE_VERSION` hanya berubah bila Pegi/mezzo18
  memutuskannya pada audit ulang.
- **D-7 — Kinerja UI pada dunia tersimpan besar.** Dispatch pada world
  tersimpan sesi (10 karakter, tick 43200) terukur ~1 dtk/transaksi di
  browser preview, sehingga satu key-press (start+step+intent record+render
  inspector) ~3 dtk. Ini observasi pengukuran, bukan perubahan engine;
  suite engine atas dunia kecil lulus cepat di Worker. Panel diagnostik
  historis di `index.html` (label milestone lama M2.x) tidak ditulis ulang;
  panel status utama dan panel Pixel2D adalah status kini.
- **D-8 — Panel Pixel2D tidak auto-persist.** Bootstrap peta demo, gerak,
  dan Sleep sesi ini hanya hidup di memori sampai snapshot disimpan lewat
  UI simpan yang sudah ada (perilaku konsisten UI lama). Refresh memuat
  snapshot terakhir dan **tidak menambah waktu dunia** (terverifikasi:
  tick tetap 43200, sesi tidak berjalan sendiri, tidak ada offline catch-up).
- **D-9 — Harness fault D3 direset, bukan pelonggaran produksi.** Tes D3
  me-reset penanda `pointerWriteAttempted` adapter palsu dari save benih agar
  kegagalan `get` hanya aktif setelah tulis pointer pada save yang diuji.
  Perilaku produksi yang benar dipertahankan: gagal baca pointer **awal**
  → `POINTER_READ_FAILED` (belum ada tulis ambigu); gagal read-back
  **setelah** tulis ambigu → `POINTER_COMMIT_UNKNOWN`.

Deviasi era B1–B13 sebelumnya (penengkaran skema lokal, event tambahan B8,
export konstanta retrieval) tetap tercatat di SPEC.md §Blueprint v1.4 dan
tidak diubah oleh koreksi ini.

## 4. Keputusan lokal lain yang perlu penilaian auditor

- Label unik movement pada D-1 memakai tick dunia + offset deterministik
  dari state bila ID tabrakan; bukan waktu perangkat dan terekonstruksi
  persis oleh replay (payload event membawa record penuh).
- `emptyWriteDomains` hanya untuk domain yang **dideklarasikan** sistem
  koordinator pada transaksi itu; domain tak terdeklarasi tetap ditolak.
- Executor sleep intent Pixel2D sengaja **tidak** memakai executor bawaan
  player-engine (yang memanggil `advanceMinutes` legacy); sleep UI selalu
  lewat SessionDriver (`PLAYER_ACTIVITY`), konsisten §75.1.

## 5. Batasan diketahui (audit F & umum)

- Service API lama membaca committed state via `getState()` clone (D-2);
  read barrier deklaratif baru ditegakkan untuk proposal handler runtime &
  `executeCommand`.
- `replayEvents` mentah tetap tidak mendukung tipe tak terdaftar
  (`REPLAY_UNSUPPORTED`), termasuk `CHARACTER_CREATED` (belum ada reducer —
  sama seperti sebelum koreksi). Segmen multi-event runtime direplay via
  `replaySegments()`.
- Executor `move-to`/`interact` player-engine mensyaratkan executor
  pemanggil; UI Pixel2D memasok `createStepMoveExecutor` untuk move-to.
  Intent non-move (interact tanpa konteks spatial) ditolak executor dengan
  `NOT_A_MOVE_INTENT` → `PRECONDITION_FAILED` (posisi tak berubah).
- Suite penuh di browser preview membeku di harness impor dinamis suite
  (historis sejak M2.3.0); verifikasi browser koreksi dibatasi jalur UI
  Pixel2D langsung (bagian 6). Node asli belum dijalankan di sesi ini —
  gate resmi GitHub Actions setelah push pemilik.

## 6. Laporan tes (bukan keputusan penerimaan)

- Suite penuh **785/785 lulus, dua run identik** (hash hasil `dab2b2d0`) di
  Worker atas source `src/living-world/` dan atas bundle publik
  `src/ai/m0-test-bundle.js`; runner publik independen `--twice`:
  `ok=true`, goldenMatch, secondRun identical.
- Golden standar **tidak berubah**: `32c31f71fe07a438` (tick 43650);
  integrasi A/B `35ed6058a4c17d20` tetap `allEqual`.
- Smoke finalize: scheduler 7200 aksi identik (10 NPC × 30 hari), envelope
  V2 valid & round-trip hash exact.
- Tes koreksi baru: ownership-barrier 8, runtime-purity 6, session-pending 7,
  journal-ambiguous 9 (fault-injection: fail-before, store-then-throw,
  read-back gagal, wrong-generation, corrupt-slot, slot-mismatch, rollback
  ambigu, generation safety), pixel-integration 8. Total 747 → 785;
  **tidak ada tes yang dihapus atau dilemahkan**.
- Browser (Perchance preview, jalur UI Pixel2D): bootstrap OK; gerak
  WASD/panah berpindah terpantau; wall tile menolak (posisi tetap);
  Play → ACTIVE dengan tombol benar; Sleep → +480 menit persis lewat
  SessionDriver; Pause → tick beku; refresh → tanpa catch-up. Suite-penuh
  browser: **NOT RUN** (harness membeku). Node asli: **NOT RUN** (gate CI).

- Tahap G (koreksi arsitektur lanjutan): suite baru system-boundary 11 +
  session-persistence 5; total 785 → **801/801**, dua run Worker identik
  hash `d26a12c4`; golden `32c31f71fe07a438` & integrasi `35ed6058a4c17d20`
  utuh. Pemeriksa statis `src/tools/architecture-audit.mjs`: 93 berkas
  produksi, 0 pelanggaran (R1 direct dispatch, R2 private import, R3
  manager state), 0 siklus impor. Satu penyesuaian tes lama tanpa
  pelemahan intent: ownership-barrier A7 memakai domain `spatial.maps`
  sebagai contoh tak terdeklarasi (psychology-engine kini sah
  mendeklarasikan `character.needs`). Browser jalur UI Pixel2D
  terverifikasi (Play + gerak keyboard, session ACTIVE, pending 0);
  suite-penuh browser & Node asli tetap **NOT RUN** (gate CI).

## 7. Status penerimaan

**READY_FOR_PEGI_REAUDIT.** Koreksi ini belum diterima; penerimaan B1–B13 +
koreksi menunggu audit ulang Pegi dan persetujuan mezzo18. Changelog
penerimaan **tidak** ditulis sebelum keputusan tersebut.
