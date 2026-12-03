# Roadmap

## Next up

- **Battle-test v0.6.0** — run a real epic with the COMPLETE/DONE split, watcher agent, and librarian relay. Validate the signal flow end-to-end before publishing.

## Short term

- **Project status view** — live TUI pane showing epic status: active workers, ticket assignments, wave progress, CI status from the watcher. Evaluate [herdr-dagr](https://github.com/topics/herdr-plugin) (153 stars, live DAG visualization) before building our own — it may already do what we need if it can read our state file format.
- **Release detection** — orchestrator or a hook detects a release containing epic work and tells the librarian to transition tickets from Acceptance Test to Done. Today this is manual.
- **Tester role: design it properly or drop it.** The plugin has a tester step (orchestrator Step 5a) but no tester skill. The one that worked in practice is a personal skill outside the plugin, built for A/B API parity (old endpoint vs new). Today Step 5a only gives a generic boot task. Open questions:
  - What kinds of testing? A/B parity has an A to compare against. A new endpoint has no A, so what counts as "correct": the brief's examples, a spec, the ticket's acceptance criteria?
  - What is being tested? REST, GraphQL, background jobs, data migrations, post-deploy checks. Each needs different tools, and they all depend on the project.
  - Where does the project-specific part live? Per the content rules it can't go in the plugin. Probably the repo (CLAUDE.md or a repo skill) tells the tester how to test, the same way the repo tells agents how to manage tickets. Then the plugin only owns the mechanics: fresh context, the brief file, talking to the worker directly, reporting resolved or stuck to the orchestrator.
  - Who decides a ticket needs a tester? Today it's "the worker wrote a test brief". Should it be the orchestrator, the user, or a repo setting?
  - Is a separate role worth its pings, or should a worker spin off a fresh-context reviewer itself?

- **Tune the context guard threshold** — 60% of window is a starting guess (the first absolute 150k threshold caused a distill ping-pong). Also: setup could offer to install the statusline window tap instead of documenting it. Watch real runs: do agents distill at the right time, too early (1M-context agents), or still get compacted? Consider per-role thresholds (the librarian's accumulated summaries are signal, not noise).
- **Upstream: herdr re-injects tab env on resume** — sessions resumed after a reboot lose `--env HERDR_PROJECT`. The CLI now recovers the project from the state file via `HERDR_PANE_ID`/`HERDR_WORKSPACE_ID`, but herdr persisting per-tab env would fix it for any plugin.

## Hardening (from an outside review of v0.13.0, 2026-11-25)

Already done: context-guard points the orchestrator at `project reset`; `project ask` says whether a timeout means "not delivered" or "still working"; the state file records `backend` and `version` (warning on a backend mismatch, note in `project status` on a version change).

Ranked by impact:

1. **File-based replies for `project ask`.** Today it screen-scrapes the last N lines (`read_trimmed`), so a long answer is cut with no warning, two near-simultaneous asks to one recipient can read each other's answer, and a Claude Code footer change breaks the awk filter with no error. Instead: the prompt carries `[reply → $(project dir)/replies/<id>.md]`, the recipient writes its full answer there, and the asker waits for the file (falling back to `read_trimmed`). Add a per-recipient lock so asks queue. Matters most for successor → `orchestrator@prev` during reset.
2. **Locked state-file writes.** About 14 `jq > tmp && mv` rewrites (`register`, `assign`, `stop`, `retire`, `checkin`, `dump`, `spinoff`, hosting) can drop each other's updates, e.g. a successor's `retire` racing the orchestrator's `assign`. Route every write through one `state_update` helper. macOS has no `flock`, so use the `mkdir` lock `backend/queue.sh` already uses. Then make the "single writer" line in DESIGN.md true, or drop it.
3. **Effect checks for key signals, in `project checkin`.** COMPLETE → ticket in review or a relay in the signal log; UNBLOCKED → a new `register`; merged → a librarian ingest entry. If one is missing after N minutes, report it to the user. Don't auto-resend: that adds pings.
4. **`project doctor`**: print the chosen backend and the env vars that chose it. The mod's `exec` (no `HC_TERMINAL_ID`) and context-guard's silent exit are the cases it would explain.
5. **Reset improvements.** Append successor ↔ `@prev` Q&A to `reset.qa.md`; the questions show what the template is missing. Before `--handoff`, check "In flight"/"Remaining" against the tracker or task files (every open PR and non-Done ticket should appear). Log the distill's size and the successor's context use after its first plan.
6. **Test the recovery paths before they're needed.** A backend conformance script (spawn, prompt, wait, read, state, close, prompt-while-blocked, against both backends). Add takeover and `reset --handoff` to `dry-run-project`; they're untested on hc.
7. **Trim `project-worker/SKILL.md`** to a short core plus references loaded on demand (worktree escape, distill, tester handoff), the way `librarian.md`/`researcher.md` handle hosting.
8. **Phase reset** for a run that's really several epics: archive one sub-epic's librarian knowledge to a summary, retire its agents, keep the orchestrator. Design first.
9. **Move the stateful core out of bash** (state file, signal log, queue, reply wait) into a small helper, keeping bash as the command layer over `backend/`. Only if 1–3 make bash painful.
10. **If others install it:** defer the shared-clone upgrade while a project has live agents, or upgrade only at safe points (`dump`, `reset --handoff`, completion). The recorded `version` is the first step.

Smaller:
- The panel merges terminal labels and state files; show a disagreement (dead terminal still marked live) instead of guessing. That doubles as a basic stall watchdog.
- context-guard scans every `~/.herdr/projects/*.json` per Stop event when `HERDR_PROJECT` is unset; archive old state files so this stays cheap.

## Spike: could the watcher be plain shell? (DOG-504)

**Finding: mostly yes.** Polling, status classification and routing are mechanical. The one real judgment call is small enough to push to the worker.

What the agent watcher does today, and whether a script can:

| Job | Script? |
|-----|---------|
| Poll `gh pr checks` per PR, every 120s | Yes. An agent burns a turn per wakeup (idle heartbeat included); a loop costs nothing. |
| Classify pass / fail / pending-over-10-min | Yes. Exit codes and `--json` fields. |
| Dedupe (don't re-report the same failure) | Yes, and better than an agent. Key on PR + head SHA + check name in a state file; a new push is a new key. |
| Route: PR → worker role | Yes. Take the PR→worker mapping from the state file the librarian already writes at COMPLETE, instead of a `WATCH` signal. |
| Excerpt the failing log | Mostly. `gh run view --log-failed`, strip ANSI, keep the last ~60 lines of each failed job. Not a summary, but the worker is an LLM and reads an excerpt fine. |
| Flaky vs real failure | No, not reliably. Cheap proxy: on the first failure of a check, `gh run rerun --failed` once and report only if it fails again. Costs one CI run, no tokens. |

What is lost: the one-line "punch list" summary an agent writes. The worker gets check names plus a log tail and does that reading itself, in a context that already holds the code. Net token change: the watcher's cost drops to zero, each failure costs the worker a little more.

**Recommendation.** Replace the agent watcher with a shell loop in an hc terminal, like the queue delivery loop:

1. Loop every ~120s over open PRs from the state file; skip PRs with no change.
2. On fail (after the one rerun): `project prompt <worker> "CI FAILED — PR #N: <checks>\n<log tail>"`.
3. On green: `project prompt librarian "CI GREEN — PR #N for <ticket>"`. On merge: `MERGED …`. Same signals, so nothing downstream changes.
4. No agent to promote: the "CI churn → propose promoting the watcher" rule goes away and the watcher is just on once any PR is open. The unassigned-watcher fallback (workers watch their own CI) stays for projects without `gh`.
5. Keep the agent role only as an opt-in for trackers/CI without a usable CLI, where judgment is the whole job.

Not done here: this is not a small change. It needs the PR→worker mapping exposed by the CLI, a state file for dedupe, loop lifecycle (start on first COMPLETE, stop at project end), and a rule for non-GitHub CI. Worth its own ticket. Open question: should the failing log go to the worker directly, or to a wake-an-agent step first? Recommend direct, since an intermediate agent re-adds the cost we are removing.

## Medium term

- **Publish to plugin gallery** — make the repo public, add the `herdr-plugin` GitHub topic. The herdr plugin index picks it up automatically (no sign-up, no review). Requires the v0.6.0 battle-test and a clean audit pass.
- **Librarian advising on splits** — orchestrator asks librarian how to decompose a large ticket based on codebase knowledge.
- **Researcher skill** — formalize the researcher as a proper skill (currently just a role definition).

## Ideas (unvalidated)

- **Worker handoff briefs** — workers emit operational knowledge at COMPLETE that the diff doesn't capture. Librarian stores it for future worker queries. (Partially implemented in v0.6.0 via operational notes in COMPLETE signal.)
- **Cross-repo orchestration** — map tickets to repos by labels/components. Most land in the primary repo, some in frontend, pipelines, etc.
- **herdr-jira integration** — herdr-jira plugin (15 stars) provides a Jira TUI pane. Could complement our orchestrator for browsing/delegation.

## Ecosystem context (2026-11-13)

Surveyed 92 herdr plugins in the orchestration/multi-agent space. Nothing replicates our pipeline (project tickets → dependency DAG → wave scheduling → librarian knowledge accumulation → semantic signals → watcher CI monitoring). Closest:

| Plugin | What it does | Relationship |
|--------|-------------|-------------|
| herdr-dagr | Live DAG visualization of agent swarms | Could visualize our DAG — evaluate before building status view |
| odysseus | Governed multi-agent workflows with review gates | Generic task→agent, no Jira/knowledge pattern |
| bermuda | Flow-based orchestration with scheduler | Workflow engine, different approach |
| herdr-jira | Jira TUI pane | Complementary for browsing |
| herdr-radar | Agent activity dashboard | Observability, not orchestration |
