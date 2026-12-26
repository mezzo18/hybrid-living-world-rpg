// Event Write Authority (koreksi audit Pegi Tahap A §3.2D): peta eksplisit
// eventType -> {writerSystemId, domains} untuk jalur transaksi tunggal
// WorldManager.dispatch/dispatchNew. Writer DITENTUKAN runtime dari peta ini
// (bukan bebas dipilih handler); pemanggil boleh menyertakan
// writerSystemId/writeDomains sebagai konfirmasi, dan ketidaksesuaian
// dengan peta ditolak. Domain per event = collection yang benar-benar
// disentuh mutator layanan pemiliknya (union bila satu event menyentuh
// beberapa collection se-owner). Event yang sengaja TIDAK ada di peta
// (TIME_ADVANCED jalur legacy/manual, NPC_SCHEDULE_TICK) wajib membawa
// meta eksplisit per situs — tidak ada fallback senyap.
import { DOMAIN_OWNERSHIP_V2 } from '../shared/contracts/system-manifest.js';

function authority(writerSystemId, domains) {
  for (const d of domains) {
    if (DOMAIN_OWNERSHIP_V2[d] !== writerSystemId) {
      throw new Error('event-write-authority: domain ' + d + ' bukan milik ' + writerSystemId);
    }
  }
  return Object.freeze({ writerSystemId, domains: Object.freeze([...domains]) });
}

export const EVENT_WRITE_AUTHORITY = Object.freeze({
  // world-core / scheduler internal
  // Koreksi lanjutan Tahap G: mutator scheduler hanya menyentuh collection
  // scheduledTasks (+schedulerMeta) — domain 'world.scheduler' milik
  // world-orchestrator (publisher terdeklarasi manifest), bukan world.time.
  SCHEDULED_TASK_SCHEDULED: authority('world-orchestrator', ['world.scheduler']),
  SCHEDULED_TASK_COMPLETED: authority('world-orchestrator', ['world.scheduler']),
  SCHEDULED_TASK_CANCELLED: authority('world-orchestrator', ['world.scheduler']),
  SCHEDULED_TASK_RESCHEDULED: authority('world-orchestrator', ['world.scheduler']),
  LOCATIONS_CREATED: authority('world-core', ['world.locations']),

  // character-engine (identity, lifecycle, biology lama, migrasi)
  CHARACTER_CREATED: authority('character-engine', ['character.identity', 'character.lifecycle', 'character.biology']),
  NPC_POPULATION_CREATED: authority('character-engine', ['character.identity', 'character.lifecycle', 'character.biology', 'character.needs', 'character.activity']),
  LIFE_STATE_MIGRATED: authority('character-engine', ['character.biology', 'character.needs', 'character.lifecycle', 'character.activity']),
  NEED_DRIFT_APPLIED: authority('character-engine', ['character.needs', 'character.biology']),
  NEED_THRESHOLD_CROSSED: authority('character-engine', ['character.needs', 'character.biology']),
  HEALTH_CHANGED: authority('character-engine', ['character.biology', 'character.needs', 'character.lifecycle']),
  CHARACTER_INCAPACITATED: authority('character-engine', ['character.biology', 'character.lifecycle']),
  CHARACTER_DIED: authority('character-engine', ['character.biology', 'character.lifecycle']),
  LIFECYCLE_ADVANCED: authority('character-engine', ['character.lifecycle', 'character.biology']),

  // psychology-engine
  EMOTION_STIMULUS_APPLIED: authority('psychology-engine', ['psychology.emotion']),
  EMOTION_DECAY_APPLIED: authority('psychology-engine', ['psychology.emotion']),
  MOTIVATION_CREATED: authority('psychology-engine', ['psychology.motivation']),
  MOTIVATION_UPDATED: authority('psychology-engine', ['psychology.motivation']),
  MOTIVATION_EXPIRED: authority('psychology-engine', ['psychology.motivation']),
  INTERNAL_CONFLICT_CREATED: authority('psychology-engine', ['psychology.conflict']),
  INTERNAL_CONFLICT_RESOLVED: authority('psychology-engine', ['psychology.conflict']),

  // memory-engine
  MEMORY_STORED: authority('memory-engine', ['memory.longTerm']),
  WORKING_MEMORY_UPDATED: authority('memory-engine', ['memory.working']),
  MEMORY_CAPTURED: authority('memory-engine', ['memory.longTerm', 'memory.lifecycle']),
  MEMORY_REINFORCED: authority('memory-engine', ['memory.lifecycle']),
  MEMORY_ARCHIVED: authority('memory-engine', ['memory.lifecycle']),
  MEMORY_CONSOLIDATED: authority('memory-engine', ['memory.longTerm', 'memory.lifecycle']),

  // perception-engine
  OBSERVATION_RECORDED: authority('perception-engine', ['knowledge.observations']),
  BELIEF_CREATED: authority('perception-engine', ['knowledge.beliefs']),
  BELIEF_EVIDENCE_ADDED: authority('perception-engine', ['knowledge.beliefs']),
  BELIEF_DISPUTED: authority('perception-engine', ['knowledge.beliefs']),
  BELIEF_RETRACTED: authority('perception-engine', ['knowledge.beliefs']),
  KNOWLEDGE_ACQUIRED: authority('perception-engine', ['knowledge.factsKnown']),

  // cognition-engine
  GOAL_CREATED: authority('cognition-engine', ['cognition.goals']),
  GOAL_UPDATED: authority('cognition-engine', ['cognition.goals']),
  GOAL_COMPLETED: authority('cognition-engine', ['cognition.goals']),
  GOAL_FAILED: authority('cognition-engine', ['cognition.goals']),
  GOAL_CANCELLED: authority('cognition-engine', ['cognition.goals']),
  DECISION_RECORDED: authority('cognition-engine', ['cognition.decisions']),
  PLAN_CREATED: authority('cognition-engine', ['cognition.plans']),
  PLAN_ACTIVATED: authority('cognition-engine', ['cognition.plans']),
  PLAN_BLOCKED: authority('cognition-engine', ['cognition.plans']),
  PLAN_REPLANNED: authority('cognition-engine', ['cognition.plans']),
  PLAN_STEP_STARTED: authority('cognition-engine', ['cognition.plans']),
  PLAN_STEP_COMPLETED: authority('cognition-engine', ['cognition.plans']),
  PLAN_STEP_FAILED: authority('cognition-engine', ['cognition.plans']),

  // spatial-engine
  MAP_CREATED: authority('spatial-engine', ['spatial.maps']),
  TILE_UPDATED: authority('spatial-engine', ['spatial.maps']),
  ENTITY_MOVED: authority('spatial-engine', ['spatial.occupancy', 'spatial.routes']),
  MOVE_RESERVED: authority('spatial-engine', ['spatial.routes']),
  TILE_RESERVATION_RELEASED: authority('spatial-engine', ['spatial.routes']),
  TILE_RESERVATION_EXPIRED: authority('spatial-engine', ['spatial.routes']),
  MOVEMENT_STARTED: authority('spatial-engine', ['spatial.routes']),
  MOVEMENT_UPDATED: authority('spatial-engine', ['spatial.routes']),
  MOVE_BLOCKED: authority('spatial-engine', ['spatial.occupancy', 'spatial.routes']),
  PORTAL_TRAVERSED: authority('spatial-engine', ['spatial.occupancy', 'spatial.routes']),

  // action-system
  ACTION_PROPOSED: authority('action-system', ['action.instances']),
  ACTION_STARTED: authority('action-system', ['action.instances', 'action.reservations']),
  ACTION_COMPLETED: authority('action-system', ['action.instances', 'action.reservations', 'action.outcomes']),
  ACTION_FAILED: authority('action-system', ['action.instances', 'action.reservations']),
  ACTION_INTERRUPTED: authority('action-system', ['action.instances', 'action.reservations']),
  ACTION_PROGRESS: authority('action-system', ['action.instances']),
  ACTION_REJECTED: authority('action-system', ['action.instances']),

  // society-engine
  RELATIONSHIP_UPDATED: authority('society-engine', ['society.relationships']),
  GROUP_CREATED: authority('society-engine', ['society.groups']),
  GROUP_DISSOLVED: authority('society-engine', ['society.groups']),
  MEMBER_JOINED: authority('society-engine', ['society.groups']),
  MEMBER_LEFT: authority('society-engine', ['society.groups']),
  MEMBER_REMOVED: authority('society-engine', ['society.groups']),
  ROLE_ASSIGNED: authority('society-engine', ['society.groups']),
  GROUP_DECISION_PROPOSED: authority('society-engine', ['society.groups']),
  VOTE_CAST: authority('society-engine', ['society.groups']),
  GROUP_DECISION_RESOLVED: authority('society-engine', ['society.groups']),
  NORM_CREATED: authority('society-engine', ['society.norms']),
  NORM_VIOLATION_RECORDED: authority('society-engine', ['society.norms']),
  POLITICAL_CLAIM_OPENED: authority('society-engine', ['society.politics']),
  POLITICAL_CLAIM_UPDATED: authority('society-engine', ['society.politics']),
  POLITICAL_CRISIS_OPENED: authority('society-engine', ['society.politics']),

  // economy-engine
  ACCOUNT_CREATED: authority('economy-engine', ['economy.accounts']),
  LEDGER_POSTED: authority('economy-engine', ['economy.ledger', 'economy.accounts']),
  INVENTORY_STACK_CREATED: authority('economy-engine', ['economy.inventory']),
  INVENTORY_RESERVED: authority('economy-engine', ['economy.inventory']),
  INVENTORY_RELEASED: authority('economy-engine', ['economy.inventory']),
  INVENTORY_CONSUMED: authority('economy-engine', ['economy.inventory']),
  JOB_CREATED: authority('economy-engine', ['economy.jobs']),
  JOB_ACCRUED: authority('economy-engine', ['economy.jobs']),
  JOB_ENDED: authority('economy-engine', ['economy.jobs']),
  PAYROLL_POSTED: authority('economy-engine', ['economy.jobs', 'economy.ledger', 'economy.accounts']),
  PRODUCTION_STARTED: authority('economy-engine', ['economy.production']),
  PRODUCTION_COMPLETED: authority('economy-engine', ['economy.production', 'economy.inventory']),
  PRODUCTION_CANCELLED: authority('economy-engine', ['economy.production', 'economy.inventory']),
  TRADE_OFFER_CREATED: authority('economy-engine', ['economy.trade']),
  TRADE_ACCEPTED: authority('economy-engine', ['economy.trade', 'economy.accounts', 'economy.ledger', 'economy.inventory']),
  TRADE_EXPIRED: authority('economy-engine', ['economy.trade', 'economy.inventory']),

  // ecology-engine
  WEATHER_CHANGED: authority('ecology-engine', ['ecology.weather']),
  RESOURCE_NODE_CREATED: authority('ecology-engine', ['ecology.resources']),
  RESOURCE_HARVESTED: authority('ecology-engine', ['ecology.resources']),
  RESOURCE_DEPLETED: authority('ecology-engine', ['ecology.resources']),
  RESOURCE_REGENERATED: authority('ecology-engine', ['ecology.resources']),
  HABITAT_CREATED: authority('ecology-engine', ['ecology.habitats', 'ecology.resources']),
  HABITAT_STRESS_CHANGED: authority('ecology-engine', ['ecology.habitats', 'ecology.resources']),

  // conflict-engine
  CONFLICT_PROPOSED: authority('conflict-engine', ['conflict.cases']),
  CONFLICT_OPENED: authority('conflict-engine', ['conflict.cases']),
  CONFLICT_PAUSED: authority('conflict-engine', ['conflict.cases']),
  CONFLICT_RESOLVED: authority('conflict-engine', ['conflict.cases']),
  CONFLICT_ABORTED: authority('conflict-engine', ['conflict.cases']),
  CONFLICT_INTENT_RECORDED: authority('conflict-engine', ['conflict.cases']),
  CRIME_RECORDED: authority('conflict-engine', ['conflict.cases']),
  CRIME_VALIDATED: authority('conflict-engine', ['conflict.cases']),
  CRIME_DISMISSED: authority('conflict-engine', ['conflict.cases']),
  WAR_DECLARED: authority('conflict-engine', ['conflict.wars']),
  WAR_ACTIVATED: authority('conflict-engine', ['conflict.wars']),
  CEASEFIRE_ACCEPTED: authority('conflict-engine', ['conflict.wars']),
  WAR_ENDED: authority('conflict-engine', ['conflict.wars']),

  // quest-engine / narrative
  QUEST_DEFINITION_REGISTERED: authority('quest-engine', ['quest.definitions']),
  QUEST_OFFERED: authority('quest-engine', ['quest.instances']),
  QUEST_ACCEPTED: authority('quest-engine', ['quest.instances']),
  QUEST_OBJECTIVE_UPDATED: authority('quest-engine', ['quest.instances']),
  QUEST_COMPLETED: authority('quest-engine', ['quest.instances']),
  QUEST_FAILED: authority('quest-engine', ['quest.instances']),
  QUEST_ABANDONED: authority('quest-engine', ['quest.instances']),
  QUEST_REWARD_CLAIMED: authority('quest-engine', ['quest.instances']),
  WORLD_FLAG_CHANGED: authority('quest-engine', ['narrative.worldFlags']),
  NARRATIVE_TEXT_RECORDED: authority('quest-engine', ['narrative.texts']),

  // player-engine
  PLAYER_INTENT_RECORDED: authority('player-engine', ['player.inputState']),
  PLAYER_INTENT_REJECTED: authority('player-engine', ['player.inputState']),

  // ai-engine (hanya provenance untrusted; bukan otoritas domain lain)
  AI_RESPONSE_RECORDED: authority('ai-engine', ['ai.records']),
  AI_PROPOSAL_RECORDED: authority('ai-engine', ['ai.records']),
});

/** Authorty untuk satu event type, atau null bila tidak terdaftar eksplisit. */
export function resolveEventWriteAuthority(eventType) {
  if (typeof eventType !== 'string') return null;
  return EVENT_WRITE_AUTHORITY[eventType] || null;
}
