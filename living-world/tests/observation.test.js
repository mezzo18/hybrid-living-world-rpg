// Suite B6 Observation — skema, registry predikat, Bresenham,
// canObserve (Blueprint v1.4 §79.2–79.3): tertutup, ID deterministik,
// tie Bresenham persis, out-of-range/occluded/private/different-map
// NOT_VISIBLE, posisi tak dikenal UNKNOWN jujur.
import {
  bresenhamLine,
  canObserve,
  createObservation,
  createPredicateRegistry,
  validateObservationRecord,
  validateObservationValue,
} from '../perception/observation.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function input(over = {}) {
  return {
    observerId: 'npc_000001', observedEntityId: 'npc_000002',
    predicate: 'location', value: 'village-home', modality: 'visual',
    reliabilityMilli: 80000, ...over,
  };
}

function viewWithPositions(positions, over = {}) {
  return {
    characters: [{ identity: { id: 'npc_000001' } }, { identity: { id: 'npc_000002' } }],
    positions,
    ...over,
  };
}

export function getObservationTests() {
  return [
    {
      name: 'B6 §79.2 validasi ObservationRecord tertutup & createObservation deterministik',
      run() {
        const record = createObservation(input(), { tick: 42 });
        assert(validateObservationRecord(record).valid);
        assertEqual(record.observedTick, 42);
        assertEqual(record.sourceEventId, null);
        assertEqual(record.visibilityPolicyVersion, '1');
        const again = createObservation(input(), { tick: 42 });
        assertEqual(again.id, record.id, 'tuple sama → ID sama');
        const differentTick = createObservation(input(), { tick: 43 });
        assert(differentTick.id !== record.id);
        assert(!validateObservationRecord({ ...record, liar: 1 }).valid);
        assert(!validateObservationRecord({ ...record, modality: 'telepati' }).valid);
        assert(!validateObservationRecord({ ...record, reliabilityMilli: 100001 }).valid);
        assertThrows(() => createObservation(input({ liar: 1 }), { tick: 0 }), 'tidak dikenal');
        assertThrows(() => createObservation(input(), {
          tick: 0, knownCharacterIds: ['npc_000002'],
        }), 'OBSERVATION_OBSERVER_UNKNOWN');
        assertThrows(() => createObservation(input({ value: undefined }), { tick: 0 }), 'JSON-safe');
      },
    },
    {
      name: 'B6 §79.2 registry predikat: tak terdaftar & tipe salah ditolak sebelum create',
      run() {
        const registry = createPredicateRegistry({ location: 'string', alive: 'boolean', carrying: 'object' });
        assert(validateObservationValue('location', 'pasar', registry));
        assertThrows(() => validateObservationValue('location', 12, registry), 'OBSERVATION_VALUE_INVALID');
        assertThrows(() => validateObservationValue('hobi', 'membaca', registry), 'UNREGISTERED');
        assertThrows(() => createObservation(input({ value: 12 }), { tick: 0, predicateRegistry: registry }), 'wajib string');
        assert(createObservation(input(), { tick: 0, predicateRegistry: registry }));
        assertThrows(() => createPredicateRegistry({ x: 'syair' }), 'tidak sah');
      },
    },
    {
      name: 'B6 §79.3 Bresenham deterministik: urutan titik x-major & y-major persis',
      run() {
        assertDeepEqual(bresenhamLine(0, 0, 2, 1), [[0, 0], [1, 1], [2, 1]]);
        assertDeepEqual(bresenhamLine(0, 0, 1, 2), [[0, 0], [1, 1], [1, 2]]);
        assertDeepEqual(bresenhamLine(0, 0, 3, 0), [[0, 0], [1, 0], [2, 0], [3, 0]]);
        assertDeepEqual(bresenhamLine(2, 2, 2, 2), [[2, 2]]);
        assertDeepEqual(bresenhamLine(0, 0, -2, -1), [[0, 0], [-1, -1], [-2, -1]]);
        // Simetri ujung: garis terbalik adalah kebalikan urutan terbatas pada kasus diagonal sederhana.
        assertDeepEqual(bresenhamLine(2, 1, 0, 0), [[2, 1], [1, 0], [0, 0]]);
        assertThrows(() => bresenhamLine(0, 0, 1.5, 1), 'safe integer');
      },
    },
    {
      name: 'B6 §79.3 canObserve: diri sendiri VISIBLE; tak dikenal UNKNOWN',
      run() {
        const view = viewWithPositions({});
        assertEqual(canObserve('npc_000001', 'npc_000001', 0, view).result, 'VISIBLE');
        assertEqual(canObserve('npc_000001', 'npc_000002', 0, view).result, 'UNKNOWN', 'tanpa posisi jujur UNKNOWN');
        assertEqual(canObserve('npc_000001', 'npc_404', 0, view).result, 'UNKNOWN');
        assertEqual(canObserve('npc_404', 'npc_000002', 0, view).reason, 'unknown-character');
      },
    },
    {
      name: 'B6 §79.3 canObserve: dalam jangkauan VISIBLE, di luar NOT_VISIBLE (Manhattan)',
      run() {
        const view = viewWithPositions({
          npc_000001: { x: 0, y: 0 }, npc_000002: { x: 3, y: 4 },
        });
        assertEqual(canObserve('npc_000001', 'npc_000002', 0, view).result, 'VISIBLE', 'jarak 7 <= default 8');
        const far = canObserve('npc_000001', 'npc_000002', 0, view, { visualRangeTiles: 6 });
        assertEqual(far.result, 'NOT_VISIBLE');
        assertEqual(far.reason, 'out-of-range');
      },
    },
    {
      name: 'B6 §79.3 canObserve: occluder pada garis Bresenham memblokir; di luar garis tidak',
      run() {
        const view = viewWithPositions({
          npc_000001: { x: 0, y: 0 }, npc_000002: { x: 2, y: 1 },
        });
        const blocked = canObserve('npc_000001', 'npc_000002', 0, view, { occluders: ['1,1'] });
        assertEqual(blocked.result, 'NOT_VISIBLE');
        assertEqual(blocked.reason, 'occluded');
        const clear = canObserve('npc_000001', 'npc_000002', 0, view, { occluders: ['1,0', '5,5'] });
        assertEqual(clear.result, 'VISIBLE');
      },
    },
    {
      name: 'B6 §79.3 canObserve: disclosure private memblokir; map berbeda memblokir',
      run() {
        const view = viewWithPositions({
          npc_000001: { x: 0, y: 0, mapId: 'desa' }, npc_000002: { x: 1, y: 0, mapId: 'desa' },
        });
        const priv = canObserve('npc_000001', 'npc_000002', 0, view, { disclosureOf: () => 'private' });
        assertEqual(priv.result, 'NOT_VISIBLE');
        assertEqual(priv.reason, 'private');
        const otherMap = viewWithPositions({
          npc_000001: { x: 0, y: 0, mapId: 'desa' }, npc_000002: { x: 1, y: 0, mapId: 'kota' },
        });
        const across = canObserve('npc_000001', 'npc_000002', 0, otherMap);
        assertEqual(across.result, 'NOT_VISIBLE');
        assertEqual(across.reason, 'different-map');
        const disclosed = canObserve('npc_000001', 'npc_000002', 0, view, { disclosureOf: () => 'disclosed' });
        assertEqual(disclosed.result, 'VISIBLE');
      },
    },
  ];
}
