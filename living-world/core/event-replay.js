// True Event Replay (M0.1.2 §semantik replay) — SENGAJA berbeda dari
// restore-and-continue:
//
// - RESTORE-AND-CONTINUE: muat snapshot (state + posisi RNG) lalu lanjutkan
//   simulasi dengan transaksi BARU. Nama eksplisitnya: WorldManager.restore /
//   WorldManager.restoreAndContinue / loadSnapshot. Ini BUKAN replay: tidak ada
//   event lama yang diterapkan ulang; kelanjutannya bergantung pada rngState
//   yang disimpan di snapshot.
// - TRUE EVENT REPLAY (file ini): mulai dari snapshot awal, lalu terapkan ulang
//   daftar event yang SUDAH TERCATAT satu per satu lewat registry reducer.
//   Event yang tidak punya reducer pendukung dilaporkan REPLAY_UNSUPPORTED —
//   engine tidak berpura-pura bisa me-replay event yang nilai mutasinya tidak
//   persisten (mis. RNG_DRAW: nilai draw tidak disimpan di payload, dan mutator
//   arbitrer tidak disimpan sehingga tidak dapat dijalankan ulang).
//
// replayEvents TIDAK memanggil dispatch(): tidak menerbitkan apa pun ke bus
// eksternal, tidak mengonsumsi/mengubah RNG manager mana pun, dan tidak
// mengeksekusi mutator arbitrer. Registry default mendukung TIME_ADVANCED
// (dapat direduksi dari payload), LOCATIONS_CREATED, dan
// NPC_POPULATION_CREATED (M2.1: dari payload persisten lengkap). Reducer
// kustom dapat ditambahkan lewat options.reducers.
import { WorldClock } from './world-clock.js';
import { TransactionManager } from './transaction-manager.js';
import { validateSnapshot, validateWorldState } from './state-validator.js';
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { computeHash } from '../shared/utilities/hash.js';

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function failure(applied, state, firstFailure) {
  return {
    ok: false,
    applied,
    state,
    finalHash: state ? computeHash(state) : null,
    firstFailure,
    firstDifference: null,
  };
}

/** Reducer bawaan TIME_ADVANCED: currentTime := payload.toTime (wajib == timestamp event). */
export function timeAdvancedReducer(draft, event, ctx) {
  const clock = ctx && ctx.clock;
  const payload = event.payload;
  if (!isObject(payload) || !isObject(payload.toTime)) {
    throw new Error('TIME_ADVANCED: payload.toTime wajib berupa objek WorldTime');
  }
  if (!clock.isValidTime(payload.toTime) || !clock.isValidTime(event.timestamp)) {
    throw new Error('TIME_ADVANCED: payload.toTime/timestamp tidak valid menurut kalender ruleset');
  }
  const targetTick = clock.tickOf(payload.toTime);
  if (targetTick !== clock.tickOf(event.timestamp)) {
    throw new Error('TIME_ADVANCED: payload.toTime tidak cocok dengan timestamp event');
  }
  const currentTick = clock.tickOf(draft.currentTime);
  if (targetTick <= currentTick) {
    throw new Error('TIME_ADVANCED: waktu target (' + targetTick + ') tidak maju dari waktu saat ini (' + currentTick + ')');
  }
  if (payload.minutes !== undefined && payload.minutes !== targetTick - currentTick) {
    throw new Error('TIME_ADVANCED: payload.minutes (' + String(payload.minutes) + ') tidak cocok dengan selisih toTime-currentTime (' + (targetTick - currentTick) + ')');
  }
  if (payload.fromTime !== undefined) {
    if (!clock.isValidTime(payload.fromTime) || clock.tickOf(payload.fromTime) !== currentTick) {
      throw new Error('TIME_ADVANCED: payload.fromTime tidak cocok dengan waktu saat ini');
    }
  }
  draft.currentTime = clock.fromTick(targetTick);

  // M1.1: accelerated life-simulation events carry committed NPC outcomes.
  // These optional patches make a TIME_ADVANCED event replayable from a
  // snapshot taken after the population was created. Older M0 events are unchanged.
  if (payload.lifeStatesAfter !== undefined) {
    if (!Array.isArray(payload.lifeStatesAfter)) throw new Error('TIME_ADVANCED: lifeStatesAfter harus array');
    draft.lifeStates = canonicalClone(payload.lifeStatesAfter);
  }
  if (payload.characterAgeUpdates !== undefined) {
    if (!Array.isArray(payload.characterAgeUpdates)) throw new Error('TIME_ADVANCED: characterAgeUpdates harus array');
    const byId = new Map(draft.characters.map(character => [character.identity && character.identity.id, character]));
    for (const update of payload.characterAgeUpdates) {
      if (!isObject(update) || typeof update.characterId !== 'string'
        || !Number.isInteger(update.ageTicks) || update.ageTicks < 0
        || !Number.isInteger(update.lastUpdatedTick) || update.lastUpdatedTick < 0) {
        throw new Error('TIME_ADVANCED: characterAgeUpdates berisi record tidak valid');
      }
      const character = byId.get(update.characterId);
      if (!character) throw new Error('TIME_ADVANCED: karakter tidak ditemukan untuk update usia: ' + update.characterId);
      character.biological.ageTicks = update.ageTicks;
      character.lifecycle.lastUpdatedTick = update.lastUpdatedTick;
    }
  }
}

export const DEFAULT_REPLAY_REDUCERS = Object.freeze({
  TIME_ADVANCED: timeAdvancedReducer,
  LOCATIONS_CREATED: locationsCreatedReducer,
  NPC_POPULATION_CREATED: npcPopulationCreatedReducer,
});

/**
 * M2.1 replay LOCATIONS_CREATED dari payload persisten (objek lokasi lengkap,
 * ditambahkan M2.1). Event lama yang hanya membawa locationIds TIDAK dapat
 * direkonstruksi secara jujur (nama/kind/capacity tidak tercatat) → gagal
 * eksplisit, bukan mengarang nilai.
 */
export function locationsCreatedReducer(draft, event) {
  const payload = event.payload;
  if (!isObject(payload) || !Array.isArray(payload.locations) || payload.locations.length === 0) {
    throw new Error('LOCATIONS_CREATED: payload.locations (objek lokasi lengkap) wajib array tidak kosong untuk replay');
  }
  const known = new Set(draft.locations.map(x => x && x.id));
  for (const location of payload.locations) {
    if (!isObject(location) || typeof location.id !== 'string' || !location.id) {
      throw new Error('LOCATIONS_CREATED: lokasi dalam payload tidak valid');
    }
    if (known.has(location.id)) throw new Error('LOCATIONS_CREATED: lokasi duplikat saat replay: ' + location.id);
    known.add(location.id);
    draft.locations.push(canonicalClone(location));
  }
}

/**
 * M2.1 replay NPC_POPULATION_CREATED dari payload persisten: karakter,
 * lifeStates, dan personalities yang TERCATAT diterapkan apa adanya.
 * Personality tidak pernah diundi ulang saat replay.
 */
export function npcPopulationCreatedReducer(draft, event) {
  const payload = event.payload;
  if (!isObject(payload) || !Array.isArray(payload.characters) || payload.characters.length === 0
    || !Array.isArray(payload.lifeStates)) {
    throw new Error('NPC_POPULATION_CREATED: payload.characters dan payload.lifeStates wajib tersedia untuk replay');
  }
  if (payload.personalities !== undefined && !Array.isArray(payload.personalities)) {
    throw new Error('NPC_POPULATION_CREATED: payload.personalities harus array bila tersedia');
  }
  if (!Array.isArray(draft.lifeStates)) draft.lifeStates = [];
  const knownChars = new Set(draft.characters.map(x => x && x.identity && x.identity.id));
  const knownLife = new Set(draft.lifeStates.map(x => x && x.characterId));
  for (const character of payload.characters) {
    const id = character && character.identity && character.identity.id;
    if (typeof id !== 'string' || !id) throw new Error('NPC_POPULATION_CREATED: karakter dalam payload tidak valid');
    if (knownChars.has(id)) throw new Error('NPC_POPULATION_CREATED: karakter duplikat saat replay: ' + id);
    knownChars.add(id);
    draft.characters.push(canonicalClone(character));
  }
  for (const life of payload.lifeStates) {
    if (!isObject(life) || typeof life.characterId !== 'string' || !life.characterId) {
      throw new Error('NPC_POPULATION_CREATED: life state dalam payload tidak valid');
    }
    if (knownLife.has(life.characterId)) throw new Error('NPC_POPULATION_CREATED: life state duplikat saat replay: ' + life.characterId);
    knownLife.add(life.characterId);
    draft.lifeStates.push(canonicalClone(life));
  }
  if (Array.isArray(payload.personalities)) {
    if (!Array.isArray(draft.personalities)) draft.personalities = [];
    const knownPers = new Set(draft.personalities.map(x => x && x.characterId));
    for (const entry of payload.personalities) {
      if (!isObject(entry) || typeof entry.characterId !== 'string' || !entry.characterId) {
        throw new Error('NPC_POPULATION_CREATED: entri personality dalam payload tidak valid');
      }
      if (knownPers.has(entry.characterId)) throw new Error('NPC_POPULATION_CREATED: personality duplikat saat replay: ' + entry.characterId);
      knownPers.add(entry.characterId);
      draft.personalities.push(canonicalClone(entry));
    }
  }
}

const STATE_KEY_ORDER = ['worldId', 'rulesetVersion', 'currentTime', 'calendar', 'locations', 'characters', 'resources', 'factions', 'activeEvents', 'eventLog', 'revision', 'nextEventSeq', 'seed'];

function firstStateDifference(actual, expected) {
  if (!isObject(expected)) return { component: 'state', expected: expected ?? null, actual: canonicalClone(actual) };
  const keys = [...STATE_KEY_ORDER, ...Object.keys(expected).filter(k => !STATE_KEY_ORDER.includes(k)), ...Object.keys(actual).filter(k => !STATE_KEY_ORDER.includes(k) && !Object.prototype.hasOwnProperty.call(expected, k))];
  for (const key of keys) {
    let aStr = null;
    let eStr = null;
    try { aStr = stableStringify(actual[key] === undefined ? null : actual[key]); } catch { aStr = '<tidak dapat diserialisasi>'; }
    try { eStr = stableStringify(key in expected ? expected[key] : null); } catch { eStr = '<tidak dapat diserialisasi>'; }
    // Kunci yang absen di kedua sisi sama-sama null di sini dan tidak dianggap beda.
    if (aStr !== eStr) {
      return {
        component: key,
        expected: key in expected ? canonicalClone(expected[key]) : null,
        actual: key in actual ? canonicalClone(actual[key]) : null,
      };
    }
  }
  return null;
}

/**
 * Terapkan ulang event tercatat di atas snapshot awal.
 * @param {Object} initialSnapshot snapshot (atau WorldManager — snapshot()nya dipakai)
 * @param {Object[]} events event tercatat, berurutan menaik menurut tick
 * @param {Object} [options]
 * @param {Object<string, Function>} [options.reducers] reducer tambahan/pengganti per tipe: (draft, event, {clock}) => void
 * @param {string} [options.expectedHash] hash akhir yang diharapkan
 * @param {Object} [options.expectedState] state akhir yang diharapkan
 * @param {{hash?: string, state?: Object}} [options.expected] alias expectedHash/expectedState
 * @returns {{ok: boolean, applied: number, state: Object|null, finalHash: string|null,
 *            firstFailure: {index: number, eventId: string|null, code: string, message: string}|null,
 *            firstDifference: {component: string, expected: any, actual: any}|null}}
 */
export function replayEvents(initialSnapshot, events, options = {}) {
  if (!Array.isArray(events)) throw new TypeError('replayEvents: events harus berupa array');
  const registry = { ...DEFAULT_REPLAY_REDUCERS, ...(options.reducers || {}) };
  const tx = new TransactionManager(null);

  // --- resolve snapshot awal (tanpa menyentuh manager eksternal mana pun) ---
  let snapshot = initialSnapshot;
  if (snapshot && typeof snapshot === 'object' && typeof snapshot.snapshot === 'function' && typeof snapshot.getState === 'function') {
    snapshot = snapshot.snapshot();
  }
  const snapErrors = validateSnapshot(snapshot);
  if (snapErrors.length > 0) {
    return failure(0, null, { index: -1, eventId: null, code: 'SNAPSHOT_INVALID', message: snapErrors.join('; ') });
  }
  let draft = canonicalClone(snapshot.state);
  const clock = new WorldClock(draft.calendar);
  tx.clock = clock;
  const existingIds = new Set(draft.eventLog.map(e => e.id));
  let lastTick = clock.tickOf(draft.currentTime);
  let applied = 0;

  for (let index = 0; index < events.length; index++) {
    const raw = events[index];
    const reportId = raw && typeof raw === 'object' && typeof raw.id === 'string' ? raw.id : null;
    const fail = (code, message) => failure(applied, canonicalClone(draft), { index, eventId: reportId, code, message });

    let normalized;
    try {
      normalized = tx.normalize(raw);
    } catch (err) {
      return fail('REPLAY_INVALID_EVENT', 'event tidak dapat diserialisasi kanonik: ' + String((err && err.message) ?? err));
    }
    if (!isObject(normalized)) return fail('REPLAY_INVALID_EVENT', 'event harus berupa objek');
    if (normalized.worldId !== draft.worldId) {
      return fail('REPLAY_WORLD_MISMATCH', 'event.worldId (' + String(normalized.worldId) + ') !== state.worldId (' + draft.worldId + ')');
    }
    if (typeof normalized.id === 'string' && existingIds.has(normalized.id)) {
      return fail('REPLAY_DUPLICATE_EVENT', 'event.id duplikat / sudah ada di snapshot: ' + normalized.id);
    }
    if (!clock.isValidTime(normalized.timestamp)) {
      return fail('REPLAY_INVALID_EVENT', 'event.timestamp tidak valid menurut kalender ruleset');
    }
    const eventTick = clock.tickOf(normalized.timestamp);
    if (eventTick < lastTick) {
      return fail('REPLAY_OUT_OF_ORDER', 'tick event (' + eventTick + ') lebih kecil dari tick terakhir (' + lastTick + '); urutan replay harus menaik');
    }
    const contractErrors = tx.validate(normalized, draft);
    if (contractErrors.length > 0) return fail('REPLAY_INVALID_EVENT', contractErrors.join('; '));

    const reducer = registry[normalized.type];
    if (typeof reducer !== 'function') {
      return fail('REPLAY_UNSUPPORTED', 'tipe event "' + String(normalized.type) + '" tidak didukung registry replay (didukung: ' + Object.keys(registry).join(', ') + '); replay dinyatakan gagal secara jujur, bukan pura-pura berhasil');
    }

    // Terapkan pada kandidat klon: kegagalan reducer tidak mengotori state yang dilaporkan.
    const candidate = canonicalClone(draft);
    try {
      reducer(candidate, canonicalClone(normalized), { clock });
    } catch (err) {
      return fail('REPLAY_REDUCER_FAILED', String((err && err.message) ?? err));
    }
    candidate.eventLog.push(canonicalClone(normalized));
    candidate.revision = (Number(candidate.revision) || 0) + 1;
    const seqMatch = /^evt_(\d+)$/.exec(normalized.id);
    if (seqMatch) candidate.nextEventSeq = Math.max(Number(candidate.nextEventSeq) || 1, Number(seqMatch[1]) + 1);

    const stateErrors = validateWorldState(candidate, clock);
    if (stateErrors.length > 0) return fail('REPLAY_STATE_INVALID', stateErrors.join('; '));

    draft = candidate;
    existingIds.add(normalized.id);
    lastTick = Math.max(lastTick, eventTick);
    applied++;
  }

  const finalHash = computeHash(draft);
  const expectedHash = options.expectedHash ?? (options.expected && options.expected.hash) ?? undefined;
  const expectedState = options.expectedState ?? (options.expected && options.expected.state) ?? undefined;

  let firstDifference = null;
  if (expectedState !== undefined) firstDifference = firstStateDifference(draft, expectedState);
  if (!firstDifference && expectedHash !== undefined && expectedHash !== finalHash) {
    firstDifference = { component: 'finalHash', expected: expectedHash, actual: finalHash };
  }
  if (firstDifference) {
    return { ok: false, applied, state: draft, finalHash, firstFailure: null, firstDifference };
  }
  return { ok: true, applied, state: draft, finalHash, firstFailure: null, firstDifference: null };
}
