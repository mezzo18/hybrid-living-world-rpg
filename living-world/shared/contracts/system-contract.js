// Kontrak antar-sistem bersama (Blueprint §1 aturan arsitektur, §3.2 kepemilikan data).
// World Core = sumber kebenaran state. Event System = jalur resmi perubahan.
// AI tidak boleh mengubah state langsung. Modul tidak mengedit domain modul lain
// di luar API/transaksi yang ditentukan.

export const CONTRACT_VERSION = 1;

export const SYSTEM_IDS = Object.freeze({
  WORLD_CORE: 'world-core',
  WORLD_ORCHESTRATOR: 'world-orchestrator',
  EVENT_SYSTEM: 'event-system',
  CHARACTER_ENGINE: 'character-engine',
  PSYCHOLOGY_ENGINE: 'psychology-engine',
  COGNITION_ENGINE: 'cognition-engine',
  MEMORY_ENGINE: 'memory-engine',
  SOCIETY_ENGINE: 'society-engine',
  ECONOMY_ENGINE: 'economy-engine',
  ECOLOGY_ENGINE: 'ecology-engine',
  ACTION_SYSTEM: 'action-system',
  AI_ENGINE: 'ai-engine',
  PLAYER_ENGINE: 'player-engine',
  PERSISTENCE: 'persistence',
  // B1 (§74.1): sistem baru ditambahkan melalui kontrak registry v1.4;
  // ID historis di atas tetap didukung selama compatibility window.
  PERCEPTION_ENGINE: 'perception-engine',
  SPATIAL_ENGINE: 'spatial-engine',
  CONFLICT_ENGINE: 'conflict-engine',
  QUEST_ENGINE: 'quest-engine',
});

/** Peta kepemilikan data (§3.2): domain → sistem pemiliknya. */
export const DATA_OWNERSHIP = Object.freeze({
  identity: 'character-engine',
  age: 'character-engine',
  biology: 'character-engine',
  needs: 'character-engine',
  lifecycle: 'character-engine',
  skills: 'character-engine',
  // M1.0: bagian Character Schema yang belum punya kunci domain eksplisit.
  // capabilities disimpan sebagai data oleh character-engine (belum ada
  // sistem pembelajaran); social adalah referensi yang dimiliki society-engine;
  // temperament adalah label stabil milik psychology-engine (bukan emosi sesaat).
  capabilities: 'character-engine',
  temperament: 'psychology-engine',
  social: 'society-engine',
  emotion: 'psychology-engine',
  beliefs: 'psychology-engine',
  motivation: 'psychology-engine',
  internalConflict: 'psychology-engine',
  personality: 'psychology-engine',
  goals: 'cognition-engine',
  plans: 'cognition-engine',
  decisions: 'cognition-engine',
  memory: 'memory-engine',
  knowledge: 'memory-engine',
  inventory: 'economy-engine',
  money: 'economy-engine',
  jobs: 'economy-engine',
  relationships: 'society-engine',
  factions: 'society-engine',
  location: 'world-core',
  worldTime: 'world-core',
  eventHistory: 'event-system',
  environment: 'ecology-engine',
  resources: 'ecology-engine',
});

/**
 * Apakah systemId berhak memutasi domain tersebut (§3.2)?
 * Dipakai sebagai pagar kontrak; enforcement penuh terjadi di layer orkestrator (M1+).
 */
export function canSystemMutate(systemId, domain) {
  const owner = DATA_OWNERSHIP[domain];
  if (!owner) return false;
  return owner === systemId;
}

export function ownerOf(domain) {
  return DATA_OWNERSHIP[domain] ?? null;
}
