// Suite B11 Conflict & Crime (§87): transisi proposed→active→
// paused/resolved & proposed→aborted; resolved/aborted terminal;
// surrender menyelesaikan tanpa "combat"; crime adalah klaim
// alleged bukan fakta; participant order stabil; replay persis.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { generatePopulation } from '../character/character-simulation.js';
import {
  abortConflict,
  activateConflict,
  dismissCrime,
  findConflictCase,
  pauseConflict,
  proposeConflict,
  recordCrime,
  resolveConflict,
  submitConflictIntent,
  validateConflictCase,
  validateConflictParticipant,
  validateConflictResolution,
  validateCrime,
  validateCrimeRecord,
} from '../conflict/conflict.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function managerWithPopulation(worldId = 'b11-conflict-village', seed = 2101) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 3);
  return w;
}

function proposeDispute(w, overrides = {}) {
  const proposed = proposeConflict(w, {
    conflictType: 'dispute',
    participantIds: ['npc_000002', 'npc_000001', 'npc_000003'],
    initiatorId: 'npc_000001',
    targetRef: 'npc_000002',
    ...overrides,
  });
  assertEqual(proposed.ok, true, JSON.stringify(proposed.reason ?? ''));
  return proposed;
}

export function getConflictTests() {
  return [
    {
      name: 'B11 §87.2 validasi tertutup case/participant/resolution/crime',
      run() {
        const w = managerWithPopulation('b11-conflict-validation', 2100);
        const { case: conflictCase } = proposeDispute(w);
        assert(validateConflictCase(conflictCase).valid);
        assert(!validateConflictCase({ ...conflictCase, status: 'running' }).valid);
        assert(!validateConflictCase({
          ...conflictCase, participantIds: ['npc_000002', 'npc_000001', 'npc_000003'],
        }).valid, 'participantIds wajib terurut');
        assert(validateConflictParticipant({
          conflictId: 'c1', entityId: 'npc_000001', sideId: 'npc_000001',
          intent: 'negotiate', status: 'negotiating',
        }).valid);
        assert(!validateConflictParticipant({
          conflictId: 'c1', entityId: 'npc_000001', sideId: 's', intent: 'attack', status: 'x',
        }).valid);
        assert(validateConflictResolution({
          id: 'r1', conflictId: 'c1', outcomeCode: 'settled',
          participantOutcomes: [{ entityId: 'npc_000001', outcomeCode: 'settled' }],
          evidenceEventIds: [], tick: 0,
        }).valid);
        assert(validateCrimeRecord({
          id: 'cr1', actorId: 'npc_000001', actType: 'theft', victimRef: 'npc_000002',
          tick: 0, evidenceIds: [], lawId: null, status: 'alleged',
        }).valid);
        assert(!validateCrimeRecord({
          id: 'cr1', actorId: 'npc_000001', actType: 'theft', victimRef: null,
          tick: 0, evidenceIds: [], lawId: null, status: 'validated',
        }).valid, 'validated wajib lawId');
      },
    },
    {
      name: 'B11 §87.3 propose: peserta terurut entityId; otoritas ditolak tanpa event; peserta asing throw',
      run() {
        const w = managerWithPopulation('b11-conflict-propose', 2102);
        const denied = proposeConflict(w, {
          conflictType: 'dispute', participantIds: ['npc_000001', 'npc_000002'],
          initiatorId: 'npc_000001', targetRef: null,
        }, { authorize: () => false });
        assertEqual(denied.ok, false);
        assertEqual(denied.reason, 'UNAUTHORIZED');
        assertEqual((w.getState().conflictCases ?? []).length, 0);
        assertThrows(() => proposeConflict(w, {
          conflictType: 'dispute', participantIds: ['npc_000001', 'hantu'],
          initiatorId: 'npc_000001', targetRef: null,
        }), 'CHARACTER_NOT_FOUND');
        const proposed = proposeDispute(w);
        assertDeepEqual(proposed.case.participantIds, ['npc_000001', 'npc_000002', 'npc_000003']);
        assertEqual(proposed.case.status, 'proposed');
      },
    },
    {
      name: 'B11 §87.3 surrender menyelesaikan tanpa combat; resolved terminal; replay persis',
      run() {
        const w = managerWithPopulation('b11-conflict-surrender', 2103);
        const before = w.snapshot();
        const proposed = proposeDispute(w);
        const activated = activateConflict(w, proposed.case.id);
        assertEqual(activated.ok, true);
        const outsider = submitConflictIntent(w, proposed.case.id, 'npc_000099', 'negotiate');
        assertEqual(outsider.ok, false);
        assertEqual(outsider.reason, 'NOT_PARTICIPANT');
        const s1 = submitConflictIntent(w, proposed.case.id, 'npc_000002', 'surrender');
        assertEqual(s1.ok, true);
        assertEqual(s1.participant.status, 'surrendered');
        submitConflictIntent(w, proposed.case.id, 'npc_000001', 'negotiate');
        submitConflictIntent(w, proposed.case.id, 'npc_000003', 'defend');
        const resolved = resolveConflict(w, proposed.case.id, {
          outcomeCode: 'surrendered', policyId: 'surrender',
        });
        assertEqual(resolved.ok, true, JSON.stringify(resolved.reason ?? ''));
        assertEqual(resolved.case.status, 'resolved');
        assertEqual(resolved.resolution.participantOutcomes
          .find(o => o.entityId === 'npc_000002').outcomeCode, 'surrendered');
        const reopened = activateConflict(w, proposed.case.id);
        assertEqual(reopened.ok, false);
        assertEqual(reopened.reason, 'CONFLICT_NOT_ACTIVATABLE');
        const intentAfter = submitConflictIntent(w, proposed.case.id, 'npc_000001', 'withdraw');
        assertEqual(intentAfter.ok, false);
        assertEqual(intentAfter.reason, 'CONFLICT_NOT_OPEN');
        const replay = replayEvents(before, w.getState().eventLog.filter(e => [
          'CONFLICT_PROPOSED', 'CONFLICT_OPENED', 'CONFLICT_INTENT_RECORDED', 'CONFLICT_RESOLVED',
        ].includes(e.type)), { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      },
    },
    {
      name: 'B11 §87.3 pause wajib interruptionId; resolve dari paused via negotiate; abort hanya proposed',
      run() {
        const w = managerWithPopulation('b11-conflict-pause', 2104);
        const proposed = proposeDispute(w);
        activateConflict(w, proposed.case.id);
        assertThrows(() => pauseConflict(w, proposed.case.id, {}), 'INTERRUPTION_REQUIRED');
        const paused = pauseConflict(w, proposed.case.id, { interruptionId: 'interrupt_1' });
        assertEqual(paused.ok, true);
        assertEqual(paused.case.status, 'paused');
        for (const pid of ['npc_000001', 'npc_000002', 'npc_000003']) {
          submitConflictIntent(w, proposed.case.id, pid, 'negotiate');
        }
        const resolved = resolveConflict(w, proposed.case.id, {
          outcomeCode: 'settled-negotiated', policyId: 'negotiate',
        });
        assertEqual(resolved.ok, true, JSON.stringify(resolved.reason ?? ''));
        assertEqual(findConflictCase(w.getState(), proposed.case.id).status, 'resolved');

        const second = proposeDispute(w, { id: 'conflict_kedua' });
        const aborted = abortConflict(w, second.case.id);
        assertEqual(aborted.ok, true);
        assertEqual(aborted.case.status, 'aborted');
        const abortActive = abortConflict(w, proposed.case.id);
        assertEqual(abortActive.ok, false, 'resolved tidak dapat di-abort');
      },
    },
    {
      name: 'B11 §87.3 policy precondition gagal → POLICY_REJECTED tanpa mutasi; policy asing & bukti asing throw',
      run() {
        const w = managerWithPopulation('b11-conflict-policy', 2105);
        const proposed = proposeDispute(w);
        activateConflict(w, proposed.case.id);
        submitConflictIntent(w, proposed.case.id, 'npc_000001', 'withdraw');
        const hash = w.hash();
        const rejected = resolveConflict(w, proposed.case.id, {
          outcomeCode: 'withdrawn', policyId: 'withdraw',
        });
        assertEqual(rejected.ok, false);
        assertEqual(rejected.reason, 'POLICY_REJECTED', 'belum semua peserta withdraw');
        assertEqual(w.hash(), hash);
        assertThrows(() => resolveConflict(w, proposed.case.id, {
          outcomeCode: 'x', policyId: 'tidak-ada',
        }), 'POLICY_NOT_FOUND');
        assertThrows(() => resolveConflict(w, proposed.case.id, {
          outcomeCode: 'sanctioned', policyId: 'reputation-sanction', evidenceEventIds: ['evt_hantu'],
        }), 'EVIDENCE_NOT_FOUND');
      },
    },
    {
      name: 'B11 §87.4 crime adalah klaim alleged bukan fakta; validasi butuh lawId+otoritas; dismiss terminal',
      run() {
        const w = managerWithPopulation('b11-crime-claim', 2106);
        const recorded = recordCrime(w, {
          actorId: 'npc_000002', actType: 'theft', victimRef: 'npc_000001', evidenceIds: [],
        });
        assertEqual(recorded.ok, true);
        assertEqual(recorded.crime.status, 'alleged', 'rekaman awal bukan vonis/fakta');
        assertThrows(() => recordCrime(w, {
          actorId: 'npc_000002', actType: 'theft', evidenceIds: ['evt_hantu'],
        }), 'EVIDENCE_NOT_FOUND');
        const denied = validateCrime(w, recorded.crime.id, { lawId: 'law_theft' }, { authorize: () => false });
        assertEqual(denied.ok, false);
        assertEqual(denied.reason, 'UNAUTHORIZED');
        const validated = validateCrime(w, recorded.crime.id, { lawId: 'law_theft' });
        assertEqual(validated.ok, true);
        assertEqual(validated.crime.status, 'validated');
        assertEqual(validated.crime.lawId, 'law_theft');
        const dismissed = dismissCrime(w, recorded.crime.id);
        assertEqual(dismissed.ok, true);
        assertEqual(dismissed.crime.status, 'dismissed');
        const revalidate = validateCrime(w, recorded.crime.id, { lawId: 'law_theft' });
        assertEqual(revalidate.ok, false);
        assertEqual(revalidate.reason, 'CRIME_NOT_ALLEGED');
      },
    },
  ];
}
