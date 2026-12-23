// Character Factory M1.0 — membuat objek karakter valid dari input eksplisit.
// createCharacter(input, worldContext, worldRules?) -> CharacterState (clone baru)
//
// Prinsip:
// - TIDAK mengarang konten karakter: field isi wajib (name, birthTick, biological
//   speciesId/sex/ageTicks, origin) harus tersedia di input, kalau tidak ditolak.
// - Yang diisi factory HANYA hal teknis yang memang menjadi tugasnya, dan
//   semuanya terdokumentasi di sini:
//   * identity.worldId          <- worldContext.worldId (wajib di konteks)
//   * identity.id               <- input.identity.id, atau generated dari
//                                  worldContext.nextCharacterSeq (integer eksplisit)
//   * identity.identityVersion  <- 1 bila absen
//   * psychology.personality.traits <- [] bila absen (koleksi kosong = tidak ada
//                                  trait yang diklaim, bukan kepribadian karangan)
//   * psychology.psychologicalProfileVersion <- 1 bila absen
//   * capabilities              <- [] bila absen
//   * social.* (factionIds/relationships/roles/reputations) <- [] bila absen
//   * lifecycle                 <- {status: worldContext.initialStatus ?? 'active',
//                                   createdTick: worldContext.tick ?? identity.birthTick,
//                                   lastUpdatedTick: createdTick} untuk field yang absen
//   * metadata                  <- {schemaVersion: 1,
//                                   createdBy: worldContext.createdBy ?? 'character-factory',
//                                   source: worldContext.source ?? 'explicit-input',
//                                   tags: []} untuk field yang absen
// - Input asli TIDAK pernah dimutasi (clone kanonik di langkah pertama).
// - Tidak ada Math.random(), tidak ada waktu sistem: semua dari input eksplisit.
// - Kegagalan validasi melempar CharacterValidationError dengan .errors terstruktur.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { CHARACTER_SCHEMA_VERSION, characterError } from './character-schema.js';
import { CharacterValidationError, validateCharacter } from './character-validator.js';

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Generator ID deterministik dari sequence eksplisit: 1 -> "char_000001". */
export function generateCharacterId(sequence) {
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new CharacterValidationError([characterError('CHARACTER_ID_INVALID', 'worldContext.nextCharacterSeq', 'integer >= 1', sequence)]);
  }
  return 'char_' + String(sequence).padStart(6, '0');
}

/**
 * @param {Object} input data karakter (parsial untuk field teknis; lihat header)
 * @param {Object} worldContext { worldId (wajib), tick?, initialStatus?, createdBy?, source?, existingIds?, nextCharacterSeq? }
 * @param {Object} [worldRules] ruleset untuk validasi akhir
 * @returns {Object} karakter valid (objek baru, canonical-safe)
 * @throws {CharacterValidationError}
 */
export function createCharacter(input, worldContext = {}, worldRules = null) {
  const errors = [];
  if (!isObject(worldContext) || typeof worldContext.worldId !== 'string' || worldContext.worldId.trim().length === 0) {
    errors.push(characterError('CHARACTER_FIELD_MISSING', 'worldContext.worldId', 'string tidak kosong (konteks dunia wajib)', worldContext && worldContext.worldId));
    throw new CharacterValidationError(errors);
  }
  let draft;
  try {
    draft = canonicalClone(input);
  } catch {
    throw new CharacterValidationError([
      characterError('CHARACTER_FIELD_TYPE_INVALID', '$', 'input JSON polos canonical-serializable', input),
    ]);
  }
  if (!isObject(draft)) {
    throw new CharacterValidationError([characterError('CHARACTER_FIELD_TYPE_INVALID', '$', 'object input karakter', input)]);
  }

  if (!isObject(draft.identity)) draft.identity = {};
  if (draft.identity.worldId !== undefined && draft.identity.worldId !== worldContext.worldId) {
    errors.push(characterError('CHARACTER_WORLD_MISMATCH', 'identity.worldId', 'cocok dengan worldContext.worldId: ' + worldContext.worldId, draft.identity.worldId));
  }
  draft.identity.worldId = worldContext.worldId;

  if (draft.identity.id === undefined || draft.identity.id === null) {
    if (worldContext.nextCharacterSeq !== undefined) {
      try {
        draft.identity.id = generateCharacterId(worldContext.nextCharacterSeq);
      } catch (err) {
        if (err instanceof CharacterValidationError) errors.push(...err.errors);
        else throw err;
      }
    }
    // bila tetap absen, validator akhir akan melaporkan CHARACTER_ID_INVALID/FIELD_MISSING secara eksplisit
  }
  if (draft.identity.identityVersion === undefined) draft.identity.identityVersion = 1;

  if (!isObject(draft.psychology)) draft.psychology = {};
  if (!isObject(draft.psychology.personality)) draft.psychology.personality = {};
  if (draft.psychology.personality.traits === undefined) draft.psychology.personality.traits = [];
  if (draft.psychology.psychologicalProfileVersion === undefined) draft.psychology.psychologicalProfileVersion = 1;

  if (draft.capabilities === undefined) draft.capabilities = [];

  if (!isObject(draft.social)) draft.social = {};
  for (const key of ['factionIds', 'relationships', 'roles', 'reputations']) {
    if (draft.social[key] === undefined) draft.social[key] = [];
  }

  const creationTick = Number.isInteger(worldContext.tick) ? worldContext.tick
    : (Number.isInteger(draft.identity.birthTick) ? draft.identity.birthTick : undefined);
  if (!isObject(draft.lifecycle)) draft.lifecycle = {};
  if (draft.lifecycle.status === undefined) draft.lifecycle.status = worldContext.initialStatus ?? 'active';
  if (draft.lifecycle.createdTick === undefined && creationTick !== undefined) draft.lifecycle.createdTick = creationTick;
  if (draft.lifecycle.lastUpdatedTick === undefined && draft.lifecycle.createdTick !== undefined) draft.lifecycle.lastUpdatedTick = draft.lifecycle.createdTick;

  if (!isObject(draft.metadata)) draft.metadata = {};
  if (draft.metadata.schemaVersion === undefined) draft.metadata.schemaVersion = CHARACTER_SCHEMA_VERSION;
  if (draft.metadata.createdBy === undefined) draft.metadata.createdBy = worldContext.createdBy ?? 'character-factory';
  if (draft.metadata.source === undefined) draft.metadata.source = worldContext.source ?? 'explicit-input';
  if (draft.metadata.tags === undefined) draft.metadata.tags = [];

  const existingIds = worldContext.existingIds ? [...worldContext.existingIds] : undefined;
  if (existingIds && typeof draft.identity.id === 'string' && existingIds.includes(draft.identity.id)) {
    errors.push(characterError('CHARACTER_ID_INVALID', 'identity.id', 'id unik dalam world (belum dipakai)', draft.identity.id));
  }

  if (errors.length > 0) throw new CharacterValidationError(errors);

  const result = validateCharacter(draft, worldRules, {
    expectedWorldId: worldContext.worldId,
    ...(existingIds ? { knownCharacterIds: existingIds } : {}),
  });
  if (!result.valid) throw new CharacterValidationError(result.errors);
  return canonicalClone(draft);
}
