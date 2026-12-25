// System Registry (Blueprint v1.4 §74.2): bootstrap manifest, topological
// execution order deterministik (Kahn + ready queue code-point), assertion
// read/write, dan hash registry kanonik. Registry adalah enforcement
// arsitektural di dalam proses (deteksi bug kontrak), bukan sandbox
// keamanan terhadap kode JavaScript hostile (§74.3).
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { computeHash } from '../shared/utilities/hash.js';
import {
  KNOWN_SYSTEM_IDS,
  DOMAIN_OWNERSHIP_V2,
  validateSystemManifest,
  createDefaultSystemManifests,
} from '../shared/contracts/system-manifest.js';

export class SystemRegistryError extends Error {
  constructor(code, message) {
    super(code + ': ' + message);
    this.name = 'SystemRegistryError';
    this.code = code;
  }
}

function fail(code, message) {
  throw new SystemRegistryError(code, message);
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Urutan code-point biasa (bukan localeCompare). */
function cmpAsc(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sortedStrings(arr) {
  return [...arr].sort(cmpAsc);
}

/** Normalisasi manifest tersimpan: array string terurut code-point (§74.1). */
function normalizeManifest(manifest) {
  const clone = canonicalClone(manifest);
  for (const field of ['owns', 'reads', 'dependsOn', 'publishes', 'consumes']) {
    clone[field] = sortedStrings(clone[field]);
  }
  return clone;
}

function manifestHashOf(normalized) {
  return computeHash(stableStringify(normalized));
}

/**
 * DFS deterministik untuk cycle path: mulai dari node terkecil yang tersisa,
 * neighbor (dependsOn) diurutkan lexical ascending. Mengembalikan path
 * [A, B, ..., A] atau subset cycle yang ditemukan.
 */
function findCyclePath(remaining, manifestsById) {
  const nodes = sortedStrings([...remaining]);
  const state = new Map(); // 0=belum, 1=di-stack, 2=selesai
  const stack = [];
  let cycle = null;
  const visit = node => {
    if (cycle) return;
    state.set(node, 1);
    stack.push(node);
    const neighbors = sortedStrings(
      (manifestsById.get(node).dependsOn || []).filter(d => remaining.has(d)),
    );
    for (const next of neighbors) {
      if (cycle) return;
      const s = state.get(next) || 0;
      if (s === 1) {
        cycle = [...stack.slice(stack.indexOf(next)), next];
        return;
      }
      if (s === 0) visit(next);
    }
    stack.pop();
    state.set(node, 2);
  };
  for (const node of nodes) {
    if (cycle) break;
    if ((state.get(node) || 0) === 0) visit(node);
  }
  return cycle || nodes;
}

export class SystemRegistry {
  /**
   * @param {Object} [options]
   * @param {Object[]} [options.manifests] manifest awal (default: manifest
   *   bootstrap §74.4 untuk seluruh sistem dikenal). [] = registry kosong.
   * @param {Object} [options.domainOwners] peta domain->owner eksplisit
   *   (default DOMAIN_OWNERSHIP_V2) untuk deteksi OWNERSHIP_COLLISION.
   * @param {string[]|null} [options.knownEventTypes] bila diberikan, event
   *   publishes di luar daftar ditolak (EVENT_PUBLISH_NOT_DECLARED).
   */
  constructor({ manifests = undefined, domainOwners = undefined, knownEventTypes = null } = {}) {
    this._manifests = new Map();
    this._domainOwners = { ...(domainOwners || DOMAIN_OWNERSHIP_V2) };
    this._knownEventTypes = knownEventTypes;
    const initial = manifests === undefined ? createDefaultSystemManifests() : manifests;
    for (const manifest of initial) this.register(manifest);
  }

  _validate(manifest) {
    const check = validateSystemManifest(manifest, { knownEventTypes: this._knownEventTypes });
    if (!check.valid) {
      const first = check.errors[0];
      fail(first.code, first.path + ' tidak valid (' + first.expected + ')'
        + (check.errors.length > 1 ? '; + ' + (check.errors.length - 1) + ' error lain' : ''));
    }
  }

  _checkOwnershipCollisions(normalized) {
    for (const domainId of normalized.owns) {
      const declaredOwner = this._domainOwners[domainId];
      if (declaredOwner && declaredOwner !== normalized.systemId) {
        fail('OWNERSHIP_COLLISION', 'domain ' + domainId + ' dimiliki ' + declaredOwner
          + ', bukan ' + normalized.systemId);
      }
      for (const other of this._manifests.values()) {
        if (other.systemId !== normalized.systemId && other.owns.includes(domainId)) {
          fail('OWNERSHIP_COLLISION', 'domain ' + domainId + ' sudah dimiliki ' + other.systemId);
        }
      }
    }
  }

  /**
   * Daftarkan satu manifest. Duplikat SELALU gagal (SYSTEM_DUPLICATE);
   * gunakan registerIfSame untuk pengulangan identik yang disengaja.
   * @returns {{ok:true, systemId:string, manifestHash:string}}
   */
  register(manifest) {
    this._validate(manifest);
    if (this._manifests.has(manifest.systemId)) {
      fail('SYSTEM_DUPLICATE', 'sistem sudah terdaftar: ' + manifest.systemId
        + ' (registerIfSame hanya untuk manifest kanonik-identik)');
    }
    const normalized = normalizeManifest(manifest);
    this._checkOwnershipCollisions(normalized);
    this._manifests.set(normalized.systemId, normalized);
    return { ok: true, systemId: normalized.systemId, manifestHash: manifestHashOf(normalized) };
  }

  /**
   * Seperti register, tetapi pengulangan manifest kanonik-identik
   * mengembalikan hasil registrasi lama (idempotent bootstrap).
   */
  registerIfSame(manifest) {
    this._validate(manifest);
    const existing = this._manifests.get(manifest.systemId);
    if (existing) {
      const normalized = normalizeManifest(manifest);
      if (stableStringify(existing) === stableStringify(normalized)) {
        return { ok: true, systemId: existing.systemId, manifestHash: manifestHashOf(existing) };
      }
      fail('SYSTEM_DUPLICATE', 'sistem sudah terdaftar dengan manifest berbeda: ' + manifest.systemId);
    }
    return this.register(manifest);
  }

  /** Clone manifest terdaftar, atau null bila tak dikenal. */
  getManifest(systemId) {
    const manifest = this._manifests.get(systemId);
    return manifest ? canonicalClone(manifest) : null;
  }

  /**
   * Koreksi audit Pegi Tahap A: pemilik domain menurut manifest terdaftar
   * (reverse lookup owns). Dipakai runtime untuk MENENTUKAN writerSystemId
   * patch — writer tidak bebas dipilih handler. Null bila tak ada pemilik.
   */
  getDomainOwner(domainId) {
    for (const systemId of sortedStrings([...this._manifests.keys()])) {
      if (this._manifests.get(systemId).owns.includes(domainId)) return systemId;
    }
    return null;
  }

  hasSystem(systemId) {
    return this._manifests.has(systemId);
  }

  /** Daftar systemId terdaftar terurut code-point. */
  listSystemIds() {
    return sortedStrings([...this._manifests.keys()]);
  }

  /** Hash kanonik seluruh registry (manifest terurut systemId). */
  getManifestHash() {
    const all = this.listSystemIds().map(id => this._manifests.get(id));
    return computeHash(stableStringify({ manifests: all }));
  }

  /**
   * Urutan eksekusi topologis deterministik (Kahn; ready queue selalu
   * code-point ascending systemId, bukan urutan registrasi) untuk subset
   * systemIds (default: semua terdaftar). Dependency di luar subset
   * diabaikan untuk urutan subset (node tetap harus terdaftar).
   * @throws SystemRegistryError SYSTEM_UNKNOWN / SYSTEM_DEPENDENCY_CYCLE
   */
  resolveExecutionOrder(systemIds = undefined) {
    const result = this.validateDependencyGraph(systemIds);
    if (!result.valid) {
      if (result.cycle) {
        fail('SYSTEM_DEPENDENCY_CYCLE', 'siklus dependency: ' + result.cycle.join(' -> '));
      }
      fail('SYSTEM_DEPENDENCY_UNKNOWN', 'dependency tidak dikenal pada graph');
    }
    return result.order;
  }

  /**
   * Validasi graph tanpa throw: {valid, order} atau {valid:false, order,
   * cycle?}. systemIds opsional membatasi node yang dievaluasi.
   */
  validateDependencyGraph(systemIds = undefined) {
    const nodes = systemIds === undefined
      ? new Set(this._manifests.keys())
      : new Set(systemIds);
    for (const id of nodes) {
      if (!this._manifests.has(id)) {
        fail('SYSTEM_UNKNOWN', 'sistem tidak terdaftar: ' + id);
      }
    }
    const indegree = new Map();
    const dependents = new Map();
    for (const id of nodes) { indegree.set(id, 0); dependents.set(id, []); }
    for (const id of nodes) {
      for (const dep of this._manifests.get(id).dependsOn) {
        if (!nodes.has(dep)) continue;
        indegree.set(id, indegree.get(id) + 1);
        dependents.get(dep).push(id);
      }
    }
    // Kahn dengan ready queue terurut code-point (insertion-sort sederhana;
    // jumlah sistem kecil dan determinisme lebih penting daripada heap).
    const ready = sortedStrings([...nodes].filter(id => indegree.get(id) === 0));
    const order = [];
    while (ready.length > 0) {
      const next = ready.shift();
      order.push(next);
      for (const dependent of sortedStrings(dependents.get(next))) {
        indegree.set(dependent, indegree.get(dependent) - 1);
        if (indegree.get(dependent) === 0) {
          let i = 0;
          while (i < ready.length && ready[i] < dependent) i++;
          ready.splice(i, 0, dependent);
        }
      }
    }
    if (order.length === nodes.size) return { valid: true, order };
    const remaining = new Set([...nodes].filter(id => !order.includes(id)));
    return { valid: false, order, cycle: findCyclePath(remaining, this._manifests) };
  }

  /** Assert sistem terdaftar dan domain tercantum pada manifest.reads. */
  assertCanRead(systemId, domainId) {
    const manifest = this._manifests.get(systemId);
    if (!manifest) fail('SYSTEM_UNKNOWN', 'sistem tidak terdaftar: ' + systemId);
    if (!manifest.reads.includes(domainId)) {
      fail('SYSTEM_READ_NOT_DECLARED', systemId + ' tidak mendeklarasikan read ' + domainId);
    }
  }

  /**
   * Assert sistem memiliki domain (manifest.owns) dan — bila txContext
   * diberikan — domain tercantum pada declaredWriteSet-nya.
   */
  assertCanWrite(systemId, domainId, txContext = undefined) {
    const manifest = this._manifests.get(systemId);
    if (!manifest) fail('SYSTEM_UNKNOWN', 'sistem tidak terdaftar: ' + systemId);
    if (!manifest.owns.includes(domainId)) {
      fail('SYSTEM_WRITE_NOT_OWNED', systemId + ' bukan pemilik domain ' + domainId);
    }
    if (txContext !== undefined && txContext !== null) {
      const declared = txContext.declaredWriteSet || [];
      if (!declared.includes(domainId)) {
        fail('WRITE_SET_MISMATCH', 'domain ' + domainId
          + ' tidak tercantum pada declaredWriteSet transaksi ' + String(txContext.transactionId));
      }
    }
  }
}

/**
 * Buat registry dari opsi (§74.2). Tanpa manifests → bootstrap default
 * §74.4; dengan manifests: [] → registry kosong untuk fixture tes.
 */
export function createSystemRegistry(options = {}) {
  if (!isPlainObject(options)) {
    throw new TypeError('createSystemRegistry: options wajib berupa objek');
  }
  return new SystemRegistry(options);
}

export { KNOWN_SYSTEM_IDS };
