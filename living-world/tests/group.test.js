// Suite B10 Group (§84.1–84.2): validasi leader/member terurut,
// createGroup + replay, membership invite/leave/remove dengan
// otorisasi leader, duplikat ditolak, leader keluar → null,
// assignRole hanya anggota & leader, dissolve terminal.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { generatePopulation } from '../character/character-simulation.js';
import {
  assignRole,
  changeMembership,
  createGroup,
  dissolveGroup,
  findGroup,
  getGroupRoles,
  validateGroup,
  validateGroupRole,
} from '../society/group.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function manager(worldId = 'b10-group-village', seed = 1111) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 3);
  return w;
}
function makeGuild(w) {
  const created = createGroup(w, {
    name: 'Guild', groupType: 'guild',
    memberIds: ['npc_000002', 'npc_000001'], leaderId: 'npc_000001',
    policyVersion: 'tes-v1',
  });
  assertEqual(created.ok, true, JSON.stringify(created.result ?? ''));
  return created.group;
}

export function getGroupTests() {
  return [
    {
      name: 'B10 §84.1 validasi Group: member terurut unik, leader wajib anggota',
      run() {
        const group = {
          id: 'group_tes', name: 'G', groupType: 'guild',
          memberIds: ['npc_000001', 'npc_000002'], leaderId: 'npc_000001',
          sharedGoalIds: [], resourceAccountId: null, formedTick: 0,
          status: 'active', policyVersion: 'tes-v1',
        };
        assert(validateGroup(group).valid);
        assert(!validateGroup({ ...group, memberIds: ['npc_000002', 'npc_000001'] }).valid, 'memberIds wajib terurut');
        assert(!validateGroup({ ...group, leaderId: 'npc_000099' }).valid, 'leader bukan anggota invalid');
        assert(validateGroupRole({
          id: 'grole_tes', groupId: 'group_tes', characterId: 'npc_000001',
          roleId: 'leader', grantedTick: 0, permissions: ['vote'],
        }).valid);
      },
    },
    {
      name: 'B10 §84.2 createGroup: member terurut, GROUP_CREATED replay persis',
      run() {
        const w = manager();
        const before = w.snapshot();
        const group = makeGuild(w);
        assertDeepEqual(group.memberIds, ['npc_000001', 'npc_000002']);
        assertEqual(group.leaderId, 'npc_000001');
        const replay = replayEvents(before, w.getState().eventLog.slice(-1), { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        assertThrows(() => createGroup(w, {
          name: 'Guild', groupType: 'guild', memberIds: ['npc_000001'],
          leaderId: 'npc_000002', policyVersion: 'tes-v1',
        }), 'leaderId wajib anggota');
      },
    },
    {
      name: 'B10 §84.2 membership: invite oleh leader, duplikat & tak berizin ditolak, leave/remove',
      run() {
        const w = manager('b10-group-member', 1112);
        const group = makeGuild(w);
        const denied = changeMembership(w, group.id,
          { command: 'invite', characterId: 'npc_000003' }, { actorId: 'npc_000002' });
        assertEqual(denied.ok, false);
        assertEqual(denied.reason, 'UNAUTHORIZED');
        const invited = changeMembership(w, group.id,
          { command: 'invite', characterId: 'npc_000003' }, { actorId: 'npc_000001' });
        assertEqual(invited.ok, true);
        assertDeepEqual(invited.events.map(e => e.type), ['MEMBER_JOINED']);
        assertDeepEqual(findGroup(w.getState(), group.id).memberIds,
          ['npc_000001', 'npc_000002', 'npc_000003']);
        const dup = changeMembership(w, group.id,
          { command: 'invite', characterId: 'npc_000003' }, { actorId: 'npc_000001' });
        assertEqual(dup.ok, false);
        assertEqual(dup.reason, 'ALREADY_MEMBER');
        const left = changeMembership(w, group.id,
          { command: 'leave', characterId: 'npc_000003' }, { actorId: 'npc_000003' });
        assertEqual(left.ok, true);
        assertDeepEqual(left.events.map(e => e.type), ['MEMBER_LEFT']);
        const removed = changeMembership(w, group.id,
          { command: 'remove', characterId: 'npc_000002' }, { actorId: 'npc_000001' });
        assertEqual(removed.ok, true);
        assertDeepEqual(removed.events.map(e => e.type), ['MEMBER_REMOVED']);
        assertDeepEqual(findGroup(w.getState(), group.id).memberIds, ['npc_000001']);
      },
    },
    {
      name: 'B10 §84.2 leader keluar → leaderId null (kepemimpinan kosong tercatat)',
      run() {
        const w = manager('b10-group-leader', 1113);
        const group = makeGuild(w);
        const left = changeMembership(w, group.id,
          { command: 'leave', characterId: 'npc_000001' }, { actorId: 'npc_000001' });
        assertEqual(left.ok, true);
        assertEqual(findGroup(w.getState(), group.id).leaderId, null);
        assertDeepEqual(findGroup(w.getState(), group.id).memberIds, ['npc_000002']);
        assert(validateGroup(findGroup(w.getState(), group.id)).valid);
      },
    },
    {
      name: 'B10 §84.2 assignRole: hanya anggota & hanya leader/authorize; permissions terurut',
      run() {
        const w = manager('b10-group-role', 1114);
        const group = makeGuild(w);
        const notMember = assignRole(w, {
          groupId: group.id, characterId: 'npc_000003', roleId: 'scout', permissions: ['scout'],
        }, { actorId: 'npc_000001' });
        assertEqual(notMember.ok, false);
        assertEqual(notMember.reason, 'NOT_MEMBER');
        const denied = assignRole(w, {
          groupId: group.id, characterId: 'npc_000002', roleId: 'scout', permissions: [],
        }, { actorId: 'npc_000002' });
        assertEqual(denied.reason, 'UNAUTHORIZED');
        const assigned = assignRole(w, {
          groupId: group.id, characterId: 'npc_000002', roleId: 'scout',
          permissions: ['scout', 'read'],
        }, { actorId: 'npc_000001' });
        assertEqual(assigned.ok, true, JSON.stringify(assigned.reason ?? ''));
        assertDeepEqual(assigned.role.permissions, ['read', 'scout']);
        assertEqual(getGroupRoles(w.getState(), group.id).length, 1);
      },
    },
    {
      name: 'B10 §84.2 dissolveGroup oleh leader: terminal untuk perintah berikutnya',
      run() {
        const w = manager('b10-group-dissolve', 1115);
        const group = makeGuild(w);
        const denied = dissolveGroup(w, group.id, { actorId: 'npc_000002' });
        assertEqual(denied.ok, false);
        assertEqual(denied.reason, 'UNAUTHORIZED');
        const dissolved = dissolveGroup(w, group.id, { actorId: 'npc_000001' });
        assertEqual(dissolved.ok, true);
        assertEqual(findGroup(w.getState(), group.id).status, 'dissolved');
        const after = changeMembership(w, group.id,
          { command: 'invite', characterId: 'npc_000003' }, { actorId: 'npc_000001' });
        assertEqual(after.ok, false);
        assertEqual(after.reason, 'GROUP_DISSOLVED');
      },
    },
  ];
}
