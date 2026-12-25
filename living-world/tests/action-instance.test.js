// Suite B9 ActionInstance (§83.1): validasi tertutup instance,
// ID deterministik (tuple & commandId idempoten), factory default,
// draft helpers create/update & reducer-shaped errors.
import {
  applyActionInstanceCreatedToDraft,
  applyActionInstanceUpdatedToDraft,
  createActionInstance,
  createActionInstanceId,
  validateActionInstance,
} from '../action/action-instance.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function instanceFactory(over = {}) {
  return {
    id: 'actinst_tes001', actionId: 'eat', actorId: 'npc_000001',
    targetRef: null, parameters: {}, status: 'proposed',
    requestedTick: 0, startedTick: null, completionTick: null,
    reservationIds: [], progressMilli: 0, failureCode: null,
    ...over,
  };
}

export function getActionInstanceTests() {
  return [
    {
      name: 'B9 §83.1 validasi ActionInstance tertutup',
      run() {
        assert(validateActionInstance(instanceFactory()).valid);
        assert(!validateActionInstance(instanceFactory({ liar: 1 })).valid);
        assert(!validateActionInstance(instanceFactory({ status: 'terbang' })).valid);
        assert(!validateActionInstance(instanceFactory({ progressMilli: 100001 })).valid);
        assert(!validateActionInstance(instanceFactory({ parameters: [] })).valid,
          'parameters wajib plain object');
        assert(!validateActionInstance(instanceFactory({
          startedTick: 10, completionTick: 5,
        })).valid);
        assert(!validateActionInstance(instanceFactory({
          reservationIds: ['a', 'a'],
        })).valid);
      },
    },
    {
      name: 'B9 §83.1 ID deterministik: tuple aktor/aksi/target/tick; commandId idempoten lintas tick',
      run() {
        const a = createActionInstanceId('npc_000001', 'eat', 'target-food', 100);
        assertEqual(a, createActionInstanceId('npc_000001', 'eat', 'target-food', 100));
        assert(a !== createActionInstanceId('npc_000001', 'eat', 'target-food', 101));
        assert(a !== createActionInstanceId('npc_000002', 'eat', 'target-food', 100));
        assert(a.startsWith('actinst_'));
        const cmd1 = createActionInstanceId('npc_000001', 'eat', null, 100, 'cmd-7');
        const cmd2 = createActionInstanceId('npc_000001', 'eat', null, 555, 'cmd-7');
        assertEqual(cmd1, cmd2, 'commandId sama = instance sama (idempoten)');
        assert(cmd1 !== createActionInstanceId('npc_000001', 'eat', null, 100, 'cmd-8'));
      },
    },
    {
      name: 'B9 §83.1 factory default proposed & draft helpers (duplikat/hilang ditolak)',
      run() {
        const instance = createActionInstance({
          actorId: 'npc_000001', actionId: 'eat', requestedTick: 3,
        });
        assertEqual(instance.status, 'proposed');
        assertEqual(instance.progressMilli, 0);
        assertEqual(instance.failureCode, null);
        assertDeepEqual(instance.reservationIds, []);
        const draft = { actionInstances: [] };
        applyActionInstanceCreatedToDraft(draft, { instance });
        assertEqual(draft.actionInstances.length, 1);
        assertThrows(() => applyActionInstanceCreatedToDraft(draft, { instance }), 'DUPLICATE');
        const updated = { ...instance, status: 'running', startedTick: 3 };
        applyActionInstanceUpdatedToDraft(draft, { instance: updated });
        assertEqual(draft.actionInstances[0].status, 'running');
        assertThrows(() => applyActionInstanceUpdatedToDraft({ actionInstances: [] }, { instance: updated }), 'NOT_FOUND');
      },
    },
  ];
}
