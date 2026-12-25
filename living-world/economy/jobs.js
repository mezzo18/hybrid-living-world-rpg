// Jobs & payroll (Blueprint v1.4 §85.3, batch B10): akrual upah
// rasional integer (remainder terbawa, split-invariance), payroll
// batch atomik all-or-nothing per employer, terminasi menutup
// akrual tepat di endTick. Field tambahan di luar skema §85.3 yang
// wajib untuk aritmetika ini — lastAccruedTick & accruedMinor —
// serta akun pekerja turunan (acct personal penerima) dicatat
// untuk audit Pegi; skema §85.3 tanpa ketiganya tidak dapat
// mengakrualkan secara deterministik. Event JOB_ACCRUED ditambahkan
// karena daftar §85.4 tidak memuatnya (audit).
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { createAccountId, getAccount } from './ledger.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const JOB_FIELDS = Object.freeze([
  'jobId', 'employerAccountId', 'workerId', 'roleId',
  'wageMinorPerWorldHour', 'startTick', 'endTick', 'status',
  'payPeriodTicks', 'accruedNumerator', 'accruedDenominator',
  'lastAccruedTick', 'accruedMinor', 'currencyId', 'workerAccountId',
]);
export const JOB_STATUSES = Object.freeze(['active', 'ended']);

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
function assertManager(manager, fn) {
  if (!manager || typeof manager.getState !== 'function' || typeof manager.dispatchNew !== 'function') {
    throw new TypeError(fn + ': manager wajib WorldManager (dengan getState/dispatchNew)');
  }
}
function minutesPerHourOf(state) {
  const mph = state.calendar && state.calendar.minutesPerHour;
  return Number.isSafeInteger(mph) && mph > 0 ? mph : 60;
}

export function validateJob(job, path = 'job') {
  const errors = [];
  if (!isPlainObject(job)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: job === null ? 'null' : typeof job }] };
  }
  for (const key of Object.keys(job)) {
    if (!JOB_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of JOB_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(job, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  for (const field of ['jobId', 'employerAccountId', 'workerId', 'roleId', 'currencyId', 'workerAccountId']) {
    if (!isNonEmptyString(job[field])) err(errors, path + '.' + field, 'string tidak kosong', job[field]);
  }
  if (!Number.isSafeInteger(job.wageMinorPerWorldHour) || job.wageMinorPerWorldHour < 0) {
    err(errors, path + '.wageMinorPerWorldHour', 'integer >= 0 (minor per jam dunia)', job.wageMinorPerWorldHour);
  }
  if (!Number.isSafeInteger(job.startTick) || job.startTick < 0) err(errors, path + '.startTick', 'integer >= 0', job.startTick);
  if (job.endTick !== null && (!Number.isSafeInteger(job.endTick) || job.endTick < (job.startTick ?? 0))) {
    err(errors, path + '.endTick', 'integer >= startTick | null', job.endTick);
  }
  if (!JOB_STATUSES.includes(job.status)) err(errors, path + '.status', JOB_STATUSES.join('|'), job.status);
  if (!Number.isSafeInteger(job.payPeriodTicks) || job.payPeriodTicks < 1) {
    err(errors, path + '.payPeriodTicks', 'integer >= 1', job.payPeriodTicks);
  }
  if (!Number.isSafeInteger(job.accruedNumerator) || job.accruedNumerator < 0) {
    err(errors, path + '.accruedNumerator', 'integer >= 0 (remainder terbawa)', job.accruedNumerator);
  }
  if (!Number.isSafeInteger(job.accruedDenominator) || job.accruedDenominator < 1) {
    err(errors, path + '.accruedDenominator', 'integer >= 1', job.accruedDenominator);
  }
  if (Number.isSafeInteger(job.accruedNumerator) && Number.isSafeInteger(job.accruedDenominator)
    && job.accruedDenominator > 0 && job.accruedNumerator >= job.accruedDenominator) {
    err(errors, path + '.accruedNumerator', '< accruedDenominator (remainder ternormalisasi)', job.accruedNumerator);
  }
  if (!Number.isSafeInteger(job.lastAccruedTick) || job.lastAccruedTick < (job.startTick ?? 0)) {
    err(errors, path + '.lastAccruedTick', 'integer >= startTick', job.lastAccruedTick);
  }
  if (!Number.isSafeInteger(job.accruedMinor) || job.accruedMinor < 0) {
    err(errors, path + '.accruedMinor', 'integer >= 0 (terakrual belum dibayar)', job.accruedMinor);
  }
  return { valid: errors.length === 0, errors };
}

export function createJobId(employerAccountId, workerId, roleId, startTick) {
  return 'job_' + hashString53(stableStringify([employerAccountId, workerId, roleId, startTick]));
}

export function findJob(state, jobId) {
  return (Array.isArray(state.jobs) ? state.jobs : []).find(j => j && j.jobId === jobId) ?? null;
}
export function getJobsByEmployer(state, employerAccountId) {
  return canonicalClone((Array.isArray(state.jobs) ? state.jobs : [])
    .filter(j => j && j.employerAccountId === employerAccountId));
}

export function applyJobUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.job)) {
    throw codedError('JOB_INVALID', 'payload wajib {job} after-state penuh');
  }
  const check = validateJob(payload.job);
  if (!check.valid) throw codedError('JOB_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.jobs)) draft.jobs = [];
  const index = draft.jobs.findIndex(j => j && j.jobId === payload.job.jobId);
  if (index >= 0) draft.jobs[index] = canonicalClone(payload.job);
  else draft.jobs.push(canonicalClone(payload.job));
  return canonicalClone(payload.job);
}

export function applyPayrollPostedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.transaction)
    || !Array.isArray(payload.accounts) || !Array.isArray(payload.jobs)) {
    throw codedError('JOB_INVALID', 'payload PAYROLL_POSTED wajib {transaction, accounts[], jobs[]}');
  }
  // Ledger accounts + transaction via applyLedgerPostedToDraft.
  const ledgerDraft = draft;
  if (!Array.isArray(ledgerDraft.ledgerAccounts)) ledgerDraft.ledgerAccounts = [];
  if (!Array.isArray(ledgerDraft.ledgerTransactions)) ledgerDraft.ledgerTransactions = [];
  if (ledgerDraft.ledgerTransactions.some(t => t && t.id === payload.transaction.id)) {
    throw codedError('LEDGER_DUPLICATE', 'transaksi sudah ada: ' + payload.transaction.id);
  }
  for (const account of payload.accounts) {
    const index = ledgerDraft.ledgerAccounts.findIndex(a => a && a.accountId === account.accountId);
    if (index < 0) throw codedError('ACCOUNT_NOT_FOUND', 'akun tidak ditemukan: ' + account.accountId);
    ledgerDraft.ledgerAccounts[index] = canonicalClone(account);
  }
  ledgerDraft.ledgerTransactions.push(canonicalClone(payload.transaction));
  for (const job of payload.jobs) applyJobUpdatedToDraft(draft, { job });
}

export function jobCreatedReducer(draft, event) { applyJobUpdatedToDraft(draft, event.payload); }
export function jobAccruedReducer(draft, event) { applyJobUpdatedToDraft(draft, event.payload); }
export function jobEndedReducer(draft, event) { applyJobUpdatedToDraft(draft, event.payload); }
export function payrollPostedReducer(draft, event) { applyPayrollPostedToDraft(draft, event.payload); }

function dispatchJob(manager, type, job, description, revision, reads) {
  return dispatchSystemCommand(manager, {
    systemId: 'economy-engine', reads, expectedRevision: revision,
    event: {
      type, targetIds: [job.workerId], causeType: 'SYSTEM', payload: { job },
      effects: [{ system: 'economy-engine', description }],
    },
    mutator: draft => { applyJobUpdatedToDraft(draft, { job }); },
  });
}

export function createJob(manager, input, options = {}) {
  const fn = 'createJob';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib objek');
  // Koreksi Tahap G: precondition via readView (akun, job, waktu, identitas).
  const { view, revision } = createManagerReadView(manager, 'economy-engine');
  const state = {
    ledgerAccounts: view.read('economy.accounts'),
    jobs: view.read('economy.jobs'),
    currentTime: view.read('world.time').currentTime,
    calendar: view.read('world.identity').calendar,
  };
  const employer = getAccount(state, input.employerAccountId);
  if (!employer) throw codedError('ACCOUNT_NOT_FOUND', 'akun employer tidak ditemukan: ' + String(input.employerAccountId));
  const workerAccountId = input.workerAccountId
    ?? createAccountId(input.workerId, employer.currencyId, 'personal');
  const workerAccount = getAccount(state, workerAccountId);
  if (!workerAccount) {
    throw codedError('ACCOUNT_NOT_FOUND', 'akun pekerja tidak ditemukan: ' + workerAccountId);
  }
  if (workerAccount.currencyId !== employer.currencyId) {
    throw codedError('JOB_INVALID', 'mata uang akun pekerja berbeda dari employer');
  }
  const tick = options.tick ?? state.currentTime.tick;
  const job = {
    jobId: input.jobId ?? createJobId(input.employerAccountId, input.workerId, input.roleId, tick),
    employerAccountId: input.employerAccountId,
    workerId: input.workerId, roleId: input.roleId,
    wageMinorPerWorldHour: input.wageMinorPerWorldHour,
    startTick: tick, endTick: null, status: 'active',
    payPeriodTicks: input.payPeriodTicks ?? 1440,
    accruedNumerator: 0,
    accruedDenominator: minutesPerHourOf(state),
    lastAccruedTick: tick, accruedMinor: 0,
    currencyId: employer.currencyId, workerAccountId,
  };
  const check = validateJob(job);
  if (!check.valid) throw codedError('JOB_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (findJob(state, job.jobId)) throw codedError('JOB_DUPLICATE', 'job sudah ada: ' + job.jobId);
  const result = dispatchJob(manager, 'JOB_CREATED', job, 'Pekerjaan ' + job.roleId + ' untuk ' + job.workerId + ' dibuat',
    revision, ['economy.accounts', 'economy.jobs', 'world.time', 'world.identity']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, job, events: [result.event] };
}

/**
 * accrueWages(manager, jobId, options{toTick?}): akrual rasional —
 * total = wage×elapsed + remainder; paid = floor(total/denominator);
 * remainder tersimpan. toTick ≤ tick dunia kini & ≥ lastAccruedTick.
 */
export function accrueWages(manager, jobId, options = {}) {
  const fn = 'accrueWages';
  assertManager(manager, fn);
  const { view, revision } = createManagerReadView(manager, 'economy-engine');
  const state = {
    jobs: view.read('economy.jobs'),
    currentTime: view.read('world.time').currentTime,
  };
  const job = findJob(state, jobId);
  if (!job) throw codedError('JOB_NOT_FOUND', 'job tidak ditemukan: ' + jobId);
  if (job.status !== 'active') return { ok: false, reason: 'JOB_NOT_ACTIVE', job: canonicalClone(job), events: [] };
  const toTick = options.toTick ?? state.currentTime.tick;
  if (!Number.isSafeInteger(toTick) || toTick < job.lastAccruedTick) {
    throw new RangeError(fn + ': toTick wajib integer >= lastAccruedTick (' + job.lastAccruedTick + ')');
  }
  if (toTick > state.currentTime.tick) {
    throw new RangeError(fn + ': toTick melebihi tick dunia kini (' + state.currentTime.tick + ')');
  }
  if (toTick === job.lastAccruedTick) {
    return { ok: true, changed: false, paidMinor: 0, job: canonicalClone(job), events: [] };
  }
  const elapsed = toTick - job.lastAccruedTick;
  const totalNumerator = job.wageMinorPerWorldHour * elapsed + job.accruedNumerator;
  const paidMinor = Math.floor(totalNumerator / job.accruedDenominator);
  const remainder = totalNumerator % job.accruedDenominator;
  const after = {
    ...canonicalClone(job),
    accruedNumerator: remainder,
    accruedMinor: job.accruedMinor + paidMinor,
    lastAccruedTick: toTick,
  };
  const result = dispatchJob(manager, 'JOB_ACCRUED', after,
    'Upah ' + job.workerId + ' terakrual ' + paidMinor + ' minor', revision, ['economy.jobs', 'world.time']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, changed: true, paidMinor, job: after, events: [result.event] };
}

/**
 * runPayroll(manager, employerAccountId, options{currencyMiss?}):
 * satu transaksi ledger seimbang untuk semua job employer dengan
 * accruedMinor > 0 (urut jobId). All-or-nothing: saldo employer
 * kurang → tanpa event.
 */
export function runPayroll(manager, employerAccountId, options = {}) {
  const fn = 'runPayroll';
  assertManager(manager, fn);
  const { view, revision } = createManagerReadView(manager, 'economy-engine');
  const state = {
    ledgerAccounts: view.read('economy.accounts'),
    ledgerTransactions: view.read('economy.ledger'),
    jobs: view.read('economy.jobs'),
    currentTime: view.read('world.time').currentTime,
  };
  const employer = getAccount(state, employerAccountId);
  if (!employer) throw codedError('ACCOUNT_NOT_FOUND', 'akun employer tidak ditemukan: ' + employerAccountId);
  if (employer.status !== 'active') return { ok: false, reason: 'ACCOUNT_NOT_ACTIVE', events: [] };
  const tick = options.tick ?? state.currentTime.tick;
  const due = getJobsByEmployer(state, employerAccountId)
    .filter(j => j.accruedMinor > 0)
    .sort((a, b) => (a.jobId < b.jobId ? -1 : 1));
  if (due.length === 0) return { ok: true, changed: false, paidMinor: 0, jobs: [], events: [] };
  const total = due.reduce((sum, j) => sum + j.accruedMinor, 0);
  if (employer.balanceMinor < total) {
    return { ok: false, reason: 'INSUFFICIENT_FUNDS', totalMinor: total, events: [] };
  }
  const byWorkerAccount = new Map();
  for (const job of due) {
    byWorkerAccount.set(job.workerAccountId, (byWorkerAccount.get(job.workerAccountId) ?? 0) + job.accruedMinor);
  }
  const accountsAfter = [];
  const employerAfter = { ...canonicalClone(employer), balanceMinor: employer.balanceMinor - total };
  accountsAfter.push(employerAfter);
  const postings = [{ accountId: employerAccountId, deltaMinor: -total }];
  for (const [accountId, amount] of [...byWorkerAccount.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const worker = getAccount(state, accountId);
    if (!worker || worker.status !== 'active') {
      return { ok: false, reason: 'WORKER_ACCOUNT_INVALID', accountId, events: [] };
    }
    accountsAfter.push({ ...canonicalClone(worker), balanceMinor: worker.balanceMinor + amount });
    postings.push({ accountId, deltaMinor: amount });
  }
  const jobsAfter = due.map(j => ({ ...canonicalClone(j), accruedMinor: 0 }));
  const transaction = {
    id: 'ltx_' + hashString53(stableStringify(['payroll', employerAccountId, tick])),
    tick, currencyId: employer.currencyId, postings,
    sourceCommandId: 'payroll:' + employerAccountId + ':' + tick,
    reasonCode: 'payroll',
  };
  if (findJobTransactionDuplicate(state, transaction.id)) {
    return { ok: true, duplicate: true, jobs: jobsAfter, events: [] };
  }
  const payload = { transaction, accounts: accountsAfter, jobs: jobsAfter };
  const result = dispatchSystemCommand(manager, {
    systemId: 'economy-engine',
    reads: ['economy.accounts', 'economy.ledger', 'economy.jobs', 'world.time'],
    expectedRevision: revision,
    event: {
      type: 'PAYROLL_POSTED', targetIds: [], causeType: 'SYSTEM', payload,
      effects: [{ system: 'economy-engine', description: 'Payroll ' + employerAccountId + ' sebesar ' + total + ' minor' }],
    },
    mutator: draft => { applyPayrollPostedToDraft(draft, payload); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return {
    ok: true, changed: true, paidMinor: total,
    transaction, jobs: jobsAfter, events: [result.event],
  };
}
function findJobTransactionDuplicate(state, transactionId) {
  return (Array.isArray(state.ledgerTransactions) ? state.ledgerTransactions : [])
    .some(t => t && t.id === transactionId);
}

/** terminateJob(manager, jobId, options{endTick?}): akrual ditutup tepat di endTick lalu status ended. */
export function terminateJob(manager, jobId, options = {}) {
  const fn = 'terminateJob';
  assertManager(manager, fn);
  const { view } = createManagerReadView(manager, 'economy-engine');
  const state = {
    jobs: view.read('economy.jobs'),
    currentTime: view.read('world.time').currentTime,
  };
  const job = findJob(state, jobId);
  if (!job) throw codedError('JOB_NOT_FOUND', 'job tidak ditemukan: ' + jobId);
  if (job.status !== 'active') return { ok: true, changed: false, job: canonicalClone(job), events: [] };
  const endTick = options.endTick ?? state.currentTime.tick;
  if (!Number.isSafeInteger(endTick) || endTick < job.lastAccruedTick) {
    throw new RangeError(fn + ': endTick wajib integer >= lastAccruedTick');
  }
  const events = [];
  let current = job;
  if (endTick > job.lastAccruedTick) {
    const accrued = accrueWages(manager, jobId, { toTick: endTick });
    if (!accrued.ok) return accrued;
    events.push(...accrued.events);
    current = accrued.job;
  }
  const after = { ...canonicalClone(current), status: 'ended', endTick };
  // Akrual di atas dapat mengubah revision — revision untuk dispatch akhir
  // diambil dari view segar sesudahnya (bukan snapshot awal fungsi).
  const fresh = createManagerReadView(manager, 'economy-engine');
  const result = dispatchJob(manager, 'JOB_ENDED', after, 'Pekerjaan ' + job.workerId + ' diakhiri pada tick ' + endTick,
    fresh.revision, ['economy.jobs', 'world.time']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events };
  events.push(result.event);
  return { ok: true, changed: true, job: after, events };
}
