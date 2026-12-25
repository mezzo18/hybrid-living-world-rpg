// Suite M2.3.1 Memory Retrieval Foundation: query validation, filtering
// (AND antar-dimensi, OR dalam array), ranking deterministik + limit,
// sifat read-only (clone, tanpa event/state berubah), dan kompatibilitas
// snapshot/replay M2.3.0. Retrieval TIDAK mengubah Working Memory — caller
// tetap harus memanggil setWorkingMemory secara eksplisit.
import { WorldManager, ENGINE_VERSION } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { computeHash } from '../shared/utilities/hash.js';
import { generatePopulation } from '../character/character-simulation.js';
import { storeMemory, setWorkingMemory } from '../character/memory-simulation.js';
import {
  MEMORY_RETRIEVAL_SORTS,
  MEMORY_RETRIEVAL_DEFAULT_SORT,
  MEMORY_RETRIEVAL_DEFAULT_LIMIT,
  MEMORY_RETRIEVAL_MAX_LIMIT,
  retrieveMemories,
} from '../character/memory-retrieval.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function manager(seed = 12345) {
  return new WorldManager({ worldId: 'm231-village', seed });
}

function populated(count = 3, seed = 12345) {
  const w = manager(seed);
  assert(generatePopulation(w, count).ok);
  return w;
}

function baseInput(over = {}) {
  return {
    ownerId: 'npc_000001',
    content: 'Ingatan uji retrieval.',
    memoryType: 'episode',
    sourceType: 'direct',
    confidence: 0.8,
    importance: 0.5,
    emotionalImpact: 0,
    relatedCharacterIds: [],
    relatedBeliefIds: [],
    ...over,
  };
}

function storeOk(w, over = {}) {
  const res = storeMemory(w, baseInput(over));
  assert(res.ok, JSON.stringify(res.errors));
  return res.memory;
}

/**
 * Fixture owner npc_000001 (tick lewat advanceHours):
 *  r1 tick0   episode     direct   conf .9 imp .5 related [npc_000002]        loc village-home
 *  r2 tick60  observation reported conf .4 imp .9 related [npc_000002,npc3]   loc village-workshop (source npc_000002)
 *  r3 tick120 episode     inferred conf .4 imp .9 related []                  tanpa lokasi
 *  r4 tick180 fact        direct   conf 1  imp 0  related [npc_000003]        loc village-home
 *  other tick180 milik npc_000002 (isolasi owner)
 */
function fixture() {
  const w = populated(3, 777);
  const r1 = storeOk(w, {
    content: 'r1 kebakaran terlihat langsung',
    relatedCharacterIds: ['npc_000002'],
    locationId: 'village-home',
    confidence: 0.9, importance: 0.5, emotionalImpact: -0.3,
  });
  w.advanceHours(1);
  const r2 = storeOk(w, {
    content: 'r2 laporan dari npc_000002',
    memoryType: 'observation',
    sourceType: 'reported', sourceCharacterId: 'npc_000002',
    relatedCharacterIds: ['npc_000002', 'npc_000003'],
    locationId: 'village-workshop',
    confidence: 0.4, importance: 0.9, emotionalImpact: 0.2,
  });
  w.advanceHours(1);
  const r3 = storeOk(w, {
    content: 'r3 simpulan sendiri',
    sourceType: 'inferred',
    confidence: 0.4, importance: 0.9, emotionalImpact: 0,
  });
  w.advanceHours(1);
  const r4 = storeOk(w, {
    content: 'r4 fakta tercatat',
    memoryType: 'fact',
    relatedCharacterIds: ['npc_000003'],
    locationId: 'village-home',
    confidence: 1, importance: 0, emotionalImpact: 0,
  });
  const other = storeOk(w, {
    ownerId: 'npc_000002',
    content: 'milik npc_000002, tidak boleh bocor',
    importance: 1, confidence: 1,
  });
  return { w, r1, r2, r3, r4, other };
}

function idsOf(result) {
  return result.memories.map(m => m.id);
}

function assertIds(result, expectedRecords, message) {
  assertDeepEqual(idsOf(result), expectedRecords.map(r => r.id), message);
}

export function getMemoryRetrievalTests() {
  return [
    {
      name: 'M2.3.1 §9.1 query valid owner saja: bentuk hasil, default sort priority & metadata benar',
      run() {
        const { w, r1, r2, r3, r4 } = fixture();
        const res = retrieveMemories(w, { ownerId: 'npc_000001' });
        assertEqual(res.ok, true);
        assertEqual(res.ownerId, 'npc_000001');
        assertEqual(res.currentTick, 180);
        assertEqual(res.sort, 'priority');
        assertEqual(res.totalMatches, 4);
        assertEqual(res.returnedCount, 4);
        assertEqual(res.truncated, false);
        assertIds(res, [r3, r2, r1, r4], 'priority default: importance, confidence, recency');
      },
    },
    {
      name: 'M2.3.1 §9.2 query bukan plain object / field asing / owner kosong ditolak; unknown owner → null',
      run() {
        const { w } = fixture();
        for (const bad of [null, undefined, [], 'npc_000001', 42, new Date(0)]) {
          assertThrows(() => retrieveMemories(w, bad), 'query wajib plain object');
        }
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', mood: 'happy' }), 'field tidak dikenal: mood');
        assertThrows(() => retrieveMemories(w, {}), 'ownerId wajib');
        assertThrows(() => retrieveMemories(w, { ownerId: '' }), 'ownerId wajib');
        assertThrows(() => retrieveMemories(w, { ownerId: '   ' }), 'ownerId wajib');
        assertThrows(() => retrieveMemories(w, { ownerId: 7 }), 'ownerId wajib');
        assertEqual(retrieveMemories(w, { ownerId: 'npc_999999' }), null, 'owner tak dikenal → null (pola getMemories)');
        assertThrows(() => retrieveMemories(null, { ownerId: 'npc_000001' }), 'manager wajib');
        assertThrows(() => retrieveMemories({}, { ownerId: 'npc_000001' }), 'manager wajib');
      },
    },
    {
      name: 'M2.3.1 §9.3 array filter: kosong, bukan array, duplikat, elemen kosong/non-string ditolak',
      run() {
        const { w } = fixture();
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', memoryTypes: [] }), 'memoryTypes tidak boleh kosong');
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', memoryTypes: 'episode' }), 'memoryTypes wajib berupa array');
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', memoryTypes: ['episode', 'episode'] }), 'duplikat');
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', memoryTypes: [''] }), 'string tidak kosong');
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', locationIds: [42] }), 'string tidak kosong');
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', relatedCharacterIds: ['npc_000002', 'npc_000002'] }), 'duplikat');
      },
    },
    {
      name: 'M2.3.1 §9.4 memoryType di luar 1..64 ditolak, tepat 64 sah; sourceType tak dikenal ditolak',
      run() {
        const { w } = fixture();
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', memoryTypes: ['x'.repeat(65)] }), 'maksimum 64 karakter');
        const ok64 = retrieveMemories(w, { ownerId: 'npc_000001', memoryTypes: ['x'.repeat(64)] });
        assertEqual(ok64.totalMatches, 0, 'memoryType 64 karakter adalah query sah (extensible)');
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', sourceTypes: ['hearsay'] }), 'sourceTypes[0] harus salah satu');
        for (const s of ['direct', 'reported', 'inferred']) {
          assert(retrieveMemories(w, { ownerId: 'npc_000001', sourceTypes: [s] }).ok, 'sourceType sah: ' + s);
        }
      },
    },
    {
      name: 'M2.3.1 §9.5 relatedCharacterId/locationId tak terdaftar adalah input invalid (bukan hasil kosong)',
      run() {
        const { w } = fixture();
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', relatedCharacterIds: ['npc_999999'] }),
          'relatedCharacterIds[0] tidak merujuk karakter terdaftar');
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', locationIds: ['atlantis'] }),
          'locationIds[0] tidak merujuk lokasi terdaftar');
        assert(retrieveMemories(w, { ownerId: 'npc_000001', relatedCharacterIds: ['npc_000003'] }).ok);
        assert(retrieveMemories(w, { ownerId: 'npc_000001', locationIds: ['village-home'] }).ok);
      },
    },
    {
      name: 'M2.3.1 §9.6 minConfidence/minImportance: batas 0 dan 1 inklusif sah; di luar/non-finite/non-number ditolak',
      run() {
        const { w, r4 } = fixture();
        assertEqual(retrieveMemories(w, { ownerId: 'npc_000001', minConfidence: 0 }).totalMatches, 4);
        assertIds(retrieveMemories(w, { ownerId: 'npc_000001', minConfidence: 1 }), [r4], 'confidence tepat 1 inklusif');
        assertEqual(retrieveMemories(w, { ownerId: 'npc_000001', minImportance: 0 }).totalMatches, 4);
        assertEqual(retrieveMemories(w, { ownerId: 'npc_000001', minImportance: 1 }).totalMatches, 0);
        for (const field of ['minConfidence', 'minImportance']) {
          assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', [field]: -0.1 }), field + ' di luar rentang');
          assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', [field]: 1.1 }), field + ' di luar rentang');
          assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', [field]: NaN }), field + ' wajib finite number');
          assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', [field]: '0.5' }), field + ' wajib finite number');
          assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', [field]: Infinity }), field + ' wajib finite number');
        }
      },
    },
    {
      name: 'M2.3.1 §9.7 tick: non-integer/negatif/masa depan ditolak; fromTick > toTick ditolak',
      run() {
        const { w } = fixture(); // currentTick 180
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', fromTick: 1.5 }), 'fromTick wajib integer');
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', fromTick: -1 }), 'fromTick tidak boleh negatif');
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', toTick: 181 }), 'tidak boleh melampaui current world tick');
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', fromTick: '60' }), 'fromTick wajib integer');
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', fromTick: 120, toTick: 60 }), 'fromTick (120) harus <= toTick (60)');
        assert(retrieveMemories(w, { ownerId: 'npc_000001', fromTick: 0, toTick: 180 }).ok, 'rentang penuh sah');
      },
    },
    {
      name: 'M2.3.1 §9.8 sort tak dikenal ditolak; limit 0/33/float/string ditolak; keempat sort & limit sah diterima',
      run() {
        const { w } = fixture();
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', sort: 'relevance' }), 'sort harus salah satu');
        assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', sort: 3 }), 'sort harus salah satu');
        for (const bad of [0, 33, 1.5, '8', NaN]) {
          assertThrows(() => retrieveMemories(w, { ownerId: 'npc_000001', limit: bad }),
            Number.isInteger(bad) ? 'limit di luar rentang' : 'limit wajib integer');
        }
        for (const s of MEMORY_RETRIEVAL_SORTS) {
          assertEqual(retrieveMemories(w, { ownerId: 'npc_000001', sort: s }).sort, s);
        }
        assertEqual(retrieveMemories(w, { ownerId: 'npc_000001', limit: 1 }).returnedCount, 1);
        assertEqual(retrieveMemories(w, { ownerId: 'npc_000001', limit: 32 }).returnedCount, 4);
      },
    },
    {
      name: 'M2.3.1 §9.9 isolasi owner: record owner lain tidak pernah bocor ke hasil',
      run() {
        const { w, other } = fixture();
        const res = retrieveMemories(w, { ownerId: 'npc_000001', limit: 32 });
        assert(!idsOf(res).includes(other.id), 'record npc_000002 tidak boleh muncul untuk npc_000001');
        assert(res.memories.every(m => m.ownerId === 'npc_000001'));
        assertIds(retrieveMemories(w, { ownerId: 'npc_000002' }), [other], 'owner lain hanya melihat miliknya');
      },
    },
    {
      name: 'M2.3.1 §9.10 setiap filter tunggal: hasil cocok dan tidak cocok benar',
      run() {
        const { w, r1, r2, r3, r4 } = fixture();
        assertIds(retrieveMemories(w, { ownerId: 'npc_000001', memoryTypes: ['episode'] }), [r3, r1]);
        assertEqual(retrieveMemories(w, { ownerId: 'npc_000001', memoryTypes: ['dream'] }).totalMatches, 0);
        assertIds(retrieveMemories(w, { ownerId: 'npc_000001', sourceTypes: ['reported'] }), [r2]);
        assertIds(retrieveMemories(w, { ownerId: 'npc_000001', sourceTypes: ['inferred'] }), [r3]);
        assertIds(retrieveMemories(w, { ownerId: 'npc_000001', relatedCharacterIds: ['npc_000003'] }), [r2, r4]);
        assertEqual(retrieveMemories(w, { ownerId: 'npc_000001', relatedCharacterIds: ['npc_000001'] }).totalMatches, 0);
        assertIds(retrieveMemories(w, { ownerId: 'npc_000001', locationIds: ['village-home'] }), [r1, r4]);
        assertIds(retrieveMemories(w, { ownerId: 'npc_000001', minConfidence: 0.9 }), [r1, r4]);
        assertIds(retrieveMemories(w, { ownerId: 'npc_000001', minImportance: 0.9 }), [r3, r2]);
      },
    },
    {
      name: 'M2.3.1 §9.11 beberapa dimensi digabung AND (semua harus cocok)',
      run() {
        const { w, r1 } = fixture();
        const all = retrieveMemories(w, {
          ownerId: 'npc_000001', memoryTypes: ['episode'], sourceTypes: ['direct'],
          locationIds: ['village-home'], minImportance: 0.5, minConfidence: 0.9,
        });
        assertIds(all, [r1], 'AND penuh hanya r1');
        const conflict = retrieveMemories(w, {
          ownerId: 'npc_000001', memoryTypes: ['episode'], sourceTypes: ['inferred'],
          locationIds: ['village-home'],
        });
        assertEqual(conflict.totalMatches, 0, 'episode+inferred ada di r3 tanpa lokasi → AND lokasi mengosongkan');
      },
    },
    {
      name: 'M2.3.1 §9.12 array filter memakai OR antar-nilai dalam satu dimensi',
      run() {
        const { w, r1, r2, r3, r4 } = fixture();
        assertIds(
          retrieveMemories(w, { ownerId: 'npc_000001', memoryTypes: ['episode', 'fact'], sort: 'insertion' }),
          [r1, r3, r4], 'OR memoryTypes episode|fact');
        assertIds(
          retrieveMemories(w, { ownerId: 'npc_000001', relatedCharacterIds: ['npc_000002', 'npc_000003'], sort: 'insertion' }),
          [r1, r2, r4], 'OR relatedCharacterIds');
        assertIds(
          retrieveMemories(w, { ownerId: 'npc_000001', sourceTypes: ['direct', 'inferred'], sort: 'insertion' }),
          [r1, r3, r4], 'OR sourceTypes');
      },
    },
    {
      name: 'M2.3.1 §9.13 rentang tick inklusif di kedua ujung',
      run() {
        const { w, r2, r3 } = fixture();
        assertIds(retrieveMemories(w, { ownerId: 'npc_000001', fromTick: 60, toTick: 120, sort: 'insertion' }),
          [r2, r3], '60..120 inklusif');
        assertIds(retrieveMemories(w, { ownerId: 'npc_000001', fromTick: 120, toTick: 120 }), [r3], 'from==to satu tick');
        assertEqual(retrieveMemories(w, { ownerId: 'npc_000001', fromTick: 61, toTick: 119 }).totalMatches, 0);
        assertEqual(retrieveMemories(w, { ownerId: 'npc_000001', toTick: 0 }).totalMatches, 1, 'toTick 0 hanya r1');
      },
    },
    {
      name: 'M2.3.1 §9.14 field opsional absen diperlakukan benar (tanpa lokasi/eventId/sourceCharacter)',
      run() {
        const { w, r1, r3 } = fixture();
        // r3 tidak punya locationId/eventId/sourceCharacterId.
        assert(!('locationId' in r3) && !('eventId' in r3), 'fixture: r3 memang tanpa field opsional');
        const all = retrieveMemories(w, { ownerId: 'npc_000001', sort: 'insertion' });
        assert(idsOf(all).includes(r3.id), 'tanpa filter lokasi, record tanpa lokasi ikut');
        const located = retrieveMemories(w, { ownerId: 'npc_000001', locationIds: ['village-home', 'village-workshop'] });
        assert(!idsOf(located).includes(r3.id), 'filter lokasi menyingkirkan record tanpa lokasi');
        assert(idsOf(retrieveMemories(w, { ownerId: 'npc_000001', memoryTypes: ['episode'] })).includes(r1.id),
          'record tanpa eventId tetap cocok filter lain');
      },
    },
    {
      name: 'M2.3.1 §9.15 ranking priority: importance desc → confidence desc → recency desc',
      run() {
        const { w, r1, r2, r3, r4 } = fixture();
        // r2 & r3 sama importance .9 dan confidence .4 → r3 (tick 120) sebelum r2 (tick 60).
        assertIds(retrieveMemories(w, { ownerId: 'npc_000001', sort: 'priority' }), [r3, r2, r1, r4]);
        // Di antara episode: r1 imp .5 > r3 imp .9? episode = r1 imp.5, r3 imp.9 → r3 dulu.
        assertIds(retrieveMemories(w, { ownerId: 'npc_000001', memoryTypes: ['episode'], sort: 'priority' }), [r3, r1]);
      },
    },
    {
      name: 'M2.3.1 §9.16 ranking newest (tick desc) dan oldest (tick asc) benar',
      run() {
        const { w, r1, r2, r3, r4 } = fixture();
        assertIds(retrieveMemories(w, { ownerId: 'npc_000001', sort: 'newest' }), [r4, r3, r2, r1]);
        assertIds(retrieveMemories(w, { ownerId: 'npc_000001', sort: 'oldest' }), [r1, r2, r3, r4]);
      },
    },
    {
      name: 'M2.3.1 §9.17 ranking insertion mempertahankan urutan append state.memories',
      run() {
        const { w, r1, r2, r3, r4 } = fixture();
        assertIds(retrieveMemories(w, { ownerId: 'npc_000001', sort: 'insertion' }), [r1, r2, r3, r4]);
        const storedOrder = w.getMemories('npc_000001').map(m => m.id);
        assertDeepEqual(idsOf(retrieveMemories(w, { ownerId: 'npc_000001', sort: 'insertion' })), storedOrder,
          'insertion == urutan getMemories');
      },
    },
    {
      name: 'M2.3.1 §9.18 tie-break ID ascending code-point murni (bukan localeCompare), stabil',
      run() {
        const w = populated(3, 4242);
        // Dua record skor & tick identik (disimpan tanpa advance di antaranya).
        const a = storeOk(w, { content: 'tie A', confidence: 0.5, importance: 0.5 });
        const b = storeOk(w, { content: 'tie B', confidence: 0.5, importance: 0.5 });
        const expected = [a.id, b.id].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
        for (const sort of ['priority', 'newest', 'oldest']) {
          assertDeepEqual(idsOf(retrieveMemories(w, { ownerId: 'npc_000001', sort })), expected,
            'tie-break ID asc code-point untuk sort ' + sort);
        }
        assertDeepEqual(idsOf(retrieveMemories(w, { ownerId: 'npc_000001', sort: 'priority' })), expected,
          'tie-break stabil antar-query');
      },
    },
    {
      name: 'M2.3.1 §9.19 limit: default 8, maksimum 32 diterima, hasil dibatasi',
      run() {
        const w = populated(3, 99);
        for (let i = 0; i < 10; i++) storeOk(w, { content: 'bulk ' + i, importance: i / 10 });
        const def = retrieveMemories(w, { ownerId: 'npc_000001' });
        assertEqual(def.totalMatches, 10);
        assertEqual(def.returnedCount, MEMORY_RETRIEVAL_DEFAULT_LIMIT);
        assertEqual(def.returnedCount, 8);
        const maxed = retrieveMemories(w, { ownerId: 'npc_000001', limit: MEMORY_RETRIEVAL_MAX_LIMIT });
        assertEqual(maxed.returnedCount, 10, 'limit 32 menampung semua 10');
        assertEqual(retrieveMemories(w, { ownerId: 'npc_000001', limit: 3 }).returnedCount, 3);
      },
    },
    {
      name: 'M2.3.1 §9.20 totalMatches/returnedCount/truncated benar untuk 0, <, =, > limit',
      run() {
        const { w } = fixture();
        const zero = retrieveMemories(w, { ownerId: 'npc_000001', memoryTypes: ['dream'] });
        assertDeepEqual(
          { t: zero.totalMatches, r: zero.returnedCount, x: zero.truncated, n: zero.memories.length },
          { t: 0, r: 0, x: false, n: 0 }, 'nol hasil');
        const under = retrieveMemories(w, { ownerId: 'npc_000001', sourceTypes: ['reported'], limit: 8 });
        assertDeepEqual({ t: under.totalMatches, r: under.returnedCount, x: under.truncated }, { t: 1, r: 1, x: false }, 'kurang dari limit');
        const equal = retrieveMemories(w, { ownerId: 'npc_000001', limit: 4 });
        assertDeepEqual({ t: equal.totalMatches, r: equal.returnedCount, x: equal.truncated }, { t: 4, r: 4, x: false }, 'tepat sama limit');
        const over = retrieveMemories(w, { ownerId: 'npc_000001', limit: 2 });
        assertDeepEqual({ t: over.totalMatches, r: over.returnedCount, x: over.truncated }, { t: 4, r: 2, x: true }, 'lebih dari limit');
      },
    },
    {
      name: 'M2.3.1 §9.21 query identik berulang menghasilkan hasil & urutan identik (objek baru)',
      run() {
        const { w } = fixture();
        const q = { ownerId: 'npc_000001', memoryTypes: ['episode', 'fact'], sort: 'priority', limit: 3 };
        const first = retrieveMemories(w, q);
        const second = retrieveMemories(w, canonicalClone(q));
        assertDeepEqual(second, first, 'hasil query berulang identik penuh');
        assert(first !== second && first.memories !== second.memories, 'tetap objek/array hasil baru');
      },
    },
    {
      name: 'M2.3.1 §9.22 hasil adalah clone: mutasi hasil tidak memengaruhi state',
      run() {
        const { w, r1 } = fixture();
        const res = retrieveMemories(w, { ownerId: 'npc_000001', sort: 'insertion' });
        res.memories[0].content = 'DIRUSAK';
        res.memories[0].relatedCharacterIds.push('npc_000003');
        res.memories[0].timestamp.tick = 999999;
        const again = retrieveMemories(w, { ownerId: 'npc_000001', sort: 'insertion' });
        assertEqual(again.memories[0].id, r1.id);
        assertEqual(again.memories[0].content, 'r1 kebakaran terlihat langsung');
        assertDeepEqual(again.memories[0].relatedCharacterIds, ['npc_000002']);
        assertEqual(again.memories[0].timestamp.tick, 0);
        assertDeepEqual(w.getMemory(r1.id), r1, 'state internal utuh');
      },
    },
    {
      name: 'M2.3.1 §9.23 input query tidak dimutasi (termasuk array filter)',
      run() {
        const { w } = fixture();
        const q = {
          ownerId: 'npc_000001', memoryTypes: ['fact', 'episode'],
          relatedCharacterIds: ['npc_000003'], sort: 'newest', limit: 3,
        };
        const before = stableStringify(q);
        retrieveMemories(w, q);
        assertEqual(stableStringify(q), before, 'query persis sama sesudah retrieval');
      },
    },
    {
      name: 'M2.3.1 §9.24 query tidak mengubah hash/revision/eventLog/waktu/RNG/memories/workingMemories',
      run() {
        const { w, r1 } = fixture();
        assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [r1.id] }).ok);
        const capture = () => ({
          hash: w.hash(),
          revision: w.revision,
          eventLogLength: w.getState().eventLog.length,
          currentTime: canonicalClone(w.currentTime),
          rngState: stableStringify(w.rng.getState()),
          memories: canonicalClone(w.getState().memories ?? []),
          workingMemories: canonicalClone(w.getState().workingMemories ?? []),
        });
        const before = capture();
        retrieveMemories(w, { ownerId: 'npc_000001' });
        retrieveMemories(w, { ownerId: 'npc_000001', sort: 'oldest', limit: 1 });
        retrieveMemories(w, { ownerId: 'npc_000002' });
        assertEqual(retrieveMemories(w, { ownerId: 'npc_999999' }), null);
        assertDeepEqual(capture(), before, 'state dunia identik sesudah rangkaian query read-only');
      },
    },
    {
      name: 'M2.3.1 §9.25 retrieval tidak membuat event dan tidak memanggil setWorkingMemory (tidak ada auto-promotion)',
      run() {
        const { w, r1, r2 } = fixture();
        const eventsBefore = w.getState().eventLog.length;
        const res = retrieveMemories(w, { ownerId: 'npc_000001', sort: 'newest', limit: 2 });
        assertEqual(w.getState().eventLog.length, eventsBefore, 'tanpa event baru');
        assertDeepEqual(w.getWorkingMemory('npc_000001'), [], 'working tetap kosong: retrieval tidak auto-promote');
        // Langkah terpisah §6: caller memilih lalu setWorkingMemory eksplisit.
        const picked = res.memories.map(m => m.id);
        assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: picked }).ok);
        assertDeepEqual(w.getWorkingMemory('npc_000001').map(m => m.id), picked,
          'working set hanya berubah lewat setWorkingMemory eksplisit, urutan pilihan dipertahankan');
      },
    },
    {
      name: 'M2.3.1 §9.26 snapshot M2.3.0 restore tetap identik; retrieval pada manager hasil restore sama',
      run() {
        const { w, r1 } = fixture();
        assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [r1.id] }).ok);
        const snap = JSON.parse(JSON.stringify(w.snapshot()));
        const restored = WorldManager.restore(snap);
        assertEqual(restored.hash(), snap.stateHash, 'snapshot restore hash identik');
        assertDeepEqual(
          idsOf(retrieveMemories(restored, { ownerId: 'npc_000001', sort: 'insertion' })),
          idsOf(retrieveMemories(w, { ownerId: 'npc_000001', sort: 'insertion' })),
          'retrieval pada hasil restore identik');
        // Snapshot lama tanpa memory fields (era m2.2.3): restore apa adanya, retrieval kosong.
        const wOld = populated(3, 5150);
        const oldSnap = JSON.parse(JSON.stringify(wOld.snapshot()));
        assert(!('memories' in oldSnap.state) && !('workingMemories' in oldSnap.state));
        oldSnap.engineVersion = 'm2.2.3';
        oldSnap.stateHash = computeHash(oldSnap.state);
        const restoredOld = WorldManager.restore(oldSnap);
        assertEqual(restoredOld.hash(), oldSnap.stateHash, 'snapshot m2.2.3 tanpa memory fields restore identik');
        assert(!('memories' in restoredOld.getState()), 'tanpa default sintetis');
        const emptyRes = retrieveMemories(restoredOld, { ownerId: 'npc_000001' });
        assertEqual(emptyRes.totalMatches, 0);
        assertDeepEqual(emptyRes.memories, []);
      },
    },
    {
      name: 'M2.3.1 §9.27 raw replay M2.3.0 tetap identik (replayEvents tidak berubah oleh retrieval)',
      run() {
        const w = manager(31337);
        const startSnap = w.snapshot();
        assert(generatePopulation(w, 3).ok);
        const a = storeOk(w, { content: 'replay A' });
        w.advanceHours(2);
        const b = storeOk(w, { content: 'replay B', memoryType: 'fact' });
        assert(setWorkingMemory(w, { ownerId: 'npc_000001', memoryIds: [b.id, a.id] }).ok);
        // Retrieval di antara replay tidak boleh mengubah apa pun.
        retrieveMemories(w, { ownerId: 'npc_000001', sort: 'newest' });
        const events = canonicalClone(w.getState().eventLog.slice(startSnap.state.eventLog.length));
        const res = replayEvents(startSnap, events, { expectedState: w.getState() });
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.finalHash, w.hash(), 'raw replay finalHash identik');
        assertDeepEqual(res.state.memories, w.getState().memories);
      },
    },
    {
      name: 'M2.3.1 §versi & konstanta: ENGINE m2.17.0 (B10), default sort/limit & batas sesuai kontrak',
      run() {
        assertEqual(ENGINE_VERSION, 'm2.17.0');
        assertEqual(MEMORY_RETRIEVAL_DEFAULT_SORT, 'priority');
        assertEqual(MEMORY_RETRIEVAL_DEFAULT_LIMIT, 8);
        assertEqual(MEMORY_RETRIEVAL_MAX_LIMIT, 32);
        assertDeepEqual([...MEMORY_RETRIEVAL_SORTS], ['priority', 'newest', 'oldest', 'insertion']);
      },
    },
    {
      name: 'M2.3.1 §9.6/§9.19 gabungan: minConfidence/minImportance inklusif di batas nilai record',
      run() {
        const { w, r2, r3 } = fixture();
        // r2/r3 confidence tepat .4 & importance tepat .9 → lolos filter 0.4/0.9.
        assertIds(
          retrieveMemories(w, { ownerId: 'npc_000001', minConfidence: 0.4, minImportance: 0.9, sort: 'insertion' }),
          [r2, r3], 'batas inklusif tepat pada nilai record');
        assertEqual(
          retrieveMemories(w, { ownerId: 'npc_000001', minConfidence: 0.41, minImportance: 0.9 }).totalMatches, 0);
      },
    },
  ];
}
