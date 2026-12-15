---
'@coreloom-uml/api': minor
---

Let coding agents propose changes to a project's architecture model over MCP. With `architecture-model` and `architecture-agents` on, a token with `write` sees `propose_architecture_change`, which stores a batch of operations as a proposal the owner reviews one by one (tagged with the token's name, never its value): a batch the checks refuse, or that holds a value looking like a secret, is a tool error and nothing is stored, and an operation already waiting or refused is left out and named in the answer. `list_architecture_proposals` (`read` is enough) answers the proposals still waiting and those settled in the last 30 days, with each operation's status. `get_model` and `get_element` never show a pending operation. `propose_decision` takes `elementKeys`, the keys of the model elements a decision is about; a key that is not one is refused.
