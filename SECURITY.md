# Security policy

## Supported versions

Fixes are made on `main` and shipped in the next release. Older releases get no fixes.

| Version        | Supported |
| -------------- | --------- |
| Latest release | Yes       |
| Older releases | No        |

## Reporting a vulnerability

Please don't open a public issue. Report it privately through GitHub:
[**Report a vulnerability**](https://github.com/Eldenn/coreloom-uml/security/advisories/new).

Say what is affected (the API, the web app, the CLI, a sandbox), the version or commit, and how to
reproduce it. You will get an answer within a week. Once it's fixed, the release notes credit you
(unless you prefer not).

## What's in scope

Coreloom UML stores LLM keys, runs untrusted code in sandboxes and installs third-party skills, so
these matter most:

- A saved LLM key or a tool secret that is returned, logged, traced, or that reaches a sandbox or a
  generated file.
- An escape from a sandbox, or a sandbox that reaches the network while a model drives it.
- One account reading or changing another account's work.
- A skill installed without having been scanned and approved.
- HTML or script injection through rendered content (diagrams, Markdown, the assistant's messages).

The README's [Security](README.md#security) section says how each of these is guarded.

## Out of scope

How you deploy it is yours: the secrets, network and backups of your own instance, and the model
provider you connect.
