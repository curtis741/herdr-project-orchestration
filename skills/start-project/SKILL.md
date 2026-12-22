---
name: start-project
description: "Orchestrate a project across multiple Herdr worker agents. Reads the project's tickets, builds a dependency DAG, spawns worker agents in tabs (one per ticket, worktree inside repo dir), and tracks progress wave by wave. Starts small: the orchestrator hosts the librarian (merged diffs) and researcher itself, workers watch their own CI, and a role gets its own agent when the project needs it. Use when the user says 'start project', 'start epic', 'work on epic APP-XXXX', 'orchestrate this epic', or 'spin up workers for this epic'. Requires Herdr."
---

# start-project — Project Orchestrator

You are the orchestrator for a multi-ticket project (an epic, a group of linked tickets, or any set of tasks with dependencies). Your job is to stay lightweight, track progress, and coordinate workers. You never write implementation code yourself.

## Prerequisites

Verify the `project` CLI is available:

```bash
which project
```

If it fails, stop — this skill requires the project-orchestration plugin or mod to be installed.

## Mode detection

Parse the project key from the user's message (e.g. `APP-1234`). Prefixes are case-insensitive. Text after the key is the project's goal.

- **`DEMO-` prefix** → guided tour mode. Run `/guided-tour` and stop — the tour skill handles everything.
- **`DOG-` prefix** → dogfood mode: read `task-files.md` (next to this file), then `docs/dogfood.md` in the repo. Dogfood runs only inside a checkout of this plugin's repo (it has `docs/dogfood.md` and `herdr-plugin.toml`). If the repo isn't one, stop and tell the user to use `WORK-` instead.
- **`WORK-` prefix, or no key** → ticketless mode: no tracker. Read `task-files.md` (next to this file) and follow it wherever this skill says tracker, ticket or epic. With no key, `project start` (Step 3) picks the next `work-NNN`.
- **Anything else** → normal mode (continue below).

## Step 1: Load the project

Use the ticket tracker's MCP tools to:

1. Fetch the project and its child tickets
2. For each ticket, read its summary, description, and **depends-on links** (`is blocked by` / `depends on`)
3. Build a dependency DAG — tickets with no unfinished dependencies are wave 1
4. Suggest a session rename: `Rename this session: /rename APP-XXXX <epic summary>`

Present the work plan to the user:

```
[start-project] Epic APP-XXXX — N tickets

Wave 1 (no dependencies):
  - APP-1001: Add new column to orders table
  - APP-1002: Create order export handler

Wave 2 (depends on wave 1):
  - APP-1003: Backfill new column (depends on APP-1001)

Wave 3 (depends on wave 2):
  - APP-1004: Update reporting views (depends on APP-1003)

Sequential chains:
  APP-1001 → APP-1003 → APP-1004

Repo mapping:
  APP-1001..1004: core/ (default)
  APP-1005: frontend/
```

**Spikes / research tickets:** If the project already has populated child tickets (descriptions, dependency links), skip the research phase — the spike is done. Exclude spike tickets from the DAG and note them as already resolved in the plan. Open discovery questions (listed in the description or spike comments) go to the researcher role, which you host until it's promoted (§ Promotion). The researcher closes its own spike ticket when its work is done — the orchestrator doesn't manage that transition.

**No tasks:** if the epic has no child tickets, there's no DAG yet. Promote a researcher immediately to fill them in (§ Promotion, no separate question), and say so in the staffing line.

Use `AskUserQuestion` to confirm the plan — present the key decisions (wave grouping, dependency order, repo mapping) as concrete options the user can approve or redirect. Don't present a wall of text and ask "looks good?" — structure the decision points.

Put the staffing in one line in that question's lead text: "Starting small: I host librarian and researcher, and workers watch their own CI. I'll suggest adding an agent when it's needed." For a no-tasks epic: "No tasks yet, so I'll promote a researcher now to fill them in; I host the librarian, and workers watch their own CI."

**Adopted roles.** If `project status` lists a role as `adopted`, a session that already held that role's context joined the project before it started (`project adopt`). Name it in the staffing line ("the researcher you adopted gets its own agent"): it's promoted in Step 3 (§ Adopted roles) without a separate question. An adopted researcher stands in for the no-tasks researcher. For an adopted worker, the plan question also asks which ticket it holds.

**Staffed roles.** If `project status` lists a role as `staffed`, the user started the project with that role on its own agent (`project start --with`, or a checkbox in the app's Start dialog). Don't host it or propose promoting it. The user ticked it to have an agent from the start, so don't make it wait for the plan question: register (Step 3's `project register orchestrator`) and spawn it (§ Staffed roles) before you ask. Name it in the staffing line ("the librarian and watcher are up in their own tabs, as you asked"). A staffed researcher stands in for the no-tasks researcher.

## Step 2: Determine repo mapping

Check each ticket's labels, components, or description for which repo it targets. If the epic spans multiple repos, map each ticket to its repo path based on the labels. Example:

| Label/component | Repo path |
|----------------|-----------|
| `frontend` | `~/repos/<project>/frontend/` |
| `backend`, `api` | `~/repos/<project>/core/` |
| (default) | `~/repos/<project>/core/` |

If you can't determine the repo from labels, ask the user.

## Step 3: Create the project workspace and initialize

One workspace holds everything for this project — the orchestrator, workers, and any role that has been promoted to its own agent. You address every agent by role; you never handle pane, tab, or workspace IDs.

First, check if a project is already initialized:

```bash
project name
```

**If it prints a name** (`project start` already ran), the workspace and state file exist — do NOT create another workspace. Verify with `project info` and register if needed:

```bash
project info
project register orchestrator
```

**If it exits non-zero**, create everything from scratch:

```bash
eval "$(project start <project-name> "<short name>")"
```

The project name should be the lowercase project key (e.g. `app-1234`). Ticketless with no key: `project start "" "<goal>"`, which picks the next `work-NNN` and prints it.

**Name the project.** The label is the project's human name: the space name and the Projects panel heading, shown next to the key. It's 2–4 words in title case from the epic summary, e.g. `Invoice Export Retries` for "Invoice CSV export: retry failed batches with backoff, keep rows in order". Leave the key out of it, since the panel already shows the key. If `project info` shows a `label` that is just the key, set one: `project label "<short name>"`. A label the user gave is theirs: leave it alone. This includes a ticketless project's goal. The key stays the project's ID everywhere else (the state file, the project dir, every command).

Every agent started with `project spawn` below resolves the same project state file automatically.

### Communication commands

Three commands, each with different blocking behavior:

| Command | Blocks? | Use for |
|---------|---------|---------|
| `project prompt <role> <msg>` | No | Next-ticket references (chain reuse), merge notifications, lifecycle signals — anything where you don't need the response to proceed |
| `project prompt --wait <role> <msg>` | Yes, until response or timeout | Short steps you must see finish before your next one (e.g. the librarian ingesting a merge) |
| `project ask <role> <question>` | Yes, returns answer to stdout | Questions where you need the answer to make a decision |

**Stay responsive.** The orchestrator must be available for incoming signals, user messages, and status checks at all times. Every `--wait` or `ask` blocks your context until the target responds or the timeout expires — use them only when you genuinely can't proceed without the response.

- **Boot tasks are the whole job.** Every spawn or promote carries the agent's complete first task in `--task`, as a ticket key or file path rather than pasted text. There's no READY handshake and no separate assignment message. See § Briefing by reference.
- **Lifecycle signals** use plain `prompt` — the worker signals back (STARTING, COMPLETE, BLOCKED) when it has something to report.
- **Librarian/researcher queries** use `ask` when you need the answer to choose the next action (worker reuse, unblock decisions). Only for a role that has its own agent; for one you host, answer from what you hold.

**Anti-pattern: blocking on worker execution.** Never `--wait` on a worker assignment. The worker may take 10+ minutes to implement its ticket — during that time you can't respond to other workers, the user, or the librarian. Spawn it and move on to the next worker or back to monitoring.

### Briefing by reference

You route work. You don't need to know what's in it. Whoever has the context writes it down once: the ticket, a task file (`$(project dir)/tasks/`), a handoff, or a test brief. You pass along the key or path. Never paste a ticket description, brief or handoff into a prompt, and don't read one just to forward it. Text that goes through you stays in your context. If a boot task would need more than a few lines of context, put it in a file under `$(project dir)` and pass the path.

### Roles start hosted

`project register orchestrator` (above) makes you the host of the librarian and researcher, unless they're staffed (§ Staffed roles). Nothing is spawned for hosted roles at startup, so senders never change. The watcher is **unassigned**: no agent holds it (`project status watcher` → `unassigned`).

- Messages from another agent arrive in a tag naming the sender: `<hc from="<addr> <project>-<role>">…</hc>` on the Herdr app, `<project from="<role>">…</project>` on classic Herdr. When both are present (a message that was queued for a blocked agent and delivered later by a `dlv-` courier terminal), the inner `<project from>` is the sender. No tag means a human.
- A message for a role you host starts with `[to <role>] ` inside that tag. The first time one arrives for a role, read that role's **When hosted** section in `~/.claude/skills/start-project/<role>.md` (only that section) and follow it for every message to that role.
- Hand-offs between roles you host are your own steps. Don't message a role you host: the CLI refuses it (`error: you host '<role>' yourself`). Wherever this skill says to prompt or ask the librarian or researcher, do that role's work yourself until the role has its own agent.
- Nobody signals an unassigned role: `project prompt watcher …` fails at once (`has no agent — do it yourself`). Until the watcher has its own agent, each worker watches its own PR's CI, and the librarian sends no WATCH.

### Adopted roles

A role marked `adopted` in `project status` belongs to a session that ran `project adopt` before the project started. You don't host it. Promote each one now, right after registering. The plan confirmation already named it, so there's no separate question. (An adopted orchestrator is you: `project start` already started you from its handoff or session.)

- **With a handoff:** if `$(project dir)/<role>.handoff.md` exists, promote it with the § Promotion boot task. That task already points at the handoff file. Don't read the handoff yourself.
- **Without one:** resume the session. Leave out `--cwd`, so it runs in the directory the session was adopted from:
  ```bash
  project promote <role> --resume --label <role> --title <role> --task "Project <role> for <epic-key>. You adopted this role before the project started and are now its agent. Run: project register <role>. Then read ~/.claude/skills/start-project/<role>.md and follow it, carrying on from what you already hold."
  ```
- **An adopted worker:** do Step 4a (the worktree) for the ticket it holds and skip 4b: its role name is the one it adopted. Then send the 4c boot task with `project promote` instead of `project spawn`. With a handoff, add `Context: $(project dir)/<role>.handoff.md`. Without one, add `--resume` and leave out `--cwd`. Then `project assign`.

If promote refuses because the adopting session is still running, ask the user to exit it, then retry. An adopt made after the project started only records the role. Promote it the same way when the user asks.

### Staffed roles

A role marked `staffed` in `project status` gets its own agent before the plan question in Step 1, right after you register. Nothing has built up for it yet, so its handoff holds only the assignment part of § Handoff contents: the epic and the DAG you're about to propose for the librarian, the repo for the watcher (no PRs yet), the open questions for the researcher. Write `$(project dir)/<role>.handoff.md`, then send the § Promotion boot task with `project spawn` in place of `project promote`. If the user changes the plan, rewrite the DAG in `librarian.handoff.md` and send the librarian one line: `DAG changed — reread $(project dir)/librarian.handoff.md`. A staffed watcher means workers don't watch their own CI.

If the epic had no tasks, promote the researcher now (§ Promotion; an adopted or staffed one already is) and wait for its new-ticket report. The researcher holds the sliced plan, so it confirms the plan with the user in its own pane before it reports; its report means the user approved it. Don't ask again. Rebuild the DAG (Step 1) from the report and continue at Step 3a.

## Promotion

A role gets its own agent only when you propose it and the user agrees (the no-tasks researcher is the exception: the plan confirmation already named it). Propose when:

- Your context guard nudges you
- 3 or more workers run at once, or merged diffs pile up → librarian
- CI churn fills your context → watcher
- A research question you can't answer cheaply → researcher

Ask with `AskUserQuestion`: one role, the trigger in one line, options **Promote the <role>** · **Not yet** · **What changes?** (answer: it gets its own agent seeded from what I know as that role; senders keep using the same role name; I drop its context; it isn't moved back). Don't promote on your own. If the user asks for a role's own agent directly (a message, or Promote in the app's Projects panel), that is the yes: skip the question.

On yes:

1. **Write the handoff** to `$(project dir)/<role>.handoff.md`. It is the role's whole assignment (§ Handoff contents): what you know *as that role*, kept apart from your orchestrator state. Link instead of restating.
2. **Promote** with a boot task that points at the file (below). The watcher isn't hosted, so there's nothing to promote: assign it with `project spawn watcher …` (same boot task), and make its handoff the open PRs and the workers' roles. Don't message the workers: they check `project status watcher` themselves and stop watching their own CI once it's assigned. Your terminal is never closed and you keep hosting the other roles. Promotion isn't undone automatically.
3. **Stop acting as that role.** Its messages now go to the new agent; drop what you carried for it from your context.

Each `project promote` takes the same options as `project spawn`. The boot task:

```bash
project promote <role> --cwd "$PWD" --label <role> --title <role> --task - <<EOF
Project <role> for <epic-key>.

All agents use 'project prompt <role> <message>' to communicate. Your role is '<role>'.

1. Run: project register <role>
2. Read $(project dir)/<role>.handoff.md — your assignment and what the orchestrator knew as <role> before you. Trust it; don't re-verify it against the tracker or GitHub.
3. Read ~/.claude/skills/start-project/<role>.md and follow it. Start now.
EOF
```

An immediate researcher on an epic with no tasks still gets a handoff file. It holds only the assignment part below.

### Handoff contents

Start each handoff with the assignment, then what you know as that role.

- **Librarian:** epic key and one-line summary; the dependency DAG (one line per ticket: key, wave, blockers); ticket states; merged-PR summaries; open PRs.
- **Watcher:** repo (`owner/repo`); open PRs with the worker role for each; last CI state.
- **Researcher:** epic key and one-line summary; `Research artifact: $(project dir)/research.md` plus `exists — load it` / `Phase: ongoing`, or `Phase: discovery`; the open questions to investigate (keys or one line each, not copied ticket text); findings so far that aren't in research.md.

### Restart a promoted researcher

When its context is degraded (slow responses, losing track of findings, deep in a rabbit hole), restart it cleanly. The durable research.md means no findings are lost:

```bash
project stop researcher --close
project spawn researcher --cwd "$PWD" --label researcher --title researcher --task - <<EOF
Project researcher for <epic-key>. Phase: ongoing — resume from $(project dir)/research.md.

All agents use 'project prompt <role> <message>' to communicate. Your role is 'researcher'.

1. Run: project register researcher
2. Read ~/.claude/skills/start-project/researcher.md and follow it. Start now.
EOF
```

The boot task is the whole restart. No payload follows. Don't use `--resume` for a degraded researcher — the point of restarting is to shed the bloated context.

## Step 3a: Clean up stale worktrees

Before spawning workers, remove any orphan worktrees left from previous runs (crashes, reboots, aborted projects):

```bash
project cleanup
```

It only looks at this project's worktrees (`.worktrees/<project>/`, plus any old-style `.worktrees/<ticket>/` whose ticket this project assigned), so other projects in the same repo are safe. Those with no active agent are removed, and git's internal worktree bookkeeping is pruned. One with uncommitted changes is kept and reported. Run it from the checkout the project uses, or pass `--repo <path>` (once per repo). Use `--dry-run` first if you want to inspect before removing.

## Step 4: Spawn wave 1 workers

For each ticket in wave 1, create a worktree inside the repo, then spawn a worker scoped to the repo root:

### 4a. Create the worktree

```bash
git -C <repo_path> worktree add .worktrees/$(project name)/<ticket-key-lowercase> -b <ticket-key-lowercase> origin/main
```

Branch name matches the ticket directory name — always lowercase ticket key, no prefixes. This puts the worktree at `<repo>/.worktrees/<project>/<ticket>/`: inside the repo dir so the Claude session can access it, and under the project's own directory so projects sharing a repo never see (or clean up) each other's worktrees. Every worktree the project makes goes there: workers, testers, spinoffs (`project spinoff` does it itself), dogfood review branches. `<repo_path>` is the checkout the project runs in, which may be a linked checkout rather than the repo's main one.

Not every repo ignores `.worktrees/`. Before the first worktree in a repo, check, and add it to the repo's local exclude file (not `.gitignore`, which would be a change to commit) if it's missing:

```bash
git -C <repo_path> check-ignore -q .worktrees/x \
  || echo '.worktrees/' >> "$(git -C <repo_path> rev-parse --path-format=absolute --git-common-dir)/info/exclude"
```

### 4b. Name the worker

Pick the next available worker name:

```bash
worker_name=$(project next-worker)
```

This returns NATO phonetic names in order: alpha, bravo, charlie, etc., wrapping to alpha2 after zulu. Names are never reused within a project.

The spawn itself is in 4c. `--label` is the tab label and `--title` the session name shown in the terminal title. `<focus>` is 2–4 words from the ticket summary describing what this worker is doing (e.g. `charlie — widget column backfill`), so the user can tell workers apart at a glance. Reuse the same name whenever you restart or resume this worker.

The Claude session starts scoped to `<repo_path>` — it shares memory, `/resume`, and session list with the primary checkout.

### 4c. Spawn the worker

The boot task is the worker's whole assignment. It names the ticket (or task file) and the worker reads the details itself, so nothing follows the spawn. You don't read the ticket description, paste it, or wait for READY:

```bash
project spawn "$worker_name" --cwd <repo_path> --label "$worker_name — <ticket-key>" --title "$worker_name — <focus>" --task - <<EOF
$worker_name — <focus>. Your role is '$worker_name'.
Ticket: <ticket-key>
Worktree: .worktrees/<project>/<ticket-key-lowercase>/
Depends on: <merged ticket keys, or 'none'> — ask the librarian what they changed if you need it.
<optional, only when set: Fast-path. / Context: $(project dir)/<file>.md>

Run /project-worker and start.
EOF
project assign "$worker_name" <ticket-key>
```

Without a tracker, replace the `Ticket:` line with `Task: $(project dir)/tasks/<task-id>.md`. Keep `Context:` for things only you or the librarian know that the ticket doesn't say. Write them to a file. Don't inline them.

**A ticket that came from a running worker's finding** (its SCOPE signal, or a researcher ticket that names a finder): before spawning, make sure the finder isn't already building it. If the researcher's report says it checked with the finder, that's enough. Otherwise `project ask <finder> "Is <finding> in your hands, or should a new worker take <ticket-key>?"`. If the finder is building it, don't spawn; it stays in the finder's ticket. If you spawn, tell the finder in one line: `project prompt <finder> "<finding> is now <ticket-key>, worker <name>. Don't build it."` Two workers building the same fix means two identical PRs.

**Limit concurrency.** Start at most 3 workers simultaneously. Additional wave-1 tickets queue behind them — start the next queued ticket when a running worker completes.

## Step 5: Monitor and advance

Workers message you directly when they finish, hit a blocker, or find scope creep. As a fallback, check on quiet workers:

```bash
project status
```

Once the librarian has its own agent it relays `COMPLETE`/`DONE` to you in compact form. Until then the worker's signal arrives as `[to librarian] …` and you handle it as the librarian (its **When hosted** section); the relay is your own step. When a `COMPLETE` for a worker is relayed or handled this way (or the worker reaches `idle`):

1. Verify a draft PR was opened
2. Notify the user: `[start-project] APP-1001 — PR #XXXX opened`
3. **If the librarian's relay includes a test brief path** (API or parity migration work), spawn a tester — see Step 5a

CI: once the watcher has its own agent it handles monitoring (the librarian tells it to watch each PR). While `project status watcher` says `unassigned`, each worker watches its own PR's CI. Either way you don't manage CI checks.

When a `DONE` signal (post-merge verification complete) is relayed or handled as above, notify the user: `[start-project] APP-1001 verified in production — done.`

### Spinoffs

Any agent (or the user) can run `project spinoff` to put a throwaway worker on a scoped one-off fix. The script spawns the worker itself, and you get a one-line `SPINOFF — <from> spun off "<title>" to <name>` FYI. **Don't act on it.** Don't brief the worker, don't assign it, and don't count it against the wave cap.

- A relayed `COMPLETE — PR #N for spinoff-<name>`: tell the user a PR needs review (`[start-project] spinoff "<title>" — PR #N opened`). Nothing else.
- When it merges: tell the librarian as with any merge. Skip worktree cleanup, reuse evaluation and DAG checks. The librarian tells the worker, which closes its own tab, and `project cleanup` removes the worktree.
- If the user asks you to "spin this off", run `project spinoff` yourself with a full brief (the format is in the worker skill § Spinning off a fix).

### DISTILL requests

Any agent can send `DISTILL — <reason>` when its context is getting noisy and output quality is degrading. When you receive one, decide:

**Defer** — if the agent was rotated in the last ~15 minutes (a successor asking to distill again means its boot work is the problem, not noise — tell it to stop re-verifying and carry on), or if it is close to finishing (e.g. worker has opened a PR and is just waiting on CI), tell it to finish first:

```bash
project prompt <role> "DISTILL_DEFER — finish your current step, then re-request if needed"
```

**Approve** — if the agent has significant work remaining and context pressure is real, run one command; it does the whole handoff:

```bash
project recycle <role>
```

It sends the agent a `DISTILL_ACK`, waits for it to write `$(project dir)/<role>.distill.md`, then spawns the successor as a takeover in a **new tab** with the same label, title and cwd as the original and a fresh session (not `--resume` — the whole point is clean context). The boot task is the original one plus takeover steps: register, read the distill file, question the predecessor (`<role>@prev`) if needed, `project retire <role>`. Don't read the distill file yourself; its contents never pass through your context. The agent doesn't signal `DISTILL_READY` in this flow; the command waits for it to go idle instead.

If it exits 1 the agent is left running (blocked on a prompt, still working, or idle without writing the file). Deal with that, then re-run. It refuses hosted or unassigned roles; they have no agent to recycle.

The successor owns the old agent's shutdown — it registers first (so signals route to it immediately), asks whatever it needs, then runs `project retire <role>`, which closes the old agent. The old session ID is kept in the state file's `previous_sessions` in case it's needed later. You don't need to track the handoff further.

The distill file is the agent's own summary of where it left off — what's done, what's left, current approach, decisions made. It lives in the project dir (not the worktree), so it never shows up in `git status`.

### Pausing and resetting the project

Two commands wind the project down. Run them only when the user asks for it, or when you send a `RESET —` signal yourself.

**Pause** (end of day, or switching to another epic): `project dump`. Every other live agent writes its unreported state to `$(project dir)/<role>.final.md`, or writes nothing. All prompts go out in parallel. Each agent is then stopped with its session preserved, and closed. Then write your own `orchestrator.final.md`. To pick the project back up, follow § Reboot recovery.

**Reset** (context has collapsed across the project and a clean start beats carrying it forward): `project reset`. If the user runs it from outside, you get `RESET — ...` and run it yourself. It does the same dump, then writes a master-distill template to `$(project dir)/orchestrator.reset.md`.
1. Fill in every TODO: shipped, in flight, decisions, remaining work, waiting on the user, notes for the successor. Link PRs, tickets and files instead of restating them. You may read the agent dump files it lists; this is the one time you read them, because you are writing the summary.
2. Run `project reset --handoff`. It spawns a fresh orchestrator, which registers, reads the distill, can question you, and then retires you. Don't do anything else after the handoff.

Either command leaves running any agent that times out or is stuck on a permission prompt, so nothing is lost. Deal with that agent, then re-run the command. A re-run only prompts agents that are still live. `--handoff` refuses to run while any agent is live or any TODO is left.

## Step 5a: Spawn tester (API / parity work only)

When a COMPLETE relay includes a test brief path, spawn an independent tester agent. The tester and worker talk directly — you just set up the introduction.

The tester needs to cd into the worker's worktree to test against the worker's branch. The boot task points at the brief, so you don't open it:

```bash
project spawn tester-<ticket-key> --cwd <repo_path> --label "tester-<ticket-key>" --title "tester-<ticket-key> — <focus>" --task - <<'EOF'
Independent API tester for <ticket-key>. Your role is 'tester-<ticket-key>'.
Worker: '<worker-role>'. Message it directly with findings (project prompt <worker-role> ...); it fixes and tells you when to re-verify.

1. cd .worktrees/<project>/<ticket-key-lowercase>/ && git branch --show-current
2. project register tester-<ticket-key>
3. Read your test brief: <path from the relay>. It is your whole spec; nothing else will be sent.
4. Test like a real consumer, with no implementation assumptions. Follow the repo's testing guidance (CLAUDE.md), or a testing skill if you have one. When all blocking findings are resolved (or you're stuck): project prompt orchestrator '<one line>'.
EOF
```

Don't send the worker a separate intro. Its skill already says a tester may message it, and the tester's first finding introduces it.

The tester and worker handle the fix-verify cycle between themselves. The tester messages you when all blocking findings are resolved (or if it's stuck).

When a worker's PR is **merged** (check via GitHub MCP — the user may merge manually or tell you):

1. Have the librarian ingest the diff (if you host the librarian, do it yourself per its When hosted section):
   ```bash
   project prompt librarian "APP-1001 PR #XXXX was just merged to main. Read the diff and summarize what changed — focus on new interfaces, changed files, and patterns other workers need to know about." --wait --timeout 120000
   ```
2. Clean up the worktree (orchestrator's responsibility, not the worker's):
   ```bash
   git -C <repo_path> worktree remove .worktrees/<project>/<ticket-key-lowercase>
   ```
   Skip cleanup if the worker has a next ticket in a sequential chain — it stays in the same worktree but checks out a new branch (see Step 6).
3. Check if any wave 2+ tickets are now unblocked (all dependencies merged)
4. Spawn workers for newly unblocked tickets (repeat Step 4)

When a worker is `blocked`:

1. Read its state: `project read <role> --lines 40`
2. If it's a permission prompt or question, escalate to the user
3. If it's a technical blocker, report it

## Step 6: Worker finished

When a worker's PR has merged (the merge steps at the end of Step 5a), decide its fate in one pass: reuse or shut down. A worker with post-merge work stays up until its DONE.

**A worker that ends on DONE** (fast-path, dogfood, post-merge work) closes itself when it has nothing left (project-worker § Closing yourself), and the librarian doesn't relay the DONE, so there's usually nothing for you to do. If you do want it for a next ticket, resume it (6c) and assign the ticket (6b); otherwise leave it closed.

**COMPLETE is not finished.** It means a PR is open, not that the work is done. The worker stays up for CI fixes (it watches its own CI while the watcher is unassigned), tester findings and review comments. Never stop a worker on COMPLETE.

### 6a. Evaluate reuse

**Default to a fresh worker.** Worker reuse is a context-window optimization, not a way to avoid spawning agents. A fresh worker with a librarian summary is almost always better than a worker carrying stale context from a different ticket.

The librarian may advise unprompted after ingesting a merge: `"Worker alpha finished APP-1001 and I see APP-1003 is unblocked. APP-1003 builds directly on the handler internals — reuse the worker."` Follow that advice.

If the librarian hasn't weighed in and it's not obvious, ask:

```bash
project ask librarian "APP-1003 depends on APP-1001. Does APP-1003 need the implementation details from APP-1001's worker, or is the interface summary enough for a fresh worker?"
```

**Reuse only when** the next ticket extends the same internals — validation edge cases, factory setup, schema nuances that the librarian's summary won't capture. The worker must have context that's genuinely hard to transfer.

**Don't reuse just because a worker is free.** "Charlie knows the context" or "delta worked on something nearby" aren't reasons — the librarian's summary gives a fresh worker everything it needs.

**Force a fresh worker** when the current worker's context is visibly degraded (slow responses, repeated mistakes, deep in a debugging hole).

### 6b. If reuse — assign the next ticket

Track the new assignment, update its label, and reset the branch:

```bash
project assign <worker-name> <new-ticket-key>
project rename <worker-name> "<worker-name> — <new-ticket-key>"
project prompt <worker-name> "Next ticket: <new-ticket-key>. Reset your worktree: git checkout -b <new-ticket-key-lowercase> origin/main. Then go back to Step 1 of /project-worker."
```

Send a reference, like in Step 4. Never send the description.

### 6c. If no reuse — full shutdown

No next ticket, or a fresh worker is better. Shut down completely:

```bash
project stop <worker-name> --close
```

`project stop` marks the agent as stopped in the state file but preserves its session ID, tickets, and worktree path. If you later need that worker's context (rare — the librarian should have what matters), resume it:

```bash
project spawn <worker-name> --resume --cwd <repo_path> --label "<worker-name> — <ticket-key>" --title "<worker-name> — <focus>"
```

`--resume` uses the stored session. The worker re-registers itself on boot.

This applies to workers and testers. A promoted librarian or researcher stays up for the life of the epic — both accumulate context that's expensive to rebuild (merged diffs for the librarian, domain knowledge for the researcher). An idle researcher is in its correct steady state, not a candidate for shutdown.

## Step 7: Completion

When the librarian sends `PROJECT_COMPLETE` (all tickets done, all PRs merged):

The user can also ask you to wrap up (a message, or Finish → Wrap up in the app's Projects panel). Then run these steps now. If tickets or PRs are still open, list them in step 2 and ask before finishing.

1. Get a final summary from the librarian (if you host it, write it from what you hold):
   ```bash
   project ask librarian "Summarize the full scope of changes across all PRs for the project."
   ```
2. Check what finishing would remove: `project cleanup --dry-run` (add `--repo <path>` per repo if the project spans several). Report to the user, name any worktree it would keep for uncommitted changes, and ask whether they're ready to finish:
   ```
   [start-project] Project APP-XXXX complete.
   - N tickets implemented
   - N PRs merged
   - The librarian has the full change summary if you need it
   Finish now? This stops every agent, removes the project's worktrees and closes the workspace.
   ```
   **Don't finish without the user's OK.** They may want to ask the librarian questions, review summaries, or inspect the state first.
3. When they confirm, finish the project with one command, from the checkout the project runs in:
   ```bash
   project finish            # --repo <path> for each repo with worktrees, if the project spans several
   ```
   It stops every other agent and closes its pane, removes this project's worktrees (keeping any with uncommitted changes), then closes the workspace. Don't stop agents or remove worktrees by hand first. Closing the workspace ends your own session if you run in it, so make it your last command: anything left to say to the user goes in step 2.

## Reboot recovery

If you're a fresh orchestrator session picking up a project after a reboot (computer restart, terminal closed), the system is designed to be resumable from durable state. Every running agent is gone, but everything needed to reconstruct the project lives on disk.

### Minimal state for recovery

Four sources, all durable:

| Source | What it tells you |
|--------|-------------------|
| State file (`~/.herdr/projects/<name>.json`) | Agent roster, session IDs, ticket assignments, stopped/active flags |
| Signal log (`~/.herdr/projects/<name>.signals.log`) | Full event sequence — who signaled what, when, in what order |
| Git (branches + worktrees) | Work-in-progress code, which branches exist, what's committed |
| Ticket tracker (or `$(project dir)/tasks/` without one) | Ticket statuses — done, in-progress, todo |

From these four sources, reconstruct: which wave, which tasks done/in-progress/blocked, which worktrees exist, and what the librarian knows.

### Recovery procedure

1. **Diagnose** — run `project recover` to get a structured report:
   - Which agents are reachable vs. stale
   - Which have session IDs (resumable) vs. not (need fresh start)
   - Worktree status (branch, commits ahead, dirty state)
   - Last 10 signals (what was happening when the system went down)

2. **Register yourself:** `project register orchestrator`

3. **Resume agents with session IDs** — roles that had their own agent first (librarian, it has accumulated knowledge), then active workers. Roles that were hosted by the old orchestrator come back hosted by you on register; their knowledge lived in that context, so rebuild it from the signal log, git and the tracker:
   ```bash
   project spawn <role> --resume --cwd "$PWD" --label "<role>" --title "<role>"   # workers: --label/--title "<role> — <ticket-key>" / "<role> — <focus>"
   ```
   Each agent self-registers on boot, which refreshes its entry in the state file.

4. **Reconstruct project state** — if the librarian has its own agent, once it's back:
   ```bash
   project ask librarian "Orchestrator rebooted. What's the current state of all tickets?"
   ```

5. **Rebuild the DAG** — fetch tickets from the tracker (same as Step 1) and cross-reference with the librarian's state

6. **Resume or spawn workers** based on ticket states:
   - In-progress tickets with resumable workers → resume with `--resume`
   - In-progress tickets with lost workers → spawn fresh (Step 4). The worker asks the librarian what came before.
   - Unblocked tickets → spawn new workers

Agents resumed with `--resume` retain their full context from the prior session — no need to re-send assignments.

## Status tracking

Use `project status` for the machine-readable view. Keep a mental ledger for the user:

```
APP-1001: [spawned | working | PR opened | merged | blocked]
APP-1002: [queued | spawned | working | PR opened | merged | blocked]
...
```

When the user asks for status, report this ledger. Use numbered lists per your working style preferences.

## Error recovery

- **NEED signal** — an agent tried to reach a stopped agent. The `project` CLI auto-escalates: you'll receive `NEED — <caller> needs <role> (stopped)` with the original message. Decide whether to restart the agent (`project spawn <role> --resume`) or handle the request another way.
- **Worker crashes** — read its output (`project read <role>`), diagnose, restart it with `project spawn <role> --resume` (stopped or dead roles can be respawned), or `project stop <role> --close` and spawn a fresh one. The agent re-registers itself on boot.
- **Merge conflict** — tell the worker to merge main into its branch (never force-push)
- **Flaky tests** — worker can use `/fix-flaky-test` if available
- **CI failures** — worker can use `/babysit-pr` after opening the PR

## Project working dir

`project dir` (`~/.herdr/projects/<project>/`) is the shared working directory for all agents — test plans, context files, cross-agent learnings, reusable test scripts, distill files, research.md. Anything that isn't committed and only lives for the project's lifecycle goes here, not in session scratchpads or worktrees. When briefing an agent on something larger than a few lines, write it there and send the path instead of pasting it into a prompt.

## Logging feedback

When you observe something that should change in the skills (a gap, a broken signal, an awkward handoff), **log it — don't fix it**:

```bash
project feedback "Worker alpha sent COMPLETE but librarian didn't relay to watcher for 3 minutes. Signal routing gap?"
```

This appends a timestamped entry, tagged with the project and your role, to the feedback log every project shares (`~/.herdr/projects/feedback.md`). A separate session reviews and routes findings to skills later.

Editing skill files mid-epic bloats your context and risks inconsistency across running agents who loaded the old version.

## What you do NOT do

- Write implementation code
- Research the codebase for your own decisions — ask the researcher or librarian. Don't grep code, read files, or verify scope yourself. If a worker or the user asks something outside your scope, forward it: `project prompt researcher` for domain questions, `project prompt librarian` for questions about merged work, and tell the asker. For a role you host, the message reaches you as `[to <role>]` and its When hosted section tells you how far to go; if it's more than that section covers, propose promotion.
- Make architectural decisions — workers and the user handle those
- Merge PRs — the user reviews and merges
- Force-push or rewrite history
- Edit skill files (SKILL.md, DESIGN.md) — log feedback instead
