// Suite B5 Motivation — derivation & merge (Blueprint v1.4 §78.3):
// validasi skema tertutup, kondisi trigger (event type, need bands,
// belief tags, relationship tags), ID deterministik, expiry tick,
// cooldown, merge max & capped-additive, idempotensi pengiriman
// ulang event, draft helpers.
import {
  applyMotivationCandidates,
  bandOfNeed,
  createMotivationId,
  createMotivationRuleRegistry,
  evaluateMotivationTriggers,
  validateMotivation,
  validateMotivationRule,
} from '../psychology/motivation.js';
import { createLifeStateV2 } from '../character/life-state-schema.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function rule(over = {}) {
  return {
    ruleId: 'hunger-seek-food',
    triggerEventTypes: ['NEED_THRESHOLD_CROSSED'],
    requiredNeedBands: [{ needId: 'hunger', band: 'high' }],
    requiredBeliefTags: [],
    requiredRelationshipTags: [],
    motiveType: 'seek-food',
    baseStrengthMilli: 70000,
    durationTicks: 600,
    cooldownTicks: 0,
    mergeRule: 'max',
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
    relationships: [],
    currentTime: { tick: 100 },
    ...over,
  };
}

function triggerEvent(over = {}) {
  return {
    id: 'evt_000010', type: 'NEED_THRESHOLD_CROSSED',
    timestamp: { tick: 100 },
    targetIds: ['npc_000001'],
    payload: {},
    ...over,
  };
}

export function getMotivationTests() {
  return [
    {
      name: 'B5 §78.2 validasi Motivation tertutup (strength, status, sourceEventIds terurut unik)',
      run() {
        const candidate = evaluateMotivationTriggers(readView(), triggerEvent(), { rules: [rule()] })[0];
        const m = candidate.motivation;
        assert(validateMotivation(m).valid);
        assert(!validateMotivation({ ...m, liar: 1 }).valid);
        assert(!validateMotivation({ ...m, strengthMilli: 100001 }).valid);
        assert(!validateMotivation({ ...m, status: 'bingung' }).valid);
        assert(!validateMotivation({ ...m, sourceEventIds: ['b', 'a'] }).valid, 'harus terurut');
        assert(!validateMotivation({ ...m, sourceEventIds: ['a', 'a'] }).valid, 'harus unik');
        assert(!validateMotivation({ ...m, updatedTick: m.createdTick - 1 }).valid);
        assert(!validateMotivation({ ...m, expiresTick: m.createdTick - 1 }).valid);
        assert(validateMotivation({ ...m, expiresTick: null }).valid);
      },
    },
    {
      name: 'B5 §78.3 validasi aturan data-driven & registry terurut leksikal',
      run() {
        assert(validateMotivationRule(rule()).valid);
        assert(!validateMotivationRule({ ...rule(), liar: 1 }).valid);
        assert(!validateMotivationRule({ ...rule(), mergeRule: 'jumlahkan' }).valid);
        assert(!validateMotivationRule({ ...rule(), baseStrengthMilli: -1 }).valid);
        assert(!validateMotivationRule({ ...rule(), triggerEventTypes: [] }).valid);
        assert(!validateMotivationRule({
          ...rule(), requiredNeedBands: [{ needId: 'hunger', band: 'sangat' }],
        }).valid);
        const registry = createMotivationRuleRegistry([
          rule({ ruleId: 'z-rule' }), rule({ ruleId: 'a-rule' }),
        ]);
        assertDeepEqual(registry.ids(), ['a-rule', 'z-rule'], 'urutan leksikal ruleId');
        assertThrows(() => createMotivationRuleRegistry([rule(), rule()]), 'duplikat');
      },
    },
    {
      name: 'B5 §78.3 bandOfNeed batas eksak 25000/75000',
      run() {
        assertEqual(bandOfNeed(0), 'low');
        assertEqual(bandOfNeed(24999), 'low');
        assertEqual(bandOfNeed(25000), 'mid');
        assertEqual(bandOfNeed(74999), 'mid');
        assertEqual(bandOfNeed(75000), 'high');
        assertEqual(bandOfNeed(100000), 'high');
      },
    },
    {
      name: 'B5 §78.3 trigger: tipe event & need band wajib terpenuhi; kandidat eksak (id, expiry, target)',
      run() {
        const candidates = evaluateMotivationTriggers(readView(), triggerEvent(), { rules: [rule()] });
        assertEqual(candidates.length, 1);
        assertEqual(candidates[0].decision, 'create');
        const m = candidates[0].motivation;
        assertEqual(m.id, createMotivationId('npc_000001', 'hunger-seek-food', 'evt_000010', 100));
        assertEqual(m.characterId, 'npc_000001');
        assertEqual(m.motiveType, 'seek-food');
        assertEqual(m.strengthMilli, 70000);
        assertEqual(m.expiresTick, 700, 'createdTick 100 + duration 600');
        assertEqual(m.targetRef, null, 'tanpa target lain di event');
        assertDeepEqual(m.sourceEventIds, ['evt_000010']);
        // Tipe tak cocok → nol kandidat.
        assertEqual(evaluateMotivationTriggers(readView(), triggerEvent({ type: 'LAIN' }), { rules: [rule()] }).length, 0);
        // Band hunger low → nol kandidat.
        const lowView = readView({
          lifeStatesV2: [createLifeStateV2('npc_000001', {
            tick: 0, needsMilli: { hunger: 1000, thirst: 1000, fatigue: 0 },
          })],
        });
        assertEqual(evaluateMotivationTriggers(lowView, triggerEvent(), { rules: [rule()] }).length, 0);
        // Evaluator murni: readView tidak berubah.
        const view = readView();
        const snapshot = JSON.stringify(view);
        evaluateMotivationTriggers(view, triggerEvent(), { rules: [rule()] });
        assertEqual(JSON.stringify(view), snapshot, 'readView immutable');
      },
    },
    {
      name: 'B5 §78.3 kondisi beliefTags & relationshipTags (B6/B10 belum ada → tak terpenuhi tanpa data)',
      run() {
        const beliefRule = rule({ requiredNeedBands: [], requiredBeliefTags: ['takut-gelap'] });
        assertEqual(evaluateMotivationTriggers(readView(), triggerEvent(), { rules: [beliefRule] }).length, 0);
        const withBelief = readView({
          beliefs: [{ ownerId: 'npc_000001', status: 'active', tags: ['takut-gelap', 'x'] }],
        });
        assertEqual(evaluateMotivationTriggers(withBelief, triggerEvent(), { rules: [beliefRule] }).length, 1);
        const withDisputed = readView({
          beliefs: [{ ownerId: 'npc_000001', status: 'disputed', tags: ['takut-gelap'] }],
        });
        assertEqual(evaluateMotivationTriggers(withDisputed, triggerEvent(), { rules: [beliefRule] }).length, 0,
          'belief disputed tidak memenuhi syarat');
        const relRule = rule({ requiredNeedBands: [], requiredRelationshipTags: ['sahabat'] });
        const withRel = readView({
          relationships: [{ characterId: 'npc_000002', otherCharacterId: 'npc_000001', tags: ['sahabat'] }],
        });
        assertEqual(evaluateMotivationTriggers(withRel, triggerEvent(), { rules: [relRule] }).length, 1);
        assertEqual(evaluateMotivationTriggers(readView(), triggerEvent(), { rules: [relRule] }).length, 0);
      },
    },
    {
      name: 'B5 §78.3 merge max: strength tidak turun, sourceEventIds gabung terurut; pengiriman ulang idempoten',
      run() {
        const first = evaluateMotivationTriggers(readView(), triggerEvent(), { rules: [rule()] })[0].motivation;
        const view = readView({ motivations: [first] });
        const merged = evaluateMotivationTriggers(view, triggerEvent({ id: 'evt_000011', timestamp: { tick: 120 } }), {
          rules: [rule({ baseStrengthMilli: 50000 })],
        })[0];
        assertEqual(merged.decision, 'merge');
        assertEqual(merged.strengthMilli, 70000, 'max(70000, 50000)');
        assertDeepEqual(merged.sourceEventIds, ['evt_000010', 'evt_000011']);
        assertEqual(merged.updatedTick, 120);
        // Event sama dikirim ulang → tanpa kandidat (idempoten).
        const again = evaluateMotivationTriggers(view, triggerEvent(), { rules: [rule()] });
        assertEqual(again.length, 0);
      },
    },
    {
      name: 'B5 §78.3 merge capped-additive: jumlah dijepit 100000, tidak pernah akumulasi tak berbatas',
      run() {
        const first = evaluateMotivationTriggers(readView(), triggerEvent(), { rules: [rule()] })[0].motivation;
        const view = readView({ motivations: [first] });
        const merged = evaluateMotivationTriggers(view, triggerEvent({ id: 'evt_000012', timestamp: { tick: 110 } }), {
          rules: [rule({ mergeRule: 'capped-additive', baseStrengthMilli: 50000 })],
        })[0];
        assertEqual(merged.strengthMilli, 100000, 'min(100000, 70000+50000)');
      },
    },
    {
      name: 'B5 §78.3 cooldown: kandidat baru tersupresi dalam jendela cooldown, lolos sesudahnya',
      run() {
        const settled = { ...evaluateMotivationTriggers(readView(), triggerEvent(), { rules: [rule()] })[0].motivation, status: 'satisfied' };
        const view = readView({ motivations: [settled] });
        const coolingRule = rule({ cooldownTicks: 500 });
        const during = evaluateMotivationTriggers(view, triggerEvent({ id: 'evt_000020', timestamp: { tick: 300 } }), { rules: [coolingRule] });
        assertEqual(during.length, 0, 'masih dalam cooldown sejak tick 100');
        const after = evaluateMotivationTriggers(view, triggerEvent({ id: 'evt_000021', timestamp: { tick: 700 } }), { rules: [coolingRule] });
        assertEqual(after.length, 1, 'cooldown lewat pada tick 700');
        assertEqual(after[0].decision, 'create');
      },
    },
    {
      name: 'B5 §78.4 applyMotivationCandidates: create lalu merge pada draft yang sama persis',
      run() {
        const draft = { motivations: [] };
        const created = evaluateMotivationTriggers(readView(), triggerEvent(), { rules: [rule()] });
        const applied1 = applyMotivationCandidates(draft, created);
        assertDeepEqual(applied1, [{ motivationId: created[0].motivation.id, decision: 'create' }]);
        assertEqual(draft.motivations.length, 1);
        const view2 = readView({ motivations: draft.motivations });
        const merged = evaluateMotivationTriggers(view2, triggerEvent({ id: 'evt_000030', timestamp: { tick: 150 } }), {
          rules: [rule({ mergeRule: 'capped-additive', baseStrengthMilli: 10000 })],
        });
        applyMotivationCandidates(draft, merged);
        assertEqual(draft.motivations.length, 1, 'merge tidak menyisipkan entri baru');
        assertEqual(draft.motivations[0].strengthMilli, 80000);
        assertDeepEqual(draft.motivations[0].sourceEventIds, ['evt_000010', 'evt_000030']);
        assertThrows(() => applyMotivationCandidates(draft, created), 'MOTIVATION_DUPLICATE');
      },
    },
    {
      name: 'B5 §78.3 targetRef dari payload.targetRef / target lain; dua karakter subjek independen',
      run() {
        const ev = triggerEvent({
          targetIds: ['npc_000001', 'npc_000002'],
          payload: { targetRef: 'loc:pasar' },
        });
        const view = readView({
          lifeStatesV2: [
            createLifeStateV2('npc_000001', { tick: 0, needsMilli: { hunger: 96000, thirst: 0, fatigue: 0 } }),
            createLifeStateV2('npc_000002', { tick: 0, needsMilli: { hunger: 99000, thirst: 0, fatigue: 0 } }),
          ],
        });
        const candidates = evaluateMotivationTriggers(view, ev, { rules: [rule()] });
        assertEqual(candidates.length, 2);
        assert(candidates.every(c => c.motivation.targetRef === 'loc:pasar'));
        assertDeepEqual(candidates.map(c => c.motivation.characterId), ['npc_000001', 'npc_000002']);
      },
    },
  ];
}
