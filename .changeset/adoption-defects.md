---
'@coreloom-uml/api': patch
'@coreloom-uml/web': patch
---

Bringing existing views into the architecture model: a view that draws a model element with another shape than the model's, a plain box included, is now listed as a difference, and a plain box written out no longer counts as one. The confirmation of an architecture's link shows only the differences that concern that architecture. An item about a view linked or deleted meanwhile is refused with the code `view_not_found`, said in the owner's language, and a refusal code added to the API without its translation now fails the web app's type check.
