# Todo

Small items noticed along the way and parked for later. Bigger ideas go in [roadmap.md](roadmap.md).

## Other

- **Prompt for a restart when the panel's own files change.** The app loads the mod's `main.js` at startup. `mod-setup.sh` copies newer mod files in after that (and `project update` or the daily check can move the clone at any time), so a panel change stays invisible until Herdr restarts. Today the panel toasts "Upgraded vX → vY" and nothing more. Herdr's own updates show a bottom-right restart prompt; do the same when the copied files include `main.js` (or any mod file), ideally with a Restart button if the app exposes one. Skill-only releases don't need it.

- **Mod panel buttons for recycle and spinoff.** There's no `project recycle` (a DISTILL takeover is agent-driven today). Spinoff needs a dialog for title, brief and repo, and a defined requester when it's called from outside an agent.
- **Could the watcher be pure shell?** CI polling is mechanical: `gh` checks per PR, then `project prompt <worker>` on failure. A shell loop would cost no tokens while idle. Open question: what judgment does the watcher apply today that a script can't?
