// Relationship (Blueprint v1.4 §84.1–84.2, batch B10): relasi
// TERARAH A→B tidak mengimplikasikan B→A; lima skor integer
// 0..100000; update hanya dari outcome interaksi eksplisit dengan
// provenance event terdaftar + aturan delta per-axis (tanpa update
// simetris generik); cooldown per aturan.
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const RELATIONSHIP_FIELDS = Object.freeze([
  'id', 'fromCharacterId', 'toCharacterId', 'familiarityMilli', 'trustMilli',
  'affinityMilli', 'obligationMilli', 'fearMilli', 'status',
  'lastInteractionTick', 'evidenceEventIds', 'policyVersion',
]);
export const RELATIONSHIP_AXES = Object.freeze([
  'familiarityMilli', 'trustMilli', 'affinityMilli', 'obligationMilli', 'fearMilli',
]);
export const RELATIONSHIP_STATUSES = Object.freeze(['active', 'estranged']);
export const INTERACTION_RULE_FIELDS = Object.freeze([
  'ruleId', 'deltas', 'cooldownTicks', 'policyVersion',
]);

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
function assertManager(manager, fn) {
  if (!manager || typeof manager.getState !== 'function' || typeof manager.dispatchNew !== 'function') {
    throw new TypeError(fn + ': manager wajib WorldManager (dengan getState/dispatchNew)');
  }
}
// Koreksi Tahap G: precondition dibaca lewat SystemReadView society-engine.
function societyView(manager, domains = ['society.relationships', 'character.identity', 'world.events', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'society-engine');
  const state = { currentTime: { tick: 0 } };
  if (domains.includes('society.relationships')) state.relationships = view.read('society.relationships');
  if (domains.includes('society.groups')) Object.assign(state, view.read('society.groups'));
  if (domains.includes('society.norms')) state.norms = view.read('society.norms');
  if (domains.includes('society.politics')) Object.assign(state, view.read('society.politics'));
  if (domains.includes('character.identity')) state.characters = view.read('character.identity');
  if (domains.includes('world.events')) state.eventLog = view.read('world.events');
  if (domains.includes('world.time')) state.currentTime = view.read('world.time').currentTime;
  return { state, revision };
}
function scoreValid(v) {
  return Number.isSafeInteger(v) && v >= 0 && v <= 100000;
}

export function validateRelationship(relationship, path = 'relationship') {
  const errors = [];
  if (!isPlainObject(relationship)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: relationship === null ? 'null' : typeof relationship }] };
  }
  for (const key of Object.keys(relationship)) {
    if (!RELATIONSHIP_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of RELATIONSHIP_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(relationship, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(relationship.id)) err(errors, path + '.id', 'string tidak kosong', relationship.id);
  if (!isNonEmptyString(relationship.fromCharacterId)) err(errors, path + '.fromCharacterId', 'string tidak kosong', relationship.fromCharacterId);
  if (!isNonEmptyString(relationship.toCharacterId)) err(errors, path + '.toCharacterId', 'string tidak kosong', relationship.toCharacterId);
  if (relationship.fromCharacterId === relationship.toCharacterId) {
    err(errors, path + '.toCharacterId', 'berbeda dari fromCharacterId', relationship.toCharacterId);
  }
  for (const axis of RELATIONSHIP_AXES) {
    if (!scoreValid(relationship[axis])) err(errors, path + '.' + axis, 'integer 0..100000', relationship[axis]);
  }
  if (!RELATIONSHIP_STATUSES.includes(relationship.status)) {
    err(errors, path + '.status', RELATIONSHIP_STATUSES.join('|'), relationship.status);
  }
  if (!Number.isSafeInteger(relationship.lastInteractionTick) || relationship.lastInteractionTick < 0) {
    err(errors, path + '.lastInteractionTick', 'integer >= 0', relationship.lastInteractionTick);
  }
  if (!Array.isArray(relationship.evidenceEventIds)
    || relationship.evidenceEventIds.some(id => !isNonEmptyString(id))
    || new Set(relationship.evidenceEventIds).size !== relationship.evidenceEventIds.length) {
    err(errors, path + '.evidenceEventIds', 'array string unik terdaftar di eventLog', relationship.evidenceEventIds);
  }
  if (!isNonEmptyString(relationship.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', relationship.policyVersion);
  return { valid: errors.length === 0, errors };
}

export function validateInteractionRule(rule, path = 'interactionRule') {
  const errors = [];
  if (!isPlainObject(rule)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: rule === null ? 'null' : typeof rule }] };
  }
  for (const key of Object.keys(rule)) {
    if (!INTERACTION_RULE_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of INTERACTION_RULE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(rule, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(rule.ruleId)) err(errors, path + '.ruleId', 'string tidak kosong', rule.ruleId);
  if (!isPlainObject(rule.deltas)) {
    err(errors, path + '.deltas', 'plain object per-axis', typeof rule.deltas);
  } else {
    for (const [axis, delta] of Object.entries(rule.deltas)) {
      if (!RELATIONSHIP_AXES.includes(axis)) err(errors, path + '.deltas.' + axis, 'axis relasi dikenal', axis);
      else if (!Number.isSafeInteger(delta) || delta < -100000 || delta > 100000) {
        err(errors, path + '.deltas.' + axis, 'integer -100000..100000', delta);
      }
    }
  }
  if (!Number.isSafeInteger(rule.cooldownTicks) || rule.cooldownTicks < 0) {
    err(errors, path + '.cooldownTicks', 'integer >= 0', rule.cooldownTicks);
  }
  if (!isNonEmptyString(rule.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', rule.policyVersion);
  return { valid: errors.length === 0, errors };
}

export function createRelationshipId(fromCharacterId, toCharacterId) {
  if (!isNonEmptyString(fromCharacterId) || !isNonEmptyString(toCharacterId)) {
    throw new TypeError('createRelationshipId: from/to wajib string tidak kosong');
  }
  return 'rel_' + hashString53(stableStringify([fromCharacterId, toCharacterId]));
}

export function getRelationship(state, fromCharacterId, toCharacterId) {
  const found = (Array.isArray(state.relationships) ? state.relationships : [])
    .find(r => r && r.fromCharacterId === fromCharacterId && r.toCharacterId === toCharacterId);
  return found ? canonicalClone(found) : null;
}
export function findRelationshipById(state, relationshipId) {
  return (Array.isArray(state.relationships) ? state.relationships : [])
    .find(r => r && r.id === relationshipId) ?? null;
}

export function applyRelationshipUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.relationship)) {
    throw codedError('RELATIONSHIP_INVALID', 'payload RELATIONSHIP_UPDATED wajib {relationship}');
  }
  const check = validateRelationship(payload.relationship);
  if (!check.valid) throw codedError('RELATIONSHIP_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.relationships)) draft.relationships = [];
  const index = draft.relationships.findIndex(r => r && r.id === payload.relationship.id);
  if (index >= 0) draft.relationships[index] = canonicalClone(payload.relationship);
  else draft.relationships.push(canonicalClone(payload.relationship));
  return canonicalClone(payload.relationship);
}
export function relationshipUpdatedReducer(draft, event) {
  applyRelationshipUpdatedToDraft(draft, event.payload);
}

function clampScore(v) {
  return Math.min(100000, Math.max(0, v));
}
function assertEvidence(state, evidenceEventIds, fn) {
  if (!Array.isArray(evidenceEventIds) || evidenceEventIds.length === 0
    || evidenceEventIds.some(id => !isNonEmptyString(id))) {
    throw codedError('RELATIONSHIP_EVIDENCE_REQUIRED', fn + ': evidenceEventIds wajib array tidak kosong (provenance event)');
  }
  const logged = new Set((Array.isArray(state.eventLog) ? state.eventLog : []).map(e => e && e.id));
  for (const id of evidenceEventIds) {
    if (!logged.has(id)) throw codedError('RELATIONSHIP_EVIDENCE_NOT_FOUND', 'evidence tidak ada di eventLog: ' + id);
  }
}
function assertCharacters(state, fromId, toId, fn) {
  const ids = new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(c => c && c.identity && c.identity.id));
  if (!ids.has(fromId)) throw codedError('RELATIONSHIP_CHARACTER_NOT_FOUND', fn + ': from tidak terdaftar: ' + fromId);
  if (!ids.has(toId)) throw codedError('RELATIONSHIP_CHARACTER_NOT_FOUND', fn + ': to tidak terdaftar: ' + toId);
  if (fromId === toId) throw new TypeError(fn + ': fromCharacterId dan toCharacterId harus berbeda');
}
function dispatchRelationship(manager, after, description, revision, reads) {
  return dispatchSystemCommand(manager, {
    systemId: 'society-engine', reads, expectedRevision: revision,
    event: {
      type: 'RELATIONSHIP_UPDATED', targetIds: [after.fromCharacterId, after.toCharacterId],
      causeType: 'SYSTEM', payload: { relationship: after },
      effects: [{ system: 'society-engine', description }],
    },
    mutator: draft => { applyRelationshipUpdatedToDraft(draft, { relationship: after }); },
  });
}

/**
 * recordInteractionOutcome(manager, input, options?): input
 * {fromCharacterId, toCharacterId, rule, evidenceEventIds};
 * options {tick?}. Aturan mendefinisikan delta per-axis; skor
 * clamp 0..100000; cooldown dari interaksi terakhir pada relasi
 * yang sama. Bukti wajib ada di eventLog (trust tanpa provenance
 * ditolak).
 */
export function recordInteractionOutcome(manager, input, options = {}) {
  const fn = 'recordInteractionOutcome';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib objek');
  const ruleCheck = validateInteractionRule(input.rule);
  if (!ruleCheck.valid) {
    throw codedError('INTERACTION_RULE_INVALID', ruleCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  const { state, revision } = societyView(manager);
  assertEvidence(state, input.evidenceEventIds, fn);
  assertCharacters(state, input.fromCharacterId, input.toCharacterId, fn);
  const tick = options.tick ?? state.currentTime.tick;
  const existing = getRelationship(state, input.fromCharacterId, input.toCharacterId);
  if (existing && input.rule.cooldownTicks > 0
    && tick - existing.lastInteractionTick < input.rule.cooldownTicks) {
    return { ok: false, reason: 'COOLDOWN', relationship: existing, events: [] };
  }
  const base = existing ?? {
    id: createRelationshipId(input.fromCharacterId, input.toCharacterId),
    fromCharacterId: input.fromCharacterId, toCharacterId: input.toCharacterId,
    familiarityMilli: 0, trustMilli: 0, affinityMilli: 0, obligationMilli: 0,
    fearMilli: 0, status: 'active', lastInteractionTick: tick,
    evidenceEventIds: [], policyVersion: input.rule.policyVersion,
  };
  const after = { ...canonicalClone(base), policyVersion: input.rule.policyVersion };
  for (const axis of RELATIONSHIP_AXES) {
    const delta = input.rule.deltas[axis] ?? 0;
    after[axis] = clampScore(after[axis] + delta);
  }
  after.lastInteractionTick = tick;
  after.status = 'active';
  after.evidenceEventIds = [...new Set([...(existing?.evidenceEventIds ?? []), ...input.evidenceEventIds])].sort();
  const result = dispatchRelationship(manager, after,
    'Interaksi ' + input.rule.ruleId + ': ' + input.fromCharacterId + ' -> ' + input.toCharacterId,
    revision, ['society.relationships', 'character.identity', 'world.events', 'world.time']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, relationship: after, created: !existing, events: [result.event] };
}

/**
 * updateRelationship(manager, from, to, changes, options): update
 * eksplisit berbasis bukti — changes {deltas?, status?},
 * options {evidenceEventIds wajib, tick?}. Relasi harus sudah ada.
 */
export function updateRelationship(manager, fromCharacterId, toCharacterId, changes, options = {}) {
  const fn = 'updateRelationship';
  assertManager(manager, fn);
  if (!isPlainObject(changes)) throw new TypeError(fn + ': changes wajib objek {deltas?, status?}');
  const { state, revision } = societyView(manager, ['society.relationships', 'world.events', 'world.time']);
  assertEvidence(state, options.evidenceEventIds, fn);
  const existing = getRelationship(state, fromCharacterId, toCharacterId);
  if (!existing) throw codedError('RELATIONSHIP_NOT_FOUND', 'relasi tidak ditemukan: ' + fromCharacterId + ' -> ' + toCharacterId);
  if (changes.status !== undefined && !RELATIONSHIP_STATUSES.includes(changes.status)) {
    throw new RangeError(fn + ': status harus ' + RELATIONSHIP_STATUSES.join('|'));
  }
  const after = { ...canonicalClone(existing) };
  if (isPlainObject(changes.deltas)) {
    for (const [axis, delta] of Object.entries(changes.deltas)) {
      if (!RELATIONSHIP_AXES.includes(axis)) throw new RangeError(fn + ': axis tidak dikenal: ' + axis);
      if (!Number.isSafeInteger(delta)) throw new RangeError(fn + ': delta wajib integer');
      after[axis] = clampScore(after[axis] + delta);
    }
  }
  if (changes.status !== undefined) after.status = changes.status;
  after.lastInteractionTick = options.tick ?? state.currentTime.tick;
  after.evidenceEventIds = [...new Set([...existing.evidenceEventIds, ...options.evidenceEventIds])].sort();
  const result = dispatchRelationship(manager, after,
    'Relasi diperbarui berbasis bukti: ' + fromCharacterId + ' -> ' + toCharacterId,
    revision, ['society.relationships', 'world.events', 'world.time']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, relationship: after, events: [result.event] };
}
