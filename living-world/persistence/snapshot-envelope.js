// SnapshotEnvelopeV2 (Blueprint v1.4 §90.1, batch B13): envelope
// schema 2 di atas snapshot v1 yang ada. stateHash =
// computeHash(state) dengan hashAlgorithmVersion 'cyrb53-v1'
// eksplisit; envelopeHash menutup semua field selain dirinya
// sendiri. eventSeq + 1 === state.nextEventSeq (eventSeq adalah
// sequence terakhir ter-commit; 0 bila belum ada event —
// nextEventSeq awal bernilai 1). Schema masa depan / kontrak
// tak dikenal menolak load. Envelope v1 TIDAK diubah semantiknya:
// load V2 membangun snapshot v1 ekuivalen dan memakai jalur
// WorldManager.restore yang sama (validasi penuh v1 tetap jalan).
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { computeHash } from '../shared/utilities/hash.js';
import { SeededRNG } from '../core/seeded-rng.js';
import { WorldManager } from '../core/world-manager.js';

export const SNAPSHOT_ENVELOPE_V2_KIND = 'living-world-snapshot';
export const SNAPSHOT_ENVELOPE_V2_SCHEMA_VERSION = 2;
export const HASH_ALGORITHM_VERSION = 'cyrb53-v1';
export const SNAPSHOT_ENVELOPE_V2_FIELDS = Object.freeze([
  'kind', 'schemaVersion', 'engineVersion', 'worldId', 'savedAtTick',
  'revision', 'eventSeq', 'rulesetHash', 'manifestHash', 'policyVersions',
  'state', 'rngState', 'sessionState', 'stateHash', 'envelopeHash',
  'hashAlgorithmVersion',
]);
export const SESSION_STATE_FIELDS = Object.freeze(['status', 'remainderNumerator', 'pendingAdvance']);
export const PENDING_ADVANCE_FIELDS = Object.freeze([
  'requestId', 'remainingWorldMinutes', 'attemptSeq', 'lastCommittedTick', 'cause', 'activityId',
]);
const PENDING_ADVANCE_REQUIRED_FIELDS = Object.freeze([
  'requestId', 'remainingWorldMinutes', 'attemptSeq', 'lastCommittedTick', 'cause',
]);
export const SESSION_LIFECYCLE_STATUSES = Object.freeze(['STOPPED', 'ACTIVE', 'PAUSED']);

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
function err(errors, path, expected, actual) {
  errors.push({ path, expected, actual });
}

export function validateSessionState(sessionState, path = 'sessionState') {
  const errors = [];
  if (!isPlainObject(sessionState)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: sessionState === null ? 'null' : typeof sessionState }] };
  }
  for (const key of Object.keys(sessionState)) {
    if (!SESSION_STATE_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of ['status', 'remainderNumerator']) {
    if (!Object.prototype.hasOwnProperty.call(sessionState, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!SESSION_LIFECYCLE_STATUSES.includes(sessionState.status)) {
    err(errors, path + '.status', SESSION_LIFECYCLE_STATUSES.join('|'), sessionState.status);
  }
  if (!Number.isSafeInteger(sessionState.remainderNumerator) || sessionState.remainderNumerator < 0) {
    err(errors, path + '.remainderNumerator', 'integer >= 0', sessionState.remainderNumerator);
  }
  // Tahap G ronde 2 (A): pendingAdvance PERSISTEN. Absen pada envelope lama
  // = tidak ada pending yang pernah tersimpan (migrasi jujur ke null,
  // tidak mengarang pending). Bila hadir harus null atau objek tertutup
  // yang konsisten; sisa 0 pada objek non-null ditolak (harus null).
  if (Object.prototype.hasOwnProperty.call(sessionState, 'pendingAdvance')) {
    const pa = sessionState.pendingAdvance;
    const paPath = path + '.pendingAdvance';
    if (pa !== null) {
      if (!isPlainObject(pa)) {
        err(errors, paPath, 'null | plain object', pa === null ? 'null' : typeof pa);
      } else {
        for (const key of Object.keys(pa)) {
          if (!PENDING_ADVANCE_FIELDS.includes(key)) err(errors, paPath + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
        }
        for (const field of PENDING_ADVANCE_REQUIRED_FIELDS) {
          if (!Object.prototype.hasOwnProperty.call(pa, field)) err(errors, paPath + '.' + field, 'wajib tersedia', 'hilang');
        }
        if (!isNonEmptyString(pa.requestId)) {
          err(errors, paPath + '.requestId', 'string tidak kosong', pa.requestId);
        }
        if (!Number.isSafeInteger(pa.remainingWorldMinutes) || pa.remainingWorldMinutes < 1) {
          err(errors, paPath + '.remainingWorldMinutes', 'integer >= 1 (0 berarti pendingAdvance harus null)', pa.remainingWorldMinutes);
        }
        if (!Number.isSafeInteger(pa.attemptSeq) || pa.attemptSeq < 0) {
          err(errors, paPath + '.attemptSeq', 'integer >= 0', pa.attemptSeq);
        }
        if (!Number.isSafeInteger(pa.lastCommittedTick) || pa.lastCommittedTick < 0) {
          err(errors, paPath + '.lastCommittedTick', 'integer >= 0', pa.lastCommittedTick);
        }
        if (!isNonEmptyString(pa.cause)) {
          err(errors, paPath + '.cause', 'string tidak kosong', pa.cause);
        }
        if (Object.prototype.hasOwnProperty.call(pa, 'activityId') && !isNonEmptyString(pa.activityId)) {
          err(errors, paPath + '.activityId', 'string tidak kosong bila tersedia', pa.activityId);
        }
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Normalisasi sessionState (termasuk bentuk lama dua-field) ke bentuk
 * kanonik Tahap G ronde 2: {status, remainderNumerator, pendingAdvance}.
 * Envelope lama tanpa pendingAdvance → pendingAdvance: null (jujur:
 * tidak ada pending yang pernah tersimpan). Memvalidasi dulu; throw
 * ENVELOPE_INVALID bila tidak valid.
 */
export function normalizeSessionState(sessionState) {
  const check = validateSessionState(sessionState);
  if (!check.valid) {
    throw codedError('ENVELOPE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  const pa = sessionState.pendingAdvance ?? null;
  return {
    status: sessionState.status,
    remainderNumerator: sessionState.remainderNumerator,
    pendingAdvance: pa === null ? null : canonicalClone(pa),
  };
}

function computeEnvelopeHash(envelopeWithoutHash) {
  return computeHash(envelopeWithoutHash);
}
function defaultManifestHash(engineVersion) {
  return computeHash({
    manifest: 'living-world', engineVersion, schemaVersion: SNAPSHOT_ENVELOPE_V2_SCHEMA_VERSION,
    hashAlgorithmVersion: HASH_ALGORITHM_VERSION,
  });
}
function resolveV1Snapshot(input) {
  if (input && typeof input.snapshot === 'function' && typeof input.getState === 'function') {
    return input.snapshot();
  }
  if (isPlainObject(input) && isPlainObject(input.state)) return canonicalClone(input);
  throw new TypeError('createSnapshotEnvelopeV2: input wajib snapshot v1 atau WorldManager');
}

/**
 * createSnapshotEnvelopeV2(snapshotV1OrManager, options{
 * manifestHash?, rulesetHash?, policyVersions?, sessionState?}):
 * membangun envelope V2 tertutup dari snapshot v1 manager.snapshot().
 */
export function createSnapshotEnvelopeV2(input, options = {}) {
  const snapshot = resolveV1Snapshot(input);
  const state = snapshot.state;
  if (!isPlainObject(state)) {
    throw codedError('ENVELOPE_INVALID', 'snapshot.state wajib plain object');
  }
  const sessionState = normalizeSessionState(options.sessionState ?? { status: 'STOPPED', remainderNumerator: 0 });
  const policyVersions = options.policyVersions ?? {};
  if (!isPlainObject(policyVersions) || Object.values(policyVersions).some(v => !isNonEmptyString(v))) {
    throw codedError('ENVELOPE_INVALID', 'policyVersions wajib Record<string,string tidak kosong>');
  }
  const nextEventSeq = Number.isSafeInteger(state.nextEventSeq)
    ? state.nextEventSeq
    : (Array.isArray(state.eventLog) ? state.eventLog.length + 1 : 1);
  const body = {
    kind: SNAPSHOT_ENVELOPE_V2_KIND,
    schemaVersion: SNAPSHOT_ENVELOPE_V2_SCHEMA_VERSION,
    engineVersion: snapshot.engineVersion ?? 'unknown',
    worldId: state.worldId ?? snapshot.worldId ?? null,
    savedAtTick: state.currentTime?.tick ?? snapshot.savedAtTick ?? null,
    revision: Number.isSafeInteger(state.revision) ? state.revision : 0,
    eventSeq: Math.max(0, nextEventSeq - 1),
    rulesetHash: options.rulesetHash ?? computeHash(state.rulesetVersion ?? ''),
    manifestHash: options.manifestHash ?? defaultManifestHash(snapshot.engineVersion ?? 'unknown'),
    policyVersions: canonicalClone(policyVersions),
    state: canonicalClone(state),
    rngState: canonicalClone(snapshot.rngState ?? null),
    sessionState: canonicalClone(sessionState),
    stateHash: computeHash(state),
    hashAlgorithmVersion: HASH_ALGORITHM_VERSION,
  };
  return Object.freeze({ ...body, envelopeHash: computeEnvelopeHash(body) });
}

/**
 * validateSnapshotEnvelopeV2(envelope): validasi struktural +
 * hash ganda + konsistensi silang (eventSeq/revision/tick/worldId)
 * + RNG dapat dibangun SeededRNG + sessionState valid.
 * Schema > 2 → error FUTURE_SCHEMA_VERSION; algoritma hash tak
 * dikenal → UNKNOWN_HASH_ALGORITHM.
 */
export function validateSnapshotEnvelopeV2(envelope, path = 'envelope') {
  const errors = [];
  if (!isPlainObject(envelope)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: envelope === null ? 'null' : typeof envelope }] };
  }
  for (const key of Object.keys(envelope)) {
    if (!SNAPSHOT_ENVELOPE_V2_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of SNAPSHOT_ENVELOPE_V2_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(envelope, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (envelope.kind !== SNAPSHOT_ENVELOPE_V2_KIND) {
    err(errors, path + '.kind', SNAPSHOT_ENVELOPE_V2_KIND, envelope.kind);
  }
  if (envelope.schemaVersion !== SNAPSHOT_ENVELOPE_V2_SCHEMA_VERSION) {
    errors.push({
      path: path + '.schemaVersion',
      expected: Number.isSafeInteger(envelope.schemaVersion) && envelope.schemaVersion > 2
        ? 'FUTURE_SCHEMA_VERSION: schema ' + envelope.schemaVersion + ' tidak didukung (maks 2)'
        : String(SNAPSHOT_ENVELOPE_V2_SCHEMA_VERSION),
      actual: envelope.schemaVersion,
    });
  }
  if (envelope.hashAlgorithmVersion !== HASH_ALGORITHM_VERSION) {
    errors.push({
      path: path + '.hashAlgorithmVersion',
      expected: 'UNKNOWN_HASH_ALGORITHM: ' + HASH_ALGORITHM_VERSION,
      actual: envelope.hashAlgorithmVersion,
    });
  }
  for (const field of ['engineVersion', 'worldId', 'rulesetHash', 'manifestHash', 'stateHash', 'envelopeHash']) {
    if (!isNonEmptyString(envelope[field])) err(errors, path + '.' + field, 'string tidak kosong', envelope[field]);
  }
  if (!isPlainObject(envelope.policyVersions)
    || Object.values(envelope.policyVersions ?? {}).some(v => !isNonEmptyString(v))) {
    err(errors, path + '.policyVersions', 'Record<string,string tidak kosong>', typeof envelope.policyVersions);
  }
  const sessionCheck = validateSessionState(envelope.sessionState, path + '.sessionState');
  for (const e of sessionCheck.errors) errors.push(e);
  if (!isPlainObject(envelope.state)) {
    err(errors, path + '.state', 'plain object WorldState', typeof envelope.state);
    return { valid: false, errors };
  }
  const state = envelope.state;
  // Hash ganda.
  if (isNonEmptyString(envelope.stateHash) && computeHash(state) !== envelope.stateHash) {
    err(errors, path + '.stateHash', 'computeHash(state) — STATE_HASH_MISMATCH', envelope.stateHash);
  }
  const { envelopeHash, ...body } = envelope;
  if (isNonEmptyString(envelopeHash) && computeEnvelopeHash(body) !== envelopeHash) {
    err(errors, path + '.envelopeHash', 'computeHash(envelope tanpa envelopeHash) — ENVELOPE_HASH_MISMATCH', envelopeHash);
  }
  // Konsistensi silang.
  if (envelope.worldId !== state.worldId) {
    err(errors, path + '.worldId', 'sama dengan state.worldId', envelope.worldId);
  }
  if (envelope.revision !== state.revision) {
    err(errors, path + '.revision', 'sama dengan state.revision (' + String(state.revision) + ')', envelope.revision);
  }
  if (envelope.savedAtTick !== state.currentTime?.tick) {
    err(errors, path + '.savedAtTick', 'sama dengan state.currentTime.tick (' + String(state.currentTime?.tick) + ')', envelope.savedAtTick);
  }
  if (!Number.isSafeInteger(state.nextEventSeq)) {
    err(errors, path + '.state.nextEventSeq', 'integer (tak dapat memverifikasi eventSeq)', state.nextEventSeq);
  } else if (!Number.isSafeInteger(envelope.eventSeq) || envelope.eventSeq + 1 !== state.nextEventSeq) {
    err(errors, path + '.eventSeq', 'eventSeq + 1 === state.nextEventSeq (' + state.nextEventSeq + ')', envelope.eventSeq);
  }
  // RNG harus dapat dibangun ulang persis.
  try {
    SeededRNG.fromState(canonicalClone(envelope.rngState));
  } catch (rngError) {
    err(errors, path + '.rngState', 'rngState valid menurut SeededRNG: ' + String(rngError.message), typeof envelope.rngState);
  }
  return { valid: errors.length === 0, errors };
}

export function isSnapshotEnvelopeV2(value) {
  return isPlainObject(value)
    && value.kind === SNAPSHOT_ENVELOPE_V2_KIND
    && value.schemaVersion === SNAPSHOT_ENVELOPE_V2_SCHEMA_VERSION
    && Object.prototype.hasOwnProperty.call(value, 'envelopeHash');
}

/** detectSnapshotSchemaVersion: 2 untuk envelope V2, 1 untuk snapshot v1, null tak dikenal. */
export function detectSnapshotSchemaVersion(value) {
  if (!isPlainObject(value)) return null;
  if (isSnapshotEnvelopeV2(value)) return 2;
  if (value.kind === SNAPSHOT_ENVELOPE_V2_KIND
    && (value.schemaVersion === 1 || value.version === 1)
    && isPlainObject(value.state)) return 1;
  return null;
}
export function assertSupportedSnapshotSchema(value) {
  const version = detectSnapshotSchemaVersion(value);
  if (version === 2) return 2;
  if (version === 1) return 1;
  if (isPlainObject(value) && Number.isSafeInteger(value.schemaVersion) && value.schemaVersion > 2) {
    throw codedError('FUTURE_SCHEMA_VERSION', 'schema snapshot masa depan tidak didukung: ' + value.schemaVersion);
  }
  throw codedError('SNAPSHOT_SCHEMA_UNKNOWN', 'format snapshot tidak dikenal');
}

function envelopeToV1Snapshot(envelope) {
  return {
    kind: envelope.kind,
    version: 1,
    schemaVersion: 1,
    engineVersion: envelope.engineVersion,
    worldId: envelope.worldId,
    rulesetVersion: envelope.state.rulesetVersion,
    savedAtTick: envelope.savedAtTick,
    state: canonicalClone(envelope.state),
    rngState: canonicalClone(envelope.rngState),
    stateHash: envelope.stateHash,
  };
}

/**
 * loadSnapshotEnvelopeV2(envelope, options): validasi envelope →
 * kandidat manager TERISOLASI lewat jalur restore v1 yang sama.
 * Kegagalan melempar coded Error; tidak ada manager aktif yang
 * tersentuh (kandidat dibuat baru).
 */
export function loadSnapshotEnvelopeV2(envelope, options = {}) {
  const check = validateSnapshotEnvelopeV2(envelope);
  if (!check.valid) {
    const future = check.errors.find(e => String(e.expected).startsWith('FUTURE_SCHEMA_VERSION'));
    const unknownAlgo = check.errors.find(e => String(e.expected).startsWith('UNKNOWN_HASH_ALGORITHM'));
    if (future) throw codedError('FUTURE_SCHEMA_VERSION', future.expected);
    if (unknownAlgo) throw codedError('UNKNOWN_HASH_ALGORITHM', unknownAlgo.expected);
    throw codedError('ENVELOPE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  const manager = WorldManager.restore(envelopeToV1Snapshot(envelope), options);
  return Object.freeze({
    ok: true,
    manager,
    envelope: canonicalClone(envelope),
    snapshot: envelopeToV1Snapshot(envelope),
  });
}

/**
 * restoreEnvelopeIntoManager(manager, envelope): kandidat
 * dibangun & divalidasi penuh LEBIH DULU; hanya bila sukses isi
 * manager aktif diganti (loadSnapshot v1 atomik). Kegagalan →
 * manager aktif tak berubah sama sekali.
 */
export function restoreEnvelopeIntoManager(manager, envelope, options = {}) {
  if (!manager || typeof manager.loadSnapshot !== 'function') {
    throw new TypeError('restoreEnvelopeIntoManager: manager wajib WorldManager');
  }
  const candidate = loadSnapshotEnvelopeV2(envelope, options);
  manager.loadSnapshot(candidate.snapshot, options);
  return Object.freeze({ ok: true, manager, envelope: candidate.envelope });
}

/** envelopeFromManager: helper singkat createSnapshotEnvelopeV2(manager.snapshot()). */
export function envelopeFromManager(manager, options = {}) {
  if (!manager || typeof manager.snapshot !== 'function') {
    throw new TypeError('envelopeFromManager: manager wajib menyediakan snapshot()');
  }
  return createSnapshotEnvelopeV2(manager.snapshot(), options);
}
