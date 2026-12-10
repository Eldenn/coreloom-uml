---
'@coreloom-uml/api': patch
---

The API and its queue workers keep reconnecting to Redis instead of giving up after ten tries: a worker started before Redis answered stayed up without ever running a job.
