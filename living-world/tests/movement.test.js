// Suite B8 Movement (§82.3): durasi langkah ceil integer, advance
// sampai completed + replay persis, chunk invariance 1+N ≡ N+1 pada
// occupancy/movement, MOVE_BLOCKED oleh okupan & reservasi actor
// lain, stale route setelah updateTile, portal atomik dua peta +
// rollback konflik tujuan, interpolasi visual murni tanpa efek hash.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { generatePopulation } from '../character/character-simulation.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { createMap, findMap, getTile, updateTile } from '../spatial/map-schema.js';
import {
  findEntityPosition, getOccupants, placeEntity,
} from '../spatial/occupancy.js';
import {
  advanceMovement,
  cancelMovement,
  findMovement,
  findMovementByEntity,
  interpolateRoutePosition,
  reserveNextTile,
  startMovement,
  stepDurationTicks,
  traversePortal,
} from '../spatial/movement.js';
import { assert, assertDeepEqual, assertEqual } from './assert.js';

const CORRIDOR = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }];

function managerWithCorridor(worldId = 'b8-move-village', seed = 8282) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 2);
  const created = createMap(w, {
    id: 'map-a', regionId: 'region-1', width: 6, height: 1,
    tileSizeMm: 1000, policyVersion: 'tes-v1',
  });
  assertEqual(created.ok, true);
  assertEqual(placeEntity(w, 'npc_000001', 'map-a', 0, 0).ok, true);
  return w;
}

export function getMovementTests() {
  return [
    {
      name: 'B8 §82.3 durasi langkah ceil(tileSize/speed) integer tanpa float',
      run() {
        assertEqual(stepDurationTicks(1000, 600), 2);
        assertEqual(stepDurationTicks(1000, 1000), 1);
        assertEqual(stepDurationTicks(1000, 300), 4);
        assertEqual(stepDurationTicks(1500, 500), 3);
      },
    },
    {
      name: 'B8 §82.3 advanceMovement: langkah utuh per 2 tick (speed 600) sampai completed + replay persis',
      run() {
        const w = managerWithCorridor();
        const beforeStart = w.snapshot();
        const started = startMovement(w, 'npc_000001', CORRIDOR, { speedMmPerTick: 600 });
        assertEqual(started.ok, true, JSON.stringify(started.reason ?? started.result ?? ''));
        const events = [...started.events];
        let advanced = advanceMovement(w, 'npc_000001', 2);
        assertEqual(advanced.ok, true);
        assertDeepEqual(findEntityPosition(w.getState(), 'npc_000001'), { mapId: 'map-a', x: 1, y: 0 });
        events.push(...advanced.events);
        advanced = advanceMovement(w, 'npc_000001', 2);
        assertEqual(advanced.ok, true);
        events.push(...advanced.events);
        advanced = advanceMovement(w, 'npc_000001', 2);
        assertEqual(advanced.ok, true);
        events.push(...advanced.events);
        assertEqual(advanced.movement.status, 'completed');
        assertDeepEqual(findEntityPosition(w.getState(), 'npc_000001'), { mapId: 'map-a', x: 3, y: 0 });
        assertDeepEqual(getOccupants(w.getState(), 'map-a', 0, 0), []);
        assertDeepEqual(getOccupants(w.getState(), 'map-a', 3, 0), ['npc_000001']);
        const replay = replayEvents(beforeStart, events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      },
    },
    {
      name: 'B8 §82.4 chunk invariance: advance 1+3 ≡ advance 4 pada movement & occupancy',
      run() {
        const build = () => {
          const w = managerWithCorridor('b8-move-chunk', 8283);
          const started = startMovement(w, 'npc_000001', CORRIDOR, { speedMmPerTick: 600 });
          assertEqual(started.ok, true);
          return w;
        };
        const split = build();
        assertEqual(advanceMovement(split, 'npc_000001', 1).ok, true);
        assertEqual(findMovementByEntity(split.getState(), 'npc_000001').ticksIntoStep, 1);
        assertEqual(advanceMovement(split, 'npc_000001', 3).ok, true);
        const whole = build();
        assertEqual(advanceMovement(whole, 'npc_000001', 4).ok, true);
        assertDeepEqual(split.getState().movements, whole.getState().movements);
        assertDeepEqual(split.getState().occupancies, whole.getState().occupancies);
        assertDeepEqual(findEntityPosition(split.getState(), 'npc_000001'),
          findEntityPosition(whole.getState(), 'npc_000001'));
      },
    },
    {
      name: 'B8 §82.3 MOVE_BLOCKED oleh okupan: posisi atomik tak berubah; cancel & mulai ulang sesudah okupan pergi',
      run() {
        const w = managerWithCorridor('b8-move-blocked', 8284);
        assertEqual(placeEntity(w, 'npc_000002', 'map-a', 1, 0).ok, true);
        const started = startMovement(w, 'npc_000001', CORRIDOR, { speedMmPerTick: 600 });
        assertEqual(started.ok, true);
        const blocked = advanceMovement(w, 'npc_000001', 2);
        assertEqual(blocked.ok, false);
        assertEqual(blocked.reason, 'TILE_OCCUPIED');
        assertDeepEqual(blocked.events.map(e => e.type), ['MOVE_BLOCKED']);
        assertDeepEqual(findEntityPosition(w.getState(), 'npc_000001'), { mapId: 'map-a', x: 0, y: 0 });
        assertEqual(findMovementByEntity(w.getState(), 'npc_000001').status, 'blocked');
        const again = advanceMovement(w, 'npc_000001', 2);
        assertEqual(again.reason, 'MOVEMENT_BLOCKED');
        assertEqual(cancelMovement(w, 'npc_000001').ok, true);
        // Okupan pergi lewat gerakan sendiri (placeEntity bukan relokasi).
        const escape = startMovement(w, 'npc_000002',
          [{ x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 4, y: 0 }, { x: 5, y: 0 }],
          { speedMmPerTick: 1000 });
        assertEqual(escape.ok, true, JSON.stringify(escape.reason ?? ''));
        assertEqual(advanceMovement(w, 'npc_000002', 4).ok, true);
        assertDeepEqual(findEntityPosition(w.getState(), 'npc_000002'), { mapId: 'map-a', x: 5, y: 0 });
        w.advanceMinutes(2);
        const restarted = startMovement(w, 'npc_000001', CORRIDOR.slice(0, 3), { speedMmPerTick: 600 });
        assertEqual(restarted.ok, true, JSON.stringify(restarted.reason ?? ''));
        const done = advanceMovement(w, 'npc_000001', 4);
        assertEqual(done.ok, true);
        assertDeepEqual(findEntityPosition(w.getState(), 'npc_000001'), { mapId: 'map-a', x: 2, y: 0 });
      },
    },
    {
      name: 'B8 §82.3 reservasi actor lain memblokir langkah: RESERVED_BY_OTHER',
      run() {
        const w = new WorldManager({ worldId: 'b8-move-reserved', seed: 8285 });
        generatePopulation(w, 2);
        createMap(w, {
          id: 'map-a', regionId: 'region-1', width: 3, height: 2,
          tileSizeMm: 1000, policyVersion: 'tes-v1',
        });
        placeEntity(w, 'npc_000001', 'map-a', 0, 0);
        placeEntity(w, 'npc_000002', 'map-a', 1, 1);
        const first = startMovement(w, 'npc_000001',
          [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }], { speedMmPerTick: 1000 });
        assertEqual(first.ok, true);
        const second = startMovement(w, 'npc_000002',
          [{ x: 1, y: 1 }, { x: 1, y: 0 }], { speedMmPerTick: 1000 });
        assertEqual(second.ok, true);
        const reserved = reserveNextTile(w, 'npc_000001', { ttlTicks: 100 });
        assertEqual(reserved.ok, true, JSON.stringify(reserved.reason ?? ''));
        assertDeepEqual([reserved.reservation.x, reserved.reservation.y], [1, 0]);
        const blocked = advanceMovement(w, 'npc_000002', 1);
        assertEqual(blocked.ok, false);
        assertEqual(blocked.reason, 'RESERVED_BY_OTHER');
        assertDeepEqual(findEntityPosition(w.getState(), 'npc_000002'), { mapId: 'map-a', x: 1, y: 1 });
      },
    },
    {
      name: 'B8 §82.2/82.3 route stale setelah updateTile: langkah berikutnya MOVE_BLOCKED MAP_VERSION_STALE',
      run() {
        const w = managerWithCorridor('b8-move-stale', 8286);
        const started = startMovement(w, 'npc_000001', CORRIDOR, { speedMmPerTick: 600 });
        assertEqual(started.ok, true);
        const farTile = { ...getTile(findMap(w.getState(), 'map-a'), 5, 0), terrainId: 'mud' };
        assertEqual(updateTile(w, 'map-a', farTile).ok, true);
        const blocked = advanceMovement(w, 'npc_000001', 2);
        assertEqual(blocked.ok, false);
        assertEqual(blocked.reason, 'MAP_VERSION_STALE');
        assertDeepEqual(findEntityPosition(w.getState(), 'npc_000001'), { mapId: 'map-a', x: 0, y: 0 });
      },
    },
    {
      name: 'B8 §82.3 portal: atomik lintas peta; konflik tujuan rollback (tetap di sumber, tanpa event)',
      run() {
        const w = new WorldManager({ worldId: 'b8-move-portal', seed: 8287 });
        generatePopulation(w, 2);
        createMap(w, {
          id: 'map-b', regionId: 'region-2', width: 2, height: 2,
          tileSizeMm: 1000, policyVersion: 'tes-v1',
          portals: [{
            id: 'portal-back', fromMapId: 'map-b', fromX: 1, fromY: 1,
            toMapId: 'map-a', toX: 0, toY: 0, travelTicks: 0, accessRuleId: 'open',
          }],
        });
        createMap(w, {
          id: 'map-a', regionId: 'region-1', width: 2, height: 2,
          tileSizeMm: 1000, policyVersion: 'tes-v1',
          portals: [{
            id: 'portal-forth', fromMapId: 'map-a', fromX: 0, fromY: 0,
            toMapId: 'map-b', toX: 1, toY: 1, travelTicks: 0, accessRuleId: 'open',
          }],
        });
        assertEqual(placeEntity(w, 'npc_000001', 'map-a', 0, 0).ok, true);
        const denied = traversePortal(w, 'npc_000001', 'portal-forth', { allowedAccessRuleIds: [] });
        assertEqual(denied.ok, false);
        assertEqual(denied.reason, 'PORTAL_ACCESS_DENIED');
        const traversed = traversePortal(w, 'npc_000001', 'portal-forth');
        assertEqual(traversed.ok, true, JSON.stringify(traversed.reason ?? ''));
        assertDeepEqual(findEntityPosition(w.getState(), 'npc_000001'), { mapId: 'map-b', x: 1, y: 1 });
        assertDeepEqual(getOccupants(w.getState(), 'map-a', 0, 0), []);
        assertEqual(placeEntity(w, 'npc_000002', 'map-a', 0, 0).ok, true);
        const hash = w.hash();
        const conflict = traversePortal(w, 'npc_000001', 'portal-back');
        assertEqual(conflict.ok, false);
        assertEqual(conflict.reason, 'DESTINATION_UNAVAILABLE');
        assertEqual(w.hash(), hash, 'rollback: sumber & tujuan tak berubah');
        assertDeepEqual(findEntityPosition(w.getState(), 'npc_000001'), { mapId: 'map-b', x: 1, y: 1 });
      },
    },
    {
      name: 'B8 §82.3 interpolasi visual murni: hash state tidak berubah, authoritative false',
      run() {
        const w = managerWithCorridor('b8-move-visual', 8288);
        const started = startMovement(w, 'npc_000001', CORRIDOR, { speedMmPerTick: 600 });
        assertEqual(started.ok, true);
        advanceMovement(w, 'npc_000001', 1);
        const movement = findMovement(w.getState(), started.movement.id);
        const frozen = canonicalClone(movement);
        const hash = w.hash();
        const visual = interpolateRoutePosition(movement, 50000);
        assertEqual(visual.authoritative, false);
        assertEqual(visual.mapId, 'map-a');
        assertEqual(w.hash(), hash, 'interpolasi visual tidak menyentuh state');
        assertDeepEqual(movement, frozen, 'record movement tidak dimutasi fungsi visual');
        assertEqual(findMovementByEntity(w.getState(), 'npc_000001').routeIndex, 0);
      },
    },
    {
      name: 'B8 §82.3 startMovement menolak route tak bersebelahan/beda awal/versi basi tanpa event',
      run() {
        const w = managerWithCorridor('b8-move-invalid', 8289);
        const hash = w.hash();
        assertEqual(startMovement(w, 'npc_000001',
          [{ x: 1, y: 0 }, { x: 2, y: 0 }], { speedMmPerTick: 600 }).reason, 'ROUTE_START_MISMATCH');
        assertEqual(startMovement(w, 'npc_000001',
          [{ x: 0, y: 0 }, { x: 2, y: 0 }], { speedMmPerTick: 600 }).reason, 'ROUTE_NOT_ADJACENT');
        assertEqual(startMovement(w, 'npc_000001', CORRIDOR,
          { speedMmPerTick: 600, mapVersion: 99 }).reason, 'MAP_VERSION_STALE');
        assertEqual(w.hash(), hash, 'penolakan awal tanpa mutasi');
      },
    },
  ];
}
