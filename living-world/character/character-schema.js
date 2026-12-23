// Character Schema M1.0 — kontrak data karakter (Blueprint §3.2/§5/§6 diadaptasi).
//
// Character = { identity, biological, psychology, capabilities, social, lifecycle, metadata }
// Pemisahan ini adalah KONTRAK DATA, bukan sistem simulasi: tidak ada needs, emosi dinamis,
// autonomy, jadwal, atau pembelajaran di M1.0. Kepemilikan domain mengikuti
// shared/contracts/system-contract.js (character-engine / psychology-engine / society-engine).
//
// Catatan konflik historis: shared/types/character.js (typedef era-M0, cerminan literal
// Blueprint) berisi PersonalityState 0..1 tetap, Need, ageYears, lifeStatus alive/dead.
// Skema M1.0 ini SENGAJA tidak memakai bentuk itu: trait mengikuti ruleset dunia,
// umur memakai ageTicks, dan status memakai enum lifecycle M1.0. Typedef lama
// dipertahankan sebagai arsip referensi Blueprint, bukan kontrak aktif.

/** Versi schema karakter saat ini. */
export const CHARACTER_SCHEMA_VERSION = 1;

/** Versi schema yang diterima validator/migrasi M1.0. */
export const SUPPORTED_CHARACTER_SCHEMA_VERSIONS = Object.freeze([1]);

/** Status lifecycle bawaan M1.0 (dapat dipersempit ruleset lewat lifecycleStatuses). */
export const CHARACTER_LIFECYCLE_STATUSES = Object.freeze(['active', 'inactive', 'deceased', 'archived']);

/** Kunci ruleset yang dikenali WorldRules M1.0. */
export const WORLD_RULE_KEYS = Object.freeze([
  'speciesIds',
  'sexes',
  'biologicalRanges',
  'personalityTraitIds',
  'personalityTraitScale',
  'capabilityIds',
  'capabilityCategories',
  'capabilityScale',
  'lifecycleStatuses',
]);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function summarizeActual(v) {
  if (v === undefined) return 'undefined';
  if (v === null) return null;
  const t = typeof v;
  if (t === 'string') return v.length > 80 ? v.slice(0, 80) + '…' : v;
  if (t === 'number') return Number.isNaN(v) ? 'NaN' : v;
  if (t === 'boolean') return v;
  if (Array.isArray(v)) return 'array';
  return t;
}

/** Buat satu error validasi terstruktur (pola M0.1.2: code + path + expected + actual). */
export function characterError(code, path, expected, actual) {
  return { code, path, expected, actual: summarizeActual(actual) };
}

/**
 * Normalisasi WorldRules menjadi bentuk kanonik dengan kebijakan eksplisit:
 * - Definisi yang ABSEN berarti "tidak dibatasi ruleset" untuk aspek itu
 *   (null), bukan aturan biologis/psikologis universal yang dikarang engine.
 *   Batasan sanity minimum tetap berlaku di validator (finite, ageTicks >= 0,
 *   heightMeters/massKg > 0, dsb).
 *   Khusus capabilities (M1.0.1 §3, keputusan eksplisit): nilai kemampuan
 *   adalah BESARAN yang tidak negatif — invariant schema universal, sama
 *   seperti height/mass > 0. Ruleset bebas menentukan skala (min/max) di atas
 *   invariant itu; capabilityScale dengan min negatif sendiri tidak valid.
 * - lifecycleStatuses yang absen memakai default M1.0 di atas.
 * Mengembalikan { rules, errors } — errors kosong berarti ruleset valid.
 * Fungsi ini TIDAK memutasi input.
 */
export function normalizeWorldRules(worldRules) {
  const errors = [];
  const rules = {
    speciesIds: null,
    sexes: null,
    biologicalRanges: { ageTicks: null, heightMeters: null, massKg: null, health: null },
    personalityTraitIds: null,
    personalityTraitScale: null,
    capabilityIds: null,
    capabilityCategories: null,
    capabilityScale: null,
    lifecycleStatuses: [...CHARACTER_LIFECYCLE_STATUSES],
  };
  if (worldRules === null || worldRules === undefined) return { rules, errors };
  if (!isPlainObject(worldRules)) {
    return { rules, errors: [characterError('CHARACTER_INVALID', 'worldRules', 'object', worldRules)] };
  }
  for (const key of Object.keys(worldRules)) {
    if (!WORLD_RULE_KEYS.includes(key)) {
      errors.push(characterError('CHARACTER_INVALID', 'worldRules.' + key, 'kunci ruleset dikenal: ' + WORLD_RULE_KEYS.join(', '), key));
    }
  }
  const err = (path, expected, actual) => errors.push(characterError('CHARACTER_INVALID', path, expected, actual));
  const stringList = (key) => {
    const v = worldRules[key];
    if (v === undefined) return null;
    if (!Array.isArray(v) || !v.every(x => typeof x === 'string' && x.trim().length > 0)) {
      err('worldRules.' + key, 'array berisi string tidak kosong');
      return null;
    }
    return [...new Set(v)];
  };
  const range = (path, v, { integer = false } = {}) => {
    if (v === undefined || v === null) return null;
    if (!isPlainObject(v) || !Number.isFinite(v.min) || !Number.isFinite(v.max)
      || (integer && (!Number.isInteger(v.min) || !Number.isInteger(v.max))) || v.min > v.max) {
      err(path, 'rentang {min, max} finite dengan min <= max' + (integer ? ' (integer)' : ''));
      return null;
    }
    const extra = Object.keys(v).filter(k => k !== 'min' && k !== 'max');
    if (extra.length > 0) err(path, 'rentang hanya berisi min dan max');
    return { min: v.min, max: v.max };
  };

  rules.speciesIds = stringList('speciesIds');
  rules.sexes = stringList('sexes');
  rules.personalityTraitIds = stringList('personalityTraitIds');
  rules.capabilityIds = stringList('capabilityIds');
  rules.capabilityCategories = stringList('capabilityCategories');
  const statuses = stringList('lifecycleStatuses');
  if (statuses !== null) {
    if (statuses.length === 0) err('worldRules.lifecycleStatuses', 'array string tidak kosong');
    else rules.lifecycleStatuses = statuses;
  }
  if (worldRules.biologicalRanges !== undefined) {
    const br = worldRules.biologicalRanges;
    if (!isPlainObject(br)) {
      err('worldRules.biologicalRanges', 'object');
    } else {
      for (const k of Object.keys(br)) {
        if (!['ageTicks', 'heightMeters', 'massKg', 'health'].includes(k)) {
          err('worldRules.biologicalRanges.' + k, 'kunci dikenal: ageTicks, heightMeters, massKg, health');
        }
      }
      rules.biologicalRanges.ageTicks = range('worldRules.biologicalRanges.ageTicks', br.ageTicks, { integer: true });
      rules.biologicalRanges.heightMeters = range('worldRules.biologicalRanges.heightMeters', br.heightMeters);
      rules.biologicalRanges.massKg = range('worldRules.biologicalRanges.massKg', br.massKg);
      rules.biologicalRanges.health = range('worldRules.biologicalRanges.health', br.health);
    }
  }
  rules.personalityTraitScale = range('worldRules.personalityTraitScale', worldRules.personalityTraitScale);
  rules.capabilityScale = range('worldRules.capabilityScale', worldRules.capabilityScale);
  if (rules.capabilityScale && rules.capabilityScale.min < 0) {
    err('worldRules.capabilityScale.min', '>= 0 (invariant schema M1.0.1: nilai kemampuan tidak negatif)');
    rules.capabilityScale = null;
  }
  return { rules, errors };
}

/**
 * Kontrak data karakter M1.0 (typedef aktif; lihat character-validator.js untuk penegakan).
 * @typedef {Object} CharacterIdentityM10
 * @property {string} id
 * @property {string} worldId
 * @property {string} name
 * @property {number} birthTick
 * @property {Object} origin
 * @property {number} identityVersion
 */
/**
 * @typedef {Object} CharacterStateM10
 * @property {CharacterIdentityM10} identity
 * @property {Object} biological   {speciesId, sex, ageTicks, heightMeters?, massKg?, health?{current,maximum}, physicalTraits?[{id,value?}]}
 * @property {Object} psychology   {personality{traits[{traitId,intensity}]}, temperament?, psychologicalProfileVersion}
 * @property {Array}  capabilities [{capabilityId, category, value}]
 * @property {Object} social       {factionIds?, relationships?[{characterId,kind?}], roles?, reputations?[{id,value}]}
 * @property {Object} lifecycle    {status, createdTick, lastUpdatedTick}
 * @property {Object} metadata     {schemaVersion, createdBy, source, tags}
 */
