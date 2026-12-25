// Suite B1 Transaction Ownership (Blueprint v1.4 §74.3–74.5): precondition
// divalidasi SEBELUM handler (counter membuktikan), context.write()
// memeriksa ownership+write-set per panggilan, executePlan atomik
// (revision +1 per plan, rollback utuh), idempotency command, dan jalur
// legacy dispatch tetap kompatibel.
import { WorldManager } from '../core/world-manager.js';
import { createSystemRegistry } from '../core/system-registry.js';
import { createTransactionContext } from '../core/transaction-context.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function manifest(over = {}) {
  return {
    systemId: 'world-core',
    contractVersion: 1,
    implementationVersion: '1.0.0',
    owns: [],
    reads: [],
    dependsOn: [],
    publishes: [],
    consumes: [],
    replayModes: {},
    deterministic: true,
    policyVersions: {},
    ...over,
  };
}

function registry() {
  return createSystemRegistry({
    domainOwners: {},
    manifests: [
      manifest({
        systemId: 'world-core', owns: ['world.time', 'world.locations'],
        reads: ['world.time'],
        publishes: ['TIME_ADVANCED'], replayModes: { TIME_ADVANCED: 'state-reducer' },
      }),
      manifest({
        systemId: 'character-engine', owns: ['character.needs', 'character.biology'],
        publishes: ['NEED_MARKER'], replayModes: { NEED_MARKER: 'state-reducer' },
      }),
      manifest({ systemId: 'psychology-engine', owns: ['psychology.personality'] }),
      manifest({ systemId: 'economy-engine', owns: ['economy.inventory'] }),
    ],
  });
}

function ctxInput(over = {}) {
  return {
    transactionId: 'tx-test',
    actorSystemId: 'world-core',
    commandId: 'cmd-test',
    correlationId: 'corr-test',
    idempotencyKey: 'idem-test',
    declaredWriteSet: ['world.time'],
    expectedRevision: 0,
    rulesetHash: 'rules-v1',
    policyVersions: {},
    causeEventIds: [],
    ...over,
  };
}

function timeEvent(manager, id, minutes) {
  const state = manager.getState();
  const to = manager.clock.advance(state.currentTime, minutes);
  return {
    id,
    worldId: state.worldId,
    type: 'TIME_ADVANCED',
    timestamp: to,
    cause: { type: 'SYSTEM', eventIds: [] },
    targetIds: [],
    payload: { minutes, fromTime: canonicalClone(state.currentTime), toTime: canonicalClone(to) },
    effects: [{ system: 'world-core', description: 'uji waktu ' + minutes + ' menit' }],
  };
}

function advancePatch(manager, minutes) {
  return (draft) => { draft.currentTime = manager.clock.advance(draft.currentTime, minutes); };
}

export function getTransactionOwnershipTests() {
  return [
    {
      name: 'B1 §74.5 psychology menulis economy.inventory → gagal SEBELUM handler (counter 0), state utuh',
      run() {
        const w = new WorldManager({ worldId: 'b1-village', seed: 5 });
        const reg = registry();
        const hashBefore = w.hash();
        let handlerCalls = 0;
        const err = assertThrows(() => w.dispatchCommand(
          { type: 'STEAL' },
          ctxInput({ actorSystemId: 'psychology-engine', declaredWriteSet: ['economy.inventory'] }),
          () => { handlerCalls++; return { eventDrafts: [] }; },
          reg,
        ), 'SYSTEM_WRITE_NOT_OWNED');
        assertEqual(err.code, 'SYSTEM_WRITE_NOT_OWNED');
        assertEqual(handlerCalls, 0, 'handler tidak boleh terpanggil bila precondition gagal');
        assertEqual(w.hash(), hashBefore, 'state/hash tidak berubah');
        assertEqual(w.revision, 0);
      },
    },
    {
      name: 'B1 §74.3 expectedRevision tidak cocok → EXPECTED_REVISION_MISMATCH sebelum handler',
      run() {
        const w = new WorldManager({ worldId: 'b1-village', seed: 5 });
        let handlerCalls = 0;
        const err = assertThrows(() => w.dispatchCommand(
          { moveMinutes: 1 },
          ctxInput({ expectedRevision: 99 }),
          () => { handlerCalls++; return { eventDrafts: [] }; },
          registry(),
        ), 'EXPECTED_REVISION_MISMATCH');
        assertEqual(err.code, 'EXPECTED_REVISION_MISMATCH');
        assertEqual(handlerCalls, 0);
      },
    },
    {
      name: 'B1 §74.5 context.write domain tak terdeklarasi → WRITE_SET_MISMATCH; tidak ada commit',
      run() {
        const w = new WorldManager({ worldId: 'b1-village', seed: 5 });
        const hashBefore = w.hash();
        const err = assertThrows(() => w.dispatchCommand(
          { mark: true },
          ctxInput({
            actorSystemId: 'character-engine',
            declaredWriteSet: ['character.needs'],
            idempotencyKey: 'idem-writeset',
          }),
          (readView, context) => {
            // Domain dimiliki actor tetapi TIDAK dideklarasikan pada write-set.
            context.write('character.biology', () => {});
            return { eventDrafts: [] };
          },
          registry(),
        ), 'WRITE_SET_MISMATCH');
        assertEqual(err.code, 'WRITE_SET_MISMATCH');
        assertEqual(w.hash(), hashBefore, 'tanpa commit parsial');
        assertEqual(w.getState().eventLog.length, 0);
      },
    },
    {
      name: 'B1 §74.3 dispatchCommand sukses: handler+context.write commit atomik, revision +1, event terbit',
      run() {
        const w = new WorldManager({ worldId: 'b1-village', seed: 5 });
        const res = w.dispatchCommand(
          { moveMinutes: 30 },
          ctxInput({ idempotencyKey: 'idem-ok-1' }),
          (readView, context) => {
            assertEqual(readView.read('world.time').currentTime.tick, 0, 'handler membaca view ter-commit');
            context.write('world.time', advancePatch(w, 30));
            return {
              eventDrafts: [Object.assign(timeEvent(w, 'evt_900001', 30), {})],
            };
          },
          registry(),
        );
        assertEqual(res.ok, true, JSON.stringify(res.errors));
        assertEqual(res.events.length, 1);
        assertEqual(w.revision, 1, 'satu plan = satu revision');
        assertEqual(w.getState().currentTime.tick, 30);
        assertEqual(w.getState().eventLog.length, 1);
      },
    },
    {
      name: 'B1 §74.3 executePlan multi-event: revision naik tepat satu; urutan event dipertahankan',
      run() {
        const w = new WorldManager({ worldId: 'b1-village', seed: 5 });
        const reg = registry();
        const e1 = timeEvent(w, 'evt_900001', 10);
        const e2 = timeEvent(w, 'evt_900002', 20);
        const result = w.transactions.executePlan(w.getState(), {
          context: ctxInput({ idempotencyKey: 'idem-plan-1' }),
          eventDrafts: [e1, e2],
          patches: [{ domainId: 'world.time', apply: advancePatch(w, 30) }],
        }, reg);
        assertEqual(result.ok, true, JSON.stringify(result.errors));
        // Terapkan plan lewat manager agar state aktif ikut (dispatchPlan).
        const dispatched = w.dispatchPlan({
          context: ctxInput({ idempotencyKey: 'idem-plan-2' }),
          eventDrafts: [timeEvent(w, 'evt_900003', 10), timeEvent(w, 'evt_900004', 20)],
          patches: [{ domainId: 'world.time', apply: advancePatch(w, 30) }],
        }, reg);
        assertEqual(dispatched.ok, true, JSON.stringify(dispatched.errors));
        assertEqual(dispatched.events.length, 2);
        assertEqual(w.revision, 1, 'plan kedua manager: revision total tepat 1');
        assertDeepEqual(w.getState().eventLog.map(e => e.id), ['evt_900003', 'evt_900004']);
      },
    },
    {
      name: 'B1 §74.3 executePlan: patch di luar declaredWriteSet ditolak sebelum mutator (counter 0)',
      run() {
        const w = new WorldManager({ worldId: 'b1-village', seed: 5 });
        let mutatorCalls = 0;
        const result = w.dispatchPlan({
          context: ctxInput({ actorSystemId: 'character-engine', declaredWriteSet: ['character.needs'] }),
          eventDrafts: [],
          patches: [{ domainId: 'character.biology', apply: () => { mutatorCalls++; } }],
        }, registry());
        assertEqual(result.ok, false);
        assert(result.errorDetails.some(d => d.code === 'WRITE_SET_MISMATCH'),
          'kode WRITE_SET_MISMATCH, dapat: ' + JSON.stringify(result.errorDetails));
        assertEqual(mutatorCalls, 0, 'mutator tidak boleh berjalan');
        assertEqual(w.revision, 0);
      },
    },
    {
      name: 'B1 §74.3 executePlan: event type di luar manifest.publishes → EVENT_PUBLISH_NOT_DECLARED',
      run() {
        const w = new WorldManager({ worldId: 'b1-village', seed: 5 });
        const bogus = timeEvent(w, 'evt_900010', 5);
        bogus.type = 'TIME_TRAVEL';
        const result = w.dispatchPlan({
          context: ctxInput({}),
          eventDrafts: [bogus],
          patches: [{ domainId: 'world.time', apply: advancePatch(w, 5) }],
        }, registry());
        assertEqual(result.ok, false);
        assert(result.errorDetails.some(d => d.code === 'EVENT_PUBLISH_NOT_DECLARED'),
          JSON.stringify(result.errorDetails));
        assertEqual(w.getState().eventLog.length, 0);
      },
    },
    {
      name: 'B1 §74.3 executePlan rollback: patch kedua melempar → tidak ada event/revision/state berubah',
      run() {
        const w = new WorldManager({ worldId: 'b1-village', seed: 5 });
        const hashBefore = w.hash();
        const result = w.dispatchPlan({
          context: ctxInput({ declaredWriteSet: ['world.time', 'world.locations'] }),
          eventDrafts: [timeEvent(w, 'evt_900020', 10)],
          patches: [
            { domainId: 'world.time', apply: advancePatch(w, 10) },
            { domainId: 'world.locations', apply: () => { throw new Error('boom patch kedua'); } },
          ],
        }, registry());
        assertEqual(result.ok, false);
        assert(result.errorDetails.some(d => d.code === 'MUTATOR_FAILED'));
        assertEqual(w.hash(), hashBefore, 'rollback utuh termasuk patch pertama');
        assertEqual(w.revision, 0);
        assertEqual(w.getState().eventLog.length, 0);
      },
    },
    {
      name: 'B1 §75.2 idempotency: key sama + request sama → hasil lama tanpa handlerassistant kedua; key sama + beda request → konflik',
      run() {
        const w = new WorldManager({ worldId: 'b1-village', seed: 5 });
        const reg = registry();
        let handlerCalls = 0;
        const handler = (readView, context) => {
          handlerCalls++;
          context.write('world.time', advancePatch(w, 15));
          return { eventDrafts: [timeEvent(w, 'evt_900030', 15)] };
        };
        const first = w.dispatchCommand(
          { moveMinutes: 15 }, ctxInput({ idempotencyKey: 'idem-retry' }), handler, reg,
        );
        assertEqual(first.ok, true);
        assertEqual(handlerCalls, 1);
        // Retry wajar: expectedRevision kini 1, key & command sama.
        const retry = w.dispatchCommand(
          { moveMinutes: 15 },
          ctxInput({ idempotencyKey: 'idem-retry', expectedRevision: w.revision }),
          handler, reg,
        );
        assertEqual(handlerCalls, 1, 'handler TIDAK dijalankan ulang untuk retry identik');
        assertEqual(retry.ok, true);
        assertEqual(retry.transactionId, 'tx-test');
        assertEqual(w.revision, 1, 'tidak ada commit kedua');
        const err = assertThrows(() => w.dispatchCommand(
          { moveMinutes: 99 },
          ctxInput({ idempotencyKey: 'idem-retry', expectedRevision: w.revision }),
          handler, reg,
        ), 'IDEMPOTENCY_KEY_CONFLICT');
        assertEqual(err.code, 'IDEMPOTENCY_KEY_CONFLICT');
        assertEqual(handlerCalls, 1);
      },
    },
    {
      name: 'B1 §74.3 legacy adapter: dispatchNew/advanceMinutes lama tetap bekerja persis',
      run() {
        const w = new WorldManager({ worldId: 'b1-village', seed: 5 });
        const res = w.advanceMinutes(60);
        assertEqual(res.ok, true, JSON.stringify(res.errors));
        assertEqual(w.getState().currentTime.tick, 60);
        assertEqual(w.revision, 1);
        assertEqual(w.getState().eventLog[0].type, 'TIME_ADVANCED');
      },
    },
    {
      name: 'B1 §74.3 konteks tertutup: field asing & actor kosong ditolak; write tanpa registry ditolak',
      run() {
        assertThrows(() => createTransactionContext(ctxInput({ liar: 1 })), 'field tidak dikenal');
        assertThrows(() => createTransactionContext(ctxInput({ actorSystemId: '' })), 'actorSystemId wajib');
        assertThrows(() => createTransactionContext(ctxInput({ declaredWriteSet: ['a', 'a'] })), 'duplikat');
        assertThrows(() => createTransactionContext(ctxInput({ expectedRevision: -1 })), 'expectedRevision wajib');
        const bare = createTransactionContext(ctxInput({}));
        assertThrows(() => bare.write('world.time', () => {}), 'memerlukan registry');
      },
    },
  ];
}
