// True Event Replay (M0.1.2 §semantik replay) — SENGAJA berbeda dari
// restore-and-continue:
//
// - RESTORE-AND-CONTINUE: muat snapshot (state + posisi RNG) lalu lanjutkan
//   simulasi dengan transaksi BARU. Nama eksplisitnya: WorldManager.restore /
//   WorldManager.restoreAndContinue / loadSnapshot. Ini BUKAN replay: tidak ada
//   event lama yang diterapkan ulang; kelanjutannya bergantung pada rngState
//   yang disimpan di snapshot.
// - TRUE EVENT REPLAY (file ini): mulai dari snapshot awal, lalu terapkan ulang
//   daftar event yang SUDAH TERCATAT satu per satu lewat registry reducer.
//   Event yang tidak punya reducer pendukung dilaporkan REPLAY_UNSUPPORTED —
//   engine tidak berpura-pura bisa me-replay event yang nilai mutasinya tidak
//   persisten (mis. RNG_DRAW: nilai draw tidak disimpan di payload, dan mutator
//   arbitrer tidak disimpan sehingga tidak dapat dijalankan ulang).
//
// replayEvents TIDAK memanggil dispatch(): tidak menerbitkan apa pun ke bus
// eksternal, tidak mengonsumsi/mengubah RNG manager mana pun, dan tidak
// mengeksekusi mutator arbitrer. Registry default mendukung TIME_ADVANCED
// (dapat direduksi dari payload), LOCATIONS_CREATED, dan
// NPC_POPULATION_CREATED (M2.1: dari payload persisten lengkap). Reducer
// kustom dapat ditambahkan lewat options.reducers.
import { WorldClock } from './world-clock.js';
import { TransactionManager } from './transaction-manager.js';
import { validateSnapshot, validateWorldState } from './state-validator.js';
import { validatePersonalityEntry } from '../character/personality.js';
import { validateEmotionEntry, applyEmotionMigration, isPreEmotionSnapshot } from '../character/emotion.js';
import { validateMemoryRecord, validateWorkingMemoryIds, createMemoryId } from '../character/memory.js';
import {
  applyMemoryStoredToDraft,
  applyWorkingMemoryToDraft,
  WORKING_MEMORY_UPDATE_FIELDS,
} from '../character/memory-simulation.js';
import {
  EMOTION_STIMULUS_PAYLOAD_FIELDS,
  applyEmotionStimulusToDraft,
  computeDecayedEmotion,
} from '../character/emotion-simulation.js';
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import {
  scheduledTaskScheduledReducer,
  scheduledTaskCancelledReducer,
  scheduledTaskRescheduledReducer,
  scheduledTaskCompletedReducer,
} from './global-scheduler.js';
import {
  needDriftAppliedReducer,
  needThresholdCrossedReducer,
  healthChangedReducer,
  characterIncapacitatedReducer,
  characterDiedReducer,
  lifecycleAdvancedReducer,
} from '../character/biology-simulation.js';
import { lifeStateMigratedReducer } from '../character/life-state-migration.js';
import {
  motivationCreatedReducer,
  motivationUpdatedReducer,
  motivationExpiredReducer,
} from '../psychology/motivation.js';
import {
  internalConflictCreatedReducer,
  internalConflictResolvedReducer,
} from '../psychology/internal-conflict.js';
import { observationRecordedReducer } from '../perception/observation.js';
import {
  beliefCreatedReducer,
  beliefEvidenceAddedReducer,
  beliefDisputedReducer,
  beliefRetractedReducer,
  knowledgeAcquiredReducer,
} from '../perception/belief.js';
import {
  memoryCapturedReducer,
  memoryReinforcedReducer,
  memoryArchivedReducer,
  memoryConsolidatedReducer,
} from '../character/memory-lifecycle.js';
import {
  goalCreatedReducer,
  goalUpdatedReducer,
  goalCompletedReducer,
  goalFailedReducer,
  goalCancelledReducer,
} from '../cognition/goal.js';
import { decisionRecordedReducer } from '../cognition/decision.js';
import {
  planCreatedReducer,
  planActivatedReducer,
  planStepStartedReducer,
  planStepCompletedReducer,
  planStepFailedReducer,
  planBlockedReducer,
  planReplannedReducer,
} from '../cognition/planner.js';
import { mapCreatedReducer, tileUpdatedReducer } from '../spatial/map-schema.js';
import {
  moveReservedReducer,
  tileReservationReleasedReducer,
  tileReservationExpiredReducer,
} from '../spatial/occupancy.js';
import {
  movementStartedReducer,
  movementUpdatedReducer,
  entityMovedReducer,
  moveBlockedReducer,
  portalTraversedReducer,
} from '../spatial/movement.js';
import {
  actionProposedReducer,
  actionProgressReducer,
} from '../action/action-instance.js';
import {
  actionStartedReducer,
  actionCompletedReducer,
  actionFailedReducer,
  actionInterruptedReducer,
  actionRejectedReducer,
} from '../action/action-resolver.js';
import { relationshipUpdatedReducer } from '../society/relationship.js';
import {
  groupCreatedReducer,
  groupDissolvedReducer,
  memberJoinedReducer,
  memberLeftReducer,
  memberRemovedReducer,
  roleAssignedReducer,
} from '../society/group.js';
import {
  groupDecisionProposedReducer,
  voteCastReducer,
  groupDecisionResolvedReducer,
  normCreatedReducer,
  normViolationRecordedReducer,
  politicalClaimOpenedReducer,
  politicalClaimUpdatedReducer,
  politicalCrisisOpenedReducer,
} from '../society/governance.js';
import {
  accountCreatedReducer,
  ledgerPostedReducer,
} from '../economy/ledger.js';
import {
  inventoryStackCreatedReducer,
  inventoryReservedReducer,
  inventoryReleasedReducer,
  inventoryConsumedReducer,
} from '../economy/inventory.js';
import {
  jobCreatedReducer,
  jobAccruedReducer,
  jobEndedReducer,
  payrollPostedReducer,
} from '../economy/jobs.js';
import {
  productionStartedReducer,
  productionCompletedReducer,
  productionCancelledReducer,
} from '../economy/production.js';
import {
  tradeOfferCreatedReducer,
  tradeAcceptedReducer,
  tradeExpiredReducer,
} from '../economy/trade.js';
import { weatherChangedReducer } from '../ecology/weather.js';
import {
  resourceNodeCreatedReducer,
  resourceHarvestedReducer,
  resourceRegeneratedReducer,
  resourceDepletedReducer,
  habitatCreatedReducer,
  habitatStressChangedReducer,
} from '../ecology/resources.js';
import {
  conflictProposedReducer,
  conflictOpenedReducer,
  conflictPausedReducer,
  conflictResolvedReducer,
  conflictAbortedReducer,
  conflictIntentRecordedReducer,
  crimeRecordedReducer,
  crimeValidatedReducer,
  crimeDismissedReducer,
} from '../conflict/conflict.js';
import {
  warDeclaredReducer,
  warActivatedReducer,
  ceasefireAcceptedReducer,
  warEndedReducer,
} from '../conflict/war.js';
import {
  questDefinitionRegisteredReducer,
  questOfferedReducer,
  questAcceptedReducer,
  questObjectiveUpdatedReducer,
  questCompletedReducer,
  questFailedReducer,
  questAbandonedReducer,
  questRewardClaimedReducer,
} from '../quest/quest.js';
import {
  worldFlagChangedReducer,
  narrativeTextRecordedReducer,
} from '../quest/narrative-state.js';
import {
  playerIntentRecordedReducer,
  playerIntentRejectedReducer,
} from '../player/player-engine.js';
import {
  aiResponseRecordedReducer,
  aiProposalRecordedReducer,
} from '../ai/ai-gateway.js';
import { computeHash } from '../shared/utilities/hash.js';

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function failure(applied, state, firstFailure) {
  return {
    ok: false,
    applied,
    state,
    finalHash: state ? computeHash(state) : null,
    firstFailure,
    firstDifference: null,
  };
}

/** Reducer bawaan TIME_ADVANCED: currentTime := payload.toTime (wajib == timestamp event). */
export function timeAdvancedReducer(draft, event, ctx) {
  const clock = ctx && ctx.clock;
  const payload = event.payload;
  if (!isObject(payload) || !isObject(payload.toTime)) {
    throw new Error('TIME_ADVANCED: payload.toTime wajib berupa objek WorldTime');
  }
  if (!clock.isValidTime(payload.toTime) || !clock.isValidTime(event.timestamp)) {
    throw new Error('TIME_ADVANCED: payload.toTime/timestamp tidak valid menurut kalender ruleset');
  }
  const targetTick = clock.tickOf(payload.toTime);
  if (targetTick !== clock.tickOf(event.timestamp)) {
    throw new Error('TIME_ADVANCED: payload.toTime tidak cocok dengan timestamp event');
  }
  const currentTick = clock.tickOf(draft.currentTime);
  if (targetTick <= currentTick) {
    throw new Error('TIME_ADVANCED: waktu target (' + targetTick + ') tidak maju dari waktu saat ini (' + currentTick + ')');
  }
  if (payload.minutes !== undefined && payload.minutes !== targetTick - currentTick) {
    throw new Error('TIME_ADVANCED: payload.minutes (' + String(payload.minutes) + ') tidak cocok dengan selisih toTime-currentTime (' + (targetTick - currentTick) + ')');
  }
  if (payload.fromTime !== undefined) {
    if (!clock.isValidTime(payload.fromTime) || clock.tickOf(payload.fromTime) !== currentTick) {
      throw new Error('TIME_ADVANCED: payload.fromTime tidak cocok dengan waktu saat ini');
    }
  }
  draft.currentTime = clock.fromTick(targetTick);

  // M1.1: accelerated life-simulation events carry committed NPC outcomes.
  // These optional patches make a TIME_ADVANCED event replayable from a
  // snapshot taken after the population was created. Older M0 events are unchanged.
  if (payload.lifeStatesAfter !== undefined) {
    if (!Array.isArray(payload.lifeStatesAfter)) throw new Error('TIME_ADVANCED: lifeStatesAfter harus array');
    draft.lifeStates = canonicalClone(payload.lifeStatesAfter);
  }
  if (payload.characterAgeUpdates !== undefined) {
    if (!Array.isArray(payload.characterAgeUpdates)) throw new Error('TIME_ADVANCED: characterAgeUpdates harus array');
    const byId = new Map(draft.characters.map(character => [character.identity && character.identity.id, character]));
    for (const update of payload.characterAgeUpdates) {
      if (!isObject(update) || typeof update.characterId !== 'string'
        || !Number.isInteger(update.ageTicks) || update.ageTicks < 0
        || !Number.isInteger(update.lastUpdatedTick) || update.lastUpdatedTick < 0) {
        throw new Error('TIME_ADVANCED: characterAgeUpdates berisi record tidak valid');
      }
      const character = byId.get(update.characterId);
      if (!character) throw new Error('TIME_ADVANCED: karakter tidak ditemukan untuk update usia: ' + update.characterId);
      character.biological.ageTicks = update.ageTicks;
      character.lifecycle.lastUpdatedTick = update.lastUpdatedTick;
    }
  }
}

export const DEFAULT_REPLAY_REDUCERS = Object.freeze({
  TIME_ADVANCED: timeAdvancedReducer,
  LOCATIONS_CREATED: locationsCreatedReducer,
  NPC_POPULATION_CREATED: npcPopulationCreatedReducer,
  EMOTION_STIMULUS_APPLIED: emotionStimulusAppliedReducer,
  EMOTION_DECAY_APPLIED: emotionDecayAppliedReducer,
  MEMORY_STORED: memoryStoredReducer,
  WORKING_MEMORY_UPDATED: workingMemoryUpdatedReducer,
  SCHEDULED_TASK_SCHEDULED: scheduledTaskScheduledReducer,
  SCHEDULED_TASK_CANCELLED: scheduledTaskCancelledReducer,
  SCHEDULED_TASK_RESCHEDULED: scheduledTaskRescheduledReducer,
  SCHEDULED_TASK_COMPLETED: scheduledTaskCompletedReducer,
  NEED_DRIFT_APPLIED: needDriftAppliedReducer,
  NEED_THRESHOLD_CROSSED: needThresholdCrossedReducer,
  HEALTH_CHANGED: healthChangedReducer,
  CHARACTER_INCAPACITATED: characterIncapacitatedReducer,
  CHARACTER_DIED: characterDiedReducer,
  LIFECYCLE_ADVANCED: lifecycleAdvancedReducer,
  LIFE_STATE_MIGRATED: lifeStateMigratedReducer,
  MOTIVATION_CREATED: motivationCreatedReducer,
  MOTIVATION_UPDATED: motivationUpdatedReducer,
  MOTIVATION_EXPIRED: motivationExpiredReducer,
  INTERNAL_CONFLICT_CREATED: internalConflictCreatedReducer,
  INTERNAL_CONFLICT_RESOLVED: internalConflictResolvedReducer,
  OBSERVATION_RECORDED: observationRecordedReducer,
  BELIEF_CREATED: beliefCreatedReducer,
  BELIEF_EVIDENCE_ADDED: beliefEvidenceAddedReducer,
  BELIEF_DISPUTED: beliefDisputedReducer,
  BELIEF_RETRACTED: beliefRetractedReducer,
  KNOWLEDGE_ACQUIRED: knowledgeAcquiredReducer,
  MEMORY_CAPTURED: memoryCapturedReducer,
  MEMORY_REINFORCED: memoryReinforcedReducer,
  MEMORY_ARCHIVED: memoryArchivedReducer,
  MEMORY_CONSOLIDATED: memoryConsolidatedReducer,
  GOAL_CREATED: goalCreatedReducer,
  GOAL_UPDATED: goalUpdatedReducer,
  GOAL_COMPLETED: goalCompletedReducer,
  GOAL_FAILED: goalFailedReducer,
  GOAL_CANCELLED: goalCancelledReducer,
  DECISION_RECORDED: decisionRecordedReducer,
  PLAN_CREATED: planCreatedReducer,
  PLAN_ACTIVATED: planActivatedReducer,
  PLAN_STEP_STARTED: planStepStartedReducer,
  PLAN_STEP_COMPLETED: planStepCompletedReducer,
  PLAN_STEP_FAILED: planStepFailedReducer,
  PLAN_BLOCKED: planBlockedReducer,
  PLAN_REPLANNED: planReplannedReducer,
  MAP_CREATED: mapCreatedReducer,
  TILE_UPDATED: tileUpdatedReducer,
  MOVE_RESERVED: moveReservedReducer,
  TILE_RESERVATION_RELEASED: tileReservationReleasedReducer,
  TILE_RESERVATION_EXPIRED: tileReservationExpiredReducer,
  ENTITY_MOVED: entityMovedReducer,
  MOVE_BLOCKED: moveBlockedReducer,
  PORTAL_TRAVERSED: portalTraversedReducer,
  MOVEMENT_STARTED: movementStartedReducer,
  MOVEMENT_UPDATED: movementUpdatedReducer,
  ACTION_PROPOSED: actionProposedReducer,
  ACTION_REJECTED: actionRejectedReducer,
  ACTION_STARTED: actionStartedReducer,
  ACTION_PROGRESS: actionProgressReducer,
  ACTION_COMPLETED: actionCompletedReducer,
  ACTION_FAILED: actionFailedReducer,
  ACTION_INTERRUPTED: actionInterruptedReducer,
  RELATIONSHIP_UPDATED: relationshipUpdatedReducer,
  GROUP_CREATED: groupCreatedReducer,
  GROUP_DISSOLVED: groupDissolvedReducer,
  MEMBER_JOINED: memberJoinedReducer,
  MEMBER_LEFT: memberLeftReducer,
  MEMBER_REMOVED: memberRemovedReducer,
  ROLE_ASSIGNED: roleAssignedReducer,
  GROUP_DECISION_PROPOSED: groupDecisionProposedReducer,
  VOTE_CAST: voteCastReducer,
  GROUP_DECISION_RESOLVED: groupDecisionResolvedReducer,
  NORM_CREATED: normCreatedReducer,
  NORM_VIOLATION_RECORDED: normViolationRecordedReducer,
  POLITICAL_CLAIM_OPENED: politicalClaimOpenedReducer,
  POLITICAL_CLAIM_UPDATED: politicalClaimUpdatedReducer,
  POLITICAL_CRISIS_OPENED: politicalCrisisOpenedReducer,
  ACCOUNT_CREATED: accountCreatedReducer,
  LEDGER_POSTED: ledgerPostedReducer,
  INVENTORY_STACK_CREATED: inventoryStackCreatedReducer,
  INVENTORY_RESERVED: inventoryReservedReducer,
  INVENTORY_RELEASED: inventoryReleasedReducer,
  INVENTORY_CONSUMED: inventoryConsumedReducer,
  JOB_CREATED: jobCreatedReducer,
  JOB_ACCRUED: jobAccruedReducer,
  JOB_ENDED: jobEndedReducer,
  PAYROLL_POSTED: payrollPostedReducer,
  PRODUCTION_STARTED: productionStartedReducer,
  PRODUCTION_COMPLETED: productionCompletedReducer,
  PRODUCTION_CANCELLED: productionCancelledReducer,
  TRADE_OFFER_CREATED: tradeOfferCreatedReducer,
  TRADE_ACCEPTED: tradeAcceptedReducer,
  TRADE_EXPIRED: tradeExpiredReducer,
  WEATHER_CHANGED: weatherChangedReducer,
  RESOURCE_NODE_CREATED: resourceNodeCreatedReducer,
  RESOURCE_HARVESTED: resourceHarvestedReducer,
  RESOURCE_REGENERATED: resourceRegeneratedReducer,
  RESOURCE_DEPLETED: resourceDepletedReducer,
  HABITAT_CREATED: habitatCreatedReducer,
  HABITAT_STRESS_CHANGED: habitatStressChangedReducer,
  CONFLICT_PROPOSED: conflictProposedReducer,
  CONFLICT_OPENED: conflictOpenedReducer,
  CONFLICT_PAUSED: conflictPausedReducer,
  CONFLICT_RESOLVED: conflictResolvedReducer,
  CONFLICT_ABORTED: conflictAbortedReducer,
  CONFLICT_INTENT_RECORDED: conflictIntentRecordedReducer,
  CRIME_RECORDED: crimeRecordedReducer,
  CRIME_VALIDATED: crimeValidatedReducer,
  CRIME_DISMISSED: crimeDismissedReducer,
  WAR_DECLARED: warDeclaredReducer,
  WAR_ACTIVATED: warActivatedReducer,
  CEASEFIRE_ACCEPTED: ceasefireAcceptedReducer,
  WAR_ENDED: warEndedReducer,
  QUEST_DEFINITION_REGISTERED: questDefinitionRegisteredReducer,
  QUEST_OFFERED: questOfferedReducer,
  QUEST_ACCEPTED: questAcceptedReducer,
  QUEST_OBJECTIVE_UPDATED: questObjectiveUpdatedReducer,
  QUEST_COMPLETED: questCompletedReducer,
  QUEST_FAILED: questFailedReducer,
  QUEST_ABANDONED: questAbandonedReducer,
  QUEST_REWARD_CLAIMED: questRewardClaimedReducer,
  WORLD_FLAG_CHANGED: worldFlagChangedReducer,
  NARRATIVE_TEXT_RECORDED: narrativeTextRecordedReducer,
  PLAYER_INTENT_RECORDED: playerIntentRecordedReducer,
  PLAYER_INTENT_REJECTED: playerIntentRejectedReducer,
  AI_RESPONSE_RECORDED: aiResponseRecordedReducer,
  AI_PROPOSAL_RECORDED: aiProposalRecordedReducer,
});

/**
 * M2.1 replay LOCATIONS_CREATED dari payload persisten (objek lokasi lengkap,
 * ditambahkan M2.1). Event lama yang hanya membawa locationIds TIDAK dapat
 * direkonstruksi secara jujur (nama/kind/capacity tidak tercatat) → gagal
 * eksplisit, bukan mengarang nilai.
 */
export function locationsCreatedReducer(draft, event) {
  const payload = event.payload;
  if (!isObject(payload) || !Array.isArray(payload.locations) || payload.locations.length === 0) {
    throw new Error('LOCATIONS_CREATED: payload.locations (objek lokasi lengkap) wajib array tidak kosong untuk replay');
  }
  const known = new Set(draft.locations.map(x => x && x.id));
  for (const location of payload.locations) {
    if (!isObject(location) || typeof location.id !== 'string' || !location.id) {
      throw new Error('LOCATIONS_CREATED: lokasi dalam payload tidak valid');
    }
    if (known.has(location.id)) throw new Error('LOCATIONS_CREATED: lokasi duplikat saat replay: ' + location.id);
    known.add(location.id);
    draft.locations.push(canonicalClone(location));
  }
}

/**
 * M2.1.1 replay NPC_POPULATION_CREATED — integrity-hardened.
 *
 * Ketentuan replay untuk event populasi:
 * - payload.characters, payload.lifeStates, payload.personalities WAJIB
 *   tersedia sebagai array tidak kosong dengan jumlah entri yang sama.
 *   Personality TIDAK PERNAH dikarang/di-default-kan di sini: event historis
 *   yang payload-nya tidak lengkap gagal eksplisit (kebijakan replay lama).
 *   Default netral hanya berlaku lewat migrasi SNAPSHOT dan API baca.
 * - Bijeksi lengkap: setiap karakter dalam payload memiliki tepat satu
 *   CharacterState, tepat satu LifeState, dan tepat satu Personality entry;
 *   tidak ada entri yatim/duplikat; ID tidak boleh sudah ada di state.
 * - Konsistensi event: payload.count (bila ada) == jumlah karakter;
 *   payload.characterIds (bila ada) == daftar ID payload sesuai urutan;
 *   event.targetIds == daftar ID tersebut.
 * - Trait personality divalidasi penuh via validatePersonalityEntry
 *   (lima trait integer 0..100, field bermasalah ditunjuk di pesan error).
 * - ATOMIK: seluruh payload divalidasi SEBELUM draft diubah. Satu kesalahan
 *   → throw dengan kode jelas dan draft tidak disentuh sama sekali.
 * - M2.2.1 (aditif, kompatibel): payload.emotions HANYA diterapkan bila ada.
 *   Event historis pra-M2.2.0 tanpa field emotions direplay persis seperti
 *   kebijakan M2.1.1 — reducer TIDAK mengarang emosi saat replay dan TIDAK
 *   mengasumsikan seluruh event lama membawa emosi (kebijakan kompatibilitas
 *   replay penuh ditangani pada M2.2.3). Bila emotions hadir, ia divalidasi
 *   penuh: jumlah sama dengan characters, entri valid via
 *   validateEmotionEntry, bijeksi ke karakter payload, tanpa duplikat, dan
 *   tidak bentrok dengan emosi yang sudah ada di state.
 */
export function npcPopulationCreatedReducer(draft, event) {
  const payload = event.payload;
  const fail = (code, message) => { throw new Error(code + ': ' + message); };

  // --- FASE VALIDASI (draft belum disentuh) ---
  if (!isObject(payload)) {
    fail('PERSONALITY_PAYLOAD_MISSING', 'payload NPC_POPULATION_CREATED wajib objek berisi characters, lifeStates, dan personalities');
  }
  if (!Array.isArray(payload.characters) || payload.characters.length === 0) {
    fail('NPC_POPULATION_PAYLOAD_MISSING', 'payload.characters wajib berupa array tidak kosong untuk replay');
  }
  if (!Array.isArray(payload.lifeStates) || payload.lifeStates.length === 0) {
    fail('LIFE_STATE_PAYLOAD_MISSING', 'payload.lifeStates wajib berupa array tidak kosong untuk replay');
  }
  if (!Array.isArray(payload.personalities) || payload.personalities.length === 0) {
    fail('PERSONALITY_PAYLOAD_MISSING', 'payload.personalities wajib berupa array tidak kosong untuk replay (personality replay tidak pernah dikarang)');
  }
  const characters = payload.characters;
  const lifeStates = payload.lifeStates;
  const personalities = payload.personalities;
  if (lifeStates.length !== characters.length) {
    fail('LIFE_STATE_COUNT_MISMATCH', 'jumlah lifeStates (' + lifeStates.length + ') != jumlah characters (' + characters.length + ')');
  }
  if (personalities.length !== characters.length) {
    fail('PERSONALITY_COUNT_MISMATCH', 'jumlah personalities (' + personalities.length + ') != jumlah characters (' + characters.length + ')');
  }
  // M2.2.1: emotions opsional-aditif — bila field ada, jumlah wajib cocok.
  const hasEmotions = payload.emotions !== undefined;
  const emotions = hasEmotions ? payload.emotions : null;
  if (hasEmotions && (!Array.isArray(emotions) || emotions.length !== characters.length)) {
    fail('EMOTION_COUNT_MISMATCH', 'jumlah emotions (' + (Array.isArray(emotions) ? emotions.length : 'bukan array') + ') != jumlah characters (' + characters.length + ')');
  }
  if (payload.count !== undefined && payload.count !== characters.length) {
    fail('NPC_POPULATION_COUNT_MISMATCH', 'payload.count (' + String(payload.count) + ') != jumlah characters (' + characters.length + ')');
  }

  const existingCharIds = new Set(draft.characters.map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  const existingLifeIds = new Set((Array.isArray(draft.lifeStates) ? draft.lifeStates : []).map(x => x && x.characterId).filter(x => typeof x === 'string'));
  const existingPersIds = new Set((Array.isArray(draft.personalities) ? draft.personalities : []).map(x => x && x.characterId).filter(x => typeof x === 'string'));
  const existingEmotionIds = new Set((Array.isArray(draft.emotions) ? draft.emotions : []).map(x => x && x.characterId).filter(x => typeof x === 'string'));

  const ids = [];
  const charSet = new Set();
  characters.forEach((character, i) => {
    const id = character && character.identity ? character.identity.id : undefined;
    if (typeof id !== 'string' || id.trim().length === 0 || id !== id.trim()) {
      fail('NPC_CHARACTER_ID_INVALID', 'payload.characters[' + i + '].identity.id tidak valid (string tidak kosong tanpa spasi tepi)');
    }
    if (charSet.has(id)) fail('NPC_DUPLICATE', 'id karakter duplikat dalam payload: ' + id);
    if (existingCharIds.has(id) || existingLifeIds.has(id) || existingPersIds.has(id) || existingEmotionIds.has(id)) {
      fail('NPC_DUPLICATE', 'id karakter sudah ada di state sebelum event: ' + id);
    }
    charSet.add(id);
    ids.push(id);
  });

  if (payload.characterIds !== undefined) {
    const ok = Array.isArray(payload.characterIds)
      && payload.characterIds.length === ids.length
      && payload.characterIds.every((x, i) => x === ids[i]);
    if (!ok) fail('NPC_POPULATION_CHARACTER_IDS_MISMATCH', 'payload.characterIds harus sama dengan daftar ID payload.characters sesuai urutan');
  }
  const targetIdsOk = Array.isArray(event.targetIds)
    && event.targetIds.length === ids.length
    && event.targetIds.every((x, i) => x === ids[i]);
  if (!targetIdsOk) {
    fail('NPC_POPULATION_TARGET_IDS_MISMATCH', 'event.targetIds harus sama dengan daftar ID karakter yang dibuat sesuai urutan');
  }

  const lifeSet = new Set();
  lifeStates.forEach((life, i) => {
    const cid = life ? life.characterId : undefined;
    if (typeof cid !== 'string' || cid.trim().length === 0) {
      fail('LIFE_STATE_CHARACTER_MISMATCH', 'payload.lifeStates[' + i + '].characterId wajib string tidak kosong');
    }
    if (!charSet.has(cid)) {
      fail('LIFE_STATE_CHARACTER_MISMATCH', 'payload.lifeStates[' + i + '].characterId tidak merujuk karakter dalam payload: ' + cid);
    }
    if (lifeSet.has(cid)) fail('LIFE_STATE_DUPLICATE', 'lifeState duplikat dalam payload untuk karakter: ' + cid);
    lifeSet.add(cid);
  });
  for (const id of ids) {
    if (!lifeSet.has(id)) fail('LIFE_STATE_CHARACTER_MISMATCH', 'karakter tanpa lifeState dalam payload: ' + id);
  }

  const persSet = new Set();
  personalities.forEach((entry, i) => {
    const res = validatePersonalityEntry(entry, 'payload.personalities[' + i + ']');
    if (!res.valid) {
      const first = res.errors[0];
      fail('PERSONALITY_TRAIT_INVALID', 'personality tidak valid pada ' + first.path + ' (' + first.code + ', diharapkan ' + first.expected + ', diterima ' + JSON.stringify(first.actual) + ')');
    }
    const cid = entry.characterId;
    if (!charSet.has(cid)) {
      fail('PERSONALITY_CHARACTER_MISMATCH', 'payload.personalities[' + i + '].characterId tidak merujuk karakter dalam payload: ' + cid);
    }
    if (persSet.has(cid)) fail('PERSONALITY_DUPLICATE', 'personality duplikat dalam payload untuk karakter: ' + cid);
    persSet.add(cid);
  });
  for (const id of ids) {
    if (!persSet.has(id)) fail('PERSONALITY_CHARACTER_MISMATCH', 'karakter tanpa personality dalam payload: ' + id);
  }

  // M2.2.1 validasi emosi (hanya bila payload membawanya — fase validasi).
  if (hasEmotions) {
    const emotionSet = new Set();
    emotions.forEach((entry, i) => {
      const res = validateEmotionEntry(entry, 'payload.emotions[' + i + ']');
      if (!res.valid) {
        const first = res.errors[0];
        fail('EMOTION_ENTRY_INVALID', 'emosi tidak valid pada ' + first.path + ' (' + first.code + ', diharapkan ' + first.expected + ', diterima ' + JSON.stringify(first.actual) + ')');
      }
      const cid = entry.characterId;
      if (!charSet.has(cid)) {
        fail('EMOTION_CHARACTER_MISMATCH', 'payload.emotions[' + i + '].characterId tidak merujuk karakter dalam payload: ' + cid);
      }
      if (emotionSet.has(cid)) fail('EMOTION_DUPLICATE', 'emosi duplikat dalam payload untuk karakter: ' + cid);
      if (existingEmotionIds.has(cid)) fail('EMOTION_DUPLICATE', 'emosi untuk karakter sudah ada di state sebelum event: ' + cid);
      emotionSet.add(cid);
    });
    for (const id of ids) {
      if (!emotionSet.has(id)) fail('EMOTION_CHARACTER_MISMATCH', 'karakter tanpa emosi dalam payload: ' + id);
    }
  }

  // --- FASE TERAPKAN (seluruh validasi lulus; payload diterapkan apa adanya) ---
  if (!Array.isArray(draft.lifeStates)) draft.lifeStates = [];
  if (!Array.isArray(draft.personalities)) draft.personalities = [];
  if (hasEmotions && !Array.isArray(draft.emotions)) draft.emotions = [];
  for (const character of characters) draft.characters.push(canonicalClone(character));
  for (const life of lifeStates) draft.lifeStates.push(canonicalClone(life));
  for (const entry of personalities) draft.personalities.push(canonicalClone(entry));
  if (hasEmotions) for (const entry of emotions) draft.emotions.push(canonicalClone(entry));
}

/**
 * M2.2.2 replay EMOTION_STIMULUS_APPLIED — seluruh payload divalidasi
 * SEBELUM draft diubah (atomik), lalu hasil dihitung memakai helper murni
 * yang sama dengan service (decay tertunda -> delta -> clamp). Ketentuan:
 * targetIds tepat [characterId]; karakter & sourceCharacterId (bila ada)
 * harus terdaftar pada draft; delta integer -100..100; timestamp event
 * harus sama dengan waktu dunia draft saat reducer dijalankan (tidak ada
 * stimulus masa lalu/masa depan). sourceEventId dicatat di
 * event.cause.eventIds oleh service (kontrak TM), bukan di payload.
 */
export function emotionStimulusAppliedReducer(draft, event, ctx) {
  const clock = ctx && ctx.clock;
  const payload = event.payload;
  const fail = (code, message) => { throw new Error(code + ': ' + message); };
  if (!clock || typeof clock.tickOf !== 'function') fail('EMOTION_CLOCK_MISSING', 'reducer emosi membutuhkan clock ruleset');
  if (!isObject(payload)) fail('EMOTION_STIMULUS_PAYLOAD_INVALID', 'payload EMOTION_STIMULUS_APPLIED wajib objek');
  for (const key of Object.keys(payload)) {
    if (!EMOTION_STIMULUS_PAYLOAD_FIELDS.includes(key)) {
      fail('EMOTION_STIMULUS_PAYLOAD_INVALID', 'field payload tidak dikenal: ' + key + ' (field diizinkan: ' + EMOTION_STIMULUS_PAYLOAD_FIELDS.join(', ') + ')');
    }
  }
  const { characterId, stimulusType, valenceDelta, arousalDelta, sourceCharacterId } = payload;
  if (typeof characterId !== 'string' || characterId.trim().length === 0) {
    fail('EMOTION_STIMULUS_PAYLOAD_INVALID', 'payload.characterId wajib string tidak kosong');
  }
  if (typeof stimulusType !== 'string' || stimulusType.trim().length === 0) {
    fail('EMOTION_STIMULUS_PAYLOAD_INVALID', 'payload.stimulusType wajib string tidak kosong');
  }
  for (const [field, value] of [['valenceDelta', valenceDelta], ['arousalDelta', arousalDelta]]) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < -100 || value > 100) {
      fail('EMOTION_DELTA_INVALID', 'payload.' + field + ' harus integer -100..100 (diterima: ' + String(value) + ')');
    }
  }
  if (sourceCharacterId !== undefined && (typeof sourceCharacterId !== 'string' || sourceCharacterId.trim().length === 0)) {
    fail('EMOTION_STIMULUS_PAYLOAD_INVALID', 'payload.sourceCharacterId bila tersedia harus string tidak kosong');
  }
  const charSet = new Set(draft.characters.map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  if (!charSet.has(characterId)) fail('EMOTION_CHARACTER_NOT_FOUND', 'karakter tidak terdaftar pada draft: ' + characterId);
  if (sourceCharacterId !== undefined && !charSet.has(sourceCharacterId)) {
    fail('EMOTION_SOURCE_CHARACTER_NOT_FOUND', 'sourceCharacterId tidak merujuk karakter terdaftar pada draft: ' + sourceCharacterId);
  }
  if (!Array.isArray(event.targetIds) || event.targetIds.length !== 1 || event.targetIds[0] !== characterId) {
    fail('EMOTION_TARGET_MISMATCH', 'event.targetIds harus tepat [characterId]');
  }
  const targetTick = clock.tickOf(draft.currentTime);
  if (!clock.isValidTime(event.timestamp) || clock.tickOf(event.timestamp) !== targetTick) {
    fail('EMOTION_TIMESTAMP_MISMATCH', 'timestamp event harus sama dengan waktu dunia draft saat reducer dijalankan (tick ' + targetTick + ')');
  }
  const existingEmotions = Array.isArray(draft.emotions) ? draft.emotions : [];
  const existingIndex = existingEmotions.findIndex(x => x && x.characterId === characterId);
  if (existingIndex >= 0) {
    const res = validateEmotionEntry(existingEmotions[existingIndex], 'emotions[' + existingIndex + ']');
    if (!res.valid) fail('EMOTION_ENTRY_INVALID', 'entri emosi tersimpan tidak valid pada ' + res.errors[0].path);
  }
  applyEmotionStimulusToDraft(draft, payload, targetTick, clock.calendar.minutesPerHour);
}

/**
 * M2.2.2 replay EMOTION_DECAY_APPLIED — targetTick wajib sama dengan tick
 * dunia draft; reducer menjalankan decay deterministik yang sama dengan
 * service atas entri yang SUDAH ada (tidak pernah menciptakan entri baru).
 * Event yang tidak akan mengubah apa pun ditolak (EMOTION_DECAY_NOOP):
 * service tidak pernah menerbitkan event no-op, jadi replay jujur gagal
 * pada payload semacam itu alih-alih pura-pura berhasil.
 */
export function emotionDecayAppliedReducer(draft, event, ctx) {
  const clock = ctx && ctx.clock;
  const payload = event.payload;
  const fail = (code, message) => { throw new Error(code + ': ' + message); };
  if (!clock || typeof clock.tickOf !== 'function') fail('EMOTION_CLOCK_MISSING', 'reducer emosi membutuhkan clock ruleset');
  if (!isObject(payload)) fail('EMOTION_DECAY_PAYLOAD_INVALID', 'payload EMOTION_DECAY_APPLIED wajib objek {targetTick}');
  for (const key of Object.keys(payload)) {
    if (key !== 'targetTick') fail('EMOTION_DECAY_PAYLOAD_INVALID', 'field payload tidak dikenal: ' + key);
  }
  const { targetTick } = payload;
  if (!Number.isInteger(targetTick) || targetTick < 0) {
    fail('EMOTION_DECAY_PAYLOAD_INVALID', 'payload.targetTick harus integer >= 0');
  }
  const currentTick = clock.tickOf(draft.currentTime);
  if (targetTick !== currentTick) {
    fail('EMOTION_DECAY_TICK_MISMATCH', 'payload.targetTick (' + targetTick + ') harus sama dengan tick dunia draft (' + currentTick + ')');
  }
  if (!clock.isValidTime(event.timestamp) || clock.tickOf(event.timestamp) !== targetTick) {
    fail('EMOTION_TIMESTAMP_MISMATCH', 'timestamp event harus sama dengan targetTick');
  }
  const minutesPerHour = clock.calendar.minutesPerHour;
  const existing = Array.isArray(draft.emotions) ? draft.emotions : [];
  // Fase validasi/hitung: tentukan hasil tiap entri SEBELUM draft diubah.
  const planned = existing.map((entry, i) => {
    const res = validateEmotionEntry(entry, 'emotions[' + i + ']');
    if (!res.valid) fail('EMOTION_ENTRY_INVALID', 'entri emosi tersimpan tidak valid pada ' + res.errors[0].path);
    return computeDecayedEmotion(entry, targetTick, minutesPerHour);
  });
  const anyChange = planned.some((entry, i) => entry.valence !== existing[i].valence
    || entry.arousal !== existing[i].arousal || entry.lastUpdatedTick !== existing[i].lastUpdatedTick);
  if (!anyChange) fail('EMOTION_DECAY_NOOP', 'event decay tidak mengubah entri mana pun; event no-op tidak boleh diterbitkan');
  // Fase terapkan.
  draft.emotions = planned;
}

/**
 * M2.3.0 replay MEMORY_STORED — seluruh payload (MemoryRecord lengkap)
 * divalidasi sebelum draft disentuh: kontrak bentuk §3.1, targetIds tepat
 * [ownerId], timestamp event == waktu draft dan record.timestamp sama
 * persis dengan timestamp event, id tepat mem_<event.id> (tidak dapat
 * dipalsukan), referensi owner/lokasi/source/related terdaftar, eventId
 * sumber sudah tercatat sebelumnya, dan memory ID belum pernah ada.
 * Setelah lulus, record ditambahkan append-only (array dibuat bila belum ada).
 */
export function memoryStoredReducer(draft, event, ctx) {
  const fail = (code, message) => { throw new Error(code + ': ' + message); };
  const clock = ctx && ctx.clock;
  const record = event.payload;
  if (!isObject(record)) fail('MEMORY_RECORD_INVALID', 'payload MEMORY_STORED wajib MemoryRecord lengkap');
  const shape = validateMemoryRecord(record, 'memory');
  if (!shape.valid) {
    fail('MEMORY_RECORD_INVALID', shape.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(event.targetIds) || event.targetIds.length !== 1 || event.targetIds[0] !== record.ownerId) {
    fail('MEMORY_TARGET_MISMATCH', 'targetIds MEMORY_STORED harus tepat [ownerId]');
  }
  if (!clock || !clock.isValidTime(event.timestamp)) {
    fail('MEMORY_TIMESTAMP_INVALID', 'timestamp event tidak valid menurut kalender ruleset');
  }
  const eventTick = clock.tickOf(event.timestamp);
  if (eventTick !== clock.tickOf(draft.currentTime)) {
    fail('MEMORY_TIMESTAMP_MISMATCH', 'tick event (' + eventTick + ') != waktu dunia draft (' + clock.tickOf(draft.currentTime) + ')');
  }
  if (!clock.isValidTime(record.timestamp)) {
    fail('MEMORY_TIMESTAMP_INVALID', 'record.timestamp tidak valid menurut kalender ruleset');
  }
  if (stableStringify(record.timestamp) !== stableStringify(event.timestamp)) {
    fail('MEMORY_TIMESTAMP_MISMATCH', 'record.timestamp harus sama persis dengan timestamp event penyimpanan');
  }
  if (record.id !== createMemoryId(event.id)) {
    fail('MEMORY_ID_MISMATCH', 'record.id harus tepat mem_<event.id>; diterima: ' + String(record.id));
  }
  const characterIds = new Set((Array.isArray(draft.characters) ? draft.characters : [])
    .map(c => c && c.identity && c.identity.id).filter(x => typeof x === 'string'));
  if (!characterIds.has(record.ownerId)) {
    fail('MEMORY_OWNER_NOT_FOUND', 'ownerId tidak merujuk karakter terdaftar: ' + record.ownerId);
  }
  if (record.locationId !== undefined) {
    const locationIds = new Set((Array.isArray(draft.locations) ? draft.locations : [])
      .map(x => x && x.id).filter(x => typeof x === 'string'));
    if (!locationIds.has(record.locationId)) {
      fail('MEMORY_LOCATION_NOT_FOUND', 'locationId tidak merujuk lokasi terdaftar: ' + record.locationId);
    }
  }
  if (record.sourceCharacterId !== undefined && !characterIds.has(record.sourceCharacterId)) {
    fail('MEMORY_SOURCE_CHARACTER_NOT_FOUND', 'sourceCharacterId tidak merujuk karakter terdaftar: ' + record.sourceCharacterId);
  }
  for (const id of record.relatedCharacterIds) {
    if (!characterIds.has(id)) {
      fail('MEMORY_RELATED_CHARACTER_NOT_FOUND', 'relatedCharacterIds tidak merujuk karakter terdaftar: ' + id);
    }
  }
  if (record.eventId !== undefined) {
    const recorded = new Set((Array.isArray(draft.eventLog) ? draft.eventLog : [])
      .map(e => e && e.id).filter(x => typeof x === 'string'));
    if (!recorded.has(record.eventId)) {
      fail('MEMORY_SOURCE_EVENT_NOT_FOUND', 'eventId sumber belum tercatat sebelum event ini: ' + record.eventId);
    }
  }
  const existing = Array.isArray(draft.memories) ? draft.memories : [];
  if (existing.some(x => x && x.id === record.id)) {
    fail('MEMORY_DUPLICATE_ID', 'memory ID sudah pernah ada: ' + record.id);
  }
  applyMemoryStoredToDraft(draft, record);
}

/**
 * M2.3.0 replay WORKING_MEMORY_UPDATED — payload tertutup {ownerId,
 * memoryIds} divalidasi sebelum draft disentuh: owner terdaftar, targetIds
 * tepat [ownerId], timestamp event == waktu dunia draft, memoryIds unik
 * maksimum 8 dan setiap ID menunjuk record milik owner tersebut, serta
 * perubahan harus nyata (event no-op ditolak — service tidak pernah
 * menerbitkannya). Setelah lulus: upsert satu entry owner (lastUpdatedTick
 * dari timestamp event) atau hapus entry bila kosong; MemoryRecord tidak
 * diubah.
 */
export function workingMemoryUpdatedReducer(draft, event, ctx) {
  const fail = (code, message) => { throw new Error(code + ': ' + message); };
  const clock = ctx && ctx.clock;
  const payload = event.payload;
  if (!isObject(payload)) fail('WORKING_MEMORY_PAYLOAD_INVALID', 'payload WORKING_MEMORY_UPDATED wajib objek {ownerId, memoryIds}');
  for (const key of Object.keys(payload)) {
    if (!WORKING_MEMORY_UPDATE_FIELDS.includes(key)) {
      fail('WORKING_MEMORY_UNKNOWN_FIELD', 'field asing dalam payload working memory: ' + key);
    }
  }
  if (typeof payload.ownerId !== 'string' || payload.ownerId.trim().length === 0) {
    fail('WORKING_MEMORY_OWNER_INVALID', 'payload.ownerId wajib string tidak kosong');
  }
  if (!Array.isArray(event.targetIds) || event.targetIds.length !== 1 || event.targetIds[0] !== payload.ownerId) {
    fail('WORKING_MEMORY_TARGET_MISMATCH', 'targetIds WORKING_MEMORY_UPDATED harus tepat [ownerId]');
  }
  if (!clock || !clock.isValidTime(event.timestamp)) {
    fail('WORKING_MEMORY_TIMESTAMP_INVALID', 'timestamp event tidak valid menurut kalender ruleset');
  }
  const eventTick = clock.tickOf(event.timestamp);
  if (eventTick !== clock.tickOf(draft.currentTime)) {
    fail('WORKING_MEMORY_TIMESTAMP_MISMATCH', 'tick event (' + eventTick + ') != waktu dunia draft (' + clock.tickOf(draft.currentTime) + ')');
  }
  const characterIds = new Set((Array.isArray(draft.characters) ? draft.characters : [])
    .map(c => c && c.identity && c.identity.id).filter(x => typeof x === 'string'));
  if (!characterIds.has(payload.ownerId)) {
    fail('WORKING_MEMORY_OWNER_NOT_FOUND', 'ownerId tidak merujuk karakter terdaftar: ' + payload.ownerId);
  }
  const idsCheck = validateWorkingMemoryIds(payload.memoryIds, 'memoryIds', { allowEmpty: true });
  if (!idsCheck.valid) {
    fail('WORKING_MEMORY_IDS_INVALID', idsCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  const byId = new Map((Array.isArray(draft.memories) ? draft.memories : [])
    .filter(x => x && typeof x.id === 'string').map(x => [x.id, x]));
  for (const id of payload.memoryIds) {
    const record = byId.get(id);
    if (!record) fail('WORKING_MEMORY_REFERENCE_NOT_FOUND', 'memory ID tidak tersimpan: ' + id);
    if (record.ownerId !== payload.ownerId) {
      fail('WORKING_MEMORY_OWNER_MISMATCH', 'memory ' + id + ' dimiliki ' + record.ownerId + ', bukan ' + payload.ownerId);
    }
  }
  const currentEntry = (Array.isArray(draft.workingMemories) ? draft.workingMemories : [])
    .find(e => e && e.ownerId === payload.ownerId);
  const currentIds = currentEntry ? currentEntry.memoryIds : [];
  const isNoop = currentIds.length === payload.memoryIds.length
    && currentIds.every((id, i) => id === payload.memoryIds[i]);
  if (isNoop) {
    fail('WORKING_MEMORY_NOOP', 'event working memory no-op tidak boleh diterbitkan; perubahan harus nyata');
  }
  applyWorkingMemoryToDraft(draft, payload, eventTick);
}

const STATE_KEY_ORDER = ['worldId', 'rulesetVersion', 'currentTime', 'calendar', 'locations', 'characters', 'resources', 'factions', 'activeEvents', 'eventLog', 'revision', 'nextEventSeq', 'seed'];

function firstStateDifference(actual, expected) {
  if (!isObject(expected)) return { component: 'state', expected: expected ?? null, actual: canonicalClone(actual) };
  const keys = [...STATE_KEY_ORDER, ...Object.keys(expected).filter(k => !STATE_KEY_ORDER.includes(k)), ...Object.keys(actual).filter(k => !STATE_KEY_ORDER.includes(k) && !Object.prototype.hasOwnProperty.call(expected, k))];
  for (const key of keys) {
    let aStr = null;
    let eStr = null;
    try { aStr = stableStringify(actual[key] === undefined ? null : actual[key]); } catch { aStr = '<tidak dapat diserialisasi>'; }
    try { eStr = stableStringify(key in expected ? expected[key] : null); } catch { eStr = '<tidak dapat diserialisasi>'; }
    // Kunci yang absen di kedua sisi sama-sama null di sini dan tidak dianggap beda.
    if (aStr !== eStr) {
      return {
        component: key,
        expected: key in expected ? canonicalClone(expected[key]) : null,
        actual: key in actual ? canonicalClone(actual[key]) : null,
      };
    }
  }
  return null;
}

/**
 * Terapkan ulang event tercatat di atas snapshot awal.
 * @param {Object} initialSnapshot snapshot (atau WorldManager — snapshot()nya dipakai)
 * @param {Object[]} events event tercatat, berurutan menaik menurut tick
 * @param {Object} [options]
 * @param {Object<string, Function>} [options.reducers] reducer tambahan/pengganti per tipe: (draft, event, {clock}) => void
 * @param {string} [options.expectedHash] hash akhir yang diharapkan
 * @param {Object} [options.expectedState] state akhir yang diharapkan
 * @param {{hash?: string, state?: Object}} [options.expected] alias expectedHash/expectedState
 * @returns {{ok: boolean, applied: number, state: Object|null, finalHash: string|null,
 *            firstFailure: {index: number, eventId: string|null, code: string, message: string}|null,
 *            firstDifference: {component: string, expected: any, actual: any}|null}}
 */
export function replayEvents(initialSnapshot, events, options = {}) {
  if (!Array.isArray(events)) throw new TypeError('replayEvents: events harus berupa array');
  const registry = { ...DEFAULT_REPLAY_REDUCERS, ...(options.reducers || {}) };
  const tx = new TransactionManager(null);

  // --- resolve snapshot awal (tanpa menyentuh manager eksternal mana pun) ---
  let snapshot = initialSnapshot;
  if (snapshot && typeof snapshot === 'object' && typeof snapshot.snapshot === 'function' && typeof snapshot.getState === 'function') {
    snapshot = snapshot.snapshot();
  }
  const snapErrors = validateSnapshot(snapshot);
  if (snapErrors.length > 0) {
    return failure(0, null, { index: -1, eventId: null, code: 'SNAPSHOT_INVALID', message: snapErrors.join('; ') });
  }
  let draft = canonicalClone(snapshot.state);
  const clock = new WorldClock(draft.calendar);
  tx.clock = clock;
  const existingIds = new Set(draft.eventLog.map(e => e.id));
  let lastTick = clock.tickOf(draft.currentTime);
  let applied = 0;

  for (let index = 0; index < events.length; index++) {
    const raw = events[index];
    const reportId = raw && typeof raw === 'object' && typeof raw.id === 'string' ? raw.id : null;
    const fail = (code, message) => failure(applied, canonicalClone(draft), { index, eventId: reportId, code, message });

    let normalized;
    try {
      normalized = tx.normalize(raw);
    } catch (err) {
      return fail('REPLAY_INVALID_EVENT', 'event tidak dapat diserialisasi kanonik: ' + String((err && err.message) ?? err));
    }
    if (!isObject(normalized)) return fail('REPLAY_INVALID_EVENT', 'event harus berupa objek');
    if (normalized.worldId !== draft.worldId) {
      return fail('REPLAY_WORLD_MISMATCH', 'event.worldId (' + String(normalized.worldId) + ') !== state.worldId (' + draft.worldId + ')');
    }
    if (typeof normalized.id === 'string' && existingIds.has(normalized.id)) {
      return fail('REPLAY_DUPLICATE_EVENT', 'event.id duplikat / sudah ada di snapshot: ' + normalized.id);
    }
    if (!clock.isValidTime(normalized.timestamp)) {
      return fail('REPLAY_INVALID_EVENT', 'event.timestamp tidak valid menurut kalender ruleset');
    }
    const eventTick = clock.tickOf(normalized.timestamp);
    if (eventTick < lastTick) {
      return fail('REPLAY_OUT_OF_ORDER', 'tick event (' + eventTick + ') lebih kecil dari tick terakhir (' + lastTick + '); urutan replay harus menaik');
    }
    const contractErrors = tx.validate(normalized, draft);
    if (contractErrors.length > 0) return fail('REPLAY_INVALID_EVENT', contractErrors.join('; '));

    const reducer = registry[normalized.type];
    if (typeof reducer !== 'function') {
      return fail('REPLAY_UNSUPPORTED', 'tipe event "' + String(normalized.type) + '" tidak didukung registry replay (didukung: ' + Object.keys(registry).join(', ') + '); replay dinyatakan gagal secara jujur, bukan pura-pura berhasil');
    }

    // Terapkan pada kandidat klon: kegagalan reducer tidak mengotori state yang dilaporkan.
    const candidate = canonicalClone(draft);
    try {
      reducer(candidate, canonicalClone(normalized), { clock });
    } catch (err) {
      return fail('REPLAY_REDUCER_FAILED', String((err && err.message) ?? err));
    }
    candidate.eventLog.push(canonicalClone(normalized));
    candidate.revision = (Number(candidate.revision) || 0) + 1;
    const seqMatch = /^evt_(\d+)$/.exec(normalized.id);
    if (seqMatch) candidate.nextEventSeq = Math.max(Number(candidate.nextEventSeq) || 1, Number(seqMatch[1]) + 1);

    const stateErrors = validateWorldState(candidate, clock);
    if (stateErrors.length > 0) return fail('REPLAY_STATE_INVALID', stateErrors.join('; '));

    draft = candidate;
    existingIds.add(normalized.id);
    lastTick = Math.max(lastTick, eventTick);
    applied++;
  }

  const finalHash = computeHash(draft);
  const expectedHash = options.expectedHash ?? (options.expected && options.expected.hash) ?? undefined;
  const expectedState = options.expectedState ?? (options.expected && options.expected.state) ?? undefined;

  let firstDifference = null;
  if (expectedState !== undefined) firstDifference = firstStateDifference(draft, expectedState);
  if (!firstDifference && expectedHash !== undefined && expectedHash !== finalHash) {
    firstDifference = { component: 'finalHash', expected: expectedHash, actual: finalHash };
  }
  if (firstDifference) {
    return { ok: false, applied, state: draft, finalHash, firstFailure: null, firstDifference };
  }
  return { ok: true, applied, state: draft, finalHash, firstFailure: null, firstDifference: null };
}

/**
 * Replay per-segmen WorldRuntime (B3, §75.4 langkah 8 & §75.6): segmen
 * runtime adalah SATU transaksi plan — revision naik tepat satu per
 * segmen berapapun eventnya — sehingga replayEvents() mentah (revision
 * +1 per event) tidak dapat mereproduksi hash segmen multi-event.
 * Fungsi ini menerapkan urutan event yang sama per kelompok segmen
 * secara atomik: kegagalan di tengah segmen mengembalikan state pada
 * batas segmen terakhir yang ter-commit. Setiap segmen wajib berbentuk
 * {boundaryTick, events[]} seperti yang dicatat AdvanceResult
 * (segmentCommits[].toTick + eventIds). Segmen tanpa TIME_ADVANCED
 * (recovery / domain non-waktu) memajukan currentTime ke boundaryTick
 * persis seperti internalPatch runtime. replayEvents() TIDAK diubah.
 */
export function replaySegments(initialSnapshot, segments, options = {}) {
  if (!Array.isArray(segments)) throw new TypeError('replaySegments: segments harus berupa array');
  const registry = { ...DEFAULT_REPLAY_REDUCERS, ...(options.reducers || {}) };
  const tx = new TransactionManager(null);

  let snapshot = initialSnapshot;
  if (snapshot && typeof snapshot === 'object' && typeof snapshot.snapshot === 'function' && typeof snapshot.getState === 'function') {
    snapshot = snapshot.snapshot();
  }
  const snapErrors = validateSnapshot(snapshot);
  if (snapErrors.length > 0) {
    return { ...failure(0, null, { index: -1, eventId: null, code: 'SNAPSHOT_INVALID', message: snapErrors.join('; ') }), segmentsApplied: 0 };
  }
  let draft = canonicalClone(snapshot.state);
  const clock = new WorldClock(draft.calendar);
  tx.clock = clock;
  const existingIds = new Set(draft.eventLog.map(e => e.id));
  let lastTick = clock.tickOf(draft.currentTime);
  let applied = 0;
  let segmentsApplied = 0;

  for (let gi = 0; gi < segments.length; gi++) {
    const group = segments[gi];
    if (!isObject(group) || !Number.isSafeInteger(group.boundaryTick) || group.boundaryTick < 0 || !Array.isArray(group.events)) {
      throw new TypeError('replaySegments: segments[' + gi + '] wajib {boundaryTick integer >= 0, events array}');
    }
    const fail = (code, message, eventId) => ({
      ...failure(applied, canonicalClone(draft), { segment: gi, eventId: eventId ?? null, code, message }),
      segmentsApplied,
    });
    if (group.boundaryTick < lastTick) {
      return fail('REPLAY_OUT_OF_ORDER', 'boundaryTick segmen (' + group.boundaryTick + ') lebih kecil dari tick terakhir (' + lastTick + ')');
    }
    const candidate = canonicalClone(draft);
    const candIds = new Set(existingIds);
    let candLastTick = lastTick;
    let hasTimeAdvanced = false;
    let groupFailed = null;
    for (let index = 0; index < group.events.length; index++) {
      const raw = group.events[index];
      const reportId = raw && typeof raw === 'object' && typeof raw.id === 'string' ? raw.id : null;
      let normalized;
      try {
        normalized = tx.normalize(raw);
      } catch (err) {
        groupFailed = fail('REPLAY_INVALID_EVENT', 'event tidak dapat diserialisasi kanonik: ' + String((err && err.message) ?? err), reportId);
        break;
      }
      if (!isObject(normalized)) { groupFailed = fail('REPLAY_INVALID_EVENT', 'event harus berupa objek', reportId); break; }
      if (normalized.worldId !== candidate.worldId) {
        groupFailed = fail('REPLAY_WORLD_MISMATCH', 'event.worldId (' + String(normalized.worldId) + ') !== state.worldId (' + candidate.worldId + ')', reportId);
        break;
      }
      if (typeof normalized.id === 'string' && candIds.has(normalized.id)) {
        groupFailed = fail('REPLAY_DUPLICATE_EVENT', 'event.id duplikat / sudah ada di snapshot: ' + normalized.id, reportId);
        break;
      }
      if (!clock.isValidTime(normalized.timestamp)) {
        groupFailed = fail('REPLAY_INVALID_EVENT', 'event.timestamp tidak valid menurut kalender ruleset', reportId);
        break;
      }
      const eventTick = clock.tickOf(normalized.timestamp);
      if (eventTick < candLastTick) {
        groupFailed = fail('REPLAY_OUT_OF_ORDER', 'tick event (' + eventTick + ') lebih kecil dari tick terakhir (' + candLastTick + '); urutan replay harus menaik', reportId);
        break;
      }
      const contractErrors = tx.validate(normalized, candidate);
      if (contractErrors.length > 0) {
        groupFailed = fail('REPLAY_INVALID_EVENT', contractErrors.join('; '), reportId);
        break;
      }
      const reducer = registry[normalized.type];
      if (typeof reducer !== 'function') {
        groupFailed = fail('REPLAY_UNSUPPORTED', 'tipe event "' + String(normalized.type) + '" tidak didukung registry replay (didukung: ' + Object.keys(registry).join(', ') + '); replay dinyatakan gagal secara jujur, bukan pura-pura berhasil', reportId);
        break;
      }
      try {
        reducer(candidate, canonicalClone(normalized), { clock });
      } catch (err) {
        groupFailed = fail('REPLAY_REDUCER_FAILED', String((err && err.message) ?? err), reportId);
        break;
      }
      if (normalized.type === 'TIME_ADVANCED') {
        hasTimeAdvanced = true;
        const toTime = normalized.payload && normalized.payload.toTime;
        if (!isObject(toTime) || clock.tickOf(toTime) !== group.boundaryTick) {
          groupFailed = fail('REPLAY_SEGMENT_BOUNDARY_MISMATCH', 'TIME_ADVANCED segmen harus berakhir tepat di boundaryTick ' + group.boundaryTick, reportId);
          break;
        }
      }
      candidate.eventLog.push(canonicalClone(normalized));
      const seqMatch = /^evt_(\d+)$/.exec(normalized.id);
      if (seqMatch) candidate.nextEventSeq = Math.max(Number(candidate.nextEventSeq) || 1, Number(seqMatch[1]) + 1);
      candIds.add(normalized.id);
      candLastTick = Math.max(candLastTick, eventTick);
    }
    if (groupFailed) return groupFailed;
    if (!hasTimeAdvanced) candidate.currentTime = clock.fromTick(group.boundaryTick);
    candidate.revision = (Number(candidate.revision) || 0) + 1;
    const stateErrors = validateWorldState(candidate, clock);
    if (stateErrors.length > 0) {
      return fail('REPLAY_STATE_INVALID', stateErrors.join('; '));
    }
    draft = candidate;
    existingIds.clear();
    for (const id of candIds) existingIds.add(id);
    lastTick = Math.max(candLastTick, group.boundaryTick);
    applied += group.events.length;
    segmentsApplied++;
  }

  const finalHash = computeHash(draft);
  const expectedHash = options.expectedHash ?? (options.expected && options.expected.hash) ?? undefined;
  const expectedState = options.expectedState ?? (options.expected && options.expected.state) ?? undefined;
  let firstDifference = null;
  if (expectedState !== undefined) firstDifference = firstStateDifference(draft, expectedState);
  if (!firstDifference && expectedHash !== undefined && expectedHash !== finalHash) {
    firstDifference = { component: 'finalHash', expected: expectedHash, actual: finalHash };
  }
  if (firstDifference) {
    return { ok: false, applied, segmentsApplied, state: draft, finalHash, firstFailure: null, firstDifference };
  }
  return { ok: true, applied, segmentsApplied, state: draft, finalHash, firstFailure: null, firstDifference: null };
}

/** Kebijakan kompatibilitas replay M2.2.3: baseline emosi m2.2.0 untuk snapshot pra-emosi. */
export const EMOTION_COMPATIBILITY_POLICY = 'emotion-baseline-m2.2.0';

/**
 * Replay kompatibilitas (M2.2.3): jalankan replayEvents() MENTAH apa adanya,
 * lalu — hanya bila snapshot awal adalah versi pra-emosi menurut
 * isPreEmotionSnapshot() yang sudah ada — terapkan applyEmotionMigration()
 * (kebijakan yang sama dengan WorldManager.restore) pada clone hasil replay.
 *
 * replayEvents() SENGAJA tidak diubah: ia tetap true event replay mentah yang
 * hanya menerapkan fakta tercatat (event populasi historis tanpa emotions
 * tetap direplay tanpa emosi yang dikarang). API ini tidak menggantikannya;
 * ia hanya menambahkan lapisan kompatibilitas hasil akhir.
 *
 * Migrasi tidak mengubah eventLog, revision, nextEventSeq, atau RNG; tidak
 * ada event sintetis, tidak ada dispatch()/AI/Math.random()/Date.now(), dan
 * input snapshot/events tidak dimutasi (applyEmotionMigration meng-clone).
 * Snapshot m2.2.0+ dipertahankan apa adanya (termasuk yang tanpa emotions);
 * format malformed/lineage tak didukung gagal pada validasi snapshot di
 * replayEvents() sebelum migrasi apa pun dipertimbangkan.
 *
 * @param {Object} initialSnapshot snapshot (atau WorldManager — snapshot()nya diambil satu kali)
 * @param {Object[]} events event tercatat, berurutan menaik menurut tick
 * @param {Object} [options]
 * @param {Object<string, Function>} [options.reducers] diteruskan ke replayEvents()
 * @param {string} [options.expectedHash] dibandingkan terhadap hash AKHIR pasca-migrasi
 * @param {Object} [options.expectedState] dibandingkan terhadap state AKHIR pasca-migrasi
 * @param {{hash?: string, state?: Object}} [options.expected] alias expectedHash/expectedState
 * @returns hasil replayEvents() ditambah:
 *   historicalReplayHash — hash hasil replay mentah sebelum migrasi;
 *   finalHash — hash state yang dikembalikan setelah migrasi;
 *   compatibilityMigration — {applied, sourceEngineVersion,
 *     policy: 'emotion-baseline-m2.2.0', addedCharacterIds} dengan urutan
 *     deterministik mengikuti urutan characters. Bila migrasi gagal:
 *     ok=false, firstFailure.code='REPLAY_MIGRATION_FAILED', dan state mentah
 *     dikembalikan utuh tanpa mutasi parsial.
 */
export function replayEventsWithEmotionMigration(initialSnapshot, events, options = {}) {
  if (!Array.isArray(events)) throw new TypeError('replayEventsWithEmotionMigration: events harus berupa array');
  const opts = (options && typeof options === 'object') ? options : {};

  // Snapshot awal diambil satu kali (WorldManager → snapshot()nya); versi
  // sumber dibaca dari snapshot itu — tidak ada parser/gating baru.
  let snapshot = initialSnapshot;
  if (snapshot && typeof snapshot === 'object' && typeof snapshot.snapshot === 'function' && typeof snapshot.getState === 'function') {
    snapshot = snapshot.snapshot();
  }
  const sourceEngineVersion = (snapshot && typeof snapshot === 'object' && snapshot.engineVersion !== undefined)
    ? snapshot.engineVersion
    : null;
  const blankMigration = () => ({
    applied: false,
    sourceEngineVersion,
    policy: EMOTION_COMPATIBILITY_POLICY,
    addedCharacterIds: [],
  });
  const migrationFailure = (raw, historicalReplayHash, message) => ({
    ok: false,
    applied: raw.applied,
    state: raw.state,
    finalHash: historicalReplayHash,
    historicalReplayHash,
    compatibilityMigration: blankMigration(),
    firstFailure: { index: -1, eventId: null, code: 'REPLAY_MIGRATION_FAILED', message },
    firstDifference: null,
  });

  // 1) Replay mentah tanpa expectation check. Gagal → kembali apa adanya,
  //    migrasi tidak dijalankan.
  const raw = replayEvents(snapshot, events, { reducers: opts.reducers });
  if (!raw.ok) {
    return { ...raw, historicalReplayHash: raw.finalHash, compatibilityMigration: blankMigration() };
  }
  const historicalReplayHash = raw.finalHash;
  let finalState = raw.state;
  let finalHash = raw.finalHash;
  let compatibilityMigration = blankMigration();

  // 2) Hanya snapshot pra-emosi yang dimigrasi; sisanya apa adanya.
  if (isPreEmotionSnapshot(sourceEngineVersion)) {
    try {
      const beforeIds = new Set((Array.isArray(raw.state.emotions) ? raw.state.emotions : [])
        .map(x => x && x.characterId).filter(x => typeof x === 'string'));
      const migrated = applyEmotionMigration(raw.state);
      const migClock = new WorldClock(migrated.calendar);
      const errors = validateWorldState(migrated, migClock);
      if (errors.length > 0) {
        return migrationFailure(raw, historicalReplayHash,
          'migrasi kompatibilitas emosi gagal validasi: ' + errors.join('; '));
      }
      const afterIds = new Set((Array.isArray(migrated.emotions) ? migrated.emotions : [])
        .map(x => x && x.characterId).filter(x => typeof x === 'string'));
      const addedCharacterIds = (Array.isArray(migrated.characters) ? migrated.characters : [])
        .map(c => c && c.identity && c.identity.id)
        .filter(id => typeof id === 'string' && !beforeIds.has(id) && afterIds.has(id));
      finalState = migrated;
      finalHash = computeHash(migrated);
      compatibilityMigration = {
        applied: true,
        sourceEngineVersion,
        policy: EMOTION_COMPATIBILITY_POLICY,
        addedCharacterIds,
      };
    } catch (err) {
      return migrationFailure(raw, historicalReplayHash,
        'migrasi kompatibilitas emosi gagal: ' + String((err && err.message) ?? err));
    }
  }

  // 3) Expectation dibandingkan terhadap hasil akhir setelah migrasi.
  const expectedHash = opts.expectedHash ?? (opts.expected && opts.expected.hash) ?? undefined;
  const expectedState = opts.expectedState ?? (opts.expected && opts.expected.state) ?? undefined;
  let firstDifference = null;
  if (expectedState !== undefined) firstDifference = firstStateDifference(finalState, expectedState);
  if (!firstDifference && expectedHash !== undefined && expectedHash !== finalHash) {
    firstDifference = { component: 'finalHash', expected: expectedHash, actual: finalHash };
  }
  return {
    ok: !firstDifference,
    applied: raw.applied,
    state: finalState,
    finalHash,
    historicalReplayHash,
    compatibilityMigration,
    firstFailure: null,
    firstDifference,
  };
}
