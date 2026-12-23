// Database adapter (Blueprint §2 persistence, diadaptasi — lihat SPEC.md).
// Kontrak minimal: get/set/delete/keys dengan nilai JSON-safe.
// Implementasi: memori (tes & fallback) dan folder kv-plugin / IndexedDB (UI).
//
// Tingkatan persistensi — jangan dicampur (M0.1.2, kejujuran dokumentasi):
// 1) Memory persistence: TIDAK durable. Hilang saat proses/halaman berakhir.
//    Hanya untuk tes dan fallback sesaat.
// 2) Shared runtime storage (kv / IndexedDB): durable HANYA di dalam profil
//    browser pengguna ini (bukti: simpan → reload → muat kembali identik),
//    dan tetap tunduk pada kebijakan eviction browser. Bukan server.
// 3) Durable SERVER persistence: TIDAK diklaim dan tidak tersedia untuk engine
//    ini saat ini. Tidak ada database server di belakang generator ini
//    untuk WorldState; klaim semacam itu dilarang oleh SPEC.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';

function assertDatabaseLike(db, label) {
  if (!db || typeof db.get !== 'function' || typeof db.set !== 'function' || typeof db.delete !== 'function') {
    throw new TypeError(label + ': wajib menyediakan get/set/delete');
  }
}

/** Database in-memory. Dipakai tes dan sebagai fallback bila kv belum tersedia. */
export function createMemoryDatabase() {
  const store = new Map();
  return {
    kind: 'memory',
    async get(key) {
      return store.has(key) ? canonicalClone(store.get(key)) : undefined;
    },
    async set(key, value) {
      store.set(key, canonicalClone(value));
      return value;
    },
    async delete(key) {
      return store.delete(key);
    },
    async keys() {
      return [...store.keys()];
    },
    clear() { store.clear(); },
  };
}

/**
 * Database di atas satu folder kv-plugin (root.kv.<folder>).
 * Data hidup di IndexedDB browser pengguna sendiri (per-SKILL kv-plugin).
 */
export function createKvDatabase(folder) {
  assertDatabaseLike(folder, 'createKvDatabase(folder)');
  return {
    kind: 'kv',
    async get(key) {
      const value = await folder.get(key);
      return value === undefined ? undefined : canonicalClone(value);
    },
    async set(key, value) {
      await folder.set(key, canonicalClone(value));
      return value;
    },
    async delete(key) {
      await folder.delete(key);
      return true;
    },
    async keys() {
      return typeof folder.keys === 'function' ? folder.keys() : [];
    },
  };
}
