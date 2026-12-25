// SystemReadView (koreksi audit Pegi Tahap A, §3.2E): lapis baca per sistem
// di atas snapshot state. read(domainId) MENEGAKKAN deklarasi manifest.reads
// (assertCanRead) dan mengembalikan clone beku dari irisan domain — tidak
// pernah referensi ke state aktif. domainAccessors memetakan domainId ke
// collection WorldState AKTUAL yang diverifikasi dari modul pemiliknya
// (bukan tebakan nama properti); domain tanpa accessor eksplisit ditolak
// (DOMAIN_ACCESSOR_MISSING) daripada diam-diam dipetakan keliru.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';

function codedError(code, message) {
  const err = new Error(code + ': ' + message);
  err.code = code;
  return err;
}

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Bekukan objek secara rekursif (clone yang dibekukan tidak dapat diubah handler). */
export function freezeDeep(value) {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freezeDeep(child);
    Object.freeze(value);
  }
  return value;
}

const list = (state, key) => (Array.isArray(state[key]) ? state[key] : []);

/**
 * Peta domainId (§74.4) -> extractor(state) ke collection aktual.
 * Koleksi opsional yang belum ada mengembalikan []/null secara eksplisit
 * mengikuti pola state optional B4–B13, bukan mengarang data.
 */
export const DEFAULT_DOMAIN_ACCESSORS = Object.freeze({
  'world.time': (s) => ({ currentTime: s.currentTime, nextEventSeq: s.nextEventSeq, revision: s.revision }),
  'world.locations': (s) => list(s, 'locations'),
  'world.mapMeta': (s) => s.mapMeta ?? null,
  'world.sessionMeta': (s) => s.sessionMeta ?? null,
  'character.identity': (s) => list(s, 'characters'),
  'character.biology': (s) => list(s, 'lifeStatesV2'),
  'character.lifecycle': (s) => list(s, 'characters'),
  'character.needs': (s) => ({ lifeStates: s.lifeStates ?? null, lifeStatesV2: s.lifeStatesV2 ?? null }),
  'character.activity': (s) => ({ lifeStates: s.lifeStates ?? null }),
  'psychology.personality': (s) => list(s, 'personalities'),
  'psychology.emotion': (s) => list(s, 'emotions'),
  'psychology.motivation': (s) => list(s, 'motivations'),
  'psychology.conflict': (s) => list(s, 'internalConflicts'),
  'knowledge.observations': (s) => list(s, 'observations'),
  'knowledge.beliefs': (s) => ({ beliefs: list(s, 'beliefs'), evidenceLinks: list(s, 'evidenceLinks') }),
  'knowledge.factsKnown': (s) => list(s, 'knowledgeFacts'),
  'memory.longTerm': (s) => list(s, 'memories'),
  'memory.working': (s) => list(s, 'workingMemories'),
  'memory.lifecycle': (s) => list(s, 'memoryLifecycle'),
  'ai.records': (s) => list(s, 'aiResponseRecords'),
  'cognition.goals': (s) => list(s, 'goals'),
  'cognition.plans': (s) => ({ plans: list(s, 'plans'), planSteps: list(s, 'planSteps') }),
  'cognition.decisions': (s) => list(s, 'decisionRecords'),
  'spatial.maps': (s) => list(s, 'maps'),
  'spatial.occupancy': (s) => list(s, 'occupancies'),
  'spatial.routes': (s) => ({ tileReservations: list(s, 'tileReservations'), movements: list(s, 'movements') }),
  'action.instances': (s) => list(s, 'actionInstances'),
  'action.reservations': (s) => list(s, 'actionReservations'),
  'action.outcomes': (s) => list(s, 'actionInstances'),
  'society.relationships': (s) => list(s, 'relationships'),
  'society.groups': (s) => ({ groups: list(s, 'groups'), groupDecisions: list(s, 'groupDecisions'), groupRoles: list(s, 'groupRoles'), groupVotes: list(s, 'groupVotes') }),
  'society.norms': (s) => list(s, 'norms'),
  'society.politics': (s) => ({ politicalClaims: list(s, 'politicalClaims'), politicalCrises: list(s, 'politicalCrises') }),
  'economy.accounts': (s) => list(s, 'ledgerAccounts'),
  'economy.ledger': (s) => list(s, 'ledgerTransactions'),
  'economy.inventory': (s) => ({ inventoryStacks: list(s, 'inventoryStacks'), inventoryReservations: list(s, 'inventoryReservations') }),
  'economy.jobs': (s) => list(s, 'jobs'),
  'economy.production': (s) => list(s, 'productions'),
  'economy.trade': (s) => list(s, 'tradeOffers'),
  'ecology.weather': (s) => list(s, 'weatherStates'),
  'ecology.resources': (s) => (Array.isArray(s.resourceNodes) ? s.resourceNodes : list(s, 'resources')),
  'ecology.habitats': (s) => s.habitats ?? null,
  'conflict.cases': (s) => ({ conflictCases: list(s, 'conflictCases'), crimeRecords: list(s, 'crimeRecords'), conflictParticipants: list(s, 'conflictParticipants'), conflictResolutions: list(s, 'conflictResolutions') }),
  'conflict.wars': (s) => list(s, 'wars'),
  'conflict.casualties': (s) => s.conflictCasualties ?? null,
  'quest.definitions': (s) => list(s, 'questDefinitions'),
  'quest.instances': (s) => list(s, 'questInstances'),
  'narrative.worldFlags': (s) => list(s, 'worldFlags'),
  'player.profile': (s) => s.playerProfiles ?? null,
  'player.inputState': (s) => list(s, 'playerIntentRecords'),
  'persistence.metadata': (s) => ({ worldId: s.worldId, rulesetVersion: s.rulesetVersion, revision: s.revision, seed: s.seed }),
  // Koreksi lanjutan Tahap G: accessor collection aktual tanpa domain §74.4
  // lama (lihat DOMAIN_OWNERSHIP_V2). 'world.events' read-only evidence —
  // tidak ada accessor tulis; TM menambahkan event ke eventLog.
  'world.events': (s) => list(s, 'eventLog'),
  'world.identity': (s) => ({ worldId: s.worldId, rulesetVersion: s.rulesetVersion, calendar: s.calendar ?? null, seed: s.seed ?? null }),
  'world.scheduler': (s) => ({ scheduledTasks: list(s, 'scheduledTasks'), schedulerMeta: s.schedulerMeta ?? null }),
  'narrative.texts': (s) => list(s, 'narrativeTexts'),
});

/**
 * Buat read view untuk satu sistem dari snapshot state (clone pemanggil;
 * view tidak pernah memegang referensi state aktif manager).
 * Kontrak: read(domainId) -> clone beku irisan domain.
 */
export function createSystemReadView({ systemId, state, registry, domainAccessors = null } = {}) {
  const fn = 'createSystemReadView';
  if (typeof systemId !== 'string' || systemId.trim().length === 0) {
    throw new TypeError(fn + ': systemId wajib string tidak kosong');
  }
  if (!registry || typeof registry.assertCanRead !== 'function' || typeof registry.getManifest !== 'function') {
    throw new TypeError(fn + ': registry wajib SystemRegistry');
  }
  if (!isPlainObject(state)) throw new TypeError(fn + ': state wajib objek snapshot');
  const manifest = registry.getManifest(systemId);
  if (!manifest) throw codedError('SYSTEM_UNKNOWN', 'sistem tidak terdaftar: ' + systemId);
  const accessors = domainAccessors || DEFAULT_DOMAIN_ACCESSORS;
  // Snapshot privat view: clone sekali agar accessor tidak pernah menyentuh
  // objek milik pemanggil/manager, dan hasilnya selalu clone baru per read.
  const snapshot = canonicalClone(state);

  const view = {
    systemId,
    /** Baca satu domain yang dideklarasikan manifest.reads; hasil clone beku. */
    read(domainId) {
      registry.assertCanRead(systemId, domainId);
      const accessor = accessors[domainId];
      if (typeof accessor !== 'function') {
        throw codedError('DOMAIN_ACCESSOR_MISSING',
          'tidak ada domainAccessor eksplisit untuk domain ' + domainId + ' (dilarang memetakan berdasarkan tebakan)');
      }
      const slice = accessor(canonicalClone(snapshot));
      return freezeDeep(canonicalClone(slice ?? null));
    },
    /** Seluruh domain yang dideklarasikan & memiliki accessor, sebagai objek beku. */
    readDeclared() {
      const out = {};
      for (const domainId of manifest.reads) {
        if (typeof accessors[domainId] === 'function') out[domainId] = view.read(domainId);
      }
      return freezeDeep(out);
    },
    /** Daftar domain yang boleh dibaca sistem ini (clone). */
    declaredReads() {
      return [...manifest.reads].sort();
    },
  };
  return Object.freeze(view);
}

/**
 * Koreksi lanjutan Tahap G §5: bangun SystemReadView langsung dari manager
 * produksi (registry-bound) dan kembalikan revision snapshot-nya untuk
 * optimistic concurrency check pada dispatchSystemCommand. Manager tanpa
 * registry (fixture tes terisolasi) DITOLAK eksplisit — layanan sistem baru
 * tidak boleh diam-diam jatuh ke pembacaan state penuh.
 * @returns {{view: Object, revision: number, tick: number}} beku
 */
export function createManagerReadView(manager, systemId) {
  const fn = 'createManagerReadView';
  if (!manager || typeof manager.getState !== 'function') {
    throw new TypeError(fn + ': manager wajib menyediakan getState()');
  }
  if (!manager.registry) {
    throw codedError('SYSTEM_REGISTRY_MISSING',
      fn + ': manager tanpa registry (fixture) tidak dapat membuat read view sistem baru');
  }
  const snapshot = manager.getState();
  const view = createSystemReadView({ systemId, state: snapshot, registry: manager.registry });
  return Object.freeze({
    view,
    revision: snapshot.revision,
    tick: snapshot.currentTime && Number.isSafeInteger(snapshot.currentTime.tick) ? snapshot.currentTime.tick : 0,
  });
}
