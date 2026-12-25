// Suite M2.2.1 Emotion Foundation: schema & baseline, validasi ketat,
// collection, integrasi populasi, migrasi snapshot M2.1.1, replay aditif,
// dan API baca. Emosi belum memengaruhi scheduler (batasan wajib §11).
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { validateWorldState, validateSnapshot } from '../core/state-validator.js';
import { computeHash } from '../shared/utilities/hash.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { generatePopulation, advanceLifeSimulation } from '../character/character-simulation.js';
import { createCharacter } from '../character/character-factory.js';
import { registerCharacter } from '../character/register-character.js';
import {
  EMOTION_DEFAULT_VALENCE,
  EMOTION_DEFAULT_AROUSAL,
  createDefaultEmotion,
  validateEmotionEntry,
  validateEmotionCollection,
  createDefaultEmotions,
  applyEmotionMigration,
  isPreEmotionSnapshot,
  parseEngineVersion,
} from '../character/emotion.js';
import { generatePersonalityTraits } from '../character/personality.js';
import { runDeterministicScenario } from './run-tests.js';
import { minimalInput, TEST_WORLD_RULES } from './character-fixtures.js';
import { assert, assertDeepEqual, assertEqual, assertNotDeepEqual, assertThrows } from './assert.js';

function manager(seed = 12345) {
  return new WorldManager({ worldId: 'm221-village', seed });
}

function baseline(id, extra = {}) {
  return { characterId: id, valence: 50, arousal: 20, lastUpdatedTick: 0, lastStimulusType: null, ...extra };
}

function fakeCharacters(ids) {
  return ids.map(id => ({ identity: { id } }));
}

// --- replay fixture (pola personality.test.js) ---
function replayFixture() {
  const w = manager(2468);
  const startSnap = w.snapshot();
  assert(generatePopulation(w, 10).ok);
  const finalState = w.getState();
  const events = finalState.eventLog.slice(startSnap.state.eventLog.length);
  assertEqual(events.map(e => e.type).join(','), 'LOCATIONS_CREATED,NPC_POPULATION_CREATED');
  return { w, startSnap, events, finalState, finalHash: w.hash() };
}

function tamperedReplay(mutator, withExpected = true) {
  const f = replayFixture();
  const evs = JSON.parse(JSON.stringify(f.events));
  mutator(evs[1]);
  const res = replayEvents(f.startSnap, evs, withExpected ? { expectedState: f.finalState } : {});
  return { ...f, res };
}

function assertReplayRejected(res, finalHash) {
  assert(!res.ok, 'replay payload emosi rusak harus gagal (bukan sukses semu)');
  assertEqual(res.firstFailure.code, 'REPLAY_REDUCER_FAILED');
  assertEqual(res.applied, 1, 'hanya LOCATIONS_CREATED yang teraplikasi; event populasi gagal utuh');
  assertEqual(res.state.characters.length, 0, 'tidak boleh ada karakter parsial dari payload rusak');
  assertEqual((res.state.emotions ?? []).length, 0, 'tidak boleh ada emosi parsial');
  assert(res.finalHash !== finalHash, 'hash state parsial tidak boleh dianggap sukses');
}

// --- snapshot legacy helpers ---
function legacySnapshot(mutator, engineVersion = 'm2.1.1') {
  const w = manager(12345);
  assert(generatePopulation(w, 10).ok);
  advanceLifeSimulation(w, 24);
  const before = w.getState();
  const legacy = JSON.parse(JSON.stringify(w.snapshot()));
  mutator(legacy, before);
  legacy.engineVersion = engineVersion;
  legacy.stateHash = computeHash(legacy.state);
  return { w, before, legacy };
}

export function getEmotionTests() {
  return [
    {
      name: 'M2.2.1 §1-5 schema: default valence 50, arousal 20, tick valid, stimulus null, deterministik',
      run() {
        const a = createDefaultEmotion('npc_000001');
        assertDeepEqual(a, baseline('npc_000001'));
        assertEqual(a.valence, EMOTION_DEFAULT_VALENCE);
        assertEqual(a.arousal, EMOTION_DEFAULT_AROUSAL);
        assert(Number.isInteger(a.lastUpdatedTick) && a.lastUpdatedTick >= 0);
        assertEqual(a.lastStimulusType, null);
        assertDeepEqual(createDefaultEmotion('npc_000001'), a, 'pembuatan deterministik');
        assertDeepEqual(createDefaultEmotions(fakeCharacters(['npc_000001', 'npc_000002'])),
          createDefaultEmotions(fakeCharacters(['npc_000001', 'npc_000002'])));
        assert(validateEmotionEntry(a).valid);
      },
    },
    {
      name: 'M2.2.1 §schema: tick inisialisasi eksplisit diterima; input factory tidak valid ditolak',
      run() {
        assertEqual(createDefaultEmotion('npc_000001', { tick: 43200 }).lastUpdatedTick, 43200);
        assertEqual(createDefaultEmotion('npc_000001', { lastUpdatedTick: 7 }).lastUpdatedTick, 7);
        assertEqual(createDefaultEmotion('npc_000001', { tick: 7, lastUpdatedTick: 7 }).lastUpdatedTick, 7);
        assertEqual(createDefaultEmotion('npc_000001', { lastStimulusType: 'uji' }).lastStimulusType, 'uji');
        assertThrows(() => createDefaultEmotion(''));
        assertThrows(() => createDefaultEmotion('   '));
        assertThrows(() => createDefaultEmotion(42));
        assertThrows(() => createDefaultEmotion('npc_000001', { tick: -1 }));
        assertThrows(() => createDefaultEmotion('npc_000001', { tick: 1.5 }));
        assertThrows(() => createDefaultEmotion('npc_000001', { tick: '10' }));
        assertThrows(() => createDefaultEmotion('npc_000001', { tick: NaN }));
        assertThrows(() => createDefaultEmotion('npc_000001', { tick: 1, lastUpdatedTick: 2 }));
        assertThrows(() => createDefaultEmotion('npc_000001', { lastStimulusType: 42 }));
      },
    },
    {
      name: 'M2.2.1 §6-9 validation: valence 0 & 100 diterima, -1 & 101 ditolak',
      run() {
        assert(validateEmotionEntry(baseline('npc_000001', { valence: 0 })).valid);
        assert(validateEmotionEntry(baseline('npc_000001', { valence: 100 })).valid);
        for (const bad of [-1, 101]) {
          const res = validateEmotionEntry(baseline('npc_000001', { valence: bad }));
          assert(!res.valid && res.errors.some(e => e.path === 'emotion.valence' && e.code === 'CHARACTER_VALUE_OUT_OF_RANGE'),
            'valence ' + bad + ': ' + JSON.stringify(res.errors));
        }
      },
    },
    {
      name: 'M2.2.1 §10-12 validation: arousal 0 & 100 diterima, di luar rentang ditolak',
      run() {
        assert(validateEmotionEntry(baseline('npc_000001', { arousal: 0 })).valid);
        assert(validateEmotionEntry(baseline('npc_000001', { arousal: 100 })).valid);
        for (const bad of [-1, 101, 200]) {
          const res = validateEmotionEntry(baseline('npc_000001', { arousal: bad }));
          assert(!res.valid && res.errors.some(e => e.path === 'emotion.arousal'),
            'arousal ' + bad + ': ' + JSON.stringify(res.errors));
        }
      },
    },
    {
      name: 'M2.2.1 §13 validation: decimal ditolak pada valence, arousal, dan tick',
      run() {
        for (const field of ['valence', 'arousal', 'lastUpdatedTick']) {
          const res = validateEmotionEntry(baseline('npc_000001', { [field]: 50.5 }));
          assert(!res.valid && res.errors.some(e => e.path === 'emotion.' + field), field + ': ' + JSON.stringify(res.errors));
        }
        const tickDecimal = validateEmotionEntry(baseline('npc_000001', { lastUpdatedTick: 0.5 }));
        assert(!tickDecimal.valid && tickDecimal.errors.some(e => e.path === 'emotion.lastUpdatedTick'));
      },
    },
    {
      name: 'M2.2.1 §14 validation: NaN dan Infinity ditolak',
      run() {
        for (const bad of [NaN, Infinity, -Infinity]) {
          for (const field of ['valence', 'arousal', 'lastUpdatedTick']) {
            const res = validateEmotionEntry(baseline('npc_000001', { [field]: bad }));
            assert(!res.valid && res.errors.some(e => e.path === 'emotion.' + field),
              field + '=' + String(bad) + ': ' + JSON.stringify(res.errors));
          }
        }
      },
    },
    {
      name: 'M2.2.1 §15 validation: string angka dan nilai non-angka ditolak (tanpa koersi)',
      run() {
        for (const bad of ['50', '20', true, null, {}, []]) {
          const res = validateEmotionEntry(baseline('npc_000001', { valence: bad }));
          assert(!res.valid && res.errors.some(e => e.path === 'emotion.valence' && e.code === 'CHARACTER_FIELD_TYPE_INVALID'),
            JSON.stringify(bad) + ': ' + JSON.stringify(res.errors));
        }
        assert(!validateEmotionEntry(baseline('npc_000001', { lastUpdatedTick: '0' })).valid);
      },
    },
    {
      name: 'M2.2.1 §16 validation: characterId kosong / hilang / tipe salah ditolak',
      run() {
        for (const bad of ['', '   ', 42, null]) {
          const res = validateEmotionEntry(baseline(bad));
          assert(!res.valid && res.errors.some(e => e.path === 'emotion.characterId'), JSON.stringify(bad));
        }
        const missing = baseline('npc_000001');
        delete missing.characterId;
        const resMissing = validateEmotionEntry(missing);
        assert(!resMissing.valid && resMissing.errors.some(e => e.path === 'emotion.characterId' && e.code === 'CHARACTER_FIELD_MISSING'));
        assert(!validateEmotionEntry(null).valid);
        assert(!validateEmotionEntry(['bukan-objek']).valid);
      },
    },
    {
      name: 'M2.2.1 §17-18 validation: tick negatif dan field wajib hilang ditolak',
      run() {
        const neg = validateEmotionEntry(baseline('npc_000001', { lastUpdatedTick: -1 }));
        assert(!neg.valid && neg.errors.some(e => e.path === 'emotion.lastUpdatedTick' && e.code === 'CHARACTER_VALUE_OUT_OF_RANGE'));
        for (const field of ['valence', 'arousal', 'lastUpdatedTick', 'lastStimulusType']) {
          const entry = baseline('npc_000001');
          delete entry[field];
          const res = validateEmotionEntry(entry);
          assert(!res.valid && res.errors.some(e => e.path === 'emotion.' + field && e.code === 'CHARACTER_FIELD_MISSING'), field);
        }
      },
    },
    {
      name: 'M2.2.1 §19 validation: lastStimulusType string/null diterima; tipe lain & string kosong ditolak',
      run() {
        assert(validateEmotionEntry(baseline('npc_000001', { lastStimulusType: null })).valid);
        assert(validateEmotionEntry(baseline('npc_000001', { lastStimulusType: 'pujian' })).valid);
        for (const bad of [42, true, {}, [], '', '   ']) {
          const res = validateEmotionEntry(baseline('npc_000001', { lastStimulusType: bad }));
          assert(!res.valid && res.errors.some(e => e.path === 'emotion.lastStimulusType'), JSON.stringify(bad));
        }
      },
    },
    {
      name: 'M2.2.1 §20 validation: properti tidak dikenal ditolak sesuai kontrak tertutup',
      run() {
        const res = validateEmotionEntry(baseline('npc_000001', { mood: 'senang' }));
        assert(!res.valid && res.errors.some(e => e.path === 'emotion.mood' && e.code === 'CHARACTER_UNKNOWN_FIELD'),
          JSON.stringify(res.errors));
      },
    },
    {
      name: 'M2.2.1 §21-25 collection: valid diterima; jumlah & mapping konsisten',
      run() {
        const chars = fakeCharacters(['npc_000001', 'npc_000002', 'npc_000003']);
        const emotions = createDefaultEmotions(chars);
        const res = validateEmotionCollection(emotions, chars);
        assert(res.valid, JSON.stringify(res.errors));
        // Urutan entri bebas — mapping dinilai per characterId.
        const shuffled = [emotions[2], emotions[0], emotions[1]];
        assert(validateEmotionCollection(shuffled, chars).valid);
        // Bentuk string ID juga diterima.
        assert(validateEmotionCollection(emotions, ['npc_000001', 'npc_000002', 'npc_000003']).valid);
        // Entri tidak valid di dalam collection ikut tertolak dengan path berindeks.
        const bad = canonicalClone(emotions);
        bad[1].arousal = 101;
        const resBad = validateEmotionCollection(bad, chars);
        assert(!resBad.valid && resBad.errors.some(e => e.path === 'emotions[1].arousal'), JSON.stringify(resBad.errors));
      },
    },
    {
      name: 'M2.2.1 §22 collection: duplicate characterId ditolak',
      run() {
        const chars = fakeCharacters(['npc_000001', 'npc_000002']);
        const emotions = [baseline('npc_000001'), baseline('npc_000001')];
        const res = validateEmotionCollection(emotions, chars);
        assert(!res.valid && res.errors.some(e => e.code === 'CHARACTER_ID_INVALID' && String(e.actual) === 'npc_000001'),
          JSON.stringify(res.errors));
      },
    },
    {
      name: 'M2.2.1 §23 collection: emosi yatim (tanpa karakter terkait) ditolak',
      run() {
        const chars = fakeCharacters(['npc_000001']);
        const emotions = [baseline('npc_000001'), baseline('npc_hantu')];
        const res = validateEmotionCollection(emotions, chars);
        assert(!res.valid && res.errors.some(e => String(e.actual) === 'npc_hantu'), JSON.stringify(res.errors));
      },
    },
    {
      name: 'M2.2.1 §24 collection: karakter tanpa emosi ditolak ketika collection wajib lengkap',
      run() {
        const chars = fakeCharacters(['npc_000001', 'npc_000002', 'npc_000003']);
        const res = validateEmotionCollection([baseline('npc_000001')], chars);
        assert(!res.valid);
        assert(res.errors.some(e => e.code === 'CHARACTER_FIELD_MISSING' && String(e.actual) === 'npc_000002'));
        assert(res.errors.some(e => e.code === 'CHARACTER_FIELD_MISSING' && String(e.actual) === 'npc_000003'));
        assert(!validateEmotionCollection('bukan-array', chars).valid);
        assert(!validateEmotionCollection([], 'bukan-array').valid);
      },
    },
    {
      name: 'M2.2.1 §state validator: yatim / duplikat / nilai invalid pada state.emotions ditolak',
      run() {
        const w = manager();
        assert(generatePopulation(w, 2).ok);
        const dangling = w.getState();
        dangling.emotions.push(baseline('npc_hantu'));
        assert(validateWorldState(dangling).some(x => x.includes('emotions') && x.includes('characterId')));
        const duplicated = w.getState();
        duplicated.emotions.push(canonicalClone(duplicated.emotions[0]));
        assert(validateWorldState(duplicated).some(x => x.includes('duplikat')));
        const invalid = w.getState();
        invalid.emotions[1].valence = 101;
        assert(validateWorldState(invalid).some(x => x.includes('emotions[1]') && x.includes('valence')));
        const invalidTick = w.getState();
        invalidTick.emotions[0].lastUpdatedTick = -5;
        assert(validateWorldState(invalidTick).some(x => x.includes('lastUpdatedTick')));
      },
    },
    {
      name: 'M2.2.1 §26-28 integrasi: NPC baru memperoleh baseline; jumlah emotions == NPC; tanpa duplikat',
      run() {
        const w = manager(12345);
        assert(generatePopulation(w, 10).ok);
        const s = w.getState();
        assertEqual(s.characters.length, 10);
        assertEqual(s.lifeStates.length, 10);
        assertEqual(s.personalities.length, 10);
        assertEqual(s.emotions.length, 10, 'jumlah emotions sama dengan jumlah NPC');
        assertEqual(s.emotions.length, s.characters.length);
        const ids = s.emotions.map(x => x.characterId);
        assertEqual(new Set(ids).size, 10, 'tidak ada duplicate emotion');
        assertDeepEqual(ids, s.characters.map(x => x.identity.id), 'mapping urutan konsisten dengan karakter');
        for (const entry of s.emotions) {
          assertDeepEqual(entry, baseline(entry.characterId), 'baseline untuk ' + entry.characterId);
        }
        assert(validateEmotionCollection(s.emotions, s.characters).valid);
        // Populasi kedua tidak menduplikasi emosi NPC lama.
        assert(generatePopulation(w, 3, { startSequence: 11 }).ok);
        const s2 = w.getState();
        assertEqual(s2.emotions.length, 13);
        assertEqual(new Set(s2.emotions.map(x => x.characterId)).size, 13);
        assertDeepEqual(s2.emotions.slice(0, 10), s.emotions, 'emosi NPC lama tidak berubah/duplikat');
      },
    },
    {
      name: 'M2.2.1 §integrasi: emosi pada populasi yang dibuat di tick berjalan memakai tick tersebut secara eksplisit',
      run() {
        const w = manager(777);
        w.advanceHours(5); // tick 300
        assert(generatePopulation(w, 2).ok);
        for (const entry of w.getState().emotions) assertEqual(entry.lastUpdatedTick, 300);
      },
    },
    {
      name: 'M2.2.1 §29 integrasi: personality tidak berubah oleh integrasi emosi',
      run() {
        const w = manager(12345);
        assert(generatePopulation(w, 10).ok);
        const s = w.getState();
        for (const p of s.personalities) {
          assertDeepEqual(p.traits, generatePersonalityTraits(12345, p.characterId));
        }
        // npc_000001 tetap trait M2.1 yang dikenal (77/39/73/26/27).
        assertDeepEqual(w.getPersonality('npc_000001'),
          { sociability: 77, curiosity: 39, caution: 73, persistence: 26, cooperativeness: 27 });
      },
    },
    {
      name: 'M2.2.1 §30 integrasi: manager RNG tidak bergeser oleh pembuatan emosi',
      run() {
        const w = manager(99);
        const before = w.rng.getState();
        assert(generatePopulation(w, 10).ok);
        assertDeepEqual(w.rng.getState(), before, 'stream induk utuh sesudah generasi + emosi');
        const rngBeforeRead = w.rng.getState();
        w.getEmotion('npc_000001');
        w.getEmotions();
        assertDeepEqual(w.rng.getState(), rngBeforeRead, 'API baca tidak mengonsumsi RNG');
      },
    },
    {
      name: 'M2.2.1 §31 integrasi: scheduler M1.1 tidak berubah (30 hari identik, emosi tetap baseline)',
      run() {
        const w = manager(12345);
        assert(generatePopulation(w, 10).ok);
        const emotionsBefore = canonicalClone(w.getState().emotions);
        const report = advanceLifeSimulation(w, 30 * 24);
        assertEqual(report.actionCount, 7200);
        assertEqual(report.tick, 720 * 60);
        const s = w.getState();
        assert(s.lifeStates.every(x => x.workHours > 0));
        assert(s.lifeStates.every(x => ['EAT', 'DRINK', 'SLEEP', 'WORK', 'REST'].includes(x.activity.id)));
        assertDeepEqual(s.emotions, emotionsBefore, 'emosi tidak disentuh scheduler pada tahap fondasi');
        assertDeepEqual(w.getPersonality('npc_000001'), generatePersonalityTraits(12345, 'npc_000001'));
        return 'worldHash=' + report.worldHash;
      },
    },
    {
      name: 'M2.2.1 §regresi: Golden M0 tetap 32c31f71fe07a438 (tick 43650); initial state tanpa kunci emotions',
      run() {
        const scenario = runDeterministicScenario(12345);
        assertEqual(scenario.finalHash, '32c31f71fe07a438');
        assertEqual(scenario.finalTick, 43650);
        const w = manager();
        assertEqual(w.getState().emotions, undefined, 'initial world belum memiliki emotions (valid, tidak dipaksa)');
        assertDeepEqual(w.getEmotions(), []);
        assertEqual(w.getEmotion('npc_000001'), null, 'karakter tak dikenal pada world kosong → null');
      },
    },
    {
      name: 'M2.2.1 §API baca: getEmotion clone read-only; tak dikenal null; default untuk entri absen; getEmotions deterministik',
      run() {
        const w = manager(12345);
        assert(generatePopulation(w, 2).ok);
        const entry = w.getEmotion('npc_000001');
        assertDeepEqual(entry, baseline('npc_000001'));
        entry.valence = 999; // mutasi salinan tidak boleh bocor ke state
        assertEqual(w.getEmotion('npc_000001').valence, 50);
        assertEqual(w.getEmotion('npc_tidak_ada'), null);
        assertThrows(() => w.getEmotion(''));
        const all = w.getEmotions();
        assertDeepEqual(all.map(x => x.characterId), ['npc_000001', 'npc_000002']);
        all[0].arousal = 999;
        assertEqual(w.getEmotions()[0].arousal, 20, 'getEmotions mengembalikan clone');
        // Karakter terdaftar via registerCharacter (non-populasi): default semantik, tanpa entri tersimpan.
        const host = new WorldManager({ worldId: 'living-village-01', seed: 5 });
        registerCharacter(host, createCharacter(minimalInput(), { worldId: 'living-village-01', tick: 1440 }, TEST_WORLD_RULES), TEST_WORLD_RULES);
        assertDeepEqual(host.getEmotion('char_000777'), baseline('char_000777'));
        assertDeepEqual(host.getEmotions(), [], 'default semantik tidak disuntikkan ke collection tersimpan');
      },
    },
    {
      name: 'M2.2.1 §32 snapshot: snapshot M2.1.1 tanpa emotions berhasil dimigrasi ke baseline',
      run() {
        const { before, legacy } = legacySnapshot(snap => { delete snap.state.emotions; }, 'm2.1.1');
        const restored = WorldManager.restore(legacy);
        const s = restored.getState();
        assertEqual(s.characters.length, 10);
        assertEqual(s.emotions.length, 10);
        for (const entry of s.emotions) assertDeepEqual(entry, baseline(entry.characterId));
        assert(validateEmotionCollection(s.emotions, s.characters).valid);
        assertEqual(restored.snapshot().engineVersion, 'm2.17.0');
        assertDeepEqual(s.characters.map(x => x.identity.id), before.characters.map(x => x.identity.id));
      },
    },
    {
      name: 'M2.2.1 §37 snapshot: migrasi tidak mengubah personality, lifeStates, karakter (M2.1.1 & M1.1)',
      run() {
        const a = legacySnapshot(snap => { delete snap.state.emotions; }, 'm2.1.1');
        const restoredA = WorldManager.restore(a.legacy);
        assertDeepEqual(restoredA.getState().personalities, a.before.personalities, 'personality M2.1.1 utuh');
        assertDeepEqual(restoredA.getState().lifeStates, a.before.lifeStates, 'lifeStates utuh');
        assertDeepEqual(restoredA.getState().characters, a.before.characters, 'karakter utuh');
        // Snapshot pra-personality (M1.1): kedua migrasi berlapis bekerja; personality default 50×5 + emosi baseline.
        const b = legacySnapshot(snap => { delete snap.state.emotions; delete snap.state.personalities; }, 'm1.1.0');
        const restoredB = WorldManager.restore(b.legacy);
        assertEqual(restoredB.getState().personalities.length, 10);
        for (const p of restoredB.getState().personalities) {
          assertDeepEqual(p.traits, { sociability: 50, curiosity: 50, caution: 50, persistence: 50, cooperativeness: 50 });
        }
        assertEqual(restoredB.getState().emotions.length, 10);
        assertDeepEqual(restoredB.getState().lifeStates, b.before.lifeStates);
      },
    },
    {
      name: 'M2.2.1 §33 snapshot: emotions valid yang sudah ada dipertahankan persis (tidak ditimpa)',
      run() {
        const { legacy } = legacySnapshot(snap => {
          snap.state.emotions[0] = { characterId: 'npc_000001', valence: 73, arousal: 41, lastUpdatedTick: 1440, lastStimulusType: 'pujian' };
          snap.state.emotions[1] = { characterId: 'npc_000002', valence: 5, arousal: 95, lastUpdatedTick: 2880, lastStimulusType: null };
        }, 'm2.2.0');
        const restored = WorldManager.restore(legacy);
        assertEqual(restored.hash(), legacy.stateHash, 'snapshot m2.2.0 termuat apa adanya, hash identik');
        assertDeepEqual(restored.getEmotion('npc_000001'),
          { characterId: 'npc_000001', valence: 73, arousal: 41, lastUpdatedTick: 1440, lastStimulusType: 'pujian' });
        assertDeepEqual(restored.getEmotion('npc_000002'),
          { characterId: 'npc_000002', valence: 5, arousal: 95, lastUpdatedTick: 2880, lastStimulusType: null });
      },
    },
    {
      name: 'M2.2.1 §34 snapshot: emotions invalid ditolak saat restore',
      run() {
        const mutations = [
          snap => { snap.state.emotions[0].valence = 101; },
          snap => { snap.state.emotions[1].lastUpdatedTick = -1; },
          snap => { snap.state.emotions[2].characterId = 'npc_hantu'; },
          snap => { snap.state.emotions.push(canonicalClone(snap.state.emotions[0])); },
          snap => { snap.state.emotions[0].lastStimulusType = 42; },
          snap => { snap.state.emotions[0].extra = 1; },
        ];
        for (const mutate of mutations) {
          const { legacy } = legacySnapshot(mutate, 'm2.2.0');
          assertThrows(() => WorldManager.restore(legacy), undefined, 'snapshot emosi invalid harus ditolak: ' + legacy.state.emotions);
        }
      },
    },
    {
      name: 'M2.2.1 §35 snapshot: migrasi/restore gagal tanpa mutasi parsial pada manager aktif',
      run() {
        const host = manager(4242);
        assert(generatePopulation(host, 3).ok);
        const hashBefore = host.hash();
        const emotionsBefore = host.getEmotions();
        const { legacy } = legacySnapshot(snap => { snap.state.emotions[0].valence = 999; }, 'm2.2.0');
        assertThrows(() => host.loadSnapshot(legacy));
        assertEqual(host.hash(), hashBefore, 'state aktif tidak berubah setelah restore gagal');
        assertDeepEqual(host.getEmotions(), emotionsBefore);
        // Checksum rusak juga gagal utuh (migrasi tidak pernah berjalan pada data tak terverifikasi).
        const corrupt = JSON.parse(JSON.stringify(legacy));
        corrupt.state.emotions[0].valence = 50; // hash tidak lagi cocok dengan stateHash lama
        assertThrows(() => host.loadSnapshot(corrupt));
        assertEqual(host.hash(), hashBefore);
      },
    },
    {
      name: 'M2.2.1 §36 snapshot: migrasi berulang idempotent (restore ulang hasil identik)',
      run() {
        const { legacy } = legacySnapshot(snap => { delete snap.state.emotions; }, 'm2.1.1');
        const once = WorldManager.restore(legacy);
        const snapOnce = once.snapshot();
        const twice = WorldManager.restore(JSON.parse(JSON.stringify(snapOnce)));
        assertEqual(twice.hash(), snapOnce.stateHash);
        assertDeepEqual(twice.getEmotions(), once.getEmotions());
        assertDeepEqual(twice.getState().personalities, once.getState().personalities);
        // Fungsi migrasi murni juga idempotent & tidak memutasi input.
        const input = once.getState();
        const inputCopy = canonicalClone(input);
        const migrated = applyEmotionMigration(input);
        assertDeepEqual(input, inputCopy, 'applyEmotionMigration tidak memutasi input');
        assertDeepEqual(applyEmotionMigration(migrated), migrated, 'migrasi kedua tidak mengubah apa pun');
        assertEqual(isPreEmotionSnapshot('m2.1.1'), true);
        assertEqual(isPreEmotionSnapshot('m1.1.0'), true);
        assertEqual(isPreEmotionSnapshot(undefined), true);
        assertEqual(isPreEmotionSnapshot('m2.2.0'), false);
      },
    },
    {
      name: 'M2.2.1 §snapshot: world kosong pra-M2.2 termigrasi tanpa kunci emotions (hash historis utuh)',
      run() {
        const w = manager(12345);
        const legacy = JSON.parse(JSON.stringify(w.snapshot()));
        legacy.engineVersion = 'm1.1.0';
        legacy.stateHash = computeHash(legacy.state);
        const restored = WorldManager.restore(legacy);
        assertEqual(restored.hash(), legacy.stateHash);
        assertEqual(restored.getState().emotions, undefined);
        assertEqual(restored.getState().characters.length, 0);
      },
    },
    {
      name: 'M2.2.1 §snapshot: versi tak dikenal (m9) tetap ditolak; emosi tidak dibuat diam-diam saat restore gagal',
      run() {
        const { legacy } = legacySnapshot(snap => { delete snap.state.emotions; }, 'm9.0.0');
        assertThrows(() => WorldManager.restore(legacy), undefined, 'engineVersion masa depan tak dikenal harus ditolak');
      },
    },
    {
      name: 'M2.2.1 §replay: event populasi M2.2.1 (dengan emotions) direplay identik dengan live',
      run() {
        const f = replayFixture();
        const res = replayEvents(f.startSnap, f.events, { expectedState: f.finalState });
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.applied, 2);
        assertEqual(res.finalHash, f.finalHash);
        assertDeepEqual(res.state.emotions, f.finalState.emotions);
        assertDeepEqual(res.state.personalities, f.finalState.personalities);
      },
    },
    {
      name: 'M2.2.1 §compat replay: event historis gaya M2.1.1 TANPA emotions tetap direplay (tanpa emosi dikarang)',
      run() {
        const { res } = tamperedReplay(ev => { delete ev.payload.emotions; }, false);
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.applied, 2);
        assertEqual(res.state.characters.length, 10);
        assertEqual(res.state.personalities.length, 10);
        assertEqual((res.state.emotions ?? []).length, 0, 'replay tidak menciptakan emosi — itu urusan migrasi snapshot (M2.2.3 untuk replay penuh)');
      },
    },
    {
      name: 'M2.2.1 §replay: emotions kurang dari karakter ditolak (EMOTION_COUNT_MISMATCH), atomik',
      run() {
        const { res, finalHash } = tamperedReplay(ev => { ev.payload.emotions.pop(); });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('EMOTION_COUNT_MISMATCH'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.2.1 §replay: emosi duplikat dalam payload ditolak (EMOTION_DUPLICATE), atomik',
      run() {
        const { res, finalHash } = tamperedReplay(ev => {
          ev.payload.emotions[1] = canonicalClone(ev.payload.emotions[0]);
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('EMOTION_DUPLICATE'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.2.1 §replay: characterId emosi asing ditolak (EMOTION_CHARACTER_MISMATCH), atomik',
      run() {
        const { res, finalHash } = tamperedReplay(ev => { ev.payload.emotions[3].characterId = 'npc_999999'; });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('EMOTION_CHARACTER_MISMATCH'), res.firstFailure.message);
      },
    },
    {
      name: 'M2.2.1 §replay: entri emosi tidak valid ditolak dengan path field (EMOTION_ENTRY_INVALID), atomik',
      run() {
        const { res, finalHash } = tamperedReplay(ev => { ev.payload.emotions[2].valence = 101; });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes('EMOTION_ENTRY_INVALID'), res.firstFailure.message);
        assert(res.firstFailure.message.includes('valence'), res.firstFailure.message);
        const res2 = tamperedReplay(ev => { ev.payload.emotions[0].lastStimulusType = 7; }).res;
        assert(!res2.ok && res2.firstFailure.message.includes('EMOTION_ENTRY_INVALID'), res2.firstFailure?.message);
      },
    },
    {
      name: 'M2.2.1 §replay+persistence: populasi + simulasi 24 jam replay identik (emosi persisten utuh)',
      run() {
        const w = manager(1357);
        const startSnap = w.snapshot();
        assert(generatePopulation(w, 3).ok);
        advanceLifeSimulation(w, 24);
        const finalState = w.getState();
        const events = finalState.eventLog.slice(startSnap.state.eventLog.length);
        const res = replayEvents(startSnap, events, { expectedState: finalState });
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.finalHash, w.hash());
        assertDeepEqual(res.state.emotions, finalState.emotions);
        // Snapshot hasil replay-final state pun termuat identik.
        const restored = WorldManager.restore(JSON.parse(JSON.stringify(w.snapshot())));
        assertEqual(restored.hash(), w.hash());
        assertNotDeepEqual(restored.getState().emotions, []);
      },
    },
    {
      name: 'M2.2.1 review-fix §klasifikasi: perbandingan versi NUMERIK terhadap batas m2.2.0 (tabel wajib review)',
      run() {
        const table = [
          ['m0.1.0', true], ['m1.1.0', true], ['m2.0.0', true], ['m2.1.1', true],
          ['m2.1.99', true], ['m2.2.0', false], ['m2.2.1', false], ['m2.10.0', false],
          ['m2.10.0', false], ['m2.20.0', false], ['m2.10.99', false],
        ];
        for (const [version, expected] of table) {
          assertEqual(isPreEmotionSnapshot(version), expected, version + ' -> pra-emotion=' + expected);
        }
        // Absen mengikuti kebijakan legacy yang berlaku: pra-emotion.
        assertEqual(isPreEmotionSnapshot(undefined), true);
        assertEqual(isPreEmotionSnapshot(null), true);
        // Parsing numerik itu sendiri: komponen menjadi angka, bukan karakter.
        assertDeepEqual(parseEngineVersion('m2.10.0'), { major: 2, minor: 10, patch: 0 });
        assertDeepEqual(parseEngineVersion('m2.20.7'), { major: 2, minor: 20, patch: 7 });
        assertDeepEqual(parseEngineVersion('m0.1.0'), { major: 0, minor: 1, patch: 0 });
      },
    },
    {
      name: 'M2.2.1 review-fix §malformed: parseEngineVersion/migrasi tidak diam-diam menerima format rusak',
      run() {
        for (const bad of ['m2.invalid', 'm2.2', 'm2', '2.2.0', 'v2.2.0', 'm2.2.0-beta', 'M2.2.0', 'm2..0', '', 220, {}, []]) {
          assertEqual(parseEngineVersion(bad), null, 'parse ' + JSON.stringify(bad) + ' harus null');
          // Malformed TIDAK diperlakukan sebagai versi lama (validator menolaknya sebelum migrasi).
          assertEqual(isPreEmotionSnapshot(bad), false, 'malformed ' + JSON.stringify(bad) + ' bukan pra-emotion');
        }
        assertEqual(parseEngineVersion(undefined), null);
        assertEqual(parseEngineVersion(null), null);
      },
    },
    {
      name: 'M2.2.1 review-fix §validateSnapshot: format malformed ditolak; historis sah & lineage m9 tetap seperti semula',
      run() {
        const base = (() => {
          const w = manager(12345);
          assert(generatePopulation(w, 2).ok);
          return JSON.parse(JSON.stringify(w.snapshot()));
        })();
        const withVersion = (v) => { const s = JSON.parse(JSON.stringify(base)); s.engineVersion = v; return s; };
        // Format historis sah (3 komponen numerik, lini didukung) diterima.
        for (const ok of ['m0.1.0', 'm1.0.0', 'm1.1.0', 'm2.0.0', 'm2.1.0', 'm2.1.1', 'm2.2.0', 'm2.10.0', 'm2.10.0', 'm2.20.0']) {
          const errs = validateSnapshot(withVersion(ok));
          assert(!errs.some(e => e.includes('engineVersion')), ok + ' harus diterima: ' + errs.join('; '));
        }
        // Absen tetap diterima (legacy M0.1.0).
        const noVer = JSON.parse(JSON.stringify(base));
        delete noVer.engineVersion;
        assert(!validateSnapshot(noVer).some(e => e.includes('engineVersion')), 'tanpa engineVersion tetap diterima');
        // Malformed ditolak sebagai format tidak valid.
        for (const bad of ['m2.invalid', 'm2.2', 'm2', '2.2.0', 'v2.2.0', 'm2.2.0-beta', '', 220]) {
          const errs = validateSnapshot(withVersion(bad));
          assert(errs.some(e => e.includes('engineVersion') && e.includes('format tidak valid')),
            JSON.stringify(bad) + ' harus ditolak malformed: ' + errs.join('; '));
        }
        // Lineage masa depan tak dikenal tetap ditolak dengan pesan kompatibilitas lama.
        const future = validateSnapshot(withVersion('m9.9.9'));
        assert(future.some(e => e.includes('engineVersion tidak kompatibel')), 'm9.9.9 tidak kompatibel: ' + future.join('; '));
      },
    },
    {
      name: 'M2.2.1 review-fix §restore: snapshot m2.10.0/m2.10.0/m2.20.0 TIDAK memperoleh migrasi emosi (state identik)',
      run() {
        for (const version of ['m2.10.0', 'm2.10.0', 'm2.20.0']) {
          const { before, legacy } = legacySnapshot(() => {}, version);
          const restored = WorldManager.restore(legacy);
          assertEqual(restored.hash(), legacy.stateHash, version + ': hash restore harus identik (tanpa migrasi)');
          assertDeepEqual(restored.getState().emotions, before.emotions, version + ': emotions utuh apa adanya');
          assertDeepEqual(restored.getState().personalities, before.personalities, version + ': personalities utuh');
          assertDeepEqual(restored.getState().lifeStates, before.lifeStates, version + ': lifeStates utuh');
        }
        // Kontras: m2.1.1 tetap ter-migrasi (baseline ditambahkan) — batasnya perilaku yang benar.
        const legacy211 = legacySnapshot(snap => { delete snap.state.emotions; }, 'm2.1.1');
        const migrated = WorldManager.restore(legacy211.legacy);
        assertEqual(migrated.getState().emotions.length, 10, 'm2.1.1 tetap memperoleh baseline emosi');
      },
    },
    {
      name: 'M2.2.1 review-fix §restore malformed: snapshot m2.invalid ditolak utuh, manager aktif tidak berubah',
      run() {
        const host = manager(4242);
        assert(generatePopulation(host, 3).ok);
        const hashBefore = host.hash();
        const { legacy } = legacySnapshot(() => {}, 'm2.invalid');
        assertThrows(() => WorldManager.restore(legacy), 'format tidak valid');
        assertThrows(() => host.loadSnapshot(legacy), 'format tidak valid');
        assertEqual(host.hash(), hashBefore, 'state aktif tidak berubah setelah penolakan malformed');
      },
    },
  ];
}
