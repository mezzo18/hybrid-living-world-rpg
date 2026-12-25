// Planner (Blueprint v1.4 §81.5, batch B7b): forward uniform-cost
// search deterministik atas ringkasan precondition/effect aksi
// (Action Registry penuh adalah B9 — pemanggil memasok ringkasan).
// Batas OD-07: maks 16 step, depth 8, 256 expansions per siklus;
// budget habis mengembalikan PLANNER_BUDGET_EXCEEDED, bukan rencana
// parsial. Precondition langkah diperiksa ulang saat eksekusi;
// replan cooldown 15 tick, maks 3 upaya per tick; kegagalan langkah
// tidak pernah menghapus goal.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { validateGoal, findGoal } from './goal.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const PLAN_STATUSES = Object.freeze(['proposed', 'active', 'blocked', 'completed', 'failed', 'cancelled']);
export const PLAN_STEP_STATUSES = Object.freeze(['pending', 'running', 'completed', 'failed', 'skipped']);
export const PLAN_FIELDS = Object.freeze([
  'id', 'ownerId', 'goalId', 'status', 'stepIds', 'currentStepIndex',
  'createdTick', 'updatedTick', 'retryCount', 'nextEvaluationTick', 'policyVersion',
]);
export const PLAN_STEP_FIELDS = Object.freeze([
  'id', 'actionId', 'targetRef', 'parameters', 'status', 'preconditionIds',
  'expectedDurationTicks', 'startedTick', 'completedTick',
]);
export const PLANNER_DEFAULT_BUDGET = Object.freeze({
  maxExpansions: 256, maxDepth: 8, maxSteps: 16,
});
export const PLAN_REPLAN_COOLDOWN_TICKS = 15;
export const PLAN_MAX_REPLAN_PER_TICK = 3;
export const PLANNER_ERRORS = Object.freeze({
  NO_PLAN: 'NO_PLAN',
  BUDGET_EXCEEDED: 'PLANNER_BUDGET_EXCEEDED',
});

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
// Koreksi Tahap G: precondition dibaca lewat SystemReadView cognition-engine.
function plannerView(manager, domains = ['cognition.goals', 'cognition.plans', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'cognition-engine');
  const state = { currentTime: { tick: 0 } };
  if (domains.includes('cognition.goals')) state.goals = view.read('cognition.goals');
  if (domains.includes('cognition.plans')) Object.assign(state, view.read('cognition.plans'));
  if (domains.includes('world.time')) state.currentTime = view.read('world.time').currentTime;
  return { state, revision };
}
function stringArrayValid(v) {
  return Array.isArray(v) && v.every(isNonEmptyString) && new Set(v).size === v.length;
}
function isJsonSafe(v, seen = new Set()) {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (typeof v !== 'object') return false;
  if (seen.has(v)) return false;
  seen.add(v);
  const ok = Array.isArray(v) ? v.every(x => isJsonSafe(x, seen)) : Object.values(v).every(x => isJsonSafe(x, seen));
  seen.delete(v);
  return ok;
}

export function validatePlan(plan, path = 'plan') {
  const errors = [];
  if (!isPlainObject(plan)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: plan === null ? 'null' : typeof plan }] };
  }
  for (const key of Object.keys(plan)) {
    if (!PLAN_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of PLAN_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(plan, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(plan.id)) err(errors, path + '.id', 'string tidak kosong', plan.id);
  if (!isNonEmptyString(plan.ownerId)) err(errors, path + '.ownerId', 'string tidak kosong', plan.ownerId);
  if (!isNonEmptyString(plan.goalId)) err(errors, path + '.goalId', 'string tidak kosong', plan.goalId);
  if (!PLAN_STATUSES.includes(plan.status)) err(errors, path + '.status', PLAN_STATUSES.join('|'), plan.status);
  if (!stringArrayValid(plan.stepIds)) err(errors, path + '.stepIds', 'array string unik', plan.stepIds);
  if (!Number.isSafeInteger(plan.currentStepIndex) || plan.currentStepIndex < 0
    || (Array.isArray(plan.stepIds) && plan.currentStepIndex > plan.stepIds.length)) {
    err(errors, path + '.currentStepIndex', 'integer 0..stepIds.length', plan.currentStepIndex);
  }
  for (const field of ['createdTick', 'updatedTick', 'nextEvaluationTick']) {
    if (!Number.isSafeInteger(plan[field]) || plan[field] < 0) err(errors, path + '.' + field, 'integer >= 0', plan[field]);
  }
  if (Number.isSafeInteger(plan.updatedTick) && Number.isSafeInteger(plan.createdTick) && plan.updatedTick < plan.createdTick) {
    err(errors, path + '.updatedTick', '>= createdTick', plan.updatedTick);
  }
  if (!Number.isSafeInteger(plan.retryCount) || plan.retryCount < 0) err(errors, path + '.retryCount', 'integer >= 0', plan.retryCount);
  if (!isNonEmptyString(plan.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', plan.policyVersion);
  return { valid: errors.length === 0, errors };
}

export function validatePlanStep(step, path = 'planStep') {
  const errors = [];
  if (!isPlainObject(step)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: step === null ? 'null' : typeof step }] };
  }
  for (const key of Object.keys(step)) {
    if (!PLAN_STEP_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of PLAN_STEP_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(step, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(step.id)) err(errors, path + '.id', 'string tidak kosong', step.id);
  if (!isNonEmptyString(step.actionId)) err(errors, path + '.actionId', 'string tidak kosong', step.actionId);
  if (step.targetRef !== null && !isNonEmptyString(step.targetRef)) err(errors, path + '.targetRef', 'string tidak kosong | null', step.targetRef);
  if (!isPlainObject(step.parameters) || !isJsonSafe(step.parameters)) err(errors, path + '.parameters', 'plain object JSON-safe', typeof step.parameters);
  if (!PLAN_STEP_STATUSES.includes(step.status)) err(errors, path + '.status', PLAN_STEP_STATUSES.join('|'), step.status);
  if (!stringArrayValid(step.preconditionIds)) err(errors, path + '.preconditionIds', 'array string unik', step.preconditionIds);
  if (!Number.isSafeInteger(step.expectedDurationTicks) || step.expectedDurationTicks < 0) {
    err(errors, path + '.expectedDurationTicks', 'integer >= 0', step.expectedDurationTicks);
  }
  for (const field of ['startedTick', 'completedTick']) {
    if (step[field] !== null && (!Number.isSafeInteger(step[field]) || step[field] < 0)) {
      err(errors, path + '.' + field, 'integer >= 0 | null', step[field]);
    }
  }
  if (Number.isSafeInteger(step.startedTick) && Number.isSafeInteger(step.completedTick) && step.completedTick < step.startedTick) {
    err(errors, path + '.completedTick', '>= startedTick', step.completedTick);
  }
  return { valid: errors.length === 0, errors };
}

export function createPlanId(ownerId, goalId, createdTick) {
  if (!isNonEmptyString(ownerId) || !isNonEmptyString(goalId)) {
    throw new TypeError('createPlanId: ownerId/goalId wajib string tidak kosong');
  }
  if (!Number.isSafeInteger(createdTick) || createdTick < 0) throw new RangeError('createPlanId: createdTick wajib integer >= 0');
  return 'plan_' + hashString53(ownerId + '|' + goalId + '|' + createdTick);
}

export function findPlan(state, planId) {
  return (Array.isArray(state.plans) ? state.plans : []).find(p => p && p.id === planId) ?? null;
}
export function findPlanStep(state, stepId) {
  return (Array.isArray(state.planSteps) ? state.planSteps : []).find(s => s && s.id === stepId) ?? null;
}

function validateActionSummary(summary, index) {
  const p = 'actions[' + index + ']';
  if (!isPlainObject(summary)) throw new TypeError('planGoalCreation: ' + p + ' wajib objek');
  if (!isNonEmptyString(summary.actionId)) throw new TypeError('planGoalCreation: ' + p + '.actionId wajib string tidak kosong');
  for (const field of ['preconditionIds', 'effectIds']) {
    if (!stringArrayValid(summary[field])) {
      throw new TypeError('planGoalCreation: ' + p + '.' + field + ' wajib array string unik');
    }
  }
  if (summary.expectedDurationTicks !== undefined
    && (!Number.isSafeInteger(summary.expectedDurationTicks) || summary.expectedDurationTicks < 0)) {
    throw new RangeError('planGoalCreation: ' + p + '.expectedDurationTicks wajib integer >= 0');
  }
  if (summary.costMilli !== undefined
    && (!Number.isSafeInteger(summary.costMilli) || summary.costMilli < 0)) {
    throw new RangeError('planGoalCreation: ' + p + '.costMilli wajib integer >= 0');
  }
  if (summary.targetRef !== undefined && summary.targetRef !== null && !isNonEmptyString(summary.targetRef)) {
    throw new TypeError('planGoalCreation: ' + p + '.targetRef wajib string tidak kosong | null');
  }
  if (summary.parameters !== undefined && (!isPlainObject(summary.parameters) || !isJsonSafe(summary.parameters))) {
    throw new TypeError('planGoalCreation: ' + p + '.parameters wajib plain object JSON-safe');
  }
  return {
    actionId: summary.actionId,
    preconditionIds: [...summary.preconditionIds],
    effectIds: [...summary.effectIds],
    expectedDurationTicks: summary.expectedDurationTicks ?? 0,
    costMilli: summary.costMilli ?? 0,
    targetRef: summary.targetRef ?? null,
    parameters: summary.parameters ?? {},
  };
}

function compareSequences(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return a.length - b.length;
}
function compareNodes(a, b) {
  return (a.totalCost - b.totalCost)
    || (a.depth - b.depth)
    || compareSequences(a.sequence, b.sequence);
}
function factsKey(facts) {
  return [...facts].sort().join('\u0001');
}

/**
 * planGoalCreation(goal, readView, options) MURNI (§81.5).
 * options {actions, initialFacts, goalEffectId|goalEffectByType,
 *   budget:{maxExpansions,maxDepth,maxSteps}, tick, retryCount,
 *   policyVersion}. Return sukses {ok:true, plan, steps, expansions};
 * gagal {ok:false, error:'NO_PLAN'|'PLANNER_BUDGET_EXCEEDED', expansions}.
 */
export function planGoalCreation(goal, readView, options = {}) {
  const fn = 'planGoalCreation';
  const goalCheck = validateGoal(goal);
  if (!goalCheck.valid) {
    throw codedError('GOAL_INVALID', goalCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(options.actions)) throw new TypeError(fn + ': options.actions wajib array ringkasan aksi');
  const actions = options.actions.map(validateActionSummary);
  const goalEffectId = options.goalEffectId
    ?? (options.goalEffectByType ? options.goalEffectByType[goal.goalType] : undefined);
  if (!isNonEmptyString(goalEffectId)) throw new TypeError(fn + ': goalEffectId wajib string tidak kosong');
  if (!Array.isArray(options.initialFacts) || options.initialFacts.some(f => !isNonEmptyString(f))) {
    throw new TypeError(fn + ': options.initialFacts wajib array string');
  }
  const budget = { ...PLANNER_DEFAULT_BUDGET, ...(options.budget ?? {}) };
  for (const field of ['maxExpansions', 'maxDepth', 'maxSteps']) {
    if (!Number.isSafeInteger(budget[field]) || budget[field] < 0) {
      throw new RangeError(fn + ': budget.' + field + ' wajib integer >= 0');
    }
  }
  const tick = options.tick
    ?? (isPlainObject(readView) && isPlainObject(readView.currentTime) ? readView.currentTime.tick : undefined)
    ?? goal.createdTick;
  if (!Number.isSafeInteger(tick) || tick < 0) throw new RangeError(fn + ': tick wajib integer >= 0');
  const retryCount = options.retryCount ?? 0;
  if (!Number.isSafeInteger(retryCount) || retryCount < 0) throw new RangeError(fn + ': retryCount wajib integer >= 0');
  const policyVersion = options.policyVersion ?? goal.policyVersion;
  const planId = createPlanId(goal.ownerId, goal.id, tick);
  const stepIdFor = index => planId + '#s' + index + (retryCount > 0 ? 'r' + retryCount : '');

  let expansions = 0;
  const queue = [{
    facts: new Set(options.initialFacts), sequence: [], actionsSeq: [],
    totalCost: 0, depth: 0,
  }];
  const visited = new Map();
  let found = null;
  while (queue.length > 0) {
    queue.sort(compareNodes);
    const node = queue.shift();
    if (node.facts.has(goalEffectId)) {
      found = node;
      break;
    }
    const key = factsKey(node.facts) + '|' + node.depth;
    if (visited.has(key) && visited.get(key) <= node.totalCost) continue;
    visited.set(key, node.totalCost);
    if (expansions >= budget.maxExpansions) {
      return { ok: false, error: PLANNER_ERRORS.BUDGET_EXCEEDED, expansions };
    }
    expansions += 1;
    if (node.depth >= budget.maxDepth || node.sequence.length >= budget.maxSteps) continue;
    const applicable = actions
      .filter(a => a.preconditionIds.every(p => node.facts.has(p)))
      .sort((a, b) => (a.actionId < b.actionId ? -1 : (a.actionId > b.actionId ? 1 : 0)));
    for (const action of applicable) {
      const facts = new Set(node.facts);
      for (const effect of action.effectIds) facts.add(effect);
      queue.push({
        facts,
        sequence: [...node.sequence, action.actionId],
        actionsSeq: [...node.actionsSeq, action],
        totalCost: node.totalCost + action.costMilli,
        depth: node.depth + 1,
      });
    }
  }
  if (!found) return { ok: false, error: PLANNER_ERRORS.NO_PLAN, expansions };
  if (found.actionsSeq.length > budget.maxSteps || found.depth > budget.maxDepth) {
    return { ok: false, error: PLANNER_ERRORS.NO_PLAN, expansions };
  }
  const steps = found.actionsSeq.map((action, i) => ({
    id: stepIdFor(i),
    actionId: action.actionId,
    targetRef: action.targetRef,
    parameters: canonicalClone(action.parameters),
    status: 'pending',
    preconditionIds: [...action.preconditionIds],
    expectedDurationTicks: action.expectedDurationTicks,
    startedTick: null,
    completedTick: null,
  }));
  const plan = {
    id: planId,
    ownerId: goal.ownerId,
    goalId: goal.id,
    status: 'proposed',
    stepIds: steps.map(s => s.id),
    currentStepIndex: 0,
    createdTick: tick,
    updatedTick: tick,
    retryCount,
    nextEvaluationTick: tick,
    policyVersion,
  };
  return { ok: true, plan, steps, expansions };
}

// --- Draft helpers bersama service & reducer ---

export function applyPlanCreatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.plan) || !Array.isArray(payload.steps)) {
    throw codedError('PLAN_INVALID', 'payload PLAN_CREATED wajib {plan, steps}');
  }
  const planCheck = validatePlan(payload.plan);
  if (!planCheck.valid) throw codedError('PLAN_INVALID', planCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  for (const [i, step] of payload.steps.entries()) {
    const stepCheck = validatePlanStep(step, 'planStep[' + i + ']');
    if (!stepCheck.valid) throw codedError('PLAN_INVALID', stepCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  const stepIds = payload.steps.map(s => s.id);
  if (!Array.isArray(payload.plan.stepIds) || stepIds.length !== payload.plan.stepIds.length
    || stepIds.some((id, i) => id !== payload.plan.stepIds[i])) {
    throw codedError('PLAN_INVALID', 'steps wajib persis mengikuti plan.stepIds');
  }
  if (!Array.isArray(draft.plans)) draft.plans = [];
  if (!Array.isArray(draft.planSteps)) draft.planSteps = [];
  if (draft.plans.some(p => p && p.id === payload.plan.id)) throw codedError('PLAN_DUPLICATE', 'plan sudah ada: ' + payload.plan.id);
  for (const step of payload.steps) {
    if (draft.planSteps.some(s => s && s.id === step.id)) throw codedError('PLAN_DUPLICATE', 'plan step sudah ada: ' + step.id);
  }
  draft.plans.push(canonicalClone(payload.plan));
  for (const step of payload.steps) draft.planSteps.push(canonicalClone(step));
  return canonicalClone(payload.plan);
}

export function applyPlanUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.plan)) {
    throw codedError('PLAN_INVALID', 'payload wajib {plan} after-state penuh');
  }
  const check = validatePlan(payload.plan);
  if (!check.valid) throw codedError('PLAN_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.plans)) draft.plans = [];
  const index = draft.plans.findIndex(p => p && p.id === payload.plan.id);
  if (index < 0) throw codedError('PLAN_NOT_FOUND', 'plan tidak ditemukan: ' + payload.plan.id);
  draft.plans[index] = canonicalClone(payload.plan);
  return canonicalClone(payload.plan);
}

export function applyPlanStepUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.step)) {
    throw codedError('PLAN_INVALID', 'payload wajib {step} after-state penuh');
  }
  const check = validatePlanStep(payload.step);
  if (!check.valid) throw codedError('PLAN_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.planSteps)) draft.planSteps = [];
  const index = draft.planSteps.findIndex(s => s && s.id === payload.step.id);
  if (index < 0) throw codedError('PLAN_NOT_FOUND', 'plan step tidak ditemukan: ' + payload.step.id);
  draft.planSteps[index] = canonicalClone(payload.step);
  return canonicalClone(payload.step);
}

export function applyPlanStepWithPlanToDraft(draft, payload) {
  applyPlanStepUpdatedToDraft(draft, payload);
  applyPlanUpdatedToDraft(draft, payload);
}

export function applyPlanReplannedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.plan) || !Array.isArray(payload.steps)) {
    throw codedError('PLAN_INVALID', 'payload PLAN_REPLANNED wajib {plan, steps}');
  }
  const planCheck = validatePlan(payload.plan);
  if (!planCheck.valid) throw codedError('PLAN_INVALID', planCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  for (const [i, step] of payload.steps.entries()) {
    const stepCheck = validatePlanStep(step, 'planStep[' + i + ']');
    if (!stepCheck.valid) throw codedError('PLAN_INVALID', stepCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.plans)) draft.plans = [];
  if (!Array.isArray(draft.planSteps)) draft.planSteps = [];
  const index = draft.plans.findIndex(p => p && p.id === payload.plan.id);
  if (index < 0) throw codedError('PLAN_NOT_FOUND', 'plan tidak ditemukan: ' + payload.plan.id);
  for (const step of payload.steps) {
    if (draft.planSteps.some(s => s && s.id === step.id)) throw codedError('PLAN_DUPLICATE', 'plan step sudah ada: ' + step.id);
  }
  draft.plans[index] = canonicalClone(payload.plan);
  for (const step of payload.steps) draft.planSteps.push(canonicalClone(step));
  return canonicalClone(payload.plan);
}

export function planCreatedReducer(draft, event) {
  applyPlanCreatedToDraft(draft, event.payload);
}
export function planActivatedReducer(draft, event) {
  applyPlanUpdatedToDraft(draft, event.payload);
}
export function planStepStartedReducer(draft, event) {
  applyPlanStepWithPlanToDraft(draft, event.payload);
}
export function planStepCompletedReducer(draft, event) {
  applyPlanStepWithPlanToDraft(draft, event.payload);
}
export function planStepFailedReducer(draft, event) {
  applyPlanStepWithPlanToDraft(draft, event.payload);
}
export function planBlockedReducer(draft, event) {
  applyPlanUpdatedToDraft(draft, event.payload);
}
export function planReplannedReducer(draft, event) {
  applyPlanReplannedToDraft(draft, event.payload);
}

// --- Services ---

function nowTick(state, options) {
  return options.tick ?? state.currentTime.tick;
}
function planAfter(plan, changes) {
  return { ...canonicalClone(plan), ...changes };
}
function dispatchPlanEvent(manager, type, payload, description, apply) {
  const reads = ['cognition.goals', 'cognition.plans', 'world.time'];
  const { revision } = plannerView(manager, reads);
  return dispatchSystemCommand(manager, {
    systemId: 'cognition-engine', reads, expectedRevision: revision,
    event: {
      type, targetIds: [payload.plan.ownerId], causeType: 'SYSTEM', payload,
      effects: [{ system: 'character-engine', description }],
    },
    mutator: apply,
  });
}

/** createPlan(manager, goalId, options): evaluasi murni dulu; gagal planner = tanpa event. */
export function createPlan(manager, goalId, options = {}) {
  const fn = 'createPlan';
  assertManager(manager, fn);
  const { state } = plannerView(manager);
  const goal = findGoal(state, goalId);
  if (!goal) throw codedError('GOAL_NOT_FOUND', 'goal tidak ditemukan: ' + goalId);
  if (goal.status !== 'active') throw codedError('GOAL_INVALID', 'plan hanya untuk goal active: ' + goalId);
  const tick = nowTick(state, options);
  const generated = planGoalCreation(goal, state, { ...options, tick });
  if (!generated.ok) return { ok: false, error: generated.error, expansions: generated.expansions, events: [] };
  const result = dispatchPlanEvent(manager, 'PLAN_CREATED',
    { plan: generated.plan, steps: generated.steps },
    'Rencana ' + generated.plan.id + ' dibuat untuk goal ' + goalId,
    draft => { applyPlanCreatedToDraft(draft, { plan: generated.plan, steps: generated.steps }); });
  if (!result.ok) return { ok: false, error: 'DISPATCH_FAILED', result, events: [] };
  return {
    ok: true, plan: generated.plan, steps: generated.steps,
    expansions: generated.expansions, events: [result.event],
  };
}

export function activatePlan(manager, planId, options = {}) {
  const fn = 'activatePlan';
  assertManager(manager, fn);
  const { state } = plannerView(manager);
  const plan = findPlan(state, planId);
  if (!plan) throw codedError('PLAN_NOT_FOUND', 'plan tidak ditemukan: ' + planId);
  if (plan.status !== 'proposed') throw codedError('PLAN_INVALID', 'activatePlan hanya dari proposed: ' + planId);
  const tick = nowTick(state, options);
  const after = planAfter(plan, { status: 'active', updatedTick: tick });
  const result = dispatchPlanEvent(manager, 'PLAN_ACTIVATED', { plan: after },
    'Rencana ' + planId + ' diaktifkan',
    draft => { applyPlanUpdatedToDraft(draft, { plan: after }); });
  if (!result.ok) return { ok: false, result, events: [] };
  return { ok: true, plan: after, events: [result.event] };
}

function currentStepOf(state, plan) {
  const stepId = plan.stepIds[plan.currentStepIndex];
  return stepId ? findPlanStep(state, stepId) : null;
}
function preconditionsMet(step, facts) {
  if (!Array.isArray(facts)) return true;
  return step.preconditionIds.every(p => facts.includes(p));
}
function blockPlan(manager, plan, tick, reason) {
  const after = planAfter(plan, {
    status: 'blocked', updatedTick: tick,
    nextEvaluationTick: tick + PLAN_REPLAN_COOLDOWN_TICKS,
  });
  const result = dispatchPlanEvent(manager, 'PLAN_BLOCKED', { plan: after, reason },
    'Rencana ' + plan.id + ' terblokir (' + reason + ')',
    draft => { applyPlanUpdatedToDraft(draft, { plan: after }); });
  if (!result.ok) return { ok: false, reason, result, events: [] };
  return { ok: false, reason, plan: after, events: [result.event] };
}

/**
 * startPlanStep(manager, planId, options{facts?, tick?}):
 * precondition langkah kini diperiksa ulang terhadap options.facts
 * (bila diberikan); tak terpenuhi → PLAN_BLOCKED + cooldown 15.
 */
export function startPlanStep(manager, planId, options = {}) {
  const fn = 'startPlanStep';
  assertManager(manager, fn);
  const { state } = plannerView(manager);
  const plan = findPlan(state, planId);
  if (!plan) throw codedError('PLAN_NOT_FOUND', 'plan tidak ditemukan: ' + planId);
  if (plan.status !== 'active') throw codedError('PLAN_INVALID', 'startPlanStep hanya untuk plan active: ' + planId);
  const step = currentStepOf(state, plan);
  if (!step) throw codedError('PLAN_INVALID', 'plan tidak punya langkah kini: ' + planId);
  if (step.status !== 'pending') throw codedError('PLAN_INVALID', 'langkah kini bukan pending: ' + step.id);
  const tick = nowTick(state, options);
  if (!preconditionsMet(step, options.facts)) {
    return blockPlan(manager, plan, tick, 'PRECONDITION_UNMET');
  }
  const stepAfter = { ...canonicalClone(step), status: 'running', startedTick: tick };
  const planAfterState = planAfter(plan, { updatedTick: tick });
  const result = dispatchPlanEvent(manager, 'PLAN_STEP_STARTED', { plan: planAfterState, step: stepAfter },
    'Langkah ' + step.id + ' dimulai',
    draft => { applyPlanStepWithPlanToDraft(draft, { plan: planAfterState, step: stepAfter }); });
  if (!result.ok) return { ok: false, result, events: [] };
  return { ok: true, plan: planAfterState, step: stepAfter, events: [result.event] };
}

/**
 * advancePlan(manager, planId, outcome, options{facts?, tick?}):
 * outcome 'completed'|'failed'|'skipped' (atau {result}). Precondition
 * langkah kini diperiksa ulang terhadap options.facts bila diberikan.
 * completed/skipped maju ke langkah berikut (langkah terakhir →
 * plan completed); failed → PLAN_STEP_FAILED + plan blocked; goal
 * tidak disentuh.
 */
export function advancePlan(manager, planId, outcome, options = {}) {
  const fn = 'advancePlan';
  assertManager(manager, fn);
  const resultName = typeof outcome === 'string' ? outcome
    : (isPlainObject(outcome) ? outcome.result : undefined);
  if (!['completed', 'failed', 'skipped'].includes(resultName)) {
    throw new TypeError(fn + ": outcome wajib 'completed'|'failed'|'skipped' (atau {result})");
  }
  const { state } = plannerView(manager);
  const plan = findPlan(state, planId);
  if (!plan) throw codedError('PLAN_NOT_FOUND', 'plan tidak ditemukan: ' + planId);
  if (plan.status !== 'active' && plan.status !== 'proposed') {
    throw codedError('PLAN_INVALID', 'advancePlan hanya untuk plan proposed/active: ' + planId);
  }
  const step = currentStepOf(state, plan);
  if (!step) throw codedError('PLAN_INVALID', 'plan tidak punya langkah kini: ' + planId);
  if (step.status !== 'running' && step.status !== 'pending') {
    throw codedError('PLAN_INVALID', 'langkah kini sudah final: ' + step.id);
  }
  const tick = nowTick(state, options);
  if (!preconditionsMet(step, options.facts)) {
    return blockPlan(manager, plan, tick, 'PRECONDITION_UNMET');
  }
  const stepAfter = {
    ...canonicalClone(step),
    status: resultName === 'completed' ? 'completed' : resultName,
    completedTick: tick,
    ...(step.startedTick === null ? { startedTick: tick } : {}),
  };
  if (resultName === 'failed') {
    const planAfterState = planAfter(plan, {
      status: 'blocked', updatedTick: tick,
      nextEvaluationTick: tick + PLAN_REPLAN_COOLDOWN_TICKS,
    });
    const result = dispatchPlanEvent(manager, 'PLAN_STEP_FAILED', { plan: planAfterState, step: stepAfter },
      'Langkah ' + step.id + ' gagal; rencana terblokir',
      draft => { applyPlanStepWithPlanToDraft(draft, { plan: planAfterState, step: stepAfter }); });
    if (!result.ok) return { ok: false, result, events: [] };
    return { ok: true, plan: planAfterState, step: stepAfter, events: [result.event] };
  }
  const nextIndex = plan.currentStepIndex + 1;
  const finished = nextIndex >= plan.stepIds.length;
  const planAfterState = planAfter(plan, {
    currentStepIndex: Math.min(nextIndex, plan.stepIds.length),
    status: finished ? 'completed' : plan.status,
    updatedTick: tick,
  });
  const result = dispatchPlanEvent(manager, 'PLAN_STEP_COMPLETED',
    { plan: planAfterState, step: stepAfter, outcome: resultName },
    'Langkah ' + step.id + ' ' + resultName,
    draft => { applyPlanStepWithPlanToDraft(draft, { plan: planAfterState, step: stepAfter }); });
  if (!result.ok) return { ok: false, result, events: [] };
  return { ok: true, plan: planAfterState, step: stepAfter, events: [result.event] };
}

/**
 * replanPlan(manager, planId, options{actions, initialFacts|facts,
 *   goalEffectId|goalEffectByType, budget?, tick?}): hanya untuk plan
 * blocked. Cooldown 15 tick ditegakkan; maks 3 replan sukses per tick
 * (retryCount terincrement & updatedTick===tick kini → upaya ke-4 di
 * tick sama ditolak). Generate ulang memakai retryCount+1 sehingga
 * ID langkah baru tidak bertabrakan.
 */
export function replanPlan(manager, planId, options = {}) {
  const fn = 'replanPlan';
  assertManager(manager, fn);
  const { state } = plannerView(manager);
  const plan = findPlan(state, planId);
  if (!plan) throw codedError('PLAN_NOT_FOUND', 'plan tidak ditemukan: ' + planId);
  if (plan.status !== 'blocked') throw codedError('PLAN_INVALID', 'replanPlan hanya untuk plan blocked: ' + planId);
  const tick = nowTick(state, options);
  if (tick < plan.nextEvaluationTick) {
    return { ok: false, reason: 'REPLAN_COOLDOWN', nextEvaluationTick: plan.nextEvaluationTick, events: [] };
  }
  if (plan.updatedTick === tick && plan.retryCount >= PLAN_MAX_REPLAN_PER_TICK) {
    const result = dispatchPlanEvent(manager, 'PLAN_BLOCKED',
      { plan: planAfter(plan, { updatedTick: tick }), reason: 'REPLAN_LIMIT_PER_TICK' },
      'Rencana ' + planId + ' mencapai batas replan per tick',
      draft => { applyPlanUpdatedToDraft(draft, { plan: planAfter(plan, { updatedTick: tick }) }); });
    return { ok: false, reason: 'REPLAN_LIMIT_PER_TICK', events: result.ok ? [result.event] : [], result };
  }
  const goal = findGoal(state, plan.goalId);
  if (!goal) throw codedError('GOAL_NOT_FOUND', 'goal rencana tidak ditemukan: ' + plan.goalId);
  const generated = planGoalCreation(goal, state, {
    ...options,
    initialFacts: options.initialFacts ?? options.facts,
    tick,
    retryCount: plan.retryCount + 1,
  });
  if (!generated.ok) {
    const blocked = blockPlan(manager, plan, tick, generated.error);
    return { ...blocked, reason: generated.error, plannerError: generated.error };
  }
  const after = {
    ...planAfter(generated.plan, {}),
    id: plan.id,
    createdTick: plan.createdTick,
    retryCount: plan.retryCount + 1,
    status: 'proposed',
    nextEvaluationTick: tick,
  };
  // Steps generated carry IDs derived from a fresh plan id at this tick;
  // re-root them under the persistent plan id so plan.stepIds resolve.
  const steps = generated.steps.map((step, i) => ({
    ...step,
    id: plan.id + '#s' + i + 'r' + (plan.retryCount + 1),
  }));
  after.stepIds = steps.map(s => s.id);
  after.currentStepIndex = 0;
  const result = dispatchPlanEvent(manager, 'PLAN_REPLANNED', { plan: after, steps },
    'Rencana ' + planId + ' dibuat ulang (upaya ' + (plan.retryCount + 1) + ')',
    draft => { applyPlanReplannedToDraft(draft, { plan: after, steps }); });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, plan: after, steps, events: [result.event] };
}
