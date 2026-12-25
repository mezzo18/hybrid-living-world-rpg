// Suite M2.3.0 Memory Core Foundation (schema & validasi): kontrak tertutup
// MemoryRecord/WorkingMemoryEntry, validasi state & snapshot, kompatibilitas
// snapshot lama tanpa memory fields, dan API baca WorldManager. Service dan
// replay ada di memory-simulation.test.js.
import { WorldManager } from '../core/world-manager.js';
import { validateWorldState, validateSnapshot } from '../core/state-validator.js';
import { computeHash } from '../shared/utilities/hash.js';
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { generatePopulation } from '../character/character-simulation.js';
import {
  MEMORY_CONTENT_MAX_LENGTH,
  MEMORY_TYPE_MAX_LENGTH,
  MAX_WORKING_MEMORY_ITEMS,
  MEMORY_SOURCE_TYPES,
  createMemoryId,
  validateMemoryRecord,
  validateWorkingMemoryEntry,
  validateWorkingMemoryIds,
} from '../character/memory.js';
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

function validRecord(w, over = {}) {
  return {
    id: 'mem_evt_000002',
    ownerId: 'npc_000001',
    content: 'Melihat kebakaran kecil di dekat workshop.',
    memoryType: 'episode',
    timestamp: canonicalClone(w.currentTime),
    sourceType: 'direct',
    confidence: 0.8,
    importance: 0.5,
    emotionalImpact: -0.2,
    relatedCharacterIds: [],
    relatedBeliefIds: [],
    ...over,
  };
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

function tamperedState(w, mutator) {
  const state = JSON.parse(JSON.stringify(w.getState()));
  mutator(state);
  return state;
}

function assertStateErrorsContain(state, needle, label) {
  const errors = validateWorldState(state);
  assert(errors.some(e => e.includes(needle)),
    (label || needle) + ' — errors: ' + errors.join('; '));
}

// Review fix M2.3.0: helper untuk tes integritas snapshot record<->event.
function firstStoredEvent(state) {
  return state.eventLog.find(e => e && e.type === 'MEMORY_STORED');
}

function resignSnapshot(w, mutator) {
  const snap = JSON.parse(JSON.stringify(w.snapshot()));
  mutator(snap.state);
  snap.stateHash = computeHash(snap.state); // checksum ditandatangani ulang: hanya validator ikatan yang bisa menangkap
  return snap;
}

export function getMemoryTests() {
  return [
    {
      name: 'M2.3.0 §1 schema: record valid untuk direct, reported, dan inferred',
      run() {
        const w = populated(3);
        assert(validateMemoryRecord(validRecord(w)).valid, 'direct valid');
        assert(validateMemoryRecord(validRecord(w, {
          sourceType: 'reported', sourceCharacterId: 'npc_000002',
        })).valid, 'reported valid');
        assert(validateMemoryRecord(validRecord(w, {
          sourceType: 'inferred', sourceCharacterId: 'npc_000003',
        })).valid, 'inferred dengan sumber valid');
        assertDeepEqual(MEMORY_SOURCE_TYPES, ['direct', 'reported', 'inferred']);
      },
    },
    {
      name: 'M2.3.0 §2 schema: field wajib hilang dan field asing ditolak',
      run() {
        const w = populated(1);
        for (const field of ['id', 'ownerId', 'content', 'memoryType', 'timestamp', 'sourceType',
          'confidence', 'importance', 'emotionalImpact', 'relatedCharacterIds', 'relatedBeliefIds']) {
          const rec = validRecord(w);
          delete rec[field];
          const res = validateMemoryRecord(rec);
          assert(!res.valid && res.errors.some(e => e.path === 'memory.' + field),
            field + ' hilang harus ditolak: ' + JSON.stringify(res.errors));
        }
        const extra = validRecord(w, { keyakinan: 1 });
        const resExtra = validateMemoryRecord(extra);
        assert(!resExtra.valid && resExtra.errors.some(e => e.path === 'memory.keyakinan'), JSON.stringify(resExtra.errors));
        assert(!validateMemoryRecord(null).valid);
        assert(!validateMemoryRecord([validRecord(w)]).valid);
        assert(!validateMemoryRecord('bukan-objek').valid);
      },
    },
    {
      name: 'M2.3.0 §3 schema: confidence/importance/emotionalImpact pada batas diterima, di luar batas & non-finite ditolak',
      run() {
        const w = populated(1);
        for (const [field, good, bads] of [
          ['confidence', [0, 1, 0.5], [-0.001, 1.001, NaN, Infinity, '0.5', null]],
          ['importance', [0, 1, 0.25], [-1, 2, -Infinity, NaN, '1']],
          ['emotionalImpact', [-1, 0, 1, -0.5], [-1.001, 1.001, NaN, Infinity, '0']],
        ]) {
          for (const v of good) assert(validateMemoryRecord(validRecord(w, { [field]: v })).valid, field + '=' + v + ' harus valid');
          for (const v of bads) {
            const res = validateMemoryRecord(validRecord(w, { [field]: v }));
            assert(!res.valid && res.errors.some(e => e.path === 'memory.' + field), field + '=' + String(v) + ' harus ditolak');
          }
        }
      },
    },
    {
      name: 'M2.3.0 §4 schema: string kosong/whitespace, content >2000, dan memoryType >64 ditolak; tepat di batas diterima',
      run() {
        const w = populated(1);
        assert(validateMemoryRecord(validRecord(w, { content: 'x'.repeat(MEMORY_CONTENT_MAX_LENGTH) })).valid);
        assert(!validateMemoryRecord(validRecord(w, { content: 'x'.repeat(MEMORY_CONTENT_MAX_LENGTH + 1) })).valid);
        assert(!validateMemoryRecord(validRecord(w, { content: '' })).valid);
        assert(!validateMemoryRecord(validRecord(w, { content: '   ' })).valid);
        assert(validateMemoryRecord(validRecord(w, { memoryType: 't'.repeat(MEMORY_TYPE_MAX_LENGTH) })).valid);
        assert(!validateMemoryRecord(validRecord(w, { memoryType: 't'.repeat(MEMORY_TYPE_MAX_LENGTH + 1) })).valid);
        assert(!validateMemoryRecord(validRecord(w, { memoryType: '' })).valid);
        assert(!validateMemoryRecord(validRecord(w, { id: '' })).valid);
        assert(!validateMemoryRecord(validRecord(w, { ownerId: '  ' })).valid);
      },
    },
    {
      name: 'M2.3.0 §ID: createMemoryId deterministik mem_<eventId> dan menolak input invalid',
      run() {
        assertEqual(createMemoryId('evt_000042'), 'mem_evt_000042');
        assertEqual(createMemoryId('evt_000042'), createMemoryId('evt_000042'));
        for (const bad of ['', '   ', 42, null, undefined, {}]) {
          assertThrows(() => createMemoryId(bad), undefined, 'createMemoryId(' + String(bad) + ') harus menolak');
        }
      },
    },
    {
      name: 'M2.3.0 §7 schema provenance: reported tanpa sourceCharacterId atau source == owner ditolak',
      run() {
        const w = populated(1);
        const noSource = validateMemoryRecord(validRecord(w, { sourceType: 'reported' }));
        assert(!noSource.valid && noSource.errors.some(e => e.path === 'memory.sourceCharacterId'), JSON.stringify(noSource.errors));
        const selfSource = validateMemoryRecord(validRecord(w, {
          sourceType: 'reported', sourceCharacterId: 'npc_000001',
        }));
        assert(!selfSource.valid && selfSource.errors.some(e => e.path === 'memory.sourceCharacterId'), JSON.stringify(selfSource.errors));
        const badType = validateMemoryRecord(validRecord(w, { sourceType: 'dengar-dengar' }));
        assert(!badType.valid && badType.errors.some(e => e.path === 'memory.sourceType'));
      },
    },
    {
      name: 'M2.3.0 §11 schema related IDs: duplikat/entry kosong ditolak; belief IDs hanya bentuk (opaque, tanpa verifikasi target)',
      run() {
        const w = populated(3);
        assert(validateMemoryRecord(validRecord(w, { relatedCharacterIds: [], relatedBeliefIds: [] })).valid, 'array kosong sah');
        assert(validateMemoryRecord(validRecord(w, {
          relatedCharacterIds: ['npc_000002'], relatedBeliefIds: ['belief-opaque-1', 'belief-opaque-2'],
        })).valid, 'belief IDs opaque sah pada tahap ini');
        const dupChars = validateMemoryRecord(validRecord(w, { relatedCharacterIds: ['npc_000002', 'npc_000002'] }));
        assert(!dupChars.valid && dupChars.errors.some(e => e.path.includes('relatedCharacterIds')));
        const dupBeliefs = validateMemoryRecord(validRecord(w, { relatedBeliefIds: ['b1', 'b1'] }));
        assert(!dupBeliefs.valid && dupBeliefs.errors.some(e => e.path.includes('relatedBeliefIds')));
        assert(!validateMemoryRecord(validRecord(w, { relatedCharacterIds: [''] })).valid);
        assert(!validateMemoryRecord(validRecord(w, { relatedBeliefIds: [7] })).valid);
        assert(!validateMemoryRecord(validRecord(w, { relatedCharacterIds: 'npc_000002' })).valid);
      },
    },
    {
      name: 'M2.3.0 §schema WorkingMemoryEntry: bentuk valid; kosong/>8/duplikat/tick rusak/field asing ditolak',
      run() {
        assert(validateWorkingMemoryEntry({ ownerId: 'npc_000001', memoryIds: ['mem_a'], lastUpdatedTick: 0 }).valid);
        assertEqual(validateWorkingMemoryIds(['a', 'b'], 'memoryIds', { allowEmpty: true }).valid, true);
        const invalids = [
          { ownerId: 'npc_000001', memoryIds: [], lastUpdatedTick: 0 },
          { ownerId: 'npc_000001', memoryIds: Array.from({ length: MAX_WORKING_MEMORY_ITEMS + 1 }, (_, i) => 'mem_' + i), lastUpdatedTick: 0 },
          { ownerId: 'npc_000001', memoryIds: ['mem_a', 'mem_a'], lastUpdatedTick: 0 },
          { ownerId: 'npc_000001', memoryIds: ['mem_a'], lastUpdatedTick: -1 },
          { ownerId: 'npc_000001', memoryIds: ['mem_a'], lastUpdatedTick: 1.5 },
          { ownerId: 'npc_000001', memoryIds: ['mem_a'], lastUpdatedTick: 0, tick: 0 },
          { memoryIds: ['mem_a'], lastUpdatedTick: 0 },
        ];
        for (const entry of invalids) {
          assert(!validateWorkingMemoryEntry(entry).valid, JSON.stringify(entry) + ' harus ditolak');
        }
        assert(validateWorkingMemoryEntry({
          ownerId: 'npc_000001',
          memoryIds: Array.from({ length: MAX_WORKING_MEMORY_ITEMS }, (_, i) => 'mem_' + i),
          lastUpdatedTick: 120,
        }).valid, 'tepat 8 referensi sah');
      },
    },
    {
      name: 'M2.3.0 §state: state dengan memory & working set valid lolos validateWorldState tanpa error',
      run() {
        const w = populated(3);
        const stored = storeMemory(w, storeInput({ relatedCharacterIds: ['npc_000002'] }));
        assert(stored.ok, JSON.stringify(stored.errors));
        assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [stored.memory.id] }).ok);
        assertDeepEqual(validateWorldState(w.getState()), []);
      },
    },
    {
      name: 'M2.3.0 §state refs: owner/location/source/related tak dikenal dan duplikasi ID memory ditolak',
      run() {
        const w = populated(3);
        assert(storeMemory(w, storeInput()).ok);
        assertStateErrorsContain(tamperedState(w, s => { s.memories[0].ownerId = 'npc_999999'; }), 'state.memories[0].ownerId', 'owner tak dikenal');
        assertStateErrorsContain(tamperedState(w, s => { s.memories[0].locationId = 'tempat_hantu'; }), 'state.memories[0].locationId', 'lokasi tak dikenal');
        assertStateErrorsContain(tamperedState(w, s => { s.memories[0].sourceCharacterId = 'npc_999999'; }), 'state.memories[0].sourceCharacterId', 'source tak dikenal');
        assertStateErrorsContain(tamperedState(w, s => { s.memories[0].relatedCharacterIds = ['npc_999999']; }), 'state.memories[0].relatedCharacterIds', 'related tak dikenal');
        assertStateErrorsContain(tamperedState(w, s => { s.memories.push(canonicalClone(s.memories[0])); }), 'duplikat', 'ID memory duplikat');
        assertStateErrorsContain(tamperedState(w, s => { s.memories[0].confidence = 2; }), 'confidence', 'confidence di luar rentang tetap tertangkap di level state');
      },
    },
    {
      name: 'M2.3.0 §state refs: eventId sumber tak tercatat, timestamp masa depan, dan timestamp salah kalender ditolak',
      run() {
        const w = populated(3);
        assert(storeMemory(w, storeInput()).ok);
        assertStateErrorsContain(tamperedState(w, s => { s.memories[0].eventId = 'evt_999999'; }), 'state.memories[0].eventId', 'event sumber tak ada');
        assertStateErrorsContain(tamperedState(w, s => {
          s.memories[0].timestamp = w.clock.fromTick(s.currentTime.tick + 61);
        }), 'melampaui tick dunia', 'timestamp masa depan');
        assertStateErrorsContain(tamperedState(w, s => {
          s.memories[0].timestamp = { tick: s.currentTime.tick };
        }), 'tidak valid menurut kalender', 'timestamp salah kalender');
        assertStateErrorsContain(tamperedState(w, s => { s.memories = 'bukan-array'; }), 'state.memories harus berupa array', 'memories bukan array');
      },
    },
    {
      name: 'M2.3.0 §state working refs: owner ganda, referensi hilang/milik orang lain, >8, dan tick masa depan ditolak',
      run() {
        const w = populated(3);
        const a = storeMemory(w, storeInput()).memory;
        const b = storeMemory(w, storeInput({ ownerId: 'npc_000002', content: 'Memory milik npc kedua.' })).memory;
        assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [a.id] }).ok);
        assertStateErrorsContain(tamperedState(w, s => {
          s.workingMemories.push({ ownerId: 'npc_000001', memoryIds: [a.id], lastUpdatedTick: 0 });
        }), 'duplikat', 'satu entry per owner');
        assertStateErrorsContain(tamperedState(w, s => { s.workingMemories[0].memoryIds = [b.id]; }), 'milik owner lain', 'memory orang lain');
        assertStateErrorsContain(tamperedState(w, s => { s.workingMemories[0].memoryIds = ['mem_hantu']; }), 'state.workingMemories[0].memoryIds', 'referensi hilang');
        assertStateErrorsContain(tamperedState(w, s => { s.workingMemories[0].ownerId = 'npc_999999'; }), 'state.workingMemories[0].ownerId', 'owner entry tak dikenal');
        assertStateErrorsContain(tamperedState(w, s => {
          s.workingMemories[0].lastUpdatedTick = s.currentTime.tick + 10;
        }), 'melampaui tick dunia', 'lastUpdatedTick masa depan');
        assertStateErrorsContain(tamperedState(w, s => { s.workingMemories[0].memoryIds = []; }), 'state.workingMemories[0].memoryIds', 'entry kosong tidak sah tersimpan');
      },
    },
    {
      name: 'M2.3.0 §38 snapshot: initial state & snapshot lama tanpa memory keys — tanpa default sintetis, restore hash identik',
      run() {
        const fresh = manager(4242);
        const freshState = fresh.getState();
        assert(!('memories' in freshState) && !('workingMemories' in freshState),
          'constructor awal tidak boleh membuat memory keys (golden M0)');
        const w = populated(3);
        const snap = JSON.parse(JSON.stringify(w.snapshot()));
        assert(!('memories' in snap.state) && !('workingMemories' in snap.state));
        const restored = WorldManager.restore(snap);
        assertEqual(restored.hash(), snap.stateHash, 'restore snapshot tanpa memory fields: hash sama');
        assert(!('memories' in restored.getState()) && !('workingMemories' in restored.getState()),
          'restore tidak boleh menyuntikkan default sintetis');
        assertDeepEqual(restored.getMemories('npc_000001'), []);
        assertDeepEqual(restored.getWorkingMemory('npc_000001'), []);
        // Versi eksplisit m2.2.3 (sebelum M2.3.0) juga restore apa adanya.
        const old = JSON.parse(JSON.stringify(snap));
        old.engineVersion = 'm2.2.3';
        old.stateHash = computeHash(old.state);
        const restoredOld = WorldManager.restore(old);
        assertEqual(restoredOld.hash(), old.stateHash);
        assert(!('memories' in restoredOld.getState()));
      },
    },
    {
      name: 'M2.3.0 §36 snapshot: snapshot dengan memory records & working set valid restore dengan hash sama',
      run() {
        const w = populated(3);
        const m1 = storeMemory(w, storeInput()).memory;
        const m2 = storeMemory(w, storeInput({ content: 'Pesan kedua untuk diingat.' })).memory;
        assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [m2.id, m1.id] }).ok);
        const snap = JSON.parse(JSON.stringify(w.snapshot()));
        const restored = WorldManager.restore(snap);
        assertEqual(restored.hash(), snap.stateHash);
        assertDeepEqual(restored.getMemories('npc_000001'), w.getMemories('npc_000001'));
        assertDeepEqual(restored.getWorkingMemory('npc_000001'), w.getWorkingMemory('npc_000001'));
      },
    },
    {
      name: 'M2.3.0 §37 snapshot rusak: memory korup ditolak utuh, manager aktif tidak berubah (tanpa restore parsial)',
      run() {
        const w = populated(3);
        assert(storeMemory(w, storeInput()).ok);
        const host = populated(2, 777);
        const hashBefore = host.hash();
        const broken = JSON.parse(JSON.stringify(w.snapshot()));
        broken.state.memories.push(canonicalClone(broken.state.memories[0])); // ID duplikat
        broken.stateHash = computeHash(broken.state);
        assert(validateSnapshot(broken).length > 0, 'snapshot korup harus terdeteksi validator');
        assertThrows(() => WorldManager.restore(broken));
        assertThrows(() => host.loadSnapshot(broken));
        assertEqual(host.hash(), hashBefore, 'manager aktif tidak berubah setelah penolakan');
        const brokenRef = JSON.parse(JSON.stringify(w.snapshot()));
        brokenRef.state.workingMemories = [{ ownerId: 'npc_000001', memoryIds: ['mem_hantu'], lastUpdatedTick: 0 }];
        brokenRef.stateHash = computeHash(brokenRef.state);
        assertThrows(() => WorldManager.restore(brokenRef));
      },
    },
    {
      name: 'M2.3.0 §17 read API: clone (bukan referensi internal), insertion order, kontrak null/TypeError',
      run() {
        const w = populated(3);
        const a = storeMemory(w, storeInput({ content: 'Pertama.' })).memory;
        const b = storeMemory(w, storeInput({ content: 'Kedua.' })).memory;
        const c = storeMemory(w, storeInput({ ownerId: 'npc_000002', content: 'Milik orang lain.' })).memory;
        assertDeepEqual(w.getMemories('npc_000001').map(r => r.id), [a.id, b.id], 'insertion order stabil');
        assertDeepEqual(w.getMemories('npc_000002').map(r => r.id), [c.id]);
        assertDeepEqual(w.getMemories('npc_000003'), [], 'owner terdaftar tanpa memory → []');
        assertEqual(w.getMemories('npc_999999'), null, 'owner tak dikenal → null');
        assertEqual(w.getMemory('mem_evt_999999'), null, 'memory tak dikenal → null');
        const copy = w.getMemory(a.id);
        copy.content = 'diubah dari luar';
        copy.relatedCharacterIds.push('npc_000002');
        assertEqual(w.getMemory(a.id).content, 'Pertama.', 'getMemory mengembalikan clone');
        assertDeepEqual(w.getMemory(a.id).relatedCharacterIds, []);
        const list = w.getMemories('npc_000001');
        list[0].content = 'diubah';
        list.pop();
        assertEqual(w.getMemories('npc_000001').length, 2, 'getMemories mengembalikan clone');
        for (const bad of ['', '   ', 42, null, undefined]) {
          assertThrows(() => w.getMemory(bad), undefined, 'getMemory invalid harus TypeError');
          assertThrows(() => w.getMemories(bad), undefined, 'getMemories invalid harus TypeError');
          assertThrows(() => w.getWorkingMemory(bad), undefined, 'getWorkingMemory invalid harus TypeError');
        }
        assertEqual(w.getWorkingMemory('npc_999999'), null);
        assertDeepEqual(w.getWorkingMemory('npc_000001'), [], 'working set kosong → []');
        // Read API tidak mengubah hash.
        const h = w.hash();
        w.getMemory(a.id); w.getMemories('npc_000001'); w.getWorkingMemory('npc_000001');
        assertEqual(w.hash(), h);
      },
    },
    {
      name: 'M2.3.0 §read API working: getWorkingMemory mengembalikan record sesuai urutan memoryIds',
      run() {
        const w = populated(3);
        const a = storeMemory(w, storeInput({ content: 'A.' })).memory;
        const b = storeMemory(w, storeInput({ content: 'B.' })).memory;
        const cc = storeMemory(w, storeInput({ content: 'C.' })).memory;
        assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [cc.id, a.id, b.id] }).ok);
        assertDeepEqual(w.getWorkingMemory('npc_000001').map(r => r.id), [cc.id, a.id, b.id]);
        assertDeepEqual(w.getWorkingMemory('npc_000001'), [cc, a, b]);
        const ws = w.getWorkingMemory('npc_000001');
        ws[0].content = 'diubah';
        assertEqual(w.getWorkingMemory('npc_000001')[0].content, 'C.', 'getWorkingMemory clone');
        assertEqual(stableStringify(w.getState().workingMemories),
          stableStringify([{ ownerId: 'npc_000001', memoryIds: [cc.id, a.id, b.id], lastUpdatedTick: w.getState().currentTime.tick }]));
      },
    },
    {
      name: 'M2.3.0 review-fix §integritas record<->event: edit record/event (content, id, owner, targetIds, timestamp event) ditolak validator state',
      run() {
        const w = populated(3);
        assert(storeMemory(w, storeInput()).ok);
        assertDeepEqual(validateWorldState(w.getState()), [], 'state sah dari jalur resmi lolos');
        assertStateErrorsContain(tamperedState(w, s => { s.memories[0].content = 'Konten hasil editan.'; }),
          'MEMORY_EVENT_PAYLOAD_MISMATCH', 'content record diedit');
        assertStateErrorsContain(tamperedState(w, s => { s.memories[0].id = 'mem_evt_999999'; }),
          'MEMORY_EVENT_NOT_FOUND', 'id record menunjuk event yang tidak ada');
        assertStateErrorsContain(tamperedState(w, s => { s.memories[0].id = 'record-biasa'; }),
          'MEMORY_ID_INVALID', 'id record tanpa bentuk mem_<eventId>');
        assertStateErrorsContain(tamperedState(w, s => { firstStoredEvent(s).payload.content = 'Payload event diedit.'; }),
          'MEMORY_EVENT_PAYLOAD_MISMATCH', 'payload event penyimpanan diedit');
        assertStateErrorsContain(tamperedState(w, s => { firstStoredEvent(s).targetIds = ['npc_000002']; }),
          'MEMORY_EVENT_TARGET_MISMATCH', 'targetIds event penyimpanan diedit');
        assertStateErrorsContain(tamperedState(w, s => { firstStoredEvent(s).timestamp = w.clock.fromTick(60); }),
          'MEMORY_EVENT_TIMESTAMP_MISMATCH', 'timestamp event penyimpanan diedit');
        assertStateErrorsContain(tamperedState(w, s => { s.memories[0].ownerId = 'npc_000002'; }),
          'MEMORY_EVENT_TARGET_MISMATCH', 'owner record diedit');
      },
    },
    {
      name: 'M2.3.0 review-fix §integritas dua arah: record/event penyimpanan dihapus atau key memories hilang tertangkap',
      run() {
        const w = populated(3);
        assert(storeMemory(w, storeInput()).ok);
        assertStateErrorsContain(tamperedState(w, s => { s.memories = []; }),
          'MEMORY_RECORD_MISSING', 'record dihapus, event penyimpanan tersisa');
        assertStateErrorsContain(tamperedState(w, s => { delete s.memories; }),
          'MEMORY_RECORD_MISSING', 'key memories dihapus, event penyimpanan tersisa');
        assertStateErrorsContain(tamperedState(w, s => {
          const ev = firstStoredEvent(s);
          s.eventLog = s.eventLog.filter(e => e.id !== ev.id);
        }), 'MEMORY_EVENT_NOT_FOUND', 'event penyimpanan dihapus, record tersisa');
      },
    },
    {
      name: 'M2.3.0 review-fix §integritas urutan: eventId sumber harus tercatat sebelum event penyimpanan',
      run() {
        const w = populated(3);
        assert(storeMemory(w, storeInput({ content: 'Memory pertama.' })).ok);
        const firstEventId = firstStoredEvent(w.getState()).id;
        const second = storeMemory(w, storeInput({
          content: 'Kedua, bersumber dari event pertama.', eventId: firstEventId,
        }));
        assert(second.ok, JSON.stringify(second.errors));
        assertDeepEqual(validateWorldState(w.getState()), [], 'urutan sumber yang sah lolos');
        const retargetSource = (s, newSourceId) => {
          // Record dan payload eventnya diedit konsisten — hanya urutan log yang bisa menangkap.
          s.memories[0].eventId = newSourceId;
          s.eventLog.find(e => e && e.type === 'MEMORY_STORED').payload.eventId = newSourceId;
        };
        assertStateErrorsContain(tamperedState(w, s => {
          const stored = s.eventLog.filter(e => e && e.type === 'MEMORY_STORED');
          retargetSource(s, stored[1].id);
        }), 'MEMORY_SOURCE_EVENT_ORDER_INVALID', 'sumber terjadi setelah event penyimpanan');
        assertStateErrorsContain(tamperedState(w, s => {
          const stored = s.eventLog.filter(e => e && e.type === 'MEMORY_STORED');
          retargetSource(s, stored[0].id);
        }), 'MEMORY_SOURCE_EVENT_ORDER_INVALID', 'sumber adalah event penyimpanan itu sendiri');
      },
    },
    {
      name: 'M2.3.0 review-fix §snapshot dimanipulasi: checksum dihitung ulang tetap ditolak validator & restore; manager aktif utuh',
      run() {
        const w = populated(3);
        const m1 = storeMemory(w, storeInput({ content: 'Memory asli satu.' })).memory;
        const m2 = storeMemory(w, storeInput({ content: 'Memory asli dua.' })).memory;
        assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [m1.id, m2.id] }).ok);
        const host = populated(2, 777);
        const hashBefore = host.hash();
        const clean = resignSnapshot(w, () => {});
        assertDeepEqual(validateSnapshot(clean), [], 'kontrol: snapshot utuh hasil sign ulang lolos');
        assertEqual(WorldManager.restore(clean).hash(), clean.stateHash, 'kontrol restore persis');
        const variants = [
          ['content record diedit', s => { s.memories[0].content = 'Konten palsu.'; }, 'MEMORY_EVENT_PAYLOAD_MISMATCH'],
          ['timestamp record diedit', s => { s.memories[0].timestamp = w.clock.fromTick(60); }, 'MEMORY_EVENT_PAYLOAD_MISMATCH'],
          ['record pertama dihapus', s => {
            s.memories.splice(0, 1);
            s.workingMemories[0].memoryIds = [m2.id];
          }, 'MEMORY_RECORD_MISSING'],
          ['event penyimpanan pertama dihapus', s => {
            const ev = firstStoredEvent(s);
            s.eventLog = s.eventLog.filter(e => e.id !== ev.id);
          }, 'MEMORY_EVENT_NOT_FOUND'],
          ['key memories dihapus', s => { delete s.memories; delete s.workingMemories; }, 'MEMORY_RECORD_MISSING'],
        ];
        for (const [label, mutator, needle] of variants) {
          const snap = resignSnapshot(w, mutator);
          const errors = validateSnapshot(snap);
          assert(errors.some(e => e.includes(needle)),
            label + ' harus tertangkap validator — errors: ' + errors.join('; '));
          assertThrows(() => WorldManager.restore(snap));
          assertThrows(() => host.loadSnapshot(snap));
          assertEqual(host.hash(), hashBefore, label + ': manager aktif tidak berubah');
        }
      },
    },
  ];
}
