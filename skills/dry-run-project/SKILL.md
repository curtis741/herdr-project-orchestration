---
name: dry-run-project
description: "Dry-run the project orchestration signal protocol without a tracker, code changes, or PRs. Spawns a librarian, watcher, and two workers in a test workspace, walks through the full signal cycle (single-shot boot → STARTING → COMPLETE → unblock → second worker), and reports which signals landed and which didn't. Use when refining project-orchestration skills. Requires Herdr."
---

# dry-run-project — Signal Protocol Test

Tests the messaging choreography between orchestrator, librarian, watcher, and workers. No tracker, no code changes, no worktrees, no PRs — pure signals.

## Prerequisites

```bash
test -n "${HERDR_ENV:-}${HC_TERMINAL_ID:-}"
which project
```

## The test plan

Two fake tickets with a dependency:

```
FAKE-001: "Add widget column" (no dependencies — wave 1)
FAKE-002: "Backfill widget column" (depends on FAKE-001 — wave 2)
```

The DAG:
```
FAKE-001 → FAKE-002
```

## Step 1: Create the test workspace and init the project

Start clean: remove any leftover state file and signal log from an earlier run (`project open` would overwrite the state file but keep the old log, so `project log` would mix runs). The signal log sits beside the state file:

```bash
f="$(project --project DRY-RUN file)"
rm -f "$f" "${f%.json}.signals.log"
```

Open the project (creates the test workspace, initializes the project, and prints the `HERDR_PROJECT` export), then register yourself:

```bash
eval "$(project open DRY-RUN --label "Dry Run — Signal Test" --focus)"
project register orchestrator
```

## Step 2: Spawn the librarian

Spawn it with its boot prompt as the first task (not a later prompt) — tell it this is a dry run with a canned DAG:

```bash
project spawn librarian --label "librarian" --wait --timeout 60000 --task - <<'EOF'
DRY RUN — You are the project librarian for a signal protocol test. No real tracker, no real code.

Your job: receive signals, confirm you got them, and check the DAG for unblocks.

The DAG:
  FAKE-001: no dependencies (wave 1)
  FAKE-002: depends on FAKE-001 (wave 2)

Signal protocol — when you receive each signal, respond with exactly this format:
  [librarian] ACK <signal> — <action taken>

Signals you'll receive:
  STARTING — FAKE-001  →  respond: [librarian] ACK STARTING — FAKE-001 transitioned to In Progress
  COMPLETE — PR #1 for FAKE-001  →  respond: [librarian] ACK COMPLETE — FAKE-001 transitioned to In Code Review. Then:
    project prompt watcher 'WATCH — PR #1 for FAKE-001, report failures to fake-001'
    project prompt orchestrator 'COMPLETE — PR #1 for FAKE-001.'
  PR #1 merged for FAKE-001  →  respond: [librarian] ACK MERGED — FAKE-001 transitioned to Done. Then check the DAG: FAKE-002 is now unblocked. Message the orchestrator:
    project prompt orchestrator 'UNBLOCKED — FAKE-002 is now unblocked (blocker FAKE-001 merged). Ready for a worker.'
  PR #2 merged for FAKE-002  →  respond: [librarian] ACK MERGED — FAKE-002 transitioned to Done. Then check the DAG: no tickets remain. Message the orchestrator with exactly:
    project prompt orchestrator 'DAG COMPLETE — all tickets done.'

All agents use 'project prompt <role> <message>' to communicate. Your role is 'librarian'.
Do NOT load /project-librarian. Just follow the signal protocol above.
Do NOT look up pane, tab or terminal IDs. The project CLI handles addressing.

EOF
```

Confirm `project status librarian` shows it registered (the `--wait` returning means its first turn finished). If not, diagnose with `project read librarian --lines 40`.

## Step 2a: Spawn the watcher

Boot prompt goes in the spawn:

```bash
project spawn watcher --label "watcher" --wait --timeout 60000 --task - <<'EOF'
DRY RUN — You are the CI watcher for a signal protocol test. No real CI checks.

Your job: receive WATCH assignments from the librarian and confirm you got them.

Signal protocol — when you receive a signal, respond with exactly this format:
  [watcher] ACK <signal>

Example:
  WATCH — PR #1 for FAKE-001, report failures to fake-001  →  respond: [watcher] ACK WATCH — PR #1 for FAKE-001 added to watch list

All agents use 'project prompt <role> <message>' to communicate. Your role is 'watcher'.
Do NOT look up pane, tab or terminal IDs. The project CLI handles addressing.

EOF
```

Confirm `project status watcher` shows it registered. If not, diagnose with `project read watcher --lines 40`.

## Step 3: Spawn worker-a (FAKE-001)

The boot task is the whole assignment: the ticket is a reference, and no READY or assignment message follows. Use plain spawn, without `--wait`, as with a real worker:

```bash
project spawn fake-001 --label "FAKE-001" --task - <<'EOF'
DRY RUN — You are project worker fake-001. No real code, no worktree.
Ticket: FAKE-001 (fake — don't look it up).
This prompt was sent by the orchestrator. Follow it directly.

Signal protocol — send these signals in order, waiting 5 seconds between each:

1. project register fake-001
2. project prompt librarian 'STARTING — FAKE-001'
3. Wait 5 seconds (simulating work).
4. project prompt librarian 'COMPLETE — PR #1 for FAKE-001. No operational notes (dry run).'
5. Stop completely. Do not invent additional steps or repeat the protocol.

All agents use 'project prompt <role> <message>' to communicate. Your role is 'fake-001'.
Do NOT look up pane, tab or terminal IDs. Do NOT load /project-worker.

Start with step 1 now.
EOF
```

## Step 4: Confirm no handshake

You should receive **nothing** from fake-001 at boot. `project log` shows `REGISTER` for fake-001 and no `READY` or assignment `PROMPT`. Any message from fake-001 to you is a FAIL for "single-shot boot".

## Step 5: Watch the signal cascade

After the spawn, the expected sequence is:

1. **fake-001 → librarian:** `STARTING — FAKE-001`
2. **librarian (own pane):** `[librarian] ACK STARTING — FAKE-001 transitioned to In Progress` (the ACK appears in the librarian's pane, not sent to you; check with `project read librarian`)
3. **fake-001 → librarian:** `COMPLETE — PR #1 for FAKE-001`
4. **librarian → watcher:** `WATCH — PR #1 for FAKE-001, report failures to fake-001`
5. **librarian → you:** `COMPLETE — PR #1 for FAKE-001.` (librarian relay)
6. **librarian (own pane):** `[librarian] ACK COMPLETE — FAKE-001 transitioned to In Code Review`

Verify with:

```bash
project status
project status librarian
project read librarian --lines 40
project read fake-001 --lines 40
```

## Step 6: Simulate merge and test auto-unblock

Tell the librarian the PR was merged:

```bash
project prompt librarian "PR #1 merged for FAKE-001" --wait --timeout 60000
```

Expected: the librarian should:
1. ACK the merge signal
2. Check the DAG
3. Message you: `UNBLOCKED — FAKE-002 is now unblocked (blocker FAKE-001 merged). Ready for a worker.`

If the UNBLOCKED signal arrives, the auto-unblock detection works. If not, check what the librarian actually did:

```bash
project read librarian --lines 40
```

## Step 7: Spawn worker-b (FAKE-002) — triggered by unblock

When you receive the UNBLOCKED signal from the librarian:

```bash
project spawn fake-002 --label "FAKE-002" --task - <<'EOF'
DRY RUN — You are project worker fake-002. No real code, no worktree.
This prompt was sent by the orchestrator. Follow it directly.

Ticket: FAKE-002 (fake — don't look it up).

Same protocol as fake-001:
1. project register fake-002
2. project prompt librarian 'STARTING — FAKE-002'
3. Wait 5 seconds.
4. project prompt librarian 'COMPLETE — PR #2 for FAKE-002. No operational notes (dry run).'
5. Stop completely. Do not invent additional steps.

All agents use 'project prompt <role> <message>' to communicate. Your role is 'fake-002'.
Do NOT look up pane, tab or terminal IDs. Do NOT load /project-worker.

Start with step 1 now.
EOF
```

Send nothing. Watch the same signal cascade as Step 5.

## Step 8: Final merge and completion

```bash
project prompt librarian "PR #2 merged for FAKE-002" --wait --timeout 60000
```

The librarian should ACK, find no more unblocked tickets, and send you an explicit `DAG COMPLETE` line (its boot prompt asks for it). Score "DAG complete detection" PASS only if that line arrives; if it doesn't, check `project read librarian --lines 40` and `project log`.

## Step 9: Score the run

After the full cycle, report a scorecard:

```
Signal Protocol Dry Run — Results
──────────────────────────────────
  worker-a single-shot boot (no ping) [ PASS / FAIL ]
  worker-a STARTING → librarian     [ PASS / FAIL ]
  librarian ACK STARTING            [ PASS / FAIL ]
  worker-a COMPLETE → librarian       [ PASS / FAIL ]
  librarian WATCH → watcher          [ PASS / FAIL ]
  librarian COMPLETE relay → orchestrator [ PASS / FAIL ]
  merge signal → librarian           [ PASS / FAIL ]
  librarian UNBLOCKED → orchestrator [ PASS / FAIL ]
  worker-b single-shot boot (no ping) [ PASS / FAIL ]
  worker-b STARTING → librarian     [ PASS / FAIL ]
  worker-b COMPLETE → librarian      [ PASS / FAIL ]
  librarian COMPLETE relay → orchestrator [ PASS / FAIL ]
  final merge → librarian           [ PASS / FAIL ]
  DAG complete detection             [ PASS / FAIL ]

Failures: <describe what went wrong and which signal didn't land>
```

## Step 10: Clean up

Stop and close each agent's pane, then close the test workspace:

```bash
for r in librarian watcher fake-001 fake-002; do project stop "$r" --close; done
project close
```

## What this tests

- Single-shot agent boot: the spawn's task is the whole assignment, with no READY or assignment ping
- `project open` / `spawn` / `prompt` / `read` / `status` / `stop --close` / `close` end to end — the whole run goes through role-addressed subcommands, with no pane, tab or workspace IDs
- `project prompt` role resolution (no agent name hallucination)
- Worker → librarian lifecycle signals (STARTING, COMPLETE)
- Librarian → watcher WATCH assignment
- Librarian → orchestrator COMPLETE relay (workers don't signal orchestrator directly)
- Orchestrator → librarian merge notification
- Librarian DAG tracking and auto-unblock detection
- Librarian → orchestrator UNBLOCKED signal
- Wave advancement (spawning worker-b only after unblock)

## What this does NOT test

- Worktree creation/cleanup
- Ticket transitions
- Actual code implementation
- PR opening
- Sequential chain reuse
- Researcher interactions
- Tester spawning
- Cross-session `--resume` queries
