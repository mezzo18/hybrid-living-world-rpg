// Map schema (Blueprint v1.4 §82.1, batch B8): WorldMap/TileRecord/
// Portal tertutup, koordinat integer tile asal kiri-atas (x kanan,
// y bawah), array tile kanonik row-major (y,x) dengan panjang persis
// width*height (missing tile invalid — tanpa default passable
// implisit), occupancy eksklusif per OD-06 kecuali mode shared.
// Layanan createMap/updateTile menulis lewat transaksi resmi;
// updateTile menaikkan map.version sehingga route lama stale.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const WORLD_MAP_FIELDS = Object.freeze([
  'id', 'regionId', 'width', 'height', 'tileSizeMm', 'version', 'tiles', 'portals', 'policyVersion',
]);
export const TILE_FIELDS = Object.freeze([
  'x', 'y', 'terrainId', 'passable', 'movementCostMilli', 'occupancyMode', 'capacity', 'flags',
]);
export const PORTAL_FIELDS = Object.freeze([
  'id', 'fromMapId', 'fromX', 'fromY', 'toMapId', 'toX', 'toY', 'travelTicks', 'accessRuleId',
]);
export const OCCUPANCY_MODES = Object.freeze(['exclusive', 'shared']);
export const MAP_MAX_DIMENSION = 4096;
export const MAP_MAX_TILES = 1000000;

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

export function validateTileRecord(tile, path = 'tile') {
  const errors = [];
  if (!isPlainObject(tile)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: tile === null ? 'null' : typeof tile }] };
  }
  for (const key of Object.keys(tile)) {
    if (!TILE_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of TILE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(tile, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!Number.isSafeInteger(tile.x) || tile.x < 0) err(errors, path + '.x', 'integer >= 0', tile.x);
  if (!Number.isSafeInteger(tile.y) || tile.y < 0) err(errors, path + '.y', 'integer >= 0', tile.y);
  if (!isNonEmptyString(tile.terrainId)) err(errors, path + '.terrainId', 'string tidak kosong', tile.terrainId);
  if (typeof tile.passable !== 'boolean') err(errors, path + '.passable', 'boolean', tile.passable);
  if (!Number.isSafeInteger(tile.movementCostMilli) || tile.movementCostMilli < 1) {
    err(errors, path + '.movementCostMilli', 'integer >= 1', tile.movementCostMilli);
  }
  if (!OCCUPANCY_MODES.includes(tile.occupancyMode)) {
    err(errors, path + '.occupancyMode', OCCUPANCY_MODES.join('|'), tile.occupancyMode);
  }
  if (!Number.isSafeInteger(tile.capacity) || tile.capacity < 1) {
    err(errors, path + '.capacity', 'integer >= 1', tile.capacity);
  } else if (tile.occupancyMode === 'exclusive' && tile.capacity !== 1) {
    err(errors, path + '.capacity', 'harus 1 untuk mode exclusive (OD-06)', tile.capacity);
  }
  if (!Array.isArray(tile.flags) || tile.flags.some(f => !isNonEmptyString(f))
    || new Set(tile.flags).size !== tile.flags.length) {
    err(errors, path + '.flags', 'array string tidak kosong unik', tile.flags);
  }
  return { valid: errors.length === 0, errors };
}

export function validatePortal(portal, path = 'portal') {
  const errors = [];
  if (!isPlainObject(portal)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: portal === null ? 'null' : typeof portal }] };
  }
  for (const key of Object.keys(portal)) {
    if (!PORTAL_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of PORTAL_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(portal, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  return finishPortalValidation(portal, path, errors);
}
function finishPortalValidation(portal, path, errors) {
  if (!isNonEmptyString(portal.id)) err(errors, path + '.id', 'string tidak kosong', portal.id);
  for (const field of ['fromMapId', 'toMapId', 'accessRuleId']) {
    if (!isNonEmptyString(portal[field])) err(errors, path + '.' + field, 'string tidak kosong', portal[field]);
  }
  for (const field of ['fromX', 'fromY', 'toX', 'toY']) {
    if (!Number.isSafeInteger(portal[field]) || portal[field] < 0) {
      err(errors, path + '.' + field, 'integer >= 0', portal[field]);
    }
  }
  if (!Number.isSafeInteger(portal.travelTicks) || portal.travelTicks < 0) {
    err(errors, path + '.travelTicks', 'integer >= 0', portal.travelTicks);
  }
  return { valid: errors.length === 0, errors };
}

export function validateWorldMap(map, path = 'map') {
  const errors = [];
  if (!isPlainObject(map)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: map === null ? 'null' : typeof map }] };
  }
  for (const key of Object.keys(map)) {
    if (!WORLD_MAP_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of WORLD_MAP_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(map, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(map.id)) err(errors, path + '.id', 'string tidak kosong', map.id);
  if (!isNonEmptyString(map.regionId)) err(errors, path + '.regionId', 'string tidak kosong', map.regionId);
  const dimsOk = Number.isSafeInteger(map.width) && Number.isSafeInteger(map.height)
    && map.width >= 1 && map.height >= 1
    && map.width <= MAP_MAX_DIMENSION && map.height <= MAP_MAX_DIMENSION;
  if (!dimsOk) {
    err(errors, path + '.width/height', 'integer 1..' + MAP_MAX_DIMENSION, [map.width, map.height]);
  } else if (map.width * map.height > MAP_MAX_TILES) {
    err(errors, path + '.tiles', 'total tile <= ' + MAP_MAX_TILES, map.width * map.height);
  }
  if (!Number.isSafeInteger(map.tileSizeMm) || map.tileSizeMm < 1) {
    err(errors, path + '.tileSizeMm', 'integer positif', map.tileSizeMm);
  }
  if (!Number.isSafeInteger(map.version) || map.version < 1) {
    err(errors, path + '.version', 'integer >= 1', map.version);
  }
  if (!isNonEmptyString(map.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', map.policyVersion);
  if (!Array.isArray(map.tiles)) {
    err(errors, path + '.tiles', 'array row-major (y,x)', typeof map.tiles);
  } else if (dimsOk) {
    if (map.tiles.length !== map.width * map.height) {
      err(errors, path + '.tiles', 'panjang persis width*height = ' + (map.width * map.height), map.tiles.length);
    } else {
      map.tiles.forEach((tile, i) => {
        const expectedX = i % map.width;
        const expectedY = Math.floor(i / map.width);
        const check = validateTileRecord(tile, path + '.tiles[' + i + ']');
        for (const e of check.errors) errors.push(e);
        if (isPlainObject(tile) && (tile.x !== expectedX || tile.y !== expectedY)) {
          err(errors, path + '.tiles[' + i + ']', 'row-major (x=' + expectedX + ',y=' + expectedY + ')', [tile.x, tile.y]);
        }
      });
    }
  }
  if (!Array.isArray(map.portals)) {
    err(errors, path + '.portals', 'array portal', typeof map.portals);
  } else {
    const portalIds = new Set();
    map.portals.forEach((portal, i) => {
      const p = path + '.portals[' + i + ']';
      const check = validatePortal(portal, p);
      for (const e of check.errors) errors.push(e);
      if (isPlainObject(portal)) {
        if (portalIds.has(portal.id)) err(errors, p + '.id', 'unik per peta', portal.id);
        portalIds.add(portal.id);
        if (dimsOk && portal.fromMapId === map.id) {
          if (portal.fromX >= map.width || portal.fromY >= map.height) {
            err(errors, p + '.fromX/fromY', 'di dalam batas peta asal', [portal.fromX, portal.fromY]);
          }
        } else if (portal.fromMapId !== map.id) {
          err(errors, p + '.fromMapId', 'harus sama dengan id peta pemilik portal', portal.fromMapId);
        }
        if (dimsOk && portal.toMapId === map.id
          && (portal.toX >= map.width || portal.toY >= map.height)) {
          err(errors, p + '.toX/toY', 'di dalam batas peta tujuan sendiri', [portal.toX, portal.toY]);
        }
      }
    });
  }
  return { valid: errors.length === 0, errors };
}

/** Bangun tile row-major dari templat fill (tanpa x/y). */
export function buildUniformTiles(width, height, fill) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new RangeError('buildUniformTiles: width/height wajib integer >= 1');
  }
  const template = {
    terrainId: 'grass', passable: true, movementCostMilli: 1000,
    occupancyMode: 'exclusive', capacity: 1, flags: [],
    ...(fill ?? {}),
  };
  delete template.x;
  delete template.y;
  const tiles = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      tiles.push({ x, y, ...canonicalClone(template) });
    }
  }
  return tiles;
}

/** createWorldMap(input) MURNI: validasi penuh lalu clone kanonik. */
export function createWorldMap(input) {
  if (!isPlainObject(input)) throw new TypeError('createWorldMap: input wajib objek');
  const dimsValid = Number.isSafeInteger(input.width) && Number.isSafeInteger(input.height)
    && input.width >= 1 && input.height >= 1;
  const map = {
    id: input.id,
    regionId: input.regionId,
    width: input.width,
    height: input.height,
    tileSizeMm: input.tileSizeMm,
    version: input.version ?? 1,
    tiles: input.tiles ?? (dimsValid ? buildUniformTiles(input.width, input.height, input.fill) : []),
    portals: input.portals ?? [],
    policyVersion: input.policyVersion,
  };
  const check = validateWorldMap(map);
  if (!check.valid) {
    throw codedError('MAP_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  return canonicalClone(map);
}

export function findMap(state, mapId) {
  return (Array.isArray(state.maps) ? state.maps : []).find(m => m && m.id === mapId) ?? null;
}

export function tileIndex(map, x, y) {
  return y * map.width + x;
}

export function getTile(map, x, y) {
  if (!map || !Number.isSafeInteger(x) || !Number.isSafeInteger(y)
    || x < 0 || y < 0 || x >= map.width || y >= map.height) return null;
  return map.tiles[tileIndex(map, x, y)] ?? null;
}

export function isInBounds(map, x, y) {
  return !!map && Number.isSafeInteger(x) && Number.isSafeInteger(y)
    && x >= 0 && y >= 0 && x < map.width && y < map.height;
}

// --- Draft helpers bersama service & reducer ---

export function applyMapCreatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.map)) {
    throw codedError('MAP_INVALID', 'payload MAP_CREATED wajib {map}');
  }
  const check = validateWorldMap(payload.map);
  if (!check.valid) throw codedError('MAP_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.maps)) draft.maps = [];
  if (draft.maps.some(m => m && m.id === payload.map.id)) {
    throw codedError('MAP_DUPLICATE', 'peta sudah ada: ' + payload.map.id);
  }
  draft.maps.push(canonicalClone(payload.map));
  return canonicalClone(payload.map);
}

export function applyMapUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.map)) {
    throw codedError('MAP_INVALID', 'payload wajib {map} after-state penuh');
  }
  const check = validateWorldMap(payload.map);
  if (!check.valid) throw codedError('MAP_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.maps)) draft.maps = [];
  const index = draft.maps.findIndex(m => m && m.id === payload.map.id);
  if (index < 0) throw codedError('MAP_NOT_FOUND', 'peta tidak ditemukan: ' + payload.map.id);
  draft.maps[index] = canonicalClone(payload.map);
  return canonicalClone(payload.map);
}

export function mapCreatedReducer(draft, event) {
  applyMapCreatedToDraft(draft, event.payload);
}
export function tileUpdatedReducer(draft, event) {
  applyMapUpdatedToDraft(draft, event.payload);
}

/** createMap(manager, input): portal tujuan yang sudah ada harus dalam batas; tujuan yang belum dibuat adalah referensi maju sah (peta bilateral dibuat berurutan, traversal memeriksa keberadaan tujuan). */
export function createMap(manager, input) {
  const fn = 'createMap';
  assertManager(manager, fn);
  const map = createWorldMap(input);
  // Koreksi Tahap G: precondition via readView domain spatial.maps.
  const { view, revision } = createManagerReadView(manager, 'spatial-engine');
  const state = { maps: view.read('spatial.maps') };
  if (findMap(state, map.id)) {
    throw codedError('MAP_DUPLICATE', 'peta sudah ada: ' + map.id);
  }
  for (const portal of map.portals) {
    if (portal.toMapId !== map.id) {
      const destination = findMap(state, portal.toMapId);
      if (destination && (portal.toX >= destination.width || portal.toY >= destination.height)) {
        throw codedError('MAP_INVALID', 'tujuan portal di luar batas peta ' + portal.toMapId);
      }
    }
  }
  const result = dispatchSystemCommand(manager, {
    systemId: 'spatial-engine', reads: ['spatial.maps'], expectedRevision: revision,
    event: {
      type: 'MAP_CREATED', targetIds: [], causeType: 'SYSTEM',
      payload: { map },
      effects: [{ system: 'spatial-engine', description: 'Peta ' + map.id + ' dibuat (' + map.width + 'x' + map.height + ')' }],
    },
    mutator: draft => { applyMapCreatedToDraft(draft, { map }); },
  });
  if (!result.ok) return { ok: false, result, events: [] };
  return { ok: true, map: canonicalClone(map), events: [result.event] };
}

/**
 * updateTile(manager, mapId, tile): ganti satu tile; versi peta naik
 * persis 1 (route lama menjadi stale). Tile berokupan tidak boleh
 * menjadi impassable.
 */
export function updateTile(manager, mapId, tile) {
  const fn = 'updateTile';
  assertManager(manager, fn);
  const { view, revision } = createManagerReadView(manager, 'spatial-engine');
  const state = {
    maps: view.read('spatial.maps'),
    occupancies: view.read('spatial.occupancy'),
  };
  const current = findMap(state, mapId);
  if (!current) throw codedError('MAP_NOT_FOUND', 'peta tidak ditemukan: ' + mapId);
  const check = validateTileRecord(tile);
  if (!check.valid) throw codedError('MAP_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!isInBounds(current, tile.x, tile.y)) {
    throw codedError('MAP_INVALID', 'tile di luar batas peta ' + mapId + ': (' + tile.x + ',' + tile.y + ')');
  }
  if (!tile.passable) {
    const occupants = (Array.isArray(state.occupancies) ? state.occupancies : [])
      .filter(o => o && o.mapId === mapId && o.x === tile.x && o.y === tile.y
        && Array.isArray(o.entityIds) && o.entityIds.length > 0);
    if (occupants.length > 0) {
      throw codedError('TILE_OCCUPIED', 'tile berokupan tidak boleh menjadi impassable: (' + tile.x + ',' + tile.y + ')');
    }
  }
  const after = canonicalClone(current);
  after.tiles[tileIndex(after, tile.x, tile.y)] = canonicalClone(tile);
  after.version = current.version + 1;
  const afterCheck = validateWorldMap(after);
  if (!afterCheck.valid) {
    throw codedError('MAP_INVALID', afterCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  const result = dispatchSystemCommand(manager, {
    systemId: 'spatial-engine', reads: ['spatial.maps', 'spatial.occupancy'], expectedRevision: revision,
    event: {
      type: 'TILE_UPDATED', targetIds: [], causeType: 'SYSTEM',
      payload: { map: after },
      effects: [{ system: 'spatial-engine', description: 'Tile (' + tile.x + ',' + tile.y + ') peta ' + mapId + ' diperbarui ke versi ' + after.version }],
    },
    mutator: draft => { applyMapUpdatedToDraft(draft, { map: after }); },
  });
  if (!result.ok) return { ok: false, result, events: [] };
  return { ok: true, map: after, events: [result.event] };
}
