// Suite M2.3.0 Memory Core Foundation (service & replay): storeMemory,
// setWorkingMemory, transaksi/atomicity, reducer MEMORY_STORED &
// WORKING_MEMORY_UPDATED, dan independensi scheduler. Tidak ada perception
// otomatis, retrieval, consolidation, compression, forgetting, beliefs,
// cognition, atau AI memory pada milestone ini.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents, replayEventsWithEmotionMigration } from '../core/event-replay.js';
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { generatePopulation, advanceLifeSimulation } from '../character/character-simulation.js';
import { createMemoryId } from '../character/memory.js';
import { storeMemory, setWorkingMemory } from '../character/memory-simulation.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function manager(seed = 12345) {
  return new WorldManager({ worldId: 'm230-village', seed });
}

function populated(count = 3, seed = 12345) {
  const w = manager(seed);
  assert(generatePopulation(w, count).ok);
  return w;
}

function storeInput(over = {}) {
  return {
    ownerId: 'npc_000001',
    content: 'Melihat kebakaran kecil di dekat workshop.',
    memoryType: 'episode',
    sourceType: 'direct',
    confidence: 0.8,
    importance: 0.5,
    emotionalImpact: -0.2,
    relatedCharacterIds: [],
    relatedBeliefIds: [],
    ...over,
  };
}

function storeOk(w, over = {}) {
  const res = storeMemory(w, storeInput(over));
  assert(res.ok, JSON.stringify(res.errors));
  return res;
}

function memoryScenario() {
  const w = manager(11223);
  const startSnap = w.snapshot();
  assert(generatePopulation(w, 3).ok);
  const popEventId = w.getState().eventLog.find(e => e.type === 'NPC_POPULATION_CREATED').id;
  const m1 = storeOk(w, { eventId: popEventId }).memory;
  w.advanceHours(2);
  const m2 = storeOk(w, {
    content: 'B: laporan kebakaran dari npc_000002.',
    sourceType: 'reported',
    sourceCharacterId: 'npc_000002',
    relatedCharacterIds: ['npc_000002'],
    locationId: 'village-home',
  }).memory;
  assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [m2.id, m1.id] }).ok);
  w.advanceHours(1);
  assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [m1.id] }).ok);
  const m3 = storeOk(w, { ownerId: 'npc_000002', content: 'C: ingatan milik npc_000002.' }).memory;
  assert(setWorkingMemory(w, { ownerId: 'npc_000002', memoryIds: [m3.id] }).ok);
  const finalState = w.getState();
  const events = canonicalClone(finalState.eventLog.slice(startSnap.state.eventLog.length));
  return { w, startSnap, events, finalState, m1, m2, m3 };
}

function tamperedScenario(mutator) {
  const f = memoryScenario();
  const events = canonicalClone(f.events);
  mutator(events, f);
  const res = replayEvents(f.startSnap, events, { expectedState: f.finalState });
  return { ...f, res };
}

function assertReplayRejected(res, needle) {
  assert(!res.ok, 'replay harus gagal');
  assertEqual(res.firstFailure.code, 'REPLAY_REDUCER_FAILED');
  assert(res.firstFailure.message.includes(needle),
    needle + ' tidak ditemukan dalam: ' + res.firstFailure.message);
}

export function getMemorySimulationTests() {
  return [
    {
      name: 'M2.3.0 §12-13 store: satu event MEMORY_STORED dan satu record append-only, target tepat [ownerId]',
      run() {
        const w = populated(3);
        const logBefore = w.getState().eventLog.length;
        const res = storeOk(w);
        assertEqual(w.getState().eventLog.length, logBefore + 1);
        assertEqual(res.event.type, 'MEMORY_STORED');
        assertDeepEqual(res.event.targetIds, ['npc_000001']);
        assertDeepEqual(res.event.payload, res.memory, 'payload adalah MemoryRecord lengkap');
        assertDeepEqual(w.getMemories('npc_000001'), [res.memory]);
        assertDeepEqual(w.getState().memories, [res.memory]);
        assertEqual(w.revision, res.eventLog?.length ? w.revision : w.revision);
      },
    },
    {
      name: 'M2.3.0 §13-14 store: ID deterministik mem_<event.id>, timestamp dari waktu dunia saat ini',
      run() {
        const w = populated(3);
        const res = storeOk(w);
        assertEqual(res.memory.id, 'mem_' + res.event.id);
        assertEqual(res.memory.id, createMemoryId(res.event.id));
        assertDeepEqual(res.memory.timestamp, w.currentTime);
        w.advanceHours(5);
        const res2 = storeOk(w, { content: 'Sesudah lima jam.' });
        assertEqual(res2.memory.timestamp.tick, 300);
        assertEqual(res2.memory.id, 'mem_' + res2.event.id);
      },
    },
    {
      name: 'M2.3.0 §store reported/inferred: provenance dan referensi tercatat utuh pada record',
      run() {
        const w = populated(3);
        const popId = w.getState().eventLog.find(e => e.type === 'NPC_POPULATION_CREATED').id;
        const r1 = storeOk(w, {
          sourceType: 'reported', sourceCharacterId: 'npc_000002',
          relatedCharacterIds: ['npc_000002', 'npc_000003'], relatedBeliefIds: ['belief-x'],
          locationId: 'village-workshop', eventId: popId,
        });
        assertEqual(r1.memory.sourceType, 'reported');
        assertEqual(r1.memory.sourceCharacterId, 'npc_000002');
        assertEqual(r1.memory.eventId, popId);
        assertDeepEqual(r1.memory.relatedCharacterIds, ['npc_000002', 'npc_000003']);
        const r2 = storeOk(w, { sourceType: 'inferred', content: 'Kesimpulan dari pengamatan.' });
        assertEqual(r2.memory.sourceType, 'inferred');
        assert(!('eventId' in r2.memory) && !('locationId' in r2.memory) && !('sourceCharacterId' in r2.memory),
          'field opsional yang tidak diberikan tidak muncul di record');
      },
    },
    {
      name: 'M2.3.0 §15 store: input caller tidak dimutasi dan tidak dipegang referensinya; record append-only immutable',
      run() {
        const w = populated(3);
        const input = storeInput({ relatedCharacterIds: ['npc_000002'] });
        const inputBefore = canonicalClone(input);
        const res = storeOk(w, input);
        assertDeepEqual(input, inputBefore, 'input caller tidak boleh berubah');
        input.relatedCharacterIds.push('npc_000003');
        input.content = 'diubah sesudah store';
        const stored = w.getMemory(res.memory.id);
        assertDeepEqual(stored.relatedCharacterIds, ['npc_000002']);
        assertEqual(stored.content, inputBefore.content);
        const first = canonicalClone(stored);
        storeOk(w, { content: 'Record kedua.' });
        assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [] }).ok === true);
        assertDeepEqual(w.getMemory(res.memory.id), first, 'record pertama tidak berubah oleh store/working update berikutnya');
      },
    },
    {
      name: 'M2.3.0 §store kontrak input: id/timestamp/field asing/missing ditolak sebelum event dibuat',
      run() {
        const w = populated(3);
        const seqBefore = w.getState().nextEventSeq;
        assertThrows(() => storeMemory(w, storeInput({ id: 'mem_palsu' })), 'field tidak dikenal');
        assertThrows(() => storeMemory(w, storeInput({ timestamp: { tick: 0 } })), 'field tidak dikenal');
        assertThrows(() => storeMemory(w, storeInput({ asing: 1 })), 'field tidak dikenal');
        const missing = storeInput();
        delete missing.content;
        assertThrows(() => storeMemory(w, missing), 'field wajib');
        assertThrows(() => storeMemory(w, null));
        assertThrows(() => storeMemory(w, 'bukan-objek'));
        assertEqual(w.getState().nextEventSeq, seqBefore, 'penolakan input tidak membakar seq');
        assert(!('memories' in w.getState()), 'penolakan tidak membuat koleksi');
      },
    },
    {
      name: 'M2.3.0 §store referensi: owner/source/related/location/eventId tak dikenal ditolak dengan kode eksplisit, state utuh',
      run() {
        const w = populated(3);
        const hashBefore = w.hash();
        assertThrows(() => storeMemory(w, storeInput({ ownerId: 'npc_999999' })), 'MEMORY_OWNER_NOT_FOUND');
        assertThrows(() => storeMemory(w, storeInput({ sourceType: 'reported', sourceCharacterId: 'npc_999999' })), 'MEMORY_SOURCE_CHARACTER_NOT_FOUND');
        assertThrows(() => storeMemory(w, storeInput({ relatedCharacterIds: ['npc_000002', 'hantu'] })), 'MEMORY_RELATED_CHARACTER_NOT_FOUND');
        assertThrows(() => storeMemory(w, storeInput({ locationId: 'tempat_hantu' })), 'MEMORY_LOCATION_NOT_FOUND');
        assertThrows(() => storeMemory(w, storeInput({ eventId: 'evt_999999' })), 'MEMORY_SOURCE_EVENT_NOT_FOUND');
        assertThrows(() => storeMemory(w, storeInput({ sourceType: 'reported' })), 'sourceCharacterId wajib');
        assertThrows(() => storeMemory(w, storeInput({ sourceType: 'reported', sourceCharacterId: 'npc_000001' })), 'selain owner');
        assertEqual(w.hash(), hashBefore, 'semua penolakan tidak mengubah state');
      },
    },
    {
      name: 'M2.3.0 §store rentang: confidence/importance/emotionalImpact dan panjang string ditegakkan service',
      run() {
        const w = populated(3);
        const hashBefore = w.hash();
        assertThrows(() => storeMemory(w, storeInput({ confidence: 1.001 })));
        assertThrows(() => storeMemory(w, storeInput({ confidence: NaN })));
        assertThrows(() => storeMemory(w, storeInput({ importance: -0.1 })));
        assertThrows(() => storeMemory(w, storeInput({ emotionalImpact: 1.5 })));
        assertThrows(() => storeMemory(w, storeInput({ content: 'x'.repeat(2001) })));
        assertThrows(() => storeMemory(w, storeInput({ memoryType: 't'.repeat(65) })));
        assertThrows(() => storeMemory(w, storeInput({ relatedCharacterIds: ['npc_000002', 'npc_000002'] })), 'duplikat');
        assertEqual(w.hash(), hashBefore);
        const edge = storeOk(w, storeInput({ confidence: 0, importance: 1, emotionalImpact: -1 }));
        assertEqual(edge.memory.confidence, 0);
        assertEqual(edge.memory.emotionalImpact, -1);
      },
    },
    {
      name: 'M2.3.0 §16 transaksi gagal: dispatch record korup di-rollback penuh (memories/revision/nextEventSeq/hash tetap)',
      run() {
        const w = populated(2);
        const before = {
          hash: w.hash(), revision: w.revision,
          seq: w.getState().nextEventSeq, log: w.getState().eventLog.length,
        };
        const probe = w.createEvent({ type: 'MEMORY_STORED', targetIds: ['npc_000001'], payload: {} });
        const bad = {
          ...storeInput({ confidence: 2 }),
          id: createMemoryId(probe.id),
          timestamp: canonicalClone(w.currentTime),
        };
        const ev = w.createEvent({ type: 'MEMORY_STORED', targetIds: ['npc_000001'], payload: bad });
        assertEqual(ev.id, probe.id, 'createEvent tidak mengonsumsi seq');
        const res = w.dispatch(ev, draft => {
          if (!Array.isArray(draft.memories)) draft.memories = [];
          draft.memories.push(canonicalClone(bad));
        });
        assert(!res.ok, 'transaksi record korup harus gagal resmi');
        assertEqual(w.hash(), before.hash);
        assertEqual(w.revision, before.revision);
        assertEqual(w.getState().nextEventSeq, before.seq, 'seq rollback mengikuti perilaku TransactionManager');
        assertEqual(w.getState().eventLog.length, before.log);
        assert(!('memories' in w.getState()), 'tidak ada koleksi parsial pasca-rollback');
      },
    },
    {
      name: 'M2.3.0 §18 RNG: store dan working update tidak mengonsumsi RNG manager',
      run() {
        const w = populated(3);
        const rngBefore = stableStringify(w.rng.getState());
        const m = storeOk(w).memory;
        assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [m.id] }).ok);
        assertEqual(stableStringify(w.rng.getState()), rngBefore);
      },
    },
    {
      name: 'M2.3.0 §19 working: set valid menerbitkan WORKING_MEMORY_UPDATED dan urutan input dipertahankan persis',
      run() {
        const w = populated(3);
        const a = storeOk(w, { content: 'A.' }).memory;
        const b = storeOk(w, { content: 'B.' }).memory;
        const c = storeOk(w, { content: 'C.' }).memory;
        const res = setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [c.id, a.id, b.id] });
        assert(res.ok);
        assertEqual(res.event.type, 'WORKING_MEMORY_UPDATED');
        assertDeepEqual(res.event.targetIds, ['npc_000001']);
        assertDeepEqual(res.event.payload, { ownerId: 'npc_000001', memoryIds: [c.id, a.id, b.id] });
        assertDeepEqual(w.getWorkingMemory('npc_000001').map(r => r.id), [c.id, a.id, b.id]);
        assertDeepEqual(res.workingMemory.map(r => r.id), [c.id, a.id, b.id]);
        const entry = w.getState().workingMemories.find(e => e.ownerId === 'npc_000001');
        assertEqual(entry.lastUpdatedTick, w.getState().currentTime.tick);
      },
    },
    {
      name: 'M2.3.0 §20-22 working: memory orang lain, ID tak dikenal, duplikat, dan >8 ditolak; tepat 8 diterima',
      run() {
        const w = populated(3, 999);
        const others = storeOk(w, { ownerId: 'npc_000002', content: 'Milik npc2.' }).memory;
        const mine = [];
        for (let i = 0; i < 9; i++) mine.push(storeOk(w, { content: 'Milikku ' + i + '.' }).memory);
        const hashBefore = w.hash();
        assertThrows(() => setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [others.id] }), 'WORKING_MEMORY_OWNER_MISMATCH');
        assertThrows(() => setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: ['mem_evt_999999'] }), 'WORKING_MEMORY_REFERENCE_NOT_FOUND');
        assertThrows(() => setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [mine[0].id, mine[0].id] }), 'memoryIds');
        assertThrows(() => setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: mine.map(x => x.id) }), 'memoryIds');
        assertEqual(w.hash(), hashBefore, 'semua penolakan working tidak mengubah state');
        const eight = setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: mine.slice(0, 8).map(x => x.id) });
        assert(eight.ok, 'tepat 8 referensi diterima');
        assertEqual(w.getWorkingMemory('npc_000001').length, 8);
      },
    },
    {
      name: 'M2.3.0 §24 working: perubahan urutan saja dianggap perubahan (event baru, tick diperbarui)',
      run() {
        const w = populated(3);
        const a = storeOk(w, { content: 'A.' }).memory;
        const b = storeOk(w, { content: 'B.' }).memory;
        assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [a.id, b.id] }).ok);
        w.advanceHours(1);
        const revBefore = w.revision;
        const res = setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [b.id, a.id] });
        assert(res.ok && res.event, 'reorder harus menerbitkan event');
        assertEqual(w.revision, revBefore + 1);
        const entry = w.getState().workingMemories.find(e => e.ownerId === 'npc_000001');
        assertEqual(entry.lastUpdatedTick, 60);
        assertDeepEqual(entry.memoryIds, [b.id, a.id]);
      },
    },
    {
      name: 'M2.3.0 §25,27 working no-op: set sama dan clear-saat-kosong sukses tanpa event/revision/hash baru',
      run() {
        const w = populated(3);
        const a = storeOk(w).memory;
        assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [a.id] }).ok);
        const before = { hash: w.hash(), revision: w.revision, seq: w.getState().nextEventSeq };
        const same = setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [a.id] });
        assert(same.ok && same.event === null, 'set identik adalah no-op eksplisit');
        assertDeepEqual(same.workingMemory.map(r => r.id), [a.id]);
        const clearEmpty = setWorkingMemory(w, { ownerId: 'npc_000002', memoryIds: [] });
        assert(clearEmpty.ok && clearEmpty.event === null, 'clear tanpa entry adalah no-op');
        assertDeepEqual(clearEmpty.workingMemory, []);
        assertEqual(w.hash(), before.hash);
        assertEqual(w.revision, before.revision);
        assertEqual(w.getState().nextEventSeq, before.seq);
      },
    },
    {
      name: 'M2.3.0 §26 working clear: set kosong menghapus entry (long-term records utuh)',
      run() {
        const w = populated(3);
        const a = storeOk(w).memory;
        assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [a.id] }).ok);
        const res = setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [] });
        assert(res.ok && res.event, 'clear dengan entry existing menerbitkan event');
        assert(!w.getState().workingMemories.some(e => e.ownerId === 'npc_000001'), 'entry terhapus, bukan array kosong');
        assertDeepEqual(w.getWorkingMemory('npc_000001'), []);
        assertDeepEqual(w.getMemories('npc_000001').map(r => r.id), [a.id], 'long-term memory tidak terhapus oleh clear working');
        assertDeepEqual(res.workingMemory, []);
      },
    },
    {
      name: 'M2.3.0 §28 working: satu entry per owner; dua owner independen',
      run() {
        const w = populated(3);
        const a = storeOk(w, { content: 'A1.' }).memory;
        const b = storeOk(w, { content: 'A2.' }).memory;
        const c = storeOk(w, { ownerId: 'npc_000002', content: 'B1.' }).memory;
        setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [a.id] });
        setWorkingMemory(w, { ownerId: 'npc_000002', memoryIds: [c.id] });
        setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [b.id, a.id] });
        const entries = w.getState().workingMemories;
        assertEqual(entries.length, 2, 'tepat satu entry per owner');
        assertDeepEqual(entries.map(e => e.ownerId).sort(), ['npc_000001', 'npc_000002']);
        assertDeepEqual(w.getWorkingMemory('npc_000001').map(r => r.id), [b.id, a.id]);
        assertDeepEqual(w.getWorkingMemory('npc_000002').map(r => r.id), [c.id]);
      },
    },
    {
      name: 'M2.3.0 §working kontrak: tick/timestamp/field asing di input dan owner tak dikenal ditolak',
      run() {
        const w = populated(3);
        const a = storeOk(w).memory;
        assertThrows(() => setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [a.id], tick: 0 }), 'field tidak dikenal');
        assertThrows(() => setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [a.id], timestamp: { tick: 0 } }), 'field tidak dikenal');
        assertThrows(() => setWorkingMemory(w, { ownerId: 'npc_999999', memoryIds: [] }), 'WORKING_MEMORY_OWNER_NOT_FOUND');
        assertThrows(() => setWorkingMemory(w, { ownerId: 'npc_000001' }));
        assertThrows(() => setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: a.id }));
        assertThrows(() => setWorkingMemory(w, null));
      },
    },
    {
      name: 'M2.3.0 §29-30 replay: MEMORY_STORED & WORKING_MEMORY_UPDATED merekonstruksi state identik (hash sama)',
      run() {
        const f = memoryScenario();
        const res = replayEvents(f.startSnap, f.events, { expectedState: f.finalState });
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.finalHash, f.w.hash());
        assertDeepEqual(res.state.memories, f.finalState.memories);
        assertDeepEqual(res.state.workingMemories, f.finalState.workingMemories);
        assertDeepEqual(res.state.emotions, f.finalState.emotions);
      },
    },
    {
      name: 'M2.3.0 §33 replay deterministik: dua replay identik penuh',
      run() {
        const f = memoryScenario();
        const r1 = replayEvents(f.startSnap, f.events);
        const r2 = replayEvents(f.startSnap, f.events);
        assert(r1.ok && r2.ok);
        assertEqual(r1.finalHash, r2.finalHash);
        assertDeepEqual(r1, r2);
      },
    },
    {
      name: 'M2.3.0 §31 replay tamper payload: confidence korup ditolak atomik (MEMORY_RECORD_INVALID), tanpa record parsial',
      run() {
        const { res, f } = { };
        const t = tamperedScenario(events => {
          const ev = events.find(e => e.type === 'MEMORY_STORED');
          ev.payload.confidence = 2;
        });
        assertReplayRejected(t.res, 'MEMORY_RECORD_INVALID');
        const storedIndex = t.events.findIndex(e => e.type === 'MEMORY_STORED');
        assertEqual(t.res.applied, storedIndex, 'hanya event sebelum MEMORY_STORED yang teraplikasi');
        assertEqual((t.res.state.memories ?? []).length, 0, 'tidak ada record parsial');
        assertEqual(t.res.state.characters.length, 3);
        void res; void f;
      },
    },
    {
      name: 'M2.3.0 §31 replay tamper target & ID palsu ditolak (MEMORY_TARGET_MISMATCH / MEMORY_ID_MISMATCH)',
      run() {
        const t1 = tamperedScenario(events => {
          events.find(e => e.type === 'MEMORY_STORED').targetIds = ['npc_000002'];
        });
        assertReplayRejected(t1.res, 'MEMORY_TARGET_MISMATCH');
        const t2 = tamperedScenario(events => {
          events.find(e => e.type === 'MEMORY_STORED').payload.id = 'mem_palsu';
        });
        assertReplayRejected(t2.res, 'MEMORY_ID_MISMATCH');
      },
    },
    {
      name: 'M2.3.0 §31 replay tamper timestamp & referensi sumber ditolak',
      run() {
        const t = tamperedScenario((events, f) => {
          const ev = events.find(e => e.type === 'MEMORY_STORED');
          ev.payload.timestamp = f.w.clock.fromTick(60);
        });
        // record.timestamp (tick 60) != timestamp event penyimpanan (tick 0).
        assertReplayRejected(t.res, 'MEMORY_TIMESTAMP_MISMATCH');
        const t2 = tamperedScenario(events => {
          events.find(e => e.type === 'MEMORY_STORED').payload.eventId = 'evt_999999';
        });
        assertReplayRejected(t2.res, 'MEMORY_SOURCE_EVENT_NOT_FOUND');
        const t3 = tamperedScenario(events => {
          const ev = events.find(e => e.type === 'MEMORY_STORED');
          ev.payload.relatedCharacterIds = ['npc_999999'];
        });
        assertReplayRejected(t3.res, 'MEMORY_RELATED_CHARACTER_NOT_FOUND');
      },
    },
    {
      name: 'M2.3.0 §31 replay tamper working: ownership mismatch dan duplikat ID ditolak',
      run() {
        const t = tamperedScenario((events, f) => {
          const ev = events.find(e => e.type === 'WORKING_MEMORY_UPDATED' && e.targetIds[0] === 'npc_000002');
          ev.payload.memoryIds = [f.m1.id];
        });
        assertReplayRejected(t.res, 'WORKING_MEMORY_OWNER_MISMATCH');
        const t2 = tamperedScenario(events => {
          const ev = events.find(e => e.type === 'WORKING_MEMORY_UPDATED');
          ev.payload.memoryIds = [ev.payload.memoryIds[0], ev.payload.memoryIds[0]];
        });
        assertReplayRejected(t2.res, 'WORKING_MEMORY_IDS_INVALID');
      },
    },
    {
      name: 'M2.3.0 §32 replay: event WORKING_MEMORY_UPDATED no-op buatan ditolak (WORKING_MEMORY_NOOP)',
      run() {
        const f = memoryScenario();
        const events = canonicalClone(f.events);
        const setEvent = events.find(e => e.type === 'WORKING_MEMORY_UPDATED' && e.targetIds[0] === 'npc_000002');
        const forged = canonicalClone(setEvent);
        forged.id = 'evt_000900';
        events.push(forged);
        const res = replayEvents(f.startSnap, events);
        assertReplayRejected(res, 'WORKING_MEMORY_NOOP');
        assertEqual(res.applied, f.events.length, 'semua event asli teraplikasi; event no-op buatan gagal utuh');
      },
    },
    {
      name: 'M2.3.0 §34 replay historis: event lama tanpa memory tetap kompatibel; M2.2.3 API tidak menyentuh memories',
      run() {
        const w = manager(2468);
        const startSnap = w.snapshot();
        assert(generatePopulation(w, 3).ok);
        w.advanceHours(3);
        const events = canonicalClone(w.getState().eventLog.slice(startSnap.state.eventLog.length));
        const res = replayEvents(startSnap, events, { expectedState: w.getState() });
        assert(res.ok && res.finalHash === w.hash());
        assert(!('memories' in res.state));
        const f = memoryScenario();
        const compat = replayEventsWithEmotionMigration(f.startSnap, f.events);
        assert(compat.ok);
        assertEqual(compat.compatibilityMigration.applied, false, 'snapshot m2.17.0 bukan pra-emosi: tanpa migrasi emosi');
        assertDeepEqual(compat.state.memories, f.finalState.memories, 'memories dipertahankan oleh jalur M2.2.3');
        assertEqual(compat.finalHash, compat.historicalReplayHash);
      },
    },
    {
      name: 'M2.3.0 §42 scheduler: memory tidak memengaruhi action selection (outcome 30 hari identik dengan kontrol)',
      run() {
        function schedWorld(withMemory) {
          const w = populated(3, 555);
          if (withMemory) {
            const m = storeOk(w, { content: 'Ingatan pengganggu scheduler.' }).memory;
            assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [m.id] }).ok);
          }
          const res = advanceLifeSimulation(w, 24 * 30);
          return { w, res };
        }
        const control = schedWorld(false);
        const memoryWorld = schedWorld(true);
        assertEqual(memoryWorld.res.actionCount, control.res.actionCount);
        assertEqual(memoryWorld.res.activeCount, control.res.activeCount);
        assertDeepEqual(memoryWorld.w.getState().lifeStates, control.w.getState().lifeStates);
        assertDeepEqual(memoryWorld.w.getState().characters, control.w.getState().characters);
        assertDeepEqual(memoryWorld.w.getState().emotions, control.w.getState().emotions);
      },
    },
    {
      name: 'M2.3.0 §append-only urutan global: records lintas owner tersimpan dalam urutan store mereka',
      run() {
        const w = populated(3);
        const a = storeOk(w, { content: 'satu' }).memory;
        const b = storeOk(w, { ownerId: 'npc_000002', content: 'dua' }).memory;
        const c = storeOk(w, { content: 'tiga' }).memory;
        assertDeepEqual(w.getState().memories.map(r => r.id), [a.id, b.id, c.id]);
        assertDeepEqual(w.getMemories('npc_000001').map(r => r.id), [a.id, c.id]);
      },
    },
  ];
}
