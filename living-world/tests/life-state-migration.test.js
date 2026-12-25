// Suite B4 LifeState Migration — M1.1 → V2 (Blueprint v1.4 §77.3):
// pemetaan eksak (need×1000, health×1000, activity, inventory legacy
// deterministik), default legacy + diagnostic, need tak dikenal
// gagal, kemurnian (sumber tak berubah, dua migrasi identik),
// konflik occupancy gagal total, layanan manager + replay.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { createInitialLifeState, generatePopulation } from '../character/character-simulation.js';
import { evaluateLifeStateV2 } from '../character/biology-simulation.js';
import {
  migrateAllLifeStates,
  migrateCharacterLifeState,
  migrateLifeStateV1ToV2,
} from '../character/life-state-migration.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function characterFixture(id = 'npc_000001', ageTicks = 12345) {
  return {
    identity: { id, name: 'Tes Warga' },
    biological: { speciesId: 'human', sex: 'female', ageTicks, heightMeters: 1.6, massKg: 55 },
  };
}

export function getLifeStateMigrationTests() {
  return [
    {
      name: 'B4 §77.3 migrasi dasar persis: need/health ×1000, activity, inventory legacy, umur karakter',
      run() {
        const old = createInitialLifeState('npc_000001', 100);
        old.workHours = 37;
        const result = migrateLifeStateV1ToV2(old, characterFixture(), 100);
        const v2 = result.lifeStateV2;
        assertEqual(v2.schemaVersion, 2);
        assertEqual(v2.needs.hunger.valueMilli, 20000);
        assertEqual(v2.needs.thirst.valueMilli, 20000);
        assertEqual(v2.needs.fatigue.valueMilli, 15000);
        assertEqual(v2.needs.hunger.remainderNumerator, 0);
        assertEqual(v2.healthMilli, 100000);
        assertEqual(v2.status, 'active');
        assertEqual(v2.inventoryRef, 'legacy-inventory:npc_000001');
        assertDeepEqual(result.legacyInventory, {
          id: 'legacy-inventory:npc_000001', characterId: 'npc_000001', foodUnits: 40, waterUnits: 45,
        }, 'kuantitas inventaris lama dipertahankan');
        assertDeepEqual(v2.activity, {
          activityId: 'IDLE', startedTick: 100, lastProgressTick: 100,
          completionTick: null, actionInstanceId: null,
        });
        assertEqual(v2.ageTicks, 12345, 'umur dari Character biological, tanpa tambah ganda');
        assertEqual(v2.positionRef, 'village-home');
        assertEqual(v2.homeLocationId, 'village-home');
        assertEqual(v2.jobRef, 'general-worker');
        assertEqual(v2.lastUpdatedTick, 100);
        assertEqual(result.compatibility.workHours, 37, 'workHours hanya di metadata kompatibilitas');
        assertEqual(result.compatibility.workLocationId, 'village-workshop');
        assertDeepEqual(result.diagnostics, []);
      },
    },
    {
      name: 'B4 §77.3 need inti hilang → default legacy + diagnostic eksplisit',
      run() {
        const old = createInitialLifeState('npc_000001', 0);
        delete old.needs.thirst;
        const result = migrateLifeStateV1ToV2(old, characterFixture(), 0);
        assertEqual(result.lifeStateV2.needs.thirst.valueMilli, 20000);
        assertDeepEqual(result.diagnostics, [{ code: 'NEED_DEFAULTED', needId: 'thirst', defaultValue: 20 }]);
      },
    },
    {
      name: 'B4 §77.3 need tak dikenal / bentuk V1 rusak / karakter mismatch → migrasi gagal',
      run() {
        const old = createInitialLifeState('npc_000001', 0);
        assertThrows(
          () => migrateLifeStateV1ToV2({ ...old, needs: { ...old.needs, energi: 10 } }, characterFixture(), 0),
          'MIGRATION_UNKNOWN_NEED');
        assertThrows(
          () => migrateLifeStateV1ToV2({ ...old, health: 101 }, characterFixture(), 0),
          'MIGRATION_INVALID');
        assertThrows(
          () => migrateLifeStateV1ToV2({ ...old, needs: { ...old.needs, hunger: 140 } }, characterFixture(), 0),
          'MIGRATION_INVALID');
        const noInventory = { ...old }; delete noInventory.inventory;
        assertThrows(
          () => migrateLifeStateV1ToV2(noInventory, characterFixture(), 0),
          'MIGRATION_INVENTORY_MISSING');
        assertThrows(
          () => migrateLifeStateV1ToV2(old, characterFixture('npc_999999'), 0),
          'MIGRATION_CHARACTER_MISMATCH');
      },
    },
    {
      name: 'B4 §77.3 migrasi murni: sumber tak berubah & dua migrasi dari snapshot sama identik kanonik',
      run() {
        const old = createInitialLifeState('npc_000001', 42);
        old.needs.hunger = 96;
        const character = characterFixture();
        const oldBefore = canonicalClone(old);
        const charBefore = canonicalClone(character);
        const a = migrateLifeStateV1ToV2(old, character, 42);
        const b = migrateLifeStateV1ToV2(old, character, 42);
        assertEqual(stableStringify(a), stableStringify(b), 'dua migrasi identik kanonik');
        assertDeepEqual(old, oldBefore, 'old snapshot tidak bermutasi');
        assertDeepEqual(character, charBefore, 'character tidak bermutasi');
        // Flag threshold diinisialisasi dari nilai kini TANPA efek retroaktif:
        assertEqual(a.lifeStateV2.needs.hunger.thresholdFlags['starvation-health-penalty'], true);
        const projection = evaluateLifeStateV2(a.lifeStateV2, 42, 102);
        assertEqual(
          projection.crossings.filter(c => c.needId === 'hunger').length, 0,
          'tidak ada crossing retroaktif untuk flag yang sudah true');
      },
    },
    {
      name: 'B4 §77.3 konflik occupancy menggagalkan migrasi; lokasi tak dikenal gagal; klaim pemilik sama sah',
      run() {
        const old = createInitialLifeState('npc_000001', 0);
        assertThrows(
          () => migrateLifeStateV1ToV2(old, characterFixture(), 0, {
            occupancyClaims: [{ occupancyKey: 'village-home', characterId: 'npc_000002' }],
          }),
          'MIGRATION_OCCUPANCY_CONFLICT');
        const ok = migrateLifeStateV1ToV2(old, characterFixture(), 0, {
          occupancyClaims: [{ occupancyKey: 'village-home', characterId: 'npc_000001' }],
        });
        assertEqual(ok.lifeStateV2.positionRef, 'village-home');
        assertThrows(
          () => migrateLifeStateV1ToV2(old, characterFixture(), 0, {
            knownLocationIds: ['tempat-lain'],
          }),
          'MIGRATION_LOCATION_UNKNOWN');
      },
    },
    {
      name: 'B4 §77.3 layanan manager: migrateAll + idempoten + V1 utuh + replay LIFE_STATE_MIGRATED persis',
      run() {
        const w = new WorldManager({ worldId: 'b4-mig-village', seed: 4242 });
        generatePopulation(w, 3);
        const v1Before = canonicalClone(w.getState().lifeStates);
        const before = w.snapshot();
        const mark = before.state.eventLog.length;
        const result = migrateAllLifeStates(w);
        assertDeepEqual(result.migratedIds, ['npc_000001', 'npc_000002', 'npc_000003']);
        assertEqual(w.getLifeStatesV2().length, 3);
        for (const entry of w.getLifeStatesV2()) {
          assertEqual(entry.inventoryRef, 'legacy-inventory:' + entry.characterId);
          assertEqual(entry.needs.hunger.valueMilli, 20000);
          assertEqual(w.getLifeState(entry.characterId).characterId, entry.characterId);
        }
        assertDeepEqual(w.getState().lifeStates, v1Before, 'LifeState V1 sumber tidak diubah layanan');
        assertEqual(w.getState().legacyInventories.length, 3);
        assertEqual(w.getState().legacyInventories[0].foodUnits, 40);
        const events = canonicalClone(w.getState().eventLog.slice(mark));
        assertDeepEqual(events.map(e => e.type), ['LIFE_STATE_MIGRATED', 'LIFE_STATE_MIGRATED', 'LIFE_STATE_MIGRATED']);
        const replay = replayEvents(before, events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        const hashAfter = w.hash();
        const again = migrateAllLifeStates(w);
        assertDeepEqual(again.migratedIds, []);
        assertEqual(again.skippedIds.length, 3);
        assertEqual(w.hash(), hashAfter, 'migrasi kedua idempoten tanpa event/mutasi');
        const single = migrateCharacterLifeState(w, 'npc_000001');
        assertEqual(single.alreadyMigrated, true);
      },
    },
    {
      name: 'B4 §77.3 kegagalan layanan tidak mengubah manager (hash & event log utuh)',
      run() {
        const w = new WorldManager({ worldId: 'b4-mig-village', seed: 99 });
        generatePopulation(w, 1);
        const hashBefore = w.hash();
        const eventsBefore = w.getState().eventLog.length;
        assertThrows(() => migrateCharacterLifeState(w, 'npc_404'), 'MIGRATION_SOURCE_NOT_FOUND');
        assertEqual(w.hash(), hashBefore);
        assertEqual(w.getState().eventLog.length, eventsBefore);
      },
    },
  ];
}
