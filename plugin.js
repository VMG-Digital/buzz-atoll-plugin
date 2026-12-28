// src/schnorr.ts
var P = 2n ** 256n - 2n ** 32n - 977n;
var N = 115792089237316195423570985008687907852837564279074904382605163141518161494337n;
var G = [55066263022277343669578718895168534326250603453777594175500187360389116729240n, 32670510020758816978083085130507043184471273380659243275938904335757337482424n];
var mod = (a, m = P) => (a % m + m) % m;
function pow(b, e, m = P) {
	let r = 1n;
	b = mod(b, m);
	while (e > 0n) {
		if (e & 1n) r = r * b % m;
		b = b * b % m;
		e >>= 1n;
	}
	return r;
}
var inv = (a) => pow(a, P - 2n);
function jdbl(p) {
	if (!p) return null;
	const [X, Y, Z] = p;
	if (Y === 0n) return null;
	const YY = Y * Y % P, S = 4n * X * YY % P, M = 3n * X * X % P;
	const X3 = mod(M * M - 2n * S);
	return [
		X3,
		mod(M * (S - X3) - 8n * YY * YY),
		2n * Y * Z % P
	];
}
function jadd(p, q) {
	if (!p) return q;
	if (!q) return p;
	const [X1, Y1, Z1] = p, [X2, Y2, Z2] = q;
	const Z1Z1 = Z1 * Z1 % P, Z2Z2 = Z2 * Z2 % P;
	const U1 = X1 * Z2Z2 % P, U2 = X2 * Z1Z1 % P, S1 = Y1 * Z2 % P * Z2Z2 % P, S2 = Y2 * Z1 % P * Z1Z1 % P;
	if (U1 === U2) return S1 === S2 ? jdbl(p) : null;
	const H = mod(U2 - U1), R = mod(S2 - S1), HH = H * H % P, HHH = H * HH % P, V = U1 * HH % P;
	const X3 = mod(R * R - HHH - 2n * V);
	return [
		X3,
		mod(R * (V - X3) - S1 * HHH),
		Z1 * Z2 % P * H % P
	];
}
function toAffine(p) {
	if (!p) return null;
	const zi = inv(p[2]), zi2 = zi * zi % P;
	return [p[0] * zi2 % P, p[1] * zi2 % P * zi % P];
}
function mul(k, p) {
	let r = null, a = p && [
		p[0],
		p[1],
		1n
	];
	while (k > 0n) {
		if (k & 1n) r = jadd(r, a);
		a = jdbl(a);
		k >>= 1n;
	}
	return toAffine(r);
}
function toHex(b) {
	return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}
function fromHex(h) {
	const out = new Uint8Array(h.length / 2);
	for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
	return out;
}
var int = (b) => BigInt("0x" + toHex(b));
var bytes32 = (n) => fromHex(n.toString(16).padStart(64, "0"));
function concat(...parts) {
	const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}
async function sha256(data) {
	return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
}
async function tagged(tag, ...parts) {
	const th = await sha256(new TextEncoder().encode(tag));
	return sha256(concat(th, th, ...parts));
}
function generateKey() {
	for (;;) {
		const d = int(crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(32)));
		if (d === 0n || d >= N) continue;
		return {
			secret: d,
			pubkey: toHex(bytes32(mul(d, G)[0]))
		};
	}
}
async function sign(key, msg) {
	const Pt = mul(key.secret, G);
	const d = Pt[1] % 2n === 0n ? key.secret : N - key.secret;
	const px = bytes32(Pt[0]);
	const k0 = mod(int(await tagged("BIP0340/nonce", bytes32(d ^ int(await tagged("BIP0340/aux", crypto.getRandomValues(/* @__PURE__ */ new Uint8Array(32))))), px, msg)), N);
	if (k0 === 0n) throw new Error("bad nonce");
	const R = mul(k0, G);
	const k = R[1] % 2n === 0n ? k0 : N - k0;
	const rx = bytes32(R[0]);
	return toHex(concat(rx, bytes32(mod(k + mod(int(await tagged("BIP0340/challenge", rx, px, msg)), N) * d, N))));
}
// src/index.tsx
var inject = [
	"react",
	"pages",
	"conversation",
	"settingsCards",
	"host",
	"panels"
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
	let session = null;
	let sessionPending = null;
	let authState = "unknown";
	let authMessage = "";
	let loginError = null;
	let nextLoginAt = 0;
	let loginDelayMs = 5e3;
	const CHALLENGE_DOMAIN = "vmg-atoll-proxy/session/v1";
	async function post(path, body) {
		const res = await ctx.host.request({
			url: PROXY + path,
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json"
			},
			body: body === void 0 ? void 0 : JSON.stringify(body),
			timeoutMs: 2e4
		});
		let data = null;
		try {
			data = JSON.parse(res.body);
		} catch {}
		return {
			status: res.status,
			data
		};
	}
	async function login() {
		const prepare = ctx.host.prepareRemoteAgentAuthorization;
		if (typeof prepare !== "function") throw new ApiError(0, "This Buzz app cannot sign in plugins yet. Update Buzz, or use a token.");
		const key = generateKey();
		const authTag = await prepare.call(ctx.host, key.pubkey);
		const ch = await post("/v1/auth/challenge");
		if (ch.status !== 200 || typeof ch.data?.challenge !== "string" || !/^[0-9a-f]{64}$/.test(ch.data.challenge) || ch.data.domain !== CHALLENGE_DOMAIN) throw new ApiError(ch.status, "Atoll sign-in is unavailable right now");
		const signature = await sign(key, await sha256(new TextEncoder().encode(`${CHALLENGE_DOMAIN}:${ch.data.challenge}:${key.pubkey}`)));
		const out = await post("/v1/auth/session", {
			agentPubkey: key.pubkey,
			authTag,
			challenge: ch.data.challenge,
			signature
		});
		if (out.status === 403) throw new ApiError(403, out.data?.error === "not a member of this Buzz community" ? "Your Buzz account is not a member of the VMG community" : "Atoll sign-in was refused");
		if (out.status !== 200 || !out.data?.token) throw new ApiError(out.status, "Atoll sign-in failed");
		session = {
			token: out.data.token,
			exp: Date.parse(out.data.expiresAt) || Date.now() + 36e5
		};
		return session.token;
	}
	async function sessionToken() {
		if (session && session.exp - Date.now() > 6e4) return session.token;
		if (loginError && (authState === "denied" || Date.now() < nextLoginAt)) throw loginError;
		if (!sessionPending) {
			const wasOk = authState === "ok";
			sessionPending = login().then((t) => {
				authState = "ok";
				authMessage = "";
				loginError = null;
				loginDelayMs = 5e3;
				if (!wasOk) bump();
				return t;
			}, (err) => {
				const e = err instanceof ApiError ? err : new ApiError(0, "Atoll sign-in failed");
				const changed = authState !== (e.status === 403 ? "denied" : "error");
				authState = e.status === 403 ? "denied" : "error";
				authMessage = e.message || "Atoll sign-in failed";
				loginError = e;
				nextLoginAt = Date.now() + loginDelayMs;
				loginDelayMs = Math.min(loginDelayMs * 2, 3e5);
				if (changed) bump();
				throw e;
			}).finally(() => {
				sessionPending = null;
			});
		}
		return sessionPending;
	}
	async function api(path, retried = false) {
		const manual = readStore(TOKEN_KEY);
		const token = manual || await sessionToken();
		const res = await ctx.host.request({
			url: PROXY + path,
			method: "GET",
			headers: {
				Authorization: `Bearer ${token}`,
				Accept: "application/json"
			},
			timeoutMs: 2e4
		});
		if (res.status === 401 && !manual && !retried) {
			if (session?.token === token) session = null;
			return api(path, true);
		}
		if (res.status === 401) throw new ApiError(401, manual ? "The Atoll token is not valid" : "Atoll sign-in expired");
		if (res.status === 404) throw new ApiError(404, "Not found");
		if (res.status >= 400) throw new ApiError(res.status, `Atoll proxy error ${res.status}`);
		try {
			return JSON.parse(res.body);
		} catch {
			throw new ApiError(502, "Atoll proxy sent a bad response");
		}
	}
	async function apiPatch(path, body, retried = false) {
		const token = await sessionToken();
		const res = await ctx.host.request({
			url: PROXY + path,
			method: "PATCH",
			headers: {
				Authorization: `Bearer ${token}`,
				"Content-Type": "application/json",
				Accept: "application/json"
			},
			body: JSON.stringify(body),
			timeoutMs: 2e4
		});
		if (res.status === 401 && !retried) {
			if (session?.token === token) session = null;
			return apiPatch(path, body, true);
		}
		let data = null;
		try {
			data = JSON.parse(res.body);
		} catch {}
		if (res.status >= 400) throw new ApiError(res.status, data?.error || `Atoll proxy error ${res.status}`);
		return data;
	}
	let membersPromise = null;
	function getMembers() {
		if (!membersPromise) membersPromise = api("/v1/members").then((r) => r.members, (e) => {
			membersPromise = null;
			throw e;
		});
		return membersPromise;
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
	loadMeta();
	const ready = () => Boolean(readStore(TOKEN_KEY)) || authState === "ok";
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
		0: "Urgent",
		1: "High",
		2: "Medium",
		3: "Low"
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
		} }, /* @__PURE__ */ React.createElement("span", null, assigneeText(issue)), issue.priority != null && issue.priority < 3 ? /* @__PURE__ */ React.createElement("span", null, PRIORITY[issue.priority] || `P${issue.priority}`) : null, issue.dueDate ? /* @__PURE__ */ React.createElement("span", null, "Due ", issue.dueDate) : null, issue.archived ? /* @__PURE__ */ React.createElement("span", null, "Archived") : null));
	}
	function NeedsToken({ inline }) {
		if (inline) return null;
		if (authState === "unknown") return /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 13,
			color: subtle
		} }, "Signing in to Atoll…");
		return /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 13,
			color: subtle
		} }, "Atoll: ", authMessage || metaError || "not connected", ". See Settings → Atoll.");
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
			if (!ready()) return [];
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
		if (!ready()) return /* @__PURE__ */ React.createElement(NeedsToken, null);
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
	function fmtDate(iso) {
		if (!iso) return "—";
		const d = new Date(iso);
		return isNaN(d.getTime()) ? iso : d.toLocaleDateString(void 0, {
			year: "numeric",
			month: "short",
			day: "numeric"
		});
	}
	function fmtDateTime(iso) {
		const d = new Date(iso);
		return isNaN(d.getTime()) ? iso : d.toLocaleString(void 0, {
			month: "short",
			day: "numeric",
			hour: "2-digit",
			minute: "2-digit"
		});
	}
	function Field({ label, children }) {
		return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 12,
			color: subtle,
			paddingTop: 2
		} }, label), /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 13,
			minWidth: 0,
			overflowWrap: "anywhere"
		} }, children));
	}
	function TaskPanel({ target }) {
		useVersion();
		const number = Number(LINK_RE.exec(target)?.[1] || 0);
		const [detail, setDetail] = useState(null);
		const [error, setError] = useState("");
		const [tick, setTick] = useState(0);
		const [showAllText, setShowAllText] = useState(false);
		const [members, setMembers] = useState([]);
		const [saving, setSaving] = useState("");
		const [saveMsg, setSaveMsg] = useState("");
		useEffect(() => {
			getMembers().then(setMembers, () => {});
		}, []);
		useEffect(() => {
			if (!number) return;
			let live = true;
			setError("");
			api(`/v1/issues/${number}/detail`).then((d) => {
				if (live) setDetail(d);
			}, (err) => {
				if (live) setError(err.message);
			});
			return () => {
				live = false;
			};
		}, [
			number,
			tick,
			authState
		]);
		const page = {
			padding: "var(--space-5, 14px)",
			fontFamily: "var(--font-sans)",
			color: "var(--text-standard)",
			display: "flex",
			flexDirection: "column",
			gap: 12,
			boxSizing: "border-box",
			height: "100%",
			overflowY: "auto"
		};
		if (!number) return /* @__PURE__ */ React.createElement("section", { style: page }, "Not an Atoll task link.");
		if (error && !detail) return /* @__PURE__ */ React.createElement("section", { style: page }, /* @__PURE__ */ React.createElement("div", { style: { color: subtle } }, "Atoll: ", error), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			onClick: () => setTick(tick + 1)
		}, "Try again"));
		if (!detail) return /* @__PURE__ */ React.createElement("section", { style: page }, /* @__PURE__ */ React.createElement("div", { style: { color: subtle } }, "Loading Atoll task #", number, "…"));
		const { issue } = detail;
		const canEdit = authState === "ok";
		const assigneeIds = issue.assignees.map((a) => a.id).filter((id) => !!id);
		async function save(field, body) {
			setSaving(field);
			setSaveMsg("");
			try {
				const r = await apiPatch(`/v1/issues/${number}`, body);
				issueCache.delete(number);
				setSaveMsg(r.changed ? r.commented === false ? "Saved (could not add the history comment)." : "Saved." : "");
				setTick((t) => t + 1);
				bump();
			} catch (err) {
				setSaveMsg(`Not saved: ${err.message}`);
			} finally {
				setSaving("");
			}
		}
		const control = {
			padding: "3px 6px",
			border,
			borderRadius: 6,
			background: "transparent",
			color: "inherit",
			fontSize: 13,
			maxWidth: "100%"
		};
		const statusOptions = detail.columns.length ? detail.columns : [{
			key: issue.status,
			label: issue.statusLabel,
			color: issue.statusColor
		}];
		const longText = detail.description.length > 700 && !showAllText;
		return /* @__PURE__ */ React.createElement("section", { style: page }, /* @__PURE__ */ React.createElement("div", { style: {
			display: "flex",
			alignItems: "center",
			gap: 8,
			fontSize: 12,
			color: subtle
		} }, /* @__PURE__ */ React.createElement("span", { style: { fontWeight: 600 } }, issue.key), issue.project ? /* @__PURE__ */ React.createElement("span", null, "· ", issue.project.name) : null, /* @__PURE__ */ React.createElement("span", { style: {
			marginLeft: "auto",
			display: "flex",
			gap: 6
		} }, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			onClick: () => setTick(tick + 1),
			title: "Refresh"
		}, "Refresh"), issue.url ? /* @__PURE__ */ React.createElement("a", {
			href: issue.url,
			target: "_blank",
			rel: "noreferrer",
			style: { color: "inherit" }
		}, "Open in Atoll ↗") : null)), /* @__PURE__ */ React.createElement("h2", { style: {
			margin: 0,
			fontSize: 18,
			lineHeight: 1.3
		} }, issue.title), /* @__PURE__ */ React.createElement("div", { style: {
			display: "grid",
			gridTemplateColumns: "max-content 1fr",
			gap: "6px 14px",
			alignItems: "start",
			border,
			borderRadius: 8,
			background: surface,
			padding: "10px 12px"
		} }, /* @__PURE__ */ React.createElement(Field, { label: "Status" }, /* @__PURE__ */ React.createElement("span", { style: {
			display: "inline-flex",
			alignItems: "center",
			gap: 6
		} }, /* @__PURE__ */ React.createElement(Dot, { color: issue.statusColor }), canEdit ? /* @__PURE__ */ React.createElement("select", {
			value: issue.status,
			disabled: !!saving,
			onChange: (e) => void save("status", { status: e.currentTarget.value }),
			style: control
		}, statusOptions.map((c) => /* @__PURE__ */ React.createElement("option", {
			key: c.key,
			value: c.key
		}, c.label))) : issue.statusLabel)), /* @__PURE__ */ React.createElement(Field, { label: "Assignee" }, canEdit && members.length ? /* @__PURE__ */ React.createElement("span", { style: {
			display: "flex",
			flexWrap: "wrap",
			gap: 4,
			alignItems: "center"
		} }, assigneeIds.map((id) => {
			const m = { name: issue.assignees.find((a) => a.id === id)?.name || members.find((x) => x.id === id)?.name || "Someone" };
			return /* @__PURE__ */ React.createElement("span", {
				key: id,
				style: {
					display: "inline-flex",
					alignItems: "center",
					gap: 4,
					border,
					borderRadius: 999,
					padding: "0 4px 0 8px"
				}
			}, m.name, /* @__PURE__ */ React.createElement("button", {
				type: "button",
				title: `Remove ${m.name}`,
				disabled: !!saving,
				onClick: () => void save("assignee", { assigneeIds: assigneeIds.filter((x) => x !== id) }),
				style: {
					border: "none",
					background: "transparent",
					color: "inherit",
					cursor: "pointer",
					padding: "0 2px"
				}
			}, "×"));
		}), /* @__PURE__ */ React.createElement("select", {
			value: "",
			disabled: !!saving,
			onChange: (e) => {
				const v = e.currentTarget.value;
				if (v) save("assignee", { assigneeIds: [...assigneeIds, v] });
			},
			style: control
		}, /* @__PURE__ */ React.createElement("option", { value: "" }, assigneeIds.length ? "+ Add" : "Unassigned — assign…"), members.filter((m) => !assigneeIds.includes(m.id)).map((m) => /* @__PURE__ */ React.createElement("option", {
			key: m.id,
			value: m.id
		}, m.name, m.type === "agent" ? " (agent)" : "")))) : assigneeText(issue)), /* @__PURE__ */ React.createElement(Field, { label: "Priority" }, canEdit ? /* @__PURE__ */ React.createElement("select", {
			value: String(issue.priority ?? 3),
			disabled: !!saving,
			onChange: (e) => void save("priority", { priority: Number(e.currentTarget.value) }),
			style: control
		}, [
			0,
			1,
			2,
			3
		].map((p) => /* @__PURE__ */ React.createElement("option", {
			key: p,
			value: String(p)
		}, PRIORITY[p]))) : issue.priority != null ? PRIORITY[issue.priority] || `P${issue.priority}` : "—"), /* @__PURE__ */ React.createElement(Field, { label: "Due" }, canEdit ? /* @__PURE__ */ React.createElement("span", { style: {
			display: "inline-flex",
			gap: 6,
			alignItems: "center"
		} }, /* @__PURE__ */ React.createElement("input", {
			type: "date",
			value: issue.dueDate ? String(issue.dueDate).slice(0, 10) : "",
			disabled: !!saving,
			onChange: (e) => {
				const v = e.currentTarget.value;
				if (v) save("due", { dueDate: v });
			},
			style: control
		}), issue.dueDate ? /* @__PURE__ */ React.createElement("button", {
			type: "button",
			disabled: !!saving,
			onClick: () => void save("due", { dueDate: null }),
			style: { fontSize: 12 }
		}, "Clear") : null) : issue.dueDate ? fmtDate(issue.dueDate) : "—"), detail.labels.length ? /* @__PURE__ */ React.createElement(Field, { label: "Labels" }, detail.labels.join(", ")) : null, detail.subtasks.total ? /* @__PURE__ */ React.createElement(Field, { label: "Subtasks" }, detail.subtasks.done, " of ", detail.subtasks.total, " done") : null, /* @__PURE__ */ React.createElement(Field, { label: "Created" }, fmtDate(detail.createdAt), detail.creator ? ` by ${detail.creator.name}` : ""), /* @__PURE__ */ React.createElement(Field, { label: "Updated" }, fmtDate(issue.updatedAt)), issue.archived ? /* @__PURE__ */ React.createElement(Field, { label: "Archived" }, "Yes") : null), saving || saveMsg ? /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 12,
			color: subtle,
			marginTop: -6
		} }, saving ? "Saving…" : saveMsg) : null, canEdit ? /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 11,
			color: subtle,
			marginTop: -6
		} }, "Changes are saved to Atoll right away, with a comment that names you.") : null, detail.description ? /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 12,
			color: subtle,
			marginBottom: 4
		} }, "Description"), /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 13,
			lineHeight: 1.5,
			whiteSpace: "pre-wrap",
			overflowWrap: "anywhere"
		} }, longText ? detail.description.slice(0, 700) + "…" : detail.description), detail.description.length > 700 ? /* @__PURE__ */ React.createElement("button", {
			type: "button",
			onClick: () => setShowAllText(!showAllText),
			style: {
				marginTop: 4,
				fontSize: 12
			}
		}, showAllText ? "Show less" : "Show more") : null) : null, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 12,
			color: subtle,
			marginBottom: 6
		} }, "Comments (", detail.commentCount, ")", detail.commentCount > detail.comments.length ? ` · latest ${detail.comments.length}` : ""), detail.comments.length ? detail.comments.map((c) => /* @__PURE__ */ React.createElement("div", {
			key: c.id,
			style: {
				borderTop: border,
				padding: "8px 0"
			}
		}, /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 12,
			color: subtle,
			marginBottom: 2
		} }, /* @__PURE__ */ React.createElement("span", { style: {
			fontWeight: 600,
			color: "var(--text-standard, inherit)"
		} }, c.author), c.authorType === "agent" ? " · agent" : "", " · ", fmtDateTime(c.createdAt)), /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 13,
			lineHeight: 1.45,
			whiteSpace: "pre-wrap",
			overflowWrap: "anywhere"
		} }, c.body))) : /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 13,
			color: subtle
		} }, "No comments.")));
	}
	ctx.panels.register({
		id: "atoll-task",
		title: "Atoll task",
		matches: (url) => ready() && LINK_RE.test(url),
		deferUntilShown: true,
		component: TaskPanel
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
		async function retry() {
			session = null;
			issueCache.clear();
			loginError = null;
			nextLoginAt = 0;
			loginDelayMs = 5e3;
			setStatus("Signing in…");
			await loadMeta();
			setStatus("");
		}
		const manual = Boolean(readStore(TOKEN_KEY));
		const signIn = manual ? "Using a manual token." : authState === "ok" ? `Signed in with your Buzz account. ${projects.length} projects visible.` : authState === "unknown" ? "Signing in with your Buzz account…" : `Not connected: ${authMessage || metaError}`;
		return /* @__PURE__ */ React.createElement("div", { style: {
			display: "grid",
			gap: 8,
			maxWidth: 520,
			fontFamily: "var(--font-sans)"
		} }, /* @__PURE__ */ React.createElement("div", { style: {
			display: "flex",
			gap: 8,
			alignItems: "center",
			fontSize: 13
		} }, /* @__PURE__ */ React.createElement("span", null, signIn), !manual && authState !== "ok" && authState !== "unknown" ? /* @__PURE__ */ React.createElement("button", {
			type: "button",
			onClick: () => void retry()
		}, "Try again") : null), /* @__PURE__ */ React.createElement("details", null, /* @__PURE__ */ React.createElement("summary", { style: {
			fontSize: 12,
			color: subtle,
			cursor: "pointer"
		} }, "Advanced: use an access token instead"), /* @__PURE__ */ React.createElement("label", { style: { fontSize: 13 } }, "Atoll access token (only if your admin gave you one)", /* @__PURE__ */ React.createElement("input", {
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
		} }, status))));
	}
	ctx.settingsCards.register({
		id: "atoll",
		title: "Atoll",
		personal: true,
		component: () => /* @__PURE__ */ React.createElement("section", { style: { padding: "var(--space-6, 16px)" } }, /* @__PURE__ */ React.createElement("h2", { style: { marginTop: 0 } }, "Atoll"), /* @__PURE__ */ React.createElement("p", { style: {
			fontSize: 13,
			color: subtle
		} }, "Shows Atoll task chips, link cards and a board page. You are signed in automatically with your Buzz account."), /* @__PURE__ */ React.createElement(TokenForm, null))
	});
	function BoardPage() {
		useVersion();
		const hasToken = ready();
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
		if (!hasToken) return /* @__PURE__ */ React.createElement("section", { style: page }, /* @__PURE__ */ React.createElement("h1", { style: { margin: 0 } }, "Atoll"), /* @__PURE__ */ React.createElement("p", { style: { color: subtle } }, "Connecting to Atoll with your Buzz account."), /* @__PURE__ */ React.createElement(TokenForm, null));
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
