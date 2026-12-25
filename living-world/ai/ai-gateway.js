// AI Gateway (Blueprint v1.4 §89.2, batch B11): provider AI
// opsional & non-authoritative. Request/response tervalidasi
// skema tertutup (tanpa field secret — API key tidak punya tempat
// di WorldState/snapshot/log); contextHash wajib segar; output
// intent-candidate wajib action terdaftar & target dikenal.
// Timeout/malformed/provider-error/cancelled → fallback
// deterministik (template bila disediakan, else no-op) yang
// TERCATAT sebagai record — provider call TIDAK pernah direplay:
// replay hanya menerapkan AI_RESPONSE_RECORDED/AI_PROPOSAL_RECORDED
// yang payload-nya proposal tervalidasi. Gateway tidak
// mengeksekusi perintah domain; pemanggil menjalankan proposal
// lewat pipeline validator yang sama (Player/NPC).
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const AI_REQUEST_FIELDS = Object.freeze([
  'requestId', 'providerId', 'modelId', 'promptVersion', 'contextHash',
  'allowedOutputSchema', 'timeoutMs', 'cancellationToken',
]);
export const AI_OUTPUT_KINDS = Object.freeze([
  'dialogue', 'summary', 'intent-candidate', 'structured-explanation',
]);
export const AI_OUTPUT_FIELDS = Object.freeze(['kind', 'text', 'intentCandidate']);
export const INTENT_CANDIDATE_FIELDS = Object.freeze(['intentType', 'targetRef', 'parameters']);
export const AI_RESPONSE_RECORD_FIELDS = Object.freeze([
  'requestId', 'providerId', 'modelId', 'promptVersion', 'contextHash',
  'status', 'reasonCode', 'outputHash', 'outputKind', 'proposal',
  'fallback', 'recordedTick',
]);
export const AI_RESPONSE_STATUSES = Object.freeze([
  'accepted', 'timeout', 'malformed', 'provider-error', 'cancelled', 'invalid',
]);
export const AI_FALLBACKS = Object.freeze(['none', 'template', 'no-op']);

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
// Koreksi Tahap G: precondition dibaca lewat SystemReadView ai-engine.
function aiView(manager, domains = ['ai.records', 'character.identity', 'world.locations', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'ai-engine');
  const state = { currentTime: { tick: 0 } };
  if (domains.includes('ai.records')) state.aiResponseRecords = view.read('ai.records');
  if (domains.includes('character.identity')) state.characters = view.read('character.identity');
  if (domains.includes('world.locations')) state.locations = view.read('world.locations');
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

/** hashContext: hash deterministik konteks read-model untuk freshness check. */
export function hashContext(value) {
  return 'ctx_' + hashString53(stableStringify(value ?? null));
}
/** hashAIOutput: hash output tersanitasi (kind+text+proposal) — teks penuh tak disimpan di state. */
export function hashAIOutput(output) {
  return 'out_' + hashString53(stableStringify({
    kind: output?.kind ?? null,
    text: output?.text ?? null,
    intentCandidate: output?.intentCandidate ?? null,
  }));
}

export function validateAIRequest(request, path = 'aiRequest') {
  const errors = [];
  if (!isPlainObject(request)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: request === null ? 'null' : typeof request }] };
  }
  checkClosed(errors, request, AI_REQUEST_FIELDS, path);
  for (const field of ['requestId', 'providerId', 'modelId', 'promptVersion', 'contextHash']) {
    if (!isNonEmptyString(request[field])) err(errors, path + '.' + field, 'string tidak kosong', request[field]);
  }
  if (!isPlainObject(request.allowedOutputSchema)
    || !AI_OUTPUT_KINDS.includes(request.allowedOutputSchema.kind)) {
    err(errors, path + '.allowedOutputSchema.kind', AI_OUTPUT_KINDS.join('|'), request.allowedOutputSchema?.kind);
  }
  if (!Number.isSafeInteger(request.timeoutMs) || request.timeoutMs < 1) {
    err(errors, path + '.timeoutMs', 'integer >= 1', request.timeoutMs);
  }
  if (request.cancellationToken !== null && !isNonEmptyString(request.cancellationToken)) {
    err(errors, path + '.cancellationToken', 'string tidak kosong | null', request.cancellationToken);
  }
  return { valid: errors.length === 0, errors };
}

export function validateIntentCandidate(proposal, path = 'intentCandidate') {
  const errors = [];
  if (!isPlainObject(proposal)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: proposal === null ? 'null' : typeof proposal }] };
  }
  checkClosed(errors, proposal, INTENT_CANDIDATE_FIELDS, path);
  if (!isNonEmptyString(proposal.intentType)) err(errors, path + '.intentType', 'string tidak kosong', proposal.intentType);
  if (proposal.targetRef !== null && !isNonEmptyString(proposal.targetRef)) {
    err(errors, path + '.targetRef', 'string tidak kosong | null', proposal.targetRef);
  }
  if (!isPlainObject(proposal.parameters)) err(errors, path + '.parameters', 'plain object', typeof proposal.parameters);
  return { valid: errors.length === 0, errors };
}

export function validateAIOutput(output, path = 'aiOutput') {
  const errors = [];
  if (!isPlainObject(output)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: output === null ? 'null' : typeof output }] };
  }
  checkClosed(errors, output, AI_OUTPUT_FIELDS, path);
  if (!AI_OUTPUT_KINDS.includes(output.kind)) err(errors, path + '.kind', AI_OUTPUT_KINDS.join('|'), output.kind);
  if (output.text !== null && typeof output.text !== 'string') {
    err(errors, path + '.text', 'string | null', typeof output.text);
  }
  if (output.kind === 'intent-candidate') {
    const check = validateIntentCandidate(output.intentCandidate, path + '.intentCandidate');
    for (const e of check.errors) errors.push(e);
  } else if (output.intentCandidate !== null) {
    err(errors, path + '.intentCandidate', 'null kecuali kind intent-candidate', output.intentCandidate);
  }
  return { valid: errors.length === 0, errors };
}

export function validateAIResponseRecord(record, path = 'aiResponseRecord') {
  const errors = [];
  if (!isPlainObject(record)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: record === null ? 'null' : typeof record }] };
  }
  checkClosed(errors, record, AI_RESPONSE_RECORD_FIELDS, path);
  for (const field of ['requestId', 'providerId', 'modelId', 'promptVersion', 'contextHash']) {
    if (!isNonEmptyString(record[field])) err(errors, path + '.' + field, 'string tidak kosong', record[field]);
  }
  if (!AI_RESPONSE_STATUSES.includes(record.status)) {
    err(errors, path + '.status', AI_RESPONSE_STATUSES.join('|'), record.status);
  }
  if (record.reasonCode !== null && !isNonEmptyString(record.reasonCode)) {
    err(errors, path + '.reasonCode', 'string tidak kosong | null', record.reasonCode);
  }
  if (record.outputHash !== null && !isNonEmptyString(record.outputHash)) {
    err(errors, path + '.outputHash', 'string tidak kosong | null', record.outputHash);
  }
  if (record.outputKind !== null && !AI_OUTPUT_KINDS.includes(record.outputKind)) {
    err(errors, path + '.outputKind', AI_OUTPUT_KINDS.join('|') + ' | null', record.outputKind);
  }
  if (!AI_FALLBACKS.includes(record.fallback)) err(errors, path + '.fallback', AI_FALLBACKS.join('|'), record.fallback);
  if (record.proposal !== null) {
    const check = validateIntentCandidate(record.proposal, path + '.proposal');
    for (const e of check.errors) errors.push(e);
  }
  if (!Number.isSafeInteger(record.recordedTick) || record.recordedTick < 0) {
    err(errors, path + '.recordedTick', 'integer >= 0', record.recordedTick);
  }
  return { valid: errors.length === 0, errors };
}

/** createAIRequest: factory tervalidasi skema tertutup (field secret apa pun ditolak). */
export function createAIRequest(input) {
  if (!isPlainObject(input)) throw new TypeError('createAIRequest: input wajib objek');
  const request = {
    requestId: input.requestId, providerId: input.providerId, modelId: input.modelId,
    promptVersion: input.promptVersion, contextHash: input.contextHash,
    allowedOutputSchema: input.allowedOutputSchema, timeoutMs: input.timeoutMs,
    cancellationToken: input.cancellationToken ?? null,
  };
  // Pertahankan deteksi field asing pada input pemanggil.
  const check = validateAIRequest(request);
  const foreign = Object.keys(input).filter(k => !AI_REQUEST_FIELDS.includes(k));
  if (foreign.length > 0) {
    throw codedError('AI_REQUEST_INVALID', 'field asing pada request: ' + foreign.join(', '));
  }
  if (!check.valid) throw codedError('AI_REQUEST_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  return canonicalClone(request);
}

export function findAIResponseRecord(state, requestId) {
  return (Array.isArray(state.aiResponseRecords) ? state.aiResponseRecords : [])
    .find(r => r && r.requestId === requestId) ?? null;
}
export function getAIProposals(state) {
  return canonicalClone((Array.isArray(state.aiResponseRecords) ? state.aiResponseRecords : [])
    .filter(r => r && r.proposal !== null));
}

export function applyAIResponseRecordToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.record)) {
    throw codedError('AI_INVALID', 'payload wajib {record}');
  }
  const check = validateAIResponseRecord(payload.record);
  if (!check.valid) throw codedError('AI_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.aiResponseRecords)) draft.aiResponseRecords = [];
  const index = draft.aiResponseRecords.findIndex(r => r && r.requestId === payload.record.requestId);
  if (index >= 0) draft.aiResponseRecords[index] = canonicalClone(payload.record);
  else draft.aiResponseRecords.push(canonicalClone(payload.record));
  return canonicalClone(payload.record);
}
export function aiResponseRecordedReducer(draft, event) { applyAIResponseRecordToDraft(draft, event.payload); }
export function aiProposalRecordedReducer(draft, event) { applyAIResponseRecordToDraft(draft, event.payload); }

function dispatchRecord(manager, record, description, revision) {
  return dispatchSystemCommand(manager, {
    systemId: 'ai-engine', reads: ['ai.records', 'world.time'], expectedRevision: revision,
    event: {
      type: 'AI_RESPONSE_RECORDED', targetIds: [], causeType: 'SYSTEM',
      payload: { record },
      effects: [{ system: 'ai-gateway', description }],
    },
    mutator: draft => { applyAIResponseRecordToDraft(draft, { record }); },
  });
}
function dispatchProposal(manager, record, revision) {
  return dispatchSystemCommand(manager, {
    systemId: 'ai-engine', reads: ['ai.records', 'world.time'], expectedRevision: revision,
    event: {
      type: 'AI_PROPOSAL_RECORDED', targetIds: [], causeType: 'SYSTEM',
      payload: { record },
      effects: [{ system: 'ai-gateway', description: 'Proposal AI tervalidasi untuk ' + record.requestId }],
    },
    mutator: draft => { applyAIResponseRecordToDraft(draft, { record }); },
  });
}

function fallbackFor(options, allowedKind) {
  if (isNonEmptyString(options.fallbackText)) {
    return {
      fallback: 'template',
      outputKind: allowedKind,
      outputHash: hashAIOutput({ kind: allowedKind, text: options.fallbackText, intentCandidate: null }),
    };
  }
  return { fallback: 'no-op', outputKind: null, outputHash: null };
}

function knownTarget(state, targetRef) {
  if (targetRef === null) return true;
  const characters = Array.isArray(state.characters) ? state.characters : [];
  if (characters.some(c => c && c.identity && c.identity.id === targetRef)) return true;
  const locations = Array.isArray(state.locations) ? state.locations : [];
  return locations.some(l => l && l.id === targetRef);
}

/**
 * requestAIResponse(manager, requestInput, options) — async, di luar
 * transaksi domain. options {provider(fn async), currentContextHash?,
 * allowedActionIds?, isCancelled?(token), fallbackText?}. Hasil apa
 * pun (termasuk kegagalan provider) dicatat sebagai record
 * deterministik; tidak ada secret/taks penuh yang disimpan.
 */
export async function requestAIResponse(manager, requestInput, options = {}) {
  const fn = 'requestAIResponse';
  assertManager(manager, fn);
  const request = createAIRequest(requestInput);
  const { state } = aiView(manager);
  const prior = findAIResponseRecord(state, request.requestId);
  if (prior) {
    return { ok: prior.status === 'accepted', duplicate: true, status: prior.status, record: canonicalClone(prior), events: [] };
  }
  const recordedTick = state.currentTime.tick;
  const allowedKind = request.allowedOutputSchema.kind;
  const finish = async (status, reasonCode, output, proposal) => {
    let outputHash = null;
    let outputKind = null;
    let fallback = 'none';
    if (status === 'accepted' && output) {
      outputHash = hashAIOutput(output);
      outputKind = output.kind;
    } else {
      const fb = fallbackFor(options, allowedKind);
      fallback = fb.fallback;
      outputHash = fb.outputHash;
      outputKind = fb.outputKind;
    }
    const record = {
      requestId: request.requestId, providerId: request.providerId,
      modelId: request.modelId, promptVersion: request.promptVersion,
      contextHash: request.contextHash, status, reasonCode,
      outputHash, outputKind, proposal, fallback, recordedTick,
    };
    const events = [];
    const { revision } = aiView(manager, ['ai.records', 'world.time']);
    const recorded = dispatchRecord(manager, record,
      'Respons AI ' + request.requestId + ': ' + status + (reasonCode ? ' (' + reasonCode + ')' : ''), revision);
    if (!recorded.ok) return { ok: false, reason: 'DISPATCH_FAILED', result: recorded, events };
    events.push(recorded.event);
    if (status === 'accepted' && proposal !== null) {
      const fresh = aiView(manager, ['ai.records', 'world.time']);
      const proposed = dispatchProposal(manager, record, fresh.revision);
      if (!proposed.ok) return { ok: false, reason: 'DISPATCH_FAILED', result: proposed, events };
      events.push(proposed.event);
    }
    return { ok: status === 'accepted', status, reasonCode, record, events };
  };

  if (options.currentContextHash !== undefined && options.currentContextHash !== request.contextHash) {
    return finish('invalid', 'STALE_CONTEXT', null, null);
  }
  if (request.cancellationToken !== null
    && typeof options.isCancelled === 'function'
    && options.isCancelled(request.cancellationToken) === true) {
    return finish('cancelled', 'CANCELLED', null, null);
  }
  if (typeof options.provider !== 'function') {
    throw new TypeError(fn + ': options.provider wajib fungsi async (request) => output');
  }
  let output;
  try {
    let timer = null;
    const timeoutPromise = new Promise(resolve => {
      timer = setTimeout(() => resolve('__timeout__'), request.timeoutMs);
    });
    const providerPromise = Promise.resolve().then(() => options.provider(canonicalClone(request)));
    providerPromise.catch(() => {});
    const winner = await Promise.race([providerPromise, timeoutPromise]);
    if (timer !== null) clearTimeout(timer);
    if (winner === '__timeout__') {
      return finish('timeout', 'TIMEOUT', null, null);
    }
    output = winner;
  } catch (providerError) {
    return finish('provider-error', 'PROVIDER_ERROR', null, null);
  }
  const check = validateAIOutput(output);
  if (!check.valid) {
    return finish('malformed', 'MALFORMED_OUTPUT', null, null);
  }
  if (output.kind !== allowedKind) {
    return finish('invalid', 'SCHEMA_MISMATCH', null, null);
  }
  let proposal = null;
  if (output.kind === 'intent-candidate') {
    proposal = canonicalClone(output.intentCandidate);
    const allowedActions = Array.isArray(options.allowedActionIds) ? options.allowedActionIds : [];
    if (!allowedActions.includes(proposal.intentType)) {
      return finish('invalid', 'INVALID_ACTION', null, null);
    }
    if (!knownTarget(aiView(manager, ['character.identity', 'world.locations']).state, proposal.targetRef)) {
      return finish('invalid', 'INVALID_TARGET', null, null);
    }
  }
  return finish('accepted', null, canonicalClone(output), proposal);
}
