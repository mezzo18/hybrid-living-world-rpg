// War (Blueprint v1.4 §87.4, batch B11): deklarasi perang
// eksplisit antar faksi dengan objectives & preconditions;
// ceasefire mensyaratkan SEMUA faksi menerima; status perang
// TIDAK menyiratkan setiap anggota otomatis bertarung — NPC
// perorangan tetap menghasilkan goal & proposal aksi sendiri
// lewat Cognition. Event WAR_ACTIVATED ditambahkan karena
// §87.5 tidak mendaftarnya (audit); CEASEFIRE_ACCEPTED memakai
// nama literal daftar §87.5.
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const WAR_FIELDS = Object.freeze([
  'id', 'factionIds', 'objectives', 'frontRefs', 'status',
  'startedTick', 'updatedTick',
]);
export const WAR_STATUSES = Object.freeze(['declared', 'active', 'ceasefire', 'ended']);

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
function warView(manager) {
  const { view, revision } = createManagerReadView(manager, 'conflict-engine');
  return {
    state: { wars: view.read('conflict.wars'), currentTime: view.read('world.time').currentTime },
    revision,
  };
}
function stringArrayValid(v) {
  return Array.isArray(v) && v.every(isNonEmptyString) && new Set(v).size === v.length;
}

export function validateWarState(war, path = 'warState') {
  const errors = [];
  if (!isPlainObject(war)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: war === null ? 'null' : typeof war }] };
  }
  for (const key of Object.keys(war)) {
    if (!WAR_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of WAR_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(war, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(war.id)) err(errors, path + '.id', 'string tidak kosong', war.id);
  if (!stringArrayValid(war.factionIds) || war.factionIds.length < 2) {
    err(errors, path + '.factionIds', 'array string unik >= 2 faksi', war.factionIds);
  }
  if (!stringArrayValid(war.objectives) || war.objectives.length === 0) {
    err(errors, path + '.objectives', 'array string unik tidak kosong', war.objectives);
  }
  if (!stringArrayValid(war.frontRefs)) {
    err(errors, path + '.frontRefs', 'array string unik (boleh kosong)', war.frontRefs);
  }
  if (!WAR_STATUSES.includes(war.status)) err(errors, path + '.status', WAR_STATUSES.join('|'), war.status);
  for (const field of ['startedTick', 'updatedTick']) {
    if (!Number.isSafeInteger(war[field]) || war[field] < 0) {
      err(errors, path + '.' + field, 'integer >= 0', war[field]);
    }
  }
  if (Number.isSafeInteger(war.startedTick) && Number.isSafeInteger(war.updatedTick)
    && war.updatedTick < war.startedTick) {
    err(errors, path + '.updatedTick', '>= startedTick', war.updatedTick);
  }
  return { valid: errors.length === 0, errors };
}

export function createWarId(factionIds, objectives, startedTick) {
  return 'war_' + hashString53(stableStringify([
    [...factionIds].sort(), [...objectives].sort(), startedTick,
  ]));
}
export function findWar(state, warId) {
  return (Array.isArray(state.wars) ? state.wars : []).find(w => w && w.id === warId) ?? null;
}

export function applyWarToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.war)) {
    throw codedError('WAR_INVALID', 'payload wajib {war} after-state penuh');
  }
  const check = validateWarState(payload.war);
  if (!check.valid) throw codedError('WAR_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.wars)) draft.wars = [];
  const index = draft.wars.findIndex(w => w && w.id === payload.war.id);
  if (index >= 0) draft.wars[index] = canonicalClone(payload.war);
  else draft.wars.push(canonicalClone(payload.war));
  return canonicalClone(payload.war);
}
export function warDeclaredReducer(draft, event) { applyWarToDraft(draft, event.payload); }
export function warActivatedReducer(draft, event) { applyWarToDraft(draft, event.payload); }
export function ceasefireAcceptedReducer(draft, event) { applyWarToDraft(draft, event.payload); }
export function warEndedReducer(draft, event) { applyWarToDraft(draft, event.payload); }

function dispatchWar(manager, type, war, description, revision) {
  return dispatchSystemCommand(manager, {
    systemId: 'conflict-engine', reads: ['conflict.wars', 'world.time'], expectedRevision: revision,
    event: {
      type, targetIds: [], causeType: 'SYSTEM', payload: { war },
      effects: [{ system: 'conflict-engine', description }],
    },
    mutator: draft => { applyWarToDraft(draft, { war }); },
  });
}
function authorized(options, context) {
  if (typeof options.authorize !== 'function') return true;
  return options.authorize(canonicalClone(context)) === true;
}

/**
 * declareWar(manager, input, options): input {factionIds,
 * objectives, frontRefs?, id?}; options {authorize?,
 * preconditions?: [{id, met}]}. Semua precondition wajib met
 * bila diberikan; tanpa objectives/faksi <2 = invalid.
 */
export function declareWar(manager, input, options = {}) {
  const fn = 'declareWar';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib objek');
  if (Array.isArray(options.preconditions)) {
    const unmet = options.preconditions.filter(p => !p || p.met !== true);
    if (unmet.length > 0) return { ok: false, reason: 'PRECONDITIONS_UNMET', events: [] };
  }
  const { state, revision } = warView(manager);
  const tick = options.tick ?? state.currentTime.tick;
  const war = {
    id: input.id ?? createWarId(input.factionIds ?? [], input.objectives ?? [], tick),
    factionIds: Array.isArray(input.factionIds) ? [...input.factionIds] : input.factionIds,
    objectives: Array.isArray(input.objectives) ? [...input.objectives] : input.objectives,
    frontRefs: input.frontRefs ?? [],
    status: 'declared', startedTick: tick, updatedTick: tick,
  };
  const check = validateWarState(war);
  if (!check.valid) throw codedError('WAR_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (findWar(state, war.id)) throw codedError('WAR_DUPLICATE', 'war sudah ada: ' + war.id);
  if (!authorized(options, { factionIds: war.factionIds, objectives: war.objectives })) {
    return { ok: false, reason: 'UNAUTHORIZED', events: [] };
  }
  const result = dispatchWar(manager, 'WAR_DECLARED', war,
    'Perang dideklarasikan antara ' + war.factionIds.join(' vs '), revision);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, war, events: [result.event] };
}

/** activateWar: declared→active. */
export function activateWar(manager, warId, options = {}) {
  assertManager(manager, 'activateWar');
  const { state, revision } = warView(manager);
  const current = findWar(state, warId);
  if (!current) throw codedError('WAR_NOT_FOUND', 'war tidak ditemukan: ' + warId);
  if (current.status !== 'declared') {
    return { ok: false, reason: 'WAR_NOT_DECLARED', war: canonicalClone(current), events: [] };
  }
  if (!authorized(options, { warId, factionIds: current.factionIds })) {
    return { ok: false, reason: 'UNAUTHORIZED', war: canonicalClone(current), events: [] };
  }
  const tick = options.tick ?? state.currentTime.tick;
  const after = { ...canonicalClone(current), status: 'active', updatedTick: tick };
  const result = dispatchWar(manager, 'WAR_ACTIVATED', after, 'Perang ' + warId + ' diaktifkan', revision);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, war: after, events: [result.event] };
}

/** offerCeasefire: acceptedByFactionIds wajib tepat semua faksi perang (set sama). */
export function offerCeasefire(manager, warId, input = {}, options = {}) {
  const fn = 'offerCeasefire';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !Array.isArray(input.acceptedByFactionIds)) {
    throw new TypeError(fn + ': input.acceptedByFactionIds wajib array');
  }
  const { state, revision } = warView(manager);
  const current = findWar(state, warId);
  if (!current) throw codedError('WAR_NOT_FOUND', 'war tidak ditemukan: ' + warId);
  if (current.status !== 'declared' && current.status !== 'active') {
    return { ok: false, reason: 'WAR_NOT_CEASEFIREABLE', war: canonicalClone(current), events: [] };
  }
  const accepted = new Set(input.acceptedByFactionIds);
  const complete = accepted.size === current.factionIds.length
    && current.factionIds.every(f => accepted.has(f));
  if (!complete) {
    return { ok: false, reason: 'CEASEFIRE_INCOMPLETE', war: canonicalClone(current), events: [] };
  }
  const tick = options.tick ?? state.currentTime.tick;
  const after = { ...canonicalClone(current), status: 'ceasefire', updatedTick: tick };
  const result = dispatchWar(manager, 'CEASEFIRE_ACCEPTED', after,
    'Gencatan senjata ' + warId + ' diterima semua faksi', revision);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, war: after, events: [result.event] };
}

/** endWar: declared/active/ceasefire→ended (terminal). */
export function endWar(manager, warId, options = {}) {
  assertManager(manager, 'endWar');
  const { state, revision } = warView(manager);
  const current = findWar(state, warId);
  if (!current) throw codedError('WAR_NOT_FOUND', 'war tidak ditemukan: ' + warId);
  if (current.status === 'ended') {
    return { ok: true, changed: false, war: canonicalClone(current), events: [] };
  }
  if (!authorized(options, { warId, factionIds: current.factionIds })) {
    return { ok: false, reason: 'UNAUTHORIZED', war: canonicalClone(current), events: [] };
  }
  const tick = options.tick ?? state.currentTime.tick;
  const after = { ...canonicalClone(current), status: 'ended', updatedTick: tick };
  const result = dispatchWar(manager, 'WAR_ENDED', after, 'Perang ' + warId + ' berakhir', revision);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, changed: true, war: after, events: [result.event] };
}
