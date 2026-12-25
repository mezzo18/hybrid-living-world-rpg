// Memory Core Foundation (M2.3.0) — SATU sumber definisi schema, konstanta,
// ID deterministik, dan validasi bentuk MemoryRecord / WorkingMemoryEntry.
//
// Lokasi data: DUA field opsional top-level WorldState (pola personalities /
// emotions): memories?: MemoryRecord[] (long-term, append-only) dan
// workingMemories?: WorkingMemoryEntry[] (indeks terurut memory IDs yang
// sedang aktif per owner). Keduanya TIDAK dibuat pada constructor awal —
// key hanya muncul setelah transaksi memory pertama yang relevan — sehingga
// hash initial world dan snapshot lama tidak berubah (tanpa default sintetis,
// tanpa migrasi baru). Memory adalah domain state Memory Engine, BUKAN nested
// field Character Schema; Character Schema v1 tidak diubah.
//
// Batasan keras M2.3.0: modul ini hanya schema + validasi bentuk. Tidak ada
// perception otomatis, retrieval, consolidation, compression, forgetting,
// beliefs, cognition, maupun AI memory di milestone ini. Service/API ada di
// memory-simulation.js; validasi referensi silang ke state (owner/lokasi/
// event terdaftar) ditegakkan state-validator dan reducer replay.
import { characterError } from './character-schema.js';

/** Panjang maksimum content MemoryRecord (karakter). */
export const MEMORY_CONTENT_MAX_LENGTH = 2000;
/** Panjang maksimum memoryType (karakter); extensible, bukan enum tertutup. */
export const MEMORY_TYPE_MAX_LENGTH = 64;
/** Kapasitas maksimum referensi working memory per owner — batas rekayasa awal. */
export const MAX_WORKING_MEMORY_ITEMS = 8;

/** Nilai sourceType yang sah (provenance, bukan kebenaran isi). */
export const MEMORY_SOURCE_TYPES = Object.freeze(['direct', 'reported', 'inferred']);

/** Field tertutup MemoryRecord — properti lain ditolak validator. */
export const MEMORY_RECORD_FIELDS = Object.freeze([
  'id', 'ownerId', 'eventId', 'content', 'memoryType', 'timestamp', 'locationId',
  'sourceType', 'sourceCharacterId', 'confidence', 'importance', 'emotionalImpact',
  'relatedCharacterIds', 'relatedBeliefIds',
]);

/** Field wajib MemoryRecord (eventId/locationId/sourceCharacterId opsional). */
export const MEMORY_RECORD_REQUIRED_FIELDS = Object.freeze([
  'id', 'ownerId', 'content', 'memoryType', 'timestamp', 'sourceType',
  'confidence', 'importance', 'emotionalImpact', 'relatedCharacterIds', 'relatedBeliefIds',
]);

/** Field tertutup WorkingMemoryEntry — properti lain ditolak validator. */
export const WORKING_MEMORY_ENTRY_FIELDS = Object.freeze([
  'ownerId', 'memoryIds', 'lastUpdatedTick',
]);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

/**
 * ID memory deterministik dari ID event penyimpanan: evt_000042 →
 * mem_evt_000042. Tidak memakai RNG/sequence state baru; caller tidak boleh
 * memilih ID. Reducer memvalidasi kecocokan ini terhadap event.id.
 */
export function createMemoryId(eventId) {
  if (!isNonEmptyString(eventId)) {
    throw new TypeError('createMemoryId: eventId wajib string tidak kosong');
  }
  return 'mem_' + eventId;
}

function checkStringArray(errors, value, path, { allowEmpty = true } = {}) {
  if (!Array.isArray(value)) {
    errors.push(characterError('CHARACTER_FIELD_TYPE_INVALID', path, 'array string', value));
    return;
  }
  if (!allowEmpty && value.length === 0) {
    errors.push(characterError('CHARACTER_VALUE_OUT_OF_RANGE', path, 'array tidak kosong', value));
  }
  const seen = new Set();
  value.forEach((item, i) => {
    const p = path + '[' + i + ']';
    if (!isNonEmptyString(item)) {
      errors.push(characterError('CHARACTER_FIELD_TYPE_INVALID', p, 'string tidak kosong', item));
    } else if (seen.has(item)) {
      errors.push(characterError('CHARACTER_VALUE_OUT_OF_RANGE', p, 'nilai unik (tanpa duplikat)', item));
    } else {
      seen.add(item);
    }
  });
}

/**
 * Validasi daftar memory ID untuk working memory (payload update maupun
 * isi entry). `allowEmpty` membedakan sinyal clear pada payload event
 * (boleh kosong) dari entry tersimpan di state (tidak boleh kosong).
 * @returns {{valid: boolean, errors: Array<{code,path,expected,actual}>}}
 */
export function validateWorkingMemoryIds(memoryIds, path = 'memoryIds', { allowEmpty = false } = {}) {
  const errors = [];
  if (!Array.isArray(memoryIds)) {
    errors.push(characterError('CHARACTER_FIELD_TYPE_INVALID', path,
      'array string memory ID (maksimum ' + MAX_WORKING_MEMORY_ITEMS + ')', memoryIds));
    return { valid: false, errors };
  }
  if (!allowEmpty && memoryIds.length === 0) {
    errors.push(characterError('CHARACTER_VALUE_OUT_OF_RANGE', path,
      'array tidak kosong (entry working set kosong harus dihapus, bukan disimpan)', memoryIds));
  }
  if (memoryIds.length > MAX_WORKING_MEMORY_ITEMS) {
    errors.push(characterError('CHARACTER_VALUE_OUT_OF_RANGE', path,
      'maksimum ' + MAX_WORKING_MEMORY_ITEMS + ' memory ID per owner', memoryIds.length));
  }
  const seen = new Set();
  memoryIds.forEach((item, i) => {
    const p = path + '[' + i + ']';
    if (!isNonEmptyString(item)) {
      errors.push(characterError('CHARACTER_FIELD_TYPE_INVALID', p, 'string tidak kosong', item));
    } else if (seen.has(item)) {
      errors.push(characterError('CHARACTER_VALUE_OUT_OF_RANGE', p, 'nilai unik (tanpa duplikat)', item));
    } else {
      seen.add(item);
    }
  });
  return { valid: errors.length === 0, errors };
}

/**
 * Validasi bentuk satu MemoryRecord (kontrak tertutup, tanpa koersi).
 * Memeriksa tipe/rentang/keunikan internal dan aturan provenance yang tidak
 * butuh state (reported wajib sourceCharacterId != ownerId). Referensi ke
 * state — owner/lokasi/source/related character terdaftar, eventId sumber
 * sudah tercatat, timestamp valid menurut kalender — ditegakkan pemanggil
 * dengan akses state (state-validator / reducer replay / service).
 * confidence/importance/emotionalImpact adalah finite number (desimal sah).
 * @returns {{valid: boolean, errors: Array<{code,path,expected,actual}>}}
 */
export function validateMemoryRecord(record, path = 'memory') {
  const errors = [];
  const err = (code, p, expected, actual) => errors.push(characterError(code, p, expected, actual));
  if (!isPlainObject(record)) {
    err('CHARACTER_FIELD_TYPE_INVALID', path, 'object MemoryRecord {' + MEMORY_RECORD_FIELDS.join(', ') + '}', record);
    return { valid: false, errors };
  }
  for (const key of Object.keys(record)) {
    if (!MEMORY_RECORD_FIELDS.includes(key)) {
      err('CHARACTER_UNKNOWN_FIELD', path + '.' + key, 'field diizinkan: ' + MEMORY_RECORD_FIELDS.join(', '), key);
    }
  }
  const has = (k) => Object.prototype.hasOwnProperty.call(record, k);
  for (const field of MEMORY_RECORD_REQUIRED_FIELDS) {
    if (!has(field)) err('CHARACTER_FIELD_MISSING', path + '.' + field, 'field wajib tersedia', undefined);
  }
  const checkRequiredString = (field, maxLength) => {
    if (!has(field)) return;
    const v = record[field];
    const p = path + '.' + field;
    if (typeof v !== 'string' || v.trim().length === 0) {
      err('CHARACTER_FIELD_TYPE_INVALID', p, 'string tidak kosong' + (maxLength ? ' maksimum ' + maxLength + ' karakter' : ''), v);
    } else if (maxLength !== undefined && v.length > maxLength) {
      err('CHARACTER_VALUE_OUT_OF_RANGE', p, 'maksimum ' + maxLength + ' karakter', 'panjang ' + v.length);
    }
  };
  checkRequiredString('id');
  checkRequiredString('ownerId');
  checkRequiredString('content', MEMORY_CONTENT_MAX_LENGTH);
  checkRequiredString('memoryType', MEMORY_TYPE_MAX_LENGTH);

  // Field opsional: bila hadir (dan bukan undefined) wajib string tidak kosong.
  for (const field of ['eventId', 'locationId', 'sourceCharacterId']) {
    if (record[field] !== undefined && !isNonEmptyString(record[field])) {
      err('CHARACTER_FIELD_TYPE_INVALID', path + '.' + field, 'string tidak kosong bila tersedia', record[field]);
    }
  }

  if (has('timestamp')) {
    const ts = record.timestamp;
    const p = path + '.timestamp';
    if (!isPlainObject(ts)) {
      err('CHARACTER_FIELD_TYPE_INVALID', p, 'objek WorldTime', ts);
    } else if (!Number.isInteger(ts.tick) || ts.tick < 0) {
      err('CHARACTER_FIELD_TYPE_INVALID', p + '.tick', 'integer >= 0', ts.tick);
    }
  }

  if (has('sourceType') && !MEMORY_SOURCE_TYPES.includes(record.sourceType)) {
    err('CHARACTER_VALUE_OUT_OF_RANGE', path + '.sourceType',
      'salah satu: ' + MEMORY_SOURCE_TYPES.join(', '), record.sourceType);
  }
  // Provenance: reported wajib sumber selain owner (keberadaan terdaftar
  // diperiksa terhadap state oleh pemanggil).
  if (record.sourceType === 'reported') {
    if (record.sourceCharacterId === undefined) {
      err('CHARACTER_FIELD_MISSING', path + '.sourceCharacterId',
        'wajib tersedia untuk sourceType reported (karakter selain owner)', undefined);
    } else if (isNonEmptyString(record.sourceCharacterId) && isNonEmptyString(record.ownerId)
      && record.sourceCharacterId === record.ownerId) {
      err('CHARACTER_VALUE_OUT_OF_RANGE', path + '.sourceCharacterId',
        'harus karakter selain owner untuk sourceType reported', record.sourceCharacterId);
    }
  }

  const checkFiniteRange = (field, min, max) => {
    if (!has(field)) return;
    const v = record[field];
    const p = path + '.' + field;
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      err('CHARACTER_FIELD_TYPE_INVALID', p, 'finite number ' + min + '..' + max, v);
    } else if (v < min || v > max) {
      err('CHARACTER_VALUE_OUT_OF_RANGE', p, 'finite number ' + min + '..' + max, v);
    }
  };
  checkFiniteRange('confidence', 0, 1);
  checkFiniteRange('importance', 0, 1);
  checkFiniteRange('emotionalImpact', -1, 1);

  if (has('relatedCharacterIds')) {
    checkStringArray(errors, record.relatedCharacterIds, path + '.relatedCharacterIds');
  }
  if (has('relatedBeliefIds')) {
    checkStringArray(errors, record.relatedBeliefIds, path + '.relatedBeliefIds');
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Validasi bentuk satu WorkingMemoryEntry tersimpan: kontrak tertutup
 * {ownerId, memoryIds, lastUpdatedTick}; memoryIds 1..8 unik (entry kosong
 * tidak pernah tersimpan — clear berarti entry dihapus); lastUpdatedTick
 * integer >= 0. Referensi memory ID (ada + owner cocok) dan batas tick kini
 * diperiksa terhadap state oleh pemanggil.
 * @returns {{valid: boolean, errors: Array<{code,path,expected,actual}>}}
 */
export function validateWorkingMemoryEntry(entry, path = 'workingMemory') {
  const errors = [];
  const err = (code, p, expected, actual) => errors.push(characterError(code, p, expected, actual));
  if (!isPlainObject(entry)) {
    err('CHARACTER_FIELD_TYPE_INVALID', path,
      'object WorkingMemoryEntry {ownerId, memoryIds, lastUpdatedTick}', entry);
    return { valid: false, errors };
  }
  for (const key of Object.keys(entry)) {
    if (!WORKING_MEMORY_ENTRY_FIELDS.includes(key)) {
      err('CHARACTER_UNKNOWN_FIELD', path + '.' + key,
        'field diizinkan: ' + WORKING_MEMORY_ENTRY_FIELDS.join(', '), key);
    }
  }
  const has = (k) => Object.prototype.hasOwnProperty.call(entry, k);
  if (!has('ownerId')) {
    err('CHARACTER_FIELD_MISSING', path + '.ownerId', 'field wajib tersedia', undefined);
  } else if (!isNonEmptyString(entry.ownerId)) {
    err('CHARACTER_FIELD_TYPE_INVALID', path + '.ownerId', 'string tidak kosong', entry.ownerId);
  }
  if (!has('memoryIds')) {
    err('CHARACTER_FIELD_MISSING', path + '.memoryIds', 'field wajib tersedia', undefined);
  } else {
    for (const e of validateWorkingMemoryIds(entry.memoryIds, path + '.memoryIds').errors) errors.push(e);
  }
  if (!has('lastUpdatedTick')) {
    err('CHARACTER_FIELD_MISSING', path + '.lastUpdatedTick', 'field wajib tersedia', undefined);
  } else if (!Number.isInteger(entry.lastUpdatedTick) || entry.lastUpdatedTick < 0) {
    err('CHARACTER_FIELD_TYPE_INVALID', path + '.lastUpdatedTick', 'integer >= 0', entry.lastUpdatedTick);
  }
  return { valid: errors.length === 0, errors };
}
