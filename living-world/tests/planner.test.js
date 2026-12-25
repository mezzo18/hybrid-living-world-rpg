// Suite B7b Planner (§81.5): uniform-cost search deterministik,
// cap depth 8 / steps 16 / expansions 256 (budget habis tanpa rencana
// parsial), siklus hidup plan service + replay persis, recheck
// precondition saat eksekusi, blocked + cooldown replan 15, cap
// replan per tick, goal tidak terhapus oleh kegagalan langkah.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { generatePopulation } from '../character/character-simulation.js';
import { upsertGoals, findGoal } from '../cognition/goal.js';
import {
  activatePlan,
  advancePlan,
  applyPlanUpdatedToDraft,
  createPlan,
  findPlan,
  findPlanStep,
  PLAN_REPLAN_COOLDOWN_TICKS,
  planGoalCreation,
  replanPlan,
  startPlanStep,
  validatePlan,
  validatePlanStep,
} from '../cognition/planner.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function act(actionId, preconditionIds, effectIds, over = {}) {
  return {
    actionId, preconditionIds, effectIds,
    expectedDurationTicks: 10, costMilli: 1000, targetRef: null,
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

const CHAIN = [
  act('buy-food', [], ['has-food']),
  act('cook-food', ['has-food'], ['fed']),
];
const CHAIN_FACTS = [];

function managerWithGoal(worldId = 'b7b-planner-village', seed = 6060) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 2);
  const upserted = upsertGoals(w, 'npc_000001', {
    rules: [{
      ruleId: 'eat-food', requiredNeedBands: [], requiredMotiveTypes: [],
      requiredBeliefPredicates: [], goalType: 'eat',
      targetSelector: { kind: 'fixed', value: 'target-food' },
      basePriorityMilli: 60000, baseUrgencyMilli: 70000,
      deadlineFormula: { kind: 'none' }, cooldownTicks: 0,
      maxActivePerOwner: 3, updateMode: 'refresh-urgency', policyVersion: 'tes-v1',
    }],
  });
  assertEqual(upserted.ok, true);
  return { w, goalId: upserted.candidates[0].goal.id };
}

export function getPlannerTests() {
  return [
    {
      name: 'B7b §81.1 validasi Plan/PlanStep tertutup',
      run() {
        const generated = planGoalCreation(makeGoal(), { currentTime: { tick: 5 } }, {
          actions: CHAIN, initialFacts: CHAIN_FACTS, goalEffectId: 'fed', tick: 5,
        });
        assertEqual(generated.ok, true);
        assert(validatePlan(generated.plan).valid);
        assert(validatePlan({ ...generated.plan, liar: 1 }).valid === false);
        assert(validatePlanStep(generated.steps[0]).valid);
        assert(validatePlanStep({ ...generated.steps[0], status: 'terbang' }).valid === false);
        assert(validatePlanStep({ ...generated.steps[0], startedTick: 9, completedTick: 3 }).valid === false);
        assertDeepEqual(generated.steps.map(s => s.id),
          [generated.plan.id + '#s0', generated.plan.id + '#s1']);
      },
    },
    {
      name: 'B7b §81.5 uniform-cost: total cost terkecil menang atas jalur lebih pendek mahal',
      run() {
        const actions = [
          act('order-food', [], ['fed'], { costMilli: 3000 }),
          ...CHAIN,
        ];
        const generated = planGoalCreation(makeGoal(), { currentTime: { tick: 0 } }, {
          actions, initialFacts: [], goalEffectId: 'fed', tick: 0,
        });
        assertEqual(generated.ok, true);
        assertDeepEqual(generated.steps.map(s => s.actionId), ['buy-food', 'cook-food'],
          'biaya 2000 < order langsung 3000');
        const again = planGoalCreation(makeGoal(), { currentTime: { tick: 0 } }, {
          actions, initialFacts: [], goalEffectId: 'fed', tick: 0,
        });
        assertDeepEqual(again.plan, generated.plan, 'deterministik persis');
        assertDeepEqual(again.steps, generated.steps);
      },
    },
    {
      name: 'B7b §81.5 tanpa jalur → NO_PLAN; budget expansions kecil → PLANNER_BUDGET_EXCEEDED tanpa rencana parsial',
      run() {
        const noPath = planGoalCreation(makeGoal(), { currentTime: { tick: 0 } }, {
          actions: [act('buy-food', [], ['has-food'])],
          initialFacts: [], goalEffectId: 'fed', tick: 0,
        });
        assertEqual(noPath.ok, false);
        assertEqual(noPath.error, 'NO_PLAN');
        const exceeded = planGoalCreation(makeGoal(), { currentTime: { tick: 0 } }, {
          actions: CHAIN, initialFacts: [], goalEffectId: 'fed', tick: 0,
          budget: { maxExpansions: 1, maxDepth: 8, maxSteps: 16 },
        });
        assertEqual(exceeded.ok, false);
        assertEqual(exceeded.error, 'PLANNER_BUDGET_EXCEEDED');
        assertEqual(exceeded.plan, undefined, 'tanpa plan parsial');
      },
    },
    {
      name: 'B7b §81.5 cap depth 8: rantai 9 langkah NO_PLAN; rantai 8 langkah berhasil (16 cap tidak terlampaui)',
      run() {
        const chainOf = n => Array.from({ length: n }, (_, i) => act(
          'step-' + i, ['f' + i], ['f' + (i + 1)]));
        const tooDeep = planGoalCreation(makeGoal(), { currentTime: { tick: 0 } }, {
          actions: chainOf(9), initialFacts: ['f0'], goalEffectId: 'f9', tick: 0,
        });
        assertEqual(tooDeep.ok, false);
        assertEqual(tooDeep.error, 'NO_PLAN');
        const exact = planGoalCreation(makeGoal(), { currentTime: { tick: 0 } }, {
          actions: chainOf(8), initialFacts: ['f0'], goalEffectId: 'f8', tick: 0,
        });
        assertEqual(exact.ok, true);
        assertEqual(exact.steps.length, 8);
        const stepCapped = planGoalCreation(makeGoal(), { currentTime: { tick: 0 } }, {
          actions: chainOf(4), initialFacts: ['f0'], goalEffectId: 'f4', tick: 0,
          budget: { maxExpansions: 256, maxDepth: 8, maxSteps: 3 },
        });
        assertEqual(stepCapped.ok, false, 'maxSteps 3 menolak solusi 4 langkah');
      },
    },
    {
      name: 'B7b §81.6 createPlan service + replay persis; activate/start/advance sampai plan completed',
      run() {
        const { w, goalId } = managerWithGoal();
        const before = w.snapshot();
        const created = createPlan(w, goalId, {
          actions: CHAIN, initialFacts: [], goalEffectId: 'fed',
        });
        assertEqual(created.ok, true, JSON.stringify(created.error ?? ''));
        assertEqual(created.plan.status, 'proposed');
        assertDeepEqual(created.steps.map(s => s.actionId), ['buy-food', 'cook-food']);
        const events = [...created.events];
        const activated = activatePlan(w, created.plan.id);
        assertEqual(activated.ok, true);
        events.push(...activated.events);
        let started = startPlanStep(w, created.plan.id, { facts: [] });
        assertEqual(started.ok, true, JSON.stringify(started.result ?? ''));
        assertEqual(started.step.status, 'running');
        events.push(...started.events);
        let advanced = advancePlan(w, created.plan.id, 'completed', { facts: [] });
        assertEqual(advanced.ok, true);
        assertEqual(findPlan(w.getState(), created.plan.id).currentStepIndex, 1);
        events.push(...advanced.events);
        started = startPlanStep(w, created.plan.id, { facts: ['has-food'] });
        assertEqual(started.ok, true);
        events.push(...started.events);
        advanced = advancePlan(w, created.plan.id, 'completed', { facts: ['has-food'] });
        assertEqual(advanced.ok, true);
        events.push(...advanced.events);
        const finalPlan = findPlan(w.getState(), created.plan.id);
        assertEqual(finalPlan.status, 'completed');
        assertEqual(finalPlan.currentStepIndex, 2);
        assertEqual(findPlanStep(w.getState(), created.plan.id + '#s1').status, 'completed');
        const replay = replayEvents(before, events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      },
    },
    {
      name: 'B7b §81.5 precondition langkah hilang saat start → PLAN_BLOCKED + cooldown; goal tetap aktif',
      run() {
        const { w, goalId } = managerWithGoal('b7b-planner-blocked', 6061);
        const created = createPlan(w, goalId, {
          actions: CHAIN, initialFacts: [], goalEffectId: 'fed',
        });
        activatePlan(w, created.plan.id);
        const tick = w.getState().currentTime.tick;
        const blocked = startPlanStep(w, created.plan.id, { facts: [] });
        // Langkah pertama buy-food tak punya precondition — pakai fakta
        // yang menghilangkan precondition langkah kedua lewat advance.
        assertEqual(blocked.ok, true, 'langkah pertama tanpa precondition tetap berjalan');
        advancePlan(w, created.plan.id, 'completed', { facts: [] });
        const second = startPlanStep(w, created.plan.id, { facts: [] });
        assertEqual(second.ok, false);
        assertEqual(second.reason, 'PRECONDITION_UNMET');
        assertDeepEqual(second.events.map(e => e.type), ['PLAN_BLOCKED']);
        const plan = findPlan(w.getState(), created.plan.id);
        assertEqual(plan.status, 'blocked');
        assertEqual(plan.nextEvaluationTick, tick + PLAN_REPLAN_COOLDOWN_TICKS);
        assertEqual(findGoal(w.getState(), goalId).status, 'active', 'goal tidak terhapus');
      },
    },
    {
      name: 'B7b §81.5 langkah gagal → PLAN_STEP_FAILED & blocked; goal utuh; skipped melanjutkan',
      run() {
        const { w, goalId } = managerWithGoal('b7b-planner-failed', 6062);
        const created = createPlan(w, goalId, {
          actions: CHAIN, initialFacts: [], goalEffectId: 'fed',
        });
        activatePlan(w, created.plan.id);
        startPlanStep(w, created.plan.id, { facts: [] });
        const failed = advancePlan(w, created.plan.id, 'failed', { facts: [] });
        assertEqual(failed.ok, true);
        assertDeepEqual(failed.events.map(e => e.type), ['PLAN_STEP_FAILED']);
        assertEqual(findPlan(w.getState(), created.plan.id).status, 'blocked');
        assertEqual(findGoal(w.getState(), goalId).status, 'active');
        // skipped pada manajer lain: langkah dilompati, rencana lanjut.
        const other = managerWithGoal('b7b-planner-skipped', 6063);
        const created2 = createPlan(other.w, other.goalId, {
          actions: CHAIN, initialFacts: [], goalEffectId: 'fed',
        });
        activatePlan(other.w, created2.plan.id);
        startPlanStep(other.w, created2.plan.id, { facts: [] });
        const skipped = advancePlan(other.w, created2.plan.id, 'skipped', { facts: [] });
        assertEqual(skipped.ok, true);
        assertEqual(skipped.step.status, 'skipped');
        assertEqual(findPlan(other.w.getState(), created2.plan.id).currentStepIndex, 1);
      },
    },
    {
      name: 'B7b §81.5 cooldown replan 15 tick ditegakkan; sesudahnya PLAN_REPLANNED dengan langkah baru',
      run() {
        const { w, goalId } = managerWithGoal('b7b-planner-replan', 6064);
        const created = createPlan(w, goalId, {
          actions: CHAIN, initialFacts: [], goalEffectId: 'fed',
        });
        activatePlan(w, created.plan.id);
        startPlanStep(w, created.plan.id, { facts: [] });
        advancePlan(w, created.plan.id, 'failed', { facts: [] });
        assertEqual(findPlan(w.getState(), created.plan.id).status, 'blocked');
        const early = replanPlan(w, created.plan.id, {
          actions: CHAIN, initialFacts: [], goalEffectId: 'fed',
        });
        assertEqual(early.ok, false);
        assertEqual(early.reason, 'REPLAN_COOLDOWN');
        assertEqual(early.events.length, 0);
        w.advanceMinutes(PLAN_REPLAN_COOLDOWN_TICKS);
        const replanned = replanPlan(w, created.plan.id, {
          actions: CHAIN, initialFacts: [], goalEffectId: 'fed',
        });
        assertEqual(replanned.ok, true, JSON.stringify(replanned.reason ?? replanned.plannerError ?? ''));
        assertDeepEqual(replanned.events.map(e => e.type), ['PLAN_REPLANNED']);
        assertEqual(replanned.plan.retryCount, 1);
        assertEqual(replanned.plan.status, 'proposed');
        assert(replanned.steps[0].id.includes('r1'), 'ID langkah replan baru: ' + replanned.steps[0].id);
        assertEqual(findPlan(w.getState(), created.plan.id).status, 'proposed');
      },
    },
    {
      name: 'B7b §81.5 cap replan per tick: retryCount 3 di tick sama → REPLAN_LIMIT_PER_TICK',
      run() {
        const { w, goalId } = managerWithGoal('b7b-planner-cap', 6065);
        const created = createPlan(w, goalId, {
          actions: CHAIN, initialFacts: [], goalEffectId: 'fed',
        });
        const tick = w.getState().currentTime.tick;
        const cappedPlan = {
          ...findPlan(w.getState(), created.plan.id),
          status: 'blocked', retryCount: 3, updatedTick: tick, nextEvaluationTick: tick,
        };
        const crafted = w.dispatchNew({
          type: 'PLAN_BLOCKED', targetIds: ['npc_000001'], causeType: 'SYSTEM',
          payload: { plan: cappedPlan, reason: 'tes-cap' },
          effects: [{ system: 'character-engine', description: 'tes cap replan' }],
        }, draft => { applyPlanUpdatedToDraft(draft, { plan: cappedPlan }); });
        assertEqual(crafted.ok, true, JSON.stringify(crafted.result ?? ''));
        const capped = replanPlan(w, created.plan.id, {
          actions: CHAIN, initialFacts: [], goalEffectId: 'fed',
        });
        assertEqual(capped.ok, false);
        assertEqual(capped.reason, 'REPLAN_LIMIT_PER_TICK');
        assertEqual(findPlan(w.getState(), created.plan.id).retryCount, 3);
        assertEqual(findGoal(w.getState(), goalId).status, 'active');
      },
    },
    {
      name: 'B7b §81.5 createPlan untuk goal tak dikenal/nonaktif ditolak sebelum transaksi',
      run() {
        const { w, goalId } = managerWithGoal('b7b-planner-invalid', 6066);
        const hash = w.hash();
        assertThrows(() => createPlan(w, 'goal_hilang', {
          actions: CHAIN, initialFacts: [], goalEffectId: 'fed',
        }), 'GOAL_NOT_FOUND');
        assertEqual(w.hash(), hash);
        const noPlan = createPlan(w, goalId, {
          actions: [act('buy-food', [], ['has-food'])],
          initialFacts: [], goalEffectId: 'fed',
        });
        assertEqual(noPlan.ok, false);
        assertEqual(noPlan.error, 'NO_PLAN');
        assertEqual((w.getState().plans ?? []).length, 0, 'NO_PLAN tidak menulis rencana');
      },
    },
  ];
}
