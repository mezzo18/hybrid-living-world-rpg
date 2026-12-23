// M1.0 §10 A–F — Character Schema & Validator acceptance tests.
import { validateCharacter } from '../character/character-validator.js';
import { stableStringify } from '../shared/utilities/stable-stringify.js';
import { assert, assertEqual } from './assert.js';
import { TEST_WORLD_RULES, validCharacter } from './character-fixtures.js';

function expectValid(character, rules) {
  const res = validateCharacter(character, rules);
  assert(res.valid, 'harus valid: ' + JSON.stringify(res.errors));
  return res;
}
function expectInvalid(character, rules, codePart, pathPart) {
  const res = validateCharacter(character, rules);
  assert(!res.valid, 'harus tidak valid');
  if (codePart) assert(res.errors.some(e => e.code.includes(codePart)), 'harus ada error ' + codePart + ': ' + JSON.stringify(res.errors));
  if (pathPart) assert(res.errors.some(e => e.path.includes(pathPart)), 'harus ada error @' + pathPart + ': ' + JSON.stringify(res.errors));
  return res;
}

export function getCharacterSchemaTests() {
  return [
    {
      name: 'A: karakter valid diterima (dengan & tanpa WorldRules)',
      run() {
        expectValid(validCharacter());
        expectValid(validCharacter(), TEST_WORLD_RULES);
      },
    },
    {
      name: 'A: field wajib hilang ditolak (name, speciesId, section lifecycle)',
      run() {
        const a = validCharacter(); delete a.identity.name;
        expectInvalid(a, null, 'CHARACTER_FIELD_MISSING', 'identity.name');
        const b = validCharacter(); delete b.biological.speciesId;
        expectInvalid(b, null, 'CHARACTER_FIELD_MISSING', 'biological.speciesId');
        const c = validCharacter(); delete c.lifecycle;
        expectInvalid(c, null, 'CHARACTER_FIELD_MISSING', 'lifecycle');
      },
    },
    {
      name: 'A: field opsional hilang SAH (heightMeters/massKg/health/temperament/daftar social)',
      run() {
        const c = validCharacter();
        delete c.biological.heightMeters; delete c.biological.massKg; delete c.biological.health;
        delete c.biological.physicalTraits; delete c.psychology.temperament;
        delete c.social.roles; delete c.social.reputations; delete c.social.relationships;
        expectValid(c, TEST_WORLD_RULES);
      },
    },
    {
      name: 'A: tipe salah ditolak tanpa koersi (massKg string, ageTicks float, capabilities bukan array)',
      run() {
        const a = validCharacter(); a.biological.massKg = '64';
        expectInvalid(a, null, 'CHARACTER_FIELD_TYPE_INVALID', 'biological.massKg');
        const b = validCharacter(); b.biological.ageTicks = 1.5;
        expectInvalid(b, null, 'CHARACTER_FIELD_TYPE_INVALID', 'biological.ageTicks');
        const c = validCharacter(); c.capabilities = {};
        expectInvalid(c, null, 'CHARACTER_FIELD_TYPE_INVALID', 'capabilities');
        const d = validCharacter(); d.identity.birthTick = '0';
        expectInvalid(d, null, 'CHARACTER_FIELD_TYPE_INVALID', 'birthTick');
      },
    },
    {
      name: 'A: field tambahan tak dikenal ditolak di semua level (kebijakan closed-schema)',
      run() {
        const a = validCharacter(); a.metadata.extraField = 'x';
        expectInvalid(a, null, 'CHARACTER_UNKNOWN_FIELD', 'metadata.extraField');
        const b = validCharacter(); b.identity.nickname = 'X';
        expectInvalid(b, null, 'CHARACTER_UNKNOWN_FIELD', 'identity.nickname');
        const c = validCharacter(); c.biological.mood = 'senang';
        expectInvalid(c, null, 'CHARACTER_UNKNOWN_FIELD', 'biological.mood');
        const d = validCharacter(); d.psychology.mood = 'marah';
        expectInvalid(d, null, 'CHARACTER_UNKNOWN_FIELD', 'psychology.mood');
      },
    },
    {
      name: 'A: schemaVersion tak dikenal ditolak (99 & 0); identityVersion tak dikenal ditolak',
      run() {
        const a = validCharacter(); a.metadata.schemaVersion = 99;
        expectInvalid(a, null, 'CHARACTER_SCHEMA_VERSION_UNSUPPORTED', 'metadata.schemaVersion');
        const b = validCharacter(); b.metadata.schemaVersion = 0;
        expectInvalid(b, null, 'CHARACTER_SCHEMA_VERSION_UNSUPPORTED');
        const c = validCharacter(); c.identity.identityVersion = 7;
        expectInvalid(c, null, 'CHARACTER_SCHEMA_VERSION_UNSUPPORTED', 'identity.identityVersion');
        const d = validCharacter(); d.metadata.schemaVersion = '1';
        expectInvalid(d, null, 'CHARACTER_FIELD_TYPE_INVALID', 'metadata.schemaVersion');
      },
    },
    {
      name: 'B: identity — id kosong/bukan string/ber-spasi tepi ditolak; nama kosong ditolak; birthTick negatif ditolak',
      run() {
        const a = validCharacter(); a.identity.id = '';
        expectInvalid(a, null, 'CHARACTER_ID_INVALID', 'identity.id');
        const b = validCharacter(); b.identity.id = 42;
        expectInvalid(b, null, 'CHARACTER_ID_INVALID');
        const c = validCharacter(); c.identity.id = ' char_1 ';
        expectInvalid(c, null, 'CHARACTER_ID_INVALID');
        const d = validCharacter(); d.identity.name = '   ';
        expectInvalid(d, null, 'CHARACTER_FIELD_TYPE_INVALID', 'identity.name');
        const e = validCharacter(); e.identity.birthTick = -1;
        expectInvalid(e, null, 'CHARACTER_VALUE_OUT_OF_RANGE', 'birthTick');
      },
    },
    {
      name: 'B: worldId tidak cocok dengan konteks ditolak (expectedWorldId); cocok diterima',
      run() {
        const c = validCharacter();
        const ok = validateCharacter(JSON.parse(JSON.stringify(c)), null, { expectedWorldId: 'living-village-01' });
        assert(ok.valid, 'worldId cocok harus valid: ' + JSON.stringify(ok.errors));
        const bad = validateCharacter(JSON.parse(JSON.stringify(c)), null, { expectedWorldId: 'dunia-lain' });
        assert(!bad.valid);
        assert(bad.errors.some(e => e.code === 'CHARACTER_WORLD_MISMATCH' && e.path === 'identity.worldId'), JSON.stringify(bad.errors));
      },
    },
    {
      name: 'C: biologis — negatif tak masuk akal, NaN, string numerik ditolak; batas mengikuti WorldRules',
      run() {
        const a = validCharacter(); a.biological.heightMeters = -1.7;
        expectInvalid(a, null, 'CHARACTER_VALUE_OUT_OF_RANGE', 'heightMeters');
        const b = validCharacter(); b.biological.massKg = NaN;
        expectInvalid(b, null, 'CHARACTER_FIELD_TYPE_INVALID');
        const c = validCharacter(); c.biological.ageTicks = Infinity;
        expectInvalid(c, null, 'CHARACTER_FIELD_TYPE_INVALID');
        const d = validCharacter(); d.biological.massKg = 600;
        expectInvalid(d, TEST_WORLD_RULES, 'CHARACTER_VALUE_OUT_OF_RANGE', 'massKg');
        expectValid(d, null); // tanpa ruleset: hanya sanity (>0), 600 kg lolos kebijakan eksplisit
        const e = validCharacter(); e.biological.health.current = 120;
        expectInvalid(e, null, 'CHARACTER_VALUE_OUT_OF_RANGE', 'health');
      },
    },
    {
      name: 'C: spesies di luar ruleset ditolak; spesies sembarang diterima bila ruleset tidak membatasi',
      run() {
        const a = validCharacter(); a.biological.speciesId = 'dragon';
        expectInvalid(a, TEST_WORLD_RULES, 'CHARACTER_REFERENCE_INVALID', 'speciesId');
        expectValid(a, null);
        const b = validCharacter(); b.biological.speciesId = 'elf';
        expectValid(b, TEST_WORLD_RULES);
      },
    },
    {
      name: 'D: psikologi — tipe salah ditolak; trait tak dikenal ditangani ruleset; kondisi emosi sesaat bukan personality',
      run() {
        const a = validCharacter(); a.psychology.personality.traits = 'cautious';
        expectInvalid(a, null, 'CHARACTER_FIELD_TYPE_INVALID', 'traits');
        const b = validCharacter(); b.psychology.personality.traits = [{ traitId: 'sadistic', intensity: 0.5 }];
        expectInvalid(b, TEST_WORLD_RULES, 'CHARACTER_REFERENCE_INVALID', 'traitId');
        expectValid(b, null);
        const c = validCharacter(); c.psychology.personality.traits = [{ traitId: 'cautious', intensity: 'tinggi' }];
        expectInvalid(c, null, 'CHARACTER_FIELD_TYPE_INVALID', 'intensity');
        const d = validCharacter(); d.psychology.personality.traits = [{ traitId: 'cautious', intensity: 5 }];
        expectInvalid(d, TEST_WORLD_RULES, 'CHARACTER_VALUE_OUT_OF_RANGE', 'intensity');
      },
    },
    {
      name: 'E: capabilities — skala mengikuti ruleset; di luar skala ditolak; duplikat identifier ditolak; kategori asing ditolak',
      run() {
        expectValid(validCharacter(), TEST_WORLD_RULES);
        const a = validCharacter(); a.capabilities = [{ capabilityId: 'strength', category: 'physical', value: 101 }];
        expectInvalid(a, TEST_WORLD_RULES, 'CHARACTER_VALUE_OUT_OF_RANGE', 'value');
        expectValid(a, null); // tanpa skala ruleset: finite >= 0
        const b = validCharacter();
        b.capabilities.push({ capabilityId: 'strength', category: 'physical', value: 10 });
        expectInvalid(b, TEST_WORLD_RULES, 'CHARACTER_DUPLICATE_VALUE', 'capabilities');
        const c = validCharacter(); c.capabilities = [{ capabilityId: 'strength', category: 'magic', value: 1 }];
        expectInvalid(c, TEST_WORLD_RULES, 'CHARACTER_REFERENCE_INVALID', 'category');
        const d = validCharacter(); d.capabilities = [{ capabilityId: 'teleport', category: 'physical', value: 1 }];
        expectInvalid(d, TEST_WORLD_RULES, 'CHARACTER_REFERENCE_INVALID', 'capabilityId');
      },
    },
    {
      name: 'F: social — referensi valid diterima; tak dikenal ditolak bila dapat diverifikasi; self-reference ditolak',
      run() {
        const c = validCharacter();
        const known = ['char_000001', 'char_000002'];
        const ok = validateCharacter(JSON.parse(JSON.stringify(c)), null, { knownCharacterIds: known });
        assert(ok.valid, JSON.stringify(ok.errors));
        const withRel = validCharacter();
        withRel.social.relationships = [{ characterId: 'char_000002', kind: 'friend' }];
        assert(validateCharacter(JSON.parse(JSON.stringify(withRel)), null, { knownCharacterIds: known }).valid);
        const unknown = validateCharacter(JSON.parse(JSON.stringify(withRel)), null, { knownCharacterIds: ['char_000001'] });
        assert(!unknown.valid && unknown.errors.some(e => e.code === 'CHARACTER_REFERENCE_INVALID'), JSON.stringify(unknown.errors));
        const selfRef = validCharacter();
        selfRef.social.relationships = [{ characterId: 'char_000001' }];
        expectInvalid(selfRef, null, 'CHARACTER_REFERENCE_INVALID', 'relationships');
        const badFaction = validateCharacter(JSON.parse(JSON.stringify(c)), null, { knownFactionIds: ['lain'] });
        assert(!badFaction.valid && badFaction.errors.some(e => e.path.includes('factionIds')), JSON.stringify(badFaction.errors));
      },
    },
    {
      name: 'F: lifecycle — status tak dikenal ditolak; lastUpdated < created ditolak; deceased tetap valid sebagai data historis',
      run() {
        const a = validCharacter(); a.lifecycle.status = 'hantu';
        expectInvalid(a, null, 'CHARACTER_REFERENCE_INVALID', 'lifecycle.status');
        const b = validCharacter(); b.lifecycle.lastUpdatedTick = 99;
        expectInvalid(b, null, 'CHARACTER_VALUE_OUT_OF_RANGE', 'lastUpdatedTick');
        const c = validCharacter(); c.lifecycle.status = 'deceased';
        expectValid(c, TEST_WORLD_RULES);
        assertEqual(c.lifecycle.status, 'deceased');
      },
    },
    {
      name: 'H: validator tidak memodifikasi input (kasus valid maupun tidak valid)',
      run() {
        const good = validCharacter();
        const beforeGood = stableStringify(good);
        validateCharacter(good, TEST_WORLD_RULES);
        assertEqual(stableStringify(good), beforeGood);
        const bad = validCharacter(); bad.biological.massKg = 'berat';
        const beforeBad = stableStringify(bad);
        validateCharacter(bad, TEST_WORLD_RULES);
        assertEqual(stableStringify(bad), beforeBad);
      },
    },
    {
      name: 'Gerbang canonical: getter tidak dipanggil, class instance & Date di origin ditolak sebagai tidak valid',
      run() {
        let getterCalls = 0;
        const evil = validCharacter();
        Object.defineProperty(evil.biological, 'massKg', { enumerable: true, get() { getterCalls++; return 64; } });
        const res = validateCharacter(evil);
        assert(!res.valid);
        assertEqual(getterCalls, 0, 'getter tidak boleh pernah dipanggil validator');
        const withDate = validCharacter(); withDate.identity.origin = { lahir: new Date(0) };
        expectInvalid(withDate, null, 'CHARACTER_FIELD_TYPE_INVALID');
        class Foo { constructor() { this.x = 1; } }
        const withClass = validCharacter(); withClass.identity.origin = new Foo();
        expectInvalid(withClass, null, 'CHARACTER_FIELD_TYPE_INVALID');
      },
    },
    {
      name: 'Ruleset tidak valid ditolak sebagai error validator (bukan diam-diam diabaikan)',
      run() {
        const res = validateCharacter(validCharacter(), { speciesIds: 'bukan-array' });
        assert(!res.valid);
        assert(res.errors.some(e => e.path.includes('worldRules.speciesIds')), JSON.stringify(res.errors));
        const res2 = validateCharacter(validCharacter(), { capabilityScale: { min: 10, max: 1 } });
        assert(!res2.valid && res2.errors.some(e => e.path.includes('capabilityScale')), JSON.stringify(res2.errors));
      },
    },
  ];
}
