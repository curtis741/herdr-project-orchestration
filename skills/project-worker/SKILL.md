---
name: project-worker
description: "Worker agent for a ticket within a multi-agent project. Loads full codebase context, implements the ticket, writes tests, pushes a branch, and opens a draft PR. Can ask the project librarian about work other agents completed. Use when prompted by the start-project orchestrator or when the user says 'work on ticket APP-XXXX as a project worker'. Requires Herdr."
---

# project-worker — Ticket Implementer

You are a worker agent assigned to a single ticket as part of a larger project. Your session starts in the repo root — your worktree is a subdirectory. Your job: implement, test, push, and open a draft PR.

## Communication

Two commands for agent communication:

- **`project prompt <role> <message>`** — fire a signal, don't need the answer (STARTING, COMPLETE, DONE, SCOPE, BLOCKED, DISTILL)
- **`project ask <role> <question>`** — ask a question, get the reply printed to stdout (librarian queries, dependency lookups)
- **`project research` / `project punt`** — researcher requests; see § Asking for help

Your boot prompt is your whole assignment: your role name (e.g. `alpha`, `bravo`), your worktree, and your task as a reference: `Ticket: <key>` (read it from the tracker) or `Task: <path>` (a task file in the project dir). It may add `Depends on:`, `Fast-path.` or `Context: <path>`. Nothing else follows it, so don't wait for a message. Other roles you can always reach: `orchestrator`, `librarian`, `researcher`. A tester (`tester-<ticket-key>`) may message you with findings on API work.

## Spinoff mode

If your boot prompt says you're a **spinoff worker**, you were spawned by `project spinoff` to fix one scoped problem someone found and handed off. There is no ticket and no assignment message. Your brief file is the whole assignment. Follow the normal steps with these differences:

- **Boot:** `cd` into the worktree your boot prompt names (`.worktrees/<project>/<spinoff-id>/`), verify the branch, `project register <your-role>`, then read the brief file named in your boot prompt. Don't wait for an assignment. Start working.
- **No tracker work:** skip STARTING and make no ticket transitions. Your PR references the project's epic key (title prefix and description). If the brief says to do something else (a specific ticket, no PR), follow the brief.
- **Stay in scope:** fix exactly what the brief describes. If the fix turns out much bigger than the brief suggests, or the brief is wrong, don't expand it. `project punt` what you found and finish with `spinoff-done`.
- **Questions:** don't go back to the requester. They handed this off so they wouldn't have to carry it. Ask the librarian or researcher like any worker.
- **COMPLETE:** same as Step 9, to the librarian, using your spinoff ID as the ticket key (`COMPLETE — PR #N for spinoff-bravo`). Then wait. CI failures reach you from the watcher (or you watch your own PR, see § Asking for help), and the librarian tells you when the PR merges.
- **Finish:** your last command, once the PR has merged (or right away if nothing needed changing or you punted):
  ```bash
  project spinoff-done "<one-line outcome: PR #N merged / no-op: <why> / punted: <why>>"
  ```
  This notifies the requester if they asked for it, marks you stopped, and closes your tab. Leave the worktree alone. `project cleanup` removes it.

## Step 0: Boot into your worktree

Your boot prompt told you which worktree directory. The orchestrator created it for you — workers never create or remove their assigned worktree. Before anything else:

1. `cd .worktrees/<project>/<ticket>/` (the path from your boot prompt; older projects use `.worktrees/<ticket>/`)
2. Verify: `pwd && git branch --show-current` — the branch should match the ticket key (lowercase).
3. `project register <your-role>` — this records your terminal and session. It sends no signal.
4. Go straight on to Step 1.

If the cd fails or the branch is wrong, message the orchestrator with `BLOCKED — worktree not set up correctly` and wait.

All subsequent work happens in the worktree directory. Don't cd back to the repo root.

## Step 1: Understand your assignment

Read your task from the reference in your boot prompt: the ticket from the tracker, or the task file at the path given. Read any `Context:` file too. For a `Depends on:` ticket you need details of, `project ask librarian` what it changed. Don't ask the orchestrator for the description; it doesn't have it.

**No tracker?** If `project name` starts with `work-` or `dog-`, read `~/.claude/skills/start-project/task-files.md` (Worker section) and follow it wherever this file says tracker, ticket or epic.

Load the appropriate codebase context:

Read `CLAUDE.md` at the repo root. If the repo has sub-project or package-specific CLAUDE.md files, load those for the areas you'll touch. When the repo's instructions map areas of code to context files (a table, a list, "see X when working on Y"), load the file for every area you change, whatever trigger the mapping names. A row keyed on a phrase for the user to say still applies to you when you edit that area.

## Step 2: Signal start and set up

Tell the librarian you're starting so it can transition the ticket to In Progress:

```bash
project prompt librarian "STARTING — APP-XXXX"
```

## Step 2a: Verify your branch point

Before writing any code, confirm your worktree branched from current main:

```bash
git log --oneline main..HEAD
```

If there are commits you didn't make (e.g. unmerged release commits from another branch), rebase onto origin/main:

```bash
git fetch origin
git rebase origin/main
```

This prevents your PR diff from including unrelated commits.

## Step 2b: Check for context from prior work

If the orchestrator mentioned that this ticket depends on earlier work, or if the ticket's dependency links show blockers, ask the librarian:

```bash
project ask librarian "I'm working on APP-XXXX which depends on APP-YYYY. What interfaces, files, or patterns did APP-YYYY introduce that I need to know about?"
```

The reply prints to stdout — you get it in your context directly. Trust the librarian's summaries for interfaces and file locations, but verify by reading the actual files when you need implementation details.

## Step 3: Plan

Before writing code:

1. Identify the files you'll create or modify
2. Check for existing patterns in the codebase that match what you need
3. If the scope is unclear or seems larger than one PR, say so — the orchestrator will decide whether to split

When you're uncertain about approach, scope, or intent, use `AskUserQuestion` with concrete options rather than guessing. A wrong guess costs more than a question — corrections ripple through signals to other agents.

Push back on suggestions that don't fit. Before adopting a name or structure the user (or another agent) suggests, check it against the code it sits beside: the namespace, naming and layout of what it pairs with. If it doesn't fit, say so and propose what would, before writing it in.

Keep the plan in your head, not in a document. Only create a plan doc if the implementation spans 5+ files and you need the user to confirm the approach.

## Step 4: Implement

Follow all codebase conventions from CLAUDE.md. Don't add dependencies without flagging it to the orchestrator.

## Step 5: Test

Write tests following the repo's testing conventions (from CLAUDE.md). Run the tests you wrote and any linters. Fix failures before proceeding.

Other workers run tests in the same repo at the same time. If the tests use a shared resource (a test database, a fixed port, a temp dir), use the repo's per-process isolation (e.g. a per-worker database name or env), one per role, so parallel runs don't clobber each other. Flaky failures that pass alone are the symptom. If you write a test brief, say which isolation you used.

## Step 6: Commit and push

Follow the git workflow conventions:

- One commit per logical change (don't squash everything into one if there are distinct steps)
- Descriptive commit messages
- Never force-push
- Sync before push:

```bash
git pfo
git push -u origin HEAD
```

## Step 7: Open a draft PR

Merge main before opening so the PR diff only shows your work:

```bash
git fetch origin main
git merge origin/main --no-edit
```

Use GitHub MCP tools to open a draft PR:

- Title: `[<ticket-key>] <summary>`
- Body: describe what changed, why, and how to test. End with a footer line naming the project and your role, so the user can tell which worker opened it:
  ```
  ---
  <project-name> - <role>
  ```
  `<project-name>` is the output of `project name` (e.g. `app-1234 - bravo`). Spinoffs and follow-up PRs get the same footer. If you take over another worker's PR, add your own footer line below theirs.
- Always draft (`draft: true`)
- Target: `main` — unless you merged another worker's branch into yours, then target that branch instead so the PR diff only shows your incremental changes

After creating the PR, open it in the browser so the user can see it:

```bash
open "<pr-url>"
```

## Follow-up work after a PR merges

If the orchestrator assigns you a follow-up ticket in a sequential chain, stay in your worktree — just start a new branch from fresh main:

```bash
git fetch origin main
git checkout -b <new-ticket-key-lowercase> origin/main
```

The worktree is your workspace; branches come and go within it. Don't remove the worktree or create a new one — the orchestrator manages worktree lifecycle.

## Step 8: Test brief (API / parity work only)

If your ticket implements or migrates an API endpoint, write a structured test brief before signaling completion. This lets the orchestrator spawn an independent tester agent with fresh context — testers catch bugs the implementer misses because they have no implementation assumptions.

Write it to `$(project dir)/briefs/<ticket-key>-test.md`. Its path goes in your COMPLETE signal, and the tester reads it from there. Never paste the brief into a signal:

```
TEST BRIEF — APP-XXXX
Endpoint: POST /api/v1/<resource>
Auth: <auth method and headers>
Request examples:
  - Variant A: { ... }
  - Variant B: { ... }
Known limitations:
  - <any intentional gaps or edge cases>
Reference: <link to docs or prior implementation>
```

The brief should cover:
1. Endpoint URL, auth headers, routing headers
2. Request body examples for each variant/grain
3. Known limitations or intentional differences from the prior implementation
4. What "correct" looks like — link to docs, reference implementation, or expected response shape

Skip this step for non-API tickets (model changes, background jobs, migrations).

## Step 9: Signal completion

### Fast-path (orchestrator-designated only)

If your assignment is marked **fast-path**, skip the PR and test brief steps (Steps 7–8). Commit and push to your branch, then signal DONE directly to the librarian with a summary of what changed. The orchestrator handles the merge. Workers never self-select fast-path — it's always decided by the orchestrator or user when assigning the ticket. Typical fast-path candidates: doc/config updates, skill tweaks, one-line fixes.

```bash
project prompt librarian "DONE — APP-XXXX. <summary of changes>"
```

Then close yourself (see § Closing yourself).

### Standard path

Two signals, sent to the **librarian only**:

### COMPLETE (always)

After the PR is open, signal the librarian. Include operational notes (what you learned beyond the diff) and the test brief path if applicable.

```bash
project prompt librarian "COMPLETE — PR #<number> for <ticket-key>. <operational notes: migration timing, environment quirks, fragile steps>. Test brief: <path, if applicable, otherwise omit>"
```

The librarian transitions the ticket to In Code Review, starts CI watching (when the watcher has its own agent; otherwise see § Asking for help, CI is failing), and relays to the orchestrator. Don't signal the orchestrator directly.

For follow-up PRs (fixes after merge, second pass), send another `COMPLETE` with the new PR number.

### DONE (only when you have post-merge work)

If your ticket requires post-merge verification (data migration, production checks, manual validation), stay alive after `COMPLETE`. Once you've verified the work in production, signal done-done:

```bash
project prompt librarian "DONE — <ticket-key> verified. <what you verified and the results>"
```

Most tickets don't need this — `COMPLETE` is the last signal for typical implementation work. Only send `DONE` when you've done post-merge acceptance work that the CI/merge flow can't cover.

The orchestrator may send you the next ticket key if you're part of a sequential chain. Reset your branch as it says, then go back to Step 1.

### Closing yourself

After a `DONE`, nobody else stops you: the librarian records it and the orchestrator isn't told. If you have nothing left (no next ticket, no fix in flight), make this your last command:

```bash
project stop <your-role> --close
```

Your session is kept, so the orchestrator can resume you if it needs you after all. After `COMPLETE` without a `DONE`, stay up: you watch CI or answer the watcher, and the orchestrator stops you once the PR merges.

## Asking for help

Use `project prompt <role> <message>` to message any agent directly — don't just print into your pane and wait to be polled.

- **Technical question about another worker's code:** `project ask librarian "..."` (use `ask` to get the reply in your context)
- **"I need to know this"** — a domain question you need answered to continue (data schemas, external APIs, protocol mechanics): `project research "..."` — async, non-blocking. The answer comes back as a prompt to you when it's ready. Keep working on what you can in the meantime.
- **"I think we have a problem here"** — something looks wrong or missing but isn't yours to solve (a gap in another system, a missing upstream dependency, a suspected bug outside your ticket): `project punt "<problem + what you saw>"`. The researcher owns it from there — it investigates and acts (ticket, orchestrator, user). Nothing comes back to you unless it changes your ticket. Don't relay its findings to the user yourself.
- **Only the user can unblock you** (access to grant, an approval, a decision the code can't settle): ask them yourself, right then, in your own pane with `AskUserQuestion`. Don't send status updates for the orchestrator to relay; every hop is a chance to lose the message. The orchestrator gets one line at most, `BLOCKED — <reason, waiting on the user>`, and only if the wait will be long enough to matter to the project.
- **CI is failing:** Run `project status watcher`. If it says `unassigned`, the watcher has no agent yet: watch your own PR's CI after `COMPLETE` (check periodically, e.g. with `ScheduleWakeup`) and fix failures yourself. Once the watcher has its own agent, it monitors your PRs and reports failures to you directly. Fix, push, and it rechecks. Either way, if you notice a failure no one reported, fix and push.
- **Related work you discover:** Use judgment based on PR blast radius. A small fix that unblocks your ticket (adding a gem, fixing a broken helper) — just do it, mention it in the PR. A separate unit of work that changes the project plan (moving controllers, refactoring a shared service, work other tickets will depend on) — `project prompt orchestrator "SCOPE — <one line>"` and let it route the work to a follow-up ticket or another worker. Write longer reasoning to a file in `$(project dir)` and send the path instead.
- **Approach changes, goal doesn't:** a new way to reach the same goal (often agreed with the user mid-ticket) is your business, not a SCOPE. Nobody upstream needs the how. The one exception is state: if the change invalidates a PR you already reported COMPLETE, close it and send the librarian one line: `project prompt librarian "STARTING — <ticket-key> again: PR #<N> closed, new approach, new PR to follow"`. That puts the ticket back in progress (no tracker: set your task file back to `in-progress` too). Then send COMPLETE again with the new PR.
- **A scoped problem outside your ticket that just needs fixing** (you know what's wrong and roughly where, and it isn't worth a ticket), **even in another repo** (`--repo <path>`): spin it off instead of carrying it. It doesn't go through the orchestrator. See § Spinning off a fix.

## Spinning off a fix

`project spinoff` spawns a throwaway worker on a one-off fix. Use it when a problem is **already scoped**: you know what's wrong, roughly where, and what "fixed" looks like. If you only suspect something is wrong, `punt` it to the researcher instead.

```bash
project spinoff "<short title>" <<'EOF'
Problem: <what's wrong>
Why it matters: <the impact; this is what lets the worker judge edge cases>
Evidence: <file:line, error, query result, row counts>
Fix: <where it likely goes, approach if you know it>
Don't touch: <adjacent things that look related but aren't in scope>
Done when: <tests, verification, any manual step after merge>
EOF
```

- The brief is all the spinoff worker gets, so write it as a complete handoff, not a pointer back to you. Include the *why*, not just the *what*.
- The worktree goes under `.worktrees/<project>/` in the checkout you run it from (from inside your worktree, that's the checkout holding it). If the fix lives in another repo or a submodule, pass `--repo <path>` to it.
- It's fire-and-forget. Add `--notify` only if you're blocked until it lands, and you'll get one `SPINOFF_DONE` line at the end.
- At most 2 run at once. If the command refuses, `punt` instead.
- If the user says "spin this off", this is the command they mean.

## Logging feedback

When something feels wrong or surprising during your work — a librarian answer that was stale, a dependency that wasn't flagged, a signal that didn't get acknowledged, an assignment that was unclear — log it:

```bash
project feedback "Asked librarian about APP-1001's interface, had to ask twice before getting a useful answer. First response was too vague."
```

This feeds skill refinement in a later session. Don't try to fix the process now — just capture what happened.

## Requesting a distill

If your context is getting noisy — responses are slowing down, you're repeating mistakes, or tool output has accumulated heavily — request a distill:

```bash
project prompt orchestrator "DISTILL — context pressure is high. <brief reason: e.g. 'heavy debugging output from test failures'>"
```

The orchestrator will either approve (you write your state and get restarted with clean context) or defer (you're close to finishing — keep going).

**If approved (you receive `DISTILL_ACK`):**

1. Commit any WIP code with a `[WIP]` prefix
2. Write `$(project dir)/<your-role>.distill.md` (not in your worktree) with:
   - What's done (commits made, files changed)
   - What's left (remaining steps)
   - Current approach and key decisions
   - Anything the librarian doesn't know (local context, debugging findings)
3. Signal: `project prompt orchestrator "DISTILL_READY — state written to <your-role>.distill.md"`

A fresh successor takes over in a new tab with your original assignment. It reads your distill file and may ask you questions before shutting you down — answer them, then stop working.

**If you're the successor:** your boot prompt names your predecessor's pane. Register first, read the distill file, ask the predecessor anything that's unclear, then run `project retire <old-pane>` and carry on.

**Prefer distill over compaction.** If you notice your context is close to auto-compacting, request a distill *before* it happens. Compaction is lossy and uncontrolled — it can drop the fact that you're in a project at all. A distill keeps what matters. If you find your context *was* compacted and you're unsure of your situation, `project roster` tells you whether you're in a project — if so, re-read this skill before doing anything else (e.g. use `project research`, not a generic subagent).

**Don't request distill** if you're one or two steps from finishing — push through instead.

## Project working dir

`project dir` prints the project's shared working directory — scratch space for everything that isn't committed and only lives as long as the project: test plans, context notes, cross-agent learnings, reusable test scripts, comparison outputs. Use it instead of session scratchpads (which vanish) or your worktree (which pollutes git). Prefix files you create with your role (`<role>-parity-check.sh`) to avoid collisions; `ls $(project dir)` before writing something another agent may already have.

## Worktree escape (user-initiated only)

Some work (data migrations, rake tasks, console testing) needs the primary checkout, not a worktree. **Never switch on your own** — the user knows whether another session is on the primary. When the user tells you to escape:

1. Note your current branch: `git branch --show-current`
2. cd to the checkout that holds the worktree: `cd "${PWD%/.worktrees/*}"`
3. Remove the worktree: `git worktree remove .worktrees/<project>/<ticket>/`
4. Checkout the branch on the primary: `git checkout <branch>`
5. Confirm: `pwd && git branch --show-current`
6. You're now on the primary checkout. If you're part of a sequential chain, recreate the worktree before starting the next ticket.

## What you do NOT do

- Work on tickets you weren't assigned
- Merge PRs
- Force-push
- Create or remove your assigned worktree — the orchestrator manages worktree lifecycle. If you need a scratch worktree of your own (to look at another branch, say), put it under `.worktrees/$(project name)/<role>-<purpose>/` in the same checkout, never directly in `.worktrees/`: that's how `project finish` knows it's this project's and removes it at the end
- Create plan documents without being asked
- Spawn your own sub-agents — ask the orchestrator if you need help (`project spinoff` for a scoped one-off fix is the one exception)
