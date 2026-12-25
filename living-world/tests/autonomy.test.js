// Suite B7b Autonomy (§81.2–81.6): siklus kognisi penuh deterministik
// (sweep → goal → evaluasi → keputusan → rencana), cooldown 15 tick,
// dua NPC dengan belief berbeda memilih aksi berbeda, sweep deadline
// berjalan walau siklus ter-cooldown, replay persis, determinisme
// antar-manajer identik.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { generatePopulation } from '../character/character-simulation.js';
import { ingestObservation } from '../perception/perception-engine.js';
import { findGoal } from '../cognition/goal.js';
import { getLastDecisionTick, runCognitionCycle } from '../cognition/autonomy.js';
import { assert, assertDeepEqual, assertEqual } from './assert.js';

const ZERO_PENALTIES = { risk: 0, timeCost: 0, resourceCost: 0 };

function eatRule(over = {}) {
  return {
    ruleId: 'eat-food', requiredNeedBands: [], requiredMotiveTypes: [],
    requiredBeliefPredicates: [], goalType: 'eat',
    targetSelector: { kind: 'fixed', value: 'target-food' },
    basePriorityMilli: 60000, baseUrgencyMilli: 70000,
    deadlineFormula: { kind: 'none' }, cooldownTicks: 0,
    maxActivePerOwner: 3, updateMode: 'refresh-urgency', policyVersion: 'tes-v1',
    ...over,
  };
}

function eatActions() {
  return [{
    actionId: 'eat-food',
    definitionPriorityMilli: 50000,
    components: () => ({ needUrgency: 80000 }),
    penalties: () => ({ ...ZERO_PENALTIES }),
  }];
}

const PLANNER_ACTIONS = [
  {
    actionId: 'buy-food', preconditionIds: [], effectIds: ['has-food'],
    expectedDurationTicks: 10, costMilli: 1000, targetRef: null,
  },
  {
    actionId: 'cook-food', preconditionIds: ['has-food'], effectIds: ['fed'],
    expectedDurationTicks: 10, costMilli: 1000, targetRef: null,
  },
];

function managerWithBeliefs(worldId, seed) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 2);
  ingestObservation(w, {
    observerId: 'npc_000001', observedEntityId: 'npc_000002',
    predicate: 'food-safe', value: 'yes', modality: 'visual', reliabilityMilli: 90000,
  });
  return w;
}

function beliefAwareActions() {
  const believesSafe = readView => (Array.isArray(readView.beliefs) ? readView.beliefs : [])
    .some(b => b && b.ownerId === 'npc_000001' && b.status === 'active' && b.predicate === 'food-safe');
  return [
    {
      actionId: 'trust-food',
      definitionPriorityMilli: 50000,
      components: readView => ({ knowledgeConfidence: believesSafe(readView) ? 100000 : 0 }),
      penalties: () => ({ ...ZERO_PENALTIES }),
    },
    {
      actionId: 'other-plan',
      definitionPriorityMilli: 50000,
      components: () => ({ knowledgeConfidence: 40000 }),
      penalties: () => ({ ...ZERO_PENALTIES }),
    },
  ];
}

export function getAutonomyTests() {
  return [
    {
      name: 'B7b §81.6 siklus penuh: goal dibuat, keputusan direkam (satu selected), replay persis',
      run() {
        const w = new WorldManager({ worldId: 'b7b-autonomy-village', seed: 7070 });
        generatePopulation(w, 2);
        const before = w.snapshot();
        const summary = runCognitionCycle(w, 'npc_000001', {
          rules: [eatRule()], actions: eatActions(),
        });
        assertEqual(summary.ok, true, JSON.stringify(summary.stage ?? ''));
        assertEqual(summary.goalsCreated, 1);
        assertEqual(summary.decisionsRecorded, 1);
        assertEqual(summary.evaluation.candidates[0].actionId, 'eat-food');
        assertEqual(summary.evaluation.candidates[0].selected, true);
        assertEqual(summary.evaluation.candidates[0].scoreMilli, 25000);
        assertDeepEqual(summary.events.map(e => e.type), ['GOAL_CREATED', 'DECISION_RECORDED']);
        const replay = replayEvents(before, summary.events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        assertEqual(getLastDecisionTick(w.getState(), 'npc_000001'), 0);
      },
    },
    {
      name: 'B7b §81.5 cooldown evaluasi 15 tick: siklus kedua dilewati, sesudah 15 tick berjalan lagi',
      run() {
        const w = new WorldManager({ worldId: 'b7b-autonomy-cooldown', seed: 7071 });
        generatePopulation(w, 2);
        const first = runCognitionCycle(w, 'npc_000001', {
          rules: [eatRule()], actions: eatActions(),
        });
        assertEqual(first.ok, true);
        const second = runCognitionCycle(w, 'npc_000001', {
          rules: [eatRule()], actions: eatActions(),
        });
        assertEqual(second.skipped, 'cooldown');
        assertEqual(second.nextEvaluationTick, 15);
        assertEqual(second.decisionsRecorded, 0);
        assertEqual(second.events.length, 0);
        w.advanceMinutes(15);
        const third = runCognitionCycle(w, 'npc_000001', {
          rules: [eatRule()], actions: eatActions(),
        });
        assertEqual(third.ok, true);
        assertEqual(third.goalsUpdated, 1);
        assertEqual(third.decisionsRecorded, 1);
        assertEqual(getLastDecisionTick(w.getState(), 'npc_000001'), 15);
      },
    },
    {
      name: 'B7b §81.6 dua NPC dengan belief berbeda menghasilkan pilihan aksi berbeda',
      run() {
        const w = managerWithBeliefs('b7b-autonomy-belief', 7072);
        // npc_000001 percaya food-safe; npc_000002 tidak punya belief itu.
        const believerActions = beliefAwareActions();
        const first = runCognitionCycle(w, 'npc_000001', {
          rules: [eatRule()], actions: believerActions,
        });
        assertEqual(first.ok, true, JSON.stringify(first.stage ?? ''));
        assertEqual(first.evaluation.candidates.find(c => c.selected).actionId, 'trust-food',
          'knowledgeConfidence 100000 dari belief mengalahkan 40000');
        const skepticActions = beliefAwareActions().map(summary => ({
          ...summary,
          components: readView => {
            const believes = (Array.isArray(readView.beliefs) ? readView.beliefs : [])
              .some(b => b && b.ownerId === 'npc_000002' && b.status === 'active'
                && b.predicate === 'food-safe');
            return { knowledgeConfidence: believes ? 100000 : 0 };
          },
        }));
        // other-plan pada actions skeptis tetap 40000 lewat komponen aslinya;
        // trust-food bagi npc_000002 = 0 karena tak ada belief food-safe.
        const skeptic = runCognitionCycle(w, 'npc_000002', {
          rules: [eatRule()], actions: skepticActions,
        });
        assertEqual(skeptic.ok, true, JSON.stringify(skeptic.stage ?? ''));
        assertEqual(skeptic.evaluation.candidates.find(c => c.selected).actionId, 'other-plan');
      },
    },
    {
      name: 'B7b §81.5 integrasi planner: siklus membuat rencana kandidat terpilih; siklus berikut melewatkan plan duplikat',
      run() {
        const w = new WorldManager({ worldId: 'b7b-autonomy-plan', seed: 7073 });
        generatePopulation(w, 2);
        const summary = runCognitionCycle(w, 'npc_000001', {
          rules: [eatRule()], actions: eatActions(),
          plannerActions: PLANNER_ACTIONS, goalEffectId: 'fed', facts: [],
        });
        assertEqual(summary.ok, true, JSON.stringify(summary.stage ?? ''));
        assertEqual(summary.plan.ok, true, JSON.stringify(summary.plan.error ?? ''));
        assertEqual(summary.plan.plan.status, 'proposed');
        assertDeepEqual(summary.plan.steps.map(s => s.actionId), ['buy-food', 'cook-food']);
        assert(summary.events.some(e => e.type === 'PLAN_CREATED'));
        w.advanceMinutes(15);
        const second = runCognitionCycle(w, 'npc_000001', {
          rules: [eatRule()], actions: eatActions(),
          plannerActions: PLANNER_ACTIONS, goalEffectId: 'fed', facts: [],
        });
        assertEqual(second.ok, true);
        assertEqual(second.plan, null);
        assertEqual(second.planSkippedReason, 'PLAN_ALREADY_EXISTS');
        assertEqual((w.getState().plans ?? []).length, 1);
      },
    },
    {
      name: 'B7b §81.2 sweep deadline berjalan di awal siklus walau evaluasi ter-cooldown',
      run() {
        const w = new WorldManager({ worldId: 'b7b-autonomy-deadline', seed: 7074 });
        generatePopulation(w, 2);
        const summary = runCognitionCycle(w, 'npc_000001', {
          rules: [eatRule({ deadlineFormula: { kind: 'afterTicks', ticks: 10 } })],
          actions: eatActions(),
        });
        assertEqual(summary.ok, true);
        const goalId = w.getState().goals[0].id;
        w.advanceMinutes(10);
        const cooled = runCognitionCycle(w, 'npc_000001', {
          rules: [eatRule()], actions: eatActions(),
        });
        assertEqual(cooled.skipped, 'cooldown');
        assertDeepEqual(cooled.deadlineFailures, [goalId]);
        assertEqual(findGoal(w.getState(), goalId).status, 'failed');
      },
    },
    {
      name: 'B7b §81.6 determinisme: dua manajer identik seed & input menghasilkan hash akhir sama',
      run() {
        const runOnce = (worldId, seed) => {
          const w = new WorldManager({ worldId, seed });
          generatePopulation(w, 2);
          const summary = runCognitionCycle(w, 'npc_000001', {
            rules: [eatRule()], actions: eatActions(),
            plannerActions: PLANNER_ACTIONS, goalEffectId: 'fed', facts: [],
          });
          assertEqual(summary.ok, true);
          return w.hash();
        };
        // Input identik persis (termasuk worldId yang memang bagian state).
        assertEqual(runOnce('b7b-autonomy-det', 7075), runOnce('b7b-autonomy-det', 7075));
      },
    },
  ];
}
