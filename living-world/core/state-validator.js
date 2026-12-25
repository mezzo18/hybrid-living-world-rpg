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
import { validateLifeStateV2 } from '../character/life-state-schema.js';
import { validateMotivation } from '../psychology/motivation.js';
import { validateInternalConflict } from '../psychology/internal-conflict.js';
import { validateObservationRecord } from '../perception/observation.js';
import {
  validateBeliefRecord, validateEvidenceLink, validateKnowledgeFact,
} from '../perception/belief.js';
import {
  validateMemoryLifecycleMetadata, validateConsolidationGroup,
} from '../character/memory-lifecycle.js';
import { validateGoal } from '../cognition/goal.js';
import { validateDecisionRecord } from '../cognition/decision.js';
import { validatePlan, validatePlanStep } from '../cognition/planner.js';
import {
  validateWorldMap, findMap, getTile, isInBounds,
} from '../spatial/map-schema.js';
import { validateOccupancy, validateTileReservation } from '../spatial/occupancy.js';
import { validateMovement } from '../spatial/movement.js';
import { validateActionInstance } from '../action/action-instance.js';
import { validateActionReservation } from '../action/action-resolver.js';
import { validateRelationship } from '../society/relationship.js';
import { validateGroup, validateGroupRole } from '../society/group.js';
import {
  validateGroupDecision, validateGroupVote, validateNorm,
  validateNormViolation, validatePoliticalClaim, validatePoliticalCrisis,
} from '../society/governance.js';
import {
  validateAccount, validateLedgerTransaction,
} from '../economy/ledger.js';
import {
  validateInventoryStack, validateInventoryReservation,
} from '../economy/inventory.js';
import { validateJob } from '../economy/jobs.js';
import { validateProduction } from '../economy/production.js';
import { validateTradeOffer } from '../economy/trade.js';
import { validateWeatherState } from '../ecology/weather.js';
import {
  validateResourceNode, validateHabitat,
} from '../ecology/resources.js';
import {
  validateConflictCase, validateConflictParticipant, validateConflictResolution,
  validateCrimeRecord,
} from '../conflict/conflict.js';
import { validateWarState } from '../conflict/war.js';
import {
  validateQuestDefinition, validateQuestInstance,
} from '../quest/quest.js';
import {
  validateWorldFlag, validateNarrativeText,
} from '../quest/narrative-state.js';
import { validatePlayerIntentRecord } from '../player/player-engine.js';
import { validateAIResponseRecord } from '../ai/ai-gateway.js';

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
 * B4 (§77.1): lifeStatesV2 opsional — pola personalities/emotions.
 * Absen berarti domain V2 belum dipakai; bila hadir divalidasi ketat
 * lewat satu sumber aturan life-state-schema.js (profil definisi
 * kompatibilitas tidak ditegakkan di level state: definisi need
 * adalah kebijakan ruleset, bukan invariant struktural), referensi
 * karakter terdaftar, unik. homeLocationId (bila non-null) wajib
 * lokasi terdaftar; positionRef tidak di-cross-check ke locations
 * karena setelah B8 ia adalah proyeksi spasial milik spatial.
 */
function checkLifeStatesV2(entries, state, errors, currentTick) {
  if (!Array.isArray(entries)) {
    errors.push('state.lifeStatesV2 harus berupa array bila tersedia');
    return;
  }
  const characterIds = new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  const locationIds = new Set((Array.isArray(state.locations) ? state.locations : [])
    .map(x => x && x.id).filter(x => typeof x === 'string'));
  const seen = new Set();
  entries.forEach((entry, i) => {
    const p = 'state.lifeStatesV2[' + i + ']';
    const check = validateLifeStateV2(entry, { currentTick, path: p });
    for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
    if (isPlainObject(entry)) {
      if (typeof entry.characterId === 'string' && !characterIds.has(entry.characterId)) {
        errors.push(p + '.characterId harus merujuk karakter yang terdaftar');
      }
      if (seen.has(entry.characterId)) errors.push(p + '.characterId duplikat: ' + String(entry.characterId));
      seen.add(entry.characterId);
      if (entry.homeLocationId !== null && entry.homeLocationId !== undefined
        && !locationIds.has(entry.homeLocationId)) {
        errors.push(p + '.homeLocationId harus merujuk lokasi yang tersedia');
      }
    }
  });
}

/**
 * B4 (§77.3): legacyInventories opsional — record adapter inventaris
 * legacy deterministik (id legacy-inventory:<characterId>) milik
 * jalur migrasi menuju Economy B10. Kuantitas integer >= 0.
 */
function checkLegacyInventories(entries, state, errors) {
  if (!Array.isArray(entries)) {
    errors.push('state.legacyInventories harus berupa array bila tersedia');
    return;
  }
  const characterIds = new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  const seen = new Set();
  const fields = ['id', 'characterId', 'foodUnits', 'waterUnits'];
  entries.forEach((entry, i) => {
    const p = 'state.legacyInventories[' + i + ']';
    if (!isPlainObject(entry)) { errors.push(p + ' harus berupa objek'); return; }
    for (const key of Object.keys(entry)) {
      if (!fields.includes(key)) errors.push(p + '.' + key + ' tidak dikenal (schema tertutup)');
    }
    if (typeof entry.characterId !== 'string' || !characterIds.has(entry.characterId)) {
      errors.push(p + '.characterId harus merujuk karakter yang terdaftar');
    }
    const expectedId = 'legacy-inventory:' + String(entry.characterId);
    if (entry.id !== expectedId) errors.push(p + '.id harus ' + expectedId);
    if (seen.has(entry.id)) errors.push(p + '.id duplikat: ' + String(entry.id));
    seen.add(entry.id);
    for (const key of ['foodUnits', 'waterUnits']) {
      if (!Number.isInteger(entry[key]) || entry[key] < 0) {
        errors.push(p + '.' + key + ' harus integer >= 0');
      }
    }
  });
}

/**
 * B5 (§78.2): motivations/internalConflicts opsional — pola emotions.
 * Absen berarti belum ada domain psikologi; bila hadir divalidasi
 * ketat lewat satu sumber aturan psychology/, referensi karakter
 * terdaftar, ID unik. Konflik motiveIds harus merujuk motivasi
 * milik karakter yang sama bila motivations hadir.
 */
function checkMotivations(entries, state, errors) {
  if (!Array.isArray(entries)) {
    errors.push('state.motivations harus berupa array bila tersedia');
    return;
  }
  const characterIds = new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  const seen = new Set();
  entries.forEach((entry, i) => {
    const p = 'state.motivations[' + i + ']';
    const check = validateMotivation(entry, p);
    for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
    if (isPlainObject(entry)) {
      if (typeof entry.characterId === 'string' && !characterIds.has(entry.characterId)) {
        errors.push(p + '.characterId harus merujuk karakter yang terdaftar');
      }
      if (seen.has(entry.id)) errors.push(p + '.id duplikat: ' + String(entry.id));
      seen.add(entry.id);
    }
  });
}

function checkInternalConflicts(entries, state, errors) {
  if (!Array.isArray(entries)) {
    errors.push('state.internalConflicts harus berupa array bila tersedia');
    return;
  }
  const characterIds = new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  const motivationById = new Map((Array.isArray(state.motivations) ? state.motivations : [])
    .filter(m => m && typeof m.id === 'string').map(m => [m.id, m]));
  const seen = new Set();
  entries.forEach((entry, i) => {
    const p = 'state.internalConflicts[' + i + ']';
    const check = validateInternalConflict(entry, p);
    for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
    if (isPlainObject(entry)) {
      if (typeof entry.characterId === 'string' && !characterIds.has(entry.characterId)) {
        errors.push(p + '.characterId harus merujuk karakter yang terdaftar');
      }
      if (seen.has(entry.id)) errors.push(p + '.id duplikat: ' + String(entry.id));
      seen.add(entry.id);
      if (Array.isArray(state.motivations) && Array.isArray(entry.motiveIds)) {
        for (const motiveId of entry.motiveIds) {
          const motive = motivationById.get(motiveId);
          if (!motive) errors.push(p + '.motiveIds merujuk motivasi tak dikenal: ' + String(motiveId));
          else if (motive.characterId !== entry.characterId) {
            errors.push(p + '.motiveIds motivasi milik karakter lain: ' + String(motiveId));
          }
        }
      }
    }
  });
}

/**
 * B6 (§79.2): observations/beliefs/evidenceLinks/knowledgeFacts
 * opsional — pola emotions. Bila hadir divalidasi ketat lewat satu
 * sumber aturan perception/; observer/owner wajib karakter
 * terdaftar; evidence merujuk belief & observasi yang ada;
 * knowledge fact merujuk belief milik owner yang sama.
 */
function checkPerceptionCollections(state, errors) {
  const characterIds = new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  const observationIds = new Set();
  if (state.observations !== undefined) {
    if (!Array.isArray(state.observations)) {
      errors.push('state.observations harus berupa array bila tersedia');
    } else {
      state.observations.forEach((entry, i) => {
        const p = 'state.observations[' + i + ']';
        const check = validateObservationRecord(entry, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(entry)) {
          if (typeof entry.observerId === 'string' && !characterIds.has(entry.observerId)) {
            errors.push(p + '.observerId harus merujuk karakter yang terdaftar');
          }
          if (observationIds.has(entry.id)) errors.push(p + '.id duplikat: ' + String(entry.id));
          observationIds.add(entry.id);
        }
      });
    }
  }
  const beliefById = new Map();
  if (state.beliefs !== undefined) {
    if (!Array.isArray(state.beliefs)) {
      errors.push('state.beliefs harus berupa array bila tersedia');
    } else {
      state.beliefs.forEach((entry, i) => {
        const p = 'state.beliefs[' + i + ']';
        const check = validateBeliefRecord(entry, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(entry)) {
          if (typeof entry.ownerId === 'string' && !characterIds.has(entry.ownerId)) {
            errors.push(p + '.ownerId harus merujuk karakter yang terdaftar');
          }
          if (beliefById.has(entry.id)) errors.push(p + '.id duplikat: ' + String(entry.id));
          beliefById.set(entry.id, entry);
        }
      });
    }
  }
  if (state.evidenceLinks !== undefined) {
    if (!Array.isArray(state.evidenceLinks)) {
      errors.push('state.evidenceLinks harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.evidenceLinks.forEach((entry, i) => {
        const p = 'state.evidenceLinks[' + i + ']';
        const check = validateEvidenceLink(entry, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(entry)) {
          if (seen.has(entry.id)) errors.push(p + '.id duplikat: ' + String(entry.id));
          seen.add(entry.id);
          if (!beliefById.has(entry.beliefId)) {
            errors.push(p + '.beliefId merujuk belief yang tidak ada: ' + String(entry.beliefId));
          }
          if (state.observations !== undefined && !observationIds.has(entry.observationId)) {
            errors.push(p + '.observationId merujuk observasi yang tidak ada: ' + String(entry.observationId));
          }
        }
      });
    }
  }
  if (state.knowledgeFacts !== undefined) {
    if (!Array.isArray(state.knowledgeFacts)) {
      errors.push('state.knowledgeFacts harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.knowledgeFacts.forEach((entry, i) => {
        const p = 'state.knowledgeFacts[' + i + ']';
        const check = validateKnowledgeFact(entry, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(entry)) {
          if (seen.has(entry.id)) errors.push(p + '.id duplikat: ' + String(entry.id));
          seen.add(entry.id);
          const belief = beliefById.get(entry.beliefId);
          if (!belief) errors.push(p + '.beliefId merujuk belief yang tidak ada: ' + String(entry.beliefId));
          else if (belief.ownerId !== entry.ownerId) {
            errors.push(p + '.ownerId tidak sama dengan owner belief');
          }
        }
      });
    }
  }
}

/**
 * B7a (§80.2): memoryLifecycle/consolidationGroups opsional —
 * metadata TERPISAH dari MemoryRecord immutable. Bila hadir
 * divalidasi ketat lewat satu sumber aturan memory-lifecycle.js;
 * memoryId unik dan (bila memories hadir) merujuk record yang ada.
 */
function checkMemoryLifecycleCollections(state, errors) {
  const memoryById = new Map((Array.isArray(state.memories) ? state.memories : [])
    .filter(m => m && typeof m.id === 'string').map(m => [m.id, m]));
  if (state.memoryLifecycle !== undefined) {
    if (!Array.isArray(state.memoryLifecycle)) {
      errors.push('state.memoryLifecycle harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.memoryLifecycle.forEach((entry, i) => {
        const p = 'state.memoryLifecycle[' + i + ']';
        const check = validateMemoryLifecycleMetadata(entry, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(entry)) {
          if (seen.has(entry.memoryId)) errors.push(p + '.memoryId duplikat: ' + String(entry.memoryId));
          seen.add(entry.memoryId);
          if (state.memories !== undefined && !memoryById.has(entry.memoryId)) {
            errors.push(p + '.memoryId merujuk record yang tidak ada: ' + String(entry.memoryId));
          }
        }
      });
    }
  }
  if (state.consolidationGroups !== undefined) {
    if (!Array.isArray(state.consolidationGroups)) {
      errors.push('state.consolidationGroups harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.consolidationGroups.forEach((entry, i) => {
        const p = 'state.consolidationGroups[' + i + ']';
        const check = validateConsolidationGroup(entry, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(entry)) {
          if (seen.has(entry.id)) errors.push(p + '.id duplikat: ' + String(entry.id));
          seen.add(entry.id);
          if (Array.isArray(state.memories) && Array.isArray(entry.memberMemoryIds)) {
            for (const memberId of entry.memberMemoryIds) {
              const member = memoryById.get(memberId);
              if (!member) errors.push(p + '.memberMemoryIds merujuk record yang tidak ada: ' + String(memberId));
              else if (member.ownerId !== entry.ownerId) {
                errors.push(p + '.memberMemoryIds record milik owner lain: ' + String(memberId));
              }
            }
          }
        }
      });
    }
  }
}

/**
 * B7b (§81.1): goals/plans/planSteps/decisionRecords opsional —
 * absen = domain kognisi belum dipakai (tanpa default sintetis).
 * Bila hadir divalidasi ketat lewat validator modul cognition;
 * ownerId karakter terdaftar, ID unik, parentGoalId/goalId/stepIds
 * merujuk entri yang ada.
 */
function checkCognitionCollections(state, errors, currentTick) {
  const characterIds = new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  const goalIds = new Set();
  if (state.goals !== undefined) {
    if (!Array.isArray(state.goals)) {
      errors.push('state.goals harus berupa array bila tersedia');
    } else {
      state.goals.forEach((goal, i) => {
        const p = 'state.goals[' + i + ']';
        const check = validateGoal(goal, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(goal)) {
          if (typeof goal.id === 'string') {
            if (goalIds.has(goal.id)) errors.push(p + '.id duplikat: ' + goal.id);
            goalIds.add(goal.id);
          }
          if (typeof goal.ownerId === 'string' && !characterIds.has(goal.ownerId)) {
            errors.push(p + '.ownerId harus merujuk karakter yang terdaftar: ' + goal.ownerId);
          }
          if (currentTick !== null && Number.isSafeInteger(goal.createdTick) && goal.createdTick > currentTick) {
            errors.push(p + '.createdTick melebihi tick kini');
          }
        }
      });
      state.goals.forEach((goal, i) => {
        if (isPlainObject(goal) && goal.parentGoalId !== null && goal.parentGoalId !== undefined
          && !goalIds.has(goal.parentGoalId)) {
          errors.push('state.goals[' + i + '].parentGoalId merujuk goal yang tidak ada: ' + String(goal.parentGoalId));
        }
      });
    }
  }
  const planStepIds = new Set();
  const planIds = new Set();
  if (state.plans !== undefined) {
    if (!Array.isArray(state.plans)) {
      errors.push('state.plans harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.plans.forEach((plan, i) => {
        const p = 'state.plans[' + i + ']';
        const check = validatePlan(plan, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(plan)) {
          if (seen.has(plan.id)) errors.push(p + '.id duplikat: ' + String(plan.id));
          seen.add(plan.id);
          if (typeof plan.id === 'string') planIds.add(plan.id);
          if (typeof plan.ownerId === 'string' && !characterIds.has(plan.ownerId)) {
            errors.push(p + '.ownerId harus merujuk karakter yang terdaftar: ' + plan.ownerId);
          }
          if (Array.isArray(state.goals) && !goalIds.has(plan.goalId)) {
            errors.push(p + '.goalId merujuk goal yang tidak ada: ' + String(plan.goalId));
          }
          if (Array.isArray(plan.stepIds)) {
            for (const stepId of plan.stepIds) planStepIds.add(stepId);
          }
        }
      });
    }
  }
  if (state.planSteps !== undefined) {
    if (!Array.isArray(state.planSteps)) {
      errors.push('state.planSteps harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.planSteps.forEach((step, i) => {
        const p = 'state.planSteps[' + i + ']';
        const check = validatePlanStep(step, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(step)) {
          if (seen.has(step.id)) errors.push(p + '.id duplikat: ' + String(step.id));
          seen.add(step.id);
          // Langkah historis hasil replan tetap sah bila milik garis
          // plan yang dikenal (prefix planId#) walau tak lagi dirujuk
          // plan.stepIds kini.
          const historical = typeof step.id === 'string'
            && [...planIds].some(planId => step.id.startsWith(planId + '#'));
          if (Array.isArray(state.plans) && !planStepIds.has(step.id) && !historical) {
            errors.push(p + '.id tidak dirujuk plan mana pun: ' + String(step.id));
          }
        }
      });
    }
  }
  if (state.decisionRecords !== undefined) {
    if (!Array.isArray(state.decisionRecords)) {
      errors.push('state.decisionRecords harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.decisionRecords.forEach((record, i) => {
        const p = 'state.decisionRecords[' + i + ']';
        const check = validateDecisionRecord(record, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(record)) {
          if (seen.has(record.id)) errors.push(p + '.id duplikat: ' + String(record.id));
          seen.add(record.id);
          if (typeof record.ownerId === 'string' && !characterIds.has(record.ownerId)) {
            errors.push(p + '.ownerId harus merujuk karakter yang terdaftar: ' + record.ownerId);
          }
        }
      });
    }
  }
}

/**
 * B8 (§82): maps/occupancies/tileReservations/movements opsional —
 * absen = domain spasial belum dipakai. Bila hadir: peta valid
 * penuh (portal tujuan terdaftar & dalam batas), occupancy pada
 * tile passable dalam kapasitas, satu entitas tepat satu tile,
 * movement.route[routeIndex] == posisi entitas kini.
 */
function checkSpatialCollections(state, errors) {
  const mapById = new Map();
  if (state.maps !== undefined) {
    if (!Array.isArray(state.maps)) {
      errors.push('state.maps harus berupa array bila tersedia');
    } else {
      state.maps.forEach((map, i) => {
        const p = 'state.maps[' + i + ']';
        const check = validateWorldMap(map, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(map) && typeof map.id === 'string') {
          if (mapById.has(map.id)) errors.push(p + '.id duplikat: ' + map.id);
          mapById.set(map.id, map);
        }
      });
      state.maps.forEach((map, i) => {
        if (!isPlainObject(map) || !Array.isArray(map.portals)) return;
        map.portals.forEach((portal, j) => {
          const p = 'state.maps[' + i + '].portals[' + j + ']';
          if (!isPlainObject(portal)) return;
          const destination = mapById.get(portal.toMapId);
          // Tujuan boleh belum dibuat (referensi maju saat atlas
          // dibangun berurutan); bila ada, koordinat wajib dalam batas.
          if (destination && (portal.toX >= destination.width || portal.toY >= destination.height)) {
            errors.push(p + '.toX/toY di luar batas peta tujuan');
          }
        });
      });
    }
  }
  const entityPositions = new Map();
  if (state.occupancies !== undefined) {
    if (!Array.isArray(state.occupancies)) {
      errors.push('state.occupancies harus berupa array bila tersedia');
    } else {
      const seenTiles = new Set();
      state.occupancies.forEach((entry, i) => {
        const p = 'state.occupancies[' + i + ']';
        const check = validateOccupancy(entry, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (!isPlainObject(entry)) return;
        const tileKey = entry.mapId + '|' + entry.x + '|' + entry.y;
        if (seenTiles.has(tileKey)) errors.push(p + ' tile duplikat: ' + tileKey);
        seenTiles.add(tileKey);
        const map = mapById.get(entry.mapId);
        if (!map) {
          errors.push(p + '.mapId merujuk peta yang tidak ada: ' + String(entry.mapId));
          return;
        }
        if (!isInBounds(map, entry.x, entry.y)) {
          errors.push(p + ' di luar batas peta');
          return;
        }
        const tile = getTile(map, entry.x, entry.y);
        if (!tile || !tile.passable) errors.push(p + ' berada pada tile impassable');
        if (tile && Array.isArray(entry.entityIds)) {
          const capacity = tile.occupancyMode === 'exclusive' ? 1 : tile.capacity;
          if (entry.entityIds.length > capacity) {
            errors.push(p + '.entityIds melebihi kapasitas tile (' + capacity + ')');
          }
          for (const entityId of entry.entityIds) {
            if (entityPositions.has(entityId)) {
              errors.push(p + '.entityIds entitas muncul di dua tile: ' + String(entityId));
            } else {
              entityPositions.set(entityId, { mapId: entry.mapId, x: entry.x, y: entry.y });
            }
          }
        }
      });
    }
  }
  if (state.tileReservations !== undefined) {
    if (!Array.isArray(state.tileReservations)) {
      errors.push('state.tileReservations harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.tileReservations.forEach((reservation, i) => {
        const p = 'state.tileReservations[' + i + ']';
        const check = validateTileReservation(reservation, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (!isPlainObject(reservation)) return;
        if (seen.has(reservation.id)) errors.push(p + '.id duplikat: ' + String(reservation.id));
        seen.add(reservation.id);
        const map = mapById.get(reservation.mapId);
        if (!map) errors.push(p + '.mapId merujuk peta yang tidak ada: ' + String(reservation.mapId));
        else if (!isInBounds(map, reservation.x, reservation.y)) errors.push(p + ' reservasi di luar batas peta');
      });
    }
  }
  if (state.movements !== undefined) {
    if (!Array.isArray(state.movements)) {
      errors.push('state.movements harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.movements.forEach((movement, i) => {
        const p = 'state.movements[' + i + ']';
        const check = validateMovement(movement, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (!isPlainObject(movement)) return;
        if (seen.has(movement.id)) errors.push(p + '.id duplikat: ' + String(movement.id));
        seen.add(movement.id);
        const map = mapById.get(movement.mapId);
        if (!map) {
          errors.push(p + '.mapId merujuk peta yang tidak ada: ' + String(movement.mapId));
          return;
        }
        if (Array.isArray(movement.route)) {
          movement.route.forEach((c, j) => {
            if (isPlainObject(c) && !isInBounds(map, c.x, c.y)) {
              errors.push(p + '.route[' + j + '] di luar batas peta');
            }
          });
        }
        const position = entityPositions.get(movement.entityId);
        const current = Array.isArray(movement.route) ? movement.route[movement.routeIndex] : null;
        if (!position) {
          errors.push(p + '.entityId tidak memiliki occupancy: ' + String(movement.entityId));
        } else if (current && (movement.status === 'active' || movement.status === 'blocked')
          && (position.mapId !== movement.mapId
            || position.x !== current.x || position.y !== current.y)) {
          // Movement terminal adalah catatan historis — posisi entitas
          // kini boleh sudah melampauinya lewat gerakan berikutnya.
          errors.push(p + ' posisi entitas tidak sama dengan route[routeIndex]');
        }
      });
    }
  }
}

/**
 * B9 (§83.1): actionInstances/actionReservations opsional —
 * validasi ketat modul action, actorId karakter terdaftar,
 * reservasi menunjuk instance yang ada.
 */
function checkActionCollections(state, errors) {
  const characterIds = new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  const instanceIds = new Set();
  if (state.actionInstances !== undefined) {
    if (!Array.isArray(state.actionInstances)) {
      errors.push('state.actionInstances harus berupa array bila tersedia');
    } else {
      state.actionInstances.forEach((instance, i) => {
        const p = 'state.actionInstances[' + i + ']';
        const check = validateActionInstance(instance, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(instance)) {
          if (typeof instance.id === 'string') {
            if (instanceIds.has(instance.id)) errors.push(p + '.id duplikat: ' + instance.id);
            instanceIds.add(instance.id);
          }
          if (typeof instance.actorId === 'string' && !characterIds.has(instance.actorId)) {
            errors.push(p + '.actorId harus merujuk karakter yang terdaftar: ' + instance.actorId);
          }
        }
      });
    }
  }
  if (state.actionReservations !== undefined) {
    if (!Array.isArray(state.actionReservations)) {
      errors.push('state.actionReservations harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.actionReservations.forEach((reservation, i) => {
        const p = 'state.actionReservations[' + i + ']';
        const check = validateActionReservation(reservation, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(reservation)) {
          if (seen.has(reservation.id)) errors.push(p + '.id duplikat: ' + String(reservation.id));
          seen.add(reservation.id);
          if (Array.isArray(state.actionInstances) && !instanceIds.has(reservation.actionInstanceId)) {
            errors.push(p + '.actionInstanceId merujuk instance yang tidak ada: ' + String(reservation.actionInstanceId));
          }
        }
      });
    }
  }
}

/**
 * B10 Society (§84): collections sosial opsional — validasi modul
 * society; relasi/group merujuk karakter terdaftar; pasangan relasi
 * unik; leader anggota (di dalam validateGroup).
 */
function checkSocietyCollections(state, errors) {
  const characterIds = new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  if (state.relationships !== undefined) {
    if (!Array.isArray(state.relationships)) {
      errors.push('state.relationships harus berupa array bila tersedia');
    } else {
      const seenIds = new Set();
      const seenPairs = new Set();
      state.relationships.forEach((entry, i) => {
        const p = 'state.relationships[' + i + ']';
        const check = validateRelationship(entry, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(entry)) {
          if (seenIds.has(entry.id)) errors.push(p + '.id duplikat: ' + String(entry.id));
          seenIds.add(entry.id);
          const pair = entry.fromCharacterId + '->' + entry.toCharacterId;
          if (seenPairs.has(pair)) errors.push(p + ' pasangan terarah duplikat: ' + pair);
          seenPairs.add(pair);
          if (!characterIds.has(entry.fromCharacterId)) errors.push(p + '.fromCharacterId tidak terdaftar');
          if (!characterIds.has(entry.toCharacterId)) errors.push(p + '.toCharacterId tidak terdaftar');
        }
      });
    }
  }
  const groupIds = new Set();
  if (state.groups !== undefined) {
    if (!Array.isArray(state.groups)) {
      errors.push('state.groups harus berupa array bila tersedia');
    } else {
      state.groups.forEach((group, i) => {
        const p = 'state.groups[' + i + ']';
        const check = validateGroup(group, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(group)) {
          if (groupIds.has(group.id)) errors.push(p + '.id duplikat: ' + String(group.id));
          groupIds.add(group.id);
          if (Array.isArray(group.memberIds)) {
            for (const memberId of group.memberIds) {
              if (!characterIds.has(memberId)) errors.push(p + '.memberIds tidak terdaftar: ' + String(memberId));
            }
          }
        }
      });
    }
  }
  if (state.groupRoles !== undefined) {
    if (!Array.isArray(state.groupRoles)) {
      errors.push('state.groupRoles harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.groupRoles.forEach((role, i) => {
        const p = 'state.groupRoles[' + i + ']';
        const check = validateGroupRole(role, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(role)) {
          if (seen.has(role.id)) errors.push(p + '.id duplikat: ' + String(role.id));
          seen.add(role.id);
          if (Array.isArray(state.groups) && !groupIds.has(role.groupId)) {
            errors.push(p + '.groupId merujuk grup yang tidak ada');
          }
        }
      });
    }
  }
  const decisionIds = new Set();
  if (state.groupDecisions !== undefined) {
    if (!Array.isArray(state.groupDecisions)) {
      errors.push('state.groupDecisions harus berupa array bila tersedia');
    } else {
      state.groupDecisions.forEach((decision, i) => {
        const p = 'state.groupDecisions[' + i + ']';
        const check = validateGroupDecision(decision, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(decision)) {
          if (decisionIds.has(decision.id)) errors.push(p + '.id duplikat: ' + String(decision.id));
          decisionIds.add(decision.id);
          if (Array.isArray(state.groups) && !groupIds.has(decision.groupId)) {
            errors.push(p + '.groupId merujuk grup yang tidak ada');
          }
        }
      });
    }
  }
  if (state.groupVotes !== undefined) {
    if (!Array.isArray(state.groupVotes)) {
      errors.push('state.groupVotes harus berupa array bila tersedia');
    } else {
      state.groupVotes.forEach((vote, i) => {
        const p = 'state.groupVotes[' + i + ']';
        const check = validateGroupVote(vote, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(vote) && Array.isArray(state.groupDecisions) && !decisionIds.has(vote.decisionId)) {
          errors.push(p + '.decisionId merujuk keputusan yang tidak ada');
        }
      });
    }
  }
  const simpleChecks = [
    ['norms', validateNorm, 'groupId'],
    ['normViolations', validateNormViolation, 'groupId'],
    ['politicalClaims', validatePoliticalClaim, 'groupId'],
    ['politicalCrises', validatePoliticalCrisis, 'groupId'],
  ];
  for (const [field, validator, groupField] of simpleChecks) {
    if (state[field] === undefined) continue;
    if (!Array.isArray(state[field])) {
      errors.push('state.' + field + ' harus berupa array bila tersedia');
      continue;
    }
    const seen = new Set();
    state[field].forEach((entry, i) => {
      const p = 'state.' + field + '[' + i + ']';
      const check = validator(entry, p);
      for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
      if (isPlainObject(entry)) {
        if (seen.has(entry.id)) errors.push(p + '.id duplikat: ' + String(entry.id));
        seen.add(entry.id);
        if (Array.isArray(state.groups) && !groupIds.has(entry[groupField])) {
          errors.push(p + '.' + groupField + ' merujuk grup yang tidak ada');
        }
      }
    });
  }
}

/**
 * B10 Economy (§85): akun/ledger/inventory/jobs/produksi/trade
 * opsional — validator modul economy; posting berjumlah nol;
 * reservasi menunjuk stack; job menunjuk akun employer.
 */
function checkEconomyCollections(state, errors) {
  const accountIds = new Set();
  if (state.ledgerAccounts !== undefined) {
    if (!Array.isArray(state.ledgerAccounts)) {
      errors.push('state.ledgerAccounts harus berupa array bila tersedia');
    } else {
      state.ledgerAccounts.forEach((account, i) => {
        const p = 'state.ledgerAccounts[' + i + ']';
        const check = validateAccount(account, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(account)) {
          if (accountIds.has(account.accountId)) errors.push(p + '.accountId duplikat: ' + String(account.accountId));
          accountIds.add(account.accountId);
        }
      });
    }
  }
  if (state.ledgerTransactions !== undefined) {
    if (!Array.isArray(state.ledgerTransactions)) {
      errors.push('state.ledgerTransactions harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.ledgerTransactions.forEach((transaction, i) => {
        const p = 'state.ledgerTransactions[' + i + ']';
        const check = validateLedgerTransaction(transaction, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(transaction)) {
          if (seen.has(transaction.id)) errors.push(p + '.id duplikat: ' + String(transaction.id));
          seen.add(transaction.id);
        }
      });
    }
  }
  const stackIds = new Set();
  if (state.inventoryStacks !== undefined) {
    if (!Array.isArray(state.inventoryStacks)) {
      errors.push('state.inventoryStacks harus berupa array bila tersedia');
    } else {
      state.inventoryStacks.forEach((stack, i) => {
        const p = 'state.inventoryStacks[' + i + ']';
        const check = validateInventoryStack(stack, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(stack)) {
          if (stackIds.has(stack.inventoryId)) errors.push(p + '.inventoryId duplikat: ' + String(stack.inventoryId));
          stackIds.add(stack.inventoryId);
        }
      });
    }
  }
  if (state.inventoryReservations !== undefined) {
    if (!Array.isArray(state.inventoryReservations)) {
      errors.push('state.inventoryReservations harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.inventoryReservations.forEach((reservation, i) => {
        const p = 'state.inventoryReservations[' + i + ']';
        const check = validateInventoryReservation(reservation, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(reservation)) {
          if (seen.has(reservation.reservationId)) errors.push(p + '.reservationId duplikat: ' + String(reservation.reservationId));
          seen.add(reservation.reservationId);
          if (Array.isArray(state.inventoryStacks) && !stackIds.has(reservation.inventoryId)) {
            errors.push(p + '.inventoryId merujuk stack yang tidak ada');
          }
        }
      });
    }
  }
  if (state.jobs !== undefined) {
    if (!Array.isArray(state.jobs)) {
      errors.push('state.jobs harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.jobs.forEach((job, i) => {
        const p = 'state.jobs[' + i + ']';
        const check = validateJob(job, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(job)) {
          if (seen.has(job.jobId)) errors.push(p + '.jobId duplikat: ' + String(job.jobId));
          seen.add(job.jobId);
          if (Array.isArray(state.ledgerAccounts) && !accountIds.has(job.employerAccountId)) {
            errors.push(p + '.employerAccountId merujuk akun yang tidak ada');
          }
        }
      });
    }
  }
  if (state.productions !== undefined) {
    if (!Array.isArray(state.productions)) {
      errors.push('state.productions harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.productions.forEach((production, i) => {
        const p = 'state.productions[' + i + ']';
        const check = validateProduction(production, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(production)) {
          if (seen.has(production.id)) errors.push(p + '.id duplikat: ' + String(production.id));
          seen.add(production.id);
        }
      });
    }
  }
  if (state.tradeOffers !== undefined) {
    if (!Array.isArray(state.tradeOffers)) {
      errors.push('state.tradeOffers harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.tradeOffers.forEach((offer, i) => {
        const p = 'state.tradeOffers[' + i + ']';
        const check = validateTradeOffer(offer, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(offer)) {
          if (seen.has(offer.id)) errors.push(p + '.id duplikat: ' + String(offer.id));
          seen.add(offer.id);
        }
      });
    }
  }
}

/** B10 Ecology (§86): weatherStates/resourceNodes/habitats opsional. */
function checkEcologyCollections(state, errors) {
  if (state.weatherStates !== undefined) {
    if (!Array.isArray(state.weatherStates)) {
      errors.push('state.weatherStates harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.weatherStates.forEach((weather, i) => {
        const p = 'state.weatherStates[' + i + ']';
        const check = validateWeatherState(weather, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(weather)) {
          if (seen.has(weather.regionId)) errors.push(p + '.regionId duplikat: ' + String(weather.regionId));
          seen.add(weather.regionId);
        }
      });
    }
  }
  const simpleChecks = [
    ['resourceNodes', validateResourceNode],
    ['habitats', validateHabitat],
  ];
  for (const [field, validator] of simpleChecks) {
    if (state[field] === undefined) continue;
    if (!Array.isArray(state[field])) {
      errors.push('state.' + field + ' harus berupa array bila tersedia');
      continue;
    }
    const seen = new Set();
    state[field].forEach((entry, i) => {
      const p = 'state.' + field + '[' + i + ']';
      const check = validator(entry, p);
      for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
      if (isPlainObject(entry)) {
        if (seen.has(entry.id)) errors.push(p + '.id duplikat: ' + String(entry.id));
        seen.add(entry.id);
      }
    });
  }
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
/**
 * B11: collections Conflict/War/Quest/Narrative/Player/AI opsional —
 * absen = domain belum dipakai (snapshot lama utuh). Rujukan silang:
 * peserta konflik & aktor crime karakter terdaftar; participant
 * merujuk kasus & peserta; resolusi merujuk kasus; instance quest
 * pemiliknya karakter atau group; narrative text & flag merujuk
 * event ter-commit; record intent pemain unik per intentId dengan
 * inputSeq accepted strictly increasing per player (record rejected
 * adalah dokumentasi percobaan termasuk out-of-order — dikecualikan
 * dari monotonisitas agar pencatatan penolakan tidak melanggar
 * validator-nya sendiri); record AI unik per requestId.
 */
function checkB11Collections(state, errors) {
  const characterIds = new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  const groupIds = new Set((Array.isArray(state.groups) ? state.groups : [])
    .map(x => x && x.id).filter(x => typeof x === 'string'));
  const eventIds = new Set((Array.isArray(state.eventLog) ? state.eventLog : [])
    .map(x => x && x.id).filter(x => typeof x === 'string'));
  const simple = (field, validator, idOf) => {
    if (state[field] === undefined) return;
    if (!Array.isArray(state[field])) {
      errors.push('state.' + field + ' harus berupa array bila tersedia');
      return;
    }
    const seen = new Set();
    state[field].forEach((entry, i) => {
      const p = 'state.' + field + '[' + i + ']';
      const check = validator(entry, p);
      for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
      if (isPlainObject(entry)) {
        const id = idOf(entry);
        if (id !== null && id !== undefined) {
          if (seen.has(id)) errors.push(p + ' duplikat: ' + String(id));
          seen.add(id);
        }
      }
    });
  };
  simple('wars', validateWarState, w => w.id);
  simple('crimeRecords', validateCrimeRecord, c => c.id);
  simple('conflictResolutions', validateConflictResolution, r => r.id);
  simple('worldFlags', validateWorldFlag, f => f.flagId);
  simple('narrativeTexts', validateNarrativeText, t => t.id);
  simple('aiResponseRecords', validateAIResponseRecord, r => r.requestId);

  const conflictById = new Map();
  if (state.conflictCases !== undefined) {
    if (!Array.isArray(state.conflictCases)) {
      errors.push('state.conflictCases harus berupa array bila tersedia');
    } else {
      state.conflictCases.forEach((entry, i) => {
        const p = 'state.conflictCases[' + i + ']';
        const check = validateConflictCase(entry, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(entry)) {
          if (conflictById.has(entry.id)) errors.push(p + '.id duplikat: ' + String(entry.id));
          conflictById.set(entry.id, entry);
          if (Array.isArray(entry.participantIds)) {
            entry.participantIds.forEach(pid => {
              if (!characterIds.has(pid)) errors.push(p + '.participantIds tidak terdaftar sebagai karakter: ' + String(pid));
            });
          }
        }
      });
    }
  }
  const resolutionIds = new Set((Array.isArray(state.conflictResolutions) ? state.conflictResolutions : [])
    .map(r => r && r.id).filter(x => typeof x === 'string'));
  for (const entry of conflictById.values()) {
    if (entry.resolutionId !== null && entry.resolutionId !== undefined && !resolutionIds.has(entry.resolutionId)) {
      errors.push('state.conflictCases.resolutionId tidak merujuk resolusi terdaftar: ' + String(entry.resolutionId));
    }
  }
  if (state.conflictParticipants !== undefined) {
    if (!Array.isArray(state.conflictParticipants)) {
      errors.push('state.conflictParticipants harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.conflictParticipants.forEach((entry, i) => {
        const p = 'state.conflictParticipants[' + i + ']';
        const check = validateConflictParticipant(entry, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(entry)) {
          const key = entry.conflictId + '|' + entry.entityId;
          if (seen.has(key)) errors.push(p + ' duplikat (conflictId, entityId): ' + key);
          seen.add(key);
          const owner = conflictById.get(entry.conflictId);
          if (!owner) errors.push(p + '.conflictId tidak merujuk kasus terdaftar: ' + String(entry.conflictId));
          else if (Array.isArray(owner.participantIds) && !owner.participantIds.includes(entry.entityId)) {
            errors.push(p + '.entityId bukan peserta kasus: ' + String(entry.entityId));
          }
        }
      });
    }
  }
  if (Array.isArray(state.crimeRecords)) {
    state.crimeRecords.forEach((entry, i) => {
      if (isPlainObject(entry) && !characterIds.has(entry.actorId)) {
        errors.push('state.crimeRecords[' + i + '].actorId tidak terdaftar sebagai karakter: ' + String(entry.actorId));
      }
    });
  }
  const definitionByKey = new Map();
  if (state.questDefinitions !== undefined) {
    if (!Array.isArray(state.questDefinitions)) {
      errors.push('state.questDefinitions harus berupa array bila tersedia');
    } else {
      state.questDefinitions.forEach((entry, i) => {
        const p = 'state.questDefinitions[' + i + ']';
        const check = validateQuestDefinition(entry, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(entry)) {
          const key = entry.questId + '@' + entry.version;
          if (definitionByKey.has(key)) errors.push(p + ' duplikat (questId, version): ' + key);
          definitionByKey.set(key, entry);
        }
      });
    }
  }
  if (state.questInstances !== undefined) {
    if (!Array.isArray(state.questInstances)) {
      errors.push('state.questInstances harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      state.questInstances.forEach((entry, i) => {
        const p = 'state.questInstances[' + i + ']';
        const check = validateQuestInstance(entry, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(entry)) {
          if (seen.has(entry.id)) errors.push(p + '.id duplikat: ' + String(entry.id));
          seen.add(entry.id);
          if (!characterIds.has(entry.ownerRef) && !groupIds.has(entry.ownerRef)) {
            errors.push(p + '.ownerRef bukan karakter/group terdaftar: ' + String(entry.ownerRef));
          }
          const definition = definitionByKey.get(entry.questId + '@' + entry.questVersion);
          if (definition && Array.isArray(entry.objectiveStates) && Array.isArray(definition.objectives)) {
            const wanted = new Set(definition.objectives.map(o => o.objectiveId));
            const got = new Set(entry.objectiveStates.map(s => s && s.objectiveId));
            if (wanted.size !== got.size || [...wanted].some(id => !got.has(id))) {
              errors.push(p + '.objectiveStates tidak cocok dengan objectives definisi ' + entry.questId);
            }
          }
        }
      });
    }
  }
  if (Array.isArray(state.narrativeTexts)) {
    state.narrativeTexts.forEach((entry, i) => {
      if (isPlainObject(entry) && !eventIds.has(entry.sourceEventId)) {
        errors.push('state.narrativeTexts[' + i + '].sourceEventId tidak ada di eventLog: ' + String(entry.sourceEventId));
      }
    });
  }
  if (state.playerIntentRecords !== undefined) {
    if (!Array.isArray(state.playerIntentRecords)) {
      errors.push('state.playerIntentRecords harus berupa array bila tersedia');
    } else {
      const seen = new Set();
      const lastAcceptedSeq = new Map();
      state.playerIntentRecords.forEach((entry, i) => {
        const p = 'state.playerIntentRecords[' + i + ']';
        const check = validatePlayerIntentRecord(entry, p);
        for (const e of check.errors) errors.push(e.path + ' (' + e.expected + ')');
        if (isPlainObject(entry)) {
          if (seen.has(entry.intentId)) errors.push(p + '.intentId duplikat: ' + String(entry.intentId));
          seen.add(entry.intentId);
          if (entry.status === 'accepted') {
            const last = lastAcceptedSeq.get(entry.playerId) ?? 0;
            if (!(entry.inputSeq > last)) {
              errors.push(p + '.inputSeq accepted wajib strictly increasing per player (' + String(entry.playerId) + ')');
            }
            lastAcceptedSeq.set(entry.playerId, entry.inputSeq);
          }
        }
      });
    }
  }
}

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
  // B4: lifeStatesV2/legacyInventories opsional — absen = domain V2 belum dipakai.
  if (state.lifeStatesV2 !== undefined) checkLifeStatesV2(state.lifeStatesV2, state, errors, memoryCurrentTick);
  if (state.legacyInventories !== undefined) checkLegacyInventories(state.legacyInventories, state, errors);
  // B5: motivations/internalConflicts opsional — absen = domain psikologi belum dipakai.
  if (state.motivations !== undefined) checkMotivations(state.motivations, state, errors);
  if (state.internalConflicts !== undefined) checkInternalConflicts(state.internalConflicts, state, errors);
  // B6: collections persepsi opsional — absen = domain persepsi belum dipakai.
  checkPerceptionCollections(state, errors);
  // B7a: lifecycle metadata opsional — absen = belum ada capture lifecycle.
  checkMemoryLifecycleCollections(state, errors);
  // B7b: collections kognisi opsional — absen = domain kognisi belum dipakai.
  checkCognitionCollections(state, errors, memoryCurrentTick);
  // B8: collections spasial opsional — absen = domain spasial belum dipakai.
  checkSpatialCollections(state, errors);
  // B9: collections aksi opsional — absen = domain aksi belum dipakai.
  checkActionCollections(state, errors);
  // B10: Society/Economy/Ecology opsional — absen = domain belum dipakai.
  checkSocietyCollections(state, errors);
  checkEconomyCollections(state, errors);
  checkEcologyCollections(state, errors);
  // B11: Conflict/War/Quest/Player/AI opsional — absen = domain belum dipakai.
  checkB11Collections(state, errors);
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
