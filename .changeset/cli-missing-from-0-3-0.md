---
"@coreloom-uml/cli": minor
---

This version brings what the changelog of 0.3.0 announces but the 0.3.0 package on npm does not hold, because it was published before these changes were merged: `check --requirements` (with `--fail-on partial`, `--fail-on-undecidable`, `--require-current` and exit code 6), the deprecation warning of `check --conformance`, and the `reads` and `writes` edges in the maps sent by `map push`. If your CI runs `check --requirements`, pin 0.4.0 or later.
