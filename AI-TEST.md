# AI-TEST — Cara AI lain mengetes M0 secara langsung

Tujuan: AI lain (browser agent, sandbox JS, atau AI chat yang menerima tempelan)
bisa membuktikan sendiri bahwa engine M0 benar-benar jalan — bukan percaya
klaim tampilan. Acuan nilai benarnya: `ai/m0-golden.json` (engine m1.0.0).

Fakta kunci: engine di `living-world/` adalah ES modules murni tanpa dependensi
Perchance/DOM/browser. Satu-satunya kode yang menyentuh Perchance adalah UI
(`index.html`, kv-plugin) — tes dan skenario tidak membutuhkannya.

## Status source saat ini — Blueprint v1.4 B1–B13 (engine m2.17.0)

Engine source terbaru (proyek aktif Perchance) adalah `m2.17.0`, test suite
`M2.17.0`, dan source saat ini mencakup **840 tes**: 397 fondasi M0–M2.3.1,
350 suites Blueprint v1.4 B1–B13, 38 tes koreksi audit Pegi Tahap A–F,
16 tes koreksi arsitektur Tahap G ronde 1, 20 tes bersih ronde 2, serta
9 tes tambahan dari perbaikan lokal Pegi (5 tambahan transaction-boundary
+ 4 tambahan session-persistence), 3 tes ronde 3 (B1/B2/A3/A4), dan
7 tes koreksi R3-B1 deteksi reorder. Suite sekarang memiliki
`transaction-boundary` 21, `architecture-audit` 6, dan
`session-persistence` 16 tes. Pemeriksaan statis memeriksa 94 berkas produksi (R1–R4, termasuk siklus impor).
Job `architecture-audit` ditambahkan Pegi pada branch koreksi dokumentasi/CI;
status gate baru menunggu PR/merge dan CI atas workflow yang diperbarui. Status:
**READY_FOR_PEGI_REAUDIT — diuji di Perchance**. Tes source: 840/840 dua run
Worker terpisah identik (hash hasil 989e70f9) dan 840/840 di halaman
Perchance via runner chunked per-suite (tombol suite-penuh sinkron
membekukan harness preview agen — batas harness, bukan engine).
Bundle publik yang ada masih build lama dan tidak menjadi bukti untuk patch ini.


Golden M0 tetap `32c31f71fe07a438` pada tick `43650`, integrasi A/B tetap
`35ed6058a4c17d20`. Source suite 840/840 lulus dua run Worker terpisah dengan hasil identik; bundle
`ai/m0-test-bundle.js` masih artefak lama dan TIDAK boleh dipakai sebagai
bukti atas source patch ini sampai dibangun ulang. Runtime Perchance terverifikasi via runner chunked per-suite (840/840).
GitHub Actions run #85 pada commit `8a2ed41b3875a1097a50d31988be345a929891be`
berstatus success, tetapi memakai workflow sebelum job architecture-audit
terpisah ditambahkan. Validasi job baru menunggu CI pada branch koreksi Pegi.

Koreksi audit Pegi Tahap A–F (di atas m2.17.0 yang sama, tanpa bump versi):
ownership/write-barrier multi-writer + read barrier (A), proposal purity &
RNG checkpoint per segmen (B), SessionDriver pending world-time (C), journal
ambiguous pointer commit + generation safety (D), integrasi Pixel2D aktif
di `index.html` (E), audit B4–B11 (F). +38 tes baru (785 total); status
**READY_FOR_PEGI_REAUDIT** — penerimaan menunggu audit ulang Pegi.
Verifikasi sesi koreksi: Worker 785/785 dua run identik (`dab2b2d0`) atas
source & bundle publik (hasil historis sebelum patch) + runner publik `--twice` goldenMatch; jalur UI
Pixel2D di browser terverifikasi (bootstrap, gerak, wall menolak,
Play/Sleep/Pause, refresh tanpa catch-up). Suite-penuh browser & Node asli
tetap **NOT RUN** jujur (harness preview membeku; gate Node = CI).

Review fix integritas snapshot (saran audit Pegi sebelum penerimaan M2.3.0;
versi tetap m2.3.0): `validateWorldState` kini mengikat setiap MemoryRecord ke
event `MEMORY_STORED` penyimpanannya dua arah (id tepat `mem_<event.id>`,
payload event sama persis dengan record, targetIds tepat `[ownerId]`,
timestamp sama persis, eventId sumber tercatat sebelum event penyimpanan;
setiap event penyimpanan wajib memiliki record yang sesuai). Snapshot yang
record/event-nya diedit lalu `stateHash` dihitung ulang tetap ditolak
(4 tes tamper baru di suite memory). **M2.3.0 DITERIMA** untuk lingkup
Memory Core Foundation termasuk review-fix ini (audit Pegi di
`docs/changelog/M2.3.0-ACCEPTANCE.md`; CI independen 368/368 tiga job
dicatat dokumen tersebut; sinkronisasi status di Perchance dokumentasi
saja atas jawaban Pegi 2026-12-25 — tanpa klaim Sane menjalankan ulang
tes penerimaan).

M2.3.1 (Memory Retrieval Foundation) terimplementasi lokal (fondasi batch B0 program Blueprint v1.4), status penerimaan M2.3.1 mengikuti audit program: `retrieveMemories(manager, query)`
read-only per owner (filter AND/OR-array, sort
priority/newest/oldest/insertion, limit default 8 maks 32, hasil clone;
tanpa event/RNG/perubahan Working Memory). Verifikasi sesi ini: suite
retrieval 29/29 dan suite penuh 397/397 dua run identik di Worker bundle
+ runner publik `--twice` goldenMatch (§Status verifikasi). Run browser
penuh M2.3.1: **NOT RUN** (impor dinamis suite membekukan harness
preview — dikenal; halaman pulih sesudah refresh). Node asli: tetap
NOT RUN (gate GitHub Actions saat push).

## Jalur Publik — web reader / AI teks (tanpa menjalankan JavaScript)

Dua file ini ter-host di URL publik yang bisa di-fetch langsung oleh pembaca
web mana pun (tanpa browser, tanpa iframe, tanpa eksekusi JS):

- Laporan hasil tes (JSON, stempel engineVersion + golden):
  https://user.uploads.dev/file/9589d25853af1209b2f8d41bcb3488e2.json
- Bundle engine satu file (untuk AI sandbox yang bisa menjalankan JS):
  https://user.uploads.dev/file/47b471db80e533d3772825021540d705.js
- Salinan teks persis dari bundle yang sama (`.txt`, isi identik byte-per-byte —
  simpan sebagai `.js` untuk menjalankannya; untuk pembaca yang hanya menerima teks polos):
  https://user.uploads.dev/file/78eeb711241197ce1d34f04104de210f.txt
- Runner independen (Node ≥ 20 / Worker / browser, tanpa dependensi):
  https://user.uploads.dev/file/0869352a1fbb56644322784ce4f52eb8.js
  (sumber repo: `ai/run-tests.mjs` — simpan sebagai `run-tests.mjs`)

Cara verifikasi dari laporan publik: `ok === true`, `passed === total === 785`,
`scenario.finalHash === golden.finalHash` (`32c31f71fe07a438`),
`scenario.finalTick === 43650`, dan `integrated.allEqual === true`.
Sudah dibuktikan dengan fetch polos: ketiga URL membalas HTTP 200 dan isi JSON/JS/txt terbaca utuh.

Catatan: laporan adalah snapshot statis untuk `engineVersion` yang tertulis
di dalamnya. Bila engine berubah versi, laporan + bundle publik wajib
dibangkitkan dan diunggah ulang bersamaan (lihat "Regenerasi bundle").

## Jalur A — AI dengan browser (paling langsung)

Buka generator dengan parameter tes, tunggu panel JSON terisi sendiri.
Penting (terbukti dari pengujian): parameter `?m0test=1` pada URL top-level
Perchance **tidak diteruskan** ke iframe, dan pembaca web hanya menangkap
kerangka top-level — jadi jalur ini hanya berlaku bila AI membuka iframe
generator secara langsung. Untuk pembaca web biasa, pakai Jalur Publik di atas.

- `https://perchance.org/2o1d4c4uaf?m0test=1`
- atau navigasi iframe langsung ke path generator + `#m0test=1`
  (fragment memicu tes lewat `hashchange`, tanpa reload)

Lalu baca elemen `#m0TestJsonEl` (JSON: `{engineVersion, ok, passed, total,
tests[], scenario{...}}`). Atau, bila punya akses eval di halaman:

```js
await window.LivingWorldM0.ready;
const r = await window.LivingWorldM0.runM0Tests();
const s = window.LivingWorldM0.runDeterministicScenario(12345);
// lolos bila: r.ok === true && r.passed === 747 && s.finalHash === "32c31f71fe07a438" && s.finalTick === 43650
// API karakter M1.0 juga tersedia: LivingWorldM0.createCharacter / validateCharacter / registerCharacter
```

## Jalur B — AI dengan sandbox JS (Node / Deno / Bun / Worker / runtime lain)

Ambil satu file `ai/m0-test-bundle.js` dari repo ini — atau dari URL publik
https://user.uploads.dev/file/47b471db80e533d3772825021540d705.js
— (±1,85 MB, hasil bundle esbuild dari `living-world/`), lalu:

```js
import { runM0Tests, runDeterministicScenario, runIntegratedScenario, replayEvents, createCharacter, validateCharacter, registerCharacter, WorldManager } from "./m0-test-bundle.js";
const tests = await runM0Tests();
const s = runDeterministicScenario(12345);
const i = await runIntegratedScenario(12345);
console.log(tests.ok, tests.passed, "/", tests.total); // harus: true 747 / 747
console.log(s.finalHash, s.finalTick);                 // harus: 32c31f71fe07a438 43650
console.log(i.allEqual, i.restoreOk, i.a.finalHash);   // harus: true true 35ed6058a4c17d20 (i.replayOk = alias lama restoreOk)
// Karakter M1.0 (schemaVersion 1):
const rules = { speciesIds: ['human'], sexes: ['female', 'male'] };
const c = createCharacter(
  { identity: { id: 'char_1', name: 'Bima', birthTick: 0, origin: {} },
    biological: { speciesId: 'human', sex: 'male', ageTicks: 1000 } },
  { worldId: 'living-village-01', tick: 10 }, rules);
console.log(validateCharacter(c, rules).valid);        // harus: true
const wm = new WorldManager({ worldId: 'living-village-01', seed: 1, characterRules: rules });
console.log(registerCharacter(wm, c, rules).ok, wm.getState().characters.length); // true 1
// M1.0.1: satu sumber aturan per manager — registerCharacter dengan rules berbeda ditolak;
// restore memakai rules yang sama secara eksplisit: WorldManager.restore(snap, {characterRules: rules}).
// Restore TANPA rules hanya mengklaim validasi struktural.
// M1.0.2 (constructor & adopsi aman):
// - new WorldManager({transactionManager: tmBerRules, characterRules: rulesBerbeda}) DITOLAK (throw);
//   TM tanpa rules + characterRules eksplisit → rules DIINJEKSI ke TM, tidak diabaikan.
// - Adopsi ruleset pertama menolak bila karakter yang SUDAH ada di state melanggar ruleset
//   baru (species/capabilityScale/worldId) — error menyebut ID + path karakter bermasalah,
//   tanpa mengubah state/rules dan tanpa event.
```

Bundle ini sudah diverifikasi berjalan di Worker `execute_js` (di luar halaman
browser) dengan hasil identik dengan browser. Tidak perlu npm install apa pun.

## Jalur C — AI chat teks (tanpa eksekusi kode)

Minta pengguna menekan **"Salin JSON Hasil Tes"** di halaman generator lalu
menempelkannya ke chat. Verifikasi dari teks saja:

- `engineVersion` = `"m2.17.0"`, `ok` = `true`, `passed` = `total` = `747`
- `scenario.finalHash` = `"32c31f71fe07a438"`, `scenario.finalTick` = `43650`
- `scenario.eventIds` = `evt_000001` … `evt_000005`, `revision` = `5`
- `integrated.allEqual` = `true`, `integrated.a.finalHash` = `integrated.b.finalHash` = `"35ed6058a4c17d20"`

## Independent Execution — uji di luar Perchance (tanpa akun, tanpa data browser pengguna)

Runner `ai/run-tests.mjs` menjalankan **seluruh test suite dari bundle yang
dipublikasikan** (kode aktual bundle — bukan salinan report mana pun) dan
mencetak satu objek JSON. Tidak memerlukan akun Perchance, tidak membaca
localStorage/IndexedDB pengguna (suite memakai database memori internalnya),
dan fixture-nya deterministik (literal + seed tetap; tanpa `Math.random()`
atau waktu sistem di jalur engine).

### Persyaratan runtime (minimum)

- **Node.js ≥ 20** — `fetch` global + dynamic `import()` dari `data:` URL;
  tanpa `npm install`, tanpa dependensi apa pun. Atau:
- **Worker / browser modern** — dukungan ES modules + dynamic `import()`;
  runner diimpor sebagai modul lalu `main([...argv])` dipanggil (lihat contoh di bawah).

### Perintah untuk pihak ketiga

```bash
# 1) Ambil runner (sekali saja), simpan sebagai run-tests.mjs:
#    https://user.uploads.dev/file/0869352a1fbb56644322784ce4f52eb8.js

# 2) Jalankan terhadap bundle terpublikasi (default bila argumen kosong):
node run-tests.mjs

# 3) Bundle eksplisit (URL publik atau path lokal):
node run-tests.mjs https://user.uploads.dev/file/47b471db80e533d3772825021540d705.js
node run-tests.mjs ./m0-test-bundle.js

# 4) Jalankan seluruh suite DUA kali dengan seed identik dan bandingkan:
node run-tests.mjs --twice

# 5) Seed skenario lain (goldenHash tetap dihitung dari seed emas 12345):
node run-tests.mjs --seed=777
```

Exit code Node: `0` bila `ok`, `1` bila ada tes gagal atau bundle tidak termuat.

### Skema output JSON (field wajib)

| Field | Isi |
|---|---|
| `engineVersion` | export `ENGINE_VERSION` bundle — saat ini `"m2.17.0"` |
| `testSuiteVersion` | export `TEST_SUITE_VERSION` bundle — saat ini `"M2.17.0"` |
| `runtime` | `"node/<versi>"` di Node, `"browser"`/`"worker"` di runtime web |
| `total` / `passed` / `failed` | dari `runM0Tests()` bundle; bundle yang ada saat ini adalah build historis dan bukan bukti source patch terbaru |
| `skipped` | selalu `0` — harness tidak mengenal konsep skip; semua tes terdaftar selalu dijalankan |
| `goldenHash` | finalHash skenario emas seed 12345, dihitung ulang dari bundle saat itu juga |
| `finalHash` | finalHash skenario pada seed yang diminta (`--seed`, default 12345) |
| `failureDetails` | `[{suite, name, detail}]` tes gagal; `[]` bila semua lulus |

Field tambahan: `kind`, `source`, `seed`, `ok`, `goldenMatch` (`null` bila
seed ≠ 12345; `true` berarti finalHash seed 12345 cocok dengan goldenHash),
dan `secondRun: {total, passed, failed, ok, identical}` bila `--twice`.

Contoh pemakaian programatik di Worker (tanpa Node):

```js
const runner = await import("https://user.uploads.dev/file/0869352a1fbb56644322784ce4f52eb8.js");
const out = await runner.main(["--twice"]); // bundle publik sebagai default
console.log(out.ok, out.passed, "/", out.total, out.goldenHash, out.finalHash);
```

### Status verifikasi (jujur)

- Terverifikasi di sesi pembuatan: logika inti runner (impor bundle dari URL
  publik, dua run identik, cabang error bundle 404) dijalankan di Worker
  sandbox — output sesuai skema, `747/747`, `goldenHash === finalHash ===
  "32c31f71fe07a438"`, `goldenMatch === true`, `secondRun.identical === true`
  (program Blueprint v1.4 B1–B13: runner terhadap bundle terpublikasi `d3edbb99…js` dengan
  `--twice`). Suite penuh 747/747 dua run identik (hash hasil `5ecdc6eb`) di Worker bundle
  dari source final. Run sinkron suite penuh di preview membeku pada
  harness (keterbatasan yang dikenal), sehingga verifikasi penuh
  mengandalkan Worker bundle + runner publik di atas dan gate GitHub
  Actions saat push. Run browser penuh: **NOT RUN**.
  (Status ini diperbarui saat penutup program Blueprint v1.4 B1–B13; runner memakai bundle terbaru sebagai
  default-nya.)
- Eksekusi di bawah **Node.js asli: NOT RUN** di lingkungan pembuatan ini
  (tidak tersedia Node). Perintah di atas disediakan persis untuk diverifikasi
  pihak ketiga; runner hanya memakai API standar Node ≥ 20 (`fetch`, `import()`
  data-URL, `node:fs/promises` khusus bila sumber berupa path lokal).

## Nilai emas (golden) — ringkasan

| Field | Nilai |
|---|---|
| engineVersion | m2.17.0 |
| tests | 747/747 lulus (397 fondasi M0–M2.3.1 + 350 suites Blueprint v1.4 B1–B13) |
| seed skenario | 12345, worldId living-village-01 |
| langkah | advanceMinutes 60 → advanceHours 5 → advanceDays 3 → advanceMinutes 90 → advanceDays 27 |
| finalTick | 43650 (Tahun 1, Bulan 1, Hari 31, 07:30) |
| finalHash (standar) | 32c31f71fe07a438 — tidak berubah sejak M0.1.0 (M1.0 tidak mengubah bentuk WorldState) |
| finalHash (integrasi A/B) | 35ed6058a4c17d20 (keduanya), snapshot di tick 360 |

Hash = cyrb53 di atas JSON kanonik (kunci terurut) dari WorldState akhir,
implementasinya ada di dalam bundle (`shared/utilities/hash.js`) — penguji
tidak perlu mengimplementasikan ulang, cukup menjalankan bundle/fungsi resminya.

## Batasan jujur

- AI yang hanya mengambil HTML mentah (tanpa menjalankan JavaScript) **tidak**
  akan melihat hasil: halaman dirender client-side. Untuk AI seperti itu,
  pakai Jalur Publik di atas (laporan/bundle/txt) atau Jalur C (tempelan JSON).
- Parameter query pada URL top-level Perchance **tidak diteruskan** ke iframe
  (terbukti saat pengujian), dan web reader hanya menangkap kerangka top-level.
  Karena itu jalur resmi untuk pembaca web/AI teks adalah Jalur Publik di atas;
  jalur browser (`?m0test=1` saat load iframe langsung, `#m0test=1` lewat
  hashchange) hanya untuk AI yang membuka iframe generator itu sendiri.
- Bila `engineVersion` berubah, `ai/m0-golden.json` dan bundle wajib
  dibangkitkan ulang bersamaan — hash lama tidak berlaku untuk versi baru.
- **Replay yang jujur:** jalur integrasi A/B adalah *restore-and-continue*
  (snapshot + rngState), bukan true event replay. True replay tersedia lewat
  `replayEvents(snapshot, events)` dengan registry reducer — secara default
  (`DEFAULT_REPLAY_REDUCERS`, 128 event type) mendukung `TIME_ADVANCED`,
  `LOCATIONS_CREATED`, `NPC_POPULATION_CREATED` (sejak M2.1) dan seluruh event
  B1–B13; tipe tak terdaftar dilaporkan `REPLAY_UNSUPPORTED`
  (nilai mutasi arbitrer/RNG tidak persisten sehingga tidak bisa direka ulang).
- **Persistensi yang jujur:** adapter memori tidak durable; kv/IndexedDB durable
  hanya dalam profil browser ini (tunduk eviction). Durable server persistence
  TIDAK diklaim untuk engine ini.
- **Karakter M1.0:** Character Schema (`metadata.schemaVersion: 1`) adalah fondasi
  data saja — belum ada autonomy/needs/emosi dinamis/dialog. Repository adapter
  karakter memakai database adapter existing (memori/kv lokal, bukan server).
  Snapshot M0 kompatibel hanya bila `characters: []`; entri karakter legacy datar
  ditolak eksplisit. `CHARACTER_CREATED` belum punya reducer replay (unsupported).

## Regenerasi bundle (setelah kode engine berubah)

Bundle dibuat dengan esbuild-wasm dari entry
`export { runM0Tests, runDeterministicScenario, runIntegratedScenario } from "./src/living-world/tests/run-tests.js"` ditambah
`export { replayEvents, ... } from "./src/living-world/core/event-replay.js"` dan export modul `character/`,
lalu header instruksi ditambahkan di atasnya dan disimpan ke
`src/ai/m0-test-bundle.js`. Setelah regenerasi: jalankan tes + skenario di
browser, lalu perbarui `ai/m0-golden.json` dengan nilai baru dalam satu
perubahan yang sama.
