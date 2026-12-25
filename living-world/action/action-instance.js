// ActionInstance (Blueprint v1.4 §83.1, batch B9): record instansi
// aksi tertutup yang persisten di state.actionInstances. ID
// deterministik: dari commandId pemanggil bila ada (idempotensi
// perintah duplikat), selain itu tuple (actor, action, target, tick).
// Status interrupted §83.2 langkah 7 direpresentasikan sebagai
// cancelled + failureCode 'INTERRUPTED' karena enum status §83.1
// tidak memuat 'interrupted' — dicatat untuk audit Pegi.
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { isJsonSafeValue } from '../perception/observation.js';

export const ACTION_INSTANCE_FIELDS = Object.freeze([
  'id', 'actionId', 'actorId', 'targetRef', 'parameters', 'status',
  'requestedTick', 'startedTick', 'completionTick', 'reservationIds',
  'progressMilli', 'failureCode',
]);
export const ACTION_INSTANCE_STATUSES = Object.freeze([
  'proposed', 'reserved', 'running', 'completed', 'failed', 'cancelled',
]);
export const ACTION_INSTANCE_TERMINAL_STATUSES = Object.freeze(['completed', 'failed', 'cancelled']);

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
function err(errors, path, expected, actual) {
  errors.push({ path, expected, actual });
}

export function validateActionInstance(instance, path = 'actionInstance') {
  const errors = [];
  if (!isPlainObject(instance)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: instance === null ? 'null' : typeof instance }] };
  }
  for (const key of Object.keys(instance)) {
    if (!ACTION_INSTANCE_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of ACTION_INSTANCE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(instance, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(instance.id)) err(errors, path + '.id', 'string tidak kosong', instance.id);
  if (!isNonEmptyString(instance.actionId)) err(errors, path + '.actionId', 'string tidak kosong', instance.actionId);
  if (!isNonEmptyString(instance.actorId)) err(errors, path + '.actorId', 'string tidak kosong', instance.actorId);
  if (instance.targetRef !== null && !isNonEmptyString(instance.targetRef)) {
    err(errors, path + '.targetRef', 'string tidak kosong | null', instance.targetRef);
  }
  if (!isPlainObject(instance.parameters) || !isJsonSafeValue(instance.parameters)) {
    err(errors, path + '.parameters', 'plain object JSON-safe', typeof instance.parameters);
  }
  if (!ACTION_INSTANCE_STATUSES.includes(instance.status)) {
    err(errors, path + '.status', ACTION_INSTANCE_STATUSES.join('|'), instance.status);
  }
  if (!Number.isSafeInteger(instance.requestedTick) || instance.requestedTick < 0) {
    err(errors, path + '.requestedTick', 'integer >= 0', instance.requestedTick);
  }
  for (const field of ['startedTick', 'completionTick']) {
    if (instance[field] !== null
      && (!Number.isSafeInteger(instance[field]) || instance[field] < 0)) {
      err(errors, path + '.' + field, 'integer >= 0 | null', instance[field]);
    }
  }
  if (Number.isSafeInteger(instance.startedTick) && Number.isSafeInteger(instance.completionTick)
    && instance.completionTick < instance.startedTick) {
    err(errors, path + '.completionTick', '>= startedTick', instance.completionTick);
  }
  if (!Array.isArray(instance.reservationIds)
    || instance.reservationIds.some(id => !isNonEmptyString(id))
    || new Set(instance.reservationIds).size !== instance.reservationIds.length) {
    err(errors, path + '.reservationIds', 'array string unik', instance.reservationIds);
  }
  if (!Number.isSafeInteger(instance.progressMilli)
    || instance.progressMilli < 0 || instance.progressMilli > 100000) {
    err(errors, path + '.progressMilli', 'integer 0..100000', instance.progressMilli);
  }
  if (instance.failureCode !== null && !isNonEmptyString(instance.failureCode)) {
    err(errors, path + '.failureCode', 'string tidak kosong | null', instance.failureCode);
  }
  return { valid: errors.length === 0, errors };
}

/**
 * createActionInstanceId(actorId, actionId, targetRef, requestedTick, commandId?):
 * commandId (bila diberikan) membuat perintah duplikat idempoten.
 */
export function createActionInstanceId(actorId, actionId, targetRef, requestedTick, commandId = null) {
  if (!isNonEmptyString(actorId) || !isNonEmptyString(actionId)) {
    throw new TypeError('createActionInstanceId: actorId/actionId wajib string tidak kosong');
  }
  if (targetRef !== null && !isNonEmptyString(targetRef)) {
    throw new TypeError('createActionInstanceId: targetRef wajib string tidak kosong | null');
  }
  if (!Number.isSafeInteger(requestedTick) || requestedTick < 0) {
    throw new RangeError('createActionInstanceId: requestedTick wajib integer >= 0');
  }
  if (commandId !== null && commandId !== undefined) {
    if (!isNonEmptyString(commandId)) throw new TypeError('createActionInstanceId: commandId wajib string tidak kosong bila ada');
    return 'actinst_' + hashString53(stableStringify(['command', actorId, commandId]));
  }
  return 'actinst_' + hashString53(stableStringify([actorId, actionId, targetRef, requestedTick]));
}

export function createActionInstance(input) {
  if (!isPlainObject(input)) throw new TypeError('createActionInstance: input wajib objek');
  const instance = {
    id: input.id ?? createActionInstanceId(
      input.actorId, input.actionId, input.targetRef ?? null,
      input.requestedTick, input.commandId ?? null),
    actionId: input.actionId,
    actorId: input.actorId,
    targetRef: input.targetRef ?? null,
    parameters: input.parameters ?? {},
    status: input.status ?? 'proposed',
    requestedTick: input.requestedTick,
    startedTick: input.startedTick ?? null,
    completionTick: input.completionTick ?? null,
    reservationIds: input.reservationIds ?? [],
    progressMilli: input.progressMilli ?? 0,
    failureCode: input.failureCode ?? null,
  };
  const check = validateActionInstance(instance);
  if (!check.valid) {
    throw codedError('ACTION_INSTANCE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  return canonicalClone(instance);
}

export function findActionInstance(state, instanceId) {
  return (Array.isArray(state.actionInstances) ? state.actionInstances : [])
    .find(i => i && i.id === instanceId) ?? null;
}

// --- Draft helpers bersama resolver & reducer ---

export function applyActionInstanceCreatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.instance)) {
    throw codedError('ACTION_INSTANCE_INVALID', 'payload ACTION_PROPOSED wajib {instance}');
  }
  const check = validateActionInstance(payload.instance);
  if (!check.valid) {
    throw codedError('ACTION_INSTANCE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.actionInstances)) draft.actionInstances = [];
  if (draft.actionInstances.some(i => i && i.id === payload.instance.id)) {
    throw codedError('ACTION_INSTANCE_DUPLICATE', 'action instance sudah ada: ' + payload.instance.id);
  }
  draft.actionInstances.push(canonicalClone(payload.instance));
  return canonicalClone(payload.instance);
}

export function applyActionInstanceUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.instance)) {
    throw codedError('ACTION_INSTANCE_INVALID', 'payload wajib {instance} after-state penuh');
  }
  const check = validateActionInstance(payload.instance);
  if (!check.valid) {
    throw codedError('ACTION_INSTANCE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.actionInstances)) draft.actionInstances = [];
  const index = draft.actionInstances.findIndex(i => i && i.id === payload.instance.id);
  if (index < 0) throw codedError('ACTION_INSTANCE_NOT_FOUND', 'action instance tidak ditemukan: ' + payload.instance.id);
  draft.actionInstances[index] = canonicalClone(payload.instance);
  return canonicalClone(payload.instance);
}

export function actionProposedReducer(draft, event) {
  applyActionInstanceCreatedToDraft(draft, event.payload);
}
export function actionStartedReducer(draft, event) {
  applyActionInstanceUpdatedToDraft(draft, event.payload);
}
export function actionProgressReducer(draft, event) {
  applyActionInstanceUpdatedToDraft(draft, event.payload);
}
export function actionCompletedReducer(draft, event) {
  applyActionInstanceUpdatedToDraft(draft, event.payload);
}
export function actionFailedReducer(draft, event) {
  applyActionInstanceUpdatedToDraft(draft, event.payload);
}
export function actionInterruptedReducer(draft, event) {
  applyActionInstanceUpdatedToDraft(draft, event.payload);
}
