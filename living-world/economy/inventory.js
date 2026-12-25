// Inventory (Blueprint v1.4 §85.2, batch B10): stack item dengan
// invariant 0 ≤ reserved ≤ quantity; reservasi idempoten per
// (commandId, inventoryId) dan hanya dapat dilepas/konsumsi oleh
// command pemiliknya; konsumsi hanya dari quantity ter-reserve.
// Event INVENTORY_STACK_CREATED ditambahkan karena §85.4 tidak
// mendaftar event pembuatan stack (dicatat untuk audit).
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { isJsonSafeValue } from '../perception/public-api.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const ITEM_DEFINITION_FIELDS = Object.freeze([
  'itemId', 'weightUnits', 'volumeUnits', 'stackable', 'durabilityPolicy', 'tags',
]);
export const INVENTORY_STACK_FIELDS = Object.freeze([
  'inventoryId', 'itemId', 'quantityMilli', 'reservedMilli', 'qualityMilli',
  'locationRef', 'ownerRef',
]);
export const INVENTORY_RESERVATION_FIELDS = Object.freeze([
  'reservationId', 'commandId', 'inventoryId', 'itemId', 'quantityMilli',
  'expiresTick', 'status',
]);
export const INVENTORY_RESERVATION_STATUSES = Object.freeze([
  'active', 'released', 'consumed', 'expired',
]);
export const DEFAULT_INVENTORY_RESERVATION_TTL_TICKS = 1440;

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
function assertManager(manager, fn) {
  if (!manager || typeof manager.getState !== 'function' || typeof manager.dispatchNew !== 'function') {
    throw new TypeError(fn + ': manager wajib WorldManager (dengan getState/dispatchNew)');
  }
}

export function validateItemDefinition(definition, path = 'itemDefinition') {
  const errors = [];
  if (!isPlainObject(definition)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: definition === null ? 'null' : typeof definition }] };
  }
  for (const key of Object.keys(definition)) {
    if (!ITEM_DEFINITION_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of ITEM_DEFINITION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(definition, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(definition.itemId)) err(errors, path + '.itemId', 'string tidak kosong', definition.itemId);
  for (const field of ['weightUnits', 'volumeUnits']) {
    if (!Number.isSafeInteger(definition[field]) || definition[field] < 0) {
      err(errors, path + '.' + field, 'integer >= 0', definition[field]);
    }
  }
  if (typeof definition.stackable !== 'boolean') err(errors, path + '.stackable', 'boolean', definition.stackable);
  if (!isNonEmptyString(definition.durabilityPolicy)) err(errors, path + '.durabilityPolicy', 'string tidak kosong', definition.durabilityPolicy);
  if (!Array.isArray(definition.tags) || definition.tags.some(t => !isNonEmptyString(t))
    || new Set(definition.tags).size !== definition.tags.length) {
    err(errors, path + '.tags', 'array string unik', definition.tags);
  }
  return { valid: errors.length === 0, errors };
}

export function createItemRegistry(definitions) {
  if (!Array.isArray(definitions)) throw new TypeError('createItemRegistry: definitions wajib array');
  const byId = new Map();
  for (const definition of definitions) {
    const check = validateItemDefinition(definition);
    if (!check.valid) throw codedError('ITEM_DEFINITION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    if (byId.has(definition.itemId)) throw codedError('ITEM_DEFINITION_DUPLICATE', 'itemId duplikat: ' + definition.itemId);
    byId.set(definition.itemId, Object.freeze({ ...definition, tags: Object.freeze([...definition.tags]) }));
  }
  return Object.freeze({
    get(itemId) { return byId.get(itemId) ?? null; },
    has(itemId) { return byId.has(itemId); },
    list() { return [...byId.values()].sort((a, b) => (a.itemId < b.itemId ? -1 : 1)); },
  });
}
export function resolveItemRegistry(input) {
  if (input === null || input === undefined) return createItemRegistry([]);
  if (typeof input.get === 'function' && typeof input.list === 'function') return input;
  if (Array.isArray(input)) return createItemRegistry(input);
  throw new TypeError('resolveItemRegistry: input wajib registry/array/null');
}

export function validateInventoryStack(stack, path = 'inventoryStack') {
  const errors = [];
  if (!isPlainObject(stack)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: stack === null ? 'null' : typeof stack }] };
  }
  for (const key of Object.keys(stack)) {
    if (!INVENTORY_STACK_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of INVENTORY_STACK_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(stack, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  for (const field of ['inventoryId', 'itemId', 'locationRef', 'ownerRef']) {
    if (!isNonEmptyString(stack[field])) err(errors, path + '.' + field, 'string tidak kosong', stack[field]);
  }
  if (!Number.isSafeInteger(stack.quantityMilli) || stack.quantityMilli < 0) {
    err(errors, path + '.quantityMilli', 'integer >= 0', stack.quantityMilli);
  }
  if (!Number.isSafeInteger(stack.reservedMilli) || stack.reservedMilli < 0
    || (Number.isSafeInteger(stack.quantityMilli) && stack.reservedMilli > stack.quantityMilli)) {
    err(errors, path + '.reservedMilli', '0 <= reserved <= quantity', stack.reservedMilli);
  }
  if (!Number.isSafeInteger(stack.qualityMilli) || stack.qualityMilli < 0 || stack.qualityMilli > 100000) {
    err(errors, path + '.qualityMilli', 'integer 0..100000', stack.qualityMilli);
  }
  return { valid: errors.length === 0, errors };
}

export function validateInventoryReservation(reservation, path = 'inventoryReservation') {
  const errors = [];
  if (!isPlainObject(reservation)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: reservation === null ? 'null' : typeof reservation }] };
  }
  for (const key of Object.keys(reservation)) {
    if (!INVENTORY_RESERVATION_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of INVENTORY_RESERVATION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(reservation, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  for (const field of ['reservationId', 'commandId', 'inventoryId', 'itemId']) {
    if (!isNonEmptyString(reservation[field])) err(errors, path + '.' + field, 'string tidak kosong', reservation[field]);
  }
  if (!Number.isSafeInteger(reservation.quantityMilli) || reservation.quantityMilli < 1) {
    err(errors, path + '.quantityMilli', 'integer >= 1', reservation.quantityMilli);
  }
  if (!Number.isSafeInteger(reservation.expiresTick) || reservation.expiresTick < 0) {
    err(errors, path + '.expiresTick', 'integer >= 0', reservation.expiresTick);
  }
  if (!INVENTORY_RESERVATION_STATUSES.includes(reservation.status)) {
    err(errors, path + '.status', INVENTORY_RESERVATION_STATUSES.join('|'), reservation.status);
  }
  return { valid: errors.length === 0, errors };
}

export function createInventoryStackId(ownerRef, itemId, locationRef) {
  return 'inv_' + hashString53(stableStringify([ownerRef, itemId, locationRef]));
}
export function createInventoryReservationId(commandId, inventoryId) {
  if (!isNonEmptyString(commandId) || !isNonEmptyString(inventoryId)) {
    throw new TypeError('createInventoryReservationId: commandId/inventoryId wajib string tidak kosong');
  }
  return 'invresv_' + hashString53(stableStringify([commandId, inventoryId]));
}

export function getInventoryStack(state, inventoryId) {
  const found = (Array.isArray(state.inventoryStacks) ? state.inventoryStacks : [])
    .find(s => s && s.inventoryId === inventoryId);
  return found ? canonicalClone(found) : null;
}
export function findInventoryStack(state, ownerRef, itemId, locationRef) {
  const found = (Array.isArray(state.inventoryStacks) ? state.inventoryStacks : [])
    .find(s => s && s.ownerRef === ownerRef && s.itemId === itemId && s.locationRef === locationRef);
  return found ? canonicalClone(found) : null;
}
export function getInventoryReservation(state, reservationId) {
  const found = (Array.isArray(state.inventoryReservations) ? state.inventoryReservations : [])
    .find(r => r && r.reservationId === reservationId);
  return found ? canonicalClone(found) : null;
}
export function availableMilli(stack) {
  return stack.quantityMilli - stack.reservedMilli;
}

export function applyInventoryStackToDraft(draft, stack) {
  const check = validateInventoryStack(stack);
  if (!check.valid) throw codedError('INVENTORY_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.inventoryStacks)) draft.inventoryStacks = [];
  const index = draft.inventoryStacks.findIndex(s => s && s.inventoryId === stack.inventoryId);
  if (index >= 0) draft.inventoryStacks[index] = canonicalClone(stack);
  else draft.inventoryStacks.push(canonicalClone(stack));
  return canonicalClone(stack);
}
export function applyInventoryReservationToDraft(draft, reservation) {
  const check = validateInventoryReservation(reservation);
  if (!check.valid) throw codedError('INVENTORY_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.inventoryReservations)) draft.inventoryReservations = [];
  const index = draft.inventoryReservations.findIndex(r => r && r.reservationId === reservation.reservationId);
  if (index >= 0) draft.inventoryReservations[index] = canonicalClone(reservation);
  else draft.inventoryReservations.push(canonicalClone(reservation));
  return canonicalClone(reservation);
}
function applyStackAndReservation(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.reservation) || !isPlainObject(payload.stack)) {
    throw codedError('INVENTORY_INVALID', 'payload wajib {reservation, stack}');
  }
  applyInventoryStackToDraft(draft, payload.stack);
  applyInventoryReservationToDraft(draft, payload.reservation);
}
export function inventoryStackCreatedReducer(draft, event) {
  if (!isPlainObject(event.payload) || !isPlainObject(event.payload.stack)) {
    throw codedError('INVENTORY_INVALID', 'payload INVENTORY_STACK_CREATED wajib {stack}');
  }
  applyInventoryStackToDraft(draft, event.payload.stack);
}
export function inventoryReservedReducer(draft, event) { applyStackAndReservation(draft, event.payload); }
export function inventoryReleasedReducer(draft, event) { applyStackAndReservation(draft, event.payload); }
export function inventoryConsumedReducer(draft, event) { applyStackAndReservation(draft, event.payload); }

export function createInventoryStack(manager, input, options = {}) {
  const fn = 'createInventoryStack';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib objek');
  const registry = resolveItemRegistry(options.itemDefinitions ?? null);
  if (options.itemDefinitions !== undefined && !registry.get(input.itemId)) {
    throw codedError('ITEM_NOT_FOUND', 'definisi item tidak terdaftar: ' + String(input.itemId));
  }
  const stack = {
    inventoryId: input.inventoryId ?? createInventoryStackId(input.ownerRef, input.itemId, input.locationRef),
    itemId: input.itemId,
    quantityMilli: input.quantityMilli ?? 0,
    reservedMilli: input.reservedMilli ?? 0,
    qualityMilli: input.qualityMilli ?? 100000,
    locationRef: input.locationRef, ownerRef: input.ownerRef,
  };
  const check = validateInventoryStack(stack);
  if (!check.valid) throw codedError('INVENTORY_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  // Koreksi Tahap G: precondition via readView; tulis via command resmi.
  const { view, revision } = createManagerReadView(manager, 'economy-engine');
  const state = { inventoryStacks: view.read('economy.inventory').inventoryStacks };
  if (getInventoryStack(state, stack.inventoryId)) {
    throw codedError('INVENTORY_DUPLICATE', 'stack sudah ada: ' + stack.inventoryId);
  }
  const result = dispatchSystemCommand(manager, {
    systemId: 'economy-engine', reads: ['economy.inventory'], expectedRevision: revision,
    event: {
      type: 'INVENTORY_STACK_CREATED', targetIds: [], causeType: 'SYSTEM',
      payload: { stack },
      effects: [{ system: 'economy-engine', description: 'Stack ' + stack.itemId + ' dibuat untuk ' + stack.ownerRef }],
    },
    mutator: draft => { inventoryStackCreatedReducer(draft, { payload: { stack } }); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, stack, events: [result.event] };
}

function dispatchInventory(manager, type, payload, description, revision, reads) {
  return dispatchSystemCommand(manager, {
    systemId: 'economy-engine', reads, expectedRevision: revision,
    event: {
      type, targetIds: [], causeType: 'SYSTEM', payload,
      effects: [{ system: 'economy-engine', description }],
    },
    mutator: draft => { applyStackAndReservation(draft, payload); },
  });
}

/**
 * reserveInventory(manager, input, options?): input
 * {commandId, inventoryId, quantityMilli, ttlTicks?}. Idempoten per
 * (commandId, inventoryId): reservasi sama dikembalikan tanpa event.
 */
export function reserveInventory(manager, input, options = {}) {
  const fn = 'reserveInventory';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !isNonEmptyString(input.commandId) || !isNonEmptyString(input.inventoryId)) {
    throw new TypeError(fn + ': input wajib {commandId, inventoryId, quantityMilli}');
  }
  if (!Number.isSafeInteger(input.quantityMilli) || input.quantityMilli < 1) {
    throw new RangeError(fn + ': quantityMilli wajib integer >= 1');
  }
  // Koreksi Tahap G: precondition via readView domain inventory + waktu.
  const { view, revision } = createManagerReadView(manager, 'economy-engine');
  const inv = view.read('economy.inventory');
  const state = {
    inventoryStacks: inv.inventoryStacks,
    inventoryReservations: inv.inventoryReservations,
    currentTime: view.read('world.time').currentTime,
  };
  const stack = getInventoryStack(state, input.inventoryId);
  if (!stack) return { ok: false, reason: 'STACK_NOT_FOUND', events: [] };
  const reservationId = createInventoryReservationId(input.commandId, input.inventoryId);
  const existing = getInventoryReservation(state, reservationId);
  if (existing) {
    if (existing.quantityMilli !== input.quantityMilli) {
      return { ok: false, reason: 'COMMAND_CONFLICT', reservation: existing, events: [] };
    }
    return { ok: true, duplicate: true, reservation: existing, stack, events: [] };
  }
  if (availableMilli(stack) < input.quantityMilli) {
    return { ok: false, reason: 'INSUFFICIENT_AVAILABLE', availableMilli: availableMilli(stack), events: [] };
  }
  const tick = options.tick ?? state.currentTime.tick;
  const reservation = {
    reservationId, commandId: input.commandId, inventoryId: input.inventoryId,
    itemId: stack.itemId, quantityMilli: input.quantityMilli,
    expiresTick: tick + (input.ttlTicks ?? options.ttlTicks ?? DEFAULT_INVENTORY_RESERVATION_TTL_TICKS),
    status: 'active',
  };
  const stackAfter = { ...canonicalClone(stack), reservedMilli: stack.reservedMilli + input.quantityMilli };
  const payload = { reservation, stack: stackAfter };
  const result = dispatchInventory(manager, 'INVENTORY_RESERVED', payload,
    'Reservasi ' + input.quantityMilli + 'm ' + stack.itemId + ' (' + input.commandId + ')',
    revision, ['economy.inventory', 'world.time']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, reservation, stack: stackAfter, events: [result.event] };
}

function ownedReservationOrFail(state, reservationId, commandId) {
  const reservation = getInventoryReservation(state, reservationId);
  if (!reservation) return { failure: { ok: false, reason: 'RESERVATION_NOT_FOUND', events: [] } };
  if (commandId !== undefined && reservation.commandId !== commandId) {
    return { failure: { ok: false, reason: 'COMMAND_MISMATCH', reservation, events: [] } };
  }
  return { reservation };
}

/** releaseInventoryReservation: hanya command pemilik; idempoten untuk reservasi yang sama. */
export function releaseInventoryReservation(manager, reservationId, options = {}) {
  const fn = 'releaseInventoryReservation';
  assertManager(manager, fn);
  const { view, revision } = createManagerReadView(manager, 'economy-engine');
  const inv = view.read('economy.inventory');
  const state = { inventoryStacks: inv.inventoryStacks, inventoryReservations: inv.inventoryReservations };
  const { reservation, failure } = ownedReservationOrFail(state, reservationId, options.commandId);
  if (failure) return failure;
  const stack = getInventoryStack(state, reservation.inventoryId);
  if (reservation.status !== 'active') {
    return { ok: true, changed: false, reservation, stack, events: [] };
  }
  const after = { ...canonicalClone(reservation), status: options.expiredTtl === true ? 'expired' : 'released' };
  const stackAfter = { ...canonicalClone(stack), reservedMilli: stack.reservedMilli - reservation.quantityMilli };
  const payload = { reservation: after, stack: stackAfter };
  const result = dispatchInventory(manager, 'INVENTORY_RELEASED', payload,
    'Reservasi ' + reservation.commandId + ' dilepas', revision, ['economy.inventory']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, changed: true, reservation: after, stack: stackAfter, events: [result.event] };
}

/** consumeReserved: hanya dari quantity yang ter-reserve; konsumsi ganda ditolak. */
export function consumeReserved(manager, reservationId, options = {}) {
  const fn = 'consumeReserved';
  assertManager(manager, fn);
  const { view, revision } = createManagerReadView(manager, 'economy-engine');
  const inv = view.read('economy.inventory');
  const state = { inventoryStacks: inv.inventoryStacks, inventoryReservations: inv.inventoryReservations };
  const { reservation, failure } = ownedReservationOrFail(state, reservationId, options.commandId);
  if (failure) return failure;
  if (reservation.status === 'consumed') {
    return { ok: false, reason: 'ALREADY_CONSUMED', reservation, events: [] };
  }
  if (reservation.status !== 'active') {
    return { ok: false, reason: 'RESERVATION_NOT_ACTIVE', reservation, events: [] };
  }
  const stack = getInventoryStack(state, reservation.inventoryId);
  const after = { ...canonicalClone(reservation), status: 'consumed' };
  const stackAfter = {
    ...canonicalClone(stack),
    quantityMilli: stack.quantityMilli - reservation.quantityMilli,
    reservedMilli: stack.reservedMilli - reservation.quantityMilli,
  };
  const payload = { reservation: after, stack: stackAfter };
  const result = dispatchInventory(manager, 'INVENTORY_CONSUMED', payload,
    'Reservasi ' + reservation.commandId + ' dikonsumsi', revision, ['economy.inventory']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, reservation: after, stack: stackAfter, events: [result.event] };
}

/** sweepInventoryReservations(manager): reservasi aktif kedaluwarsa → expired (reserve dilepas). */
export function sweepInventoryReservations(manager) {
  const { view } = createManagerReadView(manager, 'economy-engine');
  const state = {
    inventoryReservations: view.read('economy.inventory').inventoryReservations,
    currentTime: view.read('world.time').currentTime,
  };
  const tick = state.currentTime.tick;
  const due = (Array.isArray(state.inventoryReservations) ? state.inventoryReservations : [])
    .filter(r => r && r.status === 'active' && r.expiresTick <= tick)
    .sort((a, b) => (a.reservationId < b.reservationId ? -1 : 1));
  const expiredIds = [];
  const events = [];
  for (const reservation of due) {
    const released = releaseInventoryReservation(manager, reservation.reservationId, {
      commandId: reservation.commandId, expiredTtl: true,
    });
    if (!released.ok) return { ok: false, expiredIds, events, result: released };
    expiredIds.push(reservation.reservationId);
    events.push(...released.events);
  }
  return { ok: true, expiredIds, events };
}

export { isJsonSafeValue };
