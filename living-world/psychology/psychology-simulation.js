// Psychology simulation (Blueprint v1.4 §78.4, batch B5): agregasi
// layanan motivasi/konflik lewat transaksi resmi, adapter
// EmotionStateV2 (tanpa menulis ulang WorldState.emotions historis),
// evaluator stimulus emosi berurutan ruleId leksikal di atas
// evaluator M2.2.2 yang sudah ada, decay wrapper, dan snapshot
// psikologi agregat. Psychology tidak pernah memilih aksi/kognisi.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { createDefaultEmotion } from '../character/public-api.js';
import {
  computeStimulusEmotion,
  applyEmotionDecayToDraft,
} from '../character/public-api.js';
import {
  applyMotivationCreatedToDraft,
  applyMotivationUpdatedToDraft,
  evaluateMotivationTriggers,
  resolveMotivationRules,
} from './motivation.js';
import {
  applyInternalConflictCreatedToDraft,
  applyInternalConflictResolvedToDraft,
  evaluateInternalConflicts,
  resolveConflictPolicy,
} from './internal-conflict.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

// --- EmotionStateV2 adapter (§78.2) ---

export const EMOTION_V2_FIELDS = Object.freeze([
  'characterId', 'schemaVersion', 'valence', 'arousal', 'lastUpdatedTick', 'lastStimulusType',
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
function assertManager(manager, fn) {
  if (!manager || typeof manager.getState !== 'function' || typeof manager.dispatchNew !== 'function') {
    throw new TypeError(fn + ': manager wajib WorldManager (dengan getState/dispatchNew)');
  }
}
// Koreksi Tahap G: precondition dibaca lewat SystemReadView psychology-engine.
function psychologyView(manager, domains = ['psychology.motivation', 'psychology.conflict', 'character.identity', 'character.needs', 'knowledge.beliefs', 'society.relationships', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'psychology-engine');
  const state = { currentTime: { tick: 0 } };
  if (domains.includes('psychology.personality')) state.personalities = view.read('psychology.personality');
  if (domains.includes('psychology.emotion')) state.emotions = view.read('psychology.emotion');
  if (domains.includes('psychology.motivation')) state.motivations = view.read('psychology.motivation');
  if (domains.includes('psychology.conflict')) state.internalConflicts = view.read('psychology.conflict');
  if (domains.includes('character.identity')) state.characters = view.read('character.identity');
  if (domains.includes('character.needs')) {
    const needs = view.read('character.needs');
    state.lifeStates = needs.lifeStates;
    state.lifeStatesV2 = needs.lifeStatesV2;
  }
  if (domains.includes('knowledge.beliefs')) Object.assign(state, view.read('knowledge.beliefs'));
  if (domains.includes('society.relationships')) state.relationships = view.read('society.relationships');
  if (domains.includes('world.events')) state.eventLog = view.read('world.events');
  if (domains.includes('world.time')) state.currentTime = view.read('world.time').currentTime;
  return { state, revision };
}

/** Validasi EmotionStateV2 adapter: skala sama dengan kontrak M2.2.1 (0..100). */
export function validateEmotionStateV2(entry, path = 'emotionV2') {
  const errors = [];
  const err = (p, expected, actual) => errors.push({ path: p, expected, actual });
  if (!isPlainObject(entry)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: entry === null ? 'null' : typeof entry }] };
  }
  for (const key of Object.keys(entry)) {
    if (!EMOTION_V2_FIELDS.includes(key)) err(path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of EMOTION_V2_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(entry, field)) err(path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(entry.characterId)) err(path + '.characterId', 'string tidak kosong', entry.characterId);
  if (entry.schemaVersion !== 2) err(path + '.schemaVersion', '2', entry.schemaVersion);
  for (const field of ['valence', 'arousal']) {
    if (!Number.isInteger(entry[field]) || entry[field] < 0 || entry[field] > 100) {
      err(path + '.' + field, 'integer 0..100', entry[field]);
    }
  }
  if (!Number.isSafeInteger(entry.lastUpdatedTick) || entry.lastUpdatedTick < 0) {
    err(path + '.lastUpdatedTick', 'integer >= 0', entry.lastUpdatedTick);
  }
  if (entry.lastStimulusType !== null && !isNonEmptyString(entry.lastStimulusType)) {
    err(path + '.lastStimulusType', 'string tidak kosong | null', entry.lastStimulusType);
  }
  return { valid: errors.length === 0, errors };
}

/** Buat EmotionStateV2 dari nilai eksplisit (tanpa RNG). */
export function createEmotionStateV2(characterId, { tick = 0, valence = 50, arousal = 20, lastStimulusType = null } = {}) {
  const entry = { characterId, schemaVersion: 2, valence, arousal, lastUpdatedTick: tick, lastStimulusType };
  const check = validateEmotionStateV2(entry);
  if (!check.valid) {
    throw new TypeError('createEmotionStateV2: ' + check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  return entry;
}

/**
 * Adapter baca: proyeksikan entri emosi V1 M2.2.1 menjadi V2 TANPA
 * mengubah record historis WorldState.emotions (§78.2). Entri V1
 * tidak valid → throw eksplisit, bukan adaptasi diam-diam.
 */
export function adaptEmotionV1ToV2(entryV1) {
  if (!isPlainObject(entryV1)) throw new TypeError('adaptEmotionV1ToV2: entryV1 wajib objek emosi');
  return createEmotionStateV2(entryV1.characterId, {
    tick: entryV1.lastUpdatedTick,
    valence: entryV1.valence,
    arousal: entryV1.arousal,
    lastStimulusType: entryV1.lastStimulusType ?? null,
  });
}

/** Entri emosi V1 di readView, atau baseline default untuk karakter dikenal. */
function emotionEntryIn(readView, characterId) {
  const entry = (Array.isArray(readView.emotions) ? readView.emotions : [])
    .find(e => e && e.characterId === characterId);
  return entry ?? null;
}

// --- Evaluator stimulus emosi (§78.3) di atas M2.2.2 ---

export const EMOTION_STIMULUS_RULE_FIELDS = Object.freeze([
  'ruleId', 'eventTypes', 'requiredAppraisalTags', 'valenceDelta', 'arousalDelta',
]);

function validateEmotionRule(rule, path) {
  const errors = [];
  const err = (p, expected, actual) => errors.push({ path: p, expected, actual });
  if (!isPlainObject(rule)) return [{ path, expected: 'plain object', actual: typeof rule }];
  for (const key of Object.keys(rule)) {
    if (!EMOTION_STIMULUS_RULE_FIELDS.includes(key)) err(path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of EMOTION_STIMULUS_RULE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(rule, field)) err(path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(rule.ruleId)) err(path + '.ruleId', 'string tidak kosong', rule.ruleId);
  if (!Array.isArray(rule.eventTypes) || rule.eventTypes.some(t => !isNonEmptyString(t))
    || new Set(rule.eventTypes).size !== rule.eventTypes.length) {
    err(path + '.eventTypes', 'array string unik (boleh kosong = semua)', rule.eventTypes);
  }
  if (!Array.isArray(rule.requiredAppraisalTags) || rule.requiredAppraisalTags.some(t => !isNonEmptyString(t))
    || new Set(rule.requiredAppraisalTags).size !== rule.requiredAppraisalTags.length) {
    err(path + '.requiredAppraisalTags', 'array string unik', rule.requiredAppraisalTags);
  }
  for (const field of ['valenceDelta', 'arousalDelta']) {
    if (!Number.isSafeInteger(rule[field]) || rule[field] < -100 || rule[field] > 100) {
      err(path + '.' + field, 'integer -100..100', rule[field]);
    }
  }
  return errors;
}

/**
 * evaluateEmotionStimulus(readView, stimulus, policy) (§78.3–78.4):
 * murni. Urutan rule leksikal ruleId; delta integer; clamp 0..100
 * lewat evaluator M2.2.2 (computeStimulusEmotion, termasuk decay
 * tertunda). Event ID yang sama yang sudah tercatat sebagai
 * EMOTION_STIMULUS_APPLIED untuk karakter ini → alreadyApplied
 * (idempoten). stimulus: {eventId, eventType, characterId,
 * appraisalTags?, valenceDelta?, arousalDelta?, stimulusType?, tick?}
 * policy: {rules?, minutesPerHour?}.
 */
export function evaluateEmotionStimulus(readView, stimulus, policy = {}) {
  const fn = 'evaluateEmotionStimulus';
  if (!isPlainObject(readView)) throw new TypeError(fn + ': readView wajib objek state');
  if (!isPlainObject(stimulus)) throw new TypeError(fn + ': stimulus wajib objek StimulusContext');
  for (const key of Object.keys(stimulus)) {
    if (!['eventId', 'eventType', 'characterId', 'appraisalTags', 'valenceDelta', 'arousalDelta', 'stimulusType', 'tick'].includes(key)) {
      throw new TypeError(fn + ': field stimulus tidak dikenal: ' + key);
    }
  }
  if (!isNonEmptyString(stimulus.eventId)) throw new TypeError(fn + ': eventId wajib string tidak kosong');
  if (!isNonEmptyString(stimulus.eventType)) throw new TypeError(fn + ': eventType wajib string tidak kosong');
  if (!isNonEmptyString(stimulus.characterId)) throw new TypeError(fn + ': characterId wajib string tidak kosong');
  const tags = stimulus.appraisalTags ?? [];
  if (!Array.isArray(tags) || tags.some(t => !isNonEmptyString(t))) {
    throw new TypeError(fn + ': appraisalTags wajib array string');
  }
  for (const field of ['valenceDelta', 'arousalDelta']) {
    if (stimulus[field] !== undefined
      && (!Number.isSafeInteger(stimulus[field]) || stimulus[field] < -100 || stimulus[field] > 100)) {
      throw new RangeError(fn + ': ' + field + ' langsung wajib integer -100..100');
    }
  }
  const minutesPerHour = policy.minutesPerHour ?? 60;
  if (!Number.isSafeInteger(minutesPerHour) || minutesPerHour < 1) {
    throw new RangeError(fn + ': policy.minutesPerHour wajib integer >= 1');
  }
  const rules = policy.rules ?? [];
  if (!Array.isArray(rules)) throw new TypeError(fn + ': policy.rules wajib array');
  const seenRuleIds = new Set();
  rules.forEach((rule, i) => {
    const ruleErrors = validateEmotionRule(rule, 'policy.rules[' + i + ']');
    if (ruleErrors.length > 0) {
      throw codedError('EMOTION_RULE_INVALID', ruleErrors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    }
    if (seenRuleIds.has(rule.ruleId)) {
      throw codedError('EMOTION_RULE_DUPLICATE', 'ruleId duplikat: ' + rule.ruleId);
    }
    seenRuleIds.add(rule.ruleId);
  });
  const targetTick = stimulus.tick ?? (isPlainObject(readView.currentTime) ? readView.currentTime.tick : undefined);
  if (!Number.isSafeInteger(targetTick) || targetTick < 0) {
    throw new TypeError(fn + ': tick stimulus/readView.currentTime.tick wajib integer >= 0');
  }

  const existing = emotionEntryIn(readView, stimulus.characterId);
  const log = Array.isArray(readView.eventLog) ? readView.eventLog : [];
  const alreadyApplied = log.some(e => e && e.type === 'EMOTION_STIMULUS_APPLIED'
    && Array.isArray(e.targetIds) && e.targetIds.includes(stimulus.characterId)
    && ((e.payload && e.payload.sourceEventId === stimulus.eventId)
      || (Array.isArray(e.cause?.eventIds) && e.cause.eventIds.includes(stimulus.eventId))));
  if (alreadyApplied) {
    const current = existing ?? createDefaultEmotion(stimulus.characterId, { tick: targetTick });
    return {
      characterId: stimulus.characterId, eventId: stimulus.eventId,
      alreadyApplied: true, appliedRules: [],
      valenceBefore: current.valence, arousalBefore: current.arousal,
      entry: canonicalClone(current),
    };
  }

  const matched = [...rules]
    .sort((a, b) => (a.ruleId < b.ruleId ? -1 : (a.ruleId > b.ruleId ? 1 : 0)))
    .filter(rule => (rule.eventTypes.length === 0 || rule.eventTypes.includes(stimulus.eventType))
      && rule.requiredAppraisalTags.every(t => tags.includes(t)));
  let valenceDelta = stimulus.valenceDelta ?? 0;
  let arousalDelta = stimulus.arousalDelta ?? 0;
  for (const rule of matched) {
    valenceDelta += rule.valenceDelta;
    arousalDelta += rule.arousalDelta;
  }
  const before = existing ?? createDefaultEmotion(stimulus.characterId, { tick: targetTick });
  const entry = computeStimulusEmotion(existing, {
    characterId: stimulus.characterId,
    stimulusType: stimulus.stimulusType ?? stimulus.eventType,
    valenceDelta, arousalDelta,
  }, targetTick, minutesPerHour);
  return {
    characterId: stimulus.characterId, eventId: stimulus.eventId,
    alreadyApplied: false,
    appliedRules: matched.map(r => r.ruleId),
    valenceBefore: before.valence, arousalBefore: before.arousal,
    entry,
  };
}

/**
 * advanceEmotionDecay(draft, fromTick, toTick, policy) (§78.4):
 * delegasi ke helper M2.2.2 yang sama dengan service & reducer
 * (satu algoritma decay). Mengembalikan characterId yang berubah.
 * Dinamai advanceEmotionDecayOnDraft pada ekspor publik karena
 * nama advanceEmotionDecay sudah menjadi API layanan manager
 * M2.2.2 yang teruji (backward compatibility didahulukan).
 */
export function advanceEmotionDecayOnDraft(draft, fromTick, toTick, policy = {}) {
  if (!isPlainObject(draft)) throw new TypeError('advanceEmotionDecay: draft wajib objek state');
  if (!Number.isSafeInteger(fromTick) || !Number.isSafeInteger(toTick) || toTick < fromTick || fromTick < 0) {
    throw new RangeError('advanceEmotionDecay: wajib 0 <= fromTick <= toTick integer');
  }
  const minutesPerHour = policy.minutesPerHour ?? 60;
  return applyEmotionDecayToDraft(draft, toTick, minutesPerHour);
}

// --- Snapshot agregat (§78.4) ---

/**
 * getPsychologySnapshot(characterId, readView): agregat baca murni
 * {characterId, personality, emotion, emotionV2, motivations,
 * internalConflicts}. Karakter tak dikenal (bila characters ada)
 * → null. Clones — tidak ada referensi internal yang bocor.
 */
export function getPsychologySnapshot(characterId, readView) {
  if (!isNonEmptyString(characterId)) {
    throw new TypeError('getPsychologySnapshot: characterId wajib string tidak kosong');
  }
  if (!isPlainObject(readView)) throw new TypeError('getPsychologySnapshot: readView wajib objek state');
  if (Array.isArray(readView.characters)) {
    const known = readView.characters.some(c => c && c.identity && c.identity.id === characterId);
    if (!known) return null;
  }
  const personality = (Array.isArray(readView.personalities) ? readView.personalities : [])
    .find(p => p && p.characterId === characterId) ?? null;
  const emotion = emotionEntryIn(readView, characterId);
  const motivations = (Array.isArray(readView.motivations) ? readView.motivations : [])
    .filter(m => m && m.characterId === characterId)
    .map(m => canonicalClone(m))
    .sort((a, b) => (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)));
  const internalConflicts = (Array.isArray(readView.internalConflicts) ? readView.internalConflicts : [])
    .filter(c => c && c.characterId === characterId)
    .map(c => canonicalClone(c))
    .sort((a, b) => (a.id < b.id ? -1 : (a.id > b.id ? 1 : 0)));
  return {
    characterId,
    personality: personality ? canonicalClone(personality) : null,
    emotion: emotion ? canonicalClone(emotion) : null,
    emotionV2: emotion ? adaptEmotionV1ToV2(emotion) : null,
    motivations,
    internalConflicts,
  };
}

// --- Layanan transaksi resmi ---

function dispatchPsychologyEvents(manager, steps, reads) {
  const events = [];
  for (const step of steps) {
    const { revision } = psychologyView(manager, reads);
    const result = dispatchSystemCommand(manager, {
      systemId: 'psychology-engine', reads, expectedRevision: revision,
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

/**
 * Evaluasi trigger motivasi untuk satu event lalu terapkan kandidat
 * lewat event resmi (MOTIVATION_CREATED / MOTIVATION_UPDATED).
 * Event sumber hanya dibaca — tidak pernah ditulis psychology.
 */
export function applyMotivationEvaluation(manager, event, options = {}) {
  const fn = 'applyMotivationEvaluation';
  assertManager(manager, fn);
  const { state } = psychologyView(manager);
  const candidates = evaluateMotivationTriggers(state, event, options);
  if (candidates.length === 0) return { ok: true, candidates, events: [] };
  const steps = [];
  for (const candidate of candidates) {
    if (candidate.decision === 'create') {
      steps.push({
        type: 'MOTIVATION_CREATED',
        targetIds: [candidate.motivation.characterId],
        description: 'Motivasi ' + candidate.motivation.motiveType + ' dibuat untuk ' + candidate.motivation.characterId,
        payload: { motivation: candidate.motivation, ruleId: candidate.ruleId, policyVersion: resolveMotivationRules(options.rules ?? null).get(candidate.ruleId)?.policyVersion ?? null },
        apply: applyMotivationCreatedToDraft,
      });
    } else {
      const existing = (state.motivations ?? []).find(m => m && m.id === candidate.motivationId);
      const after = {
        ...canonicalClone(existing),
        strengthMilli: candidate.strengthMilli,
        sourceEventIds: candidate.sourceEventIds,
        updatedTick: candidate.updatedTick,
      };
      steps.push({
        type: 'MOTIVATION_UPDATED',
        targetIds: [candidate.characterId],
        description: 'Motivasi ' + candidate.motivationId + ' diperbarui (merge ' + candidate.ruleId + ')',
        payload: { motivation: after, ruleId: candidate.ruleId },
        apply: applyMotivationUpdatedToDraft,
      });
    }
  }
  const dispatched = dispatchPsychologyEvents(manager, steps,
    ['psychology.motivation', 'psychology.conflict', 'character.identity', 'character.needs', 'knowledge.beliefs', 'society.relationships', 'world.time']);
  if (!dispatched.ok) return { ok: false, candidates, ...dispatched };
  return { ok: true, candidates, events: dispatched.events };
}

/** Evaluasi konflik satu karakter lalu buat lewat INTERNAL_CONFLICT_CREATED bila baru. */
export function applyInternalConflictEvaluation(manager, characterId, options = {}) {
  const fn = 'applyInternalConflictEvaluation';
  assertManager(manager, fn);
  const { state } = psychologyView(manager, ['psychology.motivation', 'psychology.conflict']);
  const evaluation = evaluateInternalConflicts(characterId, state, options);
  if (!evaluation.conflict || evaluation.alreadyExists) {
    return { ok: true, created: false, evaluation, events: [] };
  }
  const dispatched = dispatchPsychologyEvents(manager, [{
    type: 'INTERNAL_CONFLICT_CREATED',
    targetIds: [characterId],
    description: 'Konflik internal ' + characterId + ' terdeteksi (tension ' + evaluation.conflict.tensionMilli + ')',
    payload: { conflict: evaluation.conflict, pairs: evaluation.pairs },
    apply: applyInternalConflictCreatedToDraft,
  }], ['psychology.motivation', 'psychology.conflict']);
  if (!dispatched.ok) return { ok: false, created: false, evaluation, ...dispatched };
  return { ok: true, created: true, evaluation, events: dispatched.events };
}

/**
 * Ubah status motivasi secara eksplisit (satisfied|suppressed|active).
 * 'expired' hanya lewat expireMotivations pada tick expiry-nya.
 */
export function updateMotivationStatus(manager, motivationId, statusAfter) {
  const fn = 'updateMotivationStatus';
  assertManager(manager, fn);
  if (!isNonEmptyString(motivationId)) throw new TypeError(fn + ': motivationId wajib string tidak kosong');
  if (!['satisfied', 'suppressed', 'active'].includes(statusAfter)) {
    throw new RangeError(fn + ': statusAfter harus satisfied|suppressed|active (expired lewat expireMotivations)');
  }
  const { state } = psychologyView(manager, ['psychology.motivation', 'world.time']);
  const existing = (state.motivations ?? []).find(m => m && m.id === motivationId);
  if (!existing) throw codedError('MOTIVATION_NOT_FOUND', 'motivasi tidak ditemukan: ' + motivationId);
  if (existing.status === 'expired') {
    throw codedError('MOTIVATION_INVALID', 'motivasi expired bersifat terminal: ' + motivationId);
  }
  if (existing.status === statusAfter) {
    return { ok: true, changed: false, motivation: canonicalClone(existing), events: [] };
  }
  const after = {
    ...canonicalClone(existing), status: statusAfter, updatedTick: state.currentTime.tick,
  };
  const dispatched = dispatchPsychologyEvents(manager, [{
    type: 'MOTIVATION_UPDATED',
    targetIds: [existing.characterId],
    description: 'Status motivasi ' + motivationId + ' → ' + statusAfter,
    payload: { motivation: after, reason: 'explicit-status' },
    apply: applyMotivationUpdatedToDraft,
  }], ['psychology.motivation', 'world.time']);
  if (!dispatched.ok) return { ok: false, changed: false, ...dispatched };
  return { ok: true, changed: true, motivation: after, events: dispatched.events };
}

/**
 * Kedaluwarsakan seluruh motivasi aktif yang expiresTick <= tick kini
 * (MOTIVATION_EXPIRED per motivasi), lalu resolusikan konflik aktif
 * yang memuat motivasi kedaluwarsa (resolutionId 'expired:<id>').
 */
export function expireMotivations(manager) {
  const fn = 'expireMotivations';
  assertManager(manager, fn);
  const { state } = psychologyView(manager, ['psychology.motivation', 'psychology.conflict', 'world.time']);
  const nowTick = state.currentTime.tick;
  const expiring = (state.motivations ?? [])
    .filter(m => m && m.status === 'active' && m.expiresTick !== null && m.expiresTick <= nowTick)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  if (expiring.length === 0) return { ok: true, expiredIds: [], resolvedConflictIds: [], events: [] };
  const expiredIds = expiring.map(m => m.id);
  const steps = expiring.map(m => ({
    type: 'MOTIVATION_EXPIRED',
    targetIds: [m.characterId],
    description: 'Motivasi ' + m.id + ' kedaluwarsa pada tick ' + m.expiresTick,
    payload: { motivation: { ...canonicalClone(m), status: 'expired', updatedTick: nowTick } },
    apply: draft => {
      const payload = { motivation: { ...canonicalClone(m), status: 'expired', updatedTick: nowTick } };
      applyMotivationUpdatedToDraft(draft, payload);
    },
  }));
  const dispatched = dispatchPsychologyEvents(manager, steps, ['psychology.motivation', 'world.time']);
  if (!dispatched.ok) return { ok: false, expiredIds, resolvedConflictIds: [], ...dispatched };
  const { state: afterState } = psychologyView(manager, ['psychology.conflict', 'world.time']);
  const affected = (afterState.internalConflicts ?? [])
    .filter(c => c && c.status === 'active' && c.motiveIds.some(id => expiredIds.includes(id)))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const resolveSteps = affected.map(c => ({
    type: 'INTERNAL_CONFLICT_RESOLVED',
    targetIds: [c.characterId],
    description: 'Konflik ' + c.id + ' ter-resolve oleh expiry motivasi',
    payload: {
      conflictId: c.id, characterId: c.characterId,
      resolutionId: 'expired:' + expiredIds.find(id => c.motiveIds.includes(id)),
      resolvedTick: nowTick,
    },
    apply: applyInternalConflictResolvedToDraft,
  }));
  const resolved = dispatchPsychologyEvents(manager, resolveSteps, ['psychology.conflict', 'world.time']);
  if (!resolved.ok) return { ok: false, expiredIds, resolvedConflictIds: [], events: dispatched.events, ...resolved };
  return {
    ok: true, expiredIds,
    resolvedConflictIds: affected.map(c => c.id),
    events: [...dispatched.events, ...resolved.events],
  };
}

/** Resolusi konflik eksplisit (keputusan/action result dari pemilik domain lain). */
export function resolveInternalConflict(manager, conflictId, resolutionId) {
  const fn = 'resolveInternalConflict';
  assertManager(manager, fn);
  if (!isNonEmptyString(conflictId)) throw new TypeError(fn + ': conflictId wajib string tidak kosong');
  if (!isNonEmptyString(resolutionId)) throw new TypeError(fn + ': resolutionId wajib string tidak kosong');
  const { state } = psychologyView(manager, ['psychology.conflict', 'world.time']);
  const conflict = (state.internalConflicts ?? []).find(c => c && c.id === conflictId);
  if (!conflict) throw codedError('CONFLICT_NOT_FOUND', 'konflik tidak ditemukan: ' + conflictId);
  if (conflict.status !== 'active') {
    throw codedError('CONFLICT_INVALID', 'konflik tidak berstatus active: ' + conflictId);
  }
  const dispatched = dispatchPsychologyEvents(manager, [{
    type: 'INTERNAL_CONFLICT_RESOLVED',
    targetIds: [conflict.characterId],
    description: 'Konflik ' + conflictId + ' ter-resolve: ' + resolutionId,
    payload: {
      conflictId, characterId: conflict.characterId,
      resolutionId, resolvedTick: state.currentTime.tick,
    },
    apply: applyInternalConflictResolvedToDraft,
  }], ['psychology.conflict', 'world.time']);
  if (!dispatched.ok) return { ok: false, ...dispatched };
  return { ok: true, events: dispatched.events };
}

export { resolveMotivationRules, resolveConflictPolicy };
