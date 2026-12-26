// Suite Tahap G ronde 2 — transaction boundary (pekerjaan B & C):
// B: otoritas tulis membatasi perubahan state AKTUAL (diff koleksi draft
//    di TransactionManager), bukan hanya metadata deklarasi. Mutator yang
//    menyentuh domain di luar writeDomains ditolak atomik
//    (WRITE_DOMAIN_VIOLATION) tanpa commit/event/revision/RNG berubah.
// C: TransactionContext immutable mendalam — handler tidak dapat
//    memperluas declaredWriteSet/writeAuthorities/policyVersions/
//    causeEventIds/emptyWriteDomains lewat struktur bersarang; salinan
//    otoritatif privat closure tidak terpengaruh.
import { WorldManager } from '../core/world-manager.js';
import { createSystemRegistry } from '../core/system-registry.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createTransactionContext, publicTransactionContext } from '../core/transaction-context.js';
import { computeHash } from '../shared/utilities/hash.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { createAccountId } from '../economy/ledger.js';
import { generatePopulation } from '../character/character-simulation.js';
import { migrateCharacterLifeState } from '../character/life-state-migration.js';
import { createActionInstance, applyActionInstanceCreatedToDraft } from '../action/action-instance.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function manifest(over = {}) {
  return {
    systemId: 'world-core', contractVersion: 1, implementationVersion: '1.0.0',
    owns: [], reads: [], dependsOn: [], publishes: [], consumes: [],
    replayModes: {}, deterministic: true, policyVersions: {}, ...over,
  };
}

function registry() {
  return createSystemRegistry({
    domainOwners: {},
    manifests: [
      manifest({
        systemId: 'world-core', owns: ['world.time', 'world.locations'], reads: ['world.time'],
        publishes: ['TIME_ADVANCED'], replayModes: { TIME_ADVANCED: 'state-reducer' },
      }),
      manifest({ systemId: 'economy-engine', owns: ['economy.accounts'], reads: ['economy.accounts'] }),
      manifest({ systemId: 'character-engine', owns: ['character.needs', 'character.identity'], reads: ['character.needs'] }),
      manifest({ systemId: 'world-orchestrator' }),
    ],
  });
}

function stateHash(manager) {
  return computeHash(manager.getState());
}

function validAccount() {
  return {
    accountId: createAccountId('characters:char-1', 'coin', 'personal'),
    ownerRef: 'characters:char-1',
    currencyId: 'coin',
    accountType: 'personal',
    balanceMinor: 0,
    status: 'active',
  };
}

function economyCommand(mutator, overrides = {}) {
  return {
    systemId: 'economy-engine',
    reads: ['economy.accounts'],
    writes: ['economy.accounts'],
    event: {
      type: 'ECONOMY_BOUNDARY_TEST',
      payload: { note: 'uji batas domain aktual' },
      effects: [{ system: 'economy-engine', description: 'uji Tahap G ronde 2' }],
    },
    mutator,
    ...overrides,
  };
}

function reorderCommand(characterId, ageTicksAfter, mutator, writes, eventType = 'LIFECYCLE_ADVANCED') {
  return {
    systemId: 'character-engine',
    reads: ['character.identity'],
    writes,
    event: {
      type: eventType,
      payload: { characterId, ageTicksAfter },
      effects: [{ system: 'character-engine', description: 'uji koreksi R3-B1 deteksi reorder' }],
    },
    mutator,
  };
}

function snapshotOf(m) {
  return {
    hash: stateHash(m),
    revision: m.getState().revision,
    eventLog: m.getState().eventLog.length,
    rng: canonicalClone(m.rng.getState()),
  };
}

function assertRejectedAtomic(m, result, snap) {
  assertEqual(result.ok, false, JSON.stringify(result.errors || result.errorDetails));
  assert((result.errorDetails || []).some(d => d.code === 'WRITE_DOMAIN_VIOLATION'), JSON.stringify(result.errorDetails));
  assertEqual(stateHash(m), snap.hash, 'state/hash tidak berubah setelah ditolak');
  assertEqual(m.getState().revision, snap.revision, 'revision tidak berubah');
  assertEqual(m.getState().eventLog.length, snap.eventLog, 'event log tidak berubah');
  assertDeepEqual(m.rng.getState(), snap.rng, 'RNG ter-rollback');
}

function assertReorderViolation(result) {
  assert(
    (result.errorDetails || []).some(d => String(d.message || '').includes('urutan koleksi characters berubah')),
    'pesan reorder wajib ada: ' + JSON.stringify(result.errorDetails),
  );
}

function planContext(over = {}) {
  return {
    transactionId: 'tx-g2-boundary',
    actorSystemId: 'world-orchestrator',
    commandId: 'boundaryPlan',
    correlationId: 'corr-g2',
    idempotencyKey: 'idem-g2',
    declaredWriteSet: ['world.time', 'character.needs'],
    writeAuthorities: { 'world.time': 'world-core', 'character.needs': 'character-engine' },
    expectedRevision: 0,
    rulesetHash: 'rules-v1',
    policyVersions: {},
    causeEventIds: [],
    ...over,
  };
}

export function getTransactionBoundaryTests() {
  return [
    {
      name: 'Tahap G2-B1: mutator economy menyentuh world.time di luar writes → WRITE_DOMAIN_VIOLATION',
      run() {
        const m = new WorldManager({ worldId: 'g2-boundary', seed: 301, registry: registry() });
        const result = dispatchSystemCommand(m, economyCommand(draft => {
          draft.ledgerAccounts = [...(draft.ledgerAccounts ?? []), validAccount()];
          draft.currentTime = { ...draft.currentTime, tick: draft.currentTime.tick + 999 };
        }));
        assertEqual(result.ok, false, 'transaksi lintas domain harus ditolak: ' + JSON.stringify(result.errors));
        assert((result.errorDetails || []).some(d => d.code === 'WRITE_DOMAIN_VIOLATION'), JSON.stringify(result.errorDetails));
        assert(result.errors.some(e => e.includes('currentTime')), result.errors.join(' | '));
      },
    },
    {
      name: 'Tahap G2-B2: penolakan domain aktual atomik — state/hash/eventLog/revision/RNG identik sebelum transaksi',
      run() {
        const m = new WorldManager({ worldId: 'g2-boundary', seed: 302, registry: registry() });
        const okFirst = dispatchSystemCommand(m, economyCommand(draft => {
          draft.ledgerAccounts = [...(draft.ledgerAccounts ?? []), validAccount()];
        }));
        assertEqual(okFirst.ok, true, JSON.stringify(okFirst.errors));
        const hashBefore = stateHash(m);
        const logBefore = m.getState().eventLog.length;
        const revBefore = m.getState().revision;
        const rngBefore = canonicalClone(m.rng.getState());
        const bad = dispatchSystemCommand(m, economyCommand(draft => {
          draft.currentTime = { ...draft.currentTime, tick: draft.currentTime.tick + 5 };
          m.rng.nextFloat(); // konsumsi RNG di dalam mutator harus ikut rollback
        }));
        assertEqual(bad.ok, false);
        assertEqual(stateHash(m), hashBefore, 'state identik — tanpa partial commit');
        assertEqual(m.getState().eventLog.length, logBefore, 'tidak ada event baru');
        assertEqual(m.getState().revision, revBefore, 'revision tidak bertambah');
        assertDeepEqual(m.rng.getState(), rngBefore, 'RNG kembali ke checkpoint sebelum transaksi');
      },
    },
    {
      name: 'Tahap G2-B3: mutator hanya mengubah economy.accounts → transaksi berhasil commit',
      run() {
        const m = new WorldManager({ worldId: 'g2-boundary', seed: 303, registry: registry() });
        const result = dispatchSystemCommand(m, economyCommand(draft => {
          draft.ledgerAccounts = [...(draft.ledgerAccounts ?? []), validAccount()];
        }));
        assertEqual(result.ok, true, JSON.stringify(result.errors));
        assertEqual(m.getState().ledgerAccounts.length, 1);
        assertEqual(m.getState().ledgerAccounts[0].ownerRef, 'characters:char-1');
      },
    },
    {
      name: 'Tahap G2-B4a: koordinator multi-domain resmi — patch hanya pada domain terdeklarasi berhasil',
      run() {
        const reg = registry();
        const m = new WorldManager({ worldId: 'g2-boundary', seed: 304, registry: reg });
        const state = m.getState();
        const to = m.clock.advance(state.currentTime, 30);
        const event = {
          id: 'g2-time-1',
          worldId: state.worldId,
          type: 'TIME_ADVANCED',
          timestamp: to,
          cause: { type: 'SYSTEM', eventIds: [] },
          targetIds: [],
          payload: { minutes: 30, fromTime: canonicalClone(state.currentTime), toTime: canonicalClone(to) },
          effects: [{ system: 'world-core', description: 'uji plan multi-domain' }],
        };
        const result = m.dispatchPlan({
          context: planContext(),
          eventDrafts: [event],
          patches: [
            { domainId: 'world.time', writerSystemId: 'world-core', apply: draft => { draft.currentTime = canonicalClone(to); } },
            { domainId: 'character.needs', writerSystemId: 'character-engine', apply: draft => { draft.lifeStates = []; } },
          ],
        }, reg);
        assertEqual(result.ok, true, JSON.stringify(result.errors || result.errorDetails));
        assertEqual(m.getState().currentTime.tick, 30);
        assertDeepEqual(m.getState().lifeStates, []);
        assertEqual(m.getState().revision, 1, 'satu plan = tepat satu revision');
      },
    },
    {
      name: 'Tahap G2-B4b: patch koordinator menyentuh koleksi di luar declaredWriteSet (characters) → ditolak atomik',
      run() {
        const reg = registry();
        const m = new WorldManager({ worldId: 'g2-boundary', seed: 305, registry: reg });
        const state = m.getState();
        const to = m.clock.advance(state.currentTime, 30);
        const hashBefore = stateHash(m);
        const event = {
          id: 'g2-time-2',
          worldId: state.worldId,
          type: 'TIME_ADVANCED',
          timestamp: to,
          cause: { type: 'SYSTEM', eventIds: [] },
          targetIds: [],
          payload: { minutes: 30, fromTime: canonicalClone(state.currentTime), toTime: canonicalClone(to) },
          effects: [{ system: 'world-core', description: 'uji plan lintas domain' }],
        };
        const result = m.dispatchPlan({
          context: planContext({ transactionId: 'tx-g2-boundary-2', idempotencyKey: 'idem-g2-2' }),
          eventDrafts: [event],
          patches: [
            { domainId: 'world.time', writerSystemId: 'world-core', apply: draft => { draft.currentTime = canonicalClone(to); } },
            {
              domainId: 'character.needs', writerSystemId: 'character-engine',
              apply: draft => {
                draft.lifeStates = [];
                // characters dimiliki character.identity — TIDAK dideklarasikan pada plan ini.
                draft.characters = [{ identity: { id: 'char-hantu' } }];
              },
            },
          ],
        }, reg);
        assertEqual(result.ok, false, 'patch yang menyentuh domain tak terdeklarasi harus ditolak');
        const codes = (result.errorDetails || []).map(d => d.code).join(',');
        assert(codes.includes('WRITE_DOMAIN_VIOLATION'), codes + ' :: ' + JSON.stringify(result.errors));
        assertEqual(stateHash(m), hashBefore, 'plan gagal = state identik, tanpa commit parsial');
        assertEqual(m.getState().revision, 0);
      },
    },
    {
      name: 'Tahap G2-C1: TransactionContext beku mendalam — semua struktur bersarang Object.isFrozen',
      run() {
        const ctx = createTransactionContext({
          transactionId: 'tx-g2-c1', actorSystemId: 'world-orchestrator', commandId: 'cmd-c1',
          correlationId: 'corr-c1', idempotencyKey: 'idem-c1',
          declaredWriteSet: ['economy.accounts'],
          writeAuthorities: { 'economy.accounts': 'economy-engine' },
          expectedRevision: 0, rulesetHash: 'rules-v1',
          policyVersions: { economyPolicy: 'v1' },
          causeEventIds: ['evt-1'],
        }, { registry: registry() });
        assert(Object.isFrozen(ctx), 'konteks terluar beku');
        assert(Object.isFrozen(ctx.declaredWriteSet), 'declaredWriteSet beku');
        assert(Object.isFrozen(ctx.writeAuthorities), 'writeAuthorities beku');
        assert(Object.isFrozen(ctx.emptyWriteDomains), 'emptyWriteDomains beku');
        assert(Object.isFrozen(ctx.policyVersions), 'policyVersions beku');
        assert(Object.isFrozen(ctx.causeEventIds), 'causeEventIds beku');
      },
    },
    {
      name: 'Tahap G2-C2: handler mencoba memperluas otoritas lewat mutasi bersarang — sumber internal tidak berubah & write tetap dibatasi',
      run() {
        const ctx = createTransactionContext({
          transactionId: 'tx-g2-c2', actorSystemId: 'world-orchestrator', commandId: 'cmd-c2',
          correlationId: 'corr-c2', idempotencyKey: 'idem-c2',
          declaredWriteSet: ['economy.accounts'],
          writeAuthorities: { 'economy.accounts': 'economy-engine' },
          expectedRevision: 0, rulesetHash: 'rules-v1',
          policyVersions: { economyPolicy: 'v1' },
          causeEventIds: ['evt-1'],
        }, { registry: registry() });
        const attempts = [
          () => { ctx.declaredWriteSet.push('world.time'); },
          () => { ctx.declaredWriteSet[0] = 'world.time'; },
          () => { ctx.writeAuthorities['world.time'] = 'economy-engine'; },
          () => { ctx.writeAuthorities['economy.accounts'] = 'world-core'; },
          () => { ctx.emptyWriteDomains.push('world.time'); },
          () => { ctx.policyVersions.economyPolicy = 'HACKED'; },
          () => { ctx.policyVersions.injected = 'v99'; },
          () => { ctx.causeEventIds.push('evt-palsu'); },
          () => { ctx.actorSystemId = 'economy-engine'; },
        ];
        for (const attempt of attempts) { try { attempt(); } catch { /* beku dalam strict mode: TypeError diharapkan */ } }
        const pub = publicTransactionContext(ctx);
        assertDeepEqual(pub.declaredWriteSet, ['economy.accounts'], 'declaredWriteSet internal utuh');
        assertDeepEqual(pub.writeAuthorities, { 'economy.accounts': 'economy-engine' }, 'writeAuthorities internal utuh');
        assertDeepEqual(pub.emptyWriteDomains, [], 'emptyWriteDomains internal utuh');
        assertDeepEqual(pub.policyVersions, { economyPolicy: 'v1' }, 'policyVersions internal utuh');
        assertDeepEqual(pub.causeEventIds, ['evt-1'], 'causeEventIds internal utuh');
        assertEqual(pub.actorSystemId, 'world-orchestrator');
        // Otoritas tidak melebar: menulis domain di luar deklarasi asli tetap ditolak closure write().
        assertThrows(() => ctx.write('world.time', () => {}), 'SYSTEM_WRITE_NOT_OWNED');
        // Transaksi sah tetap berjalan: patch pada domain yang memang dideklarasikan diterima.
        assertEqual(ctx.write('economy.accounts', () => {}), 1);
        assertEqual(ctx.collectedPatches().length, 1);
      },
    },
    {
      name: 'Tahap G2-B6: authority lifecycle tidak dapat mengubah identity dalam koleksi characters bersama',
      run() {
        const m = new WorldManager({ worldId: 'g2-shared-character', seed: 307 });
        assert(generatePopulation(m, 1).ok, 'fixture karakter harus terbentuk');
        const before = m.getState();
        const characterId = before.characters[0].identity.id;
        const originalName = before.characters[0].identity.name;
        const hashBefore = stateHash(m);
        const revisionBefore = before.revision;
        const eventLogBefore = before.eventLog.length;
        const rngBefore = canonicalClone(m.rng.getState());
        const result = dispatchSystemCommand(m, {
          systemId: 'character-engine',
          reads: ['character.identity'],
          event: {
            type: 'LIFECYCLE_ADVANCED',
            payload: { characterId, ageTicksAfter: before.characters[0].identity.birthTick + 1 },
            effects: [{ system: 'character-engine', description: 'uji isolasi field identity/lifecycle' }],
          },
          mutator: draft => {
            draft.characters[0].identity.name = 'PWNED';
            m.rng.nextFloat();
          },
        });
        assertEqual(result.ok, false, 'field identity tidak boleh lolos hanya karena lifecycle berbagi koleksi');
        assert((result.errorDetails || []).some(d => d.code === 'WRITE_DOMAIN_VIOLATION'), JSON.stringify(result.errorDetails));
        assertEqual(m.getState().characters[0].identity.name, originalName);
        assertEqual(stateHash(m), hashBefore, 'rollback state lengkap');
        assertEqual(m.getState().revision, revisionBefore);
        assertEqual(m.getState().eventLog.length, eventLogBefore);
        assertDeepEqual(m.rng.getState(), rngBefore, 'RNG ikut rollback');
      },
    },
    {
      name: 'Tahap G2-B6d: penambahan karakter baru juga memerlukan otoritas semua field domain yang dibawanya',
      run() {
        const m = new WorldManager({ worldId: 'g2-shared-character-add', seed: 311 });
        const before = m.getState();
        const hashBefore = stateHash(m);
        const result = dispatchSystemCommand(m, {
          systemId: 'character-engine',
          reads: ['character.identity'],
          event: {
            type: 'LIFECYCLE_ADVANCED',
            payload: { characterId: 'npc_added', ageTicksAfter: 1 },
            effects: [{ system: 'character-engine', description: 'uji penambahan record lintas domain' }],
          },
          mutator: draft => {
            draft.characters.push({
              identity: { id: 'npc_added', name: 'New NPC' },
              biological: { ageTicks: 1 },
              lifecycle: { status: 'alive', lastUpdatedTick: 1 },
            });
          },
        });
        assertEqual(result.ok, false);
        assert((result.errorDetails || []).some(d => d.code === 'WRITE_DOMAIN_VIOLATION'), JSON.stringify(result.errorDetails));
        assertEqual(stateHash(m), hashBefore, 'record baru yang menyelundupkan field identity ditolak atomik');
      },
    },
    {
      name: 'Tahap G2-B6e: authority lifecycle tidak dapat mengubah urutan koleksi characters tanpa semua owner',
      run() {
        const m = new WorldManager({ worldId: 'g2-character-reorder', seed: 312 });
        assert(generatePopulation(m, 2).ok);
        const before = m.getState();
        const beforeIds = before.characters.map(c => c.identity.id);
        const hashBefore = stateHash(m);
        const result = dispatchSystemCommand(m, {
          systemId: 'character-engine',
          reads: ['character.identity'],
          event: {
            type: 'LIFECYCLE_ADVANCED',
            payload: { characterId: beforeIds[0], ageTicksAfter: before.characters[0].biological.ageTicks + 1 },
            effects: [{ system: 'character-engine', description: 'uji reorder lintas-owner' }],
          },
          mutator: draft => { draft.characters.reverse(); },
        });
        assertEqual(result.ok, false, 'reorder harus ditolak bila tidak semua owner berwenang');
        assert((result.errorDetails || []).some(d => d.code === 'WRITE_DOMAIN_VIOLATION'), JSON.stringify(result.errorDetails));
        assertDeepEqual(m.getState().characters.map(c => c.identity.id), beforeIds);
        assertEqual(stateHash(m), hashBefore, 'reorder ditolak atomik');
      },
    },
    {
      name: 'Tahap G2-B6b: authority biology tidak dapat mengubah needs di dalam lifeStatesV2 bersama',
      run() {
        const m = new WorldManager({ worldId: 'g2-shared-life', seed: 309 });
        assert(generatePopulation(m, 1).ok);
        const characterId = m.getState().characters[0].identity.id;
        assert(migrateCharacterLifeState(m, characterId).ok, 'fixture LifeStateV2 harus termigrasi');
        const before = m.getState();
        const hashBefore = stateHash(m);
        const hungerBefore = before.lifeStatesV2[0].needs.hunger.valueMilli;
        const result = dispatchSystemCommand(m, {
          systemId: 'character-engine',
          reads: ['character.identity'],
          event: {
            type: 'LIFECYCLE_ADVANCED',
            payload: { characterId, ageTicksAfter: before.characters[0].biological.ageTicks + 1 },
            effects: [{ system: 'character-engine', description: 'uji isolasi biology/needs' }],
          },
          mutator: draft => { draft.lifeStatesV2[0].needs.hunger.valueMilli = hungerBefore + 1; },
        });
        assertEqual(result.ok, false);
        assert((result.errorDetails || []).some(d => d.code === 'WRITE_DOMAIN_VIOLATION'), JSON.stringify(result.errorDetails));
        assertEqual(stateHash(m), hashBefore, 'mutasi needs ditolak atomik');
      },
    },
    {
      name: 'Tahap G2-B6c: authority action.instances tidak dapat menulis koleksi action.outcomes',
      run() {
        const m = new WorldManager({ worldId: 'g2-shared-action', seed: 310 });
        const instance = createActionInstance({ actorId: 'npc_test', actionId: 'wait', requestedTick: 0 });
        const hashBefore = stateHash(m);
        const result = dispatchSystemCommand(m, {
          systemId: 'action-system',
          reads: ['action.instances', 'world.time'],
          event: {
            type: 'ACTION_PROPOSED', payload: { instance },
            effects: [{ system: 'action-engine', description: 'uji isolasi action instances/outcomes' }],
          },
          mutator: draft => {
            applyActionInstanceCreatedToDraft(draft, { instance });
            draft.actionTestEffects = [{ effectId: 'unauthorized', instanceId: instance.id }];
          },
        });
        assertEqual(result.ok, false);
        assert((result.errorDetails || []).some(d => d.code === 'WRITE_DOMAIN_VIOLATION'), JSON.stringify(result.errorDetails));
        assertEqual(stateHash(m), hashBefore, 'action outcome tak sah ditolak atomik');
      },
    },
    {
      name: 'Tahap G2-B7: domain lifecycle tetap boleh mengubah field lifecycle yang dimilikinya',
      run() {
        const m = new WorldManager({ worldId: 'g2-shared-character', seed: 308 });
        assert(generatePopulation(m, 1).ok);
        const before = m.getState();
        const character = before.characters[0];
        const result = dispatchSystemCommand(m, {
          systemId: 'character-engine',
          reads: ['character.identity'],
          event: {
            type: 'LIFECYCLE_ADVANCED',
            payload: { characterId: character.identity.id, ageTicksAfter: character.identity.birthTick + 1 },
            effects: [{ system: 'character-engine', description: 'uji mutasi lifecycle sah' }],
          },
          mutator: draft => { draft.characters[0].lifecycle.lastUpdatedTick += 1; },
        });
        assertEqual(result.ok, true, JSON.stringify(result.errors || result.errorDetails));
        assertEqual(m.getState().characters[0].lifecycle.lastUpdatedTick, character.lifecycle.lastUpdatedTick + 1);
      },
    },
    {
      name: 'Koreksi R3-B1a: reorder + insert dalam satu mutasi terdeteksi sebagai reorder',
      run() {
        const m = new WorldManager({ worldId: 'r3-reorder-insert', seed: 401 });
        assert(generatePopulation(m, 3).ok);
        const before = m.getState();
        const snap = snapshotOf(m);
        const result = dispatchSystemCommand(m, reorderCommand(
          before.characters[0].identity.id,
          before.characters[0].biological.ageTicks + 1,
          draft => {
            const first = draft.characters[0];
            draft.characters[0] = draft.characters[1];
            draft.characters[1] = first;
            const clone = canonicalClone(before.characters[0]);
            clone.identity = { ...clone.identity, id: 'npc_r3_insert' };
            draft.characters.push(clone);
            m.rng.nextFloat();
          },
          ['character.lifecycle'],
        ));
        assertReorderViolation(result);
        assertRejectedAtomic(m, result, snap);
        assertDeepEqual(
          m.getState().characters.map(c => c.identity.id),
          before.characters.map(c => c.identity.id),
        );
      },
    },
    {
      name: 'Koreksi R3-B1b: reorder + delete dalam satu mutasi terdeteksi sebagai reorder',
      run() {
        const m = new WorldManager({ worldId: 'r3-reorder-delete', seed: 402 });
        assert(generatePopulation(m, 3).ok);
        const before = m.getState();
        const snap = snapshotOf(m);
        const result = dispatchSystemCommand(m, reorderCommand(
          before.characters[0].identity.id,
          before.characters[0].biological.ageTicks + 1,
          draft => {
            // [A,B,C] -> [B,A]: C dihapus sah oleh lifecycle, tukar A/B bukan.
            draft.characters = [draft.characters[1], draft.characters[0]];
            m.rng.nextFloat();
          },
          ['character.lifecycle'],
        ));
        assertReorderViolation(result);
        assertRejectedAtomic(m, result, snap);
      },
    },
    {
      name: 'Koreksi R3-B1c: insert saja tanpa perubahan urutan relatif bukan reorder (diterima bila berwenang)',
      run() {
        const m = new WorldManager({ worldId: 'r3-insert-only', seed: 403 });
        assert(generatePopulation(m, 3).ok);
        const before = m.getState();
        const beforeIds = before.characters.map(c => c.identity.id);
        const result = dispatchSystemCommand(m, reorderCommand(
          before.characters[0].identity.id,
          before.characters[0].biological.ageTicks + 1,
          draft => {
            const clone = canonicalClone(before.characters[0]);
            clone.identity = { ...clone.identity, id: 'npc_r3_insert_only', name: 'Inserted Only' };
            draft.characters.push(clone);
          },
          ['character.identity', 'character.lifecycle', 'character.biology'],
          'CHARACTER_CREATED',
        ));
        assertEqual(result.ok, true, JSON.stringify(result.errors || result.errorDetails));
        assertDeepEqual(
          m.getState().characters.map(c => c.identity.id),
          [...beforeIds, 'npc_r3_insert_only'],
        );
      },
    },
    {
      name: 'Koreksi R3-B1d: delete saja tanpa perubahan urutan relatif bukan reorder (diterima bila berwenang)',
      run() {
        const m = new WorldManager({ worldId: 'r3-delete-only', seed: 404 });
        assert(generatePopulation(m, 3).ok);
        const state = m.getState();
        const beforeIds = state.characters.map(c => c.identity.id);
        const victimId = beforeIds[1];
        const reg = m.registry;
        const to = m.clock.advance(state.currentTime, 1);
        const event = {
          id: 'r3-delete-only-1',
          worldId: state.worldId,
          type: 'TIME_ADVANCED',
          timestamp: to,
          cause: { type: 'SYSTEM', eventIds: [] },
          targetIds: [],
          payload: { minutes: 1, fromTime: canonicalClone(state.currentTime), toTime: canonicalClone(to) },
          effects: [{ system: 'world-core', description: 'uji delete-only koordinator' }],
        };
        const dropRefs = key => draft => {
          draft[key] = (draft[key] ?? []).filter(r => r.characterId !== victimId);
        };
        const result = m.dispatchPlan({
          context: planContext({
            transactionId: 'tx-r3-delete-only',
            commandId: 'r3DeleteOnly',
            idempotencyKey: 'idem-r3-delete-only',
            declaredWriteSet: [
              'world.time', 'character.lifecycle', 'character.needs',
              'character.biology', 'psychology.personality', 'psychology.emotion',
            ],
            writeAuthorities: {
              'world.time': 'world-core',
              'character.lifecycle': 'character-engine',
              'character.needs': 'character-engine',
              'character.biology': 'character-engine',
              'psychology.personality': 'psychology-engine',
              'psychology.emotion': 'psychology-engine',
            },
            expectedRevision: state.revision,
          }),
          eventDrafts: [event],
          eventWriters: { 'r3-delete-only-1': 'world-core' },
          patches: [
            { domainId: 'world.time', writerSystemId: 'world-core', apply: draft => { draft.currentTime = canonicalClone(to); } },
            {
              domainId: 'character.lifecycle', writerSystemId: 'character-engine',
              apply: draft => { draft.characters = draft.characters.filter(c => c.identity.id !== victimId); },
            },
            { domainId: 'character.needs', writerSystemId: 'character-engine', apply: dropRefs('lifeStates') },
            { domainId: 'character.biology', writerSystemId: 'character-engine', apply: dropRefs('lifeStatesV2') },
            { domainId: 'psychology.personality', writerSystemId: 'psychology-engine', apply: dropRefs('personalities') },
            { domainId: 'psychology.emotion', writerSystemId: 'psychology-engine', apply: dropRefs('emotions') },
          ],
        }, reg);
        assertEqual(result.ok, true, JSON.stringify(result.errors || result.errorDetails));
        assertDeepEqual(
          m.getState().characters.map(c => c.identity.id),
          [beforeIds[0], beforeIds[2]],
        );
      },
    },
    {
      name: 'Koreksi R3-B1e: reorder dua record oleh domain tidak berwenang penuh ditolak atomik (+RNG rollback)',
      run() {
        const m = new WorldManager({ worldId: 'r3-reorder-unauth', seed: 405 });
        assert(generatePopulation(m, 3).ok);
        const before = m.getState();
        const snap = snapshotOf(m);
        const result = dispatchSystemCommand(m, reorderCommand(
          before.characters[0].identity.id,
          before.characters[0].biological.ageTicks + 1,
          draft => {
            const first = draft.characters[0];
            draft.characters[0] = draft.characters[1];
            draft.characters[1] = first;
            m.rng.nextFloat();
          },
          ['character.lifecycle'],
        ));
        assertReorderViolation(result);
        assertRejectedAtomic(m, result, snap);
      },
    },
    {
      name: 'Koreksi R3-B1f: reorder dengan seluruh domain pemilik koleksi diterima bila perubahan lain valid',
      run() {
        const m = new WorldManager({ worldId: 'r3-reorder-auth', seed: 406 });
        assert(generatePopulation(m, 3).ok);
        const before = m.getState();
        const beforeIds = before.characters.map(c => c.identity.id);
        const result = dispatchSystemCommand(m, reorderCommand(
          before.characters[0].identity.id,
          before.characters[0].biological.ageTicks + 1,
          draft => { draft.characters.reverse(); },
          ['character.identity', 'character.lifecycle'],
          'CHARACTER_CREATED',
        ));
        assertEqual(result.ok, true, JSON.stringify(result.errors || result.errorDetails));
        assertDeepEqual(
          m.getState().characters.map(c => c.identity.id),
          [...beforeIds].reverse(),
        );
      },
    },
    {
      name: 'Koreksi R3-B1g: ID record duplikat tetap ditolak',
      run() {
        const m = new WorldManager({ worldId: 'r3-duplicate-id', seed: 407 });
        assert(generatePopulation(m, 2).ok);
        const before = m.getState();
        const snap = snapshotOf(m);
        const result = dispatchSystemCommand(m, reorderCommand(
          before.characters[0].identity.id,
          before.characters[0].biological.ageTicks + 1,
          draft => {
            draft.characters.push(canonicalClone(before.characters[0]));
            m.rng.nextFloat();
          },
          ['character.identity', 'character.lifecycle', 'character.biology'],
          'CHARACTER_CREATED',
        ));
        assertEqual(result.ok, false, JSON.stringify(result.errors || result.errorDetails));
        assert(
          (result.errorDetails || []).some(d => String(d.message || '').includes('ID record duplikat')),
          JSON.stringify(result.errorDetails),
        );
        assertRejectedAtomic(m, result, snap);
      },
    },
    {
      name: 'Tahap G2-B5: mutator mengubah kunci kelolaan TM (eventLog) → WRITE_DOMAIN_VIOLATION tanpa commit',
      run() {
        const m = new WorldManager({ worldId: 'g2-boundary', seed: 306, registry: registry() });
        const okFirst = dispatchSystemCommand(m, economyCommand(draft => {
          draft.ledgerAccounts = [...(draft.ledgerAccounts ?? []), validAccount()];
        }));
        assertEqual(okFirst.ok, true, JSON.stringify(okFirst.errors));
        const hashBefore = stateHash(m);
        const result = dispatchSystemCommand(m, {
          systemId: 'economy-engine',
          reads: ['economy.accounts'],
          writes: ['economy.accounts'],
          event: { type: 'ECONOMY_BOUNDARY_TEST', payload: {}, effects: [{ system: 'economy-engine', description: 'uji kunci kelolaan' }] },
          mutator: draft => {
            draft.eventLog = []; // kunci kelolaan TM — harus ditolak penegakan B
          },
        });
        assertEqual(result.ok, false, 'perubahan eventLog oleh mutator harus ditolak');
        assert((result.errorDetails || []).some(d => d.code === 'WRITE_DOMAIN_VIOLATION'), JSON.stringify(result.errorDetails));
        assertEqual(stateHash(m), hashBefore);
        assertEqual(m.getState().ledgerAccounts.length, 1, 'transaksi sah pertama tetap utuh');
      },
    },
  ];
}
