// Biology simulation (Blueprint v1.4 §77.4, batch B4): evaluator
// drift murni, draft helpers bersama service & reducer (payload
// menyimpan after-state persis; reducer tidak menghitung ulang
// rate), dan layanan transaksi resmi NEED_DRIFT_APPLIED,
// NEED_THRESHOLD_CROSSED, HEALTH_CHANGED, CHARACTER_INCAPACITATED,
// CHARACTER_DIED, LIFECYCLE_ADVANCED. deceased bersifat terminal.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import {
  HEALTH_PENALTY_CADENCE_TICKS,
  HEALTH_PENALTY_MILLI_PER_CADENCE,
  HEALTH_PENALTY_NEED_THRESHOLD_MILLI,
  LEGACY_COMPAT_PROFILE_ID,
  MAX_NEED_MILLI,
  computeDrift,
  computeThresholdCrossingTick,
  evaluateThresholdTransitions,
  resolveNeedDefinitions,
} from './biology-rules.js';
import { validateLifeStateV2 } from './life-state-schema.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const BIOLOGY_EVENT_TYPES = Object.freeze([
  'NEED_DRIFT_APPLIED', 'NEED_THRESHOLD_CROSSED', 'HEALTH_CHANGED',
  'CHARACTER_INCAPACITATED', 'CHARACTER_DIED', 'LIFECYCLE_ADVANCED',
]);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}
function codedError(code, message) {
  const err = new Error(code + ': ' + message);
  err.code = code;
  return err;
}
function assertManager(manager, fn) {
  if (!manager || typeof manager.getState !== 'function' || typeof manager.dispatchNew !== 'function') {
    throw new TypeError(fn + ': manager wajib WorldManager (dengan getState/dispatchNew)');
  }
}
// Koreksi Tahap G: precondition dibaca lewat SystemReadView character-engine.
function biologyView(manager, domains = ['character.biology', 'character.identity', 'world.time']) {
  const { view, revision } = createManagerReadView(manager, 'character-engine');
  const state = { currentTime: { tick: 0 } };
  if (domains.includes('character.biology')) state.lifeStatesV2 = view.read('character.biology');
  if (domains.includes('character.identity')) state.characters = view.read('character.identity');
  if (domains.includes('character.needs')) {
    const needs = view.read('character.needs');
    state.lifeStates = needs.lifeStates;
    state.lifeStatesV2 = needs.lifeStatesV2;
  }
  if (domains.includes('world.time')) state.currentTime = view.read('world.time').currentTime;
  return { state, revision };
}
function freshLifeStateV2(manager, characterId) {
  return canonicalClone(findLifeStateV2(biologyView(manager, ['character.biology']).state, characterId));
}
function resolvePolicy(options = {}) {
  const registry = resolveNeedDefinitions(options.needDefinitions ?? null);
  const policyVersion = options.policyVersion ?? LEGACY_COMPAT_PROFILE_ID;
  if (!isNonEmptyString(policyVersion)) {
    throw new TypeError('policyVersion wajib string tidak kosong');
  }
  return { registry, policyVersion };
}

/** Entri LifeStateV2 (referensi langsung ke state/draft) atau null. */
export function findLifeStateV2(state, characterId) {
  if (!state || !Array.isArray(state.lifeStatesV2)) return null;
  return state.lifeStatesV2.find(e => e && e.characterId === characterId) ?? null;
}

function requireEntryInDraft(draft, characterId) {
  const entry = findLifeStateV2(draft, characterId);
  if (!entry) {
    throw codedError('BIOLOGY_LIFE_STATE_NOT_FOUND', 'LifeStateV2 tidak ditemukan untuk karakter: ' + characterId);
  }
  return entry;
}

/**
 * Evaluator murni (§77.4 evaluateNeeds inti): proyeksikan drift,
 * threshold crossing bertick eksak, penalti kesehatan per cadence
 * 60 tick, dan kematian, dari satu entri V2 TANPA mutasi. fromTick
 * wajib sama dengan entry.lastUpdatedTick (mencegah drift ganda).
 * Entri deceased → proyeksi beku (skipped:'deceased').
 */
export function evaluateLifeStateV2(entry, fromTick, toTick, options = {}) {
  if (!isPlainObject(entry)) throw new TypeError('evaluateLifeStateV2: entry wajib LifeStateV2');
  if (!Number.isSafeInteger(fromTick) || fromTick < 0 || !Number.isSafeInteger(toTick) || toTick < fromTick) {
    throw new RangeError('evaluateLifeStateV2: wajib 0 <= fromTick <= toTick integer');
  }
  const { registry } = resolvePolicy(options);
  const check = validateLifeStateV2(entry, { needDefinitions: registry });
  if (!check.valid) {
    throw codedError('BIOLOGY_LIFE_STATE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (entry.lastUpdatedTick !== fromTick) {
    throw codedError('BIOLOGY_INTERVAL_MISMATCH',
      'fromTick (' + fromTick + ') wajib sama dengan entry.lastUpdatedTick (' + entry.lastUpdatedTick + ')');
  }
  const needs = {};
  for (const def of registry.list()) {
    const n = entry.needs[def.id];
    needs[def.id] = {
      valueMilli: n.valueMilli,
      remainderNumerator: n.remainderNumerator,
      lastUpdatedTick: toTick,
      thresholdFlags: { ...n.thresholdFlags },
    };
  }
  const crossings = [];
  const healthPenalties = [];
  let healthMilli = entry.healthMilli;
  let status = entry.status;
  let deathTick = null;
  if (status === 'deceased') {
    return {
      needsAfter: needs, healthMilliAfter: healthMilli, statusAfter: status,
      crossings, healthPenalties, deathTick, skipped: 'deceased',
    };
  }
  // Subsegmen berakhir di setiap batas cadence 60 dan di toTick.
  const boundaries = [];
  for (let t = Math.floor(fromTick / HEALTH_PENALTY_CADENCE_TICKS) * HEALTH_PENALTY_CADENCE_TICKS + HEALTH_PENALTY_CADENCE_TICKS;
    t < toTick; t += HEALTH_PENALTY_CADENCE_TICKS) {
    boundaries.push(t);
  }
  boundaries.push(toTick);
  let cursor = fromTick;
  for (const boundary of boundaries) {
    const delta = boundary - cursor;
    if (delta > 0) {
      for (const def of registry.list()) {
        const before = { ...needs[def.id] };
        const drifted = computeDrift(before.valueMilli, before.remainderNumerator,
          def.driftNumeratorPerMinute, def.driftDenominator, delta);
        const { flags, crossings: crossed } = evaluateThresholdTransitions(
          before.valueMilli, drifted.valueMilli, before.thresholdFlags, def);
        const ruleByEffect = new Map(def.thresholdRules.map(r => [r.effectId + '|' + r.direction + '|' + r.thresholdMilli, r]));
        for (const c of crossed) {
          const rule = ruleByEffect.get(c.effectId + '|' + c.direction + '|' + c.thresholdMilli);
          const tick = computeThresholdCrossingTick(
            before.valueMilli, before.remainderNumerator, def, rule, cursor) ?? boundary;
          const atTick = computeDrift(before.valueMilli, before.remainderNumerator,
            def.driftNumeratorPerMinute, def.driftDenominator, Math.max(0, tick - cursor));
          crossings.push({
            needId: def.id, effectId: c.effectId, thresholdMilli: c.thresholdMilli,
            direction: c.direction, tick, valueMilli: atTick.valueMilli,
          });
        }
        needs[def.id] = {
          valueMilli: drifted.valueMilli,
          remainderNumerator: drifted.remainderNumerator,
          lastUpdatedTick: boundary,
          thresholdFlags: flags,
        };
      }
    }
    // Penalti kesehatan dievaluasi SETELAH drift, SEBELUM aksi (§77.2),
    // sekali per cadence 60 yang selesai — bukan per need.
    if (boundary % HEALTH_PENALTY_CADENCE_TICKS === 0 && boundary > fromTick) {
      const hunger = needs.hunger ? needs.hunger.valueMilli : 0;
      const thirst = needs.thirst ? needs.thirst.valueMilli : 0;
      if (hunger >= HEALTH_PENALTY_NEED_THRESHOLD_MILLI || thirst >= HEALTH_PENALTY_NEED_THRESHOLD_MILLI) {
        healthMilli = Math.max(0, healthMilli - HEALTH_PENALTY_MILLI_PER_CADENCE);
        healthPenalties.push({ tick: boundary, healthMilliAfter: healthMilli });
        if (healthMilli === 0) {
          status = 'deceased';
          deathTick = boundary;
          break;
        }
      }
    }
    cursor = boundary;
  }
  for (const id of Object.keys(needs)) needs[id].lastUpdatedTick = toTick;
  crossings.sort((a, b) => (a.tick - b.tick)
    || (a.thresholdMilli - b.thresholdMilli)
    || (a.effectId < b.effectId ? -1 : (a.effectId > b.effectId ? 1 : 0))
    || (a.needId < b.needId ? -1 : (a.needId > b.needId ? 1 : 0)));
  return { needsAfter: needs, healthMilliAfter: healthMilli, statusAfter: status, crossings, healthPenalties, deathTick };
}

/**
 * evaluateNeeds(characterId, fromTick, toTick, readView) (§77.4):
 * proyeksi murni dari readView (state), tanpa mutasi apa pun.
 */
export function evaluateNeeds(characterId, fromTick, toTick, readView, options = {}) {
  if (!isNonEmptyString(characterId)) throw new TypeError('evaluateNeeds: characterId wajib string tidak kosong');
  if (!isPlainObject(readView)) throw new TypeError('evaluateNeeds: readView wajib objek state');
  const entry = findLifeStateV2(readView, characterId);
  if (!entry) {
    throw codedError('BIOLOGY_LIFE_STATE_NOT_FOUND', 'LifeStateV2 tidak ditemukan untuk karakter: ' + characterId);
  }
  const projection = evaluateLifeStateV2(entry, fromTick, toTick, options);
  return { characterId, fromTick, toTick, ...projection };
}

// --- Draft helpers bersama service & reducer (exact after-state) ---

export function applyNeedDriftToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isNonEmptyString(payload.characterId)) {
    throw codedError('BIOLOGY_INVALID', 'payload NEED_DRIFT_APPLIED wajib {characterId, needsAfter, ...}');
  }
  const entry = requireEntryInDraft(draft, payload.characterId);
  if (entry.status === 'deceased') {
    throw codedError('LIFE_STATE_DECEASED', 'drift pada karakter deceased ditolak (terminal): ' + payload.characterId);
  }
  if (!isPlainObject(payload.needsAfter)) {
    throw codedError('BIOLOGY_INVALID', 'payload.needsAfter wajib objek');
  }
  entry.needs = canonicalClone(payload.needsAfter);
  if (Number.isSafeInteger(payload.healthMilliAfter)) entry.healthMilli = payload.healthMilliAfter;
  if (isNonEmptyString(payload.statusAfter)) entry.status = payload.statusAfter;
  if (Number.isSafeInteger(payload.toTick)) entry.lastUpdatedTick = payload.toTick;
  return canonicalClone(entry);
}

export function applyThresholdCrossedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isNonEmptyString(payload.characterId)
    || !isNonEmptyString(payload.needId) || !isNonEmptyString(payload.effectId)) {
    throw codedError('BIOLOGY_INVALID', 'payload NEED_THRESHOLD_CROSSED wajib {characterId, needId, effectId, ...}');
  }
  const entry = requireEntryInDraft(draft, payload.characterId);
  const need = entry.needs[payload.needId];
  if (!need) {
    throw codedError('BIOLOGY_NEED_NOT_FOUND', 'need tidak ditemukan: ' + payload.needId);
  }
  need.thresholdFlags[payload.effectId] = true;
  return canonicalClone(entry);
}

export function applyHealthToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isNonEmptyString(payload.characterId)
    || !Number.isSafeInteger(payload.healthMilliAfter)) {
    throw codedError('BIOLOGY_INVALID', 'payload wajib {characterId, healthMilliAfter integer}');
  }
  if (payload.healthMilliAfter < 0 || payload.healthMilliAfter > MAX_NEED_MILLI) {
    throw codedError('BIOLOGY_INVALID', 'healthMilliAfter wajib 0..100000');
  }
  const entry = requireEntryInDraft(draft, payload.characterId);
  if (entry.status === 'deceased' && payload.statusAfter !== 'deceased') {
    throw codedError('LIFE_STATE_DECEASED', 'perubahan kesehatan pada deceased ditolak (terminal): ' + payload.characterId);
  }
  entry.healthMilli = payload.healthMilliAfter;
  if (isNonEmptyString(payload.statusAfter)) entry.status = payload.statusAfter;
  return canonicalClone(entry);
}

export function applyLifecycleToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isNonEmptyString(payload.characterId)
    || !Number.isSafeInteger(payload.ageTicksAfter) || payload.ageTicksAfter < 0) {
    throw codedError('BIOLOGY_INVALID', 'payload LIFECYCLE_ADVANCED wajib {characterId, ageTicksAfter >= 0}');
  }
  const entry = requireEntryInDraft(draft, payload.characterId);
  entry.ageTicks = payload.ageTicksAfter;
  if (payload.characterAgeTicksAfter !== null && payload.characterAgeTicksAfter !== undefined) {
    const character = (Array.isArray(draft.characters) ? draft.characters : [])
      .find(c => c && c.identity && c.identity.id === payload.characterId);
    if (character && character.biological) character.biological.ageTicks = payload.characterAgeTicksAfter;
  }
  return canonicalClone(entry);
}

/**
 * applyNeedDrift(draft, characterId, fromTick, toTick, policy) (§77.4):
 * terapkan proyeksi evaluator ke draft secara langsung (jalur draft
 * untuk komposisi dalam transaksi yang lebih besar).
 */
export function applyNeedDrift(draft, characterId, fromTick, toTick, policy = {}) {
  if (!isPlainObject(draft)) throw new TypeError('applyNeedDrift: draft wajib objek state');
  const entry = requireEntryInDraft(draft, characterId);
  const projection = evaluateLifeStateV2(entry, fromTick, toTick, policy);
  if (projection.skipped === 'deceased') return projection;
  const { policyVersion } = resolvePolicy(policy);
  applyNeedDriftToDraft(draft, {
    characterId, fromTick, toTick,
    needsAfter: projection.needsAfter,
    healthMilliAfter: projection.healthMilliAfter,
    statusAfter: projection.statusAfter,
    policyVersion,
  });
  return projection;
}

/** advanceAge(draft, characterId, deltaTicks) (§77.4). */
export function advanceAge(draft, characterId, deltaTicks) {
  if (!isPlainObject(draft)) throw new TypeError('advanceAge: draft wajib objek state');
  if (!Number.isSafeInteger(deltaTicks) || deltaTicks < 0) {
    throw new RangeError('advanceAge: deltaTicks wajib integer >= 0');
  }
  const character = (Array.isArray(draft.characters) ? draft.characters : [])
    .find(c => c && c.identity && c.identity.id === characterId);
  if (!character || !character.biological || !Number.isSafeInteger(character.biological.ageTicks)) {
    throw codedError('BIOLOGY_CHARACTER_NOT_FOUND', 'karakter/biological tidak ditemukan: ' + characterId);
  }
  const entry = findLifeStateV2(draft, characterId);
  const characterAgeTicksAfter = character.biological.ageTicks + deltaTicks;
  character.biological.ageTicks = characterAgeTicksAfter;
  let ageTicksAfter = null;
  if (entry) {
    entry.ageTicks += deltaTicks;
    ageTicksAfter = entry.ageTicks;
  }
  return { characterId, deltaTicks, ageTicksAfter, characterAgeTicksAfter };
}

// --- Reducer replay (payload = after-state persis) ---

export function needDriftAppliedReducer(draft, event) {
  applyNeedDriftToDraft(draft, event.payload);
}
export function needThresholdCrossedReducer(draft, event) {
  applyThresholdCrossedToDraft(draft, event.payload);
}
export function healthChangedReducer(draft, event) {
  applyHealthToDraft(draft, event.payload);
}
export function characterIncapacitatedReducer(draft, event) {
  const payload = event.payload;
  if (!isPlainObject(payload) || payload.statusAfter !== 'incapacitated') {
    throw codedError('BIOLOGY_INVALID', 'payload CHARACTER_INCAPACITATED wajib {characterId, statusAfter:"incapacitated"}');
  }
  applyHealthToDraft(draft, {
    characterId: payload.characterId,
    healthMilliAfter: requireEntryInDraft(draft, payload.characterId).healthMilli,
    statusAfter: 'incapacitated',
  });
}
export function characterDiedReducer(draft, event) {
  const payload = event.payload;
  if (!isPlainObject(payload) || !isNonEmptyString(payload.characterId)) {
    throw codedError('BIOLOGY_INVALID', 'payload CHARACTER_DIED wajib {characterId, tick, cause}');
  }
  applyHealthToDraft(draft, {
    characterId: payload.characterId,
    healthMilliAfter: Number.isSafeInteger(payload.healthMilliAfter) ? payload.healthMilliAfter : 0,
    statusAfter: 'deceased',
  });
}
export function lifecycleAdvancedReducer(draft, event) {
  applyLifecycleToDraft(draft, event.payload);
}

// --- Layanan transaksi resmi ---

function dispatchBiologyEvents(manager, characterId, steps, reads = ['character.biology', 'world.time']) {
  const events = [];
  for (const step of steps) {
    const { revision } = biologyView(manager, reads);
    const result = dispatchSystemCommand(manager, {
      systemId: 'character-engine', reads, expectedRevision: revision,
      event: {
        type: step.type,
        targetIds: [characterId],
        causeType: 'SYSTEM',
        payload: step.payload,
        effects: [{ system: 'character-engine', description: step.description }],
      },
      mutator: draft => { step.apply(draft, step.payload); },
    });
    if (!result.ok) return { ok: false, failedEventType: step.type, result, events };
    events.push(result.event);
  }
  return { ok: true, events };
}

/**
 * Majukan biologi satu karakter sampai toTick melalui event resmi:
 * NEED_DRIFT_APPLIED, lalu NEED_THRESHOLD_CROSSED per crossing,
 * HEALTH_CHANGED bila kesehatan berubah, CHARACTER_DIED bila
 * kesehatan mencapai 0. Deceased → no-op sukses skipped (terminal).
 */
export function applyBiologyAdvance(manager, characterId, toTick, options = {}) {
  const fn = 'applyBiologyAdvance';
  assertManager(manager, fn);
  if (!isNonEmptyString(characterId)) throw new TypeError(fn + ': characterId wajib string tidak kosong');
  if (!Number.isSafeInteger(toTick) || toTick < 0) throw new RangeError(fn + ': toTick wajib integer >= 0');
  const { registry, policyVersion } = resolvePolicy(options);
  const { state } = biologyView(manager);
  const entry = findLifeStateV2(state, characterId);
  if (!entry) throw codedError('BIOLOGY_LIFE_STATE_NOT_FOUND', 'LifeStateV2 tidak ditemukan untuk karakter: ' + characterId);
  if (entry.status === 'deceased') {
    return { ok: true, changed: false, skipped: 'deceased', entry: canonicalClone(entry), events: [] };
  }
  const fromTick = entry.lastUpdatedTick;
  if (toTick < fromTick) {
    throw new RangeError(fn + ': toTick (' + toTick + ') sebelum lastUpdatedTick (' + fromTick + ')');
  }
  // §77.1: lastUpdatedTick <= tick dunia kini. Waktu dunia dimajukan
  // jalur resmi (WorldRuntime/advanceMinutes) terlebih dahulu;
  // layanan ini hanya mengevaluasi drift sampai tick kini.
  if (toTick > state.currentTime.tick) {
    throw new RangeError(fn + ': toTick (' + toTick + ') melebihi tick dunia kini ('
      + state.currentTime.tick + '); majukan waktu dunia lewat jalur resmi terlebih dahulu');
  }
  if (toTick === fromTick) {
    return { ok: true, changed: false, entry: canonicalClone(entry), events: [] };
  }
  const projection = evaluateLifeStateV2(entry, fromTick, toTick, { needDefinitions: registry });
  const needsBefore = {};
  for (const def of registry.list()) {
    const n = entry.needs[def.id];
    needsBefore[def.id] = {
      valueMilli: n.valueMilli, remainderNumerator: n.remainderNumerator,
      thresholdFlags: canonicalClone(n.thresholdFlags),
    };
  }
  const steps = [{
    type: 'NEED_DRIFT_APPLIED',
    description: 'Biologi ' + characterId + ' drift ' + fromTick + '→' + toTick,
    payload: {
      characterId, fromTick, toTick, needsBefore,
      needsAfter: projection.needsAfter,
      healthMilliBefore: entry.healthMilli,
      healthMilliAfter: projection.healthMilliAfter,
      statusAfter: projection.statusAfter,
      policyVersion,
    },
    apply: applyNeedDriftToDraft,
  }];
  for (const c of projection.crossings) {
    steps.push({
      type: 'NEED_THRESHOLD_CROSSED',
      description: 'Threshold ' + c.effectId + ' (' + c.needId + ') tercapai pada tick ' + c.tick,
      payload: { characterId, ...c, policyVersion },
      apply: applyThresholdCrossedToDraft,
    });
  }
  if (projection.healthMilliAfter !== entry.healthMilli) {
    steps.push({
      type: 'HEALTH_CHANGED',
      description: 'Kesehatan ' + characterId + ' berubah karena penalti need',
      payload: {
        characterId,
        healthMilliBefore: entry.healthMilli,
        healthMilliAfter: projection.healthMilliAfter,
        statusAfter: projection.statusAfter,
        cause: 'need-health-penalty',
        tick: projection.healthPenalties.length > 0
          ? projection.healthPenalties[projection.healthPenalties.length - 1].tick : toTick,
      },
      apply: applyHealthToDraft,
    });
  }
  if (projection.statusAfter === 'deceased') {
    steps.push({
      type: 'CHARACTER_DIED',
      description: characterId + ' deceased (kesehatan habis)',
      payload: {
        characterId, tick: projection.deathTick ?? toTick,
        cause: 'health-depleted', healthMilliAfter: 0,
      },
      apply: (draft, payload) => {
        applyHealthToDraft(draft, { characterId: payload.characterId, healthMilliAfter: 0, statusAfter: 'deceased' });
      },
    });
  }
  const dispatched = dispatchBiologyEvents(manager, characterId, steps);
  if (!dispatched.ok) return { ok: false, changed: false, ...dispatched, entry: freshLifeStateV2(manager, characterId) };
  return {
    ok: true, changed: true, events: dispatched.events,
    crossings: projection.crossings, healthPenalties: projection.healthPenalties,
    entry: freshLifeStateV2(manager, characterId),
  };
}

/**
 * applyHealthEffect(manager, command) (§77.4): command tertutup
 * {characterId, deltaMilli ≠ 0, reason?, targetStatus?}.
 * targetStatus ∈ incapacitated|active|missing (transisi eksplisit;
 * deceased tidak pernah menjadi target). Kesehatan 0 → deceased +
 * CHARACTER_DIED. Pada entri missing: hanya pemulihan eksplisit
 * (targetStatus active tanpa delta negatif) yang diizinkan.
 */
export function applyHealthEffect(manager, command) {
  const fn = 'applyHealthEffect';
  assertManager(manager, fn);
  if (!isPlainObject(command)) throw new TypeError(fn + ': command wajib objek {characterId, deltaMilli, reason?, targetStatus?}');
  for (const key of Object.keys(command)) {
    if (!['characterId', 'deltaMilli', 'reason', 'targetStatus'].includes(key)) {
      throw new TypeError(fn + ': field tidak dikenal: ' + key);
    }
  }
  if (!isNonEmptyString(command.characterId)) throw new TypeError(fn + ': characterId wajib string tidak kosong');
  if (!Number.isSafeInteger(command.deltaMilli)) {
    throw new RangeError(fn + ': deltaMilli wajib safe integer');
  }
  if (command.reason !== undefined && command.reason !== null && typeof command.reason !== 'string') {
    throw new TypeError(fn + ': reason bila tersedia wajib string');
  }
  if (command.targetStatus !== undefined
    && !['incapacitated', 'active', 'missing'].includes(command.targetStatus)) {
    throw new RangeError(fn + ': targetStatus harus incapacitated|active|missing');
  }
  const { state } = biologyView(manager);
  const entry = findLifeStateV2(state, command.characterId);
  if (!entry) throw codedError('BIOLOGY_LIFE_STATE_NOT_FOUND', 'LifeStateV2 tidak ditemukan untuk karakter: ' + command.characterId);
  if (entry.status === 'deceased') {
    throw codedError('LIFE_STATE_DECEASED', 'efek kesehatan pada deceased ditolak (terminal): ' + command.characterId);
  }
  const recoveringMissing = entry.status === 'missing' && command.targetStatus === 'active' && command.deltaMilli >= 0;
  if (entry.status === 'missing' && !recoveringMissing) {
    throw codedError('LIFE_STATE_MISSING', 'karakter missing hanya pulih lewat perintah pemulihan eksplisit: ' + command.characterId);
  }
  if (command.deltaMilli === 0 && command.targetStatus === undefined) {
    return { ok: true, changed: false, entry: canonicalClone(entry), events: [] };
  }
  if (command.deltaMilli === 0 && command.targetStatus === entry.status) {
    return { ok: true, changed: false, entry: canonicalClone(entry), events: [] };
  }
  const healthMilliAfter = Math.max(0, Math.min(MAX_NEED_MILLI, entry.healthMilli + command.deltaMilli));
  let statusAfter = command.targetStatus ?? entry.status;
  const died = healthMilliAfter === 0 && command.deltaMilli < 0;
  if (died) statusAfter = 'deceased';
  const currentTick = state.currentTime.tick;
  const steps = [];
  if (healthMilliAfter !== entry.healthMilli || statusAfter !== entry.status) {
    steps.push({
      type: 'HEALTH_CHANGED',
      description: 'Efek kesehatan pada ' + command.characterId,
      payload: {
        characterId: command.characterId,
        healthMilliBefore: entry.healthMilli,
        healthMilliAfter,
        statusAfter,
        cause: command.reason ?? 'health-effect',
        tick: currentTick,
      },
      apply: applyHealthToDraft,
    });
  }
  if (statusAfter === 'incapacitated' && entry.status !== 'incapacitated') {
    steps.push({
      type: 'CHARACTER_INCAPACITATED',
      description: command.characterId + ' incapacitated',
      payload: { characterId: command.characterId, statusAfter: 'incapacitated', reason: command.reason ?? null, tick: currentTick },
      apply: draft => { characterIncapacitatedReducer(draft, { payload: { characterId: command.characterId, statusAfter: 'incapacitated' } }); },
    });
  }
  if (died) {
    steps.push({
      type: 'CHARACTER_DIED',
      description: command.characterId + ' deceased (kesehatan habis)',
      payload: { characterId: command.characterId, tick: currentTick, cause: command.reason ?? 'health-depleted', healthMilliAfter: 0 },
      apply: draft => { characterDiedReducer(draft, { payload: { characterId: command.characterId, healthMilliAfter: 0 } }); },
    });
  }
  const dispatched = dispatchBiologyEvents(manager, command.characterId, steps);
  if (!dispatched.ok) return { ok: false, changed: false, ...dispatched };
  return { ok: true, changed: steps.length > 0, events: dispatched.events, entry: freshLifeStateV2(manager, command.characterId) };
}

/** Pulihkan karakter missing ke active lewat perintah eksplisit (§77.1). */
export function recoverMissingCharacter(manager, characterId) {
  return applyHealthEffect(manager, { characterId, deltaMilli: 0, targetStatus: 'active', reason: 'missing-recovery' });
}

/** Layanan umur (§77.4): event LIFECYCLE_ADVANCED dengan after persis. */
export function advanceCharacterAge(manager, characterId, deltaTicks) {
  const fn = 'advanceCharacterAge';
  assertManager(manager, fn);
  if (!isNonEmptyString(characterId)) throw new TypeError(fn + ': characterId wajib string tidak kosong');
  if (!Number.isSafeInteger(deltaTicks) || deltaTicks < 1) {
    throw new RangeError(fn + ': deltaTicks wajib integer >= 1');
  }
  const { state } = biologyView(manager);
  const entry = findLifeStateV2(state, characterId);
  if (!entry) throw codedError('BIOLOGY_LIFE_STATE_NOT_FOUND', 'LifeStateV2 tidak ditemukan untuk karakter: ' + characterId);
  const character = (Array.isArray(state.characters) ? state.characters : [])
    .find(c => c && c.identity && c.identity.id === characterId);
  if (!character || !character.biological || !Number.isSafeInteger(character.biological.ageTicks)) {
    throw codedError('BIOLOGY_CHARACTER_NOT_FOUND', 'karakter/biological tidak ditemukan: ' + characterId);
  }
  const payload = {
    characterId, deltaTicks,
    ageTicksBefore: entry.ageTicks,
    ageTicksAfter: entry.ageTicks + deltaTicks,
    characterAgeTicksAfter: character.biological.ageTicks + deltaTicks,
  };
  const dispatched = dispatchBiologyEvents(manager, characterId, [{
    type: 'LIFECYCLE_ADVANCED',
    description: 'Umur ' + characterId + ' maju ' + deltaTicks + ' tick',
    payload,
    apply: applyLifecycleToDraft,
  }], ['character.biology', 'character.identity', 'world.time']);
  if (!dispatched.ok) return { ok: false, changed: false, ...dispatched };
  return { ok: true, changed: true, events: dispatched.events, entry: freshLifeStateV2(manager, characterId) };
}
