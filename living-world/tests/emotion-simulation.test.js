// Suite M2.2.2 Emotion Dynamics Foundation: stimulus terstruktur, decay
// deterministik berbasis tick, event + replay, dan independensi scheduler.
// Emosi tetap TIDAK memengaruhi selectAction/scheduler pada tahap ini.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { computeHash } from '../shared/utilities/hash.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { generatePopulation, advanceLifeSimulation } from '../character/character-simulation.js';
import { createCharacter } from '../character/character-factory.js';
import { registerCharacter } from '../character/register-character.js';
import {
  computeDecayedEmotion,
  computeStimulusEmotion,
  applyEmotionStimulus,
  advanceEmotionDecay,
} from '../character/emotion-simulation.js';
import { runDeterministicScenario } from './run-tests.js';
import { minimalInput, TEST_WORLD_RULES } from './character-fixtures.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function manager(seed = 12345, options = {}) {
  return new WorldManager({ worldId: 'm222-village', seed, ...options });
}

function populated(count = 3, seed = 12345, options = {}) {
  const w = manager(seed, options);
  assert(generatePopulation(w, count).ok);
  return w;
}

function stim(w, over = {}) {
  return applyEmotionStimulus(w, {
    characterId: 'npc_000001', stimulusType: 'UJI', valenceDelta: 0, arousalDelta: 0, ...over,
  });
}

function emotionOf(w, characterId) {
  return w.getEmotion(characterId);
}

function replayScenario() {
  const w = manager(9753);
  const startSnap = w.snapshot();
  assert(generatePopulation(w, 3).ok);
  assert(stim(w, { stimulusType: 'UJI-A', valenceDelta: 20, arousalDelta: 5 }).ok);
  assert(w.advanceHours(4).ok);
  assert(advanceEmotionDecay(w).event, 'decay harus menerbitkan event sesudah 4 jam');
  assert(stim(w, {
    characterId: 'npc_000002', stimulusType: 'UJI-B', valenceDelta: -10, arousalDelta: 30,
    sourceCharacterId: 'npc_000001',
  }).ok);
  const finalState = w.getState();
  const events = finalState.eventLog.slice(startSnap.state.eventLog.length);
  return { w, startSnap, events, finalState, finalHash: w.hash() };
}

function tamperedReplay(mutator) {
  const f = replayScenario();
  const evs = JSON.parse(JSON.stringify(f.events));
  mutator(evs, f);
  const res = replayEvents(f.startSnap, evs, { expectedState: f.finalState });
  return { ...f, res };
}

function assertStimulusReplayRejected(res, finalHash, appliedBeforeStimulus) {
  assert(!res.ok, 'replay stimulus rusak harus gagal');
  assertEqual(res.firstFailure.code, 'REPLAY_REDUCER_FAILED');
  assertEqual(res.applied, appliedBeforeStimulus, 'event sebelum stimulus terpasang; stimulus gagal utuh');
  assert(res.finalHash !== finalHash, 'hash parsial tidak boleh dianggap sukses');
}

export function getEmotionSimulationTests() {
  return [
    {
      name: 'M2.2.2 §stimulus: delta positif & negatif diterapkan dari baseline populasi',
      run() {
        const w = populated(3);
        const r = stim(w, { stimulusType: 'UJI-POS', valenceDelta: 20, arousalDelta: 10 });
        assert(r.ok, JSON.stringify(r.errors));
        assertDeepEqual(emotionOf(w, 'npc_000001'),
          { characterId: 'npc_000001', valence: 70, arousal: 30, lastUpdatedTick: 0, lastStimulusType: 'UJI-POS' });
        assert(stim(w, { stimulusType: 'UJI-NEG', valenceDelta: -15, arousalDelta: -5 }).ok);
        assertDeepEqual(emotionOf(w, 'npc_000001'),
          { characterId: 'npc_000001', valence: 55, arousal: 25, lastUpdatedTick: 0, lastStimulusType: 'UJI-NEG' });
      },
    },
    {
      name: 'M2.2.2 §stimulus: bentuk event resmi (targetIds tepat satu, payload tanpa sourceEventId, cause.eventIds)',
      run() {
        const w = populated(2);
        const r = stim(w, { stimulusType: 'UJI-EVT', valenceDelta: 5, arousalDelta: 5, sourceEventId: 'evt_000010' });
        assert(r.ok);
        assertEqual(r.event.type, 'EMOTION_STIMULUS_APPLIED');
        assertDeepEqual(r.event.targetIds, ['npc_000001']);
        assertDeepEqual(Object.keys(r.event.payload).sort(),
          ['arousalDelta', 'characterId', 'stimulusType', 'valenceDelta']);
        assertDeepEqual(r.event.cause.eventIds, ['evt_000010'], 'sourceEventId tercatat di cause.eventIds');
        assertEqual(r.event.timestamp.tick, w.currentTime.tick);
      },
    },
    {
      name: 'M2.2.2 §stimulus: nilai di-clamp ke 0..100 pada kedua arah',
      run() {
        const w = populated(1);
        stim(w, { valenceDelta: 40, arousalDelta: 40 }); // 90 / 60
        stim(w, { valenceDelta: 40, arousalDelta: 90 }); // clamp 100 / 100
        assertEqual(emotionOf(w, 'npc_000001').valence, 100);
        assertEqual(emotionOf(w, 'npc_000001').arousal, 100);
        stim(w, { valenceDelta: -100, arousalDelta: -100 }); // clamp 0 / 0
        assertEqual(emotionOf(w, 'npc_000001').valence, 0);
        assertEqual(emotionOf(w, 'npc_000001').arousal, 0);
      },
    },
    {
      name: 'M2.2.2 §stimulus: delta desimal/NaN/Infinity/string/di luar -100..100 ditolak tanpa mengubah state',
      run() {
        const w = populated(2);
        const hashBefore = w.hash();
        const logBefore = w.getState().eventLog.length;
        for (const bad of [1.5, NaN, Infinity, -Infinity, '10', null, -101, 101, 200]) {
          assertThrows(() => stim(w, { valenceDelta: bad }), undefined, 'valenceDelta ' + String(bad));
          assertThrows(() => stim(w, { arousalDelta: bad }), undefined, 'arousalDelta ' + String(bad));
        }
        assertEqual(w.hash(), hashBefore, 'state tidak berubah oleh stimulus tidak valid');
        assertEqual(w.getState().eventLog.length, logBefore, 'tidak ada event dari stimulus tidak valid');
      },
    },
    {
      name: 'M2.2.2 §stimulus: characterId/stimulusType tidak valid & karakter tak dikenal ditolak',
      run() {
        const w = populated(2);
        assertThrows(() => stim(w, { characterId: '' }));
        assertThrows(() => stim(w, { characterId: 42 }));
        assertThrows(() => stim(w, { characterId: 'npc_tidak_ada' }), 'EMOTION_CHARACTER_NOT_FOUND');
        assertThrows(() => stim(w, { stimulusType: '' }));
        assertThrows(() => stim(w, { stimulusType: '   ' }));
        assertThrows(() => stim(w, { stimulusType: 7 }));
        assertThrows(() => applyEmotionStimulus(w, null));
        assertThrows(() => applyEmotionStimulus(w, 'bukan-objek'));
      },
    },
    {
      name: 'M2.2.2 §stimulus: field asing (termasuk tick/timestamp masa lalu-depan) ditolak',
      run() {
        const w = populated(1);
        assertThrows(() => stim(w, { tick: 999 }), undefined, 'field tick tidak dikenal');
        assertThrows(() => stim(w, { timestamp: 0 }), undefined, 'field timestamp tidak dikenal');
        assertThrows(() => stim(w, { intensity: 5 }), undefined, 'field asing tidak dikenal');
        assertEqual(w.getState().emotions.length, 1, 'hanya entri populasi; tidak ada entri baru dari penolakan');
      },
    },
    {
      name: 'M2.2.2 §stimulus: karakter tanpa entri emosi (registerCharacter) memperoleh entri dari baseline + delta',
      run() {
        const host = new WorldManager({ worldId: 'living-village-01', seed: 5 });
        registerCharacter(host, createCharacter(minimalInput(), { worldId: 'living-village-01', tick: 1440 }, TEST_WORLD_RULES), TEST_WORLD_RULES);
        assertDeepEqual(host.getEmotions(), [], 'semula belum ada entri tersimpan');
        const r = applyEmotionStimulus(host, {
          characterId: 'char_000777', stimulusType: 'UJI-PERTAMA', valenceDelta: 10, arousalDelta: -5,
        });
        assert(r.ok, JSON.stringify(r.errors));
        assertDeepEqual(host.getEmotion('char_000777'),
          { characterId: 'char_000777', valence: 60, arousal: 15, lastUpdatedTick: 0, lastStimulusType: 'UJI-PERTAMA' });
        assertEqual(host.getState().emotions.length, 1);
      },
    },
    {
      name: 'M2.2.2 §stimulus: stimulus berulang pada karakter sama terakumulasi & label terbaru menang',
      run() {
        const w = populated(1);
        stim(w, { stimulusType: 'PERTAMA', valenceDelta: 10, arousalDelta: 0 });
        stim(w, { stimulusType: 'KEDUA', valenceDelta: 5, arousalDelta: 15 });
        const e = emotionOf(w, 'npc_000001');
        assertEqual(e.valence, 65);
        assertEqual(e.arousal, 35);
        assertEqual(e.lastStimulusType, 'KEDUA');
        assertEqual(w.getState().emotions.length, 1, 'tetap satu entri per karakter');
      },
    },
    {
      name: 'M2.2.2 §stimulus: metadata sumber valid diteruskan; tidak valid ditolak',
      run() {
        const w = populated(3);
        const r = stim(w, { sourceEventId: 'evt_000010', sourceCharacterId: 'npc_000002', valenceDelta: 5 });
        assert(r.ok);
        assertEqual(r.event.payload.sourceCharacterId, 'npc_000002');
        assertDeepEqual(r.event.cause.eventIds, ['evt_000010']);
        assertThrows(() => stim(w, { sourceEventId: '' }));
        assertThrows(() => stim(w, { sourceEventId: 42 }));
        assertThrows(() => stim(w, { sourceCharacterId: '' }));
        assertThrows(() => stim(w, { sourceCharacterId: 'npc_tidak_ada' }), 'EMOTION_SOURCE_CHARACTER_NOT_FOUND');
      },
    },
    {
      name: 'M2.2.2 §stimulus: tidak menggeser RNG manager; atomicity — kegagalan tidak mengubah hash',
      run() {
        const w = populated(3);
        const rngBefore = w.rng.getState();
        assert(stim(w, { valenceDelta: 10 }).ok);
        assertDeepEqual(w.rng.getState(), rngBefore, 'stream RNG utuh sesudah stimulus valid');
        const hashBefore = w.hash();
        assertThrows(() => stim(w, { valenceDelta: 9999 }));
        assertEqual(w.hash(), hashBefore);
        assertDeepEqual(w.rng.getState(), rngBefore);
      },
    },
    {
      name: 'M2.2.2 §decay: valence menuju 50 & arousal menuju 20 sebesar 1 poin per jam dunia',
      run() {
        const w = populated(1);
        stim(w, { stimulusType: 'UJI-DECAY', valenceDelta: 30, arousalDelta: 30 }); // 80 / 50 @tick0
        assert(w.advanceHours(5).ok); // tick 300 — advance waktu saja TIDAK decay emosi
        assertEqual(emotionOf(w, 'npc_000001').valence, 80, 'advance waktu tanpa decay-call tidak mengubah emosi');
        const r = advanceEmotionDecay(w);
        assert(r.event && r.event.type === 'EMOTION_DECAY_APPLIED', JSON.stringify(r));
        assertDeepEqual(r.event.payload, { targetTick: 300 });
        assertDeepEqual(r.changedCharacterIds, ['npc_000001']);
        const e = emotionOf(w, 'npc_000001');
        assertEqual(e.valence, 75, '5 jam -> -5 poin');
        assertEqual(e.arousal, 45);
        assertEqual(e.lastUpdatedTick, 300);
        assertEqual(e.lastStimulusType, 'UJI-DECAY', 'lastStimulusType tidak berubah oleh decay');
      },
    },
    {
      name: 'M2.2.2 §decay: tidak pernah melewati baseline dari kedua sisi',
      run() {
        const w = populated(2);
        stim(w, { characterId: 'npc_000001', valenceDelta: 2, arousalDelta: -1 }); // 52 / 19
        stim(w, { characterId: 'npc_000002', valenceDelta: -60, arousalDelta: 90 }); // 0 / 100 (clamp)
        assert(w.advanceHours(10).ok);
        advanceEmotionDecay(w);
        const a = emotionOf(w, 'npc_000001');
        assertEqual(a.valence, 50, '52 turun 10 jam berhenti tepat di 50');
        assertEqual(a.arousal, 20, '19 naik berhenti tepat di 20');
        const b = emotionOf(w, 'npc_000002');
        assertEqual(b.valence, 10, '0 naik 10 jam');
        assertEqual(b.arousal, 90, '100 turun 10 jam');
      },
    },
    {
      name: 'M2.2.2 §decay: kalender dunia khusus memakai minutesPerHour kalender tersebut',
      run() {
        const calendar = { minutesPerHour: 30, hoursPerDay: 24, daysInMonth: [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] };
        const w = populated(1, 12345, { calendar });
        stim(w, { valenceDelta: 20, arousalDelta: 0 }); // 70 @tick0
        assert(w.advanceMinutes(90).ok); // tick 90 = 3 jam dunia (30 mnt/jam)
        assertEqual(w.currentTime.tick, 90);
        advanceEmotionDecay(w);
        const e = emotionOf(w, 'npc_000001');
        assertEqual(e.valence, 67, '90 menit pada kalender 30 mnt/jam = 3 poin decay');
        assertEqual(e.lastUpdatedTick, 90);
      },
    },
    {
      name: 'M2.2.2 §decay: waktu pecahan jam terakumulasi (belum 1 jam penuh = no-op; genap 1 jam = 1 poin)',
      run() {
        const w = populated(1);
        stim(w, { valenceDelta: 10, arousalDelta: 0 }); // 60 @tick0
        assert(w.advanceMinutes(30).ok);
        const hashAfter30 = w.hash();
        const revAfter30 = w.revision;
        const logAfter30 = w.getState().eventLog.length;
        const noop = advanceEmotionDecay(w);
        assertEqual(noop.event, null, '30 menit (<1 jam) tidak menerbitkan event decay');
        assertDeepEqual(noop.changedCharacterIds, []);
        assertEqual(w.hash(), hashAfter30, 'no-op tidak mengubah hash');
        assertEqual(w.revision, revAfter30, 'no-op tidak menambah revision');
        assertEqual(w.getState().eventLog.length, logAfter30);
        assertEqual(emotionOf(w, 'npc_000001').lastUpdatedTick, 0, 'tick tidak maju pada no-op pecahan');
        assert(w.advanceMinutes(30).ok); // total 60 menit
        const r = advanceEmotionDecay(w);
        assert(r.event, 'genap 1 jam harus decay');
        assertEqual(emotionOf(w, 'npc_000001').valence, 59);
        assertEqual(emotionOf(w, 'npc_000001').lastUpdatedTick, 60);
      },
    },
    {
      name: 'M2.2.2 §decay: tanpa perubahan nilai/tick tidak ada event; tanpa entri tidak membuat entri baru',
      run() {
        const empty = manager(9);
        assert(empty.advanceHours(5).ok);
        const r0 = advanceEmotionDecay(empty);
        assertEqual(r0.event, null);
        assertEqual(empty.getState().emotions, undefined, 'decay tidak menciptakan collection/entri baru');
        const w = populated(2);
        assert(w.advanceMinutes(59).ok); // baseline entries, <1 jam
        const hashBefore = w.hash();
        const r = advanceEmotionDecay(w);
        assertEqual(r.event, null);
        assertEqual(w.hash(), hashBefore);
        assertEqual(w.getState().emotions.length, 2, 'jumlah entri tidak berubah');
      },
    },
    {
      name: 'M2.2.2 §decay: entri yang sudah baseline — tick maju ke target, nilai & stimulus label tetap',
      run() {
        const w = populated(1);
        assert(w.advanceHours(3).ok);
        const r = advanceEmotionDecay(w);
        assert(r.event, 'jam penuh yang diproses = perubahan tick -> event diterbitkan');
        const e = emotionOf(w, 'npc_000001');
        assertEqual(e.valence, 50);
        assertEqual(e.arousal, 20);
        assertEqual(e.lastUpdatedTick, 180, 'sudah baseline: tick boleh ke target (§6 langkah 6)');
        assertEqual(e.lastStimulusType, null);
      },
    },
    {
      name: 'M2.2.2 §stimulus+decay: stimulus sesudah jeda panjang menerapkan decay tertunda lebih dulu',
      run() {
        const w = populated(1);
        stim(w, { stimulusType: 'AWAL', valenceDelta: 30, arousalDelta: 25 }); // 80 / 45 @0
        assert(w.advanceHours(10).ok); // tick 600, emosi belum decay
        assertEqual(emotionOf(w, 'npc_000001').valence, 80);
        stim(w, { stimulusType: 'BERIKUT', valenceDelta: -5, arousalDelta: 0 });
        const e = emotionOf(w, 'npc_000001');
        assertEqual(e.valence, 65, 'decay 10 poin (80->70) lalu delta -5');
        assertEqual(e.arousal, 35, 'decay 10 poin (45->35), delta 0');
        assertEqual(e.lastUpdatedTick, 600);
        assertEqual(e.lastStimulusType, 'BERIKUT');
      },
    },
    {
      name: 'M2.2.2 §helper murni: computeDecayedEmotion & computeStimulusEmotion deterministik tanpa mutasi input',
      run() {
        const entry = { characterId: 'npc_x', valence: 90, arousal: 0, lastUpdatedTick: 0, lastStimulusType: 'L' };
        const frozen = canonicalClone(entry);
        const decayed = computeDecayedEmotion(entry, 3600, 60); // 60 jam
        assertDeepEqual(entry, frozen, 'input tidak dimutasi');
        assertEqual(decayed.valence, 50, 'tidak melewati baseline');
        assertEqual(decayed.arousal, 20);
        assertEqual(decayed.lastUpdatedTick, 3600);
        assertEqual(decayed.lastStimulusType, 'L');
        const partial = computeDecayedEmotion(entry, 30, 60);
        assertDeepEqual(partial, frozen, 'belum 1 jam penuh -> identik');
        const fromNull = computeStimulusEmotion(null, { characterId: 'npc_x', stimulusType: 'S', valenceDelta: 5, arousalDelta: -25 }, 120, 60);
        assertDeepEqual(fromNull, { characterId: 'npc_x', valence: 55, arousal: 0, lastUpdatedTick: 120, lastStimulusType: 'S' }, 'tanpa entri: baseline+delta+clamp');
      },
    },
    {
      name: 'M2.2.2 §replay: stimulus + decay + stimulus direplay identik dengan live (hash & emosi)',
      run() {
        const f = replayScenario();
        const res = replayEvents(f.startSnap, f.events, { expectedState: f.finalState });
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.finalHash, f.finalHash);
        assertDeepEqual(res.state.emotions, f.finalState.emotions);
        const types = f.events.map(e => e.type);
        assert(types.includes('EMOTION_STIMULUS_APPLIED') && types.includes('EMOTION_DECAY_APPLIED'), types.join(','));
      },
    },
    {
      name: 'M2.2.2 §replay: payload stimulus rusak ditolak (delta desimal, field asing, karakter asing) tanpa mutasi parsial',
      run() {
        const cases = [
          [ev => { ev.payload.valenceDelta = 1.5; }, 'EMOTION_DELTA_INVALID'],
          [ev => { ev.payload.arousalDelta = '10'; }, 'EMOTION_DELTA_INVALID'],
          [ev => { ev.payload.foo = 1; }, 'EMOTION_STIMULUS_PAYLOAD_INVALID'],
          [ev => { ev.payload.stimulusType = ''; }, 'EMOTION_STIMULUS_PAYLOAD_INVALID'],
          [ev => { ev.payload.characterId = 'npc_999999'; }, 'EMOTION_CHARACTER_NOT_FOUND'],
          [ev => { ev.payload.sourceCharacterId = 'npc_999999'; }, 'EMOTION_SOURCE_CHARACTER_NOT_FOUND'],
        ];
        for (const [mutate, code] of cases) {
          const { res, finalHash, finalState } = tamperedReplay(evs => {
            const ev = evs.find(e => e.type === 'EMOTION_STIMULUS_APPLIED');
            mutate(ev);
          });
          assertStimulusReplayRejected(res, finalHash, 2);
          assert(res.firstFailure.message.includes(code), code + ' — dapat: ' + res.firstFailure.message);
          // State parsial yang dilaporkan = state populasi baseline (3 entri), bukan hasil rusak.
          assertDeepEqual((res.state.emotions ?? []).map(x => x.valence), [50, 50, 50], code + ': emosi parsial tidak boleh ada');
          assertEqual(res.state.characters.length, 3);
          assertEqual(finalState.characters.length, 3);
        }
      },
    },
    {
      name: 'M2.2.2 §replay: targetIds & timestamp stimulus tidak cocok ditolak',
      run() {
        const t1 = tamperedReplay((evs, f) => {
          const ev = evs.find(e => e.type === 'EMOTION_STIMULUS_APPLIED');
          ev.targetIds = ['npc_000002'];
          void f;
        });
        assertStimulusReplayRejected(t1.res, t1.finalHash, 2);
        assert(t1.res.firstFailure.message.includes('EMOTION_TARGET_MISMATCH'), t1.res.firstFailure.message);
        const t2 = tamperedReplay((evs, f) => {
          const ev = evs.find(e => e.type === 'EMOTION_STIMULUS_APPLIED');
          ev.timestamp = f.w.clock.fromTick(60);
        });
        assert(!t2.res.ok && t2.res.firstFailure.message.includes('EMOTION_TIMESTAMP_MISMATCH'), JSON.stringify(t2.res.firstFailure));
      },
    },
    {
      name: 'M2.2.2 §replay decay: targetTick/timestamp rusak & event no-op dibuat-buat ditolak',
      run() {
        const t1 = tamperedReplay(evs => {
          const ev = evs.find(e => e.type === 'EMOTION_DECAY_APPLIED');
          ev.payload.targetTick += 60;
        });
        assert(!t1.res.ok && t1.res.firstFailure.message.includes('EMOTION_DECAY_TICK_MISMATCH'), JSON.stringify(t1.res.firstFailure));
        const t2 = tamperedReplay(evs => {
          const ev = evs.find(e => e.type === 'EMOTION_DECAY_APPLIED');
          ev.payload.targetTick = '240';
        });
        assert(!t2.res.ok && t2.res.firstFailure.message.includes('EMOTION_DECAY_PAYLOAD_INVALID'), JSON.stringify(t2.res.firstFailure));
        // Event decay no-op yang dibuat manual pada tick dengan <1 jam berlalu.
        const w = populated(2, 2468);
        assert(w.advanceMinutes(30).ok);
        const midSnap = w.snapshot();
        const crafted = {
          id: 'evt_000099', worldId: w.worldId, type: 'EMOTION_DECAY_APPLIED',
          timestamp: canonicalClone(w.currentTime), targetIds: [],
          cause: { type: 'SYSTEM', eventIds: [] }, payload: { targetTick: 30 }, effects: [],
        };
        const res = replayEvents(midSnap, [crafted]);
        assert(!res.ok && res.firstFailure.message.includes('EMOTION_DECAY_NOOP'), JSON.stringify(res.firstFailure));
        assertEqual(res.applied, 0);
      },
    },
    {
      name: 'M2.2.2 §replay: event historis (populasi+TIME tanpa emosi dinamis) tetap kompatibel',
      run() {
        const w = manager(1357);
        const startSnap = w.snapshot();
        assert(generatePopulation(w, 3).ok);
        assert(w.advanceHours(24).ok);
        const finalState = w.getState();
        const events = finalState.eventLog.slice(startSnap.state.eventLog.length);
        const res = replayEvents(startSnap, events, { expectedState: finalState });
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.finalHash, w.hash());
      },
    },
    {
      name: 'M2.2.2 §snapshot: snapshot m2.17.0 termuat hash-identik; snapshot m2.2.0 tetap kompatibel tanpa migrasi emosi',
      run() {
        const w = populated(3);
        stim(w, { valenceDelta: 15, arousalDelta: 5 });
        const snap = w.snapshot();
        assertEqual(snap.engineVersion, 'm2.17.0');
        const restored = WorldManager.restore(JSON.parse(JSON.stringify(snap)));
        assertEqual(restored.hash(), snap.stateHash);
        assertDeepEqual(restored.getState().emotions, w.getState().emotions);
        assertDeepEqual(restored.getState().personalities, w.getState().personalities);
        // Versi lama m2.2.0 (persis batas) dengan emotions: dipertahankan apa adanya.
        const legacy220 = JSON.parse(JSON.stringify(snap));
        legacy220.engineVersion = 'm2.2.0';
        legacy220.stateHash = computeHash(legacy220.state);
        const restored220 = WorldManager.restore(legacy220);
        assertEqual(restored220.hash(), legacy220.stateHash);
        // m2.2.0 TANPA emotions: bukan pra-emotion -> tidak ada materialisasi diam-diam.
        const bare220 = JSON.parse(JSON.stringify(snap));
        delete bare220.state.emotions;
        bare220.engineVersion = 'm2.2.0';
        bare220.stateHash = computeHash(bare220.state);
        const restoredBare = WorldManager.restore(bare220);
        assertEqual(restoredBare.hash(), bare220.stateHash);
        assertDeepEqual(restoredBare.getEmotions(), [], 'tidak ada entri emosi karangan untuk snapshot m2.2.0');
        assertDeepEqual(restoredBare.getEmotion('npc_000001'),
          { characterId: 'npc_000001', valence: 50, arousal: 20, lastUpdatedTick: 0, lastStimulusType: null },
          'API baca tetap memberi semantik baseline');
      },
    },
    {
      name: 'M2.2.2 §regresi: Golden M0 tetap 32c31f71fe07a438 tick 43650',
      run() {
        const scenario = runDeterministicScenario(12345);
        assertEqual(scenario.finalHash, '32c31f71fe07a438');
        assertEqual(scenario.finalTick, 43650);
      },
    },
    {
      name: 'M2.2.2 §scheduler: emosi (termasuk sesudah stimulus) TIDAK mengubah outcome 30 hari; scheduler tidak menyentuh emosi',
      run() {
        const plain = populated(10);
        const stimulated = populated(10);
        stim(stimulated, { characterId: 'npc_000001', stimulusType: 'UJI-SCHED', valenceDelta: 30, arousalDelta: 40 });
        stim(stimulated, { characterId: 'npc_000002', stimulusType: 'UJI-SCHED', valenceDelta: -20, arousalDelta: 10 });
        const emotionsBefore = canonicalClone(stimulated.getState().emotions);
        const ra = advanceLifeSimulation(plain, 30 * 24);
        const rb = advanceLifeSimulation(stimulated, 30 * 24);
        assertEqual(ra.actionCount, 7200);
        assertEqual(rb.actionCount, 7200);
        assertEqual(rb.tick, 720 * 60);
        assertDeepEqual(stimulated.getState().lifeStates, plain.getState().lifeStates,
          'lifeStates identik — emosi tidak memengaruhi scheduler');
        assertDeepEqual(stimulated.getState().characters, plain.getState().characters,
          'karakter identik — emosi tidak memengaruhi scheduler');
        assertDeepEqual(stimulated.getState().emotions, emotionsBefore,
          'scheduler tidak mengubah emosi (decay hanya via advanceEmotionDecay eksplisit)');
        return 'worldHash(plain)=' + ra.worldHash;
      },
    },
    {
      name: 'M2.2.2 §decay determinisme: dua dunia identik menghasilkan decay & hash identik',
      run() {
        const build = () => {
          const w = populated(3, 8642);
          stim(w, { valenceDelta: 25, arousalDelta: 35 });
          assert(w.advanceHours(7).ok);
          advanceEmotionDecay(w);
          return w;
        };
        const a = build();
        const b = build();
        assertEqual(a.hash(), b.hash());
        assertDeepEqual(a.getState().emotions, b.getState().emotions);
        assertEqual(a.getState().eventLog.length, b.getState().eventLog.length);
      },
    },
  ];
}
