---
'@coreloom-uml/api': patch
---

The API refuses to start in production when the default account's email or password is made of spaces only, and a start that fails now exits with a non-zero code instead of 0.
