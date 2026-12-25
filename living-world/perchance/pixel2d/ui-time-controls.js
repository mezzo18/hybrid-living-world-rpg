// Pixel2D Time Controls (Blueprint v1.4 §89.3, batch B12):
// kontrol waktu UI memanggil SessionDriver/WorldRuntime —
// TIDAK PERNAH WorldManager clock secara langsung. Deskriptor
// tombol murni diturunkan dari status sesi; pending tidak
// pernah digabung dengan committed.
import { canonicalClone } from '../../shared/utilities/stable-stringify.js';

export const TIME_CONTROL_BUTTONS = Object.freeze(['play', 'pause', 'resume', 'sleep']);

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/**
 * describeTimeControls({sessionStatus, pendingSleep?}):
 * deskriptor tombol presentasi murni.
 * STOPPED→play; ACTIVE→pause+sleep; PAUSED→resume.
 */
export function describeTimeControls(input = {}) {
  const status = isPlainObject(input) && typeof input.sessionStatus === 'string'
    ? input.sessionStatus : 'STOPPED';
  const enabled = {
    play: status === 'STOPPED',
    pause: status === 'ACTIVE',
    resume: status === 'PAUSED',
    sleep: status === 'ACTIVE',
  };
  return Object.freeze(TIME_CONTROL_BUTTONS.map(id => Object.freeze({
    id,
    label: id === 'play' ? 'Play' : id === 'pause' ? 'Pause' : id === 'resume' ? 'Resume' : 'Sleep',
    enabled: enabled[id],
  })));
}

/**
 * createTimeControls({sessionDriver, activityId?}): delegasi ke
 * SessionDriver saja. Tanpa driver → hasil gagal deterministik
 * SESSION_DRIVER_MISSING (tanpa fallback ke clock manager).
 */
export function createTimeControls(options = {}) {
  const driver = isPlainObject(options) ? options.sessionDriver : null;
  const hasDriver = !!driver
    && typeof driver.getStatus === 'function'
    && typeof driver.start === 'function'
    && typeof driver.pause === 'function'
    && typeof driver.resume === 'function'
    && typeof driver.advancePlayerActivity === 'function';
  let sleepSeq = 0;
  const missing = () => ({ ok: false, reason: 'SESSION_DRIVER_MISSING' });
  return Object.freeze({
    pressPlay() {
      if (!hasDriver) return missing();
      return canonicalClone(driver.start());
    },
    pressPause() {
      if (!hasDriver) return missing();
      return canonicalClone(driver.pause());
    },
    pressResume() {
      if (!hasDriver) return missing();
      return canonicalClone(driver.resume());
    },
    /** Sleep = advancePlayerActivity lewat runtime sesi (cause PLAYER_ACTIVITY). */
    pressSleep(minutes, extra = {}) {
      if (!hasDriver) return missing();
      sleepSeq += 1;
      return canonicalClone(driver.advancePlayerActivity({
        minutes,
        activityId: extra.activityId ?? 'pixel2d-sleep',
        idempotencyKey: extra.idempotencyKey ?? 'pixel2d-sleep-' + sleepSeq,
      }));
    },
    getButtons() {
      const status = hasDriver ? driver.getStatus().status : 'STOPPED';
      return describeTimeControls({ sessionStatus: status });
    },
  });
}
