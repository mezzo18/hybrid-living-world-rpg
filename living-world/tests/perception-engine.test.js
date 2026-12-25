// Suite B6 Perception Engine — layanan (§79.5): ingest → belief →
// knowledge dengan replay persis, duplikat idempoten, laporan palsu
// tetap belief (bukan world fact), evidence kontradiksi → disputed,
// privasi getBelief antar-owner, retraksi eksplisit, penolakan
// observer tak dikenal / predikat tak terdaftar tanpa efek samping.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { canonicalClone } from '../shared/utilities/stable-stringify.js';
import { generatePopulation } from '../character/character-simulation.js';
import { createPredicateRegistry } from '../perception/observation.js';
import {
  getBelief,
  getKnownFacts,
  ingestObservation,
  retractBelief,
  updateBeliefFromEvidence,
} from '../perception/perception-engine.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function villageManager() {
  const w = new WorldManager({ worldId: 'b6-village', seed: 555 });
  generatePopulation(w, 2);
  return w;
}

function locationObservation(over = {}) {
  return {
    observerId: 'npc_000001', observedEntityId: 'npc_000002',
    predicate: 'location', value: 'village-workshop', modality: 'visual',
    reliabilityMilli: 90000, ...over,
  };
}

export function getPerceptionEngineTests() {
  return [
    {
      name: 'B6 §79.5 ingest: observasi+belief+evidence+knowledge, replayEvents persis',
      run() {
        const w = villageManager();
        const before = w.snapshot();
        const result = ingestObservation(w, locationObservation());
        assertEqual(result.ok, true, JSON.stringify(result.result ?? result));
        assertDeepEqual(result.events.map(e => e.type), [
          'OBSERVATION_RECORDED', 'BELIEF_CREATED', 'BELIEF_EVIDENCE_ADDED', 'KNOWLEDGE_ACQUIRED',
        ]);
        const belief = getBelief(w.getState(), 'npc_000001', result.belief.id);
        assertEqual(belief.status, 'active');
        assertEqual(belief.confidenceMilli, 100000, 'satu support penuh, tanpa kontradiksi');
        assertEqual(belief.value, 'village-workshop');
        const facts = getKnownFacts(w.getState(), 'npc_000001');
        assertEqual(facts.length, 1);
        assertEqual(facts[0].accessLevel, 'private');
        const replay = replayEvents(before, canonicalClone(result.events), { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
      },
    },
    {
      name: 'B6 §79.5 ingest duplikat idempoten: tanpa event & hash identik',
      run() {
        const w = villageManager();
        const first = ingestObservation(w, locationObservation());
        const hash = w.hash();
        const eventsBefore = w.getState().eventLog.length;
        const again = ingestObservation(w, locationObservation());
        assertEqual(again.duplicate, true);
        assertEqual(again.events.length, 0);
        assertEqual(w.hash(), hash);
        assertEqual(w.getState().eventLog.length, eventsBefore);
        assertEqual(first.observation.id, again.observation.id);
      },
    },
    {
      name: 'B6 §79.5 laporan palsu tetap belief — world truth tidak berubah',
      run() {
        const w = villageManager();
        const truthBefore = w.getState().characters.find(c => c.identity.id === 'npc_000002').identity.origin.locationId;
        const result = ingestObservation(w, locationObservation({
          value: 'gua-tersembunyi', modality: 'social', reliabilityMilli: 40000,
        }), { sourceTrustMilli: 50000 });
        assertEqual(result.ok, true);
        const belief = result.belief;
        assertEqual(belief.value, 'gua-tersembunyi', 'belief menyimpan klaim palsu apa adanya');
        assertEqual(belief.status, 'active', 'belief tetap belief aktif milik agen');
        const truthAfter = w.getState().characters.find(c => c.identity.id === 'npc_000002').identity.origin.locationId;
        assertEqual(truthAfter, truthBefore, 'state dunia target tidak disentuh perception');
        assertEqual(belief.confidenceMilli, 100000, 'confidence internal belief, bukan kebenaran dunia');
      },
    },
    {
      name: 'B6 §79.4 evidence kontradiksi via updateBeliefFromEvidence → disputed + BELIEF_DISPUTED, replay persis',
      run() {
        const w = villageManager();
        const created = ingestObservation(w, locationObservation(), { sourceTrustMilli: 10000 });
        // belief support weight = floor(90000*10000/100000)=9000 active.
        assertEqual(created.belief.confidenceMilli, 100000);
        const contra = ingestObservation(w, locationObservation({
          value: 'pasar', modality: 'document', reliabilityMilli: 100000,
        }), { sourceTrustMilli: 100000 });
        // Observasi kedua adalah proposisi BERBEDA (value lain) → belief baru sendiri.
        assertEqual(contra.ok, true);
        assert(contra.belief.id !== created.belief.id);
        const before = w.snapshot();
        const updated = updateBeliefFromEvidence(w, created.belief.id, {
          observationId: contra.observation.id, stance: 'contradicts', sourceTrustMilli: 100000,
        });
        assertEqual(updated.ok, true, JSON.stringify(updated.result ?? updated));
        assertDeepEqual(updated.events.map(e => e.type), ['BELIEF_EVIDENCE_ADDED', 'BELIEF_DISPUTED']);
        assertEqual(updated.belief.status, 'disputed');
        // support 9000 vs contradiction 100000 → floor(100000*9000/109000)=8256
        assertEqual(updated.belief.confidenceMilli, 8256);
        const replay = replayEvents(before, canonicalClone(updated.events), { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(replay.finalHash, w.hash());
        // Duplikat evidence yang sama idempoten.
        const hash = w.hash();
        const dup = updateBeliefFromEvidence(w, created.belief.id, {
          observationId: contra.observation.id, stance: 'contradicts', sourceTrustMilli: 100000,
        });
        assertEqual(dup.duplicate, true);
        assertEqual(w.hash(), hash);
      },
    },
    {
      name: 'B6 §79.5 privasi: getBelief owner lain null; getKnownFacts hanya milik owner',
      run() {
        const w = villageManager();
        const created = ingestObservation(w, locationObservation());
        assertEqual(getBelief(w.getState(), 'npc_000002', created.belief.id), null, 'A tidak membaca belief privat B');
        assert(getBelief(w.getState(), 'npc_000001', created.belief.id) !== null);
        assertEqual(getKnownFacts(w.getState(), 'npc_000002').length, 0);
        assertEqual(getKnownFacts(w.getState(), 'npc_000001').length, 1);
        assertEqual(
          getKnownFacts(w.getState(), 'npc_000001', { accessLevel: 'public' }).length, 0);
        assertThrows(() => getKnownFacts(w.getState(), 'npc_000001', { liar: 1 }), 'tidak dikenal');
      },
    },
    {
      name: 'B6 §79.4 retraksi eksplisit: status retracted, provenance utuh, evidence baru ditolak',
      run() {
        const w = villageManager();
        const created = ingestObservation(w, locationObservation());
        const retracted = retractBelief(w, created.belief.id);
        assertEqual(retracted.ok, true);
        assertEqual(retracted.belief.status, 'retracted');
        assert(retracted.belief.provenanceIds.length >= 1, 'provenance tidak dihapus');
        const again = retractBelief(w, created.belief.id);
        assertEqual(again.changed, false, 'retraksi kedua no-op');
        assertThrows(() => updateBeliefFromEvidence(w, created.belief.id, {
          observationId: created.observation.id, stance: 'supports', sourceTrustMilli: 1,
        }), 'BELIEF_RETRACTED');
        assertThrows(() => retractBelief(w, 'bel_hilang'), 'BELIEF_NOT_FOUND');
      },
    },
    {
      name: 'B6 §79.5 penolakan jujur: observer tak dikenal & predikat tak terdaftar tanpa event/hash berubah',
      run() {
        const w = villageManager();
        const hash = w.hash();
        assertThrows(() => ingestObservation(w, locationObservation({ observerId: 'npc_404' })), 'OBSERVATION_OBSERVER_UNKNOWN');
        assertEqual(w.hash(), hash);
        const registry = createPredicateRegistry({ location: 'string' });
        assertThrows(() => ingestObservation(w, locationObservation({ predicate: 'hobi', value: 'x' }), { predicateRegistry: registry }), 'UNREGISTERED');
        assertEqual(w.hash(), hash, 'penolakan sebelum transaksi apa pun');
        assertEqual(w.getState().observations, undefined, 'tanpa collection kosong hasil penolakan');
      },
    },
    {
      name: 'B6 §79.4 observasi kedua proposisi sama menambah support tanpa belief/knowledge ganda',
      run() {
        const w = villageManager();
        const first = ingestObservation(w, locationObservation({ reliabilityMilli: 50000 }), { sourceTrustMilli: 100000 });
        const second = ingestObservation(w, locationObservation({
          observedTick: 30, modality: 'document', reliabilityMilli: 100000,
        }), { sourceTrustMilli: 100000 });
        assertEqual(second.ok, true);
        assertEqual(second.belief.id, first.belief.id, 'proposisi sama → belief sama');
        assertDeepEqual(second.events.map(e => e.type), ['OBSERVATION_RECORDED', 'BELIEF_EVIDENCE_ADDED'],
          'tanpa BELIEF_CREATED/KNOWLEDGE_ACQUIRED kedua');
        assertEqual(getKnownFacts(w.getState(), 'npc_000001').length, 1);
        assertEqual(second.belief.provenanceIds.length, 2);
      },
    },
  ];
}
