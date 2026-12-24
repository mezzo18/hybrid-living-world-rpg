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
import { validatePersonalityEntry } from '../character/personality.js';
import { validateEmotionEntry } from '../character/emotion.js';
import {
  EMOTION_STIMULUS_PAYLOAD_FIELDS,
  applyEmotionStimulusToDraft,
  computeDecayedEmotion,
} from '../character/emotion-simulation.js';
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
  EMOTION_STIMULUS_APPLIED: emotionStimulusAppliedReducer,
  EMOTION_DECAY_APPLIED: emotionDecayAppliedReducer,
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
 * M2.1.1 replay NPC_POPULATION_CREATED — integrity-hardened.
 *
 * Ketentuan replay untuk event populasi:
 * - payload.characters, payload.lifeStates, payload.personalities WAJIB
 *   tersedia sebagai array tidak kosong dengan jumlah entri yang sama.
 *   Personality TIDAK PERNAH dikarang/di-default-kan di sini: event historis
 *   yang payload-nya tidak lengkap gagal eksplisit (kebijakan replay lama).
 *   Default netral hanya berlaku lewat migrasi SNAPSHOT dan API baca.
 * - Bijeksi lengkap: setiap karakter dalam payload memiliki tepat satu
 *   CharacterState, tepat satu LifeState, dan tepat satu Personality entry;
 *   tidak ada entri yatim/duplikat; ID tidak boleh sudah ada di state.
 * - Konsistensi event: payload.count (bila ada) == jumlah karakter;
 *   payload.characterIds (bila ada) == daftar ID payload sesuai urutan;
 *   event.targetIds == daftar ID tersebut.
 * - Trait personality divalidasi penuh via validatePersonalityEntry
 *   (lima trait integer 0..100, field bermasalah ditunjuk di pesan error).
 * - ATOMIK: seluruh payload divalidasi SEBELUM draft diubah. Satu kesalahan
 *   → throw dengan kode jelas dan draft tidak disentuh sama sekali.
 * - M2.2.1 (aditif, kompatibel): payload.emotions HANYA diterapkan bila ada.
 *   Event historis pra-M2.2.0 tanpa field emotions direplay persis seperti
 *   kebijakan M2.1.1 — reducer TIDAK mengarang emosi saat replay dan TIDAK
 *   mengasumsikan seluruh event lama membawa emosi (kebijakan kompatibilitas
 *   replay penuh ditangani pada M2.2.3). Bila emotions hadir, ia divalidasi
 *   penuh: jumlah sama dengan characters, entri valid via
 *   validateEmotionEntry, bijeksi ke karakter payload, tanpa duplikat, dan
 *   tidak bentrok dengan emosi yang sudah ada di state.
 */
export function npcPopulationCreatedReducer(draft, event) {
  const payload = event.payload;
  const fail = (code, message) => { throw new Error(code + ': ' + message); };

  // --- FASE VALIDASI (draft belum disentuh) ---
  if (!isObject(payload)) {
    fail('PERSONALITY_PAYLOAD_MISSING', 'payload NPC_POPULATION_CREATED wajib objek berisi characters, lifeStates, dan personalities');
  }
  if (!Array.isArray(payload.characters) || payload.characters.length === 0) {
    fail('NPC_POPULATION_PAYLOAD_MISSING', 'payload.characters wajib berupa array tidak kosong untuk replay');
  }
  if (!Array.isArray(payload.lifeStates) || payload.lifeStates.length === 0) {
    fail('LIFE_STATE_PAYLOAD_MISSING', 'payload.lifeStates wajib berupa array tidak kosong untuk replay');
  }
  if (!Array.isArray(payload.personalities) || payload.personalities.length === 0) {
    fail('PERSONALITY_PAYLOAD_MISSING', 'payload.personalities wajib berupa array tidak kosong untuk replay (personality replay tidak pernah dikarang)');
  }
  const characters = payload.characters;
  const lifeStates = payload.lifeStates;
  const personalities = payload.personalities;
  if (lifeStates.length !== characters.length) {
    fail('LIFE_STATE_COUNT_MISMATCH', 'jumlah lifeStates (' + lifeStates.length + ') != jumlah characters (' + characters.length + ')');
  }
  if (personalities.length !== characters.length) {
    fail('PERSONALITY_COUNT_MISMATCH', 'jumlah personalities (' + personalities.length + ') != jumlah characters (' + characters.length + ')');
  }
  // M2.2.1: emotions opsional-aditif — bila field ada, jumlah wajib cocok.
  const hasEmotions = payload.emotions !== undefined;
  const emotions = hasEmotions ? payload.emotions : null;
  if (hasEmotions && (!Array.isArray(emotions) || emotions.length !== characters.length)) {
    fail('EMOTION_COUNT_MISMATCH', 'jumlah emotions (' + (Array.isArray(emotions) ? emotions.length : 'bukan array') + ') != jumlah characters (' + characters.length + ')');
  }
  if (payload.count !== undefined && payload.count !== characters.length) {
    fail('NPC_POPULATION_COUNT_MISMATCH', 'payload.count (' + String(payload.count) + ') != jumlah characters (' + characters.length + ')');
  }

  const existingCharIds = new Set(draft.characters.map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  const existingLifeIds = new Set((Array.isArray(draft.lifeStates) ? draft.lifeStates : []).map(x => x && x.characterId).filter(x => typeof x === 'string'));
  const existingPersIds = new Set((Array.isArray(draft.personalities) ? draft.personalities : []).map(x => x && x.characterId).filter(x => typeof x === 'string'));
  const existingEmotionIds = new Set((Array.isArray(draft.emotions) ? draft.emotions : []).map(x => x && x.characterId).filter(x => typeof x === 'string'));

  const ids = [];
  const charSet = new Set();
  characters.forEach((character, i) => {
    const id = character && character.identity ? character.identity.id : undefined;
    if (typeof id !== 'string' || id.trim().length === 0 || id !== id.trim()) {
      fail('NPC_CHARACTER_ID_INVALID', 'payload.characters[' + i + '].identity.id tidak valid (string tidak kosong tanpa spasi tepi)');
    }
    if (charSet.has(id)) fail('NPC_DUPLICATE', 'id karakter duplikat dalam payload: ' + id);
    if (existingCharIds.has(id) || existingLifeIds.has(id) || existingPersIds.has(id) || existingEmotionIds.has(id)) {
      fail('NPC_DUPLICATE', 'id karakter sudah ada di state sebelum event: ' + id);
    }
    charSet.add(id);
    ids.push(id);
  });

  if (payload.characterIds !== undefined) {
    const ok = Array.isArray(payload.characterIds)
      && payload.characterIds.length === ids.length
      && payload.characterIds.every((x, i) => x === ids[i]);
    if (!ok) fail('NPC_POPULATION_CHARACTER_IDS_MISMATCH', 'payload.characterIds harus sama dengan daftar ID payload.characters sesuai urutan');
  }
  const targetIdsOk = Array.isArray(event.targetIds)
    && event.targetIds.length === ids.length
    && event.targetIds.every((x, i) => x === ids[i]);
  if (!targetIdsOk) {
    fail('NPC_POPULATION_TARGET_IDS_MISMATCH', 'event.targetIds harus sama dengan daftar ID karakter yang dibuat sesuai urutan');
  }

  const lifeSet = new Set();
  lifeStates.forEach((life, i) => {
    const cid = life ? life.characterId : undefined;
    if (typeof cid !== 'string' || cid.trim().length === 0) {
      fail('LIFE_STATE_CHARACTER_MISMATCH', 'payload.lifeStates[' + i + '].characterId wajib string tidak kosong');
    }
    if (!charSet.has(cid)) {
      fail('LIFE_STATE_CHARACTER_MISMATCH', 'payload.lifeStates[' + i + '].characterId tidak merujuk karakter dalam payload: ' + cid);
    }
    if (lifeSet.has(cid)) fail('LIFE_STATE_DUPLICATE', 'lifeState duplikat dalam payload untuk karakter: ' + cid);
    lifeSet.add(cid);
  });
  for (const id of ids) {
    if (!lifeSet.has(id)) fail('LIFE_STATE_CHARACTER_MISMATCH', 'karakter tanpa lifeState dalam payload: ' + id);
  }

  const persSet = new Set();
  personalities.forEach((entry, i) => {
    const res = validatePersonalityEntry(entry, 'payload.personalities[' + i + ']');
    if (!res.valid) {
      const first = res.errors[0];
      fail('PERSONALITY_TRAIT_INVALID', 'personality tidak valid pada ' + first.path + ' (' + first.code + ', diharapkan ' + first.expected + ', diterima ' + JSON.stringify(first.actual) + ')');
    }
    const cid = entry.characterId;
    if (!charSet.has(cid)) {
      fail('PERSONALITY_CHARACTER_MISMATCH', 'payload.personalities[' + i + '].characterId tidak merujuk karakter dalam payload: ' + cid);
    }
    if (persSet.has(cid)) fail('PERSONALITY_DUPLICATE', 'personality duplikat dalam payload untuk karakter: ' + cid);
    persSet.add(cid);
  });
  for (const id of ids) {
    if (!persSet.has(id)) fail('PERSONALITY_CHARACTER_MISMATCH', 'karakter tanpa personality dalam payload: ' + id);
  }

  // M2.2.1 validasi emosi (hanya bila payload membawanya — fase validasi).
  if (hasEmotions) {
    const emotionSet = new Set();
    emotions.forEach((entry, i) => {
      const res = validateEmotionEntry(entry, 'payload.emotions[' + i + ']');
      if (!res.valid) {
        const first = res.errors[0];
        fail('EMOTION_ENTRY_INVALID', 'emosi tidak valid pada ' + first.path + ' (' + first.code + ', diharapkan ' + first.expected + ', diterima ' + JSON.stringify(first.actual) + ')');
      }
      const cid = entry.characterId;
      if (!charSet.has(cid)) {
        fail('EMOTION_CHARACTER_MISMATCH', 'payload.emotions[' + i + '].characterId tidak merujuk karakter dalam payload: ' + cid);
      }
      if (emotionSet.has(cid)) fail('EMOTION_DUPLICATE', 'emosi duplikat dalam payload untuk karakter: ' + cid);
      if (existingEmotionIds.has(cid)) fail('EMOTION_DUPLICATE', 'emosi untuk karakter sudah ada di state sebelum event: ' + cid);
      emotionSet.add(cid);
    });
    for (const id of ids) {
      if (!emotionSet.has(id)) fail('EMOTION_CHARACTER_MISMATCH', 'karakter tanpa emosi dalam payload: ' + id);
    }
  }

  // --- FASE TERAPKAN (seluruh validasi lulus; payload diterapkan apa adanya) ---
  if (!Array.isArray(draft.lifeStates)) draft.lifeStates = [];
  if (!Array.isArray(draft.personalities)) draft.personalities = [];
  if (hasEmotions && !Array.isArray(draft.emotions)) draft.emotions = [];
  for (const character of characters) draft.characters.push(canonicalClone(character));
  for (const life of lifeStates) draft.lifeStates.push(canonicalClone(life));
  for (const entry of personalities) draft.personalities.push(canonicalClone(entry));
  if (hasEmotions) for (const entry of emotions) draft.emotions.push(canonicalClone(entry));
}

/**
 * M2.2.2 replay EMOTION_STIMULUS_APPLIED — seluruh payload divalidasi
 * SEBELUM draft diubah (atomik), lalu hasil dihitung memakai helper murni
 * yang sama dengan service (decay tertunda -> delta -> clamp). Ketentuan:
 * targetIds tepat [characterId]; karakter & sourceCharacterId (bila ada)
 * harus terdaftar pada draft; delta integer -100..100; timestamp event
 * harus sama dengan waktu dunia draft saat reducer dijalankan (tidak ada
 * stimulus masa lalu/masa depan). sourceEventId dicatat di
 * event.cause.eventIds oleh service (kontrak TM), bukan di payload.
 */
export function emotionStimulusAppliedReducer(draft, event, ctx) {
  const clock = ctx && ctx.clock;
  const payload = event.payload;
  const fail = (code, message) => { throw new Error(code + ': ' + message); };
  if (!clock || typeof clock.tickOf !== 'function') fail('EMOTION_CLOCK_MISSING', 'reducer emosi membutuhkan clock ruleset');
  if (!isObject(payload)) fail('EMOTION_STIMULUS_PAYLOAD_INVALID', 'payload EMOTION_STIMULUS_APPLIED wajib objek');
  for (const key of Object.keys(payload)) {
    if (!EMOTION_STIMULUS_PAYLOAD_FIELDS.includes(key)) {
      fail('EMOTION_STIMULUS_PAYLOAD_INVALID', 'field payload tidak dikenal: ' + key + ' (field diizinkan: ' + EMOTION_STIMULUS_PAYLOAD_FIELDS.join(', ') + ')');
    }
  }
  const { characterId, stimulusType, valenceDelta, arousalDelta, sourceCharacterId } = payload;
  if (typeof characterId !== 'string' || characterId.trim().length === 0) {
    fail('EMOTION_STIMULUS_PAYLOAD_INVALID', 'payload.characterId wajib string tidak kosong');
  }
  if (typeof stimulusType !== 'string' || stimulusType.trim().length === 0) {
    fail('EMOTION_STIMULUS_PAYLOAD_INVALID', 'payload.stimulusType wajib string tidak kosong');
  }
  for (const [field, value] of [['valenceDelta', valenceDelta], ['arousalDelta', arousalDelta]]) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < -100 || value > 100) {
      fail('EMOTION_DELTA_INVALID', 'payload.' + field + ' harus integer -100..100 (diterima: ' + String(value) + ')');
    }
  }
  if (sourceCharacterId !== undefined && (typeof sourceCharacterId !== 'string' || sourceCharacterId.trim().length === 0)) {
    fail('EMOTION_STIMULUS_PAYLOAD_INVALID', 'payload.sourceCharacterId bila tersedia harus string tidak kosong');
  }
  const charSet = new Set(draft.characters.map(x => x && x.identity && x.identity.id).filter(x => typeof x === 'string'));
  if (!charSet.has(characterId)) fail('EMOTION_CHARACTER_NOT_FOUND', 'karakter tidak terdaftar pada draft: ' + characterId);
  if (sourceCharacterId !== undefined && !charSet.has(sourceCharacterId)) {
    fail('EMOTION_SOURCE_CHARACTER_NOT_FOUND', 'sourceCharacterId tidak merujuk karakter terdaftar pada draft: ' + sourceCharacterId);
  }
  if (!Array.isArray(event.targetIds) || event.targetIds.length !== 1 || event.targetIds[0] !== characterId) {
    fail('EMOTION_TARGET_MISMATCH', 'event.targetIds harus tepat [characterId]');
  }
  const targetTick = clock.tickOf(draft.currentTime);
  if (!clock.isValidTime(event.timestamp) || clock.tickOf(event.timestamp) !== targetTick) {
    fail('EMOTION_TIMESTAMP_MISMATCH', 'timestamp event harus sama dengan waktu dunia draft saat reducer dijalankan (tick ' + targetTick + ')');
  }
  const existingEmotions = Array.isArray(draft.emotions) ? draft.emotions : [];
  const existingIndex = existingEmotions.findIndex(x => x && x.characterId === characterId);
  if (existingIndex >= 0) {
    const res = validateEmotionEntry(existingEmotions[existingIndex], 'emotions[' + existingIndex + ']');
    if (!res.valid) fail('EMOTION_ENTRY_INVALID', 'entri emosi tersimpan tidak valid pada ' + res.errors[0].path);
  }
  applyEmotionStimulusToDraft(draft, payload, targetTick, clock.calendar.minutesPerHour);
}

/**
 * M2.2.2 replay EMOTION_DECAY_APPLIED — targetTick wajib sama dengan tick
 * dunia draft; reducer menjalankan decay deterministik yang sama dengan
 * service atas entri yang SUDAH ada (tidak pernah menciptakan entri baru).
 * Event yang tidak akan mengubah apa pun ditolak (EMOTION_DECAY_NOOP):
 * service tidak pernah menerbitkan event no-op, jadi replay jujur gagal
 * pada payload semacam itu alih-alih pura-pura berhasil.
 */
export function emotionDecayAppliedReducer(draft, event, ctx) {
  const clock = ctx && ctx.clock;
  const payload = event.payload;
  const fail = (code, message) => { throw new Error(code + ': ' + message); };
  if (!clock || typeof clock.tickOf !== 'function') fail('EMOTION_CLOCK_MISSING', 'reducer emosi membutuhkan clock ruleset');
  if (!isObject(payload)) fail('EMOTION_DECAY_PAYLOAD_INVALID', 'payload EMOTION_DECAY_APPLIED wajib objek {targetTick}');
  for (const key of Object.keys(payload)) {
    if (key !== 'targetTick') fail('EMOTION_DECAY_PAYLOAD_INVALID', 'field payload tidak dikenal: ' + key);
  }
  const { targetTick } = payload;
  if (!Number.isInteger(targetTick) || targetTick < 0) {
    fail('EMOTION_DECAY_PAYLOAD_INVALID', 'payload.targetTick harus integer >= 0');
  }
  const currentTick = clock.tickOf(draft.currentTime);
  if (targetTick !== currentTick) {
    fail('EMOTION_DECAY_TICK_MISMATCH', 'payload.targetTick (' + targetTick + ') harus sama dengan tick dunia draft (' + currentTick + ')');
  }
  if (!clock.isValidTime(event.timestamp) || clock.tickOf(event.timestamp) !== targetTick) {
    fail('EMOTION_TIMESTAMP_MISMATCH', 'timestamp event harus sama dengan targetTick');
  }
  const minutesPerHour = clock.calendar.minutesPerHour;
  const existing = Array.isArray(draft.emotions) ? draft.emotions : [];
  // Fase validasi/hitung: tentukan hasil tiap entri SEBELUM draft diubah.
  const planned = existing.map((entry, i) => {
    const res = validateEmotionEntry(entry, 'emotions[' + i + ']');
    if (!res.valid) fail('EMOTION_ENTRY_INVALID', 'entri emosi tersimpan tidak valid pada ' + res.errors[0].path);
    return computeDecayedEmotion(entry, targetTick, minutesPerHour);
  });
  const anyChange = planned.some((entry, i) => entry.valence !== existing[i].valence
    || entry.arousal !== existing[i].arousal || entry.lastUpdatedTick !== existing[i].lastUpdatedTick);
  if (!anyChange) fail('EMOTION_DECAY_NOOP', 'event decay tidak mengubah entri mana pun; event no-op tidak boleh diterbitkan');
  // Fase terapkan.
  draft.emotions = planned;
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
