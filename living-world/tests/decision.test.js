// Suite B7b Decision (§81.3–81.4): aritmetika bobot OD-04 vektor
// dikenal, komponen positif hilang = 0, penalti hilang tanpa
// notApplicable → EVALUATION_INPUT_MISSING, hard rejection selalu
// menang, cap 32 sebelum scoring, tie-break stabil persis §81.4,
// recordDecisions + replay persis.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { generatePopulation } from '../character/character-simulation.js';
import { upsertGoals } from '../cognition/goal.js';
import {
  createCandidateId,
  createDecisionId,
  DECISION_SCORE_WEIGHTS,
  evaluateActionCandidates,
  findDecisionRecord,
  recordDecisions,
  scoreCandidate,
  validateDecisionRecord,
} from '../cognition/decision.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

const ZERO_PENALTIES = { risk: 0, timeCost: 0, resourceCost: 0 };

function candidate(over = {}) {
  return {
    candidateId: 'cand_tes001',
    ownerId: 'npc_000001',
    goalId: 'goal_tes001',
    actionId: 'act-tes',
    targetRef: null,
    definitionPriorityMilli: 50000,
    components: {},
    penalties: { ...ZERO_PENALTIES },
    ...over,
  };
}

function makeGoal(over = {}) {
  return {
    id: 'goal_tes001', ownerId: 'npc_000001', goalType: 'eat', targetRef: 'target-food',
    status: 'active', priorityMilli: 60000, urgencyMilli: 70000, createdTick: 0,
    deadlineTick: null, parentGoalId: null, progressMilli: 0, sourceRefs: [],
    policyVersion: 'tes-v1',
    ...over,
  };
}

function readView(over = {}) {
  return {
    characters: [
      {
        identity: { id: 'npc_000001' },
        capabilities: [{ capabilityId: 'cook', category: 'craft', value: 10 }],
        lifecycle: { status: 'active' },
      },
      { identity: { id: 'npc_000002' }, capabilities: [], lifecycle: { status: 'active' } },
    ],
    lifeStatesV2: [{ characterId: 'npc_000001', status: 'active', needs: {} }],
    goals: [makeGoal()],
    currentTime: { tick: 100 },
    ...over,
  };
}

function actionSummary(over = {}) {
  return {
    actionId: 'act-tes',
    definitionPriorityMilli: 50000,
    components: () => ({}),
    penalties: () => ({ ...ZERO_PENALTIES }),
    ...over,
  };
}

export function getDecisionTests() {
  return [
    {
      name: 'B7b §81.4 vektor bobot OD-04 dikenal: positif 56250, penalti 32500, skor 23750',
      run() {
        assertDeepEqual(DECISION_SCORE_WEIGHTS.positive, {
          needUrgency: 25, goalPriorityUrgency: 20, motivationAlignment: 15,
          personalityFit: 10, emotionAlignment: 5, knowledgeConfidence: 5,
        });
        const scored = scoreCandidate(candidate({
          components: {
            needUrgency: 80000, goalPriorityUrgency: 60000, motivationAlignment: 40000,
            personalityFit: 20000, emotionAlignment: 0, knowledgeConfidence: 100000,
          },
          penalties: { risk: 50000, timeCost: 20000, resourceCost: 10000 },
        }));
        assertEqual(scored.rejected, false);
        assertEqual(scored.breakdown.positiveMilli, 56250);
        assertEqual(scored.breakdown.penaltyMilli, 32500);
        assertEqual(scored.scoreMilli, 23750);
        const perfect = scoreCandidate(candidate({
          components: {
            needUrgency: 100000, goalPriorityUrgency: 100000, motivationAlignment: 100000,
            personalityFit: 100000, emotionAlignment: 100000, knowledgeConfidence: 100000,
          },
        }));
        assertEqual(perfect.scoreMilli, 100000);
        assertEqual(perfect.breakdown.positiveMilli, 100000);
      },
    },
    {
      name: 'B7b §81.4 komponen positif hilang netral 0; bobot tidak dapat dioverride policy',
      run() {
        const scored = scoreCandidate(candidate({ components: {} }));
        assertEqual(scored.scoreMilli, 0);
        assertEqual(scored.breakdown.needUrgency, 0);
        assertEqual(scored.breakdown.positiveMilli, 0);
        const withPolicy = scoreCandidate(candidate({
          components: { needUrgency: 80000 },
        }), null, { policyVersion: 'custom-v9', weights: { needUrgency: 999 } });
        assertEqual(withPolicy.breakdown.positiveMilli, 25000,
          '25*80000/80 = 25000 persis, bobot pemanggil diabaikan');
        assertEqual(withPolicy.policyVersion, 'custom-v9', 'policy hanya label versi');
      },
    },
    {
      name: 'B7b §81.4 penalti hilang tanpa notApplicable → EVALUATION_INPUT_MISSING',
      run() {
        const missing = scoreCandidate(candidate({
          components: { needUrgency: 100000 },
          penalties: { risk: 0, timeCost: 0 },
        }));
        assertEqual(missing.rejected, true);
        assertDeepEqual(missing.rejectionReasons, ['EVALUATION_INPUT_MISSING']);
        const marked = scoreCandidate(candidate({
          components: { needUrgency: 100000 },
          penalties: { notApplicable: { risk: true, timeCost: true, resourceCost: true } },
        }));
        assertEqual(marked.rejected, false);
        assertEqual(marked.scoreMilli, 31250, 'floor(25*100000/80) = 31250');
      },
    },
    {
      name: 'B7b §81.3 hard rejection tidak dapat dikalahkan skor sempurna',
      run() {
        const scored = scoreCandidate(candidate({
          components: {
            needUrgency: 100000, goalPriorityUrgency: 100000, motivationAlignment: 100000,
            personalityFit: 100000, emotionAlignment: 100000, knowledgeConfidence: 100000,
          },
          hardRejectionReasons: ['PERMISSION_DENIED'],
        }));
        assertEqual(scored.rejected, true);
        assertDeepEqual(scored.rejectionReasons, ['PERMISSION_DENIED']);
        assertThrows(() => scoreCandidate(candidate({
          components: { needUrgency: 100001 },
        })), '0..100000');
        assertThrows(() => scoreCandidate(candidate({
          penalties: { risk: -1, timeCost: 0, resourceCost: 0 },
        })), '0..100000');
      },
    },
    {
      name: 'B7b §81.3 evaluasi: ability absen & aktor incapacitated hard-reject generik',
      run() {
        const view = readView();
        const actions = [
          actionSummary({ actionId: 'fly', requiredAbility: 'fly' }),
          actionSummary({ actionId: 'cook-meal', requiredAbility: 'cook' }),
        ];
        const evaluated = evaluateActionCandidates('npc_000001', ['goal_tes001'], view, { actions });
        assertEqual(evaluated.candidates.length, 1);
        assertEqual(evaluated.candidates[0].actionId, 'cook-meal');
        assertEqual(evaluated.rejected.length, 1);
        assertEqual(evaluated.rejected[0].actionId, 'fly');
        assertDeepEqual(evaluated.rejected[0].reasons, ['ABILITY_ABSENT']);
        const downView = readView({
          lifeStatesV2: [{ characterId: 'npc_000001', status: 'incapacitated', needs: {} }],
        });
        const down = evaluateActionCandidates('npc_000001', ['goal_tes001'], downView, {
          actions: [actionSummary({ actionId: 'cook-meal', requiredAbility: 'cook' })],
        });
        assertEqual(down.candidates.length, 0);
        assertDeepEqual(down.rejected[0].reasons, ['ACTOR_NOT_ACTIVE']);
      },
    },
    {
      name: 'B7b §81.3 hook ringkasan menambah hard rejection (target tak terjangkau) & penalti hilang',
      run() {
        const view = readView();
        const unreachable = evaluateActionCandidates('npc_000001', ['goal_tes001'], view, {
          actions: [actionSummary({
            actionId: 'go-far',
            hardRejectReasons: () => ['TARGET_UNREACHABLE'],
            components: () => ({ needUrgency: 100000 }),
          })],
        });
        assertEqual(unreachable.candidates.length, 0);
        assertDeepEqual(unreachable.rejected[0].reasons, ['TARGET_UNREACHABLE']);
        const missingPenalty = evaluateActionCandidates('npc_000001', ['goal_tes001'], view, {
          actions: [actionSummary({
            actionId: 'guess-cost',
            penalties: () => ({ risk: 0, timeCost: 0 }),
          })],
        });
        assertEqual(missingPenalty.candidates.length, 0);
        assertDeepEqual(missingPenalty.rejected[0].reasons, ['EVALUATION_INPUT_MISSING']);
      },
    },
    {
      name: 'B7b §81.4 tie-break: urgency goal mengalahkan prioritas; lalu actionId menaik',
      run() {
        const urgentGoal = makeGoal({ id: 'goal_urgent', urgencyMilli: 90000, priorityMilli: 10000 });
        const priorityGoal = makeGoal({ id: 'goal_prioritas', urgencyMilli: 80000, priorityMilli: 99000 });
        const view = readView({ goals: [urgentGoal, priorityGoal] });
        const byGoal = evaluateActionCandidates('npc_000001',
          ['goal_prioritas', 'goal_urgent'], view, {
            actions: [actionSummary({ actionId: 'act-same' })],
          });
        assertEqual(byGoal.candidates.length, 2);
        assertEqual(byGoal.candidates[0].goalId, 'goal_urgent', 'urgency 90000 menang atas prioritas 99000');
        assertEqual(byGoal.candidates[0].selected, true);
        assertEqual(byGoal.candidates[1].selected, false);
        const byAction = evaluateActionCandidates('npc_000001', ['goal_urgent'], view, {
          actions: [
            actionSummary({ actionId: 'act-zeta' }),
            actionSummary({ actionId: 'act-alpha' }),
          ],
        });
        assertEqual(byAction.candidates[0].actionId, 'act-alpha', 'actionId leksikal naik terakhir yang menentukan');
      },
    },
    {
      name: 'B7b §81.3 cap 32 kandidat terpotong sebelum scoring mengikuti definitionPriority',
      run() {
        const actions = [];
        for (let i = 0; i < 40; i++) {
          actions.push(actionSummary({
            actionId: 'act-' + String(i).padStart(2, '0'),
            definitionPriorityMilli: 100000 - i * 1000,
          }));
        }
        const evaluated = evaluateActionCandidates('npc_000001', ['goal_tes001'], readView(), { actions });
        assertEqual(evaluated.diagnostics.totalConsidered, 40);
        assertEqual(evaluated.candidates.length, 32);
        assertEqual(evaluated.diagnostics.cappedOut.length, 8);
        assert(evaluated.diagnostics.cappedOut.some(c => c.actionId === 'act-39'),
          'prioritas terendah terpotong');
        assertEqual(evaluated.candidates[0].actionId, 'act-00');
        assertEqual(evaluated.candidates[0].selected, true);
        const other = evaluateActionCandidates('npc_000001', ['goal_tes001'], readView(), { actions });
        assertDeepEqual(other.candidates.map(c => c.candidateId),
          evaluated.candidates.map(c => c.candidateId), 'urutan stabil antar-evaluasi');
      },
    },
    {
      name: 'B7b §81.3 goal non-aktif/asing dilewati dengan diagnostik, bukan kandidat',
      run() {
        const suspended = makeGoal({ id: 'goal_susp', status: 'suspended' });
        const foreign = makeGoal({ id: 'goal_asing', ownerId: 'npc_000002' });
        const view = readView({ goals: [makeGoal(), suspended, foreign] });
        const evaluated = evaluateActionCandidates('npc_000001',
          ['goal_susp', 'goal_asing', 'goal_hilang', 'goal_tes001'], view, {
            actions: [actionSummary()],
          });
        assertEqual(evaluated.candidates.length, 1);
        assertDeepEqual(evaluated.diagnostics.skippedGoals, [
          { goalId: 'goal_susp', reason: 'GOAL_NOT_ACTIVE' },
          { goalId: 'goal_asing', reason: 'GOAL_UNKNOWN_OR_FOREIGN' },
          { goalId: 'goal_hilang', reason: 'GOAL_UNKNOWN_OR_FOREIGN' },
        ]);
      },
    },
    {
      name: 'B7b §81.6 recordDecisions: satu selected, replay persis, ID deterministik',
      run() {
        const w = new WorldManager({ worldId: 'b7b-decision-village', seed: 5150 });
        generatePopulation(w, 2);
        upsertGoals(w, 'npc_000001', {
          rules: [{
            ruleId: 'eat-food', requiredNeedBands: [], requiredMotiveTypes: [],
            requiredBeliefPredicates: [], goalType: 'eat',
            targetSelector: { kind: 'fixed', value: 'target-food' },
            basePriorityMilli: 60000, baseUrgencyMilli: 70000,
            deadlineFormula: { kind: 'none' }, cooldownTicks: 0,
            maxActivePerOwner: 3, updateMode: 'refresh-urgency', policyVersion: 'tes-v1',
          }],
        });
        const goalId = w.getState().goals[0].id;
        const before = w.snapshot();
        const evaluation = evaluateActionCandidates('npc_000001', [goalId], w.getState(), {
          actions: [
            actionSummary({ actionId: 'act-low', definitionPriorityMilli: 40000 }),
            actionSummary({
              actionId: 'act-high', definitionPriorityMilli: 60000,
              components: () => ({ needUrgency: 100000 }),
            }),
          ],
        });
        assertEqual(evaluation.candidates[0].actionId, 'act-high',
          'skor 31250 (act-high) mengalahkan skor 0 — skor menentukan urutan terpilih');
        assertEqual(evaluation.candidates[0].selected, true);
        const recorded = recordDecisions(w, evaluation);
        assertEqual(recorded.ok, true, JSON.stringify(recorded.result ?? ''));
        assertDeepEqual(recorded.events.map(e => e.type), ['DECISION_RECORDED', 'DECISION_RECORDED']);
        const records = w.getState().decisionRecords;
        assertEqual(records.filter(r => r.selected).length, 1);
        for (const record of records) assert(validateDecisionRecord(record).valid);
        const chosen = records.find(r => r.selected);
        assertEqual(chosen.id, createDecisionId('npc_000001', chosen.candidateId, chosen.tick));
        assertEqual(chosen.candidateId,
          createCandidateId('npc_000001', goalId, 'act-high', null, chosen.tick));
        assertEqual(findDecisionRecord(w.getState(), chosen.id).selected, true);
        const replay = replayEvents(before, recorded.events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      },
    },
  ];
}
