// Suite B7b Goal (§81.2): skema tertutup, generasi kandidat murni
// atas needs/motives/beliefs, mode update duplikat, cooldown & cap,
// upsert service + replay persis, completeGoal wajib bukti predikat
// objektif terdaftar (+ kebijakan anak), boundary deadline, transisi.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { generatePopulation } from '../character/character-simulation.js';
import { createLifeStateV2 } from '../character/life-state-schema.js';
import {
  applyGoalCreatedToDraft,
  applyGoalUpdatedToDraft,
  cancelGoal,
  completeGoal,
  createGoalId,
  createGoalRuleRegistry,
  findGoal,
  generateGoalCandidates,
  setGoalSuspended,
  sweepGoalDeadlines,
  upsertGoals,
  validateGoal,
  validateGoalRule,
} from '../cognition/goal.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function goalRule(over = {}) {
  return {
    ruleId: 'eat-food',
    requiredNeedBands: [],
    requiredMotiveTypes: [],
    requiredBeliefPredicates: [],
    goalType: 'eat',
    targetSelector: { kind: 'fixed', value: 'target-food' },
    basePriorityMilli: 60000,
    baseUrgencyMilli: 70000,
    deadlineFormula: { kind: 'none' },
    cooldownTicks: 0,
    maxActivePerOwner: 3,
    updateMode: 'refresh-urgency',
    policyVersion: 'tes-v1',
    ...over,
  };
}

function makeGoal(over = {}) {
  return {
    id: 'goal_tes001', ownerId: 'npc_000001', goalType: 'eat', targetRef: 'target-food',
    status: 'active', priorityMilli: 50000, urgencyMilli: 40000, createdTick: 10,
    deadlineTick: null, parentGoalId: null, progressMilli: 0, sourceRefs: [],
    policyVersion: 'tes-v1',
    ...over,
  };
}

function readView(over = {}) {
  return {
    characters: [{ identity: { id: 'npc_000001' } }, { identity: { id: 'npc_000002' } }],
    lifeStatesV2: [createLifeStateV2('npc_000001', {
      tick: 0, needsMilli: { hunger: 96000, thirst: 1000, fatigue: 0 },
    })],
    motivations: [],
    beliefs: [],
    goals: [],
    currentTime: { tick: 100 },
    ...over,
  };
}

function managerWithPopulation(worldId = 'b7b-goal-village', seed = 4242) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 2);
  return w;
}

function dispatchGoal(w, goal, type = 'GOAL_CREATED') {
  return w.dispatchNew({
    type, targetIds: [goal.ownerId], causeType: 'SYSTEM',
    payload: { goal },
    effects: [{ system: 'character-engine', description: 'tes goal ' + goal.id }],
  }, draft => {
    if (type === 'GOAL_CREATED') applyGoalCreatedToDraft(draft, { goal });
    else applyGoalUpdatedToDraft(draft, { goal });
  });
}

export function getGoalTests() {
  return [
    {
      name: 'B7b §81.1 validasi Goal tertutup & ID kandidat deterministik',
      run() {
        const goal = makeGoal();
        assert(validateGoal(goal).valid);
        assert(!validateGoal({ ...goal, liar: 1 }).valid, 'field asing ditolak');
        assert(!validateGoal({ ...goal, priorityMilli: 100001 }).valid);
        assert(!validateGoal({ ...goal, status: 'bingung' }).valid);
        assert(!validateGoal({ ...goal, sourceRefs: ['a', 'a'] }).valid, 'sourceRefs unik');
        assertEqual(createGoalId('npc_000001', 'eat-food', 'target-food', 100),
          createGoalId('npc_000001', 'eat-food', 'target-food', 100));
        assert(createGoalId('npc_000001', 'eat-food', 'target-food', 100)
          !== createGoalId('npc_000001', 'eat-food', 'target-food', 101));
        assert(createGoalId('npc_000001', 'eat-food', null, 100)
          !== createGoalId('npc_000001', 'eat-food', 'target-food', 100));
        assert(createGoalId('npc_000001', 'eat-food', 'target-food', 100).startsWith('goal_'));
      },
    },
    {
      name: 'B7b §81.2 validasi aturan goal & registry (leksi, duplikat ditolak)',
      run() {
        assert(validateGoalRule(goalRule()).valid);
        assert(!validateGoalRule(goalRule({ updateMode: 'acak' })).valid);
        assert(!validateGoalRule(goalRule({ extra: 1 })).valid);
        assert(!validateGoalRule(goalRule({ targetSelector: { kind: 'fixed' } })).valid);
        assert(!validateGoalRule(goalRule({ deadlineFormula: { kind: 'afterTicks' } })).valid);
        const registry = createGoalRuleRegistry([goalRule({ ruleId: 'b-rule' }), goalRule()]);
        assertDeepEqual(registry.list().map(r => r.ruleId), ['b-rule', 'eat-food']);
        assertThrows(() => createGoalRuleRegistry([goalRule(), goalRule()]), 'GOAL_RULE_DUPLICATE');
      },
    },
    {
      name: 'B7b §81.2 kandidat murni dari need band + deadline formula; band tak cocok = tanpa kandidat',
      run() {
        const rule = goalRule({
          requiredNeedBands: [{ needId: 'hunger', band: 'high' }],
          deadlineFormula: { kind: 'afterTicks', ticks: 500 },
        });
        const candidates = generateGoalCandidates('npc_000001', readView(), { rules: [rule] });
        assertEqual(candidates.length, 1);
        assertEqual(candidates[0].decision, 'create');
        assertEqual(candidates[0].goal.id, createGoalId('npc_000001', 'eat-food', 'target-food', 100));
        assertEqual(candidates[0].goal.deadlineTick, 600);
        assertEqual(candidates[0].goal.priorityMilli, 60000);
        assertEqual(candidates[0].goal.urgencyMilli, 70000);
        const lowView = readView({
          lifeStatesV2: [createLifeStateV2('npc_000001', {
            tick: 0, needsMilli: { hunger: 1000, thirst: 1000, fatigue: 0 },
          })],
        });
        assertEqual(generateGoalCandidates('npc_000001', lowView, { rules: [rule] }).length, 0);
      },
    },
    {
      name: 'B7b §81.2 kondisi motive aktif & belief aktif ditegakkan (pemilik lain tidak dihitung)',
      run() {
        const rule = goalRule({
          requiredMotiveTypes: ['seek-food'],
          requiredBeliefPredicates: ['hungry'],
        });
        const fullView = readView({
          motivations: [{ characterId: 'npc_000001', status: 'active', motiveType: 'seek-food' }],
          beliefs: [{ ownerId: 'npc_000001', status: 'active', predicate: 'hungry' }],
        });
        assertEqual(generateGoalCandidates('npc_000001', fullView, { rules: [rule] }).length, 1);
        const motiveInactive = readView({
          motivations: [{ characterId: 'npc_000001', status: 'expired', motiveType: 'seek-food' }],
          beliefs: [{ ownerId: 'npc_000001', status: 'active', predicate: 'hungry' }],
        });
        assertEqual(generateGoalCandidates('npc_000001', motiveInactive, { rules: [rule] }).length, 0);
        const beliefOther = readView({
          motivations: [{ characterId: 'npc_000001', status: 'active', motiveType: 'seek-food' }],
          beliefs: [{ ownerId: 'npc_000002', status: 'active', predicate: 'hungry' }],
        });
        assertEqual(generateGoalCandidates('npc_000001', beliefOther, { rules: [rule] }).length, 0);
      },
    },
    {
      name: 'B7b §81.2 updateMode: max-priority menaikkan prioritas, refresh-urgency tidak, ignore melewatkan duplikat aktif',
      run() {
        const existing = makeGoal({ priorityMilli: 50000, urgencyMilli: 40000 });
        const view = readView({ goals: [existing] });
        const maxRule = goalRule({ updateMode: 'max-priority' });
        const maxCandidates = generateGoalCandidates('npc_000001', view, { rules: [maxRule] });
        assertEqual(maxCandidates.length, 1);
        assertEqual(maxCandidates[0].decision, 'update');
        assertEqual(maxCandidates[0].priorityMilli, 60000, 'prioritas naik ke base');
        assertEqual(maxCandidates[0].urgencyMilli, 70000, 'urgency naik ke base');
        const refresh = generateGoalCandidates('npc_000001', view, { rules: [goalRule()] });
        assertEqual(refresh[0].priorityMilli, 50000, 'refresh-urgency tidak mengubah prioritas');
        assertEqual(refresh[0].urgencyMilli, 70000);
        const ignored = generateGoalCandidates('npc_000001', view, {
          rules: [goalRule({ updateMode: 'ignore' })],
        });
        assertEqual(ignored.length, 0);
      },
    },
    {
      name: 'B7b §81.2 cooldown triple sama & maxActivePerOwner ditegakkan',
      run() {
        const completedRecent = makeGoal({ status: 'completed', createdTick: 90 });
        const cooling = readView({ goals: [completedRecent] });
        const rule = goalRule({ cooldownTicks: 50 });
        assertEqual(generateGoalCandidates('npc_000001', cooling, { rules: [rule] }).length, 0,
          'masih dalam cooldown sejak createdTick 90 (tick kini 100)');
        const cooledView = readView({
          goals: [completedRecent], currentTime: { tick: 200 },
        });
        assertEqual(generateGoalCandidates('npc_000001', cooledView, { rules: [rule] }).length, 1,
          'cooldown lewat pada tick 200');
        const actives = [1, 2, 3].map(i => makeGoal({
          id: 'goal_aktif' + i, targetRef: 'target-lain-' + i,
        }));
        const cappedView = readView({ goals: actives });
        assertEqual(generateGoalCandidates('npc_000001', cappedView, { rules: [goalRule()] }).length, 0,
          'maxActivePerOwner 3 tercapai untuk goalType eat');
      },
    },
    {
      name: 'B7b §81.6 upsertGoals: GOAL_CREATED + replay persis; upsert kedua GOAL_UPDATED',
      run() {
        const w = managerWithPopulation();
        const before = w.snapshot();
        const created = upsertGoals(w, 'npc_000001', { rules: [goalRule()] });
        assertEqual(created.ok, true, JSON.stringify(created.result ?? ''));
        assertDeepEqual(created.events.map(e => e.type), ['GOAL_CREATED']);
        const goal = findGoal(w.getState(), created.candidates[0].goal.id);
        assert(goal && goal.status === 'active');
        assert(validateGoal(goal).valid);
        const replay = replayEvents(before, created.events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        const updated = upsertGoals(w, 'npc_000001', { rules: [goalRule()] });
        assertEqual(updated.ok, true);
        assertDeepEqual(updated.events.map(e => e.type), ['GOAL_UPDATED']);
      },
    },
    {
      name: 'B7b §81.2 completeGoal wajib bukti predikat objektif terdaftar (tanpa mutasi bila gagal)',
      run() {
        const w = managerWithPopulation('b7b-goal-proof', 777);
        const upserted = upsertGoals(w, 'npc_000001', { rules: [goalRule()] });
        const goalId = upserted.candidates[0].goal.id;
        const predicates = {
          eat: {
            objectiveType: 'ate-food',
            test: (view, goal) => {
              const current = view.goals.find(g => g.id === goal.id);
              return current.progressMilli >= 100000;
            },
          },
        };
        const hash = w.hash();
        assertThrows(() => completeGoal(w, goalId,
          { objectiveType: 'ate-food', evidenceEventIds: ['evt_x'] }, { objectivePredicates: predicates }),
          'GOAL_OBJECTIVE_UNPROVEN');
        assertThrows(() => completeGoal(w, goalId,
          { objectiveType: 'salah', evidenceEventIds: ['evt_x'] }, { objectivePredicates: predicates }),
          'GOAL_OBJECTIVE_UNPROVEN');
        assertThrows(() => completeGoal(w, goalId,
          { objectiveType: 'ate-food', evidenceEventIds: ['evt_x'] }),
          'GOAL_OBJECTIVE_UNPROVEN');
        assertEqual(w.hash(), hash, 'penolakan tanpa transaksi');
        const current = findGoal(w.getState(), goalId);
        const progressed = { ...canonicalClone(current), progressMilli: 100000 };
        dispatchGoal(w, progressed, 'GOAL_UPDATED');
        const done = completeGoal(w, goalId,
          { objectiveType: 'ate-food', evidenceEventIds: ['evt_x'] }, { objectivePredicates: predicates });
        assertEqual(done.ok, true);
        assertEqual(findGoal(w.getState(), goalId).status, 'completed');
        assertThrows(() => completeGoal(w, goalId,
          { objectiveType: 'ate-food', evidenceEventIds: ['evt_x'] }, { objectivePredicates: predicates }),
          'terminal');
      },
    },
    {
      name: 'B7b §81.2 kebijakan anak: seluruh anak completed kecuali any-child-completed eksplisit',
      run() {
        const w = managerWithPopulation('b7b-goal-parent', 778);
        const parent = makeGoal({ id: 'goal_parent', goalType: 'feast', createdTick: 0 });
        const childA = makeGoal({ id: 'goal_child_a', parentGoalId: 'goal_parent', targetRef: 't-a', createdTick: 0 });
        const childB = makeGoal({ id: 'goal_child_b', parentGoalId: 'goal_parent', targetRef: 't-b', createdTick: 0 });
        dispatchGoal(w, parent);
        dispatchGoal(w, childA);
        dispatchGoal(w, childB);
        const predicates = {
          feast: { objectiveType: 'feast-done', test: () => true },
          eat: { objectiveType: 'ate-food', test: () => true },
        };
        assertThrows(() => completeGoal(w, 'goal_parent',
          { objectiveType: 'feast-done', evidenceEventIds: ['e1'] }, { objectivePredicates: predicates }),
          'GOAL_OBJECTIVE_UNPROVEN');
        const childDone = completeGoal(w, 'goal_child_a',
          { objectiveType: 'ate-food', evidenceEventIds: ['e2'] }, { objectivePredicates: predicates });
        assertEqual(childDone.ok, true);
        assertThrows(() => completeGoal(w, 'goal_parent',
          { objectiveType: 'feast-done', evidenceEventIds: ['e1'] }, { objectivePredicates: predicates }),
          'seluruh anak');
        const parentDone = completeGoal(w, 'goal_parent',
          { objectiveType: 'feast-done', evidenceEventIds: ['e1'] },
          { objectivePredicates: predicates, parentPolicy: 'any-child-completed' });
        assertEqual(parentDone.ok, true);
        assertEqual(findGoal(w.getState(), 'goal_parent').status, 'completed');
      },
    },
    {
      name: 'B7b §81.2 deadline boundary: sweep di deadlineTick-1 aman, di deadlineTick gagal',
      run() {
        const w = managerWithPopulation('b7b-goal-deadline', 779);
        const rule = goalRule({ deadlineFormula: { kind: 'afterTicks', ticks: 50 } });
        const upserted = upsertGoals(w, 'npc_000001', { rules: [rule] });
        const goalId = upserted.candidates[0].goal.id;
        assertEqual(findGoal(w.getState(), goalId).deadlineTick, 50);
        w.advanceMinutes(49);
        const early = sweepGoalDeadlines(w);
        assertEqual(early.ok, true);
        assertDeepEqual(early.failedIds, []);
        assertEqual(findGoal(w.getState(), goalId).status, 'active');
        w.advanceMinutes(1);
        const due = sweepGoalDeadlines(w);
        assertEqual(due.ok, true);
        assertDeepEqual(due.failedIds, [goalId]);
        assertDeepEqual(due.events.map(e => e.type), ['GOAL_FAILED']);
        assertEqual(findGoal(w.getState(), goalId).status, 'failed');
      },
    },
    {
      name: 'B7b §81.2 cancel & suspend/resume; goal terminal tidak dapat berubah',
      run() {
        const w = managerWithPopulation('b7b-goal-transisi', 780);
        const goal = makeGoal({ id: 'goal_transisi', createdTick: 0 });
        dispatchGoal(w, goal);
        const suspended = setGoalSuspended(w, 'goal_transisi', true);
        assertEqual(suspended.ok, true);
        assertEqual(findGoal(w.getState(), 'goal_transisi').status, 'suspended');
        const resumed = setGoalSuspended(w, 'goal_transisi', false);
        assertEqual(resumed.ok, true);
        assertEqual(findGoal(w.getState(), 'goal_transisi').status, 'active');
        const cancelled = cancelGoal(w, 'goal_transisi');
        assertEqual(cancelled.ok, true);
        assertEqual(findGoal(w.getState(), 'goal_transisi').status, 'cancelled');
        assertThrows(() => cancelGoal(w, 'goal_transisi'), 'terminal');
        assertThrows(() => setGoalSuspended(w, 'goal_transisi', true), 'terminal');
      },
    },
  ];
}
