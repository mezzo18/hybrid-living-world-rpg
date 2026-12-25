// LifeState migration M1.1 → V2 (Blueprint v1.4 §77.3, batch B4):
// fungsi murni migrateLifeStateV1ToV2 (tanpa mutasi input, gagal =
// seluruh migrasi gagal, snapshot lama utuh) + layanan transaksi
// LIFE_STATE_MIGRATED yang menyimpan entri V2 ke lifeStatesV2 dan
// record inventaris legacy ke legacyInventories (adapter menuju
// Economy B10; ID deterministik legacy-inventory:<characterId>).
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import {
  LEGACY_COMPAT_PROFILE_ID,
  LEGACY_NEED_DEFAULTS,
  MAX_NEED_MILLI,
  initialThresholdFlags,
  resolveNeedDefinitions,
} from './biology-rules.js';
import { validateLifeStateV2 } from './life-state-schema.js';
import { findLifeStateV2 } from './biology-simulation.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}
function codedError(code, message) {
  const err = new Error(code + ': ' + message);
  err.code = code;
  return err;
}
function assertManager(manager, fn) {
  if (!manager || typeof manager.getState !== 'function' || typeof manager.dispatchNew !== 'function') {
    throw new TypeError(fn + ': manager wajib WorldManager (dengan getState/dispatchNew)');
  }
}
// Koreksi Tahap G: precondition dibaca lewat SystemReadView character-engine.
function migrationView(manager, domains = ['character.biology', 'character.needs', 'character.identity', 'world.locations', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'character-engine');
  const state = { currentTime: { tick: 0 } };
  if (domains.includes('character.biology')) state.lifeStatesV2 = view.read('character.biology');
  if (domains.includes('character.needs')) state.lifeStates = view.read('character.needs').lifeStates;
  if (domains.includes('character.identity')) state.characters = view.read('character.identity');
  if (domains.includes('world.locations')) state.locations = view.read('world.locations');
  if (domains.includes('world.time')) state.currentTime = view.read('world.time').currentTime;
  return { state, revision };
}

function worldTickOf(worldTime) {
  if (Number.isSafeInteger(worldTime) && worldTime >= 0) return worldTime;
  if (isPlainObject(worldTime) && Number.isSafeInteger(worldTime.tick) && worldTime.tick >= 0) {
    return worldTime.tick;
  }
  throw new TypeError('migrateLifeStateV1ToV2: worldTime wajib {tick} atau integer >= 0');
}

/**
 * migrateLifeStateV1ToV2(oldLifeState, character, worldTime, ruleset)
 * (§77.3) — MURNI. ruleset opsional:
 * {needDefinitions, knownLocationIds?: Iterable<string>,
 *  occupancyClaims?: [{occupancyKey, characterId}]}
 * occupancyKey default untuk entri ini adalah locationId V1; klaim
 * oleh karakter LAIN pada kunci sama → MIGRATION_OCCUPANCY_CONFLICT
 * (migrasi gagal seluruhnya, bukan memindah NPC diam-diam).
 * Mengembalikan {lifeStateV2, legacyInventory, diagnostics,
 * compatibility:{workHours, workLocationId, legacyActivityId}}.
 */
export function migrateLifeStateV1ToV2(oldLifeState, character, worldTime, ruleset = {}) {
  if (!isPlainObject(oldLifeState)) throw new TypeError('migrateLifeStateV1ToV2: oldLifeState wajib objek V1');
  if (!isPlainObject(character) || !isPlainObject(character.identity)
    || !isNonEmptyString(character.identity.id)) {
    throw new TypeError('migrateLifeStateV1ToV2: character wajib memiliki identity.id');
  }
  if (oldLifeState.characterId !== character.identity.id) {
    throw codedError('MIGRATION_CHARACTER_MISMATCH',
      'characterId V1 (' + String(oldLifeState.characterId) + ') != character.identity.id (' + character.identity.id + ')');
  }
  const rules = ruleset ?? {};
  const registry = resolveNeedDefinitions(rules.needDefinitions ?? null);
  const policyVersion = rules.policyVersion ?? LEGACY_COMPAT_PROFILE_ID;
  const currentTick = worldTickOf(worldTime);
  const diagnostics = [];

  if (!isPlainObject(oldLifeState.needs)) {
    throw codedError('MIGRATION_INVALID', 'lifeState V1.needs wajib objek');
  }
  for (const key of Object.keys(oldLifeState.needs)) {
    if (!registry.has(key)) {
      throw codedError('MIGRATION_UNKNOWN_NEED', 'need tidak terdaftar pada definisi: ' + key);
    }
  }
  const needs = {};
  for (const def of registry.list()) {
    let milli;
    if (Object.prototype.hasOwnProperty.call(oldLifeState.needs, def.id)) {
      const value = oldLifeState.needs[def.id];
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
        throw codedError('MIGRATION_INVALID', 'needs.' + def.id + ' V1 wajib finite 0..100: ' + String(value));
      }
      milli = Math.round(value * 1000);
    } else if (Object.prototype.hasOwnProperty.call(LEGACY_NEED_DEFAULTS, def.id)) {
      milli = LEGACY_NEED_DEFAULTS[def.id] * 1000;
      diagnostics.push({ code: 'NEED_DEFAULTED', needId: def.id, defaultValue: LEGACY_NEED_DEFAULTS[def.id] });
    } else {
      throw codedError('MIGRATION_UNKNOWN_NEED', 'need terdaftar hilang tanpa default legacy: ' + def.id);
    }
    if (milli < 0 || milli > MAX_NEED_MILLI) {
      throw codedError('MIGRATION_INVALID', 'needs.' + def.id + ' hasil migrasi di luar 0..100000');
    }
    needs[def.id] = {
      valueMilli: milli,
      remainderNumerator: 0,
      lastUpdatedTick: Number.isSafeInteger(oldLifeState.lastUpdatedTick) ? oldLifeState.lastUpdatedTick : currentTick,
      thresholdFlags: initialThresholdFlags(milli, def),
    };
  }

  if (typeof oldLifeState.health !== 'number' || !Number.isFinite(oldLifeState.health)
    || oldLifeState.health < 0 || oldLifeState.health > 100) {
    throw codedError('MIGRATION_INVALID', 'health V1 wajib finite 0..100: ' + String(oldLifeState.health));
  }
  const healthMilli = Math.round(oldLifeState.health * 1000);

  if (!['active', 'deceased'].includes(oldLifeState.status)) {
    throw codedError('MIGRATION_INVALID', 'status V1 harus active|deceased: ' + String(oldLifeState.status));
  }
  const activity = isPlainObject(oldLifeState.activity) ? oldLifeState.activity : null;
  if (!activity || !isNonEmptyString(activity.id)
    || !Number.isSafeInteger(activity.startedTick) || activity.startedTick < 0
    || !Number.isSafeInteger(activity.lastTick) || activity.lastTick < activity.startedTick) {
    throw codedError('MIGRATION_INVALID', 'activity V1 tidak valid');
  }

  if (!isPlainObject(oldLifeState.inventory)) {
    throw codedError('MIGRATION_INVENTORY_MISSING', 'inventory V1 wajib ada untuk dipetakan ke legacy-inventory');
  }
  for (const key of ['foodUnits', 'waterUnits']) {
    if (!Number.isSafeInteger(oldLifeState.inventory[key]) || oldLifeState.inventory[key] < 0) {
      throw codedError('MIGRATION_INVALID', 'inventory.' + key + ' wajib integer >= 0');
    }
  }
  const legacyInventory = {
    id: 'legacy-inventory:' + character.identity.id,
    characterId: character.identity.id,
    foodUnits: oldLifeState.inventory.foodUnits,
    waterUnits: oldLifeState.inventory.waterUnits,
  };

  const locationId = isNonEmptyString(oldLifeState.locationId) ? oldLifeState.locationId : null;
  if (rules.knownLocationIds !== undefined && rules.knownLocationIds !== null) {
    const known = rules.knownLocationIds instanceof Set ? rules.knownLocationIds : new Set(rules.knownLocationIds);
    if (locationId !== null && !known.has(locationId)) {
      throw codedError('MIGRATION_LOCATION_UNKNOWN', 'locationId tidak dikenal ruleset: ' + locationId);
    }
  }
  if (Array.isArray(rules.occupancyClaims)) {
    for (const claim of rules.occupancyClaims) {
      if (isPlainObject(claim) && claim.occupancyKey === locationId
        && claim.characterId !== character.identity.id) {
        throw codedError('MIGRATION_OCCUPANCY_CONFLICT',
          'occupancy ' + String(locationId) + ' sudah diklaim ' + String(claim.characterId)
          + '; migrasi gagal seluruhnya (NPC tidak dipindah diam-diam)');
      }
    }
  }

  const bio = character.biological;
  if (!isPlainObject(bio) || !Number.isSafeInteger(bio.ageTicks) || bio.ageTicks < 0) {
    throw codedError('MIGRATION_INVALID', 'character.biological.ageTicks wajib integer >= 0');
  }
  if (!Number.isSafeInteger(oldLifeState.lastUpdatedTick) || oldLifeState.lastUpdatedTick < 0) {
    throw codedError('MIGRATION_INVALID', 'lastUpdatedTick V1 wajib integer >= 0');
  }
  if (oldLifeState.lastUpdatedTick > currentTick) {
    throw codedError('MIGRATION_INVALID', 'lastUpdatedTick V1 melebihi worldTime.tick');
  }

  const lifeStateV2 = {
    schemaVersion: 2,
    characterId: character.identity.id,
    status: oldLifeState.status,
    needs,
    healthMilli,
    inventoryRef: legacyInventory.id,
    activity: {
      activityId: activity.id,
      startedTick: activity.startedTick,
      lastProgressTick: activity.lastTick,
      completionTick: null,
      actionInstanceId: null,
    },
    homeLocationId: isNonEmptyString(oldLifeState.homeLocationId) ? oldLifeState.homeLocationId : null,
    positionRef: locationId,
    jobRef: isNonEmptyString(oldLifeState.jobId) ? oldLifeState.jobId : null,
    lastUpdatedTick: oldLifeState.lastUpdatedTick,
    ageTicks: bio.ageTicks,
  };
  const check = validateLifeStateV2(lifeStateV2, { needDefinitions: registry, currentTick });
  if (!check.valid) {
    throw codedError('MIGRATION_INVALID',
      'hasil V2 tidak valid: ' + check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  return {
    lifeStateV2,
    legacyInventory,
    diagnostics,
    compatibility: {
      workHours: Number.isSafeInteger(oldLifeState.workHours) ? oldLifeState.workHours : 0,
      workLocationId: isNonEmptyString(oldLifeState.workLocationId) ? oldLifeState.workLocationId : null,
      legacyActivityId: activity.id,
    },
    policyVersion,
  };
}

/** Draft helper bersama service & reducer LIFE_STATE_MIGRATED. */
export function applyMigratedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.lifeStateV2) || !isPlainObject(payload.legacyInventory)) {
    throw codedError('MIGRATION_INVALID', 'payload LIFE_STATE_MIGRATED wajib {lifeStateV2, legacyInventory, ...}');
  }
  if (!Array.isArray(draft.lifeStatesV2)) draft.lifeStatesV2 = [];
  const v2 = canonicalClone(payload.lifeStateV2);
  const idx = draft.lifeStatesV2.findIndex(e => e && e.characterId === v2.characterId);
  if (idx >= 0) draft.lifeStatesV2[idx] = v2;
  else draft.lifeStatesV2.push(v2);
  if (!Array.isArray(draft.legacyInventories)) draft.legacyInventories = [];
  const inv = canonicalClone(payload.legacyInventory);
  const invIdx = draft.legacyInventories.findIndex(e => e && e.id === inv.id);
  if (invIdx >= 0) draft.legacyInventories[invIdx] = inv;
  else draft.legacyInventories.push(inv);
  return canonicalClone(v2);
}

export function lifeStateMigratedReducer(draft, event) {
  applyMigratedToDraft(draft, event.payload);
}

/**
 * Layanan migrasi satu karakter: V1 (state.lifeStates) + Character →
 * event LIFE_STATE_MIGRATED resmi. Sudah termigrasi → no-op sukses
 * (idempoten, tanpa event). Gagal migrasi melempar sebelum transaksi
 * apa pun; manager aktif tidak berubah.
 */
export function migrateCharacterLifeState(manager, characterId, ruleset = {}) {
  const fn = 'migrateCharacterLifeState';
  assertManager(manager, fn);
  if (!isNonEmptyString(characterId)) throw new TypeError(fn + ': characterId wajib string tidak kosong');
  const { state, revision } = migrationView(manager);
  const existing = findLifeStateV2(state, characterId);
  if (existing) {
    return { ok: true, alreadyMigrated: true, changed: false, entry: canonicalClone(existing), events: [] };
  }
  const oldLifeState = (Array.isArray(state.lifeStates) ? state.lifeStates : [])
    .find(e => e && e.characterId === characterId);
  if (!oldLifeState) {
    throw codedError('MIGRATION_SOURCE_NOT_FOUND', 'LifeState V1 tidak ditemukan untuk karakter: ' + characterId);
  }
  const character = (Array.isArray(state.characters) ? state.characters : [])
    .find(c => c && c.identity && c.identity.id === characterId);
  if (!character) {
    throw codedError('MIGRATION_SOURCE_NOT_FOUND', 'Character tidak ditemukan: ' + characterId);
  }
  const rules = {
    knownLocationIds: (Array.isArray(state.locations) ? state.locations : []).map(l => l && l.id),
    ...(ruleset ?? {}),
  };
  const migrated = migrateLifeStateV1ToV2(oldLifeState, character, state.currentTime, rules);
  const payload = {
    characterId,
    lifeStateV1Before: canonicalClone(oldLifeState),
    lifeStateV2: migrated.lifeStateV2,
    legacyInventory: migrated.legacyInventory,
    compatibility: migrated.compatibility,
    diagnostics: migrated.diagnostics,
    policyVersion: migrated.policyVersion,
  };
  const result = dispatchSystemCommand(manager, {
    systemId: 'character-engine',
    reads: ['character.biology', 'character.needs', 'character.identity', 'world.locations', 'world.time'],
    expectedRevision: revision,
    event: {
      type: 'LIFE_STATE_MIGRATED',
      targetIds: [characterId],
      causeType: 'SYSTEM',
      payload,
      effects: [{ system: 'character-engine', description: 'LifeState ' + characterId + ' dimigrasi M1.1 → V2' }],
    },
    mutator: draft => { applyMigratedToDraft(draft, payload); },
  });
  if (!result.ok) return { ok: false, changed: false, result };
  return {
    ok: true, changed: true, events: [result.event],
    entry: canonicalClone(findLifeStateV2(migrationView(manager, ['character.biology']).state, characterId)),
    legacyInventory: migrated.legacyInventory,
    diagnostics: migrated.diagnostics,
  };
}

/**
 * Migrasi seluruh LifeState V1 yang belum bermigrasi. Kegagalan pada
 * karakter mana pun menghentikan proses pada karakter itu (throw dari
 * fungsi murni sebelum transaksinya); karakter yang sudah ter-commit
 * sebelumnya tetap (perkarakter atomik — migrasi dunia penuh sebagai
 * satu transaksi adalah wewenang snapshot/migration registry B13).
 */
export function migrateAllLifeStates(manager, ruleset = {}) {
  const fn = 'migrateAllLifeStates';
  assertManager(manager, fn);
  const { state } = migrationView(manager, ['character.needs']);
  const migratedIds = [];
  const skippedIds = [];
  for (const entry of (Array.isArray(state.lifeStates) ? state.lifeStates : [])) {
    if (!entry || !isNonEmptyString(entry.characterId)) continue;
    const result = migrateCharacterLifeState(manager, entry.characterId, ruleset);
    if (result.alreadyMigrated) skippedIds.push(entry.characterId);
    else migratedIds.push(entry.characterId);
  }
  return { ok: true, migratedIds, skippedIds };
}
