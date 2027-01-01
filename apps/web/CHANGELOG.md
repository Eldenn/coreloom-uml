# @coreloom-uml/web

## 0.9.0

### Patch Changes

- be27d40: The generated GitHub Actions workflow now fixes where it sends the `CORELOOM_UML_API_KEY` secret: to the address of your instance (`API_URL`), or to the `CORELOOM_UML_API_URL` repository variable when that address is not a public https one. Before, it used the address in the committed `.coreloom-uml.json`, so a pull request from a branch of the repository could have the key sent elsewhere. It also installs the CLI outside the checkout, in a step without the key. If you use this workflow, generate your agent conventions again, run `coreloom-uml pull` and commit the result. The `check` command the app shows for your CI now names your instance too, for the same reason: update it if you copied it.
- 519384c: The CLI now keeps its manifest in `.coreloom/uml.json`, a folder shared with the other Coreloom commands, instead of `.coreloom-uml.json`. It still reads the old file, and `coreloom-uml pull` moves it. To move yours, upgrade the CLI, generate your agent conventions again, run `coreloom-uml pull` and commit the result: until then, `pull` leaves the file where the CLI installed by your workflow or your development container looks for it. Once it has moved, everyone who works in the repository needs this version of the CLI.
- Updated dependencies [be27d40]
- Updated dependencies [519384c]
  - @coreloom-uml/api@0.9.0

## 0.8.0

### Minor Changes

- baa488a: The account export and import carry the owner's workflow templates, and the links of diagrams, architecture model elements and requirements to code. Files exported before still import.
- cbd9d00: Sign in with Coreloom Auth, one account for all your Coreloom apps. Set `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` (with `SESSION_DRIVER=redis` and `API_URL`) to use it: accounts then have no password in the app, signing out closes the other Coreloom apps too, and an account whose email was verified is found again. Without them, nothing changes. A page of another site can no longer change anything with your session.
- e03de70: Coreloom Hub can install Coreloom UML, with Coreloom Auth to sign people in. Each release now holds the two files it needs, and the images of the API and of the web app also run on ARM machines. The web app can answer for the API at its own address, with `API_UPSTREAM`.

### Patch Changes

- Updated dependencies [baa488a]
- Updated dependencies [cbd9d00]
- Updated dependencies [e03de70]
  - @coreloom-uml/api@0.8.0

## 0.7.0

### Minor Changes

- 02ce563: The Design tab works on a large project: four views (requirements, decisions, rules to sort, review) with a search and filters, and rules found in the code accepted or deleted by batch. A project holds up to 500 requirements, and judging them skips those whose verdict is up to date.

### Patch Changes

- Updated dependencies [02ce563]
- Updated dependencies [e9d08fe]
  - @coreloom-uml/api@0.7.0

## 0.6.0

### Minor Changes

- a3211ae: `coreloom-uml pull` signs the development container in to GitHub. When the pulled files hold a container with the GitHub CLI, it opens the approval page once for the project on your machine, then every 90 days, and `gh` and `git push` work as soon as the container opens, a new one included. It needs Docker and a terminal; `coreloom-uml login --github` in the container still works.
  
  Upgrade the CLI and generate your agent conventions again. The key is now kept in a Docker volume shared by the containers of a project on the machine, and opens the one repository you choose, so a container signed in before signs in once more after it is rebuilt.

### Patch Changes

- e5e6804: A search for rules in the code, or a run of requirement verdicts, that cannot read the repository now says why: GitHub refuses access (reconnect GitHub on the "From GitHub" card of the project's code maps), GitHub does not answer, or the commit could not be fetched. All three were reported as a repository that could not be copied into a sandbox, to be tried again later, although trying again never helps when GitHub refuses access.
- Updated dependencies [a3211ae]
- Updated dependencies [e5e6804]
  - @coreloom-uml/api@0.6.0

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
- Updated dependencies [6aeee01]
- Updated dependencies [22a023c]
- Updated dependencies [c9f1fb8]
- Updated dependencies [bfbeac4]
- Updated dependencies [2a03b4f]
- Updated dependencies [7916388]
- Updated dependencies [c39288c]
- Updated dependencies [8973397]
- Updated dependencies [13df800]
  - @coreloom-uml/api@0.5.0

## 0.4.0

### Minor Changes

- 6288c2c: Agent conventions show one section at a time (rules, roles, tools, skills, tests, settings) beside a section list, with the files' state and "Generate" always in view, and the three ways to add rules share one "Add" menu.
- 86426c3: Agent conventions have a Teams section, behind the `agent-teams` flag: an organisation chart of your agents, each team with its lead, its members and its way of working, and the role the main session takes. In the workflow editor, a step can be given to a team, made on the spot if needed.
- f5d40f3: Workflow templates of your own, behind `agent-workflows`: keep a workflow as a template with its agents, duplicate a ready-made one to change it, or draw one from nothing, then start workflows from it in any agent conventions. A template is copied, so changing it never changes what was started from it.
- a96b2df: Agent conventions have a Workflows section, behind the `agent-workflows` flag: draw in a node editor the steps your coding agents follow for each kind of work (who does what, the checks, the loops), from a ready-made method or from nothing.
- e5a6791: A code map's pending proposal in "To review" offers "Draft the texts": the owner's own model writes the names, descriptions and technologies of its new elements and relations from the map's structure only, never the code, and the card shows them, still editable, with what was drafted, set aside or left out. A code proposal's evidence opens in its own map's GitHub repository at its commit, and the admin's jobs panel names the architecture drift.
- 1290e72: Add a "Bring existing views in" panel to the Model tab, shown while the project has architectures not linked to its model: the elements their views propose (each with the views it comes from), the ids drawn as different things with every reading and its views, the ids that cannot be keys, the attributes drawn more than one way, the sequence participants that will link and the views that do not read. Each item is settled on its own (create the element, from the view of the owner's choice for an id drawn two ways; link a view to the model's element; rename an id in one view), and each architecture has a "Link this architecture" button, disabled with its blocking keys listed while a collision remains. The link is confirmed in a dialog that lists, for that architecture, the elements it creates, the attributes where the model's value wins and the views that do not read, then shows each warning of the link with the element and the view it is about. The elements to create are not counted as items to settle (the link creates them), show the frame they are drawn in, and can only be created once that frame is in the model. Refusals are said in the owner's language. Nothing is decided for the owner.
- 7c5a230: With `design-records` on, an element's sheet on the Model tab (and over the architecture editor) lists the decisions that name it, each with its status, the requirements it serves and a link to the project's Design tab, and the design review's signals about it; neither section shows when it is empty. On the Design tab, the model elements a decision names show their key beside their label, in the list and in the form that takes one off, so two elements of the same name are told apart, and the design review keeps one row per element when two of the model's findings name elements of the same label.
- c77a42e: Add generated views and the drill-down to the shared architecture model. A system's sheet in the Model tab opens its "Context of …" and "Containers of …" views, generated in the browser from the project's model, laid out automatically, read only and never stored; "Save as a view" makes one a view of a linked architecture of the project. In the editor of a linked architecture, opening a system or a container (double click or Open detailed view) opens the project's view of the level below that draws it, else a system's generated containers, and a breadcrumb in the editor climbs back.
- 1d76a09: Add the project's Model tab, behind the `architecture-model` flag (`?tab=model`, falling back to the architectures while it is off): the elements of the project's architecture model as a tree (people and systems with their containers and components nested, then containers without a system, components without a container and external elements apart), searched and filtered by kind and status in the browser, and the sheet of the element picked (`?element=<id>`): its attributes to edit, its relations in and out, its parent and children, and the views that draw it, each opening the architecture on that view. Elements and relations are created there without drawing; deleting an element or a relation, and changing an element's key, are confirmed in a dialog that first lists the views they rewrite, the relations, children and code links they take. In the editor of a linked architecture, a linked element's menu opens its sheet over the editor, and saving a linked view sends back the model revision its text was read at, so a name changed in the model since is no longer written back over. In a linked architecture, a C4 or sequence view with no content yet opens empty rather than with the editor's example, whose boxes would otherwise enter the shared model at the first save.
- fbafd73: Add the review of architecture proposals to the project's Model tab, behind the `architecture-agents` and `architecture-model` flags: a "To review" part with one card per pending proposal (who sent it, each operation's before and after, a small preview of the view an operation adds an element to or removes one from, the views a deprecation leaves as they are, the source's rationale and evidence shown as plain text, with links to GitHub at the commit when the project follows a repository), where the owner accepts, refuses or edits the texts of one operation at a time, or refuses the rest; the coding agents' decisions waiting, counted and linked to the Design tab; a history of settled and replaced proposals filtered by origin, with "Propose again" on a refused operation; the pending operations about an element on its sheet; and the count of what waits next to the Model tab's name.
- cd11e64: A Chat page for the assistant: the conversations listed beside the open one, a search of their titles and messages, and several deleted at once.
- ff0dbcc: Behind `requirement-verdicts`, `design-records`, `code-maps` and `code-graph`, the Design tab has a "Rules found in the code" panel. The owner opens the project's review session (with its cap, as for the verdicts), picks the business modules of its map to read (every module with something to read by default) and sees the most the passes may cost and how many the cap still covers; the browser then runs one pass of the owner's own model per module, one request each, reopening a lost sandbox, waiting once on a busy session and stopping at the cap, a full session or a provider failure. The rules come back grouped by module, each with its category, its priority and its evidence linked on GitHub at the session's commit. Accepting one creates the requirement through the usual route, then links it to the nodes it rests on (a link that fails is said, and the requirement stays); dismissing one asks nothing of the API. Nothing of a proposal is kept anywhere until it is accepted, and the panel says that leaving the page loses them. The verdicts' review and the search run one at a time, since they share the project's session.
- 5d11885: Behind the `code-graph` flag, a project's Code tab shows the code graph of its newest map full screen, with a side panel for the node opened and the code of that node, read at the map's commit through `GET /code-maps/:id/source` within `CODE_SOURCE_VIEW_LIMITS`. While the flag is on, the old code views and their link and review actions are withdrawn.
- 5adb9e7: The rules of agent conventions fit on a screen: rule packs that open one by one with their number of rules, one compact row per ready-made rule that opens on what it writes, and a search over the ready-made rules held and your own.
- 1b21a0e: Convention tests are judged by the owner. The assistant plans every test (the Tests tab no longer starts one: its button opens the assistant with a message ready), each task runs once without the conventions and once with them, and every provider runs on the harness. A task no longer carries scripts and is no longer proven before it is proposed. After each trial the agent's final repository is read in its sandbox and your model gives its opinion; you read both on the run's page and give the verdict, which alone counts. The Tests tab shows your verdicts over time as a chart, with the runs and the kept tasks.
- be30cc7: Requirements take a "Functional" category, and the Design tab can extract a project's requirements from a specification in Markdown, plain text or PDF: your own model reads it part by part and proposes each requirement with the passage it comes from, for you to accept or dismiss.
- 322a153: An element's sheet links it to code (patterns, their coverage in the newest map, a search and suggestions by name), the Model tab lists the suggested links, and an opened code graph node shows its linked element as a badge.
- 4f915f0: Add the project's Settings tab, behind the `architecture-agents` flag (`?tab=settings`, falling back to the architectures while it is off), with its Webhooks section: up to five URLs per project, each told about the events it subscribes to (a coding agent proposed a decision, the owner kept or dismissed one, an architecture proposal is waiting or was settled). The signing secret is shown once, when a webhook is added or its secret regenerated, and never kept by the browser. Each webhook can be edited, enabled or disabled (enabling it again resets its count of failed deliveries), tested with a ping and deleted, and shows whether its last deliveries failed or the API disabled it after 20 failures in a row. Its delivery log lists each delivery's event, id, status and reason of failure, attempts, HTTP status, duration and date, read again while one is on its way, and offers Resend for a settled delivery, or for one that has not moved for 30 minutes. A URL the API refuses is explained in the owner's language, without telling a host name that does not resolve from one that resolves to a private address. The project's architecture search now keeps what was typed when another tab is opened and closed.
- 84462ed: Behind `requirement-verdicts`, the Design tab shows each requirement's code links (proposed by the owner's model, confirmed, dismissed or added by hand) and a review panel: the estimate and the cap before launch, then one verdict per requirement, each shown with its comment, what is missing, its evidence as links at the commit, and whether it is stale.
- 341e508: Several projects can follow the same agent conventions: pick existing ones from a project's tab, or add projects from the conventions' page. The rules, notes and tools are shared, and each project keeps its own generated files, with its own architecture.
- dde1bcb: The specification layer on the code graph (behind `requirement-verdicts` and `code-graph`): the project's requirements beside the graph with their verdicts, the whole graph coloured by the worst verdict of what touches each node, with the nodes no requirement covers in their own state (said in words in the graph, its legend and the list view), a requirement shown on the graph (its nodes marked, the level opened and the graph fitted again, the path between two nodes lit), its verdict, comment, missing items and evidence beside the graph (in the code panel at the map's commit, else on GitHub at the verdict's commit, with why), the requirements of a node in its side panel, and a node linked to a requirement by choosing it in the graph, also from the Design tab ("Choose in the code graph").

### Patch Changes

- ef32b2d: Agent conventions list their sections like the Settings page does, with the count of each. Their settings use the same sections as the Settings page, and deleting them asks for their name. The CLI block of the Settings page is a section like the others, and the empty lists inside a card share one frame.
- 04c6544: The import screen says when the architecture model of the file was left out (`skipped.model`): the model is not enabled on this account.
- 27871b9: The Chat page fills the screen: a flat list of conversations, the open one in a centred column, a greeting in an empty one, and the page behind no longer scrolls.
- df96267: The Code tab no longer offers to show the code of an application, a library or a module: their path is a folder, which the code panel cannot read.
- f5d40f3: When the API is away for a moment, the page you work on stays open with what you have not saved yet: only an expired session signs you out.
- a7174da: PlantUML text written from a diagram no longer lets PlantUML's preprocessor act on a title, a label, a note, a member or an id. Without the escape, PlantUML would run the builtin functions (`%getenv(…)`, `%load_json(…)`, `%date()`), the directives (`!include`, `!define`…) and the Python interpolation of PlantUML's development versions (`!{…}`).
  
  Every `%`, every `!` and every `&#` in those texts is now written as `&#37;`, `&#33;` and `&#38;#`. PlantUML shows these as the original characters, and reading the text back as PlantUML gives the original text, except that line ends come back as `\n`.
  
  What users see:
  - The PlantUML text shown in the editor's text panel, served by the API's text source and given to agents by MCP `get_diagram`, now holds `&#37;`, `&#33;` and `&#38;#` wherever the diagram's texts hold `%`, `!` or `&#`. For example, a title "100% done!" is written `title 100&#37; done&#33;`.
  - `\r` and `\r\n` in a text are written as `\n`, and a lone `\r` no longer starts a new line in the written file.
  - A label stored with a literal `&#37;` (for example from a PlantUML file imported before this change) is now written as `&#38;#37;`, so PlantUML shows `&#37;`. Such labels are rare and are not migrated.
- ace1ebb: The Model tab's history shows Propose again only on an operation whose refusal still keeps it out of new proposals.
- Updated dependencies [c999728]
- Updated dependencies [6d4dfa4]
- Updated dependencies [f5d40f3]
- Updated dependencies [1064759]
- Updated dependencies [a279011]
- Updated dependencies [d8d7de5]
- Updated dependencies [e5a6791]
- Updated dependencies [c4287b3]
- Updated dependencies [1290e72]
- Updated dependencies [04c6544]
- Updated dependencies [d147760]
- Updated dependencies [c77a42e]
- Updated dependencies [7c5a230]
- Updated dependencies [1d76a09]
- Updated dependencies [1ecafe2]
- Updated dependencies [7471421]
- Updated dependencies [987e465]
- Updated dependencies [cd11e64]
- Updated dependencies [4215952]
- Updated dependencies [001459c]
- Updated dependencies [ff0dbcc]
- Updated dependencies [5d11885]
- Updated dependencies [e0d393a]
- Updated dependencies [eb0fa1c]
- Updated dependencies [1b21a0e]
- Updated dependencies [0d53122]
- Updated dependencies [be30cc7]
- Updated dependencies [322a153]
- Updated dependencies [4f915f0]
- Updated dependencies [a7174da]
- Updated dependencies [97ff27d]
- Updated dependencies [3084ebe]
- Updated dependencies [9009122]
- Updated dependencies [8428dcf]
- Updated dependencies [b6a5c22]
- Updated dependencies [f87a415]
- Updated dependencies [d7faf3f]
- Updated dependencies [3fb68c2]
- Updated dependencies [341e508]
  - @coreloom-uml/api@0.4.0

## 0.3.0

### Minor Changes

- ff9a3fd: Settings can export the account's design work (projects, architectures with their views and milestones, requirements, decisions, agent conventions) as one JSON file, item by item, and import such a file as new work.
- b87eadf: Each agent role can use all of its convention's tools or only the ones picked for it: Claude Code roles list those servers in their agent file, Codex starts with the others turned off, and the role's text forbids the rest. The generation shows, per tool and per coding tool, whether a role's tool is granted, refused by the tool or only an instruction.
- b87eadf: Tools on agent conventions, behind `agent-tools`. A **Tools** card attaches Coreloom UML's own server, an approved catalog server or your own (local or remote MCP server, HTTP API), and takes each variable's value in a masked field: only its last characters are shown again. A generation lists the tools it was made with and opens the files that declare each one (`GET /agent-configs/:id/generations/:generationId` now answers `tools`). Admins review the catalog on a new **Tool catalog** page (approve or reject a version, block a server, read the registry now). API keys get a **Secrets** ability, given alone, for the CLI to fetch values when it starts a server.
- 8ef8ce7: The assistant can design convention tests for your agent conventions: it writes a task per rule, proves in a sandbox that its graders tell a compliant solution from a violation, and proposes a test plan you accept before it runs. Kept tasks run again on demand, and each test has a report per rule, with and without the conventions, which the assistant can read and explain.
- 37a22e3: `coreloom-uml login` connects through the browser: it shows a code and opens the app's `/cli/login` page, where the owner checks the code and approves (reading, and writing when ticked), and the CLI gets a new key by itself. `--with-token` still takes a key pasted by hand, as does an instance without browser login.
- d96b4db: Comparing a milestone now lists what changed in each view, part by part: elements added, removed, changed (with their old name), moved, and relations added, removed, changed or rewired to another end, above the text diff.
- 150bd90: The ready-made roles now come from every division of agency-agents (design, product, security, testing, game development, marketing, sales…), not only its engineering agents: 283 roles instead of 66. A CEO role of our own joins them: it frames requests, sets priorities, hands the work to the other roles and reports, without writing anything.
- 0f9c4cb: A "Command line" page in the menu explains how to use the CLI (connect, set a repository up, keep it up to date, skills, code maps, CI, exit codes), and each element shows the commands that act on it, ready to copy: agent conventions, a project's code maps, a skill whose copy is approved (`installable`, now in the skill's detail) and the settings' API keys.

### Patch Changes

- cc870e2: Agent conventions can be deleted from their list: right-click a row and choose Remove, with the same confirmation as on their own page.
- 2ceeb0f: "Test these conventions" plans and starts with the assistant's kept tasks too, and with nothing to test it says the assistant designs the tests instead of listing the few rules the hand-written tasks grade.
- 5d18cb3: The milestones' change list names unnamed elements and relation kinds in the reader's language, stays within its own scroll area, and is computed only for the views that changed.
- Updated dependencies [ff9a3fd]
- Updated dependencies [b87eadf]
- Updated dependencies [e205300]
- Updated dependencies [b87eadf]
- Updated dependencies [b87eadf]
- Updated dependencies [8ef8ce7]
- Updated dependencies [ac737b3]
- Updated dependencies [e205300]
- Updated dependencies [37a22e3]
- Updated dependencies [2ceeb0f]
- Updated dependencies [825bd4b]
- Updated dependencies [b5f12d2]
- Updated dependencies [150bd90]
- Updated dependencies [6a1d146]
- Updated dependencies [0863cff]
- Updated dependencies [0f9c4cb]
  - @coreloom-uml/api@0.3.0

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
- 218e237: Agent conventions screen: the project page gets an « Agent conventions » tab to pick a
  questionnaire and target tools, answer it section by section (draft kept in the browser), accept
  rules one by one (written by hand or from an answer's details, ordered, edited, deleted), keep
  notes, generate the files and read them (file tree, viewer, download, changes since the previous
  generation, recommendations), with the « Install in a repository » CLI command. A badge tells when
  the files need to be generated again, and the projects list shows which projects have conventions.
  Uses coreloom-ui's checkbox cards, exclusive choices, inline Markdown and sortable list actions.
- e941f65: Import a conventions file: `POST /projects/:id/agent-config/imports` has your model read an
  existing AGENTS.md, CLAUDE.md or similar file (up to 50,000 characters, managed block left out)
  and propose answers to the configured questionnaires, each checked against its question and
  quoted from the file, plus rules for the rest. Nothing is stored: the "Import a file" panel
  applies the checked answers together (one that would replace yours starts unchecked) and accepts
  rules one by one. Provider resolution for these calls is shared in `userLanguageModel`.
- 7e1c994: Agent roles screen, behind the `agent-roles` flag: the "Agent conventions" tab lists a
  configuration's roles, adds one from the ready-made roles (searchable) or writes one from scratch,
  edits and deletes them. Ticking a right adds the rights it needs. Each generation shows, per role
  and tool, what the tool enforces, what is only an instruction, and the command that starts it.
- 438949b: Rule proposals with your own LLM key: `POST /projects/:id/agent-config/proposals` asks your
  model (Anthropic, OpenAI, Mistral, Ollama or an OpenAI-compatible server) to turn the notes under
  your answers into proposed rules, which you accept one by one; `POST /llm/test` checks a
  provider and its key. The key is sent with each call and never stored. Servers you name must be
  allowed in `LLM_ALLOWED_BASE_URLS`.
- 1c17dba: API keys per account: scripts and agents can use the architectures API with a named key (read and/or write, optional expiry, revocable, rate-limited per key), managed from the Settings page.
- d93a1cf: An architecture now has a history: the « History » button of the editor keeps the current state of all its views as a named milestone (a release, a target, a state before a migration). A milestone can be compared, view by view, with the current state or with another milestone, restored (the views go back to it, and the ones added since are deleted) or deleted. An architecture keeps at most fifty milestones.
- 7871b4b: Rule proposals from diagrams: `POST /projects/:id/agent-config/proposals` takes
  `from: 'diagrams'` (and optionally `diagramIds`) to have your model turn the project's diagrams,
  sent as PlantUML without their layout, into architecture rules. Diagrams that do not fit what the
  model can read are left out whole and listed in `skipped`. The configuration lists the project's
  diagrams with content (`diagrams`), and the proposals panel gets a "My notes / My diagrams"
  switch with a diagram picker. The rendered file gains an `Architecture` section, right after
  `Project` (catalog 0.5.0).
- 977bc4f: Architecture cards can be ticked, on the page of all architectures and on a project's page, and the
  ticked ones moved to a project or deleted at once from the selection bar.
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
- 60da17f: The web research for agent conventions now works with a connected Claude subscription. The
  `claude` binary still gets no tool: at each step it names which page to read or command to run,
  and the server runs it in the sandbox. A research is slower this way than with an API key.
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
- 9901695: With several elements, relations or sequence steps selected in a drawing (Ctrl or Cmd-click, or Select area), a right-click on one of them acts on all of them: Duplicate and Delete take the whole selection, and "Add N to the assistant's context" adds each as its own chip.
- 44a0f2b: The admin sets the cost cap of a convention test for the whole instance in Settings (between 1 and 100 US dollars, 5 until changed). A test already running keeps the cap it started with.
- 676bf0b: A decision can name parts of the diagrams it shapes, not only whole diagrams: an element, a relation, a member or a step, each by its diagram and the one line that names it there (`parts` on `POST /projects/:id/decisions` and `PATCH /decisions/:id`, listed in a decision's output, in `list_decisions` and in the diagram assistant's prompt). The decision form lists the parts of the diagrams picked; the Design tab shows them next to their view and marks a part its view no longer has, which the design review reports too. The assistant's `add_decision` and `supersede_decision` can name parts, shown on their card.
- 90b2fdc: The assistant can now work on a project's requirements and decisions. It reads them, proposes a requirement, proposes a decision with the options weighed, and proposes to replace a decision that no longer holds: the new one is recorded and the old one stays, marked as superseded by it. Nothing is written before the owner accepts the card, which shows every option with what speaks for and against it. Behind the `design-records` flag.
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
- b343bef: Diagrams are easier to read: a line now goes round the boxes instead of through them, lines that
  share a path run side by side, and a label is placed where it covers no box and no other label.
- ec0489a: Import a diagram file, from coreloom-ui:
  
  - The editor's top bar has an **Import** button: a Mermaid, PlantUML or JSON file replaces the open diagram's text.
  - The workspace's Add menu ends with **Import a file…**: the file becomes a new view of the architecture, named after the file, and is saved like any other view. A file whose text can't be read yet opens as a draft, saved once it reads.
- d9c21bf: Diagrams: the Download menu of a view (editor and shared viewer) has a PDF entry, which opens the
  browser's print dialog on the drawing alone, in the light theme, on a page of its size. SVG and PNG
  images are fixed: an SVG has its background behind the whole picture (a strip was left without it
  along the top and the left), and an image holds the lines and labels that go around the boxes
  instead of cutting them at the outermost box.
- b0c7418: Proposed diagrams for a code map, behind the `code-maps` flag (drawing also behind
  `diagram-assistant`). When a ready map is first shown with an LLM provider set, the user's own
  model reads an outline of the map (folders and their imports, the most linked classes, where
  processes start: entry points, or functions nothing in the repository calls; never the code) and
  proposes up to 8 views: package, component, class, sequence or activity diagrams. They are listed
  in the Code tab's new "Proposed diagrams" view, which can ask again. Each one is drawn on request
  as a new view in a new assistant conversation, accepted there with its links to the code, or set
  aside. The "Undocumented processes" view now says when no entry point was recognised, and every
  reader of a stored map detects its entry points again with the current rules.
- ead6815: Diagram files can be dropped on an architecture's workspace, from coreloom-ui: a dashed hint shows while they are held over it, and each dropped file becomes a new view, named after the file and saved like any other. Several files are added one after the other, in the order they were dropped.
- d031550: Conformance findings in the architecture editor, behind the `code-maps` flag. When the newest
  review of the project has looked at the open view, its elements carry the review's badges (worst
  finding, open count) and a "Findings" button with the number still open appears in the toolbar.
  The button, or a badge, opens a panel docked beside the workspace like the simulation: the
  findings as cards, narrowed to the element whose badge was pressed, to mark done, dismiss or open
  again, with a link to the review in the Code tab. "Show in diagram" outlines the element on the
  drawing. The Code tab and the editor share the same finding list. Needs `DiagramWorkspace`
  annotations from coreloom-ui.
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
- 2cadaeb: The diagram editor fills the window: the architecture page uses the whole width next to the sidebar, and the editor reaches the bottom of the screen on wide displays.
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
- cbe7297: When a background job of the admin's header ends, the screens showing what it changed read it
  again: the skills catalog after a search, a sync, a scan or a tagging, the Watch after a refresh,
  a project's code maps after an import or a push.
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
- ab25e2f: Web research: while the model works in its sandbox, the steps are shown as the screen of a small
  terminal (« The assistant's computer »): each page read as the `curl` the sandbox runs, each command
  as typed, then how it ended, following the end as steps arrive. Same data as before: addresses and
  commands only, never a page or an output.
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
- 9f438ea: The UML model and its Mermaid, PlantUML and JSON conversion move to a shared `@coreloom-uml/uml`
  package, which the API can use as well: it adds `validateDiagram`, `parseDiagramText`,
  `formatDiagramText` and `detectDiagramTextFormat`. The web app reads it from there; diagrams behave
  as before.
- ca8f4b2: Use coreloom-ui's new blocks: the editor is the Coreloom diagram workspace (views list, rename,
  reorder, save status) with the Share dialog; the gallery shows diagram cards with thumbnails; share
  links open a read-only diagram viewer, behind the access-code gate when protected. Component and
  package diagrams are accepted.
- 0401e3b: The admin reviews computed skill affinities. Behind `computed-skill-affinities`, the Skills page
  has an « Affinities to review » tab: the pairs of a skill and a ready-made rule the search
  proposed, the ones already suggested by themselves first, then the skills no written affinity ties
  to a rule, then by cosine. Each is accepted, rejected or marked as going against, and a skill's
  sheet lists its own pairs, decided or not, so a decision can be undone
  (`GET`/`PATCH /admin/skill-affinity-reviews`). A generation whose rules no skill fits says so and
  sends the owner to the skills they can pick themselves.
- ecd0fa9: The weekly skills refresh copies the files of every skill it may suggest, once per content, and the admin reads each copy against the last approved one before approving or rejecting it: only an approved copy will ever be installed.
- 9b6c3fe: Each copy of a skill is scanned with NVIDIA's SkillSpector before the admin may approve it. The scan
  runs in a new `skill-scanner` worker (the API's worker in its own image, with SkillSpector pinned)
  on the `skill-scans` queue; the review screen shows the verdict and every finding, and a copy that
  is not scanned whole can only be rejected; one SkillSpector recommends not installing too, unless
  the admin approves it despite the scan with a written reason, kept on that copy only.
- daf4b7a: The review of a skill's copy opens on the CodeReview block: a fixed-height dialog with the scan's verdict on top, the files in a tree beside one scroll of diffs (SKILL.md first, unified or side by side, "Viewed" per file, an executable file and the scan's findings marked in the tree), and Approve / Reject always in view with the count of changed files not yet marked as viewed.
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
- 3754c00: Skills page: the catalog comes first, under the four figures, and the charts move to a "Trends"
  tab (`?view=overview`). A topic of the Topics chart opens the catalog filtered on it, rows answer
  the pointer and keep their installs on the title's line, and the figures stand two by two on a
  phone.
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
- 68c57d8: A right-click in an architecture's workspace opens a menu on a view, an element, a relation, a member or a step of a sequence: its editing actions, then "Add to the assistant's context". A view or a part of one becomes a chip next to the prompt, and a message about items of one architecture goes straight to its diagram assistant with those views and the parts pointed at.

### Patch Changes

- 47d5744: Project page: under each architecture, a badge says where its diagrams stand against the project's
  newest code map (in step with the code, behind the code, contradicted by the code) and opens the
  Code tab on the first diagram the code disagrees with.
- 6e7dc68: Better answers from the workspace assistant: the model is given the diagram format of every kind (so it can create a view of a kind the architecture has none of), is told which views did not fit instead of ignoring them, sees why an earlier proposed change failed, writes its reply in Markdown and asks a question when a request is ambiguous.
- b93f9d8: Code tab: the entry points and the reviewed links are tables that can be searched, sorted and read
  ten rows at a time, and the undocumented processes get a search box and pages, instead of lists
  shown whole.
- 72dc33a: Code tab: the map view opens on where the diagrams stand against the code (diagrams compared,
  findings where the code contradicts a diagram, findings where a diagram is behind the code,
  undocumented processes), the « Diagrams » and « Undocumented processes » views show their count on
  their tab, and the project's « Code » tab shows the findings of its newest map.
- 686c937: Code tab header: « Delete this map » moves into a « more actions » menu and asks in a dialog, the
  repository the project follows shows beside the map version, and a map still being read says
  whether it waits or is being read, for which repository and since when.
- ec0489a: Diagram editor fixes from coreloom-ui:
  
  - Leaving a diagram's full screen (Escape or the button) puts back the view from before, instead of leaving the diagram off to the side and out of sight.
  - Boxes dragged in a Mermaid or PlantUML diagram keep their place after switching views, reloading or sharing: their positions are now saved, in a comment line of the text (`%% coreloom-layout {…}`).
  - Fit to view works every time, including after dragging a box out of sight.
- 5905550: Architecture page: with the assistant open, the diagram editor lays out on the width it is given
  instead of the screen's, so it no longer spills to the right and the bottom. The list of views
  moves into its « Views » sheet, the text goes above the drawing and the drawing is fitted again
  when its box shrinks (coreloom-ui#81, ported by hand: the installed copies carry `highlighted`,
  which coreloom-ui doesn't have yet).
- 18f2392: Model calls (rule proposals, file import, connection test) no longer fail with "Something went wrong" when the model takes more than 10 seconds: the browser now waits for the API, which bounds each call itself and answers a timeout reason.
- 61a5d19: LLM provider settings keep the chosen provider and model without Save (a new key or server URL
  still waits for Save). `GET /llm/providers` no longer starts the `claude` binary for an account that
  never connected Claude. Claude sign-in: the URL is read in full even when printed in pieces, a
  binary that prints none within 30 s fails with `timeout`, and output past the size limit reads as
  `unknown` instead of `timeout`. Subscription screens announce their status and show why Test is
  disabled.
- c8df8ae: Agent conventions are picked for a merge in the list itself: each row has a checkbox, and a bar shows how many are picked with the Merge action. The Merge button of the page header and the picker inside the dialog are gone.
- c49b2b2: Every coreloom-ui component of the web app is back on the registry's current version: the highlighted elements and the concurrent regions of a state diagram now come from coreloom-ui, where they were added, and the chat widget is the published one.
- dcf16f1: Send signed-out visitors to the sign-in page instead of crashing: the signed-in area now checks the session before any page loads, comes back to the requested page after signing in, and returns to sign-in when the session expires (any 401 from the API).
- 0d1aa33: In the review of a skill's copy, choosing a file in the tree no longer scrolls the dialog: the scan's verdict above the files stays in view, and only the files scroll to the one chosen.
- 29dbd44: Reviewing a skill's copy: the dialog is wider, the scan and the model's reading sit in a column
  beside the files on a wide screen (above them otherwise), and the admin can fold that column away
  to give the files the whole width.
- 048560a: A skill's sheet reads in one glance: the admin's tools (tags, copies, stopping the suggestion) move to
  an Administration tab, with stopping the suggestion last and set apart; the facts no longer repeat
  the tags and leave out an empty diagram list; audit dates use the body font and the tag chips are
  smaller.
- 0fa0de3: Type-safety cleanup: removed unsafe `as Type` casts in the avatar controller, i18n language detection, notes editing, TanStack Query hooks, and the app bootstrap, replacing them with real type guards. Also fixes a silent fallback where an unrecognized avatar file extension would serve `application/octet-stream` instead of a real check, and removes a no-op exception handler override.
- ec0489a: UML fixes from coreloom-ui:
  
  - Lines no longer blink or vanish while a box is dragged.
  - A name with brackets, such as "Order (v2)", no longer turns a PlantUML diagram into a use case diagram and wipes it out.
  - "#42" in a PlantUML name, note or transition stays in the text instead of being read as a colour.
  - The ER template reads in PlantUML: an entity without attributes, and an entity's quoted name.
  - Mermaid flowchart text with brackets, braces or a pipe reads; quotes in Mermaid class and ER names show as quotes, not `#quot;`.
  - After Add > Note, focus goes to the note's text.
  - A Mermaid activity diagram no longer offers Note, which Mermaid can't keep.
- ffb4ec0: The browser tab shows Coreloom UML's mark.
- 9ff1aee: Agent conventions: the files of a generation show a badge for settings and configuration files as
  they do for pointers, and a downloaded file gets the MIME type of its extension (JSON, TOML,
  JavaScript, plain text) instead of Markdown for all of them.
- ec09d5d: Pages use more of a large screen: the content area now stops at 1600px instead of 1200px, and the
  architecture list shows a fourth column on very wide screens. In a project's code tab, the views
  and the map they read share one row, the diagram is as tall as the window and stays in view while
  its links or findings scroll, and a long list of findings flows into two columns. The settings
  forms keep a readable width, and a project's tabs scroll on a narrow screen instead of widening
  the page.
- Updated dependencies [1cebc8b]
- Updated dependencies [e992f9c]
- Updated dependencies [a580df0]
- Updated dependencies [8ccf1cf]
- Updated dependencies [e941f65]
- Updated dependencies [dea89e4]
- Updated dependencies [438949b]
- Updated dependencies [19f15df]
- Updated dependencies [1c17dba]
- Updated dependencies [1639e4c]
- Updated dependencies [d93a1cf]
- Updated dependencies [7871b4b]
- Updated dependencies [6d3ebf4]
- Updated dependencies [b87c6e1]
- Updated dependencies [5525ea1]
- Updated dependencies [e87b192]
- Updated dependencies [752475b]
- Updated dependencies [4c651cd]
- Updated dependencies [507f402]
- Updated dependencies [5d991bf]
- Updated dependencies [c807155]
- Updated dependencies [5f83360]
- Updated dependencies [6e566c5]
- Updated dependencies [4e03f08]
- Updated dependencies [53fa400]
- Updated dependencies [be3f13b]
- Updated dependencies [6e7dc68]
- Updated dependencies [fdc2539]
- Updated dependencies [5d991bf]
- Updated dependencies [5b915aa]
- Updated dependencies [0985603]
- Updated dependencies [dd48a8a]
- Updated dependencies [ea62718]
- Updated dependencies [59443f3]
- Updated dependencies [19362fb]
- Updated dependencies [168eec8]
- Updated dependencies [60da17f]
- Updated dependencies [986c163]
- Updated dependencies [6d07383]
- Updated dependencies [64b223c]
- Updated dependencies [3e1ca12]
- Updated dependencies [2bef10b]
- Updated dependencies [bc05f7a]
- Updated dependencies [dade74e]
- Updated dependencies [3129f95]
- Updated dependencies [b57eaa1]
- Updated dependencies [44a0f2b]
- Updated dependencies [676bf0b]
- Updated dependencies [82512f7]
- Updated dependencies [90b2fdc]
- Updated dependencies [5c0703d]
- Updated dependencies [676bf0b]
- Updated dependencies [b50626f]
- Updated dependencies [8625e1c]
- Updated dependencies [e80ee04]
- Updated dependencies [0284957]
- Updated dependencies [77531c8]
- Updated dependencies [b0c7418]
- Updated dependencies [191017d]
- Updated dependencies [d0683b6]
- Updated dependencies [0615f80]
- Updated dependencies [15c93fc]
- Updated dependencies [c0c6b67]
- Updated dependencies [9c7c7ba]
- Updated dependencies [587d19b]
- Updated dependencies [bc229e6]
- Updated dependencies [fe5ddb3]
- Updated dependencies [2025c8c]
- Updated dependencies [f399d1e]
- Updated dependencies [61a5d19]
- Updated dependencies [cf2df6d]
- Updated dependencies [676bf0b]
- Updated dependencies [8a91963]
- Updated dependencies [6458237]
- Updated dependencies [39d6030]
- Updated dependencies [e2d2a2d]
- Updated dependencies [b5d0b7f]
- Updated dependencies [3015e11]
- Updated dependencies [aa09083]
- Updated dependencies [42d01dd]
- Updated dependencies [3ea8692]
- Updated dependencies [6ecfbef]
- Updated dependencies [93f26ea]
- Updated dependencies [f45234b]
- Updated dependencies [457fee8]
- Updated dependencies [457fee8]
- Updated dependencies [d500a9a]
- Updated dependencies [acf8909]
- Updated dependencies [df45b81]
- Updated dependencies [174ee4c]
- Updated dependencies [4d6a0b6]
- Updated dependencies [ca8f4b2]
- Updated dependencies [2d5ea72]
- Updated dependencies [0401e3b]
- Updated dependencies [2c3cf41]
- Updated dependencies [ecd0fa9]
- Updated dependencies [9b6c3fe]
- Updated dependencies [93506e4]
- Updated dependencies [001f057]
- Updated dependencies [bb3a208]
- Updated dependencies [4fcfdaf]
- Updated dependencies [bb3a208]
- Updated dependencies [81cfd28]
- Updated dependencies [54f23d1]
- Updated dependencies [58fb73d]
- Updated dependencies [18f084c]
- Updated dependencies [43ec4f2]
- Updated dependencies [966c9e2]
- Updated dependencies [2b23da9]
- Updated dependencies [d2c14d7]
- Updated dependencies [361a22f]
- Updated dependencies [cd8e857]
- Updated dependencies [5893a5e]
- Updated dependencies [aed179e]
- Updated dependencies [c888ba6]
- Updated dependencies [c888ba6]
- Updated dependencies [c888ba6]
- Updated dependencies [0fa0de3]
- Updated dependencies [88c2ca1]
- Updated dependencies [140feb1]
- Updated dependencies [60da17f]
- Updated dependencies [1353ea3]
- Updated dependencies [f1af83d]
- Updated dependencies [880e321]
- Updated dependencies [55b2d6e]
  - @coreloom-uml/api@0.2.0
