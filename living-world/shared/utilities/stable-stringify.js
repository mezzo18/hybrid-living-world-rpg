// JSON kanonik: kunci objek selalu terurut sehingga representasi yang sama
// untuk data yang sama — syarat untuk hash deterministik & replay (§21).
//
// M0.1.2 §kontrak ketat — HANYA data JSON polos yang diterima:
// - null, string, boolean, angka finite, array rapat (dense), dan objek polos
//   (prototipe Object.prototype atau null).
// - DITOLAK eksplisit (tidak pernah diam-diam dibuang/dikoersi): undefined di mana
//   pun, NaN/±Infinity, BigInt, Symbol, Function, Date, Map, Set, RegExp, class
//   instance & prototipe kustom lain, referensi melingkar, array sparse, properti
//   tambahan pada array, kunci simbol, properti non-enumerable, dan properti
//   berg getter/setter (descriptor diperiksa; getter TIDAK PERNAH dipanggil).
// - Output selalu dapat di-parse sebagai JSON valid. Untuk data JSON polos biasa,
//   encoding tetap identik dengan M0.1.1 (kunci terurut, urutan array dipertahankan,
//   null diserialisasi apa adanya sehingga null !== undefined).
// Referensi bersama yang tidak melingkar (shared, bukan circular) tetap diizinkan.

function fail(message) {
  throw new TypeError('stableStringify: ' + message);
}

function isArrayIndexName(name) {
  return /^(0|[1-9]\d*)$/.test(name);
}

function serializeArray(value, ancestors) {
  if (Object.getOwnPropertySymbols(value).length > 0) {
    fail('kunci simbol pada array tidak didukung');
  }
  for (const name of Object.getOwnPropertyNames(value)) {
    if (name === 'length') continue;
    if (!isArrayIndexName(name)) fail('properti tambahan pada array tidak didukung: ' + name);
    if (Number(name) >= value.length) fail('indeks array di luar panjang (' + name + ') tidak didukung');
  }
  if (ancestors.has(value)) fail('referensi melingkar (circular) tidak didukung');
  ancestors.add(value);
  try {
    const parts = [];
    for (let i = 0; i < value.length; i++) {
      const desc = Object.getOwnPropertyDescriptor(value, String(i));
      if (!desc) fail('array sparse (lubang di indeks ' + i + ') tidak didukung');
      if (desc.get || desc.set) fail('getter/setter pada array[' + i + '] tidak didukung');
      if (!desc.enumerable) fail('elemen array non-enumerable di indeks ' + i + ' tidak didukung');
      parts.push(serialize(desc.value, ancestors));
    }
    return '[' + parts.join(',') + ']';
  } finally {
    ancestors.delete(value);
  }
}

function serializeObject(value, ancestors) {
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    const ctor = value.constructor && value.constructor.name ? value.constructor.name : 'bukan-objek-polos';
    fail('hanya objek polos (prototipe Object.prototype/null) yang didukung; ditemukan: ' + ctor + ' (Date/Map/Set/RegExp/class instance ditolak)');
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    fail('kunci simbol pada objek tidak didukung');
  }
  if (ancestors.has(value)) fail('referensi melingkar (circular) tidak didukung');
  ancestors.add(value);
  try {
    const entries = [];
    for (const key of Reflect.ownKeys(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, key);
      if (!desc) continue;
      if (desc.get || desc.set) fail('getter/setter pada properti "' + String(key) + '" tidak didukung');
      if (!desc.enumerable) fail('properti non-enumerable "' + String(key) + '" tidak didukung');
      entries.push([key, desc.value]);
    }
    entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return '{' + entries.map(([k, v]) => JSON.stringify(k) + ':' + serialize(v, ancestors)).join(',') + '}';
  } finally {
    ancestors.delete(value);
  }
}

function serialize(value, ancestors) {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'number') {
    if (!Number.isFinite(value)) fail('angka tidak finite tidak didukung');
    return JSON.stringify(value);
  }
  if (t === 'string' || t === 'boolean') return JSON.stringify(value);
  if (t !== 'object') fail('tipe tidak didukung: ' + t);
  if (Array.isArray(value)) return serializeArray(value, ancestors);
  return serializeObject(value, ancestors);
}

export function stableStringify(value) {
  return serialize(value, new Set());
}

/** Deep clone lewat representasi kanonik. Hanya untuk data JSON polos (seluruh state dunia). */
export function canonicalClone(value) {
  return JSON.parse(serialize(value, new Set()));
}
