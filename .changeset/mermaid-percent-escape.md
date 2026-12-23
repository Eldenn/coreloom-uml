---
'@coreloom-uml/api': patch
'@coreloom-uml/web': patch
---

Mermaid text written from a diagram keeps the texts that hold `%%`. Read back, such a label was cut at the `%%`, and a note or a state description that started with it was lost, since `%%` starts a comment.

Each `%` of a run of two or more is now written `#37;`, which Mermaid shows as `%`. A text that already holds `#37;` is written with `#35;37#59;` in its place, which Mermaid shows as `#37;`. Reading the text back gives the original in both cases.

What users see:
- The Mermaid text shown in the editor's text panel, served by the API's text source and given to agents by MCP `get_diagram`, holds `#37;` where the diagram's texts hold `%%`. A lone `%`, and every diagram without `%%` or such a code, are written as before.
- The label, description and technology of a C4 element, and a title written in the front matter, keep their `%%`: Mermaid shows it there and does not decode `#37;`. A front-matter title that starts with `%%` is quoted.
- In those C4 texts, a literal `#37;` and a `%%{` are still encoded, and Mermaid shows their codes instead of the characters. They read back unchanged.
- The label of a sequence block that holds `%%` can show a broken code, since Mermaid may wrap the label in the middle of it (`alt x%%%`).
- `#37;` in Mermaid text written by hand is read as `%`, as Mermaid shows it, but in the C4 texts above, where Mermaid shows the code. `%%` between quotes is read as text.
- The ids of a flowchart (activity, use case, component, deployment and package diagrams) are written as they are, but for an id that holds `%%{`: Mermaid refuses that diagram rather than run a directive.
- The line that keeps the positions can no longer carry a Mermaid directive: a `%%{` in an id is written `%%\u007b` there.
- A protected class member whose text starts with `37;` or `35;` is written with a space after its `#`.
- A label stored with a literal `#37;` (for example from a Mermaid file imported before this change) is now shown as `#37;` by Mermaid. Such labels are rare and are not migrated.
