// M0.1.1 §4.5 — Persistence Adapter acceptance tests.
// Adapter memori dipakai di sini; ia TIDAK durable (hanya kontrak & perilaku yang diuji).
// Durable yang sesungguhnya adalah adapter kv/IndexedDB — dibuktikan terpisah lewat
// restart halaman di browser (lihat laporan M0.1.1 bagian F).
import { WorldManager, ENGINE_VERSION } from '../core/world-manager.js';
import { createMemoryDatabase } from '../persistence/database.js';
import { WorldRepository } from '../persistence/world-repository.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { assert, assertDeepEqual, assertEqual } from './assert.js';

async function assertRejects(fn, messagePart) {
  try {
    await fn();
  } catch (err) {
    const msg = String((err && err.message) ?? err);
    assert(!messagePart || msg.includes(messagePart), 'pesan error harus memuat "' + messagePart + '", dapat: ' + msg);
    return err;
  }
  throw new Error('harusnya melempar error, tetapi berhasil');
}

/** Database palsu dengan kegagalan terprogram di atas Map bersama. */
function fakeDatabase(store = new Map(), { failGet = false, failSet = false, failSetEventsOnly = false } = {}) {
  return {
    kind: 'fake-test',
    async get(key) {
      if (failGet) throw new Error('db baca gagal');
      return store.has(key) ? canonicalClone(store.get(key)) : undefined;
    },
    async set(key, value) {
      if (failSet) throw new Error('db tulis gagal');
      if (failSetEventsOnly && key.startsWith('events:')) throw new Error('gagal tulis events');
      store.set(key, canonicalClone(value));
      return value;
    },
    async delete(key) { return store.delete(key); },
    async keys() { return [...store.keys()]; },
  };
}

const ev = (id, type = 'TEST_EVENT') => ({ id, type, worldId: 'w-persist' });

export function getPersistenceTests() {
  return [
    {
      name: 'save & load snapshot: data terbaca persis seperti tertulis',
      async run() {
        const repo = new WorldRepository(createMemoryDatabase());
        const m = new WorldManager({ worldId: 'w-persist', seed: 41 });
        m.advanceMinutes(30);
        const snap = m.snapshot();
        await repo.saveSnapshot('w-persist', snap);
        assertDeepEqual(await repo.loadSnapshot('w-persist'), snap);
        const loaded = await repo.loadWorld('w-persist');
        assertEqual(loaded.hash(), m.hash());
      },
    },
    {
      name: 'appendEvents & loadEvents: urutan dan isi terjaga, total bertambah',
      async run() {
        const repo = new WorldRepository(createMemoryDatabase());
        assertDeepEqual(await repo.loadEvents('w-persist'), []);
        assertEqual(await repo.appendEvents('w-persist', [ev('e1'), ev('e2')]), 2);
        assertEqual(await repo.appendEvents('w-persist', [ev('e3')]), 3);
        assertDeepEqual((await repo.loadEvents('w-persist')).map(e => e.id), ['e1', 'e2', 'e3']);
      },
    },
    {
      name: 'loadLatestSnapshot mengembalikan tulisan terakhir; tak dikenal → null',
      async run() {
        const repo = new WorldRepository(createMemoryDatabase());
        assertEqual(await repo.loadLatestSnapshot('w-persist'), null);
        const m = new WorldManager({ worldId: 'w-persist', seed: 41 });
        await repo.saveWorld(m);
        assertEqual((await repo.loadLatestSnapshot('w-persist')).savedAtTick, 0);
        m.advanceMinutes(60);
        await repo.saveWorld(m);
        assertEqual((await repo.loadLatestSnapshot('w-persist')).savedAtTick, 60);
      },
    },
    {
      name: 'getWorldMetadata melaporkan field yang benar; tak dikenal → null',
      async run() {
        const repo = new WorldRepository(createMemoryDatabase());
        assertEqual(await repo.getWorldMetadata('w-persist'), null);
        const m = new WorldManager({ worldId: 'w-persist', seed: 41 });
        m.advanceHours(2);
        await repo.saveWorld(m);
        const meta = await repo.getWorldMetadata('w-persist');
        assertEqual(meta.worldId, 'w-persist');
        assertEqual(meta.exists, true);
        assertEqual(meta.schemaVersion, 1);
        assertEqual(meta.engineVersion, ENGINE_VERSION);
        assertEqual(meta.rulesetVersion, 1);
        assertEqual(meta.savedAtTick, 120);
        assertEqual(meta.revision, 1);
        assertEqual(meta.eventCount, 1);
        assertEqual(typeof meta.stateHash, 'string');
      },
    },
    {
      name: 'adapter gagal menyimpan → error diteruskan (tidak diklaim sukses)',
      async run() {
        const repo = new WorldRepository(fakeDatabase(new Map(), { failSet: true }));
        const m = new WorldManager({ worldId: 'w-persist', seed: 41 });
        await assertRejects(() => repo.saveSnapshot('w-persist', m.snapshot()), 'db tulis gagal');
      },
    },
    {
      name: 'adapter gagal membaca → error diteruskan',
      async run() {
        const repo = new WorldRepository(fakeDatabase(new Map(), { failGet: true }));
        await assertRejects(() => repo.loadSnapshot('w-persist'), 'db baca gagal');
        await assertRejects(() => repo.loadEvents('w-persist'), 'db baca gagal');
      },
    },
    {
      name: 'penyimpanan tidak mengubah object sumber; hasil baca adalah salinan terisolasi',
      async run() {
        const repo = new WorldRepository(createMemoryDatabase());
        const m = new WorldManager({ worldId: 'w-persist', seed: 41 });
        m.advanceMinutes(10);
        const snap = m.snapshot();
        const originalRevision = snap.state.revision;
        await repo.saveSnapshot('w-persist', snap);
        snap.state.worldId = 'diubah-setelah-simpan';
        snap.state.revision = 999;
        const loaded = await repo.loadSnapshot('w-persist');
        assertEqual(loaded.state.worldId, 'w-persist');
        assertEqual(loaded.state.revision, originalRevision);
        loaded.state.revision = 555;
        const reloaded = await repo.loadSnapshot('w-persist');
        assertEqual(reloaded.state.revision, originalRevision);
      },
    },
    {
      name: 'restart adapter (instance baru, storage sama) membaca data yang sama — simulasi memori, BUKAN bukti durable',
      async run() {
        const db = createMemoryDatabase();
        const repo1 = new WorldRepository(db);
        const m = new WorldManager({ worldId: 'w-persist', seed: 41 });
        m.advanceMinutes(25);
        await repo1.saveWorld(m);
        await repo1.appendEvents('w-persist', [ev('persist-1')]);
        const repo2 = new WorldRepository(db); // "proses baru", storage memori yang sama
        const loaded = await repo2.loadWorld('w-persist');
        assertEqual(loaded.hash(), m.hash());
        assertDeepEqual((await repo2.loadEvents('w-persist')).map(e => e.id), ['persist-1']);
      },
    },
    {
      name: 'kegagalan parsial terlihat (bukan disembunyikan) dan append duplikat ditolak',
      async run() {
        const store = new Map();
        const good = new WorldRepository(fakeDatabase(store));
        await good.appendEvents('w-persist', [ev('keep-1')]);
        const failing = new WorldRepository(fakeDatabase(store, { failSetEventsOnly: true }));
        await assertRejects(() => failing.appendEvents('w-persist', [ev('keep-2')]), 'gagal tulis events');
        // Data lama tetap utuh — kegagalan tidak meninggalkan tulisan parsial di store ini.
        assertDeepEqual((await good.loadEvents('w-persist')).map(e => e.id), ['keep-1']);
        await assertRejects(() => good.appendEvents('w-persist', [ev('keep-1')]), 'duplikat');
      },
    },
  ];
}
