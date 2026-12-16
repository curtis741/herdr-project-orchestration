# CLI Reference

The `project` CLI handles inter-agent communication and state management. All agents use it to send signals, ask questions, and look up each other's pane IDs.

## Commands

### `project init <project-name> [workspace-id]`

Create a project state file. Prints `export HERDR_PROJECT=<name>` — wrap in `eval` to set the env var.

### `project register <role>`

Register this agent: records its terminal and session in the state file. Sends no signal (the boot task is the whole assignment, so nobody waits for READY). Pane ID and session ID are auto-detected. Pass explicit IDs only for crash recovery (`project register <role> <pane-id> [session-id]`).

### `project adopt <epic-key> <role> [label] [--session ID]`

Run from a plain session (not yet in a project) that already holds a role's context: say, a session that triaged ideas into task files, which is the researcher's job. It records this session under `<role>`, with its session ID, directory and terminal, marked `adopted` and not live. A new project gets a state file with no workspace, plus the label if one is given. Any role works: `researcher`, `librarian`, a worker name, or `orchestrator`. It prints the project dir. The session then finishes its artifacts there. If it should start fresh, it writes `<role>.handoff.md` there. Then it exits.

`project start <epic-key>` keeps the adopted roles and the stored label. An adopted orchestrator is started by `project start` itself: from its handoff with fresh context, or with its session resumed. The orchestrator doesn't host an adopted librarian or researcher. At boot it promotes each adopted role (`project promote`). `project status` shows the role as `adopted` until then. Messages to it escalate to the orchestrator as `NEED`, the same as for a stopped role. A resume runs in the directory the session was adopted from, and is refused while that session is still running. Into a project that is already running, adopt only records the role, so ask the orchestrator to promote it. The session ID comes from `$CLAUDE_CODE_SESSION_ID` or the terminal; pass `--session` if neither has it.

### `project stop <role>`

Stop an agent. Marks it as stopped in the state file but preserves its session ID, pane ID, and ticket history for later resume. On a hosted role it only un-hosts the role, which becomes `unassigned` (the host is never stopped or closed); stopping a host un-hosts the roles it hosts. A role that had its own agent stays `stopped`.

### `project host <role>`

The calling agent takes on a role. The registry points the role at the caller's terminal, marked `hosted by <caller>`. Messages for the role arrive prefixed `[to <role>] `. Refused if the role has its own live agent or the caller is not registered. The orchestrator does this automatically for librarian and researcher when it runs `project register orchestrator`. The watcher starts unassigned.

### `project promote <role> [spawn options] (--task … | --task-file PATH | --resume)`

Give a hosted role its own agent: a `project spawn` seeded from the handoff the host wrote. The role's entry now points at the new agent; the host is never stopped or closed. An adopted role (`project adopt`) is promoted the same way: `--task-file` with its handoff, or `--resume`. The resume runs in the adopting session's directory unless you pass `--cwd`. Same options as `spawn`. `project spawn <role>` on a hosted role behaves the same. On an unassigned role, `promote` is just a `spawn` (no handoff needed): it assigns the role.

### `project next-worker`

Print the next available worker name (NATO alphabet: alpha, bravo, charlie...).

### `project assign <role> <ticket-key>`

Track a ticket assignment to a worker. Supports multiple tickets per worker.

### `project prompt <role> <message> [--wait] [--timeout N]`

Send a message to an agent. Fire-and-forget by default. `--wait` blocks until the agent finishes processing. To an unassigned role it fails at once (exit 1, `<role> has no agent — do it yourself`): nothing is sent or queued and the orchestrator is not told.

### `project ask <role> <question> [--timeout N] [--lines N]`

Send a question, wait for the agent to finish, and print its response to stdout. Blocking. An unassigned role fails like `prompt`.

### `project read <role> [--lines N]`

Read an agent's recent pane output. Non-blocking. Default: 40 lines.

### `project research <question>`

Ask a domain question routed to the researcher agent (the orchestrator if the researcher is unassigned or stopped). Async — the answer comes back via prompt.

### `project roster`

Print the current role-to-pane-ID map. Hosted roles show the host's pane and `hosted by <host>`. Known roles (librarian, researcher, watcher) with no agent and no host show `unassigned`.

### `project status`

Show agent states (idle, working, blocked) for all registered roles. A dev-mode project (started from a checkout of the plugin repo, see CLAUDE.md § Dev mode) shows `[DEV <checkout>]` after its name. A hosted role shows its host's state and `hosted by <host>`; an unassigned role shows `unassigned`. `project status <role>` prints the one word `unassigned` for it.

### `project info`

Print the project name, workspace ID, and agent count as JSON.

### `project name`

Print the current project's key; exit 1 if the caller is in no project. Backend-neutral — skills use this to detect an existing project and to fill the PR footer instead of reading `$HERDR_PROJECT`.

### `project resolve <role>`

Print the pane ID for a role. For scripting.

### `project session <role>`

Print the session ID for a role. For `--resume` or `SendMessage`.

### `project file`

Print the path to the project state file.

### `project log [--tail N]`

Print the signal log. Default: last 50 entries.

### `project log-decision <decision-type> <payload>`

Log an orchestrator decision (wave transition, spawn, etc.).

### `project recycle <role> [--timeout SECS]`

Fresh context, same role, one command. Prompts the agent with `DISTILL_ACK` and waits (default 300s) for it to write `$(project dir)/<role>.distill.md`. Then spawns a takeover successor in a new tab with the role's original label, title and cwd (recorded in the state file by `spawn`) and a fresh session. The successor's boot task is the role's original spawn task (kept in `<role>.boot.md`) plus takeover steps: register, read the distill file, ask the predecessor (`<role>@prev`) if needed, `project retire <role>`, carry on.

A blocked or stuck agent, or one that goes idle without writing the file, is left running and the command exits 1; answer the prompt or re-run. Same rule as `dump`: nothing is killed mid-write. Refuses hosted or unassigned roles (nothing to recycle), stopped or dead agents, and the caller's own role (send `DISTILL` to the orchestrator instead). Roles spawned by an older version have no recorded settings; the command falls back to the current directory and the role name for label and title.

### `project dump [--timeout SECS]`

Pause the project: every other live agent writes unreported state to `<role>.final.md`, then is stopped and its pane closed. Hosted roles are skipped (their host answers for them). Writes `paused_at` to the state file; any later `register` or `spawn` clears it. The mod's Paused list reads it.

### `project close`

Close the project's workspace. Writes `closed_at` first, which keeps the project out of the mod's Paused list.

### `project cleanup [--dry-run] [--repo <path>]...`

Remove this project's worktrees that no live agent holds, then `git worktree prune`. It only looks at `<checkout>/.worktrees/<project>/` and at old un-namespaced `.worktrees/<name>/` worktrees whose name this project assigned or starts with `<project>-`; other projects' worktrees in the same repo are never touched. One with uncommitted changes is kept and reported. The checkout is the one it runs in (from inside a worktree, the checkout that holds it), so it works from a linked checkout. `--repo` (repeatable) names other checkouts.

### `project finish [--repo <path>]...`

End the project: stop every other agent and close its pane, run `project cleanup` (with the same `--repo` options), then `project close`. The orchestrator's last command, after the librarian's final summary and the user's OK.

### `project observe`

Read-only snapshot of the project: agents and their status, recent signals, active blockers, and worktree state. Non-blocking — useful for checking in without interrupting agents.

### `project update`

Moves the install to the newest release now, instead of waiting for the app's daily check on start or `herdr plugin update`. Fetches release tags, moves the share clone (`~/.local/share/project-orchestration`) forward to the newest `v*` tag (never back), relinks, and sends running orchestrators the CHANGELOG entries since their version. With the app's mod installed, it runs the mod's `mod-setup.sh` so the panel's files are refreshed too (the app reloads them). Agents already running pick up the new CLI on their next call, and new skills when they're recycled.

When a newer release exists, `project` prints `project: vX is out … run 'project update'` once a day, at a plain shell only; project agents don't see it.

## Global flags

- `--project <name>` — override `$HERDR_PROJECT`
- `-h`, `--help` — show usage

## Message routing

Messages sent with `project prompt`, `ask`, `research`, `punt` and spinoff-done arrive in a tag naming the sender: `<hc from="<addr> <project>-<role>">…</hc>` on the Herdr app, `<project from="<role>">…</project>` on classic Herdr. When both are present (a message that was queued for a blocked agent and delivered later by a `dlv-` courier terminal), the inner `<project from>` is the sender. No tag means a human. The CLI marks the sender through the backend (`be_prompt --from <role>`): hc adds its own envelope, so the plugin only adds `<project from>` where hc's is missing or names the courier. A message for a role the receiver only *hosts* starts with `[to <role>] `, so the host knows which role's rules apply. An agent that messages a role it hosts itself is refused: it is that role.

`unassigned` means the role has never had an agent, or was hosted and un-hosted: whoever needs it does it themselves. When an agent messages a stopped agent, the CLI auto-escalates to the orchestrator with a `NEED` signal — the orchestrator decides whether to bring it back.
