# Tasks page — design (2026-12-21)

Status: approved by the owner on 2026-12-21.

## Goal

The admin sees every background job on one page, searches them, and stops, deletes or retries them.
The header's panel only shows what runs, waits or ended in the last minutes, and acts on nothing.

## Decisions

- `/tasks`, admin only (404 from the API otherwise): every queue, mails and scheduled runs included,
  searched by name or id, filtered by state and queue. A job's data and its error message are never
  answered (they may hold an address or a secret), only the error's class name.
- **Stop** a running job at its next safe point, never retried after. The API writes a Redis key, the
  worker running the job polls it (`stoppable`) and aborts the signal the job's services check.
  Only the long jobs take it.
- **Delete** a waiting or ended job, one or several. What a waiting job leaves behind is settled: a
  pending code map, a convention test and its slot, a webhook delivery, the slot of a refresh. A
  scheduled run not due yet is refused: deleting it would break its schedule.
- **Retry** a failed or stopped job, only where running it again does something.

## Approaches

- **A. A page over BullMQ with a stop the jobs cooperate in (chosen).**
- B. Embed bull-board: shows the jobs' data and settles nothing.
- C. Kill the worker: stops the other jobs it runs too.

## Limits

The newest `TASKS_LIMITS.perQueueState` jobs of each queue and state are read; the screen says so when
there are more, and an exact id is always found.
