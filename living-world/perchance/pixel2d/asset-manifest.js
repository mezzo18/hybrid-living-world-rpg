// Asset Manifest (Blueprint v1.4 §89.3, batch B12): pemetaan
// stabil (entityType, state, direction) → assetId. Asset yang
// hilang memakai placeholder fallback deterministik yang sama
// untuk semua pemanggil (tidak pernah acak/sesi-dependen).
import { canonicalClone } from '../../shared/utilities/stable-stringify.js';

export const ASSET_ENTRY_FIELDS = Object.freeze(['entityType', 'state', 'direction', 'assetId']);
export const ASSET_DIRECTIONS = Object.freeze(['north', 'south', 'east', 'west']);
export const FALLBACK_ASSET_ID = 'asset:fallback-placeholder';

function isPlainObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function isNonEmptyString(v) {
  return typeof v === 'string' && v.trim().length > 0;
}
function codedError(code, message) {
  const err = new Error(code + ': ' + message);
  err.code = code;
  return err;
}
function assetKey(entityType, state, direction) {
  return entityType + '|' + state + '|' + direction;
}

export function validateAssetEntry(entry, path = 'assetEntry') {
  const errors = [];
  if (!isPlainObject(entry)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: entry === null ? 'null' : typeof entry }] };
  }
  for (const key of Object.keys(entry)) {
    if (!ASSET_ENTRY_FIELDS.includes(key)) {
      errors.push({ path: path + '.' + key, expected: 'tidak ada (schema tertutup)', actual: 'field asing' });
    }
  }
  for (const field of ['entityType', 'state', 'direction', 'assetId']) {
    if (!isNonEmptyString(entry[field])) {
      errors.push({ path: path + '.' + field, expected: 'string tidak kosong', actual: entry[field] });
    }
  }
  if (!ASSET_DIRECTIONS.includes(entry.direction)) {
    errors.push({ path: path + '.direction', expected: ASSET_DIRECTIONS.join('|'), actual: entry.direction });
  }
  return { valid: errors.length === 0, errors };
}

/**
 * createAssetManifest(entries, options{fallbackAssetId?}):
 * entries [{entityType, state, direction, assetId}] unik per kunci.
 */
export function createAssetManifest(entries = [], options = {}) {
  if (!Array.isArray(entries)) throw new TypeError('createAssetManifest: entries wajib array');
  const byKey = new Map();
  for (const entry of entries) {
    const check = validateAssetEntry(entry);
    if (!check.valid) {
      throw codedError('ASSET_MANIFEST_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    }
    const key = assetKey(entry.entityType, entry.state, entry.direction);
    if (byKey.has(key)) throw codedError('ASSET_DUPLICATE', 'entri manifest duplikat: ' + key);
    byKey.set(key, Object.freeze({ ...entry }));
  }
  const fallbackAssetId = isNonEmptyString(options.fallbackAssetId)
    ? options.fallbackAssetId : FALLBACK_ASSET_ID;
  return Object.freeze({
    fallbackAssetId,
    get(entityType, state, direction) {
      return byKey.get(assetKey(entityType, state, direction)) ?? null;
    },
    has(entityType, state, direction) {
      return byKey.has(assetKey(entityType, state, direction));
    },
    list() {
      return canonicalClone([...byKey.values()]
        .sort((a, b) => assetKey(a.entityType, a.state, a.direction) < assetKey(b.entityType, b.state, b.direction) ? -1 : 1));
    },
  });
}

/**
 * resolveAsset(manifest, visual): visual {entityType, state,
 * direction} → {assetId, fallback}. Tak ada entri → placeholder
 * deterministik manifest.fallbackAssetId (fallback:true).
 */
export function resolveAsset(manifest, visual) {
  if (!manifest || typeof manifest.get !== 'function') {
    throw new TypeError('resolveAsset: manifest wajib dari createAssetManifest');
  }
  if (!isPlainObject(visual)) throw new TypeError('resolveAsset: visual wajib {entityType, state, direction}');
  const direction = ASSET_DIRECTIONS.includes(visual.direction) ? visual.direction : 'south';
  const entry = manifest.get(visual.entityType, visual.state, direction)
    ?? manifest.get(visual.entityType, visual.state, 'south');
  if (entry) return Object.freeze({ assetId: entry.assetId, fallback: false });
  return Object.freeze({ assetId: manifest.fallbackAssetId ?? FALLBACK_ASSET_ID, fallback: true });
}
