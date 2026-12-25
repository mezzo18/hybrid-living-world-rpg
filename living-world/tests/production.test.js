// Suite B10 Production (§85.3): semua input ter-reserve di awal;
// completion sebelum due ditolak tanpa output; completion
// mengonsumsi reservasi lalu membuat output; cancel melepas
// reservasi dan mencegah completion; seluruh aliran replay persis.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { createInventoryStack, findInventoryStack, getInventoryStack } from '../economy/inventory.js';
import {
  cancelProduction,
  completeProduction,
  createRecipeRegistry,
  findProduction,
  startProduction,
  validateProduction,
  validateRecipe,
} from '../economy/production.js';
import { assert, assertEqual, assertThrows } from './assert.js';

const RECIPES = createRecipeRegistry([{
  recipeId: 'bread',
  inputs: [{ itemId: 'flour', quantityMilli: 2000 }],
  outputs: [{ itemId: 'bread', quantityMilli: 1000 }],
  durationTicks: 10, workstationTag: 'oven', policyVersion: 'recipe-v1',
}]);

function managerWithFlour(worldId = 'b10-prod-bakery', seed = 1602, flourMilli = 5000) {
  const w = new WorldManager({ worldId, seed });
  const created = createInventoryStack(w, {
    ownerRef: 'npc_000001', itemId: 'flour', locationRef: 'bakery', quantityMilli: flourMilli,
  });
  assertEqual(created.ok, true, JSON.stringify(created.result ?? ''));
  return { w, flour: created.stack };
}

export function getProductionTests() {
  return [
    {
      name: 'B10 §85.3 validasi recipe & production tertutup + registry duplikat ditolak',
      run() {
        const recipe = RECIPES.get('bread');
        assert(validateRecipe(recipe).valid);
        assert(!validateRecipe({ ...recipe, inputs: [{ itemId: 'flour', quantityMilli: 0 }] }).valid);
        assert(!validateRecipe({
          ...recipe,
          inputs: [
            { itemId: 'flour', quantityMilli: 1 },
            { itemId: 'flour', quantityMilli: 1 },
          ],
        }).valid, 'itemId input harus unik per daftar');
        assertThrows(() => createRecipeRegistry([recipe, recipe]), 'RECIPE_DUPLICATE');
        const production = {
          id: 'prod_tes', recipeId: 'bread', producerRef: 'npc_000001', locationRef: 'bakery',
          status: 'active', startedTick: 0, completionTick: 10,
          reservationIds: ['r1'], policyVersion: 'recipe-v1',
        };
        assert(validateProduction(production).valid);
        assert(!validateProduction({ ...production, status: 'running' }).valid);
      },
    },
    {
      name: 'B10 §85.3 alur penuh: reserve → NOT_DUE tanpa output → consume+output → replay persis',
      run() {
        const { w, flour } = managerWithFlour();
        const beforeStart = w.snapshot();
        const started = startProduction(w, {
          recipeId: 'bread', producerRef: 'npc_000001', locationRef: 'bakery',
        }, { recipes: RECIPES });
        assertEqual(started.ok, true, JSON.stringify(started.reason ?? ''));
        assertEqual(getInventoryStack(w.getState(), flour.inventoryId).reservedMilli, 2000);

        const early = completeProduction(w, started.production.id, { recipes: RECIPES });
        assertEqual(early.ok, false);
        assertEqual(early.reason, 'NOT_DUE');
        assertEqual(findInventoryStack(w.getState(), 'npc_000001', 'bread', 'bakery'), null,
          'output tidak boleh ada sebelum due');

        const advanced = w.advanceMinutes(10);
        assertEqual(advanced.ok, true);
        const completed = completeProduction(w, started.production.id, { recipes: RECIPES });
        assertEqual(completed.ok, true, JSON.stringify(completed.reason ?? ''));
        const flourAfter = getInventoryStack(w.getState(), flour.inventoryId);
        assertEqual(flourAfter.quantityMilli, 3000);
        assertEqual(flourAfter.reservedMilli, 0);
        const bread = findInventoryStack(w.getState(), 'npc_000001', 'bread', 'bakery');
        assert(bread && bread.quantityMilli === 1000, 'stack output bread 1000 dibuat');
        assertEqual(findProduction(w.getState(), started.production.id).status, 'completed');

        const replay = replayEvents(beforeStart, [
          ...started.events, advanced.event, ...completed.events,
        ], { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      },
    },
    {
      name: 'B10 §85.3 input kurang: INSUFFICIENT_INPUT tanpa reservasi apa pun',
      run() {
        const { w, flour } = managerWithFlour('b10-prod-short', 1603, 1000);
        const started = startProduction(w, {
          recipeId: 'bread', producerRef: 'npc_000001', locationRef: 'bakery',
        }, { recipes: RECIPES });
        assertEqual(started.ok, false);
        assertEqual(started.reason, 'INSUFFICIENT_INPUT');
        assertEqual(getInventoryStack(w.getState(), flour.inventoryId).reservedMilli, 0);
      },
    },
    {
      name: 'B10 §85.3 cancelProduction melepas reservasi; completion sesudahnya ditolak tanpa output',
      run() {
        const { w, flour } = managerWithFlour('b10-prod-cancel', 1604);
        const started = startProduction(w, {
          recipeId: 'bread', producerRef: 'npc_000001', locationRef: 'bakery',
        }, { recipes: RECIPES });
        assertEqual(started.ok, true);
        const cancelled = cancelProduction(w, started.production.id);
        assertEqual(cancelled.ok, true);
        assertEqual(getInventoryStack(w.getState(), flour.inventoryId).reservedMilli, 0);
        assertEqual(getInventoryStack(w.getState(), flour.inventoryId).quantityMilli, 5000);
        w.advanceMinutes(10);
        const completed = completeProduction(w, started.production.id, { recipes: RECIPES });
        assertEqual(completed.ok, false);
        assertEqual(completed.reason, 'PRODUCTION_NOT_ACTIVE');
        assertEqual(findInventoryStack(w.getState(), 'npc_000001', 'bread', 'bakery'), null);
      },
    },
  ];
}
