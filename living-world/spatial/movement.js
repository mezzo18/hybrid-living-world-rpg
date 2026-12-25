// Movement (Blueprint v1.4 §82.3, batch B8): kecepatan integer
// mm/tick dari profil aktor; langkah tile utuh berdurasi
// ceil(tileSizeMm / speedMmPerTick) tick tanpa interpolasi
// otoritatif (renderer boleh interpolasi visual — fungsi murni
// interpolateRoutePosition tidak menyentuh state). Reservasi tile
// berikutnya deterministik; tile tak tersedia → MOVE_BLOCKED dan
// aktor menunggu/replan. Perpindahan occupancy atomik; portal dua
// peta dalam satu transaksi — tujuan tak tersedia = aktor tetap di
// sumber. Event MOVEMENT_STARTED ditambahkan karena §82.4 tidak
// mendaftar event pembuatan record movement yang persisten —
// dicatat untuk audit Pegi (bersama event reservasi di occupancy.js).
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { findMap, getTile, isInBounds } from './map-schema.js';
import {
  activeReservationsFor,
  applyEntityMovedToDraft,
  applyReservationUpdatedToDraft,
  canOccupy,
  createReservationId,
  findEntityPosition,
  findOccupancy,
  findReservation,
  releaseReservation,
  reserveTile,
  sweepReservations,
} from './occupancy.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const MOVEMENT_FIELDS = Object.freeze([
  'id', 'entityId', 'mapId', 'route', 'routeIndex', 'mapVersion', 'status',
  'speedMmPerTick', 'tileSizeMm', 'ticksIntoStep', 'startedTick', 'updatedTick',
  'policyVersion',
]);
export const MOVEMENT_STATUSES = Object.freeze(['active', 'blocked', 'completed', 'cancelled']);
export const MOVE_BLOCKED_REASONS = Object.freeze([
  'TILE_OCCUPIED', 'TILE_FULL', 'RESERVED_BY_OTHER', 'TILE_IMPASSABLE',
  'MAP_VERSION_STALE', 'MAP_NOT_FOUND', 'OUT_OF_BOUNDS',
]);
export const DEFAULT_MOVEMENT_POLICY_VERSION = 'spatial-movement-v1';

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
// Koreksi Tahap G: precondition layanan movement dibaca lewat
// SystemReadView spatial-engine (partial state segar + revision),
// bukan getState penuh.
function spatialView(manager, domains = ['spatial.maps', 'spatial.occupancy', 'spatial.routes', 'world.time']) {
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
function coordValid(c) {
  return isPlainObject(c) && Number.isSafeInteger(c.x) && Number.isSafeInteger(c.y);
}

export function validateMovement(movement, path = 'movement') {
  const errors = [];
  if (!isPlainObject(movement)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: movement === null ? 'null' : typeof movement }] };
  }
  for (const key of Object.keys(movement)) {
    if (!MOVEMENT_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of MOVEMENT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(movement, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(movement.id)) err(errors, path + '.id', 'string tidak kosong', movement.id);
  if (!isNonEmptyString(movement.entityId)) err(errors, path + '.entityId', 'string tidak kosong', movement.entityId);
  if (!isNonEmptyString(movement.mapId)) err(errors, path + '.mapId', 'string tidak kosong', movement.mapId);
  if (!Array.isArray(movement.route) || movement.route.length === 0
    || movement.route.some(c => !coordValid(c) || c.x < 0 || c.y < 0)) {
    err(errors, path + '.route', 'array koordinat tidak kosong', movement.route);
  } else {
    for (let i = 1; i < movement.route.length; i++) {
      const d = Math.abs(movement.route[i].x - movement.route[i - 1].x)
        + Math.abs(movement.route[i].y - movement.route[i - 1].y);
      if (d !== 1) err(errors, path + '.route[' + i + ']', 'langkah 4-arah bersebelahan', movement.route[i]);
    }
  }
  if (!Number.isSafeInteger(movement.routeIndex) || movement.routeIndex < 0
    || (Array.isArray(movement.route) && movement.routeIndex > movement.route.length - 1)) {
    err(errors, path + '.routeIndex', 'integer 0..route.length-1', movement.routeIndex);
  }
  if (!Number.isSafeInteger(movement.mapVersion) || movement.mapVersion < 1) {
    err(errors, path + '.mapVersion', 'integer >= 1', movement.mapVersion);
  }
  if (!MOVEMENT_STATUSES.includes(movement.status)) {
    err(errors, path + '.status', MOVEMENT_STATUSES.join('|'), movement.status);
  }
  if (!Number.isSafeInteger(movement.speedMmPerTick) || movement.speedMmPerTick < 1) {
    err(errors, path + '.speedMmPerTick', 'integer >= 1', movement.speedMmPerTick);
  }
  if (!Number.isSafeInteger(movement.tileSizeMm) || movement.tileSizeMm < 1) {
    err(errors, path + '.tileSizeMm', 'integer >= 1', movement.tileSizeMm);
  }
  if (!Number.isSafeInteger(movement.ticksIntoStep) || movement.ticksIntoStep < 0) {
    err(errors, path + '.ticksIntoStep', 'integer >= 0', movement.ticksIntoStep);
  }
  for (const field of ['startedTick', 'updatedTick']) {
    if (!Number.isSafeInteger(movement[field]) || movement[field] < 0) err(errors, path + '.' + field, 'integer >= 0', movement[field]);
  }
  if (!isNonEmptyString(movement.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', movement.policyVersion);
  return { valid: errors.length === 0, errors };
}

export function createMovementId(entityId, startedTick) {
  if (!isNonEmptyString(entityId)) throw new TypeError('createMovementId: entityId wajib string tidak kosong');
  if (!Number.isSafeInteger(startedTick) || startedTick < 0) throw new RangeError('createMovementId: startedTick wajib integer >= 0');
  return 'move_' + hashString53(stableStringify([entityId, startedTick]));
}

/** Durasi satu langkah tile penuh: ceil(tileSizeMm / speedMmPerTick), integer saja. */
export function stepDurationTicks(tileSizeMm, speedMmPerTick) {
  if (!Number.isSafeInteger(tileSizeMm) || tileSizeMm < 1
    || !Number.isSafeInteger(speedMmPerTick) || speedMmPerTick < 1) {
    throw new RangeError('stepDurationTicks: tileSizeMm/speedMmPerTick wajib integer >= 1');
  }
  return Math.floor((tileSizeMm + speedMmPerTick - 1) / speedMmPerTick);
}

export function findMovement(state, movementId) {
  return (Array.isArray(state.movements) ? state.movements : [])
    .find(m => m && m.id === movementId) ?? null;
}
export function findMovementByEntity(state, entityId) {
  return (Array.isArray(state.movements) ? state.movements : [])
    .find(m => m && m.entityId === entityId
      && (m.status === 'active' || m.status === 'blocked')) ?? null;
}

export function applyMovementStartedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.movement)) {
    throw codedError('MOVEMENT_INVALID', 'payload MOVEMENT_STARTED wajib {movement}');
  }
  return upsertMovement(draft, payload.movement, true);
}
export function applyMovementUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.movement)) {
    throw codedError('MOVEMENT_INVALID', 'payload wajib {movement} after-state penuh');
  }
  return upsertMovement(draft, payload.movement, false);
}
function upsertMovement(draft, movement, mustBeNew) {
  const check = validateMovement(movement);
  if (!check.valid) throw codedError('MOVEMENT_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.movements)) draft.movements = [];
  const index = draft.movements.findIndex(m => m && m.id === movement.id);
  if (mustBeNew && index >= 0) throw codedError('MOVEMENT_DUPLICATE', 'movement sudah ada: ' + movement.id);
  if (!mustBeNew && index < 0) throw codedError('MOVEMENT_NOT_FOUND', 'movement tidak ditemukan: ' + movement.id);
  if (index >= 0) draft.movements[index] = canonicalClone(movement);
  else draft.movements.push(canonicalClone(movement));
  return canonicalClone(movement);
}

export function movementStartedReducer(draft, event) {
  applyMovementStartedToDraft(draft, event.payload);
}
export function entityMovedReducer(draft, event) {
  applyEntityMovedToDraft(draft, event.payload);
}
export function moveBlockedReducer(draft, event) {
  applyMovementUpdatedToDraft(draft, event.payload);
}
export function portalTraversedReducer(draft, event) {
  applyEntityMovedToDraft(draft, event.payload);
}
export function movementUpdatedReducer(draft, event) {
  applyMovementUpdatedToDraft(draft, event.payload);
}

/**
 * startMovement(manager, entityId, route, options{speedMmPerTick,
 * mapVersion?, tick?}): route[0] wajib posisi kini entitas; langkah
 * 4-arah; versi peta route wajib sama dengan versi kini (default
 * versi kini). Route satu tile = langsung completed tanpa event
 * langkah (record tetap dibuat agar siklus deterministik).
 */
export function startMovement(manager, entityId, route, options = {}) {
  const fn = 'startMovement';
  assertManager(manager, fn);
  if (!isNonEmptyString(entityId)) throw new TypeError(fn + ': entityId wajib string tidak kosong');
  const { state, revision } = spatialView(manager);
  const position = findEntityPosition(state, entityId);
  if (!position) return { ok: false, reason: 'ENTITY_NOT_PLACED', events: [] };
  const map = findMap(state, position.mapId);
  if (!map) return { ok: false, reason: 'MAP_NOT_FOUND', events: [] };
  if (!Array.isArray(route) || route.length === 0 || route.some(c => !coordValid(c))) {
    throw new TypeError(fn + ': route wajib array koordinat tidak kosong');
  }
  if (route[0].x !== position.x || route[0].y !== position.y) {
    return { ok: false, reason: 'ROUTE_START_MISMATCH', events: [] };
  }
  const mapVersion = options.mapVersion ?? map.version;
  if (mapVersion !== map.version) return { ok: false, reason: 'MAP_VERSION_STALE', events: [] };
  for (let i = 1; i < route.length; i++) {
    const d = Math.abs(route[i].x - route[i - 1].x) + Math.abs(route[i].y - route[i - 1].y);
    if (d !== 1) return { ok: false, reason: 'ROUTE_NOT_ADJACENT', events: [] };
  }
  for (const c of route) {
    if (!isInBounds(map, c.x, c.y)) return { ok: false, reason: 'OUT_OF_BOUNDS', events: [] };
    const tile = getTile(map, c.x, c.y);
    if (!tile || !tile.passable) return { ok: false, reason: 'TILE_IMPASSABLE', events: [] };
  }
  const existing = findMovementByEntity(state, entityId);
  if (existing) return { ok: false, reason: 'MOVEMENT_ACTIVE', movement: canonicalClone(existing), events: [] };
  const speed = options.speedMmPerTick;
  if (!Number.isSafeInteger(speed) || speed < 1) {
    throw new RangeError(fn + ': speedMmPerTick wajib integer >= 1 (profil gerakan aktor)');
  }
  const tick = options.tick ?? state.currentTime.tick;
  const movement = {
    id: createMovementId(entityId, tick),
    entityId,
    mapId: map.id,
    route: route.map(c => ({ x: c.x, y: c.y })),
    routeIndex: 0,
    mapVersion: map.version,
    status: route.length === 1 ? 'completed' : 'active',
    speedMmPerTick: speed,
    tileSizeMm: map.tileSizeMm,
    ticksIntoStep: 0,
    startedTick: tick,
    updatedTick: tick,
    policyVersion: options.policyVersion ?? DEFAULT_MOVEMENT_POLICY_VERSION,
  };
  const result = dispatchSystemCommand(manager, {
    systemId: 'spatial-engine', reads: ['spatial.maps', 'spatial.occupancy', 'spatial.routes', 'world.time'], expectedRevision: revision,
    event: {
      type: 'MOVEMENT_STARTED', targetIds: [entityId], causeType: 'SYSTEM',
      payload: { movement },
      effects: [{ system: 'spatial-engine', description: 'Gerakan ' + entityId + ' dimulai (' + route.length + ' tile)' }],
    },
    mutator: draft => { applyMovementStartedToDraft(draft, { movement }); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, movement, events: [result.event] };
}

function occupancyAfterMove(state, entityId, from, to) {
  const records = [];
  const fromBefore = findOccupancy(state, from.mapId, from.x, from.y);
  records.push({
    mapId: from.mapId, x: from.x, y: from.y,
    entityIds: (fromBefore ? fromBefore.entityIds : []).filter(id => id !== entityId),
  });
  const toBefore = findOccupancy(state, to.mapId, to.x, to.y);
  records.push({
    mapId: to.mapId, x: to.x, y: to.y,
    entityIds: [...new Set([...(toBefore ? toBefore.entityIds : []), entityId])].sort(),
  });
  return records;
}

function blockReason(state, movement, next) {
  const map = findMap(state, movement.mapId);
  if (!map) return 'MAP_NOT_FOUND';
  if (movement.mapVersion !== map.version) return 'MAP_VERSION_STALE';
  if (!isInBounds(map, next.x, next.y)) return 'OUT_OF_BOUNDS';
  const tile = getTile(map, next.x, next.y);
  if (!tile || !tile.passable) return 'TILE_IMPASSABLE';
  // Occupancy tujuan (entitas sendiri di tile asal tidak relevan —
  // canOccupy publik menolak ENTITY_ELSEWHERE, langkah gerak bukan
  // relokasi implisit sehingga verdict occupancy dihitung langsung).
  const occupancy = findOccupancy(state, movement.mapId, next.x, next.y);
  const others = occupancy ? occupancy.entityIds.filter(id => id !== movement.entityId) : [];
  if (tile.occupancyMode === 'exclusive' && others.length > 0) return 'TILE_OCCUPIED';
  if (tile.occupancyMode === 'shared' && others.length >= tile.capacity) return 'TILE_FULL';
  const reservedByOther = activeReservationsFor(state, movement.mapId, next.x, next.y)
    .filter(r => r.entityId !== movement.entityId);
  if (reservedByOther.length > 0) {
    if (tile.occupancyMode === 'exclusive') return 'RESERVED_BY_OTHER';
    if (others.length + reservedByOther.length >= tile.capacity) return 'TILE_FULL';
  }
  return null;
}

function attemptStep(manager, movement, tick) {
  const { state, revision } = spatialView(manager, ['spatial.maps', 'spatial.occupancy', 'spatial.routes']);
  const next = movement.route[movement.routeIndex + 1];
  const reason = blockReason(state, movement, next);
  if (reason) {
    const after = {
      ...canonicalClone(movement), status: 'blocked',
      ticksIntoStep: 0, updatedTick: tick,
    };
    const result = dispatchSystemCommand(manager, {
      systemId: 'spatial-engine', reads: ['spatial.maps', 'spatial.occupancy', 'spatial.routes'], expectedRevision: revision,
      event: {
        type: 'MOVE_BLOCKED', targetIds: [movement.entityId], causeType: 'SYSTEM',
        payload: { movement: after, reason },
        effects: [{ system: 'spatial-engine', description: movement.entityId + ' terblokir di (' + next.x + ',' + next.y + '): ' + reason }],
      },
      mutator: draft => { applyMovementUpdatedToDraft(draft, { movement: after }); },
    });
    if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
    return { ok: false, reason, movement: after, events: [result.event] };
  }
  const from = findEntityPosition(state, movement.entityId);
  const to = { mapId: movement.mapId, x: next.x, y: next.y };
  const occupanciesAfter = occupancyAfterMove(state, movement.entityId, from, to);
  const nextIndex = movement.routeIndex + 1;
  const finished = nextIndex >= movement.route.length - 1;
  const movementAfter = {
    ...canonicalClone(movement),
    routeIndex: nextIndex,
    ticksIntoStep: 0,
    status: finished ? 'completed' : 'active',
    updatedTick: tick,
  };
  const ownReservation = activeReservationsFor(state, movement.mapId, next.x, next.y)
    .find(r => r.entityId === movement.entityId);
  const reservationAfter = ownReservation
    ? { ...canonicalClone(ownReservation), status: 'fulfilled' } : null;
  const payload = {
    entityId: movement.entityId, from, to, occupanciesAfter,
    movement: movementAfter, reservation: reservationAfter,
  };
  const result = dispatchSystemCommand(manager, {
    systemId: 'spatial-engine', reads: ['spatial.maps', 'spatial.occupancy', 'spatial.routes'], expectedRevision: revision,
    event: {
      type: 'ENTITY_MOVED', targetIds: [movement.entityId], causeType: 'SYSTEM',
      payload,
      effects: [{ system: 'spatial-engine', description: movement.entityId + ' berpindah ke (' + next.x + ',' + next.y + ')' }],
    },
    mutator: draft => { applyEntityMovedToDraft(draft, payload); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, movement: movementAfter, events: [result.event] };
}

/**
 * advanceMovement(manager, entityId, ticks, options?): majukan
 * gerakan aktif entitas sejumlah tick integer. Setiap langkah tile
 * utuh memakan stepDurationTicks; sisa tick terakumulasi integer di
 * ticksIntoStep (chunk invariance: 1+N ≡ N+1 bila tak terblokir).
 * Reservasi kedaluwarsa disapu dulu. Blocker di tengah: progres
 * langkah direset dan sisa tick terbuang (aktor menunggu/replan).
 */
export function advanceMovement(manager, entityId, ticks, options = {}) {
  const fn = 'advanceMovement';
  assertManager(manager, fn);
  if (!Number.isSafeInteger(ticks) || ticks < 0) throw new RangeError(fn + ': ticks wajib integer >= 0');
  const events = [];
  const swept = sweepReservations(manager);
  if (!swept.ok) return { ok: false, reason: 'DISPATCH_FAILED', events };
  events.push(...swept.events);
  const { state } = spatialView(manager, ['spatial.routes', 'world.time']);
  let movement = findMovementByEntity(state, entityId);
  if (!movement) return { ok: false, reason: 'MOVEMENT_NOT_FOUND', events };
  const tick = options.tick ?? state.currentTime.tick;
  if (movement.status === 'blocked') {
    return { ok: false, reason: 'MOVEMENT_BLOCKED', movement: canonicalClone(movement), events };
  }
  const duration = stepDurationTicks(movement.tileSizeMm, movement.speedMmPerTick);
  let accumulated = movement.ticksIntoStep + ticks;
  let steps = 0;
  while (accumulated >= duration && movement.routeIndex < movement.route.length - 1) {
    accumulated -= duration;
    const stepped = attemptStep(manager, movement, tick);
    events.push(...(stepped.events ?? []));
    if (!stepped.ok) {
      return {
        ok: false, reason: stepped.reason,
        movement: stepped.movement ?? canonicalClone(movement), events,
      };
    }
    movement = stepped.movement;
    steps += 1;
    if (movement.status === 'completed') break;
  }
  if (movement.status === 'active' && movement.ticksIntoStep !== accumulated) {
    const after = {
      ...canonicalClone(movement), ticksIntoStep: accumulated, updatedTick: tick,
    };
    const { revision } = spatialView(manager, ['spatial.routes', 'world.time']);
    const result = dispatchSystemCommand(manager, {
      systemId: 'spatial-engine', reads: ['spatial.routes', 'world.time'], expectedRevision: revision,
      event: {
        type: 'MOVEMENT_UPDATED', targetIds: [entityId], causeType: 'SYSTEM',
        payload: { movement: after },
        effects: [{ system: 'spatial-engine', description: 'Progres gerakan ' + entityId + ' ' + accumulated + '/' + duration + ' tick' }],
      },
      mutator: draft => { applyMovementUpdatedToDraft(draft, { movement: after }); },
    });
    if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', movement, events };
    events.push(result.event);
    movement = after;
  }
  return { ok: true, movement: canonicalClone(movement), steps, events };
}

/**
 * reserveNextTile(manager, entityId, options{actionPriority?,
 * ttlTicks?}): reservasi tile berikutnya pada route aktif entitas.
 * Reuse occupancy.reserveTile dengan routeIndex berikutnya.
 */
export function reserveNextTile(manager, entityId, options = {}) {
  const fn = 'reserveNextTile';
  assertManager(manager, fn);
  const { state } = spatialView(manager, ['spatial.routes']);
  const movement = findMovementByEntity(state, entityId);
  if (!movement) return { ok: false, reason: 'MOVEMENT_NOT_FOUND', events: [] };
  if (movement.status !== 'active') return { ok: false, reason: 'MOVEMENT_NOT_ACTIVE', events: [] };
  const next = movement.route[movement.routeIndex + 1];
  if (!next) return { ok: false, reason: 'ROUTE_FINISHED', events: [] };
  return reserveTile(manager, {
    entityId, mapId: movement.mapId, x: next.x, y: next.y,
    routeIndex: movement.routeIndex + 1,
    actionPriority: options.actionPriority ?? 0,
    startTick: options.startTick,
    ttlTicks: options.ttlTicks,
  });
}

/**
 * cancelMovement(manager, entityId): gerakan aktif/blocked →
 * cancelled; reservasi aktif entitas dilepas dalam transaksi sama
 * tidak dimungkinkan lintas-event — pelepasan dilakukan layanan
 * eksplisit releaseReservation oleh pemanggil.
 */
export function cancelMovement(manager, entityId) {
  const fn = 'cancelMovement';
  assertManager(manager, fn);
  const { state, revision } = spatialView(manager, ['spatial.routes', 'world.time']);
  const movement = findMovementByEntity(state, entityId);
  if (!movement) {
    const any = (Array.isArray(state.movements) ? state.movements : [])
      .filter(m => m && m.entityId === entityId).pop() ?? null;
    if (!any) throw codedError('MOVEMENT_NOT_FOUND', 'movement tidak ditemukan untuk: ' + entityId);
    return { ok: true, changed: false, movement: canonicalClone(any), events: [] };
  }
  const tick = state.currentTime.tick;
  const after = {
    ...canonicalClone(movement), status: 'cancelled', updatedTick: tick,
  };
  const result = dispatchSystemCommand(manager, {
    systemId: 'spatial-engine', reads: ['spatial.routes', 'world.time'], expectedRevision: revision,
    event: {
      type: 'MOVEMENT_UPDATED', targetIds: [entityId], causeType: 'SYSTEM',
      payload: { movement: after, outcome: 'cancelled' },
      effects: [{ system: 'spatial-engine', description: 'Gerakan ' + entityId + ' dibatalkan' }],
    },
    mutator: draft => { applyMovementUpdatedToDraft(draft, { movement: after }); },
  });
  if (!result.ok) return { ok: false, result, events: [] };
  return { ok: true, changed: true, movement: after, events: [result.event] };
}

/**
 * traversePortal(manager, entityId, portalId, options{allowedAccessRuleIds?}):
 * satu transaksi lintas peta. Tujuan tak tersedia → aktor tetap di
 * sumber, tanpa event. Entitas dengan gerakan aktif tidak boleh
 * memakai portal.
 */
export function traversePortal(manager, entityId, portalId, options = {}) {
  const fn = 'traversePortal';
  assertManager(manager, fn);
  const { state, revision } = spatialView(manager, ['spatial.maps', 'spatial.occupancy', 'spatial.routes']);
  const from = findEntityPosition(state, entityId);
  if (!from) return { ok: false, reason: 'ENTITY_NOT_PLACED', events: [] };
  if (findMovementByEntity(state, entityId)) {
    return { ok: false, reason: 'MOVEMENT_ACTIVE', events: [] };
  }
  const sourceMap = findMap(state, from.mapId);
  const portal = sourceMap && Array.isArray(sourceMap.portals)
    ? sourceMap.portals.find(p => p && p.id === portalId) : null;
  if (!portal) return { ok: false, reason: 'PORTAL_NOT_FOUND', events: [] };
  if (portal.fromMapId !== from.mapId || portal.fromX !== from.x || portal.fromY !== from.y) {
    return { ok: false, reason: 'PORTAL_NOT_AT_SOURCE', events: [] };
  }
  if (Array.isArray(options.allowedAccessRuleIds)
    && !options.allowedAccessRuleIds.includes(portal.accessRuleId)) {
    return { ok: false, reason: 'PORTAL_ACCESS_DENIED', events: [] };
  }
  const destinationMap = findMap(state, portal.toMapId);
  if (!destinationMap) return { ok: false, reason: 'MAP_NOT_FOUND', events: [] };
  const occupantCheck = canOccupy(state, entityId, portal.toMapId, portal.toX, portal.toY);
  if (!occupantCheck.ok) {
    // ENTITY_ELSEWHERE wajar (entitas di sumber) — occupancy tujuan
    // diperiksa langsung; hanya konflik nyata yang menolak.
    const tile = getTile(destinationMap, portal.toX, portal.toY);
    if (!tile || !tile.passable) return { ok: false, reason: 'DESTINATION_UNAVAILABLE', events: [] };
    const occupancy = findOccupancy(state, portal.toMapId, portal.toX, portal.toY);
    const others = occupancy ? occupancy.entityIds.filter(id => id !== entityId) : [];
    const full = tile.occupancyMode === 'exclusive' ? others.length > 0 : others.length >= tile.capacity;
    const reserved = activeReservationsFor(state, portal.toMapId, portal.toX, portal.toY)
      .some(r => r.entityId !== entityId)
      && (tile.occupancyMode === 'exclusive' || others.length + activeReservationsFor(state, portal.toMapId, portal.toX, portal.toY).filter(r => r.entityId !== entityId).length >= tile.capacity);
    if (full || reserved) return { ok: false, reason: 'DESTINATION_UNAVAILABLE', events: [] };
  }
  const to = { mapId: portal.toMapId, x: portal.toX, y: portal.toY };
  const occupanciesAfter = occupancyAfterMove(state, entityId, from, to);
  const payload = {
    entityId, from, to, portalId, occupanciesAfter, movement: null, reservation: null,
  };
  const result = dispatchSystemCommand(manager, {
    systemId: 'spatial-engine', reads: ['spatial.maps', 'spatial.occupancy', 'spatial.routes'], expectedRevision: revision,
    event: {
      type: 'PORTAL_TRAVERSED', targetIds: [entityId], causeType: 'SYSTEM',
      payload,
      effects: [{ system: 'spatial-engine', description: entityId + ' melewati portal ' + portalId + ' ke peta ' + portal.toMapId }],
    },
    mutator: draft => { applyEntityMovedToDraft(draft, payload); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, position: to, events: [result.event] };
}

/**
 * interpolateRoutePosition(movement, progressMilli) MURNI VISUAL:
 * posisi sprite terinterpolasi antara tile kini dan berikutnya dari
 * ticksIntoStep/durasi. TIDAK PERNAH menulis state — renderer saja.
 */
export function interpolateRoutePosition(movement, progressMilli = null) {
  const check = validateMovement(movement);
  if (!check.valid) throw codedError('MOVEMENT_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  const current = movement.route[movement.routeIndex];
  const next = movement.route[movement.routeIndex + 1] ?? current;
  const duration = stepDurationTicks(movement.tileSizeMm, movement.speedMmPerTick);
  const progress = progressMilli ?? Math.floor((movement.ticksIntoStep * 100000) / Math.max(1, duration));
  if (!Number.isSafeInteger(progress) || progress < 0 || progress > 100000) {
    throw new RangeError('interpolateRoutePosition: progressMilli wajib integer 0..100000');
  }
  const lerp = (a, b) => a + Math.floor(((b - a) * progress) / 100000);
  return {
    mapId: movement.mapId,
    x: lerp(current.x, next.x),
    y: lerp(current.y, next.y),
    progressMilli: progress,
    authoritative: false,
  };
}

export { releaseReservation, findReservation, createReservationId };
