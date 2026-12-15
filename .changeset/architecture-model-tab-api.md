---
'@coreloom-uml/api': minor
---

Give each element of a project's architecture model a sheet, behind the `architecture-model` flag: `GET /projects/:id/model/elements/:elementId` answers its relations in both directions, its parent and children and the views it appears in (from the new `model_view_elements` index, kept by every content write of a view and rebuilt by `node ace model:reindex`), and `GET …/elements/:elementId/impact` and `GET …/relations/:relationId/impact` say what a deletion or a key change takes. Deleting an element or a relation, or relabelling a relation, now rewrites the linked views that draw it in the same transaction (`version + 1`), and those routes answer the views rewritten. Projects count their model elements (`modelElementCount`).
