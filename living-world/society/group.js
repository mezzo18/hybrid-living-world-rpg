// Group (Blueprint v1.4 §84.1–84.2, batch B10): Group/GroupRole
// tertutup; memberIds unik terurut; tepat satu leader atau null dan
// leader wajib anggota; perintah membership invite/accept/leave/
// remove + dissolve memerlukan kebijakan (leader atau hook
// authorize pemanggil; leave/accept oleh diri sendiri sah).
// Event GROUP_DISSOLVED ditambahkan karena §84.4 tidak mendaftar
// event dissolved untuk API dissolveGroup (dicatat untuk audit).
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const GROUP_FIELDS = Object.freeze([
  'id', 'name', 'groupType', 'memberIds', 'leaderId', 'sharedGoalIds',
  'resourceAccountId', 'formedTick', 'status', 'policyVersion',
]);
export const GROUP_ROLE_FIELDS = Object.freeze([
  'id', 'groupId', 'characterId', 'roleId', 'grantedTick', 'permissions',
]);
export const GROUP_STATUSES = Object.freeze(['active', 'dissolved']);
export const MEMBERSHIP_COMMANDS = Object.freeze(['invite', 'accept', 'leave', 'remove']);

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
function societyView(manager, domains = ['society.groups', 'character.identity', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'society-engine');
  const state = { currentTime: { tick: 0 } };
  if (domains.includes('society.groups')) Object.assign(state, view.read('society.groups'));
  if (domains.includes('character.identity')) state.characters = view.read('character.identity');
  if (domains.includes('world.time')) state.currentTime = view.read('world.time').currentTime;
  return { state, revision };
}
function sortedUniqueStrings(v) {
  return Array.isArray(v) && v.every(isNonEmptyString)
    && new Set(v).size === v.length
    && v.every((id, i, arr) => i === 0 || arr[i - 1] < id);
}

export function validateGroup(group, path = 'group') {
  const errors = [];
  if (!isPlainObject(group)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: group === null ? 'null' : typeof group }] };
  }
  for (const key of Object.keys(group)) {
    if (!GROUP_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of GROUP_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(group, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(group.id)) err(errors, path + '.id', 'string tidak kosong', group.id);
  if (!isNonEmptyString(group.name)) err(errors, path + '.name', 'string tidak kosong', group.name);
  if (!isNonEmptyString(group.groupType)) err(errors, path + '.groupType', 'string tidak kosong', group.groupType);
  if (!sortedUniqueStrings(group.memberIds)) {
    err(errors, path + '.memberIds', 'array string unik terurut naik', group.memberIds);
  }
  if (group.leaderId !== null && !isNonEmptyString(group.leaderId)) {
    err(errors, path + '.leaderId', 'string tidak kosong | null', group.leaderId);
  } else if (group.leaderId !== null && Array.isArray(group.memberIds)
    && !group.memberIds.includes(group.leaderId)) {
    err(errors, path + '.leaderId', 'wajib anggota memberIds', group.leaderId);
  }
  if (!Array.isArray(group.sharedGoalIds) || group.sharedGoalIds.some(id => !isNonEmptyString(id))
    || new Set(group.sharedGoalIds).size !== group.sharedGoalIds.length) {
    err(errors, path + '.sharedGoalIds', 'array string unik (referensi goal Cognition)', group.sharedGoalIds);
  }
  if (group.resourceAccountId !== null && !isNonEmptyString(group.resourceAccountId)) {
    err(errors, path + '.resourceAccountId', 'string tidak kosong | null', group.resourceAccountId);
  }
  if (!Number.isSafeInteger(group.formedTick) || group.formedTick < 0) {
    err(errors, path + '.formedTick', 'integer >= 0', group.formedTick);
  }
  if (!GROUP_STATUSES.includes(group.status)) err(errors, path + '.status', GROUP_STATUSES.join('|'), group.status);
  if (!isNonEmptyString(group.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', group.policyVersion);
  return { valid: errors.length === 0, errors };
}

export function validateGroupRole(role, path = 'groupRole') {
  const errors = [];
  if (!isPlainObject(role)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: role === null ? 'null' : typeof role }] };
  }
  for (const key of Object.keys(role)) {
    if (!GROUP_ROLE_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of GROUP_ROLE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(role, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(role.id)) err(errors, path + '.id', 'string tidak kosong', role.id);
  if (!isNonEmptyString(role.groupId)) err(errors, path + '.groupId', 'string tidak kosong', role.groupId);
  if (!isNonEmptyString(role.characterId)) err(errors, path + '.characterId', 'string tidak kosong', role.characterId);
  if (!isNonEmptyString(role.roleId)) err(errors, path + '.roleId', 'string tidak kosong', role.roleId);
  if (!Number.isSafeInteger(role.grantedTick) || role.grantedTick < 0) {
    err(errors, path + '.grantedTick', 'integer >= 0', role.grantedTick);
  }
  if (!sortedUniqueStrings(role.permissions)) {
    err(errors, path + '.permissions', 'array permission terurut unik (boleh kosong)', role.permissions);
  }
  return { valid: errors.length === 0, errors };
}

export function createGroupId(name, groupType, formedTick) {
  if (!isNonEmptyString(name) || !isNonEmptyString(groupType)) {
    throw new TypeError('createGroupId: name/groupType wajib string tidak kosong');
  }
  if (!Number.isSafeInteger(formedTick) || formedTick < 0) throw new RangeError('createGroupId: formedTick wajib integer >= 0');
  return 'group_' + hashString53(stableStringify([name, groupType, formedTick]));
}
export function createGroupRoleId(groupId, characterId, roleId) {
  return 'grole_' + hashString53(stableStringify([groupId, characterId, roleId]));
}

export function findGroup(state, groupId) {
  return (Array.isArray(state.groups) ? state.groups : []).find(g => g && g.id === groupId) ?? null;
}
export function getGroupRoles(state, groupId) {
  return canonicalClone((Array.isArray(state.groupRoles) ? state.groupRoles : [])
    .filter(r => r && r.groupId === groupId));
}
export function findGroupRole(state, roleId) {
  return (Array.isArray(state.groupRoles) ? state.groupRoles : []).find(r => r && r.id === roleId) ?? null;
}

export function applyGroupUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.group)) {
    throw codedError('GROUP_INVALID', 'payload wajib {group} after-state penuh');
  }
  const check = validateGroup(payload.group);
  if (!check.valid) throw codedError('GROUP_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.groups)) draft.groups = [];
  const index = draft.groups.findIndex(g => g && g.id === payload.group.id);
  if (index >= 0) draft.groups[index] = canonicalClone(payload.group);
  else draft.groups.push(canonicalClone(payload.group));
  return canonicalClone(payload.group);
}
export function applyGroupRoleUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.role)) {
    throw codedError('GROUP_INVALID', 'payload wajib {role} after-state penuh');
  }
  const check = validateGroupRole(payload.role);
  if (!check.valid) throw codedError('GROUP_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.groupRoles)) draft.groupRoles = [];
  const index = draft.groupRoles.findIndex(r => r && r.id === payload.role.id);
  if (index >= 0) draft.groupRoles[index] = canonicalClone(payload.role);
  else draft.groupRoles.push(canonicalClone(payload.role));
  return canonicalClone(payload.role);
}
export function groupCreatedReducer(draft, event) { applyGroupUpdatedToDraft(draft, event.payload); }
export function groupDissolvedReducer(draft, event) { applyGroupUpdatedToDraft(draft, event.payload); }
export function memberJoinedReducer(draft, event) { applyGroupUpdatedToDraft(draft, event.payload); }
export function memberLeftReducer(draft, event) { applyGroupUpdatedToDraft(draft, event.payload); }
export function memberRemovedReducer(draft, event) { applyGroupUpdatedToDraft(draft, event.payload); }
export function roleAssignedReducer(draft, event) { applyGroupRoleUpdatedToDraft(draft, event.payload); }

function characterExists(state, characterId) {
  return (Array.isArray(state.characters) ? state.characters : [])
    .some(c => c && c.identity && c.identity.id === characterId);
}
function dispatchGroup(manager, type, group, description, revision, reads) {
  return dispatchSystemCommand(manager, {
    systemId: 'society-engine', reads, expectedRevision: revision,
    event: {
      type, targetIds: [group.id], causeType: 'SYSTEM', payload: { group },
      effects: [{ system: 'society-engine', description }],
    },
    mutator: draft => { applyGroupUpdatedToDraft(draft, { group }); },
  });
}

export function createGroup(manager, input, options = {}) {
  const fn = 'createGroup';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib objek');
  const { state, revision } = societyView(manager);
  const tick = options.tick ?? state.currentTime.tick;
  const memberIds = [...new Set(input.memberIds ?? [])].sort();
  for (const memberId of memberIds) {
    if (!characterExists(state, memberId)) {
      throw codedError('GROUP_CHARACTER_NOT_FOUND', 'anggota tidak terdaftar: ' + memberId);
    }
  }
  const leaderId = input.leaderId ?? null;
  if (leaderId !== null && !memberIds.includes(leaderId)) {
    throw codedError('GROUP_INVALID', 'leaderId wajib anggota memberIds');
  }
  const group = {
    id: input.id ?? createGroupId(input.name, input.groupType, tick),
    name: input.name, groupType: input.groupType, memberIds,
    leaderId, sharedGoalIds: input.sharedGoalIds ?? [],
    resourceAccountId: input.resourceAccountId ?? null,
    formedTick: tick, status: 'active', policyVersion: input.policyVersion,
  };
  const check = validateGroup(group);
  if (!check.valid) throw codedError('GROUP_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (findGroup(state, group.id)) throw codedError('GROUP_DUPLICATE', 'group sudah ada: ' + group.id);
  const result = dispatchGroup(manager, 'GROUP_CREATED', group, 'Grup ' + group.name + ' dibentuk',
    revision, ['society.groups', 'character.identity', 'world.time']);
  if (!result.ok) return { ok: false, result, events: [] };
  return { ok: true, group, events: [result.event] };
}

function authorized(state, group, actorId, command, characterId, options) {
  if (typeof options.authorize === 'function') {
    return options.authorize(canonicalClone(state), canonicalClone(group), {
      actorId, command, characterId,
    }) === true;
  }
  if (command === 'leave' || command === 'accept') return actorId === characterId;
  return actorId !== null && actorId !== undefined && actorId === group.leaderId;
}

/**
 * changeMembership(manager, groupId, commandInput, options):
 * commandInput {command: invite|accept|leave|remove, characterId};
 * options {actorId, authorize?(state,group,{actorId,command,characterId})}.
 * invite/accept → anggota ditambahkan (MEMBER_JOINED); leave →
 * MEMBER_LEFT; remove → MEMBER_REMOVED. Leader yang keluar/dihapus
 * → leaderId null. Duplikat invite ditolak tanpa event.
 */
export function changeMembership(manager, groupId, commandInput, options = {}) {
  const fn = 'changeMembership';
  assertManager(manager, fn);
  if (!isPlainObject(commandInput) || !MEMBERSHIP_COMMANDS.includes(commandInput.command)
    || !isNonEmptyString(commandInput.characterId)) {
    throw new TypeError(fn + ': commandInput wajib {command: ' + MEMBERSHIP_COMMANDS.join('|') + ', characterId}');
  }
  const { state, revision } = societyView(manager, ['society.groups', 'character.identity']);
  const group = findGroup(state, groupId);
  if (!group) throw codedError('GROUP_NOT_FOUND', 'grup tidak ditemukan: ' + groupId);
  if (group.status !== 'active') return { ok: false, reason: 'GROUP_DISSOLVED', events: [] };
  const { command, characterId } = commandInput;
  if (!characterExists(state, characterId)) {
    throw codedError('GROUP_CHARACTER_NOT_FOUND', 'karakter tidak terdaftar: ' + characterId);
  }
  const actorId = options.actorId ?? null;
  if (!authorized(state, group, actorId, command, characterId, options)) {
    return { ok: false, reason: 'UNAUTHORIZED', events: [] };
  }
  const isMember = group.memberIds.includes(characterId);
  if ((command === 'invite' || command === 'accept') && isMember) {
    return { ok: false, reason: 'ALREADY_MEMBER', events: [] };
  }
  if ((command === 'leave' || command === 'remove') && !isMember) {
    return { ok: false, reason: 'NOT_MEMBER', events: [] };
  }
  const after = canonicalClone(group);
  if (command === 'invite' || command === 'accept') {
    after.memberIds = [...after.memberIds, characterId].sort();
  } else {
    after.memberIds = after.memberIds.filter(id => id !== characterId);
    if (after.leaderId === characterId) after.leaderId = null;
  }
  const check = validateGroup(after);
  if (!check.valid) throw codedError('GROUP_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  const type = command === 'leave' ? 'MEMBER_LEFT'
    : command === 'remove' ? 'MEMBER_REMOVED' : 'MEMBER_JOINED';
  const result = dispatchGroup(manager, type, after,
    'Keanggotaan ' + characterId + ' (' + command + ') pada ' + group.name,
    revision, ['society.groups', 'character.identity']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, group: after, events: [result.event] };
}

export function dissolveGroup(manager, groupId, options = {}) {
  const fn = 'dissolveGroup';
  assertManager(manager, fn);
  const { state, revision } = societyView(manager, ['society.groups']);
  const group = findGroup(state, groupId);
  if (!group) throw codedError('GROUP_NOT_FOUND', 'grup tidak ditemukan: ' + groupId);
  if (group.status === 'dissolved') return { ok: true, changed: false, group: canonicalClone(group), events: [] };
  const actorId = options.actorId ?? null;
  const allowed = typeof options.authorize === 'function'
    ? options.authorize(canonicalClone(state), canonicalClone(group), { actorId, command: 'dissolve' }) === true
    : actorId !== null && actorId === group.leaderId;
  if (!allowed) return { ok: false, reason: 'UNAUTHORIZED', events: [] };
  const after = { ...canonicalClone(group), status: 'dissolved' };
  const result = dispatchGroup(manager, 'GROUP_DISSOLVED', after, 'Grup ' + group.name + ' dibubarkan',
    revision, ['society.groups']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, changed: true, group: after, events: [result.event] };
}

export function assignRole(manager, input, options = {}) {
  const fn = 'assignRole';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !isNonEmptyString(input.groupId)
    || !isNonEmptyString(input.characterId) || !isNonEmptyString(input.roleId)) {
    throw new TypeError(fn + ': input wajib {groupId, characterId, roleId}');
  }
  const { state, revision } = societyView(manager, ['society.groups', 'world.time']);
  const group = findGroup(state, input.groupId);
  if (!group) throw codedError('GROUP_NOT_FOUND', 'grup tidak ditemukan: ' + input.groupId);
  if (group.status !== 'active') return { ok: false, reason: 'GROUP_DISSOLVED', events: [] };
  if (!group.memberIds.includes(input.characterId)) {
    return { ok: false, reason: 'NOT_MEMBER', events: [] };
  }
  const actorId = options.actorId ?? null;
  const allowed = typeof options.authorize === 'function'
    ? options.authorize(canonicalClone(state), canonicalClone(group), { actorId, command: 'assignRole', characterId: input.characterId }) === true
    : actorId !== null && actorId === group.leaderId;
  if (!allowed) return { ok: false, reason: 'UNAUTHORIZED', events: [] };
  const tick = options.tick ?? state.currentTime.tick;
  const role = {
    id: input.id ?? createGroupRoleId(input.groupId, input.characterId, input.roleId),
    groupId: input.groupId, characterId: input.characterId, roleId: input.roleId,
    grantedTick: tick,
    permissions: [...new Set(input.permissions ?? [])].sort(),
  };
  const check = validateGroupRole(role);
  if (!check.valid) throw codedError('GROUP_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  const result = dispatchSystemCommand(manager, {
    systemId: 'society-engine', reads: ['society.groups', 'world.time'], expectedRevision: revision,
    event: {
      type: 'ROLE_ASSIGNED', targetIds: [input.characterId], causeType: 'SYSTEM',
      payload: { role },
      effects: [{ system: 'society-engine', description: 'Peran ' + input.roleId + ' diberikan kepada ' + input.characterId }],
    },
    mutator: draft => { applyGroupRoleUpdatedToDraft(draft, { role }); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, role, events: [result.event] };
}
