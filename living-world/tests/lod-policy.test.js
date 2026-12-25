// Suite B13 LOD & Profiling (§91): default FULL tanpa kecuali;
// kelas kritis tak pernah di-LOD; policy yang mengizinkan
// agregasi tetap menghormati critical; harness ekuivalensi
// full-vs-aggregate (termasuk kasus patah yang harus ditolak);
// profiling deterministik antar repetisi (hash identik).
import { WorldManager } from '../core/world-manager.js';
import {
  CRITICAL_KINDS,
  DEFAULT_LOD_POLICY,
  compareFullVsAggregate,
  createLodPolicy,
  explainLodDecision,
  isLodEnabled,
  resolveLodClass,
} from '../performance/lod-policy.js';
import {
  formatProfileReport,
  profileSimulation,
  summarizeProfileResults,
} from '../performance/profiling.js';
import { assert, assertEqual, assertThrows } from './assert.js';

// Sistem mainan deterministik dengan akrual remainder terbawa
// (pola regenerasi §86.1): stepping per-tick vs rumus agregat.
function fullRunner(input) {
  let quantity = input.startQty;
  let remainder = 0;
  for (let tick = input.fromTick; tick < input.toTick; tick += 1) {
    const total = input.rateNum + remainder;
    quantity += Math.floor(total / input.rateDen);
    remainder = total % input.rateDen;
  }
  return { quantity, remainder };
}
function aggregateRunner(input) {
  const delta = input.toTick - input.fromTick;
  const total = input.rateNum * delta;
  return {
    quantity: input.startQty + Math.floor(total / input.rateDen),
    remainder: total % input.rateDen,
  };
}
function brokenAggregateRunner(input) {
  const result = aggregateRunner(input);
  return { quantity: result.quantity + 1, remainder: result.remainder };
}

export function getLodPolicyTests() {
  return [
    {
      name: 'B13 §91.2 default FULL untuk semua entitas; LOD disabled secara default',
      run() {
        assertEqual(DEFAULT_LOD_POLICY.defaultClass, 'FULL');
        assertEqual(isLodEnabled(DEFAULT_LOD_POLICY), false);
        assertEqual(resolveLodClass(DEFAULT_LOD_POLICY, {}), 'FULL');
        assertEqual(resolveLodClass(DEFAULT_LOD_POLICY, { aggregatable: true }), 'FULL');
        assertEqual(explainLodDecision(DEFAULT_LOD_POLICY, { aggregatable: true }).reason,
          'aggregated-not-enabled');
        assertEqual(resolveLodClass(DEFAULT_LOD_POLICY, { dormantable: true }), 'FULL');
        assertThrows(() => createLodPolicy({ policyVersion: 'x', defaultClass: 'AGGREGATED' }),
          'LOD_DEFAULT_NOT_FULL');
      },
    },
    {
      name: 'B13 §91.2 kelas kritis tak pernah di-LOD-kan walau policy mengizinkan',
      run() {
        const permissive = createLodPolicy({
          policyVersion: 'lod-longgar', allowAggregated: true, allowDormant: true,
        });
        for (const kind of CRITICAL_KINDS) {
          const decision = explainLodDecision(permissive, { aggregatable: true, criticalKinds: [kind] });
          assertEqual(decision.lodClass, 'FULL', kind);
          assertEqual(decision.reason, 'critical-entity');
        }
        assertEqual(explainLodDecision(permissive, { critical: true, dormantable: true }).lodClass, 'FULL');
        assertEqual(resolveLodClass(permissive, { aggregatable: true }), 'AGGREGATED');
        assertEqual(resolveLodClass(permissive, { dormantable: true }), 'DORMANT');
        assertEqual(isLodEnabled(permissive), true);
      },
    },
    {
      name: 'B13 §91.3 harness ekuivalensi full-vs-aggregate: akrual remainder terbawa identik termasuk boundary',
      run() {
        const cases = [
          { caseId: 'nol', input: { startQty: 100, rateNum: 7, rateDen: 60, fromTick: 0, toTick: 0 } },
          { caseId: 'satu-tick', input: { startQty: 0, rateNum: 7, rateDen: 60, fromTick: 0, toTick: 1 } },
          { caseId: 'crossing', input: { startQty: 0, rateNum: 7, rateDen: 60, fromTick: 0, toTick: 9 } },
          { caseId: 'panjang', input: { startQty: 500, rateNum: 13, rateDen: 60, fromTick: 40, toTick: 1000 } },
          { caseId: 'habis-dibagi', input: { startQty: 3, rateNum: 60, rateDen: 60, fromTick: 5, toTick: 8 } },
        ];
        const proof = compareFullVsAggregate({ fullRunner, aggregateRunner, cases });
        assertEqual(proof.equivalent, true, JSON.stringify(proof.results));
        const broken = compareFullVsAggregate({ fullRunner, aggregateRunner: brokenAggregateRunner, cases });
        assertEqual(broken.equivalent, false, 'ekuivalensi patah harus ditolak (LOD tetap disabled)');
      },
    },
    {
      name: 'B13 §91.1 summarizeProfileResults murni: median, hash identik, peak memory',
      run() {
        const summary = summarizeProfileResults([
          { index: 0, ok: true, elapsedMs: 30, hash: 'abc', eventCount: 10, memoryBytes: 100 },
          { index: 1, ok: true, elapsedMs: 10, hash: 'abc', eventCount: 10, memoryBytes: 250 },
          { index: 2, ok: true, elapsedMs: 20, hash: 'abc', eventCount: 10, memoryBytes: 150 },
        ]);
        assertEqual(summary.medianMs, 20);
        assertEqual(summary.minMs, 10);
        assertEqual(summary.maxMs, 30);
        assertEqual(summary.hashesIdentical, true);
        assertEqual(summary.peakMemoryBytes, 250);
        const divergent = summarizeProfileResults([
          { index: 0, ok: true, elapsedMs: 5, hash: 'a', eventCount: 1, memoryBytes: null },
          { index: 1, ok: true, elapsedMs: 7, hash: 'b', eventCount: 1, memoryBytes: null },
        ]);
        assertEqual(divergent.hashesIdentical, false);
        assertEqual(divergent.medianMs, 6);
      },
    },
    {
      name: 'B13 §91.1/§91.3 profileSimulation: 3 repetisi simulasi identik → hash sama; laporan memuat field wajib',
      async run() {
        const profile = await profileSimulation({
          label: 'smoke-60-menit',
          seed: 2901,
          npcCount: 2,
          repetitions: 3,
          runOnce: async () => {
            const w = new WorldManager({ worldId: 'b13-profiling', seed: 2901 });
            w.advanceMinutes(60);
            return { ok: true, hash: w.hash(), eventCount: w.getState().eventLog.length };
          },
        });
        assertEqual(profile.repetitions, 3);
        assertEqual(profile.hashesIdentical, true, 'perubahan performa tak mengubah output');
        assertEqual(profile.allOk, true);
        assert(typeof profile.medianMs === 'number' && profile.medianMs >= 0);
        const report = formatProfileReport(profile);
        assert(report.includes('smoke-60-menit'));
        assert(report.includes('hashesIdentical: true'));
        assert(report.includes('seed: 2901'));
      },
    },
  ];
}
