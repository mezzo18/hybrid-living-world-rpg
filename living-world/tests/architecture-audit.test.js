// Suite Tahap G ronde 2 (D) — architecture audit sebagai gerbang:
// auditFiles murni dari src/tools/architecture-audit.mjs harus GAGAL
// pada direct dispatch, impor privat lintas-domain, akses state penuh,
// dan siklus impor; berkas allowlist terdaftar tetap lolos dengan
// alasan eksplisit. Workflow CI menjalankan checker yang sama
// (node tools/architecture-audit.mjs) — exit code mengikuti ok.
import { auditFiles, ALLOWLIST } from '../../tools/architecture-audit.mjs';
import { assert, assertEqual } from './assert.js';

function rulesOf(report) {
  return [...new Set(report.violations.map(v => v.rule))].sort();
}

export function getArchitectureAuditTests() {
  return [
    {
      name: 'Tahap G2-D1: berkas bersih (impor shared + public-api pemilik) → audit sukses',
      run() {
        const report = auditFiles([
          { path: 'economy/ledger.js', content: "import { computeHash } from '../shared/utilities/hash.js';\nimport { findMap } from '../spatial/public-api.js';\nexport const x = computeHash(findMap);\n" },
          { path: 'spatial/public-api.js', content: 'export function findMap() { return null; }\n' },
        ]);
        assertEqual(report.ok, true, JSON.stringify(report.violations));
        assertEqual(report.violations.length, 0);
        assertEqual(report.info.importCycles.length, 0);
      },
    },
    {
      name: 'Tahap G2-D2: direct dispatchNew di layanan baru → audit gagal aturan R1',
      run() {
        const report = auditFiles([
          { path: 'economy/ledger.js', content: 'export function f(manager, ev, mut) { return manager.dispatchNew(ev, mut); }\n' },
        ]);
        assertEqual(report.ok, false);
        assert(rulesOf(report).includes('R1-direct-dispatch'), JSON.stringify(report.violations));
        assertEqual(report.violations[0].path, 'economy/ledger.js');
      },
    },
    {
      name: 'Tahap G2-D3: impor privat lintas-domain (bukan public-api) → audit gagal aturan R2',
      run() {
        const report = auditFiles([
          { path: 'economy/inventory.js', content: "import { findMap } from '../spatial/map-schema.js';\nexport const y = findMap;\n" },
          { path: 'spatial/map-schema.js', content: 'export function findMap() { return null; }\n' },
        ]);
        assertEqual(report.ok, false);
        assert(rulesOf(report).includes('R2-private-import'), JSON.stringify(report.violations));
      },
    },
    {
      name: 'Tahap G2-D4: akses manager.getState() di layanan baru → audit gagal aturan R3',
      run() {
        const report = auditFiles([
          { path: 'player/player-engine.js', content: 'export function f(manager) { return manager.getState().currentTime; }\n' },
        ]);
        assertEqual(report.ok, false);
        assert(rulesOf(report).includes('R3-manager-state'), JSON.stringify(report.violations));
      },
    },
    {
      name: 'Tahap G2-D5: siklus impor → audit gagal aturan R4 (bukan sekadar info)',
      run() {
        const report = auditFiles([
          { path: 'character/a.js', content: "import { b } from './b.js';\nexport const a = b;\n" },
          { path: 'character/b.js', content: "import { a } from './a.js';\nexport const b = a;\n" },
        ]);
        assertEqual(report.ok, false, 'siklus impor harus menggagalkan audit');
        assert(rulesOf(report).includes('R4-import-cycle'), JSON.stringify(report.violations));
        assertEqual(report.info.importCycles.length, 1);
      },
    },
    {
      name: 'Tahap G2-D6: berkas allowlist terdaftar tetap lolos dan setiap pengecualian beralasan',
      run() {
        const report = auditFiles([
          { path: 'core/world-manager.js', content: 'export class WorldManager { m(ev, mut) { return this.dispatchNew(ev, mut); } s() { return this.getState(); } }\n' },
        ]);
        assertEqual(report.ok, true, JSON.stringify(report.violations));
        for (const [file, reason] of Object.entries(ALLOWLIST)) {
          assert(typeof reason === 'string' && reason.trim().length > 0, 'allowlist ' + file + ' wajib beralasan eksplisit');
        }
        assert(ALLOWLIST['core/world-manager.js'].includes('advanceMinutes'), 'alasan world-manager menyebut compatibility advanceMinutes');
      },
    },
  ];
}
