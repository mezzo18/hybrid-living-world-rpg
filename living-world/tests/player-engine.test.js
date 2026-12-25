// Suite B11 Player Engine (§89.1): intent dari read model tick,
// inputSeq strictly increasing, duplikat mengembalikan hasil
// sebelumnya, stale → PLAYER_INTENT_STALE, out-of-order & future
// ditolak tercatat, pipeline quest yang sama dengan NPC,
// move-to/interact via executor pemanggil, pause = session effect.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { generatePopulation } from '../character/character-simulation.js';
import {
  offerQuest,
  registerQuestDefinition,
  findQuestInstance,
} from '../quest/quest.js';
import {
  createPlayerIntent,
  findPlayerIntentRecord,
  getPlayerIntentRecords,
  submitPlayerIntent,
  validatePlayerIntent,
} from '../player/player-engine.js';
import { assert, assertEqual, assertThrows } from './assert.js';

function managerWithPlayer(worldId, seed) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 3);
  return w;
}
function intent(overrides = {}) {
  return {
    intentId: 'pi_1', playerId: 'npc_000001', inputSeq: 1, issuedAtTick: 0,
    intentType: 'inspect', targetRef: null, parameters: {},
    clientContextVersion: 'client-v1', ...overrides,
  };
}

export function getPlayerEngineTests() {
  return [
    {
      name: 'B11 §89.1 validasi PlayerIntent tertutup; factory menolak issuedAtTick tak valid',
      run() {
        assert(validatePlayerIntent(intent()).valid);
        assert(!validatePlayerIntent({ ...intent(), extraField: 1 }).valid);
        assert(!validatePlayerIntent(intent({ inputSeq: 0 })).valid);
        assert(!validatePlayerIntent(intent({ issuedAtTick: -1 })).valid);
        assertThrows(() => createPlayerIntent(intent({ inputSeq: 0 })), 'PLAYER_INTENT_INVALID');
        assertThrows(() => submitPlayerIntent(
          managerWithPlayer('b11-player-unknown', 2500),
          intent({ playerId: 'bukan_pemain' })), 'PLAYER_NOT_FOUND');
      },
    },
    {
      name: 'B11 §89.1 accepted + duplikat intentId mengembalikan record sebelumnya tanpa event baru',
      run() {
        const w = managerWithPlayer('b11-player-duplicate', 2501);
        const first = submitPlayerIntent(w, intent());
        assertEqual(first.ok, true);
        assertEqual(first.record.status, 'accepted');
        const dup = submitPlayerIntent(w, intent({ intentType: 'pause' }));
        assertEqual(dup.duplicate, true);
        assertEqual(dup.ok, true, 'hasil duplikat = hasil sebelumnya');
        assertEqual(dup.events.length, 0);
        assertEqual(getPlayerIntentRecords(w.getState(), 'npc_000001').length, 1);
      },
    },
    {
      name: 'B11 §89.1 inputSeq tak menaik & issuedAtTick masa depan ditolak tercatat',
      run() {
        const w = managerWithPlayer('b11-player-order', 2502);
        assertEqual(submitPlayerIntent(w, intent({ intentId: 'pi_a', inputSeq: 1 })).ok, true);
        const reorder = submitPlayerIntent(w, intent({ intentId: 'pi_b', inputSeq: 1 }));
        assertEqual(reorder.ok, false);
        assertEqual(reorder.reasonCode, 'PLAYER_INTENT_OUT_OF_ORDER');
        const future = submitPlayerIntent(w, intent({ intentId: 'pi_c', inputSeq: 2, issuedAtTick: 9999 }));
        assertEqual(future.ok, false);
        assertEqual(future.reasonCode, 'PLAYER_INTENT_FROM_FUTURE');
        const records = getPlayerIntentRecords(w.getState(), 'npc_000001');
        assertEqual(records.length, 3);
        assertEqual(findPlayerIntentRecord(w.getState(), 'pi_b').status, 'rejected');
      },
    },
    {
      name: 'B11 §89.1 stale: issuedAtTick lebih tua dari maxLag → PLAYER_INTENT_STALE; intent segar diterima',
      run() {
        const w = managerWithPlayer('b11-player-stale', 2503);
        w.advanceMinutes(700);
        const stale = submitPlayerIntent(w, intent({ intentId: 'pi_stale', inputSeq: 1, issuedAtTick: 0 }));
        assertEqual(stale.ok, false);
        assertEqual(stale.reasonCode, 'PLAYER_INTENT_STALE');
        const fresh = submitPlayerIntent(w, intent({ intentId: 'pi_fresh', inputSeq: 2, issuedAtTick: 700 }));
        assertEqual(fresh.ok, true);
        const customLag = submitPlayerIntent(w, intent({
          intentId: 'pi_lag', inputSeq: 3, issuedAtTick: 700,
        }), { maxLagTicks: 10 });
        // tick kini masih 700: lag 0 ≤ 10 → diterima; majukan lalu uji batas custom.
        assertEqual(customLag.ok, true);
        w.advanceMinutes(11);
        const staleCustom = submitPlayerIntent(w, intent({
          intentId: 'pi_lag2', inputSeq: 4, issuedAtTick: 700,
        }), { maxLagTicks: 10 });
        assertEqual(staleCustom.reasonCode, 'PLAYER_INTENT_STALE');
      },
    },
    {
      name: 'B11 §89.1 pipeline sama dengan NPC: accept-quest & cancel-quest lewat Quest Engine',
      run() {
        const w = managerWithPlayer('b11-player-quest', 2504);
        registerQuestDefinition(w, {
          questId: 'antar-pesan', version: 1, titleKey: 't', descriptionKey: 'd',
          giverRuleId: null, prerequisites: [],
          objectives: [{ objectiveId: 'only', predicateId: 'WORLD_FLAG_SET', targetRef: null, requiredCount: 1, order: 0, optional: false }],
          rewards: [], repeatable: true, expiryTicks: null, sharePolicy: 'personal', policyVersion: 'quest-v1',
        });
        const offered = offerQuest(w, { questId: 'antar-pesan', ownerRef: 'npc_000001' });
        const acceptIntent = submitPlayerIntent(w, intent({
          intentId: 'pi_accept', inputSeq: 1, intentType: 'accept-quest',
          parameters: { questInstanceId: offered.instance.id },
        }));
        assertEqual(acceptIntent.ok, true, JSON.stringify(acceptIntent.reasonCode ?? ''));
        assertEqual(findQuestInstance(w.getState(), offered.instance.id).status, 'active');
        const cancelIntent = submitPlayerIntent(w, intent({
          intentId: 'pi_cancel', inputSeq: 2, intentType: 'cancel-quest',
          parameters: { questInstanceId: offered.instance.id },
        }));
        assertEqual(cancelIntent.ok, true);
        assertEqual(findQuestInstance(w.getState(), offered.instance.id).status, 'abandoned');
      },
    },
    {
      name: 'B11 §89.1 move-to tanpa executor → EXECUTOR_MISSING; dengan executor pemanggil diterima (pipeline aksi sama)',
      run() {
        const w = managerWithPlayer('b11-player-executor', 2505);
        const missing = submitPlayerIntent(w, intent({
          intentId: 'pi_move1', inputSeq: 1, intentType: 'move-to',
          targetRef: 'tile_3_2', parameters: { x: 3, y: 2 },
        }));
        assertEqual(missing.ok, false);
        assertEqual(missing.reasonCode, 'EXECUTOR_MISSING');
        let seenIntent = null;
        const executed = submitPlayerIntent(w, intent({
          intentId: 'pi_move2', inputSeq: 2, intentType: 'move-to',
          targetRef: 'tile_3_2', parameters: { x: 3, y: 2 },
        }), {
          executor(manager, submittedIntent) {
            seenIntent = submittedIntent;
            return { ok: true, detail: 'action-proposed' };
          },
        });
        assertEqual(executed.ok, true, JSON.stringify(executed.reasonCode ?? ''));
        assertEqual(seenIntent.intentId, 'pi_move2');
        assertEqual(seenIntent.playerId, 'npc_000001');
      },
    },
    {
      name: 'B11 §89.1 pause/resume adalah session effect; sleep memajukan waktu jalur resmi; replay record persis',
      run() {
        const w = managerWithPlayer('b11-player-session', 2506);
        const before = w.snapshot();
        const paused = submitPlayerIntent(w, intent({
          intentId: 'pi_pause', inputSeq: 1, intentType: 'pause',
        }));
        assertEqual(paused.ok, true);
        assertEqual(paused.executorResult.effect, 'pause-requested');
        const replay = replayEvents(before, paused.events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        const slept = submitPlayerIntent(w, intent({
          intentId: 'pi_sleep', inputSeq: 2, intentType: 'sleep', parameters: { minutes: 5 },
        }));
        assertEqual(slept.ok, true);
        assertEqual(w.getState().currentTime.tick, 5);
        const badSleep = submitPlayerIntent(w, intent({
          intentId: 'pi_sleep_bad', inputSeq: 3, intentType: 'sleep', parameters: {},
        }));
        assertEqual(badSleep.ok, false);
        assertEqual(badSleep.reasonCode, 'PRECONDITION_FAILED');
        assert(w.getState().currentTime.tick === 5);
      },
    },
  ];
}
