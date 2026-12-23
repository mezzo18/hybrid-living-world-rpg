// Fixture karakter M1.0 untuk tes (literal segar tiap panggilan).
export const TEST_WORLD_RULES = {
  speciesIds: ['human', 'elf'],
  sexes: ['female', 'male'],
  biologicalRanges: {
    ageTicks: { min: 0, max: 20000000 },
    heightMeters: { min: 0.2, max: 3 },
    massKg: { min: 1, max: 500 },
    health: { min: 0, max: 100 },
  },
  personalityTraitIds: ['cautious', 'curious', 'empathetic'],
  personalityTraitScale: { min: 0, max: 1 },
  capabilityIds: ['strength', 'lockpicking', 'persuasion'],
  capabilityCategories: ['physical', 'technical', 'social'],
  capabilityScale: { min: 0, max: 100 },
};

export function validCharacter() {
  return {
    identity: {
      id: 'char_000001',
      worldId: 'living-village-01',
      name: 'Bima',
      birthTick: 0,
      origin: { village: 'Sukamaju', region: 'dataran' },
      identityVersion: 1,
    },
    biological: {
      speciesId: 'human',
      sex: 'male',
      ageTicks: 9504000,
      heightMeters: 1.72,
      massKg: 64,
      health: { current: 90, maximum: 100 },
      physicalTraits: [{ id: 'ambidextrous' }],
    },
    psychology: {
      personality: {
        traits: [
          { traitId: 'cautious', intensity: 0.7 },
          { traitId: 'curious', intensity: 0.4 },
        ],
      },
      temperament: 'calm',
      psychologicalProfileVersion: 1,
    },
    capabilities: [
      { capabilityId: 'strength', category: 'physical', value: 55 },
      { capabilityId: 'lockpicking', category: 'technical', value: 12 },
    ],
    social: {
      factionIds: ['village-guard'],
      relationships: [],
      roles: ['guard'],
      reputations: [{ id: 'village', value: 3 }],
    },
    lifecycle: { status: 'active', createdTick: 100, lastUpdatedTick: 100 },
    metadata: { schemaVersion: 1, createdBy: 'character-factory', source: 'explicit-input', tags: ['test'] },
  };
}

export function minimalInput() {
  // Input factory parsial: hanya konten wajib dari pemanggil.
  return {
    identity: { id: 'char_000777', name: 'Sari', birthTick: 1440, origin: { village: 'Sukamaju' } },
    biological: { speciesId: 'human', sex: 'female', ageTicks: 5000 },
    psychology: { personality: { traits: [{ traitId: 'empathetic', intensity: 0.9 }] } },
  };
}
