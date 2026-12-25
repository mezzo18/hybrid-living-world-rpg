// Trade (Blueprint v1.4 §85.3, batch B10): offer dengan harga unit
// integer; accept memvalidasi ulang stok & dana lalu menyelesaikan
// transfer item + debit/credit ledger secara ATOMIK dalam satu
// transaksi (payload membawa after-state akun, stack, transaksi,
// dan offer). Event TRADE_OFFER_CREATED/TRADE_EXPIRED ditambahkan
// karena daftar §85.4 hanya memuat TRADE_ACCEPTED (audit).
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import { getAccount, validateLedgerTransaction } from './ledger.js';
import { findInventoryStack, getInventoryStack } from './inventory.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const TRADE_OFFER_FIELDS = Object.freeze([
  'id', 'sellerRef', 'buyerRef', 'itemId', 'quantityMilli',
  'unitPriceMinor', 'currencyId', 'expiresTick', 'status',
]);
export const TRADE_OFFER_STATUSES = Object.freeze(['open', 'accepted', 'expired', 'cancelled']);
export const TRADE_MILLI_PER_ITEM = 1000;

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

export function validateTradeOffer(offer, path = 'tradeOffer') {
  const errors = [];
  if (!isPlainObject(offer)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: offer === null ? 'null' : typeof offer }] };
  }
  for (const key of Object.keys(offer)) {
    if (!TRADE_OFFER_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of TRADE_OFFER_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(offer, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(offer.id)) err(errors, path + '.id', 'string tidak kosong', offer.id);
  for (const field of ['sellerRef', 'buyerRef', 'itemId', 'currencyId']) {
    if (!isNonEmptyString(offer[field])) err(errors, path + '.' + field, 'string tidak kosong', offer[field]);
  }
  if (!Number.isSafeInteger(offer.quantityMilli) || offer.quantityMilli < 1) {
    err(errors, path + '.quantityMilli', 'integer >= 1', offer.quantityMilli);
  }
  if (!Number.isSafeInteger(offer.unitPriceMinor) || offer.unitPriceMinor < 0) {
    err(errors, path + '.unitPriceMinor', 'integer >= 0 (minor per satuan item)', offer.unitPriceMinor);
  }
  if (!Number.isSafeInteger(offer.expiresTick) || offer.expiresTick < 0) {
    err(errors, path + '.expiresTick', 'integer >= 0', offer.expiresTick);
  }
  if (!TRADE_OFFER_STATUSES.includes(offer.status)) {
    err(errors, path + '.status', TRADE_OFFER_STATUSES.join('|'), offer.status);
  }
  if (Number.isSafeInteger(offer.unitPriceMinor) && Number.isSafeInteger(offer.quantityMilli)
    && (offer.unitPriceMinor * offer.quantityMilli) % TRADE_MILLI_PER_ITEM !== 0) {
    err(errors, path + '.unitPriceMinor', 'total harga harus integer minor (habis dibagi 1000 per-milli)', offer.unitPriceMinor);
  }
  return { valid: errors.length === 0, errors };
}

export function tradeTotalMinor(offer) {
  return (offer.unitPriceMinor * offer.quantityMilli) / TRADE_MILLI_PER_ITEM;
}
export function createTradeOfferId(sellerRef, buyerRef, itemId, createdTick) {
  return 'trade_' + hashString53(stableStringify([sellerRef, buyerRef, itemId, createdTick]));
}
export function findTradeOffer(state, offerId) {
  return (Array.isArray(state.tradeOffers) ? state.tradeOffers : [])
    .find(o => o && o.id === offerId) ?? null;
}

function upsertOffer(draft, offer) {
  const check = validateTradeOffer(offer);
  if (!check.valid) throw codedError('TRADE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.tradeOffers)) draft.tradeOffers = [];
  const index = draft.tradeOffers.findIndex(o => o && o.id === offer.id);
  if (index >= 0) draft.tradeOffers[index] = canonicalClone(offer);
  else draft.tradeOffers.push(canonicalClone(offer));
  return canonicalClone(offer);
}

export function applyTradeOfferCreatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.offer)) {
    throw codedError('TRADE_INVALID', 'payload TRADE_OFFER_CREATED wajib {offer}');
  }
  if (findTradeOffer(draft, payload.offer.id)) {
    throw codedError('TRADE_DUPLICATE', 'offer sudah ada: ' + payload.offer.id);
  }
  return upsertOffer(draft, payload.offer);
}
export function applyTradeAcceptedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.offer)
    || (payload.transaction !== null && !isPlainObject(payload.transaction)) || !Array.isArray(payload.accounts)
    || !Array.isArray(payload.stacks)) {
    throw codedError('TRADE_INVALID', 'payload TRADE_ACCEPTED wajib {offer, transaction, accounts[], stacks[]}');
  }
  const txCheck = payload.transaction === null ? null : validateLedgerTransaction(payload.transaction);
  if (txCheck && !txCheck.valid) throw codedError('TRADE_INVALID', txCheck.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.ledgerAccounts)) draft.ledgerAccounts = [];
  if (!Array.isArray(draft.ledgerTransactions)) draft.ledgerTransactions = [];
  if (!Array.isArray(draft.inventoryStacks)) draft.inventoryStacks = [];
  if (payload.transaction === null) {
    if (!Array.isArray(draft.inventoryStacks)) draft.inventoryStacks = [];
    for (const stack of payload.stacks) {
      const index = draft.inventoryStacks.findIndex(s => s && s.inventoryId === stack.inventoryId);
      if (index >= 0) draft.inventoryStacks[index] = canonicalClone(stack);
      else draft.inventoryStacks.push(canonicalClone(stack));
    }
    return upsertOffer(draft, payload.offer);
  }
  if (draft.ledgerTransactions.some(t => t && t.id === payload.transaction.id)) {
    throw codedError('LEDGER_DUPLICATE', 'transaksi sudah ada: ' + payload.transaction.id);
  }
  for (const account of payload.accounts) {
    const index = draft.ledgerAccounts.findIndex(a => a && a.accountId === account.accountId);
    if (index < 0) throw codedError('ACCOUNT_NOT_FOUND', 'akun tidak ditemukan: ' + account.accountId);
    draft.ledgerAccounts[index] = canonicalClone(account);
  }
  draft.ledgerTransactions.push(canonicalClone(payload.transaction));
  for (const stack of payload.stacks) {
    const index = draft.inventoryStacks.findIndex(s => s && s.inventoryId === stack.inventoryId);
    if (index >= 0) draft.inventoryStacks[index] = canonicalClone(stack);
    else draft.inventoryStacks.push(canonicalClone(stack));
  }
  return upsertOffer(draft, payload.offer);
}
export function applyTradeOfferUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.offer)) {
    throw codedError('TRADE_INVALID', 'payload wajib {offer}');
  }
  return upsertOffer(draft, payload.offer);
}
export function tradeOfferCreatedReducer(draft, event) { applyTradeOfferCreatedToDraft(draft, event.payload); }
export function tradeAcceptedReducer(draft, event) { applyTradeAcceptedToDraft(draft, event.payload); }
export function tradeExpiredReducer(draft, event) { applyTradeOfferUpdatedToDraft(draft, event.payload); }

export function createTradeOffer(manager, input, options = {}) {
  const fn = 'createTradeOffer';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib objek');
  const { view, revision } = createManagerReadView(manager, 'economy-engine');
  const state = {
    tradeOffers: view.read('economy.trade'),
    currentTime: view.read('world.time').currentTime,
  };
  const tick = options.tick ?? state.currentTime.tick;
  const offer = {
    id: input.id ?? createTradeOfferId(input.sellerRef, input.buyerRef, input.itemId, tick),
    sellerRef: input.sellerRef, buyerRef: input.buyerRef, itemId: input.itemId,
    quantityMilli: input.quantityMilli, unitPriceMinor: input.unitPriceMinor,
    currencyId: input.currencyId,
    expiresTick: input.expiresTick ?? tick + 1440,
    status: 'open',
  };
  const check = validateTradeOffer(offer);
  if (!check.valid) throw codedError('TRADE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (findTradeOffer(state, offer.id)) throw codedError('TRADE_DUPLICATE', 'offer sudah ada: ' + offer.id);
  const result = dispatchSystemCommand(manager, {
    systemId: 'economy-engine', reads: ['economy.trade', 'world.time'], expectedRevision: revision,
    event: {
      type: 'TRADE_OFFER_CREATED', targetIds: [], causeType: 'SYSTEM',
      payload: { offer },
      effects: [{ system: 'economy-engine', description: 'Offer dagang ' + offer.itemId + ' dari ' + offer.sellerRef }],
    },
    mutator: draft => { applyTradeOfferCreatedToDraft(draft, { offer }); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, offer, events: [result.event] };
}

/**
 * acceptTradeOffer(manager, offerId, options{buyerAccountId,
 * sellerAccountId, locationRef?, tick?}): validasi ulang stok & dana;
 * satu transaksi TRADE_ACCEPTED membawa ledger + transfer stack.
 * Dana/stok kurang → tanpa event, tanpa perubahan.
 */
export function acceptTradeOffer(manager, offerId, options = {}) {
  const fn = 'acceptTradeOffer';
  assertManager(manager, fn);
  const { view, revision } = createManagerReadView(manager, 'economy-engine');
  const inv = view.read('economy.inventory');
  const state = {
    tradeOffers: view.read('economy.trade'),
    inventoryStacks: inv.inventoryStacks,
    ledgerAccounts: view.read('economy.accounts'),
    currentTime: view.read('world.time').currentTime,
  };
  const offer = findTradeOffer(state, offerId);
  if (!offer) throw codedError('TRADE_NOT_FOUND', 'offer tidak ditemukan: ' + offerId);
  if (offer.status !== 'open') {
    return { ok: false, reason: 'OFFER_NOT_OPEN', offer: canonicalClone(offer), events: [] };
  }
  const tick = options.tick ?? state.currentTime.tick;
  if (tick > offer.expiresTick) return { ok: false, reason: 'OFFER_EXPIRED', events: [] };
  const sellerStacks = (Array.isArray(state.inventoryStacks) ? state.inventoryStacks : [])
    .filter(s => s && s.ownerRef === offer.sellerRef && s.itemId === offer.itemId
      && (options.locationRef === undefined || s.locationRef === options.locationRef));
  if (sellerStacks.length > 1) return { ok: false, reason: 'AMBIGUOUS_LOCATION', events: [] };
  const sellerStack = sellerStacks[0] ?? null;
  if (!sellerStack) return { ok: false, reason: 'SELLER_STACK_NOT_FOUND', events: [] };
  if (sellerStack.quantityMilli - sellerStack.reservedMilli < offer.quantityMilli) {
    return { ok: false, reason: 'INSUFFICIENT_STOCK', events: [] };
  }
  const buyerAccount = getAccount(state, options.buyerAccountId);
  const sellerAccount = getAccount(state, options.sellerAccountId);
  if (!buyerAccount) return { ok: false, reason: 'BUYER_ACCOUNT_NOT_FOUND', events: [] };
  if (!sellerAccount) return { ok: false, reason: 'SELLER_ACCOUNT_NOT_FOUND', events: [] };
  if (buyerAccount.status !== 'active' || sellerAccount.status !== 'active') {
    return { ok: false, reason: 'ACCOUNT_NOT_ACTIVE', events: [] };
  }
  if (buyerAccount.currencyId !== offer.currencyId || sellerAccount.currencyId !== offer.currencyId) {
    return { ok: false, reason: 'CURRENCY_MISMATCH', events: [] };
  }
  const total = tradeTotalMinor(offer);
  if (buyerAccount.balanceMinor < total) {
    return { ok: false, reason: 'INSUFFICIENT_FUNDS', totalMinor: total, events: [] };
  }
  const buyerAfter = { ...canonicalClone(buyerAccount), balanceMinor: buyerAccount.balanceMinor - total };
  const sellerAfter = { ...canonicalClone(sellerAccount), balanceMinor: sellerAccount.balanceMinor + total };
  const sellerStackAfter = {
    ...canonicalClone(sellerStack),
    quantityMilli: sellerStack.quantityMilli - offer.quantityMilli,
  };
  let buyerStack = findInventoryStack(state, offer.buyerRef, offer.itemId, sellerStack.locationRef);
  if (!buyerStack) {
    buyerStack = {
      inventoryId: 'inv_' + hashString53(stableStringify([offer.buyerRef, offer.itemId, sellerStack.locationRef])),
      itemId: offer.itemId, quantityMilli: 0, reservedMilli: 0,
      qualityMilli: sellerStack.qualityMilli,
      locationRef: sellerStack.locationRef, ownerRef: offer.buyerRef,
    };
  }
  const buyerStackAfter = {
    ...canonicalClone(buyerStack),
    quantityMilli: buyerStack.quantityMilli + offer.quantityMilli,
  };
  const transaction = {
    id: 'ltx_' + hashString53(stableStringify(['trade', offer.id, tick])),
    tick, currencyId: offer.currencyId,
    postings: [
      { accountId: buyerAccount.accountId, deltaMinor: -total },
      { accountId: sellerAccount.accountId, deltaMinor: total },
    ],
    sourceCommandId: 'trade:' + offer.id, reasonCode: 'trade-accept',
  };
  // Transaksi nol-total (harga 0): posting nol dilarang validator —
  // dalam kasus itu catat transaksi hanya bila total > 0.
  const offerAfter = { ...canonicalClone(offer), status: 'accepted' };
  const payload = total === 0
    ? {
      offer: offerAfter,
      transaction: { ...transaction, postings: [
        { accountId: buyerAccount.accountId, deltaMinor: 0 },
      ] },
      accounts: [buyerAfter, sellerAfter],
      stacks: [sellerStackAfter, buyerStackAfter],
    }
    : {
      offer: offerAfter, transaction,
      accounts: [buyerAfter, sellerAfter],
      stacks: [sellerStackAfter, buyerStackAfter],
    };
  if (total === 0) {
    // Jalur harga nol: cukup perbarui offer & stacks (tanpa posting).
    payload.transaction = null;
    payload.accounts = [];
    const zeroPayload = { offer: offerAfter, stacks: [sellerStackAfter, buyerStackAfter] };
    const result = dispatchSystemCommand(manager, {
      systemId: 'economy-engine',
      reads: ['economy.trade', 'economy.inventory', 'economy.accounts', 'world.time'],
      expectedRevision: revision,
      event: {
        type: 'TRADE_ACCEPTED', targetIds: [], causeType: 'SYSTEM',
        payload: { ...zeroPayload, transaction: null },
        effects: [{ system: 'economy-engine', description: 'Offer ' + offer.itemId + ' diterima (gratis)' }],
      },
      mutator: draft => {
        if (!Array.isArray(draft.inventoryStacks)) draft.inventoryStacks = [];
        for (const stack of zeroPayload.stacks) {
          const index = draft.inventoryStacks.findIndex(s => s && s.inventoryId === stack.inventoryId);
          if (index >= 0) draft.inventoryStacks[index] = canonicalClone(stack);
          else draft.inventoryStacks.push(canonicalClone(stack));
        }
        upsertOffer(draft, offerAfter);
      },
    });
    if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
    return { ok: true, offer: offerAfter, transaction: null, events: [result.event] };
  }
  const result = dispatchSystemCommand(manager, {
    systemId: 'economy-engine',
    reads: ['economy.trade', 'economy.inventory', 'economy.accounts', 'world.time'],
    expectedRevision: revision,
    event: {
      type: 'TRADE_ACCEPTED', targetIds: [], causeType: 'SYSTEM', payload,
      effects: [{ system: 'economy-engine', description: 'Offer ' + offer.itemId + ' diterima seharga ' + total + ' minor' }],
    },
    mutator: draft => { applyTradeAcceptedToDraft(draft, payload); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, offer: offerAfter, transaction, events: [result.event] };
}

/** expireTradeOffers(manager): offer open dengan expiresTick < tick kini → expired. */
export function expireTradeOffers(manager) {
  const { view } = createManagerReadView(manager, 'economy-engine');
  const state = {
    tradeOffers: view.read('economy.trade'),
    currentTime: view.read('world.time').currentTime,
  };
  const tick = state.currentTime.tick;
  const due = (Array.isArray(state.tradeOffers) ? state.tradeOffers : [])
    .filter(o => o && o.status === 'open' && o.expiresTick < tick)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const expiredIds = [];
  const events = [];
  for (const offer of due) {
    const after = { ...canonicalClone(offer), status: 'expired' };
    // Revision segar per iterasi (dispatch sebelumnya mengubah revision).
    const fresh = createManagerReadView(manager, 'economy-engine');
    const result = dispatchSystemCommand(manager, {
      systemId: 'economy-engine', reads: ['economy.trade', 'world.time'], expectedRevision: fresh.revision,
      event: {
        type: 'TRADE_EXPIRED', targetIds: [], causeType: 'SYSTEM',
        payload: { offer: after },
        effects: [{ system: 'economy-engine', description: 'Offer ' + offer.itemId + ' kedaluwarsa' }],
      },
      mutator: draft => { applyTradeOfferUpdatedToDraft(draft, { offer: after }); },
    });
    if (!result.ok) return { ok: false, expiredIds, events, result };
    expiredIds.push(offer.id);
    events.push(result.event);
  }
  return { ok: true, expiredIds, events };
}

export { getInventoryStack };
