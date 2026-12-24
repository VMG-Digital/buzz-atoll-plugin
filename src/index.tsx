import type { Context } from "@buzz/author";

export const inject = ["react", "pages", "conversation", "settingsCards", "host"];

const PROXY = "https://atoll-proxy.vmgautomation.com";
const TOKEN_KEY = "com.vmgdigital.atoll.proxyToken";
const PROJECT_KEY = "com.vmgdigital.atoll.lastProject";
const ISSUE_TTL_MS = 30_000;

type Assignee = { name: string; type: string; avatarUrl: string | null };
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

  async function api<T>(path: string): Promise<T> {
    const token = readStore(TOKEN_KEY);
    if (!token) throw new ApiError(401, "No Atoll token set");
    const res = await ctx.host.request({
      url: PROXY + path,
      method: "GET",
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      timeoutMs: 20_000,
    });
    if (res.status === 401) throw new ApiError(401, "The Atoll token is not valid");
    if (res.status === 404) throw new ApiError(404, "Not found");
    if (res.status >= 400) throw new ApiError(res.status, `Atoll proxy error ${res.status}`);
    return JSON.parse(res.body) as T;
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
  if (readStore(TOKEN_KEY)) void loadMeta();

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
  const PRIORITY: Record<number, string> = { 0: "None", 1: "Urgent", 2: "High", 3: "Medium", 4: "Low" };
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
          {issue.priority ? <span>{PRIORITY[issue.priority] || `P${issue.priority}`}</span> : null}
          {issue.dueDate ? <span>Due {issue.dueDate}</span> : null}
          {issue.archived ? <span>Archived</span> : null}
        </div>
      </a>
    );
  }

  function NeedsToken({ inline }: { inline?: boolean }) {
    if (inline) return null;
    return <div style={{ fontSize: 13, color: subtle }}>Set the Atoll access token in Settings → Atoll to see task details.</div>;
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
      if (!readStore(TOKEN_KEY)) return [];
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
    if (!readStore(TOKEN_KEY)) return <NeedsToken />;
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
    return (
      <div style={{ display: "grid", gap: 8, maxWidth: 520, fontFamily: "var(--font-sans)" }}>
        <label style={{ fontSize: 13 }}>
          Atoll access token (ask your Buzz admin)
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
        <p style={{ fontSize: 13, color: subtle }}>Shows Atoll task chips, link cards and a board page. The token is stored on this device only.</p>
        <TokenForm />
      </section>
    ),
  });

  // -------------------------------------------------------------------------
  // Board page
  function BoardPage() {
    useVersion();
    const hasToken = Boolean(readStore(TOKEN_KEY));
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
          <p style={{ color: subtle }}>Add the Atoll access token to get started.</p>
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
