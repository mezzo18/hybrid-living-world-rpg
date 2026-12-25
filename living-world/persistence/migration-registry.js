// Migration Registry (Blueprint v1.4 §90.3, batch B13): step
// migrasi snapshot murni deterministik yang selalu maju TEPAT
// satu versi (tanpa cycle/skip); validateBefore/validateAfter
// mengelilingi setiap step; laporan migrasi dikembalikan kepada
// pemanggil (schema envelope §90.1 tak punya field metadata
// khusus — dicatat untuk audit Pegi). Rollback = re-point ke
// slot terverifikasi sebelumnya (recovery.js), bukan migrasi
// balik. Migrasi snapshot TERPISAH dari kompatibilitas replay
// event — keduanya tidak dicampur.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { computeHash } from '../shared/utilities/hash.js';
import {
  createSnapshotEnvelopeV2,
  validateSnapshotEnvelopeV2,
  SNAPSHOT_ENVELOPE_V2_KIND,
} from './snapshot-envelope.js';

export const MIGRATION_STEP_FIELDS = Object.freeze([
  'migrationId', 'fromVersion', 'toVersion', 'migrate', 'validateBefore', 'validateAfter',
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
function runValidator(validator, snapshot, migrationId, phase) {
  if (typeof validator !== 'function') return;
  const verdict = validator(canonicalClone(snapshot));
  if (verdict === false || (isPlainObject(verdict) && verdict.valid === false)) {
    throw codedError('MIGRATION_VALIDATION_FAILED',
      migrationId + ' ' + phase + ' validation failed: ' + (verdict?.errors?.map(e => e.path + ' (' + e.expected + ')').join('; ') ?? 'false'));
  }
}

export function validateMigrationStep(step, path = 'migrationStep') {
  const errors = [];
  if (!isPlainObject(step)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: step === null ? 'null' : typeof step }] };
  }
  for (const key of Object.keys(step)) {
    if (!MIGRATION_STEP_FIELDS.includes(key)) {
      errors.push({ path: path + '.' + key, expected: 'tidak ada (schema tertutup)', actual: 'field asing' });
    }
  }
  if (!isNonEmptyString(step.migrationId)) {
    errors.push({ path: path + '.migrationId', expected: 'string tidak kosong', actual: step.migrationId });
  }
  if (!Number.isSafeInteger(step.fromVersion) || step.fromVersion < 0) {
    errors.push({ path: path + '.fromVersion', expected: 'integer >= 0', actual: step.fromVersion });
  }
  if (!Number.isSafeInteger(step.toVersion) || step.toVersion !== step.fromVersion + 1) {
    errors.push({ path: path + '.toVersion', expected: 'fromVersion + 1 (tepat satu versi)', actual: step.toVersion });
  }
  if (typeof step.migrate !== 'function') {
    errors.push({ path: path + '.migrate', expected: 'fungsi murni migrate(snapshot)->snapshot', actual: typeof step.migrate });
  }
  for (const field of ['validateBefore', 'validateAfter']) {
    if (step[field] !== undefined && typeof step[field] !== 'function') {
      errors.push({ path: path + '.' + field, expected: 'fungsi opsional', actual: typeof step[field] });
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * createMigrationRegistry(steps): semua step tervalidasi,
 * migrationId unik, tepat satu pasangan (from→to) per fromVersion.
 */
export function createMigrationRegistry(steps = []) {
  if (!Array.isArray(steps)) throw new TypeError('createMigrationRegistry: steps wajib array');
  const byFrom = new Map();
  const ids = new Set();
  for (const step of steps) {
    const check = validateMigrationStep(step);
    if (!check.valid) {
      throw codedError('MIGRATION_STEP_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    }
    if (ids.has(step.migrationId)) {
      throw codedError('MIGRATION_DUPLICATE', 'migrationId duplikat: ' + step.migrationId);
    }
    ids.add(step.migrationId);
    if (byFrom.has(step.fromVersion)) {
      throw codedError('MIGRATION_DUPLICATE', 'step dari versi ' + step.fromVersion + ' sudah ada');
    }
    byFrom.set(step.fromVersion, Object.freeze({ ...step }));
  }
  return Object.freeze({
    getStep(fromVersion) { return byFrom.get(fromVersion) ?? null; },
    list() {
      return [...byFrom.values()].sort((a, b) => a.fromVersion - b.fromVersion)
        .map(s => s.migrationId);
    },
  });
}

/** resolveMigrationPath(registry, fromVersion, toVersion): rantai step tepat; gap/direction salah → throw. */
export function resolveMigrationPath(registry, fromVersion, toVersion) {
  if (!registry || typeof registry.getStep !== 'function') {
    throw new TypeError('resolveMigrationPath: registry wajib dari createMigrationRegistry');
  }
  if (!Number.isSafeInteger(fromVersion) || !Number.isSafeInteger(toVersion)) {
    throw new TypeError('resolveMigrationPath: versi wajib integer');
  }
  if (toVersion < fromVersion) {
    throw codedError('MIGRATION_UNSUPPORTED_DIRECTION',
      'migrasi mundur tidak didukung (rollback = re-point slot, bukan migrasi balik)');
  }
  const path = [];
  for (let version = fromVersion; version < toVersion; version += 1) {
    const step = registry.getStep(version);
    if (!step) {
      throw codedError('MIGRATION_GAP', 'tidak ada step migrasi dari versi ' + version + ' ke ' + (version + 1));
    }
    path.push(step);
  }
  return Object.freeze(path);
}

function validateSnapshotV1ForMigration(snapshot) {
  if (!isPlainObject(snapshot) || snapshot.kind !== SNAPSHOT_ENVELOPE_V2_KIND) return false;
  if (snapshot.schemaVersion !== 1 && snapshot.version !== 1) return false;
  if (!isPlainObject(snapshot.state)) return false;
  return typeof snapshot.stateHash === 'string'
    && computeHash(snapshot.state) === snapshot.stateHash;
}

/** Step bawaan v1→v2: membungkus snapshot v1 menjadi SnapshotEnvelopeV2. */
export const SNAPSHOT_V1_TO_V2_MIGRATION = Object.freeze({
  migrationId: 'snapshot-v1-to-v2',
  fromVersion: 1,
  toVersion: 2,
  validateBefore(snapshot) { return validateSnapshotV1ForMigration(snapshot); },
  migrate(snapshot) { return createSnapshotEnvelopeV2(canonicalClone(snapshot)); },
  validateAfter(snapshot) { return validateSnapshotEnvelopeV2(snapshot).valid; },
});

export const DEFAULT_MIGRATION_REGISTRY = createMigrationRegistry([SNAPSHOT_V1_TO_V2_MIGRATION]);

/**
 * migrateSnapshot(snapshot, targetVersion, options{registry?}):
 * murni — input tidak pernah dimutasi (clone di setiap step).
 * Mengembalikan {snapshot, report:[{migrationId,fromVersion,toVersion}]}.
 * Snapshot sudah di target → report kosong, snapshot clone identik.
 */
export function migrateSnapshot(snapshot, targetVersion, options = {}) {
  if (!isPlainObject(snapshot)) throw new TypeError('migrateSnapshot: snapshot wajib plain object');
  const fromVersion = snapshot.schemaVersion;
  if (!Number.isSafeInteger(fromVersion)) {
    throw codedError('MIGRATION_SOURCE_INVALID', 'snapshot.schemaVersion wajib integer');
  }
  const registry = options.registry ?? DEFAULT_MIGRATION_REGISTRY;
  const path = resolveMigrationPath(registry, fromVersion, targetVersion);
  let working = canonicalClone(snapshot);
  const report = [];
  for (const step of path) {
    runValidator(step.validateBefore, working, step.migrationId, 'before');
    const migrated = step.migrate(canonicalClone(working));
    if (!isPlainObject(migrated)) {
      throw codedError('MIGRATION_INVALID_RESULT', step.migrationId + ': migrate wajib mengembalikan plain object');
    }
    if (migrated.schemaVersion !== step.toVersion) {
      throw codedError('MIGRATION_INVALID_RESULT',
        step.migrationId + ': hasil schemaVersion ' + String(migrated.schemaVersion) + ' ≠ toVersion ' + step.toVersion);
    }
    runValidator(step.validateAfter, migrated, step.migrationId, 'after');
    working = canonicalClone(migrated);
    report.push(Object.freeze({
      migrationId: step.migrationId, fromVersion: step.fromVersion, toVersion: step.toVersion,
    }));
  }
  return Object.freeze({ snapshot: working, report: Object.freeze(report) });
}
