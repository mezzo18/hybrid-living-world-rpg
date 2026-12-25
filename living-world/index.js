// Barrel publik engine M0. UI dan tes mengimpor dari sini.
export { WORLD_CONTRACT_VERSION } from './shared/types/world.js';
export { EVENT_CONTRACT_VERSION } from './shared/types/event.js';
export { ACTION_CONTRACT_VERSION } from './shared/types/action.js';
export { CHARACTER_CONTRACT_VERSION } from './shared/types/character.js';
export { CONTRACT_VERSION, SYSTEM_IDS, DATA_OWNERSHIP, canSystemMutate, ownerOf } from './shared/contracts/system-contract.js';
export { stableStringify, canonicalClone } from './shared/utilities/stable-stringify.js';
export { hashString53, computeHash } from './shared/utilities/hash.js';
export { SeededRNG, hashSeed } from './core/seeded-rng.js';
export { WorldClock, DEFAULT_CALENDAR } from './core/world-clock.js';
export { EventBus } from './core/event-bus.js';
export { TransactionManager } from './core/transaction-manager.js';
export { validateWorldState, validateSnapshot } from './core/state-validator.js';
export { WorldManager, SNAPSHOT_KIND, SNAPSHOT_VERSION, ENGINE_VERSION } from './core/world-manager.js';
export { replayEvents, replayEventsWithEmotionMigration, EMOTION_COMPATIBILITY_POLICY, DEFAULT_REPLAY_REDUCERS, timeAdvancedReducer, locationsCreatedReducer, npcPopulationCreatedReducer, emotionStimulusAppliedReducer, emotionDecayAppliedReducer, memoryStoredReducer, workingMemoryUpdatedReducer } from './core/event-replay.js';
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
export { CharacterRepository } from './character/character-repository.js';
export { registerCharacter } from './character/register-character.js';
export { createMemoryDatabase, createKvDatabase } from './persistence/database.js';
export { WorldRepository, InMemoryWorldRepository, KvWorldRepository } from './persistence/world-repository.js';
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
