// Suite koreksi audit Pegi Tahap A — B1 ownership & write barrier:
// koordinator ≠ pemilik domain; writer per patch ditentukan runtime dari
// pemilik terdaftar; registry wajib pada runtime produksi; jalur legacy
// dispatchNew tanpa otoritas eksplisit ditolak sebelum mutator berjalan;
// SystemReadView menegakkan deklarasi reads dengan hasil clone beku.
import { WorldManager } from '../core/world-manager.js';
import { createSystemRegistry } from '../core/system-registry.js';
import { createSystemReadView } from '../core/system-read-view.js';
import { createWorldRuntime, createLegacyLifeSimulationHandler } from '../core/world-runtime.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { generatePopulation } from '../character/character-simulation.js';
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
        systemId: 'world-core', owns: ['world.time', 'world.locations'], reads: ['world.time'],
        publishes: ['TIME_ADVANCED'], replayModes: { TIME_ADVANCED: 'state-reducer' },
      }),
      manifest({
        systemId: 'character-engine', owns: ['character.needs'], reads: ['world.time', 'character.needs'],
        publishes: ['NEED_MARKER'], replayModes: { NEED_MARKER: 'state-reducer' },
      }),
      manifest({ systemId: 'psychology-engine', owns: ['psychology.emotion'] }),
      manifest({ systemId: 'world-orchestrator' }),
    ],
  });
}

function ctx(over = {}) {
  return {
    transactionId: 'tx-koreksi-a',
    actorSystemId: 'world-orchestrator',
    commandId: 'advanceWorld',
    correlationId: 'corr-koreksi-a',
    idempotencyKey: 'idem-koreksi-a',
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

export function getOwnershipBarrierTests() {
  return [
    {
      name: 'Koreksi A1: runtime registry default (manager terikat) advance normal; registry null & registry kosong ditolak konstruktor',
      run() {
        const w = new WorldManager({ worldId: 'koreksi-a-village', seed: 11 });
        generatePopulation(w, 2);
        const rt = createWorldRuntime({ manager: w, handlers: [createLegacyLifeSimulationHandler()] });
        const res = rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'koreksi-a-adv-60' });
        assertEqual(res.ok, true, JSON.stringify(res.error));
        assertEqual(w.getState().currentTime.tick, 60);
        assertThrows(
          () => createWorldRuntime({ manager: w, registry: null }),
          'registry wajib',
          'runtime tanpa registry harus ditolak',
        );
        assertThrows(
          () => createWorldRuntime({ manager: w, registry: createSystemRegistry({ manifests: [] }) }),
          'world-orchestrator',
          'registry kosong bukan registry runtime produksi',
        );
      },
    },
    {
      name: 'Koreksi A2: multi-writer plan sah — world-orchestrator mengoordinasikan world.time (world-core) + character.needs (character-engine), revision +1',
      run() {
        const w = new WorldManager({ worldId: 'koreksi-a-village', seed: 12 });
        const result = w.dispatchPlan({
          context: ctx({
            declaredWriteSet: ['world.time', 'character.needs'],
            writeAuthorities: { 'world.time': 'world-core', 'character.needs': 'character-engine' },
          }),
          eventDrafts: [timeEvent(w, 'evt_koreksi_a2', 30)],
          eventWriters: { evt_koreksi_a2: 'world-core' },
          patches: [
            {
              domainId: 'world.time', writerSystemId: 'world-core',
              apply: (draft) => { draft.currentTime = w.clock.advance(draft.currentTime, 30); },
            },
            {
              domainId: 'character.needs', writerSystemId: 'character-engine',
              apply: (draft) => { draft.lifeStates = []; },
            },
          ],
        }, registry());
        assertEqual(result.ok, true, JSON.stringify(result.errors));
        assertEqual(w.revision, 1, 'revision naik tepat satu untuk plan multi-writer');
        assertEqual(w.getState().currentTime.tick, 30);
        assertDeepEqual(w.getState().lifeStates, []);
      },
    },
    {
      name: 'Koreksi A3: writer bukan pemilik domain → SYSTEM_WRITE_NOT_OWNED, mutator tidak berjalan (counter 0), state utuh',
      run() {
        const w = new WorldManager({ worldId: 'koreksi-a-village', seed: 13 });
        const hashBefore = w.hash();
        let mutatorCalls = 0;
        const result = w.dispatchPlan({
          context: ctx({
            declaredWriteSet: ['character.needs'],
            writeAuthorities: { 'character.needs': 'psychology-engine' },
          }),
          eventDrafts: [],
          patches: [{
            domainId: 'character.needs', writerSystemId: 'psychology-engine',
            apply: () => { mutatorCalls++; },
          }],
        }, registry());
        assertEqual(result.ok, false);
        assert(result.errorDetails.some(d => d.code === 'SYSTEM_WRITE_NOT_OWNED'),
          'kode SYSTEM_WRITE_NOT_OWNED, dapat: ' + JSON.stringify(result.errorDetails));
        assertEqual(mutatorCalls, 0, 'tidak ada mutator yang dijalankan ketika precondition gagal');
        assertEqual(w.hash(), hashBefore);
        assertEqual(w.revision, 0);
      },
    },
    {
      name: 'Koreksi A4: writer pemilik sah tetapi domain di luar declaredWriteSet → WRITE_SET_MISMATCH, mutator 0',
      run() {
        const w = new WorldManager({ worldId: 'koreksi-a-village', seed: 14 });
        let mutatorCalls = 0;
        const result = w.dispatchPlan({
          context: ctx({ declaredWriteSet: ['world.time'], writeAuthorities: { 'world.time': 'world-core' } }),
          eventDrafts: [],
          patches: [{
            domainId: 'character.needs', writerSystemId: 'character-engine',
            apply: () => { mutatorCalls++; },
          }],
        }, registry());
        assertEqual(result.ok, false);
        assert(result.errorDetails.some(d => d.code === 'WRITE_SET_MISMATCH'),
          'kode WRITE_SET_MISMATCH, dapat: ' + JSON.stringify(result.errorDetails));
        assertEqual(mutatorCalls, 0);
        assertEqual(w.revision, 0);
      },
    },
    {
      name: 'Koreksi A5: writer palsu/tidak terdaftar → SYSTEM_UNKNOWN; declaredWriteSet duplikat → WRITE_SET_MISMATCH; domain terdeklarasi tanpa patch → WRITE_SET_MISMATCH',
      run() {
        const w = new WorldManager({ worldId: 'koreksi-a-village', seed: 15 });
        const ghost = w.dispatchPlan({
          context: ctx({ declaredWriteSet: ['world.time'], writeAuthorities: { 'world.time': 'ghost-system' } }),
          eventDrafts: [],
          patches: [{ domainId: 'world.time', writerSystemId: 'ghost-system', apply: () => {} }],
        }, registry());
        assertEqual(ghost.ok, false);
        assert(ghost.errorDetails.some(d => d.code === 'SYSTEM_UNKNOWN'),
          'kode SYSTEM_UNKNOWN, dapat: ' + JSON.stringify(ghost.errorDetails));
        const dup = w.dispatchPlan({
          context: ctx({ declaredWriteSet: ['world.time', 'world.time'], writeAuthorities: { 'world.time': 'world-core' } }),
          eventDrafts: [],
          patches: [{ domainId: 'world.time', apply: () => {} }],
        }, registry());
        assertEqual(dup.ok, false);
        assert(dup.errorDetails.some(d => d.code === 'WRITE_SET_MISMATCH'),
          'duplikat harus WRITE_SET_MISMATCH, dapat: ' + JSON.stringify(dup.errorDetails));
        const noPatch = w.dispatchPlan({
          context: ctx({
            declaredWriteSet: ['world.time', 'character.needs'],
            writeAuthorities: { 'world.time': 'world-core', 'character.needs': 'character-engine' },
          }),
          eventDrafts: [],
          patches: [{ domainId: 'world.time', apply: () => {} }],
        }, registry());
        assertEqual(noPatch.ok, false);
        assert(noPatch.errorDetails.some(d => d.code === 'WRITE_SET_MISMATCH'),
          'domain tanpa patch harus WRITE_SET_MISMATCH, dapat: ' + JSON.stringify(noPatch.errorDetails));
        assertEqual(w.revision, 0);
      },
    },
    {
      name: 'Koreksi A6: jalur legacy dispatchNew tanpa otoritas ditolak WRITE_AUTHORITY_MISSING sebelum mutator; writer salah untuk event terdaftar → WRITE_AUTHORITY_MISMATCH',
      run() {
        const w = new WorldManager({ worldId: 'koreksi-a-village', seed: 16 });
        const hashBefore = w.hash();
        let mutatorCalls = 0;
        const noMeta = w.dispatchNew({ type: 'TEST_KOREKSI_EVENT' }, () => { mutatorCalls++; });
        assertEqual(noMeta.ok, false);
        assert(noMeta.errorDetails.some(d => d.code === 'WRITE_AUTHORITY_MISSING'),
          'kode WRITE_AUTHORITY_MISSING, dapat: ' + JSON.stringify(noMeta.errorDetails));
        assertEqual(mutatorCalls, 0, 'mutator legacy tidak boleh berjalan tanpa otoritas');
        const wrongWriter = w.dispatchNew(
          { type: 'ACCOUNT_CREATED', writerSystemId: 'world-core', writeDomains: ['economy.accounts'], payload: {} },
          () => { mutatorCalls++; },
        );
        assertEqual(wrongWriter.ok, false);
        assert(wrongWriter.errorDetails.some(d => d.code === 'WRITE_AUTHORITY_MISMATCH'),
          'kode WRITE_AUTHORITY_MISMATCH, dapat: ' + JSON.stringify(wrongWriter.errorDetails));
        assertEqual(mutatorCalls, 0);
        assertEqual(w.hash(), hashBefore);
      },
    },
    {
      name: 'Koreksi A7: SystemReadView menegakkan reads — domain tak terdeklarasi ditolak, hasil beku & terisolasi dari state aktif',
      run() {
        const w = new WorldManager({ worldId: 'koreksi-a-village', seed: 17 });
        const reg = registry();
        const view = createSystemReadView({ systemId: 'character-engine', state: w.getState(), registry: reg });
        const slice = view.read('character.needs');
        assert(Object.isFrozen(slice), 'hasil read wajib beku');
        assertThrows(() => { slice.lifeStates = []; }, null, 'mengubah hasil read beku harus gagal');
        const err = assertThrows(
          () => view.read('economy.accounts'),
          'SYSTEM_READ_NOT_DECLARED',
          'domain di luar manifest.reads harus ditolak',
        );
        assertEqual(err.code, 'SYSTEM_READ_NOT_DECLARED');
        // Handler runtime yang mencoba membaca domain tak terdeklarasi:
        // seluruh segmen gagal dan state tidak berubah. (Tahap G:
        // psychology-engine kini mendeklarasikan character.needs secara
        // sah untuk layanan termigrasinya — domain uji diganti ke
        // spatial.maps yang tetap tak terdeklarasi; intent sama.)
        const w2 = new WorldManager({ worldId: 'koreksi-a-village', seed: 18 });
        const badHandler = {
          systemId: 'psychology-engine',
          cadence: { periodTicks: 60 },
          executeProposal(readView) {
            readView.read('spatial.maps');
            return { patches: [], events: [] };
          },
        };
        const rt = createWorldRuntime({ manager: w2, handlers: [badHandler] });
        const res = rt.advanceWorld({ minutes: 60, cause: 'ADMIN_ADVANCE', idempotencyKey: 'koreksi-a7-adv' });
        assertEqual(res.ok, false);
        assertEqual(res.error.code, 'SYSTEM_READ_NOT_DECLARED');
        assertEqual(w2.getState().currentTime.tick, 0, 'segmen gagal tidak memajukan waktu');
        assertEqual(w2.revision, 0);
      },
    },
    {
      name: 'Koreksi A8: actor koordinator bukan jalan pintas — world-orchestrator tanpa writeAuthorities ditolak menulis world.time sebagai actor',
      run() {
        const w = new WorldManager({ worldId: 'koreksi-a-village', seed: 19 });
        let mutatorCalls = 0;
        const result = w.dispatchPlan({
          context: ctx({ actorSystemId: 'world-orchestrator', declaredWriteSet: ['world.time'] }),
          eventDrafts: [],
          patches: [{ domainId: 'world.time', apply: () => { mutatorCalls++; } }],
        }, registry());
        assertEqual(result.ok, false);
        assert(result.errorDetails.some(d => d.code === 'SYSTEM_WRITE_NOT_OWNED'),
          'actor tanpa otoritas writer harus SYSTEM_WRITE_NOT_OWNED, dapat: ' + JSON.stringify(result.errorDetails));
        assertEqual(mutatorCalls, 0);
      },
    },
  ];
}
