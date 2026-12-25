// Suite B3 Global Scheduler — task services & ordering (Blueprint v1.4
// §75.3): deterministic task IDs, unique active taskKey + replace rules,
// comparator eksak (independen urutan sisip), boundary calculation §75.4,
// cancel/getNextDueTick, dan replay reducer SCHEDULED_TASK_*.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import {
  createScheduledTaskId,
  validateScheduledTask,
  compareScheduledTasks,
  nextCadenceTick,
  computeNextBoundary,
} from '../core/scheduled-task.js';
import {
  scheduleTask,
  cancelTask,
  getScheduledTasks,
  getNextScheduledDueTick,
  createGlobalScheduler,
} from '../core/global-scheduler.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function manager(seed = 42) {
  return new WorldManager({ worldId: 'b3-village', seed });
}

function taskInput(over = {}) {
  return {
    taskKey: 'aging-check',
    taskType: 'AGING_TICK',
    ownerSystemId: 'character-engine',
    dueTick: 60,
    ...over,
  };
}

function mkTask(over = {}) {
  const base = {
    taskId: 'task_x', taskKey: 'k1', taskType: 'T1', ownerSystemId: 'world-core',
    ownerEntityId: null, dueTick: 60, createdTick: 0, sequence: 1, priority: 0,
    payload: {}, status: 'pending', retryCount: 0, maxRetries: 0, policyVersion: '1',
    ...over,
  };
  if (base.taskId === 'task_x') {
    base.taskId = createScheduledTaskId('b3-village', base.taskKey, base.dueTick, base.sequence, base.taskType);
  }
  return base;
}

export function getGlobalSchedulerTests() {
  return [
    {
      name: 'B3 §75.3 taskId deterministik dari tuple (worldId,taskKey,dueTick,sequence,taskType)',
      run() {
        const a = createScheduledTaskId('b3-village', 'k1', 60, 1, 'T1');
        const b = createScheduledTaskId('b3-village', 'k1', 60, 1, 'T1');
        assertEqual(a, b, 'tuple sama → ID sama');
        assert(a.startsWith('task_'));
        assert(a !== createScheduledTaskId('b3-village', 'k1', 60, 2, 'T1'), 'sequence beda → ID beda');
        assert(a !== createScheduledTaskId('b3-village', 'k1', 61, 1, 'T1'), 'dueTick beda → ID beda');
        assertThrows(() => createScheduledTaskId('', 'k1', 60, 1, 'T1'), 'worldId wajib');
        assertThrows(() => createScheduledTaskId('w', 'k1', -1, 1, 'T1'), 'dueTick wajib');
      },
    },
    {
      name: 'B3 §75.3 validasi ScheduledTask tertutup: field asing/hilang, status, retry, due<created ditolak',
      run() {
        assert(validateScheduledTask(mkTask()).valid);
        assert(!validateScheduledTask({ ...mkTask(), liar: 1 }).valid);
        const missing = mkTask(); delete missing.priority;
        assert(!validateScheduledTask(missing).valid);
        assert(!validateScheduledTask(mkTask({ status: 'done' })).valid);
        assert(!validateScheduledTask(mkTask({ retryCount: -1 })).valid);
        assert(!validateScheduledTask(mkTask({ dueTick: 5, createdTick: 10 })).valid, 'dueTick < createdTick');
        const badSeq = mkTask(); badSeq.sequence = 0;
        assert(!validateScheduledTask(badSeq).valid, 'sequence 0 (mutasi pasca-konstruksi; helper menolak membuat ID sequence 0)');
        assert(!validateScheduledTask(mkTask({ payload: [] })).valid, 'payload harus objek');
        assert(validateScheduledTask(mkTask({ priority: -3 })).valid, 'priority negatif sah');
      },
    },
    {
      name: 'B3 §75.3 comparator eksak: dueTick↑ priority↓ owner↑ entity(hilang dulu)↑ type↑ key↑ seq↑ id↑',
      run() {
        const tasks = [
          mkTask({ taskKey: 'b', dueTick: 60, priority: 5, ownerEntityId: 'npc_2', sequence: 3 }),
          mkTask({ taskKey: 'a', dueTick: 60, priority: 5, ownerEntityId: null, sequence: 9 }),
          mkTask({ taskKey: 'c', dueTick: 30, priority: -1, sequence: 7 }),
          mkTask({ taskKey: 'd', dueTick: 60, priority: 9, ownerSystemId: 'zoo-system' === 'x' ? 'x' : 'action-system', sequence: 1 }),
          mkTask({ taskKey: 'e', dueTick: 60, priority: 5, ownerEntityId: 'npc_1', sequence: 2 }),
        ];
        const sorted = [...tasks].sort(compareScheduledTasks).map(t => t.taskKey);
        assertDeepEqual(sorted, ['c', 'd', 'a', 'e', 'b'],
          'due30 dulu; lalu priority9; priority5: entity null dulu, npc_1, npc_2');
        const shuffled = [tasks[3], tasks[0], tasks[4], tasks[1], tasks[2]];
        assertDeepEqual([...shuffled].sort(compareScheduledTasks).map(t => t.taskKey), sorted,
          'hasil independen urutan sisip');
        // Owner system membelah sebelum entity:
        const byOwner = [
          mkTask({ taskKey: 'z1', ownerSystemId: 'zoo-owner', ownerEntityId: null }),
          mkTask({ taskKey: 'a1', ownerSystemId: 'action-system', ownerEntityId: 'npc_9' }),
        ];
        // 'zoo-owner' bukan ID dikenal di sini — comparator murni tetap lexical.
        assertDeepEqual([...byOwner].sort(compareScheduledTasks).map(t => t.taskKey), ['a1', 'z1']);
      },
    },
    {
      name: 'B3 §75.4 nextCadenceTick & computeNextBoundary: minimum target/task/cadence/extra',
      run() {
        assertEqual(nextCadenceTick(0, 60), 60);
        assertEqual(nextCadenceTick(59, 60), 60);
        assertEqual(nextCadenceTick(60, 60), 120);
        assertEqual(nextCadenceTick(0, 60, 30), 30);
        assertEqual(nextCadenceTick(30, 60, 30), 90);
        const state = { scheduledTasks: [mkTask({ dueTick: 90 }), mkTask({ taskKey: 'k2', sequence: 2, dueTick: 45 })] };
        assertEqual(computeNextBoundary(state, 0, 180, { cadences: [{ periodTicks: 60 }] }), 45, 'task 45 paling awal');
        assertEqual(computeNextBoundary(state, 45, 180, { cadences: [{ periodTicks: 60 }] }), 60, 'cadence 60 berikutnya');
        assertEqual(computeNextBoundary({ scheduledTasks: [] }, 0, 180, { cadences: [{ periodTicks: 60 }], extraBoundaries: [170, 33] }), 33, 'extra boundary menang');
        assertEqual(computeNextBoundary({ scheduledTasks: [] }, 0, 50, { cadences: [{ periodTicks: 60 }] }), 50, 'target membatasi');
        assertEqual(computeNextBoundary({ scheduledTasks: [mkTask({ dueTick: 10, status: 'cancelled' })] }, 0, 100, {}), 100,
          'task cancelled tidak dihitung');
      },
    },
    {
      name: 'B3 §75.3 scheduleTask: satu event, sequence deterministik, state meta lazy',
      run() {
        const w = manager();
        assert(!('scheduledTasks' in w.getState()), 'sebelum transaksi scheduler: tanpa key (golden aman)');
        const res = scheduleTask(w, taskInput());
        assertEqual(res.ok, true, JSON.stringify(res.errors));
        assertEqual(res.task.sequence, 1);
        assertEqual(res.task.taskId, createScheduledTaskId('b3-village', 'aging-check', 60, 1, 'AGING_TICK'));
        assertEqual(res.task.createdTick, 0);
        assertEqual(res.task.status, 'pending');
        assertEqual(res.event.type, 'SCHEDULED_TASK_SCHEDULED');
        const res2 = scheduleTask(w, taskInput({ taskKey: 'second', dueTick: 120 }));
        assertEqual(res2.task.sequence, 2, 'sequence naik dari schedulerMeta');
        assertEqual(getScheduledTasks(w).length, 2);
        assertEqual(getNextScheduledDueTick(w), 60);
      },
    },
    {
      name: 'B3 §75.3 scheduleTask validasi: field asing/taskId caller, dueTick masa lalu, tipe buruk',
      run() {
        const w = manager();
        assertThrows(() => scheduleTask(w, taskInput({ taskId: 'task_palsu' })), 'field tidak dikenal');
        assertThrows(() => scheduleTask(w, taskInput({ sequence: 5 })), 'field tidak dikenal');
        assertThrows(() => scheduleTask(w, taskInput({ dueTick: -1 })), 'dueTick wajib');
        assertThrows(() => scheduleTask(w, taskInput({ dueTick: 1.5 })), 'dueTick wajib');
        assertThrows(() => scheduleTask(w, taskInput({ priority: 1.5 })), 'priority wajib');
        w.advanceHours(2); // tick 120
        assertThrows(() => scheduleTask(w, taskInput({ taskKey: 'late', dueTick: 119 })), 'di masa lalu');
        assert(scheduleTask(w, taskInput({ taskKey: 'now', dueTick: 120 })).ok, 'due tepat sekarang diizinkan (recovery)');
      },
    },
    {
      name: 'B3 §75.3 taskKey unik aktif: duplikat SCHEDULED_TASK_DUPLICATE; replace wajib expectedTaskId cocok',
      run() {
        const w = manager();
        const first = scheduleTask(w, taskInput()).task;
        const dup = assertThrows(() => scheduleTask(w, taskInput({ dueTick: 90 })), 'SCHEDULED_TASK_DUPLICATE');
        assertEqual(dup.code, 'SCHEDULED_TASK_DUPLICATE');
        const wrongReplace = assertThrows(
          () => scheduleTask(w, taskInput({ dueTick: 90, replace: true, expectedTaskId: 'task_salah' })),
          'SCHEDULED_TASK_REPLACE_MISMATCH',
        );
        assertEqual(wrongReplace.code, 'SCHEDULED_TASK_REPLACE_MISMATCH');
        const replaced = scheduleTask(w, taskInput({ dueTick: 90, replace: true, expectedTaskId: first.taskId }));
        assertEqual(replaced.ok, true, JSON.stringify(replaced.errors));
        const all = getScheduledTasks(w);
        assertEqual(all.filter(t => t.status === 'pending').length, 1, 'hanya satu taskKey aktif');
        assertEqual(all.find(t => t.taskId === first.taskId).status, 'cancelled', 'task lama ditandai cancelled');
        assertEqual(all.find(t => t.status === 'pending').dueTick, 90);
      },
    },
    {
      name: 'B3 §75.5 cancelTask: berdasarkan id/key, kedua-duanya ditolak; tak ditemukan berkode',
      run() {
        const w = manager();
        const t = scheduleTask(w, taskInput()).task;
        assertThrows(() => cancelTask(w, {}), 'tepat satu');
        assertThrows(() => cancelTask(w, { taskId: t.taskId, taskKey: t.taskKey }), 'tepat satu');
        const notFound = assertThrows(() => cancelTask(w, { taskId: 'task_tidak_ada' }), 'SCHEDULED_TASK_NOT_FOUND');
        assertEqual(notFound.code, 'SCHEDULED_TASK_NOT_FOUND');
        const res = cancelTask(w, { taskKey: 'aging-check', reason: 'uji batal' });
        assertEqual(res.ok, true, JSON.stringify(res.errors));
        assertEqual(getScheduledTasks(w, { status: 'pending' }).length, 0);
        assertEqual(getScheduledTasks(w)[0].status, 'cancelled');
        assertEqual(getNextScheduledDueTick(w), null);
      },
    },
    {
      name: 'B3 §75.3 getScheduledTasks mengembalikan clone terurut comparator',
      run() {
        const w = manager();
        scheduleTask(w, taskInput({ taskKey: 'late', dueTick: 120, priority: 0 }));
        scheduleTask(w, taskInput({ taskKey: 'early-high', dueTick: 60, priority: 9 }));
        scheduleTask(w, taskInput({ taskKey: 'early-low', dueTick: 60, priority: 1 }));
        const got = getScheduledTasks(w);
        assertDeepEqual(got.map(t => t.taskKey), ['early-high', 'early-low', 'late']);
        got[0].taskKey = 'DIRUSAK';
        assertEqual(getScheduledTasks(w)[0].taskKey, 'early-high', 'clone terisolasi');
      },
    },
    {
      name: 'B3 §75.4 handler registry: duplikat ditolak, descriptor divalidasi, urutan systemId/registry',
      run() {
        const s = createGlobalScheduler();
        const h = { systemId: 'world-core', executeProposal: () => ({}) };
        s.registerHandler(h);
        assertThrows(() => s.registerHandler(h), 'HANDLER_DUPLICATE');
        assertThrows(() => s.registerHandler({ systemId: 'x-engine' }), 'executeProposal wajib');
        assertThrows(() => s.registerHandler({ systemId: 'x-engine', cadence: { periodTicks: 0 }, executeProposal: () => ({}) }), 'cadence wajib');
        s.registerHandler({ systemId: 'action-system', cadence: { periodTicks: 30 }, executeProposal: () => ({}) });
        assertDeepEqual(s.listHandlers().map(x => x.systemId), ['action-system', 'world-core']);
        assertDeepEqual(s.cadences(), [{ systemId: 'action-system', periodTicks: 30, phaseTick: 0 }]);
      },
    },
    {
      name: 'B3 §75 replay: SCHEDULED_TASK_SCHEDULED/CANCELLED direplay persis dari event log',
      run() {
        const w = manager(99);
        const startSnap = w.snapshot();
        const logMark = startSnap.state.eventLog.length;
        const t = scheduleTask(w, taskInput()).task;
        scheduleTask(w, taskInput({ taskKey: 'lain', dueTick: 30 }));
        cancelTask(w, { taskId: t.taskId, reason: 'tes replay' });
        const events = canonicalClone(w.getState().eventLog.slice(logMark));
        const res = replayEvents(startSnap, events, { expectedState: w.getState() });
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.finalHash, w.hash());
        assertDeepEqual(res.state.scheduledTasks, w.getState().scheduledTasks);
      },
    },
    {
      name: 'B3 §75 replay tamper: taskId palsu pada event SCHEDULED ditolak utuh',
      run() {
        const w = manager(99);
        const startSnap = w.snapshot();
        scheduleTask(w, taskInput());
        const events = canonicalClone(w.getState().eventLog.slice(startSnap.state.eventLog.length));
        events[0].payload.task.taskId = 'task_palsu';
        const res = replayEvents(startSnap, events);
        assertEqual(res.ok, false);
        assert(String(res.firstFailure.message).includes('SCHEDULED_TASK_ID_MISMATCH'),
          res.firstFailure.message);
      },
    },
  ];
}
