// Suite M2.2.3 Emotion Replay Compatibility: replayEvents() tetap replay
// mentah (tanpa emosi karangan untuk event historis), sedangkan
// replayEventsWithEmotionMigration() menambahkan baseline emosi HANYA untuk
// snapshot awal pra-emosi — dengan historicalReplayHash (mentah) dan
// finalHash (pasca-migrasi) yang dibedakan. Semantik replay lama, scheduler,
// dan RNG tidak berubah.
import { WorldManager, ENGINE_VERSION } from '../core/world-manager.js';
import { replayEvents, replayEventsWithEmotionMigration } from '../core/event-replay.js';
import { computeHash } from '../shared/utilities/hash.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { generatePopulation } from '../character/character-simulation.js';
import { applyEmotionStimulus, advanceEmotionDecay } from '../character/emotion-simulation.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function manager(seed = 12345) {
  return new WorldManager({ worldId: 'm223-village', seed });
}

function baseline(id, extra = {}) {
  return { characterId: id, valence: 50, arousal: 20, lastUpdatedTick: 0, lastStimulusType: null, ...extra };
}

function versionedSnapshot(w, version) {
  const snap = JSON.parse(JSON.stringify(w.snapshot()));
  if (version === undefined) delete snap.engineVersion;
  else snap.engineVersion = version;
  snap.stateHash = computeHash(snap.state);
  return snap;
}

function stripPopulationEmotions(events, skipFirst = false) {
  let skipped = false;
  for (const e of events) {
    if (e.type !== 'NPC_POPULATION_CREATED') continue;
    if (skipFirst && !skipped) { skipped = true; continue; }
    delete e.payload.emotions;
  }
  return events;
}

// Satu populasi historis (event lama tanpa payload.emotions) di atas
// snapshot awal berversi bebas.
function historicalPopScenario({ version = 'm2.1.1', count = 3, seed = 2468 } = {}) {
  const w = manager(seed);
  const startSnap = versionedSnapshot(w, version);
  assert(generatePopulation(w, count).ok);
  const finalState = w.getState();
  const liveEvents = canonicalClone(finalState.eventLog);
  const events = stripPopulationEmotions(canonicalClone(liveEvents));
  return { w, startSnap, events, liveEvents, finalState };
}

function emotionById(state, id) {
  return (state.emotions || []).find(x => x.characterId === id) || null;
}

function characterIds(state) {
  return state.characters.map(c => c.identity.id);
}

export function getEmotionReplayTests() {
  return [
    {
      name: 'M2.2.3 §raw: replayEvents historis tetap tanpa emosi (semantik lama utuh); API baru membedakan dua hash',
      run() {
        const { startSnap, events } = historicalPopScenario();
        const raw = replayEvents(startSnap, events);
        assert(raw.ok, JSON.stringify(raw.firstFailure));
        assert(!('emotions' in raw.state), 'replay mentah tidak boleh menciptakan emosi yang tidak tercatat');
        const res = replayEventsWithEmotionMigration(startSnap, events);
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.historicalReplayHash, raw.finalHash, 'historicalReplayHash == hash replay mentah');
        assert(res.finalHash !== res.historicalReplayHash, 'finalHash pasca-migrasi harus berbeda');
        assertEqual(res.finalHash, computeHash(res.state));
        assertDeepEqual(res.compatibilityMigration, {
          applied: true,
          sourceEngineVersion: 'm2.1.1',
          policy: 'emotion-baseline-m2.2.0',
          addedCharacterIds: characterIds(res.state),
        });
        for (const id of characterIds(res.state)) {
          assertDeepEqual(emotionById(res.state, id), baseline(id), 'baseline untuk ' + id);
        }
        // Migrasi tidak menyentuh eventLog/revision/nextEventSeq/karakter.
        assertDeepEqual(res.state.eventLog, raw.state.eventLog);
        assertEqual(res.state.revision, raw.state.revision);
        assertEqual(res.state.nextEventSeq, raw.state.nextEventSeq);
        assertDeepEqual(res.state.characters, raw.state.characters);
      },
    },
    {
      name: 'M2.2.3 §determinisme+immutability: dua run identik; snapshot & events input tidak dimutasi',
      run() {
        const { startSnap, events } = historicalPopScenario();
        const snapBefore = canonicalClone(startSnap);
        const eventsBefore = canonicalClone(events);
        const r1 = replayEventsWithEmotionMigration(startSnap, events);
        const r2 = replayEventsWithEmotionMigration(startSnap, events);
        assert(r1.ok && r2.ok);
        assertDeepEqual(r1, r2, 'hasil dua run harus identik penuh');
        assertDeepEqual(startSnap, snapBefore, 'snapshot input tidak boleh berubah');
        assertDeepEqual(events, eventsBefore, 'events input tidak boleh berubah');
      },
    },
    {
      name: 'M2.2.3 §expectation: expectedHash/expectedState dibandingkan terhadap hasil pasca-migrasi',
      run() {
        const { startSnap, events } = historicalPopScenario();
        const migrated = replayEventsWithEmotionMigration(startSnap, events);
        assert(migrated.ok);
        const res = replayEventsWithEmotionMigration(startSnap, events, {
          expectedHash: migrated.finalHash,
          expectedState: migrated.state,
        });
        assert(res.ok, JSON.stringify(res.firstDifference));
        assertEqual(res.firstDifference, null);
        assertEqual(res.finalHash, migrated.finalHash);
      },
    },
    {
      name: 'M2.2.3 §expectation mismatch: hash historis ditolak pasca-migrasi; state mentah menghasilkan firstDifference emotions',
      run() {
        const { startSnap, events } = historicalPopScenario();
        const raw = replayEvents(startSnap, events);
        assert(raw.ok);
        const byHash = replayEventsWithEmotionMigration(startSnap, events, { expectedHash: raw.finalHash });
        assert(!byHash.ok, 'hash historis tidak boleh diterima sebagai hash akhir pasca-migrasi');
        assertEqual(byHash.firstDifference.component, 'finalHash');
        assertEqual(byHash.firstDifference.expected, raw.finalHash);
        assertEqual(byHash.firstDifference.actual, byHash.finalHash);
        assert(byHash.compatibilityMigration.applied, 'metadata migrasi tetap dilaporkan pada mismatch');
        const byState = replayEventsWithEmotionMigration(startSnap, events, { expectedState: raw.state });
        assert(!byState.ok);
        assertEqual(byState.firstDifference.component, 'emotions');
      },
    },
    {
      name: 'M2.2.3 §gating m2.2.0: tidak dimigrasi — snapshot tanpa emotions dipertahankan apa adanya, kedua hash identik',
      run() {
        const { startSnap, events } = historicalPopScenario({ version: 'm2.2.0' });
        const raw = replayEvents(startSnap, events);
        assert(raw.ok);
        const res = replayEventsWithEmotionMigration(startSnap, events);
        assert(res.ok);
        assertEqual(res.compatibilityMigration.applied, false);
        assertEqual(res.compatibilityMigration.sourceEngineVersion, 'm2.2.0');
        assertDeepEqual(res.compatibilityMigration.addedCharacterIds, []);
        assertEqual(res.historicalReplayHash, raw.finalHash);
        assertEqual(res.finalHash, res.historicalReplayHash);
        assert(!('emotions' in res.state), 'snapshot m2.2.0 tanpa emotions tetap tanpa emotions');
        assertDeepEqual(res.state, raw.state);
      },
    },
    {
      name: 'M2.2.3 §gating m2.2.2: tidak dimigrasi (batas m2.2.0 berlaku untuk semua versi sesudahnya)',
      run() {
        const { startSnap, events } = historicalPopScenario({ version: 'm2.2.2' });
        const res = replayEventsWithEmotionMigration(startSnap, events);
        assert(res.ok);
        assertEqual(res.compatibilityMigration.applied, false);
        assertEqual(res.compatibilityMigration.sourceEngineVersion, 'm2.2.2');
        assertEqual(res.finalHash, res.historicalReplayHash);
        assert(!('emotions' in res.state));
      },
    },
    {
      name: 'M2.2.3 §gating m1.1.0: dimigrasi dengan baseline (kebijakan legacy pra-emosi)',
      run() {
        const { startSnap, events } = historicalPopScenario({ version: 'm1.1.0' });
        const res = replayEventsWithEmotionMigration(startSnap, events);
        assert(res.ok, JSON.stringify(res.firstFailure));
        assertEqual(res.compatibilityMigration.applied, true);
        assertEqual(res.compatibilityMigration.sourceEngineVersion, 'm1.1.0');
        assertDeepEqual(res.compatibilityMigration.addedCharacterIds, characterIds(res.state));
        for (const id of characterIds(res.state)) assertDeepEqual(emotionById(res.state, id), baseline(id));
      },
    },
    {
      name: 'M2.2.3 §gating tanpa engineVersion: dimigrasi (legacy), sourceEngineVersion null',
      run() {
        const { startSnap, events } = historicalPopScenario();
        delete startSnap.engineVersion;
        startSnap.stateHash = computeHash(startSnap.state);
        const res = replayEventsWithEmotionMigration(startSnap, events);
        assert(res.ok, JSON.stringify(res.firstFailure));
        assertEqual(res.compatibilityMigration.applied, true);
        assertEqual(res.compatibilityMigration.sourceEngineVersion, null);
        assertEqual(res.state.emotions.length, res.state.characters.length);
      },
    },
    {
      name: 'M2.2.3 §gating malformed/lineage: m2.invalid & m9.9.9 ditolak pada validasi yang sudah ada, tanpa migrasi',
      run() {
        for (const [version, needle] of [['m2.invalid', 'format tidak valid'], ['m9.9.9', 'tidak kompatibel']]) {
          const { startSnap, events } = historicalPopScenario({ version });
          const res = replayEventsWithEmotionMigration(startSnap, events);
          assert(!res.ok, version + ' harus ditolak');
          assertEqual(res.firstFailure.code, 'SNAPSHOT_INVALID', version);
          assert(res.firstFailure.message.includes(needle), version + ': ' + res.firstFailure.message);
          assertEqual(res.state, null);
          assertEqual(res.compatibilityMigration.applied, false);
          assertEqual(res.compatibilityMigration.sourceEngineVersion, version);
          assertDeepEqual(res.compatibilityMigration.addedCharacterIds, []);
          assertEqual(res.historicalReplayHash, null);
        }
      },
    },
    {
      name: 'M2.2.3 §atomicity replay gagal: migrasi tidak dijalankan, state mentah dikembalikan utuh',
      run() {
        const { startSnap, liveEvents } = historicalPopScenario();
        const events = canonicalClone(liveEvents);
        const pop = events.find(e => e.type === 'NPC_POPULATION_CREATED');
        pop.payload.emotions[0].valence = 101; // payload tercatat rusak → reducer menolak utuh
        const raw = replayEvents(startSnap, events);
        assert(!raw.ok && raw.firstFailure.code === 'REPLAY_REDUCER_FAILED', JSON.stringify(raw.firstFailure));
        const res = replayEventsWithEmotionMigration(startSnap, events);
        assert(!res.ok);
        assertEqual(res.firstFailure.code, 'REPLAY_REDUCER_FAILED');
        assertEqual(res.applied, raw.applied);
        assertEqual(res.historicalReplayHash, raw.finalHash);
        assertEqual(res.finalHash, raw.finalHash, 'finalHash pada kegagalan replay adalah hash state mentah parsial');
        assertEqual(res.compatibilityMigration.applied, false, 'migrasi tidak boleh berjalan setelah replay gagal');
        assertDeepEqual(res.compatibilityMigration.addedCharacterIds, []);
        assertDeepEqual(res.state, raw.state, 'state mentah utuh tanpa baseline tambahan');
        assertEqual((res.state.emotions ?? []).length, 0, 'tidak ada emosi parsial/baseline tambahan');
      },
    },
    {
      name: 'M2.2.3 §atomicity migrasi gagal: REPLAY_MIGRATION_FAILED, state mentah tetap utuh tanpa mutasi parsial',
      run() {
        const w = manager(1357);
        const startSnap = versionedSnapshot(w, 'm2.1.1');
        w.advanceHours(1);
        const events = canonicalClone(w.getState().eventLog);
        // Reducer kustom yang menanam kalender tak-konsisten: replay mentah
        // (divalidasi dengan clock lama) lolos, validasi pasca-migrasi dengan
        // WorldClock dari kalender hasil harus menolaknya.
        const hostile = {
          reducers: {
            TIME_ADVANCED: (draft, event) => {
              draft.calendar = { ...draft.calendar, minutesPerHour: 7 };
              draft.currentTime = canonicalClone(event.timestamp);
            },
          },
        };
        const raw = replayEvents(startSnap, events, hostile);
        assert(raw.ok, 'replay mentah dengan reducer kustom harus lolos: ' + JSON.stringify(raw.firstFailure));
        const res = replayEventsWithEmotionMigration(startSnap, events, hostile);
        assert(!res.ok, 'migrasi harus gagal');
        assertEqual(res.firstFailure.code, 'REPLAY_MIGRATION_FAILED');
        assertEqual(res.historicalReplayHash, raw.finalHash);
        assertEqual(res.finalHash, raw.finalHash);
        assertEqual(res.compatibilityMigration.applied, false);
        assertDeepEqual(res.state, raw.state, 'state mentah utuh dikembalikan');
        assertEqual(res.state.calendar.minutesPerHour, 7, 'state mentah adalah hasil replay apa adanya');
      },
    },
    {
      name: 'M2.2.3 §dunia kosong: tanpa karakter tetap tanpa kunci emotions baru',
      run() {
        const w = manager(777);
        const startSnap = versionedSnapshot(w, 'm2.1.1');
        const res = replayEventsWithEmotionMigration(startSnap, []);
        assert(res.ok);
        assertEqual(res.compatibilityMigration.applied, true, 'cabang pra-emosi dijalankan');
        assertDeepEqual(res.compatibilityMigration.addedCharacterIds, []);
        assertEqual(res.finalHash, res.historicalReplayHash);
        assert(!('emotions' in res.state), 'tidak boleh ada kunci emotions baru untuk dunia tanpa karakter');
      },
    },
    {
      name: 'M2.2.3 §dua populasi beda tick: batch pertama dipertahankan persis, batch kedua (tanpa emotions) memperoleh baseline, tanpa duplikat',
      run() {
        const w = manager(8642);
        const startSnap = versionedSnapshot(w, 'm2.1.1');
        assert(generatePopulation(w, 2).ok);
        w.advanceHours(2);
        assert(generatePopulation(w, 2, { startSequence: 3 }).ok);
        const finalState = w.getState();
        const events = stripPopulationEmotions(canonicalClone(finalState.eventLog), true);
        const raw = replayEvents(startSnap, events);
        assert(raw.ok, JSON.stringify(raw.firstFailure));
        assertEqual((raw.state.emotions || []).length, 2, 'replay mentah hanya membawa emosi batch pertama');
        const res = replayEventsWithEmotionMigration(startSnap, events);
        assert(res.ok, JSON.stringify(res.firstFailure));
        assertDeepEqual(res.compatibilityMigration.addedCharacterIds, ['npc_000003', 'npc_000004']);
        assertEqual(res.state.emotions.length, 4, 'tepat satu entri per karakter, tanpa duplikat');
        for (const id of ['npc_000001', 'npc_000002']) {
          assertDeepEqual(emotionById(res.state, id), emotionById(finalState, id),
            'entri tercatat batch pertama tidak ditimpa: ' + id);
        }
        for (const id of ['npc_000003', 'npc_000004']) {
          assertDeepEqual(emotionById(res.state, id), baseline(id), 'baseline batch kedua: ' + id);
        }
        assertDeepEqual(res.state.eventLog, raw.state.eventLog);
      },
    },
    {
      name: 'M2.2.3 §stimulus+decay historis dipertahankan; karakter lain mendapat baseline',
      run() {
        const w = manager(9753);
        const startSnap = versionedSnapshot(w, 'm2.1.1');
        assert(generatePopulation(w, 3).ok);
        assert(applyEmotionStimulus(w, {
          characterId: 'npc_000001', stimulusType: 'UJI-A', valenceDelta: 20, arousalDelta: 5,
        }).ok);
        w.advanceHours(4);
        assert(advanceEmotionDecay(w).event, 'decay harus menerbitkan event sesudah 4 jam');
        const events = stripPopulationEmotions(canonicalClone(w.getState().eventLog));
        const raw = replayEvents(startSnap, events);
        assert(raw.ok, JSON.stringify(raw.firstFailure));
        const res = replayEventsWithEmotionMigration(startSnap, events);
        assert(res.ok, JSON.stringify(res.firstFailure));
        assertDeepEqual(res.compatibilityMigration.addedCharacterIds, ['npc_000002', 'npc_000003']);
        // npc_000001: stimulus tercipta dari baseline saat replay mentah (70/25, tick 0),
        // lalu decay 4 jam penuh → 66/21 tick 240. Migrasi tidak menyentuhnya.
        assertDeepEqual(emotionById(res.state, 'npc_000001'), emotionById(raw.state, 'npc_000001'));
        assertDeepEqual(emotionById(res.state, 'npc_000001'),
          { characterId: 'npc_000001', valence: 66, arousal: 21, lastUpdatedTick: 240, lastStimulusType: 'UJI-A' });
        assertDeepEqual(emotionById(res.state, 'npc_000002'), baseline('npc_000002'));
        assertDeepEqual(emotionById(res.state, 'npc_000003'), baseline('npc_000003'));
        assertDeepEqual(res.state.eventLog, raw.state.eventLog);
        assertEqual(res.state.revision, raw.state.revision);
      },
    },
    {
      name: 'M2.2.3 §input WorldManager: snapshot diambil satu kali; versi kini tidak dimigrasi',
      run() {
        const w = manager(2222);
        assert(generatePopulation(w, 2).ok);
        const res = replayEventsWithEmotionMigration(w, []);
        assert(res.ok, JSON.stringify(res.firstFailure));
        assertEqual(res.compatibilityMigration.applied, false);
        assertEqual(res.compatibilityMigration.sourceEngineVersion, ENGINE_VERSION);
        assertEqual(res.finalHash, res.historicalReplayHash);
        assertEqual(res.finalHash, w.hash());
        assertDeepEqual(res.compatibilityMigration.addedCharacterIds, []);
      },
    },
    {
      name: 'M2.2.3 §kontrak: events bukan array ditolak TypeError seperti replayEvents',
      run() {
        const { startSnap } = historicalPopScenario();
        assertThrows(() => replayEventsWithEmotionMigration(startSnap, 'bukan-array'), 'events harus berupa array');
        assertThrows(() => replayEventsWithEmotionMigration(startSnap, null), 'events harus berupa array');
        assertThrows(() => replayEventsWithEmotionMigration(startSnap, {}), 'events harus berupa array');
      },
    },
    {
      name: 'M2.2.3 §semua entri sudah ada: migrasi tidak menambah/menimpa apa pun (idempotent terhadap replay penuh)',
      run() {
        const { startSnap, liveEvents, finalState } = historicalPopScenario();
        const raw = replayEvents(startSnap, liveEvents);
        assert(raw.ok);
        const res = replayEventsWithEmotionMigration(startSnap, liveEvents);
        assert(res.ok);
        assertEqual(res.compatibilityMigration.applied, true, 'cabang pra-emosi tetap dilaporkan');
        assertDeepEqual(res.compatibilityMigration.addedCharacterIds, [], 'tidak ada karakter yang memerlukan baseline baru');
        assertEqual(res.finalHash, res.historicalReplayHash);
        assertDeepEqual(res.state.emotions, finalState.emotions, 'entri tercatat dipertahankan persis');
        assertDeepEqual(res.state, raw.state);
      },
    },
  ];
}
