---
'@coreloom-uml/web': minor
---

Add generated views and the drill-down to the shared architecture model. A system's sheet in the Model tab opens its "Context of …" and "Containers of …" views, generated in the browser from the project's model, laid out automatically, read only and never stored; "Save as a view" makes one a view of a linked architecture of the project. In the editor of a linked architecture, opening a system or a container (double click or Open detailed view) opens the project's view of the level below that draws it, else a system's generated containers, and a breadcrumb in the editor climbs back.
