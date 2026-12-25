// Motivation (Blueprint v1.4 §78.2–78.3, batch B5): skema tertutup,
// derivation aturan data-driven dari read view immutable, candidate
// ID deterministik dari (characterId, ruleId, sourceEventId,
// createdTick), merge hanya lewat aturan terdaftar (max atau
// capped-additive — tidak pernah akumulasi generik), cooldown per
// (characterId, motiveType, targetRef). Psychology TIDAK memilih
// aksi/kognisi — modul ini hanya menghasilkan kandidat motivasi.
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';

export const MOTIVATION_STATUSES = Object.freeze(['active', 'satisfied', 'suppressed', 'expired']);
export const MOTIVATION_FIELDS = Object.freeze([
  'id', 'characterId', 'motiveType', 'strengthMilli', 'targetRef',
  'sourceEventIds', 'createdTick', 'updatedTick', 'expiresTick', 'status',
]);
export const MOTIVATION_RULE_FIELDS = Object.freeze([
  'ruleId', 'triggerEventTypes', 'requiredNeedBands', 'requiredBeliefTags',
  'requiredRelationshipTags', 'motiveType', 'baseStrengthMilli',
  'durationTicks', 'cooldownTicks', 'mergeRule', 'policyVersion',
]);
export const MOTIVATION_MERGE_RULES = Object.freeze(['max', 'capped-additive']);
export const NEED_BAND_LOW_MAX_MILLI = 25000;
export const NEED_BAND_HIGH_MIN_MILLI = 75000;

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
function err(errors, path, expected, actual) {
  errors.push({ path, expected, actual });
}
function stringArrayValid(v) {
  return Array.isArray(v) && v.every(isNonEmptyString) && new Set(v).size === v.length;
}

/** Band kebutuhan dari nilai milli (§78.3 requiredNeedBands). */
export function bandOfNeed(valueMilli) {
  if (!Number.isSafeInteger(valueMilli) || valueMilli < 0 || valueMilli > 100000) {
    throw new RangeError('bandOfNeed: valueMilli wajib integer 0..100000');
  }
  if (valueMilli < NEED_BAND_LOW_MAX_MILLI) return 'low';
  if (valueMilli < NEED_BAND_HIGH_MIN_MILLI) return 'mid';
  return 'high';
}

/** Validasi Motivation tertutup (§78.2). */
export function validateMotivation(motivation, path = 'motivation') {
  const errors = [];
  if (!isPlainObject(motivation)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: motivation === null ? 'null' : typeof motivation }] };
  }
  for (const key of Object.keys(motivation)) {
    if (!MOTIVATION_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of MOTIVATION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(motivation, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(motivation.id)) err(errors, path + '.id', 'string tidak kosong', motivation.id);
  if (!isNonEmptyString(motivation.characterId)) err(errors, path + '.characterId', 'string tidak kosong', motivation.characterId);
  if (!isNonEmptyString(motivation.motiveType)) err(errors, path + '.motiveType', 'string tidak kosong (terdaftar ruleset)', motivation.motiveType);
  if (!Number.isSafeInteger(motivation.strengthMilli) || motivation.strengthMilli < 0 || motivation.strengthMilli > 100000) {
    err(errors, path + '.strengthMilli', 'integer 0..100000', motivation.strengthMilli);
  }
  if (motivation.targetRef !== null && !isNonEmptyString(motivation.targetRef)) {
    err(errors, path + '.targetRef', 'string tidak kosong | null', motivation.targetRef);
  }
  if (!Array.isArray(motivation.sourceEventIds) || motivation.sourceEventIds.length === 0
    || !stringArrayValid(motivation.sourceEventIds)) {
    err(errors, path + '.sourceEventIds', 'array string tidak kosong unik', motivation.sourceEventIds);
  } else {
    const sorted = [...motivation.sourceEventIds].sort();
    if (stableStringify(sorted) !== stableStringify(motivation.sourceEventIds)) {
      err(errors, path + '.sourceEventIds', 'terurut canonical ascending', motivation.sourceEventIds);
    }
  }
  if (!Number.isSafeInteger(motivation.createdTick) || motivation.createdTick < 0) {
    err(errors, path + '.createdTick', 'integer >= 0', motivation.createdTick);
  }
  if (!Number.isSafeInteger(motivation.updatedTick) || motivation.updatedTick < (motivation.createdTick ?? 0)) {
    err(errors, path + '.updatedTick', 'integer >= createdTick', motivation.updatedTick);
  }
  if (motivation.expiresTick !== null
    && (!Number.isSafeInteger(motivation.expiresTick) || motivation.expiresTick < (motivation.createdTick ?? 0))) {
    err(errors, path + '.expiresTick', 'integer >= createdTick | null', motivation.expiresTick);
  }
  if (!MOTIVATION_STATUSES.includes(motivation.status)) {
    err(errors, path + '.status', MOTIVATION_STATUSES.join('|'), motivation.status);
  }
  return { valid: errors.length === 0, errors };
}

/** ID kandidat deterministik (§78.3): dari (characterId, ruleId, sourceEventId, createdTick). */
export function createMotivationId(characterId, ruleId, sourceEventId, createdTick) {
  if (!isNonEmptyString(characterId) || !isNonEmptyString(ruleId) || !isNonEmptyString(sourceEventId)) {
    throw new TypeError('createMotivationId: characterId/ruleId/sourceEventId wajib string tidak kosong');
  }
  if (!Number.isSafeInteger(createdTick) || createdTick < 0) {
    throw new RangeError('createMotivationId: createdTick wajib integer >= 0');
  }
  return 'mot_' + hashString53(stableStringify([characterId, ruleId, sourceEventId, createdTick]));
}

/** Validasi satu aturan motivasi data-driven (§78.3), schema tertutup. */
export function validateMotivationRule(rule, path = 'motivationRule') {
  const errors = [];
  if (!isPlainObject(rule)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: rule === null ? 'null' : typeof rule }] };
  }
  for (const key of Object.keys(rule)) {
    if (!MOTIVATION_RULE_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of MOTIVATION_RULE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(rule, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(rule.ruleId)) err(errors, path + '.ruleId', 'string tidak kosong', rule.ruleId);
  if (!Array.isArray(rule.triggerEventTypes) || rule.triggerEventTypes.length === 0 || !stringArrayValid(rule.triggerEventTypes)) {
    err(errors, path + '.triggerEventTypes', 'array string tidak kosong unik', rule.triggerEventTypes);
  }
  if (!Array.isArray(rule.requiredNeedBands)) {
    err(errors, path + '.requiredNeedBands', 'array {needId,band}', typeof rule.requiredNeedBands);
  } else {
    const seenNeeds = new Set();
    rule.requiredNeedBands.forEach((band, i) => {
      const bp = path + '.requiredNeedBands[' + i + ']';
      if (!isPlainObject(band)) { err(errors, bp, 'plain object', typeof band); return; }
      for (const key of Object.keys(band)) {
        if (!['needId', 'band'].includes(key)) err(errors, bp + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
      }
      if (!isNonEmptyString(band.needId)) err(errors, bp + '.needId', 'string tidak kosong', band.needId);
      if (!['low', 'mid', 'high'].includes(band.band)) err(errors, bp + '.band', '"low"|"mid"|"high"', band.band);
      if (seenNeeds.has(band.needId)) err(errors, bp + '.needId', 'unik per aturan', band.needId);
      seenNeeds.add(band.needId);
    });
  }
  for (const field of ['requiredBeliefTags', 'requiredRelationshipTags']) {
    if (!stringArrayValid(rule[field])) {
      err(errors, path + '.' + field, 'array string unik (boleh kosong)', rule[field]);
    }
  }
  if (!isNonEmptyString(rule.motiveType)) err(errors, path + '.motiveType', 'string tidak kosong', rule.motiveType);
  if (!Number.isSafeInteger(rule.baseStrengthMilli) || rule.baseStrengthMilli < 0 || rule.baseStrengthMilli > 100000) {
    err(errors, path + '.baseStrengthMilli', 'integer 0..100000', rule.baseStrengthMilli);
  }
  if (rule.durationTicks !== null && (!Number.isSafeInteger(rule.durationTicks) || rule.durationTicks < 0)) {
    err(errors, path + '.durationTicks', 'integer >= 0 | null (tanpa expiry)', rule.durationTicks);
  }
  if (!Number.isSafeInteger(rule.cooldownTicks) || rule.cooldownTicks < 0) {
    err(errors, path + '.cooldownTicks', 'integer >= 0', rule.cooldownTicks);
  }
  if (!MOTIVATION_MERGE_RULES.includes(rule.mergeRule)) {
    err(errors, path + '.mergeRule', MOTIVATION_MERGE_RULES.join('|'), rule.mergeRule);
  }
  if (!isNonEmptyString(rule.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', rule.policyVersion);
  return { valid: errors.length === 0, errors };
}

/** Registry aturan terurut leksikal ruleId (§78.3: urutan deterministik). */
export function createMotivationRuleRegistry(rules) {
  if (!Array.isArray(rules)) throw new TypeError('createMotivationRuleRegistry: rules wajib array (boleh kosong)');
  const byId = new Map();
  for (const rule of rules) {
    const check = validateMotivationRule(rule);
    if (!check.valid) {
      throw codedError('MOTIVATION_RULE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    }
    if (byId.has(rule.ruleId)) {
      throw codedError('MOTIVATION_RULE_DUPLICATE', 'ruleId duplikat: ' + rule.ruleId);
    }
    byId.set(rule.ruleId, Object.freeze({
      ...rule,
      triggerEventTypes: Object.freeze([...rule.triggerEventTypes]),
      requiredNeedBands: Object.freeze(rule.requiredNeedBands.map(b => Object.freeze({ ...b }))),
      requiredBeliefTags: Object.freeze([...rule.requiredBeliefTags]),
      requiredRelationshipTags: Object.freeze([...rule.requiredRelationshipTags]),
    }));
  }
  const sorted = [...byId.values()].sort((a, b) => (a.ruleId < b.ruleId ? -1 : 1));
  return Object.freeze({
    get(ruleId) { return byId.get(ruleId) ?? null; },
    has(ruleId) { return byId.has(ruleId); },
    list() { return [...sorted]; },
    ids() { return sorted.map(r => r.ruleId); },
  });
}

/**
 * Terima registry, array aturan, atau null (registry kosong).
 * Aturan adalah data ruleset — tidak ada aturan bawaan yang dikarang.
 */
export function resolveMotivationRules(input) {
  if (input === null || input === undefined) return createMotivationRuleRegistry([]);
  if (typeof input.get === 'function' && typeof input.list === 'function') return input;
  if (Array.isArray(input)) return createMotivationRuleRegistry(input);
  throw new TypeError('resolveMotivationRules: input wajib registry, array aturan, atau null (kosong)');
}

function knownCharacterIds(readView) {
  return new Set((Array.isArray(readView.characters) ? readView.characters : [])
    .map(c => c && c.identity && c.identity.id).filter(isNonEmptyString));
}

/** Semua requiredNeedBands terpenuhi dari LifeStateV2 readView. */
export function needBandsMet(readView, characterId, requiredBands) {
  if (!requiredBands || requiredBands.length === 0) return true;
  const entry = (Array.isArray(readView.lifeStatesV2) ? readView.lifeStatesV2 : [])
    .find(e => e && e.characterId === characterId);
  if (!entry || !isPlainObject(entry.needs)) return false;
  return requiredBands.every(({ needId, band }) => {
    const need = entry.needs[needId];
    return need && Number.isSafeInteger(need.valueMilli) && bandOfNeed(need.valueMilli) === band;
  });
}

/** Semua requiredBeliefTags terpenuhi belief aktif owner (B6 beliefs bila ada). */
export function beliefTagsMet(readView, characterId, requiredTags) {
  if (!requiredTags || requiredTags.length === 0) return true;
  const beliefs = Array.isArray(readView.beliefs) ? readView.beliefs : [];
  // B6: BeliefRecord §79.2 tidak memiliki field tags — predicate belief
  // adalah tag implisitnya; field tags opsional tetap dihormati bila ada.
  return beliefs.some(b => b && b.ownerId === characterId && b.status === 'active'
    && requiredTags.every(t => t === b.predicate
      || (Array.isArray(b.tags) && b.tags.includes(t))));
}

/** Semua requiredRelationshipTags terpenuhi relasi yang melibatkan karakter. */
export function relationshipTagsMet(readView, characterId, requiredTags) {
  if (!requiredTags || requiredTags.length === 0) return true;
  const relations = Array.isArray(readView.relationships) ? readView.relationships : [];
  return relations.some(r => r && Array.isArray(r.tags)
    && (r.characterId === characterId || r.otherCharacterId === characterId
      || r.aId === characterId || r.bId === characterId)
    && requiredTags.every(t => r.tags.includes(t)));
}

function deriveTargetRef(event, characterId) {
  const payloadTarget = event.payload && isNonEmptyString(event.payload.targetRef)
    ? event.payload.targetRef : null;
  if (payloadTarget !== null) return payloadTarget;
  const other = (Array.isArray(event.targetIds) ? event.targetIds : []).find(id => id !== characterId);
  return isNonEmptyString(other) ? other : null;
}

/**
 * evaluateMotivationTriggers(readView, event, options) (§78.3–78.4):
 * murni terhadap read view immutable. Mengembalikan kandidat
 * {decision:'create', ruleId, motivation} |
 * {decision:'merge', ruleId, motivationId, strengthMilli,
 *  sourceEventIds, updatedTick} terurut (characterId, ruleId).
 * Kandidat yang tersupresi cooldown TIDAK disertakan.
 */
export function evaluateMotivationTriggers(readView, event, options = {}) {
  if (!isPlainObject(readView)) throw new TypeError('evaluateMotivationTriggers: readView wajib objek state');
  if (!isPlainObject(event) || !isNonEmptyString(event.id) || !isNonEmptyString(event.type)
    || !isPlainObject(event.timestamp) || !Number.isSafeInteger(event.timestamp.tick) || event.timestamp.tick < 0) {
    throw new TypeError('evaluateMotivationTriggers: event wajib {id, type, timestamp:{tick}}');
  }
  const registry = resolveMotivationRules(options.rules ?? null);
  const eventTick = event.timestamp.tick;
  const known = knownCharacterIds(readView);
  const subjectSet = new Set();
  if (event.payload && isNonEmptyString(event.payload.characterId) && known.has(event.payload.characterId)) {
    subjectSet.add(event.payload.characterId);
  }
  for (const id of (Array.isArray(event.targetIds) ? event.targetIds : [])) {
    if (known.has(id)) subjectSet.add(id);
  }
  const subjects = [...subjectSet].sort();
  const existing = Array.isArray(readView.motivations) ? readView.motivations : [];
  const candidates = [];
  for (const characterId of subjects) {
    for (const rule of registry.list()) {
      if (!rule.triggerEventTypes.includes(event.type)) continue;
      if (!needBandsMet(readView, characterId, rule.requiredNeedBands)) continue;
      if (!beliefTagsMet(readView, characterId, rule.requiredBeliefTags)) continue;
      if (!relationshipTagsMet(readView, characterId, rule.requiredRelationshipTags)) continue;
      const targetRef = deriveTargetRef(event, characterId);
      const sameTriple = existing.filter(m => m && m.characterId === characterId
        && m.motiveType === rule.motiveType && m.targetRef === targetRef);
      const activeSame = sameTriple.find(m => m.status === 'active');
      if (activeSame) {
        // Pengiriman ulang event yang sama: idempoten, tanpa kandidat ganda.
        if (Array.isArray(activeSame.sourceEventIds) && activeSame.sourceEventIds.includes(event.id)) {
          continue;
        }
        const strengthMilli = rule.mergeRule === 'max'
          ? Math.max(activeSame.strengthMilli, rule.baseStrengthMilli)
          : Math.min(100000, activeSame.strengthMilli + rule.baseStrengthMilli);
        candidates.push({
          decision: 'merge', ruleId: rule.ruleId, motivationId: activeSame.id,
          characterId, motiveType: rule.motiveType, targetRef,
          strengthMilli,
          sourceEventIds: [...new Set([...activeSame.sourceEventIds, event.id])].sort(),
          updatedTick: eventTick,
        });
        continue;
      }
      if (rule.cooldownTicks > 0) {
        const cooling = sameTriple.some(m => Number.isSafeInteger(m.createdTick)
          && m.createdTick > eventTick - rule.cooldownTicks && m.createdTick <= eventTick);
        if (cooling) continue;
      }
      candidates.push({
        decision: 'create', ruleId: rule.ruleId, targetRef,
        motivation: {
          id: createMotivationId(characterId, rule.ruleId, event.id, eventTick),
          characterId,
          motiveType: rule.motiveType,
          strengthMilli: rule.baseStrengthMilli,
          targetRef,
          sourceEventIds: [event.id],
          createdTick: eventTick,
          updatedTick: eventTick,
          expiresTick: rule.durationTicks === null ? null : eventTick + rule.durationTicks,
          status: 'active',
        },
      });
    }
  }
  return candidates;
}

/** Draft helper bersama service & reducer: sisipkan motivasi baru. */
export function applyMotivationCreatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.motivation)) {
    throw codedError('MOTIVATION_INVALID', 'payload MOTIVATION_CREATED wajib {motivation}');
  }
  const check = validateMotivation(payload.motivation);
  if (!check.valid) {
    throw codedError('MOTIVATION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.motivations)) draft.motivations = [];
  if (draft.motivations.some(m => m && m.id === payload.motivation.id)) {
    throw codedError('MOTIVATION_DUPLICATE', 'motivasi sudah ada: ' + payload.motivation.id);
  }
  draft.motivations.push(canonicalClone(payload.motivation));
  return canonicalClone(payload.motivation);
}

/** Draft helper bersama: ganti entri motivasi dengan after-state penuh. */
export function applyMotivationUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.motivation)) {
    throw codedError('MOTIVATION_INVALID', 'payload wajib {motivation} after-state penuh');
  }
  const check = validateMotivation(payload.motivation);
  if (!check.valid) {
    throw codedError('MOTIVATION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  }
  if (!Array.isArray(draft.motivations)) draft.motivations = [];
  const index = draft.motivations.findIndex(m => m && m.id === payload.motivation.id);
  if (index < 0) {
    throw codedError('MOTIVATION_NOT_FOUND', 'motivasi tidak ditemukan: ' + payload.motivation.id);
  }
  draft.motivations[index] = canonicalClone(payload.motivation);
  return canonicalClone(payload.motivation);
}

/**
 * applyMotivationCandidates(draft, candidates) (§78.4): terapkan
 * hasil evaluasi (create/merge) ke draft. Merge menulis after-state
 * penuh dari entri aktif yang ada.
 */
export function applyMotivationCandidates(draft, candidates) {
  if (!isPlainObject(draft)) throw new TypeError('applyMotivationCandidates: draft wajib objek state');
  if (!Array.isArray(candidates)) throw new TypeError('applyMotivationCandidates: candidates wajib array');
  const applied = [];
  for (const candidate of candidates) {
    if (candidate.decision === 'create') {
      applyMotivationCreatedToDraft(draft, { motivation: candidate.motivation });
      applied.push({ motivationId: candidate.motivation.id, decision: 'create' });
    } else if (candidate.decision === 'merge') {
      const existing = (draft.motivations ?? []).find(m => m && m.id === candidate.motivationId);
      if (!existing || existing.status !== 'active') {
        throw codedError('MOTIVATION_NOT_FOUND', 'motivasi aktif untuk merge tidak ditemukan: ' + candidate.motivationId);
      }
      const after = {
        ...canonicalClone(existing),
        strengthMilli: candidate.strengthMilli,
        sourceEventIds: candidate.sourceEventIds,
        updatedTick: candidate.updatedTick,
      };
      applyMotivationUpdatedToDraft(draft, { motivation: after });
      applied.push({ motivationId: candidate.motivationId, decision: 'merge' });
    } else {
      throw codedError('MOTIVATION_INVALID', 'decision kandidat tidak dikenal: ' + String(candidate.decision));
    }
  }
  return applied;
}

export function motivationCreatedReducer(draft, event) {
  applyMotivationCreatedToDraft(draft, event.payload);
}
export function motivationUpdatedReducer(draft, event) {
  applyMotivationUpdatedToDraft(draft, event.payload);
}
export function motivationExpiredReducer(draft, event) {
  if (!isPlainObject(event.payload) || !isPlainObject(event.payload.motivation)
    || event.payload.motivation.status !== 'expired') {
    throw codedError('MOTIVATION_INVALID', 'payload MOTIVATION_EXPIRED wajib {motivation} berstatus expired');
  }
  applyMotivationUpdatedToDraft(draft, event.payload);
}
