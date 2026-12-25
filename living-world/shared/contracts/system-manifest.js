// Contract Registry — manifest schema & ownership map target (Blueprint v1.4 §74).
// Satu sumber definisi bentuk SystemManifest, ID sistem yang dikenal
// (termasuk ID baru §74.1: perception-engine, spatial-engine,
// conflict-engine, quest-engine), dan peta kepemilikan domain §74.4.
// Kontrak sistem historis (system-contract.js) tetap dipertahankan;
// modul ini memetakannya ke registry tanpa mengubah semantik owner lama.
import { SYSTEM_IDS } from './system-contract.js';

/** ID sistem yang dikenal registry v1.4 (historis + baru §74.1). */
export const KNOWN_SYSTEM_IDS = Object.freeze([...new Set([
  ...Object.values(SYSTEM_IDS),
  'perception-engine',
  'spatial-engine',
  'conflict-engine',
  'quest-engine',
])]);

export const SYSTEM_MANIFEST_FIELDS = Object.freeze([
  'systemId', 'contractVersion', 'implementationVersion', 'owns', 'reads',
  'dependsOn', 'publishes', 'consumes', 'replayModes', 'deterministic', 'policyVersions',
]);

export const REPLAY_MODES = Object.freeze(['state-reducer', 'input-reexecution', 'unsupported']);

/** Peta kepemilikan domain target §74.4: domainId -> systemId owner tunggal. */
export const DOMAIN_OWNERSHIP_V2 = Object.freeze({
  'world.time': 'world-core',
  'world.locations': 'world-core',
  'world.mapMeta': 'world-core',
  'world.sessionMeta': 'world-core',
  'character.identity': 'character-engine',
  'character.biology': 'character-engine',
  'character.lifecycle': 'character-engine',
  'character.needs': 'character-engine',
  'character.activity': 'character-engine',
  'psychology.personality': 'psychology-engine',
  'psychology.emotion': 'psychology-engine',
  'psychology.motivation': 'psychology-engine',
  'psychology.conflict': 'psychology-engine',
  'knowledge.observations': 'perception-engine',
  'knowledge.beliefs': 'perception-engine',
  'knowledge.factsKnown': 'perception-engine',
  'memory.longTerm': 'memory-engine',
  'memory.working': 'memory-engine',
  'cognition.goals': 'cognition-engine',
  'cognition.plans': 'cognition-engine',
  'cognition.decisions': 'cognition-engine',
  'spatial.maps': 'spatial-engine',
  'spatial.occupancy': 'spatial-engine',
  'spatial.routes': 'spatial-engine',
  'action.instances': 'action-system',
  'action.reservations': 'action-system',
  'action.outcomes': 'action-system',
  'society.relationships': 'society-engine',
  'society.groups': 'society-engine',
  'society.norms': 'society-engine',
  'society.politics': 'society-engine',
  'economy.accounts': 'economy-engine',
  'economy.ledger': 'economy-engine',
  'economy.inventory': 'economy-engine',
  'economy.jobs': 'economy-engine',
  'economy.production': 'economy-engine',
  'economy.trade': 'economy-engine',
  'ecology.weather': 'ecology-engine',
  'ecology.resources': 'ecology-engine',
  'ecology.habitats': 'ecology-engine',
  'conflict.cases': 'conflict-engine',
  'conflict.wars': 'conflict-engine',
  'conflict.casualties': 'conflict-engine',
  'quest.definitions': 'quest-engine',
  'quest.instances': 'quest-engine',
  'narrative.worldFlags': 'quest-engine',
  'player.profile': 'player-engine',
  'player.inputState': 'player-engine',
  'persistence.metadata': 'persistence',
});

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}

function checkStringArray(errors, value, path, code = 'SYSTEM_MANIFEST_INVALID') {
  if (!Array.isArray(value)) {
    errors.push({ code, path, expected: 'array string', actual: value });
    return;
  }
  const seen = new Set();
  value.forEach((item, i) => {
    if (!isNonEmptyString(item)) {
      errors.push({ code, path: path + '[' + i + ']', expected: 'string tidak kosong', actual: item });
    } else if (seen.has(item)) {
      errors.push({ code, path: path + '[' + i + ']', expected: 'nilai unik (tanpa duplikat)', actual: item });
    } else {
      seen.add(item);
    }
  });
}

/**
 * Validasi bentuk satu SystemManifest (§74.1) secara tertutup:
 * field asing, ID kosong/tak dikenal, duplikat, contractVersion,
 * deterministic harus true, replay mode per event terpublikasi, dan
 * (bila knownEventTypes diberikan) event terpublikasi harus terdaftar.
 * dependencies harus ID sistem dikenal (universe KNOWN_SYSTEM_IDS).
 * @returns {{valid:boolean, errors:Array<{code,path,expected,actual}>}}
 */
export function validateSystemManifest(manifest, { knownEventTypes = null } = {}) {
  const errors = [];
  const err = (code, path, expected, actual) => errors.push({ code, path, expected, actual });
  if (!isPlainObject(manifest)) {
    err('SYSTEM_MANIFEST_INVALID', 'manifest', 'objek SystemManifest', manifest);
    return { valid: false, errors };
  }
  for (const key of Object.keys(manifest)) {
    if (!SYSTEM_MANIFEST_FIELDS.includes(key)) {
      err('SYSTEM_MANIFEST_INVALID', 'manifest.' + key, 'field diizinkan: ' + SYSTEM_MANIFEST_FIELDS.join(', '), key);
    }
  }
  for (const field of SYSTEM_MANIFEST_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(manifest, field)) {
      err('SYSTEM_MANIFEST_INVALID', 'manifest.' + field, 'field wajib tersedia', undefined);
    }
  }
  if (!isNonEmptyString(manifest.systemId)) {
    err('SYSTEM_MANIFEST_INVALID', 'manifest.systemId', 'string tidak kosong', manifest.systemId);
  } else if (!KNOWN_SYSTEM_IDS.includes(manifest.systemId)) {
    err('SYSTEM_UNKNOWN', 'manifest.systemId', 'ID sistem dikenal: ' + KNOWN_SYSTEM_IDS.join(', '), manifest.systemId);
  }
  if (!Number.isInteger(manifest.contractVersion) || manifest.contractVersion < 1) {
    err('SYSTEM_MANIFEST_INVALID', 'manifest.contractVersion', 'integer >= 1', manifest.contractVersion);
  }
  if (!isNonEmptyString(manifest.implementationVersion)) {
    err('SYSTEM_MANIFEST_INVALID', 'manifest.implementationVersion', 'string tidak kosong', manifest.implementationVersion);
  }
  for (const field of ['owns', 'reads', 'dependsOn', 'publishes', 'consumes']) {
    if (Object.prototype.hasOwnProperty.call(manifest, field)) {
      checkStringArray(errors, manifest[field], 'manifest.' + field);
    }
  }
  if (Array.isArray(manifest.dependsOn)) {
    manifest.dependsOn.forEach((dep, i) => {
      if (isNonEmptyString(dep) && !KNOWN_SYSTEM_IDS.includes(dep)) {
        err('SYSTEM_DEPENDENCY_UNKNOWN', 'manifest.dependsOn[' + i + ']', 'ID sistem dikenal', dep);
      }
      if (dep === manifest.systemId) {
        err('SYSTEM_DEPENDENCY_CYCLE', 'manifest.dependsOn[' + i + ']', 'tidak depend pada diri sendiri', dep);
      }
    });
  }
  if (manifest.deterministic !== true) {
    err('SYSTEM_MANIFEST_INVALID', 'manifest.deterministic', 'true (domain authoritative wajib deterministik)', manifest.deterministic);
  }
  if (!isPlainObject(manifest.replayModes)) {
    err('SYSTEM_MANIFEST_INVALID', 'manifest.replayModes', 'objek {eventType: mode}', manifest.replayModes);
  } else {
    for (const [eventType, mode] of Object.entries(manifest.replayModes)) {
      if (!REPLAY_MODES.includes(mode)) {
        err('SYSTEM_MANIFEST_INVALID', 'manifest.replayModes.' + eventType,
          'salah satu: ' + REPLAY_MODES.join(', '), mode);
      }
    }
    if (Array.isArray(manifest.publishes)) {
      for (const eventType of manifest.publishes) {
        if (isNonEmptyString(eventType) && !Object.prototype.hasOwnProperty.call(manifest.replayModes, eventType)) {
          err('EVENT_REPLAY_POLICY_MISSING', 'manifest.replayModes', 'mode replay wajib untuk event terpublikasi: ' + eventType, eventType);
        }
        if (isNonEmptyString(eventType) && knownEventTypes !== null && !knownEventTypes.includes(eventType)) {
          err('EVENT_PUBLISH_NOT_DECLARED', 'manifest.publishes', 'event type terdaftar', eventType);
        }
      }
    }
  }
  if (!isPlainObject(manifest.policyVersions)) {
    err('SYSTEM_MANIFEST_INVALID', 'manifest.policyVersions', 'objek {policyId: version string}', manifest.policyVersions);
  } else {
    for (const [policyId, version] of Object.entries(manifest.policyVersions)) {
      if (!isNonEmptyString(version)) {
        err('SYSTEM_MANIFEST_INVALID', 'manifest.policyVersions.' + policyId, 'string tidak kosong', version);
      }
    }
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Manifest default bootstrap dari peta kepemilikan §74.4: setiap sistem
 * pemilik meng-own domain-domainnya; publishes kosong (tidak ada event
 * yang boleh diterbitkan sampai kontrak event didaftarkan eksplisit).
 * Sistem historis tanpa domain §74.4 (world-orchestrator, event-system,
 * ai-engine) ikut sebagai manifest kosong agar dependency graph dapat
 * merujuknya secara eksplisit.
 */
export function createDefaultSystemManifests(implementationVersion = '1.0.0') {
  const bySystem = new Map();
  for (const systemId of KNOWN_SYSTEM_IDS) bySystem.set(systemId, []);
  for (const [domainId, owner] of Object.entries(DOMAIN_OWNERSHIP_V2)) {
    bySystem.get(owner).push(domainId);
  }
  return [...bySystem.entries()].map(([systemId, owns]) => ({
    systemId,
    contractVersion: 1,
    implementationVersion,
    owns: [...owns].sort(),
    reads: [],
    dependsOn: [],
    publishes: [],
    consumes: [],
    replayModes: {},
    deterministic: true,
    policyVersions: {},
  }));
}
