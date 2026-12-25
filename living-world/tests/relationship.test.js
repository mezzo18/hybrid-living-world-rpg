// Suite B10 Relationship (§84.1–84.2): validasi tertutup, arah
// A→B ≠ B→A, clamp skor, bukti wajib ada di eventLog, cooldown
// aturan, updateRelationship berbasis bukti, replay persis.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { generatePopulation } from '../character/character-simulation.js';
import {
  createRelationshipId,
  getRelationship,
  recordInteractionOutcome,
  updateRelationship,
  validateInteractionRule,
  validateRelationship,
} from '../society/relationship.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function rule(over = {}) {
  return {
    ruleId: 'helped', deltas: { trustMilli: 10000, familiarityMilli: 5000 },
    cooldownTicks: 0, policyVersion: 'tes-v1', ...over,
  };
}

function manager(worldId = 'b10-rel-village', seed = 1010) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 2);
  return w;
}
function firstEventId(w) {
  return w.getState().eventLog[0].id;
}

export function getRelationshipTests() {
  return [
    {
      name: 'B10 §84.1 validasi Relationship & InteractionRule tertutup',
      run() {
        const rel = {
          id: createRelationshipId('npc_000001', 'npc_000002'),
          fromCharacterId: 'npc_000001', toCharacterId: 'npc_000002',
          familiarityMilli: 0, trustMilli: 0, affinityMilli: 0,
          obligationMilli: 0, fearMilli: 0, status: 'active',
          lastInteractionTick: 0, evidenceEventIds: [], policyVersion: 'tes-v1',
        };
        assert(validateRelationship(rel).valid);
        assert(!validateRelationship({ ...rel, trustMilli: 100001 }).valid);
        assert(!validateRelationship({ ...rel, toCharacterId: 'npc_000001' }).valid, 'relasi diri sendiri invalid');
        assert(validateInteractionRule(rule()).valid);
        assert(!validateInteractionRule(rule({ deltas: { bogusMilli: 1 } })).valid);
        assert(!validateInteractionRule(rule({ deltas: { trustMilli: 100001 } })).valid);
      },
    },
    {
      name: 'B10 §84.1 terarah: A→B tercipta, B→A tetap null; replay persis',
      run() {
        const w = manager();
        const evidence = firstEventId(w);
        const before = w.snapshot();
        const result = recordInteractionOutcome(w, {
          fromCharacterId: 'npc_000001', toCharacterId: 'npc_000002',
          rule: rule(), evidenceEventIds: [evidence],
        });
        assertEqual(result.ok, true, JSON.stringify(result.reason ?? ''));
        assertEqual(result.created, true);
        assertEqual(result.relationship.trustMilli, 10000);
        assertEqual(result.relationship.familiarityMilli, 5000);
        assertEqual(getRelationship(w.getState(), 'npc_000002', 'npc_000001'), null,
          'arah sebaliknya tidak terimplikasikan');
        const replay = replayEvents(before, result.events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      },
    },
    {
      name: 'B10 §84.1 skor clamp 0..100000 pada delta berulang',
      run() {
        const w = manager('b10-rel-clamp', 1011);
        const evidence = [firstEventId(w)];
        const big = rule({ deltas: { trustMilli: 100000 } });
        recordInteractionOutcome(w, {
          fromCharacterId: 'npc_000001', toCharacterId: 'npc_000002', rule: big, evidenceEventIds: evidence,
        });
        const again = recordInteractionOutcome(w, {
          fromCharacterId: 'npc_000001', toCharacterId: 'npc_000002', rule: big, evidenceEventIds: evidence,
        });
        assertEqual(again.relationship.trustMilli, 100000, 'clamp di 100000');
        const down = recordInteractionOutcome(w, {
          fromCharacterId: 'npc_000001', toCharacterId: 'npc_000002',
          rule: rule({ deltas: { trustMilli: -100000 } }), evidenceEventIds: evidence,
        });
        assertEqual(down.relationship.trustMilli, 0, 'clamp di 0');
      },
    },
    {
      name: 'B10 §84.1 trust wajib provenance: evidence kosong/palsu ditolak tanpa mutasi',
      run() {
        const w = manager('b10-rel-evidence', 1012);
        const hash = w.hash();
        assertThrows(() => recordInteractionOutcome(w, {
          fromCharacterId: 'npc_000001', toCharacterId: 'npc_000002',
          rule: rule(), evidenceEventIds: [],
        }), 'EVIDENCE_REQUIRED');
        assertThrows(() => recordInteractionOutcome(w, {
          fromCharacterId: 'npc_000001', toCharacterId: 'npc_000002',
          rule: rule(), evidenceEventIds: ['evt_palsu'],
        }), 'EVIDENCE_NOT_FOUND');
        assertEqual(w.hash(), hash);
        assertEqual(getRelationship(w.getState(), 'npc_000001', 'npc_000002'), null);
      },
    },
    {
      name: 'B10 §84.2 cooldown aturan per relasi: kedua dalam cooldown ditolak, sesudahnya boleh',
      run() {
        const w = manager('b10-rel-cooldown', 1013);
        const evidence = [firstEventId(w)];
        const cooling = rule({ cooldownTicks: 100 });
        const first = recordInteractionOutcome(w, {
          fromCharacterId: 'npc_000001', toCharacterId: 'npc_000002', rule: cooling, evidenceEventIds: evidence,
        });
        assertEqual(first.ok, true);
        const second = recordInteractionOutcome(w, {
          fromCharacterId: 'npc_000001', toCharacterId: 'npc_000002', rule: cooling, evidenceEventIds: evidence,
        });
        assertEqual(second.ok, false);
        assertEqual(second.reason, 'COOLDOWN');
        assertEqual(second.events.length, 0);
        w.advanceMinutes(100);
        const third = recordInteractionOutcome(w, {
          fromCharacterId: 'npc_000001', toCharacterId: 'npc_000002', rule: cooling, evidenceEventIds: evidence,
        });
        assertEqual(third.ok, true);
        assertEqual(third.relationship.trustMilli, 20000);
      },
    },
    {
      name: 'B10 §84.2 updateRelationship: status estranged berbasis bukti; tanpa relasi throw',
      run() {
        const w = manager('b10-rel-update', 1014);
        const evidence = [firstEventId(w)];
        recordInteractionOutcome(w, {
          fromCharacterId: 'npc_000001', toCharacterId: 'npc_000002', rule: rule(), evidenceEventIds: evidence,
        });
        const updated = updateRelationship(w, 'npc_000001', 'npc_000002',
          { status: 'estranged', deltas: { trustMilli: -5000 } }, { evidenceEventIds: evidence });
        assertEqual(updated.ok, true);
        assertEqual(updated.relationship.status, 'estranged');
        assertEqual(updated.relationship.trustMilli, 5000);
        assertThrows(() => updateRelationship(w, 'npc_000002', 'npc_000001',
          { status: 'estranged' }, { evidenceEventIds: evidence }), 'NOT_FOUND');
        assertDeepEqual(getRelationship(w.getState(), 'npc_000002', 'npc_000001'), null);
      },
    },
  ];
}
