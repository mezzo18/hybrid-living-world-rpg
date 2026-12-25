// SessionDriver (Blueprint v1.4 §75.1, batch B2): adapter host-clock →
// WorldRuntime. Domain TIDAK PERNAH membaca waktu komputer: satu-satunya
// sumber "sekarang" adalah hostClock.nowMs() milik adapter. Konversi
// real-ms → world-minutes memakai aritmetika rasional integer
// (numerator/denominator + remainder persisten sesi); tidak ada akumulasi
// float. Pause/stop membersihkan frame baseline sehingga durasi
// paused/offline tidak pernah dihitung (tidak ada catch-up).
import { canonicalClone } from '../shared/utilities/stable-stringify.js';

/** Rasio default: 1 world-minute per 5000 real-ms (= 12×: 1 menit nyata = 12 menit dunia). */
export const SESSION_DEFAULT_NUMERATOR = 1;
export const SESSION_DEFAULT_DENOMINATOR = 5000;
export const SESSION_DEFAULT_MAX_FRAME_DELTA_MS = 1000;
/** Batas diagnostik clamp yang dipertahankan driver (terbaru dipertahankan). */
export const SESSION_MAX_DIAGNOSTICS = 10000;

export const SESSION_STATUSES = Object.freeze(['STOPPED', 'ACTIVE', 'PAUSED']);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function assertPositiveSafeInt(value, field, fnName) {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new TypeError(fnName + ': ' + field + ' wajib positive safe integer');
  }
  return value;
}

/**
 * Konversi satu frame secara murni (§75.1):
 * elapsed = clamp(rawElapsed, 0, maxFrameDeltaMs);
 * total = elapsed*numerator + remainder;
 * deltaMinutes = floor(total/denominator); remainder' = total % denominator.
 * @returns {{elapsedMs:number, clamped:boolean, deltaMinutes:number, remainderNumerator:number}}
 */
export function computeFrameMinutes({ rawElapsedMs, remainderNumerator, numerator, denominator, maxFrameDeltaMs }) {
  if (!Number.isSafeInteger(rawElapsedMs)) throw new TypeError('computeFrameMinutes: rawElapsedMs wajib safe integer');
  if (!Number.isSafeInteger(remainderNumerator) || remainderNumerator < 0) {
    throw new TypeError('computeFrameMinutes: remainderNumerator wajib integer >= 0');
  }
  assertPositiveSafeInt(numerator, 'numerator', 'computeFrameMinutes');
  assertPositiveSafeInt(denominator, 'denominator', 'computeFrameMinutes');
  assertPositiveSafeInt(maxFrameDeltaMs, 'maxFrameDeltaMs', 'computeFrameMinutes');
  const clamped = rawElapsedMs > maxFrameDeltaMs;
  const elapsedMs = rawElapsedMs < 0 ? 0 : Math.min(rawElapsedMs, maxFrameDeltaMs);
  const total = elapsedMs * numerator + remainderNumerator;
  const deltaMinutes = Math.floor(total / denominator);
  return {
    elapsedMs,
    clamped,
    deltaMinutes,
    remainderNumerator: total % denominator,
  };
}

function invalidTransition(from, action) {
  return {
    ok: false,
    error: {
      code: 'SESSION_INVALID_TRANSITION',
      message: action + ' tidak sah dari status ' + from,
      from,
      action,
    },
  };
}

/**
 * Buat SessionDriver. Opsi:
 * {runtime (wajib, dengan advanceWorld(request)), hostClock (wajib,
 *  nowMs()), worldMinutesPerRealMsNumerator=1, worldMinutesPerRealMsDenominator=5000,
 *  maxFrameDeltaMs=1000, initialState?: {remainderNumerator}}
 * Transisi lifecycle tidak pernah throw (hasil {ok:false,...}); argumen
 * salah tipe pada konstruktor/advancePlayerActivity throw TypeError.
 */
export function createSessionDriver(options = {}) {
  const fn = 'createSessionDriver';
  if (!isPlainObject(options)) throw new TypeError(fn + ': options wajib berupa objek');
  const {
    runtime,
    hostClock,
    worldMinutesPerRealMsNumerator = SESSION_DEFAULT_NUMERATOR,
    worldMinutesPerRealMsDenominator = SESSION_DEFAULT_DENOMINATOR,
    maxFrameDeltaMs = SESSION_DEFAULT_MAX_FRAME_DELTA_MS,
    initialState = null,
  } = options;
  if (!runtime || typeof runtime.advanceWorld !== 'function') {
    throw new TypeError(fn + ': runtime wajib menyediakan advanceWorld(request)');
  }
  if (!hostClock || typeof hostClock.nowMs !== 'function') {
    throw new TypeError(fn + ': hostClock wajib menyediakan nowMs() monotonic');
  }
  assertPositiveSafeInt(worldMinutesPerRealMsNumerator, 'worldMinutesPerRealMsNumerator', fn);
  assertPositiveSafeInt(worldMinutesPerRealMsDenominator, 'worldMinutesPerRealMsDenominator', fn);
  assertPositiveSafeInt(maxFrameDeltaMs, 'maxFrameDeltaMs', fn);
  let remainderNumerator = 0;
  let pendingWorldMinutes = 0;
  let pendingRequestId = null;
  let pendingAttemptSeq = 0;
  let pendingLastCommittedTick = null;
  if (initialState !== null && initialState !== undefined) {
    if (!isPlainObject(initialState)) throw new TypeError(fn + ': initialState wajib berupa objek {remainderNumerator, pendingWorldMinutes?, pendingRequestId?}');
    for (const key of Object.keys(initialState)) {
      if (!['remainderNumerator', 'pendingWorldMinutes', 'pendingRequestId'].includes(key)) throw new TypeError(fn + ': field initialState tidak dikenal: ' + key);
    }
    if (initialState.remainderNumerator !== undefined) {
      const r = initialState.remainderNumerator;
      if (!Number.isSafeInteger(r) || r < 0 || r >= worldMinutesPerRealMsDenominator) {
        throw new RangeError(fn + ': initialState.remainderNumerator harus integer 0 <= r < denominator');
      }
      remainderNumerator = r;
    }
    if (initialState.pendingWorldMinutes !== undefined) {
      const p = initialState.pendingWorldMinutes;
      if (!Number.isSafeInteger(p) || p < 0) {
        throw new RangeError(fn + ': initialState.pendingWorldMinutes harus integer >= 0');
      }
      pendingWorldMinutes = p;
    }
    if (initialState.pendingRequestId !== undefined) {
      if (initialState.pendingRequestId !== null && !isNonEmptyString(initialState.pendingRequestId)) {
        throw new TypeError(fn + ': initialState.pendingRequestId wajib string tidak kosong atau null');
      }
      pendingRequestId = initialState.pendingRequestId;
    }
  }

  let status = 'STOPPED';
  let lastNowMs = null;
  let frameSeq = 0;
  const diagnostics = [];

  function nowMsChecked() {
    const now = hostClock.nowMs();
    if (!Number.isSafeInteger(now)) {
      throw new TypeError(fn + ': hostClock.nowMs() wajib mengembalikan safe integer (monotonic)');
    }
    return now;
  }

  // Koreksi audit Pegi Tahap C (§5.2): pending world-time accumulator.
  // Menit yang sudah dihitung sesi aktif TIDAK PERNAH hilang atau terhitung
  // ganda: hanya sisa yang belum committed yang bertahan sebagai pending,
  // dan retry memakai idempotency key BARU yang mengidentifikasi sisa +
  // boundary committed terakhir (bukan key lama dengan payload berubah).
  function committedMinutesFromResult(result, requestedMinutes) {
    if (!result) return 0;
    if (result.ok === true) return requestedMinutes;
    const from = result.requestedFromTick;
    const through = result.committedThroughTick;
    if (Number.isSafeInteger(from) && Number.isSafeInteger(through)) {
      return Math.max(0, Math.min(requestedMinutes, through - from));
    }
    return 0;
  }

  function attemptPending(cause, activityId = undefined) {
    const requestedMinutes = pendingWorldMinutes;
    const attemptKey = pendingAttemptSeq === 0
      ? pendingRequestId
      : pendingRequestId + ':retry' + pendingAttemptSeq + ':dari-' + (pendingLastCommittedTick ?? 'awal') + ':sisa-' + requestedMinutes;
    let result = null;
    try {
      const request = {
        minutes: requestedMinutes,
        cause,
        idempotencyKey: attemptKey,
      };
      if (activityId !== undefined) request.activityId = activityId;
      result = runtime.advanceWorld(request);
    } catch (err) {
      // Exception: SELURUH pending dipertahankan; frame tidak diklaim sukses.
      pendingAttemptSeq += 1;
      return {
        ok: false,
        result: null,
        committedMinutes: 0,
        error: { code: (err && err.code) || 'RUNTIME_EXCEPTION', message: String((err && err.message) ?? err) },
      };
    }
    const committedMinutes = committedMinutesFromResult(result, requestedMinutes);
    const remaining = requestedMinutes - committedMinutes;
    if (result && result.ok === true && remaining === 0) {
      pendingWorldMinutes = 0;
      pendingRequestId = null;
      pendingAttemptSeq = 0;
      pendingLastCommittedTick = null;
      return { ok: true, result, committedMinutes, error: null };
    }
    pendingWorldMinutes = remaining;
    if (result && Number.isSafeInteger(result.committedThroughTick)) {
      pendingLastCommittedTick = result.committedThroughTick;
    }
    pendingAttemptSeq += 1;
    return {
      ok: false,
      result,
      committedMinutes,
      error: (result && result.error) || { code: 'RUNTIME_INCOMPLETE', message: 'runtime tidak mengonfirmasi commit penuh' },
    };
  }

  const driver = {
    /** STOPPED -> ACTIVE; baseline frame diambil sekarang. */
    start() {
      if (status !== 'STOPPED') return invalidTransition(status, 'start');
      status = 'ACTIVE';
      lastNowMs = nowMsChecked();
      return { ok: true, status };
    },
    /** ACTIVE -> PAUSED; baseline dibersihkan (durasi pause tidak dihitung). */
    pause() {
      if (status !== 'ACTIVE') return invalidTransition(status, 'pause');
      status = 'PAUSED';
      lastNowMs = null;
      return { ok: true, status };
    },
    /** PAUSED -> ACTIVE; baseline diambil ulang sekarang. */
    resume() {
      if (status !== 'PAUSED') return invalidTransition(status, 'resume');
      status = 'ACTIVE';
      lastNowMs = nowMsChecked();
      return { ok: true, status };
    },
    /** ACTIVE|PAUSED -> STOPPED; idempotent dari STOPPED. */
    stop() {
      status = 'STOPPED';
      lastNowMs = null;
      return { ok: true, status };
    },
    /**
     * Satu frame host: hitung elapsed sejak frame/baseline terakhir,
     * konversi rasional, lalu (bila deltaMinutes > 0) majukan SEMUA dunia
     * lewat runtime.advanceWorld cause HOST_ELAPSED. Frame clamp dicatat
     * sebagai diagnostik non-authoritative SESSION_FRAME_CLAMPED.
     */
    onFrame() {
      if (status !== 'ACTIVE') return invalidTransition(status, 'onFrame');
      const now = nowMsChecked();
      const rawElapsedMs = now - lastNowMs;
      lastNowMs = now;
      const frame = computeFrameMinutes({
        rawElapsedMs,
        remainderNumerator,
        numerator: worldMinutesPerRealMsNumerator,
        denominator: worldMinutesPerRealMsDenominator,
        maxFrameDeltaMs,
      });
      remainderNumerator = frame.remainderNumerator;
      if (frame.clamped) {
        diagnostics.push({
          code: 'SESSION_FRAME_CLAMPED',
          rawElapsedMs,
          clampedMs: frame.elapsedMs,
          maxFrameDeltaMs,
          atFrameSeq: frameSeq + 1,
        });
        if (diagnostics.length > SESSION_MAX_DIAGNOSTICS) diagnostics.shift();
      }
      // Pending disimpan SEBELUM meminta runtime (Tahap C §5.2B): kegagalan
      // runtime tidak menghilangkan menit yang sudah diperoleh sesi aktif.
      pendingWorldMinutes += frame.deltaMinutes;
      let attempt = null;
      if (pendingWorldMinutes > 0) {
        if (pendingRequestId === null) {
          frameSeq += 1;
          pendingRequestId = 'session-frame-' + frameSeq;
          pendingAttemptSeq = 0;
        }
        attempt = attemptPending('HOST_ELAPSED');
      }
      return {
        ok: attempt ? attempt.ok : true,
        elapsedMs: frame.elapsedMs,
        clamped: frame.clamped,
        deltaMinutes: frame.deltaMinutes,
        committedMinutes: attempt ? attempt.committedMinutes : 0,
        pendingWorldMinutes,
        remainderNumerator,
        result: attempt && attempt.result ? canonicalClone(attempt.result) : null,
        ...(attempt && !attempt.ok ? { error: canonicalClone(attempt.error) } : {}),
      };
    },
    /**
     * Aktivitas pemain (mis. tidur 480 menit) = advance SELURUH dunia lewat
     * runtime.advanceWorld cause PLAYER_ACTIVITY — bukan mutasi pemain
     * langsung. Saat PAUSED/STOPPED ditolak tanpa memanggil runtime.
     */
    advancePlayerActivity(request) {
      const afn = 'advancePlayerActivity';
      if (!isPlainObject(request)) throw new TypeError(afn + ': request wajib berupa objek {minutes, activityId, idempotencyKey}');
      for (const key of Object.keys(request)) {
        if (!['minutes', 'activityId', 'idempotencyKey'].includes(key)) {
          throw new TypeError(afn + ': field tidak dikenal: ' + key);
        }
      }
      if (!Number.isSafeInteger(request.minutes) || request.minutes < 1) {
        throw new TypeError(afn + ': minutes wajib positive safe integer');
      }
      if (!isNonEmptyString(request.activityId)) {
        throw new TypeError(afn + ': activityId wajib string tidak kosong');
      }
      if (!isNonEmptyString(request.idempotencyKey)) {
        throw new TypeError(afn + ': idempotencyKey wajib string tidak kosong');
      }
      if (status === 'PAUSED') {
        return { ok: false, error: { code: 'SESSION_PAUSED', message: 'aktivitas pemain tidak dapat memajukan dunia saat PAUSED' } };
      }
      if (status === 'STOPPED') {
        return { ok: false, error: { code: 'SESSION_STOPPED', message: 'aktivitas pemain tidak dapat memajukan dunia saat STOPPED' } };
      }
      // Tahap C: menit aktivitas masuk pending yang sama — kegagalan parsial
      // menyisakan hanya menit yang belum committed untuk retry, bukan ulang
      // penuh dan bukan hilang.
      pendingWorldMinutes += request.minutes;
      if (pendingRequestId === null) pendingRequestId = request.idempotencyKey;
      const attempt = attemptPending('PLAYER_ACTIVITY', request.activityId);
      return {
        ok: attempt.ok,
        pendingWorldMinutes,
        committedMinutes: attempt.committedMinutes,
        result: attempt.result ? canonicalClone(attempt.result) : null,
        ...(attempt.ok ? {} : { error: canonicalClone(attempt.error) }),
      };
    },
    /** Status sesi (clone): lifecycle, remainder, konfigurasi, diagnostik. */
    getStatus() {
      return canonicalClone({
        status,
        remainderNumerator,
        pendingWorldMinutes,
        pendingRequestId,
        pendingAttemptSeq,
        frameSeq,
        lastNowMs,
        config: {
          worldMinutesPerRealMsNumerator,
          worldMinutesPerRealMsDenominator,
          maxFrameDeltaMs,
        },
        diagnostics,
      });
    },
  };
  return Object.freeze(driver);
}
