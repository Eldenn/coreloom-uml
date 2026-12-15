---
'@coreloom-uml/api': minor
---

Link the C4 and sequence views of an architecture created in a project to the project's architecture model, behind the `architecture-model` flag: they are read through the model, their saves write what changed back to it in the same transaction, and `PUT /projects/:id/model/elements/:elementId/key` renames an element's key in every linked view with their code links, review findings and decision parts.
