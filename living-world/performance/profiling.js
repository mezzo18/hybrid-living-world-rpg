// Profiling (Blueprint v1.4 §91.1/§91.3, batch B13): pengukuran
// kinerja headless untuk pelaporan jujur — elapsed memakai clock
// host HANYA di lapisan pengukuran ini (bukan domain; tidak
// pernah masuk WorldState/hash). Target awal §91.1 dinyatakan
// apa adanya di laporan; bukan garansi perangkat. Lepas dari
// hasil: perubahan performa tidak boleh mengubah golden hash —
// harness membandingkan hash antar repetisi.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';

function nowMs() {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return Date.now();
}
function peakMemoryBytes() {
  if (typeof performance !== 'undefined' && performance.memory
    && Number.isFinite(performance.memory.usedJSHeapSize)) {
    return performance.memory.usedJSHeapSize;
  }
  return null;
}

/** summarizeProfileResults(results): agregasi murni dari hasil runOnce. */
export function summarizeProfileResults(results) {
  const list = Array.isArray(results) ? results : [];
  const elapsed = list.map(r => r.elapsedMs).filter(Number.isFinite).sort((a, b) => a - b);
  const medianMs = elapsed.length === 0
    ? null
    : (elapsed.length % 2 === 1
      ? elapsed[(elapsed.length - 1) / 2]
      : (elapsed[elapsed.length / 2 - 1] + elapsed[elapsed.length / 2]) / 2);
  const hashes = list.map(r => r.hash ?? null);
  return Object.freeze({
    repetitions: list.length,
    runs: Object.freeze(list.map(r => Object.freeze({ ...canonicalClone(r) }))),
    medianMs,
    minMs: elapsed.length ? elapsed[0] : null,
    maxMs: elapsed.length ? elapsed[elapsed.length - 1] : null,
    hashesIdentical: hashes.every(h => h === hashes[0]),
    allOk: list.every(r => r.ok !== false),
    peakMemoryBytes: list.reduce(
      (peak, r) => (typeof r.memoryBytes === 'number' && Number.isFinite(r.memoryBytes)
        ? Math.max(peak ?? 0, r.memoryBytes) : peak), null),
  });
}

/**
 * profileSimulation({runOnce, repetitions?, label?, seed?,
 * npcCount?}): menjalankan runOnce berurutan (default 3×),
 * mengukur elapsed wall-clock per run dan merangkum.
 * runOnce(index) -> {ok?, hash, eventCount?, ...} (sync atau async).
 */
export async function profileSimulation(options = {}) {
  if (!options || typeof options.runOnce !== 'function') {
    throw new TypeError('profileSimulation: options.runOnce wajib fungsi');
  }
  const repetitions = Number.isSafeInteger(options.repetitions) && options.repetitions >= 1
    ? options.repetitions : 3;
  const results = [];
  for (let index = 0; index < repetitions; index += 1) {
    const started = nowMs();
    let outcome = null;
    let failure = null;
    try {
      outcome = await options.runOnce(index);
    } catch (runError) {
      failure = String(runError?.message ?? runError);
    }
    const elapsedMs = Math.max(0, nowMs() - started);
    results.push(Object.freeze({
      index,
      ok: failure === null && outcome?.ok !== false,
      elapsedMs: Math.round(elapsedMs * 1000) / 1000,
      hash: outcome?.hash ?? null,
      eventCount: outcome?.eventCount ?? null,
      memoryBytes: peakMemoryBytes(),
      ...(failure !== null ? { error: failure } : {}),
    }));
  }
  const summary = summarizeProfileResults(results);
  return Object.freeze({
    label: typeof options.label === 'string' ? options.label : 'simulation',
    seed: options.seed ?? null,
    npcCount: options.npcCount ?? null,
    runner: 'unknown',
    ...summary,
  });
}

/** formatProfileReport(profile): laporan teks deterministik untuk log/audit. */
export function formatProfileReport(profile) {
  const lines = [
    'Profiling: ' + (profile?.label ?? 'simulation'),
    'runner: ' + (profile?.runner ?? 'unknown'),
    'seed: ' + String(profile?.seed ?? 'unknown'),
    'npcCount: ' + String(profile?.npcCount ?? 'unknown'),
    'repetitions: ' + String(profile?.repetitions ?? 0),
    'medianMs: ' + String(profile?.medianMs ?? 'unknown'),
    'minMs: ' + String(profile?.minMs ?? 'unknown'),
    'maxMs: ' + String(profile?.maxMs ?? 'unknown'),
    'eventCount: ' + String(profile?.runs?.[0]?.eventCount ?? 'unknown'),
    'hashesIdentical: ' + String(profile?.hashesIdentical ?? false),
    'peakMemoryBytes: ' + String(profile?.peakMemoryBytes ?? 'unknown'),
  ];
  return lines.join('\n');
}
