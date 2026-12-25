// Suite B10 Inventory (§85.2): invariant reserved ≤ quantity,
// reservasi idempoten per command, command lain tak dapat melepas/
// mengonsumsi, konsumsi tepat sekali dari kata ter-reserve, reserve
// melebihi available ditolak, expiry sweep, replay reservasi.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import {
  availableMilli,
  consumeReserved,
  createInventoryStack,
  getInventoryReservation,
  getInventoryStack,
  releaseInventoryReservation,
  reserveInventory,
  sweepInventoryReservations,
  validateInventoryReservation,
  validateInventoryStack,
} from '../economy/inventory.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

const BREAD = [{
  itemId: 'bread', weightUnits: 1, volumeUnits: 1, stackable: true,
  durabilityPolicy: 'fresh', tags: ['food'],
}];

function managerWithStack(worldId = 'b10-inv-village', seed = 1414) {
  const w = new WorldManager({ worldId, seed });
  const created = createInventoryStack(w, {
    ownerRef: 'npc_000001', itemId: 'bread', locationRef: 'bakery',
    quantityMilli: 5000, qualityMilli: 90000,
  }, { itemDefinitions: BREAD });
  assertEqual(created.ok, true, JSON.stringify(created.result ?? ''));
  return { w, stack: created.stack };
}

export function getInventoryTests() {
  return [
    {
      name: 'B10 §85.2 validasi stack & reservasi (invariant reserved ≤ quantity)',
      run() {
        const stack = {
          inventoryId: 'inv_tes', itemId: 'bread', quantityMilli: 100,
          reservedMilli: 50, qualityMilli: 100, locationRef: 'bakery', ownerRef: 'npc_000001',
        };
        assert(validateInventoryStack(stack).valid);
        assert(!validateInventoryStack({ ...stack, reservedMilli: 101 }).valid);
        assert(validateInventoryReservation({
          reservationId: 'r1', commandId: 'c1', inventoryId: 'inv_tes', itemId: 'bread',
          quantityMilli: 10, expiresTick: 5, status: 'active',
        }).valid);
        assert(!validateInventoryReservation({
          reservationId: 'r1', commandId: 'c1', inventoryId: 'inv_tes', itemId: 'bread',
          quantityMilli: 10, expiresTick: 5, status: 'hilang',
        }).valid);
      },
    },
    {
      name: 'B10 §85.2 reserve: reserved naik, available turun, duplikat command idempoten + replay',
      run() {
        const { w, stack } = managerWithStack();
        const before = w.snapshot();
        const reserved = reserveInventory(w, {
          commandId: 'cook-1', inventoryId: stack.inventoryId, quantityMilli: 2000,
        });
        assertEqual(reserved.ok, true, JSON.stringify(reserved.reason ?? ''));
        assertEqual(reserved.stack.reservedMilli, 2000);
        assertEqual(availableMilli(getInventoryStack(w.getState(), stack.inventoryId)), 3000);
        const dup = reserveInventory(w, {
          commandId: 'cook-1', inventoryId: stack.inventoryId, quantityMilli: 2000,
        });
        assertEqual(dup.duplicate, true);
        assertEqual(dup.events.length, 0);
        const conflict = reserveInventory(w, {
          commandId: 'cook-1', inventoryId: stack.inventoryId, quantityMilli: 1000,
        });
        assertEqual(conflict.ok, false);
        assertEqual(conflict.reason, 'COMMAND_CONFLICT');
        const replay = replayEvents(before, reserved.events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      },
    },
    {
      name: 'B10 §85.2 reserve melebihi available ditolak; dua command berebut: satu pemenang deterministik',
      run() {
        const { w, stack } = managerWithStack('b10-inv-contention', 1415);
        const tooMuch = reserveInventory(w, {
          commandId: 'big-1', inventoryId: stack.inventoryId, quantityMilli: 6000,
        });
        assertEqual(tooMuch.ok, false);
        assertEqual(tooMuch.reason, 'INSUFFICIENT_AVAILABLE');
        const first = reserveInventory(w, {
          commandId: 'race-1', inventoryId: stack.inventoryId, quantityMilli: 4000,
        });
        assertEqual(first.ok, true);
        const second = reserveInventory(w, {
          commandId: 'race-2', inventoryId: stack.inventoryId, quantityMilli: 4000,
        });
        assertEqual(second.ok, false, 'available tersisa 1000 < 4000');
        assertEqual(getInventoryStack(w.getState(), stack.inventoryId).reservedMilli, 4000);
      },
    },
    {
      name: 'B10 §85.2 release hanya command pemilik; release ganda idempoten',
      run() {
        const { w, stack } = managerWithStack('b10-inv-release', 1416);
        const reserved = reserveInventory(w, {
          commandId: 'cook-9', inventoryId: stack.inventoryId, quantityMilli: 1000,
        });
        const wrong = releaseInventoryReservation(w, reserved.reservation.reservationId, { commandId: 'other' });
        assertEqual(wrong.ok, false);
        assertEqual(wrong.reason, 'COMMAND_MISMATCH');
        assertEqual(getInventoryStack(w.getState(), stack.inventoryId).reservedMilli, 1000, 'tak berubah');
        const released = releaseInventoryReservation(w, reserved.reservation.reservationId, { commandId: 'cook-9' });
        assertEqual(released.ok, true);
        assertEqual(getInventoryStack(w.getState(), stack.inventoryId).reservedMilli, 0);
        const again = releaseInventoryReservation(w, reserved.reservation.reservationId, { commandId: 'cook-9' });
        assertEqual(again.ok, true);
        assertEqual(again.changed, false);
      },
    },
    {
      name: 'B10 §85.2 consumeReserved: quantity & reserved turun bersama; konsumsi ganda ditolak',
      run() {
        const { w, stack } = managerWithStack('b10-inv-consume', 1417);
        const reserved = reserveInventory(w, {
          commandId: 'serve-1', inventoryId: stack.inventoryId, quantityMilli: 2000,
        });
        const consumed = consumeReserved(w, reserved.reservation.reservationId, { commandId: 'serve-1' });
        assertEqual(consumed.ok, true);
        const after = getInventoryStack(w.getState(), stack.inventoryId);
        assertEqual(after.quantityMilli, 3000);
        assertEqual(after.reservedMilli, 0);
        assertEqual(getInventoryReservation(w.getState(), reserved.reservation.reservationId).status, 'consumed');
        const double = consumeReserved(w, reserved.reservation.reservationId, { commandId: 'serve-1' });
        assertEqual(double.ok, false);
        assertEqual(double.reason, 'ALREADY_CONSUMED');
        assertEqual(getInventoryStack(w.getState(), stack.inventoryId).quantityMilli, 3000);
      },
    },
    {
      name: 'B10 §85.2 expiry: sweep melepaskan reservasi kedaluwarsa tepat expiresTick',
      run() {
        const { w, stack } = managerWithStack('b10-inv-expiry', 1418);
        const reserved = reserveInventory(w, {
          commandId: 'temp-1', inventoryId: stack.inventoryId, quantityMilli: 1000, ttlTicks: 5,
        });
        assertEqual(reserved.ok, true);
        assertEqual(reserved.reservation.expiresTick, 5);
        assertDeepEqual(sweepInventoryReservations(w).expiredIds, []);
        w.advanceMinutes(5);
        const due = sweepInventoryReservations(w);
        assertEqual(due.ok, true);
        assertDeepEqual(due.expiredIds, [reserved.reservation.reservationId]);
        assertEqual(getInventoryReservation(w.getState(), reserved.reservation.reservationId).status, 'expired');
        assertEqual(getInventoryStack(w.getState(), stack.inventoryId).reservedMilli, 0);
      },
    },
  ];
}
