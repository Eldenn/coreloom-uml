---
'@coreloom-uml/api': patch
---

An architecture operation on an element or a relation created by the same proposal (an update, a deprecation, a relation's removal) can now be accepted once that creation is, and turns stale when the target is edited by hand in between. A refused text-only update of such a target blocks only while the target stays as it was when its creation was accepted, and no longer blocks once a target that did not exist when it was refused is made by hand.
