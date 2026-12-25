// Memory Retrieval Foundation (M2.3.1) — retrieval deterministik,
// terstruktur, dan READ-ONLY atas MemoryRecord long-term milik SATU owner.
//
// Batasan keras M2.3.1: modul ini HANYA membaca state.memories yang sudah
// disimpan service M2.3.0 (storeMemory). Tidak ada perception otomatis,
// tidak ada perubahan Working Memory (caller tetap harus memanggil
// setWorkingMemory secara eksplisit), tidak ada recall counter/event baru,
// tidak ada RNG/waktu sistem/AI/vector/semantic search, dan tidak ada
// consolidation/compression/forgetting/beliefs/cognition. Ranking adalah
// heuristic metadata sederhana yang dihitung saat query — bukan skor
// kebenaran dan bukan relevance psikologis; confidence tidak membuat
// sebuah memory menjadi fakta benar.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import {
  MEMORY_TYPE_MAX_LENGTH,
  MEMORY_SOURCE_TYPES,
} from './memory.js';
import { createManagerReadView } from '../core/system-read-view.js';

/** Mode pengurutan retrieval yang sah. */
export const MEMORY_RETRIEVAL_SORTS = Object.freeze(['priority', 'newest', 'oldest', 'insertion']);
/** Mode pengurutan default bila query tidak menyebut sort. */
export const MEMORY_RETRIEVAL_DEFAULT_SORT = 'priority';
/** Batas hasil default bila query tidak menyebut limit. */
export const MEMORY_RETRIEVAL_DEFAULT_LIMIT = 8;
/** Batas hasil maksimum per query (kontrak M2.3.1). */
export const MEMORY_RETRIEVAL_MAX_LIMIT = 32;

/** Field tertutup query retrieveMemories — field asing ditolak. */
export const MEMORY_RETRIEVAL_QUERY_FIELDS = Object.freeze([
  'ownerId', 'memoryTypes', 'sourceTypes', 'relatedCharacterIds', 'locationIds',
  'minConfidence', 'minImportance', 'fromTick', 'toTick', 'sort', 'limit',
]);

function isPlainObject(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function assertManager(manager, fnName) {
  if (!manager || typeof manager.getState !== 'function') {
    throw new TypeError(fnName + ': manager wajib WorldManager (dengan getState())');
  }
}

function characterIdSet(state) {
  return new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(c => c && c.identity && c.identity.id).filter(x => typeof x === 'string'));
}

function locationIdSet(state) {
  return new Set((Array.isArray(state.locations) ? state.locations : [])
    .map(x => x && x.id).filter(x => typeof x === 'string'));
}

/**
 * Parse satu filter array query: array non-kosong berisi string tidak kosong
 * tanpa duplikat. Mengembalikan salinan array (input tidak dimutasi) atau
 * null bila field tidak diberikan.
 */
function parseStringArrayFilter(query, field, fnName, { maxItemLength, allowedValues } = {}) {
  if (!Object.prototype.hasOwnProperty.call(query, field)) return null;
  const value = query[field];
  if (!Array.isArray(value)) {
    throw new TypeError(fnName + ': ' + field + ' wajib berupa array string');
  }
  if (value.length === 0) {
    throw new RangeError(fnName + ': ' + field + ' tidak boleh kosong (abaikan field untuk tanpa filter)');
  }
  const seen = new Set();
  value.forEach((item, i) => {
    const p = field + '[' + i + ']';
    if (!isNonEmptyString(item)) {
      throw new TypeError(fnName + ': ' + p + ' wajib string tidak kosong');
    }
    if (maxItemLength !== undefined && item.length > maxItemLength) {
      throw new RangeError(fnName + ': ' + p + ' maksimum ' + maxItemLength + ' karakter');
    }
    if (allowedValues !== undefined && !allowedValues.includes(item)) {
      throw new TypeError(fnName + ': ' + p + ' harus salah satu: ' + allowedValues.join(', ') + ' — dapat: ' + item);
    }
    if (seen.has(item)) {
      throw new RangeError(fnName + ': ' + field + ' tidak boleh berisi duplikat: ' + item);
    }
    seen.add(item);
  });
  return [...value];
}

function parseMinNumber(query, field, fnName) {
  if (!Object.prototype.hasOwnProperty.call(query, field)) return null;
  const v = query[field];
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new TypeError(fnName + ': ' + field + ' wajib finite number 0..1');
  }
  if (v < 0 || v > 1) {
    throw new RangeError(fnName + ': ' + field + ' di luar rentang 0..1: ' + v);
  }
  return v;
}

function parseTickBound(query, field, fnName, currentTick) {
  if (!Object.prototype.hasOwnProperty.call(query, field)) return null;
  const v = query[field];
  if (!Number.isInteger(v)) {
    throw new TypeError(fnName + ': ' + field + ' wajib integer >= 0');
  }
  if (v < 0) {
    throw new RangeError(fnName + ': ' + field + ' tidak boleh negatif: ' + v);
  }
  if (v > currentTick) {
    throw new RangeError(fnName + ': ' + field + ' (' + v + ') tidak boleh melampaui current world tick (' + currentTick + ')');
  }
  return v;
}

/** Perbandingan string code-point biasa (< / >), BUKAN localeCompare. */
function compareIdAsc(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function tickOf(record) {
  const tick = record && record.timestamp ? record.timestamp.tick : undefined;
  return Number.isInteger(tick) ? tick : 0;
}

const COMPARATORS = Object.freeze({
  // importance desc, confidence desc, timestamp.tick desc, ID asc.
  priority: (a, b) => (b.importance - a.importance)
    || (b.confidence - a.confidence)
    || (tickOf(b) - tickOf(a))
    || compareIdAsc(a.id, b.id),
  // timestamp.tick desc, lalu importance desc, confidence desc, ID asc.
  newest: (a, b) => (tickOf(b) - tickOf(a))
    || (b.importance - a.importance)
    || (b.confidence - a.confidence)
    || compareIdAsc(a.id, b.id),
  // timestamp.tick asc, lalu importance desc, confidence desc, ID asc.
  oldest: (a, b) => (tickOf(a) - tickOf(b))
    || (b.importance - a.importance)
    || (b.confidence - a.confidence)
    || compareIdAsc(a.id, b.id),
});

/**
 * Ambil MemoryRecord milik satu owner dengan filter metadata eksplisit dan
 * pengurutan deterministik — READ-ONLY: tidak membuat event, tidak mengubah
 * state/revision/hash/RNG/Working Memory, dan hasil selalu deep clone.
 *
 * Kontrak query (tertutup; AND antar-dimensi, OR dalam satu array filter):
 * { ownerId (wajib), memoryTypes?, sourceTypes? (direct|reported|inferred),
 *   relatedCharacterIds?, locationIds?, minConfidence?, minImportance?,
 *   fromTick?, toTick? (inklusif, <= current tick), sort?
 *   (priority|newest|oldest|insertion, default priority),
 *   limit? (integer 1..32, default 8) }
 *
 * @returns {null} bila ownerId tidak merujuk karakter terdaftar (pola
 *   getMemories M2.3.0); selain itu objek hasil
 *   {ok, ownerId, currentTick, sort, totalMatches, returnedCount,
 *    truncated, memories} dengan memories berupa clone terurut terbatas.
 * @throws TypeError/RangeError untuk query tidak valid (path/field jelas);
 *   referensi tak terdaftar (relatedCharacterIds/locationIds) juga ditolak
 *   sebagai input invalid, bukan hasil kosong diam-diam.
 */
export function retrieveMemories(manager, query) {
  const fn = 'retrieveMemories';
  assertManager(manager, fn);
  if (!isPlainObject(query)) {
    throw new TypeError(fn + ': query wajib plain object {ownerId, ...}');
  }
  for (const key of Object.keys(query)) {
    if (!MEMORY_RETRIEVAL_QUERY_FIELDS.includes(key)) {
      throw new TypeError(fn + ': field tidak dikenal: ' + key
        + ' (field diizinkan: ' + MEMORY_RETRIEVAL_QUERY_FIELDS.join(', ') + ')');
    }
  }
  if (!Object.prototype.hasOwnProperty.call(query, 'ownerId') || !isNonEmptyString(query.ownerId)) {
    throw new TypeError(fn + ': ownerId wajib string tidak kosong');
  }
  const ownerId = query.ownerId;

  // Koreksi Tahap G: query baca lewat SystemReadView memory-engine
  // (memories + karakter + lokasi + waktu terdeklarasi).
  const { view } = createManagerReadView(manager, 'memory-engine');
  const state = {
    memories: view.read('memory.longTerm'),
    characters: view.read('character.identity'),
    locations: view.read('world.locations'),
    currentTime: view.read('world.time').currentTime,
  };
  if (!state || typeof state !== 'object') {
    throw new TypeError(fn + ': read view tidak mengembalikan state dunia');
  }
  const currentTick = state.currentTime ? state.currentTime.tick : undefined;
  if (!Number.isInteger(currentTick) || currentTick < 0) {
    throw new TypeError(fn + ': state.currentTime.tick tidak valid pada manager');
  }

  // Validasi bentuk & rentang (sintaktis) untuk SEMUA field yang diberikan.
  const memoryTypes = parseStringArrayFilter(query, 'memoryTypes', fn,
    { maxItemLength: MEMORY_TYPE_MAX_LENGTH });
  const sourceTypes = parseStringArrayFilter(query, 'sourceTypes', fn,
    { allowedValues: MEMORY_SOURCE_TYPES });
  const relatedCharacterIds = parseStringArrayFilter(query, 'relatedCharacterIds', fn);
  const locationIds = parseStringArrayFilter(query, 'locationIds', fn);
  const minConfidence = parseMinNumber(query, 'minConfidence', fn);
  const minImportance = parseMinNumber(query, 'minImportance', fn);
  const fromTick = parseTickBound(query, 'fromTick', fn, currentTick);
  const toTick = parseTickBound(query, 'toTick', fn, currentTick);
  if (fromTick !== null && toTick !== null && fromTick > toTick) {
    throw new RangeError(fn + ': fromTick (' + fromTick + ') harus <= toTick (' + toTick + ')');
  }
  let sort = MEMORY_RETRIEVAL_DEFAULT_SORT;
  if (Object.prototype.hasOwnProperty.call(query, 'sort')) {
    if (!MEMORY_RETRIEVAL_SORTS.includes(query.sort)) {
      throw new TypeError(fn + ': sort harus salah satu: ' + MEMORY_RETRIEVAL_SORTS.join(', ')
        + ' — dapat: ' + String(query.sort));
    }
    sort = query.sort;
  }
  let limit = MEMORY_RETRIEVAL_DEFAULT_LIMIT;
  if (Object.prototype.hasOwnProperty.call(query, 'limit')) {
    if (!Number.isInteger(query.limit)) {
      throw new TypeError(fn + ': limit wajib integer 1..' + MEMORY_RETRIEVAL_MAX_LIMIT);
    }
    if (query.limit < 1 || query.limit > MEMORY_RETRIEVAL_MAX_LIMIT) {
      throw new RangeError(fn + ': limit di luar rentang 1..' + MEMORY_RETRIEVAL_MAX_LIMIT + ': ' + query.limit);
    }
    limit = query.limit;
  }

  // Owner tak dikenal → null (setelah validasi bentuk query di atas).
  const characters = characterIdSet(state);
  if (!characters.has(ownerId)) return null;

  // Referensi filter harus karakter/lokasi terdaftar.
  if (relatedCharacterIds !== null) {
    relatedCharacterIds.forEach((id, i) => {
      if (!characters.has(id)) {
        throw new TypeError(fn + ': relatedCharacterIds[' + i + '] tidak merujuk karakter terdaftar: ' + id);
      }
    });
  }
  if (locationIds !== null) {
    const locations = locationIdSet(state);
    locationIds.forEach((id, i) => {
      if (!locations.has(id)) {
        throw new TypeError(fn + ': locationIds[' + i + '] tidak merujuk lokasi terdaftar: ' + id);
      }
    });
  }

  const memoryTypeSet = memoryTypes ? new Set(memoryTypes) : null;
  const sourceTypeSet = sourceTypes ? new Set(sourceTypes) : null;
  const relatedSet = relatedCharacterIds ? new Set(relatedCharacterIds) : null;
  const locationSet = locationIds ? new Set(locationIds) : null;

  const matches = (Array.isArray(state.memories) ? state.memories : [])
    .filter(record => record && record.ownerId === ownerId)
    .filter(record => {
      if (memoryTypeSet && !memoryTypeSet.has(record.memoryType)) return false;
      if (sourceTypeSet && !sourceTypeSet.has(record.sourceType)) return false;
      if (relatedSet && !(Array.isArray(record.relatedCharacterIds)
        && record.relatedCharacterIds.some(id => relatedSet.has(id)))) return false;
      if (locationSet && !locationSet.has(record.locationId)) return false;
      if (minConfidence !== null && !(record.confidence >= minConfidence)) return false;
      if (minImportance !== null && !(record.importance >= minImportance)) return false;
      if (fromTick !== null && tickOf(record) < fromTick) return false;
      if (toTick !== null && tickOf(record) > toTick) return false;
      return true;
    });

  if (sort !== 'insertion') matches.sort(COMPARATORS[sort]);

  const totalMatches = matches.length;
  const sliced = matches.slice(0, limit);
  return {
    ok: true,
    ownerId,
    currentTick,
    sort,
    totalMatches,
    returnedCount: sliced.length,
    truncated: totalMatches > sliced.length,
    memories: sliced.map(record => canonicalClone(record)),
  };
}
