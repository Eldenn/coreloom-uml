---
'@coreloom-uml/api': patch
---

An architecture operation on an element or a relation created by the same proposal (an update, a deprecation, a relation's removal) can now be accepted once that creation is, and turns stale when the target is edited by hand in between. A refused text-only update whose target did not exist yet takes the target's state as its condition the first time the target exists, whoever made it, and then keeps the same update out while the target stays as it was.
