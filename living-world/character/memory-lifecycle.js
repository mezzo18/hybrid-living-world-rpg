// Memory lifecycle (Blueprint v1.4 §80, batch B7a): metadata
// lifecycle TERPISAH dari MemoryRecord M2.3.0 yang immutable —
// record historis tidak pernah ditulis ulang. Capture hanya dari
// ObservationRecord/event outcome eksplisit lewat MemoryCaptureRule
// terdaftar (tanpa model/AI yang mengarang); consolidation membuat
// record ringkasan append-only baru dan tidak menghapus sumber;
// retention bersifat soft-archive. Retrieval M2.3.1 tidak berubah.
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { storeMemory } from './memory-simulation.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const MEMORY_LIFECYCLE_STATUSES = Object.freeze(['active', 'consolidated', 'archived', 'forgotten']);
export const MEMORY_RETENTION_CLASSES = Object.freeze(['episodic', 'semantic', 'procedural']);
export const MEMORY_LIFECYCLE_FIELDS = Object.freeze([
  'memoryId', 'status', 'createdTick', 'lastReinforcedTick',
  'reinforcementCount', 'retentionClass', 'consolidationGroupId',
  'archivedTick', 'policyVersion',
]);
export const CONSOLIDATION_GROUP_FIELDS = Object.freeze([
  'id', 'ownerId', 'memberMemoryIds', 'summaryMemoryId',
  'createdTick', 'status', 'policyVersion',
]);
export const CONSOLIDATION_GROUP_STATUSES = Object.freeze(['open', 'committed', 'cancelled']);
export const MEMORY_CAPTURE_RULE_FIELDS = Object.freeze([
  'ruleId', 'sourceEventTypes', 'requiredObservationModalities',
  'minImportanceMilli', 'minConfidenceMilli', 'maxPerTick',
  'retentionClass', 'policyVersion',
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
function stringArrayValid(v) {
  return Array.isArray(v) && v.every(isNonEmptyString) && new Set(v).size === v.length;
}
function assertManager(manager, fn) {
  if (!manager || typeof manager.getState !== 'function' || typeof manager.dispatchNew !== 'function') {
    throw new TypeError(fn + ': manager wajib WorldManager (dengan getState/dispatchNew)');
  }
}
// Koreksi Tahap G: precondition dibaca lewat SystemReadView memory-engine.
function memoryView(manager, domains = ['memory.longTerm', 'memory.lifecycle', 'knowledge.observations', 'knowledge.beliefs', 'world.events', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'memory-engine');
  const state = { currentTime: { tick: 0 } };
  if (domains.includes('memory.longTerm')) state.memories = view.read('memory.longTerm');
  if (domains.includes('memory.lifecycle')) state.memoryLifecycle = view.read('memory.lifecycle');
  if (domains.includes('knowledge.observations')) state.observations = view.read('knowledge.observations');
  if (domains.includes('knowledge.beliefs')) Object.assign(state, view.read('knowledge.beliefs'));
  if (domains.includes('world.events')) state.eventLog = view.read('world.events');
  if (domains.includes('world.time')) state.currentTime = view.read('world.time').currentTime;
  return { state, revision };
}

// --- Skema metadata & grup (§80.2) ---

export function validateMemoryLifecycleMetadata(meta, path = 'memoryLifecycle') {
  const errors = [];
  if (!isPlainObject(meta)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: meta === null ? 'null' : typeof meta }] };
  }
  for (const key of Object.keys(meta)) {
    if (!MEMORY_LIFECYCLE_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of MEMORY_LIFECYCLE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(meta, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(meta.memoryId)) err(errors, path + '.memoryId', 'string tidak kosong', meta.memoryId);
  if (!MEMORY_LIFECYCLE_STATUSES.includes(meta.status)) {
    err(errors, path + '.status', MEMORY_LIFECYCLE_STATUSES.join('|'), meta.status);
  }
  if (!Number.isSafeInteger(meta.createdTick) || meta.createdTick < 0) {
    err(errors, path + '.createdTick', 'integer >= 0', meta.createdTick);
  }
  if (!Number.isSafeInteger(meta.lastReinforcedTick) || meta.lastReinforcedTick < (meta.createdTick ?? 0)) {
    err(errors, path + '.lastReinforcedTick', 'integer >= createdTick', meta.lastReinforcedTick);
  }
  if (!Number.isSafeInteger(meta.reinforcementCount) || meta.reinforcementCount < 0) {
    err(errors, path + '.reinforcementCount', 'integer >= 0', meta.reinforcementCount);
  }
  if (!MEMORY_RETENTION_CLASSES.includes(meta.retentionClass)) {
    err(errors, path + '.retentionClass', MEMORY_RETENTION_CLASSES.join('|'), meta.retentionClass);
  }
  if (meta.consolidationGroupId !== null && !isNonEmptyString(meta.consolidationGroupId)) {
    err(errors, path + '.consolidationGroupId', 'string tidak kosong | null', meta.consolidationGroupId);
  }
  if (meta.archivedTick !== null
    && (!Number.isSafeInteger(meta.archivedTick) || meta.archivedTick < (meta.createdTick ?? 0))) {
    err(errors, path + '.archivedTick', 'integer >= createdTick | null', meta.archivedTick);
  }
  if (meta.status === 'archived' && meta.archivedTick === null) {
    err(errors, path + '.archivedTick', 'wajib terisi bila archived', null);
  }
  if (!isNonEmptyString(meta.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', meta.policyVersion);
  return { valid: errors.length === 0, errors };
}

export function validateConsolidationGroup(group, path = 'consolidationGroup') {
  const errors = [];
  if (!isPlainObject(group)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: group === null ? 'null' : typeof group }] };
  }
  for (const key of Object.keys(group)) {
    if (!CONSOLIDATION_GROUP_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of CONSOLIDATION_GROUP_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(group, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(group.id)) err(errors, path + '.id', 'string tidak kosong', group.id);
  if (!isNonEmptyString(group.ownerId)) err(errors, path + '.ownerId', 'string tidak kosong', group.ownerId);
  if (!Array.isArray(group.memberMemoryIds) || group.memberMemoryIds.length === 0
    || !stringArrayValid(group.memberMemoryIds)) {
    err(errors, path + '.memberMemoryIds', 'array ID tidak kosong unik', group.memberMemoryIds);
  }
  if (group.summaryMemoryId !== null && !isNonEmptyString(group.summaryMemoryId)) {
    err(errors, path + '.summaryMemoryId', 'string tidak kosong | null', group.summaryMemoryId);
  }
  if (!Number.isSafeInteger(group.createdTick) || group.createdTick < 0) {
    err(errors, path + '.createdTick', 'integer >= 0', group.createdTick);
  }
  if (!CONSOLIDATION_GROUP_STATUSES.includes(group.status)) {
    err(errors, path + '.status', CONSOLIDATION_GROUP_STATUSES.join('|'), group.status);
  }
  if (group.status === 'committed' && !isNonEmptyString(group.summaryMemoryId)) {
    err(errors, path + '.summaryMemoryId', 'wajib terisi bila committed', group.summaryMemoryId);
  }
  if (!isNonEmptyString(group.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', group.policyVersion);
  return { valid: errors.length === 0, errors };
}

/** ID grup deterministik dari (ownerId, memberMemoryIds terurut, createdTick). */
export function createConsolidationGroupId(ownerId, memberMemoryIds, createdTick) {
  if (!isNonEmptyString(ownerId)) throw new TypeError('createConsolidationGroupId: ownerId wajib string tidak kosong');
  if (!Array.isArray(memberMemoryIds) || memberMemoryIds.length === 0 || !stringArrayValid(memberMemoryIds)) {
    throw new TypeError('createConsolidationGroupId: memberMemoryIds wajib array ID tidak kosong unik');
  }
  if (!Number.isSafeInteger(createdTick) || createdTick < 0) {
    throw new RangeError('createConsolidationGroupId: createdTick wajib integer >= 0');
  }
  return 'cgrp_' + hashString53(stableStringify([ownerId, [...memberMemoryIds].sort(), createdTick]));
}

// --- Aturan capture (§80.2) ---

export function validateMemoryCaptureRule(rule, path = 'memoryCaptureRule') {
  const errors = [];
  if (!isPlainObject(rule)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: rule === null ? 'null' : typeof rule }] };
  }
  for (const key of Object.keys(rule)) {
    if (!MEMORY_CAPTURE_RULE_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of MEMORY_CAPTURE_RULE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(rule, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(rule.ruleId)) err(errors, path + '.ruleId', 'string tidak kosong', rule.ruleId);
  if (!stringArrayValid(rule.sourceEventTypes)) {
    err(errors, path + '.sourceEventTypes', 'array string unik (boleh kosong)', rule.sourceEventTypes);
  }
  if (!stringArrayValid(rule.requiredObservationModalities)) {
    err(errors, path + '.requiredObservationModalities', 'array string unik (boleh kosong)', rule.requiredObservationModalities);
  }
  for (const field of ['minImportanceMilli', 'minConfidenceMilli']) {
    if (!Number.isSafeInteger(rule[field]) || rule[field] < 0 || rule[field] > 100000) {
      err(errors, path + '.' + field, 'integer 0..100000', rule[field]);
    }
  }
  if (!Number.isSafeInteger(rule.maxPerTick) || rule.maxPerTick < 0) {
    err(errors, path + '.maxPerTick', 'integer >= 0', rule.maxPerTick);
  }
  if (!MEMORY_RETENTION_CLASSES.includes(rule.retentionClass)) {
    err(errors, path + '.retentionClass', MEMORY_RETENTION_CLASSES.join('|'), rule.retentionClass);
  }
  if (!isNonEmptyString(rule.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', rule.policyVersion);
  return { valid: errors.length === 0, errors };
}

export function createMemoryCaptureRuleRegistry(rules) {
  if (!Array.isArray(rules)) throw new TypeError('createMemoryCaptureRuleRegistry: rules wajib array');
  const byId = new Map();
  for (const rule of rules) {
    const check = validateMemoryCaptureRule(rule);
    if (!check.valid) {
      throw codedError('MEMORY_CAPTURE_RULE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    }
    if (byId.has(rule.ruleId)) {
      throw codedError('MEMORY_CAPTURE_RULE_DUPLICATE', 'ruleId duplikat: ' + rule.ruleId);
    }
    byId.set(rule.ruleId, Object.freeze({
      ...rule,
      sourceEventTypes: Object.freeze([...rule.sourceEventTypes]),
      requiredObservationModalities: Object.freeze([...rule.requiredObservationModalities]),
    }));
  }
  const sorted = [...byId.values()].sort((a, b) => (a.ruleId < b.ruleId ? -1 : 1));
  return Object.freeze({
    get(ruleId) { return byId.get(ruleId) ?? null; },
    has(ruleId) { return byId.has(ruleId); },
    list() { return [...sorted]; },
  });
}

export function resolveMemoryCaptureRule(ruleOrId, options = {}) {
  if (isPlainObject(ruleOrId)) {
    const check = validateMemoryCaptureRule(ruleOrId);
    if (!check.valid) {
      throw codedError('MEMORY_CAPTURE_RULE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    }
    return ruleOrId;
  }
  if (isNonEmptyString(ruleOrId)) {
    const rules = options.rules;
    const registry = rules && typeof rules.get === 'function' ? rules : createMemoryCaptureRuleRegistry(rules ?? []);
    const rule = registry.get(ruleOrId);
    if (!rule) throw codedError('MEMORY_CAPTURE_RULE_NOT_FOUND', 'aturan capture tidak ditemukan: ' + ruleOrId);
    return rule;
  }
  throw new TypeError('resolveMemoryCaptureRule: ruleOrId wajib objek aturan atau ruleId string');
}

/**
 * Template renderer deterministik v1 (§80.3): konten record dari
 * observasi — bukan keluaran model. Format terkunci tes.
 */
export function renderObservationContent(observation) {
  if (!isPlainObject(observation)) throw new TypeError('renderObservationContent: observation wajib objek');
  return 'observed:' + String(observation.predicate) + ':' + stableStringify(observation.value);
}

export function findMemoryLifecycle(state, memoryId) {
  return (Array.isArray(state.memoryLifecycle) ? state.memoryLifecycle : [])
    .find(m => m && m.memoryId === memoryId) ?? null;
}

/** getMemoryLifecycle(readView, memoryId) (§80.4): clone metadata atau null. */
export function getMemoryLifecycle(readView, memoryId) {
  if (!isPlainObject(readView)) throw new TypeError('getMemoryLifecycle: readView wajib objek state');
  if (!isNonEmptyString(memoryId)) throw new TypeError('getMemoryLifecycle: memoryId wajib string tidak kosong');
  const meta = findMemoryLifecycle(readView, memoryId);
  return meta ? canonicalClone(meta) : null;
}

// --- Draft helpers bersama service & reducer ---

export function applyMemoryCapturedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.metadata)) {
    throw codedError('MEMORY_LIFECYCLE_INVALID', 'payload MEMORY_CAPTURED wajib {metadata}');
  }
  const check = validateMemoryLifecycleMetadata(payload.metadata);
  if (!check.valid) {
    throw codedError('MEMORY_LIFECYCLE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.memoryLifecycle)) draft.memoryLifecycle = [];
  if (draft.memoryLifecycle.some(m => m && m.memoryId === payload.metadata.memoryId)) {
    throw codedError('MEMORY_LIFECYCLE_DUPLICATE', 'metadata sudah ada: ' + payload.metadata.memoryId);
  }
  draft.memoryLifecycle.push(canonicalClone(payload.metadata));
  return canonicalClone(payload.metadata);
}

export function applyMemoryLifecycleUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.metadata)) {
    throw codedError('MEMORY_LIFECYCLE_INVALID', 'payload wajib {metadata} after-state penuh');
  }
  const check = validateMemoryLifecycleMetadata(payload.metadata);
  if (!check.valid) {
    throw codedError('MEMORY_LIFECYCLE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.memoryLifecycle)) draft.memoryLifecycle = [];
  const index = draft.memoryLifecycle.findIndex(m => m && m.memoryId === payload.metadata.memoryId);
  if (index < 0) {
    throw codedError('MEMORY_LIFECYCLE_NOT_FOUND', 'metadata tidak ditemukan: ' + payload.metadata.memoryId);
  }
  draft.memoryLifecycle[index] = canonicalClone(payload.metadata);
  return canonicalClone(payload.metadata);
}

export function applyMemoryConsolidatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.group) || !Array.isArray(payload.memberMetadata)) {
    throw codedError('MEMORY_LIFECYCLE_INVALID', 'payload MEMORY_CONSOLIDATED wajib {group, memberMetadata[], summaryMemoryId}');
  }
  const groupCheck = validateConsolidationGroup(payload.group);
  if (!groupCheck.valid) {
    throw codedError('CONSOLIDATION_GROUP_INVALID', groupCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  for (const meta of payload.memberMetadata) {
    const check = validateMemoryLifecycleMetadata(meta);
    if (!check.valid) {
      throw codedError('MEMORY_LIFECYCLE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    }
  }
  if (!Array.isArray(draft.consolidationGroups)) draft.consolidationGroups = [];
  if (draft.consolidationGroups.some(g => g && g.id === payload.group.id)) {
    throw codedError('CONSOLIDATION_GROUP_DUPLICATE', 'grup sudah ada: ' + payload.group.id);
  }
  draft.consolidationGroups.push(canonicalClone(payload.group));
  if (!Array.isArray(draft.memoryLifecycle)) draft.memoryLifecycle = [];
  for (const meta of payload.memberMetadata) {
    const index = draft.memoryLifecycle.findIndex(m => m && m.memoryId === meta.memoryId);
    if (index < 0) {
      throw codedError('MEMORY_LIFECYCLE_NOT_FOUND', 'metadata anggota tidak ditemukan: ' + meta.memoryId);
    }
    draft.memoryLifecycle[index] = canonicalClone(meta);
  }
  return canonicalClone(payload.group);
}

export function memoryCapturedReducer(draft, event) {
  applyMemoryCapturedToDraft(draft, event.payload);
}
export function memoryReinforcedReducer(draft, event) {
  applyMemoryLifecycleUpdatedToDraft(draft, event.payload);
}
export function memoryArchivedReducer(draft, event) {
  if (!isPlainObject(event.payload) || !isPlainObject(event.payload.metadata)
    || event.payload.metadata.status !== 'archived') {
    throw codedError('MEMORY_LIFECYCLE_INVALID', 'payload MEMORY_ARCHIVED wajib {metadata} berstatus archived');
  }
  applyMemoryLifecycleUpdatedToDraft(draft, event.payload);
}
export function memoryConsolidatedReducer(draft, event) {
  applyMemoryConsolidatedToDraft(draft, event.payload);
}

// --- Layanan capture (§80.3) ---

/**
 * captureMemory(manager, input, ruleOrId, options) (§80.4):
 * input {ownerId, observationId, importanceMilli, inferenceRuleId?,
 * evidenceIds?}; options {rules?, inferenceRules? (Iterable ruleId),
 * memoryType? (default 'observation'), emotionalImpact? (default 0),
 * relatedCharacterIds?, relatedBeliefIds?}.
 * Confidence record = reliabilityMilli observasi dibagi 100000
 * (batas bukti terlemah untuk satu observasi); importance =
 * importanceMilli/100000 dari input eksplisit pemanggil.
 * Duplikat (owner+konten template+sourceType+event sumber)
 * idempoten tanpa event baru.
 */
export function captureMemory(manager, input, ruleOrId, options = {}) {
  const fn = 'captureMemory';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib objek {ownerId, observationId, importanceMilli, ...}');
  for (const key of Object.keys(input)) {
    if (!['ownerId', 'observationId', 'importanceMilli', 'inferenceRuleId', 'evidenceIds'].includes(key)) {
      throw new TypeError(fn + ': field input tidak dikenal: ' + key);
    }
  }
  if (!isNonEmptyString(input.ownerId)) throw new TypeError(fn + ': ownerId wajib string tidak kosong');
  if (!isNonEmptyString(input.observationId)) throw new TypeError(fn + ': observationId wajib string tidak kosong');
  if (!Number.isSafeInteger(input.importanceMilli) || input.importanceMilli < 0 || input.importanceMilli > 100000) {
    throw new RangeError(fn + ': importanceMilli wajib integer 0..100000 (input eksplisit; tidak dikarang modul)');
  }
  const rule = resolveMemoryCaptureRule(ruleOrId, options);
  const { state } = memoryView(manager);
  const currentTick = state.currentTime.tick;
  const observation = (Array.isArray(state.observations) ? state.observations : [])
    .find(o => o && o.id === input.observationId);
  if (!observation) {
    throw codedError('OBSERVATION_NOT_FOUND', 'observasi tidak ditemukan: ' + input.observationId);
  }
  if (rule.requiredObservationModalities.length > 0
    && !rule.requiredObservationModalities.includes(observation.modality)) {
    throw codedError('CAPTURE_REJECTED',
      'modalitas observasi ' + observation.modality + ' tidak dalam requiredObservationModalities aturan ' + rule.ruleId);
  }
  if (rule.sourceEventTypes.length > 0) {
    if (!observation.sourceEventId) {
      throw codedError('CAPTURE_REJECTED', 'aturan mensyaratkan sourceEventTypes tetapi observasi tanpa sourceEventId');
    }
    const sourceEvent = (state.eventLog ?? []).find(e => e && e.id === observation.sourceEventId);
    if (!sourceEvent || !rule.sourceEventTypes.includes(sourceEvent.type)) {
      throw codedError('CAPTURE_REJECTED',
        'tipe event sumber ' + String(sourceEvent && sourceEvent.type) + ' tidak dalam sourceEventTypes aturan ' + rule.ruleId);
    }
  }
  const confidenceMilli = observation.reliabilityMilli;
  if (input.importanceMilli < rule.minImportanceMilli) {
    throw codedError('CAPTURE_REJECTED', 'importanceMilli di bawah minImportanceMilli aturan ' + rule.ruleId);
  }
  if (confidenceMilli < rule.minConfidenceMilli) {
    throw codedError('CAPTURE_REJECTED', 'confidenceMilli (reliability observasi) di bawah minConfidenceMilli aturan ' + rule.ruleId);
  }
  let sourceType;
  let sourceCharacterId;
  if (input.inferenceRuleId !== undefined) {
    if (!isNonEmptyString(input.inferenceRuleId)) {
      throw new TypeError(fn + ': inferenceRuleId bila tersedia wajib string tidak kosong');
    }
    const allowed = options.inferenceRules instanceof Set
      ? options.inferenceRules : new Set(options.inferenceRules ?? []);
    if (!allowed.has(input.inferenceRuleId)) {
      throw codedError('CAPTURE_REJECTED', 'aturan inferensi tidak terdaftar: ' + input.inferenceRuleId);
    }
    if (!Array.isArray(input.evidenceIds) || input.evidenceIds.length === 0
      || !stringArrayValid(input.evidenceIds)) {
      throw new TypeError(fn + ': evidenceIds wajib array tidak kosong unik untuk capture inferred');
    }
    const knownIds = new Set([
      ...(Array.isArray(state.observations) ? state.observations : []).map(o => o && o.id),
      ...(Array.isArray(state.beliefs) ? state.beliefs : []).map(b => b && b.id),
    ]);
    for (const id of input.evidenceIds) {
      if (!knownIds.has(id)) {
        throw codedError('CAPTURE_REJECTED', 'evidenceId tidak dikenal: ' + id);
      }
    }
    sourceType = 'inferred';
  } else if (observation.observerId === input.ownerId) {
    sourceType = 'direct';
  } else {
    sourceType = 'reported';
    sourceCharacterId = observation.observerId;
  }
  const content = renderObservationContent(observation);
  if (content.length > 2000) {
    throw codedError('CAPTURE_REJECTED', 'konten template melebihi maksimum 2000 karakter');
  }
  const memoryType = options.memoryType ?? 'observation';
  if (!isNonEmptyString(memoryType)) throw new TypeError(fn + ': memoryType bila tersedia wajib string tidak kosong');
  const emotionalImpact = options.emotionalImpact ?? 0;
  if (typeof emotionalImpact !== 'number' || !Number.isFinite(emotionalImpact)
    || emotionalImpact < -1 || emotionalImpact > 1) {
    throw new RangeError(fn + ': emotionalImpact wajib finite -1..1');
  }
  // Duplikat idempoten sebelum cap: capture yang sama tidak dihitung ulang.
  const duplicate = (Array.isArray(state.memories) ? state.memories : []).find(m => m
    && m.ownerId === input.ownerId && m.content === content && m.sourceType === sourceType
    && (m.eventId ?? null) === (observation.sourceEventId ?? null));
  if (duplicate) {
    return {
      ok: true, duplicate: true, memory: canonicalClone(duplicate),
      metadata: getMemoryLifecycle(state, duplicate.id), events: [],
    };
  }
  const capturedThisTick = (Array.isArray(state.memoryLifecycle) ? state.memoryLifecycle : [])
    .filter(meta => meta && meta.createdTick === currentTick)
    .filter(meta => {
      const owner = (state.memories ?? []).find(m => m && m.id === meta.memoryId);
      return owner && owner.ownerId === input.ownerId;
    }).length;
  if (capturedThisTick >= rule.maxPerTick) {
    throw codedError('CAPTURE_REJECTED',
      'batas maxPerTick aturan ' + rule.ruleId + ' tercapai pada tick ' + currentTick);
  }
  const stored = storeMemory(manager, {
    ownerId: input.ownerId,
    ...(observation.sourceEventId ? { eventId: observation.sourceEventId } : {}),
    content, memoryType,
    ...(observation.locationId ? { locationId: observation.locationId } : {}),
    sourceType,
    ...(sourceCharacterId ? { sourceCharacterId } : {}),
    confidence: confidenceMilli / 100000,
    importance: input.importanceMilli / 100000,
    emotionalImpact,
    relatedCharacterIds: options.relatedCharacterIds ?? [],
    relatedBeliefIds: options.relatedBeliefIds ?? [],
  });
  if (!stored.ok) return { ok: false, duplicate: false, result: stored, events: [] };
  const metadata = {
    memoryId: stored.memory.id,
    status: 'active',
    createdTick: currentTick,
    lastReinforcedTick: currentTick,
    reinforcementCount: 0,
    retentionClass: rule.retentionClass,
    consolidationGroupId: null,
    archivedTick: null,
    policyVersion: rule.policyVersion,
  };
  const { revision } = memoryView(manager, ['memory.lifecycle']);
  const captured = dispatchSystemCommand(manager, {
    systemId: 'memory-engine',
    reads: ['memory.longTerm', 'memory.lifecycle', 'knowledge.observations', 'knowledge.beliefs', 'world.events', 'world.time'],
    expectedRevision: revision,
    event: {
      type: 'MEMORY_CAPTURED',
      targetIds: [input.ownerId],
      causeType: 'SYSTEM',
      causeEventIds: observation.sourceEventId ? [observation.sourceEventId] : [],
      payload: { metadata, ruleId: rule.ruleId, observationId: observation.id },
      effects: [{ system: 'memory-engine', description: 'Lifecycle capture ' + stored.memory.id + ' (' + rule.retentionClass + ')' }],
    },
    mutator: draft => { applyMemoryCapturedToDraft(draft, { metadata }); },
  });
  if (!captured.ok) return { ok: false, duplicate: false, result: captured, memory: stored.memory, events: [stored.event] };
  return {
    ok: true, duplicate: false, memory: stored.memory, metadata,
    events: [stored.event, captured.event],
  };
}

// --- Layanan reinforce/archive (§80.4) ---

function requireMetadata(manager, memoryId, fn, domains = ['memory.lifecycle', 'knowledge.observations', 'world.events', 'world.time']) {
  const { state, revision } = memoryView(manager, domains);
  const meta = findMemoryLifecycle(state, memoryId);
  if (!meta) {
    throw codedError('MEMORY_LIFECYCLE_NOT_FOUND', 'metadata lifecycle tidak ditemukan: ' + memoryId);
  }
  return { state, meta, revision };
}

/**
 * reinforceMemory(manager, memoryId, evidenceRef): evidenceRef
 * {observationId} atau {eventId} yang harus ada di state. Memajukan
 * lastReinforcedTick & reinforcementCount; archived → active lagi
 * (archivedTick null); forgotten terminal ditolak.
 */
export function reinforceMemory(manager, memoryId, evidenceRef) {
  const fn = 'reinforceMemory';
  assertManager(manager, fn);
  if (!isNonEmptyString(memoryId)) throw new TypeError(fn + ': memoryId wajib string tidak kosong');
  if (!isPlainObject(evidenceRef) || (evidenceRef.observationId === undefined && evidenceRef.eventId === undefined)
    || (evidenceRef.observationId !== undefined && evidenceRef.eventId !== undefined)) {
    throw new TypeError(fn + ': evidenceRef wajib tepat satu {observationId} atau {eventId}');
  }
  const { state, meta, revision } = requireMetadata(manager, memoryId, fn);
  if (evidenceRef.observationId !== undefined
    && !(Array.isArray(state.observations) ? state.observations : []).some(o => o && o.id === evidenceRef.observationId)) {
    throw codedError('OBSERVATION_NOT_FOUND', 'observasi bukti tidak ditemukan: ' + evidenceRef.observationId);
  }
  if (evidenceRef.eventId !== undefined
    && !(Array.isArray(state.eventLog) ? state.eventLog : []).some(e => e && e.id === evidenceRef.eventId)) {
    throw codedError('MEMORY_SOURCE_EVENT_NOT_FOUND', 'event bukti tidak ditemukan: ' + evidenceRef.eventId);
  }
  if (meta.status === 'forgotten') {
    throw codedError('MEMORY_LIFECYCLE_INVALID', 'reinforce pada metadata forgotten ditolak (terminal): ' + memoryId);
  }
  const nowTick = state.currentTime.tick;
  const after = {
    ...canonicalClone(meta),
    lastReinforcedTick: nowTick,
    reinforcementCount: meta.reinforcementCount + 1,
    status: meta.status === 'archived' ? 'active' : meta.status,
    archivedTick: meta.status === 'archived' ? null : meta.archivedTick,
  };
  const result = dispatchSystemCommand(manager, {
    systemId: 'memory-engine',
    reads: ['memory.lifecycle', 'knowledge.observations', 'world.events', 'world.time'],
    expectedRevision: revision,
    event: {
      type: 'MEMORY_REINFORCED',
      targetIds: [meta.memoryId],
      causeType: 'SYSTEM',
      payload: { metadata: after, evidenceRef: canonicalClone(evidenceRef) },
      effects: [{ system: 'memory-engine', description: 'Memory ' + memoryId + ' diperkuat (ke-' + after.reinforcementCount + ')' }],
    },
    mutator: draft => { applyMemoryLifecycleUpdatedToDraft(draft, { metadata: after }); },
  });
  if (!result.ok) return { ok: false, changed: false, result };
  return { ok: true, changed: true, metadata: after, events: [result.event] };
}

/**
 * archiveMemory(manager, memoryId, reason?): soft-archive metadata
 * (record tidak diubah/dihapus). Sudah archived → no-op. Forgotten
 * terminal ditolak.
 */
export function archiveMemory(manager, memoryId, reason = null) {
  const fn = 'archiveMemory';
  assertManager(manager, fn);
  if (!isNonEmptyString(memoryId)) throw new TypeError(fn + ': memoryId wajib string tidak kosong');
  if (reason !== null && typeof reason !== 'string') throw new TypeError(fn + ': reason bila tersedia wajib string');
  const { state, meta, revision } = requireMetadata(manager, memoryId, fn, ['memory.lifecycle', 'world.time']);
  if (meta.status === 'forgotten') {
    throw codedError('MEMORY_LIFECYCLE_INVALID', 'archive pada metadata forgotten ditolak (terminal): ' + memoryId);
  }
  if (meta.status === 'archived') {
    return { ok: true, changed: false, metadata: canonicalClone(meta), events: [] };
  }
  const after = {
    ...canonicalClone(meta),
    status: 'archived',
    archivedTick: state.currentTime.tick,
  };
  const result = dispatchSystemCommand(manager, {
    systemId: 'memory-engine', reads: ['memory.lifecycle', 'world.time'], expectedRevision: revision,
    event: {
      type: 'MEMORY_ARCHIVED',
      targetIds: [memoryId],
      causeType: 'SYSTEM',
      payload: { metadata: after, reason },
      effects: [{ system: 'memory-engine', description: 'Memory ' + memoryId + ' diarsipkan (soft; record utuh)' }],
    },
    mutator: draft => { applyMemoryLifecycleUpdatedToDraft(draft, { metadata: after }); },
  });
  if (!result.ok) return { ok: false, changed: false, result };
  return { ok: true, changed: true, metadata: after, events: [result.event] };
}

// --- Konsolidasi (§80.3) ---

/**
 * createConsolidationGroup(manager, ownerId, memoryIds, options):
 * validasi MURNI terhadap state — semua record ada, satu owner,
 * semua ber-metadata dengan retentionClass sama; anggota diurutkan
 * timestamp tick ↑ lalu ID ↑. Mengembalikan objek grup 'open'
 * (caller-held; hanya grup committed yang persisten — lihat
 * commitConsolidation). Tanpa event/mutasi.
 */
export function createConsolidationGroup(manager, ownerId, memoryIds, options = {}) {
  const fn = 'createConsolidationGroup';
  assertManager(manager, fn);
  if (!isNonEmptyString(ownerId)) throw new TypeError(fn + ': ownerId wajib string tidak kosong');
  if (!Array.isArray(memoryIds) || memoryIds.length === 0 || !stringArrayValid(memoryIds)) {
    throw new TypeError(fn + ': memoryIds wajib array ID tidak kosong unik');
  }
  const { state } = memoryView(manager, ['memory.longTerm', 'memory.lifecycle', 'world.time']);
  const nowTick = options.tick ?? state.currentTime.tick;
  if (!Number.isSafeInteger(nowTick) || nowTick < 0) {
    throw new RangeError(fn + ': tick wajib integer >= 0');
  }
  const members = memoryIds.map(id => {
    const record = (Array.isArray(state.memories) ? state.memories : []).find(m => m && m.id === id);
    if (!record) throw codedError('MEMORY_NOT_FOUND', 'record anggota tidak ditemukan: ' + id);
    if (record.ownerId !== ownerId) {
      throw codedError('CONSOLIDATION_OWNER_MISMATCH',
        'record ' + id + ' milik ' + record.ownerId + ', bukan ' + ownerId + '; seluruh grup ditolak');
    }
    const meta = findMemoryLifecycle(state, id);
    if (!meta) {
      throw codedError('MEMORY_LIFECYCLE_NOT_FOUND', 'metadata anggota tidak ditemukan: ' + id);
    }
    if (meta.status === 'forgotten') {
      throw codedError('MEMORY_LIFECYCLE_INVALID', 'anggota forgotten tidak dapat dikonsolidasi: ' + id);
    }
    return { record, meta };
  });
  const classes = new Set(members.map(m => m.meta.retentionClass));
  if (classes.size !== 1) {
    throw codedError('CONSOLIDATION_CLASS_MISMATCH',
      'retentionClass anggota tidak kompatibel: ' + [...classes].join(','));
  }
  const sorted = [...members].sort((a, b) => {
    const ta = a.record.timestamp && a.record.timestamp.tick;
    const tb = b.record.timestamp && b.record.timestamp.tick;
    if (ta !== tb) return ta - tb;
    return a.record.id < b.record.id ? -1 : 1;
  });
  const memberMemoryIds = sorted.map(m => m.record.id);
  const group = {
    id: createConsolidationGroupId(ownerId, memberMemoryIds, nowTick),
    ownerId,
    memberMemoryIds,
    summaryMemoryId: null,
    createdTick: nowTick,
    status: 'open',
    policyVersion: options.policyVersion ?? '1',
  };
  const check = validateConsolidationGroup(group);
  if (!check.valid) {
    throw codedError('CONSOLIDATION_GROUP_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  return group;
}

/**
 * commitConsolidation(manager, group, summaryInput, options):
 * SELURUH validasi grup diulang terhadap state terkini (anggota
 * masih ada, owner & kelas sama) sebelum transaksi apa pun; lalu
 * record ringkasan append-only dibuat (sourceType inferred, eventId
 * = event MEMORY_STORED terakhir anggota? — sumber dirujuk lewat
 * relatedCharacterIds kosong & grup), grup disimpan committed, dan
 * metadata anggota menjadi consolidated dengan consolidationGroupId.
 * summaryInput {content, importanceMilli?, confidenceMilli?,
 * emotionalImpact?} — confidence default = confidence minimum
 * anggota (batas bukti terlemah, §80.3).
 */
export function commitConsolidation(manager, group, summaryInput, options = {}) {
  const fn = 'commitConsolidation';
  assertManager(manager, fn);
  const groupCheck = validateConsolidationGroup(group);
  if (!groupCheck.valid) {
    throw codedError('CONSOLIDATION_GROUP_INVALID', groupCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (group.status !== 'open') {
    throw codedError('CONSOLIDATION_GROUP_INVALID', 'hanya grup open yang dapat di-commit: ' + group.id);
  }
  if (!isPlainObject(summaryInput) || !isNonEmptyString(summaryInput.content)) {
    throw new TypeError(fn + ': summaryInput wajib {content string, ...}');
  }
  // Validasi ulang penuh terhadap state (createConsolidationGroup melempar sebelum mutasi apa pun).
  const revalidated = createConsolidationGroup(manager, group.ownerId, group.memberMemoryIds, { tick: group.createdTick });
  if (revalidated.id !== group.id) {
    throw codedError('CONSOLIDATION_GROUP_INVALID', 'isi grup tidak cocok lagi dengan state terkini');
  }
  const { state } = memoryView(manager, ['memory.longTerm', 'memory.lifecycle', 'world.time']);
  const nowTick = state.currentTime.tick;
  const memberRecords = group.memberMemoryIds.map(id => (state.memories ?? []).find(m => m && m.id === id));
  const minConfidence = Math.min(...memberRecords.map(r => r.confidence));
  const minImportance = Math.min(...memberRecords.map(r => r.importance));
  const confidenceMilli = summaryInput.confidenceMilli ?? Math.round(minConfidence * 100000);
  const importanceMilli = summaryInput.importanceMilli ?? Math.round(minImportance * 100000);
  for (const [field, value] of [['confidenceMilli', confidenceMilli], ['importanceMilli', importanceMilli]]) {
    if (!Number.isSafeInteger(value) || value < 0 || value > 100000) {
      throw new RangeError(fn + ': ' + field + ' wajib integer 0..100000');
    }
  }
  const stored = storeMemory(manager, {
    ownerId: group.ownerId,
    content: summaryInput.content,
    memoryType: options.memoryType ?? 'consolidation-summary',
    sourceType: 'inferred',
    confidence: confidenceMilli / 100000,
    importance: importanceMilli / 100000,
    emotionalImpact: summaryInput.emotionalImpact ?? 0,
    relatedCharacterIds: [],
    relatedBeliefIds: [],
  });
  if (!stored.ok) return { ok: false, committed: false, result: stored, events: [] };
  const committedGroup = { ...canonicalClone(group), status: 'committed', summaryMemoryId: stored.memory.id };
  const summaryMeta = {
    memoryId: stored.memory.id,
    status: 'active',
    createdTick: nowTick,
    lastReinforcedTick: nowTick,
    reinforcementCount: 0,
    retentionClass: findMemoryLifecycle(state, group.memberMemoryIds[0]).retentionClass,
    consolidationGroupId: group.id,
    archivedTick: null,
    policyVersion: group.policyVersion,
  };
  const memberMetadata = group.memberMemoryIds.map(id => {
    const meta = findMemoryLifecycle(memoryView(manager, ['memory.lifecycle']).state, id);
    return {
      ...canonicalClone(meta),
      status: 'consolidated',
      consolidationGroupId: group.id,
      lastReinforcedTick: Math.max(meta.lastReinforcedTick, nowTick),
    };
  });
  // Metadata ringkasan dimasukkan lewat jalur CAPTURED sebelum konsolidasi agar
  // seluruh after-state grup hadir dalam satu payload MEMORY_CONSOLIDATED.
  const capReads = ['memory.longTerm', 'memory.lifecycle', 'world.time'];
  const { revision: capRevision } = memoryView(manager, ['memory.lifecycle']);
  const capturedSummary = dispatchSystemCommand(manager, {
    systemId: 'memory-engine', reads: capReads, expectedRevision: capRevision,
    event: {
      type: 'MEMORY_CAPTURED',
      targetIds: [group.ownerId],
      causeType: 'SYSTEM',
      payload: { metadata: summaryMeta, ruleId: 'consolidation-summary', observationId: null },
      effects: [{ system: 'memory-engine', description: 'Lifecycle ringkasan konsolidasi ' + stored.memory.id }],
    },
    mutator: draft => { applyMemoryCapturedToDraft(draft, { metadata: summaryMeta }); },
  });
  if (!capturedSummary.ok) {
    return { ok: false, committed: false, result: capturedSummary, memory: stored.memory, events: [stored.event] };
  }
  const { revision: consRevision } = memoryView(manager, ['memory.lifecycle']);
  const consolidated = dispatchSystemCommand(manager, {
    systemId: 'memory-engine', reads: capReads, expectedRevision: consRevision,
    event: {
      type: 'MEMORY_CONSOLIDATED',
      targetIds: [group.ownerId],
      causeType: 'SYSTEM',
      causeEventIds: [stored.event.id, capturedSummary.event.id],
      payload: { group: committedGroup, memberMetadata, summaryMemoryId: stored.memory.id },
      effects: [{ system: 'memory-engine', description: 'Konsolidasi ' + group.id + ' → ' + stored.memory.id + ' (' + group.memberMemoryIds.length + ' anggota)' }],
    },
    mutator: draft => { applyMemoryConsolidatedToDraft(draft, { group: committedGroup, memberMetadata, summaryMemoryId: stored.memory.id }); },
  });
  if (!consolidated.ok) {
    return { ok: false, committed: false, result: consolidated, memory: stored.memory, events: [stored.event, capturedSummary.event] };
  }
  return {
    ok: true, committed: true, group: committedGroup,
    summaryMemory: stored.memory, memberMetadata,
    events: [stored.event, capturedSummary.event, consolidated.event],
  };
}
