// Weather (Blueprint v1.4 §86.2, batch B10): tabel transisi
// deterministik berversi `(condition, season, humidityBand,
// tickBucket) -> nextCondition` dengan kunci terurut; tanpa
// sampling RNG global (baseline MVP murni tabel — stream fork
// tidak disentuh sama sekali, terbukti oleh unchanged rngState).
// Musim adalah input adapter kalender eksplisit per advance
// (calendar engine tidak punya konsep musim — season boundary
// memaksa reevaluasi karena seasonId adalah bagian kunci tabel).
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const WEATHER_STATE_FIELDS = Object.freeze([
  'regionId', 'seasonId', 'conditionId', 'temperatureMilliC',
  'precipitationMilliMm', 'windMmPerTick', 'updatedTick', 'policyVersion',
]);
export const WEATHER_CONDITION_FIELDS = Object.freeze([
  'conditionId', 'temperatureMilliC', 'precipitationMilliMm',
  'windMmPerTick', 'humidityBand',
]);
export const WEATHER_DEFAULT_CADENCE_TICKS = 60;
export const WEATHER_TABLE_FIELDS = Object.freeze([
  'policyVersion', 'conditions', 'transitions',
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
function err(errors, path, expected, actual) {
  errors.push({ path, expected, actual });
}
function assertManager(manager, fn) {
  if (!manager || typeof manager.getState !== 'function' || typeof manager.dispatchNew !== 'function') {
    throw new TypeError(fn + ': manager wajib WorldManager (dengan getState/dispatchNew)');
  }
}

export function validateWeatherCondition(condition, path = 'weatherCondition') {
  const errors = [];
  if (!isPlainObject(condition)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: condition === null ? 'null' : typeof condition }] };
  }
  for (const key of Object.keys(condition)) {
    if (!WEATHER_CONDITION_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of WEATHER_CONDITION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(condition, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(condition.conditionId)) err(errors, path + '.conditionId', 'string tidak kosong', condition.conditionId);
  if (!isNonEmptyString(condition.humidityBand)) err(errors, path + '.humidityBand', 'string tidak kosong', condition.humidityBand);
  for (const field of ['temperatureMilliC', 'precipitationMilliMm', 'windMmPerTick']) {
    if (!Number.isSafeInteger(condition[field])) err(errors, path + '.' + field, 'integer fixed-point', condition[field]);
  }
  if (Number.isSafeInteger(condition.precipitationMilliMm) && condition.precipitationMilliMm < 0) {
    err(errors, path + '.precipitationMilliMm', '>= 0', condition.precipitationMilliMm);
  }
  if (Number.isSafeInteger(condition.windMmPerTick) && condition.windMmPerTick < 0) {
    err(errors, path + '.windMmPerTick', '>= 0', condition.windMmPerTick);
  }
  return { valid: errors.length === 0, errors };
}

export function validateWeatherState(weather, path = 'weatherState') {
  const errors = [];
  if (!isPlainObject(weather)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: weather === null ? 'null' : typeof weather }] };
  }
  for (const key of Object.keys(weather)) {
    if (!WEATHER_STATE_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of WEATHER_STATE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(weather, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  for (const field of ['regionId', 'seasonId', 'conditionId', 'policyVersion']) {
    if (!isNonEmptyString(weather[field])) err(errors, path + '.' + field, 'string tidak kosong', weather[field]);
  }
  for (const field of ['temperatureMilliC', 'precipitationMilliMm', 'windMmPerTick']) {
    if (!Number.isSafeInteger(weather[field])) err(errors, path + '.' + field, 'integer fixed-point', weather[field]);
  }
  if (!Number.isSafeInteger(weather.updatedTick) || weather.updatedTick < 0) {
    err(errors, path + '.updatedTick', 'integer >= 0', weather.updatedTick);
  }
  return { valid: errors.length === 0, errors };
}

/**
 * createWeatherTable(config): config {policyVersion, conditions:
 * WeatherCondition-like (dengan conditionId), transitions: plain
 * object kunci `condition|season|humidityBand|tickBucket` -> next
 * conditionId}. Kunci transisi disimpan terurut leksikal; kondisi
 * tujuan wajib terdaftar.
 */
export function createWeatherTable(config) {
  if (!isPlainObject(config)) throw new TypeError('createWeatherTable: config wajib objek');
  if (!isNonEmptyString(config.policyVersion)) throw new TypeError('createWeatherTable: policyVersion wajib string tidak kosong');
  if (!Array.isArray(config.conditions) || config.conditions.length === 0) {
    throw new TypeError('createWeatherTable: conditions wajib array tidak kosong');
  }
  const conditions = new Map();
  for (const condition of config.conditions) {
    const check = validateWeatherCondition(condition);
    if (!check.valid) throw codedError('WEATHER_TABLE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    if (conditions.has(condition.conditionId)) {
      throw codedError('WEATHER_TABLE_INVALID', 'conditionId duplikat: ' + condition.conditionId);
    }
    conditions.set(condition.conditionId, Object.freeze({ ...condition }));
  }
  if (!isPlainObject(config.transitions)) {
    throw new TypeError('createWeatherTable: transitions wajib plain object');
  }
  const transitions = {};
  for (const key of Object.keys(config.transitions).sort()) {
    const parts = key.split('|');
    if (parts.length !== 4 || parts.some(p => p.length === 0)) {
      throw codedError('WEATHER_TABLE_INVALID', 'kunci transisi wajib condition|season|humidityBand|tickBucket: ' + key);
    }
    const next = config.transitions[key];
    if (!conditions.has(next)) {
      throw codedError('WEATHER_TABLE_INVALID', 'kondisi tujuan tidak terdaftar untuk ' + key + ': ' + String(next));
    }
    transitions[key] = next;
  }
  return Object.freeze({
    policyVersion: config.policyVersion,
    conditions: Object.freeze([...conditions.values()].sort((a, b) => (a.conditionId < b.conditionId ? -1 : 1))),
    transitions: Object.freeze(transitions),
    condition(conditionId) { return conditions.get(conditionId) ?? null; },
    transitionKey(conditionId, seasonId, humidityBand, tickBucket) {
      return [conditionId, seasonId, humidityBand, tickBucket].join('|');
    },
  });
}

export function getWeather(state, regionId) {
  const found = (Array.isArray(state.weatherStates) ? state.weatherStates : [])
    .find(w => w && w.regionId === regionId);
  return found ? canonicalClone(found) : null;
}

/** getEnvironmentalModifiers: SATU-SATUNYA read API cuaca untuk sistem lain (§86.4). */
export function getEnvironmentalModifiers(state, regionId) {
  const weather = getWeather(state, regionId);
  if (!weather) return null;
  return {
    regionId: weather.regionId,
    seasonId: weather.seasonId,
    conditionId: weather.conditionId,
    temperatureMilliC: weather.temperatureMilliC,
    precipitationMilliMm: weather.precipitationMilliMm,
    windMmPerTick: weather.windMmPerTick,
    updatedTick: weather.updatedTick,
  };
}

export function applyWeatherChangedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.weather)) {
    throw codedError('WEATHER_INVALID', 'payload WEATHER_CHANGED wajib {weather}');
  }
  const check = validateWeatherState(payload.weather);
  if (!check.valid) throw codedError('WEATHER_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.weatherStates)) draft.weatherStates = [];
  const index = draft.weatherStates.findIndex(w => w && w.regionId === payload.weather.regionId);
  if (index >= 0) draft.weatherStates[index] = canonicalClone(payload.weather);
  else draft.weatherStates.push(canonicalClone(payload.weather));
  return canonicalClone(payload.weather);
}
export function weatherChangedReducer(draft, event) {
  applyWeatherChangedToDraft(draft, event.payload);
}

function weatherFromCondition(table, regionId, seasonId, conditionId, updatedTick) {
  const condition = table.condition(conditionId);
  return {
    regionId, seasonId, conditionId,
    temperatureMilliC: condition.temperatureMilliC,
    precipitationMilliMm: condition.precipitationMilliMm,
    windMmPerTick: condition.windMmPerTick,
    updatedTick, policyVersion: table.policyVersion,
  };
}

/**
 * advanceWeather(manager, regionId, input, options):
 * input {toTick, seasonId, humidityBand?}; options {table,
 * cadenceTicks?, initial?: {conditionId}}.
 * Tanpa weather kini: options.initial.conditionId wajib (keadaan
 * awal pada tickBucket dari tick kini). Setiap bucket berikutnya
 * memakai tabel; kunci hilang → kondisi tetap (transisi identitas
 * tercatat sebagai tetap). Satu event WEATHER_CHANGED per panggilan
 * membawa payload hasil akhir persisten (replay tak pernah reroll).
 */
export function advanceWeather(manager, regionId, input, options = {}) {
  const fn = 'advanceWeather';
  assertManager(manager, fn);
  if (!isNonEmptyString(regionId)) throw new TypeError(fn + ': regionId wajib string tidak kosong');
  if (!isPlainObject(input) || !isNonEmptyString(input.seasonId)) {
    throw new TypeError(fn + ': input wajib {toTick, seasonId, humidityBand?}');
  }
  if (!options.table || typeof options.table.condition !== 'function') {
    throw new TypeError(fn + ': options.table wajib tabel dari createWeatherTable');
  }
  const table = options.table;
  const cadence = options.cadenceTicks ?? WEATHER_DEFAULT_CADENCE_TICKS;
  if (!Number.isSafeInteger(cadence) || cadence < 1) throw new RangeError(fn + ': cadenceTicks wajib integer >= 1');
  const { view, revision } = createManagerReadView(manager, 'ecology-engine');
  const state = {
    weatherStates: view.read('ecology.weather'),
    currentTime: view.read('world.time').currentTime,
  };
  const toTick = input.toTick ?? state.currentTime.tick;
  if (!Number.isSafeInteger(toTick) || toTick < 0) throw new RangeError(fn + ': toTick wajib integer >= 0');
  const seasonId = input.seasonId;
  let current = getWeather(state, regionId);
  if (!current) {
    if (!options.initial || !table.condition(options.initial.conditionId)) {
      throw codedError('WEATHER_INITIAL_REQUIRED', fn + ': weather awal wajib untuk region baru (options.initial.conditionId terdaftar)');
    }
    const startTick = options.initialTick ?? state.currentTime.tick;
    current = weatherFromCondition(table, regionId, seasonId, options.initial.conditionId, startTick);
  }
  if (toTick < current.updatedTick) {
    throw new RangeError(fn + ': toTick mundur (' + current.updatedTick + ' -> ' + toTick + ')');
  }
  let conditionId = current.conditionId;
  let bucket = Math.floor(current.updatedTick / cadence);
  const targetBucket = Math.floor(toTick / cadence);
  let guard = 0;
  while (bucket < targetBucket) {
    bucket += 1;
    guard += 1;
    if (guard > 1000000) throw codedError('WEATHER_BUDGET_EXCEEDED', 'langkah transisi melebihi 1000000');
    const humidityBand = input.humidityBand ?? (table.condition(conditionId)?.humidityBand ?? 'dry');
    const key = table.transitionKey(conditionId, seasonId, humidityBand, bucket);
    conditionId = table.transitions[key] ?? conditionId;
  }
  const after = weatherFromCondition(table, regionId, seasonId, conditionId, toTick);
  const unchanged = current.regionId === after.regionId
    && current.conditionId === after.conditionId
    && current.seasonId === after.seasonId
    && current.temperatureMilliC === after.temperatureMilliC
    && current.precipitationMilliMm === after.precipitationMilliMm
    && current.windMmPerTick === after.windMmPerTick
    && current.updatedTick === after.updatedTick;
  if (unchanged && getWeather(state, regionId)) {
    return { ok: true, changed: false, weather: current, events: [] };
  }
  const result = dispatchSystemCommand(manager, {
    systemId: 'ecology-engine', reads: ['ecology.weather', 'world.time'], expectedRevision: revision,
    event: {
      type: 'WEATHER_CHANGED', targetIds: [], causeType: 'SYSTEM',
      payload: { weather: after },
      effects: [{ system: 'ecology-engine', description: 'Cuaca ' + regionId + ' menjadi ' + conditionId + ' (' + seasonId + ')' }],
    },
    mutator: draft => { applyWeatherChangedToDraft(draft, { weather: after }); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, changed: true, weather: after, events: [result.event] };
}
