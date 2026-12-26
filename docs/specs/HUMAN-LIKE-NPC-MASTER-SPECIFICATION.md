# HUMAN-LIKE NPC — MASTER SPECIFICATION

**Project:** Hybrid Living World RPG  
**Document type:** Architecture and behavioral specification  
**Document status:** PROPOSAL — pending repository audit and explicit owner approval  
**Owner:** mezzo18  
**Architect / auditor:** Pegi  
**Implementer:** Sane  
**Runtime environment:** Perchance  
**Version:** 0.1.0  
**Date:** 2026-12-27

---

## 0. Purpose and status

This document defines the target capabilities, behavioral requirements, architecture constraints, validation strategy, and staged development plan for NPCs that behave like persistent people in a living world.

The goal is not to make NPCs merely produce convincing dialogue. An NPC must have an enduring identity, inherited predispositions, a personal history, limited knowledge, needs, emotions, relationships, skills, goals, habits, and the ability to change through experience. Its behavior must emerge from the interaction of these systems over time.

The desired result is a population of individuals who:
- begin life with different inherited tendencies and developmental conditions;
- grow through childhood, adolescence, adulthood, aging, and death;
- learn from direct experience, observation, teaching, success, failure, and social interaction;
- form and revise beliefs without automatically knowing the truth;
- remember some events, forget or distort others, and use memories when making decisions;
- develop relationships that can strengthen, weaken, break, or recover;
- pursue goals while balancing needs, risk, values, resources, and uncertainty;
- act when the player is absent, within the world simulation rules;
- create consequences that can affect families, communities, institutions, and later generations.

This is a target specification, not evidence that any capability is already implemented. It does not authorize Sane to replace existing systems blindly, skip repository inspection, or treat proposed interfaces as existing contracts.

### 0.1 Non-goals

The project does not require:
- a large language model to control every NPC decision;
- every NPC to run at maximum simulation detail every tick;
- perfect scientific simulation of human genetics or neuroscience;
- omniscient NPCs that know all world state;
- identical behavior from NPCs with the same superficial archetype;
- scripted life stories that predetermine every important event;
- dialogue quality to be used as the only measure of realism.

LLMs or narrative generators may be used as optional presentation/adaptation layers, but authoritative state transitions and consequential decisions must remain explainable, testable, and reproducible in the simulation engine.

---

## 1. Definition of a human-like NPC

A human-like NPC is a persistent simulated individual whose behavior results from interacting internal state and external conditions.

At minimum, an NPC must possess:

1. **Identity:** stable identity and personal continuity.
2. **Inheritance:** initial biological and temperament tendencies influenced by parents.
3. **Development:** age-dependent growth and changing capabilities.
4. **Personality:** relatively stable tendencies that can still evolve.
5. **Psychological state:** temporary emotions, stress, fatigue, confidence, and related conditions.
6. **Perception:** access only to information that the NPC could plausibly perceive or obtain.
7. **Memory:** event, semantic, procedural, social, and autobiographical memory with retrieval and forgetting.
8. **Cognition:** interpretation, comparison, planning, causal reasoning, and uncertainty handling.
9. **Motivation:** needs, drives, goals, values, and priorities.
10. **Learning:** updates based on experience, observation, instruction, and feedback.
11. **Social life:** relationships, trust, reputation, communication, norms, and group behavior.
12. **Agency:** decisions and actions that produce consequences.
13. **Continuity:** state survives save/load and can be reconstructed without silently losing pending world time.
14. **Individuality:** two NPCs exposed to similar conditions can still develop different outcomes.

No single module should be expected to create all of these properties. Realism emerges from the interaction of specialized systems.

---

## 2. Individual identity and continuity

Every NPC must have a stable, unique identifier that is never reused for another individual.

Required identity data:
- immutable NPC ID;
- name and naming history, if names can change;
- date/time of birth and death, if applicable;
- biological parents and adoptive/guardian relationships as separate links;
- birthplace and cultural/community origin;
- current and former residences;
- personal history references;
- identity status: alive, deceased, missing, or other explicitly defined state;
- generation and family lineage references.

Identity must not be inferred from a name, current location, or mutable role.

### 2.1 Identity invariants

- An NPC retains the same identity across save/load.
- A deceased NPC remains addressable in historical records.
- A child is not automatically assigned the personality or memories of a parent.
- Adoption, guardianship, estrangement, and unknown parentage must be representable.
- Changing occupation, residence, faction, or relationship status must not create a new NPC.
- Duplicate identity creation must be detected and rejected.

### 2.2 Autobiographical continuity

An NPC should be able to maintain a coherent internal account of its own life:
- important people encountered;
- major events experienced;
- significant decisions made;
- achievements and failures;
- important places;
- major changes in belief, identity, or relationships.

This account is not a perfect recording. It is a reconstructed personal narrative based on memories, interpretations, and information currently retained.

---

## 3. Heredity and inherited temperament

Children should inherit predispositions from their biological parents, while remaining distinct individuals.

Inheritance is probabilistic and multi-factorial. It must not copy a parent's complete personality, values, memories, habits, skills, or beliefs.

### 3.1 Inheritable tendencies

The model may include tendencies related to:
- baseline emotional reactivity;
- sensitivity to reward and threat;
- sociability and social approach;
- novelty seeking and caution;
- persistence and impulse control;
- stress sensitivity and recovery;
- activity level;
- temperament stability;
- broad cognitive or learning predispositions, if supported by the project's design.

These are tendencies and ranges, not deterministic labels or guarantees.

### 3.2 Inheritance rules

- A child's initial predispositions derive from both parents and a bounded variation mechanism.
- Each trait has a defined range, inheritance rule, and uncertainty.
- Mutation/variation must be bounded and seeded.
- Unknown parentage must use an explicit fallback, not silently invent known ancestry.
- Environmental and developmental effects must remain distinct from inherited effects.
- The system must avoid deterministic stereotypes based on a single inherited value.
- A parent-child resemblance may exist without making the child a copy.

### 3.3 Developmental environment

Inherited tendencies are only an initial influence. Development must also consider:
- prenatal/early-life conditions where represented;
- nutrition and physical safety;
- caregiving quality and consistency;
- family stability and conflict;
- education and teaching;
- peer relationships;
- cultural norms;
- opportunities and constraints;
- traumatic or unusually positive events;
- health, sleep, and chronic stress.

The implementation should use a transparent and testable model. It must not claim to reproduce real human genetics with scientific precision.

### 3.4 Required inheritance tests

1. Two parents with different trait profiles produce offspring influenced by both.
2. Repeated births with different deterministic seeds can produce different offspring.
3. Same seed and same inputs reproduce the same inherited result.
4. Offspring are not exact clones of either parent.
5. Extreme inherited values remain within configured bounds.
6. Adoptive relationships affect development through caregiving, not genetic inheritance.
7. Unknown ancestry is represented honestly and does not cause crashes.

---

## 4. Temperament, personality, values, and state

These concepts must remain separate in both data and logic.

### 4.1 Temperament

Temperament represents relatively early-emerging baseline response tendencies. It is influenced by inheritance and early development.

Examples:
- cautious versus approach-oriented;
- emotionally reactive versus calm;
- socially reserved versus socially outgoing;
- novelty-seeking versus routine-preferring.

### 4.2 Personality

Personality is a higher-level pattern of tendencies shaped by temperament, learning, relationships, culture, and life history.

The project may use a validated trait framework as a design reference, but must define its own bounded data model and avoid treating any framework as a complete description of a person.

Personality:
- is relatively stable, not immutable;
- changes gradually in ordinary circumstances;
- may change more strongly after repeated or major life experiences;
- should not flip instantly because of one isolated event unless the event is represented as an exceptional psychological disruption;
- should influence behavior probabilistically rather than dictate a single action.

### 4.3 Values and beliefs

Values represent what an NPC considers important. Beliefs represent what it thinks is true.

They must not be conflated:
- a value can remain important while a belief about how to achieve it changes;
- beliefs may be mistaken or incomplete;
- values may conflict;
- social pressure may affect expressed behavior without necessarily changing internal values.

### 4.4 Temporary psychological state

Temporary state includes:
- current emotions;
- stress and arousal;
- fatigue;
- pain or discomfort;
- hunger and thirst;
- confidence;
- fear;
- frustration;
- immediate social pressure;
- current attention and cognitive load.

Temporary state must be time-dependent and affected by events, recovery, and context. It must not overwrite stable personality data.

---

## 5. Biological life and development

NPCs must exist as living entities with age-dependent capabilities and needs.

Required life stages should be configurable and culturally/world appropriate:
- infancy;
- early childhood;
- later childhood;
- adolescence;
- young adulthood;
- adulthood;
- older adulthood;
- end of life.

The exact age boundaries are configuration, not universal constants.

### 5.1 Biological state

Depending on the simulation's scope:
- age;
- health;
- injuries and illness;
- energy and fatigue;
- hunger and hydration;
- sleep debt;
- mobility and physical capability;
- reproduction/fertility status, if included;
- aging and mortality risk.

### 5.2 Developmental capability gates

A child must not be treated as a fully capable adult. Age and development influence:
- movement and physical capability;
- language and communication;
- reasoning and planning;
- autonomy;
- skill acquisition;
- responsibility;
- social understanding;
- ability to perform work or tasks.

### 5.3 Life-cycle requirements

- Birth creates a valid identity and initial state.
- Growth changes capabilities through defined processes.
- Illness and injury have duration, severity, and consequences.
- Recovery is not instantaneous unless a specific rule says so.
- Aging has cumulative effects where modeled.
- Death is a persistent world event, not deletion of the entity.
- Descendants and family history remain queryable after death.

---

## 6. Needs and motivation

NPCs must have internal needs that influence decisions.

Possible needs:
- food;
- water;
- sleep;
- safety;
- shelter;
- health;
- comfort;
- social contact;
- belonging;
- affection;
- autonomy;
- competence;
- status or recognition;
- purpose;
- financial/resource security.

Not every need must be equally important to every NPC.

### 6.1 Need model

Each need should define:
- current level;
- desired or acceptable range;
- urgency;
- rate of change;
- satisfaction conditions;
- consequences of prolonged deprivation;
- dependencies on other needs;
- recovery conditions.

Need values must have documented units/ranges and bounded updates.

### 6.2 Motivation and conflict

NPCs often face competing needs. The decision system must be able to represent:
- urgent need versus long-term goal;
- personal safety versus helping another person;
- family responsibility versus work;
- social approval versus personal values;
- immediate reward versus future risk.

The system must not always choose the numerically highest need without context. Priority should consider urgency, personality, values, expected consequences, available resources, and uncertainty.

---

## 7. Emotion and psychological dynamics

Emotion must be an evolving state with causes and consequences, not a decorative dialogue label.

Possible emotional dimensions:
- valence;
- arousal;
- fear;
- anger;
- sadness;
- joy;
- disgust;
- surprise;
- affection;
- shame or guilt;
- pride;
- curiosity;
- grief.

The exact representation may use discrete emotions, continuous dimensions, or a hybrid model.

### 7.1 Emotion requirements

- Emotions have triggers and intensity.
- Intensity changes over time.
- Context affects interpretation.
- Similar events can produce different emotions in different individuals.
- Emotions affect attention, memory encoding, risk assessment, communication, and action selection.
- Emotion is not equivalent to personality.
- Emotional recovery depends on time, safety, coping, social support, and further events.
- Emotional effects must be bounded and stable under repeated simulation.

### 7.2 Emotional history

Significant emotional events may affect long-term beliefs, trust, avoidance, attachment, or future expectations. These effects must be mediated through memory and learning rather than permanently hard-coded as an arbitrary trait mutation.

---

## 8. Perception and limited knowledge

An NPC must not know facts merely because those facts exist in the global world state.

Knowledge can come from:
- direct perception;
- conversation;
- observation;
- documents or records;
- teaching;
- inference;
- rumor;
- institutional access;
- prior experience.

Each knowledge item should preserve, where useful:
- content or proposition;
- source;
- acquisition time;
- confidence;
- whether it was directly observed or inferred;
- context;
- possible contradiction;
- sensitivity or access restrictions.

### 8.1 Perception boundaries

- Spatial range and visibility matter where relevant.
- Hearing or other senses have defined constraints if simulated.
- NPCs cannot perceive events outside their available channels.
- Information can be delayed.
- A witness can misunderstand what was observed.
- Two NPCs can interpret the same event differently.
- Secret information must not leak through global state access.

### 8.2 Belief revision

New evidence may:
- strengthen an existing belief;
- weaken it;
- contradict it;
- cause uncertainty;
- be rejected due to source distrust or prior assumptions.

The model must support uncertainty and incomplete knowledge rather than forcing every belief to true/false certainty.

---

## 9. Memory architecture

Memory is central to individual continuity. It must be more than a log of every event.

### 9.1 Memory categories

1. **Episodic memory:** personally experienced events with time, place, people, and context.
2. **Semantic memory:** facts, concepts, language, and general knowledge.
3. **Procedural memory:** learned skills and action routines.
4. **Social memory:** identity, relationship history, trust, promises, debts, and interactions.
5. **Autobiographical memory:** important events used to construct personal continuity.
6. **Working memory:** information temporarily held during current reasoning.
7. **Emotional associations:** emotional significance linked to people, places, or events.

### 9.2 Memory lifecycle

Memory processing should include:
- encoding;
- initial salience;
- consolidation;
- retrieval;
- reinforcement;
- association;
- decay or forgetting;
- reconsolidation/update;
- archival or compression;
- deletion only under explicit lifecycle rules.

### 9.3 Memory quality

A memory may have:
- source;
- confidence;
- salience;
- emotional intensity;
- recency;
- retrieval frequency;
- contextual links;
- privacy/access constraints;
- distortion or uncertainty metadata.

Memory must not silently become objectively true just because an NPC remembers it.

### 9.4 Forgetting

Forgetting is selective and contextual. Important memories may remain accessible for a long time, while trivial details may become inaccessible. Retrieval difficulty is not the same as deletion.

The engine must distinguish:
- not encoded;
- encoded but currently inaccessible;
- weak or incomplete memory;
- forgotten/unretrievable;
- deliberately concealed;
- archived;
- permanently removed under a defined rule.

### 9.5 Memory retrieval

Retrieval should use relevant cues such as:
- people;
- places;
- time;
- current goal;
- emotional context;
- semantic similarity;
- event importance;
- relationship relevance.

Retrieval must be bounded and deterministic under the same seed and inputs.

### 9.6 Memory safety and persistence

- Memory references must remain valid after save/load.
- A failed save must not silently discard confirmed memories.
- Pending world time must be persisted and recoverable safely.
- No offline catch-up: world time remains frozen while the application is closed.
- Recovery must not duplicate an event or apply it twice.
- Memory updates must be compatible with event replay and existing persistence contracts.

---

## 10. Cognition and reasoning

NPCs must be able to interpret situations and select actions without requiring an LLM for every decision.

Required cognitive capabilities:
- identify a current situation;
- retrieve relevant memories;
- identify known facts and unknowns;
- generate a bounded set of possible actions;
- estimate likely outcomes;
- compare costs, risks, and benefits;
- account for needs, values, goals, relationships, and emotions;
- choose an action;
- observe the result;
- update beliefs and plans.

### 10.1 Causal reasoning

NPCs should learn simple causal relationships from experience:
- action followed by outcome;
- environmental condition associated with outcome;
- repeated pattern;
- failed expectation;
- evidence that a previous explanation was wrong.

The engine must distinguish correlation from certainty where possible. NPCs may form incorrect causal beliefs, but the system should record confidence and evidence.

### 10.2 Bounded rationality

NPCs are not omniscient optimizers. Their reasoning may be limited by:
- time;
- attention;
- knowledge;
- memory retrieval;
- skill;
- emotional state;
- available computational budget.

A bounded decision should still be internally coherent with the information and capabilities available to that NPC.

### 10.3 Planning

Planning may include:
- immediate action;
- short-term sequences;
- long-term goals;
- alternative plans;
- interruption and replanning;
- resource and time constraints;
- dependencies on other people.

Plans must be revisable when new information or unexpected events occur.

---

## 11. Learning and adaptation

NPCs must change through experience, not merely through scripted age progression.

Learning sources:
- direct trial and error;
- observation;
- imitation;
- instruction;
- feedback;
- repeated practice;
- social interaction;
- success and failure;
- consequences of choices.

### 11.1 Learning outcomes

Learning may update:
- skills;
- procedural memory;
- factual knowledge;
- confidence;
- expectations;
- preferences;
- beliefs;
- habits;
- social judgments;
- personality tendencies, slowly and cautiously.

### 11.2 Learning constraints

- Learning rate depends on capability, attention, practice, teaching quality, and context.
- A single event should not grant mastery.
- Repetition without feedback should not always produce improvement.
- Failure may teach, discourage, or be misinterpreted.
- NPCs should not learn information they could not observe or receive.
- Learning must be reproducible under deterministic test conditions.

### 11.3 Adaptation tests

- Practice improves a relevant skill gradually.
- Incorrect instruction can produce incorrect knowledge.
- A witnessed action can be imitated if the NPC has sufficient capability.
- A skill can decay or become rusty under defined conditions.
- Similar experiences can still lead to different learning outcomes due to individual differences.

---

## 12. Goals, ambitions, and personal plans

NPCs need more than immediate needs. They should be able to develop goals over time.

Goal categories may include:
- survival;
- family;
- friendship;
- education;
- career;
- wealth;
- security;
- status;
- exploration;
- creativity;
- service;
- revenge or conflict, if appropriate to world rules;
- personal improvement.

Each goal should define:
- owner NPC;
- desired outcome;
- priority;
- time horizon;
- motivation;
- required resources;
- known dependencies;
- progress;
- failure conditions;
- revision/cancellation conditions.

Goals may be explicit or implicit. An NPC can pursue a goal without describing it in words.

Goals should be influenced by life stage, culture, resources, values, personality, and experience.

---

## 13. Habits and daily routines

Habits are repeated patterns learned through repetition and reinforcement.

Examples:
- preferred waking and sleeping schedule;
- meal habits;
- routes;
- work routines;
- leisure activities;
- social visits;
- avoidance patterns;
- personal rituals.

Requirements:
- habits emerge or strengthen through repetition;
- habits may weaken when context changes;
- routines must respond to urgent needs and interruptions;
- habits must not override safety or impossible-world constraints;
- individuals should not all follow identical schedules.

A routine is a preference or learned pattern, not a guarantee that the NPC will perform it regardless of circumstances.

---

## 14. Skills, education, and occupation

NPCs should have skills with defined progression and practical use.

Possible skill groups:
- language and literacy;
- social communication;
- domestic skills;
- craft and production;
- agriculture;
- trade;
- administration;
- medicine;
- construction;
- combat or defense, if the world requires it;
- navigation;
- leadership;
- technical skills.

Each skill should define:
- proficiency;
- learning progress;
- practice history;
- confidence;
- fatigue or temporary performance modifiers;
- prerequisites;
- decay/maintenance behavior.

Education and occupation should emerge from access, ability, interest, opportunity, social conditions, and economic constraints.

NPCs must not instantly gain a skill because a job title is assigned. Occupation should require relevant capability or an explicit training process.

---

## 15. Relationships and social intelligence

Relationships must be persistent, directional where appropriate, and based on interaction history.

Relationship dimensions may include:
- familiarity;
- trust;
- affection;
- respect;
- fear;
- resentment;
- attraction, if included and age-appropriate;
- obligation;
- dependence;
- rivalry;
- loyalty.

### 15.1 Relationship rules

- A relationship is not a single universal score.
- A trusts B does not imply B trusts A.
- Trust changes through observed behavior, promises, betrayal, reliability, and context.
- Relationship changes should have causes and traceable events.
- Different relationships may coexist in conflict.
- Family links do not guarantee affection or loyalty.
- Relationships can change after long periods without contact.
- NPCs may misunderstand another person's intentions.

### 15.2 Social understanding

NPCs should be able to:
- recognize known individuals;
- remember prior interactions;
- infer intentions with uncertainty;
- understand basic social norms;
- cooperate or compete;
- negotiate;
- help or refuse help;
- maintain promises or break them;
- respond to reputation and group expectations.

### 15.3 Social network

The world may maintain a social graph, but access to it must be restricted to information the NPC knows or can infer. The global graph must not become an omniscient knowledge shortcut.

---

## 16. Family, caregiving, and generations

Family must be represented as more than a parent-child pointer.

Required relationships:
- biological parent;
- adoptive parent;
- guardian;
- child;
- sibling;
- partner/spouse, if supported;
- extended family;
- former or estranged family relationship.

Caregiving can influence:
- security;
- learning;
- language;
- social development;
- habits;
- beliefs;
- emotional regulation;
- future relationship patterns.

### 16.1 Parenting behavior

Parents/guardians should be influenced by:
- their own needs and resources;
- knowledge and skills;
- beliefs and values;
- relationship with the child;
- stress and health;
- cultural expectations;
- available support.

Parenting should not be a fixed universal script.

### 16.2 Generational continuity

The system must support:
- inheritance of predispositions;
- family environment effects;
- cultural and knowledge transmission;
- family resources and constraints;
- intergenerational relationships;
- historical records after parents die.

A child may reject, reinterpret, or modify family beliefs and practices.

---

## 17. Communication and language

NPC communication must reflect knowledge, relationship, intention, and context.

Communication may include:
- statements;
- questions;
- requests;
- warnings;
- promises;
- negotiations;
- greetings;
- emotional expression;
- deception or concealment, if modeled;
- silence or refusal.

A communication event should record:
- speaker;
- recipient(s);
- time and place;
- channel;
- message intent;
- information actually conveyed;
- whether it was understood;
- relevant social/emotional context.

Dialogue generation must not grant new facts to the recipient unless those facts were actually communicated and understood.

If an LLM is used to render dialogue, it must receive only the speaker's permitted knowledge and current intent. It must not become the authoritative source of world-state changes.

---

## 18. Society, culture, reputation, and institutions

NPCs exist in groups and institutions that shape their behavior.

Possible social structures:
- households;
- neighborhoods;
- communities;
- workplaces;
- schools;
- guilds;
- factions;
- governments;
- religious or cultural institutions, where appropriate to the fictional setting.

Systems may model:
- norms;
- laws;
- customs;
- status;
- reputation;
- group membership;
- leadership;
- social roles;
- sanctions and rewards;
- collective memory.

An NPC's reputation should depend on information that has spread through plausible channels. A private event should not instantly become universally known.

Culture may influence values and behavior, but must not erase individual variation.

---

## 19. Decision-making and agency

A decision is a choice made from an NPC's available information, internal state, goals, and action possibilities.

Required decision loop:

1. Receive relevant world events and state changes.
2. Update perception and attention.
3. Retrieve relevant memories and knowledge.
4. Evaluate current needs and active goals.
5. Generate feasible candidate actions.
6. Estimate outcomes and uncertainty.
7. Apply values, personality, emotion, relationships, and constraints.
8. Select an action.
9. Submit the action through the appropriate world command/interface.
10. Observe the result.
11. Update memory, learning, emotion, and plans.

### 19.1 Decision quality

The engine should support:
- rational and emotional influences;
- uncertainty;
- conflicting motives;
- risk tolerance;
- habit and routine;
- social pressure;
- incomplete plans;
- indecision or delay;
- changing priorities.

NPCs should not always select the mathematically optimal action. They should select plausible actions based on their own limitations.

### 19.2 Action validity

No NPC may bypass authoritative world systems. Movement, inventory, economy, combat, social changes, and other consequential actions must use existing command/event contracts.

---

## 20. Autonomous life simulation

NPCs should continue living when the player is not directly interacting with them, subject to the world's time and simulation rules.

Autonomous activity may include:
- sleeping and waking;
- eating and obtaining food;
- working;
- traveling;
- learning;
- socializing;
- maintaining relationships;
- caring for dependents;
- pursuing goals;
- reacting to local events;
- resting and recovering.

### 20.1 Scheduler requirements

- NPC actions must be scheduled through the existing world scheduler or approved contract.
- No independent subsystem may advance global world time.
- Work must be bounded and prioritizable.
- Important events must not be silently dropped due to low simulation detail.
- The scheduler must avoid duplicate action execution.
- The system must support deterministic replay.
- Pending world minutes must be persisted and safely recoverable.
- No offline catch-up is permitted: world time remains frozen while the application is closed.

### 20.2 Simulation levels

A tiered simulation may reduce computational cost:
- **High detail:** nearby, active, or narratively important NPCs.
- **Medium detail:** known NPCs and relevant local population.
- **Low detail:** distant/background population using aggregated or coarse updates.

Changing detail level must not create impossible discontinuities or invalidate important consequences. Promotion to higher detail should reconstruct state from authoritative records, not invent a new life.

---

## 21. Conflict, cooperation, and moral behavior

NPCs should be able to cooperate, disagree, compete, negotiate, help, refuse, and resolve disputes.

Behavior depends on:
- personal goals;
- needs;
- values;
- relationships;
- perceived fairness;
- risk;
- available resources;
- group norms;
- prior experience.

Moral behavior must not be represented as a single simplistic good/evil number. Different NPCs may hold different values and may act inconsistently under stress.

Conflict resolution can include:
- discussion;
- compromise;
- avoidance;
- mediation;
- institutional intervention;
- competition;
- escalation, where supported by world rules.

All consequential outcomes must be expressed through auditable world events/commands.

---

## 22. Economy and material constraints

NPCs must respect the economic systems available in the world.

Depending on project scope:
- money and assets;
- inventory;
- food and supplies;
- housing;
- wages;
- trade;
- debt;
- prices;
- work availability;
- resource scarcity;
- household budgets.

An NPC cannot purchase an item without sufficient resources or an explicitly modeled credit/transfer mechanism.

Economic decisions should consider needs, goals, knowledge, prices, risk, obligations, and available alternatives.

The NPC system must not duplicate or bypass the authoritative economy/inventory implementation.

---

## 23. Spatial behavior and navigation

NPCs must act within the actual world map and navigation constraints.

Requirements:
- valid location and movement state;
- route planning using approved navigation APIs;
- awareness of obstacles and reachable destinations;
- travel time and cost where modeled;
- interruption and replanning;
- no teleportation unless an explicit world rule allows it.

NPCs should not act on locations they cannot know or reach. Spatial state must remain consistent with the world simulation.

---

## 24. Events and world interaction

NPCs respond to events through explicit interfaces.

Examples:
- birth;
- illness;
- injury;
- death;
- weather or environmental change;
- shortage;
- discovery;
- crime or conflict;
- new job;
- social encounter;
- family change;
- economic transaction.

Event processing must define:
- event identity;
- source;
- timestamp;
- target/affected entities;
- payload schema;
- idempotency behavior;
- ordering constraints;
- replay behavior.

Events should update only the systems that own the affected state. A module must not directly mutate another module's private state.

---

## 25. Architecture boundaries and contracts

This specification does not authorize creating duplicate versions of existing project systems.

Before implementation, Sane must inspect the current repository and map every requirement to:
- an existing module and contract;
- an extension to an existing module;
- a genuinely missing module;
- an unresolved design decision.

### 25.1 Isolation principles

- Each subsystem owns its internal state.
- Other systems interact through stable public APIs, commands, and events.
- Dependencies must flow in documented directions.
- Avoid circular imports and hidden cross-module mutation.
- Changes to one subsystem should not require unrelated subsystem edits.
- Shared behavior must be exposed through explicit contracts.
- Contract tests must protect compatibility.

### 25.2 Candidate subsystem boundaries

These are conceptual responsibilities, not mandatory new filenames:
- identity and lifecycle;
- heredity and development;
- biology and needs;
- personality and psychology;
- perception and knowledge;
- memory lifecycle and retrieval;
- cognition and decision-making;
- learning and skills;
- goals and habits;
- relationships and social graph;
- family and caregiving;
- communication;
- society and institutions;
- economy and inventory integration;
- spatial and navigation integration;
- action/command adapter;
- scheduler and simulation LOD;
- persistence and recovery;
- deterministic random service;
- diagnostics and test harness.

If an existing module already owns a responsibility, extend its public contract rather than creating a competing owner.

### 25.3 State ownership

Every mutable field must have one authoritative owner. Derived views may be cached, but must be reconstructible and must not become competing sources of truth.

### 25.4 Error handling

- Invalid actions must fail safely.
- Partial failures must not leave half-applied transactions.
- Retried events must be idempotent where required.
- Errors must include enough context for diagnosis without exposing unrelated private state.
- Recovery must preserve consistency.

---

## 26. Determinism and reproducibility

The simulation must support reproducible tests and replay.

Requirements:
- use the project's seeded random service for simulation randomness;
- do not use unseeded Math.random for authoritative behavior;
- keep visual-only randomness separate from simulation state;
- make ordering rules explicit;
- avoid nondeterministic iteration dependencies;
- record enough event/input information to replay consequential state changes;
- same initial state, seed, and event sequence must yield the same authoritative result.

Determinism does not mean every NPC behaves identically. It means a given NPC simulation can be reproduced under the same conditions.

---

## 27. Persistence, save/load, and recovery

NPC state is long-lived and must survive reloads.

Persist, as appropriate:
- identity and lineage;
- biological state;
- personality and temperament;
- current psychological state;
- knowledge and memories;
- skills and learning progress;
- needs and goals;
- habits and plans;
- relationships;
- family and social membership;
- current location and activity;
- event cursors/version metadata;
- pending world time and recovery metadata.

### 27.1 Recovery rules

- Save operations must be atomic or recoverable.
- Partial writes must be detected.
- Duplicate event application must be prevented.
- Schema migrations must be versioned.
- Unknown future fields must be handled according to the project's compatibility policy.
- Pending world minutes must be preserved and safely recoverable.
- The world must not simulate elapsed offline time after reload.
- Save/load must not reset personality, relationships, or memory.

---

## 28. Testing strategy

Passing unit tests alone is insufficient. Human-like behavior must be evaluated across multiple levels.

### 28.1 Unit tests

Test individual functions and state transitions:
- inheritance calculations;
- trait bounds;
- need decay/recovery;
- emotion dynamics;
- memory encoding/retrieval/forgetting;
- belief confidence changes;
- skill progression;
- relationship changes;
- goal prioritization;
- action feasibility;
- aging and lifecycle transitions.

### 28.2 Contract tests

Verify:
- event schemas;
- command schemas;
- state ownership;
- public API behavior;
- idempotency;
- deterministic outputs;
- persistence compatibility;
- no unauthorized cross-module mutation.

### 28.3 Integration tests

Test interactions between:
- biology and needs;
- needs and decisions;
- emotion and cognition;
- perception and memory;
- memory and learning;
- learning and skills;
- relationships and decisions;
- family and development;
- goals and scheduling;
- economy and action execution;
- navigation and autonomous routines;
- persistence and event replay.

### 28.4 Scenario tests

Use repeatable scenarios with explicit starting state and seed.

Examples:
1. A child grows up with consistent caregiving and access to education.
2. A child grows up under unstable conditions and limited resources.
3. Two siblings experience the same household but develop differently.
4. An NPC witnesses an event but misunderstands it.
5. An NPC receives contradictory information from trusted and untrusted sources.
6. A person loses a close relationship and changes behavior over time.
7. An NPC learns a trade through repeated practice and feedback.
8. An NPC fails to achieve a goal and revises its plan.
9. A parent and child develop different beliefs.
10. A community reacts to a local shortage through different individual choices.

### 28.5 Behavioral realism tests

The goal is not to enforce one correct personality. Tests should evaluate whether behavior is plausible and internally consistent.

Examples:
- An NPC with strong fear and low information may avoid a risky unknown situation more often than a similarly situated bold NPC.
- A trusted person's testimony should generally be weighted differently from an unknown source, unless evidence or context overrides it.
- Repeated betrayal should usually reduce trust, but the rate should depend on context and individual traits.
- A learned skill should improve with relevant practice and feedback.
- A tired NPC should show reduced performance or altered priorities where the model defines such effects.
- An NPC should not react to a secret event it did not perceive or learn about.
- A major life event should influence future behavior through traceable psychological/memory processes.

These are statistical or rule-based expectations, not rigid scripts for every single run.

### 28.6 Generational tests

Run multiple generations and verify:
- offspring inherit bounded tendencies from both parents;
- children do not inherit memories as if personally experienced;
- caregiving and environment influence development;
- cultural knowledge can be transmitted;
- beliefs can change across generations;
- family records remain valid after death;
- variation remains bounded and reproducible.

### 28.7 Emergent population tests

Run a population over an extended simulated period and inspect:
- distribution of occupations;
- relationship network formation;
- household formation and change;
- skill distribution;
- resource distribution;
- migration or movement, if supported;
- population health and survival;
- social group formation;
- conflict and cooperation rates;
- unexpected but explainable emergent outcomes.

Population metrics must be interpreted carefully. A plausible average does not prove every individual is realistic.

### 28.8 Long-duration tests

A demonstration should follow a sample NPC from birth to old age or death, with:
- family relationships;
- education and skill development;
- important memories;
- work and goals;
- friendships and conflicts;
- belief changes;
- major life events;
- save/load checkpoints;
- replay verification.

The 30-year life demonstration is a proposed acceptance scenario, not a claim that the engine already supports 30 years of simulation.

### 28.9 Regression tests

Every bug fix must add a test that would have caught the original failure. Existing golden/replay tests must remain valid unless a documented, approved behavior change intentionally updates the expected result.

---

## 29. Performance and simulation scale

Performance targets must be measured in the actual Perchance runtime and the supported device/browser environment.

Do not claim a population capacity without benchmark evidence.

Measure:
- per-tick CPU time;
- memory use;
- event queue growth;
- memory retrieval cost;
- scheduler overhead;
- save/load time;
- replay time;
- high/medium/low detail transition cost;
- performance under large relationship and memory graphs.

Use profiling to identify bottlenecks before simplifying behavior.

### 29.1 LOD requirements

- Important nearby NPCs receive sufficient detail.
- Distant NPCs can use coarse updates.
- LOD transitions preserve authoritative state.
- Aggregation must not erase unique major events.
- NPCs promoted to high detail must not be regenerated from archetypes.
- LOD must be deterministic or replay-safe.

---

## 30. Observability and debugging

The system must provide tools to understand why an NPC acted.

For a selected NPC, debugging should be able to inspect:
- current needs;
- active goals;
- current emotion/state;
- relevant personality tendencies;
- knowledge used in the decision;
- memories retrieved;
- candidate actions considered;
- decision factors and uncertainty;
- selected action;
- action result;
- resulting memory/learning/state updates.

Diagnostics should be structured and bounded. Avoid logging the entire internal state on every tick.

A decision trace is essential for distinguishing a plausible mistake from a logic bug.

---

## 31. Security, privacy, and information boundaries

Even in a fictional world, internal information boundaries are important for simulation correctness.

- NPCs must not access private data outside authorized knowledge.
- Dialogue renderers must not receive hidden world state unless explicitly required and safely filtered.
- Player-only or developer-only debug information must not leak into NPC cognition.
- Secrets, rumors, and private conversations must obey modeled access rules.
- Tool or LLM output must be treated as untrusted until validated by authoritative systems.

---

## 32. Acceptance criteria

The Human-Like NPC system may be considered ready for a milestone only when evidence supports all applicable criteria:

1. Each NPC has stable identity and continuity.
2. Children inherit bounded predispositions from both parents without becoming clones.
3. Personality, temperament, values, beliefs, and temporary state are distinct.
4. Development changes capabilities over time.
5. Needs and emotions affect decisions through explicit rules.
6. NPCs have limited knowledge and cannot access omniscient world state.
7. Memory supports encoding, retrieval, reinforcement, forgetting, and persistence.
8. NPCs can learn skills and update beliefs through experience.
9. Goals and habits influence behavior and can be revised.
10. Relationships are multi-dimensional and have traceable causes.
11. Family and caregiving influence development.
12. NPC actions use authoritative world contracts.
13. Autonomous simulation respects scheduler and time rules.
14. Deterministic replay produces matching authoritative outcomes.
15. Save/load and recovery preserve NPC continuity.
16. LOD changes do not erase or invent important state.
17. Behavioral, generational, population, and long-duration tests pass.
18. Performance claims are supported by measured results.
19. Decision traces make consequential behavior diagnosable.
20. No duplicate subsystem or contract is introduced without explicit architectural justification.

A milestone must report **PASS**, **FAIL**, or **NOT TESTED** for each criterion. Do not mark an item PASS based only on code inspection when runtime evidence is required.

---

## 33. Proposed development roadmap

The order below is a planning proposal. Sane must reconcile it with the current repository and existing milestone dependencies before implementation.

### Stage A — Repository and contract audit
- map existing NPC/character, biology, needs, psychology, memory, scheduler, event, persistence, and navigation systems;
- identify authoritative owners and public APIs;
- identify missing behavior and duplicate responsibilities;
- produce a dependency map and gap report;
- do not implement before the audit is reviewed.

**Exit gate:** every requirement maps to an existing contract, a proposed extension, or a documented gap.

### Stage B — Identity, inheritance, and lifecycle
- stable identity;
- family/lineage links;
- inherited predispositions;
- developmental environment inputs;
- age and lifecycle transitions;
- deterministic inheritance tests.

**Exit gate:** birth, identity continuity, inheritance, and development tests pass.

### Stage C — Psychological and cognitive foundation
- temperament/personality/state separation;
- needs and emotion dynamics;
- perception and knowledge boundaries;
- memory lifecycle and retrieval;
- cognition and decision trace.

**Exit gate:** individual state changes are explainable, bounded, deterministic, and persistent.

### Stage D — Learning, skills, goals, and habits
- learning from experience and observation;
- skill progression;
- goal generation and revision;
- routine/habit formation;
- long-term plan interruption and recovery.

**Exit gate:** scenario tests show cumulative adaptation without instant mastery or arbitrary personality flips.

### Stage E — Social and family life
- relationships;
- communication;
- trust and reputation;
- caregiving and parenting;
- social network behavior;
- intergenerational knowledge transmission.

**Exit gate:** social and family scenarios pass with limited knowledge and traceable causes.

### Stage F — Autonomous world integration
- scheduler integration;
- actions through authoritative command/event contracts;
- economy and navigation integration;
- simulation LOD;
- persistence/recovery;
- no offline catch-up.

**Exit gate:** autonomous behavior survives save/load and replay without duplicate or lost consequential events.

### Stage G — Population and long-duration validation
- multi-NPC scenario suite;
- generational tests;
- 30-year individual-life demonstration;
- population behavior metrics;
- performance benchmarks;
- regression suite.

**Exit gate:** evidence-based acceptance review by Pegi and explicit approval by mezzo18.

---

## 34. Handoff instructions for Sane

Sane is the implementation role. The runtime remains Perchance.

Before changing code:
1. Read this document fully.
2. Inspect the current repository and current contracts.
3. Read relevant existing specifications and changelogs.
4. Identify which requirements already exist.
5. Do not duplicate modules that already own the same responsibility.
6. Produce a concise gap/dependency report for Pegi to audit.

During implementation:
- preserve existing public contracts unless a change is explicitly justified;
- keep changes modular and isolated;
- add unit, contract, integration, and regression tests;
- use seeded deterministic randomness for authoritative behavior;
- do not bypass scheduler, transaction, event, memory, or persistence owners;
- preserve pending world minutes safely;
- do not simulate offline elapsed time;
- do not treat a successful build as proof of behavioral realism;
- report incomplete work honestly.

For each batch, report:
- objective;
- files changed;
- contracts used or changed;
- behavior added;
- tests added;
- exact test commands and results;
- known limitations;
- migration/persistence impact;
- commit identifier, if committed;
- remaining blockers.

Do not instruct the Perchance runtime to fetch code from GitHub. GitHub is the review/audit source; Perchance is the runtime environment. Sane should work in the established runtime workflow and provide repository artifacts for review.

---

## 35. Review and approval protocol

Roles:
- **mezzo18:** project owner; decides priorities and explicitly approves milestones.
- **Pegi:** architecture, review, and audit role.
- **Sane:** implementation role.

This document's presence in GitHub does not mean:
- implementation is authorized to skip the audit stage;
- the system has been implemented;
- tests have passed;
- a milestone has been accepted;
- the existing architecture has been superseded.

A milestone is accepted only after:
1. implementation evidence is available;
2. relevant tests are run and results are recorded;
3. Pegi audits the changes and contracts;
4. identified blockers are fixed and independently rechecked;
5. mezzo18 explicitly approves.

---

## 36. Required evidence package

For a meaningful NPC milestone, provide:
- repository commit(s);
- file/change summary;
- architecture and dependency map;
- tests and exact output;
- deterministic replay comparison;
- save/load recovery evidence;
- scenario traces;
- selected NPC decision traces;
- performance measurements where relevant;
- known limitations and untested criteria.

Screenshots or narrative demonstrations alone are not sufficient evidence for state correctness, determinism, persistence, or contract compliance.

---

## 37. Final design principle

The target is not an NPC that merely sounds human for one conversation. The target is an individual whose behavior has continuity and causes.

A believable NPC should be understandable through its history, but not perfectly predictable. It should be capable of learning, misunderstanding, changing, remembering, forgetting, forming relationships, pursuing goals, making mistakes, and experiencing consequences.

The system should produce individuality through the interaction of inheritance, development, environment, memory, psychology, cognition, social life, and world constraints.

**The NPC must live inside the simulation; the simulation must not merely pretend that the NPC is alive.**
