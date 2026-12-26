// M1 Character Foundation: deterministic NPC generation and basic life simulation.
// This module deliberately excludes psychology, autonomous planning, economy, and AI.
import { createCharacter } from './character-factory.js';
import { validateCharacter } from './character-validator.js';
import { createPersonalityEntry, generatePersonalityTraits } from './personality.js';
import { createDefaultEmotion } from './emotion.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';

export const LIFE_NEED_IDS = Object.freeze(['hunger', 'thirst', 'fatigue']);
export const LIFE_ACTION_IDS = Object.freeze(['EAT', 'DRINK', 'SLEEP', 'WORK', 'REST']);

const FIRST_NAMES = Object.freeze(['Ari', 'Bima', 'Citra', 'Dewi', 'Eka', 'Fajar', 'Gita', 'Hana', 'Indra', 'Jaya', 'Kirana', 'Laras', 'Mira', 'Nanda', 'Omar', 'Putri', 'Raka', 'Sari', 'Tara', 'Wira']);
const LAST_NAMES = Object.freeze(['Pratama', 'Wijaya', 'Santoso', 'Lestari', 'Saputra', 'Permata', 'Kusuma', 'Nugraha', 'Utami', 'Hidayat']);

export const DEFAULT_VILLAGE_LOCATIONS = Object.freeze([
  Object.freeze({ id: 'village-home', name: 'Residential Quarter', kind: 'residential', capacity: 100 }),
  Object.freeze({ id: 'village-workshop', name: 'Village Workshop', kind: 'workplace', capacity: 100 }),
]);

function characterIdOf(character) { return character?.identity?.id; }
function clamp(value, min = 0, max = 100) { return Math.max(min, Math.min(max, value)); }

export function createInitialLifeState(characterId, tick, homeLocationId = 'village-home', workLocationId = 'village-workshop') {
  if (typeof characterId !== 'string' || !characterId) throw new TypeError('characterId wajib string tidak kosong');
  if (!Number.isInteger(tick) || tick < 0) throw new RangeError('tick wajib integer >= 0');
  return {
    characterId,
    needs: { hunger: 20, thirst: 20, fatigue: 15 },
    inventory: { foodUnits: 40, waterUnits: 45 },
    health: 100,
    status: 'active',
    locationId: homeLocationId,
    homeLocationId,
    workLocationId,
    jobId: 'general-worker',
    activity: { id: 'IDLE', startedTick: tick, lastTick: tick },
    workHours: 0,
    lastUpdatedTick: tick,
  };
}

/** Create the two minimal locations used by the first life-simulation milestone. */
export function createDefaultLocations(manager, locations = DEFAULT_VILLAGE_LOCATIONS) {
  if (!manager || typeof manager.dispatchNew !== 'function') throw new TypeError('manager wajib WorldManager');
  if (!Array.isArray(locations) || locations.length === 0) throw new TypeError('locations harus array tidak kosong');
  const current = manager.getState().locations;
  const ids = new Set(current.map(x => x.id));
  const additions = locations.map(x => canonicalClone(x)).filter(x => !ids.has(x.id));
  if (additions.length === 0) return { ok: true, event: null, state: manager.getState() };
  const result = manager.dispatchNew(
    // Payload membawa objek lokasi lengkap (aditif terhadap locationIds lama)
    // agar event ini dapat direplay persis — mutator closure tidak persisten.
    { type: 'LOCATIONS_CREATED', payload: { locationIds: additions.map(x => x.id), locations: canonicalClone(additions) } },
    draft => {
      const known = new Set(draft.locations.map(x => x.id));
      for (const location of additions) {
        if (!location || typeof location.id !== 'string' || !location.id.trim()) throw new Error('LOCATION_INVALID: id wajib');
        if (typeof location.name !== 'string' || !location.name.trim() || typeof location.kind !== 'string' || !location.kind.trim()) throw new Error('LOCATION_INVALID: name dan kind wajib');
        if (known.has(location.id)) throw new Error('LOCATION_DUPLICATE: ' + location.id);
        if (!Number.isInteger(location.capacity) || location.capacity < 1) throw new Error('LOCATION_INVALID: capacity');
        known.add(location.id);
        draft.locations.push(canonicalClone(location));
      }
    },
  );
  return result;
}

/** Build one NPC from a per-sequence RNG fork; the parent RNG stream is not consumed. */
export function buildGeneratedNpc(manager, sequence, options = {}) {
  if (!manager || typeof manager.getState !== 'function') throw new TypeError('manager wajib WorldManager');
  if (!Number.isInteger(sequence) || sequence < 1) throw new RangeError('sequence harus integer >= 1');
  const state = manager.getState();
  const rng = manager.rng.fork('m1-npc-' + sequence);
  const sex = rng.pick(['female', 'male']);
  const first = rng.pick(FIRST_NAMES);
  const last = rng.pick(LAST_NAMES);
  const ageYears = rng.nextInt(18, 56);
  const ageTicks = ageYears * manager.clock.daysPerYear * manager.clock.minutesPerDay;
  const heightMeters = sex === 'female'
    ? Number((1.48 + rng.nextFloat() * 0.27).toFixed(2))
    : Number((1.58 + rng.nextFloat() * 0.32).toFixed(2));
  const massKg = Number((heightMeters * heightMeters * (19 + rng.nextFloat() * 9)).toFixed(1));
  const id = 'npc_' + String(sequence).padStart(6, '0');
  const input = {
    identity: {
      id, name: first + ' ' + last, birthTick: Math.max(0, state.currentTime.tick - ageTicks),
      origin: { locationId: options.originLocationId ?? 'village-home', region: options.region ?? 'village' },
    },
    biological: {
      speciesId: options.speciesId ?? 'human', sex,
      ageTicks, heightMeters, massKg,
    },
  };
  const character = createCharacter(input, {
    worldId: manager.worldId,
    tick: state.currentTime.tick,
    createdBy: 'seeded-npc-generator',
    source: 'seeded-generation',
  }, manager.characterRules ?? null);
  // M2.1: personality deterministik per (seed dunia, npcId) dari stream fork
  // terpisah — hasil generasi karakter & life state di atas tidak berubah.
  const personality = createPersonalityEntry(id, generatePersonalityTraits(state.seed, id));
  // M2.2.1: emosi baseline tanpa RNG (tidak menggeser stream mana pun),
  // lastUpdatedTick = tick pembuatan eksplisit (sama seperti life state).
  const emotion = createDefaultEmotion(id, { tick: state.currentTime.tick });
  return {
    character,
    lifeState: createInitialLifeState(id, state.currentTime.tick, options.homeLocationId, options.workLocationId),
    personality,
    emotion,
  };
}

/** Atomically create a generated population: characters and life records commit together. */
export function generatePopulation(manager, count, options = {}) {
  if (!Number.isInteger(count) || count < 1 || count > 100) throw new RangeError('count harus integer 1..100 (kapasitas lokasi awal)');
  const locations = options.locations ?? DEFAULT_VILLAGE_LOCATIONS;
  const homeLocationId = options.homeLocationId ?? 'village-home';
  const workLocationId = options.workLocationId ?? 'village-workshop';
  if (!locations.some(x => x.id === homeLocationId) || !locations.some(x => x.id === workLocationId)) {
    throw new Error('LOCATION_CONFIGURATION_INVALID: home/work location harus tersedia dalam locations');
  }
  const locationResult = createDefaultLocations(manager, locations);
  if (!locationResult.ok) return locationResult;
  const state = manager.getState();
  const existing = new Set(state.characters.map(characterIdOf));
  const generated = [];
  for (let i = 0; i < count; i++) {
    const sequence = (options.startSequence ?? 1) + i;
    const item = buildGeneratedNpc(manager, sequence, { ...options, homeLocationId, workLocationId });
    if (existing.has(characterIdOf(item.character))) throw new Error('NPC_DUPLICATE: ' + characterIdOf(item.character));
    existing.add(characterIdOf(item.character));
    generated.push(item);
  }
  const result = manager.dispatchNew(
    {
      type: 'NPC_POPULATION_CREATED',
      // Tahap G ronde 2 (B): mutator mengisi characters + lifeStates +
      // personalities + emotions — dideklarasikan jujur sebagai
      // multi-writer (writer per domain pemiliknya) agar penegakan
      // domain aktual di TM dapat memverifikasi perubahan tersebut.
      writerSystemId: 'character-engine',
      writeDomains: ['character.identity', 'character.lifecycle', 'character.biology', 'character.needs', 'character.activity', 'psychology.personality', 'psychology.emotion'],
      writeAuthorities: {
        'character.identity': 'character-engine',
        'character.lifecycle': 'character-engine',
        'character.biology': 'character-engine',
        'character.needs': 'character-engine',
        'character.activity': 'character-engine',
        'psychology.personality': 'psychology-engine',
        'psychology.emotion': 'psychology-engine',
      },
      targetIds: generated.map(x => characterIdOf(x.character)),
      // Payload persisten lengkap (aditif; count/characterIds lama tetap ada):
      // karakter, life state, personality, dan emosi hasil generasi tercatat
      // di event sehingga replay merekonstruksi nilai yang sama — bukan
      // undian baru. Field emotions bersifat aditif: event historis tanpa
      // field ini tetap direplay sesuai kebijakan M2.1.1 (lihat reducer).
      payload: {
        count: generated.length,
        characterIds: generated.map(x => characterIdOf(x.character)),
        characters: generated.map(x => canonicalClone(x.character)),
        lifeStates: generated.map(x => canonicalClone(x.lifeState)),
        personalities: generated.map(x => canonicalClone(x.personality)),
        emotions: generated.map(x => canonicalClone(x.emotion)),
      },
    },
    draft => {
      if (!Array.isArray(draft.lifeStates)) draft.lifeStates = [];
      if (!Array.isArray(draft.personalities)) draft.personalities = [];
      if (!Array.isArray(draft.emotions)) draft.emotions = [];
      const known = new Set(draft.characters.map(characterIdOf));
      const knownLife = new Set(draft.lifeStates.map(x => x.characterId));
      const knownPersonality = new Set(draft.personalities.map(x => x.characterId));
      const knownEmotion = new Set(draft.emotions.map(x => x.characterId));
      for (const item of generated) {
        const id = characterIdOf(item.character);
        if (known.has(id) || knownLife.has(id) || knownPersonality.has(id) || knownEmotion.has(id)) throw new Error('NPC_DUPLICATE: ' + id);
        const validation = validateCharacter(item.character, manager.characterRules ?? null, { expectedWorldId: draft.worldId });
        if (!validation.valid) throw new Error('NPC_INVALID: ' + JSON.stringify(validation.errors));
        known.add(id);
        knownLife.add(id);
        knownPersonality.add(id);
        knownEmotion.add(id);
        draft.characters.push(canonicalClone(item.character));
        draft.lifeStates.push(canonicalClone(item.lifeState));
        draft.personalities.push(canonicalClone(item.personality));
        draft.emotions.push(canonicalClone(item.emotion));
      }
    },
  );
  return result;
}

/** Registry handlers are pure draft mutators; WorldManager owns commit and event publication. */
export class ActionRegistry {
  constructor() { this.handlers = new Map(); }
  register(id, handler) {
    if (typeof id !== 'string' || !LIFE_ACTION_IDS.includes(id)) throw new TypeError('action id tidak dikenal: ' + id);
    if (typeof handler !== 'function') throw new TypeError('action handler harus function');
    if (this.handlers.has(id)) throw new Error('ACTION_DUPLICATE: ' + id);
    this.handlers.set(id, handler);
    return this;
  }
  execute(id, draft, life, tick) {
    const handler = this.handlers.get(id);
    if (!handler) return { ok: false, actionId: id, reason: 'ACTION_UNREGISTERED' };
    return handler({ draft, life, tick });
  }
}

export function createDefaultActionRegistry() {
  const registry = new ActionRegistry();
  registry.register('EAT', ({ life, tick }) => {
    if (life.inventory.foodUnits < 1) return { ok: false, actionId: 'EAT', reason: 'NO_FOOD' };
    life.inventory.foodUnits -= 1;
    life.needs.hunger = clamp(life.needs.hunger - 60);
    life.locationId = life.homeLocationId;
    return { ok: true, actionId: 'EAT', tick };
  });
  registry.register('DRINK', ({ life, tick }) => {
    if (life.inventory.waterUnits < 1) return { ok: false, actionId: 'DRINK', reason: 'NO_WATER' };
    life.inventory.waterUnits -= 1;
    life.needs.thirst = clamp(life.needs.thirst - 70);
    life.locationId = life.homeLocationId;
    return { ok: true, actionId: 'DRINK', tick };
  });
  registry.register('SLEEP', ({ life, tick }) => {
    life.needs.fatigue = clamp(life.needs.fatigue - 18);
    life.locationId = life.homeLocationId;
    return { ok: true, actionId: 'SLEEP', tick };
  });
  registry.register('WORK', ({ draft, life, tick }) => {
    const workplace = draft.locations.find(x => x.id === life.workLocationId && x.kind === 'workplace');
    if (!workplace || !life.jobId) return { ok: false, actionId: 'WORK', reason: 'WORKPLACE_OR_JOB_UNAVAILABLE' };
    life.locationId = workplace.id;
    life.workHours += 1;
    return { ok: true, actionId: 'WORK', tick, locationId: workplace.id };
  });
  registry.register('REST', ({ life, tick }) => {
    life.needs.fatigue = clamp(life.needs.fatigue - 8);
    life.locationId = life.homeLocationId;
    return { ok: true, actionId: 'REST', tick };
  });
  return registry;
}

function selectAction(life, hourOfDay) {
  if (life.needs.thirst >= 70 && life.inventory.waterUnits > 0) return 'DRINK';
  if (life.needs.hunger >= 70 && life.inventory.foodUnits > 0) return 'EAT';
  if (life.needs.fatigue >= 80 || hourOfDay >= 22 || hourOfDay < 6) return 'SLEEP';
  if (hourOfDay >= 8 && hourOfDay < 16) return 'WORK';
  return 'REST';
}

/** Process one world hour. Need drift, action selection, and effects share one transaction. */
export function applySchedulerState(state, now, registry, elapsedMinutes = 60) {
  if (!Array.isArray(state.lifeStates)) return [];
  const outcomes = [];
  const characterById = new Map(state.characters.map(character => [character.identity.id, character]));
  for (const life of state.lifeStates) {
    if (life.status !== 'active') continue;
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
    if (life.health <= 0) life.status = 'deceased';
    life.lastUpdatedTick = now.tick;
    outcomes.push({ characterId: life.characterId, ...outcome });
  }
  return outcomes;
}

/** Process one world hour. Need drift, action selection, and effects share one transaction. */
export function tickCharacterScheduler(manager, registry = createDefaultActionRegistry()) {
  if (!manager || typeof manager.dispatchNew !== 'function') throw new TypeError('manager wajib WorldManager');
  const now = manager.currentTime;
  // Prepare the deterministic draft once so the committed event can contain the
  // exact action outcomes. WorldManager is synchronous; no state can interleave here.
  const prepared = manager.getState();
  const outcomes = applySchedulerState(prepared, now, registry, manager.clock.calendar.minutesPerHour);
  return manager.dispatchNew(
    { type: 'NPC_SCHEDULE_TICK', timestamp: now, writerSystemId: 'character-engine', writeDomains: ['character.identity', 'character.lifecycle', 'character.biology', 'character.needs', 'character.activity'], payload: { tick: now.tick, outcomes } },
    draft => {
      if (Array.isArray(prepared.lifeStates)) draft.lifeStates = canonicalClone(prepared.lifeStates);
      draft.characters = canonicalClone(prepared.characters);
    },
  );
}

/**
 * Advance a population by whole world-hours in one atomic world transaction.
 * Each internal hour is simulated in order; the TIME_ADVANCED event stores every
 * NPC action outcome, so time and life-state changes cannot partially commit.
 */
export function advanceLifeSimulation(manager, hours, registry = createDefaultActionRegistry()) {
  if (!Number.isInteger(hours) || hours < 0) throw new RangeError('hours harus integer >= 0');
  if (hours === 0) {
    const state = manager.getState();
    return { hours: 0, tick: state.currentTime.tick, worldHash: manager.hash(),
      characterCount: state.characters.length, activeCount: (state.lifeStates ?? []).filter(x => x.status === 'active').length,
      eventCount: state.eventLog.length };
  }
  const from = manager.currentTime;
  const minutes = hours * manager.clock.calendar.minutesPerHour;
  if (!Number.isSafeInteger(minutes)) throw new RangeError('durasi simulasi melampaui batas integer aman');
  const to = manager.clock.advance(from, minutes);
  const prepared = manager.getState();
  const hourlyOutcomes = [];
  for (let i = 1; i <= hours; i++) {
    const hourTime = manager.clock.advance(from, i * manager.clock.calendar.minutesPerHour);
    hourlyOutcomes.push(...applySchedulerState(prepared, hourTime, registry, manager.clock.calendar.minutesPerHour));
  }
  const result = manager.dispatchNew(
    {
      type: 'TIME_ADVANCED',
      writeDomains: ['world.time', 'character.identity', 'character.lifecycle', 'character.biology', 'character.needs', 'character.activity'],
      writeAuthorities: {
        'world.time': 'world-core',
        'character.identity': 'character-engine',
        'character.lifecycle': 'character-engine',
        'character.biology': 'character-engine',
        'character.needs': 'character-engine',
        'character.activity': 'character-engine',
      },
      timestamp: to,
      causeType: 'SIMULATION',
      payload: {
        minutes, fromTime: from, toTime: to, simulatedHours: hours, npcOutcomes: hourlyOutcomes,
        ...(Array.isArray(prepared.lifeStates) ? { lifeStatesAfter: canonicalClone(prepared.lifeStates) } : {}),
        characterAgeUpdates: prepared.characters.map(x => ({
          characterId: x.identity.id, ageTicks: x.biological.ageTicks,
          lastUpdatedTick: x.lifecycle.lastUpdatedTick,
        })),
      },
      effects: [
        { system: 'world-core', description: 'Waktu dunia maju ' + minutes + ' menit' },
        { system: 'character-engine', description: 'Scheduler memproses ' + hours + ' jam untuk ' + (prepared.lifeStates ?? []).length + ' NPC' },
      ],
    },
    draft => {
      draft.currentTime = canonicalClone(to);
      draft.characters = canonicalClone(prepared.characters);
      if (Array.isArray(prepared.lifeStates)) draft.lifeStates = canonicalClone(prepared.lifeStates);
    },
  );
  if (!result.ok) throw new Error('LIFE_SIMULATION_FAILED: ' + result.errors.join('; '));
  const state = manager.getState();
  return {
    hours,
    tick: state.currentTime.tick,
    worldHash: manager.hash(),
    characterCount: state.characters.length,
    activeCount: (state.lifeStates ?? []).filter(x => x.status === 'active').length,
    eventCount: state.eventLog.length,
    actionCount: hourlyOutcomes.length,
  };
}
