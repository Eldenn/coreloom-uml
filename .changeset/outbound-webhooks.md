---
'@coreloom-uml/api': minor
---

Outbound webhooks per project (behind `architecture-agents`): signed calls when a coding agent proposes a decision or the owner reviews one, with a delivery log. Set `WEBHOOK_SECRETS_ENCRYPTION_KEYS` on the API and the queue worker before turning the flag on.
