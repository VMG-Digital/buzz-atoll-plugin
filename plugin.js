// src/index.tsx
var inject = [
	"react",
	"pages",
	"conversation",
	"settingsCards",
	"host"
];
var PROXY = "https://atoll-proxy.vmgautomation.com";
var TOKEN_KEY = "com.vmgdigital.atoll.proxyToken";
var PROJECT_KEY = "com.vmgdigital.atoll.lastProject";
var ISSUE_TTL_MS = 3e4;
function readStore(key) {
	try {
		return globalThis.localStorage?.getItem(key) || "";
	} catch {
		return "";
	}
}
function writeStore(key, value) {
	try {
		if (value) globalThis.localStorage?.setItem(key, value);
		else globalThis.localStorage?.removeItem(key);
	} catch {}
}
var listeners = /* @__PURE__ */ new Set();
var version = 0;
function bump() {
	version++;
	for (const l of [...listeners]) l();
}
function apply(ctx) {
	const React = ctx.react;
	const { useState, useEffect, useMemo, useSyncExternalStore } = React;
	function useVersion() {
		return useSyncExternalStore((l) => {
			listeners.add(l);
			return () => {
				listeners.delete(l);
			};
		}, () => version, () => version);
	}
	class ApiError extends Error {
		status;
		constructor(status, msg) {
			super(msg);
			this.status = status;
		}
	}
	async function api(path) {
		const token = readStore(TOKEN_KEY);
		if (!token) throw new ApiError(401, "No Atoll token set");
		const res = await ctx.host.request({
			url: PROXY + path,
			method: "GET",
			headers: {
				Authorization: `Bearer ${token}`,
				Accept: "application/json"
			},
			timeoutMs: 2e4
		});
		if (res.status === 401) throw new ApiError(401, "The Atoll token is not valid");
		if (res.status === 404) throw new ApiError(404, "Not found");
		if (res.status >= 400) throw new ApiError(res.status, `Atoll proxy error ${res.status}`);
		return JSON.parse(res.body);
	}
	let projects = [];
	let orgSlug = "";
	let prefixes = /* @__PURE__ */ new Set(["ATOLL"]);
	let metaError = "";
	async function loadMeta() {
		try {
			const meta = await api("/v1/meta");
			projects = meta.projects;
			orgSlug = meta.orgSlug;
			prefixes = /* @__PURE__ */ new Set(["ATOLL", ...projects.map((p) => p.prefix)]);
			metaError = "";
		} catch (err) {
			metaError = err.message;
		}
		bump();
	}
	if (readStore(TOKEN_KEY)) loadMeta();
	const issueCache = /* @__PURE__ */ new Map();
	function getIssue(number) {
		const hit = issueCache.get(number);
		if (hit && Date.now() - hit.at < ISSUE_TTL_MS) return hit.promise;
		const entry = {
			at: Date.now(),
			promise: api(`/v1/issues/${number}`).then((v) => {
				entry.value = v;
				return v;
			}, (err) => {
				if (err instanceof ApiError && err.status === 404) {
					entry.value = null;
					return null;
				}
				issueCache.delete(number);
				throw err;
			})
		};
		issueCache.set(number, entry);
		if (issueCache.size > 500) issueCache.delete(issueCache.keys().next().value);
		return entry.promise;
	}
	function useIssue(number) {
		const v = useVersion();
		const cachedValue = issueCache.get(number)?.value;
		const [state, setState] = useState(cachedValue !== void 0 ? { issue: cachedValue } : {});
		useEffect(() => {
			let live = true;
			getIssue(number).then((issue) => {
				if (live) setState({ issue });
			}, (err) => {
				if (live) setState({ error: err.message });
			});
			return () => {
				live = false;
			};
		}, [number, v]);
		return state;
	}
	const PRIORITY = {
		0: "None",
		1: "Urgent",
		2: "High",
		3: "Medium",
		4: "Low"
	};
	const subtle = "var(--text-subtle, rgba(127,127,127,0.95))";
	const border = "1px solid var(--border-standard, rgba(127,127,127,0.28))";
	const surface = "var(--surface-raised, rgba(127,127,127,0.06))";
	function Dot({ color }) {
		return /* @__PURE__ */ React.createElement("span", {
			"aria-hidden": "true",
			style: {
				display: "inline-block",
				width: 8,
				height: 8,
				borderRadius: 999,
				background: color || "#9CA3AF",
				flex: "none"
			}
		});
	}
	function openUrl(url, opener) {
		return (e) => {
			if (!url) return;
			if (opener && opener.canOpen(url) && opener.open(url)) e.preventDefault();
		};
	}
	function assigneeText(issue) {
		return issue.assignees.length ? issue.assignees.map((a) => a.name).join(", ") : "Unassigned";
	}
	function IssueCard({ issue, opener, compact }) {
		return /* @__PURE__ */ React.createElement("a", {
			href: issue.url || void 0,
			target: "_blank",
			rel: "noreferrer",
			onClick: openUrl(issue.url, opener),
			title: issue.title,
			style: {
				display: "block",
				textDecoration: "none",
				color: "var(--text-standard, inherit)",
				border,
				borderRadius: 8,
				background: surface,
				padding: compact ? "8px 10px" : "10px 12px",
				fontFamily: "var(--font-sans)",
				maxWidth: compact ? void 0 : 520
			}
		}, /* @__PURE__ */ React.createElement("div", { style: {
			display: "flex",
			alignItems: "center",
			gap: 6,
			fontSize: 12,
			color: subtle
		} }, /* @__PURE__ */ React.createElement("span", { style: { fontWeight: 600 } }, issue.key), issue.project && !compact ? /* @__PURE__ */ React.createElement("span", null, "· ", issue.project.name) : null, /* @__PURE__ */ React.createElement("span", { style: {
			marginLeft: "auto",
			display: "inline-flex",
			alignItems: "center",
			gap: 5
		} }, /* @__PURE__ */ React.createElement(Dot, { color: issue.statusColor }), issue.statusLabel)), /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 14,
			fontWeight: 500,
			margin: "4px 0",
			lineHeight: 1.35,
			overflow: "hidden",
			display: "-webkit-box",
			WebkitLineClamp: compact ? 2 : 3,
			WebkitBoxOrient: "vertical"
		} }, issue.title.trim()), /* @__PURE__ */ React.createElement("div", { style: {
			display: "flex",
			gap: 10,
			fontSize: 12,
			color: subtle,
			flexWrap: "wrap"
		} }, /* @__PURE__ */ React.createElement("span", null, assigneeText(issue)), issue.priority ? /* @__PURE__ */ React.createElement("span", null, PRIORITY[issue.priority] || `P${issue.priority}`) : null, issue.dueDate ? /* @__PURE__ */ React.createElement("span", null, "Due ", issue.dueDate) : null, issue.archived ? /* @__PURE__ */ React.createElement("span", null, "Archived") : null));
	}
	function NeedsToken({ inline }) {
		if (inline) return null;
		return /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 13,
			color: subtle
		} }, "Set the Atoll access token in Settings → Atoll to see task details.");
	}
	const KEY_RE = /\b([A-Z][A-Z0-9]{1,5})-(\d{1,7})\b/g;
	function IssueChip({ text, opener }) {
		const m = /-(\d+)$/.exec(text);
		const { issue, error } = useIssue(m ? Number(m[1]) : 0);
		const base = {
			display: "inline-flex",
			alignItems: "center",
			gap: 5,
			padding: "0 6px",
			borderRadius: 6,
			border,
			background: surface,
			fontSize: "0.92em",
			lineHeight: 1.5,
			whiteSpace: "nowrap",
			textDecoration: "none",
			color: "inherit",
			verticalAlign: "baseline"
		};
		const prefix = text.split("-")[0];
		const mismatch = issue && prefix !== "ATOLL" && issue.project && issue.project.prefix !== prefix;
		if (!issue || mismatch) return /* @__PURE__ */ React.createElement("span", {
			style: base,
			title: error || (issue === void 0 ? "Loading…" : "No Atoll task with this key")
		}, text);
		return /* @__PURE__ */ React.createElement("a", {
			href: issue.url || void 0,
			target: "_blank",
			rel: "noreferrer",
			onClick: openUrl(issue.url, opener),
			style: base,
			title: `${issue.title.trim()}\n${issue.statusLabel} · ${assigneeText(issue)}`
		}, /* @__PURE__ */ React.createElement(Dot, { color: issue.statusColor }), /* @__PURE__ */ React.createElement("span", { style: { fontWeight: 600 } }, text), /* @__PURE__ */ React.createElement("span", { style: { color: subtle } }, issue.statusLabel));
	}
	ctx.conversation.registerInline({
		id: "atoll-issue-key",
		title: "Atoll task keys",
		matches(content) {
			if (!readStore(TOKEN_KEY)) return [];
			const ranges = [];
			KEY_RE.lastIndex = 0;
			let m;
			while (m = KEY_RE.exec(content.text)) if (prefixes.has(m[1])) ranges.push({
				start: m.index,
				end: m.index + m[0].length
			});
			return ranges;
		},
		component: ({ text, open, canOpen }) => /* @__PURE__ */ React.createElement(IssueChip, {
			text,
			opener: {
				open,
				canOpen
			}
		})
	});
	const LINK_RE = /^https:\/\/(?:www\.)?atollhq\.com\/[^/]+\/projects\/[^/]+\/issues\/(\d{1,7})(?:[/?#].*)?$/;
	function LinkCard({ url }) {
		const number = Number(LINK_RE.exec(url)?.[1] || 0);
		const { issue, error } = useIssue(number);
		if (!readStore(TOKEN_KEY)) return /* @__PURE__ */ React.createElement(NeedsToken, null);
		if (error) return /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 13,
			color: subtle
		} }, "Atoll: ", error);
		if (issue === null) return /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 13,
			color: subtle
		} }, "Atoll task #", number, " was not found.");
		if (!issue) return /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 13,
			color: subtle
		} }, "Loading Atoll task #", number, "…");
		return /* @__PURE__ */ React.createElement(IssueCard, { issue });
	}
	ctx.conversation.registerLink({
		id: "atoll-issue-link",
		title: "Atoll task links",
		matches: (url) => LINK_RE.test(url),
		component: LinkCard
	});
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
		return /* @__PURE__ */ React.createElement("div", { style: {
			display: "grid",
			gap: 8,
			maxWidth: 520,
			fontFamily: "var(--font-sans)"
		} }, /* @__PURE__ */ React.createElement("label", { style: { fontSize: 13 } }, "Atoll access token (ask your Buzz admin)", /* @__PURE__ */ React.createElement("input", {
			type: "password",
			value,
			onChange: (e) => setValue(e.currentTarget.value),
			placeholder: "Paste token",
			style: {
				display: "block",
				width: "100%",
				marginTop: 4,
				padding: "6px 8px",
				border,
				borderRadius: 6,
				background: "transparent",
				color: "inherit"
			}
		})), /* @__PURE__ */ React.createElement("div", { style: {
			display: "flex",
			gap: 8,
			alignItems: "center"
		} }, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			onClick: () => void save()
		}, "Save"), readStore(TOKEN_KEY) ? /* @__PURE__ */ React.createElement("button", {
			type: "button",
			onClick: () => {
				writeStore(TOKEN_KEY, "");
				setValue("");
				setStatus("Token removed.");
				issueCache.clear();
				bump();
			}
		}, "Remove") : null, /* @__PURE__ */ React.createElement("span", { style: {
			fontSize: 12,
			color: subtle
		} }, status)));
	}
	ctx.settingsCards.register({
		id: "atoll",
		title: "Atoll",
		personal: true,
		component: () => /* @__PURE__ */ React.createElement("section", { style: { padding: "var(--space-6, 16px)" } }, /* @__PURE__ */ React.createElement("h2", { style: { marginTop: 0 } }, "Atoll"), /* @__PURE__ */ React.createElement("p", { style: {
			fontSize: 13,
			color: subtle
		} }, "Shows Atoll task chips, link cards and a board page. The token is stored on this device only."), /* @__PURE__ */ React.createElement(TokenForm, null))
	});
	function BoardPage() {
		useVersion();
		const hasToken = Boolean(readStore(TOKEN_KEY));
		const [projectSlug, setProjectSlug] = useState(readStore(PROJECT_KEY));
		const [board, setBoard] = useState(null);
		const [error, setError] = useState("");
		const [loading, setLoading] = useState(false);
		const [filter, setFilter] = useState("");
		const [showDone, setShowDone] = useState(false);
		const [search, setSearch] = useState("");
		const [results, setResults] = useState(null);
		const [tick, setTick] = useState(0);
		const slug = projectSlug || projects[0]?.slug || "";
		useEffect(() => {
			if (!hasToken || !slug) return;
			let live = true;
			setLoading(true);
			setError("");
			api(`/v1/projects/${encodeURIComponent(slug)}/board`).then((b) => {
				if (live) {
					setBoard(b);
					setLoading(false);
				}
			}, (e) => {
				if (live) {
					setError(e.message);
					setLoading(false);
				}
			});
			const t = setInterval(() => setTick((n) => n + 1), 6e4);
			return () => {
				live = false;
				clearInterval(t);
			};
		}, [
			slug,
			hasToken,
			tick
		]);
		useEffect(() => {
			const q = search.trim();
			if (q.length < 2) {
				setResults(null);
				return;
			}
			let live = true;
			const t = setTimeout(() => {
				api(`/v1/search?q=${encodeURIComponent(q)}`).then((r) => {
					if (live) setResults(r.issues);
				}, () => {
					if (live) setResults([]);
				});
			}, 300);
			return () => {
				live = false;
				clearTimeout(t);
			};
		}, [search]);
		const grouped = useMemo(() => {
			const map = /* @__PURE__ */ new Map();
			if (!board) return map;
			const f = filter.trim().toLowerCase();
			for (const c of board.columns) map.set(c.key, []);
			for (const i of board.issues) {
				if (f && !`${i.key} ${i.title} ${assigneeText(i)}`.toLowerCase().includes(f)) continue;
				map.get(i.status)?.push(i);
			}
			for (const list of map.values()) list.sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
			return map;
		}, [board, filter]);
		const page = {
			padding: "var(--space-6, 16px)",
			fontFamily: "var(--font-sans)",
			color: "var(--text-standard)",
			height: "100%",
			boxSizing: "border-box",
			display: "flex",
			flexDirection: "column",
			gap: 12
		};
		if (!hasToken) return /* @__PURE__ */ React.createElement("section", { style: page }, /* @__PURE__ */ React.createElement("h1", { style: { margin: 0 } }, "Atoll"), /* @__PURE__ */ React.createElement("p", { style: { color: subtle } }, "Add the Atoll access token to get started."), /* @__PURE__ */ React.createElement(TokenForm, null));
		const columns = (board?.columns || []).filter((c) => showDone || c.key !== "done");
		return /* @__PURE__ */ React.createElement("section", { style: page }, /* @__PURE__ */ React.createElement("div", { style: {
			display: "flex",
			gap: 8,
			alignItems: "center",
			flexWrap: "wrap"
		} }, /* @__PURE__ */ React.createElement("h1", { style: {
			margin: 0,
			fontSize: 20
		} }, "Atoll"), /* @__PURE__ */ React.createElement("select", {
			value: slug,
			onChange: (e) => {
				const v = e.currentTarget.value;
				writeStore(PROJECT_KEY, v);
				setProjectSlug(v);
				setBoard(null);
			},
			style: {
				padding: "4px 6px",
				border,
				borderRadius: 6,
				background: "transparent",
				color: "inherit"
			}
		}, projects.map((p) => /* @__PURE__ */ React.createElement("option", {
			key: p.slug,
			value: p.slug
		}, p.icon ? `${p.icon} ` : "", p.name, " (", p.prefix, ")"))), /* @__PURE__ */ React.createElement("input", {
			value: filter,
			onChange: (e) => setFilter(e.currentTarget.value),
			placeholder: "Filter this board",
			style: {
				padding: "4px 8px",
				border,
				borderRadius: 6,
				background: "transparent",
				color: "inherit",
				minWidth: 160
			}
		}), /* @__PURE__ */ React.createElement("input", {
			value: search,
			onChange: (e) => setSearch(e.currentTarget.value),
			placeholder: "Search all Atoll tasks",
			style: {
				padding: "4px 8px",
				border,
				borderRadius: 6,
				background: "transparent",
				color: "inherit",
				minWidth: 200
			}
		}), /* @__PURE__ */ React.createElement("label", { style: {
			fontSize: 13,
			display: "inline-flex",
			gap: 4,
			alignItems: "center"
		} }, /* @__PURE__ */ React.createElement("input", {
			type: "checkbox",
			checked: showDone,
			onChange: (e) => setShowDone(e.currentTarget.checked)
		}), " Show Done"), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			onClick: () => setTick((n) => n + 1)
		}, "Refresh"), board?.project && orgSlug ? /* @__PURE__ */ React.createElement("a", {
			href: `https://atollhq.com/${orgSlug}/projects/${board.project.slug}`,
			target: "_blank",
			rel: "noreferrer",
			style: {
				fontSize: 13,
				marginLeft: "auto"
			}
		}, "Open in Atoll ↗") : null), metaError ? /* @__PURE__ */ React.createElement("div", { style: {
			color: "var(--text-danger, #dc2626)",
			fontSize: 13
		} }, metaError) : null, error ? /* @__PURE__ */ React.createElement("div", { style: {
			color: "var(--text-danger, #dc2626)",
			fontSize: 13
		} }, error) : null, results ? /* @__PURE__ */ React.createElement("div", { style: {
			display: "grid",
			gap: 8,
			maxWidth: 640
		} }, /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 13,
			color: subtle
		} }, results.length ? `${results.length} results` : "No results"), results.map((i) => /* @__PURE__ */ React.createElement(IssueCard, {
			key: i.id,
			issue: i
		}))) : /* @__PURE__ */ React.createElement("div", { style: {
			display: "flex",
			gap: 12,
			overflowX: "auto",
			flex: 1,
			minHeight: 0,
			alignItems: "flex-start"
		} }, loading && !board ? /* @__PURE__ */ React.createElement("div", { style: { color: subtle } }, "Loading board…") : null, columns.map((c) => {
			const list = grouped.get(c.key) || [];
			return /* @__PURE__ */ React.createElement("div", {
				key: c.key,
				style: {
					width: 280,
					flex: "none",
					display: "flex",
					flexDirection: "column",
					gap: 8,
					maxHeight: "100%",
					overflowY: "auto"
				}
			}, /* @__PURE__ */ React.createElement("div", { style: {
				display: "flex",
				alignItems: "center",
				gap: 6,
				fontSize: 13,
				fontWeight: 600,
				position: "sticky",
				top: 0,
				padding: "4px 0",
				background: "var(--surface-standard, transparent)"
			} }, /* @__PURE__ */ React.createElement(Dot, { color: c.color }), " ", c.label, /* @__PURE__ */ React.createElement("span", { style: {
				color: subtle,
				fontWeight: 400
			} }, list.length, c.total && c.total > list.length && !filter ? ` of ${c.total}` : "")), list.map((i) => /* @__PURE__ */ React.createElement(IssueCard, {
				key: i.id,
				issue: i,
				compact: true
			})));
		})), board?.truncated && !results ? /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 12,
			color: subtle
		} }, "Busy columns show the 50 most recent tasks.") : null);
	}
	const ICON = "data:image/svg+xml;utf8," + encodeURIComponent("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#7C83F7\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"3\" y=\"4\" width=\"5\" height=\"16\" rx=\"1.5\"/><rect x=\"10\" y=\"4\" width=\"5\" height=\"10\" rx=\"1.5\"/><rect x=\"17\" y=\"4\" width=\"4\" height=\"6\" rx=\"1.5\"/></svg>");
	ctx.pages.register({
		id: "board",
		title: "Atoll",
		primary: true,
		layout: "workspace",
		icon: ICON,
		component: BoardPage
	});
}
export { apply, inject };
