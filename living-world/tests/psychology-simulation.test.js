// Suite B5 Psychology Simulation — layanan terintegrasi (§78.4):
// applyMotivationEvaluation (create/merge + replay), expiry tepat
// tick & resolusi konflik oleh expiry, resolusi eksplisit, status
// motivasi, stimulus emosi aturan leksikal + clamp + idempotensi,
// decay split invariance lewat helper M2.2.2, snapshot agregat,
// adapter EmotionStateV2, dan jaminan tanpa keputusan kognisi
// otomatis (evaluator murni tidak mengubah hash manager).
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { generatePopulation } from '../character/character-simulation.js';
import { createLifeStateV2 } from '../character/life-state-schema.js';
import { migrateAllLifeStates } from '../character/life-state-migration.js';
import { applyEmotionStimulus } from '../character/emotion-simulation.js';
import {
  adaptEmotionV1ToV2,
  advanceEmotionDecayOnDraft,
  applyInternalConflictEvaluation,
  applyMotivationEvaluation,
  createEmotionStateV2,
  evaluateEmotionStimulus,
  expireMotivations,
  getPsychologySnapshot,
  resolveInternalConflict,
  updateMotivationStatus,
  validateEmotionStateV2,
} from '../psychology/psychology-simulation.js';
import { evaluateMotivationTriggers } from '../psychology/motivation.js';
import { evaluateInternalConflicts } from '../psychology/internal-conflict.js';
import { applyBiologyAdvance } from '../character/biology-simulation.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

const RULES = [{
  ruleId: 'hunger-seek-food',
  triggerEventTypes: ['NEED_THRESHOLD_CROSSED'],
  requiredNeedBands: [{ needId: 'hunger', band: 'high' }],
  requiredBeliefTags: [], requiredRelationshipTags: [],
  motiveType: 'seek-food', baseStrengthMilli: 70000,
  durationTicks: 600, cooldownTicks: 0, mergeRule: 'max', policyVersion: 'tes-v1',
}];

const POLICY = {
  incompatibilities: [
    { motiveTypeA: 'seek-food', motiveTypeB: 'seek-rest', weightMilli: 50000 },
  ],
  motiveGroups: { 'seek-food': 'bertahan-hidup', 'seek-rest': 'bertahan-hidup' },
};

function hungryManager() {
  const w = new WorldManager({ worldId: 'b5-village', seed: 31337 });
  generatePopulation(w, 2);
  migrateAllLifeStates(w);
  return w;
}

function hungerEvent(tick = 0, id = 'evt_000900') {
  return {
    id, type: 'NEED_THRESHOLD_CROSSED', timestamp: { tick },
    targetIds: ['npc_000001'], payload: {},
  };
}

export function getPsychologySimulationTests() {
  return [
    {
      name: 'B5 §78.4 layanan motivasi: create via event resmi + replayEvents persis',
      run() {
        const w = hungryManager();
        // Majukan waktu dunia resmi lalu biologi sampai hunger band high.
        w.advanceMinutes(2280);
        applyBiologyAdvance(w, 'npc_000001', 2280);
        const threshold = w.getState().eventLog.find(e => e.type === 'NEED_THRESHOLD_CROSSED' && e.payload.needId === 'hunger');
        assert(threshold, 'event threshold hunger ada sebagai pemicu');
        const before = w.snapshot();
        const result = applyMotivationEvaluation(w, threshold, { rules: RULES });
        assertEqual(result.ok, true, JSON.stringify(result.result ?? result));
        assertEqual(result.candidates.length, 1);
        assertEqual(result.events[0].type, 'MOTIVATION_CREATED');
        const motives = getPsychologySnapshot('npc_000001', w.getState()).motivations;
        assertEqual(motives.length, 1);
        assertEqual(motives[0].motiveType, 'seek-food');
        const replay = replayEvents(before, canonicalClone(result.events), { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        // Evaluasi ulang event yang sama: kandidat kosong (idempoten), tanpa event baru.
        const hashNow = w.hash();
        const again = applyMotivationEvaluation(w, threshold, { rules: RULES });
        assertEqual(again.candidates.length, 0);
        assertEqual(again.events.length, 0);
        assertEqual(w.hash(), hashNow);
      },
    },
    {
      name: 'B5 §78.4 expiry tepat tick: belum kedaluwarsa di expiresTick-1, kedaluwarsa tepat expiresTick',
      run() {
        const w = hungryManager();
        // Buat motivasi langsung lewat evaluasi readView tiruan pada state manager:
        // hunger V2 awal 20000 (band low) — pakai rule tanpa syarat band untuk tes ini.
        const openRules = [{ ...RULES[0], requiredNeedBands: [], durationTicks: 120 }];
        const created = applyMotivationEvaluation(w, hungerEvent(0), { rules: openRules });
        assertEqual(created.ok, true, JSON.stringify(created.result ?? created));
        const motiveId = created.candidates[0].motivation.id;
        assertEqual(created.candidates[0].motivation.expiresTick, 120);
        assertDeepEqual(expireMotivations(w).expiredIds, [], 'tick 0 belum kedaluwarsa');
        w.advanceMinutes(119);
        assertDeepEqual(expireMotivations(w).expiredIds, []);
        w.advanceMinutes(1);
        const expired = expireMotivations(w);
        assertDeepEqual(expired.expiredIds, [motiveId], 'kedaluwarsa tepat pada expiresTick 120');
        assert(expired.events.some(e => e.type === 'MOTIVATION_EXPIRED'));
        const motive = getPsychologySnapshot('npc_000001', w.getState()).motivations[0];
        assertEqual(motive.status, 'expired');
        assertThrows(() => updateMotivationStatus(w, motiveId, 'active'), 'terminal');
      },
    },
    {
      name: 'B5 §78.3/§78.4 konflik dibuat layanan, ter-resolve oleh expiry motivasi anggota',
      run() {
        const w = hungryManager();
        const rules = [
          { ...RULES[0], requiredNeedBands: [], durationTicks: 60 },
          {
            ruleId: 'fatigue-seek-rest', triggerEventTypes: ['NEED_THRESHOLD_CROSSED'],
            requiredNeedBands: [], requiredBeliefTags: [], requiredRelationshipTags: [],
            motiveType: 'seek-rest', baseStrengthMilli: 40000, durationTicks: null,
            cooldownTicks: 0, mergeRule: 'max', policyVersion: 'tes-v1',
          },
        ];
        applyMotivationEvaluation(w, hungerEvent(0, 'evt_c1'), { rules });
        applyMotivationEvaluation(w, hungerEvent(0, 'evt_c2'), { rules });
        const snap = getPsychologySnapshot('npc_000001', w.getState());
        assertEqual(snap.motivations.length, 2, 'dua motivasi aktif berbeda tipe');
        const created = applyInternalConflictEvaluation(w, 'npc_000001', { policy: POLICY });
        assertEqual(created.created, true, JSON.stringify(created.result ?? created));
        const conflictId = created.evaluation.conflict.id;
        assertEqual(created.evaluation.conflict.tensionMilli, 20000);
        // Idempoten: evaluasi kedua tidak membuat konflik baru.
        const again = applyInternalConflictEvaluation(w, 'npc_000001', { policy: POLICY });
        assertEqual(again.created, false);
        assertEqual(again.evaluation.alreadyExists, true);
        // Expiry seek-food pada tick 60 meresolve konflik.
        w.advanceMinutes(60);
        const expired = expireMotivations(w);
        assertEqual(expired.resolvedConflictIds.length, 1);
        const after = getPsychologySnapshot('npc_000001', w.getState());
        const conflict = after.internalConflicts.find(c => c.id === conflictId);
        assertEqual(conflict.status, 'resolved');
        assert(conflict.resolutionId.startsWith('expired:'), 'resolutionId dari expiry: ' + conflict.resolutionId);
        assertThrows(() => resolveInternalConflict(w, conflictId, 'lagi'), 'tidak berstatus active');
      },
    },
    {
      name: 'B5 §78.4 resolusi eksplisit & updateMotivationStatus',
      run() {
        const w = hungryManager();
        const openRules = [{ ...RULES[0], requiredNeedBands: [], durationTicks: null }];
        applyMotivationEvaluation(w, hungerEvent(0, 'evt_r1'), { rules: openRules });
        const motiveId = getPsychologySnapshot('npc_000001', w.getState()).motivations[0].id;
        const updated = updateMotivationStatus(w, motiveId, 'suppressed');
        assertEqual(updated.ok, true);
        assertEqual(getPsychologySnapshot('npc_000001', w.getState()).motivations[0].status, 'suppressed');
        const noop = updateMotivationStatus(w, motiveId, 'suppressed');
        assertEqual(noop.changed, false);
        assertThrows(() => updateMotivationStatus(w, motiveId, 'expired'), 'satisfied|suppressed|active');
        assertThrows(() => updateMotivationStatus(w, 'mot_hilang', 'active'), 'tidak ditemukan');
        // Reactivate then conflict+resolve explicit:
        updateMotivationStatus(w, motiveId, 'active');
        assertThrows(() => resolveInternalConflict(w, 'cnf_hilang', 'x'), 'tidak ditemukan');
      },
    },
    {
      name: 'B5 §78.3 stimulus emosi: rule leksikal, clamp 0..100, delegasi evaluator M2.2.2',
      run() {
        const readView = {
          characters: [{ identity: { id: 'npc_000001' } }],
          emotions: [{ characterId: 'npc_000001', valence: 90, arousal: 10, lastUpdatedTick: 0, lastStimulusType: null }],
          eventLog: [], currentTime: { tick: 0 },
        };
        const policy = {
          minutesPerHour: 60,
          rules: [
            { ruleId: 'z-rule', eventTypes: ['KEJUTAN'], requiredAppraisalTags: [], valenceDelta: 50, arousalDelta: 10 },
            { ruleId: 'a-rule', eventTypes: ['KEJUTAN'], requiredAppraisalTags: ['mendadak'], valenceDelta: -30, arousalDelta: 5 },
            { ruleId: 'tak-cocok', eventTypes: ['LAIN'], requiredAppraisalTags: [], valenceDelta: 99, arousalDelta: 99 },
          ],
        };
        const result = evaluateEmotionStimulus(readView, {
          eventId: 'evt_s1', eventType: 'KEJUTAN', characterId: 'npc_000001',
          appraisalTags: ['mendadak'], tick: 0,
        }, policy);
        assertDeepEqual(result.appliedRules, ['a-rule', 'z-rule'], 'leksikal ruleId');
        // valence 90 -30 +50 = 110 → clamp 100; arousal 10+5+10=25.
        assertEqual(result.entry.valence, 100);
        assertEqual(result.entry.arousal, 25);
        assertEqual(result.alreadyApplied, false);
        assertEqual(readView.emotions[0].valence, 90, 'evaluator murni tidak mengubah readView');
      },
    },
    {
      name: 'B5 §78.3 stimulus idempoten: eventId tercatat tidak diterapkan ulang',
      run() {
        const w = hungryManager();
        const applied = applyEmotionStimulus(w, {
          characterId: 'npc_000001', stimulusType: 'TES', valenceDelta: 5, arousalDelta: 0,
          sourceEventId: 'evt_stim_1',
        });
        assertEqual(applied.ok, true, JSON.stringify(applied.errors ?? applied));
        const before = w.getEmotion('npc_000001');
        const result = evaluateEmotionStimulus(w.getState(), {
          eventId: 'evt_stim_1', eventType: 'TES', characterId: 'npc_000001', tick: w.getState().currentTime.tick,
        }, { rules: [{ ruleId: 'r', eventTypes: [], requiredAppraisalTags: [], valenceDelta: 50, arousalDelta: 50 }] });
        assertEqual(result.alreadyApplied, true);
        assertEqual(result.entry.valence, before.valence);
        assertDeepEqual(result.appliedRules, []);
      },
    },
    {
      name: 'B5 §78.4 advanceEmotionDecay: split invariance (60+60 == 120) lewat helper M2.2.2',
      run() {
        const base = () => ({
          emotions: [{ characterId: 'npc_000001', valence: 0, arousal: 100, lastUpdatedTick: 0, lastStimulusType: 'x' }],
        });
        const direct = base();
        advanceEmotionDecayOnDraft(direct, 0, 120, { minutesPerHour: 60 });
        const split = base();
        advanceEmotionDecayOnDraft(split, 0, 60, { minutesPerHour: 60 });
        advanceEmotionDecayOnDraft(split, 60, 120, { minutesPerHour: 60 });
        assertDeepEqual(split.emotions, direct.emotions);
        assertEqual(direct.emotions[0].valence, 2, 'decay 1 poin/jam menuju baseline');
        assertEqual(direct.emotions[0].arousal, 98);
        assertThrows(() => advanceEmotionDecayOnDraft(base(), 60, 30, {}), 'fromTick');
      },
    },
    {
      name: 'B5 §78.2 adapter EmotionStateV2: validasi, adaptasi tanpa mengubah V1, baseline',
      run() {
        const v1 = { characterId: 'npc_x', valence: 33, arousal: 44, lastUpdatedTick: 77, lastStimulusType: 'kejut' };
        const v2 = adaptEmotionV1ToV2(v1);
        assertEqual(v2.schemaVersion, 2);
        assertEqual(v2.valence, 33);
        assertEqual(v2.lastStimulusType, 'kejut');
        assert(validateEmotionStateV2(v2).valid);
        assert(!validateEmotionStateV2({ ...v2, valence: 101 }).valid);
        assert(!validateEmotionStateV2({ ...v2, schemaVersion: 1 }).valid);
        assertDeepEqual(createEmotionStateV2('npc_x', { tick: 5 }),
          { characterId: 'npc_x', schemaVersion: 2, valence: 50, arousal: 20, lastUpdatedTick: 5, lastStimulusType: null });
        assertEqual(v1.valence, 33, 'V1 tidak berubah');
      },
    },
    {
      name: 'B5 §78.4 getPsychologySnapshot agregat + tanpa keputusan kognisi otomatis (evaluator murni)',
      run() {
        const w = hungryManager();
        const openRules = [{ ...RULES[0], requiredNeedBands: [], durationTicks: null }];
        applyMotivationEvaluation(w, hungerEvent(0, 'evt_p1'), { rules: openRules });
        const snap = getPsychologySnapshot('npc_000001', w.getState());
        assertEqual(snap.characterId, 'npc_000001');
        assert(snap.personality && snap.personality.characterId === 'npc_000001', 'personality M2.1 ada');
        assert(snap.emotion && snap.emotionV2 && snap.emotionV2.schemaVersion === 2);
        assertEqual(snap.emotionV2.valence, snap.emotion.valence, 'adapter cermin V1');
        assertEqual(snap.motivations.length, 1);
        assertEqual(getPsychologySnapshot('npc_404', w.getState()), null);
        // Evaluator murni tidak mengubah manager sama sekali (tanpa keputusan/event otomatis).
        const hashBefore = w.hash();
        const state = w.getState();
        evaluateMotivationTriggers(state, hungerEvent(0, 'evt_p2'), { rules: openRules });
        evaluateInternalConflicts('npc_000001', state, { policy: POLICY });
        assertEqual(w.hash(), hashBefore, 'evaluasi murni tanpa mutasi/event');
        // Clone isolation: mengubah snapshot tidak mengubah state.
        snap.motivations[0].strengthMilli = 1;
        assertEqual(getPsychologySnapshot('npc_000001', w.getState()).motivations[0].strengthMilli, 70000);
      },
    },
  ];
}
