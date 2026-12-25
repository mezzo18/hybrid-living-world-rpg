// Occupancy & tile reservation (Blueprint v1.4 §82.1/82.3, batch B8):
// occupancy eksklusif per OD-06 (shared hanya bila mode shared dan
// jumlah entitas < capacity), satu entitas menempati tepat satu tile,
// reservasi tile ber-ID deterministik dari (entity, routeIndex,
// startTick) terurut (arrivalTick, actionPriority, entityId).
// Perpindahan occupancy adalah satu transaksi atomik: gagal = kedua
// sisi tidak berubah. Event TILE_RESERVATION_RELEASED/EXPIRED
// ditambahkan karena §82.4 tidak mendaftar event untuk API
// releaseReservation/expiry yang diminta §82.4 sendiri — dicatat
// untuk audit Pegi.
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { findMap, getTile, isInBounds } from './map-schema.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const OCCUPANCY_FIELDS = Object.freeze(['mapId', 'x', 'y', 'entityIds']);
export const TILE_RESERVATION_FIELDS = Object.freeze([
  'id', 'entityId', 'mapId', 'x', 'y', 'routeIndex', 'actionPriority',
  'arrivalTick', 'expiresTick', 'status',
]);
export const TILE_RESERVATION_STATUSES = Object.freeze(['active', 'fulfilled', 'released', 'expired']);
export const DEFAULT_RESERVATION_TTL_TICKS = 30;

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
// Koreksi Tahap G: precondition layanan occupancy dibaca lewat
// SystemReadView spatial-engine (partial state segar + revision untuk
// optimistic concurrency), bukan getState penuh.
function occupancyView(manager, domains = ['spatial.maps', 'spatial.occupancy', 'spatial.routes', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'spatial-engine');
  const state = { currentTime: { tick: 0 } };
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

export function validateOccupancy(entry, path = 'occupancy') {
  const errors = [];
  if (!isPlainObject(entry)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: entry === null ? 'null' : typeof entry }] };
  }
  for (const key of Object.keys(entry)) {
    if (!OCCUPANCY_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of OCCUPANCY_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(entry, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(entry.mapId)) err(errors, path + '.mapId', 'string tidak kosong', entry.mapId);
  if (!Number.isSafeInteger(entry.x) || entry.x < 0) err(errors, path + '.x', 'integer >= 0', entry.x);
  if (!Number.isSafeInteger(entry.y) || entry.y < 0) err(errors, path + '.y', 'integer >= 0', entry.y);
  if (!Array.isArray(entry.entityIds) || entry.entityIds.length === 0
    || entry.entityIds.some(id => !isNonEmptyString(id))
    || new Set(entry.entityIds).size !== entry.entityIds.length
    || entry.entityIds.some((id, i, arr) => i > 0 && arr[i - 1] >= id)) {
    err(errors, path + '.entityIds', 'array string tidak kosong unik terurut naik', entry.entityIds);
  }
  return { valid: errors.length === 0, errors };
}

export function validateTileReservation(reservation, path = 'tileReservation') {
  const errors = [];
  if (!isPlainObject(reservation)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: reservation === null ? 'null' : typeof reservation }] };
  }
  for (const key of Object.keys(reservation)) {
    if (!TILE_RESERVATION_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of TILE_RESERVATION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(reservation, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(reservation.id)) err(errors, path + '.id', 'string tidak kosong', reservation.id);
  if (!isNonEmptyString(reservation.entityId)) err(errors, path + '.entityId', 'string tidak kosong', reservation.entityId);
  if (!isNonEmptyString(reservation.mapId)) err(errors, path + '.mapId', 'string tidak kosong', reservation.mapId);
  if (!Number.isSafeInteger(reservation.x) || reservation.x < 0) err(errors, path + '.x', 'integer >= 0', reservation.x);
  if (!Number.isSafeInteger(reservation.y) || reservation.y < 0) err(errors, path + '.y', 'integer >= 0', reservation.y);
  if (!Number.isSafeInteger(reservation.routeIndex) || reservation.routeIndex < 0) {
    err(errors, path + '.routeIndex', 'integer >= 0', reservation.routeIndex);
  }
  if (!Number.isSafeInteger(reservation.actionPriority)) {
    err(errors, path + '.actionPriority', 'integer', reservation.actionPriority);
  }
  if (!Number.isSafeInteger(reservation.arrivalTick) || reservation.arrivalTick < 0) {
    err(errors, path + '.arrivalTick', 'integer >= 0', reservation.arrivalTick);
  }
  if (!Number.isSafeInteger(reservation.expiresTick) || reservation.expiresTick < 0) {
    err(errors, path + '.expiresTick', 'integer >= 0', reservation.expiresTick);
  } else if (Number.isSafeInteger(reservation.arrivalTick) && reservation.expiresTick < reservation.arrivalTick) {
    err(errors, path + '.expiresTick', '>= arrivalTick', reservation.expiresTick);
  }
  if (!TILE_RESERVATION_STATUSES.includes(reservation.status)) {
    err(errors, path + '.status', TILE_RESERVATION_STATUSES.join('|'), reservation.status);
  }
  return { valid: errors.length === 0, errors };
}

export function createReservationId(entityId, routeIndex, startTick) {
  if (!isNonEmptyString(entityId)) throw new TypeError('createReservationId: entityId wajib string tidak kosong');
  if (!Number.isSafeInteger(routeIndex) || routeIndex < 0) throw new RangeError('createReservationId: routeIndex wajib integer >= 0');
  if (!Number.isSafeInteger(startTick) || startTick < 0) throw new RangeError('createReservationId: startTick wajib integer >= 0');
  return 'resv_' + hashString53(stableStringify([entityId, routeIndex, startTick]));
}

export function findOccupancy(state, mapId, x, y) {
  return (Array.isArray(state.occupancies) ? state.occupancies : [])
    .find(o => o && o.mapId === mapId && o.x === x && o.y === y) ?? null;
}

export function findEntityPosition(state, entityId) {
  const entry = (Array.isArray(state.occupancies) ? state.occupancies : [])
    .find(o => o && Array.isArray(o.entityIds) && o.entityIds.includes(entityId));
  return entry ? { mapId: entry.mapId, x: entry.x, y: entry.y } : null;
}

export function findReservation(state, reservationId) {
  return (Array.isArray(state.tileReservations) ? state.tileReservations : [])
    .find(r => r && r.id === reservationId) ?? null;
}

export function activeReservationsFor(state, mapId, x, y) {
  return (Array.isArray(state.tileReservations) ? state.tileReservations : [])
    .filter(r => r && r.status === 'active' && r.mapId === mapId && r.x === x && r.y === y);
}

/** Urutan reservasi kanonik §82.3: arrivalTick, actionPriority, entityId. */
export function compareReservations(a, b) {
  return (a.arrivalTick - b.arrivalTick)
    || (a.actionPriority - b.actionPriority)
    || (a.entityId < b.entityId ? -1 : (a.entityId > b.entityId ? 1 : 0))
    || (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0));
}
export function sortReservations(reservations) {
  return [...reservations].sort(compareReservations);
}

/**
 * canOccupy(readView, entityId, mapId, x, y, options?) MURNI:
 * return {ok, reason}. reason null bila ok. options
 * {ignoreReservations?: boolean} — reservasi hanya diperiksa
 * pemanggil movement; canOccupy murni soal occupancy peta.
 */
export function canOccupy(readView, entityId, mapId, x, y, options = {}) {
  if (!isPlainObject(readView)) throw new TypeError('canOccupy: readView wajib objek state');
  if (!isNonEmptyString(entityId)) throw new TypeError('canOccupy: entityId wajib string tidak kosong');
  const map = findMap(readView, mapId);
  if (!map) return { ok: false, reason: 'MAP_NOT_FOUND' };
  if (!isInBounds(map, x, y)) return { ok: false, reason: 'OUT_OF_BOUNDS' };
  const tile = getTile(map, x, y);
  if (!tile || !tile.passable) return { ok: false, reason: 'TILE_IMPASSABLE' };
  const current = findEntityPosition(readView, entityId);
  if (current && (current.mapId !== mapId || current.x !== x || current.y !== y)) {
    return { ok: false, reason: 'ENTITY_ELSEWHERE' };
  }
  const occupancy = findOccupancy(readView, mapId, x, y);
  const occupants = occupancy ? occupancy.entityIds.filter(id => id !== entityId) : [];
  if (tile.occupancyMode === 'exclusive') {
    return occupants.length === 0 ? { ok: true, reason: null } : { ok: false, reason: 'TILE_OCCUPIED' };
  }
  return occupants.length < tile.capacity
    ? { ok: true, reason: null } : { ok: false, reason: 'TILE_FULL' };
}

/** getOccupants(state, mapId, x, y): clone entityIds (kosong bila tak ada). */
export function getOccupants(state, mapId, x, y) {
  const entry = findOccupancy(state, mapId, x, y);
  return entry ? [...entry.entityIds] : [];
}

// --- Draft helpers bersama service & reducer ---

function upsertOccupancy(draft, record) {
  const check = validateOccupancy(record);
  if (!check.valid) throw codedError('OCCUPANCY_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.occupancies)) draft.occupancies = [];
  const index = draft.occupancies.findIndex(o => o && o.mapId === record.mapId && o.x === record.x && o.y === record.y);
  if (index >= 0) draft.occupancies[index] = canonicalClone(record);
  else draft.occupancies.push(canonicalClone(record));
}

function removeOccupancy(draft, mapId, x, y) {
  if (!Array.isArray(draft.occupancies)) return;
  draft.occupancies = draft.occupancies.filter(o => !(o && o.mapId === mapId && o.x === x && o.y === y));
}

/**
 * Terapkan ENTITY_MOVED: payload {entityId, from, to,
 * occupanciesAfter, movement?, reservation?}. occupanciesAfter adalah
 * record occupancy hasil penuh untuk tile terdampak (dikosongkan
 * dihapus dari state — record kosong tidak persisten).
 */
export function applyEntityMovedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isNonEmptyString(payload.entityId)
    || !Array.isArray(payload.occupanciesAfter)) {
    throw codedError('OCCUPANCY_INVALID', 'payload ENTITY_MOVED wajib {entityId, occupanciesAfter[]}');
  }
  if (!Array.isArray(draft.occupancies)) draft.occupancies = [];
  for (const record of payload.occupanciesAfter) {
    if (!isPlainObject(record)) throw codedError('OCCUPANCY_INVALID', 'occupanciesAfter berisi non-objek');
    if (Array.isArray(record.entityIds) && record.entityIds.length === 0) {
      removeOccupancy(draft, record.mapId, record.x, record.y);
    } else {
      upsertOccupancy(draft, record);
    }
  }
  if (payload.movement !== null && payload.movement !== undefined) {
    if (!Array.isArray(draft.movements)) draft.movements = [];
    const index = draft.movements.findIndex(m => m && m.id === payload.movement.id);
    if (index >= 0) draft.movements[index] = canonicalClone(payload.movement);
    else draft.movements.push(canonicalClone(payload.movement));
  }
  if (payload.reservation !== null && payload.reservation !== undefined) {
    applyReservationUpdatedToDraft(draft, { reservation: payload.reservation });
  }
}

export function applyReservationCreatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.reservation)) {
    throw codedError('RESERVATION_INVALID', 'payload MOVE_RESERVED wajib {reservation}');
  }
  const check = validateTileReservation(payload.reservation);
  if (!check.valid) throw codedError('RESERVATION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.tileReservations)) draft.tileReservations = [];
  if (draft.tileReservations.some(r => r && r.id === payload.reservation.id)) {
    throw codedError('RESERVATION_DUPLICATE', 'reservasi sudah ada: ' + payload.reservation.id);
  }
  draft.tileReservations.push(canonicalClone(payload.reservation));
  return canonicalClone(payload.reservation);
}

export function applyReservationUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.reservation)) {
    throw codedError('RESERVATION_INVALID', 'payload wajib {reservation} after-state penuh');
  }
  const check = validateTileReservation(payload.reservation);
  if (!check.valid) throw codedError('RESERVATION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.tileReservations)) draft.tileReservations = [];
  const index = draft.tileReservations.findIndex(r => r && r.id === payload.reservation.id);
  if (index < 0) throw codedError('RESERVATION_NOT_FOUND', 'reservasi tidak ditemukan: ' + payload.reservation.id);
  draft.tileReservations[index] = canonicalClone(payload.reservation);
  return canonicalClone(payload.reservation);
}

export function moveReservedReducer(draft, event) {
  applyReservationCreatedToDraft(draft, event.payload);
}
export function tileReservationReleasedReducer(draft, event) {
  applyReservationUpdatedToDraft(draft, event.payload);
}
export function tileReservationExpiredReducer(draft, event) {
  applyReservationUpdatedToDraft(draft, event.payload);
}

/**
 * placeEntity(manager, entityId, mapId, x, y, options?): penempatan
 * awal/relokasi atomik lewat ENTITY_MOVED. Gagal canOccupy = tanpa
 * event & tanpa mutasi.
 */
export function placeEntity(manager, entityId, mapId, x, y, options = {}) {
  const fn = 'placeEntity';
  assertManager(manager, fn);
  const { state, revision } = occupancyView(manager, ['spatial.maps', 'spatial.occupancy']);
  const check = canOccupy(state, entityId, mapId, x, y);
  if (!check.ok) return { ok: false, reason: check.reason, events: [] };
  const from = findEntityPosition(state, entityId);
  if (from && from.mapId === mapId && from.x === x && from.y === y) {
    return { ok: true, changed: false, position: { mapId, x, y }, events: [] };
  }
  const occupanciesAfter = [];
  if (from) {
    const before = findOccupancy(state, from.mapId, from.x, from.y);
    occupanciesAfter.push({
      mapId: from.mapId, x: from.x, y: from.y,
      entityIds: before.entityIds.filter(id => id !== entityId),
    });
  }
  const targetBefore = findOccupancy(state, mapId, x, y);
  occupanciesAfter.push({
    mapId, x, y,
    entityIds: [...new Set([...(targetBefore ? targetBefore.entityIds : []), entityId])].sort(),
  });
  const payload = { entityId, from, to: { mapId, x, y }, occupanciesAfter, movement: null, reservation: null };
  const result = dispatchSystemCommand(manager, {
    systemId: 'spatial-engine', reads: ['spatial.maps', 'spatial.occupancy'], expectedRevision: revision,
    event: {
      type: 'ENTITY_MOVED', targetIds: [entityId], causeType: 'SYSTEM',
      payload,
      effects: [{ system: 'spatial-engine', description: entityId + ' ditempatkan di peta ' + mapId + ' (' + x + ',' + y + ')' }],
    },
    mutator: draft => { applyEntityMovedToDraft(draft, payload); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, changed: true, position: { mapId, x, y }, events: [result.event] };
}

function reservationConflicts(state, candidate) {
  const map = findMap(state, candidate.mapId);
  const tile = map ? getTile(map, candidate.x, candidate.y) : null;
  if (!tile) return 'MAP_NOT_FOUND';
  const active = activeReservationsFor(state, candidate.mapId, candidate.x, candidate.y)
    .filter(r => r.entityId !== candidate.entityId);
  if (active.length === 0) return null;
  if (tile.occupancyMode === 'exclusive') return 'RESERVED_BY_OTHER';
  const occupancy = findOccupancy(state, candidate.mapId, candidate.x, candidate.y);
  const occupantCount = occupancy
    ? occupancy.entityIds.filter(id => id !== candidate.entityId).length : 0;
  return occupantCount + active.length >= tile.capacity ? 'TILE_FULL' : null;
}

/**
 * reserveTile(manager, input): input {entityId, mapId, x, y,
 * routeIndex?, actionPriority?, startTick?, ttlTicks?}. Idempoten:
 * reservasi aktif entity yang sama untuk tile sudah ada → kembalikan
 * yang ada tanpa event baru.
 */
export function reserveTile(manager, input) {
  const fn = 'reserveTile';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib objek');
  const { state, revision } = occupancyView(manager);
  const tick = input.startTick ?? state.currentTime.tick;
  if (!Number.isSafeInteger(tick) || tick < 0) throw new RangeError(fn + ': startTick wajib integer >= 0');
  const routeIndex = input.routeIndex ?? 0;
  const existing = activeReservationsFor(state, input.mapId, input.x, input.y)
    .find(r => r.entityId === input.entityId);
  if (existing) {
    return { ok: true, reservation: canonicalClone(existing), changed: false, events: [] };
  }
  const tileCheck = canOccupyAt(state, input.entityId, input.mapId, input.x, input.y);
  if (!tileCheck.ok) return { ok: false, reason: tileCheck.reason, events: [] };
  const reservation = {
    id: createReservationId(input.entityId, routeIndex, tick),
    entityId: input.entityId,
    mapId: input.mapId,
    x: input.x,
    y: input.y,
    routeIndex,
    actionPriority: input.actionPriority ?? 0,
    arrivalTick: tick,
    expiresTick: tick + (input.ttlTicks ?? DEFAULT_RESERVATION_TTL_TICKS),
    status: 'active',
  };
  if (!Number.isSafeInteger(reservation.actionPriority)) {
    throw new RangeError(fn + ': actionPriority wajib integer');
  }
  const conflict = reservationConflicts(state, reservation);
  if (conflict) return { ok: false, reason: conflict, events: [] };
  const result = dispatchSystemCommand(manager, {
    systemId: 'spatial-engine', reads: ['spatial.maps', 'spatial.occupancy', 'spatial.routes', 'world.time'], expectedRevision: revision,
    event: {
      type: 'MOVE_RESERVED', targetIds: [input.entityId], causeType: 'SYSTEM',
      payload: { reservation },
      effects: [{ system: 'spatial-engine', description: 'Tile (' + input.x + ',' + input.y + ') peta ' + input.mapId + ' direservasi untuk ' + input.entityId }],
    },
    mutator: draft => { applyReservationCreatedToDraft(draft, { reservation }); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, reservation, changed: true, events: [result.event] };
}

// canOccupy mengharuskan entitas belum berada di tile lain; reservasi
// sah untuk tile tujuan yang belum ditempati — karena itu reservasi
// memeriksa keterjangkauan tile saja di sini (posisi entitas tidak
// relevan dengan hak reservasi tile masa depan).
function canOccupyAt(state, entityId, mapId, x, y) {
  const map = findMap(state, mapId);
  if (!map) return { ok: false, reason: 'MAP_NOT_FOUND' };
  if (!isInBounds(map, x, y)) return { ok: false, reason: 'OUT_OF_BOUNDS' };
  const tile = getTile(map, x, y);
  if (!tile || !tile.passable) return { ok: false, reason: 'TILE_IMPASSABLE' };
  return { ok: true, reason: null };
}

export function releaseReservation(manager, reservationId, options = {}) {
  const fn = 'releaseReservation';
  assertManager(manager, fn);
  const { state, revision } = occupancyView(manager, ['spatial.routes']);
  const current = findReservation(state, reservationId);
  if (!current) throw codedError('RESERVATION_NOT_FOUND', 'reservasi tidak ditemukan: ' + reservationId);
  if (current.status !== 'active') {
    return { ok: true, changed: false, reservation: canonicalClone(current), events: [] };
  }
  const after = { ...canonicalClone(current), status: 'released' };
  const result = dispatchSystemCommand(manager, {
    systemId: 'spatial-engine', reads: ['spatial.routes'], expectedRevision: revision,
    event: {
      type: 'TILE_RESERVATION_RELEASED', targetIds: [current.entityId], causeType: 'SYSTEM',
      payload: { reservation: after, reason: options.reason ?? 'released' },
      effects: [{ system: 'spatial-engine', description: 'Reservasi ' + reservationId + ' dilepas' }],
    },
    mutator: draft => { applyReservationUpdatedToDraft(draft, { reservation: after }); },
  });
  if (!result.ok) return { ok: false, result, events: [] };
  return { ok: true, changed: true, reservation: after, events: [result.event] };
}

/** sweepReservations(manager): reservasi aktif dengan expiresTick <= tick kini → expired. */
export function sweepReservations(manager) {
  const fn = 'sweepReservations';
  assertManager(manager, fn);
  const { state } = occupancyView(manager, ['spatial.routes', 'world.time']);
  const tick = state.currentTime.tick;
  const due = (Array.isArray(state.tileReservations) ? state.tileReservations : [])
    .filter(r => r && r.status === 'active' && r.expiresTick <= tick)
    .sort(compareReservations);
  const expiredIds = [];
  const events = [];
  for (const reservation of due) {
    const after = { ...canonicalClone(reservation), status: 'expired' };
    // Revision segar per iterasi: dispatch sebelumnya mengubah revision.
    const { revision } = occupancyView(manager, ['spatial.routes', 'world.time']);
    const result = dispatchSystemCommand(manager, {
      systemId: 'spatial-engine', reads: ['spatial.routes', 'world.time'], expectedRevision: revision,
      event: {
        type: 'TILE_RESERVATION_EXPIRED', targetIds: [reservation.entityId], causeType: 'SYSTEM',
        payload: { reservation: after, reason: 'expired' },
        effects: [{ system: 'spatial-engine', description: 'Reservasi ' + reservation.id + ' kedaluwarsa' }],
      },
      mutator: draft => { applyReservationUpdatedToDraft(draft, { reservation: after }); },
    });
    if (!result.ok) return { ok: false, expiredIds, events, result };
    expiredIds.push(reservation.id);
    events.push(result.event);
  }
  return { ok: true, expiredIds, events };
}

export { reservationConflicts };
