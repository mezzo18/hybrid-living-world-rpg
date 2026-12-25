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
- Node.js 22.24.0 benar-benar digunakan oleh GitHub Actions. Ini membuktikan eksekusi Node di CI, bukan eksekusi lokal Pegi atau Perchance.
- Golden M0 `32c31f71fe07a438` tetap cocok; integration A/B `35ed6058a4c17d20` dilaporkan tidak berubah.
- Review fix menggunakan parsing numerik versi snapshot; `m2.10.0` dan `m2.20.0` tidak lagi salah diklasifikasikan sebagai pra-emotion. `validateSnapshot` menolak format malformed sebelum migrasi.
- Engine version tetap `m2.2.0`; nomor milestone dan engine version tidak selalu identik.
- Batas M2.2.1 tetap: belum ada stimulus/decay emosi atau pengaruh emosi pada scheduler/keputusan NPC.
- Detail temuan, perubahan, commit, bukti tes, dan keputusan penerimaan tercatat di `docs/changelog/M2.2.1-REVIEW-FIX.md`.
- AI-TEST tetap membedakan restore-and-continue dari true event replay; jangan menyebut keduanya sebagai hal yang sama.

Status ini berdasarkan source/diff dan log CI yang diaudit; hasil browser/Worker tambahan tetap ditandai sebagai laporan dari sesi Perchance.

## 3. Aturan kerja dan batas tanggung jawab

### Implementasi
- Sane mengerjakan kode runtime, UI, dan pengujian di lingkungan Perchance.
- User mengirimkan laporan/perubahan implementasi dan memublikasikannya ke GitHub.
- Pegi tidak boleh menyuruh Sane mengambil kode dari GitHub sebagai sumber runtime kecuali user secara eksplisit mengubah alur ini.
- GitHub adalah salinan audit/review untuk Pegi, bukan sumber eksekusi Perchance.

### Audit dan dokumentasi
- Pegi memeriksa perubahan GitHub setelah user menyatakan perubahan sudah dipush.
- Pegi membedakan pemeriksaan source code dari eksekusi tes yang benar-benar dijalankan.
- Pegi bertanggung jawab memperbarui dokumentasi proyek setelah satu bagian/milestone selesai, dengan bukti yang tersedia.
- Update dokumentasi harus dipisahkan dari branch kerja implementasi agar tidak tertimpa oleh push Sane.

## 4. Strategi pemisahan dokumentasi Git

- Perubahan dokumentasi Pegi dibuat di branch khusus: `docs/project-documentation`.
- Jangan menggabungkan dokumentasi ke branch implementasi secara otomatis.
- Gunakan file baru dengan path unik untuk catatan arsitektur, keputusan, dan snapshot handoff.
- Jangan mengedit file implementasi atau file yang dikelola Sane hanya untuk menambahkan catatan.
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


## 10. Status update — M2.2.2 Emotion Dynamics Foundation (2026-12-24)

**Status: accepted for the defined M2.2.2 scope.** The implementation is on `main` at:
- `8a065505b2a8781325ccdac6993f7a4d7c02381b` — `feat: M2.2.2 Emotion Dynamics Foundation`.
- `a5ee4272d6b9b118cb4994eb6231dec16247d3e0` — CI-generated bundle refresh (`build: refresh M1.1 source bundle [skip ci]`).

Implemented scope:
- `living-world/character/emotion-simulation.js`: explicit-delta stimulus, delayed decay before stimulus, clamping, and deterministic world-tick decay using `clock.calendar.minutesPerHour`.
- `living-world/core/event-replay.js`: `EMOTION_STIMULUS_APPLIED` and `EMOTION_DECAY_APPLIED` reducers; strict payload/target/timestamp/tick validation; no-op decay events rejected.
- `living-world/tests/emotion-simulation.test.js`: 27 new tests; total suite is 304.
- Engine/test suite versions are `m2.2.2` / `M2.2.2`; emotion-entry schema and snapshot schema version 1 are unchanged.
- Scheduler, action selection, Character Schema, and RNG behavior remain outside this milestone's mutation scope.

Independent CI evidence:
- Workflow [51503382416](https://github.com/mezzo18/hybrid-living-world-rpg/actions/runs/51503382416), commit `8a065505b2a8781325ccdac6993f7a4d7c02381b`, completed successfully with three successful jobs.
- Runtime: Node.js `22.24.0`.
- Source engine: 304/304, zero failures, run twice identically; golden `32c31f71fe07a438`, final tick `43650`.
- Published bundle: 304/304 on both runs, `goldenMatch=true`, second run identical.
- CI-generated bundle: 304/304 on both runs, `goldenMatch=true`, second run identical.
- CI generated the bundle from `living-world/index.js` using esbuild and pushed the resulting bundle refresh commit. This independently covers the Node execution that Perchance's original report marked NOT RUN locally.

Additional Sane-reported evidence (not independently reproduced in Pegi's environment): browser preview 304/304 twice and UI button 304/304; Worker bundle twice; integration A/B hash `35ed6058a4c17d20`; scheduler 7,200 outcomes unchanged with/without stimulus; m2.2.0 snapshot restore hash `99f42130875cc5d6`.

Code review:
- Reviewed the M2.2.2 implementation module, both replay reducers, tests, SPEC, and commit diff.
- No blocking defect found within the defined milestone scope. Shared pure calculations are used by service/replay; stimulus input is closed and explicit; decay preserves fractional-hour remainder until baseline; state mutation occurs through the official transaction path; historical replay and snapshot compatibility are tested.
- Follow-up hardening candidate: current emotion-entry validation checks `lastUpdatedTick >= 0` but does not cross-check it against `WorldState.currentTime.tick`. Public M2.2.2 APIs do not create future timestamps, so this is not a blocker for the present scope; consider a separate temporal-consistency validation task if snapshots or internal callers need that invariant.

**Acceptance decision:** M2.2.2 is accepted for Emotion Dynamics Foundation only. This does not mean emotion affects NPC action selection, cognition, or scheduler; those remain future work.

Changelog: `docs/changelog/M2.2.2-ACCEPTANCE.md` on `docs/project-documentation`. The documentation branch and PR #2 remain separate from `main` until deliberately merged.


## 11. Next milestone design — M2.2.3 Emotion Replay Compatibility

**Status: designed by Pegi; not implemented.** M2.2.2 has been accepted. SPEC M2.2.1 explicitly deferred full emotion replay compatibility to M2.2.3. The design is recorded at `docs/specs/M2.2.3-EMOTION-REPLAY-COMPATIBILITY.md` on `docs/project-documentation`.

Core decision: preserve `replayEvents()` as raw, historically faithful event replay (no invented emotion records), and add a separate `replayEventsWithEmotionMigration()` API. The new API runs raw replay first, then applies the existing `applyEmotionMigration()` only when the initial snapshot version is pre-emotion according to `isPreEmotionSnapshot()`. It returns both `historicalReplayHash` (before migration) and `finalHash` (after migration), plus explicit migration metadata. m2.2.0+ snapshots are not silently migrated. Snapshot schema and event history remain unchanged.

This is the next implementation task. Pegi owns this design and its acceptance criteria; Sane only implements it, tests it, and reports/commits the result. Memory Foundation is deferred until this explicitly promised replay-compatibility gap is closed.


## 12. Status update — M2.2.3 Emotion Replay Compatibility (2026-12-25)

**Status: accepted.** Implementation is on `main`:
- `d96dc7f69c92b9236f434ad69188a03e45091b41` — `feat: M2.2.3 Emotion Replay Compatibility`.
- `f0fd4e5d4f12911d72297f1ba28019d6a901f17f` — CI-generated bundle refresh.

The new `replayEventsWithEmotionMigration()` API preserves raw replay and applies the existing emotion baseline migration only for pre-emotion initial snapshots. The original `replayEvents()` function body was compared between the M2.2.2 and M2.2.3 commits and is byte-identical (4,620 characters). M2.2.3 adds 17 tests, bringing the suite to 321.

Independent GitHub Actions run [51722253136](https://github.com/mezzo18/hybrid-living-world-rpg/actions/runs/51722253136) completed all three jobs successfully on Node.js 22.24.0: source suite 321/321, published bundle 321/321, generated bundle 321/321; each relevant two-run check was deterministic and golden matched `32c31f71fe07a438`, final tick 43650. This resolves the earlier Sane-session Node NOT RUN limitation.

Acceptance details and code review: `docs/changelog/M2.2.3-ACCEPTANCE.md` on `docs/project-documentation`.

**Next design task:** Memory Foundation. Pegi owns the design/specification and acceptance plan; Sane implements only after receiving that approved design. Do not delegate milestone design decisions to Perchance.


## 13. Next milestone design — M2.3.0 Memory Core Foundation (2026-12-25)

**Status: designed by Pegi; not implemented.** M2.2.3 is accepted. The next roadmap item is Memory Foundation, grounded in Blueprint §8 and Fase 1 of the universal-engine roadmap. The complete implementation design is docs/specs/M2.3.0-MEMORY-CORE-FOUNDATION.md on docs/project-documentation.

Core scope: append-only long-term MemoryRecord storage with provenance, world timestamp, confidence/importance/emotionalImpact metadata; a bounded Working Memory index (maximum 8 references per owner) pointing to owned long-term records; read APIs and explicit store/set commands; strict state validation, transaction events, deterministic replay, and old-snapshot compatibility. The optional WorldState collections memories and workingMemories must not be added to initial state, preserving M0 golden hash. Snapshot schema stays v1; missing collections remain absent and valid.

Explicitly deferred: automatic event awareness/perception, memory formation from EventBus, retrieval ranking, consolidation, compression, forgetting/retention, beliefs, cognition, AI/LLM, and semantic vector search. Memory content is caller-supplied; engine does not invent what an NPC knows.

Pegi owns this design and acceptance criteria. Sane implements only after receiving this specification; it may raise technical objections with evidence but must not independently redesign or expand scope.


---

## 14. Current handoff update — M2.3.0 accepted (2026-12-25)

This addendum supersedes earlier “next task” statements in this dated handoff where they conflict with the current repository state. Earlier sections remain as historical context and were accurate at their stated point in time.

**Latest accepted milestone:** M2.3.0 Memory Core Foundation.

- Engine version: `m2.3.0`; test suite: `M2.3.0`; snapshot schema remains version 1.
- Implementation: [`7285283`](https://github.com/mezzo18/hybrid-living-world-rpg/commit/7285283a9404891f992524b2e52ab321e3340518).
- Snapshot integrity review-fix: [`fbf56b8`](https://github.com/mezzo18/hybrid-living-world-rpg/commit/fbf56b8a890726245c148fa038af9a7a6289583b).
- Final generated bundle: [`b4c27ba`](https://github.com/mezzo18/hybrid-living-world-rpg/commit/b4c27bad5cb72eafe760faaa4b8dac4c43a3605e).
- GitHub Actions: 3/3 jobs passed; source, published bundle, and generated bundle each ran 368/368 tests twice identically under Node.js 22.24.0. Golden M0 remains `32c31f71fe07a438`, final tick 43650.
- Memory snapshot validation binds MemoryRecord and MEMORY_STORED events bidirectionally. See `docs/changelog/M2.3.0-ACCEPTANCE.md`.

**Scope boundary:** Memory Core Foundation does not implement automatic perception or memory formation, retrieval/ranking, consolidation, compression, forgetting/retention, beliefs, cognition, memory-driven action selection, or AI-generated memory.

**Next step:** Pegi must audit the current implementation and roadmap dependencies, then prepare the next smallest dependency-valid design/specification with Definition of Done and tests. Sane must not begin a new milestone until mezzo18 approves that design. The next milestone number and scope are intentionally not assigned by this handoff addendum.

GitHub remains the audit/documentation mirror; Perchance remains the implementation/runtime environment. Pegi maintains documentation on `docs/project-documentation`; Sane does not fetch or execute runtime code from GitHub.
