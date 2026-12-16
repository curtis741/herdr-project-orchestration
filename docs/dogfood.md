# Dogfood Mode

**The point is to exercise agent orchestration** — spawning workers, wave sequencing, librarian handoffs, merge coordination, signal flow. Everything unique to real projects (ticket trackers, dependency DAGs, CI monitoring) is stripped away. What's left is the multi-agent machinery itself.

Tasks live in task files, waves merge through a review branch. Prefix the epic key with `DOG-` and the orchestrator loads this mode.

## When to use

- Testing orchestration skill changes by running them
- Exercising the full agent lifecycle without project overhead
- Batching improvements to this repo

For a real project without a tracker, use ticketless mode (`WORK-` or an empty key) instead.

## Tasks

Dogfood is ticketless mode (`skills/start-project/task-files.md`) plus a different way of shipping. Task files, the research phase and each role's tracker-free rules come from there. Tasks live in `$(project dir)/tasks/`, not in this repo. This file covers only what dogfood adds: no PRs, and waves merge through a review branch.

`DOG-` runs only inside a checkout of this repo. `project start` refuses it anywhere else, and the orchestrator stops if it isn't in one.

## Orchestrator behavior in dogfood mode

When the epic key starts with `DOG-`, on top of `task-files.md`:

- **No PRs** — workers commit to their worktree branch but don't open draft PRs
- **Wave merge** replaces PR-per-ticket (see below)
- **No real DAG.** The task files group tasks into waves for logical ordering, but there are no blocking dependencies to enforce. The waves are just batches of concurrent work.

Workers still use worktrees, still signal the librarian, still follow the worker skill. The difference is: no PR to open, no tracker to transition. When a worker finishes, it signals `DONE` to the librarian with a summary of what changed.

## Wave merge flow

Instead of individual PRs reviewed and merged one at a time, a wave's changes merge together:

1. **All workers in the wave finish** — each has committed changes on their worktree branch
2. **Orchestrator spawns a merge-reviewer** — a regular worker with a special brief (below)
3. **Merge-reviewer creates a review branch** `<project-key>-wave-N-review` (e.g. `dog-902-wave-2-review`) from main, merges each worker's branch into it
4. **Reviews the combined diff** — do the changes make sense together? Conflicts? Regressions?
5. **Merges the review branch to main** (fast-forward or merge commit, reviewer's judgment)
6. **Signals the orchestrator:** `"Wave N merged to main. Ready for wave N+1."`
7. **Librarian ingest:** if the librarian has its own agent, the orchestrator tells it to ingest the wave diff (one ingest per wave, not per task). While the orchestrator hosts the librarian, it doesn't read the diff. It records one line per wave (what merged, what changed for later tasks), and proposes promoting the librarian if waves pile up.
8. **Orchestrator cleans up** worktrees for the completed wave (`.worktrees/<project>/<task>/`, and the review branch's if it made one there) and spawns wave N+1

## Merge-reviewer brief

The merge-reviewer is a regular worker tab. Send it this assignment:

```
You are reviewing wave N for project DOG-XXXX.

Worker branches to merge:
  - dog-001 (worker alpha): <one-line summary>
  - dog-002 (worker bravo): <one-line summary>

Steps:
1. git rev-parse --verify --quiet refs/heads/dog-xxxx-wave-N-review \
     && { echo "dog-xxxx-wave-N-review already exists: stale branch"; exit 1; }
   git checkout -b dog-xxxx-wave-N-review main
   If the branch already exists, stop. Don't reuse, reset or delete it:
   signal the orchestrator "BLOCKED — dog-xxxx-wave-N-review already exists"
   and wait.
2. For each branch: git merge <branch> (resolve conflicts if any)
3. Review the combined diff: git diff main..HEAD
4. Check: do the changes cohere? Any obvious conflicts or regressions?
5. If good: git -C <primary checkout> merge --ff-only dog-xxxx-wave-N-review
   (main is checked out in the primary checkout, so `git checkout main`
   fails from your worktree)
6. Signal the orchestrator: "Wave N merged to main. Summary: <what changed>"

If there are problems, signal the orchestrator with what's wrong and which worker needs to fix it.
```

The review branch starts from local `main`, not `origin/main`: waves merge into local main, so an earlier wave may not be pushed yet. It's named after the project key (`dog-902-wave-2-review`, not `wave-2-review`), so a branch left over from another dogfood project can't collide with it. If it exists anyway, it's left from an earlier run of this project. Reusing it would review stale commits, so the reviewer stops and asks. The same goes for the orchestrator if it creates the reviewer's worktree on the review branch: check that the branch doesn't exist first, and run `git worktree add -b` on its own, not chained with `;` or `||` where a failure goes unseen.

## Librarian behavior in dogfood mode

Whoever holds the librarian role (its own agent, or the orchestrator while hosting it, per § Wave merge flow step 7) follows `task-files.md` (no transitions, no task-file reads), with one more difference:

- **Wave-level ingestion** — instead of ingesting per-PR, the librarian ingests one combined diff per wave after the merge-reviewer merges to main.

Everything else is the same: store summaries, answer worker questions, detect unblocked tasks, advise on worker reuse.

## Signal differences from normal mode

| Normal mode | Dogfood mode |
|-------------|-------------|
| Worker → librarian: `COMPLETE` | Worker → librarian: `DONE — dog-XXX-N. <summary of changes>` |
| Librarian → watcher: `WATCH PR #N` | No watcher needed (no CI to monitor) |
| Librarian transitions ticket | Worker updates task file status |
| Orchestrator merges PR | Merge-reviewer merges wave branch |
| Librarian ingests per-PR | Librarian ingests per-wave |
