// Event Bus (Blueprint §1, §4): jalur komunikasi antar-sistem setelah transaksi
// ter-commit. Urutan handler deterministik (= urutan registrasi), handler topik
// eksak dijalankan sebelum wildcard '*'. Error satu handler diisolasi & dicatat,
// tidak menghentikan handler lain maupun membatalkan transaksi yang sudah commit.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';

export class EventBus {
  constructor() {
    this._handlers = new Map(); // pattern -> handler[]
    this.errors = [];           // { eventId, message } — diagnostik, bukan state dunia
  }

  subscribe(pattern, handler) {
    if (typeof pattern !== 'string' || pattern.length === 0) throw new TypeError('EventBus.subscribe: pattern harus string tidak kosong');
    if (typeof handler !== 'function') throw new TypeError('EventBus.subscribe: handler harus fungsi');
    let list = this._handlers.get(pattern);
    if (!list) { list = []; this._handlers.set(pattern, list); }
    list.push(handler);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      const i = list.indexOf(handler);
      if (i >= 0) list.splice(i, 1);
    };
  }

  once(pattern, handler) {
    const unsubscribe = this.subscribe(pattern, (...args) => {
      unsubscribe();
      return handler(...args);
    });
    return unsubscribe;
  }

  /**
   * Terbitkan event yang SUDAH ter-commit. Handler menerima clone event & state
   * sehingga tidak bisa memutasi state dunia lewat bus.
   * @returns {{ok: boolean, value?: unknown, error?: string}[]}
   */
  publish(event, state) {
    const listeners = [
      ...(this._handlers.get(event && event.type) || []),
      ...(this._handlers.get('*') || []),
    ];
    const results = [];
    for (const handler of listeners) {
      try {
        results.push({ ok: true, value: handler(canonicalClone(event), state ? canonicalClone(state) : undefined) });
      } catch (err) {
        const message = String((err && err.message) ?? err);
        this.errors.push({ eventId: event && event.id, message });
        results.push({ ok: false, error: message });
      }
    }
    return results;
  }

  listenerCount(pattern) {
    if (pattern === undefined) {
      let n = 0;
      for (const list of this._handlers.values()) n += list.length;
      return n;
    }
    return (this._handlers.get(pattern) || []).length;
  }

  clear(pattern) {
    if (pattern === undefined) this._handlers.clear();
    else this._handlers.delete(pattern);
    this.errors = [];
  }
}
