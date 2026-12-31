// Task key chips and link cards in messages. React comes from the caller.
// Without a connection a key is plain text and a link shows no task data.
import type * as ReactTypes from "react";
import type { ComponentType } from "react";
import { atollUrl } from "./screens";
import type { Session, SessionState } from "./session";
import type { Task } from "./types";

export const PRIORITY = ["Urgent", "High", "Medium", "Low"];
export const subtle = "var(--text-subtle, rgba(127,127,127,0.95))";
export const border = "1px solid var(--border-standard, rgba(127,127,127,0.28))";
export const surface = "var(--surface-panel, rgba(127,127,127,0.06))";

const KEY_RE = /\b([A-Z][A-Z0-9]{1,5})-(\d{1,7})\b/g;
const LINK_RE = /^https:\/\/(?:www\.)?atollhq\.com\/([^/?#]+)\/projects\/([^/?#]+)\/issues\/(\d{1,7})(?:[/?#].*)?$/;

/** A link names a workspace, a project and a number. Numbers repeat between workspaces. */
export function parseLink(url: string): { org: string; slug: string; number: string } | null {
  const m = LINK_RE.exec(url);
  return m ? { org: m[1], slug: m[2], number: String(Number(m[3])) } : null;
}

export const assigneeText = (task: Task) =>
  task.assignees.map((a) => a.name ?? "Someone").join(", ") || "Unassigned";

const prefixes = (state: SessionState) => new Set(["ATOLL", ...(state.projects.items ?? []).map((p) => p.keyPrefix)]);

export function createChips(
  React: typeof ReactTypes,
  deps: { session: Session; DisconnectedLinkCard: ComponentType; now?: () => number },
) {
  const { useEffect, useSyncExternalStore } = React;
  const { session, DisconnectedLinkCard } = deps;
  const now = deps.now ?? (() => Date.now());
  const useSession = () => useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);

  /** A lookup that Atoll or the budget held back goes once more by itself, while on screen. */
  function useRetry(ref: string | undefined, retryAt: number | undefined) {
    useEffect(() => {
      if (!ref || !retryAt) return;
      const run = () => {
        if (document.visibilityState === "visible") session.lookup(ref, true);
      };
      const timer = setTimeout(() => {
        document.addEventListener("visibilitychange", run);
        run();
      }, Math.max(0, retryAt - now()) + 50);
      return () => {
        clearTimeout(timer);
        document.removeEventListener("visibilitychange", run);
      };
    }, [ref, retryAt]);
  }

  function Dot({ color }: { color: string | null }) {
    return (
      <span
        aria-hidden="true"
        style={{ display: "inline-block", width: 8, height: 8, borderRadius: 999, background: color || "#9CA3AF", flex: "none" }}
      />
    );
  }

  /** With `onOpen` it is a button; without, the link around it opens it. */
  function TaskCard({ task, compact, onOpen }: { task: Task; compact?: boolean; onOpen?: () => void }) {
    const style: ReactTypes.CSSProperties = {
      display: "block", textAlign: "left", color: "var(--text-standard, inherit)",
      border, borderRadius: 8, background: surface, padding: compact ? "8px 10px" : "10px 12px",
      fontFamily: "var(--font-sans)", maxWidth: compact ? undefined : 520,
    };
    const body = (
      <>
        <span style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: subtle }}>
          <span style={{ fontWeight: 600 }}>{task.key}</span>
          {task.project && !compact ? <span>· {task.project.name}</span> : null}
          <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 5 }}>
            <Dot color={task.statusColor} />
            {task.statusLabel}
          </span>
        </span>
        <span style={{ fontSize: 14, fontWeight: 500, margin: "4px 0", lineHeight: 1.35, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: compact ? 2 : 3, WebkitBoxOrient: "vertical" }}>
          {task.title.trim()}
        </span>
        <span style={{ display: "flex", gap: 10, fontSize: 12, color: subtle, flexWrap: "wrap" }}>
          <span>{assigneeText(task)}</span>
          {task.priority != null && task.priority < 3 ? <span>{PRIORITY[task.priority]}</span> : null}
          {task.dueDate ? <span>Due {task.dueDate}</span> : null}
          {task.archived ? <span>Archived</span> : null}
        </span>
      </>
    );
    return onOpen ? (
      <button type="button" title={task.title} onClick={onOpen} style={{ ...style, width: "100%", font: "inherit", fontFamily: "var(--font-sans)", cursor: "pointer" }}>
        {body}
      </button>
    ) : (
      <div title={task.title} style={style}>{body}</div>
    );
  }

  /**
   * Changes when other text would be a key: Buzz draws messages again when the renderer is
   * registered anew. Null until the connection and the project list are there.
   */
  function keysVersion(): string | null {
    const state = session.snapshot();
    if (!state.me || !(state.projects.items || state.projects.failed)) return null;
    return `${state.epoch}:${[...prefixes(state)].sort().join()}`;
  }

  /** "EX-207" and "ATOLL-42" with a known prefix. Nothing while not connected. */
  function matchKeys(content: { text: string }) {
    const state = session.snapshot();
    if (!state.me) return [];
    const known = prefixes(state);
    const ranges: { start: number; end: number }[] = [];
    KEY_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = KEY_RE.exec(content.text))) {
      if (known.has(m[1])) ranges.push({ start: m.index, end: m.index + m[0].length });
    }
    return ranges;
  }

  function IssueChip({ text, open, canOpen }: { text: string; open(target: string): boolean; canOpen(target: string): boolean }) {
    const state = useSession();
    const [prefix, digits] = text.split("-");
    // ATOLL-42 names a task by its number; other keys are looked up as written.
    const ref = prefix === "ATOLL" ? digits : text;
    const known = Boolean(state.me) && prefixes(state).has(prefix);
    const chip = state.chips[ref];
    useEffect(() => { if (known) session.lookup(ref); }, [ref, known, state.epoch, chip === undefined]);
    useRetry(known ? ref : undefined, chip?.retryAt);
    // A chip that stays on screen after a disconnect shows the plain key again.
    if (!known) return <>{text}</>;
    const base: ReactTypes.CSSProperties = {
      display: "inline-flex", alignItems: "center", gap: 5, padding: "0 6px", borderRadius: 6,
      border, background: surface, fontSize: "0.92em", lineHeight: 1.5, whiteSpace: "nowrap",
      textDecoration: "none", color: "inherit", verticalAlign: "baseline",
    };
    const task = chip?.task;
    const mismatch = task && (task.number !== Number(digits) || (prefix !== "ATOLL" && task.key !== `${prefix}-${task.number}`));
    if (!task || mismatch) {
      const title = task === null || mismatch ? "No Atoll task with this key" : !chip || chip.loading ? "Loading…" : undefined;
      return <span style={base} title={title}>{text}</span>;
    }
    const url = atollUrl(task.url);
    return (
      <a
        href={url ?? undefined}
        target="_blank"
        rel="noreferrer"
        onClick={(e) => { if (url && canOpen(url) && open(url)) e.preventDefault(); }}
        style={base}
        title={`${task.title.trim()}\n${task.statusLabel} · ${assigneeText(task)}`}
      >
        <Dot color={task.statusColor} />
        <span style={{ fontWeight: 600 }}>{text}</span>
        <span style={{ color: subtle }}>{task.statusLabel}</span>
      </a>
    );
  }

  /** A link of another workspace stays a plain link. */
  function matchesLink(url: string): boolean {
    const link = parseLink(url);
    const { me } = session.snapshot();
    return Boolean(link && (!me || me.organization.slug === link.org));
  }

  function LinkCard({ url }: { url: string }) {
    const state = useSession();
    const link = parseLink(url);
    const mine = Boolean(link && state.me && state.me.organization.slug === link.org);
    const chip = link ? state.chips[link.number] : undefined;
    // A code saved in Buzz's settings is noticed here. A refused code is not tried again from a message.
    useEffect(() => { if (state.phase === "not_connected") void session.check(); }, []);
    useEffect(() => { if (mine) session.lookup(link!.number); }, [url, mine, state.epoch, chip === undefined]);
    useRetry(mine ? link!.number : undefined, chip?.retryAt);
    if (!state.me) {
      const disconnected = state.phase === "not_connected" || state.phase === "access_removed" || state.phase === "no_read";
      return disconnected ? <DisconnectedLinkCard /> : <>{url}</>;
    }
    if (!link || !mine) return <>{url}</>;
    const muted = { fontSize: 13, color: subtle };
    const task = chip?.task;
    if (task === null || (task && (String(task.number) !== link.number || task.project?.slug !== link.slug))) {
      return <div style={muted}>Atoll task #{link.number} was not found.</div>;
    }
    if (!task) return chip && !chip.loading ? <>{url}</> : <div style={muted}>Loading Atoll task #{link.number}…</div>;
    return <TaskCard task={task} />;
  }

  /** The task panel opens only for a connected person's own workspace. */
  function matchesPanel(url: string): boolean {
    return Boolean(session.snapshot().me) && matchesLink(url);
  }

  return { Dot, TaskCard, keysVersion, matchKeys, IssueChip, matchesLink, LinkCard, matchesPanel };
}

export type Chips = ReturnType<typeof createChips>;
