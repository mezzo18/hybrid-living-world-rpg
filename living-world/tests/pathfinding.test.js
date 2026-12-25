// Suite B8 Pathfinding (§82.2): A* 4-arah N/E/S/W deterministik,
// route biaya-sama stabil persis, status BLOCKED_START/GOAL,
// OUT_OF_BOUNDS, NO_PATH, BUDGET_EXCEEDED, heuristik biaya minimum
// memilih koridor murah, blockedTiles, stale route setelah versi
// peta berubah.
import { buildUniformTiles, createWorldMap, getTile, tileIndex } from '../spatial/map-schema.js';
import { findPath, isRouteCurrent, NEIGHBOR_ORDER } from '../spatial/pathfinding.js';
import { assert, assertDeepEqual, assertEqual } from './assert.js';

function makeMap(width, height, mutate) {
  const tiles = buildUniformTiles(width, height);
  if (mutate) mutate(tiles, width);
  return createWorldMap({
    id: 'map-a', regionId: 'region-1', width, height,
    tileSizeMm: 1000, tiles, policyVersion: 'tes-v1',
  });
}
function setTile(tiles, width, x, y, patch) {
  const i = tileIndex({ width }, x, y);
  tiles[i] = { ...tiles[i], ...patch };
}

export function getPathfindingTests() {
  return [
    {
      name: 'B8 §82.2 urutan tetangga N,E,S,W terkunci',
      run() {
        assertDeepEqual(NEIGHBOR_ORDER.map(n => [n.dx, n.dy]),
          [[0, -1], [1, 0], [0, 1], [-1, 0]]);
      },
    },
    {
      name: 'B8 §82.2 route biaya-sama deterministik: 3x3 terbuka E,E,S,S biaya 4000',
      run() {
        const map = makeMap(3, 3);
        const result = findPath(map, { x: 0, y: 0 }, { x: 2, y: 2 });
        assertEqual(result.status, 'FOUND');
        assertDeepEqual(result.route, [
          { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 1 }, { x: 2, y: 2 },
        ]);
        assertEqual(result.costMilli, 4000);
        assertEqual(result.mapVersion, 1);
        const again = findPath(map, { x: 0, y: 0 }, { x: 2, y: 2 });
        assertDeepEqual(again.route, result.route, 'route sama persis antar panggilan');
      },
    },
    {
      name: 'B8 §82.2 start==goal FOUND biaya 0; goal/start impassable & luar batas berstatus eksplisit',
      run() {
        const map = makeMap(3, 3, (tiles, width) => {
          setTile(tiles, width, 0, 0, { passable: false });
        });
        assertEqual(findPath(map, { x: 0, y: 0 }, { x: 2, y: 2 }).status, 'BLOCKED_START');
        const map2 = makeMap(3, 3, (tiles, width) => {
          setTile(tiles, width, 2, 2, { passable: false });
        });
        assertEqual(findPath(map2, { x: 0, y: 0 }, { x: 2, y: 2 }).status, 'BLOCKED_GOAL');
        assertEqual(findPath(map2, { x: 0, y: 0 }, { x: 3, y: 2 }).status, 'OUT_OF_BOUNDS');
        assertEqual(findPath(map2, { x: -1, y: 0 }, { x: 2, y: 2 }).status, 'OUT_OF_BOUNDS');
        const open = makeMap(2, 2);
        const same = findPath(open, { x: 1, y: 1 }, { x: 1, y: 1 });
        assertEqual(same.status, 'FOUND');
        assertDeepEqual(same.route, [{ x: 1, y: 1 }]);
        assertEqual(same.costMilli, 0);
      },
    },
    {
      name: 'B8 §82.2 NO_PATH untuk goal tertutup dinding; BUDGET_EXCEEDED pada maxExpansions 1',
      run() {
        const walled = makeMap(3, 3, (tiles, width) => {
          setTile(tiles, width, 1, 2, { passable: false });
          setTile(tiles, width, 2, 1, { passable: false });
        });
        const noPath = findPath(walled, { x: 0, y: 0 }, { x: 2, y: 2 });
        assertEqual(noPath.status, 'NO_PATH');
        assertDeepEqual(noPath.route, []);
        const open = makeMap(3, 3);
        const exceeded = findPath(open, { x: 0, y: 0 }, { x: 2, y: 2 }, { maxExpansions: 1 });
        assertEqual(exceeded.status, 'BUDGET_EXCEEDED');
        assertDeepEqual(exceeded.route, [], 'budget habis tanpa route parsial');
      },
    },
    {
      name: 'B8 §82.2 heuristik biaya minimum: koridor murah 6000 mengalahkan jalan tengah mahal',
      run() {
        const map = makeMap(5, 3, (tiles, width) => {
          for (const x of [1, 2, 3]) setTile(tiles, width, x, 1, { movementCostMilli: 9000 });
        });
        const result = findPath(map, { x: 0, y: 1 }, { x: 4, y: 1 });
        assertEqual(result.status, 'FOUND');
        assertEqual(result.costMilli, 6000);
        assert(!result.route.some(c => c.x === 2 && c.y === 1),
          'tidak melewati tile mahal tengah');
        for (let i = 1; i < result.route.length; i++) {
          const d = Math.abs(result.route[i].x - result.route[i - 1].x)
            + Math.abs(result.route[i].y - result.route[i - 1].y);
          assertEqual(d, 1, 'semua langkah 4-arah');
        }
        assertEqual(getTile(map, 2, 1).movementCostMilli, 9000);
      },
    },
    {
      name: 'B8 §82.2 blockedTiles memaksa memutar; goal ter-blocked → BLOCKED_GOAL',
      run() {
        const map = makeMap(3, 3);
        const result = findPath(map, { x: 0, y: 0 }, { x: 2, y: 0 }, {
          blockedTiles: [{ x: 1, y: 0 }, { x: 1, y: 1 }],
        });
        assertEqual(result.status, 'FOUND');
        assertEqual(result.costMilli, 6000);
        const blockedGoal = findPath(map, { x: 0, y: 0 }, { x: 2, y: 0 }, {
          blockedTiles: [{ x: 2, y: 0 }],
        });
        assertEqual(blockedGoal.status, 'BLOCKED_GOAL');
      },
    },
    {
      name: 'B8 §82.2 route stale: isRouteCurrent false setelah map.version berubah',
      run() {
        const map = makeMap(3, 3);
        const result = findPath(map, { x: 0, y: 0 }, { x: 2, y: 2 });
        assertEqual(isRouteCurrent(result, map), true);
        const updated = { ...map, version: 2 };
        assertEqual(isRouteCurrent(result, updated), false,
          'route versi 1 tidak sah untuk peta versi 2');
        assertEqual(isRouteCurrent(
          { ...result, status: 'NO_PATH' }, map), false);
      },
    },
  ];
}
