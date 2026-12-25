// Belief & knowledge (Blueprint v1.4 §79.2, §79.4, batch B6):
// belief adalah proposisi-agent yang berconfidence dan BOLEH SALAH —
// dunia tidak pernah ditulis dari belief. Agregasi evidence
// transparan (bukan klaim Bayesian): weight = floor(reliability *
// trust / 100000); total support/contradiction dijepit 1000000;
// confidence = floor(100000 * support / max(1, support+contradiction)).
// Reducer menyimpan after-state persis; tidak menghitung ulang
// dari world truth.
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { validateObservationRecord } from './observation.js';

export const BELIEF_STATUSES = Object.freeze(['active', 'disputed', 'retracted']);
export const BELIEF_FIELDS = Object.freeze([
  'id', 'ownerId', 'subjectRef', 'predicate', 'value', 'confidenceMilli',
  'status', 'provenanceIds', 'createdTick', 'updatedTick', 'lastEvidenceTick',
  'policyVersion',
]);
export const EVIDENCE_LINK_FIELDS = Object.freeze([
  'id', 'beliefId', 'observationId', 'stance', 'weightMilli', 'sourceTrustMilli',
]);
export const EVIDENCE_STANCES = Object.freeze(['supports', 'contradicts']);
export const KNOWLEDGE_FACT_FIELDS = Object.freeze([
  'id', 'ownerId', 'propositionKey', 'beliefId', 'accessLevel', 'acquiredTick',
]);
export const KNOWLEDGE_ACCESS_LEVELS = Object.freeze(['private', 'shareable', 'public']);
export const EVIDENCE_TOTAL_CAP = 1000000;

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
function jsonSafe(v) {
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(jsonSafe);
  if (isPlainObject(v)) return Object.values(v).every(jsonSafe);
  return false;
}

/**
 * Identitas proposisi kanonik (§79.2): tuple
 * (subjectRef, predicate, stableStringify(value)) — tanpa
 * perbandingan locale-sensitive.
 */
export function createPropositionKey(subjectRef, predicate, value) {
  if (subjectRef !== null && !isNonEmptyString(subjectRef)) {
    throw new TypeError('createPropositionKey: subjectRef wajib string tidak kosong | null');
  }
  if (!isNonEmptyString(predicate)) throw new TypeError('createPropositionKey: predicate wajib string tidak kosong');
  if (!jsonSafe(value)) throw new TypeError('createPropositionKey: value wajib JSON-safe');
  return stableStringify([subjectRef, predicate, value]);
}

/** ID belief deterministik dari (ownerId, propositionKey, createdTick). */
export function createBeliefId(ownerId, propositionKey, createdTick) {
  if (!isNonEmptyString(ownerId) || !isNonEmptyString(propositionKey)) {
    throw new TypeError('createBeliefId: ownerId/propositionKey wajib string tidak kosong');
  }
  if (!Number.isSafeInteger(createdTick) || createdTick < 0) {
    throw new RangeError('createBeliefId: createdTick wajib integer >= 0');
  }
  return 'bel_' + hashString53(stableStringify([ownerId, propositionKey, createdTick]));
}

/** ID evidence unik dari (beliefId, observationId) — duplikat alami idempoten. */
export function createEvidenceId(beliefId, observationId) {
  if (!isNonEmptyString(beliefId) || !isNonEmptyString(observationId)) {
    throw new TypeError('createEvidenceId: beliefId/observationId wajib string tidak kosong');
  }
  return 'evi_' + hashString53(stableStringify([beliefId, observationId]));
}

/** ID knowledge fact deterministik dari (ownerId, propositionKey, acquiredTick). */
export function createKnowledgeFactId(ownerId, propositionKey, acquiredTick) {
  return 'know_' + hashString53(stableStringify([ownerId, propositionKey, acquiredTick]));
}

export function validateBeliefRecord(belief, path = 'belief') {
  const errors = [];
  if (!isPlainObject(belief)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: belief === null ? 'null' : typeof belief }] };
  }
  for (const key of Object.keys(belief)) {
    if (!BELIEF_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of BELIEF_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(belief, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(belief.id)) err(errors, path + '.id', 'string tidak kosong', belief.id);
  if (!isNonEmptyString(belief.ownerId)) err(errors, path + '.ownerId', 'string tidak kosong', belief.ownerId);
  if (belief.subjectRef !== null && !isNonEmptyString(belief.subjectRef)) {
    err(errors, path + '.subjectRef', 'string tidak kosong | null', belief.subjectRef);
  }
  if (!isNonEmptyString(belief.predicate)) err(errors, path + '.predicate', 'string tidak kosong', belief.predicate);
  if (!jsonSafe(belief.value)) err(errors, path + '.value', 'JSON-safe', typeof belief.value);
  if (!Number.isSafeInteger(belief.confidenceMilli) || belief.confidenceMilli < 0 || belief.confidenceMilli > 100000) {
    err(errors, path + '.confidenceMilli', 'integer 0..100000', belief.confidenceMilli);
  }
  if (!BELIEF_STATUSES.includes(belief.status)) {
    err(errors, path + '.status', BELIEF_STATUSES.join('|'), belief.status);
  }
  if (!Array.isArray(belief.provenanceIds) || belief.provenanceIds.some(id => !isNonEmptyString(id))
    || new Set(belief.provenanceIds).size !== belief.provenanceIds.length) {
    err(errors, path + '.provenanceIds', 'array string unik', belief.provenanceIds);
  } else if (stableStringify([...belief.provenanceIds].sort()) !== stableStringify(belief.provenanceIds)) {
    err(errors, path + '.provenanceIds', 'terurut canonical ascending', belief.provenanceIds);
  }
  for (const field of ['createdTick', 'updatedTick', 'lastEvidenceTick']) {
    if (!Number.isSafeInteger(belief[field]) || belief[field] < 0) {
      err(errors, path + '.' + field, 'integer >= 0', belief[field]);
    }
  }
  if (Number.isSafeInteger(belief.createdTick) && Number.isSafeInteger(belief.updatedTick)
    && belief.updatedTick < belief.createdTick) {
    err(errors, path + '.updatedTick', '>= createdTick', belief.updatedTick);
  }
  if (!isNonEmptyString(belief.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', belief.policyVersion);
  return { valid: errors.length === 0, errors };
}

export function validateEvidenceLink(link, path = 'evidenceLink') {
  const errors = [];
  if (!isPlainObject(link)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: link === null ? 'null' : typeof link }] };
  }
  for (const key of Object.keys(link)) {
    if (!EVIDENCE_LINK_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of EVIDENCE_LINK_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(link, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(link.id)) err(errors, path + '.id', 'string tidak kosong', link.id);
  if (!isNonEmptyString(link.beliefId)) err(errors, path + '.beliefId', 'string tidak kosong', link.beliefId);
  if (!isNonEmptyString(link.observationId)) err(errors, path + '.observationId', 'string tidak kosong', link.observationId);
  if (!EVIDENCE_STANCES.includes(link.stance)) {
    err(errors, path + '.stance', EVIDENCE_STANCES.join('|'), link.stance);
  }
  for (const field of ['weightMilli', 'sourceTrustMilli']) {
    if (!Number.isSafeInteger(link[field]) || link[field] < 0 || link[field] > 100000) {
      err(errors, path + '.' + field, 'integer 0..100000', link[field]);
    }
  }
  return { valid: errors.length === 0, errors };
}

export function validateKnowledgeFact(fact, path = 'knowledgeFact') {
  const errors = [];
  if (!isPlainObject(fact)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: fact === null ? 'null' : typeof fact }] };
  }
  for (const key of Object.keys(fact)) {
    if (!KNOWLEDGE_FACT_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of KNOWLEDGE_FACT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(fact, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(fact.id)) err(errors, path + '.id', 'string tidak kosong', fact.id);
  if (!isNonEmptyString(fact.ownerId)) err(errors, path + '.ownerId', 'string tidak kosong', fact.ownerId);
  if (!isNonEmptyString(fact.propositionKey)) err(errors, path + '.propositionKey', 'string tidak kosong', fact.propositionKey);
  if (!isNonEmptyString(fact.beliefId)) err(errors, path + '.beliefId', 'string tidak kosong', fact.beliefId);
  if (!KNOWLEDGE_ACCESS_LEVELS.includes(fact.accessLevel)) {
    err(errors, path + '.accessLevel', KNOWLEDGE_ACCESS_LEVELS.join('|'), fact.accessLevel);
  }
  if (!Number.isSafeInteger(fact.acquiredTick) || fact.acquiredTick < 0) {
    err(errors, path + '.acquiredTick', 'integer >= 0', fact.acquiredTick);
  }
  return { valid: errors.length === 0, errors };
}

/** Weight evidence (§79.4): floor(reliabilityMilli * sourceTrustMilli / 100000). */
export function computeEvidenceWeight(reliabilityMilli, sourceTrustMilli) {
  if (!Number.isSafeInteger(reliabilityMilli) || reliabilityMilli < 0 || reliabilityMilli > 100000
    || !Number.isSafeInteger(sourceTrustMilli) || sourceTrustMilli < 0 || sourceTrustMilli > 100000) {
    throw new RangeError('computeEvidenceWeight: reliability/trust wajib integer 0..100000');
  }
  return Math.floor(reliabilityMilli * sourceTrustMilli / 100000);
}

/** Total support/contradiction dari daftar link satu belief, masing-masing dijepit 1000000. */
export function computeEvidenceTotals(links, beliefId) {
  let support = 0;
  let contradiction = 0;
  for (const link of links) {
    if (!link || link.beliefId !== beliefId) continue;
    if (link.stance === 'supports') support += link.weightMilli;
    else if (link.stance === 'contradicts') contradiction += link.weightMilli;
  }
  return {
    supportTotal: Math.min(EVIDENCE_TOTAL_CAP, support),
    contradictionTotal: Math.min(EVIDENCE_TOTAL_CAP, contradiction),
  };
}

/**
 * Confidence & status dari total (§79.4):
 * confidence = floor(100000 * support / max(1, support+contradiction));
 * active bila support >= contradiction dan ada minimal satu support
 * (total support > 0); support=0 & contradiction>0 → 0/disputed.
 */
export function computeBeliefConfidence(supportTotal, contradictionTotal) {
  if (!Number.isSafeInteger(supportTotal) || supportTotal < 0
    || !Number.isSafeInteger(contradictionTotal) || contradictionTotal < 0) {
    throw new RangeError('computeBeliefConfidence: total wajib integer >= 0');
  }
  const confidenceMilli = Math.floor(100000 * supportTotal / Math.max(1, supportTotal + contradictionTotal));
  const status = (supportTotal >= contradictionTotal && supportTotal > 0) ? 'active' : 'disputed';
  return { confidenceMilli, status };
}

export function findBelief(draft, beliefId) {
  return (Array.isArray(draft.beliefs) ? draft.beliefs : []).find(b => b && b.id === beliefId) ?? null;
}

export function findObservation(draft, observationId) {
  return (Array.isArray(draft.observations) ? draft.observations : []).find(o => o && o.id === observationId) ?? null;
}

/**
 * applyEvidenceToDraft(draft, beliefId, {observationId, stance,
 * sourceTrustMilli}): validasi belief (bukan retracted) & observasi,
 * buat link deterministik; duplikat (belief,observation) → idempoten
 * {added:false}. Menghitung ulang confidence/status belief dari
 * seluruh link belief itu pada draft — dipakai service untuk
 * menghasilkan payload after-state; reducer memakai payload persis.
 */
export function applyEvidenceToDraft(draft, beliefId, input) {
  if (!isPlainObject(draft)) throw new TypeError('applyEvidenceToDraft: draft wajib objek state');
  if (!isPlainObject(input) || !isNonEmptyString(input.observationId)
    || !EVIDENCE_STANCES.includes(input.stance)
    || !Number.isSafeInteger(input.sourceTrustMilli)
    || input.sourceTrustMilli < 0 || input.sourceTrustMilli > 100000) {
    throw new TypeError('applyEvidenceToDraft: input wajib {observationId, stance supports|contradicts, sourceTrustMilli 0..100000}');
  }
  const belief = findBelief(draft, beliefId);
  if (!belief) throw codedError('BELIEF_NOT_FOUND', 'belief tidak ditemukan: ' + beliefId);
  if (belief.status === 'retracted') {
    throw codedError('BELIEF_RETRACTED', 'evidence pada belief retracted ditolak: ' + beliefId);
  }
  const observation = findObservation(draft, input.observationId);
  if (!observation) {
    throw codedError('OBSERVATION_NOT_FOUND', 'observasi tidak ditemukan: ' + input.observationId);
  }
  const linkCheck = validateObservationRecord(observation);
  if (!linkCheck.valid) {
    throw codedError('OBSERVATION_INVALID', linkCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.evidenceLinks)) draft.evidenceLinks = [];
  const existing = draft.evidenceLinks.find(l => l && l.beliefId === beliefId && l.observationId === input.observationId);
  if (existing) {
    return { added: false, evidence: canonicalClone(existing), belief: canonicalClone(belief) };
  }
  const link = {
    id: createEvidenceId(beliefId, input.observationId),
    beliefId,
    observationId: input.observationId,
    stance: input.stance,
    weightMilli: computeEvidenceWeight(observation.reliabilityMilli, input.sourceTrustMilli),
    sourceTrustMilli: input.sourceTrustMilli,
  };
  const check = validateEvidenceLink(link);
  if (!check.valid) {
    throw codedError('EVIDENCE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  draft.evidenceLinks.push(link);
  const totals = computeEvidenceTotals(draft.evidenceLinks, beliefId);
  const { confidenceMilli, status } = computeBeliefConfidence(totals.supportTotal, totals.contradictionTotal);
  belief.confidenceMilli = confidenceMilli;
  belief.status = status;
  belief.updatedTick = Math.max(belief.updatedTick, observation.observedTick);
  belief.lastEvidenceTick = Math.max(belief.lastEvidenceTick, observation.observedTick);
  belief.provenanceIds = [...new Set([...belief.provenanceIds, input.observationId])].sort();
  return { added: true, evidence: canonicalClone(link), belief: canonicalClone(belief) };
}

/** Draft helper bersama: sisipkan belief baru (payload exact). */
export function applyBeliefCreatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.belief)) {
    throw codedError('BELIEF_INVALID', 'payload BELIEF_CREATED wajib {belief}');
  }
  const check = validateBeliefRecord(payload.belief);
  if (!check.valid) {
    throw codedError('BELIEF_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.beliefs)) draft.beliefs = [];
  if (draft.beliefs.some(b => b && b.id === payload.belief.id)) {
    throw codedError('BELIEF_DUPLICATE', 'belief sudah ada: ' + payload.belief.id);
  }
  draft.beliefs.push(canonicalClone(payload.belief));
  return canonicalClone(payload.belief);
}

/**
 * Draft helper bersama: terapkan BELIEF_EVIDENCE_ADDED persis —
 * sisipkan link (duplikat = no-op idempoten) dan ganti belief
 * dengan after-state dari payload. Tanpa hitung ulang.
 */
export function applyBeliefEvidenceAddedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.belief) || !isPlainObject(payload.evidence)) {
    throw codedError('BELIEF_INVALID', 'payload BELIEF_EVIDENCE_ADDED wajib {belief, evidence}');
  }
  const beliefCheck = validateBeliefRecord(payload.belief);
  if (!beliefCheck.valid) {
    throw codedError('BELIEF_INVALID', beliefCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  const linkCheck = validateEvidenceLink(payload.evidence);
  if (!linkCheck.valid) {
    throw codedError('EVIDENCE_INVALID', linkCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.beliefs)) draft.beliefs = [];
  const index = draft.beliefs.findIndex(b => b && b.id === payload.belief.id);
  if (index < 0) {
    throw codedError('BELIEF_NOT_FOUND', 'belief tidak ditemukan: ' + payload.belief.id);
  }
  if (!Array.isArray(draft.evidenceLinks)) draft.evidenceLinks = [];
  if (!draft.evidenceLinks.some(l => l && l.id === payload.evidence.id)) {
    draft.evidenceLinks.push(canonicalClone(payload.evidence));
  }
  draft.beliefs[index] = canonicalClone(payload.belief);
  return canonicalClone(payload.belief);
}

/** Draft helper bersama: ganti belief dengan after-state penuh (disputed/retracted). */
export function applyBeliefUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.belief)) {
    throw codedError('BELIEF_INVALID', 'payload wajib {belief} after-state penuh');
  }
  const check = validateBeliefRecord(payload.belief);
  if (!check.valid) {
    throw codedError('BELIEF_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.beliefs)) draft.beliefs = [];
  const index = draft.beliefs.findIndex(b => b && b.id === payload.belief.id);
  if (index < 0) {
    throw codedError('BELIEF_NOT_FOUND', 'belief tidak ditemukan: ' + payload.belief.id);
  }
  draft.beliefs[index] = canonicalClone(payload.belief);
  return canonicalClone(payload.belief);
}

/** Draft helper bersama: sisipkan knowledge fact (duplikat ID = no-op). */
export function applyKnowledgeAcquiredToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.knowledgeFact)) {
    throw codedError('KNOWLEDGE_INVALID', 'payload KNOWLEDGE_ACQUIRED wajib {knowledgeFact}');
  }
  const check = validateKnowledgeFact(payload.knowledgeFact);
  if (!check.valid) {
    throw codedError('KNOWLEDGE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.knowledgeFacts)) draft.knowledgeFacts = [];
  if (!draft.knowledgeFacts.some(f => f && f.id === payload.knowledgeFact.id)) {
    draft.knowledgeFacts.push(canonicalClone(payload.knowledgeFact));
  }
  return canonicalClone(payload.knowledgeFact);
}

export function beliefCreatedReducer(draft, event) {
  applyBeliefCreatedToDraft(draft, event.payload);
}
export function beliefEvidenceAddedReducer(draft, event) {
  applyBeliefEvidenceAddedToDraft(draft, event.payload);
}
export function beliefDisputedReducer(draft, event) {
  if (!isPlainObject(event.payload) || !isPlainObject(event.payload.belief)
    || event.payload.belief.status !== 'disputed') {
    throw codedError('BELIEF_INVALID', 'payload BELIEF_DISPUTED wajib {belief} berstatus disputed');
  }
  applyBeliefUpdatedToDraft(draft, event.payload);
}
export function beliefRetractedReducer(draft, event) {
  if (!isPlainObject(event.payload) || !isPlainObject(event.payload.belief)
    || event.payload.belief.status !== 'retracted') {
    throw codedError('BELIEF_INVALID', 'payload BELIEF_RETRACTED wajib {belief} berstatus retracted');
  }
  applyBeliefUpdatedToDraft(draft, event.payload);
}
export function knowledgeAcquiredReducer(draft, event) {
  applyKnowledgeAcquiredToDraft(draft, event.payload);
}
