// Quest (Blueprint v1.4 §88, batch B11): definisi quest dengan
// predicate registry — predicate tak terdaftar menolak definisi
// saat bootstrap; objective hanya selesai mengikuti event sumber
// yang sudah ter-commit (eventLog); teks naratif tak pernah dapat
// menyelesaikan objective. Deadline: completion di boundary yang
// sama MENANG atas kegagalan (urutan source → progress →
// completion → deadline). RewardDefinition tidak didefinisikan
// blueprint — schema tertutup lokal {rewardId, kind currency|item,
// ...} dideklarasikan di sini untuk audit Pegi; klaim reward
// memvalidasi SEMUA reward lebih dulu lalu mengeksekusi perintah
// Economy pemilik + QUEST_REWARD_CLAIMED (duplikat idempoten).
// Event QUEST_DEFINITION_REGISTERED ditambahkan karena §88.4
// tidak mendaftar event registrasi definisi (audit).
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { getAccount, postLedgerTransaction } from '../economy/public-api.js';
import { createInventoryStack, findInventoryStack, getInventoryStack } from '../economy/public-api.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const QUEST_DEFINITION_FIELDS = Object.freeze([
  'questId', 'version', 'titleKey', 'descriptionKey', 'giverRuleId',
  'prerequisites', 'objectives', 'rewards', 'repeatable', 'expiryTicks',
  'sharePolicy', 'policyVersion',
]);
export const OBJECTIVE_DEFINITION_FIELDS = Object.freeze([
  'objectiveId', 'predicateId', 'targetRef', 'requiredCount', 'order', 'optional',
]);
export const REWARD_DEFINITION_FIELDS = Object.freeze([
  'rewardId', 'kind', 'currencyId', 'amountMinor', 'fromAccountId', 'toAccountId',
  'itemId', 'quantityMilli', 'ownerRef', 'locationRef',
]);
export const REWARD_KINDS = Object.freeze(['currency', 'item']);
export const QUEST_INSTANCE_FIELDS = Object.freeze([
  'id', 'questId', 'questVersion', 'ownerRef', 'status', 'acceptedTick',
  'deadlineTick', 'objectiveStates', 'rewardState',
]);
export const QUEST_STATUSES = Object.freeze(['offered', 'active', 'completed', 'failed', 'abandoned']);
export const OBJECTIVE_STATE_FIELDS = Object.freeze([
  'objectiveId', 'status', 'progressCount', 'completedTick',
]);
export const OBJECTIVE_STATE_STATUSES = Object.freeze(['pending', 'completed']);
export const REWARD_STATES = Object.freeze(['unclaimed', 'claimed', 'none']);
export const SHARE_POLICIES = Object.freeze(['personal', 'group', 'world']);
export const BUILT_IN_PREDICATE_IDS = Object.freeze([
  'ENTITY_VISITED', 'ITEM_DELIVERED', 'JOB_COMPLETED',
  'RELATIONSHIP_THRESHOLD', 'WORLD_FLAG_SET', 'CONFLICT_RESOLVED',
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
// Koreksi Tahap G: precondition dibaca lewat SystemReadView quest-engine.
function questView(manager, domains = ['quest.definitions', 'quest.instances', 'narrative.worldFlags', 'society.groups', 'character.identity', 'economy.accounts', 'economy.inventory', 'world.events', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'quest-engine');
  const state = { currentTime: { tick: 0 } };
  if (domains.includes('quest.definitions')) state.questDefinitions = view.read('quest.definitions');
  if (domains.includes('quest.instances')) state.questInstances = view.read('quest.instances');
  if (domains.includes('narrative.worldFlags')) state.worldFlags = view.read('narrative.worldFlags');
  if (domains.includes('society.groups')) Object.assign(state, view.read('society.groups'));
  if (domains.includes('character.identity')) state.characters = view.read('character.identity');
  if (domains.includes('economy.accounts')) state.ledgerAccounts = view.read('economy.accounts');
  if (domains.includes('economy.inventory')) Object.assign(state, view.read('economy.inventory'));
  if (domains.includes('world.events')) state.eventLog = view.read('world.events');
  if (domains.includes('world.time')) state.currentTime = view.read('world.time').currentTime;
  return { state, revision };
}
function checkClosed(errors, obj, fields, path) {
  for (const key of Object.keys(obj)) {
    if (!fields.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of fields) {
    if (!Object.prototype.hasOwnProperty.call(obj, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
}
function stringArrayValid(v) {
  return Array.isArray(v) && v.every(isNonEmptyString) && new Set(v).size === v.length;
}
function nullableString(errors, value, path) {
  if (value !== null && !isNonEmptyString(value)) err(errors, path, 'string tidak kosong | null', value);
}
function characterExists(state, characterId) {
  return (Array.isArray(state.characters) ? state.characters : [])
    .some(c => c && c.identity && c.identity.id === characterId);
}
function groupExists(state, groupId) {
  return (Array.isArray(state.groups) ? state.groups : []).some(g => g && g.id === groupId);
}
function committedEvent(state, eventId) {
  return (Array.isArray(state.eventLog) ? state.eventLog : []).find(e => e && e.id === eventId) ?? null;
}

export function validateObjectiveDefinition(objective, path = 'objective') {
  const errors = [];
  if (!isPlainObject(objective)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: objective === null ? 'null' : typeof objective }] };
  }
  checkClosed(errors, objective, OBJECTIVE_DEFINITION_FIELDS, path);
  for (const field of ['objectiveId', 'predicateId']) {
    if (!isNonEmptyString(objective[field])) err(errors, path + '.' + field, 'string tidak kosong', objective[field]);
  }
  nullableString(errors, objective.targetRef, path + '.targetRef');
  if (!Number.isSafeInteger(objective.requiredCount) || objective.requiredCount < 1) {
    err(errors, path + '.requiredCount', 'integer >= 1', objective.requiredCount);
  }
  if (!Number.isSafeInteger(objective.order) || objective.order < 0) {
    err(errors, path + '.order', 'integer >= 0', objective.order);
  }
  if (typeof objective.optional !== 'boolean') err(errors, path + '.optional', 'boolean', objective.optional);
  return { valid: errors.length === 0, errors };
}

export function validateRewardDefinition(reward, path = 'reward') {
  const errors = [];
  if (!isPlainObject(reward)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: reward === null ? 'null' : typeof reward }] };
  }
  checkClosed(errors, reward, REWARD_DEFINITION_FIELDS, path);
  if (!isNonEmptyString(reward.rewardId)) err(errors, path + '.rewardId', 'string tidak kosong', reward.rewardId);
  if (!REWARD_KINDS.includes(reward.kind)) {
    err(errors, path + '.kind', REWARD_KINDS.join('|'), reward.kind);
    return { valid: errors.length === 0, errors };
  }
  if (reward.kind === 'currency') {
    for (const field of ['currencyId', 'fromAccountId', 'toAccountId']) {
      if (!isNonEmptyString(reward[field])) err(errors, path + '.' + field, 'string tidak kosong (kind currency)', reward[field]);
    }
    if (!Number.isSafeInteger(reward.amountMinor) || reward.amountMinor < 1) {
      err(errors, path + '.amountMinor', 'integer >= 1', reward.amountMinor);
    }
    for (const field of ['itemId', 'quantityMilli', 'ownerRef', 'locationRef']) {
      if (reward[field] !== null) err(errors, path + '.' + field, 'null (kind currency)', reward[field]);
    }
  } else {
    for (const field of ['itemId', 'ownerRef', 'locationRef']) {
      if (!isNonEmptyString(reward[field])) err(errors, path + '.' + field, 'string tidak kosong (kind item)', reward[field]);
    }
    if (!Number.isSafeInteger(reward.quantityMilli) || reward.quantityMilli < 1) {
      err(errors, path + '.quantityMilli', 'integer >= 1', reward.quantityMilli);
    }
    for (const field of ['currencyId', 'amountMinor', 'fromAccountId', 'toAccountId']) {
      if (reward[field] !== null) err(errors, path + '.' + field, 'null (kind item)', reward[field]);
    }
  }
  return { valid: errors.length === 0, errors };
}

export function validateQuestDefinition(definition, path = 'questDefinition') {
  const errors = [];
  if (!isPlainObject(definition)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: definition === null ? 'null' : typeof definition }] };
  }
  checkClosed(errors, definition, QUEST_DEFINITION_FIELDS, path);
  for (const field of ['questId', 'titleKey', 'descriptionKey', 'policyVersion']) {
    if (!isNonEmptyString(definition[field])) err(errors, path + '.' + field, 'string tidak kosong', definition[field]);
  }
  nullableString(errors, definition.giverRuleId, path + '.giverRuleId');
  if (!Number.isSafeInteger(definition.version) || definition.version < 1) {
    err(errors, path + '.version', 'integer >= 1', definition.version);
  }
  if (!stringArrayValid(definition.prerequisites)) {
    err(errors, path + '.prerequisites', 'array string unik (boleh kosong)', definition.prerequisites);
  }
  if (!Array.isArray(definition.objectives) || definition.objectives.length === 0) {
    err(errors, path + '.objectives', 'array tidak kosong', definition.objectives);
  } else {
    const seen = new Set();
    definition.objectives.forEach((objective, i) => {
      const check = validateObjectiveDefinition(objective, path + '.objectives[' + i + ']');
      for (const e of check.errors) errors.push(e);
      if (isPlainObject(objective)) {
        if (seen.has(objective.objectiveId)) err(errors, path + '.objectives[' + i + '].objectiveId', 'unik per definisi', objective.objectiveId);
        seen.add(objective.objectiveId);
      }
    });
  }
  if (!Array.isArray(definition.rewards)) {
    err(errors, path + '.rewards', 'array (boleh kosong)', definition.rewards);
  } else {
    const seen = new Set();
    definition.rewards.forEach((reward, i) => {
      const check = validateRewardDefinition(reward, path + '.rewards[' + i + ']');
      for (const e of check.errors) errors.push(e);
      if (isPlainObject(reward)) {
        if (seen.has(reward.rewardId)) err(errors, path + '.rewards[' + i + '].rewardId', 'unik per definisi', reward.rewardId);
        seen.add(reward.rewardId);
      }
    });
  }
  if (typeof definition.repeatable !== 'boolean') err(errors, path + '.repeatable', 'boolean', definition.repeatable);
  if (definition.expiryTicks !== null && (!Number.isSafeInteger(definition.expiryTicks) || definition.expiryTicks < 1)) {
    err(errors, path + '.expiryTicks', 'integer >= 1 | null', definition.expiryTicks);
  }
  if (!SHARE_POLICIES.includes(definition.sharePolicy)) {
    err(errors, path + '.sharePolicy', SHARE_POLICIES.join('|'), definition.sharePolicy);
  }
  return { valid: errors.length === 0, errors };
}

export function validateObjectiveState(state, path = 'objectiveState') {
  const errors = [];
  if (!isPlainObject(state)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: state === null ? 'null' : typeof state }] };
  }
  checkClosed(errors, state, OBJECTIVE_STATE_FIELDS, path);
  if (!isNonEmptyString(state.objectiveId)) err(errors, path + '.objectiveId', 'string tidak kosong', state.objectiveId);
  if (!OBJECTIVE_STATE_STATUSES.includes(state.status)) {
    err(errors, path + '.status', OBJECTIVE_STATE_STATUSES.join('|'), state.status);
  }
  if (!Number.isSafeInteger(state.progressCount) || state.progressCount < 0) {
    err(errors, path + '.progressCount', 'integer >= 0', state.progressCount);
  }
  if (state.completedTick !== null && (!Number.isSafeInteger(state.completedTick) || state.completedTick < 0)) {
    err(errors, path + '.completedTick', 'integer >= 0 | null', state.completedTick);
  }
  if (state.status === 'completed' && state.completedTick === null) {
    err(errors, path + '.completedTick', 'wajib terisi bila completed', state.completedTick);
  }
  if (state.status === 'pending' && state.completedTick !== null) {
    err(errors, path + '.completedTick', 'null bila pending', state.completedTick);
  }
  return { valid: errors.length === 0, errors };
}

export function validateQuestInstance(instance, path = 'questInstance') {
  const errors = [];
  if (!isPlainObject(instance)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: instance === null ? 'null' : typeof instance }] };
  }
  checkClosed(errors, instance, QUEST_INSTANCE_FIELDS, path);
  for (const field of ['id', 'questId', 'ownerRef']) {
    if (!isNonEmptyString(instance[field])) err(errors, path + '.' + field, 'string tidak kosong', instance[field]);
  }
  if (!Number.isSafeInteger(instance.questVersion) || instance.questVersion < 1) {
    err(errors, path + '.questVersion', 'integer >= 1', instance.questVersion);
  }
  if (!QUEST_STATUSES.includes(instance.status)) {
    err(errors, path + '.status', QUEST_STATUSES.join('|'), instance.status);
  }
  for (const field of ['acceptedTick', 'deadlineTick']) {
    if (instance[field] !== null && (!Number.isSafeInteger(instance[field]) || instance[field] < 0)) {
      err(errors, path + '.' + field, 'integer >= 0 | null', instance[field]);
    }
  }
  if (instance.status === 'active' && instance.acceptedTick === null) {
    err(errors, path + '.acceptedTick', 'wajib terisi bila active', instance.acceptedTick);
  }
  if (!Array.isArray(instance.objectiveStates)) {
    err(errors, path + '.objectiveStates', 'array', instance.objectiveStates);
  } else {
    const seen = new Set();
    instance.objectiveStates.forEach((entry, i) => {
      const check = validateObjectiveState(entry, path + '.objectiveStates[' + i + ']');
      for (const e of check.errors) errors.push(e);
      if (isPlainObject(entry)) {
        if (seen.has(entry.objectiveId)) err(errors, path + '.objectiveStates[' + i + '].objectiveId', 'unik per instance', entry.objectiveId);
        seen.add(entry.objectiveId);
      }
    });
  }
  if (!REWARD_STATES.includes(instance.rewardState)) {
    err(errors, path + '.rewardState', REWARD_STATES.join('|'), instance.rewardState);
  }
  return { valid: errors.length === 0, errors };
}

function targetInvolved(sourceEvent, objective, payloadPaths) {
  if (objective.targetRef === null) return true;
  if (Array.isArray(sourceEvent.targetIds) && sourceEvent.targetIds.includes(objective.targetRef)) return true;
  const payload = sourceEvent.payload ?? {};
  for (const path of payloadPaths) {
    let value = payload;
    for (const key of path.split('.')) value = value?.[key];
    if (value === objective.targetRef) return true;
    if (Array.isArray(value) && value.includes(objective.targetRef)) return true;
  }
  return false;
}

export const BUILT_IN_QUEST_PREDICATES = Object.freeze({
  ENTITY_VISITED: (readView, objective) =>
    readView.sourceEvent.type === 'ENTITY_MOVED'
    && targetInvolved(readView.sourceEvent, objective, ['entityId', 'occupancy.entityId']),
  ITEM_DELIVERED: (readView, objective) =>
    (readView.sourceEvent.type === 'TRADE_ACCEPTED' || readView.sourceEvent.type === 'INVENTORY_CONSUMED')
    && targetInvolved(readView.sourceEvent, objective, ['reservation.itemId']),
  JOB_COMPLETED: (readView, objective) =>
    (readView.sourceEvent.type === 'PAYROLL_POSTED' || readView.sourceEvent.type === 'JOB_ENDED')
    && targetInvolved(readView.sourceEvent, objective, ['job.workerId']),
  RELATIONSHIP_THRESHOLD: (readView, objective) =>
    readView.sourceEvent.type === 'RELATIONSHIP_UPDATED'
    && targetInvolved(readView.sourceEvent, objective, ['relationship.fromId', 'relationship.toId']),
  WORLD_FLAG_SET: (readView, objective) =>
    readView.sourceEvent.type === 'WORLD_FLAG_CHANGED'
    && targetInvolved(readView.sourceEvent, objective, ['flag.flagId']),
  CONFLICT_RESOLVED: (readView, objective) =>
    readView.sourceEvent.type === 'CONFLICT_RESOLVED'
    && targetInvolved(readView.sourceEvent, objective, ['case.id']),
});

export function createQuestPredicateRegistry(custom = {}, options = {}) {
  const byId = new Map();
  if (options.includeBuiltins !== false) {
    for (const [predicateId, evaluate] of Object.entries(BUILT_IN_QUEST_PREDICATES)) {
      byId.set(predicateId, evaluate);
    }
  }
  const entries = Array.isArray(custom)
    ? custom.map(entry => [entry?.predicateId, entry?.evaluate])
    : Object.entries(isPlainObject(custom) ? custom : {});
  for (const [predicateId, evaluate] of entries) {
    if (!isNonEmptyString(predicateId) || typeof evaluate !== 'function') {
      throw codedError('PREDICATE_INVALID', 'predicate wajib {predicateId, evaluate(fn)}: ' + String(predicateId));
    }
    byId.set(predicateId, evaluate);
  }
  return Object.freeze({
    get(predicateId) { return byId.get(predicateId) ?? null; },
    has(predicateId) { return byId.has(predicateId); },
    listIds() { return [...byId.keys()].sort(); },
  });
}
export function resolveQuestPredicateRegistry(input, options = {}) {
  if (input === null || input === undefined) return createQuestPredicateRegistry({}, options);
  if (typeof input.get === 'function' && typeof input.has === 'function') return input;
  return createQuestPredicateRegistry(input, options);
}

export function createQuestDefinitionRegistry(definitions, options = {}) {
  if (!Array.isArray(definitions)) throw new TypeError('createQuestDefinitionRegistry: definitions wajib array');
  const registry = resolveQuestPredicateRegistry(options.predicates ?? null, options);
  const byKey = new Map();
  for (const definition of definitions) {
    const check = validateQuestDefinition(definition);
    if (!check.valid) throw codedError('QUEST_DEFINITION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    for (const objective of definition.objectives) {
      if (!registry.has(objective.predicateId)) {
        throw codedError('UNKNOWN_PREDICATE',
          'predicate tidak terdaftar untuk objective ' + objective.objectiveId + ': ' + objective.predicateId);
      }
    }
    const key = definition.questId + '@' + definition.version;
    if (byKey.has(key)) throw codedError('QUEST_DEFINITION_DUPLICATE', 'definisi sudah ada: ' + key);
    byKey.set(key, Object.freeze(canonicalClone(definition)));
  }
  return Object.freeze({
    get(questId, version) { return byKey.get(questId + '@' + version) ?? null; },
    latest(questId) {
      const found = [...byKey.values()].filter(d => d.questId === questId)
        .sort((a, b) => b.version - a.version);
      return found[0] ?? null;
    },
    list() { return [...byKey.values()].sort((a, b) => (a.questId + a.version) < (b.questId + b.version) ? -1 : 1); },
  });
}
export function resolveQuestDefinitionRegistry(input) {
  if (input === null || input === undefined) return null;
  if (typeof input.get === 'function' && typeof input.list === 'function') return input;
  if (Array.isArray(input)) return createQuestDefinitionRegistry(input);
  throw new TypeError('resolveQuestDefinitionRegistry: input wajib registry/array/null');
}

export function createQuestInstanceId(questId, version, ownerRef, ordinal) {
  return 'quest_' + hashString53(stableStringify([questId, version, ownerRef, ordinal]));
}
export function findQuestDefinition(state, questId, version) {
  return (Array.isArray(state.questDefinitions) ? state.questDefinitions : [])
    .find(d => d && d.questId === questId && d.version === version) ?? null;
}
function lookupDefinition(state, questId, version, options) {
  const registry = resolveQuestDefinitionRegistry(options.definitions ?? null);
  if (registry) {
    if (version !== undefined && version !== null) return registry.get(questId, version);
    return typeof registry.latest === 'function' ? registry.latest(questId) : null;
  }
  const defs = (Array.isArray(state.questDefinitions) ? state.questDefinitions : [])
    .filter(d => d && d.questId === questId);
  if (version !== undefined && version !== null) return defs.find(d => d.version === version) ?? null;
  return defs.sort((a, b) => b.version - a.version)[0] ?? null;
}
export function findQuestInstance(state, instanceId) {
  return (Array.isArray(state.questInstances) ? state.questInstances : [])
    .find(q => q && q.id === instanceId) ?? null;
}
export function getQuestInstancesByOwner(state, ownerRef) {
  return canonicalClone((Array.isArray(state.questInstances) ? state.questInstances : [])
    .filter(q => q && q.ownerRef === ownerRef));
}

export function applyQuestDefinitionToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.definition)) {
    throw codedError('QUEST_DEFINITION_INVALID', 'payload wajib {definition}');
  }
  const check = validateQuestDefinition(payload.definition);
  if (!check.valid) throw codedError('QUEST_DEFINITION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.questDefinitions)) draft.questDefinitions = [];
  const index = draft.questDefinitions.findIndex(
    d => d && d.questId === payload.definition.questId && d.version === payload.definition.version);
  if (index >= 0) draft.questDefinitions[index] = canonicalClone(payload.definition);
  else draft.questDefinitions.push(canonicalClone(payload.definition));
  return canonicalClone(payload.definition);
}
export function applyQuestInstanceToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.instance)) {
    throw codedError('QUEST_INVALID', 'payload wajib {instance} after-state penuh');
  }
  const check = validateQuestInstance(payload.instance);
  if (!check.valid) throw codedError('QUEST_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.questInstances)) draft.questInstances = [];
  const index = draft.questInstances.findIndex(q => q && q.id === payload.instance.id);
  if (index >= 0) draft.questInstances[index] = canonicalClone(payload.instance);
  else draft.questInstances.push(canonicalClone(payload.instance));
  return canonicalClone(payload.instance);
}
export function questDefinitionRegisteredReducer(draft, event) { applyQuestDefinitionToDraft(draft, event.payload); }
export function questOfferedReducer(draft, event) { applyQuestInstanceToDraft(draft, event.payload); }
export function questAcceptedReducer(draft, event) { applyQuestInstanceToDraft(draft, event.payload); }
export function questObjectiveUpdatedReducer(draft, event) { applyQuestInstanceToDraft(draft, event.payload); }
export function questCompletedReducer(draft, event) { applyQuestInstanceToDraft(draft, event.payload); }
export function questFailedReducer(draft, event) { applyQuestInstanceToDraft(draft, event.payload); }
export function questAbandonedReducer(draft, event) { applyQuestInstanceToDraft(draft, event.payload); }
export function questRewardClaimedReducer(draft, event) { applyQuestInstanceToDraft(draft, event.payload); }

function dispatchQuest(manager, type, instance, description, revision, reads) {
  return dispatchSystemCommand(manager, {
    systemId: 'quest-engine', reads, expectedRevision: revision,
    event: {
      type, targetIds: [instance.ownerRef], causeType: 'SYSTEM',
      payload: { instance },
      effects: [{ system: 'quest-engine', description }],
    },
    mutator: draft => { applyQuestInstanceToDraft(draft, { instance }); },
  });
}

/** registerQuestDefinition: validasi + semua predicate wajib terdaftar; dispatch definisi ke state. */
export function registerQuestDefinition(manager, definition, options = {}) {
  const fn = 'registerQuestDefinition';
  assertManager(manager, fn);
  const check = validateQuestDefinition(definition);
  if (!check.valid) throw codedError('QUEST_DEFINITION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  const registry = resolveQuestPredicateRegistry(options.predicates ?? null, options);
  for (const objective of definition.objectives) {
    if (!registry.has(objective.predicateId)) {
      throw codedError('UNKNOWN_PREDICATE',
        'predicate tidak terdaftar untuk objective ' + objective.objectiveId + ': ' + objective.predicateId);
    }
  }
  const { state, revision } = questView(manager, ['quest.definitions']);
  if (findQuestDefinition(state, definition.questId, definition.version)) {
    throw codedError('QUEST_DEFINITION_DUPLICATE',
      'definisi sudah ada: ' + definition.questId + '@' + definition.version);
  }
  const stored = canonicalClone(definition);
  const result = dispatchSystemCommand(manager, {
    systemId: 'quest-engine', reads: ['quest.definitions'], expectedRevision: revision,
    event: {
      type: 'QUEST_DEFINITION_REGISTERED', targetIds: [], causeType: 'SYSTEM',
      payload: { definition: stored },
      effects: [{ system: 'quest-engine', description: 'Definisi quest ' + stored.questId + ' v' + stored.version + ' terdaftar' }],
    },
    mutator: draft => { applyQuestDefinitionToDraft(draft, { definition: stored }); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, definition: stored, events: [result.event] };
}

/** offerQuest: prerequisites, repeatable & duplicate-open checks; instance berstatus offered. */
export function offerQuest(manager, input, options = {}) {
  const fn = 'offerQuest';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !isNonEmptyString(input.questId) || !isNonEmptyString(input.ownerRef)) {
    throw new TypeError(fn + ': input wajib {questId, ownerRef, version?}');
  }
  const { state, revision } = questView(manager, ['quest.definitions', 'quest.instances', 'society.groups', 'character.identity']);
  const definition = lookupDefinition(state, input.questId, input.version ?? null, options);
  if (!definition) {
    throw codedError('QUEST_DEFINITION_NOT_FOUND', 'definisi quest tidak ditemukan: ' + input.questId);
  }
  if (definition.sharePolicy === 'group') {
    if (!groupExists(state, input.ownerRef)) {
      throw codedError('GROUP_NOT_FOUND', 'ownerRef group tidak ditemukan: ' + input.ownerRef);
    }
  } else if (!characterExists(state, input.ownerRef)) {
    throw codedError('CHARACTER_NOT_FOUND', 'ownerRef tidak terdaftar: ' + input.ownerRef);
  }
  const owned = getQuestInstancesByOwner(state, input.ownerRef);
  for (const prerequisite of definition.prerequisites) {
    if (!owned.some(q => q.questId === prerequisite && q.status === 'completed')) {
      return { ok: false, reason: 'PREREQUISITES_UNMET', missingQuestId: prerequisite, events: [] };
    }
  }
  if (!definition.repeatable && owned.some(q => q.questId === definition.questId && q.status === 'completed')) {
    return { ok: false, reason: 'ALREADY_COMPLETED', events: [] };
  }
  const open = owned.find(q => q.questId === definition.questId && q.questVersion === definition.version
    && (q.status === 'offered' || q.status === 'active'));
  if (open) return { ok: true, duplicate: true, instance: open, events: [] };
  const ordinal = owned.filter(q => q.questId === definition.questId && q.questVersion === definition.version).length;
  const objectives = [...definition.objectives]
    .sort((a, b) => (a.order - b.order) || (a.objectiveId < b.objectiveId ? -1 : 1));
  const instance = {
    id: input.id ?? createQuestInstanceId(definition.questId, definition.version, input.ownerRef, ordinal),
    questId: definition.questId, questVersion: definition.version,
    ownerRef: input.ownerRef, status: 'offered',
    acceptedTick: null, deadlineTick: null,
    objectiveStates: objectives.map(o => ({
      objectiveId: o.objectiveId, status: 'pending', progressCount: 0, completedTick: null,
    })),
    rewardState: definition.rewards.length > 0 ? 'unclaimed' : 'none',
  };
  if (findQuestInstance(state, instance.id)) {
    throw codedError('QUEST_DUPLICATE', 'instance quest sudah ada: ' + instance.id);
  }
  const result = dispatchQuest(manager, 'QUEST_OFFERED', instance,
    'Quest ' + definition.questId + ' ditawarkan kepada ' + input.ownerRef,
    revision, ['quest.definitions', 'quest.instances', 'society.groups', 'character.identity']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, instance, events: [result.event] };
}

function canTakeQuest(state, definition, instance, actorId) {
  if (definition.sharePolicy === 'world') return characterExists(state, actorId);
  if (actorId === instance.ownerRef) return true;
  if (definition.sharePolicy === 'group') {
    const group = (Array.isArray(state.groups) ? state.groups : []).find(g => g && g.id === instance.ownerRef);
    return !!group && Array.isArray(group.memberIds) && group.memberIds.includes(actorId);
  }
  return false;
}

/** acceptQuest: offered→active; permission sharePolicy; deadline = acceptedTick+expiryTicks. */
export function acceptQuest(manager, instanceId, input = {}, options = {}) {
  assertManager(manager, 'acceptQuest');
  const { state, revision } = questView(manager, ['quest.definitions', 'quest.instances', 'society.groups', 'character.identity', 'world.time']);
  const current = findQuestInstance(state, instanceId);
  if (!current) throw codedError('QUEST_NOT_FOUND', 'instance quest tidak ditemukan: ' + instanceId);
  if (current.status !== 'offered') {
    return { ok: false, reason: 'QUEST_NOT_OFFERED', instance: canonicalClone(current), events: [] };
  }
  const definition = lookupDefinition(state, current.questId, current.questVersion, options);
  if (!definition) throw codedError('QUEST_DEFINITION_NOT_FOUND', 'definisi quest hilang: ' + current.questId);
  const actorId = input.actorId ?? current.ownerRef;
  if (!canTakeQuest(state, definition, current, actorId)) {
    return { ok: false, reason: 'SHARE_NOT_ALLOWED', instance: canonicalClone(current), events: [] };
  }
  if (typeof options.authorize === 'function'
    && options.authorize({ instanceId, actorId, ownerRef: current.ownerRef }) !== true) {
    return { ok: false, reason: 'UNAUTHORIZED', instance: canonicalClone(current), events: [] };
  }
  const tick = options.tick ?? state.currentTime.tick;
  const after = {
    ...canonicalClone(current), status: 'active', acceptedTick: tick,
    deadlineTick: definition.expiryTicks === null ? null : tick + definition.expiryTicks,
  };
  const result = dispatchQuest(manager, 'QUEST_ACCEPTED', after,
    'Quest ' + current.questId + ' diterima oleh ' + actorId,
    revision, ['quest.definitions', 'quest.instances', 'society.groups', 'character.identity', 'world.time']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, instance: after, events: [result.event] };
}

function sortedObjectives(definition) {
  return [...definition.objectives]
    .sort((a, b) => (a.order - b.order) || (a.objectiveId < b.objectiveId ? -1 : 1));
}
function allRequiredCompleted(definition, instance) {
  const stateById = new Map(instance.objectiveStates.map(s => [s.objectiveId, s]));
  return definition.objectives.filter(o => !o.optional)
    .every(o => stateById.get(o.objectiveId)?.status === 'completed');
}

/**
 * evaluateQuestProgress(manager, instanceId, sourceEvent, options):
 * sourceEvent wajib ter-commit (ada di eventLog). Urutan:
 * objective progress → quest completion → deadline evaluation,
 * sehingga completion di boundary deadline yang sama menang.
 */
export function evaluateQuestProgress(manager, instanceId, sourceEvent, options = {}) {
  const fn = 'evaluateQuestProgress';
  assertManager(manager, fn);
  const { state } = questView(manager);
  const current = findQuestInstance(state, instanceId);
  if (!current) throw codedError('QUEST_NOT_FOUND', 'instance quest tidak ditemukan: ' + instanceId);
  if (current.status !== 'active') {
    return { ok: false, reason: 'QUEST_NOT_ACTIVE', instance: canonicalClone(current), events: [] };
  }
  if (!isPlainObject(sourceEvent) || !isNonEmptyString(sourceEvent.id)) {
    throw new TypeError(fn + ': sourceEvent wajib objek event ter-commit dengan id');
  }
  const committed = committedEvent(state, sourceEvent.id);
  if (!committed) {
    return { ok: false, reason: 'SOURCE_EVENT_NOT_COMMITTED', instance: canonicalClone(current), events: [] };
  }
  const definition = lookupDefinition(state, current.questId, current.questVersion, options);
  if (!definition) throw codedError('QUEST_DEFINITION_NOT_FOUND', 'definisi quest hilang: ' + current.questId);
  const registry = resolveQuestPredicateRegistry(options.predicates ?? null, options);
  const sourceTick = committed.timestamp && Number.isSafeInteger(committed.timestamp.tick)
    ? committed.timestamp.tick : state.currentTime.tick;
  const readView = { state: canonicalClone(state), sourceEvent: canonicalClone(committed) };
  const working = canonicalClone(current);
  const stateById = new Map(working.objectiveStates.map(s => [s.objectiveId, s]));
  let changed = false;
  for (const objective of sortedObjectives(definition)) {
    const entry = stateById.get(objective.objectiveId);
    if (!entry || entry.status === 'completed') continue;
    const blocked = definition.objectives.some(other => !other.optional && other.order < objective.order
      && stateById.get(other.objectiveId)?.status !== 'completed');
    if (blocked) continue;
    const predicate = registry.get(objective.predicateId);
    if (!predicate) {
      throw codedError('UNKNOWN_PREDICATE', 'predicate tidak terdaftar: ' + objective.predicateId);
    }
    const verdict = predicate(canonicalClone(readView), canonicalClone(objective), canonicalClone(committed));
    let increment = 0;
    if (verdict === true) increment = 1;
    else if (typeof verdict === 'number' && Number.isFinite(verdict) && verdict > 0) increment = Math.floor(verdict);
    else if (verdict === false || verdict === 0) increment = 0;
    else throw codedError('PREDICATE_INVALID_RESULT', 'predicate ' + objective.predicateId + ' mengembalikan hasil tak valid');
    if (increment <= 0) continue;
    entry.progressCount = Math.min(objective.requiredCount, entry.progressCount + increment);
    changed = true;
    if (entry.progressCount >= objective.requiredCount) {
      entry.status = 'completed';
      entry.completedTick = sourceTick;
    }
  }
  const events = [];
  let latest = working;
  if (changed) {
    const { revision } = questView(manager, ['quest.instances']);
    const progressed = dispatchQuest(manager, 'QUEST_OBJECTIVE_UPDATED', latest,
      'Progress objective quest ' + current.questId + ' dari event ' + committed.id,
      revision, ['quest.definitions', 'quest.instances', 'world.events', 'world.time']);
    if (!progressed.ok) return { ok: false, reason: 'DISPATCH_FAILED', result: progressed, events };
    events.push(progressed.event);
  }
  if (allRequiredCompleted(definition, latest)) {
    const completed = { ...canonicalClone(latest), status: 'completed' };
    const { revision } = questView(manager, ['quest.instances']);
    const result = dispatchQuest(manager, 'QUEST_COMPLETED', completed,
      'Quest ' + current.questId + ' selesai',
      revision, ['quest.definitions', 'quest.instances', 'world.events', 'world.time']);
    if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events };
    events.push(result.event);
    return { ok: true, changed: true, completed: true, failed: false, instance: completed, events };
  }
  const tick = options.tick ?? state.currentTime.tick;
  if (latest.deadlineTick !== null && tick >= latest.deadlineTick) {
    const failed = { ...canonicalClone(latest), status: 'failed' };
    const { revision } = questView(manager, ['quest.instances']);
    const result = dispatchQuest(manager, 'QUEST_FAILED', failed,
      'Quest ' + current.questId + ' gagal pada deadline',
      revision, ['quest.definitions', 'quest.instances', 'world.events', 'world.time']);
    if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events };
    events.push(result.event);
    return { ok: true, changed: true, completed: false, failed: true, instance: failed, events };
  }
  return { ok: true, changed, completed: false, failed: false, instance: latest, events };
}

/** sweepQuestDeadlines: instance active melewati deadlineTick → failed (urut id). */
export function sweepQuestDeadlines(manager, options = {}) {
  assertManager(manager, 'sweepQuestDeadlines');
  const { state } = questView(manager, ['quest.instances', 'world.time']);
  const tick = options.tick ?? state.currentTime.tick;
  const due = (Array.isArray(state.questInstances) ? state.questInstances : [])
    .filter(q => q && q.status === 'active' && q.deadlineTick !== null && q.deadlineTick <= tick)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const failedIds = [];
  const events = [];
  for (const instance of due) {
    const after = { ...canonicalClone(instance), status: 'failed' };
    const { revision } = questView(manager, ['quest.instances', 'world.time']);
    const result = dispatchQuest(manager, 'QUEST_FAILED', after,
      'Quest ' + instance.questId + ' gagal melewati deadline',
      revision, ['quest.instances', 'world.time']);
    if (!result.ok) return { ok: false, failedIds, events, result };
    failedIds.push(instance.id);
    events.push(result.event);
  }
  return { ok: true, failedIds, events };
}

/** completeQuest manual: hanya bila semua objective required telah completed. */
export function completeQuest(manager, instanceId, options = {}) {
  assertManager(manager, 'completeQuest');
  const { state, revision } = questView(manager, ['quest.definitions', 'quest.instances']);
  const current = findQuestInstance(state, instanceId);
  if (!current) throw codedError('QUEST_NOT_FOUND', 'instance quest tidak ditemukan: ' + instanceId);
  if (current.status !== 'active') {
    return { ok: false, reason: 'QUEST_NOT_ACTIVE', instance: canonicalClone(current), events: [] };
  }
  const definition = lookupDefinition(state, current.questId, current.questVersion, options);
  if (!definition) throw codedError('QUEST_DEFINITION_NOT_FOUND', 'definisi quest hilang: ' + current.questId);
  if (!allRequiredCompleted(definition, current)) {
    return { ok: false, reason: 'OBJECTIVES_INCOMPLETE', instance: canonicalClone(current), events: [] };
  }
  const after = { ...canonicalClone(current), status: 'completed' };
  const result = dispatchQuest(manager, 'QUEST_COMPLETED', after, 'Quest ' + current.questId + ' selesai manual',
    revision, ['quest.definitions', 'quest.instances']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, instance: after, events: [result.event] };
}

/** failQuest: offered/active→failed. */
export function failQuest(manager, instanceId, options = {}) {
  assertManager(manager, 'failQuest');
  const { state, revision } = questView(manager, ['quest.instances']);
  const current = findQuestInstance(state, instanceId);
  if (!current) throw codedError('QUEST_NOT_FOUND', 'instance quest tidak ditemukan: ' + instanceId);
  if (current.status !== 'offered' && current.status !== 'active') {
    return { ok: false, reason: 'QUEST_NOT_FAILABLE', instance: canonicalClone(current), events: [] };
  }
  const after = { ...canonicalClone(current), status: 'failed' };
  const result = dispatchQuest(manager, 'QUEST_FAILED', after, 'Quest ' + current.questId + ' digagalkan',
    revision, ['quest.instances']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, instance: after, events: [result.event] };
}

/** abandonQuest: offered/active→abandoned dengan permission sharePolicy yang sama seperti accept. */
export function abandonQuest(manager, instanceId, input = {}, options = {}) {
  assertManager(manager, 'abandonQuest');
  const { state, revision } = questView(manager, ['quest.definitions', 'quest.instances', 'society.groups', 'character.identity']);
  const current = findQuestInstance(state, instanceId);
  if (!current) throw codedError('QUEST_NOT_FOUND', 'instance quest tidak ditemukan: ' + instanceId);
  if (current.status !== 'offered' && current.status !== 'active') {
    return { ok: false, reason: 'QUEST_NOT_ABANDONABLE', instance: canonicalClone(current), events: [] };
  }
  const definition = lookupDefinition(state, current.questId, current.questVersion, options);
  if (!definition) throw codedError('QUEST_DEFINITION_NOT_FOUND', 'definisi quest hilang: ' + current.questId);
  const actorId = input.actorId ?? current.ownerRef;
  if (!canTakeQuest(state, definition, current, actorId)) {
    return { ok: false, reason: 'SHARE_NOT_ALLOWED', instance: canonicalClone(current), events: [] };
  }
  const after = { ...canonicalClone(current), status: 'abandoned' };
  const result = dispatchQuest(manager, 'QUEST_ABANDONED', after, 'Quest ' + current.questId + ' ditinggalkan oleh ' + actorId,
    revision, ['quest.definitions', 'quest.instances', 'society.groups', 'character.identity']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, instance: after, events: [result.event] };
}

/**
 * claimQuestReward: completed + rewardState unclaimed. Semua reward
 * divalidasi lebih dulu (akun/stack/funds/currency) sebelum perintah
 * Economy apa pun dijalankan; klaim ditutup QUEST_REWARD_CLAIMED.
 * Klaim ganda idempoten tanpa event.
 */
export function claimQuestReward(manager, instanceId, options = {}) {
  const fn = 'claimQuestReward';
  assertManager(manager, fn);
  const { state } = questView(manager, ['quest.definitions', 'quest.instances', 'economy.accounts', 'economy.inventory']);
  const current = findQuestInstance(state, instanceId);
  if (!current) throw codedError('QUEST_NOT_FOUND', 'instance quest tidak ditemukan: ' + instanceId);
  if (current.status !== 'completed') {
    return { ok: false, reason: 'QUEST_NOT_COMPLETED', instance: canonicalClone(current), events: [] };
  }
  if (current.rewardState === 'claimed') {
    return { ok: true, duplicate: true, instance: canonicalClone(current), events: [] };
  }
  if (current.rewardState === 'none') {
    return { ok: true, changed: false, instance: canonicalClone(current), events: [] };
  }
  const definition = lookupDefinition(state, current.questId, current.questVersion, options);
  if (!definition) throw codedError('QUEST_DEFINITION_NOT_FOUND', 'definisi quest hilang: ' + current.questId);
  // Pra-validasi penuh: tidak ada mutasi sebelum semua lolos.
  const plannedStacks = [];
  for (const reward of definition.rewards) {
    if (reward.kind === 'currency') {
      const from = getAccount(state, reward.fromAccountId);
      const to = getAccount(state, reward.toAccountId);
      if (!from || from.status !== 'active') return { ok: false, reason: 'REWARD_ACCOUNT_INVALID', rewardId: reward.rewardId, events: [] };
      if (!to || to.status !== 'active') return { ok: false, reason: 'REWARD_ACCOUNT_INVALID', rewardId: reward.rewardId, events: [] };
      if (from.currencyId !== reward.currencyId || to.currencyId !== reward.currencyId) {
        return { ok: false, reason: 'REWARD_CURRENCY_MISMATCH', rewardId: reward.rewardId, events: [] };
      }
      if (from.balanceMinor < reward.amountMinor) {
        return { ok: false, reason: 'INSUFFICIENT_FUNDS', rewardId: reward.rewardId, events: [] };
      }
    } else {
      const existing = findInventoryStack(state, reward.ownerRef, reward.itemId, reward.locationRef);
      const targetId = existing
        ? existing.inventoryId + ':r:' + current.id + ':' + reward.rewardId
        : undefined;
      if (targetId && getInventoryStack(state, targetId)) {
        return { ok: false, reason: 'REWARD_STACK_CONFLICT', rewardId: reward.rewardId, events: [] };
      }
      plannedStacks.push({ reward, targetId });
    }
  }
  const events = [];
  for (const reward of definition.rewards) {
    if (reward.kind === 'currency') {
      let posted;
      try {
        posted = postLedgerTransactionReward(manager, reward, current, options);
      } catch (errReward) {
        return { ok: false, reason: errReward.code ?? 'REWARD_FAILED', rewardId: reward.rewardId, events };
      }
      if (!posted.ok) return { ok: false, reason: posted.reason ?? 'REWARD_FAILED', rewardId: reward.rewardId, events };
      events.push(...posted.events);
    } else {
      const planned = plannedStacks.find(p => p.reward === reward);
      const created = createInventoryStack(manager, {
        ...(planned?.targetId ? { inventoryId: planned.targetId } : {}),
        ownerRef: reward.ownerRef, itemId: reward.itemId, locationRef: reward.locationRef,
        quantityMilli: reward.quantityMilli,
      });
      if (!created.ok) return { ok: false, reason: created.reason ?? 'REWARD_FAILED', rewardId: reward.rewardId, events };
      events.push(...created.events);
    }
  }
  const after = { ...canonicalClone(current), rewardState: 'claimed' };
  const { revision } = questView(manager, ['quest.instances']);
  const result = dispatchQuest(manager, 'QUEST_REWARD_CLAIMED', after,
    'Reward quest ' + current.questId + ' diklaim ' + current.ownerRef,
    revision, ['quest.definitions', 'quest.instances', 'economy.accounts', 'economy.inventory']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events };
  events.push(result.event);
  return { ok: true, changed: true, instance: after, events };
}

function postLedgerTransactionReward(manager, reward, instance, options) {
  return postLedgerTransaction(manager, {
    currencyId: reward.currencyId,
    sourceCommandId: 'quest-reward:' + instance.id + ':' + reward.rewardId,
    reasonCode: 'quest-reward',
    postings: [
      { accountId: reward.fromAccountId, deltaMinor: -reward.amountMinor },
      { accountId: reward.toAccountId, deltaMinor: reward.amountMinor },
    ],
  }, { currencies: options.currencies ?? null, tick: options.tick });
}
