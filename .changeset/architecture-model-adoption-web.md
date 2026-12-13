---
'@coreloom-uml/web': minor
---

Add a "Bring existing views in" panel to the Model tab, shown while the project has architectures not linked to its model: the elements their views propose (each with the views it comes from), the ids drawn as different things with every reading and its views, the ids that cannot be keys, the attributes drawn more than one way, the sequence participants that will link and the views that do not read. Each item is settled on its own (create the element, from the view of the owner's choice for an id drawn two ways; link a view to the model's element; rename an id in one view), and each architecture has a "Link this architecture" button, disabled with its blocking keys listed while a collision remains, which shows the warnings of its link. Nothing is decided for the owner.
