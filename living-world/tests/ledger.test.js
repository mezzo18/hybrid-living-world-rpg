// Suite B10 Ledger (§85.1): validasi akun/transaksi, posting
// seimbang atomik + replay, posting tak seimbang/dana kurang/
// overflow/mata uang mismatch ditolak tanpa mutasi, command
// duplikat idempoten.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import {
  createAccount,
  getAccount,
  postLedgerTransaction,
  validateAccount,
  validateLedgerTransaction,
} from '../economy/ledger.js';
import { assert, assertEqual, assertThrows } from './assert.js';

const CURRENCIES = [
  { currencyId: 'coin', minorUnitScale: 100, maxBalance: 1000000 },
  { currencyId: 'gem', minorUnitScale: 1, maxBalance: 1000 },
];

function managerWithAccounts(worldId = 'b10-ledger-village', seed = 1313) {
  const w = new WorldManager({ worldId, seed });
  const employer = createAccount(w, {
    ownerRef: 'guild', currencyId: 'coin', accountType: 'treasury', balanceMinor: 10000,
  }, { currencies: CURRENCIES });
  const worker = createAccount(w, {
    ownerRef: 'npc_000001', currencyId: 'coin', accountType: 'personal', balanceMinor: 0,
  }, { currencies: CURRENCIES });
  assertEqual(employer.ok, true);
  assertEqual(worker.ok, true);
  return { w, employer: employer.account, worker: worker.account };
}

export function getLedgerTests() {
  return [
    {
      name: 'B10 §85.1 validasi akun & transaksi (posting wajib berjumlah nol)',
      run() {
        const account = {
          accountId: 'acct_tes', ownerRef: 'x', currencyId: 'coin',
          accountType: 'personal', balanceMinor: 0, status: 'active',
        };
        assert(validateAccount(account).valid);
        assert(!validateAccount({ ...account, balanceMinor: -1 }).valid);
        const tx = {
          id: 'ltx_tes', tick: 0, currencyId: 'coin',
          postings: [
            { accountId: 'a', deltaMinor: -5 },
            { accountId: 'b', deltaMinor: 5 },
          ],
          sourceCommandId: 'cmd', reasonCode: 'pay',
        };
        assert(validateLedgerTransaction(tx).valid);
        assert(!validateLedgerTransaction({
          ...tx, postings: [{ accountId: 'a', deltaMinor: -5 }],
        }).valid, 'tidak seimbang invalid');
        assertThrows(() => createAccount(new WorldManager({ worldId: 'x-tes', seed: 1 }), {
          ownerRef: 'x', currencyId: 'dollar', accountType: 'personal',
        }, { currencies: CURRENCIES }), 'CURRENCY_NOT_FOUND');
      },
    },
    {
      name: 'B10 §85.1 posting seimbang atomik + replay persis',
      run() {
        const { w, employer, worker } = managerWithAccounts();
        const before = w.snapshot();
        const posted = postLedgerTransaction(w, {
          currencyId: 'coin', sourceCommandId: 'pay-1', reasonCode: 'wage',
          postings: [
            { accountId: employer.accountId, deltaMinor: -3000 },
            { accountId: worker.accountId, deltaMinor: 3000 },
          ],
        }, { currencies: CURRENCIES });
        assertEqual(posted.ok, true, JSON.stringify(posted.reason ?? ''));
        assertEqual(getAccount(w.getState(), employer.accountId).balanceMinor, 7000);
        assertEqual(getAccount(w.getState(), worker.accountId).balanceMinor, 3000);
        const replay = replayEvents(before, posted.events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      },
    },
    {
      name: 'B10 §85.1 posting tak seimbang & LEDGER_INVALID: saldo tak berubah',
      run() {
        const { w, employer, worker } = managerWithAccounts('b10-ledger-unbalanced', 1314);
        const hash = w.hash();
        const bad = postLedgerTransaction(w, {
          currencyId: 'coin', sourceCommandId: 'pay-bad', reasonCode: 'wage',
          postings: [{ accountId: employer.accountId, deltaMinor: -3000 }],
        }, { currencies: CURRENCIES });
        assertEqual(bad.ok, false);
        assertEqual(bad.reason, 'LEDGER_INVALID');
        assertEqual(w.hash(), hash);
        assertEqual(getAccount(w.getState(), employer.accountId).balanceMinor, 10000);
        assertEqual(getAccount(w.getState(), worker.accountId).balanceMinor, 0);
      },
    },
    {
      name: 'B10 §85.1 dana kurang & overflow maxBalance ditolak tanpa mutasi',
      run() {
        const { w, employer, worker } = managerWithAccounts('b10-ledger-range', 1315);
        const tooMuch = postLedgerTransaction(w, {
          currencyId: 'coin', sourceCommandId: 'pay-big', reasonCode: 'wage',
          postings: [
            { accountId: employer.accountId, deltaMinor: -20000 },
            { accountId: worker.accountId, deltaMinor: 20000 },
          ],
        }, { currencies: CURRENCIES });
        assertEqual(tooMuch.ok, false);
        assertEqual(tooMuch.reason, 'BALANCE_OUT_OF_RANGE');
        const rich = createAccount(w, {
          ownerRef: 'rich', currencyId: 'coin', accountType: 'personal', balanceMinor: 999000,
        }, { currencies: CURRENCIES });
        const overflow = postLedgerTransaction(w, {
          currencyId: 'coin', sourceCommandId: 'pay-overflow', reasonCode: 'gift',
          postings: [
            { accountId: employer.accountId, deltaMinor: -3000 },
            { accountId: rich.account.accountId, deltaMinor: 3000 },
          ],
        }, { currencies: CURRENCIES });
        assertEqual(overflow.ok, false);
        assertEqual(overflow.reason, 'BALANCE_OUT_OF_RANGE', '999000+3000 > maxBalance 1000000');
        assertEqual(getAccount(w.getState(), employer.accountId).balanceMinor, 10000);
      },
    },
    {
      name: 'B10 §85.1 mata uang akun tak cocok ditolak; sourceCommand duplikat idempoten',
      run() {
        const { w, employer, worker } = managerWithAccounts('b10-ledger-currency', 1316);
        const gemAccount = createAccount(w, {
          ownerRef: 'npc_000001', currencyId: 'gem', accountType: 'personal', balanceMinor: 10,
        }, { currencies: CURRENCIES });
        const mismatch = postLedgerTransaction(w, {
          currencyId: 'coin', sourceCommandId: 'pay-mismatch', reasonCode: 'wage',
          postings: [
            { accountId: employer.accountId, deltaMinor: -100 },
            { accountId: gemAccount.account.accountId, deltaMinor: 100 },
          ],
        }, { currencies: CURRENCIES });
        assertEqual(mismatch.ok, false);
        assertEqual(mismatch.reason, 'CURRENCY_MISMATCH');
        const input = {
          currencyId: 'coin', sourceCommandId: 'pay-once', reasonCode: 'wage',
          postings: [
            { accountId: employer.accountId, deltaMinor: -1000 },
            { accountId: worker.accountId, deltaMinor: 1000 },
          ],
        };
        const first = postLedgerTransaction(w, input, { currencies: CURRENCIES });
        assertEqual(first.ok, true);
        const second = postLedgerTransaction(w, input, { currencies: CURRENCIES });
        assertEqual(second.ok, true);
        assertEqual(second.duplicate, true);
        assertEqual(second.events.length, 0);
        assertEqual(getAccount(w.getState(), worker.accountId).balanceMinor, 1000, 'terposting tepat sekali');
      },
    },
  ];
}
