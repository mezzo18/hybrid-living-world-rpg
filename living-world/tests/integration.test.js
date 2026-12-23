// M0.1.1 §5 — Integrated Deterministic Testing acceptance tests.
import { runIntegratedScenario } from './integration-scenario.js';
import { ENGINE_VERSION } from '../core/world-manager.js';
import { assert, assertDeepEqual, assertEqual } from './assert.js';

export function getIntegrationTests() {
  return [
    {
      name: 'skenario integrasi: jalur terus vs restore-and-continue berakhir identik di semua komponen',
      async run() {
        const s = await runIntegratedScenario(12345);
        assertEqual(s.engineVersion, ENGINE_VERSION);
        assert(s.allEqual, 'semua komponen harus sama; firstDifference=' + String(s.firstDifference) + ' comparisons=' + JSON.stringify(s.comparisons));
        assertEqual(s.firstDifference, null);
        assertEqual(s.a.finalHash, s.b.finalHash);
        assertEqual(s.a.rngState.state, s.b.rngState.state);
        assertEqual(s.a.rngState.calls, s.b.rngState.calls);
        assertDeepEqual(s.a.eventIds, s.b.eventIds);
        assertDeepEqual(s.a.transactionResults, s.b.transactionResults);
      },
    },
    {
      name: 'restore integrity: riwayat snapshot utuh di depan, urutan terjaga, tanpa duplikasi event',
      async run() {
        const s = await runIntegratedScenario(12345);
        assert(s.restoreOk, 'restoreChecks harus semua true: ' + JSON.stringify(s.restoreChecks));
        assert(s.replayOk, 'alias kompatibilitas replayOk harus tetap true');
        assertDeepEqual(s.restoreChecks, s.replayChecks);
        assertDeepEqual(s.b.eventIds.slice(0, s.snapshot.eventIds.length), s.snapshot.eventIds);
        assertEqual(new Set(s.b.eventIds).size, s.b.eventIds.length);
        assertEqual(s.snapshot.eventCount, 3);
        assertEqual(s.snapshot.savedAtTick, 360);
      },
    },
    {
      name: 'transaksi gagal yang disuntikkan (worldId salah + RNG rollback) tidak mengganggu kesetaraan A/B',
      async run() {
        const s = await runIntegratedScenario(12345, { injectFailures: true });
        assert(s.allEqual, 'dengan injeksi kegagalan A/B harus tetap identik: ' + JSON.stringify(s.comparisons));
        assert(s.comparisons.rngStateEqual, 'RNG state harus sama — kegagalan tidak boleh menggeser stream');
        assert(s.comparisons.finalHashEqual);
        assert(s.replayOk);
      },
    },
  ];
}
