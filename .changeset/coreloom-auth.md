---
'@coreloom-uml/api': minor
'@coreloom-uml/web': minor
---

Sign in with Coreloom Auth, one account for all your Coreloom apps. Set `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET` (with `SESSION_DRIVER=redis` and `API_URL`) to use it: accounts then have no password in the app, signing out closes the other Coreloom apps too, and an account whose email was verified is found again. Without them, nothing changes. A page of another site can no longer change anything with your session.
