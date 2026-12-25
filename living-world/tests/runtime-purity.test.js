// Suite koreksi audit Pegi Tahap B — B3 proposal purity, atomicity, RNG:
// handler tidak menerima manager; read view beku; mutasi via closure selama
// fase proposal ditolak; segmen atomik (kegagalan satu handler membatalkan
// seluruh segmen); RNG di-checkpoint per segmen committed terakhir; konflik
// domain antar-handler menolak seluruh segmen; revision/eventSeq hanya
// maju pada segmen committed.
import { WorldManager } from '../core/world-manager.js';
import { createWorldRuntime } from '../core/world-runtime.js';
import { generatePopulation } from '../character/character-simulation.js';
import { assert, assertDeepEqual, assertEqual } from './assert.js';

function manager(seed = 4242) {
  return new WorldManager({ worldId: 'koreksi-b-village', seed });
}

export function getRuntimePurityTests() {
  return [
    {
      name: 'Koreksi B1: kontrak handler tanpa manager; readView beku — upaya mengubah view/clock view tidak mengubah state aktif',
      run() {
        const w = manager();
        const seen = {};
        const handler = {
          systemId: 'world-core',
          cadence: { periodTicks: 60 },
          executeProposal(readView, input) {
            seen.hasManager = ('manager' in input);
            seen.hasClockFacade = !!(input.clock && typeof input.clock.advance === 'function');
            seen.hasRng = !!(input.rng && typeof input.rng.nextFloat === 'function');
            try {
              const t = readView.read('world.time');
              t.currentTime.tick = 9999;
              seen.frozenWrite = 'tidak-melempar';
            } catch (err) {
              seen.frozenWrite = err.constructor.name;
            }
            try {
              readView.read = () => null;
              seen.viewFrozen = 'tidak-melempar';
            } catch (err) {
              seen.viewFrozen = err.constructor.name;
            }
            return {
              patches: [],
              events: [{ type: 'PURITY_MARKER', payload: {}, targetIds: [], effects: [{ system: 'world-core', description: 'marker' }] }],
              taskOutcomes: input.tasks.map(t => ({ taskId: t.taskId, outcome: 'completed' })),
            };
          },
        };
        const rt = createWorldRuntime({ manager: w, handlers: [handler] });
        const res = rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'koreksi-b1-adv' });
        assertEqual(res.ok, true, JSON.stringify(res.error));
        assertEqual(seen.hasManager, false, 'input handler tidak boleh memuat manager');
        assertEqual(seen.hasClockFacade, true, 'clock kalkulasi murni tersedia');
        assertEqual(seen.hasRng, true, 'RNG runtime tersedia');
        assertEqual(seen.frozenWrite, 'TypeError', 'menulis read view beku harus TypeError');
        assertEqual(seen.viewFrozen, 'TypeError', 'view beku tidak dapat ditimpa');
        assertEqual(w.getState().currentTime.tick, 60, 'state aktif hanya maju lewat commit segmen');
      },
    },
    {
      name: 'Koreksi B2: handler menangkap manager via closure lalu advanceMinutes di fase proposal → RUNTIME_PROPOSAL_PHASE, tidak ada perubahan lolos; hash == run bersih',
      run() {
        function scenario(withAttack) {
          const w = manager(777);
          generatePopulation(w, 2);
          const seen = {};
          const handler = {
            systemId: 'character-engine',
            cadence: { periodTicks: 60 },
            executeProposal(readView, input) {
              if (withAttack) {
                const attack = w.advanceMinutes(999);
                seen.attackOk = attack.ok;
                seen.attackCodes = (attack.errorDetails || []).map(d => d.code);
              }
              return {
                patches: [],
                events: [{ type: 'TIME_ADVANCED', payload: { boundaryTick: input.boundaryTick }, targetIds: [], effects: [{ system: 'character-engine', description: 'marker' }] }],
                taskOutcomes: input.tasks.map(t => ({ taskId: t.taskId, outcome: 'completed' })),
              };
            },
          };
          const rt = createWorldRuntime({ manager: w, handlers: [handler] });
          const res = rt.advanceWorld({ minutes: 120, cause: 'ADMIN_ADVANCE', idempotencyKey: 'koreksi-b2-' + (withAttack ? 'attack' : 'clean') });
          assertEqual(res.ok, true, JSON.stringify(res.error));
          return { w, seen };
        }
        const clean = scenario(false);
        const attacked = scenario(true);
        assertEqual(attacked.seen.attackOk, false, 'mutasi closure selama proposal harus ditolak');
        assert(attacked.seen.attackCodes.includes('RUNTIME_PROPOSAL_PHASE'),
          'kode RUNTIME_PROPOSAL_PHASE, dapat: ' + JSON.stringify(attacked.seen.attackCodes));
        assertEqual(attacked.w.hash(), clean.w.hash(), 'hash serangan == hash bersih (tidak ada perubahan lolos)');
        assertEqual(attacked.w.getState().currentTime.tick, 120);
      },
    },
    {
      name: 'Koreksi B3: handler A berhasil proposal, handler B gagal → tidak ada patch segmen committed (apply counter 0, revision & seq utuh)',
      run() {
        const w = manager(888);
        generatePopulation(w, 2);
        let applyCalls = 0;
        const handlerA = {
          systemId: 'character-engine',
          cadence: { periodTicks: 60 },
          executeProposal(readView, input) {
            return {
              patches: [{
                domainId: 'character.needs', writerSystemId: 'character-engine',
                apply(draft) {
                  applyCalls++;
                  draft.lifeStates = [];
                },
              }],
              events: [{ type: 'A_MARKER', payload: {}, targetIds: [], effects: [{ system: 'character-engine', description: 'a' }] }],
              taskOutcomes: input.tasks.map(t => ({ taskId: t.taskId, outcome: 'completed' })),
            };
          },
        };
        const handlerB = {
          systemId: 'world-core',
          cadence: { periodTicks: 60 },
          executeProposal() {
            const err = new Error('VALIDATION_B_GAGAL');
            err.code = 'VALIDATION_B_GAGAL';
            throw err;
          },
        };
        const rt = createWorldRuntime({ manager: w, handlers: [handlerA, handlerB] });
        const hashBefore = w.hash();
        const revBefore = w.revision;
        const seqBefore = w.getState().nextEventSeq;
        const res = rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'koreksi-b3-adv' });
        assertEqual(res.ok, false);
        assertEqual(res.error.code, 'VALIDATION_B_GAGAL');
        assertEqual(applyCalls, 0, 'patch handler A tidak boleh diterapkan');
        assertEqual(w.hash(), hashBefore, 'state segmen gagal utuh');
        assertEqual(w.revision, revBefore);
        assertEqual(w.getState().nextEventSeq, seqBefore, 'event sequence hanya bertambah pada segmen committed');
        assertEqual(res.committedThroughTick, 0);
        assertEqual(res.segmentsCommitted, 0);
      },
    },
    {
      name: 'Koreksi B4: RNG checkpoint per segmen — kegagalan segmen 2 memulihkan RNG ke akhir segmen 1 committed; retry menghasilkan hash & draw identik run bersih',
      run() {
        function scenario(failArmed) {
          const w = manager(999);
          let armed = failArmed;
          let attemptsAt120 = 0;
          const handler = {
            systemId: 'world-core',
            cadence: { periodTicks: 60 },
            executeProposal(readView, input) {
              const draw = input.rng.nextFloat();
              if (input.boundaryTick === 120) attemptsAt120++;
              if (armed && input.boundaryTick === 120 && attemptsAt120 === 1) {
                const err = new Error('VALIDATION_RNG_BOOM');
                err.code = 'VALIDATION_RNG_BOOM';
                throw err;
              }
              return {
                patches: [],
                events: [{
                  type: 'RNG_MARKER',
                  payload: { boundaryTick: input.boundaryTick, draw },
                  targetIds: [],
                  effects: [{ system: 'world-core', description: 'draw' }],
                }],
                taskOutcomes: input.tasks.map(t => ({ taskId: t.taskId, outcome: 'completed' })),
              };
            },
          };
          const rt = createWorldRuntime({ manager: w, handlers: [handler] });
          return { w, rt, disarm: () => { armed = false; } };
        }
        const clean = scenario(false);
        const cleanRes = clean.rt.advanceWorld({ minutes: 180, cause: 'ADMIN_ADVANCE', idempotencyKey: 'koreksi-b4-clean' });
        assertEqual(cleanRes.ok, true, JSON.stringify(cleanRes.error));
        const cleanDraws = clean.w.getState().eventLog.filter(e => e.type === 'RNG_MARKER').map(e => e.payload.draw);

        const after60 = scenario(false);
        assertEqual(after60.rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'koreksi-b4-60' }).ok, true);
        const rngAfter60 = after60.w.rng.getState();

        const broken = scenario(true);
        const failed = broken.rt.advanceWorld({ minutes: 180, cause: 'ADMIN_ADVANCE', idempotencyKey: 'koreksi-b4-broken' });
        assertEqual(failed.ok, false);
        assertEqual(failed.committedThroughTick, 60);
        assertEqual(failed.segmentsCommitted, 1);
        assertEqual(failed.interrupted, true);
        assertDeepEqual(broken.w.rng.getState(), rngAfter60,
          'RNG setelah kegagalan == RNG setelah segmen terakhir committed (bukan awal request)');
        broken.disarm();
        const retried = broken.rt.advanceWorld({ minutes: 120, cause: 'ADMIN_ADVANCE', idempotencyKey: 'koreksi-b4-retry' });
        assertEqual(retried.ok, true, JSON.stringify(retried.error));
        assertEqual(broken.w.hash(), clean.w.hash(), 'hash retry == run bersih');
        const retryDraws = broken.w.getState().eventLog.filter(e => e.type === 'RNG_MARKER').map(e => e.payload.draw);
        assertDeepEqual(retryDraws, cleanDraws, 'draw retry segmen gagal identik run bersih');
      },
    },
    {
      name: 'Koreksi B5: dua handler menulis domain sama → CONTRACT_PATCH_CONFLICT menolak seluruh segmen; tidak ada apply yang berjalan, revision +1 tidak terjadi',
      run() {
        const w = manager(111);
        generatePopulation(w, 2);
        let applyCalls = 0;
        function patchHandler(systemId, extra) {
          return {
            systemId,
            cadence: { periodTicks: 60 },
            executeProposal(readView, input) {
              return {
                patches: [{
                  domainId: 'character.needs', writerSystemId: 'character-engine',
                  apply() { applyCalls++; },
                }],
                events: [],
                taskOutcomes: input.tasks.map(t => ({ taskId: t.taskId, outcome: 'completed' })),
                ...extra,
              };
            },
          };
        }
        const rt = createWorldRuntime({ manager: w, handlers: [patchHandler('character-engine'), patchHandler('action-system')] });
        const revBefore = w.revision;
        const res = rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'koreksi-b5-adv' });
        assertEqual(res.ok, false);
        assertEqual(res.error.code, 'CONTRACT_PATCH_CONFLICT');
        assertEqual(applyCalls, 0);
        assertEqual(w.revision, revBefore, 'revision tidak naik pada segmen yang ditolak');
        assertEqual(w.getState().currentTime.tick, 0);
      },
    },
    {
      name: 'Koreksi B6: hasil kegagalan memuat committedThroughTick/segmentsCommitted/eventsCommitted/interrupted; retry hanya dari committedThroughTick',
      run() {
        const w = manager(222);
        let armed = true;
        const handler = {
          systemId: 'world-core',
          cadence: { periodTicks: 60 },
          executeProposal(readView, input) {
            if (armed && input.boundaryTick === 180) {
              const err = new Error('VALIDATION_TERLAMBAT');
              err.code = 'VALIDATION_TERLAMBAT';
              throw err;
            }
            return {
              patches: [],
              events: [{ type: 'STEPPING_MARKER', payload: { boundaryTick: input.boundaryTick }, targetIds: [], effects: [{ system: 'world-core', description: 'marker' }] }],
              taskOutcomes: input.tasks.map(t => ({ taskId: t.taskId, outcome: 'completed' })),
            };
          },
        };
        const rt = createWorldRuntime({ manager: w, handlers: [handler] });
        const failed = rt.advanceWorld({ minutes: 180, cause: 'ADMIN_ADVANCE', idempotencyKey: 'koreksi-b6-fail' });
        assertEqual(failed.ok, false);
        assertEqual(failed.committedThroughTick, 120);
        assertEqual(failed.segmentsCommitted, 2);
        assert(failed.eventsCommitted >= 2, 'eventsCommitted mencerminkan segmen committed, dapat: ' + failed.eventsCommitted);
        assertEqual(failed.interrupted, true);
        assertEqual(failed.requestedFromTick, 0);
        armed = false;
        const revBefore = w.revision;
        const retried = rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'koreksi-b6-retry' });
        assertEqual(retried.ok, true, JSON.stringify(retried.error));
        assertEqual(w.getState().currentTime.tick, 180, 'retry dari sisa 120→180, bukan ulang dari 0');
        assertEqual(w.revision, revBefore + 1, 'hanya satu segmen retry yang commit');
        assertDeepEqual(
          w.getState().eventLog.filter(e => e.type === 'STEPPING_MARKER').map(e => e.payload.boundaryTick),
          [60, 120, 180],
          'segmen committed tidak pernah dieksekusi ulang',
        );
      },
    },
  ];
}
