// Suite koreksi audit Pegi Tahap C — B2 SessionDriver & pending world time:
// menit yang diperoleh sesi aktif tidak hilang dan tidak terhitung ganda
// akibat kegagalan runtime; partial commit hanya menyisakan sisa; retry
// memakai idempotency key baru; exception mempertahankan pending; pause/
// stop tidak memproses pending dan tidak menghitung durasi non-aktif.
import { WorldManager } from '../core/world-manager.js';
import { createWorldRuntime } from '../core/world-runtime.js';
import { createSessionDriver } from '../core/session-driver.js';
import { assert, assertDeepEqual, assertEqual } from './assert.js';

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
      if (behavior.throw) {
        const err = new Error(behavior.throw);
        err.code = 'RUNTIME_THROWN_TEST';
        throw err;
      }
      return { ...behavior.result };
    },
  };
}

function okResult(req) {
  return { ok: true, requestedFromTick: 0, committedThroughTick: req.minutes, segmentsCommitted: 1, eventsCommitted: 1, interrupted: false };
}

export function getSessionPendingTests() {
  return [
    {
      name: 'Koreksi C1: frame normal berhasil — pending nol, satu panggilan HOST_ELAPSED',
      async run() {
        const clock = fakeClock(0);
        const calls = [];
        const runtime = { advanceWorld(req) { calls.push({ ...req }); return okResult(req); } };
        const d = createSessionDriver({ runtime, hostClock: clock, maxFrameDeltaMs: 60000 });
        assert(d.start().ok);
        clock.advance(5000);
        const frame = await d.onFrame();
        assertEqual(frame.ok, true);
        assertEqual(frame.pendingWorldMinutes, 0);
        assertEqual(calls.length, 1);
        assertEqual(calls[0].minutes, 1);
        assertEqual(calls[0].cause, 'HOST_ELAPSED');
        assertEqual(d.getStatus().pendingWorldMinutes, 0);
      },
    },
    {
      name: 'Koreksi C2: gagal sebelum segmen commit apa pun → seluruh menit tetap pending; retry key baru mengirim sisa yang sama',
      async run() {
        const clock = fakeClock(0);
        const runtime = scriptedRuntime([
          { result: { ok: false, requestedFromTick: 0, committedThroughTick: 0, segmentsCommitted: 0, eventsCommitted: 0, interrupted: true, error: { code: 'VALIDATION_X', message: 'gagal total' } } },
          { result: { ok: true, requestedFromTick: 0, committedThroughTick: 1, segmentsCommitted: 1, eventsCommitted: 1, interrupted: false } },
        ]);
        const d = createSessionDriver({ runtime, hostClock: clock, maxFrameDeltaMs: 60000 });
        assert(d.start().ok);
        clock.advance(5000);
        const f1 = await d.onFrame();
        assertEqual(f1.ok, false, 'frame tidak boleh diklaim sukses bila runtime gagal');
        assertEqual(f1.pendingWorldMinutes, 1, 'seluruh menit tetap pending');
        assertEqual(f1.committedMinutes, 0);
        const f2 = await d.onFrame();
        assertEqual(f2.ok, true);
        assertEqual(f2.pendingWorldMinutes, 0);
        assertEqual(runtime.calls.length, 2);
        assertEqual(runtime.calls[1].minutes, 1, 'retry mengirim sisa penuh karena belum ada commit');
        assert(runtime.calls[1].idempotencyKey !== runtime.calls[0].idempotencyKey,
          'retry wajib memakai idempotency key baru: ' + runtime.calls[0].idempotencyKey + ' vs ' + runtime.calls[1].idempotencyKey);
        assert(runtime.calls[1].idempotencyKey.includes('dari-0'),
          'retry key mengidentifikasi boundary committed terakhir: ' + runtime.calls[1].idempotencyKey);
      },
    },
    {
      name: 'Koreksi C3: partial commit 5 dari 12 menit → pending hanya 7; retry tidak mengulang menit committed',
      async run() {
        const clock = fakeClock(0);
        const runtime = scriptedRuntime([
          { result: { ok: false, requestedFromTick: 100, committedThroughTick: 105, segmentsCommitted: 1, eventsCommitted: 3, interrupted: true, error: { code: 'VALIDATION_Y', message: 'gagal di segmen kedua' } } },
          { result: { ok: true, requestedFromTick: 105, committedThroughTick: 112, segmentsCommitted: 1, eventsCommitted: 2, interrupted: false } },
        ]);
        const d = createSessionDriver({ runtime, hostClock: clock, maxFrameDeltaMs: 120000 });
        assert(d.start().ok);
        clock.advance(60000);
        const f1 = await d.onFrame();
        assertEqual(runtime.calls[0].minutes, 12);
        assertEqual(f1.ok, false);
        assertEqual(f1.committedMinutes, 5, 'committedMinutes = committedThroughTick - requestedFromTick');
        assertEqual(f1.pendingWorldMinutes, 7, 'pending hanya sisa 12-5');
        const f2 = await d.onFrame();
        assertEqual(f2.ok, true);
        assertEqual(runtime.calls[1].minutes, 7, 'retry hanya mengirim sisa 7, bukan 12 penuh (tidak menggandakan waktu)');
        assert(runtime.calls[1].idempotencyKey.includes('sisa-7') && runtime.calls[1].idempotencyKey.includes('dari-105'),
          'retry key mengidentifikasi sisa + boundary committed: ' + runtime.calls[1].idempotencyKey);
        assertEqual(d.getStatus().pendingWorldMinutes, 0);
        assertEqual(d.getStatus().pendingRequestId, null);
      },
    },
    {
      name: 'Koreksi C4: runtime melempar exception → pending tidak hilang, frame gagal; retry sukses',
      async run() {
        const clock = fakeClock(0);
        const runtime = scriptedRuntime([
          { throw: 'runtime meledak' },
          { result: { ok: true, requestedFromTick: 0, committedThroughTick: 2, segmentsCommitted: 1, eventsCommitted: 1, interrupted: false } },
        ]);
        const d = createSessionDriver({ runtime, hostClock: clock, maxFrameDeltaMs: 60000 });
        assert(d.start().ok);
        clock.advance(10000);
        const f1 = await d.onFrame();
        assertEqual(f1.ok, false);
        assertEqual(f1.pendingWorldMinutes, 2, 'exception tidak menghilangkan pending');
        assertEqual(d.getStatus().pendingWorldMinutes, 2);
        const f2 = await d.onFrame();
        assertEqual(f2.ok, true);
        assertEqual(runtime.calls[1].minutes, 2);
        assertEqual(f2.pendingWorldMinutes, 0);
      },
    },
    {
      name: 'Koreksi C5: pause tidak memproses pending & tidak menambah menit; resume tidak menghitung durasi pause; stop mempertahankan pending tercatat',
      async run() {
        const clock = fakeClock(0);
        const runtime = scriptedRuntime([
          { result: { ok: false, requestedFromTick: 0, committedThroughTick: 0, segmentsCommitted: 0, eventsCommitted: 0, interrupted: true, error: { code: 'VALIDATION_Z', message: 'gagal' } } },
          { result: { ok: true, requestedFromTick: 0, committedThroughTick: 1, segmentsCommitted: 1, eventsCommitted: 1, interrupted: false } },
        ]);
        const d = createSessionDriver({ runtime, hostClock: clock, maxFrameDeltaMs: 60000 });
        assert(d.start().ok);
        clock.advance(5000);
        assertEqual((await d.onFrame()).pendingWorldMinutes, 1);
        assert((await d.pause()).ok);
        clock.advance(600000);
        const pausedFrame = await d.onFrame();
        assertEqual(pausedFrame.ok, false);
        assertEqual(runtime.calls.length, 1, 'pending tidak diproses selama PAUSED');
        assertEqual(d.getStatus().pendingWorldMinutes, 1, 'pending tersimpan eksplisit selama pause');
        assert(d.resume().ok);
        const f = await d.onFrame();
        assertEqual(f.ok, true);
        assertEqual(runtime.calls.length, 2);
        assertEqual(runtime.calls[1].minutes, 1, 'durasi pause 600 detik tidak ikut terhitung (hanya pending lama)');
        // Stop: tidak ada catch-up offline.
        assert((await d.stop()).ok);
        clock.advance(600000);
        const stoppedFrame = await d.onFrame();
        assertEqual(stoppedFrame.ok, false);
        assertEqual(runtime.calls.length, 2, 'tidak ada advance setelah STOPPED');
      },
    },
    {
      name: 'Koreksi C6: banyak frame kecil == satu frame besar untuk elapsed aktif sama (tanpa clamp); remainder selalu dalam [0, denominator)',
      async run() {
        async function totalFor(frameMsList) {
          const clock = fakeClock(0);
          let total = 0;
          const runtime = { advanceWorld(req) { total += req.minutes; return okResult(req); } };
          const d = createSessionDriver({ runtime, hostClock: clock, maxFrameDeltaMs: 600000 });
          assert(d.start().ok);
          for (const ms of frameMsList) {
            clock.advance(ms);
            const f = await d.onFrame();
            assert(f.ok);
            const r = d.getStatus().remainderNumerator;
            assert(r >= 0 && r < 5000, 'remainder dalam rentang, dapat: ' + r);
          }
          return { total, remainder: d.getStatus().remainderNumerator, pending: d.getStatus().pendingWorldMinutes };
        }
        const big = await totalFor([60000]);
        const small = await totalFor(Array(12).fill(5000));
        const tiny = await totalFor(Array(60000).fill(1));
        assertEqual(big.total, 12);
        assertEqual(small.total, 12);
        assertEqual(tiny.total, 12, '60000 frame 1ms = tepat 12 menit melalui jalur pending');
        assertEqual(tiny.remainder, 0);
        assertEqual(tiny.pending, 0);
      },
    },
    {
      name: 'Koreksi C7: integrasi runtime asli — segmen 1 commit, segmen 2 gagal: pending = sisa menit, retry tidak mengulang segmen committed (marker unik)',
      async run() {
        const w = new WorldManager({ worldId: 'koreksi-c-village', seed: 3141 });
        let armed = true;
        const handler = {
          systemId: 'world-core',
          cadence: { periodTicks: 60 },
          executeProposal(readView, input) {
            if (armed && input.boundaryTick === 120) {
              const err = new Error('VALIDATION_C2');
              err.code = 'VALIDATION_C2';
              throw err;
            }
            return {
              patches: [],
              events: [{
                type: 'STEPPING_MARKER', payload: { boundaryTick: input.boundaryTick },
                targetIds: [], effects: [{ system: 'world-core', description: 'marker' }],
              }],
              taskOutcomes: input.tasks.map(t => ({ taskId: t.taskId, outcome: 'completed' })),
            };
          },
        };
        const rt = createWorldRuntime({ manager: w, handlers: [handler] });
        const clock = fakeClock(0);
        const d = createSessionDriver({ runtime: rt, hostClock: clock, maxFrameDeltaMs: 700000 });
        assert(d.start().ok);
        clock.advance(605000); // 605000ms aktif / 5000 = tepat 121 menit dunia, tanpa clamp
        const f1 = await d.onFrame();
        assertEqual(f1.ok, false, 'frame harus gagal parsial');
        assertEqual(f1.committedMinutes, 60, 'segmen pertama (60) committed sebelum kegagalan di 120');
        assertEqual(f1.pendingWorldMinutes, 61, 'sisa 121-60 tetap pending');
        assertEqual(w.getState().currentTime.tick, 60);
        armed = false;
        const f2 = await d.onFrame();
        assertEqual(f2.ok, true, JSON.stringify(f2.error));
        assertEqual(w.getState().currentTime.tick, 121, 'retry hanya sisa menit, total tepat 121 tanpa ganda');
        assertDeepEqual(
          w.getState().eventLog.filter(e => e.type === 'STEPPING_MARKER').map(e => e.payload.boundaryTick),
          [60, 120],
          'marker segmen committed tidak terduplikasi',
        );
      },
    },
  ];
}
