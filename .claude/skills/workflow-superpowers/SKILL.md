---
name: "workflow-superpowers"
description: "Use when the idea is still vague and has to be discussed before it is built."
---

# Superpowers

Follow the steps below in order, one at a time, and say which step you are starting. The rules of AGENTS.md hold at every step. Do not skip a step or a check: when you cannot do one, stop and ask the person. When a step's agent cannot write files, save for it the document it hands back.

Starts when: Someone has an idea to build.

## 1. Brainstorm

> Ask the person questions, one at a time, until you can say what they want and why. Then write the design in `docs/specs/`.

Next: step 2.

## 2. Check: Design approved

Stop and ask the person: Is this the design you want? Wait for their answer; never answer for them.

- They agree: go to step 3.
- They do not: go back to step 1.

## 3. Write the plan

> Read the request and the code it touches. Write in `docs/plans/` what will change, where, in which order, and how it will be checked. Change no other file.

Next: step 4.

## 4. Check: Plan approved

Stop and ask the person: Is this plan right? Wait for their answer; never answer for them.

- They agree: go to step 5.
- They do not: go back to step 3.

## 5. Set up a worktree

> Create the branch, or the worktree, this work happens in, and do every later step from there.

Next: step 6.

## 6. Build test first

Agent: **Senior Developer**. Run this step with the `senior-developer` agent when your tool can start one; otherwise read `.claude/agents/senior-developer.md` first and act as it says.

> Take the plan's tasks one by one: write a failing test, then the least code that makes it pass, then commit.

Next: step 7.

## 7. Check: Tests

Run `pnpm test`.

- It passes: go to step 8.
- It fails: go back to step 6, at most 3 times. After that, stop and ask the person.

## 8. Review

Agent: **Code Reviewer**. Run this step with the `code-reviewer` agent when your tool can start one; otherwise read `.claude/agents/code-reviewer.md` first and act as it says.

> Read the whole change against what was agreed. List what is wrong or missing, each with its file and line. Fix nothing.

Next: step 9.

## 9. Check: Review settled

Stop and ask the person: Is the review settled? Wait for their answer; never answer for them.

- They agree: go to step 10.
- They do not: go back to step 6.

## 10. Finish the branch

> Push the branch, open a pull request linked to the ticket, and say in the ticket what was done.

Next: the end.

## End: End

Hand back: A branch ready to merge.
