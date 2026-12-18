---
'@coreloom-uml/api': patch
'@coreloom-uml/web': patch
---

PlantUML text written from a diagram no longer lets PlantUML's preprocessor act on a title, a label, a note, a member or an id. Without the escape, PlantUML would run the builtin functions (`%getenv(…)`, `%load_json(…)`, `%date()`), the directives (`!include`, `!define`…) and the Python interpolation of PlantUML's development versions (`!{…}`).

Every `%`, every `!` and every `&#` in those texts is now written as `&#37;`, `&#33;` and `&#38;#`. PlantUML shows these as the original characters, and reading the text back as PlantUML gives the original text, except that line ends come back as `\n`.

What users see:
- The PlantUML text shown in the editor's text panel, served by the API's text source and given to agents by MCP `get_diagram`, now holds `&#37;`, `&#33;` and `&#38;#` wherever the diagram's texts hold `%`, `!` or `&#`. For example, a title "100% done!" is written `title 100&#37; done&#33;`.
- `\r` and `\r\n` in a text are written as `\n`, and a lone `\r` no longer starts a new line in the written file.
- A label stored with a literal `&#37;` (for example from a PlantUML file imported before this change) is now written as `&#38;#37;`, so PlantUML shows `&#37;`. Such labels are rare and are not migrated.
