// TransactionContext & command execution (Blueprint v1.4 §74.3):
// konteks transaksi tertutup, context.write(domainId, mutator) yang
// memeriksa ownership + write-set pada SETIAP pemanggilan, dan jalur
// dispatchCommand yang memvalidasi SEMUA precondition sebelum handler
// dijalankan (kegagalan = handler tidak pernah terpanggil, state utuh).
// Jalur legacy dispatch/dispatchNew tetap hidup sebagai compatibility
// adapter (actor legacy-adapter) dan tidak disentuh modul ini.
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';

export const TRANSACTION_CONTEXT_FIELDS = Object.freeze([
  'transactionId', 'actorSystemId', 'commandId', 'correlationId', 'idempotencyKey',
  'declaredWriteSet', 'expectedRevision', 'rulesetHash', 'policyVersions', 'causeEventIds',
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

function checkStringArray(fnName, value, field, { allowEmpty = true } = {}) {
  if (!Array.isArray(value)) {
    throw new TypeError(fnName + ': ' + field + ' wajib berupa array string');
  }
  if (!allowEmpty && value.length === 0) {
    throw new RangeError(fnName + ': ' + field + ' tidak boleh kosong');
  }
  const seen = new Set();
  for (const item of value) {
    if (!isNonEmptyString(item)) {
      throw new TypeError(fnName + ': ' + field + ' hanya boleh berisi string tidak kosong');
    }
    if (seen.has(item)) {
      throw new RangeError(fnName + ': ' + field + ' tidak boleh berisi duplikat: ' + item);
    }
    seen.add(item);
  }
  return [...value];
}

/**
 * Bangun TransactionContext tertutup (§74.3) yang dibekukan, terikat pada
 * registry (bila diberikan) untuk context.write(). Field publik konteks
 * adalah salinan defensif; patches yang dikumpulkan context.write tidak
 * dapat dimutasi pemanggil lewat objek konteks.
 */
export function createTransactionContext(input, { registry = null } = {}) {
  const fn = 'createTransactionContext';
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib berupa objek TransactionContext');
  for (const key of Object.keys(input)) {
    if (!TRANSACTION_CONTEXT_FIELDS.includes(key)) {
      throw new TypeError(fn + ': field tidak dikenal: ' + key
        + ' (field diizinkan: ' + TRANSACTION_CONTEXT_FIELDS.join(', ') + ')');
    }
  }
  for (const field of TRANSACTION_CONTEXT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(input, field)) {
      throw new TypeError(fn + ': field wajib tersedia: ' + field);
    }
  }
  for (const field of ['transactionId', 'actorSystemId', 'commandId', 'correlationId', 'idempotencyKey', 'rulesetHash']) {
    if (!isNonEmptyString(input[field])) {
      throw new TypeError(fn + ': ' + field + ' wajib string tidak kosong');
    }
  }
  if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0) {
    throw new TypeError(fn + ': expectedRevision wajib integer >= 0');
  }
  if (!isPlainObject(input.policyVersions)) {
    throw new TypeError(fn + ': policyVersions wajib objek {policyId: version}');
  }
  for (const [policyId, version] of Object.entries(input.policyVersions)) {
    if (!isNonEmptyString(version)) {
      throw new TypeError(fn + ': policyVersions.' + policyId + ' wajib string tidak kosong');
    }
  }
  const declaredWriteSet = checkStringArray(fn, input.declaredWriteSet, 'declaredWriteSet');
  const causeEventIds = checkStringArray(fn, input.causeEventIds, 'causeEventIds');

  const patches = [];
  const context = {
    transactionId: input.transactionId,
    actorSystemId: input.actorSystemId,
    commandId: input.commandId,
    correlationId: input.correlationId,
    idempotencyKey: input.idempotencyKey,
    declaredWriteSet,
    expectedRevision: input.expectedRevision,
    rulesetHash: input.rulesetHash,
    policyVersions: { ...input.policyVersions },
    causeEventIds,
    /**
     * Daftarkan patch mutasi untuk satu domain. Ownership (manifest.owns)
     * dan declaredWriteSet diperiksa SEKARANG pada setiap pemanggilan —
     * domain yang tidak dimiliki/tidak dideklarasikan ditolak dengan
     * SYSTEM_WRITE_NOT_OWNED / WRITE_SET_MISMATCH sebelum mutator pernah
     * dapat berjalan. Mutator menerima (draft, event) saat executePlan.
     */
    write(domainId, mutator) {
      if (typeof mutator !== 'function') {
        throw new TypeError(fn + '.write: mutator wajib berupa fungsi (draft, event) => void');
      }
      if (!registry) {
        throw new TypeError(fn + '.write memerlukan registry terikat pada konteks');
      }
      registry.assertCanWrite(context.actorSystemId, domainId, context);
      patches.push({ domainId, apply: (draft, event) => mutator(draft, event) });
      return patches.length;
    },
    /** Salinan patches yang dikumpulkan via write() (untuk executePlan). */
    collectedPatches() {
      return patches.map(p => ({ domainId: p.domainId, apply: p.apply }));
    },
  };
  return Object.freeze(context);
}

/** Bentuk publik konteks (tanpa metode) untuk disimpan pada plan/hasil. */
export function publicTransactionContext(context) {
  const out = {};
  for (const field of TRANSACTION_CONTEXT_FIELDS) out[field] = canonicalClone(context[field]);
  return out;
}

/**
 * Validasi precondition transaksi TERHADAP registry & state SEBELUM handler
 * atau mutator mana pun berjalan (§74.3): actor terdaftar, setiap domain
 * declaredWriteSet dimiliki actor, dan expectedRevision sama dengan
 * revision state kini.
 */
export function assertTransactionPreconditions(registry, context, state) {
  if (!registry || typeof registry.getManifest !== 'function') {
    throw new TypeError('assertTransactionPreconditions: registry wajib SystemRegistry');
  }
  const manifest = registry.getManifest(context.actorSystemId);
  if (!manifest) {
    throw codedError('SYSTEM_UNKNOWN', 'actor tidak terdaftar: ' + context.actorSystemId);
  }
  for (const domainId of context.declaredWriteSet) {
    if (!manifest.owns.includes(domainId)) {
      throw codedError('SYSTEM_WRITE_NOT_OWNED',
        context.actorSystemId + ' mendeklarasikan write domain yang bukan miliknya: ' + domainId);
    }
  }
  if (context.expectedRevision !== state.revision) {
    throw codedError('EXPECTED_REVISION_MISMATCH',
      'expectedRevision ' + context.expectedRevision + ' != revision state ' + state.revision);
  }
  return true;
}

/**
 * Eksekusi satu command lewat jalur resmi baru (§74.3):
 * 1) bangun konteks & validasi precondition (throw coded, handler BELUM jalan);
 * 2) cek idempotencyKey pada manager (key sama + request sama → hasil lama
 *    dikembalikan tanpa menjalankan handler; key sama + request berbeda →
 *    IDEMPOTENCY_KEY_CONFLICT);
 * 3) handler(readViewClone, context) mengembalikan {eventDrafts, patches?}
 *    (patch via context.write() dan/atau daftar patches eksplisit yang
 *    divalidasi ulang di executePlan);
 * 4) manager.dispatchPlan(plan, registry) — validasi ulang sebelum mutator.
 */
export function executeCommand(manager, registry, command, contextInput, handler) {
  const fn = 'executeCommand';
  if (!manager || typeof manager.dispatchPlan !== 'function' || typeof manager.getState !== 'function') {
    throw new TypeError(fn + ': manager wajib WorldManager (dengan dispatchPlan/getState)');
  }
  if (typeof handler !== 'function') {
    throw new TypeError(fn + ': handler wajib berupa fungsi (readView, context) => plan');
  }
  const context = createTransactionContext(contextInput, { registry });
  assertTransactionPreconditions(registry, context, manager.getState());

  const requestIdentity = stableStringify({
    command: canonicalClone(command),
    actorSystemId: context.actorSystemId,
    commandId: context.commandId,
    declaredWriteSet: context.declaredWriteSet,
    causeEventIds: context.causeEventIds,
  });
  const prior = manager._findCommandResult
    ? manager._findCommandResult(context.idempotencyKey)
    : null;
  if (prior) {
    if (prior.requestIdentity !== requestIdentity) {
      throw codedError('IDEMPOTENCY_KEY_CONFLICT',
        'idempotencyKey ' + context.idempotencyKey + ' sudah dipakai untuk request berbeda');
    }
    return canonicalClone(prior.result);
  }

  const readView = canonicalClone(manager.getState());
  const produced = handler(readView, context);
  if (!isPlainObject(produced) || !Array.isArray(produced.eventDrafts)) {
    throw new TypeError(fn + ': handler wajib mengembalikan {eventDrafts: [...], patches?}');
  }
  const patches = [...context.collectedPatches(), ...(produced.patches || [])];
  const result = manager.dispatchPlan(
    {
      context: publicTransactionContext(context),
      command: canonicalClone(command),
      eventDrafts: produced.eventDrafts,
      patches,
    },
    registry,
  );
  if (result && result.ok && manager._rememberCommandResult) {
    manager._rememberCommandResult(context.idempotencyKey, {
      requestIdentity,
      result: {
        ok: true,
        transactionId: context.transactionId,
        idempotencyKey: context.idempotencyKey,
        events: result.events,
        revisions: result.state ? result.state.revision : null,
      },
    });
  }
  return result;
}
