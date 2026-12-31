// The Board tab: one project's columns, a filter and a search over all tasks.
import type * as ReactTypes from "react";
import { assigneeText, border, subtle, type Chips } from "./chips";
import { atollUrl } from "./screens";
import type { Session } from "./session";
import type { Me, Task } from "./types";

const PROJECT_KEY = "com.vmgdigital.atoll.boardProjectId";
const REFRESH_MS = 60_000;

const ownerOf = (me: Me) => `${me.member.id}/${me.organization.id}/`;

function forgetProject() {
  try { globalThis.localStorage?.removeItem(PROJECT_KEY); } catch { /* No storage, nothing stored. */ }
}
/** The project this person chose, or "". Any other stored value is removed. */
function readProject(me: Me): string {
  try {
    const saved = globalThis.localStorage?.getItem(PROJECT_KEY);
    if (!saved) return "";
    if (saved.startsWith(ownerOf(me))) return saved.slice(ownerOf(me).length);
  } catch { return ""; }
  forgetProject();
  return "";
}
function writeProject(me: Me, id: string) {
  try { globalThis.localStorage?.setItem(PROJECT_KEY, ownerOf(me) + id); } catch { /* Not remembered. */ }
}

export function createBoard(React: typeof ReactTypes, deps: { session: Session; chips: Chips }) {
  const { useEffect, useSyncExternalStore } = React;
  const { session } = deps;
  const { Dot, TaskCard } = deps.chips;

  // These run also while no board is on screen, and end with the session.
  session.onLeave(forgetProject);
  // A new start or a new code can find that another person's project is stored.
  session.subscribe(() => {
    const { me } = session.snapshot();
    if (me) readProject(me);
  });

  return function Board({ open }: { open: (taskRef: string) => void }) {
    const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
    const { board, search } = state;
    const projects = state.projects.items ?? [];
    const saved = state.me ? readProject(state.me) : "";
    const projectId = [board.projectId, saved].find((id) => projects.some((p) => p.id === id)) ?? projects[0]?.id;

    useEffect(() => {
      if (projectId) void session.showBoard(projectId, board.closed);
    }, [projectId, board.closed, state.epoch]);

    // Only while Buzz is on screen.
    useEffect(() => {
      const timer = setInterval(() => {
        if (document.visibilityState === "visible") void session.loadBoard(true);
      }, REFRESH_MS);
      return () => clearInterval(timer);
    }, []);

    const query = board.query.trim();
    useEffect(() => {
      const timer = setTimeout(() => void session.search(query), 300);
      return () => clearTimeout(timer);
    }, [query, state.epoch]);
    const results = query && search.query === query && (search.items || search.failed) ? search : null;

    const items = board.items ?? [];
    const filter = board.filter.trim().toLowerCase();
    const columns = board.statuses
      .filter((s) => board.closed || s.stage !== "done")
      .map((s) => ({ key: s.key, label: s.label, color: s.color }));
    const grouped = new Map<string, Task[]>();
    for (const task of items) {
      // A status without a column of its own gets one.
      if (!board.statuses.some((s) => s.key === task.status) && !columns.some((c) => c.key === task.status)) {
        columns.push({ key: task.status, label: task.statusLabel, color: task.statusColor });
      }
      if (filter && !`${task.key} ${task.title} ${assigneeText(task)}`.toLowerCase().includes(filter)) continue;
      grouped.set(task.status, [...(grouped.get(task.status) ?? []), task]);
    }
    for (const list of grouped.values()) list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const control: ReactTypes.CSSProperties = { border, borderRadius: 6, background: "transparent", color: "inherit" };
    const projectUrl = board.project ? atollUrl(board.project.url) : null;
    const failed = <p>Atoll could not load this list.</p>;

    return (
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <select
            aria-label="Project"
            value={projectId ?? ""}
            onChange={(e) => {
              const id = e.currentTarget.value;
              if (state.me) writeProject(state.me, id);
              session.pickBoard(id, board.closed);
            }}
            style={{ ...control, padding: "4px 6px" }}
          >
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.keyPrefix})</option>)}
          </select>
          <input
            aria-label="Filter this board"
            value={board.filter}
            onChange={(e) => session.setFilter(e.currentTarget.value)}
            placeholder="Filter this board"
            style={{ ...control, padding: "4px 8px", minWidth: 160 }}
          />
          <input
            aria-label="Search all Atoll tasks"
            value={board.query}
            maxLength={200}
            onChange={(e) => session.setQuery(e.currentTarget.value)}
            placeholder="Search all Atoll tasks"
            style={{ ...control, padding: "4px 8px", minWidth: 200 }}
          />
          <label style={{ fontSize: 13, display: "inline-flex", gap: 4, alignItems: "center" }}>
            <input type="checkbox" checked={board.closed} onChange={(e) => { if (projectId) session.pickBoard(projectId, e.currentTarget.checked); }} /> Show Done
          </label>
          {projectUrl ? (
            <a href={projectUrl} target="_blank" rel="noreferrer" style={{ fontSize: 13, marginLeft: "auto" }}>
              Open in Atoll ↗
            </a>
          ) : null}
        </div>

        {state.projects.failed || board.failed ? failed : null}

        {results ? (
          <div style={{ display: "grid", gap: 8, maxWidth: 640 }}>
            {results.failed ? failed : (
              <div style={{ fontSize: 13, color: subtle }}>{results.items!.length ? `${results.items!.length} results` : "No results"}</div>
            )}
            {results.items?.map((task) => <TaskCard key={task.id} task={task} onOpen={() => open(task.id)} />)}
          </div>
        ) : (
          <div style={{ display: "flex", gap: 12, overflowX: "auto", alignItems: "flex-start" }}>
            {board.loading && !board.items ? <div style={{ color: subtle }}>Loading board…</div> : null}
            {board.items ? columns.map((c) => {
              const list = grouped.get(c.key) ?? [];
              return (
                <div key={c.key} style={{ width: 280, flex: "none", display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600, padding: "4px 0" }}>
                    <Dot color={c.color} /> {c.label}
                    <span style={{ color: subtle, fontWeight: 400 }}>{list.length}</span>
                  </div>
                  {list.map((task) => <TaskCard key={task.id} task={task} compact onOpen={() => open(task.id)} />)}
                </div>
              );
            }) : null}
          </div>
        )}
        {!results && board.items && board.total > board.items.length ? (
          <div style={{ fontSize: 12, color: subtle }}>Shows the newest {board.items.length} of {board.total} tasks.</div>
        ) : null}
      </div>
    );
  };
}
