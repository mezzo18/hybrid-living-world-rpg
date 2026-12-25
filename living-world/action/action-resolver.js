// Action resolver (Blueprint v1.4 §83.2–83.3, batch B9): pipeline
// propose → validate hard preconditions pada satu read view →
// reservasi deterministik → ACTION_STARTED atomik → completion
// terjadwal (instant/fixed/condition) dengan revalidasi kondisi
// mustHoldAtCompletion dari pemanggil → efek lewat handler owner
// yang didaftarkan pemanggil di dalam draft transaksi yang sama.
// Kontensi batch diselesaikan berurutan stabil §83.3: satu pemenang
// untuk resource langka / tile eksklusif, TANPA sukses serentak
// implisit. Catatan audit: skema ActionDefinition §83.1 tidak punya
// penanda mustHoldAtCompletion maupun retain-on-interrupt — keduanya
// diterima resolver dari options pemanggil / tidak didukung (semua
// reservasi held dilepas saat interrupt), dicatat untuk Pegi.
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { isJsonSafeValue } from '../perception/public-api.js';
import { findMap, getTile, isInBounds } from '../spatial/public-api.js';
import {
  activeReservationsFor,
  findOccupancy,
  findReservation,
  releaseReservation,
  reserveTile,
} from '../spatial/public-api.js';
import {
  kindMatches,
  plannedDurationTicks,
  resolveActionRegistry,
} from './action-definition.js';
import {
  ACTION_INSTANCE_TERMINAL_STATUSES,
  applyActionInstanceCreatedToDraft,
  applyActionInstanceUpdatedToDraft,
  createActionInstance,
  createActionInstanceId,
  findActionInstance,
  validateActionInstance,
} from './action-instance.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const ACTION_RESERVATION_FIELDS = Object.freeze([
  'id', 'actionInstanceId', 'resourceId', 'quantityMilli', 'status',
]);
export const ACTION_RESERVATION_STATUSES = Object.freeze(['held', 'consumed', 'released']);
export const ACTION_REJECTION_REASONS = Object.freeze([
  'ACTOR_NOT_FOUND', 'ACTOR_NOT_ACTIVE', 'ACTION_NOT_FOUND',
  'ACTOR_KIND_MISMATCH', 'TARGET_KIND_MISMATCH', 'TARGET_INVALID',
  'PARAMETERS_INVALID', 'PRECONDITION_UNMET', 'PERMISSION_DENIED',
  'RESOURCE_UNAVAILABLE', 'CONCURRENCY_CONFLICT', 'SPATIAL_UNAVAILABLE',
]);
export const ACTION_FAILURE_CODES = Object.freeze([
  'INTERRUPTED', 'MUST_HOLD_UNMET', 'EFFECT_HANDLER_MISSING', 'CONDITION_UNMET',
]);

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
function assertManager(manager, fn) {
  if (!manager || typeof manager.getState !== 'function' || typeof manager.dispatchNew !== 'function') {
    throw new TypeError(fn + ': manager wajib WorldManager (dengan getState/dispatchNew)');
  }
}
// Koreksi Tahap G: precondition resolver dibaca lewat SystemReadView
// action-system; partial state hanya berisi domain terdeklarasi yang
// diminta pemanggil fungsi ini (hook pemanggil menerima clone partial
// yang sama — kontrak baca hook kini dibatasi domain terdeklarasi).
function actionView(manager, domains = ['character.identity', 'character.needs', 'action.instances', 'action.reservations', 'spatial.maps', 'spatial.occupancy', 'spatial.routes', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'action-system');
  const state = { currentTime: { tick: 0 } };
  if (domains.includes('character.identity')) state.characters = view.read('character.identity');
  if (domains.includes('character.needs')) {
    const needs = view.read('character.needs');
    state.lifeStates = needs.lifeStates;
    state.lifeStatesV2 = needs.lifeStatesV2;
  }
  if (domains.includes('action.instances')) state.actionInstances = view.read('action.instances');
  if (domains.includes('action.reservations')) state.actionReservations = view.read('action.reservations');
  if (domains.includes('spatial.maps')) state.maps = view.read('spatial.maps');
  if (domains.includes('spatial.occupancy')) state.occupancies = view.read('spatial.occupancy');
  if (domains.includes('spatial.routes')) {
    const routes = view.read('spatial.routes');
    state.tileReservations = routes.tileReservations;
    state.movements = routes.movements;
  }
  if (domains.includes('world.time')) state.currentTime = view.read('world.time').currentTime;
  return { state, revision };
}

export function validateActionReservation(reservation, path = 'actionReservation') {
  const errors = [];
  if (!isPlainObject(reservation)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: reservation === null ? 'null' : typeof reservation }] };
  }
  for (const key of Object.keys(reservation)) {
    if (!ACTION_RESERVATION_FIELDS.includes(key)) errors.push({ path: path + '.' + key, expected: 'tidak ada (schema tertutup)', actual: 'field asing' });
  }
  for (const field of ACTION_RESERVATION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(reservation, field)) errors.push({ path: path + '.' + field, expected: 'wajib tersedia', actual: 'hilang' });
  }
  if (!isNonEmptyString(reservation.id)) errors.push({ path: path + '.id', expected: 'string tidak kosong', actual: reservation.id });
  if (!isNonEmptyString(reservation.actionInstanceId)) errors.push({ path: path + '.actionInstanceId', expected: 'string tidak kosong', actual: reservation.actionInstanceId });
  if (!isNonEmptyString(reservation.resourceId)) errors.push({ path: path + '.resourceId', expected: 'string tidak kosong', actual: reservation.resourceId });
  if (!Number.isSafeInteger(reservation.quantityMilli) || reservation.quantityMilli < 1) {
    errors.push({ path: path + '.quantityMilli', expected: 'integer >= 1', actual: reservation.quantityMilli });
  }
  if (!ACTION_RESERVATION_STATUSES.includes(reservation.status)) {
    errors.push({ path: path + '.status', expected: ACTION_RESERVATION_STATUSES.join('|'), actual: reservation.status });
  }
  return { valid: errors.length === 0, errors };
}

export function createActionReservationId(actionInstanceId, resourceId) {
  if (!isNonEmptyString(actionInstanceId) || !isNonEmptyString(resourceId)) {
    throw new TypeError('createActionReservationId: actionInstanceId/resourceId wajib string tidak kosong');
  }
  return 'actresv_' + hashString53(stableStringify([actionInstanceId, resourceId]));
}

export function findActionReservation(state, reservationId) {
  return (Array.isArray(state.actionReservations) ? state.actionReservations : [])
    .find(r => r && r.id === reservationId) ?? null;
}

export function heldMilliForResource(state, resourceId) {
  return (Array.isArray(state.actionReservations) ? state.actionReservations : [])
    .filter(r => r && r.resourceId === resourceId && r.status === 'held')
    .reduce((sum, r) => sum + r.quantityMilli, 0);
}

export function applyActionReservationsToDraft(draft, reservations) {
  if (!Array.isArray(reservations)) throw codedError('ACTION_RESERVATION_INVALID', 'reservations wajib array');
  if (!Array.isArray(draft.actionReservations)) draft.actionReservations = [];
  for (const reservation of reservations) {
    const check = validateActionReservation(reservation);
    if (!check.valid) throw codedError('ACTION_RESERVATION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    const index = draft.actionReservations.findIndex(r => r && r.id === reservation.id);
    if (index >= 0) draft.actionReservations[index] = canonicalClone(reservation);
    else draft.actionReservations.push(canonicalClone(reservation));
  }
}

function withReservations(draft, payload) {
  applyActionInstanceUpdatedToDraft(draft, payload);
  applyActionReservationsToDraft(draft, payload.reservations ?? []);
}
export function actionStartedReducer(draft, event) { withReservations(draft, event.payload); }
export function actionCompletedReducer(draft, event) { withReservations(draft, event.payload); }
export function actionFailedReducer(draft, event) { withReservations(draft, event.payload); }
export function actionInterruptedReducer(draft, event) { withReservations(draft, event.payload); }
export function actionRejectedReducer(draft, event) {
  const payload = event.payload;
  if (!isPlainObject(payload) || !isNonEmptyString(payload.actorId)
    || !isNonEmptyString(payload.actionId)
    || !Array.isArray(payload.reasons) || payload.reasons.length === 0
    || payload.reasons.some(r => !isNonEmptyString(r))
    || !Number.isSafeInteger(payload.tick) || payload.tick < 0) {
    throw codedError('ACTION_REJECTED_INVALID', 'payload ACTION_REJECTED wajib {actorId, actionId, reasons tidak kosong, tick}');
  }
  // Penolakan diagnostik: tanpa perubahan state domain.
}

function actorActive(readView, actorId) {
  const v2 = (Array.isArray(readView.lifeStatesV2) ? readView.lifeStatesV2 : [])
    .find(e => e && e.characterId === actorId);
  if (v2) return v2.status === 'active';
  const v1 = (Array.isArray(readView.lifeStates) ? readView.lifeStates : [])
    .find(e => e && e.characterId === actorId);
  if (v1 && v1.status !== undefined && v1.status !== null) return v1.status === 'active';
  const character = (Array.isArray(readView.characters) ? readView.characters : [])
    .find(c => c && c.identity && c.identity.id === actorId);
  if (character) {
    const status = character.lifecycle && character.lifecycle.status;
    return status === undefined || status === null || status === 'active';
  }
  return false;
}
function characterOf(readView, actorId) {
  return (Array.isArray(readView.characters) ? readView.characters : [])
    .find(c => c && c.identity && c.identity.id === actorId) ?? null;
}
function resolveFacts(readView, definition, input, options) {
  const provided = options.preconditionFacts;
  if (typeof provided === 'function') {
    const facts = provided(canonicalClone(readView), canonicalClone(definition), canonicalClone(input));
    return new Set(facts ?? []);
  }
  if (provided instanceof Set) return new Set(provided);
  if (Array.isArray(provided)) return new Set(provided);
  return new Set();
}
function resolveAvailableMilli(readView, resourceId, actorId, options) {
  if (typeof options.resourceProvider === 'function') {
    const value = options.resourceProvider(canonicalClone(readView), resourceId, actorId);
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (isPlainObject(options.availableMilli)) {
    const value = options.availableMilli[resourceId];
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  return null;
}

/**
 * validateAction(manager, input, options) MURNI terhadap state
 * manager kini: return {ok, reasons, definition}. Tanpa mutasi.
 */
export function validateAction(manager, input, options = {}) {
  const fn = 'validateAction';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !isNonEmptyString(input.actorId) || !isNonEmptyString(input.actionId)) {
    throw new TypeError(fn + ': input wajib {actorId, actionId string tidak kosong}');
  }
  const { state: readView } = actionView(manager, ['character.identity', 'character.needs', 'action.reservations']);
  const reasons = [];
  const character = characterOf(readView, input.actorId);
  if (!character) reasons.push('ACTOR_NOT_FOUND');
  else if (!actorActive(readView, input.actorId)) reasons.push('ACTOR_NOT_ACTIVE');
  const registry = resolveActionRegistry(options.registry ?? null);
  const definition = registry.get(input.actionId);
  if (!definition) {
    reasons.push('ACTION_NOT_FOUND');
    return { ok: false, reasons, definition: null };
  }
  if (typeof options.actorKindOf === 'function') {
    const kind = options.actorKindOf(canonicalClone(readView), input.actorId);
    if (!kindMatches(definition.actorKinds, kind)) reasons.push('ACTOR_KIND_MISMATCH');
  }
  const targetRef = input.targetRef ?? null;
  if (targetRef !== null && !isNonEmptyString(targetRef)) {
    throw new TypeError(fn + ': targetRef wajib string tidak kosong | null');
  }
  if (targetRef !== null && typeof options.targetKindOf === 'function') {
    const kind = options.targetKindOf(canonicalClone(readView), targetRef);
    if (!kindMatches(definition.targetKinds, kind)) reasons.push('TARGET_KIND_MISMATCH');
  }
  if (targetRef !== null && typeof options.targetExists === 'function') {
    if (options.targetExists(canonicalClone(readView), targetRef) !== true) reasons.push('TARGET_INVALID');
  }
  const parameters = input.parameters ?? {};
  if (!isPlainObject(parameters) || !isJsonSafeValue(parameters)) reasons.push('PARAMETERS_INVALID');
  const facts = resolveFacts(readView, definition, input, options);
  if (!definition.preconditionIds.every(id => facts.has(id))) reasons.push('PRECONDITION_UNMET');
  if (typeof options.permissions === 'function') {
    const verdict = options.permissions(canonicalClone(readView), canonicalClone(input), canonicalClone(definition));
    if (verdict === false || typeof verdict === 'string') reasons.push('PERMISSION_DENIED');
  }
  for (const cost of definition.resourceCosts) {
    const available = resolveAvailableMilli(readView, cost.resourceId, input.actorId, options);
    const held = heldMilliForResource(readView, cost.resourceId);
    if (available === null || available - held < cost.quantityMilli) {
      if (!reasons.includes('RESOURCE_UNAVAILABLE')) reasons.push('RESOURCE_UNAVAILABLE');
    }
  }
  return { ok: reasons.length === 0, reasons, definition: canonicalClone(definition) };
}

export function proposeAction(manager, input, options = {}) {
  const fn = 'proposeAction';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !isNonEmptyString(input.actorId) || !isNonEmptyString(input.actionId)) {
    throw new TypeError(fn + ': input wajib {actorId, actionId string tidak kosong}');
  }
  const { state, revision } = actionView(manager, ['character.identity', 'action.instances', 'world.time']);
  const tick = options.tick ?? input.requestedTick ?? state.currentTime.tick;
  if (!Number.isSafeInteger(tick) || tick < 0) throw new RangeError(fn + ': tick wajib integer >= 0');
  const commandId = input.commandId ?? options.commandId ?? null;
  if (commandId !== null) {
    const existingId = createActionInstanceId(input.actorId, input.actionId, input.targetRef ?? null, tick, commandId);
    const existing = findActionInstance(state, existingId);
    if (existing) {
      return { ok: true, duplicate: true, instance: canonicalClone(existing), events: [] };
    }
  }
  const validation = validateAction(manager, input, { ...options, tick });
  if (!validation.ok) {
    const payload = {
      actorId: input.actorId, actionId: input.actionId,
      targetRef: input.targetRef ?? null, commandId, reasons: validation.reasons, tick,
    };
    const result = dispatchSystemCommand(manager, {
      systemId: 'action-system', reads: ['character.identity', 'action.instances', 'world.time'], expectedRevision: revision,
      event: {
        type: 'ACTION_REJECTED',
        targetIds: characterOf(state, input.actorId) ? [input.actorId] : [],
        causeType: 'SYSTEM', payload,
        effects: [{ system: 'action-engine', description: 'Proposal ' + input.actionId + ' untuk ' + input.actorId + ' ditolak: ' + validation.reasons.join(',') }],
      },
      mutator: draft => { actionRejectedReducer(draft, { payload }); },
    });
    return {
      ok: false, reasons: validation.reasons,
      events: result.ok ? [result.event] : [], result,
    };
  }
  const instance = createActionInstance({
    actorId: input.actorId, actionId: input.actionId,
    targetRef: input.targetRef ?? null, parameters: input.parameters ?? {},
    requestedTick: tick, commandId,
  });
  const result = dispatchSystemCommand(manager, {
    systemId: 'action-system', reads: ['character.identity', 'action.instances', 'world.time'], expectedRevision: revision,
    event: {
      type: 'ACTION_PROPOSED', targetIds: [input.actorId], causeType: 'SYSTEM',
      payload: { instance },
      effects: [{ system: 'action-engine', description: 'Aksi ' + instance.actionId + ' diusulkan oleh ' + input.actorId }],
    },
    mutator: draft => { applyActionInstanceCreatedToDraft(draft, { instance }); },
  });
  if (!result.ok) return { ok: false, reasons: ['DISPATCH_FAILED'], result, events: [] };
  return { ok: true, duplicate: false, instance, events: [result.event] };
}

function reservationsAfterTransition(state, instance, status) {
  return (Array.isArray(state.actionReservations) ? state.actionReservations : [])
    .filter(r => r && r.actionInstanceId === instance.id && r.status === 'held')
    .map(r => ({ ...canonicalClone(r), status }));
}
function dispatchTransition(manager, type, payload, description, revision, reads) {
  return dispatchSystemCommand(manager, {
    systemId: 'action-system', reads, expectedRevision: revision,
    event: {
      type, targetIds: [payload.instance.actorId], causeType: 'SYSTEM', payload,
      effects: [{ system: 'action-engine', description }],
    },
    mutator: draft => { withReservations(draft, payload); },
  });
}
function releaseSpatialReservations(manager, instance) {
  const events = [];
  const { state } = actionView(manager, ['spatial.routes']);
  for (const reservationId of instance.reservationIds) {
    if (!reservationId.startsWith('resv_')) continue;
    const reservation = findReservation(state, reservationId);
    if (reservation && reservation.status === 'active') {
      const released = releaseReservation(manager, reservationId, { reason: 'action-finished' });
      if (released.ok) events.push(...released.events);
    }
  }
  return events;
}
function failRunningAction(manager, instance, definition, failureCode, tick, description) {
  const { state, revision } = actionView(manager, ['action.reservations']);
  const reservations = reservationsAfterTransition(state, instance, 'released');
  const after = {
    ...canonicalClone(instance), status: 'failed',
    completionTick: tick, failureCode,
  };
  const result = dispatchTransition(manager, 'ACTION_FAILED',
    { instance: after, reservations, definition: canonicalClone(definition) }, description,
    revision, ['action.reservations']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  const events = [result.event, ...releaseSpatialReservations(manager, after)];
  return { ok: false, reason: failureCode, instance: after, events };
}

export function startAction(manager, instanceId, options = {}) {
  const fn = 'startAction';
  assertManager(manager, fn);
  const { state } = actionView(manager, ['action.instances', 'spatial.maps', 'spatial.occupancy', 'spatial.routes', 'world.time']);
  const instance = findActionInstance(state, instanceId);
  if (!instance) throw codedError('ACTION_INSTANCE_NOT_FOUND', 'action instance tidak ditemukan: ' + instanceId);
  if (instance.status !== 'proposed') {
    return { ok: false, reason: 'INSTANCE_NOT_PROPOSED', instance: canonicalClone(instance), events: [] };
  }
  const registry = resolveActionRegistry(options.registry ?? null);
  const definition = registry.get(instance.actionId);
  if (!definition) return { ok: false, reason: 'ACTION_NOT_FOUND', events: [] };
  const tick = options.tick ?? state.currentTime.tick;
  const validation = validateAction(manager, {
    actorId: instance.actorId, actionId: instance.actionId,
    targetRef: instance.targetRef, parameters: instance.parameters,
  }, { ...options, tick });
  if (!validation.ok) return { ok: false, reasons: validation.reasons, events: [] };
  if (definition.concurrencyGroup !== null) {
    const conflict = (Array.isArray(state.actionInstances) ? state.actionInstances : [])
      .some(other => other && other.id !== instance.id && other.actorId === instance.actorId
        && other.status === 'running'
        && (registry.get(other.actionId)?.concurrencyGroup ?? null) === definition.concurrencyGroup);
    if (conflict) return { ok: false, reason: 'CONCURRENCY_CONFLICT', events: [] };
  }
  let spatialReservation = null;
  if (isPlainObject(options.spatial)) {
    const { mapId, x, y } = options.spatial;
    const map = findMap(state, mapId);
    const tile = map && isInBounds(map, x, y) ? getTile(map, x, y) : null;
    if (!map || !tile || !tile.passable) return { ok: false, reason: 'SPATIAL_UNAVAILABLE', events: [] };
    const occupants = findOccupancy(state, mapId, x, y);
    const others = occupants ? occupants.entityIds.filter(id => id !== instance.actorId) : [];
    const reservedByOther = activeReservationsFor(state, mapId, x, y)
      .some(r => r.entityId !== instance.actorId);
    const full = tile.occupancyMode === 'exclusive'
      ? (others.length > 0 || reservedByOther)
      : (others.length >= tile.capacity || reservedByOther);
    if (full) return { ok: false, reason: 'SPATIAL_UNAVAILABLE', events: [] };
    const plannedNow = plannedDurationTicks(definition);
    const ttl = options.spatialTtlTicks
      ?? (plannedNow === null ? 30 : plannedNow + 10);
    const reserved = reserveTile(manager, {
      entityId: instance.actorId, mapId, x, y, routeIndex: 0,
      actionPriority: options.actionPriority ?? definition.priority,
      startTick: tick, ttlTicks: ttl,
    });
    if (!reserved.ok) return { ok: false, reason: 'SPATIAL_UNAVAILABLE', events: [] };
    spatialReservation = reserved.reservation;
  }
  const reservations = definition.resourceCosts.map(cost => ({
    id: createActionReservationId(instance.id, cost.resourceId),
    actionInstanceId: instance.id,
    resourceId: cost.resourceId,
    quantityMilli: cost.quantityMilli,
    status: 'held',
  }));
  const planned = plannedDurationTicks(definition);
  const after = {
    ...canonicalClone(instance),
    status: 'running',
    startedTick: tick,
    completionTick: planned === null ? null : tick + planned,
    reservationIds: [
      ...reservations.map(r => r.id),
      ...(spatialReservation ? [spatialReservation.id] : []),
    ],
    failureCode: null,
  };
  // Revision segar: reservasi tile spasial di atas dapat mengubah revision.
  const { revision } = actionView(manager, ['action.instances']);
  const result = dispatchTransition(manager, 'ACTION_STARTED',
    { instance: after, reservations, definition: canonicalClone(definition) },
    'Aksi ' + instance.actionId + ' dimulai oleh ' + instance.actorId,
    revision, ['action.instances', 'spatial.maps', 'spatial.occupancy', 'spatial.routes', 'world.time']);
  if (!result.ok) {
    if (spatialReservation) releaseReservation(manager, spatialReservation.id, { reason: 'start-failed' });
    return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  }
  const events = [result.event];
  if (planned === 0) {
    const completed = completeAction(manager, instance.id, { ...options, tick });
    events.push(...(completed.events ?? []));
    return {
      ok: completed.ok, instant: true, instance: completed.instance ?? after,
      reason: completed.reason, events,
    };
  }
  return {
    ok: true, instance: after, reservations,
    spatialReservationId: spatialReservation ? spatialReservation.id : null, events,
  };
}

export function completeAction(manager, instanceId, options = {}) {
  const fn = 'completeAction';
  assertManager(manager, fn);
  const { state, revision } = actionView(manager, ['action.instances', 'action.reservations', 'world.time']);
  const instance = findActionInstance(state, instanceId);
  if (!instance) throw codedError('ACTION_INSTANCE_NOT_FOUND', 'action instance tidak ditemukan: ' + instanceId);
  if (instance.status !== 'running') {
    return { ok: false, reason: 'INSTANCE_NOT_RUNNING', instance: canonicalClone(instance), events: [] };
  }
  const registry = resolveActionRegistry(options.registry ?? null);
  const definition = registry.get(instance.actionId);
  if (!definition) return { ok: false, reason: 'ACTION_NOT_FOUND', events: [] };
  const tick = options.tick ?? state.currentTime.tick;
  if (definition.durationPolicy.kind === 'condition'
    && options.conditionMet !== true) {
    return { ok: false, reason: 'CONDITION_UNMET', events: [] };
  }
  if (definition.durationPolicy.kind !== 'condition'
    && instance.completionTick !== null && tick < instance.completionTick) {
    return { ok: false, reason: 'NOT_DUE', completionTick: instance.completionTick, events: [] };
  }
  const mustHold = options.mustHoldPreconditions ?? [];
  if (!Array.isArray(mustHold)) throw new TypeError(fn + ': mustHoldPreconditions wajib array');
  const facts = resolveFacts(state, definition, instance, options);
  const missingMustHold = mustHold.filter(id => !facts.has(id));
  if (missingMustHold.length > 0) {
    const failed = failRunningAction(manager, instance, definition, 'MUST_HOLD_UNMET', tick,
      'Aksi ' + instance.actionId + ' gagal: kondisi penyelesaian hilang ' + missingMustHold.join(','));
    return { ...failed, missingMustHold };
  }
  const handlers = options.effectHandlers ?? {};
  const missingHandlers = definition.effectIds.filter(id => typeof handlers[id] !== 'function');
  if (missingHandlers.length > 0) {
    const failed = failRunningAction(manager, instance, definition, 'EFFECT_HANDLER_MISSING', tick,
      'Aksi ' + instance.actionId + ' gagal: handler efek hilang ' + missingHandlers.join(','));
    return { ...failed, missingHandlers };
  }
  const reservations = reservationsAfterTransition(state, instance, 'consumed');
  const after = {
    ...canonicalClone(instance), status: 'completed',
    completionTick: tick, progressMilli: 100000, failureCode: null,
  };
  const payload = { instance: after, reservations, definition: canonicalClone(definition) };
  const result = dispatchSystemCommand(manager, {
    systemId: 'action-system', reads: ['action.instances', 'action.reservations', 'world.time'], expectedRevision: revision,
    event: {
      type: 'ACTION_COMPLETED', targetIds: [instance.actorId], causeType: 'SYSTEM', payload,
      effects: [{ system: 'action-engine', description: 'Aksi ' + instance.actionId + ' selesai untuk ' + instance.actorId }],
    },
    mutator: draft => {
      withReservations(draft, payload);
      for (const effectId of definition.effectIds) {
        handlers[effectId](draft, {
          instance: canonicalClone(after),
          definition: canonicalClone(definition),
          effectId,
        });
      }
    },
  });
  if (!result.ok) return { ok: false, reason: 'EFFECT_HANDLER_FAILED', result, events: [] };
  const events = [result.event, ...releaseSpatialReservations(manager, after)];
  return { ok: true, instance: after, reservations, events };
}

export function interruptAction(manager, instanceId, options = {}) {
  const fn = 'interruptAction';
  assertManager(manager, fn);
  const { state, revision } = actionView(manager, ['action.instances', 'action.reservations', 'world.time']);
  const instance = findActionInstance(state, instanceId);
  if (!instance) throw codedError('ACTION_INSTANCE_NOT_FOUND', 'action instance tidak ditemukan: ' + instanceId);
  if (ACTION_INSTANCE_TERMINAL_STATUSES.includes(instance.status)) {
    return { ok: false, reason: 'INSTANCE_TERMINAL', instance: canonicalClone(instance), events: [] };
  }
  const registry = resolveActionRegistry(options.registry ?? null);
  const definition = registry.get(instance.actionId);
  if (!definition) return { ok: false, reason: 'ACTION_NOT_FOUND', events: [] };
  if (definition.interruptionPolicy === 'never') {
    return { ok: false, reason: 'INTERRUPTION_NOT_ALLOWED', events: [] };
  }
  if (definition.interruptionPolicy === 'safe-boundary' && options.atBoundary !== true) {
    return { ok: false, reason: 'INTERRUPTION_NOT_AT_BOUNDARY', events: [] };
  }
  const tick = options.tick ?? state.currentTime.tick;
  const reservations = reservationsAfterTransition(state, instance, 'released');
  const after = {
    ...canonicalClone(instance), status: 'cancelled',
    completionTick: tick, failureCode: 'INTERRUPTED',
  };
  const result = dispatchTransition(manager, 'ACTION_INTERRUPTED',
    { instance: after, reservations, definition: canonicalClone(definition) },
    'Aksi ' + instance.actionId + ' oleh ' + instance.actorId + ' diganggu',
    revision, ['action.instances', 'action.reservations', 'world.time']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  const events = [result.event, ...releaseSpatialReservations(manager, after)];
  return { ok: true, instance: after, reservations, events };
}

export function reportActionProgress(manager, instanceId, progressMilli, options = {}) {
  const fn = 'reportActionProgress';
  assertManager(manager, fn);
  if (!Number.isSafeInteger(progressMilli) || progressMilli < 0 || progressMilli > 100000) {
    throw new RangeError(fn + ': progressMilli wajib integer 0..100000');
  }
  const { state, revision } = actionView(manager, ['action.instances']);
  const instance = findActionInstance(state, instanceId);
  if (!instance) throw codedError('ACTION_INSTANCE_NOT_FOUND', 'action instance tidak ditemukan: ' + instanceId);
  if (instance.status !== 'running') {
    return { ok: false, reason: 'INSTANCE_NOT_RUNNING', instance: canonicalClone(instance), events: [] };
  }
  if (progressMilli < instance.progressMilli) {
    throw new RangeError(fn + ': progressMilli tidak boleh mundur (' + instance.progressMilli + ' -> ' + progressMilli + ')');
  }
  if (progressMilli === instance.progressMilli) {
    return { ok: true, changed: false, instance: canonicalClone(instance), events: [] };
  }
  const after = { ...canonicalClone(instance), progressMilli };
  const result = dispatchSystemCommand(manager, {
    systemId: 'action-system', reads: ['action.instances'], expectedRevision: revision,
    event: {
      type: 'ACTION_PROGRESS', targetIds: [instance.actorId], causeType: 'SYSTEM',
      payload: { instance: after },
      effects: [{ system: 'action-engine', description: 'Progres aksi ' + instance.actionId + ' ' + progressMilli + '/100000' }],
    },
    mutator: draft => { applyActionInstanceUpdatedToDraft(draft, { instance: after }); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, changed: true, instance: after, events: [result.event] };
}

/** Urutan kontensi §83.3: priority desc, requestedTick asc, actorId asc, instanceId asc. */
export function compareProposals(a, b) {
  return (b.priority - a.priority)
    || (a.requestedTick - b.requestedTick)
    || (a.actorId < b.actorId ? -1 : (a.actorId > b.actorId ? 1 : 0))
    || (a.instanceId < b.instanceId ? -1 : (a.instanceId > b.instanceId ? 1 : 0));
}
export function sortProposals(proposals) {
  return [...proposals].sort(compareProposals);
}

/**
 * resolveProposals(manager, inputs, options): batch kontensi —
 * urutkan §83.3 lalu propose+start berurutan; reservasi pemenang
 * mengurangi tersedia bagi proposal berikutnya dalam batch yang sama.
 */
export function resolveProposals(manager, inputs, options = {}) {
  const fn = 'resolveProposals';
  assertManager(manager, fn);
  if (!Array.isArray(inputs)) throw new TypeError(fn + ': inputs wajib array');
  const { state } = actionView(manager, ['world.time']);
  const tick = options.tick ?? state.currentTime.tick;
  const registry = resolveActionRegistry(options.registry ?? null);
  const decorated = inputs.map(input => {
    const definition = registry.get(input.actionId);
    return {
      input,
      priority: definition ? definition.priority : Number.MIN_SAFE_INTEGER,
      requestedTick: input.requestedTick ?? tick,
      actorId: input.actorId,
      instanceId: createActionInstanceId(
        input.actorId, input.actionId, input.targetRef ?? null,
        input.requestedTick ?? tick, input.commandId ?? null),
    };
  });
  const ordered = sortProposals(decorated);
  const results = [];
  const events = [];
  for (const entry of ordered) {
    const proposed = proposeAction(manager, entry.input, { ...options, tick });
    events.push(...(proposed.events ?? []));
    let started = null;
    if (proposed.ok && !proposed.duplicate) {
      const spatial = typeof options.spatialFor === 'function'
        ? options.spatialFor(canonicalClone(entry.input)) : options.spatial;
      started = startAction(manager, proposed.instance.id, { ...options, tick, spatial });
      events.push(...(started.events ?? []));
    }
    results.push({
      instanceId: entry.instanceId, actorId: entry.actorId,
      actionId: entry.input.actionId, priority: entry.priority,
      proposed, started,
    });
  }
  return { ok: results.every(r => r.started?.ok), results, events };
}
