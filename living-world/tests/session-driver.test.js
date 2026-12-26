// Suite B2 SessionDriver (Blueprint v1.4 §75.1): konversi rasional
// integer tanpa float, clamp frame + diagnostik, lifecycle transitions
// (invalid → hasil gagal tanpa throw), pause menghapus baseline (nol
// catch-up offline), advancePlayerActivity meneruskan cause PLAYER_ACTIVITY
// ke runtime dan ditolak saat PAUSED/STOPPED.
import {
  createSessionDriver,
  computeFrameMinutes,
  SESSION_DEFAULT_NUMERATOR,
  SESSION_DEFAULT_DENOMINATOR,
} from '../core/session-driver.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function fakeClock(start = 0) {
  let now = start;
  return {
    nowMs: () => now,
    advance(ms) { now += ms; return now; },
    set(ms) { now = ms; },
  };
}

function fakeRuntime() {
  const calls = [];
  return {
    calls,
    advanceWorld(request) {
      calls.push({ ...request });
      return { ok: true, committedThroughTick: request.minutes * 60, minutes: request.minutes };
    },
  };
}

function driverWith(clock, runtime, over = {}) {
  return createSessionDriver({ runtime, hostClock: clock, ...over });
}

export function getSessionDriverTests() {
  return [
    {
      name: 'B2 §75.1 computeFrameMinutes: konversi rasional default 1/5000 (12×) tanpa float',
      async run() {
        assertEqual(SESSION_DEFAULT_NUMERATOR, 1);
        assertEqual(SESSION_DEFAULT_DENOMINATOR, 5000);
        let f = computeFrameMinutes({ rawElapsedMs: 5000, remainderNumerator: 0, numerator: 1, denominator: 5000, maxFrameDeltaMs: 60000 });
        assertDeepEqual([f.deltaMinutes, f.remainderNumerator], [1, 0]);
        f = computeFrameMinutes({ rawElapsedMs: 2500, remainderNumerator: 0, numerator: 1, denominator: 5000, maxFrameDeltaMs: 60000 });
        assertDeepEqual([f.deltaMinutes, f.remainderNumerator], [0, 2500], 'remainder dibawa');
        f = computeFrameMinutes({ rawElapsedMs: 2500, remainderNumerator: f.remainderNumerator, numerator: 1, denominator: 5000, maxFrameDeltaMs: 60000 });
        assertDeepEqual([f.deltaMinutes, f.remainderNumerator], [1, 0], '2500+2500 = tepat 1 menit');
        assertThrows(() => computeFrameMinutes({ rawElapsedMs: 1.5, remainderNumerator: 0, numerator: 1, denominator: 5000, maxFrameDeltaMs: 10 }), 'safe integer');
        assertThrows(() => computeFrameMinutes({ rawElapsedMs: 1, remainderNumerator: -1, numerator: 1, denominator: 5000, maxFrameDeltaMs: 10 }), 'remainderNumerator wajib');
      },
    },
    {
      name: 'B2 §75.1 dua frame 2500ms menembus tepat satu advanceWorld HOST_ELAPSED',
      async run() {
        const clock = fakeClock(1000);
        const runtime = fakeRuntime();
        const d = driverWith(clock, runtime, { maxFrameDeltaMs: 60000 });
        assert(d.start().ok);
        clock.advance(2500);
        let frame = await d.onFrame();
        assertDeepEqual([frame.deltaMinutes, frame.remainderNumerator], [0, 2500]);
        assertEqual(runtime.calls.length, 0, 'delta 0 tidak memanggil runtime');
        clock.advance(2500);
        frame = await d.onFrame();
        assertDeepEqual([frame.deltaMinutes, frame.remainderNumerator], [1, 0]);
        assertEqual(runtime.calls.length, 1);
        assertEqual(runtime.calls[0].cause, 'HOST_ELAPSED');
        assertEqual(runtime.calls[0].minutes, 1);
        assertEqual(runtime.calls[0].idempotencyKey, 'session-frame-1');
      },
    },
    {
      name: 'B2 §75.1 akumulasi 60000 frame 1ms = tepat 12 menit (tanpa drift float)',
      async run() {
        const clock = fakeClock(0);
        const runtime = fakeRuntime();
        const d = driverWith(clock, runtime, { maxFrameDeltaMs: 60000 });
        d.start();
        let total = 0;
        for (let i = 0; i < 60000; i++) {
          clock.advance(1);
          total += (await d.onFrame()).deltaMinutes;
        }
        assertEqual(total, 12, 'satu menit nyata pada 12× = 12 menit dunia');
        assertEqual(d.getStatus().remainderNumerator, 0);
        assertEqual(runtime.calls.reduce((a, c) => a + c.minutes, 0), 12);
      },
    },
    {
      name: 'B2 §75.1 frame clamp: elapsed berlebih dibuang + diagnostik SESSION_FRAME_CLAMPED',
      async run() {
        const clock = fakeClock(0);
        const runtime = fakeRuntime();
        const d = driverWith(clock, runtime, {
          worldMinutesPerRealMsNumerator: 1, worldMinutesPerRealMsDenominator: 1000, maxFrameDeltaMs: 1000,
        });
        d.start();
        clock.advance(60000); // suspend 60 detik nyata
        const frame = await d.onFrame();
        assertEqual(frame.clamped, true);
        assertEqual(frame.elapsedMs, 1000, 'kelebihan dibuang, bukan catch-up');
        assertEqual(frame.deltaMinutes, 1);
        const status = d.getStatus();
        assertEqual(status.diagnostics.length, 1);
        assertEqual(status.diagnostics[0].code, 'SESSION_FRAME_CLAMPED');
        assertEqual(status.diagnostics[0].rawElapsedMs, 60000);
        // Baseline sudah bergerak ke sekarang: frame berikut kecil normal.
        clock.advance(1000);
        const next = await d.onFrame();
        assertEqual(next.clamped, false);
        assertEqual(next.deltaMinutes, 1);
      },
    },
    {
      name: 'B2 §75.1 clock mundur menghasilkan elapsed 0 (clamp bawah), bukan negatif',
      async run() {
        const clock = fakeClock(10000);
        const runtime = fakeRuntime();
        const d = driverWith(clock, runtime, {});
        d.start();
        clock.set(4000); // host clock mundur (harusnya tidak terjadi pada monotonic, tetap aman)
        const frame = await d.onFrame();
        assertEqual(frame.ok, true);
        assertEqual(frame.elapsedMs, 0);
        assertEqual(frame.deltaMinutes, 0);
      },
    },
    {
      name: 'B2 §75.1 lifecycle: transisi tidak sah → SESSION_INVALID_TRANSITION tanpa throw; stop idempotent',
      async run() {
        const clock = fakeClock(0);
        const d = driverWith(clock, fakeRuntime(), {});
        const inv = r => { assertEqual(r.ok, false); assertEqual(r.error.code, 'SESSION_INVALID_TRANSITION'); };
        inv(await d.pause()); // dari STOPPED
        inv(d.resume()); // dari STOPPED
        inv(await d.onFrame()); // dari STOPPED
        assertEqual((await d.stop()).ok, true, 'stop dari STOPPED idempotent');
        assert(d.start().ok);
        inv(d.start()); // start saat ACTIVE
        inv(d.resume()); // resume saat ACTIVE
        assert((await d.pause()).ok);
        inv(await d.pause()); // pause saat PAUSED
        inv(d.start()); // start saat PAUSED
        assert(d.resume().ok);
        assert((await d.stop()).ok);
        assert((await d.stop()).ok, 'stop kedua tetap ok');
        assertEqual(d.getStatus().status, 'STOPPED');
      },
    },
    {
      name: 'B2 §75.1 pause menghapus baseline: waktu selama pause/offline tidak pernah terhitung',
      async run() {
        const clock = fakeClock(0);
        const runtime = fakeRuntime();
        const d = driverWith(clock, runtime, { maxFrameDeltaMs: 3600000 });
        d.start();
        clock.advance(5000);
        await d.onFrame();
        assertEqual(runtime.calls.length, 1);
        await d.pause();
        clock.advance(10 * 60 * 1000); // "offline" 10 menit nyata
        assertEqual((await d.onFrame()).ok, false, 'frame saat PAUSED ditolak');
        assert(d.resume().ok);
        clock.advance(5000);
        const frame = await d.onFrame();
        assertEqual(frame.deltaMinutes, 1, 'hanya 5000ms pasca-resume yang terhitung, bukan jeda pause');
        assertEqual(runtime.calls.length, 2);
      },
    },
    {
      name: 'B2 §75.1 advancePlayerActivity tidur 480: diteruskan utuh sebagai PLAYER_ACTIVITY',
      async run() {
        const clock = fakeClock(0);
        const runtime = fakeRuntime();
        const d = driverWith(clock, runtime, {});
        d.start();
        const res = await d.advancePlayerActivity({ minutes: 480, activityId: 'sleep', idempotencyKey: 'sleep-1' });
        assertEqual(res.ok, true);
        assertDeepEqual(runtime.calls[0],
          { minutes: 480, cause: 'PLAYER_ACTIVITY', activityId: 'sleep', idempotencyKey: 'sleep-1' });
      },
    },
    {
      name: 'B2 §75.1 advancePlayerActivity ditolak saat PAUSED/STOPPED tanpa memanggil runtime; argumen buruk throw',
      async run() {
        const clock = fakeClock(0);
        const runtime = fakeRuntime();
        const d = driverWith(clock, runtime, {});
        let res = await d.advancePlayerActivity({ minutes: 60, activityId: 'sleep', idempotencyKey: 'x1' });
        assertEqual(res.ok, false);
        assertEqual(res.error.code, 'SESSION_STOPPED');
        d.start();
        await d.pause();
        res = await d.advancePlayerActivity({ minutes: 60, activityId: 'sleep', idempotencyKey: 'x2' });
        assertEqual(res.error.code, 'SESSION_PAUSED');
        assertEqual(runtime.calls.length, 0);
        d.resume();
        assertThrows(() => d.advancePlayerActivity({ minutes: 0, activityId: 'sleep', idempotencyKey: 'x3' }), 'minutes wajib');
        assertThrows(() => d.advancePlayerActivity({ minutes: 1.5, activityId: 'sleep', idempotencyKey: 'x3' }), 'minutes wajib');
        assertThrows(() => d.advancePlayerActivity({ minutes: 60, activityId: '', idempotencyKey: 'x3' }), 'activityId wajib');
        assertThrows(() => d.advancePlayerActivity({ minutes: 60, activityId: 'sleep' }), 'idempotencyKey wajib');
        assertThrows(() => d.advancePlayerActivity({ minutes: 60, activityId: 'sleep', idempotencyKey: 'x3', liar: 1 }), 'field tidak dikenal');
      },
    },
    {
      name: 'B2 §75.1 initialState remainder dipulihkan (session snapshot) dan divalidasi',
      async run() {
        const clock = fakeClock(0);
        const runtime = fakeRuntime();
        const d = driverWith(clock, runtime, { initialState: { remainderNumerator: 4999 } });
        assertEqual(d.getStatus().remainderNumerator, 4999);
        d.start();
        clock.advance(1);
        const frame = await d.onFrame();
        assertEqual(frame.deltaMinutes, 1, '4999 + 1ms genap menjadi satu menit dunia');
        assertThrows(() => driverWith(fakeClock(0), fakeRuntime(), { initialState: { remainderNumerator: 5000 } }),
          'remainderNumerator harus integer');
        assertThrows(() => driverWith(fakeClock(0), fakeRuntime(), { initialState: { remainderNumerator: -1 } }),
          'remainderNumerator harus integer');
      },
    },
    {
      name: 'B2 §75.1 konstruktor menolak runtime/hostClock/rasio tidak valid; getStatus clone terisolasi',
      async run() {
        assertThrows(() => createSessionDriver({ hostClock: fakeClock() }), 'advanceWorld');
        assertThrows(() => createSessionDriver({ runtime: fakeRuntime() }), 'nowMs');
        assertThrows(() => driverWith(fakeClock(), fakeRuntime(), { worldMinutesPerRealMsDenominator: 0 }), 'positive safe integer');
        assertThrows(() => driverWith(fakeClock(), fakeRuntime(), { worldMinutesPerRealMsNumerator: 1.5 }), 'positive safe integer');
        assertThrows(() => driverWith(fakeClock(), fakeRuntime(), { maxFrameDeltaMs: -5 }), 'positive safe integer');
        const d = driverWith(fakeClock(0), fakeRuntime(), {});
        const status = d.getStatus();
        status.diagnostics.push({ code: 'PALSU' });
        status.config.maxFrameDeltaMs = 1;
        assertEqual(d.getStatus().diagnostics.length, 0, 'status clone tidak memengaruhi driver');
        assertEqual(d.getStatus().config.maxFrameDeltaMs, 1000);
      },
    },
    {
      name: 'B2 §75.1 onFrame saat ACTIVE tanpa delta tidak memanggil runtime (nol menit = nol advance)',
      async run() {
        const clock = fakeClock(0);
        const runtime = fakeRuntime();
        const d = driverWith(clock, runtime, {});
        d.start();
        clock.advance(100);
        const frame = await d.onFrame();
        assertEqual(frame.ok, true);
        assertEqual(frame.deltaMinutes, 0);
        assertEqual(frame.result, null);
        assertEqual(runtime.calls.length, 0);
      },
    },
    {
      name: 'Tahap G2-A12: pause menunggu frame/checkpoint yang sedang berjalan sebelum menyatakan PAUSED',
      async run() {
        const clock = fakeClock(0);
        const runtime = fakeRuntime();
        let releaseCheckpoint;
        let checkpointEntered;
        const entered = new Promise(resolve => { checkpointEntered = resolve; });
        const gate = new Promise(resolve => { releaseCheckpoint = resolve; });
        let checkpointCalls = 0;
        const d = driverWith(clock, runtime, {
          maxFrameDeltaMs: 60000,
          getCurrentWorldTick: () => 0,
          onSessionCheckpoint: async () => {
            checkpointCalls += 1;
            if (checkpointCalls === 1) {
              checkpointEntered();
              await gate;
            }
          },
        });
        d.start();
        clock.advance(5000);
        const framePromise = d.onFrame();
        await entered;
        let pauseResolved = false;
        const pausePromise = d.pause().then(result => { pauseResolved = true; return result; });
        await Promise.resolve();
        assertEqual(pauseResolved, false, 'pause tidak boleh mengklaim selesai sebelum frame tertunda');
        releaseCheckpoint();
        const frame = await framePromise;
        const paused = await pausePromise;
        assertEqual(frame.ok, true);
        assertEqual(paused.ok, true);
        assertEqual(d.getStatus().status, 'PAUSED');
        assertEqual(runtime.calls.length, 1, 'frame yang sudah dimulai selesai sebelum pause; tidak ada runtime setelah pause resolve');
        const blocked = await d.onFrame();
        assertEqual(blocked.ok, false);
        assertEqual(runtime.calls.length, 1);
      },
    },
  ];
}
