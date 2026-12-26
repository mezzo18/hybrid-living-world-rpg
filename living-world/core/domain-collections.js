// Atribusi WorldState -> domain tulis. Untuk koleksi yang dipakai lebih dari
// satu domain, otoritas ditegakkan pada jalur field, bukan pada nama koleksi
// saja. Penambahan/penghapusan record memakai domain pemilik siklus hidup
// record; perubahan record yang sudah ada memakai pemilik field terdalam.

export const DOMAIN_WRITE_COLLECTIONS = Object.freeze({
  'world.time': Object.freeze(['currentTime']),
  'world.locations': Object.freeze(['locations']),
  'world.mapMeta': Object.freeze(['mapMeta']),
  'world.sessionMeta': Object.freeze(['sessionMeta']),
  'world.identity': Object.freeze(['worldId', 'rulesetVersion', 'calendar', 'seed']),
  'world.scheduler': Object.freeze(['scheduledTasks', 'schedulerMeta']),
  'character.identity': Object.freeze(['characters']),
  'character.lifecycle': Object.freeze(['characters']),
  'character.biology': Object.freeze(['lifeStatesV2', 'legacyInventories']),
  'character.needs': Object.freeze(['lifeStates', 'lifeStatesV2']),
  'character.activity': Object.freeze(['lifeStates']),
  'psychology.personality': Object.freeze(['personalities']),
  'psychology.emotion': Object.freeze(['emotions']),
  'psychology.motivation': Object.freeze(['motivations']),
  'psychology.conflict': Object.freeze(['internalConflicts']),
  'knowledge.observations': Object.freeze(['observations']),
  'knowledge.beliefs': Object.freeze(['beliefs', 'evidenceLinks']),
  'knowledge.factsKnown': Object.freeze(['knowledgeFacts']),
  'memory.longTerm': Object.freeze(['memories']),
  'memory.working': Object.freeze(['workingMemories']),
  'memory.lifecycle': Object.freeze(['memoryLifecycle', 'consolidationGroups']),
  'ai.records': Object.freeze(['aiResponseRecords']),
  'cognition.goals': Object.freeze(['goals']),
  'cognition.plans': Object.freeze(['plans', 'planSteps']),
  'cognition.decisions': Object.freeze(['decisionRecords']),
  'spatial.maps': Object.freeze(['maps']),
  'spatial.occupancy': Object.freeze(['occupancies']),
  'spatial.routes': Object.freeze(['tileReservations', 'movements']),
  'action.instances': Object.freeze(['actionInstances']),
  'action.reservations': Object.freeze(['actionReservations']),
  'action.outcomes': Object.freeze(['actionTestEffects']),
  'society.relationships': Object.freeze(['relationships']),
  'society.groups': Object.freeze(['groups', 'groupDecisions', 'groupRoles', 'groupVotes']),
  'society.norms': Object.freeze(['norms', 'normViolations']),
  'society.politics': Object.freeze(['politicalClaims', 'politicalCrises']),
  'economy.accounts': Object.freeze(['ledgerAccounts']),
  'economy.ledger': Object.freeze(['ledgerTransactions']),
  'economy.inventory': Object.freeze(['inventoryStacks', 'inventoryReservations']),
  'economy.jobs': Object.freeze(['jobs']),
  'economy.production': Object.freeze(['productions']),
  'economy.trade': Object.freeze(['tradeOffers']),
  'ecology.weather': Object.freeze(['weatherStates']),
  'ecology.resources': Object.freeze(['resourceNodes', 'resources']),
  'ecology.habitats': Object.freeze(['habitats']),
  'conflict.cases': Object.freeze(['conflictCases', 'crimeRecords', 'conflictParticipants', 'conflictResolutions']),
  'conflict.wars': Object.freeze(['wars']),
  'conflict.casualties': Object.freeze(['conflictCasualties']),
  'quest.definitions': Object.freeze(['questDefinitions']),
  'quest.instances': Object.freeze(['questInstances']),
  'narrative.worldFlags': Object.freeze(['worldFlags']),
  'narrative.texts': Object.freeze(['narrativeTexts']),
  'player.profile': Object.freeze(['playerProfiles']),
  'player.inputState': Object.freeze(['playerIntentRecords']),
  'persistence.metadata': Object.freeze(['worldId', 'rulesetVersion', 'seed']),
});

const COLLECTION_OWNERS = new Map();
for (const [domainId, collections] of Object.entries(DOMAIN_WRITE_COLLECTIONS)) {
  for (const key of collections) {
    if (!COLLECTION_OWNERS.has(key)) COLLECTION_OWNERS.set(key, []);
    COLLECTION_OWNERS.get(key).push(domainId);
  }
}
COLLECTION_OWNERS.set('activeEvents', ['world.time']);
COLLECTION_OWNERS.set('actionTestEffects', ['action.outcomes']);

// Peta jalur untuk koleksi multi-owner. Prefix dibandingkan per segmen.
const SHARED_PATH_OWNERS = Object.freeze({
  characters: Object.freeze({
    identity: 'character.identity',
    biological: 'character.biology',
    lifecycle: 'character.lifecycle',
    // Field schema tambahan yang dibuat bersama karakter baru dan belum
    // memiliki domain tulis tersendiri; kepemilikannya eksplisit pada
    // domain registrasi/identity, bukan fallback untuk field tak dikenal.
    capabilities: 'character.identity',
    metadata: 'character.identity',
    psychology: 'character.identity',
    social: 'character.identity',
    $default: null,
  }),
  lifeStatesV2: Object.freeze({
    needs: 'character.needs',
    activity: 'character.activity',
    schemaVersion: 'character.biology', characterId: 'character.biology',
    status: 'character.biology', healthMilli: 'character.biology',
    inventoryRef: 'character.biology', homeLocationId: 'character.biology',
    positionRef: 'character.biology', jobRef: 'character.biology',
    lastUpdatedTick: 'character.biology', ageTicks: 'character.biology',
    $default: null,
  }),
  lifeStates: Object.freeze({
    needs: 'character.needs',
    activity: 'character.activity',
    characterId: 'character.biology',
    health: 'character.biology',
    inventory: 'character.needs',
    status: 'character.biology',
    locationId: 'character.biology',
    homeLocationId: 'character.biology',
    workLocationId: 'character.biology',
    jobId: 'character.biology',
    workHours: 'character.biology',
    lastUpdatedTick: 'character.biology',
    $default: null,
  }),
  worldId: Object.freeze({ $: 'world.identity' }),
  rulesetVersion: Object.freeze({ $: 'world.identity' }),
  seed: Object.freeze({ $: 'world.identity' }),
});

export function owningDomainsForCollection(key) {
  return COLLECTION_OWNERS.get(key) ?? [];
}

export function owningDomainForCollectionPath(key, path, operation = 'change') {
  const owners = owningDomainsForCollection(key);
  if (owners.length === 1) return owners[0];
  if (owners.length === 0) return null;
  if (operation === 'delete') {
    if (key === 'characters') return 'character.lifecycle';
    if (key === 'lifeStatesV2') return 'character.biology';
    if (key === 'lifeStates') return 'character.needs';
  }
  const normalizedPath = String(path || '').replace(/\[\]/g, '').replace(/\[\d+\]/g, '');
  const segments = normalizedPath.split('.').filter(Boolean);
  const map = SHARED_PATH_OWNERS[key];
  if (!map) return null;
  const first = segments[0] || '$';
  return map[first] ?? map.$default ?? null;
}

export function collectionsForDomains(domains) {
  const out = new Set();
  for (const d of domains ?? []) {
    for (const key of DOMAIN_WRITE_COLLECTIONS[d] ?? []) out.add(key);
  }
  return out;
}
