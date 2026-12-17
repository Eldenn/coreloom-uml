---
'@coreloom-uml/api': patch
'@coreloom-uml/web': patch
---

PlantUML text written from a diagram no longer lets PlantUML's preprocessor act on what a title, a label, a note, a member or an id says: `%` (as in `%getenv(…)`, `%load_json(…)`, `%date()`), a `!` that starts a line (`!include`, `!define`…) and `&#` are written as `&#37;`, `&#33;` and `&#38;#`, which PlantUML shows as the same characters, and read back as they were. A lone carriage return in a text no longer starts a new line in the written file.
