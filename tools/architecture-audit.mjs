// Pemeriksa statis arsitektur Tahap G (B-transaksi lanjutan, G-B batas
// impor, G-C read barrier): mendeteksi pemakaian langsung jalur
// compatibility (`dispatchNew`/`dispatch`), akses `getState()` manager
// penuh, impor lintas-domain ke berkas implementasi privat di luar
// public-api pemilik, dan siklus impor. Tahap G ronde 2 (D): siklus
// impor adalah PELANGGARAN (R4) yang menggagalkan audit & CI — bukan
// sekadar info. Pengecualian terdaftar eksplisit beralasan
// (ALLOWLIST — berkas di dalamnya dikecualikan dari ketiga aturan
// dengan alasan tercatat per berkas) — bukan daftar diam-diam. Dapat dijalankan di Node
// (`node src/tools/architecture-audit.mjs [root]`) atau di Worker
// Perchance dengan menyuntikkan globalThis.__architectureFs.
// Inti murni: auditFiles([{path, content}]) — tanpa dependensi fs.

export const ALLOWLIST = {
  // Implementasi manager itu sendiri + compatibility advanceMinutes
  // (meta writer eksplisit per situs, keputusan Tahap A).
  'core/world-manager.js': 'manager itu sendiri + compatibility advanceMinutes',
  // Infrastruktur segmen runtime (executePlan/dispatchPlan terkoordinasi).
  'core/world-runtime.js': 'infrastruktur segmen WorldRuntime',
  // Implementasi createManagerReadView (satu-satunya pembaca state penuh
  // yang sah untuk read barrier).
  'core/system-read-view.js': 'implementasi SystemReadView resmi',
  // Implementasi jalur resmi dispatchSystemCommand + executeCommand legacy.
  'core/transaction-context.js': 'implementasi jalur command resmi + executeCommand legacy',
  // Legacy adapter pra-B1 (dipertahankan apa adanya, grup B Tahap G-C).
  'character/character-simulation.js': 'legacy adapter pra-B1',
  'character/emotion-simulation.js': 'legacy adapter pra-B1',
  'character/memory-simulation.js': 'legacy adapter pra-B1',
  'character/register-character.js': 'legacy adapter pra-B1',
  // Store proyeksi read model (grup D: presentation/diagnostic).
  'presentation/world-read-model.js': 'proyeksi read model presentation',
};

// Berkas yang bebas aturan impor lintas-domain (validasi/replay harus
// menjangkau semua domain; persistence terikat kontrak envelope).
const IMPORT_EXEMPT = new Set([
  'core/state-validator.js',
  'core/event-replay.js',
]);

const IMPORT_PATTERNS = [
  /(?:from\s*|import\s*|import\s*\(\s*)'([^']+)'/g,
  /(?:from\s*|import\s*|import\s*\(\s*)"([^"]+)"/g,
];

function isCommentLine(line) {
  const t = line.trim();
  return t.startsWith('//') || t.startsWith('/*') || t.startsWith('*');
}

function domainOf(relPath) {
  const parts = relPath.split('/');
  return parts.length > 1 ? parts[0] : '';
}

function resolveImport(fromRel, spec) {
  if (!spec.startsWith('.')) return null; // paket eksternal: di luar cakupan aturan domain
  const baseParts = fromRel.split('/').slice(0, -1);
  const out = [...baseParts];
  for (const seg of spec.split('/')) {
    if (seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  let resolved = out.join('/');
  if (!/\.(js|mjs)$/.test(resolved)) resolved += '.js';
  return resolved;
}

export function auditFiles(files) {
  const violations = [];
  const graph = new Map(); // relPath -> Set(relPath ter-resolve)
  for (const { path, content } of files) {
    const rel = path; // path relatif terhadap root living-world, mis. economy/ledger.js
    const allowReason = ALLOWLIST[rel];
    const importExempt = IMPORT_EXEMPT.has(rel)
      || rel === 'index.js'
      || rel.startsWith('persistence/');
    const fromDomain = domainOf(rel);
    const targets = new Set();
    const lines = String(content).split('\n');
    lines.forEach((line, idx) => {
      if (isCommentLine(line)) return;
      const lineNo = idx + 1;
      if (!allowReason) {
        if (/\.(dispatchNew|dispatch)\s*\(/.test(line)) {
          violations.push({ rule: 'R1-direct-dispatch', path: rel, line: lineNo, detail: 'pemakaian langsung dispatchNew/dispatch di luar jalur command resmi & daftar compatibility' });
        }
        if (/\.getState\s*\(/.test(line) || /\bmanager\.state\b/.test(line)) {
          violations.push({ rule: 'R3-manager-state', path: rel, line: lineNo, detail: 'akses state penuh manager (getState/manager.state) di luar SystemReadView & daftar pengecualian' });
        }
      }
      for (const pattern of IMPORT_PATTERNS) {
        pattern.lastIndex = 0;
        let m;
        while ((m = pattern.exec(line)) !== null) {
          const spec = m[1];
          const resolved = resolveImport(rel, spec);
          if (!resolved) continue;
          targets.add(resolved);
          if (importExempt || allowReason) continue;
          const targetDomain = domainOf(resolved);
          if (!targetDomain || targetDomain === fromDomain) continue;
          if (targetDomain === 'shared' || targetDomain === 'core') continue;
          if (resolved === 'index.js') continue;
          const base = resolved.split('/').pop();
          if (base === 'public-api.js') continue;
          violations.push({
            rule: 'R2-private-import', path: rel, line: lineNo,
            detail: 'impor lintas-domain ke berkas privat: ' + spec + ' (wajib lewat public-api.js pemilik domain)' ,
          });
        }
      }
    });
    graph.set(rel, targets);
  }
  // Siklus impor adalah pelanggaran R4 dan memblokir audit arsitektur.
  const cycles = [];
  const seen = new Set();
  const state = new Map(); // 0 unvisited, 1 in-stack, 2 done
  const stack = [];
  const visit = (node) => {
    state.set(node, 1);
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      if (!graph.has(next)) continue;
      const s = state.get(next) ?? 0;
      if (s === 1) {
        const cycle = stack.slice(stack.indexOf(next)).concat(next);
        const key = [...new Set(cycle)].sort().join('|');
        if (!seen.has(key)) { seen.add(key); cycles.push(cycle); }
      } else if (s === 0) {
        visit(next);
      }
    }
    stack.pop();
    state.set(node, 2);
  };
  for (const node of graph.keys()) if ((state.get(node) ?? 0) === 0) visit(node);
  // Siklus impor adalah pelanggaran (Tahap G ronde 2, D): audit gagal
  // bila ada siklus, dan daftarnya tetap tersedia di info.importCycles.
  for (const cycle of cycles) {
    violations.push({
      rule: 'R4-import-cycle',
      path: cycle[0],
      line: 0,
      detail: 'siklus impor: ' + cycle.join(' -> '),
    });
  }
  return {
    ok: violations.length === 0,
    checkedFiles: files.length,
    violations,
    info: { importCycles: cycles, allowlist: ALLOWLIST },
  };
}

async function collectViaInjectedFs(fsLike) {
  const all = await fsLike.listFiles();
  const prefix = 'src/living-world/';
  const entries = all
    .map(f => (typeof f === 'string' ? f : f.path))
    .filter(p => p.startsWith(prefix) && p.endsWith('.js') && !p.startsWith(prefix + 'tests/'));
  const files = [];
  for (const p of entries) {
    files.push({ path: p.slice(prefix.length), content: await fsLike.readTextFile(p) });
  }
  return files;
}

async function collectViaNodeFs(root) {
  // Specifier via variabel agar bundler browser/esbuild tidak mencoba
  // me-resolve modul Node yang hanya dipakai saat dijalankan langsung
  // dengan Node (CI); di browser fungsi ini tidak pernahdipanggil.
  const nodeFsSpecifier = 'node:fs/promises';
  const fsp = await import(nodeFsSpecifier);
  const files = [];
  async function walk(dir, relBase) {
    const names = await fsp.readdir(dir, { withFileTypes: true });
    for (const n of names) {
      if (n.isDirectory()) {
        if (relBase === '' && n.name === 'tests') continue;
        await walk(dir.replace(/\/$/, '') + '/' + n.name, relBase ? relBase + '/' + n.name : n.name);
      } else if (n.name.endsWith('.js')) {
        const rel = relBase ? relBase + '/' + n.name : n.name;
        files.push({ path: rel, content: await fsp.readFile(dir.replace(/\/$/, '') + '/' + n.name, 'utf8') });
      }
    }
  }
  await walk(root, '');
  return files;
}

export async function runAudit(rootHint) {
  if (globalThis.__architectureFs) {
    return auditFiles(await collectViaInjectedFs(globalThis.__architectureFs));
  }
  const root = rootHint ?? new URL('../living-world/', import.meta.url).pathname;
  return auditFiles(await collectViaNodeFs(root));
}

const isMain = typeof process !== 'undefined'
  && process.argv
  && new URL(import.meta.url).pathname === process.argv[1];
if (isMain) {
  const report = await runAudit(process.argv[2]);
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}
