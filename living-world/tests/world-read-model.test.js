// Suite B12 WorldReadModel (§89.3): snapshot committed immutable,
// update hanya setelah revision commit, pending terpisah dari
// committed, stale terdeteksi eksplisit.
import { WorldManager } from '../core/world-manager.js';
import { generatePopulation } from '../character/character-simulation.js';
import {
  assertReadModelFresh,
  buildWorldReadModel,
  createWorldReadModelStore,
  getCharacterView,
} from '../presentation/world-read-model.js';
import { assert, assertEqual, assertThrows } from './assert.js';

function fakeState(overrides = {}) {
  return {
    worldId: 'dunia_tes', currentTime: { tick: 42 }, revision: 7,
    characters: [
      { identity: { id: 'npc_000001', name: 'Ana' } },
      { identity: { id: 'npc_000002', name: 'Bimo' } },
    ],
    occupancies: [{ mapId: 'map_1', x: 3, y: 2, entityIds: ['npc_000001'] }],
    ...overrides,
  };
}

export function getWorldReadModelTests() {
  return [
    {
      name: 'B12 §89.3 read model immutable (deep-frozen) & proyeksi karakter+posisi dari state',
      run() {
        const model = buildWorldReadModel(fakeState(), { engineVersion: 'tes' });
        assertEqual(model.kind, 'world-read-model');
        assertEqual(model.tick, 42);
        assertEqual(model.revision, 7);
        assert(Object.isFrozen(model));
        assert(Object.isFrozen(model.characters));
        assert(Object.isFrozen(model.characters[0]));
        assert(Object.isFrozen(model.characters[0].position));
        assertThrows(() => { model.tick = 99; });
        const ana = getCharacterView(model, 'npc_000001');
        assertEqual(ana.name, 'Ana');
        assertEqual(ana.position.x, 3);
        assertEqual(ana.position.mapId, 'map_1');
        assertEqual(getCharacterView(model, 'npc_000002').position, null);
        assertEqual(getCharacterView(model, 'hantu'), null);
      },
    },
    {
      name: 'B12 §89.3 store: model basi sampai update(); update tanpa perubahan = identitas sama',
      run() {
        const w = new WorldManager({ worldId: 'b12-readmodel-store', seed: 2701 });
        generatePopulation(w, 2);
        const store = createWorldReadModelStore(w);
        const first = store.getCurrent();
        assertEqual(store.update(), first, 'revision tak berubah → model identik');
        w.advanceMinutes(5);
        assertEqual(store.getCurrent(), first, 'model lama tetap sampai update (committed-only)');
        assertThrows(() => assertReadModelFresh(first, w.getState()), 'READ_MODEL_STALE');
        const second = store.update();
        assert(second !== first);
        assertEqual(second.tick, 5);
        assertEqual(assertReadModelFresh(second, w.getState()), true);
      },
    },
    {
      name: 'B12 §89.3 pending command terpisah tegas dari committed di status UI',
      run() {
        const w = new WorldManager({ worldId: 'b12-readmodel-pending', seed: 2702 });
        generatePopulation(w, 1);
        const store = createWorldReadModelStore(w);
        const committedBefore = store.getCurrent();
        store.setPending('npc_000001:1', 'move-to');
        const status = store.getStatus();
        assertEqual(status.committed.revision, committedBefore.revision);
        assertEqual(status.pending.length, 1);
        assertEqual(status.pending[0].intentId, 'npc_000001:1');
        assertEqual(store.getCurrent(), committedBefore, 'pending tidak masuk model committed');
        assert(!JSON.stringify(store.getCurrent()).includes('move-to'));
        store.clearPending('npc_000001:1');
        assertEqual(store.getStatus().pending.length, 0);
      },
    },
    {
      name: 'B12 §89.3 buildWorldReadModel murni: state sumber tidak dimutasi',
      run() {
        const state = fakeState();
        const snapshotBefore = JSON.stringify(state);
        buildWorldReadModel(state);
        assertEqual(JSON.stringify(state), snapshotBefore);
      },
    },
  ];
}
