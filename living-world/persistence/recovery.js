// Recovery / Two-Slot Journal (Blueprint v1.4 §90.2, batch B13):
// adapter KV diperlakukan TIDAK atomic sampai terverifikasi —
// journal tidak pernah mengklaim atomicReplace. Protokol:
// tulis envelope lengkap ke slot `worldId:slot:<generation>`,
// read-back verifikasi hash, BARU tulis `worldId:activePointer`
// (single-key commit point). Slot lama dipertahankan sampai
// pointer sukses; rollback = re-point ke slot terverifikasi
// sebelumnya. Kegagalan tulis slot/pointer meninggalkan pointer
// aktif sebelumnya utuh. Save diserialisasi per worldId lewat
// antrian promise internal. Nilai disimpan sebagai objek clone
// (adapter bertanggung jawab atas serialisasinya sendiri).
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import {
  loadSnapshotEnvelopeV2,
  validateSnapshotEnvelopeV2,
} from './snapshot-envelope.js';

export const ACTIVE_POINTER_KIND = 'living-world-active-pointer';
export const ACTIVE_POINTER_FIELDS = Object.freeze(['kind', 'worldId', 'generation', 'slotKey', 'envelopeHash']);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}
function slotKeyFor(worldId, generation) {
  return worldId + ':slot:' + generation;
}
function pointerKeyFor(worldId) {
  return worldId + ':activePointer';
}
function validatePointer(pointer, worldId) {
  if (!isPlainObject(pointer)) return false;
  if (pointer.kind !== ACTIVE_POINTER_KIND || pointer.worldId !== worldId) return false;
  if (!Number.isSafeInteger(pointer.generation) || pointer.generation < 0) return false;
  if (pointer.slotKey !== slotKeyFor(worldId, pointer.generation)) return false;
  return isNonEmptyString(pointer.envelopeHash);
}
function envelopeMatchesPointer(envelope, pointer) {
  const check = validateSnapshotEnvelopeV2(envelope);
  return check.valid && envelope.envelopeHash === pointer.envelopeHash;
}

/**
 * createTwoSlotJournal(adapter): adapter {get(key)->value|null,
 * set(key,value)} async atau sinkron (hasil dibungkus Promise).
 * Capability atomicReplace TIDAK dideklarasikan — journal selalu
 * memakai protokol dua slot.
 */
export function createTwoSlotJournal(adapter) {
  if (!adapter || typeof adapter.get !== 'function' || typeof adapter.set !== 'function') {
    throw new TypeError('createTwoSlotJournal: adapter wajib menyediakan get(key) & set(key,value)');
  }
  const queues = new Map();
  const enqueue = (worldId, task) => {
    const prior = queues.get(worldId) ?? Promise.resolve();
    const run = prior.catch(() => {}).then(task);
    queues.set(worldId, run.catch(() => {}));
    return run;
  };
  const adapterGet = async (key) => canonicalClone(await adapter.get(key)) ?? null;
  const adapterSet = async (key, value) => { await adapter.set(key, canonicalClone(value)); };

  async function readPointer(worldId) {
    const pointer = await adapterGet(pointerKeyFor(worldId));
    return validatePointer(pointer, worldId) ? pointer : null;
  }

  const journal = {
    slotKeyFor,
    pointerKeyFor,
    /**
     * saveEnvelope(worldId, envelope, options{generation?}):
     * validasi → tulis slot → read-back verifikasi → tulis pointer.
     * Kegagalan di tahap mana pun yang sebelum pointer TIDAK
     * mengubah pointer aktif.
     */
    saveEnvelope(worldId, envelope, options = {}) {
      if (!isNonEmptyString(worldId)) {
        return Promise.reject(new TypeError('saveEnvelope: worldId wajib string tidak kosong'));
      }
      return enqueue(worldId, async () => {
        const check = validateSnapshotEnvelopeV2(envelope);
        if (!check.valid) {
          return {
            ok: false, reason: 'ENVELOPE_INVALID',
            errors: check.errors.map(e => e.path + ' (' + e.expected + ')'),
          };
        }
        let generation = options.generation;
        if (generation === undefined) {
          const pointer = await readPointer(worldId);
          generation = pointer ? pointer.generation + 1 : 0;
        }
        if (!Number.isSafeInteger(generation) || generation < 0) {
          return { ok: false, reason: 'GENERATION_INVALID' };
        }
        const slotKey = slotKeyFor(worldId, generation);
        try {
          await adapterSet(slotKey, envelope);
        } catch (writeError) {
          return { ok: false, reason: 'SLOT_WRITE_FAILED', generation, detail: String(writeError?.message ?? writeError) };
        }
        let readBack = null;
        try {
          readBack = await adapterGet(slotKey);
        } catch (readError) {
          return { ok: false, reason: 'SLOT_VERIFY_FAILED', generation, detail: String(readError?.message ?? readError) };
        }
        if (!readBack || !envelopeMatchesPointer(readBack, { envelopeHash: envelope.envelopeHash })) {
          return { ok: false, reason: 'SLOT_VERIFY_FAILED', generation };
        }
        const pointer = {
          kind: ACTIVE_POINTER_KIND, worldId, generation, slotKey,
          envelopeHash: envelope.envelopeHash,
        };
        try {
          await adapterSet(pointerKeyFor(worldId), pointer);
        } catch (pointerError) {
          return { ok: false, reason: 'POINTER_WRITE_FAILED', generation, detail: String(pointerError?.message ?? pointerError) };
        }
        return { ok: true, generation, slotKey };
      });
    },

    /** loadActiveEnvelope(worldId): envelope pada pointer aktif, terverifikasi hash. */
    async loadActiveEnvelope(worldId) {
      if (!isNonEmptyString(worldId)) return { ok: false, reason: 'WORLD_ID_INVALID' };
      const pointer = await readPointer(worldId);
      if (!pointer) return { ok: false, reason: 'NO_ACTIVE_ENVELOPE' };
      let envelope = null;
      try {
        envelope = await adapterGet(pointer.slotKey);
      } catch {
        return { ok: false, reason: 'ACTIVE_SLOT_CORRUPT', generation: pointer.generation };
      }
      if (!envelope || !envelopeMatchesPointer(envelope, pointer)) {
        return { ok: false, reason: 'ACTIVE_SLOT_CORRUPT', generation: pointer.generation };
      }
      return { ok: true, envelope, generation: pointer.generation, pointer };
    },

    /**
     * rollbackToPreviousSlot(worldId): cari slot terverifikasi
     * generasi lebih tua dari pointer aktif, lalu re-point.
     * Tanpa migrasi balik apa pun.
     */
    rollbackToPreviousSlot(worldId) {
      if (!isNonEmptyString(worldId)) return Promise.resolve({ ok: false, reason: 'WORLD_ID_INVALID' });
      return enqueue(worldId, async () => {
        const pointer = await readPointer(worldId);
        if (!pointer) return { ok: false, reason: 'NO_ACTIVE_ENVELOPE' };
        for (let generation = pointer.generation - 1; generation >= 0; generation -= 1) {
          const slotKey = slotKeyFor(worldId, generation);
          let envelope = null;
          try {
            envelope = await adapterGet(slotKey);
          } catch {
            continue;
          }
          if (!envelope || !validateSnapshotEnvelopeV2(envelope).valid) continue;
          const newPointer = {
            kind: ACTIVE_POINTER_KIND, worldId, generation, slotKey,
            envelopeHash: envelope.envelopeHash,
          };
          try {
            await adapterSet(pointerKeyFor(worldId), newPointer);
          } catch (pointerError) {
            return { ok: false, reason: 'POINTER_WRITE_FAILED', generation, detail: String(pointerError?.message ?? pointerError) };
          }
          return { ok: true, generation, envelope, pointer: newPointer };
        }
        return { ok: false, reason: 'NO_PREVIOUS_SLOT' };
      });
    },

    /**
     * recoverActiveManager(worldId, options): muat envelope aktif
     * ke kandidat manager terisolasi. Kegagalan tidak menyentuh
     * manager lain mana pun (kandidat selalu baru).
     */
    async recoverActiveManager(worldId, options = {}) {
      const loaded = await journal.loadActiveEnvelope(worldId);
      if (!loaded.ok) return { ok: false, reason: loaded.reason, generation: loaded.generation ?? null };
      try {
        const candidate = loadSnapshotEnvelopeV2(loaded.envelope, options);
        return { ok: true, manager: candidate.manager, envelope: loaded.envelope, generation: loaded.generation };
      } catch (loadError) {
        return {
          ok: false, reason: 'CANDIDATE_LOAD_FAILED', generation: loaded.generation,
          detail: String(loadError?.message ?? loadError),
        };
      }
    },
  };
  return Object.freeze(journal);
}
