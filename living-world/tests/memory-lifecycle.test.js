// Suite B7a Memory Lifecycle (§80): capture dari observasi eksplisit
// lewat aturan terdaftar (direct/reported/inferred, threshold,
// modalitas, source event, cap per tick, duplikat idempoten),
// reinforce/archive metadata terpisah (record immutable, retrieval
// M2.3.1 tidak terpengaruh), konsolidasi terurut & atomik dengan
// replay persis, validasi tertutup.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { generatePopulation } from '../character/character-simulation.js';
import { ingestObservation } from '../perception/perception-engine.js';
import { retrieveMemories } from '../character/memory-retrieval.js';
import {
  archiveMemory,
  captureMemory,
  commitConsolidation,
  createConsolidationGroup,
  getMemoryLifecycle,
  reinforceMemory,
  renderObservationContent,
  validateConsolidationGroup,
  validateMemoryCaptureRule,
  validateMemoryLifecycleMetadata,
} from '../character/memory-lifecycle.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function rule(over = {}) {
  return {
    ruleId: 'capture-visual',
    sourceEventTypes: [],
    requiredObservationModalities: ['visual'],
    minImportanceMilli: 10000,
    minConfidenceMilli: 50000,
    maxPerTick: 10,
    retentionClass: 'episodic',
    policyVersion: 'tes-v1',
    ...over,
  };
}

function managerWithObservation(over = {}) {
  const w = new WorldManager({ worldId: 'b7a-village', seed: 2468 });
  generatePopulation(w, 2);
  const ingested = ingestObservation(w, {
    observerId: 'npc_000001', observedEntityId: 'npc_000002',
    predicate: 'location', value: 'village-workshop', modality: 'visual',
    reliabilityMilli: 90000, ...over,
  });
  return { w, observation: ingested.observation };
}

export function getMemoryLifecycleTests() {
  return [
    {
      name: 'B7a §80.3 capture direct: record + metadata, confidence=reliability, replay persis',
      run() {
        const { w, observation } = managerWithObservation();
        const before = w.snapshot();
        const result = captureMemory(w, {
          ownerId: 'npc_000001', observationId: observation.id, importanceMilli: 40000,
        }, rule());
        assertEqual(result.ok, true, JSON.stringify(result.result ?? result));
        assertEqual(result.memory.sourceType, 'direct');
        assertEqual(result.memory.confidence, 0.9);
        assertEqual(result.memory.importance, 0.4);
        assertEqual(result.memory.content, renderObservationContent(observation));
        assertEqual(result.metadata.status, 'active');
        assertEqual(result.metadata.retentionClass, 'episodic');
        assertEqual(result.metadata.memoryId, result.memory.id);
        assertDeepEqual(result.events.map(e => e.type), ['MEMORY_STORED', 'MEMORY_CAPTURED']);
        const replay = replayEvents(before, result.events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      },
    },
    {
      name: 'B7a §80.3 capture reported: observer lain → sourceType reported + sourceCharacterId',
      run() {
        const w = new WorldManager({ worldId: 'b7a-village', seed: 1357 });
        generatePopulation(w, 2);
        const ingested = ingestObservation(w, {
          observerId: 'npc_000002', observedEntityId: 'npc_000001',
          predicate: 'location', value: 'pasar', modality: 'visual', reliabilityMilli: 80000,
        });
        const result = captureMemory(w, {
          ownerId: 'npc_000001', observationId: ingested.observation.id, importanceMilli: 30000,
        }, rule());
        assertEqual(result.ok, true, JSON.stringify(result.result ?? result));
        assertEqual(result.memory.sourceType, 'reported');
        assertEqual(result.memory.sourceCharacterId, 'npc_000002');
      },
    },
    {
      name: 'B7a §80.3 inferred hanya lewat aturan inferensi terdaftar + evidenceIds nyata',
      run() {
        const { w, observation } = managerWithObservation();
        const hash = w.hash();
        assertThrows(() => captureMemory(w, {
          ownerId: 'npc_000001', observationId: observation.id, importanceMilli: 40000,
          inferenceRuleId: 'infer-1', evidenceIds: [observation.id],
        }, rule()), 'CAPTURE_REJECTED');
        assertEqual(w.hash(), hash, 'penolakan tanpa efek');
        const result = captureMemory(w, {
          ownerId: 'npc_000001', observationId: observation.id, importanceMilli: 40000,
          inferenceRuleId: 'infer-1', evidenceIds: [observation.id],
        }, rule(), { inferenceRules: new Set(['infer-1']) });
        assertEqual(result.ok, true);
        assertEqual(result.memory.sourceType, 'inferred');
        assertThrows(() => captureMemory(w, {
          ownerId: 'npc_000001', observationId: observation.id, importanceMilli: 40000,
          inferenceRuleId: 'infer-1', evidenceIds: [],
        }, rule(), { inferenceRules: ['infer-1'] }), 'evidenceIds');
      },
    },
    {
      name: 'B7a §80.3 threshold & modalitas & sourceEventTypes ditegakkan; kegagalan tanpa mutasi',
      run() {
        const { w, observation } = managerWithObservation({ reliabilityMilli: 40000 });
        const target = (inputOver, ruleOver) => () => captureMemory(w, {
          ownerId: 'npc_000001', observationId: observation.id, importanceMilli: 40000, ...inputOver,
        }, rule(ruleOver));
        const hash = w.hash();
        assertThrows(target({}, { minConfidenceMilli: 50000 }), 'CAPTURE_REJECTED', 'confidence observasi di bawah min');
        assertThrows(target({ importanceMilli: 5000 }, {}), 'CAPTURE_REJECTED', 'importance di bawah min');
        assertThrows(target({}, { requiredObservationModalities: ['auditory'] }), 'CAPTURE_REJECTED', 'modalitas');
        assertThrows(target({}, { sourceEventTypes: ['TIME_ADVANCED'] }), 'CAPTURE_REJECTED', 'sourceEventTypes');
        assertEqual(w.hash(), hash);
      },
    },
    {
      name: 'B7a §80.3 duplikat capture idempoten & cap maxPerTick per owner-tick',
      run() {
        const { w, observation } = managerWithObservation();
        const first = captureMemory(w, {
          ownerId: 'npc_000001', observationId: observation.id, importanceMilli: 40000,
        }, rule({ maxPerTick: 1 }));
        assertEqual(first.ok, true);
        const hash = w.hash();
        const dup = captureMemory(w, {
          ownerId: 'npc_000001', observationId: observation.id, importanceMilli: 40000,
        }, rule({ maxPerTick: 1 }));
        assertEqual(dup.duplicate, true);
        assertEqual(dup.events.length, 0);
        assertEqual(w.hash(), hash, 'duplikat tidak dihitung cap & tanpa event');
        const other = ingestObservation(w, {
          observerId: 'npc_000001', observedEntityId: 'npc_000002',
          predicate: 'location', value: 'pasar', modality: 'visual', reliabilityMilli: 90000,
        });
        assertThrows(() => captureMemory(w, {
          ownerId: 'npc_000001', observationId: other.observation.id, importanceMilli: 40000,
        }, rule({ maxPerTick: 1 })), 'maxPerTick');
      },
    },
    {
      name: 'B7a §80.4 reinforce menaikkan count & tick; bukti tak dikenal ditolak',
      run() {
        const { w, observation } = managerWithObservation();
        const captured = captureMemory(w, {
          ownerId: 'npc_000001', observationId: observation.id, importanceMilli: 40000,
        }, rule());
        w.advanceMinutes(30);
        const reinforced = reinforceMemory(w, captured.memory.id, { observationId: observation.id });
        assertEqual(reinforced.ok, true, JSON.stringify(reinforced.result ?? reinforced));
        assertEqual(reinforced.metadata.reinforcementCount, 1);
        assertEqual(reinforced.metadata.lastReinforcedTick, 30);
        assertThrows(() => reinforceMemory(w, captured.memory.id, { observationId: 'obs_hilang' }), 'OBSERVATION_NOT_FOUND');
        assertThrows(() => reinforceMemory(w, 'mem_hilang', { observationId: observation.id }), 'MEMORY_LIFECYCLE_NOT_FOUND');
        assertEqual(getMemoryLifecycle(w.getState(), captured.memory.id).reinforcementCount, 1);
        assertEqual(getMemoryLifecycle(w.getState(), 'mem_hilang'), null);
      },
    },
    {
      name: 'B7a §80.4 archive soft: record utuh byte-identik & retrieval tetap menemukan; reinforce mengaktifkan lagi',
      run() {
        const { w, observation } = managerWithObservation();
        const captured = captureMemory(w, {
          ownerId: 'npc_000001', observationId: observation.id, importanceMilli: 40000,
        }, rule());
        const recordBefore = w.getMemory(captured.memory.id);
        w.advanceMinutes(10);
        const archived = archiveMemory(w, captured.memory.id, 'tes-retensi');
        assertEqual(archived.ok, true);
        assertEqual(archived.metadata.status, 'archived');
        assertEqual(archived.metadata.archivedTick, 10);
        assertDeepEqual(w.getMemory(captured.memory.id), recordBefore, 'MemoryRecord immutable tidak berubah');
        const retrieved = retrieveMemories(w, { ownerId: 'npc_000001' });
        assert(retrieved.memories.some(m => m.id === captured.memory.id),
          'retrieval M2.3.1 tidak terfilter metadata lifecycle');
        const noop = archiveMemory(w, captured.memory.id);
        assertEqual(noop.changed, false);
        const revived = reinforceMemory(w, captured.memory.id, { observationId: observation.id });
        assertEqual(revived.metadata.status, 'active');
        assertEqual(revived.metadata.archivedTick, null);
      },
    },
    {
      name: 'B7a §80.3 konsolidasi: anggota terurut timestamp↑+ID↑, commit atomik, sumber utuh, replay persis',
      run() {
        const w = new WorldManager({ worldId: 'b7a-village', seed: 8642 });
        generatePopulation(w, 2);
        const captureAt = (value, tick) => {
          const ingested = ingestObservation(w, {
            observerId: 'npc_000001', observedEntityId: 'npc_000002',
            predicate: 'location', value, modality: 'visual', reliabilityMilli: 80000,
          }, { tick });
          return captureMemory(w, {
            ownerId: 'npc_000001', observationId: ingested.observation.id, importanceMilli: 40000,
          }, rule()).memory;
        };
        const a = captureAt('desa', 0);
        w.advanceMinutes(10);
        const b = captureAt('pasar', 10);
        w.advanceMinutes(10);
        const c = captureAt('rumah', 20);
        const recordsBefore = [a, b, c].map(m => w.getMemory(m.id));
        const group = createConsolidationGroup(w, 'npc_000001', [c.id, a.id, b.id]);
        assertDeepEqual(group.memberMemoryIds, [a.id, b.id, c.id], 'timestamp tick naik dari input acak');
        assertEqual(group.status, 'open');
        const before = w.snapshot();
        const committed = commitConsolidation(w, group, { content: 'Ringkasan lokasi?' });
        assertEqual(committed.ok, true, JSON.stringify(committed.result ?? committed));
        assertEqual(committed.group.status, 'committed');
        assertEqual(committed.summaryMemory.sourceType, 'inferred');
        assertEqual(committed.summaryMemory.confidence, 0.8, 'confidence minimum anggota');
        assertDeepEqual(committed.events.map(e => e.type), ['MEMORY_STORED', 'MEMORY_CAPTURED', 'MEMORY_CONSOLIDATED']);
        for (let i = 0; i < 3; i++) {
          assertDeepEqual(w.getMemory([a, b, c][i].id), recordsBefore[i], 'record sumber tidak berubah');
          const meta = getMemoryLifecycle(w.getState(), [a, b, c][i].id);
          assertEqual(meta.status, 'consolidated');
          assertEqual(meta.consolidationGroupId, group.id);
        }
        const replay = replayEvents(before, committed.events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        assertThrows(() => commitConsolidation(w, committed.group, { content: 'lagi' }), 'open');
      },
    },
    {
      name: 'B7a §80.3 konsolidasi lintas-owner / kelas beda / anggota hilang gagal total tanpa mutasi',
      run() {
        const { w, observation } = managerWithObservation();
        const mine = captureMemory(w, {
          ownerId: 'npc_000001', observationId: observation.id, importanceMilli: 40000,
        }, rule()).memory;
        const otherIngest = ingestObservation(w, {
          observerId: 'npc_000002', observedEntityId: 'npc_000001',
          predicate: 'location', value: 'pasar', modality: 'visual', reliabilityMilli: 90000,
        });
        const theirs = captureMemory(w, {
          ownerId: 'npc_000002', observationId: otherIngest.observation.id, importanceMilli: 40000,
        }, rule()).memory;
        const semantic = ingestObservation(w, {
          observerId: 'npc_000001', observedEntityId: 'npc_000002',
          predicate: 'keterampilan', value: 'memasak', modality: 'visual', reliabilityMilli: 90000,
        });
        const semanticMemory = captureMemory(w, {
          ownerId: 'npc_000001', observationId: semantic.observation.id, importanceMilli: 40000,
        }, rule({ retentionClass: 'semantic' })).memory;
        const hash = w.hash();
        assertThrows(() => createConsolidationGroup(w, 'npc_000001', [mine.id, theirs.id]), 'CONSOLIDATION_OWNER_MISMATCH');
        assertThrows(() => createConsolidationGroup(w, 'npc_000001', [mine.id, semanticMemory.id]), 'CONSOLIDATION_CLASS_MISMATCH');
        assertThrows(() => createConsolidationGroup(w, 'npc_000001', ['mem_hilang']), 'MEMORY_NOT_FOUND');
        assertEqual(w.hash(), hash, 'grup ditolak utuh, state tidak berubah');
      },
    },
    {
      name: 'B7a §80.2 validasi tertutup metadata/grup/aturan + template renderer eksak',
      run() {
        const { w, observation } = managerWithObservation();
        const captured = captureMemory(w, {
          ownerId: 'npc_000001', observationId: observation.id, importanceMilli: 40000,
        }, rule());
        const meta = captured.metadata;
        assert(validateMemoryLifecycleMetadata(meta).valid);
        assert(!validateMemoryLifecycleMetadata({ ...meta, liar: 1 }).valid);
        assert(!validateMemoryLifecycleMetadata({ ...meta, status: 'hilang' }).valid);
        assert(!validateMemoryLifecycleMetadata({ ...meta, archivedTick: null, status: 'archived' }).valid);
        const group = createConsolidationGroup(w, 'npc_000001', [captured.memory.id]);
        assert(validateConsolidationGroup(group).valid);
        assert(!validateConsolidationGroup({ ...group, status: 'committed' }).valid, 'committed wajib summaryMemoryId');
        assert(validateMemoryCaptureRule(rule()).valid);
        assert(!validateMemoryCaptureRule({ ...rule(), maxPerTick: -1 }).valid);
        assert(!validateMemoryCaptureRule({ ...rule(), retentionClass: 'abadi' }).valid);
        assertEqual(renderObservationContent(observation),
          'observed:location:' + JSON.stringify(observation.value));
      },
    },
  ];
}
