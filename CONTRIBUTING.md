# Contributing to Coreloom UML

Thanks for taking the time. Bug reports, fixes and new features are all welcome.

## Before you start

- **Bugs:** open an issue with the [bug form](https://github.com/Eldenn/coreloom-uml/issues/new?template=bug_report.yml).
  The steps to reproduce it, from a new project, get it fixed fastest.
- **New features:** open a
  [request](https://github.com/Eldenn/coreloom-uml/issues/new?template=feature_request.yml) first, so
  we agree on what it does before you write it.
- **Security issues:** never in a public issue. See [`SECURITY.md`](SECURITY.md).

Small fixes (a typo, a broken link, an obvious bug) can go straight to a pull request.

## Set up

Node and pnpm are pinned in `mise.toml` (`mise install`). The README's
[Quick start](README.md#quick-start) brings the app up with its services (PostgreSQL, Redis,
Mailpit and RustFS).

The commands you will use most:

```bash
pnpm dev                     # the API and the web app
pnpm lint                    # Biome for apps/api, ESLint + Prettier for apps/web
pnpm check-types             # every workspace
pnpm test                    # every workspace
pnpm changeset               # describe your change for the changelog
```

## Making a change

[`AGENTS.md`](AGENTS.md) holds the conventions of this code base: they are its style guide, whether
a person or a coding agent writes the code. In short:

- **English only** in everything committed: code, comments, messages and scripts.
- **Exact versions** for every tool and package: no `latest`, `^` or `~`.
- **In `apps/api`:** kebab-case file names, folders by domain, no repeated literals.
- **In `apps/web`:** components come from the coreloom-ui registry, and its rules prevail
  (`apps/web/AGENTS.md`).

## Changesets

Every pull request has a changeset: CI fails without one. Run `pnpm changeset`, pick the packages
and the bump, and say what changes for someone who runs the app. For a change with no user-facing
effect, `pnpm changeset add --empty`. Don't edit `CHANGELOG.md` or a `version`: the release writes
them. [Releases and production](docs/deploying.md#releases-and-production) has the whole picture.

## Commits and pull requests

- Commit messages and pull request titles follow
  [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):
  `feat: a NestJS extractor for code maps`, `fix: keep the session after a password change`.
  Pull requests are squash-merged, so the title becomes the commit on `main`.
- Fork the repository and branch off `main`.
- Before opening the pull request, `pnpm lint`, `pnpm check-types` and `pnpm test` must pass
  locally. CI runs the same checks.
- Fill in the pull request template: what changes and why, and how you checked it.
- Keep a pull request to one change.

## Branch protection

`main` is protected by the ruleset in [`.github/rulesets/main.json`](.github/rulesets/main.json):
changes arrive by pull request, squash-merged, on a branch that is up to date with `main`, with the
`ci`, `harbor-classes` and `require-changeset` checks green; nobody force-pushes or deletes the
branch. After editing the file, apply it:

```bash
gh api -X PUT repos/Eldenn/coreloom-uml/rulesets/29124579 --input .github/rulesets/main.json
```

The checks are required by name: when a job's name changes in `.github/workflows/`, change the
ruleset in the same pull request.

## License

By contributing, you agree that your contributions are licensed under the project's
[MIT License](LICENSE), the same license the project is distributed under.

Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).
