// Goal (Blueprint v1.4 §81.2, batch B7b): skema Goal tertutup,
// aturan generasi deterministik atas needs/motives/beliefs dari
// read view, ID kandidat deterministik dari (owner, rule, target,
// triggerTick), duplikat aktif hanya diperbarui lewat updateMode
// terdaftar, deadline gagal tepat di boundary, completion wajib
// bukti predikat objektif terdaftar (tanpa tebakan bahasa alami).
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { bandOfNeed } from '../psychology/public-api.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const GOAL_STATUSES = Object.freeze(['active', 'suspended', 'completed', 'failed', 'cancelled']);
export const GOAL_TERMINAL_STATUSES = Object.freeze(['completed', 'failed', 'cancelled']);
export const GOAL_FIELDS = Object.freeze([
  'id', 'ownerId', 'goalType', 'targetRef', 'status', 'priorityMilli',
  'urgencyMilli', 'createdTick', 'deadlineTick', 'parentGoalId',
  'progressMilli', 'sourceRefs', 'policyVersion',
]);
export const GOAL_RULE_FIELDS = Object.freeze([
  'ruleId', 'requiredNeedBands', 'requiredMotiveTypes',
  'requiredBeliefPredicates', 'goalType', 'targetSelector',
  'basePriorityMilli', 'baseUrgencyMilli', 'deadlineFormula',
  'cooldownTicks', 'maxActivePerOwner', 'updateMode', 'policyVersion',
]);
export const GOAL_UPDATE_MODES = Object.freeze(['refresh-urgency', 'max-priority', 'ignore']);
export const GOAL_TARGET_SELECTOR_KINDS = Object.freeze(['fixed', 'context']);
export const GOAL_DEADLINE_KINDS = Object.freeze(['none', 'afterTicks']);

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
// Koreksi Tahap G: precondition dibaca lewat SystemReadView cognition-engine.
function cognitionView(manager, domains = ['cognition.goals', 'character.needs', 'psychology.motivation', 'knowledge.beliefs', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'cognition-engine');
  const state = { currentTime: { tick: 0 } };
  if (domains.includes('cognition.goals')) state.goals = view.read('cognition.goals');
  if (domains.includes('cognition.plans')) Object.assign(state, view.read('cognition.plans'));
  if (domains.includes('cognition.decisions')) state.decisionRecords = view.read('cognition.decisions');
  if (domains.includes('character.identity')) state.characters = view.read('character.identity');
  if (domains.includes('character.needs')) {
    const needs = view.read('character.needs');
    state.lifeStates = needs.lifeStates;
    state.lifeStatesV2 = needs.lifeStatesV2;
  }
  if (domains.includes('psychology.motivation')) state.motivations = view.read('psychology.motivation');
  if (domains.includes('knowledge.beliefs')) Object.assign(state, view.read('knowledge.beliefs'));
  if (domains.includes('world.time')) state.currentTime = view.read('world.time').currentTime;
  return { state, revision };
}

export function validateGoal(goal, path = 'goal') {
  const errors = [];
  if (!isPlainObject(goal)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: goal === null ? 'null' : typeof goal }] };
  }
  for (const key of Object.keys(goal)) {
    if (!GOAL_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of GOAL_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(goal, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(goal.id)) err(errors, path + '.id', 'string tidak kosong', goal.id);
  if (!isNonEmptyString(goal.ownerId)) err(errors, path + '.ownerId', 'string tidak kosong', goal.ownerId);
  if (!isNonEmptyString(goal.goalType)) err(errors, path + '.goalType', 'string tidak kosong', goal.goalType);
  if (goal.targetRef !== null && !isNonEmptyString(goal.targetRef)) {
    err(errors, path + '.targetRef', 'string tidak kosong | null', goal.targetRef);
  }
  if (!GOAL_STATUSES.includes(goal.status)) {
    err(errors, path + '.status', GOAL_STATUSES.join('|'), goal.status);
  }
  for (const field of ['priorityMilli', 'urgencyMilli', 'progressMilli']) {
    if (!Number.isSafeInteger(goal[field]) || goal[field] < 0 || goal[field] > 100000) {
      err(errors, path + '.' + field, 'integer 0..100000', goal[field]);
    }
  }
  if (!Number.isSafeInteger(goal.createdTick) || goal.createdTick < 0) {
    err(errors, path + '.createdTick', 'integer >= 0', goal.createdTick);
  }
  if (goal.deadlineTick !== null
    && (!Number.isSafeInteger(goal.deadlineTick) || goal.deadlineTick < (goal.createdTick ?? 0))) {
    err(errors, path + '.deadlineTick', 'integer >= createdTick | null', goal.deadlineTick);
  }
  if (goal.parentGoalId !== null && !isNonEmptyString(goal.parentGoalId)) {
    err(errors, path + '.parentGoalId', 'string tidak kosong | null', goal.parentGoalId);
  }
  if (!Array.isArray(goal.sourceRefs) || !stringArrayValid(goal.sourceRefs)) {
    err(errors, path + '.sourceRefs', 'array string unik (boleh kosong)', goal.sourceRefs);
  }
  if (!isNonEmptyString(goal.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', goal.policyVersion);
  return { valid: errors.length === 0, errors };
}

/** ID kandidat goal deterministik (§81.2) dari (owner, rule, target, triggerTick). */
export function createGoalId(ownerId, ruleId, targetRef, triggerTick) {
  if (!isNonEmptyString(ownerId) || !isNonEmptyString(ruleId)) {
    throw new TypeError('createGoalId: ownerId/ruleId wajib string tidak kosong');
  }
  if (targetRef !== null && !isNonEmptyString(targetRef)) {
    throw new TypeError('createGoalId: targetRef wajib string tidak kosong | null');
  }
  if (!Number.isSafeInteger(triggerTick) || triggerTick < 0) {
    throw new RangeError('createGoalId: triggerTick wajib integer >= 0');
  }
  return 'goal_' + hashString53(stableStringify([ownerId, ruleId, targetRef, triggerTick]));
}

export function validateGoalRule(rule, path = 'goalRule') {
  const errors = [];
  if (!isPlainObject(rule)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: rule === null ? 'null' : typeof rule }] };
  }
  for (const key of Object.keys(rule)) {
    if (!GOAL_RULE_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of GOAL_RULE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(rule, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(rule.ruleId)) err(errors, path + '.ruleId', 'string tidak kosong', rule.ruleId);
  if (!Array.isArray(rule.requiredNeedBands)) {
    err(errors, path + '.requiredNeedBands', 'array {needId,band}', typeof rule.requiredNeedBands);
  } else {
    const seen = new Set();
    rule.requiredNeedBands.forEach((band, i) => {
      const bp = path + '.requiredNeedBands[' + i + ']';
      if (!isPlainObject(band)) { err(errors, bp, 'plain object', typeof band); return; }
      for (const key of Object.keys(band)) {
        if (!['needId', 'band'].includes(key)) err(errors, bp + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
      }
      if (!isNonEmptyString(band.needId)) err(errors, bp + '.needId', 'string tidak kosong', band.needId);
      if (!['low', 'mid', 'high'].includes(band.band)) err(errors, bp + '.band', '"low"|"mid"|"high"', band.band);
      if (seen.has(band.needId)) err(errors, bp + '.needId', 'unik per aturan', band.needId);
      seen.add(band.needId);
    });
  }
  for (const field of ['requiredMotiveTypes', 'requiredBeliefPredicates']) {
    if (!stringArrayValid(rule[field])) {
      err(errors, path + '.' + field, 'array string unik (boleh kosong)', rule[field]);
    }
  }
  if (!isNonEmptyString(rule.goalType)) err(errors, path + '.goalType', 'string tidak kosong', rule.goalType);
  const selector = rule.targetSelector;
  if (!isPlainObject(selector) || !GOAL_TARGET_SELECTOR_KINDS.includes(selector.kind)) {
    err(errors, path + '.targetSelector.kind', GOAL_TARGET_SELECTOR_KINDS.join('|'), selector && selector.kind);
  } else {
    for (const key of Object.keys(selector)) {
      if (!['kind', 'value'].includes(key)) err(errors, path + '.targetSelector.' + key, 'tidak ada (schema tertutup)', 'field asing');
    }
    if (selector.kind === 'fixed' && !isNonEmptyString(selector.value)) {
      err(errors, path + '.targetSelector.value', 'string tidak kosong untuk kind fixed', selector.value);
    }
    if (selector.kind === 'context' && selector.value !== undefined) {
      err(errors, path + '.targetSelector.value', 'tidak ada untuk kind context', selector.value);
    }
  }
  for (const field of ['basePriorityMilli', 'baseUrgencyMilli']) {
    if (!Number.isSafeInteger(rule[field]) || rule[field] < 0 || rule[field] > 100000) {
      err(errors, path + '.' + field, 'integer 0..100000', rule[field]);
    }
  }
  const deadline = rule.deadlineFormula;
  if (!isPlainObject(deadline) || !GOAL_DEADLINE_KINDS.includes(deadline.kind)) {
    err(errors, path + '.deadlineFormula.kind', GOAL_DEADLINE_KINDS.join('|'), deadline && deadline.kind);
  } else {
    for (const key of Object.keys(deadline)) {
      if (!['kind', 'ticks'].includes(key)) err(errors, path + '.deadlineFormula.' + key, 'tidak ada (schema tertutup)', 'field asing');
    }
    if (deadline.kind === 'afterTicks'
      && (!Number.isSafeInteger(deadline.ticks) || deadline.ticks < 0)) {
      err(errors, path + '.deadlineFormula.ticks', 'integer >= 0 untuk afterTicks', deadline.ticks);
    }
    if (deadline.kind === 'none' && deadline.ticks !== undefined) {
      err(errors, path + '.deadlineFormula.ticks', 'tidak ada untuk none', deadline.ticks);
    }
  }
  if (!Number.isSafeInteger(rule.cooldownTicks) || rule.cooldownTicks < 0) {
    err(errors, path + '.cooldownTicks', 'integer >= 0', rule.cooldownTicks);
  }
  if (!Number.isSafeInteger(rule.maxActivePerOwner) || rule.maxActivePerOwner < 1) {
    err(errors, path + '.maxActivePerOwner', 'integer >= 1', rule.maxActivePerOwner);
  }
  if (!GOAL_UPDATE_MODES.includes(rule.updateMode)) {
    err(errors, path + '.updateMode', GOAL_UPDATE_MODES.join('|'), rule.updateMode);
  }
  if (!isNonEmptyString(rule.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', rule.policyVersion);
  return { valid: errors.length === 0, errors };
}

export function createGoalRuleRegistry(rules) {
  if (!Array.isArray(rules)) throw new TypeError('createGoalRuleRegistry: rules wajib array');
  const byId = new Map();
  for (const rule of rules) {
    const check = validateGoalRule(rule);
    if (!check.valid) {
      throw codedError('GOAL_RULE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    }
    if (byId.has(rule.ruleId)) {
      throw codedError('GOAL_RULE_DUPLICATE', 'ruleId duplikat: ' + rule.ruleId);
    }
    byId.set(rule.ruleId, Object.freeze({
      ...rule,
      requiredNeedBands: Object.freeze(rule.requiredNeedBands.map(b => Object.freeze({ ...b }))),
      requiredMotiveTypes: Object.freeze([...rule.requiredMotiveTypes]),
      requiredBeliefPredicates: Object.freeze([...rule.requiredBeliefPredicates]),
      targetSelector: Object.freeze({ ...rule.targetSelector }),
      deadlineFormula: Object.freeze({ ...rule.deadlineFormula }),
    }));
  }
  const sorted = [...byId.values()].sort((a, b) => (a.ruleId < b.ruleId ? -1 : 1));
  return Object.freeze({
    get(ruleId) { return byId.get(ruleId) ?? null; },
    has(ruleId) { return byId.has(ruleId); },
    list() { return [...sorted]; },
  });
}

export function resolveGoalRules(input) {
  if (input === null || input === undefined) return createGoalRuleRegistry([]);
  if (typeof input.get === 'function' && typeof input.list === 'function') return input;
  if (Array.isArray(input)) return createGoalRuleRegistry(input);
  throw new TypeError('resolveGoalRules: input wajib registry, array aturan, atau null (kosong)');
}

function conditionsMet(readView, ownerId, rule) {
  if (rule.requiredNeedBands.length > 0) {
    const entry = (Array.isArray(readView.lifeStatesV2) ? readView.lifeStatesV2 : [])
      .find(e => e && e.characterId === ownerId);
    if (!entry) return false;
    for (const { needId, band } of rule.requiredNeedBands) {
      const need = entry.needs && entry.needs[needId];
      if (!need || bandOfNeed(need.valueMilli) !== band) return false;
    }
  }
  if (rule.requiredMotiveTypes.length > 0) {
    const activeTypes = new Set((Array.isArray(readView.motivations) ? readView.motivations : [])
      .filter(m => m && m.characterId === ownerId && m.status === 'active').map(m => m.motiveType));
    if (!rule.requiredMotiveTypes.every(t => activeTypes.has(t))) return false;
  }
  if (rule.requiredBeliefPredicates.length > 0) {
    const predicates = new Set((Array.isArray(readView.beliefs) ? readView.beliefs : [])
      .filter(b => b && b.ownerId === ownerId && b.status === 'active').map(b => b.predicate));
    if (!rule.requiredBeliefPredicates.every(p => predicates.has(p))) return false;
  }
  return true;
}

/**
 * generateGoalCandidates(ownerId, readView, options) (§81.2):
 * murni terhadap read view. options {rules, tick?, targets?:
 * {ruleId: targetRef}, sourceRefsByRule?, parentGoalId?}.
 * Kandidat {decision:'create', ruleId, goal} |
 * {decision:'update', ruleId, goalId, priorityMilli, urgencyMilli,
 * deadlineTick, sourceRefs}.
 */
export function generateGoalCandidates(ownerId, readView, options = {}) {
  if (!isNonEmptyString(ownerId)) throw new TypeError('generateGoalCandidates: ownerId wajib string tidak kosong');
  if (!isPlainObject(readView)) throw new TypeError('generateGoalCandidates: readView wajib objek state');
  const registry = resolveGoalRules(options.rules ?? null);
  const triggerTick = options.tick ?? (isPlainObject(readView.currentTime) ? readView.currentTime.tick : undefined);
  if (!Number.isSafeInteger(triggerTick) || triggerTick < 0) {
    throw new TypeError('generateGoalCandidates: tick wajib integer >= 0 (options.tick/readView.currentTime.tick)');
  }
  const goals = Array.isArray(readView.goals) ? readView.goals : [];
  const candidates = [];
  for (const rule of registry.list()) {
    if (!conditionsMet(readView, ownerId, rule)) continue;
    let targetRef;
    if (rule.targetSelector.kind === 'fixed') {
      targetRef = rule.targetSelector.value;
    } else {
      targetRef = options.targets && isNonEmptyString(options.targets[rule.ruleId])
        ? options.targets[rule.ruleId] : undefined;
      if (targetRef === undefined) continue;
    }
    const sameTriple = goals.filter(g => g && g.ownerId === ownerId
      && g.goalType === rule.goalType && g.targetRef === targetRef);
    const activeSame = sameTriple.find(g => g.status === 'active' || g.status === 'suspended');
    const sourceRefs = [...new Set(options.sourceRefsByRule?.[rule.ruleId] ?? [])]
      .filter(isNonEmptyString).sort();
    const deadlineTick = rule.deadlineFormula.kind === 'afterTicks'
      ? triggerTick + rule.deadlineFormula.ticks : null;
    if (activeSame) {
      if (rule.updateMode === 'ignore') continue;
      const priorityMilli = rule.updateMode === 'max-priority'
        ? Math.max(activeSame.priorityMilli, rule.basePriorityMilli) : activeSame.priorityMilli;
      const urgencyMilli = Math.max(activeSame.urgencyMilli, rule.baseUrgencyMilli);
      candidates.push({
        decision: 'update', ruleId: rule.ruleId, goalId: activeSame.id,
        priorityMilli, urgencyMilli,
        deadlineTick: deadlineTick === null ? activeSame.deadlineTick
          : Math.max(activeSame.deadlineTick ?? -1, deadlineTick),
        sourceRefs: [...new Set([...activeSame.sourceRefs, ...sourceRefs])].sort(),
      });
      continue;
    }
    if (rule.cooldownTicks > 0) {
      const cooling = sameTriple.some(g => g.status !== 'cancelled'
        && Number.isSafeInteger(g.createdTick)
        && g.createdTick > triggerTick - rule.cooldownTicks && g.createdTick <= triggerTick);
      if (cooling) continue;
    }
    const activeCount = goals.filter(g => g && g.ownerId === ownerId
      && g.goalType === rule.goalType && g.status === 'active').length;
    if (activeCount >= rule.maxActivePerOwner) continue;
    candidates.push({
      decision: 'create', ruleId: rule.ruleId,
      goal: {
        id: createGoalId(ownerId, rule.ruleId, targetRef, triggerTick),
        ownerId, goalType: rule.goalType, targetRef,
        status: 'active',
        priorityMilli: rule.basePriorityMilli,
        urgencyMilli: rule.baseUrgencyMilli,
        createdTick: triggerTick,
        deadlineTick,
        parentGoalId: options.parentGoalId ?? null,
        progressMilli: 0,
        sourceRefs,
        policyVersion: rule.policyVersion,
      },
    });
  }
  return candidates;
}

export function findGoal(state, goalId) {
  return (Array.isArray(state.goals) ? state.goals : []).find(g => g && g.id === goalId) ?? null;
}

// --- Draft helpers bersama service & reducer ---

export function applyGoalCreatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.goal)) {
    throw codedError('GOAL_INVALID', 'payload GOAL_CREATED wajib {goal}');
  }
  const check = validateGoal(payload.goal);
  if (!check.valid) {
    throw codedError('GOAL_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.goals)) draft.goals = [];
  if (draft.goals.some(g => g && g.id === payload.goal.id)) {
    throw codedError('GOAL_DUPLICATE', 'goal sudah ada: ' + payload.goal.id);
  }
  draft.goals.push(canonicalClone(payload.goal));
  return canonicalClone(payload.goal);
}

export function applyGoalUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.goal)) {
    throw codedError('GOAL_INVALID', 'payload wajib {goal} after-state penuh');
  }
  const check = validateGoal(payload.goal);
  if (!check.valid) {
    throw codedError('GOAL_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.goals)) draft.goals = [];
  const index = draft.goals.findIndex(g => g && g.id === payload.goal.id);
  if (index < 0) throw codedError('GOAL_NOT_FOUND', 'goal tidak ditemukan: ' + payload.goal.id);
  draft.goals[index] = canonicalClone(payload.goal);
  return canonicalClone(payload.goal);
}

/** Terapkan kandidat generateGoalCandidates ke draft (create/update). */
export function applyGoalCandidatesToDraft(draft, candidates) {
  if (!isPlainObject(draft)) throw new TypeError('applyGoalCandidatesToDraft: draft wajib objek state');
  if (!Array.isArray(candidates)) throw new TypeError('applyGoalCandidatesToDraft: candidates wajib array');
  const applied = [];
  for (const candidate of candidates) {
    if (candidate.decision === 'create') {
      applyGoalCreatedToDraft(draft, { goal: candidate.goal });
      applied.push({ goalId: candidate.goal.id, decision: 'create' });
    } else if (candidate.decision === 'update') {
      const existing = (draft.goals ?? []).find(g => g && g.id === candidate.goalId);
      if (!existing) throw codedError('GOAL_NOT_FOUND', 'goal untuk update tidak ditemukan: ' + candidate.goalId);
      applyGoalUpdatedToDraft(draft, {
        goal: {
          ...canonicalClone(existing),
          priorityMilli: candidate.priorityMilli,
          urgencyMilli: candidate.urgencyMilli,
          deadlineTick: candidate.deadlineTick,
          sourceRefs: candidate.sourceRefs,
        },
      });
      applied.push({ goalId: candidate.goalId, decision: 'update' });
    } else {
      throw codedError('GOAL_INVALID', 'decision kandidat tidak dikenal: ' + String(candidate.decision));
    }
  }
  return applied;
}

export function goalCreatedReducer(draft, event) {
  applyGoalCreatedToDraft(draft, event.payload);
}
export function goalUpdatedReducer(draft, event) {
  applyGoalUpdatedToDraft(draft, event.payload);
}
function terminalReducer(expectedStatus) {
  return (draft, event) => {
    if (!isPlainObject(event.payload) || !isPlainObject(event.payload.goal)
      || event.payload.goal.status !== expectedStatus) {
      throw codedError('GOAL_INVALID', 'payload wajib {goal} berstatus ' + expectedStatus);
    }
    applyGoalUpdatedToDraft(draft, event.payload);
  };
}
export const goalCompletedReducer = terminalReducer('completed');
export const goalFailedReducer = terminalReducer('failed');
export const goalCancelledReducer = terminalReducer('cancelled');

/**
 * upsertGoals(manager, ownerId, options) (§81.6): generate kandidat
 * dari state terkini lalu terapkan lewat GOAL_CREATED/GOAL_UPDATED.
 * options diteruskan ke generateGoalCandidates.
 */
export function upsertGoals(manager, ownerId, options = {}) {
  const fn = 'upsertGoals';
  assertManager(manager, fn);
  const { state } = cognitionView(manager);
  const candidates = generateGoalCandidates(ownerId, state, options);
  if (candidates.length === 0) return { ok: true, candidates, events: [] };
  const events = [];
  for (const candidate of candidates) {
    let result;
    // Revision segar per kandidat: dispatch pendahulu mengubah revision.
    const { revision } = cognitionView(manager, ['cognition.goals']);
    if (candidate.decision === 'create') {
      result = dispatchSystemCommand(manager, {
        systemId: 'cognition-engine', reads: ['cognition.goals', 'character.needs', 'psychology.motivation', 'knowledge.beliefs', 'world.time'], expectedRevision: revision,
        event: {
          type: 'GOAL_CREATED', targetIds: [ownerId], causeType: 'SYSTEM',
          payload: { goal: candidate.goal, ruleId: candidate.ruleId },
          effects: [{ system: 'character-engine', description: 'Goal ' + candidate.goal.goalType + ' dibuat untuk ' + ownerId }],
        },
        mutator: draft => { applyGoalCreatedToDraft(draft, { goal: candidate.goal }); },
      });
    } else {
      const existing = findGoal(state, candidate.goalId);
      const after = {
        ...canonicalClone(existing),
        priorityMilli: candidate.priorityMilli,
        urgencyMilli: candidate.urgencyMilli,
        deadlineTick: candidate.deadlineTick,
        sourceRefs: candidate.sourceRefs,
      };
      result = dispatchSystemCommand(manager, {
        systemId: 'cognition-engine', reads: ['cognition.goals', 'character.needs', 'psychology.motivation', 'knowledge.beliefs', 'world.time'], expectedRevision: revision,
        event: {
          type: 'GOAL_UPDATED', targetIds: [ownerId], causeType: 'SYSTEM',
          payload: { goal: after, ruleId: candidate.ruleId },
          effects: [{ system: 'character-engine', description: 'Goal ' + candidate.goalId + ' diperbarui aturan ' + candidate.ruleId }],
        },
        mutator: draft => { applyGoalUpdatedToDraft(draft, { goal: after }); },
      });
    }
    if (!result.ok) return { ok: false, candidates, failedDecision: candidate.decision, result, events };
    events.push(result.event);
  }
  return { ok: true, candidates, events };
}

function transitionGoal(manager, goalId, statusAfter, eventType, description, extraPayload = {}) {
  const { state, revision } = cognitionView(manager, ['cognition.goals']);
  const goal = findGoal(state, goalId);
  if (!goal) throw codedError('GOAL_NOT_FOUND', 'goal tidak ditemukan: ' + goalId);
  const after = { ...canonicalClone(goal), status: statusAfter };
  const result = dispatchSystemCommand(manager, {
    systemId: 'cognition-engine', reads: ['cognition.goals'], expectedRevision: revision,
    event: {
      type: eventType, targetIds: [goal.ownerId], causeType: 'SYSTEM',
      payload: { goal: after, ...extraPayload },
      effects: [{ system: 'character-engine', description }],
    },
    mutator: draft => { applyGoalUpdatedToDraft(draft, { goal: after }); },
  });
  if (!result.ok) return { ok: false, changed: false, result };
  return { ok: true, changed: true, goal: after, events: [result.event] };
}

/**
 * completeGoal(manager, goalId, proof, options) (§81.2/81.6):
 * proof {objectiveType, evidenceEventIds[]} wajib cocok dengan
 * predikat objektif terdaftar untuk goalType (options.objectivePredicates:
 * {goalType: {objectiveType, test(readView, goal)}}) dan test(readView,
 * goal) === true. Bukti tak cocok → throw sebelum transaksi.
 * Anak aktif wajib completed kecuali options.parentPolicy ===
 * 'any-child-completed' dengan ≥1 anak completed.
 */
export function completeGoal(manager, goalId, proof, options = {}) {
  const fn = 'completeGoal';
  assertManager(manager, fn);
  if (!isNonEmptyString(goalId)) throw new TypeError(fn + ': goalId wajib string tidak kosong');
  if (!isPlainObject(proof) || !isNonEmptyString(proof.objectiveType)
    || !Array.isArray(proof.evidenceEventIds) || proof.evidenceEventIds.some(id => !isNonEmptyString(id))) {
    throw new TypeError(fn + ': proof wajib {objectiveType string, evidenceEventIds string[]}'); 
  }
  const { state } = cognitionView(manager, ['cognition.goals']);
  const goal = findGoal(state, goalId);
  if (!goal) throw codedError('GOAL_NOT_FOUND', 'goal tidak ditemukan: ' + goalId);
  if (GOAL_TERMINAL_STATUSES.includes(goal.status)) {
    throw codedError('GOAL_INVALID', 'goal terminal tidak dapat diselesaikan: ' + goalId + ' (' + goal.status + ')');
  }
  const registered = options.objectivePredicates?.[goal.goalType];
  if (!registered || registered.objectiveType !== proof.objectiveType || typeof registered.test !== 'function') {
    throw codedError('GOAL_OBJECTIVE_UNPROVEN',
      'objectiveType bukti tidak cocok dengan predikat terdaftar goalType ' + goal.goalType);
  }
  if (registered.test(canonicalClone(state), canonicalClone(goal)) !== true) {
    throw codedError('GOAL_OBJECTIVE_UNPROVEN', 'predikat objektif goalType ' + goal.goalType + ' belum terpenuhi');
  }
  const children = (Array.isArray(state.goals) ? state.goals : [])
    .filter(g => g && g.parentGoalId === goalId && g.status !== 'cancelled');
  if (children.length > 0) {
    if (options.parentPolicy === 'any-child-completed') {
      if (!children.some(c => c.status === 'completed')) {
        throw codedError('GOAL_OBJECTIVE_UNPROVEN', 'parentPolicy any-child-completed: belum ada anak completed');
      }
    } else if (!children.every(c => c.status === 'completed')) {
      throw codedError('GOAL_OBJECTIVE_UNPROVEN', 'seluruh anak goal harus completed sebelum parent selesai');
    }
  }
  return transitionGoal(manager, goalId, 'completed', 'GOAL_COMPLETED',
    'Goal ' + goalId + ' selesai', { proof: canonicalClone(proof) });
}

/** Batalkan goal aktif/suspended (terminal tidak dapat diubah). */
export function cancelGoal(manager, goalId) {
  const { state } = cognitionView(manager, ['cognition.goals']);
  const goal = findGoal(state, goalId);
  if (!goal) throw codedError('GOAL_NOT_FOUND', 'goal tidak ditemukan: ' + goalId);
  if (GOAL_TERMINAL_STATUSES.includes(goal.status)) {
    throw codedError('GOAL_INVALID', 'goal terminal tidak dapat dibatalkan: ' + goalId);
  }
  return transitionGoal(manager, goalId, 'cancelled', 'GOAL_CANCELLED', 'Goal ' + goalId + ' dibatalkan');
}

/** Suspend/resume goal via GOAL_UPDATED (hanya active↔suspended). */
export function setGoalSuspended(manager, goalId, suspended) {
  const { state } = cognitionView(manager, ['cognition.goals']);
  const goal = findGoal(state, goalId);
  if (!goal) throw codedError('GOAL_NOT_FOUND', 'goal tidak ditemukan: ' + goalId);
  const target = suspended ? 'suspended' : 'active';
  if (GOAL_TERMINAL_STATUSES.includes(goal.status)) {
    throw codedError('GOAL_INVALID', 'goal terminal tidak dapat diubah statusnya: ' + goalId);
  }
  if (goal.status === target) return { ok: true, changed: false, goal: canonicalClone(goal), events: [] };
  return transitionGoal(manager, goalId, target, 'GOAL_UPDATED',
    'Goal ' + goalId + ' → ' + target);
}

/**
 * sweepGoalDeadlines(manager): goal aktif/suspended dengan
 * deadlineTick <= tick kini → failed (boundary T gagal di T, §81.2).
 * Mengembalikan {failedIds, events}.
 */
export function sweepGoalDeadlines(manager) {
  const fn = 'sweepGoalDeadlines';
  assertManager(manager, fn);
  const { state } = cognitionView(manager, ['cognition.goals', 'world.time']);
  const nowTick = state.currentTime.tick;
  const due = (Array.isArray(state.goals) ? state.goals : [])
    .filter(g => g && (g.status === 'active' || g.status === 'suspended')
      && g.deadlineTick !== null && g.deadlineTick <= nowTick)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const failedIds = [];
  const events = [];
  for (const goal of due) {
    const result = transitionGoal(manager, goal.id, 'failed', 'GOAL_FAILED',
      'Goal ' + goal.id + ' gagal pada deadline tick ' + goal.deadlineTick);
    if (!result.ok) return { ok: false, failedIds, events, result };
    failedIds.push(goal.id);
    events.push(result.events[0]);
  }
  return { ok: true, failedIds, events };
}
