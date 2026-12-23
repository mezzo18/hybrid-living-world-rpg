// M1.0 §8, §9, §10G–J — Integrasi World Core, Migration Foundation, Determinisme.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { validateWorldState } from '../core/state-validator.js';
import { computeHash } from '../shared/utilities/hash.js';
import { createCharacter } from '../character/character-factory.js';
import { migrateCharacter } from '../character/character-validator.js';
import { registerCharacter } from '../character/register-character.js';
import { stableStringify, canonicalClone } from '../shared/utilities/stable-stringify.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';
import { TEST_WORLD_RULES, minimalInput, validCharacter } from './character-fixtures.js';

const CTX = { worldId: 'living-village-01', tick: 2000 };

export function getCharacterIntegrationTests() {
  return [
    {
      name: 'integrasi: registerCharacter commit lewat transaksi — state, event CHARACTER_CREATED, revision; bus hanya setelah commit',
      run() {
        const m = new WorldManager({ worldId: 'living-village-01', seed: 5 });
        const published = [];
        m.bus.subscribe('CHARACTER_CREATED', ev => published.push(ev.id));
        const character = createCharacter(minimalInput(), CTX, TEST_WORLD_RULES);
        const res = registerCharacter(m, character, TEST_WORLD_RULES);
        assert(res.ok, 'registrasi harus sukses: ' + JSON.stringify(res.errors));
        assertEqual(m.revision, 1);
        assertDeepEqual(m.getState().characters, [character]);
        assertEqual(m.getState().eventLog.length, 1);
        assertEqual(m.getState().eventLog[0].type, 'CHARACTER_CREATED');
        assertDeepEqual(m.getState().eventLog[0].payload, { characterId: 'char_000777' });
        assertDeepEqual(published, ['evt_000001']);
      },
    },
    {
      name: 'integrasi: duplikat ID di dunia ditolak sebelum transaksi — hash & eventLog utuh',
      run() {
        const m = new WorldManager({ worldId: 'living-village-01', seed: 5 });
        const character = createCharacter(minimalInput(), CTX, TEST_WORLD_RULES);
        registerCharacter(m, character, TEST_WORLD_RULES);
        const before = m.hash();
        const err = assertThrows(() => registerCharacter(m, character, TEST_WORLD_RULES), 'CHARACTER');
        assert(err.errors.some(e => e.code === 'CHARACTER_ID_INVALID'), JSON.stringify(err.errors));
        assertEqual(m.hash(), before);
        assertEqual(m.getState().characters.length, 1);
        assertEqual(m.getState().eventLog.length, 1);
      },
    },
    {
      name: 'integrasi: karakter tidak valid / worldId asing ditolak terstruktur tanpa perubahan state',
      run() {
        const m = new WorldManager({ worldId: 'living-village-01', seed: 5 });
        const before = m.hash();
        const bad = validCharacter(); bad.biological.speciesId = 'dragon';
        const err = assertThrows(() => registerCharacter(m, bad, TEST_WORLD_RULES));
        assert(err.errors.some(e => e.path.includes('speciesId')), JSON.stringify(err.errors));
        const alien = validCharacter(); alien.identity.worldId = 'dunia-lain';
        const err2 = assertThrows(() => registerCharacter(m, alien, TEST_WORLD_RULES));
        assert(err2.errors.some(e => e.code === 'CHARACTER_WORLD_MISMATCH'), JSON.stringify(err2.errors));
        assertEqual(m.hash(), before);
        assertDeepEqual(m.getState().characters, []);
      },
    },
    {
      name: 'integrasi: snapshot/restore mempertahankan karakter persis (hash sama), lanjutkan simulasi tetap deterministik',
      run() {
        const a = new WorldManager({ worldId: 'living-village-01', seed: 77 });
        registerCharacter(a, createCharacter(minimalInput(), CTX, TEST_WORLD_RULES), TEST_WORLD_RULES);
        a.advanceMinutes(60);
        const snap = JSON.parse(JSON.stringify(a.snapshot()));
        const b = WorldManager.restore(snap);
        assertDeepEqual(b.getState(), a.getState());
        assertEqual(b.hash(), a.hash());
        a.advanceDays(1); b.advanceDays(1);
        assertEqual(a.hash(), b.hash());
        assertEqual(b.getState().characters[0].identity.name, 'Sari');
      },
    },
    {
      name: 'integrasi: karakter deceased tetap terdaftar & tersimpan sebagai data historis (tidak terhapus otomatis)',
      run() {
        const m = new WorldManager({ worldId: 'living-village-01', seed: 5 });
        const c = validCharacter(); c.lifecycle.status = 'deceased';
        const res = registerCharacter(m, c, TEST_WORLD_RULES);
        assert(res.ok, JSON.stringify(res.errors));
        assertEqual(m.getState().characters.length, 1);
        assertEqual(m.getState().characters[0].lifecycle.status, 'deceased');
      },
    },
    {
      name: 'replay jujur: event CHARACTER_CREATED → REPLAY_UNSUPPORTED oleh registry default M0.1.2',
      run() {
        const m = new WorldManager({ worldId: 'living-village-01', seed: 5 });
        m.advanceMinutes(60);
        const snap = JSON.parse(JSON.stringify(m.snapshot()));
        const res = registerCharacter(m, createCharacter(minimalInput(), CTX, TEST_WORLD_RULES), TEST_WORLD_RULES);
        assert(res.ok);
        const replay = replayEvents(snap, [res.event]);
        assert(!replay.ok);
        assertEqual(replay.firstFailure.code, 'REPLAY_UNSUPPORTED');
        assertEqual(replay.applied, 0);
      },
    },
    {
      name: 'migration foundation: migrateCharacter v1 = clone valid independen; versi tak dikenal & schemaVersion hilang ditolak',
      run() {
        const c = validCharacter();
        const migrated = migrateCharacter(c);
        assertDeepEqual(migrated, c);
        migrated.identity.name = 'Berubah';
        assertEqual(c.identity.name, 'Bima', 'hasil migrasi harus clone independen');
        const future = validCharacter(); future.metadata.schemaVersion = 99;
        const err = assertThrows(() => migrateCharacter(future));
        assert(err.errors.some(e => e.code === 'CHARACTER_SCHEMA_VERSION_UNSUPPORTED'), JSON.stringify(err.errors));
        const noVersion = validCharacter(); delete noVersion.metadata.schemaVersion;
        const err2 = assertThrows(() => migrateCharacter(noVersion));
        assert(err2.errors.some(e => e.code === 'CHARACTER_FIELD_MISSING'), JSON.stringify(err2.errors));
        assertEqual(stableStringify(migrateCharacter(validCharacter())), stableStringify(validCharacter()), 'migrasi deterministik');
      },
    },
    {
      name: 'determinisme ujung-ke-ujung: dua dunia segar + factory/register identik → hash & karakter identik',
      run() {
        const runOnce = () => {
          const m = new WorldManager({ worldId: 'living-village-01', seed: 314 });
          const character = createCharacter(minimalInput(), CTX, TEST_WORLD_RULES);
          const res = registerCharacter(m, character, TEST_WORLD_RULES);
          assert(res.ok);
          m.advanceHours(3);
          return { hash: m.hash(), state: m.getState() };
        };
        const a = runOnce(); const b = runOnce();
        assertEqual(a.hash, b.hash);
        assertEqual(stableStringify(a.state), stableStringify(b.state));
        const cloned = canonicalClone(a.state.characters[0]);
        assertDeepEqual(cloned, a.state.characters[0]);
      },
    },
    {
      name: 'Addendum §8: validateWorldState — characters [] valid; satu karakter valid diterima (default & ruleset eksplisit)',
      run() {
        const empty = new WorldManager({ seed: 5 });
        assertDeepEqual(validateWorldState(empty.getState()), []);
        const m = new WorldManager({ worldId: 'living-village-01', seed: 5, characterRules: TEST_WORLD_RULES });
        registerCharacter(m, createCharacter(minimalInput(), CTX, TEST_WORLD_RULES), TEST_WORLD_RULES);
        assertDeepEqual(validateWorldState(m.getState()), []);
        assertDeepEqual(validateWorldState(m.getState(), null, { characterRules: TEST_WORLD_RULES }), []);
      },
    },
    {
      name: 'Addendum §8: validateWorldState menolak karakter tanpa ID, ID duplikat, pelanggar schema, dan JSON-unsafe',
      run() {
        const m = new WorldManager({ worldId: 'living-village-01', seed: 5 });
        registerCharacter(m, createCharacter(minimalInput(), CTX, TEST_WORLD_RULES), TEST_WORLD_RULES);
        const base = m.getState();

        const noId = JSON.parse(JSON.stringify(base)); noId.characters[0].identity.id = '';
        let errs = validateWorldState(noId);
        assert(errs.some(e => e.includes('characters[0]') && e.includes('identity.id')), errs.join('; '));

        const dupe = JSON.parse(JSON.stringify(base)); dupe.characters.push(JSON.parse(JSON.stringify(dupe.characters[0])));
        errs = validateWorldState(dupe);
        assert(errs.some(e => e.includes('id duplikat')), errs.join('; '));

        const violating = JSON.parse(JSON.stringify(base)); delete violating.characters[0].biological.speciesId;
        errs = validateWorldState(violating);
        assert(errs.some(e => e.includes('characters[0]') && e.includes('FIELD_MISSING')), errs.join('; '));

        const unsafe = JSON.parse(JSON.stringify(base)); unsafe.characters[0].identity.origin = { when: new Date(0) };
        errs = validateWorldState(unsafe);
        assert(errs.some(e => e.includes('characters[0]')), errs.join('; '));
      },
    },
    {
      name: 'Addendum §4A: snapshot M0.1.0/M0.1.1/M0.1.2 (characters []) tetap dapat dipulihkan',
      run() {
        const m = new WorldManager({ seed: 42 });
        m.advanceMinutes(90);
        const expectedHash = m.hash();
        for (const legacyVersion of ['m0.1.0', 'm0.1.1', 'm0.1.2']) {
          const snap = JSON.parse(JSON.stringify(m.snapshot()));
          snap.engineVersion = legacyVersion;
          if (legacyVersion === 'm0.1.0') { delete snap.schemaVersion; delete snap.engineVersion; }
          const restored = WorldManager.restore(snap);
          assertEqual(restored.hash(), expectedHash, legacyVersion + ' harus kompatibel');
        }
      },
    },
    {
      name: 'Addendum §4B: snapshot M1 schema karakter tak dikenal & engineVersion tak dikenal ditolak; legacy datar nonkosong TIDAK auto-kompatibel',
      run() {
        const m = new WorldManager({ worldId: 'living-village-01', seed: 5 });
        registerCharacter(m, createCharacter(minimalInput(), CTX, TEST_WORLD_RULES), TEST_WORLD_RULES);

        const badSchema = JSON.parse(JSON.stringify(m.snapshot()));
        badSchema.state.characters[0].metadata.schemaVersion = 99;
        badSchema.stateHash = computeHash(badSchema.state);
        const err1 = assertThrows(() => WorldManager.restore(badSchema), 'SCHEMA_VERSION_UNSUPPORTED');
        assert(String(err1.message).includes('characters[0]'));

        const badEngine = JSON.parse(JSON.stringify(m.snapshot()));
        badEngine.engineVersion = 'm9.9.9';
        assertThrows(() => WorldManager.restore(badEngine), 'engineVersion tidak kompatibel');

        const empty = new WorldManager({ seed: 5 });
        const legacyFlat = JSON.parse(JSON.stringify(empty.snapshot()));
        legacyFlat.state.characters = [{ id: 'char_lama', name: 'Lama' }];
        legacyFlat.stateHash = computeHash(legacyFlat.state);
        assertThrows(() => WorldManager.restore(legacyFlat), 'characters[0]', 'bentuk legacy datar harus ditolak eksplisit, bukan dimigrasi diam-diam');
      },
    },
    {
      name: 'Addendum §4C: restore gagal tidak mengubah WorldManager aktif (atomik, tanpa state parsial)',
      run() {
        const host = new WorldManager({ worldId: 'living-village-01', seed: 11 });
        host.advanceMinutes(30);
        const beforeHash = host.hash();
        const beforeState = stableStringify(host.getState());
        const bad = JSON.parse(JSON.stringify(host.snapshot()));
        bad.engineVersion = 'm9.9.9';
        assertThrows(() => host.loadSnapshot(bad), 'engineVersion');
        assertEqual(host.hash(), beforeHash);
        assertEqual(stableStringify(host.getState()), beforeState);
      },
    },
  ];
}
