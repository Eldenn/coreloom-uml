---
'@coreloom-uml/api': minor
'@coreloom-uml/web': minor
---

The requirements' verdicts and the rules found in the code now run as jobs of the owner's model (`ai_runs`, on a new `ai` queue listened to by the default queue worker): the Design tab starts a run, follows what it spent against its cap, can stop it, and can be left and found again, instead of driving a review session from the browser one request at a time. The rules a run finds are stored until the owner accepts one (it becomes a requirement, its code keys linked) or deletes them, so leaving or reloading the page no longer loses them. The routes that opened, reopened, judged in and ended a review session from the browser are gone.
