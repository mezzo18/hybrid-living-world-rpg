// Suite M2.1 Personality Foundation: schema trait, generasi deterministik
// terisolasi, persistence, migrasi snapshot M1.1, replay, dan API baca.
// Personality belum memengaruhi scheduler (batasan wajib M2.1 §3.9).
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { validateWorldState } from '../core/state-validator.js';
import { computeHash } from '../shared/utilities/hash.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { generatePopulation, advanceLifeSimulation } from '../character/character-simulation.js';
import { createCharacter } from '../character/character-factory.js';
import { registerCharacter } from '../character/register-character.js';
import {
  PERSONALITY_TRAIT_IDS,
  createDefaultPersonalityTraits,
  validatePersonalityTraits,
  validatePersonalityEntry,
  generatePersonalityTraits,
} from '../character/personality.js';
import { runDeterministicScenario } from './run-tests.js';
import { minimalInput, TEST_WORLD_RULES } from './character-fixtures.js';
import { assert, assertDeepEqual, assertEqual, assertNotDeepEqual, assertThrows } from './assert.js';

const DEFAULTS = { sociability: 50, curiosity: 50, caution: 50, persistence: 50, cooperativeness: 50 };

function manager(seed = 12345) {
  return new WorldManager({ worldId: 'm21-village', seed });
}

function traitsOf(state, characterId) {
  return (state.personalities ?? []).find(x => x.characterId === characterId)?.traits;
}

function allTraits(state) {
  return (state.personalities ?? []).map(x => x.traits);
}

// --- M2.1.1 replay-hardening fixture: snapshot kosong + event generasi penuh ---
function replayFixture() {
  const w = manager(2468);
  const startSnap = w.snapshot();
  assert(generatePopulation(w, 10).ok);
  const finalState = w.getState();
  const events = finalState.eventLog.slice(startSnap.state.eventLog.length);
  assertEqual(events.map(e => e.type).join(','), 'LOCATIONS_CREATED,NPC_POPULATION_CREATED');
  return { w, startSnap, events, finalState, finalHash: w.hash() };
}

function tamperedReplay(mutator) {
  const f = replayFixture();
  const evs = JSON.parse(JSON.stringify(f.events));
  mutator(evs[1]);
  const res = replayEvents(f.startSnap, evs, { expectedState: f.finalState });
  return { ...f, res };
}

function assertReplayRejected(res, finalHash) {
  assert(!res.ok, 'replay payload rusak harus gagal (bukan sukses semu)');
  assertEqual(res.firstFailure.code, 'REPLAY_REDUCER_FAILED');
  assertEqual(res.applied, 1, 'hanya LOCATIONS_CREATED yang teraplikasi; event populasi gagal utuh');
  assertEqual(res.state.characters.length, 0, 'tidak boleh ada karakter parsial dari payload rusak');
  assertEqual((res.state.personalities ?? []).length, 0, 'tidak boleh ada personality parsial');
  assert(res.finalHash !== finalHash, 'hash state parsial tidak boleh dianggap sukses');
}

export function getPersonalityTests() {
  return [
    {
      name: 'M2.1 §schema: default netral 50×5 valid dan lima trait wajib',
      run() {
        assertDeepEqual(createDefaultPersonalityTraits(), DEFAULTS);
        assertEqual(PERSONALITY_TRAIT_IDS.length, 5);
        const res = validatePersonalityTraits(createDefaultPersonalityTraits());
        assert(res.valid, JSON.stringify(res.errors));
        const entry = validatePersonalityEntry({ characterId: 'npc_000001', traits: createDefaultPersonalityTraits() });
        assert(entry.valid, JSON.stringify(entry.errors));
      },
    },
    {
      name: 'M2.1 §schema: nilai batas 0 dan 100 valid',
      run() {
        const traits = { sociability: 0, curiosity: 100, caution: 0, persistence: 100, cooperativeness: 50 };
        assert(validatePersonalityTraits(traits).valid);
      },
    },
    {
      name: 'M2.1 §schema: trait hilang ditolak dengan path field yang benar',
      run() {
        const traits = createDefaultPersonalityTraits();
        delete traits.caution;
        const res = validatePersonalityTraits(traits);
        assert(!res.valid);
        assert(res.errors.some(e => e.path === 'personality.caution'), JSON.stringify(res.errors));
      },
    },
    {
      name: 'M2.1 §schema: nilai negatif dan >100 ditolak (range)',
      run() {
        for (const bad of [-1, 101]) {
          const traits = createDefaultPersonalityTraits();
          traits.curiosity = bad;
          const res = validatePersonalityTraits(traits);
          assert(!res.valid && res.errors.some(e => e.path === 'personality.curiosity' && e.code === 'CHARACTER_VALUE_OUT_OF_RANGE'),
            'nilai ' + bad + ': ' + JSON.stringify(res.errors));
        }
      },
    },
    {
      name: 'M2.1 §schema: nilai desimal ditolak (integer wajib)',
      run() {
        const traits = createDefaultPersonalityTraits();
        traits.persistence = 50.5;
        const res = validatePersonalityTraits(traits);
        assert(!res.valid && res.errors.some(e => e.path === 'personality.persistence'), JSON.stringify(res.errors));
      },
    },
    {
      name: 'M2.1 §schema: string, null, dan trait tak dikenal ditolak',
      run() {
        const asString = createDefaultPersonalityTraits();
        asString.sociability = 'tinggi';
        assert(!validatePersonalityTraits(asString).valid);
        const asNull = createDefaultPersonalityTraits();
        asNull.caution = null;
        assert(!validatePersonalityTraits(asNull).valid);
        assert(!validatePersonalityTraits(null).valid);
        const extra = createDefaultPersonalityTraits();
        extra.ambition = 10;
        const resExtra = validatePersonalityTraits(extra);
        assert(!resExtra.valid && resExtra.errors.some(e => e.path === 'personality.ambition'), JSON.stringify(resExtra.errors));
        const badEntry = validatePersonalityEntry({ traits: createDefaultPersonalityTraits() });
        assert(!badEntry.valid && badEntry.errors.some(e => e.path.includes('characterId')), JSON.stringify(badEntry.errors));
        assert(!validatePersonalityEntry('bukan-objek').valid);
      },
    },
    {
      name: 'M2.1 §schema: NaN dan Infinity ditolak dengan path yang benar',
      run() {
        for (const bad of [NaN, Infinity, -Infinity]) {
          const traits = createDefaultPersonalityTraits();
          traits.cooperativeness = bad;
          const res = validatePersonalityTraits(traits);
          assert(!res.valid && res.errors.some(e => e.path === 'personality.cooperativeness'),
            String(bad) + ': ' + JSON.stringify(res.errors));
        }
      },
    },
    {
      name: 'M2.1 §state validator: entri merujuk karakter tak ada / duplikat / trait invalid ditolak',
      run() {
        const w = manager();
        assert(generatePopulation(w, 2).ok);
        const dangling = w.getState();
        dangling.personalities.push({ characterId: 'npc_hantu', traits: createDefaultPersonalityTraits() });
        assert(validateWorldState(dangling).some(x => x.includes('personalities') && x.includes('characterId')));
        const duplicated = w.getState();
        duplicated.personalities.push(canonicalClone(duplicated.personalities[0]));
        assert(validateWorldState(duplicated).some(x => x.includes('duplikat')));
        const invalid = w.getState();
        invalid.personalities[1].traits.sociability = 101;
        assert(validateWorldState(invalid).some(x => x.includes('personalities[1]') && x.includes('sociability')));
      },
    },
    {
      name: 'M2.1 §generasi: fungsi murni deterministik per (seed, npcId), rentang 20..80',
      run() {
        const a = generatePersonalityTraits(12345, 'npc_000001');
        const b = generatePersonalityTraits(12345, 'npc_000001');
        assertDeepEqual(a, b);
        for (const id of PERSONALITY_TRAIT_IDS) {
          assert(Number.isInteger(a[id]) && a[id] >= 20 && a[id] <= 80, id + '=' + a[id]);
        }
        assertThrows(() => generatePersonalityTraits(1, ''));
      },
    },
    {
      name: 'M2.1 §determinisme: dua dunia seed sama menghasilkan personality 10 NPC identik',
      run() {
        const a = manager(12345);
        const b = manager(12345);
        assert(generatePopulation(a, 10).ok);
        assert(generatePopulation(b, 10).ok);
        assertDeepEqual(allTraits(a.getState()), allTraits(b.getState()));
        assertEqual(a.getState().personalities.length, 10);
      },
    },
    {
      name: 'M2.1 §determinisme: seed berbeda menghasilkan variasi populasi yang terbukti',
      run() {
        const a = manager(12345);
        const b = manager(54321);
        assert(generatePopulation(a, 10).ok);
        assert(generatePopulation(b, 10).ok);
        assertNotDeepEqual(allTraits(a.getState()), allTraits(b.getState()),
          'populasi seed berbeda tidak boleh identik seluruhnya');
      },
    },
    {
      name: 'M2.1 §isolasi RNG: generasi populasi tidak menggeser stream RNG manager',
      run() {
        const w = manager(99);
        const before = w.rng.getState();
        assert(generatePopulation(w, 10).ok);
        assertDeepEqual(w.rng.getState(), before, 'stream induk utuh sesudah generasi');
      },
    },
    {
      name: 'M2.1 §isolasi: NPC lama tidak berubah ketika populasi baru ditambahkan',
      run() {
        const w = manager(12345);
        assert(generatePopulation(w, 2).ok);
        const beforeTraits = canonicalClone(allTraits(w.getState()));
        const beforeChars = canonicalClone(w.getState().characters);
        assert(generatePopulation(w, 3, { startSequence: 3 }).ok);
        const s = w.getState();
        assertEqual(s.personalities.length, 5);
        assertDeepEqual(allTraits(s).slice(0, 2), beforeTraits);
        assertDeepEqual(s.characters.slice(0, 2), beforeChars);
      },
    },
    {
      name: 'M2.1 §isolasi: hasil generasi karakter & life state M1.1 tidak berubah oleh personality',
      run() {
        const w = manager(12345);
        assert(generatePopulation(w, 1).ok);
        const s = w.getState();
        assertEqual(s.characters[0].identity.id, 'npc_000001');
        assertEqual(s.lifeStates[0].inventory.foodUnits, 40);
        assertEqual(s.lifeStates[0].inventory.waterUnits, 45);
        assertDeepEqual(s.lifeStates[0].needs, { hunger: 20, thirst: 20, fatigue: 15 });
        assertDeepEqual(traitsOf(s, 'npc_000001'), generatePersonalityTraits(12345, 'npc_000001'));
      },
    },
    {
      name: 'M2.1 §regresi: Golden M0 skenario standar tetap 32c31f71fe07a438 (tick 43650)',
      run() {
        const scenario = runDeterministicScenario(12345);
        assertEqual(scenario.finalHash, '32c31f71fe07a438');
        assertEqual(scenario.finalTick, 43650);
      },
    },
    {
      name: 'M2.1 §persistence: snapshot m2 tersimpan dimuat kembali dengan trait & hash identik',
      run() {
        const w = manager(12345);
        assert(generatePopulation(w, 10).ok);
        advanceLifeSimulation(w, 24);
        const snap = w.snapshot();
        const restored = WorldManager.restore(JSON.parse(JSON.stringify(snap)));
        assertDeepEqual(allTraits(restored.getState()), allTraits(w.getState()));
        assertEqual(restored.hash(), snap.stateHash);
        assertEqual(restored.hash(), w.hash());
      },
    },
    {
      name: 'M2.1 §migrasi: snapshot M1.1 tanpa personalities dimuat, default 50×5 diterapkan, ID & lifeStates utuh',
      run() {
        const w = manager(12345);
        assert(generatePopulation(w, 10).ok);
        advanceLifeSimulation(w, 24);
        const before = w.getState();
        const legacy = JSON.parse(JSON.stringify(w.snapshot()));
        delete legacy.state.personalities;
        legacy.engineVersion = 'm1.1.0';
        legacy.stateHash = computeHash(legacy.state);
        const restored = WorldManager.restore(legacy);
        const s = restored.getState();
        assertEqual(s.characters.length, 10);
        assertDeepEqual(s.characters.map(x => x.identity.id), before.characters.map(x => x.identity.id));
        assertEqual(s.seed, before.seed);
        assertDeepEqual(s.lifeStates, before.lifeStates);
        assertEqual(s.personalities.length, 10);
        for (const traits of allTraits(s)) assertDeepEqual(traits, DEFAULTS);
        // Snapshot baru menyimpan personality; muat ulang stabil (hash identik).
        const snap2 = restored.snapshot();
        const again = WorldManager.restore(JSON.parse(JSON.stringify(snap2)));
        assertDeepEqual(allTraits(again.getState()), allTraits(s));
        assertEqual(again.hash(), snap2.stateHash);
      },
    },
    {
      name: 'M2.1 §migrasi: karakter hasil registerCharacter (non-populasi) pada snapshot lama memperoleh default',
      run() {
        const host = new WorldManager({ worldId: 'living-village-01', seed: 5 });
        registerCharacter(host, createCharacter(minimalInput(), { worldId: 'living-village-01', tick: 1440 }, TEST_WORLD_RULES), TEST_WORLD_RULES);
        const legacy = JSON.parse(JSON.stringify(host.snapshot()));
        legacy.engineVersion = 'm1.0.0';
        legacy.stateHash = computeHash(legacy.state);
        const restored = WorldManager.restore(legacy);
        assertDeepEqual(restored.getPersonality('char_000777'), DEFAULTS);
        assertEqual(restored.getState().characters.length, 1);
      },
    },
    {
      name: 'M2.1 §replay: generasi populasi direkonstruksi dari event log secara identik (tanpa undian baru)',
      run() {
        const w = manager(2468);
        const startSnap = w.snapshot();
        assert(generatePopulation(w, 10).ok);
        const finalState = w.getState();
        const events = finalState.eventLog.slice(startSnap.state.eventLog.length);
        assertEqual(events.map(e => e.type).join(','), 'LOCATIONS_CREATED,NPC_POPULATION_CREATED');
        const replay = replayEvents(startSnap, events, { expectedState: finalState });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        assertDeepEqual(allTraits(replay.state), allTraits(finalState));
      },
    },
    {
      name: 'M2.1 §replay: populasi + simulasi kehidupan 24 jam replay identik dari snapshot kosong',
      run() {
        const w = manager(1357);
        const startSnap = w.snapshot();
        assert(generatePopulation(w, 3).ok);
        advanceLifeSimulation(w, 24);
        const finalState = w.getState();
        const events = finalState.eventLog.slice(startSnap.state.eventLog.length);
        const replay = replayEvents(startSnap, events, { expectedState: finalState });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        assertDeepEqual(allTraits(replay.state), allTraits(finalState));
      },
    },
    {
      name: 'M2.1 §API baca: getPersonality read-only mengembalikan clone; tak dikenal null; default untuk entri absen',
      run() {
        const w = manager(12345);
        assert(generatePopulation(w, 2).ok);
        const rngBefore = w.rng.getState();
        const traits = w.getPersonality('npc_000001');
        assertDeepEqual(traits, traitsOf(w.getState(), 'npc_000001'));
        traits.sociability = 999; // mutasi salinan tidak boleh bocor ke state
        assert(w.getPersonality('npc_000001').sociability <= 100);
        assertEqual(w.getPersonality('npc_tidak_ada'), null);
        assertDeepEqual(w.rng.getState(), rngBefore, 'pembacaan tidak mengonsumsi RNG');
        const host = new WorldManager({ worldId: 'living-village-01', seed: 5 });
        registerCharacter(host, createCharacter(minimalInput(), { worldId: 'living-village-01', tick: 1440 }, TEST_WORLD_RULES), TEST_WORLD_RULES);
        assertDeepEqual(host.getPersonality('char_000777'), DEFAULTS);
        assertDeepEqual(host.getPersonalities(), []);
      },
    },
    {
      name: 'M2.1 §batas scope: personality tidak memengaruhi scheduler M1.1 (hasil 30 hari tetap)',
      run() {
        const w = manager(12345);
        assert(generatePopulation(w, 10).ok);
        const report = advanceLifeSimulation(w, 30 * 24);
        assertEqual(report.actionCount, 7200);
        assertEqual(report.tick, 720 * 60);
        const s = w.getState();
        assert(s.lifeStates.every(x => x.workHours > 0));
        assert(s.lifeStates.every(x => ['EAT', 'DRINK', 'SLEEP', 'WORK', 'REST'].includes(x.activity.id)));
        // Personality tidak berubah oleh simulasi kehidupan.
        assertDeepEqual(traitsOf(s, 'npc_000001'), generatePersonalityTraits(12345, 'npc_000001'));
        return 'worldHash=' + report.worldHash;
      },
    },
    {
      name: 'M2.1.1 §replay valid: payload populasi lengkap direplay identik (hash & personality sama)',
      run() {
        const f = replayFixture();
        const res = replayEvents(f.startSnap, f.events, { expectedState: f.finalState });
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.applied, 2);
        assertEqual(res.finalHash, f.finalHash);
        assertDeepEqual(allTraits(res.state), allTraits(f.finalState));
      },
    },
    {
      name: 'M2.1.1 §replay: payload tanpa personalities ditolak (PERSONALITY_PAYLOAD_MISSING), tanpa state parsial',
      run() {
        const { res, finalHash } = tamperedReplay(ev => { delete ev.payload.personalities; });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('PERSONALITY_PAYLOAD_MISSING'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.1.1 §replay: personalities kosong ditolak',
      run() {
        const { res, finalHash } = tamperedReplay(ev => { ev.payload.personalities = []; });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('PERSONALITY_PAYLOAD_MISSING'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.1.1 §replay: personalities kurang dari karakter ditolak (PERSONALITY_COUNT_MISMATCH)',
      run() {
        const { res, finalHash } = tamperedReplay(ev => { ev.payload.personalities.pop(); });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('PERSONALITY_COUNT_MISMATCH'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.1.1 §replay: personalities lebih dari karakter ditolak (PERSONALITY_COUNT_MISMATCH)',
      run() {
        const { res, finalHash } = tamperedReplay(ev => {
          ev.payload.personalities.push({ characterId: 'npc_999999', traits: createDefaultPersonalityTraits() });
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('PERSONALITY_COUNT_MISMATCH'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.1.1 §replay: personality characterId asing ditolak (PERSONALITY_CHARACTER_MISMATCH)',
      run() {
        const { res, finalHash } = tamperedReplay(ev => { ev.payload.personalities[3].characterId = 'npc_999999'; });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('PERSONALITY_CHARACTER_MISMATCH'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.1.1 §replay: personality duplikat ditolak (PERSONALITY_DUPLICATE)',
      run() {
        const { res, finalHash } = tamperedReplay(ev => {
          ev.payload.personalities[1] = canonicalClone(ev.payload.personalities[0]);
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('PERSONALITY_DUPLICATE'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.1.1 §replay: trait tidak valid ditolak dengan path field (PERSONALITY_TRAIT_INVALID)',
      run() {
        const { res, finalHash } = tamperedReplay(ev => { ev.payload.personalities[2].traits.sociability = 101; });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('PERSONALITY_TRAIT_INVALID'), res.firstFailure.message);
        assert(res.firstFailure.message.includes('sociability'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.1.1 §replay: lifeStates tidak cocok jumlah ditolak (LIFE_STATE_COUNT_MISMATCH)',
      run() {
        const { res, finalHash } = tamperedReplay(ev => { ev.payload.lifeStates.pop(); });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('LIFE_STATE_COUNT_MISMATCH'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.1.1 §replay: lifeState characterId asing ditolak (LIFE_STATE_CHARACTER_MISMATCH)',
      run() {
        const { res, finalHash } = tamperedReplay(ev => { ev.payload.lifeStates[4].characterId = 'npc_999999'; });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('LIFE_STATE_CHARACTER_MISMATCH'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.1.1 §replay: payload.count tidak cocok ditolak (NPC_POPULATION_COUNT_MISMATCH)',
      run() {
        const { res, finalHash } = tamperedReplay(ev => { ev.payload.count = 999; });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('NPC_POPULATION_COUNT_MISMATCH'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.1.1 §replay: payload.characterIds tidak cocok urutan ditolak',
      run() {
        const { res, finalHash } = tamperedReplay(ev => { ev.payload.characterIds.reverse(); });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('NPC_POPULATION_CHARACTER_IDS_MISMATCH'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.1.1 §replay: event.targetIds tidak cocok ditolak',
      run() {
        const { res, finalHash } = tamperedReplay(ev => { ev.targetIds.pop(); });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('NPC_POPULATION_TARGET_IDS_MISMATCH'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.1.1 §compat: event historis gaya M1.1 (tanpa data lengkap) gagal eksplisit — personality tidak dikarang',
      run() {
        const { res, finalHash } = tamperedReplay(ev => {
          ev.payload = { count: ev.payload.count, characterIds: [...ev.payload.characterIds] };
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('PAYLOAD_MISSING'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.1.1 §replay: karakter duplikat dalam payload.characters ditolak (NPC_DUPLICATE)',
      run() {
        const { res, finalHash } = tamperedReplay(ev => {
          ev.payload.characters[1] = canonicalClone(ev.payload.characters[0]);
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('NPC_DUPLICATE'), res.firstFailure.message);
        assert(res.firstFailure.message.includes('duplikat'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.1.1 §replay: life state duplikat untuk characterId yang sama ditolak (LIFE_STATE_DUPLICATE)',
      run() {
        const { res, finalHash } = tamperedReplay(ev => {
          ev.payload.lifeStates[1] = canonicalClone(ev.payload.lifeStates[0]);
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('LIFE_STATE_DUPLICATE'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.1.1 §replay: ID yang sudah dipakai state sebelumnya ditolak (benturan karakter, lifeState, personality)',
      run() {
        // State awal replay SUDAH berisi 5 NPC (npc_000001..npc_000005);
        // event populasi berikutnya membawa npc_000006..npc_000008.
        const w = manager(2468);
        assert(generatePopulation(w, 5).ok);
        const midSnap = w.snapshot();
        const prior = w.getState();
        assert(generatePopulation(w, 3, { startSequence: 6 }).ok);
        const finalState = w.getState();
        const goodEvents = finalState.eventLog.slice(midSnap.state.eventLog.length);
        assertEqual(goodEvents.length, 1);
        assertEqual(goodEvents[0].type, 'NPC_POPULATION_CREATED');

        const reject = (mutator, expectedCode) => {
          const evs = JSON.parse(JSON.stringify(goodEvents));
          mutator(evs[0]);
          const res = replayEvents(midSnap, evs, { expectedState: finalState });
          assert(!res.ok, 'payload bentrok state sebelumnya harus gagal: ' + expectedCode);
          assertEqual(res.firstFailure.code, 'REPLAY_REDUCER_FAILED');
          assert(res.firstFailure.message.includes(expectedCode),
            expectedCode + ' — dapat: ' + res.firstFailure.message);
          assertEqual(res.applied, 0, 'event populasi gagal utuh, tidak ada yang teraplikasi');
          assertEqual(res.state.characters.length, 5, 'state yang dilaporkan tetap state awal (5 NPC lama), tanpa tambahan parsial');
          assertEqual((res.state.personalities ?? []).length, 5);
        };

        // (a) Benturan karakter: payload membawa kembali npc_000001 yang sudah ada.
        reject(ev => {
          ev.payload.characters[0] = canonicalClone(prior.characters[0]);
          ev.payload.lifeStates[0].characterId = 'npc_000001';
          ev.payload.personalities[0].characterId = 'npc_000001';
          ev.payload.characterIds[0] = 'npc_000001';
          ev.targetIds[0] = 'npc_000001';
        }, 'NPC_DUPLICATE');

        // (b) Benturan lifeState: characterId menunjuk NPC lama yang tidak ada di payload.
        reject(ev => {
          ev.payload.lifeStates[0].characterId = 'npc_000001';
        }, 'LIFE_STATE_CHARACTER_MISMATCH');

        // (c) Benturan personality: characterId menunjuk NPC lama yang tidak ada di payload.
        reject(ev => {
          ev.payload.personalities[0].characterId = 'npc_000001';
        }, 'PERSONALITY_CHARACTER_MISMATCH');
      },
    },
  ];
}
