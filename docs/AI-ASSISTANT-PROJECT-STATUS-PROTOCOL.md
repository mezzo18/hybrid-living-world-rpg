# AI Assistant Project Status Protocol

**Project:** Hybrid Living World RPG / Universal Modular Living World Simulation Engine  
**Purpose:** Give the AI assistant operating inside Perchance a reliable, read-only way to understand the project's current direction and assess documented progress.

## 1. Source-of-truth boundaries

GitHub documentation is a reference source for project intent, architecture, implementation order, decisions, milestone acceptance criteria, and recorded progress.

The Perchance AI assistant MAY read the relevant Markdown documentation from the GitHub repository using read-only access, when that capability is available.

This permission is limited to documentation and status review. It does NOT authorize the Perchance runtime or implementation to:
- fetch, import, execute, or depend on application code from GitHub;
- treat GitHub as the runtime code source;
- modify repository files, commits, branches, issues, or pull requests;
- claim that code or tests were executed merely because a document says they passed.

The actual runtime and implementation environment remains Perchance. The GitHub repository is a published review/audit copy and documentation reference.

## 2. Documents to consult

When starting a substantial task, assessing project status, or choosing the next milestone, consult these documents in this order:

1. `docs/PROJECT-HANDOFF-2026-12-23.md` — workflow boundaries, known status, current handoff, and unresolved caveats.
2. `docs/IMPLEMENTATION-ROADMAP-UNIVERSAL-ENGINE.md` — dependency-ordered phases and implementation sequence.
3. `docs/architecture/UNIVERSAL-MODULAR-LIVING-WORLD-ENGINE.md` — target architecture and system contracts.
4. `SPEC.md` — current implementation specification and active milestone requirements.
5. `AI-TEST.md` — recorded test commands, results, hashes, and verification limitations.
6. Relevant milestone reports or architecture decisions, when linked or available.

The original technical blueprint is a foundational source, but its presence in the repository has not yet been confirmed. Do not claim to have read it from GitHub unless it is actually available there.

## 3. How to assess progress

For every feature or milestone being assessed, distinguish these states:

- **Planned:** appears in the roadmap or architecture, but no implementation evidence has been reviewed.
- **In progress:** implementation work or a partial report exists, but acceptance criteria are not all demonstrated.
- **Implemented:** relevant code exists in the reviewed implementation snapshot.
- **Test-reported:** a test report records passing results; record its date, code revision/hash, test environment, and scope when available.
- **Independently verified:** the evaluator actually ran the relevant tests in the stated environment and observed the results.
- **Accepted:** the milestone's documented Definition of Done is satisfied and the project owner/review workflow has accepted it.

Do not collapse these states. In particular, “implemented” does not automatically mean “tested,” and a reported pass is not the same as an independently reproduced pass.

For each status conclusion, state the evidence used:
- document path and revision/commit, if known;
- implementation files and revision/hash, if inspected;
- test report and test environment;
- missing evidence or unresolved gaps.

If the assistant can only read documentation and cannot inspect the current implementation or execute tests, it must label its conclusion **documentation-based assessment**, not verified implementation status.

## 4. Choosing the next task

Before proposing or starting a milestone:

1. Identify the latest documented accepted milestone.
2. Check the active milestone and its Definition of Done in `SPEC.md` and the handoff.
3. Check the roadmap dependencies; do not skip prerequisite phases just because a later feature is attractive.
4. Check the current implementation and test evidence when available.
5. Continue from the actual unfinished work. Do not redo accepted work without a concrete defect, compatibility issue, or explicit project-owner decision.
6. If documents conflict or appear stale, report the conflict and request an audit/update rather than silently choosing whichever statement is convenient.

The roadmap is a dependency guide, not proof that a phase has been implemented. The active SPEC and reviewed implementation determine the immediate engineering task.

## 5. Responsibilities and workflow

- **Perchance AI assistant:** may read project documentation, explain the current documented state, compare a proposed task against architecture/roadmap constraints, and prepare implementation work inside the Perchance workflow. It must not write to GitHub unless the project owner explicitly changes this policy.
- **Perchance implementation/runtime:** executes the project in Perchance and produces implementation/test evidence there.
- **Project owner:** publishes the relevant implementation snapshot and test reports to GitHub or supplies them for review.
- **ChatGPT reviewer:** inspects the published GitHub copy, distinguishes static inspection from actual execution, evaluates milestone evidence, and maintains project documentation on the dedicated documentation branch after review/acceptance.

The documentation branch is `docs/project-documentation`; documentation changes are kept separate from implementation changes. The existing documentation pull request is the review path for those documentation commits.

## 6. Required status-report format

When asked “sudah sampai mana?” or “apa berikutnya?”, report concisely:

1. **Latest accepted milestone**
2. **Current milestone / phase**
3. **Implemented but not yet accepted**
4. **Test evidence** — reported versus independently run, with revision/environment where known
5. **Open blockers or missing evidence**
6. **Next task** — the smallest dependency-valid step, with its acceptance criteria

Always include an “as of” date or repository revision when available. If the latest repository state cannot be accessed, say that the assessment is based on the last available documentation and may be stale.

## 7. Non-negotiable architecture constraints

Status reviews and implementation proposals must preserve the project's central direction:

- one shared simulation/world state for Text RPG, top-down Pixel RPG, and future presentation modes;
- presentation adapters do not own or directly mutate simulation state;
- validated commands/transactions are the route for state changes;
- deterministic simulation, seeded randomness, replay integrity, validation, and versioned migrations;
- modular domain systems with explicit ownership and extension contracts;
- autonomous/emergent NPC and group behavior driven by world state rather than one-off hard-coded scripts;
- AI is optional narrative/enrichment assistance, not the authoritative world-state mutator;
- spatial simulation is independent of camera, renderer, and presentation style.

New proposals should be checked against the architecture document and active SPEC rather than treating this list as permission to bypass their detailed contracts.

---
*This protocol defines documentation access and status-assessment rules. It does not itself prove that any planned system has been implemented.*
