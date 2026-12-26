// World Manager / World Core client (Blueprint §4.1, §4.3):
// memuat & menyimpan keadaan dunia, mengatur waktu, menyediakan akses baca,
// menjaga identitas & versi entitas, memastikan tidak ada perubahan tidak valid.
// World Core BUKAN tempat semua logika ditumpuk — ia layanan dasar untuk modul lain (§4.1).
//
// M0: state disimpan di memori sebagai objek JSON-safe; persistensi via repository (§6 nanti).
import { WorldClock } from './world-clock.js';
import { EventBus } from './event-bus.js';
import { TransactionManager } from './transaction-manager.js';
import { executeCommand } from './transaction-context.js';
import { createSystemRegistry } from './system-registry.js';
import { resolveEventWriteAuthority } from './event-write-authority.js';
import { SeededRNG } from './seeded-rng.js';
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { computeHash } from '../shared/utilities/hash.js';
import { validateSnapshot, SNAPSHOT_KIND, SNAPSHOT_VERSION } from './state-validator.js';
import {
  createDefaultPersonalityTraits,
  prepareStateForRestore,
} from '../character/personality.js';
import {
  createDefaultEmotion,
  applyEmotionMigration,
  isPreEmotionSnapshot,
} from '../character/emotion.js';

export { SNAPSHOT_KIND, SNAPSHOT_VERSION };
export const ENGINE_VERSION = 'm2.17.0';

function assertPositiveInt(value, label) {
  if (!Number.isInteger(value) || value <= 0) throw new RangeError(label + ' harus integer positif');
}

export class WorldManager {
  /**
   * @param {Object} [options]
   * @param {string} [options.worldId]
   * @param {number|string} [options.seed]
   * @param {number} [options.rulesetVersion]
   * @param {import('../shared/types/world.js').CalendarConfig} [options.calendar]
   * @param {Object} [options.startTime] parsial WorldTime (field hilang memakai default epoch)
   * @param {WorldClock} [options.clock]
   * @param {EventBus} [options.bus]
   * @param {TransactionManager} [options.transactionManager]
   * @param {Object|null} [options.characterRules] ruleset karakter; harus konsisten
   *   secara kanonik dengan ruleset transactionManager bila keduanya diberikan
   *   (M1.0.2 §1 — lihat badan constructor).
   */
  constructor({ worldId = 'living-village-01', seed = 12345, rulesetVersion = 1, calendar, startTime, clock, bus, transactionManager, characterRules, registry, allowNoRegistryFixture = false } = {}) {
    if (typeof worldId !== 'string' || worldId.trim().length === 0) throw new TypeError('WorldManager: worldId harus string tidak kosong');
    assertPositiveInt(rulesetVersion, 'rulesetVersion');
    this.clock = clock || new WorldClock(calendar);
    this.bus = bus || new EventBus();
    // M1.0.2 §1 — satu sumber aturan, tanpa pengabaian diam-diam:
    // - TM diberikan + characterRules diberikan → wajib setara kanonik; berbeda
    //   → constructor MENOLAK (manager tidak dibuat).
    // - TM punya rules, characterRules absen → warisi rules TM.
    // - TM tanpa rules, characterRules diberikan → rules diberikan diinjeksi ke
    //   TM tersebut, sehingga manager & TM berbagi sumber yang sama.
    // - TM tidak diberikan → buat TM baru dengan characterRules.
    // Invariant sesudah constructor: manager.characterRules selalu setara
    // kanonik dengan manager.transactions.characterRules.
    const tmRules = transactionManager ? (transactionManager.characterRules ?? null) : null;
    if (transactionManager && characterRules != null && tmRules != null) {
      let equal = false;
      try { equal = stableStringify(characterRules) === stableStringify(tmRules); } catch { equal = false; }
      if (!equal) throw new Error('WorldManager: characterRules tidak konsisten dengan aturan TransactionManager yang diberikan (satu sumber aturan per manager)');
    }
    const effectiveRules = characterRules ?? tmRules ?? null;
    if (transactionManager) {
      if ((transactionManager.characterRules ?? null) === null && effectiveRules !== null) {
        transactionManager.characterRules = effectiveRules;
      }
      this.transactions = transactionManager;
    } else {
      this.transactions = new TransactionManager(this.clock, effectiveRules);
    }
    this.characterRules = this.transactions.characterRules ?? null;
    this.rng = new SeededRNG(seed);
    // B1 (§74.3/§75.2): registry hasil command per idempotencyKey (runtime
    // saja, BUKAN bagian WorldState — tidak memengaruhi hash/golden).
    this._commandResults = new Map();
    // Koreksi audit Pegi Tahap A §3.2C/D: manager produksi SELALU terikat
    // registry (default bootstrap penuh bila tidak diberikan). Registry
    // null hanya untuk fixture tes komponen terisolasi yang secara eksplisit
    // meminta allowNoRegistryFixture — jalur legacy tanpa registry tidak
    // pernah menjadi mode diam-diam manager produksi.
    if (registry === undefined && allowNoRegistryFixture) {
      this.registry = null;
    } else if (registry === undefined) {
      this.registry = createSystemRegistry();
    } else if (registry === null) {
      if (!allowNoRegistryFixture) {
        throw new TypeError('WorldManager: registry null hanya diizinkan untuk fixture terisolasi dengan allowNoRegistryFixture: true');
      }
      this.registry = null;
    } else {
      if (!registry || typeof registry.getManifest !== 'function'
        || typeof registry.assertCanWrite !== 'function' || typeof registry.assertCanRead !== 'function') {
        throw new TypeError('WorldManager: registry wajib SystemRegistry (getManifest/assertCanWrite/assertCanRead)');
      }
      this.registry = registry;
    }
    this._state = {
      worldId,
      rulesetVersion,
      currentTime: this.clock.createTime(startTime || {}),
      calendar: canonicalClone(this.clock.calendar),
      locations: [],
      characters: [],
      resources: [],
      factions: [],
      activeEvents: [],
      eventLog: [],
      revision: 0,
      nextEventSeq: 1,
      seed: String(seed),
    };
  }

  /** Salinan defensif state — pemanggil tidak bisa memutasi dunia dari luar. */
  getState() {
    return canonicalClone(this._state);
  }

  get state() { return this.getState(); }
  get worldId() { return this._state.worldId; }
  get revision() { return this._state.revision; }
  get currentTime() { return canonicalClone(this._state.currentTime); }

  /** Sidik jari kanonik state saat ini (untuk tes restore-and-continue & checksum snapshot). */
  hash() { return computeHash(this._state); }
  computeHash() { return computeHash(this._state); }

  /**
   * M2.1 API baca personality (read-only): mengembalikan CLONE traits tercatat
   * untuk characterId, atau traits netral default bila karakter terdaftar
   * tetapi belum memiliki entri. Karakter tak dikenal → null. Tidak mengubah
   * state, tidak mengonsumsi RNG, tidak mengembalikan referensi internal.
   */
  getPersonality(characterId) {
    if (typeof characterId !== 'string' || characterId.trim().length === 0) {
      throw new TypeError('WorldManager.getPersonality: characterId wajib string tidak kosong');
    }
    const known = this._state.characters.some(c => c && c.identity && c.identity.id === characterId);
    if (!known) return null;
    const entry = (this._state.personalities ?? []).find(x => x && x.characterId === characterId);
    return entry ? canonicalClone(entry.traits) : createDefaultPersonalityTraits();
  }

  /** M2.1 API baca: clone seluruh entri personality tercatat (default semantik tidak disuntikkan). */
  getPersonalities() {
    return canonicalClone(this._state.personalities ?? []);
  }

  /**
   * M2.2.1 API baca emosi (read-only): mengembalikan CLONE entri emosi
   * tercatat untuk characterId, atau entri baseline default bila karakter
   * terdaftar tetapi belum memiliki entri. Karakter tak dikenal → null.
   * Tidak mengubah state, tidak mengonsumsi RNG, tidak mengembalikan
   * referensi internal. Belum ada API mutasi emosi publik pada tahap ini.
   */
  getEmotion(characterId) {
    if (typeof characterId !== 'string' || characterId.trim().length === 0) {
      throw new TypeError('WorldManager.getEmotion: characterId wajib string tidak kosong');
    }
    const known = this._state.characters.some(c => c && c.identity && c.identity.id === characterId);
    if (!known) return null;
    const entry = (this._state.emotions ?? []).find(x => x && x.characterId === characterId);
    return entry ? canonicalClone(entry) : createDefaultEmotion(characterId);
  }

  /** M2.2.1 API baca: clone seluruh entri emosi tercatat dalam urutan tersimpan deterministik (urutan karakter). */
  getEmotions() {
    return canonicalClone(this._state.emotions ?? []);
  }

  /**
   * B4 (§77.4) API baca LifeStateV2 (read-only): clone entri V2 untuk
   * characterId, atau null bila karakter/entri tidak ada. Tidak
   * mengubah state/hash/RNG. Mutasi hanya lewat layanan biology.
   */
  getLifeState(characterId) {
    if (typeof characterId !== 'string' || characterId.trim().length === 0) {
      throw new TypeError('WorldManager.getLifeState: characterId wajib string tidak kosong');
    }
    const entry = (this._state.lifeStatesV2 ?? []).find(x => x && x.characterId === characterId);
    return entry ? canonicalClone(entry) : null;
  }

  /** B4 API baca: clone seluruh entri LifeStateV2 dalam urutan tersimpan. */
  getLifeStatesV2() {
    return canonicalClone(this._state.lifeStatesV2 ?? []);
  }

  /**
   * M2.3.0 API baca memory (read-only): clone MemoryRecord berdasarkan ID,
   * atau null bila tidak ditemukan. Tidak mengubah state/hash/RNG dan tidak
   * mengembalikan referensi internal. Mutasi hanya lewat storeMemory().
   */
  getMemory(memoryId) {
    if (typeof memoryId !== 'string' || memoryId.trim().length === 0) {
      throw new TypeError('WorldManager.getMemory: memoryId wajib string tidak kosong');
    }
    const record = (this._state.memories ?? []).find(x => x && x.id === memoryId);
    return record ? canonicalClone(record) : null;
  }

  /**
   * M2.3.0 API baca: clone seluruh MemoryRecord milik owner dalam urutan
   * penyimpanan (insertion order). Owner tak dikenal → null.
   */
  getMemories(ownerId) {
    if (typeof ownerId !== 'string' || ownerId.trim().length === 0) {
      throw new TypeError('WorldManager.getMemories: ownerId wajib string tidak kosong');
    }
    const known = this._state.characters.some(c => c && c.identity && c.identity.id === ownerId);
    if (!known) return null;
    return canonicalClone((this._state.memories ?? []).filter(x => x && x.ownerId === ownerId));
  }

  /**
   * M2.3.0 API baca: clone MemoryRecord[] sesuai urutan memoryIds working
   * set owner (referensi saja — isi record tetap di long-term memory).
   * Working set kosong → []. Owner tak dikenal → null.
   */
  getWorkingMemory(ownerId) {
    if (typeof ownerId !== 'string' || ownerId.trim().length === 0) {
      throw new TypeError('WorldManager.getWorkingMemory: ownerId wajib string tidak kosong');
    }
    const known = this._state.characters.some(c => c && c.identity && c.identity.id === ownerId);
    if (!known) return null;
    const entry = (this._state.workingMemories ?? []).find(x => x && x.ownerId === ownerId);
    if (!entry) return [];
    const byId = new Map((this._state.memories ?? []).map(r => [r && r.id, r]));
    return entry.memoryIds.map(id => byId.get(id)).filter(Boolean).map(r => canonicalClone(r));
  }

  _nextEventId() {
    return 'evt_' + String(this._state.nextEventSeq).padStart(6, '0');
  }

  /**
   * Bangun event baru dengan id deterministik dari nextEventSeq.
   * Id hanya benar-benar terpakai bila transaksi berikutnya sukses di-commit.
   */
  createEvent({ type, payload = {}, targetIds = [], actorId, causeType = 'SYSTEM', causeEventIds = [], timestamp, effects = [], seed } = {}) {
    if (typeof type !== 'string' || type.length === 0) throw new TypeError('WorldManager.createEvent: type wajib berupa string');
    const event = {
      id: this._nextEventId(),
      worldId: this._state.worldId,
      type,
      timestamp: canonicalClone(timestamp || this._state.currentTime),
      targetIds: [...targetIds],
      cause: { type: causeType, eventIds: [...causeEventIds] },
      payload: canonicalClone(payload),
      effects: canonicalClone(effects),
    };
    if (actorId !== undefined) event.actorId = actorId;
    if (seed !== undefined) event.seed = String(seed);
    return event;
  }

  /**
   * Koreksi audit Pegi Tahap A §3.2D: validasi otoritas tulis jalur tunggal
   * SEBELUM mutator mana pun berjalan. Writer ditentukan runtime:
   * meta eksplisit pemanggil adalah KONFIRMASI yang harus sama dengan peta
   * EVENT_WRITE_AUTHORITY untuk eventType tsb (bila terdaftar); domains
   * dari meta atau peta. Tanpa keduanya → WRITE_AUTHORITY_MISSING.
   * @returns {null|Object} null bila lolos / mode fixture; objek kegagalan bila ditolak.
   */
  _validateWriteAuthority(event, meta) {
    if (!this.registry) return null;
    const fail = (code, message) => ({
      ok: false,
      errors: [code + ': ' + message],
      errorDetails: [{ code, component: 'world-manager', operation: 'dispatch', message }],
      event: event ? canonicalClone(event) : null,
      state: this.getState(),
    });
    const type = event && event.type;
    const authority = resolveEventWriteAuthority(type);
    const writerFromEffects = Array.isArray(event?.effects) && event.effects.length > 0
      ? event.effects[0].system : null;
    const writerSystemId = (meta && meta.writerSystemId) || (authority && authority.writerSystemId) || writerFromEffects;
    const writeDomains = (meta && meta.writeDomains) || (authority && authority.domains) || null;
    if (meta && meta.writerSystemId && authority && meta.writerSystemId !== authority.writerSystemId) {
      return fail('WRITE_AUTHORITY_MISMATCH',
        'writerSystemId ' + meta.writerSystemId + ' != otoritas terdaftar event ' + type + ' (' + authority.writerSystemId + ')');
    }
    if (meta && meta.writeDomains && authority && !(meta.writeAuthorities && Object.keys(meta.writeAuthorities).length > 0)) {
      const a = [...authority.domains].sort().join('|');
      const b = [...meta.writeDomains].sort().join('|');
      if (a !== b) {
        return fail('WRITE_AUTHORITY_MISMATCH',
          'writeDomains untuk event ' + type + ' harus sama dengan otoritas terdaftar [' + authority.domains.join(', ') + ']');
      }
    }
    if (meta && meta.writeAuthorities && typeof meta.writeAuthorities === 'object') {
      // Mode multi-writer (mis. adapter legacy advanceLifeSimulation yang
      // menyentuh world.time milik world-core + domain karakter): setiap
      // domain dideklarasikan mempunyai tepat satu writer pemiliknya.
      const domains = meta.writeDomains;
      if (!Array.isArray(domains) || domains.length === 0) {
        return fail('WRITE_AUTHORITY_MISSING', 'meta.writeAuthorities wajib disertai writeDomains tidak kosong');
      }
      if (new Set(domains).size !== domains.length) {
        return fail('WRITE_AUTHORITY_MISMATCH', 'writeDomains mengandung domain duplikat');
      }
      for (const domainId of domains) {
        const writer = meta.writeAuthorities[domainId];
        if (!writer) {
          return fail('WRITE_AUTHORITY_MISSING', 'domain ' + domainId + ' tidak mempunyai writer pada meta.writeAuthorities');
        }
        try {
          this.registry.assertCanWrite(writer, domainId);
        } catch (err) {
          return fail(err.code || 'WRITE_AUTHORITY_MISMATCH', String(err.message ?? err));
        }
      }
      return null;
    }
    if (!writerSystemId || !writeDomains || (Array.isArray(writeDomains) && writeDomains.length === 0)) {
      return fail('WRITE_AUTHORITY_MISSING',
        'dispatch event ' + String(type) + ' wajib writerSystemId + writeDomains eksplisit (meta pemanggil atau EVENT_WRITE_AUTHORITY)');
    }
    if (!Array.isArray(writeDomains) || writeDomains.some(d => typeof d !== 'string' || d.length === 0)) {
      return fail('WRITE_AUTHORITY_MISSING', 'writeDomains wajib array string tidak kosong');
    }
    if (new Set(writeDomains).size !== writeDomains.length) {
      return fail('WRITE_AUTHORITY_MISMATCH', 'writeDomains mengandung domain duplikat');
    }
    for (const domainId of writeDomains) {
      try {
        this.registry.assertCanWrite(writerSystemId, domainId);
      } catch (err) {
        return fail(err.code || 'WRITE_AUTHORITY_MISMATCH', String(err.message ?? err));
      }
    }
    return null;
  }

  /**
   * Commit satu event lewat TransactionManager; bila sukses, terbitkan ke EventBus.
   * @param {Object} event event lengkap (atau hasil createEvent)
   * @param {(draft: Object, event: Object) => void} [mutator]
   * @param {Object} [meta] konfirmasi otoritas {writerSystemId, writeDomains} (Tahap A)
   */
  dispatch(event, mutator, meta = null) {
    // Koreksi Tahap B §4.2/§4.6: selama fase proposal runtime, jalur mutasi
    // publik ditolak total — handler yang menangkap manager lewat closure
    // tidak dapat membuat perubahan yang lolos dari proposal (state aktif
    // hanya berubah pada commit segmen oleh runtime sendiri).
    if (this._proposalPhase && !this._runtimeCommit) {
      return {
        ok: false,
        errors: ['RUNTIME_PROPOSAL_PHASE: mutasi dilarang selama handler menyusun proposal'],
        errorDetails: [{ code: 'RUNTIME_PROPOSAL_PHASE', component: 'world-manager', operation: 'dispatch', message: 'mutasi dilarang selama fase proposal' }],
        event: event ? canonicalClone(event) : null,
        state: this.getState(),
      };
    }
    const authorityFailure = this._validateWriteAuthority(event, meta);
    if (authorityFailure) return authorityFailure;
    // Event buatan createEvent memakai nextEventSeq: naikkan seq hanya di dalam
    // draft transaksi agar kegagalan tidak membakar nomor (tetap deterministik).
    const usesGeneratedId = !!(event && event.id === this._nextEventId());
    const wrappedMutator = usesGeneratedId
      ? (draft, ev) => { draft.nextEventSeq += 1; if (mutator) mutator(draft, ev); }
      : mutator;
    // Kebijakan RNG M0.1.1 (§2.4): simpan posisi RNG sebelum transaksi;
    // gagal → pulihkan (stream berikutnya tidak bergeser); sukses → pertahankan.
    const rngBefore = this.rng.getState();
    // Tahap G ronde 2 (B): teruskan domain tulis ter-resolve (meta atau
    // peta otoritas) ke TM agar perubahan AKTUAL mutator diverifikasi
    // sebelum commit — bukan hanya metadata. Fixture tanpa registry:
    // null (compatibility lama, tanpa penegakan diff).
    const resolvedAuthority = resolveEventWriteAuthority(event && event.type);
    const resolvedWriteDomains = (meta && meta.writeDomains) || (resolvedAuthority && resolvedAuthority.domains) || null;
    const result = this.transactions.execute(this._state, event, wrappedMutator, {
      writeDomains: this.registry ? resolvedWriteDomains : null,
    });
    if (!result.ok) {
      this.rng.setState(rngBefore);
      return { ok: false, errors: result.errors, errorDetails: result.errorDetails || [], event: result.event ? canonicalClone(result.event) : null, state: this.getState() };
    }
    this._state = result.state;
    this.bus.publish(result.event, this._state);
    return { ok: true, errors: [], errorDetails: [], event: canonicalClone(result.event), state: this.getState() };
  }

  /** Seperti dispatch, tapi event+id dibuatkan otomatis. @returns hasil dispatch */
  dispatchNew(input, mutator) {
    // Meta otoritas boleh menyertai input ({writerSystemId, writeDomains});
    // createEvent tidak menyalin field asing ke event, jadi meta diteruskan
    // terpisah ke dispatch untuk validasi Tahap A.
    const meta = (input && (input.writerSystemId !== undefined || input.writeDomains !== undefined || input.writeAuthorities !== undefined))
      ? { writerSystemId: input.writerSystemId, writeDomains: input.writeDomains, writeAuthorities: input.writeAuthorities }
      : null;
    return this.dispatch(this.createEvent(input), mutator, meta);
  }

  /**
   * B1 (§74.3): commit satu TransactionPlan multi-event via executePlan.
   * RNG disimpan & dipulihkan bila gagal (pola dispatch). Event sukses
   * diterbitkan ke EventBus berurutan SETELAH commit atomik.
   */
  dispatchPlan(plan, registry = null) {
    if (this._proposalPhase && !this._runtimeCommit) {
      return {
        ok: false,
        errors: ['RUNTIME_PROPOSAL_PHASE: commit dilarang selama handler menyusun proposal'],
        errorDetails: [{ code: 'RUNTIME_PROPOSAL_PHASE', component: 'world-manager', operation: 'dispatchPlan', message: 'commit dilarang selama fase proposal' }],
        events: [], event: null, state: this.getState(),
      };
    }
    const rngBefore = this.rng.getState();
    const result = this.transactions.executePlan(this._state, plan, registry);
    if (!result.ok) {
      this.rng.setState(rngBefore);
      return {
        ok: false, errors: result.errors, errorDetails: result.errorDetails || [],
        events: [], event: null, state: this.getState(),
      };
    }
    this._state = result.state;
    for (const event of result.events) this.bus.publish(event, this._state);
    return {
      ok: true, errors: [], errorDetails: [],
      events: canonicalClone(result.events),
      event: result.events[0] ? canonicalClone(result.events[0]) : null,
      state: this.getState(),
    };
  }

  /**
   * B1 (§74.3): jalur command resmi baru — precondition divalidasi sebelum
   * handler dijalankan; idempotencyKey mencegah eksekusi ganda.
   * @see executeCommand di transaction-context.js
   */
  dispatchCommand(command, context, handler, registry) {
    return executeCommand(this, registry, command, context, handler);
  }

  _findCommandResult(idempotencyKey) {
    return this._commandResults.get(idempotencyKey) || null;
  }

  _rememberCommandResult(idempotencyKey, entry) {
    if (this._commandResults.size >= 10000) {
      const oldest = this._commandResults.keys().next().value;
      this._commandResults.delete(oldest);
    }
    this._commandResults.set(idempotencyKey, entry);
  }

  /**
   * Majukan waktu dunia. Satu panggilan advance = satu event TIME_ADVANCED (M0).
   * Advance 0 menit adalah no-op sukses tanpa event & tanpa revision baru.
   */
  advanceMinutes(minutes, { causeType = 'SYSTEM', causeEventIds = [] } = {}) {
    if (!Number.isInteger(minutes) || minutes < 0) throw new RangeError('WorldManager.advanceMinutes: minutes harus integer >= 0');
    if (minutes === 0) return { ok: true, errors: [], errorDetails: [], event: null, state: this.getState() };
    const from = canonicalClone(this._state.currentTime);
    const to = this.clock.advance(from, minutes);
    return this.dispatchNew(
      {
        type: 'TIME_ADVANCED',
        writerSystemId: 'world-core', writeDomains: ['world.time'],
        timestamp: to,
        causeType,
        causeEventIds,
        payload: { minutes, fromTime: from, toTime: canonicalClone(to) },
        effects: [{ system: 'world-core', description: 'Waktu dunia maju ' + minutes + ' menit' }],
      },
      draft => { draft.currentTime = canonicalClone(to); },
    );
  }

  advanceHours(hours, options) {
    if (!Number.isInteger(hours) || hours < 0) throw new RangeError('WorldManager.advanceHours: hours harus integer >= 0');
    return this.advanceMinutes(hours * this.clock.calendar.minutesPerHour, options);
  }

  advanceDays(days, options) {
    if (!Number.isInteger(days) || days < 0) throw new RangeError('WorldManager.advanceDays: days harus integer >= 0');
    return this.advanceMinutes(days * this.clock.minutesPerDay, options);
  }

  /** Snapshot mandiri: state + posisi stream RNG + checksum. Siap disimpan/diekspor. */
  snapshot() {
    const state = canonicalClone(this._state);
    return {
      kind: SNAPSHOT_KIND,
      version: SNAPSHOT_VERSION,
      schemaVersion: SNAPSHOT_VERSION,
      engineVersion: ENGINE_VERSION,
      worldId: this._state.worldId,
      rulesetVersion: this._state.rulesetVersion,
      savedAtTick: this._state.currentTime.tick,
      state,
      rngState: this.rng.getState(),
      stateHash: computeHash(state),
    };
  }

  /**
   * Pulihkan manager dari snapshot dengan proses VALIDATE → PREPARE → COMMIT (§3.4):
   * seluruh validasi (kind/schema/engine/worldId/ruleset/tick/invariant state/
   * rngState/checksum) selesai SEBELUM manager baru dibuat; bila gagal, lempar
   * Error dan state aktif pemanggil loadSnapshot tidak disentuh sama sekali.
   * Snapshot M0.1.0 (tanpa schemaVersion/engineVersion) tetap diterima.
   *
   * M1.0.1 §2 (konsistensi ruleset):
   * - Checksum snapshot HANYA membuktikan integritas data terhadap checksum itu
   *   sendiri; ia TIDAK membuktikan karakter sesuai ruleset tertentu.
   * - Bila options.characterRules diberikan, karakter di snapshot divalidasi
   *   terhadap ruleset itu dan manager hasil restore memakainya sebagai sumber
   *   aturan tunggalnya. Bila TIDAK diberikan, yang dilakukan hanyalah validasi
   *   struktural Character Schema (kebijakan default tanpa batasan aspek) —
   *   restore TIDAK mengklaim validasi khusus ruleset telah dilakukan, dan
   *   manager hasil restore ber-characterRules null.
   * - Ruleset tidak pernah ditulis ke snapshot (snapshot hanya memuat wrapper
   *   engineVersion/schemaVersion + state + rngState + checksum).
   * - M1.0.2: konsistensi diperiksa SEBELUM manager baru dibuat, dan
   *   effectiveRules yang SAMA dipakai untuk validasi snapshot dan konstruksi
   *   manager — tidak pernah memvalidasi dengan satu ruleset lalu memakai
   *   ruleset lain. Bila TM kustom tanpa ruleset diberikan bersama
   *   characterRules eksplisit, constructor menginjeksi ruleset itu ke TM,
   *   sehingga manager hasil restore dan TM-nya memakai aturan yang sama.
   *   Konflik apa pun gagal di sini, sebelum state aktif pemanggil berubah.
   */
  static restore(snapshot, { bus, transactionManager, characterRules } = {}) {
    const tmRules = transactionManager && transactionManager.characterRules !== undefined ? transactionManager.characterRules : null;
    if (characterRules != null && tmRules != null) {
      let equal = false;
      try { equal = stableStringify(characterRules) === stableStringify(tmRules); } catch { equal = false; }
      if (!equal) throw new Error('WorldManager.restore: characterRules tidak konsisten dengan aturan TransactionManager yang diberikan');
    }
    const effectiveRules = characterRules ?? tmRules ?? null;
    const errors = validateSnapshot(snapshot, { characterRules: effectiveRules });
    if (errors.length > 0) {
      throw new Error('WorldManager.restore: snapshot tidak valid — ' + errors.join('; '));
    }
    // M2.1: migrasi personality HANYA untuk snapshot pra-M2.1 (checksum sudah
    // diverifikasi terhadap state asli di atas). Snapshot m2.* diterima apa
    // adanya sehingga hash hasil restore tetap identik dengan stateHash.
    // M2.2.1: migrasi emosi kemudian diterapkan HANYA untuk snapshot
    // pra-m2.2.0; snapshot yang sudah memiliki emotions divalidasi validator
    // di atas dan dipertahankan apa adanya (tidak ditimpa). Kedua migrasi
    // bekerja pada clone — kegagalan mana pun terjadi sebelum manager dibuat,
    // sehingga tidak ada mutasi parsial pada pemanggil.
    let state = prepareStateForRestore(snapshot);
    if (isPreEmotionSnapshot(snapshot.engineVersion)) {
      state = applyEmotionMigration(state);
    }
    const clock = new WorldClock(state.calendar);

    const manager = new WorldManager({
      worldId: state.worldId,
      seed: state.seed ?? 1,
      rulesetVersion: state.rulesetVersion ?? 1,
      clock,
      bus,
      transactionManager,
      characterRules: effectiveRules,
    });
    manager._state = canonicalClone(state);
    if (snapshot.rngState) manager.rng = SeededRNG.fromState(snapshot.rngState);
    return manager;
  }

  /**
   * Restore-and-continue (M0.1.2): nama eksplisit untuk restore(snapshot) —
   * muat state + posisi RNG dari snapshot, lalu lanjutkan simulasi dengan
   * transaksi baru. Ini BUKAN true event replay (lihat core/event-replay.js):
   * tidak ada event lama yang diterapkan ulang di sini.
   */
  static restoreAndContinue(snapshot, options) {
    return WorldManager.restore(snapshot, options);
  }

  /**
   * Ganti isi manager ini dengan snapshot (dipakai UI saat memuat simpanan).
   * Semantiknya restore-and-continue (lihat restoreAndContinue), bukan replay event.
   * M1.0.1: bila options.characterRules tidak diberikan, ruleset manager AKTIF
   * yang dipakai (tidak diam-diam menjadi null). Ruleset opsi yang berbeda dari
   * aturan aktif ditolak sebelum state disentuh. Restore yang gagal tidak
   * mengubah state aktif maupun aturan aktif.
   */
  loadSnapshot(snapshot, options = {}) {
    const activeRules = this.characterRules ?? null;
    if (options.characterRules != null && activeRules != null) {
      let equal = false;
      try { equal = stableStringify(options.characterRules) === stableStringify(activeRules); } catch { equal = false; }
      if (!equal) throw new Error('WorldManager.loadSnapshot: characterRules tidak konsisten dengan aturan manager yang aktif');
    }
    const effectiveRules = options.characterRules ?? activeRules;
    const restored = WorldManager.restore(snapshot, { ...options, characterRules: effectiveRules });
    this._state = restored._state;
    this.rng = restored.rng;
    this.clock = restored.clock;
    this.transactions = restored.transactions;
    this.characterRules = restored.characterRules ?? null;
    return this;
  }
}
