// Pixel2D Input Adapter (Blueprint v1.4 §89.3/§89.1, batch B12):
// memetakan input keyboard/UI menjadi PlayerIntent yang sama
// dengan jalur NPC (§89.1) — adapter tidak pernah menulis state.
// issuedAtTick selalu diambil dari read model dunia oleh
// pemanggil (bukan timestamp perangkat); inputSeq strictly
// increasing per adapter/player; intentId deterministik
// `${playerId}:${inputSeq}`.
import { canonicalClone } from '../../shared/utilities/stable-stringify.js';
import { createPlayerIntent } from '../../player/public-api.js';
import { findMap } from '../../spatial/public-api.js';
import { findEntityPosition } from '../../spatial/public-api.js';
import {
  advanceMovement, cancelMovement, createMovementId, findMovement,
  startMovement, stepDurationTicks,
} from '../../spatial/public-api.js';
import { createManagerReadView } from '../../core/system-read-view.js';

export const DEFAULT_KEYMAP = Object.freeze({
  moveNorth: 'ArrowUp',
  moveSouth: 'ArrowDown',
  moveWest: 'ArrowLeft',
  moveEast: 'ArrowRight',
  interact: 'e',
  inspect: 'i',
  journal: 'j',
  pause: ' ',
});
export const DIRECTION_KEYS = Object.freeze({
  moveNorth: 'north', moveSouth: 'south', moveWest: 'west', moveEast: 'east',
});
const WASD_ALTERNATES = Object.freeze({
  moveNorth: 'w', moveSouth: 's', moveWest: 'a', moveEast: 'd',
});

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}
function keyMatches(eventKey, mappedKey) {
  if (typeof eventKey !== 'string' || typeof mappedKey !== 'string') return false;
  if (mappedKey.length > 1) return eventKey === mappedKey;
  return eventKey.toLowerCase() === mappedKey.toLowerCase();
}

/**
 * createPixel2DInputAdapter({playerId, clientContextVersion?,
 * keymap?}): keymap kustom menimpa default per aksi.
 * handleKey(eventLike, context) → PlayerIntent | null.
 * eventLike {key, ctrlKey?, metaKey?, altKey?} (duck-typed DOM).
 * context {issuedAtTick, targetRef?, parameters?}.
 */
export function createPixel2DInputAdapter(options = {}) {
  if (!isPlainObject(options) || !isNonEmptyString(options.playerId)) {
    throw new TypeError('createPixel2DInputAdapter: options.playerId wajib string tidak kosong');
  }
  const customActions = new Set(isPlainObject(options.keymap) ? Object.keys(options.keymap) : []);
  const keymap = {
    ...DEFAULT_KEYMAP,
    ...(isPlainObject(options.keymap) ? options.keymap : {}),
  };
  let nextSeq = 1;
  const adapter = {
    get nextInputSeq() { return nextSeq; },
    get keymap() { return Object.freeze({ ...keymap }); },
    handleKey(eventLike, context = {}) {
      if (!isPlainObject(eventLike) || typeof eventLike.key !== 'string') return null;
      if (eventLike.ctrlKey || eventLike.metaKey || eventLike.altKey) return null;
      if (!Number.isSafeInteger(context.issuedAtTick) || context.issuedAtTick < 0) {
        throw new TypeError('handleKey: context.issuedAtTick wajib integer >= 0 dari read model dunia');
      }
      let intentType = null;
      let parameters = canonicalClone(isPlainObject(context.parameters) ? context.parameters : {});
      for (const [action, direction] of Object.entries(DIRECTION_KEYS)) {
        const matchesMapped = keyMatches(eventLike.key, keymap[action]);
        const matchesWasd = !customActions.has(action)
          && typeof WASD_ALTERNATES[action] === 'string'
          && eventLike.key.toLowerCase() === WASD_ALTERNATES[action];
        if (matchesMapped || matchesWasd) {
          intentType = 'move-to';
          parameters = { ...parameters, direction };
          break;
        }
      }
      if (intentType === null && keyMatches(eventLike.key, keymap.interact)) intentType = 'interact';
      else if (intentType === null && keyMatches(eventLike.key, keymap.inspect)) {
        intentType = 'inspect';
        parameters = { ...parameters, view: 'inspect' };
      } else if (intentType === null && keyMatches(eventLike.key, keymap.journal)) {
        intentType = 'inspect';
        parameters = { ...parameters, view: 'journal' };
      } else if (intentType === null && (keyMatches(eventLike.key, keymap.pause) || eventLike.key === 'Spacebar')) {
        intentType = 'pause';
      }
      if (intentType === null) return null;
      const intent = createPlayerIntent({
        intentId: options.playerId + ':' + nextSeq,
        playerId: options.playerId,
        inputSeq: nextSeq,
        issuedAtTick: context.issuedAtTick,
        intentType,
        targetRef: context.targetRef ?? null,
        parameters,
        clientContextVersion: options.clientContextVersion ?? 'pixel2d-v1',
      });
      nextSeq += 1;
      return intent;
    },
    /** Tombol UI non-keyboard: pause/resume/sleep lewat intent yang sama. */
    handleButton(action, context = {}) {
      const allowed = { pause: 'pause', resume: 'resume', sleep: 'sleep', inspect: 'inspect' };
      if (!Object.prototype.hasOwnProperty.call(allowed, action)) return null;
      if (!Number.isSafeInteger(context.issuedAtTick) || context.issuedAtTick < 0) {
        throw new TypeError('handleButton: context.issuedAtTick wajib integer >= 0 dari read model dunia');
      }
      const intent = createPlayerIntent({
        intentId: options.playerId + ':' + nextSeq,
        playerId: options.playerId,
        inputSeq: nextSeq,
        issuedAtTick: context.issuedAtTick,
        intentType: allowed[action],
        targetRef: context.targetRef ?? null,
        parameters: canonicalClone(isPlainObject(context.parameters) ? context.parameters : {}),
        clientContextVersion: options.clientContextVersion ?? 'pixel2d-v1',
      });
      nextSeq += 1;
      return intent;
    },
  };
  return Object.freeze(adapter);
}

export const STEP_MOVE_DELTAS = Object.freeze({
  north: Object.freeze([0, -1]), south: Object.freeze([0, 1]),
  west: Object.freeze([-1, 0]), east: Object.freeze([1, 0]),
});

/**
 * createStepMoveExecutor(options{speedMmPerTick?}): executor
 * PlayerIntent resmi untuk SATU langkah keyboard (koreksi Tahap E).
 * Gerakan berjalan lewat B8 Movement (startMovement +
 * advanceMovement) — placeEntity BUKAN relokasi (canOccupy menolak
 * ENTITY_ELSEWHERE), jadi hanya movement yang memindahkan aktor
 * terpasang secara sah & replayable. Speed default = tileSizeMm
 * peta (durasi 1 tick/langkah). Label tick movement dibuat unik
 * per (entity,state) karena ID movement diturunkan dari
 * (entityId, startedTick) dan beberapa langkah dapat terjadi
 * pada tick dunia yang sama (key-press tidak memajukan jam).
 * Hasil: {ok:true, detail{to,movementId}} |
 * {ok:false, reason} — kegagalan TIDAK mengubah posisi; langkah
 * terblokir (okupan) dibatalkan agar intent berikutnya dapat
 * mencoba lagi. Executor bukan wewenang waktu: ia tidak pernah
 * memajukan clock dunia.
 */
export function createStepMoveExecutor(options = {}) {
  if (!isPlainObject(options)) {
    throw new TypeError('createStepMoveExecutor: options wajib plain object');
  }
  if (options.speedMmPerTick !== undefined
    && (!Number.isSafeInteger(options.speedMmPerTick) || options.speedMmPerTick < 1)) {
    throw new RangeError('createStepMoveExecutor: speedMmPerTick wajib integer >= 1');
  }
  return function pixelStepMoveExecutor(manager, intent) {
    const direction = intent?.parameters?.direction;
    const delta = STEP_MOVE_DELTAS[direction];
    if (!delta || intent.intentType !== 'move-to') {
      return { ok: false, reason: 'NOT_A_MOVE_INTENT' };
    }
    // Koreksi Tahap G: posisi/peta/label dibaca lewat SystemReadView
    // player-engine (domain spasial terdeklarasi), bukan state penuh.
    const { view } = createManagerReadView(manager, 'player-engine');
    const routes = view.read('spatial.routes');
    const state = {
      maps: view.read('spatial.maps'),
      occupancies: view.read('spatial.occupancy'),
      movements: routes.movements,
      currentTime: view.read('world.time').currentTime,
    };
    const pos = findEntityPosition(state, intent.playerId);
    if (!pos) return { ok: false, reason: 'PLAYER_NOT_PLACED' };
    const map = findMap(state, pos.mapId);
    if (!map) return { ok: false, reason: 'MAP_NOT_FOUND' };
    const dest = { x: pos.x + delta[0], y: pos.y + delta[1] };
    const speed = options.speedMmPerTick ?? map.tileSizeMm;
    let label = state.currentTime.tick;
    while (findMovement(state, createMovementId(intent.playerId, label))) label += 1;
    const started = startMovement(manager, intent.playerId,
      [{ x: pos.x, y: pos.y }, dest], { speedMmPerTick: speed, tick: label });
    if (!started.ok) return { ok: false, reason: started.reason };
    const advanced = advanceMovement(manager, intent.playerId,
      stepDurationTicks(map.tileSizeMm, speed), { tick: label });
    if (!advanced.ok) {
      try { cancelMovement(manager, intent.playerId); } catch { /* posisi tetap otoritatif */ }
      return { ok: false, reason: advanced.reason, detail: { blockedAt: dest } };
    }
    return {
      ok: true,
      detail: { to: { mapId: pos.mapId, x: dest.x, y: dest.y }, movementId: advanced.movement?.id ?? null },
    };
  };
}
