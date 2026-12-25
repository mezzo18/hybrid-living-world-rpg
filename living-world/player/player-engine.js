// Player Engine (Blueprint v1.4 §89.1, batch B11): PlayerIntent
// tervalidasi masuk pipeline perintah yang SAMA dengan NPC —
// tanpa direct state writes. issuedAtTick diambil dari read
// model dunia (current tick), bukan timestamp perangkat; inputSeq
// strictly increasing per player; intentId duplikat mengembalikan
// hasil sebelumnya; stale menghasilkan PLAYER_INTENT_STALE.
// Setiap submission (kecuali duplikat) tercatat deterministik
// sebagai PLAYER_INTENT_RECORDED/REJECTED agar replay persis.
// Pause/resume adalah session command (effect ditandai, bukan
// mutasi domain); sleep menjalankan advanceMinutes lewat jalur
// resmi WorldManager; move-to/interact mensyaratkan executor
// pemanggil (Action System) — engine tidak mengarang aksi.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { acceptQuest, abandonQuest } from '../quest/public-api.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const PLAYER_INTENT_FIELDS = Object.freeze([
  'intentId', 'playerId', 'inputSeq', 'issuedAtTick', 'intentType',
  'targetRef', 'parameters', 'clientContextVersion',
]);
export const PLAYER_INTENT_TYPES = Object.freeze([
  'move-to', 'interact', 'inspect', 'accept-quest', 'cancel-quest',
  'pause', 'resume', 'sleep',
]);
export const PLAYER_INTENT_RECORD_FIELDS = Object.freeze([
  'intentId', 'playerId', 'inputSeq', 'issuedAtTick', 'intentType',
  'status', 'reasonCode', 'tick',
]);
export const PLAYER_INTENT_RECORD_STATUSES = Object.freeze(['accepted', 'rejected']);
export const PLAYER_INTENT_REJECTION_REASONS = Object.freeze([
  'PLAYER_INTENT_STALE', 'PLAYER_INTENT_OUT_OF_ORDER', 'PLAYER_INTENT_FROM_FUTURE',
  'UNKNOWN_INTENT_TYPE', 'EXECUTOR_MISSING', 'PRECONDITION_FAILED',
]);
export const PLAYER_DEFAULT_MAX_LAG_TICKS = 600;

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
// Koreksi Tahap G: precondition dibaca lewat SystemReadView player-engine.
function playerView(manager, domains = ['player.inputState', 'character.identity', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'player-engine');
  const state = { currentTime: { tick: 0 } };
  if (domains.includes('player.inputState')) state.playerIntentRecords = view.read('player.inputState');
  if (domains.includes('character.identity')) state.characters = view.read('character.identity');
  if (domains.includes('spatial.maps')) state.maps = view.read('spatial.maps');
  if (domains.includes('spatial.occupancy')) state.occupancies = view.read('spatial.occupancy');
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

export function validatePlayerIntent(intent, path = 'playerIntent') {
  const errors = [];
  if (!isPlainObject(intent)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: intent === null ? 'null' : typeof intent }] };
  }
  checkClosed(errors, intent, PLAYER_INTENT_FIELDS, path);
  for (const field of ['intentId', 'playerId', 'intentType', 'clientContextVersion']) {
    if (!isNonEmptyString(intent[field])) err(errors, path + '.' + field, 'string tidak kosong', intent[field]);
  }
  if (!Number.isSafeInteger(intent.inputSeq) || intent.inputSeq < 1) {
    err(errors, path + '.inputSeq', 'integer >= 1', intent.inputSeq);
  }
  if (!Number.isSafeInteger(intent.issuedAtTick) || intent.issuedAtTick < 0) {
    err(errors, path + '.issuedAtTick', 'integer >= 0 (tick dunia dari read model)', intent.issuedAtTick);
  }
  if (intent.targetRef !== null && !isNonEmptyString(intent.targetRef)) {
    err(errors, path + '.targetRef', 'string tidak kosong | null', intent.targetRef);
  }
  if (!isPlainObject(intent.parameters)) err(errors, path + '.parameters', 'plain object', typeof intent.parameters);
  return { valid: errors.length === 0, errors };
}

export function validatePlayerIntentRecord(record, path = 'playerIntentRecord') {
  const errors = [];
  if (!isPlainObject(record)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: record === null ? 'null' : typeof record }] };
  }
  checkClosed(errors, record, PLAYER_INTENT_RECORD_FIELDS, path);
  for (const field of ['intentId', 'playerId', 'intentType']) {
    if (!isNonEmptyString(record[field])) err(errors, path + '.' + field, 'string tidak kosong', record[field]);
  }
  if (!PLAYER_INTENT_RECORD_STATUSES.includes(record.status)) {
    err(errors, path + '.status', PLAYER_INTENT_RECORD_STATUSES.join('|'), record.status);
  }
  if (record.status === 'accepted' && record.reasonCode !== null) {
    err(errors, path + '.reasonCode', 'null bila accepted', record.reasonCode);
  }
  if (record.status === 'rejected' && !PLAYER_INTENT_REJECTION_REASONS.includes(record.reasonCode)) {
    err(errors, path + '.reasonCode', PLAYER_INTENT_REJECTION_REASONS.join('|'), record.reasonCode);
  }
  if (!Number.isSafeInteger(record.inputSeq) || record.inputSeq < 1) {
    err(errors, path + '.inputSeq', 'integer >= 1', record.inputSeq);
  }
  if (!Number.isSafeInteger(record.issuedAtTick) || record.issuedAtTick < 0) {
    err(errors, path + '.issuedAtTick', 'integer >= 0', record.issuedAtTick);
  }
  if (!Number.isSafeInteger(record.tick) || record.tick < 0) err(errors, path + '.tick', 'integer >= 0', record.tick);
  return { valid: errors.length === 0, errors };
}

/** createPlayerIntent: factory tervalidasi; issuedAtTick eksplisit dari read model pemanggil. */
export function createPlayerIntent(input) {
  if (!isPlainObject(input)) throw new TypeError('createPlayerIntent: input wajib objek');
  const intent = {
    intentId: input.intentId, playerId: input.playerId,
    inputSeq: input.inputSeq, issuedAtTick: input.issuedAtTick,
    intentType: input.intentType, targetRef: input.targetRef ?? null,
    parameters: input.parameters ?? {},
    clientContextVersion: input.clientContextVersion,
  };
  const check = validatePlayerIntent(intent);
  if (!check.valid) throw codedError('PLAYER_INTENT_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  return canonicalClone(intent);
}

export function findPlayerIntentRecord(state, intentId) {
  return (Array.isArray(state.playerIntentRecords) ? state.playerIntentRecords : [])
    .find(r => r && r.intentId === intentId) ?? null;
}
export function getPlayerIntentRecords(state, playerId) {
  return canonicalClone((Array.isArray(state.playerIntentRecords) ? state.playerIntentRecords : [])
    .filter(r => r && r.playerId === playerId)
    .sort((a, b) => a.inputSeq - b.inputSeq));
}
function lastInputSeq(state, playerId) {
  const records = Array.isArray(state.playerIntentRecords) ? state.playerIntentRecords : [];
  let last = 0;
  for (const record of records) {
    if (record && record.playerId === playerId && record.inputSeq > last) last = record.inputSeq;
  }
  return last;
}
function characterExists(state, characterId) {
  return (Array.isArray(state.characters) ? state.characters : [])
    .some(c => c && c.identity && c.identity.id === characterId);
}

export function applyPlayerIntentRecordToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.record)) {
    throw codedError('PLAYER_INTENT_INVALID', 'payload wajib {record}');
  }
  const check = validatePlayerIntentRecord(payload.record);
  if (!check.valid) throw codedError('PLAYER_INTENT_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.playerIntentRecords)) draft.playerIntentRecords = [];
  const index = draft.playerIntentRecords.findIndex(r => r && r.intentId === payload.record.intentId);
  if (index >= 0) draft.playerIntentRecords[index] = canonicalClone(payload.record);
  else draft.playerIntentRecords.push(canonicalClone(payload.record));
  return canonicalClone(payload.record);
}
export function playerIntentRecordedReducer(draft, event) { applyPlayerIntentRecordToDraft(draft, event.payload); }
export function playerIntentRejectedReducer(draft, event) { applyPlayerIntentRecordToDraft(draft, event.payload); }

function dispatchRecord(manager, accepted, record, intent, revision) {
  const type = accepted ? 'PLAYER_INTENT_RECORDED' : 'PLAYER_INTENT_REJECTED';
  return dispatchSystemCommand(manager, {
    systemId: 'player-engine', reads: ['player.inputState', 'character.identity', 'world.time'], expectedRevision: revision,
    event: {
      type, targetIds: [record.playerId], causeType: 'SYSTEM',
      payload: { record, intent },
      effects: [{
        system: 'player-engine',
        description: accepted
          ? 'Intent pemain ' + record.intentType + ' diterima'
          : 'Intent pemain ' + record.intentType + ' ditolak: ' + record.reasonCode,
      }],
    },
    mutator: draft => { applyPlayerIntentRecordToDraft(draft, { record }); },
  });
}

/**
 * submitPlayerIntent(manager, intentInput, options):
 * options {maxLagTicks?, executor?}. Urutan pemeriksaan:
 * duplikat intentId → inputSeq → issuedAt masa depan → stale →
 * intentType → executor/precondition. Semua hasil кроме duplikat
 * tercatat sebagai record deterministik.
 */
export function submitPlayerIntent(manager, intentInput, options = {}) {
  const fn = 'submitPlayerIntent';
  assertManager(manager, fn);
  const intent = createPlayerIntent(intentInput);
  const { state } = playerView(manager);
  const prior = findPlayerIntentRecord(state, intent.intentId);
  if (prior) {
    return {
      ok: prior.status === 'accepted', duplicate: true,
      reasonCode: prior.reasonCode, record: canonicalClone(prior), events: [],
    };
  }
  if (!characterExists(state, intent.playerId)) {
    throw codedError('PLAYER_NOT_FOUND', 'playerId tidak terdaftar sebagai karakter: ' + intent.playerId);
  }
  const tick = state.currentTime.tick;
  const maxLagTicks = options.maxLagTicks ?? PLAYER_DEFAULT_MAX_LAG_TICKS;
  let rejection = null;
  if (intent.inputSeq <= lastInputSeq(state, intent.playerId)) rejection = 'PLAYER_INTENT_OUT_OF_ORDER';
  else if (intent.issuedAtTick > tick) rejection = 'PLAYER_INTENT_FROM_FUTURE';
  else if (tick - intent.issuedAtTick > maxLagTicks) rejection = 'PLAYER_INTENT_STALE';
  else if (!PLAYER_INTENT_TYPES.includes(intent.intentType)) rejection = 'UNKNOWN_INTENT_TYPE';

  let executorResult = null;
  if (rejection === null) {
    executorResult = executeIntent(manager, intent, options);
    if (!executorResult.ok) rejection = executorResult.reasonCode ?? 'PRECONDITION_FAILED';
  }
  const record = {
    intentId: intent.intentId, playerId: intent.playerId,
    inputSeq: intent.inputSeq, issuedAtTick: intent.issuedAtTick,
    intentType: intent.intentType,
    status: rejection === null ? 'accepted' : 'rejected',
    reasonCode: rejection, tick,
  };
  // Revision segar: executor di atas dapat mengubah revision (quest/time).
  const { revision } = playerView(manager);
  const result = dispatchRecord(manager, rejection === null, record, intent, revision);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return {
    ok: rejection === null, duplicate: false, reasonCode: rejection,
    record, executorResult, events: [result.event],
  };
}

function executeIntent(manager, intent, options) {
  switch (intent.intentType) {
    case 'pause':
      return { ok: true, effect: 'pause-requested' };
    case 'resume':
      return { ok: true, effect: 'resume-requested' };
    case 'inspect':
      return { ok: true, effect: 'inspect', targetRef: intent.targetRef };
    case 'sleep': {
      const minutes = intent.parameters.minutes;
      if (!Number.isSafeInteger(minutes) || minutes < 1) {
        return { ok: false, reasonCode: 'PRECONDITION_FAILED' };
      }
      const advanced = manager.advanceMinutes(minutes);
      return advanced.ok
        ? { ok: true, effect: 'slept', minutes }
        : { ok: false, reasonCode: 'PRECONDITION_FAILED' };
    }
    case 'accept-quest': {
      const questInstanceId = intent.parameters.questInstanceId;
      if (!isNonEmptyString(questInstanceId)) return { ok: false, reasonCode: 'PRECONDITION_FAILED' };
      const accepted = acceptQuest(manager, questInstanceId, { actorId: intent.playerId }, {
        tick: options.tick,
      });
      return accepted.ok
        ? { ok: true, effect: 'quest-accepted', questInstanceId }
        : { ok: false, reasonCode: 'PRECONDITION_FAILED', detail: accepted.reason ?? null };
    }
    case 'cancel-quest': {
      const questInstanceId = intent.parameters.questInstanceId;
      if (!isNonEmptyString(questInstanceId)) return { ok: false, reasonCode: 'PRECONDITION_FAILED' };
      const abandoned = abandonQuest(manager, questInstanceId, { actorId: intent.playerId }, {
        tick: options.tick,
      });
      return abandoned.ok
        ? { ok: true, effect: 'quest-abandoned', questInstanceId }
        : { ok: false, reasonCode: 'PRECONDITION_FAILED', detail: abandoned.reason ?? null };
    }
    case 'move-to':
    case 'interact': {
      if (typeof options.executor !== 'function') {
        return { ok: false, reasonCode: 'EXECUTOR_MISSING' };
      }
      const executed = options.executor(manager, canonicalClone(intent));
      if (!isPlainObject(executed) || typeof executed.ok !== 'boolean') {
        return { ok: false, reasonCode: 'PRECONDITION_FAILED' };
      }
      return executed.ok
        ? { ok: true, effect: intent.intentType, detail: executed.detail ?? null }
        : { ok: false, reasonCode: 'PRECONDITION_FAILED', detail: executed.reason ?? null };
    }
    default:
      return { ok: false, reasonCode: 'UNKNOWN_INTENT_TYPE' };
  }
}
