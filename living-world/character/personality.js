// Personality Foundation (M2.1) — SATU sumber definisi schema, validasi,
// generasi deterministik, dan migrasi personality.
//
// Lokasi data: field opsional top-level WorldState.personalities =
//   [{ characterId, traits: { sociability, curiosity, caution,
//                              persistence, cooperativeness } }]
// Mengikuti pola lifeStates M1.1: absen pada snapshot lama (diterima),
// tervalidasi ketat bila hadir, dan tidak mengubah bentuk initial state
// (Golden M0 tetap). Schema karakter M1.0 (termasuk legacy
// psychology.personality.traits array) TIDAK diubah oleh modul ini.
//
// Trait adalah abstraksi simulasi (integer 0..100), bukan ukuran psikologis
// manusia. M2.1 hanya fondasi data: personality BELUM memengaruhi scheduler.
//
// KEPEMILIKAN PERSONALITY (M2.1.1, ditegaskan — jangan diubah tanpa keputusan
// schema migration yang eksplisit):
// - WorldState.personalities (modul ini) adalah SATU-SATUNYA sumber kebenaran
//   data personality aktif M2.1.
// - CharacterState.psychology.personality.traits adalah field LEGACY dari
//   Character Schema M1.0 (array traitId/intensity mengikuti ruleset dunia).
// - Kedua field TIDAK BOLEH menjadi sumber kebenaran yang bersaing: M2.1 tidak
//   membaca atau menulis personality aktif melalui field legacy, dan field
//   legacy tidak pernah ditafsirkan sebagai trait fondasi M2.1.
// - Field legacy dipertahankan apa adanya (tidak dihapus; schema v1 tidak
//   diubah). Pemindahan kepemilikan personality di masa depan hanya boleh
//   melalui keputusan schema migration yang eksplisit dan terdokumentasi.

import { SeededRNG } from '../core/seeded-rng.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { characterError } from './character-schema.js';

/** Lima trait wajib M2.1 — urutan tetap (kanonik) untuk generasi & validasi. */
export const PERSONALITY_TRAIT_IDS = Object.freeze([
  'sociability',
  'curiosity',
  'caution',
  'persistence',
  'cooperativeness',
]);

/** Nilai netral untuk trait yang hilang pada migrasi snapshot lama. */
export const PERSONALITY_DEFAULT_VALUE = 50;

/** Rentang inklusif generasi awal: integer 20..80 per trait. */
export const PERSONALITY_GENERATION_MIN = 20;
export const PERSONALITY_GENERATION_MAX = 80;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Traits netral baru {sociability:50, ..., cooperativeness:50} (objek segar). */
export function createDefaultPersonalityTraits() {
  const traits = {};
  for (const id of PERSONALITY_TRAIT_IDS) traits[id] = PERSONALITY_DEFAULT_VALUE;
  return traits;
}

/**
 * Validasi objek traits personality. Tidak memutasi input, tidak mengoersi.
 * Setiap error menunjuk field bermasalah lewat `path`.
 * @returns {{valid: boolean, errors: Array<{code,path,expected,actual}>}}
 */
export function validatePersonalityTraits(traits, path = 'personality') {
  const errors = [];
  const err = (code, p, expected, actual) => errors.push(characterError(code, p, expected, actual));
  if (!isPlainObject(traits)) {
    err('CHARACTER_FIELD_TYPE_INVALID', path, 'object personality traits', traits);
    return { valid: false, errors };
  }
  for (const key of Object.keys(traits)) {
    if (!PERSONALITY_TRAIT_IDS.includes(key)) {
      err('CHARACTER_UNKNOWN_FIELD', path + '.' + key,
        'trait dikenal: ' + PERSONALITY_TRAIT_IDS.join(', '), key);
    }
  }
  for (const id of PERSONALITY_TRAIT_IDS) {
    const p = path + '.' + id;
    if (!Object.prototype.hasOwnProperty.call(traits, id)) {
      err('CHARACTER_FIELD_MISSING', p, 'field wajib tersedia', undefined);
      continue;
    }
    const v = traits[id];
    if (typeof v !== 'number' || !Number.isInteger(v)) {
      err('CHARACTER_FIELD_TYPE_INVALID', p, 'integer', v);
      continue;
    }
    if (v < 0 || v > 100) {
      err('CHARACTER_VALUE_OUT_OF_RANGE', p, 'integer 0..100', v);
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Validasi satu entri state.personalities: { characterId, traits } tertutup.
 * @returns {{valid: boolean, errors: Array}}
 */
export function validatePersonalityEntry(entry, path = 'personality') {
  const errors = [];
  const err = (code, p, expected, actual) => errors.push(characterError(code, p, expected, actual));
  if (!isPlainObject(entry)) {
    err('CHARACTER_FIELD_TYPE_INVALID', path, 'object entri personality {characterId, traits}', entry);
    return { valid: false, errors };
  }
  for (const key of Object.keys(entry)) {
    if (key !== 'characterId' && key !== 'traits') {
      err('CHARACTER_UNKNOWN_FIELD', path + '.' + key, 'field diizinkan: characterId, traits', key);
    }
  }
  if (!Object.prototype.hasOwnProperty.call(entry, 'characterId')) {
    err('CHARACTER_FIELD_MISSING', path + '.characterId', 'field wajib tersedia', undefined);
  } else if (typeof entry.characterId !== 'string' || entry.characterId.trim().length === 0) {
    err('CHARACTER_FIELD_TYPE_INVALID', path + '.characterId', 'string tidak kosong', entry.characterId);
  }
  if (!Object.prototype.hasOwnProperty.call(entry, 'traits')) {
    err('CHARACTER_FIELD_MISSING', path + '.traits', 'field wajib tersedia', undefined);
  } else {
    errors.push(...validatePersonalityTraits(entry.traits, path + '.traits').errors);
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Generasi deterministik per karakter: fork SeededRNG dari parent BARU yang
 * di-seed seed dunia (calls=0), label namespace stabil `personality:<npcId>`.
 * Hasil bergantung hanya pada (worldSeed, characterId) — bukan urutan
 * generasi, bukan posisi stream manager — sehingga stream RNG manager induk
 * tidak pernah tersentuh. Lima undian nextInt(20, 81) per trait (urutan tetap).
 */
export function generatePersonalityTraits(worldSeed, characterId) {
  if (typeof characterId !== 'string' || characterId.trim().length === 0) {
    throw new TypeError('generatePersonalityTraits: characterId wajib string tidak kosong');
  }
  const rng = new SeededRNG(String(worldSeed)).fork('personality:' + characterId);
  const traits = {};
  for (const id of PERSONALITY_TRAIT_IDS) {
    traits[id] = rng.nextInt(PERSONALITY_GENERATION_MIN, PERSONALITY_GENERATION_MAX + 1);
  }
  return traits;
}

/** Entri personality lengkap untuk satu karakter dari traits yang diberikan. */
export function createPersonalityEntry(characterId, traits) {
  return { characterId, traits: canonicalClone(traits) };
}

/**
 * Migrasi snapshot pra-M2.1: setiap karakter yang belum punya entri
 * personality memperoleh traits netral default (50×5). Deterministik,
 * ID/seed/lifeStates/event historis tidak diubah. Mengembalikan CLONE state
 * termigrasi; input tidak dimutasi. State tanpa karakter dikembalikan apa
 * adanya (tanpa kunci personalities baru) agar hash snapshot lama dengan
 * characters kosong tetap identik.
 */
export function applyPersonalityMigration(state) {
  const migrated = canonicalClone(state);
  const characters = Array.isArray(migrated.characters) ? migrated.characters : [];
  if (characters.length === 0) return migrated;
  if (!Array.isArray(migrated.personalities)) migrated.personalities = [];
  const known = new Set(migrated.personalities
    .map(x => x && x.characterId).filter(x => typeof x === 'string'));
  for (const character of characters) {
    const id = character && character.identity && character.identity.id;
    if (typeof id === 'string' && id.length > 0 && !known.has(id)) {
      migrated.personalities.push(createPersonalityEntry(id, createDefaultPersonalityTraits()));
      known.add(id);
    }
  }
  return migrated;
}

/**
 * Snapshot disebut "pra-personality" bila engineVersion-nya absen (legacy
 * M0.1.0) atau dari lini m0/m1. Snapshot m2.* sudah membawa kebijakan M2.1
 * dan diterima apa adanya (tanpa materialisasi ulang).
 */
export function isPrePersonalitySnapshot(engineVersion) {
  if (engineVersion === undefined || engineVersion === null) return true;
  return /^m[01]\./.test(String(engineVersion));
}

/**
 * Siapkan state untuk restore: terapkan migrasi personality hanya untuk
 * snapshot pra-M2.1. Mengembalikan clone (input tidak dimutasi).
 */
export function prepareStateForRestore(snapshot) {
  if (snapshot && isPrePersonalitySnapshot(snapshot.engineVersion)) {
    return applyPersonalityMigration(snapshot.state);
  }
  return canonicalClone(snapshot.state);
}
