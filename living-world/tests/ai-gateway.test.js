// Suite B11 AI Gateway (§89.2): request/response tervalidasi,
// context segar, action/target terdaftar, timeout/malformed/
// provider-error/cancelled → fallback deterministik tercatat,
// duplikat tanpa panggilan provider kedua, replay tanpa provider
// call, tanpa secret/teks penuh di state.
import { WorldManager } from '../core/world-manager.js';
import { replayEvents } from '../core/event-replay.js';
import { generatePopulation } from '../character/character-simulation.js';
import {
  createAIRequest,
  findAIResponseRecord,
  getAIProposals,
  hashContext,
  requestAIResponse,
  validateAIOutput,
  validateAIRequest,
} from '../ai/ai-gateway.js';
import { assert, assertEqual, assertThrows } from './assert.js';

const CONTEXT = hashContext({ tick: 0, region: 'lembah' });

function makeRequest(overrides = {}) {
  return {
    requestId: 'ai_req_1', providerId: 'provider-tes', modelId: 'model-1',
    promptVersion: 'prompt-v1', contextHash: CONTEXT,
    allowedOutputSchema: { kind: 'dialogue' }, timeoutMs: 1000,
    cancellationToken: null, ...overrides,
  };
}
function managerWithPopulation(worldId, seed) {
  const w = new WorldManager({ worldId, seed });
  generatePopulation(w, 2);
  return w;
}

export function getAIGatewayTests() {
  return [
    {
      name: 'B11 §89.2 validasi request tertutup: field secret asing ditolak; hashContext deterministik',
      run() {
        assert(validateAIRequest(makeRequest()).valid);
        assertThrows(() => createAIRequest(makeRequest({ apiKey: 'rahasia-123' })), 'AI_REQUEST_INVALID');
        assertEqual(createAIRequest(makeRequest()).requestId, 'ai_req_1');
        assertEqual(hashContext({ tick: 0, region: 'lembah' }), CONTEXT);
        assert(validateAIOutput({ kind: 'dialogue', text: 'halo', intentCandidate: null }).valid);
        assert(!validateAIOutput({ kind: 'dialogue', text: 'halo', intentCandidate: { intentType: 'x', targetRef: null, parameters: {} } }).valid);
      },
    },
    {
      name: 'B11 §89.2 accepted dialogue: record terhash, teks penuh TIDAK tersimpan di state',
      async run() {
        const w = managerWithPopulation('b11-ai-dialogue', 2601);
        const result = await requestAIResponse(w, makeRequest(), {
          provider: async () => ({ kind: 'dialogue', text: 'Halo, pagi yang indah.', intentCandidate: null }),
          currentContextHash: CONTEXT,
        });
        assertEqual(result.ok, true, JSON.stringify(result.reasonCode ?? ''));
        assertEqual(result.record.status, 'accepted');
        assert(result.record.outputHash && result.record.outputHash.startsWith('out_'));
        const stateJson = JSON.stringify(w.getState());
        assert(!stateJson.includes('Halo, pagi yang indah.'), 'teks provider tidak disimpan utuh');
        assert(!stateJson.includes('rahasia'), 'tidak ada secret');
        assertEqual(findAIResponseRecord(w.getState(), 'ai_req_1').status, 'accepted');
      },
    },
    {
      name: 'B11 §89.2 konteks basi ditolak sebagai invalid STALE_CONTEXT tanpa memanggil provider',
      async run() {
        const w = managerWithPopulation('b11-ai-stale', 2602);
        let calls = 0;
        const result = await requestAIResponse(w, makeRequest(), {
          provider: async () => { calls += 1; return { kind: 'dialogue', text: 'x', intentCandidate: null }; },
          currentContextHash: hashContext({ tick: 99 }),
        });
        assertEqual(result.ok, false);
        assertEqual(result.record.status, 'invalid');
        assertEqual(result.record.reasonCode, 'STALE_CONTEXT');
        assertEqual(result.record.fallback, 'no-op');
        assertEqual(calls, 0);
      },
    },
    {
      name: 'B11 §89.2 timeout & provider-error → fallback tercatat deterministik (template/no-op)',
      async run() {
        const w = managerWithPopulation('b11-ai-timeout', 2603);
        const timedOut = await requestAIResponse(w, makeRequest({ requestId: 'ai_timeout', timeoutMs: 20 }), {
          provider: () => new Promise(() => {}),
          currentContextHash: CONTEXT,
          fallbackText: 'Maaf, saya tidak dapat menjawab sekarang.',
        });
        assertEqual(timedOut.record.status, 'timeout');
        assertEqual(timedOut.record.fallback, 'template');
        assert(timedOut.record.outputHash !== null);

        const errored = await requestAIResponse(w, makeRequest({ requestId: 'ai_error' }), {
          provider: async () => { throw new Error('provider down'); },
          currentContextHash: CONTEXT,
        });
        assertEqual(errored.record.status, 'provider-error');
        assertEqual(errored.record.fallback, 'no-op');
      },
    },
    {
      name: 'B11 §89.2 output malformed & kind tak cocok skema → invalid/malformed tercatat',
      async run() {
        const w = managerWithPopulation('b11-ai-malformed', 2604);
        const malformed = await requestAIResponse(w, makeRequest({ requestId: 'ai_bad1' }), {
          provider: async () => ({ kind: 'aneh', text: 42 }),
          currentContextHash: CONTEXT,
        });
        assertEqual(malformed.record.status, 'malformed');
        const mismatch = await requestAIResponse(w, makeRequest({ requestId: 'ai_bad2' }), {
          provider: async () => ({ kind: 'summary', text: 'ringkasan', intentCandidate: null }),
          currentContextHash: CONTEXT,
        });
        assertEqual(mismatch.record.status, 'invalid');
        assertEqual(mismatch.record.reasonCode, 'SCHEMA_MISMATCH');
      },
    },
    {
      name: 'B11 §89.2 intent-candidate: action tak terdaftar & target tak dikenal ditolak; valid tercatat sebagai proposal',
      async run() {
        const w = managerWithPopulation('b11-ai-proposal', 2605);
        const candidateRequest = (id) => makeRequest({
          requestId: id, allowedOutputSchema: { kind: 'intent-candidate' },
        });
        const badAction = await requestAIResponse(w, candidateRequest('ai_cand_bad'), {
          provider: async () => ({
            kind: 'intent-candidate', text: null,
            intentCandidate: { intentType: 'explode', targetRef: 'npc_000001', parameters: {} },
          }),
          currentContextHash: CONTEXT, allowedActionIds: ['interact'],
        });
        assertEqual(badAction.record.status, 'invalid');
        assertEqual(badAction.record.reasonCode, 'INVALID_ACTION');
        assertEqual(badAction.record.proposal, null);

        const badTarget = await requestAIResponse(w, candidateRequest('ai_cand_target'), {
          provider: async () => ({
            kind: 'intent-candidate', text: null,
            intentCandidate: { intentType: 'interact', targetRef: 'hantu_9', parameters: {} },
          }),
          currentContextHash: CONTEXT, allowedActionIds: ['interact'],
        });
        assertEqual(badTarget.record.reasonCode, 'INVALID_TARGET');

        const good = await requestAIResponse(w, candidateRequest('ai_cand_good'), {
          provider: async () => ({
            kind: 'intent-candidate', text: null,
            intentCandidate: { intentType: 'interact', targetRef: 'npc_000001', parameters: { mode: 'talk' } },
          }),
          currentContextHash: CONTEXT, allowedActionIds: ['interact'],
        });
        assertEqual(good.ok, true, JSON.stringify(good.record.reasonCode ?? ''));
        assertEqual(good.events.map(e => e.type).includes('AI_PROPOSAL_RECORDED'), true);
        assertEqual(getAIProposals(w.getState()).length, 1);
        assertEqual(getAIProposals(w.getState())[0].proposal.intentType, 'interact');
      },
    },
    {
      name: 'B11 §89.2 duplikat requestId tanpa provider call kedua; replay tanpa provider call sama sekali',
      async run() {
        const w = managerWithPopulation('b11-ai-replay', 2606);
        let calls = 0;
        const provider = async () => {
          calls += 1;
          return { kind: 'dialogue', text: 'jawaban', intentCandidate: null };
        };
        const before = w.snapshot();
        const first = await requestAIResponse(w, makeRequest(), { provider, currentContextHash: CONTEXT });
        assertEqual(first.ok, true);
        const dup = await requestAIResponse(w, makeRequest(), { provider, currentContextHash: CONTEXT });
        assertEqual(dup.duplicate, true);
        assertEqual(calls, 1, 'provider dipanggil tepat sekali');
        const replay = replayEvents(before, first.events, { expectedState: w.getState() });
        assert(replay.ok, JSON.stringify(replay.firstFailure ?? replay.firstDifference));
        assertEqual(calls, 1, 'replay tidak memanggil provider');
        assertEqual(replay.finalHash, w.hash());
      },
    },
    {
      name: 'B11 §89.2 cancellationToken yang dibatalkan pemanggil → cancelled tanpa provider call',
      async run() {
        const w = managerWithPopulation('b11-ai-cancelled', 2607);
        let calls = 0;
        const result = await requestAIResponse(w, makeRequest({ cancellationToken: 'tok_1' }), {
          provider: async () => { calls += 1; return { kind: 'dialogue', text: 'x', intentCandidate: null }; },
          currentContextHash: CONTEXT,
          isCancelled: (token) => token === 'tok_1',
        });
        assertEqual(result.record.status, 'cancelled');
        assertEqual(calls, 0);
      },
    },
  ];
}
