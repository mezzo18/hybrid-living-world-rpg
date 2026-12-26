// SessionDriver (Blueprint v1.4 §75.1, batch B2): adapter host-clock →
// WorldRuntime. Domain TIDAK PERNAH membaca waktu komputer: satu-satunya
// sumber "sekarang" adalah hostClock.nowMs() milik adapter. Konversi
// real-ms → world-minutes memakai aritmetika rasional integer
// (numerator/denominator + remainder persisten sesi); tidak ada akumulasi
// float. Pause/stop membersihkan frame baseline sehingga durasi
// paused/offline tidak pernah dihitung (tidak ada catch-up).
// Tahap G ronde 2 (A): pending world minutes PERSISTEN lintas reload —
// driver mengekspos getSessionState() ({status, remainderNumerator,
// pendingAdvance}) untuk disimpan host BERSAMA snapshot dunia dalam satu
// envelope, memanggil onSessionCheckpoint SEBELUM runtime dipanggil dan
// SESUDAH accounting commit; rekonsiliasi crash memakai lastCommittedTick
// terhadap tick dunia terpulihkan (segmen committed tidak diulang, sisa
// yang belum committed dilanjutkan; waktu tertutup tidak pernah dihitung).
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
 *  maxFrameDeltaMs=1000, initialState?: {remainderNumerator,
 *    pendingAdvance?{requestId,remainingWorldMinutes,attemptSeq,
 *    lastCommittedTick,cause,activityId?} | pendingWorldMinutes?,
 *    pendingRequestId?},
 *  recoveredWorldTick?: integer>=0 (wajib bila pendingAdvance dipulihkan),
 *  getCurrentWorldTick?: () => integer>=0 (baseline tick dunia saat pending baru dibuat),
 *  onSessionCheckpoint?: (sessionState) => void|Promise<void> (ditunggu; reject = SESSION_PERSIST_FAILED)}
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
    recoveredWorldTick = null,
    onSessionCheckpoint = null,
    getCurrentWorldTick = null,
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
  if (onSessionCheckpoint !== null && typeof onSessionCheckpoint !== 'function') {
    throw new TypeError(fn + ': onSessionCheckpoint wajib fungsi (sessionState) => void|Promise<void> bila diberikan');
  }
  if (getCurrentWorldTick !== null && typeof getCurrentWorldTick !== 'function') {
    throw new TypeError(fn + ': getCurrentWorldTick wajib fungsi bila diberikan');
  }
  if (onSessionCheckpoint !== null && getCurrentWorldTick === null) {
    throw new TypeError(fn + ': getCurrentWorldTick wajib diberikan bersama onSessionCheckpoint agar baseline pending tidak pernah diasumsikan 0');
  }
  if (recoveredWorldTick !== null && (!Number.isSafeInteger(recoveredWorldTick) || recoveredWorldTick < 0)) {
    throw new TypeError(fn + ': recoveredWorldTick wajib safe integer >= 0 bila diberikan');
  }
  function codedError(code, message) {
    const err = new Error(code + ': ' + message);
    err.code = code;
    return err;
  }
  let remainderNumerator = 0;
  let pendingWorldMinutes = 0;
  let pendingRequestId = null;
  let pendingAttemptSeq = 0;
  let pendingLastCommittedTick = null;
  let pendingCause = null;
  let pendingActivityId = undefined;
  if (initialState !== null && initialState !== undefined) {
    if (!isPlainObject(initialState)) throw new TypeError(fn + ': initialState wajib berupa objek {remainderNumerator, pendingWorldMinutes?, pendingRequestId?, pendingAdvance?}');
    for (const key of Object.keys(initialState)) {
      if (!['remainderNumerator', 'pendingWorldMinutes', 'pendingRequestId', 'pendingAdvance', 'status'].includes(key)) throw new TypeError(fn + ': field initialState tidak dikenal: ' + key);
    }
    if (initialState.status !== undefined) {
      // status tersimpan diterima agar sessionState envelope dapat
      // diteruskan utuh sebagai initialState, tetapi TIDAK dipulihkan
      // sebagai status aktif: driver selalu mulai STOPPED dan host wajib
      // start() eksplisit (baseline host-clock dibuat ulang — tidak ada
      // catch-up atas durasi aplikasi tertutup).
      if (!SESSION_STATUSES.includes(initialState.status)) {
        throw new TypeError(fn + ': initialState.status harus salah satu ' + SESSION_STATUSES.join('|'));
      }
    }
    if (initialState.remainderNumerator !== undefined) {
      const r = initialState.remainderNumerator;
      if (!Number.isSafeInteger(r) || r < 0 || r >= worldMinutesPerRealMsDenominator) {
        throw new RangeError(fn + ': initialState.remainderNumerator harus integer 0 <= r < denominator');
      }
      remainderNumerator = r;
    }
    const hasLegacyPending = initialState.pendingWorldMinutes !== undefined || initialState.pendingRequestId !== undefined;
    const hasPendingAdvance = initialState.pendingAdvance !== undefined;
    if (hasLegacyPending && hasPendingAdvance) {
      throw new TypeError(fn + ': initialState tidak boleh mencampur pendingAdvance dengan pendingWorldMinutes/pendingRequestId lama');
    }
    if (hasLegacyPending) {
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
      if (pendingWorldMinutes === 0) pendingRequestId = null;
      if (pendingRequestId !== null) pendingCause = 'HOST_ELAPSED';
    }
    if (hasPendingAdvance) {
      const pa = initialState.pendingAdvance;
      if (pa !== null) {
        // Tahap G ronde 2 (A): pulihkan pending persisten + rekonsiliasi crash.
        if (!isPlainObject(pa)) throw new TypeError(fn + ': initialState.pendingAdvance wajib objek tertutup atau null');
        for (const key of Object.keys(pa)) {
          if (!['requestId', 'remainingWorldMinutes', 'attemptSeq', 'lastCommittedTick', 'cause', 'activityId'].includes(key)) {
            throw new TypeError(fn + ': initialState.pendingAdvance field tidak dikenal: ' + key);
          }
        }
        if (!isNonEmptyString(pa.requestId)) throw new TypeError(fn + ': pendingAdvance.requestId wajib string tidak kosong');
        if (!Number.isSafeInteger(pa.remainingWorldMinutes) || pa.remainingWorldMinutes < 1) {
          throw new RangeError(fn + ': pendingAdvance.remainingWorldMinutes harus integer >= 1 (0 = harus null)');
        }
        if (!Number.isSafeInteger(pa.attemptSeq) || pa.attemptSeq < 0) {
          throw new RangeError(fn + ': pendingAdvance.attemptSeq harus integer >= 0');
        }
        if (!Number.isSafeInteger(pa.lastCommittedTick) || pa.lastCommittedTick < 0) {
          throw new RangeError(fn + ': pendingAdvance.lastCommittedTick harus integer >= 0');
        }
        if (!isNonEmptyString(pa.cause)) throw new TypeError(fn + ': pendingAdvance.cause wajib string tidak kosong');
        if (pa.activityId !== undefined && !isNonEmptyString(pa.activityId)) {
          throw new TypeError(fn + ': pendingAdvance.activityId wajib string tidak kosong bila tersedia');
        }
        if (recoveredWorldTick === null) {
          throw codedError('SESSION_RECOVERY_TICK_REQUIRED',
            'pemulihan pendingAdvance wajib recoveredWorldTick (tick dunia terpulihkan) untuk rekonsiliasi');
        }
        if (recoveredWorldTick < pa.lastCommittedTick) {
          throw codedError('SESSION_PENDING_INCONSISTENT',
            'recoveredWorldTick ' + recoveredWorldTick + ' < pendingAdvance.lastCommittedTick ' + pa.lastCommittedTick + ' — checkpoint tidak konsisten');
        }
        // Rekonsiliasi: menit yang sudah ter-commit ke dunia terpulihkan
        // (worldTick - lastCommittedTick) TIDAK diproses ulang; sisanya
        // dilanjutkan. Crash-setelah-commit-sebelum-update-pending dengan
        // demikian pulih sebagai sisa yang benar (mis. 60−30=30).
        const alreadyCommitted = recoveredWorldTick - pa.lastCommittedTick;
        const remaining = pa.remainingWorldMinutes - alreadyCommitted;
        if (remaining > 0) {
          pendingWorldMinutes = remaining;
          pendingRequestId = pa.requestId;
          pendingAttemptSeq = pa.attemptSeq;
          pendingLastCommittedTick = recoveredWorldTick;
          pendingCause = pa.cause;
          pendingActivityId = pa.activityId;
        }
        // remaining <= 0: seluruh permintaan sudah ter-commit ke dunia
        // terpulihkan — pending bersih tanpa pemrosesan ulang.
      }
    }
  }

  let status = 'STOPPED';
  let lastNowMs = null;
  let frameSeq = 0;
  const diagnostics = [];
  let operationQueue = Promise.resolve();
  function enqueueOperation(task) {
    const result = operationQueue.then(task, task);
    operationQueue = result.then(() => undefined, () => undefined);
    return result;
  }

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

  // Tahap G ronde 2 (A): representasi persisten pending saat ini.
  function readCurrentWorldTick() {
    if (!getCurrentWorldTick) {
      if (onSessionCheckpoint) throw codedError('SESSION_WORLD_TICK_REQUIRED', 'getCurrentWorldTick wajib tersedia untuk membuat pending persisten');
      return 0;
    }
    const tick = getCurrentWorldTick();
    if (!Number.isSafeInteger(tick) || tick < 0) {
      throw codedError('SESSION_WORLD_TICK_INVALID', 'getCurrentWorldTick() harus mengembalikan safe integer >= 0');
    }
    return tick;
  }

  function currentPendingAdvance() {
    if (pendingRequestId === null || pendingWorldMinutes <= 0) return null;
    const pa = {
      requestId: pendingRequestId,
      remainingWorldMinutes: pendingWorldMinutes,
      attemptSeq: pendingAttemptSeq,
      lastCommittedTick: pendingLastCommittedTick,
      cause: pendingCause ?? 'HOST_ELAPSED',
    };
    if (pendingActivityId !== undefined) pa.activityId = pendingActivityId;
    return pa;
  }

  function currentSessionState() {
    return {
      status,
      remainderNumerator,
      pendingAdvance: currentPendingAdvance(),
    };
  }

  // Checkpoint async ke host. Promise host selalu ditunggu; reject = persistensi gagal:
  // pemanggil TIDAK boleh mengklaim sukses dan (prapanggilan runtime)
  // runtime tidak boleh dipanggil.
  async function checkpoint() {
    if (!onSessionCheckpoint) return { ok: true };
    try {
      await onSessionCheckpoint(canonicalClone(currentSessionState()));
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: { code: 'SESSION_PERSIST_FAILED', message: 'checkpoint sesi gagal disimpan: ' + String((err && err.message) ?? err) },
      };
    }
  }

  async function attemptPending(cause, activityId = undefined) {
    const requestedMinutes = pendingWorldMinutes;
    // A.6: persist pending SEBELUM meminta runtime memprosesnya.
    const pre = await checkpoint();
    if (!pre.ok) {
      return { ok: false, result: null, committedMinutes: 0, error: pre.error };
    }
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
      // attemptSeq yang naik dicoba dipersistensikan (best effort — kegagalan
      // checkpoint di sini tidak menutupi error runtime asli).
      pendingAttemptSeq += 1;
      await checkpoint();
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
      pendingCause = null;
      pendingActivityId = undefined;
      // A.6: persist checkpoint commit + pending bersih secara crash-safe
      // sebelum frame boleh dilaporkan sukses.
      const post = await checkpoint();
      if (!post.ok) {
        return { ok: false, result, committedMinutes, error: post.error };
      }
      return { ok: true, result, committedMinutes, error: null };
    }
    pendingWorldMinutes = remaining;
    if (result && Number.isSafeInteger(result.committedThroughTick)) {
      pendingLastCommittedTick = result.committedThroughTick;
    }
    pendingAttemptSeq += 1;
    const post = await checkpoint();
    if (!post.ok) {
      return { ok: false, result, committedMinutes, error: post.error };
    }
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
    /**
     * ACTIVE -> PAUSED diserialisasi setelah operasi yang sedang berjalan.
     * Promise resolve hanya setelah frame/checkpoint sebelumnya selesai, sehingga
     * tidak ada runtime advancement yang dapat terjadi setelah PAUSED dilaporkan.
     */
    pause() {
      return enqueueOperation(async () => {
        if (status !== 'ACTIVE') return invalidTransition(status, 'pause');
        status = 'PAUSED';
        lastNowMs = null;
        return { ok: true, status };
      });
    },
    /** PAUSED -> ACTIVE; baseline diambil ulang sekarang. */
    resume() {
      if (status !== 'PAUSED') return invalidTransition(status, 'resume');
      status = 'ACTIVE';
      lastNowMs = nowMsChecked();
      return { ok: true, status };
    },
    /** ACTIVE|PAUSED -> STOPPED; tunggu operasi berjalan agar tak ada commit sesudah STOPPED. */
    stop() {
      return enqueueOperation(async () => {
        status = 'STOPPED';
        lastNowMs = null;
        return { ok: true, status };
      });
    },
    /**
     * Satu frame host: hitung elapsed sejak frame/baseline terakhir,
     * konversi rasional, lalu (bila deltaMinutes > 0) majukan SEMUA dunia
     * lewat runtime.advanceWorld cause HOST_ELAPSED. Frame clamp dicatat
     * sebagai diagnostik non-authoritative SESSION_FRAME_CLAMPED.
     */
    onFrame() {
      const runFrame = async () => {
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
          pendingLastCommittedTick = readCurrentWorldTick();
        }
        if (frame.deltaMinutes > 0 && pendingCause !== 'PLAYER_ACTIVITY') {
          // Jangan menimpa identitas aktivitas yang masih pending. Menit
          // elapsed baru boleh bergabung dengan pending, tetapi cause dan
          // activityId permintaan persisten tetap stabil sampai selesai.
          pendingCause = 'HOST_ELAPSED';
          pendingActivityId = undefined;
        }
        // delta 0 dengan pending pulihan: pertahankan cause/activityId
        // tersimpan (retry pemulihan murni, bukan waktu baru).
        attempt = await attemptPending(pendingCause ?? 'HOST_ELAPSED', pendingActivityId);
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
      };
      return enqueueOperation(runFrame);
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
      return enqueueOperation(async () => {
        if (status === 'PAUSED') {
          return { ok: false, error: { code: 'SESSION_PAUSED', message: 'aktivitas pemain tidak dapat memajukan dunia saat PAUSED' } };
        }
        if (status === 'STOPPED') {
          return { ok: false, error: { code: 'SESSION_STOPPED', message: 'aktivitas pemain tidak dapat memajukan dunia saat STOPPED' } };
        }
        // Jangan mencampur dua permintaan aktivitas berbeda. Retry key yang
        // sama melanjutkan pending lama tanpa menambahkan menit lagi; request
        // baru hanya diterima setelah pending sebelumnya selesai committed.
        if (pendingRequestId !== null) {
          const samePendingRequest = pendingCause === 'PLAYER_ACTIVITY'
            && pendingRequestId === request.idempotencyKey
            && pendingActivityId === request.activityId;
          if (samePendingRequest) {
            const retry = await attemptPending(pendingCause, pendingActivityId);
            return {
              ok: retry.ok,
              pendingWorldMinutes,
              committedMinutes: retry.committedMinutes,
              result: retry.result ? canonicalClone(retry.result) : null,
              ...(retry.ok ? {} : { error: canonicalClone(retry.error) }),
            };
          }
          const prior = await attemptPending(pendingCause ?? 'HOST_ELAPSED', pendingActivityId);
          if (!prior.ok) {
            return {
              ok: false,
              pendingWorldMinutes,
              committedMinutes: prior.committedMinutes,
              result: prior.result ? canonicalClone(prior.result) : null,
              error: canonicalClone(prior.error),
            };
          }
        }
        // Semua advance (frame dan aktivitas pemain) diserialisasi oleh satu
        // antrean agar checkpoint dan mutasi runtime tidak saling silang.
        const baselineTick = readCurrentWorldTick();
        pendingWorldMinutes = request.minutes;
        pendingRequestId = request.idempotencyKey;
        pendingAttemptSeq = 0;
        pendingLastCommittedTick = baselineTick;
        pendingCause = 'PLAYER_ACTIVITY';
        pendingActivityId = request.activityId;
        const attempt = await attemptPending('PLAYER_ACTIVITY', request.activityId);
        return {
          ok: attempt.ok,
          pendingWorldMinutes,
          committedMinutes: attempt.committedMinutes,
          result: attempt.result ? canonicalClone(attempt.result) : null,
          ...(attempt.ok ? {} : { error: canonicalClone(attempt.error) }),
        };
      });
    },
    /** Status sesi (clone): lifecycle, remainder, konfigurasi, diagnostik. */
    getStatus() {
      return canonicalClone({
        status,
        remainderNumerator,
        pendingWorldMinutes,
        pendingRequestId,
        pendingAttemptSeq,
        pendingLastCommittedTick,
        pendingAdvance: currentPendingAdvance(),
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
    /**
     * Tahap G ronde 2 (A): sessionState persisten untuk disimpan host
     * bersama snapshot dunia (satu envelope): {status, remainderNumerator,
     * pendingAdvance}.pendingAdvance null berarti tidak ada permintaan
     * tertunda. PAUSE/STOP tidak menghapus pending yang sudah diperoleh.
     */
    getSessionState() {
      return canonicalClone(currentSessionState());
    },
  };
  return Object.freeze(driver);
}
