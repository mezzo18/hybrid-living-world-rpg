// Suite B4 LifeState — schema V2 & biology rules (Blueprint v1.4
// §77.1–77.2): validasi tertutup, aritmetika drift rasional eksak
// (1+59 = 60, 3×20 = 60, rate negatif bertanda), batas 0/100000,
// tick crossing threshold eksak (diverifikasi brute-force), urutan
// threshold satu tick stabil, profil kompatibilitas m1.1-compat-v1.
import {
  HEALTH_PENALTY_CADENCE_TICKS,
  HEALTH_PENALTY_MILLI_PER_CADENCE,
  HEALTH_PENALTY_NEED_THRESHOLD_MILLI,
  LEGACY_COMPAT_PROFILE_ID,
  LEGACY_RECOVERY_DELTAS_MILLI,
  computeDrift,
  computeRecovery,
  computeThresholdCrossingTick,
  createLegacyCompatNeedDefinitions,
  createNeedDefinitionRegistry,
  evaluateThresholdTransitions,
  initialThresholdFlags,
  resolveNeedDefinitions,
  validateNeedDefinition,
} from '../character/biology-rules.js';
import {
  createLifeStateV2,
  createNeedStateV2,
  validateLifeStateV2,
  validateNeedStateV2,
} from '../character/life-state-schema.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function stepDrift(valueMilli, remainderNumerator, rate, den, ticks) {
  let v = valueMilli;
  let r = remainderNumerator;
  for (let i = 0; i < ticks; i++) {
    const d = computeDrift(v, r, rate, den, 1);
    v = d.valueMilli;
    r = d.remainderNumerator;
  }
  return { valueMilli: v, remainderNumerator: r };
}

export function getLifeStateTests() {
  return [
    {
      name: 'B4 §77.2 profil m1.1-compat-v1 persis: rate hourly legacy & recovery & penalti',
      run() {
        const registry = createLegacyCompatNeedDefinitions();
        assertEqual(LEGACY_COMPAT_PROFILE_ID, 'm1.1-compat-v1');
        assertDeepEqual(
          { n: registry.get('hunger').driftNumeratorPerMinute, d: registry.get('hunger').driftDenominator },
          { n: 2000, d: 60 }, 'hunger +2000/60');
        assertEqual(registry.get('thirst').driftNumeratorPerMinute, 3000);
        assertEqual(registry.get('fatigue').driftNumeratorPerMinute, 4000);
        assertDeepEqual(LEGACY_RECOVERY_DELTAS_MILLI, {
          EAT: { hunger: -60000 }, DRINK: { thirst: -70000 },
          SLEEP: { fatigue: -18000 }, REST: { fatigue: -8000 },
        });
        assertEqual(HEALTH_PENALTY_MILLI_PER_CADENCE, 1000);
        assertEqual(HEALTH_PENALTY_NEED_THRESHOLD_MILLI, 95000);
        assertEqual(HEALTH_PENALTY_CADENCE_TICKS, 60);
        assertThrows(() => createNeedDefinitionRegistry([
          registry.get('hunger'), registry.get('hunger'),
        ]), 'duplikat');
      },
    },
    {
      name: 'B4 §77.2 validasi NeedDefinition tertutup',
      run() {
        const good = createLegacyCompatNeedDefinitions().get('hunger');
        assert(validateNeedDefinition(good).valid);
        assert(!validateNeedDefinition({ ...good, liar: 1 }).valid, 'field asing');
        const missing = { ...good }; delete missing.unit;
        assert(!validateNeedDefinition(missing).valid, 'field hilang');
        assert(!validateNeedDefinition({ ...good, maxMilli: 99999 }).valid);
        assert(!validateNeedDefinition({ ...good, driftDenominator: 0 }).valid);
        assert(!validateNeedDefinition({ ...good, driftNumeratorPerMinute: 1.5 }).valid);
        assert(!validateNeedDefinition({ ...good, recoveryActionIds: ['EAT', 'EAT'] }).valid);
        assert(!validateNeedDefinition({
          ...good,
          thresholdRules: [
            { thresholdMilli: 1, direction: 'rising', effectId: 'x', cooldownTicks: 0 },
            { thresholdMilli: 2, direction: 'rising', effectId: 'x', cooldownTicks: 0 },
          ],
        }).valid, 'effectId+direction ganda');
        assert(validateNeedDefinition({ ...good, driftNumeratorPerMinute: -250 }).valid, 'rate negatif sah');
        assertEqual(resolveNeedDefinitions(null).get('hunger').id, 'hunger', 'null → profil kompat');
        assertEqual(resolveNeedDefinitions([good]).get('hunger').id, 'hunger', 'array → registry');
      },
    },
    {
      name: 'B4 §77.2 drift rasional: 1+59 == 60 dan remainder persisten tanpa float',
      run() {
        const one = computeDrift(20000, 0, 2000, 60, 1);
        assertDeepEqual(one, { valueMilli: 20033, remainderNumerator: 20, deltaMilli: 33 });
        const split = computeDrift(one.valueMilli, one.remainderNumerator, 2000, 60, 59);
        const direct = computeDrift(20000, 0, 2000, 60, 60);
        assertEqual(split.valueMilli, 22000);
        assertEqual(split.valueMilli, direct.valueMilli, '1+59 == 60');
        assertEqual(split.remainderNumerator, direct.remainderNumerator);
        assertThrows(() => computeDrift(0, 60, 2000, 60, 1), 'remainder');
        assertThrows(() => computeDrift(0, 0, 2000, 60, -1), 'deltaTicks');
      },
    },
    {
      name: 'B4 §77.2 drift rasional: 3×20 == 60 untuk ketiga need legacy',
      run() {
        for (const [start, rate] of [[20000, 2000], [20000, 3000], [15000, 4000]]) {
          let v = start; let r = 0;
          for (let i = 0; i < 3; i++) {
            const d = computeDrift(v, r, rate, 60, 20);
            v = d.valueMilli; r = d.remainderNumerator;
          }
          const direct = computeDrift(start, 0, rate, 60, 60);
          assertEqual(v, direct.valueMilli, '3×20 == 60 rate ' + rate);
          assertEqual(r, direct.remainderNumerator);
          assertEqual(r, 0, 'remainder habis pada 60 untuk rate legacy');
        }
      },
    },
    {
      name: 'B4 §77.2 rate negatif bertanda: sisa negatif & chunk invariance',
      run() {
        const direct = computeDrift(50000, 0, -500, 60, 60);
        assertDeepEqual(direct, { valueMilli: 49500, remainderNumerator: 0, deltaMilli: -500 });
        const one = computeDrift(50000, 0, -500, 60, 1);
        assertEqual(one.valueMilli, 49992);
        assertEqual(one.remainderNumerator, -20, 'trunc ke nol: sisa negatif');
        const split = computeDrift(one.valueMilli, one.remainderNumerator, -500, 60, 59);
        assertEqual(split.valueMilli, direct.valueMilli, '1+59 == 60 pada rate negatif');
        assertEqual(split.remainderNumerator, 0);
      },
    },
    {
      name: 'B4 §77.2 batas nilai 0/100000 & recovery clamp dua arah',
      run() {
        assertEqual(computeDrift(99900, 0, 2000, 60, 60).valueMilli, 100000, 'clamp atas');
        assertEqual(computeDrift(100, 0, -2000, 60, 60).valueMilli, 0, 'clamp bawah');
        assertEqual(computeRecovery(90000, -60000), 30000, 'EAT compat');
        assertEqual(computeRecovery(10000, -60000), 0, 'recovery tidak negatif');
        assertEqual(computeRecovery(99000, 60000), 100000, 'recovery tidak lewat atas');
        assertThrows(() => computeDrift(100001, 0, 1, 60, 1), 'valueMilli');
      },
    },
    {
      name: 'B4 §77.2 tick crossing threshold eksak (rising, falling, remainder negatif) vs brute-force',
      run() {
        const hunger = createLegacyCompatNeedDefinitions().get('hunger');
        const rule = hunger.thresholdRules[0];
        // Rising: 94000 → 95000 pada rate 2000/60 tepat di tick +30.
        const tick = computeThresholdCrossingTick(94000, 0, hunger, rule, 1000);
        assertEqual(tick, 1030);
        assertEqual(stepDrift(94000, 0, 2000, 60, 29).valueMilli < 95000, true, 'tick-1 belum melewati');
        assertEqual(stepDrift(94000, 0, 2000, 60, 30).valueMilli >= 95000, true, 'tick crossing mencapai');
        // Remainder negatif: mulai dari sisa -20.
        const tick2 = computeThresholdCrossingTick(94900, -20, hunger, rule, 0);
        const stepped = stepDrift(94900, -20, 2000, 60, tick2);
        assertEqual(stepped.valueMilli >= 95000, true, 'dengan remainder negatif mencapai pada tick hitung');
        assertEqual(stepDrift(94900, -20, 2000, 60, tick2 - 1).valueMilli < 95000, true, 'satu tick sebelumnya belum');
        // Sudah melewati / rate salah arah → null.
        assertEqual(computeThresholdCrossingTick(95000, 0, hunger, rule, 0), null);
        const negativeDef = { ...hunger, driftNumeratorPerMinute: -100 };
        assertEqual(computeThresholdCrossingTick(1000, 0, negativeDef, rule, 0), null);
        // Falling: def custom rate -3000/60, 50000 → 40000.
        const fallingDef = {
          ...hunger, id: 'custom', driftNumeratorPerMinute: -3000,
          thresholdRules: [{ thresholdMilli: 40000, direction: 'falling', effectId: 'low', cooldownTicks: 0 }],
        };
        const fRule = fallingDef.thresholdRules[0];
        const fTick = computeThresholdCrossingTick(50000, 0, fallingDef, fRule, 7);
        assertEqual(stepDrift(50000, 0, -3000, 60, fTick - 7).valueMilli <= 40000, true);
        assertEqual(stepDrift(50000, 0, -3000, 60, fTick - 7 - 1).valueMilli > 40000, true);
        assertEqual(computeThresholdCrossingTick(40000, 0, fallingDef, fRule, 0), null, 'sudah di threshold');
      },
    },
    {
      name: 'B4 §77.2 transisi threshold: urutan satu tick stabil, flag, re-cross setelah reset',
      run() {
        const def = {
          id: 'energy', unit: 'milli-point', minMilli: 0, maxMilli: 100000,
          urgencyDirection: 'higher', driftNumeratorPerMinute: 6000, driftDenominator: 60,
          recoveryActionIds: [],
          thresholdRules: [
            { thresholdMilli: 90000, direction: 'rising', effectId: 'z-last', cooldownTicks: 0 },
            { thresholdMilli: 80000, direction: 'rising', effectId: 'a-first', cooldownTicks: 0 },
            { thresholdMilli: 80000, direction: 'rising', effectId: 'm-mid', cooldownTicks: 0 },
          ],
          policyVersion: 'tes',
        };
        const flags0 = initialThresholdFlags(70000, def);
        const t1 = evaluateThresholdTransitions(70000, 95000, flags0, def);
        assertDeepEqual(t1.crossings.map(c => c.effectId), ['a-first', 'm-mid', 'z-last'],
          'thresholdMilli naik lalu effectId');
        assertDeepEqual(t1.flags, { 'z-last': true, 'a-first': true, 'm-mid': true });
        const t2 = evaluateThresholdTransitions(95000, 96000, t1.flags, def);
        assertEqual(t2.crossings.length, 0, 'tidak berulang saat masih melewati');
        const t3 = evaluateThresholdTransitions(96000, 70000, t2.flags, def);
        assertDeepEqual(t3.flags, { 'z-last': false, 'a-first': false, 'm-mid': false });
        const t4 = evaluateThresholdTransitions(70000, 81000, t3.flags, def);
        assertDeepEqual(t4.crossings.map(c => c.effectId), ['a-first', 'm-mid'], 're-cross setelah reset');
      },
    },
    {
      name: 'B4 §77.1 validasi NeedStateV2: batas, sisa vs denominator, schema tertutup',
      run() {
        assert(validateNeedStateV2(createNeedStateV2(0, 0), 60).valid);
        assert(validateNeedStateV2(createNeedStateV2(100000, 5), 60).valid);
        assert(!validateNeedStateV2({ ...createNeedStateV2(1, 0), valueMilli: -1 }).valid);
        assert(!validateNeedStateV2({ ...createNeedStateV2(1, 0), valueMilli: 100001 }).valid);
        assert(!validateNeedStateV2({ ...createNeedStateV2(1, 0), valueMilli: 1.5 }).valid);
        const negativeRemainder = { valueMilli: 10, remainderNumerator: -59, lastUpdatedTick: 0, thresholdFlags: {} };
        assert(validateNeedStateV2(negativeRemainder, 60).valid, 'sisa negatif dalam |.|<den valid');
        assert(!validateNeedStateV2({ ...negativeRemainder, remainderNumerator: -60 }, 60).valid);
        assert(!validateNeedStateV2({ ...negativeRemainder, liar: 1 }).valid);
        assert(!validateNeedStateV2({ ...negativeRemainder, thresholdFlags: { x: 'ya' } }).valid);
        assertThrows(() => createNeedStateV2(100001, 0), 'valueMilli');
      },
    },
    {
      name: 'B4 §77.1 validasi LifeStateV2 tertutup & konsistensi activity',
      run() {
        const entry = createLifeStateV2('npc_000001', {
          tick: 10, needsMilli: { hunger: 20000, thirst: 20000, fatigue: 15000 }, ageTicks: 5000,
        });
        assert(validateLifeStateV2(entry).valid);
        assert(validateLifeStateV2(entry, { currentTick: 10 }).valid);
        assert(!validateLifeStateV2(entry, { currentTick: 9 }).valid, 'lastUpdatedTick > currentTick');
        assert(!validateLifeStateV2({ ...entry, liar: 1 }).valid, 'field asing');
        const missing = { ...entry }; delete missing.jobRef;
        assert(!validateLifeStateV2(missing).valid, 'field hilang');
        assert(!validateLifeStateV2({ ...entry, schemaVersion: 1 }).valid);
        assert(!validateLifeStateV2({ ...entry, status: 'tidur' }).valid);
        assert(!validateLifeStateV2({ ...entry, healthMilli: 100001 }).valid);
        assert(!validateLifeStateV2({
          ...entry,
          activity: { ...entry.activity, completionTick: 5 },
        }).valid, 'completionTick < startedTick');
        assert(!validateLifeStateV2({
          ...entry, needs: { hunger: entry.needs.hunger, thirst: entry.needs.thirst },
        }, { needDefinitions: createLegacyCompatNeedDefinitions() }).valid, 'need terdaftar hilang');
        assert(!validateLifeStateV2({
          ...entry, needs: { ...entry.needs, energi: createNeedStateV2(1, 10) },
        }, { needDefinitions: createLegacyCompatNeedDefinitions() }).valid, 'need tak terdaftar');
      },
    },
    {
      name: 'B4 §77.1 factory createLifeStateV2: nilai awal eksplisit & flag awal tanpa efek retroaktif',
      run() {
        const entry = createLifeStateV2('npc_x', {
          tick: 0, needsMilli: { hunger: 96000, thirst: 1000, fatigue: 0 }, healthMilli: 42000,
        });
        assertEqual(entry.needs.hunger.thresholdFlags['starvation-health-penalty'], true, 'flag awal dari nilai');
        assertEqual(entry.needs.thirst.thresholdFlags['starvation-health-penalty'], false);
        assertEqual(entry.healthMilli, 42000);
        assertEqual(entry.schemaVersion, 2);
        assertThrows(() => createLifeStateV2('npc_x', { needsMilli: { hunger: 1 } }), 'needsMilli');
        assertThrows(() => createLifeStateV2('npc_x', {
          needsMilli: { hunger: 1, thirst: 1, fatigue: 1, energi: 1 },
        }), 'terdaftar');
        assertThrows(() => createLifeStateV2('', {}), 'characterId');
      },
    },
  ];
}
