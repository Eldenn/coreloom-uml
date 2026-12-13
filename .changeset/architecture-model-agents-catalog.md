---
---

The catalog writes a project's architecture model at the top of the `Architecture` section of AGENTS.md: its systems, its containers with their technology, the relations between them (stored, or implied by inner ones) and the deprecated elements under "Do not add new calls to:", at most `MODEL_ITEMS_MAX` of each, every label inert. A project without a model renders the same bytes as before. The diagram assistant's prompt (`@coreloom-uml/llm`) carries the model's keys in a `<model>` block after the design.
