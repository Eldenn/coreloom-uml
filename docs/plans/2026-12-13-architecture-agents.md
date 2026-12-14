# Agents that write the architecture: proposals to the shared model, reviewed one by one — plan (2026-12-13)

## Goal

Coding agents and Coreloom UML itself propose updates to a project's architecture model, and the
owner accepts or refuses them one operation at a time. Nothing is written without that review.
Three sources feed one review queue per project: a coding agent through a new MCP write tool,
Coreloom UML's drift computation at every ready code map (no model call), and the decisions
agents already propose (`propose_decision`), which keep their own circuit. Outbound webhooks tell
the owner's tools when a proposal waits or is settled.

**Exit criterion (from the framing).** An agent that adds a payments module calling Stripe
proposes, through MCP, the component "Payments" and its relation to the external system Stripe;
the owner sees the before and the after, accepts the component, refuses the relation, and the
view shows the component without any hand edit. The next push does not propose again what was
refused. (Which view, see O1.)

The framing ("Cadrage : agents qui écrivent l'architecture", 2026-12-13, owner) read main at
`a279011`; main is now `3af9b7c`, with code maps of format version 2 (#230). Where the code and
the framing disagree, the code wins and § "Divergences between the framings and the code" says
so. This plan does not argue the owner's decisions again. It says what each PR holds, how it is
checked, which flag hides it, which AGENTS.md text it needs (ready for the owner to paste), what
the framing leaves open and where this plan disagrees.

**Tickets**: PR 0 #240, PR 1 #241, PR 2 #242, PR 3 (coreloom-ui) Eldenn/coreloom-ui#102, PR 4 #243,
PR 5 #244, PR 6 #245, PR 7 #246, PR 8 #247.

## The six decisions (taken by the owner)

1. One MCP tool, `propose_architecture_change`, carrying a batch of operations.
2. An agent can only deprecate an element, never delete it. Removing a relation stays allowed.
3. Agents' proposed decisions keep their current circuit; they are counted in "To review" with a
   link to the Design tab.
4. The drift computation runs at every ready map, whatever its source, without a model. The model
   only serves "Draft the texts", on the owner's click, with the owner's own provider.
5. Webhooks are declared per project and carry only ids, counts and the link.
6. Priority: the code understanding redesign stays the team's code priority; webhooks (PR 7) go in
   parallel. PR 7 is being coded now (#246) on branch `feat/outbound-webhooks`.

## Prerequisites

"Model n" is a PR of the shared architecture model ("Cadrage : modèle d'architecture partagé",
plan `docs/plans/2026-12-13-architecture-model.md`, "the model plan" below); "Redesign n" is a PR
of the code understanding redesign (`docs/plans/2026-12-13-code-understanding.md`). States read on
2026-12-13 with `gh issue view` / `gh pr view` (read only). Every name this plan borrows from the
model work is the model plan's; where the two plans disagree, § "Divergences with the model plan"
says so and which one should yield.

| Must be merged before | Ticket, state | Why | Blocks here |
|---|---|---|---|
| Model 0: `packages/uml/src/uml-model*.ts` (`ModelElement`, `ModelRelation`, `ArchitectureModel`, `MODEL_KEY`, `MODEL_LIMITS`, `modelProblems`, `hydrateView`, `extractFromView`, `removeElementFromView`) | #232, open (work in progress on the local branches `feat/architecture-model-core` and `feat/architecture-model-api`, not pushed, no pull request, at the time of writing) | A proposal is checked with `modelProblems` on the model it would leave | PR 0 |
| Model 1: domain `app/model/` (`model_elements`, `model_relations`, `model_element_code_links` created empty, `projects.model_revision`, `services/model-writes.ts`, flag `architecture-model`) | #233, open | An accepted model operation goes through `model-writes.ts` only, as an assistant action goes through its route's service | PR 1 |
| Model 2: linked views (`architectures.model_linked_at`, `hydratedContent`, `syncView` and `indexView` in `app/model/services/view-sync.ts`, `model_view_elements`, `model_key_renames`, key change, deletion from views) | #234, open | An accepted element must show in views with no hand edit; a view operation writes a linked view, so it calls `syncView` in its transaction like the other writes | PR 1 |
| Model 3 (coreloom-ui): linked element mark, element palette, `onElementOpen` | Eldenn/coreloom-ui#101, open | The element sheet the queue opens, the mark in the preview | PR 4, PR 5 (through Model 4) |
| Model 4: the project's Model tab (tree, sheet, creation without drawing) | #235, open | "To review" lives in the Model tab and opens an element's sheet | PR 4, PR 5 |
| Model 5: adoption of existing views (`POST /architectures/:id/model-link`) | #236, open | An architecture that existed before the flag is linked only through it; an `add_to_view` needs a linked architecture | nothing to merge, but the exit criterion on an existing architecture needs it adopted |
| Model 6: `decision_elements`, `elements` in `createDecision` / `updateDecision`, conversion of `decision_parts` | #237, open | `propose_decision` names elements by key, turned into the element ids `elements` takes | `elementKeys` of PR 2 only (else deferred) |
| Model 8: MCP `get_model`, `get_element`, Architecture section of the generated AGENTS.md | #239, open | An agent reads the model before proposing; the rule of PR 8 lives in that section | PR 2, PR 8 |
| Redesign 0: code map format v2 | #218, closed, merged as #230 | Domains (`domain:`), apps (`app:`), routes and tables to compare | done |
| Redesign 1: AdonisJS extractor in `map push` and the GitHub import | #219, open | Only an extractor produces `domain` and `app` nodes: on a graphify-only map there is nothing to compare; it also declares `code-graph` | PR 5, PR 6 |
| Redesign 3: the code graph built without a model | #221, open | Domain dependencies and the applications and domains the link search lists | PR 5, PR 6 |
| Redesign 5: the new Code tab (graph full screen) | #223, open (with coreloom-ui #228) | Where the read-only element badge is shown | the badge of PR 5 only (see O9) |
| Redesign 2: NestJS extractor | #220, open | The same drift on a NestJS project | nothing: the drift works as soon as one extractor exists |

The draft PR #229 (Redesign 6, #224) does not touch any file of this work.

**What can move without waiting**: PR 7 (webhooks, in progress) and PR 3 (coreloom-ui), which
touch neither the model nor code maps. PR 0 starts the day Model 0 (#232) merges.

## PR graph

```mermaid
graph LR
  M0[Model 0 #232] --> P0[PR 0 #240 ModelChange in packages/uml]
  M1[Model 1 #233] --> P1[PR 1 #241 proposals domain]
  M2[Model 2 #234] --> P1
  P0 --> P1
  P7[PR 7 #246 webhooks + flag] --> P1
  P1 --> P2[PR 2 #242 MCP tools]
  M8[Model 8 #239] --> P2
  M6[Model 6 #237] -. elementKeys .-> P2
  UI[PR 3 coreloom-ui #102] --> P4[PR 4 #243 To review]
  P1 --> P4
  M4[Model 4 #235] --> P4
  MUI[coreloom-ui #101] --> M4
  P2 --> P8[PR 8 #247 catalog rule]
  M8 --> P8
  P1 --> P5[PR 5 #244 links to code]
  M4 --> P5
  R1[Redesign 1 #219] --> P5
  R3[Redesign 3 #221] --> P5
  R5[Redesign 5 #223] -. badge .-> P5
  P5 --> P6[PR 6 #245 drift + Draft the texts]
  P1 --> P6
  R1 --> P6
  R3 --> P6
```

In words: PR 7 and PR 3 need nothing and start now; PR 7 merges first and declares the flag.
PR 0 needs Model 0 (#232). PR 1 needs PR 0, PR 7 (the flag and the `proposal.*` events it
declares), Model 1 (#233) and Model 2 (#234). PR 2 needs PR 1 and Model 8 (#239); its
`elementKeys` field needs Model 6 (#237) and is left out if Model 6 is not merged. PR 4 needs
PR 1, PR 3 (coreloom-ui#102) and Model 4 (#235, itself after coreloom-ui#101). PR 8 needs PR 2 and
Model 8. PR 5 needs PR 1, Model 4, Redesign 1 (#219) and Redesign 3 (#221); its badge on the
extracted graph needs Redesign 5 (#223). PR 6 needs PR 1, PR 5, Redesign 1 and Redesign 3.

PR 1 to PR 4 are enough for a first real use: an agent proposes, the owner decides. PR 5 and PR 6
wait for the redesign, which stays the team's code priority (decision 6).

Both plans draw agents PR 0 (#240) after Model 0 only, since it adds pure functions to
`packages/uml` and reads no table (DM8, settled).

## Flags

One new key, `architecture-agents` (`FeatureFlagKey.ArchitectureAgents`), off by default, declared
in `packages/feature-flags` by PR 7, the first PR of this work to merge. It is never reused for
anything else. Every new route answers 404 while it is off, every new MCP tool is unlisted, and
the generated AGENTS.md does not change.

| Flag | Exists on main? | Interaction with this work |
|---|---|---|
| `architecture-agents` | no: PR 7 declares it | Gates everything here. Read for the project owner (the account of the project). |
| `architecture-model` | no: Model 1 (#233) declares it | Everything that reads or writes the model (PR 1, 2, 4, 5, 6, 8) also needs it: 404 / tool unlisted / no rule rendered while it is off. PR 7 does not need it (webhooks carry decision events too). |
| `mcp-server` | yes (`packages/feature-flags/src/flags.ts:10`) | PR 2's tools exist only behind it, like every MCP tool (`mcp-controller.ts:21`). |
| `code-maps` | yes (`flags.ts:12`) | PR 5's routes and PR 6's drift also need it; the drift job checks it for the map's owner and does nothing while it is off. |
| `code-graph` | no: Redesign 1 (#219) declares it | Not required by the drift (it reads the stored map itself, see cross-cutting choices); only the read-only badge of PR 5 on the extracted graph needs it, since the graph is only shown behind it. |
| `design-records` | yes (`flags.ts:16`) | `propose_decision` and its `elementKeys` stay behind it; the "To review" count includes agents' decisions only while it is on; the webhook events `decision.proposed` and `decision.reviewed` can only happen while it is on. |

A proposal stored while the flags were on and read after one is turned off is not deleted: the
routes answer 404 and the drift job stops; turning the flag back on shows the queue as it was.

## Cross-cutting choices

- **A proposal is a batch of operations.** `architecture_proposals` (one per sending) and
  `architecture_proposal_items` (one per operation), in a new domain `app/architecture-proposals/`
  (constants, controllers, models, serializers, services, validators, the usual layout). Columns
  as the framing lists them, plus `base_code_map_id` (O3), `model_revision` (the project's
  `projects.model_revision` when the proposal was stored) and, on an item, `element_id` /
  `relation_id` (the model rows it targets when they existed at sending, `ON DELETE SET NULL`).
  The operations: `create_element`, `update_element`, `deprecate_element`, `create_relation`,
  `update_relation`, `remove_relation`, `add_to_view`, `remove_from_view`, and `link_code` (drift
  only). Their fields are the model plan's: an element is `key`, `kind` (`person`, `system`,
  `container`, `component`), `parent` (a key or null: optional, model plan D15), `label`,
  `description`, `technology`, `external`, `shape`, `status` (`current` or `planned` on a
  creation; `deprecated` only through `deprecate_element`); a relation is `from`, `to`, `label`,
  `technology`, `interaction`. `owner`, `tags` and `links` stay the owner's. No `delete_element`
  exists, whatever the source (decision 2). No operation changes an element's key: a key change is
  the owner's explicit operation from the sheet (`POST /model-elements/:id/key`, Model 2), which
  rewrites views and logs a `model_key_renames` row.
- **A relation is identified by `(from, to, label)`**, the model plan's identity (its D16: a
  relation has no id in a view; `model_relations` is unique on `(from_id, to_id, label)`). An
  `update_relation` that changes the label is therefore a new identity: it is refused, and an agent
  sends `remove_relation` plus `create_relation` instead (the card shows both, linked by
  dependency). `update_relation` changes `technology` and `interaction` only, which are the model's
  alone (model plan D17). Why both other operations must also rewrite views: DM3.
- **Proposals live in their own tables**, never in `model_elements` or `model_relations`. So
  `get_model`, `get_element`, the Architecture section of the generated AGENTS.md and every other
  reader of the model never see a pending operation, without any filter (unlike decisions, which
  need `reviewed`). Only `list_architecture_proposals` and the owner's screens list them.
- **Locks: the model plan's order.** Every write here takes the project row, then the architecture
  rows by id, then the diagram rows (model plan, "Concurrency"), in one transaction: creating a
  proposal (deduplication against pending operations, reading the targets' `revision`) locks the
  project row; accepting or refusing an operation locks the project row, then, for a view
  operation, its architecture and its view, as `applyChange` locks the architecture
  (`apply-change.ts:74-80`). `model-writes.ts` takes the project lock itself; called in the same
  transaction it finds it already held. The model plan has `model-writes.ts` run in the caller's
  transaction for the transfers import and the assistant actions (its PR 8) but does not write the
  signature in its PR 1: asked of #233 (DM1).
- **One write path per thing written.** An accepted model operation goes through `model-writes.ts`
  (which checks `modelProblems` and raises `model_revision`); an accepted `link_code` writes
  `model_element_code_links` through PR 5's service. An accepted view operation changes the view's
  content (`checkDiagramValue`, `keepLayout` for a new box, `removeElementFromView` for a removal,
  `version + 1`) and calls `syncView` in the same transaction, which writes back and re-indexes
  `model_view_elements` (`indexView`), exactly as the model plan's other writes do. There is no
  single view-save service to extract (D4, DM2): PR 1 becomes one more place on the model plan's
  list of writes that call `syncView`.
- **Staleness.** An item's `base` is the `revision` of the model row it targets (each element and
  relation keeps the revision of its last change, model plan "Concurrency") for `update_element`,
  `deprecate_element`, `update_relation` and `remove_relation`, and the view's `version` for
  `add_to_view` and `remove_from_view`. A `create_relation` between existing elements only needs
  both still to exist (by `element_id`), not unchanged. Keys an item names are read through the
  `model_key_renames` rows written since the proposal (as the model plan's milestone restore
  does), so a rename by the owner does not break a pending item; it still makes the renamed
  element's own `update_element` stale, since the key change stamps its revision.
- **Pure functions in the packages.** `packages/uml` holds `ModelChange`, `checkChangeSet`,
  `orderChanges`, `changeFingerprint`, `applyChange` (preview), `isNoOpChange` and
  `secretLikeProblem` (PR 0, in `uml-model-change.ts`, beside the model plan's `uml-model*.ts`);
  `packages/codemap` holds `computeArchitectureDrift` (PR 6) and `matchCodePattern` (PR 5). Same
  input, same output, a test for each rule; the API and the web say the same thing about a
  proposal.
- **Fingerprint.** `changeFingerprint` covers the operation, the target's identity (an element's
  key; a relation's `from`, `to`, `label`; a view's id) and the structural values (kind, parent,
  status, the code pattern), never the free texts (description, technology, an element's label):
  "Draft the texts" and the owner's edits do not change it, and a drift operation refused once
  stays refused whatever its texts. When an item is stored, PR 1 computes it with the keys of
  elements that already exist replaced by their ids (`e:<id>`), so a key change by the owner does
  not lift a refusal.
- **No model in a job.** The drift job reads the stored maps, the model and the links: no model
  call, no sandbox, no source. "Draft the texts" is a request of the owner, from the browser, on
  the owner's provider (`resolveCredential`), behind `llmThrottle`.
- **Untrusted text.** Everything an agent sends (summary, labels, descriptions, rationales,
  evidence paths) is a stranger's text: shown as plain text, never as HTML or Markdown; put in a
  prompt only inside tagged blocks whose closing tags are broken (`breakTags`) and named as data.
  A batch holding a value that looks like a secret (`clu_`, `sk-`, `ghp_`, `github_pat_`, `AKIA`,
  PEM headers…) is refused whole.
- **Secrets.** Job data carry ids only. The only new secret is a webhook's signing secret (PR 7),
  sealed by a dedicated encrypter (`webhookSecrets`, `WEBHOOK_SECRETS_ENCRYPTION_KEYS`, never
  `APP_KEY`), shown once, never returned again, logged, traced or put in a job.
- **Session only for the owner's gestures.** Every review and webhook route is session only
  (`middleware.auth()`, like the decisions routes, `start/routes.ts:296-331`): an API token, even
  with `write`, cannot accept anything. An agent only proposes, through MCP.

## PR 0 — packages/uml: ModelChange and the checks of a batch

**Content.**
- `ModelChange` (a discriminated union on `op`, zod schema `modelChangeSchema`) in
  `packages/uml/src/uml-model-change.ts`, built on the model plan's `ModelElement` and
  `ModelRelation` fields and `MODEL_KEY` / `MODEL_LIMITS`, with the bounds the framing names as
  constants (`MODEL_CHANGE_LIMITS`: `changesPerBatch: 50`, `summary: 300`, `rationale: 500`,
  `evidence: 10`, `evidencePath: 300`). Evidence is `{ path, line?, codeKey? }`: a relative path,
  normalized, without `..`, a positive integer line.
- `checkChangeSet(model, changes)`: applies the batch to a copy of the `ArchitectureModel` and
  runs the model plan's `modelProblems` on the result (a parent of the right kind when there is
  one, a container or component without a parent being allowed (model plan D15), no cycle, unique
  keys, keys differing only by case refused, both ends of a relation in the model, unique
  `(from, to, label)`, `MODEL_LIMITS`), plus the rules of a batch (no key change, no
  `delete_element`, `update_relation` never changes the label, `deprecate_element` on an element
  that is not already deprecated); answers every problem with the operation's position and a
  sentence an agent can act on ("stripe does not exist in the model: create it in the batch or
  read it with get_model").
- `orderChanges`: dependencies deduced from keys (a relation to `payments` depends on the
  `create_element` of `payments` in the same batch; an `add_to_view` of an element depends on its
  creation); a cycle is refused.
- `isNoOpChange(model, change)`: an operation whose values equal the model's.
- `changeFingerprint(change)` (see cross-cutting choices) and `applyChange(model, change)` for the
  preview.
- `secretLikeProblem(changes)`: the patterns above, over every text field and evidence path.
- `add_to_view` is checked against the view's kind and C4 level: only a C4 view (a sequence
  participant is linked only when drawn by the owner, model plan decision 3); a person or a system
  fits a context view, a container a container view, a component a component view (O1). Whether
  the view's architecture is linked (`model_linked_at`) is checked by the API (PR 1), not here.
- No database, no React, zod only, `.ts` imports, erasable syntax (the package's rule).

**Acceptance criteria.**
- [ ] Each rule of `modelProblems` reached through a batch refuses it and names the position; a
  container with no parent passes (vitest, `packages/uml/src/uml-model-change.test.ts`).
- [ ] The exit criterion's batch (component `payments` under container `api`, relation to `stripe`,
  `add_to_view`) passes on a model holding `api` and `stripe`, and fails with the "create it in the
  batch" sentence when `stripe` is missing (vitest).
- [ ] `orderChanges` puts a creation before what depends on it and refuses a cycle (vitest).
- [ ] A no-op operation is detected; a batch of only no-ops is reported empty (vitest).
- [ ] Two operations differing only by description or technology have the same fingerprint; by
  kind, parent or relation label, different ones (vitest).
- [ ] A `clu_…` key in a description and a `ghp_…` token in an evidence path refuse the batch
  (vitest).
- [ ] An evidence path with `..`, absolute, or past 300 characters is refused (vitest).
- [ ] There is no `delete_element` in the schema (vitest: parsing one fails).

**Depends on**: Model 0 (#232). **Flag**: none (no screen, no route).

**AGENTS.md** — the UML model rule (`packages/uml`), new sentence after "The package depends on
`zod` only":

> The proposed changes to the architecture model live there too (`uml-model-change.ts`): the
> operations (`ModelChange`, on the fields of `ModelElement` and `ModelRelation`; an agent never
> deletes an element, changes a key or relabels a relation, there is no such operation),
> `checkChangeSet` (`modelProblems` applied to the model after the batch, plus the batch's own
> rules), `orderChanges`, `changeFingerprint` (operation, target and structural values, never free
> texts), `applyChange` for the preview and `secretLikeProblem`. The API and the web read a
> proposal through them only.

## PR 1 — API domain `architecture-proposals`: queue, review under lock, history

**Content.**
- Tables `architecture_proposals` and `architecture_proposal_items` (framing's columns), with
  `project_id` and `user_id` (`ON DELETE CASCADE`), `api_token_id` (FK to `auth_access_tokens`,
  `ON DELETE SET NULL`: revoking a token deletes its row, `api-tokens-controller.ts:40-50`, and the
  `agent_label` stays), `code_map_id` and `base_code_map_id` (`ON DELETE SET NULL`), `diagram_id`
  on an item (`ON DELETE SET NULL`; a view operation whose view is gone fails `not_found`).
- `createProposal(project, origin, batch, author)` (`services/proposal-writes.ts`), the only
  creation path: parses with `modelChangeSchema`, refuses a secret-like value, drops no-ops and
  operations identical (same fingerprint) to one already pending in the project, drops operations
  whose fingerprint was refused in the project and not lifted (O2), refuses an empty batch, runs
  `checkChangeSet` on the current model, reads `before`, `base` (the target's `revision`, or the
  view's `version`), `element_id` / `relation_id` and the project's `model_revision`, all under the
  project lock. A view operation names a view of a linked architecture of the project
  (`architectures.model_linked_at` set); otherwise the operation is refused with "This
  architecture is not linked to the model yet: the owner links it from the Model tab" (DM4).
  Answers what was kept and what was dropped, with the reason.
- Caps (`PROPOSAL_LIMITS`): 10 agent proposals pending per project (counted apart from
  `AGENT_PROPOSALS_WAITING_MAX`), 50 operations per proposal, 200 settled proposals kept per
  project (the oldest deleted when one settles), one pending code proposal per project and branch
  (O3; a new one marks the old `superseded` and its pending operations `stale`).
- Accept (`acceptItem`, one transaction, locks in the model plan's order: the project row, then
  for a view operation its architecture, then its view): the item is read again (409
  `not_pending` otherwise); its dependencies must be `accepted` (409 `depends_on` with their
  positions); keys are read through the `model_key_renames` rows written since the proposal; the
  target's `revision` (or the view's `version`) is compared with `base` (different: the item turns
  `stale`, nothing is written, 409 `stale`); the batch is checked again by `checkChangeSet` on the
  current model (422 with problems); then:
  - a model operation goes through `model-writes.ts` in this transaction (`deprecate_element` is
    a `status` update; `remove_relation` a relation deletion, see DM3 for the views);
  - `link_code` goes through PR 5's `model_element_code_links` service;
  - a view operation is refused `conflict` if its architecture is no longer linked (moved out of
    the project since, `model_linked_at` cleared, DM4); otherwise the view's content is changed
    (`keepLayout` places a new box; `removeElementFromView` removes one), checked with
    `checkDiagramValue`, saved with `version + 1`, and `syncView` runs in the same transaction,
    which re-indexes `model_view_elements`. Removing a box from a view never changes the model (the
    model plan's rule).
  Any failure marks the item `failed` with `not_found`, `invalid` or `conflict`. When the last
  pending item of a proposal is decided, the proposal is `settled` with `settled_at`.
- Refuse: refuses the item and, in cascade, the pending items that depend on it. "Refuse the rest"
  refuses every pending item of a proposal. There is no "accept all".
- Edit: `PATCH` on a pending item changes its free texts only (label, description, technology of
  an element; technology of a relation, never its label, which is its identity); the fingerprint
  does not move.
- "Propose again" on a refused item: lifts the refusal of its fingerprint in the project, so the
  drift (or an agent) may send it again; the item itself stays refused in the history.
- Routes, session only, behind `architecture-agents` and `architecture-model` (404 otherwise),
  `findOwnedProject` / `assertOwner` (404 for another account):
  `GET /projects/:id/proposals` (`status`, `origin`, paginated with `paginate`),
  `GET /projects/:id/proposals/count` (pending proposals, plus agents' decisions waiting while
  `design-records` is on, for the header counter), `GET /proposals/:id`,
  `POST /proposal-items/:id/accept`, `POST /proposal-items/:id/reject`,
  `PATCH /proposal-items/:id`, `POST /proposals/:id/reject-rest`,
  `POST /proposal-items/:id/propose-again`. Input and output in
  `validators/architecture-proposals-input.ts` / `-output.ts`; Tuyau registry regenerated.
- Webhooks: `proposal.created` after a creation commits, `proposal.settled` after the last item
  is decided, through PR 7's emitter (declared there, wired here).
- Transfers and milestones: proposals are not exported and not kept by milestones (the model plan
  adds the model, not its queue, to both); said in the transfers rule.

**Acceptance criteria.**
- [ ] The exit criterion through the routes: a proposal of three items; accept `create_element`,
  refuse `create_relation` (its dependants refused with it), accept `add_to_view`; the model holds
  `payments`, no relation to `stripe`, and the view reads back with `payments` (functional spec
  `tests/functional/architecture-proposals/review.spec.ts`).
- [ ] Accepting a relation before the element it needs answers 409 `depends_on` (functional).
- [ ] An element edited by hand after the sending makes its item `stale` on accept, and nothing is
  written (functional).
- [ ] A view saved after the sending makes its `add_to_view` item `stale` (functional).
- [ ] An accepted `add_to_view` leaves `model_view_elements` listing the element for that view,
  and the view's next read is hydrated with the element's label (functional).
- [ ] A view operation on an unlinked architecture is refused at proposal; on an architecture
  unlinked after the proposal (moved out of its project), the accept fails `conflict` and writes
  nothing (functional).
- [ ] The owner renames `api` to `backend` after the sending: the pending `create_element` of
  `payments` under `api` is accepted under `backend` (through `model_key_renames`), and the
  refused fingerprints keep matching (functional).
- [ ] An accepted `remove_relation` removes the relation from the linked views that draw it, and
  saving one of those views afterwards does not bring it back (functional; DM3).
- [ ] A batch with a container that has no parent is accepted (model plan D15) (functional).
- [ ] Two concurrent accepts on one project serialize (functional spec with two transactions).
- [ ] The 11th pending agent proposal is refused; the 201st settled proposal deletes the oldest
  (functional).
- [ ] A refused fingerprint is dropped from the next batch until "Propose again" (functional).
- [ ] An API token (even `write`) gets 401 on every route; another account's project gets 404;
  either flag off gets 404 (functional).
- [ ] Revoking the token keeps the proposal with its `agent_label` and a null `api_token_id`
  (functional).
- [ ] No route writes to `model_elements`, `model_relations` or `diagrams` but through
  `model-writes.ts` and a view write that calls `syncView` in its transaction (code review, plus a
  spec that spies on both).

**Depends on**: PR 0 (#240), PR 7 (#246, flag and events), Model 1 (#233), Model 2 (#234).
**Flag**: `architecture-agents` and `architecture-model`.

**AGENTS.md** — new rule after "Requirements and decisions":

> - **Architecture proposals: `app/architecture-proposals/`.** Changes to a project's
>   architecture model proposed by a coding agent (MCP `propose_architecture_change`) or by the
>   drift computed at each ready code map, behind `architecture-agents` and `architecture-model`
>   (404 while either is off). A proposal (`architecture_proposals`) is a batch of operations
>   (`architecture_proposal_items`), stored only through `createProposal`
>   (`services/proposal-writes.ts`), which parses them with `packages/uml`'s `modelChangeSchema`,
>   refuses a batch holding a value that looks like a secret, drops no-ops, operations already
>   pending and operations whose fingerprint the owner refused (until "Propose again"), and checks
>   the rest with `checkChangeSet`, under a lock on the `projects` row. A view operation names a
>   view of a linked architecture (`model_linked_at`) only. Proposals live in their
>   own tables only: no reader of the model (`get_model`, `get_element`, the generated AGENTS.md,
>   the assistant) ever sees one. The owner decides each operation, with the session only (an API
>   token, whatever its abilities, gets 401): an accept runs in one transaction under the model's
>   lock order (the project row, then the architecture, then the view), needs its dependencies
>   accepted (409 `depends_on`), reads keys through `model_key_renames`, turns the operation
>   `stale` and writes nothing when its target's `revision` (a view's `version`) changed since the
>   sending, checks the batch again, and writes the model through `model-writes.ts` only and a view
>   only with `syncView` in the same transaction (one more of the writes listed in the UML rule);
>   a refusal refuses what depends on it. A relation is identified by `(from, to, label)`: no
>   operation relabels one. No operation deletes an element or changes a key: an agent
>   proposes `deprecated`, and only the owner deletes, from the element's sheet. Caps in
>   `PROPOSAL_LIMITS`. Everything an agent sends is a stranger's text, shown as plain text.

And in the UML rule as model PR 2 (#234) leaves it, "the content save, the text save and an
assistant change accepted or undone write what the save changed into the model;" becomes "the
content save, the text save, an assistant change accepted or undone and a view operation of an
architecture proposal accepted write what the save changed into the model;".

## PR 2 — MCP: propose_architecture_change and list_architecture_proposals

**Content.**
- `McpTool.ProposeArchitectureChange` (`propose_architecture_change`) in `WRITE_TOOLS`, and
  `McpTool.ListArchitectureProposals` (`list_architecture_proposals`, a read, listed to any token
  with `read`), in a new `ARCHITECTURE_TOOLS` list, registered by `registerArchitectureTools` in
  `mcp-server.ts`. `McpServerOptions` gains `architectureAgents` (the two flags read by the
  controller, with `mcp-server` already checked) and `token: { id, name }` (the current access
  token's identifier and name, for `api_token_id` and `agent_label`; never its value).
- `propose_architecture_change`: input in `validators/mcp-input.ts` from PR 0's schema
  (`projectId`, `summary`, optional `commit` and `branch`, `changes`); calls `createProposal` with
  `origin: agent`; a refused batch is a tool error listing the problems, nothing stored; the
  answer gives the proposal id, the operations kept, those dropped with why, and "Waiting for the
  owner's review: nothing changes until the owner accepts it." Annotations `PROPOSES`.
- `list_architecture_proposals`: a project's pending proposals and those settled in the last 30
  days, with each operation's status (and for a refused one, that it was refused), so an agent
  does not send again what waits or was refused.
- `propose_decision` gains `elementKeys` (keys of the model; unknown keys are a tool error),
  turned into element ids and passed as the `elements` that Model 6 (#237) adds to
  `createDecision` (stored in `decision_elements`), only if Model 6 is merged; its circuit and cap
  do not change. If Model 6 is not merged when PR 2 opens, `elementKeys` moves to a follow-up.
- `registerArchitectureTools` sits beside Model 8's `MODEL_TOOLS` (`get_model`, `get_element`,
  bounded by `MCP_MODEL_MAX`); the error text of a refused batch points at `get_model`.
- A test that `get_model` and `get_element` (Model 8) answer the same before and after a pending
  proposal (they read model tables only).
- The `decision.proposed` webhook event (declared and wired in PR 7) is unaffected.

**Acceptance criteria.**
- [ ] With a `write` token and both flags on, the exit criterion's batch is stored and the answer
  names the three operations (functional spec `tests/functional/mcp/mcp-propose-architecture-change.spec.ts`,
  modelled on `mcp-propose-decision.spec.ts`).
- [ ] A `read`-only token does not see `propose_architecture_change` (the SDK's unknown tool
  error) and sees `list_architecture_proposals` (functional).
- [ ] Either flag off, or `mcp-server` off: neither tool is listed (functional).
- [ ] Another account's project: "Project not found" (functional).
- [ ] A batch `checkChangeSet` refuses comes back as a tool error with the problems and stores
  nothing (functional).
- [ ] A secret-looking value refuses the batch (functional).
- [ ] An operation already pending is dropped and named in the answer (functional).
- [ ] `get_model` / `get_element` answer the same with a proposal pending (functional).
- [ ] `elementKeys` fills `decision_elements` and an unknown key is a tool error (functional,
  only if Model 6 is merged).
- [ ] The MCP route keeps its throttle of `API_TOKEN_REQUESTS_PER_MINUTE` (120) per token
  (existing spec still passes).

**Depends on**: PR 1 (#241), Model 8 (#239); `elementKeys`: Model 6 (#237). **Flag**:
`mcp-server`, `architecture-model`, `architecture-agents`, and the token's `write` for the
proposal tool.

**AGENTS.md** — MCP server rule, old → new:

> The first is `propose_decision` (with `design-records` too):

→

> The first is `propose_decision` (with `design-records` too; with `architecture-model`, its
> `elementKeys` name elements of the model, stored in `decision_elements`):

and, after the `propose_decision` sentence ("…changes nothing."), new sentences:

> The second is `propose_architecture_change` (with `architecture-model` and
> `architecture-agents`): a batch of operations on the project's architecture model, stored
> through `createProposal` with `origin: agent`, the token's id and name (never its value), always
> pending whatever the agent sends; a batch `checkChangeSet` refuses is a tool error and nothing is
> stored. `list_architecture_proposals` (same flags, `read` is enough) answers the pending
> proposals and those settled in the last 30 days, with each operation's status, so an agent does
> not send again what waits or was refused. `get_model` and `get_element` never show a pending
> operation.

## PR 3 (coreloom-ui) — ChangeProposalCard and FieldDiff

**Content (in Eldenn/coreloom-ui#102; coreloom-ui's own rules apply: registry item, stories,
guide, size budget, design-system card, Playwright and axe).** Checked first on coreloom-ui's
origin/main (`cd4fa47`): `SuggestionList`, `FindingCard` and `DiffViewer` exist; `CopyInput` does
not (D10). What is missing:
- `ChangeProposalCard`: one proposal (author line, date, summary as plain text) and its
  operations, each with its type, its target, a slot for the field diff, the rationale, evidence
  links (`path:line`, the link given by the app), and Accept / Refuse / Edit, an "Accepted",
  "Refused", "Stale", "Failed" state with text, and a "Blocked by" state naming what to accept
  first, the button disabled with the reason as visible text. Data in, events out; no fetching,
  no knowledge of Coreloom UML.
- `FieldDiff`: the fields that change, before → after, each a plain text, with an empty value
  shown as such; usable inside `ChangeProposalCard` and alone.

**Acceptance criteria.**
- [ ] Stories: a pending proposal of three operations, one blocked, one stale, one accepted, one
  refused, a long rationale, ten evidence links, dark and light, fr / es / de (Storybook,
  Playwright and axe pass).
- [ ] Status is never shown by colour alone (axe and a Playwright text assertion).
- [ ] Reference screenshots committed through the Visual baselines workflow (the owner approves
  the bot's commits).
- [ ] `pnpm registry:size --write` records each item's size.

**Depends on**: nothing. **Flag**: none in coreloom-ui; installed in `apps/web` by PR 4 with
`shadcn add @coreloom/change-proposal-card @coreloom/field-diff`. **AGENTS.md** (coreloom-uml):
none.

## PR 4 — web: the Model tab's "To review", header counter, view preview, history

**Content.**
- The Model tab (Model 4, `?tab=model`) gains a "To review" part, with a counter in the project
  header (from `GET /projects/:id/proposals/count`): one `ChangeProposalCard` per pending
  proposal; author "<token name> via MCP" or "Code map · commit <short sha> on <branch>"; Accept,
  Refuse, Edit (text fields, through coreloom-ui's form), "Refuse the rest".
- A view preview for `add_to_view` and `remove_from_view`: the view small, the element marked with
  `UmlDiagram`'s existing `annotations` prop (`components/ui/uml-diagram-annotations.tsx`), the
  `after` computed with PR 0's `applyChange`.
- Agents' decisions waiting: counted in "To review", one line with a link to the Design tab
  (`?tab=design`), where `apps/web/src/design/agent-proposals.tsx` still keeps or dismisses them
  (decision 3; no second screen).
- History: settled proposals, filtered by origin, with "Propose again" on a refused operation.
- The element sheet (Model 4, read from `GET /model-elements/:id`) lists the pending operations
  that concern it. A `deprecate_element` card shows the views that still draw the element (from
  `model_view_elements`), which a deprecation leaves as they are; deleting stays the owner's
  gesture on the sheet, with the model plan's impact dialog.
- Evidence links: `path:line`, and a GitHub link at the commit when the project follows a
  repository (built in the browser from the follow's URL, never from text an agent sent).
- Strings in `messages.ts`, English and French; reads and writes through TanStack Query hooks in
  `src/lib/architecture-proposals.ts`.

**Acceptance criteria.**
- [ ] The vitest unit tests of `src/lib/architecture-proposals.ts` (blocked-by computation, author
  line, GitHub link built from the follow only) pass.
- [ ] The exit criterion done by hand on the screen, noted in the PR (apps/web has no screen tests
  yet, README's "Not yet included").
- [ ] An agent's text holding `<script>` or Markdown is shown as text (unit test of the rendering
  helper, and by hand).
- [ ] The counter and the "To review" part are hidden while either flag is off (by hand, and the
  routes' 404 already checked in PR 1).

**Depends on**: PR 1 (#241), PR 3 (coreloom-ui#102), Model 4 (#235). **Flag**:
`architecture-agents` and `architecture-model`.

**AGENTS.md** — the PR 1 rule gains one sentence:

> In `apps/web`, the queue is the "To review" part of the project's Model tab (coreloom-ui's
> `ChangeProposalCard` and `FieldDiff`); agents' decisions are only counted there and linked to
> the Design tab, which keeps reviewing them.

## PR 5 — linking model elements to code

**Content.**
- `model_element_code_links (element_id, code_key_pattern, created_at)`, created empty by Model 1
  (#233) with the model plan's column name, gets its writes here (`services/element-code-links.ts`
  in `app/model/` or in this work's domain, to settle with #233's owner): routes
  `GET /model-elements/:id/code-links`, `PUT /model-elements/:id/code-links` (the whole set),
  session only, behind `architecture-agents`, `architecture-model` and `code-maps`.
- A `code_key_pattern` is, as the model plan names it, a code key of format version 2: an `app:`
  or `domain:` key (`app:apps/api`, `domain:apps/api/app/payments`), or, for finer grain, a file
  key (its path). Since those keys hold their folder (`code-map.ts:590-597`), a pattern covers the
  nodes whose `path` is inside that folder (or is that file); a route, a table or an `external`
  (whose keys hold no path, D2) is covered through the edges from covered code (`serves`, `reads`,
  `writes`, `calls`). An element may hold several patterns; two elements may not hold the same
  one (422; the table has no unique index across elements, so the service checks it under the
  project lock); nested patterns are allowed and the deepest folder wins (`matchCodePattern` in
  `packages/codemap`, pure).
- The element sheet gains a "Code" block: its patterns, the files and routes they cover in the
  newest ready map, and an addition by search among the newest map's `app` and `domain` nodes.
- Suggestions without a model: a `domain` whose normalized folder name equals an element's key
  or normalized label (`payments` ↔ "Payments"), an `app` whose folder's last segment equals a
  container's key (`apps/api` ↔ `api`). Each accepted one by one; a dismissed one is not offered
  again for that map.
- On the extracted graph (Redesign 5's Code tab, behind `code-graph`), a linked `domain` or `app`
  shows the element's name as a read-only badge, nothing else (O9).

**Acceptance criteria.**
- [ ] `matchCodePattern` covers a `domain:` pattern's files and symbols, a file pattern's symbols,
  routes through `serves`, and gives a node to the deepest pattern (vitest, `packages/codemap`).
- [ ] A pattern that is neither an `app:`, `domain:` nor a file key, holds `..`, or is held by
  another element is refused with 422 (functional).
- [ ] On the coreloom-uml fixture map, `apps/api` is suggested for a container `api` and
  `domain:apps/api/app/projects` for a component `projects` (functional with a stored fixture map).
- [ ] Another account's element: 404; a flag off: 404; an API token: 401 (functional).
- [ ] The badge shows on a linked domain (by hand on the Code tab, noted in the PR; only once
  Redesign 5 is merged).

**Depends on**: PR 1 (#241), Model 4 (#235), Redesign 1 (#219), Redesign 3 (#221); the badge:
Redesign 5 (#223). **Flag**: `architecture-agents`, `architecture-model`, `code-maps`; the badge
also `code-graph`.

**AGENTS.md** — the Code maps rule, after "`diagram_code_links` hold the owner's decisions per
diagram and code key, never per map.":

> `model_element_code_links` hold which code realizes an element of the architecture model, as
> code keys of format version 2 (`code_key_pattern`: an `app:` or `domain:` key, or a file),
> never per map: a pattern covers what is inside its folder, a route, a table or an outside
> service through the edges from covered code (`matchCodePattern`); two elements never hold the
> same pattern and the deepest wins. Written by the owner from the element's sheet, or by
> accepting a drift proposal's `link_code`; suggested by name without a model.

## PR 6 — drift computed at each ready map, and "Draft the texts"

**Content.**
- `computeArchitectureDrift({ previous, next, model, links })` in `packages/codemap`, pure: two
  maps, the model and the links → a list of `ModelChange`. The four kinds of the framing, each on
  what changed since `previous`:
  - a `domain` new in `next`, covered by no pattern, inside an `app` linked to a container →
    `create_element` (component, parent that container, label from the folder name, key from it
    made a `MODEL_KEY`: `user-accounts` → `user_accounts`) then `link_code` with the domain's key;
    if an unlinked element already has that key, whatever the case, or that normalized label →
    `link_code` only (O4, needed by the exit criterion);
  - a new dependency between domains A and B (aggregated from `imports` and `calls` between files
    they contain), A covered by X and B by Y, with no relation X → Y whatever its label (a relation
    is `(from, to, label)`, model plan D16) and none implied between their parents
    (`impliedRelations`, Model 0) → `create_relation` X → Y, label "Uses", evidence the importing
    file (D3);
  - a relation X → Y of the model whose code dependencies all disappeared since `previous` →
    `remove_relation`;
  - an element whose patterns covered code in `previous` and cover nothing in `next` →
    `deprecate_element`.
  Outside packages (`module:`) and `external` nodes stay out of v1 (the framing's choice).
- `ComputeArchitectureDriftJob` (`app/jobs/compute-architecture-drift_job.ts`), data
  `{ codeMapId }` only, on the `default` queue (D5; ticket #245 says "code-maps queue": this plan
  keeps `default`, the CTO points the ticket at it), dispatched after the map's row commits
  `ready` in both places that do it (D6): `ImportGithubCodeMapJob` (GitHub follow and manual
  import) and `POST /projects/:id/code-maps` (`map push` from a CLI and upload from the web). The
  job does nothing unless `architecture-model`, `architecture-agents` and `code-maps` are on for
  the map's owner and the project holds at least one link. `previous` is the base map (O3):
  the pending code proposal's `base_code_map_id` for the same branch, else the newest earlier
  ready map of the same repository and branch; with none, nothing is proposed (the first map is a
  baseline). Refused fingerprints are dropped; no drift, no proposal; idempotent on `codeMapId`.
- `pruneCodeMaps` keeps the base map of a pending code proposal (at most one map past
  `CODE_MAP_LIMITS.perProject`).
- "Draft the texts" on a code proposal: `POST /proposals/:id/drafts`, session only, `llmThrottle`,
  one structured-output call with no tool on the caller's provider (`resolveCredential`), given
  the map's structure of the domains concerned (names, routes, tables; never source), writes the
  text fields of the pending items' `after`, cleaned (lengths, `secretLikeProblem`), still
  editable. Nothing of it logged but counts; a provider failure is a `LlmFailureReason` (502).
  Agent proposals are left out (O6).

**Acceptance criteria.**
- [ ] Each of the four drift kinds on hand-built map pairs, and nothing on identical maps (vitest,
  `packages/codemap/src/architecture-drift.test.ts`).
- [ ] Same input, same output, in the same order (vitest).
- [ ] A domain matching an unlinked element by name gives `link_code` only (vitest).
- [ ] The job is queued after a GitHub import, a CLI push and a web upload, and not on a failed
  import (functional specs with `FakeMapSandboxes` and a fixture upload).
- [ ] Flags off, or no link: no proposal (functional).
- [ ] A refused fingerprint is not proposed by the next map (functional): the exit criterion's
  second sentence.
- [ ] A second map while a code proposal is pending: the new one is computed from the old one's
  base, the old one is `superseded`, nothing pending is lost (functional).
- [ ] The base map survives pruning (functional).
- [ ] The job's data hold the map id only, and the job makes no model call and opens no sandbox
  (unit test with `LanguageModels` and `RepositorySandbox` swapped for throwing fakes).
- [ ] "Draft the texts" with a fake model fills the texts, sends no source (a test asserts the
  prompt holds names, paths and kinds only), refuses an agent proposal, and answers 502
  `{ reason }` on a provider failure (functional).

**Depends on**: PR 1 (#241), PR 5 (#244), Redesign 1 (#219), Redesign 3 (#221). **Flag**:
`architecture-agents`, `architecture-model`, `code-maps`.

**AGENTS.md** — new rule after the PR 1 one:

> - **Architecture drift: `computeArchitectureDrift` (`packages/codemap`).** When a code map
>   becomes ready, whatever its source (a GitHub import, `map push`, an upload),
>   `ComputeArchitectureDriftJob` (data: the map id only, `default` queue) compares it with the
>   project's base map of the same repository and branch, the model and `model_element_code_links`,
>   with a pure function and no model call, no sandbox and no source, and stores the differences
>   as a proposal with `origin: code`: a new domain no element covers, a new dependency no
>   relation draws, a relation whose code dependencies are gone, an element whose code is gone
>   (proposed `deprecated`). Outside packages are left out. Only while `architecture-model`,
>   `architecture-agents` and `code-maps` are on for the map's owner and the project holds a
>   link; the first map of a branch is a baseline; an operation whose fingerprint the owner
>   refused is never proposed again until "Propose again". One code proposal waits per project and
>   branch: the next is computed from its base, supersedes it, and the base map is kept by
>   `pruneCodeMaps`. "Draft the texts" (`POST /proposals/:id/drafts`) is the only model call here:
>   on a code proposal, on the owner's request and provider, from the map's structure only.

## PR 7 — outbound webhooks per project (in progress, branch `feat/outbound-webhooks`)

**Decisions taken by the CTO for this PR.**
- **Denied ranges.** `RESEARCH_DENIED_RANGES` (`app/research/constants/research.ts:30-36`) lacks
  loopback, `0.0.0.0/8`, multicast and reserved ranges and IPv6: it was made for a sandbox's
  egress. Webhooks deny `RESEARCH_DENIED_RANGES` plus the reserved ranges (loopback, `0.0.0.0/8`,
  multicast/reserved, IPv6 loopback, ULA, link-local, multicast, IPv4-mapped IPv6 checked as the
  IPv4 address), in a list of their own (`WEBHOOK_DENIED_RANGES`, `app/webhooks/constants/`).
  `WATCH_DENIED_RANGES` (`app/watch/constants/watch.ts:60-72`) and the watch's guard are left
  unchanged by PR 7; bringing the watch to the same set is a later hardening (O10). Divergence D7.
- **Payload.** Ids, counts, enums and the link only (decision 5): no project name, no proposal
  summary, no agent label, unlike the framing's example. Divergence D8.
- **Where it lives.** No "project settings" page exists today (D9): PR 7 adds a Settings tab to
  the project page (`?tab=settings`), shown with the flag, holding the "Webhooks" section.
- **"20 failures in a row"** = 20 deliveries that ended failed (after their 6 attempts); a
  success resets the count.
- **`proposal.created` / `proposal.settled`** are declared in PR 7 and wired by #241 (PR 1).

**Content.**
- The flag `architecture-agents` in `packages/feature-flags` (this PR merges first).
- Domain `app/webhooks/`: `webhook_endpoints` (project, `user_id`, URL, events, sealed secret,
  hint, active, `consecutive_failures`, `disabled_at`) and `webhook_deliveries` (endpoint, event,
  delivery id (uuid), body, status `pending`/`succeeded`/`failed`, attempts, last HTTP status,
  duration), both `ON DELETE CASCADE` from the project; deliveries kept 30 days.
- Limits (`WEBHOOK_LIMITS`): 5 endpoints per project, 6 attempts with exponential backoff,
  10 seconds per call, response read up to 4 KB and never stored, 20 failed deliveries in a row to
  disable, 30 days of deliveries, a URL of at most 2,000 characters.
- Events (`WebhookEvent`): `proposal.created`, `proposal.settled`, `decision.proposed` (MCP
  `propose_decision` stored), `decision.reviewed` (an agent's decision kept, `PATCH /decisions/:id`
  with `origin: owner`, or dismissed, its `DELETE` while `awaitsReview`), `ping` (the "Test"
  button). `emitWebhookEvent(projectId, event, payload)` (`services/webhook-events.ts`), called
  after the triggering write commits, creates one delivery per active endpoint subscribed and
  queues its job; it never fails the request that triggered it (a failure is logged by event name
  and counts). Nothing is emitted while the flag is off for the project's owner.
- Body (ids, counts, enums, link):
  `{ id, event, createdAt, projectId, proposal?: { id, origin, status, counts: { pending,
  accepted, rejected, stale, failed } }, decision?: { id, outcome? }, url }`, `url` built from
  `FRONTEND_URL` (`/projects/<id>?tab=model&proposal=<id>`, or `?tab=design` for a decision).
- Signature: headers `X-Coreloom-Event`, `X-Coreloom-Delivery`, `X-Coreloom-Timestamp`,
  `X-Coreloom-Signature: sha256=<HMAC-SHA256(secret, timestamp + "." + body)>`, as the GitHub
  webhook the API checks already (`app/github/services/github-webhook.ts:15-25`); the receiver
  refuses a timestamp older than 5 minutes (documented on the screen). The secret: 32 random bytes,
  generated by the server, shown once at creation (`SecretValue` and `CopyButton`, D10), then only
  regenerated; sealed by the `webhookSecrets` encrypter (`WEBHOOK_SECRETS_ENCRYPTION_KEYS`, never
  `APP_KEY`), bound to the endpoint (purpose with the project and endpoint ids), opened only by
  `services/webhook-secrets.ts`; never returned again, logged, traced or put in a job. In
  production without the variable, the webhook routes answer 503 and the delivery job fails the
  delivery as `secrets_unavailable` without counting it against the endpoint.
- Delivery: `DeliverWebhookJob` (`app/jobs/deliver-webhook_job.ts`), data `{ deliveryId }`,
  queue `webhooks` (new: `config/queue.ts`, the `queue:work` script, the `queue-worker` services of
  every compose file, `WATCHED_QUEUES`, `jobs.names` in `messages.ts`), 6 attempts, exponential
  backoff. Sent by `WebhookSender` (swapped in tests): HTTPS only in production (HTTP allowed in
  development and test), no redirect followed, the host resolved once and the connection made to
  the address checked against `WEBHOOK_DENIED_RANGES` (the `guardedLookup` way of
  `app/watch/services/feed-fetch.ts:23-38`, written for webhooks in `app/webhooks/services/`; an
  IPv4-mapped IPv6 address `::ffff:a.b.c.d` is unwrapped and checked as `a.b.c.d`; the watch's
  file is not touched), checked at registration
  and at each sending, 10 seconds, response cut at 4 KB. A 2xx succeeds and resets the count; the
  end of the last attempt fails the delivery and raises the count; at 20 the endpoint is disabled
  with `disabled_at`, the screen says so, and "Enable" resets it. "Resend" replays a delivery with
  the same id (new timestamp, new signature). `PruneWebhookDeliveriesJob` (daily, default queue,
  scheduled by `node ace webhooks:setup` at startup like `watch:setup`).
- Routes, session only, behind the flag, `findOwnedProject` (404): `GET/POST
  /projects/:id/webhooks`, `PATCH/DELETE /webhooks/:id`, `POST /webhooks/:id/secret` (regenerate,
  answers the new secret once), `POST /webhooks/:id/test` (`ping`), `GET /webhooks/:id/deliveries`
  (paginated), `POST /webhook-deliveries/:id/resend`.
- Web: the Settings tab (`?tab=settings`, in the route's tab enum,
  `routes/_authed.projects.$projectId.tsx:45`), section "Webhooks": endpoints, events, secret shown
  once, Test, delivery log with Resend; strings in `messages.ts`.
- Env: `WEBHOOK_SECRETS_ENCRYPTION_KEYS` in `start/env.ts` (optional), `config/encryption.ts`, the
  `api` and `queue-worker` services of the staging and production compose files, `docs/deploying.md`.

**Acceptance criteria.**
- [ ] A delivery is signed so that a receiver recomputing `HMAC(secret, timestamp + "." + body)`
  matches, and the headers are present (unit test of the signer).
- [ ] `ping` reaches a fake receiver and stores status, attempts, HTTP status and duration, never
  the response (functional with `WebhookSender` swapped).
- [ ] `127.0.0.1`, `10.0.0.1`, `100.64.0.1`, `169.254.169.254`, `0.0.0.0`, `224.0.0.1`,
  `240.0.0.1`, `::1`, `fc00::1`, `fe80::1`, `ff02::1` and `::ffff:127.0.0.1` / `::ffff:10.0.0.1`
  (IPv4-mapped, checked as the IPv4 address) are refused at registration and at sending,
  including a name that resolves to one (unit tests of the guard with a fake resolver).
- [ ] A redirect is not followed; a slow receiver is cut at 10 seconds; a 10 MB answer is read up
  to 4 KB (unit tests against a local test server, the guard bypassed only there).
- [ ] 20 failed deliveries in a row disable the endpoint; a success in between resets the count
  (functional).
- [ ] The body holds no project name, summary, label or commit (functional: the stored body's keys
  are exactly the allowed ones).
- [ ] The secret is answered once at creation and at regeneration, never by `GET`, and is in no
  log line, job data or delivery row (functional spec with a log capture and a scan of the job
  data).
- [ ] In production mode without `WEBHOOK_SECRETS_ENCRYPTION_KEYS`, the routes answer 503
  (functional).
- [ ] `decision.proposed` is emitted by `propose_decision`, `decision.reviewed` by keeping and by
  dismissing an agent's decision, and nothing with the flag off (functional).
- [ ] An API token gets 401; another account's project 404 (functional).
- [ ] The Settings tab and its section work by hand (noted in the PR).
- [ ] Deliveries older than 30 days are pruned (functional on the prune job).

**Depends on**: nothing (`proposal.*` wired by #241). **Flag**: `architecture-agents`.

**AGENTS.md** — new rule after "Web search":

> - **Outbound webhooks: `app/webhooks/`.** Behind `architecture-agents` (404 while off), a
>   project declares up to `WEBHOOK_LIMITS.endpointsPerProject` HTTPS addresses that receive a
>   signed JSON POST for the events they chose (`WebhookEvent`: `proposal.created`,
>   `proposal.settled`, `decision.proposed`, `decision.reviewed`, `ping`), from the project's
>   Settings tab, with the session only. A body holds ids, counts, enums and the link to the
>   screen only: never a name, a summary, a label, a commit, the model or a view; the receiver
>   reads the rest through the API with its own key. Each delivery is signed with
>   `X-Coreloom-Signature: sha256=<HMAC-SHA256(secret, timestamp + "." + body)>` beside
>   `X-Coreloom-Event`, `X-Coreloom-Delivery` and `X-Coreloom-Timestamp`. The secret is generated
>   by the server, shown once, then only regenerated; it is sealed by the dedicated `webhookSecrets`
>   encrypter (`WEBHOOK_SECRETS_ENCRYPTION_KEYS`, never `APP_KEY`; production without it answers
>   503 on these routes only), bound to its endpoint, opened only by
>   `services/webhook-secrets.ts`, and never returned again, logged, traced or put in a job.
>   Events are emitted by `emitWebhookEvent` after the write that causes them commits, and never
>   fail that request. `DeliverWebhookJob` (data: the delivery id only, queue `webhooks`) sends
>   through `WebhookSender` only (swapped in tests): no redirect, the host resolved once and the
>   address checked against `WEBHOOK_DENIED_RANGES` (`RESEARCH_DENIED_RANGES` plus loopback,
>   `0.0.0.0/8`, multicast and reserved ranges, IPv6 loopback, ULA, link-local and multicast; an
>   IPv4-mapped IPv6 address checked as its IPv4 address) at registration and at each sending, 10
>   seconds, the answer read up to 4 KB and never stored, six attempts. Twenty failed deliveries in
>   a row disable the address until the owner enables it again. Deliveries are kept 30 days.

and the Background work rule, after "a new queue goes in `WATCHED_QUEUES`": no change of text is
needed; the `webhooks` queue is added to the `queue:work` script and the `queue-worker` services.

## PR 8 — catalog: when agents propose, CORELOOM_UML_TOOL and the MCP introduction

**Content.**
- The Architecture section of the generated AGENTS.md (Model 8) gains one rule, rendered only
  when the built-in Coreloom UML tool is attached and the render input says
  `architectureAgents: true`. The catalog is pure and reads no flag (D11): `projectContext`
  (`apps/api/app/agent-configs/services/agent-context.ts:95-113`) adds that key only while
  `architecture-agents` and `architecture-model` are on for the configuration's owner, leaving it
  out otherwise, so the inputs of every other configuration stay what they were (the way
  `agentContextDesign` leaves out empty keys). Text (English, in the catalog): "When you add,
  remove or rewire a service, a module, a data store or an external system, call
  `propose_architecture_change` with the elements and relations concerned before opening the pull
  request, after reading the model with `get_model`. Never repeat what
  `list_architecture_proposals` shows as waiting or refused."
- `CORELOOM_UML_TOOL` (`packages/catalog/src/tools.ts:267-283`): its key description says
  "`read`; add `write` to let the agent send proposals for your review", and its instructions name
  proposing.
- The introduction of `targets/mcp.ts` (`INTRO`, line 14) names the two tools.
- `CATALOG_VERSION` and the package's `version` raised together (from `0.24.0`).
- `docs/features.md`: the feature described.

**Acceptance criteria.**
- [ ] The rule is rendered with the built-in tool attached and `architectureAgents: true`, and not
  otherwise; the rest of the file is byte-identical (vitest, `packages/catalog`).
- [ ] A configuration whose owner has the flag off gets the same inputs and bytes as before
  (functional spec in `apps/api`).
- [ ] The version test (catalog version equals the package's) passes.
- [ ] `pnpm --filter @coreloom-uml/catalog test:e2e` passes.

**Depends on**: PR 2 (#242), Model 8 (#239). **Flag**: `architecture-agents` and
`architecture-model` (read by the API when it builds the render input).

**AGENTS.md** — the agent conventions catalog rule, after "and the catalog renders them as inline
Markdown, at most `DESIGN_ITEMS_MAX` of each.":

> The Architecture section also carries, only when the built-in Coreloom UML tool is attached and
> `projectContext` sets `architectureAgents` (which it does only while `architecture-agents` and
> `architecture-model` are on for the owner, leaving the key out otherwise), the rule that tells
> the agent to call `propose_architecture_change` before opening a pull request that adds, removes
> or rewires a service, a module, a data store or an external system.

## Shared files with the redesign and the model

- `apps/api/app/mcp/services/mcp-server.ts` and `apps/api/app/mcp/constants/mcp.ts`: also changed
  by Redesign 9 (#227: requirement tools, deprecation of `get_code_conformance`) and by Model 8
  (#239: `get_model`, `get_element`). PR 2 adds its own `register…` function and list, touching
  `buildMcpServer`'s option block and the `McpTool` object only.
- `packages/catalog/src/targets/mcp.ts` (`INTRO`): also changed by Redesign 9 (#227). PR 8 edits
  the same sentence.
- `apps/api/app/jobs/import-github-code-map_job.ts` and
  `apps/api/app/code-maps/controllers/code-maps-controller.ts`: Redesign 1 (#219) and Redesign 3
  (#221) also act when a map becomes ready. PR 6 proposes one helper, `afterCodeMapReady(codeMap)`
  in `app/code-maps/services/`, that both call; whichever PR lands first creates it.
- `apps/web/src/routes/_authed.projects.$projectId.tsx`: Model 4 (#235) adds `model`, PR 7 adds
  `settings` to the tab enum.
- `packages/feature-flags/src/flags.ts`: Model 1 (#233) adds `architecture-model`, Redesign 1
  (#219) `code-graph`, PR 7 `architecture-agents`.
- `CATALOG_VERSION` (`packages/catalog/src/version.ts`): raised by Model 8 (#239), Redesign 9
  (#227) and PR 8; the second to merge takes the next version (the model plan's rule).
- `apps/api/app/assistant/services/apply-change.ts` and the other writes of a view: Model 2
  (#234) adds `syncView` to them; PR 1 adds one more write that calls it and touches none of them.

Rule: merge `main` into the branch before opening and after each of these PRs merges, never
force-push.

## Divergences between the framings and the code

- **D1. "Module" is `domain` in code map v2.** Framing: the drift compares "modules" and links
  "applications and modules". Code (`3af9b7c`): a business module is a `domain` keyed
  `domain:<folder>` and an application an `app` keyed `app:<folder>`
  (`packages/codemap/src/code-map.ts:590-597`); `module:<name>` is an outside package
  (`code-map.ts:19-23`). The plan uses `domain` and `app`.
- **D2. A code pattern cannot be a prefix of any code key.** Framing: a pattern is a prefix of a
  code key. Code: route and table keys start with their kind and scope (`route:apps/api GET /…`,
  `code-map.ts:572-587`), so no prefix of a folder reaches them. The plan keeps the model plan's
  `code_key_pattern` holding an `app:`, `domain:` or file key, reads the folder it names, matches
  on a node's `path`, and covers routes, tables and outside services through edges (PR 5).
- **D3. Edges carry no line.** Framing: the evidence of an unmodelled dependency is "the file and
  line of the import". Code: `codeEdgeSchema` is `from`, `to`, `kind`, `confidence`
  (`code-map.ts:209-214`). The plan gives the importing file, and a line only when the edge
  starts from a symbol that has one.
- **D4. `diagram-content.ts` never writes.** Framing: a view operation "applies through
  `app/diagrams/services/diagram-content.ts`". Code: it only checks (`diagram-content.ts:44-57`).
  The first version of this plan counted four places that write a view's content; the model plan
  (its D2) counts them all, and its list is the right one: a create
  (`diagrams-controller.ts:46`) and a save (`:93`), the text save
  (`diagram-source-controller.ts:67`), an assistant change accepted and undone (`apply-change.ts`,
  `:120`, `:170`, `:242`), a milestone restore (`milestone-writes.ts:89`), the transfers import
  (`import-bundle.ts`, the model plan says `:64`, the `createMany` is at `:84`) and a duplicate
  (`architecture-writes.ts:108`). This plan no longer asks for one extracted view-save service: it
  follows the model plan, whose `syncView` is called in the transaction of each write, and PR 1's
  accepted view operation is one more of them (DM2).
- **D5. The code maps queue runs one job at a time.** Framing and ticket #245: the drift job runs
  "on the code-maps queue". Code: `code-maps` has `globalConcurrency: 1` (`config/queue.ts:75`)
  and holds the sandbox imports, which last minutes; a drift computed behind them would wait for
  every queued import of every project, and a slow drift would delay imports. The drift is short,
  needs no sandbox and is idempotent on `codeMapId`. The plan runs it on `default`; the CTO points
  #245 at this paragraph.
- **D6. Maps become ready in two places, three sources.** Framing: after `ImportGithubCodeMapJob`
  and after `map push`. Code: `ImportGithubCodeMapJob` (`import-github-code-map_job.ts:119-131`)
  and `POST /projects/:id/code-maps` (`code-maps-controller.ts:47-99`), which serves the CLI and
  the web upload alike. The plan triggers on both, upload included (decision 4: whatever its
  source).
- **D7. Denied ranges (CTO decision).** Framing: "the same list as `RESEARCH_DENIED_RANGES`".
  Code: that list has five IPv4 private ranges only (`research.ts:30-36`). Webhooks use
  `RESEARCH_DENIED_RANGES` plus the reserved ranges (loopback, `0.0.0.0/8`, multicast/reserved,
  IPv6 loopback, ULA, link-local, multicast, IPv4-mapped IPv6 checked as the IPv4 address), in a
  list of their own; `WATCH_DENIED_RANGES` (`watch.ts:60-72`) is not changed by PR 7.
- **D8. Payload (CTO decision).** Framing: the example holds the project's name, the agent label,
  the summary and the commit. The plan sends ids, counts, enums and the link only.
- **D9. No project settings page.** Framing: "project settings, section Webhooks". Code: the
  project route knows `architectures`, `agents`, `code`, `design`
  (`routes/_authed.projects.$projectId.tsx:45`). PR 7 adds `?tab=settings`.
- **D10. `CopyInput` does not exist.** Framing: check `CopyInput` in coreloom-ui. Code: none in
  coreloom-ui (origin/main `cd4fa47`) nor in apps/web; apps/web has `SecretValue`
  (`components/ui/secret-value.tsx`) and `CopyButton` (`components/copy-button.tsx`), used for the
  secret shown once.
- **D11. The catalog cannot read a flag.** Framing: the rule is rendered "when the tool is attached
  and `architecture-agents` is on". Code: `renderAgentContext` is pure and gets its project facts
  from `projectContext` (`render-agent-context.ts:49-51`, `agent-context.ts:95-113`). The flag
  becomes an input key set by the API (PR 8).
- **D12. Two flags this work leans on do not exist yet.** `architecture-model` and `code-graph`
  are not in `flags.ts:6-22`; #233 and #219 declare them.
- **D13. Nothing to filter for `get_model`.** Framing: `get_model` and `get_element` "leave pending
  operations aside, like `reviewed()`". Proposals are stored in their own tables, so there is
  nothing to filter; the plan adds a test instead of a filter.
- **D14. Decisions have no review service.** Framing: `decision.reviewed` when a decision is kept
  or deleted. Code: keeping is `updateDecision` with `origin: owner`, dismissing is a plain
  `decision.delete()` in the controller (`decisions-controller.ts:62`, `:74`). PR 7 emits from the
  controller after each write, only when the decision awaited review.

Confirmed as the framing says (no divergence): ten MCP tools, all read but `propose_decision`
(`mcp.ts:6-22`); `WRITE_TOOLS` listed only to a `write` token (`mcp-controller.ts:38-44`,
`mcp-server.ts:209`); `AGENT_PROPOSALS_WAITING_MAX = 10` (`decisions/constants/decision.ts:38`);
120 requests per minute per token (`api-token.ts:35`, `start/limiter.ts:28-35`, applied to `/mcp`
at `start/routes.ts:1024`); `ApiTokenAbility` is `read`, `write`, `secrets`; the GitHub webhook
checks `sha256=` HMAC with `timingSafeEqual` (`github-webhook.ts:15-25`); `keepLayout` exists
(`stored-change.ts:49`).

## Divergences with the model plan

Read in `docs/plans/2026-12-13-architecture-model.md` (same worktree); that plan is not edited
here. Each item says which plan should yield, and why. Status after both plans were aligned: the
model plan took DM1, DM3, DM6, DM8 and DM9 (its PR 1, PR 2, D13, graph and AGENTS.md texts now say
what is asked below); this plan took DM2 and DM7; DM4, DM5 and DM10 needed no change. The items
are kept as the record of why.

- **DM1. Does `model-writes.ts` take the caller's transaction?** Model plan: `model-writes.ts` is
  "the only code that writes the model, under the project lock" (its PR 1) and is called "in the
  import's transaction" and by the assistant actions (its PR 8), which run inside `answerAction`'s
  transaction; its PR 1 does not write the signature. This plan needs it: an accept writes the
  model, the item and maybe a view in one transaction. **The model plan should say it** in #233
  (an optional `client` on each write, the lock taken through it), since its own PR 8 needs the
  same; no change of design.
- **DM2. One view-save service, or `syncView` at every write.** The first version of this plan
  asked #234 to extract one view-save service. The model plan instead calls `syncView` (and
  `indexView`) in the transaction of each of the writes its D2 lists. **This plan yields**: the
  writes differ (create, update, delete, restore, import, duplicate) and a shared service would
  not remove any of them; `syncView` is already the single point the model is written from. PR 1
  is one more write that calls it, and its AGENTS.md text adds it to the model plan's list. Risk
  kept: a future write that forgets `syncView`; #234 could add a test that lists the writers of
  `diagrams.content` (a suggestion to the model plan, not a condition here).
- **DM3. A relation removed or relabelled in the model comes back at the next save (disagree).**
  By the model plan's rules, `extractFromView` creates a relation between two linked elements when
  no `(from, to, label)` matches (its PR 0), and hydration never touches a view's relations (its
  "What the model owns"). So when a relation is deleted (`DELETE /model-relations/:id`) or its
  label changed (`PATCH /model-relations/:id`) while a linked view still draws it, the next save of
  that view creates it again. The model plan handles this for elements (its D13: a deletion
  removes the element from every view) but not for relations; its O10 only covers a label edited
  in a view. This plan's `remove_relation` (allowed by decision 2) would be undone silently.
  **The model plan should yield**: the same flaw hits the owner's own deletion from the sheet, and
  the fix belongs with the model's write services: a relation deletion removes the relation from
  the linked views that draw both ends (found through `model_view_elements`, `version + 1`, one
  transaction, like D13), and a label change rewrites the label there. If #234 does not take it,
  PR 1 does it for `remove_relation` itself, in its accept, and refuses `update_relation` on a
  label (already the case here).
- **DM4. `add_to_view` on an architecture not yet linked.** The model plan links an architecture
  only on creation in a project with the flag on, or through its adoption (PR 5,
  `POST /architectures/:id/model-link`, refused while a collision is left), and hydrates and
  writes back only linked views. A proposal never links an architecture: linking needs the
  adoption's collision check, which is the owner's. So a view operation on an unlinked
  architecture is refused when proposed (the agent is told to ask the owner to link it), and an
  accept on an architecture unlinked since (moved out of its project, which clears
  `model_linked_at`) fails `conflict` and writes nothing. No disagreement: this plan follows the
  model plan's link. Consequence for the exit criterion: the architecture must be linked (created
  after the flag, or adopted).
- **DM5. Deletion: the model plan's O8 and decision 2.** The model plan recommends that deleting an
  element removes it from every view (its D13), with "deprecate only" as the alternative (its O8).
  Decision 2 here only concerns agents (they deprecate, never delete) and holds with either answer
  to O8; a `deprecate_element` leaves the views as they are, and the model plan's signal "a
  deprecated element still called by a current one" (its PR 6) then points at what is left. No
  plan yields; the owner's answer to O8 changes nothing here.
- **DM6. `model_key_renames` read by pending proposals too.** The model plan keeps the log for
  milestones and for "an assistant change still pending"; its AGENTS.md text only names the
  milestone restore. This plan reads it at each accept (keys sent before a rename). **The model
  plan's AGENTS.md sentence should yield** (one more reader named); the log's shape does not move.
- **DM7. The form of a code link.** The model plan names `model_element_code_links.code_key_pattern`
  with keys of format version 2 (`app:<folder>`, `domain:<folder>`). The first version of this plan
  used path prefixes. **This plan yields** and stores `app:`, `domain:` or file keys; it only adds
  how a pattern covers routes and tables (through edges, D2), which the model plan leaves to #244.
- **DM8. What agents PR 0 waits for.** The model plan's graph draws #240 after model PR 0, 1 and 2.
  PR 0 here only adds pure functions to `packages/uml` on Model 0's types and reads no table.
  **The model plan should yield** (its graph only), so that PR 0 can start the day #232 merges.
- **DM9. Who writes `model_element_code_links`.** The model plan: "nothing but agents #244's work
  writes it". PR 6 (#245) also writes it, through #244's service, when the owner accepts a
  `link_code`. **The model plan's sentence should yield**: "agents #244 and #245".
- **DM10. Relations: identity and the fields that cross.** Aligned, no divergence: a relation is
  `(from, to, label)` (model plan D16), so no operation relabels one; `technology` and
  `interaction` are the model's alone and `bidirectional` the view's (model plan D17); an element's
  parent is optional (model plan D15), so a proposed container without a system is valid and the
  model plan's signal reports it.

## Open points and disagreements

"Disagree" marks where this plan departs from the framing.

- **O1. Which view in the exit criterion.** The framing says the "Containers view" shows the
  component. In C4 a component belongs in a component view of its container; PR 0 refuses a
  component in a container-level view. The plan reads the criterion as the API's component view,
  and the containers view keeps showing the API container. The owner confirms or says otherwise.
- **O2. A refused fingerprint and an agent (disagree, mildly).** The framing only says the drift
  never proposes a refused operation again. The plan drops it from an agent's batch too and tells
  the agent so (the owner already said no; `list_architecture_proposals` shows it), until the
  owner clicks "Propose again". The owner decides.
- **O3. Supersession loses pending operations (disagree).** With "compare with the previous map"
  and "a new code proposal supersedes the pending one", a difference found between maps n−1 and n
  and still pending is lost when map n+1 arrives, since n → n+1 does not contain it. The plan
  stores `base_code_map_id` and computes the next drift from the pending proposal's base, keeping
  that base map from pruning (`pruneCodeMaps` keeps the 5 newest maps whatever their branch,
  `code-map-pruning.ts:9-17`).
- **O4. The next push would re-propose the accepted component (disagree, a gap).** An agent cannot
  send `link_code` (drift only), so after the exit criterion the new `payments` domain is covered
  by no pattern and the next map would propose creating `payments` again, which `checkChangeSet`
  refuses (key taken). The plan makes the drift propose `link_code` only when an unlinked element
  matches the domain by key or label.
- **O5. Branches.** A CI that runs `map push` on every branch would produce one code proposal per
  branch. The plan keeps one pending code proposal per project and branch, compared only with maps
  of the same repository and branch. Alternative: the drift only on the followed branch (or a
  branch the owner names). The owner decides.
- **O6. "Draft the texts" on code proposals only.** An agent proposal already has texts written by
  the agent; drafting them would put a stranger's text in a prompt for little gain. The plan
  offers the button on code proposals only.
- **O7. A pushed map is not proof.** A `write` token can push a map (`POST /projects/:id/code-maps`
  with the CLI's guard), so a code proposal is only as trustworthy as whoever pushed the map. It
  is still reviewed one by one; the card says the map's source (GitHub, CLI, upload).
- **O8. Commit in the webhook body.** A commit sha is an identifier but tells about the code; the
  plan leaves it out with the CTO's list. The owner may allow it.
- **O9. The badge waits for the new Code tab.** The framing puts the badge in PR 5 after Redesign 3;
  the graph is only shown by Redesign 5 (#223). PR 5 ships without the badge if #223 is not
  merged, and the badge follows.
- **O10. A later hardening of the watch (not in PR 7).** PR 7 checks an IPv4-mapped IPv6 address
  as its IPv4 address and denies the reserved IPv4 and IPv6 ranges in its own list (D7).
  `WATCH_DENIED_RANGES` keeps its list: it has no `::ffff:0:0/96`, `64:ff9b::/96` or `2002::/16`,
  through which a private IPv4 can be reached, and whether Node's `BlockList` refuses
  `::ffff:127.0.0.1` against its IPv4 rules is not checked. A later change could bring the watch's
  guard to the webhooks' set (or both to one shared guard); it is a ticket of its own, for the
  owner to open.
- **O11. Webhooks in development.** HTTPS is required in production only; the private-range guard
  stays on everywhere, so a local receiver needs a tunnel. Tests swap `WebhookSender`.
- **O12. Proposals and the account's export.** Proposals are a queue: not exported, not kept by
  milestones. Webhook endpoints are not exported either (they hold a secret).

## Owner agreements, in one place

| What | Asked when | Blocks |
|---|---|---|
| `WEBHOOK_SECRETS_ENCRYPTION_KEYS` set by the owner in staging and production (`api` and `queue-worker`) | before turning `architecture-agents` on there | webhooks in staging and production (503 otherwise) |
| Model 1 (#233): `model-writes.ts` takes the caller's transaction client (DM1) | now, in that PR | PR 1 |
| Model 2 (#234): a relation deleted or relabelled in the model is removed or relabelled in the linked views that draw it (DM3); otherwise PR 1 does it for `remove_relation` | now, in that PR | PR 1's `remove_relation` |
| The model plan's graph and two sentences (DM6, DM8, DM9) | when its owner next edits it | nothing |
| The exit criterion's view (O1) | before PR 0 merges | PR 0's level check |
| Refused fingerprints for agents too (O2) | PR 1 | PR 1 |
| Drift per branch or on the followed branch only (O5) | PR 6 | PR 6 |
| "Draft the texts" on code proposals only (O6) | PR 6 | PR 6 |
| Commit sha in the webhook body (O8) | PR 7, before merge | nothing (left out by default) |
| Bringing the watch's guard to the webhooks' denied set (O10) | later, its own ticket | nothing here |
| Limits: 10 / 50 / 200 proposals, 5 endpoints, 6 attempts, 20 failures, 30 days | each PR | each PR |
| Each PR's AGENTS.md text | at each PR's merge (the owner pastes it) | merge |
| The `CATALOG_VERSION` bump of PR 8 | PR 8 | PR 8 |
| A new paid service | none: every model call is on the user's own provider | — |

## Rough size (low confidence)

For one developer, to revise after PR 0 and once Model 1 and 2 are merged: PR 0 3–5 days, PR 1
7–10, PR 2 3–4, PR 3 (coreloom-ui) 4–6, PR 4 5–8, PR 5 4–6, PR 6 6–9, PR 7 6–9, PR 8 1–2. The
critical path is Model 0 → PR 0 → (Model 1, Model 2) → PR 1 → PR 2 → PR 8; PR 5 and PR 6 wait for
Redesign 1 and 3.

## Not checked by this plan

- Whether Node's `BlockList.check` refuses an IPv4-mapped IPv6 address against IPv4 rules: PR 7
  unwraps it itself, so it does not depend on the answer; the watch does (O10).
- Names from the model work are those of the model plan as written on 2026-12-13
  (`app/model/`, `model-writes.ts`, `syncView`, `indexView`, `hydratedContent`, `modelProblems`,
  `model_linked_at`, `model_view_elements`, `model_key_renames`, `code_key_pattern`); they are to
  check again against the merged code of #232 to #234.
- Whether `UmlDiagram`'s `annotations` are enough for the view preview at a small size.
- How noisy the drift is on a real repository: PR 6 measures it on this repository's maps.
- How common receivers (CI systems, chat bridges) handle the signature scheme; only generic JSON
  is in scope.
