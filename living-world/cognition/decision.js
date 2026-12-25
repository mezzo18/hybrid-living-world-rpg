// Decision evaluation (Blueprint v1.4 §81.3–81.4, batch B7b):
// kandidat aksi per goal aktif dievaluasi murni terhadap read view;
// hard rejection selalu menang atas skor; skor memakai bobot tetap
// OD-04 yang tidak dapat dioverride pemanggil (policy hanya label
// versi); cap 32 kandidat terpotong SEBELUM scoring secara stabil;
// tie-break persis §81.4 tanpa RNG.
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const DECISION_RECORD_FIELDS = Object.freeze([
  'id', 'ownerId', 'tick', 'candidateId', 'scoreMilli', 'breakdown', 'selected', 'policyVersion',
]);
export const DECISION_POSITIVE_COMPONENTS = Object.freeze([
  'needUrgency', 'goalPriorityUrgency', 'motivationAlignment',
  'personalityFit', 'emotionAlignment', 'knowledgeConfidence',
]);
export const DECISION_PENALTY_COMPONENTS = Object.freeze(['risk', 'timeCost', 'resourceCost']);
export const DECISION_SCORE_WEIGHTS = Object.freeze({
  positive: Object.freeze({
    needUrgency: 25, goalPriorityUrgency: 20, motivationAlignment: 15,
    personalityFit: 10, emotionAlignment: 5, knowledgeConfidence: 5,
  }),
  penalty: Object.freeze({ risk: 10, timeCost: 5, resourceCost: 5 }),
});
export const DECISION_MAX_CANDIDATES = 32;
export const DEFAULT_DECISION_POLICY_VERSION = 'od04-v1';
export const DECISION_REJECTION = Object.freeze({
  ACTOR_NOT_ACTIVE: 'ACTOR_NOT_ACTIVE',
  ABILITY_ABSENT: 'ABILITY_ABSENT',
  EVALUATION_INPUT_MISSING: 'EVALUATION_INPUT_MISSING',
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
function cognitionView(manager, domains = ['cognition.decisions', 'world.time']) {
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
function componentValid(v) {
  return Number.isSafeInteger(v) && v >= 0 && v <= 100000;
}

export function validateDecisionRecord(record, path = 'decisionRecord') {
  const errors = [];
  if (!isPlainObject(record)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: record === null ? 'null' : typeof record }] };
  }
  for (const key of Object.keys(record)) {
    if (!DECISION_RECORD_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of DECISION_RECORD_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(record, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(record.id)) err(errors, path + '.id', 'string tidak kosong', record.id);
  if (!isNonEmptyString(record.ownerId)) err(errors, path + '.ownerId', 'string tidak kosong', record.ownerId);
  if (!Number.isSafeInteger(record.tick) || record.tick < 0) err(errors, path + '.tick', 'integer >= 0', record.tick);
  if (!isNonEmptyString(record.candidateId)) err(errors, path + '.candidateId', 'string tidak kosong', record.candidateId);
  if (!componentValid(record.scoreMilli)) err(errors, path + '.scoreMilli', 'integer 0..100000', record.scoreMilli);
  if (!isPlainObject(record.breakdown)) {
    err(errors, path + '.breakdown', 'plain object', typeof record.breakdown);
  } else {
    for (const [key, value] of Object.entries(record.breakdown)) {
      if (!Number.isSafeInteger(value)) err(errors, path + '.breakdown.' + key, 'integer', value);
    }
  }
  if (typeof record.selected !== 'boolean') err(errors, path + '.selected', 'boolean', record.selected);
  if (!isNonEmptyString(record.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', record.policyVersion);
  return { valid: errors.length === 0, errors };
}

export function createCandidateId(ownerId, goalId, actionId, targetRef, tick) {
  if (!isNonEmptyString(ownerId) || !isNonEmptyString(goalId) || !isNonEmptyString(actionId)) {
    throw new TypeError('createCandidateId: ownerId/goalId/actionId wajib string tidak kosong');
  }
  if (targetRef !== null && !isNonEmptyString(targetRef)) {
    throw new TypeError('createCandidateId: targetRef wajib string tidak kosong | null');
  }
  if (!Number.isSafeInteger(tick) || tick < 0) throw new RangeError('createCandidateId: tick wajib integer >= 0');
  return 'cand_' + hashString53(stableStringify([ownerId, goalId, actionId, targetRef, tick]));
}

export function createDecisionId(ownerId, candidateId, tick) {
  if (!isNonEmptyString(ownerId) || !isNonEmptyString(candidateId)) {
    throw new TypeError('createDecisionId: ownerId/candidateId wajib string tidak kosong');
  }
  if (!Number.isSafeInteger(tick) || tick < 0) throw new RangeError('createDecisionId: tick wajib integer >= 0');
  return 'dec_' + hashString53(stableStringify([ownerId, candidateId, tick]));
}

function readComponents(candidate) {
  const components = isPlainObject(candidate.components) ? candidate.components : {};
  const penalties = isPlainObject(candidate.penalties) ? candidate.penalties : {};
  const notApplicable = isPlainObject(penalties.notApplicable) ? penalties.notApplicable : {};
  const breakdown = {};
  let reasons = [];
  if (Array.isArray(candidate.hardRejectionReasons)) {
    reasons = candidate.hardRejectionReasons.filter(isNonEmptyString);
  }
  let weightedPositive = 0;
  for (const name of DECISION_POSITIVE_COMPONENTS) {
    const raw = components[name];
    if (raw === undefined) {
      breakdown[name] = 0;
    } else if (!componentValid(raw)) {
      throw new RangeError('scoreCandidate: components.' + name + ' wajib integer 0..100000 bila ada');
    } else {
      breakdown[name] = raw;
    }
    weightedPositive += DECISION_SCORE_WEIGHTS.positive[name] * breakdown[name];
  }
  let weightedPenalty = 0;
  let missingPenalty = false;
  for (const name of DECISION_PENALTY_COMPONENTS) {
    const raw = penalties[name];
    if (raw === undefined) {
      if (notApplicable[name] === true) {
        breakdown[name] = 0;
      } else {
        missingPenalty = true;
        breakdown[name] = 0;
      }
    } else if (!componentValid(raw)) {
      throw new RangeError('scoreCandidate: penalties.' + name + ' wajib integer 0..100000 bila ada');
    } else {
      breakdown[name] = raw;
    }
    weightedPenalty += DECISION_SCORE_WEIGHTS.penalty[name] * breakdown[name];
  }
  // Integer-only arithmetic: values <= 100000 and weights <= 25 keep every
  // intermediate far below Number.MAX_SAFE_INTEGER.
  const positiveMilli = Math.floor(weightedPositive / 80);
  const penaltyMilli = Math.floor(weightedPenalty / 20);
  breakdown.positiveMilli = positiveMilli;
  breakdown.penaltyMilli = penaltyMilli;
  const scoreMilli = Math.min(100000, Math.max(0, positiveMilli - penaltyMilli));
  if (missingPenalty && !reasons.includes(DECISION_REJECTION.EVALUATION_INPUT_MISSING)) {
    reasons = [...reasons, DECISION_REJECTION.EVALUATION_INPUT_MISSING];
  }
  return { breakdown, scoreMilli, rejectionReasons: [...new Set(reasons)].sort() };
}

/**
 * scoreCandidate(candidate, context?, policy?) (§81.6): MURNI.
 * candidate {candidateId, ownerId, goalId, actionId, targetRef,
 *   definitionPriorityMilli, components?, penalties?,
 *   hardRejectionReasons?}. context hanya dibaca bila candidate
 *   membawa hook (tidak dipakai di sini — plausibility penuh ada di
 *   evaluateActionCandidates). policy {policyVersion?} — bobot TIDAK
 *   dapat dioverride (OD-04).
 * Return {candidateId, scoreMilli, breakdown, rejected, rejectionReasons}.
 */
export function scoreCandidate(candidate, context = null, policy = null) {
  if (!isPlainObject(candidate)) throw new TypeError('scoreCandidate: candidate wajib objek');
  if (!isNonEmptyString(candidate.candidateId)) throw new TypeError('scoreCandidate: candidateId wajib string tidak kosong');
  const policyVersion = (policy && isNonEmptyString(policy.policyVersion))
    ? policy.policyVersion : DEFAULT_DECISION_POLICY_VERSION;
  const scored = readComponents(candidate);
  return {
    candidateId: candidate.candidateId,
    scoreMilli: scored.scoreMilli,
    breakdown: scored.breakdown,
    rejected: scored.rejectionReasons.length > 0,
    rejectionReasons: scored.rejectionReasons,
    policyVersion,
  };
}

function characterOf(readView, ownerId) {
  return (Array.isArray(readView.characters) ? readView.characters : [])
    .find(c => c && c.identity && c.identity.id === ownerId) ?? null;
}
function actorActive(readView, ownerId) {
  const v2 = (Array.isArray(readView.lifeStatesV2) ? readView.lifeStatesV2 : [])
    .find(e => e && e.characterId === ownerId);
  if (v2) return v2.status === 'active';
  const v1 = (Array.isArray(readView.lifeStates) ? readView.lifeStates : [])
    .find(e => e && e.characterId === ownerId);
  if (v1) return v1.status === 'active' || v1.status === undefined || v1.status === null;
  const character = characterOf(readView, ownerId);
  if (character) {
    const status = character.lifecycle && character.lifecycle.status;
    return status === undefined || status === null || status === 'active';
  }
  return false;
}
function hasAbility(character, abilityId) {
  const caps = character && Array.isArray(character.capabilities) ? character.capabilities : [];
  return caps.some(c => c === abilityId
    || (isPlainObject(c) && (c.capabilityId === abilityId || c.id === abilityId)));
}
function goalAppliesToAction(summary, goal) {
  const types = summary.goalTypes;
  if (types === undefined || types === null || types === '*') return true;
  if (Array.isArray(types)) return types.includes(goal.goalType) || types.includes('*');
  return false;
}
function compareStrings(a, b) {
  return a < b ? -1 : (a > b ? 1 : 0);
}
function compareTargetRef(a, b) {
  if (a === null && b === null) return 0;
  if (a === null) return -1;
  if (b === null) return 1;
  return compareStrings(a, b);
}

/**
 * evaluateActionCandidates(ownerId, goalIds, readView, options)
 * (§81.3–81.4): options {actions: ringkasan aksi dari Action Registry
 * (B9) atau daftar ringkas pemanggil, tick?, policyVersion?}.
 * Ringkasan {actionId, goalTypes, definitionPriorityMilli,
 *   requiredAbility?, targetRef? | targetFor(readView,goal,ownerId),
 *   components?(readView,goal,ownerId), penalties?(...),
 *   hardRejectReasons?(...)}.
 * Urutan: bangun kandidat mentah → cap 32 (definitionPriority desc,
 * actionId asc) → hard reject generik+hook (sebelum scoring) →
 * scoreCandidate → tie-break §81.4. Return
 * {ownerId, tick, policyVersion, candidates, rejected, diagnostics}.
 * Kandidat terskor membawa decisionId siap direkam recordDecisions.
 */
export function evaluateActionCandidates(ownerId, goalIds, readView, options = {}) {
  const fn = 'evaluateActionCandidates';
  if (!isNonEmptyString(ownerId)) throw new TypeError(fn + ': ownerId wajib string tidak kosong');
  if (!Array.isArray(goalIds)) throw new TypeError(fn + ': goalIds wajib array');
  if (!isPlainObject(readView)) throw new TypeError(fn + ': readView wajib objek state');
  if (!Array.isArray(options.actions)) throw new TypeError(fn + ': options.actions wajib array ringkasan aksi');
  const tick = options.tick ?? (isPlainObject(readView.currentTime) ? readView.currentTime.tick : undefined);
  if (!Number.isSafeInteger(tick) || tick < 0) throw new TypeError(fn + ': tick wajib integer >= 0');
  const policyVersion = isNonEmptyString(options.policyVersion)
    ? options.policyVersion : DEFAULT_DECISION_POLICY_VERSION;
  const character = characterOf(readView, ownerId);
  if (!character && !actorActive(readView, ownerId)) {
    throw codedError('DECISION_OWNER_UNKNOWN', 'owner tidak dikenal di readView: ' + ownerId);
  }
  const goals = Array.isArray(readView.goals) ? readView.goals : [];
  const goalById = new Map(goalIds.map(id => [id, goals.find(g => g && g.id === id) ?? null]));
  const diagnostics = {
    totalConsidered: 0, cappedOut: [], hardRejected: [], skippedGoals: [],
  };
  const raw = [];
  for (const goalId of goalIds) {
    const goal = goalById.get(goalId);
    if (!goal || goal.ownerId !== ownerId) {
      diagnostics.skippedGoals.push({ goalId, reason: 'GOAL_UNKNOWN_OR_FOREIGN' });
      continue;
    }
    if (goal.status !== 'active') {
      diagnostics.skippedGoals.push({ goalId, reason: 'GOAL_NOT_ACTIVE' });
      continue;
    }
    for (const summary of options.actions) {
      if (!isPlainObject(summary) || !isNonEmptyString(summary.actionId)) {
        throw new TypeError(fn + ': setiap ringkasan aksi wajib {actionId string tidak kosong}');
      }
      if (!goalAppliesToAction(summary, goal)) continue;
      const definitionPriorityMilli = summary.definitionPriorityMilli ?? 0;
      if (!componentValid(definitionPriorityMilli)) {
        throw new RangeError(fn + ': definitionPriorityMilli wajib integer 0..100000');
      }
      let targetRef = null;
      if (typeof summary.targetFor === 'function') {
        targetRef = summary.targetFor(canonicalClone(readView), canonicalClone(goal), ownerId) ?? null;
      } else if (summary.targetRef !== undefined) {
        targetRef = summary.targetRef;
      }
      if (targetRef !== null && !isNonEmptyString(targetRef)) {
        throw new TypeError(fn + ': targetRef hasil ringkasan wajib string tidak kosong | null');
      }
      raw.push({ summary, goal, targetRef, definitionPriorityMilli });
    }
  }
  raw.sort((a, b) => (b.definitionPriorityMilli - a.definitionPriorityMilli)
    || compareStrings(a.summary.actionId, b.summary.actionId)
    || compareTargetRef(a.targetRef, b.targetRef)
    || compareStrings(a.goal.id, b.goal.id));
  diagnostics.totalConsidered = raw.length;
  const capped = raw.slice(0, DECISION_MAX_CANDIDATES);
  for (const entry of raw.slice(DECISION_MAX_CANDIDATES)) {
    diagnostics.cappedOut.push({
      goalId: entry.goal.id, actionId: entry.summary.actionId, targetRef: entry.targetRef,
    });
  }
  const active = actorActive(readView, ownerId);
  const scored = [];
  const rejected = [];
  for (const entry of capped) {
    const { summary, goal, targetRef, definitionPriorityMilli } = entry;
    const candidateId = createCandidateId(ownerId, goal.id, summary.actionId, targetRef, tick);
    const reasons = [];
    if (!active) reasons.push(DECISION_REJECTION.ACTOR_NOT_ACTIVE);
    if (summary.requiredAbility !== undefined && summary.requiredAbility !== null
      && !hasAbility(character, summary.requiredAbility)) {
      reasons.push(DECISION_REJECTION.ABILITY_ABSENT);
    }
    if (typeof summary.hardRejectReasons === 'function') {
      const extra = summary.hardRejectReasons(canonicalClone(readView), canonicalClone(goal), ownerId);
      if (!Array.isArray(extra)) throw new TypeError(fn + ': hardRejectReasons wajib mengembalikan array');
      for (const r of extra) if (isNonEmptyString(r)) reasons.push(r);
    }
    const components = typeof summary.components === 'function'
      ? (summary.components(canonicalClone(readView), canonicalClone(goal), ownerId) ?? {}) : {};
    const penalties = typeof summary.penalties === 'function'
      ? (summary.penalties(canonicalClone(readView), canonicalClone(goal), ownerId) ?? {}) : {};
    const result = scoreCandidate({
      candidateId, ownerId, goalId: goal.id, actionId: summary.actionId, targetRef,
      definitionPriorityMilli, components, penalties,
      hardRejectionReasons: reasons,
    }, readView, { policyVersion });
    if (result.rejected) {
      rejected.push({
        candidateId, goalId: goal.id, actionId: summary.actionId, targetRef,
        reasons: result.rejectionReasons,
      });
      diagnostics.hardRejected.push({ candidateId, reasons: result.rejectionReasons });
    } else {
      scored.push({
        candidateId,
        decisionId: createDecisionId(ownerId, candidateId, tick),
        goalId: goal.id, actionId: summary.actionId, targetRef,
        definitionPriorityMilli,
        goalUrgencyMilli: goal.urgencyMilli, goalPriorityMilli: goal.priorityMilli,
        scoreMilli: result.scoreMilli, breakdown: result.breakdown,
        policyVersion, selected: false,
      });
    }
  }
  scored.sort((a, b) => (b.scoreMilli - a.scoreMilli)
    || (b.goalUrgencyMilli - a.goalUrgencyMilli)
    || (b.goalPriorityMilli - a.goalPriorityMilli)
    || (b.definitionPriorityMilli - a.definitionPriorityMilli)
    || compareStrings(a.actionId, b.actionId)
    || compareTargetRef(a.targetRef, b.targetRef)
    || compareStrings(a.candidateId, b.candidateId));
  if (scored.length > 0) scored[0].selected = true;
  return {
    ownerId, tick, policyVersion, candidates: scored, rejected, diagnostics,
  };
}

export function findDecisionRecord(state, decisionId) {
  return (Array.isArray(state.decisionRecords) ? state.decisionRecords : [])
    .find(d => d && d.id === decisionId) ?? null;
}

export function applyDecisionRecordedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.decision)) {
    throw codedError('DECISION_INVALID', 'payload DECISION_RECORDED wajib {decision}');
  }
  const check = validateDecisionRecord(payload.decision);
  if (!check.valid) {
    throw codedError('DECISION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.decisionRecords)) draft.decisionRecords = [];
  if (draft.decisionRecords.some(d => d && d.id === payload.decision.id)) {
    throw codedError('DECISION_DUPLICATE', 'decision record sudah ada: ' + payload.decision.id);
  }
  draft.decisionRecords.push(canonicalClone(payload.decision));
  return canonicalClone(payload.decision);
}

export function decisionRecordedReducer(draft, event) {
  applyDecisionRecordedToDraft(draft, event.payload);
}

/**
 * recordDecisions(manager, evaluation, options?): rekam setiap
 * kandidat terskor sebagai DECISION_RECORDED (rejected tidak
 * menghasilkan event — §81.3). options {tick?} default evaluation.tick.
 */
export function recordDecisions(manager, evaluation, options = {}) {
  const fn = 'recordDecisions';
  assertManager(manager, fn);
  if (!isPlainObject(evaluation) || !isNonEmptyString(evaluation.ownerId)
    || !Array.isArray(evaluation.candidates)) {
    throw new TypeError(fn + ': evaluation wajib hasil evaluateActionCandidates');
  }
  const { state } = cognitionView(manager);
  const tick = options.tick ?? evaluation.tick ?? state.currentTime.tick;
  const events = [];
  for (const candidate of evaluation.candidates) {
    const decision = {
      id: candidate.decisionId ?? createDecisionId(evaluation.ownerId, candidate.candidateId, tick),
      ownerId: evaluation.ownerId,
      tick,
      candidateId: candidate.candidateId,
      scoreMilli: candidate.scoreMilli,
      breakdown: canonicalClone(candidate.breakdown),
      selected: candidate.selected === true,
      policyVersion: candidate.policyVersion ?? evaluation.policyVersion ?? DEFAULT_DECISION_POLICY_VERSION,
    };
    const { revision } = cognitionView(manager);
    const result = dispatchSystemCommand(manager, {
      systemId: 'cognition-engine', reads: ['cognition.decisions', 'world.time'], expectedRevision: revision,
      event: {
        type: 'DECISION_RECORDED', targetIds: [evaluation.ownerId], causeType: 'SYSTEM',
        payload: { decision },
        effects: [{ system: 'character-engine', description: 'Keputusan ' + decision.id + ' direkam untuk ' + evaluation.ownerId }],
      },
      mutator: draft => { applyDecisionRecordedToDraft(draft, { decision }); },
    });
    if (!result.ok) return { ok: false, events, result };
    events.push(result.event);
  }
  return { ok: true, events };
}
