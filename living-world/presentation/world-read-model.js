// WorldReadModel (Blueprint v1.4 §89.3, batch B12): snapshot
// read-only immutable dari committed state untuk presentasi.
// Read model HANYA diperbarui setelah revision ter-commit;
// status pending (perintah UI yang belum ter-commit) TERPISAH
// tegas dari model committed. Modul ini tidak pernah menulis
// WorldState — store bersifat caller-held presentasi.
import { canonicalClone } from '../shared/utilities/stable-stringify.js';

export const READ_MODEL_KIND = 'world-read-model';
export const READ_MODEL_SCHEMA_VERSION = 1;

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function deepFreeze(value) {
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
    return Object.freeze(value);
  }
  if (isPlainObject(value)) {
    for (const item of Object.values(value)) deepFreeze(item);
    return Object.freeze(value);
  }
  return value;
}
function characterViews(state) {
  const positionByEntity = new Map();
  for (const occupancy of (Array.isArray(state.occupancies) ? state.occupancies : [])) {
    if (!occupancy || !Array.isArray(occupancy.entityIds)) continue;
    for (const entityId of occupancy.entityIds) {
      positionByEntity.set(entityId, { mapId: occupancy.mapId, x: occupancy.x, y: occupancy.y });
    }
  }
  const lifeById = new Map((Array.isArray(state.lifeStatesV2) ? state.lifeStatesV2 : [])
    .map(entry => [entry && entry.characterId, entry]));
  return (Array.isArray(state.characters) ? state.characters : [])
    .filter(c => c && c.identity && typeof c.identity.id === 'string')
    .map(c => {
      const life = lifeById.get(c.identity.id);
      return {
        characterId: c.identity.id,
        name: typeof c.identity.name === 'string' ? c.identity.name : null,
        status: life && life.status ? life.status : 'unknown',
        position: positionByEntity.get(c.identity.id) ?? null,
      };
    })
    .sort((a, b) => (a.characterId < b.characterId ? -1 : 1));
}
function pickSorted(state, field) {
  return canonicalClone(Array.isArray(state[field]) ? state[field] : []);
}

/**
 * buildWorldReadModel(state, options{engineVersion?}): proyeksi
 * murni committed state → model beku mendalam (deep-frozen).
 * Revision & tick diambil dari state sekarang; model yang lebih
 * tua dari state ditandai basi oleh assertReadModelFresh.
 */
export function buildWorldReadModel(state, options = {}) {
  if (!isPlainObject(state)) throw new TypeError('buildWorldReadModel: state wajib plain object');
  const model = {
    kind: READ_MODEL_KIND,
    schemaVersion: READ_MODEL_SCHEMA_VERSION,
    worldId: state.worldId ?? null,
    engineVersion: options.engineVersion ?? null,
    tick: state.currentTime && Number.isSafeInteger(state.currentTime.tick) ? state.currentTime.tick : null,
    revision: Number.isSafeInteger(state.revision) ? state.revision : 0,
    characters: characterViews(state),
    questInstances: pickSorted(state, 'questInstances'),
    conflictCases: pickSorted(state, 'conflictCases'),
    wars: pickSorted(state, 'wars'),
    weatherStates: pickSorted(state, 'weatherStates'),
    worldFlags: pickSorted(state, 'worldFlags'),
    occupancies: pickSorted(state, 'occupancies'),
    // Koreksi Tahap E: peta dunia (termasuk tiles) agar presentasi Pixel2D
    // menampilkan data dunia aktual dari committed state, bukan grid khayalan.
    maps: pickSorted(state, 'maps'),
  };
  return deepFreeze(model);
}

/** assertReadModelFresh: throw bila revision model ≠ revision state (basi). */
export function assertReadModelFresh(model, state) {
  if (!isPlainObject(model) || model.kind !== READ_MODEL_KIND) {
    throw new TypeError('assertReadModelFresh: model wajib WorldReadModel');
  }
  const currentRevision = Number.isSafeInteger(state?.revision) ? state.revision : 0;
  if (model.revision !== currentRevision) {
    const err = new Error('READ_MODEL_STALE: read model revision ' + model.revision
      + ' ≠ committed revision ' + currentRevision);
    err.code = 'READ_MODEL_STALE';
    throw err;
  }
  return true;
}

export function getCharacterView(model, characterId) {
  if (!isPlainObject(model) || !Array.isArray(model.characters)) return null;
  const found = model.characters.find(c => c && c.characterId === characterId);
  return found ?? null;
}

/**
 * createWorldReadModelStore(manager, options): store presentasi
 * caller-held. update() membangun ulang hanya bila revision
 * committed berubah (identitas model sama bila tak berubah).
 * Pending commands dicatat terpisah dan TIDAK PERNAH ikut ke
 * dalam model committed.
 */
export function createWorldReadModelStore(manager, options = {}) {
  if (!manager || typeof manager.getState !== 'function') {
    throw new TypeError('createWorldReadModelStore: manager wajib menyediakan getState()');
  }
  let current = buildWorldReadModel(manager.getState(), options);
  const pending = new Map();
  const store = {
    update() {
      const state = manager.getState();
      const revision = Number.isSafeInteger(state.revision) ? state.revision : 0;
      if (revision === current.revision) return current;
      current = buildWorldReadModel(state, options);
      return current;
    },
    getCurrent() {
      return current;
    },
    /** Catat perintah yang diajukan UI tetapi belum ter-commit (pending). */
    setPending(intentId, label) {
      if (typeof intentId !== 'string' || intentId.trim().length === 0) {
        throw new TypeError('setPending: intentId wajib string tidak kosong');
      }
      pending.set(intentId, String(label ?? intentId));
      return store.getStatus();
    },
    clearPending(intentId) {
      pending.delete(intentId);
      return store.getStatus();
    },
    /** Status UI: committed (revision/tick model) vs pending (terpisah). */
    getStatus() {
      return Object.freeze({
        committed: Object.freeze({
          revision: current.revision,
          tick: current.tick,
          worldId: current.worldId,
        }),
        pending: Object.freeze([...pending.entries()]
          .map(([intentId, label]) => Object.freeze({ intentId, label }))
          .sort((a, b) => (a.intentId < b.intentId ? -1 : 1))),
      });
    },
  };
  return Object.freeze(store);
}
