// Helper assertion kecil untuk harness tes M0 (tanpa dependensi eksternal).
import { stableStringify } from '../shared/utilities/stable-stringify.js';

export function assert(condition, message) {
  if (!condition) throw new Error(message || 'assert gagal');
}

export function assertEqual(actual, expected, message) {
  if (!Object.is(actual, expected)) {
    throw new Error((message || 'tidak sama') + ' — expected: ' + JSON.stringify(expected) + ', actual: ' + JSON.stringify(actual));
  }
}

export function assertDeepEqual(actual, expected, message) {
  const a = stableStringify(actual);
  const e = stableStringify(expected);
  if (a !== e) {
    throw new Error((message || 'deep equal gagal') + '\n  expected: ' + e.slice(0, 400) + '\n  actual:   ' + a.slice(0, 400));
  }
}

export function assertNotDeepEqual(actual, expected, message) {
  if (stableStringify(actual) === stableStringify(expected)) {
    throw new Error(message || 'harusnya berbeda, tetapi sama persis');
  }
}

export function assertThrows(fn, messagePart, message) {
  try {
    fn();
  } catch (err) {
    if (messagePart && !String((err && err.message) ?? err).includes(messagePart)) {
      throw new Error((message || 'pesan error tidak cocok') + ' — dapat: ' + String((err && err.message) ?? err));
    }
    return err;
  }
  throw new Error(message || 'harusnya melempar error, tetapi tidak');
}
