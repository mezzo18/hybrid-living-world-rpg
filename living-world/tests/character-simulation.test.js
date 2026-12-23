import { WorldManager } from '../core/world-manager.js';
import {
  ActionRegistry,
  advanceLifeSimulation,
  buildGeneratedNpc,
  createDefaultActionRegistry,
  generatePopulation,
  tickCharacterScheduler,
} from '../character/character-simulation.js';
import { validateWorldState } from '../core/state-validator.js';
import { replayEvents } from '../core/event-replay.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function manager(seed = 12345, startTime) {
  return new WorldManager({ worldId: 'm1-village', seed, ...(startTime ? { startTime } : {}) });
}

function runThirtyDays(seed = 12345) {
  const world = manager(seed);
  const created = generatePopulation(world, 10);
  assert(created.ok, JSON.stringify(created.errors));
  const report = advanceLifeSimulation(world, 30 * 24);
  return { world, report, state: world.getState() };
}

export function getCharacterSimulationTests() {
  return [
    {
      name: 'M1 §generator NPC memakai per-sequence RNG fork yang deterministik dan tidak menggeser RNG induk',
      run() {
        const a = manager(99);
        const b = manager(99);
        const beforeA = a.rng.getState();
        const first = buildGeneratedNpc(a, 1);
        const second = buildGeneratedNpc(b, 1);
        assertDeepEqual(first, second);
        assertDeepEqual(a.rng.getState(), beforeA, 'fork NPC tidak mengonsumsi stream RNG utama');
        assertEqual(first.character.identity.id, 'npc_000001');
        assert(first.character.biological.ageTicks > 0);
      },
    },
    {
      name: 'M1 §lokasi awal dibuat sekali dan tidak menggandakan ID',
      run() {
        const w = manager();
        const first = generatePopulation(w, 1);
        assert(first.ok);
        const second = generatePopulation(w, 1, { startSequence: 2 });
        assert(second.ok);
        const ids = w.getState().locations.map(x => x.id);
        assertEqual(ids.length, 2);
        assertEqual(new Set(ids).size, 2);
      },
    },
    {
      name: 'M1 §population creation atomik untuk 10 NPC beserta life state',
      run() {
        const w = manager();
        const r = generatePopulation(w, 10);
        assert(r.ok, JSON.stringify(r.errors));
        const s = w.getState();
        assertEqual(s.characters.length, 10);
        assertEqual(s.lifeStates.length, 10);
        assertEqual(s.eventLog.at(-1).type, 'NPC_POPULATION_CREATED');
        assertEqual(s.lifeStates[0].inventory.foodUnits, 40);
        assertEqual(s.lifeStates[0].inventory.waterUnits, 45);
      },
    },
    {
      name: 'M1 §generator menolak ID NPC yang sudah dipakai tanpa perubahan parsial',
      run() {
        const w = manager();
        assert(generatePopulation(w, 2).ok);
        const before = w.hash();
        assertThrows(() => generatePopulation(w, 2));
        assertEqual(w.hash(), before);
      },
    },
    {
      name: 'M1 §Action Registry menolak action ID tidak dikenal dan handler duplikat',
      run() {
        const registry = new ActionRegistry();
        assertThrows(() => registry.register('FLY', () => ({})));
        registry.register('REST', () => ({ ok: true }));
        assertThrows(() => registry.register('REST', () => ({ ok: true })));
      },
    },
    {
      name: 'M1 §EAT membutuhkan persediaan dan hanya memulihkan lapar setelah konsumsi valid',
      run() {
        const w = manager();
        assert(generatePopulation(w, 1).ok);
        const life = w.getState().lifeStates[0];
        const draft = w.getState();
        const live = draft.lifeStates[0];
        live.inventory.foodUnits = 0;
        live.needs.hunger = 90;
        const registry = createDefaultActionRegistry();
        const denied = registry.execute('EAT', draft, live, 10);
        assert(!denied.ok && denied.reason === 'NO_FOOD');
        assertEqual(live.needs.hunger, 90);
        live.inventory.foodUnits = 1;
        const accepted = registry.execute('EAT', draft, live, 10);
        assert(accepted.ok);
        assertEqual(live.inventory.foodUnits, 0);
        assertEqual(live.needs.hunger, 30);
      },
    },
    {
      name: 'M1 §DRINK mengonsumsi air dan memulihkan thirst',
      run() {
        const w = manager();
        assert(generatePopulation(w, 1).ok);
        const draft = w.getState();
        const life = draft.lifeStates[0];
        life.needs.thirst = 85;
        const result = createDefaultActionRegistry().execute('DRINK', draft, life, 20);
        assert(result.ok);
        assertEqual(life.needs.thirst, 15);
        assertEqual(life.inventory.waterUnits, 44);
      },
    },
    {
      name: 'M1 §WORK hanya berhasil bila job dan workplace tersedia',
      run() {
        const w = manager();
        assert(generatePopulation(w, 1).ok);
        const draft = w.getState();
        const life = draft.lifeStates[0];
        const registry = createDefaultActionRegistry();
        assert(registry.execute('WORK', draft, life, 30).ok);
        assertEqual(life.locationId, 'village-workshop');
        assertEqual(life.workHours, 1);
        life.workLocationId = 'missing-location';
        const failed = registry.execute('WORK', draft, life, 31);
        assert(!failed.ok);
      },
    },
    {
      name: 'M1 §scheduler memilih SLEEP pada malam hari dan memperbarui event dengan hasil tindakan',
      run() {
        const w = manager(7, { year: 1, month: 1, day: 1, hour: 23, minute: 0 });
        assert(generatePopulation(w, 1).ok);
        assert(w.advanceHours(1).ok);
        const r = tickCharacterScheduler(w);
        assert(r.ok, JSON.stringify(r.errors));
        const event = w.getState().eventLog.at(-1);
        assertEqual(event.type, 'NPC_SCHEDULE_TICK');
        assertEqual(event.payload.outcomes[0].actionId, 'SLEEP');
        assertEqual(w.getState().lifeStates[0].activity.id, 'SLEEP');
      },
    },
    {
      name: 'M1 §scheduler memilih WORK pada jam kerja ketika kebutuhan tidak mendesak',
      run() {
        const w = manager(7, { year: 1, month: 1, day: 1, hour: 10, minute: 0 });
        assert(generatePopulation(w, 1).ok);
        assert(w.advanceHours(1).ok);
        assert(tickCharacterScheduler(w).ok);
        const life = w.getState().lifeStates[0];
        assertEqual(life.activity.id, 'WORK');
        assertEqual(life.locationId, 'village-workshop');
      },
    },
    {
      name: 'M1 §validasi state menolak life state dengan need di luar rentang',
      run() {
        const w = manager();
        assert(generatePopulation(w, 1).ok);
        const state = w.getState();
        state.lifeStates[0].needs.hunger = 101;
        const errors = validateWorldState(state);
        assert(errors.some(x => x.includes('needs.hunger')));
      },
    },
    {
      name: 'M1 §validasi state menolak life state yang merujuk karakter tidak ada',
      run() {
        const w = manager();
        assert(generatePopulation(w, 1).ok);
        const state = w.getState();
        state.lifeStates[0].characterId = 'missing-npc';
        const errors = validateWorldState(state);
        assert(errors.some(x => x.includes('characterId')));
      },
    },
    {
      name: 'M1 §10 NPC hidup 30 hari: waktu, kebutuhan, aktivitas, lokasi, dan hasil tetap valid',
      run() {
        const { report, state } = runThirtyDays();
        assertEqual(report.hours, 720);
        assertEqual(report.actionCount, 7200);
        assertEqual(report.tick, 720 * 60);
        assertEqual(report.characterCount, 10);
        assertEqual(report.activeCount, 10);
        assert(state.characters.every(x => x.biological.ageTicks >= 18 * 360 * 1440 + 30 * 1440));
        assert(state.lifeStates.every(x => x.needs.hunger >= 0 && x.needs.hunger <= 100));
        assert(state.lifeStates.every(x => x.needs.thirst >= 0 && x.needs.thirst <= 100));
        assert(state.lifeStates.every(x => x.needs.fatigue >= 0 && x.needs.fatigue <= 100));
        assert(state.lifeStates.every(x => x.workHours > 0));
        assert(state.lifeStates.every(x => ['EAT', 'DRINK', 'SLEEP', 'WORK', 'REST'].includes(x.activity.id)));
      },
    },
    {
      name: 'M1 §10 NPC × 30 hari identik pada seed sama dan berbeda pada seed berbeda',
      run() {
        const a = runThirtyDays(12345);
        const b = runThirtyDays(12345);
        const otherSeed = manager(54321);
        assert(generatePopulation(otherSeed, 10).ok);
        assertEqual(a.report.worldHash, b.report.worldHash);
        assertDeepEqual(a.state.eventLog, b.state.eventLog);
        assert(a.state.characters[0].identity.name !== otherSeed.getState().characters[0].identity.name || a.state.characters[0].biological.ageTicks !== otherSeed.getState().characters[0].biological.ageTicks, 'seed berbeda seharusnya mengubah karakter hasil generator');
      },
    },
    {
      name: 'M1 §event TIME_ADVANCED mereplay perubahan kebutuhan, aktivitas, lokasi, dan usia NPC secara identik',
      run() {
        const w = manager(2468);
        assert(generatePopulation(w, 10).ok);
        const start = w.snapshot();
        const startLogLength = start.state.eventLog.length;
        advanceLifeSimulation(w, 24);
        const finalState = w.getState();
        const events = finalState.eventLog.slice(startLogLength);
        assertEqual(events.length, 1);
        const replay = replayEvents(start, events, { expectedState: finalState });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      },
    },
    {
      name: 'M1 §simulasi 30 hari mengikat time advance dan 7.200 hasil tindakan dalam satu transaksi',
      run() {
        const { state, report } = runThirtyDays();
        const timeEvents = state.eventLog.filter(x => x.type === 'TIME_ADVANCED');
        assertEqual(timeEvents.length, 1);
        assertEqual(timeEvents[0].payload.simulatedHours, 720);
        assertEqual(timeEvents[0].payload.npcOutcomes.length, 7200);
        assertEqual(report.eventCount, 3, 'lokasi + populasi + satu commit simulasi');
        assert(state.eventLog.every((x, i) => i === 0 || x.id !== state.eventLog[i - 1].id));
      },
    },
  ];
}
