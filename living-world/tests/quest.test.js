// Suite B11 Quest (§88): predicate tak terdaftar menolak definisi
// saat bootstrap; objective hanya dari event ter-commit; urutan
// ordered/parallel; deadline boundary completion menang; reward
// atomik + klaim ganda idempoten; prerequisites & repeatable;
// replay persis.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { generatePopulation } from '../character/character-simulation.js';
import { createAccount, getAccount } from '../economy/ledger.js';
import {
  abandonQuest,
  acceptQuest,
  claimQuestReward,
  createQuestDefinitionRegistry,
  createQuestPredicateRegistry,
  evaluateQuestProgress,
  findQuestInstance,
  offerQuest,
  registerQuestDefinition,
  sweepQuestDeadlines,
  validateQuestDefinition,
  validateQuestInstance,
  validateRewardDefinition,
} from '../quest/quest.js';
import { setWorldFlag } from '../quest/narrative-state.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

const CURRENCIES = [{ currencyId: 'coin', minorUnitScale: 100, maxBalance: 1000000 }];
const FLAG_ANY_PREDICATES = {
  FLAG_ANY: (readView) => readView.sourceEvent.type === 'WORLD_FLAG_CHANGED',
};

function managerWithAccounts(worldId, seed, treasuryBalance = 10000) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 2);
  const treasury = createAccount(w, {
    ownerRef: 'guild', currencyId: 'coin', accountType: 'treasury', balanceMinor: treasuryBalance,
  }, { currencies: CURRENCIES });
  const personal = createAccount(w, {
    ownerRef: 'npc_000001', currencyId: 'coin', accountType: 'personal', balanceMinor: 0,
  }, { currencies: CURRENCIES });
  assertEqual(treasury.ok, true);
  assertEqual(personal.ok, true);
  return { w, treasury: treasury.account, personal: personal.account };
}

function fetchBreadDefinition(treasury, personal) {
  return {
    questId: 'fetch-bread', version: 1,
    titleKey: 'quest.fetch_bread.title', descriptionKey: 'quest.fetch_bread.desc',
    giverRuleId: null, prerequisites: [],
    objectives: [
      { objectiveId: 'visit-gate', predicateId: 'WORLD_FLAG_SET', targetRef: 'gate_open', requiredCount: 1, order: 0, optional: false },
      { objectiveId: 'deliver', predicateId: 'FLAG_ANY', targetRef: null, requiredCount: 2, order: 1, optional: false },
      { objectiveId: 'bonus', predicateId: 'WORLD_FLAG_SET', targetRef: 'bonus_flag', requiredCount: 1, order: 1, optional: true },
    ],
    rewards: [{
      rewardId: 'coin-reward', kind: 'currency', currencyId: 'coin', amountMinor: 500,
      fromAccountId: treasury.accountId, toAccountId: personal.accountId,
      itemId: null, quantityMilli: null, ownerRef: null, locationRef: null,
    }],
    repeatable: false, expiryTicks: 100, sharePolicy: 'personal', policyVersion: 'quest-v1',
  };
}

function setFlag(w, flagId, value) {
  const sourceEventId = w.getState().eventLog.at(-1).id;
  const result = setWorldFlag(w, { flagId, value }, { sourceEventId });
  assertEqual(result.ok, true, JSON.stringify(result.reason ?? ''));
  return result;
}

export function getQuestTests() {
  return [
    {
      name: 'B11 §88.1 validasi definisi/reward/instance tertutup',
      run() {
        const { treasury, personal } = managerWithAccounts('b11-quest-validation', 2300);
        const definition = fetchBreadDefinition(treasury, personal);
        // FLAG_ANY belum terdaftar di registry bawaan: definisi tetap
        // valid secara struktural; bootstrap registry yang menolak.
        assert(validateQuestDefinition(definition).valid);
        assert(!validateQuestDefinition({ ...definition, sharePolicy: 'secret' }).valid);
        assert(validateRewardDefinition(definition.rewards[0]).valid);
        assert(!validateRewardDefinition({
          ...definition.rewards[0], itemId: 'bread',
        }).valid, 'kind currency wajib field item null');
        assert(!validateRewardDefinition({
          ...definition.rewards[0], kind: 'xp',
        }).valid);
        assert(validateQuestInstance({
          id: 'q1', questId: 'fetch-bread', questVersion: 1, ownerRef: 'npc_000001',
          status: 'offered', acceptedTick: null, deadlineTick: null,
          objectiveStates: [{ objectiveId: 'visit-gate', status: 'pending', progressCount: 0, completedTick: null }],
          rewardState: 'unclaimed',
        }).valid);
        assert(createQuestPredicateRegistry(FLAG_ANY_PREDICATES).has('FLAG_ANY'));
      },
    },
    {
      name: 'B11 §88.2 predicate tak terdaftar menolak definisi saat bootstrap (registry & register)',
      run() {
        const { w, treasury, personal } = managerWithAccounts('b11-quest-unknownpred', 2301);
        const definition = fetchBreadDefinition(treasury, personal);
        assertThrows(() => createQuestDefinitionRegistry([definition]), 'UNKNOWN_PREDICATE');
        assertThrows(() => registerQuestDefinition(w, definition), 'UNKNOWN_PREDICATE');
        assertEqual((w.getState().questDefinitions ?? []).length, 0);
        const registered = registerQuestDefinition(w, definition, { predicates: FLAG_ANY_PREDICATES });
        assertEqual(registered.ok, true, 'dengan predicate terdaftar registrasi berhasil');
        assertEqual((w.getState().questDefinitions ?? []).length, 1);
      },
    },
    {
      name: 'B11 §88.2 offer/accept: permission personal, deadline dari acceptedTick',
      run() {
        const { w, treasury, personal } = managerWithAccounts('b11-quest-accept', 2302);
        registerQuestDefinition(w, fetchBreadDefinition(treasury, personal), { predicates: FLAG_ANY_PREDICATES });
        const offered = offerQuest(w, { questId: 'fetch-bread', ownerRef: 'npc_000001' });
        assertEqual(offered.ok, true, JSON.stringify(offered.reason ?? ''));
        assertEqual(offered.instance.status, 'offered');
        const wrong = acceptQuest(w, offered.instance.id, { actorId: 'npc_000002' });
        assertEqual(wrong.ok, false);
        assertEqual(wrong.reason, 'SHARE_NOT_ALLOWED');
        const accepted = acceptQuest(w, offered.instance.id, { actorId: 'npc_000001' });
        assertEqual(accepted.ok, true);
        assertEqual(accepted.instance.status, 'active');
        assertEqual(accepted.instance.deadlineTick, 100);
      },
    },
    {
      name: 'B11 §88.2 progress hanya dari event ter-commit; ordered gating; completion dengan optional pending; replay',
      run() {
        const { w, treasury, personal } = managerWithAccounts('b11-quest-progress', 2303);
        registerQuestDefinition(w, fetchBreadDefinition(treasury, personal), { predicates: FLAG_ANY_PREDICATES });
        const offered = offerQuest(w, { questId: 'fetch-bread', ownerRef: 'npc_000001' });
        const accepted = acceptQuest(w, offered.instance.id, {});

        const fake = evaluateQuestProgress(w, offered.instance.id, {
          id: 'evt_palsu', type: 'WORLD_FLAG_CHANGED', payload: { flag: { flagId: 'gate_open' } },
        }, { predicates: FLAG_ANY_PREDICATES });
        assertEqual(fake.ok, false);
        assertEqual(fake.reason, 'SOURCE_EVENT_NOT_COMMITTED');

        const flag1 = setFlag(w, 'gate_open', true);
        const step1 = evaluateQuestProgress(w, offered.instance.id, flag1.events[0], { predicates: FLAG_ANY_PREDICATES });
        assertEqual(step1.ok, true);
        const states1 = new Map(step1.instance.objectiveStates.map(s => [s.objectiveId, s]));
        assertEqual(states1.get('visit-gate').status, 'completed');
        assertEqual(states1.get('deliver').progressCount, 1, 'FLAG_ANY ikut terpicu event yang sama (order 1 kini terbuka)');

        const flag2 = setFlag(w, 'catatan_gate', 1);
        const step2 = evaluateQuestProgress(w, offered.instance.id, flag2.events[0], { predicates: FLAG_ANY_PREDICATES });
        assertEqual(step2.completed, true, 'semua required selesai; optional bonus tak memblokir');
        assertEqual(step2.instance.status, 'completed');
        assertEqual(step2.instance.rewardState, 'unclaimed');
      },
    },
    {
      name: 'B11 §88.2 deadline boundary: completion di tick deadline MENANG; sweep gagalkan yang lewat',
      run() {
        const { w, treasury, personal } = managerWithAccounts('b11-quest-deadline', 2304);
        const timed = {
          questId: 'timed', version: 1, titleKey: 't', descriptionKey: 'd',
          giverRuleId: null, prerequisites: [],
          objectives: [{ objectiveId: 'only', predicateId: 'FLAG_ANY', targetRef: null, requiredCount: 1, order: 0, optional: false }],
          rewards: [], repeatable: true, expiryTicks: 10, sharePolicy: 'personal', policyVersion: 'quest-v1',
        };
        registerQuestDefinition(w, timed, { predicates: FLAG_ANY_PREDICATES });
        const offered = offerQuest(w, { questId: 'timed', ownerRef: 'npc_000001' });
        acceptQuest(w, offered.instance.id, {});
        w.advanceMinutes(10);
        const flag = setFlag(w, 'tepat_waktu', true);
        const evaluated = evaluateQuestProgress(w, offered.instance.id, flag.events[0], { predicates: FLAG_ANY_PREDICATES });
        assertEqual(evaluated.completed, true, 'completion di boundary deadline menang atas kegagalan');
        assertEqual(evaluated.instance.status, 'completed');

        const second = offerQuest(w, { questId: 'timed', ownerRef: 'npc_000001' });
        assertEqual(second.ok, true, 'repeatable: offer kedua sesudah completed');
        acceptQuest(w, second.instance.id, {});
        w.advanceMinutes(10);
        const swept = sweepQuestDeadlines(w);
        assertDeepEqual(swept.failedIds, [second.instance.id]);
        assertEqual(findQuestInstance(w.getState(), second.instance.id).status, 'failed');
        void treasury; void personal;
      },
    },
    {
      name: 'B11 §88.2 reward claim atomik: saldo berpindah sekali; klaim ganda idempoten; dana kurang menolak',
      run() {
        const poor = managerWithAccounts('b11-quest-reward-poor', 2305, 10);
        registerQuestDefinition(poor.w, fetchBreadDefinition(poor.treasury, poor.personal), { predicates: FLAG_ANY_PREDICATES });
        const runToCompletion = (ctx) => {
          const offered = offerQuest(ctx.w, { questId: 'fetch-bread', ownerRef: 'npc_000001' });
          acceptQuest(ctx.w, offered.instance.id, {});
          const f1 = setFlag(ctx.w, 'gate_open', true);
          evaluateQuestProgress(ctx.w, offered.instance.id, f1.events[0], { predicates: FLAG_ANY_PREDICATES });
          const f2 = setFlag(ctx.w, 'catatan_gate', 1);
          const done = evaluateQuestProgress(ctx.w, offered.instance.id, f2.events[0], { predicates: FLAG_ANY_PREDICATES });
          assertEqual(done.completed, true);
          return offered.instance.id;
        };
        const poorId = runToCompletion(poor);
        const poorClaim = claimQuestReward(poor.w, poorId, { currencies: CURRENCIES });
        assertEqual(poorClaim.ok, false);
        assertEqual(poorClaim.reason, 'INSUFFICIENT_FUNDS');
        assertEqual(findQuestInstance(poor.w.getState(), poorId).rewardState, 'unclaimed');
        assertEqual(getAccount(poor.w.getState(), poor.treasury.accountId).balanceMinor, 10);

        const rich = managerWithAccounts('b11-quest-reward', 2306, 10000);
        registerQuestDefinition(rich.w, fetchBreadDefinition(rich.treasury, rich.personal), { predicates: FLAG_ANY_PREDICATES });
        const richId = runToCompletion(rich);
        const claimed = claimQuestReward(rich.w, richId, { currencies: CURRENCIES });
        assertEqual(claimed.ok, true, JSON.stringify(claimed.reason ?? ''));
        assertEqual(getAccount(rich.w.getState(), rich.treasury.accountId).balanceMinor, 9500);
        assertEqual(getAccount(rich.w.getState(), rich.personal.accountId).balanceMinor, 500);
        assertEqual(findQuestInstance(rich.w.getState(), richId).rewardState, 'claimed');
        const again = claimQuestReward(rich.w, richId, { currencies: CURRENCIES });
        assertEqual(again.ok, true);
        assertEqual(again.duplicate, true);
        assertEqual(getAccount(rich.w.getState(), rich.personal.accountId).balanceMinor, 500, 'reward tepat sekali');
      },
    },
    {
      name: 'B11 §88.2 prerequisites & repeatable=false; abandon dengan permission; replay segmen quest persis',
      run() {
        const ctx = managerWithAccounts('b11-quest-replay', 2307);
        const { w, treasury, personal } = ctx;
        registerQuestDefinition(w, fetchBreadDefinition(treasury, personal), { predicates: FLAG_ANY_PREDICATES });
        const sequel = {
          questId: 'sequel', version: 1, titleKey: 't', descriptionKey: 'd',
          giverRuleId: null, prerequisites: ['fetch-bread'],
          objectives: [{ objectiveId: 'only', predicateId: 'FLAG_ANY', targetRef: null, requiredCount: 1, order: 0, optional: false }],
          rewards: [], repeatable: false, expiryTicks: null, sharePolicy: 'personal', policyVersion: 'quest-v1',
        };
        registerQuestDefinition(w, sequel, { predicates: FLAG_ANY_PREDICATES });
        const blockedOffer = offerQuest(w, { questId: 'sequel', ownerRef: 'npc_000001' });
        assertEqual(blockedOffer.ok, false);
        assertEqual(blockedOffer.reason, 'PREREQUISITES_UNMET');

        const beforeOffer = w.snapshot();
        const offered = offerQuest(w, { questId: 'fetch-bread', ownerRef: 'npc_000001' });
        const accepted = acceptQuest(w, offered.instance.id, {});
        const f1 = setFlag(w, 'gate_open', true);
        const step1 = evaluateQuestProgress(w, offered.instance.id, f1.events[0], { predicates: FLAG_ANY_PREDICATES });
        const f2 = setFlag(w, 'catatan_gate', 1);
        const step2 = evaluateQuestProgress(w, offered.instance.id, f2.events[0], { predicates: FLAG_ANY_PREDICATES });
        assertEqual(step2.completed, true);

        const reoffer = offerQuest(w, { questId: 'fetch-bread', ownerRef: 'npc_000001' });
        assertEqual(reoffer.ok, false);
        assertEqual(reoffer.reason, 'ALREADY_COMPLETED', 'repeatable=false setelah completed');
        const sequelOffer = offerQuest(w, { questId: 'sequel', ownerRef: 'npc_000001' });
        assertEqual(sequelOffer.ok, true, 'prerequisite completed kini terpenuhi');
        const wrongAbandon = abandonQuest(w, sequelOffer.instance.id, { actorId: 'npc_000002' });
        assertEqual(wrongAbandon.ok, false);
        const abandoned = abandonQuest(w, sequelOffer.instance.id, { actorId: 'npc_000001' });
        assertEqual(abandoned.ok, true);
        assertEqual(abandoned.instance.status, 'abandoned');

        // Replay segmen quest (offer→completed) dari snapshot sebelum
        // offer harus mereproduksi instance hidup persis; abandon
        // sequel sesudahnya tidak menyentuh instance ini.
        const replay2 = replayEvents(beforeOffer, [
          ...offered.events, ...accepted.events, ...f1.events, ...step1.events,
          ...f2.events, ...step2.events,
        ]);
        assert(replay2.ok, JSON.stringify(replay2.firstFailure ?? ''));
        const replayedInstance = findQuestInstance(replay2.state, offered.instance.id);
        const liveInstance = findQuestInstance(w.getState(), offered.instance.id);
        assertDeepEqual(replayedInstance, liveInstance);
      },
    },
  ];
}
