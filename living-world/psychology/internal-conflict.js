// Internal conflict (Blueprint v1.4 §78.3, batch B5): deteksi konflik
// motivasional dari registry incompatibility terdaftar. Pair
// memenuhi syarat bila targetRef sama (non-null) ATAU conflictGroup
// motiveType sama, DAN bobot > 0 terdaftar. Tension integer floor:
// min(100000, Σ floor(min(strengthA,strengthB) * weight / 100000)).
// Urutan pair dengan motive ID ascending (independen urutan sisip).
// Resolusi hanya dari keputusan eksplisit/action result atau
// expiry — modul ini tidak memilih aksi.
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';

export const INTERNAL_CONFLICT_STATUSES = Object.freeze(['active', 'resolved']);
export const INTERNAL_CONFLICT_FIELDS = Object.freeze([
  'id', 'characterId', 'motiveIds', 'tensionMilli', 'status',
  'createdTick', 'updatedTick', 'resolutionId',
]);
export const INCOMPATIBILITY_FIELDS = Object.freeze(['motiveTypeA', 'motiveTypeB', 'weightMilli']);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}
function codedError(code, message) {
  const err = new Error(code + ': ' + message);
  err.code = code;
  return err;
}
function err(errors, path, expected, actual) {
  errors.push({ path, expected, actual });
}

/** Validasi InternalConflict tertutup (§78.2). */
export function validateInternalConflict(conflict, path = 'internalConflict') {
  const errors = [];
  if (!isPlainObject(conflict)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: conflict === null ? 'null' : typeof conflict }] };
  }
  for (const key of Object.keys(conflict)) {
    if (!INTERNAL_CONFLICT_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of INTERNAL_CONFLICT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(conflict, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(conflict.id)) err(errors, path + '.id', 'string tidak kosong', conflict.id);
  if (!isNonEmptyString(conflict.characterId)) err(errors, path + '.characterId', 'string tidak kosong', conflict.characterId);
  if (!Array.isArray(conflict.motiveIds) || conflict.motiveIds.length < 2
    || conflict.motiveIds.some(id => !isNonEmptyString(id))
    || new Set(conflict.motiveIds).size !== conflict.motiveIds.length) {
    err(errors, path + '.motiveIds', 'array >= 2 ID unik', conflict.motiveIds);
  } else if (stableStringify([...conflict.motiveIds].sort()) !== stableStringify(conflict.motiveIds)) {
    err(errors, path + '.motiveIds', 'terurut canonical ascending', conflict.motiveIds);
  }
  if (!Number.isSafeInteger(conflict.tensionMilli) || conflict.tensionMilli < 0 || conflict.tensionMilli > 100000) {
    err(errors, path + '.tensionMilli', 'integer 0..100000', conflict.tensionMilli);
  }
  if (!INTERNAL_CONFLICT_STATUSES.includes(conflict.status)) {
    err(errors, path + '.status', INTERNAL_CONFLICT_STATUSES.join('|'), conflict.status);
  }
  if (!Number.isSafeInteger(conflict.createdTick) || conflict.createdTick < 0) {
    err(errors, path + '.createdTick', 'integer >= 0', conflict.createdTick);
  }
  if (!Number.isSafeInteger(conflict.updatedTick) || conflict.updatedTick < (conflict.createdTick ?? 0)) {
    err(errors, path + '.updatedTick', 'integer >= createdTick', conflict.updatedTick);
  }
  if (conflict.status === 'resolved' && !isNonEmptyString(conflict.resolutionId)) {
    err(errors, path + '.resolutionId', 'string tidak kosong bila resolved', conflict.resolutionId);
  }
  if (conflict.status === 'active' && conflict.resolutionId !== null) {
    err(errors, path + '.resolutionId', 'null bila active', conflict.resolutionId);
  }
  return { valid: errors.length === 0, errors };
}

/** ID konflik deterministik dari (characterId, motiveIds terurut, createdTick). */
export function createInternalConflictId(characterId, motiveIds, createdTick) {
  if (!isNonEmptyString(characterId)) throw new TypeError('createInternalConflictId: characterId wajib string tidak kosong');
  if (!Array.isArray(motiveIds) || motiveIds.length < 2 || motiveIds.some(id => !isNonEmptyString(id))) {
    throw new TypeError('createInternalConflictId: motiveIds wajib array >= 2 string');
  }
  if (!Number.isSafeInteger(createdTick) || createdTick < 0) {
    throw new RangeError('createInternalConflictId: createdTick wajib integer >= 0');
  }
  return 'cnf_' + hashString53(stableStringify([characterId, [...motiveIds].sort(), createdTick]));
}

/**
 * Kebijakan konflik (§78.3): incompatibilities [{motiveTypeA,
 * motiveTypeB, weightMilli 0..100000}] (pair tak berurutan unik) dan
 * motiveGroups {motiveType: conflictGroup}. Tanpa entri terdaftar,
 * pair tidak pernah menjadi konflik.
 */
export function createConflictPolicy(options = {}) {
  if (!isPlainObject(options)) throw new TypeError('createConflictPolicy: options wajib objek');
  const { incompatibilities = [], motiveGroups = {} } = options;
  if (!Array.isArray(incompatibilities)) {
    throw new TypeError('createConflictPolicy: incompatibilities wajib array');
  }
  if (!isPlainObject(motiveGroups)) {
    throw new TypeError('createConflictPolicy: motiveGroups wajib plain object');
  }
  const weights = new Map();
  for (const entry of incompatibilities) {
    if (!isPlainObject(entry)) throw new TypeError('createConflictPolicy: entri incompatibility wajib objek');
    for (const key of Object.keys(entry)) {
      if (!INCOMPATIBILITY_FIELDS.includes(key)) {
        throw new TypeError('createConflictPolicy: field asing incompatibility: ' + key);
      }
    }
    if (!isNonEmptyString(entry.motiveTypeA) || !isNonEmptyString(entry.motiveTypeB)) {
      throw new TypeError('createConflictPolicy: motiveTypeA/B wajib string tidak kosong');
    }
    if (entry.motiveTypeA === entry.motiveTypeB) {
      throw new TypeError('createConflictPolicy: pair satu tipe tidak sah: ' + entry.motiveTypeA);
    }
    if (!Number.isSafeInteger(entry.weightMilli) || entry.weightMilli < 0 || entry.weightMilli > 100000) {
      throw new RangeError('createConflictPolicy: weightMilli wajib integer 0..100000');
    }
    const key = [entry.motiveTypeA, entry.motiveTypeB].sort().join('|');
    if (weights.has(key)) {
      throw codedError('CONFLICT_POLICY_DUPLICATE', 'pair incompatibility duplikat: ' + key);
    }
    weights.set(key, entry.weightMilli);
  }
  const groups = new Map();
  for (const [type, group] of Object.entries(motiveGroups)) {
    if (!isNonEmptyString(type) || !isNonEmptyString(group)) {
      throw new TypeError('createConflictPolicy: motiveGroups harus {motiveType tidak kosong: group tidak kosong}');
    }
    groups.set(type, group);
  }
  return Object.freeze({
    weightBetween(typeA, typeB) {
      if (typeA === typeB) return 0;
      return weights.get([typeA, typeB].sort().join('|')) ?? 0;
    },
    groupOf(motiveType) { return groups.get(motiveType) ?? null; },
    incompatibilities() {
      return [...weights.entries()].map(([key, weightMilli]) => {
        const [motiveTypeA, motiveTypeB] = key.split('|');
        return { motiveTypeA, motiveTypeB, weightMilli };
      }).sort((a, b) => (a.motiveTypeA < b.motiveTypeA ? -1 : (a.motiveTypeA > b.motiveTypeA ? 1
        : (a.motiveTypeB < b.motiveTypeB ? -1 : 1))));
    },
  });
}

export function resolveConflictPolicy(input) {
  if (input === null || input === undefined) return createConflictPolicy();
  if (typeof input.weightBetween === 'function' && typeof input.groupOf === 'function') return input;
  if (isPlainObject(input)) return createConflictPolicy(input);
  throw new TypeError('resolveConflictPolicy: input wajib policy, opsi createConflictPolicy, atau null (kosong)');
}

/**
 * Apakah pair motivasi memenuhi syarat konflik (§78.3): bobot
 * terdaftar > 0 DAN (targetRef sama non-null ATAU conflictGroup sama).
 */
export function pairQualifies(policy, motiveA, motiveB) {
  const weightMilli = policy.weightBetween(motiveA.motiveType, motiveB.motiveType);
  if (weightMilli === 0) return false;
  if (motiveA.targetRef !== null && motiveA.targetRef === motiveB.targetRef) return true;
  const groupA = policy.groupOf(motiveA.motiveType);
  return groupA !== null && groupA === policy.groupOf(motiveB.motiveType);
}

/**
 * Tension dari daftar motivasi aktif (§78.3): pair diurutkan motive
 * ID ascending; tension = min(100000, Σ floor(min*weight/100000)).
 */
export function computeConflictTension(motives, policy) {
  const resolved = resolveConflictPolicy(policy);
  const actives = motives.filter(m => m && m.status === 'active')
    .sort((a, b) => (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)));
  const pairs = [];
  const motiveIdSet = new Set();
  let sum = 0;
  for (let i = 0; i < actives.length; i++) {
    for (let j = i + 1; j < actives.length; j++) {
      const a = actives[i];
      const b = actives[j];
      if (!pairQualifies(resolved, a, b)) continue;
      const weightMilli = resolved.weightBetween(a.motiveType, b.motiveType);
      const termMilli = Math.floor(Math.min(a.strengthMilli, b.strengthMilli) * weightMilli / 100000);
      pairs.push({ motiveIdA: a.id, motiveIdB: b.id, weightMilli, termMilli });
      motiveIdSet.add(a.id);
      motiveIdSet.add(b.id);
      sum += termMilli;
    }
  }
  return {
    tensionMilli: Math.min(100000, sum),
    motiveIds: [...motiveIdSet].sort(),
    pairs,
  };
}

/**
 * evaluateInternalConflicts(characterId, readView, options) (§78.4):
 * murni. Mengembalikan {conflict, alreadyExists, pairs} — conflict
 * null bila tidak ada pair yang memenuhi syarat. Konflik aktif yang
 * sudah ada dengan motiveIds sama dikembalikan apa adanya
 * (alreadyExists:true) agar evaluasi ulang idempoten.
 */
export function evaluateInternalConflicts(characterId, readView, options = {}) {
  if (!isNonEmptyString(characterId)) throw new TypeError('evaluateInternalConflicts: characterId wajib string tidak kosong');
  if (!isPlainObject(readView)) throw new TypeError('evaluateInternalConflicts: readView wajib objek state');
  const policy = resolveConflictPolicy(options.policy ?? null);
  const nowTick = options.nowTick ?? (isPlainObject(readView.currentTime) ? readView.currentTime.tick : undefined);
  if (!Number.isSafeInteger(nowTick) || nowTick < 0) {
    throw new TypeError('evaluateInternalConflicts: nowTick wajib integer >= 0 (atau readView.currentTime.tick)');
  }
  const motives = (Array.isArray(readView.motivations) ? readView.motivations : [])
    .filter(m => m && m.characterId === characterId);
  const { tensionMilli, motiveIds, pairs } = computeConflictTension(motives, policy);
  if (pairs.length === 0) return { conflict: null, alreadyExists: false, pairs };
  const existing = (Array.isArray(readView.internalConflicts) ? readView.internalConflicts : [])
    .find(c => c && c.characterId === characterId && c.status === 'active'
      && stableStringify([...c.motiveIds].sort()) === stableStringify(motiveIds));
  if (existing) return { conflict: canonicalClone(existing), alreadyExists: true, pairs };
  return {
    conflict: {
      id: createInternalConflictId(characterId, motiveIds, nowTick),
      characterId,
      motiveIds,
      tensionMilli,
      status: 'active',
      createdTick: nowTick,
      updatedTick: nowTick,
      resolutionId: null,
    },
    alreadyExists: false,
    pairs,
  };
}

/** Draft helper bersama service & reducer: sisipkan konflik. */
export function applyInternalConflictCreatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.conflict)) {
    throw codedError('CONFLICT_INVALID', 'payload INTERNAL_CONFLICT_CREATED wajib {conflict}');
  }
  const check = validateInternalConflict(payload.conflict);
  if (!check.valid) {
    throw codedError('CONFLICT_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.internalConflicts)) draft.internalConflicts = [];
  if (draft.internalConflicts.some(c => c && c.id === payload.conflict.id)) {
    throw codedError('CONFLICT_DUPLICATE', 'konflik sudah ada: ' + payload.conflict.id);
  }
  draft.internalConflicts.push(canonicalClone(payload.conflict));
  return canonicalClone(payload.conflict);
}

/**
 * Draft helper bersama: tandai konflik resolved dengan resolutionId
 * eksplisit (keputusan/action result atau expiry) pada resolvedTick.
 */
export function applyInternalConflictResolvedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isNonEmptyString(payload.conflictId)
    || !isNonEmptyString(payload.resolutionId)
    || !Number.isSafeInteger(payload.resolvedTick) || payload.resolvedTick < 0) {
    throw codedError('CONFLICT_INVALID', 'payload INTERNAL_CONFLICT_RESOLVED wajib {conflictId, resolutionId, resolvedTick}');
  }
  const list = Array.isArray(draft.internalConflicts) ? draft.internalConflicts : [];
  const conflict = list.find(c => c && c.id === payload.conflictId);
  if (!conflict) {
    throw codedError('CONFLICT_NOT_FOUND', 'konflik tidak ditemukan: ' + payload.conflictId);
  }
  if (conflict.status !== 'active') {
    throw codedError('CONFLICT_INVALID', 'konflik tidak berstatus active: ' + payload.conflictId);
  }
  conflict.status = 'resolved';
  conflict.resolutionId = payload.resolutionId;
  conflict.updatedTick = payload.resolvedTick;
  return canonicalClone(conflict);
}

export function internalConflictCreatedReducer(draft, event) {
  applyInternalConflictCreatedToDraft(draft, event.payload);
}
export function internalConflictResolvedReducer(draft, event) {
  applyInternalConflictResolvedToDraft(draft, event.payload);
}
