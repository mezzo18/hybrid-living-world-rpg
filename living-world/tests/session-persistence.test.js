// Suite Tahap G ronde 2 (A) — persistent pending world minutes:
// pendingAdvance tersimpan bersama snapshot dunia dalam SATU envelope;
// checkpoint dipersistensikan SEBELUM runtime dipanggil dan SESUDAH
// accounting commit; pemulihan merekonsiliasi lastCommittedTick terhadap
// tick dunia terpulihkan (segmen committed tidak diulang, sisa dilanjut,
// waktu tertutup tidak dihitung). Adapter storage uji dapat menyuntikkan
// kegagalan deterministik pada titik checkpoint mana pun.
import { WorldManager } from '../core/world-manager.js';
import { createSessionDriver } from '../core/session-driver.js';
import {
  createSnapshotEnvelopeV2, envelopeFromManager, loadSnapshotEnvelopeV2,
  normalizeSessionState, restoreEnvelopeIntoManager, validateSessionState,
  validateSnapshotEnvelopeV2, SESSION_LIFECYCLE_STATUSES,
} from '../persistence/snapshot-envelope.js';
import { WorldRepository } from '../persistence/world-repository.js';
import { computeHash } from '../shared/utilities/hash.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function fakeClock(start = 0) {
  let now = start;
  return {
    nowMs: () => now,
    advance(ms) { now += ms; return now; },
  };
}

function reseal(envelope) {
  const { envelopeHash, ...body } = envelope;
  envelope.envelopeHash = computeHash(body);
  return envelope;
}

function memoryDb() {
  const map = new Map();
  return {
    map,
    async get(key) { return map.has(key) ? canonicalClone(map.get(key)) : undefined; },
    async set(key, value) { map.set(key, canonicalClone(value)); },
    async delete(key) { return map.delete(key); },
  };
}

export function getSessionPersistenceTests() {
  return [
    {
      name: 'Tahap G2-A1: sessionState baru membawa pendingAdvance; validasi tertutup menolak kombinasi tidak konsisten',
      async run() {
        const m = new WorldManager({ worldId: 'g2-session', seed: 401 });
        const pa = {
          requestId: 'req-60', remainingWorldMinutes: 60, attemptSeq: 2,
          lastCommittedTick: 0, cause: 'PLAYER_ACTIVITY', activityId: 'sleep-1',
        };
        const env = envelopeFromManager(m, { sessionState: { status: 'ACTIVE', remainderNumerator: 7, pendingAdvance: pa } });
        assertDeepEqual(env.sessionState.pendingAdvance, pa);
        assertEqual(validateSnapshotEnvelopeV2(env).valid, true, JSON.stringify(validateSnapshotEnvelopeV2(env).errors));
        // Kombinasi tidak konsisten:
        assertEqual(validateSessionState({ status: 'ACTIVE', remainderNumerator: 0, pendingAdvance: { ...pa, remainingWorldMinutes: 0 } }).valid, false, 'sisa 0 harus null');
        assertEqual(validateSessionState({ status: 'ACTIVE', remainderNumerator: 0, pendingAdvance: { ...pa, remainingWorldMinutes: -3 } }).valid, false);
        assertEqual(validateSessionState({ status: 'ACTIVE', remainderNumerator: 0, pendingAdvance: { ...pa, requestId: '' } }).valid, false);
        assertEqual(validateSessionState({ status: 'ACTIVE', remainderNumerator: 0, pendingAdvance: { ...pa, attemptSeq: 1.5 } }).valid, false);
        assertEqual(validateSessionState({ status: 'ACTIVE', remainderNumerator: 0, pendingAdvance: { ...pa, lastCommittedTick: -1 } }).valid, false);
        assertEqual(validateSessionState({ status: 'ACTIVE', remainderNumerator: 0, pendingAdvance: { ...pa, fieldAsing: 1 } }).valid, false);
        assertEqual(validateSessionState({ status: 'ACTIVE', remainderNumerator: 0, pendingAdvance: null }).valid, true);
      },
    },
    {
      name: 'Tahap G2-A2: envelope lama dua-field tetap termuat; normalisasi jujur pendingAdvance:null tanpa mengarang pending',
      async run() {
        const m = new WorldManager({ worldId: 'g2-session', seed: 402 });
        m.advanceMinutes(42);
        let env = envelopeFromManager(m, { sessionState: { status: 'PAUSED', remainderNumerator: 99, pendingAdvance: null } });
        // Turunkan ke bentuk LAMA persis (tanpa pendingAdvance) + reseal hash.
        env = canonicalClone(env);
        delete env.sessionState.pendingAdvance;
        reseal(env);
        assertEqual(validateSnapshotEnvelopeV2(env).valid, true, JSON.stringify(validateSnapshotEnvelopeV2(env).errors));
        const loaded = loadSnapshotEnvelopeV2(env);
        assertEqual(loaded.manager.getState().currentTime.tick, 42);
        assertDeepEqual(normalizeSessionState(env.sessionState), { status: 'PAUSED', remainderNumerator: 99, pendingAdvance: null });
        assertDeepEqual(normalizeSessionState({ status: 'ACTIVE', remainderNumerator: 3 }), { status: 'ACTIVE', remainderNumerator: 3, pendingAdvance: null });
        assert(SESSION_LIFECYCLE_STATUSES.includes('STOPPED'));
      },
    },
    {
      name: 'Tahap G2-A2b: durable checkpoint menolak konfigurasi tanpa getter tick baseline',
      run() {
        assertThrows(() => createSessionDriver({
          runtime: { advanceWorld() { return { ok: true }; } },
          hostClock: fakeClock(0),
          onSessionCheckpoint: async () => {},
        }), 'getCurrentWorldTick wajib diberikan');
      },
    },
    {
      name: 'Tahap G2-A3: pending dipersistensikan SEBELUM runtime dipanggil (checkpoint tercatat saat runtime masuk)',
      async run() {
        const m = new WorldManager({ worldId: 'g2-session', seed: 403 });
        const clock = fakeClock(0);
        const checkpoints = [];
        let remainingAtRuntimeCall = null;
        const runtime = {
          advanceWorld(req) {
            const last = checkpoints[checkpoints.length - 1];
            remainingAtRuntimeCall = last && last.pendingAdvance ? last.pendingAdvance.remainingWorldMinutes : null;
            return { ok: true, requestedFromTick: 0, committedThroughTick: req.minutes, segmentsCommitted: 1, eventsCommitted: 1, interrupted: false };
          },
        };
        const d = createSessionDriver({
          runtime, hostClock: clock, maxFrameDeltaMs: 600000,
          getCurrentWorldTick: () => m.getState().currentTime.tick,
          onSessionCheckpoint: ss => { checkpoints.push(canonicalClone(ss)); },
        });
        assert(d.start().ok);
        clock.advance(300000); // 60 menit dunia
        const frame = await d.onFrame();
        assertEqual(frame.ok, true, JSON.stringify(frame.error));
        assertEqual(remainingAtRuntimeCall, 60, 'saat runtime dipanggil, checkpoint pending 60 sudah tersimpan');
        assert(checkpoints.length >= 2, 'checkpoint sebelum runtime DAN sesudah commit');
        assertEqual(checkpoints[checkpoints.length - 1].pendingAdvance, null, 'checkpoint terakhir: pending bersih setelah commit penuh');
        assertEqual(d.getSessionState().pendingAdvance, null);
      },
    },
    {
      name: 'Tahap G2-A3b: checkpoint async ditunggu; rejection storage mencegah runtime dipanggil',
      async run() {
        const m = new WorldManager({ worldId: 'g2-session-async', seed: 430 });
        const clock = fakeClock(0);
        let runtimeCalls = 0;
        const d = createSessionDriver({
          runtime: { advanceWorld() { runtimeCalls++; return { ok: true }; } },
          hostClock: clock,
          maxFrameDeltaMs: 600000,
          getCurrentWorldTick: () => m.getState().currentTime.tick,
          onSessionCheckpoint: async ss => {
            assertEqual(ss.pendingAdvance.remainingWorldMinutes, 60);
            await Promise.resolve();
            throw new Error('IndexedDB quota exceeded');
          },
        });
        d.start();
        clock.advance(300000);
        const frame = await d.onFrame();
        assertEqual(frame.ok, false);
        assertEqual(frame.error.code, 'SESSION_PERSIST_FAILED');
        assertEqual(runtimeCalls, 0, 'runtime tidak boleh berjalan sebelum checkpoint durable sukses');
        assertEqual(d.getSessionState().pendingAdvance.remainingWorldMinutes, 60, 'pending tetap ada di memori untuk retry');
      },
    },
    {
      name: 'Tahap G2-A3a: onFrame paralel diserialisasi melintasi checkpoint async dan runtime',
      async run() {
        const clock = fakeClock(0);
        let tick = 0;
        let runtimeCalls = 0;
        let activeRuntime = 0;
        let maxActiveRuntime = 0;
        let releaseFirstCheckpoint;
        const firstCheckpointGate = new Promise(resolve => { releaseFirstCheckpoint = resolve; });
        let pendingCheckpointCount = 0;
        const d = createSessionDriver({
          runtime: {
            advanceWorld(req) {
              runtimeCalls++;
              activeRuntime++;
              maxActiveRuntime = Math.max(maxActiveRuntime, activeRuntime);
              const from = tick;
              tick += req.minutes;
              activeRuntime--;
              return { ok: true, requestedFromTick: from, committedThroughTick: tick };
            },
          },
          hostClock: clock,
          maxFrameDeltaMs: 600000,
          getCurrentWorldTick: () => tick,
          onSessionCheckpoint: async ss => {
            if (ss.pendingAdvance && pendingCheckpointCount++ === 0) await firstCheckpointGate;
          },
        });
        d.start();
        clock.advance(300000);
        const first = d.onFrame();
        await Promise.resolve();
        clock.advance(300000);
        const second = d.onFrame();
        await Promise.resolve();
        assertEqual(runtimeCalls, 0, 'runtime pertama belum boleh jalan sebelum checkpoint async selesai');
        releaseFirstCheckpoint();
        const [f1, f2] = await Promise.all([first, second]);
        assertEqual(f1.ok, true);
        assertEqual(f2.ok, true);
        assertEqual(runtimeCalls, 2, 'dua frame memproses dua segmen terurut');
        assertEqual(maxActiveRuntime, 1, 'runtime tidak pernah tumpang tindih');
        assertEqual(tick, 120);
      },
    },
    {
      name: 'Tahap G2-A3c: baseline tick pending baru memakai tick dunia aktual nonzero saat runtime gagal sebelum commit',
      async run() {
        const m = new WorldManager({ worldId: 'g2-session-baseline', seed: 431 });
        m.advanceMinutes(43650);
        const clock = fakeClock(0);
        const saved = [];
        const d = createSessionDriver({
          runtime: { advanceWorld() { throw new Error('gagal sebelum commit'); } },
          hostClock: clock,
          maxFrameDeltaMs: 600000,
          getCurrentWorldTick: () => m.getState().currentTime.tick,
          onSessionCheckpoint: async ss => { saved.push(canonicalClone(ss)); },
        });
        d.start();
        clock.advance(300000);
        const frame = await d.onFrame();
        assertEqual(frame.ok, false);
        const persisted = saved[saved.length - 1].pendingAdvance;
        assertEqual(persisted.remainingWorldMinutes, 60);
        assertEqual(persisted.lastCommittedTick, 43650);
        const recovered = createSessionDriver({
          runtime: { advanceWorld(req) { return { ok: true, requestedFromTick: 43650, committedThroughTick: 43650 + req.minutes }; } },
          hostClock: fakeClock(0),
          initialState: { pendingAdvance: persisted },
          recoveredWorldTick: 43650,
        });
        assertEqual(recovered.getStatus().pendingWorldMinutes, 60, 'pending 60 tidak boleh hilang saat reload tick 43650');
        assertEqual(recovered.getSessionState().pendingAdvance.lastCommittedTick, 43650);
      },
    },
    {
      name: 'Tahap G2-A4: pending 60 dengan 30 committed pulih sebagai 30 (rekonsiliasi crash) — segmen committed tidak diulang',
      async run() {
        const m = new WorldManager({ worldId: 'g2-session', seed: 404 });
        m.advanceMinutes(30); // dunia terpulihkan pada tick 30
        const ss = {
          status: 'ACTIVE', remainderNumerator: 0,
          pendingAdvance: {
            requestId: 'req-60', remainingWorldMinutes: 60, attemptSeq: 1,
            lastCommittedTick: 0, cause: 'PLAYER_ACTIVITY', activityId: 'sleep-1',
          },
        };
        const env = envelopeFromManager(m, { sessionState: ss });
        const m2 = new WorldManager({ worldId: 'g2-session', seed: 999 });
        restoreEnvelopeIntoManager(m2, env);
        assertEqual(m2.getState().currentTime.tick, 30);
        const calls = [];
        const clock = fakeClock(5000000);
        const runtime = {
          advanceWorld(req) {
            calls.push({ ...req });
            return { ok: true, requestedFromTick: 30, committedThroughTick: 30 + req.minutes, segmentsCommitted: 1, eventsCommitted: 1, interrupted: false };
          },
        };
        const d2 = createSessionDriver({
          runtime, hostClock: clock, maxFrameDeltaMs: 600000,
          initialState: normalizeSessionState(ss),
          recoveredWorldTick: m2.getState().currentTime.tick,
        });
        assertEqual(d2.getStatus().pendingWorldMinutes, 30, 'tersisa 60−30=30 setelah rekonsiliasi');
        assertEqual(d2.getSessionState().pendingAdvance.remainingWorldMinutes, 30);
        assertEqual(d2.getSessionState().pendingAdvance.lastCommittedTick, 30);
        assert(d2.start().ok);
        const frame = await d2.onFrame(); // delta 0 — retry pemulihan murni
        assertEqual(frame.ok, true, JSON.stringify(frame.error));
        assertEqual(calls.length, 1);
        assertEqual(calls[0].minutes, 30, 'hanya sisa belum committed yang diproses — 30 committed tidak diulang');
        assertEqual(calls[0].activityId, 'sleep-1', 'identitas aktivitas pulih bersama pending');
        assertEqual(calls[0].cause, 'PLAYER_ACTIVITY');
        assertEqual(d2.getSessionState().pendingAdvance, null);
      },
    },
    {
      name: 'Tahap G2-A5: crash setelah commit sebelum update pending terpersistensi — frame gagal jujur, retry berikutnya konsisten',
      async run() {
        const m = new WorldManager({ worldId: 'g2-session', seed: 405 });
        const clock = fakeClock(0);
        let checkpointCount = 0;
        let failPostOnce = true;
        const saved = [];
        const runtime = {
          advanceWorld(req) {
            m.advanceMinutes(req.minutes); // dunia host benar-benar commit lewat runtime tiruan
            return { ok: true, requestedFromTick: 0, committedThroughTick: req.minutes, segmentsCommitted: 1, eventsCommitted: 1, interrupted: false };
          },
        };
        const d = createSessionDriver({
          runtime, hostClock: clock, maxFrameDeltaMs: 600000,
          getCurrentWorldTick: () => m.getState().currentTime.tick,
          onSessionCheckpoint: ss => {
            checkpointCount++;
            if (failPostOnce && checkpointCount === 2) throw new Error('crash setelah commit');
            saved.push(canonicalClone(ss));
          },
        });
        assert(d.start().ok);
        clock.advance(300000);
        const f1 = await d.onFrame();
        assertEqual(f1.ok, false, 'persistensi pasca-commit gagal → frame tidak boleh diklaim sukses');
        assertEqual(f1.error.code, 'SESSION_PERSIST_FAILED');
        assertEqual(m.getState().currentTime.tick, 60, 'runtime memang sudah commit di dunia hidup host');
        assertEqual(d.getSessionState().pendingAdvance, null, 'memori driver: pending bersih (akuntansi commit benar)');
        failPostOnce = false;
        // Sesi baru dari envelope terakhir yang BERHASIL tersimpan (pra-runtime:
        // pending 60 @ tick 0) + dunia terpulihkan tick 60 → rekonsiliasi: bersih.
        const preRuntimeSS = saved[saved.length - 1];
        assertEqual(preRuntimeSS.pendingAdvance.remainingWorldMinutes, 60);
        const d2 = createSessionDriver({
          runtime: { advanceWorld() { throw new Error('tidak boleh dipanggil'); } },
          hostClock: fakeClock(0),
          initialState: preRuntimeSS,
          recoveredWorldTick: 60,
        });
        assertEqual(d2.getStatus().pendingWorldMinutes, 0, '60 ter-commit sudah tercermin di dunia — tidak diproses ulang');
        assertEqual(d2.getSessionState().pendingAdvance, null);
      },
    },
    {
      name: 'Tahap G2-A6: kegagalan storage pra-runtime — runtime tidak dipanggil, pending utuh, dunia tidak maju',
      async run() {
        const m = new WorldManager({ worldId: 'g2-session', seed: 406 });
        const clock = fakeClock(0);
        let runtimeCalls = 0;
        const d = createSessionDriver({
          runtime: { advanceWorld() { runtimeCalls++; return { ok: true, requestedFromTick: 0, committedThroughTick: 0, segmentsCommitted: 0, eventsCommitted: 0, interrupted: false }; } },
          hostClock: clock, maxFrameDeltaMs: 600000,
          getCurrentWorldTick: () => m.getState().currentTime.tick,
          onSessionCheckpoint: () => { throw new Error('storage penuh'); },
        });
        assert(d.start().ok);
        clock.advance(60000);
        const frame = await d.onFrame();
        assertEqual(frame.ok, false);
        assertEqual(frame.error.code, 'SESSION_PERSIST_FAILED');
        assertEqual(runtimeCalls, 0, 'tanpa checkpoint tersimpan, runtime tidak boleh dipanggil');
        assertEqual(d.getStatus().pendingWorldMinutes, 12, 'pending tetap pada driver untuk retry nanti');
        assertEqual(m.getState().currentTime.tick, 0);
      },
    },
    {
      name: 'Tahap G2-A7: ambiguous commit (runtime commit lalu throw) — pulih tanpa duplikasi',
      async run() {
        const m = new WorldManager({ worldId: 'g2-session', seed: 407 });
        const clock = fakeClock(0);
        const saved = [];
        let thrown = false;
        const runtime = {
          advanceWorld(req) {
            m.advanceMinutes(30); // commit 30 dari 60, lalu "kecelakaan" ambigu
            if (!thrown) { thrown = true; throw new Error('kecelakaan ambigu setelah commit parsial'); }
            return { ok: true, requestedFromTick: 30, committedThroughTick: 30 + req.minutes, segmentsCommitted: 1, eventsCommitted: 1, interrupted: false };
          },
        };
        const d = createSessionDriver({
          runtime, hostClock: clock, maxFrameDeltaMs: 600000,
          getCurrentWorldTick: () => m.getState().currentTime.tick,
          onSessionCheckpoint: ss => { saved.push(envelopeFromManager(m, { sessionState: canonicalClone(ss) })); },
        });
        assert(d.start().ok);
        clock.advance(300000);
        const f1 = await d.onFrame();
        assertEqual(f1.ok, false, 'exception runtime tidak diklaim sukses');
        assertEqual(m.getState().currentTime.tick, 30);
        const lastEnv = saved[saved.length - 1];
        assert(lastEnv, 'checkpoint best-effort exception path tersimpan');
        assertEqual(lastEnv.sessionState.pendingAdvance.remainingWorldMinutes, 60, 'akuntansi exception mempertahankan seluruh pending');
        assertEqual(lastEnv.savedAtTick, 30, 'envelope terakhir membawa dunia tick 30');
        // Reload + rekonsiliasi → sisa 30, bukan 60 (tidak menggandakan 30 yang sudah commit).
        const d2 = createSessionDriver({
          runtime: { advanceWorld(req) { return { ok: true, requestedFromTick: 30, committedThroughTick: 30 + req.minutes, segmentsCommitted: 1, eventsCommitted: 1, interrupted: false }; } },
          hostClock: fakeClock(0), maxFrameDeltaMs: 600000,
          initialState: normalizeSessionState(lastEnv.sessionState),
          recoveredWorldTick: lastEnv.savedAtTick,
        });
        assertEqual(d2.getStatus().pendingWorldMinutes, 30);
      },
    },
    {
      name: 'Tahap G2-A8: nol tidak memicu pemrosesan; tidak ada offline catch-up; remainder konsisten lintas reload',
      async run() {
        // (a) pending nol → runtime tidak dipanggil.
        const clockA = fakeClock(0);
        let callsA = 0;
        const dA = createSessionDriver({
          runtime: { advanceWorld() { callsA++; return { ok: true, requestedFromTick: 0, committedThroughTick: 0, segmentsCommitted: 0, eventsCommitted: 0, interrupted: false }; } },
          hostClock: clockA,
        });
        assert(dA.start().ok);
        assertEqual((await dA.onFrame()).ok, true);
        assertEqual(callsA, 0);
        // (b) remainder 2500 tersimpan → reload → 2500ms lagi = tepat 1 menit.
        const clockB = fakeClock(0);
        const minutesSeen = [];
        const runtimeB = { advanceWorld(req) { minutesSeen.push(req.minutes); return { ok: true, requestedFromTick: 0, committedThroughTick: req.minutes, segmentsCommitted: 1, eventsCommitted: 1, interrupted: false }; } };
        const dB1 = createSessionDriver({ runtime: runtimeB, hostClock: clockB, maxFrameDeltaMs: 600000 });
        assert(dB1.start().ok);
        clockB.advance(2500);
        await dB1.onFrame();
        assertEqual(dB1.getSessionState().remainderNumerator, 2500);
        assertEqual(minutesSeen.length, 0);
        const dB2 = createSessionDriver({
          runtime: runtimeB, hostClock: fakeClock(100000), maxFrameDeltaMs: 600000,
          initialState: { remainderNumerator: dB1.getSessionState().remainderNumerator },
        });
        assert(dB2.start().ok);
        // host clock melompat jauh (aplikasi tertutup lama) — start() mereset baseline.
        const frame = await dB2.onFrame();
        assertEqual(frame.ok, true);
        assertEqual(minutesSeen.length, 0, 'tidak ada catch-up atas durasi tertutup');
        // (c) dengan pending pulihan 30 + clamp kecil: frame pertama hanya +1 menit clamp, bukan lonjakan offline.
        const seen2 = [];
        const dC = createSessionDriver({
          runtime: { advanceWorld(req) { seen2.push(req.minutes); return { ok: true, requestedFromTick: 0, committedThroughTick: req.minutes, segmentsCommitted: 1, eventsCommitted: 1, interrupted: false }; } },
          hostClock: fakeClock(0), maxFrameDeltaMs: 5000,
          initialState: { pendingAdvance: { requestId: 'req-c', remainingWorldMinutes: 30, attemptSeq: 0, lastCommittedTick: 100, cause: 'HOST_ELAPSED' } },
          recoveredWorldTick: 100,
        });
        assert(dC.start().ok);
        await dC.onFrame();
        assertEqual(seen2[0], 30, 'hanya pending pulihan yang diproses pada frame pertama');
      },
    },
    {
      name: 'Tahap G2-A9: aktivitas pemain tertunda ikut persisten (480) dan pulih dengan activityId yang sama',
      async run() {
        const clock = fakeClock(0);
        const saved = [];
        const failingRuntime = {
          advanceWorld() {
            return { ok: false, requestedFromTick: 0, committedThroughTick: 0, segmentsCommitted: 0, eventsCommitted: 0, interrupted: true, error: { code: 'VALIDATION_G2', message: 'gagal total' } };
          },
        };
        const d1 = createSessionDriver({
          runtime: failingRuntime, hostClock: clock, maxFrameDeltaMs: 60000,
          getCurrentWorldTick: () => 0,
          onSessionCheckpoint: ss => { saved.push(canonicalClone(ss)); },
        });
        assert(d1.start().ok);
        const sleepRequest = { minutes: 480, activityId: 'sleep-480', idempotencyKey: 'sleep-480-key' };
        const res = await d1.advancePlayerActivity(sleepRequest);
        assertEqual(res.ok, false);
        // Retry dengan key yang sama tidak boleh menambah durasi menjadi 960.
        const duplicateRetry = await d1.advancePlayerActivity(sleepRequest);
        assertEqual(duplicateRetry.ok, false);
        assertEqual(d1.getSessionState().pendingAdvance.remainingWorldMinutes, 480);
        // Elapsed baru boleh bergabung, tetapi tidak boleh mengganti cause/activityId.
        clock.advance(5000);
        const elapsedWhilePending = await d1.onFrame();
        assertEqual(elapsedWhilePending.ok, false);
        assertEqual(d1.getSessionState().pendingAdvance.remainingWorldMinutes, 481);
        assertEqual(d1.getSessionState().pendingAdvance.cause, 'PLAYER_ACTIVITY');
        assertEqual(d1.getSessionState().pendingAdvance.activityId, 'sleep-480');
        const last = saved[saved.length - 1];
        assertDeepEqual(last.pendingAdvance, {
          requestId: 'sleep-480-key', remainingWorldMinutes: 481, attemptSeq: 3,
          lastCommittedTick: 0, cause: 'PLAYER_ACTIVITY', activityId: 'sleep-480',
        });
        const calls = [];
        const d2 = createSessionDriver({
          runtime: { advanceWorld(req) { calls.push({ ...req }); return { ok: true, requestedFromTick: 0, committedThroughTick: req.minutes, segmentsCommitted: 1, eventsCommitted: 1, interrupted: false }; } },
          hostClock: fakeClock(0),
          initialState: normalizeSessionState(last),
          recoveredWorldTick: 0,
        });
        assert(d2.start().ok);
        assertEqual((await d2.onFrame()).ok, true);
        assertEqual(calls[0].minutes, 481);
        assertEqual(calls[0].activityId, 'sleep-480');
        assertEqual(calls[0].cause, 'PLAYER_ACTIVITY');
      },
    },
    {
      name: 'Tahap G2-A10: pemulihan tidak konsisten ditolak eksplisit (tick kurang / tanpa recoveredWorldTick)',
      async run() {
        const pa = { requestId: 'req-x', remainingWorldMinutes: 10, attemptSeq: 0, lastCommittedTick: 50, cause: 'HOST_ELAPSED' };
        assertThrows(() => createSessionDriver({
          runtime: { advanceWorld() {} }, hostClock: fakeClock(0),
          initialState: { pendingAdvance: pa },
        }), 'SESSION_RECOVERY_TICK_REQUIRED');
        assertThrows(() => createSessionDriver({
          runtime: { advanceWorld() {} }, hostClock: fakeClock(0),
          initialState: { pendingAdvance: pa }, recoveredWorldTick: 40,
        }), 'SESSION_PENDING_INCONSISTENT');
        // PAUSE/STOP tidak menghapus pending yang sudah diperoleh.
        const clock = fakeClock(0);
        const d = createSessionDriver({
          runtime: { advanceWorld() { return { ok: false, requestedFromTick: 0, committedThroughTick: 0, segmentsCommitted: 0, eventsCommitted: 0, interrupted: true, error: { code: 'X', message: 'x' } }; } },
          hostClock: clock, maxFrameDeltaMs: 600000,
        });
        assert(d.start().ok);
        clock.advance(60000);
        await d.onFrame();
        assertEqual(d.getStatus().pendingWorldMinutes, 12);
        assert((await d.pause()).ok);
        assertEqual(d.getSessionState().pendingAdvance.remainingWorldMinutes, 12, 'pause mempertahankan pending');
        assert(d.resume().ok);
        assert((await d.stop()).ok);
        assertEqual(d.getSessionState().pendingAdvance.remainingWorldMinutes, 12, 'stop mempertahankan pending');
      },
    },
    {
      name: 'Tahap G2-A11: envelope rusak (pending diutak-atik + reseal) ditolak tanpa merusak manager aktif; repository round-trip envelope+session',
      async run() {
        const m = new WorldManager({ worldId: 'g2-session', seed: 411 });
        m.advanceMinutes(9);
        const env = envelopeFromManager(m, {
          sessionState: {
            status: 'ACTIVE', remainderNumerator: 1,
            pendingAdvance: { requestId: 'r1', remainingWorldMinutes: 60, attemptSeq: 0, lastCommittedTick: 0, cause: 'HOST_ELAPSED' },
          },
        });
        const corrupt = canonicalClone(env);
        corrupt.sessionState.pendingAdvance.remainingWorldMinutes = -5;
        reseal(corrupt);
        assertEqual(validateSnapshotEnvelopeV2(corrupt).valid, false, 'pending negatif harus ditolak validasi sesi');
        const active = new WorldManager({ worldId: 'g2-session', seed: 412 });
        active.advanceMinutes(3);
        const hashBefore = computeHash(active.getState());
        assertThrows(() => restoreEnvelopeIntoManager(active, corrupt), 'ENVELOPE_INVALID');
        assertEqual(computeHash(active.getState()), hashBefore, 'manager aktif utuh setelah penolakan');
        // Repository: satu tulis envelope (dunia+session), pulih utuh.
        const db = memoryDb();
        const repo = new WorldRepository(db);
        const src = new WorldManager({ worldId: 'g2-repo', seed: 413 });
        src.advanceMinutes(30);
        const ss = {
          status: 'ACTIVE', remainderNumerator: 12,
          pendingAdvance: { requestId: 'req-repo', remainingWorldMinutes: 60, attemptSeq: 1, lastCommittedTick: 0, cause: 'HOST_ELAPSED' },
        };
        await repo.saveWorld(src, ss);
        const loaded = await repo.loadWorldWithSession('g2-repo');
        assert(loaded !== null);
        assertEqual(loaded.manager.getState().currentTime.tick, 30);
        assertDeepEqual(loaded.sessionState, ss);
        const plain = await repo.loadWorld('g2-repo');
        assertEqual(plain.getState().currentTime.tick, 30, 'loadWorld lama tetap bekerja atas format envelope baru');
      },
    },
    {
      name: 'Tahap G2-A13: captured world+session checkpoint tidak membaca ulang manager setelah antrean',
      async run() {
        const manager = new WorldManager({ worldId: 'g2-captured-checkpoint', seed: 413 });
        manager.advanceMinutes(7);
        const originalTick = manager.getState().currentTime.tick;
        const store = new Map();
        const repo = new WorldRepository({
          async get(key) { return store.get(key); },
          async set(key, value) { await Promise.resolve(); store.set(key, canonicalClone(value)); },
          async delete(key) { store.delete(key); },
        });
        const sessionState = {
          status: 'STOPPED',
          remainderNumerator: 0,
          pendingAdvance: {
            requestId: 'captured-pending',
            remainingWorldMinutes: 60,
            attemptSeq: 0,
            lastCommittedTick: originalTick,
            cause: 'PLAYER_ACTIVITY',
            activityId: 'sleep',
          },
        };
        const captured = repo.captureWorldCheckpoint(manager, sessionState);
        manager.advanceMinutes(11);
        await repo.saveCapturedWorldCheckpoint(captured);
        const restored = await repo.loadSnapshot(manager.worldId);
        assertEqual(restored.savedAtTick, originalTick, 'snapshot memakai tick saat capture, bukan tick saat write antrean');
        assertDeepEqual(restored.sessionState, sessionState, 'sessionState berasal dari checkpoint yang sama');
        assertEqual(manager.getState().currentTime.tick, originalTick + 11, 'manager aktif tetap maju terpisah dari captured snapshot');
      },
    },
  ];
}
