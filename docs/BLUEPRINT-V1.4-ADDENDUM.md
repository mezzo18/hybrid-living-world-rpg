# ADDENDUM v1.4 — BLUEPRINT OPERASIONAL LENGKAP DAN HANDOFF IMPLEMENTASI

**Tanggal:** 25 Desember 2026  
**Status:** `READY FOR SANE IMPLEMENTATION` untuk seluruh target engine yang didefinisikan dalam paket ini, dengan urutan batch §58 dan batas scope §38/§89. Status ini adalah kesiapan rancangan, bukan klaim bahwa sistem telah diimplementasikan atau diuji.  
**Basis audit:** commit baseline `22973c1000fcd67bde1b86bf026f0211212417ff`; source dan dokumen yang disebut dalam §62 serta pemeriksaan tambahan yang dirinci di §73.  
**Pemilik keputusan:** `mezzo18` · **Arsitek/auditor:** `Pegi` · **Implementer:** `Sane`.

> Addendum v1.4 adalah kontrak operasional yang mengikat bila ada bagian v1.3 yang masih berupa outline, ambigu, atau bertentangan. Ia tidak menghapus keputusan OD-01..09. Jika ada konflik antara source baseline dan target, source baseline dipertahankan sebagai kompatibilitas sampai batch migrasi yang disebut di sini selesai dan lulus tes.

## 73. Audit boundary, fakta tambahan, dan keputusan desain final

### 73.1 Source of truth dan batas klaim

1. Source baseline adalah commit `22973c1000fcd67bde1b86bf026f0211212417ff`, bukan branch yang berubah sesudah audit. Tree baseline memiliki 88 file terlacak. File penting yang benar-benar ada mencakup `living-world/core/{world-clock,event-bus,transaction-manager,state-validator,event-replay,world-manager,seeded-rng}.js`, `living-world/character/*`, `living-world/persistence/*`, `living-world/tests/*`, `living-world/index.js`, `perchance/index.html`, `SPEC.md`, `README.md`, `docs/IMPLEMENTATION-ROADMAP-UNIVERSAL-ENGINE.md`, `docs/architecture/UNIVERSAL-MODULAR-LIVING-WORLD-ENGINE.md`, `docs/specs/M2.3.1-MEMORY-RETRIEVAL-FOUNDATION.md`, serta workflow `.github/workflows/engine-tests.yml`.
2. Source baseline menggunakan ESM JavaScript, JSDoc-style contracts, manual validation, Node 22 di GitHub Actions, dan browser/Perchance runtime. Jangan mengganti stack menjadi TypeScript, server Node, PostgreSQL, atau layanan eksternal sebagai bagian handoff ini.
3. `WorldManager.getState()` mengembalikan clone; `hash()` menghitung hash state; mutasi resmi melewati `dispatch/dispatchNew` dan `TransactionManager`. `TransactionManager.execute(state,event,mutator)` membuat clone draft, menjalankan mutator, menambahkan eventLog/revision, memvalidasi seluruh WorldState, lalu mengembalikan draft baru. Ia belum mempunyai transaction context actor/write-set pada baseline.
4. `WorldManager` baseline memiliki `ENGINE_VERSION='m2.3.0'`; `run-tests.js` memiliki `TEST_SUITE_VERSION='M2.3.0'` dan 23 suite. M2.3.1 retrieval sudah memiliki dokumen spesifikasi tersendiri di baseline, tetapi implementasi retrieval belum ada di public export atau suite runner pada baseline.
5. `character-simulation.js` menyimpan `lifeStates`; initial needs adalah hunger 20, thirst 20, fatigue 15; inventory dasar foodUnits 40/waterUnits 45; health 100; lokasi rumah/kerja; job `general-worker`; action EAT/DRINK/SLEEP/WORK/REST. Legacy drift per jam: hunger +2, thirst +3, fatigue +4; action effects EAT -60 hunger, DRINK -70 thirst, SLEEP -18 fatigue, REST -8 fatigue. Angka ini hanya legacy simulation profile, bukan konstanta fisiologi universal.
6. `advanceLifeSimulation(hours)` menghitung semua jam dan semua NPC pada draft, lalu satu event `TIME_ADVANCED` commit untuk seluruh durasi. `tickCharacterScheduler()` memproses satu tick saat ini melalui `NPC_SCHEDULE_TICK`. `WorldManager.advanceMinutes/Hours/Days()` sendiri memajukan clock tanpa menjalankan semua domain. Ketiga fakta ini wajib ditangani oleh compatibility migration; tidak boleh ada dua jalur gameplay yang dapat menghasilkan waktu dan state biologis tidak sinkron.
7. `EventBus` memublikasikan notifikasi setelah commit; kegagalan subscriber tidak membatalkan commit. Karena itu subscriber tidak boleh menjadi jalur mutasi domain sinkron.
8. `event-replay.js` melakukan reducer replay atas hasil event tersimpan dan tidak memanggil ulang AI/handler arbitrer. Setiap event baru wajib memilih replay policy eksplisit.
9. `WorldRepository` menyimpan snapshot dan event index pada key berbeda. Event log di dalam snapshot tetap authoritative; cross-key write tidak atomic. KV/IndexedDB hanya durable di profil browser dan tunduk pada eviction. Tidak ada server persistence.
10. Workflow CI pada baseline menjalankan source tests dua kali, published bundle tests dua kali, build bundle esbuild, serta syntax-check script preview dengan Node 22. Ini tidak membuktikan runtime Perchance live telah dijalankan oleh auditor.

### 73.2 Definisi sistem dan aturan kontrak

- **Domain owner** adalah satu-satunya sistem yang dapat mengubah domain tersebut. Sistem lain membaca melalui immutable read API atau mengajukan command kepada owner.
- **Orchestrator** hanya mengatur urutan eksekusi dan commit. Ia tidak boleh mengambil alih aturan domain.
- **Evaluator** adalah fungsi murni: `evaluate(readView, input, context) -> EvaluationResult`. Ia tidak memodifikasi manager, persistence, event bus, atau RNG global.
- **Command handler** memvalidasi intent dan menghasilkan satu atau lebih domain patches dalam transaction context. Ia bukan event subscriber.
- **Reducer** menerapkan committed event payload untuk replay. Reducer tidak menjalankan AI, random choice, wall clock, atau akses provider.
- **Read model** adalah proyeksi untuk UI/AI. Ia tidak boleh menjadi sumber otoritatif dan tidak boleh ditulis balik.
- Setiap kontrak publik memiliki `contractVersion`; setiap algoritma/policy yang memengaruhi hasil deterministik memiliki `policyId` dan `policyVersion`. Perubahan internal yang mempertahankan kontrak tidak memerlukan versi kontrak baru. Perubahan bentuk payload, semantik event, urutan tie-break, unit, atau invariants wajib menaikkan versi yang relevan dan menyertakan migrasi/compatibility policy.

## 74. Contract Registry dan Transaction Write Barrier — spesifikasi final

### 74.1 Manifest schema

```ts
interface SystemManifest {
  systemId: string;                 // ID dari SYSTEM_IDS
  contractVersion: number;          // integer >= 1
  implementationVersion: string;    // semver/string build id
  owns: string[];                   // domain IDs unik
  reads: string[];                  // domain IDs eksplisit
  dependsOn: string[];              // system IDs unik
  publishes: string[];              // event type yang boleh dibuat
  consumes: string[];               // command/event input yang diterima
  replayModes: Record<string,"state-reducer"|"input-reexecution"|"unsupported">;
  deterministic: true;
  policyVersions: Record<string,string>;
}
```

Registry wajib menambahkan ID sistem baru yang dipakai blueprint ini (`perception-engine`, `spatial-engine`, `conflict-engine`, dan `quest-engine`) melalui versi kontrak registry baru; ID historis tetap didukung selama compatibility window. Semua array dinormalisasi menjadi urutan code-point ascending saat hashing, kecuali `executionOrder` yang dihasilkan topological sort. Manifest ditolak jika ada field asing, ID kosong, duplikat, dependency tidak dikenal, domain owner ganda, event publish tidak terdaftar, replay mode tidak didefinisikan untuk event yang dipublikasikan, atau `deterministic !== true` untuk domain authoritative.

### 74.2 Registry API dan error

```js
createSystemRegistry({ manifests, domainOwners })
registry.register(manifest) -> {ok:true, systemId, manifestHash}
registry.resolveExecutionOrder(systemIds?) -> string[]
registry.assertCanRead(systemId, domainId) -> void
registry.assertCanWrite(systemId, domainId, txContext) -> void
registry.validateDependencyGraph() -> {valid:boolean, order:string[], cycle?:string[]}
registry.getManifest(systemId) -> clone|null
registry.getManifestHash() -> string
```

Error codes: `SYSTEM_UNKNOWN`, `SYSTEM_DUPLICATE`, `SYSTEM_MANIFEST_INVALID`, `SYSTEM_DEPENDENCY_UNKNOWN`, `SYSTEM_DEPENDENCY_CYCLE`, `DOMAIN_OWNER_UNKNOWN`, `OWNERSHIP_COLLISION`, `SYSTEM_READ_NOT_DECLARED`, `SYSTEM_WRITE_NOT_OWNED`, `WRITE_SET_MISMATCH`, `EVENT_PUBLISH_NOT_DECLARED`, `EVENT_REPLAY_POLICY_MISSING`, `CONTRACT_VERSION_UNSUPPORTED`.

Topological sort: Kahn algorithm; ready queue selalu diurutkan code-point ascending `systemId`; bila jumlah output kurang dari jumlah node, kembalikan cycle path deterministic yang didapat DFS dengan neighbor lexical ascending. Tidak ada urutan berdasarkan urutan registrasi.

### 74.3 TransactionContext dan write-set

```ts
interface TransactionContext {
  transactionId: string;
  actorSystemId: string;
  commandId: string;
  correlationId: string;
  idempotencyKey: string;
  declaredWriteSet: string[];        // domain IDs unik
  expectedRevision: number;
  rulesetHash: string;
  policyVersions: Record<string,string>;
  causeEventIds: string[];
}
interface TransactionPlan {
  context: TransactionContext;
  eventDrafts: WorldEvent[];
  patches: Array<{domainId:string; apply:(draft, event)=>void}>;
  rngBefore?: object;
  rngAfter?: object;
}
```

API target: `WorldManager.dispatchCommand(command, context, handler)` dan `TransactionManager.executePlan(state, plan, registry)`. Existing `dispatch/dispatchNew` tetap compatibility API dengan actor `legacy-adapter`, tetapi hanya boleh dipakai oleh legacy adapters/tests dan tidak boleh menjadi jalur baru setelah B1.

Validasi harus terjadi **sebelum mutator berjalan**: actor terdaftar; command ID/idempotency key valid; `expectedRevision === state.revision`; semua declared domain dimiliki actor atau delegated coordinator; setiap patch domain tercantum pada declaredWriteSet; setiap domain write-set tercakup dalam `manifest.owns`; setiap event type tercakup `manifest.publishes`; setiap read tercakup `manifest.reads`; event target IDs/payload sesuai schema; event IDs unik; command key belum dipakai untuk command berbeda. Kegagalan menghasilkan state/hash/revision/eventLog/RNG identik dengan sebelum transaksi.

Patch API bukan fungsi arbitrary dari modul pemanggil. Registry menerima handler terdaftar saat bootstrap; handler menerima frozen/defensive read view dan draft internal yang hanya dapat diubah melalui `context.write(domainId, mutator)`. `context.write` memeriksa ownership dan write-set pada setiap pemanggilan. Sane tidak boleh mengklaim sandbox keamanan terhadap kode JavaScript hostile; tujuan mekanisme ini adalah enforcement arsitektural dan deteksi bug, bukan isolasi proses dari kode berbahaya.

### 74.4 Ownership map target

| Domain ID | Owner tunggal |
|---|---|
| `world.time`, `world.locations`, `world.mapMeta`, `world.sessionMeta` | `world-core` |
| `character.identity`, `character.biology`, `character.lifecycle`, `character.needs`, `character.activity` | `character-engine` |
| `psychology.personality`, `psychology.emotion`, `psychology.motivation`, `psychology.conflict` | `psychology-engine` |
| `knowledge.observations`, `knowledge.beliefs`, `knowledge.factsKnown` | `perception-engine` |
| `memory.longTerm`, `memory.working` | `memory-engine` |
| `cognition.goals`, `cognition.plans`, `cognition.decisions` | `cognition-engine` |
| `spatial.maps`, `spatial.occupancy`, `spatial.routes` | `spatial-engine` |
| `action.instances`, `action.reservations`, `action.outcomes` | `action-system` |
| `society.relationships`, `society.groups`, `society.norms`, `society.politics` | `society-engine` |
| `economy.accounts`, `economy.ledger`, `economy.inventory`, `economy.jobs`, `economy.production`, `economy.trade` | `economy-engine` |
| `ecology.weather`, `ecology.resources`, `ecology.habitats` | `ecology-engine` |
| `conflict.cases`, `conflict.wars`, `conflict.casualties` | `conflict-engine` |
| `quest.definitions`, `quest.instances`, `narrative.worldFlags` | `quest-engine` |
| `player.profile`, `player.inputState` | `player-engine` |
| `persistence.metadata` | `persistence` |

`world-core` owns clock and location registry, but not spatial map occupancy. `character-engine` owns current location reference on character only if represented as a character field; occupancy is derived/owned by spatial. To avoid dual authority, target `character.positionRef` is read-only projection; authoritative position lives in `spatial.occupancy`. Migration must remove duplicate writable position fields only through a versioned migration after adapters are switched.

### 74.5 Registry tests and acceptance

Fixture registry has systems `world-core`, `character-engine`, `psychology-engine`; valid DAG yields deterministic order. Two owners for `character.needs` => `OWNERSHIP_COLLISION`. Cycle A→B→A => exact deterministic cycle. Psychology attempts write `economy.inventory` => fail before handler body counter increments. Handler attempts undeclared `character.needs` write => `WRITE_SET_MISMATCH`. Missing replay mode for published event => bootstrap failure. Re-register same manifest canonical-equal may return existing only if API explicitly called `registerIfSame`; default `register` duplicate always fails. Legacy adapter test proves old API still passes while new command path enforces ownership.

## 75. SessionDriver, WorldRuntime, GlobalScheduler — kontrak final

### 75.1 SessionDriver API

```js
createSessionDriver({ runtime, hostClock, worldMinutesPerRealMsNumerator,
  worldMinutesPerRealMsDenominator, maxFrameDeltaMs, initialState })
driver.start()
driver.pause()
driver.resume()
driver.stop()
driver.onFrame()
driver.advancePlayerActivity({ minutes, activityId, idempotencyKey })
driver.getStatus() -> clone
```

`hostClock` hanya dependency adapter dan wajib menyediakan `nowMs()` monotonic; domain logic tidak boleh memanggil `Date.now()`/`performance.now()`. Default acceleration disimpan sebagai rational numerator/denominator; kandidat 12× berarti 1 real minute = 12 world minutes, atau 5 real seconds = 1 world minute. Nilai 12× tidak di-hardcode; config initial dapat diubah. Remainder integer disimpan di SessionDriver dan snapshot session metadata, bukan di domain system. Untuk setiap frame: `elapsed = clamp(now-lastNow,0,maxFrameDeltaMs)`; `numerator = elapsed * worldMinutesNumerator + remainder`; `deltaMinutes = floor(numerator / realMsDenominator)`; `remainder = numerator % denominator`. Hindari float. Jika tab suspend menghasilkan elapsed lebih dari maxFrameDeltaMs, jangan catch up seluruh waktu; discard excess dan record diagnostic `SESSION_FRAME_CLAMPED` di session diagnostics non-authoritative. Pause/stop clear frame baseline supaya resume tidak menghitung paused duration.

Lifecycle states: `STOPPED -> ACTIVE` via start; `ACTIVE -> PAUSED` via pause; `PAUSED -> ACTIVE` via resume; `ACTIVE|PAUSED -> STOPPED` via stop. `start` saat ACTIVE, `pause` saat PAUSED/STOPPED, `resume` saat ACTIVE/STOPPED, atau `onFrame` saat bukan ACTIVE menghasilkan `{ok:false,error:{code:"SESSION_INVALID_TRANSITION"}}`; tidak ada throw kecuali argumen salah tipe. `stop` idempotent. Browser page close/offline: tidak ada frame, tidak ada timer domain, tidak ada catch-up. Saat kembali, session harus eksplisit start/resume; waktu offline tidak dihitung.

`advancePlayerActivity` meminta `WorldRuntime.advanceWorld` untuk seluruh dunia. Sleep 8 jam adalah `minutes:480`, bukan mutasi langsung player. Jika request gagal sebagian, aktivitas pemain hanya boleh menampilkan durasi yang committed; efek pemain yang butuh transaksi bersama harus berada di segment yang sama atau memakai compensating command yang terdefinisi.

### 75.2 WorldRuntime API dan serialization

```js
createWorldRuntime({ manager, registry, scheduler, commandQueue, persistence? })
runtime.advanceWorld({minutes,cause,correlationId,idempotencyKey}) -> AdvanceResult
runtime.submitCommand(command, context) -> CommandResult
runtime.pause() / runtime.resume() / runtime.stop()
runtime.getNextDueTick() -> number|null
runtime.getDiagnostics() -> clone
```

`cause` adalah `HOST_ELAPSED | PLAYER_ACTIVITY | ADMIN_ADVANCE`. `minutes` positive safe integer; no fractional world minute. Semua command dan advance untuk satu world diserialisasi melalui satu FIFO queue. Queue order ditentukan saat command diterima; tiap command mempunyai monotonic `queueSeq` yang berasal dari state/session metadata deterministic, bukan wall clock. Tidak ada concurrent segment mutation. `idempotencyKey` unique per world; duplicate same key + same canonical request returns stored prior result; same key + different request => `IDEMPOTENCY_KEY_CONFLICT`. Idempotency registry dibatasi 10,000 retained operations atau policy config; eviction hanya untuk completed keys older than retained horizon and cannot affect event idempotency; persisted key history minimum covers latest committed snapshot segment.

### 75.3 ScheduledTask schema

```ts
interface ScheduledTask {
  taskId: string;                 // deterministic ID
  taskKey: string;                // unique active semantic key
  taskType: string;               // registered handler type
  ownerSystemId: string;
  ownerEntityId?: string;
  dueTick: number;                // >= currentTick
  createdTick: number;
  sequence: number;               // monotonic within scheduler state
  priority: number;               // integer, higher runs first
  payload: object;                // closed JSON schema per taskType
  status: "pending"|"claimed"|"cancelled";
  retryCount: number;
  maxRetries: number;             // default 0; task policy overrides
  policyVersion: string;
}
```

Task uniqueness: one active task per `taskKey`; scheduling same key replaces only if handler explicitly passes `replace:true` and expected existing taskId. Otherwise `SCHEDULED_TASK_DUPLICATE`. Task ID is generated from `(worldId, taskKey, dueTick, sequence, taskType)` via stable deterministic ID helper; never random. Ordering: `dueTick ASC`, `priority DESC`, `ownerSystemId ASC`, `ownerEntityId ASC` (missing sorts before present), `taskType ASC`, `taskKey ASC`, `sequence ASC`, `taskId ASC`. For tasks belonging to same boundary, compute all proposals from same committed pre-boundary read view. Resolve conflicts using system-specific resolver with deterministic tie-break; then commit resulting batch once.

### 75.4 Boundary calculation and segment transaction

For `fromTick < targetTick`, candidate next boundary is minimum of: targetTick; earliest pending task dueTick strictly greater than fromTick; next cadence boundary of every registered system; exact threshold crossing tick from deterministic predictor; activity completion tick; reservation expiry; calendar boundary if a system declares a calendar-triggered rule. A due task at `fromTick` is handled by recovery pass before advancing. Tasks due at `T` execute in the segment ending at `T`, timestamped `T`, before WorldTime is committed to `T`. This is the single boundary convention.

At each segment:
1. Freeze read view at committed `fromTick`.
2. Query all due tasks and cadence systems for boundary `T`.
3. Evaluate all system proposals from the same read view in registry execution order; no proposal sees another proposal's draft.
4. Validate task ownership, taskKey uniqueness, preconditions, reservations, write sets, event schemas, and all proposal references.
5. Resolve shared-resource conflicts through owner coordinator. For inventory/resource contention, sort proposals by action priority descending, action request tick ascending, actor ID ascending, proposal ID ascending. This ordering is policy-versioned. A losing proposal receives deterministic `RESOURCE_UNAVAILABLE`; it cannot partially mutate.
6. Merge disjoint patches. If two proposals write same field, reject unless a registered owner reducer combines them. No last-write-wins implicit merge.
7. Advance `currentTime` to T, apply queue operations, task completion/cancel/retry state, and append exact events in stable order inside one TransactionManager plan.
8. Commit one segment transaction. Revision increments once per committed segment, not per event. `eventSeq` increments per event in canonical event order.
9. Persist segment checkpoint if configured; persistence failure does not retroactively undo in-memory commit, but runtime reports `PERSISTENCE_CHECKPOINT_FAILED` and pauses auto-advance until safe retry. The persistence adapter must document whether checkpoint write is atomic.
10. Continue to next boundary until target reached or first failure.

`AdvanceResult` returns `ok`, `worldId`, `requestedFromTick`, `requestedTargetTick`, `committedThroughTick`, `segmentsCommitted`, `eventsCommitted`, `interrupted`, `segmentCommits[]`, and `error`. A later segment failure preserves earlier committed segments per OD-01. Retry starts at `committedThroughTick` with a new operation key or the same key if request identity is identical and runtime has stored resumable cursor. Failed segment must have no state/event/revision/RNG mutation. Retry count increments only when a retry is successfully scheduled/recorded by a committed failure-policy event; otherwise repeated caller retries cannot silently exhaust task retry count.

### 75.5 Task failures, pause, stop, and overdue recovery

Domain handler errors are classified:
- `VALIDATION_*`, `OWNERSHIP_*`, `CONTRACT_*`: permanent; fail segment, do not retry automatically.
- `RESOURCE_UNAVAILABLE`, `PRECONDITION_FAILED`: normal action outcome, commit as rejected outcome if policy says action attempt is observable; do not fail world segment.
- `TRANSIENT_PROVIDER_*`: external provider only; never blocks authoritative simulation; use AI fallback path, not scheduler domain handler.
- `INTERNAL_*`: fail segment and pause runtime; preserve prior segments.

Task retry is opt-in per task type. `retryCount < maxRetries` schedules retry at `dueTick + backoffTicks`, where backoff is deterministic integer policy. If exhausted, task becomes terminal failed record/event and owner system receives failure command. Never leave `claimed` task persisted across commit: claim is transaction-local; commit either completes/cancels/reschedules or leaves pending. Duplicate execution is prevented by unique taskKey plus committed event/task outcome check.

Pause stops SessionDriver frame advancement and blocks host-elapsed requests; explicit player activity cannot advance while paused unless `ADMIN_ADVANCE` is separately authorized. Stop rejects new gameplay commands but allows current segment to finish; then safe-point stop. Offline means no catch-up. Overdue task (`dueTick < currentTick`) is processed in recovery pass at currentTick in deterministic task order; its payload retains original `dueTick`, event timestamp is recovery tick, and `lateByTicks` is explicit. Recovery pass itself is atomic. If it fails, no new advance starts.

### 75.6 Scheduler test vectors

- From tick 0 target 180, task at 60 and 120, cadence 60 => segments `[0,60]`, `[60,120]`, `[120,180]`; tasks at 60/120 execute before respective segment commits.
- Task due at 0 executes in recovery pass; no zero-length segment.
- Same tick task order is exact comparator order regardless of insertion order.
- Duplicate taskKey rejected; replacement requires matching expected taskId.
- Two NPCs request one unit: deterministic winner by priority/requestTick/actorId/proposalId; loser unchanged except outcome record.
- Segment 1 commit and segment 2 failure: world remains at segment1 boundary; revision +1 only; segment2 event IDs absent; retry reaches same final state/hash as clean run if failure was transient and no external input changed.
- 60+60 advance equals 120 advance for all domains that declare chunk invariance; a domain with non-associative cadence must declare boundary and still produce same canonical result.
- pause for arbitrary real duration yields zero world ticks; stop/offline/resume yields zero offline catch-up.
- sleep 480 world minutes processes NPC, economy, ecology and all due systems; not player-only.
- event replay reproduces each committed segment state hash exactly.

## 76. Memory Retrieval M2.3.1 — implementation directive

The exact approved contract in `docs/specs/M2.3.1-MEMORY-RETRIEVAL-FOUNDATION.md` is incorporated by reference and is binding. The sentence requesting owner approval in §11 of that historical spec is superseded: mezzo18 approved M2.3.1 on 25 December 2026. Sane must not ask approval again or alter its scope.

Implementation-specific details:
- Read `state.memories` as append-order array; derive known character IDs from `state.characters[*].identity.id`, location IDs from `state.locations[*].id`.
- Use `validateMemoryRecord` assumptions from `character/memory.js`; do not rewrite the validator.
- `retrieveMemories(manager, query)` first validates manager and closed query shape, then checks owner registration. Unknown owner returns `null`, malformed owner type throws `TypeError`.
- For each candidate, enforce owner equality before all other filters. Missing optional `locationId` never matches `locationIds`. `relatedCharacterIds` matches OR intersection; empty candidate relation list is valid but does not match a supplied filter.
- Compare strings using `<` and `>` code-point lexical ordering, not localeCompare. Numeric comparisons must avoid subtraction if values may be non-finite; records are already validated, but comparator must return -1/0/1.
- `memories` output must be canonical/deep clone. Query arrays must be copied or read-only and never modified.
- Test harness registration: add suite to `run-tests.js`; export only `retrieveMemories` from `index.js`; update engine version/test suite version to M2.3.1 only after source tests and bundle tests pass. Do not change snapshot schema, `memory.js`, `memory-simulation.js`, reducers, or world manager read APIs.
- Exact compatibility gates: all 368 pre-existing tests; golden `32c31f71fe07a438`; integration `35ed6058a4c17d20`; final tick 43650; scheduler 7,200 outcomes; source and generated bundle each run twice with identical reports; browser preview and Worker parity. If current source baseline no longer matches these numbers, Sane reports exact observed baseline and does not silently update goldens.

## 77. Character, Biology, Needs, Lifecycle — executable data contract

### 77.1 LifeStateV2 schema

```ts
interface FixedPointValue { milli: number } // 1 unit = 1000 milli-points
interface NeedStateV2 {
  valueMilli: number;             // integer 0..100000
  remainderNumerator: number;     // signed integer; abs(value) < rateDenominator
  lastUpdatedTick: number;
  thresholdFlags: Record<string,boolean>;
}
interface LifeStateV2 {
  schemaVersion: 2;
  characterId: string;
  status: "active"|"incapacitated"|"deceased"|"missing";
  needs: Record<string,NeedStateV2>;
  healthMilli: number;            // 0..100000
  inventoryRef: string|null;      // economy owner ID; legacy inventory adapter during migration
  activity: {activityId:string; startedTick:number; lastProgressTick:number; completionTick:number|null; actionInstanceId:string|null};
  homeLocationId: string|null;
  positionRef: string|null;       // read-only projection; spatial owner is authoritative after B8
  jobRef: string|null;            // economy job ID
  lastUpdatedTick: number;
  ageTicks: number;               // authoritative age counter only during compatibility migration; canonical age eventually birthTick + elapsed world ticks
}
```

All numeric fields are safe integers. `valueMilli` 0..100000. `remainderNumerator` adalah signed integer dengan `abs(remainderNumerator) < rateDenominator`; ini diperlukan agar drift negatif dan positif sama-sama bebas bias. `healthMilli` 0..100000. `lastUpdatedTick <= world.currentTime.tick`. `completionTick` if present is >= startedTick. `deceased` is terminal; `incapacitated` cannot execute ordinary voluntary actions; `missing` may be recovered by explicit world command only. No NaN/Infinity/coercion.

### 77.2 NeedDefinition and rate arithmetic

```ts
interface NeedDefinition {
  id:string; unit:"milli-point"; minMilli:0; maxMilli:100000;
  urgencyDirection:"higher"|"lower";
  driftNumeratorPerMinute:number; driftDenominator:number;
  recoveryActionIds:string[];
  thresholdRules:Array<{thresholdMilli:number; direction:"rising"|"falling"; effectId:string; cooldownTicks:number}>;
  policyVersion:string;
}
```

For each elapsed interval `deltaTicks`, compute `total = rateNumerator * deltaTicks + remainderNumerator`; `deltaMilli = truncTowardZero(total / denominator)`; `newRemainder = total - deltaMilli * denominator`; clamp value to [0,100000]. For signed rates, denominator positive and remainder representation is signed with absolute value < denominator; use `Math.trunc`, never float. Split interval at any rate-changing activity/environment boundary. Threshold crossing tick is solved using integer ceiling division; scheduler must split at earliest threshold tick if threshold effect is exact-tick. If multiple thresholds cross same tick, order by thresholdMilli ascending for rising and effectId ascending as tie-break.

Legacy profile `m1.1-compat-v1` preserves hourly semantics: hunger +2000 milli per 60 minutes; thirst +3000; fatigue +4000. Rational rates are respectively 2000/60, 3000/60, 4000/60 milli per world minute; remainder prevents drift. Legacy action recovery: EAT -60000 hunger, DRINK -70000 thirst, SLEEP -18000 fatigue, REST -8000 fatigue. Health penalty remains -1000 per completed 60-minute biology cadence when hunger >=95000 OR thirst >=95000, not once per need; the condition is evaluated after drift and before action, matching baseline. This profile is compatibility-only and can later be replaced by species/ruleset policy without claiming biological realism.

### 77.3 Migration M1.1 → V2

Pure function `migrateLifeStateV1ToV2(oldLifeState, character, worldTime, ruleset)`:
- preserve `characterId`, status, activity ID/ticks, home/work location references, job ID, lastUpdatedTick, workHours only in compatibility extension metadata;
- map each existing need integer/number 0..100 to `round(value*1000)`; no guessed default for missing unknown need: known hunger/thirst/fatigue missing values use legacy defaults 20/20/15 and emit migration diagnostic; unknown need key requires registered definition or migration fails;
- health 0..100 to `round(value*1000)`;
- initialize remainder to 0 and threshold flags from current value without retroactive effect; preserve current ageTicks from Character biological field and do not add elapsed twice;
- map inventory to an Economy legacy account/inventory record using deterministic ID `legacy-inventory:<characterId>` and preserve quantities; `LifeStateV2.inventoryRef` points to it;
- map `locationId` to spatial initial occupancy; conflict during migration fails entire world migration rather than moving NPC silently;
- validate output; never mutate old snapshot. Migration failure leaves old snapshot and active manager untouched.

### 77.4 Character APIs/events

`getLifeState(characterId)`, `evaluateNeeds(characterId, fromTick, toTick, readView)`, `applyNeedDrift(draft, characterId, fromTick, toTick, policy)`, `applyHealthEffect(command)`, `advanceAge(draft, characterId, deltaTicks)`, `migrateLifeStateV1ToV2(...)`.

Commands/events: `NEED_DRIFT_APPLIED`, `NEED_THRESHOLD_CROSSED`, `HEALTH_CHANGED`, `CHARACTER_INCAPACITATED`, `CHARACTER_DIED`, `LIFECYCLE_ADVANCED`, `LIFE_STATE_MIGRATED`. Event payload stores exact before/after values, remainders, threshold flags, rule/policy version and tick. Reducer applies exact after-state, does not recompute rates. Event IDs deterministic from segment/character/domain sequence.

Tests: value boundary 0/100000; negative signed rate; rational remainder after 1+59 equals 60 minutes; 3×20 equals 60; threshold crossing exact; same-tick multiple thresholds stable; death terminal; migration pure and source unchanged; old inventory preserved; unknown need fails; collision in occupancy fails migration; two migrations from same snapshot produce identical canonical hash.

## 78. Psychology — complete module contract

### 78.1 Scope and ownership

Psychology owns stable personality traits, current affect (emotion), motivations, and internal motivational conflicts. It does not own observed facts, belief truth, goals/plans, memory records, needs, social relationship values, or action outcomes. It reads those through declared APIs.

### 78.2 Schemas

```ts
interface PersonalityProfile { characterId:string; schemaVersion:1; traits:Record<string,number>; policyVersion:string }
interface Motivation { id:string; characterId:string; motiveType:string; strengthMilli:number; targetRef:string|null; sourceEventIds:string[]; createdTick:number; updatedTick:number; expiresTick:number|null; status:"active"|"satisfied"|"suppressed"|"expired" }
interface InternalConflict { id:string; characterId:string; motiveIds:string[]; tensionMilli:number; status:"active"|"resolved"; createdTick:number; updatedTick:number; resolutionId:string|null }
```

Existing `personality` five traits and `emotion` valence/arousal schemas remain backward compatible. New emotion dynamics extend only through a new versioned `EmotionStateV2` adapter; never rewrite existing `WorldState.emotions` historical records in place. Trait values and strength/tension are integer 0..100000. Motive types are ruleset-registered strings. Source event IDs are unique and sorted for canonical storage.

### 78.3 Motivation derivation and conflict algorithm

Motivation rules are data-driven: `{ruleId, triggerEventTypes, requiredNeedBands, requiredBeliefTags, requiredRelationshipTags, motiveType, baseStrengthMilli, durationTicks, cooldownTicks, policyVersion}`. A trigger produces candidate motives only when all required conditions are met in the immutable read view. Candidate ID is deterministic from `(characterId, ruleId, sourceEventId, createdTick)`. Duplicate active candidate with same rule/target is not inserted; strength is updated only by registered merge rule (max or capped additive), never generic accumulation.

Conflict detection groups active motives for one character where `targetRef` is equal or `conflictGroup` matches. For each pair, rule registry defines incompatibility weight 0..100000. `tension = min(100000, sum(min(strengthA,strengthB)*weight/100000))` with integer floor. Pair order is motive ID ascending. No conflict is created for motives without registered incompatibility. Resolution occurs only from explicit decision/action result or expiration; psychology does not pick an action.

Emotion stimulus keeps current M2.2.2 valence/arousal contract. Stimulus evaluation consumes structured `StimulusContext` with event type, perceived appraisal tags, actor/target relation read, need bands, goal alignment and source confidence. Rule order lexical `ruleId`; deltas are integer; clamp 0..100. Decay uses integer per-hour policy and remainder. Repeated same event ID is idempotently ignored. Emotion baseline/decay must not consume RNG unless a future policy explicitly declares an injected stream and version.

### 78.4 API, events, replay

`evaluateMotivationTriggers(readView,event)`, `applyMotivationCandidates(draft,candidates)`, `evaluateInternalConflicts(characterId,readView)`, `evaluateEmotionStimulus(readView,stimulus,policy)`, `advanceEmotionDecay(draft,fromTick,toTick,policy)`, `getPsychologySnapshot(characterId,readView)`.

Events: `MOTIVATION_CREATED`, `MOTIVATION_UPDATED`, `MOTIVATION_EXPIRED`, `INTERNAL_CONFLICT_CREATED`, `INTERNAL_CONFLICT_RESOLVED`, existing `EMOTION_STIMULUS_APPLIED`, `EMOTION_DECAY_APPLIED`. Each reducer stores exact resulting entries/removals; no recalculation. Tests cover same stimulus idempotency, conflict pair order, motive merge, expiry exact tick, emotion clamp/decay split invariance, no cross-owner mutation, no automatic cognition decision.

## 79. Perception, Knowledge, Belief, and Provenance — complete contract

### 79.1 Distinguish world truth from agent knowledge

WorldState facts remain owned by their domain (e.g. economy job status, spatial location, society relation). Perception creates an `ObservationRecord` that describes what one agent could sense at a tick. Knowledge stores what an agent currently treats as known/inferred/reported. A `BeliefRecord` is an agent's confidence-bearing proposition and may be wrong. No NPC can read authoritative domain state directly unless an explicit information-access API grants it.

### 79.2 Schemas

```ts
interface ObservationRecord {
 id:string; observerId:string; observedEntityId:string|null; predicate:string;
 value:JSONValue; modality:"visual"|"auditory"|"social"|"document"|"system-notice";
 locationId:string|null; observedTick:number; sourceEventId:string|null;
 reliabilityMilli:number; visibilityPolicyVersion:string;
}
interface BeliefRecord {
 id:string; ownerId:string; subjectRef:string|null; predicate:string; value:JSONValue;
 confidenceMilli:number; status:"active"|"disputed"|"retracted";
 provenanceIds:string[]; createdTick:number; updatedTick:number;
 lastEvidenceTick:number; policyVersion:string;
}
interface KnowledgeFact {
 id:string; ownerId:string; propositionKey:string; beliefId:string;
 accessLevel:"private"|"shareable"|"public"; acquiredTick:number;
}
interface EvidenceLink { id:string; beliefId:string; observationId:string; stance:"supports"|"contradicts"; weightMilli:number; sourceTrustMilli:number }
```

All IDs deterministic; confidence/reliability/weights integer 0..100000. Proposition identity is canonical tuple `(subjectRef,predicate,stableStringify(value))`; no locale-sensitive comparison. Values must be JSON-safe and schema registered per predicate.

### 79.3 Visibility and observation

Each sensor policy returns `VISIBLE`, `NOT_VISIBLE`, or `UNKNOWN` for a candidate fact. Top-down MVP uses spatial distance in integer tile steps and occlusion flag; visual range is a configurable integer tile radius. A character can observe an entity only if both are in same map/region, within radius, line-of-sight algorithm returns clear, and entity's disclosure policy allows observation. MVP line-of-sight uses deterministic integer Bresenham; tie behavior fixed by x-major then y-major step. Sound/social/document modalities require explicit registered source; they are not inferred from proximity. No omniscient memory creation.

### 79.4 Belief update

Observation becomes evidence only after `ingestObservation` validates observer and predicate schema. Evidence weight = floor(reliabilityMilli * sourceTrustMilli / 100000). For each belief proposition, maintain supporting and contradicting evidence totals, capped at 1000000 to avoid overflow. `confidenceMilli = floor(100000 * support / max(1,support+contradiction))`. If contradiction total exceeds support, status `disputed`; if support=0 and contradiction>0, confidence 0 and status disputed. A belief is `active` when support >= contradiction and at least one support. No silent deletion; retraction is explicit with source provenance. This is a transparent evidence aggregation heuristic, not a claim of Bayesian truth. Evidence IDs unique; duplicate observation/evidence ingestion idempotent.

### 79.5 API/events/tests

`canObserve(observerId,targetId,tick,readView)`, `createObservation(input,context)`, `ingestObservation(observation)`, `updateBeliefFromEvidence(beliefId,evidence)`, `getKnownFacts(ownerId,filter)`, `getBelief(ownerId,beliefId)`. Events: `OBSERVATION_RECORDED`, `BELIEF_CREATED`, `BELIEF_EVIDENCE_ADDED`, `BELIEF_DISPUTED`, `BELIEF_RETRACTED`, `KNOWLEDGE_ACQUIRED`. Replay payload stores exact belief after-state and evidence link. Tests: out-of-range invisible, occluded invisible, disclosed entity visible, private fact blocked, false report remains belief not world fact, contradictory evidence moves status disputed, duplicate evidence no double count, observer A cannot read B private beliefs, deterministic Bresenham tie, replay exact.

## 80. Memory Lifecycle — formation, working memory, consolidation, retention

### 80.1 Scope and dependency

Memory Engine owns `MemoryRecord` and Working Memory. It consumes explicit observations, belief updates, action outcomes and salient events only through registered `MemoryCapturePolicy`; it does not determine perception, world truth, or cognition goals. M2.3.0 append-only `MemoryRecord` and M2.3.1 retrieval remain unchanged. New lifecycle fields live in separate `MemoryLifecycleMetadata` keyed by memory ID so historical MemoryRecord stays immutable.

### 80.2 Metadata schema

```ts
interface MemoryLifecycleMetadata {
 memoryId:string; status:"active"|"consolidated"|"archived"|"forgotten";
 createdTick:number; lastReinforcedTick:number; reinforcementCount:number;
 retentionClass:"episodic"|"semantic"|"procedural";
 consolidationGroupId:string|null; archivedTick:number|null;
 policyVersion:string;
}
interface MemoryCaptureRule {
 ruleId:string; sourceEventTypes:string[]; requiredObservationModalities:string[];
 minImportanceMilli:number; minConfidenceMilli:number; maxPerTick:number;
 retentionClass:string; policyVersion:string;
}
interface ConsolidationGroup { id:string; ownerId:string; memberMemoryIds:string[]; summaryMemoryId:string|null; createdTick:number; status:"open"|"committed"|"cancelled" }
```

### 80.3 Formation and consolidation

Capture requires an explicit `ObservationRecord` or event outcome that has been made available to the owner. Policy must pass source type, salience, confidence, owner access and per-tick cap. Memory content is a concise structured description supplied by deterministic template renderer, not an LLM. `sourceType` is direct for self-observed event, reported for another character's communication, inferred only when a registered inference rule supplies evidence IDs. Confidence is bounded by weakest evidence; importance comes from policy and emotion/goal salience but cannot be invented by model output.

Working Memory max 8 IDs remains per M2.3.0; ordering is explicit priority selection by caller. Consolidation groups only memories with same owner and compatible retention class/proposition tags. Sort members by timestamp tick ascending then ID ascending. Consolidation creates a new append-only memory record with source links to every member; it does not rewrite/delete source records. Group commit is one transaction; if any member is missing or cross-owner, reject entire group. Retention/forgetting is soft archival via lifecycle metadata; original record remains for audit/replay. No automatic hard delete in current engine.

### 80.4 API/events/tests

`captureMemory(ownerId,sourceRef,policy)`, `reinforceMemory(memoryId,evidenceRef)`, `createConsolidationGroup(ownerId,memoryIds)`, `commitConsolidation(groupId,summaryInput)`, `archiveMemory(memoryId,reason)`, `getMemoryLifecycle(memoryId)`. Events: `MEMORY_CAPTURED`, `MEMORY_REINFORCED`, `MEMORY_CONSOLIDATED`, `MEMORY_ARCHIVED`. Reducers store exact metadata and new record. Tests: direct/reported/inferred provenance rules; owner privacy; cap per tick; duplicate capture idempotent; consolidation sorted and cross-owner reject; source records unchanged; archive retains record; replay exact; retrieval unaffected by lifecycle metadata unless a future query contract explicitly adds a filter.

## 81. Cognition — goals, candidate evaluation, planning, autonomy

### 81.1 Schemas

```ts
interface Goal {
 id:string; ownerId:string; goalType:string; targetRef:string|null;
 status:"active"|"suspended"|"completed"|"failed"|"cancelled";
 priorityMilli:number; urgencyMilli:number; createdTick:number; deadlineTick:number|null;
 parentGoalId:string|null; progressMilli:number; sourceRefs:string[]; policyVersion:string;
}
interface Plan {
 id:string; ownerId:string; goalId:string; status:"proposed"|"active"|"blocked"|"completed"|"failed"|"cancelled";
 stepIds:string[]; currentStepIndex:number; createdTick:number; updatedTick:number;
 retryCount:number; nextEvaluationTick:number; policyVersion:string;
}
interface PlanStep {
 id:string; actionId:string; targetRef:string|null; parameters:object;
 status:"pending"|"running"|"completed"|"failed"|"skipped";
 preconditionIds:string[]; expectedDurationTicks:number; startedTick:number|null; completedTick:number|null;
}
interface DecisionRecord { id:string; ownerId:string; tick:number; candidateId:string; scoreMilli:number; breakdown:Record<string,number>; selected:boolean; policyVersion:string }
```

### 81.2 Goal generation and lifecycle

Goal rules are registered deterministic predicates over needs, motives, beliefs, relationships, active quests, job/economy status and survival constraints. Each rule has `ruleId`, trigger conditions, goal type, target selector, base priority/urgency, deadline formula, cooldown, max active per owner and policy version. Candidate goal ID deterministic from owner/rule/target/triggerTick. Duplicate active goal is updated only by registered rule. Completion requires objective predicate registered to goal type; no natural-language guess. Deadline at tick T becomes failed at boundary T if still incomplete. Parent completion policy explicitly requires all children completed or a configured alternative condition.

### 81.3 Candidate generation and hard rejection

For each active goal, ask Action Registry for candidate action IDs. Candidate cap 32 per NPC/cycle (OD-07); stable truncation by actionId lexical after policy priority. Hard reject before scoring if action missing, actor not active, ability absent, target invalid/unreachable, precondition false, resource unavailable, permission denied, plan depth exceeded, conflicting active action, or world session disallows command. Hard rejection cannot be overcome by score. Rejection reason is retained for diagnostics but does not create world event unless action attempt is externally observable.

### 81.4 Score formula (OD-04)

All normalized component inputs are integer 0..100000. Positive component weights: need urgency 25, goal priority/urgency 20, motivation alignment 15, personality fit 10, emotion appraisal alignment 5, knowledge confidence 5. Positive score = floor((25*N + 20*G + 15*M + 10*P + 5*E + 5*K)/80). Penalty components risk 10, time cost 5, resource cost 5. Penalty = floor((10*R + 5*T + 5*C)/20). Final `scoreMilli = clamp(positive - penalty,0,100000)`. Missing or non-relevant positive component is neutral 0; missing penalty is 0 only when the action definition explicitly marks it not applicable, otherwise candidate hard-rejected as `EVALUATION_INPUT_MISSING`. Record exact breakdown and policy version. Score does not override hard constraints.

Tie-break: score desc; goal urgency desc; goal priority desc; action definition priority desc; actionId ascending; targetRef ascending (null first); candidateId ascending. Do not use random choice for ties. If a future variety policy adds seeded tie variation, it must be separately approved/versioned and use per-NPC fork stream.

### 81.5 Planning and replan

Planner creates a sequence of at most 16 steps (OD-07), depth 8, deterministic bounded search. Initial planner is forward search over registered action precondition/effect summaries; use uniform-cost search with integer cost and deterministic priority queue sorted `(totalCost, depth, actionId sequence lexical)`. Max expansion nodes 256 per NPC cycle, max depth 8; if exhausted, return `PLANNER_BUDGET_EXCEEDED`, not partial invalid plan. Plan validity rechecks current step preconditions at execution time. Reevaluation cooldown 15 world minutes; max 3 replan attempts per plan per tick. After 3 failed attempts, mark plan blocked until next external event affecting its declared dependency domains or next cognition cadence. A failed action does not automatically delete goal. Successful action updates progress only through registered goal progress reducer.

### 81.6 APIs/events/tests

`generateGoalCandidates(ownerId,readView)`, `upsertGoals(candidates)`, `evaluateActionCandidates(ownerId,goalIds,readView)`, `scoreCandidate(candidate,context,policy)`, `planGoal(goalId,readView,budget)`, `advancePlan(planId,outcome)`, `completeGoal(goalId,proof)`. Events: `GOAL_CREATED/UPDATED/COMPLETED/FAILED/CANCELLED`, `DECISION_RECORDED`, `PLAN_CREATED/ACTIVATED/STEP_STARTED/STEP_COMPLETED/STEP_FAILED/BLOCKED/REPLANNED`. Reducers store exact state. Tests: weight arithmetic known vectors; missing positive neutral; missing required penalty input rejects; hard rejection always wins; stable tie; 32 candidate cap; 8 depth/16 step caps; 3 replan cap; deadline boundary; objective proof; two NPCs with different belief produce different choices; same seed and same input exact replay.

## 82. Spatial World, Map, Occupancy, Movement, Navigation

### 82.1 Map schema

```ts
interface WorldMap { id:string; regionId:string; width:number; height:number; tileSizeMm:number; version:number; tiles:TileRecord[]; portals:Portal[]; policyVersion:string }
interface TileRecord { x:number; y:number; terrainId:string; passable:boolean; movementCostMilli:number; occupancyMode:"exclusive"|"shared"; capacity:number; flags:string[] }
interface Occupancy { mapId:string; x:number; y:number; entityIds:string[] }
interface Portal { id:string; fromMapId:string; fromX:number; fromY:number; toMapId:string; toX:number; toY:number; travelTicks:number; accessRuleId:string }
```

Coordinates are integer tile indices, origin top-left, x right, y down. Width/height 1..4096; map tile count <=1,000,000 for baseline; tileSizeMm positive integer. Tile array canonical row-major `(y,x)`. Missing tile is invalid; no implicit passable default. Shared occupancy only if tile mode shared and entity count < capacity. Ordinary actor occupancy exclusive per OD-06.

### 82.2 Pathfinding

A* uses 4-neighbor order N,E,S,W; diagonal disabled. `g` is integer sum of movement costs; heuristic Manhattan distance × minimum traversable movement cost. Open queue comparator `(f ASC, h ASC, y ASC, x ASC, insertionSequence ASC)`. Closed nodes are never reopened unless a lower g path is found; deterministic parent tie chooses predecessor coordinate `(y,x)` ascending. If multiple equal-cost paths, above tie-break yields one stable route. Path request returns `FOUND|NO_PATH|OUT_OF_BOUNDS|BLOCKED_START|BLOCKED_GOAL|BUDGET_EXCEEDED`; max expanded nodes 100000 baseline configurable. Route includes map version; stale route invalidated when map version changes.

### 82.3 Movement and reservation

Movement speed expressed integer mm per world tick under actor movement profile. Convert to tile progress using integer numerator/remainder; no float accumulation. For first MVP, movement consumes whole-tile step duration `ceil(tileSizeMm / speedMmPerTick)` and does not interpolate authoritative position. Renderer may interpolate visual sprite between committed tiles but may not mutate simulation. Reserve next tile with `reservationId` deterministic from actor/routeIndex/startTick; reservations ordered by arrivalTick then action priority then actorId. If tile unavailable, actor waits and receives `MOVE_BLOCKED`; it may replan under OD-07 cooldown. Occupancy move is one atomic spatial transaction: remove old occupancy and add new occupancy; failure leaves both unchanged. Portal transition is one transaction across map endpoints; if destination unavailable, actor remains at source.

### 82.4 APIs/events/tests

`createMap`, `updateTile`, `findPath`, `reserveNextTile`, `releaseReservation`, `advanceMovement`, `getOccupants`, `canOccupy`. Events `MAP_CREATED`, `TILE_UPDATED`, `MOVE_RESERVED`, `ENTITY_MOVED`, `MOVE_BLOCKED`, `PORTAL_TRAVERSED`. Tests: deterministic equal-cost route; N/E/S/W neighbor order; exclusive tile conflict; shared capacity; route stale after map update; reservation expiry; portal destination conflict rollback; movement 1+N chunk equals N+1; visual interpolation does not affect state hash; map serialization row-major and round-trip.

## 83. Action System and Interaction Resolver

### 83.1 ActionDefinition and ActionInstance

```ts
interface ActionDefinition {
 actionId:string; ownerSystemId:string; actorKinds:string[]; targetKinds:string[];
 preconditionIds:string[]; effectIds:string[]; durationPolicy:{kind:"instant"|"fixed"|"condition"; ticks:number};
 resourceCosts:Array<{resourceId:string; quantityMilli:number}>;
 interruptionPolicy:"never"|"safe-boundary"|"any-boundary";
 priority:number; concurrencyGroup:string|null; policyVersion:string;
}
interface ActionInstance {
 id:string; actionId:string; actorId:string; targetRef:string|null; parameters:object;
 status:"proposed"|"reserved"|"running"|"completed"|"failed"|"cancelled";
 requestedTick:number; startedTick:number|null; completionTick:number|null;
 reservationIds:string[]; progressMilli:number; failureCode:string|null;
}
```

### 83.2 Execution pipeline

1. Validate command envelope, actor status, action registry, target reference, parameter schema, permissions.
2. Evaluate all hard preconditions against one immutable read view.
3. Estimate duration/cost and reserve resources through owner APIs (Economy/Spatial/Society). Reservation IDs are deterministic and idempotent.
4. Commit `ACTION_STARTED` plus reservation state atomically. If any reservation fails, release any tentative reservations in the same uncommitted draft; no partial reservation persists.
5. Schedule completion task. Long action does not block world; actor activity references ActionInstance.
6. At completion boundary, revalidate only conditions marked `mustHoldAtCompletion`; apply effects through owner reducers; consume reserved resources; release unused reservations; commit outcome atomically.
7. If interrupted, apply interruption policy, release/retain reservations per action definition, record `ACTION_INTERRUPTED`; no free partial effect unless action declares staged progress effects.

### 83.3 Simultaneous action contention

Proposals at same boundary are generated from same pre-boundary view. Sort by action priority descending, request tick ascending, actorId ascending, actionInstanceId ascending. Resource owner reserves in that order. Each accepted reservation reduces available quantity only in transaction draft; later proposal sees reservation ledger within resolver, not domain proposal generation. If conflict is on exclusive spatial tile, spatial owner resolves with same stable ordering and one winner. There is no implicit simultaneous success on scarce resource.

### 83.4 API/events/tests

`registerActionDefinition`, `proposeAction`, `validateAction`, `startAction`, `completeAction`, `interruptAction`, `getActionInstance`. Events `ACTION_PROPOSED`, `ACTION_REJECTED`, `ACTION_STARTED`, `ACTION_PROGRESS`, `ACTION_COMPLETED`, `ACTION_FAILED`, `ACTION_INTERRUPTED`. Tests: invalid action no mutation; missing resource no reservation; two actors one resource one winner; duplicate command idempotent; interruption releases reservation; completion consumes exactly once; completion replay exact; long action continues across time segments; action registry change invalidates old policy only by explicit version migration.

## 84. Society, Relationships, Groups, Norms, Politics

### 84.1 Schemas

```ts
interface Relationship {
 id:string; fromCharacterId:string; toCharacterId:string;
 familiarityMilli:number; trustMilli:number; affinityMilli:number;
 obligationMilli:number; fearMilli:number; status:"active"|"estranged";
 lastInteractionTick:number; evidenceEventIds:string[]; policyVersion:string;
}
interface Group { id:string; name:string; groupType:string; memberIds:string[]; leaderId:string|null;
 sharedGoalIds:string[]; resourceAccountId:string|null; formedTick:number; status:"active"|"dissolved"; policyVersion:string }
interface GroupRole { groupId:string; characterId:string; roleId:string; grantedTick:number; permissions:string[] }
interface Norm { id:string; groupId:string; ruleId:string; severityMilli:number; enforcementPolicyId:string; status:"active"|"repealed" }
interface PoliticalClaim { id:string; groupId:string; claimType:string; targetRef:string; supportMilli:number; createdTick:number; status:string }
```

Relationship is directional: A→B does not imply B→A. All scores 0..100000. Relationship update only follows explicit interaction outcome/event evidence. A single interaction rule defines per-axis integer delta, caps and cooldown; no generic symmetric update. Trust gains/losses require evidence tags and event provenance. Family/kinship is an explicit relation edge with `relationType`, not inferred from names.

### 84.2 Group membership/governance

Membership commands `invite`, `accept`, `leave`, `remove`, `dissolve` require group policy and actor permissions. `memberIds` unique sorted; exactly one leader or null; leader must be member. Role permissions are enumerated action permissions; no arbitrary string capability. Group decision policy: proposal requires quorum integer fraction (numerator/denominator), votes ordered by character ID; ties use configured leader decision or fail `VOTE_TIE` (default fail, no hidden preference). Shared goals are references to Cognition goals but group owns only membership/role/decision metadata. Norm enforcement produces a sanction proposal to Action System; Society never directly deducts money or changes needs.

### 84.3 Reputation and political crisis

Reputation is scoped to observer/group, not universal. It is derived from evidence-backed public actions using a versioned score policy; it must not become a truth source. Political claim support changes only from recorded vote, public event, or explicit allegiance command. Crisis triggers are registered thresholds (e.g. support below quorum, leadership vacant, norm dispute unresolved for N ticks); crisis produces `POLITICAL_CRISIS_OPENED` and a proposal to Conflict/Quest, not direct combat.

### 84.4 APIs/events/tests

`getRelationship(from,to)`, `recordInteractionOutcome`, `updateRelationship`, `createGroup`, `changeMembership`, `assignRole`, `proposeGroupDecision`, `castVote`, `evaluateNormViolation`, `openPoliticalClaim`. Events `RELATIONSHIP_UPDATED`, `GROUP_CREATED`, `MEMBER_JOINED/LEFT/REMOVED`, `ROLE_ASSIGNED`, `GROUP_DECISION_PROPOSED`, `VOTE_CAST`, `GROUP_DECISION_RESOLVED`, `NORM_VIOLATION_RECORDED`, `POLITICAL_CRISIS_OPENED`. Tests: directional asymmetry; no ungrounded trust update; duplicate member reject; leader invariant; unauthorized role command reject; deterministic quorum/tie; relationship event replay exact; society cannot mutate economy ledger.

## 85. Economy, Inventory, Jobs, Production, Trade

### 85.1 Money and ledger

Currency uses integer minor units only; currency definition `{currencyId, minorUnitScale, maxBalance}`. Ledger accounts `{accountId, ownerRef, currencyId, accountType, balanceMinor, status}`. Ledger transaction `{id, tick, currencyId, postings:[{accountId,deltaMinor}], sourceCommandId, reasonCode}`. Sum postings per currency must equal zero; account balance must remain within [0,maxBalance]. No float or cross-currency implicit conversion. FX requires explicit rate record and rounding policy, outside baseline MVP.

### 85.2 Inventory

Inventory item stack `{inventoryId,itemId,quantityMilli,reservedMilli,qualityMilli,locationRef,ownerRef}`. Invariant `0 <= reservedMilli <= quantityMilli`; available = quantity-reserved. Reservation `{reservationId,commandId,inventoryId,itemId,quantityMilli,expiresTick,status}`. Reserve is idempotent by command/reservation ID. Consume can only use reserved quantity unless command explicitly permits direct consumption. Release is idempotent for same reservation and cannot release a different command's reservation. Item definitions include weight/volume integer units, stackability, durability policy and tags. Capacity checks sum quantity × unit weight/volume using safe integers.

### 85.3 Jobs/payroll/production

Job `{jobId, employerAccountId, workerId, roleId, wageMinorPerWorldHour, startTick, endTick|null, status, payPeriodTicks, accruedNumerator, accruedDenominator}`. Wage accrual is rational: `total = wageMinorPerWorldHour * elapsedTicks + remainder`; denominator = minutesPerHour; integer floor paid/accrued, remainder carried. Termination closes accrual exactly at endTick. Payroll batch posts balanced ledger entries atomically; if worker/account invalid, batch policy all-or-nothing for one employer payroll run.

Recipe `{recipeId, inputs[], outputs[], durationTicks, workstationTag, policyVersion}`. Production instance reserves all inputs at start; completion consumes reservation and creates outputs in one transaction. Cancellation releases reservations. Output cannot exist without consumed input. Trade offer has seller/buyer, item/currency, unit price, quantity, expiry, status; accept revalidates funds/stock and settles item transfer + ledger debit/credit atomically. No negative stock or free duplication.

### 85.4 APIs/events/tests

`createAccount`, `postLedgerTransaction`, `reserveInventory`, `releaseReservation`, `consumeReserved`, `createJob`, `terminateJob`, `accrueWages`, `runPayroll`, `startProduction`, `completeProduction`, `cancelProduction`, `createTradeOffer`, `acceptTradeOffer`. Events `ACCOUNT_CREATED`, `LEDGER_POSTED`, `INVENTORY_RESERVED/RELEASED/CONSUMED`, `JOB_CREATED/ENDED`, `PAYROLL_POSTED`, `PRODUCTION_STARTED/COMPLETED/CANCELLED`, `TRADE_ACCEPTED`. Tests: postings sum zero; overflow reject; insufficient funds rollback; reserve cannot exceed available; concurrent reservation deterministic winner; double consume reject; payroll split interval equals unsplit; job loss stops accrual exact tick; production cancel prevents completion; trade atomic across inventory+ledger; replay ledger exact.

## 86. Ecology, Weather, Resources, Habitat

### 86.1 Schemas

```ts
interface WeatherState { regionId:string; seasonId:string; conditionId:string; temperatureMilliC:number;
 precipitationMilliMm:number; windMmPerTick:number; updatedTick:number; policyVersion:string }
interface ResourceNode { id:string; regionId:string; resourceType:string; quantityMilli:number; capacityMilli:number;
 regenerationNumerator:number; regenerationDenominator:number; remainder:number; depleted:boolean; updatedTick:number }
interface Habitat { id:string; regionId:string; biomeId:string; carryingCapacity:number; stressMilli:number; tags:string[] }
```

### 86.2 Weather/season algorithm

Weather is generated from deterministic regional state and calendar season rules. No random sampling from global RNG; if stochastic variation is enabled, use `rng.fork("weather:<regionId>:<seasonId>:<tickBucket>")` and persist resulting weather event payload so replay never rerolls. Baseline MVP uses deterministic transition table: `(currentCondition, season, humidityBand, tickBucket) -> nextCondition`; table keys sorted and versioned. Temperature/precipitation are integer fixed point. Weather cadence default 60 world minutes, but season boundary always forces reevaluation. Calendar adapter obtains season from WorldClock calendar config; no system clock.

### 86.3 Resource regeneration and depletion

Regeneration rational arithmetic matches NeedState; `quantity = min(capacity, quantity + floor((rateNumerator*deltaTicks+remainder)/denominator))`. Harvest command reserves and consumes quantity atomically; depleted flag true iff quantity=0. Regeneration at capacity clears remainder to zero to avoid latent burst when resource later harvested. Habitat stress rises from registered pressure sources (harvest, population, pollution) and recovers by ruleset; ecology does not mutate character health directly, it emits `ENVIRONMENTAL_CONDITION_CHANGED` and Character/Action owners evaluate effects at their cadence.

### 86.4 APIs/events/tests

`getWeather(regionId)`, `advanceWeather(regionId,from,to)`, `harvestResource(nodeId,amount,actor)`, `regenerateResource`, `updateHabitatStress`, `getEnvironmentalModifiers`. Events `WEATHER_CHANGED`, `RESOURCE_HARVESTED`, `RESOURCE_REGENERATED`, `RESOURCE_DEPLETED`, `HABITAT_STRESS_CHANGED`. Tests: season boundary exact; same seed and tick exact weather; fork stream isolation; rate remainder split invariance; capacity clamp/remainder clear; concurrent harvest cannot overdraw; weather modifier only affects systems through declared read API; replay exact.

## 87. Conflict, Combat, Crime, War, Political Crisis

### 87.1 Scope and safety boundary of current engine

Conflict Engine is a generic deterministic conflict-state coordinator. The current Top-down Pixel RPG release includes only basic non-lethal conflict hooks, threat/hostility state, surrender/withdrawal and event recording. It does not include expanded combat content, detailed weapon catalog, graphic violence, or complex war simulation in OD-09 presentation scope. The domain contract below makes future war extensible without forcing it into current presentation milestone.

### 87.2 Schemas

```ts
interface ConflictCase { id:string; conflictType:"dispute"|"crime"|"combat"|"war"|"political";
 participantIds:string[]; initiatorId:string; targetRef:string|null; status:"proposed"|"active"|"paused"|"resolved"|"aborted";
 openedTick:number; updatedTick:number; rulesetId:string; policyVersion:string; resolutionId:string|null }
interface ConflictParticipant { conflictId:string; entityId:string; sideId:string; intent:"engage"|"defend"|"withdraw"|"surrender"|"negotiate"; status:string }
interface ConflictResolution { id:string; conflictId:string; outcomeCode:string; participantOutcomes:object[]; evidenceEventIds:string[]; tick:number }
interface WarState { id:string; factionIds:string[]; objectives:string[]; frontRefs:string[]; status:"declared"|"active"|"ceasefire"|"ended"; startedTick:number; updatedTick:number }
```

### 87.3 State machine and resolution

Conflict transitions: proposed→active only after participant/authority/precondition validation; active→paused only by registered interruption; active→resolved via registered resolution policy; proposed→aborted; paused→active/resolved. Terminal resolved/aborted cannot reopen; new case gets new ID. Participants sorted by entity ID. Each boundary, collect intent proposals from Cognition/Player; resolve using registered deterministic policy. Current MVP resolution policy supports `withdraw`, `surrender`, `negotiate`, `yield`, `reputation-sanction`; no weapon/attack mechanics. If a future combat policy is approved, it must declare attributes, damage/health effects, nonlethal/lethal scope, event/replay contracts and tests as a separate owner-approved expansion. Conflict Engine never writes Character health or Economy fines directly; it emits outcome commands to owning systems.

### 87.4 Crime and war

Crime record `{id,actorId,actType,victimRef,tick,evidenceIds,lawId,status}` is a claim/evidence record, not proof by itself. Society law owner validates applicable norm and authority; Perception/Knowledge determines which agents know. War requires explicit faction declarations, objective list, authority, resource/logistics preconditions and ceasefire/termination conditions. War state does not imply every member automatically fights; individual NPCs generate goals and action proposals.

### 87.5 APIs/events/tests

`proposeConflict`, `activateConflict`, `submitConflictIntent`, `resolveConflict`, `pauseConflict`, `declareWar`, `offerCeasefire`, `endWar`. Events `CONFLICT_PROPOSED/OPENED/PAUSED/RESOLVED/ABORTED`, `CONFLICT_INTENT_RECORDED`, `CRIME_RECORDED`, `WAR_DECLARED/CEASEFIRE_ACCEPTED/WAR_ENDED`. Tests: invalid authority reject; participant order stable; surrender resolves without combat; resolved case terminal; crime allegation not treated as fact; ceasefire requires all authorized sides; conflict result only changes owned domains through commands; replay exact.

## 88. Quest, Narrative State, World Events

### 88.1 Schemas

```ts
interface QuestDefinition { questId:string; version:number; titleKey:string; descriptionKey:string;
 giverRuleId:string|null; prerequisites:string[]; objectives:ObjectiveDefinition[]; rewards:RewardDefinition[];
 repeatable:boolean; expiryTicks:number|null; sharePolicy:"personal"|"group"|"world"; policyVersion:string }
interface QuestInstance { id:string; questId:string; questVersion:number; ownerRef:string; status:"offered"|"active"|"completed"|"failed"|"abandoned";
 acceptedTick:number|null; deadlineTick:number|null; objectiveStates:object[]; rewardState:"unclaimed"|"claimed"|"none" }
interface ObjectiveDefinition { objectiveId:string; predicateId:string; targetRef:string|null; requiredCount:number; order:number; optional:boolean }
```

### 88.2 Predicate registry and transitions

Objective predicates are registered pure evaluators over authorized read view; examples `ENTITY_VISITED`, `ITEM_DELIVERED`, `JOB_COMPLETED`, `RELATIONSHIP_THRESHOLD`, `WORLD_FLAG_SET`, `CONFLICT_RESOLVED`. Unknown predicate rejects definition at bootstrap. Objective completion only follows a committed source event that satisfies predicate; no LLM narrative text can complete quest. Ordered objectives require prior non-optional objective complete; parallel objectives may share order group. Quest completion occurs when all required objectives complete; optional objectives do not block. Deadline fails at exact boundary unless all required objectives completed in that same boundary, in which case completion wins (event ordering: source outcomes → objective progress → quest completion → deadline evaluation). Rewards are commands to Economy/Society/Character owner; reward claim and quest state update atomic through coordinator transaction.

### 88.3 Narrative state

World flags are typed `{flagId,valueType,value,scope,updatedTick,sourceEventId}` and owned by Quest/Narrative. Flags cannot duplicate authoritative facts from another domain; they represent narrative milestones only. Narrative log is append-only projection of committed events and generated text references; it does not mutate WorldState facts. Text generated by AI is stored as untrusted presentation content with prompt/context provenance and must not be used by objective predicates.

### 88.4 APIs/events/tests

`registerQuestDefinition`, `offerQuest`, `acceptQuest`, `evaluateQuestProgress`, `completeQuest`, `failQuest`, `abandonQuest`, `claimQuestReward`, `setWorldFlag`. Events `QUEST_OFFERED/ACCEPTED/OBJECTIVE_UPDATED/COMPLETED/FAILED/ABANDONED/REWARD_CLAIMED`, `WORLD_FLAG_CHANGED`. Tests: unknown predicate reject; objective cannot complete from narrative text; source event exact; ordered/parallel objective behavior; deadline same-tick precedence; reward atomic; duplicate claim idempotent; shared quest owner permissions; replay exact.

## 89. Player Engine, AI Gateway, Top-down Pixel 2D Adapter

### 89.1 Player input contract

`PlayerIntent {intentId, playerId, inputSeq, issuedAtTick, intentType, targetRef, parameters, clientContextVersion}`. `issuedAtTick` is world tick sampled from current read model, never device timestamp. Input sequence strictly increases per player; duplicate intentId returns prior result; stale input older than configured max lag is rejected `PLAYER_INTENT_STALE`; target/preconditions are revalidated at execution. Player uses same Action System/command pipeline as NPC; no direct state writes. Input types MVP: move-to tile, interact, inspect, accept/cancel quest, pause/resume, sleep/advance time. Player pause is a session command, not domain event.

### 89.2 AI Gateway

AI provider is optional and non-authoritative. `AIRequest {requestId, providerId, modelId, promptVersion, contextHash, allowedOutputSchema, timeoutMs, cancellationToken}`. `AIResponse` is untrusted; validate JSON schema, character IDs, allowed action IDs, references and context freshness. Provider output may be dialogue, summary, intent candidate or structured explanation; engine command handler independently validates every proposed action. AI calls are asynchronous and occur outside transaction. On timeout, malformed output, provider outage or cancellation, deterministic fallback uses template response or no-op. Store external input/output hashes and sanitized content references for audit; do not replay provider call. If AI response changes authoritative outcome, record validated proposal as an input event then execute deterministic command; replay uses stored proposal payload. No API key in WorldState/snapshot/log. Provider secret stays in platform secure configuration.

### 89.3 Pixel2D adapter

Current presentation target only Top-down 2D Pixel RPG. Adapter modules: `perchance/pixel2d/renderer.js`, `input-adapter.js`, `read-model.js`, `asset-manifest.js`, `ui-time-controls.js`. It reads `WorldReadModel` snapshots and emits PlayerIntent. Renderer uses tile map, sprite atlas, camera, status panels; interpolation is visual only. Asset manifest maps stable `entityType/state/direction` to asset IDs; missing asset uses deterministic fallback placeholder. Input mapping: arrows/WASD move, E interact, I inspect/inventory, J journal/quest, Space pause (configurable); UI controls call SessionDriver/WorldRuntime, never WorldManager clock directly. Read model updates only after committed revision. UI may display pending command status but must distinguish pending from committed.

### 89.4 Tests

Input duplicate/stale/reordered handling; player and NPC use same action validator; renderer removed does not change state hash; read model immutable; sprite missing fallback; input mapping emits expected intent; AI timeout fallback; invalid AI action rejected; stale context rejected; no provider call during replay; no secrets in snapshot; Pixel2D smoke test in browser preview.

## 90. Persistence, Snapshot, Migration, Recovery — final envelope

### 90.1 SnapshotEnvelopeV2

```ts
interface SnapshotEnvelopeV2 {
 kind:"living-world-snapshot"; schemaVersion:2; engineVersion:string;
 worldId:string; savedAtTick:number; revision:number; eventSeq:number;
 rulesetHash:string; manifestHash:string; policyVersions:Record<string,string>;
 state:WorldStateV2; rngState:object; sessionState:object;
 stateHash:string; envelopeHash:string;
}
```

`stateHash = computeHash(canonical state)` using current `hashString53` only while `hashAlgorithmVersion` is explicitly `cyrb53-v1`; envelope adds `hashAlgorithmVersion`. `envelopeHash` covers all envelope fields except itself. `eventSeq + 1 === state.nextEventSeq` (eventSeq adalah sequence terakhir yang sudah committed; 0 bila belum ada event); `revision === state.revision`; `savedAtTick === state.currentTime.tick`; world IDs match; RNG state validates against SeededRNG; session remainder/lifecycle valid. Future schema or unknown required contract version rejects load.

### 90.2 Save/load protocol

Save waits for runtime safe point; immutable snapshot; canonical serialization; full validation; single authoritative envelope write. Adapter declares `atomicReplace` capability. Current KV adapter must be treated as unknown until verified in Perchance; never claim atomic if not tested. If no atomic replace, use two-slot journal: write `worldId:slot:<generation>` complete envelope, read-back verify hash, then write `worldId:activePointer`; old slot retained until pointer success. Pointer is single-key commit point. If adapter cannot guarantee single-key atomicity, report weaker durability and do not claim crash-proof save.

Load into isolated candidate manager; validate envelope and hashes; apply pure migrations sequentially; validate every intermediate version; restore RNG; rebuild derived indexes (spatial occupancy indexes, scheduler heap, query indexes) from authoritative domain data; compare derived index checksum; if mismatch, rebuild not fail unless authoritative data inconsistent. Run smoke tests read-only; swap active manager pointer only after all checks pass. Failed load never mutates current world.

### 90.3 Migration registry

Migration step `{fromVersion,toVersion,migrate(snapshot)->snapshot, validateBefore, validateAfter, migrationId}` must advance exactly one version; no cycles/skips; pure and deterministic. Store migration report in new envelope metadata. Never overwrite old source envelope until new envelope verified and active pointer switched. Rollback means re-point to previous verified slot; no reverse migration code required. Event replay compatibility is separate from snapshot migration and must not be conflated.

### 90.4 Tests

Corrupt state/envelope hash; wrong eventSeq/revision/tick; wrong RNG state; missing manifest; unsupported future version; pure migration source unchanged; interrupted slot write; pointer failure leaves previous active slot; missing event index rebuild; concurrent save serialization; restore candidate fails and active manager hash unchanged; snapshot round-trip exact.

## 91. Performance, LOD, and population scaling

### 91.1 Performance contract

Performance optimizations may change execution scheduling or data structures but not authoritative outputs. Baseline target on reference test runner (Node 22 CI): 100 NPC × 30 world days headless simulation within 10 seconds; 1,000 NPC × 1 day within 30 seconds; 10,000 NPC scale test is profiling-only, not acceptance until environment fixed. These are initial engineering targets, not device guarantees. Report hardware/runner, seed, NPC count, event count, elapsed CPU time, memory peak, and final hash.

### 91.2 LOD policy

LOD may reduce evaluation frequency only for systems whose mathematical semantics are proven equivalent under aggregation. Never skip critical threshold crossing, task deadline, resource depletion, action completion, quest objective, conflict transition or ledger operation. LOD classes: `FULL`, `AGGREGATED`, `DORMANT`; transition determined by distance/importance/activity policy version. Aggregated domain must provide `aggregate(fromTick,toTick)` that yields same state/event projection as full stepping for declared equivalence class. If not proven, LOD stays disabled. Current release default `FULL` for all authoritative NPCs; no silent offscreen freeze.

### 91.3 Tests

Compare full vs aggregate state hash and event-relevant projections across deterministic fixtures; threshold and deadline edge cases; population scaling benchmark repeated 3 times; performance change must not alter golden hash; memory cap and scheduler queue growth bounded; deterministic chunking under batching. If equivalence fails, LOD implementation is rejected and disabled.

## 92. Integration matrix and dependency direction

| Producer | Consumer | Interface | Forbidden coupling |
|---|---|---|---|
| World Core | all systems | immutable WorldTime/location/calendar read API | domain modules mutating clock |
| Character | Psychology/Cognition/Action | life-state read + lifecycle events | direct writes to needs from other modules |
| Perception | Memory/Psychology/Cognition | Observation/Belief query API | reading hidden world state |
| Psychology | Cognition | motive/emotion snapshot | choosing action or goal directly |
| Memory | Cognition/Perception | retrieval + capture commands | memory writes from arbitrary event subscriber |
| Cognition | Action | ActionProposal/PlanStep | direct world mutation |
| Spatial | Action/Player/Perception | path/occupancy/visibility API | renderer as navigation authority |
| Action | Character/Economy/Spatial/Society | owner commands in transaction plan | direct cross-domain writes |
| Society | Cognition/Action/Conflict | relation/group/norm read API and sanction proposals | direct money/health changes |
| Economy | Character/Cognition/Action | inventory/job/account read API | negative balance or unreserved consumption |
| Ecology | Character/Spatial/Cognition | environmental modifier read API | direct mutation of life state |
| Conflict | Society/Action/Character | conflict outcome commands | direct damage/ledger mutation |
| Quest | Cognition/Economy/Society | objective proof + reward commands | quest completion from generated prose |
| Player/AI | Action/WorldRuntime | validated commands/intents | direct state mutation |
| Pixel2D | Player/WorldRuntime/read model | presentation/input adapter | dependency from core to renderer |
| Persistence | WorldRuntime | snapshot envelope adapter | repository writes inside domain evaluator |

No module imports another domain's private implementation file. Imports are restricted to public `index`/contract surfaces or injected interfaces. Circular dependencies are build-time/test failures. Event types do not substitute for request/response APIs when a synchronous validation result is required.

## 93. File structure — exact creation/change plan

### 93.1 Existing files to preserve and extend

- `living-world/core/world-clock.js`: keep integer minute tick/calendar conversion; add no host time.
- `living-world/core/world-manager.js`: retain legacy API; add runtime integration hooks only through injected dependencies; do not embed domain algorithms.
- `living-world/core/transaction-manager.js`: add `executePlan`/transaction context while preserving `execute` compatibility until legacy migration tests pass.
- `living-world/core/event-replay.js`: register reducer implementations by module; keep old raw replay semantics and emotion migration wrapper.
- `living-world/shared/contracts/system-contract.js`: maintain existing SYSTEM_IDS/DATA_OWNERSHIP exports during migration; map them to manifest registry without silently changing owner semantics.
- `living-world/character/character-schema.js` and `character-validator.js`: Character Schema v1 remains closed and supported; LifeState v2 is separate.
- `living-world/character/character-simulation.js`: preserve legacy exported API as compatibility facade; new pure evaluator in new biology module; remove duplicated algorithm only after old tests prove facade equivalence.
- `living-world/character/memory.js` and `memory-simulation.js`: do not change for M2.3.1 retrieval.
- `living-world/persistence/database.js` and `world-repository.js`: keep adapters; add capability declaration/journal wrapper separately.
- `living-world/index.js`: public exports only; avoid exporting private helpers.
- `living-world/tests/run-tests.js`: register each suite; preserve old suite order and version labels in reports where consumers rely on them.
- `.github/workflows/engine-tests.yml`, `ai/run-source-tests.mjs`, `ai/run-tests.mjs`: extend only when required to test new contracts; no removal of twice-run checks.

### 93.2 New files by batch

| Batch | Create |
|---|---|
| B0 | `living-world/character/memory-retrieval.js`; `living-world/tests/memory-retrieval.test.js` |
| B1 | `living-world/shared/contracts/system-manifest.js`; `living-world/core/system-registry.js`; `living-world/core/transaction-context.js`; `living-world/tests/system-registry.test.js`; `living-world/tests/transaction-ownership.test.js` |
| B2 | `living-world/core/session-driver.js`; `living-world/tests/session-driver.test.js` |
| B3 | `living-world/core/world-runtime.js`; `living-world/core/global-scheduler.js`; `living-world/core/scheduled-task.js`; `living-world/tests/world-runtime.test.js`; `living-world/tests/global-scheduler.test.js` |
| B4 | `living-world/character/life-state-schema.js`; `living-world/character/biology-rules.js`; `living-world/character/biology-simulation.js`; `living-world/character/life-state-migration.js`; `living-world/tests/life-state.test.js`; `living-world/tests/biology-simulation.test.js`; `living-world/tests/life-state-migration.test.js` |
| B5 | `living-world/psychology/motivation.js`; `living-world/psychology/internal-conflict.js`; `living-world/psychology/psychology-simulation.js`; corresponding tests |
| B6 | `living-world/perception/observation.js`; `living-world/perception/belief.js`; `living-world/perception/perception-engine.js`; corresponding tests |
| B7 | `living-world/cognition/goal.js`; `decision.js`; `planner.js`; `autonomy.js`; corresponding tests |
| B8 | `living-world/spatial/map-schema.js`; `occupancy.js`; `pathfinding.js`; `movement.js`; corresponding tests |
| B9 | `living-world/action/action-definition.js`; `action-instance.js`; `action-resolver.js`; corresponding tests |
| B10 | `living-world/society/relationship.js`; `group.js`; `governance.js`; `living-world/economy/ledger.js`; `inventory.js`; `jobs.js`; `production.js`; `trade.js`; `living-world/ecology/weather.js`; `resources.js`; corresponding tests |
| B11 | `living-world/conflict/conflict.js`; `war.js`; `living-world/quest/quest.js`; `narrative-state.js`; `living-world/player/player-engine.js`; `living-world/ai/ai-gateway.js`; corresponding tests |
| B12 | `living-world/presentation/world-read-model.js`; `perchance/pixel2d/renderer.js`; `input-adapter.js`; `asset-manifest.js`; `ui-time-controls.js`; headless scenario tests |
| B13 | `living-world/persistence/snapshot-envelope.js`; `migration-registry.js`; `recovery.js`; `persistence.test.js`; `living-world/performance/lod-policy.js`; `profiling.js`; benchmark tests |

All `corresponding tests` files must use the naming pattern `<module>.test.js` in `living-world/tests/` until test runner is split. If a file already exists in the repository at implementation time, Sane must extend it rather than create a duplicate. Before coding each batch, Sane checks exact path presence in local Perchance project source; GitHub is audit mirror only.

### 93.3 Files explicitly not to modify without proof

Do not alter historical golden JSON, prior accepted changelogs, raw M2.3.0 memory record contract, Character Schema v1, accepted M2.2.3 raw replay semantics, or baseline published bundle manually. Do not add server DB, networking/multiplayer, online/offline catch-up, 3D/isometric/Text RPG, or LLM-authoritative mutations. A necessary exception must include source evidence, impact analysis, migration, tests, and owner approval if scope/public contract changes.

## 94. Test architecture and universal acceptance

### 94.1 Layers

1. Unit tests for validators, pure formulas, sorting, pathfinding, scoring, migration.
2. Contract tests for each public API, ownership and error codes.
3. Transaction tests for atomicity, rollback, idempotency and write-set.
4. Integration tests for each producer-consumer boundary.
5. Determinism tests for same seed/input and stable ordering.
6. Chunk-invariance tests for equivalent elapsed intervals.
7. Replay tests from event log and restore-and-continue tests kept distinct.
8. Snapshot/migration/recovery tests.
9. Headless world scenarios without UI/renderer/AI.
10. Browser/Worker/Perchance preview parity and published/generated bundle tests.
11. Performance benchmarks with reproducible hardware/runtime metadata.

### 94.2 Universal test fixture format

Each scenario fixture declares: `scenarioId`, `rulesetVersion`, `policyVersions`, `seed`, `calendar`, `initialWorldState`, `commands`, `advanceSegments`, `expectedEvents`, `expectedFinalStateProjection`, `expectedFinalHash` (only after baseline intentionally established), and `invariants`. Test reports must distinguish exact expected golden from invariant-only checks. No golden update is allowed just to make a failing test green; Pegi reviews rationale and mezzo18 approves semantic changes.

### 94.3 Universal module acceptance gates

Every system is accepted only if:
- all fields and API errors are documented and validated;
- only its declared owner can mutate its domain;
- public contract tests pass;
- module can be internally refactored without consumer edits when contract unchanged;
- no circular/private import exists;
- deterministic ordering and replay policy are explicit;
- transaction failure leaves state/RNG/event log/revision unchanged;
- time cadence and threshold behavior are exact;
- migration/rollback is defined where schema changes;
- integration and regression tests pass;
- current top-down pixel adapter can be removed without changing simulation hash.

### 94.4 Required global golden scenarios

A. Empty world: 0→60→1440 ticks; exact calendar and no unintended domain writes.  
B. Autonomous village: 10 NPC, 30 world days, player idle; NPC life, work, needs and action events progress.  
C. Pause/offline: arbitrary real wait while paused/offline gives 0 world tick advancement.  
D. Sleep: player advances 480 world minutes; every due NPC/domain system processes.  
E. Chunk invariance: 1×120, 2×60, 4×30, and 120×1 produce same authoritative final projection for declared invariant systems.  
F. Resource contention: two NPCs, one resource; one deterministic winner, no negative inventory.  
G. Emergent job loss: job termination -> wage stop -> need pressure -> goal update -> action change; each cross-system edge is explicit and replayable.  
H. False belief: one NPC receives false report; it can believe/report it but world truth remains unchanged.  
I. Memory: owner retrieval isolation, consolidation leaves original records immutable.  
J. Movement: deterministic route, occupancy conflict, movement action completes once.  
K. Quest: objective follows committed action event, not AI prose.  
L. Conflict: dispute resolves via withdrawal/negotiation without expanded combat.  
M. Persistence: save/reload/migrate/rollback preserves world hash or documented migration projection.  
N. Isolation: changing internal algorithm in one module with same contract changes no other module files and all consumer contract tests pass.  
O. Presentation neutrality: headless run and Pixel2D run produce same world state/event hash.

## 95. Batch implementation and acceptance order — binding for Sane

The sequence in v1.3 §58 remains authoritative with the following detailed gates:

- **B0 M2.3.1 Memory Retrieval:** exactly approved spec; independent track; finish before or alongside B1 without dependency on Scheduler. Gate: 32 retrieval test groups and 368 old tests unchanged.
- **B1 Contract Registry/Write Barrier:** complete §74. Gate: ownership negative tests fail before mutator; legacy API remains compatible.
- **B2 SessionDriver:** complete §75.1. Gate: rational conversion, lifecycle transitions, no offline catch-up.
- **B3 WorldRuntime/GlobalScheduler:** complete §75.2–75.6. First integrated domain is legacy Life Simulation through pure evaluator adapter. Gate: all boundary, segment, task, replay and partial-commit tests.
- **B4 LifeStateV2/Biology:** complete §77. Gate: pure migration, old M1.1 facade parity, fixed-point arithmetic and chunk invariance.
- **B5 Psychology:** complete §78. Existing M2.2.1–2.2.3 compatibility retained.
- **B6 Perception/Knowledge:** complete §79. World truth remains separate from beliefs.
- **B7 Memory Lifecycle + Cognition:** memory lifecycle §80 may be implemented as its own sub-batch before cognition; cognition §81 follows after belief and memory APIs. Do not collapse them into one module.
- **B8 Spatial:** complete §82. No renderer dependency.
- **B9 Action:** complete §83; shared resolver integrated with player and NPC.
- **B10 Society/Economy/Ecology:** each system is separate package with own contract tests; parallel coding only after shared public contracts freeze. No system may write another's domain.
- **B11 Conflict/Quest/Player/AI:** complete §87–89. AI optional and non-authoritative. Conflict MVP is non-lethal only.
- **B12 Headless scenario + Pixel2D:** complete §89.3/§94.4; Pixel2D is the only current presentation test target.
- **B13 Persistence/Performance:** complete §90–91; LOD disabled unless equivalence tests prove it.

At each batch checkpoint Sane must report: source files read; files created/changed; contracts/events added; migrations; test command and exact test count; failures; deterministic hashes; bundle status; unresolved conflicts. Sane may continue locally through sequential batches without waiting for each GitHub publication, but must not skip a failed gate. If one batch blocks, continue only independent batches whose contracts are not affected; record dependency evidence.

## 96. Change control, compatibility, and escalation

1. Sane does not redesign architecture. If code/runtime proves a contract infeasible, stop only affected batch and report exact evidence, current contract, failure, options, recommendation, compatibility/migration impact, affected files and tests.
2. Pegi assesses cross-system consequences and proposes the smallest contract-preserving alternative. mezzo18 approves any product scope, policy, or public contract change.
3. Internal implementation changes with unchanged API/event/schema/policy semantics may be made by Sane without cross-system edits; tests prove contract compatibility.
4. No module may add a dependency on another module's private file. If a shared contract genuinely changes, update producer/consumer contract tests and version migration explicitly.
5. No silent golden updates, schema coercion, hidden fallback, implicit retries, unlogged task cancellation, or wall-clock reads in domain code.
6. Changelog acceptance is authored only after mezzo18 publishes the commit and Pegi audits source, tests, replay, migration, bundle and CI. It records commit SHA, files, reason, tests/results, known limitations and acceptance status.

## 97. Final readiness matrix v1.4

`PASS` below means the blueprint has complete actionable contracts and test/acceptance gates. It does not mean implementation exists.

| Area | Spec readiness | Contract sections | Handoff status |
|---|---|---|---|
| Baseline/source audit | PASS | §62, §73 | READY |
| Contract Registry/ownership | PASS | §74 | READY |
| SessionDriver | PASS | §75.1 | READY |
| WorldRuntime/GlobalScheduler | PASS | §75.2–75.6 | READY |
| M2.3.1 Memory Retrieval | PASS | §76 + approved source spec | READY |
| Character/Biology/Needs/Lifecycle | PASS | §77 | READY |
| Psychology | PASS | §78 | READY |
| Perception/Knowledge/Belief | PASS | §79 | READY |
| Memory lifecycle | PASS | §80 | READY |
| Cognition/Autonomy | PASS | §81 | READY |
| Spatial/Movement/Navigation | PASS | §82 | READY |
| Action/Interaction | PASS | §83 | READY |
| Society/Groups/Politics | PASS | §84 | READY |
| Economy/Inventory/Jobs/Production/Trade | PASS | §85 | READY |
| Ecology/Weather/Resources | PASS | §86 | READY |
| Conflict/War | PASS | §87 | READY WITH CURRENT MVP SCOPE LIMIT |
| Quest/Narrative | PASS | §88 | READY |
| Player Engine | PASS | §89.1 | READY |
| AI Gateway | PASS | §89.2 | READY OPTIONAL / NON-AUTHORITATIVE |
| Top-down Pixel2D Adapter | PASS | §89.3 | READY |
| Persistence/Migration/Recovery | PASS | §90 | READY; adapter capability must be measured during implementation, not assumed |
| Performance/LOD | PASS | §91 | READY; LOD remains disabled until equivalence proof |
| Integration/Dependency Graph | PASS | §92–93 | READY |
| Test Architecture/Acceptance | PASS | §94–95 | READY |
| Change control/handoff | PASS | §96 | READY |

### 97.1 Readiness caveats that do not block handoff

- Runtime-specific Perchance KV atomic-replacement capability is not established by source-only audit. The blueprint requires capability detection and a journal fallback; Sane must measure it in runtime and report evidence. This is an implementation verification item, not a missing design decision.
- Numerical tuning values in domain policies are starting versioned policy defaults, not scientific claims or immutable product decisions. If a policy default is not yet calibrated, it must be placed in config and tested; do not invent a hidden constant.
- Full war/combat expansion is outside current Pixel2D release scope. Conflict state coordination and non-lethal hooks are specified; any lethal/weapon combat system requires separate owner-approved expansion before implementation.
- 12× acceleration is a configurable experiment, not a final product lock.
- Performance targets are engineering targets on stated CI/reference environment, not device guarantees. LOD is off by default.

## 98. Handoff directive to Sane

Sane, baca dokumen master v1.4 secara keseluruhan sebelum mengubah source. Implementasikan batch sesuai §95, bukan berdasarkan tebakan atau ringkasan. Source runtime yang kamu kerjakan adalah project Perchance/local working copy. GitHub hanya mirror yang akan dipakai mezzo18 untuk publikasi dan Pegi untuk audit; jangan mengambil source runtime dari GitHub sebagai pengganti project Perchance.

Untuk setiap batch:
1. audit source lokal dan cocokkan baseline;
2. catat perbedaan source yang nyata terhadap commit baseline;
3. implementasikan hanya file scope batch dan kontrak yang ditetapkan;
4. jalankan unit, contract, integration, determinism, replay, migration, browser/Worker, dan bundle tests yang relevan;
5. laporkan hasil aktual dan hash; jangan menulis PASS jika test tidak dijalankan;
6. jika menemukan konflik, berhenti pada bagian terdampak dan kirim bukti/opsi kepada Pegi dan mezzo18;
7. jangan meminta mezzo18 mempublikasikan setiap checkpoint lokal; lanjutkan batch independen yang tidak terblokir;
8. jangan mengubah scope, OD-01..09, schema publik, atau golden tanpa prosedur §96.

**Hasil yang diminta dari Sane:** implementasi berurutan yang dapat diaudit, bukan rewrite satu kali. Satu batch gagal tidak boleh menyembunyikan hasil batch lain, dan tidak boleh membuat klaim engine selesai sebelum seluruh acceptance gates lulus.

---

**Pernyataan Pegi:** Dokumen ini menyelesaikan blueprint teknis dan handoff berdasarkan source baseline yang diaudit. Belum ada implementasi baru, commit baru, tes engine baru, atau penerimaan milestone yang diklaim oleh dokumen ini. Setelah Sane mulai bekerja dan mezzo18 mempublikasikan checkpoint, Pegi akan melakukan audit independen atas bukti tersebut.
