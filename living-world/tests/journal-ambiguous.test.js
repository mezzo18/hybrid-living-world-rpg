// Suite koreksi audit Pegi Tahap D — B13 two-slot journal & ambiguous
// pointer commit (§6.3): exception tulis pointer diverifikasi dengan
// read-back; hasil operasi selalu mencerminkan kondisi storage yang dapat
// diverifikasi; kondisi tak dapat dipastikan dilaporkan
// POINTER_COMMIT_UNKNOWN (bukan disamarkan); generation safety.
import { WorldManager } from '../core/world-manager.js';
import { generatePopulation } from '../character/character-simulation.js';
import { envelopeFromManager } from '../persistence/snapshot-envelope.js';
import { createTwoSlotJournal } from '../persistence/recovery.js';
import { assert, assertEqual } from './assert.js';

function managerAt(worldId, seed, advance = 30) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 2);
  w.advanceMinutes(advance);
  return w;
}

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

/**
 * Adapter palsu dengan fault injection terprogram pada tulis pointer:
 * mode: normal | fail-before | store-then-throw | wrong-generation |
 *       corrupt-slot | slot-mismatch
 * failPointerGet: get(pointerKey) selalu melempar selama aktif.
 */
function faultAdapter() {
  const store = new Map();
  const flags = { pointerMode: 'normal', failPointerGet: false };
  const adapter = {
    store,
    flags,
    async get(key) {
      if (flags.failPointerGet && flags.pointerWriteAttempted && key.endsWith(':activePointer')) {
        throw new Error('simulasi get pointer gagal');
      }
      const value = store.get(key);
      return value === undefined ? null : clone(value);
    },
    async set(key, value) {
      if (!key.endsWith(':activePointer')) {
        store.set(key, clone(value));
        return;
      }
      const mode = flags.pointerMode;
      flags.pointerWriteAttempted = true;
      if (mode === 'fail-before') {
        throw new Error('simulasi gagal tulis pointer sebelum menyimpan');
      }
      if (mode === 'wrong-generation') {
        const wrong = {
          ...clone(value),
          generation: value.generation + 7,
          slotKey: value.slotKey.replace('slot:' + value.generation, 'slot:' + (value.generation + 7)),
        };
        store.set(key, wrong);
        return;
      }
      store.set(key, clone(value));
      if (mode === 'corrupt-slot') {
        const slot = store.get(value.slotKey);
        if (slot) {
          const corrupted = clone(slot);
          corrupted.state = { ...corrupted.state, worldId: 'dunia-korup' };
          store.set(value.slotKey, corrupted);
        }
      }
      if (mode === 'slot-mismatch') {
        const prevGen = value.generation - 1;
        const prevKey = value.slotKey.replace('slot:' + value.generation, 'slot:' + prevGen);
        const prev = store.get(prevKey);
        if (prev) store.set(value.slotKey, clone(prev));
      }
      if (mode === 'store-then-throw' || mode === 'corrupt-slot' || mode === 'slot-mismatch') {
        throw new Error('simulasi pointer tersimpan lalu error');
      }
    },
  };
  return adapter;
}

async function seededJournal(worldId, seed = 7001) {
  const adapter = faultAdapter();
  const journal = createTwoSlotJournal(adapter);
  const w = managerAt(worldId, seed);
  const env0 = envelopeFromManager(w);
  const saved0 = await journal.saveEnvelope(worldId, env0);
  assertEqual(saved0.ok, true, JSON.stringify(saved0));
  w.advanceMinutes(10);
  const env1 = envelopeFromManager(w);
  return { adapter, journal, w, env0, env1 };
}

export function getJournalAmbiguousTests() {
  return [
    {
      name: 'Koreksi D1: tulis pointer gagal sebelum menyimpan → POINTER_WRITE_FAILED, pointer lama tetap aktif terverifikasi',
      async run() {
        const { adapter, journal, env0, env1 } = await seededJournal('dunia_d1');
        adapter.flags.pointerMode = 'fail-before';
        const res = await journal.saveEnvelope('dunia_d1', env1);
        assertEqual(res.ok, false);
        assertEqual(res.reason, 'POINTER_WRITE_FAILED', JSON.stringify(res));
        assertEqual(res.pointerUnchanged, true);
        const loaded = await journal.loadActiveEnvelope('dunia_d1');
        assertEqual(loaded.ok, true);
        assertEqual(loaded.generation, 0);
        assertEqual(loaded.envelope.envelopeHash, env0.envelopeHash);
      },
    },
    {
      name: 'Koreksi D2: pointer tersimpan lalu adapter melempar → committed terverifikasi (ambiguousCommitRecovered), load aktif = envelope baru',
      async run() {
        const { adapter, journal, env1 } = await seededJournal('dunia_d2');
        adapter.flags.pointerMode = 'store-then-throw';
        const res = await journal.saveEnvelope('dunia_d2', env1);
        assertEqual(res.ok, true, JSON.stringify(res));
        assertEqual(res.ambiguousCommitRecovered, true);
        assertEqual(res.generation, 1);
        const loaded = await journal.loadActiveEnvelope('dunia_d2');
        assertEqual(loaded.ok, true);
        assertEqual(loaded.generation, 1);
        assertEqual(loaded.envelope.envelopeHash, env1.envelopeHash);
      },
    },
    {
      name: 'Koreksi D3: read-back pointer gagal setelah tulis ambigu → POINTER_COMMIT_UNKNOWN (tidak diklaim sukses/perubahan lama)',
      async run() {
        const { adapter, journal, env1 } = await seededJournal('dunia_d3');
        adapter.flags.pointerMode = 'store-then-throw';
        adapter.flags.failPointerGet = true;
        // Reset penanda percobaan tulis dari save benih: kegagalan get hanya
        // aktif SETELAH percobaan tulis pointer pada save ini, sehingga
        // pembacaan pointer awal berhasil dan yang gagal adalah read-back.
        adapter.flags.pointerWriteAttempted = false;
        const res = await journal.saveEnvelope('dunia_d3', env1);
        assertEqual(res.ok, false);
        assertEqual(res.reason, 'POINTER_COMMIT_UNKNOWN', JSON.stringify(res));
      },
    },
    {
      name: 'Koreksi D4: pointer berubah ke generation salah → POINTER_COMMIT_UNKNOWN',
      async run() {
        const { adapter, journal, env1 } = await seededJournal('dunia_d4');
        adapter.flags.pointerMode = 'wrong-generation';
        const res = await journal.saveEnvelope('dunia_d4', env1);
        assertEqual(res.ok, false);
        assertEqual(res.reason, 'POINTER_COMMIT_UNKNOWN', JSON.stringify(res));
      },
    },
    {
      name: 'Koreksi D5: slot baru corrupt setelah pointer berubah → POINTER_COMMIT_UNKNOWN (pointer tujuan tidak terverifikasi)',
      async run() {
        const { adapter, journal, env1 } = await seededJournal('dunia_d5');
        adapter.flags.pointerMode = 'corrupt-slot';
        const res = await journal.saveEnvelope('dunia_d5', env1);
        assertEqual(res.ok, false);
        assertEqual(res.reason, 'POINTER_COMMIT_UNKNOWN', JSON.stringify(res));
      },
    },
    {
      name: 'Koreksi D6: slot tujuan valid tetapi envelopeHash tidak cocok pointer → POINTER_COMMIT_UNKNOWN',
      async run() {
        const { adapter, journal, env1 } = await seededJournal('dunia_d6');
        adapter.flags.pointerMode = 'slot-mismatch';
        const res = await journal.saveEnvelope('dunia_d6', env1);
        assertEqual(res.ok, false);
        assertEqual(res.reason, 'POINTER_COMMIT_UNKNOWN', JSON.stringify(res));
      },
    },
    {
      name: 'Koreksi D7: rollback dengan tulis pointer store-then-throw → rollback terverifikasi committed, load aktif kembali ke generasi lama',
      async run() {
        const { adapter, journal, env0, env1 } = await seededJournal('dunia_d7');
        const saved1 = await journal.saveEnvelope('dunia_d7', env1);
        assertEqual(saved1.ok, true);
        adapter.flags.pointerMode = 'store-then-throw';
        const rolled = await journal.rollbackToPreviousSlot('dunia_d7');
        assertEqual(rolled.ok, true, JSON.stringify(rolled));
        assertEqual(rolled.ambiguousCommitRecovered, true);
        assertEqual(rolled.generation, 0);
        const loaded = await journal.loadActiveEnvelope('dunia_d7');
        assertEqual(loaded.ok, true);
        assertEqual(loaded.envelope.envelopeHash, env0.envelopeHash);
      },
    },
    {
      name: 'Koreksi D8: generation safety — eksplisit <= aktif ditolak GENERATION_UNSAFE; default melewati orphan ber-hash berbeda',
      async run() {
        const { adapter, journal, w, env1 } = await seededJournal('dunia_d8');
        const unsafe = await journal.saveEnvelope('dunia_d8', env1, { generation: 0 });
        assertEqual(unsafe.ok, false);
        assertEqual(unsafe.reason, 'GENERATION_UNSAFE', JSON.stringify(unsafe));
        // Buat orphan slot generasi 1 ber-hash berbeda: tulis pointer gagal total.
        adapter.flags.pointerMode = 'fail-before';
        const failedPointer = await journal.saveEnvelope('dunia_d8', env1);
        assertEqual(failedPointer.reason, 'POINTER_WRITE_FAILED');
        adapter.flags.pointerMode = 'normal';
        w.advanceMinutes(5);
        const env2 = envelopeFromManager(w);
        const saved = await journal.saveEnvelope('dunia_d8', env2);
        assertEqual(saved.ok, true, JSON.stringify(saved));
        assert(saved.generation > 1, 'generation default melewati slot orphan berbeda hash, dapat: ' + saved.generation);
        const loaded = await journal.loadActiveEnvelope('dunia_d8');
        assertEqual(loaded.envelope.envelopeHash, env2.envelopeHash);
      },
    },
    {
      name: 'Koreksi D9: save worldId berbeda tidak saling mengganggu (pointer & slot terpisah per world)',
      async run() {
        const adapter = faultAdapter();
        const journal = createTwoSlotJournal(adapter);
        const wa = managerAt('dunia_a9', 8001);
        const wb = managerAt('dunia_b9', 8002);
        const envA = envelopeFromManager(wa);
        const envB = envelopeFromManager(wb);
        const [ra, rb] = await Promise.all([
          journal.saveEnvelope('dunia_a9', envA),
          journal.saveEnvelope('dunia_b9', envB),
        ]);
        assertEqual(ra.ok, true); assertEqual(rb.ok, true);
        assertEqual(ra.generation, 0); assertEqual(rb.generation, 0);
        const la = await journal.loadActiveEnvelope('dunia_a9');
        const lb = await journal.loadActiveEnvelope('dunia_b9');
        assertEqual(la.envelope.envelopeHash, envA.envelopeHash);
        assertEqual(lb.envelope.envelopeHash, envB.envelopeHash);
        // Concurrent save worldId sama tetap terserialisasi (antrian internal).
        wa.advanceMinutes(3);
        const envA2 = envelopeFromManager(wa);
        const [r1, r2] = await Promise.all([
          journal.saveEnvelope('dunia_a9', envA2),
          journal.saveEnvelope('dunia_a9', envA),
        ]);
        assertEqual(r1.ok, true); assertEqual(r2.ok, true);
        assert(r1.generation !== r2.generation, 'generasi concurrent world sama berbeda');
        const finalLoad = await journal.loadActiveEnvelope('dunia_a9');
        assertEqual(finalLoad.generation, Math.max(r1.generation, r2.generation));
      },
    },
  ];
}
