// M0.1.1 §3.6 — Snapshot and Restore Integrity acceptance tests.
import { WorldManager, ENGINE_VERSION } from '../core/world-manager.js';
import { computeHash } from '../shared/utilities/hash.js';
import { stableStringify } from '../shared/utilities/stable-stringify.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function roundTrip(snapshot) {
  return JSON.parse(JSON.stringify(snapshot));
}

export function getSnapshotIntegrityTests() {
  return [
    {
      name: 'snapshot valid memuat metadata schemaVersion + engineVersion + checksum',
      run() {
        const m = new WorldManager({ seed: 31 });
        m.advanceMinutes(45);
        const snap = m.snapshot();
        assertEqual(snap.schemaVersion, 1);
        assertEqual(snap.version, 1);
        assertEqual(snap.engineVersion, ENGINE_VERSION);
        assertEqual(snap.savedAtTick, 45);
        assertEqual(typeof snap.stateHash, 'string');
        assertEqual(snap.stateHash.length, 16);
      },
    },
    {
      name: 'loadSnapshot mengembalikan state persis ke titik snapshot diambil',
      run() {
        const m = new WorldManager({ seed: 31 });
        m.advanceMinutes(45);
        const stateAtSnap = m.getState();
        const snap = roundTrip(m.snapshot());
        m.advanceDays(2);
        m.loadSnapshot(snap);
        assertDeepEqual(m.getState(), stateAtSnap);
        assertEqual(stableStringify(m.getState()), stableStringify(snap.state));
      },
    },
    {
      name: 'RNG state setelah restore melanjutkan stream yang identik',
      run() {
        const m = new WorldManager({ seed: 314 });
        m.rng.nextFloat(); m.rng.nextFloat();
        const snap = roundTrip(m.snapshot());
        const expected = m.rng.nextFloat();
        const restored = WorldManager.restore(snap);
        assertEqual(restored.rng.nextFloat(), expected);
        assertDeepEqual(restored.rng.getState(), m.rng.getState());
      },
    },
    {
      name: 'checksum salah → restore ditolak',
      run() {
        const m = new WorldManager({ seed: 31 });
        m.advanceMinutes(10);
        const snap = roundTrip(m.snapshot());
        snap.state.currentTime.minute = 59;
        assertThrows(() => WorldManager.restore(snap), 'checksum');
      },
    },
    {
      name: 'worldId snapshot berbeda dengan state → restore ditolak',
      run() {
        const m = new WorldManager({ seed: 31 });
        const snap = roundTrip(m.snapshot());
        snap.worldId = 'dunia-lain';
        assertThrows(() => WorldManager.restore(snap), 'worldId');
      },
    },
    {
      name: 'schema version tidak didukung → restore ditolak',
      run() {
        const m = new WorldManager({ seed: 31 });
        const snap = roundTrip(m.snapshot());
        snap.schemaVersion = 999;
        snap.version = 999;
        assertThrows(() => WorldManager.restore(snap), 'schema version');
      },
    },
    {
      name: 'rngState rusak → restore ditolak',
      run() {
        const m = new WorldManager({ seed: 31 });
        const snap = roundTrip(m.snapshot());
        snap.rngState = { seed: 31, state: 'bukan-angka', calls: 0 };
        assertThrows(() => WorldManager.restore(snap), 'rngState');
      },
    },
    {
      name: 'state rusak dengan checksum yang dipalsukan valid → tetap ditolak invariant',
      run() {
        const m = new WorldManager({ seed: 31 });
        m.advanceMinutes(5);
        const snap = roundTrip(m.snapshot());
        delete snap.state.locations;
        snap.stateHash = computeHash(snap.state); // checksum valid, invariant tidak
        assertThrows(() => WorldManager.restore(snap), 'locations');
      },
    },
    {
      name: 'snapshot tidak berubah ketika state aktif berubah (dan sebaliknya)',
      run() {
        const m = new WorldManager({ seed: 31 });
        m.advanceMinutes(60);
        const snap = m.snapshot();
        assertEqual(snap.state.currentTime.tick, 60);
        m.advanceDays(1);
        assertEqual(snap.state.currentTime.tick, 60);
        snap.state.currentTime.tick = 999999;
        assertEqual(m.getState().currentTime.tick, 60 + 1440);
      },
    },
    {
      name: 'restore gagal TIDAK mengubah state aktif (loadSnapshot atomik)',
      run() {
        const m = new WorldManager({ seed: 31 });
        m.advanceMinutes(20);
        const before = m.hash();
        const bad = roundTrip(m.snapshot());
        bad.stateHash = '0000000000000000';
        assertThrows(() => m.loadSnapshot(bad), 'checksum');
        assertEqual(m.hash(), before);
      },
    },
    {
      name: 'snapshot lama M0.1.0 (tanpa schemaVersion/engineVersion) tetap bisa dimuat',
      run() {
        const m = new WorldManager({ seed: 31 });
        m.advanceMinutes(15);
        const legacy = roundTrip(m.snapshot());
        delete legacy.schemaVersion;
        delete legacy.engineVersion;
        const restored = WorldManager.restore(legacy);
        assertEqual(restored.hash(), m.hash());
        assertDeepEqual(restored.getState(), m.getState());
      },
    },
    {
      name: 'state sama → checksum sama; data berubah → checksum berubah',
      run() {
        const m = new WorldManager({ seed: 31 });
        const a = m.snapshot();
        const b = m.snapshot();
        assertEqual(a.stateHash, b.stateHash);
        m.advanceMinutes(1);
        const c = m.snapshot();
        assert(a.stateHash !== c.stateHash, 'checksum harus berubah setelah state berubah');
      },
    },
  ];
}
