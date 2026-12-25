// Suite B10 Resources & Habitat (§86.1/86.3): regenerasi
// rasional split-invariance (gaya NeedState), clamp capacity
// membersihkan remainder, harvest atomik tanpa overdraw,
// depleted menyusul pada stok nol, stress habitat ter-clamp.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import {
  createHabitat,
  createResourceNode,
  getHabitat,
  getResourceNode,
  harvestResource,
  regenerateResource,
  updateHabitatStress,
  validateHabitat,
  validateResourceNode,
} from '../ecology/resources.js';
import { assert, assertDeepEqual, assertEqual } from './assert.js';

function managerWithNode(worldId = 'b10-res-hutan', seed = 1902, overrides = {}) {
  const w = new WorldManager({ worldId, seed });
  const created = createResourceNode(w, {
    id: 'node_tes', regionId: 'hutan', resourceType: 'timber',
    quantityMilli: 3000, capacityMilli: 10000,
    regenerationNumerator: 7, regenerationDenominator: 60,
    ...overrides,
  });
  assertEqual(created.ok, true, JSON.stringify(created.result ?? ''));
  return { w, node: created.node };
}

export function getResourceTests() {
  return [
    {
      name: 'B10 §86.1 validasi node & habitat (depleted iff nol; remainder < denominator)',
      run() {
        const { node } = managerWithNode('b10-res-validation', 1901);
        assert(validateResourceNode(node).valid);
        assert(!validateResourceNode({ ...node, depleted: true }).valid);
        assert(!validateResourceNode({ ...node, remainder: 60 }).valid);
        assert(!validateResourceNode({ ...node, quantityMilli: 10001 }).valid);
        assert(validateHabitat({
          id: 'hab_tes', regionId: 'hutan', biomeId: 'forest',
          carryingCapacity: 10, stressMilli: 0, tags: [],
        }).valid);
      },
    },
    {
      name: 'B10 §86.1 harvest parsial lalu habis: RESOURCE_HARVESTED lalu RESOURCE_DEPLETED menyusul',
      run() {
        const { w } = managerWithNode('b10-res-harvest', 1903);
        const before = w.snapshot();
        const partial = harvestResource(w, 'node_tes', 1000, 'npc_000001');
        assertEqual(partial.ok, true);
        assertEqual(partial.node.quantityMilli, 2000);
        assertEqual(partial.node.depleted, false);
        const last = harvestResource(w, 'node_tes', 2000, 'npc_000001');
        assertEqual(last.ok, true);
        assertEqual(last.node.quantityMilli, 0);
        assertEqual(last.node.depleted, true);
        assertDeepEqual(last.events.map(e => e.type), ['RESOURCE_HARVESTED', 'RESOURCE_DEPLETED']);
        const replay = replayEvents(before, [...partial.events, ...last.events],
          { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      },
    },
    {
      name: 'B10 §86.1 overdraw ditolak INSUFFICIENT_RESOURCE tanpa mutasi',
      run() {
        const { w } = managerWithNode('b10-res-overdraw', 1904);
        const hash = w.hash();
        const result = harvestResource(w, 'node_tes', 3001, 'npc_000001');
        assertEqual(result.ok, false);
        assertEqual(result.reason, 'INSUFFICIENT_RESOURCE');
        assertEqual(result.availableMilli, 3000);
        assertEqual(w.hash(), hash);
      },
    },
    {
      name: 'B10 §86.1 regenerasi split-invariance: +10 lalu +10 ≡ +20 (quantity & remainder sama)',
      run() {
        const { w } = managerWithNode('b10-res-regen', 1905, {
          quantityMilli: 0, capacityMilli: 100000,
        });
        const once = regenerateResource(w, 'node_tes', { toTick: 20 });
        assertEqual(once.gainedMilli, 2);
        assertEqual(once.node.remainder, 20);

        const other = managerWithNode('b10-res-regen-b', 1905, {
          quantityMilli: 0, capacityMilli: 100000,
        });
        const step1 = regenerateResource(other.w, 'node_tes', { toTick: 10 });
        assertEqual(step1.gainedMilli, 1);
        const step2 = regenerateResource(other.w, 'node_tes', { toTick: 20 });
        assertEqual(step2.node.quantityMilli, once.node.quantityMilli);
        assertEqual(step2.node.remainder, once.node.remainder);
        assertEqual(step2.node.updatedTick, once.node.updatedTick);
      },
    },
    {
      name: 'B10 §86.1 capacity clamp: quantity penuh & remainder dibersihkan',
      run() {
        const { w } = managerWithNode('b10-res-clamp', 1906, {
          quantityMilli: 99990, capacityMilli: 100000,
          regenerationNumerator: 10, regenerationDenominator: 60,
        });
        const regrown = regenerateResource(w, 'node_tes', { toTick: 600 });
        assertEqual(regrown.node.quantityMilli, 100000);
        assertEqual(regrown.node.remainder, 0);
        assertEqual(regrown.gainedMilli, 10);
      },
    },
    {
      name: 'B10 §86.3 habitat stress ter-clamp 0..100000; harvest berhabitat menaikkan stress',
      run() {
        const { w } = managerWithNode('b10-res-habitat', 1907);
        const habitat = createHabitat(w, {
          id: 'hab_hutan', regionId: 'hutan', biomeId: 'forest',
          carryingCapacity: 50, stressMilli: 0, tags: ['timber'],
        });
        assertEqual(habitat.ok, true);
        const up = updateHabitatStress(w, 'hab_hutan', { deltaMilli: 50000 });
        assertEqual(up.habitat.stressMilli, 50000);
        const down = updateHabitatStress(w, 'hab_hutan', { deltaMilli: -200000 });
        assertEqual(down.habitat.stressMilli, 0, 'clamp bawah 0');
        const noop = updateHabitatStress(w, 'hab_hutan', { deltaMilli: -5 });
        assertEqual(noop.changed, false);
        assertEqual(noop.events.length, 0);
        harvestResource(w, 'node_tes', 500, 'npc_000001', { habitatId: 'hab_hutan' });
        assertEqual(getHabitat(w.getState(), 'hab_hutan').stressMilli, 1000);
        assertEqual(getResourceNode(w.getState(), 'node_tes').quantityMilli, 2500);
      },
    },
  ];
}
