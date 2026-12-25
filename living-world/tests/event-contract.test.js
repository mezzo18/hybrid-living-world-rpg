// M0.1.2 Fase B — Strict Event Contract acceptance tests.
// Inti perubahan dari M0.1.1: field hadir-tapi-salah-tipe DITOLAK eksplisit,
// tidak lagi diam-diam diganti default. Hanya field opsional yang absen
// (effects, cause.eventIds) yang mendapat default.
import { WorldManager } from '../core/world-manager.js';
import { assert, assertDeepEqual, assertEqual } from './assert.js';

function baseEvent(manager, overrides = {}) {
  return {
    id: 'evt_contract_001',
    worldId: manager.worldId,
    type: 'TEST_EVENT',
    timestamp: manager.getState().currentTime,
    targetIds: [],
    cause: { type: 'TEST', eventIds: [] },
    payload: {},
    effects: [],
    ...overrides,
  };
}

function rejected(manager, event, messagePart) {
  const before = manager.hash();
  const res = manager.dispatch(event);
  assert(!res.ok, 'event harus ditolak');
  if (messagePart) {
    assert(res.errors.join(' ').includes(messagePart), 'error harus menyebut "' + messagePart + '": ' + res.errors.join('; '));
  }
  assertEqual(manager.hash(), before, 'state tidak boleh berubah setelah penolakan');
  assertEqual(manager.getState().eventLog.length, 0);
  return res;
}

export function getEventContractTests() {
  return [
    {
      name: 'payload salah tipe (string) DITOLAK, bukan diam-diam menjadi {}',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        rejected(m, baseEvent(m, { payload: 'bukan-objek' }), 'payload');
      },
    },
    {
      name: 'payload absen DITOLAK (field wajib, bukan default)',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        const ev = baseEvent(m);
        delete ev.payload;
        rejected(m, ev, 'payload wajib');
      },
    },
    {
      name: 'targetIds salah tipe (string) DITOLAK, bukan diam-diam menjadi []',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        rejected(m, baseEvent(m, { targetIds: 'bukan-array' }), 'targetIds');
      },
    },
    {
      name: 'targetIds absen DITOLAK (field wajib)',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        const ev = baseEvent(m);
        delete ev.targetIds;
        rejected(m, ev, 'targetIds wajib');
      },
    },
    {
      name: 'effects hadir tapi salah tipe (objek) DITOLAK, bukan diam-diam menjadi []',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        rejected(m, baseEvent(m, { effects: {} }), 'effects');
      },
    },
    {
      name: 'effects absen SAH dan mendapat default [] (field opsional)',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        const ev = baseEvent(m);
        delete ev.effects;
        const res = m.dispatch(ev);
        assert(res.ok, 'event tanpa effects harus diterima: ' + JSON.stringify(res.errors));
        assertDeepEqual(res.event.effects, []);
        assertDeepEqual(m.getState().eventLog[0].effects, []);
      },
    },
    {
      name: 'cause.eventIds berisi angka DITOLAK (harus string[])',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        rejected(m, baseEvent(m, { cause: { type: 'TEST', eventIds: [123] } }), 'cause.eventIds');
      },
    },
    {
      name: 'cause.eventIds absen SAH dan mendapat default [] (field opsional)',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        const res = m.dispatch(baseEvent(m, { cause: { type: 'TEST' } }));
        assert(res.ok, 'cause tanpa eventIds harus diterima: ' + JSON.stringify(res.errors));
        assertDeepEqual(res.event.cause.eventIds, []);
      },
    },
    {
      name: 'cause absen DITOLAK (cause.type field wajib)',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        const ev = baseEvent(m);
        delete ev.cause;
        rejected(m, ev, 'cause.type');
      },
    },
    {
      name: 'actorId kosong / bukan string DITOLAK bila tersedia',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        rejected(m, baseEvent(m, { actorId: '' }), 'actorId');
        const m2 = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        rejected(m2, baseEvent(m2, { actorId: 123 }), 'actorId');
      },
    },
    {
      name: 'seed bukan string DITOLAK bila tersedia',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        rejected(m, baseEvent(m, { seed: 123 }), 'seed');
      },
    },
    {
      name: 'effects entri tidak valid DITOLAK (system kosong / description bukan string / entri bukan objek)',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        rejected(m, baseEvent(m, { effects: [{ system: '', description: 'x' }] }), 'effects[0].system');
        const m2 = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        rejected(m2, baseEvent(m2, { effects: [{ system: 'sys', description: 42 }] }), 'effects[0].description');
        const m3 = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        rejected(m3, baseEvent(m3, { effects: ['bukan-objek'] }), 'effects[0]');
      },
    },
    {
      name: 'kebijakan cause: self-reference dan duplikat di cause.eventIds DITOLAK',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        rejected(m, baseEvent(m, { cause: { type: 'TEST', eventIds: ['evt_contract_001'] } }), 'sendiri');
        const m2 = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        rejected(m2, baseEvent(m2, { cause: { type: 'TEST', eventIds: ['evt_a', 'evt_a'] } }), 'duplikat');
      },
    },
    {
      name: 'kebijakan cause: referensi eksternal (belum ada di log) SAH; event akar tanpa referensi SAH',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        const res = m.dispatch(baseEvent(m, { cause: { type: 'TEST', eventIds: ['evt_eksternal_999'] } }));
        assert(res.ok, 'referensi informasional ke event eksternal harus sah: ' + JSON.stringify(res.errors));
        const m2 = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        const root = m2.dispatch(baseEvent(m2, { cause: { type: 'SYSTEM', eventIds: [] } }));
        assert(root.ok, 'event akar harus sah');
      },
    },
    {
      name: 'kompatibilitas: event valid gaya lama (lengkap, bertipe benar) tetap diterima utuh',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        const ev = baseEvent(m, {
          actorId: 'npc-001',
          seed: 'label-seed',
          targetIds: ['loc-1'],
          payload: { nested: { angka: 3, daftar: [true, null, 'teks'] } },
          effects: [{ system: 'world-core', description: 'uji' }],
          cause: { type: 'TEST', eventIds: [], description: 'akar' },
        });
        const res = m.dispatch(ev);
        assert(res.ok, 'event valid lama harus diterima: ' + JSON.stringify(res.errors));
        assertDeepEqual(m.getState().eventLog[0].payload, ev.payload);
      },
    },
  ];
}
