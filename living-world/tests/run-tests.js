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
import { WorldManager, ENGINE_VERSION } from '../core/world-manager.js';

export { runIntegratedScenario } from './integration-scenario.js';

/**
 * Versi test suite (Independent Execution Compatibility): diekspor bundle agar
 * runner independen melaporkan testSuiteVersion dari kode aktual yang dijalankan,
 * bukan dari konstanta yang disalin. Stage engine adalah ENGINE_VERSION dari
 * world-manager.js (m2.3.0 sejak M2.3.0; hash skenario standar tidak berubah).
 */
export const TEST_SUITE_VERSION = 'M2.3.0';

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
