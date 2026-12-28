import type { Context } from "@buzz/author";
import { generateKey, sign, sha256 } from "./schnorr";

export const inject = ["react", "pages", "conversation", "settingsCards", "host", "panels"];

const PROXY = "https://atoll-proxy.vmgautomation.com";
const TOKEN_KEY = "com.vmgdigital.atoll.proxyToken";
const PROJECT_KEY = "com.vmgdigital.atoll.lastProject";
const ISSUE_TTL_MS = 30_000;

type Assignee = { id?: string; name: string; type: string; avatarUrl: string | null };
type Issue = {
  id: string;
  number: number;
  key: string;
  title: string;
  status: string;
  statusLabel: string;
  statusColor: string | null;
  priority: number | null;
  dueDate: string | null;
  updatedAt: string;
  archived: boolean;
  assignees: Assignee[];
  project: { id: string; name: string; slug: string; prefix: string } | null;
  url: string | null;
};
type Project = { id: string; name: string; slug: string; prefix: string; color: string | null; icon: string | null };
type Column = { key: string; label: string; color: string | null; position: number; total?: number };
type Detail = {
  issue: Issue;
  description: string;
  createdAt: string;
  creator: { name: string; type: string } | null;
  labels: string[];
  subtasks: { total: number; done: number };
  columns: { key: string; label: string; color: string | null }[];
  comments: { id: string; author: string; authorType: string | null; createdAt: string; body: string }[];
  commentCount: number;
};
type Board = { project: Project; columns: Column[]; issues: Issue[]; truncated: boolean };

// ---------------------------------------------------------------------------
// Storage (the plugin API has no secret store yet; localStorage is per device)
function readStore(key: string): string {
  try { return globalThis.localStorage?.getItem(key) || ""; } catch { return ""; }
}
function writeStore(key: string, value: string) {
  try {
    if (value) globalThis.localStorage?.setItem(key, value);
    else globalThis.localStorage?.removeItem(key);
  } catch { /* ignore */ }
}

// Small observable so every component re-renders when the token or meta changes.
const listeners = new Set<() => void>();
let version = 0;
function bump() { version++; for (const l of [...listeners]) l(); }

export function apply(ctx: Context) {
  const React = ctx.react;
  const { useState, useEffect, useMemo, useSyncExternalStore } = React;

  function useVersion() {
    return useSyncExternalStore(
      (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
      () => version,
      () => version,
    );
  }

  // -------------------------------------------------------------------------
  // API
  class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

  // Sign-in. Default: token-free login with the Buzz account (see the proxy's
  // buzz-auth.mjs). A throwaway key gets an owner proof from Buzz, signs a
  // one-time challenge, and the proxy returns a short session if the owner is
  // a member of the VMG Buzz community. A manually pasted token still works.
  let session: { token: string; exp: number } | null = null;
  let sessionPending: Promise<string> | null = null;
  // "unknown" until the first try; "ok"; "denied" (not a member); "error".
  let authState: "unknown" | "ok" | "denied" | "error" = "unknown";
  let authMessage = "";
  // Backoff after a failed sign-in, so chips re-rendering never cause a login loop.
  let loginError: ApiError | null = null;
  let nextLoginAt = 0;
  let loginDelayMs = 5_000;
  const CHALLENGE_DOMAIN = "vmg-atoll-proxy/session/v1"; // must match the proxy; never taken from the server

  async function post(path: string, body?: unknown) {
    const res = await ctx.host.request({
      url: PROXY + path,
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      timeoutMs: 20_000,
    });
    let data: any = null;
    try { data = JSON.parse(res.body); } catch { /* ignore */ }
    return { status: res.status, data };
  }

  async function login(): Promise<string> {
    const prepare = ctx.host.prepareRemoteAgentAuthorization;
    if (typeof prepare !== "function") throw new ApiError(0, "This Buzz app cannot sign in plugins yet. Update Buzz, or use a token.");
    const key = generateKey();
    const authTag = await prepare.call(ctx.host, key.pubkey);
    const ch = await post("/v1/auth/challenge");
    if (ch.status !== 200 || typeof ch.data?.challenge !== "string" || !/^[0-9a-f]{64}$/.test(ch.data.challenge) || ch.data.domain !== CHALLENGE_DOMAIN)
      throw new ApiError(ch.status, "Atoll sign-in is unavailable right now");
    const msg = await sha256(new TextEncoder().encode(`${CHALLENGE_DOMAIN}:${ch.data.challenge}:${key.pubkey}`));
    const signature = await sign(key, msg);
    const out = await post("/v1/auth/session", { agentPubkey: key.pubkey, authTag, challenge: ch.data.challenge, signature });
    if (out.status === 403) throw new ApiError(403, out.data?.error === "not a member of this Buzz community"
      ? "Your Buzz account is not a member of the VMG community" : "Atoll sign-in was refused");
    if (out.status !== 200 || !out.data?.token) throw new ApiError(out.status, "Atoll sign-in failed");
    session = { token: out.data.token, exp: Date.parse(out.data.expiresAt) || Date.now() + 3600_000 };
    return session.token;
  }

  async function sessionToken(): Promise<string> {
    if (session && session.exp - Date.now() > 60_000) return session.token;
    // After a failure, wait (denied: until the user clicks "Try again").
    if (loginError && (authState === "denied" || Date.now() < nextLoginAt)) throw loginError;
    if (!sessionPending) {
      const wasOk = authState === "ok";
      sessionPending = login().then(
        (t) => {
          authState = "ok"; authMessage = ""; loginError = null; loginDelayMs = 5_000;
          if (!wasOk) bump(); // only re-render on a state change
          return t;
        },
        (err) => {
          const e = err instanceof ApiError ? err : new ApiError(0, "Atoll sign-in failed");
          const changed = authState !== (e.status === 403 ? "denied" : "error");
          authState = e.status === 403 ? "denied" : "error";
          authMessage = e.message || "Atoll sign-in failed";
          loginError = e;
          nextLoginAt = Date.now() + loginDelayMs;
          loginDelayMs = Math.min(loginDelayMs * 2, 5 * 60_000);
          if (changed) bump();
          throw e;
        },
      ).finally(() => { sessionPending = null; });
    }
    return sessionPending;
  }

  async function api<T>(path: string, retried = false): Promise<T> {
    const manual = readStore(TOKEN_KEY);
    const token = manual || await sessionToken();
    const res = await ctx.host.request({
      url: PROXY + path,
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      timeoutMs: 20_000,
    });
    if (res.status === 401 && !manual && !retried) {
      if (session?.token === token) session = null; // don't wipe a newer session
      return api<T>(path, true);
    }
    if (res.status === 401) throw new ApiError(401, manual ? "The Atoll token is not valid" : "Atoll sign-in expired");
    if (res.status === 404) throw new ApiError(404, "Not found");
    if (res.status >= 400) throw new ApiError(res.status, `Atoll proxy error ${res.status}`);
    try { return JSON.parse(res.body) as T; } catch { throw new ApiError(502, "Atoll proxy sent a bad response"); }
  }

  // Edits (PATCH). Needs a Buzz sign-in; the proxy refuses the legacy token for writes.
  async function apiPatch<T>(path: string, body: unknown, retried = false): Promise<T> {
    const token = await sessionToken();
    const res = await ctx.host.request({
      url: PROXY + path,
      method: "PATCH",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      timeoutMs: 20_000,
    });
    if (res.status === 401 && !retried) { if (session?.token === token) session = null; return apiPatch<T>(path, body, true); }
    let data: any = null;
    try { data = JSON.parse(res.body); } catch { /* ignore */ }
    if (res.status >= 400) throw new ApiError(res.status, data?.error || `Atoll proxy error ${res.status}`);
    return data as T;
  }

  type Member = { id: string; name: string; type: string; avatarUrl: string | null };
  let membersPromise: Promise<Member[]> | null = null;
  function getMembers() {
    if (!membersPromise) membersPromise = api<{ members: Member[] }>("/v1/members").then((r) => r.members, (e) => { membersPromise = null; throw e; });
    return membersPromise;
  }

  // Meta: project list, used for key prefixes and the board picker.
  let projects: Project[] = [];
  let orgSlug = "";
  let prefixes = new Set<string>(["ATOLL"]);
  let metaError = "";
  async function loadMeta() {
    try {
      const meta = await api<{ orgSlug: string; projects: Project[] }>("/v1/meta");
      projects = meta.projects;
      orgSlug = meta.orgSlug;
      prefixes = new Set(["ATOLL", ...projects.map((p) => p.prefix)]);
      metaError = "";
    } catch (err) {
      metaError = (err as Error).message;
    }
    bump();
  }
  void loadMeta();
  // Ready to show Atoll data: a manual token, or a working Buzz sign-in.
  const ready = () => Boolean(readStore(TOKEN_KEY)) || authState === "ok";

  // Issue cache shared by chips, cards and the board.
  const issueCache = new Map<number, { at: number; promise: Promise<Issue | null>; value?: Issue | null }>();
  function getIssue(number: number): Promise<Issue | null> {
    const hit = issueCache.get(number);
    if (hit && Date.now() - hit.at < ISSUE_TTL_MS) return hit.promise;
    const entry: { at: number; promise: Promise<Issue | null>; value?: Issue | null } = {
      at: Date.now(),
      promise: api<Issue>(`/v1/issues/${number}`).then(
        (v) => { entry.value = v; return v; },
        (err) => { if (err instanceof ApiError && err.status === 404) { entry.value = null; return null; } issueCache.delete(number); throw err; },
      ),
    };
    issueCache.set(number, entry);
    if (issueCache.size > 500) issueCache.delete(issueCache.keys().next().value as number);
    return entry.promise;
  }

  function useIssue(number: number) {
    const v = useVersion();
    const cachedValue = issueCache.get(number)?.value;
    const [state, setState] = useState<{ issue?: Issue | null; error?: string }>(
      cachedValue !== undefined ? { issue: cachedValue } : {},
    );
    useEffect(() => {
      let live = true;
      getIssue(number).then(
        (issue) => { if (live) setState({ issue }); },
        (err) => { if (live) setState({ error: (err as Error).message }); },
      );
      return () => { live = false; };
    }, [number, v]);
    return state;
  }

  // -------------------------------------------------------------------------
  // Presentation helpers
  // Atoll priority: 0 urgent, 1 high, 2 medium, 3 low (no empty value).
  const PRIORITY: Record<number, string> = { 0: "Urgent", 1: "High", 2: "Medium", 3: "Low" };
  const subtle = "var(--text-subtle, rgba(127,127,127,0.95))";
  const border = "1px solid var(--border-standard, rgba(127,127,127,0.28))";
  const surface = "var(--surface-raised, rgba(127,127,127,0.06))";

  function Dot({ color }: { color: string | null }) {
    return (
      <span
        aria-hidden="true"
        style={{ display: "inline-block", width: 8, height: 8, borderRadius: 999, background: color || "#9CA3AF", flex: "none" }}
      />
    );
  }

  function openUrl(url: string | null, opener?: { canOpen(t: string): boolean; open(t: string): boolean }) {
    return (e: { preventDefault(): void }) => {
      if (!url) return;
      if (opener && opener.canOpen(url) && opener.open(url)) e.preventDefault();
    };
  }

  function assigneeText(issue: Issue) {
    return issue.assignees.length ? issue.assignees.map((a) => a.name).join(", ") : "Unassigned";
  }

  function IssueCard({ issue, opener, compact }: { issue: Issue; opener?: any; compact?: boolean }) {
    return (
      <a
        href={issue.url || undefined}
        target="_blank"
        rel="noreferrer"
        onClick={openUrl(issue.url, opener)}
        title={issue.title}
        style={{
          display: "block", textDecoration: "none", color: "var(--text-standard, inherit)",
          border, borderRadius: 8, background: surface, padding: compact ? "8px 10px" : "10px 12px",
          fontFamily: "var(--font-sans)", maxWidth: compact ? undefined : 520,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: subtle }}>
          <span style={{ fontWeight: 600 }}>{issue.key}</span>
          {issue.project && !compact ? <span>· {issue.project.name}</span> : null}
          <span style={{ marginLeft: "auto", display: "inline-flex", alignItems: "center", gap: 5 }}>
            <Dot color={issue.statusColor} />
            {issue.statusLabel}
          </span>
        </div>
        <div style={{ fontSize: 14, fontWeight: 500, margin: "4px 0", lineHeight: 1.35, overflow: "hidden", display: "-webkit-box", WebkitLineClamp: compact ? 2 : 3, WebkitBoxOrient: "vertical" as any }}>
          {issue.title.trim()}
        </div>
        <div style={{ display: "flex", gap: 10, fontSize: 12, color: subtle, flexWrap: "wrap" }}>
          <span>{assigneeText(issue)}</span>
          {issue.priority != null && issue.priority < 3 ? <span>{PRIORITY[issue.priority] || `P${issue.priority}`}</span> : null}
          {issue.dueDate ? <span>Due {issue.dueDate}</span> : null}
          {issue.archived ? <span>Archived</span> : null}
        </div>
      </a>
    );
  }

  function NeedsToken({ inline }: { inline?: boolean }) {
    if (inline) return null;
    if (authState === "unknown") return <div style={{ fontSize: 13, color: subtle }}>Signing in to Atoll…</div>;
    return <div style={{ fontSize: 13, color: subtle }}>Atoll: {authMessage || metaError || "not connected"}. See Settings → Atoll.</div>;
  }

  // -------------------------------------------------------------------------
  // Inline chips: "VC-6670", "ATOLL-42" in any message, from people or agents.
  const KEY_RE = /\b([A-Z][A-Z0-9]{1,5})-(\d{1,7})\b/g;

  function IssueChip({ text, opener }: { text: string; opener: any }) {
    const m = /-(\d+)$/.exec(text);
    const number = m ? Number(m[1]) : 0;
    const { issue, error } = useIssue(number);
    const base: any = {
      display: "inline-flex", alignItems: "center", gap: 5, padding: "0 6px", borderRadius: 6,
      border, background: surface, fontSize: "0.92em", lineHeight: 1.5, whiteSpace: "nowrap",
      textDecoration: "none", color: "inherit", verticalAlign: "baseline",
    };
    const prefix = text.split("-")[0];
    // Atoll numbers are org-wide, so check that the key's prefix matches the task's project.
    const mismatch = issue && prefix !== "ATOLL" && issue.project && issue.project.prefix !== prefix;
    if (!issue || mismatch) {
      return <span style={base} title={error || (issue === undefined ? "Loading…" : "No Atoll task with this key")}>{text}</span>;
    }
    return (
      <a
        href={issue.url || undefined}
        target="_blank"
        rel="noreferrer"
        onClick={openUrl(issue.url, opener)}
        style={base}
        title={`${issue.title.trim()}\n${issue.statusLabel} · ${assigneeText(issue)}`}
      >
        <Dot color={issue.statusColor} />
        <span style={{ fontWeight: 600 }}>{text}</span>
        <span style={{ color: subtle }}>{issue.statusLabel}</span>
      </a>
    );
  }

  ctx.conversation.registerInline({
    id: "atoll-issue-key",
    title: "Atoll task keys",
    matches(content) {
      if (!ready()) return [];
      const ranges: { start: number; end: number }[] = [];
      KEY_RE.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = KEY_RE.exec(content.text))) {
        if (prefixes.has(m[1])) ranges.push({ start: m.index, end: m.index + m[0].length });
      }
      return ranges;
    },
    component: ({ text, open, canOpen }) => <IssueChip text={text} opener={{ open, canOpen }} />,
  });

  // -------------------------------------------------------------------------
  // Link cards: https://atollhq.com/<org>/projects/<slug>/issues/<number>
  const LINK_RE = /^https:\/\/(?:www\.)?atollhq\.com\/[^/]+\/projects\/[^/]+\/issues\/(\d{1,7})(?:[/?#].*)?$/;

  function LinkCard({ url }: { url: string }) {
    const number = Number(LINK_RE.exec(url)?.[1] || 0);
    const { issue, error } = useIssue(number);
    if (!ready()) return <NeedsToken />;
    if (error) return <div style={{ fontSize: 13, color: subtle }}>Atoll: {error}</div>;
    if (issue === null) return <div style={{ fontSize: 13, color: subtle }}>Atoll task #{number} was not found.</div>;
    if (!issue) return <div style={{ fontSize: 13, color: subtle }}>Loading Atoll task #{number}…</div>;
    return <IssueCard issue={issue} />;
  }

  ctx.conversation.registerLink({
    id: "atoll-issue-link",
    title: "Atoll task links",
    matches: (url) => LINK_RE.test(url),
    component: LinkCard,
  });


  // -------------------------------------------------------------------------
  // Task panel: opens beside the conversation when a chip, card or Atoll link
  // is clicked. Target is the Atoll issue URL (same pattern as link cards).
  function fmtDate(iso: string | null | undefined) {
    if (!iso) return "—";
    const d = new Date(iso);
    return isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }
  function fmtDateTime(iso: string) {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  function Field({ label, children }: { label: string; children: any }) {
    return (
      <>
        <div style={{ fontSize: 12, color: subtle, paddingTop: 2 }}>{label}</div>
        <div style={{ fontSize: 13, minWidth: 0, overflowWrap: "anywhere" }}>{children}</div>
      </>
    );
  }

  function TaskPanel({ target }: { target: string; close(): void }) {
    useVersion();
    const number = Number(LINK_RE.exec(target)?.[1] || 0);
    const [detail, setDetail] = useState<Detail | null>(null);
    const [error, setError] = useState("");
    const [tick, setTick] = useState(0);
    const [showAllText, setShowAllText] = useState(false);
    const [members, setMembers] = useState<Member[]>([]);
    const [saving, setSaving] = useState("");
    const [saveMsg, setSaveMsg] = useState("");
    useEffect(() => { getMembers().then(setMembers, () => {}); }, []);
    useEffect(() => {
      if (!number) return;
      let live = true;
      setError("");
      api<Detail>(`/v1/issues/${number}/detail`).then(
        (d) => { if (live) setDetail(d); },
        (err) => { if (live) setError((err as Error).message); },
      );
      return () => { live = false; };
    }, [number, tick, authState]);

    const page: any = { padding: "var(--space-5, 14px)", fontFamily: "var(--font-sans)", color: "var(--text-standard)", display: "flex", flexDirection: "column", gap: 12, boxSizing: "border-box", height: "100%", overflowY: "auto" };
    if (!number) return <section style={page}>Not an Atoll task link.</section>;
    if (error && !detail) return <section style={page}><div style={{ color: subtle }}>Atoll: {error}</div><button type="button" onClick={() => setTick(tick + 1)}>Try again</button></section>;
    if (!detail) return <section style={page}><div style={{ color: subtle }}>Loading Atoll task #{number}…</div></section>;

    const { issue } = detail;
    const canEdit = authState === "ok";
    // Keep every current id (even members missing from the picker list) so an edit never drops one silently.
    const assigneeIds = issue.assignees.map((a) => a.id).filter((id): id is string => !!id);

    async function save(field: string, body: Record<string, unknown>) {
      setSaving(field); setSaveMsg("");
      try {
        const r = await apiPatch<{ changed: boolean; commented?: boolean }>(`/v1/issues/${number}`, body);
        issueCache.delete(number);
        setSaveMsg(r.changed ? (r.commented === false ? "Saved (could not add the history comment)." : "Saved.") : "");
        setTick((t: number) => t + 1);
        bump();
      } catch (err) {
        setSaveMsg(`Not saved: ${(err as Error).message}`);
      } finally {
        setSaving("");
      }
    }
    const control: any = { padding: "3px 6px", border, borderRadius: 6, background: "transparent", color: "inherit", fontSize: 13, maxWidth: "100%" };
    const statusOptions = detail.columns.length ? detail.columns : [{ key: issue.status, label: issue.statusLabel, color: issue.statusColor }];
    const longText = detail.description.length > 700 && !showAllText;
    return (
      <section style={page}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, color: subtle }}>
          <span style={{ fontWeight: 600 }}>{issue.key}</span>
          {issue.project ? <span>· {issue.project.name}</span> : null}
          <span style={{ marginLeft: "auto", display: "flex", gap: 6 }}>
            <button type="button" onClick={() => setTick(tick + 1)} title="Refresh">Refresh</button>
            {issue.url ? <a href={issue.url} target="_blank" rel="noreferrer" style={{ color: "inherit" }}>Open in Atoll ↗</a> : null}
          </span>
        </div>
        <h2 style={{ margin: 0, fontSize: 18, lineHeight: 1.3 }}>{issue.title}</h2>
        <div style={{ display: "grid", gridTemplateColumns: "max-content 1fr", gap: "6px 14px", alignItems: "start", border, borderRadius: 8, background: surface, padding: "10px 12px" }}>
          <Field label="Status">
            <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
              <Dot color={issue.statusColor} />
              {canEdit ? (
                <select value={issue.status} disabled={!!saving} onChange={(e) => void save("status", { status: e.currentTarget.value })} style={control}>
                  {statusOptions.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
                </select>
              ) : issue.statusLabel}
            </span>
          </Field>
          <Field label="Assignee">
            {canEdit && members.length ? (
              <span style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }}>
                {assigneeIds.map((id) => {
                  const m = { name: issue.assignees.find((a) => a.id === id)?.name || members.find((x) => x.id === id)?.name || "Someone" };
                  return (
                    <span key={id} style={{ display: "inline-flex", alignItems: "center", gap: 4, border, borderRadius: 999, padding: "0 4px 0 8px" }}>
                      {m.name}
                      <button type="button" title={`Remove ${m.name}`} disabled={!!saving} onClick={() => void save("assignee", { assigneeIds: assigneeIds.filter((x) => x !== id) })} style={{ border: "none", background: "transparent", color: "inherit", cursor: "pointer", padding: "0 2px" }}>×</button>
                    </span>
                  );
                })}
                <select value="" disabled={!!saving} onChange={(e) => { const v = e.currentTarget.value; if (v) void save("assignee", { assigneeIds: [...assigneeIds, v] }); }} style={control}>
                  <option value="">{assigneeIds.length ? "+ Add" : "Unassigned — assign…"}</option>
                  {members.filter((m) => !assigneeIds.includes(m.id)).map((m) => <option key={m.id} value={m.id}>{m.name}{m.type === "agent" ? " (agent)" : ""}</option>)}
                </select>
              </span>
            ) : assigneeText(issue)}
          </Field>
          <Field label="Priority">
            {canEdit ? (
              <select value={String(issue.priority ?? 3)} disabled={!!saving} onChange={(e) => void save("priority", { priority: Number(e.currentTarget.value) })} style={control}>
                {[0, 1, 2, 3].map((p) => <option key={p} value={String(p)}>{PRIORITY[p]}</option>)}
              </select>
            ) : issue.priority != null ? (PRIORITY[issue.priority] || `P${issue.priority}`) : "—"}
          </Field>
          <Field label="Due">
            {canEdit ? (
              <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                <input type="date" value={issue.dueDate ? String(issue.dueDate).slice(0, 10) : ""} disabled={!!saving}
                  onChange={(e) => { const v = e.currentTarget.value; if (v) void save("due", { dueDate: v }); }} style={control} />
                {issue.dueDate ? <button type="button" disabled={!!saving} onClick={() => void save("due", { dueDate: null })} style={{ fontSize: 12 }}>Clear</button> : null}
              </span>
            ) : issue.dueDate ? fmtDate(issue.dueDate) : "—"}
          </Field>
          {detail.labels.length ? <Field label="Labels">{detail.labels.join(", ")}</Field> : null}
          {detail.subtasks.total ? <Field label="Subtasks">{detail.subtasks.done} of {detail.subtasks.total} done</Field> : null}
          <Field label="Created">{fmtDate(detail.createdAt)}{detail.creator ? ` by ${detail.creator.name}` : ""}</Field>
          <Field label="Updated">{fmtDate(issue.updatedAt)}</Field>
          {issue.archived ? <Field label="Archived">Yes</Field> : null}
        </div>
        {saving || saveMsg ? <div style={{ fontSize: 12, color: subtle, marginTop: -6 }}>{saving ? "Saving…" : saveMsg}</div> : null}
        {canEdit ? <div style={{ fontSize: 11, color: subtle, marginTop: -6 }}>Changes are saved to Atoll right away, with a comment that names you.</div> : null}
        {detail.description ? (
          <div>
            <div style={{ fontSize: 12, color: subtle, marginBottom: 4 }}>Description</div>
            <div style={{ fontSize: 13, lineHeight: 1.5, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
              {longText ? detail.description.slice(0, 700) + "…" : detail.description}
            </div>
            {detail.description.length > 700 ? (
              <button type="button" onClick={() => setShowAllText(!showAllText)} style={{ marginTop: 4, fontSize: 12 }}>{showAllText ? "Show less" : "Show more"}</button>
            ) : null}
          </div>
        ) : null}
        <div>
          <div style={{ fontSize: 12, color: subtle, marginBottom: 6 }}>
            Comments ({detail.commentCount}){detail.commentCount > detail.comments.length ? ` · latest ${detail.comments.length}` : ""}
          </div>
          {detail.comments.length ? detail.comments.map((c) => (
            <div key={c.id} style={{ borderTop: border, padding: "8px 0" }}>
              <div style={{ fontSize: 12, color: subtle, marginBottom: 2 }}>
                <span style={{ fontWeight: 600, color: "var(--text-standard, inherit)" }}>{c.author}</span>
                {c.authorType === "agent" ? " · agent" : ""} · {fmtDateTime(c.createdAt)}
              </div>
              <div style={{ fontSize: 13, lineHeight: 1.45, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{c.body}</div>
            </div>
          )) : <div style={{ fontSize: 13, color: subtle }}>No comments.</div>}
        </div>
      </section>
    );
  }

  ctx.panels.register({
    id: "atoll-task",
    title: "Atoll task",
    matches: (url) => ready() && LINK_RE.test(url),
    deferUntilShown: true,
    component: TaskPanel,
  });
  // -------------------------------------------------------------------------
  // Token form, used by the settings card and the page.
  function TokenForm() {
    useVersion();
    const [value, setValue] = useState(readStore(TOKEN_KEY));
    const [status, setStatus] = useState("");
    async function save() {
      writeStore(TOKEN_KEY, value.trim());
      issueCache.clear();
      setStatus("Checking…");
      await loadMeta();
      setStatus(metaError ? `Not working: ${metaError}` : `Connected. ${projects.length} projects visible.`);
    }
    async function retry() {
      session = null; issueCache.clear(); loginError = null; nextLoginAt = 0; loginDelayMs = 5_000;
      setStatus("Signing in…");
      await loadMeta();
      setStatus("");
    }
    const manual = Boolean(readStore(TOKEN_KEY));
    const signIn = manual ? "Using a manual token."
      : authState === "ok" ? `Signed in with your Buzz account. ${projects.length} projects visible.`
      : authState === "unknown" ? "Signing in with your Buzz account…"
      : `Not connected: ${authMessage || metaError}`;
    return (
      <div style={{ display: "grid", gap: 8, maxWidth: 520, fontFamily: "var(--font-sans)" }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 13 }}>
          <span>{signIn}</span>
          {!manual && authState !== "ok" && authState !== "unknown" ? <button type="button" onClick={() => void retry()}>Try again</button> : null}
        </div>
        <details>
        <summary style={{ fontSize: 12, color: subtle, cursor: "pointer" }}>Advanced: use an access token instead</summary>
        <label style={{ fontSize: 13 }}>
          Atoll access token (only if your admin gave you one)
          <input
            type="password"
            value={value}
            onChange={(e) => setValue(e.currentTarget.value)}
            placeholder="Paste token"
            style={{ display: "block", width: "100%", marginTop: 4, padding: "6px 8px", border, borderRadius: 6, background: "transparent", color: "inherit" }}
          />
        </label>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button type="button" onClick={() => void save()}>Save</button>
          {readStore(TOKEN_KEY) ? (
            <button type="button" onClick={() => { writeStore(TOKEN_KEY, ""); setValue(""); setStatus("Token removed."); issueCache.clear(); bump(); }}>Remove</button>
          ) : null}
          <span style={{ fontSize: 12, color: subtle }}>{status}</span>
        </div>
        </details>
      </div>
    );
  }

  ctx.settingsCards.register({
    id: "atoll",
    title: "Atoll",
    personal: true,
    component: () => (
      <section style={{ padding: "var(--space-6, 16px)" }}>
        <h2 style={{ marginTop: 0 }}>Atoll</h2>
        <p style={{ fontSize: 13, color: subtle }}>Shows Atoll task chips, link cards and a board page. You are signed in automatically with your Buzz account.</p>
        <TokenForm />
      </section>
    ),
  });

  // -------------------------------------------------------------------------
  // Board page
  function BoardPage() {
    useVersion();
    const hasToken = ready();
    const [projectSlug, setProjectSlug] = useState(readStore(PROJECT_KEY));
    const [board, setBoard] = useState<Board | null>(null);
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);
    const [filter, setFilter] = useState("");
    const [showDone, setShowDone] = useState(false);
    const [search, setSearch] = useState("");
    const [results, setResults] = useState<Issue[] | null>(null);
    const [tick, setTick] = useState(0);

    const slug = projectSlug || projects[0]?.slug || "";

    useEffect(() => {
      if (!hasToken || !slug) return;
      let live = true;
      setLoading(true);
      setError("");
      api<Board>(`/v1/projects/${encodeURIComponent(slug)}/board`).then(
        (b) => { if (live) { setBoard(b); setLoading(false); } },
        (e) => { if (live) { setError((e as Error).message); setLoading(false); } },
      );
      const t = setInterval(() => setTick((n) => n + 1), 60_000);
      return () => { live = false; clearInterval(t); };
    }, [slug, hasToken, tick]);

    useEffect(() => {
      const q = search.trim();
      if (q.length < 2) { setResults(null); return; }
      let live = true;
      const t = setTimeout(() => {
        api<{ issues: Issue[] }>(`/v1/search?q=${encodeURIComponent(q)}`).then(
          (r) => { if (live) setResults(r.issues); },
          () => { if (live) setResults([]); },
        );
      }, 300);
      return () => { live = false; clearTimeout(t); };
    }, [search]);

    const grouped = useMemo(() => {
      const map = new Map<string, Issue[]>();
      if (!board) return map;
      const f = filter.trim().toLowerCase();
      for (const c of board.columns) map.set(c.key, []);
      for (const i of board.issues) {
        if (f && !(`${i.key} ${i.title} ${assigneeText(i)}`.toLowerCase().includes(f))) continue;
        map.get(i.status)?.push(i);
      }
      for (const list of map.values()) list.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
      return map;
    }, [board, filter]);

    const page: any = { padding: "var(--space-6, 16px)", fontFamily: "var(--font-sans)", color: "var(--text-standard)", height: "100%", boxSizing: "border-box", display: "flex", flexDirection: "column", gap: 12 };

    if (!hasToken) {
      return (
        <section style={page}>
          <h1 style={{ margin: 0 }}>Atoll</h1>
          <p style={{ color: subtle }}>Connecting to Atoll with your Buzz account.</p>
          <TokenForm />
        </section>
      );
    }

    const columns = (board?.columns || []).filter((c) => showDone || c.key !== "done");

    return (
      <section style={page}>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <h1 style={{ margin: 0, fontSize: 20 }}>Atoll</h1>
          <select
            value={slug}
            onChange={(e) => { const v = e.currentTarget.value; writeStore(PROJECT_KEY, v); setProjectSlug(v); setBoard(null); }}
            style={{ padding: "4px 6px", border, borderRadius: 6, background: "transparent", color: "inherit" }}
          >
            {projects.map((p) => <option key={p.slug} value={p.slug}>{p.icon ? `${p.icon} ` : ""}{p.name} ({p.prefix})</option>)}
          </select>
          <input
            value={filter}
            onChange={(e) => setFilter(e.currentTarget.value)}
            placeholder="Filter this board"
            style={{ padding: "4px 8px", border, borderRadius: 6, background: "transparent", color: "inherit", minWidth: 160 }}
          />
          <input
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
            placeholder="Search all Atoll tasks"
            style={{ padding: "4px 8px", border, borderRadius: 6, background: "transparent", color: "inherit", minWidth: 200 }}
          />
          <label style={{ fontSize: 13, display: "inline-flex", gap: 4, alignItems: "center" }}>
            <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.currentTarget.checked)} /> Show Done
          </label>
          <button type="button" onClick={() => setTick((n) => n + 1)}>Refresh</button>
          {board?.project && orgSlug ? (
            <a href={`https://atollhq.com/${orgSlug}/projects/${board.project.slug}`} target="_blank" rel="noreferrer" style={{ fontSize: 13, marginLeft: "auto" }}>
              Open in Atoll ↗
            </a>
          ) : null}
        </div>

        {metaError ? <div style={{ color: "var(--text-danger, #dc2626)", fontSize: 13 }}>{metaError}</div> : null}
        {error ? <div style={{ color: "var(--text-danger, #dc2626)", fontSize: 13 }}>{error}</div> : null}

        {results ? (
          <div style={{ display: "grid", gap: 8, maxWidth: 640 }}>
            <div style={{ fontSize: 13, color: subtle }}>{results.length ? `${results.length} results` : "No results"}</div>
            {results.map((i) => <IssueCard key={i.id} issue={i} />)}
          </div>
        ) : (
          <div style={{ display: "flex", gap: 12, overflowX: "auto", flex: 1, minHeight: 0, alignItems: "flex-start" }}>
            {loading && !board ? <div style={{ color: subtle }}>Loading board…</div> : null}
            {columns.map((c) => {
              const list = grouped.get(c.key) || [];
              return (
                <div key={c.key} style={{ width: 280, flex: "none", display: "flex", flexDirection: "column", gap: 8, maxHeight: "100%", overflowY: "auto" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 600, position: "sticky", top: 0, padding: "4px 0", background: "var(--surface-standard, transparent)" }}>
                    <Dot color={c.color} /> {c.label}
                    <span style={{ color: subtle, fontWeight: 400 }}>
                      {list.length}{c.total && c.total > list.length && !filter ? ` of ${c.total}` : ""}
                    </span>
                  </div>
                  {list.map((i) => <IssueCard key={i.id} issue={i} compact />)}
                </div>
              );
            })}
          </div>
        )}
        {board?.truncated && !results ? <div style={{ fontSize: 12, color: subtle }}>Busy columns show the 50 most recent tasks.</div> : null}
      </section>
    );
  }

  const ICON =
    "data:image/svg+xml;utf8," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#7C83F7" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="10" rx="1.5"/><rect x="17" y="4" width="4" height="6" rx="1.5"/></svg>',
    );

  ctx.pages.register({ id: "board", title: "Atoll", primary: true, layout: "workspace", icon: ICON, component: BoardPage });
}
