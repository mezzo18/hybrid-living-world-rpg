// Suite B10 Trade (§85.3): total harga integer minor; accept
// atomik (ledger + transfer stack dalam satu transaksi);
// dana/stok kurang ditolak tanpa mutasi; accept ganda ditolak;
// expiry sweep.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { createAccount, getAccount } from '../economy/ledger.js';
import {
  createInventoryStack,
  findInventoryStack,
  reserveInventory,
} from '../economy/inventory.js';
import {
  acceptTradeOffer,
  createTradeOffer,
  expireTradeOffers,
  findTradeOffer,
  validateTradeOffer,
} from '../economy/trade.js';
import { assert, assertDeepEqual, assertEqual } from './assert.js';

const CURRENCIES = [{ currencyId: 'coin', minorUnitScale: 100, maxBalance: 1000000 }];

function managerWithTrade(worldId = 'b10-trade-market', seed = 1703, buyerBalance = 10000) {
  const w = new WorldManager({ worldId, seed });
  const sellerStack = createInventoryStack(w, {
    ownerRef: 'npc_000001', itemId: 'bread', locationRef: 'pasar', quantityMilli: 5000,
  });
  const buyerAcc = createAccount(w, {
    ownerRef: 'npc_000002', currencyId: 'coin', accountType: 'personal', balanceMinor: buyerBalance,
  }, { currencies: CURRENCIES });
  const sellerAcc = createAccount(w, {
    ownerRef: 'npc_000001', currencyId: 'coin', accountType: 'personal', balanceMinor: 0,
  }, { currencies: CURRENCIES });
  assertEqual(sellerStack.ok, true);
  assertEqual(buyerAcc.ok, true);
  assertEqual(sellerAcc.ok, true);
  return {
    w, sellerStack: sellerStack.stack,
    buyerAccount: buyerAcc.account, sellerAccount: sellerAcc.account,
  };
}

function createBreadOffer(w, overrides = {}) {
  const created = createTradeOffer(w, {
    sellerRef: 'npc_000001', buyerRef: 'npc_000002', itemId: 'bread',
    quantityMilli: 2000, unitPriceMinor: 3, currencyId: 'coin', expiresTick: 100,
    ...overrides,
  });
  assertEqual(created.ok, true, JSON.stringify(created.result ?? ''));
  return created.offer;
}

export function getTradeTests() {
  return [
    {
      name: 'B10 §85.3 validasi offer: total harga wajib habis dibagi per-milli',
      run() {
        const { w } = managerWithTrade('b10-trade-validation', 1701);
        const offer = createBreadOffer(w);
        assert(validateTradeOffer(offer).valid);
        assert(!validateTradeOffer({
          ...offer, quantityMilli: 1500,
        }).valid, '1500×3/1000 bukan integer minor');
        assert(!validateTradeOffer({ ...offer, status: 'pending' }).valid);
      },
    },
    {
      name: 'B10 §85.3 accept atomik: ledger + stack berpindah dalam satu transaksi, replay persis',
      run() {
        const { w, sellerStack, buyerAccount, sellerAccount } = managerWithTrade();
        const offer = createBreadOffer(w);
        const before = w.snapshot();
        const accepted = acceptTradeOffer(w, offer.id, {
          buyerAccountId: buyerAccount.accountId,
          sellerAccountId: sellerAccount.accountId,
          locationRef: 'pasar',
        });
        assertEqual(accepted.ok, true, JSON.stringify(accepted.reason ?? ''));
        assertEqual(getAccount(w.getState(), buyerAccount.accountId).balanceMinor, 9994);
        assertEqual(getAccount(w.getState(), sellerAccount.accountId).balanceMinor, 6);
        const sellerAfter = findInventoryStack(w.getState(), 'npc_000001', 'bread', 'pasar');
        assertEqual(sellerAfter.inventoryId, sellerStack.inventoryId);
        assertEqual(sellerAfter.quantityMilli, 3000);
        const buyerStack = findInventoryStack(w.getState(), 'npc_000002', 'bread', 'pasar');
        assert(buyerStack && buyerStack.quantityMilli === 2000, 'stack buyer dibuat 2000');
        assertEqual(findTradeOffer(w.getState(), offer.id).status, 'accepted');
        const replay = replayEvents(before, accepted.events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      },
    },
    {
      name: 'B10 §85.3 dana kurang: INSUFFICIENT_FUNDS dan hash manager tak berubah',
      run() {
        const { w, buyerAccount, sellerAccount } = managerWithTrade('b10-trade-poor', 1704, 5);
        const offer = createBreadOffer(w);
        const hash = w.hash();
        const accepted = acceptTradeOffer(w, offer.id, {
          buyerAccountId: buyerAccount.accountId,
          sellerAccountId: sellerAccount.accountId,
          locationRef: 'pasar',
        });
        assertEqual(accepted.ok, false);
        assertEqual(accepted.reason, 'INSUFFICIENT_FUNDS');
        assertEqual(w.hash(), hash);
        assertEqual(findTradeOffer(w.getState(), offer.id).status, 'open');
      },
    },
    {
      name: 'B10 §85.3 accept kedua ditolak OFFER_NOT_OPEN; stok ter-reserve mengurangi available',
      run() {
        const { w, sellerStack, buyerAccount, sellerAccount } = managerWithTrade('b10-trade-twice', 1705);
        const offer = createBreadOffer(w);
        const first = acceptTradeOffer(w, offer.id, {
          buyerAccountId: buyerAccount.accountId,
          sellerAccountId: sellerAccount.accountId,
          locationRef: 'pasar',
        });
        assertEqual(first.ok, true);
        const second = acceptTradeOffer(w, offer.id, {
          buyerAccountId: buyerAccount.accountId,
          sellerAccountId: sellerAccount.accountId,
          locationRef: 'pasar',
        });
        assertEqual(second.ok, false);
        assertEqual(second.reason, 'OFFER_NOT_OPEN');

        const hold = reserveInventory(w, {
          commandId: 'hold-trade', inventoryId: sellerStack.inventoryId, quantityMilli: 2000,
        });
        assertEqual(hold.ok, true);
        const offer2 = createBreadOffer(w, { id: 'trade_kedua', quantityMilli: 2000 });
        const blocked = acceptTradeOffer(w, offer2.id, {
          buyerAccountId: buyerAccount.accountId,
          sellerAccountId: sellerAccount.accountId,
          locationRef: 'pasar',
        });
        assertEqual(blocked.ok, false);
        assertEqual(blocked.reason, 'INSUFFICIENT_STOCK', 'available 1000 < 2000 setelah reservasi');
      },
    },
    {
      name: 'B10 §85.3 expireTradeOffers: offer lewat expiresTick menjadi expired',
      run() {
        const { w } = managerWithTrade('b10-trade-expire', 1706);
        const offer = createBreadOffer(w, { expiresTick: 5 });
        assertDeepEqual(expireTradeOffers(w).expiredIds, []);
        w.advanceMinutes(6);
        const swept = expireTradeOffers(w);
        assertEqual(swept.ok, true);
        assertDeepEqual(swept.expiredIds, [offer.id]);
        assertEqual(findTradeOffer(w.getState(), offer.id).status, 'expired');
      },
    },
  ];
}
