// Observation (Blueprint v1.4 §79.2–79.3, batch B6): record pengamatan
// satu agen atas satu entitas pada satu tick, registry skema nilai
// per predicate, Bresenham integer deterministik (tie x-major lalu
// y-major), dan canObserve jujur tiga-nilai VISIBLE/NOT_VISIBLE/
// UNKNOWN. Observasi adalah klaim persepsi agen — bukan world truth.
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';

export const OBSERVATION_MODALITIES = Object.freeze(['visual', 'auditory', 'social', 'document', 'system-notice']);
export const OBSERVATION_FIELDS = Object.freeze([
  'id', 'observerId', 'observedEntityId', 'predicate', 'value', 'modality',
  'locationId', 'observedTick', 'sourceEventId', 'reliabilityMilli',
  'visibilityPolicyVersion',
]);
export const OBSERVATION_INPUT_FIELDS = Object.freeze([
  'observerId', 'observedEntityId', 'predicate', 'value', 'modality',
  'locationId', 'observedTick', 'sourceEventId', 'reliabilityMilli',
  'visibilityPolicyVersion',
]);
export const OBSERVATION_RESULTS = Object.freeze(['VISIBLE', 'NOT_VISIBLE', 'UNKNOWN']);
export const DEFAULT_VISUAL_RANGE_TILES = 8;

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

/** JSON-safe check: dapat distabilkan kanonik tanpa kehilangan/undefined. */
export function isJsonSafeValue(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonSafeValue);
  if (isPlainObject(value)) return Object.values(value).every(isJsonSafeValue);
  return false;
}

/** Validasi ObservationRecord tertutup (§79.2). */
export function validateObservationRecord(record, path = 'observation') {
  const errors = [];
  if (!isPlainObject(record)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: record === null ? 'null' : typeof record }] };
  }
  for (const key of Object.keys(record)) {
    if (!OBSERVATION_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of OBSERVATION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(record, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(record.id)) err(errors, path + '.id', 'string tidak kosong', record.id);
  if (!isNonEmptyString(record.observerId)) err(errors, path + '.observerId', 'string tidak kosong', record.observerId);
  if (record.observedEntityId !== null && !isNonEmptyString(record.observedEntityId)) {
    err(errors, path + '.observedEntityId', 'string tidak kosong | null', record.observedEntityId);
  }
  if (!isNonEmptyString(record.predicate)) err(errors, path + '.predicate', 'string tidak kosong', record.predicate);
  if (!Object.prototype.hasOwnProperty.call(record, 'value') || !isJsonSafeValue(record.value)) {
    err(errors, path + '.value', 'JSON-safe value', typeof record.value);
  }
  if (!OBSERVATION_MODALITIES.includes(record.modality)) {
    err(errors, path + '.modality', OBSERVATION_MODALITIES.join('|'), record.modality);
  }
  if (record.locationId !== null && !isNonEmptyString(record.locationId)) {
    err(errors, path + '.locationId', 'string tidak kosong | null', record.locationId);
  }
  if (!Number.isSafeInteger(record.observedTick) || record.observedTick < 0) {
    err(errors, path + '.observedTick', 'integer >= 0', record.observedTick);
  }
  if (record.sourceEventId !== null && !isNonEmptyString(record.sourceEventId)) {
    err(errors, path + '.sourceEventId', 'string tidak kosong | null', record.sourceEventId);
  }
  if (!Number.isSafeInteger(record.reliabilityMilli) || record.reliabilityMilli < 0 || record.reliabilityMilli > 100000) {
    err(errors, path + '.reliabilityMilli', 'integer 0..100000', record.reliabilityMilli);
  }
  if (!isNonEmptyString(record.visibilityPolicyVersion)) {
    err(errors, path + '.visibilityPolicyVersion', 'string tidak kosong', record.visibilityPolicyVersion);
  }
  return { valid: errors.length === 0, errors };
}

/** ID observasi deterministik dari tuple pengamatan (§79.2) — termasuk nilai, agar klaim berbeda tidak bertabrakan. */
export function createObservationId({ observerId, observedEntityId, predicate, value, modality, observedTick, sourceEventId }) {
  return 'obs_' + hashString53(stableStringify([
    observerId, observedEntityId, predicate, stableStringify(value), modality, observedTick, sourceEventId,
  ]));
}

/**
 * Registry skema nilai per predicate (§79.2): {predicate: valueType}
 * dengan valueType ∈ string|number|boolean|object|array|any.
 * Bila registry diberikan, predicate tak terdaftar ditolak.
 */
export function createPredicateRegistry(definitions = {}) {
  if (!isPlainObject(definitions)) {
    throw new TypeError('createPredicateRegistry: definitions wajib plain object {predicate: valueType}');
  }
  const types = new Set(['string', 'number', 'boolean', 'object', 'array', 'any']);
  const byPredicate = new Map();
  for (const [predicate, valueType] of Object.entries(definitions)) {
    if (!isNonEmptyString(predicate) || !types.has(valueType)) {
      throw new TypeError('createPredicateRegistry: definisi tidak sah untuk ' + String(predicate));
    }
    byPredicate.set(predicate, valueType);
  }
  return Object.freeze({
    has(predicate) { return byPredicate.has(predicate); },
    valueTypeOf(predicate) { return byPredicate.get(predicate) ?? null; },
    predicates() { return [...byPredicate.keys()].sort(); },
  });
}

export function resolvePredicateRegistry(input) {
  if (input === null || input === undefined) return null;
  if (typeof input.has === 'function' && typeof input.valueTypeOf === 'function') return input;
  if (isPlainObject(input)) return createPredicateRegistry(input);
  throw new TypeError('resolvePredicateRegistry: input wajib registry, plain object, atau null (permisif)');
}

/** Validasi nilai observasi terhadap registry (null registry = permisif). */
export function validateObservationValue(predicate, value, registry = null) {
  const resolved = resolvePredicateRegistry(registry);
  if (!isJsonSafeValue(value)) {
    throw codedError('OBSERVATION_VALUE_INVALID', 'value predicate ' + predicate + ' wajib JSON-safe');
  }
  if (!resolved) return true;
  const expected = resolved.valueTypeOf(predicate);
  if (!expected) {
    throw codedError('OBSERVATION_PREDICATE_UNREGISTERED', 'predicate tidak terdaftar: ' + predicate);
  }
  if (expected === 'any') return true;
  const actual = Array.isArray(value) ? 'array' : (value === null ? 'object' : typeof value);
  if (actual !== expected) {
    throw codedError('OBSERVATION_VALUE_INVALID',
      'value predicate ' + predicate + ' wajib ' + expected + ', diterima ' + actual);
  }
  return true;
}

/**
 * createObservation(input, context) (§79.5): bangun record tervalidasi
 * dengan ID deterministik. context {tick (default observedTick),
 * knownCharacterIds? (Iterable — observer wajib terdaftar bila
 * diberikan), predicateRegistry?}. Input tertutup OBSERVATION_INPUT_FIELDS.
 */
export function createObservation(input, context = {}) {
  if (!isPlainObject(input)) throw new TypeError('createObservation: input wajib objek');
  for (const key of Object.keys(input)) {
    if (!OBSERVATION_INPUT_FIELDS.includes(key)) {
      throw new TypeError('createObservation: field input tidak dikenal: ' + key);
    }
  }
  if (!isNonEmptyString(input.observerId)) throw new TypeError('createObservation: observerId wajib string tidak kosong');
  if (context.knownCharacterIds !== undefined && context.knownCharacterIds !== null) {
    const known = context.knownCharacterIds instanceof Set
      ? context.knownCharacterIds : new Set(context.knownCharacterIds);
    if (!known.has(input.observerId)) {
      throw codedError('OBSERVATION_OBSERVER_UNKNOWN', 'observer tidak terdaftar: ' + input.observerId);
    }
  }
  const observedTick = input.observedTick ?? context.tick;
  if (!Number.isSafeInteger(observedTick) || observedTick < 0) {
    throw new RangeError('createObservation: observedTick/context.tick wajib integer >= 0');
  }
  if (!Number.isSafeInteger(input.reliabilityMilli) || input.reliabilityMilli < 0 || input.reliabilityMilli > 100000) {
    throw new RangeError('createObservation: reliabilityMilli wajib integer 0..100000');
  }
  validateObservationValue(input.predicate, input.value, context.predicateRegistry ?? null);
  const record = {
    id: null,
    observerId: input.observerId,
    observedEntityId: input.observedEntityId ?? null,
    predicate: input.predicate,
    value: canonicalClone(input.value),
    modality: input.modality,
    locationId: input.locationId ?? null,
    observedTick,
    sourceEventId: input.sourceEventId ?? null,
    reliabilityMilli: input.reliabilityMilli,
    visibilityPolicyVersion: input.visibilityPolicyVersion ?? '1',
  };
  record.id = createObservationId(record);
  const check = validateObservationRecord(record);
  if (!check.valid) {
    throw codedError('OBSERVATION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  return record;
}

/**
 * Garis Bresenham integer deterministik (§79.3): inklusif kedua
 * ujung; bentuk klasik dengan bias x-major/y-major yang tetap —
 * implementasi adalah satu-satunya definisi, dan tes mengunci
 * urutannya persis.
 */
export function bresenhamLine(x0, y0, x1, y1) {
  for (const v of [x0, y0, x1, y1]) {
    if (!Number.isSafeInteger(v)) throw new RangeError('bresenhamLine: koordinat wajib safe integer');
  }
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let x = x0;
  let y = y0;
  const points = [];
  for (;;) {
    points.push([x, y]);
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) { err += dy; x += sx; }
    if (e2 <= dx) { err += dx; y += sy; }
  }
  return points;
}

function resolvePosition(readView, options, characterId) {
  const fromOptions = options.positions && options.positions[characterId];
  if (isPlainObject(fromOptions)) return fromOptions;
  const fromView = readView.positions && readView.positions[characterId];
  if (isPlainObject(fromView)) return fromView;
  return null;
}

function knownId(readView, characterId) {
  if (!Array.isArray(readView.characters)) return true;
  return readView.characters.some(c => c && c.identity && c.identity.id === characterId);
}

/**
 * canObserve(observerId, targetId, tick, readView, options) (§79.3):
 * VISIBLE hanya bila keduanya dikenal, satu map/region (bila data
 * map ada), jarak Manhattan integer <= visualRangeTiles, garis
 * Bresenham bebas occluder, dan disclosure target bukan private.
 * Data posisi tidak ada → UNKNOWN (tidak pernah mengarang VISIBLE).
 * options {positions?, visualRangeTiles?, occluders? (array "x,y"
 * atau Set), disclosureOf?(targetId)→string, policyVersion?}.
 */
export function canObserve(observerId, targetId, tick, readView, options = {}) {
  if (!isNonEmptyString(observerId) || !isNonEmptyString(targetId)) {
    throw new TypeError('canObserve: observerId/targetId wajib string tidak kosong');
  }
  if (!Number.isSafeInteger(tick) || tick < 0) {
    throw new RangeError('canObserve: tick wajib integer >= 0');
  }
  if (!isPlainObject(readView)) throw new TypeError('canObserve: readView wajib objek state');
  const visualRangeTiles = options.visualRangeTiles ?? DEFAULT_VISUAL_RANGE_TILES;
  if (!Number.isSafeInteger(visualRangeTiles) || visualRangeTiles < 0) {
    throw new RangeError('canObserve: visualRangeTiles wajib integer >= 0');
  }
  const result = (value, reason) => ({ visible: value === 'VISIBLE', result: value, reason });
  if (!knownId(readView, observerId) || !knownId(readView, targetId)) {
    return result('UNKNOWN', 'unknown-character');
  }
  if (observerId === targetId) return result('VISIBLE', 'self');
  const disclosure = typeof options.disclosureOf === 'function'
    ? options.disclosureOf(targetId)
    : (isPlainObject(readView.disclosurePolicies) ? readView.disclosurePolicies[targetId] : undefined);
  if (disclosure === 'private') return result('NOT_VISIBLE', 'private');
  const a = resolvePosition(readView, options, observerId);
  const b = resolvePosition(readView, options, targetId);
  if (!a || !b
    || ![a.x, a.y, b.x, b.y].every(Number.isSafeInteger)) {
    return result('UNKNOWN', 'position-unknown');
  }
  const mapA = a.mapId ?? a.region ?? null;
  const mapB = b.mapId ?? b.region ?? null;
  if (mapA !== null && mapB !== null && mapA !== mapB) return result('NOT_VISIBLE', 'different-map');
  const distance = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
  if (distance > visualRangeTiles) return result('NOT_VISIBLE', 'out-of-range');
  const occluders = options.occluders ?? readView.occluders ?? [];
  const occluderSet = occluders instanceof Set ? occluders : new Set(occluders);
  if (occluderSet.size > 0) {
    const line = bresenhamLine(a.x, a.y, b.x, b.y);
    for (let i = 1; i < line.length - 1; i++) {
      if (occluderSet.has(line[i][0] + ',' + line[i][1])) {
        return result('NOT_VISIBLE', 'occluded');
      }
    }
  }
  return result('VISIBLE', 'visible');
}

/** Draft helper bersama: sisipkan observasi (duplikat ID ditolak). */
export function applyObservationRecordedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.observation)) {
    throw codedError('OBSERVATION_INVALID', 'payload OBSERVATION_RECORDED wajib {observation}');
  }
  const check = validateObservationRecord(payload.observation);
  if (!check.valid) {
    throw codedError('OBSERVATION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.observations)) draft.observations = [];
  if (draft.observations.some(o => o && o.id === payload.observation.id)) {
    throw codedError('OBSERVATION_DUPLICATE', 'observasi sudah ada: ' + payload.observation.id);
  }
  draft.observations.push(canonicalClone(payload.observation));
  return canonicalClone(payload.observation);
}

export function observationRecordedReducer(draft, event) {
  applyObservationRecordedToDraft(draft, event.payload);
}
