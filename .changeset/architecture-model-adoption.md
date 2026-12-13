---
'@coreloom-uml/api': minor
---

Bring the architectures that existed before the architecture model into it, behind the `architecture-model` flag: `GET /projects/:id/model/adoption` analyses the project's unlinked architectures (`adoptionPlan`: the elements and relations their views propose, the ids drawn as different things, the ids that cannot be keys, the sequence participants that would link) and writes nothing; `POST /projects/:id/model/adoption/items` settles one item at a time (create an element, link a box to the model's element, or rename an id in one view with its code links, findings and decision parts); `POST /architectures/:id/model-link` links an architecture once it draws no id as two things (409 with the collisions otherwise), writes its views back into the model and indexes them.
