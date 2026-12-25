// Suite Tahap G-A/C — jalur command resmi & read barrier:
// dispatchSystemCommand menegakkan actor, deklarasi reads/writes,
// otoritas writer, optimistic concurrency, dan idempotency; penyebab
// kesalahan programmer dilempar sebagai error berkode, konflik
// revision/idempotency dikembalikan sebagai hasil gagal TANPA commit;
// createManagerReadView membekukan slice dan menolak domain tak
// terdeklarasi; jalur compatibility lama tetap berjalan di fixture
// tanpa registry tetapi tidak dapat melewati barrier manager produksi.
import { WorldManager } from '../core/world-manager.js';
import { createSystemRegistry } from '../core/system-registry.js';
import { createManagerReadView } from '../core/system-read-view.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { computeHash } from '../shared/utilities/hash.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { generatePopulation } from '../character/character-simulation.js';
import { createAccount } from '../economy/ledger.js';
import { assert, assertEqual, assertThrows } from './assert.js';

const CURRENCIES = [
  { currencyId: 'coin', minorUnitScale: 100, maxBalance: 1000000 },
  { currencyId: 'gem', minorUnitScale: 1, maxBalance: 1000 },
];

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

function registryWithoutEconomyReads() {
  return createSystemRegistry({
    domainOwners: {},
    manifests: [
      manifest({
        systemId: 'world-core', owns: ['world.time', 'world.locations'], reads: ['world.time'],
        publishes: ['TIME_ADVANCED'], replayModes: { TIME_ADVANCED: 'state-reducer' },
      }),
      manifest({ systemId: 'economy-engine', owns: ['economy.accounts'], reads: [] }),
    ],
  });
}

function stateHash(manager) {
  return computeHash(manager.getState());
}

function timeCommand(manager, minutes, overrides = {}) {
  const state = manager.getState();
  const to = manager.clock.advance(state.currentTime, minutes);
  return {
    systemId: 'world-core',
    reads: ['world.time'],
    // TIME_ADVANCED sengaja di luar peta otoritas (wajib meta eksplisit
    // per situs — keputusan Tahap A); jalur resmi menyatakannya lewat
    // writes eksplisit yang dimiliki actor.
    writes: ['world.time'],
    event: {
      type: 'TIME_ADVANCED',
      timestamp: to,
      payload: { minutes, fromTime: canonicalClone(state.currentTime), toTime: canonicalClone(to) },
      effects: [{ system: 'world-core', description: 'Uji batas Tahap G: ' + minutes + ' menit' }],
    },
    mutator: draft => { draft.currentTime = canonicalClone(to); },
    ...overrides,
  };
}

export function getSystemBoundaryTests() {
  return [
    {
      name: 'Tahap G-A1: command valid (TIME_ADVANCED oleh world-core, writes eksplisit milik actor) commit tepat satu event',
      run() {
        const m = new WorldManager({ worldId: 'tahap-g-boundary', seed: 101 });
        const before = m.getState();
        const result = dispatchSystemCommand(m, timeCommand(m, 15));
        assertEqual(result.ok, true, JSON.stringify(result.errors));
        assertEqual(result.event.type, 'TIME_ADVANCED');
        assertEqual(m.getState().currentTime.tick, before.currentTime.tick + 15);
        assertEqual(m.getState().eventLog.length, before.eventLog.length + 1);
        assertEqual(m.getState().revision, before.revision + 1);
      },
    },
    {
      name: 'Tahap G-A2: event di luar peta otoritas dengan writes eksplisit milik actor berhak commit',
      run() {
        const m = new WorldManager({ worldId: 'tahap-g-boundary', seed: 102 });
        const result = dispatchSystemCommand(m, {
          systemId: 'economy-engine',
          reads: ['economy.accounts'],
          writes: ['economy.accounts'],
          event: { type: 'ECONOMY_BOUNDARY_MARKER', payload: { note: 'uji' }, effects: [{ system: 'economy-engine', description: 'marker uji Tahap G' }] },
          mutator: draft => { draft.ledgerAccounts = draft.ledgerAccounts ?? []; },
        });
        assertEqual(result.ok, true, JSON.stringify(result.errors));
        assertEqual(result.event.type, 'ECONOMY_BOUNDARY_MARKER');
      },
    },
    {
      name: 'Tahap G-A3: actor bukan writer terdaftar event terpetakan (SCHEDULED_TASK_SCHEDULED milik world-orchestrator) → WRITE_AUTHORITY_MISMATCH, mutator tak berjalan, tanpa commit',
      run() {
        const m = new WorldManager({ worldId: 'tahap-g-boundary', seed: 103 });
        const hashBefore = stateHash(m);
        let mutated = false;
        assertThrows(() => dispatchSystemCommand(m, {
          systemId: 'economy-engine',
          reads: ['economy.accounts'],
          event: { type: 'SCHEDULED_TASK_SCHEDULED', payload: {}, effects: [{ system: 'economy-engine', description: 'coba actor salah' }] },
          mutator: () => { mutated = true; },
        }), 'WRITE_AUTHORITY_MISMATCH', 'actor salah harus ditolak');
        assertEqual(mutated, false, 'mutator tidak boleh berjalan');
        assertEqual(stateHash(m), hashBefore, 'state tidak berubah');
      },
    },
    {
      name: 'Tahap G-A4: writes domain milik sistem lain → SYSTEM_WRITE_NOT_OWNED; writes kosong pada event tak terpetakan → WRITE_AUTHORITY_MISSING',
      run() {
        const m = new WorldManager({ worldId: 'tahap-g-boundary', seed: 104 });
        const base = {
          systemId: 'economy-engine', reads: ['economy.accounts'],
          event: { type: 'ECONOMY_BOUNDARY_MARKER', payload: {}, effects: [{ system: 'economy-engine', description: 'uji' }] },
          mutator: draft => { draft.ledgerAccounts = draft.ledgerAccounts ?? []; },
        };
        assertThrows(() => dispatchSystemCommand(m, { ...base, writes: ['spatial.maps'] }), 'SYSTEM_WRITE_NOT_OWNED', 'tulis domain orang lain harus ditolak');
        assertThrows(() => dispatchSystemCommand(m, { ...base, writes: [] }), 'WRITE_AUTHORITY_MISSING', 'writes wajib dinyatakan eksplisit');
        assertThrows(() => dispatchSystemCommand(m, { ...base, systemId: 'sistem-hantu' }), 'SYSTEM_UNKNOWN', 'sistem tak terdaftar harus ditolak');
      },
    },
    {
      name: 'Tahap G-A5: reads tak terdeklarasi pada command → SYSTEM_READ_NOT_DECLARED sebelum commit apa pun',
      run() {
        const m = new WorldManager({ worldId: 'tahap-g-boundary', seed: 105 });
        const hashBefore = stateHash(m);
        const cmd = timeCommand(m, 5, { reads: ['economy.accounts'] });
        assertThrows(() => dispatchSystemCommand(m, cmd), 'SYSTEM_READ_NOT_DECLARED', 'read tak terdeklarasi harus ditolak');
        assertEqual(stateHash(m), hashBefore);
      },
    },
    {
      name: 'Tahap G-A6: expectedRevision basi → hasil gagal EXPECTED_REVISION_MISMATCH tanpa event/commit parsial',
      run() {
        const m = new WorldManager({ worldId: 'tahap-g-boundary', seed: 106 });
        const hashBefore = stateHash(m);
        const logBefore = m.getState().eventLog.length;
        const cmd = timeCommand(m, 5, { expectedRevision: m.getState().revision + 7 });
        const result = dispatchSystemCommand(m, cmd);
        assertEqual(result.ok, false);
        assert(result.errors[0].includes('EXPECTED_REVISION_MISMATCH'), result.errors[0]);
        assertEqual(result.event, null);
        assertEqual(stateHash(m), hashBefore, 'tanpa commit parsial');
        assertEqual(m.getState().eventLog.length, logBefore, 'tidak ada event sukses palsu');
      },
    },
    {
      name: 'Tahap G-A7: idempotencyKey sama+request sama → duplicate tanpa event kedua; key sama+request beda → IDEMPOTENCY_KEY_CONFLICT',
      run() {
        const m = new WorldManager({ worldId: 'tahap-g-boundary', seed: 107 });
        const cmd = timeCommand(m, 10, { idempotencyKey: 'tahap-g-idem-1' });
        const first = dispatchSystemCommand(m, cmd);
        assertEqual(first.ok, true, JSON.stringify(first.errors));
        const logAfterFirst = m.getState().eventLog.length;
        const second = dispatchSystemCommand(m, cmd);
        assertEqual(second.ok, true);
        assertEqual(second.duplicate, true, 'retry identik harus ditandai duplicate');
        assertEqual(second.event.id, first.event.id, 'event yang sama, bukan event baru');
        assertEqual(m.getState().eventLog.length, logAfterFirst, 'tidak ada event kedua');
        const conflict = dispatchSystemCommand(m, timeCommand(m, 20, { idempotencyKey: 'tahap-g-idem-1' }));
        assertEqual(conflict.ok, false);
        assert(conflict.errors[0].includes('IDEMPOTENCY_KEY_CONFLICT'), conflict.errors[0]);
        assertEqual(m.getState().eventLog.length, logAfterFirst, 'konflik tidak commit');
      },
    },
    {
      name: 'Tahap G-A8: manager tanpa registry → SYSTEM_REGISTRY_MISSING; tapi jalur compatibility lama (generatePopulation+advanceMinutes) tetap jalan di fixture',
      run() {
        const fixture = new WorldManager({ worldId: 'tahap-g-fixture', seed: 108, allowNoRegistryFixture: true });
        assertThrows(() => dispatchSystemCommand(fixture, timeCommand(fixture, 5)), 'SYSTEM_REGISTRY_MISSING', 'command sistem wajib registry');
        assertThrows(() => createManagerReadView(fixture, 'world-core'), 'SYSTEM_REGISTRY_MISSING', 'read view wajib registry');
        generatePopulation(fixture, 2);
        const adv = fixture.advanceMinutes(30);
        assertEqual(adv.ok, true, 'compatibility advanceMinutes tetap berfungsi');
        assertEqual(fixture.getState().currentTime.tick, 30);
        assertEqual(fixture.getState().characters.length, 2);
      },
    },
    {
      name: 'Tahap G-A9: dispatchNew telanjang event wajib-meta tanpa otoritas tetap ditolak barrier pada manager ber-registry (compatibility tidak bypass)',
      run() {
        const m = new WorldManager({ worldId: 'tahap-g-boundary', seed: 109 });
        const state = m.getState();
        const to = m.clock.advance(state.currentTime, 5);
        const result = m.dispatchNew({
          type: 'TIME_ADVANCED',
          timestamp: to,
          payload: { minutes: 5, fromTime: canonicalClone(state.currentTime), toTime: canonicalClone(to) },
          effects: [{ system: 'world-core', description: 'coba bypass' }],
        }, draft => { draft.currentTime = canonicalClone(to); });
        assertEqual(result.ok, false, 'dispatchNew tanpa writer eksplisit harus ditolak untuk event wajib-meta');
      },
    },
    {
      name: 'Tahap G-C1: read view menolak domain tak terdeklarasi dan membekukan slice (mutasi gagal, state aktif utuh)',
      run() {
        const m = new WorldManager({ worldId: 'tahap-g-boundary', seed: 110 });
        const created = createAccount(m, { ownerRef: 'characters:char-1', currencyId: 'coin', accountType: 'cash', balanceMinor: 100 }, { currencies: CURRENCIES });
        assertEqual(created.ok, true, JSON.stringify(created.errors));
        const { view, revision } = createManagerReadView(m, 'economy-engine');
        assertEqual(revision, m.getState().revision);
        assertThrows(() => view.read('spatial.maps'), 'SYSTEM_READ_NOT_DECLARED', 'domain tak terdeklarasi harus ditolak');
        const slice = view.read('economy.accounts');
        assertEqual(slice.length, 1, 'domain yang diizinkan tetap terbaca');
        assert(Object.isFrozen(slice), 'slice hasil read view wajib beku');
        const hashBefore = stateHash(m);
        let threw = false;
        try { slice.push({ accountId: 'acct_palsu' }); } catch { threw = true; }
        assert(threw || slice.length === 1, 'upaya mutasi slice beku harus gagal');
        try { if (slice[0]) slice[0].balanceMinor = 999999; } catch { /* beku: TypeError dalam strict mode */ }
        assertEqual(stateHash(m), hashBefore, 'state aktif tidak terpengaruh mutasi read view');
        assertEqual(m.getState().ledgerAccounts[0].balanceMinor, 100);
      },
    },
    {
      name: 'Tahap G-C2: layanan nyata (createAccount) pada registry tanpa deklarasi read economy menolak eksplisit',
      run() {
        const m = new WorldManager({ worldId: 'tahap-g-boundary', seed: 111, registry: registryWithoutEconomyReads() });
        assertThrows(
          () => createAccount(m, { ownerRef: 'characters:char-1', currencyId: 'coin', accountType: 'cash', balanceMinor: 5 }, { currencies: CURRENCIES }),
          'SYSTEM_READ_NOT_DECLARED',
          'createAccount tanpa deklarasi read harus gagal eksplisit, bukan diam-diam membaca state penuh',
        );
      },
    },
  ];
}
