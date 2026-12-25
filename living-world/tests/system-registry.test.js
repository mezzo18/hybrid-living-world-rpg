// Suite B1 Contract Registry (Blueprint v1.4 §74.5): bootstrap manifest,
// topological order deterministik, collision/cycle, replay-policy gate,
// register vs registerIfSame, assertCanRead/Write, dan hash stabil.
import {
  createSystemRegistry,
  SystemRegistryError,
} from '../core/system-registry.js';
import {
  KNOWN_SYSTEM_IDS,
  DOMAIN_OWNERSHIP_V2,
  validateSystemManifest,
  createDefaultSystemManifests,
} from '../shared/contracts/system-manifest.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function manifest(over = {}) {
  return {
    systemId: 'world-core',
    contractVersion: 1,
    implementationVersion: '1.0.0',
    owns: [],
    reads: [],
    dependsOn: [],
    publishes: [],
    consumes: [],
    replayModes: {},
    deterministic: true,
    policyVersions: {},
    ...over,
  };
}

/** Tiga sistem fixture §74.5 dengan DAG linear world-core→character→psychology. */
function fixtureManifests() {
  return [
    manifest({ systemId: 'psychology-engine', owns: ['psychology.personality'], dependsOn: ['character-engine'], reads: ['character.needs'] }),
    manifest({ systemId: 'character-engine', owns: ['character.needs'], dependsOn: ['world-core'] }),
    manifest({ systemId: 'world-core', owns: ['world.time'] }),
  ];
}

function emptyRegistry(extra = {}) {
  return createSystemRegistry({ manifests: [], domainOwners: {}, ...extra });
}

function assertCode(fn, code) {
  const err = assertThrows(fn, code);
  assertEqual(err.code, code, 'kode error harus persis ' + code);
  assert(err instanceof SystemRegistryError, 'harus SystemRegistryError, dapat: ' + err);
  return err;
}

export function getSystemRegistryTests() {
  return [
    {
      name: 'B1 §74.5 fixture DAG: urutan topologi deterministik world-core→character→psychology-engine',
      run() {
        const reg = createSystemRegistry({ manifests: fixtureManifests(), domainOwners: {} });
        assertDeepEqual(reg.resolveExecutionOrder(), ['world-core', 'character-engine', 'psychology-engine']);
        const reversed = createSystemRegistry({ manifests: [...fixtureManifests()].reverse(), domainOwners: {} });
        assertDeepEqual(reversed.resolveExecutionOrder(), reg.resolveExecutionOrder(),
          'urutan tidak bergantung urutan registrasi');
      },
    },
    {
      name: 'B1 §74.2 Kahn ready-queue code-point: dua sistem independen terurut systemId menaik',
      run() {
        const reg = emptyRegistry();
        reg.register(manifest({ systemId: 'society-engine' }));
        reg.register(manifest({ systemId: 'ecology-engine' }));
        reg.register(manifest({ systemId: 'action-system', dependsOn: ['society-engine', 'ecology-engine'] }));
        assertDeepEqual(reg.resolveExecutionOrder(), ['ecology-engine', 'society-engine', 'action-system']);
        assertDeepEqual(reg.resolveExecutionOrder(['action-system', 'ecology-engine']), ['ecology-engine', 'action-system'],
          'subset order tetap deterministik');
      },
    },
    {
      name: 'B1 §74.5 ownership collision: dua pemilik character.needs → OWNERSHIP_COLLISION',
      run() {
        const reg = emptyRegistry();
        reg.register(manifest({ systemId: 'character-engine', owns: ['character.needs'] }));
        assertCode(
          () => reg.register(manifest({ systemId: 'memory-engine', owns: ['character.needs'] })),
          'OWNERSHIP_COLLISION',
        );
        // Deklarasi domainOwners resmi juga menabrak pemilik lain.
        const reg2 = createSystemRegistry({ manifests: [] });
        assertCode(
          () => reg2.register(manifest({ systemId: 'memory-engine', owns: ['character.needs'] })),
          'OWNERSHIP_COLLISION',
        );
      },
    },
    {
      name: 'B1 §74.5 cycle A→B→A: validateDependencyGraph cycle deterministik, resolve melempar SYSTEM_DEPENDENCY_CYCLE',
      run() {
        const reg = emptyRegistry();
        reg.register(manifest({ systemId: 'world-core', dependsOn: ['character-engine'] }));
        reg.register(manifest({ systemId: 'character-engine', dependsOn: ['world-core'] }));
        const graph = reg.validateDependencyGraph();
        assertEqual(graph.valid, false);
        assertDeepEqual(graph.cycle, ['character-engine', 'world-core', 'character-engine'],
          'cycle DFS mulai node terkecil, neighbor lexical');
        assertCode(() => reg.resolveExecutionOrder(), 'SYSTEM_DEPENDENCY_CYCLE');
      },
    },
    {
      name: 'B1 §74.5 missing replay mode untuk event terpublikasi → bootstrap gagal EVENT_REPLAY_POLICY_MISSING',
      run() {
        const bad = manifest({ publishes: ['WORLD_TICKED'], replayModes: {} });
        const check = validateSystemManifest(bad);
        assert(!check.valid);
        assert(check.errors.some(e => e.code === 'EVENT_REPLAY_POLICY_MISSING'));
        assertCode(() => emptyRegistry().register(bad), 'EVENT_REPLAY_POLICY_MISSING');
        const good = manifest({ publishes: ['WORLD_TICKED'], replayModes: { WORLD_TICKED: 'state-reducer' } });
        assert(validateSystemManifest(good).valid, 'dengan replay mode manifest sah');
      },
    },
    {
      name: 'B1 §74.5 register duplikat SELALU gagal; registerIfSame identik idempotent, berbeda gagal',
      run() {
        const reg = emptyRegistry();
        const m = manifest({ systemId: 'world-core', owns: ['world.time'] });
        const first = reg.register(m);
        assertCode(() => reg.register(m), 'SYSTEM_DUPLICATE');
        const again = reg.registerIfSame({ ...m, owns: ['world.time'] });
        assertEqual(again.manifestHash, first.manifestHash, 'registerIfSame identik → hash sama');
        assertCode(
          () => reg.registerIfSame(manifest({ systemId: 'world-core', owns: ['world.locations'] })),
          'SYSTEM_DUPLICATE',
        );
      },
    },
    {
      name: 'B1 §74.1 validasi manifest tertutup: field asing, deterministic!=true, versi, duplikat, ID tak dikenal',
      run() {
        assert(!validateSystemManifest({ ...manifest(), liar: 1 }).valid, 'field asing ditolak');
        assert(!validateSystemManifest(manifest({ deterministic: false })).valid, 'deterministic wajib true');
        assert(!validateSystemManifest(manifest({ contractVersion: 0 })).valid, 'contractVersion >= 1');
        assert(!validateSystemManifest(manifest({ owns: ['a', 'a'] })).valid, 'duplikat ditolak');
        assert(!validateSystemManifest(manifest({ systemId: '' })).valid, 'systemId kosong ditolak');
        const unknown = validateSystemManifest(manifest({ systemId: 'bukan-sistem' }));
        assert(unknown.errors.some(e => e.code === 'SYSTEM_UNKNOWN'));
        const unknownDep = validateSystemManifest(manifest({ dependsOn: ['bukan-sistem'] }));
        assert(unknownDep.errors.some(e => e.code === 'SYSTEM_DEPENDENCY_UNKNOWN'));
        const badMode = validateSystemManifest(manifest({
          publishes: ['X'], replayModes: { X: 'magic' },
        }));
        assert(!badMode.valid, 'replay mode di luar daftar ditolak');
      },
    },
    {
      name: 'B1 §74.1 publishes di luar knownEventTypes → EVENT_PUBLISH_NOT_DECLARED',
      run() {
        const reg = createSystemRegistry({
          manifests: [], domainOwners: {}, knownEventTypes: ['WORLD_TICKED'],
        });
        assertCode(
          () => reg.register(manifest({ publishes: ['LAIN'], replayModes: { LAIN: 'state-reducer' } })),
          'EVENT_PUBLISH_NOT_DECLARED',
        );
        assert(reg.register(manifest({
          systemId: 'world-core', publishes: ['WORLD_TICKED'], replayModes: { WORLD_TICKED: 'state-reducer' },
        })).ok);
      },
    },
    {
      name: 'B1 §74.2 assertCanRead: deklarasi reads ditegakkan; sistem tak dikenal SYSTEM_UNKNOWN',
      run() {
        const reg = createSystemRegistry({ manifests: fixtureManifests(), domainOwners: {} });
        reg.assertCanRead('psychology-engine', 'character.needs'); // terdeklarasi pada fixture
        assertCode(() => reg.assertCanRead('psychology-engine', 'world.time'), 'SYSTEM_READ_NOT_DECLARED');
        assertCode(() => reg.assertCanRead('bukan-sistem', 'world.time'), 'SYSTEM_UNKNOWN');
      },
    },
    {
      name: 'B1 §74.5 assertCanWrite: bukan pemilik → SYSTEM_WRITE_NOT_OWNED; di luar declaredWriteSet → WRITE_SET_MISMATCH',
      run() {
        const reg = createSystemRegistry({ manifests: fixtureManifests(), domainOwners: {} });
        reg.assertCanWrite('character-engine', 'character.needs');
        assertCode(() => reg.assertCanWrite('psychology-engine', 'character.needs'), 'SYSTEM_WRITE_NOT_OWNED');
        assertCode(
          () => reg.assertCanWrite('character-engine', 'character.needs', { transactionId: 'tx-1', declaredWriteSet: [] }),
          'WRITE_SET_MISMATCH',
        );
        reg.assertCanWrite('character-engine', 'character.needs',
          { transactionId: 'tx-1', declaredWriteSet: ['character.needs'] });
      },
    },
    {
      name: 'B1 §74.2 getManifest clone terisolasi, null untuk tak dikenal; manifestHash registry stabil',
      run() {
        const reg = createSystemRegistry({ manifests: fixtureManifests(), domainOwners: {} });
        const clone = reg.getManifest('character-engine');
        clone.owns.push('economy.inventory');
        clone.deterministic = false;
        const again = reg.getManifest('character-engine');
        assertDeepEqual(again.owns, ['character.needs'], 'mutasi clone tidak memengaruhi registry');
        assertEqual(again.deterministic, true);
        assertEqual(reg.getManifest('bukan-sistem'), null);
        const reg2 = createSystemRegistry({ manifests: [...fixtureManifests()].reverse(), domainOwners: {} });
        assertEqual(reg2.getManifestHash(), reg.getManifestHash(), 'hash registry independen urutan registrasi');
        reg2.register(manifest({ systemId: 'memory-engine', implementationVersion: '2.0.0' }));
        assert(reg2.getManifestHash() !== reg.getManifestHash(), 'perubahan manifest mengubah hash');
      },
    },
    {
      name: 'B1 §74.4 bootstrap default: seluruh sistem dikenal terdaftar, tiap domain §74.4 tepat satu owner',
      run() {
        const reg = createSystemRegistry();
        for (const id of KNOWN_SYSTEM_IDS) {
          assert(reg.getManifest(id), 'sistem dikenal terdaftar: ' + id);
          assertEqual(reg.getManifest(id).deterministic, true);
        }
        assert(reg.validateDependencyGraph().valid, 'graph default valid (tanpa dependency)');
        const ownerCount = {};
        for (const id of reg.listSystemIds()) {
          for (const domain of reg.getManifest(id).owns) ownerCount[domain] = (ownerCount[domain] || 0) + 1;
        }
        for (const [domainId, owner] of Object.entries(DOMAIN_OWNERSHIP_V2)) {
          assertEqual(ownerCount[domainId], 1, 'tepat satu owner untuk ' + domainId);
          assert(reg.getManifest(owner).owns.includes(domainId), owner + ' meng-own ' + domainId);
        }
        assertDeepEqual(createDefaultSystemManifests().length, KNOWN_SYSTEM_IDS.length);
      },
    },
    {
      name: 'B1 §74.2 resolveExecutionOrder subset dengan ID tak dikenal → SYSTEM_UNKNOWN',
      run() {
        const reg = createSystemRegistry({ manifests: fixtureManifests(), domainOwners: {} });
        assertCode(() => reg.resolveExecutionOrder(['bukan-sistem']), 'SYSTEM_UNKNOWN');
        assertCode(() => reg.validateDependencyGraph(['bukan-sistem']), 'SYSTEM_UNKNOWN');
      },
    },
  ];
}
