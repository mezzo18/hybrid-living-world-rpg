// Suite B4 Biology Simulation — evaluator & layanan (Blueprint v1.4
// §77.4): evaluateNeeds murni, crossing bertick eksak, penalti
// kesehatan sekali per cadence, kematian terminal, layanan manager
// (drift/health/age) dengan replay reducer persis, chunk invariance.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { generatePopulation } from '../character/character-simulation.js';
import { createLifeStateV2 } from '../character/life-state-schema.js';
import { createNeedDefinitionRegistry } from '../character/biology-rules.js';
import {
  advanceCharacterAge,
  applyBiologyAdvance,
  applyHealthEffect,
  applyNeedDrift,
  evaluateLifeStateV2,
  evaluateNeeds,
  recoverMissingCharacter,
} from '../character/biology-simulation.js';
import { migrateAllLifeStates, migrateCharacterLifeState } from '../character/life-state-migration.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function entryV2(over = {}) {
  return createLifeStateV2('npc_000001', {
    tick: over.tick ?? 0,
    needsMilli: over.needsMilli ?? { hunger: 20000, thirst: 20000, fatigue: 15000 },
    healthMilli: over.healthMilli ?? 100000,
    ageTicks: over.ageTicks ?? 100000,
  });
}

function migratedManager(seed = 777) {
  const w = new WorldManager({ worldId: 'b4-village', seed });
  generatePopulation(w, 2);
  migrateAllLifeStates(w);
  return w;
}

export function getBiologySimulationTests() {
  return [
    {
      name: 'B4 §77.4 evaluateNeeds murni: proyeksi 60 tick tanpa mutasi readView',
      run() {
        const readView = { lifeStatesV2: [entryV2()] };
        const before = canonicalClone(readView);
        const result = evaluateNeeds('npc_000001', 0, 60, readView);
        assertEqual(result.needsAfter.hunger.valueMilli, 22000);
        assertEqual(result.needsAfter.thirst.valueMilli, 23000);
        assertEqual(result.needsAfter.fatigue.valueMilli, 19000);
        assertEqual(result.healthMilliAfter, 100000);
        assertDeepEqual(readView, before, 'readView tidak berubah');
        assertThrows(() => evaluateNeeds('npc_404', 0, 60, readView), 'tidak ditemukan');
        assertThrows(() => evaluateNeeds('npc_000001', 1, 60, readView), 'lastUpdatedTick');
      },
    },
    {
      name: 'B4 §77.2 crossing threshold tepat tick: hunger 94000 mencapai 95000 pada +30',
      run() {
        const entry = entryV2({ needsMilli: { hunger: 94000, thirst: 0, fatigue: 0 } });
        const result = evaluateLifeStateV2(entry, 0, 60);
        assertEqual(result.crossings.length, 1);
        assertEqual(result.crossings[0].tick, 30, 'crossing tepat di tick ke-30');
        assertEqual(result.crossings[0].valueMilli, 95000);
        assertEqual(result.crossings[0].effectId, 'starvation-health-penalty');
        assertEqual(result.needsAfter.hunger.thresholdFlags['starvation-health-penalty'], true);
      },
    },
    {
      name: 'B4 §77.2 threshold satu tick: urutan thresholdMilli↑ lalu effectId↑',
      run() {
        const registry = createNeedDefinitionRegistry([{
          id: 'energy', unit: 'milli-point', minMilli: 0, maxMilli: 100000,
          urgencyDirection: 'higher', driftNumeratorPerMinute: 6000, driftDenominator: 60,
          recoveryActionIds: [],
          thresholdRules: [
            { thresholdMilli: 50000, direction: 'rising', effectId: 'z-last', cooldownTicks: 0 },
            { thresholdMilli: 50000, direction: 'rising', effectId: 'a-first', cooldownTicks: 0 },
            { thresholdMilli: 51000, direction: 'rising', effectId: 'm-mid', cooldownTicks: 0 },
          ],
          policyVersion: 'tes',
        }]);
        const entry = createLifeStateV2('npc_000001', {
          tick: 0, needsMilli: { energy: 49000 },
          needDefinitions: registry,
        });
        const result = evaluateLifeStateV2(entry, 0, 60, { needDefinitions: registry });
        assertDeepEqual(result.crossings.map(c => c.effectId), ['a-first', 'z-last', 'm-mid']);
        assertDeepEqual(result.crossings.map(c => c.tick), [10, 10, 20]);
      },
    },
    {
      name: 'B4 §77.2 penalti kesehatan sekali per cadence 60 — bukan per need, hanya pada cadence selesai',
      run() {
        const both = entryV2({ needsMilli: { hunger: 96000, thirst: 97000, fatigue: 0 } });
        const r60 = evaluateLifeStateV2(both, 0, 60);
        assertEqual(r60.healthPenalties.length, 1, 'kedua need tinggi tetap satu penalti');
        assertEqual(r60.healthMilliAfter, 99000);
        const r120 = evaluateLifeStateV2(both, 0, 120);
        assertEqual(r120.healthPenalties.length, 2);
        assertEqual(r120.healthMilliAfter, 98000);
        // Belum ada cadence selesai dalam 59 tick → tanpa penalti meski melewati 95000.
        const rising = entryV2({ needsMilli: { hunger: 94900, thirst: 0, fatigue: 0 } });
        const r59 = evaluateLifeStateV2(rising, 0, 59);
        assertEqual(r59.healthPenalties.length, 0);
        assertEqual(r59.healthMilliAfter, 100000);
        const r60b = evaluateLifeStateV2(rising, 0, 60);
        assertDeepEqual(r60b.healthPenalties, [{ tick: 60, healthMilliAfter: 99000 }]);
      },
    },
    {
      name: 'B4 §77.1 kematian terminal: kesehatan 0 → deceased, proyeksi berikutnya beku',
      run() {
        const entry = entryV2({
          needsMilli: { hunger: 96000, thirst: 0, fatigue: 0 }, healthMilli: 1500,
        });
        const result = evaluateLifeStateV2(entry, 0, 180);
        assertEqual(result.statusAfter, 'deceased');
        assertEqual(result.deathTick, 120, 'penalti kedua pada tick 120 menghabiskan kesehatan');
        assertEqual(result.healthMilliAfter, 0);
        assertEqual(result.needsAfter.hunger.valueMilli, 100000, 'nilai beku pada tick kematian');
        const after = { ...result.needsAfter };
        const frozen = evaluateLifeStateV2(
          { ...entry, status: 'deceased', needs: after, lastUpdatedTick: 180 }, 180, 240);
        assertEqual(frozen.skipped, 'deceased');
        assertEqual(frozen.needsAfter.hunger.valueMilli, after.hunger.valueMilli, 'nilai beku');
        assertEqual(frozen.needsAfter.hunger.remainderNumerator, after.hunger.remainderNumerator);
        assertDeepEqual(frozen.needsAfter.hunger.thresholdFlags, after.hunger.thresholdFlags);
      },
    },
    {
      name: 'B4 §75/§77 chunk invariance evaluator: 120 == 60+60 persis (need, sisa, kesehatan, crossing)',
      run() {
        const entry = entryV2({ needsMilli: { hunger: 94000, thirst: 93000, fatigue: 10000 } });
        const direct = evaluateLifeStateV2(entry, 0, 120);
        const mid = evaluateLifeStateV2(entry, 0, 60);
        const midEntry = {
          ...entry, needs: mid.needsAfter, healthMilli: mid.healthMilliAfter, lastUpdatedTick: 60,
        };
        const second = evaluateLifeStateV2(midEntry, 60, 120);
        assertDeepEqual(second.needsAfter, direct.needsAfter);
        assertEqual(second.healthMilliAfter, direct.healthMilliAfter);
        assertDeepEqual(
          [...mid.crossings, ...second.crossings].map(c => c.effectId + '@' + c.tick),
          direct.crossings.map(c => c.effectId + '@' + c.tick));
      },
    },
    {
      name: 'B4 §77.4 applyNeedDrift draft helper + interval mismatch ditolak',
      run() {
        const draft = { lifeStatesV2: [entryV2()] };
        const projection = applyNeedDrift(draft, 'npc_000001', 0, 60);
        assertEqual(draft.lifeStatesV2[0].needs.hunger.valueMilli, 22000);
        assertEqual(draft.lifeStatesV2[0].lastUpdatedTick, 60);
        assertEqual(projection.needsAfter.thirst.valueMilli, 23000);
        assertThrows(() => applyNeedDrift(draft, 'npc_000001', 0, 120), 'lastUpdatedTick');
        assertThrows(() => applyNeedDrift(draft, 'npc_404', 60, 120), 'tidak ditemukan');
      },
    },
    {
      name: 'B4 §77.4 layanan manager applyBiologyAdvance: event resmi + replayEvents persis',
      run() {
        const w = migratedManager();
        const id = 'npc_000001';
        // §77.1: lastUpdatedTick <= tick dunia kini — toTick masa depan ditolak
        // sampai waktu dunia dimajukan lewat jalur resmi.
        assertThrows(() => applyBiologyAdvance(w, id, 60), 'melebihi tick dunia');
        w.advanceMinutes(60);
        const before = w.snapshot();
        const result = applyBiologyAdvance(w, id, 60);
        assertEqual(result.ok, true);
        assertEqual(result.changed, true);
        assertDeepEqual(result.events.map(e => e.type), ['NEED_DRIFT_APPLIED']);
        const entry = w.getLifeState(id);
        assertEqual(entry.needs.hunger.valueMilli, 22000);
        assertEqual(entry.needs.hunger.remainderNumerator, 0);
        const replay = replayEvents(before, canonicalClone(result.events), { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        const noop = applyBiologyAdvance(w, id, 60);
        assertEqual(noop.changed, false, 'toTick == lastUpdatedTick adalah no-op tanpa event');
        assertThrows(() => applyBiologyAdvance(w, id, 30), 'sebelum lastUpdatedTick');
      },
    },
    {
      name: 'B4 §77.4 layanan manager: penalti kesehatan tercatat HEALTH_CHANGED & replay persis',
      run() {
        const w = migratedManager();
        const id = 'npc_000001';
        // hunger awal 20000; +2250 tick drift = 95000 tepat; penalti pada cadence 2280.
        w.advanceMinutes(2250);
        const first = applyBiologyAdvance(w, id, 2250);
        assertEqual(first.ok, true, JSON.stringify(first.result ?? first));
        w.advanceMinutes(90);
        const before = w.snapshot();
        const result = applyBiologyAdvance(w, id, 2340);
        assertEqual(result.ok, true, JSON.stringify(result));
        assertEqual(result.healthPenalties.length >= 1, true);
        const types = result.events.map(e => e.type);
        assert(types.includes('HEALTH_CHANGED'), 'ada HEALTH_CHANGED: ' + types.join(','));
        const entry = w.getLifeState(id);
        assertDeepEqual(result.healthPenalties.map(p => p.tick), [2280, 2340],
          'penalti pada dua cadence sesudah 2250');
        assertEqual(entry.healthMilli,
          100000 - 1000 * (first.healthPenalties.length + result.healthPenalties.length),
          'kesehatan konsisten dengan seluruh penalti tercatat (termasuk thirst >=95000 sejak tick 1500)');
        const replay = replayEvents(before, canonicalClone(result.events), { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      },
    },
    {
      name: 'B4 §77.4 kematian via layanan: CHARACTER_DIED, lalu terminal (skip drift, tolak efek kesehatan)',
      run() {
        const w = migratedManager();
        const id = 'npc_000001';
        migrateCharacterLifeState(w, 'npc_000002'); // idempoten, agar jalur migrasi tersentuh
        applyHealthEffect(w, { characterId: id, deltaMilli: -99000, reason: 'tes-hampir-mati' });
        assertEqual(w.getLifeState(id).healthMilli, 1000);
        w.advanceMinutes(2280);
        const result = applyBiologyAdvance(w, id, 2280);
        assertEqual(result.ok, true, JSON.stringify(result));
        const entry = w.getLifeState(id);
        assertEqual(entry.status, 'deceased');
        assertEqual(entry.healthMilli, 0);
        assert(result.events.some(e => e.type === 'CHARACTER_DIED'), 'event kematian tercatat');
        const hashAtDeath = w.hash();
        const skipped = applyBiologyAdvance(w, id, 3000);
        assertEqual(skipped.ok, true);
        assertEqual(skipped.skipped, 'deceased');
        assertEqual(skipped.changed, false);
        assertEqual(w.hash(), hashAtDeath, 'terminal: tanpa mutasi/event');
        assertThrows(() => applyHealthEffect(w, { characterId: id, deltaMilli: 10 }), 'LIFE_STATE_DECEASED');
      },
    },
    {
      name: 'B4 §77.4 applyHealthEffect: delta, incapacitated eksplisit, pemulihan, validasi tertutup',
      run() {
        const w = migratedManager();
        const id = 'npc_000002';
        const hurt = applyHealthEffect(w, { characterId: id, deltaMilli: -5000, reason: 'tes-luka' });
        assertEqual(w.getLifeState(id).healthMilli, 95000);
        assertEqual(hurt.events.length, 1);
        const down = applyHealthEffect(w, { characterId: id, deltaMilli: 0, targetStatus: 'incapacitated', reason: 'tes-jatuh' });
        assertEqual(w.getLifeState(id).status, 'incapacitated');
        assert(down.events.some(e => e.type === 'CHARACTER_INCAPACITATED'));
        const up = applyHealthEffect(w, { characterId: id, deltaMilli: 1000, targetStatus: 'active', reason: 'pulih' });
        assertEqual(w.getLifeState(id).status, 'active');
        assertEqual(w.getLifeState(id).healthMilli, 96000);
        const noop = applyHealthEffect(w, { characterId: id, deltaMilli: 0 });
        assertEqual(noop.changed, false);
        assertThrows(() => applyHealthEffect(w, { characterId: id, deltaMilli: 0, targetStatus: 'deceased' }), 'targetStatus');
        assertThrows(() => applyHealthEffect(w, { characterId: id, deltaMilli: 1, liar: 1 }), 'tidak dikenal');
        assertThrows(() => applyHealthEffect(w, { characterId: 'npc_404', deltaMilli: 1 }), 'tidak ditemukan');
      },
    },
    {
      name: 'B4 §77.1 missing hanya pulih lewat perintah pemulihan eksplisit',
      run() {
        const w = migratedManager();
        const id = 'npc_000002';
        applyHealthEffect(w, { characterId: id, deltaMilli: 0, targetStatus: 'missing', reason: 'tes-hilang' });
        assertEqual(w.getLifeState(id).status, 'missing');
        assertThrows(() => applyHealthEffect(w, { characterId: id, deltaMilli: 100 }), 'LIFE_STATE_MISSING');
        const recovered = recoverMissingCharacter(w, id);
        assertEqual(recovered.ok, true);
        assertEqual(w.getLifeState(id).status, 'active');
      },
    },
    {
      name: 'B4 §77.4 advanceCharacterAge: entry & biological karakter maju bersama, replay persis',
      run() {
        const w = migratedManager();
        const id = 'npc_000001';
        const before = w.snapshot();
        const ageBefore = w.getLifeState(id).ageTicks;
        const charAgeBefore = w.getState().characters.find(c => c.identity.id === id).biological.ageTicks;
        const result = advanceCharacterAge(w, id, 100);
        assertEqual(result.ok, true);
        assertEqual(w.getLifeState(id).ageTicks, ageBefore + 100);
        assertEqual(
          w.getState().characters.find(c => c.identity.id === id).biological.ageTicks,
          charAgeBefore + 100);
        const replay = replayEvents(before, canonicalClone(result.events), { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertThrows(() => advanceCharacterAge(w, id, 0), 'deltaTicks');
      },
    },
  ];
}
