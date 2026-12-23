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
import { validateCharacter } from '../character/character-validator.js';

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
 * Kebijakan engineVersion (Addendum M1.0 §4): lini `m0.*` dan `m1.*` yang
 * didukung diterima; lini masa depan tak dikenal (mis. `m9.*`) ditolak.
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
    if (typeof snapshot.engineVersion !== 'string' || !/^m[01]\./.test(snapshot.engineVersion)) {
      errors.push('snapshot.engineVersion tidak kompatibel: ' + String(snapshot.engineVersion) + ' (kebijakan: hanya lini m0.* dan m1.* yang didukung)');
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
