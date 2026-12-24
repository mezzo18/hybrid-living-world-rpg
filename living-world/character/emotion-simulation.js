// Emotion Dynamics Foundation (M2.2.2) — stimulus terstruktur & decay
// deterministik untuk affect agregat valence/arousal (M2.2.1).
//
// Model tetap agregat (BUKAN emosi diskret): stimulusType adalah LABEL;
// efek psikologisnya adalah delta eksplisit yang dikirim caller — modul ini
// tidak pernah mengarang mapping label -> efek. Decay adalah parameter
// teknis awal kalibrasi (1 poin per jam dunia menuju baseline), bukan klaim
// ilmiah mengenai psikologi manusia.
//
// Batasan keras M2.2.2: emosi TIDAK memengaruhi scheduler/selectAction;
// tidak ada interpretasi AI; tidak ada subscriber/event-bus yang mengubah
// state di luar transaksi resmi. Semua perubahan lewat WorldManager
// dispatch (service) dan helper murni bersama dipakai reducer replay agar
// hasil service == hasil replay, tanpa RNG/Math.random/waktu sistem.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import {
  EMOTION_DEFAULT_VALENCE,
  EMOTION_DEFAULT_AROUSAL,
  createDefaultEmotion,
  validateEmotionEntry,
} from './emotion.js';

export const EMOTION_BASELINE_VALENCE = EMOTION_DEFAULT_VALENCE; // 50
export const EMOTION_BASELINE_AROUSAL = EMOTION_DEFAULT_AROUSAL; // 20
/** Poin decay per satu jam dunia penuh menuju baseline. */
export const EMOTION_DECAY_POINTS_PER_WORLD_HOUR = 1;
/** Rentang delta stimulus yang diterima dari caller. */
export const EMOTION_STIMULUS_DELTA_MIN = -100;
export const EMOTION_STIMULUS_DELTA_MAX = 100;

export const EMOTION_STIMULUS_FIELDS = Object.freeze([
  'characterId', 'stimulusType', 'valenceDelta', 'arousalDelta', 'sourceEventId', 'sourceCharacterId',
]);
export const EMOTION_STIMULUS_PAYLOAD_FIELDS = Object.freeze([
  'characterId', 'stimulusType', 'valenceDelta', 'arousalDelta', 'sourceCharacterId',
]);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

export function clampEmotionValue(value) {
  return Math.max(0, Math.min(100, value));
}

function assertManager(manager, fnName) {
  if (!manager || typeof manager.dispatchNew !== 'function' || typeof manager.getState !== 'function'
    || !manager.clock || !manager.clock.calendar || !Number.isInteger(manager.clock.calendar.minutesPerHour)) {
    throw new TypeError(fnName + ': manager wajib WorldManager (dengan dispatchNew/getState/clock)');
  }
}

function assertMinutesPerHour(minutesPerHour, fnName) {
  if (!Number.isInteger(minutesPerHour) || minutesPerHour <= 0) {
    throw new RangeError(fnName + ': minutesPerHour harus integer positif (dari manager.clock.calendar)');
  }
}

function assertTargetTick(targetTick, fnName) {
  if (!Number.isInteger(targetTick) || targetTick < 0) {
    throw new RangeError(fnName + ': targetTick harus integer >= 0');
  }
}

/**
 * Decay murni satu entri menuju baseline sampai targetTick.
 * - Jam penuh = floor((targetTick - lastUpdatedTick) / minutesPerHour);
 *   belum satu jam penuh -> entri dikembalikan apa adanya (clone).
 * - Nilai bergerak DECAY_POINTS per jam penuh, tidak pernah melewati baseline.
 * - lastUpdatedTick maju hanya sebesar jam penuh yang diproses; bila hasil
 *   akhir sudah di baseline, tick boleh maju sampai targetTick.
 * - lastStimulusType tidak berubah. Input tidak dimutasi.
 * @returns {Object} entri baru (selalu objek segar)
 */
export function computeDecayedEmotion(entry, targetTick, minutesPerHour) {
  const fn = 'computeDecayedEmotion';
  if (!isPlainObject(entry)) throw new TypeError(fn + ': entry wajib objek emosi');
  assertTargetTick(targetTick, fn);
  assertMinutesPerHour(minutesPerHour, fn);
  const out = canonicalClone(entry);
  const elapsed = targetTick - entry.lastUpdatedTick;
  if (elapsed < minutesPerHour) return out;
  const hours = Math.floor(elapsed / minutesPerHour);
  const steps = hours * EMOTION_DECAY_POINTS_PER_WORLD_HOUR;
  const move = (value, baseline) => (value < baseline
    ? Math.min(baseline, value + steps)
    : Math.max(baseline, value - steps));
  out.valence = move(entry.valence, EMOTION_BASELINE_VALENCE);
  out.arousal = move(entry.arousal, EMOTION_BASELINE_AROUSAL);
  const atBaseline = out.valence === EMOTION_BASELINE_VALENCE && out.arousal === EMOTION_BASELINE_AROUSAL;
  out.lastUpdatedTick = atBaseline ? targetTick : entry.lastUpdatedTick + hours * minutesPerHour;
  return out;
}

/**
 * Hasil stimulus murni: decay tertunda diterapkan lebih dulu (bila entri
 * sudah ada), lalu delta caller ditambahkan & di-clamp 0..100, lalu
 * lastUpdatedTick := targetTick dan lastStimulusType := stimulusType.
 * Tanpa entri -> baseline M2.2.1 pada targetTick sebagai titik awal decay.
 */
export function computeStimulusEmotion(existingEntry, stimulus, targetTick, minutesPerHour) {
  const fn = 'computeStimulusEmotion';
  assertTargetTick(targetTick, fn);
  assertMinutesPerHour(minutesPerHour, fn);
  const base = existingEntry
    ? computeDecayedEmotion(existingEntry, targetTick, minutesPerHour)
    : createDefaultEmotion(stimulus.characterId, { tick: targetTick });
  return {
    characterId: stimulus.characterId,
    valence: clampEmotionValue(base.valence + stimulus.valenceDelta),
    arousal: clampEmotionValue(base.arousal + stimulus.arousalDelta),
    lastUpdatedTick: targetTick,
    lastStimulusType: stimulus.stimulusType,
  };
}

/** Validasi struktural delta stimulus (dipakai service, reducer memvalidasi payload-nya sendiri dengan kode event). */
function validateStimulusFields(stimulus, fnName) {
  if (!isPlainObject(stimulus)) throw new TypeError(fnName + ': stimulus wajib objek {characterId, stimulusType, valenceDelta, arousalDelta, sourceEventId?, sourceCharacterId?}');
  for (const key of Object.keys(stimulus)) {
    if (!EMOTION_STIMULUS_FIELDS.includes(key)) {
      throw new TypeError(fnName + ': field stimulus tidak dikenal: ' + key + ' (field diizinkan: ' + EMOTION_STIMULUS_FIELDS.join(', ') + ')');
    }
  }
  if (typeof stimulus.characterId !== 'string' || stimulus.characterId.trim().length === 0) {
    throw new TypeError(fnName + ': characterId wajib string tidak kosong');
  }
  if (typeof stimulus.stimulusType !== 'string' || stimulus.stimulusType.trim().length === 0) {
    throw new TypeError(fnName + ': stimulusType wajib string tidak kosong');
  }
  for (const field of ['valenceDelta', 'arousalDelta']) {
    const v = stimulus[field];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < EMOTION_STIMULUS_DELTA_MIN || v > EMOTION_STIMULUS_DELTA_MAX) {
      throw new RangeError(fnName + ': ' + field + ' harus integer ' + EMOTION_STIMULUS_DELTA_MIN + '..' + EMOTION_STIMULUS_DELTA_MAX + ' (diterima: ' + String(v) + ')');
    }
  }
  if (stimulus.sourceEventId !== undefined
    && (typeof stimulus.sourceEventId !== 'string' || stimulus.sourceEventId.trim().length === 0)) {
    throw new TypeError(fnName + ': sourceEventId bila tersedia harus string tidak kosong');
  }
  if (stimulus.sourceCharacterId !== undefined
    && (typeof stimulus.sourceCharacterId !== 'string' || stimulus.sourceCharacterId.trim().length === 0)) {
    throw new TypeError(fnName + ': sourceCharacterId bila tersedia harus string tidak kosong');
  }
}

/**
 * Terapkan satu stimulus ke draft state (dipakai mutator service). Reducer
 * replay melakukan validasi event-nya sendiri lalu memanggil helper yang
 * sama untuk perhitungan, sehingga service dan replay tidak bisa berbeda.
 * Mengembalikan entri hasil. Draft adalah state yang boleh diubah mutator.
 */
export function applyEmotionStimulusToDraft(draft, stimulus, targetTick, minutesPerHour) {
  const fn = 'applyEmotionStimulusToDraft';
  validateStimulusFields(stimulus, fn);
  assertTargetTick(targetTick, fn);
  assertMinutesPerHour(minutesPerHour, fn);
  if (!Array.isArray(draft.emotions)) draft.emotions = [];
  const index = draft.emotions.findIndex(x => x && x.characterId === stimulus.characterId);
  const existing = index >= 0 ? draft.emotions[index] : null;
  if (existing) {
    const check = validateEmotionEntry(existing, 'emotions[' + index + ']');
    if (!check.valid) throw new Error('EMOTION_ENTRY_INVALID: entri emosi tersimpan tidak valid pada ' + check.errors[0].path);
  }
  const result = computeStimulusEmotion(existing, stimulus, targetTick, minutesPerHour);
  if (index >= 0) draft.emotions[index] = result;
  else draft.emotions.push(result);
  return result;
}

/**
 * Terapkan decay ke seluruh entri tersimpan pada draft (dipakai mutator
 * service & reducer). Tidak menciptakan entri baru. Mengembalikan daftar
 * characterId yang berubah (nilai bergerak atau tick maju oleh jam penuh
 * yang diproses). Draft adalah state yang boleh diubah mutator.
 */
export function applyEmotionDecayToDraft(draft, targetTick, minutesPerHour) {
  const fn = 'applyEmotionDecayToDraft';
  assertTargetTick(targetTick, fn);
  assertMinutesPerHour(minutesPerHour, fn);
  if (!Array.isArray(draft.emotions)) return [];
  const changed = [];
  draft.emotions = draft.emotions.map((entry, i) => {
    const check = validateEmotionEntry(entry, 'emotions[' + i + ']');
    if (!check.valid) throw new Error('EMOTION_ENTRY_INVALID: entri emosi tersimpan tidak valid pada ' + check.errors[0].path);
    if (targetTick - entry.lastUpdatedTick < minutesPerHour) return entry;
    const decayed = computeDecayedEmotion(entry, targetTick, minutesPerHour);
    if (decayed.valence !== entry.valence || decayed.arousal !== entry.arousal
      || decayed.lastUpdatedTick !== entry.lastUpdatedTick) {
      changed.push(entry.characterId);
    }
    return decayed;
  });
  return changed;
}

/**
 * Berikan stimulus terstruktur kepada satu NPC lewat transaksi resmi.
 * Waktu stimulus adalah waktu dunia SAAT INI (input tidak membawa tick,
 * sehingga tidak ada stimulus masa lalu/masa depan yang diterima).
 * @returns hasil dispatch WorldManager ({ok, errors, errorDetails, event, state})
 * @throws TypeError/RangeError untuk input tidak valid (state tidak disentuh),
 *         Error EMOTION_CHARACTER_NOT_FOUND / EMOTION_SOURCE_CHARACTER_NOT_FOUND.
 */
export function applyEmotionStimulus(manager, stimulus) {
  const fn = 'applyEmotionStimulus';
  assertManager(manager, fn);
  validateStimulusFields(stimulus, fn);
  const state = manager.getState();
  const knownIds = new Set(state.characters.map(c => c && c.identity && c.identity.id).filter(x => typeof x === 'string'));
  if (!knownIds.has(stimulus.characterId)) {
    throw new Error('EMOTION_CHARACTER_NOT_FOUND: karakter tidak terdaftar: ' + stimulus.characterId);
  }
  if (stimulus.sourceCharacterId !== undefined && !knownIds.has(stimulus.sourceCharacterId)) {
    throw new Error('EMOTION_SOURCE_CHARACTER_NOT_FOUND: sourceCharacterId tidak merujuk karakter terdaftar: ' + stimulus.sourceCharacterId);
  }
  const targetTick = state.currentTime.tick;
  const minutesPerHour = manager.clock.calendar.minutesPerHour;
  const payload = {
    characterId: stimulus.characterId,
    stimulusType: stimulus.stimulusType,
    valenceDelta: stimulus.valenceDelta,
    arousalDelta: stimulus.arousalDelta,
    ...(stimulus.sourceCharacterId !== undefined ? { sourceCharacterId: stimulus.sourceCharacterId } : {}),
  };
  return manager.dispatchNew(
    {
      type: 'EMOTION_STIMULUS_APPLIED',
      targetIds: [stimulus.characterId],
      causeType: 'SYSTEM',
      causeEventIds: stimulus.sourceEventId !== undefined ? [stimulus.sourceEventId] : [],
      payload,
      effects: [{ system: 'psychology-engine', description: 'Stimulus emosi ' + stimulus.stimulusType + ' diterapkan pada ' + stimulus.characterId }],
    },
    draft => { applyEmotionStimulusToDraft(draft, payload, targetTick, minutesPerHour); },
  );
}

/**
 * Jalankan decay tertunda untuk seluruh entri emosi tersimpan sampai tick
 * dunia saat ini. Hanya entri yang sudah ada di WorldState.emotions yang
 * diproses — tidak membuat entri baru. Bila tidak ada perubahan, TIDAK ada
 * event/revision/hash baru.
 * @returns {{ok: boolean, event: Object|null, changedCharacterIds: string[], ...}} hasil dispatch bila event diterbitkan, atau no-op eksplisit.
 */
export function advanceEmotionDecay(manager) {
  const fn = 'advanceEmotionDecay';
  assertManager(manager, fn);
  const targetTick = manager.currentTime.tick;
  const minutesPerHour = manager.clock.calendar.minutesPerHour;
  const probe = manager.getState();
  const probeChanged = (() => {
    const draft = canonicalClone(probe);
    return applyEmotionDecayToDraft(draft, targetTick, minutesPerHour);
  })();
  if (probeChanged.length === 0) {
    return { ok: true, errors: [], errorDetails: [], event: null, state: probe, changedCharacterIds: [] };
  }
  const result = manager.dispatchNew(
    {
      type: 'EMOTION_DECAY_APPLIED',
      targetIds: probeChanged,
      causeType: 'SYSTEM',
      payload: { targetTick },
      effects: [{ system: 'psychology-engine', description: 'Decay emosi diterapkan sampai tick ' + targetTick + ' untuk ' + probeChanged.length + ' entri' }],
    },
    draft => { applyEmotionDecayToDraft(draft, targetTick, minutesPerHour); },
  );
  return { ...result, changedCharacterIds: result.ok ? probeChanged : [] };
}
