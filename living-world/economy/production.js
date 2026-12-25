// Production (Blueprint v1.4 §85.3, batch B10): instance produksi
// me-reserve semua input di awal; completion mengonsumsi reservasi
// dan membuat output dalam urutan layanan yang sama; cancel melepas
// reservasi dan mencegah completion. Output tidak pernah ada tanpa
// input terkonsumsi (completion sebelum due ditolak).
import { canonicalClone, stableStringify } from '../shared/utilities/stable-stringify.js';
import { hashString53 } from '../shared/utilities/hash.js';
import {
  consumeReserved,
  createInventoryStack,
  findInventoryStack,
  getInventoryStack,
  releaseInventoryReservation,
  reserveInventory,
} from './inventory.js';
import { dispatchSystemCommand } from '../core/transaction-context.js';
import { createManagerReadView } from '../core/system-read-view.js';

export const RECIPE_FIELDS = Object.freeze([
  'recipeId', 'inputs', 'outputs', 'durationTicks', 'workstationTag', 'policyVersion',
]);
export const RECIPE_COMPONENT_FIELDS = Object.freeze(['itemId', 'quantityMilli']);
export const PRODUCTION_FIELDS = Object.freeze([
  'id', 'recipeId', 'producerRef', 'locationRef', 'status',
  'startedTick', 'completionTick', 'reservationIds', 'policyVersion',
]);
export const PRODUCTION_STATUSES = Object.freeze(['active', 'completed', 'cancelled']);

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
function componentListValid(v, path, errors) {
  if (!Array.isArray(v)) {
    err(errors, path, 'array {itemId, quantityMilli}', typeof v);
    return;
  }
  const seen = new Set();
  v.forEach((entry, i) => {
    const p = path + '[' + i + ']';
    if (!isPlainObject(entry)) { err(errors, p, 'plain object', typeof entry); return; }
    for (const key of Object.keys(entry)) {
      if (!RECIPE_COMPONENT_FIELDS.includes(key)) err(errors, p + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
    }
    if (!isNonEmptyString(entry.itemId)) err(errors, p + '.itemId', 'string tidak kosong', entry.itemId);
    if (seen.has(entry.itemId)) err(errors, p + '.itemId', 'unik per daftar', entry.itemId);
    seen.add(entry.itemId);
    if (!Number.isSafeInteger(entry.quantityMilli) || entry.quantityMilli < 1) {
      err(errors, p + '.quantityMilli', 'integer >= 1', entry.quantityMilli);
    }
  });
}

export function validateRecipe(recipe, path = 'recipe') {
  const errors = [];
  if (!isPlainObject(recipe)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: recipe === null ? 'null' : typeof recipe }] };
  }
  for (const key of Object.keys(recipe)) {
    if (!RECIPE_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of RECIPE_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(recipe, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  if (!isNonEmptyString(recipe.recipeId)) err(errors, path + '.recipeId', 'string tidak kosong', recipe.recipeId);
  componentListValid(recipe.inputs, path + '.inputs', errors);
  componentListValid(recipe.outputs, path + '.outputs', errors);
  if (!Number.isSafeInteger(recipe.durationTicks) || recipe.durationTicks < 0) {
    err(errors, path + '.durationTicks', 'integer >= 0', recipe.durationTicks);
  }
  if (!isNonEmptyString(recipe.workstationTag)) err(errors, path + '.workstationTag', 'string tidak kosong', recipe.workstationTag);
  if (!isNonEmptyString(recipe.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', recipe.policyVersion);
  return { valid: errors.length === 0, errors };
}

export function createRecipeRegistry(recipes) {
  if (!Array.isArray(recipes)) throw new TypeError('createRecipeRegistry: recipes wajib array');
  const byId = new Map();
  for (const recipe of recipes) {
    const check = validateRecipe(recipe);
    if (!check.valid) throw codedError('RECIPE_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
    if (byId.has(recipe.recipeId)) throw codedError('RECIPE_DUPLICATE', 'recipeId duplikat: ' + recipe.recipeId);
    byId.set(recipe.recipeId, Object.freeze({
      ...recipe,
      inputs: Object.freeze(recipe.inputs.map(x => Object.freeze({ ...x }))),
      outputs: Object.freeze(recipe.outputs.map(x => Object.freeze({ ...x }))),
    }));
  }
  return Object.freeze({
    get(recipeId) { return byId.get(recipeId) ?? null; },
    has(recipeId) { return byId.has(recipeId); },
    list() { return [...byId.values()].sort((a, b) => (a.recipeId < b.recipeId ? -1 : 1)); },
  });
}
export function resolveRecipeRegistry(input) {
  if (input === null || input === undefined) return createRecipeRegistry([]);
  if (typeof input.get === 'function' && typeof input.list === 'function') return input;
  if (Array.isArray(input)) return createRecipeRegistry(input);
  throw new TypeError('resolveRecipeRegistry: input wajib registry/array/null');
}

export function validateProduction(production, path = 'production') {
  const errors = [];
  if (!isPlainObject(production)) {
    return { valid: false, errors: [{ path, expected: 'plain object', actual: production === null ? 'null' : typeof production }] };
  }
  for (const key of Object.keys(production)) {
    if (!PRODUCTION_FIELDS.includes(key)) err(errors, path + '.' + key, 'tidak ada (schema tertutup)', 'field asing');
  }
  for (const field of PRODUCTION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(production, field)) err(errors, path + '.' + field, 'wajib tersedia', 'hilang');
  }
  for (const field of ['id', 'recipeId', 'producerRef', 'locationRef']) {
    if (!isNonEmptyString(production[field])) err(errors, path + '.' + field, 'string tidak kosong', production[field]);
  }
  if (!PRODUCTION_STATUSES.includes(production.status)) {
    err(errors, path + '.status', PRODUCTION_STATUSES.join('|'), production.status);
  }
  if (!Number.isSafeInteger(production.startedTick) || production.startedTick < 0) {
    err(errors, path + '.startedTick', 'integer >= 0', production.startedTick);
  }
  if (production.completionTick !== null
    && (!Number.isSafeInteger(production.completionTick) || production.completionTick < (production.startedTick ?? 0))) {
    err(errors, path + '.completionTick', 'integer >= startedTick | null', production.completionTick);
  }
  if (!Array.isArray(production.reservationIds) || production.reservationIds.some(id => !isNonEmptyString(id))
    || new Set(production.reservationIds).size !== production.reservationIds.length) {
    err(errors, path + '.reservationIds', 'array string unik', production.reservationIds);
  }
  if (!isNonEmptyString(production.policyVersion)) err(errors, path + '.policyVersion', 'string tidak kosong', production.policyVersion);
  return { valid: errors.length === 0, errors };
}

export function createProductionId(recipeId, producerRef, startedTick) {
  return 'prod_' + hashString53(stableStringify([recipeId, producerRef, startedTick]));
}
export function findProduction(state, productionId) {
  return (Array.isArray(state.productions) ? state.productions : [])
    .find(p => p && p.id === productionId) ?? null;
}

export function applyProductionUpdatedToDraft(draft, payload) {
  if (!isPlainObject(payload) || !isPlainObject(payload.production)) {
    throw codedError('PRODUCTION_INVALID', 'payload wajib {production} after-state penuh');
  }
  const check = validateProduction(payload.production);
  if (!check.valid) throw codedError('PRODUCTION_INVALID', check.errors.map(e => e.path + ' (' + e.expected + ')').join('; '));
  if (!Array.isArray(draft.productions)) draft.productions = [];
  const index = draft.productions.findIndex(p => p && p.id === payload.production.id);
  if (index >= 0) draft.productions[index] = canonicalClone(payload.production);
  else draft.productions.push(canonicalClone(payload.production));
  // Stacks hasil (payload.stacks) diterapkan oleh reducer completion.
  if (Array.isArray(payload.stacks)) {
    if (!Array.isArray(draft.inventoryStacks)) draft.inventoryStacks = [];
    for (const stack of payload.stacks) {
      const stackIndex = draft.inventoryStacks.findIndex(s => s && s.inventoryId === stack.inventoryId);
      if (stackIndex >= 0) draft.inventoryStacks[stackIndex] = canonicalClone(stack);
      else draft.inventoryStacks.push(canonicalClone(stack));
    }
  }
  return canonicalClone(payload.production);
}
export function productionStartedReducer(draft, event) { applyProductionUpdatedToDraft(draft, event.payload); }
export function productionCompletedReducer(draft, event) { applyProductionUpdatedToDraft(draft, event.payload); }
export function productionCancelledReducer(draft, event) { applyProductionUpdatedToDraft(draft, event.payload); }

function dispatchProduction(manager, type, payload, description, revision, reads) {
  return dispatchSystemCommand(manager, {
    systemId: 'economy-engine', reads, expectedRevision: revision,
    event: {
      type, targetIds: [], causeType: 'SYSTEM', payload,
      effects: [{ system: 'economy-engine', description }],
    },
    mutator: draft => { applyProductionUpdatedToDraft(draft, payload); },
  });
}

/**
 * startProduction(manager, input, options{recipes, tick?}): semua
 * input diperiksa tersedia SEBELUM reservasi apa pun; reservasi
 * dibuat berurutan via layanan inventory (event INVENTORY_RESERVED
 * persisten), lalu PRODUCTION_STARTED.
 */
export function startProduction(manager, input, options = {}) {
  const fn = 'startProduction';
  assertManager(manager, fn);
  if (!isPlainObject(input) || !isNonEmptyString(input.recipeId)
    || !isNonEmptyString(input.producerRef) || !isNonEmptyString(input.locationRef)) {
    throw new TypeError(fn + ': input wajib {recipeId, producerRef, locationRef}');
  }
  const registry = resolveRecipeRegistry(options.recipes ?? null);
  const recipe = registry.get(input.recipeId);
  if (!recipe) throw codedError('RECIPE_NOT_FOUND', 'resep tidak terdaftar: ' + input.recipeId);
  // Koreksi Tahap G: precondition via readView (inventory, productions, waktu).
  const { view } = createManagerReadView(manager, 'economy-engine');
  const state = {
    inventoryStacks: view.read('economy.inventory').inventoryStacks,
    productions: view.read('economy.production'),
    currentTime: view.read('world.time').currentTime,
  };
  const tick = options.tick ?? state.currentTime.tick;
  for (const component of recipe.inputs) {
    const stack = findInventoryStack(state, input.producerRef, component.itemId, input.locationRef);
    if (!stack || stack.quantityMilli - stack.reservedMilli < component.quantityMilli) {
      return { ok: false, reason: 'INSUFFICIENT_INPUT', itemId: component.itemId, events: [] };
    }
  }
  const productionId = input.id ?? createProductionId(input.recipeId, input.producerRef, tick);
  if (findProduction(state, productionId)) {
    throw codedError('PRODUCTION_DUPLICATE', 'produksi sudah ada: ' + productionId);
  }
  const events = [];
  const reservationIds = [];
  for (const [index, component] of recipe.inputs.entries()) {
    const commandId = productionId + ':in:' + index;
    // Segar per komponen: reservasi sebelumnya mengubah revision & stack.
    const freshView = createManagerReadView(manager, 'economy-engine');
    const freshStacks = freshView.view.read('economy.inventory').inventoryStacks;
    const reserved = reserveInventory(manager, {
      commandId, inventoryId: findInventoryStack({ inventoryStacks: freshStacks }, input.producerRef, component.itemId, input.locationRef).inventoryId,
      quantityMilli: component.quantityMilli,
    }, { tick });
    if (!reserved.ok) {
      for (const reservationId of reservationIds) {
        releaseInventoryReservation(manager, reservationId, {});
      }
      return { ok: false, reason: 'RESERVE_FAILED', itemId: component.itemId, events };
    }
    events.push(...reserved.events);
    reservationIds.push(reserved.reservation.reservationId);
  }
  const production = {
    id: productionId, recipeId: recipe.recipeId,
    producerRef: input.producerRef, locationRef: input.locationRef,
    status: 'active', startedTick: tick,
    completionTick: tick + recipe.durationTicks,
    reservationIds, policyVersion: recipe.policyVersion,
  };
  const freshStart = createManagerReadView(manager, 'economy-engine');
  const result = dispatchProduction(manager, 'PRODUCTION_STARTED', { production },
    'Produksi ' + recipe.recipeId + ' dimulai oleh ' + input.producerRef,
    freshStart.revision, ['economy.inventory', 'economy.production', 'world.time']);
  if (!result.ok) {
    for (const reservationId of reservationIds) releaseInventoryReservation(manager, reservationId, {});
    return { ok: false, reason: 'DISPATCH_FAILED', result, events };
  }
  events.push(result.event);
  return { ok: true, production, events };
}

function stacksAfterOutputs(state, production, recipe) {
  const stacks = [];
  const working = new Map((Array.isArray(state.inventoryStacks) ? state.inventoryStacks : [])
    .map(s => [s.inventoryId, canonicalClone(s)]));
  for (const output of recipe.outputs) {
    let stack = [...working.values()]
      .find(s => s.ownerRef === production.producerRef && s.itemId === output.itemId && s.locationRef === production.locationRef);
    if (!stack) {
      stack = {
        inventoryId: 'inv_' + hashString53(stableStringify([production.producerRef, output.itemId, production.locationRef])),
        itemId: output.itemId, quantityMilli: 0, reservedMilli: 0,
        qualityMilli: 100000, locationRef: production.locationRef,
        ownerRef: production.producerRef,
      };
    }
    stack.quantityMilli += output.quantityMilli;
    working.set(stack.inventoryId, stack);
    stacks.push(canonicalClone(stack));
  }
  return stacks;
}

/** completeProduction: konsumsi reservasi lalu buat output; sebelum due ditolak tanpa output. */
export function completeProduction(manager, productionId, options = {}) {
  const fn = 'completeProduction';
  assertManager(manager, fn);
  const { view } = createManagerReadView(manager, 'economy-engine');
  const state = {
    productions: view.read('economy.production'),
    currentTime: view.read('world.time').currentTime,
  };
  const production = findProduction(state, productionId);
  if (!production) throw codedError('PRODUCTION_NOT_FOUND', 'produksi tidak ditemukan: ' + productionId);
  if (production.status !== 'active') {
    return { ok: false, reason: 'PRODUCTION_NOT_ACTIVE', production: canonicalClone(production), events: [] };
  }
  const tick = options.tick ?? state.currentTime.tick;
  if (tick < production.completionTick) {
    return { ok: false, reason: 'NOT_DUE', completionTick: production.completionTick, events: [] };
  }
  const registry = resolveRecipeRegistry(options.recipes ?? null);
  const recipe = registry.get(production.recipeId);
  if (!recipe) throw codedError('RECIPE_NOT_FOUND', 'resep tidak terdaftar: ' + production.recipeId);
  const events = [];
  for (const reservationId of production.reservationIds) {
    const consumed = consumeReserved(manager, reservationId, {});
    if (!consumed.ok) {
      return { ok: false, reason: 'CONSUME_FAILED', reservationId, events };
    }
    events.push(...consumed.events);
  }
  const freshStacksView = createManagerReadView(manager, 'economy-engine');
  const stacks = stacksAfterOutputs(
    { inventoryStacks: freshStacksView.view.read('economy.inventory').inventoryStacks },
    production, recipe);
  const after = { ...canonicalClone(production), status: 'completed' };
  const result = dispatchProduction(manager, 'PRODUCTION_COMPLETED', { production: after, stacks },
    'Produksi ' + production.recipeId + ' selesai',
    freshStacksView.revision, ['economy.inventory', 'economy.production', 'world.time']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events };
  events.push(result.event);
  return { ok: true, production: after, stacks, events };
}

/** cancelProduction: lepas reservasi; completion sesudahnya ditolak. */
export function cancelProduction(manager, productionId, options = {}) {
  const fn = 'cancelProduction';
  assertManager(manager, fn);
  const { view } = createManagerReadView(manager, 'economy-engine');
  const state = { productions: view.read('economy.production') };
  const production = findProduction(state, productionId);
  if (!production) throw codedError('PRODUCTION_NOT_FOUND', 'produksi tidak ditemukan: ' + productionId);
  if (production.status !== 'active') {
    return { ok: true, changed: false, production: canonicalClone(production), events: [] };
  }
  const events = [];
  for (const reservationId of production.reservationIds) {
    const released = releaseInventoryReservation(manager, reservationId, {});
    if (!released.ok && released.reason !== 'RESERVATION_NOT_FOUND') {
      return { ok: false, reason: 'RELEASE_FAILED', reservationId, events };
    }
    events.push(...(released.events ?? []));
  }
  const after = { ...canonicalClone(production), status: 'cancelled' };
  const freshCancel = createManagerReadView(manager, 'economy-engine');
  const result = dispatchProduction(manager, 'PRODUCTION_CANCELLED', { production: after },
    'Produksi ' + production.recipeId + ' dibatalkan',
    freshCancel.revision, ['economy.production']);
  if (!result.ok) return { ok: false, reason: 'DISPATCH_FAILED', result, events };
  events.push(result.event);
  return { ok: true, changed: true, production: after, events };
}

export { createInventoryStack, getInventoryStack };
