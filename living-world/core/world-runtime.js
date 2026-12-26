// WorldRuntime (Blueprint v1.4 §75.2–75.6, batch B3): satu jalur FIFO
// untuk advanceWorld/submitCommand, segment commit per due-boundary
// (OD-01: commit atomik per segmen, kegagalan segmen mempertahankan
// segmen sebelumnya), recovery pass untuk task overdue, klasifikasi
// kegagalan handler, dan idempotency per world.
//
// Handler adalah fungsi PROPOSAL murni terhadap read view ter-freeze di
// awal boundary: semua proposal digenerate dari view yang sama, patch
// digabung hanya bila domain-nya disjoint antar-handler, lalu satu
// TransactionManager.executePlan meng-commit seluruh segmen (revision
// naik tepat satu). Proposal tidak pernah melihat draft handler lain.
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { createGlobalScheduler, applyTaskOutcomesToDraft, applyScheduledToDraft } from './global-scheduler.js';
import {
  computeNextBoundary,
  compareScheduledTasks,
  createScheduledTaskId,
  SCHEDULER_DEFAULT_RETRY_BACKOFF_TICKS,
} from './scheduled-task.js';
import {
  applySchedulerState,
  createDefaultActionRegistry,
} from '../character/character-simulation.js';
import { createSystemRegistry } from './system-registry.js';
import { createSystemReadView, freezeDeep } from './system-read-view.js';

export const ADVANCE_CAUSES = Object.freeze(['HOST_ELAPSED', 'PLAYER_ACTIVITY', 'ADMIN_ADVANCE']);
export const RUNTIME_MAX_IDEMPOTENCY_KEYS = 10000;
export const RUNTIME_MAX_SEGMENTS_PER_ADVANCE = 1000000;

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

function classifyHandlerError(err) {
  const code = (err && err.code) || '';
  const message = String((err && err.message) ?? err);
  if (code.startsWith('VALIDATION_') || code.startsWith('OWNERSHIP_')
    || code.startsWith('CONTRACT_') || code.startsWith('SCHEDULED_')
    // Koreksi Tahap A/B: pelanggaran read/write barrier & registry adalah
    // kegagalan permanen deterministik dengan kode aslinya dipertahankan.
    || code.startsWith('SYSTEM_') || code.startsWith('WRITE_') || code.startsWith('DOMAIN_')
    || code === 'EXPECTED_REVISION_MISMATCH') {
    return { kind: 'permanent', code, message };
  }
  if (code.startsWith('RESOURCE_') || code.startsWith('PRECONDITION_')) {
    return { kind: 'rejected', code, message };
  }
  if (code.startsWith('TRANSIENT_PROVIDER_')) {
    return { kind: 'transient', code, message };
  }
  return { kind: 'internal', code: code.startsWith('INTERNAL_') ? code : 'INTERNAL_HANDLER_ERROR', message };
}

function isCadenceBoundary(tick, fromTick, cadence) {
  const phase = cadence.phaseTick ?? 0;
  return tick > fromTick && tick >= phase && (tick - phase) % cadence.periodTicks === 0;
}

function assertManager(manager, fnName) {
  if (!manager || typeof manager.getState !== 'function'
    || typeof manager.dispatchPlan !== 'function' || typeof manager.dispatchCommand !== 'function'
    || !manager.clock || !manager.currentTime || !manager.rng) {
    throw new TypeError(fnName + ': manager wajib WorldManager (dengan getState/dispatchPlan/dispatchCommand/clock/rng)');
  }
}

/**
 * Adapter domain pertama B3 (§95): legacy Life Simulation M1.1 sebagai
 * cadence handler 60-tick. Proposal memakai applySchedulerState yang sama
 * persis dengan jalur legacy (advanceLifeSimulation tidak berubah) dan
 * menerbitkan satu event TIME_ADVANCED per segmen dengan payload yang
 * dapat direplay reducer bawaan. Kebutuhan hanya paritas penuh untuk
 * langkah tepat 60 menit (semantik legacy per jam).
 */
export function createLegacyLifeSimulationHandler({ actionRegistry = null } = {}) {
  const registry = actionRegistry || createDefaultActionRegistry();
  return {
    systemId: 'character-engine',
    cadence: { periodTicks: 60, phaseTick: 0 },
    executeProposal(readView, { boundaryTick, fromTick, clock, tasks }) {
      const claimed = Array.isArray(tasks) ? tasks : [];
      const elapsed = boundaryTick - fromTick;
      if (elapsed <= 0) {
        return {
          patches: [], events: [],
          taskOutcomes: claimed.map(t => ({ taskId: t.taskId, outcome: 'completed' })),
        };
      }
      // Koreksi Tahap B (§4.2): proposal murni dari SystemReadView terdeklarasi
      // — tidak ada manager, tidak ada referensi state aktif. Adapter bekerja
      // pada salinan sendiri yang dibangun dari irisan domain yang dibaca.
      const timeSlice = readView.read('world.time');
      const needsSlice = readView.read('character.needs');
      const hasLife = !!(needsSlice && Array.isArray(needsSlice.lifeStates));
      const prepared = {
        characters: canonicalClone(readView.read('character.identity') || []),
        locations: canonicalClone(readView.read('world.locations') || []),
        resources: canonicalClone(readView.read('ecology.resources') || []),
      };
      if (hasLife) prepared.lifeStates = canonicalClone(needsSlice.lifeStates);
      const hourTime = clock.advance(timeSlice.currentTime, elapsed);
      const outcomes = applySchedulerState(prepared, hourTime, registry, elapsed);
      return {
        patches: [
          {
            domainId: 'character.identity', writerSystemId: 'character-engine',
            apply(draft) {
              const byId = new Map(prepared.characters.map(c => [c.identity.id, c]));
              draft.characters = (draft.characters || []).map(c => ({ ...c, identity: canonicalClone(byId.get(c.identity.id)?.identity ?? c.identity) }));
            },
          },
          {
            domainId: 'character.biology', writerSystemId: 'character-engine',
            apply(draft) {
              const byId = new Map(prepared.characters.map(c => [c.identity.id, c]));
              draft.characters = (draft.characters || []).map(c => ({ ...c, biological: canonicalClone(byId.get(c.identity.id)?.biological ?? c.biological) }));
            },
          },
          {
            domainId: 'character.lifecycle', writerSystemId: 'character-engine',
            apply(draft) {
              const byId = new Map(prepared.characters.map(c => [c.identity.id, c]));
              draft.characters = (draft.characters || []).map(c => ({ ...c, lifecycle: canonicalClone(byId.get(c.identity.id)?.lifecycle ?? c.lifecycle) }));
            },
          },
          {
            domainId: 'character.needs', writerSystemId: 'character-engine',
            apply(draft) {
              if (hasLife) draft.lifeStates = canonicalClone(prepared.lifeStates).map((life, i) => ({ ...life, activity: draft.lifeStates?.[i]?.activity ?? life.activity }));
            },
          },
          {
            domainId: 'character.activity', writerSystemId: 'character-engine',
            apply(draft) {
              if (hasLife) {
                const preparedById = new Map(prepared.lifeStates.map(life => [life.characterId, life]));
                draft.lifeStates = (draft.lifeStates || []).map(life => ({ ...life, activity: canonicalClone(preparedById.get(life.characterId)?.activity ?? life.activity) }));
              }
            },
          },
        ],
        events: [{
          type: 'TIME_ADVANCED',
          cause: { type: 'SIMULATION', eventIds: [] },
          targetIds: [],
          payload: {
            minutes: elapsed,
            fromTime: canonicalClone(timeSlice.currentTime),
            toTime: canonicalClone(hourTime),
            simulatedHours: elapsed / 60,
            npcOutcomes: outcomes,
            ...(hasLife ? { lifeStatesAfter: canonicalClone(prepared.lifeStates) } : {}),
            characterAgeUpdates: prepared.characters.map(x => ({
              characterId: x.identity.id,
              ageTicks: x.biological.ageTicks,
              lastUpdatedTick: x.lifecycle.lastUpdatedTick,
            })),
          },
          effects: [
            { system: 'world-core', description: 'Waktu dunia maju ' + elapsed + ' menit' },
            { system: 'character-engine', description: 'Scheduler runtime memproses satu segmen legacy' },
          ],
        }],
        taskOutcomes: claimed.map(t => ({ taskId: t.taskId, outcome: 'completed' })),
      };
    },
  };
}

/**
 * Buat WorldRuntime. Opsi:
 * {manager (wajib), registry? (SystemRegistry B1), scheduler? (dari
 *  createGlobalScheduler), handlers?[], persistence? {saveSegment},
 *  retryBackoffTicks=60, thresholdBoundaries?(state,from,target)=>tick[],
 *  maxSegmentsPerAdvance}
 */
export function createWorldRuntime(options = {}) {
  const fn = 'createWorldRuntime';
  if (!isPlainObject(options)) throw new TypeError(fn + ': options wajib berupa objek');
  const {
    manager,
    scheduler = null,
    handlers = [],
    persistence = null,
    retryBackoffTicks = SCHEDULER_DEFAULT_RETRY_BACKOFF_TICKS,
    thresholdBoundaries = null,
    maxSegmentsPerAdvance = RUNTIME_MAX_SEGMENTS_PER_ADVANCE,
  } = options;
  assertManager(manager, fn);
  // Koreksi audit Pegi Tahap A §3.2C: registry WAJIB pada runtime produksi.
  // Bila opsi registry tidak diberikan, runtime memakai registry terikat
  // manager (manager.registry, default bootstrap penuh) — bukan mode tanpa
  // registry. registry:null eksplisit atau bentuk tidak valid → konstruktor
  // gagal jelas. Mode tanpa registry hanya untuk fixture komponen terisolasi
  // di luar bootstrap runtime ini.
  const registry = Object.prototype.hasOwnProperty.call(options, 'registry')
    ? options.registry
    : (manager.registry ?? createSystemRegistry());
  if (!registry || typeof registry.getManifest !== 'function'
    || typeof registry.assertCanWrite !== 'function' || typeof registry.hasSystem !== 'function'
    || typeof registry.getDomainOwner !== 'function') {
    throw new TypeError(fn + ': registry wajib SystemRegistry yang valid — runtime produksi tidak boleh berjalan tanpa registry');
  }
  if (!registry.hasSystem('world-orchestrator')) {
    throw new TypeError(fn + ': registry wajib memuat koordinator world-orchestrator (registry kosong bukan registry runtime produksi)');
  }
  if (!Number.isSafeInteger(retryBackoffTicks) || retryBackoffTicks < 1) {
    throw new TypeError(fn + ': retryBackoffTicks wajib integer >= 1');
  }
  if (!Number.isSafeInteger(maxSegmentsPerAdvance) || maxSegmentsPerAdvance < 1) {
    throw new TypeError(fn + ': maxSegmentsPerAdvance wajib integer >= 1');
  }
  if (thresholdBoundaries !== null && typeof thresholdBoundaries !== 'function') {
    throw new TypeError(fn + ': thresholdBoundaries bila tersedia wajib berupa fungsi');
  }
  const schedulerInstance = scheduler || createGlobalScheduler();
  for (const h of handlers) schedulerInstance.registerHandler(h);

  let status = 'RUNNING';
  let busy = false;
  const queue = [];
  const idempotency = new Map();
  const diagnostics = {
    segmentsCommittedTotal: 0,
    eventsCommittedTotal: 0,
    recoveriesTotal: 0,
    lastError: null,
  };

  function rememberIdempotency(key, requestIdentity, result) {
    if (idempotency.size >= RUNTIME_MAX_IDEMPOTENCY_KEYS) {
      idempotency.delete(idempotency.keys().next().value);
    }
    idempotency.set(key, { requestIdentity, result: canonicalClone(result) });
  }

  function handlerTasksFor(handler, dueTasks) {
    if (Array.isArray(handler.taskTypes)) {
      return dueTasks.filter(t => handler.taskTypes.includes(t.taskType));
    }
    return dueTasks.filter(t => t.ownerSystemId === handler.systemId);
  }

  function validateProposal(proposal, handler, tasksForHandler) {
    if (proposal === undefined || proposal === null) proposal = {};
    if (!isPlainObject(proposal)) {
      throw codedError('CONTRACT_PROPOSAL_INVALID', handler.systemId + ': proposal wajib berupa objek');
    }
    const patches = proposal.patches || [];
    const events = proposal.events || [];
    if (!Array.isArray(patches) || !Array.isArray(events)) {
      throw codedError('CONTRACT_PROPOSAL_INVALID', handler.systemId + ': patches/events wajib array');
    }
    for (const patch of patches) {
      if (!isPlainObject(patch) || !isNonEmptyString(patch.domainId) || typeof patch.apply !== 'function') {
        throw codedError('CONTRACT_PROPOSAL_INVALID', handler.systemId + ': patch wajib {domainId string, apply fungsi}');
      }
      if (patch.writerSystemId !== undefined && !isNonEmptyString(patch.writerSystemId)) {
        throw codedError('CONTRACT_PROPOSAL_INVALID', handler.systemId + ': patch.writerSystemId bila tersedia wajib string tidak kosong');
      }
    }
    for (const event of events) {
      if (!isPlainObject(event) || !isNonEmptyString(event.type)) {
        throw codedError('CONTRACT_PROPOSAL_INVALID', handler.systemId + ': event draft wajib {type string, ...}');
      }
    }
    let taskOutcomes;
    if (proposal.taskOutcomes === undefined) {
      taskOutcomes = tasksForHandler.map(t => ({ taskId: t.taskId, outcome: 'completed' }));
    } else {
      if (!Array.isArray(proposal.taskOutcomes)) {
        throw codedError('CONTRACT_PROPOSAL_INVALID', handler.systemId + ': taskOutcomes wajib array');
      }
      const mine = new Set(tasksForHandler.map(t => t.taskId));
      const seen = new Set();
      for (const o of proposal.taskOutcomes) {
        if (!isPlainObject(o) || !mine.has(o.taskId)) {
          throw codedError('CONTRACT_PROPOSAL_INVALID', handler.systemId + ': outcome untuk task di luar handler: ' + String(o && o.taskId));
        }
        if (seen.has(o.taskId)) {
          throw codedError('CONTRACT_PROPOSAL_INVALID', handler.systemId + ': outcome ganda untuk task ' + o.taskId);
        }
        seen.add(o.taskId);
        if (!['completed', 'cancelled', 'rejected', 'retry'].includes(o.outcome)) {
          throw codedError('CONTRACT_PROPOSAL_INVALID', handler.systemId + ': outcome tidak dikenal: ' + o.outcome);
        }
        if (o.outcome === 'retry' && (!Number.isSafeInteger(o.retryDueTick) || o.retryDueTick < 0)) {
          throw codedError('CONTRACT_PROPOSAL_INVALID', handler.systemId + ': outcome retry wajib retryDueTick integer');
        }
      }
      taskOutcomes = proposal.taskOutcomes;
      // Setiap task yang diklaim handler WAJIB beroutcome eksplisit —
      // outcome parsial akan membuat task overdue berputar tanpa progres
      // pada recovery pass berikutnya.
      if (taskOutcomes.length !== tasksForHandler.length) {
        throw codedError('CONTRACT_PROPOSAL_INVALID',
          handler.systemId + ': taskOutcomes harus mencakup seluruh task terclaim (' + tasksForHandler.length + ')');
      }
    }
    const scheduleTasks = proposal.scheduleTasks || [];
    if (!Array.isArray(scheduleTasks)) {
      throw codedError('CONTRACT_PROPOSAL_INVALID', handler.systemId + ': scheduleTasks wajib array');
    }
    return { patches, events, taskOutcomes, scheduleTasks, diagnostics: proposal.diagnostics || [] };
  }

  /**
   * Eksekusi satu boundary (segmen atau recovery) secara atomik.
   * Mengembalikan {ok:true,eventIds,revision,taskIds,diagnostics} atau
   * {ok:false,error:{code,message}} tanpa mutasi apa pun pada kegagalan.
   */
  function executeBoundary(request, { boundaryTick, fromTick, isRecovery }) {
    const stateNow = manager.getState();
    const dueTasks = (Array.isArray(stateNow.scheduledTasks) ? stateNow.scheduledTasks : [])
      .filter(t => t.status === 'pending'
        && (isRecovery ? t.dueTick <= boundaryTick : t.dueTick === boundaryTick))
      .sort(compareScheduledTasks);
    const orderedHandlers = schedulerInstance.handlersInOrder(registry);
    const proposals = [];
    const boundaryDiagnostics = [];
    const claimedTaskIds = new Set();

    // Fase proposal: WorldManager menolak semua jalur mutasi publik
    // (RUNTIME_PROPOSAL_PHASE) — termasuk dari handler yang menangkap
    // manager lewat closure. Flag selalu dipulihkan via finally.
    manager._proposalPhase = true;
    try {
    for (const handler of orderedHandlers) {
      const tasksForHandler = handlerTasksFor(handler, dueTasks);
      const cadenceDue = handler.cadence && !isRecovery
        && isCadenceBoundary(boundaryTick, fromTick, handler.cadence);
      if (tasksForHandler.length === 0 && !cadenceDue) continue;
      for (const t of tasksForHandler) claimedTaskIds.add(t.taskId);
      let proposal;
      try {
        // Koreksi Tahap B §4.2: handler menerima SystemReadView beku miliknya
        // sendiri (bukan clone state bebas, bukan manager) + clock kalkulasi
        // murni + RNG runtime yang di-checkpoint per segmen. `manager` TIDAK
        // tersedia dalam kontrak handler — handler tidak dapat memutasi
        // state aktif saat menyusun proposal; ia hanya mengembalikan proposal.
        const readView = createSystemReadView({
          systemId: handler.systemId,
          state: stateNow,
          registry,
        });
        const pureClock = Object.freeze({
          advance: (time, minutes) => manager.clock.advance(time, minutes),
          fromTick: (tick) => manager.clock.fromTick(tick),
          createTime: (partial) => manager.clock.createTime(partial),
          isValidTime: (time) => manager.clock.isValidTime(time),
          calendar: freezeDeep(canonicalClone(manager.clock.calendar)),
          minutesPerDay: manager.clock.minutesPerDay,
        });
        proposal = handler.executeProposal(readView, {
          boundaryTick,
          fromTick,
          isRecovery,
          tasks: freezeDeep(canonicalClone(tasksForHandler)),
          clock: pureClock,
          rng: manager.rng,
        });
      } catch (err) {
        const classified = classifyHandlerError(err);
        if (classified.kind === 'rejected') {
          boundaryDiagnostics.push({ code: classified.code, message: classified.message, systemId: handler.systemId });
          proposals.push({
            handler,
            patches: [], events: [],
            taskOutcomes: tasksForHandler.map(t => ({ taskId: t.taskId, outcome: 'rejected' })),
            scheduleTasks: [],
          });
          continue;
        }
        if (classified.kind === 'transient') {
          boundaryDiagnostics.push({ code: classified.code, message: classified.message, systemId: handler.systemId });
          proposals.push({
            handler,
            patches: [], events: [],
            taskOutcomes: tasksForHandler.map(t => (t.retryCount < t.maxRetries
              ? { taskId: t.taskId, outcome: 'retry', retryDueTick: boundaryTick + retryBackoffTicks }
              : { taskId: t.taskId, outcome: 'rejected' })),
            scheduleTasks: [],
          });
          continue;
        }
        return { ok: false, error: { code: classified.code, message: classified.message, systemId: handler.systemId } };
      }
      let validated;
      try {
        validated = validateProposal(proposal, handler, tasksForHandler);
      } catch (err) {
        const classified = classifyHandlerError(err);
        return {
          ok: false,
          error: {
            code: classified.kind === 'permanent' ? classified.code : 'CONTRACT_PROPOSAL_INVALID',
            message: classified.message,
            systemId: handler.systemId,
          },
        };
      }
      proposals.push({ handler, ...validated });
    }
    } finally {
      manager._proposalPhase = false;
    }

    const unclaimed = dueTasks.filter(t => !claimedTaskIds.has(t.taskId));
    if (unclaimed.length > 0) {
      return {
        ok: false,
        error: {
          code: 'CONTRACT_NO_HANDLER',
          message: 'tidak ada handler terdaftar untuk task: ' + unclaimed.map(t => t.taskId).join(', '),
        },
      };
    }

    // Konflik patch antar-handler pada domain yang sama → tolak (§75.4.6 +
    // koreksi Tahap B §4.3: seluruh segmen ditolak, tidak dipilih pemenang
    // berdasarkan urutan handler, tidak ada merge otomatis).
    // Writer setiap patch DITENTUKAN runtime dari pemilik domain terdaftar;
    // patch.writerSystemId hanya boleh mengonfirmasi pemilik tsb.
    const domainOwners = new Map();
    const writeAuthorities = { 'world.time': 'world-core', 'world.scheduler': 'world-orchestrator' };
    for (const proposal of proposals) {
      for (const patch of proposal.patches) {
        const existing = domainOwners.get(patch.domainId);
        if (existing && existing !== proposal.handler.systemId) {
          return {
            ok: false,
            error: {
              code: 'CONTRACT_PATCH_CONFLICT',
              message: 'domain ' + patch.domainId + ' ditulis dua handler: ' + existing + ' dan ' + proposal.handler.systemId,
            },
          };
        }
        domainOwners.set(patch.domainId, proposal.handler.systemId);
        const owner = registry.getDomainOwner(patch.domainId);
        if (!owner) {
          return {
            ok: false,
            error: {
              code: 'DOMAIN_OWNER_UNKNOWN',
              message: 'domain ' + patch.domainId + ' tidak mempunyai pemilik terdaftar pada registry',
            },
          };
        }
        const writer = patch.writerSystemId ?? owner;
        if (writer !== owner) {
          return {
            ok: false,
            error: {
              code: 'WRITE_AUTHORITY_MISMATCH',
              message: 'patch.writerSystemId ' + writer + ' != pemilik domain ' + patch.domainId + ' (' + owner + ')',
            },
          };
        }
        writeAuthorities[patch.domainId] = writer;
      }
    }

    // Alokasi event ID & timestamp kanonik boundary.
    const boundaryTime = manager.clock.fromTick(boundaryTick);
    let seq = stateNow.nextEventSeq;
    const eventDrafts = [];
    const eventWriters = {};
    const eventByProposal = proposals.map(proposal => {
      const mine = [];
      for (const draft of proposal.events) {        const event = {
          id: 'evt_' + String(seq).padStart(6, '0'),
          worldId: stateNow.worldId,
          type: draft.type,
          timestamp: canonicalClone(boundaryTime),
          cause: draft.cause ? canonicalClone(draft.cause) : { type: 'SYSTEM', eventIds: [] },
          targetIds: draft.targetIds ? [...draft.targetIds] : [],
          payload: draft.payload ? canonicalClone(draft.payload) : {},
          effects: draft.effects ? canonicalClone(draft.effects) : [],
        };
        if (draft.actorId !== undefined) event.actorId = draft.actorId;
        seq += 1;
        eventDrafts.push(event);
        eventWriters[event.id] = proposal.handler.systemId;
        mine.push(event);
      }
      return mine;
    });

    const allTaskOutcomes = proposals.flatMap(p => p.taskOutcomes);
    const scheduleInputs = proposals.flatMap(p => p.scheduleTasks);

    // Precompute task baru (sequence deterministik dari schedulerMeta)
    // agar event kanonik SCHEDULED_TASK_SCHEDULED dapat membawa task
    // lengkap SEBESAR kebutuhan replay §75.6: outcome & jadwal baru
    // adalah bagian transaksi segmen yang sama dan wajib tercatat
    // sebagai event (bukan mutasi patch senyap).
    const taskById = new Map((Array.isArray(stateNow.scheduledTasks) ? stateNow.scheduledTasks : []).map(t => [t.taskId, t]));
    let nextSeq = (isPlainObject(stateNow.schedulerMeta) && Number.isSafeInteger(stateNow.schedulerMeta.nextSequence))
      ? stateNow.schedulerMeta.nextSequence : 1;
    const createdTasks = [];
    for (const input of scheduleInputs) {
      if (!isPlainObject(input) || !isNonEmptyString(input.taskKey) || !isNonEmptyString(input.taskType)
        || !isNonEmptyString(input.ownerSystemId)
        || !Number.isSafeInteger(input.dueTick) || input.dueTick < boundaryTick) {
        return {
          ok: false,
          error: {
            code: 'CONTRACT_PROPOSAL_INVALID',
            message: 'scheduleTasks proposal tidak valid: ' + stableStringify(input).slice(0, 120),
          },
        };
      }
      createdTasks.push({
        taskId: createScheduledTaskId(stateNow.worldId, input.taskKey, input.dueTick, nextSeq, input.taskType),
        taskKey: input.taskKey,
        taskType: input.taskType,
        ownerSystemId: input.ownerSystemId,
        ownerEntityId: input.ownerEntityId ?? null,
        dueTick: input.dueTick,
        createdTick: boundaryTick,
        sequence: nextSeq,
        priority: input.priority ?? 0,
        payload: input.payload ? canonicalClone(input.payload) : {},
        status: 'pending',
        retryCount: 0,
        maxRetries: input.maxRetries ?? 0,
        policyVersion: input.policyVersion ?? '1',
      });
      nextSeq += 1;
    }

    // Event kanonik runtime SESESudah event handler, dalam urutan
    // outcome (urutan proposal) lalu jadwal baru (urutan proposal).
    // Urutan ini juga urutan aplikasi replay segmen yang valid.
    const canonicalDrafts = [];
    for (const outcome of allTaskOutcomes) {
      const orig = taskById.get(outcome.taskId);
      if (!orig) continue;
      if (outcome.outcome === 'completed' || outcome.outcome === 'rejected') {
        canonicalDrafts.push({
          type: 'SCHEDULED_TASK_COMPLETED',
          targetIds: orig.ownerEntityId ? [orig.ownerEntityId] : [],
          payload: {
            taskId: orig.taskId, taskKey: orig.taskKey,
            ownerSystemId: orig.ownerSystemId, outcome: outcome.outcome, dueTick: orig.dueTick,
          },
          effects: [{ system: 'world-orchestrator', description: 'Task ' + orig.taskKey + ' ' + outcome.outcome + ' pada boundary ' + boundaryTick }],
        });
      } else if (outcome.outcome === 'cancelled') {
        canonicalDrafts.push({
          type: 'SCHEDULED_TASK_CANCELLED',
          targetIds: orig.ownerEntityId ? [orig.ownerEntityId] : [],
          payload: { taskId: orig.taskId, taskKey: orig.taskKey, reason: 'handler-outcome' },
          effects: [{ system: 'world-orchestrator', description: 'Task ' + orig.taskKey + ' cancelled oleh outcome handler pada boundary ' + boundaryTick }],
        });
      } else if (outcome.outcome === 'retry') {
        const after = canonicalClone(orig);
        after.dueTick = outcome.retryDueTick;
        after.retryCount = orig.retryCount + 1;
        after.status = 'pending';
        canonicalDrafts.push({
          type: 'SCHEDULED_TASK_RESCHEDULED',
          targetIds: orig.ownerEntityId ? [orig.ownerEntityId] : [],
          payload: { task: after },
          effects: [{ system: 'world-orchestrator', description: 'Task ' + orig.taskKey + ' dijadwal ulang ke ' + outcome.retryDueTick + ' (retry ' + after.retryCount + ')' }],
        });
      }
    }
    for (const task of createdTasks) {
      canonicalDrafts.push({
        type: 'SCHEDULED_TASK_SCHEDULED',
        targetIds: task.ownerEntityId ? [task.ownerEntityId] : [],
        payload: { task: canonicalClone(task) },
        effects: [{ system: 'world-orchestrator', description: 'Task ' + task.taskKey + ' dijadwalkan untuk tick ' + task.dueTick }],
      });
    }
    for (const draft of canonicalDrafts) {
      const canonicalId = 'evt_' + String(seq).padStart(6, '0');
      eventDrafts.push({
        id: canonicalId,
        worldId: stateNow.worldId,
        type: draft.type,
        timestamp: canonicalClone(boundaryTime),
        cause: { type: 'SYSTEM', eventIds: [] },
        targetIds: draft.targetIds,
        payload: draft.payload,
        effects: draft.effects,
      });
      eventWriters[canonicalId] = 'world-orchestrator';
      seq += 1;
    }
    const declaredWriteSet = [...new Set([
      'world.time',
      'world.scheduler',
      ...proposals.flatMap(p => p.patches.map(patch => patch.domainId)),
    ])].sort();

    const internalPatch = {
      domainId: 'world.time',
      writerSystemId: 'world-core',
      apply(draft) {
        draft.nextEventSeq += eventDrafts.length;
        if (!isRecovery) draft.currentTime = canonicalClone(boundaryTime);
      },
    };
    // Tahap G ronde 2 (B): bookkeeping scheduler (task outcomes + task
    // baru) adalah domain world.scheduler milik world-orchestrator —
    // patch terpisah dengan domainnya sendiri, bukan diselipkan dalam
    // patch world.time.
    const schedulerPatch = {
      domainId: 'world.scheduler',
      writerSystemId: 'world-orchestrator',
      apply(draft) {
        if (allTaskOutcomes.length > 0) applyTaskOutcomesToDraft(draft, allTaskOutcomes);
        for (const task of createdTasks) {
          if (!Array.isArray(draft.scheduledTasks)) draft.scheduledTasks = [];
          if (!isPlainObject(draft.schedulerMeta)) draft.schedulerMeta = { nextSequence: 1 };
          applyScheduledToDraft(draft, { task: canonicalClone(task) });
        }
      },
    };

    const patches = [internalPatch, schedulerPatch];
    proposals.forEach((proposal, index) => {
      for (const patch of proposal.patches) {
        patches.push({
          domainId: patch.domainId,
          writerSystemId: writeAuthorities[patch.domainId],
          apply(draft) {
            const ev = eventByProposal[index][patch.eventIndex ?? 0] || null;
            patch.apply(draft, ev ? canonicalClone(ev) : null);
          },
        });
      }
    });

    const context = {
      transactionId: 'seg-' + fromTick + '-' + boundaryTick + '-r' + stateNow.revision,
      actorSystemId: 'world-orchestrator',
      commandId: 'advanceWorld',
      correlationId: request.correlationId ?? request.idempotencyKey,
      idempotencyKey: request.idempotencyKey + ':seg:' + fromTick + '-' + boundaryTick + ':r' + stateNow.revision,
      declaredWriteSet,
      writeAuthorities,
      expectedRevision: stateNow.revision,
      rulesetHash: String(stateNow.rulesetVersion),
      policyVersions: { scheduler: '1' },
      causeEventIds: [],
    };
    manager._runtimeCommit = true;
    let result;
    try {
      result = manager.dispatchPlan({ context, eventDrafts, patches, eventWriters }, registry);
    } finally {
      manager._runtimeCommit = false;
    }
    if (!result.ok) {
      return {
        ok: false,
        error: {
          code: (result.errorDetails && result.errorDetails[0] && result.errorDetails[0].code) || 'SEGMENT_COMMIT_FAILED',
          message: result.errors.join('; '),
        },
      };
    }
    return {
      ok: true,
      eventIds: result.events.map(e => e.id),
      eventsCommitted: result.events.length,
      revision: result.state.revision,
      taskIds: allTaskOutcomes.map(o => o.taskId),
      diagnostics: boundaryDiagnostics,
    };
  }

  function advanceInternal(request) {
    const startState = manager.getState();
    const from0 = startState.currentTime.tick;
    const target = from0 + request.minutes;
    const result = {
      ok: true,
      worldId: startState.worldId,
      requestedFromTick: from0,
      requestedTargetTick: target,
      committedThroughTick: from0,
      segmentsCommitted: 0,
      eventsCommitted: 0,
      interrupted: false,
      segmentCommits: [],
      recovery: { executed: 0, taskIds: [] },
      diagnostics: [],
      error: null,
    };
    // Koreksi Tahap B §4.4: checkpoint RNG PER SEGMEN. committedRngState
    // hanya maju setelah segmen/recovery benar-benar commit; kegagalan
    // request memulihkan RNG ke checkpoint segmen committed TERAKHIR,
    // bukan snapshot awal seluruh request (segmen sukses tidak diulang dan
    // konsumsi RNG-nya tidak dibatalkan).
    let committedRngState = manager.rng.getState();
    const fail = (error, atTick) => {
      manager.rng.setState(committedRngState);
      result.ok = false;
      result.error = error;
      result.interrupted = true;
      result.committedThroughTick = atTick;
      diagnostics.lastError = canonicalClone(error);
      return result;
    };

    let iterations = 0;
    // Recovery pass: task due <= tick kini (termasuk due tepat di fromTick)
    // dieksekusi atomik SEBELUM advance apa pun; tidak ada segmen nol.
    for (;;) {
      iterations++;
      if (iterations > maxSegmentsPerAdvance) {
        return fail({ code: 'INTERNAL_SEGMENT_LIMIT', message: 'batas segmen per advanceWorld terlampaui' }, result.committedThroughTick);
      }
      const nowState = manager.getState();
      const nowTick = nowState.currentTime.tick;
      const overdue = (Array.isArray(nowState.scheduledTasks) ? nowState.scheduledTasks : [])
        .filter(t => t.status === 'pending' && t.dueTick <= nowTick);
      if (overdue.length === 0) break;
      const rec = executeBoundary(request, { boundaryTick: nowTick, fromTick: nowTick, isRecovery: true });
      if (!rec.ok) return fail(rec.error, nowTick);
      committedRngState = manager.rng.getState();
      result.recovery.executed += 1;
      result.recovery.taskIds.push(...rec.taskIds);
      result.eventsCommitted += rec.eventsCommitted;
      diagnostics.recoveriesTotal += 1;
      diagnostics.eventsCommittedTotal += rec.eventsCommitted;
      result.diagnostics.push(...rec.diagnostics);
    }

    while (result.committedThroughTick < target) {
      iterations++;
      if (iterations > maxSegmentsPerAdvance) {
        return fail({ code: 'INTERNAL_SEGMENT_LIMIT', message: 'batas segmen per advanceWorld terlampaui' }, result.committedThroughTick);
      }
      const stateNow = manager.getState();
      const fromTick = stateNow.currentTime.tick;
      const overdueNow = (Array.isArray(stateNow.scheduledTasks) ? stateNow.scheduledTasks : [])
        .some(t => t.status === 'pending' && t.dueTick <= fromTick);
      if (overdueNow) {
        const rec = executeBoundary(request, { boundaryTick: fromTick, fromTick, isRecovery: true });
        if (!rec.ok) return fail(rec.error, fromTick);
        committedRngState = manager.rng.getState();
        result.recovery.executed += 1;
        result.recovery.taskIds.push(...rec.taskIds);
        result.eventsCommitted += rec.eventsCommitted;
        diagnostics.recoveriesTotal += 1;
        diagnostics.eventsCommittedTotal += rec.eventsCommitted;
        continue;
      }
      const extra = thresholdBoundaries ? (thresholdBoundaries(canonicalClone(stateNow), fromTick, target) || []) : [];
      const boundary = computeNextBoundary(stateNow, fromTick, target, {
        cadences: schedulerInstance.cadences(),
        extraBoundaries: extra,
      });
      const seg = executeBoundary(request, { boundaryTick: boundary, fromTick, isRecovery: false });
      if (!seg.ok) {
        if (seg.error && String(seg.error.code).startsWith('INTERNAL_')) status = 'PAUSED';
        return fail(seg.error, fromTick);
      }
      // Segmen commit: checkpoint RNG ikut maju SEBELUM checkpoint
      // persistence — kegagalan persistence setelah commit TIDAK boleh
      // membatalkan konsumsi RNG segmen yang sudah tersimpan (§4.4/§4.5).
      committedRngState = manager.rng.getState();
      result.segmentsCommitted += 1;
      result.eventsCommitted += seg.eventsCommitted;
      result.committedThroughTick = boundary;
      result.segmentCommits.push({
        fromTick, toTick: boundary, eventIds: seg.eventIds, revision: seg.revision,
      });
      diagnostics.segmentsCommittedTotal += 1;
      diagnostics.eventsCommittedTotal += seg.eventsCommitted;
      result.diagnostics.push(...seg.diagnostics);
      if (persistence && typeof persistence.saveSegment === 'function') {
        try {
          persistence.saveSegment({
            segment: result.segmentCommits[result.segmentCommits.length - 1],
            committedThroughTick: boundary,
            stateHash: manager.hash(),
          });
        } catch (err) {
          status = 'PAUSED';
          const error = {
            code: 'PERSISTENCE_CHECKPOINT_FAILED',
            message: String((err && err.message) ?? err),
          };
          diagnostics.lastError = canonicalClone(error);
          result.ok = false;
          result.error = error;
          result.interrupted = true;
          return result;
        }
      }
    }
    return result;
  }

  const runtime = {
    registerHandler(handler) {
      schedulerInstance.registerHandler(handler);
      return runtime;
    },
    listHandlers() {
      return schedulerInstance.listHandlers();
    },
    pause() {
      if (status !== 'RUNNING') {
        return { ok: false, error: { code: 'RUNTIME_INVALID_TRANSITION', message: 'pause tidak sah dari status ' + status } };
      }
      status = 'PAUSED';
      return { ok: true, status };
    },
    resume() {
      if (status !== 'PAUSED') {
        return { ok: false, error: { code: 'RUNTIME_INVALID_TRANSITION', message: 'resume tidak sah dari status ' + status } };
      }
      status = 'RUNNING';
      return { ok: true, status };
    },
    stop() {
      status = 'STOPPED';
      return { ok: true, status };
    },
    /** Majukan SELURUH dunia (semua sistem due) hingga target tick (§75.2). */
    advanceWorld(request) {
      const afn = 'advanceWorld';
      if (!isPlainObject(request)) throw new TypeError(afn + ': request wajib berupa objek {minutes, cause, correlationId?, idempotencyKey, activityId?}');
      for (const key of Object.keys(request)) {
        if (!['minutes', 'cause', 'correlationId', 'idempotencyKey', 'activityId'].includes(key)) {
          throw new TypeError(afn + ': field tidak dikenal: ' + key);
        }
      }
      if (!Number.isSafeInteger(request.minutes) || request.minutes < 1) {
        throw new TypeError(afn + ': minutes wajib positive safe integer');
      }
      if (!ADVANCE_CAUSES.includes(request.cause)) {
        throw new TypeError(afn + ': cause harus salah satu: ' + ADVANCE_CAUSES.join(', '));
      }
      if (!isNonEmptyString(request.idempotencyKey)) {
        throw new TypeError(afn + ': idempotencyKey wajib string tidak kosong');
      }
      if (request.correlationId !== undefined && !isNonEmptyString(request.correlationId)) {
        throw new TypeError(afn + ': correlationId bila tersedia wajib string tidak kosong');
      }
      if (request.activityId !== undefined && !isNonEmptyString(request.activityId)) {
        throw new TypeError(afn + ': activityId bila tersedia wajib string tidak kosong');
      }
      if (busy) throw codedError('RUNTIME_REENTRANT', 'advanceWorld tidak boleh dipanggil ulang dari dalam handler segmen');
      if (status === 'STOPPED') {
        const tick = manager.getState().currentTime.tick;
        return { ok: false, error: { code: 'RUNTIME_STOPPED', message: 'runtime STOPPED; advanceWorld ditolak' }, requestedFromTick: tick, requestedTargetTick: tick + request.minutes, committedThroughTick: tick, segmentsCommitted: 0, eventsCommitted: 0, interrupted: true, segmentCommits: [] };
      }
      if (status === 'PAUSED' && request.cause !== 'ADMIN_ADVANCE') {
        const tick = manager.getState().currentTime.tick;
        return { ok: false, error: { code: 'RUNTIME_PAUSED', message: 'runtime PAUSED; hanya ADMIN_ADVANCE yang diizinkan' }, requestedFromTick: tick, requestedTargetTick: tick + request.minutes, committedThroughTick: tick, segmentsCommitted: 0, eventsCommitted: 0, interrupted: true, segmentCommits: [] };
      }
      const requestIdentity = stableStringify({
        minutes: request.minutes,
        cause: request.cause,
        correlationId: request.correlationId ?? null,
        activityId: request.activityId ?? null,
      });
      const prior = idempotency.get(request.idempotencyKey);
      if (prior) {
        if (prior.requestIdentity !== requestIdentity) {
          const tick = manager.getState().currentTime.tick;
          return { ok: false, error: { code: 'IDEMPOTENCY_KEY_CONFLICT', message: 'idempotencyKey ' + request.idempotencyKey + ' sudah dipakai untuk request berbeda' }, requestedFromTick: tick, requestedTargetTick: tick + request.minutes, committedThroughTick: tick, segmentsCommitted: 0, eventsCommitted: 0, interrupted: true, segmentCommits: [] };
        }
        return canonicalClone(prior.result);
      }
      busy = true;
      queue.push({ kind: 'advanceWorld', idempotencyKey: request.idempotencyKey });
      let result;
      try {
        result = advanceInternal(request);
      } finally {
        busy = false;
        queue.shift();
      }
      if (result.ok) rememberIdempotency(request.idempotencyKey, requestIdentity, result);
      return result;
    },
    /** Serahkan satu command ke jalur resmi B1 (FIFO tunggal per world). */
    submitCommand(command, context, handler = undefined) {
      if (busy) throw codedError('RUNTIME_REENTRANT', 'submitCommand tidak boleh dipanggil ulang dari dalam handler segmen');
      if (status === 'STOPPED') return { ok: false, error: { code: 'RUNTIME_STOPPED', message: 'runtime STOPPED; submitCommand ditolak' } };
      if (status === 'PAUSED') return { ok: false, error: { code: 'RUNTIME_PAUSED', message: 'runtime PAUSED; submitCommand ditolak' } };
      const effectiveHandler = handler || (command && command.handler);
      if (typeof effectiveHandler !== 'function') {
        throw new TypeError('submitCommand: handler wajib berupa fungsi (readView, context) => plan');
      }
      busy = true;
      queue.push({ kind: 'submitCommand', commandId: context && context.commandId });
      try {
        return manager.dispatchCommand(command, context, effectiveHandler, registry);
      } finally {
        busy = false;
        queue.shift();
      }
    },
    getNextDueTick() {
      const state = manager.getState();
      const tasks = Array.isArray(state.scheduledTasks) ? state.scheduledTasks : [];
      let best = null;
      for (const t of tasks) {
        if (t.status === 'pending' && (best === null || t.dueTick < best)) best = t.dueTick;
      }
      return best;
    },
    getDiagnostics() {
      return canonicalClone({
        status,
        busy,
        queueLength: queue.length,
        queue: [...queue],
        handlers: schedulerInstance.listHandlers(),
        nextDueTick: runtime.getNextDueTick(),
        idempotencyKeysRetained: idempotency.size,
        ...diagnostics,
      });
    },
  };
  return Object.freeze(runtime);
}
