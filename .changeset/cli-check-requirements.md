---
"@coreloom-uml/cli": minor
---

`check --requirements` reads the latest verdict of each requirement of a project and exits with 6 when a `must` requirement is `not_met` (`--fail-on partial` adds `partial`; an `undecidable` one fails only with `--fail-on-undecidable`, a `stale` one only with `--require-current`; one with no verdict or a verdict the owner dismissed never fails). `--json` prints one object, as `check --conformance` does. `check --conformance` is deprecated: it still works and exits as before, and prints the API's deprecation message as a warning on stderr.
