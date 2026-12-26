// Barrel publik engine M0. UI dan tes mengimpor dari sini.
export { WORLD_CONTRACT_VERSION } from './shared/types/world.js';
export { EVENT_CONTRACT_VERSION } from './shared/types/event.js';
export { ACTION_CONTRACT_VERSION } from './shared/types/action.js';
export { CHARACTER_CONTRACT_VERSION } from './shared/types/character.js';
export { CONTRACT_VERSION, SYSTEM_IDS, DATA_OWNERSHIP, canSystemMutate, ownerOf } from './shared/contracts/system-contract.js';
export {
  KNOWN_SYSTEM_IDS,
  SYSTEM_MANIFEST_FIELDS,
  REPLAY_MODES,
  DOMAIN_OWNERSHIP_V2,
  validateSystemManifest,
  createDefaultSystemManifests,
} from './shared/contracts/system-manifest.js';
export {
  SystemRegistry,
  SystemRegistryError,
  createSystemRegistry,
} from './core/system-registry.js';
export {
  TRANSACTION_CONTEXT_FIELDS,
  createTransactionContext,
  publicTransactionContext,
  assertTransactionPreconditions,
  executeCommand,
  dispatchSystemCommand,
} from './core/transaction-context.js';
export { stableStringify, canonicalClone } from './shared/utilities/stable-stringify.js';
export { createSystemReadView, createManagerReadView, DEFAULT_DOMAIN_ACCESSORS, freezeDeep } from './core/system-read-view.js';
export { EVENT_WRITE_AUTHORITY, resolveEventWriteAuthority } from './core/event-write-authority.js';
export { hashString53, computeHash } from './shared/utilities/hash.js';
export { SeededRNG, hashSeed } from './core/seeded-rng.js';
export { WorldClock, DEFAULT_CALENDAR } from './core/world-clock.js';
export { EventBus } from './core/event-bus.js';
export { TransactionManager } from './core/transaction-manager.js';
export { validateWorldState, validateSnapshot } from './core/state-validator.js';
export { WorldManager, SNAPSHOT_KIND, SNAPSHOT_VERSION, ENGINE_VERSION } from './core/world-manager.js';
export { replayEvents, replaySegments, replayEventsWithEmotionMigration, EMOTION_COMPATIBILITY_POLICY, DEFAULT_REPLAY_REDUCERS, timeAdvancedReducer, locationsCreatedReducer, npcPopulationCreatedReducer, emotionStimulusAppliedReducer, emotionDecayAppliedReducer, memoryStoredReducer, workingMemoryUpdatedReducer } from './core/event-replay.js';
export {
  CHARACTER_SCHEMA_VERSION,
  SUPPORTED_CHARACTER_SCHEMA_VERSIONS,
  CHARACTER_LIFECYCLE_STATUSES,
  normalizeWorldRules,
} from './character/character-schema.js';
export {
  CharacterValidationError,
  validateCharacter,
  migrateCharacter,
} from './character/character-validator.js';
export { createCharacter, generateCharacterId } from './character/character-factory.js';
export {
  PERSONALITY_TRAIT_IDS,
  PERSONALITY_DEFAULT_VALUE,
  PERSONALITY_GENERATION_MIN,
  PERSONALITY_GENERATION_MAX,
  createDefaultPersonalityTraits,
  validatePersonalityTraits,
  validatePersonalityEntry,
  generatePersonalityTraits,
  createPersonalityEntry,
  applyPersonalityMigration,
} from './character/personality.js';
export {
  EMOTION_DEFAULT_VALENCE,
  EMOTION_DEFAULT_AROUSAL,
  EMOTION_DEFAULT_TICK,
  EMOTION_ENTRY_FIELDS,
  createDefaultEmotion,
  validateEmotionEntry,
  validateEmotionCollection,
  createDefaultEmotions,
  applyEmotionMigration,
  isPreEmotionSnapshot,
  parseEngineVersion,
  EMOTION_MIGRATION_BOUNDARY,
} from './character/emotion.js';
export {
  EMOTION_BASELINE_VALENCE,
  EMOTION_BASELINE_AROUSAL,
  EMOTION_DECAY_POINTS_PER_WORLD_HOUR,
  EMOTION_STIMULUS_DELTA_MIN,
  EMOTION_STIMULUS_DELTA_MAX,
  clampEmotionValue,
  computeDecayedEmotion,
  computeStimulusEmotion,
  applyEmotionStimulus,
  advanceEmotionDecay,
} from './character/emotion-simulation.js';
export {
  MEMORY_CONTENT_MAX_LENGTH,
  MEMORY_TYPE_MAX_LENGTH,
  MAX_WORKING_MEMORY_ITEMS,
  MEMORY_SOURCE_TYPES,
  MEMORY_RECORD_FIELDS,
  MEMORY_RECORD_REQUIRED_FIELDS,
  WORKING_MEMORY_ENTRY_FIELDS,
  createMemoryId,
  validateMemoryRecord,
  validateWorkingMemoryEntry,
  validateWorkingMemoryIds,
} from './character/memory.js';
export {
  MEMORY_STORE_INPUT_FIELDS,
  WORKING_MEMORY_UPDATE_FIELDS,
  applyMemoryStoredToDraft,
  applyWorkingMemoryToDraft,
  storeMemory,
  setWorkingMemory,
} from './character/memory-simulation.js';
export {
  MEMORY_RETRIEVAL_SORTS,
  MEMORY_RETRIEVAL_DEFAULT_SORT,
  MEMORY_RETRIEVAL_DEFAULT_LIMIT,
  MEMORY_RETRIEVAL_MAX_LIMIT,
  MEMORY_RETRIEVAL_QUERY_FIELDS,
  retrieveMemories,
} from './character/memory-retrieval.js';
export { CharacterRepository } from './character/character-repository.js';
export {
  NEED_DEFINITION_FIELDS, THRESHOLD_RULE_FIELDS, MAX_NEED_MILLI,
  LEGACY_COMPAT_PROFILE_ID, HEALTH_PENALTY_MILLI_PER_CADENCE,
  HEALTH_PENALTY_NEED_THRESHOLD_MILLI, HEALTH_PENALTY_CADENCE_TICKS,
  LEGACY_NEED_DEFAULTS, LEGACY_RECOVERY_DELTAS_MILLI,
  ceilDiv, validateNeedDefinition, createNeedDefinitionRegistry,
  resolveNeedDefinitions, createLegacyCompatNeedDefinitions,
  computeDrift, computeRecovery, computeThresholdCrossingTick,
  isBeyondThreshold, initialThresholdFlags, evaluateThresholdTransitions,
} from './character/biology-rules.js';
export {
  LIFE_STATE_STATUSES, NEED_STATE_V2_FIELDS, LIFE_STATE_V2_FIELDS, LIFE_ACTIVITY_V2_FIELDS,
  validateNeedStateV2, createNeedStateV2, validateLifeStateV2, createLifeStateV2,
} from './character/life-state-schema.js';
export {
  BIOLOGY_EVENT_TYPES, findLifeStateV2, evaluateLifeStateV2, evaluateNeeds,
  applyNeedDriftToDraft, applyThresholdCrossedToDraft, applyHealthToDraft, applyLifecycleToDraft,
  applyNeedDrift, advanceAge,
  needDriftAppliedReducer, needThresholdCrossedReducer, healthChangedReducer,
  characterIncapacitatedReducer, characterDiedReducer, lifecycleAdvancedReducer,
  applyBiologyAdvance, applyHealthEffect, recoverMissingCharacter, advanceCharacterAge,
} from './character/biology-simulation.js';
export {
  migrateLifeStateV1ToV2, applyMigratedToDraft, lifeStateMigratedReducer,
  migrateCharacterLifeState, migrateAllLifeStates,
} from './character/life-state-migration.js';
export {
  MOTIVATION_STATUSES, MOTIVATION_FIELDS, MOTIVATION_RULE_FIELDS, MOTIVATION_MERGE_RULES,
  NEED_BAND_LOW_MAX_MILLI, NEED_BAND_HIGH_MIN_MILLI, bandOfNeed,
  validateMotivation, createMotivationId, validateMotivationRule,
  createMotivationRuleRegistry, resolveMotivationRules,
  needBandsMet, beliefTagsMet, relationshipTagsMet, evaluateMotivationTriggers,
  applyMotivationCreatedToDraft, applyMotivationUpdatedToDraft, applyMotivationCandidates,
  motivationCreatedReducer, motivationUpdatedReducer, motivationExpiredReducer,
} from './psychology/motivation.js';
export {
  INTERNAL_CONFLICT_STATUSES, INTERNAL_CONFLICT_FIELDS, INCOMPATIBILITY_FIELDS,
  validateInternalConflict, createInternalConflictId, createConflictPolicy,
  resolveConflictPolicy, pairQualifies, computeConflictTension, evaluateInternalConflicts,
  applyInternalConflictCreatedToDraft, applyInternalConflictResolvedToDraft,
  internalConflictCreatedReducer, internalConflictResolvedReducer,
} from './psychology/internal-conflict.js';
export {
  EMOTION_V2_FIELDS, EMOTION_STIMULUS_RULE_FIELDS,
  validateEmotionStateV2, createEmotionStateV2, adaptEmotionV1ToV2,
  evaluateEmotionStimulus, advanceEmotionDecayOnDraft, getPsychologySnapshot,
  applyMotivationEvaluation, applyInternalConflictEvaluation,
  updateMotivationStatus, expireMotivations, resolveInternalConflict,
} from './psychology/psychology-simulation.js';
export {
  OBSERVATION_MODALITIES, OBSERVATION_FIELDS, OBSERVATION_INPUT_FIELDS, OBSERVATION_RESULTS,
  DEFAULT_VISUAL_RANGE_TILES, isJsonSafeValue, validateObservationRecord,
  createObservationId, createPredicateRegistry, resolvePredicateRegistry,
  validateObservationValue, createObservation, bresenhamLine, canObserve,
  applyObservationRecordedToDraft, observationRecordedReducer,
} from './perception/observation.js';
export {
  BELIEF_STATUSES, BELIEF_FIELDS, EVIDENCE_LINK_FIELDS, EVIDENCE_STANCES,
  KNOWLEDGE_FACT_FIELDS, KNOWLEDGE_ACCESS_LEVELS, EVIDENCE_TOTAL_CAP,
  createPropositionKey, createBeliefId, createEvidenceId, createKnowledgeFactId,
  validateBeliefRecord, validateEvidenceLink, validateKnowledgeFact,
  computeEvidenceWeight, computeEvidenceTotals, computeBeliefConfidence,
  findBelief, findObservation, applyEvidenceToDraft,
  applyBeliefCreatedToDraft, applyBeliefEvidenceAddedToDraft, applyBeliefUpdatedToDraft,
  applyKnowledgeAcquiredToDraft,
  beliefCreatedReducer, beliefEvidenceAddedReducer, beliefDisputedReducer,
  beliefRetractedReducer, knowledgeAcquiredReducer,
} from './perception/belief.js';
export {
  getBelief, getKnownFacts, ingestObservation, updateBeliefFromEvidence, retractBelief,
} from './perception/perception-engine.js';
export {
  MEMORY_LIFECYCLE_STATUSES, MEMORY_RETENTION_CLASSES, MEMORY_LIFECYCLE_FIELDS,
  CONSOLIDATION_GROUP_FIELDS, CONSOLIDATION_GROUP_STATUSES, MEMORY_CAPTURE_RULE_FIELDS,
  validateMemoryLifecycleMetadata, validateConsolidationGroup, createConsolidationGroupId,
  validateMemoryCaptureRule, createMemoryCaptureRuleRegistry, resolveMemoryCaptureRule,
  renderObservationContent, findMemoryLifecycle, getMemoryLifecycle,
  applyMemoryCapturedToDraft, applyMemoryLifecycleUpdatedToDraft, applyMemoryConsolidatedToDraft,
  memoryCapturedReducer, memoryReinforcedReducer, memoryArchivedReducer, memoryConsolidatedReducer,
  captureMemory, reinforceMemory, archiveMemory, createConsolidationGroup, commitConsolidation,
} from './character/memory-lifecycle.js';
export {
  GOAL_STATUSES, GOAL_TERMINAL_STATUSES, GOAL_FIELDS, GOAL_RULE_FIELDS,
  GOAL_UPDATE_MODES, GOAL_TARGET_SELECTOR_KINDS, GOAL_DEADLINE_KINDS,
  validateGoal, createGoalId, validateGoalRule, createGoalRuleRegistry,
  resolveGoalRules, generateGoalCandidates, findGoal,
  applyGoalCreatedToDraft, applyGoalUpdatedToDraft, applyGoalCandidatesToDraft,
  goalCreatedReducer, goalUpdatedReducer, goalCompletedReducer, goalFailedReducer,
  goalCancelledReducer,
  upsertGoals, completeGoal, cancelGoal, setGoalSuspended, sweepGoalDeadlines,
} from './cognition/goal.js';
export {
  DECISION_RECORD_FIELDS, DECISION_POSITIVE_COMPONENTS, DECISION_PENALTY_COMPONENTS,
  DECISION_SCORE_WEIGHTS, DECISION_MAX_CANDIDATES, DEFAULT_DECISION_POLICY_VERSION,
  DECISION_REJECTION,
  validateDecisionRecord, createCandidateId, createDecisionId, scoreCandidate,
  evaluateActionCandidates, findDecisionRecord,
  applyDecisionRecordedToDraft, decisionRecordedReducer, recordDecisions,
} from './cognition/decision.js';
export {
  PLAN_STATUSES, PLAN_STEP_STATUSES, PLAN_FIELDS, PLAN_STEP_FIELDS,
  PLANNER_DEFAULT_BUDGET, PLAN_REPLAN_COOLDOWN_TICKS, PLAN_MAX_REPLAN_PER_TICK,
  PLANNER_ERRORS,
  validatePlan, validatePlanStep, createPlanId, findPlan, findPlanStep,
  planGoalCreation,
  applyPlanCreatedToDraft, applyPlanUpdatedToDraft, applyPlanStepUpdatedToDraft,
  applyPlanStepWithPlanToDraft, applyPlanReplannedToDraft,
  planCreatedReducer, planActivatedReducer, planStepStartedReducer,
  planStepCompletedReducer, planStepFailedReducer, planBlockedReducer,
  planReplannedReducer,
  createPlan, activatePlan, startPlanStep, advancePlan, replanPlan,
} from './cognition/planner.js';
export {
  COGNITION_COOLDOWN_TICKS, getLastDecisionTick, runCognitionCycle,
} from './cognition/autonomy.js';
export {
  WORLD_MAP_FIELDS, TILE_FIELDS, PORTAL_FIELDS, OCCUPANCY_MODES,
  MAP_MAX_DIMENSION, MAP_MAX_TILES,
  validateTileRecord, validatePortal, validateWorldMap, buildUniformTiles,
  createWorldMap, findMap, tileIndex, getTile, isInBounds,
  applyMapCreatedToDraft, applyMapUpdatedToDraft,
  mapCreatedReducer, tileUpdatedReducer, createMap, updateTile,
} from './spatial/map-schema.js';
export {
  OCCUPANCY_FIELDS, TILE_RESERVATION_FIELDS, TILE_RESERVATION_STATUSES,
  DEFAULT_RESERVATION_TTL_TICKS,
  validateOccupancy, validateTileReservation, createReservationId,
  findOccupancy, findEntityPosition, findReservation, activeReservationsFor,
  compareReservations, sortReservations,
  canOccupy, getOccupants,
  applyEntityMovedToDraft, applyReservationCreatedToDraft,
  applyReservationUpdatedToDraft,
  moveReservedReducer, tileReservationReleasedReducer, tileReservationExpiredReducer,
  placeEntity, reserveTile, releaseReservation, sweepReservations,
} from './spatial/occupancy.js';
export {
  PATH_RESULTS, PATHFINDING_DEFAULT_MAX_EXPANSIONS, NEIGHBOR_ORDER,
  findPath, isRouteCurrent,
} from './spatial/pathfinding.js';
export {
  MOVEMENT_FIELDS, MOVEMENT_STATUSES, MOVE_BLOCKED_REASONS,
  DEFAULT_MOVEMENT_POLICY_VERSION,
  validateMovement, createMovementId, stepDurationTicks,
  findMovement, findMovementByEntity,
  applyMovementStartedToDraft, applyMovementUpdatedToDraft,
  movementStartedReducer, movementUpdatedReducer, entityMovedReducer,
  moveBlockedReducer, portalTraversedReducer,
  startMovement, advanceMovement, reserveNextTile, cancelMovement,
  traversePortal, interpolateRoutePosition,
} from './spatial/movement.js';
export {
  ACTION_DEFINITION_FIELDS, DURATION_KINDS, INTERRUPTION_POLICIES,
  RESOURCE_COST_FIELDS,
  validateActionDefinition, createActionRegistry, resolveActionRegistry,
  kindMatches, plannedDurationTicks, cloneActionDefinition,
} from './action/action-definition.js';
export {
  ACTION_INSTANCE_FIELDS, ACTION_INSTANCE_STATUSES,
  ACTION_INSTANCE_TERMINAL_STATUSES,
  validateActionInstance, createActionInstanceId, createActionInstance,
  findActionInstance,
  applyActionInstanceCreatedToDraft, applyActionInstanceUpdatedToDraft,
  actionProposedReducer, actionProgressReducer,
} from './action/action-instance.js';
export {
  ACTION_RESERVATION_FIELDS, ACTION_RESERVATION_STATUSES,
  ACTION_REJECTION_REASONS, ACTION_FAILURE_CODES,
  validateActionReservation, createActionReservationId,
  findActionReservation, heldMilliForResource,
  applyActionReservationsToDraft,
  actionStartedReducer, actionCompletedReducer, actionFailedReducer,
  actionInterruptedReducer, actionRejectedReducer,
  validateAction, proposeAction, startAction, completeAction,
  interruptAction, reportActionProgress,
  compareProposals, sortProposals, resolveProposals,
} from './action/action-resolver.js';
export {
  RELATIONSHIP_FIELDS, RELATIONSHIP_AXES, RELATIONSHIP_STATUSES,
  INTERACTION_RULE_FIELDS,
  validateRelationship, validateInteractionRule, createRelationshipId,
  getRelationship, findRelationshipById,
  applyRelationshipUpdatedToDraft, relationshipUpdatedReducer,
  recordInteractionOutcome, updateRelationship,
} from './society/relationship.js';
export {
  GROUP_FIELDS, GROUP_ROLE_FIELDS, GROUP_STATUSES, MEMBERSHIP_COMMANDS,
  validateGroup, validateGroupRole, createGroupId, createGroupRoleId,
  findGroup, getGroupRoles, findGroupRole,
  applyGroupUpdatedToDraft, applyGroupRoleUpdatedToDraft,
  groupCreatedReducer, groupDissolvedReducer,
  memberJoinedReducer, memberLeftReducer, memberRemovedReducer,
  roleAssignedReducer,
  createGroup, changeMembership, dissolveGroup, assignRole,
} from './society/group.js';
export {
  GROUP_DECISION_FIELDS, GROUP_DECISION_STATUSES, GROUP_VOTE_FIELDS,
  VOTE_VALUES, NORM_FIELDS, NORM_STATUSES, NORM_VIOLATION_FIELDS,
  POLITICAL_CLAIM_FIELDS, POLITICAL_CLAIM_STATUSES, POLITICAL_CRISIS_FIELDS,
  validateGroupDecision, validateGroupVote, validateNorm,
  validateNormViolation, validatePoliticalClaim, validatePoliticalCrisis,
  createGroupDecisionId, createNormId, createPoliticalClaimId,
  findGroupDecision, getGroupVotes, findNorm, findPoliticalClaim,
  applyGroupDecisionUpdatedToDraft, applyVoteCastToDraft,
  applyNormCreatedToDraft, applyNormViolationRecordedToDraft,
  applyPoliticalClaimUpdatedToDraft, applyPoliticalCrisisOpenedToDraft,
  groupDecisionProposedReducer, voteCastReducer, groupDecisionResolvedReducer,
  normCreatedReducer, normViolationRecordedReducer,
  politicalClaimOpenedReducer, politicalClaimUpdatedReducer,
  politicalCrisisOpenedReducer,
  proposeGroupDecision, castVote, resolveGroupDecision,
  createNorm, evaluateNormViolation,
  openPoliticalClaim, updatePoliticalClaimSupport, evaluatePoliticalCrisis,
} from './society/governance.js';
export {
  CURRENCY_DEFINITION_FIELDS, ACCOUNT_FIELDS, ACCOUNT_STATUSES,
  POSTING_FIELDS, LEDGER_TRANSACTION_FIELDS,
  validateCurrencyDefinition, createCurrencyRegistry, resolveCurrencyRegistry,
  validateAccount, validateLedgerTransaction,
  createAccountId, createLedgerTransactionId,
  getAccount, findLedgerTransaction,
  applyAccountCreatedToDraft, applyLedgerPostedToDraft,
  accountCreatedReducer, ledgerPostedReducer,
  createAccount, postLedgerTransaction,
} from './economy/ledger.js';
export {
  ITEM_DEFINITION_FIELDS, INVENTORY_STACK_FIELDS,
  INVENTORY_RESERVATION_FIELDS, INVENTORY_RESERVATION_STATUSES,
  DEFAULT_INVENTORY_RESERVATION_TTL_TICKS,
  validateItemDefinition, createItemRegistry, resolveItemRegistry,
  validateInventoryStack, validateInventoryReservation,
  createInventoryStackId, createInventoryReservationId,
  getInventoryStack, findInventoryStack, getInventoryReservation,
  availableMilli,
  applyInventoryStackToDraft, applyInventoryReservationToDraft,
  inventoryStackCreatedReducer, inventoryReservedReducer,
  inventoryReleasedReducer, inventoryConsumedReducer,
  createInventoryStack, reserveInventory, releaseInventoryReservation,
  consumeReserved, sweepInventoryReservations,
} from './economy/inventory.js';
export {
  JOB_FIELDS, JOB_STATUSES,
  validateJob, createJobId, findJob, getJobsByEmployer,
  applyJobUpdatedToDraft, applyPayrollPostedToDraft,
  jobCreatedReducer, jobAccruedReducer, jobEndedReducer, payrollPostedReducer,
  createJob, accrueWages, runPayroll, terminateJob,
} from './economy/jobs.js';
export {
  RECIPE_FIELDS, RECIPE_COMPONENT_FIELDS, PRODUCTION_FIELDS,
  PRODUCTION_STATUSES,
  validateRecipe, createRecipeRegistry, resolveRecipeRegistry,
  validateProduction, createProductionId, findProduction,
  applyProductionUpdatedToDraft,
  productionStartedReducer, productionCompletedReducer, productionCancelledReducer,
  startProduction, completeProduction, cancelProduction,
} from './economy/production.js';
export {
  TRADE_OFFER_FIELDS, TRADE_OFFER_STATUSES, TRADE_MILLI_PER_ITEM,
  validateTradeOffer, tradeTotalMinor, createTradeOfferId, findTradeOffer,
  applyTradeOfferCreatedToDraft, applyTradeAcceptedToDraft,
  applyTradeOfferUpdatedToDraft,
  tradeOfferCreatedReducer, tradeAcceptedReducer, tradeExpiredReducer,
  createTradeOffer, acceptTradeOffer, expireTradeOffers,
} from './economy/trade.js';
export {
  WEATHER_STATE_FIELDS, WEATHER_CONDITION_FIELDS,
  WEATHER_DEFAULT_CADENCE_TICKS, WEATHER_TABLE_FIELDS,
  validateWeatherCondition, validateWeatherState, createWeatherTable,
  getWeather, getEnvironmentalModifiers,
  applyWeatherChangedToDraft, weatherChangedReducer,
  advanceWeather,
} from './ecology/weather.js';
export {
  RESOURCE_NODE_FIELDS, HABITAT_FIELDS,
  validateResourceNode, validateHabitat,
  getResourceNode, getHabitat,
  applyResourceNodeToDraft, applyHabitatToDraft,
  resourceNodeCreatedReducer, resourceHarvestedReducer,
  resourceRegeneratedReducer, resourceDepletedReducer,
  habitatCreatedReducer, habitatStressChangedReducer,
  createResourceNode, harvestResource, regenerateResource,
  createHabitat, updateHabitatStress,
} from './ecology/resources.js';
export {
  CONFLICT_CASE_FIELDS, CONFLICT_TYPES, CONFLICT_STATUSES,
  CONFLICT_INTENTS, CONFLICT_INTENT_STATUSES, CONFLICT_PARTICIPANT_FIELDS,
  CONFLICT_RESOLUTION_FIELDS, PARTICIPANT_OUTCOME_FIELDS,
  CONFLICT_RESOLUTION_POLICIES, CRIME_FIELDS, CRIME_STATUSES,
  validateConflictCase, validateConflictParticipant, validateConflictResolution,
  validateCrimeRecord,
  createConflictId, createCrimeId,
  findConflictCase, getConflictParticipants, findConflictResolution, findCrimeRecord,
  applyConflictCaseToDraft, applyConflictParticipantToDraft, applyCrimeRecordToDraft,
  conflictProposedReducer, conflictOpenedReducer, conflictPausedReducer,
  conflictResolvedReducer, conflictAbortedReducer, conflictIntentRecordedReducer,
  crimeRecordedReducer, crimeValidatedReducer, crimeDismissedReducer,
  proposeConflict, activateConflict, pauseConflict, abortConflict,
  submitConflictIntent, resolveConflict,
  recordCrime, validateCrime, dismissCrime,
} from './conflict/conflict.js';
export {
  WAR_FIELDS, WAR_STATUSES,
  validateWarState, createWarId, findWar, applyWarToDraft,
  warDeclaredReducer, warActivatedReducer, ceasefireAcceptedReducer, warEndedReducer,
  declareWar, activateWar, offerCeasefire, endWar,
} from './conflict/war.js';
export {
  QUEST_DEFINITION_FIELDS, OBJECTIVE_DEFINITION_FIELDS, REWARD_DEFINITION_FIELDS,
  REWARD_KINDS, QUEST_INSTANCE_FIELDS, QUEST_STATUSES, OBJECTIVE_STATE_FIELDS,
  OBJECTIVE_STATE_STATUSES, REWARD_STATES, SHARE_POLICIES, BUILT_IN_PREDICATE_IDS,
  BUILT_IN_QUEST_PREDICATES,
  validateObjectiveDefinition, validateRewardDefinition, validateQuestDefinition,
  validateObjectiveState, validateQuestInstance,
  createQuestPredicateRegistry, resolveQuestPredicateRegistry,
  createQuestDefinitionRegistry, resolveQuestDefinitionRegistry,
  createQuestInstanceId, findQuestDefinition, findQuestInstance, getQuestInstancesByOwner,
  applyQuestDefinitionToDraft, applyQuestInstanceToDraft,
  questDefinitionRegisteredReducer, questOfferedReducer, questAcceptedReducer,
  questObjectiveUpdatedReducer, questCompletedReducer, questFailedReducer,
  questAbandonedReducer, questRewardClaimedReducer,
  registerQuestDefinition, offerQuest, acceptQuest, evaluateQuestProgress,
  sweepQuestDeadlines, completeQuest, failQuest, abandonQuest, claimQuestReward,
} from './quest/quest.js';
export {
  WORLD_FLAG_FIELDS, WORLD_FLAG_VALUE_TYPES, WORLD_FLAG_SCOPES, NARRATIVE_TEXT_FIELDS,
  validateWorldFlag, validateNarrativeText,
  findWorldFlag, getWorldFlags, createNarrativeTextId,
  applyWorldFlagToDraft, applyNarrativeTextToDraft,
  worldFlagChangedReducer, narrativeTextRecordedReducer,
  setWorldFlag, recordNarrativeText, getNarrativeLog,
} from './quest/narrative-state.js';
export {
  PLAYER_INTENT_FIELDS, PLAYER_INTENT_TYPES, PLAYER_INTENT_RECORD_FIELDS,
  PLAYER_INTENT_RECORD_STATUSES, PLAYER_INTENT_REJECTION_REASONS,
  PLAYER_DEFAULT_MAX_LAG_TICKS,
  validatePlayerIntent, validatePlayerIntentRecord, createPlayerIntent,
  findPlayerIntentRecord, getPlayerIntentRecords,
  applyPlayerIntentRecordToDraft,
  playerIntentRecordedReducer, playerIntentRejectedReducer,
  submitPlayerIntent,
} from './player/player-engine.js';
export {
  AI_REQUEST_FIELDS, AI_OUTPUT_KINDS, AI_OUTPUT_FIELDS, INTENT_CANDIDATE_FIELDS,
  AI_RESPONSE_RECORD_FIELDS, AI_RESPONSE_STATUSES, AI_FALLBACKS,
  hashContext, hashAIOutput,
  validateAIRequest, validateIntentCandidate, validateAIOutput, validateAIResponseRecord,
  createAIRequest, findAIResponseRecord, getAIProposals,
  applyAIResponseRecordToDraft,
  aiResponseRecordedReducer, aiProposalRecordedReducer,
  requestAIResponse,
} from './ai/ai-gateway.js';
export {
  READ_MODEL_KIND, READ_MODEL_SCHEMA_VERSION,
  buildWorldReadModel, assertReadModelFresh, getCharacterView,
  createWorldReadModelStore,
} from './presentation/world-read-model.js';
export {
  ASSET_ENTRY_FIELDS, ASSET_DIRECTIONS, FALLBACK_ASSET_ID,
  validateAssetEntry, createAssetManifest, resolveAsset,
} from './perchance/pixel2d/asset-manifest.js';
export {
  DEFAULT_KEYMAP, DIRECTION_KEYS, STEP_MOVE_DELTAS,
  createPixel2DInputAdapter, createStepMoveExecutor,
} from './perchance/pixel2d/input-adapter.js';
export {
  TIME_CONTROL_BUTTONS, describeTimeControls, createTimeControls,
} from './perchance/pixel2d/ui-time-controls.js';
export {
  DEFAULT_CAMERA, DEFAULT_VIEWPORT, DEFAULT_ENTITY_TYPE,
  interpolateSpritePosition, buildFrame, drawFrame,
} from './perchance/pixel2d/renderer.js';
export {
  SNAPSHOT_ENVELOPE_V2_KIND, SNAPSHOT_ENVELOPE_V2_SCHEMA_VERSION,
  HASH_ALGORITHM_VERSION, SNAPSHOT_ENVELOPE_V2_FIELDS,
  SESSION_STATE_FIELDS, SESSION_LIFECYCLE_STATUSES, PENDING_ADVANCE_FIELDS,
  validateSessionState, normalizeSessionState, createSnapshotEnvelopeV2, validateSnapshotEnvelopeV2,
  isSnapshotEnvelopeV2, detectSnapshotSchemaVersion, assertSupportedSnapshotSchema,
  loadSnapshotEnvelopeV2, restoreEnvelopeIntoManager, envelopeFromManager,
} from './persistence/snapshot-envelope.js';
export {
  MIGRATION_STEP_FIELDS,
  validateMigrationStep, createMigrationRegistry, resolveMigrationPath,
  SNAPSHOT_V1_TO_V2_MIGRATION, DEFAULT_MIGRATION_REGISTRY, migrateSnapshot,
} from './persistence/migration-registry.js';
export {
  ACTIVE_POINTER_KIND, ACTIVE_POINTER_FIELDS, createTwoSlotJournal,
} from './persistence/recovery.js';
export {
  LOD_CLASSES, CRITICAL_KINDS, LOD_POLICY_FIELDS, DEFAULT_LOD_POLICY,
  createLodPolicy, resolveLodClass, explainLodDecision, isLodEnabled,
  compareFullVsAggregate,
} from './performance/lod-policy.js';
export {
  summarizeProfileResults, profileSimulation, formatProfileReport,
} from './performance/profiling.js';
export { registerCharacter } from './character/register-character.js';
export { createMemoryDatabase, createKvDatabase } from './persistence/database.js';
export { WorldRepository, InMemoryWorldRepository, KvWorldRepository } from './persistence/world-repository.js';
export { SESSION_STATUSES, SESSION_DEFAULT_NUMERATOR, SESSION_DEFAULT_DENOMINATOR, SESSION_DEFAULT_MAX_FRAME_DELTA_MS, SESSION_MAX_DIAGNOSTICS, computeFrameMinutes, createSessionDriver } from './core/session-driver.js';
export {
  SCHEDULED_TASK_FIELDS,
  SCHEDULED_TASK_STATUSES,
  SCHEDULER_DEFAULT_RETRY_BACKOFF_TICKS,
  createScheduledTaskId,
  validateScheduledTask,
  compareScheduledTasks,
  nextCadenceTick,
  computeNextBoundary,
  nextPendingDueTick,
} from './core/scheduled-task.js';
export {
  SCHEDULE_TASK_INPUT_FIELDS,
  CANCEL_TASK_INPUT_FIELDS,
  applyScheduledToDraft,
  applyCancelledToDraft,
  applyRescheduledToDraft,
  applyTaskOutcomesToDraft,
  applyCompletedToDraft,
  scheduleTask,
  cancelTask,
  getScheduledTasks,
  getNextScheduledDueTick,
  createGlobalScheduler,
  scheduledTaskScheduledReducer,
  scheduledTaskCancelledReducer,
  scheduledTaskRescheduledReducer,
  scheduledTaskCompletedReducer,
} from './core/global-scheduler.js';
export {
  ADVANCE_CAUSES,
  RUNTIME_MAX_IDEMPOTENCY_KEYS,
  createLegacyLifeSimulationHandler,
  createWorldRuntime,
} from './core/world-runtime.js';
export { runM0Tests, runDeterministicScenario, runIntegratedScenario } from './tests/run-tests.js';
export { TEST_SUITE_VERSION } from './tests/run-tests.js';

export {
  LIFE_NEED_IDS,
  LIFE_ACTION_IDS,
  DEFAULT_VILLAGE_LOCATIONS,
  ActionRegistry,
  createInitialLifeState,
  createDefaultLocations,
  buildGeneratedNpc,
  generatePopulation,
  createDefaultActionRegistry,
  tickCharacterScheduler,
  advanceLifeSimulation,
} from './character/character-simulation.js';
