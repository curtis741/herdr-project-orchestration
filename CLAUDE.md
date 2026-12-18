# Herdr Project Orchestration Plugin

Multi-agent project orchestration, packaged as a Herdr plugin. Works with any tracker that has parent/child tickets and status transitions (Jira, Linear, GitHub Issues, etc.).

## Design principle

Minimize context collapse by maximizing token quality with minimal extra token consumption. Every design choice — signal routing, role boundaries, durable artifacts, distill/restart — is evaluated against this. If a change doesn't improve token quality or reduce token waste, it probably doesn't belong.

Many feature requests here are brainstorming. Before designing one, give an honest verdict: worth building or not, and why, weighed against this principle. "Not worth it" or "marginal" is a useful answer; don't default to enthusiasm.

## Repo layout

```
bin/project                # Dev mode entry point (symlink to scripts/project.sh)
herdr-plugin.toml          # Herdr plugin manifest (actions + build hook + version)
GUIDE.md                   # New user guide (symlinked to ~/.claude/skills/PROJECT_GUIDE.md)
CHANGELOG.md               # User-facing changes per version (fed to running orchestrators on upgrade)
RECIPE.md                  # Install instructions for agents adding the mod to the Herdr app
mods/project-orchestration/
  main.js                   # Projects panel (Herdr app mod): roster, headings, menus; re-reads state files every 10s
  gpui-kit.d.ts             # Types for the app's UI API that main.js uses
  mod-setup.sh              # Mod install/upgrade: moves the share clone to the newest tag, runs setup.sh
scripts/
  project.sh               # The project CLI (symlinked to ~/.local/bin/project)
  backend/                  # hc.sh (Herdr app) and herdr.sh (classic): the same be_* functions, listed at
                            # the top of herdr.sh; a new one goes in both. queue.sh: delivery to blocked agents
  plugin-setup.sh           # Plugin build hook: brings the share clone forward, then runs setup.sh
  setup.sh                  # Creates symlinks for CLI + skills, installs context guard hooks
  release.sh                # Cut a release: version, CHANGELOG, commit, tag, push
  context-guard.sh          # Global Claude Code hook: nudges project agents to DISTILL before compaction
skills/
  start-project/SKILL.md    # Orchestrator skill
  start-project/DESIGN.md   # System design (role boundaries, constraints, known gaps)
  start-project/librarian.md # Librarian role definition (read by agents, not a skill)
  start-project/watcher.md   # Watcher role definition (CI monitor, read by agents, not a skill)
  start-project/researcher.md # Researcher role definition (read by agents, not a skill)
  start-project/task-files.md # Tracker stand-in for ticketless (WORK-) and dogfood (DOG-) projects
  project-worker/SKILL.md   # Worker skill
  dry-run-project/SKILL.md  # Signal protocol test harness
  guided-tour/SKILL.md     # DEMO mode — interactive onboarding via /start-project DEMO-XXX
docs/
  design.md                 # What the system is and how it works
  decisions.md              # Why: key decisions, open questions, feedback log
  roadmap.md                # What's next, short/medium term, ideas
  dogfood.md                # Dogfood mode: ticketless + wave merges, this repo only
```

Keep this map current: when you add a top-level dir or a file with its own role, add a line here. Locations belong here, not in notes elsewhere. A subdirectory gets its own CLAUDE.md only when it has rules that span its files and that reading one file won't show, such as an invariant between files or how to test or reload what's there. Don't write one to record where things are or what a grep finds in one call.

## Running a project

**From inside Claude Code:** `/start-project <epic-key>` — the orchestrator runs in your current session.

**From the terminal:** `project start <epic-key> "Project Label"` — creates a Herdr workspace with a dedicated orchestrator agent and kicks off `/start-project` in that workspace. The orchestrator lives in its own workspace so it doesn't share your session's context.

### Dev mode (testing this checkout)

Run `./bin/project start …` (or `./bin/project open …` for the dry run) from a checkout of this repo, and the project runs that checkout instead of the install. The state file records `dev: <checkout>` and `project status` shows `[DEV <checkout>]`. Every agent spawned in the project, including agents spawned by agents, gets `<checkout>/bin` first on PATH and reads the plugin skills from `<checkout>/skills/`. The installed links are untouched, so other projects keep running the release. `PROJECT_DEV=0` turns it off; `PROJECT_DEV=<checkout>` turns it on for a project started elsewhere. In your own session, use `./bin/project` or put `bin/` first on PATH, and read skills from `skills/` rather than invoking `/start-project` or `/dry-run-project`, which load the install. Not covered: the global context-guard hook still runs the installed script (its reload hint is mapped to the checkout by the dev-mode note).

### Demo mode (guided tour)

When the epic key starts with `DEMO-`, the orchestrator runs a **guided tour** — a scripted walkthrough where the user drives each step by talking to agents in their panes. Spawns a researcher, librarian, and one worker on a trivial task. One automatic signal chain fires to show the handoff machinery.

Use this to onboard new users before running a real project.

### Ticketless mode

When the epic key starts with `WORK-`, or is empty (`project start "" "<goal>"` picks the next `work-NNN`), there's no tracker. The label is the goal; the researcher turns it into task files in `$(project dir)/tasks/`. Workers still open PRs. See `skills/start-project/task-files.md`.

### Dogfood mode

When the epic key starts with `DOG-`, the orchestrator runs in **dogfood mode**: ticketless mode plus no PRs, with changes merging per-wave through a review branch. See `docs/dogfood.md` for the full protocol. It only runs inside a checkout of this repo; `project start` refuses it elsewhere.

Use this when testing orchestration changes on this repo.

## How to refine skills

1. **Run a project** with `/start-project` — observe what breaks, what's awkward, what's missing
2. **Log findings** as bullets in the "Feedback — New" section of `docs/decisions.md`. Agents' own `project feedback` entries land in `~/.herdr/projects/feedback.md` (one log for every project, each entry tagged `<project>/<agent>`); triage it here too and delete entries once routed
3. **In a separate session** in this repo, route each finding:
   - Behavioral rule for a role → that role's `SKILL.md`
   - System-level design decision → `skills/start-project/DESIGN.md`
   - Key decision that shapes the whole system → `docs/decisions.md` § Key decisions
   - Not durable / ephemeral → nowhere
4. **Review** all skill files for coherence after a batch of changes — catches signal mismatches, stale instructions, role overlaps
5. Move applied findings from "New" to "Applied" with a `→ <destination>` annotation
6. Commit and push — `herdr plugin update` pulls changes through the symlinks

**Don't refine skills in the same session that's running the epic** — context bloat from reading/editing skills degrades the orchestrator.

## Prompting running agents

When the user asks you to message a running agent (e.g. "ask pane wF:p4W about X"), you're outside the project — no `$HERDR_PROJECT`, not a registered agent. Use `herdr agent prompt` directly (run `herdr agent send-keys <pane> ctrl+s` first so the user's half-typed draft is stashed rather than merged into your message), and prefix with `FEEDBACK (from project maintainer):` so the agent knows it's a meta question about the system, not a task instruction.

## Upstream dependencies

- [herdrdev/herdr-core#259](https://github.com/herdrdev/herdr-core/issues/259) — plugin subcommand registration. Would let us drop the `~/.local/bin/project` symlink in favor of `herdr project <args>`.

## Signal economy

Minimize inter-agent chatter. Every signal burns tokens in both the sender's and receiver's context. Design signal flows so each event has **one routing point** — don't fan out the same information to multiple agents when one can relay a compact summary. The librarian is the routing point for worker lifecycle signals; the orchestrator gets only what it needs to act.

When refining skills, watch for duplicate signals (same event sent to multiple agents) and ask: can one agent relay a summary instead?

**Treat every ping as expensive, even when it looks cheap.** A message wakes the receiver, costs a turn on both sides, and often triggers a reply or a relay. Chatty flows cascade. Before adding a signal, ask whether a file, the spawn itself, or the state file already carries the information. Handshakes (boot → READY → assignment, "reply 'ready' when understood") are the classic waste. The agent's first task should be its whole job.

**Brief by reference, not by copy.** Whoever has the context writes it down once: a ticket, a task file, a spinoff brief, a handoff or a test brief in `$(project dir)`. Everyone else passes the key or path. The orchestrator routes work but doesn't need to know what's in it, so it never pastes a ticket description or brief into a prompt. Text that passes through an agent ends up in its context.

## Content guidelines

Skills must not contain organization-specific or user-specific references — no company names, internal repo paths, internal URLs, product names, or team-specific tooling. Use generic placeholders. This plugin is meant to work for any project in any codebase.

Skills must also be **tracker-agnostic**. Don't reference specific tools (e.g. "Jira MCP", "Linear MCP") or assume which tracker the user has. Describe *what* to do ("read the project's tickets", "transition the ticket to In Progress"), not *which tool to call*. The agent figures out the tracker from its available MCP tools and the repo's project memory/CLAUDE.md. The repo — not the plugin — tells agents how to do ticket management.

## Releasing

- Version lives in `herdr-plugin.toml` (single source of truth). Releases are minor unless the user asks for a patch.
- Release with `scripts/release.sh <<'EOF'` + the CHANGELOG bullets on stdin. Minor by default; pass `patch` only when the user says so (`--dry-run` to preview). It bumps the version, adds the entry, commits `Release X.Y.Z: <first bullet's bold lead>`, tags `vX.Y.Z` and pushes main with the tag. The tag is what ships it: installs move to the newest `v*` tag (`project update`, the daily check), never to `main`.
- `CHANGELOG.md` entries are sent to the running orchestrator on `herdr plugin update` — only include changes that affect behavior of running agents (new commands, changed signals, skill changes). Internal cleanup, repo structure, or dev tooling changes don't belong. A patch with nothing for running agents (a panel tweak, a CLI fix) can skip the entry: `scripts/release.sh patch </dev/null` ships it with no CHANGELOG entry, so installs update without messaging orchestrators. The orchestrator does not fan out updates to other agents — workers are short-lived and pick up new skills on recycle; long-lived agents get recycled at the user's discretion.
- After any batch of changes, run a fresh subagent to audit for identifiable information (company names, internal URLs, repo paths, product names). Repeat until it comes back clean. The audit agent should have no prior context about what was there.
