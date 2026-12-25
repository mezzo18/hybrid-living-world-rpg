// M0.1.2 Fase E — Replay Semantics acceptance tests.
// True event replay (replayEvents) terpisah tegas dari restore-and-continue
// (WorldManager.restore/restoreAndContinue/loadSnapshot).
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function buildWorld() {
  const m = new WorldManager({ allowNoRegistryFixture: true, worldId: 'living-village-01', seed: 12345 });
  m.advanceMinutes(60);
  m.advanceHours(5);
  const snap = JSON.parse(JSON.stringify(m.snapshot())); // tick 360, 2 event
  m.advanceDays(3);
  m.advanceMinutes(90);
  m.advanceDays(27);
  const tailEvents = m.getState().eventLog.slice(2);
  return { m, snap, tailEvents, expectedState: m.getState(), expectedHash: m.hash() };
}

export function getEventReplayTests() {
  return [
    {
      name: 'true replay TIME_ADVANCED dari snapshot tengah jalan == state run penuh (hash & state identik)',
      run() {
        const { snap, tailEvents, expectedState, expectedHash } = buildWorld();
        const res = replayEvents(snap, tailEvents);
        assert(res.ok, 'replay harus sukses: ' + JSON.stringify(res.firstFailure));
        assertEqual(res.applied, 3);
        assertEqual(res.firstFailure, null);
        assertEqual(res.firstDifference, null);
        assertEqual(res.finalHash, expectedHash);
        assertDeepEqual(res.state, expectedState);
      },
    },
    {
      name: 'replay dengan expectedHash + expectedState yang cocok → ok; yang tidak cocok → firstDifference menamai komponennya',
      run() {
        const { snap, tailEvents, expectedState, expectedHash } = buildWorld();
        const good = replayEvents(snap, tailEvents, { expectedHash, expectedState });
        assert(good.ok, 'expected yang cocok harus ok');
        assertEqual(good.firstDifference, null);

        const badHash = replayEvents(snap, tailEvents, { expectedHash: 'hash-salah' });
        assert(!badHash.ok);
        assertEqual(badHash.firstDifference.component, 'finalHash');
        assertEqual(badHash.applied, 3, 'replay tetap diterapkan penuh; yang gagal adalah perbandingannya');

        const wrongState = JSON.parse(JSON.stringify(expectedState));
        wrongState.currentTime = { ...wrongState.currentTime, minute: (wrongState.currentTime.minute + 1) % 60 };
        const badState = replayEvents(snap, tailEvents, { expectedState: wrongState });
        assert(!badState.ok);
        assertEqual(badState.firstDifference.component, 'currentTime');
      },
    },
    {
      name: 'event tanpa reducer (RNG_DRAW) → REPLAY_UNSUPPORTED jujur, applied 0, state = snapshot awal',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 5 });
        m.advanceMinutes(60);
        const snap = JSON.parse(JSON.stringify(m.snapshot()));
        const draw = m.dispatchNew({ type: 'RNG_DRAW', payload: { draw: 'd1' } }, draft => {
          draft.activeEvents.push({ id: 'd1', value: 0.5 });
        });
        assert(draw.ok);
        const res = replayEvents(snap, [draw.event]);
        assert(!res.ok);
        assertEqual(res.firstFailure.code, 'REPLAY_UNSUPPORTED');
        assertEqual(res.firstFailure.index, 0);
        assertEqual(res.firstFailure.eventId, draw.event.id);
        assertEqual(res.applied, 0);
        assertEqual(res.finalHash, snap.stateHash, 'state yang dilaporkan harus state snapshot awal, bukan hasil pura-pura');
      },
    },
    {
      name: 'duplikat (di dalam batch replay maupun sudah ada di snapshot) → REPLAY_DUPLICATE_EVENT',
      run() {
        const { snap, tailEvents } = buildWorld();
        const twice = replayEvents(snap, [tailEvents[0], tailEvents[0]]);
        assert(!twice.ok);
        assertEqual(twice.firstFailure.code, 'REPLAY_DUPLICATE_EVENT');
        assertEqual(twice.firstFailure.index, 1);
        assertEqual(twice.applied, 1);

        const alreadyInSnap = replayEvents(snap, [snap.state.eventLog[0]]);
        assert(!alreadyInSnap.ok);
        assertEqual(alreadyInSnap.firstFailure.code, 'REPLAY_DUPLICATE_EVENT');
        assertEqual(alreadyInSnap.applied, 0);
      },
    },
    {
      name: 'urutan tick menurun → REPLAY_OUT_OF_ORDER; worldId asing → REPLAY_WORLD_MISMATCH',
      run() {
        const { snap, tailEvents } = buildWorld();
        const late = {
          id: 'evt_manual_urutan',
          worldId: snap.worldId,
          type: 'TIME_ADVANCED',
          timestamp: snap.state.currentTime, // tick 360 < tick setelah tailEvents[0]
          targetIds: [],
          cause: { type: 'TEST', eventIds: [] },
          payload: { minutes: 60, toTime: snap.state.currentTime },
          effects: [],
        };
        const outOfOrder = replayEvents(snap, [tailEvents[0], late]);
        assert(!outOfOrder.ok);
        assertEqual(outOfOrder.firstFailure.code, 'REPLAY_OUT_OF_ORDER');
        assertEqual(outOfOrder.firstFailure.index, 1);
        assertEqual(outOfOrder.applied, 1);

        const wrongWorld = { ...JSON.parse(JSON.stringify(tailEvents[0])), worldId: 'dunia-lain' };
        const mismatch = replayEvents(snap, [wrongWorld]);
        assert(!mismatch.ok);
        assertEqual(mismatch.firstFailure.code, 'REPLAY_WORLD_MISMATCH');
        assertEqual(mismatch.applied, 0);
      },
    },
    {
      name: 'payload.toTime tidak cocok timestamp → reducer gagal jujur (REPLAY_REDUCER_FAILED), applied 0',
      run() {
        const { snap, tailEvents } = buildWorld();
        const tampered = JSON.parse(JSON.stringify(tailEvents[0]));
        tampered.payload.toTime = snap.state.currentTime;
        const res = replayEvents(snap, [tampered]);
        assert(!res.ok);
        assertEqual(res.firstFailure.code, 'REPLAY_REDUCER_FAILED');
        assert(res.firstFailure.message.includes('tidak cocok'), 'pesan harus menjelaskan ketidakcocokan: ' + res.firstFailure.message);
        assertEqual(res.applied, 0);
      },
    },
    {
      name: 'replay tidak menerbitkan ke bus eksternal dan tidak menyentuh manager/RNG sumber',
      run() {
        const { m, snap, tailEvents } = buildWorld();
        let published = 0;
        m.bus.subscribe('*', () => { published++; });
        const rngBefore = m.rng.getState();
        const hashBefore = m.hash();
        const res = replayEvents(snap, tailEvents);
        assert(res.ok);
        assertEqual(published, 0, 'replay tidak boleh mempublikasikan event ke bus mana pun');
        assertDeepEqual(m.rng.getState(), rngBefore);
        assertEqual(m.hash(), hashBefore);
      },
    },
    {
      name: 'reducer kustom lewat options.reducers bekerja; snapshot tidak valid & events bukan array ditolak',
      run() {
        const m = new WorldManager({ allowNoRegistryFixture: true, seed: 5 });
        m.advanceMinutes(60);
        const snap = JSON.parse(JSON.stringify(m.snapshot()));
        const mark = m.dispatchNew({ type: 'TEST_MARK', payload: { mark: 'tanda-1' } });
        assert(mark.ok);
        const unsupported = replayEvents(snap, [mark.event]);
        assert(!unsupported.ok);
        assertEqual(unsupported.firstFailure.code, 'REPLAY_UNSUPPORTED');

        const supported = replayEvents(snap, [mark.event], {
          reducers: {
            TEST_MARK: (draft, event) => { draft.activeEvents.push({ id: event.id, mark: event.payload.mark }); },
          },
        });
        assert(supported.ok, 'reducer kustom harus bekerja: ' + JSON.stringify(supported.firstFailure));
        assertDeepEqual(supported.state.activeEvents, [{ id: mark.event.id, mark: 'tanda-1' }]);

        const badSnap = replayEvents({ kind: 'salah' }, []);
        assert(!badSnap.ok);
        assertEqual(badSnap.firstFailure.code, 'SNAPSHOT_INVALID');
        assertEqual(badSnap.state, null);
        assertThrows(() => replayEvents(snap, 'bukan-array'), 'array');
      },
    },
    {
      name: 'restoreAndContinue = restore + lanjut transaksi baru (BUKAN replay event); loadSnapshot semantik sama',
      run() {
        const { snap, expectedState } = buildWorld();
        const continued = WorldManager.restoreAndContinue(JSON.parse(JSON.stringify(snap)));
        assertEqual(continued.hash(), snap.stateHash);
        // Lanjutkan dengan transaksi baru yang sama seperti run penuh:
        continued.advanceDays(3);
        continued.advanceMinutes(90);
        continued.advanceDays(27);
        assertDeepEqual(continued.getState(), expectedState);

        const host = new WorldManager({ allowNoRegistryFixture: true, seed: 1 });
        host.loadSnapshot(JSON.parse(JSON.stringify(snap)));
        assertEqual(host.hash(), snap.stateHash);
        assertEqual(host.getState().eventLog.length, snap.state.eventLog.length);
      },
    },
  ];
}
