# Tahap G — Consolidated Remediation Package (Pegi → Sane)

**Status:** READY_FOR_SANE_IMPLEMENTATION  
**Owner:** mezzo18  
**Architecture / audit / specification:** Pegi  
**Implementation:** Sane  
**Target base:** `main` at `618d8398562fd16ca86eed2021c019bd56755521`  
**Scope:** Minimal, contract-preserving hardening of the production transaction entry point.

## 1. Purpose

Close the confirmed production-path gap where `WorldManager.dispatchPlan()` can call `TransactionManager.executePlan()` without a registry, which disables registry ownership checks and actual write-domain diff validation.

This is a security/integrity boundary defect, not a request for a broad refactor.

## 2. Confirmed finding

### F-G-01 — Production dispatchPlan defaults to registry bypass

**Severity:** High (transaction ownership / write-barrier integrity)  
**Files:**
- `living-world/core/world-manager.js`
- `living-world/core/transaction-manager.js` (behavior reference; avoid changing unless strictly necessary)
- `living-world/tests/transaction-ownership.test.js`
- optionally `living-world/tests/transaction-boundary.test.js`

**Evidence in current main:**

`WorldManager` stores its production registry as `this.registry`. Its production constructor creates a default registry unless the isolated-fixture option is explicitly enabled.

However, current `dispatchPlan` is:

```js
dispatchPlan(plan, registry = null) {
  // ...
  const result = this.transactions.executePlan(this._state, plan, registry);
}
```

In `TransactionManager.executePlan`, both registry preflight checks (actor/writer ownership, declared write-set, patch authority, event publish policy) and post-patch `writeDomainViolations` checks are conditional on `if (registry)`.

Therefore a normal production call `manager.dispatchPlan(plan)` passes null and skips those checks even though `manager.registry` exists. Existing ownership tests pass a registry explicitly, so they do not cover this default call path.

## 3. Required behavior

1. A production `WorldManager` must always enforce the registry it owns when callers omit the optional registry argument.
2. Passing `null` or `undefined` must not silently disable ownership validation for a production manager.
3. An explicitly supplied non-null registry remains usable for existing fixture/integration cases, subject to the current contract.
4. An isolated fixture created with the explicit `allowNoRegistryFixture: true` option may retain its intentional no-registry behavior. Do not re-enable a no-registry mode for ordinary production managers.
5. Keep `TransactionManager.executePlan` compatibility behavior unchanged unless a narrowly justified change is required. Prefer fixing the manager boundary rather than weakening compatibility tests.
6. Do not change event semantics, patch ordering, revision behavior, RNG semantics, persistence format, or public command contracts.

## 4. Implementation direction

In `WorldManager.dispatchPlan`, resolve the effective registry from the manager-owned registry whenever the optional argument is absent/null:

```js
const effectiveRegistry = registry ?? this.registry;
const result = this.transactions.executePlan(this._state, plan, effectiveRegistry);
```

This is the expected minimal direction, not permission for unrelated refactoring. Confirm the repository's supported JavaScript runtime accepts nullish coalescing (the codebase already uses modern ESM syntax). If there is a compatibility constraint, use an equivalent explicit null/undefined check.

Do not use truthy fallback that changes behavior for invalid non-null values. Preserve clear error behavior for invalid explicit registry objects.

## 5. Required regression tests

Add tests to the existing ownership/boundary test suites.

### T1 — Default production dispatch enforces declared write-set

- Construct a normal production `WorldManager` (do not pass `allowNoRegistryFixture`).
- Build a plan whose context declares only `character.needs`.
- Include a patch for an undeclared or unowned domain (e.g. `character.biology`).
- Call `manager.dispatchPlan(plan)` with **no second registry argument**.
- Expect rejection before the mutator runs.
- Expect the appropriate ownership/write-set error code (prefer the same code the equivalent explicit-registry test currently asserts).

### T2 — Default production dispatch enforces actual diff barrier

- Call `dispatchPlan(plan)` without a registry.
- Declare an authorized domain, but make the patch mutate a second domain not declared in the plan.
- Expect `WRITE_DOMAIN_VIOLATION`.
- Assert no state commit.

### T3 — Atomic failure invariants

For T1 and T2 capture and compare before/after:
- canonical state hash;
- revision;
- event-log length and IDs;
- RNG state.

All must remain unchanged on rejection. Confirm no mutator runs for preflight rejection.

### T4 — Valid default production call

- Use a valid plan with the manager's registered owner and declared write-set.
- Call `dispatchPlan(plan)` without a registry argument.
- Expect success and exactly one revision increment.
- Confirm expected event publication occurs after commit.

### T5 — Explicit isolated fixture compatibility

- Construct a manager with `allowNoRegistryFixture: true`.
- Verify the documented fixture-only no-registry path remains available if existing tests/contracts depend on it.
- Ensure this exception cannot be reached by a normal production manager.

## 6. Acceptance criteria

- [ ] `dispatchPlan(plan)` on a production manager uses `this.registry`.
- [ ] Explicit null does not disable registry checks on a production manager.
- [ ] T1–T5 pass.
- [ ] Existing transaction ownership, transaction boundary, world-runtime, and integration suites pass.
- [ ] Full source test suite passes twice with deterministic results.
- [ ] Published Perchance bundle tests pass using the same source revision.
- [ ] Architecture audit remains clean (no new cycles or private cross-module dependencies).
- [ ] Golden replay and integration hashes remain unchanged except where a test fixture intentionally exercises the newly rejected invalid plan.
- [ ] No broad refactor and no unrelated API/schema/event/persistence changes.

## 7. Required evidence from Sane

Return one implementation report containing:
- commit SHA and changed-file list;
- exact behavior change;
- test names and results;
- full-suite totals (two runs);
- Perchance chunked test totals and suite count;
- architecture audit count / violations / cycles;
- golden replay and integration hash comparison;
- any compatibility deviation from this specification, with evidence and rationale.

## 8. Non-goals

- Do not redesign the transaction manager.
- Do not weaken or bypass ownership checks.
- Do not change the rules for cross-domain coordinator plans.
- Do not alter the event bus, scheduler, RNG, persistence, or pending-world-time implementation.
- Do not mark Tahap G accepted.
- Do not update acceptance changelog/status as accepted. The implementation must be independently audited by Pegi and explicitly approved by mezzo18 first.

## 9. Workflow

Sane implements this complete package in one coherent change set and reports evidence. Pegi then independently audits the resulting commit and tests. If new verified blockers arise during that audit, Pegi will consolidate them into a single follow-up package rather than issuing piecemeal instructions.

**Current milestone status remains:** `READY_FOR_PEGI_REAUDIT_NOT_ACCEPTED`.
