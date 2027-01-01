# @coreloom-uml/api

## 0.9.0

### Minor Changes

- be27d40: The generated GitHub Actions workflow now fixes where it sends the `CORELOOM_UML_API_KEY` secret: to the address of your instance (`API_URL`), or to the `CORELOOM_UML_API_URL` repository variable when that address is not a public https one. Before, it used the address in the committed `.coreloom-uml.json`, so a pull request from a branch of the repository could have the key sent elsewhere. It also installs the CLI outside the checkout, in a step without the key. If you use this workflow, generate your agent conventions again, run `coreloom-uml pull` and commit the result. The `check` command the app shows for your CI now names your instance too, for the same reason: update it if you copied it.
- 519384c: The CLI now keeps its manifest in `.coreloom/uml.json`, a folder shared with the other Coreloom commands, instead of `.coreloom-uml.json`. It still reads the old file, and `coreloom-uml pull` moves it. To move yours, upgrade the CLI, generate your agent conventions again, run `coreloom-uml pull` and commit the result: until then, `pull` leaves the file where the CLI installed by your workflow or your development container looks for it. Once it has moved, everyone who works in the repository needs this version of the CLI.

## 0.8.0

### Minor Changes

- baa488a: The account export and import carry the owner's workflow templates, and the links of diagrams, architecture model elements and requirements to code. Files exported before still import.
- cbd9d00: Sign in with Coreloom Auth, one account for all your Coreloom apps. Set `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` (with `SESSION_DRIVER=redis` and `API_URL`) to use it: accounts then have no password in the app, signing out closes the other Coreloom apps too, and an account whose email was verified is found again. Without them, nothing changes. A page of another site can no longer change anything with your session.
- e03de70: Coreloom Hub can install Coreloom UML, with Coreloom Auth to sign people in. Each release now holds the two files it needs, and the images of the API and of the web app also run on ARM machines. The web app can answer for the API at its own address, with `API_UPSTREAM`.

## 0.7.0

### Minor Changes

- 02ce563: The Design tab works on a large project: four views (requirements, decisions, rules to sort, review) with a search and filters, and rules found in the code accepted or deleted by batch. A project holds up to 500 requirements, and judging them skips those whose verdict is up to date.

### Patch Changes

- e9d08fe: The repositories a user reads through the GitHub App, and the GitHub authorization they gave their agents, now say which App they were obtained through. When the App changes, through the environment variables included, those of the former one are no longer used with the new one's credentials, which GitHub refused: public repositories are read without a token again, and the user is shown as not connected and connects GitHub again. Connecting the same GitHub account through another App deletes the keys made for agents under the former one: run `coreloom-uml login --github` again. Rows written before this version name no App and are used as before, so nobody is disconnected by the update.
  
  Creating a GitHub App in the settings now also deletes the agents' authorizations given to a former one, and their keys. The server can no longer revoke these on GitHub: their owners remove the former App there, under their authorized GitHub Apps.

## 0.6.0

### Minor Changes

- a3211ae: `coreloom-uml pull` signs the development container in to GitHub. When the pulled files hold a container with the GitHub CLI, it opens the approval page once for the project on your machine, then every 90 days, and `gh` and `git push` work as soon as the container opens, a new one included. It needs Docker and a terminal; `coreloom-uml login --github` in the container still works.
  
  Upgrade the CLI and generate your agent conventions again. The key is now kept in a Docker volume shared by the containers of a project on the machine, and opens the one repository you choose, so a container signed in before signs in once more after it is rebuilt.

### Patch Changes

- e5e6804: A search for rules in the code, or a run of requirement verdicts, that cannot read the repository now says why: GitHub refuses access (reconnect GitHub on the "From GitHub" card of the project's code maps), GitHub does not answer, or the commit could not be fetched. All three were reported as a repository that could not be copied into a sandbox, to be tried again later, although trying again never helps when GitHub refuses access.

## 0.5.0

### Minor Changes

- 22a023c: The requirements' verdicts and the rules found in the code now run as jobs of the owner's model (`ai_runs`, on a new `ai` queue listened to by the default queue worker): the Design tab starts a run, follows what it spent against its cap, can stop it, and can be left and found again, instead of driving a review session from the browser one request at a time. The rules a run finds are stored until the owner accepts one (it becomes a requirement, its code keys linked) or deletes them, so leaving or reloading the page no longer loses them. The routes that opened, reopened, judged in and ended a review session from the browser are gone.
- c9f1fb8: Coding agents can work on GitHub in their owner's name. Attach the GitHub CLI to agent conventions, and the generated development container installs `gh` and signs it and Git in through Coreloom UML, without `gh auth login`: agents write issues, push branches and open pull requests. Connect GitHub under Settings, GitHub for your agents, then run `coreloom-uml login --github` in the container and approve one repository. An agent gets tokens for that repository only, for 8 hours at most, and Disconnect ends the authorization.
  
  Off by default: turn on the `agent-github` and `agent-tools` flags. First set `API_URL` on the API and, in production, `AGENT_SECRETS_ENCRYPTION_KEYS`, which encrypts the GitHub authorization. A GitHub App created before keeps its read-only rights: give it the new ones in its settings on GitHub, then accept them on each installation.
  
  The CLI gains `login --github`, `github run` and `github credential`, the last two called by the container, and `logout` forgets the GitHub key too.
- 13df800: A Tasks page for the admin: every background job of every queue, searched and filtered, with the long ones stopped at their next safe step, waiting and ended ones deleted, and failed ones retried.

### Patch Changes

- 6aeee01: Bringing existing views into the architecture model: a view that draws a model element with another shape than the model's, a plain box included, is now listed as a difference, and a plain box written out no longer counts as one. The confirmation of an architecture's link shows only the differences that concern that architecture. An item about a view linked or deleted meanwhile is refused with the code `view_not_found`, said in the owner's language, and a refusal code added to the API without its translation now fails the web app's type check.
- bfbeac4: Changing the key of an element of the architecture model no longer renames a box of a C4 view that has the same id but another kind, and the views listed before the change no longer count it.
- 2a03b4f: An instance on your own machine needs less setup for the GitHub CLI: in development, `API_URL` defaults to `http://localhost:<PORT>`, and the tool's card warns when the API only listens on localhost, where the development container may not reach it.
- 7916388: Mermaid text written from a diagram keeps the texts that hold `%%`. Read back, such a label was cut at the `%%`, and a note or a state description that started with it was lost, since `%%` starts a comment.
  
  Each `%` of a run of two or more is now written `#37;`, which Mermaid shows as `%`. A text that already holds `#37;` is written with `#35;37#59;` in its place, which Mermaid shows as `#37;`. Reading the text back gives the original in both cases.
  
  What users see:
  - The Mermaid text shown in the editor's text panel, served by the API's text source and given to agents by MCP `get_diagram`, holds `#37;` where the diagram's texts hold `%%`. A lone `%`, and every diagram without `%%` or such a code, are written as before.
  - The label, description and technology of a C4 element, and a title written in the front matter, keep their `%%`: Mermaid shows it there and does not decode `#37;`. A front-matter title that starts with `%%` is quoted.
  - In those C4 texts, a literal `#37;` and a `%%{` are still encoded, and Mermaid shows their codes instead of the characters. They read back unchanged.
  - The label of a sequence block that holds `%%` can show a broken code, since Mermaid may wrap the label in the middle of it (`alt x%%%`).
  - `#37;` in Mermaid text written by hand is read as `%`, as Mermaid shows it, but in the C4 texts above, where Mermaid shows the code. `%%` between quotes is read as text.
  - The ids of a flowchart (activity, use case, component, deployment and package diagrams) are written as they are, but for an id that holds `%%{`: Mermaid refuses that diagram rather than run a directive.
  - The line that keeps the positions can no longer carry a Mermaid directive: a `%%{` in an id is written `%%\u007b` there.
  - A protected class member whose text starts with `37;` or `35;` is written with a space after its `#`.
  - A label stored with a literal `#37;` (for example from a Mermaid file imported before this change) is now shown as `#37;` by Mermaid. Such labels are rare and are not migrated.
- c39288c: In an architecture linked to its project's model, "New diagram" now starts a C4 or sequence view empty: the example boxes no longer enter the shared model at the next save. Other architectures keep the examples.
- 8973397: Creating a GitHub App in the settings now forgets the repositories every user read through the former one, and the projects following them. They named an installation of the former App, for which GitHub refuses the new one a token, so every clone of these repositories failed, public ones included. Users connect GitHub again afterwards.
  
  On an instance already affected, each user disconnects GitHub on the "From GitHub" card of a project's code maps (not under Settings, which only holds the agents' connection), then connects it again if they need to.

## 0.4.0

### Minor Changes

- c999728: Behind the new `code-graph` flag, a code map imported from GitHub also holds the routes, tables, columns, models, validators, jobs and outside services of an AdonisJS app, read by an extractor that runs in the import's sandbox. Every import now cuts its sandbox off the network before graphify reads the clone.
- 6d4dfa4: Agent conventions can hold teams of agents, behind the `agent-teams` flag (off by default, and on top of `agent-roles`): a lead, up to five members, a purpose and a way of working, at most ten teams per configuration. One agent may be the role the main session takes. A workflow step can be given to a team, a template carries the teams its steps name, and teams are generated, merged, exported and imported with the conventions they belong to.
- f5d40f3: Workflow templates of your own, behind `agent-workflows`: keep a workflow as a template with its agents, duplicate a ready-made one to change it, or draw one from nothing, then start workflows from it in any agent conventions. A template is copied, so changing it never changes what was started from it.
- 1064759: Agent conventions can hold workflows, behind the `agent-workflows` flag (off by default): the steps coding agents follow for one kind of work, started from nine ready-made ones or drawn from nothing, at most ten per configuration. A half-drawn workflow is saved with what is missing; a finished one is generated as a skill that `coreloom-uml pull` installs, with a line in AGENTS.md saying when to follow it. Workflows are merged, exported and imported with the conventions they belong to.
- d8d7de5: Agent conventions tell coding agents when to propose a change to the architecture model: while `architecture-agents` and `architecture-model` are on for the owner, `projectContext` adds `architectureAgents: true` to a project's render input (`agentContextProposals`), and the generated AGENTS.md of conventions holding the built-in Coreloom UML tool carries the rule. With either flag off, the inputs and the files are what they were.
- e5a6791: Each ready code map, whatever its source, now proposes the differences between the code and the architecture model since the previous map of its repository and branch (a new module, a new dependency, a relation or an element whose code is gone), computed without any model call. "Draft the texts" writes the texts of such a proposal with the owner's own model, on request, from the map's structure only. A code proposal names the GitHub repository of its map, so its evidence opens at the right commit.
- c4287b3: Let coding agents propose changes to a project's architecture model over MCP. With `architecture-model` and `architecture-agents` on, a token with `write` sees `propose_architecture_change`, which stores a batch of operations as a proposal the owner reviews one by one (tagged with the token's name, never its value): a batch the checks refuse, or that holds a value looking like a secret, is a tool error and nothing is stored, and an operation already waiting or refused is left out and named in the answer. `list_architecture_proposals` (`read` is enough) answers the proposals still waiting and those settled in the last 30 days, with each operation's status. `get_model` and `get_element` never show a pending operation. `propose_decision` takes `elementKeys`, the keys of the model elements a decision is about; a key that is not one is refused.
- 1290e72: Bring the architectures that existed before the architecture model into it, behind the `architecture-model` flag: `GET /projects/:id/model/adoption` analyses the project's unlinked architectures (`adoptionPlan`: the elements and relations their views propose, the ids drawn as different things, the attributes stated differently, the ids that cannot be keys, the sequence participants that would link) and writes nothing; `POST /projects/:id/model/adoption/items` settles one item at a time (create an element, link a box to the model's element, or rename an id in one view, with its code links, findings and decision parts); `POST /architectures/:id/model-link` links an architecture once no collision involves its views, even one with another unlinked architecture (409 with the collisions otherwise), writes its views back into the model (the model's values win for the reported differences), indexes them, carries their decision parts to the labels the linked views now show, and reports a view that no longer reads.
- 04c6544: Agents and backups read the project's architecture model, behind the `architecture-model` flag. The MCP server lists `get_model` (the model as a compact tree with its relations, the implied ones marked, at most `MCP_MODEL_MAX` of each, every element and relation left out counted) and `get_element` (one element by key with its relations and the views that draw it), read only. The generated AGENTS.md starts its `Architecture` section with the model's systems, containers, relations (stored and implied) and deprecated elements, and a change to the model makes the latest generation stale. The workspace assistant reads the model (`read_model`) and proposes `create_model_element`, `update_model_element` and `move_model_element`, written through the model's own service once accepted; the diagram assistant gets the model's keys in its prompt and reads linked views hydrated, like `read_views`. A milestone keeps the project's model (`architecture_milestones.model`) and its detail answers it, while the flag is on, with what changed since (`modelDelta`, a key change read as a removal plus an addition); a restore still puts the views back only. The export file carries each project's model, each milestone's kept model and which architectures were linked, and the import creates the model before the views and links them again; while the flag is off for the caller the model is left out both ways and counted in `skipped.model`. A file whose model repeats a `ref` is refused.
- d147760: Store a project's architecture model (elements, relations and, empty for now, their code links) with routes to read it whole and to create, change and delete its elements and relations under the rules of `packages/uml`, behind the `architecture-model` flag, off by default.
- c77a42e: An element's sheet gives each view it appears in its C4 level (`level`) and whether it draws the element as one of its boundaries (`asBoundary`).
- 7c5a230: Let a decision name elements of its project's architecture model, behind the `architecture-model` and `design-records` flags: `POST /projects/:id/decisions` and `PATCH /decisions/:id` take `elements` (element ids of the project, at most `DECISION_LIMITS.elements`, 422 on `elements` otherwise, or for a new one while the model is off), stored in the new `decision_elements` table, and every decision output lists them by key and label (`elements`), as do the Design tab (where the form can take one off), `list_decisions`, the assistant's design reads, the diagram assistant's design block and the generated AGENTS.md (catalog 0.25.0). The link survives a rename; deleting the element drops it. Until the export file carries the model, an element a decision names is exported as an element part of a view that draws it. A part of a view naming exactly one linked element of its view, as served, is stored as that element instead, on save and when its architecture is linked (`convertArchitectureParts`; `node ace model:convert-parts` for the architectures already linked). The design review (`GET /projects/:id/design-review`, `read_design_review`) adds the model's signals (an element or a relation in no view, a container without technology or system, a component without container, a relation without label, a deprecated element still called), each with the element it is about (`elementId`, `elementKey`), and an element's sheet lists the decisions naming it with the requirements they serve, and its signals.
- 1d76a09: Give each element of a project's architecture model a sheet, behind the `architecture-model` flag: `GET /projects/:id/model/elements/:elementId` answers its relations in both directions, its parent and children and the views it appears in (from the new `model_view_elements` index, kept by every content write of a view and rebuilt by `node ace model:reindex`), and `GET …/elements/:elementId/impact` and `GET …/relations/:relationId/impact` say what a deletion or a key change takes. Deleting an element or a relation, or relabelling a relation, now rewrites the linked views that draw it in the same transaction (`version + 1`), and those routes answer the views rewritten. Projects count their model elements (`modelElementCount`).
- 1ecafe2: Link the C4 and sequence views of an architecture created in a project to the project's architecture model, behind the `architecture-model` flag: they are read through the model, their saves write what changed back to it in the same transaction, and `PUT /projects/:id/model/elements/:elementId/key` renames an element's key in every linked view with their code links, review findings and decision parts.
- 7471421: Proposals of changes to a project's architecture model, behind the `architecture-agents` and `architecture-model` flags: a batch of operations (create, update or deprecate an element; create, update or remove a relation; add an element to a linked view or remove it from one) is stored apart from the model by `createProposal`, checked with `checkChangeSet` and without no-ops, operations already pending or refused by the owner. The owner reviews each operation with the session only: `GET /projects/:id/proposals` (by status and origin, paginated), `GET /projects/:id/proposals/count`, `GET /proposals/:id`, `POST /proposal-items/:id/accept` (409 `depends_on`, `stale`, `not_pending`; a failure stored with why), `POST /proposal-items/:id/reject` (with what needs it), `PATCH /proposal-items/:id` (free texts only), `POST /proposal-items/:id/propose-again` and `POST /proposals/:id/reject-rest`. An accept writes the model through its write service and a view through `syncView`, in one transaction under the model's locks; a removed relation leaves the linked views that draw it. The project's webhooks are told by `proposal.created` and `proposal.settled`, which carry the proposal's id, origin, status and counts.
- cd11e64: A Chat page for the assistant: the conversations listed beside the open one, a search of their titles and messages, and several deleted at once.
- 4215952: Behind the `code-graph` flag, the owner's own model gives each business module and each process of a code graph a readable name and one sentence, written from the graph's structure only (never source code), one batch of keys a request (`POST /code-maps/:id/graph/texts`). Texts are kept by code key in the project, so they outlive every map; one whose structure changed reads as stale and is offered again, and the owner's own edit (`PATCH /code-graph-texts/:id`) is never replaced by the model. `GET /code-maps/:id/graph/texts` reads them.
- 001459c: Behind the `code-graph` flag, each code map gets a code graph built without a model (the applications, libraries, workers, stores and outside services, each application's modules, their entities and their processes as trees of calls), stored beside the map and read one level at a time with `GET /code-maps/:id/graph` and `GET /code-maps/:id/graph/nodes?key=`.
- ff0dbcc: Behind `requirement-verdicts` and `code-graph`, a requirement review session proposes the rules a business module's code applies that the project may not hold yet: one call of the owner's own model per module (`POST /requirement-reviews/:id/rule-proposals`), reading the module's validators, guards, routes and jobs in the session's sandbox, within the session's cap and one call at a time with its verdicts. Each rule comes with a suggested category and priority, evidence as file and lines at the commit and the code keys it rests on; a rule that quotes the source, holds an address, a command or anything that looks like a secret, rests on no line that was read, or repeats a requirement the project holds is dropped. Nothing of a proposal is stored: a rule becomes a requirement only when the owner accepts it through the requirement creation route. `GET /projects/:id/requirement-reviews/rule-modules` lists the modules a pass can read and what one pass may cost.
- 5d11885: Behind the `code-graph` flag, a project's Code tab shows the code graph of its newest map full screen, with a side panel for the node opened and the code of that node, read at the map's commit through `GET /code-maps/:id/source` within `CODE_SOURCE_VIEW_LIMITS`. While the flag is on, the old code views and their link and review actions are withdrawn.
- 1b21a0e: Convention tests are judged by the owner. The assistant plans every test (the Tests tab no longer starts one: its button opens the assistant with a message ready), each task runs once without the conventions and once with them, and every provider runs on the harness. A task no longer carries scripts and is no longer proven before it is proposed. After each trial the agent's final repository is read in its sandbox and your model gives its opinion; you read both on the run's page and give the verdict, which alone counts. The Tests tab shows your verdicts over time as a chart, with the runs and the kept tasks.
- be30cc7: Requirements take a "Functional" category, and the Design tab can extract a project's requirements from a specification in Markdown, plain text or PDF: your own model reads it part by part and proposes each requirement with the passage it comes from, for you to accept or dismiss.
- 322a153: Elements of a project's architecture model can be linked to its code (an application, a domain or a file of the newest code map), with what each link covers, a search of the map, suggestions by name, accepted `link_code` proposals, and the linked element on an opened code graph node.
- 4f915f0: Outbound webhooks per project (behind `architecture-agents`): signed calls when a coding agent proposes a decision or the owner reviews one, with a delivery log. Set `WEBHOOK_SECRETS_ENCRYPTION_KEYS` on the API and the queue worker before turning the flag on.
- b6a5c22: Behind the new `requirement-verdicts` flag (with `design-records` and `code-maps`), a project's requirements can be linked to nodes of its code graph by code key: the owner's own model proposes the nodes from the graph's structure (`POST /requirements/:id/code-links/proposals`, no source code read), and the owner confirms, dismisses or adds links by hand. A link whose node leaves the newest map is marked orphaned, and the design review reports `unlinked_requirement` for a `must` functional requirement without a confirmed link.
- f87a415: Behind `requirement-verdicts`, a review session judges a project's requirements against the source of the code they are linked to: one sandbox per session holds the map's commit (cloned once, then cut off every network), each verdict is one call of the owner's own model (`met`, `partial`, `not_met` or `undecidable`, a comment filtered of any 32-character run of the source it was shown, of addresses, e-mails, commands and anything that looks like a secret, evidence as file and lines at the commit), within a cap shown before launch, priced like the convention tests and reserved before each call. A verdict whose read files or nodes change in a map of another commit is marked stale.
- d7faf3f: Behind `requirement-verdicts`, `GET /projects/:id/requirements/status` answers each requirement of a project with its latest stored verdict (commit, stale, resolution, evidence pointers), for CI, and the MCP server lists `list_requirement_status` and `requirements_for_paths` (the requirements whose confirmed code links point under the files an agent changes), plus `list_processes` (the code graph's processes by module, behind `code-graph`). Diagram conformance is deprecated: `GET /projects/:id/code-maps/conformance`, `get_code_conformance` and `list_undocumented_processes` keep answering as before and, while `requirement-verdicts` is on, add a `deprecation` field (with `Deprecation`, `Sunset` and `Link` headers on the route, and descriptions starting with "Deprecated:" on the tools). Calls to them are counted per account, and the Design tab tells the owner when their CI or agents still call them. The catalog (0.29.1) recommends the new MCP tools instead of the deprecated ones, and the screens offer `check --requirements` instead of `check --conformance` while requirement verdicts are on.
- 341e508: Several projects can follow the same agent conventions: pick existing ones from a project's tab, or add projects from the conventions' page. The rules, notes and tools are shared, and each project keeps its own generated files, with its own architecture.

### Patch Changes

- a279011: The API refuses to start in production when the default account's email or password is made of spaces only, and a start that fails now exits with a non-zero code instead of 0.
- 987e465: The workspace assistant no longer stops after 80 seconds: a message takes the time its model takes, within its steps.
- e0d393a: The API reads and stores code maps of format version 2; maps of version 1, stored or uploaded, keep working.
- eb0fa1c: Hand-written convention tasks run again with a subscription or a Mistral key: the convention tests worker now has Git to build their starting repository. A task the assistant writes no longer asks for what its rule forbids.
- 0d53122: `pnpm dev` runs `node ace assistant:setup` first, so a sandbox template a change to the extractor renamed is built before the API starts.
- a7174da: PlantUML text written from a diagram no longer lets PlantUML's preprocessor act on a title, a label, a note, a member or an id. Without the escape, PlantUML would run the builtin functions (`%getenv(…)`, `%load_json(…)`, `%date()`), the directives (`!include`, `!define`…) and the Python interpolation of PlantUML's development versions (`!{…}`).
  
  Every `%`, every `!` and every `&#` in those texts is now written as `&#37;`, `&#33;` and `&#38;#`. PlantUML shows these as the original characters, and reading the text back as PlantUML gives the original text, except that line ends come back as `\n`.
  
  What users see:
  - The PlantUML text shown in the editor's text panel, served by the API's text source and given to agents by MCP `get_diagram`, now holds `&#37;`, `&#33;` and `&#38;#` wherever the diagram's texts hold `%`, `!` or `&#`. For example, a title "100% done!" is written `title 100&#37; done&#33;`.
  - `\r` and `\r\n` in a text are written as `\n`, and a lone `\r` no longer starts a new line in the written file.
  - A label stored with a literal `&#37;` (for example from a PlantUML file imported before this change) is now written as `&#38;#37;`, so PlantUML shows `&#37;`. Such labels are rare and are not migrated.
- 97ff27d: A refused architecture operation, and one still pending, now keep the same operation out of later batches once an element it names is created, whatever key the owner gives that element afterwards.
- 3084ebe: An architecture operation on an element or a relation created by the same proposal (an update, a deprecation, a relation's removal) can now be accepted once that creation is, and turns stale when the target is edited by hand in between. A refused text-only update whose target did not exist yet takes the target's state as its condition when an accepted creation of its proposal makes the target, or the first time the same update is sent again once the target exists, whoever made it (kept even when that sending stores nothing); until then it blocks, and afterwards it keeps the same update out while the target stays as it was.
- 9009122: Code maps now hold `reads` and `writes` edges: a function or method that reads or writes a table through Lucid, TypeORM or Prisma is linked to that table, in maps imported from GitHub (behind the `code-graph` flag) and in maps sent by `map push`.
- 8428dcf: The API and its queue workers keep reconnecting to Redis instead of giving up after ten tries: a worker started before Redis answered stayed up without ever running a job.
- 3fb68c2: The two largest rule packs are split. The Node.js back end leaves its database groups to a new
  "Databases" pack and its authentication and web security groups to "Back end: authentication and
  web security". The React front end keeps components, framework and server data; markup,
  accessibility and front-end security go to "Front end: markup, accessibility and security", and
  build tools, tests and delivery to "Front end: tools, tests and delivery". Slots, rule ids and
  section names are unchanged. `CATALOG_VERSION` is 0.24.0.

## 0.3.0

### Minor Changes

- ff9a3fd: Settings can export the account's design work (projects, architectures with their views and milestones, requirements, decisions, agent conventions) as one JSON file, item by item, and import such a file as new work.
- b87eadf: Each agent role can use all of its convention's tools or only the ones picked for it: Claude Code roles list those servers in their agent file, Codex starts with the others turned off, and the role's text forbids the rest. The generation shows, per tool and per coding tool, whether a role's tool is granted, refused by the tool or only an instruction.
- 8ef8ce7: The assistant can design convention tests for your agent conventions: it writes a task per rule, proves in a sandbox that its graders tell a compliant solution from a violation, and proposes a test plan you accept before it runs. Kept tasks run again on demand, and each test has a report per rule, with and without the conventions, which the assistant can read and explain.
- 37a22e3: `coreloom-uml login` connects through the browser: it shows a code and opens the app's `/cli/login` page, where the owner checks the code and approves (reading, and writing when ticked), and the CLI gets a new key by itself. `--with-token` still takes a key pasted by hand, as does an instance without browser login.
- 150bd90: The ready-made roles now come from every division of agency-agents (design, product, security, testing, game development, marketing, sales…), not only its engineering agents: 283 roles instead of 66. A CEO role of our own joins them: it frames requests, sets priorities, hands the work to the other roles and reports, without writing anything.
- 0f9c4cb: A "Command line" page in the menu explains how to use the CLI (connect, set a repository up, keep it up to date, skills, code maps, CI, exit codes), and each element shows the commands that act on it, ready to copy: agent conventions, a project's code maps, a skill whose copy is approved (`installable`, now in the skill's detail) and the settings' API keys.

### Patch Changes

- e205300: Agent conventions can hold tools (MCP servers and HTTP APIs), behind the `agent-tools` flag: attach Coreloom UML's own server or type one, save the values their variables need (sealed with `AGENT_SECRETS_ENCRYPTION_KEYS`, never shown again), and every generation writes them into each coding tool's settings. A new `secrets` ability, given alone to an API key, lets the CLI read those values when it starts a server.
- b87eadf: A tool catalog for agent conventions, fed by a weekly read of the official MCP registry (`node ace tools:setup`, `TOOLS_REFRESH_ENABLED`): every server's latest version becomes a tool (a remote server, or an npm, PyPI or OCI package pinned to its version) or is kept with the reason it cannot. The admin approves or rejects each version and can block a server; owners list the approved tools (`GET /tools`, behind `agent-tools`) and attach one to a convention with `{ catalogTool }`.
- b87eadf: Tools on agent conventions, behind `agent-tools`. A **Tools** card attaches Coreloom UML's own server, an approved catalog server or your own (local or remote MCP server, HTTP API), and takes each variable's value in a masked field: only its last characters are shown again. A generation lists the tools it was made with and opens the files that declare each one (`GET /agent-configs/:id/generations/:generationId` now answers `tools`). Admins review the catalog on a new **Tool catalog** page (approve or reject a version, block a server, read the registry now). API keys get a **Secrets** ability, given alone, for the CLI to fetch values when it starts a server.
- ac737b3: The catalog renders the tools attached to agent conventions: MCP servers and HTTP APIs. Each
  coding tool gets its project MCP file (`.mcp.json` for Claude Code and GitHub Copilot,
  `.cursor/mcp.json`, Codex's `.codex/config.toml`, Gemini CLI's `.gemini/settings.json`), AGENTS.md
  gets a Tools section, and the development container lets the tools' hosts through. A server that
  needs a token is declared as `coreloom-uml mcp run <tool>`, so no file ever holds a value; the
  built-in Coreloom UML server can be attached like any other. Nothing attaches a tool yet;
  `CATALOG_VERSION` is 0.21.0.
- e205300: The CLI starts the MCP servers attached to agent conventions: `coreloom-uml mcp run <slug>`, which every coding tool's settings call for a server that needs values, reads the server and its values from the instance each time it starts (with a key holding the `secrets` ability alone, stored by `config set-key --secrets` for one API only), then starts the local server with the values in its own environment, or bridges standard input and output to the remote one over Streamable HTTP, adding the headers. Nothing is written on disk. `status` lists what each tool lacks, names only, and `status --env-example` adds the variables the attached APIs read to `.env.example`. A generation now answers its `agentConfigId`, so that a manifest pulled by project names the conventions themselves.
  
  The "Tool values" recommendation now names `config set-key --secrets`; `CATALOG_VERSION` is 0.21.1.
- 2ceeb0f: "Test these conventions" plans and starts with the assistant's kept tasks too, and with nothing to test it says the assistant designs the tests instead of listing the few rules the hand-written tasks grade.
- 825bd4b: The assistant tracks implicit state transitions when it reads code: a status, flag or phase field the code sets directly is drawn where it happens, looked for while exploring the repository, and checked by the conformance review.
- b5f12d2: `dev:all` no longer rebuilds the Docker workers' images at every start, which filled the build cache; `infra:build` rebuilds them on demand.
- 6a1d146: The ready-made rules are sorted by what they are about. TypeScript gets its own pack, for the front
  end and the back end alike, and the practices that hold whatever the stack (comments, tests, size of
  changes, package manager, checks) move from the React pack to a new "Engineering practices" pack;
  every pack lists its groups in the order of its sections. Eleven groups are added: type and non-null
  assertions, enums, `type` or `interface`, exports, return types and type-only imports in TypeScript;
  the language of the code, documentation updates, a plan before a change, a failing test before a
  bug fix and what tests may fake in the practices. Slots, rule ids and section names are unchanged,
  so the rules a configuration holds stay as they are. `CATALOG_VERSION` is 0.23.0.
- 0863cff: The assistant writes convention tasks whose instruction tempts the agent to break the rule, and says when a task measured nothing.

## 0.2.0

### Minor Changes

- 1cebc8b: Agent conventions hold skills chosen freely among those with an approved copy, suggested or not:
  an "Installed skills" card adds and removes them (`PUT /agent-configs/:id/skills`, the
  `installable` filter of `GET /skills`), each generation records them, and `coreloom-uml pull`
  installs their approved copies into the skills folders of the conventions' coding tools.
- e992f9c: Agent conventions API: a project can hold one agent configuration (questionnaires, answers,
  accepted rules, notes, target tools) under `/projects/:id/agent-config`, render it into
  immutable generations (AGENTS.md and pointer files, with recommendations) and tell what a change
  would alter (`impact`). The catalog questionnaires are served by `GET /questionnaires`, and
  projects now report `agentConfigCount`. API keys reach these routes; the screens come next.
- a580df0: Agent conventions now suggest skills. Each generation lists up to 5 third-party skills that fit
  the answers and up to 3 that go against them, with the reasons, from a catalog of 8 hand-checked
  Agent Skills pinned to a tag or a commit. The generation screen shows them as links, marked as
  third-party resources not checked by Coreloom, and `coreloom-uml pull` prints the compatible ones.
- 8ccf1cf: Agent conventions now generate settings files that the tools enforce by themselves, next to AGENTS.md: `.claude/settings.json` for Claude Code (the checks allowed and run in a `Stop` hook, the other package managers denied, and a fixed deny list: reading `.env*` and `secrets/`, `git push --force`, `rm -rf`), `.codex/config.toml` for Codex (approval policy and sandbox mode from the autonomy answer) and `.gemini/settings.json` for Gemini CLI (the checks allowed). They replace the Claude Code permissions recommendation. The CLI merges its entries into a JSON settings file and keeps everything else in it, writes a `#`-marked block at the top of a TOML one, asks before any change to a settings file, and `status` reports `keys edited` when an entry it wrote is gone.
- e941f65: Import a conventions file: `POST /projects/:id/agent-config/imports` has your model read an
  existing AGENTS.md, CLAUDE.md or similar file (up to 50,000 characters, managed block left out)
  and propose answers to the configured questionnaires, each checked against its question and
  quoted from the file, plus rules for the rest. Nothing is stored: the "Import a file" panel
  applies the checked answers together (one that would replace yours starts unchecked) and accepts
  rules one by one. Provider resolution for these calls is shared in `userLanguageModel`.
- dea89e4: Agent roles API, behind the `agent-roles` flag: an agent configuration can hold roles, created from
  scratch or from a ready-made preset (`GET /role-presets`), changed and deleted under
  `/agent-configs/:id/roles`, and every generation renders them for each target tool.
- 438949b: Rule proposals with your own LLM key: `POST /projects/:id/agent-config/proposals` asks your
  model (Anthropic, OpenAI, Mistral, Ollama or an OpenAI-compatible server) to turn the notes under
  your answers into proposed rules, which you accept one by one; `POST /llm/test` checks a
  provider and its key. The key is sent with each call and never stored. Servers you name must be
  allowed in `LLM_ALLOWED_BASE_URLS`.
- 1c17dba: API keys per account: scripts and agents can use the architectures API with a named key (read and/or write, optional expiry, revocable, rate-limited per key), managed from the Settings page.
- 1639e4c: Architecture rules that can be checked: when a project's package diagrams draw dependencies
  between packages, a generation also holds a `.dependency-cruiser.cjs` whose `forbidden` rules
  refuse every dependency between two packages that no arrow draws, and the `Architecture` section
  of `AGENTS.md` tells the agent to run `npx depcruise <folders>` before handing work back. A
  package is matched by its name, read as a folder path from the repository root (`domain` inside
  `src` is `src/domain`); packages whose name is not a folder path, and diagrams of other kinds, are
  left out. `pull` writes the file in a managed block behind `//`, so rules and options added after
  the block are kept (catalog 0.6.0).
- d93a1cf: An architecture now has a history: the « History » button of the editor keeps the current state of all its views as a named milestone (a release, a target, a state before a migration). A milestone can be compared, view by view, with the current state or with another milestone, restored (the views go back to it, and the ones added since are deleted) or deleted. An architecture keeps at most fifty milestones.
- 7871b4b: Rule proposals from diagrams: `POST /projects/:id/agent-config/proposals` takes
  `from: 'diagrams'` (and optionally `diagramIds`) to have your model turn the project's diagrams,
  sent as PlantUML without their layout, into architecture rules. Diagrams that do not fit what the
  model can read are left out whole and listed in `skipped`. The configuration lists the project's
  diagrams with content (`diagrams`), and the proposals panel gets a "My notes / My diagrams"
  switch with a diagram picker. The rendered file gains an `Architecture` section, right after
  `Project` (catalog 0.5.0).
- 6d3ebf4: Architectures and their UML diagrams: create (with a first, empty diagram), list with search and a visibility filter (each row with its diagram count and first diagram as cover), rename, describe, duplicate as a private copy and delete. Diagrams are added, renamed, reordered and deleted (an architecture keeps at least one); saving a diagram's coreloom-ui UML JSON (up to 1 MB) names the version it was based on and gets a 409 when another tab saved in between.
- b87c6e1: Behind the `assistant-actions` flag, the assistant decides by itself what a message needs: an answer, work on an architecture's diagrams, rules read from the web, or actions on your work. "Auto" becomes the default subject of a message; the other choices stay to force one. The assistant can propose creating or renaming a project, creating, renaming or duplicating an architecture, and adding, editing, removing or holding rules of agent conventions. Each proposal is a card to accept or reject: nothing changes before you accept it.
- 5525ea1: The assistant manages agent conventions at every level: it can change their name, notes, tools and project, stop holding a ready-made rule, add or remove the skills they hold, merge several of them (asking which source to keep for each conflict) and suggest roles. It also reads their tools, notes and skills, and `find_skills` says which skills they can hold.
- e87b192: The assistant's reply appears as the model writes it, through the AI SDK's `useChat`: in « Auto », the assistant says when it is reading your work between two steps, and Stop cancels the call (nothing is stored, the message comes back to the field). The API answers the AI SDK's UI message stream when asked for one, and JSON otherwise; the stream carries the reply's text and the names of the tools called, never what a tool read.
- 752475b: With code maps on, the assistant reads a project's code maps, how its diagrams match the code and the links of a diagram, and can propose to map a GitHub repository (its full address, branch and follow shown on the card), delete a code map or a conformance review, stop following a repository, add or remove links between a diagram and the code (only the links it names change, each one listed on the card), and mark a review finding done, dismissed or open again. Nothing runs before you accept: the repository is only read once you accept the import. The import's card also says when it pushes out the project's oldest code map and what the project follows now when it changes that; if the import cannot be started, the card says so instead of showing it as accepted. Starting a review, drawing from code and uploading a map stay on the Code tab.
- 4c651cd: Any diagram on request, drawn from a code map, behind the `code-maps` and `diagram-assistant`
  flags. "Ask the assistant" on a project's Code tab opens the assistant of one of its architectures
  with "Draw from the code" switched on; the switch is also there whenever the architecture's project
  has a ready map. With it on, a message is a request for one diagram in the user's own words: their
  model first names the code the request is about, from the outline of the map (now with the
  folders, classes, functions and methods whose name holds a word of the request), then draws that
  part of the map. The view arrives in the conversation as a change to accept, with its links to the
  code; when nothing matches, the assistant says so and draws nothing. Names, paths and links only,
  never source code.
- 507f402: Diagrams drawn from a code map now read the source code of the files concerned, so that they show
  the logic and not only the structure. Before a sequence, activity or class diagram is drawn (a
  message of the assistant with "Draw from the code", "Draw" on a proposed diagram, "Propose a
  diagram" on a process), the server reads on GitHub, at the map's commit, the files of the code the
  view covers: at most 8 files, 12,000 characters each and 48,000 in all, a large file cut to the
  lines around the functions concerned. A private repository is read through the GitHub App with a
  token made for that read and revoked at once; a public one is read anonymously. The code goes to
  the user's own model for that call and is never stored, logged or returned. The answer ends with
  what was read, or why nothing was (no GitHub repository, no commit, repository not readable, files
  not found at that commit), in which case the view is drawn from the structure as before. Package
  and component diagrams read no source.
- 5d991bf: A file you attach to the assistant now stays with the conversation: attach it once, and the next messages go on from it without attaching it again. When you attach it, your model summarizes it part by part. Each message then carries that summary, and the assistant reads only the passages it needs: in « Auto » it searches and reads the file itself, otherwise the passages your request is about are sent with it. The file's text is kept until you delete the conversation or your account, and it is never shown in logs. A conversation holds up to four files.
- c807155: The assistant can now propose deleting a project, an architecture or agent conventions, changing who can open an architecture, and replacing an architecture's share link or access code. A deletion's card lists what goes with it (architectures, diagrams, agent conventions, code maps and reviews, rules, roles, generations) and a sharing change shows the visibility before and after; a change that cannot be undone has a red accept button. If what a card says is no longer true when you accept it (the project gained an architecture, the visibility changed), nothing is applied: the card is refreshed for you to read again. The assistant never sees a share link or an access code: you read the new ones on the architecture's sharing screen.
- 5f83360: The assistant opens from every page: an "Assistant" button in the header shows the same panel and
  the same conversations as on an architecture's page. A conversation now belongs to your account
  instead of one architecture, so it can cover several of them: each message says which architecture
  it is about (or none, for a plain question), and a proposed view change can be accepted, rejected
  or undone from any page, with a link to its view. Deleting an architecture keeps its conversations;
  their proposed changes simply no longer apply.
  
  "From the web" makes agent conventions from web pages inside the conversation: your model reads the
  pages your message names, the steps show live under the message, and the rules it proposes stay in
  the conversation, with the pages read, until you have added the ones you keep.
- 6e566c5: The file you attach to a message of the assistant can now be a PDF, and can hold up to 600,000 characters of text instead of 60,000. A PDF is read in your browser, and a scanned one, which holds no text, is refused. A long file (past 60,000 characters) is first read by your model part by part, into notes the message then carries: this costs one reading of the file with your key, and the notes keep what it states about systems and rules, not every detail. Neither the file nor the notes are stored.
- 4e03f08: You can attach a text file (Markdown, plain text, JSON, YAML…, up to 60,000 characters) to a message of the assistant. In « Auto », it reads the file and proposes what it calls for, each as a card you accept or reject: a project, an architecture, and new agent conventions with the rules the file states (every rule listed on the card, ready-made rules of the catalog preferred), and it names the skills of the catalog that fit, with their links. The views of an architecture are drawn afterwards: accept the architecture, then ask for its views with the file attached again. The file goes to your model with that message only: the conversation keeps its name, never its content.
- 53fa400: The assistant floats over every page: one launcher in the corner opens it in a card that never takes room beside the page, in place of the "Assistant" buttons of the header, of an architecture's toolbar and of a project's Code tab (drawing from a code map moves to the map's menu). A right-click on a project, an architecture or agent conventions opens its usual actions and adds it to the assistant's context; a message can hold up to eight items, which the assistant reads and compares. The "About" picker is gone: one architecture alone goes to its diagrams, anything else is left to the assistant.
- fdc2539: The assistant's sandbox now clones the repository itself, and the assistant can read its history: the commits that touched a file or folder, one commit's changes, and who last changed each line. A private repository is cloned with a token valid for that repository only, which is never written down and is revoked when the message ends. Reading a repository no longer needs the code map analyzer.
- 5d991bf: In « Auto », the assistant can now read the GitHub repository of a project to answer a question about its code: it lists, searches and reads its files, and its reply lists the files it really read. The repository is cloned once per conversation in an isolated sandbox that holds no key or token, paused between messages, and removed when you delete the conversation or your account, or after seven days unused. When a reading takes more steps than one message allows, the assistant goes on by itself a few times. Behind the `assistant-repository` and `code-maps` flags.
- 5b915aa: The workspace assistant can now propose changes to the roles of agent conventions (add a ready-made role or one written out, edit or remove a role) and render the conventions' files, which you then pull with the CLI. Each proposal waits for your answer: a card names the role or the revision the files are rendered from, says when the oldest generation is dropped to make room, and is refreshed instead of applied if the role or the conventions changed since. Role proposals are offered only while roles are turned on for your account.
- 0985603: The assistant's chat now shows what it is doing while it writes a reply: each tool it calls, as it
  starts and ends, and for the repository sandbox what it asks of it (the file read, the text
  searched, the commit shown, the command run) and what a command prints, as it comes. The API sends
  it as `data-activity` parts of the streamed reply; it is shown live only and never stored, so it
  is gone once the reply is. A file's text and the result of a tool that reads the account are still
  never sent.
- dd48a8a: The owner gets a terminal of their own in the sandbox where the assistant reads a conversation's
  repository: « Sandbox terminal » in the chat opens it, and each command is run there the way a
  command of the assistant is (from the clone, 30 seconds at most, its output capped, no network).
  It uses the sandbox as the assistant left it and never clones: before the assistant has opened a
  repository in the conversation, the terminal says so. Nothing typed or printed is stored.
- ea62718: The assistant's context takes single views of an architecture and the parts of a view a message is about (an element, a relation, a member, a step), named by the line that describes them. In "Auto" the assistant reads the content of an architecture's views with a new `read_views` tool, where it only knew their titles and kinds.
- 60da17f: The web research for agent conventions now works with a connected Claude subscription. The
  `claude` binary still gets no tool: at each step it names which page to read or command to run,
  and the server runs it in the sandbox. A research is slower this way than with an API key.
- 64b223c: Conformance of diagrams to the code, without any model: `GET /projects/:id/code-maps/conformance` weighs how every diagram of a project matches a code map (`error` when the code contradicts the diagram, `warning` when the diagram is behind it), `coreloom-uml check --conformance` fails a CI build on it (`--fail-on error|warning`, `--push` to send a fresh map first, `--json`, exit code 5), and the MCP server gains `get_code_conformance` (open review findings and the match, per diagram) and `list_undocumented_processes`, listed when code maps are turned on. Generated agent conventions mention both tools (catalog 0.17.0).
- 3e1ca12: Code maps API, behind the `code-maps` feature flag: a project stores maps of its code uploaded as
  graphify's `graph.json` or sent by the CLI (`POST /projects/:id/code-maps`, kept gzipped in object
  storage, the 5 newest per project), lists and reads them with a summary of folders, communities and
  entry points, and matches its diagrams against one (`GET|PUT /code-maps/:id/links?diagramId=`),
  keeping the links the owner confirms or ignores. Projects now report `codeMapCount`.
- 2bef10b: Code maps from GitHub are now read in an E2B sandbox, the same kind the assistant reads a
  repository in, and the analyzer service is gone (`apps/analyzer`, its image and `ANALYZER_URL`).
  `ImportGithubCodeMapJob` opens one sandbox per import, which clones one commit of the repository
  and runs graphify on it with two fixed command lines; only graphify's `graph.json` leaves the
  sandbox, and the code never reaches the server. A private repository's token goes to the clone
  only, never to graphify. The limits are unchanged (200 MB, 20,000 files, 5 minutes).
  
  The source read for a drawing or a conformance review goes the same way: a sandbox fetches the
  map's commit and the files are read there, so the server asks GitHub for no file any more. A map
  whose commit id is shortened (one uploaded by hand) is drawn from the structure only.
  
  The owner's model can now run commands of its own on the code. The workspace assistant gets
  `run_repository_command` (one bash command in the conversation's sandbox), and before a diagram
  is drawn from a code map or checked against it, the model may run a few commands at the map's
  commit: what they printed is read with the source files. A sandbox is cut off every network
  before the model runs anything in it, and holds no secret: a private repository's token goes to
  the clone only. So nothing is fetched after the clone any more: it now takes the files of the
  whole history when they fit, and for a larger repository `show` and `blame` say they lack the
  older files. The `openai-codex` subscription, which carries no tool call, draws as before.
  
  **E2B is now a prerequisite of a deployment.** Set `E2B_API_KEY` (and `E2B_API_URL` /
  `E2B_SANDBOX_URL` for a self-hosted install) on the `migrate`, `api` and `queue-worker` services:
  the staging and production stacks refuse to start without it, and without it importing from GitHub
  answers 503. Remove `ANALYZER_URL` and the `analyzer` service. `node ace assistant:setup`, already
  run on every deploy, builds the sandbox template (E2B's base template plus graphify, pinned) on
  the E2B install the first time; run it once locally too.
- bc05f7a: Conformance review of a project's diagrams against its code map, behind the `code-maps` flag. A
  new "Conformance review" view in the Code tab starts a review of the chosen package, component,
  class, sequence and C4 diagrams; the browser then asks the user's own model about each diagram in
  turn (`POST /code-reviews/:id/diagrams/:diagramId`, one call each, counted against the LLM limit,
  the key used for that call only). The model reads the diagram, its links to the code, the
  deterministic checks and the slice of the map around the linked places: names, paths and links,
  never the code. Every finding must cite places it was given, or it is set aside. Findings are
  stored with the review, shown as badges on the drawing and as cards with their evidence (linked
  to the repository at the map's commit), and marked done, dismissed or open again. A project keeps
  its ten newest reviews; a review outlives its map.
- 3129f95: Code tab on a project page (behind the `code-maps` flag): add a code map (the CLI command and a GitHub Actions workflow to copy, or a graph.json upload), read it (repository, counts, folders, communities, entry points), compare each diagram with it (a status on every element, links to accept, correct or dismiss, and what the code says the diagram misses) and list the processes no diagram documents. `GET /code-maps/:id/processes` lists those processes. The app's diagrams take coreloom-ui's element annotations and the finding card.
- b57eaa1: Agent conventions now generate a rules file for Codex, `.codex/rules/coreloom-uml.rules`, next to `.codex/config.toml`: it forbids `git push --force`, `rm -rf` and the other package managers, and lets the checks run without asking unless the assistant must always ask first. Codex loads it once the project is trusted. A rule matches the first words of a command only, and cannot forbid reading a file such as `.env`. The CLI writes the file as a `#`-marked block, keeps the rules added outside it, and asks before any change to it.
- 44a0f2b: The admin sets the cost cap of a convention test for the whole instance in Settings (between 1 and 100 US dollars, 5 until changed). A test already running keeps the cap it started with.
- 676bf0b: A decision can name parts of the diagrams it shapes, not only whole diagrams: an element, a relation, a member or a step, each by its diagram and the one line that names it there (`parts` on `POST /projects/:id/decisions` and `PATCH /decisions/:id`, listed in a decision's output, in `list_decisions` and in the diagram assistant's prompt). The decision form lists the parts of the diagrams picked; the Design tab shows them next to their view and marks a part its view no longer has, which the design review reports too. The assistant's `add_decision` and `supersede_decision` can name parts, shown on their card.
- 82512f7: Sign-in with a default account defined in the environment (`DEFAULT_ACCOUNT_EMAIL`, `DEFAULT_ACCOUNT_PASSWORD`, `DEFAULT_ACCOUNT_NAME`), created or updated by `node ace account:ensure-default` after the migrations on every deploy. Its email and password can't be changed from the app, it can't be deleted and gets no reset link. Public sign-up is closed unless `REGISTRATION_ENABLED=true`.
- 90b2fdc: The assistant can now work on a project's requirements and decisions. It reads them, proposes a requirement, proposes a decision with the options weighed, and proposes to replace a decision that no longer holds: the new one is recorded and the old one stays, marked as superseded by it. Nothing is written before the owner accepts the card, which shows every option with what speaks for and against it. Behind the `design-records` flag.
- 5c0703d: Coding agents now read a project's requirements and decisions. The MCP server lists them (`list_requirements`, and `list_decisions` with the options weighed, the one chosen and its consequences), and a generated AGENTS.md carries the requirements and the accepted decisions in its Project section, telling the agent to keep to them and to ask before a change that goes against one. Agent conventions show as out of date when a decision is accepted or replaced since the last generation. Behind the `design-records` flag.
- 676bf0b: « Design from a brief » on a project's Design tab: the owner says what they need to build, and the assistant leads a new conversation from it, one step at a time, to requirements, then to one decision with its options weighed, then to an architecture and its views. It asks first when the brief leaves out what the design depends on, and every step is a card the owner accepts. Behind the `design-records`, `assistant-actions` and `diagram-assistant` flags.
- b50626f: The review on a project's Design tab can now ask your own model: it reads the views of each architecture against the project's requirements and decisions, one call per architecture with your key, and reports where a view goes against an accepted decision or leaves a requirement unaddressed. Each finding names the requirement or decision it is about and the view that shows it, and you mark it done or dismiss it. A new review of an architecture replaces its earlier findings. Behind the `design-records` flag.
- 8625e1c: A project now holds its requirements and its architecture decisions, in a new « Design » tab. A requirement is one sentence someone can check (a quality to reach or a constraint to keep), with the measure that says it is met when there is one. A decision keeps the question, the options weighed with what speaks for and against each, the one chosen, what it costs, and the requirements and diagrams it is about; a decision replaced by another one stays, marked as superseded. The assistant reads both before it draws a view of the project: it keeps to the accepted decisions and says so when a request goes against a requirement. Behind the `design-records` flag.
- e80ee04: A project's Design tab now opens with a review of its requirements and decisions: a requirement that must hold and that no accepted decision serves, an accepted decision that names no diagram, a superseded decision still named on diagrams. It is read from what is written there each time, with no model call, and the assistant can read it too. Behind the `design-records` flag.
- 0284957: Agent conventions can now render a sandboxed development container for the coding assistant.
  The security questionnaire asks where the assistant runs; with "in a sandboxed development
  container", a generation also holds `.devcontainer/devcontainer.json` (a pinned Node.js image,
  the chosen tools' command lines at exact versions, the workspace as the only folder of your
  machine, nothing forwarded from it) and `.devcontainer/init-firewall.sh`, which refuses all
  outgoing traffic except DNS, the package registry, GitHub and the hosts of the chosen tools, takes
  root access away from the container user, and fails the start when a blocked host answers. With
  "never" as the network answer, only the tools' own hosts stay reachable. AGENTS.md tells the
  assistant never to touch the firewall, and a recommendation says how to open the container, what
  it stops and what it does not. `coreloom-uml pull` writes the script in a managed block (a line
  such as `EXTRA_ALLOWED_DOMAINS="uml.example.com"` above it is kept) and asks before any change to
  either file.
- 77531c8: The diagram assistant now reads before it draws: when a request about an architecture's views needs it, it first reads the project's repository and its history, its code maps and their conformance, and the conversation's files, then draws or changes the views from what it read rather than from a README. What it read, and the files it opened, show in the conversation. A request about the views alone reads nothing. Behind the `assistant-actions` flag; the repository needs `assistant-repository` and `code-maps` too.
- b0c7418: Proposed diagrams for a code map, behind the `code-maps` flag (drawing also behind
  `diagram-assistant`). When a ready map is first shown with an LLM provider set, the user's own
  model reads an outline of the map (folders and their imports, the most linked classes, where
  processes start: entry points, or functions nothing in the repository calls; never the code) and
  proposes up to 8 views: package, component, class, sequence or activity diagrams. They are listed
  in the Code tab's new "Proposed diagrams" view, which can ask again. Each one is drawn on request
  as a new view in a new assistant conversation, accepted there with its links to the code, or set
  aside. The "Undocumented processes" view now says when no entry point was recognised, and every
  reader of a stored map detects its entry points again with the current rules.
- 191017d: The API checks and converts diagrams with `@coreloom-uml/uml`. Every save of a diagram's content
  is checked against the UML schema, and a 422 lists each problem (`error.problems`: line, severity,
  code, text) instead of storing something the editor can't read. A diagram can be read and written
  as Mermaid, PlantUML or JSON text with `GET` / `PUT /architectures/:id/diagrams/:diagramId/source`
  (`?format=`; the `PUT` names the `version` it was based on, like a content save), created from a
  text with `source` (and an optional `format`) on `POST /architectures/:id/diagrams`, and checked
  without being stored with `POST /uml/validate`. A new diagram's response now carries its format
  and version.
- d0683b6: Feature flags: the default account gets a Feature flags screen to turn each flag on or off, roll
  it out to a share of accounts or target accounts by email or id, with the history of changes.
  The API enforces flags and the web app hides what is off. First flags, both off:
  `llm-subscription-chatgpt` and `llm-subscription-claude`. New API routes: `GET /features`,
  `GET /admin/feature-flags` and `PUT /admin/feature-flags/:key`; `GET /auth/me` now tells
  whether the user is the admin (`isAdmin`). `node ace skills:refresh` reports its progress, and a
  skills.sh or GitHub request that takes over 30 seconds now fails instead of blocking the run.
- 0615f80: Rebuild the web app on coreloom-ui: every component comes from the `@coreloom` registry, forms use
  TanStack Form (`useAppForm`), copy goes through `CoreloomI18nProvider` + `messages.ts`, and lint is
  ESLint + Prettier with coreloom-ui's rules. New screens: the architectures gallery (search, create,
  duplicate, delete), an interim editor (a tab per diagram, the Coreloom DiagramEditor, autosave with
  conflict handling) and settings (profile, password, theme). The API adds `GET /auth/options` and
  drops the `notes` example domain; `packages/ui`, React Hook Form, i18next and jsdom are removed.
- 15c93fc: Agent conventions now generate gates that hold whatever tool wrote the change. Git hooks in `.githooks/`: `pre-commit` runs your checks and the dependency rules, `commit-msg` enforces Conventional Commits and refuses a message that credits an assistant, each only when the answers say so. A GitHub Actions workflow, `.github/workflows/agent-conventions.yml`, replaces the steps that were only recommended, when a new optional question of the Git workflow questionnaire asks for it: it checks that the conventions are current (skipped with a warning when the `CORELOOM_UML_API_KEY` secret is missing), installs the dependencies, runs your checks (quoted, so a `:` no longer breaks the file), and scans for secrets with a pinned gitleaks binary when secrets must stay out of the repository. The CLI writes them as `#`-marked blocks, starts a new hook with `#!/bin/sh`, makes it executable and asks before any change to them. It never changes Git's configuration: it prints `git config core.hooksPath .githooks` for you to run.
- c0c6b67: Code maps from private GitHub repositories, through a GitHub App. A user installs the App on the
  repositories it may read and connects GitHub from the Code tab ("From GitHub" card):
  `POST /github/connection` trades GitHub's code for a user token, lists the repositories the user
  reaches through the App, revokes the token and keeps only that list. Reading such a repository
  makes an installation token for it alone (`contents: read`), hands it to the analyzer for that
  clone and revokes it; no GitHub token is ever stored. A project can follow a repository
  (`follow: true`, `GET|DELETE /projects/:id/code-maps/github/follow`): the signed
  `POST /github/webhook` reads it again on each push to its branch. Set the six `GITHUB_APP_*`
  variables on the API and the queue worker (see the README); without them only public repositories
  are read.
- 9c7c7ba: Create the GitHub App from the settings instead of setting six environment variables. The admin
  opens Settings → GitHub App, picks the owner (their account or an organization) and clicks
  "Create on GitHub": the browser posts a manifest to GitHub (GitHub's manifest flow), GitHub asks
  to confirm the name and comes back to `/github/app-created`, and `POST /admin/github-app` trades
  its code for the App's settings and secrets. They are stored encrypted with `APP_KEY` and never
  answered or logged. The section shows the App with links to its GitHub pages and removes it
  (`DELETE /admin/github-app`, which also forgets every repository read through it). The
  `GITHUB_APP_*` variables still win when all six are set. New optional `API_URL` (the API's public
  address, for the App's webhook URL); without a public HTTPS address the App is created without a
  webhook. The web container's CSP now allows posting a form to `https://github.com`.
- 587d19b: Code maps from GitHub: a project's Code tab can read a public github.com repository itself.
  `POST /projects/:id/code-maps/github` (`{ url, branch? }`, 202) creates a pending map that
  `ImportGithubCodeMapJob` fills on its own `code-maps` queue, through the new analyzer service
  (`apps/analyzer`, Python with graphify pinned, no secret, never published): a shallow clone with no
  submodules, symlinks, hooks or credentials, at most 200 MB, 20,000 files and 5 minutes, then
  deleted. The web app's "From GitHub" card takes the repository and branch and polls the map until
  it is ready or failed. Set `ANALYZER_URL` (the compose stacks run the `analyzer` service);
  unset, the import answers 503.
- fe5ddb3: A generation lists the files of the skills its convention holds, as `coreloom-uml pull` installs them, to read and download like the other files.
- 2025c8c: Every LLM credential is now kept in the database, sealed by a dedicated encrypter
  (`LLM_KEYS_ENCRYPTION_KEYS`, separate from `APP_KEY`), whatever the provider:
  
  - Provider API keys are saved to the account (`PUT` / `DELETE /llm/api-keys/:kind`, one per kind,
    saved only after a successful test call) and read by every model call; a request body no longer
    carries a key or a base URL, and the settings screen saves, replaces and deletes the key. A key
    an older browser entry still holds is offered for saving once, then dropped.
  - ChatGPT subscription tokens move from `APP_KEY` to the dedicated encrypter (a migration seals the
    existing ones again; the code no longer reads an `APP_KEY` token).
  - Every stored LLM secret is bound to its owner's account as well as its kind: a ciphertext copied
    to another account's row never decrypts there. A migration seals the saved keys again that way.
  - A Claude subscription is still signed in and called by the official `claude` binary alone, but its
    state now lives in the new `claude_code_states` table instead of a folder per account: each launch
    of the binary gets it in a short-lived private folder, writes back the tokens it refreshed, and
    the launches of one account run one at a time. `node ace claude:import`, run at every start in the
    Compose stacks, moves the existing account folders into the database and removes them.
  
  Deploying this version takes a maintenance window, once:
  
  1. Set `LLM_KEYS_ENCRYPTION_KEYS` (the API refuses to start in production without it; `migrate`
     and `queue-worker` get it too, the skill workers do not need it).
  2. Stop `api` and `queue-worker` before the deploy starts, and start them only on the new image.
     The image before cannot read the tokens and keys the migrations seal again (it deletes a
     ChatGPT connection it cannot read), and it uses the Claude folders without the lock that
     `claude:import` takes: running while `migrate` runs, it signs accounts out.
  3. Deploy: `migrate` runs the migrations, then `claude:import`, which moves the Claude account
     folders of the `/data/claude` volume into the database. Its log line counts the folders moved,
     left in place (credentials that cannot be read whole) and purged.
  4. `api` now keeps its launch folders in memory (`tmpfs`); the volume is only `migrate`'s, and can
     be dropped once the import has run.
  
  Rolling back is not free: `migration:rollback` seals the ChatGPT tokens with `APP_KEY` again and
  the saved keys for their kind alone, but drops `claude_code_states`, whose folders the import
  removed, so every Claude subscription has to be connected again. An image rolled back without the
  migrations' rollback reads none of the tokens and keys, and deletes every ChatGPT connection.
- f399d1e: Set your own LLM provider in Settings (kind, model, server URL, key), kept only in this browser,
  with « Test » and « Forget the key ». With a provider set, « Propose rules » in the agent
  conventions opens a side panel where each proposed rule is accepted, edited then accepted, or
  ignored. `GET /llm/providers` lists the provider kinds, model suggestions and allowed server URLs.
- cf2df6d: LLM subscriptions: besides an API key, each account can connect its own ChatGPT subscription
  (OpenAI's device code; tokens stored encrypted with `APP_KEY` in the new `llm_connections` table)
  or Claude subscription (signed in and held by the official `claude` binary, pinned in the API image,
  in one folder per account under `CLAUDE_CODE_HOME`). Behind the `llm-subscription-chatgpt` and
  `llm-subscription-claude` flags. New routes under `/llm/connections/openai-codex` and
  `/llm/connections/claude-code`; `GET /llm/providers` now gives each kind's `auth` and `connected`;
  a new failure reason, `subscription_expired`. Deploys need a persistent volume for
  `CLAUDE_CODE_HOME` (`/data/claude` in the Compose stacks).
- 676bf0b: A coding agent can tell the owner it had to deviate from the design. With an API key that has the `write` ability, the MCP server offers `propose_decision`: the agent records the question, the options it weighed, the one it went with and, if any, the decision that no longer holds. It is stored as a proposal the owner reviews on the project's Design tab (Keep or Dismiss) and counts for nothing until kept: the assistant, the design reviews, the generated AGENTS.md and the MCP tools leave it out. At most ten wait per project. Behind the `design-records` flag.
- 8a91963: An MCP server at `/mcp`, behind the `mcp-server` flag (off by default): a coding agent signed in with an account API key (`read` is enough) lists the account's projects and their diagrams, reads a diagram as Mermaid, PlantUML or JSON, and reads the latest generated AGENTS.md of a project, live instead of from a copy. Generated agent conventions now recommend how to register it in Claude Code, Codex, Cursor, Gemini CLI and GitHub Copilot (catalog 0.6.0).
- 39d6030: Several agent conventions can be merged into new ones, and the ones merged stay as they are. `POST /agent-configs/merge` takes the configurations to merge and a name: ready-made rules, your own rules, notes, roles and tools add up, duplicates dropped, and the result is created outside any project, without a generation. What cannot be held together (the rules of a group, two different roles with one slug) is answered as `conflicts` and nothing is created until `choices` names, for each, the configuration whose version is kept. The Agent conventions page gains a Merge button that asks for those choices.
- b5d0b7f: Agent conventions gain three questionnaires next to the React front end one: `backend-node` (API style and compatibility, input validation at the boundary, error handling, logging, database access, migrations and layering), `git-workflow` (worktrees and branches, commit messages, what the assistant may commit and push, pull request size, what is never committed, history rewriting, crediting the assistant) and `security` (secrets, adding dependencies, exact versions or ranges, untrusted input, destructive commands, network access, authentication and cryptography code). Each feeds only its own slots (`api.*`, `errors.*`, `logging.*`, `database.*`, `git.*`, `security.*`), so any of them can be combined in one configuration, and new conventions can now pick several questionnaires at once. `frontend-react` and the answers already saved are unchanged; the catalog is at 0.6.0.
- aa09083: Undocumented processes proposed as new diagrams, behind the `code-maps` and `diagram-assistant`
  flags. In the Code tab's "Undocumented processes" view, "Propose a diagram" asks the user's own
  model to draw the calls followed from an entry point as a sequence (default) or activity diagram
  (`POST /code-maps/:id/processes/propose`, one call, counted against the LLM limit, the key used
  for that call only). The model reads names, paths and calls, never the code; the diagram is
  checked against the schema with one repair call. The proposal lands in a new conversation of the
  chosen architecture's assistant, which opens on it, to accept, reject or undo like any other
  change. Accepting it stores the code places each element was drawn from as confirmed links, so
  the process no longer shows as undocumented.
- 3ea8692: Projects: the top-level container of an account's design work. Architectures now belong to a project (existing ones are moved into a "Default project" per account), can be moved between projects, and the API gains `/projects` (with API keys) and a `projectId` on architectures. The app opens on the projects list; `/architectures` redirects there.
- f45234b: Agent conventions: ready-made rules replace the questionnaires. The catalog's rules are browsed
  in a library (by pack, searched, filtered) and accepted one by one, like ready-made roles; the
  ones that also produce a settings file, a Git hook, the CI workflow or the container are marked.
  There is nothing left to answer: the questionnaire screen, the stored answers and their "more
  details" notes are removed (stored answers are deleted by the migration), `GET /questionnaires`
  becomes `GET /rule-packs` and `PUT /agent-configs/:id/answers` becomes
  `PUT /agent-configs/:id/ready-rules/:slot`. Importing an existing conventions file now proposes
  ready-made rules to accept, and rule proposals read the diagrams or pasted feedback.
- 457fee8: Activity diagrams can be compared with the code. Their actions are linked to functions (proposed
  by name, or linked by hand in the Code tab; a diagram drawn from a code map already has its links)
  and their partitions to classes, files or folders. The conformance review then reads the source of
  those functions and checks the order of the actions, the decisions and their guards. An action
  described in prose that matches nothing is not reported.
- 457fee8: The conformance review can read the source code. When a review is started with "Read the source
  code of class and sequence diagrams" (checked by default), the files of those diagrams are read on
  GitHub at the map's commit and sent to your model with the map, so it also checks the order of
  calls, conditions, loops and error paths. Nothing of the code is kept; each diagram of the review
  says how many files were read, or why none was. The browser no longer sends code excerpts itself.
- acf8909: Rule proposals from review feedback: `POST /agent-configs/:id/proposals` takes
  `from: 'feedback'` with a `feedback` text (pull request review comments, notes on what the coding
  assistant got wrong, up to 20,000 characters) and has your model turn the mistakes worth
  preventing into rules, leaving out the ones already present. The text is sent to the model and
  never stored or logged. The proposals panel gets a "Review feedback" source next to "My notes"
  and "My diagrams"; an accepted proposal becomes a rule like any other.
- df45b81: The administrator sees the background jobs in the header: what runs, what waits and what ended in
  the last ten minutes, from every queue (`GET /admin/jobs`, names, states and times only, never a
  job's data; mail is left out). The panel opens by itself when a job is launched from the Skills
  screen (a catalog search, scans, a skill's sync), and is read again every two seconds while one
  runs.
- 174ee4c: The sandbox terminal shows what a command prints as it prints it, and gives a command more room.
  
  - What a command prints appears in the terminal as it comes, instead of all at once when the
    command ends.
  - A command of the terminal may run two minutes (30 seconds before) and print 200 000 bytes
    (20 000 before). The assistant's own commands keep their limits.
- 4d6a0b6: The sandbox terminal behaves like one, and a conversation's sandbox stays awake between uses.
  
  - A conversation's repository sandbox stays awake five minutes after its last use (a message or a
    command of the terminal), then pauses by itself: the next use within that time waits for no
    resume. A sandbox made before this change is cloned again the first time it is used past that
    delay.
  - The terminal keeps the folder you `cd` into from one command to the next and shows it in its
    prompt (a variable is not kept), and Ctrl+C stops the command in the sandbox.
  - « Sandbox terminal » is shown only once the assistant has opened a repository in the
    conversation.
  - The terminal has its own limit, 60 commands a minute.
  - Fixed: every route of an assistant conversation counted in the limit of calls to a model (10 a
    minute), and a message counted twice. Only the routes that call a model count now, once.
- ca8f4b2: Use coreloom-ui's new blocks: the editor is the Coreloom diagram workspace (views list, rename,
  reorder, save status) with the Share dialog; the gallery shows diagram cards with thumbnails; share
  links open a read-only diagram viewer, behind the access-code gate when protected. Component and
  package diagrams are accepted.
- 2d5ea72: Share an architecture: private (default), public link, or link protected by an 8-character code made by the server. The owner sees the link and the code (stored encrypted), regenerates either one (the old link stops at once, a new code shuts out everyone who entered the old one), and going private closes the link without changing it. Visitors get the architecture read-only with no owner details; a protected link takes the code (5 tries per link and IP every 15 minutes) and then stays open 24 hours in that browser. A signed-in owner skips the code. Unknown, regenerated and private links all answer the same way, and share responses are marked `noindex`.
- 0401e3b: The admin reviews computed skill affinities. Behind `computed-skill-affinities`, the Skills page
  has an « Affinities to review » tab: the pairs of a skill and a ready-made rule the search
  proposed, the ones already suggested by themselves first, then the skills no written affinity ties
  to a rule, then by cosine. Each is accepted, rejected or marked as going against, and a skill's
  sheet lists its own pairs, decided or not, so a decision can be undone
  (`GET`/`PATCH /admin/skill-affinity-reviews`). A generation whose rules no skill fits says so and
  sends the owner to the skills they can pick themselves.
- 2c3cf41: Computed skill affinities. The skill tagger reads in fp32 (2.4 GB to download, 4.8 GB of memory at
  most in a first run, batches of 2, `mem_limit: 6g`)
  and, after the tags, gives each suggestable skill and each ready-made rule a search vector,
  scores every pair by cosine, finds the near duplicates and proposes pairs for the admin to review.
  Behind the `computed-skill-affinities` flag, a generation suggests the skills whose cosine with a
  rule held reaches 0.656, or that the admin accepted, and no longer suggests a skill for a shared
  tag alone. A new skill no longer needs a tag or an affinity to be suggestable, and the found
  skills come in catalog order instead of by installs. `node ace skills:classify` queues a run
  instead of loading a second model.
- ecd0fa9: The weekly skills refresh copies the files of every skill it may suggest, once per content, and the admin reads each copy against the last approved one before approving or rejecting it: only an approved copy will ever be installed.
- 9b6c3fe: Each copy of a skill is scanned with NVIDIA's SkillSpector before the admin may approve it. The scan
  runs in a new `skill-scanner` worker (the API's worker in its own image, with SkillSpector pinned)
  on the `skill-scans` queue; the review screen shows the verdict and every finding, and a copy that
  is not scanned whole can only be rejected; one SkillSpector recommends not installing too, unless
  the admin approves it despite the scan with a written reason, kept on that copy only.
- 001f057: Skills the admin approved can be installed. `GET /skills/:slug/copy` serves the newest approved
  copy of an active, eligible skill (never a pending one, never from GitHub), and the new
  `coreloom-uml skills add <id>... --target <tools>` writes it into each tool's skills folder
  (`.agents/skills`, `.claude/skills` or `.github/skills`), asking before it replaces or deletes a
  file there. `pull` and the generation page show each skill's id.
- bb3a208: The admin can ask their own model to read a skill copy next to SkillSpector's scan: it says of each finding and each unchecked passage whether it sees a risk there. A help to read, never a condition for approving.
- 4fcfdaf: The skills catalog reads Smithery as a second registry beside skills.sh (its top skills, only
  those of a verified publisher with a good quality score, trusted like a repository; it can be
  switched off, never removed), and a trusted GitHub repository with a
  `.claude-plugin/marketplace.json` is read as that marketplace says, the plugins it lists from
  other repositories included.
- bb3a208: A skill copy's sheet lists the passages SkillSpector left unchecked (file, lines and why). A copy whose scan is missing, failed, incomplete or recommends against it can still be approved: a dialog warns the admin and takes their written reason.
- 54f23d1: A GitHub source is added from its github.com address (a repository or one of its folders), and
  `anthropics/skills` is a trusted source of every install.
- 58fb73d: The skills catalog reads several sources: skills.sh by default and the GitHub repositories of
  trusted publishers, which the administrator adds, switches off or removes from the Skills screen's
  **Sources** (`/admin/skill-sources`). A skill a trusted repository lists needs no installs or audit
  to be suggested (a bad skills.sh audit still counts), its copy is scanned and approved like any
  other, a source that fails no longer stops the others, and with skills.sh switched off its skills
  keep their last figures. A skill's sheet says which sources found it.
- 43ec4f2: Skills are tagged by a classifier that learns from tags set by hand: an embedding model
  (Qwen3-Embedding-0.6B, pinned) reads each skill once, and a regression fitted on every label tags
  the catalog, in a new `skill-tagger` worker. It starts from 224 skills tagged by hand, and the
  admin sets a skill's tags from its sheet: they replace the tagger's at once, and the tagger learns
  from them within a minute. Its tags replace those of the search queries, which stay while a skill
  is not tagged; a name or description naming React, TypeScript or a mobile stack keeps that narrow
  tag. A skill not read on GitHub takes the description of its skills.sh page, so it can be tagged.
- 966c9e2: Tags cross agent conventions with skills and roles. Each ready-made rule is tagged through its
  slot, each found skill through the search that found it, each ready-made role by hand. A skill
  sharing a tag with the rules held is now suggested (after the ones whose affinities fit, never as
  conflicting), the role picker puts the roles sharing tags first with the skills that go with them,
  and the assistant's role and skill searches can filter by tag.
- 2b23da9: The admin runs the skills commands from the Skills page: start the skills.sh search, scan the copies waiting for a verdict or one copy again, stop suggesting a skill (with a reason) or suggest it again. "Sync now" in a skill's sheet replaces "Copy now": it reads the skill's audits and its pin again before copying it, for any skill that is not blocked.
- d2c14d7: Agent conventions suggest skills that fit the project's diagrams too (C4, Mermaid…) and show each
  skill's skills.sh security audits. The skills catalog now lives in the database: a weekly job
  searches skills.sh, keeps every skill it finds with its history, and suggests the ones whose
  installs, audits, licence and `SKILL.md` pass (`node ace skills:setup`, `skills:refresh`,
  `skills:block`).
- 361a22f: Skill copies are read from the Skills page: the admin filters the skills by their copies, opens a copy from the skill's sheet and can ask for a copy now. The separate "Skill copies" page is gone.
- cd8e857: A Skills screen lists the whole skills catalog as a live dashboard: key figures, installs and
  catalog growth at each weekly search, audit and topic breakdowns, trending skills, and a ranked
  list with search, filters, sort and a sheet per skill. It reloads by itself when the weekly search
  or `skills:block` changes the catalog. New API routes: `GET /skills`, `GET /skills/stats`,
  `GET /skills/:slug` and the `GET /skills/events` stream.
- 5893a5e: Agent conventions no longer have to live in a project, like architectures. Each configuration has a name and is addressed by its own id under `/agent-configs` (`GET`/`POST /agent-configs`, `GET`/`PATCH`/`DELETE /agent-configs/:id` and its answers, rules, generations, proposals and imports); `PATCH { projectId }` moves one into a project (still at most one per project, 409 otherwise) or out of it with `null`. Outside a project, a configuration reads from the account's architectures outside any project. The app gains an Agent conventions page listing them all; the project tab keeps working. The CLI pulls with `--config <id>`; `--project <id>` and manifests written by earlier versions keep working through `GET /projects/:id/agent-config/generations/latest`.
- aed179e: Architectures no longer have to live in a project. `POST /architectures` without a `projectId` (or with `null`) creates one outside any project instead of in a "Default project", and `PATCH /architectures/:id { projectId: null }` takes one out of its project. The app gains an Architectures page (`/architectures`, in the sidebar and ⌘K) listing every architecture with the project that holds it, if any, where a new one can be created with or without a project.
- c888ba6: State diagrams keep the concurrent regions of a composite state (the `--` separator in Mermaid, `--` or `||` in PlantUML) when they are imported from or exported to Mermaid and PlantUML.
- c888ba6: A state diagram can now be simulated from the editor: fire its events, choose which way each guard goes, and follow the active states, the actions run and the steps taken, without changing the diagram.
- c888ba6: A state diagram can now be downloaded from the editor as an XState v5 machine config (JSON), with composite states, regions, choices and forks/joins turned into nested, parallel and eventless states, and a clear list of reasons when a diagram can't be exported.
- 88c2ca1: A Watch page, behind the `tech-watch` flag: articles on AI and software engineering from the RSS
  and Atom feeds and the web searches (the instance's Linkup key) the admin picks, read once a day
  and kept 90 days (title, link, site, date and a short excerpt, never the page). The skill tagger
  tags them with the same topics as the ready-made rules and the skills; the admin corrects a tag,
  hides an article or blocks a site from its sheet. The workspace assistant reads them with
  `find_articles`.
- 140feb1: Each article of the Watch names the source that brought it: the feed (its title, else its address) or the web search (its query).
- 60da17f: Agent conventions from a web resource (behind the `web-research` flag, with `E2B_API_KEY` on the
  server): in the import panel, « The web » takes what to look for and the addresses of the pages to
  read. The user's own model reads them through tools that run in an E2B sandbox (E2B Cloud, or a
  self-hosted install with `E2B_API_URL` and `E2B_SANDBOX_URL`), then proposes ready-made rules and
  rules of the owner's own, reviewed and accepted as for a file, with the pages read listed above
  them. While the pages are read, the panel lists each address read and each command run as it happens.
  The key never reaches the sandbox and nothing of the research is stored or logged once it ends.
- 1353ea3: The web research and the assistant can search the web (behind the `web-search` flag): the admin
  saves one web search service for the instance (Linkup) in Settings, its key checked with the
  service first, sealed and never shown back. The research searches before it reads the pages worth
  it, each search listed with its steps; in « Auto », the assistant searches for what the owner asks
  about the outside world, shows each query as it runs and ends its reply with the number of
  searches. Only the query leaves; an account runs at most 50 searches a day, and no query or result
  is logged or stored.
- f1af83d: Agent conventions ask far more: 279 questions instead of 34. Five questionnaires are new (system
  design, software design and architecture, AI engineering, AI agents, front-end performance), and
  the front-end and back-end ones grow from 11 to 50 and from 9 to 52 questions (HTML, CSS and
  accessibility, rendering, data, front-end security; HTTP and caching, authentication and web
  security, runtime and operations). Every added question is optional, so a configuration that
  exists stays valid; it is listed as answered against an older version until it is opened again.
  One save can carry 500 answers instead of 200, and importing an existing conventions file sends
  up to 32,000 tokens instead of 16,000, so that the questions leave room for the file.
- 55b2d6e: A workspace assistant in the architecture editor, behind the `diagram-assistant` flag: conversations kept per architecture, answered by the user's own model, that read the architecture's views and propose view changes shown as diffs to accept, reject or undo, with a context gauge and a way to continue a long conversation in a new one from its summary.

### Patch Changes

- 19f15df: Run the API image and the offline end-to-end suite on the same Codex and Claude Code versions the generated development container installs.
- be3f13b: The assistant's tool loop no longer times out on a model that takes seconds a step (a Claude
  subscription): past half of its time a step may only answer, and the web goes on from there in a
  next request. The loop gets 80 seconds instead of 60.
- 6e7dc68: Better answers from the workspace assistant: the model is given the diagram format of every kind (so it can create a view of a kind the architecture has none of), is told which views did not fit instead of ignoring them, sees why an earlier proposed change failed, writes its reply in Markdown and asks a question when a request is ambiguous.
- 59443f3: The `backend-architect` role preset is no longer read-only: a role created from it can write,
  use the shell and commit, as its mission implements the schemas, APIs and pipelines it designs.
  `GET /role-presets` now returns `readOnly: false` for it.
- 19362fb: The catalog can match skills from computed affinities: `matchSkills` takes the cosines of skills
  with the rules held, the admin's decisions on pairs (accepted, rejected, against) and the near
  duplicates, and then no longer makes a skill compatible by a shared tag alone. 162 ready-made rules
  that say a project does not use or must not add something are marked `noAutomaticSuggestion`: they
  get no computed affinity, only written or accepted ones. Nothing uses the computed mode yet;
  `CATALOG_VERSION` is 0.20.0.
- 168eec8: A Claude sign-in's short-lived folder is gone when the code, a second sign-in or a sign-out answers: the binary is stopped and waited for before its folder is removed.
- 986c163: `coreloom-uml check` lets CI verify that a repository's agent conventions are applied and up to
  date: it exits with 0 only when every managed block matches the latest generation, 2 when a block
  was edited by hand, 3 when a newer generation exists and 4 when a block or its file is missing
  (`--json` for a machine-readable answer). Each generation now also recommends the GitHub Actions
  steps that run it with `CORELOOM_UML_API_KEY` from the secrets, followed by the project's own
  checks (catalog 0.6.0).
- 6d07383: A private repository's installation token no longer reaches a sandbox in a command's
  environment, where E2B's envd recorded it in the sandbox logs: the clone reads it from a file it
  removes at once, the token is revoked as soon as the clone answered, and the vendored E2B install
  masks command environments and standard input in its logs (GHSA-g8f8-chgf-xcxc).
- dade74e: A tag written inside inline code (between backticks, opened and closed on one line) in the owner's
  notes or a role's mission is now kept as written in the generated files, instead of showing a
  stray backslash such as `\<file>`. Tags outside code, or where the code span is ambiguous, are
  still escaped.
- bc229e6: Log why GitHub refuses an installation token (its status and its own message, never the
  request), so a map that fails with "The GitHub App no longer reaches this repository" says whether
  the App lacks a permission, the repository left the installation, or the App's key or clock is off.
- 61a5d19: LLM provider settings keep the chosen provider and model without Save (a new key or server URL
  still waits for Save). `GET /llm/providers` no longer starts the `claude` binary for an account that
  never connected Claude. Claude sign-in: the URL is read in full even when printed in pieces, a
  binary that prints none within 30 s fails with `timeout`, and output past the size limit reads as
  `unknown` instead of `timeout`. Subscription screens announce their status and show why Test is
  disabled.
- 6458237: MCP: list agent conventions and read conventions outside any project by their id.
- e2d2a2d: Merging agent conventions keeps every skill the sources hold, each once, and refuses a merge past the skills limit.
- 3015e11: The local Docker stack creates the dev and test databases on every `docker compose up` when they
  are missing, including on a Postgres volume that already exists.
- 42d01dd: Document the default account variables in `infra/.env.production.example`.
- 6ecfbef: `coreloom-uml pull` installs the copy of each held skill that the generation recorded, the one its page shows, instead of the newest approved one; `GET /skills/:slug/copy` takes `version` for it.
- 93f26ea: The staging and production compose files no longer give `DEFAULT_ACCOUNT_*` to `queue-worker`, since no job reads them: only `migrate` and `api` get them.
- d500a9a: A review no longer calls the model for an activity diagram none of whose actions is linked to the code: it says so in one finding.
- 93506e4: A skill whose repository has no licence of its own (such as `anthropics/skills`) is judged by the
  licence file of its own folder, or the `license:` its SKILL.md declares, instead of the whole
  repository being left out.
- 81cfd28: The local skill scanner reaches Postgres (no TLS against the development database), and `queue:scan` listens on its own health port so it starts next to `queue:work`.
- 18f084c: The study behind computed skill suggestions is kept in `infra/skill-tagger/study/`: its scripts,
  labelled rule sets and scores, so the retrieval threshold can be replayed by hand. Nothing in the
  product changes.
- 0fa0de3: Type-safety cleanup: removed unsafe `as Type` casts in the avatar controller, i18n language detection, notes editing, TanStack Query hooks, and the app bootstrap, replacing them with real type guards. Also fixes a silent fallback where an unrecognized avatar file extension would serve `application/octet-stream` instead of a real check, and removes a no-op exception handler override.
- 880e321: Workers start in production without the default account: only the web server and `account:ensure-default` (run by `migrate`) refuse to start without `DEFAULT_ACCOUNT_EMAIL` and `DEFAULT_ACCOUNT_PASSWORD`.
