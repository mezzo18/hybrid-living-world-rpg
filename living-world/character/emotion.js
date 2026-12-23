// Emotion Foundation (M2.2.1) — SATU sumber definisi schema, validasi,
// pembuatan baseline deterministik, dan migrasi emosi.
//
// Lokasi data: field opsional top-level WorldState.emotions =
//   [{ characterId, valence, arousal, lastUpdatedTick, lastStimulusType }]
// Mengikuti pola personalities M2.1 / lifeStates M1.1: absen pada snapshot
// lama (diterima), tervalidasi ketat bila hadir, dan tidak mengubah bentuk
// initial state (Golden M0 tetap). Character Schema v1 (termasuk legacy
// psychology.*) TIDAK diubah oleh modul ini; emosi TIDAK pernah ditulis ke
// legacy character.psychology.
//
// Valence/arousal adalah konvensi simulasi internal (integer 0..100):
// valence 0 sangat negatif, 50 netral, 100 sangat positif; arousal 0
// aktivasi sangat rendah, 20 baseline awal, 100 sangat tinggi. Angka ini
// BUKAN klaim emosi manusia memiliki skala universal tersebut.
//
// M2.2.1 hanya fondasi data: modul ini TIDAK menyediakan stimulus, decay,
// interpretasi AI, maupun pengaruh apa pun terhadap scheduler/action
// selection. KEPEMILIKAN EMOTION: WorldState.emotions (modul ini) adalah
// satu-satunya sumber kebenaran data emosi aktif; tidak ada lokasi kedua.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { characterError } from './character-schema.js';

/** Nilai baseline valence (netral). */
export const EMOTION_DEFAULT_VALENCE = 50;
/** Nilai baseline arousal awal. */
export const EMOTION_DEFAULT_AROUSAL = 20;
/** Tick baseline bila pemanggil tidak memberikan tick inisialisasi eksplisit. */
export const EMOTION_DEFAULT_TICK = 0;

/** Field tertutup entri emosi — properti lain ditolak validator. */
export const EMOTION_ENTRY_FIELDS = Object.freeze([
  'characterId',
  'valence',
  'arousal',
  'lastUpdatedTick',
  'lastStimulusType',
]);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function assertCharacterId(characterId, fnName) {
  if (typeof characterId !== 'string' || characterId.trim().length === 0) {
    throw new TypeError(fnName + ': characterId wajib string tidak kosong');
  }
}

/**
 * Buat entri emosi baseline untuk satu karakter.
 * Deterministik, tidak memakai RNG. `options.tick` (alias
 * `options.lastUpdatedTick`) boleh diberikan eksplisit sebagai tick
 * inisialisasi; keduanya tidak boleh berbeda bila sama-sama diberikan.
 * `options.lastStimulusType` default null; harus string atau null.
 */
export function createDefaultEmotion(characterId, options = {}) {
  const fn = 'createDefaultEmotion';
  assertCharacterId(characterId, fn);
  if (!isPlainObject(options)) throw new TypeError(fn + ': options harus berupa objek bila diberikan');
  const hasTick = Object.prototype.hasOwnProperty.call(options, 'tick');
  const hasLast = Object.prototype.hasOwnProperty.call(options, 'lastUpdatedTick');
  if (hasTick && hasLast && options.tick !== options.lastUpdatedTick) {
    throw new RangeError(fn + ': options.tick dan options.lastUpdatedTick berbeda; berikan satu nilai tick yang sama');
  }
  const tick = hasTick ? options.tick : (hasLast ? options.lastUpdatedTick : EMOTION_DEFAULT_TICK);
  if (!Number.isInteger(tick) || tick < 0) {
    throw new RangeError(fn + ': tick inisialisasi harus integer >= 0');
  }
  const stimulus = Object.prototype.hasOwnProperty.call(options, 'lastStimulusType')
    ? options.lastStimulusType
    : null;
  if (stimulus !== null && typeof stimulus !== 'string') {
    throw new TypeError(fn + ': lastStimulusType harus string atau null');
  }
  return {
    characterId,
    valence: EMOTION_DEFAULT_VALENCE,
    arousal: EMOTION_DEFAULT_AROUSAL,
    lastUpdatedTick: tick,
    lastStimulusType: stimulus,
  };
}

/**
 * Validasi satu entri emosi. Tidak memutasi input, tidak mengoersi:
 * menolak decimal, NaN, Infinity, string angka, tipe salah, nilai di luar
 * rentang, field wajib hilang, dan properti tidak dikenal (kontrak tertutup
 * yang sama seperti validatePersonalityEntry).
 * `lastStimulusType` wajib hadir dan bernilai string atau null (string
 * kosong ditolak — tipe stimulus yang valid harus bernama).
 * @returns {{valid: boolean, errors: Array<{code,path,expected,actual}>}}
 */
export function validateEmotionEntry(entry, path = 'emotion') {
  const errors = [];
  const err = (code, p, expected, actual) => errors.push(characterError(code, p, expected, actual));
  if (!isPlainObject(entry)) {
    err('CHARACTER_FIELD_TYPE_INVALID', path, 'object entri emosi {characterId, valence, arousal, lastUpdatedTick, lastStimulusType}', entry);
    return { valid: false, errors };
  }
  for (const key of Object.keys(entry)) {
    if (!EMOTION_ENTRY_FIELDS.includes(key)) {
      err('CHARACTER_UNKNOWN_FIELD', path + '.' + key, 'field diizinkan: ' + EMOTION_ENTRY_FIELDS.join(', '), key);
    }
  }
  if (!Object.prototype.hasOwnProperty.call(entry, 'characterId')) {
    err('CHARACTER_FIELD_MISSING', path + '.characterId', 'field wajib tersedia', undefined);
  } else if (typeof entry.characterId !== 'string' || entry.characterId.trim().length === 0) {
    err('CHARACTER_FIELD_TYPE_INVALID', path + '.characterId', 'string tidak kosong', entry.characterId);
  }
  const checkScore = (field) => {
    const p = path + '.' + field;
    if (!Object.prototype.hasOwnProperty.call(entry, field)) {
      err('CHARACTER_FIELD_MISSING', p, 'field wajib tersedia', undefined);
      return;
    }
    const v = entry[field];
    if (typeof v !== 'number' || !Number.isInteger(v)) {
      err('CHARACTER_FIELD_TYPE_INVALID', p, 'integer', v);
      return;
    }
    if (v < 0 || v > 100) err('CHARACTER_VALUE_OUT_OF_RANGE', p, 'integer 0..100', v);
  };
  checkScore('valence');
  checkScore('arousal');
  if (!Object.prototype.hasOwnProperty.call(entry, 'lastUpdatedTick')) {
    err('CHARACTER_FIELD_MISSING', path + '.lastUpdatedTick', 'field wajib tersedia', undefined);
  } else {
    const v = entry.lastUpdatedTick;
    if (typeof v !== 'number' || !Number.isInteger(v)) {
      err('CHARACTER_FIELD_TYPE_INVALID', path + '.lastUpdatedTick', 'integer', v);
    } else if (v < 0) {
      err('CHARACTER_VALUE_OUT_OF_RANGE', path + '.lastUpdatedTick', 'integer >= 0', v);
    }
  }
  if (!Object.prototype.hasOwnProperty.call(entry, 'lastStimulusType')) {
    err('CHARACTER_FIELD_MISSING', path + '.lastStimulusType', 'field wajib tersedia', undefined);
  } else {
    const v = entry.lastStimulusType;
    if (v !== null && (typeof v !== 'string' || v.trim().length === 0)) {
      err('CHARACTER_FIELD_TYPE_INVALID', path + '.lastStimulusType', 'string atau null', v);
    }
  }
  return { valid: errors.length === 0, errors };
}

/** Ekstrak ID karakter dari CharacterState (identity.id) atau string ID polos. */
function characterIdOfCharacter(character, index) {
  if (typeof character === 'string' && character.trim().length > 0) return character;
  const id = character && character.identity ? character.identity.id : undefined;
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new TypeError('characters[' + index + '] wajib CharacterState dengan identity.id string tidak kosong (atau string ID)');
  }
  return id;
}

/**
 * Validasi COLLECTION emosi terhadap daftar karakter (kontrak lengkap):
 * - emotions wajib array; setiap entri valid penuh (validateEmotionEntry);
 * - tidak ada characterId duplikat;
 * - tidak ada entri yatim (characterId tanpa karakter terkait);
 * - setiap karakter memiliki tepat satu entri (karakter hilang = error).
 * Parameter `characters` boleh berupa array CharacterState maupun array
 * string ID. Urutan entri tidak harus sama dengan urutan karakter;
 * mapping dinilai per characterId.
 * @returns {{valid: boolean, errors: Array}}
 */
export function validateEmotionCollection(emotions, characters, path = 'emotions') {
  const errors = [];
  const err = (code, p, expected, actual) => errors.push(characterError(code, p, expected, actual));
  if (!Array.isArray(characters)) {
    err('CHARACTER_FIELD_TYPE_INVALID', 'characters', 'array karakter', characters);
    return { valid: false, errors };
  }
  const charIds = [];
  const charSet = new Set();
  characters.forEach((character, i) => {
    let id;
    try { id = characterIdOfCharacter(character, i); }
    catch (e) { err('CHARACTER_FIELD_TYPE_INVALID', 'characters[' + i + ']', String(e.message), character); return; }
    if (charSet.has(id)) {
      err('CHARACTER_ID_INVALID', 'characters[' + i + '].identity.id', 'id karakter unik', id);
      return;
    }
    charSet.add(id);
    charIds.push(id);
  });
  if (!Array.isArray(emotions)) {
    err('CHARACTER_FIELD_TYPE_INVALID', path, 'array entri emosi', emotions);
    return { valid: false, errors };
  }
  const seen = new Set();
  emotions.forEach((entry, i) => {
    const p = path + '[' + i + ']';
    const res = validateEmotionEntry(entry, p);
    errors.push(...res.errors);
    if (!isPlainObject(entry) || typeof entry.characterId !== 'string') return;
    const cid = entry.characterId;
    if (seen.has(cid)) {
      err('CHARACTER_ID_INVALID', p + '.characterId', 'characterId unik dalam collection emosi', cid);
      return;
    }
    seen.add(cid);
    if (!charSet.has(cid)) {
      err('CHARACTER_ID_INVALID', p + '.characterId', 'merujuk karakter yang terdaftar', cid);
    }
  });
  for (const id of charIds) {
    if (!seen.has(id)) {
      err('CHARACTER_FIELD_MISSING', path + ' (characterId ' + id + ')', 'setiap karakter wajib memiliki tepat satu entri emosi', id);
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Buat baseline emosi untuk SELURUH karakter. Deterministik, tidak memakai
 * RNG. Urutan hasil mengikuti urutan `characters`. `options` diteruskan ke
 * createDefaultEmotion (mis. {tick} inisialisasi eksplisit).
 */
export function createDefaultEmotions(characters, options = {}) {
  if (!Array.isArray(characters)) {
    throw new TypeError('createDefaultEmotions: characters wajib array');
  }
  return characters.map((character, i) => createDefaultEmotion(characterIdOfCharacter(character, i), options));
}

/**
 * Migrasi snapshot pra-M2.2: setiap karakter yang belum punya entri emosi
 * memperoleh baseline {valence:50, arousal:20, lastUpdatedTick:0,
 * lastStimulusType:null}. Entri yang sudah ada dipertahankan apa adanya
 * (validasinya urusan state validator saat restore — snapshot ber-emotion
 * invalid ditolak sebelum migrasi apa pun). Deterministik dan idempotent;
 * personalities, lifeStates, dan characters tidak disentuh. Mengembalikan
 * CLONE state; input tidak dimutasi. State tanpa karakter dikembalikan apa
 * adanya (tanpa kunci emotions baru) agar hash snapshot lama tetap identik.
 */
export function applyEmotionMigration(state) {
  const migrated = canonicalClone(state);
  const characters = Array.isArray(migrated.characters) ? migrated.characters : [];
  if (characters.length === 0) return migrated;
  if (!Array.isArray(migrated.emotions)) migrated.emotions = [];
  const known = new Set(migrated.emotions
    .map(x => x && x.characterId).filter(x => typeof x === 'string'));
  for (const character of characters) {
    const id = character && character.identity && character.identity.id;
    if (typeof id === 'string' && id.length > 0 && !known.has(id)) {
      migrated.emotions.push(createDefaultEmotion(id));
      known.add(id);
    }
  }
  return migrated;
}

/**
 * Uraikan engineVersion numerik format `m<major>.<minor>.<patch>`
 * (semua format historis proyek berbentuk ini: m0.1.0, m1.0.0, m1.1.0,
 * m2.1.0, m2.1.1, m2.2.0). Mengembalikan {major, minor, patch} sebagai
 * ANGKA, atau null bila format tidak valid (bukan string, komponen
 * non-numerik, jumlah komponen selain tiga, dsb.). Perbandingan versi
 * wajib numerik — pemeriksaan berbasis karakter/prefix salah
 * mengklasifikasi misalnya m2.10.0 (review fix M2.2.1).
 */
export function parseEngineVersion(engineVersion) {
  if (typeof engineVersion !== 'string') return null;
  const m = /^m(\d+)\.(\d+)\.(\d+)$/.exec(engineVersion);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}

/** Batas migrasi emosi: versi pertama yang sudah membawa kebijakan emosi M2.2. */
export const EMOTION_MIGRATION_BOUNDARY = Object.freeze({ major: 2, minor: 2, patch: 0 });

function compareEngineVersion(a, b) {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  return 0;
}

/**
 * Snapshot disebut "pra-emotion" bila engineVersion-nya absen (legacy M0,
 * mengikuti kebijakan legacy yang berlaku) atau secara numerik LEBIH
 * KECIL dari m2.2.0 (m0.*, m1.*, m2.0.*, m2.1.* — termasuk m2.1.1).
 * Versi m2.2.0 atau lebih baru dalam lini yang didukung (m2.2.0, m2.9.0,
 * m2.10.0, m2.20.0, …) BUKAN pra-emotion. Format malformed menghasilkan
 * false di sini (tidak dimigrasi); penolakannya adalah tugas
 * validateSnapshot, yang berjalan sebelum jalur migrasi mana pun.
 */
export function isPreEmotionSnapshot(engineVersion) {
  if (engineVersion === undefined || engineVersion === null) return true;
  const parsed = parseEngineVersion(engineVersion);
  if (!parsed) return false;
  return compareEngineVersion(parsed, EMOTION_MIGRATION_BOUNDARY) < 0;
}
