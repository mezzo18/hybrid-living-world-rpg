// Validator state & snapshot (M0.1.1 §2.2, §3.2–§3.4).
// Dipisahkan dari TransactionManager: transaksi memeriksa EVENT, validator ini
// memeriksa STATE HASIL dan SNAPSHOT secara utuh sebelum commit/restore.
// Semua fungsi mengembalikan daftar pesan error (string); kosong = valid.
// API lama (errors berbasis string) dipertahankan agar tes M0.1.0 tetap kompatibel.
// M1.0 (Addendum §1,§6): state-validator adalah PEMILIK validasi struktur
// WorldState. Untuk karakter ia mendelegasikan kontrak schema ke
// character/character-validator.js (satu sumber kebenaran aturan karakter) —
// tidak menyalin aturan schema ke sini. Batas ruleset yang lebih ketat
// (spesies/scale tertentu) hanya dapat ditegakkan bila diberikan lewat
// options.characterRules yang eksplisit; tidak ada global mutable rules.
import { WorldClock } from './world-clock.js';
import { computeHash } from '../shared/utilities/hash.js';
import { stableStringify } from '../shared/utilities/stable-stringify.js';
import { validateCharacter } from '../character/character-validator.js';
import { validatePersonalityEntry } from '../character/personality.js';
import { validateEmotionEntry } from '../character/emotion.js';
import { validateMemoryRecord, validateWorkingMemoryEntry, createMemoryId } from '../character/memory.js';

export const SNAPSHOT_KIND = 'living-world-snapshot';
export const SNAPSHOT_VERSION = 1;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function clockFromCalendar(calendar, errors) {
  try {
    return new WorldClock(calendar);
  } catch (err) {
    errors.push('state.calendar tidak valid: ' + String((err && err.message) ?? err));
    return null;
  }
}

/** Telusuri nilai: angka wajib finite, tipe wajib JSON-safe, referensi melingkar ditolak. */
function walkValue(value, path, ancestors, errors) {
  const t = typeof value;
  if (value === null || t === 'string' || t === 'boolean') return;
  if (t === 'number') {
    if (!Number.isFinite(value)) errors.push(path + ': angka tidak finite (' + String(value) + ')');
    return;
  }
  if (t !== 'object') {
    errors.push(path + ': tipe tidak didukung dalam state: ' + t);
    return;
  }
  if (ancestors.has(value)) {
    errors.push(path + ': referensi melingkar (circular) dalam state');
    return;
  }
  ancestors.add(value);
  if (Array.isArray(value)) {
    value.forEach((v, i) => walkValue(v, path + '[' + i + ']', ancestors, errors));
  } else {
    for (const k of Object.keys(value)) walkValue(value[k], path + '.' + k, ancestors, errors);
  }
  ancestors.delete(value);
}

function checkIdList(entries, field, errors) {
  const seen = new Set();
  entries.forEach((entry, i) => {
    if (!isPlainObject(entry)) {
      errors.push('state.' + field + '[' + i + '] harus berupa objek');
      return;
    }
    if (typeof entry.id !== 'string' || entry.id.length === 0) {
      errors.push('state.' + field + '[' + i + '].id wajib berupa string tidak kosong');
    } else if (seen.has(entry.id)) {
      errors.push('state.' + field + ' memiliki id duplikat: ' + entry.id);
    } else {
      seen.add(entry.id);
    }
  });
}

/**
 * Karakter di WorldState (M1.0): SETIAP entri wajib memenuhi Character Schema
 * (didelegasikan ke validateCharacter — satu sumber kebenaran), dan ID unik
 * per world tetap ditegakkan di lapisan state ini.
 * Kebijakan kompatibilitas snapshot M0 (Addendum §4): snapshot M0 yang
 * kompatibel adalah yang characters-nya kosong (bentuk aktual runtime M0).
 * Entri datar legacy {id, ...} tanpa identity TIDAK otomatis kompatibel
 * dengan schema M1.0 dan akan ditolak di sini — tidak ada migrasi diam-diam.
 */
function checkCharacters(entries, errors, state, characterRules) {
  const seen = new Set();
  entries.forEach((entry, i) => {
    if (!isPlainObject(entry)) {
      errors.push('state.characters[' + i + '] harus berupa objek');
      return;
    }
    const res = validateCharacter(entry, characterRules ?? null, {
      expectedWorldId: typeof state.worldId === 'string' ? state.worldId : undefined,
    });
    for (const e of res.errors) {
      errors.push('state.characters[' + i + ']: ' + e.code + ' @ ' + e.path + ' (' + e.expected + ')');
    }
    const nestedId = isPlainObject(entry.identity) ? entry.identity.id : undefined;
    const id = typeof nestedId === 'string' && nestedId.length > 0 ? nestedId : entry.id;
    if (typeof id === 'string' && id.length > 0 && seen.has(id)) {
      errors.push('state.characters memiliki id duplikat: ' + id);
    } else if (typeof id === 'string' && id.length > 0) {
      seen.add(id);
    }
  });
}

/**
 * M1 Character Foundation: dynamic life state is separate from the closed M1.0
 * identity/schema contract. It is optional for old snapshots and strictly
 * validated whenever present.
 */
function checkLifeStates(entries, state, errors) {
  if (!Array.isArray(entries)) {
    errors.push('state.lifeStates harus berupa array bila tersedia');
    return;
  }
  const characterIds = new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  const locationIds = new Set((Array.isArray(state.locations) ? state.locations : [])
    .map(x => x && x.id).filter(x => typeof x === 'string'));
  const seen = new Set();
  const needIds = ['hunger', 'thirst', 'fatigue'];
  entries.forEach((life, i) => {
    const p = 'state.lifeStates[' + i + ']';
    if (!isPlainObject(life)) { errors.push(p + ' harus berupa objek'); return; }
    if (typeof life.characterId !== 'string' || !characterIds.has(life.characterId)) {
      errors.push(p + '.characterId harus merujuk karakter yang terdaftar');
    } else if (seen.has(life.characterId)) {
      errors.push(p + '.characterId duplikat: ' + life.characterId);
    } else seen.add(life.characterId);
    if (!isPlainObject(life.needs)) errors.push(p + '.needs harus berupa objek');
    else for (const id of needIds) {
      const value = life.needs[id];
      if (!Number.isFinite(value) || value < 0 || value > 100) errors.push(p + '.needs.' + id + ' harus finite dalam rentang 0..100');
    }
    if (!isPlainObject(life.inventory)) errors.push(p + '.inventory harus berupa objek');
    else for (const key of ['foodUnits', 'waterUnits']) {
      if (!Number.isInteger(life.inventory[key]) || life.inventory[key] < 0) errors.push(p + '.inventory.' + key + ' harus integer >= 0');
    }
    if (!Number.isFinite(life.health) || life.health < 0 || life.health > 100) errors.push(p + '.health harus finite dalam rentang 0..100');
    if (!['active', 'deceased'].includes(life.status)) errors.push(p + '.status harus active atau deceased');
    for (const key of ['locationId', 'homeLocationId', 'workLocationId']) {
      if (typeof life[key] !== 'string' || !locationIds.has(life[key])) errors.push(p + '.' + key + ' harus merujuk lokasi yang tersedia');
    }
    if (typeof life.jobId !== 'string' || !life.jobId) errors.push(p + '.jobId harus string tidak kosong');
    if (!isPlainObject(life.activity) || !['IDLE', 'EAT', 'DRINK', 'SLEEP', 'WORK', 'REST'].includes(life.activity.id)
      || !Number.isInteger(life.activity.startedTick) || life.activity.startedTick < 0
      || !Number.isInteger(life.activity.lastTick) || life.activity.lastTick < life.activity.startedTick) {
      errors.push(p + '.activity tidak valid');
    }
    if (!Number.isInteger(life.workHours) || life.workHours < 0) errors.push(p + '.workHours harus integer >= 0');
    if (!Number.isInteger(life.lastUpdatedTick) || life.lastUpdatedTick < 0) errors.push(p + '.lastUpdatedTick harus integer >= 0');
  });
}

/**
 * M2.1 Personality Foundation: data personality adalah field opsional terpisah
 * (pola lifeStates) — absen pada snapshot lama diterima; bila hadir divalidasi
 * ketat lewat satu sumber aturan di character/personality.js: lima trait
 * wajib integer 0..100, characterId merujuk karakter terdaftar, tanpa duplikat.
 * Entri yang hilang untuk suatu karakter BUKAN error state (semantik default
 * netral ditangani migrasi restore & API baca WorldManager).
 */
function checkPersonalities(entries, state, errors) {
  if (!Array.isArray(entries)) {
    errors.push('state.personalities harus berupa array bila tersedia');
    return;
  }
  const characterIds = new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  const seen = new Set();
  entries.forEach((entry, i) => {
    const p = 'state.personalities[' + i + ']';
    const res = validatePersonalityEntry(entry, p);
    for (const e of res.errors) {
      errors.push(p + ': ' + e.code + ' @ ' + e.path + ' (' + e.expected + ')');
    }
    if (isPlainObject(entry)) {
      if (typeof entry.characterId !== 'string' || !characterIds.has(entry.characterId)) {
        errors.push(p + '.characterId harus merujuk karakter yang terdaftar');
      } else if (seen.has(entry.characterId)) {
        errors.push(p + '.characterId duplikat: ' + entry.characterId);
      } else seen.add(entry.characterId);
    }
  });
}

/**
 * M2.2.1 Emotion Foundation: data emosi adalah field opsional terpisah
 * (pola personalities) — absen pada snapshot lama diterima; bila hadir
 * divalidasi ketat lewat satu sumber aturan di character/emotion.js:
 * valence/arousal integer 0..100, lastUpdatedTick integer >= 0,
 * lastStimulusType string|null, characterId merujuk karakter terdaftar,
 * tanpa duplikat. Entri yang hilang untuk suatu karakter BUKAN error state
 * (semantik default ditangani migrasi restore & API baca WorldManager;
 * kelengkapan collection penuh ditegakkan validateEmotionCollection dan
 * jalur generasi).
 */
function checkEmotions(entries, state, errors) {
  if (!Array.isArray(entries)) {
    errors.push('state.emotions harus berupa array bila tersedia');
    return;
  }
  const characterIds = new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  const seen = new Set();
  entries.forEach((entry, i) => {
    const p = 'state.emotions[' + i + ']';
    const res = validateEmotionEntry(entry, p);
    for (const e of res.errors) {
      errors.push(p + ': ' + e.code + ' @ ' + e.path + ' (' + e.expected + ')');
    }
    if (isPlainObject(entry)) {
      if (typeof entry.characterId !== 'string' || !characterIds.has(entry.characterId)) {
        errors.push(p + '.characterId harus merujuk karakter yang terdaftar');
      } else if (seen.has(entry.characterId)) {
        errors.push(p + '.characterId duplikat: ' + entry.characterId);
      } else seen.add(entry.characterId);
    }
  });
}

/**
 * M2.3.0 Memory Core: memories adalah field opsional terpisah (pola
 * personalities/emotions) — absen pada snapshot lama diterima tanpa default
 * sintetis; bila hadir divalidasi ketat lewat satu sumber aturan di
 * character/memory.js PLUS referensi silang terhadap state: id unik, owner/
 * lokasi/source/related-character terdaftar, eventId sumber tercatat,
 * timestamp valid menurut kalender dan tidak melampaui tick dunia kini.
 * relatedBeliefIds hanya divalidasi bentuk/keunikan (domain Belief belum
 * ada — tanpa klaim referensi terverifikasi).
 */
function checkMemories(entries, state, errors, clock, currentTick) {
  if (!Array.isArray(entries)) {
    errors.push('state.memories harus berupa array bila tersedia');
    return;
  }
  const characterIds = new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  const locationIds = new Set((Array.isArray(state.locations) ? state.locations : [])
    .map(x => x && x.id).filter(x => typeof x === 'string'));
  const eventIds = new Set((Array.isArray(state.eventLog) ? state.eventLog : [])
    .map(x => x && x.id).filter(x => typeof x === 'string'));
  const seenIds = new Set();
  entries.forEach((entry, i) => {
    const p = 'state.memories[' + i + ']';
    const res = validateMemoryRecord(entry, p);
    for (const e of res.errors) {
      errors.push(p + ': ' + e.code + ' @ ' + e.path + ' (' + e.expected + ')');
    }
    if (!isPlainObject(entry)) return;
    if (typeof entry.id === 'string' && entry.id.trim().length > 0) {
      if (seenIds.has(entry.id)) errors.push(p + '.id duplikat: ' + entry.id);
      else seenIds.add(entry.id);
    }
    if (typeof entry.ownerId !== 'string' || !characterIds.has(entry.ownerId)) {
      errors.push(p + '.ownerId harus merujuk karakter yang terdaftar');
    }
    if (entry.locationId !== undefined
      && (typeof entry.locationId !== 'string' || !locationIds.has(entry.locationId))) {
      errors.push(p + '.locationId harus merujuk lokasi yang terdaftar');
    }
    if (entry.sourceCharacterId !== undefined
      && (typeof entry.sourceCharacterId !== 'string' || !characterIds.has(entry.sourceCharacterId))) {
      errors.push(p + '.sourceCharacterId harus merujuk karakter yang terdaftar');
    }
    if (Array.isArray(entry.relatedCharacterIds)) {
      for (const id of entry.relatedCharacterIds) {
        if (typeof id === 'string' && !characterIds.has(id)) {
          errors.push(p + '.relatedCharacterIds harus merujuk karakter yang terdaftar: ' + id);
        }
      }
    }
    if (entry.eventId !== undefined
      && (typeof entry.eventId !== 'string' || !eventIds.has(entry.eventId))) {
      errors.push(p + '.eventId harus merujuk event yang tercatat di eventLog');
    }
    if (isPlainObject(entry.timestamp) && Number.isInteger(entry.timestamp.tick) && entry.timestamp.tick >= 0) {
      if (clock && !clock.isValidTime(entry.timestamp)) {
        errors.push(p + '.timestamp tidak valid menurut kalender ruleset');
      } else if (currentTick !== null && entry.timestamp.tick > currentTick) {
        errors.push(p + '.timestamp melampaui tick dunia saat ini (' + currentTick + ')');
      }
    }
  });
}

/**
 * M2.3.0 Working Memory: workingMemories adalah field opsional terpisah —
 * absen diterima; bila hadir divalidasi lewat character/memory.js PLUS
 * referensi: satu entry per owner terdaftar, memoryIds unik/maksimum 8,
 * setiap ID menunjuk record yang ada milik owner yang sama, dan
 * lastUpdatedTick integer tidak melampaui tick dunia kini. Entry dengan
 * working set kosong tidak pernah sah tersimpan (clear = entry dihapus).
 */
function checkWorkingMemories(entries, state, errors, currentTick) {
  if (!Array.isArray(entries)) {
    errors.push('state.workingMemories harus berupa array bila tersedia');
    return;
  }
  const characterIds = new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  const memoryById = new Map((Array.isArray(state.memories) ? state.memories : [])
    .filter(x => x && typeof x.id === 'string').map(x => [x.id, x]));
  const seenOwners = new Set();
  entries.forEach((entry, i) => {
    const p = 'state.workingMemories[' + i + ']';
    const res = validateWorkingMemoryEntry(entry, p);
    for (const e of res.errors) {
      errors.push(p + ': ' + e.code + ' @ ' + e.path + ' (' + e.expected + ')');
    }
    if (!isPlainObject(entry)) return;
    if (typeof entry.ownerId !== 'string' || !characterIds.has(entry.ownerId)) {
      errors.push(p + '.ownerId harus merujuk karakter yang terdaftar');
    } else if (seenOwners.has(entry.ownerId)) {
      errors.push(p + '.ownerId duplikat (satu entry per owner): ' + entry.ownerId);
    } else {
      seenOwners.add(entry.ownerId);
    }
    if (Array.isArray(entry.memoryIds)) {
      for (const id of entry.memoryIds) {
        if (typeof id !== 'string') continue;
        const record = memoryById.get(id);
        if (!record) {
          errors.push(p + '.memoryIds harus merujuk MemoryRecord yang tersimpan: ' + id);
        } else if (record.ownerId !== entry.ownerId) {
          errors.push(p + '.memoryIds menunjuk record milik owner lain: ' + id);
        }
      }
    }
    if (Number.isInteger(entry.lastUpdatedTick) && entry.lastUpdatedTick >= 0
      && currentTick !== null && entry.lastUpdatedTick > currentTick) {
      errors.push(p + '.lastUpdatedTick melampaui tick dunia saat ini (' + currentTick + ')');
    }
  });
}

function sameJsonValue(a, b) {
  try {
    return stableStringify(a) === stableStringify(b);
  } catch {
    return false;
  }
}

/**
 * M2.3.0 review fix (integritas snapshot, saran audit Pegi): setiap
 * MemoryRecord wajib terikat ke tepat satu event penyimpanan
 * MEMORY_STORED di eventLog — id tepat mem_<event.id> (createMemoryId),
 * payload event sama persis dengan record, targetIds tepat [ownerId],
 * timestamp event sama persis dengan record.timestamp, dan eventId
 * sumber (bila ada) tercatat SEBELUM event penyimpanan di log.
 * Sebaliknya setiap event MEMORY_STORED wajib memiliki MemoryRecord
 * yang sesuai. Snapshot yang record/event-nya diedit lalu checksum
 * dihitung ulang (stateHash diperbarui) tetap tertangkap di sini.
 * Aman bagi jalur resmi: TransactionManager dan replay mendorong event
 * ke draft.eventLog SEBELUM validateWorldState dijalankan, sehingga
 * state hasil transaksi/replay yang sah selalu lolos. Tanpa
 * MEMORY_STORED dan tanpa memories helper ini tidak melakukan apa pun
 * (snapshot lama tetap valid).
 */
function checkMemoryEventLinks(state, errors) {
  const eventLog = Array.isArray(state.eventLog) ? state.eventLog : [];
  const records = Array.isArray(state.memories) ? state.memories : [];
  if (eventLog.length === 0 && records.length === 0) return;
  const storedById = new Map();
  const indexByEventId = new Map();
  eventLog.forEach((entry, i) => {
    if (!isPlainObject(entry) || typeof entry.id !== 'string' || entry.id.trim().length === 0) return;
    if (!indexByEventId.has(entry.id)) indexByEventId.set(entry.id, i);
    if (entry.type === 'MEMORY_STORED' && !storedById.has(entry.id)) {
      storedById.set(entry.id, { event: entry, index: i });
    }
  });
  if (records.length === 0 && storedById.size === 0) return;
  const recordIds = new Set();
  records.forEach((entry, i) => {
    const p = 'state.memories[' + i + ']';
    if (!isPlainObject(entry) || typeof entry.id !== 'string' || entry.id.trim().length === 0) return;
    recordIds.add(entry.id);
    const derivedEventId = entry.id.startsWith('mem_') ? entry.id.slice(4) : '';
    if (derivedEventId.length === 0) {
      errors.push(p + '.id harus berbentuk mem_<eventId penyimpanan> (MEMORY_ID_INVALID: ' + entry.id + ')');
      return;
    }
    const stored = storedById.get(derivedEventId);
    if (!stored) {
      errors.push(p + ' tidak memiliki event penyimpanan MEMORY_STORED di eventLog (MEMORY_EVENT_NOT_FOUND: ' + derivedEventId + ')');
      return;
    }
    const ev = stored.event;
    if (!sameJsonValue(ev.payload, entry)) {
      errors.push(p + ' tidak sama persis dengan payload event penyimpanannya (MEMORY_EVENT_PAYLOAD_MISMATCH @ ' + derivedEventId + ')');
    }
    if (!Array.isArray(ev.targetIds) || ev.targetIds.length !== 1 || ev.targetIds[0] !== entry.ownerId) {
      errors.push(p + '.ownerId tidak cocok dengan targetIds event penyimpanan (MEMORY_EVENT_TARGET_MISMATCH @ ' + derivedEventId + ')');
    }
    if (!sameJsonValue(ev.timestamp, entry.timestamp)) {
      errors.push(p + '.timestamp tidak sama persis dengan timestamp event penyimpanan (MEMORY_EVENT_TIMESTAMP_MISMATCH @ ' + derivedEventId + ')');
    }
    if (typeof entry.eventId === 'string' && indexByEventId.has(entry.eventId)) {
      if (indexByEventId.get(entry.eventId) >= stored.index) {
        errors.push(p + '.eventId sumber harus tercatat sebelum event penyimpanan (MEMORY_SOURCE_EVENT_ORDER_INVALID @ ' + derivedEventId + ')');
      }
    }
  });
  storedById.forEach(({ event, index }) => {
    const expectedId = createMemoryId(event.id);
    if (!recordIds.has(expectedId)) {
      errors.push('state.eventLog[' + index + '] MEMORY_STORED (' + event.id
        + ') tidak memiliki MemoryRecord yang sesuai di state.memories (MEMORY_RECORD_MISSING: ' + expectedId + ')');
    }
  });
}

/**
 * Validasi invariant WorldState secara utuh (§2.2).
 * Field tambahan di luar daftar wajib diizinkan (kompatibilitas ke depan),
 * tetapi seluruh nilai tetap harus finite, JSON-safe, dan tidak melingkar.
 * @param {Object} state
 * @param {import('./world-clock.js').WorldClock|null} [clock]
 * @param {Object} [options] { characterRules? } ruleset eksplisit untuk validasi karakter
 * @returns {string[]}
 */
export function validateWorldState(state, clock = null, options = {}) {
  const errors = [];
  if (!isPlainObject(state)) return ['state harus berupa objek'];

  const required = ['worldId', 'rulesetVersion', 'currentTime', 'calendar', 'locations', 'characters', 'resources', 'factions', 'activeEvents', 'eventLog', 'revision', 'nextEventSeq', 'seed'];
  for (const field of required) {
    if (state[field] === undefined) errors.push('state.' + field + ' wajib tersedia');
  }

  if (state.worldId !== undefined && (typeof state.worldId !== 'string' || state.worldId.length === 0)) {
    errors.push('state.worldId harus berupa string tidak kosong');
  }
  if (state.rulesetVersion !== undefined && (!Number.isInteger(state.rulesetVersion) || state.rulesetVersion <= 0)) {
    errors.push('state.rulesetVersion harus integer positif');
  }
  if (state.revision !== undefined && (!Number.isInteger(state.revision) || state.revision < 0)) {
    errors.push('state.revision harus integer >= 0');
  }
  if (state.nextEventSeq !== undefined && (!Number.isInteger(state.nextEventSeq) || state.nextEventSeq < 1)) {
    errors.push('state.nextEventSeq harus integer >= 1');
  }
  if (state.seed !== undefined && !(typeof state.seed === 'string' && state.seed.length > 0) && !(typeof state.seed === 'number' && Number.isFinite(state.seed))) {
    errors.push('state.seed harus string tidak kosong atau angka finite');
  }

  const effectiveClock = clock || (state.calendar !== undefined ? clockFromCalendar(state.calendar, errors) : null);

  if (state.currentTime !== undefined) {
    if (!isPlainObject(state.currentTime)) {
      errors.push('state.currentTime harus berupa objek WorldTime');
    } else if (effectiveClock) {
      if (!effectiveClock.isValidTime(state.currentTime)) {
        errors.push('state.currentTime tidak valid menurut kalender ruleset');
      } else if (!Number.isInteger(state.currentTime.tick) || state.currentTime.tick < 0) {
        errors.push('state.currentTime.tick harus integer >= 0');
      } else if (effectiveClock.tickOf(state.currentTime) !== state.currentTime.tick) {
        errors.push('state.currentTime.tick tidak konsisten dengan field waktu');
      }
    } else if (!Number.isInteger(state.currentTime.tick) || state.currentTime.tick < 0) {
      errors.push('state.currentTime.tick harus integer >= 0');
    }
  }

  for (const field of ['locations', 'characters', 'resources', 'factions', 'activeEvents', 'eventLog']) {
    if (state[field] !== undefined && !Array.isArray(state[field])) {
      errors.push('state.' + field + ' harus berupa array');
    }
  }
  if (Array.isArray(state.locations)) checkIdList(state.locations, 'locations', errors);
  if (Array.isArray(state.characters)) checkCharacters(state.characters, errors, state, options.characterRules);
  if (state.lifeStates !== undefined) checkLifeStates(state.lifeStates, state, errors);
  if (state.personalities !== undefined) checkPersonalities(state.personalities, state, errors);
  if (state.emotions !== undefined) checkEmotions(state.emotions, state, errors);
  // M2.3.0: memories/workingMemories opsional (pola emotions) — absen berarti
  // tidak ada memory tersimpan; TIDAK ada default sintetis yang disuntikkan.
  let memoryCurrentTick = null;
  if (effectiveClock && isPlainObject(state.currentTime) && effectiveClock.isValidTime(state.currentTime)) {
    try { memoryCurrentTick = effectiveClock.tickOf(state.currentTime); } catch { memoryCurrentTick = null; }
  } else if (isPlainObject(state.currentTime) && Number.isInteger(state.currentTime.tick) && state.currentTime.tick >= 0) {
    memoryCurrentTick = state.currentTime.tick;
  }
  if (state.memories !== undefined) checkMemories(state.memories, state, errors, effectiveClock, memoryCurrentTick);
  if (state.workingMemories !== undefined) checkWorkingMemories(state.workingMemories, state, errors, memoryCurrentTick);
  // M2.3.0 review fix: ikatan record<->event penyimpanan (dua arah) — selalu
  // diperiksa bila ada MEMORY_STORED di log atau record tersimpan, bahkan
  // bila key memories dihapus dari snapshot yang dimanipulasi.
  checkMemoryEventLinks(state, errors);
  for (const field of ['resources', 'factions', 'activeEvents']) {
    if (Array.isArray(state[field])) {
      state[field].forEach((entry, i) => {
        if (!isPlainObject(entry)) errors.push('state.' + field + '[' + i + '] harus berupa objek');
      });
    }
  }
  if (Array.isArray(state.eventLog)) {
    checkIdList(state.eventLog, 'eventLog', errors);
    state.eventLog.forEach((entry, i) => {
      if (!isPlainObject(entry)) return;
      if (typeof entry.type !== 'string' || entry.type.length === 0) {
        errors.push('state.eventLog[' + i + '].type wajib berupa string tidak kosong');
      }
      if (typeof state.worldId === 'string' && entry.worldId !== state.worldId) {
        errors.push('state.eventLog[' + i + '].worldId tidak cocok dengan state.worldId');
      }
      if (effectiveClock && !effectiveClock.isValidTime(entry.timestamp)) {
        errors.push('state.eventLog[' + i + '].timestamp tidak valid menurut kalender ruleset');
      }
    });
  }

  walkValue(state, 'state', new Set(), errors);
  return errors;
}

function validateRngState(rngState, errors) {
  if (!isPlainObject(rngState)) {
    errors.push('snapshot.rngState harus berupa objek');
    return;
  }
  const seedOk = (typeof rngState.seed === 'string' && rngState.seed.length > 0) || (typeof rngState.seed === 'number' && Number.isFinite(rngState.seed));
  if (!seedOk) errors.push('snapshot.rngState.seed harus string tidak kosong atau angka finite');
  if (!Number.isInteger(rngState.state) || rngState.state < 0 || rngState.state > 4294967295) {
    errors.push('snapshot.rngState.state harus integer uint32 (0..4294967295)');
  }
  if (!Number.isInteger(rngState.calls) || rngState.calls < 0) {
    errors.push('snapshot.rngState.calls harus integer >= 0');
  }
}

/**
 * Validasi snapshot secara utuh sebelum restore (§3.4): VALIDATE → PREPARE → COMMIT.
 * Kompatibel dengan snapshot M0.1.0 yang belum memiliki schemaVersion/engineVersion
 * (field `version` lama tetap diterima; stateHash lama tetap diverifikasi).
 * Kebijakan engineVersion (Addendum M1.0 §4, diperluas M2.1, format numerik
 * ditegakkan review fix M2.2.1): format wajib `m<major>.<minor>.<patch>`
 * numerik; lini `m0.*`, `m1.*`, dan `m2.*` yang didukung diterima; lini masa
 * depan tak dikenal (mis. `m9.*`) ditolak sebagai tidak kompatibel, dan
 * format malformed (mis. `m2.invalid`) ditolak sebagai format tidak valid.
 * engineVersion ≠ metadata.schemaVersion karakter — keduanya versi terpisah.
 * @param {Object} snapshot
 * @param {Object} [options] { characterRules? } diteruskan ke validasi state
 * @returns {string[]}
 */
export function validateSnapshot(snapshot, options = {}) {
  const errors = [];
  if (!isPlainObject(snapshot)) return ['snapshot harus berupa objek'];

  if (snapshot.kind !== SNAPSHOT_KIND) {
    errors.push('snapshot.kind tidak dikenal: ' + String(snapshot.kind));
  }

  const schema = snapshot.schemaVersion ?? snapshot.version;
  if (schema === undefined) {
    errors.push('snapshot schema version wajib tersedia (field version atau schemaVersion)');
  } else if (schema !== SNAPSHOT_VERSION) {
    errors.push('snapshot schema version tidak didukung: ' + String(schema) + ' (version)');
  }
  if (snapshot.schemaVersion !== undefined && snapshot.version !== undefined && snapshot.schemaVersion !== snapshot.version) {
    errors.push('snapshot.version dan snapshot.schemaVersion tidak konsisten');
  }

  if (snapshot.engineVersion !== undefined) {
    // Review fix M2.2.1: format wajib numerik m<major>.<minor>.<patch>
    // (semua format historis proyek berbentuk ini). Format malformed
    // (mis. m2.invalid, m2.2, angka) ditolak eksplisit di sini — tidak
    // pernah diam-diam diperlakukan sebagai versi lama oleh jalur migrasi.
    if (typeof snapshot.engineVersion !== 'string' || !/^m\d+\.\d+\.\d+$/.test(snapshot.engineVersion)) {
      errors.push('snapshot.engineVersion format tidak valid: ' + String(snapshot.engineVersion) + ' (format wajib: m<major>.<minor>.<patch> numerik)');
    } else if (!/^m[012]\./.test(snapshot.engineVersion)) {
      errors.push('snapshot.engineVersion tidak kompatibel: ' + String(snapshot.engineVersion) + ' (kebijakan: hanya lini m0.*, m1.*, dan m2.* yang didukung)');
    }
  }

  if (typeof snapshot.worldId !== 'string' || snapshot.worldId.length === 0) {
    errors.push('snapshot.worldId wajib berupa string tidak kosong');
  }
  if (snapshot.savedAtTick !== undefined && (!Number.isInteger(snapshot.savedAtTick) || snapshot.savedAtTick < 0)) {
    errors.push('snapshot.savedAtTick harus integer >= 0');
  }

  if (!isPlainObject(snapshot.state)) {
    errors.push('snapshot.state harus berupa objek WorldState');
    return errors;
  }
  const state = snapshot.state;

  if (typeof snapshot.worldId === 'string' && typeof state.worldId === 'string' && snapshot.worldId !== state.worldId) {
    errors.push('snapshot.worldId tidak cocok dengan state.worldId (' + snapshot.worldId + ' !== ' + state.worldId + ')');
  }
  if (snapshot.rulesetVersion !== undefined && state.rulesetVersion !== undefined && snapshot.rulesetVersion !== state.rulesetVersion) {
    errors.push('snapshot.rulesetVersion tidak cocok dengan state.rulesetVersion');
  }
  if (snapshot.savedAtTick !== undefined && state.currentTime && Number.isInteger(state.currentTime.tick) && snapshot.savedAtTick !== state.currentTime.tick) {
    errors.push('snapshot.savedAtTick tidak konsisten dengan state.currentTime.tick');
  }

  for (const e of validateWorldState(state, null, options)) errors.push('state: ' + e);

  if (snapshot.rngState !== undefined) validateRngState(snapshot.rngState, errors);

  if (typeof snapshot.stateHash !== 'string' || snapshot.stateHash.length === 0) {
    errors.push('snapshot.stateHash (checksum) wajib tersedia');
  } else {
    try {
      if (computeHash(state) !== snapshot.stateHash) {
        errors.push('checksum snapshot tidak cocok (data korup atau berubah)');
      }
    } catch (err) {
      errors.push('checksum snapshot tidak dapat dihitung: ' + String((err && err.message) ?? err));
    }
  }

  return errors;
}
