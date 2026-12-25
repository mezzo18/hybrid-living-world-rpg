// Skenario integrasi deterministik M0.1.1 §5:
// Jalur A berjalan terus; Jalur B restore-and-continue dari snapshot (lewat
// Repository) lalu menjalankan transaksi tambahan yang persis sama. Keduanya harus berakhir
// identik: final state, world time, RNG state, urutan event, hasil transaksi,
// checksum snapshot akhir, dan final hash. Bila berbeda, `firstDifference`
// menamai komponen pertama yang menyimpang.
// M0.1.2: jalur B adalah RESTORE-AND-CONTINUE (snapshot + rngState), bukan true
// event replay. Field lama replayChecks/replayOk dipertahankan sebagai alias
// kompatibilitas; nama kanoniknya restoreChecks/restoreOk.
import { WorldManager, ENGINE_VERSION } from '../core/world-manager.js';
import { WorldRepository } from '../persistence/world-repository.js';
import { createMemoryDatabase } from '../persistence/database.js';
import { stableStringify } from '../shared/utilities/stable-stringify.js';

function rngDraw(manager, drawId) {
  return manager.dispatchNew(
    { type: 'RNG_DRAW', writerSystemId: 'world-core', writeDomains: ['world.time'], payload: { draw: drawId } },
    draft => {
      const value = manager.rng.nextFloat();
      draft.activeEvents.push({ id: drawId, value });
    },
  );
}

function injectFailures(manager) {
  // Kedua percobaan ini harus menjadi no-op total (M0.1.1 §2): worldId salah,
  // dan mutator yang mengonsumsi RNG lalu gagal (RNG harus di-rollback).
  manager.dispatch({
    id: 'evt_inject_wrong_world',
    worldId: 'dunia-lain',
    type: 'INJECTED',
    timestamp: manager.getState().currentTime,
    targetIds: [],
    cause: { type: 'TEST', eventIds: [] },
    payload: {},
    effects: [],
  }, undefined, { writerSystemId: 'world-core', writeDomains: ['world.time'] });
  manager.dispatchNew({ type: 'INJECTED_FAIL', writerSystemId: 'world-core', writeDomains: ['world.time'] }, () => {
    manager.rng.nextFloat();
    manager.rng.nextFloat();
    throw new Error('injected failure');
  });
}

function runExtras(manager) {
  const records = [];
  const record = (step, amount, result) => records.push({
    step,
    amount,
    ok: result.ok,
    eventId: result.event ? result.event.id : null,
    revision: result.state.revision,
  });
  record('advanceDays', 3, manager.advanceDays(3));
  record('RNG_DRAW', 'second', rngDraw(manager, 'rng-draw-2'));
  record('advanceMinutes', 90, manager.advanceMinutes(90));
  return records;
}

function capture(manager, transactionResults) {
  const state = manager.getState();
  return {
    state,
    finalHash: manager.hash(),
    finalTime: state.currentTime,
    finalTick: state.currentTime.tick,
    revision: state.revision,
    rngState: manager.rng.getState(),
    eventIds: state.eventLog.map(e => e.id),
    eventTypes: state.eventLog.map(e => e.type),
    eventSequence: state.eventLog.map(e => e.id + ':' + e.type),
    activeEvents: state.activeEvents,
    transactionResults,
    finalChecksum: manager.snapshot().stateHash,
  };
}

function summarize(c) {
  return {
    finalHash: c.finalHash,
    finalTick: c.finalTick,
    revision: c.revision,
    rngState: c.rngState,
    eventIds: c.eventIds,
    eventTypes: c.eventTypes,
    transactionResults: c.transactionResults,
  };
}

/**
 * @param {number|string} [seed]
 * @param {{injectFailures?: boolean}} [options]
 */
export async function runIntegratedScenario(seed = 12345, { injectFailures: withFailures = false } = {}) {
  const worldId = 'living-village-01';
  const repository = new WorldRepository(createMemoryDatabase());

  // --- Jalur A: jalan terus sampai akhir ---
  const managerA = new WorldManager({ worldId, seed });
  managerA.advanceMinutes(60);
  if (withFailures) injectFailures(managerA);
  rngDraw(managerA, 'rng-draw-1');
  managerA.advanceHours(5);
  await repository.saveSnapshot(worldId, managerA.snapshot());
  const snapshotLoaded = await repository.loadSnapshot(worldId);
  const resultsA = runExtras(managerA);
  const a = capture(managerA, resultsA);

  // --- Jalur B: restore-and-continue dari snapshot tersimpan, lalu transaksi yang sama ---
  const managerB = WorldManager.restore(JSON.parse(JSON.stringify(snapshotLoaded)));
  if (withFailures) injectFailures(managerB);
  const resultsB = runExtras(managerB);
  const b = capture(managerB, resultsB);

  const snapshotEventIds = snapshotLoaded.state.eventLog.map(e => e.id);
  const snapshotEventSequence = snapshotLoaded.state.eventLog.map(e => e.id + ':' + e.type);

  const comparisons = {
    finalStateEqual: stableStringify(a.state) === stableStringify(b.state),
    worldTimeEqual: stableStringify(a.finalTime) === stableStringify(b.finalTime),
    rngStateEqual: stableStringify(a.rngState) === stableStringify(b.rngState),
    eventSequenceEqual: stableStringify(a.eventSequence) === stableStringify(b.eventSequence),
    eventIdsEqual: stableStringify(a.eventIds) === stableStringify(b.eventIds),
    transactionResultsEqual: stableStringify(a.transactionResults) === stableStringify(b.transactionResults),
    snapshotChecksumEqual: a.finalChecksum === b.finalChecksum,
    finalHashEqual: a.finalHash === b.finalHash,
  };

  const orderedChecks = [
    ['finalState', comparisons.finalStateEqual],
    ['worldTime', comparisons.worldTimeEqual],
    ['rngState', comparisons.rngStateEqual],
    ['eventSequence', comparisons.eventSequenceEqual],
    ['eventIds', comparisons.eventIdsEqual],
    ['transactionResults', comparisons.transactionResultsEqual],
    ['snapshotChecksum', comparisons.snapshotChecksumEqual],
    ['finalHash', comparisons.finalHashEqual],
  ];
  const first = orderedChecks.find(([, ok]) => !ok);

  const replayChecks = {
    historyPreserved: stableStringify(b.eventIds.slice(0, snapshotEventIds.length)) === stableStringify(snapshotEventIds),
    orderPreserved: stableStringify(b.eventSequence.slice(0, snapshotEventSequence.length)) === stableStringify(snapshotEventSequence),
    noDuplication: new Set(b.eventIds).size === b.eventIds.length,
  };

  return {
    kind: 'living-world-m0-integrated-scenario',
    engineVersion: ENGINE_VERSION,
    worldId,
    seed: String(seed),
    injectFailures: withFailures,
    snapshot: {
      savedAtTick: snapshotLoaded.savedAtTick,
      stateHash: snapshotLoaded.stateHash,
      eventCount: snapshotEventIds.length,
      eventIds: snapshotEventIds,
    },
    a: summarize(a),
    b: summarize(b),
    comparisons,
    allEqual: Object.values(comparisons).every(Boolean),
    firstDifference: first ? first[0] : null,
    replayChecks,
    replayOk: Object.values(replayChecks).every(Boolean),
    restoreChecks: replayChecks,
    restoreOk: Object.values(replayChecks).every(Boolean),
  };
}
