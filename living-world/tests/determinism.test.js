// Tes determinism & restore-and-continue — Blueprint §21 (wajib):
// seed + konfigurasi + urutan operasi yang sama ⇒ hasil engine yang sama persis,
// termasuk restore-and-continue dari snapshot di tengah jalan (M0.1.2:
// ini bukan true event replay — lihat core/event-replay.js).
import { WorldManager } from '../core/world-manager.js';
import { SeededRNG } from '../core/seeded-rng.js';
import { stableStringify } from '../shared/utilities/stable-stringify.js';
import { assert, assertDeepEqual, assertEqual, assertNotDeepEqual } from './assert.js';

function runStandardScript(seed) {
  const m = new WorldManager({ worldId: 'living-village-01', seed });
  m.advanceMinutes(60);
  m.advanceHours(5);
  m.advanceDays(3);
  m.advanceMinutes(90);
  m.advanceDays(27); // total masa simulasi ±30 hari dalam 5 langkah event
  return m;
}

export function getDeterminismTests() {
  return [
    {
      name: 'dua run identik: seed & urutan operasi sama → state, eventLog, dan hash sama persis',
      run() {
        const a = runStandardScript(12345);
        const b = runStandardScript(12345);
        assertDeepEqual(a.getState(), b.getState());
        assertEqual(stableStringify(a.getState()), stableStringify(b.getState()));
        assertEqual(a.hash(), b.hash());
        assertEqual(a.getState().currentTime.tick, 60 + 300 + 3 * 1440 + 90 + 27 * 1440);
      },
    },
    {
      name: 'restore-and-continue dari snapshot tengah jalan menghasilkan akhir yang sama dengan run penuh',
      run() {
        // Jalur A: jalan terus sampai akhir.
        const a = runStandardScript(777);
        // Jalur B: jalan setengah, snapshot, pulihkan, lanjutkan sisa langkah yang sama.
        const b = new WorldManager({ worldId: 'living-village-01', seed: 777 });
        b.advanceMinutes(60);
        b.advanceHours(5);
        const midSnap = JSON.parse(JSON.stringify(b.snapshot()));
        const resumed = WorldManager.restore(midSnap);
        resumed.advanceDays(3);
        resumed.advanceMinutes(90);
        resumed.advanceDays(27);
        assertDeepEqual(resumed.getState(), a.getState());
        assertEqual(resumed.hash(), a.hash());
      },
    },
    {
      name: 'seed berbeda → hash dunia berbeda (seed ikut tercatat di state)',
      run() {
        const a = runStandardScript(1);
        const b = runStandardScript(2);
        assertNotDeepEqual(a.getState(), b.getState(), 'seed berbeda harus menghasilkan state berbeda');
        assert(a.hash() !== b.hash(), 'hash seed berbeda harus berbeda');
      },
    },
    {
      name: 'SeededRNG: seed sama → 100 float pertama identik; seed beda → urutan berbeda',
      run() {
        const r1 = new SeededRNG(42);
        const r2 = new SeededRNG(42);
        const seq1 = Array.from({ length: 100 }, () => r1.nextFloat());
        const seq2 = Array.from({ length: 100 }, () => r2.nextFloat());
        assertDeepEqual(seq1, seq2);
        assert(seq1.every(x => x >= 0 && x < 1), 'semua float harus dalam [0,1)');
        const r3 = new SeededRNG(43);
        const seq3 = Array.from({ length: 100 }, () => r3.nextFloat());
        assertNotDeepEqual(seq1, seq3, 'seed beda harus menghasilkan urutan beda');
      },
    },
    {
      name: 'SeededRNG: seed string sama perilakunya dengan seed string yang sama persis',
      run() {
        const a = new SeededRNG('living-village');
        const b = new SeededRNG('living-village');
        for (let i = 0; i < 20; i++) assertEqual(a.nextUint32(), b.nextUint32(), 'uint32 ke-' + i + ' harus sama');
      },
    },
    {
      name: 'SeededRNG: getState/setState melanjutkan stream persis di titik yang sama',
      run() {
        const r = new SeededRNG(2024);
        for (let i = 0; i < 10; i++) r.nextFloat();
        const saved = r.getState();
        const expected = Array.from({ length: 10 }, () => r.nextFloat());
        const restored = SeededRNG.fromState(JSON.parse(JSON.stringify(saved)));
        const actual = Array.from({ length: 10 }, () => restored.nextFloat());
        assertDeepEqual(actual, expected);
        assertEqual(restored.getState().calls, r.getState().calls);
      },
    },
    {
      name: 'SeededRNG: fork deterministik untuk posisi stream yang sama; pick & nextInt dalam rentang',
      run() {
        const a = new SeededRNG('desa');
        const b = new SeededRNG('desa');
        a.nextFloat(); b.nextFloat();
        const fa = a.fork('npc-001');
        const fb = b.fork('npc-001');
        for (let i = 0; i < 10; i++) assertEqual(fa.nextFloat(), fb.nextFloat(), 'fork ke-' + i + ' harus sama');
        const items = ['rumah', 'pasar', 'ladang', 'toko'];
        const picksA = Array.from({ length: 20 }, () => a.pick(items));
        const picksB = Array.from({ length: 20 }, () => b.pick(items));
        assertDeepEqual(picksA, picksB);
        assert(picksA.every(x => items.includes(x)));
        for (let i = 0; i < 50; i++) {
          const v = a.nextInt(2, 5);
          assert(Number.isInteger(v) && v >= 2 && v < 5, 'nextInt harus dalam [2,5): ' + v);
        }
      },
    },
    {
      name: 'snapshot manager ikut menyimpan posisi RNG (stream berlanjut identik setelah restore)',
      run() {
        const m = new WorldManager({ seed: 314 });
        m.rng.nextFloat(); m.rng.nextFloat();
        const snap = JSON.parse(JSON.stringify(m.snapshot())); // posisi RNG saat ini (2 panggilan)
        const expected = m.rng.nextFloat();                    // panggilan ke-3 di manager asal
        const restored = WorldManager.restore(snap);
        assertEqual(restored.rng.nextFloat(), expected);
      },
    },
  ];
}
