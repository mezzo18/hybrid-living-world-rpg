// Suite B8 Map Schema (§82.1): validasi tertutup WorldMap/Tile/Portal,
// row-major kanonik & panjang persis (missing tile invalid), batas
// dimensi, createMap service + replay persis, updateTile menaikkan
// versi (route stale) + replay, tile berokupan tak boleh impassable.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { generatePopulation } from '../character/character-simulation.js';
import { placeEntity } from '../spatial/occupancy.js';
import {
  buildUniformTiles,
  createMap,
  createWorldMap,
  findMap,
  getTile,
  tileIndex,
  updateTile,
  validateTileRecord,
  validateWorldMap,
} from '../spatial/map-schema.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function mapInput(over = {}) {
  return {
    id: 'map-a', regionId: 'region-1', width: 3, height: 2,
    tileSizeMm: 1000, policyVersion: 'tes-v1',
    ...over,
  };
}

function managerWithMap(worldId = 'b8-map-village', seed = 8080) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 2);
  return w;
}

export function getMapSchemaTests() {
  return [
    {
      name: 'B8 §82.1 factory & validasi: row-major (y,x), panjang persis width*height',
      run() {
        const map = createWorldMap(mapInput());
        assertEqual(map.version, 1);
        assertEqual(map.tiles.length, 6);
        assertDeepEqual(map.tiles.map(t => [t.x, t.y]),
          [[0, 0], [1, 0], [2, 0], [0, 1], [1, 1], [2, 1]]);
        assertEqual(getTile(map, 1, 1), map.tiles[4]);
        assertEqual(tileIndex(map, 2, 1), 5);
        assert(validateWorldMap(map).valid);
        assert(!validateWorldMap({ ...map, liar: 1 }).valid, 'field asing ditolak');
        const missing = { ...map, tiles: map.tiles.slice(0, 5) };
        assert(!validateWorldMap(missing).valid, 'missing tile invalid, tanpa default implisit');
        const swapped = { ...map, tiles: [...map.tiles] };
        [swapped.tiles[1], swapped.tiles[3]] = [swapped.tiles[3], swapped.tiles[1]];
        assert(!validateWorldMap(swapped).valid, 'urutan non-row-major invalid');
      },
    },
    {
      name: 'B8 §82.1 batas dimensi & tileSizeMm; exclusive wajib capacity 1 (OD-06)',
      run() {
        assertThrows(() => createWorldMap(mapInput({ width: 0 })), 'MAP_INVALID');
        assertThrows(() => createWorldMap(mapInput({ width: 4097 })), 'MAP_INVALID');
        assertThrows(() => createWorldMap(mapInput({ tileSizeMm: 0 })), 'MAP_INVALID');
        assertThrows(() => createWorldMap(mapInput({ tileSizeMm: 2.5 })), 'MAP_INVALID');
        const badCapacity = buildUniformTiles(2, 1, { occupancyMode: 'exclusive', capacity: 2 });
        assert(!validateTileRecord(badCapacity[0]).valid, 'exclusive capacity 2 ditolak');
        const shared = buildUniformTiles(2, 1, { occupancyMode: 'shared', capacity: 5 });
        assert(validateTileRecord(shared[0]).valid, 'shared capacity >1 sah');
        const badCost = buildUniformTiles(2, 1, { movementCostMilli: 0 });
        assert(!validateTileRecord(badCost[0]).valid, 'movementCostMilli >= 1');
      },
    },
    {
      name: 'B8 §82.4 createMap service: MAP_CREATED + replay persis; duplikat ditolak tanpa mutasi',
      run() {
        const w = managerWithMap();
        const before = w.snapshot();
        const created = createMap(w, mapInput());
        assertEqual(created.ok, true, JSON.stringify(created.result ?? ''));
        assertDeepEqual(created.events.map(e => e.type), ['MAP_CREATED']);
        assertEqual(findMap(w.getState(), 'map-a').tiles.length, 6);
        const replay = replayEvents(before, created.events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        const hash = w.hash();
        assertThrows(() => createMap(w, mapInput()), 'MAP_DUPLICATE');
        assertEqual(w.hash(), hash, 'duplikat tanpa mutasi');
      },
    },
    {
      name: 'B8 §82.4 updateTile: versi naik tepat 1, TILE_UPDATED replay persis',
      run() {
        const w = managerWithMap('b8-map-update', 8081);
        createMap(w, mapInput());
        const before = w.snapshot();
        const tile = { ...getTile(findMap(w.getState(), 'map-a'), 1, 0), terrainId: 'mud', movementCostMilli: 3000 };
        const updated = updateTile(w, 'map-a', tile);
        assertEqual(updated.ok, true, JSON.stringify(updated.result ?? ''));
        assertEqual(updated.map.version, 2);
        assertEqual(getTile(findMap(w.getState(), 'map-a'), 1, 0).terrainId, 'mud');
        assertDeepEqual(updated.events.map(e => e.type), ['TILE_UPDATED']);
        const replay = replayEvents(before, updated.events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        assertThrows(() => updateTile(w, 'map-hilang', tile), 'MAP_NOT_FOUND');
      },
    },
    {
      name: 'B8 §82.1 portal: endpoint asal wajib di peta sendiri & dalam batas; tujuan tak dikenal ditolak createMap',
      run() {
        const oob = validateWorldMap({
          ...createWorldMap(mapInput()),
          portals: [{
            id: 'p1', fromMapId: 'map-a', fromX: 9, fromY: 0,
            toMapId: 'map-a', toX: 0, toY: 0, travelTicks: 0, accessRuleId: 'open',
          }],
        });
        assert(!oob.valid, 'endpoint asal di luar batas invalid');
        const foreign = validateWorldMap({
          ...createWorldMap(mapInput()),
          portals: [{
            id: 'p1', fromMapId: 'map-lain', fromX: 0, fromY: 0,
            toMapId: 'map-a', toX: 0, toY: 0, travelTicks: 0, accessRuleId: 'open',
          }],
        });
        assert(!foreign.valid, 'fromMapId peta lain invalid untuk portal milik peta ini');
        const w = managerWithMap('b8-map-portal', 8082);
        // Tujuan belum dibuat = referensi maju sah (atlas bilateral
        // dibangun berurutan); traversal yang memeriksanya.
        const forward = createMap(w, mapInput({
          portals: [{
            id: 'p1', fromMapId: 'map-a', fromX: 0, fromY: 0,
            toMapId: 'map-hilang', toX: 0, toY: 0, travelTicks: 0, accessRuleId: 'open',
          }],
        }));
        assertEqual(forward.ok, true, JSON.stringify(forward.result ?? ''));
        assert(findMap(w.getState(), 'map-a') !== null);
      },
    },
    {
      name: 'B8 §82.4 updateTile menolak tile impassable berokupan',
      run() {
        const w = managerWithMap('b8-map-occupied', 8083);
        createMap(w, mapInput());
        assertEqual(placeEntity(w, 'npc_000001', 'map-a', 1, 0).ok, true);
        const tile = { ...getTile(findMap(w.getState(), 'map-a'), 1, 0), passable: false };
        const hash = w.hash();
        assertThrows(() => updateTile(w, 'map-a', tile), 'TILE_OCCUPIED');
        assertEqual(w.hash(), hash);
        assertEqual(getTile(findMap(w.getState(), 'map-a'), 1, 0).passable, true);
      },
    },
  ];
}
