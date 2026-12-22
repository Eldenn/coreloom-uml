---
name: "workflow-bug-fix"
description: "Use when something that exists is broken."
---

# Bug fix

Follow the steps below in order, one at a time, and say which step you are starting. The rules of AGENTS.md hold at every step. Do not skip a step or a check: when you cannot do one, stop and ask the person. When a step's agent cannot write files, save for it the document it hands back.

Starts when: A ticket or a person reports a bug.

## 1. Prepare

> Create the branch, or the worktree, this work happens in, and do every later step from there.

Next: step 2.

## 2. Reproduce

Agent: **Senior Developer**. Run this step with the `senior-developer` agent when your tool can start one; otherwise read `.claude/agents/senior-developer.md` first and act as it says.

> Find the smallest way to make the bug happen, and write a test that fails because of it.

Next: step 3.

## 3. Fix

Agent: **Senior Developer**. Run this step with the `senior-developer` agent when your tool can start one; otherwise read `.claude/agents/senior-developer.md` first and act as it says.

> Fix the cause, not the symptom, until that test passes.

Next: step 4.

## 4. Check: Tests

Run `pnpm test`.

- It passes: go to step 5.
- It fails: go back to step 3, at most 3 times. After that, stop and ask the person.

## 5. Open the pull request

> Push the branch, open a pull request linked to the ticket, and say in the ticket what was done.

Next: the end.

## End: End

Hand back: A pull request with the fix and its test.
