// LifeStateV2 schema (Blueprint v1.4 §77.1, batch B4): FixedPointValue
// milli-points (1 unit = 1000 milli), NeedStateV2 rasional dengan
// remainder bertanda, LifeStateV2 tertutup. Semua numerik wajib safe
// integer — tanpa NaN/Infinity/koersi. Collection opsional
// WorldState.lifeStatesV2 (pola personalities/emotions/memories):
// absen berarti belum ada domain V2; snapshot lama tidak berubah.
import {
  MAX_NEED_MILLI,
  initialThresholdFlags,
  resolveNeedDefinitions,
} from './biology-rules.js';

export const LIFE_STATE_STATUSES = Object.freeze(['active', 'incapacitated', 'deceased', 'missing']);
export const NEED_STATE_V2_FIELDS = Object.freeze([
  'valueMilli', 'remainderNumerator', 'lastUpdatedTick', 'thresholdFlags',
]);
export const LIFE_STATE_V2_FIELDS = Object.freeze([
  'schemaVersion', 'characterId', 'status', 'needs', 'healthMilli',
  'inventoryRef', 'activity', 'homeLocationId', 'positionRef', 'jobRef',
  'lastUpdatedTick', 'ageTicks',
]);
export const LIFE_ACTIVITY_V2_FIELDS = Object.freeze([
  'activityId', 'startedTick', 'lastProgressTick', 'completionTick', 'actionInstanceId',
]);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}
function err(errors, path, expected, actual) {
  errors.push({ path, expected, actual });
}

/**
 * Validasi satu NeedStateV2. Bila rateDenominator diberikan,
 * |remainderNumerator| < rateDenominator ditegakkan (§77.1).
 */
export function validateNeedStateV2(need, rateDenominator = null, path = 'need') {
  const errors = [];
  if (!isPlainObject(need)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: need === null ? 'null' : typeof need }] };
  }
  for (const key of Object.keys(need)) {
    if (!NEED_STATE_V2_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of NEED_STATE_V2_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(need, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!Number.isSafeInteger(need.valueMilli) || need.valueMilli < 0 || need.valueMilli > MAX_NEED_MILLI) {
    err(errors, path + '.valueMilli', 'integer 0..100000', need.valueMilli);
  }
  if (!Number.isSafeInteger(need.remainderNumerator)) {
    err(errors, path + '.remainderNumerator', 'safe integer (boleh negatif)', need.remainderNumerator);
  } else if (rateDenominator !== null && rateDenominator !== undefined) {
    if (!Number.isSafeInteger(rateDenominator) || rateDenominator < 1) {
      err(errors, path + '.rateDenominator', 'safe integer >= 1', rateDenominator);
    } else if (Math.abs(need.remainderNumerator) >= rateDenominator) {
      err(errors, path + '.remainderNumerator', '|remainder| < ' + rateDenominator, need.remainderNumerator);
    }
  }
  if (!Number.isSafeInteger(need.lastUpdatedTick) || need.lastUpdatedTick < 0) {
    err(errors, path + '.lastUpdatedTick', 'integer >= 0', need.lastUpdatedTick);
  }
  if (!isPlainObject(need.thresholdFlags)) {
    err(errors, path + '.thresholdFlags', 'plain object Record<string,boolean>', typeof need.thresholdFlags);
  } else {
    for (const [k, v] of Object.entries(need.thresholdFlags)) {
      if (!isNonEmptyString(k) || typeof v !== 'boolean') {
        err(errors, path + '.thresholdFlags.' + k, 'boolean', v);
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

/** Buat NeedStateV2 valid (flag dihitung dari definisi bila diberikan). */
export function createNeedStateV2(valueMilli, lastUpdatedTick, { definition = null, thresholdFlags = undefined } = {}) {
  if (!Number.isSafeInteger(valueMilli) || valueMilli < 0 || valueMilli > MAX_NEED_MILLI) {
    throw new RangeError('createNeedStateV2: valueMilli wajib integer 0..100000');
  }
  if (!Number.isSafeInteger(lastUpdatedTick) || lastUpdatedTick < 0) {
    throw new RangeError('createNeedStateV2: lastUpdatedTick wajib integer >= 0');
  }
  const flags = thresholdFlags !== undefined
    ? { ...thresholdFlags }
    : (definition ? initialThresholdFlags(valueMilli, definition) : {});
  const need = { valueMilli, remainderNumerator: 0, lastUpdatedTick, thresholdFlags: flags };
  const check = validateNeedStateV2(need, definition ? definition.driftDenominator : null);
  if (!check.valid) {
    throw new TypeError('createNeedStateV2: ' + check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  return need;
}

/**
 * Validasi LifeStateV2 tertutup (§77.1). Opsi:
 * {needDefinitions (registry|array), currentTick}
 * Bila definisi diberikan, kunci needs HARUS tepat sama dengan
 * seluruh need terdaftar. currentTick: lastUpdatedTick <= currentTick.
 */
export function validateLifeStateV2(entry, { needDefinitions = null, currentTick = null, path = 'lifeState' } = {}) {
  const errors = [];
  if (!isPlainObject(entry)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: entry === null ? 'null' : typeof entry }] };
  }
  for (const key of Object.keys(entry)) {
    if (!LIFE_STATE_V2_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of LIFE_STATE_V2_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(entry, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (entry.schemaVersion !== 2) err(errors, path + '.schemaVersion', '2', entry.schemaVersion);
  if (!isNonEmptyString(entry.characterId)) err(errors, path + '.characterId', 'string tidak kosong', entry.characterId);
  if (!LIFE_STATE_STATUSES.includes(entry.status)) {
    err(errors, path + '.status', LIFE_STATE_STATUSES.join('|'), entry.status);
  }
  const registry = (needDefinitions === null || needDefinitions === undefined)
    ? null : resolveNeedDefinitions(needDefinitions);
  if (!isPlainObject(entry.needs)) {
    err(errors, path + '.needs', 'plain object Record<needId,NeedStateV2>', typeof entry.needs);
  } else {
    if (registry) {
      const expected = new Set(registry.ids());
      for (const id of Object.keys(entry.needs)) {
        if (!expected.has(id)) err(errors, path + '.needs.' + id, 'need terdaftar', 'tidak terdaftar');
      }
      for (const id of expected) {
        if (!Object.prototype.hasOwnProperty.call(entry.needs, id)) {
          err(errors, path + '.needs.' + id, 'wajib tersedia (seluruh need terdaftar)', 'hilang');
        }
      }
    }
    for (const [id, need] of Object.entries(entry.needs)) {
      const def = registry ? registry.get(id) : null;
      const check = validateNeedStateV2(need, def ? def.driftDenominator : null, path + '.needs.' + id);
      for (const e of check.errors) errors.push(e);
    }
  }
  if (!Number.isSafeInteger(entry.healthMilli) || entry.healthMilli < 0 || entry.healthMilli > MAX_NEED_MILLI) {
    err(errors, path + '.healthMilli', 'integer 0..100000', entry.healthMilli);
  }
  if (entry.inventoryRef !== null && !isNonEmptyString(entry.inventoryRef)) {
    err(errors, path + '.inventoryRef', 'string tidak kosong | null', entry.inventoryRef);
  }
  const activity = entry.activity;
  if (!isPlainObject(activity)) {
    err(errors, path + '.activity', 'plain object', typeof activity);
  } else {
    for (const key of Object.keys(activity)) {
      if (!LIFE_ACTIVITY_V2_FIELDS.includes(key)) err(errors, path + '.activity.' + key, 'tidak ada (schema tertutup)', 'field asing');
    }
    for (const field of LIFE_ACTIVITY_V2_FIELDS) {
      if (!Object.prototype.hasOwnProperty.call(activity, field)) err(errors, path + '.activity.' + field, 'wajib tersedia', 'hilang');
    }
    if (!isNonEmptyString(activity.activityId)) {
      err(errors, path + '.activity.activityId', 'string tidak kosong', activity.activityId);
    }
    if (!Number.isSafeInteger(activity.startedTick) || activity.startedTick < 0) {
      err(errors, path + '.activity.startedTick', 'integer >= 0', activity.startedTick);
    }
    if (!Number.isSafeInteger(activity.lastProgressTick) || activity.lastProgressTick < (activity.startedTick ?? 0)) {
      err(errors, path + '.activity.lastProgressTick', 'integer >= startedTick', activity.lastProgressTick);
    }
    if (activity.completionTick !== null
      && (!Number.isSafeInteger(activity.completionTick) || activity.completionTick < (activity.startedTick ?? 0))) {
      err(errors, path + '.activity.completionTick', 'integer >= startedTick | null', activity.completionTick);
    }
    if (activity.actionInstanceId !== null && !isNonEmptyString(activity.actionInstanceId)) {
      err(errors, path + '.activity.actionInstanceId', 'string tidak kosong | null', activity.actionInstanceId);
    }
  }
  for (const field of ['homeLocationId', 'positionRef', 'jobRef']) {
    if (entry[field] !== null && !isNonEmptyString(entry[field])) {
      err(errors, path + '.' + field, 'string tidak kosong | null', entry[field]);
    }
  }
  if (!Number.isSafeInteger(entry.lastUpdatedTick) || entry.lastUpdatedTick < 0) {
    err(errors, path + '.lastUpdatedTick', 'integer >= 0', entry.lastUpdatedTick);
  } else if (currentTick !== null && currentTick !== undefined) {
    if (!Number.isSafeInteger(currentTick) || currentTick < 0) {
      err(errors, path + '.currentTick', 'integer >= 0', currentTick);
    } else if (entry.lastUpdatedTick > currentTick) {
      err(errors, path + '.lastUpdatedTick', '<= currentTick ' + currentTick, entry.lastUpdatedTick);
    }
  }
  if (!Number.isSafeInteger(entry.ageTicks) || entry.ageTicks < 0) {
    err(errors, path + '.ageTicks', 'integer >= 0', entry.ageTicks);
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Buat LifeStateV2 dari profil kompatibilitas secara default: seluruh
 * need terdaftar pada nilai awal eksplisit (tanpa RNG). Opsi:
 * {tick, status, needsMilli:{id:milli}, healthMilli, inventoryRef,
 *  activityId, homeLocationId, positionRef, jobRef, ageTicks,
 *  needDefinitions}
 */
export function createLifeStateV2(characterId, options = {}) {
  if (!isNonEmptyString(characterId)) {
    throw new TypeError('createLifeStateV2: characterId wajib string tidak kosong');
  }
  const {
    tick = 0,
    status = 'active',
    needsMilli = {},
    healthMilli = MAX_NEED_MILLI,
    inventoryRef = null,
    activityId = 'IDLE',
    homeLocationId = null,
    positionRef = null,
    jobRef = null,
    ageTicks = 0,
    needDefinitions = null,
  } = options;
  if (!Number.isSafeInteger(tick) || tick < 0) {
    throw new RangeError('createLifeStateV2: tick wajib integer >= 0');
  }
  const registry = resolveNeedDefinitions(needDefinitions);
  const needs = {};
  for (const def of registry.list()) {
    const initial = needsMilli[def.id];
    if (initial === undefined) {
      throw new TypeError('createLifeStateV2: needsMilli wajib memuat nilai awal untuk need terdaftar: ' + def.id);
    }
    needs[def.id] = createNeedStateV2(initial, tick, { definition: def });
  }
  for (const id of Object.keys(needsMilli)) {
    if (!registry.has(id)) throw new TypeError('createLifeStateV2: need tidak terdaftar: ' + id);
  }
  const entry = {
    schemaVersion: 2,
    characterId,
    status,
    needs,
    healthMilli,
    inventoryRef,
    activity: {
      activityId, startedTick: tick, lastProgressTick: tick,
      completionTick: null, actionInstanceId: null,
    },
    homeLocationId,
    positionRef,
    jobRef,
    lastUpdatedTick: tick,
    ageTicks,
  };
  const check = validateLifeStateV2(entry, { needDefinitions: registry, currentTick: tick });
  if (!check.valid) {
    throw new TypeError('createLifeStateV2: ' + check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  return entry;
}
