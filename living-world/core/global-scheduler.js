// Global Scheduler — task services, handler registry, draft helpers, dan
// reducer replay (Blueprint v1.4 §75.3–75.5, batch B3).
//
// Penyimpanan state: WorldState.scheduledTasks?: ScheduledTask[] +
// WorldState.schedulerMeta?: {nextSequence} — keduanya key opsional yang
// hanya dibuat transaksi scheduler pertama (hash initial/golden utuh).
// Task selesai dikeluarkan dari array aktif; outcome-nya tercatat pada
// event handler di segmen yang sama. Task cancelled dipertahankan sebagai
// record audit berstatus 'cancelled'. Status 'claimed' tidak pernah
// dipersistensikan lintas commit (claim bersifat transaction-local).
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import {
  SCHEDULED_TASK_FIELDS,
  createScheduledTaskId,
  validateScheduledTask,
  compareScheduledTasks,
  nextPendingDueTick,
} from './scheduled-task.js';
import { dispatchSystemCommand } from './transaction-context.js';
import { createManagerReadView } from './system-read-view.js';

/** Field input scheduleTask yang boleh dikirim caller (taskId/sequence dibuat service). */
export const SCHEDULE_TASK_INPUT_FIELDS = Object.freeze([
  'taskKey', 'taskType', 'ownerSystemId', 'ownerEntityId', 'dueTick', 'priority',
  'payload', 'maxRetries', 'policyVersion', 'replace', 'expectedTaskId',
]);

/** Field input cancelTask. */
export const CANCEL_TASK_INPUT_FIELDS = Object.freeze(['taskId', 'taskKey', 'reason']);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function codedError(code, message) {
  const err = new Error(code + ': ' + message);
  err.code = code;
  return err;
}

function assertManager(manager, fnName) {
  if (!manager || typeof manager.dispatchNew !== 'function'
    || typeof manager.createEvent !== 'function' || typeof manager.getState !== 'function'
    || !manager.currentTime) {
    throw new TypeError(fnName + ': manager wajib WorldManager (dengan createEvent/dispatchNew/getState)');
  }
}
// Koreksi Tahap G: layanan scheduler membaca lewat SystemReadView
// world-orchestrator; state parsial {scheduledTasks, schedulerMeta,
// worldId, currentTime} untuk helper murni yang menerima state.
function schedulerView(manager) {
  const { view, revision } = createManagerReadView(manager, 'world-orchestrator');
  const sched = view.read('world.scheduler');
  return {
    state: {
      scheduledTasks: sched.scheduledTasks,
      schedulerMeta: sched.schedulerMeta,
      worldId: view.read('world.identity').worldId,
      currentTime: view.read('world.time').currentTime,
    },
    revision,
  };
}

function ensureSchedulerArrays(draft) {
  if (!Array.isArray(draft.scheduledTasks)) draft.scheduledTasks = [];
  if (!isPlainObject(draft.schedulerMeta)) draft.schedulerMeta = { nextSequence: 1 };
  if (!Number.isSafeInteger(draft.schedulerMeta.nextSequence) || draft.schedulerMeta.nextSequence < 1) {
    draft.schedulerMeta.nextSequence = 1;
  }
}

function activeTasks(draft) {
  return (Array.isArray(draft.scheduledTasks) ? draft.scheduledTasks : [])
    .filter(t => t && t.status === 'pending');
}

/**
 * Draft helper murni (service & reducer): sisipkan task baru append-only,
 * tandai replacedTaskId sebagai cancelled bila ada, dan majukan sequence.
 * Validasi bentuk + keunikan sebelum mutasi apa pun.
 */
export function applyScheduledToDraft(draft, payload) {
  if (!isPlainObject(payload)) throw codedError('SCHEDULED_TASK_INVALID', 'payload wajib objek {task, replacedTaskId?}');
  const check = validateScheduledTask(payload.task, 'task');
  if (!check.valid) {
    throw codedError('SCHEDULED_TASK_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  ensureSchedulerArrays(draft);
  const task = canonicalClone(payload.task);
  if (draft.scheduledTasks.some(t => t.taskId === task.taskId)) {
    throw codedError('SCHEDULED_TASK_DUPLICATE', 'taskId sudah ada: ' + task.taskId);
  }
  const replacedId = payload.replacedTaskId ?? null;
  const clash = activeTasks(draft).find(t => t.taskKey === task.taskKey && t.taskId !== replacedId);
  if (clash) {
    throw codedError('SCHEDULED_TASK_DUPLICATE', 'taskKey aktif sudah ada: ' + task.taskKey + ' (' + clash.taskId + ')');
  }
  if (replacedId !== null) {
    const old = draft.scheduledTasks.find(t => t.taskId === replacedId);
    if (!old || old.status !== 'pending') {
      throw codedError('SCHEDULED_TASK_NOT_FOUND', 'task yang digantikan tidak ditemukan/aktif: ' + replacedId);
    }
    old.status = 'cancelled';
  }
  draft.scheduledTasks.push(task);
  draft.schedulerMeta.nextSequence = Math.max(draft.schedulerMeta.nextSequence, task.sequence + 1);
  return canonicalClone(task);
}

/**
 * Draft helper murni: terapkan outcome terminal (completed/rejected) dari
 * event SCHEDULED_TASK_COMPLETED — hapus task pending dari array aktif.
 * Divestasi penuh sebelum mutasi: task wajib pending & taskKey cocok.
 */
export function applyCompletedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isNonEmptyString(payload.taskId)) {
    throw codedError('SCHEDULED_TASK_INVALID', 'payload wajib {taskId, taskKey, outcome}');
  }
  if (payload.outcome !== 'completed' && payload.outcome !== 'rejected') {
    throw codedError('SCHEDULED_TASK_INVALID', 'outcome terminal harus completed|rejected: ' + String(payload.outcome));
  }
  ensureSchedulerArrays(draft);
  const index = draft.scheduledTasks.findIndex(t => t.taskId === payload.taskId);
  if (index < 0) {
    throw codedError('SCHEDULED_TASK_NOT_FOUND', 'task tidak ditemukan: ' + payload.taskId);
  }
  const task = draft.scheduledTasks[index];
  if (task.status !== 'pending') {
    throw codedError('SCHEDULED_TASK_INVALID', 'task tidak pending: ' + payload.taskId);
  }
  if (payload.taskKey !== undefined && payload.taskKey !== task.taskKey) {
    throw codedError('SCHEDULED_TASK_INVALID', 'taskKey payload tidak cocok dengan task: ' + payload.taskId);
  }
  draft.scheduledTasks.splice(index, 1);
  return canonicalClone(task);
}

/** Draft helper murni: tandai satu task aktif menjadi cancelled. */
export function applyCancelledToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isNonEmptyString(payload.taskId)) {
    throw codedError('SCHEDULED_TASK_INVALID', 'payload wajib {taskId, taskKey, reason}');
  }
  ensureSchedulerArrays(draft);
  const task = draft.scheduledTasks.find(t => t.taskId === payload.taskId);
  if (!task || task.status !== 'pending') {
    throw codedError('SCHEDULED_TASK_NOT_FOUND', 'task aktif tidak ditemukan: ' + payload.taskId);
  }
  task.status = 'cancelled';
  return canonicalClone(task);
}

/** Draft helper murni: ganti satu task dengan after-state penuh (retry/reschedule). */
export function applyRescheduledToDraft(draft, payload) {
  if (!isPlainObject(payload)) throw codedError('SCHEDULED_TASK_INVALID', 'payload wajib {task}');
  const check = validateScheduledTask(payload.task, 'task');
  if (!check.valid) {
    throw codedError('SCHEDULED_TASK_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  ensureSchedulerArrays(draft);
  const index = draft.scheduledTasks.findIndex(t => t.taskId === payload.task.taskId);
  if (index < 0) throw codedError('SCHEDULED_TASK_NOT_FOUND', 'task tidak ditemukan: ' + payload.task.taskId);
  draft.scheduledTasks[index] = canonicalClone(payload.task);
  return canonicalClone(payload.task);
}

/**
 * Draft helper runtime (di dalam segmen): terapkan outcome eksekusi task.
 * completed/rejected → dikeluarkan dari array aktif; cancelled → status;
 * retry → dueTick baru + retryCount+1 + status pending. Semua outcome
 * divalidasi terhadap snapshot task SEBELUM mutasi segmen apa pun.
 */
export function applyTaskOutcomesToDraft(draft, outcomes) {
  ensureSchedulerArrays(draft);
  const byId = new Map(draft.scheduledTasks.map(t => [t.taskId, t]));
  for (const outcome of outcomes) {
    if (!byId.has(outcome.taskId)) {
      throw codedError('SCHEDULED_TASK_NOT_FOUND', 'outcome untuk task tak dikenal: ' + outcome.taskId);
    }
  }
  const removeIds = new Set();
  for (const outcome of outcomes) {
    const task = byId.get(outcome.taskId);
    if (outcome.outcome === 'completed' || outcome.outcome === 'rejected') {
      removeIds.add(task.taskId);
    } else if (outcome.outcome === 'cancelled') {
      task.status = 'cancelled';
    } else if (outcome.outcome === 'retry') {
      task.dueTick = outcome.retryDueTick;
      task.retryCount += 1;
      task.status = 'pending';
    } else {
      throw codedError('SCHEDULED_TASK_INVALID', 'outcome tidak dikenal: ' + outcome.outcome);
    }
  }
  if (removeIds.size > 0) {
    draft.scheduledTasks = draft.scheduledTasks.filter(t => !removeIds.has(t.taskId));
  }
}

/**
 * Jadwalkan satu task (§75.3). taskId & sequence dibuat service dari
 * schedulerMeta deterministik. taskKey aktif harus unik; penggantian
 * hanya dengan replace:true + expectedTaskId cocok.
 * @returns hasil dispatch resmi ditambah `task` (clone) bila sukses.
 */
export function scheduleTask(manager, input) {
  const fn = 'scheduleTask';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib berupa objek');
  for (const key of Object.keys(input)) {
    if (!SCHEDULE_TASK_INPUT_FIELDS.includes(key)) {
      throw new TypeError(fn + ': field tidak dikenal: ' + key
        + ' (taskId/sequence dibuat service; dilarang dikirim caller)');
    }
  }
  for (const field of ['taskKey', 'taskType', 'ownerSystemId', 'dueTick']) {
    if (!Object.prototype.hasOwnProperty.call(input, field)) {
      throw new TypeError(fn + ': field wajib tersedia: ' + field);
    }
  }
  if (!isNonEmptyString(input.taskKey)) throw new TypeError(fn + ': taskKey wajib string tidak kosong');
  if (!isNonEmptyString(input.taskType)) throw new TypeError(fn + ': taskType wajib string tidak kosong');
  if (!isNonEmptyString(input.ownerSystemId)) throw new TypeError(fn + ': ownerSystemId wajib string tidak kosong');
  if (input.ownerEntityId !== undefined && input.ownerEntityId !== null && !isNonEmptyString(input.ownerEntityId)) {
    throw new TypeError(fn + ': ownerEntityId bila tersedia wajib string tidak kosong atau null');
  }
  if (!Number.isSafeInteger(input.dueTick) || input.dueTick < 0) {
    throw new TypeError(fn + ': dueTick wajib integer >= 0');
  }
  const currentTick = manager.currentTime.tick;
  if (input.dueTick < currentTick) {
    throw new RangeError(fn + ': dueTick (' + input.dueTick + ') tidak boleh di masa lalu (currentTick ' + currentTick + ')');
  }
  const priority = input.priority === undefined ? 0 : input.priority;
  if (!Number.isSafeInteger(priority)) throw new TypeError(fn + ': priority wajib integer');
  const maxRetries = input.maxRetries === undefined ? 0 : input.maxRetries;
  if (!Number.isSafeInteger(maxRetries) || maxRetries < 0) {
    throw new TypeError(fn + ': maxRetries wajib integer >= 0');
  }
  const policyVersion = input.policyVersion === undefined ? '1' : input.policyVersion;
  if (!isNonEmptyString(policyVersion)) throw new TypeError(fn + ': policyVersion wajib string tidak kosong');
  let payload = {};
  if (input.payload !== undefined) {
    if (!isPlainObject(input.payload)) throw new TypeError(fn + ': payload wajib objek JSON');
    try { payload = canonicalClone(input.payload); } catch (err) {
      throw new TypeError(fn + ': payload tidak dapat diserialisasi kanonik: ' + String((err && err.message) ?? err));
    }
  }
  const replace = input.replace === true;
  if (input.replace !== undefined && typeof input.replace !== 'boolean') {
    throw new TypeError(fn + ': replace bila tersedia wajib boolean');
  }

  const { state, revision } = schedulerView(manager);
  const sequence = isPlainObject(state.schedulerMeta) && Number.isSafeInteger(state.schedulerMeta.nextSequence)
    ? state.schedulerMeta.nextSequence : 1;
  const existing = activeTasks(state).find(t => t.taskKey === input.taskKey) || null;
  let replacedTaskId = null;
  if (existing) {
    if (!replace) {
      throw codedError('SCHEDULED_TASK_DUPLICATE',
        'taskKey aktif sudah ada: ' + input.taskKey + ' (' + existing.taskId + '); gunakan replace+expectedTaskId untuk mengganti');
    }
    if (!isNonEmptyString(input.expectedTaskId) || input.expectedTaskId !== existing.taskId) {
      throw codedError('SCHEDULED_TASK_REPLACE_MISMATCH',
        'replace untuk ' + input.taskKey + ' memerlukan expectedTaskId cocok dengan task aktif ' + existing.taskId);
    }
    replacedTaskId = existing.taskId;
  }
  const task = {
    taskId: createScheduledTaskId(state.worldId, input.taskKey, input.dueTick, sequence, input.taskType),
    taskKey: input.taskKey,
    taskType: input.taskType,
    ownerSystemId: input.ownerSystemId,
    ownerEntityId: input.ownerEntityId ?? null,
    dueTick: input.dueTick,
    createdTick: currentTick,
    sequence,
    priority,
    payload,
    status: 'pending',
    retryCount: 0,
    maxRetries,
    policyVersion,
  };
  const check = validateScheduledTask(task, 'task');
  if (!check.valid) {
    throw codedError('SCHEDULED_TASK_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  const eventPayload = { task: canonicalClone(task), ...(replacedTaskId ? { replacedTaskId } : {}) };
  const result = dispatchSystemCommand(manager, {
    systemId: 'world-orchestrator', reads: ['world.scheduler', 'world.identity', 'world.time'], expectedRevision: revision,
    event: {
      type: 'SCHEDULED_TASK_SCHEDULED',
      targetIds: task.ownerEntityId ? [task.ownerEntityId] : [],
      causeType: 'SYSTEM',
      payload: eventPayload,
      effects: [{
        system: 'world-orchestrator',
        description: 'Task ' + task.taskKey + ' dijadwalkan pada tick ' + task.dueTick + ' (' + task.taskId + ')',
      }],
    },
    mutator: draft => { applyScheduledToDraft(draft, eventPayload); },
  });
  if (!result.ok) return result;
  return { ...result, task: canonicalClone(task) };
}

/** Batalkan satu task pending berdasarkan taskId atau taskKey (§75.5). */
export function cancelTask(manager, input) {
  const fn = 'cancelTask';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib berupa objek {taskId|taskKey, reason?}');
  for (const key of Object.keys(input)) {
    if (!CANCEL_TASK_INPUT_FIELDS.includes(key)) throw new TypeError(fn + ': field tidak dikenal: ' + key);
  }
  const hasId = isNonEmptyString(input.taskId);
  const hasKey = isNonEmptyString(input.taskKey);
  if (hasId === hasKey) {
    throw new TypeError(fn + ': tepat satu dari taskId/taskKey wajib diisi string tidak kosong');
  }
  if (input.reason !== undefined && input.reason !== null && typeof input.reason !== 'string') {
    throw new TypeError(fn + ': reason bila tersedia wajib string');
  }
  const { state, revision } = schedulerView(manager);
  const task = activeTasks(state).find(t => hasId ? t.taskId === input.taskId : t.taskKey === input.taskKey);
  if (!task) {
    throw codedError('SCHEDULED_TASK_NOT_FOUND',
      'task aktif tidak ditemukan: ' + (hasId ? input.taskId : input.taskKey));
  }
  const eventPayload = { taskId: task.taskId, taskKey: task.taskKey, reason: input.reason ?? null };
  const result = dispatchSystemCommand(manager, {
    systemId: 'world-orchestrator', reads: ['world.scheduler'], expectedRevision: revision,
    event: {
      type: 'SCHEDULED_TASK_CANCELLED',
      targetIds: task.ownerEntityId ? [task.ownerEntityId] : [],
      causeType: 'SYSTEM',
      payload: eventPayload,
      effects: [{ system: 'world-orchestrator', description: 'Task ' + task.taskKey + ' dibatalkan' }],
    },
    mutator: draft => { applyCancelledToDraft(draft, eventPayload); },
  });
  if (!result.ok) return result;
  const cancelledTask = schedulerView(manager).state.scheduledTasks.find(t => t.taskId === task.taskId);
  return { ...result, task: cancelledTask ? canonicalClone(cancelledTask) : canonicalClone({ ...task, status: 'cancelled' }) };
}

/** Baca task terjadwal (clone) terurut comparator §75.3; filter status opsional. */
export function getScheduledTasks(manager, { status = undefined } = {}) {
  if (!manager || typeof manager.getState !== 'function') {
    throw new TypeError('getScheduledTasks: manager wajib WorldManager (dengan getState())');
  }
  if (status !== undefined && !['pending', 'claimed', 'cancelled'].includes(status)) {
    throw new TypeError('getScheduledTasks: status tidak dikenal: ' + String(status));
  }
  const { state } = schedulerView(manager);
  const tasks = (Array.isArray(state.scheduledTasks) ? state.scheduledTasks : [])
    .filter(t => status === undefined || t.status === status)
    .map(t => canonicalClone(t));
  tasks.sort(compareScheduledTasks);
  return tasks;
}

/** Tick due pending berikutnya pada manager, atau null. */
export function getNextScheduledDueTick(manager) {
  if (!manager || typeof manager.getState !== 'function') {
    throw new TypeError('getNextScheduledDueTick: manager wajib WorldManager (dengan getState())');
  }
  return nextPendingDueTick(schedulerView(manager).state);
}

function validateHandlerDescriptor(handler, fnName) {
  if (!isPlainObject(handler)) throw new TypeError(fnName + ': handler wajib berupa objek');
  const allowed = ['systemId', 'taskTypes', 'cadence', 'executeProposal'];
  for (const key of Object.keys(handler)) {
    if (!allowed.includes(key)) throw new TypeError(fnName + ': field handler tidak dikenal: ' + key);
  }
  if (!isNonEmptyString(handler.systemId)) throw new TypeError(fnName + ': handler.systemId wajib string tidak kosong');
  if (typeof handler.executeProposal !== 'function') {
    throw new TypeError(fnName + ': handler.executeProposal wajib berupa fungsi (readView, proposalInput) => proposal');
  }
  if (handler.taskTypes !== undefined) {
    if (!Array.isArray(handler.taskTypes) || handler.taskTypes.some(t => !isNonEmptyString(t))) {
      throw new TypeError(fnName + ': handler.taskTypes bila tersedia wajib array string tidak kosong');
    }
    if (new Set(handler.taskTypes).size !== handler.taskTypes.length) {
      throw new RangeError(fnName + ': handler.taskTypes tidak boleh duplikat');
    }
  }
  if (handler.cadence !== undefined && handler.cadence !== null) {
    if (!isPlainObject(handler.cadence)
      || !Number.isSafeInteger(handler.cadence.periodTicks) || handler.cadence.periodTicks < 1
      || (handler.cadence.phaseTick !== undefined
        && (!Number.isSafeInteger(handler.cadence.phaseTick) || handler.cadence.phaseTick < 0))) {
      throw new TypeError(fnName + ': handler.cadence wajib {periodTicks integer >=1, phaseTick? integer >=0}');
    }
  }
}

/**
 * Registry handler scheduler: handler per sistem adalah fungsi proposal
 * murni terhadap read view ter-freeze (§75.4 langkah 3). Urutan eksekusi
 * handler ditentukan runtime (urutan registry bila ada, selain itu
 * systemId menaik) — BUKAN urutan registrasi.
 */
export function createGlobalScheduler({ handlers = [] } = {}) {
  const bySystem = new Map();
  const scheduler = {
    registerHandler(handler) {
      validateHandlerDescriptor(handler, 'registerHandler');
      if (bySystem.has(handler.systemId)) {
        throw codedError('HANDLER_DUPLICATE', 'handler sudah terdaftar untuk sistem: ' + handler.systemId);
      }
      bySystem.set(handler.systemId, handler);
      return scheduler;
    },
    listHandlers() {
      return [...bySystem.values()]
        .sort((a, b) => (a.systemId < b.systemId ? -1 : a.systemId > b.systemId ? 1 : 0))
        .map(h => ({
          systemId: h.systemId,
          taskTypes: [...(h.taskTypes || [])],
          cadence: h.cadence ? { ...h.cadence } : null,
        }));
    },
    getHandler(systemId) {
      return bySystem.get(systemId) || null;
    },
    handlersInOrder(registry = null) {
      const all = [...bySystem.values()];
      if (registry && typeof registry.resolveExecutionOrder === 'function') {
        const order = registry.resolveExecutionOrder(all.map(h => h.systemId));
        const rank = new Map(order.map((id, i) => [id, i]));
        all.sort((a, b) => (rank.get(a.systemId) - rank.get(b.systemId))
          || (a.systemId < b.systemId ? -1 : 1));
      } else {
        all.sort((a, b) => (a.systemId < b.systemId ? -1 : a.systemId > b.systemId ? 1 : 0));
      }
      return all;
    },
    cadences() {
      return [...bySystem.values()]
        .filter(h => h.cadence)
        .map(h => ({
          systemId: h.systemId,
          periodTicks: h.cadence.periodTicks,
          phaseTick: h.cadence.phaseTick ?? 0,
        }))
        .sort((a, b) => (a.systemId < b.systemId ? -1 : 1));
    },
  };
  for (const h of handlers) scheduler.registerHandler(h);
  return scheduler;
}

// --- Reducer replay (§75: payload menyimpan after-state; reducer tidak
// menghitung ulang rate/kadence apa pun dari handler proposal). ---

function reducerFail(code, message) {
  throw codedError(code, message);
}

export function scheduledTaskScheduledReducer(draft, event, ctx) {
  const payload = event.payload;
  if (!isPlainObject(payload) || !isPlainObject(payload.task)) {
    reducerFail('SCHEDULED_TASK_INVALID', 'payload SCHEDULED_TASK_SCHEDULED wajib {task}');
  }
  const check = validateScheduledTask(payload.task, 'task');
  if (!check.valid) {
    reducerFail('SCHEDULED_TASK_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  const clock = ctx && ctx.clock;
  if (!clock || !clock.isValidTime(event.timestamp)) {
    reducerFail('SCHEDULED_TASK_INVALID', 'timestamp event tidak valid menurut kalender');
  }
  const expectedId = createScheduledTaskId(
    draft.worldId, payload.task.taskKey, payload.task.dueTick, payload.task.sequence, payload.task.taskType,
  );
  if (payload.task.taskId !== expectedId) {
    reducerFail('SCHEDULED_TASK_ID_MISMATCH', 'taskId harus tepat hasil createScheduledTaskId deterministik: ' + expectedId);
  }
  // Integritas waktu: createdTick task == tick event (bukan == tick draft:
  // replay segmen menerapkan event kanonik sebelum TIME_ADVANCED segmen
  // yang sama tercatat, dan segmen recovery tidak memajukan waktu).
  if (payload.task.createdTick !== clock.tickOf(event.timestamp)) {
    reducerFail('SCHEDULED_TASK_INVALID', 'createdTick task harus sama dengan tick event');
  }
  applyScheduledToDraft(draft, payload);
}

export function scheduledTaskCancelledReducer(draft, event, ctx) {
  const payload = event.payload;
  if (!isPlainObject(payload) || !isNonEmptyString(payload.taskId)) {
    reducerFail('SCHEDULED_TASK_INVALID', 'payload SCHEDULED_TASK_CANCELLED wajib {taskId, taskKey, reason}');
  }
  const clock = ctx && ctx.clock;
  if (!clock || !clock.isValidTime(event.timestamp)) {
    reducerFail('SCHEDULED_TASK_INVALID', 'timestamp event tidak valid menurut kalender');
  }
  applyCancelledToDraft(draft, payload);
}

export function scheduledTaskRescheduledReducer(draft, event, ctx) {
  const payload = event.payload;
  if (!isPlainObject(payload) || !isPlainObject(payload.task)) {
    reducerFail('SCHEDULED_TASK_INVALID', 'payload SCHEDULED_TASK_RESCHEDULED wajib {task}');
  }
  checkTaskForReschedule(payload.task);
  const clock = ctx && ctx.clock;
  if (!clock || !clock.isValidTime(event.timestamp)) {
    reducerFail('SCHEDULED_TASK_INVALID', 'timestamp event tidak valid menurut kalender');
  }
  applyRescheduledToDraft(draft, payload);
}

export function scheduledTaskCompletedReducer(draft, event, ctx) {
  const payload = event.payload;
  if (!isPlainObject(payload) || !isNonEmptyString(payload.taskId)) {
    reducerFail('SCHEDULED_TASK_INVALID', 'payload SCHEDULED_TASK_COMPLETED wajib {taskId, taskKey, outcome}');
  }
  if (payload.outcome !== 'completed' && payload.outcome !== 'rejected') {
    reducerFail('SCHEDULED_TASK_INVALID', 'outcome terminal harus completed|rejected: ' + String(payload.outcome));
  }
  const clock = ctx && ctx.clock;
  if (!clock || !clock.isValidTime(event.timestamp)) {
    reducerFail('SCHEDULED_TASK_INVALID', 'timestamp event tidak valid menurut kalender');
  }
  const task = (Array.isArray(draft.scheduledTasks) ? draft.scheduledTasks : [])
    .find(t => t.taskId === payload.taskId);
  if (!task) {
    reducerFail('SCHEDULED_TASK_NOT_FOUND', 'task tidak ditemukan: ' + payload.taskId);
  }
  // Event terminal tidak boleh mendahului dueTick task (integritas urutan
  // boundary; recovery pass mengeksekusi task overdue pada tick kini yang
  // tetap >= dueTick).
  if (clock.tickOf(event.timestamp) < task.dueTick) {
    reducerFail('SCHEDULED_TASK_INVALID', 'tick event terminal sebelum dueTick task: ' + payload.taskId);
  }
  applyCompletedToDraft(draft, payload);
}

function checkTaskForReschedule(task) {
  const check = validateScheduledTask(task, 'task');
  if (!check.valid) {
    reducerFail('SCHEDULED_TASK_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
}
