// Suite B5 Internal Conflict (Blueprint v1.4 §78.3): policy
// incompatibility, kualifikasi pair (targetRef sama / group sama),
// tension integer floor eksak & cap, urutan pair independen urutan
// sisip, idempotensi evaluasi, validasi skema & resolusi.
import { createMotivationId } from '../psychology/motivation.js';
import {
  computeConflictTension,
  createConflictPolicy,
  createInternalConflictId,
  evaluateInternalConflicts,
  validateInternalConflict,
} from '../psychology/internal-conflict.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function motive(id, type, strengthMilli, targetRef = null, over = {}) {
  return {
    id, characterId: 'npc_000001', motiveType: type, strengthMilli, targetRef,
    sourceEventIds: ['evt_x'], createdTick: 0, updatedTick: 0, expiresTick: null,
    status: 'active', ...over,
  };
}

function policy() {
  return createConflictPolicy({
    incompatibilities: [
      { motiveTypeA: 'seek-food', motiveTypeB: 'seek-rest', weightMilli: 50000 },
      { motiveTypeA: 'seek-food', motiveTypeB: 'seek-safety', weightMilli: 80000 },
      { motiveTypeA: 'seek-rest', motiveTypeB: 'seek-safety', weightMilli: 33333 },
    ],
    motiveGroups: { 'seek-food': 'bertahan-hidup', 'seek-rest': 'bertahan-hidup' },
  });
}

export function getInternalConflictTests() {
  return [
    {
      name: 'B5 §78.3 policy: pair duplikat & weight di luar rentang ditolak',
      run() {
        assertThrows(() => createConflictPolicy({
          incompatibilities: [
            { motiveTypeA: 'a', motiveTypeB: 'b', weightMilli: 1 },
            { motiveTypeA: 'b', motiveTypeB: 'a', weightMilli: 2 },
          ],
        }), 'duplikat');
        assertThrows(() => createConflictPolicy({
          incompatibilities: [{ motiveTypeA: 'a', motiveTypeB: 'b', weightMilli: 100001 }],
        }), 'weightMilli');
        assertThrows(() => createConflictPolicy({
          incompatibilities: [{ motiveTypeA: 'a', motiveTypeB: 'a', weightMilli: 1 }],
        }), 'satu tipe');
        const p = policy();
        assertEqual(p.weightBetween('seek-rest', 'seek-food'), 50000, 'pair tak berurutan');
        assertEqual(p.weightBetween('seek-food', 'seek-food'), 0);
        assertEqual(p.weightBetween('seek-food', 'tak-terdaftar'), 0);
      },
    },
    {
      name: 'B5 §78.2 validasi InternalConflict tertutup & aturan resolutionId',
      run() {
        const good = {
          id: createInternalConflictId('npc_000001', ['mot_b', 'mot_a'], 10),
          characterId: 'npc_000001', motiveIds: ['mot_a', 'mot_b'],
          tensionMilli: 100, status: 'active', createdTick: 10, updatedTick: 10, resolutionId: null,
        };
        assert(validateInternalConflict(good).valid);
        assert(!validateInternalConflict({ ...good, motiveIds: ['mot_b', 'mot_a'] }).valid, 'harus terurut');
        assert(!validateInternalConflict({ ...good, motiveIds: ['mot_a'] }).valid, 'minimal 2');
        assert(!validateInternalConflict({ ...good, resolutionId: 'x' }).valid, 'active harus null');
        assert(!validateInternalConflict({ ...good, status: 'resolved' }).valid, 'resolved wajib resolutionId');
        assert(validateInternalConflict({
          ...good, status: 'resolved', resolutionId: 'keputusan-1', updatedTick: 20,
        }).valid);
        assert(!validateInternalConflict({ ...good, tensionMilli: 100001 }).valid);
      },
    },
    {
      name: 'B5 §78.3 kualifikasi: bobot 0 tidak pernah konflik; targetRef sama atau group sama wajib',
      run() {
        const p = policy();
        const food = motive('mot_1', 'seek-food', 60000, 'loc:pasar');
        const restElsewhere = motive('mot_2', 'seek-rest', 40000, 'loc:rumah');
        // Group sama (bertahan-hidup) → memenuhi syarat meski target beda.
        const grouped = computeConflictTension([food, restElsewhere], p);
        assertEqual(grouped.pairs.length, 1);
        assertEqual(grouped.tensionMilli, 20000, 'floor(min(60000,40000)*50000/100000)');
        // Tanpa group & target beda → tidak memenuhi syarat.
        const p2 = createConflictPolicy({
          incompatibilities: [{ motiveTypeA: 'seek-food', motiveTypeB: 'seek-rest', weightMilli: 50000 }],
        });
        assertEqual(computeConflictTension([food, restElsewhere], p2).pairs.length, 0);
        // Target sama menghidupkan pair yang sama.
        const restSameTarget = motive('mot_2', 'seek-rest', 40000, 'loc:pasar');
        assertEqual(computeConflictTension([food, restSameTarget], p2).pairs.length, 1);
        // Target null kedua sisi tidak pernah memenuhi syarat target.
        const foodNull = motive('mot_1', 'seek-food', 60000, null);
        const restNull = motive('mot_2', 'seek-rest', 40000, null);
        assertEqual(computeConflictTension([foodNull, restNull], p2).pairs.length, 0);
      },
    },
    {
      name: 'B5 §78.3 tension eksak tiga motivasi: floor per pair, urutan ID, independen urutan sisip',
      run() {
        const p = policy();
        const motives = [
          motive('mot_c', 'seek-safety', 90000, 'loc:x'),
          motive('mot_a', 'seek-food', 60000, 'loc:x'),
          motive('mot_b', 'seek-rest', 50000, 'loc:x'),
        ];
        // a-b: min(60000,50000)*50% = 25000; a-c: min(60000,90000)*80% = 48000; b-c: floor(50000*33333/100000)=16666
        const r = computeConflictTension(motives, p);
        assertEqual(r.tensionMilli, 25000 + 48000 + 16666);
        assertDeepEqual(r.motiveIds, ['mot_a', 'mot_b', 'mot_c']);
        assertDeepEqual(r.pairs.map(x => x.motiveIdA + '>' + x.motiveIdB), ['mot_a>mot_b', 'mot_a>mot_c', 'mot_b>mot_c']);
        const shuffled = computeConflictTension([...motives].reverse(), p);
        assertDeepEqual(shuffled, r, 'urutan sisip tidak berpengaruh');
        // Motivasi non-aktif tidak ikut.
        const withSuppressed = computeConflictTension(
          [...motives, motive('mot_d', 'seek-food', 100000, 'loc:x', { status: 'suppressed' })], p);
        assertDeepEqual(withSuppressed, r);
      },
    },
    {
      name: 'B5 §78.3 tension dijepit 100000',
      run() {
        const p = policy();
        const motives = [
          motive('mot_a', 'seek-food', 100000, 'loc:x'),
          motive('mot_b', 'seek-rest', 100000, 'loc:x'),
          motive('mot_c', 'seek-safety', 100000, 'loc:x'),
        ];
        const r = computeConflictTension(motives, p);
        assertEqual(r.tensionMilli, 100000, '50000+80000+33333 dijepit 100000');
      },
    },
    {
      name: 'B5 §78.4 evaluateInternalConflicts: proposal deterministik, idempoten terhadap konflik aktif sama',
      run() {
        const readView = {
          motivations: [
            motive('mot_b', 'seek-rest', 50000, 'loc:x'),
            motive('mot_a', 'seek-food', 60000, 'loc:x'),
            motive(createMotivationId('npc_000002', 'r', 'evt_1', 0), 'seek-food', 99999, 'loc:x', { characterId: 'npc_000002' }),
          ],
          internalConflicts: [],
          currentTime: { tick: 55 },
        };
        const first = evaluateInternalConflicts('npc_000001', readView, { policy: policy() });
        assertEqual(first.alreadyExists, false);
        assertEqual(first.conflict.id, createInternalConflictId('npc_000001', ['mot_a', 'mot_b'], 55));
        assertEqual(first.conflict.tensionMilli, 25000);
        assertEqual(first.conflict.status, 'active');
        assertEqual(first.conflict.resolutionId, null);
        const view2 = { ...readView, internalConflicts: [first.conflict] };
        const second = evaluateInternalConflicts('npc_000001', view2, { policy: policy(), nowTick: 99 });
        assertEqual(second.alreadyExists, true, 'set motivasi sama → konflik lama dikembalikan');
        assertEqual(second.conflict.id, first.conflict.id);
        const none = evaluateInternalConflicts('npc_000001', { motivations: [], currentTime: { tick: 0 } }, { policy: policy() });
        assertEqual(none.conflict, null);
      },
    },
  ];
}
