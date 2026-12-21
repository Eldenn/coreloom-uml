---
'@coreloom-uml/api': patch
'@coreloom-uml/web': patch
---

Mermaid text written from a diagram keeps the texts that hold `%%`. Read back, such a label was cut at the `%%`, and a note or a state description that started with it was lost, since `%%` starts a comment.

Each `%` of a run of two or more is now written `#37;`, which Mermaid shows as `%`. A text that already holds `#37;` is written with `#35;37#59;` in its place, so that it is shown and read back as typed.

What users see:
- The Mermaid text shown in the editor's text panel, served by the API's text source and given to agents by MCP `get_diagram`, holds `#37;` where the diagram's texts hold `%%`. A lone `%` and every diagram without `%%` or `#37;` are written as before.
- The label, description and technology of a C4 element, and a title written in the front matter, keep their `%%`: Mermaid shows it there, and shows `#37;` undecoded. A front-matter title that starts with `%%` is quoted.
- `#37;` in Mermaid text written by hand is read as `%`, and `%%` between quotes is read as text, as Mermaid shows them.
- A label stored with a literal `#37;` (for example from a Mermaid file imported before this change) is now shown as `#37;` by Mermaid. Such labels are rare and are not migrated.
