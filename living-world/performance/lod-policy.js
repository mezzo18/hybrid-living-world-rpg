// LOD Policy (Blueprint v1.4 §91.2, batch B13): LOD hanya boleh
// menurunkan frekuensi evaluasi untuk sistem yang semantik
// matematisnya TERBUKTI ekuivalen di bawah agregasi. Default
// rilis saat ini FULL untuk semua NPC/authoritative — tanpa
// freeze offscreen diam-diam. Kelas kritis (threshold crossing,
// task deadline, resource depletion, action completion, quest
// objective, conflict transition, ledger operation) TIDAK
// PERNAH boleh di-LOD-kan. Bila ekuivalensi gagal, LOD ditolak
// dan tetap disabled.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { computeHash } from '../shared/utilities/hash.js';

export const LOD_CLASSES = Object.freeze(['FULL', 'AGGREGATED', 'DORMANT']);
export const CRITICAL_KINDS = Object.freeze([
  'threshold-crossing',
  'task-deadline',
  'resource-depletion',
  'action-completion',
  'quest-objective',
  'conflict-transition',
  'ledger-operation',
]);
export const LOD_POLICY_FIELDS = Object.freeze([
  'policyVersion', 'defaultClass', 'allowAggregated', 'allowDormant',
]);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}
function codedError(code, message) {
  const err = new Error(code + ': ' + message);
  err.code = code;
  return err;
}

/**
 * createLodPolicy(config{policyVersion, defaultClass?,
 * allowAggregated?, allowDormant?}): defaultClass wajib FULL
 * untuk rilis ini — kelas lain sebagai default ditolak karena
 * ekuivalensi agregasi belum dibuktikan di engine.
 */
export function createLodPolicy(config = {}) {
  if (!isPlainObject(config) || !isNonEmptyString(config.policyVersion)) {
    throw new TypeError('createLodPolicy: config.policyVersion wajib string tidak kosong');
  }
  const defaultClass = config.defaultClass ?? 'FULL';
  if (defaultClass !== 'FULL') {
    throw codedError('LOD_DEFAULT_NOT_FULL',
      'defaultClass rilis ini wajib FULL (ekuivalensi agregasi belum terbukti): ' + String(defaultClass));
  }
  return Object.freeze({
    policyVersion: config.policyVersion,
    defaultClass,
    allowAggregated: config.allowAggregated === true,
    allowDormant: config.allowDormant === true,
  });
}

export const DEFAULT_LOD_POLICY = createLodPolicy({ policyVersion: 'lod-v1' });

function isCritical(entity) {
  if (!isPlainObject(entity)) return false;
  if (entity.critical === true) return true;
  const kinds = Array.isArray(entity.criticalKinds) ? entity.criticalKinds : [];
  return kinds.some(kind => CRITICAL_KINDS.includes(kind));
}

/**
 * resolveLodClass(policy, entity): FULL kecuali agregasi/dormant
 * diizinkan policy secara eksplisit DAN entitas non-kritis
 * menandainya aggregatable/dormantable. Alasan selalu disertakan.
 */
export function explainLodDecision(policy, entity = {}) {
  const effective = isPlainObject(policy) ? policy : DEFAULT_LOD_POLICY;
  if (isCritical(entity)) {
    return Object.freeze({ lodClass: 'FULL', reason: 'critical-entity' });
  }
  if (entity.dormantable === true) {
    return effective.allowDormant === true
      ? Object.freeze({ lodClass: 'DORMANT', reason: 'dormant-allowed' })
      : Object.freeze({ lodClass: 'FULL', reason: 'dormant-not-enabled' });
  }
  if (entity.aggregatable === true) {
    return effective.allowAggregated === true
      ? Object.freeze({ lodClass: 'AGGREGATED', reason: 'aggregated-allowed' })
      : Object.freeze({ lodClass: 'FULL', reason: 'aggregated-not-enabled' });
  }
  return Object.freeze({ lodClass: 'FULL', reason: 'default-full' });
}
export function resolveLodClass(policy, entity = {}) {
  return explainLodDecision(policy, entity).lodClass;
}
export function isLodEnabled(policy) {
  return !!policy && (policy.allowAggregated === true || policy.allowDormant === true);
}

/**
 * compareFullVsAggregate({fullRunner, aggregateRunner, cases}):
 * harness bukti ekuivalensi §91.2/§91.3. Setiap case:
 * {caseId, input}; runner(input clone) -> projection hashable.
 * Mengembalikan {equivalent, results:[{caseId, fullHash,
 * aggregateHash, equal}]}. Runner yang melempar dihitung
 * tidak ekuivalen untuk case itu (bukan crash harness).
 */
export function compareFullVsAggregate(options = {}) {
  if (!isPlainObject(options)
    || typeof options.fullRunner !== 'function'
    || typeof options.aggregateRunner !== 'function'
    || !Array.isArray(options.cases)) {
    throw new TypeError('compareFullVsAggregate: wajib {fullRunner, aggregateRunner, cases[]}');
  }
  const results = options.cases.map((testCase) => {
    const run = (runner) => {
      try {
        return { ok: true, hash: computeHash(runner(canonicalClone(testCase.input))) };
      } catch (runError) {
        return { ok: false, hash: 'error:' + String(runError?.code ?? runError?.message ?? runError) };
      }
    };
    const full = run(options.fullRunner);
    const aggregated = run(options.aggregateRunner);
    return Object.freeze({
      caseId: testCase.caseId ?? null,
      fullHash: full.hash,
      aggregateHash: aggregated.hash,
      equal: full.ok && aggregated.ok && full.hash === aggregated.hash,
    });
  });
  return Object.freeze({
    equivalent: results.length > 0 && results.every(r => r.equal),
    results: Object.freeze(results),
  });
}
