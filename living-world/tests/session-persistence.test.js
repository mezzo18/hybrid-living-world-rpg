// Suite Tahap G-D — persistence SessionDriver (keputusan kontrak:
// pendingWorldMinutes/pendingRequestId tetap sesi-scoped in-memory).
// Blueprint v1.4 §75.1 & §90.1 hanya mewajibkan status + remainderNumerator
// persisten dalam sessionState envelope. Tes reload membuktikan: snapshot
// saat pending ada tetap valid tanpa field pending; pasca-reload pending
// mulai dari nol dan tick == committed terakhir (tanpa catch-up/duplikasi);
// retry setelah reload hanya memajukan request eksplisit baru; snapshot
// lama tetap termuat; envelope rusak ditolak tanpa merusak manager aktif.
import { WorldManager } from '../core/world-manager.js';
import { createSessionDriver } from '../core/session-driver.js';
import {
  createSnapshotEnvelopeV2, envelopeFromManager, loadSnapshotEnvelopeV2,
  restoreEnvelopeIntoManager, validateSnapshotEnvelopeV2, SESSION_STATE_FIELDS,
} from '../persistence/snapshot-envelope.js';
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

function scriptedRuntime(behaviors) {
  const calls = [];
  let index = 0;
  return {
    calls,
    advanceWorld(request) {
      calls.push({ ...request });
      const behavior = behaviors[Math.min(index, behaviors.length - 1)];
      index++;
      return { ...behavior };
    },
  };
}

export function getSessionPersistenceTests() {
  return [
    {
      name: 'Tahap G-D1: sessionState envelope tertutup persis {status, remainderNumerator} — tanpa field pending',
      run() {
        const m = new WorldManager({ worldId: 'tahap-g-session', seed: 201 });
        m.advanceMinutes(10);
        const env = envelopeFromManager(m, { sessionState: { status: 'ACTIVE', remainderNumerator: 123 } });
        assertDeepEqual(Object.keys(env.sessionState).sort(), [...SESSION_STATE_FIELDS].sort());
        assert(!('pendingWorldMinutes' in env.sessionState), 'pending tidak boleh ada di envelope');
        assert(!('pendingRequestId' in env.sessionState), 'pendingRequestId tidak boleh ada di envelope');
        assertEqual(env.sessionState.status, 'ACTIVE');
        assertEqual(env.sessionState.remainderNumerator, 123);
        assertEqual(validateSnapshotEnvelopeV2(env).valid, true, JSON.stringify(validateSnapshotEnvelopeV2(env).errors));
      },
    },
    {
      name: 'Tahap G-D2: snapshot saat pending ada → reload: pending nol, remainder terpulihkan, tick == committed terakhir, tanpa catch-up',
      run() {
        // Manager dunia nyata pada tick 5 (batas committed terakhir).
        const m1 = new WorldManager({ worldId: 'tahap-g-session', seed: 202 });
        m1.advanceMinutes(5);
        // Driver sesi pertama: runtime stub partial-commit 5 dari 12 → pending 7.
        const clock1 = fakeClock(0);
        const runtime1 = scriptedRuntime([
          { ok: false, requestedFromTick: 0, committedThroughTick: 5, segmentsCommitted: 1, eventsCommitted: 1, interrupted: true, error: { code: 'VALIDATION_GD', message: 'gagal di tengah' } },
        ]);
        const d1 = createSessionDriver({ runtime: runtime1, hostClock: clock1, maxFrameDeltaMs: 120000 });
        assert(d1.start().ok);
        clock1.advance(60000);
        const frame = d1.onFrame();
        assertEqual(frame.ok, false);
        assertEqual(frame.pendingWorldMinutes, 7, 'sisa 12-5 pending di sesi lama');
        const status1 = d1.getStatus();
        // Snapshot diambil SAAT pending ada; hanya lifecycle+remainder yang persisten.
        const env = envelopeFromManager(m1, {
          sessionState: { status: status1.status, remainderNumerator: status1.remainderNumerator },
        });
        assertEqual(validateSnapshotEnvelopeV2(env).valid, true);
        // Reload: manager baru dari envelope + driver baru dari sessionState saja.
        const m2 = new WorldManager({ worldId: 'tahap-g-session', seed: 999 });
        const restored = restoreEnvelopeIntoManager(m2, env);
        assertEqual(restored.ok, true);
        assertEqual(m2.getState().currentTime.tick, 5, 'tick reload == committed terakhir, bukan 12 (tanpa catch-up)');
        const clock2 = fakeClock(1000000);
        const committedMarks = [];
        const runtime2 = {
          advanceWorld(req) {
            committedMarks.push({ from: req.requestedFromTick ?? null, minutes: req.minutes, key: req.idempotencyKey });
            return { ok: true, requestedFromTick: 5, committedThroughTick: 5 + req.minutes, segmentsCommitted: 1, eventsCommitted: 1, interrupted: false };
          },
        };
        const d2 = createSessionDriver({
          runtime: runtime2, hostClock: clock2, maxFrameDeltaMs: 120000,
          initialState: { remainderNumerator: env.sessionState.remainderNumerator },
        });
        assertEqual(d2.getStatus().pendingWorldMinutes, 0, 'pending sesi lama TIDAK ikut ke sesi baru (sesi-scoped by design)');
        assertEqual(d2.getStatus().remainderNumerator, status1.remainderNumerator, 'remainder persisten terpulihkan');
        assert(d2.start().ok);
        const idleFrame = d2.onFrame();
        assertEqual(committedMarks.length, 0, 'frame tanpa elapsed tidak memanggil runtime: tidak ada catch-up waktu tertutup/nonaktif');
        assertEqual(idleFrame.pendingWorldMinutes, 0);
        assertEqual(m2.getState().currentTime.tick, 5, 'tick tetap committed terakhir');
      },
    },
    {
      name: 'Tahap G-D3: retry eksplisit setelah reload hanya memajukan request baru sebesar yang diminta ulang — segmen committed tak terulang',
      run() {
        const clock = fakeClock(0);
        const runtime = scriptedRuntime([
          { ok: true, requestedFromTick: 5, committedThroughTick: 12, segmentsCommitted: 1, eventsCommitted: 1, interrupted: false },
        ]);
        const d = createSessionDriver({
          runtime, hostClock: clock, maxFrameDeltaMs: 120000,
          initialState: { remainderNumerator: 0 },
        });
        assert(d.start().ok);
        clock.advance(35000); // 7 menit request EKPLISIT baru pasca-reload
        const frame = d.onFrame();
        assertEqual(frame.ok, true);
        assertEqual(runtime.calls.length, 1);
        assertEqual(runtime.calls[0].minutes, 7, 'hanya request baru (7) yang maju — 5 menit committed sesi lama tidak diulang, total bukan 12');
        assertEqual(frame.pendingWorldMinutes, 0);
      },
    },
    {
      name: 'Tahap G-D4: snapshot lama (sessionState default) tetap termuat persis',
      run() {
        const m1 = new WorldManager({ worldId: 'tahap-g-session', seed: 204 });
        m1.advanceMinutes(42);
        const env = createSnapshotEnvelopeV2(m1.snapshot());
        assertEqual(env.sessionState.status, 'STOPPED');
        const loaded = loadSnapshotEnvelopeV2(env);
        assertEqual(loaded.ok, true);
        assertEqual(loaded.manager.getState().currentTime.tick, 42);
        assertEqual(computeHash(loaded.manager.getState()), computeHash(m1.getState()));
      },
    },
    {
      name: 'Tahap G-D5: envelope rusak (state diutak-atik) ditolak dan manager aktif tidak berubah',
      run() {
        const m1 = new WorldManager({ worldId: 'tahap-g-session', seed: 205 });
        m1.advanceMinutes(9);
        const env = envelopeFromManager(m1);
        const tampered = canonicalClone(env);
        tampered.state.currentTime.tick = 8888;
        assertEqual(validateSnapshotEnvelopeV2(tampered).valid, false, 'envelope terutak-atik harus tidak valid');
        const m2 = new WorldManager({ worldId: 'tahap-g-session', seed: 206 });
        m2.advanceMinutes(3);
        const hashBefore = computeHash(m2.getState());
        assertThrows(() => restoreEnvelopeIntoManager(m2, tampered), 'ENVELOPE_INVALID', 'restore envelope rusak harus ditolak');
        assertEqual(computeHash(m2.getState()), hashBefore, 'manager aktif utuh setelah penolakan');
        assertEqual(m2.getState().currentTime.tick, 3);
      },
    },
  ];
}
