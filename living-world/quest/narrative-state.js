// Narrative State (Blueprint v1.4 §88.3, batch B11): world flags
// typed yang HANYA merepresentasikan milestone naratif dari event
// ter-commit (sourceEventId wajib ada di eventLog) — flags tidak
// menduplikasi fakta otoritatif domain lain. Narrative log adalah
// proyeksi append-only murni dari eventLog (tanpa mutasi state).
// Teks AI dicatat sebagai konten presentasi tak-terpercaya
// (trust:'untrusted') dengan provenance; predicate quest tidak
// pernah membacanya (hanya eventLog domain).
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { stableStringify } from '../shared/utilities/stable-stringify.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const WORLD_FLAG_FIELDS = Object.freeze([
  'flagId', 'valueType', 'value', 'scope', 'updatedTick', 'sourceEventId',
]);
export const WORLD_FLAG_VALUE_TYPES = Object.freeze(['boolean', 'number', 'string']);
export const WORLD_FLAG_SCOPES = Object.freeze(['world', 'group', 'personal']);
export const NARRATIVE_TEXT_FIELDS = Object.freeze([
  'id', 'sourceEventId', 'promptVersion', 'contextHash', 'text', 'tick', 'trust',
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
// Koreksi Tahap G: precondition dibaca lewat SystemReadView quest-engine.
function narrativeView(manager, domains = ['narrative.worldFlags', 'narrative.texts', 'world.events', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'quest-engine');
  const state = { currentTime: { tick: 0 } };
  if (domains.includes('narrative.worldFlags')) state.worldFlags = view.read('narrative.worldFlags');
  if (domains.includes('narrative.texts')) state.narrativeTexts = view.read('narrative.texts');
  if (domains.includes('world.events')) state.eventLog = view.read('world.events');
  if (domains.includes('world.time')) state.currentTime = view.read('world.time').currentTime;
  return { state, revision };
}
function valueTypeOf(value) {
  if (typeof value === 'boolean') return 'boolean';
  if (typeof value === 'number' && Number.isFinite(value)) return 'number';
  if (typeof value === 'string') return 'string';
  return null;
}

export function validateWorldFlag(flag, path = 'worldFlag') {
  const errors = [];
  if (!isPlainObject(flag)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: flag === null ? 'null' : typeof flag }] };
  }
  for (const key of Object.keys(flag)) {
    if (!WORLD_FLAG_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of WORLD_FLAG_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(flag, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(flag.flagId)) err(errors, path + '.flagId', 'string tidak kosong', flag.flagId);
  if (!WORLD_FLAG_VALUE_TYPES.includes(flag.valueType)) {
    err(errors, path + '.valueType', WORLD_FLAG_VALUE_TYPES.join('|'), flag.valueType);
  } else if (valueTypeOf(flag.value) !== flag.valueType) {
    err(errors, path + '.value', 'tipe nilai sesuai valueType ' + flag.valueType, typeof flag.value);
  }
  if (!WORLD_FLAG_SCOPES.includes(flag.scope)) err(errors, path + '.scope', WORLD_FLAG_SCOPES.join('|'), flag.scope);
  if (!Number.isSafeInteger(flag.updatedTick) || flag.updatedTick < 0) {
    err(errors, path + '.updatedTick', 'integer >= 0', flag.updatedTick);
  }
  if (!isNonEmptyString(flag.sourceEventId)) err(errors, path + '.sourceEventId', 'string tidak kosong', flag.sourceEventId);
  return { valid: errors.length === 0, errors };
}

export function validateNarrativeText(entry, path = 'narrativeText') {
  const errors = [];
  if (!isPlainObject(entry)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: entry === null ? 'null' : typeof entry }] };
  }
  for (const key of Object.keys(entry)) {
    if (!NARRATIVE_TEXT_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of NARRATIVE_TEXT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(entry, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  for (const field of ['id', 'sourceEventId', 'promptVersion', 'contextHash', 'text']) {
    if (!isNonEmptyString(entry[field])) err(errors, path + '.' + field, 'string tidak kosong', entry[field]);
  }
  if (!Number.isSafeInteger(entry.tick) || entry.tick < 0) err(errors, path + '.tick', 'integer >= 0', entry.tick);
  if (entry.trust !== 'untrusted') err(errors, path + '.trust', "'untrusted' (konten AI tak pernah terpercaya)", entry.trust);
  return { valid: errors.length === 0, errors };
}

export function findWorldFlag(state, flagId) {
  return (Array.isArray(state.worldFlags) ? state.worldFlags : []).find(f => f && f.flagId === flagId) ?? null;
}
export function getWorldFlags(state) {
  return canonicalClone([...(Array.isArray(state.worldFlags) ? state.worldFlags : [])]
    .sort((a, b) => (a.flagId < b.flagId ? -1 : 1)));
}
export function createNarrativeTextId(sourceEventId, promptVersion) {
  return 'narr_' + hashString53(stableStringify([sourceEventId, promptVersion]));
}
function committedEvent(state, eventId) {
  return (Array.isArray(state.eventLog) ? state.eventLog : []).find(e => e && e.id === eventId) ?? null;
}

export function applyWorldFlagToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.flag)) {
    throw codedError('WORLD_FLAG_INVALID', 'payload wajib {flag}');
  }
  const check = validateWorldFlag(payload.flag);
  if (!check.valid) throw codedError('WORLD_FLAG_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.worldFlags)) draft.worldFlags = [];
  const index = draft.worldFlags.findIndex(f => f && f.flagId === payload.flag.flagId);
  if (index >= 0) draft.worldFlags[index] = canonicalClone(payload.flag);
  else draft.worldFlags.push(canonicalClone(payload.flag));
  return canonicalClone(payload.flag);
}
export function applyNarrativeTextToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.entry)) {
    throw codedError('NARRATIVE_TEXT_INVALID', 'payload wajib {entry}');
  }
  const check = validateNarrativeText(payload.entry);
  if (!check.valid) throw codedError('NARRATIVE_TEXT_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.narrativeTexts)) draft.narrativeTexts = [];
  const index = draft.narrativeTexts.findIndex(t => t && t.id === payload.entry.id);
  if (index >= 0) draft.narrativeTexts[index] = canonicalClone(payload.entry);
  else draft.narrativeTexts.push(canonicalClone(payload.entry));
  return canonicalClone(payload.entry);
}
export function worldFlagChangedReducer(draft, event) { applyWorldFlagToDraft(draft, event.payload); }
export function narrativeTextRecordedReducer(draft, event) { applyNarrativeTextToDraft(draft, event.payload); }

/**
 * setWorldFlag(manager, input, options): input {flagId, value,
 * scope?}; options {sourceEventId, tick?}. sourceEventId wajib
 * event ter-commit. Tipe & scope flag tetap sejak pembuatan pertama.
 */
export function setWorldFlag(manager, input, options = {}) {
  const fn = 'setWorldFlag';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !isNonEmptyString(input.flagId)) {
    throw new TypeError(fn + ': input wajib {flagId, value, scope?}');
  }
  const valueType = valueTypeOf(input.value);
  if (valueType === null) {
    throw codedError('WORLD_FLAG_INVALID', fn + ': value wajib boolean|number finite|string');
  }
  const scope = input.scope ?? 'world';
  if (!WORLD_FLAG_SCOPES.includes(scope)) {
    throw codedError('WORLD_FLAG_INVALID', fn + ': scope wajib salah satu ' + WORLD_FLAG_SCOPES.join('|'));
  }
  const { state, revision } = narrativeView(manager, ['narrative.worldFlags', 'world.events', 'world.time']);
  if (!isNonEmptyString(options.sourceEventId) || !committedEvent(state, options.sourceEventId)) {
    throw codedError('SOURCE_EVENT_NOT_FOUND', fn + ': sourceEventId wajib event ter-commit di eventLog');
  }
  const existing = findWorldFlag(state, input.flagId);
  if (existing) {
    if (existing.scope !== scope) {
      return { ok: false, reason: 'SCOPE_MISMATCH', flag: canonicalClone(existing), events: [] };
    }
    if (existing.valueType !== valueType) {
      return { ok: false, reason: 'VALUE_TYPE_MISMATCH', flag: canonicalClone(existing), events: [] };
    }
    if (existing.value === input.value) {
      return { ok: true, changed: false, flag: canonicalClone(existing), events: [] };
    }
  }
  const tick = options.tick ?? state.currentTime.tick;
  const flag = {
    flagId: input.flagId, valueType, value: input.value, scope,
    updatedTick: tick, sourceEventId: options.sourceEventId,
  };
  const result = dispatchSystemCommand(manager, {
    systemId: 'quest-engine', reads: ['narrative.worldFlags', 'world.events', 'world.time'], expectedRevision: revision,
    event: {
      type: 'WORLD_FLAG_CHANGED', targetIds: [], causeType: 'SYSTEM',
      payload: { flag },
      effects: [{ system: 'quest-engine', description: 'World flag ' + flag.flagId + ' = ' + String(input.value) }],
    },
    mutator: draft => { applyWorldFlagToDraft(draft, { flag }); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, changed: true, flag, events: [result.event] };
}

/** recordNarrativeText: konten presentasi tak-terpercaya dengan provenance event sumber. */
export function recordNarrativeText(manager, input, options = {}) {
  const fn = 'recordNarrativeText';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib objek');
  const { state, revision } = narrativeView(manager, ['narrative.texts', 'world.events', 'world.time']);
  if (!isNonEmptyString(input.sourceEventId) || !committedEvent(state, input.sourceEventId)) {
    throw codedError('SOURCE_EVENT_NOT_FOUND', fn + ': sourceEventId wajib event ter-commit di eventLog');
  }
  const tick = options.tick ?? state.currentTime.tick;
  const entry = {
    id: input.id ?? createNarrativeTextId(input.sourceEventId, input.promptVersion),
    sourceEventId: input.sourceEventId,
    promptVersion: input.promptVersion,
    contextHash: input.contextHash,
    text: input.text,
    tick, trust: 'untrusted',
  };
  const check = validateNarrativeText(entry);
  if (!check.valid) throw codedError('NARRATIVE_TEXT_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  const existing = (Array.isArray(state.narrativeTexts) ? state.narrativeTexts : [])
    .find(t => t && t.id === entry.id) ?? null;
  if (existing) return { ok: true, duplicate: true, entry: canonicalClone(existing), events: [] };
  const result = dispatchSystemCommand(manager, {
    systemId: 'quest-engine', reads: ['narrative.texts', 'world.events', 'world.time'], expectedRevision: revision,
    event: {
      type: 'NARRATIVE_TEXT_RECORDED', targetIds: [], causeType: 'SYSTEM',
      payload: { entry },
      effects: [{ system: 'quest-engine', description: 'Teks naratif tak-terpercaya dicatat untuk ' + entry.sourceEventId }],
    },
    mutator: draft => { applyNarrativeTextToDraft(draft, { entry }); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, entry, events: [result.event] };
}

/**
 * getNarrativeLog(state): proyeksi murni dari eventLog — tidak
 * memutasi WorldState. Entri: world-flag, quest terminal,
 * narrative-text (selalu trust untrusted).
 */
export function getNarrativeLog(state) {
  const log = [];
  (Array.isArray(state.eventLog) ? state.eventLog : []).forEach((event, index) => {
    if (!event || typeof event.type !== 'string') return;
    const tick = event.timestamp && Number.isSafeInteger(event.timestamp.tick) ? event.timestamp.tick : null;
    if (event.type === 'WORLD_FLAG_CHANGED' && isPlainObject(event.payload?.flag)) {
      log.push({
        seq: index, tick, kind: 'world-flag',
        flagId: event.payload.flag.flagId, valueType: event.payload.flag.valueType,
        value: event.payload.flag.value, sourceEventId: event.id,
      });
    } else if (event.type === 'QUEST_COMPLETED' || event.type === 'QUEST_FAILED') {
      log.push({
        seq: index, tick, kind: 'quest',
        questId: event.payload?.instance?.questId ?? null,
        status: event.type === 'QUEST_COMPLETED' ? 'completed' : 'failed',
        instanceId: event.payload?.instance?.id ?? null, sourceEventId: event.id,
      });
    } else if (event.type === 'NARRATIVE_TEXT_RECORDED' && isPlainObject(event.payload?.entry)) {
      log.push({
        seq: index, tick, kind: 'narrative-text',
        textId: event.payload.entry.id, trust: 'untrusted',
        provenanceEventId: event.payload.entry.sourceEventId, sourceEventId: event.id,
      });
    }
  });
  return log;
}
