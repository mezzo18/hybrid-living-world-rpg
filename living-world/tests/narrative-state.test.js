// Suite B11 Narrative State (§88.3): world flags typed hanya dari
// event ter-commit; type/scope flag tetap; narrative log proyeksi
// murni tanpa mutasi; teks AI untrusted dengan provenance.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { generatePopulation } from '../character/character-simulation.js';
import {
  getNarrativeLog,
  getWorldFlags,
  recordNarrativeText,
  setWorldFlag,
  validateNarrativeText,
  validateWorldFlag,
} from '../quest/narrative-state.js';
import { assert, assertEqual, assertThrows } from './assert.js';

function managerWithSource(worldId, seed) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 2);
  return { w, sourceEventId: w.getState().eventLog.at(-1).id };
}

export function getNarrativeStateTests() {
  return [
    {
      name: 'B11 §88.3 validasi flag & narrative text tertutup (trust untrusted)',
      run() {
        assert(validateWorldFlag({
          flagId: 'gate_open', valueType: 'boolean', value: true,
          scope: 'world', updatedTick: 0, sourceEventId: 'evt_1',
        }).valid);
        assert(!validateWorldFlag({
          flagId: 'gate_open', valueType: 'boolean', value: 'ya',
          scope: 'world', updatedTick: 0, sourceEventId: 'evt_1',
        }).valid);
        assert(validateNarrativeText({
          id: 'n1', sourceEventId: 'evt_1', promptVersion: 'p1', contextHash: 'ctx_1',
          text: 'teks', tick: 0, trust: 'untrusted',
        }).valid);
        assert(!validateNarrativeText({
          id: 'n1', sourceEventId: 'evt_1', promptVersion: 'p1', contextHash: 'ctx_1',
          text: 'teks', tick: 0, trust: 'trusted',
        }).valid);
      },
    },
    {
      name: 'B11 §88.3 setWorldFlag wajib source ter-commit; type/scope mismatch ditolak; nilai sama no-op',
      run() {
        const { w, sourceEventId } = managerWithSource('b11-narrative-flags', 2401);
        assertThrows(() => setWorldFlag(w, { flagId: 'x', value: true }, { sourceEventId: 'evt_hantu' }),
          'SOURCE_EVENT_NOT_FOUND');
        const set = setWorldFlag(w, { flagId: 'gate_open', value: true }, { sourceEventId });
        assertEqual(set.ok, true);
        assertEqual(set.flag.valueType, 'boolean');
        const typeMismatch = setWorldFlag(w, { flagId: 'gate_open', value: 'ya' }, { sourceEventId });
        assertEqual(typeMismatch.ok, false);
        assertEqual(typeMismatch.reason, 'VALUE_TYPE_MISMATCH');
        const scopeMismatch = setWorldFlag(w, { flagId: 'gate_open', value: true, scope: 'personal' }, { sourceEventId });
        assertEqual(scopeMismatch.ok, false);
        assertEqual(scopeMismatch.reason, 'SCOPE_MISMATCH');
        const same = setWorldFlag(w, { flagId: 'gate_open', value: true }, { sourceEventId });
        assertEqual(same.changed, false);
        assertEqual(same.events.length, 0);
        const changed = setWorldFlag(w, { flagId: 'gate_open', value: false }, { sourceEventId });
        assertEqual(changed.changed, true);
        assertEqual(getWorldFlags(w.getState()).length, 1);
      },
    },
    {
      name: 'B11 §88.3 narrative log adalah proyeksi murni (hash tak berubah) dari eventLog',
      run() {
        const { w, sourceEventId } = managerWithSource('b11-narrative-log', 2402);
        setWorldFlag(w, { flagId: 'gate_open', value: true }, { sourceEventId });
        const text = recordNarrativeText(w, {
          sourceEventId, promptVersion: 'narr-v1', contextHash: 'ctx_abc',
          text: 'Gerbang terbuka lebar.',
        });
        assertEqual(text.ok, true, JSON.stringify(text.reason ?? ''));
        assertEqual(text.entry.trust, 'untrusted');
        const hash = w.hash();
        const log = getNarrativeLog(w.getState());
        assertEqual(w.hash(), hash, 'proyeksi tidak memutasi state');
        const kinds = log.map(e => e.kind);
        assert(kinds.includes('world-flag'));
        assert(kinds.includes('narrative-text'));
        const textEntry = log.find(e => e.kind === 'narrative-text');
        assertEqual(textEntry.trust, 'untrusted');
        assertEqual(textEntry.provenanceEventId, sourceEventId);
      },
    },
    {
      name: 'B11 §88.3 replay WORLD_FLAG_CHANGED + NARRATIVE_TEXT_RECORDED persis',
      run() {
        const { w, sourceEventId } = managerWithSource('b11-narrative-replay', 2403);
        const before = w.snapshot();
        const flag = setWorldFlag(w, { flagId: 'gate_open', value: true }, { sourceEventId });
        const text = recordNarrativeText(w, {
          sourceEventId, promptVersion: 'narr-v1', contextHash: 'ctx_abc', text: 'Teks uji.',
        });
        const replay = replayEvents(before, [...flag.events, ...text.events],
          { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      },
    },
  ];
}
