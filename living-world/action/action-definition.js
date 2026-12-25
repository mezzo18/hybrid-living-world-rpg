// ActionDefinition (Blueprint v1.4 §83.1, batch B9): definisi aksi
// tertutup milik Action Registry (kode, bukan state dunia — registry
// dibuat dari konfigurasi pemanggil seperti goal rules B7b).
// Perubahan registry tidak mengubah instance lama: setiap
// ActionInstance membawa policyVersion definisi saat dibuat.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';

export const ACTION_DEFINITION_FIELDS = Object.freeze([
  'actionId', 'ownerSystemId', 'actorKinds', 'targetKinds',
  'preconditionIds', 'effectIds', 'durationPolicy', 'resourceCosts',
  'interruptionPolicy', 'priority', 'concurrencyGroup', 'policyVersion',
]);
export const DURATION_KINDS = Object.freeze(['instant', 'fixed', 'condition']);
export const INTERRUPTION_POLICIES = Object.freeze(['never', 'safe-boundary', 'any-boundary']);
export const RESOURCE_COST_FIELDS = Object.freeze(['resourceId', 'quantityMilli']);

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
function stringArrayValid(v, allowEmpty = true) {
  return Array.isArray(v) && (allowEmpty || v.length > 0)
    && v.every(isNonEmptyString) && new Set(v).size === v.length;
}

export function validateActionDefinition(definition, path = 'actionDefinition') {
  const errors = [];
  if (!isPlainObject(definition)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: definition === null ? 'null' : typeof definition }] };
  }
  for (const key of Object.keys(definition)) {
    if (!ACTION_DEFINITION_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of ACTION_DEFINITION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(definition, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(definition.actionId)) err(errors, path + '.actionId', 'string tidak kosong', definition.actionId);
  if (!isNonEmptyString(definition.ownerSystemId)) err(errors, path + '.ownerSystemId', 'string tidak kosong', definition.ownerSystemId);
  for (const field of ['actorKinds', 'targetKinds', 'preconditionIds', 'effectIds']) {
    if (!stringArrayValid(definition[field])) {
      err(errors, path + '.' + field, 'array string unik (boleh kosong)', definition[field]);
    }
  }
  const duration = definition.durationPolicy;
  if (!isPlainObject(duration) || !DURATION_KINDS.includes(duration.kind)) {
    err(errors, path + '.durationPolicy.kind', DURATION_KINDS.join('|'), duration && duration.kind);
  } else {
    for (const key of Object.keys(duration)) {
      if (!['kind', 'ticks'].includes(key)) err(errors, path + '.durationPolicy.' + key, 'tidak ada (schema tertutup)', 'field asing');
    }
    if (!Number.isSafeInteger(duration.ticks) || duration.ticks < 0) {
      err(errors, path + '.durationPolicy.ticks', 'integer >= 0', duration.ticks);
    } else if (duration.kind === 'instant' && duration.ticks !== 0) {
      err(errors, path + '.durationPolicy.ticks', 'harus 0 untuk instant', duration.ticks);
    }
  }
  if (!Array.isArray(definition.resourceCosts)) {
    err(errors, path + '.resourceCosts', 'array {resourceId, quantityMilli}', typeof definition.resourceCosts);
  } else {
    const seen = new Set();
    definition.resourceCosts.forEach((cost, i) => {
      const p = path + '.resourceCosts[' + i + ']';
      if (!isPlainObject(cost)) { err(errors, p, 'plain object', typeof cost); return; }
      for (const key of Object.keys(cost)) {
        if (!RESOURCE_COST_FIELDS.includes(key)) err(errors, p + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
      }
      if (!isNonEmptyString(cost.resourceId)) err(errors, p + '.resourceId', 'string tidak kosong', cost.resourceId);
      if (seen.has(cost.resourceId)) err(errors, p + '.resourceId', 'unik per definisi', cost.resourceId);
      seen.add(cost.resourceId);
      if (!Number.isSafeInteger(cost.quantityMilli) || cost.quantityMilli < 1) {
        err(errors, p + '.quantityMilli', 'integer >= 1', cost.quantityMilli);
      }
    });
  }
  if (!INTERRUPTION_POLICIES.includes(definition.interruptionPolicy)) {
    err(errors, path + '.interruptionPolicy', INTERRUPTION_POLICIES.join('|'), definition.interruptionPolicy);
  }
  if (!Number.isSafeInteger(definition.priority)) {
    err(errors, path + '.priority', 'integer', definition.priority);
  }
  if (definition.concurrencyGroup !== null && !isNonEmptyString(definition.concurrencyGroup)) {
    err(errors, path + '.concurrencyGroup', 'string tidak kosong | null', definition.concurrencyGroup);
  }
  if (!isNonEmptyString(definition.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', definition.policyVersion);
  return { valid: errors.length === 0, errors };
}

export function createActionRegistry(definitions) {
  if (!Array.isArray(definitions)) throw new TypeError('createActionRegistry: definitions wajib array');
  const byId = new Map();
  for (const definition of definitions) {
    const check = validateActionDefinition(definition);
    if (!check.valid) {
      throw codedError('ACTION_DEFINITION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    }
    if (byId.has(definition.actionId)) {
      throw codedError('ACTION_DEFINITION_DUPLICATE', 'actionId duplikat: ' + definition.actionId);
    }
    byId.set(definition.actionId, Object.freeze({
      ...definition,
      actorKinds: Object.freeze([...definition.actorKinds]),
      targetKinds: Object.freeze([...definition.targetKinds]),
      preconditionIds: Object.freeze([...definition.preconditionIds]),
      effectIds: Object.freeze([...definition.effectIds]),
      durationPolicy: Object.freeze({ ...definition.durationPolicy }),
      resourceCosts: Object.freeze(definition.resourceCosts.map(c => Object.freeze({ ...c }))),
    }));
  }
  const sorted = [...byId.values()].sort((a, b) => (a.actionId < b.actionId ? -1 : 1));
  return Object.freeze({
    get(actionId) { return byId.get(actionId) ?? null; },
    has(actionId) { return byId.has(actionId); },
    list() { return [...sorted]; },
  });
}

export function resolveActionRegistry(input) {
  if (input === null || input === undefined) return createActionRegistry([]);
  if (typeof input.get === 'function' && typeof input.list === 'function') return input;
  if (Array.isArray(input)) return createActionRegistry(input);
  throw new TypeError('resolveActionRegistry: input wajib registry, array definisi, atau null (kosong)');
}

export function kindMatches(allowedKinds, actualKind) {
  if (!Array.isArray(allowedKinds) || allowedKinds.length === 0) return true;
  return actualKind !== null && actualKind !== undefined && allowedKinds.includes(actualKind);
}

/** Durasi terencana dari definisi: instant 0; fixed ticks; condition null (menunggu kondisi). */
export function plannedDurationTicks(definition) {
  const check = validateActionDefinition(definition);
  if (!check.valid) {
    throw codedError('ACTION_DEFINITION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  return definition.durationPolicy.kind === 'condition' ? null : definition.durationPolicy.ticks;
}

export function cloneActionDefinition(definition) {
  return canonicalClone(definition);
}
