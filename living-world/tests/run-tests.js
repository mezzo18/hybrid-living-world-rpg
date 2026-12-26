// Harness tes M0: menjalankan semua suite (clock, world, determinism) dan
// mengembalikan ringkasan terstruktur. Dipakai UI index.html dan page_eval.
// Kegagalan satu tes tidak menghentikan suite lain — semua hasil dilaporkan.
import { getClockTests } from './clock.test.js';
import { getWorldTests } from './world.test.js';
import { getDeterminismTests } from './determinism.test.js';
import { getTransactionIntegrityTests } from './transaction-integrity.test.js';
import { getSnapshotIntegrityTests } from './snapshot-integrity.test.js';
import { getPersistenceTests } from './persistence.test.js';
import { getIntegrationTests } from './integration.test.js';
import { getEventContractTests } from './event-contract.test.js';
import { getCanonicalSerializationTests } from './canonical-serialization.test.js';
import { getRngStateTests } from './rng-state.test.js';
import { getEventReplayTests } from './event-replay.test.js';
import { getCharacterSchemaTests } from './character-schema.test.js';
import { getCharacterFactoryTests } from './character-factory.test.js';
import { getCharacterIntegrationTests } from './character-integration.test.js';
import { getCharacterRulesTests } from './character-rules.test.js';
import { getCharacterRulesHardeningTests } from './character-rules-hardening.test.js';
import { getCharacterSimulationTests } from './character-simulation.test.js';
import { getPersonalityTests } from './personality.test.js';
import { getEmotionTests } from './emotion.test.js';
import { getEmotionSimulationTests } from './emotion-simulation.test.js';
import { getEmotionReplayTests } from './emotion-replay.test.js';
import { getMemoryTests } from './memory.test.js';
import { getMemorySimulationTests } from './memory-simulation.test.js';
import { getMemoryRetrievalTests } from './memory-retrieval.test.js';
import { getSystemRegistryTests } from './system-registry.test.js';
import { getTransactionOwnershipTests } from './transaction-ownership.test.js';
import { getSessionDriverTests } from './session-driver.test.js';
import { getSessionPendingTests } from './session-pending.test.js';
import { getGlobalSchedulerTests } from './global-scheduler.test.js';
import { getWorldRuntimeTests } from './world-runtime.test.js';
import { getOwnershipBarrierTests } from './ownership-barrier.test.js';
import { getRuntimePurityTests } from './runtime-purity.test.js';
import { getLifeStateTests } from './life-state.test.js';
import { getBiologySimulationTests } from './biology-simulation.test.js';
import { getLifeStateMigrationTests } from './life-state-migration.test.js';
import { getMotivationTests } from './motivation.test.js';
import { getInternalConflictTests } from './internal-conflict.test.js';
import { getPsychologySimulationTests } from './psychology-simulation.test.js';
import { getObservationTests } from './observation.test.js';
import { getBeliefTests } from './belief.test.js';
import { getPerceptionEngineTests } from './perception-engine.test.js';
import { getMemoryLifecycleTests } from './memory-lifecycle.test.js';
import { getGoalTests } from './goal.test.js';
import { getDecisionTests } from './decision.test.js';
import { getPlannerTests } from './planner.test.js';
import { getAutonomyTests } from './autonomy.test.js';
import { getMapSchemaTests } from './map-schema.test.js';
import { getOccupancyTests } from './occupancy.test.js';
import { getPathfindingTests } from './pathfinding.test.js';
import { getMovementTests } from './movement.test.js';
import { getActionDefinitionTests } from './action-definition.test.js';
import { getActionInstanceTests } from './action-instance.test.js';
import { getActionResolverTests } from './action-resolver.test.js';
import { getRelationshipTests } from './relationship.test.js';
import { getGroupTests } from './group.test.js';
import { getGovernanceTests } from './governance.test.js';
import { getLedgerTests } from './ledger.test.js';
import { getInventoryTests } from './inventory.test.js';
import { getJobTests } from './jobs.test.js';
import { getProductionTests } from './production.test.js';
import { getTradeTests } from './trade.test.js';
import { getWeatherTests } from './weather.test.js';
import { getResourceTests } from './resources.test.js';
import { getConflictTests } from './conflict.test.js';
import { getWarTests } from './war.test.js';
import { getQuestTests } from './quest.test.js';
import { getNarrativeStateTests } from './narrative-state.test.js';
import { getPlayerEngineTests } from './player-engine.test.js';
import { getAIGatewayTests } from './ai-gateway.test.js';
import { getWorldReadModelTests } from './world-read-model.test.js';
import { getPixel2DTests } from './pixel2d.test.js';
import { getPixelIntegrationTests } from './pixel-integration.test.js';
import { getSystemBoundaryTests } from './system-boundary.test.js';
import { getTransactionBoundaryTests } from './transaction-boundary.test.js';
import { getArchitectureAuditTests } from './architecture-audit.test.js';
import { getSessionPersistenceTests } from './session-persistence.test.js';
import { getSnapshotEnvelopeTests } from './snapshot-envelope.test.js';
import { getJournalAmbiguousTests } from './journal-ambiguous.test.js';
import { getLodPolicyTests } from './lod-policy.test.js';
import { WorldManager, ENGINE_VERSION } from '../core/world-manager.js';

export { runIntegratedScenario } from './integration-scenario.js';

/**
 * Versi test suite (Independent Execution Compatibility): diekspor bundle agar
 * runner independen melaporkan testSuiteVersion dari kode aktual yang dijalankan,
 * bukan dari konstanta yang disalin. Stage engine adalah ENGINE_VERSION dari
 * world-manager.js (m2.17.0 sejak B13 v1.4; hash skenario standar tidak berubah).
 */
export const TEST_SUITE_VERSION = 'M2.17.0';

const SUITES = [
  ['clock', getClockTests],
  ['world', getWorldTests],
  ['determinism', getDeterminismTests],
  ['transaction', getTransactionIntegrityTests],
  ['snapshot', getSnapshotIntegrityTests],
  ['persistence', getPersistenceTests],
  ['integration', getIntegrationTests],
  ['event-contract', getEventContractTests],
  ['serialization', getCanonicalSerializationTests],
  ['rng-state', getRngStateTests],
  ['event-replay', getEventReplayTests],
  ['character-schema', getCharacterSchemaTests],
  ['character-factory', getCharacterFactoryTests],
  ['character-integration', getCharacterIntegrationTests],
  ['character-rules', getCharacterRulesTests],
  ['character-rules-hardening', getCharacterRulesHardeningTests],
  ['character-simulation', getCharacterSimulationTests],
  ['personality', getPersonalityTests],
  ['emotion', getEmotionTests],
  ['emotion-simulation', getEmotionSimulationTests],
  ['emotion-replay', getEmotionReplayTests],
  ['memory', getMemoryTests],
  ['memory-simulation', getMemorySimulationTests],
  ['memory-retrieval', getMemoryRetrievalTests],
  ['system-registry', getSystemRegistryTests],
  ['transaction-ownership', getTransactionOwnershipTests],
  ['session-driver', getSessionDriverTests],
  ['session-pending', getSessionPendingTests],
  ['global-scheduler', getGlobalSchedulerTests],
  ['world-runtime', getWorldRuntimeTests],
  ['ownership-barrier', getOwnershipBarrierTests],
  ['runtime-purity', getRuntimePurityTests],
  ['life-state', getLifeStateTests],
  ['biology-simulation', getBiologySimulationTests],
  ['life-state-migration', getLifeStateMigrationTests],
  ['motivation', getMotivationTests],
  ['internal-conflict', getInternalConflictTests],
  ['psychology-simulation', getPsychologySimulationTests],
  ['observation', getObservationTests],
  ['belief', getBeliefTests],
  ['perception-engine', getPerceptionEngineTests],
  ['memory-lifecycle', getMemoryLifecycleTests],
  ['goal', getGoalTests],
  ['decision', getDecisionTests],
  ['planner', getPlannerTests],
  ['autonomy', getAutonomyTests],
  ['map-schema', getMapSchemaTests],
  ['occupancy', getOccupancyTests],
  ['pathfinding', getPathfindingTests],
  ['movement', getMovementTests],
  ['action-definition', getActionDefinitionTests],
  ['action-instance', getActionInstanceTests],
  ['action-resolver', getActionResolverTests],
  ['relationship', getRelationshipTests],
  ['group', getGroupTests],
  ['governance', getGovernanceTests],
  ['ledger', getLedgerTests],
  ['inventory', getInventoryTests],
  ['jobs', getJobTests],
  ['production', getProductionTests],
  ['trade', getTradeTests],
  ['weather', getWeatherTests],
  ['resources', getResourceTests],
  ['conflict', getConflictTests],
  ['war', getWarTests],
  ['quest', getQuestTests],
  ['narrative-state', getNarrativeStateTests],
  ['player-engine', getPlayerEngineTests],
  ['ai-gateway', getAIGatewayTests],
  ['world-read-model', getWorldReadModelTests],
  ['pixel2d', getPixel2DTests],
  ['pixel-integration', getPixelIntegrationTests],
  ['system-boundary', getSystemBoundaryTests],
  ['transaction-boundary', getTransactionBoundaryTests],
  ['architecture-audit', getArchitectureAuditTests],
  ['session-persistence', getSessionPersistenceTests],
  ['snapshot-envelope', getSnapshotEnvelopeTests],
  ['journal-ambiguous', getJournalAmbiguousTests],
  ['lod-policy', getLodPolicyTests],
];

export async function runM0Tests() {
  const results = [];
  for (const [suiteName, getTests] of SUITES) {
    let tests;
    try {
      tests = getTests();
    } catch (err) {
      results.push({ suite: suiteName, name: '(suite gagal dimuat)', pass: false, detail: String((err && err.message) ?? err) });
      continue;
    }
    for (const test of tests) {
      try {
        const detail = await test.run();
        results.push({ suite: suiteName, name: test.name, pass: true, detail: typeof detail === 'string' ? detail : '' });
      } catch (err) {
        results.push({ suite: suiteName, name: test.name, pass: false, detail: String((err && err.message) ?? err) });
      }
    }
  }
  const passed = results.filter(r => r.pass).length;
  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    ok: results.length > 0 && passed === results.length,
    results,
  };
}

/**
 * Skenario deterministik standar untuk perbandingan antar-AI / antar-runtime.
 * Urutan langkahnya TETAP — AI mana pun yang menjalankan engine ini
 * (m1.0.0; hash standar tidak berubah sejak m0.1.0) dengan
 * langkah yang sama harus memperoleh finalHash & finalTick yang sama persis.
 * @param {number|string} [seed]
 */
export function runDeterministicScenario(seed = 12345) {
  const steps = [
    ['advanceMinutes', 60],
    ['advanceHours', 5],
    ['advanceDays', 3],
    ['advanceMinutes', 90],
    ['advanceDays', 27],
  ];
  const manager = new WorldManager({ worldId: 'living-village-01', seed });
  for (const [method, amount] of steps) manager[method](amount);
  const state = manager.getState();
  return {
    kind: 'living-world-m0-scenario',
    engineVersion: ENGINE_VERSION,
    rulesetVersion: state.rulesetVersion,
    worldId: state.worldId,
    seed: String(seed),
    steps,
    finalTick: state.currentTime.tick,
    finalTime: state.currentTime,
    revision: state.revision,
    eventIds: state.eventLog.map(e => e.id),
    eventTypes: state.eventLog.map(e => e.type),
    finalHash: manager.hash(),
  };
}
