// Transaction Manager (Blueprint §1, §3.4, §10.2; M0.1.1 §2): satu-satunya jalur perubahan state.
// Urutan (§2.3): validasi event → draft terisolasi → mutator → append event + revision
// → validasi SELURUH draft state → commit atomik. Gagal di langkah mana pun = rollback
// utuh (state lama tidak berubah, event tidak diterbitkan oleh WorldManager).
// Kebijakan (M0.1.1):
// - Nested transaction DITOLAK eksplisit (execute di dalam mutator → error NESTED_TRANSACTION).
// - Idempotensi: event dengan ID yang sudah ada di eventLog DITOLAK sebagai duplikat
//   (tidak diterapkan ulang, tidak mengembalikan hasil lama).
// - Hasil selalu menyertakan `errors` (string, kompatibel M0.1.0) dan `errorDetails`
//   terstruktur minimal {code, component, operation, message} (§6 M0.1.1).
// - RNG: TransactionManager tidak memiliki RNG; rollback RNG adalah kebijakan
//   WorldManager.dispatch (simpan state RNG sebelum transaksi, pulihkan bila gagal).
// Transaksi tidak pernah mengubah state lama secara diam-diam (imutabel per commit).
// M0.1.2 §kontrak ketat:
// - Field WAJIB (id, worldId, type, timestamp, cause.type, targetIds, payload) harus
//   hadir dengan tipe yang benar. Field hadir-tapi-salah-tipe DITOLAK, tidak pernah
//   diam-diam diganti default. Hanya field opsional yang boleh absen dan diisi default:
//   effects → [] dan cause.eventIds → []. actorId/seed bila hadir wajib string.
// - Kebijakan referensi cause: eventIds bersifat informasional — boleh menunjuk event
//   eksternal/analyzer yang belum ada di eventLog, dan event akar (tanpa referensi)
//   tetap valid. Yang ditolak: self-reference (cause menunjuk id-nya sendiri) dan
//   entri duplikat di dalam cause.eventIds.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { validateWorldState } from './state-validator.js';

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Objek JSON polos (prototipe Object.prototype atau null) — kontrak M0.1.2. */
function isPlainJsonObject(v) {
  if (!isPlainObject(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function failure(code, messages, event, state) {
  const list = Array.isArray(messages) ? messages : [messages];
  return {
    ok: false,
    errors: list,
    errorDetails: list.map(message => ({ code, component: 'transaction-manager', operation: 'execute', message })),
    event,
    state,
  };
}

export class TransactionManager {
  /**
   * @param {import('./world-clock.js').WorldClock|null} clock untuk validasi timestamp & state
   * @param {Object|null} [characterRules] ruleset karakter eksplisit (M1.0 Addendum §6);
   *   diteruskan ke state-validator, tidak pernah diambil dari global.
   */
  constructor(clock = null, characterRules = null) {
    this.clock = clock;
    this.characterRules = characterRules;
    this._inTransaction = false;
  }

  /**
   * Normalisasi HANYA untuk field opsional yang absen (M0.1.2): effects → [],
   * cause.eventIds → []. Field wajib yang absen atau hadir-salah-tipe dibiarkan
   * apa adanya agar validate() menolaknya secara eksplisit (tidak ada coercion).
   * Mengembalikan clone kanonik baru.
   */
  normalize(event) {
    const draft = canonicalClone(event);
    if (!isPlainObject(draft)) return draft;
    if (draft.effects === undefined) draft.effects = [];
    if (isPlainObject(draft.cause) && draft.cause.eventIds === undefined) draft.cause.eventIds = [];
    return draft;
  }

  /** @returns {string[]} daftar pelanggaran kontrak event (kosong = valid) */
  validate(event, state) {
    const errors = [];
    if (!isPlainObject(event)) return ['event harus berupa objek'];
    if (!state || typeof state !== 'object') return ['state tidak valid'];

    if (typeof event.id !== 'string' || event.id.length === 0) {
      errors.push('event.id wajib berupa string tidak kosong');
    } else if (Array.isArray(state.eventLog) && state.eventLog.some(e => e.id === event.id)) {
      errors.push('event.id duplikat: ' + event.id);
    }

    if (event.worldId !== state.worldId) {
      errors.push('event.worldId tidak cocok dengan state.worldId (' + String(event.worldId) + ' !== ' + String(state.worldId) + ')');
    }

    if (typeof event.type !== 'string' || event.type.length === 0) {
      errors.push('event.type wajib berupa string tidak kosong');
    }

    if (this.clock) {
      if (!this.clock.isValidTime(event.timestamp)) errors.push('event.timestamp tidak valid menurut kalender ruleset');
    } else if (!isPlainObject(event.timestamp)) {
      errors.push('event.timestamp wajib berupa objek WorldTime');
    }

    if (!isPlainObject(event.cause) || typeof event.cause.type !== 'string' || event.cause.type.length === 0) {
      errors.push('event.cause.type wajib berupa string tidak kosong');
    }

    // M0.1.2: cause.eventIds (opsional, sudah di-default [] bila absen oleh normalize)
    // wajib array berisi string unik, dan tidak boleh menunjuk event itu sendiri.
    if (isPlainObject(event.cause)) {
      const refs = event.cause.eventIds;
      if (!Array.isArray(refs) || !refs.every(x => typeof x === 'string')) {
        errors.push('event.cause.eventIds harus array berisi string');
      } else {
        if (new Set(refs).size !== refs.length) errors.push('event.cause.eventIds memiliki entri duplikat');
        if (typeof event.id === 'string' && refs.includes(event.id)) errors.push('event.cause.eventIds tidak boleh menunjuk event itu sendiri (self-reference)');
      }
      if (event.cause.description !== undefined && typeof event.cause.description !== 'string') {
        errors.push('event.cause.description harus berupa string bila tersedia');
      }
    }

    // M0.1.2: field opsional actorId / seed — bila hadir wajib string.
    if (event.actorId !== undefined && (typeof event.actorId !== 'string' || event.actorId.length === 0)) {
      errors.push('event.actorId harus berupa string tidak kosong bila tersedia');
    }
    if (event.seed !== undefined && typeof event.seed !== 'string') {
      errors.push('event.seed harus berupa string bila tersedia');
    }

    // M0.1.2: targetIds & payload adalah field WAJIB — absen = pelanggaran, bukan default.
    if (event.targetIds === undefined) {
      errors.push('event.targetIds wajib tersedia (array berisi string)');
    } else if (!Array.isArray(event.targetIds) || !event.targetIds.every(x => typeof x === 'string')) {
      errors.push('event.targetIds harus array berisi string');
    }
    if (event.payload === undefined) {
      errors.push('event.payload wajib tersedia (objek JSON-safe)');
    } else if (!isPlainJsonObject(event.payload)) {
      errors.push('event.payload harus objek JSON-safe polos');
    }

    // M0.1.2: effects wajib array (default hanya bila absen); tiap entri objek polos
    // dengan system string tidak kosong dan description string.
    if (!Array.isArray(event.effects)) {
      errors.push('event.effects harus array (boleh kosong)');
    } else {
      event.effects.forEach((effect, i) => {
        if (!isPlainJsonObject(effect)) {
          errors.push('event.effects[' + i + '] harus berupa objek polos');
          return;
        }
        if (typeof effect.system !== 'string' || effect.system.length === 0) {
          errors.push('event.effects[' + i + '].system wajib berupa string tidak kosong');
        }
        if (typeof effect.description !== 'string') {
          errors.push('event.effects[' + i + '].description wajib berupa string');
        }
      });
    }

    return errors;
  }

  /**
   * Jalankan satu transaksi atomik.
   * @param {Object} state state saat ini (tidak dimutasi)
   * @param {Object} event event yang dinormalisasi & divalidasi
   * @param {(draft: Object, event: Object) => void} [mutator] perubahan atas draft
   * @returns {{ok: boolean, errors: string[], errorDetails: Object[], event: Object|null, state: Object}}
   */
  execute(state, event, mutator) {
    if (this._inTransaction) {
      return failure(
        'NESTED_TRANSACTION',
        'Transaksi bersarang (nested transaction) ditolak: execute() dipanggil dari dalam mutator transaksi lain',
        isPlainObject(event) ? event : null,
        state,
      );
    }
    this._inTransaction = true;
    try {
      let normalized;
      try {
        normalized = this.normalize(event);
      } catch (err) {
        return failure('EVENT_INVALID', 'event tidak dapat diserialisasi kanonik: ' + String((err && err.message) ?? err), null, state);
      }
      if (!isPlainObject(normalized)) {
        return failure('EVENT_INVALID', 'event harus berupa objek', null, state);
      }

      const eventErrors = this.validate(normalized, state);
      if (eventErrors.length > 0) {
        return failure('EVENT_INVALID', eventErrors, normalized, state);
      }

      let draft;
      try {
        draft = canonicalClone(state);
      } catch (err) {
        return failure('STATE_INVALID', 'state awal tidak dapat diserialisasi kanonik: ' + String((err && err.message) ?? err), normalized, state);
      }

      if (mutator !== undefined && mutator !== null) {
        if (typeof mutator !== 'function') {
          return failure('MUTATOR_INVALID', 'mutator harus berupa fungsi', normalized, state);
        }
        try {
          mutator(draft, canonicalClone(normalized));
        } catch (err) {
          return failure('MUTATOR_FAILED', 'mutator gagal, transaksi dibatalkan: ' + String((err && err.message) ?? err), normalized, state);
        }
      }

      try {
        draft.eventLog.push(canonicalClone(normalized));
        draft.revision = (Number(draft.revision) || 0) + 1;
      } catch (err) {
        return failure('STATE_INVALID', 'state hasil transaksi tidak dapat diserialisasi kanonik: ' + String((err && err.message) ?? err), normalized, state);
      }

      // M0.1.1 §2.2: periksa juga hasil akhir mutasi, bukan hanya event-nya.
      // M1.0: validasi ini juga menegakkan Character Schema untuk state.characters.
      const stateErrors = validateWorldState(draft, this.clock, { characterRules: this.characterRules });
      if (stateErrors.length > 0) {
        return failure('STATE_INVALID', stateErrors.map(e => 'state hasil transaksi tidak valid: ' + e), normalized, state);
      }

      return { ok: true, errors: [], errorDetails: [], event: normalized, state: draft };
    } finally {
      this._inTransaction = false;
    }
  }

  /**
   * B1 (§74.3): eksekusi satu TransactionPlan multi-event dalam SATU
   * transaksi atomik; revision naik TEPAT SATU per plan sukses.
   * Precondition (actor terdaftar, write-set ⊆ owns, patch domain ⊆
   * declaredWriteSet, event type ∈ manifest.publishes, revision cocok,
   * event ID unik) divalidasi SEBELUM mutator mana pun berjalan —
   * kegagalan precondition mengembalikan failure tanpa menyentuh state.
   * Plan: {context, eventDrafts, patches:[{domainId, eventId?, apply}]}
   * patch.apply(draft, eventClone) dijalankan berurutan; domain patch
   * tanpa eventId menerima event pertama plan.
   */
  executePlan(state, plan, registry = null) {
    if (this._inTransaction) {
      return failure(
        'NESTED_TRANSACTION',
        'Transaksi bersarang (nested transaction) ditolak: executePlan() dipanggil dari dalam transaksi lain',
        null,
        state,
      );
    }
    const planFail = (code, message) => failure(code, message, null, state);
    if (!isPlainObject(plan) || !isPlainObject(plan.context)
      || !Array.isArray(plan.eventDrafts) || !Array.isArray(plan.patches)) {
      return planFail('PLAN_INVALID', 'plan wajib {context, eventDrafts[], patches[]}');
    }
    const ctx = plan.context;
    if (registry) {
      // Koreksi audit Pegi Tahap A §3.2A/B: actor adalah KOORDINATOR; pemilik
      // domain adalah writer per patch (writeAuthorities[domain], ditentukan
      // runtime/konteks — patch.writerSystemId hanya boleh MENGONFIRMASI
      // writer tsb, tidak memilihnya bebas). Seluruh validasi berikut
      // berjalan SEBELUM mutator pertama dipanggil.
      const actorManifest = registry.getManifest(ctx.actorSystemId);
      if (!actorManifest) return planFail('SYSTEM_UNKNOWN', 'actor tidak terdaftar: ' + ctx.actorSystemId);
      const declared = Array.isArray(ctx.declaredWriteSet) ? ctx.declaredWriteSet : [];
      if (declared.some(d => typeof d !== 'string' || d.length === 0)) {
        return planFail('PLAN_INVALID', 'declaredWriteSet hanya boleh berisi string tidak kosong');
      }
      if (new Set(declared).size !== declared.length) {
        return planFail('WRITE_SET_MISMATCH', 'declaredWriteSet mengandung domain duplikat');
      }
      const authorities = isPlainObject(ctx.writeAuthorities) ? ctx.writeAuthorities : {};
      const hasAuthorities = Object.keys(authorities).length > 0;
      const emptyAllowed = new Set(Array.isArray(ctx.emptyWriteDomains) ? ctx.emptyWriteDomains : []);
      for (const domainId of Object.keys(authorities)) {
        if (!declared.includes(domainId)) {
          return planFail('WRITE_AUTHORITY_MISMATCH',
            'writeAuthorities memuat domain di luar declaredWriteSet: ' + domainId);
        }
      }
      const writerFor = (domainId) => (hasAuthorities ? authorities[domainId] : ctx.actorSystemId);
      for (const domainId of declared) {
        const writerSystemId = writerFor(domainId);
        if (!writerSystemId) {
          return planFail('WRITE_AUTHORITY_MISSING',
            'domain ' + domainId + ' tidak mempunyai writer pada writeAuthorities');
        }
        if (!registry.getManifest(writerSystemId)) {
          return planFail('SYSTEM_UNKNOWN', 'writer tidak terdaftar: ' + writerSystemId);
        }
        try {
          registry.assertCanWrite(writerSystemId, domainId, { declaredWriteSet: declared, transactionId: ctx.transactionId });
        } catch (err) {
          return planFail(err.code || 'SYSTEM_WRITE_NOT_OWNED', String(err.message ?? err));
        }
      }
      const patchedDomains = new Set();
      for (const patch of plan.patches) {
        if (!isPlainObject(patch) || typeof patch.domainId !== 'string' || typeof patch.apply !== 'function') {
          return planFail('PLAN_INVALID', 'patch wajib {domainId string, apply fungsi}');
        }
        if (!declared.includes(patch.domainId)) {
          return planFail('WRITE_SET_MISMATCH',
            'patch domain ' + patch.domainId + ' tidak tercantum pada declaredWriteSet');
        }
        const expectedWriter = writerFor(patch.domainId);
        if (patch.writerSystemId !== undefined && patch.writerSystemId !== expectedWriter) {
          return planFail('WRITE_AUTHORITY_MISMATCH',
            'patch.writerSystemId ' + String(patch.writerSystemId) + ' != writer pemilik domain '
            + patch.domainId + ' (' + expectedWriter + ')');
        }
        patchedDomains.add(patch.domainId);
      }
      for (const domainId of declared) {
        if (!patchedDomains.has(domainId) && !emptyAllowed.has(domainId)) {
          return planFail('WRITE_SET_MISMATCH',
            'domain ' + domainId + ' dideklarasikan pada declaredWriteSet tetapi tidak mempunyai patch');
        }
      }
      // Publish check per writer event (plan.eventWriters {eventId: writerId}
      // untuk plan multi-writer runtime; selain itu actor). Ditegakkan hanya
      // bila manifest writer mendeklarasikan publishes eksplisit — manifest
      // default lama dengan publishes [] berarti belum ada deklarasi per-event
      // pada jalur command sistem-tunggal, bukan izin diam-diam pada manifest
      // yang sudah mendeklarasikannya (test B1 tetap menegakkan jalur ini).
      const eventWriters = isPlainObject(plan.eventWriters) ? plan.eventWriters : {};
      for (const event of plan.eventDrafts) {
        if (!isPlainObject(event) || typeof event.type !== 'string') continue;
        const writerId = eventWriters[event.id] || ctx.actorSystemId;
        const writerManifest = registry.getManifest(writerId);
        if (!writerManifest) return planFail('SYSTEM_UNKNOWN', 'writer event tidak terdaftar: ' + writerId);
        if (writerManifest.publishes.length > 0 && !writerManifest.publishes.includes(event.type)) {
          return planFail('EVENT_PUBLISH_NOT_DECLARED',
            writerId + ' tidak mendeklarasikan publish event ' + event.type);
        }
      }
    }
    if (ctx.expectedRevision !== undefined && ctx.expectedRevision !== state.revision) {
      return planFail('EXPECTED_REVISION_MISMATCH',
        'expectedRevision ' + ctx.expectedRevision + ' != revision state ' + state.revision);
    }

    this._inTransaction = true;
    try {
      const normalizedEvents = [];
      const seenIds = new Set();
      for (const raw of plan.eventDrafts) {
        let normalized;
        try {
          normalized = this.normalize(raw);
        } catch (err) {
          return planFail('EVENT_INVALID', 'event tidak dapat diserialisasi kanonik: ' + String((err && err.message) ?? err));
        }
        if (!isPlainObject(normalized)) return planFail('EVENT_INVALID', 'event harus berupa objek');
        if (seenIds.has(normalized.id)) {
          return planFail('EVENT_INVALID', 'event.id duplikat dalam satu plan: ' + normalized.id);
        }
        seenIds.add(normalized.id);
        const eventErrors = this.validate(normalized, state);
        if (eventErrors.length > 0) return planFail('EVENT_INVALID', eventErrors);
        normalizedEvents.push(normalized);
      }

      let draft;
      try {
        draft = canonicalClone(state);
      } catch (err) {
        return planFail('STATE_INVALID', 'state awal tidak dapat diserialisasi kanonik: ' + String((err && err.message) ?? err));
      }
      try {
        for (const patch of plan.patches) {
          const matched = patch.eventId !== undefined
            ? normalizedEvents.find(e => e.id === patch.eventId)
            : normalizedEvents[0];
          if (patch.eventId !== undefined && !matched) {
            return planFail('PLAN_INVALID', 'patch.eventId tidak ditemukan dalam plan: ' + patch.eventId);
          }
          patch.apply(draft, matched ? canonicalClone(matched) : null);
        }
      } catch (err) {
        return planFail('MUTATOR_FAILED', 'patch gagal, transaksi dibatalkan: ' + String((err && err.message) ?? err));
      }
      try {
        for (const event of normalizedEvents) draft.eventLog.push(canonicalClone(event));
        draft.revision = (Number(draft.revision) || 0) + 1;
      } catch (err) {
        return planFail('STATE_INVALID', 'state hasil transaksi tidak dapat diserialisasi kanonik: ' + String((err && err.message) ?? err));
      }
      const stateErrors = validateWorldState(draft, this.clock, { characterRules: this.characterRules });
      if (stateErrors.length > 0) {
        return planFail('STATE_INVALID', stateErrors.map(e => 'state hasil transaksi tidak valid: ' + e));
      }
      return { ok: true, errors: [], errorDetails: [], events: normalizedEvents, event: normalizedEvents[0] || null, state: draft };
    } finally {
      this._inTransaction = false;
    }
  }
}
