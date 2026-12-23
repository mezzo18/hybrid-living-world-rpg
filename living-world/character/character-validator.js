// Character Validator M1.0 — independen, tidak memutasi input.
// validateCharacter(character, worldRules, options?) -> { valid, errors: [{code, path, expected, actual}] }
//
// Kode error: CHARACTER_INVALID, CHARACTER_ID_INVALID, CHARACTER_WORLD_MISMATCH,
// CHARACTER_FIELD_MISSING, CHARACTER_FIELD_TYPE_INVALID, CHARACTER_VALUE_OUT_OF_RANGE,
// CHARACTER_SCHEMA_VERSION_UNSUPPORTED, CHARACTER_REFERENCE_INVALID, CHARACTER_UNKNOWN_FIELD,
// CHARACTER_DUPLICATE_VALUE.
//
// Kebijakan field:
// - Wajib tidak ada -> CHARACTER_FIELD_MISSING.
// - Opsional tidak ada -> sah (tidak ada default yang dikarang validator).
// - Ada tapi salah tipe / di luar rentang -> error spesifik; tidak pernah dikoersi.
// - Field tak dikenal di level mana pun (kecuali isi `origin`) -> CHARACTER_UNKNOWN_FIELD.
// - `origin` adalah objek bebas asal-usul, tetapi nilainya wajib JSON polos
//   menurut canonical serializer M0.1.2.
// Gerbang pertama adalah stableStringify: input dengan getter/class/Date/dll
// ditolak tanpa pernah memanggil getter dan tanpa membaca field satu pun.
import { stableStringify, canonicalClone } from '../shared/utilities/stable-stringify.js';
import {
  CHARACTER_SCHEMA_VERSION,
  SUPPORTED_CHARACTER_SCHEMA_VERSIONS,
  characterError,
  normalizeWorldRules,
} from './character-schema.js';

/** Error terstruktur yang dilempar factory/repository/register saat validasi gagal. */
export class CharacterValidationError extends Error {
  constructor(errors) {
    super('Karakter tidak valid: ' + errors.map(e => e.code + ' @ ' + e.path + ' (' + (e.expected ?? '') + ')').join('; '));
    this.name = 'CharacterValidationError';
    this.code = 'CHARACTER_INVALID';
    this.errors = errors;
  }
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function has(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

const TOP_KEYS = ['identity', 'biological', 'psychology', 'capabilities', 'social', 'lifecycle', 'metadata'];
const IDENTITY_KEYS = ['id', 'worldId', 'name', 'birthTick', 'origin', 'identityVersion'];
const BIOLOGICAL_KEYS = ['speciesId', 'sex', 'ageTicks', 'heightMeters', 'massKg', 'health', 'physicalTraits'];
const HEALTH_KEYS = ['current', 'maximum'];
const PHYSICAL_TRAIT_KEYS = ['id', 'value'];
const PSYCHOLOGY_KEYS = ['personality', 'temperament', 'psychologicalProfileVersion'];
const PERSONALITY_KEYS = ['traits'];
const PERSONALITY_TRAIT_KEYS = ['traitId', 'intensity'];
const CAPABILITY_KEYS = ['capabilityId', 'category', 'value'];
const SOCIAL_KEYS = ['factionIds', 'relationships', 'roles', 'reputations'];
const RELATIONSHIP_KEYS = ['characterId', 'kind'];
const REPUTATION_KEYS = ['id', 'value'];
const LIFECYCLE_KEYS = ['status', 'createdTick', 'lastUpdatedTick'];
const METADATA_KEYS = ['schemaVersion', 'createdBy', 'source', 'tags'];

class Checker {
  constructor(rules, options) {
    this.rules = rules;
    this.options = options || {};
    this.errors = [];
  }
  add(code, path, expected, actual) {
    this.errors.push(characterError(code, path, expected, actual));
  }
  closedKeys(obj, allowed, path) {
    for (const k of Object.keys(obj)) {
      if (!allowed.includes(k)) this.add('CHARACTER_UNKNOWN_FIELD', path + '.' + k, 'tidak ada field tak dikenal (diizinkan: ' + allowed.join(', ') + ')', k);
    }
  }
  required(obj, key, path) {
    if (!has(obj, key)) {
      this.add('CHARACTER_FIELD_MISSING', path, 'field wajib tersedia', undefined);
      return false;
    }
    return true;
  }
  stringField(obj, key, path, { required = true, nonEmpty = false } = {}) {
    if (!has(obj, key)) {
      if (required) this.add('CHARACTER_FIELD_MISSING', path, 'field wajib tersedia', undefined);
      return undefined;
    }
    const v = obj[key];
    if (typeof v !== 'string') {
      this.add('CHARACTER_FIELD_TYPE_INVALID', path, 'string', v);
      return undefined;
    }
    if (nonEmpty && v.trim().length === 0) {
      this.add('CHARACTER_FIELD_TYPE_INVALID', path, 'string tidak kosong', v);
      return undefined;
    }
    return v;
  }
  intField(obj, key, path, { required = true, min = null, range = null } = {}) {
    if (!has(obj, key)) {
      if (required) this.add('CHARACTER_FIELD_MISSING', path, 'field wajib tersedia', undefined);
      return undefined;
    }
    const v = obj[key];
    if (!Number.isInteger(v)) {
      this.add('CHARACTER_FIELD_TYPE_INVALID', path, 'integer', v);
      return undefined;
    }
    this.checkRange(v, path, min !== null ? { min, max: null } : range);
    return v;
  }
  numberField(obj, key, path, { required = true, exclusiveMin = null, min = null, range = null } = {}) {
    if (!has(obj, key)) {
      if (required) this.add('CHARACTER_FIELD_MISSING', path, 'field wajib tersedia', undefined);
      return undefined;
    }
    const v = obj[key];
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      this.add('CHARACTER_FIELD_TYPE_INVALID', path, 'finite number', v);
      return undefined;
    }
    if (exclusiveMin !== null && !(v > exclusiveMin)) this.add('CHARACTER_VALUE_OUT_OF_RANGE', path, '> ' + exclusiveMin, v);
    this.checkRange(v, path, min !== null ? { min, max: null } : range);
    return v;
  }
  checkRange(v, path, range) {
    if (!range) return;
    if (range.min !== null && range.min !== undefined && v < range.min) {
      this.add('CHARACTER_VALUE_OUT_OF_RANGE', path, '>= ' + range.min, v);
    }
    if (range.max !== null && range.max !== undefined && v > range.max) {
      this.add('CHARACTER_VALUE_OUT_OF_RANGE', path, '<= ' + range.max, v);
    }
  }
  objectField(obj, key, path, { required = true } = {}) {
    if (!has(obj, key)) {
      if (required) this.add('CHARACTER_FIELD_MISSING', path, 'field wajib tersedia', undefined);
      return undefined;
    }
    const v = obj[key];
    if (!isObject(v)) {
      this.add('CHARACTER_FIELD_TYPE_INVALID', path, 'object', v);
      return undefined;
    }
    return v;
  }
  arrayField(obj, key, path, { required = true } = {}) {
    if (!has(obj, key)) {
      if (required) this.add('CHARACTER_FIELD_MISSING', path, 'field wajib tersedia', undefined);
      return undefined;
    }
    const v = obj[key];
    if (!Array.isArray(v)) {
      this.add('CHARACTER_FIELD_TYPE_INVALID', path, 'array', v);
      return undefined;
    }
    return v;
  }
  stringArrayField(obj, key, path) {
    const arr = this.arrayField(obj, key, path, { required: false });
    if (!arr) return undefined;
    arr.forEach((x, i) => {
      if (typeof x !== 'string' || x.trim().length === 0) this.add('CHARACTER_FIELD_TYPE_INVALID', path + '[' + i + ']', 'string tidak kosong', x);
    });
    return arr;
  }
  checkDuplicateIds(entries, idOf, path) {
    const seen = new Set();
    entries.forEach((entry, i) => {
      const id = idOf(entry);
      if (typeof id !== 'string' || id.trim().length === 0) return;
      if (seen.has(id)) this.add('CHARACTER_DUPLICATE_VALUE', path + '[' + i + '] identifier duplikat', 'identifier unik', id);
      seen.add(id);
    });
  }
  versionField(obj, key, path) {
    const v = this.intField(obj, key, path, { required: true });
    if (v !== undefined && !SUPPORTED_CHARACTER_SCHEMA_VERSIONS.includes(v)) {
      this.add('CHARACTER_SCHEMA_VERSION_UNSUPPORTED', path, 'versi didukung: ' + SUPPORTED_CHARACTER_SCHEMA_VERSIONS.join(', '), v);
    }
    return v;
  }
}

function checkIdentity(c, ch) {
  c.closedKeys(ch.identity, IDENTITY_KEYS, 'identity');
  // id: string tidak kosong, tanpa spasi di tepi; stabil, bukan nama.
  if (c.required(ch.identity, 'id', 'identity.id')) {
    const v = ch.identity.id;
    if (typeof v !== 'string') c.add('CHARACTER_ID_INVALID', 'identity.id', 'string', v);
    else if (v.trim().length === 0 || v !== v.trim()) c.add('CHARACTER_ID_INVALID', 'identity.id', 'string tidak kosong tanpa spasi tepi', v);
  }
  const worldId = c.stringField(ch.identity, 'worldId', 'identity.worldId', { nonEmpty: true });
  if (worldId !== undefined && c.options.expectedWorldId !== undefined && worldId !== c.options.expectedWorldId) {
    c.add('CHARACTER_WORLD_MISMATCH', 'identity.worldId', 'cocok dengan worldId konteks: ' + c.options.expectedWorldId, worldId);
  }
  c.stringField(ch.identity, 'name', 'identity.name', { nonEmpty: true });
  c.intField(ch.identity, 'birthTick', 'identity.birthTick', { min: 0 });
  const origin = c.objectField(ch.identity, 'origin', 'identity.origin');
  void origin; // isi bebas: gerbang canonical di awal validateCharacter sudah menjamin JSON polos.
  c.versionField(ch.identity, 'identityVersion', 'identity.identityVersion');
}

function checkBiological(c, ch) {
  const bio = ch.biological;
  const rules = c.rules;
  c.closedKeys(bio, BIOLOGICAL_KEYS, 'biological');
  const speciesId = c.stringField(bio, 'speciesId', 'biological.speciesId', { nonEmpty: true });
  if (speciesId !== undefined && rules.speciesIds !== null && !rules.speciesIds.includes(speciesId)) {
    c.add('CHARACTER_REFERENCE_INVALID', 'biological.speciesId', 'speciesId yang diizinkan ruleset: ' + rules.speciesIds.join(', '), speciesId);
  }
  const sex = c.stringField(bio, 'sex', 'biological.sex', { nonEmpty: true });
  if (sex !== undefined && rules.sexes !== null && !rules.sexes.includes(sex)) {
    c.add('CHARACTER_REFERENCE_INVALID', 'biological.sex', 'sex yang diizinkan ruleset: ' + rules.sexes.join(', '), sex);
  }
  const ranges = rules.biologicalRanges || {};
  c.intField(bio, 'ageTicks', 'biological.ageTicks', { min: 0, range: ranges.ageTicks || null });
  c.numberField(bio, 'heightMeters', 'biological.heightMeters', { required: false, exclusiveMin: 0, range: ranges.heightMeters || null });
  c.numberField(bio, 'massKg', 'biological.massKg', { required: false, exclusiveMin: 0, range: ranges.massKg || null });
  if (has(bio, 'health')) {
    const health = c.objectField(bio, 'health', 'biological.health');
    if (health) {
      c.closedKeys(health, HEALTH_KEYS, 'biological.health');
      const current = c.numberField(health, 'current', 'biological.health.current', { min: 0, range: ranges.health || null });
      const maximum = c.numberField(health, 'maximum', 'biological.health.maximum', { exclusiveMin: 0 });
      if (current !== undefined && maximum !== undefined && current > maximum) {
        c.add('CHARACTER_VALUE_OUT_OF_RANGE', 'biological.health.current', '<= biological.health.maximum (' + maximum + ')', current);
      }
    }
  }
  if (has(bio, 'physicalTraits')) {
    const traits = c.arrayField(bio, 'physicalTraits', 'biological.physicalTraits', { required: false });
    if (traits) {
      traits.forEach((t, i) => {
        const p = 'biological.physicalTraits[' + i + ']';
        if (!isObject(t)) { c.add('CHARACTER_FIELD_TYPE_INVALID', p, 'object', t); return; }
        c.closedKeys(t, PHYSICAL_TRAIT_KEYS, p);
        c.stringField(t, 'id', p + '.id', { nonEmpty: true });
        if (has(t, 'value')) {
          const v = t.value;
          const ok = (typeof v === 'number' && Number.isFinite(v)) || typeof v === 'string' || typeof v === 'boolean';
          if (!ok) c.add('CHARACTER_FIELD_TYPE_INVALID', p + '.value', 'finite number | string | boolean', v);
        }
      });
      c.checkDuplicateIds(traits, t => t && t.id, 'biological.physicalTraits');
    }
  }
}

function checkPsychology(c, ch) {
  const psy = ch.psychology;
  const rules = c.rules;
  c.closedKeys(psy, PSYCHOLOGY_KEYS, 'psychology');
  const personality = c.objectField(psy, 'personality', 'psychology.personality');
  if (personality) {
    c.closedKeys(personality, PERSONALITY_KEYS, 'psychology.personality');
    const traits = c.arrayField(personality, 'traits', 'psychology.personality.traits');
    if (traits) {
      traits.forEach((t, i) => {
        const p = 'psychology.personality.traits[' + i + ']';
        if (!isObject(t)) { c.add('CHARACTER_FIELD_TYPE_INVALID', p, 'object', t); return; }
        c.closedKeys(t, PERSONALITY_TRAIT_KEYS, p);
        const traitId = c.stringField(t, 'traitId', p + '.traitId', { nonEmpty: true });
        if (traitId !== undefined && rules.personalityTraitIds !== null && !rules.personalityTraitIds.includes(traitId)) {
          c.add('CHARACTER_REFERENCE_INVALID', p + '.traitId', 'traitId yang diizinkan ruleset: ' + rules.personalityTraitIds.join(', '), traitId);
        }
        c.numberField(t, 'intensity', p + '.intensity', { range: rules.personalityTraitScale });
      });
      c.checkDuplicateIds(traits, t => t && t.traitId, 'psychology.personality.traits');
    }
  }
  if (has(psy, 'temperament')) c.stringField(psy, 'temperament', 'psychology.temperament', { required: false });
  c.versionField(psy, 'psychologicalProfileVersion', 'psychology.psychologicalProfileVersion');
}

function checkCapabilities(c, ch) {
  const rules = c.rules;
  const caps = ch.capabilities;
  caps.forEach((cap, i) => {
    const p = 'capabilities[' + i + ']';
    if (!isObject(cap)) { c.add('CHARACTER_FIELD_TYPE_INVALID', p, 'object', cap); return; }
    c.closedKeys(cap, CAPABILITY_KEYS, p);
    const capId = c.stringField(cap, 'capabilityId', p + '.capabilityId', { nonEmpty: true });
    if (capId !== undefined && rules.capabilityIds !== null && !rules.capabilityIds.includes(capId)) {
      c.add('CHARACTER_REFERENCE_INVALID', p + '.capabilityId', 'capabilityId yang diizinkan ruleset: ' + rules.capabilityIds.join(', '), capId);
    }
    const category = c.stringField(cap, 'category', p + '.category', { nonEmpty: true });
    if (category !== undefined && rules.capabilityCategories !== null && !rules.capabilityCategories.includes(category)) {
      c.add('CHARACTER_REFERENCE_INVALID', p + '.category', 'category yang diizinkan ruleset: ' + rules.capabilityCategories.join(', '), category);
    }
    if (rules.capabilityScale) {
      c.numberField(cap, 'value', p + '.value', { range: rules.capabilityScale });
    } else {
      // Kebijakan M1.0.1 (keputusan eksplisit, perilaku lama dipertahankan):
      // nilai kemampuan adalah besaran — tidak negatif adalah invariant schema
      // universal. Tanpa skala ruleset hanya invariant inilah yang ditegakkan;
      // dengan skala ruleset, rentangnya harus berada di atas invariant itu
      // (min negatif pada capabilityScale ditolak normalizeWorldRules).
      c.numberField(cap, 'value', p + '.value', { min: 0 });
    }
  });
  c.checkDuplicateIds(caps, x => x && x.capabilityId, 'capabilities');
}

function checkSocial(c, ch) {
  const social = ch.social;
  c.closedKeys(social, SOCIAL_KEYS, 'social');
  const factionIds = c.stringArrayField(social, 'factionIds', 'social.factionIds');
  if (factionIds && c.options.knownFactionIds) {
    const known = new Set(c.options.knownFactionIds);
    factionIds.forEach((f, i) => {
      if (!known.has(f)) c.add('CHARACTER_REFERENCE_INVALID', 'social.factionIds[' + i + ']', 'factionId yang dikenal konteks', f);
    });
  }
  if (has(social, 'relationships')) {
    const rels = c.arrayField(social, 'relationships', 'social.relationships', { required: false });
    if (rels) {
      rels.forEach((r, i) => {
        const p = 'social.relationships[' + i + ']';
        if (!isObject(r)) { c.add('CHARACTER_FIELD_TYPE_INVALID', p, 'object', r); return; }
        c.closedKeys(r, RELATIONSHIP_KEYS, p);
        const targetId = c.stringField(r, 'characterId', p + '.characterId', { nonEmpty: true });
        if (has(r, 'kind')) c.stringField(r, 'kind', p + '.kind', { required: false, nonEmpty: true });
        if (targetId !== undefined) {
          const ownId = ch.identity && typeof ch.identity.id === 'string' ? ch.identity.id : null;
          if (ownId !== null && targetId === ownId) {
            c.add('CHARACTER_REFERENCE_INVALID', p + '.characterId', 'bukan karakter itu sendiri', targetId);
          } else if (c.options.knownCharacterIds && !new Set(c.options.knownCharacterIds).has(targetId)) {
            c.add('CHARACTER_REFERENCE_INVALID', p + '.characterId', 'characterId yang dikenal konteks', targetId);
          }
        }
      });
    }
  }
  c.stringArrayField(social, 'roles', 'social.roles');
  if (has(social, 'reputations')) {
    const reps = c.arrayField(social, 'reputations', 'social.reputations', { required: false });
    if (reps) {
      reps.forEach((r, i) => {
        const p = 'social.reputations[' + i + ']';
        if (!isObject(r)) { c.add('CHARACTER_FIELD_TYPE_INVALID', p, 'object', r); return; }
        c.closedKeys(r, REPUTATION_KEYS, p);
        c.stringField(r, 'id', p + '.id', { nonEmpty: true });
        c.numberField(r, 'value', p + '.value');
      });
      c.checkDuplicateIds(reps, x => x && x.id, 'social.reputations');
    }
  }
}

function checkLifecycle(c, ch) {
  const lc = ch.lifecycle;
  c.closedKeys(lc, LIFECYCLE_KEYS, 'lifecycle');
  const status = c.stringField(lc, 'status', 'lifecycle.status', { nonEmpty: true });
  if (status !== undefined && !c.rules.lifecycleStatuses.includes(status)) {
    c.add('CHARACTER_REFERENCE_INVALID', 'lifecycle.status', 'status yang diizinkan ruleset: ' + c.rules.lifecycleStatuses.join(', '), status);
  }
  const created = c.intField(lc, 'createdTick', 'lifecycle.createdTick', { min: 0 });
  const updated = c.intField(lc, 'lastUpdatedTick', 'lifecycle.lastUpdatedTick', { min: 0 });
  if (created !== undefined && updated !== undefined && updated < created) {
    c.add('CHARACTER_VALUE_OUT_OF_RANGE', 'lifecycle.lastUpdatedTick', '>= lifecycle.createdTick (' + created + ')', updated);
  }
}

function checkMetadata(c, ch) {
  const md = ch.metadata;
  c.closedKeys(md, METADATA_KEYS, 'metadata');
  c.required(md, 'schemaVersion', 'metadata.schemaVersion');
  if (has(md, 'schemaVersion')) {
    const v = md.schemaVersion;
    if (!Number.isInteger(v)) {
      c.add('CHARACTER_FIELD_TYPE_INVALID', 'metadata.schemaVersion', 'integer', v);
    } else if (!SUPPORTED_CHARACTER_SCHEMA_VERSIONS.includes(v)) {
      c.add('CHARACTER_SCHEMA_VERSION_UNSUPPORTED', 'metadata.schemaVersion', 'versi didukung: ' + SUPPORTED_CHARACTER_SCHEMA_VERSIONS.join(', '), v);
    }
  }
  c.stringField(md, 'createdBy', 'metadata.createdBy', { nonEmpty: true });
  c.stringField(md, 'source', 'metadata.source', { nonEmpty: true });
  c.stringArrayField(md, 'tags', 'metadata.tags');
}

/**
 * Validasi karakter terhadap WorldRules. Tidak memutasi input.
 * @param {Object} character
 * @param {Object} [worldRules] ruleset; absen = kebijakan tanpa batasan aspek (lihat normalizeWorldRules)
 * @param {Object} [options] { expectedWorldId?, knownCharacterIds?, knownFactionIds? }
 * @returns {{ valid: boolean, errors: Array<{code,path,expected,actual}> }}
 */
export function validateCharacter(character, worldRules = null, options = {}) {
  const { rules, errors: ruleErrors } = normalizeWorldRules(worldRules);
  if (ruleErrors.length > 0) return { valid: false, errors: ruleErrors };

  // Gerbang canonical: menolak getter/class/Date/Map/undefined/NaN/circular
  // sebelum field mana pun dibaca — getter tidak pernah dipanggil.
  try {
    stableStringify(character);
  } catch {
    return {
      valid: false,
      errors: [characterError('CHARACTER_FIELD_TYPE_INVALID', '$', 'nilai JSON polos canonical-serializable (tanpa undefined/NaN/class instance/getter/dll)', character)],
    };
  }
  if (!isObject(character)) {
    return { valid: false, errors: [characterError('CHARACTER_FIELD_TYPE_INVALID', '$', 'object karakter', character)] };
  }

  const c = new Checker(rules, options);
  c.closedKeys(character, TOP_KEYS, '$');

  const identity = c.objectField(character, 'identity', 'identity');
  if (identity) checkIdentity(c, { identity });
  const biological = c.objectField(character, 'biological', 'biological');
  if (biological) checkBiological(c, { biological });
  const psychology = c.objectField(character, 'psychology', 'psychology');
  if (psychology) checkPsychology(c, { psychology });
  const capabilities = c.arrayField(character, 'capabilities', 'capabilities');
  if (capabilities) checkCapabilities(c, { capabilities });
  const social = c.objectField(character, 'social', 'social');
  if (social) checkSocial(c, { social, identity: character.identity });
  const lifecycle = c.objectField(character, 'lifecycle', 'lifecycle');
  if (lifecycle) checkLifecycle(c, { lifecycle });
  const metadata = c.objectField(character, 'metadata', 'metadata');
  if (metadata) checkMetadata(c, { metadata });

  return { valid: c.errors.length === 0, errors: c.errors };
}

/**
 * Fondasi migrasi M1.0 (§9): saat ini hanya schemaVersion 1 yang ada, jadi
 * migrasi = validasi + clone dalam. Versi tak dikenal ditolak eksplisit —
 * struktur lama tidak pernah diubah diam-diam. Migrasi versi berikutnya
 * mendaftar di sini (deterministik, tanpa Math.random()/waktu sistem).
 * @returns {Object} clone karakter versi saat ini
 */
export function migrateCharacter(character) {
  const version = isObject(character) && isObject(character.metadata) ? character.metadata.schemaVersion : undefined;
  if (version === undefined) {
    throw new CharacterValidationError([characterError('CHARACTER_FIELD_MISSING', 'metadata.schemaVersion', 'field wajib tersedia', undefined)]);
  }
  if (!SUPPORTED_CHARACTER_SCHEMA_VERSIONS.includes(version)) {
    throw new CharacterValidationError([characterError('CHARACTER_SCHEMA_VERSION_UNSUPPORTED', 'metadata.schemaVersion', 'versi didukung: ' + SUPPORTED_CHARACTER_SCHEMA_VERSIONS.join(', '), version)]);
  }
  const clone = canonicalClone(character);
  const result = validateCharacter(clone);
  if (!result.valid) throw new CharacterValidationError(result.errors);
  return clone;
}

export { CHARACTER_SCHEMA_VERSION };
