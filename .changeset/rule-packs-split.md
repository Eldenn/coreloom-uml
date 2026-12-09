---
"@coreloom-uml/api": patch
---

The two largest rule packs are split. The Node.js back end leaves its database groups to a new
"Databases" pack and its authentication and web security groups to "Back end: authentication and
web security". The React front end keeps components, framework and server data; markup,
accessibility and front-end security go to "Front end: markup, accessibility and security", and
build tools, tests and delivery to "Front end: tools, tests and delivery". Slots, rule ids and
section names are unchanged. `CATALOG_VERSION` is 0.24.0.
