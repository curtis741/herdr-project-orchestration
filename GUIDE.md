# Project Orchestration Guide

## The problem

When one coding agent handles an entire epic, its context window fills up. By the third ticket it's slower, less accurate, and losing track of earlier work. The context that made it effective on ticket one becomes noise by ticket four.

## What you get

Focused agents, each with its own context window:

- **Orchestrator** — reads the project's tickets, builds a dependency graph, spawns workers wave by wave. Never touches code. Stays lightweight so it can run for the life of the project.
- **Workers** — each gets one ticket, one git worktree, one clean context. Implements, tests, pushes, opens a draft PR, and shuts down. Fresh workers get what they need from the librarian.
- **Librarian** — sits on main, ingests merged diffs, answers cross-worker questions, manages ticket transitions.
- **Researcher** — investigates domain questions so workers don't have to research independently. Accumulated context is the value.
- **Watcher** — monitors CI on open PRs, reports failures back to workers.

A project starts small: the orchestrator hosts the librarian and researcher itself, workers watch their own CI, and there are no other agents. When the project grows, the orchestrator proposes giving a role its own agent and you decide. Workers signal the same role names either way. If you already know a big project will need one, start with it: `project start APP-1234 "User Auth Migration" --with librarian,watcher` (or tick the role in the app's Start dialog), and it gets its own agent at boot.

## How agents communicate

All communication goes through the `project` CLI:

- **`project prompt <role> <message>`** — fire-and-forget signal (STARTING, COMPLETE, DONE, BLOCKED, UNBLOCKED)
- **`project ask <role> <question>`** — blocking question, prints the reply to stdout
- **`project research <question>`** — async domain question routed to the researcher

Messages from another agent arrive in a tag naming the sender: `<hc from="<addr> <project>-<role>">…</hc>` on the Herdr app, `<project from="<role>">…</project>` on classic Herdr. When both are present (a message that was queued for a blocked agent and delivered later by a `dlv-` courier terminal), the inner `<project from>` is the sender. No tag means a human.

When an agent messages a stopped agent, the CLI auto-escalates to the orchestrator with a `NEED` signal — the orchestrator decides whether to bring it back.

## Getting started

**Jump in.** If you have a project ready (a Jira epic, Linear project, or group of tickets with dependencies):

```
/start-project <epic-key>
```

The orchestrator reads the tickets, shows you the plan, and starts spawning agents once you confirm.

**From the terminal.** If you prefer to kick off a project without being inside a Claude session:

```bash
project start APP-1234 "User Auth Migration"
```

This creates a Herdr workspace, starts a Claude orchestrator agent, and tells it to run `/start-project APP-1234`. Switch to the new workspace to interact with it.

**No epic yet?** Leave the key empty and say what you're working on:

```bash
project start "" "Split the job queues"
```

The project gets the next `work-NNN` key and has no tracker. The researcher turns your goal into task files in the project directory, and workers still open PRs. When the orchestrator confirms the plan, it offers to create an epic and tickets in your tracker instead. In the Projects panel, leave the epic key empty and fill in the label.

**Already working in a session?** Maybe a plain Claude session has been doing a role's job, like turning ideas into task files, which is the researcher's work. It can join a new project as that role, so its context isn't lost:

```bash
project adopt WORK-12 researcher "Split the job queues"   # run from that session
```

The session finishes its files in the project dir that adopt prints. To start fresh, it writes `<role>.handoff.md` there. Without a handoff, its whole session is resumed. Then exit it and run `project start WORK-12`. The orchestrator gives the adopted role its own agent when it boots. Any role works: researcher, librarian, a worker, or the orchestrator itself, which `project start` starts directly.

**Option 2: Guided tour.** An interactive walkthrough that starts small (one worker, the orchestrator hosting the other roles), then offers to promote the researcher and librarian. You drive each step by talking to agents in their panes — one automatic signal chain fires so you can see the handoff:

```
/start-project DEMO-001
```

Takes about 5 minutes. After one run, you'll understand the roles, how signals flow, and how to participate.

**Option 3: Dry run.** Test the signal protocol without touching a tracker or code:

```
/dry-run-project
```

Spawns a librarian, watcher, and two fake workers in a test workspace, walks through the full signal cycle, and scores which signals landed.

## Reference

- [CLI reference](docs/cli.md) — full `project` command documentation
- [System design](docs/design.md) — role boundaries, state file format, signal protocol, agent topology
