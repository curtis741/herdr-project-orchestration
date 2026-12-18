// Project orchestration: a live roster of each project's agents (from the project=/role=
// labels the hc backend puts on every terminal, plus the project state file for tickets),
// a Start dialog, Dump / Spinoff buttons per project, a right-click menu per agent (Recycle), and install/upgrade of the CLI + skills (mod-setup.sh → the share clone). All actions go through the `project` CLI; nothing here
// re-implements it. One mod, three views: the panel, and (props.view === "start" | "spinoff") the dialogs.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, TextareaState, Textarea, Popover, Checkbox } from "gpui-base";
import * as fs from "fs/promises";
import { exec, home, appHome, checking, terminals, agents, run, theme, props, notify,
         readTextFile, openOverlay, closeOverlay, pickFolder, focused } from "herdr";

const MOD = "project-orchestration";
const PROJECT_BIN = () => `${home()}/.local/bin/project`;
// Every exec of the CLI below is `env PROJECT_BACKEND=hc project …`: the mod's exec has no
// HC_TERMINAL_ID, so without it the CLI would pick the classic backend.

const FIXED = ["orchestrator", "librarian", "watcher", "researcher"];
const roleRank = (r) => { const i = FIXED.indexOf(r); return i < 0 ? FIXED.length : i; };

// Install/upgrade: runs mod-setup.sh from this mod's folder. A mod can't ask for its own
// folder name (an add flow may rename it), so we look through mods/ for folders carrying
// mod-setup.sh with this mod's marker line and run each one: they're all copies of this mod,
// and the work is idempotent. mod-setup.sh skips a development copy itself (a mod folder
// inside a git work tree) and prints, as its last line, `dev` | `current <v>` |
// `installed <old> <new>`. We add `folder <path>` lines so the panel can show the command.
// PROJECT_BACKEND=hc so the upgrade note setup.sh sends goes through the hc backend.
const INSTALL_SH = `
found=0
for d in "$1"/*/; do
  s="\${d}mod-setup.sh"
  [ -f "$s" ] && head -n 2 "$s" | grep -q 'project-orchestration mod-setup' || continue
  found=1
  echo "folder \${d%/}"
  bash "$s" || { echo "failed in \${d%/}" >&2; exit 1; }
done
[ "$found" = 1 ] || echo "nofolder"
`;

const PAUSED = "\u0000paused";
const DONE = "\u0000done:"; // + project name: that project's collapsed "Done" row
// Paused = `project dump` wrote paused_at (cleared when an agent registers or spawns again), `project close`
// didn't write closed_at, and the project lives in an app space (ids "sp…"; classic workspaces are "w…"
// and aren't this panel's business). Projects with a live terminal are listed as running instead.
const isPaused = (st) => Boolean(st && st.paused_at && !st.closed_at
  && typeof st.workspace_id === "string" && st.workspace_id.startsWith("sp"));

const stateOf = (s) => (s === "error" ? "blocked" : s || "idle");

// What an agent is for, from its state-file entry: the session title it was spawned with
// ("sierra — lowercase emails" -> "lowercase emails"; spawn, promote, resume and recycle all
// record it), or a spinoff's title. Not the terminal name: on hc that is the agent's address,
// <project>-<role>, and says nothing the role doesn't. A title that is just the role (the main
// roles) gives no purpose, so the row shows the role alone.
function purposeOf(role, a) {
  const n = (a?.spawn?.title || a?.spinoff?.title || "").trim();
  if (!n || n === role) return "";
  const m = new RegExp(`^${role.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*[-–—:·|]\\s*(.+)$`, "i").exec(n);
  return (m ? m[1] : n).trim();
}

// A project's human name (`project label`), for the heading; the key goes in the dim slot.
// Empty when there is none or it is just the key. A trailing "(KEY)" (the older label style) is dropped.
function labelOf(p, st) {
  const esc = p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const l = (st?.label || "").replace(new RegExp(`\\s*[(\\[]\\s*${esc}\\s*[)\\]]\\s*$`, "i"), "").trim();
  return l && l.toLowerCase() !== p.toLowerCase() ? l : "";
}

// project -> { workspace, rows: [{role, terminal, name, status, ticket}] }, from live terminals,
// topped up with state-file roles that have no live terminal (stopped, or gone). Hosted roles
// (hosted_by, or a stopped one still on its host's terminal) get no row until promoted.
function roster(files) {
  const out = new Map();
  // Status from agents(): there "done" (finished, not looked at) turns "idle" once you look.
  // terminals() keeps the raw word, so a finished agent would stay "done" for good.
  const seen = new Map(agents().map((a) => [a.address, a.status]));
  for (const t of terminals()) {
    const L = t.labels ?? {};
    if (!L.project || !L.role || L.role === "deliver") continue; // deliver = queue deliverer, not an agent
    if (t.state && t.state !== "live") continue;
    if (!out.has(L.project)) out.set(L.project, { rows: [] });
    out.get(L.project).rows.push({ role: L.role, terminal: t.address, status: stateOf(seen.get(t.address) ?? t.status) });
  }
  for (const [p, entry] of out) {
    const st = files[p];
    entry.workspace = st?.workspace_id;
    const live = new Set(entry.rows.map((r) => r.role));
    for (const r of entry.rows) {
      const a = st?.agents?.[r.role];
      r.ticket = a?.current_ticket;
      r.purpose = purposeOf(r.role, a);
    }
    for (const [role, a] of Object.entries(st?.agents ?? {})) {
      if (live.has(role) || a.hosted_by) continue;
      // A stopped hosted role is un-hosted but keeps its host's pane_id: still not its own agent.
      if (a.pane_id && entry.rows.some((r) => r.terminal === a.pane_id && r.role !== role)) continue;
      entry.rows.push({ role, status: a.adopted ? "adopted" : a.stopped ? "stopped" : "unreachable", ticket: a.current_ticket,
                        purpose: purposeOf(role, a) });
    }
    const byRole = (a, b) => roleRank(a.role) - roleRank(b.role) || a.role.localeCompare(b.role);
    // Running = has a live terminal of its own; everything else is "Done" (stopped, finished, gone).
    entry.done = entry.rows.filter((r) => !r.terminal).sort(byRole);
    entry.rows = entry.rows.filter((r) => r.terminal).sort(byRole);
  }
  return [...out.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

// A terminal the app shows in a pane is focused there; a hidden one is peeked.
function focusTerminal(address) {
  if (agents().some((a) => a.address === address)) run("pane.focus", { terminal: address });
  else run("terminal.peek", { terminal: address });
}

// A row's labels: the main one (purpose, else ticket, else role), then "ticket, role" in the dim
// slot, leaving out whichever is already the main label.
const labelsOf = (r) => {
  const main = r.purpose || r.ticket || r.role;
  return { main, sub: [r.ticket, r.role].filter((x) => x && x !== main).join(", ") };
};

const tail = (s, n = 400) => (s ?? "").trim().split("\n").slice(-6).join("\n").slice(-n);

export default class ProjectOrchestration extends View {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    if (props()?.view === "start") return this.initStart(cx);
    if (props()?.view === "spinoff") return this.initSpinoff(cx);
    this.files = {};
    this.loading = new Set();
    this.confirm = null; // { p, what: "dump" | "finish" }: a project action awaiting confirmation
    this.busy = new Map(); // project -> "dumping…" / "finishing…" / "asking…" while that runs
    this.projMenu = null; // project whose ☰ menu is open
    this.menuFor = null; // "<project>\u0000<role>" whose row menu (☰ or right-click) is open
    this.rowConfirm = null; // { key, what: "recycle" | "close" }: a row action awaiting confirmation
    this.rowBusy = new Map(); // same keys -> "recycling…" / "closing…" while that runs
    this.names = []; // every project that has a state file (for the Paused section)
    this.collapsed = this.loadCollapsed(); // per viewer: localStorage, survives restarts
    this.setupErr = null; // set when the share clone is missing or setup failed: {msg, cmd}
    this.scan(cx);
    cx.timer.every(10000, (cx) => { this.scan(cx); this.reload(cx); });
    if (!checking()) this.install(cx);
  }

  // --- install / upgrade -------------------------------------------------------------
  install(cx) {
    cx.spawn(async (cx) => {
      let folder = `${appHome()}/mods/${MOD}`;
      const fail = (msg) => {
        this.setupErr = { msg, cmd: `bash ${folder}/mod-setup.sh` };
        notify({ title: "Project orchestration setup failed", body: msg, level: "error" });
        cx.notify();
      };
      try {
        const r = await exec("env", ["PROJECT_BACKEND=hc", "bash", "-c", INSTALL_SH, "_", `${appHome()}/mods`], { timeout: 180000 });
        const lines = r.stdout.trim().split("\n");
        folder = lines.filter((l) => l.startsWith("folder ")).pop()?.slice(7) ?? folder;
        if (r.code !== 0) return fail(tail(r.stderr || r.stdout));
        const last = lines.filter((l) => /^(installed|current) /.test(l)).pop() ?? lines.pop() ?? ""; // a dev copy beside a real one must not hide its result
        const clone = await exec("test", ["-f", `${home()}/.local/share/project-orchestration/scripts/setup.sh`]);
        if (last.startsWith("dev")) return; // development copy: nothing installed on purpose
        if (last === "nofolder" || clone.code !== 0) return fail("The share clone (~/.local/share/project-orchestration) is missing.");
        this.setupErr = null;
        cx.notify();
        if (last.startsWith("installed")) {
          const [, from, to] = last.split(" ");
          notify({ title: "Project orchestration", level: "success",
            body: from === "none" ? `Installed v${to}` : `Upgraded v${from} → v${to}` });
        }
      } catch (e) {
        fail(String(e.message ?? e));
      }
    });
  }

  // Collapsed state, per viewer. Running projects are open unless listed; "Paused" is closed
  // unless listed under "paused-open". Stored as { "<project>": true|false, "\u0000paused": ... }.
  loadCollapsed() {
    try { return JSON.parse(localStorage.getItem("po-collapsed") ?? "{}") ?? {}; } catch { return {}; }
  }
  // Paused and every project's Done row start collapsed.
  isCollapsed(key) { return key in this.collapsed ? this.collapsed[key] : key === PAUSED || key.startsWith(DONE); }
  toggle(key, cx) {
    this.collapsed[key] = !this.isCollapsed(key);
    try { localStorage.setItem("po-collapsed", JSON.stringify(this.collapsed)); } catch {}
    cx.notify();
  }

  // Names of all project state files, so projects without a live terminal can be listed as paused.
  scan(cx) {
    cx.spawn(async (cx) => {
      try {
        const names = (await fs.readdir(`${home()}/.herdr/projects`))
          .filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
        if (names.join() !== this.names.join()) { this.names = names; cx.notify(); }
      } catch { /* no projects folder yet */ }
    });
  }

  // --- panel data --------------------------------------------------------------------
  load(project, cx) {
    if (this.loading.has(project)) return;
    this.loading.add(project);
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(`${home()}/.herdr/projects/${project}.json`);
        this.files[project] = text ? JSON.parse(text) : null;
      } catch { this.files[project] = null; }
      this.loading.delete(project);
      cx.notify();
    });
  }
  reload(cx) {
    for (const p of Object.keys(this.files)) { this.loading.delete(p); this.load(p, cx); }
  }

  // Run `project --project <p> <args>` with a busy label, then toast the outcome.
  // `what` names it in the toast ("dump", "recycle sierra"); opts.cwd for commands that need a checkout.
  runProject(project, args, what, busyLabel, setBusy, clearBusy, cx, opts = {}) {
    setBusy(busyLabel);
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const r = await exec("env", ["PROJECT_BACKEND=hc", PROJECT_BIN(), "--project", project, ...args],
          { timeout: 600000, ...(opts.cwd ? { cwd: opts.cwd } : {}) });
        notify({ title: `${project}: ${what} ${r.code === 0 ? "done" : "incomplete"}`,
          body: tail(r.code === 0 ? r.stdout : r.stderr || r.stdout), level: r.code === 0 ? "success" : "warning" });
      } catch (e) {
        notify({ title: `${project}: ${what} failed`, body: String(e.message ?? e), level: "error" });
      }
      clearBusy();
      cx.notify();
    });
  }

  projectAction(project, what, cx) {
    this.confirm = null;
    const set = (l) => this.busy.set(project, l), clear = () => this.busy.delete(project);
    if (what === "dump") this.runProject(project, ["dump"], "dump", "dumping…", set, clear, cx);
    // Finish from the panel skips Step 7. It runs from the orchestrator's folder, so cleanup finds the repo.
    if (what === "finish") this.runProject(project, ["finish"], "finish", "finishing…", set, clear, cx, { cwd: this.repoOf(project) });
    // Wrap up: the orchestrator runs Step 7 (librarian summary, what finishing removes, your OK, finish).
    if (what === "wrapup") this.runProject(project, ["prompt", "orchestrator",
      "The user asked to wrap up this project from the Projects panel. Run Step 7 (Completion) now. If tickets or PRs are still open, list them and ask before finishing."],
      "wrap-up request", "asking…", set, clear, cx);
  }

  // Promote a hosted librarian/researcher, or assign the unassigned watcher. The orchestrator writes the
  // handoff (only it knows what it holds as that role), so this asks it, saying the user already agreed.
  promote(project, role, cx) {
    const set = (l) => this.busy.set(project, l), clear = () => this.busy.delete(project);
    this.runProject(project, ["prompt", "orchestrator",
      `The user asked from the Projects panel to give the ${role} its own agent. That is their yes: skip the promotion question and do § Promotion steps 1-3 for the ${role} now.`],
      `promote ${role} request`, "asking…", set, clear, cx);
  }

  rowAction(project, role, what, cx) {
    const key = `${project}\u0000${role}`;
    this.rowConfirm = null;
    const set = (l) => this.rowBusy.set(key, l), clear = () => this.rowBusy.delete(key);
    if (what === "recycle") this.runProject(project, ["recycle", role], `recycle ${role}`, "recycling…", set, clear, cx);
    if (what === "close") this.runProject(project, ["stop", role, "--close"], `close ${role}`, "closing…", set, clear, cx);
  }

  // The folder a spinoff defaults to: where the project's orchestrator was spawned.
  repoOf(project) {
    return this.files[project]?.agents?.orchestrator?.spawn?.cwd || focused()?.cwd || home();
  }

  // --- spinoff dialog ----------------------------------------------------------------
  initSpinoff(cx) {
    const p = props();
    this.project = p.project;
    this.title = ""; this.folder = p.folder || home();
    this.err = ""; this.starting = false; this.focusIn = "title";
    this.titleIn = InputState.new({ placeholder: "short title, e.g. fix flaky retry test" });
    this.briefIn = TextareaState.new({ placeholder: "Problem / Why it matters / Evidence / Fix / Don't touch / Done when", rows: 9 });
    this.titleIn.on("change", (_e, cx) => { this.title = this.titleIn.value(); cx.notify(); });
    this.titleIn.on("focus", (_e, cx) => { this.focusIn = "title"; cx.notify(); });
    this.briefIn.on("focus", (_e, cx) => { this.focusIn = "brief"; cx.notify(); });
    this.titleIn.focus();
    cx.timer.after(600, () => this.titleIn.focus());
  }

  // exec has no stdin option: the brief goes to a temp file and bash redirects it in.
  submitSpinoff(cx) {
    const title = this.title.trim();
    const brief = this.briefIn.value();
    if (this.starting) return;
    if (!title) { this.err = "Give it a title"; cx.notify(); return; }
    if (!brief.trim()) { this.err = "The brief is the worker's whole assignment: write it"; cx.notify(); return; }
    this.starting = true; this.err = ""; cx.notify();
    const dir = `${home()}/.herdr/tmp`;
    const file = `${dir}/spinoff-brief-${Date.now()}.md`;
    cx.spawn(async (cx) => {
      try {
        await fs.mkdir(dir, { recursive: true });
        await fs.writeFile(file, brief);
        const r = await exec("env", ["PROJECT_BACKEND=hc", "bash", "-c",
          'exec "$0" --project "$1" spinoff "$2" --repo "$3" < "$4"', PROJECT_BIN(), this.project, title, this.folder, file],
          { timeout: 180000 });
        if (r.code !== 0) throw new Error(tail(r.stderr || r.stdout));
        closeOverlay(props().overlay);
        notify({ title: `${this.project}: spun off "${title}"`, body: tail(r.stdout), level: "success" });
      } catch (e) {
        this.err = String(e.message ?? e);
        this.starting = false;
        cx.notify();
      }
      try { await fs.unlink(file); } catch {}
    });
  }

  renderSpinoff() {
    const t = theme();
    const p = props();
    const label = (s) => div().pt(14).pb(6).text_size(11.5).text_color(t.dim).child(s);
    const box = (name) => this.focusIn === name ? t.accent : t.input;
    const button = (id, text, primary, action) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().cursor_pointer()
      .hover((s) => s.opacity(0.88)).on_click(action).child(text);
    return v_flex().id("po-spinoff").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(15).font_semibold().child(`Spin off a fix · ${this.project}`))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(label("Title"))
      .child(Input.new(this.titleIn).h(36).px(10).rounded(9).border_1().border_color(box("title"))
        .bg(t.background).text_size(12.8).text_color(t.foreground))
      .child(label("Brief (the worker's whole assignment)"))
      .child(Textarea.new(this.briefIn).px(10).py(8).rounded(9).border_1().border_color(box("brief"))
        .bg(t.background).text_size(12.3).text_color(t.foreground))
      .child(label("Repo folder"))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().truncate().text_size(12).text_color(t.muted).child(this.folder))
        .child(button("po-sp-pick", "Choose…", false, (_e, cx) => {
          cx.spawn(async (cx) => { const f = await pickFolder({ prompt: "Use" }); if (f) this.folder = f; cx.notify(); });
        })))
      .when(Boolean(this.err), (el) => el.child(div().pt(10).text_size(11.5).text_color(t.blocked).child(this.err)))
      .child(h_flex().pt(20).gap(8).justify_end()
        .child(button("po-sp-cancel", "Cancel", false, () => closeOverlay(p.overlay)))
        .child(button("po-sp-go", this.starting ? "Spinning off…" : "Spin off", true, (_e, cx) => this.submitSpinoff(cx))));
  }

  // --- start dialog ------------------------------------------------------------------
  initStart(cx) {
    this.key = ""; this.label = ""; this.folder = focused()?.cwd ?? home();
    this.err = ""; this.starting = false; this.focusIn = "key";
    this.staff = { librarian: false, researcher: false, watcher: false };
    this.keyIn = InputState.new({ placeholder: "epic key, e.g. APP-1234 (empty: no tracker)" });
    this.labelIn = InputState.new({ placeholder: "label, e.g. User auth migration (required without a key)" });
    this.keyIn.on("change", (_e, cx) => { this.key = this.keyIn.value(); cx.notify(); });
    this.labelIn.on("change", (_e, cx) => { this.label = this.labelIn.value(); cx.notify(); });
    this.keyIn.on("submit", (_e, cx) => this.submit(cx));
    this.labelIn.on("submit", (_e, cx) => this.submit(cx));
    this.keyIn.on("focus", (_e, cx) => { this.focusIn = "key"; cx.notify(); });
    this.labelIn.on("focus", (_e, cx) => { this.focusIn = "label"; cx.notify(); });
    this.keyIn.focus();
    cx.timer.after(600, () => this.keyIn.focus());
  }

  submit(cx) {
    const key = this.key.trim();
    if (this.starting) return;
    if (key && !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(key)) { this.err = "Epic key: letters, digits, - _ . only"; cx.notify(); return; }
    if (!key && !this.label.trim()) { this.err = "No epic key: say what you're working on in the label"; cx.notify(); return; }
    this.starting = true; this.err = ""; cx.notify();
    const label = this.label.trim() || key;
    cx.spawn(async (cx) => {
      try {
        const staff = Object.keys(this.staff).filter((r) => this.staff[r]);
        const args = ["PROJECT_BACKEND=hc", PROJECT_BIN(), "start", key, label];
        if (staff.length) args.push("--with", staff.join(","));
        const r = await exec("env", args,
          { cwd: this.folder, timeout: 180000 });
        if (r.code !== 0) throw new Error(tail(r.stderr || r.stdout));
        const ws = /workspace (\S+?)[,)]/.exec(r.stderr + r.stdout)?.[1];
        const name = /project started: (\S+)/.exec(r.stderr + r.stdout)?.[1] ?? key;
        closeOverlay(props().overlay);
        notify({ title: `Started ${name}`, body: `Orchestrator running in "${label}"`, level: "success" });
        if (ws) run("space.select", { id: ws });
      } catch (e) {
        this.err = String(e.message ?? e);
        this.starting = false;
        cx.notify();
      }
    });
  }

  renderStart() {
    const t = theme();
    const p = props();
    const label = (s) => div().pt(14).pb(6).text_size(11.5).text_color(t.dim).child(s);
    const field = (state, name) => Input.new(state).h(36).px(10).rounded(9).border_1()
      .border_color(this.focusIn === name ? t.accent : t.input).bg(t.background).text_size(12.8).text_color(t.foreground);
    const button = (id, text, primary, action) => h_flex().id(id).h(32).px(14).items_center().rounded(8)
      .border_1().border_color(primary ? t.solid : t.input).bg(primary ? t.solid : t.raised)
      .text_color(primary ? t.solid_foreground : t.foreground).text_size(12.5).font_medium().cursor_pointer()
      .hover((s) => s.opacity(0.88)).on_click(action).child(text);
    const check = (role) => Checkbox.new(`po-staff-${role}`).checked(this.staff[role])
      .on_change((v, cx) => { this.staff[role] = v; cx.notify(); })
      .h_flex().gap(6).items_center().cursor_pointer()
      .child(div().size(14).rounded(4).border_1().border_color(this.staff[role] ? t.solid : t.input)
        .bg(this.staff[role] ? t.solid : t.background).text_size(10).text_color(t.solid_foreground)
        .flex().items_center().justify_center().child(this.staff[role] ? "✓" : ""))
      .child(div().text_size(12.3).child(role));
    return v_flex().id("po-start").track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(p.overlay); cx.stop_propagation(); } })
      .w_full().min_h(0).p(18).bg(t.popover).text_color(t.foreground)
      .child(h_flex().items_center()
        .child(div().flex_1().text_size(15).font_semibold().child("Start a project"))
        .child(div().text_size(11).text_color(t.dim).child("Esc")))
      .child(label("Epic key"))
      .child(field(this.keyIn, "key"))
      .child(label("Label (space name)"))
      .child(field(this.labelIn, "label"))
      .child(label("Folder (where the orchestrator runs)"))
      .child(h_flex().gap(8).items_center()
        .child(div().flex_1().truncate().text_size(12).text_color(t.muted).child(this.folder))
        .child(button("po-pick", "Choose…", false, (_e, cx) => {
          cx.spawn(async (cx) => { const f = await pickFolder({ prompt: "Use" }); if (f) this.folder = f; cx.notify(); });
        })))
      .child(label("Own agent from the start (default: the orchestrator hosts them until needed)"))
      .child(h_flex().gap(16).child(check("librarian")).child(check("researcher")).child(check("watcher")))
      .when(Boolean(this.err), (el) => el.child(div().pt(10).text_size(11.5).text_color(t.blocked).child(this.err)))
      .child(h_flex().pt(20).gap(8).justify_end()
        .child(button("po-cancel", "Cancel", false, () => closeOverlay(p.overlay)))
        .child(button("po-go", this.starting ? "Starting…" : "Start", true, (_e, cx) => this.submit(cx))));
  }

  // --- panel -------------------------------------------------------------------------
  render(cx) {
    if (props()?.view === "start") return this.renderStart();
    if (props()?.view === "spinoff") return this.renderSpinoff();
    const t = theme();
    const list = roster(this.files);
    for (const [p] of list) if (!(p in this.files)) { this.files[p] = null; this.load(p, cx); }
    const live = new Set(list.map(([p]) => p));
    const paused = this.names.filter((n) => !live.has(n));
    for (const n of paused) if (!(n in this.files)) { this.files[n] = null; this.load(n, cx); }
    const pausedList = paused.filter((n) => isPaused(this.files[n]));
    const color = { working: t.working, blocked: t.blocked, done: t.done, idle: t.idle };
    // The focused terminal (or a terminal.show replacement / peek), highlighted like the agents pane does.
    const f = focused();
    const focusedSet = new Set([f?.terminal, f?.shown, ...agents().filter((a) => a.focused).map((a) => a.address)].filter(Boolean));
    const mini = (id, text, fg, action) => div().id(id).px(6).py(2).rounded(5).text_size(11).text_color(fg)
      .cursor_pointer().hover((s) => s.bg(t.hover)).on_click(action).child(text);

    // A ☰ menu: Popover opened by a left click on its trigger, or `button` (right) on a whole row.
    const item = (id, text, hint, action) => v_flex().id(id).px(10).py(5).rounded(5).cursor_pointer()
      .hover((s) => s.bg(t.hover)).on_click(action)
      .child(div().text_size(12).text_color(t.foreground).child(text))
      .child(div().text_size(10.5).text_color(t.dim).child(hint));
    const menuBox = () => v_flex().p(4).min_w(220).rounded(8).border_1().border_color(t.input).bg(t.popover);
    const burger = (id, action) => div().id(id).flex_none().px(5).py(1).rounded(5).text_size(12).text_color(t.dim)
      .cursor_pointer().hover((s) => s.bg(t.hover).text_color(t.foreground)).on_click(action).child("☰");
    const rowWhat = { recycle: "recycle?", close: "close?" };

    const row = (p, r) => {
      const key = `${p}\u0000${r.role}`;
      const busy = this.rowBusy.get(key);
      const confirming = this.rowConfirm?.key === key ? this.rowConfirm.what : null;
      // Status mark: a spinner (working); filled dots for what wants you, red (blocked: waiting on you)
      // and blue (done: finished, not looked at yet); a ring (idle: looked at, nothing to do).
      // The app turns done into idle once you look. The word is the tooltip.
      const mark = r.status === "working"
        ? svg(`mods/${MOD}/spinner.svg`).size(12).mx(1).flex_none().text_color(t.working).spin(900)
        : r.status === "idle"
        ? div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim)
        : div().size(7).mx(3).flex_none().rounded(4).bg(color[r.status] ?? t.dim);
      const on = Boolean(r.terminal) && focusedSet.has(r.terminal);
      // Main label: the agent's purpose, else its ticket, else the role.
      // The role name goes in the dim slot unless it is already the main label.
      const { main, sub } = labelsOf(r);
      const menuable = Boolean(r.terminal) && !busy && !confirming;
      const el = h_flex().id(`po-${p}-${r.role}-${r.terminal ?? "x"}`).w_full().gap(8).items_center().px(12).py(4)
        .when(on, (e) => e.bg(t.selected))
        .when(Boolean(r.terminal),(e) => e.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => focusTerminal(r.terminal)))
        .child(div().flex_1().truncate().text_size(12.5).text_color(r.terminal ? t.foreground : t.muted).child(main))
        .when(Boolean(sub), (e) => e.child(div().flex_none().text_size(11).text_color(t.dim).child(sub)))
        .child(div().id(`po-st-${p}-${r.role}`).flex_none().tooltip(r.status).child(mark))
        .when(Boolean(busy), (e) => e.child(div().text_size(11).text_color(t.dim).child(busy)))
        .when(Boolean(confirming), (e) => e
          .child(div().text_size(11).text_color(t.blocked).child(rowWhat[confirming]))
          .child(mini(`po-rc-yes-${p}-${r.role}`, "Yes", t.blocked, (_e, cx) => { cx.stop_propagation(); this.rowAction(p, r.role, confirming, cx); }))
          .child(mini(`po-rc-no-${p}-${r.role}`, "No", t.muted, (_e, cx) => { cx.stop_propagation(); this.rowConfirm = null; cx.notify(); })))
        .when(menuable, (e) => e.child(burger(`po-burger-${p}-${r.role}`, (_e, cx) => {
          cx.stop_propagation(); this.menuFor = this.menuFor === key ? null : key; cx.notify();
        })));
      if (!menuable) return el;
      const ask = (what) => (_e, cx) => { this.menuFor = null; this.rowConfirm = { key, what }; cx.notify(); };
      // Recycle = the agent distills to a file, then restarts fresh from it. Close = stop it and close its tab;
      // not for the orchestrator (that ends the project's coordinator: use Finish or Dump).
      return Popover.new(`po-menu-${p}-${r.role}`).mouse_button("right").w_full()
        .open(this.menuFor === key)
        .on_open_change((open, cx) => { this.menuFor = open ? key : null; cx.notify(); })
        .trigger(el)
        .content(menuBox()
          .child(item(`po-menu-rc-${p}-${r.role}`, "Recycle", "Distill, then restart with fresh context", ask("recycle")))
          .when(r.role !== "orchestrator", (m) => m.child(
            item(`po-menu-cl-${p}-${r.role}`, "Close", "Stop this agent and close its tab", ask("close")))));
    };

    const projWhat = { dump: "stop all agents?", finish: "end the project?" };
    const section = ([p, entry]) => {
      const confirming = this.confirm?.p === p ? this.confirm.what : null;
      const busy = this.busy.get(p);
      const open = !this.isCollapsed(p);
      const pick = (fn) => (_e, cx) => { this.projMenu = null; fn(cx); cx.notify(); };
      // Roles without an agent of their own: hosted (librarian, researcher) or, for the watcher, unassigned.
      const st = this.files[p];
      const ag = st?.agents ?? {};
      const staffed = st?.staff ?? [];
      const promotable = ["librarian", "researcher", "watcher"].filter((r) => !staffed.includes(r) && !ag[r]?.adopted &&
        (r === "watcher" ? !ag[r] || ag[r].stopped : Boolean(ag[r]?.hosted_by)));
      const menu = Popover.new(`po-pmenu-${p}`)
        .open(this.projMenu === p)
        .on_open_change((o, cx) => { this.projMenu = o ? p : null; cx.notify(); })
        .trigger(burger(`po-pburger-${p}`, () => {}))
        .content(menuBox()
          .child(item(`po-pm-spin-${p}`, "Spinoff", "A worker for a side task, inside this project", pick(() =>
            openOverlay({ mod: MOD, props: { view: "spinoff", project: p, folder: this.repoOf(p) }, kind: "dialog", width: 460, height: 470 }))))
          .children(promotable.map((r) => item(`po-pm-pro-${p}-${r}`, `Promote ${r}`,
            r === "watcher" ? "Its own agent watches CI; workers stop watching their own"
                            : "Its own agent, seeded from what the orchestrator knows as it",
            pick((cx) => this.promote(p, r, cx)))))
          .child(item(`po-pm-dump-${p}`, "Dump", "Pause: stop all agents, resume later", pick(() => { this.confirm = { p, what: "dump" }; })))
          .child(item(`po-pm-fin-${p}`, "Finish", "End: stop agents, clean worktrees, close the space", pick(() => { this.confirm = { p, what: "finish" }; }))));
      return v_flex().id(`po-proj-${p}`).pb(8)
        .child(h_flex().items_center().px(12).py(6).gap(4)
          .child(div().id(`po-tog-${p}`).w(14).text_size(11).text_color(t.dim).cursor_pointer()
            .on_click((_e, cx) => this.toggle(p, cx)).child(open ? "▾" : "▸"))
          .child(div().id(`po-name-${p}`).flex_1().truncate().text_size(12).font_semibold().text_color(t.foreground)
            .when(Boolean(entry.workspace), (e) => e.cursor_pointer().on_click(() => run("space.select", { id: entry.workspace })))
            .child(`${labelOf(p, st) || p} (${entry.rows.length})`))
          .when(Boolean(labelOf(p, st)), (e) => e.child(div().flex_none().text_size(11).text_color(t.dim).child(p)))
          .when(Boolean(busy), (e) => e.child(div().text_size(11).text_color(t.dim).child(busy)))
          .when(!busy && confirming === "dump", (e) => e
            .child(div().text_size(11).text_color(t.blocked).child(projWhat.dump))
            .child(mini(`po-dump-yes-${p}`, "Yes", t.blocked, (_e, cx) => this.projectAction(p, "dump", cx)))
            .child(mini(`po-dump-no-${p}`, "No", t.muted, () => { this.confirm = null; cx.notify(); })))
          // Finish: wrapping up through the orchestrator (Step 7: librarian summary, your OK) is the safe default.
          .when(!busy && confirming === "finish", (e) => e
            .child(div().text_size(11).text_color(t.blocked).child(projWhat.finish))
            .child(mini(`po-fin-wrap-${p}`, "Wrap up", t.accent, (_e, cx) => this.projectAction(p, "wrapup", cx)))
            .child(mini(`po-fin-now-${p}`, "Now", t.blocked, (_e, cx) => this.projectAction(p, "finish", cx)))
            .child(mini(`po-fin-no-${p}`, "No", t.muted, () => { this.confirm = null; cx.notify(); })))
          .when(!busy && !confirming, (e) => e.child(menu)))
        .when(open, (e) => e.children(entry.rows.map((r) => row(p, r))))
        .when(open && entry.done.length > 0, (e) => {
          const dk = DONE + p;
          const dopen = !this.isCollapsed(dk);
          return e.child(v_flex().id(`po-done-${p}`)
            .child(h_flex().id(`po-done-head-${p}`).items_center().px(12).py(4).gap(4).cursor_pointer()
              .on_click((_e, cx) => this.toggle(dk, cx))
              .child(div().w(14).text_size(11).text_color(t.dim).child(dopen ? "▾" : "▸"))
              .child(div().flex_1().text_size(11.5).text_color(t.dim).child(`Done (${entry.done.length})`)))
            .when(dopen, (x) => x.children(entry.done.map((r) =>
              h_flex().id(`po-done-${p}-${r.role}`).gap(8).items_center().px(12).py(3).pl(26)
                .child(div().flex_1().truncate().text_size(12).text_color(t.dim).child(labelsOf(r).main))
                .when(Boolean(labelsOf(r).sub), (y) => y.child(div().flex_none().text_size(11).text_color(t.dim).child(labelsOf(r).sub)))
                .child(div().flex_none().text_size(11).text_color(t.dim).child(r.status))))));
        });
    };

    const pausedSection = () => {
      const open = !this.isCollapsed(PAUSED);
      return v_flex().id("po-paused").pb(8)
        .child(h_flex().id("po-paused-head").items_center().px(12).py(6).gap(4).cursor_pointer()
          .on_click((_e, cx) => this.toggle(PAUSED, cx))
          .child(div().w(14).text_size(11).text_color(t.dim).child(open ? "▾" : "▸"))
          .child(div().flex_1().text_size(12).font_semibold().text_color(t.dim).child(`Paused (${pausedList.length})`)))
        .when(open, (e) => e.children(pausedList.map((n) => {
          const ws = this.files[n]?.workspace_id;
          const lbl = labelOf(n, this.files[n]);
          return h_flex().id(`po-paused-${n}`).gap(8).items_center().px(12).py(4).pl(26).text_size(12).text_color(t.dim)
            .when(Boolean(ws), (x) => x.cursor_pointer().hover((s) => s.bg(t.hover)).on_click(() => run("space.select", { id: ws })))
            .child(div().flex_1().truncate().child(`${lbl || n} (${Object.values(this.files[n].agents ?? {}).filter((a) => !a.hosted_by).length})`))
            .when(Boolean(lbl), (x) => x.child(div().flex_none().text_size(11).child(n)));
        })));
    };

    return v_flex().id("po-root").size_full().bg(t.surface).text_color(t.foreground)
      .child(h_flex().items_center().px(12).py(8).gap(8)
        .child(div().flex_1().text_size(13).font_semibold().child("Projects"))
        .child(mini("po-start-btn", "+ Start", t.accent, () =>
          openOverlay({ mod: MOD, props: { view: "start" }, kind: "dialog", width: 420, height: 390 }))))
      .when(Boolean(this.setupErr), (e) => e.child(v_flex().px(12).py(6).gap(4)
        .child(div().text_size(12).text_color(t.blocked).child(`Setup problem: ${this.setupErr.msg}`))
        .child(div().text_size(11).text_color(t.dim).child("Run in a terminal, then restart the app:"))
        .child(div().id("po-setup-cmd").text_size(11).text_color(t.muted).child(this.setupErr.cmd))))
      .child(v_flex().flex_1().overflow_y_scrollbar()
        .when(list.length === 0, (e) => e.child(div().px(12).py(6).text_size(12).text_color(t.dim)
          .child("No running projects. + Start, or: project start <epic-key> \"<label>\"")))
        .children(list.map(section))
        .when(pausedList.length > 0, (e) => e.child(pausedSection())));
  }
}
