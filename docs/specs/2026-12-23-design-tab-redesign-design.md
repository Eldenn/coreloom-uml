# The Design tab, usable on a large project

Status: waiting for the owner's approval.

Each choice is marked **[owner]** (decided by the owner) or **[proposed]** (a call made in this
document, open to correction).

## Why

The owner finds the Design tab hard to use, and names one case: when a run finds many rules in the
code, scrolling through them is painful and nothing can be done to several at once. **[owner]**

Measured on the current screen with simulated data (15 requirements, 6 decisions, 60 rules, at
1280 px wide): the page is about 17,800 px high, the rules take 12,900 of them, and the decisions
start after 17,000. At 390 px wide it is about 26,800 px high.

A project also holds at most 100 requirements but 500 waiting rules, so most rules of a large run
could never be accepted. The limit of 100 dates from the first version (#100), when requirements
were typed by hand; no measurement supports it.

## Goals

- Sort a long list of rules quickly: search, filter, select, then accept or delete the selection.
  **[owner]** for the batch actions.
- Four views in the tab instead of one long page. **[owner]**
- A project holds up to 500 requirements. **[owner]**
- One pull request, in separate commits. **[owner]**

## Non-goals

- Batch actions on requirements or decisions. Add them when someone needs them.
- Changing what the models are asked to find, or the run and cost rules.
- Undoing a batch. Deleting asks for a confirmation that says how many.
- Raising the limit of 100 decisions.

## What would make it a failure

- A scrolling box inside a scrolling page.
- A batch accepted by half without the owner being told.
- An action possible today that can no longer be reached.
- A selection acting on rules the owner cannot see and was not told about.

## Approaches

- **A. Four views with counters. Chosen. [owner]** Each has its address and one job. Cost: the
  whole design is no longer visible at once.
- **B. One page with folding sections.** Least work, but 500 rows in a section bring the scrolling
  problem back.
- **C. One rule at a time, from the keyboard.** Pleasant for 20 rules, slow for 300, and it leaves
  the rest of the tab as it is.

## The screen

```
Requirements 85 | Decisions 6 | Rules to sort 60 | Review 4
---------------------------------------------------------------
[Search…] [Module v] [Category v] [Priority v]   [Read the code]
[ ] Projects (35)                                        [fold]
  [x] Must    Security    Only the owner of a project…       >
  [x] Should  Functional  A project name is at most…         >
[ ] Webhooks (25)                                        [fold]
---------------------------------------------------------------
 2 selected · room for 415        [Accept] [Delete] [x]
```

### Common to the views

- The view, the search, the filters and the open item are in the URL, validated when read. Changing
  view clears the filters. `?tab=design` alone opens Requirements, so existing links still work.
  **[proposed]**
- The URL parameters must not reuse `view`, `section` or `requirement`, which other tabs own.
- One compact row per item. A click on its text opens a side sheet with everything the cards show
  today. The sheet closes back onto its row. **[proposed]**
- The page is the only thing that scrolls: the filters stay at the top, the selection bar at the
  bottom. Lists draw only the visible rows, with `@tanstack/react-virtual`, already installed.
- On a phone the views' list scrolls sideways, filters wrap, and a row takes two lines.
- Every view has its loading, empty, "no result for these filters" and error states, the last with
  a retry.
- A view whose flag is off is absent, and its address falls back to Requirements.

### Requirements

Search on the statement and the measure; filters on category, priority and, when verdicts are on,
verdict. A row shows priority, category, statement and the current verdict. The sheet holds the
measure, the links to the code with their actions, the verdict with its evidence, Edit and Delete.
"Add", "Extract from a document" and "Design from a brief" stay in the header of the view.

### Decisions

Search on the title; filter on status. A row shows title, status and chosen option. The sheet holds
the options, consequences, links, elements and parts, Edit and Delete. Decisions proposed by coding
agents come first in the list, marked, with Keep and Dismiss on the row. **[proposed]**

### Rules to sort

- Search on the statement and the evidence paths; filters on module, category and priority.
- Grouped by module, each group foldable, with a checkbox for the whole group. A checkbox above the
  list selects every rule the filters show.
- Changing a filter drops from the selection the rules it hides. **[proposed]** The bar therefore
  never counts a rule the owner cannot find.
- Shift + click selects a range.
- The bar shows the number selected and the room left. Accept is disabled past the room left, and
  the bar says how many to deselect.
- Accept and Delete also stay on each rule, in its sheet. "Delete all" goes away: select all, then
  Delete, does the same.
- The warning repeated on every card today is said once above the list. Risks found in a statement
  are marked on the row and explained in the sheet. A selection holding risky rules asks for a
  confirmation before Accept, with their number. **[proposed]**
- After a batch, focus goes to the row now at that place, or to the view's title.

### Review

What needs attention, most severe first: what the records say against themselves, what the model
found in the views, the verdicts other than "met". The counter counts the open ones. A filter shows
those done or dismissed. **[proposed]**

### Runs of the owner's model

"Read the code" and "Judge the requirements" open a dialog with today's settings: modules, cost,
cap, what is sent. Once started, the dialog closes and the view shows one line: progress, spending,
Stop. The last run's result stays readable there. One run at a time per project, as today; the
other button says why it waits. No provider set: the button leads to the settings.

## The API

Two routes, session only, owner-scoped, behind the flags of the existing rule routes:

- `POST /projects/:id/code-rule-proposals/accept`, body `{ ids }`, 1 to 500 distinct ids. In one
  transaction that locks the project's row: reads the project's proposals among `ids`, creates the
  requirements, links their code keys, deletes the proposals.
  - 200 `{ accepted, missing, linked, leftOut }`. `missing` counts the ids already handled
    elsewhere, or not of this project: the caller learns nothing more about them.
  - 409 when the rules found exceed the room left: nothing is accepted.
- `POST /projects/:id/code-rule-proposals/delete`, same body: 200 `{ deleted }`.

Rows are inserted in bulk, never one query per rule. Links are part of the transaction, unlike the
single accept today, where a failed link is only logged. A batch must not end half linked.
**[proposed]** The existing routes keep their behaviour and shape. Creating a requirement takes the
same project lock, so that two writers cannot pass the limit together.

## 500 requirements

`REQUIREMENT_LIMITS.perProject` goes from 100 to 500. What read "at most a hundred" changes:

- **Web list.** Pages stay at 100 rows at most; the hook reads the first page, then the others
  together (5 requests at worst), and answers the whole list. Filtering stays in the browser.
  **[proposed]** Set aside: filtering on the server, which would add routes and waiting for a list
  that is bounded and small.
- **Assistant.** It carries 12,000 characters of requirements and decisions, requirements first
  ("must" before "should"), and already says how many were left out. Today they can take all the
  room and leave none to the decisions. Requirements take at most 8,000 when there are decisions.
  **[proposed]**
- **Extraction from a document and design review with the model.** Both send every requirement. Each
  gets a bound of 12,000 characters, "must" first, saying how many were left out. Extraction still
  compares its proposals with the whole list in code. **[proposed]**
- **Generated agent files.** Already bounded, no change.
- **MCP `list_requirements`.** Still answers the whole list, up to five times longer.
- **Reviews.** One call per requirement, so a full review can cost up to five times more. The
  spending cap is unchanged and is what stops it.
- **Import and export.** The import accepts 500.
- **Specification layer of the graph.** Its time budget is tested with 100 requirements: the test
  goes to 500, and the figures are reported.

No migration: the limit is only in code.

## Load and what gives first

One owner sorts their own project: a few requests a minute, mostly reads. The heaviest write is one
transaction of up to 500 requirements and their links. It holds the project's row, so another write
to that project waits; that is the bottleneck that remains. Its duration at 500 is measured and
reported.

## How it is checked

- API over HTTP on the test database, for each new route: success, invalid body, no session,
  another user's project, ids of another project, not enough room (nothing written), two accepts at
  once.
- Unit tests for filtering, selection, room left and the prompt bounds.
- Browser tests: sort a long list by batch, refusal when room is short, filters kept after a
  reload, keyboard path, no serious accessibility violation. The existing specs of the tab
  (`code-rules`, `requirement-verdicts`, `spec-layer`) follow the new screen.
- The screen seen in light and dark, at 390 and 1280 px, with 0, 60 and 500 rules.
- Page height and number of rows drawn, before and after, with the data used above.

## Left to the builder

Names of the URL parameters and files, the exact wording in the interface's languages, row height,
and how the existing components are split. `docs/features.md`, the README's screenshot and a
changeset are part of the same pull request.
