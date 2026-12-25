// Suite B13 SnapshotEnvelopeV2 + Migration + Recovery (§90):
// hash ganda & konsistensi silang, future schema ditolak,
// round-trip exact, load gagal tak menyentuh manager aktif,
// migrasi murni v1→v2 tanpa mengubah sumber, journal dua slot
// (slot terverifikasi → pointer commit; kegagalan slot/pointer
// mempertahankan slot aktif sebelumnya; rollback re-point;
// concurrent save terserialisasi).
import { WorldManager } from '../core/world-manager.js';
import { generatePopulation } from '../character/character-simulation.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { computeHash } from '../shared/utilities/hash.js';
import {
  assertSupportedSnapshotSchema,
  createSnapshotEnvelopeV2,
  detectSnapshotSchemaVersion,
  envelopeFromManager,
  loadSnapshotEnvelopeV2,
  restoreEnvelopeIntoManager,
  validateSnapshotEnvelopeV2,
} from '../persistence/snapshot-envelope.js';
import {
  DEFAULT_MIGRATION_REGISTRY,
  createMigrationRegistry,
  migrateSnapshot,
} from '../persistence/migration-registry.js';
import { createTwoSlotJournal } from '../persistence/recovery.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function managerAt(worldId, seed) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 2);
  w.advanceMinutes(30);
  return w;
}
function refixEnvelopeHash(envelope) {
  const { envelopeHash, ...body } = envelope;
  return { ...body, envelopeHash: computeHash(body) };
}

export function getSnapshotEnvelopeTests() {
  return [
    {
      name: 'B13 §90.1 envelope V2: field & hash konsisten (eventSeq+1=nextEventSeq, revision, tick)',
      run() {
        const w = managerAt('b13-env-basic', 2901);
        const envelope = createSnapshotEnvelopeV2(w.snapshot());
        assertEqual(envelope.schemaVersion, 2);
        assertEqual(envelope.hashAlgorithmVersion, 'cyrb53-v1');
        assertEqual(envelope.eventSeq + 1, w.getState().nextEventSeq);
        assertEqual(envelope.revision, w.getState().revision);
        assertEqual(envelope.savedAtTick, 30);
        assertEqual(envelope.stateHash, w.snapshot().stateHash);
        assertEqual(validateSnapshotEnvelopeV2(envelope).valid, true,
          validateSnapshotEnvelopeV2(envelope).errors.map(e => e.path).join(','));
        assertEqual(detectSnapshotSchemaVersion(envelope), 2);
        assertEqual(detectSnapshotSchemaVersion(w.snapshot()), 1);
      },
    },
    {
      name: 'B13 §90.1 state dirusak → STATE_HASH_MISMATCH; field envelope dirusak → tidak valid',
      run() {
        const w = managerAt('b13-env-corrupt', 2902);
        const envelope = createSnapshotEnvelopeV2(w.snapshot());
        const tamperedState = canonicalClone(envelope);
        tamperedState.state.characters[0].identity.name = 'Diretas';
        const checkState = validateSnapshotEnvelopeV2(tamperedState);
        assertEqual(checkState.valid, false);
        assert(checkState.errors.some(e => e.path.endsWith('.stateHash')), 'stateHash mismatch terdeteksi');
        const tamperedField = { ...canonicalClone(envelope), savedAtTick: 31 };
        assertEqual(validateSnapshotEnvelopeV2(tamperedField).valid, false, 'envelopeHash menutup savedAtTick');
        const refixed = refixEnvelopeHash(tamperedField);
        const checkRefixed = validateSnapshotEnvelopeV2(refixed);
        assertEqual(checkRefixed.valid, false, 'hash diperbaiki pun konsistensi tick menolak');
        assert(checkRefixed.errors.some(e => e.path.endsWith('.savedAtTick')));
      },
    },
    {
      name: 'B13 §90.1 eventSeq/revision salah & rngState rusak ditolak',
      run() {
        const w = managerAt('b13-env-crosscheck', 2903);
        const envelope = createSnapshotEnvelopeV2(w.snapshot());
        const badSeq = refixEnvelopeHash({ ...canonicalClone(envelope), eventSeq: envelope.eventSeq + 5 });
        assert(validateSnapshotEnvelopeV2(badSeq).errors.some(e => e.path.endsWith('.eventSeq')));
        const badRev = refixEnvelopeHash({ ...canonicalClone(envelope), revision: envelope.revision + 1 });
        assert(validateSnapshotEnvelopeV2(badRev).errors.some(e => e.path.endsWith('.revision')));
        const badRng = canonicalClone(envelope);
        badRng.rngState = { seed: 'x', state: -1, calls: 0 };
        const refixedRng = refixEnvelopeHash(badRng);
        assertEqual(validateSnapshotEnvelopeV2(refixedRng).valid, false);
        assertThrows(() => loadSnapshotEnvelopeV2(refixedRng), 'ENVELOPE_INVALID');
      },
    },
    {
      name: 'B13 §90.1 schema masa depan & algoritma hash asing menolak load',
      run() {
        const w = managerAt('b13-env-future', 2904);
        const envelope = createSnapshotEnvelopeV2(w.snapshot());
        const future = refixEnvelopeHash({ ...canonicalClone(envelope), schemaVersion: 3 });
        assertEqual(validateSnapshotEnvelopeV2(future).valid, false);
        assertThrows(() => loadSnapshotEnvelopeV2(future), 'FUTURE_SCHEMA_VERSION');
        assertThrows(() => assertSupportedSnapshotSchema(future), 'FUTURE_SCHEMA_VERSION');
        const unknownAlgo = refixEnvelopeHash({ ...canonicalClone(envelope), hashAlgorithmVersion: 'cyrb99' });
        assertThrows(() => loadSnapshotEnvelopeV2(unknownAlgo), 'UNKNOWN_HASH_ALGORITHM');
      },
    },
    {
      name: 'B13 §90.2 round-trip exact: envelope → manager kandidat hash identik & lanjut deterministik; v1→V2→v1 envelope identik',
      run() {
        const w = managerAt('b13-env-roundtrip', 2905);
        const envelope = envelopeFromManager(w);
        const loaded = loadSnapshotEnvelopeV2(envelope);
        assertEqual(loaded.manager.hash(), w.hash());
        const reEnveloped = createSnapshotEnvelopeV2(loaded.manager.snapshot());
        assertDeepEqual(reEnveloped, envelope, 'envelope hasil round-trip identik');
        w.advanceMinutes(15);
        loaded.manager.advanceMinutes(15);
        assertEqual(loaded.manager.hash(), w.hash(), 'lanjutan deterministik identik');
      },
    },
    {
      name: 'B13 §90.2 load gagal tidak menyalin apa pun: restoreEnvelopeIntoManager korup → manager aktif hash utuh',
      run() {
        const source = managerAt('b13-env-source', 2906);
        const target = managerAt('b13-env-target', 2907);
        const hashBefore = target.hash();
        const corrupt = canonicalClone(envelopeFromManager(source));
        corrupt.state.characters[0].identity.name = 'Rusak';
        assertThrows(() => restoreEnvelopeIntoManager(target, corrupt));
        assertEqual(target.hash(), hashBefore);
        const good = envelopeFromManager(source);
        const restored = restoreEnvelopeIntoManager(target, good);
        assertEqual(restored.ok, true);
        assertEqual(target.hash(), source.hash());
      },
    },
    {
      name: 'B13 §90.3 migrasi v1→v2 murni: sumber tak berubah, report tercatat, idempoten di target, gap ditolak',
      run() {
        const w = managerAt('b13-env-migrate', 2908);
        const v1 = w.snapshot();
        const sourceJson = JSON.stringify(v1);
        const { snapshot: migrated, report } = migrateSnapshot(v1, 2);
        assertEqual(JSON.stringify(v1), sourceJson, 'snapshot sumber tidak dimutasi');
        assertEqual(validateSnapshotEnvelopeV2(migrated).valid, true);
        assertDeepEqual(report, [{ migrationId: 'snapshot-v1-to-v2', fromVersion: 1, toVersion: 2 }]);
        const again = migrateSnapshot(migrated, 2);
        assertEqual(again.report.length, 0);
        assertDeepEqual(again.snapshot, migrated);
        assertThrows(() => migrateSnapshot(v1, 3), 'MIGRATION_GAP');
        assertThrows(() => migrateSnapshot(migrated, 1), 'MIGRATION_UNSUPPORTED_DIRECTION');
        assertThrows(() => createMigrationRegistry([{
          migrationId: 'skip', fromVersion: 1, toVersion: 3, migrate: (s) => s,
        }]), 'MIGRATION_STEP_INVALID');
        assertEqual(DEFAULT_MIGRATION_REGISTRY.list().length, 1);
      },
    },
    {
      name: 'B13 §90.2 journal dua slot: simpan→pointer→muat; kegagalan tulis slot & pointer mempertahankan aktif sebelumnya',
      async run() {
        const store = new Map();
        const flags = { failSlotKey: null, failPointer: false };
        const adapter = {
          async get(key) {
            const value = store.get(key);
            return value === undefined ? null : JSON.parse(JSON.stringify(value));
          },
          async set(key, value) {
            if (flags.failSlotKey !== null && key === flags.failSlotKey) {
              throw new Error('simulasi putus tengah tulis');
            }
            if (flags.failPointer && key.endsWith(':activePointer')) {
              throw new Error('simulasi gagal tulis pointer');
            }
            store.set(key, JSON.parse(JSON.stringify(value)));
          },
        };
        const journal = createTwoSlotJournal(adapter);
        const w = managerAt('b13-journal-main', 2909);
        const env0 = envelopeFromManager(w);
        const saved0 = await journal.saveEnvelope('dunia_jurnal', env0);
        assertEqual(saved0.ok, true, JSON.stringify(saved0));
        assertEqual(saved0.generation, 0);
        const loaded0 = await journal.loadActiveEnvelope('dunia_jurnal');
        assertEqual(loaded0.ok, true);
        assertEqual(loaded0.envelope.envelopeHash, env0.envelopeHash);

        w.advanceMinutes(10);
        const env1 = envelopeFromManager(w);
        flags.failSlotKey = 'dunia_jurnal:slot:1';
        const interrupted = await journal.saveEnvelope('dunia_jurnal', env1);
        assertEqual(interrupted.ok, false);
        assertEqual(interrupted.reason, 'SLOT_WRITE_FAILED');
        flags.failSlotKey = null;
        const stillOld = await journal.loadActiveEnvelope('dunia_jurnal');
        assertEqual(stillOld.generation, 0, 'tulis slot terputus: pointer lama utuh');
        assertEqual(stillOld.envelope.envelopeHash, env0.envelopeHash);

        flags.failPointer = true;
        const pointerFailed = await journal.saveEnvelope('dunia_jurnal', env1);
        assertEqual(pointerFailed.reason, 'POINTER_WRITE_FAILED');
        flags.failPointer = false;
        const stillOld2 = await journal.loadActiveEnvelope('dunia_jurnal');
        assertEqual(stillOld2.generation, 0, 'gagal pointer: slot aktif sebelumnya tetap');

        const saved1 = await journal.saveEnvelope('dunia_jurnal', env1);
        assertEqual(saved1.ok, true);
        assertEqual(saved1.generation, 1);
        const loaded1 = await journal.loadActiveEnvelope('dunia_jurnal');
        assertEqual(loaded1.envelope.envelopeHash, env1.envelopeHash);
      },
    },
    {
      name: 'B13 §90.2 slot aktif korup → rollback re-point ke slot sebelumnya; concurrent save terserialisasi',
      async run() {
        const store = new Map();
        const adapter = {
          async get(key) {
            const value = store.get(key);
            return value === undefined ? null : JSON.parse(JSON.stringify(value));
          },
          async set(key, value) {
            store.set(key, JSON.parse(JSON.stringify(value)));
          },
        };
        const journal = createTwoSlotJournal(adapter);
        const w = managerAt('b13-journal-rollback', 2910);
        const env0 = envelopeFromManager(w);
        await journal.saveEnvelope('dunia_rollback', env0);
        w.advanceMinutes(5);
        const env1 = envelopeFromManager(w);
        await journal.saveEnvelope('dunia_rollback', env1);
        // Rusak slot aktif generasi 1 langsung di adapter.
        const corrupted = JSON.parse(JSON.stringify(store.get('dunia_rollback:slot:1')));
        corrupted.state.characters[0].identity.name = 'Korup';
        store.set('dunia_rollback:slot:1', corrupted);
        const corruptLoad = await journal.loadActiveEnvelope('dunia_rollback');
        assertEqual(corruptLoad.ok, false);
        assertEqual(corruptLoad.reason, 'ACTIVE_SLOT_CORRUPT');
        const rolled = await journal.rollbackToPreviousSlot('dunia_rollback');
        assertEqual(rolled.ok, true, JSON.stringify(rolled));
        assertEqual(rolled.generation, 0);
        const afterRollback = await journal.loadActiveEnvelope('dunia_rollback');
        assertEqual(afterRollback.envelope.envelopeHash, env0.envelopeHash);

        // Concurrent saves: antrian internal membuat generasi berurutan.
        const [a, b] = await Promise.all([
          journal.saveEnvelope('dunia_rollback', env1),
          journal.saveEnvelope('dunia_rollback', env0),
        ]);
        assertEqual(a.ok, true);
        assertEqual(b.ok, true);
        assert(a.generation !== b.generation, 'generasi concurrent berbeda');
        const finalLoad = await journal.loadActiveEnvelope('dunia_rollback');
        assertEqual(finalLoad.generation, Math.max(a.generation, b.generation));

        const recovered = await journal.recoverActiveManager('dunia_rollback');
        assertEqual(recovered.ok, true, JSON.stringify(recovered));
        assertEqual(typeof recovered.manager.hash(), 'string');
      },
    },
  ];
}
