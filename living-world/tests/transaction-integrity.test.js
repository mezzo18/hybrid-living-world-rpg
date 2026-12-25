// M0.1.1 §2.8 — Transaction Integrity acceptance tests.
import { WorldManager } from '../core/world-manager.js';
import { SeededRNG } from '../core/seeded-rng.js';
import { assert, assertDeepEqual, assertEqual } from './assert.js';

function manualEvent(manager, overrides = {}) {
  return {
    id: overrides.id ?? 'evt_manual_tx',
    worldId: overrides.worldId ?? manager.worldId,
    type: overrides.type ?? 'TEST_EVENT',
    timestamp: overrides.timestamp ?? manager.getState().currentTime,
    targetIds: [],
    cause: { type: 'TEST', eventIds: [] },
    payload: overrides.payload ?? {},
    effects: [],
  };
}

export function getTransactionIntegrityTests() {
  return [
    {
      name: 'draft tidak valid (tick negatif) → rollback, state & hash utuh, event tidak tercatat',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 21 });
        const before = m.hash();
        const res = m.dispatchNew({ type: 'BREAK_TICK' }, draft => {
          draft.currentTime = { year: 1, month: 1, day: 1, hour: 0, minute: 0, tick: -1 };
        });
        assert(!res.ok, 'transaksi harus gagal');
        assert(res.errors.join(' ').includes('tidak valid'), 'error harus menyebut tidak valid: ' + res.errors.join('; '));
        assertEqual(res.errorDetails[0].code, 'STATE_INVALID');
        assertEqual(m.hash(), before);
        assertEqual(m.getState().eventLog.length, 0);
      },
    },
    {
      name: 'draft tidak valid (locations bukan array) → rollback',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 21 });
        const before = m.hash();
        const res = m.dispatchNew({ type: 'BREAK_ARRAY' }, draft => { draft.locations = {}; });
        assert(!res.ok);
        assert(res.errors.join(' ').includes('locations harus berupa array'), 'error: ' + res.errors.join('; '));
        assertEqual(m.hash(), before);
      },
    },
    {
      name: 'draft tidak valid (angka non-finite) → rollback',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 21 });
        const before = m.hash();
        const res = m.dispatchNew({ type: 'BREAK_NUMBER' }, draft => {
          draft.activeEvents.push({ id: 'x', value: NaN });
        });
        assert(!res.ok);
        assert(res.errors.join(' ').includes('tidak finite'), 'error: ' + res.errors.join('; '));
        assertEqual(m.hash(), before);
        assertDeepEqual(m.getState().activeEvents, []);
      },
    },
    {
      name: 'event invalid → ditolak dan TIDAK diterbitkan ke subscriber',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 21 });
        let published = 0;
        m.bus.subscribe('*', () => { published++; });
        const res = m.dispatch(manualEvent(m, { type: '' }));
        assert(!res.ok);
        assertEqual(published, 0);
        assertEqual(m.getState().eventLog.length, 0);
      },
    },
    {
      name: 'event hanya diterbitkan setelah commit berhasil',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 21 });
        const seen = [];
        m.bus.subscribe('TIME_ADVANCED', ev => seen.push(ev.id));
        m.dispatch(manualEvent(m, { worldId: 'dunia-lain' })); // gagal
        assertDeepEqual(seen, []);
        const ok = m.advanceMinutes(10);
        assert(ok.ok);
        assertDeepEqual(seen, ['evt_000001']);
      },
    },
    {
      name: 'nested transaction ditolak eksplisit; transaksi luar tetap commit bersih',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 21 });
        let inner = null;
        const outer = m.dispatchNew({ type: 'OUTER' }, () => {
          inner = m.dispatchNew({ type: 'INNER' });
        });
        assert(inner && !inner.ok, 'transaksi dalam harus ditolak');
        assert(inner.errors.join(' ').includes('bersarang'), 'error nested: ' + inner.errors.join('; '));
        assertEqual(inner.errorDetails[0].code, 'NESTED_TRANSACTION');
        assert(outer.ok, 'transaksi luar harus tetap sukses: ' + JSON.stringify(outer.errors));
        assertDeepEqual(m.getState().eventLog.map(e => e.type), ['OUTER']);
      },
    },
    {
      name: 'RNG pulih setelah transaksi gagal (stream berikutnya tidak bergeser)',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 99 });
        m.rng.nextFloat(); m.rng.nextFloat();
        const res = m.dispatchNew({ type: 'DRAW_FAIL' }, () => {
          m.rng.nextFloat(); m.rng.nextFloat(); m.rng.nextFloat();
          throw new Error('sengaja gagal');
        });
        assert(!res.ok);
        const actualNext = m.rng.nextFloat();
        const reference = new SeededRNG(99);
        reference.nextFloat(); reference.nextFloat();
        assertEqual(actualNext, reference.nextFloat());
      },
    },
    {
      name: 'RNG tetap maju setelah transaksi berhasil',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 7 });
        const res = m.dispatchNew({ type: 'DRAW_OK' }, () => { m.rng.nextFloat(); });
        assert(res.ok);
        const actualNext = m.rng.nextFloat();
        const reference = new SeededRNG(7);
        reference.nextFloat();
        assertEqual(actualNext, reference.nextFloat());
        assertEqual(m.rng.getState().calls, reference.getState().calls);
      },
    },
    {
      name: 'error subscriber TIDAK me-rollback transaksi yang sudah committed',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 21 });
        m.bus.subscribe('TIME_ADVANCED', () => { throw new Error('subscriber boom'); });
        const res = m.advanceMinutes(30);
        assert(res.ok, 'commit harus sukses meski subscriber gagal');
        assertEqual(m.revision, 1);
        assertEqual(m.getState().eventLog.length, 1);
        assertEqual(m.bus.errors.length, 1);
        assert(m.bus.errors[0].message.includes('subscriber boom'));
      },
    },
    {
      name: 'transaksi berikutnya tetap berjalan setelah transaksi gagal',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 21 });
        const failed = m.dispatchNew({ type: 'FAIL' }, () => { throw new Error('gagal pertama'); });
        assert(!failed.ok);
        const ok = m.advanceMinutes(15);
        assert(ok.ok);
        assertEqual(m.getState().currentTime.tick, 15);
        assertEqual(m.revision, 1);
      },
    },
    {
      name: 'idempotensi: event ID yang sama ditolak, tidak diterapkan dua kali',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 21 });
        const ev = manualEvent(m);
        const first = m.dispatch(ev);
        assert(first.ok);
        const hashAfterFirst = m.hash();
        const second = m.dispatch(ev);
        assert(!second.ok);
        assert(second.errors.join(' ').includes('duplikat'));
        assertEqual(m.hash(), hashAfterFirst);
        assertEqual(m.getState().eventLog.length, 1);
        assertEqual(m.revision, 1);
      },
    },
  ];
}
