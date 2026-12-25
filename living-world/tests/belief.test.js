// Suite B6 Belief — evidence aggregation (Blueprint v1.4 §79.4):
// weight floor, total cap 1000000, rumus confidence & status persis,
// duplikat evidence idempoten tanpa double count, proposisi identik
// kanonik, validasi tertutup, retracted terminal.
import { createObservation } from '../perception/observation.js';
import {
  applyEvidenceToDraft,
  computeBeliefConfidence,
  computeEvidenceTotals,
  computeEvidenceWeight,
  createPropositionKey,
  validateBeliefRecord,
  validateEvidenceLink,
  validateKnowledgeFact,
} from '../perception/belief.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

function draftWithBelief() {
  const obs1 = createObservation({
    observerId: 'npc_000001', observedEntityId: 'npc_000002',
    predicate: 'location', value: 'desa', modality: 'visual', reliabilityMilli: 100000,
  }, { tick: 10 });
  const obs2 = createObservation({
    observerId: 'npc_000001', observedEntityId: 'npc_000002',
    predicate: 'location', value: 'pasar', modality: 'document', reliabilityMilli: 50000,
  }, { tick: 20 });
  const draft = {
    observations: [obs1, obs2],
    beliefs: [{
      id: 'bel_tes', ownerId: 'npc_000001', subjectRef: 'npc_000002',
      predicate: 'location', value: 'desa', confidenceMilli: 0, status: 'disputed',
      provenanceIds: [], createdTick: 10, updatedTick: 10, lastEvidenceTick: 10,
      policyVersion: 'tes',
    }],
    evidenceLinks: [],
  };
  return { draft, obs1, obs2 };
}

export function getBeliefTests() {
  return [
    {
      name: 'B6 §79.4 weight & confidence eksak: floor, support saja 100000, seri 50000 active, kontradiksi menang disputed',
      run() {
        assertEqual(computeEvidenceWeight(100000, 100000), 100000);
        assertEqual(computeEvidenceWeight(33333, 50000), 16666, 'floor(33333*50000/100000)');
        assertEqual(computeEvidenceWeight(0, 100000), 0);
        assertDeepEqual(computeBeliefConfidence(100000, 0), { confidenceMilli: 100000, status: 'active' });
        assertDeepEqual(computeBeliefConfidence(50000, 50000), { confidenceMilli: 50000, status: 'active' });
        assertDeepEqual(computeBeliefConfidence(40000, 60000), { confidenceMilli: 40000, status: 'disputed' });
        assertDeepEqual(computeBeliefConfidence(0, 50000), { confidenceMilli: 0, status: 'disputed' });
        assertDeepEqual(computeBeliefConfidence(0, 0), { confidenceMilli: 0, status: 'disputed' });
        assertDeepEqual(computeBeliefConfidence(1, 2), { confidenceMilli: 33333, status: 'disputed' });
      },
    },
    {
      name: 'B6 §79.4 applyEvidenceToDraft: mendukung → active 100000; kontradiksi seri → tetap active 50000',
      run() {
        const { draft, obs1, obs2 } = draftWithBelief();
        const first = applyEvidenceToDraft(draft, 'bel_tes', {
          observationId: obs1.id, stance: 'supports', sourceTrustMilli: 100000,
        });
        assertEqual(first.added, true);
        assertEqual(first.belief.status, 'active');
        assertEqual(first.belief.confidenceMilli, 100000);
        assertEqual(first.evidence.weightMilli, 100000);
        const second = applyEvidenceToDraft(draft, 'bel_tes', {
          observationId: obs2.id, stance: 'contradicts', sourceTrustMilli: 100000,
        });
        // support 100000, contradiction 50000 → confidence floor(100000*100000/150000)=66666, tetap active.
        assertEqual(second.belief.confidenceMilli, 66666);
        assertEqual(second.belief.status, 'active');
        assertDeepEqual(second.belief.provenanceIds, [obs1.id, obs2.id].sort());
        assertEqual(second.belief.lastEvidenceTick, 20);
      },
    },
    {
      name: 'B6 §79.4 evidence kontradiksi melebihi support → disputed & confidence turun',
      run() {
        const { draft, obs1, obs2 } = draftWithBelief();
        applyEvidenceToDraft(draft, 'bel_tes', {
          observationId: obs1.id, stance: 'supports', sourceTrustMilli: 10000, // weight 10000
        });
        const result = applyEvidenceToDraft(draft, 'bel_tes', {
          observationId: obs2.id, stance: 'contradicts', sourceTrustMilli: 100000, // weight 50000
        });
        assertEqual(result.belief.status, 'disputed');
        assertEqual(result.belief.confidenceMilli, 16666, 'floor(100000*10000/60000)');
        const totals = computeEvidenceTotals(draft.evidenceLinks, 'bel_tes');
        assertDeepEqual(totals, { supportTotal: 10000, contradictionTotal: 50000 });
      },
    },
    {
      name: 'B6 §79.4 duplikat evidence (belief, observasi) idempoten: tanpa double count',
      run() {
        const { draft, obs1 } = draftWithBelief();
        const first = applyEvidenceToDraft(draft, 'bel_tes', {
          observationId: obs1.id, stance: 'supports', sourceTrustMilli: 100000,
        });
        const again = applyEvidenceToDraft(draft, 'bel_tes', {
          observationId: obs1.id, stance: 'supports', sourceTrustMilli: 100000,
        });
        assertEqual(again.added, false);
        assertEqual(again.evidence.id, first.evidence.id);
        assertEqual(draft.evidenceLinks.length, 1);
        assertEqual(computeEvidenceTotals(draft.evidenceLinks, 'bel_tes').supportTotal, 100000);
      },
    },
    {
      name: 'B6 §79.4 total evidence dijepit 1000000 per sisi',
      run() {
        const { draft } = draftWithBelief();
        // 12 observasi pendukung berbeda @100000 → 1.2M mentah, dijepit 1M.
        for (let i = 0; i < 12; i++) {
          const obs = createObservation({
            observerId: 'npc_000001', observedEntityId: 'npc_000002',
            predicate: 'seen-' + i, value: i, modality: 'document', reliabilityMilli: 100000,
          }, { tick: 30 + i });
          draft.observations.push(obs);
          applyEvidenceToDraft(draft, 'bel_tes', {
            observationId: obs.id, stance: 'supports', sourceTrustMilli: 100000,
          });
        }
        assertEqual(computeEvidenceTotals(draft.evidenceLinks, 'bel_tes').supportTotal, 1000000);
        assertEqual(draft.beliefs[0].confidenceMilli, 100000);
      },
    },
    {
      name: 'B6 §79.2 propositionKey kanonik: tuple sama sama persis, beda nilai/subjek beda',
      run() {
        const a = createPropositionKey('npc_000002', 'location', { desa: 1, pasar: 2 });
        const b = createPropositionKey('npc_000002', 'location', { pasar: 2, desa: 1 });
        assertEqual(a, b, 'urutan kunci objek tidak berpengaruh (canonical stringify)');
        assert(a !== createPropositionKey('npc_000002', 'location', { desa: 1 }));
        assert(a !== createPropositionKey(null, 'location', { desa: 1, pasar: 2 }));
        assert(a !== createPropositionKey('npc_000002', 'lain', { desa: 1, pasar: 2 }));
      },
    },
    {
      name: 'B6 §79.2 validasi tertutup belief/evidence/knowledge',
      run() {
        const { draft, obs1 } = draftWithBelief();
        const result = applyEvidenceToDraft(draft, 'bel_tes', {
          observationId: obs1.id, stance: 'supports', sourceTrustMilli: 50000,
        });
        assert(validateBeliefRecord(result.belief).valid);
        assert(validateEvidenceLink(result.evidence).valid);
        assert(!validateBeliefRecord({ ...result.belief, liar: 1 }).valid);
        assert(!validateBeliefRecord({ ...result.belief, confidenceMilli: 100001 }).valid);
        assert(!validateEvidenceLink({ ...result.evidence, stance: 'netral' }).valid);
        const fact = {
          id: 'know_1', ownerId: 'npc_000001', propositionKey: 'k', beliefId: 'bel_tes',
          accessLevel: 'shareable', acquiredTick: 10,
        };
        assert(validateKnowledgeFact(fact).valid);
        assert(!validateKnowledgeFact({ ...fact, accessLevel: 'secret' }).valid);
      },
    },
    {
      name: 'B6 §79.4 belief retracted terminal untuk evidence baru; belief/observasi hilang ditolak',
      run() {
        const { draft, obs1 } = draftWithBelief();
        draft.beliefs[0].status = 'retracted';
        assertThrows(() => applyEvidenceToDraft(draft, 'bel_tes', {
          observationId: obs1.id, stance: 'supports', sourceTrustMilli: 1,
        }), 'BELIEF_RETRACTED');
        const fresh = draftWithBelief();
        assertThrows(() => applyEvidenceToDraft(fresh.draft, 'bel_hilang', {
          observationId: fresh.obs1.id, stance: 'supports', sourceTrustMilli: 1,
        }), 'BELIEF_NOT_FOUND');
        assertThrows(() => applyEvidenceToDraft(fresh.draft, 'bel_tes', {
          observationId: 'obs_hilang', stance: 'supports', sourceTrustMilli: 1,
        }), 'OBSERVATION_NOT_FOUND');
        assertThrows(() => applyEvidenceToDraft(fresh.draft, 'bel_tes', {
          observationId: fresh.obs1.id, stance: 'supports', sourceTrustMilli: 100001,
        }), 'sourceTrustMilli');
      },
    },
  ];
}
