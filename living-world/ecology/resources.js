// Resources & habitat (Blueprint v1.4 §86.1/86.3, batch B10):
// regenerasi rasional integer identik gaya NeedState —
// quantity = min(capacity, quantity + floor((rate×Δ + remainder)/
// denominator)); remainder dibersihkan saat capacity penuh;
// harvest atomik tanpa overdraw; depleted iff quantity 0. Ecology
// tidak memutasi health karakter — hanya ENVIRONMENTAL_CONDITION_
// CHANGED-style records lewat HABITAT_STRESS_CHANGED untuk dibaca
// pemilik lain. Event RESOURCE_NODE_CREATED/HABITAT_CREATED
// ditambahkan karena §86.4 tidak mendaftarnya (audit).
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const RESOURCE_NODE_FIELDS = Object.freeze([
  'id', 'regionId', 'resourceType', 'quantityMilli', 'capacityMilli',
  'regenerationNumerator', 'regenerationDenominator', 'remainder',
  'depleted', 'updatedTick',
]);
export const HABITAT_FIELDS = Object.freeze([
  'id', 'regionId', 'biomeId', 'carryingCapacity', 'stressMilli', 'tags',
]);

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
function err(errors, path, expected, actual) {
  errors.push({ path, expected, actual });
}
function assertManager(manager, fn) {
  if (!manager || typeof manager.getState !== 'function' || typeof manager.dispatchNew !== 'function') {
    throw new TypeError(fn + ': manager wajib WorldManager (dengan getState/dispatchNew)');
  }
}

export function validateResourceNode(node, path = 'resourceNode') {
  const errors = [];
  if (!isPlainObject(node)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: node === null ? 'null' : typeof node }] };
  }
  for (const key of Object.keys(node)) {
    if (!RESOURCE_NODE_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of RESOURCE_NODE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(node, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  for (const field of ['id', 'regionId', 'resourceType']) {
    if (!isNonEmptyString(node[field])) err(errors, path + '.' + field, 'string tidak kosong', node[field]);
  }
  if (!Number.isSafeInteger(node.quantityMilli) || node.quantityMilli < 0) {
    err(errors, path + '.quantityMilli', 'integer >= 0', node.quantityMilli);
  }
  if (!Number.isSafeInteger(node.capacityMilli) || node.capacityMilli < 0) {
    err(errors, path + '.capacityMilli', 'integer >= 0', node.capacityMilli);
  }
  if (Number.isSafeInteger(node.quantityMilli) && Number.isSafeInteger(node.capacityMilli)
    && node.quantityMilli > node.capacityMilli) {
    err(errors, path + '.quantityMilli', '<= capacityMilli', node.quantityMilli);
  }
  if (!Number.isSafeInteger(node.regenerationNumerator) || node.regenerationNumerator < 0) {
    err(errors, path + '.regenerationNumerator', 'integer >= 0', node.regenerationNumerator);
  }
  if (!Number.isSafeInteger(node.regenerationDenominator) || node.regenerationDenominator < 1) {
    err(errors, path + '.regenerationDenominator', 'integer >= 1', node.regenerationDenominator);
  }
  if (!Number.isSafeInteger(node.remainder) || node.remainder < 0
    || (Number.isSafeInteger(node.regenerationDenominator) && node.regenerationDenominator > 0
      && node.remainder >= node.regenerationDenominator)) {
    err(errors, path + '.remainder', '0 <= remainder < denominator', node.remainder);
  }
  if (typeof node.depleted !== 'boolean') {
    err(errors, path + '.depleted', 'boolean', node.depleted);
  } else if (Number.isSafeInteger(node.quantityMilli) && node.depleted !== (node.quantityMilli === 0)) {
    err(errors, path + '.depleted', 'true iff quantityMilli = 0', node.depleted);
  }
  if (!Number.isSafeInteger(node.updatedTick) || node.updatedTick < 0) {
    err(errors, path + '.updatedTick', 'integer >= 0', node.updatedTick);
  }
  return { valid: errors.length === 0, errors };
}

export function validateHabitat(habitat, path = 'habitat') {
  const errors = [];
  if (!isPlainObject(habitat)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: habitat === null ? 'null' : typeof habitat }] };
  }
  for (const key of Object.keys(habitat)) {
    if (!HABITAT_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of HABITAT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(habitat, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  for (const field of ['id', 'regionId', 'biomeId']) {
    if (!isNonEmptyString(habitat[field])) err(errors, path + '.' + field, 'string tidak kosong', habitat[field]);
  }
  if (!Number.isSafeInteger(habitat.carryingCapacity) || habitat.carryingCapacity < 0) {
    err(errors, path + '.carryingCapacity', 'integer >= 0', habitat.carryingCapacity);
  }
  if (!Number.isSafeInteger(habitat.stressMilli) || habitat.stressMilli < 0 || habitat.stressMilli > 100000) {
    err(errors, path + '.stressMilli', 'integer 0..100000', habitat.stressMilli);
  }
  if (!Array.isArray(habitat.tags) || habitat.tags.some(t => !isNonEmptyString(t))
    || new Set(habitat.tags).size !== habitat.tags.length) {
    err(errors, path + '.tags', 'array string unik', habitat.tags);
  }
  return { valid: errors.length === 0, errors };
}

export function getResourceNode(state, nodeId) {
  const found = (Array.isArray(state.resourceNodes) ? state.resourceNodes : [])
    .find(n => n && n.id === nodeId);
  return found ? canonicalClone(found) : null;
}
export function getHabitat(state, habitatId) {
  const found = (Array.isArray(state.habitats) ? state.habitats : [])
    .find(h => h && h.id === habitatId);
  return found ? canonicalClone(found) : null;
}

function upsertNode(draft, node) {
  const check = validateResourceNode(node);
  if (!check.valid) throw codedError('RESOURCE_NODE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.resourceNodes)) draft.resourceNodes = [];
  const index = draft.resourceNodes.findIndex(n => n && n.id === node.id);
  if (index >= 0) draft.resourceNodes[index] = canonicalClone(node);
  else draft.resourceNodes.push(canonicalClone(node));
  return canonicalClone(node);
}
function upsertHabitat(draft, habitat) {
  const check = validateHabitat(habitat);
  if (!check.valid) throw codedError('HABITAT_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.habitats)) draft.habitats = [];
  const index = draft.habitats.findIndex(h => h && h.id === habitat.id);
  if (index >= 0) draft.habitats[index] = canonicalClone(habitat);
  else draft.habitats.push(canonicalClone(habitat));
  return canonicalClone(habitat);
}
export function applyResourceNodeToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.node)) {
    throw codedError('RESOURCE_NODE_INVALID', 'payload wajib {node}');
  }
  return upsertNode(draft, payload.node);
}
export function applyHabitatToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.habitat)) {
    throw codedError('HABITAT_INVALID', 'payload wajib {habitat}');
  }
  return upsertHabitat(draft, payload.habitat);
}
export function resourceNodeCreatedReducer(draft, event) { applyResourceNodeToDraft(draft, event.payload); }
export function resourceHarvestedReducer(draft, event) { applyResourceNodeToDraft(draft, event.payload); }
export function resourceRegeneratedReducer(draft, event) { applyResourceNodeToDraft(draft, event.payload); }
export function resourceDepletedReducer(draft, event) { applyResourceNodeToDraft(draft, event.payload); }
export function habitatCreatedReducer(draft, event) { applyHabitatToDraft(draft, event.payload); }
export function habitatStressChangedReducer(draft, event) { applyHabitatToDraft(draft, event.payload); }

export function createResourceNode(manager, input, options = {}) {
  const fn = 'createResourceNode';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib objek');
  const { view, revision } = createManagerReadView(manager, 'ecology-engine');
  const state = {
    resourceNodes: view.read('ecology.resources'),
    currentTime: view.read('world.time').currentTime,
  };
  const node = {
    id: input.id, regionId: input.regionId, resourceType: input.resourceType,
    quantityMilli: input.quantityMilli ?? 0,
    capacityMilli: input.capacityMilli ?? 0,
    regenerationNumerator: input.regenerationNumerator ?? 0,
    regenerationDenominator: input.regenerationDenominator ?? 1,
    remainder: input.remainder ?? 0,
    depleted: (input.quantityMilli ?? 0) === 0,
    updatedTick: options.tick ?? state.currentTime.tick,
  };
  const check = validateResourceNode(node);
  if (!check.valid) throw codedError('RESOURCE_NODE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (getResourceNode(state, node.id)) throw codedError('RESOURCE_NODE_DUPLICATE', 'node sudah ada: ' + node.id);
  const result = dispatchSystemCommand(manager, {
    systemId: 'ecology-engine', reads: ['ecology.resources', 'world.time'], expectedRevision: revision,
    event: {
      type: 'RESOURCE_NODE_CREATED', targetIds: [], causeType: 'SYSTEM',
      payload: { node },
      effects: [{ system: 'ecology-engine', description: 'Node sumber daya ' + node.resourceType + ' dibuat' }],
    },
    mutator: draft => { upsertNode(draft, node); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, node, events: [result.event] };
}

/**
 * harvestResource(manager, nodeId, amountMilli, actorId, options{habitatId?}):
 * atomik tanpa overdraw — jumlah melebihi stok ditolak tanpa event.
 * Habis → RESOURCE_DEPLETED menyusul RESOURCE_HARVESTED.
 */
export function harvestResource(manager, nodeId, amountMilli, actorId, options = {}) {
  const fn = 'harvestResource';
  assertManager(manager, fn);
  if (!Number.isSafeInteger(amountMilli) || amountMilli < 1) {
    throw new RangeError(fn + ': amountMilli wajib integer >= 1');
  }
  if (!isNonEmptyString(actorId)) throw new TypeError(fn + ': actorId wajib string tidak kosong');
  const { view, revision } = createManagerReadView(manager, 'ecology-engine');
  const state = {
    resourceNodes: view.read('ecology.resources'),
    currentTime: view.read('world.time').currentTime,
  };
  const node = getResourceNode(state, nodeId);
  if (!node) throw codedError('RESOURCE_NODE_NOT_FOUND', 'node tidak ditemukan: ' + nodeId);
  if (amountMilli > node.quantityMilli) {
    return { ok: false, reason: 'INSUFFICIENT_RESOURCE', availableMilli: node.quantityMilli, events: [] };
  }
  const tick = options.tick ?? state.currentTime.tick;
  const quantityMilli = node.quantityMilli - amountMilli;
  const after = {
    ...canonicalClone(node), quantityMilli,
    depleted: quantityMilli === 0, updatedTick: tick,
  };
  const events = [];
  const harvested = dispatchSystemCommand(manager, {
    systemId: 'ecology-engine', reads: ['ecology.resources', 'world.time'], expectedRevision: revision,
    event: {
      type: 'RESOURCE_HARVESTED', targetIds: [actorId], causeType: 'SYSTEM',
      payload: { node: after, amountMilli, actorId },
      effects: [{ system: 'ecology-engine', description: actorId + ' memanen ' + amountMilli + 'm ' + node.resourceType }],
    },
    mutator: draft => { upsertNode(draft, after); },
  });
  if (!harvested.ok) return { ok: false, reason: 'DISPATCH_FAILED', result: harvested, events };
  events.push(harvested.event);
  if (after.depleted) {
    const freshDepleted = createManagerReadView(manager, 'ecology-engine');
    const depleted = dispatchSystemCommand(manager, {
      systemId: 'ecology-engine', reads: ['ecology.resources', 'world.time'], expectedRevision: freshDepleted.revision,
      event: {
        type: 'RESOURCE_DEPLETED', targetIds: [actorId], causeType: 'SYSTEM',
        payload: { node: after },
        effects: [{ system: 'ecology-engine', description: 'Node ' + node.resourceType + ' habis' }],
      },
      mutator: draft => { upsertNode(draft, after); },
    });
    if (!depleted.ok) return { ok: false, reason: 'DISPATCH_FAILED', result: depleted, events };
    events.push(depleted.event);
  }
  if (options.habitatId) {
    const stressed = updateHabitatStress(manager, options.habitatId, {
      deltaMilli: options.harvestStressMilli ?? 1000, tick,
    });
    if (stressed.ok) events.push(...stressed.events);
  }
  return { ok: true, node: after, events };
}

/**
 * regenerateResource(manager, nodeId, options{toTick?}): rasional —
 * gained = floor((rate×Δ + remainder)/denominator); clamp capacity;
 * remainder dibersihkan saat penuh.
 */
export function regenerateResource(manager, nodeId, options = {}) {
  const fn = 'regenerateResource';
  assertManager(manager, fn);
  const { view, revision } = createManagerReadView(manager, 'ecology-engine');
  const state = {
    resourceNodes: view.read('ecology.resources'),
    currentTime: view.read('world.time').currentTime,
  };
  const node = getResourceNode(state, nodeId);
  if (!node) throw codedError('RESOURCE_NODE_NOT_FOUND', 'node tidak ditemukan: ' + nodeId);
  const toTick = options.toTick ?? state.currentTime.tick;
  if (!Number.isSafeInteger(toTick) || toTick < node.updatedTick) {
    throw new RangeError(fn + ': toTick wajib integer >= updatedTick (' + node.updatedTick + ')');
  }
  if (toTick === node.updatedTick) {
    return { ok: true, changed: false, gainedMilli: 0, node, events: [] };
  }
  const deltaTicks = toTick - node.updatedTick;
  const totalNumerator = node.regenerationNumerator * deltaTicks + node.remainder;
  const gained = Math.floor(totalNumerator / node.regenerationDenominator);
  const quantityMilli = Math.min(node.capacityMilli, node.quantityMilli + gained);
  const atCapacity = quantityMilli >= node.capacityMilli;
  const after = {
    ...canonicalClone(node),
    quantityMilli,
    remainder: atCapacity ? 0 : totalNumerator % node.regenerationDenominator,
    depleted: quantityMilli === 0,
    updatedTick: toTick,
  };
  const result = dispatchSystemCommand(manager, {
    systemId: 'ecology-engine', reads: ['ecology.resources', 'world.time'], expectedRevision: revision,
    event: {
      type: 'RESOURCE_REGENERATED', targetIds: [], causeType: 'SYSTEM',
      payload: { node: after, gainedMilli: quantityMilli - node.quantityMilli },
      effects: [{ system: 'ecology-engine', description: 'Node ' + node.resourceType + ' beregenerasi ke ' + quantityMilli + 'm' }],
    },
    mutator: draft => { upsertNode(draft, after); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, changed: true, gainedMilli: quantityMilli - node.quantityMilli, node: after, events: [result.event] };
}

export function createHabitat(manager, input, options = {}) {
  const fn = 'createHabitat';
  assertManager(manager, fn);
  if (!isPlainObject(input)) throw new TypeError(fn + ': input wajib objek');
  const habitat = {
    id: input.id, regionId: input.regionId, biomeId: input.biomeId,
    carryingCapacity: input.carryingCapacity ?? 0,
    stressMilli: input.stressMilli ?? 0,
    tags: input.tags ?? [],
  };
  const check = validateHabitat(habitat);
  if (!check.valid) throw codedError('HABITAT_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  const { view, revision } = createManagerReadView(manager, 'ecology-engine');
  const state = { habitats: view.read('ecology.habitats') };
  if (getHabitat(state, habitat.id)) {
    throw codedError('HABITAT_DUPLICATE', 'habitat sudah ada: ' + habitat.id);
  }
  const result = dispatchSystemCommand(manager, {
    systemId: 'ecology-engine', reads: ['ecology.habitats'], expectedRevision: revision,
    event: {
      type: 'HABITAT_CREATED', targetIds: [], causeType: 'SYSTEM',
      payload: { habitat },
      effects: [{ system: 'ecology-engine', description: 'Habitat ' + habitat.biomeId + ' dibuat' }],
    },
    mutator: draft => { upsertHabitat(draft, habitat); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, habitat, events: [result.event] };
}

/** updateHabitatStress(manager, habitatId, {deltaMilli, tick?}): stress clamp 0..100000. */
export function updateHabitatStress(manager, habitatId, input = {}) {
  const fn = 'updateHabitatStress';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !Number.isSafeInteger(input.deltaMilli)) {
    throw new RangeError(fn + ': deltaMilli wajib integer');
  }
  const { view, revision } = createManagerReadView(manager, 'ecology-engine');
  const state = { habitats: view.read('ecology.habitats') };
  const habitat = getHabitat(state, habitatId);
  if (!habitat) throw codedError('HABITAT_NOT_FOUND', 'habitat tidak ditemukan: ' + habitatId);
  const stressMilli = Math.min(100000, Math.max(0, habitat.stressMilli + input.deltaMilli));
  if (stressMilli === habitat.stressMilli) {
    return { ok: true, changed: false, habitat, events: [] };
  }
  const after = { ...canonicalClone(habitat), stressMilli };
  const result = dispatchSystemCommand(manager, {
    systemId: 'ecology-engine', reads: ['ecology.habitats'], expectedRevision: revision,
    event: {
      type: 'HABITAT_STRESS_CHANGED', targetIds: [], causeType: 'SYSTEM',
      payload: { habitat: after, deltaMilli: input.deltaMilli },
      effects: [{ system: 'ecology-engine', description: 'Stress habitat ' + habitat.biomeId + ' kini ' + stressMilli }],
    },
    mutator: draft => { upsertHabitat(draft, after); },
  });
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events: [] };
  return { ok: true, changed: true, habitat: after, events: [result.event] };
}
