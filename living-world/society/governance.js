// Governance (Blueprint v1.4 §84.2–84.3, batch B10): keputusan grup
// dengan quorum fraksi integer (partisipasi anggota ≥ numerator/
// denominator), suara terurut per karakter, satu suara per anggota,
// tie memakai leaderDecision eksplisit atau status tied (VOTE_TIE,
// default gagal — tanpa preferensi tersembunyi). Norm + pelanggaran
// tercatat (tanpa sanksi langsung — sanksi adalah proposal ke Action
// System); PoliticalClaim dukungan hanya berubah dari bukti/aksi
// eksplisit; krisis politik membuka proposal, bukan combat.
// Event NORM_CREATED & POLITICAL_CLAIM_OPENED ditambahkan karena
// §84.4 tidak mendaftar event pembuatan record-nya (audit).
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { findGroup } from './group.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const GROUP_DECISION_FIELDS = Object.freeze([
  'id', 'groupId', 'questionRef', 'status', 'quorumNumerator',
  'quorumDenominator', 'openedTick', 'resolvedTick', 'leaderDecision',
  'outcomeCode', 'policyVersion',
]);
export const GROUP_DECISION_STATUSES = Object.freeze(['open', 'passed', 'rejected', 'tied']);
export const GROUP_VOTE_FIELDS = Object.freeze(['decisionId', 'characterId', 'vote', 'tick']);
export const VOTE_VALUES = Object.freeze(['support', 'oppose']);
export const NORM_FIELDS = Object.freeze([
  'id', 'groupId', 'ruleId', 'severityMilli', 'enforcementPolicyId', 'status',
]);
export const NORM_STATUSES = Object.freeze(['active', 'repealed']);
export const NORM_VIOLATION_FIELDS = Object.freeze([
  'id', 'groupId', 'ruleId', 'actorId', 'severityMilli', 'evidenceEventIds', 'tick', 'status',
]);
export const POLITICAL_CLAIM_FIELDS = Object.freeze([
  'id', 'groupId', 'claimType', 'targetRef', 'supportMilli', 'createdTick', 'status',
]);
export const POLITICAL_CLAIM_STATUSES = Object.freeze(['open', 'contested', 'resolved']);
export const POLITICAL_CRISIS_FIELDS = Object.freeze([
  'id', 'groupId', 'ruleId', 'openedTick', 'evidenceEventIds',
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
function societyView(manager, domains = ['society.groups', 'society.norms', 'society.politics', 'world.events', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'society-engine');
  const state = { currentTime: { tick: 0 } };
  if (domains.includes('society.groups')) Object.assign(state, view.read('society.groups'));
  if (domains.includes('society.norms')) state.norms = view.read('society.norms');
  if (domains.includes('society.politics')) Object.assign(state, view.read('society.politics'));
  if (domains.includes('world.events')) state.eventLog = view.read('world.events');
  if (domains.includes('world.time')) state.currentTime = view.read('world.time').currentTime;
  return { state, revision };
}
function milliValid(v) {
  return Number.isSafeInteger(v) && v >= 0 && v <= 100000;
}
function evidenceValid(v) {
  return Array.isArray(v) && v.every(isNonEmptyString) && new Set(v).size === v.length;
}

export function validateGroupDecision(decision, path = 'groupDecision') {
  const errors = [];
  if (!isPlainObject(decision)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: decision === null ? 'null' : typeof decision }] };
  }
  for (const key of Object.keys(decision)) {
    if (!GROUP_DECISION_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of GROUP_DECISION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(decision, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(decision.id)) err(errors, path + '.id', 'string tidak kosong', decision.id);
  if (!isNonEmptyString(decision.groupId)) err(errors, path + '.groupId', 'string tidak kosong', decision.groupId);
  if (decision.questionRef !== null && !isNonEmptyString(decision.questionRef)) {
    err(errors, path + '.questionRef', 'string tidak kosong | null', decision.questionRef);
  }
  if (!GROUP_DECISION_STATUSES.includes(decision.status)) {
    err(errors, path + '.status', GROUP_DECISION_STATUSES.join('|'), decision.status);
  }
  const qOk = Number.isSafeInteger(decision.quorumNumerator) && decision.quorumNumerator >= 1
    && Number.isSafeInteger(decision.quorumDenominator) && decision.quorumDenominator >= 1
    && decision.quorumNumerator <= decision.quorumDenominator;
  if (!qOk) err(errors, path + '.quorumNumerator/Denominator', '1 <= numerator <= denominator', [decision.quorumNumerator, decision.quorumDenominator]);
  if (!Number.isSafeInteger(decision.openedTick) || decision.openedTick < 0) {
    err(errors, path + '.openedTick', 'integer >= 0', decision.openedTick);
  }
  if (decision.resolvedTick !== null
    && (!Number.isSafeInteger(decision.resolvedTick) || decision.resolvedTick < (decision.openedTick ?? 0))) {
    err(errors, path + '.resolvedTick', 'integer >= openedTick | null', decision.resolvedTick);
  }
  if (decision.leaderDecision !== null && !VOTE_VALUES.includes(decision.leaderDecision)) {
    err(errors, path + '.leaderDecision', VOTE_VALUES.join('|') + ' | null', decision.leaderDecision);
  }
  if (decision.outcomeCode !== null && !isNonEmptyString(decision.outcomeCode)) {
    err(errors, path + '.outcomeCode', 'string tidak kosong | null', decision.outcomeCode);
  }
  if (!isNonEmptyString(decision.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', decision.policyVersion);
  return { valid: errors.length === 0, errors };
}

export function validateGroupVote(vote, path = 'groupVote') {
  const errors = [];
  if (!isPlainObject(vote)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: vote === null ? 'null' : typeof vote }] };
  }
  for (const key of Object.keys(vote)) {
    if (!GROUP_VOTE_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of GROUP_VOTE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(vote, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(vote.decisionId)) err(errors, path + '.decisionId', 'string tidak kosong', vote.decisionId);
  if (!isNonEmptyString(vote.characterId)) err(errors, path + '.characterId', 'string tidak kosong', vote.characterId);
  if (!VOTE_VALUES.includes(vote.vote)) err(errors, path + '.vote', VOTE_VALUES.join('|'), vote.vote);
  if (!Number.isSafeInteger(vote.tick) || vote.tick < 0) err(errors, path + '.tick', 'integer >= 0', vote.tick);
  return { valid: errors.length === 0, errors };
}

export function validateNorm(norm, path = 'norm') {
  const errors = [];
  if (!isPlainObject(norm)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: norm === null ? 'null' : typeof norm }] };
  }
  for (const key of Object.keys(norm)) {
    if (!NORM_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of NORM_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(norm, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(norm.id)) err(errors, path + '.id', 'string tidak kosong', norm.id);
  for (const field of ['groupId', 'ruleId', 'enforcementPolicyId']) {
    if (!isNonEmptyString(norm[field])) err(errors, path + '.' + field, 'string tidak kosong', norm[field]);
  }
  if (!milliValid(norm.severityMilli)) err(errors, path + '.severityMilli', 'integer 0..100000', norm.severityMilli);
  if (!NORM_STATUSES.includes(norm.status)) err(errors, path + '.status', NORM_STATUSES.join('|'), norm.status);
  return { valid: errors.length === 0, errors };
}

export function validateNormViolation(violation, path = 'normViolation') {
  const errors = [];
  if (!isPlainObject(violation)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: violation === null ? 'null' : typeof violation }] };
  }
  for (const key of Object.keys(violation)) {
    if (!NORM_VIOLATION_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of NORM_VIOLATION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(violation, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(violation.id)) err(errors, path + '.id', 'string tidak kosong', violation.id);
  for (const field of ['groupId', 'ruleId', 'actorId']) {
    if (!isNonEmptyString(violation[field])) err(errors, path + '.' + field, 'string tidak kosong', violation[field]);
  }
  if (!milliValid(violation.severityMilli)) err(errors, path + '.severityMilli', 'integer 0..100000', violation.severityMilli);
  if (!evidenceValid(violation.evidenceEventIds)) err(errors, path + '.evidenceEventIds', 'array string unik', violation.evidenceEventIds);
  if (!Number.isSafeInteger(violation.tick) || violation.tick < 0) err(errors, path + '.tick', 'integer >= 0', violation.tick);
  if (violation.status !== 'recorded') err(errors, path + '.status', "'recorded'", violation.status);
  return { valid: errors.length === 0, errors };
}

export function validatePoliticalClaim(claim, path = 'politicalClaim') {
  const errors = [];
  if (!isPlainObject(claim)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: claim === null ? 'null' : typeof claim }] };
  }
  for (const key of Object.keys(claim)) {
    if (!POLITICAL_CLAIM_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of POLITICAL_CLAIM_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(claim, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(claim.id)) err(errors, path + '.id', 'string tidak kosong', claim.id);
  for (const field of ['groupId', 'claimType', 'targetRef']) {
    if (!isNonEmptyString(claim[field])) err(errors, path + '.' + field, 'string tidak kosong', claim[field]);
  }
  if (!milliValid(claim.supportMilli)) err(errors, path + '.supportMilli', 'integer 0..100000', claim.supportMilli);
  if (!Number.isSafeInteger(claim.createdTick) || claim.createdTick < 0) {
    err(errors, path + '.createdTick', 'integer >= 0', claim.createdTick);
  }
  if (!POLITICAL_CLAIM_STATUSES.includes(claim.status)) {
    err(errors, path + '.status', POLITICAL_CLAIM_STATUSES.join('|'), claim.status);
  }
  return { valid: errors.length === 0, errors };
}

export function validatePoliticalCrisis(crisis, path = 'politicalCrisis') {
  const errors = [];
  if (!isPlainObject(crisis)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: crisis === null ? 'null' : typeof crisis }] };
  }
  for (const key of Object.keys(crisis)) {
    if (!POLITICAL_CRISIS_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of POLITICAL_CRISIS_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(crisis, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(crisis.id)) err(errors, path + '.id', 'string tidak kosong', crisis.id);
  for (const field of ['groupId', 'ruleId']) {
    if (!isNonEmptyString(crisis[field])) err(errors, path + '.' + field, 'string tidak kosong', crisis[field]);
  }
  if (!Number.isSafeInteger(crisis.openedTick) || crisis.openedTick < 0) {
    err(errors, path + '.openedTick', 'integer >= 0', crisis.openedTick);
  }
  if (!evidenceValid(crisis.evidenceEventIds)) err(errors, path + '.evidenceEventIds', 'array string unik', crisis.evidenceEventIds);
  return { valid: errors.length === 0, errors };
}

export function createGroupDecisionId(groupId, questionRef, openedTick) {
  return 'gdec_' + hashString53(stableStringify([groupId, questionRef, openedTick]));
}
export function createNormId(groupId, ruleId) {
  return 'norm_' + hashString53(stableStringify([groupId, ruleId]));
}
export function createPoliticalClaimId(groupId, claimType, targetRef, createdTick) {
  return 'pclaim_' + hashString53(stableStringify([groupId, claimType, targetRef, createdTick]));
}

export function findGroupDecision(state, decisionId) {
  return (Array.isArray(state.groupDecisions) ? state.groupDecisions : [])
    .find(d => d && d.id === decisionId) ?? null;
}
export function getGroupVotes(state, decisionId) {
  return canonicalClone((Array.isArray(state.groupVotes) ? state.groupVotes : [])
    .filter(v => v && v.decisionId === decisionId))
    .sort((a, b) => (a.characterId < b.characterId ? -1 : 1));
}
export function findNorm(state, normId) {
  return (Array.isArray(state.norms) ? state.norms : []).find(n => n && n.id === normId) ?? null;
}
export function findPoliticalClaim(state, claimId) {
  return (Array.isArray(state.politicalClaims) ? state.politicalClaims : [])
    .find(c => c && c.id === claimId) ?? null;
}

function upsertInto(draft, collection, record, validate, label) {
  const check = validate(record);
  if (!check.valid) throw codedError(label + '_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft[collection])) draft[collection] = [];
  const index = draft[collection].findIndex(r => r && r.id === record.id);
  if (index >= 0) draft[collection][index] = canonicalClone(record);
  else draft[collection].push(canonicalClone(record));
  return canonicalClone(record);
}
function appendInto(draft, collection, record, validate, label) {
  const check = validate(record);
  if (!check.valid) throw codedError(label + '_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft[collection])) draft[collection] = [];
  if (draft[collection].some(r => r && r.id === record.id)) {
    throw codedError(label + '_DUPLICATE', 'record sudah ada: ' + record.id);
  }
  draft[collection].push(canonicalClone(record));
  return canonicalClone(record);
}

export function applyGroupDecisionUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.decision)) {
    throw codedError('GOVERNANCE_INVALID', 'payload wajib {decision}');
  }
  return upsertInto(draft, 'groupDecisions', payload.decision, validateGroupDecision, 'GROUP_DECISION');
}
export function applyVoteCastToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.vote)) {
    throw codedError('GOVERNANCE_INVALID', 'payload VOTE_CAST wajib {vote}');
  }
  if (!findGroupDecision(draft, payload.vote.decisionId)) {
    throw codedError('GROUP_DECISION_NOT_FOUND', 'keputusan tidak ditemukan: ' + payload.vote.decisionId);
  }
  const check = validateGroupVote(payload.vote);
  if (!check.valid) throw codedError('GROUP_VOTE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.groupVotes)) draft.groupVotes = [];
  if (draft.groupVotes.some(v => v && v.decisionId === payload.vote.decisionId && v.characterId === payload.vote.characterId)) {
    throw codedError('GROUP_VOTE_DUPLICATE', 'satu suara per anggota: ' + payload.vote.characterId);
  }
  draft.groupVotes.push(canonicalClone(payload.vote));
  return canonicalClone(payload.vote);
}
export function applyNormCreatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.norm)) {
    throw codedError('GOVERNANCE_INVALID', 'payload NORM_CREATED wajib {norm}');
  }
  return upsertInto(draft, 'norms', payload.norm, validateNorm, 'NORM');
}
export function applyNormViolationRecordedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.violation)) {
    throw codedError('GOVERNANCE_INVALID', 'payload NORM_VIOLATION_RECORDED wajib {violation}');
  }
  return appendInto(draft, 'normViolations', payload.violation, validateNormViolation, 'NORM_VIOLATION');
}
export function applyPoliticalClaimUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.claim)) {
    throw codedError('GOVERNANCE_INVALID', 'payload wajib {claim}');
  }
  return upsertInto(draft, 'politicalClaims', payload.claim, validatePoliticalClaim, 'POLITICAL_CLAIM');
}
export function applyPoliticalCrisisOpenedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.crisis)) {
    throw codedError('GOVERNANCE_INVALID', 'payload POLITICAL_CRISIS_OPENED wajib {crisis}');
  }
  return appendInto(draft, 'politicalCrises', payload.crisis, validatePoliticalCrisis, 'POLITICAL_CRISIS');
}

export function groupDecisionProposedReducer(draft, event) { applyGroupDecisionUpdatedToDraft(draft, event.payload); }
export function voteCastReducer(draft, event) { applyVoteCastToDraft(draft, event.payload); }
export function groupDecisionResolvedReducer(draft, event) { applyGroupDecisionUpdatedToDraft(draft, event.payload); }
export function normCreatedReducer(draft, event) { applyNormCreatedToDraft(draft, event.payload); }
export function normViolationRecordedReducer(draft, event) { applyNormViolationRecordedToDraft(draft, event.payload); }
export function politicalClaimOpenedReducer(draft, event) { applyPoliticalClaimUpdatedToDraft(draft, event.payload); }
export function politicalClaimUpdatedReducer(draft, event) { applyPoliticalClaimUpdatedToDraft(draft, event.payload); }
export function politicalCrisisOpenedReducer(draft, event) { applyPoliticalCrisisOpenedToDraft(draft, event.payload); }

function dispatchGovernance(manager, type, payload, targetIds, description, apply, revision, reads) {
  return dispatchSystemCommand(manager, {
    systemId: 'society-engine', reads, expectedRevision: revision,
    event: {
      type, targetIds, causeType: 'SYSTEM', payload,
      effects: [{ system: 'society-engine', description }],
    },
    mutator: apply,
  });
}
function activeGroupOrThrow(state, groupId, fn) {
  const group = findGroup(state, groupId);
  if (!group) throw codedError('GROUP_NOT_FOUND', fn + ': grup tidak ditemukan: ' + groupId);
  if (group.status !== 'active') throw codedError('GROUP_DISSOLVED', fn + ': grup sudah dibubarkan: ' + groupId);
  return group;
}

export function proposeGroupDecision(manager, input, options = {}) {
  const fn = 'proposeGroupDecision';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !isNonEmptyString(input.groupId)) {
    throw new TypeError(fn + ': input wajib {groupId, questionRef?, quorum}');
  }
  const { state, revision } = societyView(manager, ['society.groups', 'world.time']);
  const group = activeGroupOrThrow(state, input.groupId, fn);
  const tick = options.tick ?? state.currentTime.tick;
  const decision = {
    id: input.id ?? createGroupDecisionId(input.groupId, input.questionRef ?? null, tick),
    groupId: input.groupId,
    questionRef: input.questionRef ?? null,
    status: 'open',
    quorumNumerator: input.quorum?.numerator,
    quorumDenominator: input.quorum?.denominator,
    openedTick: tick, resolvedTick: null, leaderDecision: null,
    outcomeCode: null, policyVersion: input.policyVersion ?? group.policyVersion,
  };
  if (findGroupDecision(state, decision.id)) {
    throw codedError('GROUP_DECISION_DUPLICATE', 'keputusan sudah ada: ' + decision.id);
  }
  const check = validateGroupDecision(decision);
  if (!check.valid) throw codedError('GROUP_DECISION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  const result = dispatchGovernance(manager, 'GROUP_DECISION_PROPOSED', { decision }, [group.id],
    'Keputusan grup ' + group.name + ' dibuka',
    draft => { applyGroupDecisionUpdatedToDraft(draft, { decision }); },
    revision, ['society.groups', 'world.time']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, decision, events: [result.event] };
}

/**
 * castVote(manager, decisionId, {characterId, vote}, options?):
 * hanya anggota kini, keputusan open, satu suara per karakter.
 */
export function castVote(manager, decisionId, input, options = {}) {
  const fn = 'castVote';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !isNonEmptyString(input.characterId) || !VOTE_VALUES.includes(input.vote)) {
    throw new TypeError(fn + ': input wajib {characterId, vote: support|oppose}');
  }
  const { state, revision } = societyView(manager, ['society.groups', 'world.time']);
  const decision = findGroupDecision(state, decisionId);
  if (!decision) throw codedError('GROUP_DECISION_NOT_FOUND', 'keputusan tidak ditemukan: ' + decisionId);
  if (decision.status !== 'open') return { ok: false, reason: 'DECISION_NOT_OPEN', events: [] };
  const group = findGroup(state, decision.groupId);
  if (!group || !group.memberIds.includes(input.characterId)) {
    return { ok: false, reason: 'NOT_MEMBER', events: [] };
  }
  if (getGroupVotes(state, decisionId).some(v => v.characterId === input.characterId)) {
    return { ok: false, reason: 'ALREADY_VOTED', events: [] };
  }
  const vote = {
    decisionId, characterId: input.characterId, vote: input.vote,
    tick: options.tick ?? state.currentTime.tick,
  };
  const result = dispatchGovernance(manager, 'VOTE_CAST', { vote }, [input.characterId],
    'Suara ' + input.vote + ' oleh ' + input.characterId,
    draft => { applyVoteCastToDraft(draft, { vote }); },
    revision, ['society.groups', 'world.time']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, vote, events: [result.event] };
}

/**
 * resolveGroupDecision(manager, decisionId, options{leaderDecision?,
 * tick?}): quorum = suara terhitung (anggota kini) × denominator ≥
 * numerator × jumlah anggota. Tak quorum → rejected/QUORUM_NOT_MET.
 * Tie tanpa leaderDecision → tied/VOTE_TIE (default gagal, dapat
 * di-resolve ulang dengan leaderDecision eksplisit).
 */
export function resolveGroupDecision(manager, decisionId, options = {}) {
  const fn = 'resolveGroupDecision';
  assertManager(manager, fn);
  const { state, revision } = societyView(manager, ['society.groups', 'world.time']);
  const decision = findGroupDecision(state, decisionId);
  if (!decision) throw codedError('GROUP_DECISION_NOT_FOUND', 'keputusan tidak ditemukan: ' + decisionId);
  if (decision.status === 'passed' || decision.status === 'rejected') {
    return { ok: false, reason: 'DECISION_TERMINAL', decision: canonicalClone(decision), events: [] };
  }
  const group = findGroup(state, decision.groupId);
  if (!group) throw codedError('GROUP_NOT_FOUND', 'grup tidak ditemukan: ' + decision.groupId);
  const counted = getGroupVotes(state, decisionId)
    .filter(v => group.memberIds.includes(v.characterId));
  const support = counted.filter(v => v.vote === 'support').length;
  const oppose = counted.filter(v => v.vote === 'oppose').length;
  const tick = options.tick ?? state.currentTime.tick;
  const quorumMet = group.memberIds.length === 0
    ? false
    : counted.length * decision.quorumDenominator >= decision.quorumNumerator * group.memberIds.length;
  let status;
  let outcomeCode = null;
  let leaderDecision = decision.leaderDecision;
  if (!quorumMet) {
    status = 'rejected';
    outcomeCode = 'QUORUM_NOT_MET';
  } else if (support > oppose) {
    status = 'passed';
  } else if (oppose > support) {
    status = 'rejected';
    outcomeCode = 'OPPOSED';
  } else if (options.leaderDecision === 'support' || options.leaderDecision === 'oppose') {
    leaderDecision = options.leaderDecision;
    status = leaderDecision === 'support' ? 'passed' : 'rejected';
    outcomeCode = 'LEADER_DECISION';
  } else {
    status = 'tied';
    outcomeCode = 'VOTE_TIE';
  }
  const after = {
    ...canonicalClone(decision), status, outcomeCode, leaderDecision,
    resolvedTick: status === 'tied' ? null : tick,
  };
  const result = dispatchGovernance(manager, 'GROUP_DECISION_RESOLVED', { decision: after }, [group.id],
    'Keputusan grup ' + group.name + ' selesai: ' + status,
    draft => { applyGroupDecisionUpdatedToDraft(draft, { decision: after }); },
    revision, ['society.groups', 'world.time']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return {
    ok: true, decision: after, support, oppose,
    quorumMet, events: [result.event],
  };
}

export function createNorm(manager, input, options = {}) {
  const fn = 'createNorm';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !isNonEmptyString(input.groupId) || !isNonEmptyString(input.ruleId)) {
    throw new TypeError(fn + ': input wajib {groupId, ruleId, severityMilli, enforcementPolicyId}');
  }
  const { state, revision } = societyView(manager, ['society.groups', 'society.norms']);
  activeGroupOrThrow(state, input.groupId, fn);
  const norm = {
    id: input.id ?? createNormId(input.groupId, input.ruleId),
    groupId: input.groupId, ruleId: input.ruleId,
    severityMilli: input.severityMilli,
    enforcementPolicyId: input.enforcementPolicyId,
    status: 'active',
  };
  const check = validateNorm(norm);
  if (!check.valid) throw codedError('NORM_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (findNorm(state, norm.id)) throw codedError('NORM_DUPLICATE', 'norm sudah ada: ' + norm.id);
  const result = dispatchGovernance(manager, 'NORM_CREATED', { norm }, [input.groupId],
    'Norma ' + norm.ruleId + ' ditetapkan',
    draft => { applyNormCreatedToDraft(draft, { norm }); },
    revision, ['society.groups', 'society.norms']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, norm, events: [result.event] };
}

/**
 * evaluateNormViolation(manager, input, options?): catat pelanggaran
 * norma aktif sebagai proposal tercatat — Society TIDAK langsung
 * memotong uang/kebutuhan (sanksi lewat Action System, §84.2).
 */
export function evaluateNormViolation(manager, input, options = {}) {
  const fn = 'evaluateNormViolation';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !isNonEmptyString(input.groupId) || !isNonEmptyString(input.ruleId)
    || !isNonEmptyString(input.actorId)) {
    throw new TypeError(fn + ': input wajib {groupId, ruleId, actorId, evidenceEventIds}');
  }
  const { state, revision } = societyView(manager, ['society.norms', 'world.time']);
  const norm = (Array.isArray(state.norms) ? state.norms : [])
    .find(n => n && n.groupId === input.groupId && n.ruleId === input.ruleId && n.status === 'active');
  if (!norm) return { ok: false, reason: 'NORM_NOT_FOUND_OR_REPEALED', events: [] };
  const tick = options.tick ?? state.currentTime.tick;
  const violation = {
    id: 'nviol_' + hashString53(stableStringify([input.groupId, input.ruleId, input.actorId, tick, input.evidenceEventIds ?? []])),
    groupId: input.groupId, ruleId: input.ruleId, actorId: input.actorId,
    severityMilli: norm.severityMilli,
    evidenceEventIds: [...new Set(input.evidenceEventIds ?? [])],
    tick, status: 'recorded',
  };
  const result = dispatchGovernance(manager, 'NORM_VIOLATION_RECORDED', { violation }, [input.actorId],
    'Pelanggaran norma ' + input.ruleId + ' oleh ' + input.actorId + ' tercatat',
    draft => { applyNormViolationRecordedToDraft(draft, { violation }); },
    revision, ['society.norms', 'world.time']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, violation, events: [result.event] };
}

export function openPoliticalClaim(manager, input, options = {}) {
  const fn = 'openPoliticalClaim';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !isNonEmptyString(input.groupId)
    || !isNonEmptyString(input.claimType) || !isNonEmptyString(input.targetRef)) {
    throw new TypeError(fn + ': input wajib {groupId, claimType, targetRef, supportMilli}');
  }
  const { state, revision } = societyView(manager, ['society.groups', 'society.politics', 'world.time']);
  activeGroupOrThrow(state, input.groupId, fn);
  const tick = options.tick ?? state.currentTime.tick;
  const claim = {
    id: input.id ?? createPoliticalClaimId(input.groupId, input.claimType, input.targetRef, tick),
    groupId: input.groupId, claimType: input.claimType, targetRef: input.targetRef,
    supportMilli: input.supportMilli, createdTick: tick,
    status: input.status ?? 'open',
  };
  const check = validatePoliticalClaim(claim);
  if (!check.valid) throw codedError('POLITICAL_CLAIM_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (findPoliticalClaim(state, claim.id)) throw codedError('POLITICAL_CLAIM_DUPLICATE', 'klaim sudah ada: ' + claim.id);
  const result = dispatchGovernance(manager, 'POLITICAL_CLAIM_OPENED', { claim }, [input.groupId],
    'Klaim politik ' + claim.claimType + ' dibuka',
    draft => { applyPoliticalClaimUpdatedToDraft(draft, { claim }); },
    revision, ['society.groups', 'society.politics', 'world.time']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, claim, events: [result.event] };
}

/**
 * updatePoliticalClaimSupport(manager, claimId, input, options):
 * dukungan hanya berubah dari vote/public event/allegiance command
 * eksplisit — evidenceEventIds wajib tidak kosong dan ada di log.
 */
export function updatePoliticalClaimSupport(manager, claimId, input, options = {}) {
  const fn = 'updatePoliticalClaimSupport';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !milliValid(input.supportMilli)) {
    throw new RangeError(fn + ': supportMilli wajib integer 0..100000');
  }
  if (!Array.isArray(input.evidenceEventIds) || input.evidenceEventIds.length === 0) {
    throw codedError('POLITICAL_CLAIM_EVIDENCE_REQUIRED', fn + ': evidenceEventIds wajib tidak kosong');
  }
  const { state, revision } = societyView(manager, ['society.politics', 'world.events']);
  const claim = findPoliticalClaim(state, claimId);
  if (!claim) throw codedError('POLITICAL_CLAIM_NOT_FOUND', 'klaim tidak ditemukan: ' + claimId);
  const logged = new Set((Array.isArray(state.eventLog) ? state.eventLog : []).map(e => e && e.id));
  for (const id of input.evidenceEventIds) {
    if (!logged.has(id)) throw codedError('POLITICAL_CLAIM_EVIDENCE_NOT_FOUND', 'evidence tidak ada di eventLog: ' + id);
  }
  const after = {
    ...canonicalClone(claim), supportMilli: input.supportMilli,
    status: input.status ?? claim.status,
  };
  const result = dispatchGovernance(manager, 'POLITICAL_CLAIM_UPDATED',
    { claim: after, evidenceEventIds: input.evidenceEventIds }, [claim.groupId],
    'Dukungan klaim ' + claim.claimType + ' diperbarui',
    draft => { applyPoliticalClaimUpdatedToDraft(draft, { claim: after }); },
    revision, ['society.politics', 'world.events']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, claim: after, events: [result.event] };
}

/**
 * evaluatePoliticalCrisis(manager, groupId, options{minSupportMilli?,
 * evidenceEventIds?, tick?}): trigger terdaftar sederhana —
 * leadership vacant (leaderId null pada grup aktif) atau klaim open
 * dengan support di bawah ambang. Menghasilkan proposal recorded
 * saja (POLITICAL_CRISIS_OPENED), bukan combat langsung.
 */
export function evaluatePoliticalCrisis(manager, groupId, options = {}) {
  const fn = 'evaluatePoliticalCrisis';
  assertManager(manager, fn);
  const { state } = societyView(manager, ['society.groups', 'society.politics', 'world.time']);
  const group = activeGroupOrThrow(state, groupId, fn);
  const tick = options.tick ?? state.currentTime.tick;
  const triggers = [];
  if (group.leaderId === null) triggers.push('LEADERSHIP_VACANT');
  if (Number.isSafeInteger(options.minSupportMilli)) {
    const low = (Array.isArray(state.politicalClaims) ? state.politicalClaims : [])
      .some(c => c && c.groupId === groupId && c.status === 'open' && c.supportMilli < options.minSupportMilli);
    if (low) triggers.push('CLAIM_SUPPORT_LOW');
  }
  if (triggers.length === 0) return { ok: true, crises: [], events: [] };
  const crises = [];
  const events = [];
  for (const ruleId of triggers) {
    const crisis = {
      id: 'crisis_' + hashString53(stableStringify([groupId, ruleId, tick])),
      groupId, ruleId, openedTick: tick,
      evidenceEventIds: [...new Set(options.evidenceEventIds ?? [])],
    };
    if ((Array.isArray(state.politicalCrises) ? state.politicalCrises : []).some(c => c.id === crisis.id)) continue;
    const { revision } = societyView(manager, ['society.groups', 'society.politics', 'world.time']);
    const result = dispatchGovernance(manager, 'POLITICAL_CRISIS_OPENED', { crisis }, [groupId],
      'Krisis politik ' + ruleId + ' pada ' + group.name,
      draft => { applyPoliticalCrisisOpenedToDraft(draft, { crisis }); },
      revision, ['society.groups', 'society.politics', 'world.time']);
    if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', crises, events, result };
    crises.push(crisis);
    events.push(result.event);
  }
  return { ok: true, crises, events };
}
