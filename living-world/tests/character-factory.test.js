// M1.0 §10 G,H,I — Factory, Repository Adapter, Serialization acceptance tests.
import { createCharacter, generateCharacterId } from '../character/character-factory.js';
import { CharacterRepository } from '../character/character-repository.js';
import { validateCharacter } from '../character/character-validator.js';
import { createMemoryDatabase } from '../persistence/database.js';
import { stableStringify, canonicalClone } from '../shared/utilities/stable-stringify.js';
import { computeHash } from '../shared/utilities/hash.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';
import { TEST_WORLD_RULES, minimalInput, validCharacter } from './character-fixtures.js';

const CTX = { worldId: 'living-village-01', tick: 2000 };

export function getCharacterFactoryTests() {
  return [
    {
      name: 'factory: input parsial wajib + konteks eksplisit → karakter valid lengkap dengan metadata teknis terdokumentasi',
      run() {
        const c = createCharacter(minimalInput(), CTX, TEST_WORLD_RULES);
        assert(validateCharacter(c, TEST_WORLD_RULES).valid, 'hasil factory harus valid');
        assertEqual(c.identity.worldId, 'living-village-01');
        assertEqual(c.identity.identityVersion, 1);
        assertEqual(c.metadata.schemaVersion, 1);
        assertEqual(c.metadata.createdBy, 'character-factory');
        assertEqual(c.metadata.source, 'explicit-input');
        assertDeepEqual(c.metadata.tags, []);
        assertEqual(c.lifecycle.status, 'active');
        assertEqual(c.lifecycle.createdTick, 2000);
        assertEqual(c.lifecycle.lastUpdatedTick, 2000);
        assertDeepEqual(c.capabilities, []);
        assertDeepEqual(c.social, { factionIds: [], relationships: [], roles: [], reputations: [] });
        assertEqual(c.identity.name, 'Sari', 'konten karakter berasal dari input, bukan karangan factory');
      },
    },
    {
      name: 'factory tidak mengarang konten wajib: name/birthTick/species hilang → ditolak dengan error terstruktur',
      run() {
        const noName = minimalInput(); delete noName.identity.name;
        const err = assertThrows(() => createCharacter(noName, CTX, TEST_WORLD_RULES), 'CHARACTER');
        assert(err.errors.some(e => e.path === 'identity.name'), JSON.stringify(err.errors));
        const noSpecies = minimalInput(); delete noSpecies.biological.speciesId;
        const err2 = assertThrows(() => createCharacter(noSpecies, CTX, TEST_WORLD_RULES));
        assert(err2.errors.some(e => e.path === 'biological.speciesId'), JSON.stringify(err2.errors));
      },
    },
    {
      name: 'factory: worldContext.worldId wajib; mismatch dengan identity.worldId ditolak',
      run() {
        assertThrows(() => createCharacter(minimalInput(), {}, TEST_WORLD_RULES), 'worldContext.worldId');
        const input = minimalInput(); input.identity.worldId = 'dunia-lain';
        const err = assertThrows(() => createCharacter(input, CTX, TEST_WORLD_RULES));
        assert(err.errors.some(e => e.code === 'CHARACTER_WORLD_MISMATCH'), JSON.stringify(err.errors));
      },
    },
    {
      name: 'factory: ID dari seq eksplisit deterministik (char_000042), duplikat existingIds ditolak, tanpa seq & tanpa id ditolak',
      run() {
        assertEqual(generateCharacterId(42), 'char_000042');
        assertEqual(generateCharacterId(1), 'char_000001');
        const input = minimalInput(); delete input.identity.id;
        const made = createCharacter(input, { ...CTX, nextCharacterSeq: 42 }, TEST_WORLD_RULES);
        assertEqual(made.identity.id, 'char_000042');
        const input2 = minimalInput();
        const err = assertThrows(() => createCharacter(input2, { ...CTX, existingIds: ['char_000777'] }, TEST_WORLD_RULES));
        assert(err.errors.some(e => e.code === 'CHARACTER_ID_INVALID'), JSON.stringify(err.errors));
        const input3 = minimalInput(); delete input3.identity.id;
        assertThrows(() => createCharacter(input3, CTX, TEST_WORLD_RULES));
      },
    },
    {
      name: 'H: factory tidak memodifikasi input asli meski mengisi default teknis',
      run() {
        const input = minimalInput();
        const before = stableStringify(input);
        createCharacter(input, CTX, TEST_WORLD_RULES);
        assertEqual(stableStringify(input), before);
        assert(!('metadata' in input) && !('lifecycle' in input));
      },
    },
    {
      name: 'I: determinisme factory — input & konteks sama menghasilkan objek sama persis (hash sama), dua kali',
      run() {
        const a = createCharacter(minimalInput(), CTX, TEST_WORLD_RULES);
        const b = createCharacter(minimalInput(), CTX, TEST_WORLD_RULES);
        assertDeepEqual(a, b);
        assertEqual(computeHash(a), computeHash(b));
        const noIdInput = minimalInput(); delete noIdInput.identity.id;
        const c = createCharacter(noIdInput, { ...CTX, nextCharacterSeq: 9 }, TEST_WORLD_RULES);
        assertEqual(c.identity.id, 'char_000009');
      },
    },
    {
      name: 'repository: save → get → list identik; get tak dikenal null; delete bekerja sekali',
      async run() {
        const repo = new CharacterRepository(createMemoryDatabase(), TEST_WORLD_RULES);
        const c = validCharacter();
        const saved = await repo.saveCharacter(c);
        assertDeepEqual(saved, c);
        assertDeepEqual(await repo.getCharacter('living-village-01', 'char_000001'), c);
        assertEqual(await repo.getCharacter('living-village-01', 'tidak-ada'), null);
        const other = validCharacter(); other.identity.id = 'char_000002'; other.identity.name = 'Tono';
        await repo.saveCharacter(other);
        const list = await repo.listCharacters('living-village-01');
        assertDeepEqual(list.map(x => x.identity.id), ['char_000001', 'char_000002']);
        assertEqual(await repo.deleteCharacter('living-village-01', 'char_000001'), true);
        assertEqual(await repo.deleteCharacter('living-village-01', 'char_000001'), false);
        assertDeepEqual((await repo.listCharacters('living-village-01')).map(x => x.identity.id), ['char_000002']);
      },
    },
    {
      name: 'repository: ID sama di world berbeda boleh; di world sama ditolak tanpa menimpa',
      async run() {
        const repo = new CharacterRepository(createMemoryDatabase(), TEST_WORLD_RULES);
        const c = validCharacter();
        await repo.saveCharacter(c);
        const dupe = validCharacter(); dupe.identity.name = 'Peniru';
        const err = await (async () => { try { await repo.saveCharacter(dupe); return null; } catch (e) { return e; } })();
        assert(err && err.errors.some(e => e.code === 'CHARACTER_ID_INVALID'), 'duplikat harus ditolak: ' + String(err));
        const original = await repo.getCharacter('living-village-01', 'char_000001');
        assertEqual(original.identity.name, 'Bima', 'data asli tidak boleh tertimpa');
        const inOtherWorld = validCharacter(); inOtherWorld.identity.worldId = 'dunia-lain';
        await repo.saveCharacter(inOtherWorld);
        assertEqual((await repo.getCharacter('dunia-lain', 'char_000001')).identity.name, 'Bima');
        assertEqual((await repo.listCharacters('living-village-01')).length, 1);
      },
    },
    {
      name: 'repository: karakter tidak valid ditolak dan TIDAK meninggalkan data parsial',
      async run() {
        const repo = new CharacterRepository(createMemoryDatabase(), TEST_WORLD_RULES);
        const bad = validCharacter(); bad.biological.speciesId = 'dragon';
        let thrown = null;
        try { await repo.saveCharacter(bad); } catch (e) { thrown = e; }
        assert(thrown && thrown.errors.some(e => e.path.includes('speciesId')), String(thrown));
        assertEqual(await repo.getCharacter('living-village-01', 'char_000001'), null);
        assertDeepEqual(await repo.listCharacters('living-village-01'), []);
      },
    },
    {
      name: 'H: mutasi hasil get/save tidak mengubah penyimpanan internal repository',
      async run() {
        const repo = new CharacterRepository(createMemoryDatabase(), TEST_WORLD_RULES);
        const c = validCharacter();
        const saved = await repo.saveCharacter(c);
        saved.identity.name = 'Rusak';
        saved.biological.massKg = 999;
        c.identity.name = 'Juga Rusak';
        const fetched = await repo.getCharacter('living-village-01', 'char_000001');
        assertEqual(fetched.identity.name, 'Bima');
        assertEqual(fetched.biological.massKg, 64);
        fetched.social.factionIds.push('susupan');
        const again = await repo.getCharacter('living-village-01', 'char_000001');
        assertDeepEqual(again.social.factionIds, ['village-guard']);
      },
    },
    {
      name: 'G: serialisasi kanonik — urutan key tak mengubah hash, array berurutan, round-trip JSON identik',
      run() {
        const c = validCharacter();
        const shuffled = {
          metadata: c.metadata,
          lifecycle: c.lifecycle,
          social: c.social,
          capabilities: c.capabilities,
          psychology: c.psychology,
          biological: c.biological,
          identity: {
            identityVersion: c.identity.identityVersion,
            origin: { region: 'dataran', village: 'Sukamaju' },
            birthTick: c.identity.birthTick,
            name: c.identity.name,
            worldId: c.identity.worldId,
            id: c.identity.id,
          },
        };
        assertEqual(stableStringify(c), stableStringify(shuffled));
        assertEqual(computeHash(c), computeHash(shuffled));
        const roundTrip = canonicalClone(JSON.parse(JSON.stringify(c)));
        assertDeepEqual(roundTrip, c);
        assertDeepEqual(roundTrip.capabilities.map(x => x.capabilityId), ['strength', 'lockpicking'], 'urutan array dipertahankan');
        assertEqual(validateCharacter(roundTrip, TEST_WORLD_RULES).valid, true);
      },
    },
  ];
}
