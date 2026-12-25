// Pixel2D Renderer (Blueprint v1.4 §89.3, batch B12): membangun
// frame presentasi MURNI dari WorldReadModel (tile map dari
// occupancies, sprite per entitas berposisi, kamera viewport).
// Renderer boleh dihapus tanpa mengubah hash simulasi — modul
// ini tidak menulis state apa pun. Interpolasi bersifat visual
// saja (authoritative:false). drawFrame menerima ctx
// duck-typed (canvas 2d-like) dan hanya menggambar.
import { canonicalClone } from '../../shared/utilities/stable-stringify.js';
import { resolveAsset, FALLBACK_ASSET_ID } from './asset-manifest.js';

export const DEFAULT_CAMERA = Object.freeze({ x: 0, y: 0 });
export const DEFAULT_VIEWPORT = Object.freeze({ widthTiles: 16, heightTiles: 12 });
export const DEFAULT_ENTITY_TYPE = 'character';

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function intOr(value, fallback) {
  return Number.isSafeInteger(value) ? value : fallback;
}

/**
 * interpolateSpritePosition(from, to, alphaMilli): posisi visual
 * pecahan antara dua tile. Selalu authoritative:false — hasil
 * tak pernah boleh dipakai sebagai state simulasi.
 */
export function interpolateSpritePosition(from, to, alphaMilli) {
  const alpha = Math.min(1000, Math.max(0, Number.isSafeInteger(alphaMilli) ? alphaMilli : 0));
  return Object.freeze({
    x: from.x + ((to.x - from.x) * alpha) / 1000,
    y: from.y + ((to.y - from.y) * alpha) / 1000,
    authoritative: false,
  });
}

/**
 * buildFrame(readModel, options{manifest?, camera?, viewport?,
 * entityVisuals?, entityType?}): frame deterministik.
 * Entitas tanpa posisi tercatat di unpositionedEntityIds
 * (jujur — tidak dikarang posisinya).
 */
export function buildFrame(readModel, options = {}) {
  if (!isPlainObject(readModel) || readModel.kind !== 'world-read-model') {
    throw new TypeError('buildFrame: readModel wajib WorldReadModel dari buildWorldReadModel');
  }
  const camera = {
    x: intOr(options.camera?.x, DEFAULT_CAMERA.x),
    y: intOr(options.camera?.y, DEFAULT_CAMERA.y),
  };
  const viewport = {
    widthTiles: Math.max(1, intOr(options.viewport?.widthTiles, DEFAULT_VIEWPORT.widthTiles)),
    heightTiles: Math.max(1, intOr(options.viewport?.heightTiles, DEFAULT_VIEWPORT.heightTiles)),
  };
  const entityType = typeof options.entityType === 'string' && options.entityType.trim().length > 0
    ? options.entityType : DEFAULT_ENTITY_TYPE;
  const visuals = isPlainObject(options.entityVisuals) ? options.entityVisuals : {};
  const manifest = options.manifest && typeof options.manifest.get === 'function'
    ? options.manifest : null;

  const mapIdFilter = typeof options.mapId === 'string' && options.mapId.trim().length > 0
    ? options.mapId : null;
  const occupantsByCoord = new Map();
  for (const occupancy of (Array.isArray(readModel.occupancies) ? readModel.occupancies : [])) {
    if (!occupancy || !Array.isArray(occupancy.entityIds)) continue;
    if (mapIdFilter !== null && occupancy.mapId !== mapIdFilter) continue;
    const key = occupancy.x + '|' + occupancy.y;
    occupantsByCoord.set(key, [...(occupantsByCoord.get(key) ?? []), ...occupancy.entityIds].sort());
  }
  const tiles = [];
  for (let y = camera.y; y < camera.y + viewport.heightTiles; y += 1) {
    for (let x = camera.x; x < camera.x + viewport.widthTiles; x += 1) {
      tiles.push(Object.freeze({
        x, y,
        screenX: x - camera.x,
        screenY: y - camera.y,
        occupantIds: Object.freeze([...(occupantsByCoord.get(x + '|' + y) ?? [])]),
      }));
    }
  }

  const sprites = [];
  const unpositionedEntityIds = [];
  for (const character of (Array.isArray(readModel.characters) ? readModel.characters : [])) {
    if (!character.position) {
      unpositionedEntityIds.push(character.characterId);
      continue;
    }
    const visual = visuals[character.characterId] ?? {};
    const state = typeof visual.state === 'string' && visual.state.trim().length > 0
      ? visual.state : (character.status ?? 'unknown');
    const direction = typeof visual.direction === 'string' && visual.direction.trim().length > 0
      ? visual.direction : 'south';
    const resolved = manifest
      ? resolveAsset(manifest, { entityType, state, direction })
      : { assetId: FALLBACK_ASSET_ID, fallback: true };
    const { x, y } = character.position;
    sprites.push(Object.freeze({
      entityId: character.characterId,
      assetId: resolved.assetId,
      fallback: resolved.fallback,
      state, direction,
      tileX: x, tileY: y,
      screenX: x - camera.x,
      screenY: y - camera.y,
      visible: x >= camera.x && x < camera.x + viewport.widthTiles
        && y >= camera.y && y < camera.y + viewport.heightTiles,
    }));
  }
  sprites.sort((a, b) => (a.entityId < b.entityId ? -1 : 1));
  return Object.freeze({
    tick: readModel.tick,
    revision: readModel.revision,
    worldId: readModel.worldId,
    camera: Object.freeze({ ...camera }),
    viewport: Object.freeze({ ...viewport }),
    tiles: Object.freeze(tiles),
    sprites: Object.freeze(sprites),
    unpositionedEntityIds: Object.freeze(unpositionedEntityIds.sort()),
  });
}

/**
 * drawFrame(ctx, frame, options{tileSize?}): menggambar frame ke
 * ctx duck-typed {fillRect, fillStyle}. Hanya membaca frame.
 */
export function drawFrame(ctx, frame, options = {}) {
  if (!ctx || typeof ctx.fillRect !== 'function') {
    throw new TypeError('drawFrame: ctx wajib menyediakan fillRect (canvas 2d-like)');
  }
  if (!isPlainObject(frame) || !Array.isArray(frame.tiles) || !Array.isArray(frame.sprites)) {
    throw new TypeError('drawFrame: frame wajib hasil buildFrame');
  }
  const tileSize = Math.max(1, intOr(options.tileSize, 32));
  for (const tile of frame.tiles) {
    ctx.fillStyle = tile.occupantIds.length > 0 ? '#8a7a5a' : '#33475b';
    ctx.fillRect(tile.screenX * tileSize, tile.screenY * tileSize, tileSize, tileSize);
  }
  for (const sprite of frame.sprites) {
    if (!sprite.visible) continue;
    ctx.fillStyle = sprite.fallback ? '#ff00ff' : '#e8d8a0';
    ctx.fillRect(sprite.screenX * tileSize, sprite.screenY * tileSize, tileSize, tileSize);
  }
  return canonicalClone({ drawnTiles: frame.tiles.length, drawnSprites: frame.sprites.filter(s => s.visible).length });
}
