// Suite B10 Jobs & Payroll (§85.3): akrual rasional remainder
// terbawa (split-invariance persis), payroll batch atomik
// all-or-nothing, dana kurang tanpa event, terminasi menutup
// akrual tepat di endTick.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { createAccount, getAccount } from '../economy/ledger.js';
import {
  accrueWages,
  createJob,
  findJob,
  runPayroll,
  terminateJob,
  validateJob,
} from '../economy/jobs.js';
import { assert, assertEqual, assertThrows } from './assert.js';

const CURRENCIES = [{ currencyId: 'coin', minorUnitScale: 100, maxBalance: 1000000 }];

function managerWithJob(worldId, seed, { employerBalance = 10000, wage = 10 } = {}) {
  const w = new WorldManager({ worldId, seed });
  const employer = createAccount(w, {
    ownerRef: 'guild', currencyId: 'coin', accountType: 'treasury', balanceMinor: employerBalance,
  }, { currencies: CURRENCIES });
  const worker = createAccount(w, {
    ownerRef: 'npc_000002', currencyId: 'coin', accountType: 'personal', balanceMinor: 0,
  }, { currencies: CURRENCIES });
  assertEqual(employer.ok, true);
  assertEqual(worker.ok, true);
  const created = createJob(w, {
    employerAccountId: employer.account.accountId, workerId: 'npc_000002',
    roleId: 'baker', wageMinorPerWorldHour: wage,
  });
  assertEqual(created.ok, true, JSON.stringify(created.result ?? created.reason ?? ''));
  return { w, employer: employer.account, worker: worker.account, job: created.job };
}

export function getJobTests() {
  return [
    {
      name: 'B10 §85.3 validasi Job tertutup (remainder ternormalisasi)',
      run() {
        const { job } = managerWithJob('b10-jobs-validation', 1501);
        assert(validateJob(job).valid);
        assert(!validateJob({ ...job, status: 'paused' }).valid);
        assert(!validateJob({ ...job, accruedNumerator: job.accruedDenominator }).valid,
          'remainder harus < denominator');
        assert(!validateJob({ ...job, extra: 1 }).valid);
        assertThrows(() => createJob(new WorldManager({ worldId: 'b10-jobs-noworker', seed: 1 }), {
          employerAccountId: 'acct_hilang', workerId: 'npc_000001', roleId: 'x', wageMinorPerWorldHour: 1,
        }), 'ACCOUNT_NOT_FOUND');
      },
    },
    {
      name: 'B10 §85.3 akrual split-invariance: 7+7 menit ≡ 14 menit persis (paid & remainder)',
      run() {
        const a = managerWithJob('b10-jobs-split-a', 1502, { wage: 10 });
        wAdvance(a.w, 7);
        const a1 = accrueWages(a.w, a.job.jobId, { toTick: 7 });
        assertEqual(a1.paidMinor, 1);
        assertEqual(a1.job.accruedNumerator, 10);
        wAdvance(a.w, 7);
        const a2 = accrueWages(a.w, a.job.jobId, { toTick: 14 });
        assertEqual(a2.paidMinor, 1);
        assertEqual(a2.job.accruedMinor, 2);
        assertEqual(a2.job.accruedNumerator, 20);

        const b = managerWithJob('b10-jobs-split-b', 1502, { wage: 10 });
        wAdvance(b.w, 14);
        const b1 = accrueWages(b.w, b.job.jobId, { toTick: 14 });
        assertEqual(b1.paidMinor, 2);
        assertEqual(b1.job.accruedMinor, a2.job.accruedMinor);
        assertEqual(b1.job.accruedNumerator, a2.job.accruedNumerator);
        assertEqual(b1.job.lastAccruedTick, a2.job.lastAccruedTick);
      },
    },
    {
      name: 'B10 §85.3 payroll: saldo berpindah atomik, accruedMinor nol, replay segmen persis',
      run() {
        const { w, employer, worker, job } = managerWithJob('b10-jobs-payroll', 1503, { wage: 120 });
        wAdvance(w, 60);
        const accrued = accrueWages(w, job.jobId, { toTick: 60 });
        assertEqual(accrued.ok, true);
        assertEqual(accrued.job.accruedMinor, 120);
        const before = w.snapshot();
        const paid = runPayroll(w, employer.accountId);
        assertEqual(paid.ok, true, JSON.stringify(paid.reason ?? ''));
        assertEqual(paid.paidMinor, 120);
        assertEqual(getAccount(w.getState(), employer.accountId).balanceMinor, 9880);
        assertEqual(getAccount(w.getState(), worker.accountId).balanceMinor, 120);
        assertEqual(findJob(w.getState(), job.jobId).accruedMinor, 0);
        const replay = replayEvents(before, paid.events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        const again = runPayroll(w, employer.accountId);
        assertEqual(again.changed, false, 'payroll kedua tanpa tunggakan = no-op');
      },
    },
    {
      name: 'B10 §85.3 payroll dana employer kurang: INSUFFICIENT_FUNDS all-or-nothing tanpa event',
      run() {
        const { w, employer, job } = managerWithJob('b10-jobs-poor', 1504, { employerBalance: 1, wage: 120 });
        wAdvance(w, 60);
        accrueWages(w, job.jobId, { toTick: 60 });
        const hash = w.hash();
        const paid = runPayroll(w, employer.accountId);
        assertEqual(paid.ok, false);
        assertEqual(paid.reason, 'INSUFFICIENT_FUNDS');
        assertEqual(w.hash(), hash);
        assertEqual(findJob(w.getState(), job.jobId).accruedMinor, 120, 'tunggakan tetap tercatat');
      },
    },
    {
      name: 'B10 §85.3 terminateJob: akrual ditutup tepat endTick; akrual sesudahnya ditolak; payroll tetap membayar',
      run() {
        const { w, employer, worker, job } = managerWithJob('b10-jobs-terminate', 1505, { wage: 120 });
        wAdvance(w, 30);
        const ended = terminateJob(w, job.jobId, { endTick: 30 });
        assertEqual(ended.ok, true);
        assertEqual(ended.job.status, 'ended');
        assertEqual(ended.job.endTick, 30);
        assertEqual(ended.job.lastAccruedTick, 30);
        assertEqual(ended.job.accruedMinor, 60);
        const after = accrueWages(w, job.jobId, { toTick: 30 });
        assertEqual(after.ok, false);
        assertEqual(after.reason, 'JOB_NOT_ACTIVE');
        const paid = runPayroll(w, employer.accountId);
        assertEqual(paid.ok, true);
        assertEqual(getAccount(w.getState(), worker.accountId).balanceMinor, 60);
      },
    },
  ];
}

function wAdvance(w, minutes) {
  const result = w.advanceMinutes(minutes);
  assertEqual(result.ok, true);
  return result;
}
