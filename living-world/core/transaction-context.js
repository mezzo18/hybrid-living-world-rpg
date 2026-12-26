// TransactionContext & command execution (Blueprint v1.4 §74.3):
// konteks transaksi tertutup, context.write(domainId, mutator) yang
// memeriksa ownership + write-set pada SETIAP pemanggilan, dan jalur
// dispatchCommand yang memvalidasi SEMUA precondition sebelum handler
// dijalankan (kegagalan = handler tidak pernah terpanggil, state utuh).
// Jalur legacy dispatch/dispatchNew tetap hidup sebagai compatibility
// adapter (actor legacy-adapter) dan tidak disentuh modul ini.
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { createSystemReadView, freezeDeep } from './system-read-view.js';
import { resolveEventWriteAuthority } from './event-write-authority.js';

export const TRANSACTION_CONTEXT_FIELDS = Object.freeze([
  'transactionId', 'actorSystemId', 'commandId', 'correlationId', 'idempotencyKey',
  'declaredWriteSet', 'expectedRevision', 'rulesetHash', 'policyVersions', 'causeEventIds',
  // Koreksi audit Pegi Tahap A (multi-system write authority): peta
  // domainId -> writerSystemId pemilik domain. OPSIONAL untuk kompatibilitas
  // command sistem-tunggal lama (writer = actor); transaksi runtime/segmen
  // WAJIB mengisinya dan divalidasi TM sebelum mutator mana pun berjalan.
  'writeAuthorities', 'emptyWriteDomains',
]);
const OPTIONAL_CONTEXT_FIELDS = new Set(['writeAuthorities', 'emptyWriteDomains']);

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
 * Bangun TransactionContext tertutup (§74.3) yang dibekukan MENDALAM,
 * terikat pada registry (bila diberikan) untuk context.write(). Field
 * publik konteks adalah salinan defensif yang dibekukan rekursif —
 * TIDAK PERNAH berbagi referensi dengan salinan otoritatif privat di
 * closure (writeAuthorities/declaredWriteSet/policyVersions/causeEventIds/
 * emptyWriteDomains): handler yang menerima konteks tidak dapat
 * memperluas otoritas lewat mutasi struktur bersarang (Tahap G ronde 2,
 * pekerjaan C). patches yang dikumpulkan context.write tidak dapat
 * dimutasi pemanggil lewat objek konteks.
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
    if (OPTIONAL_CONTEXT_FIELDS.has(field)) continue;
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
  // Validasi writeAuthorities/emptyWriteDomains (field opsional Tahap A).
  const writeAuthorities = {};
  if (input.writeAuthorities !== undefined) {
    if (!isPlainObject(input.writeAuthorities)) {
      throw new TypeError(fn + ': writeAuthorities wajib berupa objek {domainId: writerSystemId}');
    }
    for (const [domainId, writer] of Object.entries(input.writeAuthorities)) {
      if (!isNonEmptyString(domainId) || !isNonEmptyString(writer)) {
        throw new TypeError(fn + ': writeAuthorities hanya boleh memuat pasangan string tidak kosong');
      }
      writeAuthorities[domainId] = writer;
    }
  }
  const emptyWriteDomains = input.emptyWriteDomains === undefined
    ? []
    : checkStringArray(fn, input.emptyWriteDomains, 'emptyWriteDomains');

  const patches = [];
  // Salinan otoritatif privat (closure) — write() membaca HANYA salinan
  // ini; field publik konteks di bawah adalah clone beku terpisah.
  const context = {
    transactionId: input.transactionId,
    actorSystemId: input.actorSystemId,
    commandId: input.commandId,
    correlationId: input.correlationId,
    idempotencyKey: input.idempotencyKey,
    declaredWriteSet: freezeDeep([...declaredWriteSet]),
    expectedRevision: input.expectedRevision,
    rulesetHash: input.rulesetHash,
    policyVersions: freezeDeep({ ...input.policyVersions }),
    causeEventIds: freezeDeep([...causeEventIds]),
    writeAuthorities: freezeDeep({ ...writeAuthorities }),
    emptyWriteDomains: freezeDeep([...emptyWriteDomains]),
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
      // Writer ditentukan konteks (otoritas pemilik domain), bukan bebas
      // dipilih pemanggil write(): writeAuthorities[domain] bila ada, selain
      // itu actor sistem-tunggal. Ownership diperiksa untuk writer tsb.
      const writerSystemId = (writeAuthorities && writeAuthorities[domainId]) || context.actorSystemId;
      registry.assertCanWrite(writerSystemId, domainId, context);
      patches.push({ domainId, writerSystemId, apply: (draft, event) => mutator(draft, event) });
      return patches.length;
    },
    /** Salinan patches yang dikumpulkan via write() (untuk executePlan). */
    collectedPatches() {
      return patches.map(p => ({ domainId: p.domainId, writerSystemId: p.writerSystemId, apply: p.apply }));
    },
  };
  return freezeDeep(context);
}

/** Bentuk publik konteks (tanpa metode) untuk disimpan pada plan/hasil. */
export function publicTransactionContext(context) {
  const out = {};
  for (const field of TRANSACTION_CONTEXT_FIELDS) out[field] = canonicalClone(context[field]);
  return out;
}

/**
 * Validasi precondition transaksi TERHADAP registry & state SEBELUM handler
 * atau mutator mana pun berjalan (§74.3 + koreksi Tahap A multi-writer):
 * actor (koordinator) terdaftar; setiap domain declaredWriteSet unik dan
 * mempunyai TEPAT SATU writer (writeAuthorities[domain], atau actor pada
 * mode sistem-tunggal lama); writer terdaftar dan assertCanWrite(writer,
 * domain, konteks) berhasil; expectedRevision sama dengan revision state.
 * Actor TIDAK menjadi jalan pintas ownership: kepemilikan diperiksa pada
 * writer pemilik domain, bukan pada koordinator.
 */
export function assertTransactionPreconditions(registry, context, state) {
  if (!registry || typeof registry.getManifest !== 'function') {
    throw new TypeError('assertTransactionPreconditions: registry wajib SystemRegistry');
  }
  const manifest = registry.getManifest(context.actorSystemId);
  if (!manifest) {
    throw codedError('SYSTEM_UNKNOWN', 'actor tidak terdaftar: ' + context.actorSystemId);
  }
  const declared = Array.isArray(context.declaredWriteSet) ? context.declaredWriteSet : [];
  if (new Set(declared).size !== declared.length) {
    throw codedError('WRITE_SET_MISMATCH', 'declaredWriteSet mengandung domain duplikat');
  }
  const authorities = isPlainObject(context.writeAuthorities) ? context.writeAuthorities : {};
  const hasAuthorities = Object.keys(authorities).length > 0;
  for (const domainId of Object.keys(authorities)) {
    if (!declared.includes(domainId)) {
      throw codedError('WRITE_AUTHORITY_MISMATCH',
        'writeAuthorities memuat domain di luar declaredWriteSet: ' + domainId);
    }
  }
  for (const domainId of declared) {
    let writerSystemId;
    if (hasAuthorities) {
      writerSystemId = authorities[domainId];
      if (!writerSystemId) {
        throw codedError('WRITE_AUTHORITY_MISSING',
          'domain ' + domainId + ' tidak mempunyai writer pada writeAuthorities');
      }
    } else {
      writerSystemId = context.actorSystemId;
    }
    if (!registry.getManifest(writerSystemId)) {
      throw codedError('SYSTEM_UNKNOWN', 'writer tidak terdaftar: ' + writerSystemId);
    }
    // assertCanWrite memeriksa owns(writer, domain) + domain ∈ declared.
    registry.assertCanWrite(writerSystemId, domainId, context);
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
    writeAuthorities: context.writeAuthorities || {},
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

  // Koreksi Tahap A §3.2E: handler command menerima SystemReadView milik
  // actor (deklarasi reads ditegakkan, hasil clone beku) — bukan clone
  // state bebas yang dapat dimutasi handler sebagai jalur penyimpanan.
  const readView = createSystemReadView({
    systemId: context.actorSystemId,
    state: manager.getState(),
    registry,
  });
  // Fase proposal (Tahap B): jalur mutasi publik manager ditolak selama
  // handler command menyusun plan; commit resmi di bawah memakai flag
  // _runtimeCommit sesaat. Manager duck-typed tanpa guard tetap bekerja.
  const hadProposalFlag = manager._proposalPhase === true;
  manager._proposalPhase = true;
  let produced;
  try {
    produced = handler(readView, context);
  } finally {
    manager._proposalPhase = hadProposalFlag;
  }
  if (!isPlainObject(produced) || !Array.isArray(produced.eventDrafts)) {
    throw new TypeError(fn + ': handler wajib mengembalikan {eventDrafts: [...], patches?}');
  }
  const patches = [...context.collectedPatches(), ...(produced.patches || [])];
  const hadCommitFlag = manager._runtimeCommit === true;
  manager._runtimeCommit = true;
  let result;
  try {
    result = manager.dispatchPlan(
      {
        context: publicTransactionContext(context),
        command: canonicalClone(command),
        eventDrafts: produced.eventDrafts,
        patches,
      },
      registry,
    );
  } finally {
    manager._runtimeCommit = hadCommitFlag;
  }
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

/**
 * Koreksi lanjutan Tahap G §3: jalur command resmi untuk layanan sistem
 * baru — SATU event lewat TransactionManager yang sama (bukan jalur
 * penulisan alternatif; dispatchNew tetap compatibility API legacy).
 * Kontrak yang ditegakkan SEBELUM mutator berjalan:
 * - actor systemId wajib terdaftar pada registry manager (registry null
 *   → SYSTEM_REGISTRY_MISSING; tidak ada fallback senyap);
 * - reads (domain yang benar-benar dibaca layanan untuk precondition)
 *   wajib tercantum pada manifest.reads actor → SYSTEM_READ_NOT_DECLARED;
 * - writes ditentukan dari peta otoritas event (writer wajib == actor; di
 *   luar peta, writes eksplisit wajib dan semuanya milik actor);
 * - expectedRevision (default revision kini) wajib sama → kegagalan
 *   dikembalikan sebagai hasil gagal tanpa mutator/event (optimistic
 *   concurrency; tidak ada commit parsial);
 * - idempotencyKey opsional: key sama + request sama → hasil lama
 *   (duplicate:true) tanpa mutator/event baru; key sama + request beda →
 *   IDEMPOTENCY_KEY_CONFLICT. Registry hasil runtime-scoped pada manager
 *   (sama seperti executeCommand B1), bukan bagian WorldState/hash.
 * Hasil sukses/gagal berbentuk sama dengan dispatchNew agar pemanggil
 * lama dapat bermigrasi tanpa mengubah bentuk hasil layanan.
 */
export function dispatchSystemCommand(manager, input = {}) {
  const fn = 'dispatchSystemCommand';
  if (!manager || typeof manager.dispatchNew !== 'function' || typeof manager.getState !== 'function') {
    throw new TypeError(fn + ': manager wajib WorldManager (dengan dispatchNew/getState)');
  }
  const { systemId, reads = [], event, mutator, idempotencyKey = null, expectedRevision = null, writes = null } = input;
  if (typeof systemId !== 'string' || systemId.trim().length === 0) {
    throw new TypeError(fn + ': systemId wajib string tidak kosong');
  }
  if (!isPlainObject(event) || typeof event.type !== 'string' || event.type.length === 0) {
    throw new TypeError(fn + ': event wajib berupa objek dengan type string tidak kosong');
  }
  if (mutator !== undefined && mutator !== null && typeof mutator !== 'function') {
    throw new TypeError(fn + ': mutator wajib fungsi (draft, event) => void bila diberikan');
  }
  const registry = manager.registry;
  if (!registry) {
    throw codedError('SYSTEM_REGISTRY_MISSING',
      fn + ': manager tanpa registry tidak dapat menjalankan command sistem (fixture tanpa registry hanya untuk jalur compatibility lama)');
  }
  const manifest = registry.getManifest(systemId);
  if (!manifest) {
    throw codedError('SYSTEM_UNKNOWN', fn + ': sistem tidak terdaftar: ' + systemId);
  }
  const declaredReads = checkStringArray(fn, reads, 'reads');
  for (const domainId of declaredReads) registry.assertCanRead(systemId, domainId);
  const authority = resolveEventWriteAuthority(event.type);
  let writeDomains;
  if (authority) {
    if (authority.writerSystemId !== systemId) {
      throw codedError('WRITE_AUTHORITY_MISMATCH',
        fn + ': actor ' + systemId + ' bukan writer terdaftar event ' + event.type + ' (' + authority.writerSystemId + ')');
    }
    writeDomains = [...authority.domains];
  } else {
    if (!Array.isArray(writes) || writes.length === 0) {
      throw codedError('WRITE_AUTHORITY_MISSING',
        fn + ': event ' + event.type + ' tidak ada di peta otoritas — writes eksplisit wajib dinyatakan');
    }
    writeDomains = checkStringArray(fn, writes, 'writes', { allowEmpty: false });
    for (const domainId of writeDomains) {
      const owner = registry.getDomainOwner(domainId);
      if (owner !== systemId) {
        throw codedError('SYSTEM_WRITE_NOT_OWNED',
          fn + ': domain ' + domainId + ' bukan milik ' + systemId + ' (pemilik: ' + owner + ')');
      }
    }
  }
  const currentRevision = typeof manager.revision === 'number' ? manager.revision : manager.getState().revision;
  const expected = expectedRevision ?? currentRevision;
  if (!Number.isInteger(expected) || expected < 0) {
    throw new TypeError(fn + ': expectedRevision wajib integer >= 0');
  }
  const failResult = (code, message) => ({
    ok: false, duplicate: false,
    errors: [code + ': ' + message],
    errorDetails: [{ code, component: 'system-command', operation: 'dispatchSystemCommand', message }],
    event: null, state: manager.getState(),
  });
  if (expected !== currentRevision) {
    return failResult('EXPECTED_REVISION_MISMATCH',
      'expectedRevision ' + expected + ' != revision kini ' + currentRevision);
  }
  let requestIdentity = null;
  if (idempotencyKey !== null) {
    if (!isNonEmptyString(idempotencyKey)) {
      throw new TypeError(fn + ': idempotencyKey wajib string tidak kosong bila diberikan');
    }
    requestIdentity = stableStringify({
      systemId, reads: [...declaredReads].sort(), writeDomains,
      event: { type: event.type, payload: event.payload ?? {}, targetIds: event.targetIds ?? [] },
    });
    const prior = manager._findCommandResult ? manager._findCommandResult(idempotencyKey) : null;
    if (prior) {
      if (prior.requestIdentity !== requestIdentity) {
        return failResult('IDEMPOTENCY_KEY_CONFLICT',
          'idempotencyKey ' + idempotencyKey + ' sudah dipakai untuk request berbeda');
      }
      return { ...canonicalClone(prior.result), duplicate: true, state: manager.getState() };
    }
  }
  const result = manager.dispatchNew(
    { ...canonicalClone(event), writerSystemId: systemId, writeDomains },
    mutator ?? undefined,
  );
  if (result.ok && idempotencyKey !== null && manager._rememberCommandResult) {
    manager._rememberCommandResult(idempotencyKey, {
      requestIdentity,
      result: { ok: true, errors: [], errorDetails: [], event: result.event, duplicate: false },
    });
  }
  return result;
}
