// Conflict & Crime (Blueprint v1.4 §87, batch B11): coordinator
// state konflik deterministik non-letal. Engine TIDAK pernah
// menulis health karakter atau denda Economy secara langsung —
// resolusi hanya mencatat outcome record; perintah ke domain
// pemilik adalah tanggung jawab pemanggil yang membaca event.
// Crime record adalah klaim/bukti, bukan fakta: status awal
// selalu 'alleged'; validasi mensyaratkan hukum (norm Society)
// dan otoritas yang terdaftar. Event CRIME_VALIDATED/
// CRIME_DISMISSED ditambahkan karena §87.5 hanya mendaftar
// CRIME_RECORDED (audit).
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const CONFLICT_CASE_FIELDS = Object.freeze([
  'id', 'conflictType', 'participantIds', 'initiatorId', 'targetRef',
  'status', 'openedTick', 'updatedTick', 'rulesetId', 'policyVersion', 'resolutionId',
]);
export const CONFLICT_TYPES = Object.freeze(['dispute', 'crime', 'combat', 'war', 'political']);
export const CONFLICT_STATUSES = Object.freeze(['proposed', 'active', 'paused', 'resolved', 'aborted']);
export const CONFLICT_INTENTS = Object.freeze(['engage', 'defend', 'withdraw', 'surrender', 'negotiate']);
export const CONFLICT_INTENT_STATUSES = Object.freeze({
  engage: 'engaging', defend: 'defending', withdraw: 'withdrawing',
  surrender: 'surrendered', negotiate: 'negotiating',
});
export const CONFLICT_PARTICIPANT_FIELDS = Object.freeze([
  'conflictId', 'entityId', 'sideId', 'intent', 'status',
]);
export const CONFLICT_RESOLUTION_FIELDS = Object.freeze([
  'id', 'conflictId', 'outcomeCode', 'participantOutcomes', 'evidenceEventIds', 'tick',
]);
export const PARTICIPANT_OUTCOME_FIELDS = Object.freeze(['entityId', 'outcomeCode']);
export const CONFLICT_RESOLUTION_POLICIES = Object.freeze([
  'withdraw', 'surrender', 'negotiate', 'yield', 'reputation-sanction',
]);
export const CRIME_FIELDS = Object.freeze([
  'id', 'actorId', 'actType', 'victimRef', 'tick', 'evidenceIds', 'lawId', 'status',
]);
export const CRIME_STATUSES = Object.freeze(['alleged', 'validated', 'dismissed']);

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
// Koreksi Tahap G: precondition dibaca lewat SystemReadView conflict-engine.
function conflictView(manager, domains = ['conflict.cases', 'character.identity', 'society.norms', 'world.events', 'world.identity', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'conflict-engine');
  const state = { currentTime: { tick: 0 } };
  if (domains.includes('conflict.cases')) Object.assign(state, view.read('conflict.cases'));
  if (domains.includes('conflict.wars')) state.wars = view.read('conflict.wars');
  if (domains.includes('character.identity')) state.characters = view.read('character.identity');
  if (domains.includes('society.norms')) state.norms = view.read('society.norms');
  if (domains.includes('world.events')) state.eventLog = view.read('world.events');
  if (domains.includes('world.identity')) state.rulesetVersion = view.read('world.identity').rulesetVersion;
  if (domains.includes('world.time')) state.currentTime = view.read('world.time').currentTime;
  return { state, revision };
}
function characterExists(state, characterId) {
  return (Array.isArray(state.characters) ? state.characters : [])
    .some(c => c && c.identity && c.identity.id === characterId);
}
function sortedUniqueIds(values) {
  return [...new Set(values)].sort();
}
function eventExists(state, eventId) {
  return (Array.isArray(state.eventLog) ? state.eventLog : []).some(e => e && e.id === eventId);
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

export function validateConflictCase(conflictCase, path = 'conflictCase') {
  const errors = [];
  if (!isPlainObject(conflictCase)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: conflictCase === null ? 'null' : typeof conflictCase }] };
  }
  checkClosed(errors, conflictCase, CONFLICT_CASE_FIELDS, path);
  for (const field of ['id', 'initiatorId', 'rulesetId', 'policyVersion']) {
    if (!isNonEmptyString(conflictCase[field])) err(errors, path + '.' + field, 'string tidak kosong', conflictCase[field]);
  }
  if (!CONFLICT_TYPES.includes(conflictCase.conflictType)) {
    err(errors, path + '.conflictType', CONFLICT_TYPES.join('|'), conflictCase.conflictType);
  }
  if (!CONFLICT_STATUSES.includes(conflictCase.status)) {
    err(errors, path + '.status', CONFLICT_STATUSES.join('|'), conflictCase.status);
  }
  if (conflictCase.targetRef !== null && !isNonEmptyString(conflictCase.targetRef)) {
    err(errors, path + '.targetRef', 'string tidak kosong | null', conflictCase.targetRef);
  }
  if (conflictCase.resolutionId !== null && !isNonEmptyString(conflictCase.resolutionId)) {
    err(errors, path + '.resolutionId', 'string tidak kosong | null', conflictCase.resolutionId);
  }
  if (!stringArrayValid(conflictCase.participantIds) || conflictCase.participantIds.length === 0) {
    err(errors, path + '.participantIds', 'array string unik tidak kosong', conflictCase.participantIds);
  } else {
    const sorted = sortedUniqueIds(conflictCase.participantIds);
    if (sorted.some((id, i) => id !== conflictCase.participantIds[i])) {
      err(errors, path + '.participantIds', 'terurut naik menurut entityId', conflictCase.participantIds);
    }
    if (isNonEmptyString(conflictCase.initiatorId) && !conflictCase.participantIds.includes(conflictCase.initiatorId)) {
      err(errors, path + '.initiatorId', 'termasuk participantIds', conflictCase.initiatorId);
    }
  }
  for (const field of ['openedTick', 'updatedTick']) {
    if (!Number.isSafeInteger(conflictCase[field]) || conflictCase[field] < 0) {
      err(errors, path + '.' + field, 'integer >= 0', conflictCase[field]);
    }
  }
  if (Number.isSafeInteger(conflictCase.openedTick) && Number.isSafeInteger(conflictCase.updatedTick)
    && conflictCase.updatedTick < conflictCase.openedTick) {
    err(errors, path + '.updatedTick', '>= openedTick', conflictCase.updatedTick);
  }
  if (conflictCase.status === 'resolved' && (conflictCase.resolutionId === null || conflictCase.resolutionId === undefined)) {
    err(errors, path + '.resolutionId', 'wajib terisi bila resolved', conflictCase.resolutionId);
  }
  return { valid: errors.length === 0, errors };
}

export function validateConflictParticipant(participant, path = 'conflictParticipant') {
  const errors = [];
  if (!isPlainObject(participant)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: participant === null ? 'null' : typeof participant }] };
  }
  checkClosed(errors, participant, CONFLICT_PARTICIPANT_FIELDS, path);
  for (const field of ['conflictId', 'entityId', 'sideId']) {
    if (!isNonEmptyString(participant[field])) err(errors, path + '.' + field, 'string tidak kosong', participant[field]);
  }
  if (!CONFLICT_INTENTS.includes(participant.intent)) {
    err(errors, path + '.intent', CONFLICT_INTENTS.join('|'), participant.intent);
  }
  if (!isNonEmptyString(participant.status)) err(errors, path + '.status', 'string tidak kosong', participant.status);
  return { valid: errors.length === 0, errors };
}

export function validateConflictResolution(resolution, path = 'conflictResolution') {
  const errors = [];
  if (!isPlainObject(resolution)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: resolution === null ? 'null' : typeof resolution }] };
  }
  checkClosed(errors, resolution, CONFLICT_RESOLUTION_FIELDS, path);
  for (const field of ['id', 'conflictId', 'outcomeCode']) {
    if (!isNonEmptyString(resolution[field])) err(errors, path + '.' + field, 'string tidak kosong', resolution[field]);
  }
  if (!Number.isSafeInteger(resolution.tick) || resolution.tick < 0) {
    err(errors, path + '.tick', 'integer >= 0', resolution.tick);
  }
  if (!stringArrayValid(resolution.evidenceEventIds)) {
    err(errors, path + '.evidenceEventIds', 'array string unik (boleh kosong)', resolution.evidenceEventIds);
  }
  if (!Array.isArray(resolution.participantOutcomes)) {
    err(errors, path + '.participantOutcomes', 'array {entityId, outcomeCode}', resolution.participantOutcomes);
  } else {
    const seen = new Set();
    resolution.participantOutcomes.forEach((outcome, i) => {
      const p = path + '.participantOutcomes[' + i + ']';
      if (!isPlainObject(outcome)) { err(errors, p, 'plain object', typeof outcome); return; }
      checkClosed(errors, outcome, PARTICIPANT_OUTCOME_FIELDS, p);
      if (!isNonEmptyString(outcome.entityId)) err(errors, p + '.entityId', 'string tidak kosong', outcome.entityId);
      if (!isNonEmptyString(outcome.outcomeCode)) err(errors, p + '.outcomeCode', 'string tidak kosong', outcome.outcomeCode);
      if (seen.has(outcome.entityId)) err(errors, p + '.entityId', 'unik per resolusi', outcome.entityId);
      seen.add(outcome.entityId);
    });
  }
  return { valid: errors.length === 0, errors };
}

export function validateCrimeRecord(crime, path = 'crimeRecord') {
  const errors = [];
  if (!isPlainObject(crime)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: crime === null ? 'null' : typeof crime }] };
  }
  checkClosed(errors, crime, CRIME_FIELDS, path);
  for (const field of ['id', 'actorId', 'actType']) {
    if (!isNonEmptyString(crime[field])) err(errors, path + '.' + field, 'string tidak kosong', crime[field]);
  }
  if (crime.victimRef !== null && !isNonEmptyString(crime.victimRef)) {
    err(errors, path + '.victimRef', 'string tidak kosong | null', crime.victimRef);
  }
  if (crime.lawId !== null && !isNonEmptyString(crime.lawId)) {
    err(errors, path + '.lawId', 'string tidak kosong | null', crime.lawId);
  }
  if (!Number.isSafeInteger(crime.tick) || crime.tick < 0) err(errors, path + '.tick', 'integer >= 0', crime.tick);
  if (!stringArrayValid(crime.evidenceIds)) {
    err(errors, path + '.evidenceIds', 'array string unik (boleh kosong)', crime.evidenceIds);
  }
  if (!CRIME_STATUSES.includes(crime.status)) {
    err(errors, path + '.status', CRIME_STATUSES.join('|'), crime.status);
  }
  if (crime.status === 'validated' && !isNonEmptyString(crime.lawId)) {
    err(errors, path + '.lawId', 'wajib terisi bila validated', crime.lawId);
  }
  return { valid: errors.length === 0, errors };
}

export function createConflictId(initiatorId, participantIds, openedTick) {
  return 'conflict_' + hashString53(stableStringify(
    [initiatorId, sortedUniqueIds(participantIds), openedTick]));
}
export function createCrimeId(actorId, actType, tick) {
  return 'crime_' + hashString53(stableStringify([actorId, actType, tick]));
}

export function findConflictCase(state, conflictId) {
  return (Array.isArray(state.conflictCases) ? state.conflictCases : [])
    .find(c => c && c.id === conflictId) ?? null;
}
export function getConflictParticipants(state, conflictId) {
  return canonicalClone((Array.isArray(state.conflictParticipants) ? state.conflictParticipants : [])
    .filter(p => p && p.conflictId === conflictId)
    .sort((a, b) => (a.entityId < b.entityId ? -1 : 1)));
}
export function findConflictResolution(state, resolutionId) {
  return (Array.isArray(state.conflictResolutions) ? state.conflictResolutions : [])
    .find(r => r && r.id === resolutionId) ?? null;
}
export function findCrimeRecord(state, crimeId) {
  return (Array.isArray(state.crimeRecords) ? state.crimeRecords : [])
    .find(c => c && c.id === crimeId) ?? null;
}

export function applyConflictCaseToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.case)) {
    throw codedError('CONFLICT_INVALID', 'payload wajib {case} after-state penuh');
  }
  const check = validateConflictCase(payload.case);
  if (!check.valid) throw codedError('CONFLICT_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.conflictCases)) draft.conflictCases = [];
  const index = draft.conflictCases.findIndex(c => c && c.id === payload.case.id);
  if (index >= 0) draft.conflictCases[index] = canonicalClone(payload.case);
  else draft.conflictCases.push(canonicalClone(payload.case));
  if (payload.resolution !== undefined && payload.resolution !== null) {
    const resCheck = validateConflictResolution(payload.resolution);
    if (!resCheck.valid) throw codedError('CONFLICT_INVALID', resCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    if (!Array.isArray(draft.conflictResolutions)) draft.conflictResolutions = [];
    const resIndex = draft.conflictResolutions.findIndex(r => r && r.id === payload.resolution.id);
    if (resIndex >= 0) draft.conflictResolutions[resIndex] = canonicalClone(payload.resolution);
    else draft.conflictResolutions.push(canonicalClone(payload.resolution));
  }
  return canonicalClone(payload.case);
}
export function applyConflictParticipantToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.participant)) {
    throw codedError('CONFLICT_INVALID', 'payload wajib {participant}');
  }
  const check = validateConflictParticipant(payload.participant);
  if (!check.valid) throw codedError('CONFLICT_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.conflictParticipants)) draft.conflictParticipants = [];
  const index = draft.conflictParticipants.findIndex(
    p => p && p.conflictId === payload.participant.conflictId && p.entityId === payload.participant.entityId);
  if (index >= 0) draft.conflictParticipants[index] = canonicalClone(payload.participant);
  else draft.conflictParticipants.push(canonicalClone(payload.participant));
  return canonicalClone(payload.participant);
}
export function applyCrimeRecordToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.crime)) {
    throw codedError('CRIME_INVALID', 'payload wajib {crime}');
  }
  const check = validateCrimeRecord(payload.crime);
  if (!check.valid) throw codedError('CRIME_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.crimeRecords)) draft.crimeRecords = [];
  const index = draft.crimeRecords.findIndex(c => c && c.id === payload.crime.id);
  if (index >= 0) draft.crimeRecords[index] = canonicalClone(payload.crime);
  else draft.crimeRecords.push(canonicalClone(payload.crime));
  return canonicalClone(payload.crime);
}
export function conflictProposedReducer(draft, event) { applyConflictCaseToDraft(draft, event.payload); }
export function conflictOpenedReducer(draft, event) { applyConflictCaseToDraft(draft, event.payload); }
export function conflictPausedReducer(draft, event) { applyConflictCaseToDraft(draft, event.payload); }
export function conflictResolvedReducer(draft, event) { applyConflictCaseToDraft(draft, event.payload); }
export function conflictAbortedReducer(draft, event) { applyConflictCaseToDraft(draft, event.payload); }
export function conflictIntentRecordedReducer(draft, event) { applyConflictParticipantToDraft(draft, event.payload); }
export function crimeRecordedReducer(draft, event) { applyCrimeRecordToDraft(draft, event.payload); }
export function crimeValidatedReducer(draft, event) { applyCrimeRecordToDraft(draft, event.payload); }
export function crimeDismissedReducer(draft, event) { applyCrimeRecordToDraft(draft, event.payload); }

function dispatchConflict(manager, type, payload, description, revision, reads) {
  return dispatchSystemCommand(manager, {
    systemId: 'conflict-engine', reads, expectedRevision: revision,
    event: {
      type, targetIds: [], causeType: 'SYSTEM', payload,
      effects: [{ system: 'conflict-engine', description }],
    },
    mutator: draft => { applyConflictCaseToDraft(draft, payload); },
  });
}
function authorized(options, context) {
  if (typeof options.authorize !== 'function') return true;
  return options.authorize(canonicalClone(context)) === true;
}

/** proposeConflict: participant terdaftar & initiator peserta; otoritas via options.authorize. */
export function proposeConflict(manager, input, options = {}) {
  const fn = 'proposeConflict';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib objek');
  const { state, revision } = conflictView(manager, ['conflict.cases', 'character.identity', 'world.identity', 'world.time']);
  const tick = options.tick ?? state.currentTime.tick;
  const participantIds = sortedUniqueIds(Array.isArray(input.participantIds) ? input.participantIds : []);
  const conflictCase = {
    id: input.id ?? createConflictId(input.initiatorId, participantIds, tick),
    conflictType: input.conflictType,
    participantIds,
    initiatorId: input.initiatorId,
    targetRef: input.targetRef ?? null,
    status: 'proposed',
    openedTick: tick, updatedTick: tick,
    rulesetId: isNonEmptyString(input.rulesetId)
      ? input.rulesetId
      : (isNonEmptyString(state.rulesetVersion) ? state.rulesetVersion : 'default'),
    policyVersion: input.policyVersion ?? 'conflict-v1',
    resolutionId: null,
  };
  const check = validateConflictCase(conflictCase);
  if (!check.valid) throw codedError('CONFLICT_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  for (const participantId of participantIds) {
    if (!characterExists(state, participantId)) {
      throw codedError('CHARACTER_NOT_FOUND', 'peserta konflik tidak terdaftar: ' + participantId);
    }
  }
  if (findConflictCase(state, conflictCase.id)) {
    throw codedError('CONFLICT_DUPLICATE', 'konflik sudah ada: ' + conflictCase.id);
  }
  if (!authorized(options, { initiatorId: conflictCase.initiatorId, participantIds, conflictType: conflictCase.conflictType })) {
    return { ok: false, reason: 'UNAUTHORIZED', events: [] };
  }
  const result = dispatchConflict(manager, 'CONFLICT_PROPOSED', { case: conflictCase },
    'Konflik ' + conflictCase.conflictType + ' diusulkan oleh ' + conflictCase.initiatorId,
    revision, ['conflict.cases', 'character.identity', 'world.identity', 'world.time']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, case: conflictCase, events: [result.event] };
}

function transitionConflict(manager, conflictId, options, plan) {
  const { state, revision } = conflictView(manager, ['conflict.cases']);
  const current = findConflictCase(state, conflictId);
  if (!current) throw codedError('CONFLICT_NOT_FOUND', 'konflik tidak ditemukan: ' + conflictId);
  const planned = plan(canonicalClone(current), state);
  if (planned === null || typeof planned === 'string') {
    return { ok: false, reason: typeof planned === 'string' ? planned : 'TRANSITION_INVALID', case: current, events: [] };
  }
  const result = dispatchConflict(manager, planned.type, { case: planned.after, ...(planned.resolution ? { resolution: planned.resolution } : {}) },
    planned.description, revision, ['conflict.cases']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  const out = { ok: true, case: planned.after, events: [result.event] };
  if (planned.resolution) out.resolution = planned.resolution;
  return out;
}

/** activateConflict: proposed→active (atau paused→active) setelah validasi peserta & otoritas. */
export function activateConflict(manager, conflictId, options = {}) {
  const fn = 'activateConflict';
  assertManager(manager, fn);
  const { state } = conflictView(manager, ['conflict.cases', 'character.identity', 'world.time']);
  const current = findConflictCase(state, conflictId);
  if (!current) throw codedError('CONFLICT_NOT_FOUND', 'konflik tidak ditemukan: ' + conflictId);
  if (current.status !== 'proposed' && current.status !== 'paused') {
    return { ok: false, reason: 'CONFLICT_NOT_ACTIVATABLE', case: canonicalClone(current), events: [] };
  }
  for (const participantId of current.participantIds) {
    if (!characterExists(state, participantId)) {
      throw codedError('CHARACTER_NOT_FOUND', 'peserta konflik tidak terdaftar: ' + participantId);
    }
  }
  if (!authorized(options, { conflictId, initiatorId: current.initiatorId, actorId: options.actorId ?? current.initiatorId })) {
    return { ok: false, reason: 'UNAUTHORIZED', case: canonicalClone(current), events: [] };
  }
  const tick = options.tick ?? state.currentTime.tick;
  return transitionConflict(manager, conflictId, options, after => ({
    type: 'CONFLICT_OPENED',
    after: { ...after, status: 'active', updatedTick: tick },
    description: 'Konflik ' + conflictId + ' diaktifkan',
  }));
}

/** pauseConflict: active→paused hanya dengan interruptionId terdaftar dari pemanggil. */
export function pauseConflict(manager, conflictId, input = {}, options = {}) {
  const fn = 'pauseConflict';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !isNonEmptyString(input.interruptionId)) {
    throw codedError('INTERRUPTION_REQUIRED', fn + ': interruptionId wajib string tidak kosong');
  }
  const { state } = conflictView(manager, ['conflict.cases', 'world.time']);
  const current = findConflictCase(state, conflictId);
  if (!current) throw codedError('CONFLICT_NOT_FOUND', 'konflik tidak ditemukan: ' + conflictId);
  if (current.status !== 'active') {
    return { ok: false, reason: 'CONFLICT_NOT_ACTIVE', case: canonicalClone(current), events: [] };
  }
  const tick = options.tick ?? state.currentTime.tick;
  return transitionConflict(manager, conflictId, options, after => ({
    type: 'CONFLICT_PAUSED',
    after: { ...after, status: 'paused', updatedTick: tick },
    description: 'Konflik ' + conflictId + ' dijeda (' + input.interruptionId + ')',
  }));
}

/** abortConflict: proposed→aborted saja; resolved/aborted terminal tak dapat dibuka kembali. */
export function abortConflict(manager, conflictId, options = {}) {
  assertManager(manager, 'abortConflict');
  const { state } = conflictView(manager, ['conflict.cases', 'world.time']);
  const current = findConflictCase(state, conflictId);
  if (!current) throw codedError('CONFLICT_NOT_FOUND', 'konflik tidak ditemukan: ' + conflictId);
  if (current.status !== 'proposed') {
    return { ok: false, reason: 'CONFLICT_NOT_ABORTABLE', case: canonicalClone(current), events: [] };
  }
  const tick = options.tick ?? state.currentTime.tick;
  return transitionConflict(manager, conflictId, options, after => ({
    type: 'CONFLICT_ABORTED',
    after: { ...after, status: 'aborted', updatedTick: tick },
    description: 'Konflik ' + conflictId + ' dibatalkan',
  }));
}

/** submitConflictIntent: intent peserta pada kasus active/paused; upsert ConflictParticipant. */
export function submitConflictIntent(manager, conflictId, entityId, intent, options = {}) {
  const fn = 'submitConflictIntent';
  assertManager(manager, fn);
  if (!CONFLICT_INTENTS.includes(intent)) {
    throw codedError('CONFLICT_INVALID', fn + ': intent wajib salah satu ' + CONFLICT_INTENTS.join('|'));
  }
  const { state, revision } = conflictView(manager, ['conflict.cases']);
  const current = findConflictCase(state, conflictId);
  if (!current) throw codedError('CONFLICT_NOT_FOUND', 'konflik tidak ditemukan: ' + conflictId);
  if (current.status !== 'active' && current.status !== 'paused') {
    return { ok: false, reason: 'CONFLICT_NOT_OPEN', case: canonicalClone(current), events: [] };
  }
  if (!current.participantIds.includes(entityId)) {
    return { ok: false, reason: 'NOT_PARTICIPANT', case: canonicalClone(current), events: [] };
  }
  const existing = getConflictParticipants(state, conflictId).find(p => p.entityId === entityId) ?? null;
  const participant = {
    conflictId, entityId,
    sideId: options.sideId ?? existing?.sideId ?? entityId,
    intent, status: CONFLICT_INTENT_STATUSES[intent],
  };
  const result = dispatchSystemCommand(manager, {
    systemId: 'conflict-engine', reads: ['conflict.cases'], expectedRevision: revision,
    event: {
      type: 'CONFLICT_INTENT_RECORDED', targetIds: [entityId], causeType: 'SYSTEM',
      payload: { participant },
      effects: [{ system: 'conflict-engine', description: entityId + ' berniat ' + intent + ' dalam konflik ' + conflictId }],
    },
    mutator: draft => { applyConflictParticipantToDraft(draft, { participant }); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, participant, events: [result.event] };
}

const BUILT_IN_POLICIES = Object.freeze({
  withdraw(conflictCase, participants) {
    const byId = new Map(participants.map(p => [p.entityId, p.intent]));
    return conflictCase.participantIds.length > 0
      && conflictCase.participantIds.every(id => byId.get(id) === 'withdraw');
  },
  surrender(conflictCase, participants) {
    return participants.some(p => p.intent === 'surrender')
      && !participants.some(p => p.intent === 'engage');
  },
  negotiate(conflictCase, participants) {
    const byId = new Map(participants.map(p => [p.entityId, p.intent]));
    return conflictCase.participantIds.length > 0
      && conflictCase.participantIds.every(id => byId.get(id) === 'negotiate');
  },
  yield(conflictCase, participants) {
    const initiator = participants.find(p => p.entityId === conflictCase.initiatorId);
    return !!initiator && (initiator.intent === 'withdraw' || initiator.intent === 'surrender')
      && !participants.some(p => p.intent === 'engage');
  },
  'reputation-sanction'(conflictCase, participants, input) {
    return Array.isArray(input.evidenceEventIds) && input.evidenceEventIds.length > 0
      && !participants.some(p => p.intent === 'engage');
  },
});

/**
 * resolveConflict(manager, conflictId, input, options):
 * input {outcomeCode, policyId?, evidenceEventIds?, participantOutcomes?};
 * options {policies?} registry kebijakan kustom deterministik pemanggil
 * (fn(case, participants, input) -> boolean). Tanpa menulis domain lain.
 */
export function resolveConflict(manager, conflictId, input = {}, options = {}) {
  const fn = 'resolveConflict';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !isNonEmptyString(input.outcomeCode)) {
    throw new TypeError(fn + ': input.outcomeCode wajib string tidak kosong');
  }
  const { state } = conflictView(manager, ['conflict.cases', 'world.events', 'world.time']);
  const current = findConflictCase(state, conflictId);
  if (!current) throw codedError('CONFLICT_NOT_FOUND', 'konflik tidak ditemukan: ' + conflictId);
  if (current.status !== 'active' && current.status !== 'paused') {
    return { ok: false, reason: 'CONFLICT_NOT_RESOLVABLE', case: canonicalClone(current), events: [] };
  }
  const evidenceEventIds = input.evidenceEventIds ?? [];
  if (!stringArrayValid(evidenceEventIds)) {
    throw codedError('CONFLICT_INVALID', fn + ': evidenceEventIds wajib array string unik');
  }
  for (const evidenceId of evidenceEventIds) {
    if (!eventExists(state, evidenceId)) {
      throw codedError('EVIDENCE_NOT_FOUND', 'bukti tidak ada di eventLog: ' + evidenceId);
    }
  }
  const participants = getConflictParticipants(state, conflictId);
  const policyId = input.policyId ?? 'negotiate';
  const custom = isPlainObject(options.policies) ? options.policies[policyId] : undefined;
  let policyOk;
  if (typeof custom === 'function') {
    policyOk = custom(canonicalClone(current), canonicalClone(participants), canonicalClone(input)) === true;
  } else if (Object.prototype.hasOwnProperty.call(BUILT_IN_POLICIES, policyId)) {
    policyOk = BUILT_IN_POLICIES[policyId](canonicalClone(current), canonicalClone(participants), canonicalClone(input)) === true;
  } else {
    throw codedError('POLICY_NOT_FOUND', 'kebijakan resolusi tidak terdaftar: ' + String(policyId));
  }
  if (!policyOk) {
    return { ok: false, reason: 'POLICY_REJECTED', policyId, case: canonicalClone(current), events: [] };
  }
  let participantOutcomes;
  if (input.participantOutcomes !== undefined) {
    participantOutcomes = canonicalClone(input.participantOutcomes);
    const check = validateConflictResolution({
      id: conflictId + ':resolution', conflictId, outcomeCode: input.outcomeCode,
      participantOutcomes, evidenceEventIds, tick: 0,
    });
    if (!check.valid) throw codedError('CONFLICT_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    for (const outcome of participantOutcomes) {
      if (!current.participantIds.includes(outcome.entityId)) {
        throw codedError('CONFLICT_INVALID', 'participantOutcome bukan peserta: ' + outcome.entityId);
      }
    }
  } else {
    const intentByEntity = new Map(participants.map(p => [p.entityId, p.intent]));
    participantOutcomes = [...current.participantIds].sort().map(entityId => ({
      entityId,
      outcomeCode: intentByEntity.get(entityId) === 'surrender' ? 'surrendered' : input.outcomeCode,
    }));
  }
  const tick = options.tick ?? state.currentTime.tick;
  const resolution = {
    id: conflictId + ':resolution', conflictId, outcomeCode: input.outcomeCode,
    participantOutcomes, evidenceEventIds, tick,
  };
  return transitionConflict(manager, conflictId, options, after => ({
    type: 'CONFLICT_RESOLVED',
    after: { ...after, status: 'resolved', updatedTick: tick, resolutionId: resolution.id },
    resolution,
    description: 'Konflik ' + conflictId + ' selesai: ' + input.outcomeCode,
  }));
}

/** recordCrime: klaim dengan status alleged; evidenceIds harus ada di eventLog. */
export function recordCrime(manager, input, options = {}) {
  const fn = 'recordCrime';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib objek');
  const { state, revision } = conflictView(manager, ['conflict.cases', 'character.identity', 'world.events', 'world.time']);
  if (!characterExists(state, input.actorId)) {
    throw codedError('CHARACTER_NOT_FOUND', 'aktor kejahatan tidak terdaftar: ' + String(input.actorId));
  }
  const evidenceIds = input.evidenceIds ?? [];
  if (!stringArrayValid(evidenceIds)) {
    throw codedError('CRIME_INVALID', fn + ': evidenceIds wajib array string unik');
  }
  for (const evidenceId of evidenceIds) {
    if (!eventExists(state, evidenceId)) {
      throw codedError('EVIDENCE_NOT_FOUND', 'bukti tidak ada di eventLog: ' + evidenceId);
    }
  }
  const tick = options.tick ?? state.currentTime.tick;
  const crime = {
    id: input.id ?? createCrimeId(input.actorId, input.actType, tick),
    actorId: input.actorId, actType: input.actType,
    victimRef: input.victimRef ?? null, tick,
    evidenceIds: [...evidenceIds], lawId: null, status: 'alleged',
  };
  const check = validateCrimeRecord(crime);
  if (!check.valid) throw codedError('CRIME_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (findCrimeRecord(state, crime.id)) {
    throw codedError('CRIME_DUPLICATE', 'crime sudah ada: ' + crime.id);
  }
  const result = dispatchSystemCommand(manager, {
    systemId: 'conflict-engine', reads: ['conflict.cases', 'character.identity', 'world.events', 'world.time'], expectedRevision: revision,
    event: {
      type: 'CRIME_RECORDED', targetIds: [crime.actorId], causeType: 'SYSTEM',
      payload: { crime },
      effects: [{ system: 'conflict-engine', description: 'Klaim kejahatan ' + crime.actType + ' dicatat (alleged)' }],
    },
    mutator: draft => { applyCrimeRecordToDraft(draft, { crime }); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, crime, events: [result.event] };
}

/** validateCrime: alleged→validated; lawId wajib merujuk norm Society bila norms ada + otoritas. */
export function validateCrime(manager, crimeId, input = {}, options = {}) {
  const fn = 'validateCrime';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !isNonEmptyString(input.lawId)) {
    throw new TypeError(fn + ': input.lawId wajib string tidak kosong');
  }
  const { state, revision } = conflictView(manager, ['conflict.cases', 'society.norms']);
  const current = findCrimeRecord(state, crimeId);
  if (!current) throw codedError('CRIME_NOT_FOUND', 'crime tidak ditemukan: ' + crimeId);
  if (current.status !== 'alleged') {
    return { ok: false, reason: 'CRIME_NOT_ALLEGED', crime: canonicalClone(current), events: [] };
  }
  if (Array.isArray(state.norms) && state.norms.length > 0
    && !state.norms.some(n => n && n.id === input.lawId)) {
    throw codedError('NORM_NOT_FOUND', 'hukum tidak ditemukan di norms Society: ' + input.lawId);
  }
  if (!authorized(options, { crimeId, actorId: current.actorId, lawId: input.lawId })) {
    return { ok: false, reason: 'UNAUTHORIZED', crime: canonicalClone(current), events: [] };
  }
  const after = { ...canonicalClone(current), status: 'validated', lawId: input.lawId };
  const result = dispatchSystemCommand(manager, {
    systemId: 'conflict-engine', reads: ['conflict.cases', 'society.norms'], expectedRevision: revision,
    event: {
      type: 'CRIME_VALIDATED', targetIds: [after.actorId], causeType: 'SYSTEM',
      payload: { crime: after },
      effects: [{ system: 'conflict-engine', description: 'Klaim ' + crimeId + ' divalidasi menurut ' + input.lawId }],
    },
    mutator: draft => { applyCrimeRecordToDraft(draft, { crime: after }); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, crime: after, events: [result.event] };
}

/** dismissCrime: alleged/validated→dismissed dengan otoritas. */
export function dismissCrime(manager, crimeId, options = {}) {
  assertManager(manager, 'dismissCrime');
  const { state, revision } = conflictView(manager, ['conflict.cases']);
  const current = findCrimeRecord(state, crimeId);
  if (!current) throw codedError('CRIME_NOT_FOUND', 'crime tidak ditemukan: ' + crimeId);
  if (current.status === 'dismissed') {
    return { ok: true, changed: false, crime: canonicalClone(current), events: [] };
  }
  if (!authorized(options, { crimeId, actorId: current.actorId })) {
    return { ok: false, reason: 'UNAUTHORIZED', crime: canonicalClone(current), events: [] };
  }
  const after = { ...canonicalClone(current), status: 'dismissed' };
  const result = dispatchSystemCommand(manager, {
    systemId: 'conflict-engine', reads: ['conflict.cases'], expectedRevision: revision,
    event: {
      type: 'CRIME_DISMISSED', targetIds: [after.actorId], causeType: 'SYSTEM',
      payload: { crime: after },
      effects: [{ system: 'conflict-engine', description: 'Klaim ' + crimeId + ' ditolak' }],
    },
    mutator: draft => { applyCrimeRecordToDraft(draft, { crime: after }); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, changed: true, crime: after, events: [result.event] };
}
