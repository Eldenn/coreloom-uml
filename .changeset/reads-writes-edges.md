---
'@coreloom-uml/api': patch
'@coreloom-uml/cli': patch
---

Code maps now hold `reads` and `writes` edges: a function or method that reads or writes a table through Lucid, TypeORM or Prisma is linked to that table, in maps imported from GitHub (behind the `code-graph` flag) and in maps sent by `map push`.
