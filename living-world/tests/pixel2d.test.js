// Suite B12 Pixel2D Adapter (§89.3): asset manifest fallback
// deterministik; input mapping → PlayerIntent (§89.1); frame
// murni dari read model; renderer dihapus/µdigambar tak mengubah
// hash simulasi; interpolasi visual non-authoritative; time
// controls hanya lewat SessionDriver.
import { WorldManager } from '../core/world-manager.js';
import { generatePopulation } from '../character/character-simulation.js';
import { submitPlayerIntent } from '../player/player-engine.js';
import { buildWorldReadModel } from '../presentation/world-read-model.js';
import {
  FALLBACK_ASSET_ID,
  createAssetManifest,
  resolveAsset,
} from '../perchance/pixel2d/asset-manifest.js';
import { createPixel2DInputAdapter } from '../perchance/pixel2d/input-adapter.js';
import {
  buildFrame,
  drawFrame,
  interpolateSpritePosition,
} from '../perchance/pixel2d/renderer.js';
import {
  createTimeControls,
  describeTimeControls,
} from '../perchance/pixel2d/ui-time-controls.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function manifest() {
  return createAssetManifest([
    { entityType: 'character', state: 'alive', direction: 'south', assetId: 'char_alive_south' },
    { entityType: 'character', state: 'alive', direction: 'north', assetId: 'char_alive_north' },
  ]);
}
function fakeReadModel() {
  return buildWorldReadModel({
    worldId: 'dunia_pixel', currentTime: { tick: 10 }, revision: 3,
    characters: [
      { identity: { id: 'npc_000001', name: 'Ana' } },
      { identity: { id: 'npc_000002', name: 'Bimo' } },
    ],
    occupancies: [{ mapId: 'map_1', x: 3, y: 2, entityIds: ['npc_000001'] }],
    lifeStatesV2: [
      { characterId: 'npc_000001', status: 'alive' },
      { characterId: 'npc_000002', status: 'alive' },
    ],
  });
}

export function getPixel2DTests() {
  return [
    {
      name: 'B12 §89.3 asset manifest: exact match, arah fallback south, asset hilang → placeholder deterministik',
      run() {
        const m = manifest();
        assertDeepEqual(resolveAsset(m, { entityType: 'character', state: 'alive', direction: 'north' }),
          { assetId: 'char_alive_north', fallback: false });
        assertDeepEqual(resolveAsset(m, { entityType: 'character', state: 'alive', direction: 'east' }),
          { assetId: 'char_alive_south', fallback: false }, 'arah tak ada → south');
        const missing1 = resolveAsset(m, { entityType: 'dragon', state: 'alive', direction: 'south' });
        const missing2 = resolveAsset(m, { entityType: 'dragon', state: 'alive', direction: 'south' });
        assertEqual(missing1.assetId, FALLBACK_ASSET_ID);
        assertEqual(missing1.fallback, true);
        assertDeepEqual(missing1, missing2, 'fallback identik antar panggilan');
        assertThrows(() => createAssetManifest([
          { entityType: 'character', state: 'alive', direction: 'south', assetId: 'a' },
          { entityType: 'character', state: 'alive', direction: 'south', assetId: 'b' },
        ]), 'ASSET_DUPLICATE');
      },
    },
    {
      name: 'B12 §89.3 input mapping: WASD/arrows→move-to berarah, E interact, I/J inspect, Space pause; key asing null',
      run() {
        const adapter = createPixel2DInputAdapter({ playerId: 'npc_000001' });
        const ctx = { issuedAtTick: 42 };
        const north = adapter.handleKey({ key: 'ArrowUp' }, ctx);
        assertEqual(north.intentType, 'move-to');
        assertEqual(north.parameters.direction, 'north');
        assertEqual(north.inputSeq, 1);
        assertEqual(north.intentId, 'npc_000001:1');
        assertEqual(adapter.handleKey({ key: 'w' }, ctx).parameters.direction, 'north');
        assertEqual(adapter.handleKey({ key: 'S' }, ctx).parameters.direction, 'south');
        assertEqual(adapter.handleKey({ key: 'd' }, ctx).parameters.direction, 'east');
        assertEqual(adapter.handleKey({ key: 'ArrowLeft' }, ctx).parameters.direction, 'west');
        assertEqual(adapter.handleKey({ key: 'e' }, ctx).intentType, 'interact');
        const inspect = adapter.handleKey({ key: 'i' }, ctx);
        assertEqual(inspect.intentType, 'inspect');
        assertEqual(inspect.parameters.view, 'inspect');
        const journal = adapter.handleKey({ key: 'j' }, ctx);
        assertEqual(journal.parameters.view, 'journal');
        assertEqual(adapter.handleKey({ key: ' ' }, ctx).intentType, 'pause');
        const seqBefore = adapter.nextInputSeq;
        assertEqual(adapter.handleKey({ key: 'q' }, ctx), null);
        assertEqual(adapter.handleKey({ key: 'e', ctrlKey: true }, ctx), null, 'shortcut browser dibiarkan');
        assertEqual(adapter.nextInputSeq, seqBefore, 'key tak terpetakan tak menghabiskan seq');
      },
    },
    {
      name: 'B12 §89.3 keymap kustom menggantikan default; intent adapter diterima submitPlayerIntent',
      run() {
        const custom = createPixel2DInputAdapter({
          playerId: 'npc_000001', keymap: { pause: 'p' },
        });
        assertEqual(custom.handleKey({ key: ' ' }, { issuedAtTick: 0 }), null);
        assertEqual(custom.handleKey({ key: 'p' }, { issuedAtTick: 0 }).intentType, 'pause');

        const w = new WorldManager({ worldId: 'b12-pixel-submit', seed: 2801 });
        generatePopulation(w, 2);
        const adapter = createPixel2DInputAdapter({ playerId: 'npc_000001' });
        const intent = adapter.handleKey({ key: 'i' }, { issuedAtTick: w.getState().currentTime.tick });
        const submitted = submitPlayerIntent(w, intent);
        assertEqual(submitted.ok, true, JSON.stringify(submitted.reasonCode ?? ''));
      },
    },
    {
      name: 'B12 §89.3 buildFrame: sprite berposisi saja; tak berposisi tercatat jujur; kamera/screen konsisten',
      run() {
        const model = fakeReadModel();
        const frame = buildFrame(model, {
          manifest: manifest(), camera: { x: 1, y: 1 },
          viewport: { widthTiles: 4, heightTiles: 3 },
        });
        assertEqual(frame.tiles.length, 12);
        assertEqual(frame.sprites.length, 1);
        const sprite = frame.sprites[0];
        assertEqual(sprite.entityId, 'npc_000001');
        assertEqual(sprite.screenX, 2);
        assertEqual(sprite.screenY, 1);
        assertEqual(sprite.visible, true);
        assertEqual(sprite.assetId, 'char_alive_south', 'manifest cocok alive/south');
        assertEqual(sprite.fallback, false);
        assertDeepEqual([...frame.unpositionedEntityIds], ['npc_000002']);
        const occupiedTile = frame.tiles.find(t => t.x === 3 && t.y === 2);
        assertDeepEqual([...occupiedTile.occupantIds], ['npc_000001']);
      },
    },
    {
      name: 'B12 §89.3 renderer tak mengubah hash simulasi (build + draw dengan ctx palsu)',
      run() {
        const w = new WorldManager({ worldId: 'b12-pixel-hash', seed: 2802 });
        generatePopulation(w, 2);
        const hashBefore = w.hash();
        const model = buildWorldReadModel(w.getState());
        const frame = buildFrame(model, { manifest: manifest() });
        const calls = [];
        const ctx = { fillStyle: '', fillRect: (x, y, ww, hh) => calls.push([x, y, ww, hh]) };
        const drawn = drawFrame(ctx, frame, { tileSize: 16 });
        assertEqual(drawn.drawnTiles, frame.tiles.length);
        assertEqual(calls.length > 0, true);
        assertEqual(w.hash(), hashBefore, 'hash dunia identik sebelum/sesudah render');
      },
    },
    {
      name: 'B12 §89.3 interpolasi visual authoritative:false; alpha ter-clamp',
      run() {
        const mid = interpolateSpritePosition({ x: 0, y: 0 }, { x: 10, y: 4 }, 500);
        assertEqual(mid.x, 5);
        assertEqual(mid.y, 2);
        assertEqual(mid.authoritative, false);
        assertEqual(interpolateSpritePosition({ x: 0, y: 0 }, { x: 10, y: 0 }, 5000).x, 10);
        assertEqual(interpolateSpritePosition({ x: 0, y: 0 }, { x: 10, y: 0 }, -50).x, 0);
      },
    },
    {
      name: 'B12 §89.3 time controls: deskriptor per status sesi; delegasi hanya ke SessionDriver; tanpa driver gagal deterministik',
      async run() {
        assertDeepEqual(describeTimeControls({ sessionStatus: 'STOPPED' }).map(b => [b.id, b.enabled]),
          [['play', true], ['pause', false], ['resume', false], ['sleep', false]]);
        assertDeepEqual(describeTimeControls({ sessionStatus: 'ACTIVE' }).map(b => b.enabled),
          [false, true, false, true]);
        assertDeepEqual(describeTimeControls({ sessionStatus: 'PAUSED' }).map(b => b.enabled),
          [false, false, true, false]);

        const noDriver = createTimeControls({});
        assertEqual(noDriver.pressPlay().reason, 'SESSION_DRIVER_MISSING');
        assertEqual(noDriver.pressSleep(60).reason, 'SESSION_DRIVER_MISSING');

        const calls = [];
        const fakeDriver = {
          getStatus: () => ({ status: 'ACTIVE' }),
          start: () => { calls.push(['start']); return { ok: true, status: 'ACTIVE' }; },
          pause: () => { calls.push(['pause']); return { ok: true, status: 'PAUSED' }; },
          resume: () => { calls.push(['resume']); return { ok: true, status: 'ACTIVE' }; },
          advancePlayerActivity: (req) => { calls.push(['sleep', req]); return { ok: true, req }; },
        };
        const controls = createTimeControls({ sessionDriver: fakeDriver });
        const paused = await controls.pressPause();
        assertEqual(paused.status, 'PAUSED');
        const slept = controls.pressSleep(480);
        assertEqual(slept.ok, true);
        assertEqual(calls[1][1].minutes, 480);
        assert(calls[1][1].idempotencyKey.startsWith('pixel2d-sleep-'));
        assertEqual(controls.getButtons().find(b => b.id === 'sleep').enabled, true);
      },
    },
  ];
}
