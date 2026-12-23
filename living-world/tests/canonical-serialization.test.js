// M0.1.2 Fase C — Strict Canonical Serialization acceptance tests.
// Hanya JSON polos murni yang diterima; nilai eksotis DITOLAK eksplisit,
// tidak pernah diam-diam menjadi {} / dibuang / dikoersi.
import { stableStringify, canonicalClone } from '../shared/utilities/stable-stringify.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

export function getCanonicalSerializationTests() {
  return [
    {
      name: 'JSON polos: kunci terurut (urutan input tidak berpengaruh), output valid JSON, clone mendalam',
      run() {
        const a = stableStringify({ b: 1, a: { d: 4, c: [3, null, true, 'teks'] } });
        const b = stableStringify({ a: { c: [3, null, true, 'teks'], d: 4 }, b: 1 });
        assertEqual(a, b);
        assertDeepEqual(JSON.parse(a), { a: { c: [3, null, true, 'teks'], d: 4 }, b: 1 });
        const original = { x: { y: [1, 2] } };
        const clone = canonicalClone(original);
        clone.x.y.push(99);
        assertDeepEqual(original, { x: { y: [1, 2] } }, 'clone harus independen dari aslinya');
      },
    },
    {
      name: 'undefined DITOLAK di mana pun (top-level, properti objek, elemen array) — tidak dibuang diam-diam',
      run() {
        assertThrows(() => stableStringify(undefined), 'tidak didukung');
        assertThrows(() => stableStringify({ a: undefined }), 'tidak didukung');
        assertThrows(() => stableStringify([1, undefined, 3]), 'undefined');
        assertThrows(() => canonicalClone({ a: { b: undefined } }));
      },
    },
    {
      name: 'angka non-finite, BigInt, Symbol, Function DITOLAK',
      run() {
        assertThrows(() => stableStringify(NaN), 'finite');
        assertThrows(() => stableStringify(Infinity), 'finite');
        assertThrows(() => stableStringify({ v: -Infinity }), 'finite');
        assertThrows(() => stableStringify(10n), 'bigint');
        assertThrows(() => stableStringify(Symbol('s')), 'symbol');
        assertThrows(() => stableStringify(() => 1), 'function');
      },
    },
    {
      name: 'Date / Map / Set / RegExp DITOLAK (bukan menjadi "{}")',
      run() {
        assertThrows(() => stableStringify(new Date(0)), 'objek polos');
        assertThrows(() => stableStringify(new Map([['a', 1]])), 'objek polos');
        assertThrows(() => stableStringify(new Set([1])), 'objek polos');
        assertThrows(() => stableStringify(/abc/), 'objek polos');
        assertThrows(() => stableStringify({ saat: new Date(0) }), 'objek polos');
      },
    },
    {
      name: 'class instance & prototipe kustom DITOLAK; objek null-prototype polos DITERIMA',
      run() {
        class Foo { constructor() { this.a = 1; } }
        assertThrows(() => stableStringify(new Foo()), 'objek polos');
        const custom = Object.create({ inherited: 1 });
        custom.a = 1;
        assertThrows(() => stableStringify(custom), 'objek polos');
        const nullProto = Object.create(null);
        nullProto.a = 1;
        nullProto.b = [true];
        assertEqual(stableStringify(nullProto), '{"a":1,"b":[true]}');
      },
    },
    {
      name: 'referensi melingkar DITOLAK (objek maupun array); referensi bersama non-melingkar SAH',
      run() {
        const circ = { nama: 'lingkar' };
        circ.self = circ;
        assertThrows(() => stableStringify(circ), 'melingkar');
        const circArr = [1];
        circArr.push(circArr);
        assertThrows(() => stableStringify(circArr), 'melingkar');
        const shared = { x: 1 };
        assertEqual(stableStringify({ a: shared, b: shared }), '{"a":{"x":1},"b":{"x":1}}');
      },
    },
    {
      name: 'array sparse DITOLAK (bukan menghasilkan JSON tidak valid "[1,,3]")',
      run() {
        const sparse = [1, , 3];
        assertThrows(() => stableStringify(sparse), 'sparse');
      },
    },
    {
      name: 'properti tambahan pada array & kunci simbol DITOLAK (tidak dibuang diam-diam)',
      run() {
        const arr = [1, 2];
        arr.extra = 'x';
        assertThrows(() => stableStringify(arr), 'tambahan');
        assertThrows(() => stableStringify({ a: 1, [Symbol('s')]: 2 }), 'simbol');
        const arrSym = [1];
        arrSym[Symbol('s')] = 2;
        assertThrows(() => stableStringify(arrSym), 'simbol');
      },
    },
    {
      name: 'getter TIDAK PERNAH dipanggil — ditolak lewat pemeriksaan descriptor',
      run() {
        let calls = 0;
        const obj = {};
        Object.defineProperty(obj, 'g', { enumerable: true, get() { calls++; return 1; } });
        assertThrows(() => stableStringify(obj), 'getter');
        assertEqual(calls, 0, 'getter tidak boleh pernah dieksekusi');
        const arr = [1];
        Object.defineProperty(arr, '0', { enumerable: true, get() { calls++; return 9; } });
        assertThrows(() => stableStringify(arr), 'getter');
        assertEqual(calls, 0);
      },
    },
    {
      name: 'properti non-enumerable DITOLAK (ambigu, bukan diam-diam disembunyikan)',
      run() {
        const obj = { terlihat: 1 };
        Object.defineProperty(obj, 'tersembunyi', { value: 2, enumerable: false });
        assertThrows(() => stableStringify(obj), 'non-enumerable');
      },
    },
    {
      name: 'null tetap null (≠ undefined), escaping string & angka persis seperti JSON.stringify',
      run() {
        assertEqual(stableStringify(null), 'null');
        assertEqual(stableStringify({ a: null, b: 'teks "kutip"\nbaris' }), JSON.stringify({ a: null, b: 'teks "kutip"\nbaris' }));
        assertEqual(stableStringify([0, -0, 1.5, 1e21]), '[0,0,1.5,1e+21]');
        assertDeepEqual(canonicalClone({ a: null }), { a: null });
      },
    },
  ];
}
