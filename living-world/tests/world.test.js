// Tes WorldManager + transaksi + persistence — Blueprint §4.3, §20 Tahap 0:
// buat dunia → maju 60 menit (data lain tetap) → simpan → muat kembali identik.
import { WorldManager } from '../core/world-manager.js';
import { stableStringify } from '../shared/utilities/stable-stringify.js';
import { createMemoryDatabase } from '../persistence/database.js';
import { WorldRepository } from '../persistence/world-repository.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function manualEvent(manager, overrides = {}) {
  const now = manager.getState().currentTime;
  return {
    id: overrides.id ?? 'evt_manual_001',
    worldId: overrides.worldId ?? manager.worldId,
    type: overrides.type ?? 'TEST_EVENT',
    timestamp: overrides.timestamp ?? now,
    targetIds: [],
    cause: { type: 'TEST', eventIds: [] },
    payload: overrides.payload ?? {},
    effects: [],
  };
}

export function getWorldTests() {
  return [
    {
      name: 'dunia baru: kosong, revision 0, waktu epoch, seed tercatat',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, worldId: 'w-test', seed: 42 });
        const s = m.getState();
        assertEqual(s.worldId, 'w-test');
        assertEqual(s.revision, 0);
        assertEqual(s.currentTime.tick, 0);
        assertEqual(s.seed, '42');
        assertDeepEqual(s.locations, []);
        assertDeepEqual(s.characters, []);
        assertDeepEqual(s.eventLog, []);
      },
    },
    {
      name: 'advance 60 menit: waktu +60, revision 1, satu event TIME_ADVANCED, data lain tidak berubah',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 7 });
        const before = m.getState();
        const res = m.advanceMinutes(60);
        assert(res.ok, 'advance harus sukses: ' + JSON.stringify(res.errors));
        const after = m.getState();
        assertEqual(after.currentTime.tick, before.currentTime.tick + 60);
        assertEqual(after.revision, before.revision + 1);
        assertEqual(after.eventLog.length, 1);
        assertEqual(after.eventLog[0].type, 'TIME_ADVANCED');
        assertEqual(after.eventLog[0].payload.minutes, 60);
        assertDeepEqual(after.locations, before.locations);
        assertDeepEqual(after.characters, before.characters);
        assertDeepEqual(after.resources, before.resources);
        assertDeepEqual(after.factions, before.factions);
        assertDeepEqual(after.activeEvents, before.activeEvents);
        assertEqual(after.seed, before.seed);
      },
    },
    {
      name: 'advance 0 menit: sukses tanpa event baru dan tanpa revision baru',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 7 });
        m.advanceMinutes(30);
        const before = m.hash();
        const res = m.advanceMinutes(0);
        assert(res.ok);
        assertEqual(res.event, null);
        assertEqual(m.hash(), before);
        assertEqual(m.getState().eventLog.length, 1);
      },
    },
    {
      name: 'id event deterministik berurutan (evt_000001, evt_000002, ...) tanpa wall-clock',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 7 });
        m.advanceMinutes(10);
        m.advanceMinutes(10);
        m.advanceDays(1);
        const ids = m.getState().eventLog.map(e => e.id);
        assertDeepEqual(ids, ['evt_000001', 'evt_000002', 'evt_000003']);
      },
    },
    {
      name: 'getState mengembalikan salinan defensif (mutasi dari luar tidak mengubah dunia)',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 7 });
        const leaked = m.getState();
        leaked.locations.push({ id: 'hantu', name: 'Tidak sah' });
        leaked.currentTime.tick = 999999;
        assertDeepEqual(m.getState().locations, []);
        assertEqual(m.getState().currentTime.tick, 0);
      },
    },
    {
      name: 'event duplikat ditolak dan state tidak berubah sama sekali',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 7 });
        const first = m.dispatch(manualEvent(m));
        assert(first.ok, 'event pertama harus diterima: ' + JSON.stringify(first.errors));
        const hashBefore = m.hash();
        const dup = m.dispatch(manualEvent(m));
        assert(!dup.ok, 'event duplikat harus ditolak');
        assert(dup.errors.join(' ').includes('duplikat'), 'error harus menyebut duplikat: ' + dup.errors.join('; '));
        assertEqual(m.hash(), hashBefore);
        assertEqual(m.getState().eventLog.length, 1);
      },
    },
    {
      name: 'event dengan worldId asing ditolak, state utuh',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 7 });
        const hashBefore = m.hash();
        const res = m.dispatch(manualEvent(m, { worldId: 'dunia-lain' }));
        assert(!res.ok);
        assert(res.errors.join(' ').includes('worldId'), 'error harus soal worldId: ' + res.errors.join('; '));
        assertEqual(m.hash(), hashBefore);
      },
    },
    {
      name: 'mutator yang melempar error → transaksi rollback (tidak ada efek samping, revision tetap)',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 7 });
        const hashBefore = m.hash();
        const res = m.dispatch(manualEvent(m), draft => {
          draft.locations.push({ id: 'jahat', name: 'Bocor' });
          draft.revision = 999;
          throw new Error('sengaja gagal');
        });
        assert(!res.ok);
        assert(res.errors.join(' ').includes('rollback') || res.errors.join(' ').includes('dibatalkan'));
        assertEqual(m.hash(), hashBefore);
        assertDeepEqual(m.getState().locations, []);
      },
    },
    {
      name: 'event bus menerima event yang ter-commit saja, dan handler menerima clone aman',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 7 });
        const seen = [];
        m.bus.subscribe('TIME_ADVANCED', (event, state) => {
          seen.push(event.id);
          // Mutasi clone dari handler TIDAK boleh membocorkan ke state dunia:
          state.locations.push({ id: 'susupan', name: 'X' });
          event.type = 'DIRUSAK';
        });
        const wildcard = [];
        m.bus.subscribe('*', event => wildcard.push(event.type));
        m.advanceMinutes(15);
        m.dispatch(manualEvent(m, { worldId: 'salah' })); // ditolak → tidak diterbitkan
        assertDeepEqual(seen, ['evt_000001']);
        assertDeepEqual(wildcard, ['TIME_ADVANCED']);
        assertDeepEqual(m.getState().locations, []);
        assertEqual(m.getState().eventLog[0].type, 'TIME_ADVANCED');
      },
    },
    {
      name: 'advanceHours/advanceDays setara advanceMinutes yang sesuai',
      run() {
        const a = new WorldManager({ allowNoRegistryFixture: true, seed: 3 });
        a.advanceHours(2); a.advanceDays(1);
        const b = new WorldManager({ allowNoRegistryFixture: true, seed: 3 });
        b.advanceMinutes(120 + 24 * 60);
        assertDeepEqual(a.getState().currentTime, b.getState().currentTime);
        assertEqual(a.getState().currentTime.tick, 120 + 1440);
      },
    },
    {
      name: 'snapshot → JSON → restore: state & hash identik (tutup–buka kembali, Tahap 0)',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 99, worldId: 'w-snap' });
        m.advanceMinutes(90);
        m.advanceDays(2);
        const snap = JSON.parse(JSON.stringify(m.snapshot()));
        const restored = WorldManager.restore(snap);
        assertDeepEqual(restored.getState(), m.getState());
        assertEqual(restored.hash(), m.hash());
        assertEqual(restored.getState().eventLog.length, 2);
      },
    },
    {
      name: 'snapshot yang dirusak (checksum) ditolak saat restore',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 99 });
        m.advanceMinutes(10);
        const snap = JSON.parse(JSON.stringify(m.snapshot()));
        snap.state.currentTime.minute = 59; // ubah isi tanpa mengubah checksum
        assertThrows(() => WorldManager.restore(snap), 'checksum');
      },
    },
    {
      name: 'repository memori: saveWorld → loadWorld identik; worldId tak dikenal → null',
      async run() {
        const repo = new WorldRepository(createMemoryDatabase());
        assertEqual(await repo.loadWorld('belum-ada'), null);
        assertEqual(await repo.loadSnapshot('belum-ada'), null);
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 5, worldId: 'w-repo' });
        m.advanceHours(3);
        await repo.saveWorld(m);
        assertDeepEqual(await repo.listWorldIds(), ['w-repo']);
        const loaded = await repo.loadWorld('w-repo');
        assert(loaded, 'loadWorld harus menemukan simpanan');
        assertDeepEqual(loaded.getState(), m.getState());
        // Lanjutkan di manager hasil muat: id event berlanjut, tidak tabrakan.
        loaded.advanceMinutes(60);
        assertEqual(loaded.getState().eventLog.length, 2);
      },
    },
    {
      name: 'serialisasi snapshot stabil: JSON.stringify state hasil restore == aslinya',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 11 });
        m.advanceMinutes(45);
        const restored = WorldManager.restore(JSON.parse(JSON.stringify(m.snapshot())));
        assertEqual(stableStringify(restored.getState()), stableStringify(m.getState()));
      },
    },
  ];
}
