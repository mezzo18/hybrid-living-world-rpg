// M1.0.2 — World Ruleset Adoption & Constructor Safety acceptance tests.
// §A constructor consistency, §B restore consistency,
// §C safe first-time adoption (karakter lama divalidasi sebelum adopsi).
import { WorldManager } from '../core/world-manager.js';
import { TransactionManager } from '../core/transaction-manager.js';
import { createCharacter } from '../character/character-factory.js';
import { registerCharacter } from '../character/register-character.js';
import { stableStringify } from '../shared/utilities/stable-stringify.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';
import { TEST_WORLD_RULES, minimalInput, validCharacter } from './character-fixtures.js';

const CTX = { worldId: 'living-village-01', tick: 2000 };

function canon(rules) {
  return rules === null || rules === undefined ? null : stableStringify(rules);
}
function shuffledRules() {
  const out = {};
  for (const k of Object.keys(TEST_WORLD_RULES).reverse()) out[k] = TEST_WORLD_RULES[k];
  return out;
}
function tmWithClock(rules = null) {
  const base = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5 });
  return new TransactionManager(base.clock, rules);
}
function humanCharacter(id = 'char_000777') {
  const input = minimalInput();
  input.identity.id = id;
  return createCharacter(input, CTX, TEST_WORLD_RULES);
}
function dragonCharacter() {
  const c = validCharacter();
  c.biological.speciesId = 'dragon';
  return c;
}
function capability999Character() {
  const c = validCharacter();
  c.capabilities = [{ capabilityId: 'strength', category: 'physical', value: 999 }];
  return c;
}
// Manager tanpa ruleset yang sudah berisi satu karakter lama (terdaftar
// secara struktural, sebelum ruleset apa pun diadopsi).
function managerWithSeededCharacter(character) {
  const m = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5 });
  const res = registerCharacter(m, character);
  assert(res.ok, 'registrasi struktural awal harus sukses: ' + JSON.stringify(res.errors));
  assertEqual(m.characterRules, null);
  return m;
}

export function getCharacterRulesHardeningTests() {
  return [
    {
      name: 'M1.0.2 §A1 TransactionManager tanpa rules + characterRules eksplisit → rules yang diberikan dipakai di manager DAN TM',
      run() {
        const tm = tmWithClock();
        const m = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5, transactionManager: tm, characterRules: TEST_WORLD_RULES });
        assertEqual(m.transactions, tm);
        assertEqual(canon(m.characterRules), canon(TEST_WORLD_RULES), 'characterRules eksplisit tidak boleh diabaikan');
        assertEqual(canon(tm.characterRules), canon(TEST_WORLD_RULES), 'TM harus memakai sumber aturan yang sama');
        const ok = registerCharacter(m, humanCharacter('char_a1'));
        assert(ok.ok, JSON.stringify(ok.errors));
        const rejected = m.dispatchNew({ type: 'MANUAL_PUSH' }, draft => { draft.characters.push(dragonCharacter()); });
        assert(!rejected.ok, 'TM hasil injeksi ruleset harus menegakkan aturan pada transaksi berikutnya');
      },
    },
    {
      name: 'M1.0.2 §A2 TransactionManager + ruleset identik (urutan key beda) → constructor berhasil',
      run() {
        const tm = tmWithClock(TEST_WORLD_RULES);
        const m = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5, transactionManager: tm, characterRules: shuffledRules() });
        assertEqual(m.transactions, tm);
        assertEqual(canon(m.characterRules), canon(TEST_WORLD_RULES));
        assertEqual(canon(tm.characterRules), canon(TEST_WORLD_RULES));
      },
    },
    {
      name: 'M1.0.2 §A3 TransactionManager + ruleset berbeda → constructor menolak pembuatan manager',
      run() {
        const tm = tmWithClock(TEST_WORLD_RULES);
        const conflicting = { ...TEST_WORLD_RULES, speciesIds: ['elf'] };
        assertThrows(
          () => new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5, transactionManager: tm, characterRules: conflicting }),
          'tidak konsisten',
          'konflik ruleset constructor harus ditolak',
        );
        assertEqual(canon(tm.characterRules), canon(TEST_WORLD_RULES), 'TM pemanggil tidak boleh diubah oleh upaya konstruksi yang gagal');
      },
    },
    {
      name: 'M1.0.2 §A4 tanpa characterRules → manager mewarisi ruleset TransactionManager',
      run() {
        const tm = tmWithClock(TEST_WORLD_RULES);
        const m = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5, transactionManager: tm });
        assertEqual(canon(m.characterRules), canon(TEST_WORLD_RULES));
        assertEqual(canon(m.transactions.characterRules), canon(TEST_WORLD_RULES));
      },
    },
    {
      name: 'M1.0.2 §A5 invariant: WorldManager.characterRules selalu setara kanonik dengan transactions.characterRules',
      run() {
        const plain = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5 });
        assertEqual(plain.characterRules, null);
        assertEqual(plain.transactions.characterRules, null);
        const withRules = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5, characterRules: TEST_WORLD_RULES });
        assertEqual(canon(withRules.characterRules), canon(withRules.transactions.characterRules));
        const tm = tmWithClock(TEST_WORLD_RULES);
        const inherited = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5, transactionManager: tm });
        assertEqual(canon(inherited.characterRules), canon(inherited.transactions.characterRules));
      },
    },
    {
      name: 'M1.0.2 §B1 restore dengan TM tanpa rules + characterRules eksplisit tetap memakai rules tersebut (manager & TM hasil restore)',
      run() {
        const source = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5, characterRules: TEST_WORLD_RULES });
        assert(registerCharacter(source, humanCharacter('char_b1')).ok);
        const snap = JSON.parse(JSON.stringify(source.snapshot()));
        const tm = tmWithClock();
        const restored = WorldManager.restore(snap, { transactionManager: tm, characterRules: TEST_WORLD_RULES });
        assertEqual(restored.hash(), source.hash());
        assertEqual(restored.transactions, tm);
        assertEqual(canon(restored.characterRules), canon(TEST_WORLD_RULES), 'rules eksplisit dipakai hasil restore');
        assertEqual(canon(tm.characterRules), canon(TEST_WORLD_RULES), 'TM hasil restore memakai aturan yang sama');
        const continued = WorldManager.restoreAndContinue(JSON.parse(JSON.stringify(snap)), { transactionManager: tmWithClock(), characterRules: TEST_WORLD_RULES });
        assertEqual(continued.hash(), source.hash());
        assertEqual(canon(continued.characterRules), canon(continued.transactions.characterRules));
      },
    },
    {
      name: 'M1.0.2 §B2 restore dengan TransactionManager + ruleset bertentangan ditolak sebelum manager dibuat',
      run() {
        const source = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5, characterRules: TEST_WORLD_RULES });
        assert(registerCharacter(source, humanCharacter('char_b2')).ok);
        const snap = JSON.parse(JSON.stringify(source.snapshot()));
        const tm = tmWithClock(TEST_WORLD_RULES);
        const conflicting = { ...TEST_WORLD_RULES, speciesIds: ['elf'] };
        assertThrows(
          () => WorldManager.restore(snap, { transactionManager: tm, characterRules: conflicting }),
          'tidak konsisten',
          'restore bertentangan harus ditolak',
        );
      },
    },
    {
      name: 'M1.0.2 §B3 restore berhasil menghasilkan manager dan TransactionManager dengan rules identik',
      run() {
        const source = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5, characterRules: TEST_WORLD_RULES });
        assert(registerCharacter(source, humanCharacter('char_b3')).ok);
        const snap = JSON.parse(JSON.stringify(source.snapshot()));
        const tm = tmWithClock(TEST_WORLD_RULES);
        const restored = WorldManager.restore(snap, { transactionManager: tm, characterRules: shuffledRules() });
        assertEqual(restored.hash(), source.hash());
        assertEqual(canon(restored.characterRules), canon(TEST_WORLD_RULES));
        assertEqual(canon(restored.transactions.characterRules), canon(TEST_WORLD_RULES));
        assertEqual(canon(restored.characterRules), canon(restored.transactions.characterRules), 'kedua sisi identik secara kanonik');
      },
    },
    {
      name: 'M1.0.2 §B4 restore/loadSnapshot yang gagal tidak mengubah manager aktif (state, rules, TM)',
      run() {
        const host = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 9, characterRules: TEST_WORLD_RULES });
        host.advanceMinutes(30);
        const source = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 3 });
        assert(registerCharacter(source, humanCharacter('char_b4')).ok);
        const goodSnap = JSON.parse(JSON.stringify(source.snapshot()));
        const beforeHash = host.hash();
        const hostTm = host.transactions;
        const foreignTm = tmWithClock({ ...TEST_WORLD_RULES, speciesIds: ['elf'] });
        assertThrows(
          () => host.loadSnapshot(goodSnap, { transactionManager: foreignTm }),
          'tidak konsisten',
          'loadSnapshot dengan TM ber-ruleset lain harus gagal sebelum state aktif berubah',
        );
        assertEqual(host.hash(), beforeHash);
        assertEqual(host.transactions, hostTm, 'TM aktif tidak boleh tertukar oleh restore yang gagal');
        assertEqual(canon(host.characterRules), canon(TEST_WORLD_RULES));
        assertEqual(host.getState().revision, 1);
      },
    },
    {
      name: 'M1.0.2 §C1 manager kosong dapat mengadopsi ruleset pada registrasi pertama',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5 });
        const res = registerCharacter(m, humanCharacter('char_c1'), TEST_WORLD_RULES);
        assert(res.ok, JSON.stringify(res.errors));
        assertEqual(canon(m.characterRules), canon(TEST_WORLD_RULES));
        assertEqual(canon(m.transactions.characterRules), canon(TEST_WORLD_RULES));
      },
    },
    {
      name: 'M1.0.2 §C2 manager dengan karakter lama yang memenuhi ruleset dapat mengadopsi ruleset',
      run() {
        const m = managerWithSeededCharacter(humanCharacter('char_lama_c2'));
        const res = registerCharacter(m, humanCharacter('char_baru_c2'), TEST_WORLD_RULES);
        assert(res.ok, JSON.stringify(res.errors));
        assertEqual(m.getState().characters.length, 2);
        assertEqual(canon(m.characterRules), canon(TEST_WORLD_RULES));
        assertEqual(canon(m.transactions.characterRules), canon(TEST_WORLD_RULES));
        const rejected = m.dispatchNew({ type: 'MANUAL_PUSH' }, draft => { draft.characters.push(dragonCharacter()); });
        assert(!rejected.ok, 'setelah adopsi aman, pelanggaran harus ditolak transaksi berikutnya');
      },
    },
    {
      name: 'M1.0.2 §C3 karakter lama yang melanggar species rules → adopsi ditolak; error menyebut ID + path karakter bermasalah',
      run() {
        const m = managerWithSeededCharacter(dragonCharacter());
        const err = assertThrows(
          () => registerCharacter(m, humanCharacter('char_c3'), TEST_WORLD_RULES),
          'char_000001',
          'adopsi harus ditolak dan pesan error menyebut ID karakter lama',
        );
        assert(err.errors.some(e => e.code === 'CHARACTER_REFERENCE_INVALID' && e.path === 'characters[0].biological.speciesId' && e.characterId === 'char_000001'),
          JSON.stringify(err.errors));
        assertEqual(m.characterRules, null, 'adopsi gagal tidak boleh mengubah rules manager');
      },
    },
    {
      name: 'M1.0.2 §C4 karakter lama yang melanggar capabilityScale → adopsi ditolak',
      run() {
        const m = managerWithSeededCharacter(capability999Character());
        const err = assertThrows(
          () => registerCharacter(m, humanCharacter('char_c4'), TEST_WORLD_RULES),
          'capabilities[0].value',
          'adopsi harus ditolak karena nilai kemampuan lama di luar skala',
        );
        assert(err.errors.some(e => e.code === 'CHARACTER_VALUE_OUT_OF_RANGE' && e.path === 'characters[0].capabilities[0].value' && e.characterId === 'char_000001'),
          JSON.stringify(err.errors));
        assertEqual(m.characterRules, null);
        assertEqual(m.transactions.characterRules, null);
      },
    },
    {
      name: 'M1.0.2 §C5 karakter lama dengan worldId tidak sesuai → adopsi ditolak',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5 });
        assert(registerCharacter(m, humanCharacter('char_lama_c5')).ok);
        // Simulasi state warisan: karakter ber-worldId asing yang sudah ada di
        // state sebelum adopsi. Jalur publik (register/restore) menolak worldId
        // asing sejak M1.0, jadi tes guard adopsi mensimulasikannya langsung
        // di _state — guard adopsi tetap wajib menolaknya (defense in depth).
        const foreign = validCharacter();
        foreign.identity.id = 'char_asing_c5';
        foreign.identity.worldId = 'dunia-lain';
        m._state.characters.push(JSON.parse(JSON.stringify(foreign)));
        const err = assertThrows(
          () => registerCharacter(m, humanCharacter('char_c5'), TEST_WORLD_RULES),
          'char_asing_c5',
          'adopsi harus ditolak karena worldId karakter lama tidak sesuai',
        );
        assert(err.errors.some(e => e.code === 'CHARACTER_WORLD_MISMATCH' && e.path === 'characters[1].identity.worldId' && e.characterId === 'char_asing_c5'),
          JSON.stringify(err.errors));
        assertEqual(m.characterRules, null);
      },
    },
    {
      name: 'M1.0.2 §C6 gagal adopsi tidak mengubah hash, revision, eventLog, karakter lama, atau rules (atomik, tanpa perbaikan diam-diam)',
      run() {
        const m = managerWithSeededCharacter(dragonCharacter());
        const beforeHash = m.hash();
        const beforeState = m.getState();
        assertThrows(() => registerCharacter(m, humanCharacter('char_c6'), TEST_WORLD_RULES), 'char_000001');
        assertEqual(m.hash(), beforeHash, 'hash tidak boleh berubah saat adopsi gagal');
        assertEqual(m.getState().revision, beforeState.revision);
        assertDeepEqual(m.getState().eventLog, beforeState.eventLog);
        assertDeepEqual(m.getState().characters, beforeState.characters, 'karakter lama tidak boleh diperbaiki/dihapus/diubah');
        assertEqual(m.getState().characters[0].biological.speciesId, 'dragon');
        assertEqual(m.characterRules, null);
        assertEqual(m.transactions.characterRules, null);
      },
    },
    {
      name: 'M1.0.2 §C7 tidak ada event CHARACTER_CREATED yang diterbitkan saat adopsi gagal',
      run() {
        const m = managerWithSeededCharacter(dragonCharacter());
        const published = [];
        m.bus.subscribe('*', event => { published.push(event); });
        const eventsBefore = m.getState().eventLog.length;
        assertThrows(() => registerCharacter(m, humanCharacter('char_c7'), TEST_WORLD_RULES), 'char_000001');
        assertEqual(published.length, 0, 'bus tidak boleh menerima event apa pun saat adopsi gagal');
        assertEqual(m.getState().eventLog.length, eventsBefore);
        assert(!m.getState().eventLog.some(e => e.type === 'CHARACTER_CREATED' && e.payload && e.payload.characterId === 'char_c7'),
          'tidak boleh ada CHARACTER_CREATED untuk kandidat yang gagal diadopsi');
      },
    },
    {
      name: 'M1.0.2 §C8 ruleset baru yang tidak valid sendiri → adopsi ditolak pada pemeriksaan pertama, state utuh',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 5 });
        const before = m.hash();
        const badRules = { capabilityScale: { min: -5, max: 5 } };
        const err = assertThrows(
          () => registerCharacter(m, humanCharacter('char_c8'), badRules),
          'worldRules.capabilityScale',
          'ruleset tidak valid harus ditolak sebelum adopsi',
        );
        assert(err.errors.some(e => e.code === 'CHARACTER_INVALID' && String(e.path).includes('worldRules.capabilityScale')), JSON.stringify(err.errors));
        assertEqual(m.hash(), before);
        assertEqual(m.characterRules, null);
        assertEqual(m.transactions.characterRules, null);
        assertEqual(m.getState().eventLog.length, 0);
      },
    },
  ];
}
