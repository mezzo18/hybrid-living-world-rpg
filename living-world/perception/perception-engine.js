// Perception engine (Blueprint v1.4 §79.5, batch B6): ingest
// observasi → evidence → belief/knowledge lewat event resmi.
// World truth tidak pernah ditulis dari belief: modul ini hanya
// menulis observations/beliefs/evidenceLinks/knowledgeFacts.
// Privasi: belief A tidak dapat dibaca sebagai milik B
// (getBelief(ownerId mismatch) → null).
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import {
  applyObservationRecordedToDraft,
  createObservation,
  validateObservationRecord,
  validateObservationValue,
} from './observation.js';
import {
  applyBeliefCreatedToDraft,
  applyBeliefEvidenceAddedToDraft,
  applyBeliefUpdatedToDraft,
  applyEvidenceToDraft,
  applyKnowledgeAcquiredToDraft,
  computeBeliefConfidence,
  computeEvidenceTotals,
  createBeliefId,
  createEvidenceId,
  createKnowledgeFactId,
  createPropositionKey,
  findBelief,
  validateKnowledgeFact,
} from './belief.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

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
function assertManager(manager, fn) {
  if (!manager || typeof manager.getState !== 'function' || typeof manager.dispatchNew !== 'function') {
    throw new TypeError(fn + ': manager wajib WorldManager (dengan getState/dispatchNew)');
  }
}
// Koreksi Tahap G: precondition dibaca lewat SystemReadView perception-engine.
function perceptionView(manager, domains = ['knowledge.observations', 'knowledge.beliefs', 'knowledge.factsKnown', 'character.identity', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'perception-engine');
  const state = { currentTime: { tick: 0 } };
  if (domains.includes('knowledge.observations')) state.observations = view.read('knowledge.observations');
  if (domains.includes('knowledge.beliefs')) Object.assign(state, view.read('knowledge.beliefs'));
  if (domains.includes('knowledge.factsKnown')) state.knowledgeFacts = view.read('knowledge.factsKnown');
  if (domains.includes('character.identity')) state.characters = view.read('character.identity');
  if (domains.includes('world.time')) state.currentTime = view.read('world.time').currentTime;
  return { state, revision };
}
function knownCharacterIds(state) {
  return new Set((Array.isArray(state.characters) ? state.characters : [])
    .map(c => c && c.identity && c.identity.id).filter(isNonEmptyString));
}

/**
 * getBelief(readView, ownerId, beliefId) (§79.5): clone belief milik
 * owner PERSIS; belief milik owner lain atau tak dikenal → null
 * (observer A tidak dapat membaca belief privat B).
 */
export function getBelief(readView, ownerId, beliefId) {
  if (!isPlainObject(readView)) throw new TypeError('getBelief: readView wajib objek state');
  if (!isNonEmptyString(ownerId) || !isNonEmptyString(beliefId)) {
    throw new TypeError('getBelief: ownerId/beliefId wajib string tidak kosong');
  }
  const belief = findBelief(readView, beliefId);
  if (!belief || belief.ownerId !== ownerId) return null;
  return canonicalClone(belief);
}

/**
 * getKnownFacts(readView, ownerId, filter?) (§79.5): clone
 * KnowledgeFact milik owner, terurut ID; filter opsional tertutup
 * {accessLevel?, propositionKey?}. Tak dikenal → [].
 */
export function getKnownFacts(readView, ownerId, filter = {}) {
  if (!isPlainObject(readView)) throw new TypeError('getKnownFacts: readView wajib objek state');
  if (!isNonEmptyString(ownerId)) throw new TypeError('getKnownFacts: ownerId wajib string tidak kosong');
  if (!isPlainObject(filter)) throw new TypeError('getKnownFacts: filter wajib objek');
  for (const key of Object.keys(filter)) {
    if (!['accessLevel', 'propositionKey'].includes(key)) {
      throw new TypeError('getKnownFacts: field filter tidak dikenal: ' + key);
    }
  }
  return (Array.isArray(readView.knowledgeFacts) ? readView.knowledgeFacts : [])
    .filter(f => f && f.ownerId === ownerId
      && (filter.accessLevel === undefined || f.accessLevel === filter.accessLevel)
      && (filter.propositionKey === undefined || f.propositionKey === filter.propositionKey))
    .map(f => canonicalClone(f))
    .sort((a, b) => (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)));
}

function dispatchSteps(manager, steps, reads) {
  const events = [];
  for (const step of steps) {
    const { revision } = perceptionView(manager, reads);
    const result = dispatchSystemCommand(manager, {
      systemId: 'perception-engine', reads, expectedRevision: revision,
      event: {
        type: step.type,
        targetIds: step.targetIds,
        causeType: 'SYSTEM',
        payload: step.payload,
        effects: [{ system: 'character-engine', description: step.description }],
      },
      mutator: draft => { step.apply(draft, step.payload); },
    });
    if (!result.ok) return { ok: false, failedEventType: step.type, result, events };
    events.push(result.event);
  }
  return { ok: true, events };
}

function beliefForProposition(state, ownerId, propositionKey) {
  return (Array.isArray(state.beliefs) ? state.beliefs : []).find(b => b
    && b.ownerId === ownerId
    && b.status !== 'retracted'
    && createPropositionKey(b.subjectRef, b.predicate, b.value) === propositionKey) ?? null;
}

/**
 * ingestObservation(manager, inputOrRecord, options) (§79.4–79.5):
 * validasi observer terdaftar & skema predicate, rekam observasi,
 * bentuk/dukung belief proposisi observasi dengan satu evidence
 * supports, dan peroleh KnowledgeFact bila belief menjadi aktif
 * untuk pertama kalinya. Observasi duplikat → idempoten tanpa
 * event baru. options {tick?, predicateRegistry?, sourceTrustMilli?
 * (default 100000), accessLevel? (default 'private'),
 * policyVersion? (default '1')}.
 */
export function ingestObservation(manager, inputOrRecord, options = {}) {
  const fn = 'ingestObservation';
  assertManager(manager, fn);
  if (!isPlainObject(inputOrRecord)) throw new TypeError(fn + ': input wajib objek observasi/record');
  const { state } = perceptionView(manager);
  const known = knownCharacterIds(state);
  const currentTick = state.currentTime.tick;
  let record;
  if (isNonEmptyString(inputOrRecord.id) && Object.prototype.hasOwnProperty.call(inputOrRecord, 'visibilityPolicyVersion')) {
    const check = validateObservationRecord(inputOrRecord);
    if (!check.valid) {
      throw codedError('OBSERVATION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    }
    if (!known.has(inputOrRecord.observerId)) {
      throw codedError('OBSERVATION_OBSERVER_UNKNOWN', 'observer tidak terdaftar: ' + inputOrRecord.observerId);
    }
    validateObservationValue(inputOrRecord.predicate, inputOrRecord.value, options.predicateRegistry ?? null);
    record = canonicalClone(inputOrRecord);
  } else {
    record = createObservation(inputOrRecord, {
      tick: options.tick ?? currentTick,
      knownCharacterIds: known,
      predicateRegistry: options.predicateRegistry ?? null,
    });
  }
  const sourceTrustMilli = options.sourceTrustMilli ?? 100000;
  if (!Number.isSafeInteger(sourceTrustMilli) || sourceTrustMilli < 0 || sourceTrustMilli > 100000) {
    throw new RangeError(fn + ': sourceTrustMilli wajib integer 0..100000');
  }
  const accessLevel = options.accessLevel ?? 'private';
  if (!['private', 'shareable', 'public'].includes(accessLevel)) {
    throw new RangeError(fn + ': accessLevel harus private|shareable|public');
  }
  const policyVersion = options.policyVersion ?? '1';
  if (!isNonEmptyString(policyVersion)) throw new TypeError(fn + ': policyVersion wajib string tidak kosong');

  const existingObservation = (Array.isArray(state.observations) ? state.observations : [])
    .find(o => o && o.id === record.id);
  if (existingObservation) {
    return {
      ok: true, duplicate: true, observation: canonicalClone(existingObservation),
      evidence: null, belief: null, knowledgeFact: null, events: [],
    };
  }

  const propositionKey = createPropositionKey(record.observedEntityId, record.predicate, record.value);
  const steps = [{
    type: 'OBSERVATION_RECORDED',
    targetIds: [record.observerId],
    description: 'Observasi ' + record.predicate + ' oleh ' + record.observerId + ' pada tick ' + record.observedTick,
    payload: { observation: record },
    apply: applyObservationRecordedToDraft,
  }];

  // Simulasi draft lokal untuk after-state eksak sebelum dispatch mana pun.
  const sim = canonicalClone(state);
  applyObservationRecordedToDraft(sim, { observation: record });
  let belief = beliefForProposition(sim, record.observerId, propositionKey);
  let createdBelief = false;
  if (!belief) {
    createdBelief = true;
    belief = {
      id: createBeliefId(record.observerId, propositionKey, record.observedTick),
      ownerId: record.observerId,
      subjectRef: record.observedEntityId,
      predicate: record.predicate,
      value: canonicalClone(record.value),
      confidenceMilli: 0,
      status: 'disputed',
      provenanceIds: [],
      createdTick: record.observedTick,
      updatedTick: record.observedTick,
      lastEvidenceTick: record.observedTick,
      policyVersion,
    };
    if (!Array.isArray(sim.beliefs)) sim.beliefs = [];
    sim.beliefs.push(canonicalClone(belief));
    steps.push({
      type: 'BELIEF_CREATED',
      targetIds: [record.observerId],
      description: 'Belief baru ' + record.observerId + ' tentang ' + record.predicate,
      payload: { belief: canonicalClone(belief) },
      apply: applyBeliefCreatedToDraft,
    });
  }
  const evidenceResult = applyEvidenceToDraft(sim, belief.id, {
    observationId: record.id, stance: 'supports', sourceTrustMilli,
  });
  const afterBelief = evidenceResult.belief;
  steps.push({
    type: 'BELIEF_EVIDENCE_ADDED',
    targetIds: [record.observerId],
    description: 'Evidence mendukung belief ' + belief.id,
    payload: { belief: afterBelief, evidence: evidenceResult.evidence },
    apply: applyBeliefEvidenceAddedToDraft,
  });
  if (!createdBelief && belief.status === 'active' && afterBelief.status === 'disputed') {
    steps.push({
      type: 'BELIEF_DISPUTED',
      targetIds: [record.observerId],
      description: 'Belief ' + belief.id + ' disputed oleh evidence baru',
      payload: { belief: afterBelief },
      apply: applyBeliefUpdatedToDraft,
    });
  }
  let knowledgeFact = null;
  const alreadyKnown = (Array.isArray(state.knowledgeFacts) ? state.knowledgeFacts : [])
    .some(f => f && f.ownerId === record.observerId && f.propositionKey === propositionKey);
  if (afterBelief.status === 'active' && !alreadyKnown) {
    knowledgeFact = {
      id: createKnowledgeFactId(record.observerId, propositionKey, record.observedTick),
      ownerId: record.observerId,
      propositionKey,
      beliefId: belief.id,
      accessLevel,
      acquiredTick: record.observedTick,
    };
    const factCheck = validateKnowledgeFact(knowledgeFact);
    if (!factCheck.valid) {
      throw codedError('KNOWLEDGE_INVALID', factCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    }
    steps.push({
      type: 'KNOWLEDGE_ACQUIRED',
      targetIds: [record.observerId],
      description: 'Pengetahuan diperoleh: ' + record.predicate,
      payload: { knowledgeFact },
      apply: applyKnowledgeAcquiredToDraft,
    });
  }
  const dispatched = dispatchSteps(manager, steps,
    ['knowledge.observations', 'knowledge.beliefs', 'knowledge.factsKnown', 'character.identity', 'world.time']);
  if (!dispatched.ok) return { ok: false, duplicate: false, ...dispatched };
  return {
    ok: true, duplicate: false,
    observation: record,
    evidence: evidenceResult.evidence,
    belief: afterBelief,
    knowledgeFact,
    events: dispatched.events,
  };
}

/**
 * updateBeliefFromEvidence(manager, beliefId, {observationId, stance,
 * sourceTrustMilli}) (§79.4): tambah evidence pada belief yang ada
 * dari observasi yang sudah tercatat. Duplikat (belief,observasi)
 * idempoten tanpa event. Transisi ke disputed menerbitkan
 * BELIEF_DISPUTED; transisi kembali aktif menerbitkan
 * KNOWLEDGE_ACQUIRED bila fact belum ada.
 */
export function updateBeliefFromEvidence(manager, beliefId, input) {
  const fn = 'updateBeliefFromEvidence';
  assertManager(manager, fn);
  if (!isNonEmptyString(beliefId)) throw new TypeError(fn + ': beliefId wajib string tidak kosong');
  const { state } = perceptionView(manager, ['knowledge.observations', 'knowledge.beliefs', 'knowledge.factsKnown', 'world.time']);
  const beliefBefore = findBelief(state, beliefId);
  if (!beliefBefore) throw codedError('BELIEF_NOT_FOUND', 'belief tidak ditemukan: ' + beliefId);
  // Simulasi pada klon untuk after-state + deteksi duplikat sebelum event apa pun.
  const sim = canonicalClone(state);
  const simulated = applyEvidenceToDraft(sim, beliefId, input);
  if (!simulated.added) {
    return {
      ok: true, duplicate: true, changed: false,
      evidence: simulated.evidence, belief: simulated.belief, events: [],
    };
  }
  const afterBelief = simulated.belief;
  const steps = [{
    type: 'BELIEF_EVIDENCE_ADDED',
    targetIds: [beliefBefore.ownerId],
    description: 'Evidence ' + input.stance + ' untuk belief ' + beliefId,
    payload: { belief: afterBelief, evidence: simulated.evidence },
    apply: applyBeliefEvidenceAddedToDraft,
  }];
  if (beliefBefore.status === 'active' && afterBelief.status === 'disputed') {
    steps.push({
      type: 'BELIEF_DISPUTED',
      targetIds: [beliefBefore.ownerId],
      description: 'Belief ' + beliefId + ' disputed',
      payload: { belief: afterBelief },
      apply: applyBeliefUpdatedToDraft,
    });
  }
  let knowledgeFact = null;
  if (beliefBefore.status !== 'active' && afterBelief.status === 'active') {
    const propositionKey = createPropositionKey(afterBelief.subjectRef, afterBelief.predicate, afterBelief.value);
    const alreadyKnown = (Array.isArray(state.knowledgeFacts) ? state.knowledgeFacts : [])
      .some(f => f && f.ownerId === afterBelief.ownerId && f.propositionKey === propositionKey);
    if (!alreadyKnown) {
      knowledgeFact = {
        id: createKnowledgeFactId(afterBelief.ownerId, propositionKey, afterBelief.lastEvidenceTick),
        ownerId: afterBelief.ownerId,
        propositionKey,
        beliefId,
        accessLevel: 'private',
        acquiredTick: afterBelief.lastEvidenceTick,
      };
      steps.push({
        type: 'KNOWLEDGE_ACQUIRED',
        targetIds: [afterBelief.ownerId],
        description: 'Pengetahuan diperoleh kembali: ' + afterBelief.predicate,
        payload: { knowledgeFact },
        apply: applyKnowledgeAcquiredToDraft,
      });
    }
  }
  const dispatched = dispatchSteps(manager, steps,
    ['knowledge.observations', 'knowledge.beliefs', 'knowledge.factsKnown', 'world.time']);
  if (!dispatched.ok) return { ok: false, duplicate: false, changed: false, ...dispatched };
  return {
    ok: true, duplicate: false, changed: true,
    evidence: simulated.evidence, belief: afterBelief, knowledgeFact,
    events: dispatched.events,
  };
}

/**
 * Retraksi eksplisit (§79.4): belief → retracted dengan provenance
 * utuh (tidak ada penghapusan senyap). Retracted bersifat terminal
 * untuk evidence baru.
 */
export function retractBelief(manager, beliefId) {
  const fn = 'retractBelief';
  assertManager(manager, fn);
  if (!isNonEmptyString(beliefId)) throw new TypeError(fn + ': beliefId wajib string tidak kosong');
  const { state } = perceptionView(manager, ['knowledge.beliefs', 'world.time']);
  const belief = findBelief(state, beliefId);
  if (!belief) throw codedError('BELIEF_NOT_FOUND', 'belief tidak ditemukan: ' + beliefId);
  if (belief.status === 'retracted') {
    return { ok: true, changed: false, belief: canonicalClone(belief), events: [] };
  }
  const after = {
    ...canonicalClone(belief), status: 'retracted', updatedTick: state.currentTime.tick,
  };
  const dispatched = dispatchSteps(manager, [{
    type: 'BELIEF_RETRACTED',
    targetIds: [belief.ownerId],
    description: 'Belief ' + beliefId + ' diretraksi eksplisit',
    payload: { belief: after },
    apply: applyBeliefUpdatedToDraft,
  }], ['knowledge.beliefs', 'world.time']);
  if (!dispatched.ok) return { ok: false, changed: false, ...dispatched };
  return { ok: true, changed: true, belief: after, events: dispatched.events };
}

export {
  computeBeliefConfidence,
  computeEvidenceTotals,
  createEvidenceId,
};
