// M0.1.2 Fase D — RNG State Strictness acceptance tests.
// setState: validasi penuh dulu, tanpa koersi; gagal = state RNG sebelumnya utuh.
import { SeededRNG } from '../core/seeded-rng.js';
import { assertDeepEqual, assertEqual, assertThrows } from './assert.js';

/** Coba setState tidak valid; pastikan throw DAN state RNG tidak berubah sama sekali. */
function assertAtomicRejection(rng, badState, messagePart) {
  const before = rng.getState();
  assertThrows(() => rng.setState(badState), messagePart);
  assertDeepEqual(rng.getState(), before, 'state RNG harus utuh setelah setState ditolak: ' + JSON.stringify(badState));
}

export function getRngStateTests() {
  return [
    {
      name: 'setState valid (hasil getState) diterima dan stream berlanjut persis',
      run() {
        const r = new SeededRNG(2024);
        for (let i = 0; i < 5; i++) r.nextFloat();
        const saved = r.getState();
        const expected = [r.nextFloat(), r.nextFloat(), r.nextFloat()];
        const restored = new SeededRNG(999).setState(JSON.parse(JSON.stringify(saved)));
        assertDeepEqual([restored.nextFloat(), restored.nextFloat(), restored.nextFloat()], expected);
        assertDeepEqual(restored.getState(), r.getState());
      },
    },
    {
      name: 'state negatif / overflow uint32 / float / string DITOLAK secara atomik (tanpa koersi ke uint32)',
      run() {
        const r = new SeededRNG(7);
        r.nextFloat();
        assertAtomicRejection(r, { seed: '7', state: -1, calls: 1 }, 'state');
        assertAtomicRejection(r, { seed: '7', state: 4294967296, calls: 1 }, 'state');
        assertAtomicRejection(r, { seed: '7', state: 1.5, calls: 1 }, 'state');
        assertAtomicRejection(r, { seed: '7', state: '123', calls: 1 }, 'state');
        assertAtomicRejection(r, { seed: '7', calls: 1 }, 'state');
      },
    },
    {
      name: 'calls negatif / float / string / absen DITOLAK secara atomik (bukan menjadi 0)',
      run() {
        const r = new SeededRNG(7);
        r.nextFloat();
        assertAtomicRejection(r, { seed: '7', state: 5, calls: -1 }, 'calls');
        assertAtomicRejection(r, { seed: '7', state: 5, calls: 2.5 }, 'calls');
        assertAtomicRejection(r, { seed: '7', state: 5, calls: '2' }, 'calls');
        assertAtomicRejection(r, { seed: '7', state: 5 }, 'calls');
      },
    },
    {
      name: 'seed kosong / absen / objek / boolean / null DITOLAK secara atomik (bukan menjadi "")',
      run() {
        const r = new SeededRNG(7);
        r.nextFloat();
        assertAtomicRejection(r, { seed: '', state: 5, calls: 1 }, 'seed');
        assertAtomicRejection(r, { state: 5, calls: 1 }, 'seed');
        assertAtomicRejection(r, { seed: {}, state: 5, calls: 1 }, 'seed');
        assertAtomicRejection(r, { seed: true, state: 5, calls: 1 }, 'seed');
        assertAtomicRejection(r, { seed: null, state: 5, calls: 1 }, 'seed');
      },
    },
    {
      name: 'argumen setState bukan objek polos (null/array/string/angka) DITOLAK',
      run() {
        const r = new SeededRNG(7);
        assertAtomicRejection(r, null, 'objek');
        assertAtomicRejection(r, [1, 2, 3], 'objek');
        assertAtomicRejection(r, 'bukan-objek', 'objek');
        assertAtomicRejection(r, 42, 'objek');
      },
    },
    {
      name: 'setState gagal beruntun: stream RNG berikutnya tidak bergeser sama sekali',
      run() {
        const r = new SeededRNG(99);
        r.nextFloat(); r.nextFloat();
        const reference = new SeededRNG(99);
        reference.nextFloat(); reference.nextFloat();
        assertThrows(() => r.setState({ seed: '', state: -1.5, calls: 2.5 }));
        assertThrows(() => r.setState({ seed: 'x', state: 9999999999, calls: -3 }));
        assertEqual(r.nextFloat(), reference.nextFloat(), 'draw berikutnya harus sama dengan referensi tanpa gangguan');
        assertDeepEqual(r.getState(), reference.getState());
      },
    },
    {
      name: 'nilai batas valid DITERIMA: state 0 & 4294967295, calls 0, seed angka finite (label kanonik string)',
      run() {
        const r = new SeededRNG(1);
        r.setState({ seed: 12345, state: 0, calls: 0 });
        assertDeepEqual(r.getState(), { seed: '12345', state: 0, calls: 0 });
        r.setState({ seed: 'label', state: 4294967295, calls: 0 });
        assertDeepEqual(r.getState(), { seed: 'label', state: 4294967295, calls: 0 });
        // fromState valid tetap kompatibel; fromState tidak valid throw.
        const restored = SeededRNG.fromState({ seed: 'label', state: 4294967295, calls: 0 });
        assertDeepEqual(restored.getState(), r.getState());
        assertThrows(() => SeededRNG.fromState({ seed: '', state: 0, calls: 0 }), 'seed');
        assertThrows(() => SeededRNG.fromState(null), 'objek');
      },
    },
  ];
}
