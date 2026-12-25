// Pixel2D Input Adapter (Blueprint v1.4 §89.3/§89.1, batch B12):
// memetakan input keyboard/UI menjadi PlayerIntent yang sama
// dengan jalur NPC (§89.1) — adapter tidak pernah menulis state.
// issuedAtTick selalu diambil dari read model dunia oleh
// pemanggil (bukan timestamp perangkat); inputSeq strictly
// increasing per adapter/player; intentId deterministik
// `${playerId}:${inputSeq}`.
import { canonicalClone } from '../../shared/utilities/stable-stringify.js';
import { createPlayerIntent } from '../../player/player-engine.js';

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
