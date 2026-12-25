// Ledger (Blueprint v1.4 §85.1, batch B10): mata uang integer minor
// saja; posting per currency wajib berjumlah nol; saldo selalu
// dalam [0, maxBalance]; tanpa konversi implisit lintas mata uang.
// Definisi mata uang adalah registry konfigurasi pemanggil.
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const CURRENCY_DEFINITION_FIELDS = Object.freeze(['currencyId', 'minorUnitScale', 'maxBalance']);
export const ACCOUNT_FIELDS = Object.freeze([
  'accountId', 'ownerRef', 'currencyId', 'accountType', 'balanceMinor', 'status',
]);
export const ACCOUNT_STATUSES = Object.freeze(['active', 'frozen', 'closed']);
export const POSTING_FIELDS = Object.freeze(['accountId', 'deltaMinor']);
export const LEDGER_TRANSACTION_FIELDS = Object.freeze([
  'id', 'tick', 'currencyId', 'postings', 'sourceCommandId', 'reasonCode',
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
function err(errors, path, expected, actual) {
  errors.push({ path, expected, actual });
}
function assertManager(manager, fn) {
  if (!manager || typeof manager.getState !== 'function' || typeof manager.dispatchNew !== 'function') {
    throw new TypeError(fn + ': manager wajib WorldManager (dengan getState/dispatchNew)');
  }
}

export function validateCurrencyDefinition(definition, path = 'currency') {
  const errors = [];
  if (!isPlainObject(definition)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: definition === null ? 'null' : typeof definition }] };
  }
  for (const key of Object.keys(definition)) {
    if (!CURRENCY_DEFINITION_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of CURRENCY_DEFINITION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(definition, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(definition.currencyId)) err(errors, path + '.currencyId', 'string tidak kosong', definition.currencyId);
  if (!Number.isSafeInteger(definition.minorUnitScale) || definition.minorUnitScale < 1) {
    err(errors, path + '.minorUnitScale', 'integer >= 1', definition.minorUnitScale);
  }
  if (!Number.isSafeInteger(definition.maxBalance) || definition.maxBalance < 1) {
    err(errors, path + '.maxBalance', 'integer >= 1', definition.maxBalance);
  }
  return { valid: errors.length === 0, errors };
}

export function createCurrencyRegistry(definitions) {
  if (!Array.isArray(definitions)) throw new TypeError('createCurrencyRegistry: definitions wajib array');
  const byId = new Map();
  for (const definition of definitions) {
    const check = validateCurrencyDefinition(definition);
    if (!check.valid) throw codedError('CURRENCY_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    if (byId.has(definition.currencyId)) throw codedError('CURRENCY_DUPLICATE', 'currencyId duplikat: ' + definition.currencyId);
    byId.set(definition.currencyId, Object.freeze({ ...definition }));
  }
  return Object.freeze({
    get(currencyId) { return byId.get(currencyId) ?? null; },
    has(currencyId) { return byId.has(currencyId); },
    list() { return [...byId.values()].sort((a, b) => (a.currencyId < b.currencyId ? -1 : 1)); },
  });
}
export function resolveCurrencyRegistry(input) {
  if (input === null || input === undefined) return createCurrencyRegistry([]);
  if (typeof input.get === 'function' && typeof input.list === 'function') return input;
  if (Array.isArray(input)) return createCurrencyRegistry(input);
  throw new TypeError('resolveCurrencyRegistry: input wajib registry/array/null');
}

export function validateAccount(account, path = 'account') {
  const errors = [];
  if (!isPlainObject(account)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: account === null ? 'null' : typeof account }] };
  }
  for (const key of Object.keys(account)) {
    if (!ACCOUNT_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of ACCOUNT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(account, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  for (const field of ['accountId', 'ownerRef', 'currencyId', 'accountType']) {
    if (!isNonEmptyString(account[field])) err(errors, path + '.' + field, 'string tidak kosong', account[field]);
  }
  if (!Number.isSafeInteger(account.balanceMinor) || account.balanceMinor < 0) {
    err(errors, path + '.balanceMinor', 'integer >= 0', account.balanceMinor);
  }
  if (!ACCOUNT_STATUSES.includes(account.status)) {
    err(errors, path + '.status', ACCOUNT_STATUSES.join('|'), account.status);
  }
  return { valid: errors.length === 0, errors };
}

export function validateLedgerTransaction(transaction, path = 'ledgerTransaction') {
  const errors = [];
  if (!isPlainObject(transaction)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: transaction === null ? 'null' : typeof transaction }] };
  }
  for (const key of Object.keys(transaction)) {
    if (!LEDGER_TRANSACTION_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of LEDGER_TRANSACTION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(transaction, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(transaction.id)) err(errors, path + '.id', 'string tidak kosong', transaction.id);
  if (!Number.isSafeInteger(transaction.tick) || transaction.tick < 0) err(errors, path + '.tick', 'integer >= 0', transaction.tick);
  if (!isNonEmptyString(transaction.currencyId)) err(errors, path + '.currencyId', 'string tidak kosong', transaction.currencyId);
  if (!Array.isArray(transaction.postings) || transaction.postings.length === 0) {
    err(errors, path + '.postings', 'array posting tidak kosong', transaction.postings);
  } else {
    let sum = 0;
    transaction.postings.forEach((posting, i) => {
      const p = path + '.postings[' + i + ']';
      if (!isPlainObject(posting)) { err(errors, p, 'plain object', typeof posting); return; }
      for (const key of Object.keys(posting)) {
        if (!POSTING_FIELDS.includes(key)) err(errors, p + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
      }
      if (!isNonEmptyString(posting.accountId)) err(errors, p + '.accountId', 'string tidak kosong', posting.accountId);
      if (!Number.isSafeInteger(posting.deltaMinor) || posting.deltaMinor === 0) {
        err(errors, p + '.deltaMinor', 'integer tak nol', posting.deltaMinor);
      } else sum += posting.deltaMinor;
    });
    if (sum !== 0) err(errors, path + '.postings', 'jumlah posting per currency = 0', sum);
  }
  if (!isNonEmptyString(transaction.sourceCommandId)) err(errors, path + '.sourceCommandId', 'string tidak kosong', transaction.sourceCommandId);
  if (!isNonEmptyString(transaction.reasonCode)) err(errors, path + '.reasonCode', 'string tidak kosong', transaction.reasonCode);
  return { valid: errors.length === 0, errors };
}

export function createAccountId(ownerRef, currencyId, accountType) {
  if (!isNonEmptyString(ownerRef) || !isNonEmptyString(currencyId) || !isNonEmptyString(accountType)) {
    throw new TypeError('createAccountId: ownerRef/currencyId/accountType wajib string tidak kosong');
  }
  return 'acct_' + hashString53(stableStringify([ownerRef, currencyId, accountType]));
}
export function createLedgerTransactionId(sourceCommandId, tick, currencyId) {
  if (!isNonEmptyString(sourceCommandId) || !isNonEmptyString(currencyId)) {
    throw new TypeError('createLedgerTransactionId: sourceCommandId/currencyId wajib string tidak kosong');
  }
  if (!Number.isSafeInteger(tick) || tick < 0) throw new RangeError('createLedgerTransactionId: tick wajib integer >= 0');
  return 'ltx_' + hashString53(stableStringify([sourceCommandId, tick, currencyId]));
}

export function getAccount(state, accountId) {
  const found = (Array.isArray(state.ledgerAccounts) ? state.ledgerAccounts : [])
    .find(a => a && a.accountId === accountId);
  return found ? canonicalClone(found) : null;
}
export function findLedgerTransaction(state, transactionId) {
  return (Array.isArray(state.ledgerTransactions) ? state.ledgerTransactions : [])
    .find(t => t && t.id === transactionId) ?? null;
}

export function applyAccountCreatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.account)) {
    throw codedError('ACCOUNT_INVALID', 'payload ACCOUNT_CREATED wajib {account}');
  }
  const check = validateAccount(payload.account);
  if (!check.valid) throw codedError('ACCOUNT_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.ledgerAccounts)) draft.ledgerAccounts = [];
  if (draft.ledgerAccounts.some(a => a && a.accountId === payload.account.accountId)) {
    throw codedError('ACCOUNT_DUPLICATE', 'akun sudah ada: ' + payload.account.accountId);
  }
  draft.ledgerAccounts.push(canonicalClone(payload.account));
  return canonicalClone(payload.account);
}

export function applyLedgerPostedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.transaction) || !Array.isArray(payload.accounts)) {
    throw codedError('LEDGER_INVALID', 'payload LEDGER_POSTED wajib {transaction, accounts[]}');
  }
  const check = validateLedgerTransaction(payload.transaction);
  if (!check.valid) throw codedError('LEDGER_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.ledgerAccounts)) draft.ledgerAccounts = [];
  if (!Array.isArray(draft.ledgerTransactions)) draft.ledgerTransactions = [];
  if (draft.ledgerTransactions.some(t => t && t.id === payload.transaction.id)) {
    throw codedError('LEDGER_DUPLICATE', 'transaksi sudah ada: ' + payload.transaction.id);
  }
  for (const account of payload.accounts) {
    const accountCheck = validateAccount(account);
    if (!accountCheck.valid) throw codedError('ACCOUNT_INVALID', accountCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    const index = draft.ledgerAccounts.findIndex(a => a && a.accountId === account.accountId);
    if (index < 0) throw codedError('ACCOUNT_NOT_FOUND', 'akun tidak ditemukan: ' + account.accountId);
    draft.ledgerAccounts[index] = canonicalClone(account);
  }
  draft.ledgerTransactions.push(canonicalClone(payload.transaction));
  return canonicalClone(payload.transaction);
}
export function accountCreatedReducer(draft, event) { applyAccountCreatedToDraft(draft, event.payload); }
export function ledgerPostedReducer(draft, event) { applyLedgerPostedToDraft(draft, event.payload); }

export function createAccount(manager, input, options = {}) {
  const fn = 'createAccount';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib objek');
  const registry = resolveCurrencyRegistry(options.currencies ?? null);
  const currency = registry.get(input.currencyId);
  if (!currency) throw codedError('CURRENCY_NOT_FOUND', 'mata uang tidak terdaftar: ' + String(input.currencyId));
  const account = {
    accountId: input.accountId ?? createAccountId(input.ownerRef, input.currencyId, input.accountType),
    ownerRef: input.ownerRef, currencyId: input.currencyId,
    accountType: input.accountType,
    balanceMinor: input.balanceMinor ?? 0,
    status: input.status ?? 'active',
  };
  const check = validateAccount(account);
  if (!check.valid) throw codedError('ACCOUNT_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (account.balanceMinor > currency.maxBalance) {
    throw codedError('ACCOUNT_INVALID', 'balanceMinor melebihi maxBalance ' + currency.maxBalance);
  }
  // Koreksi Tahap G: precondition membaca HANYA domain terdeklarasi via
  // SystemReadView; tulis lewat dispatchSystemCommand (actor economy-engine).
  const { view, revision } = createManagerReadView(manager, 'economy-engine');
  const state = { ledgerAccounts: view.read('economy.accounts') };
  if (getAccount(state, account.accountId)) {
    throw codedError('ACCOUNT_DUPLICATE', 'akun sudah ada: ' + account.accountId);
  }
  const result = dispatchSystemCommand(manager, {
    systemId: 'economy-engine', reads: ['economy.accounts'], expectedRevision: revision,
    event: {
      type: 'ACCOUNT_CREATED', targetIds: [], causeType: 'SYSTEM',
      payload: { account },
      effects: [{ system: 'economy-engine', description: 'Akun ' + account.accountType + ' untuk ' + account.ownerRef + ' dibuat' }],
    },
    mutator: draft => { applyAccountCreatedToDraft(draft, { account }); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, account, events: [result.event] };
}

/**
 * postLedgerTransaction(manager, input, options): posting atomik.
 * Validasi penuh sebelum transaksi: akun ada & active, mata uang
 * cocok, jumlah posting = 0, saldo hasil dalam [0, maxBalance].
 * sourceCommandId sama pada tick sama → idempoten (duplicate:true).
 */
export function postLedgerTransaction(manager, input, options = {}) {
  const fn = 'postLedgerTransaction';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib objek');
  // Koreksi Tahap G: baca precondition hanya domain terdeklarasi.
  const { view, revision } = createManagerReadView(manager, 'economy-engine');
  const state = {
    ledgerAccounts: view.read('economy.accounts'),
    ledgerTransactions: view.read('economy.ledger'),
    currentTime: view.read('world.time').currentTime,
  };
  const tick = options.tick ?? state.currentTime.tick;
  const registry = resolveCurrencyRegistry(options.currencies ?? null);
  const currency = registry.get(input.currencyId);
  if (!currency) throw codedError('CURRENCY_NOT_FOUND', 'mata uang tidak terdaftar: ' + String(input.currencyId));
  const transaction = {
    id: input.id ?? createLedgerTransactionId(input.sourceCommandId, tick, input.currencyId),
    tick, currencyId: input.currencyId,
    postings: input.postings,
    sourceCommandId: input.sourceCommandId, reasonCode: input.reasonCode,
  };
  const existing = findLedgerTransaction(state, transaction.id);
  if (existing) {
    return { ok: true, duplicate: true, transaction: canonicalClone(existing), events: [] };
  }
  const check = validateLedgerTransaction(transaction);
  if (!check.valid) {
    return { ok: false, reason: 'LEDGER_INVALID', errors: check.errors, events: [] };
  }
  const byAccount = new Map();
  for (const posting of transaction.postings) {
    byAccount.set(posting.accountId, (byAccount.get(posting.accountId) ?? 0) + posting.deltaMinor);
  }
  const accountsAfter = [];
  for (const [accountId, delta] of [...byAccount.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const account = getAccount(state, accountId);
    if (!account) return { ok: false, reason: 'ACCOUNT_NOT_FOUND', accountId, events: [] };
    if (account.currencyId !== input.currencyId) {
      return { ok: false, reason: 'CURRENCY_MISMATCH', accountId, events: [] };
    }
    if (account.status !== 'active') return { ok: false, reason: 'ACCOUNT_NOT_ACTIVE', accountId, events: [] };
    const balance = account.balanceMinor + delta;
    if (balance < 0 || balance > currency.maxBalance) {
      return { ok: false, reason: 'BALANCE_OUT_OF_RANGE', accountId, balanceMinor: balance, events: [] };
    }
    accountsAfter.push({ ...account, balanceMinor: balance });
  }
  const payload = { transaction, accounts: accountsAfter };
  const result = dispatchSystemCommand(manager, {
    systemId: 'economy-engine',
    reads: ['economy.accounts', 'economy.ledger', 'world.time'],
    expectedRevision: revision,
    event: {
      type: 'LEDGER_POSTED', targetIds: [], causeType: 'SYSTEM', payload,
      effects: [{ system: 'economy-engine', description: 'Transaksi ledger ' + transaction.sourceCommandId + ' diposting' }],
    },
    mutator: draft => { applyLedgerPostedToDraft(draft, payload); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, transaction, accounts: accountsAfter, events: [result.event] };
}
