# Shared architecture model: one set of elements per project, shown by its views — plan (2026-12-13)

## Goal

A project holds one set of architecture elements (people, systems, containers, components) and
their relations, and its C4 views and sequence diagrams show those elements instead of copying
them. This is subject A of the 13 December review and phases 1 and 2 of the roadmap.

**Exit criterion (the framing's):** renaming the container "API" in one view renames it in every
view of the project; its sheet lists the views, the decisions and the sequences it appears in; and
a coding agent reads the model through MCP and in the generated AGENTS.md.

The framing ("Cadrage : modèle d'architecture partagé", 2026-12-13, owner) took five decisions and
a split into nine pull requests here and one in coreloom-ui; this plan does not argue them again.
It says what each PR holds, how it is checked, which flag hides it, which AGENTS.md rule it adds or
changes (with the text, ready for the owner to paste), what the framing leaves open, and where the
code says something else. The framing read main at `27871b9`; this plan reads `3af9b7c` (code maps
format version 2, #230, merged since). Out of scope, as in the framing: agents that propose changes
to views (subject C, its own plan: `docs/plans/2026-12-13-architecture-agents.md`), Structurizr and
LikeC4 import (subject D), several users (subject B).

Tickets: PR 0 #232, PR 1 #233, PR 2 #234, PR 3 (coreloom-ui) Eldenn/coreloom-ui#101, PR 4 #235,
PR 5 #236, PR 6 #237, PR 7 #238, PR 8 #239.

## The five decisions (taken by the owner on 2026-12-13)

1. **Link key**: an element's id in a view is its key in the model. No separate `ref` field and no
   comment line; the Mermaid and PlantUML round trip keeps the link as it is.
2. **Synchronisation**: the API puts the model's attributes back into a view when it is read, and
   writes the attributes a save changed into the model. It never rewrites the other views when an
   attribute is renamed; only a key change rewrites views, in one transaction.
3. **Created from the editor**: every C4 box of a linked architecture joins the model; a sequence
   participant is linked only when its id already is a key of the model.
4. **Element kinds**: the four C4 kinds (`person`, `system`, `container`, `component`), in a
   structure that takes more without a heavy migration.
5. **Diagrams concerned in v1**: C4 and sequence. Component, deployment and package diagrams come
   later through the same mechanism; class, state and ER diagrams stay out of the model.

## PR graph

```mermaid
graph LR
  P0[PR 0 #232 packages/uml model + rules] --> P1[PR 1 #233 API domain app/model, flag]
  P1 --> P2[PR 2 #234 linked views: hydrate, write back, key change]
  UI[PR 3 coreloom-ui#101 linked mark, palette, onElementOpen, reserved ids] --> P4[PR 4 #235 Model tab + editor]
  P2 --> P4
  P2 --> P5[PR 5 #236 adoption of existing views]
  P4 -. screen .-> P5
  P4 --> P6[PR 6 #237 decision_elements + model signals]
  P5 --> P6
  P4 --> P7[PR 7 #238 generated views + drill-down]
  P2 --> P8[PR 8 #239 MCP, AGENTS.md, assistant, milestones, export]

  P0 --> A0[agents #240 pure change functions]
  A0 --> A1[agents #241]
  P1 --> A1
  P2 --> A1
  P1 --> A5[agents #244 fills model_element_code_links]
  P4 --> A4[agents #243]
  P4 --> A5
  P6 -. elementKeys .-> A2[agents #242]
  P8 --> A2
  P8 --> A8[agents #247]
  R230[redesign #230 merged: code map v2 keys] --> P1
  P2 -. key change rewrites diagram_code_links until .- R9[redesign #227 removal step]
```

In words: 0 → 1 → 2; 3 needs nothing; 4 needs 2 and 3; 5 needs 2 (its screen lands after 4); 6
needs 4 and 5 (4 for the sheet that lists an element's decisions, 5 because the decision parts
are converted when an architecture is adopted; ticket #237 names #235 only, and this plan keeps
both); 7 needs 4; 8 needs 2. PR 0 and the coreloom-ui PR start on the same day; PR 1 can start on
PR 0's branch.

**What the agents work waits for.** As the agents framing's prerequisites table says:
- Agents PR 0 (#240) needs model PR 0 only: its pure functions in `packages/uml` (the change set
  and its checks) are built on the model's types, its rules and `renameKeyInView` /
  `removeElementFromView`, all in model PR 0; nothing of the API is read. The code gives no reason
  to wait for more.
- Agents PR 1 (#241) needs model PR 1 and PR 2 (and agents PR 0): it applies changes through
  `model-writes.ts`, the key change and the view sync.
- Agents #243 and #244 need model PR 4, and agents #242 and #247 need model PR 8, as the agents
  framing states (the agents plan says what each uses); #244 (the owner's links) and #245
  (accepted `link_code` operations) write
  `model_element_code_links`, which model PR 1 creates empty.
- Agents #242 also takes the elements a decision names (`elementKeys`) from model PR 6: a soft
  edge (dotted in the graph), it can ship without them.
- The agents webhooks PR (#246) depends on none of this.

**What it shares with the code understanding redesign.** No dependency either way, but real
contact points:
- Model PR 1 names code keys of format version 2 (`app:<folder>`, `domain:<folder>`, merged in
  #230) in `model_element_code_links.code_key_pattern`; nothing reads them before #244.
- The key change of model PR 2 rewrites `diagram_code_links.element_id` and
  `code_review_findings.element_id`. The redesign's removal step (#227, step 2) drops both tables:
  whichever lands second adapts. If the removal lands first, PR 2 has nothing to rewrite there; if
  PR 2 lands first, the removal PR deletes the one function that rewrites them
  (`rewriteCodeLinks` in `app/model/services/key-change.ts`) and its AGENTS.md sentence.
- Files both touch (merge conflicts, not dependencies): `apps/web/src/routes/_authed.projects.$projectId.tsx`
  (model PR 4 adds the Model tab; redesign #223 changes the Code tab; agents #246 adds a Settings
  tab), `apps/web/src/routes/_authed.architectures.$id.tsx` (model PR 4 adds marks, palette and
  sheet; redesign #223 removes the findings annotations), `app/decisions/services/design-review.ts`
  (model PR 2 and PR 6; redesign #224 and #225), `app/mcp/constants/mcp.ts` and
  `app/mcp/services/mcp-server.ts` (model PR 8; redesign #227), `packages/feature-flags/src/flags.ts`
  (each adds a key) and `CATALOG_VERSION` (model PR 8; redesign #227): the second to merge takes
  the next version.
- The redesign's generated "Code" architecture (its open point O12) must not join the model by
  itself: with this plan's per-architecture link (below), it simply stays unlinked until #244
  links code to elements through `model_element_code_links`.

## Flags

| Key | Covers | While off |
|---|---|---|
| `architecture-model` (new, `FeatureFlagKey.ArchitectureModel`, off by default, declared by PR 1) | PR 1's routes; PR 2's hydration, write back, key change and linking; PR 4's Model tab and editor marks; PR 5's adoption; PR 6's element links and model signals; PR 7's generated views; PR 8's MCP tools, AGENTS.md block, assistant actions, milestone snapshot and export | every model route answers 404; views are read and saved exactly as today (no hydration, nothing written to the model); the Model tab and the marks are not shown; the model is left out of exports and milestones; the catalog renders no model block |

PR 0 needs no flag: it adds pure functions nobody calls yet. The flag is evaluated for the
architecture's owner (`isFeatureEnabled(key, owner)`), including when an anonymous visitor reads a
share link, so a shared view is hydrated exactly when its owner's editor is.

Interaction with existing flags:
- `design-records`: PR 6's `decision_elements` and the model signals in the design review need it
  too (404 and nothing listed otherwise), as every design record does today.
- `mcp-server`: PR 8's `get_model` and `get_element` are listed only with both flags on
  (`MODEL_TOOLS`, like `DESIGN_TOOLS`). `get_diagram` hydrates with `architecture-model` alone
  (PR 2), since it already exists.
- `diagram-assistant`: the diagram assistant reads hydrated views from PR 2 on; PR 8 adds the
  model to its prompt with both flags on.
- `assistant-actions`: PR 8's model actions are `available` only with both flags on.

The flag is a one-way switch in practice: turning it off for an account with linked views leaves
the stored copies as their last save wrote them, and turning it back on hydrates them again (see
O5). Nothing is lost, but edits made while it was off can be hidden by hydration until PR 5's drift
check reports them.

## Cross-cutting choices

- **Where the code lives.** Types, schema, rules, `hydrateView`, `extractFromView`, the implied
  relations, the view rewrites and, later, the signals and the model delta are pure functions in
  `packages/uml` (new files `uml-model*.ts`, each with its tests), shared by the API and the web,
  zod only, erasable syntax, like the rest of the package. The API domain is `app/model/`
  (constants, controllers, models, serializers, services, validators), copied from
  `app/architectures/` as AGENTS.md asks for a new artifact: non-null `project_id`
  (`ON DELETE CASCADE`) next to `user_id`, ownership by `assertOwner`, a `hasMany` on `Project`, a
  count in `ProjectOutput`.
- **The link key.** A C4 element whose `id` is a model key of the same kind is that element; a
  `System_Boundary` or `Container_Boundary` whose `id` is the key of a system or a container is
  that element drawn as a frame; a sequence participant whose `id` is a key is linked to it. A key
  is a Mermaid identifier (`MODEL_KEY`: a letter or `_`, then letters, digits or `_`, at most
  `MODEL_LIMITS.keyLength`), which is what coreloom-ui's editor already makes from a name
  (`toIdentifier`). A view id that is not one never links (see D6).
- **Per-architecture link (beyond the framing, see D12).** An architecture is linked when
  `architectures.model_linked_at` is set: only then are its views hydrated and written back. It is
  set when an architecture is created in a project with the flag on (an empty view links nothing
  until a box is drawn), and by PR 5's adoption for those that existed before. Moving an
  architecture to another project, or out of any, unlinks it (its views first rewritten with the
  hydrated copy, so they keep the names they showed); moving one in leaves it unlinked until
  adopted. Duplicating a linked architecture gives a linked copy (same keys, same elements).
- **Only architectures in a project.** An architecture outside any project is never linked and
  behaves as today. Requirements and decisions already have the same rule.
- **One save path.** `app/diagrams/services/diagram-content.ts` only checks content today
  (`checkDiagramValue`, `checkDiagramText`); the writes are in six places (D2). PR 2 adds one
  function, `syncView` (`app/model/services/view-sync.ts`), called in the transaction of every
  write of a linked view's content after the check: diagram create from text and content save
  (`diagrams-controller.ts`), text save (`diagram-source-controller.ts`), an assistant change
  accepted or undone (`apply-change.ts`). Three writes store content without writing the model:
  milestone restore, transfers import, duplicate (they index the view, see below, and nothing
  else).
- **What the model owns.** For a linked element: `label`, `description`, `technology`, `external`,
  `shape` and, through its frame, `parent`. The rest of a view (positions, which elements and
  relations it draws, notes, title, direction, a relation's `bidirectional`) stays the view's.
  Hydration replaces those attributes, relabels a frame whose id is a key, and puts an element in
  its parent's frame when the view draws that frame; it never adds or removes an element, a frame
  or a relation. Implied relations (a relation between two containers of different systems also
  holds between the systems) are computed (`impliedRelations`), never stored, and only used by
  generated views, the sheet and `get_model`.
- **Write back, three-way.** `extractFromView(incoming, model, base)` writes an attribute only when
  the save changed it relative to what the caller was served: `base` is the stored copy the view's
  `version` names, hydrated at the model revision the caller read (`modelRevision`, answered with
  every linked view and sent back by the web on save). An attribute whose element changed after
  that revision is left to the model (a warning `model_changed` names the keys, and the answer
  carries the hydrated view so the editor takes the newer value). Without `modelRevision` (an
  API token on the text route) the base is the stored copy hydrated now. This is what keeps a tab
  opened before a rename elsewhere from renaming it back; the view's own `version` still guards
  the view (409 as today), and no other view gets a 409.
- **Concurrency.** `projects.model_revision` (bigint) goes up by one on each model write, and each
  element and relation keeps the revision of its last change. One lock order for every write under
  the flag: the project row, then the architecture rows by id, then the diagram rows. A content
  save of a linked view therefore locks the project row first (single-owner projects: no measurable
  contention expected), which also serialises two saves that create the same new key.
- **The appearance index.** `model_view_elements (diagram_id, element_id)` lists the linked
  elements each view draws, rewritten by `indexView` in the transaction of every content write of a
  linked view (the six places above) and rebuilt by `node ace model:reindex`. It is a derived table:
  the sheet, a deletion, a key change and the signals read it instead of parsing every view of the
  project.
- **Key renames log.** `model_key_renames (project_id, from_key, to_key, created_at)` keeps each
  key change so that content written before it (a milestone's kept views, an assistant change
  still pending, an architecture proposal of agents #241 still pending) can be read with the new
  keys: milestone restore applies it before writing, and #241 rebases a proposal's operations on it
  when the owner accepts them.
- **Milestones and transfers.** A milestone keeps views as they are served (hydrated) and, from
  PR 8, a copy of the project's model; restoring puts the views back and never writes the model.
  The export carries views hydrated (a file reads the same with the flag off) and, from PR 8, the
  model of each project; the import creates the model from the file, then the views, without
  write back.

## PR 0 — packages/uml: the model, its rules, hydrateView and extractFromView

**Content.**
- `packages/uml/src/uml-model.ts`: `ModelElement` (`key`, `kind`, `parent` (a key or null),
  `label`, `description?`, `technology?`, `external?`, `shape?` (`box`, `database`, `queue`),
  `status` (`current`, `planned`, `deprecated`; default `current`), `owner?`, `tags`, `links`),
  `ModelRelation` (`from`, `to` (keys), `label`, `technology?`, `interaction?` (`sync`, `async`)),
  `ArchitectureModel` (`elements`, `relations`), their zod schema, `MODEL_KEY`, `MODEL_LIMITS`
  (key, label, description, technology, owner and tag lengths; tags and links per element;
  elements and relations per project; values for the owner to confirm, O7) and the kinds as data:
  `MODEL_ELEMENT_KINDS` and `MODEL_PARENT_KINDS` (`container` → `system`, `component` →
  `container`, others none), so a new kind is two lines and a migration widening a check
  (decision 4).
- `modelProblems(model)`: a parent of the right kind, no cycle, unique keys, keys that differ only
  by case refused (O3), both ends of a relation in the model, unique `(from, to, label)`, the
  limits. A container or a component may have no parent (D15): it is a signal (PR 6), not an
  error. Each problem has a `code` and the key it is about, like `UmlProblem`.
- `hydrateView(view, model)`: a C4 or sequence view with the model's attributes on its linked
  elements, frames relabelled, elements put in their parent's frame when the view draws it; other
  kinds returned as they are. It also answers which ids it linked. Same input, same output.
- `extractFromView(incoming, model, base)`: what a save changes in the model: elements to create
  (every C4 box and system or container frame whose id is a valid key not yet in the model:
  decision 3), attributes to change (three-way, see above), parents to set (a frame present in the
  view; absence never clears a parent), relations to create between two linked elements when no
  `(from, to, label)` matches, and problems (an id that is not a key, a kind that differs from the
  model's, O2). Removing a box changes nothing in the model.
- `impliedRelations(model)`, `renameKeyInView(view, from, to)` (ids, frames, `boundary` and
  `parent` references, relation ends, `layout` keys, sequence participants and every step that
  names them) and `removeElementFromView(view, key)` (the element, its relations, its layout
  entry; a frame's children move to the frame's parent); for relations, `removeRelationFromView(view,
  from, to, label)` and `relabelRelationInView(view, from, to, label, next)`, which touch only the
  relation(s) matching `(from, to, label)` (a C4 relation or a sequence message between linked
  participants) and nothing else of the view.

**Acceptance criteria.**
- [ ] Each rule of `modelProblems` has a passing and a failing case (vitest, `uml-model.test.ts`).
- [ ] `hydrateView` on a container view renames a linked container, relabels the system frame,
  leaves an unlinked element, a note and the layout alone, and adds nothing (vitest).
- [ ] A hydrated view written as Mermaid and as PlantUML and read back keeps every key (vitest,
  round trip on C4 and sequence fixtures).
- [ ] `extractFromView` creates a new box, writes a renamed label, ignores an attribute the caller
  did not change even when it differs from the model, never deletes, and reports a kind mismatch
  and an invalid id (vitest).
- [ ] `renameKeyInView` leaves no occurrence of the old key in a C4 view with frames, relations and
  layout, nor in a sequence with nested blocks (vitest).
- [ ] `impliedRelations` gives one relation between two systems for two container relations, none
  inside one system (vitest).
- [ ] `removeRelationFromView` and `relabelRelationInView` change the one matching relation and
  leave another relation between the same two elements (other label), the elements and the layout
  alone; `extractFromView` on the result proposes no relation to create (vitest).
- [ ] `pnpm --filter @coreloom-uml/uml test` and `check-types` pass; the package still depends on
  zod only.

**Depends on**: nothing. **Flag**: none.

**AGENTS.md**, the UML paragraph gains, after "never in `apps/web` and never in coreloom-ui, which
stays centred on the front end.":

> The architecture model is there too (`uml-model*.ts`): its elements and relations, their schema
> and `MODEL_LIMITS`, the rules a model must hold (`modelProblems`), `hydrateView` and
> `extractFromView` (how a view shows the model and what a save of it changes in the model),
> `impliedRelations` and the rewrites of a view a key change, an element's deletion or a
> relation's deletion or relabel needs. Kinds and the
> parent each takes are data (`MODEL_ELEMENT_KINDS`, `MODEL_PARENT_KINDS`); a rule changes there,
> with its test, never in the API or the web.

## PR 1 — API domain `app/model/`: tables, routes, flag

**Content.**
- `FeatureFlagKey.ArchitectureModel` (`architecture-model`), off by default, tags `design`.
- Migrations: `model_elements` (`project_id` FK cascade, `user_id`, `key`, `kind` with a check from
  `MODEL_ELEMENT_KINDS`, `parent_id` self FK `ON DELETE SET NULL`, the attributes, `status`,
  `owner`, `tags` and `links` as `jsonb`, `revision`, timestamps; unique `(project_id, key)` and a
  unique index on `(project_id, lower(key))`), `model_relations` (`project_id`, `user_id`,
  `from_id` and `to_id` FK cascade, `label`, `technology`, `interaction`, `revision`; unique
  `(from_id, to_id, label)`), `model_element_code_links` (`element_id` FK cascade,
  `code_key_pattern`, `created_at`; empty, written later by agents #244 and #245), and
  `projects.model_revision`.
- Routes, session only, behind the flag (404 while off) and `findOwnedProject` / `assertOwner`:
  `GET /projects/:id/model` (every element and relation and the revision: bounded by
  `MODEL_LIMITS`, not paginated, since a tree needs all of it), `POST /projects/:id/model/elements`,
  `PATCH /model-elements/:id` (never the key: refused with 422 until PR 2's explicit change),
  `DELETE /model-elements/:id`, `POST /projects/:id/model/relations`,
  `PATCH /model-relations/:id`, `DELETE /model-relations/:id`.
- `services/model-writes.ts`: the only code that writes the model, under the project lock, raising
  `model_revision`, checking the model it would leave with `modelProblems` (422
  `{ error: { message, problems } }`, built like `invalidDiagram`). Every write takes an optional
  `client` (the caller's `TransactionClientContract`, as `updateArchitecture` and the design
  writes do): given one, it locks the project row and writes through it and never opens or commits
  a transaction of its own; without one, it opens its own. PR 2's view rewrites, PR 8's assistant
  actions (inside `answerAction`) and transfers import, and agents #241's accepts all call it with
  their transaction.
- `modelElementCount` in `ProjectOutput` (`withCount` in `ProjectsController.index`).
- Tuyau registry regenerated and committed.

**Acceptance criteria.**
- [ ] Create, read, update and delete an element and a relation; a container whose parent is a
  container, a cycle, a duplicate key or a key differing only by case answers 422 with problems
  (functional spec, `tests/functional/model/`).
- [ ] Another account's project or element answers 404; an API token answers 401 (functional spec).
- [ ] With the flag off every route answers 404 (functional spec).
- [ ] Each write raises `model_revision` by one and stamps the row's `revision` (functional spec).
- [ ] A write given a client writes in that transaction: rolling the caller's transaction back
  leaves no element, relation or revision change, and a second writer waits on the project lock
  until it ends (functional spec, `tests/functional/model/`).
- [ ] Deleting a project deletes its model; deleting a system leaves its containers with no parent
  (functional spec).
- [ ] `pnpm lint`, `check-types`, `test` pass; changeset added.

**Depends on**: PR 0. **Flag**: `architecture-model`.

**AGENTS.md**, new paragraph after "Requirements and decisions":

> - **Architecture model: `app/model/`.** A project's architecture elements (people, systems,
>   containers, components) and their relations, behind `architecture-model`
>   (`FeatureFlagKey.ArchitectureModel`, 404 while off), in `model_elements` and `model_relations`
>   (non-null `project_id` and `user_id`, like any artifact; an element's `key` is unique in its
>   project, whatever the case). Every write goes through `services/model-writes.ts`, under the
>   project row's lock, which checks the whole model with `modelProblems` (422 with the problems
>   otherwise) and raises `projects.model_revision`, stamped on the rows it changed; each write
>   takes the caller's transaction client when it runs inside another write (an assistant action,
>   an import, an accepted architecture proposal) and then never opens or commits its own.
>   `GET /projects/:id/model` answers the whole model within `MODEL_LIMITS`, unpaginated.
>   `model_element_code_links` ties an element to code keys of the project's code maps; only
>   agents #244 (the owner's links) and #245 (an accepted `link_code` operation, through #244's
>   service) write it. These routes call no model.

## PR 2 — linked views: hydration on read, write back on save, key change

**Content.**
- `architectures.model_linked_at`; set on creation in a project with the flag on; cleared by a
  move (after the views are rewritten with their hydrated copy, `version + 1`) in
  `updateArchitecture`; kept by `duplicateArchitecture`.
- `model_view_elements` and `model_key_renames`; `indexView` and `syncView` in
  `app/model/services/view-sync.ts`; `node ace model:reindex`.
- Write back: `syncView` in the six writes (cross-cutting choices), in their transaction, with the
  project lock taken first. `diagram-source-controller.ts`'s save gains the transaction and locks
  that `diagrams-controller.ts` has (D3). A save that would leave the model with a problem
  (past a limit) stores the view and writes nothing to the model, with a warning naming why.
- Hydration on every read that serves a view's content to a person, an agent or a model, through
  one helper (`hydratedContent`, the project's model loaded once per request): the architecture
  and diagram answers (`architecture-serializer.ts`, `diagrams-controller.ts`), the text source
  (`diagram-source-controller.ts` `show`), the share link (`sharing-serializer.ts`, evaluated with
  the owner's flag), MCP `get_diagram`, the assistant's views and prompts (`assistant-context.ts`,
  `read_views`, the diagram routes), `designReviewSource`, the code review's source and
  `reviewDesign`'s `stale_part` check (D19), milestone creation and the export. `serializeDiagram`
  stays synchronous and takes the hydrated content. Linked answers carry `modelRevision`; the web
  sends it back on save (`apps/web/src/lib`, no screen change).
- Key change: `POST /model-elements/:id/key` (`services/key-change.ts`): in one transaction under
  the project lock, the element's key, every linked view drawing it (`renameKeyInView`,
  `version + 1`), `diagram_code_links.element_id` and `code_review_findings.element_id` of those
  views (`rewriteCodeLinks`, see the redesign note), a `model_key_renames` row. A key already
  taken answers 409.
- Deletion: `DELETE /model-elements/:id` now removes the element from every linked view drawing it
  (`removeElementFromView`, `version + 1`) in the same transaction, since a box left in a view
  would join the model again at its next save (decision 3, D13); `GET /model-elements/:id/impact`
  answers the views, relations and links it takes with it, for the sheet to say before.
- Relations, for the same reason (`extractFromView` creates every relation a linked view draws
  that the model lacks, DM3 of the agents plan): `DELETE /model-relations/:id` removes the
  relation from every linked view drawing it (`removeRelationFromView`), and a
  `PATCH /model-relations/:id` that changes its label relabels it there
  (`relabelRelationInView`), each with `version + 1`, in the transaction of the model write. The
  views are found through `model_view_elements` (the views that draw both ends), then by the
  relation in their content; no relation index is added. `GET /model-relations/:id/impact`
  answers those views for the sheet to say before. A change of `technology` or `interaction`
  rewrites no view (hydration never touches a view's relations, and `interaction` has no place in
  a view, D17).
- Milestone restore applies `model_key_renames` made since the milestone to the kept views before
  writing, and writes no model (D14). The transfers import and duplicate index and do not write
  back.

**Acceptance criteria.**
- [ ] Two linked views draw `api`; a save of the first renaming it to "Backend" makes the second
  read "Backend" without a change to its row or its version (functional spec).
- [ ] A tab that read revision N saves the second view with the old label after the rename: the
  model keeps "Backend", the answer warns `model_changed` and carries the hydrated view; no 409
  (functional spec).
- [ ] A new C4 box in a linked view joins the model; removing it from the view leaves it in the
  model; a sequence participant whose id is not a key stays unlinked (functional specs).
- [ ] A share link, the text source, `get_diagram` and the assistant's views serve the hydrated
  names; an architecture outside a project, an unlinked one, or any with the flag off is served as
  stored (functional specs, one per reader).
- [ ] A key change rewrites both views, their layout, the code links and findings, bumps both
  versions and leaves no old key anywhere (functional spec); a restored milestone from before it
  comes back with the new key (functional spec).
- [ ] Deleting an element removes it from both views and answers its impact first (functional spec).
- [ ] Deleting a relation drawn by two linked views removes it from both (`version + 1`); saving
  either view afterwards, even from a tab opened before, does not bring it back; changing its label
  in the model relabels it in both views and the next save creates no second relation; another
  relation between the same elements is left alone (functional specs, `tests/functional/model/`).
- [ ] Moving a linked architecture out of its project rewrites its views with the names they showed
  and unlinks it (functional spec).
- [ ] The text save takes the architecture and project locks (functional spec with two concurrent
  saves, or a unit test on the lock order helper).
- [ ] `reviewDesign`'s `stale_part` reads hydrated views: a part named after the model's label is
  not stale (functional spec).

**Depends on**: PR 1. **Flag**: `architecture-model`.

**AGENTS.md**, three changes.

(a) UML paragraph, old → new:

> In `apps/api`, every save of a diagram's content goes through `app/diagrams/services/diagram-content.ts`
> (`checkDiagramValue` for JSON, `checkDiagramText` for Mermaid/PlantUML/JSON text): it checks the
> shared schema and the size limit, and a refusal is a 422 built with `invalidDiagram(problems)`.
> Never store content that skipped it.

→

> In `apps/api`, every save of a diagram's content goes through `app/diagrams/services/diagram-content.ts`
> (`checkDiagramValue` for JSON, `checkDiagramText` for Mermaid/PlantUML/JSON text): it checks the
> shared schema and the size limit, and a refusal is a 422 built with `invalidDiagram(problems)`.
> Never store content that skipped it. For a view of a linked architecture (next rule), the same
> transaction then calls `syncView` (`app/model/services/view-sync.ts`), after taking the project
> row's lock: the content save, the text save and an assistant change accepted or undone write
> what the save changed into the model; a milestone restore, an import and a duplicate only index
> the view.

(b) The model paragraph of PR 1 gains:

> An architecture of a project is linked when `model_linked_at` is set (on creation in a project
> with the flag on, or by the adoption): only then is an element of its C4 and sequence views the
> element whose key is its id (decision: no other link). Every reader that serves a view's content
> (the editor, the text source, a share link, MCP `get_diagram`, the assistant, the design and
> code reviews, milestones, exports) serves it through `hydratedContent`, which puts the model's
> label, description, technology, external, shape and parent into it and never adds or removes a
> part; `serializeDiagram` stays synchronous. A save writes back only what the caller changed
> against what it was served (`extractFromView`, three-way, with the `modelRevision` it read): an
> element changed since keeps the model's value, and no other view is rewritten or gets a 409.
> Only a key change (`POST /model-elements/:id/key`), an element's deletion, and a relation's
> deletion or change of label rewrite views, in one transaction with `version + 1` (a box or a
> relation left in a linked view would come back into the model at its next save), along with
> `diagram_code_links` and `code_review_findings` for a key change; the views a relation is drawn
> in are found through `model_view_elements`, then by `(from, to, label)` in their content. A key
> change is logged in `model_key_renames`, which a milestone restore applies to the views it
> brings back and which pending architecture proposals (agents #241) are rebased on when accepted:
> any content or operation written before a rename is read through it. Writes take the
> project row, then the architecture rows by id, then the diagram rows. `model_view_elements` is
> derived from the views (`indexView`, `node ace model:reindex`): never write it by other code.
> Moving an architecture out of its project rewrites its views with what they showed and unlinks
> it; moving one in leaves it unlinked until adopted.

(c) Milestones paragraph, old → new:

> then updates in place the views that still exist (same id, so their code links, findings and
> decision links stay; `version + 1`, so an editor open on the older one meets a conflict),

→

> then updates in place the views that still exist (same id, so their code links, findings and
> decision links stay; `version + 1`, so an editor open on the older one meets a conflict), with
> the keys renamed since the milestone (`model_key_renames`) applied first and nothing written to
> the architecture model (the model is the project's, shared by its architectures: a restored view
> shows its elements as the model names them now),

## PR 3 — coreloom-ui (Eldenn/coreloom-ui#101): linked mark, model palette, element open, reserved ids

**Checked on coreloom-ui `origin/main` `cd4fa47` (read-only git commands).** `TreeView`
(`src/components/ui/tree-view.tsx`: hierarchy, single or multiple selection, keyboard, `meta` per
row, no search or filter of its own) and `Sheet` exist and suffice for the Model tab: the app
filters the data it hands the tree. `UmlDiagram` already has `contextActions` (the app's entries in
the right-click menu, `uml-diagram.tsx:137`; `DiagramWorkspace` passes them, `diagram-workspace.tsx:109`),
so "Open the sheet" and "Remove from the view" need no coreloom-ui change. It also has
`annotations` (a status ring and a badge, one per element, the last wins: used for review findings,
`uml-diagram.tsx:121`), `onElementDrop(type, position)` (a dragged element *type*,
`uml-diagram.tsx:116`) and a double click that renames in an editable diagram (`onRename`,
`uml-diagram.tsx:111` and `:496`). There is no `onElementOpen`, no linked mark and no palette of
app-given elements.

**Content (in coreloom-ui, its own rules apply: registry items, stories, guide, size budget,
Playwright and axe, Visual baselines workflow on the branch).**
- `linked?: readonly string[]` on `UmlDiagram`, `SequenceDiagramView`, `DiagramEditor` and
  `DiagramWorkspace`: a small mark on those elements (an icon with an accessible name, "Shared
  element"), drawn beside an annotation, never instead of it, and not drawn in an exported image.
- `onElementOpen?: (id) => void`: the editor's own menu gains "Open" when given; a double click
  opens only in a read-only diagram, and keeps renaming in an editable one (D8, O4).
- A palette fed by the app: `elementPalette?: { id, label, kind, description? }[]` with a search
  field, dragged with a second drag type (`UML_MODEL_DRAG_TYPE`) whose drop calls
  `onModelElementDrop(id, position)`; the editor's helpers gain `placeModelElement` (adds the box
  with that id, in the frame dropped on) and, optionally, the relations the app hands with it.
- Reserved ids: `addElement` and paste take `reservedIds` (the model's keys) so a new box never
  takes an existing key silently (D7); the existing-key hint ("`api` already exists in the model:
  Container API (AdonisJS)") is a prop of the name field, `idHint?: (id) => string | null`.
- A breadcrumb above the drawing is the existing `Breadcrumb`, placed by the app (PR 7): nothing to
  add.

**Acceptance criteria.**
- [ ] Stories: linked marks on C4 and sequence, with an annotation on the same element, palette
  with search and drop, `onElementOpen` from the menu and from a double click in read-only, dark
  and light, fr / es / de (Storybook, Playwright specs and axe pass).
- [ ] A new box named like a reserved id gets the next free id; pasting does too (unit tests on the
  edit helpers).
- [ ] An exported image shows no mark (unit or Playwright check).
- [ ] Reference screenshots updated through the Visual baselines workflow.
- [ ] `pnpm registry:size --write` records the items' sizes.

**Depends on**: nothing. **Flag**: none in coreloom-ui; installed in `apps/web` by PR 4 with
`shadcn add @coreloom/<item> --diff` then `--overwrite`, deleting any shared `uml-*` file the
registry reinstalls under `apps/web/src/lib/`. **AGENTS.md** (coreloom-uml): none.

## PR 4 — the Model tab, and an editor that knows what is shared

**Content.**
- `?tab=model` on the project page, beside Design and Code, shown with the flag: on the left a
  `TreeView` (people and systems, then containers, then components; external elements in their own
  group; search, filters by status and kind, all in the browser over `GET /projects/:id/model`),
  on the right a `Sheet` with the element's editable attributes (TanStack Form via `useAppForm`,
  zod from `packages/uml`), its incoming and outgoing relations, the views it appears in (a link
  that opens the view with the element selected), and, from PR 6, the decisions that name it and
  the requirements they serve. Create an element or a relation without drawing (phase 1's exit).
  Delete and key change from the sheet, each after a dialog that lists what it takes or rewrites
  (`GET /model-elements/:id/impact`).
- `GET /model-elements/:id` answers the sheet: the element, its relations, its appearances from
  `model_view_elements` (architecture, view, kind), within `MODEL_LIMITS`.
- In the architecture editor, for a linked architecture: `linked` marks, "Open the sheet" and
  "Remove from the view" in `contextActions`, the palette ("Elements of the model") with the
  option to add their relations to elements already drawn, `reservedIds` and `idHint`.
- Strings in `messages.ts` (`en`, `fr`).

**Acceptance criteria.**
- [ ] With the flag on, the Model tab lists the model as a tree and opens an element's sheet;
  editing its label renames it in the views it appears in (tried by hand on two views, noted in the
  PR: apps/web has no screen tests).
- [ ] With the flag off the tab is not shown and `?tab=model` falls back to the architectures, as
  `code` and `design` do (tried by hand; the fallback is a pure function with a vitest test).
- [ ] `GET /model-elements/:id` answers appearances from the index and 404 for another account
  (functional spec).
- [ ] Dropping an element from the palette adds the box with its key, linked, and saving does not
  create a second element (functional spec on the save; drop tried by hand).
- [ ] The delete and key-change dialogs show the impact before confirming (tried by hand).

**Depends on**: PR 2, PR 3. **Flag**: `architecture-model`.

**AGENTS.md**, the model paragraph gains:

> The project's Model tab (`?tab=model`, `apps/web/src/model/`) shows the model as coreloom-ui's
> `TreeView` and an element's `Sheet` (attributes, relations, the views it appears in, read from
> `GET /model-elements/:id`); a deletion or a key change is confirmed only after the dialog lists
> what it rewrites (`GET /model-elements/:id/impact`). The editor marks the linked elements
> (`linked`), offers the model's elements as a palette and reserves their keys for new boxes.

## PR 5 — adoption of the existing views

**Content.**
- `GET /projects/:id/model/adoption` (pure analysis, `adoptionPlan` in `packages/uml`, nothing
  written): for each unlinked architecture of the project, its C4 boxes and frames proposed as
  elements, grouped by id; collisions (one id with different labels or kinds across views and
  architectures, or with an element already in the model); ids that are not keys; sequence
  participants whose id is a key. Drift (O5): for linked architectures, elements whose stored copy
  differs from the model on a view saved after the element changed.
- `POST /projects/:id/model/adoption/items`: accepts one item at a time: create the element, link
  to an existing one, or rename the id in one view first (`renameKeyInView` on that view only,
  `version + 1`). `POST /architectures/:id/model-link` links an architecture once no collision is
  left in it (409 with the list otherwise), indexes its views and, from PR 6, converts its
  decision parts. Drift items: keep the view's value (written to the model) or the model's.
- The screen (a step of the Model tab: "Bring existing views in"), one item at a time, with the
  view each collision comes from.

**Acceptance criteria.**
- [ ] Two architectures using `api` for "API" and "Payments API" are reported as a collision;
  renaming one in its view then linking both gives two elements (functional spec).
- [ ] An architecture with a collision left cannot be linked (409, functional spec).
- [ ] Nothing is written by the analysis (functional spec comparing rows before and after).
- [ ] `adoptionPlan` on fixtures: invalid ids, kind mismatches, a sequence participant matching a
  key (vitest).
- [ ] The screen accepts items one by one (tried by hand, noted in the PR).

**Depends on**: PR 2 (its screen after PR 4). **Flag**: `architecture-model`.

**AGENTS.md**, the model paragraph gains:

> An architecture that existed before the flag, or moved into a project, is linked only through the
> adoption (`GET /projects/:id/model/adoption`, `adoptionPlan` in `packages/uml`, which writes
> nothing; `POST …/adoption/items`, one item at a time; `POST /architectures/:id/model-link`, 409
> while a collision is left): the same id meaning two things is renamed in one view before it links.

## PR 6 — decisions name elements; the model's signals in the design review

**Content.**
- `decision_elements (decision_id, element_id)`, both FK cascade, unique pair, at most
  `DECISION_LIMITS.elements`; `elements` (element ids of the decision's project) in
  `createDecision` / `updateDecision` (422 `elements` otherwise), in the decisions output, in
  `projectDesign`, `agentContextDesign`, `list_decisions` and the assistant's design reads.
- Conversion of `decision_parts`: when an architecture is linked (PR 5) and for those already
  linked (`node ace model:convert-parts`), a part of type `element` whose label names exactly one
  linked element in its view *hydrated* becomes a `decision_elements` row and the part goes.
  Relations, members, steps, unlinked views and ambiguous labels stay parts. The labels compared
  are those `umlParts` gives on the hydrated view, which is what coreloom-ui names on a right-click
  when the web shows the served view (the mirror test in `apps/web/src/lib/uml-parts.test.ts`
  stays the guard: what must stay in step is unchanged, hydration only changes what both read).
- A `pointed` element part sent with a decision is stored the same way when its label names one
  linked element of its view.
- `modelSignals(model, appearances)` in `packages/uml`, pure: an element in no view, a container
  without technology, a relation without a label, a relation in no view (D16), a container or
  component without a parent (D15), a `deprecated` element still called by a `current` one.
  `reviewDesign` adds them with both flags on (new `DesignFindingKind`s and an `elementId` on a
  finding), and the sheet shows those of its element.

**Acceptance criteria.**
- [ ] A decision names an element; deleting the element removes the link; an element of another
  project answers 422 (functional specs).
- [ ] A part naming a linked container is converted; a relation part and an ambiguous label are
  kept (functional spec on fixtures).
- [ ] Renaming the element after conversion leaves the decision's link intact and no `stale_part`
  (functional spec: the fragility the framing names is gone).
- [ ] Each signal has a passing and a failing case (vitest); `GET /projects/:id/design-review`
  answers them only with both flags on (functional spec).
- [ ] Exports carry `elements` by `ref` and the round trip keeps them (functional spec in
  `tests/functional/transfers/`).

**Depends on**: PR 4 (the sheet that lists an element's decisions) and PR 5 (the conversion of
decision parts runs when an architecture is adopted); ticket #237 names #235 only, this plan keeps
both. **Flag**: `architecture-model` and `design-records`.

**AGENTS.md**, Requirements and decisions, old → new:

> A decision also names parts of views of its project in `decision_parts` (a view, a type and a
> label, at most `DECISION_LIMITS.parts`),

→

> A decision names elements of its project's architecture model in `decision_elements` (with
> `architecture-model`; the link survives a rename and goes with the element) and other parts of
> views in `decision_parts` (a view, a type and a label, at most `DECISION_LIMITS.parts`); a part
> naming exactly one linked element of its view, as served, is stored as an element instead,
> and those stored before are converted when their architecture is linked,

and "(a `must` requirement no accepted decision serves," keeps its list, followed by:

> with `architecture-model`, the model's signals too (`modelSignals` in `packages/uml`: an element
> in no view, a container without technology or without a system, a relation without a label or in
> no view, a deprecated element still called by a current one),

## PR 7 — generated views and drill-down

**Content.**
- `generatedView(model, { kind: 'context' | 'container', system })` in `packages/uml`, pure: the
  system, its neighbours (stored and implied relations) and the people who use it; or its
  containers and what they talk to. Laid out by the web's existing automatic layout (no stored
  positions).
- Read in the browser from `GET /projects/:id/model` (no new route, nothing stored); "Save as a
  view" creates a normal view through `POST /architectures/:id/diagrams` with content (then the
  usual save path links it).
- Drill-down: "Open" on a system or a container (PR 3's `onElementOpen`) opens the project's view
  of the level below that draws it (from `model_view_elements` and the view's level), otherwise
  the generated one; a `Breadcrumb` climbs back.

**Acceptance criteria.**
- [ ] `generatedView` on a fixture model: the context view of a system shows its neighbours,
  including an implied relation, and nothing else; same input, same output (vitest).
- [ ] "Save as a view" stores a view that reads back hydrated and linked (functional spec on the
  create route with content).
- [ ] Opening a container with a component view goes there; without one, the generated view
  opens; the breadcrumb goes back (tried by hand, noted in the PR).

**Depends on**: PR 4. **Flag**: `architecture-model`.

**AGENTS.md**, the model paragraph gains:

> Generated views (a system's context, its containers) are computed in the browser by
> `generatedView` (`packages/uml`) from the model and its implied relations, never stored; "Save as
> a view" makes a normal view of them.

## PR 8 — agents and backups: MCP, AGENTS.md, assistant, milestones, export

**Content.**
- MCP: `get_model` (a project's model as a compact tree: key, kind, label, technology, status,
  children, then relations with implied ones marked, bounded by `MCP_MODEL_MAX`) and `get_element`
  (one element by `projectId` and `key`: attributes, relations, the views it appears in and, with
  `design-records`, the decisions that name it, through `reviewed`), listed with `mcp-server` and
  `architecture-model` (`MODEL_TOOLS`). No write tool (subject C is the agents plan's).
- Catalog: `AgentContextProject.model?` (systems; containers with technology; relations between
  containers and systems; deprecated elements), absent from inputs stored before and for a project
  without a model, so their bytes do not change; `projectContext` fills it with the flag on. Rendered
  by the renderer at the top of the existing `Architecture` section (D10), inline Markdown, at most
  `MODEL_ITEMS_MAX` of each, deprecated ones under "Do not add new calls to:". `CATALOG_VERSION`
  and the package version raised together. A change to the model makes a configuration stale, like
  a decision.
- Assistant: `read_model`, and the writes `create_model_element`, `update_model_element`
  (`before`: the element's fingerprint, so an element edited by hand since makes the card stale) and
  `move_model_element` (a new parent), in `app/assistant/actions/model-actions.ts`, through
  `model-writes.ts`, `available` with the flag. Delete and key change stay on the sheet. The diagram
  assistant's prompt gets a `modelBlock` (keys, kinds, labels, after the design block, closing tags
  broken) so that a view it draws reuses keys instead of inventing new ones (D20).
- Milestones: `architecture_milestones.model` (`jsonb`, nullable for those taken before), the
  project's model when the milestone is taken; `modelDelta` in `packages/uml` (elements added,
  renamed, removed, by key) shown in the comparison dialog; restore unchanged (views only).
- Transfers: each project's `model` (elements by `ref`, parents and relations by `ref`) in
  `bundleInput`, `exportBundle` and `importBundle`; the import creates it before the views, through
  `model-writes.ts` in the import's transaction, and links the project's architectures that came
  linked; left out both ways while the flag is off, and counted as skipped. `TRANSFER_VERSION`
  stays 1 (an older file still reads; O6).

**Acceptance criteria.**
- [ ] `get_model` and `get_element` answer only the caller's projects and are not listed with
  either flag off (functional specs).
- [ ] The rendered AGENTS.md of a fixture project with a model holds the systems, containers with
  technology, relations and deprecated elements; a project without one renders the same bytes as
  before (catalog snapshot tests); `CATALOG_VERSION` equals the package version (existing test).
- [ ] A model label holding Markdown or `MARKER_PREFIX` is rendered inert (catalog test).
- [ ] Each assistant action proposes, is accepted through `model-writes.ts`, and goes stale when the
  element changed (functional specs, as the other actions').
- [ ] A milestone keeps the model; the comparison lists a renamed element (vitest on `modelDelta`;
  functional spec on the milestone row).
- [ ] An export with a model imports into a new project with the same elements, relations and
  linked architectures; with the flag off for the importer it is skipped and counted (functional
  specs in `tests/functional/transfers/`).

**Depends on**: PR 2 (PR 6 for the decisions in `get_element`). **Flag**: `architecture-model`
(with `mcp-server`, `assistant-actions`, `diagram-assistant`, `design-records` where named).

**AGENTS.md**, four changes.

(a) MCP paragraph, after the `get_code_conformance` sentence:

> `get_model` and `get_element` (`MODEL_TOOLS`) are only listed while `architecture-model` is on
> for the account too: they read the project's architecture model (a compact tree with its
> relations, implied ones marked; one element with the views it appears in and the decisions,
> reviewed, that name it) and write nothing. `get_diagram` serves a linked view hydrated.

(b) Catalog paragraph, after "never let an input carry `MARKER_PREFIX`.":

> With `architecture-model`, `projectContext` adds the project's model (`model`: systems,
> containers with their technology, the relations between them, the deprecated elements), which the
> renderer writes at the top of the `Architecture` section as inline Markdown, at most
> `MODEL_ITEMS_MAX` of each; the key is left out when there is nothing to say, so a project without
> a model renders the bytes it did.

(c) Assistant actions paragraph, before "A new domain declares its actions in a new file":

> The architecture model (`model-actions.ts`, every action `available` only with
> `architecture-model`): the read `read_model` and the writes `create_model_element`,
> `update_model_element` and `move_model_element` through `model-writes.ts` (`before` is the
> element's fingerprint); deleting an element or changing its key stays on its sheet, since both
> rewrite views. The diagram assistant's prompt carries the model's keys (`modelBlock`, after the
> design block) so that the views it draws reuse them.

(d) Milestones and transfers paragraphs: "a named, immutable copy of all the views of an
architecture" gains "and, with `architecture-model`, of its project's model (`model`, compared by
`modelDelta`, never restored)"; the transfers list "projects whole (architectures with their views
and milestones, agent conventions, requirements, decisions)" gains ", their architecture model".

## Divergences between the framing and the code

- **D1. More readers than `get_diagram` serve a view.** The framing lists the editor, the share
  link, MCP `get_diagram` and the text source. `get_diagram` does exist under that name
  (`app/mcp/constants/mcp.ts:9`, `app/mcp/services/mcp-server.ts:138`); the real MCP read tools are
  `list_projects`, `list_diagrams`, `get_diagram`, `list_agent_conventions`,
  `get_agent_conventions`, plus the code-map and design ones. But the assistant's prompts and
  `read_views`, `designReviewSource`, the code review, `reviewDesign`, milestones and exports also
  read `diagram.content` (a dozen files under `app/`). PR 2 hydrates all of them through one helper.
- **D2. `diagram-content.ts` checks, it does not save.** The framing says every save goes through
  it; it holds `checkDiagramValue` and `checkDiagramText` only (`diagram-content.ts:44`, `:57`). The
  writes are in `diagrams-controller.ts:46` and `:93`, `diagram-source-controller.ts:67`,
  `apply-change.ts` (accept and undo), `milestone-writes.ts:89`, `import-bundle.ts:64` and
  `architecture-writes.ts:108`. PR 2 adds `syncView` to each, in their transaction.
- **D3. The text save takes no lock.** `diagram-source-controller.ts:53-75` saves without the
  transaction and the architecture lock that `diagrams-controller.ts:75-82` takes. PR 2 aligns it,
  since a model write must sit in the same transaction.
- **D4. `decision_parts` hold labels, not ids.** The framing has the key change rewrite
  `decision_parts`; they store `(diagram, type, label)` (`database/migrations/1733100000000_create-decision-parts-table.ts`),
  so a key change leaves them alone. The ids are in `diagram_code_links.element_id`
  (`1731800000001_create-diagram-code-links-table.ts`), in `code_review_findings.element_id`
  (`1731900000001_…`, which the framing omits), in each view's `layout` keys and in milestones'
  kept copies. PR 2 rewrites the first three and logs renames for the last.
- **D5. C4 frames are not elements.** A container's system in a container view is a
  `System_Boundary` with its own id (`packages/uml/src/uml.ts:256-263`, `uml-mermaid-c4.ts:73-88`),
  not an element. "Boundaries from parents" is read as: a system or container frame whose id is a
  key is that element; `enterprise` and plain boundaries are not modelled; hydration relabels and
  places, never adds or removes a frame.
- **D6. View ids are any text.** The schema accepts any non-empty id (`uml-elements.ts:273`) and the
  Mermaid writer writes it raw (`uml-mermaid-c4.ts:177`), so a JSON view may hold ids that are not
  Mermaid identifiers. Such an id never links; the adoption reports it.
- **D7. The editor names new boxes after their label, unique in the view only.**
  `addToC4` (`apps/web/src/lib/uml-edit.ts:310-319`, a coreloom-ui registry file) makes `api` from
  "API" unless the view already holds it: a box drawn in a second view would link silently to the
  existing `api`. PR 3 adds reserved ids; renaming keeps the id (`uml-edit-fields.ts:245`), which is
  what makes a rename a label change in the model.
- **D8. Double click already renames.** In an editable `UmlDiagram` a double click opens the name
  field (coreloom-ui `uml-diagram.tsx:496`). Drill-down by double click would take that away: PR 3
  opens from the menu and by double click in read-only only (O4).
- **D9. Part of the coreloom-ui work exists.** The context menu is the app's already
  (`contextActions`, `uml-diagram.tsx:137`), `TreeView` and `Sheet` exist; missing are a linked
  mark (the `annotations` badge is a status, one per element, used for findings), a palette whose
  drop carries an element rather than a type (`onElementDrop(type, …)`, `uml-diagram.tsx:116`),
  `onElementOpen` and reserved ids.
- **D10. The "Architecture" section of AGENTS.md exists.** `Section.Architecture`
  (`packages/catalog/src/sections.ts:8`) is fed by ready-made rules and the dependency-cruiser
  command. PR 8 writes the model at its top, from the renderer, rather than a new section.
- **D11. "No file of the redesign is touched" does not hold.** Shared files: the project and
  architecture page routes, `design-review.ts`, the MCP constants and server, `flags.ts`,
  `CATALOG_VERSION` (see the PR graph). No logic is shared; the merges are textual.
- **D12. The flag and "in a project" are not enough to switch views over.** With only those, the
  first read after the flag goes on would relabel existing views from a model the adoption has not
  built, an architecture moved into a project would be relabelled at once by a model where `api`
  may mean something else, and the redesign's generated Code architecture would join the model. The
  plan adds `architectures.model_linked_at` (cross-cutting choices); the flag can then go on before
  the adoption is done.
- **D13. Deleting an element, or deleting or relabelling a relation, must rewrite views.** By
  decision 3 a box left in a view joins the model again at its next save, so "delete from the
  sheet" removes it from the views that draw it, in one transaction with `version + 1`, like a key
  change. The same holds for relations, since `extractFromView` creates every relation a linked
  view draws that the model lacks (raised as DM3 by the agents plan): a relation deleted from the
  sheet is removed from the views that draw it, and one whose label changes in the model is
  relabelled there, found through `model_view_elements` (PR 2).
- **D14. A milestone restore is a write of stale content.** `restoreMilestone` puts kept content
  back in place (`milestone-writes.ts:81-92`); sent through write back it would rename the model
  back. It never writes the model; renamed keys are applied first; a restored view shows today's
  names.
- **D15. Containers without a system exist.** Many container views draw containers outside any
  `System_Boundary`; "a container has a system as parent" would refuse them. Parent is optional, a
  wrong kind of parent is refused, a missing one is a signal (PR 6).
- **D16. A relation has no identity in a view.** `C4Relation` has no id (`uml.ts:265-271`); the
  model matches on `(from, to, label)`, so editing a label in a view adds a relation and leaves the
  old one. PR 6 signals a relation in no view; nothing deletes it by itself (O10).
- **D17. Attributes that do not cross.** The model's `interaction` has no place in a C4 view, and a
  view's `bidirectional` none in the model: both stay where they are.
- **D18. A shared view is read anonymously.** `serializeSharedArchitecture`
  (`sharing-serializer.ts:17-29`) serves stored content with no user: the flag is evaluated for the
  architecture's owner.
- **D19. `reviewDesign` compares parts with stored content.** `projectDesignFindings`
  (`design-review.ts:91-105`) loads `content` as stored; after a rename elsewhere, a part named as
  the owner sees it would read stale. PR 2 hydrates there.
- **D20. The diagram assistant would invent keys.** The framing gives the assistant actions only;
  without the model in its prompt, a C4 view it draws makes new ids (`apiService` beside `api`),
  hence new elements. PR 8 adds `modelBlock`.

## Open points

- **O1. Concurrency through `model_revision`.** The three-way write back with the revision the
  caller read is this plan's answer to "no 409 for tabs open elsewhere" without silently undoing a
  rename. Cost: a project lock on every linked save, one more field in the answers and saves. To
  confirm in PR 2.
- **O2. A key drawn with another kind.** A view drawing `api` as a system while the model has a
  container: the plan leaves that box unlinked (served as stored) and warns, rather than refusing
  the save (autosave would loop on a 422) or changing the kind. Changing a kind is a sheet
  operation, checked against parents and children.
- **O3. Case.** Keys are matched exactly (Mermaid ids are case-sensitive), and two keys differing
  only by case are refused in one project. Alternative: case-insensitive matching, which would
  link `API` and `api`.
- **O4. Double click.** Recommended: "Open" in the menu everywhere, double click opens only in a
  read-only diagram. Alternative: double click opens a system or container and F2 renames.
- **O5. Flag off, then on.** Saves made while the flag was off are not written to the model, and
  hydration then hides them. Recommended: treat the flag as on for good once a project has a
  model; PR 5's drift check lists the elements whose stored copy differs on a view saved after the
  element changed, for the owner to keep one value.
- **O6. `TRANSFER_VERSION`.** Adding `model` as an optional key keeps version 1 (AGENTS.md raises
  it only when an older file cannot be read); an older instance reading a newer file drops the model
  silently, since the import keeps only known keys. Alternative: version 2, with the import reading
  1 and 2, so that an older instance refuses the file instead.
- **O7. Limits.** `MODEL_LIMITS` proposed: key 64, label 200 (the length of a decision part's
  label), description 1,000, technology 120, owner 120, 20 tags of 40, 10 `https` links, 1,000
  elements and 3,000 relations per project; `MCP_MODEL_MAX` and `MODEL_ITEMS_MAX` 40. For the
  owner.
- **O8. Deleting an element.** Removing it from every view (D13) is the plan; the alternative is to
  mark it `deprecated` only and keep deletion for elements in no view.
- **O9. The redesign's generated Code architecture.** Unlinked by default (its views are replaced at
  each map); linking it would make each new map rewrite the model. To settle with #221.
- **O10. Relations left behind.** A relation in no view after a label edit made *in a view* stays in
  the model and is signalled (an edit made in the model rewrites the views, D13). Alternative: when
  one save removes a relation and adds another between the same elements, treat it as a rename if
  the old one is in no other view.
- **O11. What a restore brings back.** Structure and positions come back; linked names do not (the
  model is shared). The dialog says so before restoring.
- **O12. Moving between frames.** Dragging a container into another system's frame in one view
  changes its parent for every view. That follows decision 2; the editor could ask first.
- **O13. Decision elements while the flag is off.** They stay stored and are listed by name on the
  decision, but the parts converted from them are gone: turning the flag off shows fewer links on
  views. Another reason for O5's "on for good".

## Owner agreements, in one place

| What | Asked when | Blocks |
|---|---|---|
| Per-architecture link (`model_linked_at`, D12) | before PR 2 | PR 2 |
| Write back with `model_revision` and the lock order (O1) | before PR 2 | PR 2 |
| Kind mismatch, case, deletion (O2, O3, O8) | PR 1 / PR 2 | PR 2's behaviour |
| `MODEL_LIMITS`, `MCP_MODEL_MAX`, `MODEL_ITEMS_MAX` (O7) | PR 0 / PR 8 | nothing (defaults proposed) |
| Double click and reserved ids in coreloom-ui (O4, D7) | start of PR 3 | PR 3 |
| Flag treated as on for good (O5, O13) | before turning it on for any account | rollout |
| `TRANSFER_VERSION` (O6) | PR 8 | PR 8's transfers part |
| Generated Code architecture unlinked (O9) | with redesign #221 | nothing here |
| The model block in the diagram assistant's prompt (D20) | PR 8 | PR 8 |
| Each PR's AGENTS.md text | at each PR's merge (the owner pastes it) | merge |
| A new paid service | none: no model call is added by this work | — |

## Rough size (low confidence)

For one developer, to revise after PR 0 and PR 2: PR 0 4–6 days, PR 1 4–6, PR 2 8–12 (the readers,
the locks and the key change), coreloom-ui 5–8, PR 4 6–10, PR 5 5–8, PR 6 4–6, PR 7 5–8, PR 8 6–9.
Critical path: 0 → 1 → 2 → 4 → 6, with the coreloom-ui PR alongside; PR 5 must be done before the
flag goes on for an account with existing views, PR 8 can follow PR 2 at any time.

## Not checked by this plan

- Hydration's cost on a large project (200 architectures of 200 views, each up to 1 MB): the model
  is loaded once per request and hydration is linear in the view, but no measure was made.
- That every Mermaid and PlantUML writer and reader keeps every valid key through a round trip
  beyond C4 and sequence fixtures (PR 0's test covers those two kinds).
- How `DiagramWorkspace`, which edits each view as text, handles a model element dropped from a
  palette while the text pane is open (PR 3 decides).
- The agents plan's exact use of the model PRs (written in parallel): this plan only states the
  edges of the agents framing's prerequisites table (#240 on model PR 0; #241 on model PR 1 and 2;
  #243 and #244 on model PR 4; #242 and #247 on model PR 8; #242 softly on model PR 6) and that
  #244 and #245 write `model_element_code_links`.
- Whether turning the flag on with a percentage rollout (per user) causes trouble: a project has
  one owner today, so no project is half on.
- The code of PR 0 and PR 1 being written while this plan was (local branches
  `feat/architecture-model-core` and `feat/architecture-model-api`, not pushed, no pull request at
  the time of writing): this plan was not compared with it. Where they differ, the pull request
  says which one moves, and this plan is corrected in the same pull request.
