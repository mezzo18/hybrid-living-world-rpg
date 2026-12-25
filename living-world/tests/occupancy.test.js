// Suite B8 Occupancy (§82.1/82.3): konflik eksklusif OD-06, kapasitas
// shared, satu entitas satu tile, placeEntity atomik (gagal tanpa
// mutasi), reservasi deterministik/idempoten + konflik, urutan
// reservasi kanonik, release & expiry, validasi tertutup.
import { WorldManager } from '../core/world-manager.js';
import { generatePopulation } from '../character/character-simulation.js';
import { buildUniformTiles, createMap, findMap } from '../spatial/map-schema.js';
import {
  canOccupy,
  createReservationId,
  findReservation,
  getOccupants,
  placeEntity,
  releaseReservation,
  reserveTile,
  sortReservations,
  sweepReservations,
  validateOccupancy,
  validateTileReservation,
} from '../spatial/occupancy.js';
import { assert, assertDeepEqual, assertEqual } from './assert.js';

function managerWithMap(worldId = 'b8-occupancy-village', seed = 8181, mapOver = {}) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 3);
  const created = createMap(w, {
    id: 'map-a', regionId: 'region-1', width: 4, height: 3,
    tileSizeMm: 1000, policyVersion: 'tes-v1',
    ...mapOver,
  });
  assertEqual(created.ok, true, JSON.stringify(created.result ?? ''));
  return w;
}

export function getOccupancyTests() {
  return [
    {
      name: 'B8 §82.1 validasi tertutup Occupancy & TileReservation',
      run() {
        assert(validateOccupancy({ mapId: 'map-a', x: 0, y: 0, entityIds: ['a', 'b'] }).valid);
        assert(!validateOccupancy({ mapId: 'map-a', x: 0, y: 0, entityIds: [] }).valid,
          'record occupancy kosong tidak persisten');
        assert(!validateOccupancy({ mapId: 'map-a', x: 0, y: 0, entityIds: ['b', 'a'] }).valid,
          'entityIds wajib terurut');
        assert(!validateOccupancy({ mapId: 'map-a', x: 0, y: 0, entityIds: ['a'], liar: 1 }).valid);
        const reservation = {
          id: 'resv_tes', entityId: 'npc_000001', mapId: 'map-a', x: 1, y: 0,
          routeIndex: 1, actionPriority: 5, arrivalTick: 0, expiresTick: 30, status: 'active',
        };
        assert(validateTileReservation(reservation).valid);
        assert(!validateTileReservation({ ...reservation, expiresTick: -1 }).valid);
        assert(!validateTileReservation({ ...reservation, status: 'hilang' }).valid);
      },
    },
    {
      name: 'B8 §82.1 eksklusif OD-06: satu aktor per tile; aktor di tile lain ENTITY_ELSEWHERE',
      run() {
        const w = managerWithMap();
        assertEqual(placeEntity(w, 'npc_000001', 'map-a', 0, 0).ok, true);
        assertDeepEqual(getOccupants(w.getState(), 'map-a', 0, 0), ['npc_000001']);
        const check = canOccupy(w.getState(), 'npc_000002', 'map-a', 0, 0);
        assertEqual(check.ok, false);
        assertEqual(check.reason, 'TILE_OCCUPIED');
        const failed = placeEntity(w, 'npc_000002', 'map-a', 0, 0);
        assertEqual(failed.ok, false);
        assertEqual(failed.reason, 'TILE_OCCUPIED');
        assertDeepEqual(getOccupants(w.getState(), 'map-a', 0, 0), ['npc_000001']);
        assertEqual(placeEntity(w, 'npc_000002', 'map-a', 1, 0).ok, true);
        const elsewhere = canOccupy(w.getState(), 'npc_000002', 'map-a', 2, 0);
        assertEqual(elsewhere.reason, 'ENTITY_ELSEWHERE',
          'canOccupy menolak relokasi implisit — perpindahan lewat movement');
        assertEqual(canOccupy(w.getState(), 'npc_000003', 'map-a', 9, 0).reason, 'OUT_OF_BOUNDS');
        assertEqual(canOccupy(w.getState(), 'npc_000003', 'map-hilang', 0, 0).reason, 'MAP_NOT_FOUND');
      },
    },
    {
      name: 'B8 §82.1 shared: kapasitas bersama ditegakkan (3 aktor, kapasitas 2)',
      run() {
        const tiles = buildUniformTiles(3, 1, { occupancyMode: 'shared', capacity: 2 });
        const w = managerWithMap('b8-occupancy-shared', 8182, { width: 3, height: 1, tiles });
        assertEqual(placeEntity(w, 'npc_000001', 'map-a', 0, 0).ok, true);
        assertEqual(placeEntity(w, 'npc_000002', 'map-a', 0, 0).ok, true);
        assertDeepEqual(getOccupants(w.getState(), 'map-a', 0, 0), ['npc_000001', 'npc_000002']);
        const third = placeEntity(w, 'npc_000003', 'map-a', 0, 0);
        assertEqual(third.ok, false);
        assertEqual(third.reason, 'TILE_FULL');
        assertDeepEqual(getOccupants(w.getState(), 'map-a', 0, 0), ['npc_000001', 'npc_000002']);
      },
    },
    {
      name: 'B8 §82.3 placeEntity gagal atomik: posisi & hash tak berubah',
      run() {
        const w = managerWithMap('b8-occupancy-atomic', 8183);
        assertEqual(placeEntity(w, 'npc_000001', 'map-a', 0, 0).ok, true);
        const hash = w.hash();
        const occupied = placeEntity(w, 'npc_000001', 'map-a', 0, 0);
        assertEqual(occupied.ok, true);
        assertEqual(occupied.changed, false, 'tempat yang sama = no-op tanpa event');
        assertEqual(w.hash(), hash);
        const oob = placeEntity(w, 'npc_000002', 'map-a', 9, 9);
        assertEqual(oob.ok, false);
        assertEqual(oob.reason, 'OUT_OF_BOUNDS');
        assertEqual(w.hash(), hash, 'kegagalan meninggalkan kedua sisi tak berubah');
        assertDeepEqual(getOccupants(w.getState(), 'map-a', 0, 0), ['npc_000001']);
      },
    },
    {
      name: 'B8 §82.3 reservasi deterministik dari (entity,routeIndex,startTick), idempoten, konflik eksklusif',
      run() {
        const w = managerWithMap('b8-occupancy-reserve', 8184);
        const tick = w.getState().currentTime.tick;
        const first = reserveTile(w, {
          entityId: 'npc_000001', mapId: 'map-a', x: 2, y: 0, routeIndex: 1, ttlTicks: 50,
        });
        assertEqual(first.ok, true, JSON.stringify(first.reason ?? first.result ?? ''));
        assertEqual(first.reservation.id, createReservationId('npc_000001', 1, tick));
        assert(validateTileReservation(first.reservation).valid);
        const again = reserveTile(w, {
          entityId: 'npc_000001', mapId: 'map-a', x: 2, y: 0, routeIndex: 1, ttlTicks: 50,
        });
        assertEqual(again.ok, true);
        assertEqual(again.changed, false);
        assertEqual(again.reservation.id, first.reservation.id);
        const conflict = reserveTile(w, {
          entityId: 'npc_000002', mapId: 'map-a', x: 2, y: 0, routeIndex: 1, ttlTicks: 50,
        });
        assertEqual(conflict.ok, false);
        assertEqual(conflict.reason, 'RESERVED_BY_OTHER');
        assertEqual(findReservation(w.getState(), first.reservation.id).status, 'active');
      },
    },
    {
      name: 'B8 §82.3 urutan reservasi kanonik: arrivalTick, actionPriority, entityId',
      run() {
        const mk = (id, entityId, arrivalTick, actionPriority) => ({
          id, entityId, mapId: 'map-a', x: 0, y: 0, routeIndex: 0,
          actionPriority, arrivalTick, expiresTick: arrivalTick + 10, status: 'active',
        });
        const sorted = sortReservations([
          mk('r3', 'npc_b', 10, 5),
          mk('r1', 'npc_c', 0, 9),
          mk('r2', 'npc_a', 10, 5),
          mk('r0', 'npc_z', 10, 1),
        ]);
        assertDeepEqual(sorted.map(r => r.id), ['r1', 'r0', 'r2', 'r3']);
      },
    },
    {
      name: 'B8 §82.3 releaseReservation & expiry sweepReservations persisten',
      run() {
        const w = managerWithMap('b8-occupancy-release', 8185);
        const first = reserveTile(w, {
          entityId: 'npc_000001', mapId: 'map-a', x: 1, y: 0, routeIndex: 1, ttlTicks: 100,
        });
        assertEqual(first.ok, true);
        const released = releaseReservation(w, first.reservation.id);
        assertEqual(released.ok, true);
        assertEqual(findReservation(w.getState(), first.reservation.id).status, 'released');
        assertDeepEqual(released.events.map(e => e.type), ['TILE_RESERVATION_RELEASED']);
        const second = reserveTile(w, {
          entityId: 'npc_000002', mapId: 'map-a', x: 1, y: 0, routeIndex: 1, ttlTicks: 5,
        });
        assertEqual(second.ok, true);
        assertEqual(second.reservation.expiresTick, 5);
        const early = sweepReservations(w);
        assertDeepEqual(early.expiredIds, [], 'belum kedaluwarsa di tick 0');
        w.advanceMinutes(5);
        const due = sweepReservations(w);
        assertEqual(due.ok, true);
        assertDeepEqual(due.expiredIds, [second.reservation.id]);
        assertEqual(findReservation(w.getState(), second.reservation.id).status, 'expired');
        assertEqual(findMap(w.getState(), 'map-a').width, 4);
      },
    },
  ];
}
