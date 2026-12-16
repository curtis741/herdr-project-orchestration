# Decisions & Feedback

Key decisions with reasoning, open questions, and the feedback log from real epic runs.

## Key decisions

- **All agents communicate via `project` CLI** — `project prompt <role>` (fire-and-forget signals) and `project ask <role>` (questions that return the reply to stdout). The CLI resolves roles to pane IDs from `~/.herdr/projects/<project-name>.json`. The orchestrator writes the state file; agents read it. The project name is injected as `HERDR_PROJECT` via `herdr tab create --env`, so every agent resolves the same state file without flags. Session IDs are stored alongside pane IDs for cross-time queries (`--resume` a finished worker's session). **Why:** The dry-run test (2026-11-10) showed agent names collide across workspaces (`orchestrator` matched agents from other projects), and agents that ran `herdr agent list` hallucinated targets or refused to act. Pane IDs are unambiguous; the state file maps human-readable roles to them.
- **Librarian and researcher are on-demand, not always-on** — prompt them when there's work (merged diff to ingest, domain question to answer, lifecycle signal to process). Their value is accumulated context, not uptime. Both are reconstructable from the tracker + git if the session dies, just slower.
- **Librarian ingests after merge only** — WIP diffs are noise. Librarian sits on main, no worktree.
- **Librarian owns ticket transitions** — receives lifecycle signals (STARTING, DONE, merged) and transitions tickets in the tracker. Keeps ticket management off the orchestrator and workers.
- **Researcher is long-lived, one per project** — accumulates domain knowledge (data schemas, traffic patterns, external API details). Workers and the orchestrator ask it questions. Don't spin up throwaway research agents — the accumulated context is the value.
- **Workers implement, researcher investigates** — when the orchestrator needs context from a worker's domain, ask the worker for a brief summary, then hand it to the researcher. Don't send workers off to investigate data schemas.
- **Max 3 concurrent workers** — starting guess, tunable.
- **Cross-repo** — orchestrator maps tickets to repos by labels/components. Most land in the primary repo, some in `frontend/`, `pipelines/`, etc.
- **One workspace per project** — all roles (orchestrator, librarian, researcher, workers) are tabs in a single Herdr workspace. Workers use git worktrees inside the repo dir (`.worktrees/<project>/<ticket>/`) for branch isolation, but their Claude sessions start scoped to the repo root for shared memory and session visibility.
- **Worker reuse is librarian-advised** — the librarian proactively recommends reuse or fresh worker in its UNBLOCKED signal, based on the coupling between tickets. Reuse when the next ticket builds on internals; fresh when it only needs the interface. No hardcoded chain-length rule.
- **Orchestrator does not research** — it reads the tracker, manages the DAG, and spawns agents. It never greps the codebase or reads implementation files. When it needs that information, it asks the librarian or researcher. On restart, it asks the librarian for ticket/PR status rather than querying GitHub directly.
- **One-off fixes are spun off** — any agent (or the user) can run `project spinoff` with a self-contained brief. The CLI spawns a throwaway worker outside the wave cap (max 2 concurrent), with no ticket. The PR references the epic, and the worker closes itself after merge. This replaced "researcher cannot spawn workers": routing through the orchestrator cost three hops and made it a context relay.
- **Tester agent** — an independent tester with fresh context catches bugs the implementer misses (no implementation assumptions). Spawned by the orchestrator when a worker's DONE signal includes a test brief. Ephemeral — one per API ticket.
- **DAG ownership is shared** — orchestrator builds the initial DAG from the tracker. Librarian monitors it alongside PR summaries and auto-detects unblocked tickets when dependencies merge. Librarian signals; orchestrator acts.
- **Distill signal goes directly to orchestrator** — DISTILL is an operational signal about agent health, not a lifecycle event. It bypasses the librarian (unlike STARTING/COMPLETE/DONE) because: (1) the librarian doesn't need to act on it or track it, (2) the orchestrator is the only agent that can stop/restart others, (3) routing through the librarian would add signal latency when the agent is already degrading. The fresh restart uses the agent's own state summary (DISTILL.md), not `--resume`, because carrying the noisy context forward defeats the purpose.
- **COMPLETE / DONE signal split** — `COMPLETE` means "implementation complete, PR is up" (transitions to In Code Review). `DONE` is optional, only for post-merge verification work (data migration verified, production checks passed — transitions to Done). Most tickets only send `COMPLETE`.
- **Lifecycle signals flow through the librarian** — workers send `COMPLETE` and `DONE` to the librarian only. The librarian transitions tickets, stores operational notes, routes to the watcher (CI monitoring) and orchestrator (wave advancement). One routing point, one signal path. Reduces duplicate token burn from workers fanning out the same event to multiple agents.
- **Watcher agent** — long-lived CI monitor, one per project. Receives watch assignments from the librarian, polls CI status, reports failures directly to workers, reports green to the librarian. Doesn't fix code, doesn't mark PRs ready, doesn't talk to the orchestrator. Context stays lean because it only reads CI output, not implementation code.

## Evaluated and kept

- **`project` CLI vs herdr native agent commands** (2026-11-13) — audited every `project` subcommand against herdr 0.9.5 capabilities. herdr's `agent start <name>` + `agent prompt <name>` could replace our role→pane resolution, but `project prompt` adds FROM prefixes, NEED escalation for stopped agents, and ticket tracking — all of which we use. The resolution cost is one `jq` read of a tiny JSON file. `hc` (herdr-core's parent/child agent model) is not available locally. Conclusion: the project CLI is a thin semantic layer on herdr plumbing, not a reimplementation. Not worth refactoring.

## Open questions

- **Concurrency limit** — is 3 right? Depends on machine resources and task size.
- **Worker-to-worker direct chat** — currently routed through the librarian. Tightly coupled tickets might want a shortcut.
- **Ingestion depth** — diffs alone, or also PR descriptions for business context?
- **Project researcher skill** — a long-lived agent that answers domain questions. Not yet formalized as a skill.
- **Librarian advising on splits** — orchestrator asks librarian how to decompose a large ticket based on codebase knowledge.
- **Release detection** — orchestrator or a hook detects a release containing epic work and tells the librarian to transition tickets from Acceptance Test to Done. Today this is manual.
- **Tester beyond API parity** — could the tester generalize to non-API work (data migration verification, background job output checks)?

## Feedback — Applied

Findings from real epic runs that have been worked into skills or DESIGN.md.

- **Spinoffs landed in the wrong repo and under the wrong role (work-002)** → `scripts/project.sh`, `start-project/researcher.md`, `project-worker/SKILL.md`: the pre-register hook read `$name`, which the hc backend's `be_spawn` shadows with the terminal name, so a spinoff registered as `<project>-<name>` and its own `register` made a second entry. That caused the name collision (the short name stayed free for `next-worker`), `prompt <name>` refusals, and a spinoff cap that counted entries `stop` never touched. Separately, the repo default took `dirname` of `--git-common-dir`, which inside a submodule is the superproject's `.git/modules/`, so the worktree landed there. Now a `_main_checkout` helper resolves submodules (also used by status and cleanup), the brief and success line give the absolute worktree path, and the skills say to pass `--repo` when the fix lives in another repo or submodule.

- **Researcher relayed decisions through the orchestrator** → `start-project/researcher.md`: "ask the user when reachable" never said what reachable meant, so a researcher defaulted to flagging the orchestrator. It now asks the user in its own pane at the moment it hits the decision, and tells the orchestrator only when the answer changes tickets or dependencies, or when the question has gone unanswered.

- **Scope creep judgment call** → `project-worker/SKILL.md`: small fixes that unblock the ticket, just do it; separate units of work, signal SCOPE.
- **Back-channel to orchestrator** → `project-worker/SKILL.md` + `start-project/SKILL.md`: workers message orchestrator directly via `herdr agent prompt`, orchestrator name included in worker prompt.
- **Worktree cleanup after merge** → `start-project/SKILL.md` Step 5: remove worktree after merge unless sequential chain continues.
- **Worker must branch from main** → `project-worker/SKILL.md` Step 2b: `git log --oneline main..HEAD` check + rebase if needed.
- **No shared memory in worktrees** → RESOLVED: workers now start scoped to the repo root and cd into `.worktrees/<project>/<ticket>/`. They share project memory, `/resume`, and session list with the primary checkout.
- **Worker → librarian lifecycle signals** → `start-project/librarian.md`: STARTING → In Progress, DONE → In Code Review, merged → Done. Workers message librarian directly; orchestrator stays lightweight.
- **Researcher is long-lived** → key decisions above + `start-project/DESIGN.md`: one researcher per epic, accumulates domain knowledge, don't spin up throwaway agents.
- **Don't make workers research** → key decisions above: workers summarize what they know, researcher investigates.
- **Researcher not planner** → key decisions + open questions above: after initial slicing it's a knowledge service, not a driver.
- **Spike closure** → `start-project/SKILL.md`: skip research if epic already has populated children; research agent closes its own spike via librarian.
- **Research reporting** → `start-project/librarian.md`: librarian stores research findings alongside merged diffs.
- **On-demand librarian/researcher** → key decisions above + `start-project/DESIGN.md` constraints: prompt when there's work, don't keep polling.
- **Release detection** → `start-project/DESIGN.md` design decisions: not yet implemented, noted as future automation.
- **Orchestrator restart mid-epic** → `start-project/DESIGN.md` design decisions: operational pattern, Herdr agents survive across sessions.
- **Tester agent pattern** → `project-worker/SKILL.md` Step 8 (test brief output), `start-project/SKILL.md` Step 5a (tester spawning), `start-project/DESIGN.md` (tester role, interaction model, API parity playbook).
- **State persistence** → `start-project/SKILL.md` § Restart recovery (procedure), `start-project/DESIGN.md` § State recovery.
- **All agents need collaborator names** → `start-project/SKILL.md` Step 3: researcher boot prompt now includes orchestrator + librarian agent names.
- **Workers need worktree escape hatch** → `project-worker/SKILL.md` § Worktree escape: user-initiated procedure to move from worktree to primary checkout.
- **Librarian should track DAG and auto-unblock** → `start-project/librarian.md` § DAG tracking: librarian monitors dependency graph, signals orchestrator when tickets are unblocked.
- **Researcher should request small workers** → `start-project/DESIGN.md`: researcher cannot spawn workers. Flags to orchestrator.
- **Researcher should flag out-of-scope work** → `start-project/SKILL.md` Step 3: researcher boot prompt includes instruction to flag out-of-scope work immediately.
- **Orchestrator should not do research** → `start-project/SKILL.md` § What you do NOT do + § Restart recovery.
- **Researcher boot prompt must include agent names** → `start-project/SKILL.md` Step 3.
- **Researcher should create tickets for scope gaps** → `start-project/SKILL.md` Step 3 + `start-project/DESIGN.md`.
- **Orchestrator should name workspace descriptively** → `start-project/SKILL.md` Step 3.
- **Orchestrator should delegate PR/merge status to librarian** → `start-project/SKILL.md` § Reboot recovery + `start-project/librarian.md` § PR and ticket status queries.
- **Researcher is long-lived, not idle-shutdown** → `start-project/SKILL.md` Step 6a + `start-project/DESIGN.md` constraints: researcher stays up for the project like the librarian. Idle is its correct steady state — it accumulates domain context (data shapes, API details, feasibility findings) that's expensive to rebuild. The v0.3.0 "shut down idle agents" rule applies to workers and testers only.
- **`project stop` replaces `unregister`** → `scripts/project.sh` + `start-project/SKILL.md` Step 6a: stopping an agent marks it `stopped: true` in the state file but preserves session_id, pane_id, tickets, and worktree path. `project register` clears the stopped flag on re-register. `project status` shows stopped agents without querying herdr. `project prompt`/`project ask` refuse to message stopped agents with a clear error. `project next-worker` reuses stopped worker names. No data is ever deleted from the state file.
- **Compaction lost project context** (real project run) → `project-worker/SKILL.md` + role files + `DESIGN.md`: prefer distill over compaction; after a compaction, check `$HERDR_PROJECT`/`project roster` and re-read the skill. Hook-based automation → `roadmap.md`.
- **DISTILL handoff: file path, git noise, old-agent shutdown** (real project run) → `start-project/SKILL.md` § DISTILL requests + `DESIGN.md`: distill file is `$(project dir)/<role>.distill.md` (never in the worktree); orchestrator passes the path without reading it; successor spawns in a new tab, may question the predecessor by pane ID, then runs `project retire <old-pane>`. `project register` keeps prior session IDs in `previous_sessions`.
- **Intercept compaction with DISTILL** (real project run) → skill guidance now; automatic hook → `roadmap.md`.
- **Terminal title after rotation** (real project run) → `start-project/SKILL.md`: every `herdr agent start` passes `-- -n <role>` so the session/terminal title is the role, not a summary of the boot prompt.
- **Env var loss on reboot** (real project run) → `scripts/project.sh`: when `HERDR_PROJECT` is unset, resolve the project from the state file claiming `$HERDR_PANE_ID` (or `$HERDR_WORKSPACE_ID`). Upstream herdr fix → `roadmap.md`.
- **Project dir as shared working area** (real project run) → `project dir` command + all role files + `DESIGN.md` § Project working dir: test plans, context files, cross-agent learnings, test scripts, distill files — anything uncommitted that lives for the project's lifetime. Role-prefixed filenames.
- **Two researcher use cases: ask vs. punt** (real project run) → `project punt` command + `project-worker/SKILL.md` § Asking for help + `researcher.md` Phase 2 + `DESIGN.md`: a punted problem is owned by the researcher; findings no longer bounce back through the worker.
- **`project research` rejected an idle researcher as "busy (done)"** (real project run) → `scripts/project.sh`: only `working` counts as busy.
- **Intercept compaction** (maintainer follow-up) → `scripts/context-guard.sh` + `setup.sh` + `DESIGN.md` § Knowledge pressure and distill: global Stop hook nudges DISTILL past a token threshold; SessionStart `compact` hook re-orients if compaction happens anyway. No-op outside registered project agents.

- **Worker request flow too many hops / throwaway worker for one-off problems** (2026-11-20 run, researcher) → `project spinoff` + `spinoff-done` in `scripts/project.sh`; spinoff mode and § Spinning off a fix in `project-worker/SKILL.md`; `researcher.md` scope boundaries; `librarian.md` spinoff handling; `start-project/SKILL.md` § Spinoffs; `DESIGN.md` decision rewritten. Brief template (problem / why / evidence / fix / don't touch / done when) added after the researcher asked for the *why* to be included.

- **Full project reset was a 10-minute manual sequence** (2-week, 3-epic run, orchestrator + user): prompt all agents to dump state, wait, stop and close them, write a master distill, boot a fresh orchestrator from it → `project dump` + `project reset [--handoff]` in `scripts/project.sh`; `start-project/SKILL.md` § Pausing and resetting the project; `DESIGN.md` § Knowledge pressure and distill.

- **Librarian missed merges** (app-8745: five PRs merged with no signal, a ticket left in Backlog) → `start-project/librarian.md` § Catch up before you trust your records: on any signal or question, compare main against the last ingested commit and ingest what's new first (local `main` in dogfood mode).
- **Librarian re-relayed researcher findings** (app-8745) → `start-project/librarian.md`: message the orchestrator only for ingest replies, COMPLETE relays, `UNBLOCKED`, `PROJECT_COMPLETE` or news it hasn't had; research findings are recorded silently.
- **Stale distilled summary answered a worker** (app-8745) → `start-project/librarian.md` § When in doubt, read the code: check a claim that will drive implementation against main before sending it.
- **COMPLETE relay prompted a watcher that had no agent** (app-8745) → `start-project/librarian.md` COMPLETE relay step 3: WATCH only when `project status watcher` isn't `unassigned`.
- **Nobody closed a finished worker** (app-8745) → `project-worker/SKILL.md` § Closing yourself + `start-project/DESIGN.md` worker lifetime + `start-project/SKILL.md` Step 6: the user chose that a worker with nothing left after its last DONE runs `project stop <role> --close`; anyone else goes through the orchestrator.
- **Orchestrator stopped a worker right after COMPLETE** (app-8745) → `start-project/SKILL.md` Step 6: the worker's fate is decided on merge (or a no-PR DONE). COMPLETE means a PR is open, not that the work is done.
- **Approach change sent as SCOPE, PR state left stale** (app-8745) → `project-worker/SKILL.md` § Asking for help: a new approach to the same goal isn't a SCOPE; a PR closed after COMPLETE is re-signalled as `STARTING — <key> again`, then a new COMPLETE.
- **Worker adopted a suggested name without checking it** (app-8745) → `project-worker/SKILL.md` Step 3: check a suggested name or structure against the code it pairs with, and push back if it doesn't fit.
- **Worker relayed an access request through the orchestrator** (app-8745) → `project-worker/SKILL.md` § Asking for help: what only the user can unblock goes to `AskUserQuestion` in the worker's own pane; the orchestrator gets one BLOCKED line at most.
- **Worker skipped a routed context file** (app-8745: a CLAUDE.md table keyed on a phrase for the user to say) → `project-worker/SKILL.md` Step 1: load the context file for every area you change, whatever trigger the mapping names.
- **Parallel workers clobbered a shared test database** (app-9825) → `project-worker/SKILL.md` Step 5: the user approved a generic rule: use the repo's per-process isolation, one per role, and name it in the test brief.
- **No review of the sliced plan before wave 1** (app-9925) → `start-project/researcher.md`, `SKILL.md` Step 3, `task-files.md`, `DESIGN.md`: the researcher, which holds the plan, confirms it with the user in its own pane before reporting (and makes the ticketless/tracker offer); the orchestrator doesn't ask again.
- **Duplicate builds from a worker's forwarded finding** (app-9825: two identical index PRs) → `start-project/researcher.md` + `SKILL.md` Step 4c + `DESIGN.md`: before a finding becomes its own ticket, the researcher (and the orchestrator before spawning) checks whether the finder is building it, and tells the finder not to when a new ticket takes it.
- **`.worktrees/` "already gitignored"** (dog-901) → `start-project/SKILL.md` Step 4a + `DESIGN.md`: check, and add it to `.git/info/exclude` if missing.
- **`project cleanup` deleted other projects' worktrees; scanned the main checkout from a linked one** (app-8745, dog-901) → `scripts/project.sh` + `start-project/SKILL.md` + `DESIGN.md` + `project-worker/SKILL.md` + docs: worktrees live at `.worktrees/<project>/<ticket>/` (spinoffs, review branches and a worker's scratch worktrees too); cleanup only touches its own project, keeps dirty worktrees, resolves the checkout it runs in, takes `--repo` more than once. Old-style worktrees count only when this project assigned the name.
- **No safe way to finish a project** (app-8745: worktrees removed by hand) → new `project finish` (the user chose a command over extending cleanup) + `start-project/SKILL.md` Step 7: stop every agent with `--close`, clean up the project's worktrees, close the workspace, after the user's OK.
- **Dogfood review branch collided with a stale `wave-N-review`** (dog-500) → `docs/dogfood.md`: the branch is `<project-key>-wave-N-review`, from local main; the reviewer stops with BLOCKED if it exists. Found in dog-902: the reviewer fast-forwards main with `git -C <primary checkout>` because `git checkout main` fails in a worktree.
- **`spawn --resume` then `prompt` left the prompt unsubmitted** (work-002) → `scripts/backend/hc.sh`: a resumed agent with no task is waited on until it reports, and a send to a booting agent is refused as unavailable so it's retried or queued.
- **Verified already fixed (no change):** messages to a pane blocked on `AskUserQuestion` (app-8745, app-9825) now queue through the backend; no `set -- $pair` loop is left in the skills (app-8745); spawned hc tabs load the user's shell rc since 0.13.1 (app-8745); `project feedback --help` prints usage.

## Feedback — New

Findings not yet worked into skills. Move to "Applied" after routing.

- **Dev-mode test of single-shot boot (dry run + dog-901).** No READY anywhere, no worker → orchestrator message at boot, no assignment PROMPT after a spawn. Workers read `Task: <path>` and the worker skill themselves. Leftovers found on the way:
  - `project start` pre-registers the orchestrator, and the skill's register step registers it again (two REGISTER lines, no signal). Harmless; the skill step only matters for an in-session `/start-project`.
  - Dry run: `project register orchestrator` hosts the librarian, so the dry run's `spawn librarian` logs as a PROMOTE. Harmless, but the log reads oddly.
