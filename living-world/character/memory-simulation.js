// Memory Core Foundation (M2.3.0) — service/command APIs untuk long-term
// memory (append-only) dan working-memory index, plus helper draft murni
// yang dipakai bersama oleh service dan reducer replay (hasil service ==
// hasil replay).
//
// Batasan keras M2.3.0: service ini TIDAK menentukan apakah NPC mengetahui
// sebuah kejadian (tidak ada perception/awareness otomatis), tidak membuat
// memory dari EventBus, dan record yang sudah tersimpan tidak pernah diubah
// atau dihapus oleh modul ini. Pemanggil secara eksplisit memberikan record
// yang memang sudah diputuskan layak disimpan. Semua mutasi lewat transaksi
// resmi WorldManager; tanpa RNG/Math.random/waktu sistem/AI.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import {
  MEMORY_CONTENT_MAX_LENGTH,
  MEMORY_TYPE_MAX_LENGTH,
  MEMORY_SOURCE_TYPES,
  MAX_WORKING_MEMORY_ITEMS,
  createMemoryId,
  validateMemoryRecord,
  validateWorkingMemoryIds,
} from './memory.js';

/** Field input storeMemory yang boleh dikirim caller (id/timestamp TIDAK boleh). */
export const MEMORY_STORE_INPUT_FIELDS = Object.freeze([
  'ownerId', 'eventId', 'content', 'memoryType', 'locationId', 'sourceType',
  'sourceCharacterId', 'confidence', 'importance', 'emotionalImpact',
  'relatedCharacterIds', 'relatedBeliefIds',
]);

/** Field input setWorkingMemory / payload WORKING_MEMORY_UPDATED (tertutup). */
export const WORKING_MEMORY_UPDATE_FIELDS = Object.freeze(['ownerId', 'memoryIds']);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function assertManager(manager, fnName) {
  if (!manager || typeof manager.dispatch !== 'function' || typeof manager.createEvent !== 'function'
    || typeof manager.dispatchNew !== 'function' || typeof manager.getState !== 'function'
    || !manager.clock || !manager.currentTime) {
    throw new TypeError(fnName + ': manager wajib WorldManager (dengan createEvent/dispatch/getState/clock)');
  }
}

function characterIdSet(state) {
  return new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(c => c && c.identity && c.identity.id).filter(x => typeof x === 'string'));
}

function stringArrayOf(value, field, fnName) {
  if (!Array.isArray(value)) {
    throw new TypeError(fnName + ': ' + field + ' wajib berupa array string');
  }
  const seen = new Set();
  for (const item of value) {
    if (!isNonEmptyString(item)) {
      throw new TypeError(fnName + ': ' + field + ' hanya boleh berisi string tidak kosong');
    }
    if (seen.has(item)) {
      throw new RangeError(fnName + ': ' + field + ' tidak boleh berisi duplikat: ' + item);
    }
    seen.add(item);
  }
  return [...value];
}

/**
 * Validasi bentuk input storeMemory + referensi awal terhadap state SEBELUM
 * event dibuat. Mengembalikan salinan bersih field caller (array di-clone;
 * input pemanggil tidak dimutasi dan tidak dipegang referensinya).
 * @throws TypeError/RangeError untuk bentuk tidak valid;
 *         Error MEMORY_*_NOT_FOUND untuk referensi tak dikenal.
 */
function validateStoreInput(manager, input, fnName) {
  if (!isPlainObject(input)) throw new TypeError(fnName + ': input wajib berupa objek');
  for (const key of Object.keys(input)) {
    if (!MEMORY_STORE_INPUT_FIELDS.includes(key)) {
      throw new TypeError(fnName + ': field tidak dikenal: ' + key
        + ' (id dan timestamp dibentuk service dari event; dilarang dikirim caller)');
    }
  }
  for (const field of ['ownerId', 'content', 'memoryType', 'sourceType', 'confidence', 'importance',
    'emotionalImpact', 'relatedCharacterIds', 'relatedBeliefIds']) {
    if (!Object.prototype.hasOwnProperty.call(input, field)) {
      throw new TypeError(fnName + ': field wajib tersedia: ' + field);
    }
  }
  if (!isNonEmptyString(input.ownerId)) throw new TypeError(fnName + ': ownerId wajib string tidak kosong');
  if (typeof input.content !== 'string' || input.content.trim().length === 0) {
    throw new TypeError(fnName + ': content wajib string tidak kosong');
  }
  if (input.content.length > MEMORY_CONTENT_MAX_LENGTH) {
    throw new RangeError(fnName + ': content maksimum ' + MEMORY_CONTENT_MAX_LENGTH + ' karakter');
  }
  if (typeof input.memoryType !== 'string' || input.memoryType.trim().length === 0) {
    throw new TypeError(fnName + ': memoryType wajib string tidak kosong');
  }
  if (input.memoryType.length > MEMORY_TYPE_MAX_LENGTH) {
    throw new RangeError(fnName + ': memoryType maksimum ' + MEMORY_TYPE_MAX_LENGTH + ' karakter');
  }
  if (!MEMORY_SOURCE_TYPES.includes(input.sourceType)) {
    throw new RangeError(fnName + ': sourceType harus salah satu: ' + MEMORY_SOURCE_TYPES.join(', '));
  }
  for (const field of ['eventId', 'locationId', 'sourceCharacterId']) {
    if (input[field] !== undefined && !isNonEmptyString(input[field])) {
      throw new TypeError(fnName + ': ' + field + ' bila tersedia wajib string tidak kosong');
    }
  }
  if (input.sourceType === 'reported') {
    if (input.sourceCharacterId === undefined) {
      throw new TypeError(fnName + ': sourceCharacterId wajib untuk sourceType reported');
    }
    if (input.sourceCharacterId === input.ownerId) {
      throw new RangeError(fnName + ': sourceCharacterId untuk reported harus karakter selain owner');
    }
  }
  const checkRange = (field, min, max) => {
    const v = input[field];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new TypeError(fnName + ': ' + field + ' wajib finite number ' + min + '..' + max);
    }
    if (v < min || v > max) throw new RangeError(fnName + ': ' + field + ' di luar rentang ' + min + '..' + max + ': ' + v);
    return v;
  };
  const confidence = checkRange('confidence', 0, 1);
  const importance = checkRange('importance', 0, 1);
  const emotionalImpact = checkRange('emotionalImpact', -1, 1);
  const relatedCharacterIds = stringArrayOf(input.relatedCharacterIds, 'relatedCharacterIds', fnName);
  const relatedBeliefIds = stringArrayOf(input.relatedBeliefIds, 'relatedBeliefIds', fnName);

  const state = manager.getState();
  const known = characterIdSet(state);
  if (!known.has(input.ownerId)) {
    throw new Error('MEMORY_OWNER_NOT_FOUND: ownerId tidak merujuk karakter terdaftar: ' + input.ownerId);
  }
  if (input.sourceCharacterId !== undefined && !known.has(input.sourceCharacterId)) {
    throw new Error('MEMORY_SOURCE_CHARACTER_NOT_FOUND: sourceCharacterId tidak merujuk karakter terdaftar: ' + input.sourceCharacterId);
  }
  for (const id of relatedCharacterIds) {
    if (!known.has(id)) {
      throw new Error('MEMORY_RELATED_CHARACTER_NOT_FOUND: relatedCharacterIds tidak merujuk karakter terdaftar: ' + id);
    }
  }
  if (input.locationId !== undefined) {
    const locationIds = new Set((Array.isArray(state.locations) ? state.locations : [])
      .map(x => x && x.id).filter(x => typeof x === 'string'));
    if (!locationIds.has(input.locationId)) {
      throw new Error('MEMORY_LOCATION_NOT_FOUND: locationId tidak merujuk lokasi terdaftar: ' + input.locationId);
    }
  }
  if (input.eventId !== undefined) {
    const eventIds = new Set((Array.isArray(state.eventLog) ? state.eventLog : [])
      .map(e => e && e.id).filter(x => typeof x === 'string'));
    if (!eventIds.has(input.eventId)) {
      throw new Error('MEMORY_SOURCE_EVENT_NOT_FOUND: eventId sumber tidak tercatat di eventLog: ' + input.eventId);
    }
  }
  return {
    ownerId: input.ownerId,
    ...(input.eventId !== undefined ? { eventId: input.eventId } : {}),
    content: input.content,
    memoryType: input.memoryType,
    ...(input.locationId !== undefined ? { locationId: input.locationId } : {}),
    sourceType: input.sourceType,
    ...(input.sourceCharacterId !== undefined ? { sourceCharacterId: input.sourceCharacterId } : {}),
    confidence,
    importance,
    emotionalImpact,
    relatedCharacterIds,
    relatedBeliefIds,
  };
}

function buildMemoryRecord(cleanInput, memoryId, timestamp) {
  const record = {
    id: memoryId,
    ownerId: cleanInput.ownerId,
    ...(cleanInput.eventId !== undefined ? { eventId: cleanInput.eventId } : {}),
    content: cleanInput.content,
    memoryType: cleanInput.memoryType,
    timestamp: canonicalClone(timestamp),
    ...(cleanInput.locationId !== undefined ? { locationId: cleanInput.locationId } : {}),
    sourceType: cleanInput.sourceType,
    ...(cleanInput.sourceCharacterId !== undefined ? { sourceCharacterId: cleanInput.sourceCharacterId } : {}),
    confidence: cleanInput.confidence,
    importance: cleanInput.importance,
    emotionalImpact: cleanInput.emotionalImpact,
    relatedCharacterIds: [...cleanInput.relatedCharacterIds],
    relatedBeliefIds: [...cleanInput.relatedBeliefIds],
  };
  const check = validateMemoryRecord(record, 'memory');
  if (!check.valid) {
    throw new Error('MEMORY_RECORD_INVALID: record hasil bentukan service tidak valid: '
      + check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  return record;
}

/**
 * Helper draft murni (dipakai mutator service & reducer replay): tambahkan
 * record secara append-only, membuat array draft.memories bila belum ada.
 * Record dianggap sudah tervalidasi penuh oleh pemanggil.
 */
export function applyMemoryStoredToDraft(draft, record) {
  if (!Array.isArray(draft.memories)) draft.memories = [];
  draft.memories.push(canonicalClone(record));
  return canonicalClone(record);
}

/**
 * Helper draft murni (dipakai mutator service & reducer replay): upsert
 * working set owner (atau hapus entry bila memoryIds kosong — key koleksi
 * tidak dibuat hanya untuk penghapusan). Tidak menyentuh MemoryRecord.
 */
export function applyWorkingMemoryToDraft(draft, payload, tick) {
  if (!Array.isArray(draft.workingMemories)) {
    if (!payload.memoryIds || payload.memoryIds.length === 0) return null;
    draft.workingMemories = [];
  }
  if (!payload.memoryIds || payload.memoryIds.length === 0) {
    draft.workingMemories = draft.workingMemories.filter(e => !(e && e.ownerId === payload.ownerId));
    return null;
  }
  const entry = {
    ownerId: payload.ownerId,
    memoryIds: [...payload.memoryIds],
    lastUpdatedTick: tick,
  };
  const index = draft.workingMemories.findIndex(e => e && e.ownerId === payload.ownerId);
  if (index >= 0) draft.workingMemories[index] = entry;
  else draft.workingMemories.push(entry);
  return canonicalClone(entry);
}

function workingRecordsOf(state, ownerId) {
  const entry = (Array.isArray(state.workingMemories) ? state.workingMemories : [])
    .find(e => e && e.ownerId === ownerId);
  if (!entry) return [];
  const byId = new Map((Array.isArray(state.memories) ? state.memories : []).map(r => [r && r.id, r]));
  return entry.memoryIds.map(id => canonicalClone(byId.get(id))).filter(Boolean);
}

/**
 * Simpan satu MemoryRecord long-term (append-only, immutable pada M2.3.0)
 * lewat transaksi resmi MEMORY_STORED. ID (mem_<event.id>) dan timestamp
 * (waktu dunia saat ini) dibentuk service — caller tidak mengirim keduanya.
 * @returns hasil dispatch resmi ({ok, errors, errorDetails, event, state})
 *          ditambah `memory` (clone record) bila sukses.
 * @throws TypeError/RangeError untuk input tidak valid (state tidak disentuh),
 *         Error MEMORY_*_NOT_FOUND untuk referensi tak dikenal.
 */
export function storeMemory(manager, input) {
  const fn = 'storeMemory';
  assertManager(manager, fn);
  const clean = validateStoreInput(manager, input, fn);
  // Alokasikan ID event untuk membentuk memoryId deterministik dan timestamp
  // dari waktu dunia saat ini, sebelum dispatch (createEvent tidak mengonsumsi
  // seq — nomor hanya terpakai bila transaksi sukses di-commit).
  const probe = manager.createEvent({ type: 'MEMORY_STORED', targetIds: [clean.ownerId], payload: {} });
  const memoryId = createMemoryId(probe.id);
  const timestamp = canonicalClone(manager.currentTime);
  const record = buildMemoryRecord(clean, memoryId, timestamp);
  const event = manager.createEvent({
    type: 'MEMORY_STORED',
    targetIds: [clean.ownerId],
    causeType: 'SYSTEM',
    causeEventIds: clean.eventId !== undefined ? [clean.eventId] : [],
    payload: record,
    effects: [{ system: 'memory-engine', description: 'Memory disimpan untuk ' + clean.ownerId + ' (' + memoryId + ')' }],
  });
  const result = manager.dispatch(event, draft => { applyMemoryStoredToDraft(draft, record); });
  if (!result.ok) return result;
  return { ...result, memory: canonicalClone(record) };
}

/**
 * Ganti seluruh working set seorang owner secara atomik persis mengikuti
 * urutan input (maksimum MAX_WORKING_MEMORY_ITEMS referensi; semua harus
 * record milik owner). Input sama dengan working set sekarang (termasuk
 * kosong→kosong) adalah no-op sukses tanpa event/revision/hash baru;
 * perubahan urutan saja dianggap perubahan. Kosong dengan entry existing
 * menerbitkan event penghapus entry.
 * @returns hasil dispatch resmi ditambah `workingMemory` (clone record
 *          sesuai urutan aktif), atau bentuk no-op eksplisit.
 * @throws TypeError/RangeError untuk input tidak valid;
 *         Error WORKING_MEMORY_* untuk owner/referensi tak dikenal.
 */
export function setWorkingMemory(manager, input) {
  const fn = 'setWorkingMemory';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib berupa objek {ownerId, memoryIds}');
  for (const key of Object.keys(input)) {
    if (!WORKING_MEMORY_UPDATE_FIELDS.includes(key)) {
      throw new TypeError(fn + ': field tidak dikenal: ' + key
        + ' (tick/timestamp berasal dari event, tidak boleh dikirim caller)');
    }
  }
  if (!isNonEmptyString(input.ownerId)) throw new TypeError(fn + ': ownerId wajib string tidak kosong');
  if (!Object.prototype.hasOwnProperty.call(input, 'memoryIds')) {
    throw new TypeError(fn + ': memoryIds wajib tersedia (array, boleh kosong untuk membersihkan)');
  }
  const idsCheck = validateWorkingMemoryIds(input.memoryIds, 'memoryIds', { allowEmpty: true });
  if (!idsCheck.valid) {
    const first = idsCheck.errors[0];
    throw new RangeError(fn + ': ' + first.path + ' tidak valid (' + first.expected + ')');
  }
  const state = manager.getState();
  if (!characterIdSet(state).has(input.ownerId)) {
    throw new Error('WORKING_MEMORY_OWNER_NOT_FOUND: ownerId tidak merujuk karakter terdaftar: ' + input.ownerId);
  }
  const byId = new Map((Array.isArray(state.memories) ? state.memories : []).map(r => [r && r.id, r]));
  for (const id of input.memoryIds) {
    const record = byId.get(id);
    if (!record) {
      throw new Error('WORKING_MEMORY_REFERENCE_NOT_FOUND: memory ID tidak tersimpan: ' + id);
    }
    if (record.ownerId !== input.ownerId) {
      throw new Error('WORKING_MEMORY_OWNER_MISMATCH: memory ' + id + ' dimiliki ' + record.ownerId + ', bukan ' + input.ownerId);
    }
  }
  const currentEntry = (Array.isArray(state.workingMemories) ? state.workingMemories : [])
    .find(e => e && e.ownerId === input.ownerId);
  const currentIds = currentEntry ? [...currentEntry.memoryIds] : [];
  const payload = { ownerId: input.ownerId, memoryIds: [...input.memoryIds] };
  const sameWorkingSet = currentIds.length === payload.memoryIds.length
    && currentIds.every((id, i) => id === payload.memoryIds[i]);
  if (sameWorkingSet) {
    return {
      ok: true, errors: [], errorDetails: [], event: null, state,
      workingMemory: workingRecordsOf(state, input.ownerId),
    };
  }
  const tick = state.currentTime.tick;
  const result = manager.dispatchNew(
    {
      type: 'WORKING_MEMORY_UPDATED',
      targetIds: [input.ownerId],
      causeType: 'SYSTEM',
      payload,
      effects: [{
        system: 'memory-engine',
        description: 'Working memory ' + input.ownerId + ' diperbarui (' + payload.memoryIds.length + ' referensi aktif)',
      }],
    },
    draft => { applyWorkingMemoryToDraft(draft, payload, tick); },
  );
  if (!result.ok) return result;
  return { ...result, workingMemory: manager.getWorkingMemory(input.ownerId) };
}

export { MAX_WORKING_MEMORY_ITEMS };
