/**
 * The catalog's version, stored on every generation (`catalog_version`) to know which
 * rule packs and templates produced it. Always equal to `version` in this package's
 * `package.json` (a test checks it): bump both together whenever a rule pack, a line,
 * a template or the renderer changes its output.
 */
export const CATALOG_VERSION = '0.33.0'

/**
 * The `@coreloom-uml/cli` version the generated CI workflow pins: the first one that reads
 * `.coreloom/uml.json`. Raise it (with `CATALOG_VERSION`) only when the workflow needs something a later CLI brought.
 */
export const CLI_CHECK_VERSION = '0.6.0'

/**
 * The `@coreloom-uml/cli` version the development container installs to sign `gh` and Git in: the
 * first one that reads `.coreloom/uml.json`. Raise it, with `CATALOG_VERSION`, only when the
 * container needs something a later CLI brought.
 */
export const GITHUB_CLI_VERSION_NEEDED = '0.6.0'
