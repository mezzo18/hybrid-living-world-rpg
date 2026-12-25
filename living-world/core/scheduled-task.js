// ScheduledTask schema, deterministic ID, ordering comparator, dan
// kalkulasi boundary berikutnya (Blueprint v1.4 §75.3–75.4, batch B3).
// Task adalah data state otoritatif (WorldState.scheduledTasks +
// schedulerMeta.nextSequence — kedua key opsional, hanya dibuat oleh
// transaksi scheduler pertama sehingga hash initial/golden tidak berubah).
import { stableStringify } from '../shared/utilities/stable-stringify.js';
import { computeHash } from '../shared/utilities/hash.js';

/** Field tertutup ScheduledTask (§75.3). */
export const SCHEDULED_TASK_FIELDS = Object.freeze([
  'taskId', 'taskKey', 'taskType', 'ownerSystemId', 'ownerEntityId', 'dueTick',
  'createdTick', 'sequence', 'priority', 'payload', 'status', 'retryCount',
  'maxRetries', 'policyVersion',
]);

export const SCHEDULED_TASK_STATUSES = Object.freeze(['pending', 'claimed', 'cancelled']);

/** Backoff retry default (world ticks) bila task policy tidak menentukan. */
export const SCHEDULER_DEFAULT_RETRY_BACKOFF_TICKS = 60;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

/**
 * ID task deterministik dari tuple (worldId, taskKey, dueTick, sequence,
 * taskType) via hash kanonik stabil — tidak pernah acak (§75.3).
 */
export function createScheduledTaskId(worldId, taskKey, dueTick, sequence, taskType) {
  if (!isNonEmptyString(worldId)) throw new TypeError('createScheduledTaskId: worldId wajib string tidak kosong');
  if (!isNonEmptyString(taskKey)) throw new TypeError('createScheduledTaskId: taskKey wajib string tidak kosong');
  if (!Number.isSafeInteger(dueTick) || dueTick < 0) throw new TypeError('createScheduledTaskId: dueTick wajib integer >= 0');
  if (!Number.isSafeInteger(sequence) || sequence < 1) throw new TypeError('createScheduledTaskId: sequence wajib integer >= 1');
  if (!isNonEmptyString(taskType)) throw new TypeError('createScheduledTaskId: taskType wajib string tidak kosong');
  return 'task_' + computeHash(stableStringify({ worldId, taskKey, dueTick, sequence, taskType }));
}

/**
 * Validasi bentuk tertutup satu ScheduledTask.
 * @returns {{valid:boolean, errors:Array<{code,path,expected,actual}>}}
 */
export function validateScheduledTask(task, path = 'task') {
  const errors = [];
  const err = (code, p, expected, actual) => errors.push({ code, path: p, expected, actual });
  if (!isPlainObject(task)) {
    err('SCHEDULED_TASK_INVALID', path, 'objek ScheduledTask', task);
    return { valid: false, errors };
  }
  for (const key of Object.keys(task)) {
    if (!SCHEDULED_TASK_FIELDS.includes(key)) {
      err('SCHEDULED_TASK_INVALID', path + '.' + key, 'field diizinkan: ' + SCHEDULED_TASK_FIELDS.join(', '), key);
    }
  }
  for (const field of SCHEDULED_TASK_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(task, field)) {
      err('SCHEDULED_TASK_INVALID', path + '.' + field, 'field wajib tersedia', undefined);
    }
  }
  for (const field of ['taskId', 'taskKey', 'taskType', 'ownerSystemId', 'policyVersion']) {
    if (Object.prototype.hasOwnProperty.call(task, field) && !isNonEmptyString(task[field])) {
      err('SCHEDULED_TASK_INVALID', path + '.' + field, 'string tidak kosong', task[field]);
    }
  }
  if (Object.prototype.hasOwnProperty.call(task, 'ownerEntityId')
    && task.ownerEntityId !== null && task.ownerEntityId !== undefined
    && !isNonEmptyString(task.ownerEntityId)) {
    err('SCHEDULED_TASK_INVALID', path + '.ownerEntityId', 'string tidak kosong atau null', task.ownerEntityId);
  }
  for (const field of ['dueTick', 'createdTick', 'sequence']) {
    if (Number.isSafeInteger(task[field]) === false || task[field] < 0) {
      err('SCHEDULED_TASK_INVALID', path + '.' + field, 'integer >= 0', task[field]);
    }
  }
  if (Number.isSafeInteger(task.sequence) && task.sequence < 1) {
    err('SCHEDULED_TASK_INVALID', path + '.sequence', 'integer >= 1', task.sequence);
  }
  if (!Number.isSafeInteger(task.priority)) {
    err('SCHEDULED_TASK_INVALID', path + '.priority', 'integer (boleh negatif)', task.priority);
  }
  if (!isPlainObject(task.payload)) {
    err('SCHEDULED_TASK_INVALID', path + '.payload', 'objek JSON payload', task.payload);
  }
  if (!SCHEDULED_TASK_STATUSES.includes(task.status)) {
    err('SCHEDULED_TASK_INVALID', path + '.status', 'salah satu: ' + SCHEDULED_TASK_STATUSES.join(', '), task.status);
  }
  if (!Number.isSafeInteger(task.retryCount) || task.retryCount < 0) {
    err('SCHEDULED_TASK_INVALID', path + '.retryCount', 'integer >= 0', task.retryCount);
  }
  if (!Number.isSafeInteger(task.maxRetries) || task.maxRetries < 0) {
    err('SCHEDULED_TASK_INVALID', path + '.maxRetries', 'integer >= 0', task.maxRetries);
  }
  if (Number.isSafeInteger(task.dueTick) && Number.isSafeInteger(task.createdTick)
    && task.dueTick < task.createdTick) {
    err('SCHEDULED_TASK_INVALID', path + '.dueTick', '>= createdTick', task.dueTick);
  }
  return { valid: errors.length === 0, errors };
}

function cmpStr(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Comparator urutan task eksak §75.3: dueTick ASC, priority DESC,
 * ownerSystemId ASC, ownerEntityId ASC (hilang sebelum ada), taskType ASC,
 * taskKey ASC, sequence ASC, taskId ASC. String dibandingkan code-point.
 */
export function compareScheduledTasks(a, b) {
  let c = (a.dueTick < b.dueTick ? -1 : a.dueTick > b.dueTick ? 1 : 0);
  if (c) return c;
  c = (b.priority < a.priority ? -1 : b.priority > a.priority ? 1 : 0);
  if (c) return c;
  c = cmpStr(a.ownerSystemId, b.ownerSystemId);
  if (c) return c;
  const aEnt = a.ownerEntityId ?? null;
  const bEnt = b.ownerEntityId ?? null;
  if (aEnt === null && bEnt !== null) return -1;
  if (aEnt !== null && bEnt === null) return 1;
  if (aEnt !== null && bEnt !== null) {
    c = cmpStr(aEnt, bEnt);
    if (c) return c;
  }
  c = cmpStr(a.taskType, b.taskType);
  if (c) return c;
  c = cmpStr(a.taskKey, b.taskKey);
  if (c) return c;
  c = (a.sequence < b.sequence ? -1 : a.sequence > b.sequence ? 1 : 0);
  if (c) return c;
  return cmpStr(a.taskId, b.taskId);
}

/**
 * Boundary cadence berikutnya (§75.4): tick terkecil > fromTick yang
 * kongruen dengan phaseTick modulo periodTicks; null bila period tidak sah
 * (validasi dilakukan pemanggil).
 */
export function nextCadenceTick(fromTick, periodTicks, phaseTick = 0) {
  if (!Number.isSafeInteger(fromTick) || fromTick < 0) return null;
  if (!Number.isSafeInteger(periodTicks) || periodTicks < 1) return null;
  if (!Number.isSafeInteger(phaseTick) || phaseTick < 0) return null;
  if (fromTick < phaseTick) return phaseTick;
  return phaseTick + (Math.floor((fromTick - phaseTick) / periodTicks) + 1) * periodTicks;
}

/**
 * Boundary segmen berikutnya (§75.4): minimum dari targetTick, dueTick
 * pending paling awal > fromTick, boundary cadence tiap sistem, dan
 * extraBoundaries (ambang threshold eksak dari domain). Hasil selalu
 * dalam (fromTick, targetTick].
 */
export function computeNextBoundary(state, fromTick, targetTick, { cadences = [], extraBoundaries = [] } = {}) {
  let next = targetTick;
  const tasks = Array.isArray(state.scheduledTasks) ? state.scheduledTasks : [];
  for (const task of tasks) {
    if (task && task.status === 'pending'
      && Number.isSafeInteger(task.dueTick)
      && task.dueTick > fromTick && task.dueTick < next) {
      next = task.dueTick;
    }
  }
  for (const cadence of cadences) {
    const t = nextCadenceTick(fromTick, cadence.periodTicks, cadence.phaseTick ?? 0);
    if (t !== null && t > fromTick && t < next) next = t;
  }
  for (const t of extraBoundaries) {
    if (Number.isSafeInteger(t) && t > fromTick && t < next) next = t;
  }
  return next;
}

/** Tick due paling awal di antara task pending, atau null bila tidak ada. */
export function nextPendingDueTick(state) {
  const tasks = Array.isArray(state.scheduledTasks) ? state.scheduledTasks : [];
  let best = null;
  for (const task of tasks) {
    if (task && task.status === 'pending' && Number.isSafeInteger(task.dueTick)) {
      if (best === null || task.dueTick < best) best = task.dueTick;
    }
  }
  return best;
}
