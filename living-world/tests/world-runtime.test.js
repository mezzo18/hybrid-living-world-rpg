// Suite B3 WorldRuntime — segment vectors §75.6: boundaries [0,60,120,180]
// dengan task+cadence, recovery task due di tick 0, urutan task satu tick,
// kegagalan segmen mempertahankan segmen sebelumnya (OD-01), chunk
// invariance runtime, resource contention deterministik, pause/admin,
// idempotency advance, adapter legacy life-sim, dan replay segmen.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents, replaySegments } from '../core/event-replay.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { generatePopulation } from '../character/character-simulation.js';
import { advanceLifeSimulation } from '../character/character-simulation.js';
import { scheduleTask, getScheduledTasks } from '../core/global-scheduler.js';
import { createWorldRuntime, createLegacyLifeSimulationHandler } from '../core/world-runtime.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function manager(seed = 12345) {
  return new WorldManager({ worldId: 'b3rt-village', seed });
}

function recordingHandler(systemId, log, over = {}) {
  return {
    systemId,
    cadence: { periodTicks: 60 },
    executeProposal(readView, input) {
      log.push({
        systemId,
        boundaryTick: input.boundaryTick,
        fromTick: input.fromTick,
        readTick: readView.read('world.time').currentTime.tick,
        taskKeys: input.tasks.map(t => t.taskKey),
        isRecovery: input.isRecovery,
      });
      return {
        patches: [],
        events: [{
          type: over.eventType || 'RUNTIME_MARKER',
          payload: { boundaryTick: input.boundaryTick },
          targetIds: [],
          effects: [{ system: systemId, description: 'marker ' + input.boundaryTick }],
        }],
        taskOutcomes: input.tasks.map(t => ({ taskId: t.taskId, outcome: 'completed' })),
      };
    },
    ...over.extra,
  };
}

export function getWorldRuntimeTests() {
  return [
    {
      name: 'B3 §75.6 segmen [0,60][60,120][120,180]: task sebelum commit segmennya, timestamp tepat',
      run() {
        const w = manager();
        const log = [];
        const rt = createWorldRuntime({ manager: w, handlers: [recordingHandler('world-core', log)] });
        // world-core handler needs taskTypes match by ownerSystemId (no taskTypes → owner match)
        scheduleTask(w, { taskKey: 'at-60', taskType: 'PING', ownerSystemId: 'world-core', dueTick: 60 });
        scheduleTask(w, { taskKey: 'at-120', taskType: 'PING', ownerSystemId: 'world-core', dueTick: 120 });
        const revBefore = w.revision;
        const res = rt.advanceWorld({ minutes: 180, cause: 'ADMIN_ADVANCE', idempotencyKey: 'adv-180' });
        assertEqual(res.ok, true, JSON.stringify(res.error));
        assertDeepEqual(res.segmentCommits.map(s => [s.fromTick, s.toTick]), [[0, 60], [60, 120], [120, 180]]);
        assertEqual(res.committedThroughTick, 180);
        assertEqual(w.getState().currentTime.tick, 180);
        const markerTicks = w.getState().eventLog.filter(e => e.type === 'RUNTIME_MARKER').map(e => e.timestamp.tick);
        assertDeepEqual(markerTicks, [60, 120, 180], 'event timestamp = boundary segmennya');
        const taskCalls = log.filter(l => l.taskKeys.length > 0);
        assertDeepEqual(taskCalls.map(l => l.taskKeys[0]), ['at-60', 'at-120']);
        assertDeepEqual(taskCalls.map(l => l.readTick), [0, 60], 'proposal task dari read view pre-boundary');
        assertEqual(w.revision, revBefore + 3, 'revision +1 per segmen ter-commit');
        assertEqual(getScheduledTasks(w, { status: 'pending' }).length, 0, 'task selesai dieksekusi');
      },
    },
    {
      name: 'B3 §75.6 task due di tick 0 dieksekusi recovery pass; tanpa segmen nol',
      run() {
        const w = manager();
        const log = [];
        const rt = createWorldRuntime({ manager: w, handlers: [recordingHandler('world-core', log)] });
        scheduleTask(w, { taskKey: 'due-now', taskType: 'PING', ownerSystemId: 'world-core', dueTick: 0 });
        const res = rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'adv-rec' });
        assertEqual(res.ok, true, JSON.stringify(res.error));
        assertEqual(res.recovery.executed, 1);
        assertDeepEqual(res.segmentCommits.map(s => [s.fromTick, s.toTick]), [[0, 60]], 'hanya segmen nyata');
        const rec = log.find(l => l.isRecovery);
        assert(rec && rec.boundaryTick === 0 && rec.readTick === 0, 'recovery di tick 0 timestamp event 0');
        const marker = w.getState().eventLog.find(e => e.type === 'RUNTIME_MARKER');
        assertEqual(marker.timestamp.tick, 0);
      },
    },
    {
      name: 'B3 §75.6 urutan task satu tick persis comparator, independen urutan sisip',
      run() {
        const w = manager();
        const order = [];
        const handler = {
          systemId: 'world-core',
          taskTypes: ['PING'],
          executeProposal(readView, input) {
            order.push(...input.tasks.map(t => t.taskKey));
            return { patches: [], events: [], taskOutcomes: input.tasks.map(t => ({ taskId: t.taskId, outcome: 'completed' })) };
          },
        };
        const rt = createWorldRuntime({ manager: w, handlers: [handler] });
        // Sisipkan dalam urutan terbalik dari urutan comparator yang diharapkan.
        scheduleTask(w, { taskKey: 'k-low', taskType: 'PING', ownerSystemId: 'world-core', dueTick: 60, priority: 1 });
        scheduleTask(w, { taskKey: 'k-high', taskType: 'PING', ownerSystemId: 'world-core', dueTick: 60, priority: 9 });
        scheduleTask(w, { taskKey: 'k-mid', taskType: 'PING', ownerSystemId: 'world-core', dueTick: 60, priority: 5 });
        const res = rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'adv-order' });
        assertEqual(res.ok, true, JSON.stringify(res.error));
        assertDeepEqual(order, ['k-high', 'k-mid', 'k-low'], 'priority desc menentukan urutan eksekusi');
      },
    },
    {
      name: 'B3 §75.6 kegagalan segmen 2 mempertahankan segmen 1 (OD-01); retry mencapai hash run bersih',
      run() {
        function scenario(failAt120) {
          const w = manager(777);
          let armed = failAt120;
          const handler = {
            systemId: 'world-core',
            cadence: { periodTicks: 60 },
            executeProposal(readView, input) {
              if (armed && input.boundaryTick === 120) {
                const err = new Error('VALIDATION_BOOM: boundary 120 rusak');
                err.code = 'VALIDATION_BOOM';
                throw err;
              }
              return {
                patches: [],
                events: [{
                  type: 'RUNTIME_MARKER',
                  payload: { boundaryTick: input.boundaryTick },
                  targetIds: [],
                  effects: [{ system: 'world-core', description: 'marker' }],
                }],
              };
            },
          };
          const rt = createWorldRuntime({ manager: w, handlers: [handler] });
          return { w, rt, disarm: () => { armed = false; } };
        }
        const clean = scenario(false);
        const cleanRes = clean.rt.advanceWorld({ minutes: 180, cause: 'ADMIN_ADVANCE', idempotencyKey: 'clean-180' });
        assertEqual(cleanRes.ok, true);
        const broken = scenario(true);
        const revBefore = broken.w.revision;
        const failed = broken.rt.advanceWorld({ minutes: 180, cause: 'ADMIN_ADVANCE', idempotencyKey: 'broken-180' });
        assertEqual(failed.ok, false);
        assertEqual(failed.error.code, 'VALIDATION_BOOM');
        assertEqual(failed.committedThroughTick, 60, 'dunia berhenti di boundary segmen 1');
        assertEqual(failed.segmentsCommitted, 1);
        assertEqual(broken.w.revision, revBefore + 1, 'revision hanya +1 (segmen gagal tidak ter-commit)');
        assertEqual(broken.w.getState().currentTime.tick, 60);
        assertDeepEqual(broken.w.getState().eventLog.map(e => e.type), ['RUNTIME_MARKER'], 'event segmen 2 absen');
        broken.disarm();
        const retried = broken.rt.advanceWorld({ minutes: 120, cause: 'ADMIN_ADVANCE', idempotencyKey: 'retry-120' });
        assertEqual(retried.ok, true, JSON.stringify(retried.error));
        assertEqual(broken.w.hash(), clean.w.hash(), 'hash akhir retry == run bersih');
      },
    },
    {
      name: 'B3 §75.6 chunk invariance runtime: 1×120 == 2×60 (hash & event identik)',
      run() {
        function runChunked(chunks) {
          const w = manager(31415);
          generatePopulation(w, 3);
          const rt = createWorldRuntime({ manager: w, handlers: [createLegacyLifeSimulationHandler()] });
          chunks.forEach((m, i) => {
            const r = rt.advanceWorld({ minutes: m, cause: 'ADMIN_ADVANCE', idempotencyKey: 'chunk-' + i + '-' + m });
            assertEqual(r.ok, true, JSON.stringify(r.error));
          });
          return w;
        }
        const once = runChunked([120]);
        const twice = runChunked([60, 60]);
        assertEqual(once.hash(), twice.hash(), 'hash akhir identik untuk chunking berbeda');
        assertDeepEqual(once.getState().eventLog.map(e => e.id), twice.getState().eventLog.map(e => e.id));
      },
    },
    {
      name: 'B3 §95 adapter legacy: runtime 3 jam == advanceLifeSimulation(3) pada lifeStates & karakter',
      run() {
        const wLegacy = manager(2024);
        generatePopulation(wLegacy, 3);
        advanceLifeSimulation(wLegacy, 3);
        const wRuntime = manager(2024);
        generatePopulation(wRuntime, 3);
        const rt = createWorldRuntime({ manager: wRuntime, handlers: [createLegacyLifeSimulationHandler()] });
        const res = rt.advanceWorld({ minutes: 180, cause: 'ADMIN_ADVANCE', idempotencyKey: 'legacy-180' });
        assertEqual(res.ok, true, JSON.stringify(res.error));
        assertDeepEqual(wRuntime.getState().lifeStates, wLegacy.getState().lifeStates,
          'lifeStates hasil adapter == jalur legacy persis');
        assertDeepEqual(wRuntime.getState().characters, wLegacy.getState().characters);
        assertEqual(wRuntime.getState().currentTime.tick, 180);
        const actions = wRuntime.getState().eventLog
          .filter(e => e.type === 'TIME_ADVANCED')
          .reduce((a, e) => a + (e.payload.npcOutcomes || []).length, 0);
        assertEqual(actions, 9, '3 NPC × 3 jam outcome melalui segmen runtime');
      },
    },
    {
      name: 'B3 §75.6 contention: dua NPC satu unit — satu pemenang deterministik, pecundang hanya outcome',
      run() {
        const w = manager(555);
        generatePopulation(w, 2);
        const handler = {
          // Koreksi Tahap B: handler aksi adalah action-system; patch needs
          // ditulis writer pemilik domainnya (character-engine) — runtime
          // memvalidasi writer == pemilik domain terdaftar.
          systemId: 'action-system',
          taskTypes: ['GRAB_FOOD'],
          executeProposal(readView, input) {
            // Handler menyelesaikan contention dari SATU read view yang sama:
            // urutan task sudah comparator (priority desc) — yang pertama menang.
            const [winner, loser] = input.tasks;
            return {
              patches: [{
                domainId: 'character.needs', writerSystemId: 'character-engine',
                apply(draft) {
                  const life = draft.lifeStates.find(l => l.characterId === winner.ownerEntityId);
                  life.inventory.foodUnits += 1;
                },
              }],
              events: [
                { type: 'RESOURCE_GRANTED', payload: { taskId: winner.taskId, actorId: winner.ownerEntityId, amount: 1 }, targetIds: [winner.ownerEntityId], effects: [{ system: 'action-system', description: 'diberikan' }] },
                { type: 'RESOURCE_UNAVAILABLE', payload: { taskId: loser.taskId, actorId: loser.ownerEntityId }, targetIds: [loser.ownerEntityId], effects: [{ system: 'action-system', description: 'habis' }] },
              ],
              taskOutcomes: [
                { taskId: winner.taskId, outcome: 'completed' },
                { taskId: loser.taskId, outcome: 'rejected' },
              ],
            };
          },
        };
        const rt = createWorldRuntime({ manager: w, handlers: [handler] });
        const before = canonicalClone(w.getState().lifeStates);
        scheduleTask(w, { taskKey: 'grab-npc2', taskType: 'GRAB_FOOD', ownerSystemId: 'action-system', ownerEntityId: 'npc_000002', dueTick: 60, priority: 1 });
        scheduleTask(w, { taskKey: 'grab-npc1', taskType: 'GRAB_FOOD', ownerSystemId: 'action-system', ownerEntityId: 'npc_000001', dueTick: 60, priority: 9 });
        const res = rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'grab-60' });
        assertEqual(res.ok, true, JSON.stringify(res.error));
        const after = w.getState().lifeStates;
        assertEqual(after.find(l => l.characterId === 'npc_000001').inventory.foodUnits,
          before.find(l => l.characterId === 'npc_000001').inventory.foodUnits + 1, 'prioritas tertinggi menang');
        assertDeepEqual(after.find(l => l.characterId === 'npc_000002'), before.find(l => l.characterId === 'npc_000002'),
          'pecundang tidak berubah sama sekali');
      },
    },
    {
      name: 'B3 §75.6 pause: HOST/PLAYER_ACTIVITY ditolak RUNTIME_PAUSED, ADMIN_ADVANCE tetap jalan',
      run() {
        const w = manager();
        const rt = createWorldRuntime({ manager: w, handlers: [recordingHandler('world-core', [])] });
        assertEqual(rt.pause().ok, true);
        let res = rt.advanceWorld({ minutes: 60, cause: 'HOST_ELAPSED', idempotencyKey: 'paused-host' });
        assertEqual(res.ok, false);
        assertEqual(res.error.code, 'RUNTIME_PAUSED');
        assertEqual(w.getState().currentTime.tick, 0);
        res = rt.advanceWorld({ minutes: 60, cause: 'PLAYER_ACTIVITY', activityId: 'sleep', idempotencyKey: 'paused-player' });
        assertEqual(res.error.code, 'RUNTIME_PAUSED');
        res = rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'paused-admin' });
        assertEqual(res.ok, true, 'ADMIN_ADVANCE terotorisasi saat paused');
        assertEqual(w.getState().currentTime.tick, 60);
        assertEqual(rt.resume().ok, true);
        res = rt.advanceWorld({ minutes: 60, cause: 'HOST_ELAPSED', idempotencyKey: 'resumed-host' });
        assertEqual(res.ok, true);
      },
    },
    {
      name: 'B3 §75.2 advanceWorld idempotency: key sama+request sama → hasil lama; beda request → konflik',
      run() {
        const w = manager();
        const rt = createWorldRuntime({ manager: w, handlers: [recordingHandler('world-core', [])] });
        const first = rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'idem-adv' });
        assertEqual(first.ok, true);
        const tickAfter = w.getState().currentTime.tick;
        const again = rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'idem-adv' });
        assertEqual(again.ok, true);
        assertEqual(w.getState().currentTime.tick, tickAfter, 'tidak ada advance kedua');
        const conflict = rt.advanceWorld({ minutes: 30, cause: 'ADMIN_ADVANCE', idempotencyKey: 'idem-adv' });
        assertEqual(conflict.ok, false);
        assertEqual(conflict.error.code, 'IDEMPOTENCY_KEY_CONFLICT');
      },
    },
    {
      name: 'B3 §75.2 submitCommand lewat runtime (FIFO tunggal) dan penolakan saat pause/stop',
      run() {
        const w = manager();
        const rt = createWorldRuntime({ manager: w });
        assertThrows(() => rt.submitCommand({ type: 'X' }, {
          transactionId: 't', actorSystemId: 'world-core', commandId: 'c', correlationId: 'k',
          idempotencyKey: 'sc-0', declaredWriteSet: [], expectedRevision: 0, rulesetHash: 'r1',
          policyVersions: {}, causeEventIds: [],
        }), 'handler wajib');
        rt.pause();
        const blocked = rt.submitCommand({ advance: 60 }, {
          transactionId: 't', actorSystemId: 'world-core', commandId: 'c', correlationId: 'k',
          idempotencyKey: 'sc-paused', declaredWriteSet: [], expectedRevision: w.revision, rulesetHash: 'r1',
          policyVersions: {}, causeEventIds: [],
        }, () => ({ eventDrafts: [] }));
        assertEqual(blocked.ok, false);
        assertEqual(blocked.error.code, 'RUNTIME_PAUSED');
        rt.stop();
        const stopped = rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'stopped-adv' });
        assertEqual(stopped.error.code, 'RUNTIME_STOPPED');
      },
    },
    {
      name: 'B3 §75.6 replay: replaySegments mereproduksi hash tiap segmen runtime persis',
      run() {
        const w = manager(8080);
        generatePopulation(w, 3);
        const rt = createWorldRuntime({ manager: w, handlers: [createLegacyLifeSimulationHandler()] });
        // Owner quest-engine: tidak ada handler terdaftar untuknya, sehingga
        // boundary 120 sungguh gagal CONTRACT_NO_HANDLER (handler legacy
        // hanya mengklaim task ber-owner character-engine).
        scheduleTask(w, { taskKey: 'replay-task', taskType: 'PING', ownerSystemId: 'quest-engine', dueTick: 120 });
        const res = rt.advanceWorld({ minutes: 180, cause: 'ADMIN_ADVANCE', idempotencyKey: 'replay-180' });
        assertEqual(res.ok, false);
        assertEqual(res.error.code, 'CONTRACT_NO_HANDLER');
        assertEqual(w.getState().currentTime.tick, 60, 'segmen 60 ter-commit sebelum boundary task gagal');
        // Skenario bersih: handler quest-engine menyelesaikan PING tanpa
        // event domain; outcome & waktu dicatat event kanonik runtime.
        const w2 = manager(8080);
        generatePopulation(w2, 3);
        const questPing = {
          systemId: 'quest-engine',
          taskTypes: ['PING'],
          executeProposal() { return { patches: [], events: [] }; },
        };
        const rt2 = createWorldRuntime({
          manager: w2,
          handlers: [createLegacyLifeSimulationHandler(), questPing],
        });
        scheduleTask(w2, { taskKey: 'replay-task', taskType: 'PING', ownerSystemId: 'quest-engine', dueTick: 120 });
        const snap3 = w2.snapshot();
        const mark3 = snap3.state.eventLog.length;
        const res2 = rt2.advanceWorld({ minutes: 180, cause: 'ADMIN_ADVANCE', idempotencyKey: 'replay-180-b' });
        assertEqual(res2.ok, true, JSON.stringify(res2.error));
        const tail = canonicalClone(w2.getState().eventLog.slice(mark3));
        const byId = new Map(tail.map(e => [e.id, e]));
        const segments = res2.segmentCommits.map(c => ({
          boundaryTick: c.toTick,
          events: c.eventIds.map(id => canonicalClone(byId.get(id))),
        }));
        assert(segments.every(s => s.events.every(Boolean)), 'seluruh event segmen tercatat di AdvanceResult');
        const segReplay = replaySegments(snap3, segments, { expectedState: w2.getState() });
        assert(segReplay.ok, JSON.stringify(segReplay.firstFailure ?? segReplay.firstDifference));
        assertEqual(segReplay.finalHash, w2.hash(), 'replay segmen runtime == hash live');
        assertEqual(segReplay.segmentsApplied, 3, 'tiga segmen [0,60,120,180]');
        // Replay mentah per-event SENGAJA tidak mereproduksi segmen
        // multi-event (revision +1 per segmen, bukan per event) — dibuktikan
        // jujur di sini, bukan disembunyikan.
        const rawReplay = replayEvents(snap3, tail, { expectedState: w2.getState() });
        assertEqual(rawReplay.ok, false, 'replayEvents mentah tidak cocok untuk segmen multi-event (diharapkan)');
      },
    },
    {
      name: 'B3 §75.5 recovery gagal bersifat atomik: tidak ada commit, task tetap pending',
      run() {
        const w = manager();
        const handler = {
          systemId: 'world-core',
          taskTypes: ['BOOM'],
          executeProposal() {
            const err = new Error('VALIDATION_RECOVERY_BOOM');
            err.code = 'VALIDATION_RECOVERY_BOOM';
            throw err;
          },
        };
        const rt = createWorldRuntime({ manager: w, handlers: [handler] });
        scheduleTask(w, { taskKey: 'boom', taskType: 'BOOM', ownerSystemId: 'world-core', dueTick: 0 });
        const hashBefore = w.hash();
        const res = rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'rec-fail' });
        assertEqual(res.ok, false);
        assertEqual(res.error.code, 'VALIDATION_RECOVERY_BOOM');
        assertEqual(w.hash(), hashBefore, 'state identik — recovery gagal tidak mengubah apa pun');
        assertEqual(getScheduledTasks(w, { status: 'pending' }).length, 1, 'task tetap pending untuk retry eksplisit');
      },
    },
    {
      name: 'B3 §75.5 RESOURCE_UNAVAILABLE dari handler → outcome rejected ter-commit, segmen lanjut',
      run() {
        const w = manager();
        const handler = {
          systemId: 'world-core',
          taskTypes: ['WANT'],
          executeProposal() {
            const err = new Error('RESOURCE_UNAVAILABLE: stok habis');
            err.code = 'RESOURCE_UNAVAILABLE';
            throw err;
          },
        };
        const rt = createWorldRuntime({ manager: w, handlers: [handler] });
        scheduleTask(w, { taskKey: 'want-1', taskType: 'WANT', ownerSystemId: 'world-core', dueTick: 60 });
        const res = rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'res-rej' });
        assertEqual(res.ok, true, JSON.stringify(res.error));
        assertEqual(w.getState().currentTime.tick, 60, 'segmen tetap commit sampai target');
        assert(res.diagnostics.some(d => d.code === 'RESOURCE_UNAVAILABLE'), 'diagnostik outcome terekam');
        assertEqual(getScheduledTasks(w, { status: 'pending' }).length, 0, 'task rejected terminal (keluar dari aktif)');
      },
    },
    {
      name: 'B3 §75.5 TRANSIENT_PROVIDER_* → retry terjadwal backoff deterministik, bukan gagal segmen',
      run() {
        const w = manager();
        let attempts = 0;
        const handler = {
          systemId: 'world-core',
          taskTypes: ['FLAKY'],
          executeProposal(readView, input) {
            attempts++;
            if (input.boundaryTick === 60) {
              const err = new Error('TRANSIENT_PROVIDER_TIMEOUT');
              err.code = 'TRANSIENT_PROVIDER_TIMEOUT';
              throw err;
            }
            return {
              patches: [],
              events: [{ type: 'FLAKY_DONE', payload: {}, targetIds: [], effects: [{ system: 'world-core', description: 'selesai' }] }],
              taskOutcomes: input.tasks.map(t => ({ taskId: t.taskId, outcome: 'completed' })),
            };
          },
        };
        const rt = createWorldRuntime({ manager: w, handlers: [handler], retryBackoffTicks: 30 });
        scheduleTask(w, { taskKey: 'flaky', taskType: 'FLAKY', ownerSystemId: 'world-core', dueTick: 60, maxRetries: 2 });
        const res = rt.advanceWorld({ minutes: 120, cause: 'ADMIN_ADVANCE', idempotencyKey: 'flaky-120' });
        assertEqual(res.ok, true, JSON.stringify(res.error));
        assertEqual(attempts, 2, 'gagal transient di 60, berhasil pada retry 90');
        assert(w.getState().eventLog.some(e => e.type === 'FLAKY_DONE' && e.timestamp.tick === 90),
          'retry jatuh tepat di dueTick+backoff (90)');
        assertEqual(getScheduledTasks(w, { status: 'pending' }).length, 0);
      },
    },
    {
      name: 'B3 §75.2 validasi advanceWorld: minutes/cause/idempotencyKey buruk throw; getNextDueTick & diagnostics',
      run() {
        const w = manager();
        const rt = createWorldRuntime({ manager: w, handlers: [recordingHandler('world-core', [])] });
        assertThrows(() => rt.advanceWorld({ minutes: 0, cause: 'ADMIN_ADVANCE', idempotencyKey: 'v1' }), 'minutes wajib');
        assertThrows(() => rt.advanceWorld({ minutes: 1.5, cause: 'ADMIN_ADVANCE', idempotencyKey: 'v1' }), 'minutes wajib');
        assertThrows(() => rt.advanceWorld({ minutes: 60, cause: 'SEENAKNYA', idempotencyKey: 'v1' }), 'cause harus salah satu');
        assertThrows(() => rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE' }), 'idempotencyKey wajib');
        assertThrows(() => rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'v1', liar: 1 }), 'field tidak dikenal');
        scheduleTask(w, { taskKey: 'future', taskType: 'PING', ownerSystemId: 'world-core', dueTick: 600 });
        assertEqual(rt.getNextDueTick(), 600);
        const diag = rt.getDiagnostics();
        assertEqual(diag.status, 'RUNNING');
        assertDeepEqual(diag.handlers.map(h => h.systemId), ['world-core']);
      },
    },
  ];
}
