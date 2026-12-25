// Suite B11 War (§87.4): deklarasi eksplisit faksi+objectives,
// precondition & otoritas; ceasefire mensyaratkan semua faksi;
// endWar terminal; replay persis.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import {
  activateWar,
  declareWar,
  endWar,
  findWar,
  offerCeasefire,
  validateWarState,
} from '../conflict/war.js';
import { assertEqual, assertThrows } from './assert.js';

function declare(w, overrides = {}) {
  const declared = declareWar(w, {
    id: 'war_tes', factionIds: ['faksi_a', 'faksi_b'],
    objectives: ['merebut_pasar'], frontRefs: ['front_utara'],
    ...overrides,
  });
  assertEqual(declared.ok, true, JSON.stringify(declared.reason ?? ''));
  return declared;
}

export function getWarTests() {
  return [
    {
      name: 'B11 §87.4 validasi WarState (faksi >= 2, objectives wajib)',
      run() {
        const w = new WorldManager({ worldId: 'b11-war-validation', seed: 2201 });
        const { war } = declare(w);
        assertEqual(validateWarState(war).valid, true);
        assertEqual(validateWarState({ ...war, factionIds: ['faksi_a'] }).valid, false);
        assertEqual(validateWarState({ ...war, objectives: [] }).valid, false);
        assertEqual(validateWarState({ ...war, status: 'fighting' }).valid, false);
        assertThrows(() => declareWar(new WorldManager({ worldId: 'b11-war-bad', seed: 1 }), {
          factionIds: ['hanya_satu'], objectives: ['x'],
        }), 'WAR_INVALID');
      },
    },
    {
      name: 'B11 §87.4 declareWar: precondition tak met & otoritas ditolak tanpa event; duplikat throw',
      run() {
        const w = new WorldManager({ worldId: 'b11-war-declare', seed: 2202 });
        const unmet = declareWar(w, {
          factionIds: ['faksi_a', 'faksi_b'], objectives: ['x'],
        }, { preconditions: [{ id: 'logistics', met: false }] });
        assertEqual(unmet.ok, false);
        assertEqual(unmet.reason, 'PRECONDITIONS_UNMET');
        const denied = declareWar(w, {
          factionIds: ['faksi_a', 'faksi_b'], objectives: ['x'],
        }, { authorize: () => false });
        assertEqual(denied.ok, false);
        assertEqual(denied.reason, 'UNAUTHORIZED');
        assertEqual((w.getState().wars ?? []).length, 0);
        declare(w);
        assertThrows(() => declare(w), 'WAR_DUPLICATE');
      },
    },
    {
      name: 'B11 §87.4 ceasefire butuh semua faksi; endWar terminal idempoten',
      run() {
        const w = new WorldManager({ worldId: 'b11-war-ceasefire', seed: 2203 });
        const { war } = declare(w);
        const activated = activateWar(w, war.id);
        assertEqual(activated.ok, true);
        assertEqual(activated.war.status, 'active');
        const partial = offerCeasefire(w, war.id, { acceptedByFactionIds: ['faksi_a'] });
        assertEqual(partial.ok, false);
        assertEqual(partial.reason, 'CEASEFIRE_INCOMPLETE');
        assertEqual(findWar(w.getState(), war.id).status, 'active');
        const full = offerCeasefire(w, war.id, { acceptedByFactionIds: ['faksi_b', 'faksi_a'] });
        assertEqual(full.ok, true, JSON.stringify(full.reason ?? ''));
        assertEqual(full.war.status, 'ceasefire');
        assertEqual(full.events[0].type, 'CEASEFIRE_ACCEPTED');
        const ended = endWar(w, war.id);
        assertEqual(ended.ok, true);
        assertEqual(ended.war.status, 'ended');
        const again = endWar(w, war.id);
        assertEqual(again.changed, false);
        assertEqual(again.events.length, 0);
      },
    },
    {
      name: 'B11 §87.4 replay declare/activate/ceasefire/end persis',
      run() {
        const w = new WorldManager({ worldId: 'b11-war-replay', seed: 2204 });
        const before = w.snapshot();
        const declared = declare(w);
        const activated = activateWar(w, declared.war.id);
        const ceased = offerCeasefire(w, declared.war.id, {
          acceptedByFactionIds: ['faksi_a', 'faksi_b'],
        });
        const ended = endWar(w, declared.war.id);
        const replay = replayEvents(before, [
          ...declared.events, ...activated.events, ...ceased.events, ...ended.events,
        ], { expectedState: w.getState() });
        assertEqual(replay.ok, true, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      },
    },
  ];
}
