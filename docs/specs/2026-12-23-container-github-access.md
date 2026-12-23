# The development container is signed in to GitHub from `pull`

**Goal.** After `coreloom-uml pull` on the owner's machine, the development container's `gh` and
`git push` work as soon as it opens, without `login --github` in each container.

**Approach.** The container keeps its GitHub key in a Docker volume. That volume is now named after
the instance and the project (`coreloom-uml-github-<host>-<port>-<project id>`), so the CLI can fill
it before the container exists. When a pulled generation holds a container with the GitHub CLI, `pull`
ends by looking into the volume. Without a key the instance still accepts, it opens the approval page
of `login --github`, then writes the key and the commit identity into the volume.

**Set aside**

- *A folder of the owner's home mounted in the container*: the key would sit in a plain file of the
  home, and the folder has to exist before the container does, which no command does on every system.
- *Sign-in started by the container*: one approval for each container.
- *A volume per repository*: the files do not know which repository of the project they land in.
- *No approval at all*: a key that only reads conventions would be enough to write on GitHub.

**Rules**

- The owner always approves in the browser, once per project and machine, then every 90 days.
- Only for an instance the owner chose: one `login` connected, or named by `--api-url` or
  `CORELOOM_UML_API_URL`. Never one that only the committed manifest names.
- The volume and the address in the files must be those of the instance and project pulled: an instance
  must not reach the key of another one.
- What the volume holds is not trusted: an agent can write it.
- The key never appears in an argument, the environment, the output or a file of the host.
- The Docker image is the one in the CLI's own code, never one the instance sends. The helper
  containers have no network and see that volume only.
- Files first: whatever fails here is a warning, and `pull` keeps its exit code.
- Without a terminal, with `--yes`, or without Docker, `pull` says what to run and asks nothing. Without Docker
  but with `CORELOOM_UML_API_URL` set to the container's address, it takes itself to be in the container
  and says nothing.

**What it costs.** Every container of the project on the machine shares the key: revoking it stops
them all. An agent in one can read or replace what the volume holds, as it could before for its own.
A key opens one repository, so a project whose code lives in several has one of them signed in at a time.
Volumes named the old way are no longer mounted: a container signed in with 0.4.0 signs in again.

**Steps**, each with its tests first

1. API: a project's id in the inputs of its generation.
2. Catalog: the volume's name, the advice, `CATALOG_VERSION` 0.31.0. Without a project or an address
   the container can use, the volume stays per container.
3. CLI: `container-access.ts`, called at the end of `pull`.
4. Web: the tool's card and the approval page say so.
5. Docs and changeset, all test suites, a run with a real Docker volume, an independent review.
