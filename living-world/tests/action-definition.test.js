// Suite B9 ActionDefinition (§83.1): validasi tertutup definisi &
// biaya resource, registry deterministik (duplikat ditolak, urut
// actionId), plannedDuration & kindMatches.
import {
  createActionRegistry,
  kindMatches,
  plannedDurationTicks,
  resolveActionRegistry,
  validateActionDefinition,
} from '../action/action-definition.js';
import { assert, assertDeepEqual, assertEqual, assertThrows } from './assert.js';

export function definitionFactory(over = {}) {
  return {
    actionId: 'eat',
    ownerSystemId: 'character-engine',
    actorKinds: [],
    targetKinds: [],
    preconditionIds: ['has-access'],
    effectIds: ['fed'],
    durationPolicy: { kind: 'fixed', ticks: 10 },
    resourceCosts: [{ resourceId: 'energy', quantityMilli: 1000 }],
    interruptionPolicy: 'any-boundary',
    priority: 50,
    concurrencyGroup: null,
    policyVersion: 'tes-v1',
    ...over,
  };
}

export function getActionDefinitionTests() {
  return [
    {
      name: 'B9 §83.1 validasi ActionDefinition tertutup',
      run() {
        assert(validateActionDefinition(definitionFactory()).valid);
        assert(!validateActionDefinition(definitionFactory({ liar: 1 })).valid, 'field asing ditolak');
        assert(!validateActionDefinition(definitionFactory({
          durationPolicy: { kind: 'instant', ticks: 5 },
        })).valid, 'instant wajib ticks 0');
        assert(!validateActionDefinition(definitionFactory({
          durationPolicy: { kind: 'fixed', ticks: -1 },
        })).valid);
        assert(!validateActionDefinition(definitionFactory({
          resourceCosts: [
            { resourceId: 'energy', quantityMilli: 1 },
            { resourceId: 'energy', quantityMilli: 2 },
          ],
        })).valid, 'resourceId unik per definisi');
        assert(!validateActionDefinition(definitionFactory({
          resourceCosts: [{ resourceId: 'energy', quantityMilli: 0 }],
        })).valid);
        assert(!validateActionDefinition(definitionFactory({ priority: 1.5 })).valid);
        assert(!validateActionDefinition(definitionFactory({
          interruptionPolicy: 'sometimes',
        })).valid);
      },
    },
    {
      name: 'B9 §83.1 registry terurut actionId, duplikat ditolak; resolve null = kosong',
      run() {
        const registry = createActionRegistry([
          definitionFactory({ actionId: 'zeta' }),
          definitionFactory({ actionId: 'alpha' }),
          definitionFactory({ actionId: 'mid' }),
        ]);
        assertDeepEqual(registry.list().map(d => d.actionId), ['alpha', 'mid', 'zeta']);
        assertEqual(registry.get('mid').actionId, 'mid');
        assertEqual(registry.get('hilang'), null);
        assertThrows(() => createActionRegistry([
          definitionFactory(), definitionFactory(),
        ]), 'ACTION_DEFINITION_DUPLICATE');
        assertEqual(resolveActionRegistry(null).list().length, 0);
        assertEqual(resolveActionRegistry([definitionFactory()]).get('eat').priority, 50);
      },
    },
    {
      name: 'B9 §83.1 plannedDurationTicks & kindMatches (kosong = semua kind)',
      run() {
        assertEqual(plannedDurationTicks(definitionFactory()), 10);
        assertEqual(plannedDurationTicks(definitionFactory({
          durationPolicy: { kind: 'instant', ticks: 0 },
        })), 0);
        assertEqual(plannedDurationTicks(definitionFactory({
          durationPolicy: { kind: 'condition', ticks: 0 },
        })), null);
        assertEqual(kindMatches([], 'anything'), true);
        assertEqual(kindMatches(['npc', 'player'], 'npc'), true);
        assertEqual(kindMatches(['npc'], 'animal'), false);
        assertEqual(kindMatches(['npc'], null), false);
      },
    },
  ];
}
