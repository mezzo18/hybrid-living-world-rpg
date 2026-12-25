// Suite B10 Governance (§84.2–84.3): quorum fraksi integer, satu
// suara per anggota (terurut), tie → VOTE_TIE lalu leaderDecision
// eksplisit, keputusan terminal, norma & pelanggaran tercatat tanpa
// sanksi langsung, dukungan klaim wajib bukti, krisis kepemimpinan
// kosong, replay crisis.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { generatePopulation } from '../character/character-simulation.js';
import { createGroup, findGroup } from '../society/group.js';
import {
  castVote,
  createNorm,
  evaluateNormViolation,
  evaluatePoliticalCrisis,
  findGroupDecision,
  findPoliticalClaim,
  getGroupVotes,
  openPoliticalClaim,
  proposeGroupDecision,
  resolveGroupDecision,
  updatePoliticalClaimSupport,
} from '../society/governance.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function managerWithGroup(worldId = 'b10-gov-village', seed = 1212, leaderId = 'npc_000001') {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 3);
  const created = createGroup(w, {
    name: 'Council', groupType: 'council',
    memberIds: ['npc_000001', 'npc_000002', 'npc_000003'], leaderId,
    policyVersion: 'tes-v1',
  });
  assertEqual(created.ok, true);
  return { w, group: created.group };
}
function openDecision(w, groupId, numerator = 2, denominator = 3) {
  const proposed = proposeGroupDecision(w, {
    groupId, questionRef: 'q-tes',
    quorum: { numerator, denominator }, policyVersion: 'tes-v1',
  });
  assertEqual(proposed.ok, true, JSON.stringify(proposed.reason ?? ''));
  return proposed.decision;
}

export function getGovernanceTests() {
  return [
    {
      name: 'B10 §84.2 quorum & voting: passed pada 2/3 suara setuju; voter bukan anggota & ganda ditolak',
      run() {
        const { w, group } = managerWithGroup();
        const decision = openDecision(w, group.id);
        assertEqual(castVote(w, decision.id, { characterId: 'npc_000099', vote: 'support' }).reason, 'NOT_MEMBER');
        assertEqual(castVote(w, decision.id, { characterId: 'npc_000001', vote: 'support' }).ok, true);
        const dup = castVote(w, decision.id, { characterId: 'npc_000001', vote: 'oppose' });
        assertEqual(dup.ok, false);
        assertEqual(dup.reason, 'ALREADY_VOTED');
        assertEqual(castVote(w, decision.id, { characterId: 'npc_000002', vote: 'support' }).ok, true);
        assertDeepEqual(getGroupVotes(w.getState(), decision.id).map(v => v.characterId),
          ['npc_000001', 'npc_000002']);
        const resolved = resolveGroupDecision(w, decision.id, {});
        assertEqual(resolved.ok, true);
        assertEqual(resolved.decision.status, 'passed');
        assertEqual(resolved.support, 2);
        assertEqual(resolved.quorumMet, true, '2×3 ≥ 2×3');
        assertEqual(castVote(w, decision.id, { characterId: 'npc_000003', vote: 'oppose' }).reason,
          'DECISION_NOT_OPEN');
      },
    },
    {
      name: 'B10 §84.2 quorum tak tercapai → rejected QUORUM_NOT_MET (terminal)',
      run() {
        const { w, group } = managerWithGroup('b10-gov-quorum', 1213);
        const decision = openDecision(w, group.id);
        castVote(w, decision.id, { characterId: 'npc_000001', vote: 'support' });
        const resolved = resolveGroupDecision(w, decision.id, {});
        assertEqual(resolved.decision.status, 'rejected');
        assertEqual(resolved.decision.outcomeCode, 'QUORUM_NOT_MET');
        assertEqual(resolveGroupDecision(w, decision.id, {}).reason, 'DECISION_TERMINAL');
      },
    },
    {
      name: 'B10 §84.2 tie → tied/VOTE_TIE (default gagal); leaderDecision eksplisit memutuskannya',
      run() {
        const { w, group } = managerWithGroup('b10-gov-tie', 1214);
        const decision = openDecision(w, group.id, 2, 3);
        castVote(w, decision.id, { characterId: 'npc_000001', vote: 'support' });
        castVote(w, decision.id, { characterId: 'npc_000002', vote: 'oppose' });
        const tied = resolveGroupDecision(w, decision.id, {});
        assertEqual(tied.decision.status, 'tied');
        assertEqual(tied.decision.outcomeCode, 'VOTE_TIE');
        assertEqual(tied.decision.resolvedTick, null);
        const decided = resolveGroupDecision(w, decision.id, { leaderDecision: 'oppose' });
        assertEqual(decided.decision.status, 'rejected');
        assertEqual(decided.decision.outcomeCode, 'LEADER_DECISION');
        assertEqual(decided.decision.leaderDecision, 'oppose');
        assertEqual(findGroupDecision(w.getState(), decision.id).status, 'rejected');
      },
    },
    {
      name: 'B10 §84.2 norma & pelanggaran tercatat (severity dari norma); norma tak ada ditolak',
      run() {
        const { w, group } = managerWithGroup('b10-gov-norm', 1215);
        const norm = createNorm(w, {
          groupId: group.id, ruleId: 'no-theft', severityMilli: 40000,
          enforcementPolicyId: 'law-v1',
        });
        assertEqual(norm.ok, true);
        const missing = evaluateNormViolation(w, {
          groupId: group.id, ruleId: 'no-litter', actorId: 'npc_000002', evidenceEventIds: [],
        });
        assertEqual(missing.ok, false);
        assertEqual(missing.reason, 'NORM_NOT_FOUND_OR_REPEALED');
        const evidence = w.getState().eventLog.at(-1).id;
        const violation = evaluateNormViolation(w, {
          groupId: group.id, ruleId: 'no-theft', actorId: 'npc_000002', evidenceEventIds: [evidence],
        });
        assertEqual(violation.ok, true);
        assertEqual(violation.violation.severityMilli, 40000);
        assertEqual(violation.violation.status, 'recorded');
        assertEqual((w.getState().normViolations ?? []).length, 1);
      },
    },
    {
      name: 'B10 §84.3 dukungan klaim hanya dari bukti; tanpa bukti ditolak',
      run() {
        const { w, group } = managerWithGroup('b10-gov-claim', 1216);
        const opened = openPoliticalClaim(w, {
          groupId: group.id, claimType: 'leadership', targetRef: 'npc_000002', supportMilli: 10000,
        });
        assertEqual(opened.ok, true);
        assertThrows(() => updatePoliticalClaimSupport(w, opened.claim.id, {
          supportMilli: 90000, evidenceEventIds: [],
        }), 'EVIDENCE_REQUIRED');
        const evidence = w.getState().eventLog.at(-1).id;
        const updated = updatePoliticalClaimSupport(w, opened.claim.id, {
          supportMilli: 90000, evidenceEventIds: [evidence],
        });
        assertEqual(updated.ok, true);
        assertEqual(findPoliticalClaim(w.getState(), opened.claim.id).supportMilli, 90000);
        assertThrows(() => updatePoliticalClaimSupport(w, opened.claim.id, {
          supportMilli: 1, evidenceEventIds: ['evt_palsu'],
        }), 'EVIDENCE_NOT_FOUND');
      },
    },
    {
      name: 'B10 §84.3 krisis kepemimpinan kosong tercatat + replay; grup berleader tanpa trigger = tanpa krisis',
      run() {
        const { w, group } = managerWithGroup('b10-gov-crisis', 1217, null);
        assertEqual(findGroup(w.getState(), group.id).leaderId, null);
        const before = w.snapshot();
        const crisis = evaluatePoliticalCrisis(w, group.id, {});
        assertEqual(crisis.ok, true);
        assertEqual(crisis.crises.length, 1);
        assertEqual(crisis.crises[0].ruleId, 'LEADERSHIP_VACANT');
        const replay = replayEvents(before, crisis.events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        const other = managerWithGroup('b10-gov-nocrisis', 1218);
        const none = evaluatePoliticalCrisis(other.w, other.group.id, {});
        assertEqual(none.crises.length, 0);
        assertEqual(none.events.length, 0);
      },
    },
  ];
}
