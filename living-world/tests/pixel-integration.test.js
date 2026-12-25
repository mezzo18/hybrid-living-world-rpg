// Suite koreksi audit Pegi Tahap E — B12 integrasi Pixel2D aktif
// level engine (§7.5): bootstrap dunia (peta + populasi + penempatan
// tervalidasi) → read model committed memuat maps & posisi → frame
// renderer dari read model → gerak valid berpindah lewat Movement
// B8 resmi; gerak ke wall tile / tile terisi NPC / luar batas
// ditolak dengan posisi TIDAK berubah; renderer murni (hash tak
// berubah); NPC berubah lewat WorldRuntime, bukan renderer.
import { WorldManager } from '../core/world-manager.js';
import {
  createLegacyLifeSimulationHandler, createWorldRuntime,
} from '../core/world-runtime.js';
import { generatePopulation } from '../character/character-simulation.js';
import { submitPlayerIntent } from '../player/player-engine.js';
import {
  buildWorldReadModel, createWorldReadModelStore, getCharacterView,
} from '../presentation/world-read-model.js';
import { createMap, findMap, getTile, updateTile } from '../spatial/map-schema.js';
import { findEntityPosition, placeEntity } from '../spatial/occupancy.js';
import { findMovementByEntity } from '../spatial/movement.js';
import {
  createPixel2DInputAdapter, createStepMoveExecutor,
} from '../perchance/pixel2d/input-adapter.js';
import { buildFrame, drawFrame } from '../perchance/pixel2d/renderer.js';
import { assert, assertDeepEqual, assertEqual, assertNotDeepEqual } from './assert.js';

const MAP_ID = 'demo-village';
const WALL = { x: 2, y: 1 };

function bootstrap(worldId, seed, playerPos = [2, 2]) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 4);
  const created = createMap(w, {
    id: MAP_ID, regionId: 'demo-region', width: 16, height: 12,
    tileSizeMm: 1000, policyVersion: '1',
    fill: {
      terrainId: 'grass', passable: true, movementCostMilli: 1000,
      occupancyMode: 'exclusive', capacity: 1, flags: [],
    },
  });
  assertEqual(created.ok, true, JSON.stringify(created.result ?? ''));
  const wall = updateTile(w, MAP_ID, {
    x: WALL.x, y: WALL.y, terrainId: 'wall', passable: false,
    movementCostMilli: 1000, occupancyMode: 'exclusive', capacity: 1, flags: [],
  });
  assertEqual(wall.ok, true, JSON.stringify(wall.result ?? ''));
  assertEqual(placeEntity(w, 'npc_000001', MAP_ID, playerPos[0], playerPos[1]).ok, true);
  assertEqual(placeEntity(w, 'npc_000002', MAP_ID, 3, 2).ok, true);
  assertEqual(placeEntity(w, 'npc_000003', MAP_ID, 1, 4).ok, true);
  return w;
}

function pressKey(w, adapter, key) {
  const intent = adapter.handleKey({ key }, { issuedAtTick: w.getState().currentTime.tick });
  assert(intent !== null, 'key ' + key + ' harus menjadi intent');
  return submitPlayerIntent(w, intent, { executor: createStepMoveExecutor() });
}

export function getPixelIntegrationTests() {
  return [
    {
      name: 'Koreksi E1: bootstrap → read model committed memuat maps (termasuk wall) & posisi dari occupancies',
      run() {
        const w = bootstrap('koreksi-e-bootstrap', 6101);
        const model = buildWorldReadModel(w.getState());
        assertEqual(model.maps.length, 1);
        assertEqual(model.maps[0].id, MAP_ID);
        assertEqual(model.maps[0].tiles.length, 192);
        const wallTile = model.maps[0].tiles.find(t => t.x === WALL.x && t.y === WALL.y);
        assertEqual(wallTile.passable, false);
        assertEqual(wallTile.terrainId, 'wall');
        assertDeepEqual(getCharacterView(model, 'npc_000001').position,
          { mapId: MAP_ID, x: 2, y: 2 });
        assertDeepEqual(getCharacterView(model, 'npc_000002').position,
          { mapId: MAP_ID, x: 3, y: 2 });
        assertEqual(getCharacterView(model, 'npc_000004').position, null,
          'karakter tak terpasang tampil jujur tanpa posisi');
      },
    },
    {
      name: 'Koreksi E2: buildFrame dari read model — sprite pemain terposisi, tile okupan benar, tak berposisi tercatat',
      run() {
        const w = bootstrap('koreksi-e-frame', 6102);
        const store = createWorldReadModelStore(w);
        const frame = buildFrame(store.update(), {
          camera: { x: 0, y: 0 },
          viewport: { widthTiles: 16, heightTiles: 12 },
          mapId: MAP_ID,
        });
        const sprite = frame.sprites.find(s => s.entityId === 'npc_000001');
        assert(sprite, 'sprite pemain ada');
        assertEqual(sprite.screenX, 2);
        assertEqual(sprite.screenY, 2);
        assertEqual(sprite.visible, true);
        const playerTile = frame.tiles.find(t => t.x === 2 && t.y === 2);
        assertDeepEqual([...playerTile.occupantIds], ['npc_000001']);
        assertDeepEqual([...frame.unpositionedEntityIds], ['npc_000004']);
      },
    },
    {
      name: 'Koreksi E3: gerak valid (south lalu east, tick dunia sama) benar-benar berpindah & tercatat sebagai intent accepted',
      run() {
        const w = bootstrap('koreksi-e-move', 6103);
        const adapter = createPixel2DInputAdapter({ playerId: 'npc_000001' });
        const store = createWorldReadModelStore(w);
        const first = pressKey(w, adapter, 's');
        assertEqual(first.ok, true, JSON.stringify(first.reasonCode ?? ''));
        assertEqual(first.record.status, 'accepted');
        assertDeepEqual(first.executorResult.detail.to, { mapId: MAP_ID, x: 2, y: 3 });
        assertDeepEqual(findEntityPosition(w.getState(), 'npc_000001'),
          { mapId: MAP_ID, x: 2, y: 3 });
        // Langkah kedua pada tick dunia yang sama (key-press tidak
        // memajukan jam) tetap dapat dimulai: ID movement unik.
        const second = pressKey(w, adapter, 'd');
        assertEqual(second.ok, true, JSON.stringify(second.reasonCode ?? ''));
        assertDeepEqual(findEntityPosition(w.getState(), 'npc_000001'),
          { mapId: MAP_ID, x: 3, y: 3 });
        const model = store.update();
        assertDeepEqual(getCharacterView(model, 'npc_000001').position,
          { mapId: MAP_ID, x: 3, y: 3 }, 'read model committed mengikuti posisi baru');
        assertEqual(w.getState().currentTime.tick, 0,
          'gerak keyboard tidak memajukan waktu dunia');
      },
    },
    {
      name: 'Koreksi E4: gerak ke wall tile ditolak (TILE_IMPASSABLE) — posisi tetap, tanpa movement aktif/blocked tersisa',
      run() {
        const w = bootstrap('koreksi-e-wall', 6104);
        const adapter = createPixel2DInputAdapter({ playerId: 'npc_000001' });
        const res = pressKey(w, adapter, 'w'); // north → wall (2,1)
        assertEqual(res.ok, false);
        assertEqual(res.executorResult.detail, 'TILE_IMPASSABLE', JSON.stringify(res.executorResult));
        assertDeepEqual(findEntityPosition(w.getState(), 'npc_000001'),
          { mapId: MAP_ID, x: 2, y: 2 }, 'posisi tidak berubah');
        assertEqual(findMovementByEntity(w.getState(), 'npc_000001'), null);
      },
    },
    {
      name: 'Koreksi E5: gerak ke tile terisi NPC ditolak (TILE_OCCUPIED, movement blocked dibatalkan) — posisi tetap; gerak berikut ke tile kosong berhasil',
      run() {
        const w = bootstrap('koreksi-e-occupied', 6105);
        const adapter = createPixel2DInputAdapter({ playerId: 'npc_000001' });
        const blocked = pressKey(w, adapter, 'd'); // east → npc_000002 di (3,2)
        assertEqual(blocked.ok, false);
        assertEqual(blocked.executorResult.detail, 'TILE_OCCUPIED',
          JSON.stringify(blocked.executorResult));
        assertDeepEqual(findEntityPosition(w.getState(), 'npc_000001'),
          { mapId: MAP_ID, x: 2, y: 2 }, 'posisi tidak berubah');
        assertEqual(findMovementByEntity(w.getState(), 'npc_000001'), null,
          'movement blocked dibatalkan — intent berikut bebas mencoba lagi');
        const retry = pressKey(w, adapter, 's');
        assertEqual(retry.ok, true, JSON.stringify(retry.reasonCode ?? ''));
        assertDeepEqual(findEntityPosition(w.getState(), 'npc_000001'),
          { mapId: MAP_ID, x: 2, y: 3 });
      },
    },
    {
      name: 'Koreksi E6: gerak keluar batas peta ditolak (OUT_OF_BOUNDS) — posisi tetap',
      run() {
        const w = bootstrap('koreksi-e-oob', 6106, [0, 0]);
        const adapter = createPixel2DInputAdapter({ playerId: 'npc_000001' });
        const res = pressKey(w, adapter, 'a'); // west dari x=0
        assertEqual(res.ok, false);
        assertEqual(res.executorResult.detail, 'OUT_OF_BOUNDS',
          JSON.stringify(res.executorResult));
        assertDeepEqual(findEntityPosition(w.getState(), 'npc_000001'),
          { mapId: MAP_ID, x: 0, y: 0 });
      },
    },
    {
      name: 'Koreksi E7: renderer murni pada dunia ter-bootstrap — buildFrame + drawFrame tidak mengubah hash',
      run() {
        const w = bootstrap('koreksi-e-pure', 6107);
        const hashBefore = w.hash();
        const model = buildWorldReadModel(w.getState());
        const frame = buildFrame(model, {
          viewport: { widthTiles: 16, heightTiles: 12 }, mapId: MAP_ID,
        });
        const calls = [];
        const ctx = { fillStyle: '', fillRect: (...a) => calls.push(a) };
        drawFrame(ctx, frame, { tileSize: 32 });
        assert(calls.length > 0, 'frame benar-benar digambar');
        assertEqual(w.hash(), hashBefore, 'state & hash simulasi identik sebelum/sesudah render');
        assertEqual(findMap(w.getState(), MAP_ID).tiles.length, 192);
        assertEqual(getTile(findMap(w.getState(), MAP_ID), WALL.x, WALL.y).passable, false);
      },
    },
    {
      name: 'Koreksi E8: NPC berubah lewat WorldRuntime (lifeStates maju 180 menit), bukan oleh renderer',
      run() {
        const w = bootstrap('koreksi-e-runtime', 6108);
        const lifeBefore = JSON.stringify(w.getState().lifeStates ?? []);
        const hashBefore = w.hash();
        const model = buildWorldReadModel(w.getState());
        const frame = buildFrame(model, { mapId: MAP_ID });
        const ctx = { fillStyle: '', fillRect: () => {} };
        drawFrame(ctx, frame, { tileSize: 32 });
        assertEqual(w.hash(), hashBefore, 'render tidak mengubah dunia');
        assertEqual(JSON.stringify(w.getState().lifeStates ?? []), lifeBefore);
        const rt = createWorldRuntime({
          manager: w, handlers: [createLegacyLifeSimulationHandler()],
        });
        const res = rt.advanceWorld({ minutes: 180, cause: 'ADMIN_ADVANCE', idempotencyKey: 'e8-180' });
        assertEqual(res.ok, true, JSON.stringify(res.error ?? ''));
        assertEqual(w.getState().currentTime.tick, 180);
        assertNotDeepEqual(w.getState().lifeStates, JSON.parse(lifeBefore),
          'lifeStates NPC berubah karena runtime memajukan dunia');
      },
    },
  ];
}
