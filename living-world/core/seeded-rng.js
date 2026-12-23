// Seeded RNG deterministik (Blueprint §21): DILARANG memakai Math.random() di
// logika simulasi. Seed + urutan panggilan yang sama = urutan angka yang sama,
// sehingga replay menghasilkan dunia yang identik.
//
// Algoritma: mulberry32. Seed string di-hash (FNV-1a) menjadi state awal uint32.

function hashSeedString(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function hashSeed(seed) {
  if (typeof seed === 'number') {
    if (!Number.isFinite(seed)) throw new TypeError('SeededRNG: seed angka harus finite');
    return Math.trunc(seed) >>> 0;
  }
  return hashSeedString(String(seed));
}

export class SeededRNG {
  /**
   * @param {number|string} seed seed awal (disimpan sebagai string kanonik)
   */
  constructor(seed = 1) {
    this._seedLabel = String(seed);
    this._state = (hashSeed(seed) || 0x9e3779b9) | 0;
    this._calls = 0;
  }

  nextUint32() {
    this._calls++;
    let t = (this._state = (this._state + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  }

  /** Float dalam [0, 1). */
  nextFloat() {
    return this.nextUint32() / 4294967296;
  }

  /** Integer dalam [minInclusive, maxExclusive). */
  nextInt(minInclusive, maxExclusive) {
    if (!Number.isInteger(minInclusive) || !Number.isInteger(maxExclusive) || maxExclusive <= minInclusive) {
      throw new RangeError('SeededRNG.nextInt: rentang tidak valid');
    }
    return minInclusive + Math.floor(this.nextFloat() * (maxExclusive - minInclusive));
  }

  pick(array) {
    if (!Array.isArray(array) || array.length === 0) {
      throw new RangeError('SeededRNG.pick: array kosong');
    }
    return array[this.nextInt(0, array.length)];
  }

  /**
   * RNG turunan deterministik untuk satu label (mis. per-NPC, per-sistem).
   * Hasil fork bergantung pada posisi stream induk saat fork dipanggil —
   * yang posisinya sendiri deterministik dalam satu urutan operasi.
   */
  fork(label) {
    return new SeededRNG(this._seedLabel + '#' + String(label) + '#' + this._calls);
  }

  /** State yang dapat disimpan ke snapshot agar stream RNG berlanjut persis. */
  getState() {
    return { seed: this._seedLabel, state: this._state >>> 0, calls: this._calls };
  }

  /**
   * M0.1.2 §ketat: validasi SELURUH input dulu (tanpa koersi apa pun), baru commit.
   * seed wajib string tidak kosong atau angka finite; state wajib integer uint32
   * (0..4294967295); calls wajib integer >= 0. Input tidak valid → throw dan state
   * RNG sebelumnya TIDAK berubah sama sekali (atomik). Nilai invalid tidak pernah
   * diam-diam menjadi 0 / seed kosong.
   */
  setState(state) {
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      throw new TypeError('SeededRNG.setState: state harus berupa objek');
    }
    // --- VALIDATE + PREPARE (belum menyentuh field instance) ---
    let seedLabel;
    if (typeof state.seed === 'string' && state.seed.length > 0) {
      seedLabel = state.seed;
    } else if (typeof state.seed === 'number' && Number.isFinite(state.seed)) {
      seedLabel = String(state.seed);
    } else {
      throw new TypeError('SeededRNG.setState: seed harus string tidak kosong atau angka finite');
    }
    if (!Number.isInteger(state.state) || state.state < 0 || state.state > 4294967295) {
      throw new TypeError('SeededRNG.setState: state harus integer uint32 (0..4294967295)');
    }
    if (!Number.isInteger(state.calls) || state.calls < 0) {
      throw new TypeError('SeededRNG.setState: calls harus integer >= 0');
    }
    const preparedState = state.state | 0;
    const preparedCalls = state.calls;
    // --- COMMIT (semua nilai sudah valid) ---
    this._seedLabel = seedLabel;
    this._state = preparedState;
    this._calls = preparedCalls;
    return this;
  }

  static fromState(state) {
    // setState yang ketat melakukan validasi penuh; instance dummy tidak pernah
    // lolos bila state tidak valid.
    return new SeededRNG(1).setState(state);
  }

  get seedLabel() { return this._seedLabel; }
  get calls() { return this._calls; }
}
