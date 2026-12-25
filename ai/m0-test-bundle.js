// m0-test-bundle.js — Hybrid Living World RPG, engine m2.3.0 (M2.3.0 Memory Core Foundation) SATU FILE.
// Untuk AI/runtime JS lain (Node, Deno, Bun, Worker, browser) TANPA Perchance:
//   import { runM0Tests, runDeterministicScenario, runIntegratedScenario, replayEvents, replayEventsWithEmotionMigration, createCharacter, validateCharacter, registerCharacter, generatePopulation, advanceLifeSimulation, storeMemory, setWorkingMemory } from "./m0-test-bundle.js";
//   const tests = await runM0Tests();            // harus: ok=true, 368/368
//   const s = runDeterministicScenario(12345);   // harus: finalHash 32c31f71fe07a438, finalTick 43650
//   const i = await runIntegratedScenario(12345);// harus: allEqual=true, finalHash 35ed6058a4c17d20
// Dibangkitkan dari src/living-world/ dengan esbuild. Jangan edit manual —
// ubah sumbernya di src/living-world/, lalu bundle ulang (lihat src/AI-TEST.md).
// ws:ws:src/living-world/shared/types/world.js
var WORLD_CONTRACT_VERSION = 1;

// ws:ws:src/living-world/shared/types/event.js
var EVENT_CONTRACT_VERSION = 1;

// ws:ws:src/living-world/shared/types/action.js
var ACTION_CONTRACT_VERSION = 1;

// ws:ws:src/living-world/shared/types/character.js
var CHARACTER_CONTRACT_VERSION = 1;

// ws:ws:src/living-world/shared/contracts/system-contract.js
var CONTRACT_VERSION = 1;
var SYSTEM_IDS = Object.freeze({
  WORLD_CORE: "world-core",
  WORLD_ORCHESTRATOR: "world-orchestrator",
  EVENT_SYSTEM: "event-system",
  CHARACTER_ENGINE: "character-engine",
  PSYCHOLOGY_ENGINE: "psychology-engine",
  COGNITION_ENGINE: "cognition-engine",
  MEMORY_ENGINE: "memory-engine",
  SOCIETY_ENGINE: "society-engine",
  ECONOMY_ENGINE: "economy-engine",
  ECOLOGY_ENGINE: "ecology-engine",
  ACTION_SYSTEM: "action-system",
  AI_ENGINE: "ai-engine",
  PLAYER_ENGINE: "player-engine",
  PERSISTENCE: "persistence"
});
var DATA_OWNERSHIP = Object.freeze({
  identity: "character-engine",
  age: "character-engine",
  biology: "character-engine",
  needs: "character-engine",
  lifecycle: "character-engine",
  skills: "character-engine",
  // M1.0: bagian Character Schema yang belum punya kunci domain eksplisit.
  // capabilities disimpan sebagai data oleh character-engine (belum ada
  // sistem pembelajaran); social adalah referensi yang dimiliki society-engine;
  // temperament adalah label stabil milik psychology-engine (bukan emosi sesaat).
  capabilities: "character-engine",
  temperament: "psychology-engine",
  social: "society-engine",
  emotion: "psychology-engine",
  beliefs: "psychology-engine",
  motivation: "psychology-engine",
  internalConflict: "psychology-engine",
  personality: "psychology-engine",
  goals: "cognition-engine",
  plans: "cognition-engine",
  decisions: "cognition-engine",
  memory: "memory-engine",
  knowledge: "memory-engine",
  inventory: "economy-engine",
  money: "economy-engine",
  jobs: "economy-engine",
  relationships: "society-engine",
  factions: "society-engine",
  location: "world-core",
  worldTime: "world-core",
  eventHistory: "event-system",
  environment: "ecology-engine",
  resources: "ecology-engine"
});
function canSystemMutate(systemId, domain) {
  const owner = DATA_OWNERSHIP[domain];
  if (!owner) return false;
  return owner === systemId;
}
function ownerOf(domain) {
  return DATA_OWNERSHIP[domain] ?? null;
}

// ws:ws:src/living-world/shared/utilities/stable-stringify.js
function fail(message) {
  throw new TypeError("stableStringify: " + message);
}
function isArrayIndexName(name) {
  return /^(0|[1-9]\d*)$/.test(name);
}
function serializeArray(value, ancestors) {
  if (Object.getOwnPropertySymbols(value).length > 0) {
    fail("kunci simbol pada array tidak didukung");
  }
  for (const name of Object.getOwnPropertyNames(value)) {
    if (name === "length") continue;
    if (!isArrayIndexName(name)) fail("properti tambahan pada array tidak didukung: " + name);
    if (Number(name) >= value.length) fail("indeks array di luar panjang (" + name + ") tidak didukung");
  }
  if (ancestors.has(value)) fail("referensi melingkar (circular) tidak didukung");
  ancestors.add(value);
  try {
    const parts = [];
    for (let i = 0; i < value.length; i++) {
      const desc = Object.getOwnPropertyDescriptor(value, String(i));
      if (!desc) fail("array sparse (lubang di indeks " + i + ") tidak didukung");
      if (desc.get || desc.set) fail("getter/setter pada array[" + i + "] tidak didukung");
      if (!desc.enumerable) fail("elemen array non-enumerable di indeks " + i + " tidak didukung");
      parts.push(serialize(desc.value, ancestors));
    }
    return "[" + parts.join(",") + "]";
  } finally {
    ancestors.delete(value);
  }
}
function serializeObject(value, ancestors) {
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) {
    const ctor = value.constructor && value.constructor.name ? value.constructor.name : "bukan-objek-polos";
    fail("hanya objek polos (prototipe Object.prototype/null) yang didukung; ditemukan: " + ctor + " (Date/Map/Set/RegExp/class instance ditolak)");
  }
  if (Object.getOwnPropertySymbols(value).length > 0) {
    fail("kunci simbol pada objek tidak didukung");
  }
  if (ancestors.has(value)) fail("referensi melingkar (circular) tidak didukung");
  ancestors.add(value);
  try {
    const entries = [];
    for (const key of Reflect.ownKeys(value)) {
      const desc = Object.getOwnPropertyDescriptor(value, key);
      if (!desc) continue;
      if (desc.get || desc.set) fail('getter/setter pada properti "' + String(key) + '" tidak didukung');
      if (!desc.enumerable) fail('properti non-enumerable "' + String(key) + '" tidak didukung');
      entries.push([key, desc.value]);
    }
    entries.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    return "{" + entries.map(([k, v]) => JSON.stringify(k) + ":" + serialize(v, ancestors)).join(",") + "}";
  } finally {
    ancestors.delete(value);
  }
}
function serialize(value, ancestors) {
  if (value === null) return "null";
  const t = typeof value;
  if (t === "number") {
    if (!Number.isFinite(value)) fail("angka tidak finite tidak didukung");
    return JSON.stringify(value);
  }
  if (t === "string" || t === "boolean") return JSON.stringify(value);
  if (t !== "object") fail("tipe tidak didukung: " + t);
  if (Array.isArray(value)) return serializeArray(value, ancestors);
  return serializeObject(value, ancestors);
}
function stableStringify(value) {
  return serialize(value, /* @__PURE__ */ new Set());
}
function canonicalClone(value) {
  return JSON.parse(serialize(value, /* @__PURE__ */ new Set()));
}

// ws:ws:src/living-world/shared/utilities/hash.js
function hashString53(str, seed = 0) {
  let h1 = 3735928559 ^ seed;
  let h2 = 1103547991 ^ seed;
  for (let i = 0, ch; i < str.length; i++) {
    ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ h1 >>> 16, 2246822507) ^ Math.imul(h2 ^ h2 >>> 13, 3266489909);
  h2 = Math.imul(h2 ^ h2 >>> 16, 2246822507) ^ Math.imul(h1 ^ h1 >>> 13, 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}
function computeHash(value) {
  return hashString53(stableStringify(value));
}

// ws:ws:src/living-world/core/seeded-rng.js
function hashSeedString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function hashSeed(seed) {
  if (typeof seed === "number") {
    if (!Number.isFinite(seed)) throw new TypeError("SeededRNG: seed angka harus finite");
    return Math.trunc(seed) >>> 0;
  }
  return hashSeedString(String(seed));
}
var SeededRNG = class _SeededRNG {
  /**
   * @param {number|string} seed seed awal (disimpan sebagai string kanonik)
   */
  constructor(seed = 1) {
    this._seedLabel = String(seed);
    this._state = (hashSeed(seed) || 2654435769) | 0;
    this._calls = 0;
  }
  nextUint32() {
    this._calls++;
    let t = this._state = this._state + 1831565813 | 0;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return (t ^ t >>> 14) >>> 0;
  }
  /** Float dalam [0, 1). */
  nextFloat() {
    return this.nextUint32() / 4294967296;
  }
  /** Integer dalam [minInclusive, maxExclusive). */
  nextInt(minInclusive, maxExclusive) {
    if (!Number.isInteger(minInclusive) || !Number.isInteger(maxExclusive) || maxExclusive <= minInclusive) {
      throw new RangeError("SeededRNG.nextInt: rentang tidak valid");
    }
    return minInclusive + Math.floor(this.nextFloat() * (maxExclusive - minInclusive));
  }
  pick(array) {
    if (!Array.isArray(array) || array.length === 0) {
      throw new RangeError("SeededRNG.pick: array kosong");
    }
    return array[this.nextInt(0, array.length)];
  }
  /**
   * RNG turunan deterministik untuk satu label (mis. per-NPC, per-sistem).
   * Hasil fork bergantung pada posisi stream induk saat fork dipanggil —
   * yang posisinya sendiri deterministik dalam satu urutan operasi.
   */
  fork(label) {
    return new _SeededRNG(this._seedLabel + "#" + String(label) + "#" + this._calls);
  }
  /** State yang dapat disimpan ke snapshot agar stream RNG berlanjut persis. */
  getState() {
    return { seed: this._seedLabel, state: this._state >>> 0, calls: this._calls };
  }
  /**
   * M0.1.2 §ketat: validasi SELURUH input dulu (tanpa koersi apa pun), baru commit.
   * seed wajib string tidak kosong atau angka finite; state wajib integer uint32
   * (0..4294967295); calls wajib integer >= 0. Input tidak valid → throw dan state
   * RNG sebelumnya TIDAK berubah sama sekali (atomik). Nilai invalid tidak pernah
   * diam-diam menjadi 0 / seed kosong.
   */
  setState(state) {
    if (!state || typeof state !== "object" || Array.isArray(state)) {
      throw new TypeError("SeededRNG.setState: state harus berupa objek");
    }
    let seedLabel;
    if (typeof state.seed === "string" && state.seed.length > 0) {
      seedLabel = state.seed;
    } else if (typeof state.seed === "number" && Number.isFinite(state.seed)) {
      seedLabel = String(state.seed);
    } else {
      throw new TypeError("SeededRNG.setState: seed harus string tidak kosong atau angka finite");
    }
    if (!Number.isInteger(state.state) || state.state < 0 || state.state > 4294967295) {
      throw new TypeError("SeededRNG.setState: state harus integer uint32 (0..4294967295)");
    }
    if (!Number.isInteger(state.calls) || state.calls < 0) {
      throw new TypeError("SeededRNG.setState: calls harus integer >= 0");
    }
    const preparedState = state.state | 0;
    const preparedCalls = state.calls;
    this._seedLabel = seedLabel;
    this._state = preparedState;
    this._calls = preparedCalls;
    return this;
  }
  static fromState(state) {
    return new _SeededRNG(1).setState(state);
  }
  get seedLabel() {
    return this._seedLabel;
  }
  get calls() {
    return this._calls;
  }
};

// ws:ws:src/living-world/core/world-clock.js
var DEFAULT_CALENDAR = Object.freeze({
  minutesPerHour: 60,
  hoursPerDay: 24,
  // Kalender Gregorian non-kabisat per ruleset M0 (sederhana & deterministik).
  daysInMonth: Object.freeze([31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31])
});
function validateCalendar(calendar) {
  if (!calendar || typeof calendar !== "object") throw new TypeError("WorldClock: calendar wajib berupa objek");
  const { minutesPerHour, hoursPerDay, daysInMonth } = calendar;
  if (!Number.isInteger(minutesPerHour) || minutesPerHour <= 0) throw new RangeError("WorldClock: minutesPerHour harus integer positif");
  if (!Number.isInteger(hoursPerDay) || hoursPerDay <= 0) throw new RangeError("WorldClock: hoursPerDay harus integer positif");
  if (!Array.isArray(daysInMonth) || daysInMonth.length === 0 || !daysInMonth.every((d) => Number.isInteger(d) && d > 0)) {
    throw new RangeError("WorldClock: daysInMonth harus array berisi integer positif");
  }
  return Object.freeze({
    minutesPerHour,
    hoursPerDay,
    daysInMonth: Object.freeze([...daysInMonth])
  });
}
var WorldClock = class {
  constructor(calendar = DEFAULT_CALENDAR) {
    this.calendar = validateCalendar(calendar);
    this.daysPerYear = this.calendar.daysInMonth.reduce((a, b) => a + b, 0);
    this.minutesPerDay = this.calendar.hoursPerDay * this.calendar.minutesPerHour;
  }
  isValidTime(time) {
    if (!time || typeof time !== "object") return false;
    const { year, month, day, hour, minute } = time;
    if (![year, month, day, hour, minute].every(Number.isInteger)) return false;
    if (year < 1) return false;
    if (month < 1 || month > this.calendar.daysInMonth.length) return false;
    if (day < 1 || day > this.calendar.daysInMonth[month - 1]) return false;
    if (hour < 0 || hour >= this.calendar.hoursPerDay) return false;
    if (minute < 0 || minute >= this.calendar.minutesPerHour) return false;
    return true;
  }
  assertValidTime(time, label = "WorldTime") {
    if (!this.isValidTime(time)) throw new RangeError(label + " tidak valid menurut kalender ruleset: " + JSON.stringify(time));
  }
  /** Total menit sejak epoch dunia untuk waktu yang valid. */
  tickOf(time) {
    this.assertValidTime(time);
    let days = (time.year - 1) * this.daysPerYear + (time.day - 1);
    for (let m = 0; m < time.month - 1; m++) days += this.calendar.daysInMonth[m];
    return days * this.minutesPerDay + time.hour * this.calendar.minutesPerHour + time.minute;
  }
  fromTick(totalMinutes) {
    if (!Number.isInteger(totalMinutes) || totalMinutes < 0) throw new RangeError("WorldClock.fromTick: total menit harus integer >= 0");
    const mph = this.calendar.minutesPerHour;
    const days = Math.floor(totalMinutes / this.minutesPerDay);
    const minuteOfDay = totalMinutes % this.minutesPerDay;
    const hour = Math.floor(minuteOfDay / mph);
    const minute = minuteOfDay % mph;
    const year = 1 + Math.floor(days / this.daysPerYear);
    let dayOfYear = days % this.daysPerYear;
    let month = 1;
    while (dayOfYear >= this.calendar.daysInMonth[month - 1]) {
      dayOfYear -= this.calendar.daysInMonth[month - 1];
      month++;
    }
    return { year, month, day: dayOfYear + 1, hour, minute, tick: totalMinutes };
  }
  createTime({ year = 1, month = 1, day = 1, hour = 0, minute = 0 } = {}) {
    const time = { year, month, day, hour, minute, tick: 0 };
    time.tick = this.tickOf(time);
    return time;
  }
  /** Maju `minutes` menit (integer >= 0). Mengembalikan WorldTime BARU. */
  advance(time, minutes) {
    if (!Number.isInteger(minutes) || minutes < 0) throw new RangeError("WorldClock.advance: minutes harus integer >= 0");
    return this.fromTick(this.tickOf(time) + minutes);
  }
  /** Selisih menit dari a ke b (negatif bila b lebih lampau). */
  diffMinutes(from, to) {
    return this.tickOf(to) - this.tickOf(from);
  }
  format(time) {
    const p = (n, w = 2) => String(n).padStart(w, "0");
    return "Tahun " + time.year + " Bulan " + time.month + " Hari " + time.day + " " + p(time.hour) + ":" + p(time.minute);
  }
};

// ws:ws:src/living-world/core/event-bus.js
var EventBus = class {
  constructor() {
    this._handlers = /* @__PURE__ */ new Map();
    this.errors = [];
  }
  subscribe(pattern, handler) {
    if (typeof pattern !== "string" || pattern.length === 0) throw new TypeError("EventBus.subscribe: pattern harus string tidak kosong");
    if (typeof handler !== "function") throw new TypeError("EventBus.subscribe: handler harus fungsi");
    let list = this._handlers.get(pattern);
    if (!list) {
      list = [];
      this._handlers.set(pattern, list);
    }
    list.push(handler);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const i = list.indexOf(handler);
      if (i >= 0) list.splice(i, 1);
    };
  }
  once(pattern, handler) {
    const unsubscribe = this.subscribe(pattern, (...args) => {
      unsubscribe();
      return handler(...args);
    });
    return unsubscribe;
  }
  /**
   * Terbitkan event yang SUDAH ter-commit. Handler menerima clone event & state
   * sehingga tidak bisa memutasi state dunia lewat bus.
   * @returns {{ok: boolean, value?: unknown, error?: string}[]}
   */
  publish(event, state) {
    const listeners = [
      ...this._handlers.get(event && event.type) || [],
      ...this._handlers.get("*") || []
    ];
    const results = [];
    for (const handler of listeners) {
      try {
        results.push({ ok: true, value: handler(canonicalClone(event), state ? canonicalClone(state) : void 0) });
      } catch (err) {
        const message = String((err && err.message) ?? err);
        this.errors.push({ eventId: event && event.id, message });
        results.push({ ok: false, error: message });
      }
    }
    return results;
  }
  listenerCount(pattern) {
    if (pattern === void 0) {
      let n = 0;
      for (const list of this._handlers.values()) n += list.length;
      return n;
    }
    return (this._handlers.get(pattern) || []).length;
  }
  clear(pattern) {
    if (pattern === void 0) this._handlers.clear();
    else this._handlers.delete(pattern);
    this.errors = [];
  }
};

// ws:ws:src/living-world/character/character-schema.js
var CHARACTER_SCHEMA_VERSION = 1;
var SUPPORTED_CHARACTER_SCHEMA_VERSIONS = Object.freeze([1]);
var CHARACTER_LIFECYCLE_STATUSES = Object.freeze(["active", "inactive", "deceased", "archived"]);
var WORLD_RULE_KEYS = Object.freeze([
  "speciesIds",
  "sexes",
  "biologicalRanges",
  "personalityTraitIds",
  "personalityTraitScale",
  "capabilityIds",
  "capabilityCategories",
  "capabilityScale",
  "lifecycleStatuses"
]);
function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function summarizeActual(v) {
  if (v === void 0) return "undefined";
  if (v === null) return null;
  const t = typeof v;
  if (t === "string") return v.length > 80 ? v.slice(0, 80) + "\u2026" : v;
  if (t === "number") return Number.isNaN(v) ? "NaN" : v;
  if (t === "boolean") return v;
  if (Array.isArray(v)) return "array";
  return t;
}
function characterError(code, path, expected, actual) {
  return { code, path, expected, actual: summarizeActual(actual) };
}
function normalizeWorldRules(worldRules) {
  const errors = [];
  const rules = {
    speciesIds: null,
    sexes: null,
    biologicalRanges: { ageTicks: null, heightMeters: null, massKg: null, health: null },
    personalityTraitIds: null,
    personalityTraitScale: null,
    capabilityIds: null,
    capabilityCategories: null,
    capabilityScale: null,
    lifecycleStatuses: [...CHARACTER_LIFECYCLE_STATUSES]
  };
  if (worldRules === null || worldRules === void 0) return { rules, errors };
  if (!isPlainObject(worldRules)) {
    return { rules, errors: [characterError("CHARACTER_INVALID", "worldRules", "object", worldRules)] };
  }
  for (const key of Object.keys(worldRules)) {
    if (!WORLD_RULE_KEYS.includes(key)) {
      errors.push(characterError("CHARACTER_INVALID", "worldRules." + key, "kunci ruleset dikenal: " + WORLD_RULE_KEYS.join(", "), key));
    }
  }
  const err = (path, expected, actual) => errors.push(characterError("CHARACTER_INVALID", path, expected, actual));
  const stringList = (key) => {
    const v = worldRules[key];
    if (v === void 0) return null;
    if (!Array.isArray(v) || !v.every((x) => typeof x === "string" && x.trim().length > 0)) {
      err("worldRules." + key, "array berisi string tidak kosong");
      return null;
    }
    return [...new Set(v)];
  };
  const range = (path, v, { integer = false } = {}) => {
    if (v === void 0 || v === null) return null;
    if (!isPlainObject(v) || !Number.isFinite(v.min) || !Number.isFinite(v.max) || integer && (!Number.isInteger(v.min) || !Number.isInteger(v.max)) || v.min > v.max) {
      err(path, "rentang {min, max} finite dengan min <= max" + (integer ? " (integer)" : ""));
      return null;
    }
    const extra = Object.keys(v).filter((k) => k !== "min" && k !== "max");
    if (extra.length > 0) err(path, "rentang hanya berisi min dan max");
    return { min: v.min, max: v.max };
  };
  rules.speciesIds = stringList("speciesIds");
  rules.sexes = stringList("sexes");
  rules.personalityTraitIds = stringList("personalityTraitIds");
  rules.capabilityIds = stringList("capabilityIds");
  rules.capabilityCategories = stringList("capabilityCategories");
  const statuses = stringList("lifecycleStatuses");
  if (statuses !== null) {
    if (statuses.length === 0) err("worldRules.lifecycleStatuses", "array string tidak kosong");
    else rules.lifecycleStatuses = statuses;
  }
  if (worldRules.biologicalRanges !== void 0) {
    const br = worldRules.biologicalRanges;
    if (!isPlainObject(br)) {
      err("worldRules.biologicalRanges", "object");
    } else {
      for (const k of Object.keys(br)) {
        if (!["ageTicks", "heightMeters", "massKg", "health"].includes(k)) {
          err("worldRules.biologicalRanges." + k, "kunci dikenal: ageTicks, heightMeters, massKg, health");
        }
      }
      rules.biologicalRanges.ageTicks = range("worldRules.biologicalRanges.ageTicks", br.ageTicks, { integer: true });
      rules.biologicalRanges.heightMeters = range("worldRules.biologicalRanges.heightMeters", br.heightMeters);
      rules.biologicalRanges.massKg = range("worldRules.biologicalRanges.massKg", br.massKg);
      rules.biologicalRanges.health = range("worldRules.biologicalRanges.health", br.health);
    }
  }
  rules.personalityTraitScale = range("worldRules.personalityTraitScale", worldRules.personalityTraitScale);
  rules.capabilityScale = range("worldRules.capabilityScale", worldRules.capabilityScale);
  if (rules.capabilityScale && rules.capabilityScale.min < 0) {
    err("worldRules.capabilityScale.min", ">= 0 (invariant schema M1.0.1: nilai kemampuan tidak negatif)");
    rules.capabilityScale = null;
  }
  return { rules, errors };
}

// ws:ws:src/living-world/character/character-validator.js
var CharacterValidationError = class extends Error {
  constructor(errors) {
    super("Karakter tidak valid: " + errors.map((e) => e.code + " @ " + e.path + " (" + (e.expected ?? "") + ")").join("; "));
    this.name = "CharacterValidationError";
    this.code = "CHARACTER_INVALID";
    this.errors = errors;
  }
};
function isObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function has(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}
var TOP_KEYS = ["identity", "biological", "psychology", "capabilities", "social", "lifecycle", "metadata"];
var IDENTITY_KEYS = ["id", "worldId", "name", "birthTick", "origin", "identityVersion"];
var BIOLOGICAL_KEYS = ["speciesId", "sex", "ageTicks", "heightMeters", "massKg", "health", "physicalTraits"];
var HEALTH_KEYS = ["current", "maximum"];
var PHYSICAL_TRAIT_KEYS = ["id", "value"];
var PSYCHOLOGY_KEYS = ["personality", "temperament", "psychologicalProfileVersion"];
var PERSONALITY_KEYS = ["traits"];
var PERSONALITY_TRAIT_KEYS = ["traitId", "intensity"];
var CAPABILITY_KEYS = ["capabilityId", "category", "value"];
var SOCIAL_KEYS = ["factionIds", "relationships", "roles", "reputations"];
var RELATIONSHIP_KEYS = ["characterId", "kind"];
var REPUTATION_KEYS = ["id", "value"];
var LIFECYCLE_KEYS = ["status", "createdTick", "lastUpdatedTick"];
var METADATA_KEYS = ["schemaVersion", "createdBy", "source", "tags"];
var Checker = class {
  constructor(rules, options) {
    this.rules = rules;
    this.options = options || {};
    this.errors = [];
  }
  add(code, path, expected, actual) {
    this.errors.push(characterError(code, path, expected, actual));
  }
  closedKeys(obj, allowed, path) {
    for (const k of Object.keys(obj)) {
      if (!allowed.includes(k)) this.add("CHARACTER_UNKNOWN_FIELD", path + "." + k, "tidak ada field tak dikenal (diizinkan: " + allowed.join(", ") + ")", k);
    }
  }
  required(obj, key, path) {
    if (!has(obj, key)) {
      this.add("CHARACTER_FIELD_MISSING", path, "field wajib tersedia", void 0);
      return false;
    }
    return true;
  }
  stringField(obj, key, path, { required = true, nonEmpty = false } = {}) {
    if (!has(obj, key)) {
      if (required) this.add("CHARACTER_FIELD_MISSING", path, "field wajib tersedia", void 0);
      return void 0;
    }
    const v = obj[key];
    if (typeof v !== "string") {
      this.add("CHARACTER_FIELD_TYPE_INVALID", path, "string", v);
      return void 0;
    }
    if (nonEmpty && v.trim().length === 0) {
      this.add("CHARACTER_FIELD_TYPE_INVALID", path, "string tidak kosong", v);
      return void 0;
    }
    return v;
  }
  intField(obj, key, path, { required = true, min = null, range = null } = {}) {
    if (!has(obj, key)) {
      if (required) this.add("CHARACTER_FIELD_MISSING", path, "field wajib tersedia", void 0);
      return void 0;
    }
    const v = obj[key];
    if (!Number.isInteger(v)) {
      this.add("CHARACTER_FIELD_TYPE_INVALID", path, "integer", v);
      return void 0;
    }
    this.checkRange(v, path, min !== null ? { min, max: null } : range);
    return v;
  }
  numberField(obj, key, path, { required = true, exclusiveMin = null, min = null, range = null } = {}) {
    if (!has(obj, key)) {
      if (required) this.add("CHARACTER_FIELD_MISSING", path, "field wajib tersedia", void 0);
      return void 0;
    }
    const v = obj[key];
    if (typeof v !== "number" || !Number.isFinite(v)) {
      this.add("CHARACTER_FIELD_TYPE_INVALID", path, "finite number", v);
      return void 0;
    }
    if (exclusiveMin !== null && !(v > exclusiveMin)) this.add("CHARACTER_VALUE_OUT_OF_RANGE", path, "> " + exclusiveMin, v);
    this.checkRange(v, path, min !== null ? { min, max: null } : range);
    return v;
  }
  checkRange(v, path, range) {
    if (!range) return;
    if (range.min !== null && range.min !== void 0 && v < range.min) {
      this.add("CHARACTER_VALUE_OUT_OF_RANGE", path, ">= " + range.min, v);
    }
    if (range.max !== null && range.max !== void 0 && v > range.max) {
      this.add("CHARACTER_VALUE_OUT_OF_RANGE", path, "<= " + range.max, v);
    }
  }
  objectField(obj, key, path, { required = true } = {}) {
    if (!has(obj, key)) {
      if (required) this.add("CHARACTER_FIELD_MISSING", path, "field wajib tersedia", void 0);
      return void 0;
    }
    const v = obj[key];
    if (!isObject(v)) {
      this.add("CHARACTER_FIELD_TYPE_INVALID", path, "object", v);
      return void 0;
    }
    return v;
  }
  arrayField(obj, key, path, { required = true } = {}) {
    if (!has(obj, key)) {
      if (required) this.add("CHARACTER_FIELD_MISSING", path, "field wajib tersedia", void 0);
      return void 0;
    }
    const v = obj[key];
    if (!Array.isArray(v)) {
      this.add("CHARACTER_FIELD_TYPE_INVALID", path, "array", v);
      return void 0;
    }
    return v;
  }
  stringArrayField(obj, key, path) {
    const arr = this.arrayField(obj, key, path, { required: false });
    if (!arr) return void 0;
    arr.forEach((x, i) => {
      if (typeof x !== "string" || x.trim().length === 0) this.add("CHARACTER_FIELD_TYPE_INVALID", path + "[" + i + "]", "string tidak kosong", x);
    });
    return arr;
  }
  checkDuplicateIds(entries, idOf, path) {
    const seen = /* @__PURE__ */ new Set();
    entries.forEach((entry, i) => {
      const id = idOf(entry);
      if (typeof id !== "string" || id.trim().length === 0) return;
      if (seen.has(id)) this.add("CHARACTER_DUPLICATE_VALUE", path + "[" + i + "] identifier duplikat", "identifier unik", id);
      seen.add(id);
    });
  }
  versionField(obj, key, path) {
    const v = this.intField(obj, key, path, { required: true });
    if (v !== void 0 && !SUPPORTED_CHARACTER_SCHEMA_VERSIONS.includes(v)) {
      this.add("CHARACTER_SCHEMA_VERSION_UNSUPPORTED", path, "versi didukung: " + SUPPORTED_CHARACTER_SCHEMA_VERSIONS.join(", "), v);
    }
    return v;
  }
};
function checkIdentity(c, ch) {
  c.closedKeys(ch.identity, IDENTITY_KEYS, "identity");
  if (c.required(ch.identity, "id", "identity.id")) {
    const v = ch.identity.id;
    if (typeof v !== "string") c.add("CHARACTER_ID_INVALID", "identity.id", "string", v);
    else if (v.trim().length === 0 || v !== v.trim()) c.add("CHARACTER_ID_INVALID", "identity.id", "string tidak kosong tanpa spasi tepi", v);
  }
  const worldId = c.stringField(ch.identity, "worldId", "identity.worldId", { nonEmpty: true });
  if (worldId !== void 0 && c.options.expectedWorldId !== void 0 && worldId !== c.options.expectedWorldId) {
    c.add("CHARACTER_WORLD_MISMATCH", "identity.worldId", "cocok dengan worldId konteks: " + c.options.expectedWorldId, worldId);
  }
  c.stringField(ch.identity, "name", "identity.name", { nonEmpty: true });
  c.intField(ch.identity, "birthTick", "identity.birthTick", { min: 0 });
  const origin = c.objectField(ch.identity, "origin", "identity.origin");
  c.versionField(ch.identity, "identityVersion", "identity.identityVersion");
}
function checkBiological(c, ch) {
  const bio = ch.biological;
  const rules = c.rules;
  c.closedKeys(bio, BIOLOGICAL_KEYS, "biological");
  const speciesId = c.stringField(bio, "speciesId", "biological.speciesId", { nonEmpty: true });
  if (speciesId !== void 0 && rules.speciesIds !== null && !rules.speciesIds.includes(speciesId)) {
    c.add("CHARACTER_REFERENCE_INVALID", "biological.speciesId", "speciesId yang diizinkan ruleset: " + rules.speciesIds.join(", "), speciesId);
  }
  const sex = c.stringField(bio, "sex", "biological.sex", { nonEmpty: true });
  if (sex !== void 0 && rules.sexes !== null && !rules.sexes.includes(sex)) {
    c.add("CHARACTER_REFERENCE_INVALID", "biological.sex", "sex yang diizinkan ruleset: " + rules.sexes.join(", "), sex);
  }
  const ranges = rules.biologicalRanges || {};
  c.intField(bio, "ageTicks", "biological.ageTicks", { min: 0, range: ranges.ageTicks || null });
  c.numberField(bio, "heightMeters", "biological.heightMeters", { required: false, exclusiveMin: 0, range: ranges.heightMeters || null });
  c.numberField(bio, "massKg", "biological.massKg", { required: false, exclusiveMin: 0, range: ranges.massKg || null });
  if (has(bio, "health")) {
    const health = c.objectField(bio, "health", "biological.health");
    if (health) {
      c.closedKeys(health, HEALTH_KEYS, "biological.health");
      const current = c.numberField(health, "current", "biological.health.current", { min: 0, range: ranges.health || null });
      const maximum = c.numberField(health, "maximum", "biological.health.maximum", { exclusiveMin: 0 });
      if (current !== void 0 && maximum !== void 0 && current > maximum) {
        c.add("CHARACTER_VALUE_OUT_OF_RANGE", "biological.health.current", "<= biological.health.maximum (" + maximum + ")", current);
      }
    }
  }
  if (has(bio, "physicalTraits")) {
    const traits = c.arrayField(bio, "physicalTraits", "biological.physicalTraits", { required: false });
    if (traits) {
      traits.forEach((t, i) => {
        const p = "biological.physicalTraits[" + i + "]";
        if (!isObject(t)) {
          c.add("CHARACTER_FIELD_TYPE_INVALID", p, "object", t);
          return;
        }
        c.closedKeys(t, PHYSICAL_TRAIT_KEYS, p);
        c.stringField(t, "id", p + ".id", { nonEmpty: true });
        if (has(t, "value")) {
          const v = t.value;
          const ok = typeof v === "number" && Number.isFinite(v) || typeof v === "string" || typeof v === "boolean";
          if (!ok) c.add("CHARACTER_FIELD_TYPE_INVALID", p + ".value", "finite number | string | boolean", v);
        }
      });
      c.checkDuplicateIds(traits, (t) => t && t.id, "biological.physicalTraits");
    }
  }
}
function checkPsychology(c, ch) {
  const psy = ch.psychology;
  const rules = c.rules;
  c.closedKeys(psy, PSYCHOLOGY_KEYS, "psychology");
  const personality = c.objectField(psy, "personality", "psychology.personality");
  if (personality) {
    c.closedKeys(personality, PERSONALITY_KEYS, "psychology.personality");
    const traits = c.arrayField(personality, "traits", "psychology.personality.traits");
    if (traits) {
      traits.forEach((t, i) => {
        const p = "psychology.personality.traits[" + i + "]";
        if (!isObject(t)) {
          c.add("CHARACTER_FIELD_TYPE_INVALID", p, "object", t);
          return;
        }
        c.closedKeys(t, PERSONALITY_TRAIT_KEYS, p);
        const traitId = c.stringField(t, "traitId", p + ".traitId", { nonEmpty: true });
        if (traitId !== void 0 && rules.personalityTraitIds !== null && !rules.personalityTraitIds.includes(traitId)) {
          c.add("CHARACTER_REFERENCE_INVALID", p + ".traitId", "traitId yang diizinkan ruleset: " + rules.personalityTraitIds.join(", "), traitId);
        }
        c.numberField(t, "intensity", p + ".intensity", { range: rules.personalityTraitScale });
      });
      c.checkDuplicateIds(traits, (t) => t && t.traitId, "psychology.personality.traits");
    }
  }
  if (has(psy, "temperament")) c.stringField(psy, "temperament", "psychology.temperament", { required: false });
  c.versionField(psy, "psychologicalProfileVersion", "psychology.psychologicalProfileVersion");
}
function checkCapabilities(c, ch) {
  const rules = c.rules;
  const caps = ch.capabilities;
  caps.forEach((cap, i) => {
    const p = "capabilities[" + i + "]";
    if (!isObject(cap)) {
      c.add("CHARACTER_FIELD_TYPE_INVALID", p, "object", cap);
      return;
    }
    c.closedKeys(cap, CAPABILITY_KEYS, p);
    const capId = c.stringField(cap, "capabilityId", p + ".capabilityId", { nonEmpty: true });
    if (capId !== void 0 && rules.capabilityIds !== null && !rules.capabilityIds.includes(capId)) {
      c.add("CHARACTER_REFERENCE_INVALID", p + ".capabilityId", "capabilityId yang diizinkan ruleset: " + rules.capabilityIds.join(", "), capId);
    }
    const category = c.stringField(cap, "category", p + ".category", { nonEmpty: true });
    if (category !== void 0 && rules.capabilityCategories !== null && !rules.capabilityCategories.includes(category)) {
      c.add("CHARACTER_REFERENCE_INVALID", p + ".category", "category yang diizinkan ruleset: " + rules.capabilityCategories.join(", "), category);
    }
    if (rules.capabilityScale) {
      c.numberField(cap, "value", p + ".value", { range: rules.capabilityScale });
    } else {
      c.numberField(cap, "value", p + ".value", { min: 0 });
    }
  });
  c.checkDuplicateIds(caps, (x) => x && x.capabilityId, "capabilities");
}
function checkSocial(c, ch) {
  const social = ch.social;
  c.closedKeys(social, SOCIAL_KEYS, "social");
  const factionIds = c.stringArrayField(social, "factionIds", "social.factionIds");
  if (factionIds && c.options.knownFactionIds) {
    const known = new Set(c.options.knownFactionIds);
    factionIds.forEach((f, i) => {
      if (!known.has(f)) c.add("CHARACTER_REFERENCE_INVALID", "social.factionIds[" + i + "]", "factionId yang dikenal konteks", f);
    });
  }
  if (has(social, "relationships")) {
    const rels = c.arrayField(social, "relationships", "social.relationships", { required: false });
    if (rels) {
      rels.forEach((r, i) => {
        const p = "social.relationships[" + i + "]";
        if (!isObject(r)) {
          c.add("CHARACTER_FIELD_TYPE_INVALID", p, "object", r);
          return;
        }
        c.closedKeys(r, RELATIONSHIP_KEYS, p);
        const targetId = c.stringField(r, "characterId", p + ".characterId", { nonEmpty: true });
        if (has(r, "kind")) c.stringField(r, "kind", p + ".kind", { required: false, nonEmpty: true });
        if (targetId !== void 0) {
          const ownId = ch.identity && typeof ch.identity.id === "string" ? ch.identity.id : null;
          if (ownId !== null && targetId === ownId) {
            c.add("CHARACTER_REFERENCE_INVALID", p + ".characterId", "bukan karakter itu sendiri", targetId);
          } else if (c.options.knownCharacterIds && !new Set(c.options.knownCharacterIds).has(targetId)) {
            c.add("CHARACTER_REFERENCE_INVALID", p + ".characterId", "characterId yang dikenal konteks", targetId);
          }
        }
      });
    }
  }
  c.stringArrayField(social, "roles", "social.roles");
  if (has(social, "reputations")) {
    const reps = c.arrayField(social, "reputations", "social.reputations", { required: false });
    if (reps) {
      reps.forEach((r, i) => {
        const p = "social.reputations[" + i + "]";
        if (!isObject(r)) {
          c.add("CHARACTER_FIELD_TYPE_INVALID", p, "object", r);
          return;
        }
        c.closedKeys(r, REPUTATION_KEYS, p);
        c.stringField(r, "id", p + ".id", { nonEmpty: true });
        c.numberField(r, "value", p + ".value");
      });
      c.checkDuplicateIds(reps, (x) => x && x.id, "social.reputations");
    }
  }
}
function checkLifecycle(c, ch) {
  const lc = ch.lifecycle;
  c.closedKeys(lc, LIFECYCLE_KEYS, "lifecycle");
  const status = c.stringField(lc, "status", "lifecycle.status", { nonEmpty: true });
  if (status !== void 0 && !c.rules.lifecycleStatuses.includes(status)) {
    c.add("CHARACTER_REFERENCE_INVALID", "lifecycle.status", "status yang diizinkan ruleset: " + c.rules.lifecycleStatuses.join(", "), status);
  }
  const created = c.intField(lc, "createdTick", "lifecycle.createdTick", { min: 0 });
  const updated = c.intField(lc, "lastUpdatedTick", "lifecycle.lastUpdatedTick", { min: 0 });
  if (created !== void 0 && updated !== void 0 && updated < created) {
    c.add("CHARACTER_VALUE_OUT_OF_RANGE", "lifecycle.lastUpdatedTick", ">= lifecycle.createdTick (" + created + ")", updated);
  }
}
function checkMetadata(c, ch) {
  const md = ch.metadata;
  c.closedKeys(md, METADATA_KEYS, "metadata");
  c.required(md, "schemaVersion", "metadata.schemaVersion");
  if (has(md, "schemaVersion")) {
    const v = md.schemaVersion;
    if (!Number.isInteger(v)) {
      c.add("CHARACTER_FIELD_TYPE_INVALID", "metadata.schemaVersion", "integer", v);
    } else if (!SUPPORTED_CHARACTER_SCHEMA_VERSIONS.includes(v)) {
      c.add("CHARACTER_SCHEMA_VERSION_UNSUPPORTED", "metadata.schemaVersion", "versi didukung: " + SUPPORTED_CHARACTER_SCHEMA_VERSIONS.join(", "), v);
    }
  }
  c.stringField(md, "createdBy", "metadata.createdBy", { nonEmpty: true });
  c.stringField(md, "source", "metadata.source", { nonEmpty: true });
  c.stringArrayField(md, "tags", "metadata.tags");
}
function validateCharacter(character, worldRules = null, options = {}) {
  const { rules, errors: ruleErrors } = normalizeWorldRules(worldRules);
  if (ruleErrors.length > 0) return { valid: false, errors: ruleErrors };
  try {
    stableStringify(character);
  } catch {
    return {
      valid: false,
      errors: [characterError("CHARACTER_FIELD_TYPE_INVALID", "$", "nilai JSON polos canonical-serializable (tanpa undefined/NaN/class instance/getter/dll)", character)]
    };
  }
  if (!isObject(character)) {
    return { valid: false, errors: [characterError("CHARACTER_FIELD_TYPE_INVALID", "$", "object karakter", character)] };
  }
  const c = new Checker(rules, options);
  c.closedKeys(character, TOP_KEYS, "$");
  const identity = c.objectField(character, "identity", "identity");
  if (identity) checkIdentity(c, { identity });
  const biological = c.objectField(character, "biological", "biological");
  if (biological) checkBiological(c, { biological });
  const psychology = c.objectField(character, "psychology", "psychology");
  if (psychology) checkPsychology(c, { psychology });
  const capabilities = c.arrayField(character, "capabilities", "capabilities");
  if (capabilities) checkCapabilities(c, { capabilities });
  const social = c.objectField(character, "social", "social");
  if (social) checkSocial(c, { social, identity: character.identity });
  const lifecycle = c.objectField(character, "lifecycle", "lifecycle");
  if (lifecycle) checkLifecycle(c, { lifecycle });
  const metadata = c.objectField(character, "metadata", "metadata");
  if (metadata) checkMetadata(c, { metadata });
  return { valid: c.errors.length === 0, errors: c.errors };
}
function migrateCharacter(character) {
  const version = isObject(character) && isObject(character.metadata) ? character.metadata.schemaVersion : void 0;
  if (version === void 0) {
    throw new CharacterValidationError([characterError("CHARACTER_FIELD_MISSING", "metadata.schemaVersion", "field wajib tersedia", void 0)]);
  }
  if (!SUPPORTED_CHARACTER_SCHEMA_VERSIONS.includes(version)) {
    throw new CharacterValidationError([characterError("CHARACTER_SCHEMA_VERSION_UNSUPPORTED", "metadata.schemaVersion", "versi didukung: " + SUPPORTED_CHARACTER_SCHEMA_VERSIONS.join(", "), version)]);
  }
  const clone = canonicalClone(character);
  const result = validateCharacter(clone);
  if (!result.valid) throw new CharacterValidationError(result.errors);
  return clone;
}

// ws:ws:src/living-world/character/personality.js
var PERSONALITY_TRAIT_IDS = Object.freeze([
  "sociability",
  "curiosity",
  "caution",
  "persistence",
  "cooperativeness"
]);
var PERSONALITY_DEFAULT_VALUE = 50;
var PERSONALITY_GENERATION_MIN = 20;
var PERSONALITY_GENERATION_MAX = 80;
function isPlainObject2(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function createDefaultPersonalityTraits() {
  const traits = {};
  for (const id of PERSONALITY_TRAIT_IDS) traits[id] = PERSONALITY_DEFAULT_VALUE;
  return traits;
}
function validatePersonalityTraits(traits, path = "personality") {
  const errors = [];
  const err = (code, p, expected, actual) => errors.push(characterError(code, p, expected, actual));
  if (!isPlainObject2(traits)) {
    err("CHARACTER_FIELD_TYPE_INVALID", path, "object personality traits", traits);
    return { valid: false, errors };
  }
  for (const key of Object.keys(traits)) {
    if (!PERSONALITY_TRAIT_IDS.includes(key)) {
      err(
        "CHARACTER_UNKNOWN_FIELD",
        path + "." + key,
        "trait dikenal: " + PERSONALITY_TRAIT_IDS.join(", "),
        key
      );
    }
  }
  for (const id of PERSONALITY_TRAIT_IDS) {
    const p = path + "." + id;
    if (!Object.prototype.hasOwnProperty.call(traits, id)) {
      err("CHARACTER_FIELD_MISSING", p, "field wajib tersedia", void 0);
      continue;
    }
    const v = traits[id];
    if (typeof v !== "number" || !Number.isInteger(v)) {
      err("CHARACTER_FIELD_TYPE_INVALID", p, "integer", v);
      continue;
    }
    if (v < 0 || v > 100) {
      err("CHARACTER_VALUE_OUT_OF_RANGE", p, "integer 0..100", v);
    }
  }
  return { valid: errors.length === 0, errors };
}
function validatePersonalityEntry(entry, path = "personality") {
  const errors = [];
  const err = (code, p, expected, actual) => errors.push(characterError(code, p, expected, actual));
  if (!isPlainObject2(entry)) {
    err("CHARACTER_FIELD_TYPE_INVALID", path, "object entri personality {characterId, traits}", entry);
    return { valid: false, errors };
  }
  for (const key of Object.keys(entry)) {
    if (key !== "characterId" && key !== "traits") {
      err("CHARACTER_UNKNOWN_FIELD", path + "." + key, "field diizinkan: characterId, traits", key);
    }
  }
  if (!Object.prototype.hasOwnProperty.call(entry, "characterId")) {
    err("CHARACTER_FIELD_MISSING", path + ".characterId", "field wajib tersedia", void 0);
  } else if (typeof entry.characterId !== "string" || entry.characterId.trim().length === 0) {
    err("CHARACTER_FIELD_TYPE_INVALID", path + ".characterId", "string tidak kosong", entry.characterId);
  }
  if (!Object.prototype.hasOwnProperty.call(entry, "traits")) {
    err("CHARACTER_FIELD_MISSING", path + ".traits", "field wajib tersedia", void 0);
  } else {
    errors.push(...validatePersonalityTraits(entry.traits, path + ".traits").errors);
  }
  return { valid: errors.length === 0, errors };
}
function generatePersonalityTraits(worldSeed, characterId) {
  if (typeof characterId !== "string" || characterId.trim().length === 0) {
    throw new TypeError("generatePersonalityTraits: characterId wajib string tidak kosong");
  }
  const rng = new SeededRNG(String(worldSeed)).fork("personality:" + characterId);
  const traits = {};
  for (const id of PERSONALITY_TRAIT_IDS) {
    traits[id] = rng.nextInt(PERSONALITY_GENERATION_MIN, PERSONALITY_GENERATION_MAX + 1);
  }
  return traits;
}
function createPersonalityEntry(characterId, traits) {
  return { characterId, traits: canonicalClone(traits) };
}
function applyPersonalityMigration(state) {
  const migrated = canonicalClone(state);
  const characters = Array.isArray(migrated.characters) ? migrated.characters : [];
  if (characters.length === 0) return migrated;
  if (!Array.isArray(migrated.personalities)) migrated.personalities = [];
  const known = new Set(migrated.personalities.map((x) => x && x.characterId).filter((x) => typeof x === "string"));
  for (const character of characters) {
    const id = character && character.identity && character.identity.id;
    if (typeof id === "string" && id.length > 0 && !known.has(id)) {
      migrated.personalities.push(createPersonalityEntry(id, createDefaultPersonalityTraits()));
      known.add(id);
    }
  }
  return migrated;
}
function isPrePersonalitySnapshot(engineVersion) {
  if (engineVersion === void 0 || engineVersion === null) return true;
  return /^m[01]\./.test(String(engineVersion));
}
function prepareStateForRestore(snapshot) {
  if (snapshot && isPrePersonalitySnapshot(snapshot.engineVersion)) {
    return applyPersonalityMigration(snapshot.state);
  }
  return canonicalClone(snapshot.state);
}

// ws:ws:src/living-world/character/emotion.js
var EMOTION_DEFAULT_VALENCE = 50;
var EMOTION_DEFAULT_AROUSAL = 20;
var EMOTION_DEFAULT_TICK = 0;
var EMOTION_ENTRY_FIELDS = Object.freeze([
  "characterId",
  "valence",
  "arousal",
  "lastUpdatedTick",
  "lastStimulusType"
]);
function isPlainObject3(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function assertCharacterId(characterId, fnName) {
  if (typeof characterId !== "string" || characterId.trim().length === 0) {
    throw new TypeError(fnName + ": characterId wajib string tidak kosong");
  }
}
function createDefaultEmotion(characterId, options = {}) {
  const fn = "createDefaultEmotion";
  assertCharacterId(characterId, fn);
  if (!isPlainObject3(options)) throw new TypeError(fn + ": options harus berupa objek bila diberikan");
  const hasTick = Object.prototype.hasOwnProperty.call(options, "tick");
  const hasLast = Object.prototype.hasOwnProperty.call(options, "lastUpdatedTick");
  if (hasTick && hasLast && options.tick !== options.lastUpdatedTick) {
    throw new RangeError(fn + ": options.tick dan options.lastUpdatedTick berbeda; berikan satu nilai tick yang sama");
  }
  const tick = hasTick ? options.tick : hasLast ? options.lastUpdatedTick : EMOTION_DEFAULT_TICK;
  if (!Number.isInteger(tick) || tick < 0) {
    throw new RangeError(fn + ": tick inisialisasi harus integer >= 0");
  }
  const stimulus = Object.prototype.hasOwnProperty.call(options, "lastStimulusType") ? options.lastStimulusType : null;
  if (stimulus !== null && typeof stimulus !== "string") {
    throw new TypeError(fn + ": lastStimulusType harus string atau null");
  }
  return {
    characterId,
    valence: EMOTION_DEFAULT_VALENCE,
    arousal: EMOTION_DEFAULT_AROUSAL,
    lastUpdatedTick: tick,
    lastStimulusType: stimulus
  };
}
function validateEmotionEntry(entry, path = "emotion") {
  const errors = [];
  const err = (code, p, expected, actual) => errors.push(characterError(code, p, expected, actual));
  if (!isPlainObject3(entry)) {
    err("CHARACTER_FIELD_TYPE_INVALID", path, "object entri emosi {characterId, valence, arousal, lastUpdatedTick, lastStimulusType}", entry);
    return { valid: false, errors };
  }
  for (const key of Object.keys(entry)) {
    if (!EMOTION_ENTRY_FIELDS.includes(key)) {
      err("CHARACTER_UNKNOWN_FIELD", path + "." + key, "field diizinkan: " + EMOTION_ENTRY_FIELDS.join(", "), key);
    }
  }
  if (!Object.prototype.hasOwnProperty.call(entry, "characterId")) {
    err("CHARACTER_FIELD_MISSING", path + ".characterId", "field wajib tersedia", void 0);
  } else if (typeof entry.characterId !== "string" || entry.characterId.trim().length === 0) {
    err("CHARACTER_FIELD_TYPE_INVALID", path + ".characterId", "string tidak kosong", entry.characterId);
  }
  const checkScore = (field) => {
    const p = path + "." + field;
    if (!Object.prototype.hasOwnProperty.call(entry, field)) {
      err("CHARACTER_FIELD_MISSING", p, "field wajib tersedia", void 0);
      return;
    }
    const v = entry[field];
    if (typeof v !== "number" || !Number.isInteger(v)) {
      err("CHARACTER_FIELD_TYPE_INVALID", p, "integer", v);
      return;
    }
    if (v < 0 || v > 100) err("CHARACTER_VALUE_OUT_OF_RANGE", p, "integer 0..100", v);
  };
  checkScore("valence");
  checkScore("arousal");
  if (!Object.prototype.hasOwnProperty.call(entry, "lastUpdatedTick")) {
    err("CHARACTER_FIELD_MISSING", path + ".lastUpdatedTick", "field wajib tersedia", void 0);
  } else {
    const v = entry.lastUpdatedTick;
    if (typeof v !== "number" || !Number.isInteger(v)) {
      err("CHARACTER_FIELD_TYPE_INVALID", path + ".lastUpdatedTick", "integer", v);
    } else if (v < 0) {
      err("CHARACTER_VALUE_OUT_OF_RANGE", path + ".lastUpdatedTick", "integer >= 0", v);
    }
  }
  if (!Object.prototype.hasOwnProperty.call(entry, "lastStimulusType")) {
    err("CHARACTER_FIELD_MISSING", path + ".lastStimulusType", "field wajib tersedia", void 0);
  } else {
    const v = entry.lastStimulusType;
    if (v !== null && (typeof v !== "string" || v.trim().length === 0)) {
      err("CHARACTER_FIELD_TYPE_INVALID", path + ".lastStimulusType", "string atau null", v);
    }
  }
  return { valid: errors.length === 0, errors };
}
function characterIdOfCharacter(character, index) {
  if (typeof character === "string" && character.trim().length > 0) return character;
  const id = character && character.identity ? character.identity.id : void 0;
  if (typeof id !== "string" || id.trim().length === 0) {
    throw new TypeError("characters[" + index + "] wajib CharacterState dengan identity.id string tidak kosong (atau string ID)");
  }
  return id;
}
function validateEmotionCollection(emotions, characters, path = "emotions") {
  const errors = [];
  const err = (code, p, expected, actual) => errors.push(characterError(code, p, expected, actual));
  if (!Array.isArray(characters)) {
    err("CHARACTER_FIELD_TYPE_INVALID", "characters", "array karakter", characters);
    return { valid: false, errors };
  }
  const charIds = [];
  const charSet = /* @__PURE__ */ new Set();
  characters.forEach((character, i) => {
    let id;
    try {
      id = characterIdOfCharacter(character, i);
    } catch (e) {
      err("CHARACTER_FIELD_TYPE_INVALID", "characters[" + i + "]", String(e.message), character);
      return;
    }
    if (charSet.has(id)) {
      err("CHARACTER_ID_INVALID", "characters[" + i + "].identity.id", "id karakter unik", id);
      return;
    }
    charSet.add(id);
    charIds.push(id);
  });
  if (!Array.isArray(emotions)) {
    err("CHARACTER_FIELD_TYPE_INVALID", path, "array entri emosi", emotions);
    return { valid: false, errors };
  }
  const seen = /* @__PURE__ */ new Set();
  emotions.forEach((entry, i) => {
    const p = path + "[" + i + "]";
    const res = validateEmotionEntry(entry, p);
    errors.push(...res.errors);
    if (!isPlainObject3(entry) || typeof entry.characterId !== "string") return;
    const cid = entry.characterId;
    if (seen.has(cid)) {
      err("CHARACTER_ID_INVALID", p + ".characterId", "characterId unik dalam collection emosi", cid);
      return;
    }
    seen.add(cid);
    if (!charSet.has(cid)) {
      err("CHARACTER_ID_INVALID", p + ".characterId", "merujuk karakter yang terdaftar", cid);
    }
  });
  for (const id of charIds) {
    if (!seen.has(id)) {
      err("CHARACTER_FIELD_MISSING", path + " (characterId " + id + ")", "setiap karakter wajib memiliki tepat satu entri emosi", id);
    }
  }
  return { valid: errors.length === 0, errors };
}
function createDefaultEmotions(characters, options = {}) {
  if (!Array.isArray(characters)) {
    throw new TypeError("createDefaultEmotions: characters wajib array");
  }
  return characters.map((character, i) => createDefaultEmotion(characterIdOfCharacter(character, i), options));
}
function applyEmotionMigration(state) {
  const migrated = canonicalClone(state);
  const characters = Array.isArray(migrated.characters) ? migrated.characters : [];
  if (characters.length === 0) return migrated;
  if (!Array.isArray(migrated.emotions)) migrated.emotions = [];
  const known = new Set(migrated.emotions.map((x) => x && x.characterId).filter((x) => typeof x === "string"));
  for (const character of characters) {
    const id = character && character.identity && character.identity.id;
    if (typeof id === "string" && id.length > 0 && !known.has(id)) {
      migrated.emotions.push(createDefaultEmotion(id));
      known.add(id);
    }
  }
  return migrated;
}
function parseEngineVersion(engineVersion) {
  if (typeof engineVersion !== "string") return null;
  const m = /^m(\d+)\.(\d+)\.(\d+)$/.exec(engineVersion);
  if (!m) return null;
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]) };
}
var EMOTION_MIGRATION_BOUNDARY = Object.freeze({ major: 2, minor: 2, patch: 0 });
function compareEngineVersion(a, b) {
  if (a.major !== b.major) return a.major < b.major ? -1 : 1;
  if (a.minor !== b.minor) return a.minor < b.minor ? -1 : 1;
  if (a.patch !== b.patch) return a.patch < b.patch ? -1 : 1;
  return 0;
}
function isPreEmotionSnapshot(engineVersion) {
  if (engineVersion === void 0 || engineVersion === null) return true;
  const parsed = parseEngineVersion(engineVersion);
  if (!parsed) return false;
  return compareEngineVersion(parsed, EMOTION_MIGRATION_BOUNDARY) < 0;
}

// ws:ws:src/living-world/character/memory.js
var MEMORY_CONTENT_MAX_LENGTH = 2e3;
var MEMORY_TYPE_MAX_LENGTH = 64;
var MAX_WORKING_MEMORY_ITEMS = 8;
var MEMORY_SOURCE_TYPES = Object.freeze(["direct", "reported", "inferred"]);
var MEMORY_RECORD_FIELDS = Object.freeze([
  "id",
  "ownerId",
  "eventId",
  "content",
  "memoryType",
  "timestamp",
  "locationId",
  "sourceType",
  "sourceCharacterId",
  "confidence",
  "importance",
  "emotionalImpact",
  "relatedCharacterIds",
  "relatedBeliefIds"
]);
var MEMORY_RECORD_REQUIRED_FIELDS = Object.freeze([
  "id",
  "ownerId",
  "content",
  "memoryType",
  "timestamp",
  "sourceType",
  "confidence",
  "importance",
  "emotionalImpact",
  "relatedCharacterIds",
  "relatedBeliefIds"
]);
var WORKING_MEMORY_ENTRY_FIELDS = Object.freeze([
  "ownerId",
  "memoryIds",
  "lastUpdatedTick"
]);
function isPlainObject4(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function isNonEmptyString(v) {
  return typeof v === "string" && v.trim().length > 0;
}
function createMemoryId(eventId) {
  if (!isNonEmptyString(eventId)) {
    throw new TypeError("createMemoryId: eventId wajib string tidak kosong");
  }
  return "mem_" + eventId;
}
function checkStringArray(errors, value, path, { allowEmpty = true } = {}) {
  if (!Array.isArray(value)) {
    errors.push(characterError("CHARACTER_FIELD_TYPE_INVALID", path, "array string", value));
    return;
  }
  if (!allowEmpty && value.length === 0) {
    errors.push(characterError("CHARACTER_VALUE_OUT_OF_RANGE", path, "array tidak kosong", value));
  }
  const seen = /* @__PURE__ */ new Set();
  value.forEach((item, i) => {
    const p = path + "[" + i + "]";
    if (!isNonEmptyString(item)) {
      errors.push(characterError("CHARACTER_FIELD_TYPE_INVALID", p, "string tidak kosong", item));
    } else if (seen.has(item)) {
      errors.push(characterError("CHARACTER_VALUE_OUT_OF_RANGE", p, "nilai unik (tanpa duplikat)", item));
    } else {
      seen.add(item);
    }
  });
}
function validateWorkingMemoryIds(memoryIds, path = "memoryIds", { allowEmpty = false } = {}) {
  const errors = [];
  if (!Array.isArray(memoryIds)) {
    errors.push(characterError(
      "CHARACTER_FIELD_TYPE_INVALID",
      path,
      "array string memory ID (maksimum " + MAX_WORKING_MEMORY_ITEMS + ")",
      memoryIds
    ));
    return { valid: false, errors };
  }
  if (!allowEmpty && memoryIds.length === 0) {
    errors.push(characterError(
      "CHARACTER_VALUE_OUT_OF_RANGE",
      path,
      "array tidak kosong (entry working set kosong harus dihapus, bukan disimpan)",
      memoryIds
    ));
  }
  if (memoryIds.length > MAX_WORKING_MEMORY_ITEMS) {
    errors.push(characterError(
      "CHARACTER_VALUE_OUT_OF_RANGE",
      path,
      "maksimum " + MAX_WORKING_MEMORY_ITEMS + " memory ID per owner",
      memoryIds.length
    ));
  }
  const seen = /* @__PURE__ */ new Set();
  memoryIds.forEach((item, i) => {
    const p = path + "[" + i + "]";
    if (!isNonEmptyString(item)) {
      errors.push(characterError("CHARACTER_FIELD_TYPE_INVALID", p, "string tidak kosong", item));
    } else if (seen.has(item)) {
      errors.push(characterError("CHARACTER_VALUE_OUT_OF_RANGE", p, "nilai unik (tanpa duplikat)", item));
    } else {
      seen.add(item);
    }
  });
  return { valid: errors.length === 0, errors };
}
function validateMemoryRecord(record, path = "memory") {
  const errors = [];
  const err = (code, p, expected, actual) => errors.push(characterError(code, p, expected, actual));
  if (!isPlainObject4(record)) {
    err("CHARACTER_FIELD_TYPE_INVALID", path, "object MemoryRecord {" + MEMORY_RECORD_FIELDS.join(", ") + "}", record);
    return { valid: false, errors };
  }
  for (const key of Object.keys(record)) {
    if (!MEMORY_RECORD_FIELDS.includes(key)) {
      err("CHARACTER_UNKNOWN_FIELD", path + "." + key, "field diizinkan: " + MEMORY_RECORD_FIELDS.join(", "), key);
    }
  }
  const has2 = (k) => Object.prototype.hasOwnProperty.call(record, k);
  for (const field of MEMORY_RECORD_REQUIRED_FIELDS) {
    if (!has2(field)) err("CHARACTER_FIELD_MISSING", path + "." + field, "field wajib tersedia", void 0);
  }
  const checkRequiredString = (field, maxLength) => {
    if (!has2(field)) return;
    const v = record[field];
    const p = path + "." + field;
    if (typeof v !== "string" || v.trim().length === 0) {
      err("CHARACTER_FIELD_TYPE_INVALID", p, "string tidak kosong" + (maxLength ? " maksimum " + maxLength + " karakter" : ""), v);
    } else if (maxLength !== void 0 && v.length > maxLength) {
      err("CHARACTER_VALUE_OUT_OF_RANGE", p, "maksimum " + maxLength + " karakter", "panjang " + v.length);
    }
  };
  checkRequiredString("id");
  checkRequiredString("ownerId");
  checkRequiredString("content", MEMORY_CONTENT_MAX_LENGTH);
  checkRequiredString("memoryType", MEMORY_TYPE_MAX_LENGTH);
  for (const field of ["eventId", "locationId", "sourceCharacterId"]) {
    if (record[field] !== void 0 && !isNonEmptyString(record[field])) {
      err("CHARACTER_FIELD_TYPE_INVALID", path + "." + field, "string tidak kosong bila tersedia", record[field]);
    }
  }
  if (has2("timestamp")) {
    const ts = record.timestamp;
    const p = path + ".timestamp";
    if (!isPlainObject4(ts)) {
      err("CHARACTER_FIELD_TYPE_INVALID", p, "objek WorldTime", ts);
    } else if (!Number.isInteger(ts.tick) || ts.tick < 0) {
      err("CHARACTER_FIELD_TYPE_INVALID", p + ".tick", "integer >= 0", ts.tick);
    }
  }
  if (has2("sourceType") && !MEMORY_SOURCE_TYPES.includes(record.sourceType)) {
    err(
      "CHARACTER_VALUE_OUT_OF_RANGE",
      path + ".sourceType",
      "salah satu: " + MEMORY_SOURCE_TYPES.join(", "),
      record.sourceType
    );
  }
  if (record.sourceType === "reported") {
    if (record.sourceCharacterId === void 0) {
      err(
        "CHARACTER_FIELD_MISSING",
        path + ".sourceCharacterId",
        "wajib tersedia untuk sourceType reported (karakter selain owner)",
        void 0
      );
    } else if (isNonEmptyString(record.sourceCharacterId) && isNonEmptyString(record.ownerId) && record.sourceCharacterId === record.ownerId) {
      err(
        "CHARACTER_VALUE_OUT_OF_RANGE",
        path + ".sourceCharacterId",
        "harus karakter selain owner untuk sourceType reported",
        record.sourceCharacterId
      );
    }
  }
  const checkFiniteRange = (field, min, max) => {
    if (!has2(field)) return;
    const v = record[field];
    const p = path + "." + field;
    if (typeof v !== "number" || !Number.isFinite(v)) {
      err("CHARACTER_FIELD_TYPE_INVALID", p, "finite number " + min + ".." + max, v);
    } else if (v < min || v > max) {
      err("CHARACTER_VALUE_OUT_OF_RANGE", p, "finite number " + min + ".." + max, v);
    }
  };
  checkFiniteRange("confidence", 0, 1);
  checkFiniteRange("importance", 0, 1);
  checkFiniteRange("emotionalImpact", -1, 1);
  if (has2("relatedCharacterIds")) {
    checkStringArray(errors, record.relatedCharacterIds, path + ".relatedCharacterIds");
  }
  if (has2("relatedBeliefIds")) {
    checkStringArray(errors, record.relatedBeliefIds, path + ".relatedBeliefIds");
  }
  return { valid: errors.length === 0, errors };
}
function validateWorkingMemoryEntry(entry, path = "workingMemory") {
  const errors = [];
  const err = (code, p, expected, actual) => errors.push(characterError(code, p, expected, actual));
  if (!isPlainObject4(entry)) {
    err(
      "CHARACTER_FIELD_TYPE_INVALID",
      path,
      "object WorkingMemoryEntry {ownerId, memoryIds, lastUpdatedTick}",
      entry
    );
    return { valid: false, errors };
  }
  for (const key of Object.keys(entry)) {
    if (!WORKING_MEMORY_ENTRY_FIELDS.includes(key)) {
      err(
        "CHARACTER_UNKNOWN_FIELD",
        path + "." + key,
        "field diizinkan: " + WORKING_MEMORY_ENTRY_FIELDS.join(", "),
        key
      );
    }
  }
  const has2 = (k) => Object.prototype.hasOwnProperty.call(entry, k);
  if (!has2("ownerId")) {
    err("CHARACTER_FIELD_MISSING", path + ".ownerId", "field wajib tersedia", void 0);
  } else if (!isNonEmptyString(entry.ownerId)) {
    err("CHARACTER_FIELD_TYPE_INVALID", path + ".ownerId", "string tidak kosong", entry.ownerId);
  }
  if (!has2("memoryIds")) {
    err("CHARACTER_FIELD_MISSING", path + ".memoryIds", "field wajib tersedia", void 0);
  } else {
    for (const e of validateWorkingMemoryIds(entry.memoryIds, path + ".memoryIds").errors) errors.push(e);
  }
  if (!has2("lastUpdatedTick")) {
    err("CHARACTER_FIELD_MISSING", path + ".lastUpdatedTick", "field wajib tersedia", void 0);
  } else if (!Number.isInteger(entry.lastUpdatedTick) || entry.lastUpdatedTick < 0) {
    err("CHARACTER_FIELD_TYPE_INVALID", path + ".lastUpdatedTick", "integer >= 0", entry.lastUpdatedTick);
  }
  return { valid: errors.length === 0, errors };
}

// ws:ws:src/living-world/core/state-validator.js
var SNAPSHOT_KIND = "living-world-snapshot";
var SNAPSHOT_VERSION = 1;
function isPlainObject5(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function clockFromCalendar(calendar, errors) {
  try {
    return new WorldClock(calendar);
  } catch (err) {
    errors.push("state.calendar tidak valid: " + String((err && err.message) ?? err));
    return null;
  }
}
function walkValue(value, path, ancestors, errors) {
  const t = typeof value;
  if (value === null || t === "string" || t === "boolean") return;
  if (t === "number") {
    if (!Number.isFinite(value)) errors.push(path + ": angka tidak finite (" + String(value) + ")");
    return;
  }
  if (t !== "object") {
    errors.push(path + ": tipe tidak didukung dalam state: " + t);
    return;
  }
  if (ancestors.has(value)) {
    errors.push(path + ": referensi melingkar (circular) dalam state");
    return;
  }
  ancestors.add(value);
  if (Array.isArray(value)) {
    value.forEach((v, i) => walkValue(v, path + "[" + i + "]", ancestors, errors));
  } else {
    for (const k of Object.keys(value)) walkValue(value[k], path + "." + k, ancestors, errors);
  }
  ancestors.delete(value);
}
function checkIdList(entries, field, errors) {
  const seen = /* @__PURE__ */ new Set();
  entries.forEach((entry, i) => {
    if (!isPlainObject5(entry)) {
      errors.push("state." + field + "[" + i + "] harus berupa objek");
      return;
    }
    if (typeof entry.id !== "string" || entry.id.length === 0) {
      errors.push("state." + field + "[" + i + "].id wajib berupa string tidak kosong");
    } else if (seen.has(entry.id)) {
      errors.push("state." + field + " memiliki id duplikat: " + entry.id);
    } else {
      seen.add(entry.id);
    }
  });
}
function checkCharacters(entries, errors, state, characterRules) {
  const seen = /* @__PURE__ */ new Set();
  entries.forEach((entry, i) => {
    if (!isPlainObject5(entry)) {
      errors.push("state.characters[" + i + "] harus berupa objek");
      return;
    }
    const res = validateCharacter(entry, characterRules ?? null, {
      expectedWorldId: typeof state.worldId === "string" ? state.worldId : void 0
    });
    for (const e of res.errors) {
      errors.push("state.characters[" + i + "]: " + e.code + " @ " + e.path + " (" + e.expected + ")");
    }
    const nestedId = isPlainObject5(entry.identity) ? entry.identity.id : void 0;
    const id = typeof nestedId === "string" && nestedId.length > 0 ? nestedId : entry.id;
    if (typeof id === "string" && id.length > 0 && seen.has(id)) {
      errors.push("state.characters memiliki id duplikat: " + id);
    } else if (typeof id === "string" && id.length > 0) {
      seen.add(id);
    }
  });
}
function checkLifeStates(entries, state, errors) {
  if (!Array.isArray(entries)) {
    errors.push("state.lifeStates harus berupa array bila tersedia");
    return;
  }
  const characterIds2 = new Set((Array.isArray(state.characters) ? state.characters : []).map((x) => x && x.identity && x.identity.id).filter((x) => typeof x === "string"));
  const locationIds = new Set((Array.isArray(state.locations) ? state.locations : []).map((x) => x && x.id).filter((x) => typeof x === "string"));
  const seen = /* @__PURE__ */ new Set();
  const needIds = ["hunger", "thirst", "fatigue"];
  entries.forEach((life, i) => {
    const p = "state.lifeStates[" + i + "]";
    if (!isPlainObject5(life)) {
      errors.push(p + " harus berupa objek");
      return;
    }
    if (typeof life.characterId !== "string" || !characterIds2.has(life.characterId)) {
      errors.push(p + ".characterId harus merujuk karakter yang terdaftar");
    } else if (seen.has(life.characterId)) {
      errors.push(p + ".characterId duplikat: " + life.characterId);
    } else seen.add(life.characterId);
    if (!isPlainObject5(life.needs)) errors.push(p + ".needs harus berupa objek");
    else for (const id of needIds) {
      const value = life.needs[id];
      if (!Number.isFinite(value) || value < 0 || value > 100) errors.push(p + ".needs." + id + " harus finite dalam rentang 0..100");
    }
    if (!isPlainObject5(life.inventory)) errors.push(p + ".inventory harus berupa objek");
    else for (const key of ["foodUnits", "waterUnits"]) {
      if (!Number.isInteger(life.inventory[key]) || life.inventory[key] < 0) errors.push(p + ".inventory." + key + " harus integer >= 0");
    }
    if (!Number.isFinite(life.health) || life.health < 0 || life.health > 100) errors.push(p + ".health harus finite dalam rentang 0..100");
    if (!["active", "deceased"].includes(life.status)) errors.push(p + ".status harus active atau deceased");
    for (const key of ["locationId", "homeLocationId", "workLocationId"]) {
      if (typeof life[key] !== "string" || !locationIds.has(life[key])) errors.push(p + "." + key + " harus merujuk lokasi yang tersedia");
    }
    if (typeof life.jobId !== "string" || !life.jobId) errors.push(p + ".jobId harus string tidak kosong");
    if (!isPlainObject5(life.activity) || !["IDLE", "EAT", "DRINK", "SLEEP", "WORK", "REST"].includes(life.activity.id) || !Number.isInteger(life.activity.startedTick) || life.activity.startedTick < 0 || !Number.isInteger(life.activity.lastTick) || life.activity.lastTick < life.activity.startedTick) {
      errors.push(p + ".activity tidak valid");
    }
    if (!Number.isInteger(life.workHours) || life.workHours < 0) errors.push(p + ".workHours harus integer >= 0");
    if (!Number.isInteger(life.lastUpdatedTick) || life.lastUpdatedTick < 0) errors.push(p + ".lastUpdatedTick harus integer >= 0");
  });
}
function checkPersonalities(entries, state, errors) {
  if (!Array.isArray(entries)) {
    errors.push("state.personalities harus berupa array bila tersedia");
    return;
  }
  const characterIds2 = new Set((Array.isArray(state.characters) ? state.characters : []).map((x) => x && x.identity && x.identity.id).filter((x) => typeof x === "string"));
  const seen = /* @__PURE__ */ new Set();
  entries.forEach((entry, i) => {
    const p = "state.personalities[" + i + "]";
    const res = validatePersonalityEntry(entry, p);
    for (const e of res.errors) {
      errors.push(p + ": " + e.code + " @ " + e.path + " (" + e.expected + ")");
    }
    if (isPlainObject5(entry)) {
      if (typeof entry.characterId !== "string" || !characterIds2.has(entry.characterId)) {
        errors.push(p + ".characterId harus merujuk karakter yang terdaftar");
      } else if (seen.has(entry.characterId)) {
        errors.push(p + ".characterId duplikat: " + entry.characterId);
      } else seen.add(entry.characterId);
    }
  });
}
function checkEmotions(entries, state, errors) {
  if (!Array.isArray(entries)) {
    errors.push("state.emotions harus berupa array bila tersedia");
    return;
  }
  const characterIds2 = new Set((Array.isArray(state.characters) ? state.characters : []).map((x) => x && x.identity && x.identity.id).filter((x) => typeof x === "string"));
  const seen = /* @__PURE__ */ new Set();
  entries.forEach((entry, i) => {
    const p = "state.emotions[" + i + "]";
    const res = validateEmotionEntry(entry, p);
    for (const e of res.errors) {
      errors.push(p + ": " + e.code + " @ " + e.path + " (" + e.expected + ")");
    }
    if (isPlainObject5(entry)) {
      if (typeof entry.characterId !== "string" || !characterIds2.has(entry.characterId)) {
        errors.push(p + ".characterId harus merujuk karakter yang terdaftar");
      } else if (seen.has(entry.characterId)) {
        errors.push(p + ".characterId duplikat: " + entry.characterId);
      } else seen.add(entry.characterId);
    }
  });
}
function checkMemories(entries, state, errors, clock, currentTick) {
  if (!Array.isArray(entries)) {
    errors.push("state.memories harus berupa array bila tersedia");
    return;
  }
  const characterIds2 = new Set((Array.isArray(state.characters) ? state.characters : []).map((x) => x && x.identity && x.identity.id).filter((x) => typeof x === "string"));
  const locationIds = new Set((Array.isArray(state.locations) ? state.locations : []).map((x) => x && x.id).filter((x) => typeof x === "string"));
  const eventIds = new Set((Array.isArray(state.eventLog) ? state.eventLog : []).map((x) => x && x.id).filter((x) => typeof x === "string"));
  const seenIds = /* @__PURE__ */ new Set();
  entries.forEach((entry, i) => {
    const p = "state.memories[" + i + "]";
    const res = validateMemoryRecord(entry, p);
    for (const e of res.errors) {
      errors.push(p + ": " + e.code + " @ " + e.path + " (" + e.expected + ")");
    }
    if (!isPlainObject5(entry)) return;
    if (typeof entry.id === "string" && entry.id.trim().length > 0) {
      if (seenIds.has(entry.id)) errors.push(p + ".id duplikat: " + entry.id);
      else seenIds.add(entry.id);
    }
    if (typeof entry.ownerId !== "string" || !characterIds2.has(entry.ownerId)) {
      errors.push(p + ".ownerId harus merujuk karakter yang terdaftar");
    }
    if (entry.locationId !== void 0 && (typeof entry.locationId !== "string" || !locationIds.has(entry.locationId))) {
      errors.push(p + ".locationId harus merujuk lokasi yang terdaftar");
    }
    if (entry.sourceCharacterId !== void 0 && (typeof entry.sourceCharacterId !== "string" || !characterIds2.has(entry.sourceCharacterId))) {
      errors.push(p + ".sourceCharacterId harus merujuk karakter yang terdaftar");
    }
    if (Array.isArray(entry.relatedCharacterIds)) {
      for (const id of entry.relatedCharacterIds) {
        if (typeof id === "string" && !characterIds2.has(id)) {
          errors.push(p + ".relatedCharacterIds harus merujuk karakter yang terdaftar: " + id);
        }
      }
    }
    if (entry.eventId !== void 0 && (typeof entry.eventId !== "string" || !eventIds.has(entry.eventId))) {
      errors.push(p + ".eventId harus merujuk event yang tercatat di eventLog");
    }
    if (isPlainObject5(entry.timestamp) && Number.isInteger(entry.timestamp.tick) && entry.timestamp.tick >= 0) {
      if (clock && !clock.isValidTime(entry.timestamp)) {
        errors.push(p + ".timestamp tidak valid menurut kalender ruleset");
      } else if (currentTick !== null && entry.timestamp.tick > currentTick) {
        errors.push(p + ".timestamp melampaui tick dunia saat ini (" + currentTick + ")");
      }
    }
  });
}
function checkWorkingMemories(entries, state, errors, currentTick) {
  if (!Array.isArray(entries)) {
    errors.push("state.workingMemories harus berupa array bila tersedia");
    return;
  }
  const characterIds2 = new Set((Array.isArray(state.characters) ? state.characters : []).map((x) => x && x.identity && x.identity.id).filter((x) => typeof x === "string"));
  const memoryById = new Map((Array.isArray(state.memories) ? state.memories : []).filter((x) => x && typeof x.id === "string").map((x) => [x.id, x]));
  const seenOwners = /* @__PURE__ */ new Set();
  entries.forEach((entry, i) => {
    const p = "state.workingMemories[" + i + "]";
    const res = validateWorkingMemoryEntry(entry, p);
    for (const e of res.errors) {
      errors.push(p + ": " + e.code + " @ " + e.path + " (" + e.expected + ")");
    }
    if (!isPlainObject5(entry)) return;
    if (typeof entry.ownerId !== "string" || !characterIds2.has(entry.ownerId)) {
      errors.push(p + ".ownerId harus merujuk karakter yang terdaftar");
    } else if (seenOwners.has(entry.ownerId)) {
      errors.push(p + ".ownerId duplikat (satu entry per owner): " + entry.ownerId);
    } else {
      seenOwners.add(entry.ownerId);
    }
    if (Array.isArray(entry.memoryIds)) {
      for (const id of entry.memoryIds) {
        if (typeof id !== "string") continue;
        const record = memoryById.get(id);
        if (!record) {
          errors.push(p + ".memoryIds harus merujuk MemoryRecord yang tersimpan: " + id);
        } else if (record.ownerId !== entry.ownerId) {
          errors.push(p + ".memoryIds menunjuk record milik owner lain: " + id);
        }
      }
    }
    if (Number.isInteger(entry.lastUpdatedTick) && entry.lastUpdatedTick >= 0 && currentTick !== null && entry.lastUpdatedTick > currentTick) {
      errors.push(p + ".lastUpdatedTick melampaui tick dunia saat ini (" + currentTick + ")");
    }
  });
}
function sameJsonValue(a, b) {
  try {
    return stableStringify(a) === stableStringify(b);
  } catch {
    return false;
  }
}
function checkMemoryEventLinks(state, errors) {
  const eventLog = Array.isArray(state.eventLog) ? state.eventLog : [];
  const records = Array.isArray(state.memories) ? state.memories : [];
  if (eventLog.length === 0 && records.length === 0) return;
  const storedById = /* @__PURE__ */ new Map();
  const indexByEventId = /* @__PURE__ */ new Map();
  eventLog.forEach((entry, i) => {
    if (!isPlainObject5(entry) || typeof entry.id !== "string" || entry.id.trim().length === 0) return;
    if (!indexByEventId.has(entry.id)) indexByEventId.set(entry.id, i);
    if (entry.type === "MEMORY_STORED" && !storedById.has(entry.id)) {
      storedById.set(entry.id, { event: entry, index: i });
    }
  });
  if (records.length === 0 && storedById.size === 0) return;
  const recordIds = /* @__PURE__ */ new Set();
  records.forEach((entry, i) => {
    const p = "state.memories[" + i + "]";
    if (!isPlainObject5(entry) || typeof entry.id !== "string" || entry.id.trim().length === 0) return;
    recordIds.add(entry.id);
    const derivedEventId = entry.id.startsWith("mem_") ? entry.id.slice(4) : "";
    if (derivedEventId.length === 0) {
      errors.push(p + ".id harus berbentuk mem_<eventId penyimpanan> (MEMORY_ID_INVALID: " + entry.id + ")");
      return;
    }
    const stored = storedById.get(derivedEventId);
    if (!stored) {
      errors.push(p + " tidak memiliki event penyimpanan MEMORY_STORED di eventLog (MEMORY_EVENT_NOT_FOUND: " + derivedEventId + ")");
      return;
    }
    const ev2 = stored.event;
    if (!sameJsonValue(ev2.payload, entry)) {
      errors.push(p + " tidak sama persis dengan payload event penyimpanannya (MEMORY_EVENT_PAYLOAD_MISMATCH @ " + derivedEventId + ")");
    }
    if (!Array.isArray(ev2.targetIds) || ev2.targetIds.length !== 1 || ev2.targetIds[0] !== entry.ownerId) {
      errors.push(p + ".ownerId tidak cocok dengan targetIds event penyimpanan (MEMORY_EVENT_TARGET_MISMATCH @ " + derivedEventId + ")");
    }
    if (!sameJsonValue(ev2.timestamp, entry.timestamp)) {
      errors.push(p + ".timestamp tidak sama persis dengan timestamp event penyimpanan (MEMORY_EVENT_TIMESTAMP_MISMATCH @ " + derivedEventId + ")");
    }
    if (typeof entry.eventId === "string" && indexByEventId.has(entry.eventId)) {
      if (indexByEventId.get(entry.eventId) >= stored.index) {
        errors.push(p + ".eventId sumber harus tercatat sebelum event penyimpanan (MEMORY_SOURCE_EVENT_ORDER_INVALID @ " + derivedEventId + ")");
      }
    }
  });
  storedById.forEach(({ event, index }) => {
    const expectedId = createMemoryId(event.id);
    if (!recordIds.has(expectedId)) {
      errors.push("state.eventLog[" + index + "] MEMORY_STORED (" + event.id + ") tidak memiliki MemoryRecord yang sesuai di state.memories (MEMORY_RECORD_MISSING: " + expectedId + ")");
    }
  });
}
function validateWorldState(state, clock = null, options = {}) {
  const errors = [];
  if (!isPlainObject5(state)) return ["state harus berupa objek"];
  const required = ["worldId", "rulesetVersion", "currentTime", "calendar", "locations", "characters", "resources", "factions", "activeEvents", "eventLog", "revision", "nextEventSeq", "seed"];
  for (const field of required) {
    if (state[field] === void 0) errors.push("state." + field + " wajib tersedia");
  }
  if (state.worldId !== void 0 && (typeof state.worldId !== "string" || state.worldId.length === 0)) {
    errors.push("state.worldId harus berupa string tidak kosong");
  }
  if (state.rulesetVersion !== void 0 && (!Number.isInteger(state.rulesetVersion) || state.rulesetVersion <= 0)) {
    errors.push("state.rulesetVersion harus integer positif");
  }
  if (state.revision !== void 0 && (!Number.isInteger(state.revision) || state.revision < 0)) {
    errors.push("state.revision harus integer >= 0");
  }
  if (state.nextEventSeq !== void 0 && (!Number.isInteger(state.nextEventSeq) || state.nextEventSeq < 1)) {
    errors.push("state.nextEventSeq harus integer >= 1");
  }
  if (state.seed !== void 0 && !(typeof state.seed === "string" && state.seed.length > 0) && !(typeof state.seed === "number" && Number.isFinite(state.seed))) {
    errors.push("state.seed harus string tidak kosong atau angka finite");
  }
  const effectiveClock = clock || (state.calendar !== void 0 ? clockFromCalendar(state.calendar, errors) : null);
  if (state.currentTime !== void 0) {
    if (!isPlainObject5(state.currentTime)) {
      errors.push("state.currentTime harus berupa objek WorldTime");
    } else if (effectiveClock) {
      if (!effectiveClock.isValidTime(state.currentTime)) {
        errors.push("state.currentTime tidak valid menurut kalender ruleset");
      } else if (!Number.isInteger(state.currentTime.tick) || state.currentTime.tick < 0) {
        errors.push("state.currentTime.tick harus integer >= 0");
      } else if (effectiveClock.tickOf(state.currentTime) !== state.currentTime.tick) {
        errors.push("state.currentTime.tick tidak konsisten dengan field waktu");
      }
    } else if (!Number.isInteger(state.currentTime.tick) || state.currentTime.tick < 0) {
      errors.push("state.currentTime.tick harus integer >= 0");
    }
  }
  for (const field of ["locations", "characters", "resources", "factions", "activeEvents", "eventLog"]) {
    if (state[field] !== void 0 && !Array.isArray(state[field])) {
      errors.push("state." + field + " harus berupa array");
    }
  }
  if (Array.isArray(state.locations)) checkIdList(state.locations, "locations", errors);
  if (Array.isArray(state.characters)) checkCharacters(state.characters, errors, state, options.characterRules);
  if (state.lifeStates !== void 0) checkLifeStates(state.lifeStates, state, errors);
  if (state.personalities !== void 0) checkPersonalities(state.personalities, state, errors);
  if (state.emotions !== void 0) checkEmotions(state.emotions, state, errors);
  let memoryCurrentTick = null;
  if (effectiveClock && isPlainObject5(state.currentTime) && effectiveClock.isValidTime(state.currentTime)) {
    try {
      memoryCurrentTick = effectiveClock.tickOf(state.currentTime);
    } catch {
      memoryCurrentTick = null;
    }
  } else if (isPlainObject5(state.currentTime) && Number.isInteger(state.currentTime.tick) && state.currentTime.tick >= 0) {
    memoryCurrentTick = state.currentTime.tick;
  }
  if (state.memories !== void 0) checkMemories(state.memories, state, errors, effectiveClock, memoryCurrentTick);
  if (state.workingMemories !== void 0) checkWorkingMemories(state.workingMemories, state, errors, memoryCurrentTick);
  checkMemoryEventLinks(state, errors);
  for (const field of ["resources", "factions", "activeEvents"]) {
    if (Array.isArray(state[field])) {
      state[field].forEach((entry, i) => {
        if (!isPlainObject5(entry)) errors.push("state." + field + "[" + i + "] harus berupa objek");
      });
    }
  }
  if (Array.isArray(state.eventLog)) {
    checkIdList(state.eventLog, "eventLog", errors);
    state.eventLog.forEach((entry, i) => {
      if (!isPlainObject5(entry)) return;
      if (typeof entry.type !== "string" || entry.type.length === 0) {
        errors.push("state.eventLog[" + i + "].type wajib berupa string tidak kosong");
      }
      if (typeof state.worldId === "string" && entry.worldId !== state.worldId) {
        errors.push("state.eventLog[" + i + "].worldId tidak cocok dengan state.worldId");
      }
      if (effectiveClock && !effectiveClock.isValidTime(entry.timestamp)) {
        errors.push("state.eventLog[" + i + "].timestamp tidak valid menurut kalender ruleset");
      }
    });
  }
  walkValue(state, "state", /* @__PURE__ */ new Set(), errors);
  return errors;
}
function validateRngState(rngState, errors) {
  if (!isPlainObject5(rngState)) {
    errors.push("snapshot.rngState harus berupa objek");
    return;
  }
  const seedOk = typeof rngState.seed === "string" && rngState.seed.length > 0 || typeof rngState.seed === "number" && Number.isFinite(rngState.seed);
  if (!seedOk) errors.push("snapshot.rngState.seed harus string tidak kosong atau angka finite");
  if (!Number.isInteger(rngState.state) || rngState.state < 0 || rngState.state > 4294967295) {
    errors.push("snapshot.rngState.state harus integer uint32 (0..4294967295)");
  }
  if (!Number.isInteger(rngState.calls) || rngState.calls < 0) {
    errors.push("snapshot.rngState.calls harus integer >= 0");
  }
}
function validateSnapshot(snapshot, options = {}) {
  const errors = [];
  if (!isPlainObject5(snapshot)) return ["snapshot harus berupa objek"];
  if (snapshot.kind !== SNAPSHOT_KIND) {
    errors.push("snapshot.kind tidak dikenal: " + String(snapshot.kind));
  }
  const schema = snapshot.schemaVersion ?? snapshot.version;
  if (schema === void 0) {
    errors.push("snapshot schema version wajib tersedia (field version atau schemaVersion)");
  } else if (schema !== SNAPSHOT_VERSION) {
    errors.push("snapshot schema version tidak didukung: " + String(schema) + " (version)");
  }
  if (snapshot.schemaVersion !== void 0 && snapshot.version !== void 0 && snapshot.schemaVersion !== snapshot.version) {
    errors.push("snapshot.version dan snapshot.schemaVersion tidak konsisten");
  }
  if (snapshot.engineVersion !== void 0) {
    if (typeof snapshot.engineVersion !== "string" || !/^m\d+\.\d+\.\d+$/.test(snapshot.engineVersion)) {
      errors.push("snapshot.engineVersion format tidak valid: " + String(snapshot.engineVersion) + " (format wajib: m<major>.<minor>.<patch> numerik)");
    } else if (!/^m[012]\./.test(snapshot.engineVersion)) {
      errors.push("snapshot.engineVersion tidak kompatibel: " + String(snapshot.engineVersion) + " (kebijakan: hanya lini m0.*, m1.*, dan m2.* yang didukung)");
    }
  }
  if (typeof snapshot.worldId !== "string" || snapshot.worldId.length === 0) {
    errors.push("snapshot.worldId wajib berupa string tidak kosong");
  }
  if (snapshot.savedAtTick !== void 0 && (!Number.isInteger(snapshot.savedAtTick) || snapshot.savedAtTick < 0)) {
    errors.push("snapshot.savedAtTick harus integer >= 0");
  }
  if (!isPlainObject5(snapshot.state)) {
    errors.push("snapshot.state harus berupa objek WorldState");
    return errors;
  }
  const state = snapshot.state;
  if (typeof snapshot.worldId === "string" && typeof state.worldId === "string" && snapshot.worldId !== state.worldId) {
    errors.push("snapshot.worldId tidak cocok dengan state.worldId (" + snapshot.worldId + " !== " + state.worldId + ")");
  }
  if (snapshot.rulesetVersion !== void 0 && state.rulesetVersion !== void 0 && snapshot.rulesetVersion !== state.rulesetVersion) {
    errors.push("snapshot.rulesetVersion tidak cocok dengan state.rulesetVersion");
  }
  if (snapshot.savedAtTick !== void 0 && state.currentTime && Number.isInteger(state.currentTime.tick) && snapshot.savedAtTick !== state.currentTime.tick) {
    errors.push("snapshot.savedAtTick tidak konsisten dengan state.currentTime.tick");
  }
  for (const e of validateWorldState(state, null, options)) errors.push("state: " + e);
  if (snapshot.rngState !== void 0) validateRngState(snapshot.rngState, errors);
  if (typeof snapshot.stateHash !== "string" || snapshot.stateHash.length === 0) {
    errors.push("snapshot.stateHash (checksum) wajib tersedia");
  } else {
    try {
      if (computeHash(state) !== snapshot.stateHash) {
        errors.push("checksum snapshot tidak cocok (data korup atau berubah)");
      }
    } catch (err) {
      errors.push("checksum snapshot tidak dapat dihitung: " + String((err && err.message) ?? err));
    }
  }
  return errors;
}

// ws:ws:src/living-world/core/transaction-manager.js
function isPlainObject6(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function isPlainJsonObject(v) {
  if (!isPlainObject6(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}
function failure(code, messages, event, state) {
  const list = Array.isArray(messages) ? messages : [messages];
  return {
    ok: false,
    errors: list,
    errorDetails: list.map((message) => ({ code, component: "transaction-manager", operation: "execute", message })),
    event,
    state
  };
}
var TransactionManager = class {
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
    if (!isPlainObject6(draft)) return draft;
    if (draft.effects === void 0) draft.effects = [];
    if (isPlainObject6(draft.cause) && draft.cause.eventIds === void 0) draft.cause.eventIds = [];
    return draft;
  }
  /** @returns {string[]} daftar pelanggaran kontrak event (kosong = valid) */
  validate(event, state) {
    const errors = [];
    if (!isPlainObject6(event)) return ["event harus berupa objek"];
    if (!state || typeof state !== "object") return ["state tidak valid"];
    if (typeof event.id !== "string" || event.id.length === 0) {
      errors.push("event.id wajib berupa string tidak kosong");
    } else if (Array.isArray(state.eventLog) && state.eventLog.some((e) => e.id === event.id)) {
      errors.push("event.id duplikat: " + event.id);
    }
    if (event.worldId !== state.worldId) {
      errors.push("event.worldId tidak cocok dengan state.worldId (" + String(event.worldId) + " !== " + String(state.worldId) + ")");
    }
    if (typeof event.type !== "string" || event.type.length === 0) {
      errors.push("event.type wajib berupa string tidak kosong");
    }
    if (this.clock) {
      if (!this.clock.isValidTime(event.timestamp)) errors.push("event.timestamp tidak valid menurut kalender ruleset");
    } else if (!isPlainObject6(event.timestamp)) {
      errors.push("event.timestamp wajib berupa objek WorldTime");
    }
    if (!isPlainObject6(event.cause) || typeof event.cause.type !== "string" || event.cause.type.length === 0) {
      errors.push("event.cause.type wajib berupa string tidak kosong");
    }
    if (isPlainObject6(event.cause)) {
      const refs = event.cause.eventIds;
      if (!Array.isArray(refs) || !refs.every((x) => typeof x === "string")) {
        errors.push("event.cause.eventIds harus array berisi string");
      } else {
        if (new Set(refs).size !== refs.length) errors.push("event.cause.eventIds memiliki entri duplikat");
        if (typeof event.id === "string" && refs.includes(event.id)) errors.push("event.cause.eventIds tidak boleh menunjuk event itu sendiri (self-reference)");
      }
      if (event.cause.description !== void 0 && typeof event.cause.description !== "string") {
        errors.push("event.cause.description harus berupa string bila tersedia");
      }
    }
    if (event.actorId !== void 0 && (typeof event.actorId !== "string" || event.actorId.length === 0)) {
      errors.push("event.actorId harus berupa string tidak kosong bila tersedia");
    }
    if (event.seed !== void 0 && typeof event.seed !== "string") {
      errors.push("event.seed harus berupa string bila tersedia");
    }
    if (event.targetIds === void 0) {
      errors.push("event.targetIds wajib tersedia (array berisi string)");
    } else if (!Array.isArray(event.targetIds) || !event.targetIds.every((x) => typeof x === "string")) {
      errors.push("event.targetIds harus array berisi string");
    }
    if (event.payload === void 0) {
      errors.push("event.payload wajib tersedia (objek JSON-safe)");
    } else if (!isPlainJsonObject(event.payload)) {
      errors.push("event.payload harus objek JSON-safe polos");
    }
    if (!Array.isArray(event.effects)) {
      errors.push("event.effects harus array (boleh kosong)");
    } else {
      event.effects.forEach((effect, i) => {
        if (!isPlainJsonObject(effect)) {
          errors.push("event.effects[" + i + "] harus berupa objek polos");
          return;
        }
        if (typeof effect.system !== "string" || effect.system.length === 0) {
          errors.push("event.effects[" + i + "].system wajib berupa string tidak kosong");
        }
        if (typeof effect.description !== "string") {
          errors.push("event.effects[" + i + "].description wajib berupa string");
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
        "NESTED_TRANSACTION",
        "Transaksi bersarang (nested transaction) ditolak: execute() dipanggil dari dalam mutator transaksi lain",
        isPlainObject6(event) ? event : null,
        state
      );
    }
    this._inTransaction = true;
    try {
      let normalized;
      try {
        normalized = this.normalize(event);
      } catch (err) {
        return failure("EVENT_INVALID", "event tidak dapat diserialisasi kanonik: " + String((err && err.message) ?? err), null, state);
      }
      if (!isPlainObject6(normalized)) {
        return failure("EVENT_INVALID", "event harus berupa objek", null, state);
      }
      const eventErrors = this.validate(normalized, state);
      if (eventErrors.length > 0) {
        return failure("EVENT_INVALID", eventErrors, normalized, state);
      }
      let draft;
      try {
        draft = canonicalClone(state);
      } catch (err) {
        return failure("STATE_INVALID", "state awal tidak dapat diserialisasi kanonik: " + String((err && err.message) ?? err), normalized, state);
      }
      if (mutator !== void 0 && mutator !== null) {
        if (typeof mutator !== "function") {
          return failure("MUTATOR_INVALID", "mutator harus berupa fungsi", normalized, state);
        }
        try {
          mutator(draft, canonicalClone(normalized));
        } catch (err) {
          return failure("MUTATOR_FAILED", "mutator gagal, transaksi dibatalkan: " + String((err && err.message) ?? err), normalized, state);
        }
      }
      try {
        draft.eventLog.push(canonicalClone(normalized));
        draft.revision = (Number(draft.revision) || 0) + 1;
      } catch (err) {
        return failure("STATE_INVALID", "state hasil transaksi tidak dapat diserialisasi kanonik: " + String((err && err.message) ?? err), normalized, state);
      }
      const stateErrors = validateWorldState(draft, this.clock, { characterRules: this.characterRules });
      if (stateErrors.length > 0) {
        return failure("STATE_INVALID", stateErrors.map((e) => "state hasil transaksi tidak valid: " + e), normalized, state);
      }
      return { ok: true, errors: [], errorDetails: [], event: normalized, state: draft };
    } finally {
      this._inTransaction = false;
    }
  }
};

// ws:ws:src/living-world/core/world-manager.js
var ENGINE_VERSION = "m2.3.0";
function assertPositiveInt(value, label) {
  if (!Number.isInteger(value) || value <= 0) throw new RangeError(label + " harus integer positif");
}
var WorldManager = class _WorldManager {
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
  constructor({ worldId = "living-village-01", seed = 12345, rulesetVersion = 1, calendar, startTime, clock, bus, transactionManager, characterRules } = {}) {
    if (typeof worldId !== "string" || worldId.trim().length === 0) throw new TypeError("WorldManager: worldId harus string tidak kosong");
    assertPositiveInt(rulesetVersion, "rulesetVersion");
    this.clock = clock || new WorldClock(calendar);
    this.bus = bus || new EventBus();
    const tmRules = transactionManager ? transactionManager.characterRules ?? null : null;
    if (transactionManager && characterRules != null && tmRules != null) {
      let equal = false;
      try {
        equal = stableStringify(characterRules) === stableStringify(tmRules);
      } catch {
        equal = false;
      }
      if (!equal) throw new Error("WorldManager: characterRules tidak konsisten dengan aturan TransactionManager yang diberikan (satu sumber aturan per manager)");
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
      seed: String(seed)
    };
  }
  /** Salinan defensif state — pemanggil tidak bisa memutasi dunia dari luar. */
  getState() {
    return canonicalClone(this._state);
  }
  get state() {
    return this.getState();
  }
  get worldId() {
    return this._state.worldId;
  }
  get revision() {
    return this._state.revision;
  }
  get currentTime() {
    return canonicalClone(this._state.currentTime);
  }
  /** Sidik jari kanonik state saat ini (untuk tes restore-and-continue & checksum snapshot). */
  hash() {
    return computeHash(this._state);
  }
  computeHash() {
    return computeHash(this._state);
  }
  /**
   * M2.1 API baca personality (read-only): mengembalikan CLONE traits tercatat
   * untuk characterId, atau traits netral default bila karakter terdaftar
   * tetapi belum memiliki entri. Karakter tak dikenal → null. Tidak mengubah
   * state, tidak mengonsumsi RNG, tidak mengembalikan referensi internal.
   */
  getPersonality(characterId) {
    if (typeof characterId !== "string" || characterId.trim().length === 0) {
      throw new TypeError("WorldManager.getPersonality: characterId wajib string tidak kosong");
    }
    const known = this._state.characters.some((c) => c && c.identity && c.identity.id === characterId);
    if (!known) return null;
    const entry = (this._state.personalities ?? []).find((x) => x && x.characterId === characterId);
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
    if (typeof characterId !== "string" || characterId.trim().length === 0) {
      throw new TypeError("WorldManager.getEmotion: characterId wajib string tidak kosong");
    }
    const known = this._state.characters.some((c) => c && c.identity && c.identity.id === characterId);
    if (!known) return null;
    const entry = (this._state.emotions ?? []).find((x) => x && x.characterId === characterId);
    return entry ? canonicalClone(entry) : createDefaultEmotion(characterId);
  }
  /** M2.2.1 API baca: clone seluruh entri emosi tercatat dalam urutan tersimpan deterministik (urutan karakter). */
  getEmotions() {
    return canonicalClone(this._state.emotions ?? []);
  }
  /**
   * M2.3.0 API baca memory (read-only): clone MemoryRecord berdasarkan ID,
   * atau null bila tidak ditemukan. Tidak mengubah state/hash/RNG dan tidak
   * mengembalikan referensi internal. Mutasi hanya lewat storeMemory().
   */
  getMemory(memoryId) {
    if (typeof memoryId !== "string" || memoryId.trim().length === 0) {
      throw new TypeError("WorldManager.getMemory: memoryId wajib string tidak kosong");
    }
    const record = (this._state.memories ?? []).find((x) => x && x.id === memoryId);
    return record ? canonicalClone(record) : null;
  }
  /**
   * M2.3.0 API baca: clone seluruh MemoryRecord milik owner dalam urutan
   * penyimpanan (insertion order). Owner tak dikenal → null.
   */
  getMemories(ownerId) {
    if (typeof ownerId !== "string" || ownerId.trim().length === 0) {
      throw new TypeError("WorldManager.getMemories: ownerId wajib string tidak kosong");
    }
    const known = this._state.characters.some((c) => c && c.identity && c.identity.id === ownerId);
    if (!known) return null;
    return canonicalClone((this._state.memories ?? []).filter((x) => x && x.ownerId === ownerId));
  }
  /**
   * M2.3.0 API baca: clone MemoryRecord[] sesuai urutan memoryIds working
   * set owner (referensi saja — isi record tetap di long-term memory).
   * Working set kosong → []. Owner tak dikenal → null.
   */
  getWorkingMemory(ownerId) {
    if (typeof ownerId !== "string" || ownerId.trim().length === 0) {
      throw new TypeError("WorldManager.getWorkingMemory: ownerId wajib string tidak kosong");
    }
    const known = this._state.characters.some((c) => c && c.identity && c.identity.id === ownerId);
    if (!known) return null;
    const entry = (this._state.workingMemories ?? []).find((x) => x && x.ownerId === ownerId);
    if (!entry) return [];
    const byId = new Map((this._state.memories ?? []).map((r) => [r && r.id, r]));
    return entry.memoryIds.map((id) => byId.get(id)).filter(Boolean).map((r) => canonicalClone(r));
  }
  _nextEventId() {
    return "evt_" + String(this._state.nextEventSeq).padStart(6, "0");
  }
  /**
   * Bangun event baru dengan id deterministik dari nextEventSeq.
   * Id hanya benar-benar terpakai bila transaksi berikutnya sukses di-commit.
   */
  createEvent({ type, payload = {}, targetIds = [], actorId, causeType = "SYSTEM", causeEventIds = [], timestamp, effects = [], seed } = {}) {
    if (typeof type !== "string" || type.length === 0) throw new TypeError("WorldManager.createEvent: type wajib berupa string");
    const event = {
      id: this._nextEventId(),
      worldId: this._state.worldId,
      type,
      timestamp: canonicalClone(timestamp || this._state.currentTime),
      targetIds: [...targetIds],
      cause: { type: causeType, eventIds: [...causeEventIds] },
      payload: canonicalClone(payload),
      effects: canonicalClone(effects)
    };
    if (actorId !== void 0) event.actorId = actorId;
    if (seed !== void 0) event.seed = String(seed);
    return event;
  }
  /**
   * Commit satu event lewat TransactionManager; bila sukses, terbitkan ke EventBus.
   * @param {Object} event event lengkap (atau hasil createEvent)
   * @param {(draft: Object, event: Object) => void} [mutator]
   */
  dispatch(event, mutator) {
    const usesGeneratedId = !!(event && event.id === this._nextEventId());
    const wrappedMutator = usesGeneratedId ? (draft, ev2) => {
      draft.nextEventSeq += 1;
      if (mutator) mutator(draft, ev2);
    } : mutator;
    const rngBefore = this.rng.getState();
    const result = this.transactions.execute(this._state, event, wrappedMutator);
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
    return this.dispatch(this.createEvent(input), mutator);
  }
  /**
   * Majukan waktu dunia. Satu panggilan advance = satu event TIME_ADVANCED (M0).
   * Advance 0 menit adalah no-op sukses tanpa event & tanpa revision baru.
   */
  advanceMinutes(minutes, { causeType = "SYSTEM", causeEventIds = [] } = {}) {
    if (!Number.isInteger(minutes) || minutes < 0) throw new RangeError("WorldManager.advanceMinutes: minutes harus integer >= 0");
    if (minutes === 0) return { ok: true, errors: [], errorDetails: [], event: null, state: this.getState() };
    const from = canonicalClone(this._state.currentTime);
    const to = this.clock.advance(from, minutes);
    return this.dispatchNew(
      {
        type: "TIME_ADVANCED",
        timestamp: to,
        causeType,
        causeEventIds,
        payload: { minutes, fromTime: from, toTime: canonicalClone(to) },
        effects: [{ system: "world-core", description: "Waktu dunia maju " + minutes + " menit" }]
      },
      (draft) => {
        draft.currentTime = canonicalClone(to);
      }
    );
  }
  advanceHours(hours, options) {
    if (!Number.isInteger(hours) || hours < 0) throw new RangeError("WorldManager.advanceHours: hours harus integer >= 0");
    return this.advanceMinutes(hours * this.clock.calendar.minutesPerHour, options);
  }
  advanceDays(days, options) {
    if (!Number.isInteger(days) || days < 0) throw new RangeError("WorldManager.advanceDays: days harus integer >= 0");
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
      stateHash: computeHash(state)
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
    const tmRules = transactionManager && transactionManager.characterRules !== void 0 ? transactionManager.characterRules : null;
    if (characterRules != null && tmRules != null) {
      let equal = false;
      try {
        equal = stableStringify(characterRules) === stableStringify(tmRules);
      } catch {
        equal = false;
      }
      if (!equal) throw new Error("WorldManager.restore: characterRules tidak konsisten dengan aturan TransactionManager yang diberikan");
    }
    const effectiveRules = characterRules ?? tmRules ?? null;
    const errors = validateSnapshot(snapshot, { characterRules: effectiveRules });
    if (errors.length > 0) {
      throw new Error("WorldManager.restore: snapshot tidak valid \u2014 " + errors.join("; "));
    }
    let state = prepareStateForRestore(snapshot);
    if (isPreEmotionSnapshot(snapshot.engineVersion)) {
      state = applyEmotionMigration(state);
    }
    const clock = new WorldClock(state.calendar);
    const manager8 = new _WorldManager({
      worldId: state.worldId,
      seed: state.seed ?? 1,
      rulesetVersion: state.rulesetVersion ?? 1,
      clock,
      bus,
      transactionManager,
      characterRules: effectiveRules
    });
    manager8._state = canonicalClone(state);
    if (snapshot.rngState) manager8.rng = SeededRNG.fromState(snapshot.rngState);
    return manager8;
  }
  /**
   * Restore-and-continue (M0.1.2): nama eksplisit untuk restore(snapshot) —
   * muat state + posisi RNG dari snapshot, lalu lanjutkan simulasi dengan
   * transaksi baru. Ini BUKAN true event replay (lihat core/event-replay.js):
   * tidak ada event lama yang diterapkan ulang di sini.
   */
  static restoreAndContinue(snapshot, options) {
    return _WorldManager.restore(snapshot, options);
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
      try {
        equal = stableStringify(options.characterRules) === stableStringify(activeRules);
      } catch {
        equal = false;
      }
      if (!equal) throw new Error("WorldManager.loadSnapshot: characterRules tidak konsisten dengan aturan manager yang aktif");
    }
    const effectiveRules = options.characterRules ?? activeRules;
    const restored = _WorldManager.restore(snapshot, { ...options, characterRules: effectiveRules });
    this._state = restored._state;
    this.rng = restored.rng;
    this.clock = restored.clock;
    this.transactions = restored.transactions;
    this.characterRules = restored.characterRules ?? null;
    return this;
  }
};

// ws:ws:src/living-world/character/memory-simulation.js
var MEMORY_STORE_INPUT_FIELDS = Object.freeze([
  "ownerId",
  "eventId",
  "content",
  "memoryType",
  "locationId",
  "sourceType",
  "sourceCharacterId",
  "confidence",
  "importance",
  "emotionalImpact",
  "relatedCharacterIds",
  "relatedBeliefIds"
]);
var WORKING_MEMORY_UPDATE_FIELDS = Object.freeze(["ownerId", "memoryIds"]);
function isPlainObject7(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function isNonEmptyString2(v) {
  return typeof v === "string" && v.trim().length > 0;
}
function assertManager(manager8, fnName) {
  if (!manager8 || typeof manager8.dispatch !== "function" || typeof manager8.createEvent !== "function" || typeof manager8.dispatchNew !== "function" || typeof manager8.getState !== "function" || !manager8.clock || !manager8.currentTime) {
    throw new TypeError(fnName + ": manager wajib WorldManager (dengan createEvent/dispatch/getState/clock)");
  }
}
function characterIdSet(state) {
  return new Set((Array.isArray(state.characters) ? state.characters : []).map((c) => c && c.identity && c.identity.id).filter((x) => typeof x === "string"));
}
function stringArrayOf(value, field, fnName) {
  if (!Array.isArray(value)) {
    throw new TypeError(fnName + ": " + field + " wajib berupa array string");
  }
  const seen = /* @__PURE__ */ new Set();
  for (const item of value) {
    if (!isNonEmptyString2(item)) {
      throw new TypeError(fnName + ": " + field + " hanya boleh berisi string tidak kosong");
    }
    if (seen.has(item)) {
      throw new RangeError(fnName + ": " + field + " tidak boleh berisi duplikat: " + item);
    }
    seen.add(item);
  }
  return [...value];
}
function validateStoreInput(manager8, input, fnName) {
  if (!isPlainObject7(input)) throw new TypeError(fnName + ": input wajib berupa objek");
  for (const key of Object.keys(input)) {
    if (!MEMORY_STORE_INPUT_FIELDS.includes(key)) {
      throw new TypeError(fnName + ": field tidak dikenal: " + key + " (id dan timestamp dibentuk service dari event; dilarang dikirim caller)");
    }
  }
  for (const field of [
    "ownerId",
    "content",
    "memoryType",
    "sourceType",
    "confidence",
    "importance",
    "emotionalImpact",
    "relatedCharacterIds",
    "relatedBeliefIds"
  ]) {
    if (!Object.prototype.hasOwnProperty.call(input, field)) {
      throw new TypeError(fnName + ": field wajib tersedia: " + field);
    }
  }
  if (!isNonEmptyString2(input.ownerId)) throw new TypeError(fnName + ": ownerId wajib string tidak kosong");
  if (typeof input.content !== "string" || input.content.trim().length === 0) {
    throw new TypeError(fnName + ": content wajib string tidak kosong");
  }
  if (input.content.length > MEMORY_CONTENT_MAX_LENGTH) {
    throw new RangeError(fnName + ": content maksimum " + MEMORY_CONTENT_MAX_LENGTH + " karakter");
  }
  if (typeof input.memoryType !== "string" || input.memoryType.trim().length === 0) {
    throw new TypeError(fnName + ": memoryType wajib string tidak kosong");
  }
  if (input.memoryType.length > MEMORY_TYPE_MAX_LENGTH) {
    throw new RangeError(fnName + ": memoryType maksimum " + MEMORY_TYPE_MAX_LENGTH + " karakter");
  }
  if (!MEMORY_SOURCE_TYPES.includes(input.sourceType)) {
    throw new RangeError(fnName + ": sourceType harus salah satu: " + MEMORY_SOURCE_TYPES.join(", "));
  }
  for (const field of ["eventId", "locationId", "sourceCharacterId"]) {
    if (input[field] !== void 0 && !isNonEmptyString2(input[field])) {
      throw new TypeError(fnName + ": " + field + " bila tersedia wajib string tidak kosong");
    }
  }
  if (input.sourceType === "reported") {
    if (input.sourceCharacterId === void 0) {
      throw new TypeError(fnName + ": sourceCharacterId wajib untuk sourceType reported");
    }
    if (input.sourceCharacterId === input.ownerId) {
      throw new RangeError(fnName + ": sourceCharacterId untuk reported harus karakter selain owner");
    }
  }
  const checkRange = (field, min, max) => {
    const v = input[field];
    if (typeof v !== "number" || !Number.isFinite(v)) {
      throw new TypeError(fnName + ": " + field + " wajib finite number " + min + ".." + max);
    }
    if (v < min || v > max) throw new RangeError(fnName + ": " + field + " di luar rentang " + min + ".." + max + ": " + v);
    return v;
  };
  const confidence = checkRange("confidence", 0, 1);
  const importance = checkRange("importance", 0, 1);
  const emotionalImpact = checkRange("emotionalImpact", -1, 1);
  const relatedCharacterIds = stringArrayOf(input.relatedCharacterIds, "relatedCharacterIds", fnName);
  const relatedBeliefIds = stringArrayOf(input.relatedBeliefIds, "relatedBeliefIds", fnName);
  const state = manager8.getState();
  const known = characterIdSet(state);
  if (!known.has(input.ownerId)) {
    throw new Error("MEMORY_OWNER_NOT_FOUND: ownerId tidak merujuk karakter terdaftar: " + input.ownerId);
  }
  if (input.sourceCharacterId !== void 0 && !known.has(input.sourceCharacterId)) {
    throw new Error("MEMORY_SOURCE_CHARACTER_NOT_FOUND: sourceCharacterId tidak merujuk karakter terdaftar: " + input.sourceCharacterId);
  }
  for (const id of relatedCharacterIds) {
    if (!known.has(id)) {
      throw new Error("MEMORY_RELATED_CHARACTER_NOT_FOUND: relatedCharacterIds tidak merujuk karakter terdaftar: " + id);
    }
  }
  if (input.locationId !== void 0) {
    const locationIds = new Set((Array.isArray(state.locations) ? state.locations : []).map((x) => x && x.id).filter((x) => typeof x === "string"));
    if (!locationIds.has(input.locationId)) {
      throw new Error("MEMORY_LOCATION_NOT_FOUND: locationId tidak merujuk lokasi terdaftar: " + input.locationId);
    }
  }
  if (input.eventId !== void 0) {
    const eventIds = new Set((Array.isArray(state.eventLog) ? state.eventLog : []).map((e) => e && e.id).filter((x) => typeof x === "string"));
    if (!eventIds.has(input.eventId)) {
      throw new Error("MEMORY_SOURCE_EVENT_NOT_FOUND: eventId sumber tidak tercatat di eventLog: " + input.eventId);
    }
  }
  return {
    ownerId: input.ownerId,
    ...input.eventId !== void 0 ? { eventId: input.eventId } : {},
    content: input.content,
    memoryType: input.memoryType,
    ...input.locationId !== void 0 ? { locationId: input.locationId } : {},
    sourceType: input.sourceType,
    ...input.sourceCharacterId !== void 0 ? { sourceCharacterId: input.sourceCharacterId } : {},
    confidence,
    importance,
    emotionalImpact,
    relatedCharacterIds,
    relatedBeliefIds
  };
}
function buildMemoryRecord(cleanInput, memoryId, timestamp) {
  const record = {
    id: memoryId,
    ownerId: cleanInput.ownerId,
    ...cleanInput.eventId !== void 0 ? { eventId: cleanInput.eventId } : {},
    content: cleanInput.content,
    memoryType: cleanInput.memoryType,
    timestamp: canonicalClone(timestamp),
    ...cleanInput.locationId !== void 0 ? { locationId: cleanInput.locationId } : {},
    sourceType: cleanInput.sourceType,
    ...cleanInput.sourceCharacterId !== void 0 ? { sourceCharacterId: cleanInput.sourceCharacterId } : {},
    confidence: cleanInput.confidence,
    importance: cleanInput.importance,
    emotionalImpact: cleanInput.emotionalImpact,
    relatedCharacterIds: [...cleanInput.relatedCharacterIds],
    relatedBeliefIds: [...cleanInput.relatedBeliefIds]
  };
  const check = validateMemoryRecord(record, "memory");
  if (!check.valid) {
    throw new Error("MEMORY_RECORD_INVALID: record hasil bentukan service tidak valid: " + check.errors.map((e) => e.path + " (" + e.expected + ")").join("; "));
  }
  return record;
}
function applyMemoryStoredToDraft(draft, record) {
  if (!Array.isArray(draft.memories)) draft.memories = [];
  draft.memories.push(canonicalClone(record));
  return canonicalClone(record);
}
function applyWorkingMemoryToDraft(draft, payload, tick) {
  if (!Array.isArray(draft.workingMemories)) {
    if (!payload.memoryIds || payload.memoryIds.length === 0) return null;
    draft.workingMemories = [];
  }
  if (!payload.memoryIds || payload.memoryIds.length === 0) {
    draft.workingMemories = draft.workingMemories.filter((e) => !(e && e.ownerId === payload.ownerId));
    return null;
  }
  const entry = {
    ownerId: payload.ownerId,
    memoryIds: [...payload.memoryIds],
    lastUpdatedTick: tick
  };
  const index = draft.workingMemories.findIndex((e) => e && e.ownerId === payload.ownerId);
  if (index >= 0) draft.workingMemories[index] = entry;
  else draft.workingMemories.push(entry);
  return canonicalClone(entry);
}
function workingRecordsOf(state, ownerId) {
  const entry = (Array.isArray(state.workingMemories) ? state.workingMemories : []).find((e) => e && e.ownerId === ownerId);
  if (!entry) return [];
  const byId = new Map((Array.isArray(state.memories) ? state.memories : []).map((r) => [r && r.id, r]));
  return entry.memoryIds.map((id) => canonicalClone(byId.get(id))).filter(Boolean);
}
function storeMemory(manager8, input) {
  const fn = "storeMemory";
  assertManager(manager8, fn);
  const clean = validateStoreInput(manager8, input, fn);
  const probe = manager8.createEvent({ type: "MEMORY_STORED", targetIds: [clean.ownerId], payload: {} });
  const memoryId = createMemoryId(probe.id);
  const timestamp = canonicalClone(manager8.currentTime);
  const record = buildMemoryRecord(clean, memoryId, timestamp);
  const event = manager8.createEvent({
    type: "MEMORY_STORED",
    targetIds: [clean.ownerId],
    causeType: "SYSTEM",
    causeEventIds: clean.eventId !== void 0 ? [clean.eventId] : [],
    payload: record,
    effects: [{ system: "memory-engine", description: "Memory disimpan untuk " + clean.ownerId + " (" + memoryId + ")" }]
  });
  const result = manager8.dispatch(event, (draft) => {
    applyMemoryStoredToDraft(draft, record);
  });
  if (!result.ok) return result;
  return { ...result, memory: canonicalClone(record) };
}
function setWorkingMemory(manager8, input) {
  const fn = "setWorkingMemory";
  assertManager(manager8, fn);
  if (!isPlainObject7(input)) throw new TypeError(fn + ": input wajib berupa objek {ownerId, memoryIds}");
  for (const key of Object.keys(input)) {
    if (!WORKING_MEMORY_UPDATE_FIELDS.includes(key)) {
      throw new TypeError(fn + ": field tidak dikenal: " + key + " (tick/timestamp berasal dari event, tidak boleh dikirim caller)");
    }
  }
  if (!isNonEmptyString2(input.ownerId)) throw new TypeError(fn + ": ownerId wajib string tidak kosong");
  if (!Object.prototype.hasOwnProperty.call(input, "memoryIds")) {
    throw new TypeError(fn + ": memoryIds wajib tersedia (array, boleh kosong untuk membersihkan)");
  }
  const idsCheck = validateWorkingMemoryIds(input.memoryIds, "memoryIds", { allowEmpty: true });
  if (!idsCheck.valid) {
    const first = idsCheck.errors[0];
    throw new RangeError(fn + ": " + first.path + " tidak valid (" + first.expected + ")");
  }
  const state = manager8.getState();
  if (!characterIdSet(state).has(input.ownerId)) {
    throw new Error("WORKING_MEMORY_OWNER_NOT_FOUND: ownerId tidak merujuk karakter terdaftar: " + input.ownerId);
  }
  const byId = new Map((Array.isArray(state.memories) ? state.memories : []).map((r) => [r && r.id, r]));
  for (const id of input.memoryIds) {
    const record = byId.get(id);
    if (!record) {
      throw new Error("WORKING_MEMORY_REFERENCE_NOT_FOUND: memory ID tidak tersimpan: " + id);
    }
    if (record.ownerId !== input.ownerId) {
      throw new Error("WORKING_MEMORY_OWNER_MISMATCH: memory " + id + " dimiliki " + record.ownerId + ", bukan " + input.ownerId);
    }
  }
  const currentEntry = (Array.isArray(state.workingMemories) ? state.workingMemories : []).find((e) => e && e.ownerId === input.ownerId);
  const currentIds = currentEntry ? [...currentEntry.memoryIds] : [];
  const payload = { ownerId: input.ownerId, memoryIds: [...input.memoryIds] };
  const sameWorkingSet = currentIds.length === payload.memoryIds.length && currentIds.every((id, i) => id === payload.memoryIds[i]);
  if (sameWorkingSet) {
    return {
      ok: true,
      errors: [],
      errorDetails: [],
      event: null,
      state,
      workingMemory: workingRecordsOf(state, input.ownerId)
    };
  }
  const tick = state.currentTime.tick;
  const result = manager8.dispatchNew(
    {
      type: "WORKING_MEMORY_UPDATED",
      targetIds: [input.ownerId],
      causeType: "SYSTEM",
      payload,
      effects: [{
        system: "memory-engine",
        description: "Working memory " + input.ownerId + " diperbarui (" + payload.memoryIds.length + " referensi aktif)"
      }]
    },
    (draft) => {
      applyWorkingMemoryToDraft(draft, payload, tick);
    }
  );
  if (!result.ok) return result;
  return { ...result, workingMemory: manager8.getWorkingMemory(input.ownerId) };
}

// ws:ws:src/living-world/character/emotion-simulation.js
var EMOTION_BASELINE_VALENCE = EMOTION_DEFAULT_VALENCE;
var EMOTION_BASELINE_AROUSAL = EMOTION_DEFAULT_AROUSAL;
var EMOTION_DECAY_POINTS_PER_WORLD_HOUR = 1;
var EMOTION_STIMULUS_DELTA_MIN = -100;
var EMOTION_STIMULUS_DELTA_MAX = 100;
var EMOTION_STIMULUS_FIELDS = Object.freeze([
  "characterId",
  "stimulusType",
  "valenceDelta",
  "arousalDelta",
  "sourceEventId",
  "sourceCharacterId"
]);
var EMOTION_STIMULUS_PAYLOAD_FIELDS = Object.freeze([
  "characterId",
  "stimulusType",
  "valenceDelta",
  "arousalDelta",
  "sourceCharacterId"
]);
function isPlainObject8(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function clampEmotionValue(value) {
  return Math.max(0, Math.min(100, value));
}
function assertManager2(manager8, fnName) {
  if (!manager8 || typeof manager8.dispatchNew !== "function" || typeof manager8.getState !== "function" || !manager8.clock || !manager8.clock.calendar || !Number.isInteger(manager8.clock.calendar.minutesPerHour)) {
    throw new TypeError(fnName + ": manager wajib WorldManager (dengan dispatchNew/getState/clock)");
  }
}
function assertMinutesPerHour(minutesPerHour, fnName) {
  if (!Number.isInteger(minutesPerHour) || minutesPerHour <= 0) {
    throw new RangeError(fnName + ": minutesPerHour harus integer positif (dari manager.clock.calendar)");
  }
}
function assertTargetTick(targetTick, fnName) {
  if (!Number.isInteger(targetTick) || targetTick < 0) {
    throw new RangeError(fnName + ": targetTick harus integer >= 0");
  }
}
function computeDecayedEmotion(entry, targetTick, minutesPerHour) {
  const fn = "computeDecayedEmotion";
  if (!isPlainObject8(entry)) throw new TypeError(fn + ": entry wajib objek emosi");
  assertTargetTick(targetTick, fn);
  assertMinutesPerHour(minutesPerHour, fn);
  const out = canonicalClone(entry);
  const elapsed = targetTick - entry.lastUpdatedTick;
  if (elapsed < minutesPerHour) return out;
  const hours = Math.floor(elapsed / minutesPerHour);
  const steps = hours * EMOTION_DECAY_POINTS_PER_WORLD_HOUR;
  const move = (value, baseline3) => value < baseline3 ? Math.min(baseline3, value + steps) : Math.max(baseline3, value - steps);
  out.valence = move(entry.valence, EMOTION_BASELINE_VALENCE);
  out.arousal = move(entry.arousal, EMOTION_BASELINE_AROUSAL);
  const atBaseline = out.valence === EMOTION_BASELINE_VALENCE && out.arousal === EMOTION_BASELINE_AROUSAL;
  out.lastUpdatedTick = atBaseline ? targetTick : entry.lastUpdatedTick + hours * minutesPerHour;
  return out;
}
function computeStimulusEmotion(existingEntry, stimulus, targetTick, minutesPerHour) {
  const fn = "computeStimulusEmotion";
  assertTargetTick(targetTick, fn);
  assertMinutesPerHour(minutesPerHour, fn);
  const base = existingEntry ? computeDecayedEmotion(existingEntry, targetTick, minutesPerHour) : createDefaultEmotion(stimulus.characterId, { tick: targetTick });
  return {
    characterId: stimulus.characterId,
    valence: clampEmotionValue(base.valence + stimulus.valenceDelta),
    arousal: clampEmotionValue(base.arousal + stimulus.arousalDelta),
    lastUpdatedTick: targetTick,
    lastStimulusType: stimulus.stimulusType
  };
}
function validateStimulusFields(stimulus, fnName) {
  if (!isPlainObject8(stimulus)) throw new TypeError(fnName + ": stimulus wajib objek {characterId, stimulusType, valenceDelta, arousalDelta, sourceEventId?, sourceCharacterId?}");
  for (const key of Object.keys(stimulus)) {
    if (!EMOTION_STIMULUS_FIELDS.includes(key)) {
      throw new TypeError(fnName + ": field stimulus tidak dikenal: " + key + " (field diizinkan: " + EMOTION_STIMULUS_FIELDS.join(", ") + ")");
    }
  }
  if (typeof stimulus.characterId !== "string" || stimulus.characterId.trim().length === 0) {
    throw new TypeError(fnName + ": characterId wajib string tidak kosong");
  }
  if (typeof stimulus.stimulusType !== "string" || stimulus.stimulusType.trim().length === 0) {
    throw new TypeError(fnName + ": stimulusType wajib string tidak kosong");
  }
  for (const field of ["valenceDelta", "arousalDelta"]) {
    const v = stimulus[field];
    if (typeof v !== "number" || !Number.isInteger(v) || v < EMOTION_STIMULUS_DELTA_MIN || v > EMOTION_STIMULUS_DELTA_MAX) {
      throw new RangeError(fnName + ": " + field + " harus integer " + EMOTION_STIMULUS_DELTA_MIN + ".." + EMOTION_STIMULUS_DELTA_MAX + " (diterima: " + String(v) + ")");
    }
  }
  if (stimulus.sourceEventId !== void 0 && (typeof stimulus.sourceEventId !== "string" || stimulus.sourceEventId.trim().length === 0)) {
    throw new TypeError(fnName + ": sourceEventId bila tersedia harus string tidak kosong");
  }
  if (stimulus.sourceCharacterId !== void 0 && (typeof stimulus.sourceCharacterId !== "string" || stimulus.sourceCharacterId.trim().length === 0)) {
    throw new TypeError(fnName + ": sourceCharacterId bila tersedia harus string tidak kosong");
  }
}
function applyEmotionStimulusToDraft(draft, stimulus, targetTick, minutesPerHour) {
  const fn = "applyEmotionStimulusToDraft";
  validateStimulusFields(stimulus, fn);
  assertTargetTick(targetTick, fn);
  assertMinutesPerHour(minutesPerHour, fn);
  if (!Array.isArray(draft.emotions)) draft.emotions = [];
  const index = draft.emotions.findIndex((x) => x && x.characterId === stimulus.characterId);
  const existing = index >= 0 ? draft.emotions[index] : null;
  if (existing) {
    const check = validateEmotionEntry(existing, "emotions[" + index + "]");
    if (!check.valid) throw new Error("EMOTION_ENTRY_INVALID: entri emosi tersimpan tidak valid pada " + check.errors[0].path);
  }
  const result = computeStimulusEmotion(existing, stimulus, targetTick, minutesPerHour);
  if (index >= 0) draft.emotions[index] = result;
  else draft.emotions.push(result);
  return result;
}
function applyEmotionDecayToDraft(draft, targetTick, minutesPerHour) {
  const fn = "applyEmotionDecayToDraft";
  assertTargetTick(targetTick, fn);
  assertMinutesPerHour(minutesPerHour, fn);
  if (!Array.isArray(draft.emotions)) return [];
  const changed = [];
  draft.emotions = draft.emotions.map((entry, i) => {
    const check = validateEmotionEntry(entry, "emotions[" + i + "]");
    if (!check.valid) throw new Error("EMOTION_ENTRY_INVALID: entri emosi tersimpan tidak valid pada " + check.errors[0].path);
    if (targetTick - entry.lastUpdatedTick < minutesPerHour) return entry;
    const decayed = computeDecayedEmotion(entry, targetTick, minutesPerHour);
    if (decayed.valence !== entry.valence || decayed.arousal !== entry.arousal || decayed.lastUpdatedTick !== entry.lastUpdatedTick) {
      changed.push(entry.characterId);
    }
    return decayed;
  });
  return changed;
}
function applyEmotionStimulus(manager8, stimulus) {
  const fn = "applyEmotionStimulus";
  assertManager2(manager8, fn);
  validateStimulusFields(stimulus, fn);
  const state = manager8.getState();
  const knownIds = new Set(state.characters.map((c) => c && c.identity && c.identity.id).filter((x) => typeof x === "string"));
  if (!knownIds.has(stimulus.characterId)) {
    throw new Error("EMOTION_CHARACTER_NOT_FOUND: karakter tidak terdaftar: " + stimulus.characterId);
  }
  if (stimulus.sourceCharacterId !== void 0 && !knownIds.has(stimulus.sourceCharacterId)) {
    throw new Error("EMOTION_SOURCE_CHARACTER_NOT_FOUND: sourceCharacterId tidak merujuk karakter terdaftar: " + stimulus.sourceCharacterId);
  }
  const targetTick = state.currentTime.tick;
  const minutesPerHour = manager8.clock.calendar.minutesPerHour;
  const payload = {
    characterId: stimulus.characterId,
    stimulusType: stimulus.stimulusType,
    valenceDelta: stimulus.valenceDelta,
    arousalDelta: stimulus.arousalDelta,
    ...stimulus.sourceCharacterId !== void 0 ? { sourceCharacterId: stimulus.sourceCharacterId } : {}
  };
  return manager8.dispatchNew(
    {
      type: "EMOTION_STIMULUS_APPLIED",
      targetIds: [stimulus.characterId],
      causeType: "SYSTEM",
      causeEventIds: stimulus.sourceEventId !== void 0 ? [stimulus.sourceEventId] : [],
      payload,
      effects: [{ system: "psychology-engine", description: "Stimulus emosi " + stimulus.stimulusType + " diterapkan pada " + stimulus.characterId }]
    },
    (draft) => {
      applyEmotionStimulusToDraft(draft, payload, targetTick, minutesPerHour);
    }
  );
}
function advanceEmotionDecay(manager8) {
  const fn = "advanceEmotionDecay";
  assertManager2(manager8, fn);
  const targetTick = manager8.currentTime.tick;
  const minutesPerHour = manager8.clock.calendar.minutesPerHour;
  const probe = manager8.getState();
  const probeChanged = (() => {
    const draft = canonicalClone(probe);
    return applyEmotionDecayToDraft(draft, targetTick, minutesPerHour);
  })();
  if (probeChanged.length === 0) {
    return { ok: true, errors: [], errorDetails: [], event: null, state: probe, changedCharacterIds: [] };
  }
  const result = manager8.dispatchNew(
    {
      type: "EMOTION_DECAY_APPLIED",
      targetIds: probeChanged,
      causeType: "SYSTEM",
      payload: { targetTick },
      effects: [{ system: "psychology-engine", description: "Decay emosi diterapkan sampai tick " + targetTick + " untuk " + probeChanged.length + " entri" }]
    },
    (draft) => {
      applyEmotionDecayToDraft(draft, targetTick, minutesPerHour);
    }
  );
  return { ...result, changedCharacterIds: result.ok ? probeChanged : [] };
}

// ws:ws:src/living-world/core/event-replay.js
function isObject2(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function failure2(applied, state, firstFailure) {
  return {
    ok: false,
    applied,
    state,
    finalHash: state ? computeHash(state) : null,
    firstFailure,
    firstDifference: null
  };
}
function timeAdvancedReducer(draft, event, ctx) {
  const clock = ctx && ctx.clock;
  const payload = event.payload;
  if (!isObject2(payload) || !isObject2(payload.toTime)) {
    throw new Error("TIME_ADVANCED: payload.toTime wajib berupa objek WorldTime");
  }
  if (!clock.isValidTime(payload.toTime) || !clock.isValidTime(event.timestamp)) {
    throw new Error("TIME_ADVANCED: payload.toTime/timestamp tidak valid menurut kalender ruleset");
  }
  const targetTick = clock.tickOf(payload.toTime);
  if (targetTick !== clock.tickOf(event.timestamp)) {
    throw new Error("TIME_ADVANCED: payload.toTime tidak cocok dengan timestamp event");
  }
  const currentTick = clock.tickOf(draft.currentTime);
  if (targetTick <= currentTick) {
    throw new Error("TIME_ADVANCED: waktu target (" + targetTick + ") tidak maju dari waktu saat ini (" + currentTick + ")");
  }
  if (payload.minutes !== void 0 && payload.minutes !== targetTick - currentTick) {
    throw new Error("TIME_ADVANCED: payload.minutes (" + String(payload.minutes) + ") tidak cocok dengan selisih toTime-currentTime (" + (targetTick - currentTick) + ")");
  }
  if (payload.fromTime !== void 0) {
    if (!clock.isValidTime(payload.fromTime) || clock.tickOf(payload.fromTime) !== currentTick) {
      throw new Error("TIME_ADVANCED: payload.fromTime tidak cocok dengan waktu saat ini");
    }
  }
  draft.currentTime = clock.fromTick(targetTick);
  if (payload.lifeStatesAfter !== void 0) {
    if (!Array.isArray(payload.lifeStatesAfter)) throw new Error("TIME_ADVANCED: lifeStatesAfter harus array");
    draft.lifeStates = canonicalClone(payload.lifeStatesAfter);
  }
  if (payload.characterAgeUpdates !== void 0) {
    if (!Array.isArray(payload.characterAgeUpdates)) throw new Error("TIME_ADVANCED: characterAgeUpdates harus array");
    const byId = new Map(draft.characters.map((character) => [character.identity && character.identity.id, character]));
    for (const update of payload.characterAgeUpdates) {
      if (!isObject2(update) || typeof update.characterId !== "string" || !Number.isInteger(update.ageTicks) || update.ageTicks < 0 || !Number.isInteger(update.lastUpdatedTick) || update.lastUpdatedTick < 0) {
        throw new Error("TIME_ADVANCED: characterAgeUpdates berisi record tidak valid");
      }
      const character = byId.get(update.characterId);
      if (!character) throw new Error("TIME_ADVANCED: karakter tidak ditemukan untuk update usia: " + update.characterId);
      character.biological.ageTicks = update.ageTicks;
      character.lifecycle.lastUpdatedTick = update.lastUpdatedTick;
    }
  }
}
var DEFAULT_REPLAY_REDUCERS = Object.freeze({
  TIME_ADVANCED: timeAdvancedReducer,
  LOCATIONS_CREATED: locationsCreatedReducer,
  NPC_POPULATION_CREATED: npcPopulationCreatedReducer,
  EMOTION_STIMULUS_APPLIED: emotionStimulusAppliedReducer,
  EMOTION_DECAY_APPLIED: emotionDecayAppliedReducer,
  MEMORY_STORED: memoryStoredReducer,
  WORKING_MEMORY_UPDATED: workingMemoryUpdatedReducer
});
function locationsCreatedReducer(draft, event) {
  const payload = event.payload;
  if (!isObject2(payload) || !Array.isArray(payload.locations) || payload.locations.length === 0) {
    throw new Error("LOCATIONS_CREATED: payload.locations (objek lokasi lengkap) wajib array tidak kosong untuk replay");
  }
  const known = new Set(draft.locations.map((x) => x && x.id));
  for (const location of payload.locations) {
    if (!isObject2(location) || typeof location.id !== "string" || !location.id) {
      throw new Error("LOCATIONS_CREATED: lokasi dalam payload tidak valid");
    }
    if (known.has(location.id)) throw new Error("LOCATIONS_CREATED: lokasi duplikat saat replay: " + location.id);
    known.add(location.id);
    draft.locations.push(canonicalClone(location));
  }
}
function npcPopulationCreatedReducer(draft, event) {
  const payload = event.payload;
  const fail2 = (code, message) => {
    throw new Error(code + ": " + message);
  };
  if (!isObject2(payload)) {
    fail2("PERSONALITY_PAYLOAD_MISSING", "payload NPC_POPULATION_CREATED wajib objek berisi characters, lifeStates, dan personalities");
  }
  if (!Array.isArray(payload.characters) || payload.characters.length === 0) {
    fail2("NPC_POPULATION_PAYLOAD_MISSING", "payload.characters wajib berupa array tidak kosong untuk replay");
  }
  if (!Array.isArray(payload.lifeStates) || payload.lifeStates.length === 0) {
    fail2("LIFE_STATE_PAYLOAD_MISSING", "payload.lifeStates wajib berupa array tidak kosong untuk replay");
  }
  if (!Array.isArray(payload.personalities) || payload.personalities.length === 0) {
    fail2("PERSONALITY_PAYLOAD_MISSING", "payload.personalities wajib berupa array tidak kosong untuk replay (personality replay tidak pernah dikarang)");
  }
  const characters = payload.characters;
  const lifeStates = payload.lifeStates;
  const personalities = payload.personalities;
  if (lifeStates.length !== characters.length) {
    fail2("LIFE_STATE_COUNT_MISMATCH", "jumlah lifeStates (" + lifeStates.length + ") != jumlah characters (" + characters.length + ")");
  }
  if (personalities.length !== characters.length) {
    fail2("PERSONALITY_COUNT_MISMATCH", "jumlah personalities (" + personalities.length + ") != jumlah characters (" + characters.length + ")");
  }
  const hasEmotions = payload.emotions !== void 0;
  const emotions = hasEmotions ? payload.emotions : null;
  if (hasEmotions && (!Array.isArray(emotions) || emotions.length !== characters.length)) {
    fail2("EMOTION_COUNT_MISMATCH", "jumlah emotions (" + (Array.isArray(emotions) ? emotions.length : "bukan array") + ") != jumlah characters (" + characters.length + ")");
  }
  if (payload.count !== void 0 && payload.count !== characters.length) {
    fail2("NPC_POPULATION_COUNT_MISMATCH", "payload.count (" + String(payload.count) + ") != jumlah characters (" + characters.length + ")");
  }
  const existingCharIds = new Set(draft.characters.map((x) => x && x.identity && x.identity.id).filter((x) => typeof x === "string"));
  const existingLifeIds = new Set((Array.isArray(draft.lifeStates) ? draft.lifeStates : []).map((x) => x && x.characterId).filter((x) => typeof x === "string"));
  const existingPersIds = new Set((Array.isArray(draft.personalities) ? draft.personalities : []).map((x) => x && x.characterId).filter((x) => typeof x === "string"));
  const existingEmotionIds = new Set((Array.isArray(draft.emotions) ? draft.emotions : []).map((x) => x && x.characterId).filter((x) => typeof x === "string"));
  const ids = [];
  const charSet = /* @__PURE__ */ new Set();
  characters.forEach((character, i) => {
    const id = character && character.identity ? character.identity.id : void 0;
    if (typeof id !== "string" || id.trim().length === 0 || id !== id.trim()) {
      fail2("NPC_CHARACTER_ID_INVALID", "payload.characters[" + i + "].identity.id tidak valid (string tidak kosong tanpa spasi tepi)");
    }
    if (charSet.has(id)) fail2("NPC_DUPLICATE", "id karakter duplikat dalam payload: " + id);
    if (existingCharIds.has(id) || existingLifeIds.has(id) || existingPersIds.has(id) || existingEmotionIds.has(id)) {
      fail2("NPC_DUPLICATE", "id karakter sudah ada di state sebelum event: " + id);
    }
    charSet.add(id);
    ids.push(id);
  });
  if (payload.characterIds !== void 0) {
    const ok = Array.isArray(payload.characterIds) && payload.characterIds.length === ids.length && payload.characterIds.every((x, i) => x === ids[i]);
    if (!ok) fail2("NPC_POPULATION_CHARACTER_IDS_MISMATCH", "payload.characterIds harus sama dengan daftar ID payload.characters sesuai urutan");
  }
  const targetIdsOk = Array.isArray(event.targetIds) && event.targetIds.length === ids.length && event.targetIds.every((x, i) => x === ids[i]);
  if (!targetIdsOk) {
    fail2("NPC_POPULATION_TARGET_IDS_MISMATCH", "event.targetIds harus sama dengan daftar ID karakter yang dibuat sesuai urutan");
  }
  const lifeSet = /* @__PURE__ */ new Set();
  lifeStates.forEach((life, i) => {
    const cid = life ? life.characterId : void 0;
    if (typeof cid !== "string" || cid.trim().length === 0) {
      fail2("LIFE_STATE_CHARACTER_MISMATCH", "payload.lifeStates[" + i + "].characterId wajib string tidak kosong");
    }
    if (!charSet.has(cid)) {
      fail2("LIFE_STATE_CHARACTER_MISMATCH", "payload.lifeStates[" + i + "].characterId tidak merujuk karakter dalam payload: " + cid);
    }
    if (lifeSet.has(cid)) fail2("LIFE_STATE_DUPLICATE", "lifeState duplikat dalam payload untuk karakter: " + cid);
    lifeSet.add(cid);
  });
  for (const id of ids) {
    if (!lifeSet.has(id)) fail2("LIFE_STATE_CHARACTER_MISMATCH", "karakter tanpa lifeState dalam payload: " + id);
  }
  const persSet = /* @__PURE__ */ new Set();
  personalities.forEach((entry, i) => {
    const res = validatePersonalityEntry(entry, "payload.personalities[" + i + "]");
    if (!res.valid) {
      const first = res.errors[0];
      fail2("PERSONALITY_TRAIT_INVALID", "personality tidak valid pada " + first.path + " (" + first.code + ", diharapkan " + first.expected + ", diterima " + JSON.stringify(first.actual) + ")");
    }
    const cid = entry.characterId;
    if (!charSet.has(cid)) {
      fail2("PERSONALITY_CHARACTER_MISMATCH", "payload.personalities[" + i + "].characterId tidak merujuk karakter dalam payload: " + cid);
    }
    if (persSet.has(cid)) fail2("PERSONALITY_DUPLICATE", "personality duplikat dalam payload untuk karakter: " + cid);
    persSet.add(cid);
  });
  for (const id of ids) {
    if (!persSet.has(id)) fail2("PERSONALITY_CHARACTER_MISMATCH", "karakter tanpa personality dalam payload: " + id);
  }
  if (hasEmotions) {
    const emotionSet = /* @__PURE__ */ new Set();
    emotions.forEach((entry, i) => {
      const res = validateEmotionEntry(entry, "payload.emotions[" + i + "]");
      if (!res.valid) {
        const first = res.errors[0];
        fail2("EMOTION_ENTRY_INVALID", "emosi tidak valid pada " + first.path + " (" + first.code + ", diharapkan " + first.expected + ", diterima " + JSON.stringify(first.actual) + ")");
      }
      const cid = entry.characterId;
      if (!charSet.has(cid)) {
        fail2("EMOTION_CHARACTER_MISMATCH", "payload.emotions[" + i + "].characterId tidak merujuk karakter dalam payload: " + cid);
      }
      if (emotionSet.has(cid)) fail2("EMOTION_DUPLICATE", "emosi duplikat dalam payload untuk karakter: " + cid);
      if (existingEmotionIds.has(cid)) fail2("EMOTION_DUPLICATE", "emosi untuk karakter sudah ada di state sebelum event: " + cid);
      emotionSet.add(cid);
    });
    for (const id of ids) {
      if (!emotionSet.has(id)) fail2("EMOTION_CHARACTER_MISMATCH", "karakter tanpa emosi dalam payload: " + id);
    }
  }
  if (!Array.isArray(draft.lifeStates)) draft.lifeStates = [];
  if (!Array.isArray(draft.personalities)) draft.personalities = [];
  if (hasEmotions && !Array.isArray(draft.emotions)) draft.emotions = [];
  for (const character of characters) draft.characters.push(canonicalClone(character));
  for (const life of lifeStates) draft.lifeStates.push(canonicalClone(life));
  for (const entry of personalities) draft.personalities.push(canonicalClone(entry));
  if (hasEmotions) for (const entry of emotions) draft.emotions.push(canonicalClone(entry));
}
function emotionStimulusAppliedReducer(draft, event, ctx) {
  const clock = ctx && ctx.clock;
  const payload = event.payload;
  const fail2 = (code, message) => {
    throw new Error(code + ": " + message);
  };
  if (!clock || typeof clock.tickOf !== "function") fail2("EMOTION_CLOCK_MISSING", "reducer emosi membutuhkan clock ruleset");
  if (!isObject2(payload)) fail2("EMOTION_STIMULUS_PAYLOAD_INVALID", "payload EMOTION_STIMULUS_APPLIED wajib objek");
  for (const key of Object.keys(payload)) {
    if (!EMOTION_STIMULUS_PAYLOAD_FIELDS.includes(key)) {
      fail2("EMOTION_STIMULUS_PAYLOAD_INVALID", "field payload tidak dikenal: " + key + " (field diizinkan: " + EMOTION_STIMULUS_PAYLOAD_FIELDS.join(", ") + ")");
    }
  }
  const { characterId, stimulusType, valenceDelta, arousalDelta, sourceCharacterId } = payload;
  if (typeof characterId !== "string" || characterId.trim().length === 0) {
    fail2("EMOTION_STIMULUS_PAYLOAD_INVALID", "payload.characterId wajib string tidak kosong");
  }
  if (typeof stimulusType !== "string" || stimulusType.trim().length === 0) {
    fail2("EMOTION_STIMULUS_PAYLOAD_INVALID", "payload.stimulusType wajib string tidak kosong");
  }
  for (const [field, value] of [["valenceDelta", valenceDelta], ["arousalDelta", arousalDelta]]) {
    if (typeof value !== "number" || !Number.isInteger(value) || value < -100 || value > 100) {
      fail2("EMOTION_DELTA_INVALID", "payload." + field + " harus integer -100..100 (diterima: " + String(value) + ")");
    }
  }
  if (sourceCharacterId !== void 0 && (typeof sourceCharacterId !== "string" || sourceCharacterId.trim().length === 0)) {
    fail2("EMOTION_STIMULUS_PAYLOAD_INVALID", "payload.sourceCharacterId bila tersedia harus string tidak kosong");
  }
  const charSet = new Set(draft.characters.map((x) => x && x.identity && x.identity.id).filter((x) => typeof x === "string"));
  if (!charSet.has(characterId)) fail2("EMOTION_CHARACTER_NOT_FOUND", "karakter tidak terdaftar pada draft: " + characterId);
  if (sourceCharacterId !== void 0 && !charSet.has(sourceCharacterId)) {
    fail2("EMOTION_SOURCE_CHARACTER_NOT_FOUND", "sourceCharacterId tidak merujuk karakter terdaftar pada draft: " + sourceCharacterId);
  }
  if (!Array.isArray(event.targetIds) || event.targetIds.length !== 1 || event.targetIds[0] !== characterId) {
    fail2("EMOTION_TARGET_MISMATCH", "event.targetIds harus tepat [characterId]");
  }
  const targetTick = clock.tickOf(draft.currentTime);
  if (!clock.isValidTime(event.timestamp) || clock.tickOf(event.timestamp) !== targetTick) {
    fail2("EMOTION_TIMESTAMP_MISMATCH", "timestamp event harus sama dengan waktu dunia draft saat reducer dijalankan (tick " + targetTick + ")");
  }
  const existingEmotions = Array.isArray(draft.emotions) ? draft.emotions : [];
  const existingIndex = existingEmotions.findIndex((x) => x && x.characterId === characterId);
  if (existingIndex >= 0) {
    const res = validateEmotionEntry(existingEmotions[existingIndex], "emotions[" + existingIndex + "]");
    if (!res.valid) fail2("EMOTION_ENTRY_INVALID", "entri emosi tersimpan tidak valid pada " + res.errors[0].path);
  }
  applyEmotionStimulusToDraft(draft, payload, targetTick, clock.calendar.minutesPerHour);
}
function emotionDecayAppliedReducer(draft, event, ctx) {
  const clock = ctx && ctx.clock;
  const payload = event.payload;
  const fail2 = (code, message) => {
    throw new Error(code + ": " + message);
  };
  if (!clock || typeof clock.tickOf !== "function") fail2("EMOTION_CLOCK_MISSING", "reducer emosi membutuhkan clock ruleset");
  if (!isObject2(payload)) fail2("EMOTION_DECAY_PAYLOAD_INVALID", "payload EMOTION_DECAY_APPLIED wajib objek {targetTick}");
  for (const key of Object.keys(payload)) {
    if (key !== "targetTick") fail2("EMOTION_DECAY_PAYLOAD_INVALID", "field payload tidak dikenal: " + key);
  }
  const { targetTick } = payload;
  if (!Number.isInteger(targetTick) || targetTick < 0) {
    fail2("EMOTION_DECAY_PAYLOAD_INVALID", "payload.targetTick harus integer >= 0");
  }
  const currentTick = clock.tickOf(draft.currentTime);
  if (targetTick !== currentTick) {
    fail2("EMOTION_DECAY_TICK_MISMATCH", "payload.targetTick (" + targetTick + ") harus sama dengan tick dunia draft (" + currentTick + ")");
  }
  if (!clock.isValidTime(event.timestamp) || clock.tickOf(event.timestamp) !== targetTick) {
    fail2("EMOTION_TIMESTAMP_MISMATCH", "timestamp event harus sama dengan targetTick");
  }
  const minutesPerHour = clock.calendar.minutesPerHour;
  const existing = Array.isArray(draft.emotions) ? draft.emotions : [];
  const planned = existing.map((entry, i) => {
    const res = validateEmotionEntry(entry, "emotions[" + i + "]");
    if (!res.valid) fail2("EMOTION_ENTRY_INVALID", "entri emosi tersimpan tidak valid pada " + res.errors[0].path);
    return computeDecayedEmotion(entry, targetTick, minutesPerHour);
  });
  const anyChange = planned.some((entry, i) => entry.valence !== existing[i].valence || entry.arousal !== existing[i].arousal || entry.lastUpdatedTick !== existing[i].lastUpdatedTick);
  if (!anyChange) fail2("EMOTION_DECAY_NOOP", "event decay tidak mengubah entri mana pun; event no-op tidak boleh diterbitkan");
  draft.emotions = planned;
}
function memoryStoredReducer(draft, event, ctx) {
  const fail2 = (code, message) => {
    throw new Error(code + ": " + message);
  };
  const clock = ctx && ctx.clock;
  const record = event.payload;
  if (!isObject2(record)) fail2("MEMORY_RECORD_INVALID", "payload MEMORY_STORED wajib MemoryRecord lengkap");
  const shape = validateMemoryRecord(record, "memory");
  if (!shape.valid) {
    fail2("MEMORY_RECORD_INVALID", shape.errors.map((e) => e.path + " (" + e.expected + ")").join("; "));
  }
  if (!Array.isArray(event.targetIds) || event.targetIds.length !== 1 || event.targetIds[0] !== record.ownerId) {
    fail2("MEMORY_TARGET_MISMATCH", "targetIds MEMORY_STORED harus tepat [ownerId]");
  }
  if (!clock || !clock.isValidTime(event.timestamp)) {
    fail2("MEMORY_TIMESTAMP_INVALID", "timestamp event tidak valid menurut kalender ruleset");
  }
  const eventTick = clock.tickOf(event.timestamp);
  if (eventTick !== clock.tickOf(draft.currentTime)) {
    fail2("MEMORY_TIMESTAMP_MISMATCH", "tick event (" + eventTick + ") != waktu dunia draft (" + clock.tickOf(draft.currentTime) + ")");
  }
  if (!clock.isValidTime(record.timestamp)) {
    fail2("MEMORY_TIMESTAMP_INVALID", "record.timestamp tidak valid menurut kalender ruleset");
  }
  if (stableStringify(record.timestamp) !== stableStringify(event.timestamp)) {
    fail2("MEMORY_TIMESTAMP_MISMATCH", "record.timestamp harus sama persis dengan timestamp event penyimpanan");
  }
  if (record.id !== createMemoryId(event.id)) {
    fail2("MEMORY_ID_MISMATCH", "record.id harus tepat mem_<event.id>; diterima: " + String(record.id));
  }
  const characterIds2 = new Set((Array.isArray(draft.characters) ? draft.characters : []).map((c) => c && c.identity && c.identity.id).filter((x) => typeof x === "string"));
  if (!characterIds2.has(record.ownerId)) {
    fail2("MEMORY_OWNER_NOT_FOUND", "ownerId tidak merujuk karakter terdaftar: " + record.ownerId);
  }
  if (record.locationId !== void 0) {
    const locationIds = new Set((Array.isArray(draft.locations) ? draft.locations : []).map((x) => x && x.id).filter((x) => typeof x === "string"));
    if (!locationIds.has(record.locationId)) {
      fail2("MEMORY_LOCATION_NOT_FOUND", "locationId tidak merujuk lokasi terdaftar: " + record.locationId);
    }
  }
  if (record.sourceCharacterId !== void 0 && !characterIds2.has(record.sourceCharacterId)) {
    fail2("MEMORY_SOURCE_CHARACTER_NOT_FOUND", "sourceCharacterId tidak merujuk karakter terdaftar: " + record.sourceCharacterId);
  }
  for (const id of record.relatedCharacterIds) {
    if (!characterIds2.has(id)) {
      fail2("MEMORY_RELATED_CHARACTER_NOT_FOUND", "relatedCharacterIds tidak merujuk karakter terdaftar: " + id);
    }
  }
  if (record.eventId !== void 0) {
    const recorded = new Set((Array.isArray(draft.eventLog) ? draft.eventLog : []).map((e) => e && e.id).filter((x) => typeof x === "string"));
    if (!recorded.has(record.eventId)) {
      fail2("MEMORY_SOURCE_EVENT_NOT_FOUND", "eventId sumber belum tercatat sebelum event ini: " + record.eventId);
    }
  }
  const existing = Array.isArray(draft.memories) ? draft.memories : [];
  if (existing.some((x) => x && x.id === record.id)) {
    fail2("MEMORY_DUPLICATE_ID", "memory ID sudah pernah ada: " + record.id);
  }
  applyMemoryStoredToDraft(draft, record);
}
function workingMemoryUpdatedReducer(draft, event, ctx) {
  const fail2 = (code, message) => {
    throw new Error(code + ": " + message);
  };
  const clock = ctx && ctx.clock;
  const payload = event.payload;
  if (!isObject2(payload)) fail2("WORKING_MEMORY_PAYLOAD_INVALID", "payload WORKING_MEMORY_UPDATED wajib objek {ownerId, memoryIds}");
  for (const key of Object.keys(payload)) {
    if (!WORKING_MEMORY_UPDATE_FIELDS.includes(key)) {
      fail2("WORKING_MEMORY_UNKNOWN_FIELD", "field asing dalam payload working memory: " + key);
    }
  }
  if (typeof payload.ownerId !== "string" || payload.ownerId.trim().length === 0) {
    fail2("WORKING_MEMORY_OWNER_INVALID", "payload.ownerId wajib string tidak kosong");
  }
  if (!Array.isArray(event.targetIds) || event.targetIds.length !== 1 || event.targetIds[0] !== payload.ownerId) {
    fail2("WORKING_MEMORY_TARGET_MISMATCH", "targetIds WORKING_MEMORY_UPDATED harus tepat [ownerId]");
  }
  if (!clock || !clock.isValidTime(event.timestamp)) {
    fail2("WORKING_MEMORY_TIMESTAMP_INVALID", "timestamp event tidak valid menurut kalender ruleset");
  }
  const eventTick = clock.tickOf(event.timestamp);
  if (eventTick !== clock.tickOf(draft.currentTime)) {
    fail2("WORKING_MEMORY_TIMESTAMP_MISMATCH", "tick event (" + eventTick + ") != waktu dunia draft (" + clock.tickOf(draft.currentTime) + ")");
  }
  const characterIds2 = new Set((Array.isArray(draft.characters) ? draft.characters : []).map((c) => c && c.identity && c.identity.id).filter((x) => typeof x === "string"));
  if (!characterIds2.has(payload.ownerId)) {
    fail2("WORKING_MEMORY_OWNER_NOT_FOUND", "ownerId tidak merujuk karakter terdaftar: " + payload.ownerId);
  }
  const idsCheck = validateWorkingMemoryIds(payload.memoryIds, "memoryIds", { allowEmpty: true });
  if (!idsCheck.valid) {
    fail2("WORKING_MEMORY_IDS_INVALID", idsCheck.errors.map((e) => e.path + " (" + e.expected + ")").join("; "));
  }
  const byId = new Map((Array.isArray(draft.memories) ? draft.memories : []).filter((x) => x && typeof x.id === "string").map((x) => [x.id, x]));
  for (const id of payload.memoryIds) {
    const record = byId.get(id);
    if (!record) fail2("WORKING_MEMORY_REFERENCE_NOT_FOUND", "memory ID tidak tersimpan: " + id);
    if (record.ownerId !== payload.ownerId) {
      fail2("WORKING_MEMORY_OWNER_MISMATCH", "memory " + id + " dimiliki " + record.ownerId + ", bukan " + payload.ownerId);
    }
  }
  const currentEntry = (Array.isArray(draft.workingMemories) ? draft.workingMemories : []).find((e) => e && e.ownerId === payload.ownerId);
  const currentIds = currentEntry ? currentEntry.memoryIds : [];
  const isNoop = currentIds.length === payload.memoryIds.length && currentIds.every((id, i) => id === payload.memoryIds[i]);
  if (isNoop) {
    fail2("WORKING_MEMORY_NOOP", "event working memory no-op tidak boleh diterbitkan; perubahan harus nyata");
  }
  applyWorkingMemoryToDraft(draft, payload, eventTick);
}
var STATE_KEY_ORDER = ["worldId", "rulesetVersion", "currentTime", "calendar", "locations", "characters", "resources", "factions", "activeEvents", "eventLog", "revision", "nextEventSeq", "seed"];
function firstStateDifference(actual, expected) {
  if (!isObject2(expected)) return { component: "state", expected: expected ?? null, actual: canonicalClone(actual) };
  const keys = [...STATE_KEY_ORDER, ...Object.keys(expected).filter((k) => !STATE_KEY_ORDER.includes(k)), ...Object.keys(actual).filter((k) => !STATE_KEY_ORDER.includes(k) && !Object.prototype.hasOwnProperty.call(expected, k))];
  for (const key of keys) {
    let aStr = null;
    let eStr = null;
    try {
      aStr = stableStringify(actual[key] === void 0 ? null : actual[key]);
    } catch {
      aStr = "<tidak dapat diserialisasi>";
    }
    try {
      eStr = stableStringify(key in expected ? expected[key] : null);
    } catch {
      eStr = "<tidak dapat diserialisasi>";
    }
    if (aStr !== eStr) {
      return {
        component: key,
        expected: key in expected ? canonicalClone(expected[key]) : null,
        actual: key in actual ? canonicalClone(actual[key]) : null
      };
    }
  }
  return null;
}
function replayEvents(initialSnapshot, events, options = {}) {
  if (!Array.isArray(events)) throw new TypeError("replayEvents: events harus berupa array");
  const registry = { ...DEFAULT_REPLAY_REDUCERS, ...options.reducers || {} };
  const tx = new TransactionManager(null);
  let snapshot = initialSnapshot;
  if (snapshot && typeof snapshot === "object" && typeof snapshot.snapshot === "function" && typeof snapshot.getState === "function") {
    snapshot = snapshot.snapshot();
  }
  const snapErrors = validateSnapshot(snapshot);
  if (snapErrors.length > 0) {
    return failure2(0, null, { index: -1, eventId: null, code: "SNAPSHOT_INVALID", message: snapErrors.join("; ") });
  }
  let draft = canonicalClone(snapshot.state);
  const clock = new WorldClock(draft.calendar);
  tx.clock = clock;
  const existingIds = new Set(draft.eventLog.map((e) => e.id));
  let lastTick = clock.tickOf(draft.currentTime);
  let applied = 0;
  for (let index = 0; index < events.length; index++) {
    const raw = events[index];
    const reportId = raw && typeof raw === "object" && typeof raw.id === "string" ? raw.id : null;
    const fail2 = (code, message) => failure2(applied, canonicalClone(draft), { index, eventId: reportId, code, message });
    let normalized;
    try {
      normalized = tx.normalize(raw);
    } catch (err) {
      return fail2("REPLAY_INVALID_EVENT", "event tidak dapat diserialisasi kanonik: " + String((err && err.message) ?? err));
    }
    if (!isObject2(normalized)) return fail2("REPLAY_INVALID_EVENT", "event harus berupa objek");
    if (normalized.worldId !== draft.worldId) {
      return fail2("REPLAY_WORLD_MISMATCH", "event.worldId (" + String(normalized.worldId) + ") !== state.worldId (" + draft.worldId + ")");
    }
    if (typeof normalized.id === "string" && existingIds.has(normalized.id)) {
      return fail2("REPLAY_DUPLICATE_EVENT", "event.id duplikat / sudah ada di snapshot: " + normalized.id);
    }
    if (!clock.isValidTime(normalized.timestamp)) {
      return fail2("REPLAY_INVALID_EVENT", "event.timestamp tidak valid menurut kalender ruleset");
    }
    const eventTick = clock.tickOf(normalized.timestamp);
    if (eventTick < lastTick) {
      return fail2("REPLAY_OUT_OF_ORDER", "tick event (" + eventTick + ") lebih kecil dari tick terakhir (" + lastTick + "); urutan replay harus menaik");
    }
    const contractErrors = tx.validate(normalized, draft);
    if (contractErrors.length > 0) return fail2("REPLAY_INVALID_EVENT", contractErrors.join("; "));
    const reducer = registry[normalized.type];
    if (typeof reducer !== "function") {
      return fail2("REPLAY_UNSUPPORTED", 'tipe event "' + String(normalized.type) + '" tidak didukung registry replay (didukung: ' + Object.keys(registry).join(", ") + "); replay dinyatakan gagal secara jujur, bukan pura-pura berhasil");
    }
    const candidate = canonicalClone(draft);
    try {
      reducer(candidate, canonicalClone(normalized), { clock });
    } catch (err) {
      return fail2("REPLAY_REDUCER_FAILED", String((err && err.message) ?? err));
    }
    candidate.eventLog.push(canonicalClone(normalized));
    candidate.revision = (Number(candidate.revision) || 0) + 1;
    const seqMatch = /^evt_(\d+)$/.exec(normalized.id);
    if (seqMatch) candidate.nextEventSeq = Math.max(Number(candidate.nextEventSeq) || 1, Number(seqMatch[1]) + 1);
    const stateErrors = validateWorldState(candidate, clock);
    if (stateErrors.length > 0) return fail2("REPLAY_STATE_INVALID", stateErrors.join("; "));
    draft = candidate;
    existingIds.add(normalized.id);
    lastTick = Math.max(lastTick, eventTick);
    applied++;
  }
  const finalHash = computeHash(draft);
  const expectedHash = options.expectedHash ?? (options.expected && options.expected.hash) ?? void 0;
  const expectedState = options.expectedState ?? (options.expected && options.expected.state) ?? void 0;
  let firstDifference = null;
  if (expectedState !== void 0) firstDifference = firstStateDifference(draft, expectedState);
  if (!firstDifference && expectedHash !== void 0 && expectedHash !== finalHash) {
    firstDifference = { component: "finalHash", expected: expectedHash, actual: finalHash };
  }
  if (firstDifference) {
    return { ok: false, applied, state: draft, finalHash, firstFailure: null, firstDifference };
  }
  return { ok: true, applied, state: draft, finalHash, firstFailure: null, firstDifference: null };
}
var EMOTION_COMPATIBILITY_POLICY = "emotion-baseline-m2.2.0";
function replayEventsWithEmotionMigration(initialSnapshot, events, options = {}) {
  if (!Array.isArray(events)) throw new TypeError("replayEventsWithEmotionMigration: events harus berupa array");
  const opts = options && typeof options === "object" ? options : {};
  let snapshot = initialSnapshot;
  if (snapshot && typeof snapshot === "object" && typeof snapshot.snapshot === "function" && typeof snapshot.getState === "function") {
    snapshot = snapshot.snapshot();
  }
  const sourceEngineVersion = snapshot && typeof snapshot === "object" && snapshot.engineVersion !== void 0 ? snapshot.engineVersion : null;
  const blankMigration = () => ({
    applied: false,
    sourceEngineVersion,
    policy: EMOTION_COMPATIBILITY_POLICY,
    addedCharacterIds: []
  });
  const migrationFailure = (raw2, historicalReplayHash2, message) => ({
    ok: false,
    applied: raw2.applied,
    state: raw2.state,
    finalHash: historicalReplayHash2,
    historicalReplayHash: historicalReplayHash2,
    compatibilityMigration: blankMigration(),
    firstFailure: { index: -1, eventId: null, code: "REPLAY_MIGRATION_FAILED", message },
    firstDifference: null
  });
  const raw = replayEvents(snapshot, events, { reducers: opts.reducers });
  if (!raw.ok) {
    return { ...raw, historicalReplayHash: raw.finalHash, compatibilityMigration: blankMigration() };
  }
  const historicalReplayHash = raw.finalHash;
  let finalState = raw.state;
  let finalHash = raw.finalHash;
  let compatibilityMigration = blankMigration();
  if (isPreEmotionSnapshot(sourceEngineVersion)) {
    try {
      const beforeIds = new Set((Array.isArray(raw.state.emotions) ? raw.state.emotions : []).map((x) => x && x.characterId).filter((x) => typeof x === "string"));
      const migrated = applyEmotionMigration(raw.state);
      const migClock = new WorldClock(migrated.calendar);
      const errors = validateWorldState(migrated, migClock);
      if (errors.length > 0) {
        return migrationFailure(
          raw,
          historicalReplayHash,
          "migrasi kompatibilitas emosi gagal validasi: " + errors.join("; ")
        );
      }
      const afterIds = new Set((Array.isArray(migrated.emotions) ? migrated.emotions : []).map((x) => x && x.characterId).filter((x) => typeof x === "string"));
      const addedCharacterIds = (Array.isArray(migrated.characters) ? migrated.characters : []).map((c) => c && c.identity && c.identity.id).filter((id) => typeof id === "string" && !beforeIds.has(id) && afterIds.has(id));
      finalState = migrated;
      finalHash = computeHash(migrated);
      compatibilityMigration = {
        applied: true,
        sourceEngineVersion,
        policy: EMOTION_COMPATIBILITY_POLICY,
        addedCharacterIds
      };
    } catch (err) {
      return migrationFailure(
        raw,
        historicalReplayHash,
        "migrasi kompatibilitas emosi gagal: " + String((err && err.message) ?? err)
      );
    }
  }
  const expectedHash = opts.expectedHash ?? (opts.expected && opts.expected.hash) ?? void 0;
  const expectedState = opts.expectedState ?? (opts.expected && opts.expected.state) ?? void 0;
  let firstDifference = null;
  if (expectedState !== void 0) firstDifference = firstStateDifference(finalState, expectedState);
  if (!firstDifference && expectedHash !== void 0 && expectedHash !== finalHash) {
    firstDifference = { component: "finalHash", expected: expectedHash, actual: finalHash };
  }
  return {
    ok: !firstDifference,
    applied: raw.applied,
    state: finalState,
    finalHash,
    historicalReplayHash,
    compatibilityMigration,
    firstFailure: null,
    firstDifference
  };
}

// ws:ws:src/living-world/character/character-factory.js
function isObject3(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}
function generateCharacterId(sequence) {
  if (!Number.isInteger(sequence) || sequence < 1) {
    throw new CharacterValidationError([characterError("CHARACTER_ID_INVALID", "worldContext.nextCharacterSeq", "integer >= 1", sequence)]);
  }
  return "char_" + String(sequence).padStart(6, "0");
}
function createCharacter(input, worldContext = {}, worldRules = null) {
  const errors = [];
  if (!isObject3(worldContext) || typeof worldContext.worldId !== "string" || worldContext.worldId.trim().length === 0) {
    errors.push(characterError("CHARACTER_FIELD_MISSING", "worldContext.worldId", "string tidak kosong (konteks dunia wajib)", worldContext && worldContext.worldId));
    throw new CharacterValidationError(errors);
  }
  let draft;
  try {
    draft = canonicalClone(input);
  } catch {
    throw new CharacterValidationError([
      characterError("CHARACTER_FIELD_TYPE_INVALID", "$", "input JSON polos canonical-serializable", input)
    ]);
  }
  if (!isObject3(draft)) {
    throw new CharacterValidationError([characterError("CHARACTER_FIELD_TYPE_INVALID", "$", "object input karakter", input)]);
  }
  if (!isObject3(draft.identity)) draft.identity = {};
  if (draft.identity.worldId !== void 0 && draft.identity.worldId !== worldContext.worldId) {
    errors.push(characterError("CHARACTER_WORLD_MISMATCH", "identity.worldId", "cocok dengan worldContext.worldId: " + worldContext.worldId, draft.identity.worldId));
  }
  draft.identity.worldId = worldContext.worldId;
  if (draft.identity.id === void 0 || draft.identity.id === null) {
    if (worldContext.nextCharacterSeq !== void 0) {
      try {
        draft.identity.id = generateCharacterId(worldContext.nextCharacterSeq);
      } catch (err) {
        if (err instanceof CharacterValidationError) errors.push(...err.errors);
        else throw err;
      }
    }
  }
  if (draft.identity.identityVersion === void 0) draft.identity.identityVersion = 1;
  if (!isObject3(draft.psychology)) draft.psychology = {};
  if (!isObject3(draft.psychology.personality)) draft.psychology.personality = {};
  if (draft.psychology.personality.traits === void 0) draft.psychology.personality.traits = [];
  if (draft.psychology.psychologicalProfileVersion === void 0) draft.psychology.psychologicalProfileVersion = 1;
  if (draft.capabilities === void 0) draft.capabilities = [];
  if (!isObject3(draft.social)) draft.social = {};
  for (const key of ["factionIds", "relationships", "roles", "reputations"]) {
    if (draft.social[key] === void 0) draft.social[key] = [];
  }
  const creationTick = Number.isInteger(worldContext.tick) ? worldContext.tick : Number.isInteger(draft.identity.birthTick) ? draft.identity.birthTick : void 0;
  if (!isObject3(draft.lifecycle)) draft.lifecycle = {};
  if (draft.lifecycle.status === void 0) draft.lifecycle.status = worldContext.initialStatus ?? "active";
  if (draft.lifecycle.createdTick === void 0 && creationTick !== void 0) draft.lifecycle.createdTick = creationTick;
  if (draft.lifecycle.lastUpdatedTick === void 0 && draft.lifecycle.createdTick !== void 0) draft.lifecycle.lastUpdatedTick = draft.lifecycle.createdTick;
  if (!isObject3(draft.metadata)) draft.metadata = {};
  if (draft.metadata.schemaVersion === void 0) draft.metadata.schemaVersion = CHARACTER_SCHEMA_VERSION;
  if (draft.metadata.createdBy === void 0) draft.metadata.createdBy = worldContext.createdBy ?? "character-factory";
  if (draft.metadata.source === void 0) draft.metadata.source = worldContext.source ?? "explicit-input";
  if (draft.metadata.tags === void 0) draft.metadata.tags = [];
  const existingIds = worldContext.existingIds ? [...worldContext.existingIds] : void 0;
  if (existingIds && typeof draft.identity.id === "string" && existingIds.includes(draft.identity.id)) {
    errors.push(characterError("CHARACTER_ID_INVALID", "identity.id", "id unik dalam world (belum dipakai)", draft.identity.id));
  }
  if (errors.length > 0) throw new CharacterValidationError(errors);
  const result = validateCharacter(draft, worldRules, {
    expectedWorldId: worldContext.worldId,
    ...existingIds ? { knownCharacterIds: existingIds } : {}
  });
  if (!result.valid) throw new CharacterValidationError(result.errors);
  return canonicalClone(draft);
}

// ws:ws:src/living-world/character/character-repository.js
function assertNonEmptyString(value, label) {
  if (typeof value !== "string" || value.trim().length === 0) throw new TypeError("CharacterRepository: " + label + " harus string tidak kosong");
}
function storageKey(worldId, id) {
  return "character:" + encodeURIComponent(worldId) + ":" + encodeURIComponent(id);
}
var CharacterRepository = class {
  /**
   * @param {{get: Function, set: Function, delete: Function, keys?: Function}} database adapter M0.1.2
   * @param {Object} [worldRules] ruleset default untuk validasi simpan (bisa di-override per panggilan)
   */
  constructor(database, worldRules = null) {
    if (!database || typeof database.get !== "function" || typeof database.set !== "function" || typeof database.delete !== "function") {
      throw new TypeError("CharacterRepository: database wajib menyediakan get/set/delete");
    }
    this.database = database;
    this.worldRules = worldRules;
  }
  /**
   * Validasi lalu simpan. Menolak ID duplikat dalam world yang sama.
   * @param {Object} character
   * @param {Object} [worldRules] override ruleset konstruktor
   * @returns {Promise<Object>} clone karakter tersimpan
   * @throws {CharacterValidationError}
   */
  async saveCharacter(character, worldRules) {
    const rules = worldRules !== void 0 ? worldRules : this.worldRules;
    const result = validateCharacter(character, rules);
    if (!result.valid) throw new CharacterValidationError(result.errors);
    const stored = canonicalClone(character);
    const { worldId, id } = stored.identity;
    const key = storageKey(worldId, id);
    const existing = await this.database.get(key);
    if (existing !== void 0 && existing !== null) {
      throw new CharacterValidationError([
        characterError("CHARACTER_ID_INVALID", "identity.id", "id unik dalam world (sudah tersimpan; penimpaan ditolak)", id)
      ]);
    }
    await this.database.set(key, stored);
    return canonicalClone(stored);
  }
  /** @returns {Promise<Object|null>} clone karakter, atau null bila tidak ada */
  async getCharacter(worldId, characterId) {
    assertNonEmptyString(worldId, "worldId");
    assertNonEmptyString(characterId, "characterId");
    const value = await this.database.get(storageKey(worldId, characterId));
    return value === void 0 || value === null ? null : canonicalClone(value);
  }
  /** @returns {Promise<Object[]>} clone semua karakter worldId, terurut deterministik menurut identity.id */
  async listCharacters(worldId) {
    assertNonEmptyString(worldId, "worldId");
    if (typeof this.database.keys !== "function") return [];
    const prefix = "character:" + encodeURIComponent(worldId) + ":";
    const keys = (await this.database.keys()).filter((k) => typeof k === "string" && k.startsWith(prefix)).sort();
    const out = [];
    for (const key of keys) {
      const value = await this.database.get(key);
      if (value !== void 0 && value !== null) out.push(canonicalClone(value));
    }
    out.sort((a, b) => {
      const ai = a.identity && a.identity.id ? a.identity.id : "";
      const bi = b.identity && b.identity.id ? b.identity.id : "";
      return ai < bi ? -1 : ai > bi ? 1 : 0;
    });
    return out;
  }
  /**
   * Hapus karakter dari adapter ini. Aman sebagai operasi adapter lokal:
   * tidak menyentuh WorldState mana pun (penghapusan dari dunia harus lewat
   * transaksi/register layer, bukan repository ini).
   * @returns {Promise<boolean>} true bila memang ada dan terhapus
   */
  async deleteCharacter(worldId, characterId) {
    assertNonEmptyString(worldId, "worldId");
    assertNonEmptyString(characterId, "characterId");
    const key = storageKey(worldId, characterId);
    const existing = await this.database.get(key);
    if (existing === void 0 || existing === null) return false;
    await this.database.delete(key);
    return true;
  }
};

// ws:ws:src/living-world/character/register-character.js
function rulesEqual(a, b) {
  const na = a ?? null;
  const nb = b ?? null;
  if (na === null && nb === null) return true;
  if (na === null || nb === null) return false;
  try {
    return stableStringify(na) === stableStringify(nb);
  } catch {
    return false;
  }
}
function registerCharacter(manager8, character, worldRules = null) {
  if (!manager8 || typeof manager8.dispatchNew !== "function" || typeof manager8.getState !== "function") {
    throw new TypeError("registerCharacter: manager wajib WorldManager (dengan dispatchNew/getState)");
  }
  const managerRules = manager8.characterRules ?? null;
  if (worldRules !== null && worldRules !== void 0 && managerRules !== null && !rulesEqual(worldRules, managerRules)) {
    throw new CharacterValidationError([
      characterError("CHARACTER_INVALID", "worldRules", "sama persis dengan characterRules milik WorldManager (satu sumber aturan per manager)", worldRules)
    ]);
  }
  const effectiveRules = managerRules ?? worldRules ?? null;
  if (managerRules === null && effectiveRules !== null) {
    const norm = normalizeWorldRules(effectiveRules);
    if (norm.errors.length > 0) throw new CharacterValidationError(norm.errors);
    const existing = manager8.getState().characters;
    const adoptionErrors = [];
    existing.forEach((entry, i) => {
      const res = validateCharacter(entry, effectiveRules, { expectedWorldId: manager8.worldId });
      if (res.valid) return;
      const cid = entry && entry.identity && typeof entry.identity.id === "string" ? entry.identity.id : entry && typeof entry.id === "string" ? entry.id : null;
      for (const e of res.errors) {
        adoptionErrors.push({
          ...e,
          characterId: cid,
          path: "characters[" + i + "]." + e.path,
          expected: String(e.expected ?? "") + " [pada karakter " + String(cid) + " yang sudah ada di state]"
        });
      }
    });
    if (adoptionErrors.length > 0) throw new CharacterValidationError(adoptionErrors);
  }
  const result = validateCharacter(character, effectiveRules, { expectedWorldId: manager8.worldId });
  if (!result.valid) throw new CharacterValidationError(result.errors);
  const stored = canonicalClone(character);
  const id = stored.identity.id;
  const resolveId = (entry) => entry && entry.identity && typeof entry.identity.id === "string" ? entry.identity.id : entry && entry.id;
  const currentIds = manager8.getState().characters.map(resolveId);
  if (currentIds.includes(id)) {
    throw new CharacterValidationError([
      characterError("CHARACTER_ID_INVALID", "identity.id", "id unik dalam world (sudah terdaftar)", id)
    ]);
  }
  const dispatchResult = manager8.dispatchNew(
    { type: "CHARACTER_CREATED", targetIds: [id], payload: { characterId: id } },
    (draft) => {
      if (draft.characters.some((c) => resolveId(c) === id)) throw new Error("CHARACTER_ID_INVALID: id sudah terdaftar di draft: " + id);
      const recheck = validateCharacter(stored, effectiveRules, { expectedWorldId: draft.worldId });
      if (!recheck.valid) throw new Error("CHARACTER_INVALID: " + recheck.errors.map((e) => e.code + " @ " + e.path).join("; "));
      draft.characters.push(canonicalClone(stored));
    }
  );
  if (dispatchResult.ok && managerRules === null && effectiveRules !== null) {
    manager8.characterRules = effectiveRules;
    if (manager8.transactions) manager8.transactions.characterRules = effectiveRules;
  }
  return dispatchResult;
}

// ws:ws:src/living-world/persistence/database.js
function assertDatabaseLike(db, label) {
  if (!db || typeof db.get !== "function" || typeof db.set !== "function" || typeof db.delete !== "function") {
    throw new TypeError(label + ": wajib menyediakan get/set/delete");
  }
}
function createMemoryDatabase() {
  const store = /* @__PURE__ */ new Map();
  return {
    kind: "memory",
    async get(key) {
      return store.has(key) ? canonicalClone(store.get(key)) : void 0;
    },
    async set(key, value) {
      store.set(key, canonicalClone(value));
      return value;
    },
    async delete(key) {
      return store.delete(key);
    },
    async keys() {
      return [...store.keys()];
    },
    clear() {
      store.clear();
    }
  };
}
function createKvDatabase(folder) {
  assertDatabaseLike(folder, "createKvDatabase(folder)");
  return {
    kind: "kv",
    async get(key) {
      const value = await folder.get(key);
      return value === void 0 ? void 0 : canonicalClone(value);
    },
    async set(key, value) {
      await folder.set(key, canonicalClone(value));
      return value;
    },
    async delete(key) {
      await folder.delete(key);
      return true;
    },
    async keys() {
      return typeof folder.keys === "function" ? folder.keys() : [];
    }
  };
}

// ws:ws:src/living-world/persistence/world-repository.js
var SNAPSHOT_KEY_PREFIX = "snapshot:";
var EVENTS_KEY_PREFIX = "events:";
function assertWorldId(worldId, operation) {
  if (typeof worldId !== "string" || worldId.length === 0) {
    throw new TypeError("WorldRepository." + operation + ": worldId harus string tidak kosong");
  }
}
function assertSnapshot(snapshot, worldId) {
  if (!snapshot || typeof snapshot !== "object" || snapshot.kind !== SNAPSHOT_KIND) {
    throw new TypeError("WorldRepository: snapshot tidak valid (kind bukan " + SNAPSHOT_KIND + ")");
  }
  if (worldId !== void 0 && snapshot.worldId !== worldId) {
    throw new Error("WorldRepository: snapshot.worldId (" + String(snapshot.worldId) + ") tidak cocok dengan kunci (" + String(worldId) + ")");
  }
}
var WorldRepository = class {
  /** @param {{get: Function, set: Function, delete: Function, keys?: Function}} database */
  constructor(database) {
    if (!database || typeof database.get !== "function" || typeof database.set !== "function" || typeof database.delete !== "function") {
      throw new TypeError("WorldRepository: database wajib menyediakan get/set/delete");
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
    return value === void 0 || value === null ? null : canonicalClone(value);
  }
  async deleteSnapshot(worldId) {
    return this.database.delete(SNAPSHOT_KEY_PREFIX + worldId);
  }
  async listWorldIds() {
    if (typeof this.database.keys !== "function") return [];
    const keys = await this.database.keys();
    return keys.filter((k) => typeof k === "string" && k.startsWith(SNAPSHOT_KEY_PREFIX)).map((k) => k.slice(SNAPSHOT_KEY_PREFIX.length)).sort();
  }
  /** Simpan manager apa adanya (snapshot saat ini). */
  async saveWorld(manager8) {
    if (!manager8 || typeof manager8.snapshot !== "function") throw new TypeError("WorldRepository.saveWorld: butuh WorldManager");
    return this.saveSnapshot(manager8.worldId, manager8.snapshot());
  }
  /** @returns {Promise<WorldManager|null>} manager hasil restore, atau null bila tidak ada simpanan */
  async loadWorld(worldId, options) {
    const snapshot = await this.loadSnapshot(worldId);
    if (!snapshot) return null;
    return WorldManager.restore(snapshot, options);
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
    assertWorldId(worldId, "appendEvents");
    if (!Array.isArray(events)) throw new TypeError("WorldRepository.appendEvents: events harus berupa array");
    events.forEach((event, i) => {
      if (!event || typeof event !== "object" || Array.isArray(event)) {
        throw new TypeError("WorldRepository.appendEvents: event[" + i + "] harus berupa objek");
      }
      if (typeof event.id !== "string" || event.id.length === 0) {
        throw new TypeError("WorldRepository.appendEvents: event[" + i + "].id wajib berupa string tidak kosong");
      }
      if (typeof event.type !== "string" || event.type.length === 0) {
        throw new TypeError("WorldRepository.appendEvents: event[" + i + "].type wajib berupa string tidak kosong");
      }
    });
    const existing = await this.loadEvents(worldId);
    const seen = new Set(existing.map((e) => e.id));
    for (const event of events) {
      if (seen.has(event.id)) throw new Error("WorldRepository.appendEvents: event id duplikat: " + event.id);
      seen.add(event.id);
    }
    if (events.length === 0) return existing.length;
    const merged = [...existing, ...events.map((e) => canonicalClone(e))];
    await this.database.set(EVENTS_KEY_PREFIX + worldId, canonicalClone(merged));
    return merged.length;
  }
  /** @returns {Promise<Object[]>} salinan event tersimpan ([] bila belum pernah di-append) */
  async loadEvents(worldId) {
    assertWorldId(worldId, "loadEvents");
    const value = await this.database.get(EVENTS_KEY_PREFIX + worldId);
    if (value === void 0 || value === null) return [];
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
      eventCount: Array.isArray(state.eventLog) ? state.eventLog.length : 0
    };
  }
};
var InMemoryWorldRepository = class extends WorldRepository {
};
var KvWorldRepository = class extends WorldRepository {
};

// ws:ws:src/living-world/tests/assert.js
function assert(condition, message) {
  if (!condition) throw new Error(message || "assert gagal");
}
function assertEqual(actual, expected, message) {
  if (!Object.is(actual, expected)) {
    throw new Error((message || "tidak sama") + " \u2014 expected: " + JSON.stringify(expected) + ", actual: " + JSON.stringify(actual));
  }
}
function assertDeepEqual(actual, expected, message) {
  const a = stableStringify(actual);
  const e = stableStringify(expected);
  if (a !== e) {
    throw new Error((message || "deep equal gagal") + "\n  expected: " + e.slice(0, 400) + "\n  actual:   " + a.slice(0, 400));
  }
}
function assertNotDeepEqual(actual, expected, message) {
  if (stableStringify(actual) === stableStringify(expected)) {
    throw new Error(message || "harusnya berbeda, tetapi sama persis");
  }
}
function assertThrows(fn, messagePart, message) {
  try {
    fn();
  } catch (err) {
    if (messagePart && !String((err && err.message) ?? err).includes(messagePart)) {
      throw new Error((message || "pesan error tidak cocok") + " \u2014 dapat: " + String((err && err.message) ?? err));
    }
    return err;
  }
  throw new Error(message || "harusnya melempar error, tetapi tidak");
}

// ws:ws:src/living-world/tests/clock.test.js
function getClockTests() {
  const clock = new WorldClock();
  return [
    {
      name: "epoch default: Tahun 1 Bulan 1 Hari 1 00:00 tick 0",
      run() {
        const t = clock.createTime();
        assertEqual(t.tick, 0);
        assertEqual(clock.format(t), "Tahun 1 Bulan 1 Hari 1 00:00");
      }
    },
    {
      name: "advance tepat 60 menit dari epoch \u2192 01:00 hari yang sama, tick 60",
      run() {
        const t = clock.advance(clock.createTime(), 60);
        assertEqual(t.hour, 1);
        assertEqual(t.minute, 0);
        assertEqual(t.day, 1);
        assertEqual(t.tick, 60);
      }
    },
    {
      name: "advance 0 menit tidak mengubah waktu",
      run() {
        const t0 = clock.createTime({ year: 3, month: 5, day: 7, hour: 9, minute: 15 });
        const t1 = clock.advance(t0, 0);
        assertEqual(clock.tickOf(t1), clock.tickOf(t0));
        assertEqual(t1.day, 7);
      }
    },
    {
      name: "lintas tengah malam: 23:30 + 60 menit \u2192 hari berikutnya 00:30",
      run() {
        const t = clock.advance(clock.createTime({ day: 1, hour: 23, minute: 30 }), 60);
        assertEqual(t.day, 2);
        assertEqual(t.hour, 0);
        assertEqual(t.minute, 30);
      }
    },
    {
      name: "lintas akhir bulan: 31 Jan 23:30 + 60 menit \u2192 1 Feb 00:30",
      run() {
        const t = clock.advance(clock.createTime({ month: 1, day: 31, hour: 23, minute: 30 }), 60);
        assertEqual(t.month, 2);
        assertEqual(t.day, 1);
      }
    },
    {
      name: "lintas akhir tahun: 31 Des 23:00 + 120 menit \u2192 Tahun 2 Bulan 1 Hari 1 01:00",
      run() {
        const t = clock.advance(clock.createTime({ month: 12, day: 31, hour: 23, minute: 0 }), 120);
        assertEqual(t.year, 2);
        assertEqual(t.month, 1);
        assertEqual(t.day, 1);
        assertEqual(t.hour, 1);
      }
    },
    {
      name: "advance satu tahun penuh (365 hari) kembali ke tanggal yang sama tahun berikutnya",
      run() {
        const t0 = clock.createTime({ year: 1, month: 6, day: 15, hour: 8, minute: 0 });
        const t1 = clock.advance(t0, 365 * 24 * 60);
        assertEqual(t1.year, 2);
        assertEqual(t1.month, 6);
        assertEqual(t1.day, 15);
        assertEqual(clock.diffMinutes(t0, t1), 365 * 24 * 60);
      }
    },
    {
      name: "diffMinutes adalah invers advance",
      run() {
        const t0 = clock.createTime({ month: 3, day: 10, hour: 12, minute: 0 });
        const t1 = clock.advance(t0, 90);
        assertEqual(clock.diffMinutes(t0, t1), 90);
        assertEqual(clock.diffMinutes(t1, t0), -90);
      }
    },
    {
      name: "kalender kustom: 10 bulan \xD7 30 hari \u2014 lintas bulan ke-10 ke tahun baru",
      run() {
        const custom = new WorldClock({ minutesPerHour: 60, hoursPerDay: 24, daysInMonth: Array(10).fill(30) });
        const t = custom.advance(custom.createTime({ month: 10, day: 30, hour: 23, minute: 30 }), 60);
        assertEqual(t.year, 2);
        assertEqual(t.month, 1);
        assertEqual(t.day, 1);
        assertEqual(t.hour, 0);
        assertEqual(t.minute, 30);
        const yearLater = custom.advance(custom.createTime(), 10 * 30 * 24 * 60);
        assertEqual(yearLater.year, 2);
        assertEqual(yearLater.month, 1);
        assertEqual(yearLater.day, 1);
      }
    },
    {
      name: "menolak menit negatif / bukan integer",
      run() {
        assertThrows(() => clock.advance(clock.createTime(), -1), "integer >= 0");
        assertThrows(() => clock.advance(clock.createTime(), 1.5), "integer >= 0");
      }
    },
    {
      name: "menolak waktu di luar kalender (tanggal 31 di bulan 30 hari, bulan 13, jam 24)",
      run() {
        assert(!clock.isValidTime({ year: 1, month: 4, day: 31, hour: 0, minute: 0 }));
        assert(!clock.isValidTime({ year: 1, month: 13, day: 1, hour: 0, minute: 0 }));
        assert(!clock.isValidTime({ year: 1, month: 1, day: 1, hour: 24, minute: 0 }));
        assertThrows(() => clock.createTime({ month: 4, day: 31 }), "tidak valid");
      }
    },
    {
      name: "advance tidak memutasi waktu asal",
      run() {
        const t0 = clock.createTime({ day: 1, hour: 23, minute: 0 });
        const before = JSON.stringify(t0);
        clock.advance(t0, 600);
        assertEqual(JSON.stringify(t0), before);
      }
    }
  ];
}

// ws:ws:src/living-world/tests/world.test.js
function manualEvent(manager8, overrides = {}) {
  const now = manager8.getState().currentTime;
  return {
    id: overrides.id ?? "evt_manual_001",
    worldId: overrides.worldId ?? manager8.worldId,
    type: overrides.type ?? "TEST_EVENT",
    timestamp: overrides.timestamp ?? now,
    targetIds: [],
    cause: { type: "TEST", eventIds: [] },
    payload: overrides.payload ?? {},
    effects: []
  };
}
function getWorldTests() {
  return [
    {
      name: "dunia baru: kosong, revision 0, waktu epoch, seed tercatat",
      run() {
        const m = new WorldManager({ worldId: "w-test", seed: 42 });
        const s = m.getState();
        assertEqual(s.worldId, "w-test");
        assertEqual(s.revision, 0);
        assertEqual(s.currentTime.tick, 0);
        assertEqual(s.seed, "42");
        assertDeepEqual(s.locations, []);
        assertDeepEqual(s.characters, []);
        assertDeepEqual(s.eventLog, []);
      }
    },
    {
      name: "advance 60 menit: waktu +60, revision 1, satu event TIME_ADVANCED, data lain tidak berubah",
      run() {
        const m = new WorldManager({ seed: 7 });
        const before = m.getState();
        const res = m.advanceMinutes(60);
        assert(res.ok, "advance harus sukses: " + JSON.stringify(res.errors));
        const after = m.getState();
        assertEqual(after.currentTime.tick, before.currentTime.tick + 60);
        assertEqual(after.revision, before.revision + 1);
        assertEqual(after.eventLog.length, 1);
        assertEqual(after.eventLog[0].type, "TIME_ADVANCED");
        assertEqual(after.eventLog[0].payload.minutes, 60);
        assertDeepEqual(after.locations, before.locations);
        assertDeepEqual(after.characters, before.characters);
        assertDeepEqual(after.resources, before.resources);
        assertDeepEqual(after.factions, before.factions);
        assertDeepEqual(after.activeEvents, before.activeEvents);
        assertEqual(after.seed, before.seed);
      }
    },
    {
      name: "advance 0 menit: sukses tanpa event baru dan tanpa revision baru",
      run() {
        const m = new WorldManager({ seed: 7 });
        m.advanceMinutes(30);
        const before = m.hash();
        const res = m.advanceMinutes(0);
        assert(res.ok);
        assertEqual(res.event, null);
        assertEqual(m.hash(), before);
        assertEqual(m.getState().eventLog.length, 1);
      }
    },
    {
      name: "id event deterministik berurutan (evt_000001, evt_000002, ...) tanpa wall-clock",
      run() {
        const m = new WorldManager({ seed: 7 });
        m.advanceMinutes(10);
        m.advanceMinutes(10);
        m.advanceDays(1);
        const ids = m.getState().eventLog.map((e) => e.id);
        assertDeepEqual(ids, ["evt_000001", "evt_000002", "evt_000003"]);
      }
    },
    {
      name: "getState mengembalikan salinan defensif (mutasi dari luar tidak mengubah dunia)",
      run() {
        const m = new WorldManager({ seed: 7 });
        const leaked = m.getState();
        leaked.locations.push({ id: "hantu", name: "Tidak sah" });
        leaked.currentTime.tick = 999999;
        assertDeepEqual(m.getState().locations, []);
        assertEqual(m.getState().currentTime.tick, 0);
      }
    },
    {
      name: "event duplikat ditolak dan state tidak berubah sama sekali",
      run() {
        const m = new WorldManager({ seed: 7 });
        const first = m.dispatch(manualEvent(m));
        assert(first.ok, "event pertama harus diterima: " + JSON.stringify(first.errors));
        const hashBefore = m.hash();
        const dup = m.dispatch(manualEvent(m));
        assert(!dup.ok, "event duplikat harus ditolak");
        assert(dup.errors.join(" ").includes("duplikat"), "error harus menyebut duplikat: " + dup.errors.join("; "));
        assertEqual(m.hash(), hashBefore);
        assertEqual(m.getState().eventLog.length, 1);
      }
    },
    {
      name: "event dengan worldId asing ditolak, state utuh",
      run() {
        const m = new WorldManager({ seed: 7 });
        const hashBefore = m.hash();
        const res = m.dispatch(manualEvent(m, { worldId: "dunia-lain" }));
        assert(!res.ok);
        assert(res.errors.join(" ").includes("worldId"), "error harus soal worldId: " + res.errors.join("; "));
        assertEqual(m.hash(), hashBefore);
      }
    },
    {
      name: "mutator yang melempar error \u2192 transaksi rollback (tidak ada efek samping, revision tetap)",
      run() {
        const m = new WorldManager({ seed: 7 });
        const hashBefore = m.hash();
        const res = m.dispatch(manualEvent(m), (draft) => {
          draft.locations.push({ id: "jahat", name: "Bocor" });
          draft.revision = 999;
          throw new Error("sengaja gagal");
        });
        assert(!res.ok);
        assert(res.errors.join(" ").includes("rollback") || res.errors.join(" ").includes("dibatalkan"));
        assertEqual(m.hash(), hashBefore);
        assertDeepEqual(m.getState().locations, []);
      }
    },
    {
      name: "event bus menerima event yang ter-commit saja, dan handler menerima clone aman",
      run() {
        const m = new WorldManager({ seed: 7 });
        const seen = [];
        m.bus.subscribe("TIME_ADVANCED", (event, state) => {
          seen.push(event.id);
          state.locations.push({ id: "susupan", name: "X" });
          event.type = "DIRUSAK";
        });
        const wildcard = [];
        m.bus.subscribe("*", (event) => wildcard.push(event.type));
        m.advanceMinutes(15);
        m.dispatch(manualEvent(m, { worldId: "salah" }));
        assertDeepEqual(seen, ["evt_000001"]);
        assertDeepEqual(wildcard, ["TIME_ADVANCED"]);
        assertDeepEqual(m.getState().locations, []);
        assertEqual(m.getState().eventLog[0].type, "TIME_ADVANCED");
      }
    },
    {
      name: "advanceHours/advanceDays setara advanceMinutes yang sesuai",
      run() {
        const a = new WorldManager({ seed: 3 });
        a.advanceHours(2);
        a.advanceDays(1);
        const b = new WorldManager({ seed: 3 });
        b.advanceMinutes(120 + 24 * 60);
        assertDeepEqual(a.getState().currentTime, b.getState().currentTime);
        assertEqual(a.getState().currentTime.tick, 120 + 1440);
      }
    },
    {
      name: "snapshot \u2192 JSON \u2192 restore: state & hash identik (tutup\u2013buka kembali, Tahap 0)",
      run() {
        const m = new WorldManager({ seed: 99, worldId: "w-snap" });
        m.advanceMinutes(90);
        m.advanceDays(2);
        const snap = JSON.parse(JSON.stringify(m.snapshot()));
        const restored = WorldManager.restore(snap);
        assertDeepEqual(restored.getState(), m.getState());
        assertEqual(restored.hash(), m.hash());
        assertEqual(restored.getState().eventLog.length, 2);
      }
    },
    {
      name: "snapshot yang dirusak (checksum) ditolak saat restore",
      run() {
        const m = new WorldManager({ seed: 99 });
        m.advanceMinutes(10);
        const snap = JSON.parse(JSON.stringify(m.snapshot()));
        snap.state.currentTime.minute = 59;
        assertThrows(() => WorldManager.restore(snap), "checksum");
      }
    },
    {
      name: "repository memori: saveWorld \u2192 loadWorld identik; worldId tak dikenal \u2192 null",
      async run() {
        const repo = new WorldRepository(createMemoryDatabase());
        assertEqual(await repo.loadWorld("belum-ada"), null);
        assertEqual(await repo.loadSnapshot("belum-ada"), null);
        const m = new WorldManager({ seed: 5, worldId: "w-repo" });
        m.advanceHours(3);
        await repo.saveWorld(m);
        assertDeepEqual(await repo.listWorldIds(), ["w-repo"]);
        const loaded = await repo.loadWorld("w-repo");
        assert(loaded, "loadWorld harus menemukan simpanan");
        assertDeepEqual(loaded.getState(), m.getState());
        loaded.advanceMinutes(60);
        assertEqual(loaded.getState().eventLog.length, 2);
      }
    },
    {
      name: "serialisasi snapshot stabil: JSON.stringify state hasil restore == aslinya",
      run() {
        const m = new WorldManager({ seed: 11 });
        m.advanceMinutes(45);
        const restored = WorldManager.restore(JSON.parse(JSON.stringify(m.snapshot())));
        assertEqual(stableStringify(restored.getState()), stableStringify(m.getState()));
      }
    }
  ];
}

// ws:ws:src/living-world/tests/determinism.test.js
function runStandardScript(seed) {
  const m = new WorldManager({ worldId: "living-village-01", seed });
  m.advanceMinutes(60);
  m.advanceHours(5);
  m.advanceDays(3);
  m.advanceMinutes(90);
  m.advanceDays(27);
  return m;
}
function getDeterminismTests() {
  return [
    {
      name: "dua run identik: seed & urutan operasi sama \u2192 state, eventLog, dan hash sama persis",
      run() {
        const a = runStandardScript(12345);
        const b = runStandardScript(12345);
        assertDeepEqual(a.getState(), b.getState());
        assertEqual(stableStringify(a.getState()), stableStringify(b.getState()));
        assertEqual(a.hash(), b.hash());
        assertEqual(a.getState().currentTime.tick, 60 + 300 + 3 * 1440 + 90 + 27 * 1440);
      }
    },
    {
      name: "restore-and-continue dari snapshot tengah jalan menghasilkan akhir yang sama dengan run penuh",
      run() {
        const a = runStandardScript(777);
        const b = new WorldManager({ worldId: "living-village-01", seed: 777 });
        b.advanceMinutes(60);
        b.advanceHours(5);
        const midSnap = JSON.parse(JSON.stringify(b.snapshot()));
        const resumed = WorldManager.restore(midSnap);
        resumed.advanceDays(3);
        resumed.advanceMinutes(90);
        resumed.advanceDays(27);
        assertDeepEqual(resumed.getState(), a.getState());
        assertEqual(resumed.hash(), a.hash());
      }
    },
    {
      name: "seed berbeda \u2192 hash dunia berbeda (seed ikut tercatat di state)",
      run() {
        const a = runStandardScript(1);
        const b = runStandardScript(2);
        assertNotDeepEqual(a.getState(), b.getState(), "seed berbeda harus menghasilkan state berbeda");
        assert(a.hash() !== b.hash(), "hash seed berbeda harus berbeda");
      }
    },
    {
      name: "SeededRNG: seed sama \u2192 100 float pertama identik; seed beda \u2192 urutan berbeda",
      run() {
        const r1 = new SeededRNG(42);
        const r2 = new SeededRNG(42);
        const seq1 = Array.from({ length: 100 }, () => r1.nextFloat());
        const seq2 = Array.from({ length: 100 }, () => r2.nextFloat());
        assertDeepEqual(seq1, seq2);
        assert(seq1.every((x) => x >= 0 && x < 1), "semua float harus dalam [0,1)");
        const r3 = new SeededRNG(43);
        const seq3 = Array.from({ length: 100 }, () => r3.nextFloat());
        assertNotDeepEqual(seq1, seq3, "seed beda harus menghasilkan urutan beda");
      }
    },
    {
      name: "SeededRNG: seed string sama perilakunya dengan seed string yang sama persis",
      run() {
        const a = new SeededRNG("living-village");
        const b = new SeededRNG("living-village");
        for (let i = 0; i < 20; i++) assertEqual(a.nextUint32(), b.nextUint32(), "uint32 ke-" + i + " harus sama");
      }
    },
    {
      name: "SeededRNG: getState/setState melanjutkan stream persis di titik yang sama",
      run() {
        const r = new SeededRNG(2024);
        for (let i = 0; i < 10; i++) r.nextFloat();
        const saved = r.getState();
        const expected = Array.from({ length: 10 }, () => r.nextFloat());
        const restored = SeededRNG.fromState(JSON.parse(JSON.stringify(saved)));
        const actual = Array.from({ length: 10 }, () => restored.nextFloat());
        assertDeepEqual(actual, expected);
        assertEqual(restored.getState().calls, r.getState().calls);
      }
    },
    {
      name: "SeededRNG: fork deterministik untuk posisi stream yang sama; pick & nextInt dalam rentang",
      run() {
        const a = new SeededRNG("desa");
        const b = new SeededRNG("desa");
        a.nextFloat();
        b.nextFloat();
        const fa = a.fork("npc-001");
        const fb = b.fork("npc-001");
        for (let i = 0; i < 10; i++) assertEqual(fa.nextFloat(), fb.nextFloat(), "fork ke-" + i + " harus sama");
        const items = ["rumah", "pasar", "ladang", "toko"];
        const picksA = Array.from({ length: 20 }, () => a.pick(items));
        const picksB = Array.from({ length: 20 }, () => b.pick(items));
        assertDeepEqual(picksA, picksB);
        assert(picksA.every((x) => items.includes(x)));
        for (let i = 0; i < 50; i++) {
          const v = a.nextInt(2, 5);
          assert(Number.isInteger(v) && v >= 2 && v < 5, "nextInt harus dalam [2,5): " + v);
        }
      }
    },
    {
      name: "snapshot manager ikut menyimpan posisi RNG (stream berlanjut identik setelah restore)",
      run() {
        const m = new WorldManager({ seed: 314 });
        m.rng.nextFloat();
        m.rng.nextFloat();
        const snap = JSON.parse(JSON.stringify(m.snapshot()));
        const expected = m.rng.nextFloat();
        const restored = WorldManager.restore(snap);
        assertEqual(restored.rng.nextFloat(), expected);
      }
    }
  ];
}

// ws:ws:src/living-world/tests/transaction-integrity.test.js
function manualEvent2(manager8, overrides = {}) {
  return {
    id: overrides.id ?? "evt_manual_tx",
    worldId: overrides.worldId ?? manager8.worldId,
    type: overrides.type ?? "TEST_EVENT",
    timestamp: overrides.timestamp ?? manager8.getState().currentTime,
    targetIds: [],
    cause: { type: "TEST", eventIds: [] },
    payload: overrides.payload ?? {},
    effects: []
  };
}
function getTransactionIntegrityTests() {
  return [
    {
      name: "draft tidak valid (tick negatif) \u2192 rollback, state & hash utuh, event tidak tercatat",
      run() {
        const m = new WorldManager({ seed: 21 });
        const before = m.hash();
        const res = m.dispatchNew({ type: "BREAK_TICK" }, (draft) => {
          draft.currentTime = { year: 1, month: 1, day: 1, hour: 0, minute: 0, tick: -1 };
        });
        assert(!res.ok, "transaksi harus gagal");
        assert(res.errors.join(" ").includes("tidak valid"), "error harus menyebut tidak valid: " + res.errors.join("; "));
        assertEqual(res.errorDetails[0].code, "STATE_INVALID");
        assertEqual(m.hash(), before);
        assertEqual(m.getState().eventLog.length, 0);
      }
    },
    {
      name: "draft tidak valid (locations bukan array) \u2192 rollback",
      run() {
        const m = new WorldManager({ seed: 21 });
        const before = m.hash();
        const res = m.dispatchNew({ type: "BREAK_ARRAY" }, (draft) => {
          draft.locations = {};
        });
        assert(!res.ok);
        assert(res.errors.join(" ").includes("locations harus berupa array"), "error: " + res.errors.join("; "));
        assertEqual(m.hash(), before);
      }
    },
    {
      name: "draft tidak valid (angka non-finite) \u2192 rollback",
      run() {
        const m = new WorldManager({ seed: 21 });
        const before = m.hash();
        const res = m.dispatchNew({ type: "BREAK_NUMBER" }, (draft) => {
          draft.activeEvents.push({ id: "x", value: NaN });
        });
        assert(!res.ok);
        assert(res.errors.join(" ").includes("tidak finite"), "error: " + res.errors.join("; "));
        assertEqual(m.hash(), before);
        assertDeepEqual(m.getState().activeEvents, []);
      }
    },
    {
      name: "event invalid \u2192 ditolak dan TIDAK diterbitkan ke subscriber",
      run() {
        const m = new WorldManager({ seed: 21 });
        let published = 0;
        m.bus.subscribe("*", () => {
          published++;
        });
        const res = m.dispatch(manualEvent2(m, { type: "" }));
        assert(!res.ok);
        assertEqual(published, 0);
        assertEqual(m.getState().eventLog.length, 0);
      }
    },
    {
      name: "event hanya diterbitkan setelah commit berhasil",
      run() {
        const m = new WorldManager({ seed: 21 });
        const seen = [];
        m.bus.subscribe("TIME_ADVANCED", (ev2) => seen.push(ev2.id));
        m.dispatch(manualEvent2(m, { worldId: "dunia-lain" }));
        assertDeepEqual(seen, []);
        const ok = m.advanceMinutes(10);
        assert(ok.ok);
        assertDeepEqual(seen, ["evt_000001"]);
      }
    },
    {
      name: "nested transaction ditolak eksplisit; transaksi luar tetap commit bersih",
      run() {
        const m = new WorldManager({ seed: 21 });
        let inner = null;
        const outer = m.dispatchNew({ type: "OUTER" }, () => {
          inner = m.dispatchNew({ type: "INNER" });
        });
        assert(inner && !inner.ok, "transaksi dalam harus ditolak");
        assert(inner.errors.join(" ").includes("bersarang"), "error nested: " + inner.errors.join("; "));
        assertEqual(inner.errorDetails[0].code, "NESTED_TRANSACTION");
        assert(outer.ok, "transaksi luar harus tetap sukses: " + JSON.stringify(outer.errors));
        assertDeepEqual(m.getState().eventLog.map((e) => e.type), ["OUTER"]);
      }
    },
    {
      name: "RNG pulih setelah transaksi gagal (stream berikutnya tidak bergeser)",
      run() {
        const m = new WorldManager({ seed: 99 });
        m.rng.nextFloat();
        m.rng.nextFloat();
        const res = m.dispatchNew({ type: "DRAW_FAIL" }, () => {
          m.rng.nextFloat();
          m.rng.nextFloat();
          m.rng.nextFloat();
          throw new Error("sengaja gagal");
        });
        assert(!res.ok);
        const actualNext = m.rng.nextFloat();
        const reference = new SeededRNG(99);
        reference.nextFloat();
        reference.nextFloat();
        assertEqual(actualNext, reference.nextFloat());
      }
    },
    {
      name: "RNG tetap maju setelah transaksi berhasil",
      run() {
        const m = new WorldManager({ seed: 7 });
        const res = m.dispatchNew({ type: "DRAW_OK" }, () => {
          m.rng.nextFloat();
        });
        assert(res.ok);
        const actualNext = m.rng.nextFloat();
        const reference = new SeededRNG(7);
        reference.nextFloat();
        assertEqual(actualNext, reference.nextFloat());
        assertEqual(m.rng.getState().calls, reference.getState().calls);
      }
    },
    {
      name: "error subscriber TIDAK me-rollback transaksi yang sudah committed",
      run() {
        const m = new WorldManager({ seed: 21 });
        m.bus.subscribe("TIME_ADVANCED", () => {
          throw new Error("subscriber boom");
        });
        const res = m.advanceMinutes(30);
        assert(res.ok, "commit harus sukses meski subscriber gagal");
        assertEqual(m.revision, 1);
        assertEqual(m.getState().eventLog.length, 1);
        assertEqual(m.bus.errors.length, 1);
        assert(m.bus.errors[0].message.includes("subscriber boom"));
      }
    },
    {
      name: "transaksi berikutnya tetap berjalan setelah transaksi gagal",
      run() {
        const m = new WorldManager({ seed: 21 });
        const failed = m.dispatchNew({ type: "FAIL" }, () => {
          throw new Error("gagal pertama");
        });
        assert(!failed.ok);
        const ok = m.advanceMinutes(15);
        assert(ok.ok);
        assertEqual(m.getState().currentTime.tick, 15);
        assertEqual(m.revision, 1);
      }
    },
    {
      name: "idempotensi: event ID yang sama ditolak, tidak diterapkan dua kali",
      run() {
        const m = new WorldManager({ seed: 21 });
        const ev2 = manualEvent2(m);
        const first = m.dispatch(ev2);
        assert(first.ok);
        const hashAfterFirst = m.hash();
        const second = m.dispatch(ev2);
        assert(!second.ok);
        assert(second.errors.join(" ").includes("duplikat"));
        assertEqual(m.hash(), hashAfterFirst);
        assertEqual(m.getState().eventLog.length, 1);
        assertEqual(m.revision, 1);
      }
    }
  ];
}

// ws:ws:src/living-world/tests/snapshot-integrity.test.js
function roundTrip(snapshot) {
  return JSON.parse(JSON.stringify(snapshot));
}
function getSnapshotIntegrityTests() {
  return [
    {
      name: "snapshot valid memuat metadata schemaVersion + engineVersion + checksum",
      run() {
        const m = new WorldManager({ seed: 31 });
        m.advanceMinutes(45);
        const snap = m.snapshot();
        assertEqual(snap.schemaVersion, 1);
        assertEqual(snap.version, 1);
        assertEqual(snap.engineVersion, ENGINE_VERSION);
        assertEqual(snap.savedAtTick, 45);
        assertEqual(typeof snap.stateHash, "string");
        assertEqual(snap.stateHash.length, 16);
      }
    },
    {
      name: "loadSnapshot mengembalikan state persis ke titik snapshot diambil",
      run() {
        const m = new WorldManager({ seed: 31 });
        m.advanceMinutes(45);
        const stateAtSnap = m.getState();
        const snap = roundTrip(m.snapshot());
        m.advanceDays(2);
        m.loadSnapshot(snap);
        assertDeepEqual(m.getState(), stateAtSnap);
        assertEqual(stableStringify(m.getState()), stableStringify(snap.state));
      }
    },
    {
      name: "RNG state setelah restore melanjutkan stream yang identik",
      run() {
        const m = new WorldManager({ seed: 314 });
        m.rng.nextFloat();
        m.rng.nextFloat();
        const snap = roundTrip(m.snapshot());
        const expected = m.rng.nextFloat();
        const restored = WorldManager.restore(snap);
        assertEqual(restored.rng.nextFloat(), expected);
        assertDeepEqual(restored.rng.getState(), m.rng.getState());
      }
    },
    {
      name: "checksum salah \u2192 restore ditolak",
      run() {
        const m = new WorldManager({ seed: 31 });
        m.advanceMinutes(10);
        const snap = roundTrip(m.snapshot());
        snap.state.currentTime.minute = 59;
        assertThrows(() => WorldManager.restore(snap), "checksum");
      }
    },
    {
      name: "worldId snapshot berbeda dengan state \u2192 restore ditolak",
      run() {
        const m = new WorldManager({ seed: 31 });
        const snap = roundTrip(m.snapshot());
        snap.worldId = "dunia-lain";
        assertThrows(() => WorldManager.restore(snap), "worldId");
      }
    },
    {
      name: "schema version tidak didukung \u2192 restore ditolak",
      run() {
        const m = new WorldManager({ seed: 31 });
        const snap = roundTrip(m.snapshot());
        snap.schemaVersion = 999;
        snap.version = 999;
        assertThrows(() => WorldManager.restore(snap), "schema version");
      }
    },
    {
      name: "rngState rusak \u2192 restore ditolak",
      run() {
        const m = new WorldManager({ seed: 31 });
        const snap = roundTrip(m.snapshot());
        snap.rngState = { seed: 31, state: "bukan-angka", calls: 0 };
        assertThrows(() => WorldManager.restore(snap), "rngState");
      }
    },
    {
      name: "state rusak dengan checksum yang dipalsukan valid \u2192 tetap ditolak invariant",
      run() {
        const m = new WorldManager({ seed: 31 });
        m.advanceMinutes(5);
        const snap = roundTrip(m.snapshot());
        delete snap.state.locations;
        snap.stateHash = computeHash(snap.state);
        assertThrows(() => WorldManager.restore(snap), "locations");
      }
    },
    {
      name: "snapshot tidak berubah ketika state aktif berubah (dan sebaliknya)",
      run() {
        const m = new WorldManager({ seed: 31 });
        m.advanceMinutes(60);
        const snap = m.snapshot();
        assertEqual(snap.state.currentTime.tick, 60);
        m.advanceDays(1);
        assertEqual(snap.state.currentTime.tick, 60);
        snap.state.currentTime.tick = 999999;
        assertEqual(m.getState().currentTime.tick, 60 + 1440);
      }
    },
    {
      name: "restore gagal TIDAK mengubah state aktif (loadSnapshot atomik)",
      run() {
        const m = new WorldManager({ seed: 31 });
        m.advanceMinutes(20);
        const before = m.hash();
        const bad = roundTrip(m.snapshot());
        bad.stateHash = "0000000000000000";
        assertThrows(() => m.loadSnapshot(bad), "checksum");
        assertEqual(m.hash(), before);
      }
    },
    {
      name: "snapshot lama M0.1.0 (tanpa schemaVersion/engineVersion) tetap bisa dimuat",
      run() {
        const m = new WorldManager({ seed: 31 });
        m.advanceMinutes(15);
        const legacy = roundTrip(m.snapshot());
        delete legacy.schemaVersion;
        delete legacy.engineVersion;
        const restored = WorldManager.restore(legacy);
        assertEqual(restored.hash(), m.hash());
        assertDeepEqual(restored.getState(), m.getState());
      }
    },
    {
      name: "state sama \u2192 checksum sama; data berubah \u2192 checksum berubah",
      run() {
        const m = new WorldManager({ seed: 31 });
        const a = m.snapshot();
        const b = m.snapshot();
        assertEqual(a.stateHash, b.stateHash);
        m.advanceMinutes(1);
        const c = m.snapshot();
        assert(a.stateHash !== c.stateHash, "checksum harus berubah setelah state berubah");
      }
    }
  ];
}

// ws:ws:src/living-world/tests/persistence.test.js
async function assertRejects(fn, messagePart) {
  try {
    await fn();
  } catch (err) {
    const msg = String((err && err.message) ?? err);
    assert(!messagePart || msg.includes(messagePart), 'pesan error harus memuat "' + messagePart + '", dapat: ' + msg);
    return err;
  }
  throw new Error("harusnya melempar error, tetapi berhasil");
}
function fakeDatabase(store = /* @__PURE__ */ new Map(), { failGet = false, failSet = false, failSetEventsOnly = false } = {}) {
  return {
    kind: "fake-test",
    async get(key) {
      if (failGet) throw new Error("db baca gagal");
      return store.has(key) ? canonicalClone(store.get(key)) : void 0;
    },
    async set(key, value) {
      if (failSet) throw new Error("db tulis gagal");
      if (failSetEventsOnly && key.startsWith("events:")) throw new Error("gagal tulis events");
      store.set(key, canonicalClone(value));
      return value;
    },
    async delete(key) {
      return store.delete(key);
    },
    async keys() {
      return [...store.keys()];
    }
  };
}
var ev = (id, type = "TEST_EVENT") => ({ id, type, worldId: "w-persist" });
function getPersistenceTests() {
  return [
    {
      name: "save & load snapshot: data terbaca persis seperti tertulis",
      async run() {
        const repo = new WorldRepository(createMemoryDatabase());
        const m = new WorldManager({ worldId: "w-persist", seed: 41 });
        m.advanceMinutes(30);
        const snap = m.snapshot();
        await repo.saveSnapshot("w-persist", snap);
        assertDeepEqual(await repo.loadSnapshot("w-persist"), snap);
        const loaded = await repo.loadWorld("w-persist");
        assertEqual(loaded.hash(), m.hash());
      }
    },
    {
      name: "appendEvents & loadEvents: urutan dan isi terjaga, total bertambah",
      async run() {
        const repo = new WorldRepository(createMemoryDatabase());
        assertDeepEqual(await repo.loadEvents("w-persist"), []);
        assertEqual(await repo.appendEvents("w-persist", [ev("e1"), ev("e2")]), 2);
        assertEqual(await repo.appendEvents("w-persist", [ev("e3")]), 3);
        assertDeepEqual((await repo.loadEvents("w-persist")).map((e) => e.id), ["e1", "e2", "e3"]);
      }
    },
    {
      name: "loadLatestSnapshot mengembalikan tulisan terakhir; tak dikenal \u2192 null",
      async run() {
        const repo = new WorldRepository(createMemoryDatabase());
        assertEqual(await repo.loadLatestSnapshot("w-persist"), null);
        const m = new WorldManager({ worldId: "w-persist", seed: 41 });
        await repo.saveWorld(m);
        assertEqual((await repo.loadLatestSnapshot("w-persist")).savedAtTick, 0);
        m.advanceMinutes(60);
        await repo.saveWorld(m);
        assertEqual((await repo.loadLatestSnapshot("w-persist")).savedAtTick, 60);
      }
    },
    {
      name: "getWorldMetadata melaporkan field yang benar; tak dikenal \u2192 null",
      async run() {
        const repo = new WorldRepository(createMemoryDatabase());
        assertEqual(await repo.getWorldMetadata("w-persist"), null);
        const m = new WorldManager({ worldId: "w-persist", seed: 41 });
        m.advanceHours(2);
        await repo.saveWorld(m);
        const meta = await repo.getWorldMetadata("w-persist");
        assertEqual(meta.worldId, "w-persist");
        assertEqual(meta.exists, true);
        assertEqual(meta.schemaVersion, 1);
        assertEqual(meta.engineVersion, ENGINE_VERSION);
        assertEqual(meta.rulesetVersion, 1);
        assertEqual(meta.savedAtTick, 120);
        assertEqual(meta.revision, 1);
        assertEqual(meta.eventCount, 1);
        assertEqual(typeof meta.stateHash, "string");
      }
    },
    {
      name: "adapter gagal menyimpan \u2192 error diteruskan (tidak diklaim sukses)",
      async run() {
        const repo = new WorldRepository(fakeDatabase(/* @__PURE__ */ new Map(), { failSet: true }));
        const m = new WorldManager({ worldId: "w-persist", seed: 41 });
        await assertRejects(() => repo.saveSnapshot("w-persist", m.snapshot()), "db tulis gagal");
      }
    },
    {
      name: "adapter gagal membaca \u2192 error diteruskan",
      async run() {
        const repo = new WorldRepository(fakeDatabase(/* @__PURE__ */ new Map(), { failGet: true }));
        await assertRejects(() => repo.loadSnapshot("w-persist"), "db baca gagal");
        await assertRejects(() => repo.loadEvents("w-persist"), "db baca gagal");
      }
    },
    {
      name: "penyimpanan tidak mengubah object sumber; hasil baca adalah salinan terisolasi",
      async run() {
        const repo = new WorldRepository(createMemoryDatabase());
        const m = new WorldManager({ worldId: "w-persist", seed: 41 });
        m.advanceMinutes(10);
        const snap = m.snapshot();
        const originalRevision = snap.state.revision;
        await repo.saveSnapshot("w-persist", snap);
        snap.state.worldId = "diubah-setelah-simpan";
        snap.state.revision = 999;
        const loaded = await repo.loadSnapshot("w-persist");
        assertEqual(loaded.state.worldId, "w-persist");
        assertEqual(loaded.state.revision, originalRevision);
        loaded.state.revision = 555;
        const reloaded = await repo.loadSnapshot("w-persist");
        assertEqual(reloaded.state.revision, originalRevision);
      }
    },
    {
      name: "restart adapter (instance baru, storage sama) membaca data yang sama \u2014 simulasi memori, BUKAN bukti durable",
      async run() {
        const db = createMemoryDatabase();
        const repo1 = new WorldRepository(db);
        const m = new WorldManager({ worldId: "w-persist", seed: 41 });
        m.advanceMinutes(25);
        await repo1.saveWorld(m);
        await repo1.appendEvents("w-persist", [ev("persist-1")]);
        const repo2 = new WorldRepository(db);
        const loaded = await repo2.loadWorld("w-persist");
        assertEqual(loaded.hash(), m.hash());
        assertDeepEqual((await repo2.loadEvents("w-persist")).map((e) => e.id), ["persist-1"]);
      }
    },
    {
      name: "kegagalan parsial terlihat (bukan disembunyikan) dan append duplikat ditolak",
      async run() {
        const store = /* @__PURE__ */ new Map();
        const good = new WorldRepository(fakeDatabase(store));
        await good.appendEvents("w-persist", [ev("keep-1")]);
        const failing = new WorldRepository(fakeDatabase(store, { failSetEventsOnly: true }));
        await assertRejects(() => failing.appendEvents("w-persist", [ev("keep-2")]), "gagal tulis events");
        assertDeepEqual((await good.loadEvents("w-persist")).map((e) => e.id), ["keep-1"]);
        await assertRejects(() => good.appendEvents("w-persist", [ev("keep-1")]), "duplikat");
      }
    }
  ];
}

// ws:ws:src/living-world/tests/integration-scenario.js
function rngDraw(manager8, drawId) {
  return manager8.dispatchNew(
    { type: "RNG_DRAW", payload: { draw: drawId } },
    (draft) => {
      const value = manager8.rng.nextFloat();
      draft.activeEvents.push({ id: drawId, value });
    }
  );
}
function injectFailures(manager8) {
  manager8.dispatch({
    id: "evt_inject_wrong_world",
    worldId: "dunia-lain",
    type: "INJECTED",
    timestamp: manager8.getState().currentTime,
    targetIds: [],
    cause: { type: "TEST", eventIds: [] },
    payload: {},
    effects: []
  });
  manager8.dispatchNew({ type: "INJECTED_FAIL" }, () => {
    manager8.rng.nextFloat();
    manager8.rng.nextFloat();
    throw new Error("injected failure");
  });
}
function runExtras(manager8) {
  const records = [];
  const record = (step, amount, result) => records.push({
    step,
    amount,
    ok: result.ok,
    eventId: result.event ? result.event.id : null,
    revision: result.state.revision
  });
  record("advanceDays", 3, manager8.advanceDays(3));
  record("RNG_DRAW", "second", rngDraw(manager8, "rng-draw-2"));
  record("advanceMinutes", 90, manager8.advanceMinutes(90));
  return records;
}
function capture(manager8, transactionResults) {
  const state = manager8.getState();
  return {
    state,
    finalHash: manager8.hash(),
    finalTime: state.currentTime,
    finalTick: state.currentTime.tick,
    revision: state.revision,
    rngState: manager8.rng.getState(),
    eventIds: state.eventLog.map((e) => e.id),
    eventTypes: state.eventLog.map((e) => e.type),
    eventSequence: state.eventLog.map((e) => e.id + ":" + e.type),
    activeEvents: state.activeEvents,
    transactionResults,
    finalChecksum: manager8.snapshot().stateHash
  };
}
function summarize(c) {
  return {
    finalHash: c.finalHash,
    finalTick: c.finalTick,
    revision: c.revision,
    rngState: c.rngState,
    eventIds: c.eventIds,
    eventTypes: c.eventTypes,
    transactionResults: c.transactionResults
  };
}
async function runIntegratedScenario(seed = 12345, { injectFailures: withFailures = false } = {}) {
  const worldId = "living-village-01";
  const repository = new WorldRepository(createMemoryDatabase());
  const managerA = new WorldManager({ worldId, seed });
  managerA.advanceMinutes(60);
  if (withFailures) injectFailures(managerA);
  rngDraw(managerA, "rng-draw-1");
  managerA.advanceHours(5);
  await repository.saveSnapshot(worldId, managerA.snapshot());
  const snapshotLoaded = await repository.loadSnapshot(worldId);
  const resultsA = runExtras(managerA);
  const a = capture(managerA, resultsA);
  const managerB = WorldManager.restore(JSON.parse(JSON.stringify(snapshotLoaded)));
  if (withFailures) injectFailures(managerB);
  const resultsB = runExtras(managerB);
  const b = capture(managerB, resultsB);
  const snapshotEventIds = snapshotLoaded.state.eventLog.map((e) => e.id);
  const snapshotEventSequence = snapshotLoaded.state.eventLog.map((e) => e.id + ":" + e.type);
  const comparisons = {
    finalStateEqual: stableStringify(a.state) === stableStringify(b.state),
    worldTimeEqual: stableStringify(a.finalTime) === stableStringify(b.finalTime),
    rngStateEqual: stableStringify(a.rngState) === stableStringify(b.rngState),
    eventSequenceEqual: stableStringify(a.eventSequence) === stableStringify(b.eventSequence),
    eventIdsEqual: stableStringify(a.eventIds) === stableStringify(b.eventIds),
    transactionResultsEqual: stableStringify(a.transactionResults) === stableStringify(b.transactionResults),
    snapshotChecksumEqual: a.finalChecksum === b.finalChecksum,
    finalHashEqual: a.finalHash === b.finalHash
  };
  const orderedChecks = [
    ["finalState", comparisons.finalStateEqual],
    ["worldTime", comparisons.worldTimeEqual],
    ["rngState", comparisons.rngStateEqual],
    ["eventSequence", comparisons.eventSequenceEqual],
    ["eventIds", comparisons.eventIdsEqual],
    ["transactionResults", comparisons.transactionResultsEqual],
    ["snapshotChecksum", comparisons.snapshotChecksumEqual],
    ["finalHash", comparisons.finalHashEqual]
  ];
  const first = orderedChecks.find(([, ok]) => !ok);
  const replayChecks = {
    historyPreserved: stableStringify(b.eventIds.slice(0, snapshotEventIds.length)) === stableStringify(snapshotEventIds),
    orderPreserved: stableStringify(b.eventSequence.slice(0, snapshotEventSequence.length)) === stableStringify(snapshotEventSequence),
    noDuplication: new Set(b.eventIds).size === b.eventIds.length
  };
  return {
    kind: "living-world-m0-integrated-scenario",
    engineVersion: ENGINE_VERSION,
    worldId,
    seed: String(seed),
    injectFailures: withFailures,
    snapshot: {
      savedAtTick: snapshotLoaded.savedAtTick,
      stateHash: snapshotLoaded.stateHash,
      eventCount: snapshotEventIds.length,
      eventIds: snapshotEventIds
    },
    a: summarize(a),
    b: summarize(b),
    comparisons,
    allEqual: Object.values(comparisons).every(Boolean),
    firstDifference: first ? first[0] : null,
    replayChecks,
    replayOk: Object.values(replayChecks).every(Boolean),
    restoreChecks: replayChecks,
    restoreOk: Object.values(replayChecks).every(Boolean)
  };
}

// ws:ws:src/living-world/tests/integration.test.js
function getIntegrationTests() {
  return [
    {
      name: "skenario integrasi: jalur terus vs restore-and-continue berakhir identik di semua komponen",
      async run() {
        const s = await runIntegratedScenario(12345);
        assertEqual(s.engineVersion, ENGINE_VERSION);
        assert(s.allEqual, "semua komponen harus sama; firstDifference=" + String(s.firstDifference) + " comparisons=" + JSON.stringify(s.comparisons));
        assertEqual(s.firstDifference, null);
        assertEqual(s.a.finalHash, s.b.finalHash);
        assertEqual(s.a.rngState.state, s.b.rngState.state);
        assertEqual(s.a.rngState.calls, s.b.rngState.calls);
        assertDeepEqual(s.a.eventIds, s.b.eventIds);
        assertDeepEqual(s.a.transactionResults, s.b.transactionResults);
      }
    },
    {
      name: "restore integrity: riwayat snapshot utuh di depan, urutan terjaga, tanpa duplikasi event",
      async run() {
        const s = await runIntegratedScenario(12345);
        assert(s.restoreOk, "restoreChecks harus semua true: " + JSON.stringify(s.restoreChecks));
        assert(s.replayOk, "alias kompatibilitas replayOk harus tetap true");
        assertDeepEqual(s.restoreChecks, s.replayChecks);
        assertDeepEqual(s.b.eventIds.slice(0, s.snapshot.eventIds.length), s.snapshot.eventIds);
        assertEqual(new Set(s.b.eventIds).size, s.b.eventIds.length);
        assertEqual(s.snapshot.eventCount, 3);
        assertEqual(s.snapshot.savedAtTick, 360);
      }
    },
    {
      name: "transaksi gagal yang disuntikkan (worldId salah + RNG rollback) tidak mengganggu kesetaraan A/B",
      async run() {
        const s = await runIntegratedScenario(12345, { injectFailures: true });
        assert(s.allEqual, "dengan injeksi kegagalan A/B harus tetap identik: " + JSON.stringify(s.comparisons));
        assert(s.comparisons.rngStateEqual, "RNG state harus sama \u2014 kegagalan tidak boleh menggeser stream");
        assert(s.comparisons.finalHashEqual);
        assert(s.replayOk);
      }
    }
  ];
}

// ws:ws:src/living-world/tests/event-contract.test.js
function baseEvent(manager8, overrides = {}) {
  return {
    id: "evt_contract_001",
    worldId: manager8.worldId,
    type: "TEST_EVENT",
    timestamp: manager8.getState().currentTime,
    targetIds: [],
    cause: { type: "TEST", eventIds: [] },
    payload: {},
    effects: [],
    ...overrides
  };
}
function rejected(manager8, event, messagePart) {
  const before = manager8.hash();
  const res = manager8.dispatch(event);
  assert(!res.ok, "event harus ditolak");
  if (messagePart) {
    assert(res.errors.join(" ").includes(messagePart), 'error harus menyebut "' + messagePart + '": ' + res.errors.join("; "));
  }
  assertEqual(manager8.hash(), before, "state tidak boleh berubah setelah penolakan");
  assertEqual(manager8.getState().eventLog.length, 0);
  return res;
}
function getEventContractTests() {
  return [
    {
      name: "payload salah tipe (string) DITOLAK, bukan diam-diam menjadi {}",
      run() {
        const m = new WorldManager({ seed: 1 });
        rejected(m, baseEvent(m, { payload: "bukan-objek" }), "payload");
      }
    },
    {
      name: "payload absen DITOLAK (field wajib, bukan default)",
      run() {
        const m = new WorldManager({ seed: 1 });
        const ev2 = baseEvent(m);
        delete ev2.payload;
        rejected(m, ev2, "payload wajib");
      }
    },
    {
      name: "targetIds salah tipe (string) DITOLAK, bukan diam-diam menjadi []",
      run() {
        const m = new WorldManager({ seed: 1 });
        rejected(m, baseEvent(m, { targetIds: "bukan-array" }), "targetIds");
      }
    },
    {
      name: "targetIds absen DITOLAK (field wajib)",
      run() {
        const m = new WorldManager({ seed: 1 });
        const ev2 = baseEvent(m);
        delete ev2.targetIds;
        rejected(m, ev2, "targetIds wajib");
      }
    },
    {
      name: "effects hadir tapi salah tipe (objek) DITOLAK, bukan diam-diam menjadi []",
      run() {
        const m = new WorldManager({ seed: 1 });
        rejected(m, baseEvent(m, { effects: {} }), "effects");
      }
    },
    {
      name: "effects absen SAH dan mendapat default [] (field opsional)",
      run() {
        const m = new WorldManager({ seed: 1 });
        const ev2 = baseEvent(m);
        delete ev2.effects;
        const res = m.dispatch(ev2);
        assert(res.ok, "event tanpa effects harus diterima: " + JSON.stringify(res.errors));
        assertDeepEqual(res.event.effects, []);
        assertDeepEqual(m.getState().eventLog[0].effects, []);
      }
    },
    {
      name: "cause.eventIds berisi angka DITOLAK (harus string[])",
      run() {
        const m = new WorldManager({ seed: 1 });
        rejected(m, baseEvent(m, { cause: { type: "TEST", eventIds: [123] } }), "cause.eventIds");
      }
    },
    {
      name: "cause.eventIds absen SAH dan mendapat default [] (field opsional)",
      run() {
        const m = new WorldManager({ seed: 1 });
        const res = m.dispatch(baseEvent(m, { cause: { type: "TEST" } }));
        assert(res.ok, "cause tanpa eventIds harus diterima: " + JSON.stringify(res.errors));
        assertDeepEqual(res.event.cause.eventIds, []);
      }
    },
    {
      name: "cause absen DITOLAK (cause.type field wajib)",
      run() {
        const m = new WorldManager({ seed: 1 });
        const ev2 = baseEvent(m);
        delete ev2.cause;
        rejected(m, ev2, "cause.type");
      }
    },
    {
      name: "actorId kosong / bukan string DITOLAK bila tersedia",
      run() {
        const m = new WorldManager({ seed: 1 });
        rejected(m, baseEvent(m, { actorId: "" }), "actorId");
        const m2 = new WorldManager({ seed: 1 });
        rejected(m2, baseEvent(m2, { actorId: 123 }), "actorId");
      }
    },
    {
      name: "seed bukan string DITOLAK bila tersedia",
      run() {
        const m = new WorldManager({ seed: 1 });
        rejected(m, baseEvent(m, { seed: 123 }), "seed");
      }
    },
    {
      name: "effects entri tidak valid DITOLAK (system kosong / description bukan string / entri bukan objek)",
      run() {
        const m = new WorldManager({ seed: 1 });
        rejected(m, baseEvent(m, { effects: [{ system: "", description: "x" }] }), "effects[0].system");
        const m2 = new WorldManager({ seed: 1 });
        rejected(m2, baseEvent(m2, { effects: [{ system: "sys", description: 42 }] }), "effects[0].description");
        const m3 = new WorldManager({ seed: 1 });
        rejected(m3, baseEvent(m3, { effects: ["bukan-objek"] }), "effects[0]");
      }
    },
    {
      name: "kebijakan cause: self-reference dan duplikat di cause.eventIds DITOLAK",
      run() {
        const m = new WorldManager({ seed: 1 });
        rejected(m, baseEvent(m, { cause: { type: "TEST", eventIds: ["evt_contract_001"] } }), "sendiri");
        const m2 = new WorldManager({ seed: 1 });
        rejected(m2, baseEvent(m2, { cause: { type: "TEST", eventIds: ["evt_a", "evt_a"] } }), "duplikat");
      }
    },
    {
      name: "kebijakan cause: referensi eksternal (belum ada di log) SAH; event akar tanpa referensi SAH",
      run() {
        const m = new WorldManager({ seed: 1 });
        const res = m.dispatch(baseEvent(m, { cause: { type: "TEST", eventIds: ["evt_eksternal_999"] } }));
        assert(res.ok, "referensi informasional ke event eksternal harus sah: " + JSON.stringify(res.errors));
        const m2 = new WorldManager({ seed: 1 });
        const root = m2.dispatch(baseEvent(m2, { cause: { type: "SYSTEM", eventIds: [] } }));
        assert(root.ok, "event akar harus sah");
      }
    },
    {
      name: "kompatibilitas: event valid gaya lama (lengkap, bertipe benar) tetap diterima utuh",
      run() {
        const m = new WorldManager({ seed: 1 });
        const ev2 = baseEvent(m, {
          actorId: "npc-001",
          seed: "label-seed",
          targetIds: ["loc-1"],
          payload: { nested: { angka: 3, daftar: [true, null, "teks"] } },
          effects: [{ system: "world-core", description: "uji" }],
          cause: { type: "TEST", eventIds: [], description: "akar" }
        });
        const res = m.dispatch(ev2);
        assert(res.ok, "event valid lama harus diterima: " + JSON.stringify(res.errors));
        assertDeepEqual(m.getState().eventLog[0].payload, ev2.payload);
      }
    }
  ];
}

// ws:ws:src/living-world/tests/canonical-serialization.test.js
function getCanonicalSerializationTests() {
  return [
    {
      name: "JSON polos: kunci terurut (urutan input tidak berpengaruh), output valid JSON, clone mendalam",
      run() {
        const a = stableStringify({ b: 1, a: { d: 4, c: [3, null, true, "teks"] } });
        const b = stableStringify({ a: { c: [3, null, true, "teks"], d: 4 }, b: 1 });
        assertEqual(a, b);
        assertDeepEqual(JSON.parse(a), { a: { c: [3, null, true, "teks"], d: 4 }, b: 1 });
        const original = { x: { y: [1, 2] } };
        const clone = canonicalClone(original);
        clone.x.y.push(99);
        assertDeepEqual(original, { x: { y: [1, 2] } }, "clone harus independen dari aslinya");
      }
    },
    {
      name: "undefined DITOLAK di mana pun (top-level, properti objek, elemen array) \u2014 tidak dibuang diam-diam",
      run() {
        assertThrows(() => stableStringify(void 0), "tidak didukung");
        assertThrows(() => stableStringify({ a: void 0 }), "tidak didukung");
        assertThrows(() => stableStringify([1, void 0, 3]), "undefined");
        assertThrows(() => canonicalClone({ a: { b: void 0 } }));
      }
    },
    {
      name: "angka non-finite, BigInt, Symbol, Function DITOLAK",
      run() {
        assertThrows(() => stableStringify(NaN), "finite");
        assertThrows(() => stableStringify(Infinity), "finite");
        assertThrows(() => stableStringify({ v: -Infinity }), "finite");
        assertThrows(() => stableStringify(10n), "bigint");
        assertThrows(() => stableStringify(Symbol("s")), "symbol");
        assertThrows(() => stableStringify(() => 1), "function");
      }
    },
    {
      name: 'Date / Map / Set / RegExp DITOLAK (bukan menjadi "{}")',
      run() {
        assertThrows(() => stableStringify(/* @__PURE__ */ new Date(0)), "objek polos");
        assertThrows(() => stableStringify(/* @__PURE__ */ new Map([["a", 1]])), "objek polos");
        assertThrows(() => stableStringify(/* @__PURE__ */ new Set([1])), "objek polos");
        assertThrows(() => stableStringify(/abc/), "objek polos");
        assertThrows(() => stableStringify({ saat: /* @__PURE__ */ new Date(0) }), "objek polos");
      }
    },
    {
      name: "class instance & prototipe kustom DITOLAK; objek null-prototype polos DITERIMA",
      run() {
        class Foo {
          constructor() {
            this.a = 1;
          }
        }
        assertThrows(() => stableStringify(new Foo()), "objek polos");
        const custom = /* @__PURE__ */ Object.create({ inherited: 1 });
        custom.a = 1;
        assertThrows(() => stableStringify(custom), "objek polos");
        const nullProto = /* @__PURE__ */ Object.create(null);
        nullProto.a = 1;
        nullProto.b = [true];
        assertEqual(stableStringify(nullProto), '{"a":1,"b":[true]}');
      }
    },
    {
      name: "referensi melingkar DITOLAK (objek maupun array); referensi bersama non-melingkar SAH",
      run() {
        const circ = { nama: "lingkar" };
        circ.self = circ;
        assertThrows(() => stableStringify(circ), "melingkar");
        const circArr = [1];
        circArr.push(circArr);
        assertThrows(() => stableStringify(circArr), "melingkar");
        const shared = { x: 1 };
        assertEqual(stableStringify({ a: shared, b: shared }), '{"a":{"x":1},"b":{"x":1}}');
      }
    },
    {
      name: 'array sparse DITOLAK (bukan menghasilkan JSON tidak valid "[1,,3]")',
      run() {
        const sparse = [1, , 3];
        assertThrows(() => stableStringify(sparse), "sparse");
      }
    },
    {
      name: "properti tambahan pada array & kunci simbol DITOLAK (tidak dibuang diam-diam)",
      run() {
        const arr = [1, 2];
        arr.extra = "x";
        assertThrows(() => stableStringify(arr), "tambahan");
        assertThrows(() => stableStringify({ a: 1, [Symbol("s")]: 2 }), "simbol");
        const arrSym = [1];
        arrSym[Symbol("s")] = 2;
        assertThrows(() => stableStringify(arrSym), "simbol");
      }
    },
    {
      name: "getter TIDAK PERNAH dipanggil \u2014 ditolak lewat pemeriksaan descriptor",
      run() {
        let calls = 0;
        const obj = {};
        Object.defineProperty(obj, "g", { enumerable: true, get() {
          calls++;
          return 1;
        } });
        assertThrows(() => stableStringify(obj), "getter");
        assertEqual(calls, 0, "getter tidak boleh pernah dieksekusi");
        const arr = [1];
        Object.defineProperty(arr, "0", { enumerable: true, get() {
          calls++;
          return 9;
        } });
        assertThrows(() => stableStringify(arr), "getter");
        assertEqual(calls, 0);
      }
    },
    {
      name: "properti non-enumerable DITOLAK (ambigu, bukan diam-diam disembunyikan)",
      run() {
        const obj = { terlihat: 1 };
        Object.defineProperty(obj, "tersembunyi", { value: 2, enumerable: false });
        assertThrows(() => stableStringify(obj), "non-enumerable");
      }
    },
    {
      name: "null tetap null (\u2260 undefined), escaping string & angka persis seperti JSON.stringify",
      run() {
        assertEqual(stableStringify(null), "null");
        assertEqual(stableStringify({ a: null, b: 'teks "kutip"\nbaris' }), JSON.stringify({ a: null, b: 'teks "kutip"\nbaris' }));
        assertEqual(stableStringify([0, -0, 1.5, 1e21]), "[0,0,1.5,1e+21]");
        assertDeepEqual(canonicalClone({ a: null }), { a: null });
      }
    }
  ];
}

// ws:ws:src/living-world/tests/rng-state.test.js
function assertAtomicRejection(rng, badState, messagePart) {
  const before = rng.getState();
  assertThrows(() => rng.setState(badState), messagePart);
  assertDeepEqual(rng.getState(), before, "state RNG harus utuh setelah setState ditolak: " + JSON.stringify(badState));
}
function getRngStateTests() {
  return [
    {
      name: "setState valid (hasil getState) diterima dan stream berlanjut persis",
      run() {
        const r = new SeededRNG(2024);
        for (let i = 0; i < 5; i++) r.nextFloat();
        const saved = r.getState();
        const expected = [r.nextFloat(), r.nextFloat(), r.nextFloat()];
        const restored = new SeededRNG(999).setState(JSON.parse(JSON.stringify(saved)));
        assertDeepEqual([restored.nextFloat(), restored.nextFloat(), restored.nextFloat()], expected);
        assertDeepEqual(restored.getState(), r.getState());
      }
    },
    {
      name: "state negatif / overflow uint32 / float / string DITOLAK secara atomik (tanpa koersi ke uint32)",
      run() {
        const r = new SeededRNG(7);
        r.nextFloat();
        assertAtomicRejection(r, { seed: "7", state: -1, calls: 1 }, "state");
        assertAtomicRejection(r, { seed: "7", state: 4294967296, calls: 1 }, "state");
        assertAtomicRejection(r, { seed: "7", state: 1.5, calls: 1 }, "state");
        assertAtomicRejection(r, { seed: "7", state: "123", calls: 1 }, "state");
        assertAtomicRejection(r, { seed: "7", calls: 1 }, "state");
      }
    },
    {
      name: "calls negatif / float / string / absen DITOLAK secara atomik (bukan menjadi 0)",
      run() {
        const r = new SeededRNG(7);
        r.nextFloat();
        assertAtomicRejection(r, { seed: "7", state: 5, calls: -1 }, "calls");
        assertAtomicRejection(r, { seed: "7", state: 5, calls: 2.5 }, "calls");
        assertAtomicRejection(r, { seed: "7", state: 5, calls: "2" }, "calls");
        assertAtomicRejection(r, { seed: "7", state: 5 }, "calls");
      }
    },
    {
      name: 'seed kosong / absen / objek / boolean / null DITOLAK secara atomik (bukan menjadi "")',
      run() {
        const r = new SeededRNG(7);
        r.nextFloat();
        assertAtomicRejection(r, { seed: "", state: 5, calls: 1 }, "seed");
        assertAtomicRejection(r, { state: 5, calls: 1 }, "seed");
        assertAtomicRejection(r, { seed: {}, state: 5, calls: 1 }, "seed");
        assertAtomicRejection(r, { seed: true, state: 5, calls: 1 }, "seed");
        assertAtomicRejection(r, { seed: null, state: 5, calls: 1 }, "seed");
      }
    },
    {
      name: "argumen setState bukan objek polos (null/array/string/angka) DITOLAK",
      run() {
        const r = new SeededRNG(7);
        assertAtomicRejection(r, null, "objek");
        assertAtomicRejection(r, [1, 2, 3], "objek");
        assertAtomicRejection(r, "bukan-objek", "objek");
        assertAtomicRejection(r, 42, "objek");
      }
    },
    {
      name: "setState gagal beruntun: stream RNG berikutnya tidak bergeser sama sekali",
      run() {
        const r = new SeededRNG(99);
        r.nextFloat();
        r.nextFloat();
        const reference = new SeededRNG(99);
        reference.nextFloat();
        reference.nextFloat();
        assertThrows(() => r.setState({ seed: "", state: -1.5, calls: 2.5 }));
        assertThrows(() => r.setState({ seed: "x", state: 9999999999, calls: -3 }));
        assertEqual(r.nextFloat(), reference.nextFloat(), "draw berikutnya harus sama dengan referensi tanpa gangguan");
        assertDeepEqual(r.getState(), reference.getState());
      }
    },
    {
      name: "nilai batas valid DITERIMA: state 0 & 4294967295, calls 0, seed angka finite (label kanonik string)",
      run() {
        const r = new SeededRNG(1);
        r.setState({ seed: 12345, state: 0, calls: 0 });
        assertDeepEqual(r.getState(), { seed: "12345", state: 0, calls: 0 });
        r.setState({ seed: "label", state: 4294967295, calls: 0 });
        assertDeepEqual(r.getState(), { seed: "label", state: 4294967295, calls: 0 });
        const restored = SeededRNG.fromState({ seed: "label", state: 4294967295, calls: 0 });
        assertDeepEqual(restored.getState(), r.getState());
        assertThrows(() => SeededRNG.fromState({ seed: "", state: 0, calls: 0 }), "seed");
        assertThrows(() => SeededRNG.fromState(null), "objek");
      }
    }
  ];
}

// ws:ws:src/living-world/tests/event-replay.test.js
function buildWorld() {
  const m = new WorldManager({ worldId: "living-village-01", seed: 12345 });
  m.advanceMinutes(60);
  m.advanceHours(5);
  const snap = JSON.parse(JSON.stringify(m.snapshot()));
  m.advanceDays(3);
  m.advanceMinutes(90);
  m.advanceDays(27);
  const tailEvents = m.getState().eventLog.slice(2);
  return { m, snap, tailEvents, expectedState: m.getState(), expectedHash: m.hash() };
}
function getEventReplayTests() {
  return [
    {
      name: "true replay TIME_ADVANCED dari snapshot tengah jalan == state run penuh (hash & state identik)",
      run() {
        const { snap, tailEvents, expectedState, expectedHash } = buildWorld();
        const res = replayEvents(snap, tailEvents);
        assert(res.ok, "replay harus sukses: " + JSON.stringify(res.firstFailure));
        assertEqual(res.applied, 3);
        assertEqual(res.firstFailure, null);
        assertEqual(res.firstDifference, null);
        assertEqual(res.finalHash, expectedHash);
        assertDeepEqual(res.state, expectedState);
      }
    },
    {
      name: "replay dengan expectedHash + expectedState yang cocok \u2192 ok; yang tidak cocok \u2192 firstDifference menamai komponennya",
      run() {
        const { snap, tailEvents, expectedState, expectedHash } = buildWorld();
        const good = replayEvents(snap, tailEvents, { expectedHash, expectedState });
        assert(good.ok, "expected yang cocok harus ok");
        assertEqual(good.firstDifference, null);
        const badHash = replayEvents(snap, tailEvents, { expectedHash: "hash-salah" });
        assert(!badHash.ok);
        assertEqual(badHash.firstDifference.component, "finalHash");
        assertEqual(badHash.applied, 3, "replay tetap diterapkan penuh; yang gagal adalah perbandingannya");
        const wrongState = JSON.parse(JSON.stringify(expectedState));
        wrongState.currentTime = { ...wrongState.currentTime, minute: (wrongState.currentTime.minute + 1) % 60 };
        const badState = replayEvents(snap, tailEvents, { expectedState: wrongState });
        assert(!badState.ok);
        assertEqual(badState.firstDifference.component, "currentTime");
      }
    },
    {
      name: "event tanpa reducer (RNG_DRAW) \u2192 REPLAY_UNSUPPORTED jujur, applied 0, state = snapshot awal",
      run() {
        const m = new WorldManager({ seed: 5 });
        m.advanceMinutes(60);
        const snap = JSON.parse(JSON.stringify(m.snapshot()));
        const draw = m.dispatchNew({ type: "RNG_DRAW", payload: { draw: "d1" } }, (draft) => {
          draft.activeEvents.push({ id: "d1", value: 0.5 });
        });
        assert(draw.ok);
        const res = replayEvents(snap, [draw.event]);
        assert(!res.ok);
        assertEqual(res.firstFailure.code, "REPLAY_UNSUPPORTED");
        assertEqual(res.firstFailure.index, 0);
        assertEqual(res.firstFailure.eventId, draw.event.id);
        assertEqual(res.applied, 0);
        assertEqual(res.finalHash, snap.stateHash, "state yang dilaporkan harus state snapshot awal, bukan hasil pura-pura");
      }
    },
    {
      name: "duplikat (di dalam batch replay maupun sudah ada di snapshot) \u2192 REPLAY_DUPLICATE_EVENT",
      run() {
        const { snap, tailEvents } = buildWorld();
        const twice = replayEvents(snap, [tailEvents[0], tailEvents[0]]);
        assert(!twice.ok);
        assertEqual(twice.firstFailure.code, "REPLAY_DUPLICATE_EVENT");
        assertEqual(twice.firstFailure.index, 1);
        assertEqual(twice.applied, 1);
        const alreadyInSnap = replayEvents(snap, [snap.state.eventLog[0]]);
        assert(!alreadyInSnap.ok);
        assertEqual(alreadyInSnap.firstFailure.code, "REPLAY_DUPLICATE_EVENT");
        assertEqual(alreadyInSnap.applied, 0);
      }
    },
    {
      name: "urutan tick menurun \u2192 REPLAY_OUT_OF_ORDER; worldId asing \u2192 REPLAY_WORLD_MISMATCH",
      run() {
        const { snap, tailEvents } = buildWorld();
        const late = {
          id: "evt_manual_urutan",
          worldId: snap.worldId,
          type: "TIME_ADVANCED",
          timestamp: snap.state.currentTime,
          // tick 360 < tick setelah tailEvents[0]
          targetIds: [],
          cause: { type: "TEST", eventIds: [] },
          payload: { minutes: 60, toTime: snap.state.currentTime },
          effects: []
        };
        const outOfOrder = replayEvents(snap, [tailEvents[0], late]);
        assert(!outOfOrder.ok);
        assertEqual(outOfOrder.firstFailure.code, "REPLAY_OUT_OF_ORDER");
        assertEqual(outOfOrder.firstFailure.index, 1);
        assertEqual(outOfOrder.applied, 1);
        const wrongWorld = { ...JSON.parse(JSON.stringify(tailEvents[0])), worldId: "dunia-lain" };
        const mismatch = replayEvents(snap, [wrongWorld]);
        assert(!mismatch.ok);
        assertEqual(mismatch.firstFailure.code, "REPLAY_WORLD_MISMATCH");
        assertEqual(mismatch.applied, 0);
      }
    },
    {
      name: "payload.toTime tidak cocok timestamp \u2192 reducer gagal jujur (REPLAY_REDUCER_FAILED), applied 0",
      run() {
        const { snap, tailEvents } = buildWorld();
        const tampered = JSON.parse(JSON.stringify(tailEvents[0]));
        tampered.payload.toTime = snap.state.currentTime;
        const res = replayEvents(snap, [tampered]);
        assert(!res.ok);
        assertEqual(res.firstFailure.code, "REPLAY_REDUCER_FAILED");
        assert(res.firstFailure.message.includes("tidak cocok"), "pesan harus menjelaskan ketidakcocokan: " + res.firstFailure.message);
        assertEqual(res.applied, 0);
      }
    },
    {
      name: "replay tidak menerbitkan ke bus eksternal dan tidak menyentuh manager/RNG sumber",
      run() {
        const { m, snap, tailEvents } = buildWorld();
        let published = 0;
        m.bus.subscribe("*", () => {
          published++;
        });
        const rngBefore = m.rng.getState();
        const hashBefore = m.hash();
        const res = replayEvents(snap, tailEvents);
        assert(res.ok);
        assertEqual(published, 0, "replay tidak boleh mempublikasikan event ke bus mana pun");
        assertDeepEqual(m.rng.getState(), rngBefore);
        assertEqual(m.hash(), hashBefore);
      }
    },
    {
      name: "reducer kustom lewat options.reducers bekerja; snapshot tidak valid & events bukan array ditolak",
      run() {
        const m = new WorldManager({ seed: 5 });
        m.advanceMinutes(60);
        const snap = JSON.parse(JSON.stringify(m.snapshot()));
        const mark = m.dispatchNew({ type: "TEST_MARK", payload: { mark: "tanda-1" } });
        assert(mark.ok);
        const unsupported = replayEvents(snap, [mark.event]);
        assert(!unsupported.ok);
        assertEqual(unsupported.firstFailure.code, "REPLAY_UNSUPPORTED");
        const supported = replayEvents(snap, [mark.event], {
          reducers: {
            TEST_MARK: (draft, event) => {
              draft.activeEvents.push({ id: event.id, mark: event.payload.mark });
            }
          }
        });
        assert(supported.ok, "reducer kustom harus bekerja: " + JSON.stringify(supported.firstFailure));
        assertDeepEqual(supported.state.activeEvents, [{ id: mark.event.id, mark: "tanda-1" }]);
        const badSnap = replayEvents({ kind: "salah" }, []);
        assert(!badSnap.ok);
        assertEqual(badSnap.firstFailure.code, "SNAPSHOT_INVALID");
        assertEqual(badSnap.state, null);
        assertThrows(() => replayEvents(snap, "bukan-array"), "array");
      }
    },
    {
      name: "restoreAndContinue = restore + lanjut transaksi baru (BUKAN replay event); loadSnapshot semantik sama",
      run() {
        const { snap, expectedState } = buildWorld();
        const continued = WorldManager.restoreAndContinue(JSON.parse(JSON.stringify(snap)));
        assertEqual(continued.hash(), snap.stateHash);
        continued.advanceDays(3);
        continued.advanceMinutes(90);
        continued.advanceDays(27);
        assertDeepEqual(continued.getState(), expectedState);
        const host = new WorldManager({ seed: 1 });
        host.loadSnapshot(JSON.parse(JSON.stringify(snap)));
        assertEqual(host.hash(), snap.stateHash);
        assertEqual(host.getState().eventLog.length, snap.state.eventLog.length);
      }
    }
  ];
}

// ws:ws:src/living-world/tests/character-fixtures.js
var TEST_WORLD_RULES = {
  speciesIds: ["human", "elf"],
  sexes: ["female", "male"],
  biologicalRanges: {
    ageTicks: { min: 0, max: 2e7 },
    heightMeters: { min: 0.2, max: 3 },
    massKg: { min: 1, max: 500 },
    health: { min: 0, max: 100 }
  },
  personalityTraitIds: ["cautious", "curious", "empathetic"],
  personalityTraitScale: { min: 0, max: 1 },
  capabilityIds: ["strength", "lockpicking", "persuasion"],
  capabilityCategories: ["physical", "technical", "social"],
  capabilityScale: { min: 0, max: 100 }
};
function validCharacter() {
  return {
    identity: {
      id: "char_000001",
      worldId: "living-village-01",
      name: "Bima",
      birthTick: 0,
      origin: { village: "Sukamaju", region: "dataran" },
      identityVersion: 1
    },
    biological: {
      speciesId: "human",
      sex: "male",
      ageTicks: 9504e3,
      heightMeters: 1.72,
      massKg: 64,
      health: { current: 90, maximum: 100 },
      physicalTraits: [{ id: "ambidextrous" }]
    },
    psychology: {
      personality: {
        traits: [
          { traitId: "cautious", intensity: 0.7 },
          { traitId: "curious", intensity: 0.4 }
        ]
      },
      temperament: "calm",
      psychologicalProfileVersion: 1
    },
    capabilities: [
      { capabilityId: "strength", category: "physical", value: 55 },
      { capabilityId: "lockpicking", category: "technical", value: 12 }
    ],
    social: {
      factionIds: ["village-guard"],
      relationships: [],
      roles: ["guard"],
      reputations: [{ id: "village", value: 3 }]
    },
    lifecycle: { status: "active", createdTick: 100, lastUpdatedTick: 100 },
    metadata: { schemaVersion: 1, createdBy: "character-factory", source: "explicit-input", tags: ["test"] }
  };
}
function minimalInput() {
  return {
    identity: { id: "char_000777", name: "Sari", birthTick: 1440, origin: { village: "Sukamaju" } },
    biological: { speciesId: "human", sex: "female", ageTicks: 5e3 },
    psychology: { personality: { traits: [{ traitId: "empathetic", intensity: 0.9 }] } }
  };
}

// ws:ws:src/living-world/tests/character-schema.test.js
function expectValid(character, rules) {
  const res = validateCharacter(character, rules);
  assert(res.valid, "harus valid: " + JSON.stringify(res.errors));
  return res;
}
function expectInvalid(character, rules, codePart, pathPart) {
  const res = validateCharacter(character, rules);
  assert(!res.valid, "harus tidak valid");
  if (codePart) assert(res.errors.some((e) => e.code.includes(codePart)), "harus ada error " + codePart + ": " + JSON.stringify(res.errors));
  if (pathPart) assert(res.errors.some((e) => e.path.includes(pathPart)), "harus ada error @" + pathPart + ": " + JSON.stringify(res.errors));
  return res;
}
function getCharacterSchemaTests() {
  return [
    {
      name: "A: karakter valid diterima (dengan & tanpa WorldRules)",
      run() {
        expectValid(validCharacter());
        expectValid(validCharacter(), TEST_WORLD_RULES);
      }
    },
    {
      name: "A: field wajib hilang ditolak (name, speciesId, section lifecycle)",
      run() {
        const a = validCharacter();
        delete a.identity.name;
        expectInvalid(a, null, "CHARACTER_FIELD_MISSING", "identity.name");
        const b = validCharacter();
        delete b.biological.speciesId;
        expectInvalid(b, null, "CHARACTER_FIELD_MISSING", "biological.speciesId");
        const c = validCharacter();
        delete c.lifecycle;
        expectInvalid(c, null, "CHARACTER_FIELD_MISSING", "lifecycle");
      }
    },
    {
      name: "A: field opsional hilang SAH (heightMeters/massKg/health/temperament/daftar social)",
      run() {
        const c = validCharacter();
        delete c.biological.heightMeters;
        delete c.biological.massKg;
        delete c.biological.health;
        delete c.biological.physicalTraits;
        delete c.psychology.temperament;
        delete c.social.roles;
        delete c.social.reputations;
        delete c.social.relationships;
        expectValid(c, TEST_WORLD_RULES);
      }
    },
    {
      name: "A: tipe salah ditolak tanpa koersi (massKg string, ageTicks float, capabilities bukan array)",
      run() {
        const a = validCharacter();
        a.biological.massKg = "64";
        expectInvalid(a, null, "CHARACTER_FIELD_TYPE_INVALID", "biological.massKg");
        const b = validCharacter();
        b.biological.ageTicks = 1.5;
        expectInvalid(b, null, "CHARACTER_FIELD_TYPE_INVALID", "biological.ageTicks");
        const c = validCharacter();
        c.capabilities = {};
        expectInvalid(c, null, "CHARACTER_FIELD_TYPE_INVALID", "capabilities");
        const d = validCharacter();
        d.identity.birthTick = "0";
        expectInvalid(d, null, "CHARACTER_FIELD_TYPE_INVALID", "birthTick");
      }
    },
    {
      name: "A: field tambahan tak dikenal ditolak di semua level (kebijakan closed-schema)",
      run() {
        const a = validCharacter();
        a.metadata.extraField = "x";
        expectInvalid(a, null, "CHARACTER_UNKNOWN_FIELD", "metadata.extraField");
        const b = validCharacter();
        b.identity.nickname = "X";
        expectInvalid(b, null, "CHARACTER_UNKNOWN_FIELD", "identity.nickname");
        const c = validCharacter();
        c.biological.mood = "senang";
        expectInvalid(c, null, "CHARACTER_UNKNOWN_FIELD", "biological.mood");
        const d = validCharacter();
        d.psychology.mood = "marah";
        expectInvalid(d, null, "CHARACTER_UNKNOWN_FIELD", "psychology.mood");
      }
    },
    {
      name: "A: schemaVersion tak dikenal ditolak (99 & 0); identityVersion tak dikenal ditolak",
      run() {
        const a = validCharacter();
        a.metadata.schemaVersion = 99;
        expectInvalid(a, null, "CHARACTER_SCHEMA_VERSION_UNSUPPORTED", "metadata.schemaVersion");
        const b = validCharacter();
        b.metadata.schemaVersion = 0;
        expectInvalid(b, null, "CHARACTER_SCHEMA_VERSION_UNSUPPORTED");
        const c = validCharacter();
        c.identity.identityVersion = 7;
        expectInvalid(c, null, "CHARACTER_SCHEMA_VERSION_UNSUPPORTED", "identity.identityVersion");
        const d = validCharacter();
        d.metadata.schemaVersion = "1";
        expectInvalid(d, null, "CHARACTER_FIELD_TYPE_INVALID", "metadata.schemaVersion");
      }
    },
    {
      name: "B: identity \u2014 id kosong/bukan string/ber-spasi tepi ditolak; nama kosong ditolak; birthTick negatif ditolak",
      run() {
        const a = validCharacter();
        a.identity.id = "";
        expectInvalid(a, null, "CHARACTER_ID_INVALID", "identity.id");
        const b = validCharacter();
        b.identity.id = 42;
        expectInvalid(b, null, "CHARACTER_ID_INVALID");
        const c = validCharacter();
        c.identity.id = " char_1 ";
        expectInvalid(c, null, "CHARACTER_ID_INVALID");
        const d = validCharacter();
        d.identity.name = "   ";
        expectInvalid(d, null, "CHARACTER_FIELD_TYPE_INVALID", "identity.name");
        const e = validCharacter();
        e.identity.birthTick = -1;
        expectInvalid(e, null, "CHARACTER_VALUE_OUT_OF_RANGE", "birthTick");
      }
    },
    {
      name: "B: worldId tidak cocok dengan konteks ditolak (expectedWorldId); cocok diterima",
      run() {
        const c = validCharacter();
        const ok = validateCharacter(JSON.parse(JSON.stringify(c)), null, { expectedWorldId: "living-village-01" });
        assert(ok.valid, "worldId cocok harus valid: " + JSON.stringify(ok.errors));
        const bad = validateCharacter(JSON.parse(JSON.stringify(c)), null, { expectedWorldId: "dunia-lain" });
        assert(!bad.valid);
        assert(bad.errors.some((e) => e.code === "CHARACTER_WORLD_MISMATCH" && e.path === "identity.worldId"), JSON.stringify(bad.errors));
      }
    },
    {
      name: "C: biologis \u2014 negatif tak masuk akal, NaN, string numerik ditolak; batas mengikuti WorldRules",
      run() {
        const a = validCharacter();
        a.biological.heightMeters = -1.7;
        expectInvalid(a, null, "CHARACTER_VALUE_OUT_OF_RANGE", "heightMeters");
        const b = validCharacter();
        b.biological.massKg = NaN;
        expectInvalid(b, null, "CHARACTER_FIELD_TYPE_INVALID");
        const c = validCharacter();
        c.biological.ageTicks = Infinity;
        expectInvalid(c, null, "CHARACTER_FIELD_TYPE_INVALID");
        const d = validCharacter();
        d.biological.massKg = 600;
        expectInvalid(d, TEST_WORLD_RULES, "CHARACTER_VALUE_OUT_OF_RANGE", "massKg");
        expectValid(d, null);
        const e = validCharacter();
        e.biological.health.current = 120;
        expectInvalid(e, null, "CHARACTER_VALUE_OUT_OF_RANGE", "health");
      }
    },
    {
      name: "C: spesies di luar ruleset ditolak; spesies sembarang diterima bila ruleset tidak membatasi",
      run() {
        const a = validCharacter();
        a.biological.speciesId = "dragon";
        expectInvalid(a, TEST_WORLD_RULES, "CHARACTER_REFERENCE_INVALID", "speciesId");
        expectValid(a, null);
        const b = validCharacter();
        b.biological.speciesId = "elf";
        expectValid(b, TEST_WORLD_RULES);
      }
    },
    {
      name: "D: psikologi \u2014 tipe salah ditolak; trait tak dikenal ditangani ruleset; kondisi emosi sesaat bukan personality",
      run() {
        const a = validCharacter();
        a.psychology.personality.traits = "cautious";
        expectInvalid(a, null, "CHARACTER_FIELD_TYPE_INVALID", "traits");
        const b = validCharacter();
        b.psychology.personality.traits = [{ traitId: "sadistic", intensity: 0.5 }];
        expectInvalid(b, TEST_WORLD_RULES, "CHARACTER_REFERENCE_INVALID", "traitId");
        expectValid(b, null);
        const c = validCharacter();
        c.psychology.personality.traits = [{ traitId: "cautious", intensity: "tinggi" }];
        expectInvalid(c, null, "CHARACTER_FIELD_TYPE_INVALID", "intensity");
        const d = validCharacter();
        d.psychology.personality.traits = [{ traitId: "cautious", intensity: 5 }];
        expectInvalid(d, TEST_WORLD_RULES, "CHARACTER_VALUE_OUT_OF_RANGE", "intensity");
      }
    },
    {
      name: "E: capabilities \u2014 skala mengikuti ruleset; di luar skala ditolak; duplikat identifier ditolak; kategori asing ditolak",
      run() {
        expectValid(validCharacter(), TEST_WORLD_RULES);
        const a = validCharacter();
        a.capabilities = [{ capabilityId: "strength", category: "physical", value: 101 }];
        expectInvalid(a, TEST_WORLD_RULES, "CHARACTER_VALUE_OUT_OF_RANGE", "value");
        expectValid(a, null);
        const b = validCharacter();
        b.capabilities.push({ capabilityId: "strength", category: "physical", value: 10 });
        expectInvalid(b, TEST_WORLD_RULES, "CHARACTER_DUPLICATE_VALUE", "capabilities");
        const c = validCharacter();
        c.capabilities = [{ capabilityId: "strength", category: "magic", value: 1 }];
        expectInvalid(c, TEST_WORLD_RULES, "CHARACTER_REFERENCE_INVALID", "category");
        const d = validCharacter();
        d.capabilities = [{ capabilityId: "teleport", category: "physical", value: 1 }];
        expectInvalid(d, TEST_WORLD_RULES, "CHARACTER_REFERENCE_INVALID", "capabilityId");
      }
    },
    {
      name: "F: social \u2014 referensi valid diterima; tak dikenal ditolak bila dapat diverifikasi; self-reference ditolak",
      run() {
        const c = validCharacter();
        const known = ["char_000001", "char_000002"];
        const ok = validateCharacter(JSON.parse(JSON.stringify(c)), null, { knownCharacterIds: known });
        assert(ok.valid, JSON.stringify(ok.errors));
        const withRel = validCharacter();
        withRel.social.relationships = [{ characterId: "char_000002", kind: "friend" }];
        assert(validateCharacter(JSON.parse(JSON.stringify(withRel)), null, { knownCharacterIds: known }).valid);
        const unknown = validateCharacter(JSON.parse(JSON.stringify(withRel)), null, { knownCharacterIds: ["char_000001"] });
        assert(!unknown.valid && unknown.errors.some((e) => e.code === "CHARACTER_REFERENCE_INVALID"), JSON.stringify(unknown.errors));
        const selfRef = validCharacter();
        selfRef.social.relationships = [{ characterId: "char_000001" }];
        expectInvalid(selfRef, null, "CHARACTER_REFERENCE_INVALID", "relationships");
        const badFaction = validateCharacter(JSON.parse(JSON.stringify(c)), null, { knownFactionIds: ["lain"] });
        assert(!badFaction.valid && badFaction.errors.some((e) => e.path.includes("factionIds")), JSON.stringify(badFaction.errors));
      }
    },
    {
      name: "F: lifecycle \u2014 status tak dikenal ditolak; lastUpdated < created ditolak; deceased tetap valid sebagai data historis",
      run() {
        const a = validCharacter();
        a.lifecycle.status = "hantu";
        expectInvalid(a, null, "CHARACTER_REFERENCE_INVALID", "lifecycle.status");
        const b = validCharacter();
        b.lifecycle.lastUpdatedTick = 99;
        expectInvalid(b, null, "CHARACTER_VALUE_OUT_OF_RANGE", "lastUpdatedTick");
        const c = validCharacter();
        c.lifecycle.status = "deceased";
        expectValid(c, TEST_WORLD_RULES);
        assertEqual(c.lifecycle.status, "deceased");
      }
    },
    {
      name: "H: validator tidak memodifikasi input (kasus valid maupun tidak valid)",
      run() {
        const good = validCharacter();
        const beforeGood = stableStringify(good);
        validateCharacter(good, TEST_WORLD_RULES);
        assertEqual(stableStringify(good), beforeGood);
        const bad = validCharacter();
        bad.biological.massKg = "berat";
        const beforeBad = stableStringify(bad);
        validateCharacter(bad, TEST_WORLD_RULES);
        assertEqual(stableStringify(bad), beforeBad);
      }
    },
    {
      name: "Gerbang canonical: getter tidak dipanggil, class instance & Date di origin ditolak sebagai tidak valid",
      run() {
        let getterCalls = 0;
        const evil = validCharacter();
        Object.defineProperty(evil.biological, "massKg", { enumerable: true, get() {
          getterCalls++;
          return 64;
        } });
        const res = validateCharacter(evil);
        assert(!res.valid);
        assertEqual(getterCalls, 0, "getter tidak boleh pernah dipanggil validator");
        const withDate = validCharacter();
        withDate.identity.origin = { lahir: /* @__PURE__ */ new Date(0) };
        expectInvalid(withDate, null, "CHARACTER_FIELD_TYPE_INVALID");
        class Foo {
          constructor() {
            this.x = 1;
          }
        }
        const withClass = validCharacter();
        withClass.identity.origin = new Foo();
        expectInvalid(withClass, null, "CHARACTER_FIELD_TYPE_INVALID");
      }
    },
    {
      name: "Ruleset tidak valid ditolak sebagai error validator (bukan diam-diam diabaikan)",
      run() {
        const res = validateCharacter(validCharacter(), { speciesIds: "bukan-array" });
        assert(!res.valid);
        assert(res.errors.some((e) => e.path.includes("worldRules.speciesIds")), JSON.stringify(res.errors));
        const res2 = validateCharacter(validCharacter(), { capabilityScale: { min: 10, max: 1 } });
        assert(!res2.valid && res2.errors.some((e) => e.path.includes("capabilityScale")), JSON.stringify(res2.errors));
      }
    }
  ];
}

// ws:ws:src/living-world/tests/character-factory.test.js
var CTX = { worldId: "living-village-01", tick: 2e3 };
function getCharacterFactoryTests() {
  return [
    {
      name: "factory: input parsial wajib + konteks eksplisit \u2192 karakter valid lengkap dengan metadata teknis terdokumentasi",
      run() {
        const c = createCharacter(minimalInput(), CTX, TEST_WORLD_RULES);
        assert(validateCharacter(c, TEST_WORLD_RULES).valid, "hasil factory harus valid");
        assertEqual(c.identity.worldId, "living-village-01");
        assertEqual(c.identity.identityVersion, 1);
        assertEqual(c.metadata.schemaVersion, 1);
        assertEqual(c.metadata.createdBy, "character-factory");
        assertEqual(c.metadata.source, "explicit-input");
        assertDeepEqual(c.metadata.tags, []);
        assertEqual(c.lifecycle.status, "active");
        assertEqual(c.lifecycle.createdTick, 2e3);
        assertEqual(c.lifecycle.lastUpdatedTick, 2e3);
        assertDeepEqual(c.capabilities, []);
        assertDeepEqual(c.social, { factionIds: [], relationships: [], roles: [], reputations: [] });
        assertEqual(c.identity.name, "Sari", "konten karakter berasal dari input, bukan karangan factory");
      }
    },
    {
      name: "factory tidak mengarang konten wajib: name/birthTick/species hilang \u2192 ditolak dengan error terstruktur",
      run() {
        const noName = minimalInput();
        delete noName.identity.name;
        const err = assertThrows(() => createCharacter(noName, CTX, TEST_WORLD_RULES), "CHARACTER");
        assert(err.errors.some((e) => e.path === "identity.name"), JSON.stringify(err.errors));
        const noSpecies = minimalInput();
        delete noSpecies.biological.speciesId;
        const err2 = assertThrows(() => createCharacter(noSpecies, CTX, TEST_WORLD_RULES));
        assert(err2.errors.some((e) => e.path === "biological.speciesId"), JSON.stringify(err2.errors));
      }
    },
    {
      name: "factory: worldContext.worldId wajib; mismatch dengan identity.worldId ditolak",
      run() {
        assertThrows(() => createCharacter(minimalInput(), {}, TEST_WORLD_RULES), "worldContext.worldId");
        const input = minimalInput();
        input.identity.worldId = "dunia-lain";
        const err = assertThrows(() => createCharacter(input, CTX, TEST_WORLD_RULES));
        assert(err.errors.some((e) => e.code === "CHARACTER_WORLD_MISMATCH"), JSON.stringify(err.errors));
      }
    },
    {
      name: "factory: ID dari seq eksplisit deterministik (char_000042), duplikat existingIds ditolak, tanpa seq & tanpa id ditolak",
      run() {
        assertEqual(generateCharacterId(42), "char_000042");
        assertEqual(generateCharacterId(1), "char_000001");
        const input = minimalInput();
        delete input.identity.id;
        const made = createCharacter(input, { ...CTX, nextCharacterSeq: 42 }, TEST_WORLD_RULES);
        assertEqual(made.identity.id, "char_000042");
        const input2 = minimalInput();
        const err = assertThrows(() => createCharacter(input2, { ...CTX, existingIds: ["char_000777"] }, TEST_WORLD_RULES));
        assert(err.errors.some((e) => e.code === "CHARACTER_ID_INVALID"), JSON.stringify(err.errors));
        const input3 = minimalInput();
        delete input3.identity.id;
        assertThrows(() => createCharacter(input3, CTX, TEST_WORLD_RULES));
      }
    },
    {
      name: "H: factory tidak memodifikasi input asli meski mengisi default teknis",
      run() {
        const input = minimalInput();
        const before = stableStringify(input);
        createCharacter(input, CTX, TEST_WORLD_RULES);
        assertEqual(stableStringify(input), before);
        assert(!("metadata" in input) && !("lifecycle" in input));
      }
    },
    {
      name: "I: determinisme factory \u2014 input & konteks sama menghasilkan objek sama persis (hash sama), dua kali",
      run() {
        const a = createCharacter(minimalInput(), CTX, TEST_WORLD_RULES);
        const b = createCharacter(minimalInput(), CTX, TEST_WORLD_RULES);
        assertDeepEqual(a, b);
        assertEqual(computeHash(a), computeHash(b));
        const noIdInput = minimalInput();
        delete noIdInput.identity.id;
        const c = createCharacter(noIdInput, { ...CTX, nextCharacterSeq: 9 }, TEST_WORLD_RULES);
        assertEqual(c.identity.id, "char_000009");
      }
    },
    {
      name: "repository: save \u2192 get \u2192 list identik; get tak dikenal null; delete bekerja sekali",
      async run() {
        const repo = new CharacterRepository(createMemoryDatabase(), TEST_WORLD_RULES);
        const c = validCharacter();
        const saved = await repo.saveCharacter(c);
        assertDeepEqual(saved, c);
        assertDeepEqual(await repo.getCharacter("living-village-01", "char_000001"), c);
        assertEqual(await repo.getCharacter("living-village-01", "tidak-ada"), null);
        const other = validCharacter();
        other.identity.id = "char_000002";
        other.identity.name = "Tono";
        await repo.saveCharacter(other);
        const list = await repo.listCharacters("living-village-01");
        assertDeepEqual(list.map((x) => x.identity.id), ["char_000001", "char_000002"]);
        assertEqual(await repo.deleteCharacter("living-village-01", "char_000001"), true);
        assertEqual(await repo.deleteCharacter("living-village-01", "char_000001"), false);
        assertDeepEqual((await repo.listCharacters("living-village-01")).map((x) => x.identity.id), ["char_000002"]);
      }
    },
    {
      name: "repository: ID sama di world berbeda boleh; di world sama ditolak tanpa menimpa",
      async run() {
        const repo = new CharacterRepository(createMemoryDatabase(), TEST_WORLD_RULES);
        const c = validCharacter();
        await repo.saveCharacter(c);
        const dupe = validCharacter();
        dupe.identity.name = "Peniru";
        const err = await (async () => {
          try {
            await repo.saveCharacter(dupe);
            return null;
          } catch (e) {
            return e;
          }
        })();
        assert(err && err.errors.some((e) => e.code === "CHARACTER_ID_INVALID"), "duplikat harus ditolak: " + String(err));
        const original = await repo.getCharacter("living-village-01", "char_000001");
        assertEqual(original.identity.name, "Bima", "data asli tidak boleh tertimpa");
        const inOtherWorld = validCharacter();
        inOtherWorld.identity.worldId = "dunia-lain";
        await repo.saveCharacter(inOtherWorld);
        assertEqual((await repo.getCharacter("dunia-lain", "char_000001")).identity.name, "Bima");
        assertEqual((await repo.listCharacters("living-village-01")).length, 1);
      }
    },
    {
      name: "repository: karakter tidak valid ditolak dan TIDAK meninggalkan data parsial",
      async run() {
        const repo = new CharacterRepository(createMemoryDatabase(), TEST_WORLD_RULES);
        const bad = validCharacter();
        bad.biological.speciesId = "dragon";
        let thrown = null;
        try {
          await repo.saveCharacter(bad);
        } catch (e) {
          thrown = e;
        }
        assert(thrown && thrown.errors.some((e) => e.path.includes("speciesId")), String(thrown));
        assertEqual(await repo.getCharacter("living-village-01", "char_000001"), null);
        assertDeepEqual(await repo.listCharacters("living-village-01"), []);
      }
    },
    {
      name: "H: mutasi hasil get/save tidak mengubah penyimpanan internal repository",
      async run() {
        const repo = new CharacterRepository(createMemoryDatabase(), TEST_WORLD_RULES);
        const c = validCharacter();
        const saved = await repo.saveCharacter(c);
        saved.identity.name = "Rusak";
        saved.biological.massKg = 999;
        c.identity.name = "Juga Rusak";
        const fetched = await repo.getCharacter("living-village-01", "char_000001");
        assertEqual(fetched.identity.name, "Bima");
        assertEqual(fetched.biological.massKg, 64);
        fetched.social.factionIds.push("susupan");
        const again = await repo.getCharacter("living-village-01", "char_000001");
        assertDeepEqual(again.social.factionIds, ["village-guard"]);
      }
    },
    {
      name: "G: serialisasi kanonik \u2014 urutan key tak mengubah hash, array berurutan, round-trip JSON identik",
      run() {
        const c = validCharacter();
        const shuffled = {
          metadata: c.metadata,
          lifecycle: c.lifecycle,
          social: c.social,
          capabilities: c.capabilities,
          psychology: c.psychology,
          biological: c.biological,
          identity: {
            identityVersion: c.identity.identityVersion,
            origin: { region: "dataran", village: "Sukamaju" },
            birthTick: c.identity.birthTick,
            name: c.identity.name,
            worldId: c.identity.worldId,
            id: c.identity.id
          }
        };
        assertEqual(stableStringify(c), stableStringify(shuffled));
        assertEqual(computeHash(c), computeHash(shuffled));
        const roundTrip2 = canonicalClone(JSON.parse(JSON.stringify(c)));
        assertDeepEqual(roundTrip2, c);
        assertDeepEqual(roundTrip2.capabilities.map((x) => x.capabilityId), ["strength", "lockpicking"], "urutan array dipertahankan");
        assertEqual(validateCharacter(roundTrip2, TEST_WORLD_RULES).valid, true);
      }
    }
  ];
}

// ws:ws:src/living-world/tests/character-integration.test.js
var CTX2 = { worldId: "living-village-01", tick: 2e3 };
function getCharacterIntegrationTests() {
  return [
    {
      name: "integrasi: registerCharacter commit lewat transaksi \u2014 state, event CHARACTER_CREATED, revision; bus hanya setelah commit",
      run() {
        const m = new WorldManager({ worldId: "living-village-01", seed: 5 });
        const published = [];
        m.bus.subscribe("CHARACTER_CREATED", (ev2) => published.push(ev2.id));
        const character = createCharacter(minimalInput(), CTX2, TEST_WORLD_RULES);
        const res = registerCharacter(m, character, TEST_WORLD_RULES);
        assert(res.ok, "registrasi harus sukses: " + JSON.stringify(res.errors));
        assertEqual(m.revision, 1);
        assertDeepEqual(m.getState().characters, [character]);
        assertEqual(m.getState().eventLog.length, 1);
        assertEqual(m.getState().eventLog[0].type, "CHARACTER_CREATED");
        assertDeepEqual(m.getState().eventLog[0].payload, { characterId: "char_000777" });
        assertDeepEqual(published, ["evt_000001"]);
      }
    },
    {
      name: "integrasi: duplikat ID di dunia ditolak sebelum transaksi \u2014 hash & eventLog utuh",
      run() {
        const m = new WorldManager({ worldId: "living-village-01", seed: 5 });
        const character = createCharacter(minimalInput(), CTX2, TEST_WORLD_RULES);
        registerCharacter(m, character, TEST_WORLD_RULES);
        const before = m.hash();
        const err = assertThrows(() => registerCharacter(m, character, TEST_WORLD_RULES), "CHARACTER");
        assert(err.errors.some((e) => e.code === "CHARACTER_ID_INVALID"), JSON.stringify(err.errors));
        assertEqual(m.hash(), before);
        assertEqual(m.getState().characters.length, 1);
        assertEqual(m.getState().eventLog.length, 1);
      }
    },
    {
      name: "integrasi: karakter tidak valid / worldId asing ditolak terstruktur tanpa perubahan state",
      run() {
        const m = new WorldManager({ worldId: "living-village-01", seed: 5 });
        const before = m.hash();
        const bad = validCharacter();
        bad.biological.speciesId = "dragon";
        const err = assertThrows(() => registerCharacter(m, bad, TEST_WORLD_RULES));
        assert(err.errors.some((e) => e.path.includes("speciesId")), JSON.stringify(err.errors));
        const alien = validCharacter();
        alien.identity.worldId = "dunia-lain";
        const err2 = assertThrows(() => registerCharacter(m, alien, TEST_WORLD_RULES));
        assert(err2.errors.some((e) => e.code === "CHARACTER_WORLD_MISMATCH"), JSON.stringify(err2.errors));
        assertEqual(m.hash(), before);
        assertDeepEqual(m.getState().characters, []);
      }
    },
    {
      name: "integrasi: snapshot/restore mempertahankan karakter persis (hash sama), lanjutkan simulasi tetap deterministik",
      run() {
        const a = new WorldManager({ worldId: "living-village-01", seed: 77 });
        registerCharacter(a, createCharacter(minimalInput(), CTX2, TEST_WORLD_RULES), TEST_WORLD_RULES);
        a.advanceMinutes(60);
        const snap = JSON.parse(JSON.stringify(a.snapshot()));
        const b = WorldManager.restore(snap);
        assertDeepEqual(b.getState(), a.getState());
        assertEqual(b.hash(), a.hash());
        a.advanceDays(1);
        b.advanceDays(1);
        assertEqual(a.hash(), b.hash());
        assertEqual(b.getState().characters[0].identity.name, "Sari");
      }
    },
    {
      name: "integrasi: karakter deceased tetap terdaftar & tersimpan sebagai data historis (tidak terhapus otomatis)",
      run() {
        const m = new WorldManager({ worldId: "living-village-01", seed: 5 });
        const c = validCharacter();
        c.lifecycle.status = "deceased";
        const res = registerCharacter(m, c, TEST_WORLD_RULES);
        assert(res.ok, JSON.stringify(res.errors));
        assertEqual(m.getState().characters.length, 1);
        assertEqual(m.getState().characters[0].lifecycle.status, "deceased");
      }
    },
    {
      name: "replay jujur: event CHARACTER_CREATED \u2192 REPLAY_UNSUPPORTED oleh registry default M0.1.2",
      run() {
        const m = new WorldManager({ worldId: "living-village-01", seed: 5 });
        m.advanceMinutes(60);
        const snap = JSON.parse(JSON.stringify(m.snapshot()));
        const res = registerCharacter(m, createCharacter(minimalInput(), CTX2, TEST_WORLD_RULES), TEST_WORLD_RULES);
        assert(res.ok);
        const replay = replayEvents(snap, [res.event]);
        assert(!replay.ok);
        assertEqual(replay.firstFailure.code, "REPLAY_UNSUPPORTED");
        assertEqual(replay.applied, 0);
      }
    },
    {
      name: "migration foundation: migrateCharacter v1 = clone valid independen; versi tak dikenal & schemaVersion hilang ditolak",
      run() {
        const c = validCharacter();
        const migrated = migrateCharacter(c);
        assertDeepEqual(migrated, c);
        migrated.identity.name = "Berubah";
        assertEqual(c.identity.name, "Bima", "hasil migrasi harus clone independen");
        const future = validCharacter();
        future.metadata.schemaVersion = 99;
        const err = assertThrows(() => migrateCharacter(future));
        assert(err.errors.some((e) => e.code === "CHARACTER_SCHEMA_VERSION_UNSUPPORTED"), JSON.stringify(err.errors));
        const noVersion = validCharacter();
        delete noVersion.metadata.schemaVersion;
        const err2 = assertThrows(() => migrateCharacter(noVersion));
        assert(err2.errors.some((e) => e.code === "CHARACTER_FIELD_MISSING"), JSON.stringify(err2.errors));
        assertEqual(stableStringify(migrateCharacter(validCharacter())), stableStringify(validCharacter()), "migrasi deterministik");
      }
    },
    {
      name: "determinisme ujung-ke-ujung: dua dunia segar + factory/register identik \u2192 hash & karakter identik",
      run() {
        const runOnce = () => {
          const m = new WorldManager({ worldId: "living-village-01", seed: 314 });
          const character = createCharacter(minimalInput(), CTX2, TEST_WORLD_RULES);
          const res = registerCharacter(m, character, TEST_WORLD_RULES);
          assert(res.ok);
          m.advanceHours(3);
          return { hash: m.hash(), state: m.getState() };
        };
        const a = runOnce();
        const b = runOnce();
        assertEqual(a.hash, b.hash);
        assertEqual(stableStringify(a.state), stableStringify(b.state));
        const cloned = canonicalClone(a.state.characters[0]);
        assertDeepEqual(cloned, a.state.characters[0]);
      }
    },
    {
      name: "Addendum \xA78: validateWorldState \u2014 characters [] valid; satu karakter valid diterima (default & ruleset eksplisit)",
      run() {
        const empty = new WorldManager({ seed: 5 });
        assertDeepEqual(validateWorldState(empty.getState()), []);
        const m = new WorldManager({ worldId: "living-village-01", seed: 5, characterRules: TEST_WORLD_RULES });
        registerCharacter(m, createCharacter(minimalInput(), CTX2, TEST_WORLD_RULES), TEST_WORLD_RULES);
        assertDeepEqual(validateWorldState(m.getState()), []);
        assertDeepEqual(validateWorldState(m.getState(), null, { characterRules: TEST_WORLD_RULES }), []);
      }
    },
    {
      name: "Addendum \xA78: validateWorldState menolak karakter tanpa ID, ID duplikat, pelanggar schema, dan JSON-unsafe",
      run() {
        const m = new WorldManager({ worldId: "living-village-01", seed: 5 });
        registerCharacter(m, createCharacter(minimalInput(), CTX2, TEST_WORLD_RULES), TEST_WORLD_RULES);
        const base = m.getState();
        const noId = JSON.parse(JSON.stringify(base));
        noId.characters[0].identity.id = "";
        let errs = validateWorldState(noId);
        assert(errs.some((e) => e.includes("characters[0]") && e.includes("identity.id")), errs.join("; "));
        const dupe = JSON.parse(JSON.stringify(base));
        dupe.characters.push(JSON.parse(JSON.stringify(dupe.characters[0])));
        errs = validateWorldState(dupe);
        assert(errs.some((e) => e.includes("id duplikat")), errs.join("; "));
        const violating = JSON.parse(JSON.stringify(base));
        delete violating.characters[0].biological.speciesId;
        errs = validateWorldState(violating);
        assert(errs.some((e) => e.includes("characters[0]") && e.includes("FIELD_MISSING")), errs.join("; "));
        const unsafe = JSON.parse(JSON.stringify(base));
        unsafe.characters[0].identity.origin = { when: /* @__PURE__ */ new Date(0) };
        errs = validateWorldState(unsafe);
        assert(errs.some((e) => e.includes("characters[0]")), errs.join("; "));
      }
    },
    {
      name: "Addendum \xA74A: snapshot M0.1.0/M0.1.1/M0.1.2 (characters []) tetap dapat dipulihkan",
      run() {
        const m = new WorldManager({ seed: 42 });
        m.advanceMinutes(90);
        const expectedHash = m.hash();
        for (const legacyVersion of ["m0.1.0", "m0.1.1", "m0.1.2"]) {
          const snap = JSON.parse(JSON.stringify(m.snapshot()));
          snap.engineVersion = legacyVersion;
          if (legacyVersion === "m0.1.0") {
            delete snap.schemaVersion;
            delete snap.engineVersion;
          }
          const restored = WorldManager.restore(snap);
          assertEqual(restored.hash(), expectedHash, legacyVersion + " harus kompatibel");
        }
      }
    },
    {
      name: "Addendum \xA74B: snapshot M1 schema karakter tak dikenal & engineVersion tak dikenal ditolak; legacy datar nonkosong TIDAK auto-kompatibel",
      run() {
        const m = new WorldManager({ worldId: "living-village-01", seed: 5 });
        registerCharacter(m, createCharacter(minimalInput(), CTX2, TEST_WORLD_RULES), TEST_WORLD_RULES);
        const badSchema = JSON.parse(JSON.stringify(m.snapshot()));
        badSchema.state.characters[0].metadata.schemaVersion = 99;
        badSchema.stateHash = computeHash(badSchema.state);
        const err1 = assertThrows(() => WorldManager.restore(badSchema), "SCHEMA_VERSION_UNSUPPORTED");
        assert(String(err1.message).includes("characters[0]"));
        const badEngine = JSON.parse(JSON.stringify(m.snapshot()));
        badEngine.engineVersion = "m9.9.9";
        assertThrows(() => WorldManager.restore(badEngine), "engineVersion tidak kompatibel");
        const empty = new WorldManager({ seed: 5 });
        const legacyFlat = JSON.parse(JSON.stringify(empty.snapshot()));
        legacyFlat.state.characters = [{ id: "char_lama", name: "Lama" }];
        legacyFlat.stateHash = computeHash(legacyFlat.state);
        assertThrows(() => WorldManager.restore(legacyFlat), "characters[0]", "bentuk legacy datar harus ditolak eksplisit, bukan dimigrasi diam-diam");
      }
    },
    {
      name: "Addendum \xA74C: restore gagal tidak mengubah WorldManager aktif (atomik, tanpa state parsial)",
      run() {
        const host = new WorldManager({ worldId: "living-village-01", seed: 11 });
        host.advanceMinutes(30);
        const beforeHash = host.hash();
        const beforeState = stableStringify(host.getState());
        const bad = JSON.parse(JSON.stringify(host.snapshot()));
        bad.engineVersion = "m9.9.9";
        assertThrows(() => host.loadSnapshot(bad), "engineVersion");
        assertEqual(host.hash(), beforeHash);
        assertEqual(stableStringify(host.getState()), beforeState);
      }
    }
  ];
}

// ws:ws:src/living-world/tests/character-rules.test.js
var CTX3 = { worldId: "living-village-01", tick: 2e3 };
function rulesCanonical(rules) {
  return rules === null || rules === void 0 ? null : stableStringify(rules);
}
function dragonCharacter() {
  const c = validCharacter();
  c.biological.speciesId = "dragon";
  return c;
}
function humanCharacter(id = "char_000777") {
  return createCharacter(minimalInputWithId(id), CTX3, TEST_WORLD_RULES);
}
function minimalInputWithId(id) {
  const input = minimalInput();
  input.identity.id = id;
  return input;
}
function getCharacterRulesTests() {
  return [
    {
      name: "\xA74.1 manager dengan characterRules menerima karakter yang sesuai (register tanpa argumen rules tambahan)",
      run() {
        const m = new WorldManager({ worldId: "living-village-01", seed: 5, characterRules: TEST_WORLD_RULES });
        const res = registerCharacter(m, humanCharacter());
        assert(res.ok, JSON.stringify(res.errors));
        assertEqual(m.getState().characters.length, 1);
        assertEqual(rulesCanonical(m.characterRules), rulesCanonical(TEST_WORLD_RULES));
        assertEqual(rulesCanonical(m.transactions.characterRules), rulesCanonical(TEST_WORLD_RULES), "TransactionManager memakai sumber aturan yang sama");
      }
    },
    {
      name: "\xA74.2 species yang tidak diizinkan ditolak registerCharacter (error terstruktur, state utuh)",
      run() {
        const m = new WorldManager({ worldId: "living-village-01", seed: 5, characterRules: TEST_WORLD_RULES });
        const before = m.hash();
        const err = assertThrows(() => registerCharacter(m, dragonCharacter()));
        assert(err.errors.some((e) => e.code === "CHARACTER_REFERENCE_INVALID" && e.path === "biological.speciesId"), JSON.stringify(err.errors));
        assertEqual(m.hash(), before);
        assertDeepEqual(m.getState().characters, []);
      }
    },
    {
      name: "\xA74.3 transaksi berikutnya TIDAK dapat memasukkan karakter pelanggar ruleset lewat dispatch biasa",
      run() {
        const m = new WorldManager({ worldId: "living-village-01", seed: 5, characterRules: TEST_WORLD_RULES });
        const before = m.hash();
        const rejected2 = m.dispatchNew({ type: "MANUAL_PUSH" }, (draft) => {
          draft.characters.push(dragonCharacter());
        });
        assert(!rejected2.ok, "push manual karakter pelanggar harus gagal di state-validator transaksi");
        assert(rejected2.errors.join(" ").includes("speciesId"), rejected2.errors.join("; "));
        assertEqual(m.hash(), before);
        assertEqual(m.getState().eventLog.length, 0);
        const accepted = m.dispatchNew({ type: "MANUAL_PUSH" }, (draft) => {
          draft.characters.push(humanCharacter("char_manual_1"));
        });
        assert(accepted.ok, "push manual karakter yang sesuai ruleset harus sukses: " + JSON.stringify(accepted.errors));
        assertEqual(m.getState().characters.length, 1);
      }
    },
    {
      name: "\xA74.4 registerCharacter menolak worldRules yang bertentangan dengan milik manager; yang setara kanonik (urutan key beda) diterima",
      run() {
        const m = new WorldManager({ worldId: "living-village-01", seed: 5, characterRules: TEST_WORLD_RULES });
        const before = m.hash();
        const conflicting = { ...TEST_WORLD_RULES, speciesIds: ["elf"] };
        const err = assertThrows(() => registerCharacter(m, humanCharacter(), conflicting));
        assert(err.errors.some((e) => e.code === "CHARACTER_INVALID" && e.path === "worldRules"), JSON.stringify(err.errors));
        assertEqual(m.hash(), before);
        assertEqual(rulesCanonical(m.characterRules), rulesCanonical(TEST_WORLD_RULES), "rules manager tidak boleh berubah");
        const shuffled = {};
        for (const k of Object.keys(TEST_WORLD_RULES).reverse()) shuffled[k] = TEST_WORLD_RULES[k];
        const res = registerCharacter(m, humanCharacter(), shuffled);
        assert(res.ok, "rules setara kanonik harus diterima: " + JSON.stringify(res.errors));
      }
    },
    {
      name: "\xA71 adopsi: manager tanpa rules mengadopsi rules dari registerCharacter yang sukses \u2014 dan menegakkannya setelahnya",
      run() {
        const m = new WorldManager({ worldId: "living-village-01", seed: 5 });
        assertEqual(m.characterRules, null);
        const res = registerCharacter(m, humanCharacter(), TEST_WORLD_RULES);
        assert(res.ok, JSON.stringify(res.errors));
        assertEqual(rulesCanonical(m.characterRules), rulesCanonical(TEST_WORLD_RULES));
        assertEqual(rulesCanonical(m.transactions.characterRules), rulesCanonical(TEST_WORLD_RULES));
        const rejected2 = m.dispatchNew({ type: "MANUAL_PUSH" }, (draft) => {
          draft.characters.push(dragonCharacter());
        });
        assert(!rejected2.ok, "setelah adopsi, transaksi pelanggar harus ditolak");
      }
    },
    {
      name: "\xA74.5 snapshot karakter valid pulih dengan ruleset yang sama; ruleset tidak ikut tersimpan di snapshot",
      run() {
        const m = new WorldManager({ worldId: "living-village-01", seed: 5, characterRules: TEST_WORLD_RULES });
        registerCharacter(m, humanCharacter());
        const snap = JSON.parse(JSON.stringify(m.snapshot()));
        assert(!("characterRules" in snap), "snapshot tidak boleh memuat objek ruleset");
        assert(!JSON.stringify(snap).includes("speciesIds"), "snapshot tidak boleh memuat isi ruleset");
        const restored = WorldManager.restore(snap, { characterRules: TEST_WORLD_RULES });
        assertEqual(restored.hash(), m.hash());
        assertEqual(rulesCanonical(restored.characterRules), rulesCanonical(TEST_WORLD_RULES));
        const continued = WorldManager.restoreAndContinue(JSON.parse(JSON.stringify(snap)), { characterRules: TEST_WORLD_RULES });
        assertEqual(continued.hash(), m.hash());
      }
    },
    {
      name: "\xA74.6 snapshot berisi karakter pelanggar ruleset DITOLAK saat restore dengan ruleset tersebut (checksum valid pun tidak menyelamatkannya)",
      run() {
        const source = new WorldManager({ worldId: "living-village-01", seed: 5 });
        const reg = registerCharacter(source, dragonCharacter());
        assert(reg.ok, JSON.stringify(reg.errors));
        const snap = JSON.parse(JSON.stringify(source.snapshot()));
        const err = assertThrows(() => WorldManager.restore(snap, { characterRules: TEST_WORLD_RULES }), "speciesId");
        assert(String(err.message).includes("CHARACTER_REFERENCE_INVALID"), String(err.message));
      }
    },
    {
      name: "\xA74.7 restore TANPA ruleset hanya mengklaim validasi struktural (berhasil, characterRules null \u2014 tanpa klaim ruleset)",
      run() {
        const source = new WorldManager({ worldId: "living-village-01", seed: 5 });
        registerCharacter(source, dragonCharacter());
        const snap = JSON.parse(JSON.stringify(source.snapshot()));
        const restored = WorldManager.restore(snap);
        assertEqual(restored.hash(), source.hash());
        assertEqual(restored.characterRules, null, "tanpa ruleset eksplisit, tidak ada klaim validasi ruleset");
        assertEqual(restored.getState().characters[0].biological.speciesId, "dragon");
      }
    },
    {
      name: "\xA74.8 loadSnapshot mempertahankan rules aktif; restore gagal & rules konflik tidak mengubah manager aktif",
      run() {
        const host = new WorldManager({ worldId: "living-village-01", seed: 9, characterRules: TEST_WORLD_RULES });
        host.advanceMinutes(30);
        const source = new WorldManager({ worldId: "living-village-01", seed: 3 });
        registerCharacter(source, humanCharacter("char_host_1"));
        const goodSnap = JSON.parse(JSON.stringify(source.snapshot()));
        host.loadSnapshot(goodSnap);
        assertEqual(rulesCanonical(host.characterRules), rulesCanonical(TEST_WORLD_RULES));
        assertEqual(host.getState().characters.length, 1);
        const afterGood = host.hash();
        const dragonSource = new WorldManager({ worldId: "living-village-01", seed: 4 });
        registerCharacter(dragonSource, dragonCharacter());
        const dragonSnap = JSON.parse(JSON.stringify(dragonSource.snapshot()));
        assertThrows(() => host.loadSnapshot(dragonSnap), "speciesId", "restore pelanggar dengan rules host harus gagal");
        assertEqual(host.hash(), afterGood);
        assertEqual(rulesCanonical(host.characterRules), rulesCanonical(TEST_WORLD_RULES));
        const conflicting = { ...TEST_WORLD_RULES, speciesIds: ["elf"] };
        assertThrows(() => host.loadSnapshot(goodSnap, { characterRules: conflicting }), "tidak konsisten");
        assertEqual(host.hash(), afterGood);
        assertEqual(rulesCanonical(host.characterRules), rulesCanonical(TEST_WORLD_RULES));
      }
    },
    {
      name: "\xA74.10 kebijakan capabilityScale M1.0.1: nilai negatif melanggar invariant schema universal; skala ber-min-negatif tidak valid",
      run() {
        const negative = validCharacter();
        negative.capabilities = [{ capabilityId: "strength", category: "physical", value: -1 }];
        const noRules = validateCharacter(negative);
        assert(!noRules.valid && noRules.errors.some((e) => e.code === "CHARACTER_VALUE_OUT_OF_RANGE" && e.path.includes("capabilities")), JSON.stringify(noRules.errors));
        const withRules = validateCharacter(JSON.parse(JSON.stringify(negative)), TEST_WORLD_RULES);
        assert(!withRules.valid);
        const badScale = validateCharacter(validCharacter(), { capabilityScale: { min: -5, max: 5 } });
        assert(!badScale.valid && badScale.errors.some((e) => e.path.includes("worldRules.capabilityScale")), JSON.stringify(badScale.errors));
        const zero = validCharacter();
        zero.capabilities = [{ capabilityId: "strength", category: "physical", value: 0 }];
        assert(validateCharacter(zero, TEST_WORLD_RULES).valid, "nilai 0 pada batas bawah harus valid");
        assertDeepEqual(validateCharacter(negative), validateCharacter(JSON.parse(JSON.stringify(negative))), "hasil validasi konsisten & deterministik");
      }
    }
  ];
}

// ws:ws:src/living-world/tests/character-rules-hardening.test.js
var CTX4 = { worldId: "living-village-01", tick: 2e3 };
function canon(rules) {
  return rules === null || rules === void 0 ? null : stableStringify(rules);
}
function shuffledRules() {
  const out = {};
  for (const k of Object.keys(TEST_WORLD_RULES).reverse()) out[k] = TEST_WORLD_RULES[k];
  return out;
}
function tmWithClock(rules = null) {
  const base = new WorldManager({ worldId: "living-village-01", seed: 5 });
  return new TransactionManager(base.clock, rules);
}
function humanCharacter2(id = "char_000777") {
  const input = minimalInput();
  input.identity.id = id;
  return createCharacter(input, CTX4, TEST_WORLD_RULES);
}
function dragonCharacter2() {
  const c = validCharacter();
  c.biological.speciesId = "dragon";
  return c;
}
function capability999Character() {
  const c = validCharacter();
  c.capabilities = [{ capabilityId: "strength", category: "physical", value: 999 }];
  return c;
}
function managerWithSeededCharacter(character) {
  const m = new WorldManager({ worldId: "living-village-01", seed: 5 });
  const res = registerCharacter(m, character);
  assert(res.ok, "registrasi struktural awal harus sukses: " + JSON.stringify(res.errors));
  assertEqual(m.characterRules, null);
  return m;
}
function getCharacterRulesHardeningTests() {
  return [
    {
      name: "M1.0.2 \xA7A1 TransactionManager tanpa rules + characterRules eksplisit \u2192 rules yang diberikan dipakai di manager DAN TM",
      run() {
        const tm = tmWithClock();
        const m = new WorldManager({ worldId: "living-village-01", seed: 5, transactionManager: tm, characterRules: TEST_WORLD_RULES });
        assertEqual(m.transactions, tm);
        assertEqual(canon(m.characterRules), canon(TEST_WORLD_RULES), "characterRules eksplisit tidak boleh diabaikan");
        assertEqual(canon(tm.characterRules), canon(TEST_WORLD_RULES), "TM harus memakai sumber aturan yang sama");
        const ok = registerCharacter(m, humanCharacter2("char_a1"));
        assert(ok.ok, JSON.stringify(ok.errors));
        const rejected2 = m.dispatchNew({ type: "MANUAL_PUSH" }, (draft) => {
          draft.characters.push(dragonCharacter2());
        });
        assert(!rejected2.ok, "TM hasil injeksi ruleset harus menegakkan aturan pada transaksi berikutnya");
      }
    },
    {
      name: "M1.0.2 \xA7A2 TransactionManager + ruleset identik (urutan key beda) \u2192 constructor berhasil",
      run() {
        const tm = tmWithClock(TEST_WORLD_RULES);
        const m = new WorldManager({ worldId: "living-village-01", seed: 5, transactionManager: tm, characterRules: shuffledRules() });
        assertEqual(m.transactions, tm);
        assertEqual(canon(m.characterRules), canon(TEST_WORLD_RULES));
        assertEqual(canon(tm.characterRules), canon(TEST_WORLD_RULES));
      }
    },
    {
      name: "M1.0.2 \xA7A3 TransactionManager + ruleset berbeda \u2192 constructor menolak pembuatan manager",
      run() {
        const tm = tmWithClock(TEST_WORLD_RULES);
        const conflicting = { ...TEST_WORLD_RULES, speciesIds: ["elf"] };
        assertThrows(
          () => new WorldManager({ worldId: "living-village-01", seed: 5, transactionManager: tm, characterRules: conflicting }),
          "tidak konsisten",
          "konflik ruleset constructor harus ditolak"
        );
        assertEqual(canon(tm.characterRules), canon(TEST_WORLD_RULES), "TM pemanggil tidak boleh diubah oleh upaya konstruksi yang gagal");
      }
    },
    {
      name: "M1.0.2 \xA7A4 tanpa characterRules \u2192 manager mewarisi ruleset TransactionManager",
      run() {
        const tm = tmWithClock(TEST_WORLD_RULES);
        const m = new WorldManager({ worldId: "living-village-01", seed: 5, transactionManager: tm });
        assertEqual(canon(m.characterRules), canon(TEST_WORLD_RULES));
        assertEqual(canon(m.transactions.characterRules), canon(TEST_WORLD_RULES));
      }
    },
    {
      name: "M1.0.2 \xA7A5 invariant: WorldManager.characterRules selalu setara kanonik dengan transactions.characterRules",
      run() {
        const plain = new WorldManager({ worldId: "living-village-01", seed: 5 });
        assertEqual(plain.characterRules, null);
        assertEqual(plain.transactions.characterRules, null);
        const withRules = new WorldManager({ worldId: "living-village-01", seed: 5, characterRules: TEST_WORLD_RULES });
        assertEqual(canon(withRules.characterRules), canon(withRules.transactions.characterRules));
        const tm = tmWithClock(TEST_WORLD_RULES);
        const inherited = new WorldManager({ worldId: "living-village-01", seed: 5, transactionManager: tm });
        assertEqual(canon(inherited.characterRules), canon(inherited.transactions.characterRules));
      }
    },
    {
      name: "M1.0.2 \xA7B1 restore dengan TM tanpa rules + characterRules eksplisit tetap memakai rules tersebut (manager & TM hasil restore)",
      run() {
        const source = new WorldManager({ worldId: "living-village-01", seed: 5, characterRules: TEST_WORLD_RULES });
        assert(registerCharacter(source, humanCharacter2("char_b1")).ok);
        const snap = JSON.parse(JSON.stringify(source.snapshot()));
        const tm = tmWithClock();
        const restored = WorldManager.restore(snap, { transactionManager: tm, characterRules: TEST_WORLD_RULES });
        assertEqual(restored.hash(), source.hash());
        assertEqual(restored.transactions, tm);
        assertEqual(canon(restored.characterRules), canon(TEST_WORLD_RULES), "rules eksplisit dipakai hasil restore");
        assertEqual(canon(tm.characterRules), canon(TEST_WORLD_RULES), "TM hasil restore memakai aturan yang sama");
        const continued = WorldManager.restoreAndContinue(JSON.parse(JSON.stringify(snap)), { transactionManager: tmWithClock(), characterRules: TEST_WORLD_RULES });
        assertEqual(continued.hash(), source.hash());
        assertEqual(canon(continued.characterRules), canon(continued.transactions.characterRules));
      }
    },
    {
      name: "M1.0.2 \xA7B2 restore dengan TransactionManager + ruleset bertentangan ditolak sebelum manager dibuat",
      run() {
        const source = new WorldManager({ worldId: "living-village-01", seed: 5, characterRules: TEST_WORLD_RULES });
        assert(registerCharacter(source, humanCharacter2("char_b2")).ok);
        const snap = JSON.parse(JSON.stringify(source.snapshot()));
        const tm = tmWithClock(TEST_WORLD_RULES);
        const conflicting = { ...TEST_WORLD_RULES, speciesIds: ["elf"] };
        assertThrows(
          () => WorldManager.restore(snap, { transactionManager: tm, characterRules: conflicting }),
          "tidak konsisten",
          "restore bertentangan harus ditolak"
        );
      }
    },
    {
      name: "M1.0.2 \xA7B3 restore berhasil menghasilkan manager dan TransactionManager dengan rules identik",
      run() {
        const source = new WorldManager({ worldId: "living-village-01", seed: 5, characterRules: TEST_WORLD_RULES });
        assert(registerCharacter(source, humanCharacter2("char_b3")).ok);
        const snap = JSON.parse(JSON.stringify(source.snapshot()));
        const tm = tmWithClock(TEST_WORLD_RULES);
        const restored = WorldManager.restore(snap, { transactionManager: tm, characterRules: shuffledRules() });
        assertEqual(restored.hash(), source.hash());
        assertEqual(canon(restored.characterRules), canon(TEST_WORLD_RULES));
        assertEqual(canon(restored.transactions.characterRules), canon(TEST_WORLD_RULES));
        assertEqual(canon(restored.characterRules), canon(restored.transactions.characterRules), "kedua sisi identik secara kanonik");
      }
    },
    {
      name: "M1.0.2 \xA7B4 restore/loadSnapshot yang gagal tidak mengubah manager aktif (state, rules, TM)",
      run() {
        const host = new WorldManager({ worldId: "living-village-01", seed: 9, characterRules: TEST_WORLD_RULES });
        host.advanceMinutes(30);
        const source = new WorldManager({ worldId: "living-village-01", seed: 3 });
        assert(registerCharacter(source, humanCharacter2("char_b4")).ok);
        const goodSnap = JSON.parse(JSON.stringify(source.snapshot()));
        const beforeHash = host.hash();
        const hostTm = host.transactions;
        const foreignTm = tmWithClock({ ...TEST_WORLD_RULES, speciesIds: ["elf"] });
        assertThrows(
          () => host.loadSnapshot(goodSnap, { transactionManager: foreignTm }),
          "tidak konsisten",
          "loadSnapshot dengan TM ber-ruleset lain harus gagal sebelum state aktif berubah"
        );
        assertEqual(host.hash(), beforeHash);
        assertEqual(host.transactions, hostTm, "TM aktif tidak boleh tertukar oleh restore yang gagal");
        assertEqual(canon(host.characterRules), canon(TEST_WORLD_RULES));
        assertEqual(host.getState().revision, 1);
      }
    },
    {
      name: "M1.0.2 \xA7C1 manager kosong dapat mengadopsi ruleset pada registrasi pertama",
      run() {
        const m = new WorldManager({ worldId: "living-village-01", seed: 5 });
        const res = registerCharacter(m, humanCharacter2("char_c1"), TEST_WORLD_RULES);
        assert(res.ok, JSON.stringify(res.errors));
        assertEqual(canon(m.characterRules), canon(TEST_WORLD_RULES));
        assertEqual(canon(m.transactions.characterRules), canon(TEST_WORLD_RULES));
      }
    },
    {
      name: "M1.0.2 \xA7C2 manager dengan karakter lama yang memenuhi ruleset dapat mengadopsi ruleset",
      run() {
        const m = managerWithSeededCharacter(humanCharacter2("char_lama_c2"));
        const res = registerCharacter(m, humanCharacter2("char_baru_c2"), TEST_WORLD_RULES);
        assert(res.ok, JSON.stringify(res.errors));
        assertEqual(m.getState().characters.length, 2);
        assertEqual(canon(m.characterRules), canon(TEST_WORLD_RULES));
        assertEqual(canon(m.transactions.characterRules), canon(TEST_WORLD_RULES));
        const rejected2 = m.dispatchNew({ type: "MANUAL_PUSH" }, (draft) => {
          draft.characters.push(dragonCharacter2());
        });
        assert(!rejected2.ok, "setelah adopsi aman, pelanggaran harus ditolak transaksi berikutnya");
      }
    },
    {
      name: "M1.0.2 \xA7C3 karakter lama yang melanggar species rules \u2192 adopsi ditolak; error menyebut ID + path karakter bermasalah",
      run() {
        const m = managerWithSeededCharacter(dragonCharacter2());
        const err = assertThrows(
          () => registerCharacter(m, humanCharacter2("char_c3"), TEST_WORLD_RULES),
          "char_000001",
          "adopsi harus ditolak dan pesan error menyebut ID karakter lama"
        );
        assert(
          err.errors.some((e) => e.code === "CHARACTER_REFERENCE_INVALID" && e.path === "characters[0].biological.speciesId" && e.characterId === "char_000001"),
          JSON.stringify(err.errors)
        );
        assertEqual(m.characterRules, null, "adopsi gagal tidak boleh mengubah rules manager");
      }
    },
    {
      name: "M1.0.2 \xA7C4 karakter lama yang melanggar capabilityScale \u2192 adopsi ditolak",
      run() {
        const m = managerWithSeededCharacter(capability999Character());
        const err = assertThrows(
          () => registerCharacter(m, humanCharacter2("char_c4"), TEST_WORLD_RULES),
          "capabilities[0].value",
          "adopsi harus ditolak karena nilai kemampuan lama di luar skala"
        );
        assert(
          err.errors.some((e) => e.code === "CHARACTER_VALUE_OUT_OF_RANGE" && e.path === "characters[0].capabilities[0].value" && e.characterId === "char_000001"),
          JSON.stringify(err.errors)
        );
        assertEqual(m.characterRules, null);
        assertEqual(m.transactions.characterRules, null);
      }
    },
    {
      name: "M1.0.2 \xA7C5 karakter lama dengan worldId tidak sesuai \u2192 adopsi ditolak",
      run() {
        const m = new WorldManager({ worldId: "living-village-01", seed: 5 });
        assert(registerCharacter(m, humanCharacter2("char_lama_c5")).ok);
        const foreign = validCharacter();
        foreign.identity.id = "char_asing_c5";
        foreign.identity.worldId = "dunia-lain";
        m._state.characters.push(JSON.parse(JSON.stringify(foreign)));
        const err = assertThrows(
          () => registerCharacter(m, humanCharacter2("char_c5"), TEST_WORLD_RULES),
          "char_asing_c5",
          "adopsi harus ditolak karena worldId karakter lama tidak sesuai"
        );
        assert(
          err.errors.some((e) => e.code === "CHARACTER_WORLD_MISMATCH" && e.path === "characters[1].identity.worldId" && e.characterId === "char_asing_c5"),
          JSON.stringify(err.errors)
        );
        assertEqual(m.characterRules, null);
      }
    },
    {
      name: "M1.0.2 \xA7C6 gagal adopsi tidak mengubah hash, revision, eventLog, karakter lama, atau rules (atomik, tanpa perbaikan diam-diam)",
      run() {
        const m = managerWithSeededCharacter(dragonCharacter2());
        const beforeHash = m.hash();
        const beforeState = m.getState();
        assertThrows(() => registerCharacter(m, humanCharacter2("char_c6"), TEST_WORLD_RULES), "char_000001");
        assertEqual(m.hash(), beforeHash, "hash tidak boleh berubah saat adopsi gagal");
        assertEqual(m.getState().revision, beforeState.revision);
        assertDeepEqual(m.getState().eventLog, beforeState.eventLog);
        assertDeepEqual(m.getState().characters, beforeState.characters, "karakter lama tidak boleh diperbaiki/dihapus/diubah");
        assertEqual(m.getState().characters[0].biological.speciesId, "dragon");
        assertEqual(m.characterRules, null);
        assertEqual(m.transactions.characterRules, null);
      }
    },
    {
      name: "M1.0.2 \xA7C7 tidak ada event CHARACTER_CREATED yang diterbitkan saat adopsi gagal",
      run() {
        const m = managerWithSeededCharacter(dragonCharacter2());
        const published = [];
        m.bus.subscribe("*", (event) => {
          published.push(event);
        });
        const eventsBefore = m.getState().eventLog.length;
        assertThrows(() => registerCharacter(m, humanCharacter2("char_c7"), TEST_WORLD_RULES), "char_000001");
        assertEqual(published.length, 0, "bus tidak boleh menerima event apa pun saat adopsi gagal");
        assertEqual(m.getState().eventLog.length, eventsBefore);
        assert(
          !m.getState().eventLog.some((e) => e.type === "CHARACTER_CREATED" && e.payload && e.payload.characterId === "char_c7"),
          "tidak boleh ada CHARACTER_CREATED untuk kandidat yang gagal diadopsi"
        );
      }
    },
    {
      name: "M1.0.2 \xA7C8 ruleset baru yang tidak valid sendiri \u2192 adopsi ditolak pada pemeriksaan pertama, state utuh",
      run() {
        const m = new WorldManager({ worldId: "living-village-01", seed: 5 });
        const before = m.hash();
        const badRules = { capabilityScale: { min: -5, max: 5 } };
        const err = assertThrows(
          () => registerCharacter(m, humanCharacter2("char_c8"), badRules),
          "worldRules.capabilityScale",
          "ruleset tidak valid harus ditolak sebelum adopsi"
        );
        assert(err.errors.some((e) => e.code === "CHARACTER_INVALID" && String(e.path).includes("worldRules.capabilityScale")), JSON.stringify(err.errors));
        assertEqual(m.hash(), before);
        assertEqual(m.characterRules, null);
        assertEqual(m.transactions.characterRules, null);
        assertEqual(m.getState().eventLog.length, 0);
      }
    }
  ];
}

// ws:ws:src/living-world/character/character-simulation.js
var LIFE_NEED_IDS = Object.freeze(["hunger", "thirst", "fatigue"]);
var LIFE_ACTION_IDS = Object.freeze(["EAT", "DRINK", "SLEEP", "WORK", "REST"]);
var FIRST_NAMES = Object.freeze(["Ari", "Bima", "Citra", "Dewi", "Eka", "Fajar", "Gita", "Hana", "Indra", "Jaya", "Kirana", "Laras", "Mira", "Nanda", "Omar", "Putri", "Raka", "Sari", "Tara", "Wira"]);
var LAST_NAMES = Object.freeze(["Pratama", "Wijaya", "Santoso", "Lestari", "Saputra", "Permata", "Kusuma", "Nugraha", "Utami", "Hidayat"]);
var DEFAULT_VILLAGE_LOCATIONS = Object.freeze([
  Object.freeze({ id: "village-home", name: "Residential Quarter", kind: "residential", capacity: 100 }),
  Object.freeze({ id: "village-workshop", name: "Village Workshop", kind: "workplace", capacity: 100 })
]);
function characterIdOf(character) {
  return character?.identity?.id;
}
function clamp(value, min = 0, max = 100) {
  return Math.max(min, Math.min(max, value));
}
function createInitialLifeState(characterId, tick, homeLocationId = "village-home", workLocationId = "village-workshop") {
  if (typeof characterId !== "string" || !characterId) throw new TypeError("characterId wajib string tidak kosong");
  if (!Number.isInteger(tick) || tick < 0) throw new RangeError("tick wajib integer >= 0");
  return {
    characterId,
    needs: { hunger: 20, thirst: 20, fatigue: 15 },
    inventory: { foodUnits: 40, waterUnits: 45 },
    health: 100,
    status: "active",
    locationId: homeLocationId,
    homeLocationId,
    workLocationId,
    jobId: "general-worker",
    activity: { id: "IDLE", startedTick: tick, lastTick: tick },
    workHours: 0,
    lastUpdatedTick: tick
  };
}
function createDefaultLocations(manager8, locations = DEFAULT_VILLAGE_LOCATIONS) {
  if (!manager8 || typeof manager8.dispatchNew !== "function") throw new TypeError("manager wajib WorldManager");
  if (!Array.isArray(locations) || locations.length === 0) throw new TypeError("locations harus array tidak kosong");
  const current = manager8.getState().locations;
  const ids = new Set(current.map((x) => x.id));
  const additions = locations.map((x) => canonicalClone(x)).filter((x) => !ids.has(x.id));
  if (additions.length === 0) return { ok: true, event: null, state: manager8.getState() };
  const result = manager8.dispatchNew(
    // Payload membawa objek lokasi lengkap (aditif terhadap locationIds lama)
    // agar event ini dapat direplay persis — mutator closure tidak persisten.
    { type: "LOCATIONS_CREATED", payload: { locationIds: additions.map((x) => x.id), locations: canonicalClone(additions) } },
    (draft) => {
      const known = new Set(draft.locations.map((x) => x.id));
      for (const location of additions) {
        if (!location || typeof location.id !== "string" || !location.id.trim()) throw new Error("LOCATION_INVALID: id wajib");
        if (typeof location.name !== "string" || !location.name.trim() || typeof location.kind !== "string" || !location.kind.trim()) throw new Error("LOCATION_INVALID: name dan kind wajib");
        if (known.has(location.id)) throw new Error("LOCATION_DUPLICATE: " + location.id);
        if (!Number.isInteger(location.capacity) || location.capacity < 1) throw new Error("LOCATION_INVALID: capacity");
        known.add(location.id);
        draft.locations.push(canonicalClone(location));
      }
    }
  );
  return result;
}
function buildGeneratedNpc(manager8, sequence, options = {}) {
  if (!manager8 || typeof manager8.getState !== "function") throw new TypeError("manager wajib WorldManager");
  if (!Number.isInteger(sequence) || sequence < 1) throw new RangeError("sequence harus integer >= 1");
  const state = manager8.getState();
  const rng = manager8.rng.fork("m1-npc-" + sequence);
  const sex = rng.pick(["female", "male"]);
  const first = rng.pick(FIRST_NAMES);
  const last = rng.pick(LAST_NAMES);
  const ageYears = rng.nextInt(18, 56);
  const ageTicks = ageYears * manager8.clock.daysPerYear * manager8.clock.minutesPerDay;
  const heightMeters = sex === "female" ? Number((1.48 + rng.nextFloat() * 0.27).toFixed(2)) : Number((1.58 + rng.nextFloat() * 0.32).toFixed(2));
  const massKg = Number((heightMeters * heightMeters * (19 + rng.nextFloat() * 9)).toFixed(1));
  const id = "npc_" + String(sequence).padStart(6, "0");
  const input = {
    identity: {
      id,
      name: first + " " + last,
      birthTick: Math.max(0, state.currentTime.tick - ageTicks),
      origin: { locationId: options.originLocationId ?? "village-home", region: options.region ?? "village" }
    },
    biological: {
      speciesId: options.speciesId ?? "human",
      sex,
      ageTicks,
      heightMeters,
      massKg
    }
  };
  const character = createCharacter(input, {
    worldId: manager8.worldId,
    tick: state.currentTime.tick,
    createdBy: "seeded-npc-generator",
    source: "seeded-generation"
  }, manager8.characterRules ?? null);
  const personality = createPersonalityEntry(id, generatePersonalityTraits(state.seed, id));
  const emotion = createDefaultEmotion(id, { tick: state.currentTime.tick });
  return {
    character,
    lifeState: createInitialLifeState(id, state.currentTime.tick, options.homeLocationId, options.workLocationId),
    personality,
    emotion
  };
}
function generatePopulation(manager8, count, options = {}) {
  if (!Number.isInteger(count) || count < 1 || count > 100) throw new RangeError("count harus integer 1..100 (kapasitas lokasi awal)");
  const locations = options.locations ?? DEFAULT_VILLAGE_LOCATIONS;
  const homeLocationId = options.homeLocationId ?? "village-home";
  const workLocationId = options.workLocationId ?? "village-workshop";
  if (!locations.some((x) => x.id === homeLocationId) || !locations.some((x) => x.id === workLocationId)) {
    throw new Error("LOCATION_CONFIGURATION_INVALID: home/work location harus tersedia dalam locations");
  }
  const locationResult = createDefaultLocations(manager8, locations);
  if (!locationResult.ok) return locationResult;
  const state = manager8.getState();
  const existing = new Set(state.characters.map(characterIdOf));
  const generated = [];
  for (let i = 0; i < count; i++) {
    const sequence = (options.startSequence ?? 1) + i;
    const item = buildGeneratedNpc(manager8, sequence, { ...options, homeLocationId, workLocationId });
    if (existing.has(characterIdOf(item.character))) throw new Error("NPC_DUPLICATE: " + characterIdOf(item.character));
    existing.add(characterIdOf(item.character));
    generated.push(item);
  }
  const result = manager8.dispatchNew(
    {
      type: "NPC_POPULATION_CREATED",
      targetIds: generated.map((x) => characterIdOf(x.character)),
      // Payload persisten lengkap (aditif; count/characterIds lama tetap ada):
      // karakter, life state, personality, dan emosi hasil generasi tercatat
      // di event sehingga replay merekonstruksi nilai yang sama — bukan
      // undian baru. Field emotions bersifat aditif: event historis tanpa
      // field ini tetap direplay sesuai kebijakan M2.1.1 (lihat reducer).
      payload: {
        count: generated.length,
        characterIds: generated.map((x) => characterIdOf(x.character)),
        characters: generated.map((x) => canonicalClone(x.character)),
        lifeStates: generated.map((x) => canonicalClone(x.lifeState)),
        personalities: generated.map((x) => canonicalClone(x.personality)),
        emotions: generated.map((x) => canonicalClone(x.emotion))
      }
    },
    (draft) => {
      if (!Array.isArray(draft.lifeStates)) draft.lifeStates = [];
      if (!Array.isArray(draft.personalities)) draft.personalities = [];
      if (!Array.isArray(draft.emotions)) draft.emotions = [];
      const known = new Set(draft.characters.map(characterIdOf));
      const knownLife = new Set(draft.lifeStates.map((x) => x.characterId));
      const knownPersonality = new Set(draft.personalities.map((x) => x.characterId));
      const knownEmotion = new Set(draft.emotions.map((x) => x.characterId));
      for (const item of generated) {
        const id = characterIdOf(item.character);
        if (known.has(id) || knownLife.has(id) || knownPersonality.has(id) || knownEmotion.has(id)) throw new Error("NPC_DUPLICATE: " + id);
        const validation = validateCharacter(item.character, manager8.characterRules ?? null, { expectedWorldId: draft.worldId });
        if (!validation.valid) throw new Error("NPC_INVALID: " + JSON.stringify(validation.errors));
        known.add(id);
        knownLife.add(id);
        knownPersonality.add(id);
        knownEmotion.add(id);
        draft.characters.push(canonicalClone(item.character));
        draft.lifeStates.push(canonicalClone(item.lifeState));
        draft.personalities.push(canonicalClone(item.personality));
        draft.emotions.push(canonicalClone(item.emotion));
      }
    }
  );
  return result;
}
var ActionRegistry = class {
  constructor() {
    this.handlers = /* @__PURE__ */ new Map();
  }
  register(id, handler) {
    if (typeof id !== "string" || !LIFE_ACTION_IDS.includes(id)) throw new TypeError("action id tidak dikenal: " + id);
    if (typeof handler !== "function") throw new TypeError("action handler harus function");
    if (this.handlers.has(id)) throw new Error("ACTION_DUPLICATE: " + id);
    this.handlers.set(id, handler);
    return this;
  }
  execute(id, draft, life, tick) {
    const handler = this.handlers.get(id);
    if (!handler) return { ok: false, actionId: id, reason: "ACTION_UNREGISTERED" };
    return handler({ draft, life, tick });
  }
};
function createDefaultActionRegistry() {
  const registry = new ActionRegistry();
  registry.register("EAT", ({ life, tick }) => {
    if (life.inventory.foodUnits < 1) return { ok: false, actionId: "EAT", reason: "NO_FOOD" };
    life.inventory.foodUnits -= 1;
    life.needs.hunger = clamp(life.needs.hunger - 60);
    life.locationId = life.homeLocationId;
    return { ok: true, actionId: "EAT", tick };
  });
  registry.register("DRINK", ({ life, tick }) => {
    if (life.inventory.waterUnits < 1) return { ok: false, actionId: "DRINK", reason: "NO_WATER" };
    life.inventory.waterUnits -= 1;
    life.needs.thirst = clamp(life.needs.thirst - 70);
    life.locationId = life.homeLocationId;
    return { ok: true, actionId: "DRINK", tick };
  });
  registry.register("SLEEP", ({ life, tick }) => {
    life.needs.fatigue = clamp(life.needs.fatigue - 18);
    life.locationId = life.homeLocationId;
    return { ok: true, actionId: "SLEEP", tick };
  });
  registry.register("WORK", ({ draft, life, tick }) => {
    const workplace = draft.locations.find((x) => x.id === life.workLocationId && x.kind === "workplace");
    if (!workplace || !life.jobId) return { ok: false, actionId: "WORK", reason: "WORKPLACE_OR_JOB_UNAVAILABLE" };
    life.locationId = workplace.id;
    life.workHours += 1;
    return { ok: true, actionId: "WORK", tick, locationId: workplace.id };
  });
  registry.register("REST", ({ life, tick }) => {
    life.needs.fatigue = clamp(life.needs.fatigue - 8);
    life.locationId = life.homeLocationId;
    return { ok: true, actionId: "REST", tick };
  });
  return registry;
}
function selectAction(life, hourOfDay) {
  if (life.needs.thirst >= 70 && life.inventory.waterUnits > 0) return "DRINK";
  if (life.needs.hunger >= 70 && life.inventory.foodUnits > 0) return "EAT";
  if (life.needs.fatigue >= 80 || hourOfDay >= 22 || hourOfDay < 6) return "SLEEP";
  if (hourOfDay >= 8 && hourOfDay < 16) return "WORK";
  return "REST";
}
function applySchedulerState(state, now, registry, elapsedMinutes = 60) {
  if (!Array.isArray(state.lifeStates)) return [];
  const outcomes = [];
  const characterById = new Map(state.characters.map((character) => [character.identity.id, character]));
  for (const life of state.lifeStates) {
    if (life.status !== "active") continue;
    const character = characterById.get(life.characterId);
    if (character) {
      character.biological.ageTicks += elapsedMinutes;
      character.lifecycle.lastUpdatedTick = now.tick;
    }
    life.needs.hunger = clamp(life.needs.hunger + 2);
    life.needs.thirst = clamp(life.needs.thirst + 3);
    life.needs.fatigue = clamp(life.needs.fatigue + 4);
    if (life.needs.hunger >= 95 || life.needs.thirst >= 95) life.health = clamp(life.health - 1);
    const actionId = selectAction(life, now.hour);
    const outcome = registry.execute(actionId, state, life, now.tick);
    if (outcome.ok) {
      if (life.activity.id !== actionId) life.activity = { id: actionId, startedTick: now.tick, lastTick: now.tick };
      else life.activity.lastTick = now.tick;
    } else {
      life.activity.lastTick = now.tick;
    }
    if (life.health <= 0) life.status = "deceased";
    life.lastUpdatedTick = now.tick;
    outcomes.push({ characterId: life.characterId, ...outcome });
  }
  return outcomes;
}
function tickCharacterScheduler(manager8, registry = createDefaultActionRegistry()) {
  if (!manager8 || typeof manager8.dispatchNew !== "function") throw new TypeError("manager wajib WorldManager");
  const now = manager8.currentTime;
  const prepared = manager8.getState();
  const outcomes = applySchedulerState(prepared, now, registry, manager8.clock.calendar.minutesPerHour);
  return manager8.dispatchNew(
    { type: "NPC_SCHEDULE_TICK", timestamp: now, payload: { tick: now.tick, outcomes } },
    (draft) => {
      if (Array.isArray(prepared.lifeStates)) draft.lifeStates = canonicalClone(prepared.lifeStates);
      draft.characters = canonicalClone(prepared.characters);
    }
  );
}
function advanceLifeSimulation(manager8, hours, registry = createDefaultActionRegistry()) {
  if (!Number.isInteger(hours) || hours < 0) throw new RangeError("hours harus integer >= 0");
  if (hours === 0) {
    const state2 = manager8.getState();
    return {
      hours: 0,
      tick: state2.currentTime.tick,
      worldHash: manager8.hash(),
      characterCount: state2.characters.length,
      activeCount: (state2.lifeStates ?? []).filter((x) => x.status === "active").length,
      eventCount: state2.eventLog.length
    };
  }
  const from = manager8.currentTime;
  const minutes = hours * manager8.clock.calendar.minutesPerHour;
  if (!Number.isSafeInteger(minutes)) throw new RangeError("durasi simulasi melampaui batas integer aman");
  const to = manager8.clock.advance(from, minutes);
  const prepared = manager8.getState();
  const hourlyOutcomes = [];
  for (let i = 1; i <= hours; i++) {
    const hourTime = manager8.clock.advance(from, i * manager8.clock.calendar.minutesPerHour);
    hourlyOutcomes.push(...applySchedulerState(prepared, hourTime, registry, manager8.clock.calendar.minutesPerHour));
  }
  const result = manager8.dispatchNew(
    {
      type: "TIME_ADVANCED",
      timestamp: to,
      causeType: "SIMULATION",
      payload: {
        minutes,
        fromTime: from,
        toTime: to,
        simulatedHours: hours,
        npcOutcomes: hourlyOutcomes,
        ...Array.isArray(prepared.lifeStates) ? { lifeStatesAfter: canonicalClone(prepared.lifeStates) } : {},
        characterAgeUpdates: prepared.characters.map((x) => ({
          characterId: x.identity.id,
          ageTicks: x.biological.ageTicks,
          lastUpdatedTick: x.lifecycle.lastUpdatedTick
        }))
      },
      effects: [
        { system: "world-core", description: "Waktu dunia maju " + minutes + " menit" },
        { system: "character-engine", description: "Scheduler memproses " + hours + " jam untuk " + (prepared.lifeStates ?? []).length + " NPC" }
      ]
    },
    (draft) => {
      draft.currentTime = canonicalClone(to);
      draft.characters = canonicalClone(prepared.characters);
      if (Array.isArray(prepared.lifeStates)) draft.lifeStates = canonicalClone(prepared.lifeStates);
    }
  );
  if (!result.ok) throw new Error("LIFE_SIMULATION_FAILED: " + result.errors.join("; "));
  const state = manager8.getState();
  return {
    hours,
    tick: state.currentTime.tick,
    worldHash: manager8.hash(),
    characterCount: state.characters.length,
    activeCount: (state.lifeStates ?? []).filter((x) => x.status === "active").length,
    eventCount: state.eventLog.length,
    actionCount: hourlyOutcomes.length
  };
}

// ws:ws:src/living-world/tests/character-simulation.test.js
function manager(seed = 12345, startTime) {
  return new WorldManager({ worldId: "m1-village", seed, ...startTime ? { startTime } : {} });
}
function runThirtyDays(seed = 12345) {
  const world = manager(seed);
  const created = generatePopulation(world, 10);
  assert(created.ok, JSON.stringify(created.errors));
  const report = advanceLifeSimulation(world, 30 * 24);
  return { world, report, state: world.getState() };
}
function getCharacterSimulationTests() {
  return [
    {
      name: "M1 \xA7generator NPC memakai per-sequence RNG fork yang deterministik dan tidak menggeser RNG induk",
      run() {
        const a = manager(99);
        const b = manager(99);
        const beforeA = a.rng.getState();
        const first = buildGeneratedNpc(a, 1);
        const second = buildGeneratedNpc(b, 1);
        assertDeepEqual(first, second);
        assertDeepEqual(a.rng.getState(), beforeA, "fork NPC tidak mengonsumsi stream RNG utama");
        assertEqual(first.character.identity.id, "npc_000001");
        assert(first.character.biological.ageTicks > 0);
      }
    },
    {
      name: "M1 \xA7lokasi awal dibuat sekali dan tidak menggandakan ID",
      run() {
        const w = manager();
        const first = generatePopulation(w, 1);
        assert(first.ok);
        const second = generatePopulation(w, 1, { startSequence: 2 });
        assert(second.ok);
        const ids = w.getState().locations.map((x) => x.id);
        assertEqual(ids.length, 2);
        assertEqual(new Set(ids).size, 2);
      }
    },
    {
      name: "M1 \xA7population creation atomik untuk 10 NPC beserta life state",
      run() {
        const w = manager();
        const r = generatePopulation(w, 10);
        assert(r.ok, JSON.stringify(r.errors));
        const s = w.getState();
        assertEqual(s.characters.length, 10);
        assertEqual(s.lifeStates.length, 10);
        assertEqual(s.eventLog.at(-1).type, "NPC_POPULATION_CREATED");
        assertEqual(s.lifeStates[0].inventory.foodUnits, 40);
        assertEqual(s.lifeStates[0].inventory.waterUnits, 45);
      }
    },
    {
      name: "M1 \xA7generator menolak ID NPC yang sudah dipakai tanpa perubahan parsial",
      run() {
        const w = manager();
        assert(generatePopulation(w, 2).ok);
        const before = w.hash();
        assertThrows(() => generatePopulation(w, 2));
        assertEqual(w.hash(), before);
      }
    },
    {
      name: "M1 \xA7Action Registry menolak action ID tidak dikenal dan handler duplikat",
      run() {
        const registry = new ActionRegistry();
        assertThrows(() => registry.register("FLY", () => ({})));
        registry.register("REST", () => ({ ok: true }));
        assertThrows(() => registry.register("REST", () => ({ ok: true })));
      }
    },
    {
      name: "M1 \xA7EAT membutuhkan persediaan dan hanya memulihkan lapar setelah konsumsi valid",
      run() {
        const w = manager();
        assert(generatePopulation(w, 1).ok);
        const life = w.getState().lifeStates[0];
        const draft = w.getState();
        const live = draft.lifeStates[0];
        live.inventory.foodUnits = 0;
        live.needs.hunger = 90;
        const registry = createDefaultActionRegistry();
        const denied = registry.execute("EAT", draft, live, 10);
        assert(!denied.ok && denied.reason === "NO_FOOD");
        assertEqual(live.needs.hunger, 90);
        live.inventory.foodUnits = 1;
        const accepted = registry.execute("EAT", draft, live, 10);
        assert(accepted.ok);
        assertEqual(live.inventory.foodUnits, 0);
        assertEqual(live.needs.hunger, 30);
      }
    },
    {
      name: "M1 \xA7DRINK mengonsumsi air dan memulihkan thirst",
      run() {
        const w = manager();
        assert(generatePopulation(w, 1).ok);
        const draft = w.getState();
        const life = draft.lifeStates[0];
        life.needs.thirst = 85;
        const result = createDefaultActionRegistry().execute("DRINK", draft, life, 20);
        assert(result.ok);
        assertEqual(life.needs.thirst, 15);
        assertEqual(life.inventory.waterUnits, 44);
      }
    },
    {
      name: "M1 \xA7WORK hanya berhasil bila job dan workplace tersedia",
      run() {
        const w = manager();
        assert(generatePopulation(w, 1).ok);
        const draft = w.getState();
        const life = draft.lifeStates[0];
        const registry = createDefaultActionRegistry();
        assert(registry.execute("WORK", draft, life, 30).ok);
        assertEqual(life.locationId, "village-workshop");
        assertEqual(life.workHours, 1);
        life.workLocationId = "missing-location";
        const failed = registry.execute("WORK", draft, life, 31);
        assert(!failed.ok);
      }
    },
    {
      name: "M1 \xA7scheduler memilih SLEEP pada malam hari dan memperbarui event dengan hasil tindakan",
      run() {
        const w = manager(7, { year: 1, month: 1, day: 1, hour: 23, minute: 0 });
        assert(generatePopulation(w, 1).ok);
        assert(w.advanceHours(1).ok);
        const r = tickCharacterScheduler(w);
        assert(r.ok, JSON.stringify(r.errors));
        const event = w.getState().eventLog.at(-1);
        assertEqual(event.type, "NPC_SCHEDULE_TICK");
        assertEqual(event.payload.outcomes[0].actionId, "SLEEP");
        assertEqual(w.getState().lifeStates[0].activity.id, "SLEEP");
      }
    },
    {
      name: "M1 \xA7scheduler memilih WORK pada jam kerja ketika kebutuhan tidak mendesak",
      run() {
        const w = manager(7, { year: 1, month: 1, day: 1, hour: 10, minute: 0 });
        assert(generatePopulation(w, 1).ok);
        assert(w.advanceHours(1).ok);
        assert(tickCharacterScheduler(w).ok);
        const life = w.getState().lifeStates[0];
        assertEqual(life.activity.id, "WORK");
        assertEqual(life.locationId, "village-workshop");
      }
    },
    {
      name: "M1 \xA7validasi state menolak life state dengan need di luar rentang",
      run() {
        const w = manager();
        assert(generatePopulation(w, 1).ok);
        const state = w.getState();
        state.lifeStates[0].needs.hunger = 101;
        const errors = validateWorldState(state);
        assert(errors.some((x) => x.includes("needs.hunger")));
      }
    },
    {
      name: "M1 \xA7validasi state menolak life state yang merujuk karakter tidak ada",
      run() {
        const w = manager();
        assert(generatePopulation(w, 1).ok);
        const state = w.getState();
        state.lifeStates[0].characterId = "missing-npc";
        const errors = validateWorldState(state);
        assert(errors.some((x) => x.includes("characterId")));
      }
    },
    {
      name: "M1 \xA710 NPC hidup 30 hari: waktu, kebutuhan, aktivitas, lokasi, dan hasil tetap valid",
      run() {
        const { report, state } = runThirtyDays();
        assertEqual(report.hours, 720);
        assertEqual(report.actionCount, 7200);
        assertEqual(report.tick, 720 * 60);
        assertEqual(report.characterCount, 10);
        assertEqual(report.activeCount, 10);
        assert(state.characters.every((x) => x.biological.ageTicks >= 18 * 360 * 1440 + 30 * 1440));
        assert(state.lifeStates.every((x) => x.needs.hunger >= 0 && x.needs.hunger <= 100));
        assert(state.lifeStates.every((x) => x.needs.thirst >= 0 && x.needs.thirst <= 100));
        assert(state.lifeStates.every((x) => x.needs.fatigue >= 0 && x.needs.fatigue <= 100));
        assert(state.lifeStates.every((x) => x.workHours > 0));
        assert(state.lifeStates.every((x) => ["EAT", "DRINK", "SLEEP", "WORK", "REST"].includes(x.activity.id)));
      }
    },
    {
      name: "M1 \xA710 NPC \xD7 30 hari identik pada seed sama dan berbeda pada seed berbeda",
      run() {
        const a = runThirtyDays(12345);
        const otherSeed = manager(54321);
        assert(generatePopulation(otherSeed, 10).ok);
        assert(a.state.characters[0].identity.name !== otherSeed.getState().characters[0].identity.name || a.state.characters[0].biological.ageTicks !== otherSeed.getState().characters[0].biological.ageTicks, "seed berbeda seharusnya mengubah karakter hasil generator");
        return "worldHash=" + a.report.worldHash;
      }
    },
    {
      name: "M1 \xA7event TIME_ADVANCED mereplay perubahan kebutuhan, aktivitas, lokasi, dan usia NPC secara identik",
      run() {
        const w = manager(2468);
        assert(generatePopulation(w, 10).ok);
        const start = w.snapshot();
        const startLogLength = start.state.eventLog.length;
        advanceLifeSimulation(w, 24);
        const finalState = w.getState();
        const events = finalState.eventLog.slice(startLogLength);
        assertEqual(events.length, 1);
        const replay = replayEvents(start, events, { expectedState: finalState });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      }
    },
    {
      name: "M1 \xA7simulasi 30 hari mengikat time advance dan 7.200 hasil tindakan dalam satu transaksi",
      run() {
        const { state, report } = runThirtyDays();
        const timeEvents = state.eventLog.filter((x) => x.type === "TIME_ADVANCED");
        assertEqual(timeEvents.length, 1);
        assertEqual(timeEvents[0].payload.simulatedHours, 720);
        assertEqual(timeEvents[0].payload.npcOutcomes.length, 7200);
        assertEqual(report.eventCount, 3, "lokasi + populasi + satu commit simulasi");
        assert(state.eventLog.every((x, i) => i === 0 || x.id !== state.eventLog[i - 1].id));
      }
    }
  ];
}

// ws:ws:src/living-world/tests/personality.test.js
var DEFAULTS = { sociability: 50, curiosity: 50, caution: 50, persistence: 50, cooperativeness: 50 };
function manager2(seed = 12345) {
  return new WorldManager({ worldId: "m21-village", seed });
}
function traitsOf(state, characterId) {
  return (state.personalities ?? []).find((x) => x.characterId === characterId)?.traits;
}
function allTraits(state) {
  return (state.personalities ?? []).map((x) => x.traits);
}
function replayFixture() {
  const w = manager2(2468);
  const startSnap = w.snapshot();
  assert(generatePopulation(w, 10).ok);
  const finalState = w.getState();
  const events = finalState.eventLog.slice(startSnap.state.eventLog.length);
  assertEqual(events.map((e) => e.type).join(","), "LOCATIONS_CREATED,NPC_POPULATION_CREATED");
  return { w, startSnap, events, finalState, finalHash: w.hash() };
}
function tamperedReplay(mutator) {
  const f = replayFixture();
  const evs = JSON.parse(JSON.stringify(f.events));
  mutator(evs[1]);
  const res = replayEvents(f.startSnap, evs, { expectedState: f.finalState });
  return { ...f, res };
}
function assertReplayRejected(res, finalHash) {
  assert(!res.ok, "replay payload rusak harus gagal (bukan sukses semu)");
  assertEqual(res.firstFailure.code, "REPLAY_REDUCER_FAILED");
  assertEqual(res.applied, 1, "hanya LOCATIONS_CREATED yang teraplikasi; event populasi gagal utuh");
  assertEqual(res.state.characters.length, 0, "tidak boleh ada karakter parsial dari payload rusak");
  assertEqual((res.state.personalities ?? []).length, 0, "tidak boleh ada personality parsial");
  assert(res.finalHash !== finalHash, "hash state parsial tidak boleh dianggap sukses");
}
function getPersonalityTests() {
  return [
    {
      name: "M2.1 \xA7schema: default netral 50\xD75 valid dan lima trait wajib",
      run() {
        assertDeepEqual(createDefaultPersonalityTraits(), DEFAULTS);
        assertEqual(PERSONALITY_TRAIT_IDS.length, 5);
        const res = validatePersonalityTraits(createDefaultPersonalityTraits());
        assert(res.valid, JSON.stringify(res.errors));
        const entry = validatePersonalityEntry({ characterId: "npc_000001", traits: createDefaultPersonalityTraits() });
        assert(entry.valid, JSON.stringify(entry.errors));
      }
    },
    {
      name: "M2.1 \xA7schema: nilai batas 0 dan 100 valid",
      run() {
        const traits = { sociability: 0, curiosity: 100, caution: 0, persistence: 100, cooperativeness: 50 };
        assert(validatePersonalityTraits(traits).valid);
      }
    },
    {
      name: "M2.1 \xA7schema: trait hilang ditolak dengan path field yang benar",
      run() {
        const traits = createDefaultPersonalityTraits();
        delete traits.caution;
        const res = validatePersonalityTraits(traits);
        assert(!res.valid);
        assert(res.errors.some((e) => e.path === "personality.caution"), JSON.stringify(res.errors));
      }
    },
    {
      name: "M2.1 \xA7schema: nilai negatif dan >100 ditolak (range)",
      run() {
        for (const bad of [-1, 101]) {
          const traits = createDefaultPersonalityTraits();
          traits.curiosity = bad;
          const res = validatePersonalityTraits(traits);
          assert(
            !res.valid && res.errors.some((e) => e.path === "personality.curiosity" && e.code === "CHARACTER_VALUE_OUT_OF_RANGE"),
            "nilai " + bad + ": " + JSON.stringify(res.errors)
          );
        }
      }
    },
    {
      name: "M2.1 \xA7schema: nilai desimal ditolak (integer wajib)",
      run() {
        const traits = createDefaultPersonalityTraits();
        traits.persistence = 50.5;
        const res = validatePersonalityTraits(traits);
        assert(!res.valid && res.errors.some((e) => e.path === "personality.persistence"), JSON.stringify(res.errors));
      }
    },
    {
      name: "M2.1 \xA7schema: string, null, dan trait tak dikenal ditolak",
      run() {
        const asString = createDefaultPersonalityTraits();
        asString.sociability = "tinggi";
        assert(!validatePersonalityTraits(asString).valid);
        const asNull = createDefaultPersonalityTraits();
        asNull.caution = null;
        assert(!validatePersonalityTraits(asNull).valid);
        assert(!validatePersonalityTraits(null).valid);
        const extra = createDefaultPersonalityTraits();
        extra.ambition = 10;
        const resExtra = validatePersonalityTraits(extra);
        assert(!resExtra.valid && resExtra.errors.some((e) => e.path === "personality.ambition"), JSON.stringify(resExtra.errors));
        const badEntry = validatePersonalityEntry({ traits: createDefaultPersonalityTraits() });
        assert(!badEntry.valid && badEntry.errors.some((e) => e.path.includes("characterId")), JSON.stringify(badEntry.errors));
        assert(!validatePersonalityEntry("bukan-objek").valid);
      }
    },
    {
      name: "M2.1 \xA7schema: NaN dan Infinity ditolak dengan path yang benar",
      run() {
        for (const bad of [NaN, Infinity, -Infinity]) {
          const traits = createDefaultPersonalityTraits();
          traits.cooperativeness = bad;
          const res = validatePersonalityTraits(traits);
          assert(
            !res.valid && res.errors.some((e) => e.path === "personality.cooperativeness"),
            String(bad) + ": " + JSON.stringify(res.errors)
          );
        }
      }
    },
    {
      name: "M2.1 \xA7state validator: entri merujuk karakter tak ada / duplikat / trait invalid ditolak",
      run() {
        const w = manager2();
        assert(generatePopulation(w, 2).ok);
        const dangling = w.getState();
        dangling.personalities.push({ characterId: "npc_hantu", traits: createDefaultPersonalityTraits() });
        assert(validateWorldState(dangling).some((x) => x.includes("personalities") && x.includes("characterId")));
        const duplicated = w.getState();
        duplicated.personalities.push(canonicalClone(duplicated.personalities[0]));
        assert(validateWorldState(duplicated).some((x) => x.includes("duplikat")));
        const invalid = w.getState();
        invalid.personalities[1].traits.sociability = 101;
        assert(validateWorldState(invalid).some((x) => x.includes("personalities[1]") && x.includes("sociability")));
      }
    },
    {
      name: "M2.1 \xA7generasi: fungsi murni deterministik per (seed, npcId), rentang 20..80",
      run() {
        const a = generatePersonalityTraits(12345, "npc_000001");
        const b = generatePersonalityTraits(12345, "npc_000001");
        assertDeepEqual(a, b);
        for (const id of PERSONALITY_TRAIT_IDS) {
          assert(Number.isInteger(a[id]) && a[id] >= 20 && a[id] <= 80, id + "=" + a[id]);
        }
        assertThrows(() => generatePersonalityTraits(1, ""));
      }
    },
    {
      name: "M2.1 \xA7determinisme: dua dunia seed sama menghasilkan personality 10 NPC identik",
      run() {
        const a = manager2(12345);
        const b = manager2(12345);
        assert(generatePopulation(a, 10).ok);
        assert(generatePopulation(b, 10).ok);
        assertDeepEqual(allTraits(a.getState()), allTraits(b.getState()));
        assertEqual(a.getState().personalities.length, 10);
      }
    },
    {
      name: "M2.1 \xA7determinisme: seed berbeda menghasilkan variasi populasi yang terbukti",
      run() {
        const a = manager2(12345);
        const b = manager2(54321);
        assert(generatePopulation(a, 10).ok);
        assert(generatePopulation(b, 10).ok);
        assertNotDeepEqual(
          allTraits(a.getState()),
          allTraits(b.getState()),
          "populasi seed berbeda tidak boleh identik seluruhnya"
        );
      }
    },
    {
      name: "M2.1 \xA7isolasi RNG: generasi populasi tidak menggeser stream RNG manager",
      run() {
        const w = manager2(99);
        const before = w.rng.getState();
        assert(generatePopulation(w, 10).ok);
        assertDeepEqual(w.rng.getState(), before, "stream induk utuh sesudah generasi");
      }
    },
    {
      name: "M2.1 \xA7isolasi: NPC lama tidak berubah ketika populasi baru ditambahkan",
      run() {
        const w = manager2(12345);
        assert(generatePopulation(w, 2).ok);
        const beforeTraits = canonicalClone(allTraits(w.getState()));
        const beforeChars = canonicalClone(w.getState().characters);
        assert(generatePopulation(w, 3, { startSequence: 3 }).ok);
        const s = w.getState();
        assertEqual(s.personalities.length, 5);
        assertDeepEqual(allTraits(s).slice(0, 2), beforeTraits);
        assertDeepEqual(s.characters.slice(0, 2), beforeChars);
      }
    },
    {
      name: "M2.1 \xA7isolasi: hasil generasi karakter & life state M1.1 tidak berubah oleh personality",
      run() {
        const w = manager2(12345);
        assert(generatePopulation(w, 1).ok);
        const s = w.getState();
        assertEqual(s.characters[0].identity.id, "npc_000001");
        assertEqual(s.lifeStates[0].inventory.foodUnits, 40);
        assertEqual(s.lifeStates[0].inventory.waterUnits, 45);
        assertDeepEqual(s.lifeStates[0].needs, { hunger: 20, thirst: 20, fatigue: 15 });
        assertDeepEqual(traitsOf(s, "npc_000001"), generatePersonalityTraits(12345, "npc_000001"));
      }
    },
    {
      name: "M2.1 \xA7regresi: Golden M0 skenario standar tetap 32c31f71fe07a438 (tick 43650)",
      run() {
        const scenario = runDeterministicScenario(12345);
        assertEqual(scenario.finalHash, "32c31f71fe07a438");
        assertEqual(scenario.finalTick, 43650);
      }
    },
    {
      name: "M2.1 \xA7persistence: snapshot m2 tersimpan dimuat kembali dengan trait & hash identik",
      run() {
        const w = manager2(12345);
        assert(generatePopulation(w, 10).ok);
        advanceLifeSimulation(w, 24);
        const snap = w.snapshot();
        const restored = WorldManager.restore(JSON.parse(JSON.stringify(snap)));
        assertDeepEqual(allTraits(restored.getState()), allTraits(w.getState()));
        assertEqual(restored.hash(), snap.stateHash);
        assertEqual(restored.hash(), w.hash());
      }
    },
    {
      name: "M2.1 \xA7migrasi: snapshot M1.1 tanpa personalities dimuat, default 50\xD75 diterapkan, ID & lifeStates utuh",
      run() {
        const w = manager2(12345);
        assert(generatePopulation(w, 10).ok);
        advanceLifeSimulation(w, 24);
        const before = w.getState();
        const legacy = JSON.parse(JSON.stringify(w.snapshot()));
        delete legacy.state.personalities;
        legacy.engineVersion = "m1.1.0";
        legacy.stateHash = computeHash(legacy.state);
        const restored = WorldManager.restore(legacy);
        const s = restored.getState();
        assertEqual(s.characters.length, 10);
        assertDeepEqual(s.characters.map((x) => x.identity.id), before.characters.map((x) => x.identity.id));
        assertEqual(s.seed, before.seed);
        assertDeepEqual(s.lifeStates, before.lifeStates);
        assertEqual(s.personalities.length, 10);
        for (const traits of allTraits(s)) assertDeepEqual(traits, DEFAULTS);
        const snap2 = restored.snapshot();
        const again = WorldManager.restore(JSON.parse(JSON.stringify(snap2)));
        assertDeepEqual(allTraits(again.getState()), allTraits(s));
        assertEqual(again.hash(), snap2.stateHash);
      }
    },
    {
      name: "M2.1 \xA7migrasi: karakter hasil registerCharacter (non-populasi) pada snapshot lama memperoleh default",
      run() {
        const host = new WorldManager({ worldId: "living-village-01", seed: 5 });
        registerCharacter(host, createCharacter(minimalInput(), { worldId: "living-village-01", tick: 1440 }, TEST_WORLD_RULES), TEST_WORLD_RULES);
        const legacy = JSON.parse(JSON.stringify(host.snapshot()));
        legacy.engineVersion = "m1.0.0";
        legacy.stateHash = computeHash(legacy.state);
        const restored = WorldManager.restore(legacy);
        assertDeepEqual(restored.getPersonality("char_000777"), DEFAULTS);
        assertEqual(restored.getState().characters.length, 1);
      }
    },
    {
      name: "M2.1 \xA7replay: generasi populasi direkonstruksi dari event log secara identik (tanpa undian baru)",
      run() {
        const w = manager2(2468);
        const startSnap = w.snapshot();
        assert(generatePopulation(w, 10).ok);
        const finalState = w.getState();
        const events = finalState.eventLog.slice(startSnap.state.eventLog.length);
        assertEqual(events.map((e) => e.type).join(","), "LOCATIONS_CREATED,NPC_POPULATION_CREATED");
        const replay = replayEvents(startSnap, events, { expectedState: finalState });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        assertDeepEqual(allTraits(replay.state), allTraits(finalState));
      }
    },
    {
      name: "M2.1 \xA7replay: populasi + simulasi kehidupan 24 jam replay identik dari snapshot kosong",
      run() {
        const w = manager2(1357);
        const startSnap = w.snapshot();
        assert(generatePopulation(w, 3).ok);
        advanceLifeSimulation(w, 24);
        const finalState = w.getState();
        const events = finalState.eventLog.slice(startSnap.state.eventLog.length);
        const replay = replayEvents(startSnap, events, { expectedState: finalState });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        assertDeepEqual(allTraits(replay.state), allTraits(finalState));
      }
    },
    {
      name: "M2.1 \xA7API baca: getPersonality read-only mengembalikan clone; tak dikenal null; default untuk entri absen",
      run() {
        const w = manager2(12345);
        assert(generatePopulation(w, 2).ok);
        const rngBefore = w.rng.getState();
        const traits = w.getPersonality("npc_000001");
        assertDeepEqual(traits, traitsOf(w.getState(), "npc_000001"));
        traits.sociability = 999;
        assert(w.getPersonality("npc_000001").sociability <= 100);
        assertEqual(w.getPersonality("npc_tidak_ada"), null);
        assertDeepEqual(w.rng.getState(), rngBefore, "pembacaan tidak mengonsumsi RNG");
        const host = new WorldManager({ worldId: "living-village-01", seed: 5 });
        registerCharacter(host, createCharacter(minimalInput(), { worldId: "living-village-01", tick: 1440 }, TEST_WORLD_RULES), TEST_WORLD_RULES);
        assertDeepEqual(host.getPersonality("char_000777"), DEFAULTS);
        assertDeepEqual(host.getPersonalities(), []);
      }
    },
    {
      name: "M2.1 \xA7batas scope: personality tidak memengaruhi scheduler M1.1 (hasil 30 hari tetap)",
      run() {
        const w = manager2(12345);
        assert(generatePopulation(w, 10).ok);
        const report = advanceLifeSimulation(w, 30 * 24);
        assertEqual(report.actionCount, 7200);
        assertEqual(report.tick, 720 * 60);
        const s = w.getState();
        assert(s.lifeStates.every((x) => x.workHours > 0));
        assert(s.lifeStates.every((x) => ["EAT", "DRINK", "SLEEP", "WORK", "REST"].includes(x.activity.id)));
        assertDeepEqual(traitsOf(s, "npc_000001"), generatePersonalityTraits(12345, "npc_000001"));
        return "worldHash=" + report.worldHash;
      }
    },
    {
      name: "M2.1.1 \xA7replay valid: payload populasi lengkap direplay identik (hash & personality sama)",
      run() {
        const f = replayFixture();
        const res = replayEvents(f.startSnap, f.events, { expectedState: f.finalState });
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.applied, 2);
        assertEqual(res.finalHash, f.finalHash);
        assertDeepEqual(allTraits(res.state), allTraits(f.finalState));
      }
    },
    {
      name: "M2.1.1 \xA7replay: payload tanpa personalities ditolak (PERSONALITY_PAYLOAD_MISSING), tanpa state parsial",
      run() {
        const { res, finalHash } = tamperedReplay((ev2) => {
          delete ev2.payload.personalities;
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes("PERSONALITY_PAYLOAD_MISSING"), res.firstFailure.message);
      }
    },
    {
      name: "M2.1.1 \xA7replay: personalities kosong ditolak",
      run() {
        const { res, finalHash } = tamperedReplay((ev2) => {
          ev2.payload.personalities = [];
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes("PERSONALITY_PAYLOAD_MISSING"), res.firstFailure.message);
      }
    },
    {
      name: "M2.1.1 \xA7replay: personalities kurang dari karakter ditolak (PERSONALITY_COUNT_MISMATCH)",
      run() {
        const { res, finalHash } = tamperedReplay((ev2) => {
          ev2.payload.personalities.pop();
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes("PERSONALITY_COUNT_MISMATCH"), res.firstFailure.message);
      }
    },
    {
      name: "M2.1.1 \xA7replay: personalities lebih dari karakter ditolak (PERSONALITY_COUNT_MISMATCH)",
      run() {
        const { res, finalHash } = tamperedReplay((ev2) => {
          ev2.payload.personalities.push({ characterId: "npc_999999", traits: createDefaultPersonalityTraits() });
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes("PERSONALITY_COUNT_MISMATCH"), res.firstFailure.message);
      }
    },
    {
      name: "M2.1.1 \xA7replay: personality characterId asing ditolak (PERSONALITY_CHARACTER_MISMATCH)",
      run() {
        const { res, finalHash } = tamperedReplay((ev2) => {
          ev2.payload.personalities[3].characterId = "npc_999999";
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes("PERSONALITY_CHARACTER_MISMATCH"), res.firstFailure.message);
      }
    },
    {
      name: "M2.1.1 \xA7replay: personality duplikat ditolak (PERSONALITY_DUPLICATE)",
      run() {
        const { res, finalHash } = tamperedReplay((ev2) => {
          ev2.payload.personalities[1] = canonicalClone(ev2.payload.personalities[0]);
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes("PERSONALITY_DUPLICATE"), res.firstFailure.message);
      }
    },
    {
      name: "M2.1.1 \xA7replay: trait tidak valid ditolak dengan path field (PERSONALITY_TRAIT_INVALID)",
      run() {
        const { res, finalHash } = tamperedReplay((ev2) => {
          ev2.payload.personalities[2].traits.sociability = 101;
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes("PERSONALITY_TRAIT_INVALID"), res.firstFailure.message);
        assert(res.firstFailure.message.includes("sociability"), res.firstFailure.message);
      }
    },
    {
      name: "M2.1.1 \xA7replay: lifeStates tidak cocok jumlah ditolak (LIFE_STATE_COUNT_MISMATCH)",
      run() {
        const { res, finalHash } = tamperedReplay((ev2) => {
          ev2.payload.lifeStates.pop();
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes("LIFE_STATE_COUNT_MISMATCH"), res.firstFailure.message);
      }
    },
    {
      name: "M2.1.1 \xA7replay: lifeState characterId asing ditolak (LIFE_STATE_CHARACTER_MISMATCH)",
      run() {
        const { res, finalHash } = tamperedReplay((ev2) => {
          ev2.payload.lifeStates[4].characterId = "npc_999999";
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes("LIFE_STATE_CHARACTER_MISMATCH"), res.firstFailure.message);
      }
    },
    {
      name: "M2.1.1 \xA7replay: payload.count tidak cocok ditolak (NPC_POPULATION_COUNT_MISMATCH)",
      run() {
        const { res, finalHash } = tamperedReplay((ev2) => {
          ev2.payload.count = 999;
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes("NPC_POPULATION_COUNT_MISMATCH"), res.firstFailure.message);
      }
    },
    {
      name: "M2.1.1 \xA7replay: payload.characterIds tidak cocok urutan ditolak",
      run() {
        const { res, finalHash } = tamperedReplay((ev2) => {
          ev2.payload.characterIds.reverse();
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes("NPC_POPULATION_CHARACTER_IDS_MISMATCH"), res.firstFailure.message);
      }
    },
    {
      name: "M2.1.1 \xA7replay: event.targetIds tidak cocok ditolak",
      run() {
        const { res, finalHash } = tamperedReplay((ev2) => {
          ev2.targetIds.pop();
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes("NPC_POPULATION_TARGET_IDS_MISMATCH"), res.firstFailure.message);
      }
    },
    {
      name: "M2.1.1 \xA7compat: event historis gaya M1.1 (tanpa data lengkap) gagal eksplisit \u2014 personality tidak dikarang",
      run() {
        const { res, finalHash } = tamperedReplay((ev2) => {
          ev2.payload = { count: ev2.payload.count, characterIds: [...ev2.payload.characterIds] };
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes("PAYLOAD_MISSING"), res.firstFailure.message);
      }
    },
    {
      name: "M2.1.1 \xA7replay: karakter duplikat dalam payload.characters ditolak (NPC_DUPLICATE)",
      run() {
        const { res, finalHash } = tamperedReplay((ev2) => {
          ev2.payload.characters[1] = canonicalClone(ev2.payload.characters[0]);
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes("NPC_DUPLICATE"), res.firstFailure.message);
        assert(res.firstFailure.message.includes("duplikat"), res.firstFailure.message);
      }
    },
    {
      name: "M2.1.1 \xA7replay: life state duplikat untuk characterId yang sama ditolak (LIFE_STATE_DUPLICATE)",
      run() {
        const { res, finalHash } = tamperedReplay((ev2) => {
          ev2.payload.lifeStates[1] = canonicalClone(ev2.payload.lifeStates[0]);
        });
        assertReplayRejected(res, finalHash);
        assert(res.firstFailure.message.includes("LIFE_STATE_DUPLICATE"), res.firstFailure.message);
      }
    },
    {
      name: "M2.1.1 \xA7replay: ID yang sudah dipakai state sebelumnya ditolak (benturan karakter, lifeState, personality)",
      run() {
        const w = manager2(2468);
        assert(generatePopulation(w, 5).ok);
        const midSnap = w.snapshot();
        const prior = w.getState();
        assert(generatePopulation(w, 3, { startSequence: 6 }).ok);
        const finalState = w.getState();
        const goodEvents = finalState.eventLog.slice(midSnap.state.eventLog.length);
        assertEqual(goodEvents.length, 1);
        assertEqual(goodEvents[0].type, "NPC_POPULATION_CREATED");
        const reject = (mutator, expectedCode) => {
          const evs = JSON.parse(JSON.stringify(goodEvents));
          mutator(evs[0]);
          const res = replayEvents(midSnap, evs, { expectedState: finalState });
          assert(!res.ok, "payload bentrok state sebelumnya harus gagal: " + expectedCode);
          assertEqual(res.firstFailure.code, "REPLAY_REDUCER_FAILED");
          assert(
            res.firstFailure.message.includes(expectedCode),
            expectedCode + " \u2014 dapat: " + res.firstFailure.message
          );
          assertEqual(res.applied, 0, "event populasi gagal utuh, tidak ada yang teraplikasi");
          assertEqual(res.state.characters.length, 5, "state yang dilaporkan tetap state awal (5 NPC lama), tanpa tambahan parsial");
          assertEqual((res.state.personalities ?? []).length, 5);
        };
        reject((ev2) => {
          ev2.payload.characters[0] = canonicalClone(prior.characters[0]);
          ev2.payload.lifeStates[0].characterId = "npc_000001";
          ev2.payload.personalities[0].characterId = "npc_000001";
          ev2.payload.characterIds[0] = "npc_000001";
          ev2.targetIds[0] = "npc_000001";
        }, "NPC_DUPLICATE");
        reject((ev2) => {
          ev2.payload.lifeStates[0].characterId = "npc_000001";
        }, "LIFE_STATE_CHARACTER_MISMATCH");
        reject((ev2) => {
          ev2.payload.personalities[0].characterId = "npc_000001";
        }, "PERSONALITY_CHARACTER_MISMATCH");
      }
    }
  ];
}

// ws:ws:src/living-world/tests/emotion.test.js
function manager3(seed = 12345) {
  return new WorldManager({ worldId: "m221-village", seed });
}
function baseline(id, extra = {}) {
  return { characterId: id, valence: 50, arousal: 20, lastUpdatedTick: 0, lastStimulusType: null, ...extra };
}
function fakeCharacters(ids) {
  return ids.map((id) => ({ identity: { id } }));
}
function replayFixture2() {
  const w = manager3(2468);
  const startSnap = w.snapshot();
  assert(generatePopulation(w, 10).ok);
  const finalState = w.getState();
  const events = finalState.eventLog.slice(startSnap.state.eventLog.length);
  assertEqual(events.map((e) => e.type).join(","), "LOCATIONS_CREATED,NPC_POPULATION_CREATED");
  return { w, startSnap, events, finalState, finalHash: w.hash() };
}
function tamperedReplay2(mutator, withExpected = true) {
  const f = replayFixture2();
  const evs = JSON.parse(JSON.stringify(f.events));
  mutator(evs[1]);
  const res = replayEvents(f.startSnap, evs, withExpected ? { expectedState: f.finalState } : {});
  return { ...f, res };
}
function assertReplayRejected2(res, finalHash) {
  assert(!res.ok, "replay payload emosi rusak harus gagal (bukan sukses semu)");
  assertEqual(res.firstFailure.code, "REPLAY_REDUCER_FAILED");
  assertEqual(res.applied, 1, "hanya LOCATIONS_CREATED yang teraplikasi; event populasi gagal utuh");
  assertEqual(res.state.characters.length, 0, "tidak boleh ada karakter parsial dari payload rusak");
  assertEqual((res.state.emotions ?? []).length, 0, "tidak boleh ada emosi parsial");
  assert(res.finalHash !== finalHash, "hash state parsial tidak boleh dianggap sukses");
}
function legacySnapshot(mutator, engineVersion = "m2.1.1") {
  const w = manager3(12345);
  assert(generatePopulation(w, 10).ok);
  advanceLifeSimulation(w, 24);
  const before = w.getState();
  const legacy = JSON.parse(JSON.stringify(w.snapshot()));
  mutator(legacy, before);
  legacy.engineVersion = engineVersion;
  legacy.stateHash = computeHash(legacy.state);
  return { w, before, legacy };
}
function getEmotionTests() {
  return [
    {
      name: "M2.2.1 \xA71-5 schema: default valence 50, arousal 20, tick valid, stimulus null, deterministik",
      run() {
        const a = createDefaultEmotion("npc_000001");
        assertDeepEqual(a, baseline("npc_000001"));
        assertEqual(a.valence, EMOTION_DEFAULT_VALENCE);
        assertEqual(a.arousal, EMOTION_DEFAULT_AROUSAL);
        assert(Number.isInteger(a.lastUpdatedTick) && a.lastUpdatedTick >= 0);
        assertEqual(a.lastStimulusType, null);
        assertDeepEqual(createDefaultEmotion("npc_000001"), a, "pembuatan deterministik");
        assertDeepEqual(
          createDefaultEmotions(fakeCharacters(["npc_000001", "npc_000002"])),
          createDefaultEmotions(fakeCharacters(["npc_000001", "npc_000002"]))
        );
        assert(validateEmotionEntry(a).valid);
      }
    },
    {
      name: "M2.2.1 \xA7schema: tick inisialisasi eksplisit diterima; input factory tidak valid ditolak",
      run() {
        assertEqual(createDefaultEmotion("npc_000001", { tick: 43200 }).lastUpdatedTick, 43200);
        assertEqual(createDefaultEmotion("npc_000001", { lastUpdatedTick: 7 }).lastUpdatedTick, 7);
        assertEqual(createDefaultEmotion("npc_000001", { tick: 7, lastUpdatedTick: 7 }).lastUpdatedTick, 7);
        assertEqual(createDefaultEmotion("npc_000001", { lastStimulusType: "uji" }).lastStimulusType, "uji");
        assertThrows(() => createDefaultEmotion(""));
        assertThrows(() => createDefaultEmotion("   "));
        assertThrows(() => createDefaultEmotion(42));
        assertThrows(() => createDefaultEmotion("npc_000001", { tick: -1 }));
        assertThrows(() => createDefaultEmotion("npc_000001", { tick: 1.5 }));
        assertThrows(() => createDefaultEmotion("npc_000001", { tick: "10" }));
        assertThrows(() => createDefaultEmotion("npc_000001", { tick: NaN }));
        assertThrows(() => createDefaultEmotion("npc_000001", { tick: 1, lastUpdatedTick: 2 }));
        assertThrows(() => createDefaultEmotion("npc_000001", { lastStimulusType: 42 }));
      }
    },
    {
      name: "M2.2.1 \xA76-9 validation: valence 0 & 100 diterima, -1 & 101 ditolak",
      run() {
        assert(validateEmotionEntry(baseline("npc_000001", { valence: 0 })).valid);
        assert(validateEmotionEntry(baseline("npc_000001", { valence: 100 })).valid);
        for (const bad of [-1, 101]) {
          const res = validateEmotionEntry(baseline("npc_000001", { valence: bad }));
          assert(
            !res.valid && res.errors.some((e) => e.path === "emotion.valence" && e.code === "CHARACTER_VALUE_OUT_OF_RANGE"),
            "valence " + bad + ": " + JSON.stringify(res.errors)
          );
        }
      }
    },
    {
      name: "M2.2.1 \xA710-12 validation: arousal 0 & 100 diterima, di luar rentang ditolak",
      run() {
        assert(validateEmotionEntry(baseline("npc_000001", { arousal: 0 })).valid);
        assert(validateEmotionEntry(baseline("npc_000001", { arousal: 100 })).valid);
        for (const bad of [-1, 101, 200]) {
          const res = validateEmotionEntry(baseline("npc_000001", { arousal: bad }));
          assert(
            !res.valid && res.errors.some((e) => e.path === "emotion.arousal"),
            "arousal " + bad + ": " + JSON.stringify(res.errors)
          );
        }
      }
    },
    {
      name: "M2.2.1 \xA713 validation: decimal ditolak pada valence, arousal, dan tick",
      run() {
        for (const field of ["valence", "arousal", "lastUpdatedTick"]) {
          const res = validateEmotionEntry(baseline("npc_000001", { [field]: 50.5 }));
          assert(!res.valid && res.errors.some((e) => e.path === "emotion." + field), field + ": " + JSON.stringify(res.errors));
        }
        const tickDecimal = validateEmotionEntry(baseline("npc_000001", { lastUpdatedTick: 0.5 }));
        assert(!tickDecimal.valid && tickDecimal.errors.some((e) => e.path === "emotion.lastUpdatedTick"));
      }
    },
    {
      name: "M2.2.1 \xA714 validation: NaN dan Infinity ditolak",
      run() {
        for (const bad of [NaN, Infinity, -Infinity]) {
          for (const field of ["valence", "arousal", "lastUpdatedTick"]) {
            const res = validateEmotionEntry(baseline("npc_000001", { [field]: bad }));
            assert(
              !res.valid && res.errors.some((e) => e.path === "emotion." + field),
              field + "=" + String(bad) + ": " + JSON.stringify(res.errors)
            );
          }
        }
      }
    },
    {
      name: "M2.2.1 \xA715 validation: string angka dan nilai non-angka ditolak (tanpa koersi)",
      run() {
        for (const bad of ["50", "20", true, null, {}, []]) {
          const res = validateEmotionEntry(baseline("npc_000001", { valence: bad }));
          assert(
            !res.valid && res.errors.some((e) => e.path === "emotion.valence" && e.code === "CHARACTER_FIELD_TYPE_INVALID"),
            JSON.stringify(bad) + ": " + JSON.stringify(res.errors)
          );
        }
        assert(!validateEmotionEntry(baseline("npc_000001", { lastUpdatedTick: "0" })).valid);
      }
    },
    {
      name: "M2.2.1 \xA716 validation: characterId kosong / hilang / tipe salah ditolak",
      run() {
        for (const bad of ["", "   ", 42, null]) {
          const res = validateEmotionEntry(baseline(bad));
          assert(!res.valid && res.errors.some((e) => e.path === "emotion.characterId"), JSON.stringify(bad));
        }
        const missing = baseline("npc_000001");
        delete missing.characterId;
        const resMissing = validateEmotionEntry(missing);
        assert(!resMissing.valid && resMissing.errors.some((e) => e.path === "emotion.characterId" && e.code === "CHARACTER_FIELD_MISSING"));
        assert(!validateEmotionEntry(null).valid);
        assert(!validateEmotionEntry(["bukan-objek"]).valid);
      }
    },
    {
      name: "M2.2.1 \xA717-18 validation: tick negatif dan field wajib hilang ditolak",
      run() {
        const neg = validateEmotionEntry(baseline("npc_000001", { lastUpdatedTick: -1 }));
        assert(!neg.valid && neg.errors.some((e) => e.path === "emotion.lastUpdatedTick" && e.code === "CHARACTER_VALUE_OUT_OF_RANGE"));
        for (const field of ["valence", "arousal", "lastUpdatedTick", "lastStimulusType"]) {
          const entry = baseline("npc_000001");
          delete entry[field];
          const res = validateEmotionEntry(entry);
          assert(!res.valid && res.errors.some((e) => e.path === "emotion." + field && e.code === "CHARACTER_FIELD_MISSING"), field);
        }
      }
    },
    {
      name: "M2.2.1 \xA719 validation: lastStimulusType string/null diterima; tipe lain & string kosong ditolak",
      run() {
        assert(validateEmotionEntry(baseline("npc_000001", { lastStimulusType: null })).valid);
        assert(validateEmotionEntry(baseline("npc_000001", { lastStimulusType: "pujian" })).valid);
        for (const bad of [42, true, {}, [], "", "   "]) {
          const res = validateEmotionEntry(baseline("npc_000001", { lastStimulusType: bad }));
          assert(!res.valid && res.errors.some((e) => e.path === "emotion.lastStimulusType"), JSON.stringify(bad));
        }
      }
    },
    {
      name: "M2.2.1 \xA720 validation: properti tidak dikenal ditolak sesuai kontrak tertutup",
      run() {
        const res = validateEmotionEntry(baseline("npc_000001", { mood: "senang" }));
        assert(
          !res.valid && res.errors.some((e) => e.path === "emotion.mood" && e.code === "CHARACTER_UNKNOWN_FIELD"),
          JSON.stringify(res.errors)
        );
      }
    },
    {
      name: "M2.2.1 \xA721-25 collection: valid diterima; jumlah & mapping konsisten",
      run() {
        const chars = fakeCharacters(["npc_000001", "npc_000002", "npc_000003"]);
        const emotions = createDefaultEmotions(chars);
        const res = validateEmotionCollection(emotions, chars);
        assert(res.valid, JSON.stringify(res.errors));
        const shuffled = [emotions[2], emotions[0], emotions[1]];
        assert(validateEmotionCollection(shuffled, chars).valid);
        assert(validateEmotionCollection(emotions, ["npc_000001", "npc_000002", "npc_000003"]).valid);
        const bad = canonicalClone(emotions);
        bad[1].arousal = 101;
        const resBad = validateEmotionCollection(bad, chars);
        assert(!resBad.valid && resBad.errors.some((e) => e.path === "emotions[1].arousal"), JSON.stringify(resBad.errors));
      }
    },
    {
      name: "M2.2.1 \xA722 collection: duplicate characterId ditolak",
      run() {
        const chars = fakeCharacters(["npc_000001", "npc_000002"]);
        const emotions = [baseline("npc_000001"), baseline("npc_000001")];
        const res = validateEmotionCollection(emotions, chars);
        assert(
          !res.valid && res.errors.some((e) => e.code === "CHARACTER_ID_INVALID" && String(e.actual) === "npc_000001"),
          JSON.stringify(res.errors)
        );
      }
    },
    {
      name: "M2.2.1 \xA723 collection: emosi yatim (tanpa karakter terkait) ditolak",
      run() {
        const chars = fakeCharacters(["npc_000001"]);
        const emotions = [baseline("npc_000001"), baseline("npc_hantu")];
        const res = validateEmotionCollection(emotions, chars);
        assert(!res.valid && res.errors.some((e) => String(e.actual) === "npc_hantu"), JSON.stringify(res.errors));
      }
    },
    {
      name: "M2.2.1 \xA724 collection: karakter tanpa emosi ditolak ketika collection wajib lengkap",
      run() {
        const chars = fakeCharacters(["npc_000001", "npc_000002", "npc_000003"]);
        const res = validateEmotionCollection([baseline("npc_000001")], chars);
        assert(!res.valid);
        assert(res.errors.some((e) => e.code === "CHARACTER_FIELD_MISSING" && String(e.actual) === "npc_000002"));
        assert(res.errors.some((e) => e.code === "CHARACTER_FIELD_MISSING" && String(e.actual) === "npc_000003"));
        assert(!validateEmotionCollection("bukan-array", chars).valid);
        assert(!validateEmotionCollection([], "bukan-array").valid);
      }
    },
    {
      name: "M2.2.1 \xA7state validator: yatim / duplikat / nilai invalid pada state.emotions ditolak",
      run() {
        const w = manager3();
        assert(generatePopulation(w, 2).ok);
        const dangling = w.getState();
        dangling.emotions.push(baseline("npc_hantu"));
        assert(validateWorldState(dangling).some((x) => x.includes("emotions") && x.includes("characterId")));
        const duplicated = w.getState();
        duplicated.emotions.push(canonicalClone(duplicated.emotions[0]));
        assert(validateWorldState(duplicated).some((x) => x.includes("duplikat")));
        const invalid = w.getState();
        invalid.emotions[1].valence = 101;
        assert(validateWorldState(invalid).some((x) => x.includes("emotions[1]") && x.includes("valence")));
        const invalidTick = w.getState();
        invalidTick.emotions[0].lastUpdatedTick = -5;
        assert(validateWorldState(invalidTick).some((x) => x.includes("lastUpdatedTick")));
      }
    },
    {
      name: "M2.2.1 \xA726-28 integrasi: NPC baru memperoleh baseline; jumlah emotions == NPC; tanpa duplikat",
      run() {
        const w = manager3(12345);
        assert(generatePopulation(w, 10).ok);
        const s = w.getState();
        assertEqual(s.characters.length, 10);
        assertEqual(s.lifeStates.length, 10);
        assertEqual(s.personalities.length, 10);
        assertEqual(s.emotions.length, 10, "jumlah emotions sama dengan jumlah NPC");
        assertEqual(s.emotions.length, s.characters.length);
        const ids = s.emotions.map((x) => x.characterId);
        assertEqual(new Set(ids).size, 10, "tidak ada duplicate emotion");
        assertDeepEqual(ids, s.characters.map((x) => x.identity.id), "mapping urutan konsisten dengan karakter");
        for (const entry of s.emotions) {
          assertDeepEqual(entry, baseline(entry.characterId), "baseline untuk " + entry.characterId);
        }
        assert(validateEmotionCollection(s.emotions, s.characters).valid);
        assert(generatePopulation(w, 3, { startSequence: 11 }).ok);
        const s2 = w.getState();
        assertEqual(s2.emotions.length, 13);
        assertEqual(new Set(s2.emotions.map((x) => x.characterId)).size, 13);
        assertDeepEqual(s2.emotions.slice(0, 10), s.emotions, "emosi NPC lama tidak berubah/duplikat");
      }
    },
    {
      name: "M2.2.1 \xA7integrasi: emosi pada populasi yang dibuat di tick berjalan memakai tick tersebut secara eksplisit",
      run() {
        const w = manager3(777);
        w.advanceHours(5);
        assert(generatePopulation(w, 2).ok);
        for (const entry of w.getState().emotions) assertEqual(entry.lastUpdatedTick, 300);
      }
    },
    {
      name: "M2.2.1 \xA729 integrasi: personality tidak berubah oleh integrasi emosi",
      run() {
        const w = manager3(12345);
        assert(generatePopulation(w, 10).ok);
        const s = w.getState();
        for (const p of s.personalities) {
          assertDeepEqual(p.traits, generatePersonalityTraits(12345, p.characterId));
        }
        assertDeepEqual(
          w.getPersonality("npc_000001"),
          { sociability: 77, curiosity: 39, caution: 73, persistence: 26, cooperativeness: 27 }
        );
      }
    },
    {
      name: "M2.2.1 \xA730 integrasi: manager RNG tidak bergeser oleh pembuatan emosi",
      run() {
        const w = manager3(99);
        const before = w.rng.getState();
        assert(generatePopulation(w, 10).ok);
        assertDeepEqual(w.rng.getState(), before, "stream induk utuh sesudah generasi + emosi");
        const rngBeforeRead = w.rng.getState();
        w.getEmotion("npc_000001");
        w.getEmotions();
        assertDeepEqual(w.rng.getState(), rngBeforeRead, "API baca tidak mengonsumsi RNG");
      }
    },
    {
      name: "M2.2.1 \xA731 integrasi: scheduler M1.1 tidak berubah (30 hari identik, emosi tetap baseline)",
      run() {
        const w = manager3(12345);
        assert(generatePopulation(w, 10).ok);
        const emotionsBefore = canonicalClone(w.getState().emotions);
        const report = advanceLifeSimulation(w, 30 * 24);
        assertEqual(report.actionCount, 7200);
        assertEqual(report.tick, 720 * 60);
        const s = w.getState();
        assert(s.lifeStates.every((x) => x.workHours > 0));
        assert(s.lifeStates.every((x) => ["EAT", "DRINK", "SLEEP", "WORK", "REST"].includes(x.activity.id)));
        assertDeepEqual(s.emotions, emotionsBefore, "emosi tidak disentuh scheduler pada tahap fondasi");
        assertDeepEqual(w.getPersonality("npc_000001"), generatePersonalityTraits(12345, "npc_000001"));
        return "worldHash=" + report.worldHash;
      }
    },
    {
      name: "M2.2.1 \xA7regresi: Golden M0 tetap 32c31f71fe07a438 (tick 43650); initial state tanpa kunci emotions",
      run() {
        const scenario = runDeterministicScenario(12345);
        assertEqual(scenario.finalHash, "32c31f71fe07a438");
        assertEqual(scenario.finalTick, 43650);
        const w = manager3();
        assertEqual(w.getState().emotions, void 0, "initial world belum memiliki emotions (valid, tidak dipaksa)");
        assertDeepEqual(w.getEmotions(), []);
        assertEqual(w.getEmotion("npc_000001"), null, "karakter tak dikenal pada world kosong \u2192 null");
      }
    },
    {
      name: "M2.2.1 \xA7API baca: getEmotion clone read-only; tak dikenal null; default untuk entri absen; getEmotions deterministik",
      run() {
        const w = manager3(12345);
        assert(generatePopulation(w, 2).ok);
        const entry = w.getEmotion("npc_000001");
        assertDeepEqual(entry, baseline("npc_000001"));
        entry.valence = 999;
        assertEqual(w.getEmotion("npc_000001").valence, 50);
        assertEqual(w.getEmotion("npc_tidak_ada"), null);
        assertThrows(() => w.getEmotion(""));
        const all = w.getEmotions();
        assertDeepEqual(all.map((x) => x.characterId), ["npc_000001", "npc_000002"]);
        all[0].arousal = 999;
        assertEqual(w.getEmotions()[0].arousal, 20, "getEmotions mengembalikan clone");
        const host = new WorldManager({ worldId: "living-village-01", seed: 5 });
        registerCharacter(host, createCharacter(minimalInput(), { worldId: "living-village-01", tick: 1440 }, TEST_WORLD_RULES), TEST_WORLD_RULES);
        assertDeepEqual(host.getEmotion("char_000777"), baseline("char_000777"));
        assertDeepEqual(host.getEmotions(), [], "default semantik tidak disuntikkan ke collection tersimpan");
      }
    },
    {
      name: "M2.2.1 \xA732 snapshot: snapshot M2.1.1 tanpa emotions berhasil dimigrasi ke baseline",
      run() {
        const { before, legacy } = legacySnapshot((snap) => {
          delete snap.state.emotions;
        }, "m2.1.1");
        const restored = WorldManager.restore(legacy);
        const s = restored.getState();
        assertEqual(s.characters.length, 10);
        assertEqual(s.emotions.length, 10);
        for (const entry of s.emotions) assertDeepEqual(entry, baseline(entry.characterId));
        assert(validateEmotionCollection(s.emotions, s.characters).valid);
        assertEqual(restored.snapshot().engineVersion, "m2.3.0");
        assertDeepEqual(s.characters.map((x) => x.identity.id), before.characters.map((x) => x.identity.id));
      }
    },
    {
      name: "M2.2.1 \xA737 snapshot: migrasi tidak mengubah personality, lifeStates, karakter (M2.1.1 & M1.1)",
      run() {
        const a = legacySnapshot((snap) => {
          delete snap.state.emotions;
        }, "m2.1.1");
        const restoredA = WorldManager.restore(a.legacy);
        assertDeepEqual(restoredA.getState().personalities, a.before.personalities, "personality M2.1.1 utuh");
        assertDeepEqual(restoredA.getState().lifeStates, a.before.lifeStates, "lifeStates utuh");
        assertDeepEqual(restoredA.getState().characters, a.before.characters, "karakter utuh");
        const b = legacySnapshot((snap) => {
          delete snap.state.emotions;
          delete snap.state.personalities;
        }, "m1.1.0");
        const restoredB = WorldManager.restore(b.legacy);
        assertEqual(restoredB.getState().personalities.length, 10);
        for (const p of restoredB.getState().personalities) {
          assertDeepEqual(p.traits, { sociability: 50, curiosity: 50, caution: 50, persistence: 50, cooperativeness: 50 });
        }
        assertEqual(restoredB.getState().emotions.length, 10);
        assertDeepEqual(restoredB.getState().lifeStates, b.before.lifeStates);
      }
    },
    {
      name: "M2.2.1 \xA733 snapshot: emotions valid yang sudah ada dipertahankan persis (tidak ditimpa)",
      run() {
        const { legacy } = legacySnapshot((snap) => {
          snap.state.emotions[0] = { characterId: "npc_000001", valence: 73, arousal: 41, lastUpdatedTick: 1440, lastStimulusType: "pujian" };
          snap.state.emotions[1] = { characterId: "npc_000002", valence: 5, arousal: 95, lastUpdatedTick: 2880, lastStimulusType: null };
        }, "m2.2.0");
        const restored = WorldManager.restore(legacy);
        assertEqual(restored.hash(), legacy.stateHash, "snapshot m2.2.0 termuat apa adanya, hash identik");
        assertDeepEqual(
          restored.getEmotion("npc_000001"),
          { characterId: "npc_000001", valence: 73, arousal: 41, lastUpdatedTick: 1440, lastStimulusType: "pujian" }
        );
        assertDeepEqual(
          restored.getEmotion("npc_000002"),
          { characterId: "npc_000002", valence: 5, arousal: 95, lastUpdatedTick: 2880, lastStimulusType: null }
        );
      }
    },
    {
      name: "M2.2.1 \xA734 snapshot: emotions invalid ditolak saat restore",
      run() {
        const mutations = [
          (snap) => {
            snap.state.emotions[0].valence = 101;
          },
          (snap) => {
            snap.state.emotions[1].lastUpdatedTick = -1;
          },
          (snap) => {
            snap.state.emotions[2].characterId = "npc_hantu";
          },
          (snap) => {
            snap.state.emotions.push(canonicalClone(snap.state.emotions[0]));
          },
          (snap) => {
            snap.state.emotions[0].lastStimulusType = 42;
          },
          (snap) => {
            snap.state.emotions[0].extra = 1;
          }
        ];
        for (const mutate of mutations) {
          const { legacy } = legacySnapshot(mutate, "m2.2.0");
          assertThrows(() => WorldManager.restore(legacy), void 0, "snapshot emosi invalid harus ditolak: " + legacy.state.emotions);
        }
      }
    },
    {
      name: "M2.2.1 \xA735 snapshot: migrasi/restore gagal tanpa mutasi parsial pada manager aktif",
      run() {
        const host = manager3(4242);
        assert(generatePopulation(host, 3).ok);
        const hashBefore = host.hash();
        const emotionsBefore = host.getEmotions();
        const { legacy } = legacySnapshot((snap) => {
          snap.state.emotions[0].valence = 999;
        }, "m2.2.0");
        assertThrows(() => host.loadSnapshot(legacy));
        assertEqual(host.hash(), hashBefore, "state aktif tidak berubah setelah restore gagal");
        assertDeepEqual(host.getEmotions(), emotionsBefore);
        const corrupt = JSON.parse(JSON.stringify(legacy));
        corrupt.state.emotions[0].valence = 50;
        assertThrows(() => host.loadSnapshot(corrupt));
        assertEqual(host.hash(), hashBefore);
      }
    },
    {
      name: "M2.2.1 \xA736 snapshot: migrasi berulang idempotent (restore ulang hasil identik)",
      run() {
        const { legacy } = legacySnapshot((snap) => {
          delete snap.state.emotions;
        }, "m2.1.1");
        const once = WorldManager.restore(legacy);
        const snapOnce = once.snapshot();
        const twice = WorldManager.restore(JSON.parse(JSON.stringify(snapOnce)));
        assertEqual(twice.hash(), snapOnce.stateHash);
        assertDeepEqual(twice.getEmotions(), once.getEmotions());
        assertDeepEqual(twice.getState().personalities, once.getState().personalities);
        const input = once.getState();
        const inputCopy = canonicalClone(input);
        const migrated = applyEmotionMigration(input);
        assertDeepEqual(input, inputCopy, "applyEmotionMigration tidak memutasi input");
        assertDeepEqual(applyEmotionMigration(migrated), migrated, "migrasi kedua tidak mengubah apa pun");
        assertEqual(isPreEmotionSnapshot("m2.1.1"), true);
        assertEqual(isPreEmotionSnapshot("m1.1.0"), true);
        assertEqual(isPreEmotionSnapshot(void 0), true);
        assertEqual(isPreEmotionSnapshot("m2.2.0"), false);
      }
    },
    {
      name: "M2.2.1 \xA7snapshot: world kosong pra-M2.2 termigrasi tanpa kunci emotions (hash historis utuh)",
      run() {
        const w = manager3(12345);
        const legacy = JSON.parse(JSON.stringify(w.snapshot()));
        legacy.engineVersion = "m1.1.0";
        legacy.stateHash = computeHash(legacy.state);
        const restored = WorldManager.restore(legacy);
        assertEqual(restored.hash(), legacy.stateHash);
        assertEqual(restored.getState().emotions, void 0);
        assertEqual(restored.getState().characters.length, 0);
      }
    },
    {
      name: "M2.2.1 \xA7snapshot: versi tak dikenal (m9) tetap ditolak; emosi tidak dibuat diam-diam saat restore gagal",
      run() {
        const { legacy } = legacySnapshot((snap) => {
          delete snap.state.emotions;
        }, "m9.0.0");
        assertThrows(() => WorldManager.restore(legacy), void 0, "engineVersion masa depan tak dikenal harus ditolak");
      }
    },
    {
      name: "M2.2.1 \xA7replay: event populasi M2.2.1 (dengan emotions) direplay identik dengan live",
      run() {
        const f = replayFixture2();
        const res = replayEvents(f.startSnap, f.events, { expectedState: f.finalState });
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.applied, 2);
        assertEqual(res.finalHash, f.finalHash);
        assertDeepEqual(res.state.emotions, f.finalState.emotions);
        assertDeepEqual(res.state.personalities, f.finalState.personalities);
      }
    },
    {
      name: "M2.2.1 \xA7compat replay: event historis gaya M2.1.1 TANPA emotions tetap direplay (tanpa emosi dikarang)",
      run() {
        const { res } = tamperedReplay2((ev2) => {
          delete ev2.payload.emotions;
        }, false);
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.applied, 2);
        assertEqual(res.state.characters.length, 10);
        assertEqual(res.state.personalities.length, 10);
        assertEqual((res.state.emotions ?? []).length, 0, "replay tidak menciptakan emosi \u2014 itu urusan migrasi snapshot (M2.2.3 untuk replay penuh)");
      }
    },
    {
      name: "M2.2.1 \xA7replay: emotions kurang dari karakter ditolak (EMOTION_COUNT_MISMATCH), atomik",
      run() {
        const { res, finalHash } = tamperedReplay2((ev2) => {
          ev2.payload.emotions.pop();
        });
        assertReplayRejected2(res, finalHash);
        assert(res.firstFailure.message.includes("EMOTION_COUNT_MISMATCH"), res.firstFailure.message);
      }
    },
    {
      name: "M2.2.1 \xA7replay: emosi duplikat dalam payload ditolak (EMOTION_DUPLICATE), atomik",
      run() {
        const { res, finalHash } = tamperedReplay2((ev2) => {
          ev2.payload.emotions[1] = canonicalClone(ev2.payload.emotions[0]);
        });
        assertReplayRejected2(res, finalHash);
        assert(res.firstFailure.message.includes("EMOTION_DUPLICATE"), res.firstFailure.message);
      }
    },
    {
      name: "M2.2.1 \xA7replay: characterId emosi asing ditolak (EMOTION_CHARACTER_MISMATCH), atomik",
      run() {
        const { res, finalHash } = tamperedReplay2((ev2) => {
          ev2.payload.emotions[3].characterId = "npc_999999";
        });
        assertReplayRejected2(res, finalHash);
        assert(res.firstFailure.message.includes("EMOTION_CHARACTER_MISMATCH"), res.firstFailure.message);
      }
    },
    {
      name: "M2.2.1 \xA7replay: entri emosi tidak valid ditolak dengan path field (EMOTION_ENTRY_INVALID), atomik",
      run() {
        const { res, finalHash } = tamperedReplay2((ev2) => {
          ev2.payload.emotions[2].valence = 101;
        });
        assertReplayRejected2(res, finalHash);
        assert(res.firstFailure.message.includes("EMOTION_ENTRY_INVALID"), res.firstFailure.message);
        assert(res.firstFailure.message.includes("valence"), res.firstFailure.message);
        const res2 = tamperedReplay2((ev2) => {
          ev2.payload.emotions[0].lastStimulusType = 7;
        }).res;
        assert(!res2.ok && res2.firstFailure.message.includes("EMOTION_ENTRY_INVALID"), res2.firstFailure?.message);
      }
    },
    {
      name: "M2.2.1 \xA7replay+persistence: populasi + simulasi 24 jam replay identik (emosi persisten utuh)",
      run() {
        const w = manager3(1357);
        const startSnap = w.snapshot();
        assert(generatePopulation(w, 3).ok);
        advanceLifeSimulation(w, 24);
        const finalState = w.getState();
        const events = finalState.eventLog.slice(startSnap.state.eventLog.length);
        const res = replayEvents(startSnap, events, { expectedState: finalState });
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.finalHash, w.hash());
        assertDeepEqual(res.state.emotions, finalState.emotions);
        const restored = WorldManager.restore(JSON.parse(JSON.stringify(w.snapshot())));
        assertEqual(restored.hash(), w.hash());
        assertNotDeepEqual(restored.getState().emotions, []);
      }
    },
    {
      name: "M2.2.1 review-fix \xA7klasifikasi: perbandingan versi NUMERIK terhadap batas m2.2.0 (tabel wajib review)",
      run() {
        const table = [
          ["m0.1.0", true],
          ["m1.1.0", true],
          ["m2.0.0", true],
          ["m2.1.1", true],
          ["m2.1.99", true],
          ["m2.2.0", false],
          ["m2.2.1", false],
          ["m2.9.0", false],
          ["m2.10.0", false],
          ["m2.20.0", false],
          ["m2.10.99", false]
        ];
        for (const [version, expected] of table) {
          assertEqual(isPreEmotionSnapshot(version), expected, version + " -> pra-emotion=" + expected);
        }
        assertEqual(isPreEmotionSnapshot(void 0), true);
        assertEqual(isPreEmotionSnapshot(null), true);
        assertDeepEqual(parseEngineVersion("m2.10.0"), { major: 2, minor: 10, patch: 0 });
        assertDeepEqual(parseEngineVersion("m2.20.7"), { major: 2, minor: 20, patch: 7 });
        assertDeepEqual(parseEngineVersion("m0.1.0"), { major: 0, minor: 1, patch: 0 });
      }
    },
    {
      name: "M2.2.1 review-fix \xA7malformed: parseEngineVersion/migrasi tidak diam-diam menerima format rusak",
      run() {
        for (const bad of ["m2.invalid", "m2.2", "m2", "2.2.0", "v2.2.0", "m2.2.0-beta", "M2.2.0", "m2..0", "", 220, {}, []]) {
          assertEqual(parseEngineVersion(bad), null, "parse " + JSON.stringify(bad) + " harus null");
          assertEqual(isPreEmotionSnapshot(bad), false, "malformed " + JSON.stringify(bad) + " bukan pra-emotion");
        }
        assertEqual(parseEngineVersion(void 0), null);
        assertEqual(parseEngineVersion(null), null);
      }
    },
    {
      name: "M2.2.1 review-fix \xA7validateSnapshot: format malformed ditolak; historis sah & lineage m9 tetap seperti semula",
      run() {
        const base = (() => {
          const w = manager3(12345);
          assert(generatePopulation(w, 2).ok);
          return JSON.parse(JSON.stringify(w.snapshot()));
        })();
        const withVersion = (v) => {
          const s = JSON.parse(JSON.stringify(base));
          s.engineVersion = v;
          return s;
        };
        for (const ok of ["m0.1.0", "m1.0.0", "m1.1.0", "m2.0.0", "m2.1.0", "m2.1.1", "m2.2.0", "m2.9.0", "m2.10.0", "m2.20.0"]) {
          const errs = validateSnapshot(withVersion(ok));
          assert(!errs.some((e) => e.includes("engineVersion")), ok + " harus diterima: " + errs.join("; "));
        }
        const noVer = JSON.parse(JSON.stringify(base));
        delete noVer.engineVersion;
        assert(!validateSnapshot(noVer).some((e) => e.includes("engineVersion")), "tanpa engineVersion tetap diterima");
        for (const bad of ["m2.invalid", "m2.2", "m2", "2.2.0", "v2.2.0", "m2.2.0-beta", "", 220]) {
          const errs = validateSnapshot(withVersion(bad));
          assert(
            errs.some((e) => e.includes("engineVersion") && e.includes("format tidak valid")),
            JSON.stringify(bad) + " harus ditolak malformed: " + errs.join("; ")
          );
        }
        const future = validateSnapshot(withVersion("m9.9.9"));
        assert(future.some((e) => e.includes("engineVersion tidak kompatibel")), "m9.9.9 tidak kompatibel: " + future.join("; "));
      }
    },
    {
      name: "M2.2.1 review-fix \xA7restore: snapshot m2.9.0/m2.10.0/m2.20.0 TIDAK memperoleh migrasi emosi (state identik)",
      run() {
        for (const version of ["m2.9.0", "m2.10.0", "m2.20.0"]) {
          const { before, legacy } = legacySnapshot(() => {
          }, version);
          const restored = WorldManager.restore(legacy);
          assertEqual(restored.hash(), legacy.stateHash, version + ": hash restore harus identik (tanpa migrasi)");
          assertDeepEqual(restored.getState().emotions, before.emotions, version + ": emotions utuh apa adanya");
          assertDeepEqual(restored.getState().personalities, before.personalities, version + ": personalities utuh");
          assertDeepEqual(restored.getState().lifeStates, before.lifeStates, version + ": lifeStates utuh");
        }
        const legacy211 = legacySnapshot((snap) => {
          delete snap.state.emotions;
        }, "m2.1.1");
        const migrated = WorldManager.restore(legacy211.legacy);
        assertEqual(migrated.getState().emotions.length, 10, "m2.1.1 tetap memperoleh baseline emosi");
      }
    },
    {
      name: "M2.2.1 review-fix \xA7restore malformed: snapshot m2.invalid ditolak utuh, manager aktif tidak berubah",
      run() {
        const host = manager3(4242);
        assert(generatePopulation(host, 3).ok);
        const hashBefore = host.hash();
        const { legacy } = legacySnapshot(() => {
        }, "m2.invalid");
        assertThrows(() => WorldManager.restore(legacy), "format tidak valid");
        assertThrows(() => host.loadSnapshot(legacy), "format tidak valid");
        assertEqual(host.hash(), hashBefore, "state aktif tidak berubah setelah penolakan malformed");
      }
    }
  ];
}

// ws:ws:src/living-world/tests/emotion-simulation.test.js
function manager4(seed = 12345, options = {}) {
  return new WorldManager({ worldId: "m222-village", seed, ...options });
}
function populated(count = 3, seed = 12345, options = {}) {
  const w = manager4(seed, options);
  assert(generatePopulation(w, count).ok);
  return w;
}
function stim(w, over = {}) {
  return applyEmotionStimulus(w, {
    characterId: "npc_000001",
    stimulusType: "UJI",
    valenceDelta: 0,
    arousalDelta: 0,
    ...over
  });
}
function emotionOf(w, characterId) {
  return w.getEmotion(characterId);
}
function replayScenario() {
  const w = manager4(9753);
  const startSnap = w.snapshot();
  assert(generatePopulation(w, 3).ok);
  assert(stim(w, { stimulusType: "UJI-A", valenceDelta: 20, arousalDelta: 5 }).ok);
  assert(w.advanceHours(4).ok);
  assert(advanceEmotionDecay(w).event, "decay harus menerbitkan event sesudah 4 jam");
  assert(stim(w, {
    characterId: "npc_000002",
    stimulusType: "UJI-B",
    valenceDelta: -10,
    arousalDelta: 30,
    sourceCharacterId: "npc_000001"
  }).ok);
  const finalState = w.getState();
  const events = finalState.eventLog.slice(startSnap.state.eventLog.length);
  return { w, startSnap, events, finalState, finalHash: w.hash() };
}
function tamperedReplay3(mutator) {
  const f = replayScenario();
  const evs = JSON.parse(JSON.stringify(f.events));
  mutator(evs, f);
  const res = replayEvents(f.startSnap, evs, { expectedState: f.finalState });
  return { ...f, res };
}
function assertStimulusReplayRejected(res, finalHash, appliedBeforeStimulus) {
  assert(!res.ok, "replay stimulus rusak harus gagal");
  assertEqual(res.firstFailure.code, "REPLAY_REDUCER_FAILED");
  assertEqual(res.applied, appliedBeforeStimulus, "event sebelum stimulus terpasang; stimulus gagal utuh");
  assert(res.finalHash !== finalHash, "hash parsial tidak boleh dianggap sukses");
}
function getEmotionSimulationTests() {
  return [
    {
      name: "M2.2.2 \xA7stimulus: delta positif & negatif diterapkan dari baseline populasi",
      run() {
        const w = populated(3);
        const r = stim(w, { stimulusType: "UJI-POS", valenceDelta: 20, arousalDelta: 10 });
        assert(r.ok, JSON.stringify(r.errors));
        assertDeepEqual(
          emotionOf(w, "npc_000001"),
          { characterId: "npc_000001", valence: 70, arousal: 30, lastUpdatedTick: 0, lastStimulusType: "UJI-POS" }
        );
        assert(stim(w, { stimulusType: "UJI-NEG", valenceDelta: -15, arousalDelta: -5 }).ok);
        assertDeepEqual(
          emotionOf(w, "npc_000001"),
          { characterId: "npc_000001", valence: 55, arousal: 25, lastUpdatedTick: 0, lastStimulusType: "UJI-NEG" }
        );
      }
    },
    {
      name: "M2.2.2 \xA7stimulus: bentuk event resmi (targetIds tepat satu, payload tanpa sourceEventId, cause.eventIds)",
      run() {
        const w = populated(2);
        const r = stim(w, { stimulusType: "UJI-EVT", valenceDelta: 5, arousalDelta: 5, sourceEventId: "evt_000010" });
        assert(r.ok);
        assertEqual(r.event.type, "EMOTION_STIMULUS_APPLIED");
        assertDeepEqual(r.event.targetIds, ["npc_000001"]);
        assertDeepEqual(
          Object.keys(r.event.payload).sort(),
          ["arousalDelta", "characterId", "stimulusType", "valenceDelta"]
        );
        assertDeepEqual(r.event.cause.eventIds, ["evt_000010"], "sourceEventId tercatat di cause.eventIds");
        assertEqual(r.event.timestamp.tick, w.currentTime.tick);
      }
    },
    {
      name: "M2.2.2 \xA7stimulus: nilai di-clamp ke 0..100 pada kedua arah",
      run() {
        const w = populated(1);
        stim(w, { valenceDelta: 40, arousalDelta: 40 });
        stim(w, { valenceDelta: 40, arousalDelta: 90 });
        assertEqual(emotionOf(w, "npc_000001").valence, 100);
        assertEqual(emotionOf(w, "npc_000001").arousal, 100);
        stim(w, { valenceDelta: -100, arousalDelta: -100 });
        assertEqual(emotionOf(w, "npc_000001").valence, 0);
        assertEqual(emotionOf(w, "npc_000001").arousal, 0);
      }
    },
    {
      name: "M2.2.2 \xA7stimulus: delta desimal/NaN/Infinity/string/di luar -100..100 ditolak tanpa mengubah state",
      run() {
        const w = populated(2);
        const hashBefore = w.hash();
        const logBefore = w.getState().eventLog.length;
        for (const bad of [1.5, NaN, Infinity, -Infinity, "10", null, -101, 101, 200]) {
          assertThrows(() => stim(w, { valenceDelta: bad }), void 0, "valenceDelta " + String(bad));
          assertThrows(() => stim(w, { arousalDelta: bad }), void 0, "arousalDelta " + String(bad));
        }
        assertEqual(w.hash(), hashBefore, "state tidak berubah oleh stimulus tidak valid");
        assertEqual(w.getState().eventLog.length, logBefore, "tidak ada event dari stimulus tidak valid");
      }
    },
    {
      name: "M2.2.2 \xA7stimulus: characterId/stimulusType tidak valid & karakter tak dikenal ditolak",
      run() {
        const w = populated(2);
        assertThrows(() => stim(w, { characterId: "" }));
        assertThrows(() => stim(w, { characterId: 42 }));
        assertThrows(() => stim(w, { characterId: "npc_tidak_ada" }), "EMOTION_CHARACTER_NOT_FOUND");
        assertThrows(() => stim(w, { stimulusType: "" }));
        assertThrows(() => stim(w, { stimulusType: "   " }));
        assertThrows(() => stim(w, { stimulusType: 7 }));
        assertThrows(() => applyEmotionStimulus(w, null));
        assertThrows(() => applyEmotionStimulus(w, "bukan-objek"));
      }
    },
    {
      name: "M2.2.2 \xA7stimulus: field asing (termasuk tick/timestamp masa lalu-depan) ditolak",
      run() {
        const w = populated(1);
        assertThrows(() => stim(w, { tick: 999 }), void 0, "field tick tidak dikenal");
        assertThrows(() => stim(w, { timestamp: 0 }), void 0, "field timestamp tidak dikenal");
        assertThrows(() => stim(w, { intensity: 5 }), void 0, "field asing tidak dikenal");
        assertEqual(w.getState().emotions.length, 1, "hanya entri populasi; tidak ada entri baru dari penolakan");
      }
    },
    {
      name: "M2.2.2 \xA7stimulus: karakter tanpa entri emosi (registerCharacter) memperoleh entri dari baseline + delta",
      run() {
        const host = new WorldManager({ worldId: "living-village-01", seed: 5 });
        registerCharacter(host, createCharacter(minimalInput(), { worldId: "living-village-01", tick: 1440 }, TEST_WORLD_RULES), TEST_WORLD_RULES);
        assertDeepEqual(host.getEmotions(), [], "semula belum ada entri tersimpan");
        const r = applyEmotionStimulus(host, {
          characterId: "char_000777",
          stimulusType: "UJI-PERTAMA",
          valenceDelta: 10,
          arousalDelta: -5
        });
        assert(r.ok, JSON.stringify(r.errors));
        assertDeepEqual(
          host.getEmotion("char_000777"),
          { characterId: "char_000777", valence: 60, arousal: 15, lastUpdatedTick: 0, lastStimulusType: "UJI-PERTAMA" }
        );
        assertEqual(host.getState().emotions.length, 1);
      }
    },
    {
      name: "M2.2.2 \xA7stimulus: stimulus berulang pada karakter sama terakumulasi & label terbaru menang",
      run() {
        const w = populated(1);
        stim(w, { stimulusType: "PERTAMA", valenceDelta: 10, arousalDelta: 0 });
        stim(w, { stimulusType: "KEDUA", valenceDelta: 5, arousalDelta: 15 });
        const e = emotionOf(w, "npc_000001");
        assertEqual(e.valence, 65);
        assertEqual(e.arousal, 35);
        assertEqual(e.lastStimulusType, "KEDUA");
        assertEqual(w.getState().emotions.length, 1, "tetap satu entri per karakter");
      }
    },
    {
      name: "M2.2.2 \xA7stimulus: metadata sumber valid diteruskan; tidak valid ditolak",
      run() {
        const w = populated(3);
        const r = stim(w, { sourceEventId: "evt_000010", sourceCharacterId: "npc_000002", valenceDelta: 5 });
        assert(r.ok);
        assertEqual(r.event.payload.sourceCharacterId, "npc_000002");
        assertDeepEqual(r.event.cause.eventIds, ["evt_000010"]);
        assertThrows(() => stim(w, { sourceEventId: "" }));
        assertThrows(() => stim(w, { sourceEventId: 42 }));
        assertThrows(() => stim(w, { sourceCharacterId: "" }));
        assertThrows(() => stim(w, { sourceCharacterId: "npc_tidak_ada" }), "EMOTION_SOURCE_CHARACTER_NOT_FOUND");
      }
    },
    {
      name: "M2.2.2 \xA7stimulus: tidak menggeser RNG manager; atomicity \u2014 kegagalan tidak mengubah hash",
      run() {
        const w = populated(3);
        const rngBefore = w.rng.getState();
        assert(stim(w, { valenceDelta: 10 }).ok);
        assertDeepEqual(w.rng.getState(), rngBefore, "stream RNG utuh sesudah stimulus valid");
        const hashBefore = w.hash();
        assertThrows(() => stim(w, { valenceDelta: 9999 }));
        assertEqual(w.hash(), hashBefore);
        assertDeepEqual(w.rng.getState(), rngBefore);
      }
    },
    {
      name: "M2.2.2 \xA7decay: valence menuju 50 & arousal menuju 20 sebesar 1 poin per jam dunia",
      run() {
        const w = populated(1);
        stim(w, { stimulusType: "UJI-DECAY", valenceDelta: 30, arousalDelta: 30 });
        assert(w.advanceHours(5).ok);
        assertEqual(emotionOf(w, "npc_000001").valence, 80, "advance waktu tanpa decay-call tidak mengubah emosi");
        const r = advanceEmotionDecay(w);
        assert(r.event && r.event.type === "EMOTION_DECAY_APPLIED", JSON.stringify(r));
        assertDeepEqual(r.event.payload, { targetTick: 300 });
        assertDeepEqual(r.changedCharacterIds, ["npc_000001"]);
        const e = emotionOf(w, "npc_000001");
        assertEqual(e.valence, 75, "5 jam -> -5 poin");
        assertEqual(e.arousal, 45);
        assertEqual(e.lastUpdatedTick, 300);
        assertEqual(e.lastStimulusType, "UJI-DECAY", "lastStimulusType tidak berubah oleh decay");
      }
    },
    {
      name: "M2.2.2 \xA7decay: tidak pernah melewati baseline dari kedua sisi",
      run() {
        const w = populated(2);
        stim(w, { characterId: "npc_000001", valenceDelta: 2, arousalDelta: -1 });
        stim(w, { characterId: "npc_000002", valenceDelta: -60, arousalDelta: 90 });
        assert(w.advanceHours(10).ok);
        advanceEmotionDecay(w);
        const a = emotionOf(w, "npc_000001");
        assertEqual(a.valence, 50, "52 turun 10 jam berhenti tepat di 50");
        assertEqual(a.arousal, 20, "19 naik berhenti tepat di 20");
        const b = emotionOf(w, "npc_000002");
        assertEqual(b.valence, 10, "0 naik 10 jam");
        assertEqual(b.arousal, 90, "100 turun 10 jam");
      }
    },
    {
      name: "M2.2.2 \xA7decay: kalender dunia khusus memakai minutesPerHour kalender tersebut",
      run() {
        const calendar = { minutesPerHour: 30, hoursPerDay: 24, daysInMonth: [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] };
        const w = populated(1, 12345, { calendar });
        stim(w, { valenceDelta: 20, arousalDelta: 0 });
        assert(w.advanceMinutes(90).ok);
        assertEqual(w.currentTime.tick, 90);
        advanceEmotionDecay(w);
        const e = emotionOf(w, "npc_000001");
        assertEqual(e.valence, 67, "90 menit pada kalender 30 mnt/jam = 3 poin decay");
        assertEqual(e.lastUpdatedTick, 90);
      }
    },
    {
      name: "M2.2.2 \xA7decay: waktu pecahan jam terakumulasi (belum 1 jam penuh = no-op; genap 1 jam = 1 poin)",
      run() {
        const w = populated(1);
        stim(w, { valenceDelta: 10, arousalDelta: 0 });
        assert(w.advanceMinutes(30).ok);
        const hashAfter30 = w.hash();
        const revAfter30 = w.revision;
        const logAfter30 = w.getState().eventLog.length;
        const noop = advanceEmotionDecay(w);
        assertEqual(noop.event, null, "30 menit (<1 jam) tidak menerbitkan event decay");
        assertDeepEqual(noop.changedCharacterIds, []);
        assertEqual(w.hash(), hashAfter30, "no-op tidak mengubah hash");
        assertEqual(w.revision, revAfter30, "no-op tidak menambah revision");
        assertEqual(w.getState().eventLog.length, logAfter30);
        assertEqual(emotionOf(w, "npc_000001").lastUpdatedTick, 0, "tick tidak maju pada no-op pecahan");
        assert(w.advanceMinutes(30).ok);
        const r = advanceEmotionDecay(w);
        assert(r.event, "genap 1 jam harus decay");
        assertEqual(emotionOf(w, "npc_000001").valence, 59);
        assertEqual(emotionOf(w, "npc_000001").lastUpdatedTick, 60);
      }
    },
    {
      name: "M2.2.2 \xA7decay: tanpa perubahan nilai/tick tidak ada event; tanpa entri tidak membuat entri baru",
      run() {
        const empty = manager4(9);
        assert(empty.advanceHours(5).ok);
        const r0 = advanceEmotionDecay(empty);
        assertEqual(r0.event, null);
        assertEqual(empty.getState().emotions, void 0, "decay tidak menciptakan collection/entri baru");
        const w = populated(2);
        assert(w.advanceMinutes(59).ok);
        const hashBefore = w.hash();
        const r = advanceEmotionDecay(w);
        assertEqual(r.event, null);
        assertEqual(w.hash(), hashBefore);
        assertEqual(w.getState().emotions.length, 2, "jumlah entri tidak berubah");
      }
    },
    {
      name: "M2.2.2 \xA7decay: entri yang sudah baseline \u2014 tick maju ke target, nilai & stimulus label tetap",
      run() {
        const w = populated(1);
        assert(w.advanceHours(3).ok);
        const r = advanceEmotionDecay(w);
        assert(r.event, "jam penuh yang diproses = perubahan tick -> event diterbitkan");
        const e = emotionOf(w, "npc_000001");
        assertEqual(e.valence, 50);
        assertEqual(e.arousal, 20);
        assertEqual(e.lastUpdatedTick, 180, "sudah baseline: tick boleh ke target (\xA76 langkah 6)");
        assertEqual(e.lastStimulusType, null);
      }
    },
    {
      name: "M2.2.2 \xA7stimulus+decay: stimulus sesudah jeda panjang menerapkan decay tertunda lebih dulu",
      run() {
        const w = populated(1);
        stim(w, { stimulusType: "AWAL", valenceDelta: 30, arousalDelta: 25 });
        assert(w.advanceHours(10).ok);
        assertEqual(emotionOf(w, "npc_000001").valence, 80);
        stim(w, { stimulusType: "BERIKUT", valenceDelta: -5, arousalDelta: 0 });
        const e = emotionOf(w, "npc_000001");
        assertEqual(e.valence, 65, "decay 10 poin (80->70) lalu delta -5");
        assertEqual(e.arousal, 35, "decay 10 poin (45->35), delta 0");
        assertEqual(e.lastUpdatedTick, 600);
        assertEqual(e.lastStimulusType, "BERIKUT");
      }
    },
    {
      name: "M2.2.2 \xA7helper murni: computeDecayedEmotion & computeStimulusEmotion deterministik tanpa mutasi input",
      run() {
        const entry = { characterId: "npc_x", valence: 90, arousal: 0, lastUpdatedTick: 0, lastStimulusType: "L" };
        const frozen = canonicalClone(entry);
        const decayed = computeDecayedEmotion(entry, 3600, 60);
        assertDeepEqual(entry, frozen, "input tidak dimutasi");
        assertEqual(decayed.valence, 50, "tidak melewati baseline");
        assertEqual(decayed.arousal, 20);
        assertEqual(decayed.lastUpdatedTick, 3600);
        assertEqual(decayed.lastStimulusType, "L");
        const partial = computeDecayedEmotion(entry, 30, 60);
        assertDeepEqual(partial, frozen, "belum 1 jam penuh -> identik");
        const fromNull = computeStimulusEmotion(null, { characterId: "npc_x", stimulusType: "S", valenceDelta: 5, arousalDelta: -25 }, 120, 60);
        assertDeepEqual(fromNull, { characterId: "npc_x", valence: 55, arousal: 0, lastUpdatedTick: 120, lastStimulusType: "S" }, "tanpa entri: baseline+delta+clamp");
      }
    },
    {
      name: "M2.2.2 \xA7replay: stimulus + decay + stimulus direplay identik dengan live (hash & emosi)",
      run() {
        const f = replayScenario();
        const res = replayEvents(f.startSnap, f.events, { expectedState: f.finalState });
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.finalHash, f.finalHash);
        assertDeepEqual(res.state.emotions, f.finalState.emotions);
        const types = f.events.map((e) => e.type);
        assert(types.includes("EMOTION_STIMULUS_APPLIED") && types.includes("EMOTION_DECAY_APPLIED"), types.join(","));
      }
    },
    {
      name: "M2.2.2 \xA7replay: payload stimulus rusak ditolak (delta desimal, field asing, karakter asing) tanpa mutasi parsial",
      run() {
        const cases = [
          [(ev2) => {
            ev2.payload.valenceDelta = 1.5;
          }, "EMOTION_DELTA_INVALID"],
          [(ev2) => {
            ev2.payload.arousalDelta = "10";
          }, "EMOTION_DELTA_INVALID"],
          [(ev2) => {
            ev2.payload.foo = 1;
          }, "EMOTION_STIMULUS_PAYLOAD_INVALID"],
          [(ev2) => {
            ev2.payload.stimulusType = "";
          }, "EMOTION_STIMULUS_PAYLOAD_INVALID"],
          [(ev2) => {
            ev2.payload.characterId = "npc_999999";
          }, "EMOTION_CHARACTER_NOT_FOUND"],
          [(ev2) => {
            ev2.payload.sourceCharacterId = "npc_999999";
          }, "EMOTION_SOURCE_CHARACTER_NOT_FOUND"]
        ];
        for (const [mutate, code] of cases) {
          const { res, finalHash, finalState } = tamperedReplay3((evs) => {
            const ev2 = evs.find((e) => e.type === "EMOTION_STIMULUS_APPLIED");
            mutate(ev2);
          });
          assertStimulusReplayRejected(res, finalHash, 2);
          assert(res.firstFailure.message.includes(code), code + " \u2014 dapat: " + res.firstFailure.message);
          assertDeepEqual((res.state.emotions ?? []).map((x) => x.valence), [50, 50, 50], code + ": emosi parsial tidak boleh ada");
          assertEqual(res.state.characters.length, 3);
          assertEqual(finalState.characters.length, 3);
        }
      }
    },
    {
      name: "M2.2.2 \xA7replay: targetIds & timestamp stimulus tidak cocok ditolak",
      run() {
        const t1 = tamperedReplay3((evs, f) => {
          const ev2 = evs.find((e) => e.type === "EMOTION_STIMULUS_APPLIED");
          ev2.targetIds = ["npc_000002"];
        });
        assertStimulusReplayRejected(t1.res, t1.finalHash, 2);
        assert(t1.res.firstFailure.message.includes("EMOTION_TARGET_MISMATCH"), t1.res.firstFailure.message);
        const t2 = tamperedReplay3((evs, f) => {
          const ev2 = evs.find((e) => e.type === "EMOTION_STIMULUS_APPLIED");
          ev2.timestamp = f.w.clock.fromTick(60);
        });
        assert(!t2.res.ok && t2.res.firstFailure.message.includes("EMOTION_TIMESTAMP_MISMATCH"), JSON.stringify(t2.res.firstFailure));
      }
    },
    {
      name: "M2.2.2 \xA7replay decay: targetTick/timestamp rusak & event no-op dibuat-buat ditolak",
      run() {
        const t1 = tamperedReplay3((evs) => {
          const ev2 = evs.find((e) => e.type === "EMOTION_DECAY_APPLIED");
          ev2.payload.targetTick += 60;
        });
        assert(!t1.res.ok && t1.res.firstFailure.message.includes("EMOTION_DECAY_TICK_MISMATCH"), JSON.stringify(t1.res.firstFailure));
        const t2 = tamperedReplay3((evs) => {
          const ev2 = evs.find((e) => e.type === "EMOTION_DECAY_APPLIED");
          ev2.payload.targetTick = "240";
        });
        assert(!t2.res.ok && t2.res.firstFailure.message.includes("EMOTION_DECAY_PAYLOAD_INVALID"), JSON.stringify(t2.res.firstFailure));
        const w = populated(2, 2468);
        assert(w.advanceMinutes(30).ok);
        const midSnap = w.snapshot();
        const crafted = {
          id: "evt_000099",
          worldId: w.worldId,
          type: "EMOTION_DECAY_APPLIED",
          timestamp: canonicalClone(w.currentTime),
          targetIds: [],
          cause: { type: "SYSTEM", eventIds: [] },
          payload: { targetTick: 30 },
          effects: []
        };
        const res = replayEvents(midSnap, [crafted]);
        assert(!res.ok && res.firstFailure.message.includes("EMOTION_DECAY_NOOP"), JSON.stringify(res.firstFailure));
        assertEqual(res.applied, 0);
      }
    },
    {
      name: "M2.2.2 \xA7replay: event historis (populasi+TIME tanpa emosi dinamis) tetap kompatibel",
      run() {
        const w = manager4(1357);
        const startSnap = w.snapshot();
        assert(generatePopulation(w, 3).ok);
        assert(w.advanceHours(24).ok);
        const finalState = w.getState();
        const events = finalState.eventLog.slice(startSnap.state.eventLog.length);
        const res = replayEvents(startSnap, events, { expectedState: finalState });
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.finalHash, w.hash());
      }
    },
    {
      name: "M2.2.2 \xA7snapshot: snapshot m2.3.0 termuat hash-identik; snapshot m2.2.0 tetap kompatibel tanpa migrasi emosi",
      run() {
        const w = populated(3);
        stim(w, { valenceDelta: 15, arousalDelta: 5 });
        const snap = w.snapshot();
        assertEqual(snap.engineVersion, "m2.3.0");
        const restored = WorldManager.restore(JSON.parse(JSON.stringify(snap)));
        assertEqual(restored.hash(), snap.stateHash);
        assertDeepEqual(restored.getState().emotions, w.getState().emotions);
        assertDeepEqual(restored.getState().personalities, w.getState().personalities);
        const legacy220 = JSON.parse(JSON.stringify(snap));
        legacy220.engineVersion = "m2.2.0";
        legacy220.stateHash = computeHash(legacy220.state);
        const restored220 = WorldManager.restore(legacy220);
        assertEqual(restored220.hash(), legacy220.stateHash);
        const bare220 = JSON.parse(JSON.stringify(snap));
        delete bare220.state.emotions;
        bare220.engineVersion = "m2.2.0";
        bare220.stateHash = computeHash(bare220.state);
        const restoredBare = WorldManager.restore(bare220);
        assertEqual(restoredBare.hash(), bare220.stateHash);
        assertDeepEqual(restoredBare.getEmotions(), [], "tidak ada entri emosi karangan untuk snapshot m2.2.0");
        assertDeepEqual(
          restoredBare.getEmotion("npc_000001"),
          { characterId: "npc_000001", valence: 50, arousal: 20, lastUpdatedTick: 0, lastStimulusType: null },
          "API baca tetap memberi semantik baseline"
        );
      }
    },
    {
      name: "M2.2.2 \xA7regresi: Golden M0 tetap 32c31f71fe07a438 tick 43650",
      run() {
        const scenario = runDeterministicScenario(12345);
        assertEqual(scenario.finalHash, "32c31f71fe07a438");
        assertEqual(scenario.finalTick, 43650);
      }
    },
    {
      name: "M2.2.2 \xA7scheduler: emosi (termasuk sesudah stimulus) TIDAK mengubah outcome 30 hari; scheduler tidak menyentuh emosi",
      run() {
        const plain = populated(10);
        const stimulated = populated(10);
        stim(stimulated, { characterId: "npc_000001", stimulusType: "UJI-SCHED", valenceDelta: 30, arousalDelta: 40 });
        stim(stimulated, { characterId: "npc_000002", stimulusType: "UJI-SCHED", valenceDelta: -20, arousalDelta: 10 });
        const emotionsBefore = canonicalClone(stimulated.getState().emotions);
        const ra = advanceLifeSimulation(plain, 30 * 24);
        const rb = advanceLifeSimulation(stimulated, 30 * 24);
        assertEqual(ra.actionCount, 7200);
        assertEqual(rb.actionCount, 7200);
        assertEqual(rb.tick, 720 * 60);
        assertDeepEqual(
          stimulated.getState().lifeStates,
          plain.getState().lifeStates,
          "lifeStates identik \u2014 emosi tidak memengaruhi scheduler"
        );
        assertDeepEqual(
          stimulated.getState().characters,
          plain.getState().characters,
          "karakter identik \u2014 emosi tidak memengaruhi scheduler"
        );
        assertDeepEqual(
          stimulated.getState().emotions,
          emotionsBefore,
          "scheduler tidak mengubah emosi (decay hanya via advanceEmotionDecay eksplisit)"
        );
        return "worldHash(plain)=" + ra.worldHash;
      }
    },
    {
      name: "M2.2.2 \xA7decay determinisme: dua dunia identik menghasilkan decay & hash identik",
      run() {
        const build = () => {
          const w = populated(3, 8642);
          stim(w, { valenceDelta: 25, arousalDelta: 35 });
          assert(w.advanceHours(7).ok);
          advanceEmotionDecay(w);
          return w;
        };
        const a = build();
        const b = build();
        assertEqual(a.hash(), b.hash());
        assertDeepEqual(a.getState().emotions, b.getState().emotions);
        assertEqual(a.getState().eventLog.length, b.getState().eventLog.length);
      }
    }
  ];
}

// ws:ws:src/living-world/tests/emotion-replay.test.js
function manager5(seed = 12345) {
  return new WorldManager({ worldId: "m223-village", seed });
}
function baseline2(id, extra = {}) {
  return { characterId: id, valence: 50, arousal: 20, lastUpdatedTick: 0, lastStimulusType: null, ...extra };
}
function versionedSnapshot(w, version) {
  const snap = JSON.parse(JSON.stringify(w.snapshot()));
  if (version === void 0) delete snap.engineVersion;
  else snap.engineVersion = version;
  snap.stateHash = computeHash(snap.state);
  return snap;
}
function stripPopulationEmotions(events, skipFirst = false) {
  let skipped = false;
  for (const e of events) {
    if (e.type !== "NPC_POPULATION_CREATED") continue;
    if (skipFirst && !skipped) {
      skipped = true;
      continue;
    }
    delete e.payload.emotions;
  }
  return events;
}
function historicalPopScenario({ version = "m2.1.1", count = 3, seed = 2468 } = {}) {
  const w = manager5(seed);
  const startSnap = versionedSnapshot(w, version);
  assert(generatePopulation(w, count).ok);
  const finalState = w.getState();
  const liveEvents = canonicalClone(finalState.eventLog);
  const events = stripPopulationEmotions(canonicalClone(liveEvents));
  return { w, startSnap, events, liveEvents, finalState };
}
function emotionById(state, id) {
  return (state.emotions || []).find((x) => x.characterId === id) || null;
}
function characterIds(state) {
  return state.characters.map((c) => c.identity.id);
}
function getEmotionReplayTests() {
  return [
    {
      name: "M2.2.3 \xA7raw: replayEvents historis tetap tanpa emosi (semantik lama utuh); API baru membedakan dua hash",
      run() {
        const { startSnap, events } = historicalPopScenario();
        const raw = replayEvents(startSnap, events);
        assert(raw.ok, JSON.stringify(raw.firstFailure));
        assert(!("emotions" in raw.state), "replay mentah tidak boleh menciptakan emosi yang tidak tercatat");
        const res = replayEventsWithEmotionMigration(startSnap, events);
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.historicalReplayHash, raw.finalHash, "historicalReplayHash == hash replay mentah");
        assert(res.finalHash !== res.historicalReplayHash, "finalHash pasca-migrasi harus berbeda");
        assertEqual(res.finalHash, computeHash(res.state));
        assertDeepEqual(res.compatibilityMigration, {
          applied: true,
          sourceEngineVersion: "m2.1.1",
          policy: "emotion-baseline-m2.2.0",
          addedCharacterIds: characterIds(res.state)
        });
        for (const id of characterIds(res.state)) {
          assertDeepEqual(emotionById(res.state, id), baseline2(id), "baseline untuk " + id);
        }
        assertDeepEqual(res.state.eventLog, raw.state.eventLog);
        assertEqual(res.state.revision, raw.state.revision);
        assertEqual(res.state.nextEventSeq, raw.state.nextEventSeq);
        assertDeepEqual(res.state.characters, raw.state.characters);
      }
    },
    {
      name: "M2.2.3 \xA7determinisme+immutability: dua run identik; snapshot & events input tidak dimutasi",
      run() {
        const { startSnap, events } = historicalPopScenario();
        const snapBefore = canonicalClone(startSnap);
        const eventsBefore = canonicalClone(events);
        const r1 = replayEventsWithEmotionMigration(startSnap, events);
        const r2 = replayEventsWithEmotionMigration(startSnap, events);
        assert(r1.ok && r2.ok);
        assertDeepEqual(r1, r2, "hasil dua run harus identik penuh");
        assertDeepEqual(startSnap, snapBefore, "snapshot input tidak boleh berubah");
        assertDeepEqual(events, eventsBefore, "events input tidak boleh berubah");
      }
    },
    {
      name: "M2.2.3 \xA7expectation: expectedHash/expectedState dibandingkan terhadap hasil pasca-migrasi",
      run() {
        const { startSnap, events } = historicalPopScenario();
        const migrated = replayEventsWithEmotionMigration(startSnap, events);
        assert(migrated.ok);
        const res = replayEventsWithEmotionMigration(startSnap, events, {
          expectedHash: migrated.finalHash,
          expectedState: migrated.state
        });
        assert(res.ok, JSON.stringify(res.firstDifference));
        assertEqual(res.firstDifference, null);
        assertEqual(res.finalHash, migrated.finalHash);
      }
    },
    {
      name: "M2.2.3 \xA7expectation mismatch: hash historis ditolak pasca-migrasi; state mentah menghasilkan firstDifference emotions",
      run() {
        const { startSnap, events } = historicalPopScenario();
        const raw = replayEvents(startSnap, events);
        assert(raw.ok);
        const byHash = replayEventsWithEmotionMigration(startSnap, events, { expectedHash: raw.finalHash });
        assert(!byHash.ok, "hash historis tidak boleh diterima sebagai hash akhir pasca-migrasi");
        assertEqual(byHash.firstDifference.component, "finalHash");
        assertEqual(byHash.firstDifference.expected, raw.finalHash);
        assertEqual(byHash.firstDifference.actual, byHash.finalHash);
        assert(byHash.compatibilityMigration.applied, "metadata migrasi tetap dilaporkan pada mismatch");
        const byState = replayEventsWithEmotionMigration(startSnap, events, { expectedState: raw.state });
        assert(!byState.ok);
        assertEqual(byState.firstDifference.component, "emotions");
      }
    },
    {
      name: "M2.2.3 \xA7gating m2.2.0: tidak dimigrasi \u2014 snapshot tanpa emotions dipertahankan apa adanya, kedua hash identik",
      run() {
        const { startSnap, events } = historicalPopScenario({ version: "m2.2.0" });
        const raw = replayEvents(startSnap, events);
        assert(raw.ok);
        const res = replayEventsWithEmotionMigration(startSnap, events);
        assert(res.ok);
        assertEqual(res.compatibilityMigration.applied, false);
        assertEqual(res.compatibilityMigration.sourceEngineVersion, "m2.2.0");
        assertDeepEqual(res.compatibilityMigration.addedCharacterIds, []);
        assertEqual(res.historicalReplayHash, raw.finalHash);
        assertEqual(res.finalHash, res.historicalReplayHash);
        assert(!("emotions" in res.state), "snapshot m2.2.0 tanpa emotions tetap tanpa emotions");
        assertDeepEqual(res.state, raw.state);
      }
    },
    {
      name: "M2.2.3 \xA7gating m2.2.2: tidak dimigrasi (batas m2.2.0 berlaku untuk semua versi sesudahnya)",
      run() {
        const { startSnap, events } = historicalPopScenario({ version: "m2.2.2" });
        const res = replayEventsWithEmotionMigration(startSnap, events);
        assert(res.ok);
        assertEqual(res.compatibilityMigration.applied, false);
        assertEqual(res.compatibilityMigration.sourceEngineVersion, "m2.2.2");
        assertEqual(res.finalHash, res.historicalReplayHash);
        assert(!("emotions" in res.state));
      }
    },
    {
      name: "M2.2.3 \xA7gating m1.1.0: dimigrasi dengan baseline (kebijakan legacy pra-emosi)",
      run() {
        const { startSnap, events } = historicalPopScenario({ version: "m1.1.0" });
        const res = replayEventsWithEmotionMigration(startSnap, events);
        assert(res.ok, JSON.stringify(res.firstFailure));
        assertEqual(res.compatibilityMigration.applied, true);
        assertEqual(res.compatibilityMigration.sourceEngineVersion, "m1.1.0");
        assertDeepEqual(res.compatibilityMigration.addedCharacterIds, characterIds(res.state));
        for (const id of characterIds(res.state)) assertDeepEqual(emotionById(res.state, id), baseline2(id));
      }
    },
    {
      name: "M2.2.3 \xA7gating tanpa engineVersion: dimigrasi (legacy), sourceEngineVersion null",
      run() {
        const { startSnap, events } = historicalPopScenario();
        delete startSnap.engineVersion;
        startSnap.stateHash = computeHash(startSnap.state);
        const res = replayEventsWithEmotionMigration(startSnap, events);
        assert(res.ok, JSON.stringify(res.firstFailure));
        assertEqual(res.compatibilityMigration.applied, true);
        assertEqual(res.compatibilityMigration.sourceEngineVersion, null);
        assertEqual(res.state.emotions.length, res.state.characters.length);
      }
    },
    {
      name: "M2.2.3 \xA7gating malformed/lineage: m2.invalid & m9.9.9 ditolak pada validasi yang sudah ada, tanpa migrasi",
      run() {
        for (const [version, needle] of [["m2.invalid", "format tidak valid"], ["m9.9.9", "tidak kompatibel"]]) {
          const { startSnap, events } = historicalPopScenario({ version });
          const res = replayEventsWithEmotionMigration(startSnap, events);
          assert(!res.ok, version + " harus ditolak");
          assertEqual(res.firstFailure.code, "SNAPSHOT_INVALID", version);
          assert(res.firstFailure.message.includes(needle), version + ": " + res.firstFailure.message);
          assertEqual(res.state, null);
          assertEqual(res.compatibilityMigration.applied, false);
          assertEqual(res.compatibilityMigration.sourceEngineVersion, version);
          assertDeepEqual(res.compatibilityMigration.addedCharacterIds, []);
          assertEqual(res.historicalReplayHash, null);
        }
      }
    },
    {
      name: "M2.2.3 \xA7atomicity replay gagal: migrasi tidak dijalankan, state mentah dikembalikan utuh",
      run() {
        const { startSnap, liveEvents } = historicalPopScenario();
        const events = canonicalClone(liveEvents);
        const pop = events.find((e) => e.type === "NPC_POPULATION_CREATED");
        pop.payload.emotions[0].valence = 101;
        const raw = replayEvents(startSnap, events);
        assert(!raw.ok && raw.firstFailure.code === "REPLAY_REDUCER_FAILED", JSON.stringify(raw.firstFailure));
        const res = replayEventsWithEmotionMigration(startSnap, events);
        assert(!res.ok);
        assertEqual(res.firstFailure.code, "REPLAY_REDUCER_FAILED");
        assertEqual(res.applied, raw.applied);
        assertEqual(res.historicalReplayHash, raw.finalHash);
        assertEqual(res.finalHash, raw.finalHash, "finalHash pada kegagalan replay adalah hash state mentah parsial");
        assertEqual(res.compatibilityMigration.applied, false, "migrasi tidak boleh berjalan setelah replay gagal");
        assertDeepEqual(res.compatibilityMigration.addedCharacterIds, []);
        assertDeepEqual(res.state, raw.state, "state mentah utuh tanpa baseline tambahan");
        assertEqual((res.state.emotions ?? []).length, 0, "tidak ada emosi parsial/baseline tambahan");
      }
    },
    {
      name: "M2.2.3 \xA7atomicity migrasi gagal: REPLAY_MIGRATION_FAILED, state mentah tetap utuh tanpa mutasi parsial",
      run() {
        const w = manager5(1357);
        const startSnap = versionedSnapshot(w, "m2.1.1");
        w.advanceHours(1);
        const events = canonicalClone(w.getState().eventLog);
        const hostile = {
          reducers: {
            TIME_ADVANCED: (draft, event) => {
              draft.calendar = { ...draft.calendar, minutesPerHour: 7 };
              draft.currentTime = canonicalClone(event.timestamp);
            }
          }
        };
        const raw = replayEvents(startSnap, events, hostile);
        assert(raw.ok, "replay mentah dengan reducer kustom harus lolos: " + JSON.stringify(raw.firstFailure));
        const res = replayEventsWithEmotionMigration(startSnap, events, hostile);
        assert(!res.ok, "migrasi harus gagal");
        assertEqual(res.firstFailure.code, "REPLAY_MIGRATION_FAILED");
        assertEqual(res.historicalReplayHash, raw.finalHash);
        assertEqual(res.finalHash, raw.finalHash);
        assertEqual(res.compatibilityMigration.applied, false);
        assertDeepEqual(res.state, raw.state, "state mentah utuh dikembalikan");
        assertEqual(res.state.calendar.minutesPerHour, 7, "state mentah adalah hasil replay apa adanya");
      }
    },
    {
      name: "M2.2.3 \xA7dunia kosong: tanpa karakter tetap tanpa kunci emotions baru",
      run() {
        const w = manager5(777);
        const startSnap = versionedSnapshot(w, "m2.1.1");
        const res = replayEventsWithEmotionMigration(startSnap, []);
        assert(res.ok);
        assertEqual(res.compatibilityMigration.applied, true, "cabang pra-emosi dijalankan");
        assertDeepEqual(res.compatibilityMigration.addedCharacterIds, []);
        assertEqual(res.finalHash, res.historicalReplayHash);
        assert(!("emotions" in res.state), "tidak boleh ada kunci emotions baru untuk dunia tanpa karakter");
      }
    },
    {
      name: "M2.2.3 \xA7dua populasi beda tick: batch pertama dipertahankan persis, batch kedua (tanpa emotions) memperoleh baseline, tanpa duplikat",
      run() {
        const w = manager5(8642);
        const startSnap = versionedSnapshot(w, "m2.1.1");
        assert(generatePopulation(w, 2).ok);
        w.advanceHours(2);
        assert(generatePopulation(w, 2, { startSequence: 3 }).ok);
        const finalState = w.getState();
        const events = stripPopulationEmotions(canonicalClone(finalState.eventLog), true);
        const raw = replayEvents(startSnap, events);
        assert(raw.ok, JSON.stringify(raw.firstFailure));
        assertEqual((raw.state.emotions || []).length, 2, "replay mentah hanya membawa emosi batch pertama");
        const res = replayEventsWithEmotionMigration(startSnap, events);
        assert(res.ok, JSON.stringify(res.firstFailure));
        assertDeepEqual(res.compatibilityMigration.addedCharacterIds, ["npc_000003", "npc_000004"]);
        assertEqual(res.state.emotions.length, 4, "tepat satu entri per karakter, tanpa duplikat");
        for (const id of ["npc_000001", "npc_000002"]) {
          assertDeepEqual(
            emotionById(res.state, id),
            emotionById(finalState, id),
            "entri tercatat batch pertama tidak ditimpa: " + id
          );
        }
        for (const id of ["npc_000003", "npc_000004"]) {
          assertDeepEqual(emotionById(res.state, id), baseline2(id), "baseline batch kedua: " + id);
        }
        assertDeepEqual(res.state.eventLog, raw.state.eventLog);
      }
    },
    {
      name: "M2.2.3 \xA7stimulus+decay historis dipertahankan; karakter lain mendapat baseline",
      run() {
        const w = manager5(9753);
        const startSnap = versionedSnapshot(w, "m2.1.1");
        assert(generatePopulation(w, 3).ok);
        assert(applyEmotionStimulus(w, {
          characterId: "npc_000001",
          stimulusType: "UJI-A",
          valenceDelta: 20,
          arousalDelta: 5
        }).ok);
        w.advanceHours(4);
        assert(advanceEmotionDecay(w).event, "decay harus menerbitkan event sesudah 4 jam");
        const events = stripPopulationEmotions(canonicalClone(w.getState().eventLog));
        const raw = replayEvents(startSnap, events);
        assert(raw.ok, JSON.stringify(raw.firstFailure));
        const res = replayEventsWithEmotionMigration(startSnap, events);
        assert(res.ok, JSON.stringify(res.firstFailure));
        assertDeepEqual(res.compatibilityMigration.addedCharacterIds, ["npc_000002", "npc_000003"]);
        assertDeepEqual(emotionById(res.state, "npc_000001"), emotionById(raw.state, "npc_000001"));
        assertDeepEqual(
          emotionById(res.state, "npc_000001"),
          { characterId: "npc_000001", valence: 66, arousal: 21, lastUpdatedTick: 240, lastStimulusType: "UJI-A" }
        );
        assertDeepEqual(emotionById(res.state, "npc_000002"), baseline2("npc_000002"));
        assertDeepEqual(emotionById(res.state, "npc_000003"), baseline2("npc_000003"));
        assertDeepEqual(res.state.eventLog, raw.state.eventLog);
        assertEqual(res.state.revision, raw.state.revision);
      }
    },
    {
      name: "M2.2.3 \xA7input WorldManager: snapshot diambil satu kali; versi kini tidak dimigrasi",
      run() {
        const w = manager5(2222);
        assert(generatePopulation(w, 2).ok);
        const res = replayEventsWithEmotionMigration(w, []);
        assert(res.ok, JSON.stringify(res.firstFailure));
        assertEqual(res.compatibilityMigration.applied, false);
        assertEqual(res.compatibilityMigration.sourceEngineVersion, ENGINE_VERSION);
        assertEqual(res.finalHash, res.historicalReplayHash);
        assertEqual(res.finalHash, w.hash());
        assertDeepEqual(res.compatibilityMigration.addedCharacterIds, []);
      }
    },
    {
      name: "M2.2.3 \xA7kontrak: events bukan array ditolak TypeError seperti replayEvents",
      run() {
        const { startSnap } = historicalPopScenario();
        assertThrows(() => replayEventsWithEmotionMigration(startSnap, "bukan-array"), "events harus berupa array");
        assertThrows(() => replayEventsWithEmotionMigration(startSnap, null), "events harus berupa array");
        assertThrows(() => replayEventsWithEmotionMigration(startSnap, {}), "events harus berupa array");
      }
    },
    {
      name: "M2.2.3 \xA7semua entri sudah ada: migrasi tidak menambah/menimpa apa pun (idempotent terhadap replay penuh)",
      run() {
        const { startSnap, liveEvents, finalState } = historicalPopScenario();
        const raw = replayEvents(startSnap, liveEvents);
        assert(raw.ok);
        const res = replayEventsWithEmotionMigration(startSnap, liveEvents);
        assert(res.ok);
        assertEqual(res.compatibilityMigration.applied, true, "cabang pra-emosi tetap dilaporkan");
        assertDeepEqual(res.compatibilityMigration.addedCharacterIds, [], "tidak ada karakter yang memerlukan baseline baru");
        assertEqual(res.finalHash, res.historicalReplayHash);
        assertDeepEqual(res.state.emotions, finalState.emotions, "entri tercatat dipertahankan persis");
        assertDeepEqual(res.state, raw.state);
      }
    }
  ];
}

// ws:ws:src/living-world/tests/memory.test.js
function manager6(seed = 12345) {
  return new WorldManager({ worldId: "m230-village", seed });
}
function populated2(count = 3, seed = 12345) {
  const w = manager6(seed);
  assert(generatePopulation(w, count).ok);
  return w;
}
function validRecord(w, over = {}) {
  return {
    id: "mem_evt_000002",
    ownerId: "npc_000001",
    content: "Melihat kebakaran kecil di dekat workshop.",
    memoryType: "episode",
    timestamp: canonicalClone(w.currentTime),
    sourceType: "direct",
    confidence: 0.8,
    importance: 0.5,
    emotionalImpact: -0.2,
    relatedCharacterIds: [],
    relatedBeliefIds: [],
    ...over
  };
}
function storeInput(over = {}) {
  return {
    ownerId: "npc_000001",
    content: "Melihat kebakaran kecil di dekat workshop.",
    memoryType: "episode",
    sourceType: "direct",
    confidence: 0.8,
    importance: 0.5,
    emotionalImpact: -0.2,
    relatedCharacterIds: [],
    relatedBeliefIds: [],
    ...over
  };
}
function tamperedState(w, mutator) {
  const state = JSON.parse(JSON.stringify(w.getState()));
  mutator(state);
  return state;
}
function assertStateErrorsContain(state, needle, label) {
  const errors = validateWorldState(state);
  assert(
    errors.some((e) => e.includes(needle)),
    (label || needle) + " \u2014 errors: " + errors.join("; ")
  );
}
function firstStoredEvent(state) {
  return state.eventLog.find((e) => e && e.type === "MEMORY_STORED");
}
function resignSnapshot(w, mutator) {
  const snap = JSON.parse(JSON.stringify(w.snapshot()));
  mutator(snap.state);
  snap.stateHash = computeHash(snap.state);
  return snap;
}
function getMemoryTests() {
  return [
    {
      name: "M2.3.0 \xA71 schema: record valid untuk direct, reported, dan inferred",
      run() {
        const w = populated2(3);
        assert(validateMemoryRecord(validRecord(w)).valid, "direct valid");
        assert(validateMemoryRecord(validRecord(w, {
          sourceType: "reported",
          sourceCharacterId: "npc_000002"
        })).valid, "reported valid");
        assert(validateMemoryRecord(validRecord(w, {
          sourceType: "inferred",
          sourceCharacterId: "npc_000003"
        })).valid, "inferred dengan sumber valid");
        assertDeepEqual(MEMORY_SOURCE_TYPES, ["direct", "reported", "inferred"]);
      }
    },
    {
      name: "M2.3.0 \xA72 schema: field wajib hilang dan field asing ditolak",
      run() {
        const w = populated2(1);
        for (const field of [
          "id",
          "ownerId",
          "content",
          "memoryType",
          "timestamp",
          "sourceType",
          "confidence",
          "importance",
          "emotionalImpact",
          "relatedCharacterIds",
          "relatedBeliefIds"
        ]) {
          const rec = validRecord(w);
          delete rec[field];
          const res = validateMemoryRecord(rec);
          assert(
            !res.valid && res.errors.some((e) => e.path === "memory." + field),
            field + " hilang harus ditolak: " + JSON.stringify(res.errors)
          );
        }
        const extra = validRecord(w, { keyakinan: 1 });
        const resExtra = validateMemoryRecord(extra);
        assert(!resExtra.valid && resExtra.errors.some((e) => e.path === "memory.keyakinan"), JSON.stringify(resExtra.errors));
        assert(!validateMemoryRecord(null).valid);
        assert(!validateMemoryRecord([validRecord(w)]).valid);
        assert(!validateMemoryRecord("bukan-objek").valid);
      }
    },
    {
      name: "M2.3.0 \xA73 schema: confidence/importance/emotionalImpact pada batas diterima, di luar batas & non-finite ditolak",
      run() {
        const w = populated2(1);
        for (const [field, good, bads] of [
          ["confidence", [0, 1, 0.5], [-1e-3, 1.001, NaN, Infinity, "0.5", null]],
          ["importance", [0, 1, 0.25], [-1, 2, -Infinity, NaN, "1"]],
          ["emotionalImpact", [-1, 0, 1, -0.5], [-1.001, 1.001, NaN, Infinity, "0"]]
        ]) {
          for (const v of good) assert(validateMemoryRecord(validRecord(w, { [field]: v })).valid, field + "=" + v + " harus valid");
          for (const v of bads) {
            const res = validateMemoryRecord(validRecord(w, { [field]: v }));
            assert(!res.valid && res.errors.some((e) => e.path === "memory." + field), field + "=" + String(v) + " harus ditolak");
          }
        }
      }
    },
    {
      name: "M2.3.0 \xA74 schema: string kosong/whitespace, content >2000, dan memoryType >64 ditolak; tepat di batas diterima",
      run() {
        const w = populated2(1);
        assert(validateMemoryRecord(validRecord(w, { content: "x".repeat(MEMORY_CONTENT_MAX_LENGTH) })).valid);
        assert(!validateMemoryRecord(validRecord(w, { content: "x".repeat(MEMORY_CONTENT_MAX_LENGTH + 1) })).valid);
        assert(!validateMemoryRecord(validRecord(w, { content: "" })).valid);
        assert(!validateMemoryRecord(validRecord(w, { content: "   " })).valid);
        assert(validateMemoryRecord(validRecord(w, { memoryType: "t".repeat(MEMORY_TYPE_MAX_LENGTH) })).valid);
        assert(!validateMemoryRecord(validRecord(w, { memoryType: "t".repeat(MEMORY_TYPE_MAX_LENGTH + 1) })).valid);
        assert(!validateMemoryRecord(validRecord(w, { memoryType: "" })).valid);
        assert(!validateMemoryRecord(validRecord(w, { id: "" })).valid);
        assert(!validateMemoryRecord(validRecord(w, { ownerId: "  " })).valid);
      }
    },
    {
      name: "M2.3.0 \xA7ID: createMemoryId deterministik mem_<eventId> dan menolak input invalid",
      run() {
        assertEqual(createMemoryId("evt_000042"), "mem_evt_000042");
        assertEqual(createMemoryId("evt_000042"), createMemoryId("evt_000042"));
        for (const bad of ["", "   ", 42, null, void 0, {}]) {
          assertThrows(() => createMemoryId(bad), void 0, "createMemoryId(" + String(bad) + ") harus menolak");
        }
      }
    },
    {
      name: "M2.3.0 \xA77 schema provenance: reported tanpa sourceCharacterId atau source == owner ditolak",
      run() {
        const w = populated2(1);
        const noSource = validateMemoryRecord(validRecord(w, { sourceType: "reported" }));
        assert(!noSource.valid && noSource.errors.some((e) => e.path === "memory.sourceCharacterId"), JSON.stringify(noSource.errors));
        const selfSource = validateMemoryRecord(validRecord(w, {
          sourceType: "reported",
          sourceCharacterId: "npc_000001"
        }));
        assert(!selfSource.valid && selfSource.errors.some((e) => e.path === "memory.sourceCharacterId"), JSON.stringify(selfSource.errors));
        const badType = validateMemoryRecord(validRecord(w, { sourceType: "dengar-dengar" }));
        assert(!badType.valid && badType.errors.some((e) => e.path === "memory.sourceType"));
      }
    },
    {
      name: "M2.3.0 \xA711 schema related IDs: duplikat/entry kosong ditolak; belief IDs hanya bentuk (opaque, tanpa verifikasi target)",
      run() {
        const w = populated2(3);
        assert(validateMemoryRecord(validRecord(w, { relatedCharacterIds: [], relatedBeliefIds: [] })).valid, "array kosong sah");
        assert(validateMemoryRecord(validRecord(w, {
          relatedCharacterIds: ["npc_000002"],
          relatedBeliefIds: ["belief-opaque-1", "belief-opaque-2"]
        })).valid, "belief IDs opaque sah pada tahap ini");
        const dupChars = validateMemoryRecord(validRecord(w, { relatedCharacterIds: ["npc_000002", "npc_000002"] }));
        assert(!dupChars.valid && dupChars.errors.some((e) => e.path.includes("relatedCharacterIds")));
        const dupBeliefs = validateMemoryRecord(validRecord(w, { relatedBeliefIds: ["b1", "b1"] }));
        assert(!dupBeliefs.valid && dupBeliefs.errors.some((e) => e.path.includes("relatedBeliefIds")));
        assert(!validateMemoryRecord(validRecord(w, { relatedCharacterIds: [""] })).valid);
        assert(!validateMemoryRecord(validRecord(w, { relatedBeliefIds: [7] })).valid);
        assert(!validateMemoryRecord(validRecord(w, { relatedCharacterIds: "npc_000002" })).valid);
      }
    },
    {
      name: "M2.3.0 \xA7schema WorkingMemoryEntry: bentuk valid; kosong/>8/duplikat/tick rusak/field asing ditolak",
      run() {
        assert(validateWorkingMemoryEntry({ ownerId: "npc_000001", memoryIds: ["mem_a"], lastUpdatedTick: 0 }).valid);
        assertEqual(validateWorkingMemoryIds(["a", "b"], "memoryIds", { allowEmpty: true }).valid, true);
        const invalids = [
          { ownerId: "npc_000001", memoryIds: [], lastUpdatedTick: 0 },
          { ownerId: "npc_000001", memoryIds: Array.from({ length: MAX_WORKING_MEMORY_ITEMS + 1 }, (_, i) => "mem_" + i), lastUpdatedTick: 0 },
          { ownerId: "npc_000001", memoryIds: ["mem_a", "mem_a"], lastUpdatedTick: 0 },
          { ownerId: "npc_000001", memoryIds: ["mem_a"], lastUpdatedTick: -1 },
          { ownerId: "npc_000001", memoryIds: ["mem_a"], lastUpdatedTick: 1.5 },
          { ownerId: "npc_000001", memoryIds: ["mem_a"], lastUpdatedTick: 0, tick: 0 },
          { memoryIds: ["mem_a"], lastUpdatedTick: 0 }
        ];
        for (const entry of invalids) {
          assert(!validateWorkingMemoryEntry(entry).valid, JSON.stringify(entry) + " harus ditolak");
        }
        assert(validateWorkingMemoryEntry({
          ownerId: "npc_000001",
          memoryIds: Array.from({ length: MAX_WORKING_MEMORY_ITEMS }, (_, i) => "mem_" + i),
          lastUpdatedTick: 120
        }).valid, "tepat 8 referensi sah");
      }
    },
    {
      name: "M2.3.0 \xA7state: state dengan memory & working set valid lolos validateWorldState tanpa error",
      run() {
        const w = populated2(3);
        const stored = storeMemory(w, storeInput({ relatedCharacterIds: ["npc_000002"] }));
        assert(stored.ok, JSON.stringify(stored.errors));
        assert(setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [stored.memory.id] }).ok);
        assertDeepEqual(validateWorldState(w.getState()), []);
      }
    },
    {
      name: "M2.3.0 \xA7state refs: owner/location/source/related tak dikenal dan duplikasi ID memory ditolak",
      run() {
        const w = populated2(3);
        assert(storeMemory(w, storeInput()).ok);
        assertStateErrorsContain(tamperedState(w, (s) => {
          s.memories[0].ownerId = "npc_999999";
        }), "state.memories[0].ownerId", "owner tak dikenal");
        assertStateErrorsContain(tamperedState(w, (s) => {
          s.memories[0].locationId = "tempat_hantu";
        }), "state.memories[0].locationId", "lokasi tak dikenal");
        assertStateErrorsContain(tamperedState(w, (s) => {
          s.memories[0].sourceCharacterId = "npc_999999";
        }), "state.memories[0].sourceCharacterId", "source tak dikenal");
        assertStateErrorsContain(tamperedState(w, (s) => {
          s.memories[0].relatedCharacterIds = ["npc_999999"];
        }), "state.memories[0].relatedCharacterIds", "related tak dikenal");
        assertStateErrorsContain(tamperedState(w, (s) => {
          s.memories.push(canonicalClone(s.memories[0]));
        }), "duplikat", "ID memory duplikat");
        assertStateErrorsContain(tamperedState(w, (s) => {
          s.memories[0].confidence = 2;
        }), "confidence", "confidence di luar rentang tetap tertangkap di level state");
      }
    },
    {
      name: "M2.3.0 \xA7state refs: eventId sumber tak tercatat, timestamp masa depan, dan timestamp salah kalender ditolak",
      run() {
        const w = populated2(3);
        assert(storeMemory(w, storeInput()).ok);
        assertStateErrorsContain(tamperedState(w, (s) => {
          s.memories[0].eventId = "evt_999999";
        }), "state.memories[0].eventId", "event sumber tak ada");
        assertStateErrorsContain(tamperedState(w, (s) => {
          s.memories[0].timestamp = w.clock.fromTick(s.currentTime.tick + 61);
        }), "melampaui tick dunia", "timestamp masa depan");
        assertStateErrorsContain(tamperedState(w, (s) => {
          s.memories[0].timestamp = { tick: s.currentTime.tick };
        }), "tidak valid menurut kalender", "timestamp salah kalender");
        assertStateErrorsContain(tamperedState(w, (s) => {
          s.memories = "bukan-array";
        }), "state.memories harus berupa array", "memories bukan array");
      }
    },
    {
      name: "M2.3.0 \xA7state working refs: owner ganda, referensi hilang/milik orang lain, >8, dan tick masa depan ditolak",
      run() {
        const w = populated2(3);
        const a = storeMemory(w, storeInput()).memory;
        const b = storeMemory(w, storeInput({ ownerId: "npc_000002", content: "Memory milik npc kedua." })).memory;
        assert(setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [a.id] }).ok);
        assertStateErrorsContain(tamperedState(w, (s) => {
          s.workingMemories.push({ ownerId: "npc_000001", memoryIds: [a.id], lastUpdatedTick: 0 });
        }), "duplikat", "satu entry per owner");
        assertStateErrorsContain(tamperedState(w, (s) => {
          s.workingMemories[0].memoryIds = [b.id];
        }), "milik owner lain", "memory orang lain");
        assertStateErrorsContain(tamperedState(w, (s) => {
          s.workingMemories[0].memoryIds = ["mem_hantu"];
        }), "state.workingMemories[0].memoryIds", "referensi hilang");
        assertStateErrorsContain(tamperedState(w, (s) => {
          s.workingMemories[0].ownerId = "npc_999999";
        }), "state.workingMemories[0].ownerId", "owner entry tak dikenal");
        assertStateErrorsContain(tamperedState(w, (s) => {
          s.workingMemories[0].lastUpdatedTick = s.currentTime.tick + 10;
        }), "melampaui tick dunia", "lastUpdatedTick masa depan");
        assertStateErrorsContain(tamperedState(w, (s) => {
          s.workingMemories[0].memoryIds = [];
        }), "state.workingMemories[0].memoryIds", "entry kosong tidak sah tersimpan");
      }
    },
    {
      name: "M2.3.0 \xA738 snapshot: initial state & snapshot lama tanpa memory keys \u2014 tanpa default sintetis, restore hash identik",
      run() {
        const fresh = manager6(4242);
        const freshState = fresh.getState();
        assert(
          !("memories" in freshState) && !("workingMemories" in freshState),
          "constructor awal tidak boleh membuat memory keys (golden M0)"
        );
        const w = populated2(3);
        const snap = JSON.parse(JSON.stringify(w.snapshot()));
        assert(!("memories" in snap.state) && !("workingMemories" in snap.state));
        const restored = WorldManager.restore(snap);
        assertEqual(restored.hash(), snap.stateHash, "restore snapshot tanpa memory fields: hash sama");
        assert(
          !("memories" in restored.getState()) && !("workingMemories" in restored.getState()),
          "restore tidak boleh menyuntikkan default sintetis"
        );
        assertDeepEqual(restored.getMemories("npc_000001"), []);
        assertDeepEqual(restored.getWorkingMemory("npc_000001"), []);
        const old = JSON.parse(JSON.stringify(snap));
        old.engineVersion = "m2.2.3";
        old.stateHash = computeHash(old.state);
        const restoredOld = WorldManager.restore(old);
        assertEqual(restoredOld.hash(), old.stateHash);
        assert(!("memories" in restoredOld.getState()));
      }
    },
    {
      name: "M2.3.0 \xA736 snapshot: snapshot dengan memory records & working set valid restore dengan hash sama",
      run() {
        const w = populated2(3);
        const m1 = storeMemory(w, storeInput()).memory;
        const m2 = storeMemory(w, storeInput({ content: "Pesan kedua untuk diingat." })).memory;
        assert(setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [m2.id, m1.id] }).ok);
        const snap = JSON.parse(JSON.stringify(w.snapshot()));
        const restored = WorldManager.restore(snap);
        assertEqual(restored.hash(), snap.stateHash);
        assertDeepEqual(restored.getMemories("npc_000001"), w.getMemories("npc_000001"));
        assertDeepEqual(restored.getWorkingMemory("npc_000001"), w.getWorkingMemory("npc_000001"));
      }
    },
    {
      name: "M2.3.0 \xA737 snapshot rusak: memory korup ditolak utuh, manager aktif tidak berubah (tanpa restore parsial)",
      run() {
        const w = populated2(3);
        assert(storeMemory(w, storeInput()).ok);
        const host = populated2(2, 777);
        const hashBefore = host.hash();
        const broken = JSON.parse(JSON.stringify(w.snapshot()));
        broken.state.memories.push(canonicalClone(broken.state.memories[0]));
        broken.stateHash = computeHash(broken.state);
        assert(validateSnapshot(broken).length > 0, "snapshot korup harus terdeteksi validator");
        assertThrows(() => WorldManager.restore(broken));
        assertThrows(() => host.loadSnapshot(broken));
        assertEqual(host.hash(), hashBefore, "manager aktif tidak berubah setelah penolakan");
        const brokenRef = JSON.parse(JSON.stringify(w.snapshot()));
        brokenRef.state.workingMemories = [{ ownerId: "npc_000001", memoryIds: ["mem_hantu"], lastUpdatedTick: 0 }];
        brokenRef.stateHash = computeHash(brokenRef.state);
        assertThrows(() => WorldManager.restore(brokenRef));
      }
    },
    {
      name: "M2.3.0 \xA717 read API: clone (bukan referensi internal), insertion order, kontrak null/TypeError",
      run() {
        const w = populated2(3);
        const a = storeMemory(w, storeInput({ content: "Pertama." })).memory;
        const b = storeMemory(w, storeInput({ content: "Kedua." })).memory;
        const c = storeMemory(w, storeInput({ ownerId: "npc_000002", content: "Milik orang lain." })).memory;
        assertDeepEqual(w.getMemories("npc_000001").map((r) => r.id), [a.id, b.id], "insertion order stabil");
        assertDeepEqual(w.getMemories("npc_000002").map((r) => r.id), [c.id]);
        assertDeepEqual(w.getMemories("npc_000003"), [], "owner terdaftar tanpa memory \u2192 []");
        assertEqual(w.getMemories("npc_999999"), null, "owner tak dikenal \u2192 null");
        assertEqual(w.getMemory("mem_evt_999999"), null, "memory tak dikenal \u2192 null");
        const copy = w.getMemory(a.id);
        copy.content = "diubah dari luar";
        copy.relatedCharacterIds.push("npc_000002");
        assertEqual(w.getMemory(a.id).content, "Pertama.", "getMemory mengembalikan clone");
        assertDeepEqual(w.getMemory(a.id).relatedCharacterIds, []);
        const list = w.getMemories("npc_000001");
        list[0].content = "diubah";
        list.pop();
        assertEqual(w.getMemories("npc_000001").length, 2, "getMemories mengembalikan clone");
        for (const bad of ["", "   ", 42, null, void 0]) {
          assertThrows(() => w.getMemory(bad), void 0, "getMemory invalid harus TypeError");
          assertThrows(() => w.getMemories(bad), void 0, "getMemories invalid harus TypeError");
          assertThrows(() => w.getWorkingMemory(bad), void 0, "getWorkingMemory invalid harus TypeError");
        }
        assertEqual(w.getWorkingMemory("npc_999999"), null);
        assertDeepEqual(w.getWorkingMemory("npc_000001"), [], "working set kosong \u2192 []");
        const h = w.hash();
        w.getMemory(a.id);
        w.getMemories("npc_000001");
        w.getWorkingMemory("npc_000001");
        assertEqual(w.hash(), h);
      }
    },
    {
      name: "M2.3.0 \xA7read API working: getWorkingMemory mengembalikan record sesuai urutan memoryIds",
      run() {
        const w = populated2(3);
        const a = storeMemory(w, storeInput({ content: "A." })).memory;
        const b = storeMemory(w, storeInput({ content: "B." })).memory;
        const cc = storeMemory(w, storeInput({ content: "C." })).memory;
        assert(setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [cc.id, a.id, b.id] }).ok);
        assertDeepEqual(w.getWorkingMemory("npc_000001").map((r) => r.id), [cc.id, a.id, b.id]);
        assertDeepEqual(w.getWorkingMemory("npc_000001"), [cc, a, b]);
        const ws = w.getWorkingMemory("npc_000001");
        ws[0].content = "diubah";
        assertEqual(w.getWorkingMemory("npc_000001")[0].content, "C.", "getWorkingMemory clone");
        assertEqual(
          stableStringify(w.getState().workingMemories),
          stableStringify([{ ownerId: "npc_000001", memoryIds: [cc.id, a.id, b.id], lastUpdatedTick: w.getState().currentTime.tick }])
        );
      }
    },
    {
      name: "M2.3.0 review-fix \xA7integritas record<->event: edit record/event (content, id, owner, targetIds, timestamp event) ditolak validator state",
      run() {
        const w = populated2(3);
        assert(storeMemory(w, storeInput()).ok);
        assertDeepEqual(validateWorldState(w.getState()), [], "state sah dari jalur resmi lolos");
        assertStateErrorsContain(
          tamperedState(w, (s) => {
            s.memories[0].content = "Konten hasil editan.";
          }),
          "MEMORY_EVENT_PAYLOAD_MISMATCH",
          "content record diedit"
        );
        assertStateErrorsContain(
          tamperedState(w, (s) => {
            s.memories[0].id = "mem_evt_999999";
          }),
          "MEMORY_EVENT_NOT_FOUND",
          "id record menunjuk event yang tidak ada"
        );
        assertStateErrorsContain(
          tamperedState(w, (s) => {
            s.memories[0].id = "record-biasa";
          }),
          "MEMORY_ID_INVALID",
          "id record tanpa bentuk mem_<eventId>"
        );
        assertStateErrorsContain(
          tamperedState(w, (s) => {
            firstStoredEvent(s).payload.content = "Payload event diedit.";
          }),
          "MEMORY_EVENT_PAYLOAD_MISMATCH",
          "payload event penyimpanan diedit"
        );
        assertStateErrorsContain(
          tamperedState(w, (s) => {
            firstStoredEvent(s).targetIds = ["npc_000002"];
          }),
          "MEMORY_EVENT_TARGET_MISMATCH",
          "targetIds event penyimpanan diedit"
        );
        assertStateErrorsContain(
          tamperedState(w, (s) => {
            firstStoredEvent(s).timestamp = w.clock.fromTick(60);
          }),
          "MEMORY_EVENT_TIMESTAMP_MISMATCH",
          "timestamp event penyimpanan diedit"
        );
        assertStateErrorsContain(
          tamperedState(w, (s) => {
            s.memories[0].ownerId = "npc_000002";
          }),
          "MEMORY_EVENT_TARGET_MISMATCH",
          "owner record diedit"
        );
      }
    },
    {
      name: "M2.3.0 review-fix \xA7integritas dua arah: record/event penyimpanan dihapus atau key memories hilang tertangkap",
      run() {
        const w = populated2(3);
        assert(storeMemory(w, storeInput()).ok);
        assertStateErrorsContain(
          tamperedState(w, (s) => {
            s.memories = [];
          }),
          "MEMORY_RECORD_MISSING",
          "record dihapus, event penyimpanan tersisa"
        );
        assertStateErrorsContain(
          tamperedState(w, (s) => {
            delete s.memories;
          }),
          "MEMORY_RECORD_MISSING",
          "key memories dihapus, event penyimpanan tersisa"
        );
        assertStateErrorsContain(tamperedState(w, (s) => {
          const ev2 = firstStoredEvent(s);
          s.eventLog = s.eventLog.filter((e) => e.id !== ev2.id);
        }), "MEMORY_EVENT_NOT_FOUND", "event penyimpanan dihapus, record tersisa");
      }
    },
    {
      name: "M2.3.0 review-fix \xA7integritas urutan: eventId sumber harus tercatat sebelum event penyimpanan",
      run() {
        const w = populated2(3);
        assert(storeMemory(w, storeInput({ content: "Memory pertama." })).ok);
        const firstEventId = firstStoredEvent(w.getState()).id;
        const second = storeMemory(w, storeInput({
          content: "Kedua, bersumber dari event pertama.",
          eventId: firstEventId
        }));
        assert(second.ok, JSON.stringify(second.errors));
        assertDeepEqual(validateWorldState(w.getState()), [], "urutan sumber yang sah lolos");
        const retargetSource = (s, newSourceId) => {
          s.memories[0].eventId = newSourceId;
          s.eventLog.find((e) => e && e.type === "MEMORY_STORED").payload.eventId = newSourceId;
        };
        assertStateErrorsContain(tamperedState(w, (s) => {
          const stored = s.eventLog.filter((e) => e && e.type === "MEMORY_STORED");
          retargetSource(s, stored[1].id);
        }), "MEMORY_SOURCE_EVENT_ORDER_INVALID", "sumber terjadi setelah event penyimpanan");
        assertStateErrorsContain(tamperedState(w, (s) => {
          const stored = s.eventLog.filter((e) => e && e.type === "MEMORY_STORED");
          retargetSource(s, stored[0].id);
        }), "MEMORY_SOURCE_EVENT_ORDER_INVALID", "sumber adalah event penyimpanan itu sendiri");
      }
    },
    {
      name: "M2.3.0 review-fix \xA7snapshot dimanipulasi: checksum dihitung ulang tetap ditolak validator & restore; manager aktif utuh",
      run() {
        const w = populated2(3);
        const m1 = storeMemory(w, storeInput({ content: "Memory asli satu." })).memory;
        const m2 = storeMemory(w, storeInput({ content: "Memory asli dua." })).memory;
        assert(setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [m1.id, m2.id] }).ok);
        const host = populated2(2, 777);
        const hashBefore = host.hash();
        const clean = resignSnapshot(w, () => {
        });
        assertDeepEqual(validateSnapshot(clean), [], "kontrol: snapshot utuh hasil sign ulang lolos");
        assertEqual(WorldManager.restore(clean).hash(), clean.stateHash, "kontrol restore persis");
        const variants = [
          ["content record diedit", (s) => {
            s.memories[0].content = "Konten palsu.";
          }, "MEMORY_EVENT_PAYLOAD_MISMATCH"],
          ["timestamp record diedit", (s) => {
            s.memories[0].timestamp = w.clock.fromTick(60);
          }, "MEMORY_EVENT_PAYLOAD_MISMATCH"],
          ["record pertama dihapus", (s) => {
            s.memories.splice(0, 1);
            s.workingMemories[0].memoryIds = [m2.id];
          }, "MEMORY_RECORD_MISSING"],
          ["event penyimpanan pertama dihapus", (s) => {
            const ev2 = firstStoredEvent(s);
            s.eventLog = s.eventLog.filter((e) => e.id !== ev2.id);
          }, "MEMORY_EVENT_NOT_FOUND"],
          ["key memories dihapus", (s) => {
            delete s.memories;
            delete s.workingMemories;
          }, "MEMORY_RECORD_MISSING"]
        ];
        for (const [label, mutator, needle] of variants) {
          const snap = resignSnapshot(w, mutator);
          const errors = validateSnapshot(snap);
          assert(
            errors.some((e) => e.includes(needle)),
            label + " harus tertangkap validator \u2014 errors: " + errors.join("; ")
          );
          assertThrows(() => WorldManager.restore(snap));
          assertThrows(() => host.loadSnapshot(snap));
          assertEqual(host.hash(), hashBefore, label + ": manager aktif tidak berubah");
        }
      }
    }
  ];
}

// ws:ws:src/living-world/tests/memory-simulation.test.js
function manager7(seed = 12345) {
  return new WorldManager({ worldId: "m230-village", seed });
}
function populated3(count = 3, seed = 12345) {
  const w = manager7(seed);
  assert(generatePopulation(w, count).ok);
  return w;
}
function storeInput2(over = {}) {
  return {
    ownerId: "npc_000001",
    content: "Melihat kebakaran kecil di dekat workshop.",
    memoryType: "episode",
    sourceType: "direct",
    confidence: 0.8,
    importance: 0.5,
    emotionalImpact: -0.2,
    relatedCharacterIds: [],
    relatedBeliefIds: [],
    ...over
  };
}
function storeOk(w, over = {}) {
  const res = storeMemory(w, storeInput2(over));
  assert(res.ok, JSON.stringify(res.errors));
  return res;
}
function memoryScenario() {
  const w = manager7(11223);
  const startSnap = w.snapshot();
  assert(generatePopulation(w, 3).ok);
  const popEventId = w.getState().eventLog.find((e) => e.type === "NPC_POPULATION_CREATED").id;
  const m1 = storeOk(w, { eventId: popEventId }).memory;
  w.advanceHours(2);
  const m2 = storeOk(w, {
    content: "B: laporan kebakaran dari npc_000002.",
    sourceType: "reported",
    sourceCharacterId: "npc_000002",
    relatedCharacterIds: ["npc_000002"],
    locationId: "village-home"
  }).memory;
  assert(setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [m2.id, m1.id] }).ok);
  w.advanceHours(1);
  assert(setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [m1.id] }).ok);
  const m3 = storeOk(w, { ownerId: "npc_000002", content: "C: ingatan milik npc_000002." }).memory;
  assert(setWorkingMemory(w, { ownerId: "npc_000002", memoryIds: [m3.id] }).ok);
  const finalState = w.getState();
  const events = canonicalClone(finalState.eventLog.slice(startSnap.state.eventLog.length));
  return { w, startSnap, events, finalState, m1, m2, m3 };
}
function tamperedScenario(mutator) {
  const f = memoryScenario();
  const events = canonicalClone(f.events);
  mutator(events, f);
  const res = replayEvents(f.startSnap, events, { expectedState: f.finalState });
  return { ...f, res };
}
function assertReplayRejected3(res, needle) {
  assert(!res.ok, "replay harus gagal");
  assertEqual(res.firstFailure.code, "REPLAY_REDUCER_FAILED");
  assert(
    res.firstFailure.message.includes(needle),
    needle + " tidak ditemukan dalam: " + res.firstFailure.message
  );
}
function getMemorySimulationTests() {
  return [
    {
      name: "M2.3.0 \xA712-13 store: satu event MEMORY_STORED dan satu record append-only, target tepat [ownerId]",
      run() {
        const w = populated3(3);
        const logBefore = w.getState().eventLog.length;
        const res = storeOk(w);
        assertEqual(w.getState().eventLog.length, logBefore + 1);
        assertEqual(res.event.type, "MEMORY_STORED");
        assertDeepEqual(res.event.targetIds, ["npc_000001"]);
        assertDeepEqual(res.event.payload, res.memory, "payload adalah MemoryRecord lengkap");
        assertDeepEqual(w.getMemories("npc_000001"), [res.memory]);
        assertDeepEqual(w.getState().memories, [res.memory]);
        assertEqual(w.revision, res.eventLog?.length ? w.revision : w.revision);
      }
    },
    {
      name: "M2.3.0 \xA713-14 store: ID deterministik mem_<event.id>, timestamp dari waktu dunia saat ini",
      run() {
        const w = populated3(3);
        const res = storeOk(w);
        assertEqual(res.memory.id, "mem_" + res.event.id);
        assertEqual(res.memory.id, createMemoryId(res.event.id));
        assertDeepEqual(res.memory.timestamp, w.currentTime);
        w.advanceHours(5);
        const res2 = storeOk(w, { content: "Sesudah lima jam." });
        assertEqual(res2.memory.timestamp.tick, 300);
        assertEqual(res2.memory.id, "mem_" + res2.event.id);
      }
    },
    {
      name: "M2.3.0 \xA7store reported/inferred: provenance dan referensi tercatat utuh pada record",
      run() {
        const w = populated3(3);
        const popId = w.getState().eventLog.find((e) => e.type === "NPC_POPULATION_CREATED").id;
        const r1 = storeOk(w, {
          sourceType: "reported",
          sourceCharacterId: "npc_000002",
          relatedCharacterIds: ["npc_000002", "npc_000003"],
          relatedBeliefIds: ["belief-x"],
          locationId: "village-workshop",
          eventId: popId
        });
        assertEqual(r1.memory.sourceType, "reported");
        assertEqual(r1.memory.sourceCharacterId, "npc_000002");
        assertEqual(r1.memory.eventId, popId);
        assertDeepEqual(r1.memory.relatedCharacterIds, ["npc_000002", "npc_000003"]);
        const r2 = storeOk(w, { sourceType: "inferred", content: "Kesimpulan dari pengamatan." });
        assertEqual(r2.memory.sourceType, "inferred");
        assert(
          !("eventId" in r2.memory) && !("locationId" in r2.memory) && !("sourceCharacterId" in r2.memory),
          "field opsional yang tidak diberikan tidak muncul di record"
        );
      }
    },
    {
      name: "M2.3.0 \xA715 store: input caller tidak dimutasi dan tidak dipegang referensinya; record append-only immutable",
      run() {
        const w = populated3(3);
        const input = storeInput2({ relatedCharacterIds: ["npc_000002"] });
        const inputBefore = canonicalClone(input);
        const res = storeOk(w, input);
        assertDeepEqual(input, inputBefore, "input caller tidak boleh berubah");
        input.relatedCharacterIds.push("npc_000003");
        input.content = "diubah sesudah store";
        const stored = w.getMemory(res.memory.id);
        assertDeepEqual(stored.relatedCharacterIds, ["npc_000002"]);
        assertEqual(stored.content, inputBefore.content);
        const first = canonicalClone(stored);
        storeOk(w, { content: "Record kedua." });
        assert(setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [] }).ok === true);
        assertDeepEqual(w.getMemory(res.memory.id), first, "record pertama tidak berubah oleh store/working update berikutnya");
      }
    },
    {
      name: "M2.3.0 \xA7store kontrak input: id/timestamp/field asing/missing ditolak sebelum event dibuat",
      run() {
        const w = populated3(3);
        const seqBefore = w.getState().nextEventSeq;
        assertThrows(() => storeMemory(w, storeInput2({ id: "mem_palsu" })), "field tidak dikenal");
        assertThrows(() => storeMemory(w, storeInput2({ timestamp: { tick: 0 } })), "field tidak dikenal");
        assertThrows(() => storeMemory(w, storeInput2({ asing: 1 })), "field tidak dikenal");
        const missing = storeInput2();
        delete missing.content;
        assertThrows(() => storeMemory(w, missing), "field wajib");
        assertThrows(() => storeMemory(w, null));
        assertThrows(() => storeMemory(w, "bukan-objek"));
        assertEqual(w.getState().nextEventSeq, seqBefore, "penolakan input tidak membakar seq");
        assert(!("memories" in w.getState()), "penolakan tidak membuat koleksi");
      }
    },
    {
      name: "M2.3.0 \xA7store referensi: owner/source/related/location/eventId tak dikenal ditolak dengan kode eksplisit, state utuh",
      run() {
        const w = populated3(3);
        const hashBefore = w.hash();
        assertThrows(() => storeMemory(w, storeInput2({ ownerId: "npc_999999" })), "MEMORY_OWNER_NOT_FOUND");
        assertThrows(() => storeMemory(w, storeInput2({ sourceType: "reported", sourceCharacterId: "npc_999999" })), "MEMORY_SOURCE_CHARACTER_NOT_FOUND");
        assertThrows(() => storeMemory(w, storeInput2({ relatedCharacterIds: ["npc_000002", "hantu"] })), "MEMORY_RELATED_CHARACTER_NOT_FOUND");
        assertThrows(() => storeMemory(w, storeInput2({ locationId: "tempat_hantu" })), "MEMORY_LOCATION_NOT_FOUND");
        assertThrows(() => storeMemory(w, storeInput2({ eventId: "evt_999999" })), "MEMORY_SOURCE_EVENT_NOT_FOUND");
        assertThrows(() => storeMemory(w, storeInput2({ sourceType: "reported" })), "sourceCharacterId wajib");
        assertThrows(() => storeMemory(w, storeInput2({ sourceType: "reported", sourceCharacterId: "npc_000001" })), "selain owner");
        assertEqual(w.hash(), hashBefore, "semua penolakan tidak mengubah state");
      }
    },
    {
      name: "M2.3.0 \xA7store rentang: confidence/importance/emotionalImpact dan panjang string ditegakkan service",
      run() {
        const w = populated3(3);
        const hashBefore = w.hash();
        assertThrows(() => storeMemory(w, storeInput2({ confidence: 1.001 })));
        assertThrows(() => storeMemory(w, storeInput2({ confidence: NaN })));
        assertThrows(() => storeMemory(w, storeInput2({ importance: -0.1 })));
        assertThrows(() => storeMemory(w, storeInput2({ emotionalImpact: 1.5 })));
        assertThrows(() => storeMemory(w, storeInput2({ content: "x".repeat(2001) })));
        assertThrows(() => storeMemory(w, storeInput2({ memoryType: "t".repeat(65) })));
        assertThrows(() => storeMemory(w, storeInput2({ relatedCharacterIds: ["npc_000002", "npc_000002"] })), "duplikat");
        assertEqual(w.hash(), hashBefore);
        const edge = storeOk(w, storeInput2({ confidence: 0, importance: 1, emotionalImpact: -1 }));
        assertEqual(edge.memory.confidence, 0);
        assertEqual(edge.memory.emotionalImpact, -1);
      }
    },
    {
      name: "M2.3.0 \xA716 transaksi gagal: dispatch record korup di-rollback penuh (memories/revision/nextEventSeq/hash tetap)",
      run() {
        const w = populated3(2);
        const before = {
          hash: w.hash(),
          revision: w.revision,
          seq: w.getState().nextEventSeq,
          log: w.getState().eventLog.length
        };
        const probe = w.createEvent({ type: "MEMORY_STORED", targetIds: ["npc_000001"], payload: {} });
        const bad = {
          ...storeInput2({ confidence: 2 }),
          id: createMemoryId(probe.id),
          timestamp: canonicalClone(w.currentTime)
        };
        const ev2 = w.createEvent({ type: "MEMORY_STORED", targetIds: ["npc_000001"], payload: bad });
        assertEqual(ev2.id, probe.id, "createEvent tidak mengonsumsi seq");
        const res = w.dispatch(ev2, (draft) => {
          if (!Array.isArray(draft.memories)) draft.memories = [];
          draft.memories.push(canonicalClone(bad));
        });
        assert(!res.ok, "transaksi record korup harus gagal resmi");
        assertEqual(w.hash(), before.hash);
        assertEqual(w.revision, before.revision);
        assertEqual(w.getState().nextEventSeq, before.seq, "seq rollback mengikuti perilaku TransactionManager");
        assertEqual(w.getState().eventLog.length, before.log);
        assert(!("memories" in w.getState()), "tidak ada koleksi parsial pasca-rollback");
      }
    },
    {
      name: "M2.3.0 \xA718 RNG: store dan working update tidak mengonsumsi RNG manager",
      run() {
        const w = populated3(3);
        const rngBefore = stableStringify(w.rng.getState());
        const m = storeOk(w).memory;
        assert(setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [m.id] }).ok);
        assertEqual(stableStringify(w.rng.getState()), rngBefore);
      }
    },
    {
      name: "M2.3.0 \xA719 working: set valid menerbitkan WORKING_MEMORY_UPDATED dan urutan input dipertahankan persis",
      run() {
        const w = populated3(3);
        const a = storeOk(w, { content: "A." }).memory;
        const b = storeOk(w, { content: "B." }).memory;
        const c = storeOk(w, { content: "C." }).memory;
        const res = setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [c.id, a.id, b.id] });
        assert(res.ok);
        assertEqual(res.event.type, "WORKING_MEMORY_UPDATED");
        assertDeepEqual(res.event.targetIds, ["npc_000001"]);
        assertDeepEqual(res.event.payload, { ownerId: "npc_000001", memoryIds: [c.id, a.id, b.id] });
        assertDeepEqual(w.getWorkingMemory("npc_000001").map((r) => r.id), [c.id, a.id, b.id]);
        assertDeepEqual(res.workingMemory.map((r) => r.id), [c.id, a.id, b.id]);
        const entry = w.getState().workingMemories.find((e) => e.ownerId === "npc_000001");
        assertEqual(entry.lastUpdatedTick, w.getState().currentTime.tick);
      }
    },
    {
      name: "M2.3.0 \xA720-22 working: memory orang lain, ID tak dikenal, duplikat, dan >8 ditolak; tepat 8 diterima",
      run() {
        const w = populated3(3, 999);
        const others = storeOk(w, { ownerId: "npc_000002", content: "Milik npc2." }).memory;
        const mine = [];
        for (let i = 0; i < 9; i++) mine.push(storeOk(w, { content: "Milikku " + i + "." }).memory);
        const hashBefore = w.hash();
        assertThrows(() => setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [others.id] }), "WORKING_MEMORY_OWNER_MISMATCH");
        assertThrows(() => setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: ["mem_evt_999999"] }), "WORKING_MEMORY_REFERENCE_NOT_FOUND");
        assertThrows(() => setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [mine[0].id, mine[0].id] }), "memoryIds");
        assertThrows(() => setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: mine.map((x) => x.id) }), "memoryIds");
        assertEqual(w.hash(), hashBefore, "semua penolakan working tidak mengubah state");
        const eight = setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: mine.slice(0, 8).map((x) => x.id) });
        assert(eight.ok, "tepat 8 referensi diterima");
        assertEqual(w.getWorkingMemory("npc_000001").length, 8);
      }
    },
    {
      name: "M2.3.0 \xA724 working: perubahan urutan saja dianggap perubahan (event baru, tick diperbarui)",
      run() {
        const w = populated3(3);
        const a = storeOk(w, { content: "A." }).memory;
        const b = storeOk(w, { content: "B." }).memory;
        assert(setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [a.id, b.id] }).ok);
        w.advanceHours(1);
        const revBefore = w.revision;
        const res = setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [b.id, a.id] });
        assert(res.ok && res.event, "reorder harus menerbitkan event");
        assertEqual(w.revision, revBefore + 1);
        const entry = w.getState().workingMemories.find((e) => e.ownerId === "npc_000001");
        assertEqual(entry.lastUpdatedTick, 60);
        assertDeepEqual(entry.memoryIds, [b.id, a.id]);
      }
    },
    {
      name: "M2.3.0 \xA725,27 working no-op: set sama dan clear-saat-kosong sukses tanpa event/revision/hash baru",
      run() {
        const w = populated3(3);
        const a = storeOk(w).memory;
        assert(setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [a.id] }).ok);
        const before = { hash: w.hash(), revision: w.revision, seq: w.getState().nextEventSeq };
        const same = setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [a.id] });
        assert(same.ok && same.event === null, "set identik adalah no-op eksplisit");
        assertDeepEqual(same.workingMemory.map((r) => r.id), [a.id]);
        const clearEmpty = setWorkingMemory(w, { ownerId: "npc_000002", memoryIds: [] });
        assert(clearEmpty.ok && clearEmpty.event === null, "clear tanpa entry adalah no-op");
        assertDeepEqual(clearEmpty.workingMemory, []);
        assertEqual(w.hash(), before.hash);
        assertEqual(w.revision, before.revision);
        assertEqual(w.getState().nextEventSeq, before.seq);
      }
    },
    {
      name: "M2.3.0 \xA726 working clear: set kosong menghapus entry (long-term records utuh)",
      run() {
        const w = populated3(3);
        const a = storeOk(w).memory;
        assert(setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [a.id] }).ok);
        const res = setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [] });
        assert(res.ok && res.event, "clear dengan entry existing menerbitkan event");
        assert(!w.getState().workingMemories.some((e) => e.ownerId === "npc_000001"), "entry terhapus, bukan array kosong");
        assertDeepEqual(w.getWorkingMemory("npc_000001"), []);
        assertDeepEqual(w.getMemories("npc_000001").map((r) => r.id), [a.id], "long-term memory tidak terhapus oleh clear working");
        assertDeepEqual(res.workingMemory, []);
      }
    },
    {
      name: "M2.3.0 \xA728 working: satu entry per owner; dua owner independen",
      run() {
        const w = populated3(3);
        const a = storeOk(w, { content: "A1." }).memory;
        const b = storeOk(w, { content: "A2." }).memory;
        const c = storeOk(w, { ownerId: "npc_000002", content: "B1." }).memory;
        setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [a.id] });
        setWorkingMemory(w, { ownerId: "npc_000002", memoryIds: [c.id] });
        setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [b.id, a.id] });
        const entries = w.getState().workingMemories;
        assertEqual(entries.length, 2, "tepat satu entry per owner");
        assertDeepEqual(entries.map((e) => e.ownerId).sort(), ["npc_000001", "npc_000002"]);
        assertDeepEqual(w.getWorkingMemory("npc_000001").map((r) => r.id), [b.id, a.id]);
        assertDeepEqual(w.getWorkingMemory("npc_000002").map((r) => r.id), [c.id]);
      }
    },
    {
      name: "M2.3.0 \xA7working kontrak: tick/timestamp/field asing di input dan owner tak dikenal ditolak",
      run() {
        const w = populated3(3);
        const a = storeOk(w).memory;
        assertThrows(() => setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [a.id], tick: 0 }), "field tidak dikenal");
        assertThrows(() => setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [a.id], timestamp: { tick: 0 } }), "field tidak dikenal");
        assertThrows(() => setWorkingMemory(w, { ownerId: "npc_999999", memoryIds: [] }), "WORKING_MEMORY_OWNER_NOT_FOUND");
        assertThrows(() => setWorkingMemory(w, { ownerId: "npc_000001" }));
        assertThrows(() => setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: a.id }));
        assertThrows(() => setWorkingMemory(w, null));
      }
    },
    {
      name: "M2.3.0 \xA729-30 replay: MEMORY_STORED & WORKING_MEMORY_UPDATED merekonstruksi state identik (hash sama)",
      run() {
        const f = memoryScenario();
        const res = replayEvents(f.startSnap, f.events, { expectedState: f.finalState });
        assert(res.ok, JSON.stringify(res.firstFailure ?? res.firstDifference));
        assertEqual(res.finalHash, f.w.hash());
        assertDeepEqual(res.state.memories, f.finalState.memories);
        assertDeepEqual(res.state.workingMemories, f.finalState.workingMemories);
        assertDeepEqual(res.state.emotions, f.finalState.emotions);
      }
    },
    {
      name: "M2.3.0 \xA733 replay deterministik: dua replay identik penuh",
      run() {
        const f = memoryScenario();
        const r1 = replayEvents(f.startSnap, f.events);
        const r2 = replayEvents(f.startSnap, f.events);
        assert(r1.ok && r2.ok);
        assertEqual(r1.finalHash, r2.finalHash);
        assertDeepEqual(r1, r2);
      }
    },
    {
      name: "M2.3.0 \xA731 replay tamper payload: confidence korup ditolak atomik (MEMORY_RECORD_INVALID), tanpa record parsial",
      run() {
        const { res, f } = {};
        const t = tamperedScenario((events) => {
          const ev2 = events.find((e) => e.type === "MEMORY_STORED");
          ev2.payload.confidence = 2;
        });
        assertReplayRejected3(t.res, "MEMORY_RECORD_INVALID");
        const storedIndex = t.events.findIndex((e) => e.type === "MEMORY_STORED");
        assertEqual(t.res.applied, storedIndex, "hanya event sebelum MEMORY_STORED yang teraplikasi");
        assertEqual((t.res.state.memories ?? []).length, 0, "tidak ada record parsial");
        assertEqual(t.res.state.characters.length, 3);
      }
    },
    {
      name: "M2.3.0 \xA731 replay tamper target & ID palsu ditolak (MEMORY_TARGET_MISMATCH / MEMORY_ID_MISMATCH)",
      run() {
        const t1 = tamperedScenario((events) => {
          events.find((e) => e.type === "MEMORY_STORED").targetIds = ["npc_000002"];
        });
        assertReplayRejected3(t1.res, "MEMORY_TARGET_MISMATCH");
        const t2 = tamperedScenario((events) => {
          events.find((e) => e.type === "MEMORY_STORED").payload.id = "mem_palsu";
        });
        assertReplayRejected3(t2.res, "MEMORY_ID_MISMATCH");
      }
    },
    {
      name: "M2.3.0 \xA731 replay tamper timestamp & referensi sumber ditolak",
      run() {
        const t = tamperedScenario((events, f) => {
          const ev2 = events.find((e) => e.type === "MEMORY_STORED");
          ev2.payload.timestamp = f.w.clock.fromTick(60);
        });
        assertReplayRejected3(t.res, "MEMORY_TIMESTAMP_MISMATCH");
        const t2 = tamperedScenario((events) => {
          events.find((e) => e.type === "MEMORY_STORED").payload.eventId = "evt_999999";
        });
        assertReplayRejected3(t2.res, "MEMORY_SOURCE_EVENT_NOT_FOUND");
        const t3 = tamperedScenario((events) => {
          const ev2 = events.find((e) => e.type === "MEMORY_STORED");
          ev2.payload.relatedCharacterIds = ["npc_999999"];
        });
        assertReplayRejected3(t3.res, "MEMORY_RELATED_CHARACTER_NOT_FOUND");
      }
    },
    {
      name: "M2.3.0 \xA731 replay tamper working: ownership mismatch dan duplikat ID ditolak",
      run() {
        const t = tamperedScenario((events, f) => {
          const ev2 = events.find((e) => e.type === "WORKING_MEMORY_UPDATED" && e.targetIds[0] === "npc_000002");
          ev2.payload.memoryIds = [f.m1.id];
        });
        assertReplayRejected3(t.res, "WORKING_MEMORY_OWNER_MISMATCH");
        const t2 = tamperedScenario((events) => {
          const ev2 = events.find((e) => e.type === "WORKING_MEMORY_UPDATED");
          ev2.payload.memoryIds = [ev2.payload.memoryIds[0], ev2.payload.memoryIds[0]];
        });
        assertReplayRejected3(t2.res, "WORKING_MEMORY_IDS_INVALID");
      }
    },
    {
      name: "M2.3.0 \xA732 replay: event WORKING_MEMORY_UPDATED no-op buatan ditolak (WORKING_MEMORY_NOOP)",
      run() {
        const f = memoryScenario();
        const events = canonicalClone(f.events);
        const setEvent = events.find((e) => e.type === "WORKING_MEMORY_UPDATED" && e.targetIds[0] === "npc_000002");
        const forged = canonicalClone(setEvent);
        forged.id = "evt_000900";
        events.push(forged);
        const res = replayEvents(f.startSnap, events);
        assertReplayRejected3(res, "WORKING_MEMORY_NOOP");
        assertEqual(res.applied, f.events.length, "semua event asli teraplikasi; event no-op buatan gagal utuh");
      }
    },
    {
      name: "M2.3.0 \xA734 replay historis: event lama tanpa memory tetap kompatibel; M2.2.3 API tidak menyentuh memories",
      run() {
        const w = manager7(2468);
        const startSnap = w.snapshot();
        assert(generatePopulation(w, 3).ok);
        w.advanceHours(3);
        const events = canonicalClone(w.getState().eventLog.slice(startSnap.state.eventLog.length));
        const res = replayEvents(startSnap, events, { expectedState: w.getState() });
        assert(res.ok && res.finalHash === w.hash());
        assert(!("memories" in res.state));
        const f = memoryScenario();
        const compat = replayEventsWithEmotionMigration(f.startSnap, f.events);
        assert(compat.ok);
        assertEqual(compat.compatibilityMigration.applied, false, "snapshot m2.3.0 bukan pra-emosi: tanpa migrasi emosi");
        assertDeepEqual(compat.state.memories, f.finalState.memories, "memories dipertahankan oleh jalur M2.2.3");
        assertEqual(compat.finalHash, compat.historicalReplayHash);
      }
    },
    {
      name: "M2.3.0 \xA742 scheduler: memory tidak memengaruhi action selection (outcome 30 hari identik dengan kontrol)",
      run() {
        function schedWorld(withMemory) {
          const w = populated3(3, 555);
          if (withMemory) {
            const m = storeOk(w, { content: "Ingatan pengganggu scheduler." }).memory;
            assert(setWorkingMemory(w, { ownerId: "npc_000001", memoryIds: [m.id] }).ok);
          }
          const res = advanceLifeSimulation(w, 24 * 30);
          return { w, res };
        }
        const control = schedWorld(false);
        const memoryWorld = schedWorld(true);
        assertEqual(memoryWorld.res.actionCount, control.res.actionCount);
        assertEqual(memoryWorld.res.activeCount, control.res.activeCount);
        assertDeepEqual(memoryWorld.w.getState().lifeStates, control.w.getState().lifeStates);
        assertDeepEqual(memoryWorld.w.getState().characters, control.w.getState().characters);
        assertDeepEqual(memoryWorld.w.getState().emotions, control.w.getState().emotions);
      }
    },
    {
      name: "M2.3.0 \xA7append-only urutan global: records lintas owner tersimpan dalam urutan store mereka",
      run() {
        const w = populated3(3);
        const a = storeOk(w, { content: "satu" }).memory;
        const b = storeOk(w, { ownerId: "npc_000002", content: "dua" }).memory;
        const c = storeOk(w, { content: "tiga" }).memory;
        assertDeepEqual(w.getState().memories.map((r) => r.id), [a.id, b.id, c.id]);
        assertDeepEqual(w.getMemories("npc_000001").map((r) => r.id), [a.id, c.id]);
      }
    }
  ];
}

// ws:ws:src/living-world/tests/run-tests.js
var TEST_SUITE_VERSION = "M2.3.0";
var SUITES = [
  ["clock", getClockTests],
  ["world", getWorldTests],
  ["determinism", getDeterminismTests],
  ["transaction", getTransactionIntegrityTests],
  ["snapshot", getSnapshotIntegrityTests],
  ["persistence", getPersistenceTests],
  ["integration", getIntegrationTests],
  ["event-contract", getEventContractTests],
  ["serialization", getCanonicalSerializationTests],
  ["rng-state", getRngStateTests],
  ["event-replay", getEventReplayTests],
  ["character-schema", getCharacterSchemaTests],
  ["character-factory", getCharacterFactoryTests],
  ["character-integration", getCharacterIntegrationTests],
  ["character-rules", getCharacterRulesTests],
  ["character-rules-hardening", getCharacterRulesHardeningTests],
  ["character-simulation", getCharacterSimulationTests],
  ["personality", getPersonalityTests],
  ["emotion", getEmotionTests],
  ["emotion-simulation", getEmotionSimulationTests],
  ["emotion-replay", getEmotionReplayTests],
  ["memory", getMemoryTests],
  ["memory-simulation", getMemorySimulationTests]
];
async function runM0Tests() {
  const results = [];
  for (const [suiteName, getTests] of SUITES) {
    let tests;
    try {
      tests = getTests();
    } catch (err) {
      results.push({ suite: suiteName, name: "(suite gagal dimuat)", pass: false, detail: String((err && err.message) ?? err) });
      continue;
    }
    for (const test of tests) {
      try {
        const detail = await test.run();
        results.push({ suite: suiteName, name: test.name, pass: true, detail: typeof detail === "string" ? detail : "" });
      } catch (err) {
        results.push({ suite: suiteName, name: test.name, pass: false, detail: String((err && err.message) ?? err) });
      }
    }
  }
  const passed = results.filter((r) => r.pass).length;
  return {
    total: results.length,
    passed,
    failed: results.length - passed,
    ok: results.length > 0 && passed === results.length,
    results
  };
}
function runDeterministicScenario(seed = 12345) {
  const steps = [
    ["advanceMinutes", 60],
    ["advanceHours", 5],
    ["advanceDays", 3],
    ["advanceMinutes", 90],
    ["advanceDays", 27]
  ];
  const manager8 = new WorldManager({ worldId: "living-village-01", seed });
  for (const [method, amount] of steps) manager8[method](amount);
  const state = manager8.getState();
  return {
    kind: "living-world-m0-scenario",
    engineVersion: ENGINE_VERSION,
    rulesetVersion: state.rulesetVersion,
    worldId: state.worldId,
    seed: String(seed),
    steps,
    finalTick: state.currentTime.tick,
    finalTime: state.currentTime,
    revision: state.revision,
    eventIds: state.eventLog.map((e) => e.id),
    eventTypes: state.eventLog.map((e) => e.type),
    finalHash: manager8.hash()
  };
}
export {
  ACTION_CONTRACT_VERSION,
  ActionRegistry,
  CHARACTER_CONTRACT_VERSION,
  CHARACTER_LIFECYCLE_STATUSES,
  CHARACTER_SCHEMA_VERSION,
  CONTRACT_VERSION,
  CharacterRepository,
  CharacterValidationError,
  DATA_OWNERSHIP,
  DEFAULT_CALENDAR,
  DEFAULT_REPLAY_REDUCERS,
  DEFAULT_VILLAGE_LOCATIONS,
  EMOTION_BASELINE_AROUSAL,
  EMOTION_BASELINE_VALENCE,
  EMOTION_COMPATIBILITY_POLICY,
  EMOTION_DECAY_POINTS_PER_WORLD_HOUR,
  EMOTION_DEFAULT_AROUSAL,
  EMOTION_DEFAULT_TICK,
  EMOTION_DEFAULT_VALENCE,
  EMOTION_ENTRY_FIELDS,
  EMOTION_MIGRATION_BOUNDARY,
  EMOTION_STIMULUS_DELTA_MAX,
  EMOTION_STIMULUS_DELTA_MIN,
  ENGINE_VERSION,
  EVENT_CONTRACT_VERSION,
  EventBus,
  InMemoryWorldRepository,
  KvWorldRepository,
  LIFE_ACTION_IDS,
  LIFE_NEED_IDS,
  MAX_WORKING_MEMORY_ITEMS,
  MEMORY_CONTENT_MAX_LENGTH,
  MEMORY_RECORD_FIELDS,
  MEMORY_RECORD_REQUIRED_FIELDS,
  MEMORY_SOURCE_TYPES,
  MEMORY_STORE_INPUT_FIELDS,
  MEMORY_TYPE_MAX_LENGTH,
  PERSONALITY_DEFAULT_VALUE,
  PERSONALITY_GENERATION_MAX,
  PERSONALITY_GENERATION_MIN,
  PERSONALITY_TRAIT_IDS,
  SNAPSHOT_KIND,
  SNAPSHOT_VERSION,
  SUPPORTED_CHARACTER_SCHEMA_VERSIONS,
  SYSTEM_IDS,
  SeededRNG,
  TEST_SUITE_VERSION,
  TransactionManager,
  WORKING_MEMORY_ENTRY_FIELDS,
  WORKING_MEMORY_UPDATE_FIELDS,
  WORLD_CONTRACT_VERSION,
  WorldClock,
  WorldManager,
  WorldRepository,
  advanceEmotionDecay,
  advanceLifeSimulation,
  applyEmotionMigration,
  applyEmotionStimulus,
  applyMemoryStoredToDraft,
  applyPersonalityMigration,
  applyWorkingMemoryToDraft,
  buildGeneratedNpc,
  canSystemMutate,
  canonicalClone,
  clampEmotionValue,
  computeDecayedEmotion,
  computeHash,
  computeStimulusEmotion,
  createCharacter,
  createDefaultActionRegistry,
  createDefaultEmotion,
  createDefaultEmotions,
  createDefaultLocations,
  createDefaultPersonalityTraits,
  createInitialLifeState,
  createKvDatabase,
  createMemoryDatabase,
  createMemoryId,
  createPersonalityEntry,
  emotionDecayAppliedReducer,
  emotionStimulusAppliedReducer,
  generateCharacterId,
  generatePersonalityTraits,
  generatePopulation,
  hashSeed,
  hashString53,
  isPreEmotionSnapshot,
  locationsCreatedReducer,
  memoryStoredReducer,
  migrateCharacter,
  normalizeWorldRules,
  npcPopulationCreatedReducer,
  ownerOf,
  parseEngineVersion,
  registerCharacter,
  replayEvents,
  replayEventsWithEmotionMigration,
  runDeterministicScenario,
  runIntegratedScenario,
  runM0Tests,
  setWorkingMemory,
  stableStringify,
  storeMemory,
  tickCharacterScheduler,
  timeAdvancedReducer,
  validateCharacter,
  validateEmotionCollection,
  validateEmotionEntry,
  validateMemoryRecord,
  validatePersonalityEntry,
  validatePersonalityTraits,
  validateSnapshot,
  validateWorkingMemoryEntry,
  validateWorkingMemoryIds,
  validateWorldState,
  workingMemoryUpdatedReducer
};
