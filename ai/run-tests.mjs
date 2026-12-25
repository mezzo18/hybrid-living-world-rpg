// run-tests.mjs — Independent test runner (di luar Perchance).
//
// Menjalankan SELURUH test suite dari bundle engine yang DIPUBLIKASIKAN
// (default: URL publik di bawah; dapat diganti path lokal / URL mana pun),
// lalu mencetak SATU objek JSON ke stdout. Tidak ada hasil yang disalin dari
// report mana pun — semua field dihitung dari eksekusi langsung bundle.
//
// Kebutuhan runtime:
// - Node.js >= 20 (fetch global + dynamic import data: URL; tanpa npm install), atau
// - Worker/browser modern dengan ES modules + dynamic import (untuk pengujian
//   programatik: import { main } lalu panggil main([...argv])).
//
// Tanpa akun Perchance. Tanpa localStorage/IndexedDB pengguna: engine yang
// diuji memakai database memori internal suite-nya sendiri.
//
// Pemakaian:
//   node run-tests.mjs [bundleUrl|bundlePath] [--twice] [--seed=12345]
// Contoh:
//   node run-tests.mjs
//   node run-tests.mjs https://user.uploads.dev/file/5fe21f86e45143755550141f7257e3a3.js
//   node run-tests.mjs ./m0-test-bundle.js --twice
//
// Exit code (Node): 0 bila ok, 1 bila ada tes gagal / bundle tidak dapat dimuat.
//
// Skema output (field wajib):
//   engineVersion     dari export ENGINE_VERSION bundle
//   testSuiteVersion  dari export TEST_SUITE_VERSION bundle
//   runtime           'node/<versi>' | 'browser/...' | 'worker'
//   total, passed, failed   dari runM0Tests() bundle
//   skipped           0 — harness suite tidak mengenal konsep skip; semua tes
//                     yang terdaftar selalu dijalankan setiap run
//   goldenHash        finalHash skenario emas (seed 12345) dihitung ulang dari bundle
//   finalHash         finalHash skenario pada seed yang diminta (--seed)
//   failureDetails    [{suite, name, detail}] untuk tes yang gagal ([] bila semua lulus)
// Field tambahan: kind, source, seed, ok, goldenMatch (null bila seed != 12345),
// secondRun (bila --twice: ringkasan run kedua + identical berbanding run pertama).

export const DEFAULT_BUNDLE_URL = 'https://user.uploads.dev/file/5fe21f86e45143755550141f7257e3a3.js';

function detectRuntime() {
  if (typeof process !== 'undefined' && process.versions && process.versions.node) {
    return 'node/' + process.versions.node;
  }
  if (typeof navigator !== 'undefined' && navigator.userAgent) return 'browser';
  return 'worker';
}

function toBase64(text) {
  if (typeof Buffer !== 'undefined') return Buffer.from(text, 'utf8').toString('base64');
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** Ambil teks bundle dari data: URL, http(s) URL (fetch), atau path lokal (Node saja). */
export async function loadBundleText(source) {
  if (typeof source !== 'string' || source.length === 0) throw new Error('sumber bundle kosong');
  if (source.startsWith('data:')) {
    const res = await fetch(source);
    return await res.text();
  }
  if (/^https?:\/\//.test(source)) {
    const res = await fetch(source);
    if (!res.ok) throw new Error('fetch bundle gagal: HTTP ' + res.status + ' ' + source);
    return await res.text();
  }
  // Path lokal: hanya Node (node:fs/promises). Di Worker/browser, gunakan URL/data:.
  const fs = await import('node:fs/promises').catch(() => null);
  if (!fs) throw new Error('path lokal hanya didukung di Node.js; di Worker/browser gunakan URL http(s) atau data: URL — sumber: ' + source);
  return await fs.readFile(source, 'utf8');
}

/** Impor bundle sebagai modul ES dari teksnya (data: URL) — kode aktual yang dijalankan. */
export async function importBundle(source) {
  const text = await loadBundleText(source);
  if (!text.includes('runM0Tests')) throw new Error('bundle tidak dikenali (export runM0Tests tidak ditemukan): ' + String(source).slice(0, 120));
  return await import('data:text/javascript;base64,' + toBase64(text));
}

function parseArgs(argv) {
  let source = null;
  let twice = false;
  let seed = 12345;
  for (const arg of argv) {
    if (arg === '--twice') twice = true;
    else if (arg.startsWith('--seed=')) {
      const n = Number(arg.slice('--seed='.length));
      if (!Number.isFinite(n)) throw new Error('--seed harus angka: ' + arg);
      seed = n;
    } else if (arg.startsWith('--')) {
      throw new Error('opsi tidak dikenal: ' + arg + ' (didukung: --twice, --seed=<n>)');
    } else if (source === null) {
      source = arg;
    } else {
      throw new Error('maksimal satu sumber bundle: ' + arg);
    }
  }
  return { source: source ?? DEFAULT_BUNDLE_URL, twice, seed };
}

/**
 * Jalankan suite dari bundle dan bangun objek output.
 * @param {string[]} [argv] argumen ala CLI: [sumberBundle] [--twice] [--seed=<n>]
 */
export async function main(argv = []) {
  const { source, twice, seed } = parseArgs(argv);
  const runtime = detectRuntime();
  let mod;
  try {
    mod = await importBundle(source);
  } catch (err) {
    return {
      kind: 'living-world-independent-test-result',
      engineVersion: null, testSuiteVersion: null, runtime,
      source, seed, ok: false,
      total: 0, passed: 0, failed: 0, skipped: 0,
      goldenHash: null, finalHash: null, goldenMatch: null,
      failureDetails: [{ suite: '(bundle)', name: 'gagal memuat bundle', detail: String((err && err.message) ?? err) }],
      secondRun: null,
    };
  }

  const run1 = await mod.runM0Tests();
  let secondRun = null;
  if (twice) {
    const run2 = await mod.runM0Tests();
    secondRun = {
      total: run2.total, passed: run2.passed, failed: run2.failed, ok: run2.ok,
      identical: JSON.stringify(run1.results) === JSON.stringify(run2.results),
    };
  }

  const scenario = mod.runDeterministicScenario(seed);
  const goldenScenario = seed === 12345 ? scenario : mod.runDeterministicScenario(12345);

  return {
    kind: 'living-world-independent-test-result',
    engineVersion: mod.ENGINE_VERSION ?? null,
    testSuiteVersion: mod.TEST_SUITE_VERSION ?? null,
    runtime,
    source, seed,
    ok: run1.ok && (secondRun === null || secondRun.identical),
    total: run1.total, passed: run1.passed, failed: run1.failed, skipped: 0,
    goldenHash: goldenScenario.finalHash,
    finalHash: scenario.finalHash,
    goldenMatch: seed === 12345 ? scenario.finalHash === goldenScenario.finalHash : null,
    failureDetails: run1.results
      .filter(r => !r.pass)
      .map(r => ({ suite: r.suite, name: r.name, detail: r.detail ?? '' })),
    secondRun,
  };
}

// Entry point otomatis: di Node saat dijalankan sebagai script utama
// (process.argv[1] terisi); di Worker/browser hanya bila diminta eksplisit
// lewat globalThis.__RUN_TESTS_AUTOSTART__ = true (+ opsional __RUN_TESTS_ARGV).
const nodeArgv = (typeof process !== 'undefined' && Array.isArray(process.argv)) ? process.argv.slice(2) : null;
const shouldAutostart = nodeArgv !== null ? process.argv.length > 1 : !!globalThis.__RUN_TESTS_AUTOSTART__;
if (shouldAutostart) {
  const out = await main(nodeArgv ?? globalThis.__RUN_TESTS_ARGV ?? []);
  console.log(JSON.stringify(out, null, 2));
  if (typeof process !== 'undefined') process.exitCode = out.ok ? 0 : 1;
}
