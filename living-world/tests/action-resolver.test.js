// Suite B9 Action Resolver (§83.2–83.4): pipeline propose→start→
// complete atomik dengan reservasi deterministik, aksi invalid &
// resource kurang tanpa reservasi, perintah duplikat idempoten,
// kontensi batch satu pemenang (§83.3), interrupt per policy &
// pelepasan reservasi, completion tepat sekali, mustHold & handler
// hilang, durasi condition, progress monoton, konflik concurrency
// group, kontensi tile spasial, replay persis.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { generatePopulation } from '../character/character-simulation.js';
import { createMap } from '../spatial/map-schema.js';
import { findReservation } from '../spatial/occupancy.js';
import { findActionInstance } from '../action/action-instance.js';
import {
  completeAction,
  createActionReservationId,
  findActionReservation,
  heldMilliForResource,
  interruptAction,
  proposeAction,
  reportActionProgress,
  resolveProposals,
  sortProposals,
  startAction,
  validateAction,
} from '../action/action-resolver.js';
import { definitionFactory } from './action-definition.test.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function eatDef(over = {}) {
  return definitionFactory({
    actionId: 'eat',
    preconditionIds: ['has-food-access'],
    effectIds: ['fed'],
    durationPolicy: { kind: 'fixed', ticks: 10 },
    resourceCosts: [{ resourceId: 'energy', quantityMilli: 1000 }],
    interruptionPolicy: 'any-boundary',
    priority: 50,
    ...over,
  });
}

function recordEffect(effectId) {
  return (draft, ctx) => {
    if (!Array.isArray(draft.actionTestEffects)) draft.actionTestEffects = [];
    draft.actionTestEffects.push({ effectId, instanceId: ctx.instance.id });
  };
}

function options(over = {}) {
  return {
    registry: [eatDef()],
    preconditionFacts: ['has-food-access'],
    availableMilli: { energy: 5000 },
    effectHandlers: { fed: recordEffect('fed') },
    ...over,
  };
}

function manager(worldId = 'b9-action-village', seed = 9090) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 2);
  return w;
}

export function getActionResolverTests() {
  return [
    {
      name: 'B9 §83.4 aksi invalid tanpa instance/reservasi: ACTION_NOT_FOUND, PRECONDITION_UNMET, PERMISSION_DENIED',
      run() {
        const w = manager();
        const unknown = proposeAction(w, { actorId: 'npc_000001', actionId: 'terbang' }, options());
        assertEqual(unknown.ok, false);
        assertDeepEqual(unknown.reasons, ['ACTION_NOT_FOUND']);
        assertDeepEqual(unknown.events.map(e => e.type), ['ACTION_REJECTED']);
        const noFacts = proposeAction(w, { actorId: 'npc_000001', actionId: 'eat' },
          options({ preconditionFacts: [] }));
        assertEqual(noFacts.ok, false);
        assertDeepEqual(noFacts.reasons, ['PRECONDITION_UNMET']);
        const denied = proposeAction(w, { actorId: 'npc_000001', actionId: 'eat' },
          options({ permissions: () => false }));
        assertDeepEqual(denied.reasons, ['PERMISSION_DENIED']);
        const ghost = proposeAction(w, { actorId: 'npc_hilang', actionId: 'eat' }, options());
        assert(ghost.reasons.includes('ACTOR_NOT_FOUND'));
        assertEqual((w.getState().actionInstances ?? []).length, 0, 'tanpa instance');
        assertEqual((w.getState().actionReservations ?? []).length, 0, 'tanpa reservasi');
      },
    },
    {
      name: 'B9 §83.2 pipeline fixed: propose→start (held)→NOT_DUE→complete (consumed, efek sekali) + replay persis',
      run() {
        const w = manager('b9-action-fixed', 9091);
        const before = w.snapshot();
        const proposed = proposeAction(w, { actorId: 'npc_000001', actionId: 'eat' }, options());
        assertEqual(proposed.ok, true, JSON.stringify(proposed.reasons ?? ''));
        const events = [...proposed.events];
        const started = startAction(w, proposed.instance.id, options());
        assertEqual(started.ok, true, JSON.stringify(started.reasons ?? started.reason ?? ''));
        assertEqual(started.instance.status, 'running');
        assertEqual(started.instance.startedTick, 0);
        assertEqual(started.instance.completionTick, 10);
        assertEqual(started.reservations.length, 1);
        assertEqual(started.reservations[0].id,
          createActionReservationId(proposed.instance.id, 'energy'));
        assertEqual(heldMilliForResource(w.getState(), 'energy'), 1000);
        events.push(...started.events);
        const hashAfterStart = w.hash();
        const early = completeAction(w, proposed.instance.id, options());
        assertEqual(early.ok, false);
        assertEqual(early.reason, 'NOT_DUE');
        w.advanceMinutes(10);
        const beforeComplete = w.snapshot();
        const completed = completeAction(w, proposed.instance.id, options());
        assertEqual(completed.ok, true, JSON.stringify(completed.reason ?? ''));
        const completeEvents = [...completed.events];
        const instance = findActionInstance(w.getState(), proposed.instance.id);
        assertEqual(instance.status, 'completed');
        assertEqual(instance.progressMilli, 100000);
        assertEqual(heldMilliForResource(w.getState(), 'energy'), 0);
        assertEqual(findActionReservation(w.getState(), started.reservations[0].id).status, 'consumed');
        assertDeepEqual(w.getState().actionTestEffects,
          [{ effectId: 'fed', instanceId: proposed.instance.id }]);
        const replayStart = replayEvents(before, events, { expectedState: w.getState() });
        // Replay tahap propose+start dari snapshot awal harus mencapai
        // persis hash sesudah start (sebelum waktu dimajukan).
        assert(replayStart.ok || replayStart.finalHash === hashAfterStart,
          JSON.stringify(replayStart.firstFailure ?? replayStart.firstDifference));
        assertEqual(replayStart.finalHash, hashAfterStart);
        const replay = replayEvents(beforeComplete, completeEvents, { expectedState: w.getState() });
        // Mutasi draft oleh effect handler pemanggil (actionTestEffects)
        // tidak dapat direduksi dari payload ACTION_COMPLETED — replay
        // persis berlaku untuk state milik resolver (instance +
        // reservasi). Handler owner nyata wajib mempersistensikan
        // outcome lewat payload/record domainnya sendiri (catatan audit).
        assertDeepEqual(replay.state.actionInstances, w.getState().actionInstances);
        assertDeepEqual(replay.state.actionReservations, w.getState().actionReservations);
        assertEqual(replay.state.actionTestEffects ?? null, null,
          'batas terdokumentasi: efek handler draft tidak ikut replay');
      },
    },
    {
      name: 'B9 §83.4 completion tepat sekali: completeAction kedua INSTANCE_NOT_RUNNING tanpa efek ganda',
      run() {
        const w = manager('b9-action-once', 9092);
        const instant = definitionFactory({
          actionId: 'drink', preconditionIds: [], effectIds: ['drank'],
          durationPolicy: { kind: 'instant', ticks: 0 },
          resourceCosts: [], interruptionPolicy: 'never', priority: 10,
        });
        const opts = options({
          registry: [instant],
          effectHandlers: { drank: recordEffect('drank') },
        });
        const proposed = proposeAction(w, { actorId: 'npc_000001', actionId: 'drink' }, opts);
        assertEqual(proposed.ok, true);
        const started = startAction(w, proposed.instance.id, opts);
        assertEqual(started.ok, true);
        assertEqual(started.instant, true, 'instant selesai dalam panggilan start');
        assertEqual(findActionInstance(w.getState(), proposed.instance.id).status, 'completed');
        const again = completeAction(w, proposed.instance.id, opts);
        assertEqual(again.ok, false);
        assertEqual(again.reason, 'INSTANCE_NOT_RUNNING');
        assertEqual((w.getState().actionTestEffects ?? []).length, 1, 'efek tepat sekali');
      },
    },
    {
      name: 'B9 §83.2 resource kurang: propose ditolak RESOURCE_UNAVAILABLE; start ulang tanpa reservasi',
      run() {
        const w = manager('b9-action-resource', 9093);
        const poor = options({ availableMilli: { energy: 500 } });
        const validation = validateAction(w, { actorId: 'npc_000001', actionId: 'eat' }, poor);
        assertEqual(validation.ok, false);
        assertDeepEqual(validation.reasons, ['RESOURCE_UNAVAILABLE']);
        const proposed = proposeAction(w, { actorId: 'npc_000001', actionId: 'eat' }, poor);
        assertEqual(proposed.ok, false, 'proposal tanpa bukti resource ditolak');
        const proposedOk = proposeAction(w, { actorId: 'npc_000001', actionId: 'eat' }, options());
        assertEqual(proposedOk.ok, true);
        const started = startAction(w, proposedOk.instance.id, poor);
        assertEqual(started.ok, false);
        assertDeepEqual(started.reasons, ['RESOURCE_UNAVAILABLE']);
        assertEqual(findActionInstance(w.getState(), proposedOk.instance.id).status, 'proposed',
          'instance tetap proposed');
        assertEqual((w.getState().actionReservations ?? []).length, 0, 'tanpa reservasi parsial');
        assertEqual(heldMilliForResource(w.getState(), 'energy'), 0);
      },
    },
    {
      name: 'B9 §83.4 perintah duplikat idempoten via commandId',
      run() {
        const w = manager('b9-action-duplicate', 9094);
        const input = { actorId: 'npc_000001', actionId: 'eat', commandId: 'cmd-eat-1' };
        const first = proposeAction(w, input, options());
        assertEqual(first.ok, true);
        const second = proposeAction(w, input, options());
        assertEqual(second.ok, true);
        assertEqual(second.duplicate, true);
        assertEqual(second.instance.id, first.instance.id);
        assertEqual(second.events.length, 0);
        assertEqual((w.getState().actionInstances ?? []).length, 1);
      },
    },
    {
      name: 'B9 §83.3 kontensi batch: urutan stabil & satu pemenang untuk satu resource langka',
      run() {
        assertDeepEqual(sortProposals([
          { priority: 10, requestedTick: 0, actorId: 'npc_000002', instanceId: 'i2' },
          { priority: 50, requestedTick: 5, actorId: 'npc_000002', instanceId: 'i1' },
          { priority: 50, requestedTick: 0, actorId: 'npc_000001', instanceId: 'i0' },
        ]).map(p => p.instanceId), ['i0', 'i1', 'i2']);
        const w = manager('b9-action-contention', 9095);
        const resolved = resolveProposals(w, [
          { actorId: 'npc_000002', actionId: 'eat' },
          { actorId: 'npc_000001', actionId: 'eat' },
        ], options({ availableMilli: { energy: 1500 } }));
        assertEqual(resolved.results.length, 2);
        assertEqual(resolved.results[0].actorId, 'npc_000001', 'actorId naik lebih dulu pada priority/tick sama');
        assertEqual(resolved.results[0].started.ok, true);
        assertEqual(resolved.results[1].proposed.ok, false, 'yang kalah tidak mendapat reservasi');
        assertDeepEqual(resolved.results[1].proposed.reasons, ['RESOURCE_UNAVAILABLE']);
        const running = (w.getState().actionInstances ?? []).filter(i => i.status === 'running');
        assertEqual(running.length, 1, 'tepat satu pemenang berjalan');
        assertEqual(heldMilliForResource(w.getState(), 'energy'), 1000);
      },
    },
    {
      name: 'B9 §83.2 interrupt per policy: any-boundary melepas reservasi; safe-boundary butuh boundary; never menolak',
      run() {
        const w = manager('b9-action-interrupt', 9096);
        const restDef = definitionFactory({
          actionId: 'rest', preconditionIds: [], effectIds: [],
          durationPolicy: { kind: 'fixed', ticks: 20 }, resourceCosts: [],
          interruptionPolicy: 'safe-boundary', priority: 20,
        });
        const meditateDef = definitionFactory({
          actionId: 'meditate', preconditionIds: [], effectIds: [],
          durationPolicy: { kind: 'fixed', ticks: 20 }, resourceCosts: [],
          interruptionPolicy: 'never', priority: 20,
        });
        const opts = options({ registry: [eatDef(), restDef, meditateDef] });
        const eat = proposeAction(w, { actorId: 'npc_000001', actionId: 'eat' }, opts);
        startAction(w, eat.instance.id, opts);
        const interrupted = interruptAction(w, eat.instance.id, opts);
        assertEqual(interrupted.ok, true);
        assertEqual(interrupted.instance.status, 'cancelled');
        assertEqual(interrupted.instance.failureCode, 'INTERRUPTED');
        assertEqual(heldMilliForResource(w.getState(), 'energy'), 0, 'reservasi dilepas');
        const rest = proposeAction(w, { actorId: 'npc_000002', actionId: 'rest' }, opts);
        startAction(w, rest.instance.id, opts);
        const early = interruptAction(w, rest.instance.id, opts);
        assertEqual(early.ok, false);
        assertEqual(early.reason, 'INTERRUPTION_NOT_AT_BOUNDARY');
        assertEqual(interruptAction(w, rest.instance.id, { ...opts, atBoundary: true }).ok, true);
        const meditate = proposeAction(w, { actorId: 'npc_000001', actionId: 'meditate' }, opts);
        startAction(w, meditate.instance.id, opts);
        const never = interruptAction(w, meditate.instance.id, opts);
        assertEqual(never.ok, false);
        assertEqual(never.reason, 'INTERRUPTION_NOT_ALLOWED');
        assertEqual(findActionInstance(w.getState(), meditate.instance.id).status, 'running');
      },
    },
    {
      name: 'B9 §83.2 mustHold hilang saat completion → ACTION_FAILED & reservasi released, tanpa efek',
      run() {
        const w = manager('b9-action-musthold', 9097);
        const proposed = proposeAction(w, { actorId: 'npc_000001', actionId: 'eat' }, options());
        startAction(w, proposed.instance.id, options());
        w.advanceMinutes(10);
        const completed = completeAction(w, proposed.instance.id, options({
          preconditionFacts: [],
          mustHoldPreconditions: ['has-food-access'],
        }));
        assertEqual(completed.ok, false);
        assertEqual(completed.reason, 'MUST_HOLD_UNMET');
        assertDeepEqual(completed.missingMustHold, ['has-food-access']);
        const instance = findActionInstance(w.getState(), proposed.instance.id);
        assertEqual(instance.status, 'failed');
        assertEqual(instance.failureCode, 'MUST_HOLD_UNMET');
        assertEqual(heldMilliForResource(w.getState(), 'energy'), 0);
        assertEqual((w.getState().actionTestEffects ?? []).length, 0);
      },
    },
    {
      name: 'B9 §83.2 handler efek hilang → ACTION_FAILED EFFECT_HANDLER_MISSING; condition butuh conditionMet',
      run() {
        const w = manager('b9-action-handler', 9098);
        const proposed = proposeAction(w, { actorId: 'npc_000001', actionId: 'eat' }, options());
        startAction(w, proposed.instance.id, options());
        w.advanceMinutes(10);
        const noHandler = completeAction(w, proposed.instance.id, options({ effectHandlers: {} }));
        assertEqual(noHandler.ok, false);
        assertEqual(noHandler.reason, 'EFFECT_HANDLER_MISSING');
        assertDeepEqual(noHandler.missingHandlers, ['fed']);
        assertEqual(heldMilliForResource(w.getState(), 'energy'), 0);
        const signalDef = definitionFactory({
          actionId: 'wait-signal', preconditionIds: [], effectIds: ['signaled'],
          durationPolicy: { kind: 'condition', ticks: 0 }, resourceCosts: [],
          interruptionPolicy: 'any-boundary', priority: 10,
        });
        const opts = options({
          registry: [signalDef],
          effectHandlers: { signaled: recordEffect('signaled') },
        });
        const signal = proposeAction(w, { actorId: 'npc_000002', actionId: 'wait-signal' }, opts);
        const startedSignal = startAction(w, signal.instance.id, opts);
        assertEqual(startedSignal.ok, true);
        assertEqual(startedSignal.instance.completionTick, null, 'condition belum terjadwal');
        assertEqual(completeAction(w, signal.instance.id, opts).reason, 'CONDITION_UNMET');
        const done = completeAction(w, signal.instance.id, { ...opts, conditionMet: true });
        assertEqual(done.ok, true);
        assertEqual(findActionInstance(w.getState(), signal.instance.id).status, 'completed');
      },
    },
    {
      name: 'B9 §83.2 progress monoton ACTION_PROGRESS; mundur ditolak; concurrencyGroup konflik',
      run() {
        const w = manager('b9-action-progress', 9099);
        const holdA = definitionFactory({
          actionId: 'hold-a', preconditionIds: [], effectIds: [],
          durationPolicy: { kind: 'fixed', ticks: 30 }, resourceCosts: [],
          interruptionPolicy: 'any-boundary', priority: 30, concurrencyGroup: 'hands',
        });
        const holdB = definitionFactory({
          ...holdA, actionId: 'hold-b',
        });
        const opts = options({ registry: [holdA, holdB] });
        const a = proposeAction(w, { actorId: 'npc_000001', actionId: 'hold-a' }, opts);
        startAction(w, a.instance.id, opts);
        const progress = reportActionProgress(w, a.instance.id, 50000, opts);
        assertEqual(progress.ok, true);
        assertDeepEqual(progress.events.map(e => e.type), ['ACTION_PROGRESS']);
        assertThrows(() => reportActionProgress(w, a.instance.id, 40000, opts), 'tidak boleh mundur');
        assertEqual(reportActionProgress(w, a.instance.id, 50000, opts).changed, false);
        const b = proposeAction(w, { actorId: 'npc_000001', actionId: 'hold-b' }, opts);
        assertEqual(b.ok, true, 'propose boleh, start yang konflik');
        const startedB = startAction(w, b.instance.id, opts);
        assertEqual(startedB.ok, false);
        assertEqual(startedB.reason, 'CONCURRENCY_CONFLICT');
      },
    },
    {
      name: 'B9 §83.3 kontensi spasial: satu pemenang tile eksklusif; selesai melepas reservasi tile',
      run() {
        const w = manager('b9-action-spatial', 9100);
        const created = createMap(w, {
          id: 'map-a', regionId: 'region-1', width: 2, height: 1,
          tileSizeMm: 1000, policyVersion: 'tes-v1',
        });
        assertEqual(created.ok, true);
        const useDef = definitionFactory({
          actionId: 'use-bench', preconditionIds: [], effectIds: [],
          durationPolicy: { kind: 'fixed', ticks: 5 }, resourceCosts: [],
          interruptionPolicy: 'any-boundary', priority: 40,
        });
        const opts = options({ registry: [useDef] });
        const spatial = { mapId: 'map-a', x: 1, y: 0 };
        const first = proposeAction(w, { actorId: 'npc_000001', actionId: 'use-bench' }, opts);
        const startedFirst = startAction(w, first.instance.id, { ...opts, spatial });
        assertEqual(startedFirst.ok, true, JSON.stringify(startedFirst.reason ?? ''));
        assert(startedFirst.spatialReservationId);
        const second = proposeAction(w, { actorId: 'npc_000002', actionId: 'use-bench' }, opts);
        const startedSecond = startAction(w, second.instance.id, { ...opts, spatial });
        assertEqual(startedSecond.ok, false);
        assertEqual(startedSecond.reason, 'SPATIAL_UNAVAILABLE');
        w.advanceMinutes(5);
        const completed = completeAction(w, first.instance.id, opts);
        assertEqual(completed.ok, true);
        assertEqual(findReservation(w.getState(), startedFirst.spatialReservationId).status, 'released');
      },
    },
  ];
}
