// Autonomy cycle (Blueprint v1.4 §81.2–81.5, batch B7b): satu siklus
// kognisi deterministik per NPC — sweep deadline → upsert goal dari
// aturan terdaftar → evaluasi kandidat aksi (OD-04) → rekam keputusan
// → buat rencana untuk goal kandidat terpilih. Cooldown evaluasi
// 15 tick berbasis DecisionRecord terakhir pemilik; tanpa RNG. Siklus
// ini hanya membaca state untuk evaluasi dan menulis lewat layanan
// transaksional domain (GOAL_*/DECISION_RECORDED/PLAN_*).
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { sweepGoalDeadlines, upsertGoals } from './goal.js';
import { evaluateActionCandidates, recordDecisions } from './decision.js';
import { createPlan } from './planner.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const COGNITION_COOLDOWN_TICKS = 15;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}
function assertManager(manager, fn) {
  if (!manager || typeof manager.getState !== 'function' || typeof manager.dispatchNew !== 'function') {
    throw new TypeError(fn + ': manager wajib WorldManager (dengan getState/dispatchNew)');
  }
}
// Koreksi Tahap G: siklus membaca lewat SystemReadView cognition-engine
// (partial state untuk evaluasi kandidat & hook pemanggil).
function cognitionState(manager) {
  const { view } = createManagerReadView(manager, 'cognition-engine');
  const state = {};
  state.goals = view.read('cognition.goals');
  Object.assign(state, view.read('cognition.plans'));
  state.decisionRecords = view.read('cognition.decisions');
  state.characters = view.read('character.identity');
  const needs = view.read('character.needs');
  state.lifeStates = needs.lifeStates;
  state.lifeStatesV2 = needs.lifeStatesV2;
  state.motivations = view.read('psychology.motivation');
  Object.assign(state, view.read('knowledge.beliefs'));
  state.currentTime = view.read('world.time').currentTime;
  return state;
}

/** Tick DecisionRecord terakhir pemilik (null bila belum pernah). */
export function getLastDecisionTick(state, ownerId) {
  let last = null;
  for (const record of (Array.isArray(state.decisionRecords) ? state.decisionRecords : [])) {
    if (record && record.ownerId === ownerId && Number.isSafeInteger(record.tick)) {
      if (last === null || record.tick > last) last = record.tick;
    }
  }
  return last;
}

/**
 * runCognitionCycle(manager, ownerId, options) (§81.6):
 * options {rules, actions, plannerActions?, goalEffectByType?,
 *   goalEffectId?, facts?|initialFacts?, targets?, sourceRefsByRule?,
 *   parentGoalId?, tick?, policyVersion?, force?}.
 * Urutan: sweepGoalDeadlines → cooldown (15 tick, kecuali force) →
 * upsertGoals → evaluateActionCandidates atas goal aktif pemilik →
 * recordDecisions → createPlan untuk goal kandidat terpilih (hanya
 * bila plannerActions diberikan dan belum ada rencana non-terminal
 * untuk goal itu). Return ringkasan {ok, ownerId, tick, goalsCreated,
 * goalsUpdated, evaluation, decisionsRecorded, plan, events[, skipped]}.
 */
export function runCognitionCycle(manager, ownerId, options = {}) {
  const fn = 'runCognitionCycle';
  assertManager(manager, fn);
  if (!isNonEmptyString(ownerId)) throw new TypeError(fn + ': ownerId wajib string tidak kosong');
  const sweep = sweepGoalDeadlines(manager);
  if (!sweep.ok) return { ok: false, ownerId, stage: 'sweepGoalDeadlines', sweep, events: sweep.events ?? [] };
  const stateAfterSweep = cognitionState(manager);
  const tick = options.tick ?? stateAfterSweep.currentTime.tick;
  if (!Number.isSafeInteger(tick) || tick < 0) throw new RangeError(fn + ': tick wajib integer >= 0');
  const events = [...(sweep.events ?? [])];
  const summary = {
    ok: true, ownerId, tick,
    deadlineFailures: sweep.failedIds ?? [],
    goalsCreated: 0, goalsUpdated: 0,
    evaluation: null, decisionsRecorded: 0, plan: null, planSkippedReason: null,
    events,
  };
  if (!options.force) {
    const last = getLastDecisionTick(stateAfterSweep, ownerId);
    if (last !== null && tick - last < COGNITION_COOLDOWN_TICKS) {
      return {
        ...summary, skipped: 'cooldown',
        nextEvaluationTick: last + COGNITION_COOLDOWN_TICKS,
      };
    }
  }
  const upserted = upsertGoals(manager, ownerId, {
    rules: options.rules ?? null,
    tick,
    targets: options.targets,
    sourceRefsByRule: options.sourceRefsByRule,
    parentGoalId: options.parentGoalId,
  });
  if (!upserted.ok) return { ...summary, ok: false, stage: 'upsertGoals', upserted };
  for (const candidate of upserted.candidates) {
    if (candidate.decision === 'create') summary.goalsCreated += 1;
    else if (candidate.decision === 'update') summary.goalsUpdated += 1;
  }
  events.push(...upserted.events.map(e => e.type ? e : e));
  const stateNow = cognitionState(manager);
  const activeGoalIds = (Array.isArray(stateNow.goals) ? stateNow.goals : [])
    .filter(g => g && g.ownerId === ownerId && g.status === 'active')
    .map(g => g.id)
    .sort();
  const evaluation = evaluateActionCandidates(ownerId, activeGoalIds, canonicalClone(stateNow), {
    actions: options.actions ?? [],
    tick,
    policyVersion: options.policyVersion,
  });
  summary.evaluation = evaluation;
  const recorded = recordDecisions(manager, evaluation, { tick });
  if (!recorded.ok) return { ...summary, ok: false, stage: 'recordDecisions', recorded };
  summary.decisionsRecorded = recorded.events.length;
  events.push(...recorded.events);
  const selected = evaluation.candidates.find(c => c.selected) ?? null;
  if (Array.isArray(options.plannerActions) && selected) {
    const existing = (Array.isArray(cognitionState(manager).plans) ? cognitionState(manager).plans : [])
      .some(p => p && p.goalId === selected.goalId
        && (p.status === 'proposed' || p.status === 'active' || p.status === 'blocked'));
    if (existing) {
      summary.planSkippedReason = 'PLAN_ALREADY_EXISTS';
    } else {
      const planned = createPlan(manager, selected.goalId, {
        actions: options.plannerActions,
        initialFacts: options.initialFacts ?? options.facts ?? [],
        goalEffectId: options.goalEffectId,
        goalEffectByType: options.goalEffectByType,
        tick,
        budget: options.budget,
        policyVersion: options.policyVersion,
      });
      summary.plan = planned;
      if (planned.ok) events.push(...planned.events);
      else summary.planSkippedReason = planned.error ?? 'PLANNER_FAILED';
    }
  } else if (Array.isArray(options.plannerActions)) {
    summary.planSkippedReason = 'NO_SELECTED_CANDIDATE';
  }
  summary.events = events;
  return summary;
}
