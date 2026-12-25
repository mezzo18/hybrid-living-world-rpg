// Biology rules (Blueprint v1.4 §77.2, batch B4): NeedDefinition schema
// tertutup, aritmetika drift rasional fixed-point tanpa float
// (total = rate*dt + remainder; delta = trunc(total/den); sisa
// bertanda), tick crossing threshold eksak via ceiling division
// integer, dan profil kompatibilitas legacy m1.1-compat-v1
// (hunger +2000, thirst +3000, fatigue +4000 milli per 60 tick;
// recovery EAT -60000, DRINK -70000, SLEEP -18000, REST -8000;
// penalti kesehatan -1000 per cadence 60 tick bila hunger atau
// thirst >= 95000 — sekali per cadence, bukan per need).

export const NEED_DEFINITION_FIELDS = Object.freeze([
  'id', 'unit', 'minMilli', 'maxMilli', 'urgencyDirection',
  'driftNumeratorPerMinute', 'driftDenominator', 'recoveryActionIds',
  'thresholdRules', 'policyVersion',
]);
export const THRESHOLD_RULE_FIELDS = Object.freeze([
  'thresholdMilli', 'direction', 'effectId', 'cooldownTicks',
]);
export const MAX_NEED_MILLI = 100000;
export const LEGACY_COMPAT_PROFILE_ID = 'm1.1-compat-v1';
export const HEALTH_PENALTY_MILLI_PER_CADENCE = 1000;
export const HEALTH_PENALTY_NEED_THRESHOLD_MILLI = 95000;
export const HEALTH_PENALTY_CADENCE_TICKS = 60;
export const LEGACY_NEED_DEFAULTS = Object.freeze({ hunger: 20, thirst: 20, fatigue: 15 });
export const LEGACY_RECOVERY_DELTAS_MILLI = Object.freeze({
  EAT: Object.freeze({ hunger: -60000 }),
  DRINK: Object.freeze({ thirst: -70000 }),
  SLEEP: Object.freeze({ fatigue: -18000 }),
  REST: Object.freeze({ fatigue: -8000 }),
});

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

/** Ceiling division integer untuk penyebut positif (numerator boleh negatif). */
export function ceilDiv(numerator, denominator) {
  if (!Number.isSafeInteger(numerator) || !Number.isSafeInteger(denominator) || denominator <= 0) {
    throw codedError('BIOLOGY_INVALID', 'ceilDiv wajib numerator safe integer & denominator positif');
  }
  const q = Math.trunc(numerator / denominator);
  const r = numerator - q * denominator;
  return r > 0 ? q + 1 : q;
}

/** Validasi satu NeedDefinition (§77.2). Mengembalikan {valid, errors:[{path,expected,actual}]}. */
export function validateNeedDefinition(def, path = 'needDefinition') {
  const errors = [];
  const err = (p, expected, actual) => errors.push({ path: p, expected, actual });
  if (!isPlainObject(def)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: def === null ? 'null' : typeof def }] };
  }
  for (const key of Object.keys(def)) {
    if (!NEED_DEFINITION_FIELDS.includes(key)) err(path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of NEED_DEFINITION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(def, field)) err(path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (errors.length > 0 && Object.keys(def).length === 0) return { valid: false, errors };
  if (!isNonEmptyString(def.id)) err(path + '.id', 'string tidak kosong', def.id);
  if (def.unit !== 'milli-point') err(path + '.unit', '"milli-point"', def.unit);
  if (def.minMilli !== 0) err(path + '.minMilli', '0', def.minMilli);
  if (def.maxMilli !== MAX_NEED_MILLI) err(path + '.maxMilli', String(MAX_NEED_MILLI), def.maxMilli);
  if (!['higher', 'lower'].includes(def.urgencyDirection)) {
    err(path + '.urgencyDirection', '"higher"|"lower"', def.urgencyDirection);
  }
  if (!Number.isSafeInteger(def.driftNumeratorPerMinute)) {
    err(path + '.driftNumeratorPerMinute', 'safe integer (boleh negatif)', def.driftNumeratorPerMinute);
  }
  if (!Number.isSafeInteger(def.driftDenominator) || def.driftDenominator < 1) {
    err(path + '.driftDenominator', 'safe integer >= 1', def.driftDenominator);
  }
  if (!Array.isArray(def.recoveryActionIds)
    || def.recoveryActionIds.some(a => !isNonEmptyString(a))
    || new Set(def.recoveryActionIds).size !== def.recoveryActionIds.length) {
    err(path + '.recoveryActionIds', 'array string tidak kosong unik', def.recoveryActionIds);
  }
  if (!Array.isArray(def.thresholdRules)) {
    err(path + '.thresholdRules', 'array (boleh kosong)', typeof def.thresholdRules);
  } else {
    const seenEffectDirection = new Set();
    def.thresholdRules.forEach((rule, i) => {
      const rp = path + '.thresholdRules[' + i + ']';
      if (!isPlainObject(rule)) { err(rp, 'plain object', typeof rule); return; }
      for (const key of Object.keys(rule)) {
        if (!THRESHOLD_RULE_FIELDS.includes(key)) err(rp + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
      }
      for (const field of THRESHOLD_RULE_FIELDS) {
        if (!Object.prototype.hasOwnProperty.call(rule, field)) err(rp + '.' + field, 'wajib tersedia', 'hilang');
      }
      if (!Number.isSafeInteger(rule.thresholdMilli) || rule.thresholdMilli < 0 || rule.thresholdMilli > MAX_NEED_MILLI) {
        err(rp + '.thresholdMilli', 'integer 0..100000', rule.thresholdMilli);
      }
      if (!['rising', 'falling'].includes(rule.direction)) err(rp + '.direction', '"rising"|"falling"', rule.direction);
      if (!isNonEmptyString(rule.effectId)) err(rp + '.effectId', 'string tidak kosong', rule.effectId);
      if (!Number.isSafeInteger(rule.cooldownTicks) || rule.cooldownTicks < 0) {
        err(rp + '.cooldownTicks', 'integer >= 0', rule.cooldownTicks);
      }
      const key2 = String(rule.effectId) + '|' + String(rule.direction);
      if (seenEffectDirection.has(key2)) {
        err(rp + '.effectId', 'unik per (effectId,direction) dalam satu definisi', rule.effectId);
      }
      seenEffectDirection.add(key2);
    });
  }
  if (!isNonEmptyString(def.policyVersion)) err(path + '.policyVersion', 'string tidak kosong', def.policyVersion);
  return { valid: errors.length === 0, errors };
}

/**
 * Registry definisi need dari array definisi. ID unik; semua definisi
 * divalidasi. Mengembalikan API baca beku {get, has, list, ids}.
 */
export function createNeedDefinitionRegistry(definitions) {
  if (!Array.isArray(definitions) || definitions.length === 0) {
    throw new TypeError('createNeedDefinitionRegistry: definitions wajib array tidak kosong');
  }
  const byId = new Map();
  for (const def of definitions) {
    const check = validateNeedDefinition(def);
    if (!check.valid) {
      throw codedError('BIOLOGY_NEED_DEFINITION_INVALID',
        check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    }
    if (byId.has(def.id)) {
      throw codedError('BIOLOGY_NEED_DEFINITION_DUPLICATE', 'id need duplikat: ' + def.id);
    }
    byId.set(def.id, Object.freeze({
      ...def,
      recoveryActionIds: Object.freeze([...def.recoveryActionIds]),
      thresholdRules: Object.freeze(def.thresholdRules.map(r => Object.freeze({ ...r }))),
    }));
  }
  return Object.freeze({
    get(id) { return byId.get(id) ?? null; },
    has(id) { return byId.has(id); },
    list() { return [...byId.values()]; },
    ids() { return [...byId.keys()]; },
  });
}

/**
 * Terima registry (hasil createNeedDefinitionRegistry), array definisi,
 * atau Map id→def; kembalikan registry. Null → profil kompatibilitas.
 */
export function resolveNeedDefinitions(input) {
  if (input === null || input === undefined) return createLegacyCompatNeedDefinitions();
  if (typeof input.get === 'function' && typeof input.list === 'function' && typeof input.has === 'function') return input;
  if (Array.isArray(input)) return createNeedDefinitionRegistry(input);
  if (input instanceof Map) return createNeedDefinitionRegistry([...input.values()]);
  throw new TypeError('resolveNeedDefinitions: input wajib registry, array definisi, Map, atau null (profil kompatibilitas)');
}

/** Profil kompatibilitas legacy m1.1-compat-v1 (§77.2). */
export function createLegacyCompatNeedDefinitions(policyVersion = LEGACY_COMPAT_PROFILE_ID) {
  return createNeedDefinitionRegistry([
    {
      id: 'hunger', unit: 'milli-point', minMilli: 0, maxMilli: MAX_NEED_MILLI,
      urgencyDirection: 'higher', driftNumeratorPerMinute: 2000, driftDenominator: 60,
      recoveryActionIds: ['EAT'],
      thresholdRules: [{ thresholdMilli: HEALTH_PENALTY_NEED_THRESHOLD_MILLI, direction: 'rising', effectId: 'starvation-health-penalty', cooldownTicks: HEALTH_PENALTY_CADENCE_TICKS }],
      policyVersion,
    },
    {
      id: 'thirst', unit: 'milli-point', minMilli: 0, maxMilli: MAX_NEED_MILLI,
      urgencyDirection: 'higher', driftNumeratorPerMinute: 3000, driftDenominator: 60,
      recoveryActionIds: ['DRINK'],
      thresholdRules: [{ thresholdMilli: HEALTH_PENALTY_NEED_THRESHOLD_MILLI, direction: 'rising', effectId: 'starvation-health-penalty', cooldownTicks: HEALTH_PENALTY_CADENCE_TICKS }],
      policyVersion,
    },
    {
      id: 'fatigue', unit: 'milli-point', minMilli: 0, maxMilli: MAX_NEED_MILLI,
      urgencyDirection: 'higher', driftNumeratorPerMinute: 4000, driftDenominator: 60,
      recoveryActionIds: ['SLEEP', 'REST'],
      thresholdRules: [],
      policyVersion,
    },
  ]);
}

/**
 * Drift rasional satu need (§77.2): total = rate*dt + remainder;
 * deltaMilli = trunc(total/denominator); newRemainder =
 * total - deltaMilli*denominator (bertanda, |sisa| < denominator);
 * nilai dijepit ke [0,100000]. Tanpa float.
 */
export function computeDrift(valueMilli, remainderNumerator, rateNumerator, rateDenominator, deltaTicks) {
  if (!Number.isSafeInteger(valueMilli) || valueMilli < 0 || valueMilli > MAX_NEED_MILLI) {
    throw new RangeError('computeDrift: valueMilli wajib integer 0..100000');
  }
  if (!Number.isSafeInteger(remainderNumerator)) {
    throw new RangeError('computeDrift: remainderNumerator wajib safe integer');
  }
  if (!Number.isSafeInteger(rateNumerator) || !Number.isSafeInteger(rateDenominator) || rateDenominator < 1) {
    throw new RangeError('computeDrift: rate wajib numerator safe integer & denominator >= 1');
  }
  if (Math.abs(remainderNumerator) >= rateDenominator) {
    throw new RangeError('computeDrift: |remainderNumerator| wajib < rateDenominator');
  }
  if (!Number.isSafeInteger(deltaTicks) || deltaTicks < 0) {
    throw new RangeError('computeDrift: deltaTicks wajib integer >= 0');
  }
  const total = rateNumerator * deltaTicks + remainderNumerator;
  if (!Number.isSafeInteger(total)) {
    throw new RangeError('computeDrift: total melampaui safe integer untuk interval ini');
  }
  const deltaMilli = Math.trunc(total / rateDenominator);
  const newRemainder = total - deltaMilli * rateDenominator;
  const raw = valueMilli + deltaMilli;
  const clamped = raw < 0 ? 0 : (raw > MAX_NEED_MILLI ? MAX_NEED_MILLI : raw);
  return { valueMilli: clamped, remainderNumerator: newRemainder, deltaMilli };
}

/** Recovery aditif (delta negatif = pemulihan) dengan penjepit [0,100000]. */
export function computeRecovery(valueMilli, deltaMilli) {
  if (!Number.isSafeInteger(valueMilli) || valueMilli < 0 || valueMilli > MAX_NEED_MILLI) {
    throw new RangeError('computeRecovery: valueMilli wajib integer 0..100000');
  }
  if (!Number.isSafeInteger(deltaMilli)) {
    throw new RangeError('computeRecovery: deltaMilli wajib safe integer');
  }
  return Math.max(0, Math.min(MAX_NEED_MILLI, valueMilli + deltaMilli));
}

/**
 * Tick crossing threshold berikutnya secara eksak (§77.2), atau null
 * bila nilai sudah berada melewati/tepat pada threshold arah rule,
 * atau rate tidak bergerak ke arah threshold. `fromTick` adalah tick
 * awal interval; hasil adalah tick pertama sesudah fromTick saat
 * nilai hasil drift mencapai/melewati threshold.
 */
export function computeThresholdCrossingTick(valueMilli, remainderNumerator, definition, rule, fromTick) {
  const rate = definition.driftNumeratorPerMinute;
  const den = definition.driftDenominator;
  const threshold = rule.thresholdMilli;
  if (rule.direction === 'rising') {
    if (valueMilli >= threshold || rate <= 0) return null;
    const needDelta = threshold - valueMilli; // > 0 wajib dicapai trunc(total/den)
    const k = ceilDiv(needDelta * den - remainderNumerator, rate);
    return fromTick + Math.max(1, k);
  }
  // falling
  if (valueMilli <= threshold || rate >= 0) return null;
  const needDrop = valueMilli - threshold; // > 0; perlu trunc(total/den) <= -needDrop
  const k = ceilDiv(needDrop * den + remainderNumerator, -rate);
  return fromTick + Math.max(1, k);
}

/** Apakah nilai berada melewati/tepat pada threshold untuk arah rule. */
export function isBeyondThreshold(valueMilli, rule) {
  return rule.direction === 'rising' ? valueMilli >= rule.thresholdMilli : valueMilli <= rule.thresholdMilli;
}

/** Flag awal dari nilai kini tanpa efek retroaktif (§77.3). */
export function initialThresholdFlags(valueMilli, definition) {
  const flags = {};
  for (const rule of definition.thresholdRules) {
    flags[rule.effectId] = isBeyondThreshold(valueMilli, rule);
  }
  return flags;
}

/**
 * Evaluasi transisi flag satu need setelah drift: mengembalikan
 * {flags (baru), crossings:[{effectId,thresholdMilli,direction,valueMilli}]}
 * terurut thresholdMilli naik lalu effectId (§77.2). Crossing hanya
 * bila transisi dari belum-melewati ke melewati.
 */
export function evaluateThresholdTransitions(previousValueMilli, currentValueMilli, previousFlags, definition) {
  void previousValueMilli;
  const flags = {};
  const crossings = [];
  for (const rule of definition.thresholdRules) {
    const beyond = isBeyondThreshold(currentValueMilli, rule);
    flags[rule.effectId] = beyond;
    if (beyond && previousFlags[rule.effectId] !== true) {
      crossings.push({
        effectId: rule.effectId,
        thresholdMilli: rule.thresholdMilli,
        direction: rule.direction,
        valueMilli: currentValueMilli,
      });
    }
  }
  crossings.sort((a, b) => (a.thresholdMilli - b.thresholdMilli)
    || (a.effectId < b.effectId ? -1 : (a.effectId > b.effectId ? 1 : 0)));
  return { flags, crossings };
}
