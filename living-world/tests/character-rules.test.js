// M1.0.1 — Ruleset Consistency Hardening acceptance tests.
// Satu sumber aturan per WorldManager: constructor -> TransactionManager ->
// registerCharacter -> snapshot restore, semuanya aturan yang sama.
import { WorldManager } from '../core/world-manager.js';
import { createCharacter } from '../character/character-factory.js';
import { validateCharacter } from '../character/character-validator.js';
import { registerCharacter } from '../character/register-character.js';
import { stableStringify } from '../shared/utilities/stable-stringify.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';
import { TEST_WORLD_RULES, minimalInput, validCharacter } from './character-fixtures.js';

const CTX = { worldId: 'living-village-01', tick: 2000 };

function rulesCanonical(rules) {
  return rules === null || rules === undefined ? null : stableStringify(rules);
}
function dragonCharacter() {
  const c = validCharacter();
  c.biological.speciesId = 'dragon'; // struktural valid, melanggar speciesIds TEST_WORLD_RULES
  return c;
}
function humanCharacter(id = 'char_000777') {
  return createCharacter(minimalInputWithId(id), CTX, TEST_WORLD_RULES);
}
function minimalInputWithId(id) {
  const input = minimalInput();
  input.identity.id = id;
  return input;
}

export function getCharacterRulesTests() {
  return [
    {
      name: '§4.1 manager dengan characterRules menerima karakter yang sesuai (register tanpa argumen rules tambahan)',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5, characterRules: TEST_WORLD_RULES });
        const res = registerCharacter(m, humanCharacter());
        assert(res.ok, JSON.stringify(res.errors));
        assertEqual(m.getState().characters.length, 1);
        assertEqual(rulesCanonical(m.characterRules), rulesCanonical(TEST_WORLD_RULES));
        assertEqual(rulesCanonical(m.transactions.characterRules), rulesCanonical(TEST_WORLD_RULES), 'TransactionManager memakai sumber aturan yang sama');
      },
    },
    {
      name: '§4.2 species yang tidak diizinkan ditolak registerCharacter (error terstruktur, state utuh)',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5, characterRules: TEST_WORLD_RULES });
        const before = m.hash();
        const err = assertThrows(() => registerCharacter(m, dragonCharacter()));
        assert(err.errors.some(e => e.code === 'CHARACTER_REFERENCE_INVALID' && e.path === 'biological.speciesId'), JSON.stringify(err.errors));
        assertEqual(m.hash(), before);
        assertDeepEqual(m.getState().characters, []);
      },
    },
    {
      name: '§4.3 transaksi berikutnya TIDAK dapat memasukkan karakter pelanggar ruleset lewat dispatch biasa',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5, characterRules: TEST_WORLD_RULES });
        const before = m.hash();
        const rejected = m.dispatchNew({ type: 'MANUAL_PUSH' }, draft => { draft.characters.push(dragonCharacter()); });
        assert(!rejected.ok, 'push manual karakter pelanggar harus gagal di state-validator transaksi');
        assert(rejected.errors.join(' ').includes('speciesId'), rejected.errors.join('; '));
        assertEqual(m.hash(), before);
        assertEqual(m.getState().eventLog.length, 0);
        const accepted = m.dispatchNew({ type: 'MANUAL_PUSH' }, draft => { draft.characters.push(humanCharacter('char_manual_1')); });
        assert(accepted.ok, 'push manual karakter yang sesuai ruleset harus sukses: ' + JSON.stringify(accepted.errors));
        assertEqual(m.getState().characters.length, 1);
      },
    },
    {
      name: '§4.4 registerCharacter menolak worldRules yang bertentangan dengan milik manager; yang setara kanonik (urutan key beda) diterima',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5, characterRules: TEST_WORLD_RULES });
        const before = m.hash();
        const conflicting = { ...TEST_WORLD_RULES, speciesIds: ['elf'] };
        const err = assertThrows(() => registerCharacter(m, humanCharacter(), conflicting));
        assert(err.errors.some(e => e.code === 'CHARACTER_INVALID' && e.path === 'worldRules'), JSON.stringify(err.errors));
        assertEqual(m.hash(), before);
        assertEqual(rulesCanonical(m.characterRules), rulesCanonical(TEST_WORLD_RULES), 'rules manager tidak boleh berubah');
        const shuffled = {};
        for (const k of Object.keys(TEST_WORLD_RULES).reverse()) shuffled[k] = TEST_WORLD_RULES[k];
        const res = registerCharacter(m, humanCharacter(), shuffled);
        assert(res.ok, 'rules setara kanonik harus diterima: ' + JSON.stringify(res.errors));
      },
    },
    {
      name: '§1 adopsi: manager tanpa rules mengadopsi rules dari registerCharacter yang sukses — dan menegakkannya setelahnya',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5 });
        assertEqual(m.characterRules, null);
        const res = registerCharacter(m, humanCharacter(), TEST_WORLD_RULES);
        assert(res.ok, JSON.stringify(res.errors));
        assertEqual(rulesCanonical(m.characterRules), rulesCanonical(TEST_WORLD_RULES));
        assertEqual(rulesCanonical(m.transactions.characterRules), rulesCanonical(TEST_WORLD_RULES));
        const rejected = m.dispatchNew({ type: 'MANUAL_PUSH' }, draft => { draft.characters.push(dragonCharacter()); });
        assert(!rejected.ok, 'setelah adopsi, transaksi pelanggar harus ditolak');
      },
    },
    {
      name: '§4.5 snapshot karakter valid pulih dengan ruleset yang sama; ruleset tidak ikut tersimpan di snapshot',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5, characterRules: TEST_WORLD_RULES });
        registerCharacter(m, humanCharacter());
        const snap = JSON.parse(JSON.stringify(m.snapshot()));
        assert(!('characterRules' in snap), 'snapshot tidak boleh memuat objek ruleset');
        assert(!JSON.stringify(snap).includes('speciesIds'), 'snapshot tidak boleh memuat isi ruleset');
        const restored = WorldManager.restore(snap, { characterRules: TEST_WORLD_RULES });
        assertEqual(restored.hash(), m.hash());
        assertEqual(rulesCanonical(restored.characterRules), rulesCanonical(TEST_WORLD_RULES));
        const continued = WorldManager.restoreAndContinue(JSON.parse(JSON.stringify(snap)), { characterRules: TEST_WORLD_RULES });
        assertEqual(continued.hash(), m.hash());
      },
    },
    {
      name: '§4.6 snapshot berisi karakter pelanggar ruleset DITOLAK saat restore dengan ruleset tersebut (checksum valid pun tidak menyelamatkannya)',
      run() {
        const source = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5 });
        const reg = registerCharacter(source, dragonCharacter()); // tanpa ruleset: struktural saja
        assert(reg.ok, JSON.stringify(reg.errors));
        const snap = JSON.parse(JSON.stringify(source.snapshot()));
        const err = assertThrows(() => WorldManager.restore(snap, { characterRules: TEST_WORLD_RULES }), 'speciesId');
        assert(String(err.message).includes('CHARACTER_REFERENCE_INVALID'), String(err.message));
      },
    },
    {
      name: '§4.7 restore TANPA ruleset hanya mengklaim validasi struktural (berhasil, characterRules null — tanpa klaim ruleset)',
      run() {
        const source = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5 });
        registerCharacter(source, dragonCharacter());
        const snap = JSON.parse(JSON.stringify(source.snapshot()));
        const restored = WorldManager.restore(snap); // tanpa characterRules
        assertEqual(restored.hash(), source.hash());
        assertEqual(restored.characterRules, null, 'tanpa ruleset eksplisit, tidak ada klaim validasi ruleset');
        assertEqual(restored.getState().characters[0].biological.speciesId, 'dragon');
      },
    },
    {
      name: '§4.8 loadSnapshot mempertahankan rules aktif; restore gagal & rules konflik tidak mengubah manager aktif',
      run() {
        const host = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 9, characterRules: TEST_WORLD_RULES });
        host.advanceMinutes(30);
        const source = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 3 });
        registerCharacter(source, humanCharacter('char_host_1'));
        const goodSnap = JSON.parse(JSON.stringify(source.snapshot()));
        host.loadSnapshot(goodSnap); // tanpa options -> rules host yang dipakai & dipertahankan
        assertEqual(rulesCanonical(host.characterRules), rulesCanonical(TEST_WORLD_RULES));
        assertEqual(host.getState().characters.length, 1);
        const afterGood = host.hash();

        const dragonSource = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 4 });
        registerCharacter(dragonSource, dragonCharacter());
        const dragonSnap = JSON.parse(JSON.stringify(dragonSource.snapshot()));
        assertThrows(() => host.loadSnapshot(dragonSnap), 'speciesId', 'restore pelanggar dengan rules host harus gagal');
        assertEqual(host.hash(), afterGood);
        assertEqual(rulesCanonical(host.characterRules), rulesCanonical(TEST_WORLD_RULES));

        const conflicting = { ...TEST_WORLD_RULES, speciesIds: ['elf'] };
        assertThrows(() => host.loadSnapshot(goodSnap, { characterRules: conflicting }), 'tidak konsisten');
        assertEqual(host.hash(), afterGood);
        assertEqual(rulesCanonical(host.characterRules), rulesCanonical(TEST_WORLD_RULES));
      },
    },
    {
      name: '§4.10 kebijakan capabilityScale M1.0.1: nilai negatif melanggar invariant schema universal; skala ber-min-negatif tidak valid',
      run() {
        const negative = validCharacter();
        negative.capabilities = [{ capabilityId: 'strength', category: 'physical', value: -1 }];
        const noRules = validateCharacter(negative);
        assert(!noRules.valid && noRules.errors.some(e => e.code === 'CHARACTER_VALUE_OUT_OF_RANGE' && e.path.includes('capabilities')), JSON.stringify(noRules.errors));
        const withRules = validateCharacter(JSON.parse(JSON.stringify(negative)), TEST_WORLD_RULES);
        assert(!withRules.valid);
        const badScale = validateCharacter(validCharacter(), { capabilityScale: { min: -5, max: 5 } });
        assert(!badScale.valid && badScale.errors.some(e => e.path.includes('worldRules.capabilityScale')), JSON.stringify(badScale.errors));
        const zero = validCharacter();
        zero.capabilities = [{ capabilityId: 'strength', category: 'physical', value: 0 }];
        assert(validateCharacter(zero, TEST_WORLD_RULES).valid, 'nilai 0 pada batas bawah harus valid');
        assertDeepEqual(validateCharacter(negative), validateCharacter(JSON.parse(JSON.stringify(negative))), 'hasil validasi konsisten & deterministik');
      },
    },
  ];
}
