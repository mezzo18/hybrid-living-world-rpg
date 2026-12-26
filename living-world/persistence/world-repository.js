// World Repository (Blueprint §2 persistence/repositories, §20 Tahap 0 & 6; M0.1.1 §4):
// menyimpan snapshot dunia per worldId, memuatnya kembali utuh.
// Di blueprint asli repository menulis ke PostgreSQL (event log + snapshot);
// di sini adapter database menentukannya (memori / IndexedDB via kv-plugin).
//
// Konsistensi & kejujuran adapter (M0.1.1 §4.3–§4.4):
// - Setiap operasi adalah SATU tulis per kunci. TIDAK ada atomisitas lintas-kunci:
//   menulis snapshot lalu events (atau sebaliknya) dapat gagal parsial bila proses
//   berhenti di tengah. Jangan mengklaim atomic persistence.
// - Sumber kebenaran M0.1.1 adalah snapshot + eventLog DI DALAM state-nya;
//   store events terpisah hanyalah indeks tambahan dari appendEvents/loadEvents.
// - Adapter memori TIDAK durable (hilang saat proses berakhir) — hanya untuk tes.
// - Adapter kv (IndexedDB) durable hanya di dalam profil browser pengguna dan
//   tunduk pada kebijakan eviction browser; bukan penyimpanan server.
// - M0.1.2: durable SERVER persistence tidak diklaim/tidak tersedia untuk engine
//   ini (lihat tingkatan persistensi di database.js). Jangan menaikkan klaim
//   adapter lokal menjadi klaim server.
import { WorldManager, SNAPSHOT_KIND } from '../core/world-manager.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import {
  envelopeFromManager, isSnapshotEnvelopeV2, loadSnapshotEnvelopeV2, normalizeSessionState,
} from './snapshot-envelope.js';

const SNAPSHOT_KEY_PREFIX = 'snapshot:';
const EVENTS_KEY_PREFIX = 'events:';

function assertWorldId(worldId, operation) {
  if (typeof worldId !== 'string' || worldId.length === 0) {
    throw new TypeError('WorldRepository.' + operation + ': worldId harus string tidak kosong');
  }
}

function assertSnapshot(snapshot, worldId) {
  if (!snapshot || typeof snapshot !== 'object' || snapshot.kind !== SNAPSHOT_KIND) {
    throw new TypeError('WorldRepository: snapshot tidak valid (kind bukan ' + SNAPSHOT_KIND + ')');
  }
  if (worldId !== undefined && snapshot.worldId !== worldId) {
    throw new Error('WorldRepository: snapshot.worldId (' + String(snapshot.worldId) + ') tidak cocok dengan kunci (' + String(worldId) + ')');
  }
}

export class WorldRepository {
  /** @param {{get: Function, set: Function, delete: Function, keys?: Function}} database */
  constructor(database) {
    if (!database || typeof database.get !== 'function' || typeof database.set !== 'function' || typeof database.delete !== 'function') {
      throw new TypeError('WorldRepository: database wajib menyediakan get/set/delete');
    }
    this.database = database;
  }

  async saveSnapshot(worldId, snapshot) {
    assertSnapshot(snapshot, worldId);
    await this.database.set(SNAPSHOT_KEY_PREFIX + worldId, canonicalClone(snapshot));
    return snapshot;
  }

  /** @returns {Promise<Object|null>} snapshot, atau null bila belum pernah disimpan */
  async loadSnapshot(worldId) {
    const value = await this.database.get(SNAPSHOT_KEY_PREFIX + worldId);
    return value === undefined || value === null ? null : canonicalClone(value);
  }

  async deleteSnapshot(worldId) {
    return this.database.delete(SNAPSHOT_KEY_PREFIX + worldId);
  }

  async listWorldIds() {
    if (typeof this.database.keys !== 'function') return [];
    const keys = await this.database.keys();
    return keys
      .filter(k => typeof k === 'string' && k.startsWith(SNAPSHOT_KEY_PREFIX))
      .map(k => k.slice(SNAPSHOT_KEY_PREFIX.length))
      .sort();
  }

  /**
   * Tangkap checkpoint dunia+sesi secara sinkron pada satu titik waktu.
   * Hasilnya immutable-by-ownership (canonical clone) dan aman diantrekan
   * untuk penulisan IndexedDB tanpa membaca manager yang mungkin sudah maju.
   */
  captureWorldCheckpoint(manager, sessionState) {
    if (!manager || typeof manager.snapshot !== 'function') {
      throw new TypeError('WorldRepository.captureWorldCheckpoint: butuh WorldManager');
    }
    return canonicalClone(envelopeFromManager(manager, { sessionState }));
  }

  /** Persist checkpoint yang sudah ditangkap; tidak membaca manager lagi. */
  async saveCapturedWorldCheckpoint(envelope) {
    if (!isSnapshotEnvelopeV2(envelope) || typeof envelope.worldId !== 'string' || !envelope.worldId) {
      throw new TypeError('WorldRepository.saveCapturedWorldCheckpoint: envelope V2 tidak valid');
    }
    await this.database.set(SNAPSHOT_KEY_PREFIX + envelope.worldId, canonicalClone(envelope));
    return canonicalClone(envelope);
  }

  /** Simpan manager apa adanya (snapshot saat ini). */
  async saveWorld(manager, sessionState = null) {
    if (!manager || typeof manager.snapshot !== 'function') throw new TypeError('WorldRepository.saveWorld: butuh WorldManager');
    if (sessionState !== null && sessionState !== undefined) {
      return this.saveEnvelope(manager, sessionState);
    }
    return this.saveSnapshot(manager.worldId, manager.snapshot());
  }

  /**
   * Tahap G ronde 2 (A): simpan snapshot dunia BERSAMA sessionState
   * (termasuk pendingAdvance) sebagai SATU envelope V2 pada satu kunci —
   * satu tulis atomik adapter, tanpa jendela inkonsistensi dunia-vs-pending.
   * Pemulihan di loadWorldWithSession merekonsiliasi pending terhadap
   * tick dunia terpulihkan di SessionDriver.
   */
  async saveEnvelope(manager, sessionState) {
    if (!manager || typeof manager.snapshot !== 'function') throw new TypeError('WorldRepository.saveEnvelope: butuh WorldManager');
    const envelope = envelopeFromManager(manager, { sessionState });
    await this.database.set(SNAPSHOT_KEY_PREFIX + manager.worldId, canonicalClone(envelope));
    return envelope;
  }

  /** @returns {Promise<WorldManager|null>} manager hasil restore, atau null bila tidak ada simpanan */
  async loadWorld(worldId, options) {
    const snapshot = await this.loadSnapshot(worldId);
    if (!snapshot) return null;
    if (isSnapshotEnvelopeV2(snapshot)) {
      return loadSnapshotEnvelopeV2(snapshot, options).manager;
    }
    return WorldManager.restore(snapshot, options);
  }

  /**
   * Tahap G ronde 2 (A): muat dunia + sessionState tersimpan.
   * Envelope lama tanpa pendingAdvance → {status, remainderNumerator,
   * pendingAdvance: null} (migrasi jujur, tidak mengarang pending).
   * @returns {Promise<{manager: WorldManager, sessionState: Object}|null>}
   */
  async loadWorldWithSession(worldId, options) {
    const snapshot = await this.loadSnapshot(worldId);
    if (!snapshot) return null;
    if (isSnapshotEnvelopeV2(snapshot)) {
      const loaded = loadSnapshotEnvelopeV2(snapshot, options);
      return { manager: loaded.manager, sessionState: normalizeSessionState(snapshot.sessionState) };
    }
    const manager = WorldManager.restore(snapshot, options);
    return { manager, sessionState: { status: 'STOPPED', remainderNumerator: 0, pendingAdvance: null } };
  }

  /**
   * Snapshot terbaru untuk worldId. Repository M0.1.1 menyimpan SATU slot snapshot
   * per world (tulisan baru menimpa lama) — jadi "terbaru" adalah snapshot itu sendiri.
   * @returns {Promise<Object|null>}
   */
  async loadLatestSnapshot(worldId) {
    return this.loadSnapshot(worldId);
  }

  /**
   * Tambahkan event ke store events worldId (indeks tambahan; sumber kebenaran
   * tetap eventLog di dalam snapshot). Menolak event ber-id duplikat.
   * @returns {Promise<number>} total event tersimpan setelah append
   */
  async appendEvents(worldId, events) {
    assertWorldId(worldId, 'appendEvents');
    if (!Array.isArray(events)) throw new TypeError('WorldRepository.appendEvents: events harus berupa array');
    events.forEach((event, i) => {
      if (!event || typeof event !== 'object' || Array.isArray(event)) {
        throw new TypeError('WorldRepository.appendEvents: event[' + i + '] harus berupa objek');
      }
      if (typeof event.id !== 'string' || event.id.length === 0) {
        throw new TypeError('WorldRepository.appendEvents: event[' + i + '].id wajib berupa string tidak kosong');
      }
      if (typeof event.type !== 'string' || event.type.length === 0) {
        throw new TypeError('WorldRepository.appendEvents: event[' + i + '].type wajib berupa string tidak kosong');
      }
    });
    const existing = await this.loadEvents(worldId);
    const seen = new Set(existing.map(e => e.id));
    for (const event of events) {
      if (seen.has(event.id)) throw new Error('WorldRepository.appendEvents: event id duplikat: ' + event.id);
      seen.add(event.id);
    }
    if (events.length === 0) return existing.length;
    const merged = [...existing, ...events.map(e => canonicalClone(e))];
    await this.database.set(EVENTS_KEY_PREFIX + worldId, canonicalClone(merged));
    return merged.length;
  }

  /** @returns {Promise<Object[]>} salinan event tersimpan ([] bila belum pernah di-append) */
  async loadEvents(worldId) {
    assertWorldId(worldId, 'loadEvents');
    const value = await this.database.get(EVENTS_KEY_PREFIX + worldId);
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) {
      throw new Error('WorldRepository.loadEvents: data events korup untuk worldId "' + worldId + '" (bukan array)');
    }
    return canonicalClone(value);
  }

  /**
   * Metadata ringkas dari snapshot tersimpan.
   * @returns {Promise<Object|null>} null bila worldId belum pernah disimpan
   */
  async getWorldMetadata(worldId) {
    const snapshot = await this.loadSnapshot(worldId);
    if (!snapshot) return null;
    const state = snapshot.state || {};
    return {
      worldId,
      exists: true,
      schemaVersion: snapshot.schemaVersion ?? snapshot.version ?? null,
      engineVersion: snapshot.engineVersion ?? null,
      rulesetVersion: state.rulesetVersion ?? snapshot.rulesetVersion ?? null,
      savedAtTick: snapshot.savedAtTick ?? state.currentTime?.tick ?? null,
      revision: Number.isInteger(state.revision) ? state.revision : null,
      stateHash: snapshot.stateHash ?? null,
      eventCount: Array.isArray(state.eventLog) ? state.eventLog.length : 0,
    };
  }
}

/** Nama eksplisit untuk pemakaian tes/daya-diingat; perilakunya sama dengan WorldRepository. */
export class InMemoryWorldRepository extends WorldRepository {}
export class KvWorldRepository extends WorldRepository {}
