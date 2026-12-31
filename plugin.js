// src/me/host.ts
/** The credential slot of manifest.json. Buzz adds the code to requests that name it. */
var SLOT = "atoll-access";
/** Null when this Buzz cannot take a code: an older version, the web or a phone. */
function connectionFrom(React, host) {
	const secrets = () => host.secrets;
	const button = (label, onResult) => secrets().entryButton(SLOT, {
		label,
		onResult: (result) => onResult(result.outcome)
	});
	try {
		if (typeof host.secrets?.entryButton !== "function" || typeof host.secrets.clear !== "function") return null;
		button("Enter code", () => {});
	} catch {
		return null;
	}
	return {
		status: () => secrets().status(SLOT),
		EntryButton: ({ label, onResult }) => React.createElement(React.Fragment, null, button(label, onResult)),
		clear: () => secrets().clear(SLOT),
		openSettings: () => {
			try {
				secrets().openSettings(SLOT).catch(() => {});
			} catch {}
		}
	};
}
// src/me/types.ts
var ClientError = class extends Error {
	kind;
	/** Set for "limited". */
	retryAt;
	/** Set for "answered" when the code may read it. */
	answer;
	constructor(kind, more = {}) {
		super(`Atoll request failed: ${kind}`);
		this.name = "ClientError";
		this.kind = kind;
		this.retryAt = more.retryAt;
		this.answer = more.answer;
	}
};
// src/me/atoll.ts
var BASE = "https://atollhq.com/api/chat/v1";
var MAX_PAGES = 5;
var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var TASK_REF = /^(?:[A-Z][A-Z0-9]*-\d{1,7}|\d{1,7})$/;
var COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
var WrongShape = class extends Error {};
function wrong() {
	throw new WrongShape();
}
var record = (value) => value !== null && typeof value === "object" && !Array.isArray(value) ? value : wrong();
var str = (value) => typeof value === "string" ? value : wrong();
var bool = (value) => typeof value === "boolean" ? value : wrong();
var int = (value) => Number.isInteger(value) && value >= 0 ? value : wrong();
var optional = (parse) => (value) => value === null || value === void 0 ? null : parse(value);
/** For a key that Atoll always sends: null is a value, a missing key is not. */
var nullable = (parse) => (value) => value === null ? null : parse(value);
var list = (parse) => (value) => Array.isArray(value) ? value.map(parse) : wrong();
/** It goes into a style, where anything else (a url(...)) could load a remote address. */
var color = (value) => typeof value === "string" && COLOR.test(value) ? value : null;
var actorType = (value) => {
	const type = str(value);
	return type === "agent" || type === "integration" ? type : "human";
};
var name = optional(str);
var actor = (value) => {
	const v = record(value);
	return {
		name: name(v.name),
		type: actorType(v.type)
	};
};
var person = (value) => ({
	id: str(record(value).id),
	...actor(value)
});
var projectRef = (value) => {
	const v = record(value);
	return {
		id: str(v.id),
		name: str(v.name),
		slug: str(v.slug)
	};
};
var project = (value) => {
	const v = record(value);
	return {
		...projectRef(v),
		keyPrefix: str(v.keyPrefix),
		url: str(v.url)
	};
};
var boardProject = (value) => ({
	...project(value),
	archived: bool(record(value).archived)
});
var status = (value) => {
	const v = record(value);
	return {
		key: str(v.key),
		label: str(v.label),
		color: color(v.color),
		stage: str(v.stage)
	};
};
var priorityValue = (value) => value === 0 || value === 1 || value === 2 || value === 3 ? value : wrong();
var priority = optional(priorityValue);
var task = (value) => {
	const v = record(value);
	return {
		id: str(v.id),
		number: int(v.number),
		key: str(v.key),
		title: str(v.title),
		url: str(v.url),
		project: optional(projectRef)(v.project),
		status: str(v.status),
		statusLabel: str(v.statusLabel),
		statusColor: color(v.statusColor),
		priority: priority(v.priority),
		dueDate: optional(str)(v.dueDate),
		assignees: list(person)(v.assignees),
		assigneeCount: int(v.assigneeCount),
		canEdit: bool(v.canEdit),
		archived: bool(v.archived),
		updatedAt: str(v.updatedAt),
		version: str(v.version)
	};
};
var taskDetail = (value) => {
	const v = record(value);
	const subIssues = record(v.subIssues);
	return {
		task: task(v),
		description: optional(str)(v.description) ?? "",
		descriptionTruncated: bool(v.descriptionTruncated),
		labels: list(str)(v.labels),
		subtasks: {
			total: int(subIssues.total),
			done: int(subIssues.done)
		},
		comments: list((raw) => {
			const c = record(raw);
			return {
				id: str(c.id),
				author: c.author === null ? null : name(record(c.author).name),
				createdAt: str(c.createdAt),
				body: str(c.body),
				bodyTruncated: bool(c.bodyTruncated)
			};
		})(v.comments),
		commentCount: int(v.commentCount),
		statuses: [],
		members: []
	};
};
var decision = (value) => {
	const v = record(value);
	const about = record(v.task);
	const type = str(v.type);
	return {
		id: str(v.id),
		revisionId: str(v.revisionId),
		type: type === "normal" || type === "multi_select" ? type : "approval",
		title: str(v.title),
		summary: optional(str)(v.summary) ?? "",
		task: {
			id: str(about.id),
			key: optional(str)(about.key),
			title: str(about.title)
		},
		project: optional(projectRef)(v.project),
		askedBy: actor(v.askedBy),
		createdAt: str(v.createdAt),
		url: str(v.url)
	};
};
var question = (value) => {
	const v = record(value);
	const type = str(v.type);
	return {
		id: str(v.id),
		type: type === "choice" || type === "yesno" || type === "text" ? type : "unsupported",
		label: str(v.label),
		help: optional(str)(v.help),
		required: bool(v.required),
		options: list((raw) => {
			const o = record(raw);
			return {
				value: str(o.value),
				label: str(o.label),
				recommended: o.recommended === true
			};
		})(v.options),
		maxLength: optional(int)(v.maxLength)
	};
};
var decisionDetail = (value) => {
	const v = record(value);
	const state = str(v.status);
	return {
		decision: decision(v),
		status: state === "open" || state === "answered" || state === "cancelled" ? state : "closed",
		canAnswer: bool(v.canAnswer),
		answeredBy: optional(actor)(v.answeredBy),
		answeredAt: optional(str)(v.answeredAt),
		body: optional(str)(v.body) ?? "",
		bodyTruncated: bool(v.bodyTruncated),
		hasPreview: bool(v.hasPreview),
		questions: list(question)(v.questions)
	};
};
var me = (value) => {
	const v = record(value);
	const member = record(v.member);
	const organization = record(v.organization);
	return {
		member: {
			id: str(member.id),
			name: name(member.name)
		},
		organization: {
			id: str(organization.id),
			name: str(organization.name),
			slug: str(organization.slug)
		},
		actions: list(str)(v.actions).filter((a) => a === "read" || a === "edit_tasks" || a === "answer_asks"),
		expiresAt: str(v.expiresAt)
	};
};
/** The task of a change reply has only these fields. Only the version is used. */
var changedTask = (value) => {
	const v = record(value);
	str(v.status);
	nullable(priorityValue)(v.priority);
	nullable(str)(v.dueDate);
	list(str)(v.assigneeIds);
	str(v.updatedAt);
	return {
		id: str(v.id),
		version: str(v.version)
	};
};
var givenAnswer = (value) => {
	const v = record(value);
	const answers = {};
	for (const [id, raw] of Object.entries(record(v.answers))) {
		const entry = record(raw);
		const comment = optional(str)(entry.comment);
		answers[id] = {
			value: optional(str)(entry.value) ?? "",
			...comment ? { comment } : {}
		};
	}
	return {
		by: actor(v.answeredBy).name,
		at: str(v.answeredAt),
		answers,
		comment: optional(str)(v.comment)
	};
};
/** The answer in the reply of a write, which is complete: the one of `already_answered` may not be. */
var storedAnswer = (v) => {
	givenAnswer(v);
	const by = record(v.answeredBy);
	nullable(str)(by.name);
	nullable(str)(v.comment);
	for (const raw of Object.values(record(v.answers))) {
		const entry = record(raw);
		if (typeof entry.value !== "string" && typeof entry.comment !== "string") wrong();
	}
};
function retryAfter(headers, now) {
	const value = Object.entries(headers).find(([key]) => key.toLowerCase() === "retry-after")?.[1]?.trim() ?? "";
	const wait = /^\d+$/.test(value) ? Number(value) * 1e3 : /^[A-Za-z]{3}/.test(value) ? Date.parse(value) - now : NaN;
	return now + Math.min(Math.max(Number.isNaN(wait) ? 6e4 : wait, 1e3), 9e5);
}
function errorOf(response, write, now) {
	let body = {};
	try {
		body = record(JSON.parse(response.body));
	} catch {}
	const code = typeof body.code === "string" ? body.code : "";
	const { status: http } = response;
	const as = (kind) => new ClientError(kind);
	if (http === 401) return as("access");
	if (http === 429) return new ClientError("limited", { retryAt: retryAfter(response.headers, now) });
	if (http === 403) {
		if (code === "action_not_allowed") return as("no_action");
		if (code === "wrong_code_owner") return as("wrong_owner");
		if (code === "cannot_edit_task" || code === "cannot_answer") return as("forbidden");
		if (code === "approval_needs_atoll" || code === "question_needs_atoll") return as("needs_atoll");
		return as("invalid");
	}
	if (http === 404) return as("not_found");
	if (http === 409) {
		if (code === "task_changed" || code === "ask_changed") return as("changed");
		if (code === "ask_closed") return as("closed");
		if (code === "open_sub_issues") return as("sub_issues");
		if (code === "change_refused") return as("refused");
		if (code === "ambiguous_task") return as("not_found");
		if (code === "already_answered") {
			let answer;
			try {
				answer = givenAnswer(body.answer);
			} catch {}
			return new ClientError("answered", { answer });
		}
		return as("invalid");
	}
	if (http === 400) return as(code === "invalid_change" || code === "invalid_answer" ? "rejected" : "invalid");
	if (http > 400 && http < 500) return as("invalid");
	if (http === 503 && code === "rate_limit_check_failed") return as("offline");
	return as(write ? "unknown" : "offline");
}
function createAtollClient(deps) {
	const now = deps.now ?? (() => Date.now());
	/** After a 429 nothing of that kind is sent until this time. */
	const blocked = {
		read: 0,
		write: 0
	};
	let background = [];
	async function call(method, path, parse, options = {}) {
		const write = method !== "GET";
		const limit = write ? "write" : "read";
		if (now() < blocked[limit]) throw new ClientError("limited", { retryAt: blocked[limit] });
		if (options.background) {
			background = background.filter((at) => now() - at < 6e4);
			if (background.length >= 60) throw new ClientError("limited", { retryAt: background[0] + 6e4 });
			background.push(now());
		}
		let response;
		try {
			response = await deps.request({
				url: `${BASE}${path}`,
				method,
				headers: options.body === void 0 ? { Accept: "application/json" } : {
					Accept: "application/json",
					"Content-Type": "application/json"
				},
				...options.body === void 0 ? {} : { body: JSON.stringify(options.body) },
				secretSlot: SLOT,
				timeoutMs: 2e4
			});
		} catch (error) {
			const unsent = error instanceof Error && error.message.endsWith("nothing was sent");
			throw new ClientError(write && !unsent ? "unknown" : "offline");
		}
		if (response.status !== 200) {
			const error = errorOf(response, write, now());
			if (error.kind === "limited") blocked[limit] = Math.max(blocked[limit], error.retryAt);
			throw error;
		}
		try {
			return parse(JSON.parse(response.body));
		} catch {
			throw new ClientError(write ? "unknown" : "offline");
		}
	}
	/** Follows nextOffset for a few pages. A list can change between two of them. */
	async function pages(path, key, limit, parse, id, options = {}, query = "", extra = () => ({})) {
		const items = /* @__PURE__ */ new Map();
		let offset = 0;
		let total = 0;
		let more = {};
		for (let page = 0; page < MAX_PAGES; page++) {
			const data = await call("GET", `${path}?${query}limit=${limit}&offset=${offset}`, (value) => {
				const v = record(value);
				return {
					items: list(parse)(v[key]),
					total: int(v.total),
					next: optional(int)(v.nextOffset),
					extra: extra(v)
				};
			}, options);
			for (const item of data.items) items.set(id(item), item);
			total = data.total;
			more = data.extra;
			if (data.next === null || data.next <= offset) break;
			offset = data.next;
		}
		return {
			...more,
			items: [...items.values()],
			total: Math.max(total, items.size)
		};
	}
	/** Only a UUID goes into a path as an id. */
	const uuid = (value) => {
		if (!UUID.test(value)) throw new ClientError("not_found");
		return value;
	};
	const taskRef = (value) => {
		if (!UUID.test(value) && !TASK_REF.test(value)) throw new ClientError("not_found");
		return encodeURIComponent(value);
	};
	const byId = (item) => item.id;
	const one = (ref, options) => call("GET", `/tasks/${taskRef(ref)}`, (value) => taskDetail(record(value).task), options);
	const statuses = async (projectId, options) => (await pages(`/projects/${uuid(projectId)}/statuses`, "statuses", 100, status, (s) => s.key, options)).items;
	return {
		me: async (options) => call("GET", "/me", me, options),
		decisions: async () => pages("/decisions", "decisions", 50, decision, byId),
		decision: async (askId) => call("GET", `/decisions/${uuid(askId)}`, (value) => {
			const detail = decisionDetail(record(value).decision);
			return detail.decision.id === askId ? detail : wrong();
		}),
		assigned: async () => pages("/tasks/assigned", "tasks", 100, task, byId),
		async task(ref) {
			const detail = await one(ref);
			if (UUID.test(ref) && detail.task.id !== ref) throw new ClientError("offline");
			const { project: inProject, canEdit } = detail.task;
			if (!inProject || !canEdit) return detail;
			const [own, members] = await Promise.all([statuses(inProject.id), pages(`/projects/${uuid(inProject.id)}/assignees`, "assignees", 100, person, byId)]);
			return {
				...detail,
				statuses: own,
				members: members.items
			};
		},
		lookup: async (ref) => (await one(ref, { background: true })).task,
		projects: async (options) => pages("/projects", "projects", 100, project, byId, options),
		board: async (projectId, closed, options) => pages(`/projects/${uuid(projectId)}/board`, "tasks", 100, task, byId, options, `closed=${closed}&`, (value) => ({ project: boardProject(record(value).project) })),
		statuses: async (projectId, options) => statuses(projectId, options),
		search: async (query) => pages("/tasks/search", "tasks", 50, task, byId, {}, `q=${encodeURIComponent(query)}&`),
		updateTask: async ({ expected, taskId, version, change, key }) => call("PATCH", `/tasks/${uuid(taskId)}`, (value) => {
			const v = record(value);
			const changed = changedTask(v.task);
			if (changed.id !== taskId) wrong();
			return {
				version: changed.version,
				repeated: bool(v.repeated)
			};
		}, { body: {
			expected,
			idempotencyKey: key,
			version,
			changes: change
		} }),
		answer: async ({ expected, askId, revisionId, answers, key }) => call("POST", `/decisions/${uuid(askId)}/answer`, (value) => {
			const v = record(value);
			const stored = record(v.answer);
			if (stored.askId !== askId || stored.revisionId !== revisionId) wrong();
			storedAnswer(stored);
			bool(v.repeated);
		}, { body: {
			expected,
			idempotencyKey: key,
			revisionId,
			answers
		} })
	};
}
// src/me/format.ts
var MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec"
];
var DAY_MS = 864e5;
var two = (n) => String(n).padStart(2, "0");
function localDay(date) {
	return `${String(date.getFullYear()).padStart(4, "0")}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
}
function parseDay(value) {
	const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
	if (!m) return null;
	const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
	return localDay(date) === `${m[1]}-${m[2]}-${m[3]}` ? date : null;
}
/** A whole YYYY-MM-DD. A half-typed year such as 0202 is not one. */
function completeDate(value) {
	return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number(value.slice(0, 4)) >= 1900 && parseDay(value) !== null;
}
/** "26 Dec", with the year only when the date is far from today. */
function shortDate(value, now) {
	const date = parseDay(value);
	if (!date) return value;
	const far = Math.abs(date.getTime() - now) > 300 * DAY_MS;
	return `${date.getDate()} ${MONTHS[date.getMonth()]}${far ? ` ${date.getFullYear()}` : ""}`;
}
function clock(value) {
	const date = new Date(value);
	return isNaN(date.getTime()) ? String(value) : `${two(date.getHours())}:${two(date.getMinutes())}`;
}
/** "10:42", or "26 Dec, 10:42" for another day. */
function listTime(at, now) {
	const day = localDay(new Date(at));
	return day === localDay(new Date(now)) ? clock(at) : `${shortDate(day, now)}, ${clock(at)}`;
}
function dateTime(value, now) {
	const date = new Date(value);
	return isNaN(date.getTime()) ? value : `${shortDate(localDay(date), now)}, ${clock(value)}`;
}
/** "in 1 second", "in 20 seconds", and above 90 seconds "in 3 minutes". */
function waitText(ms) {
	const seconds = Math.max(1, Math.ceil(ms / 1e3));
	if (seconds > 90) return `in ${Math.ceil(seconds / 60)} minutes`;
	return seconds === 1 ? "in 1 second" : `in ${seconds} seconds`;
}
function longDate(value) {
	const date = new Date(value);
	return isNaN(date.getTime()) ? value : `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}
function ago(value, now) {
	const then = new Date(value);
	if (isNaN(then.getTime())) return "";
	const minutes = Math.floor((now - then.getTime()) / 6e4);
	if (minutes < 1) return "Just now";
	if (minutes < 60) return `${minutes} min ago`;
	const today = parseDay(localDay(new Date(now)));
	const days = Math.round((today.getTime() - parseDay(localDay(then)).getTime()) / DAY_MS);
	if (days <= 0) {
		const hours = Math.floor(minutes / 60);
		return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
	}
	return days === 1 ? "Yesterday" : `${days} days ago`;
}
/** Late; today to today+7; later or no date. Nearest due date first. */
function groupAssigned(tasks, now) {
	const date = new Date(now);
	const today = localDay(date);
	const limit = localDay(new Date(date.getFullYear(), date.getMonth(), date.getDate() + 7));
	const due = (task) => task.dueDate ? task.dueDate.slice(0, 10) : "";
	const sorted = [...tasks].sort((a, b) => (due(a) || "9999-99-99").localeCompare(due(b) || "9999-99-99"));
	const groups = {
		late: [],
		week: [],
		later: []
	};
	for (const task of sorted) {
		const day = due(task);
		if (day && day < today) groups.late.push(task);
		else if (day && day <= limit) groups.week.push(task);
		else groups.later.push(task);
	}
	return groups;
}
// src/me/session.ts
/** A repeat key works for 24 hours. Older than this, a request is never sent again. */
var KEY_LIFE = 828e5;
var CHIP_LIFE = 6e4;
var CHIP_LIMIT = 500;
/** While connected and on screen, whose code Buzz has is asked this often. */
var CHECK_EVERY = 6e4;
/** Not by the timer when /me answered this short a time ago. */
var CHECK_FRESH = 3e4;
var LOOKUPS_AT_ONCE = 4;
var emptyList = () => ({
	items: null,
	total: 0,
	loadedAt: null,
	loading: false,
	failed: false
});
var emptyTask = {
	detail: null,
	loading: false,
	error: null,
	readOnly: false,
	saves: {}
};
var emptyDecision = {
	detail: null,
	loading: false,
	error: null,
	picks: {},
	texts: {},
	send: null,
	notice: null
};
var emptyBoard = {
	projectId: null,
	closed: false,
	filter: "",
	query: "",
	project: null,
	statuses: [],
	items: null,
	total: 0,
	loading: false,
	failed: false
};
var emptyData = () => ({
	me: null,
	retryAt: null,
	decisions: emptyList(),
	assigned: emptyList(),
	projects: emptyList(),
	tasks: {},
	aliases: {},
	answers: {},
	chips: {},
	board: emptyBoard,
	search: {
		query: "",
		items: null,
		failed: false
	},
	refreshing: false,
	verifying: false,
	codeUnreadable: false,
	entryFailed: false,
	disconnecting: false,
	disconnectFailed: false
});
var samePerson = (a, b) => a.member.id === b.member.id && a.organization.id === b.organization.id;
var expectedOf = (me) => ({
	memberId: me.member.id,
	organizationId: me.organization.id
});
var mayRead = (me) => me.actions.includes("read");
var kindOf = (error) => error instanceof ClientError ? error.kind : "unknown";
var retryAtOf = (error) => error instanceof ClientError ? error.retryAt : void 0;
/** A link's task reference: "project-slug/number". Any other reference is a task id. */
var linkOf = (ref) => {
	const m = /^(.+)\/(\d+)$/.exec(ref);
	return m ? {
		slug: m[1],
		number: m[2]
	} : null;
};
/** Whether a task reference, a task id or a link's, names this task. */
var names = (ref, task) => {
	const link = linkOf(ref);
	return link ? String(task.number) === link.number && task.project?.slug === link.slug : task.id === ref;
};
function fieldOf(change) {
	if (change.status !== void 0) return "status";
	if (change.assigneeIds !== void 0) return "assignee";
	if (change.priority !== void 0) return "priority";
	return "due";
}
function validChange(change) {
	if (Object.values(change).filter((v) => v !== void 0).length !== 1) return false;
	if (change.assigneeIds !== void 0) return change.assigneeIds.length <= 50 && new Set(change.assigneeIds).size === change.assigneeIds.length;
	return change.dueDate === void 0 || change.dueDate === null || completeDate(change.dueDate);
}
function valueOf({ task }, field) {
	if (field === "status") return task.status;
	if (field === "priority") return task.priority;
	if (field === "due") return task.dueDate?.slice(0, 10) ?? null;
	return task.assigneeCount > task.assignees.length ? null : task.assignees.map((a) => a.id);
}
/** Assignees compare as sets. */
function sameValue(a, b) {
	if (!Array.isArray(a) || !Array.isArray(b)) return a === b;
	return a.length === b.length && a.every((id) => b.includes(id));
}
/** True when the task already has the wanted value. */
function matches(detail, change) {
	const wanted = change.status ?? change.assigneeIds ?? change.priority ?? change.dueDate ?? null;
	return sameValue(valueOf(detail, fieldOf(change)), wanted);
}
/** The task with a change in it. Also used to show the chosen value while it saves. */
function withChange(detail, change) {
	const { task } = detail;
	let next;
	if (change.status !== void 0) {
		const status = detail.statuses.find((s) => s.key === change.status);
		next = {
			status: change.status,
			statusLabel: status?.label ?? change.status,
			statusColor: status?.color ?? null
		};
	} else if (change.assigneeIds !== void 0) {
		const known = [...task.assignees, ...detail.members];
		next = {
			assignees: change.assigneeIds.map((id) => known.find((p) => p.id === id) ?? {
				id,
				name: null,
				type: "human"
			}),
			assigneeCount: change.assigneeIds.length
		};
	} else if (change.priority !== void 0) next = { priority: change.priority };
	else next = { dueDate: change.dueDate };
	return {
		...detail,
		task: {
			...task,
			...next
		}
	};
}
/** Whether this ask can be answered in Buzz at all. The code also needs `answer_asks`. */
function answerable(detail) {
	return detail.decision.type === "normal" && detail.status === "open" && detail.canAnswer && detail.questions.length > 0 && detail.questions.every((q) => q.type === "text" || q.type !== "unsupported" && q.options.length > 0);
}
var textLimit = (question) => Math.min(4e3, question.maxLength ?? 4e3);
var COMMENT_LIMIT = 2e3;
/** The answers to send, or null until there is one for every required question and at least one. */
function answersFor(state) {
	if (!state.detail || !answerable(state.detail)) return null;
	const answers = {};
	for (const q of state.detail.questions) {
		const text = state.texts[q.id]?.trim() ?? "";
		const pick = state.picks[q.id];
		if (q.type === "text" ? !text : !pick) {
			if (q.required) return null;
			continue;
		}
		if (q.type === "text") {
			if (text.length > textLimit(q)) return null;
			answers[q.id] = { value: text };
		} else if (!q.options.some((o) => o.value === pick)) return null;
		else if (pick === "other") {
			if (!text || text.length > 2e3) return null;
			answers[q.id] = {
				value: pick,
				comment: text
			};
		} else answers[q.id] = { value: pick };
	}
	return Object.keys(answers).length ? answers : null;
}
/** An answer in words: option labels, not option values. */
function answerText(detail, answers, comment = null) {
	return [...detail.questions.flatMap((question) => {
		const answer = answers[question.id];
		if (!answer) return [];
		let text = (question.type === "text" ? void 0 : question.options.find((o) => o.value === answer.value))?.label ?? answer.value;
		if (answer.comment) text = answer.value === "other" ? answer.comment : `${text}\n${answer.comment}`;
		return [detail.questions.length > 1 ? `${question.label}: ${text}` : text];
	}), ...comment ? [comment] : []].join("\n");
}
var canAnswer = (state) => state.me?.actions.includes("answer_asks") ?? false;
var taskOf = (state, ref) => state.tasks[state.aliases[ref] ?? ref];
/** Atoll said that the code cannot make this change. Opening the task again forgets it. */
var lacksAction = (entry) => Object.values(entry.saves).some((s) => s.status === "no_action");
/** Whether the person can change anything on this task here. */
function canEdit(state, ref) {
	const entry = taskOf(state, ref);
	const task = entry?.detail?.task;
	return Boolean(state.me?.actions.includes("edit_tasks") && task?.canEdit && !task.archived && !entry.readOnly && !lacksAction(entry));
}
function canEditField(state, ref, field) {
	if (!canEdit(state, ref)) return false;
	const { task, statuses } = taskOf(state, ref).detail;
	if (field === "status") return Boolean(task.project && statuses.length);
	if (field === "assignee") return Boolean(task.project) && task.assigneeCount <= task.assignees.length;
	return true;
}
function createSession(deps) {
	const { client, connection } = deps;
	const now = deps.now ?? (() => Date.now());
	const newKey = deps.newKey ?? (() => globalThis.crypto.randomUUID());
	let state = {
		phase: "checking",
		epoch: 0,
		...emptyData()
	};
	const listeners = /* @__PURE__ */ new Set();
	const leaving = /* @__PURE__ */ new Set();
	let stopped = false;
	let generation = 0;
	let connecting = -1;
	let checking = null;
	let sequence = 0;
	const latest = /* @__PURE__ */ new Map();
	const startRead = (name) => {
		const mine = ++sequence;
		latest.set(name, mine);
		const gen = generation;
		return () => gen === generation && latest.get(name) === mine;
	};
	const forgottenTasks = /* @__PURE__ */ new Map();
	const forgottenAsks = /* @__PURE__ */ new Map();
	const taskForgotten = (task, since) => [...forgottenTasks].some(([ref, at]) => at > since && names(ref, task));
	const askForgotten = (ask, since) => (forgottenAsks.get(ask.id) ?? 0) > since;
	/** A page without what was forgotten after its read began. */
	function stillShown(page, forgotten, since) {
		const items = page.items.filter((item) => !forgotten(item, since));
		return {
			items,
			total: page.total - (page.items.length - items.length)
		};
	}
	/** The person is gone from here: not for offline, Atoll switched off or a stopped plugin. */
	function left() {
		for (const listener of [...leaving]) listener();
	}
	function set(patch) {
		if (stopped) return;
		if (patch.phase === "access_removed" || patch.phase === "no_read") left();
		state = {
			...state,
			...patch
		};
		for (const listener of [...listeners]) listener();
	}
	const setTask = (ref, patch) => {
		const key = state.aliases[ref] ?? ref;
		set({ tasks: {
			...state.tasks,
			[key]: {
				...state.tasks[key] ?? emptyTask,
				...patch
			}
		} });
	};
	const saveOf = (ref, field) => taskOf(state, ref)?.saves[field];
	const setSave = (ref, field, save) => {
		const saves = {
			...taskOf(state, ref)?.saves,
			[field]: save
		};
		if (!save) delete saves[field];
		setTask(ref, { saves });
	};
	const setDecision = (id, patch) => set({ answers: {
		...state.answers,
		[id]: {
			...state.answers[id] ?? emptyDecision,
			...patch
		}
	} });
	const setBoard = (patch) => set({ board: {
		...state.board,
		...patch
	} });
	function dropAll(phase) {
		generation++;
		forgottenTasks.clear();
		forgottenAsks.clear();
		set({
			...emptyData(),
			phase,
			epoch: generation
		});
	}
	/** `retryAt` in the state is only there while, or since, Atoll asked to wait. */
	function goOffline(retryAt) {
		if (state.phase !== "connected" && state.phase !== "offline") return;
		const until = Math.max(state.retryAt ?? 0, retryAt ?? 0);
		set({
			phase: "offline",
			retryAt: retryAt || until > now() ? until : null
		});
	}
	/**
	* Common handling of a failed read of the current generation. No answer at all counts as
	* offline. A background read never changes the phase for that.
	*/
	function readFailed(error, background = false) {
		const kind = kindOf(error);
		if (kind === "access") dropAll("access_removed");
		else if (kind === "no_action") dropAll("no_read");
		else if (!background) {
			if (kind === "limited") goOffline(retryAtOf(error));
			else if (kind === "offline" || kind === "unknown") goOffline();
		}
		return kind === "unknown" || kind === "limited" ? "offline" : kind;
	}
	async function connect() {
		if (stopped) return;
		dropAll(state.phase === "access_removed" || state.phase === "no_read" || state.phase === "unavailable" ? state.phase : "checking");
		const gen = generation;
		connecting = gen;
		let me;
		try {
			me = await client.me();
		} catch (error) {
			if (gen !== generation) return;
			connecting = -1;
			const kind = kindOf(error);
			set({
				phase: kind === "access" ? "access_removed" : kind === "no_action" ? "no_read" : kind === "not_found" ? "unavailable" : "offline",
				retryAt: retryAtOf(error) ?? null
			});
			return;
		}
		if (gen !== generation) return;
		connecting = -1;
		answeredAt = now();
		if (!mayRead(me)) return set({ phase: "no_read" });
		set({
			me,
			phase: "connected"
		});
		await Promise.all([
			loadDecisions(),
			loadAssigned(),
			loadProjects()
		]);
	}
	/** When /me last answered, and until when it was last held back. */
	let answeredAt = 0;
	let heldUntil = 0;
	/**
	* Whose code Buzz has now: it can be replaced in Buzz's settings at any time. `quiet`: a
	* failure does not turn the page to offline.
	*/
	async function askWho(had, background, quiet = background) {
		const gen = generation;
		let me;
		try {
			me = await client.me({ background });
		} catch (error) {
			if (gen !== generation) return "failed";
			if (kindOf(error) === "limited") heldUntil = retryAtOf(error) ?? 0;
			if (kindOf(error) === "not_found") dropAll("unavailable");
			else readFailed(error, quiet);
			return "failed";
		}
		if (gen !== generation) return "failed";
		answeredAt = now();
		if (!samePerson(me, had)) {
			left();
			return "other";
		}
		if (!mayRead(me)) {
			dropAll("no_read");
			return "failed";
		}
		set({ me });
		return "same";
	}
	let asking = Promise.resolve(true);
	let next = null;
	let nextForPerson = false;
	/**
	* A read carries no expected person. Before its result is shown, /me says whether the code is
	* still this person's. One /me serves all reads that arrive before it is sent.
	*/
	function confirm(background = false) {
		nextForPerson ||= !background;
		if (!next) {
			next = asking.then(async () => {
				const quiet = !nextForPerson;
				nextForPerson = false;
				next = null;
				if (!state.me) return false;
				const who = await askWho(state.me, quiet);
				if (who === "other") connect();
				return who === "same";
			});
			asking = next.catch(() => false);
		}
		return next;
	}
	/**
	* Ask Buzz whether there is a code, and whose. Views call this when they open. `quiet` is for
	* the checks that no person asked for: the controls stay as they are, and a failure changes
	* nothing. A write waits for either kind.
	*/
	function check(quiet = false) {
		if (stopped) return Promise.resolve();
		checking ??= (async () => {
			const gen = generation;
			if (state.me && !quiet) set({ verifying: true });
			let status = null;
			try {
				status = await connection.status();
			} catch {}
			if (gen !== generation) return;
			if (status === null) {
				if (state.phase === "checking" && connecting !== generation) set({ phase: "not_connected" });
				return;
			}
			if (status !== "saved") {
				left();
				const unreadable = status === "unreadable";
				if (state.phase !== "not_connected") dropAll("not_connected");
				if (state.codeUnreadable !== unreadable) set({ codeUnreadable: unreadable });
				return;
			}
			if (state.me) {
				if (await askWho(state.me, false, quiet) === "other") await connect();
				return;
			}
			if (state.phase === "offline" || connecting === generation) return;
			await connect();
		})().finally(() => {
			checking = null;
			if (state.verifying) set({ verifying: false });
		});
		return checking;
	}
	let unwatch = () => {};
	/**
	* While connected: check again when the person comes back to Buzz, and each minute while it
	* is on screen, so that a replaced code does not leave the earlier person's data there.
	* Returns the way to stop.
	*/
	function watch() {
		unwatch();
		if (stopped || typeof document === "undefined" || typeof window === "undefined") return () => {};
		const look = () => {
			if (state.me && document.visibilityState === "visible") check(true);
		};
		const timer = setInterval(() => {
			if (now() - answeredAt >= CHECK_FRESH) look();
		}, CHECK_EVERY);
		window.addEventListener("focus", look);
		document.addEventListener("visibilitychange", look);
		unwatch = () => {
			clearInterval(timer);
			window.removeEventListener("focus", look);
			document.removeEventListener("visibilitychange", look);
		};
		return unwatch;
	}
	/** /me before a request that was kept goes out again. False when all data was dropped. */
	async function stillHere() {
		const gen = generation;
		await check();
		return gen === generation;
	}
	async function entryResult(result) {
		if (result === "cancelled") return;
		if (result === "error") {
			const gen = generation;
			let saved = false;
			try {
				saved = await connection.status() === "saved";
			} catch {}
			if (gen !== generation) return;
			if (!saved) return set({ entryFailed: true });
		}
		await connect();
	}
	/** Refresh and Try again. */
	async function reload() {
		if (state.refreshing || state.retryAt && now() < state.retryAt) return;
		if (!state.me) {
			if (state.phase === "offline" || state.phase === "unavailable") await connect();
			return;
		}
		const gen = generation;
		set({ refreshing: true });
		const who = await askWho(state.me, false);
		if (who === "other") return connect();
		if (who === "failed") {
			if (gen === generation) set({ refreshing: false });
			return;
		}
		const answered = await Promise.all([
			loadDecisions(),
			loadAssigned(),
			loadProjects(),
			loadBoard(),
			state.search.query ? search(state.search.query) : true
		]);
		if (gen !== generation) return;
		set({
			refreshing: false,
			...answered.every(Boolean) ? {
				phase: "connected",
				retryAt: null
			} : { phase: "offline" }
		});
	}
	async function disconnect() {
		if (state.disconnecting) return;
		set({
			disconnecting: true,
			disconnectFailed: false
		});
		try {
			await connection.clear();
		} catch {
			set({
				disconnecting: false,
				disconnectFailed: true
			});
			return;
		}
		left();
		dropAll("not_connected");
	}
	async function loadList(name, read, forgotten = () => false) {
		if (!state.me) return true;
		const current = startRead(name);
		const began = sequence;
		const put = (patch) => set({ [name]: {
			...state[name],
			...patch
		} });
		put({ loading: true });
		try {
			const page = await read();
			if (!current()) return true;
			const same = await confirm();
			if (!current()) return true;
			if (!same) {
				put({ loading: false });
				return false;
			}
			put({
				...stillShown(page, forgotten, began),
				loadedAt: now(),
				loading: false,
				failed: false
			});
			return true;
		} catch (error) {
			if (!current()) return true;
			const kind = readFailed(error);
			if (!current()) return false;
			if (kind === "not_found") {
				await confirm();
				if (!current()) return true;
			}
			put(kind === "offline" ? { loading: false } : {
				...emptyList(),
				failed: true
			});
			return kind !== "offline";
		}
	}
	const loadDecisions = () => loadList("decisions", () => client.decisions(), askForgotten);
	const loadAssigned = () => loadList("assigned", () => client.assigned(), taskForgotten);
	const loadProjects = () => loadList("projects", () => client.projects());
	async function loadBoard(background = false) {
		const { projectId, closed } = state.board;
		if (!state.me || !projectId) return true;
		const current = startRead("board");
		const began = sequence;
		setBoard({ loading: true });
		try {
			const [statuses, page] = await Promise.all([client.statuses(projectId, { background }), client.board(projectId, closed, { background })]);
			if (!current()) return true;
			const same = await confirm(background);
			if (!current()) return true;
			if (!same) {
				setBoard({ loading: false });
				return false;
			}
			const shown = stillShown(page, taskForgotten, began);
			setBoard({
				statuses,
				project: page.project,
				...shown,
				loading: false,
				failed: false
			});
			return true;
		} catch (error) {
			if (!current()) return true;
			const kind = readFailed(error, background);
			if (!current()) return false;
			if (kind === "not_found" && !background) {
				await confirm();
				if (!current()) return true;
			}
			setBoard(kind === "offline" ? { loading: false } : {
				project: null,
				statuses: [],
				items: null,
				total: 0,
				loading: false,
				failed: true
			});
			return kind !== "offline";
		}
	}
	/** Which project and whether with Done. The board view then loads it. */
	function pickBoard(projectId, closed) {
		if (!state.me || state.board.projectId === projectId && state.board.closed === closed) return;
		startRead("board");
		setBoard({
			projectId,
			closed,
			project: null,
			statuses: [],
			items: null,
			total: 0,
			loading: false,
			failed: false
		});
	}
	async function showBoard(projectId, closed) {
		pickBoard(projectId, closed);
		await loadBoard();
	}
	const setFilter = (filter) => setBoard({ filter });
	const setQuery = (query) => setBoard({ query });
	async function search(query) {
		const current = startRead("search");
		const began = sequence;
		if (!state.me || !query) {
			set({ search: {
				query: "",
				items: null,
				failed: false
			} });
			return true;
		}
		set({ search: {
			query,
			items: state.search.query === query ? state.search.items : null,
			failed: false
		} });
		try {
			const page = await client.search(query);
			if (!current()) return true;
			const same = await confirm();
			if (!current()) return true;
			if (same) set({ search: {
				query,
				items: stillShown(page, taskForgotten, began).items,
				failed: false
			} });
			else set({ search: {
				...state.search,
				failed: !state.search.items
			} });
			return same;
		} catch (error) {
			if (!current()) return true;
			const kind = readFailed(error);
			if (!current()) return false;
			if (kind === "not_found") {
				await confirm();
				if (!current()) return true;
			}
			set({ search: kind === "offline" && state.search.items ? state.search : {
				query,
				items: null,
				failed: true
			} });
			return kind !== "offline";
		}
	}
	let looking = 0;
	const waiting = [];
	async function inTurn(run) {
		if (looking < LOOKUPS_AT_ONCE) looking++;
		else await new Promise((resolve) => waiting.push(resolve));
		try {
			await run();
		} finally {
			const turn = waiting.shift();
			if (turn) turn();
			else looking--;
		}
	}
	function setChip(ref, chip) {
		const chips = {
			...state.chips,
			[ref]: chip
		};
		const refs = Object.keys(chips);
		if (refs.length > CHIP_LIMIT) delete chips[refs[0]];
		set({ chips });
	}
	/** `again`: the one automatic try after a held back lookup. If that is held back too, it stays. */
	function lookup(ref, again = false) {
		if (!state.me) return;
		const have = state.chips[ref];
		const due = Boolean(have?.retryAt && now() >= have.retryAt);
		if (again ? !due || have.loading : have && (have.loading || !due && now() - have.at < CHIP_LIFE)) return;
		const gen = generation;
		const began = sequence;
		setChip(ref, {
			at: now(),
			loading: true,
			task: have?.task
		});
		inTurn(async () => {
			if (gen !== generation) return;
			let task = have?.task && taskForgotten(have.task, began) ? void 0 : have?.task;
			const sent = sequence;
			let retryAt;
			try {
				const found = await client.lookup(ref);
				if (gen !== generation) return;
				if (await confirm(true)) task = found;
				else if (heldUntil > now()) retryAt = heldUntil;
			} catch (error) {
				if (gen !== generation) return;
				if (kindOf(error) === "limited") retryAt = retryAtOf(error);
				if (readFailed(error, true) === "not_found") task = null;
			}
			if (gen !== generation) return;
			if (task && taskForgotten(task, sent)) {
				const chips = { ...state.chips };
				delete chips[ref];
				return set({ chips });
			}
			setChip(ref, {
				at: now(),
				loading: false,
				task,
				...retryAt && !again ? { retryAt } : {}
			});
		});
	}
	/** Atoll does not show the task: nothing of it stays in a list, a chip or an opened task. */
	function forgetTask(ref) {
		forgottenTasks.set(ref, ++sequence);
		const other = (task) => !names(ref, task);
		const { assigned, board, search, chips, tasks } = state;
		const mine = assigned.items?.filter(other) ?? null;
		const onBoard = board.items?.filter(other) ?? null;
		set({
			assigned: {
				...assigned,
				items: mine,
				total: assigned.total - ((assigned.items?.length ?? 0) - (mine?.length ?? 0))
			},
			board: {
				...board,
				items: onBoard,
				total: board.total - ((board.items?.length ?? 0) - (onBoard?.length ?? 0))
			},
			search: {
				...search,
				items: search.items?.filter(other) ?? null
			},
			chips: Object.fromEntries(Object.entries(chips).filter(([, { task }]) => !task || other(task))),
			tasks: Object.fromEntries(Object.entries(tasks).map(([key, entry]) => [key, !entry.detail || other(entry.detail.task) ? entry : {
				...entry,
				detail: null,
				error: "not_found"
			}]))
		});
	}
	async function loadTask(ref) {
		if (!state.me) return null;
		const link = linkOf(ref);
		const key = state.aliases[ref] ?? ref;
		const current = startRead(`task:${key}`);
		const began = sequence;
		setTask(key, {
			loading: true,
			error: null
		});
		try {
			const detail = await client.task(link && key === ref ? link.number : key);
			if (!current()) return null;
			if (link && (String(detail.task.number) !== link.number || detail.task.project?.slug !== link.slug)) throw new ClientError("not_found");
			const same = await confirm();
			if (!current()) return null;
			if (!same) {
				setTask(key, {
					loading: false,
					error: "offline"
				});
				return null;
			}
			if (taskForgotten(detail.task, began)) {
				setTask(key, {
					detail: null,
					loading: false,
					error: "not_found"
				});
				return null;
			}
			const { id } = detail.task;
			if (id !== key) {
				const tasks = {
					...state.tasks,
					[id]: state.tasks[id] ?? emptyTask
				};
				delete tasks[key];
				set({
					tasks,
					aliases: {
						...state.aliases,
						[ref]: id
					}
				});
			}
			setTask(id, {
				detail,
				loading: false,
				error: null
			});
			return detail;
		} catch (error) {
			if (!current()) return null;
			const kind = readFailed(error);
			if (!current()) return null;
			if (kind === "not_found") {
				await confirm();
				if (!current()) return null;
				forgetTask(key);
			}
			setTask(key, {
				loading: false,
				error: kind,
				...kind === "forbidden" || kind === "not_found" ? { detail: null } : {}
			});
			return null;
		}
	}
	/** Open or refresh a task. Old results go; what is not settled stays. */
	async function openTask(ref) {
		const gen = generation;
		if (checking) await checking;
		if (gen !== generation) return;
		const entry = taskOf(state, ref);
		if (entry) {
			const saves = Object.fromEntries(Object.entries(entry.saves).filter(([, s]) => s.status === "saving" || s.status === "unknown" || s.status === "limited"));
			setTask(ref, { saves });
		}
		await loadTask(ref);
	}
	async function write(ref, field, save, again) {
		const gen = generation;
		const { request } = save;
		setSave(ref, field, {
			...save,
			status: "saving",
			checked: false,
			retryAt: void 0
		});
		if (checking) {
			await checking;
			if (gen !== generation) return;
		}
		let repeated;
		let version;
		try {
			({repeated, version} = await client.updateTask(request));
		} catch (error) {
			if (gen !== generation) return;
			const kind = kindOf(error);
			if (kind === "access") return dropAll("access_removed");
			if (kind === "wrong_owner") {
				left();
				return connect();
			}
			if (kind === "limited") return setSave(ref, field, {
				...save,
				status: again ? "unknown" : "limited",
				retryAt: retryAtOf(error)
			});
			if (kind === "offline") goOffline();
			if (kind === "forbidden") setTask(ref, { readOnly: true });
			const status = kind === "unknown" || again && (kind === "offline" || kind === "forbidden" || kind === "no_action" || kind === "not_found") ? "unknown" : kind === "offline" || kind === "changed" || kind === "not_found" ? "failed" : kind === "forbidden" || kind === "no_action" || kind === "rejected" || kind === "sub_issues" || kind === "refused" || kind === "needs_atoll" ? kind : "invalid";
			setSave(ref, field, {
				...save,
				status,
				checked: false
			});
			if (kind === "no_action" || kind === "not_found") {
				await confirm();
				if (gen !== generation) return;
			}
			if (kind === "not_found") forgetTask(request.taskId);
			if (kind === "offline" || kind === "unknown") return;
			const detail = await loadTask(ref);
			const after = saveOf(ref, field);
			if (gen !== generation || !detail || after?.request.key !== request.key || after.status === "saving") return;
			setSave(ref, field, {
				...after,
				checked: true,
				same: matches(detail, request.change)
			});
			return;
		}
		if (gen !== generation) return;
		const detail = taskOf(state, ref)?.detail;
		if (detail && !repeated) {
			const next = withChange(detail, request.change);
			setTask(ref, { detail: {
				...next,
				task: {
					...next.task,
					version
				}
			} });
		}
		setSave(ref, field, {
			...save,
			status: "saved"
		});
		const chips = Object.entries(state.chips).filter(([, chip]) => chip.task?.id !== request.taskId);
		set({ chips: Object.fromEntries(chips) });
		await Promise.all([
			loadTask(ref),
			loadAssigned(),
			state.board.items ? loadBoard() : true,
			state.search.query ? search(state.search.query) : true
		]);
	}
	const mayWrite = (ref, field) => state.phase === "connected" && !state.verifying && canEditField(state, ref, field) && !Object.values(taskOf(state, ref)?.saves ?? {}).some((s) => s.status === "saving");
	function newSave(me, detail, change) {
		return {
			status: "saving",
			request: {
				expected: expectedOf(me),
				taskId: detail.task.id,
				version: detail.task.version,
				change,
				key: newKey()
			},
			before: valueOf(detail, fieldOf(change)),
			at: now(),
			checked: false
		};
	}
	async function changeTask(ref, change) {
		const detail = taskOf(state, ref)?.detail;
		const field = fieldOf(change);
		if (!state.me || !detail || !mayWrite(ref, field) || !validChange(change) || matches(detail, change)) return;
		if (saveOf(ref, field)?.status === "unknown") return;
		await write(ref, field, newSave(state.me, detail, change), false);
	}
	/** After "unknown", by a click: read the task, then send the same request with the same key. */
	async function checkTask(ref, field) {
		let save = saveOf(ref, field);
		if (save?.status !== "unknown" || state.verifying || now() < (save.retryAt ?? 0)) return;
		if (!await stillHere()) return;
		save = saveOf(ref, field);
		if (save?.status !== "unknown") return;
		if (now() - save.at >= KEY_LIFE) {
			setSave(ref, field, void 0);
			await loadTask(ref);
			return;
		}
		if (!mayWrite(ref, field)) return;
		const detail = await loadTask(ref);
		save = saveOf(ref, field);
		if (!detail || save?.status !== "unknown" || !mayWrite(ref, field)) return;
		if (!sameValue(valueOf(detail, field), save.before) && !matches(detail, save.request.change)) {
			setSave(ref, field, {
				...save,
				status: "overtaken"
			});
			return;
		}
		await write(ref, field, {
			...save,
			request: {
				...save.request,
				version: detail.task.version
			}
		}, true);
	}
	/** After "limited": the same request. After a failure or "overtaken": a new one with a new key. */
	async function retryTask(ref, field) {
		let save = saveOf(ref, field);
		if (save?.status === "limited") {
			if (state.verifying || now() < (save.retryAt ?? 0) || !await stillHere()) return;
			save = saveOf(ref, field);
			if (save?.status === "limited" && mayWrite(ref, field)) await write(ref, field, save, false);
			return;
		}
		const detail = taskOf(state, ref)?.detail;
		if (save?.status !== "failed" && save?.status !== "overtaken" || save.same) return;
		if (!state.me || !detail || !mayWrite(ref, field)) return;
		let { change } = save.request;
		if (change.assigneeIds !== void 0) {
			const before = Array.isArray(save.before) ? save.before : [];
			const wanted = change.assigneeIds;
			const removed = before.filter((id) => !wanted.includes(id));
			const added = wanted.filter((id) => !before.includes(id));
			const kept = detail.task.assignees.map((a) => a.id).filter((id) => !removed.includes(id));
			change = { assigneeIds: [...kept, ...added.filter((id) => !kept.includes(id))] };
		}
		await write(ref, field, newSave(state.me, detail, change), false);
	}
	async function loadDecision(id) {
		const have = state.answers[id];
		if (!state.me || have?.send && have.send.status !== "limited" || have?.notice?.kind === "answered") return;
		const current = startRead(`decision:${id}`);
		setDecision(id, {
			loading: true,
			error: null
		});
		try {
			const detail = await client.decision(id);
			if (!current()) return;
			const same = await confirm();
			if (!current()) return;
			if (!same) return setDecision(id, {
				loading: false,
				error: "offline"
			});
			const old = state.answers[id];
			const moved = old.detail && old.detail.decision.revisionId !== detail.decision.revisionId;
			const drafted = Object.keys(old.picks).length || Object.values(old.texts).some(Boolean);
			let notice = old.notice?.kind === "not_found" ? null : old.notice;
			if (detail.status === "answered") notice = {
				kind: "answered",
				by: detail.answeredBy?.name ?? "Someone",
				at: detail.answeredAt ?? "",
				answerText: "",
				afterSend: false
			};
			else if (detail.status !== "open") notice = notice?.kind === "closed" ? notice : {
				kind: "closed",
				afterSend: false
			};
			else if (moved && drafted) notice = { kind: "changed" };
			setDecision(id, {
				detail,
				loading: false,
				notice,
				...moved ? {
					picks: {},
					texts: {}
				} : {},
				...detail.status !== "open" ? { send: null } : {}
			});
		} catch (error) {
			if (!current()) return;
			const kind = readFailed(error);
			if (!current()) return;
			if (kind === "not_found") {
				await confirm();
				if (!current()) return;
				const { notice, send } = state.answers[id];
				const waited = send || notice?.kind === "not_sent" || notice?.kind === "rejected";
				forgetAsk(id);
				return setDecision(id, {
					...emptyDecision,
					error: kind,
					notice: waited ? { kind } : notice?.kind === "changed" ? null : notice
				});
			}
			setDecision(id, {
				loading: false,
				error: kind,
				...kind === "offline" ? {} : { detail: null }
			});
		}
	}
	async function openDecision(id) {
		const gen = generation;
		if (checking) await checking;
		if (gen !== generation) return;
		const have = state.answers[id];
		const unsure = have?.notice?.kind === "not_found" && have.notice.unsure;
		if (have?.notice && have.notice.kind !== "answered" && !unsure && !have.send) setDecision(id, { notice: null });
		await loadDecision(id);
	}
	const draftable = (id) => {
		const d = state.answers[id];
		return d?.detail && (!d.send || d.send.status === "limited") ? d : null;
	};
	function choose(id, questionId, value) {
		const d = draftable(id);
		if (d) setDecision(id, { picks: {
			...d.picks,
			[questionId]: value
		} });
	}
	function describe(id, questionId, text) {
		const d = draftable(id);
		if (d) setDecision(id, { texts: {
			...d.texts,
			[questionId]: text
		} });
	}
	const dropFromList = (id) => {
		const { items, total } = state.decisions;
		if (items?.some((d) => d.id === id)) set({ decisions: {
			...state.decisions,
			items: items.filter((d) => d.id !== id),
			total: total - 1
		} });
	};
	const forgetAsk = (id) => {
		forgottenAsks.set(id, ++sequence);
		dropFromList(id);
	};
	async function post(id, sending, again) {
		const gen = generation;
		setDecision(id, {
			send: {
				...sending,
				status: "sending",
				again,
				retryAt: void 0
			},
			notice: null
		});
		if (checking) {
			await checking;
			if (gen !== generation) return;
		}
		try {
			await client.answer(sending.request);
		} catch (error) {
			if (gen !== generation) return;
			const kind = kindOf(error);
			if (kind === "access") return dropAll("access_removed");
			if (kind === "wrong_owner") {
				left();
				return connect();
			}
			if (kind === "limited") {
				const retryAt = retryAtOf(error);
				if (again) return setDecision(id, { send: {
					...sending,
					status: "unknown",
					retryAt
				} });
				return setDecision(id, {
					send: {
						...sending,
						status: "limited",
						retryAt
					},
					notice: { kind: "not_sent" }
				});
			}
			if (kind === "not_found") {
				await confirm();
				if (gen !== generation) return;
				startRead(`decision:${id}`);
				setDecision(id, {
					...emptyDecision,
					notice: again ? {
						kind,
						unsure: true
					} : { kind }
				});
				forgetAsk(id);
				await loadDecisions();
				return;
			}
			if (kind === "offline") goOffline();
			if (kind === "unknown" || again && (kind === "offline" || kind === "forbidden" || kind === "needs_atoll" || kind === "no_action" || kind === "invalid")) {
				setDecision(id, { send: {
					...sending,
					status: "unknown"
				} });
				if (kind === "no_action") await confirm();
				return;
			}
			if (kind === "offline") return setDecision(id, {
				send: null,
				notice: { kind: "not_sent" }
			});
			if (kind === "changed") {
				setDecision(id, {
					send: null,
					detail: null,
					picks: {},
					texts: {},
					notice: { kind: "changed" }
				});
				await Promise.all([loadDecision(id), loadDecisions()]);
				return;
			}
			if (kind === "answered") {
				const answer = error.answer;
				const detail = state.answers[id]?.detail;
				setDecision(id, {
					send: null,
					notice: {
						kind: "answered",
						by: answer?.by ?? "Someone",
						at: answer?.at ?? "",
						answerText: answer && detail ? answerText(detail, answer.answers, answer.comment) : "",
						afterSend: true
					}
				});
				dropFromList(id);
				await loadDecisions();
				return;
			}
			if (kind === "closed") {
				setDecision(id, {
					send: null,
					notice: {
						kind: "closed",
						afterSend: true
					}
				});
				dropFromList(id);
				await Promise.all([loadDecision(id), loadDecisions()]);
				return;
			}
			if (kind === "rejected") return setDecision(id, {
				send: null,
				notice: { kind: "rejected" }
			});
			if (kind !== "forbidden" && kind !== "needs_atoll" && kind !== "no_action") return setDecision(id, {
				send: null,
				notice: { kind: "invalid" }
			});
			setDecision(id, {
				send: null,
				notice: { kind }
			});
			if (kind === "no_action") {
				await confirm();
				if (gen !== generation) return;
			}
			if (kind === "forbidden") dropFromList(id);
			await Promise.all([kind === "forbidden" || kind === "needs_atoll" ? loadDecision(id) : null, loadDecisions()]);
			return;
		}
		if (gen !== generation) return;
		setDecision(id, { send: {
			...sending,
			status: "sent"
		} });
		dropFromList(id);
		await loadDecisions();
	}
	const maySend = () => state.phase === "connected" && !state.verifying && canAnswer(state);
	async function send(id) {
		let d = draftable(id);
		if (d?.send) {
			if (now() < (d.send.retryAt ?? 0) || state.verifying || !await stillHere()) return;
			d = draftable(id);
		}
		if (!d?.detail || !state.me || d.loading || !maySend()) return;
		if (d.notice && d.notice.kind !== "changed" && d.notice.kind !== "not_sent" && d.notice.kind !== "rejected") return;
		const answers = answersFor(d);
		if (!answers) return;
		const { revisionId } = d.detail.decision;
		const held = d.send?.request;
		await post(id, held && held.revisionId === revisionId && JSON.stringify(held.answers) === JSON.stringify(answers) ? d.send : {
			status: "sending",
			again: false,
			request: {
				expected: expectedOf(state.me),
				askId: id,
				revisionId,
				answers,
				key: newKey()
			},
			text: answerText(d.detail, answers),
			at: now()
		}, false);
	}
	/** After "unknown", by a click: the same request with the same key, without reading first. */
	async function checkAnswer(id) {
		let sending = state.answers[id]?.send;
		if (sending?.status !== "unknown" || state.verifying || now() < (sending.retryAt ?? 0)) return;
		if (!await stillHere()) return;
		sending = state.answers[id]?.send;
		if (sending?.status !== "unknown") return;
		if (now() - sending.at >= KEY_LIFE) {
			setDecision(id, { send: null });
			await Promise.all([loadDecision(id), loadDecisions()]);
			return;
		}
		if (maySend()) await post(id, sending, true);
	}
	return {
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		snapshot: () => state,
		/** Called when nothing that was kept for this person may stay. */
		onLeave(listener) {
			leaving.add(listener);
		},
		/** The plugin stops: drop everything, and send and show nothing more. */
		dispose() {
			unwatch();
			dropAll("not_connected");
			stopped = true;
			listeners.clear();
			leaving.clear();
		},
		check,
		watch,
		entryResult,
		reload,
		disconnect,
		pickBoard,
		showBoard,
		loadBoard,
		setFilter,
		setQuery,
		search,
		lookup,
		openTask,
		loadTask,
		changeTask,
		checkTask,
		retryTask,
		openDecision,
		loadDecision,
		choose,
		describe,
		send,
		checkAnswer
	};
}
// src/me/styles.ts
var styles = `
.atoll-me{--am-text:var(--text-standard,CanvasText);--am-subtle:var(--text-subtle,light-dark(#737373,#a3a3a3));--am-line:var(--border-standard,rgba(127,127,127,.28));--am-fill:var(--surface-inset,rgba(127,127,127,.12));--am-radius:8px;color:var(--am-text);font-family:var(--font-sans,system-ui,sans-serif);font-size:14px;line-height:1.45;min-width:0;overflow-wrap:anywhere}
.atoll-me *{box-sizing:border-box}
.atoll-me.page{height:100%;overflow-y:auto;padding:18px 16px}
.atoll-me .stack{display:flex;flex-direction:column;gap:12px;min-width:0;max-width:640px}
.atoll-me .stack.wide{max-width:none}
.atoll-me h2,.atoll-me h3,.atoll-me h4,.atoll-me p{margin:0}
.atoll-me h3{font-size:20px;font-weight:500;line-height:1.2}
.atoll-me h4{font-size:18px;font-weight:500;line-height:1.3}
.atoll-me .sub{color:var(--am-subtle)}
.atoll-me .s{font-size:13px}
.atoll-me .xs{font-size:12px}
.atoll-me .pre{white-space:pre-wrap}
.atoll-me .row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.atoll-me .push{margin-left:auto}
.atoll-me .btn,.atoll-me .entry button{appearance:none;display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:8px 20px;border:0;border-radius:34px;background:var(--am-fill);color:var(--am-text);font-family:inherit;font-size:14px;font-weight:500;line-height:1.3;text-decoration:none;cursor:pointer}
.atoll-me .btn.main,.atoll-me .entry button{background:var(--affordance-prominent,CanvasText);color:var(--text-on-prominent,Canvas)}
.atoll-me .btn.sm{min-height:32px;padding:5px 14px}
.atoll-me .btn.danger{background:var(--affordance-danger,rgba(220,38,38,.14));color:var(--text-danger,light-dark(#b4232a,#ff9592))}
.atoll-me .btn:disabled{opacity:.45;cursor:default}
.atoll-me .lnk{display:inline-flex;align-items:center;font-size:13px;color:var(--am-subtle);text-underline-offset:2px}
.atoll-me a{color:inherit}
.atoll-me :focus-visible{outline:2px solid var(--am-text);outline-offset:2px}
.atoll-me .tabs{display:flex;gap:4px;overflow-x:auto;margin:0 -4px;padding:4px}
.atoll-me .tab{appearance:none;border:0;background:none;color:var(--am-subtle);font-family:inherit;font-size:13px;font-weight:500;padding:7px 9px;border-radius:34px;white-space:nowrap;cursor:pointer}
.atoll-me .tab[aria-selected=true]{background:var(--am-fill);color:var(--am-text)}
.atoll-me .card{display:block;width:100%;border:1px solid var(--am-line);border-radius:var(--am-radius);background:var(--surface-panel,transparent);padding:10px 12px;color:inherit;font:inherit;text-align:left}
.atoll-me button.card{appearance:none;cursor:pointer}
.atoll-me .card.old{opacity:.6}
.atoll-me .card .t{display:block;font-weight:500;line-height:1.35;margin:4px 0}
.atoll-me .meta{display:flex;align-items:center;gap:6px;font-size:12px;color:var(--am-subtle);flex-wrap:wrap}
.atoll-me .meta b{font-weight:600}
.atoll-me .acts{margin-top:8px}
.atoll-me .dot{width:8px;height:8px;border-radius:99px;flex:none;display:inline-block}
.atoll-me .late{color:var(--text-danger,light-dark(#b4232a,#ff9592));font-weight:500}
.atoll-me .list{display:grid;gap:8px;grid-template-columns:minmax(0,1fr)}
.atoll-me .grp{font-size:13px;font-weight:600;margin-top:4px}
.atoll-me .grp span{font-weight:400;color:var(--am-subtle)}
.atoll-me .note{border-radius:12px;padding:10px 12px;font-size:13px;background:var(--surface-inset,rgba(127,127,127,.06));border:1px solid var(--am-line)}
.atoll-me .note.bad{background:var(--affordance-danger,rgba(220,38,38,.14));color:var(--text-danger,light-dark(#b4232a,#ff9592));border-color:transparent}
.atoll-me .note.warn{background:rgba(245,158,11,.14);color:var(--text-warning,light-dark(#8a5a00,#ffe7b3));border-color:transparent}
.atoll-me .note .btn{margin-top:8px}
.atoll-me .steps{list-style:none;margin:0;padding:0;display:grid;gap:14px}
.atoll-me .steps li{display:grid;grid-template-columns:26px minmax(0,1fr);gap:10px}
.atoll-me .steps .n{width:26px;height:26px;border-radius:99px;background:var(--am-fill);display:grid;place-items:center;font-size:13px;font-weight:600}
.atoll-me .steps .btn,.atoll-me .steps .entry button{margin-top:8px}
.atoll-me .fields{margin:0;display:grid;grid-template-columns:max-content minmax(0,1fr);gap:8px 14px;align-items:center;border:1px solid var(--am-line);border-radius:var(--am-radius);background:var(--surface-panel,transparent);padding:10px 12px;font-size:13px}
.atoll-me .fields dt{font-size:12px;color:var(--am-subtle)}
.atoll-me .fields dd{margin:0;min-width:0}
.atoll-me .msg{margin-top:4px;font-size:12px}
.atoll-me .ok{color:var(--text-success,light-dark(#1e6a49,#7ce2b0))}
.atoll-me .err{color:var(--text-danger,light-dark(#b4232a,#ff9592))}
.atoll-me select,.atoll-me input[type=date],.atoll-me textarea{font-family:inherit;font-size:13px;color:inherit;background:var(--surface-base,transparent);border:1px solid var(--am-line);border-radius:6px;padding:5px 6px;max-width:100%}
.atoll-me .pill{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--am-line);border-radius:999px;padding:0 0 0 10px}
.atoll-me .pill button{appearance:none;border:0;background:none;color:inherit;font-family:inherit;font-size:16px;cursor:pointer;width:32px;height:32px;border-radius:99px}
.atoll-me .ask{border:0;margin:0;padding:0;display:grid;gap:8px;min-width:0;grid-template-columns:minmax(0,1fr)}
.atoll-me .ask legend{font-weight:500;padding:0;margin-bottom:8px}
.atoll-me .opt{border:1px solid var(--am-line);border-radius:12px;padding:11px 12px}
.atoll-me .opt label{display:grid;grid-template-columns:20px minmax(0,1fr);gap:10px;cursor:pointer}
.atoll-me .opt input{margin:2px 0 0;width:18px;height:18px;accent-color:var(--am-text)}
.atoll-me .opt.on{border-color:var(--am-text);background:var(--surface-inset,rgba(127,127,127,.06))}
.atoll-me .opt .desc{display:block}
.atoll-me .rec{display:inline-block;font-size:12px;font-weight:500;padding:1px 8px;border-radius:99px;background:var(--am-fill);margin-left:6px;white-space:nowrap}
.atoll-me textarea{display:block;width:100%;min-height:76px;font-size:16px;margin-top:8px}
.atoll-me .hint{font-size:12px;color:var(--am-subtle)}
.atoll-me .sep{border-top:1px solid var(--am-line);padding:8px 0}
.atoll-me .linkcard{display:flex;align-items:center;gap:8px;flex-wrap:wrap;max-width:520px}
@media (pointer:coarse){
.atoll-me .btn,.atoll-me .btn.sm,.atoll-me .entry button,.atoll-me .tab,.atoll-me select,.atoll-me input[type=date],.atoll-me .lnk,.atoll-me .opt label{min-height:44px}
.atoll-me select,.atoll-me input[type=date]{font-size:16px}
.atoll-me .pill button{width:44px;height:44px}
}
`;
// src/me/screens.tsx
var LINK_ORIGINS = ["https://atollhq.com", "https://www.atollhq.com"];
/** The address to link and open, or null when it is not one of Atoll's own. */
function atollUrl(value) {
	try {
		const url = new URL(value);
		return LINK_ORIGINS.includes(url.origin) && !url.username && !url.password ? url.href : null;
	} catch {
		return null;
	}
}
var PRIORITY$1 = [
	"Urgent",
	"High",
	"Medium",
	"Low"
];
var FIELD_NOUN = {
	status: "status",
	assignee: "assignees",
	priority: "priority",
	due: "date"
};
var nameOf = (person) => person.name ?? "Someone";
var myName = (me) => me.member.name ?? "your Atoll account";
var askedByText = (actor) => `Asked by ${nameOf(actor)}${actor.type === "agent" ? " (agent)" : ""}`;
/** A status that says: not saved, with nothing to try here. */
var NOT_SAVED = [
	"no_action",
	"rejected",
	"sub_issues",
	"refused",
	"needs_atoll",
	"invalid"
];
/** Shown when this Buzz cannot take a code: an older version, the web or a phone. */
function unsupportedView(React) {
	return function UnsupportedView() {
		return /* @__PURE__ */ React.createElement("div", { className: "atoll-me page" }, /* @__PURE__ */ React.createElement("style", null, styles), /* @__PURE__ */ React.createElement("div", { className: "stack" }, /* @__PURE__ */ React.createElement("h3", null, "Atoll"), /* @__PURE__ */ React.createElement("div", { className: "note warn" }, /* @__PURE__ */ React.createElement("b", null, "Atoll needs Buzz 1.0.21 or newer, on a computer."), " Update Buzz, then open this page again.")));
	};
}
function createScreens(React, deps) {
	const { useState, useEffect, useId, useRef, useSyncExternalStore } = React;
	const { session, connection, now } = deps;
	const codesUrl = deps.codesUrl ?? "https://atollhq.com/buzz/connect";
	const manageCodesUrl = deps.manageCodesUrl ?? "https://atollhq.com/buzz/connect?view=codes";
	function useSession() {
		return useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
	}
	function useCheck() {
		useEffect(() => {
			session.check();
		}, []);
	}
	/** True until `until`; then the view draws again. */
	function useWait(until) {
		const [, draw] = useState(0);
		const waiting = Boolean(until && now() < until);
		useEffect(() => {
			if (!waiting) return;
			let timer;
			const look = () => {
				const left = until - now();
				if (left <= 0) draw((n) => n + 1);
				else timer = setTimeout(look, Math.min(left + 50, 1e3));
			};
			look();
			return () => clearTimeout(timer);
		}, [until, waiting]);
		return waiting;
	}
	/**
	* The time left, drawn again each second. It is outside the live regions, so that a screen
	* reader does not read every second.
	*/
	function Wait({ until }) {
		const [, draw] = useState(0);
		const left = Math.max(0, until - now());
		useEffect(() => {
			if (!left) return;
			const timer = setTimeout(() => draw((n) => n + 1), (left - 1) % 1e3 + 1);
			return () => clearTimeout(timer);
		});
		return /* @__PURE__ */ React.createElement("span", { "aria-live": "off" }, waitText(left));
	}
	function Root({ children, kind = "page" }) {
		return /* @__PURE__ */ React.createElement("div", { className: `atoll-me ${kind}` }, /* @__PURE__ */ React.createElement("style", null, styles), children);
	}
	function Out({ url, className, children }) {
		const href = atollUrl(url);
		if (!href) return null;
		return /* @__PURE__ */ React.createElement("a", {
			className,
			href,
			target: "_blank",
			rel: "noreferrer",
			onClick: deps.openUrl ? (e) => {
				e.preventDefault();
				deps.openUrl(href);
			} : void 0
		}, children, " ↗");
	}
	function Dot({ color }) {
		return /* @__PURE__ */ React.createElement("span", {
			className: "dot",
			"aria-hidden": "true",
			style: { background: color || "#9CA3AF" }
		});
	}
	function Back({ onBack }) {
		return onBack ? /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "btn sm",
			onClick: onBack
		}, "‹ Back")) : null;
	}
	function OfflineNote({ since, retry }) {
		const until = useSession().retryAt;
		const waiting = useWait(until);
		const from = since ? `This list is from ${listTime(since, now())}. ` : "";
		const again = /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "btn sm",
			disabled: waiting,
			onClick: retry ?? (() => void session.reload())
		}, "Try again");
		if (until) return /* @__PURE__ */ React.createElement("div", { className: "note warn" }, /* @__PURE__ */ React.createElement("b", { role: "status" }, "Atoll gets too many requests from you."), " ", from, waiting ? /* @__PURE__ */ React.createElement(React.Fragment, null, "Try again ", /* @__PURE__ */ React.createElement(Wait, { until }), ".") : null, /* @__PURE__ */ React.createElement("br", null), again);
		return /* @__PURE__ */ React.createElement("div", {
			className: "note warn",
			role: "status"
		}, /* @__PURE__ */ React.createElement("b", null, "Atoll does not answer."), " ", from, "You cannot send answers or change tasks now.", /* @__PURE__ */ React.createElement("br", null), again);
	}
	/** Atoll has switched Buzz access off. */
	function UnavailableNote() {
		return /* @__PURE__ */ React.createElement("div", {
			className: "note warn",
			role: "status"
		}, /* @__PURE__ */ React.createElement("b", null, "Buzz is not available yet."), " Atoll does not accept connections from Buzz now.", /* @__PURE__ */ React.createElement("br", null), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "btn sm",
			onClick: () => void session.reload()
		}, "Try again"));
	}
	function Entry({ label }) {
		const { EntryButton } = connection;
		return /* @__PURE__ */ React.createElement("span", { className: "entry" }, /* @__PURE__ */ React.createElement(EntryButton, {
			label,
			onResult: (result) => void session.entryResult(result)
		}));
	}
	function ConnectBody() {
		const state = useSession();
		if (state.phase === "checking") return /* @__PURE__ */ React.createElement("p", {
			className: "sub",
			role: "status"
		}, "Checking your connection to Atoll…");
		if (state.phase === "unavailable" && !state.me) return /* @__PURE__ */ React.createElement("div", { className: "stack" }, /* @__PURE__ */ React.createElement("h3", null, "Atoll"), /* @__PURE__ */ React.createElement(UnavailableNote, null));
		if (state.phase === "offline" && !state.me) return /* @__PURE__ */ React.createElement(OfflineNote, null);
		if (state.me) return /* @__PURE__ */ React.createElement("p", null, "Connected as ", /* @__PURE__ */ React.createElement("b", null, myName(state.me)));
		const failed = /* @__PURE__ */ React.createElement("div", { "aria-live": "polite" }, state.entryFailed ? /* @__PURE__ */ React.createElement("div", { className: "note bad" }, "Buzz could not save your code. Try again.") : null);
		if (state.phase === "access_removed" || state.phase === "no_read") return /* @__PURE__ */ React.createElement("div", { className: "stack" }, /* @__PURE__ */ React.createElement("h3", null, "Connect Atoll again"), state.phase === "no_read" ? /* @__PURE__ */ React.createElement("p", null, "This access code does not let Buzz read your decisions and tasks. Create a new code.") : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("p", null, "Atoll does not accept your access code. It was removed, has expired or is not correct."), /* @__PURE__ */ React.createElement("p", { className: "s sub" }, "Buzz hides your decisions and task details until you connect again.")), failed, /* @__PURE__ */ React.createElement("div", { className: "row" }, /* @__PURE__ */ React.createElement(Entry, { label: "Enter new code" }), /* @__PURE__ */ React.createElement(Out, {
			url: codesUrl,
			className: "btn"
		}, "Create code in Atoll")));
		return /* @__PURE__ */ React.createElement("div", { className: "stack" }, /* @__PURE__ */ React.createElement("h3", null, "Connect Atoll"), /* @__PURE__ */ React.createElement("p", { className: "sub" }, "See your decisions and tasks here, and act on them as yourself."), state.codeUnreadable ? /* @__PURE__ */ React.createElement("div", { className: "note warn" }, "Buzz cannot read your saved code. Enter it again.", /* @__PURE__ */ React.createElement("br", null), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "btn sm",
			onClick: () => connection.openSettings()
		}, "Open plugin settings")) : null, failed, /* @__PURE__ */ React.createElement("ol", { className: "steps" }, /* @__PURE__ */ React.createElement("li", null, /* @__PURE__ */ React.createElement("span", { className: "n" }, "1"), /* @__PURE__ */ React.createElement("div", null, "Create an access code in Atoll and copy it.", /* @__PURE__ */ React.createElement("br", null), /* @__PURE__ */ React.createElement(Out, {
			url: codesUrl,
			className: "btn"
		}, "Create code in Atoll"))), /* @__PURE__ */ React.createElement("li", null, /* @__PURE__ */ React.createElement("span", { className: "n" }, "2"), /* @__PURE__ */ React.createElement("div", null, "Paste the code in the private window that Buzz opens.", /* @__PURE__ */ React.createElement("br", null), /* @__PURE__ */ React.createElement(Entry, { label: "Enter code" })))), /* @__PURE__ */ React.createElement("p", { className: "xs sub" }, "The code lets Buzz read your decisions and tasks, change tasks and answer questions. It cannot approve anything. You can remove it in Atoll at any time."));
	}
	function DecisionCard({ decision, state, open }) {
		const offline = state.phase === "offline";
		const asked = askedByText(decision.askedBy);
		return /* @__PURE__ */ React.createElement("div", { className: offline ? "card old" : "card" }, /* @__PURE__ */ React.createElement("div", { className: "meta" }, decision.task.key ? /* @__PURE__ */ React.createElement("b", null, decision.task.key) : null, decision.project ? /* @__PURE__ */ React.createElement("span", null, "· ", decision.project.name) : null, /* @__PURE__ */ React.createElement("span", { className: "push" }, ago(decision.createdAt, now()))), /* @__PURE__ */ React.createElement("div", { className: "t" }, decision.title), /* @__PURE__ */ React.createElement("div", { className: "meta" }, decision.type === "approval" ? `Approval · ${asked}` : asked), /* @__PURE__ */ React.createElement("div", { className: "row acts" }, decision.type === "normal" && canAnswer(state) ? /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "btn sm main",
			disabled: offline,
			onClick: open
		}, "Answer") : /* @__PURE__ */ React.createElement(Out, {
			url: decision.url,
			className: "btn sm"
		}, "Open in Atoll"), decision.type === "approval" ? /* @__PURE__ */ React.createElement("span", { className: "xs sub" }, "You can approve only in Atoll.") : null, decision.type === "multi_select" ? /* @__PURE__ */ React.createElement("span", { className: "xs sub" }, "This question takes more than one choice.") : null));
	}
	function TaskCard({ task, old, open }) {
		const late = groupAssigned([task], now()).late.length > 0;
		return /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: old ? "card old" : "card",
			onClick: open
		}, /* @__PURE__ */ React.createElement("span", { className: "meta" }, /* @__PURE__ */ React.createElement("b", null, task.key), task.project ? /* @__PURE__ */ React.createElement("span", null, "· ", task.project.name) : null, /* @__PURE__ */ React.createElement("span", { className: "push row" }, /* @__PURE__ */ React.createElement(Dot, { color: task.statusColor }), task.statusLabel)), /* @__PURE__ */ React.createElement("span", { className: "t" }, task.title), /* @__PURE__ */ React.createElement("span", { className: "meta" }, task.priority != null && task.priority < 3 ? /* @__PURE__ */ React.createElement("span", null, PRIORITY$1[task.priority]) : null, task.dueDate ? /* @__PURE__ */ React.createElement("span", { className: late ? "late" : void 0 }, "Due ", shortDate(task.dueDate, now())) : /* @__PURE__ */ React.createElement("span", null, "No due date")));
	}
	function PageBody({ board }) {
		const state = useSession();
		const [tab, setTab] = useState("decisions");
		const [open, setOpen] = useState(null);
		const uid = useId();
		const offline = state.phase === "offline";
		if (open && "task" in open) return /* @__PURE__ */ React.createElement(TaskBody, {
			taskRef: open.task,
			onBack: () => setOpen(null)
		});
		if (open) return /* @__PURE__ */ React.createElement(DecisionBody, {
			id: open.decision,
			onBack: () => setOpen(null)
		});
		const { decisions, assigned } = state;
		const count = (n) => n ? ` ${n}` : "";
		const tabs = [
			["decisions", `My decisions${count(decisions.items ? decisions.total : void 0)}`],
			["assigned", `Assigned to me${count(assigned.items ? assigned.total : void 0)}`],
			["board", "Board"]
		];
		const list = tab === "decisions" ? decisions : tab === "assigned" ? assigned : null;
		const neverLoaded = offline && !decisions.items && !assigned.items;
		function onKey(e, index) {
			const next = e.key === "ArrowRight" ? index + 1 : e.key === "ArrowLeft" ? index - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
			if (next === null) return;
			e.preventDefault();
			const at = (next + tabs.length) % tabs.length;
			setTab(tabs[at][0]);
			e.currentTarget.parentElement?.querySelectorAll("[role=tab]")[at]?.focus();
		}
		function content() {
			if (offline && list && !list.items) return null;
			if (tab === "board") return typeof board === "function" ? board((task) => setOpen({ task })) : board;
			if (list?.failed) return /* @__PURE__ */ React.createElement("p", null, "Atoll could not load this list.");
			if (!list?.items) return /* @__PURE__ */ React.createElement("p", { className: "sub" }, "Loading…");
			if (tab === "decisions") {
				if (!decisions.items.length) return /* @__PURE__ */ React.createElement("p", null, "No decisions wait for you.");
				return /* @__PURE__ */ React.createElement("div", { className: "list" }, decisions.items.map((d) => /* @__PURE__ */ React.createElement(DecisionCard, {
					key: d.id,
					decision: d,
					state,
					open: () => setOpen({ decision: d.id })
				})));
			}
			if (!assigned.items.length) return /* @__PURE__ */ React.createElement("p", null, "No open tasks are assigned to you.");
			const groups = groupAssigned(assigned.items, now());
			const sections = [
				["Late", groups.late],
				["Next 7 days", groups.week],
				["Later or no date", groups.later]
			];
			return /* @__PURE__ */ React.createElement("div", { className: "list" }, sections.filter(([, items]) => items.length).map(([title, items]) => /* @__PURE__ */ React.createElement(React.Fragment, { key: title }, /* @__PURE__ */ React.createElement("h2", { className: "grp" }, title, " ", /* @__PURE__ */ React.createElement("span", null, items.length)), items.map((t) => /* @__PURE__ */ React.createElement(TaskCard, {
				key: t.id,
				task: t,
				old: offline,
				open: () => setOpen({ task: t.id })
			})))));
		}
		return /* @__PURE__ */ React.createElement("div", { className: tab === "board" ? "stack wide" : "stack" }, /* @__PURE__ */ React.createElement("div", { className: "row" }, /* @__PURE__ */ React.createElement("h3", null, "Atoll"), offline ? null : /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "btn sm push",
			disabled: state.refreshing,
			onClick: () => void session.reload()
		}, "Refresh")), neverLoaded ? null : /* @__PURE__ */ React.createElement("div", {
			className: "tabs",
			role: "tablist",
			"aria-label": "Atoll"
		}, tabs.map(([key, label], i) => /* @__PURE__ */ React.createElement("button", {
			key,
			type: "button",
			role: "tab",
			className: "tab",
			id: `${uid}-${key}`,
			"aria-selected": tab === key,
			"aria-controls": `${uid}-panel`,
			tabIndex: tab === key ? 0 : -1,
			onClick: () => setTab(key),
			onKeyDown: (e) => onKey(e, i)
		}, label))), offline ? /* @__PURE__ */ React.createElement(OfflineNote, { since: list?.items ? list.loadedAt : null }) : null, neverLoaded ? null : /* @__PURE__ */ React.createElement("div", {
			role: "tabpanel",
			id: `${uid}-panel`,
			"aria-labelledby": `${uid}-${tab}`
		}, content()));
	}
	/** Saves a whole date only: on blur or Enter when typed, at once from the picker. */
	function DueInput({ value, disabled, save }) {
		const [draft, setDraft] = useState(null);
		const typing = useRef(false);
		function commit(next) {
			setDraft(null);
			typing.current = false;
			if (completeDate(next) && next !== value) save(next);
		}
		return /* @__PURE__ */ React.createElement("input", {
			type: "date",
			"aria-label": "Due date",
			value: draft ?? value,
			disabled,
			onPointerDown: () => {
				typing.current = false;
			},
			onKeyDown: (e) => {
				if (e.key === "Enter") commit(e.currentTarget.value);
				else if (e.key === "Escape") setDraft(null);
				else if (e.key !== "Tab") typing.current = true;
			},
			onChange: (e) => {
				const next = e.currentTarget.value;
				if (!typing.current && completeDate(next)) commit(next);
				else setDraft(next);
			},
			onBlur: (e) => commit(e.currentTarget.value)
		});
	}
	function valueText(detail, field, when) {
		const { task } = detail;
		if (field === "status") return `the status is ${when} ${task.statusLabel}`;
		if (field === "priority") return task.priority == null ? `there is ${when} no priority` : `the priority is ${when} ${PRIORITY$1[task.priority]}`;
		if (field === "due") return task.dueDate ? `the date is ${when} ${shortDate(task.dueDate, now())}` : `there is ${when} no due date`;
		const names = task.assignees.map(nameOf).join(", ");
		return names ? `the ${FIELD_NOUN[field]} are ${when} ${names}` : `there is ${when} no assignee`;
	}
	const sentence = (text) => `${text[0].toUpperCase()}${text.slice(1)}.`;
	function retryText(detail, field, change) {
		if (change.status !== void 0) return `Try ${detail.statuses.find((s) => s.key === change.status)?.label ?? change.status} again`;
		if (change.priority !== void 0) return `Try ${PRIORITY$1[change.priority]} again`;
		if (field === "due") return change.dueDate ? `Try ${shortDate(change.dueDate, now())} again` : "Try to clear the date again";
		return "Try again";
	}
	function Result({ taskRef, field, save, detail, blocked, editable }) {
		const waiting = useWait(save?.retryAt);
		const refused = save && (save.status === "failed" || NOT_SAVED.includes(save.status));
		const notSaved = (more) => /* @__PURE__ */ React.createElement("div", { className: "msg err" }, /* @__PURE__ */ React.createElement("b", null, "Not saved."), more);
		const checked = save?.checked ? ` We checked in Atoll: ${valueText(detail, field, "still")}.` : "";
		const open = /* @__PURE__ */ React.createElement(Out, {
			url: detail.task.url,
			className: "btn sm"
		}, "Open in Atoll");
		const inAtoll = save?.status === "sub_issues" ? " This task has open subtasks. Finish them in Atoll first." : save?.status === "refused" || save?.status === "rejected" ? " Atoll does not allow this change." : null;
		const retry = (change) => /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "btn sm",
			disabled: blocked || !editable || waiting,
			onClick: () => void session.retryTask(taskRef, field)
		}, retryText(detail, field, change));
		return /* @__PURE__ */ React.createElement("div", { "aria-live": "polite" }, save?.status === "saving" ? /* @__PURE__ */ React.createElement("div", { className: "msg sub" }, "Saving…") : null, save?.status === "saved" ? /* @__PURE__ */ React.createElement("div", { className: "msg ok" }, "✓ Saved") : null, save?.status === "unknown" ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "msg" }, /* @__PURE__ */ React.createElement("b", null, "We do not know if this was saved."), " Atoll did not answer in time."), editable ? /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "btn sm",
			disabled: blocked || waiting,
			onClick: () => void session.checkTask(taskRef, field)
		}, "Check again") : null) : null, save?.status === "overtaken" ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "msg" }, /* @__PURE__ */ React.createElement("b", null, "We do not know if your change was saved."), " ", sentence(valueText(detail, field, "now"))), retry(save.request.change)) : null, refused && save.same ? notSaved(" The task already has this value.") : null, refused && !save.same ? /* @__PURE__ */ React.createElement(React.Fragment, null, notSaved(inAtoll ?? checked), save.status === "failed" ? retry(save.request.change) : null, inAtoll ? open : null) : null, save?.status === "limited" ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "msg err" }, /* @__PURE__ */ React.createElement("b", null, "Not saved."), " Too many changes in a short time.", waiting ? /* @__PURE__ */ React.createElement(React.Fragment, null, " Try again ", /* @__PURE__ */ React.createElement(Wait, { until: save.retryAt }), ".") : null), retry(save.request.change)) : null, save?.status === "forbidden" ? /* @__PURE__ */ React.createElement("div", { className: "msg err" }, /* @__PURE__ */ React.createElement("b", null, "Not saved."), " You can read this task but not change it. Ask a project admin for access.") : null);
	}
	function Fields({ taskRef, detail, state }) {
		const saves = taskOf(state, taskRef).saves;
		const editable = (field) => canEditField(state, taskRef, field);
		const offline = state.phase !== "connected";
		const busy = Object.values(saves).some((s) => s.status === "saving");
		const blocked = offline || state.verifying || busy;
		const disabled = (field) => blocked || saves[field]?.status === "unknown";
		const shown = (field) => {
			const save = saves[field];
			return save && (save.status === "saving" || save.status === "unknown") ? withChange(detail, save.request.change).task : detail.task;
		};
		const result = (field) => /* @__PURE__ */ React.createElement(Result, {
			taskRef,
			field,
			save: saves[field],
			detail,
			blocked,
			editable: editable(field)
		});
		const change = (next) => void session.changeTask(taskRef, next);
		const status = shown("status");
		const assignees = shown("assignee").assignees;
		const ids = assignees.map((a) => a.id);
		const priority = shown("priority").priority;
		const due = shown("due").dueDate?.slice(0, 10) ?? "";
		const { assignees: sent, assigneeCount, url } = detail.task;
		const many = assigneeCount > sent.length;
		const named = sent.slice(0, 2);
		const personName = (p) => `${nameOf(p)}${p.type === "agent" ? " (agent)" : ""}`;
		return /* @__PURE__ */ React.createElement("dl", { className: "fields" }, /* @__PURE__ */ React.createElement("dt", null, "Status"), /* @__PURE__ */ React.createElement("dd", null, /* @__PURE__ */ React.createElement(Dot, { color: status.statusColor }), " ", editable("status") ? /* @__PURE__ */ React.createElement("select", {
			"aria-label": "Status",
			value: status.status,
			disabled: disabled("status"),
			onChange: (e) => change({ status: e.currentTarget.value })
		}, detail.statuses.some((s) => s.key === status.status) ? null : /* @__PURE__ */ React.createElement("option", { value: status.status }, status.statusLabel), detail.statuses.map((s) => /* @__PURE__ */ React.createElement("option", {
			key: s.key,
			value: s.key
		}, s.label))) : status.statusLabel, result("status")), /* @__PURE__ */ React.createElement("dt", null, "Assignee"), /* @__PURE__ */ React.createElement("dd", null, editable("assignee") ? /* @__PURE__ */ React.createElement("div", { className: "row" }, assignees.map((a) => /* @__PURE__ */ React.createElement("span", {
			className: "pill",
			key: a.id
		}, nameOf(a), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			"aria-label": `Remove ${nameOf(a)}`,
			disabled: disabled("assignee"),
			onClick: () => change({ assigneeIds: ids.filter((id) => id !== a.id) })
		}, "×"))), /* @__PURE__ */ React.createElement("select", {
			"aria-label": "Add assignee",
			value: "",
			disabled: disabled("assignee"),
			onChange: (e) => {
				const id = e.currentTarget.value;
				if (id) change({ assigneeIds: [...ids, id] });
			}
		}, /* @__PURE__ */ React.createElement("option", { value: "" }, "+ Add"), detail.members.filter((m) => !ids.includes(m.id)).map((m) => /* @__PURE__ */ React.createElement("option", {
			key: m.id,
			value: m.id
		}, personName(m))))) : many ? /* @__PURE__ */ React.createElement(React.Fragment, null, named.map(nameOf).join(", "), " and ", assigneeCount - named.length, " more.", " ", /* @__PURE__ */ React.createElement(Out, {
			url,
			className: "lnk"
		}, "Change in Atoll")) : assignees.map(nameOf).join(", ") || "Unassigned", result("assignee")), /* @__PURE__ */ React.createElement("dt", null, "Priority"), /* @__PURE__ */ React.createElement("dd", null, editable("priority") ? /* @__PURE__ */ React.createElement("select", {
			"aria-label": "Priority",
			value: priority == null ? "" : String(priority),
			disabled: disabled("priority"),
			onChange: (e) => change({ priority: Number(e.currentTarget.value) })
		}, priority == null ? /* @__PURE__ */ React.createElement("option", {
			value: "",
			disabled: true
		}, "Not set") : null, PRIORITY$1.map((label, i) => /* @__PURE__ */ React.createElement("option", {
			key: label,
			value: String(i)
		}, label))) : priority == null ? "Not set" : PRIORITY$1[priority], result("priority")), /* @__PURE__ */ React.createElement("dt", null, "Due"), /* @__PURE__ */ React.createElement("dd", null, editable("due") ? /* @__PURE__ */ React.createElement("div", { className: "row" }, /* @__PURE__ */ React.createElement(DueInput, {
			value: due,
			disabled: disabled("due"),
			save: (date) => change({ dueDate: date })
		}), due ? /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "btn sm",
			disabled: disabled("due"),
			onClick: () => change({ dueDate: null })
		}, "Clear") : null) : due ? shortDate(due, now()) : "No due date", result("due")), detail.labels.length ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("dt", null, "Labels"), /* @__PURE__ */ React.createElement("dd", null, detail.labels.join(", "))) : null, detail.subtasks.total ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("dt", null, "Subtasks"), /* @__PURE__ */ React.createElement("dd", null, detail.subtasks.done, " of ", detail.subtasks.total, " done")) : null);
	}
	function TaskBody({ taskRef, org, onBack }) {
		const state = useSession();
		const entry = taskOf(state, taskRef);
		const connected = Boolean(state.me);
		const foreign = Boolean(org !== void 0 && state.me && state.me.organization.slug !== org);
		const open = () => {
			session.check();
			session.openTask(taskRef);
		};
		useEffect(() => {
			if (connected && !foreign) open();
		}, [
			taskRef,
			connected,
			foreign,
			state.epoch
		]);
		const retry = async () => {
			await session.reload();
			await session.loadTask(taskRef);
		};
		const detail = entry?.detail;
		function content() {
			if (!connected) return null;
			if (foreign) return /* @__PURE__ */ React.createElement("p", null, "This task was not found.");
			if (!detail) {
				if (entry?.error === "not_found") return /* @__PURE__ */ React.createElement("p", null, "This task was not found.");
				if (entry?.error === "forbidden") return /* @__PURE__ */ React.createElement("p", null, "You cannot see this task.");
				if (entry?.error === "offline") return null;
				if (entry?.error) return /* @__PURE__ */ React.createElement("p", null, "Atoll could not load this task.");
				return /* @__PURE__ */ React.createElement("p", { className: "sub" }, "Loading…");
			}
			const { task } = detail;
			return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "meta" }, /* @__PURE__ */ React.createElement("b", null, task.key), task.project ? /* @__PURE__ */ React.createElement("span", null, "· ", task.project.name) : null, /* @__PURE__ */ React.createElement("span", { className: "push row" }, /* @__PURE__ */ React.createElement("button", {
				type: "button",
				className: "btn sm",
				onClick: open
			}, "Refresh"), /* @__PURE__ */ React.createElement(Out, {
				url: task.url,
				className: "lnk"
			}, "Open in Atoll"))), /* @__PURE__ */ React.createElement("h4", null, task.title), /* @__PURE__ */ React.createElement(Fields, {
				taskRef,
				detail,
				state
			}), canEdit(state, taskRef) ? /* @__PURE__ */ React.createElement("p", { className: "xs sub" }, "Changes save at once, as ", myName(state.me), " via Buzz.") : !state.me.actions.includes("edit_tasks") || lacksAction(entry) ? /* @__PURE__ */ React.createElement("p", { className: "xs sub" }, "Your access code cannot change tasks. ", /* @__PURE__ */ React.createElement(Out, {
				url: codesUrl,
				className: "lnk"
			}, "Create a new code in Atoll")) : null, detail.description || detail.descriptionTruncated ? /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("p", { className: "xs sub" }, "Description"), /* @__PURE__ */ React.createElement("p", { className: "s pre" }, detail.description), detail.descriptionTruncated ? /* @__PURE__ */ React.createElement("p", { className: "xs sub" }, "This text is longer in Atoll.") : null) : null, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("p", { className: "xs sub" }, "Comments (", detail.commentCount, ")", detail.commentCount > detail.comments.length ? ` · latest ${detail.comments.length}` : ""), detail.comments.map((c) => /* @__PURE__ */ React.createElement("div", {
				className: "sep",
				key: c.id
			}, /* @__PURE__ */ React.createElement("p", { className: "xs sub" }, /* @__PURE__ */ React.createElement("b", null, c.author ?? "Someone"), " · ", dateTime(c.createdAt, now())), /* @__PURE__ */ React.createElement("p", { className: "s pre" }, c.body), c.bodyTruncated ? /* @__PURE__ */ React.createElement("p", { className: "xs sub" }, "This text is longer in Atoll.") : null))));
		}
		const offline = state.phase === "offline" || entry?.error === "offline";
		return /* @__PURE__ */ React.createElement("div", { className: "stack" }, /* @__PURE__ */ React.createElement(Back, { onBack }), offline ? /* @__PURE__ */ React.createElement(OfflineNote, { retry: () => void retry() }) : null, content());
	}
	function QuestionFields({ id, question, entry, disabled, name }) {
		const text = entry.texts[question.id] ?? "";
		const helpId = useId();
		const textarea = (label, maxLength) => /* @__PURE__ */ React.createElement("textarea", {
			"aria-label": label,
			placeholder: "Your answer",
			value: text,
			disabled,
			maxLength,
			onChange: (e) => session.describe(id, question.id, e.currentTarget.value)
		});
		const about = /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("legend", null, question.label, question.required ? "" : " (optional)"), question.help ? /* @__PURE__ */ React.createElement("p", {
			className: "s sub",
			id: helpId
		}, question.help) : null);
		const described = question.help ? helpId : void 0;
		if (question.type === "text") return /* @__PURE__ */ React.createElement("fieldset", {
			className: "ask",
			"aria-describedby": described
		}, about, textarea(question.label, textLimit(question)));
		return /* @__PURE__ */ React.createElement("fieldset", {
			className: "ask",
			"aria-describedby": described
		}, about, question.options.map((o) => {
			const checked = entry.picks[question.id] === o.value;
			return /* @__PURE__ */ React.createElement("div", {
				className: checked ? "opt on" : "opt",
				key: o.value
			}, /* @__PURE__ */ React.createElement("label", null, /* @__PURE__ */ React.createElement("input", {
				type: "radio",
				name,
				checked,
				disabled,
				onChange: () => session.choose(id, question.id, o.value)
			}), /* @__PURE__ */ React.createElement("span", null, o.label, o.recommended ? /* @__PURE__ */ React.createElement("span", { className: "rec" }, "Recommended") : null)), checked && o.value === "other" ? textarea("Your answer", COMMENT_LIMIT) : null);
		}));
	}
	function Form({ id, entry, state }) {
		const uid = useId();
		const sending = entry.send?.status === "sending";
		const offline = state.phase !== "connected";
		const questions = entry.detail.questions;
		const ready = answersFor(entry) !== null;
		const nothing = !Object.keys(entry.picks).length && !Object.values(entry.texts).some((t) => t.trim());
		const unpicked = questions.some((q) => q.type !== "text" && !entry.picks[q.id] && (q.required || nothing));
		const waiting = useWait(entry.send?.retryAt);
		return /* @__PURE__ */ React.createElement(React.Fragment, null, questions.map((q) => /* @__PURE__ */ React.createElement(QuestionFields, {
			key: q.id,
			id,
			question: q,
			entry,
			disabled: sending,
			name: `${uid}-${q.id}`
		})), /* @__PURE__ */ React.createElement("div", { className: "row" }, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "btn main",
			disabled: !ready || sending || offline || state.verifying || entry.loading || waiting,
			onClick: () => void session.send(id)
		}, sending ? "Sending…" : "Send answer"), ready ? null : /* @__PURE__ */ React.createElement("span", { className: "hint" }, unpicked ? "Choose an answer first." : "Describe your answer first.")), /* @__PURE__ */ React.createElement("p", { className: "xs sub" }, "Atoll saves the answer as ", myName(state.me), ", via Buzz. You cannot change it after you send it."));
	}
	function NoticeNote({ entry }) {
		const notice = entry?.notice;
		const held = entry?.send?.status === "limited" ? entry.send.retryAt : void 0;
		const waiting = useWait(held);
		if (!notice) return null;
		if (notice.kind === "answered") return /* @__PURE__ */ React.createElement("div", { className: "note warn" }, notice.afterSend ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("b", null, "Your answer was not sent."), " ") : null, notice.by, " answered this question", notice.at ? ` at ${clock(notice.at)}` : "", ".");
		if (notice.kind === "closed") {
			const more = "It does not need an answer any more.";
			return /* @__PURE__ */ React.createElement("div", { className: "note warn" }, notice.afterSend ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("b", null, "Your answer was not sent."), " This question is closed. ", more) : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("b", null, "This question is closed."), " ", more));
		}
		if (notice.kind === "not_found" && notice.unsure) return /* @__PURE__ */ React.createElement("div", { className: "note warn" }, /* @__PURE__ */ React.createElement("b", null, "We do not know if your answer was sent."), " This question is not in Atoll any more.");
		const why = {
			changed: "The question changed after you opened it. This is the new version.",
			not_sent: held ? /* @__PURE__ */ React.createElement(React.Fragment, null, "Too many changes in a short time.", waiting ? /* @__PURE__ */ React.createElement(React.Fragment, null, " Try again ", /* @__PURE__ */ React.createElement(Wait, { until: held }), ".") : null, " Your answer is still here.") : "Atoll did not take it. Your choice is still here.",
			forbidden: "You cannot answer this question.",
			needs_atoll: "You cannot answer this question.",
			not_found: "This question is not in Atoll any more.",
			rejected: "Atoll does not accept it. Make it shorter, and remove passwords or keys. Your answer is still here.",
			invalid: "",
			no_action: ""
		}[notice.kind];
		return /* @__PURE__ */ React.createElement("div", { className: "note warn" }, /* @__PURE__ */ React.createElement("b", null, "Your answer was not sent."), " ", why);
	}
	function DecisionBody({ id, onBack }) {
		const state = useSession();
		const entry = state.answers[id];
		const connected = Boolean(state.me);
		useEffect(() => {
			if (connected) {
				session.check();
				session.openDecision(id);
			}
		}, [
			id,
			connected,
			state.epoch
		]);
		const retry = async () => {
			await session.reload();
			await session.loadDecision(id);
		};
		const detail = entry?.detail;
		const send = entry?.send;
		const notice = entry?.notice;
		const waiting = useWait(send?.retryAt);
		const toList = onBack ? /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "btn",
			onClick: onBack
		}, "Back to My decisions") : null;
		function content() {
			if (!connected) return null;
			const answered = notice?.kind === "answered" ? notice : null;
			if (!detail) {
				if (answered) return /* @__PURE__ */ React.createElement(React.Fragment, null, answered.answerText ? /* @__PURE__ */ React.createElement("div", { className: "note pre" }, /* @__PURE__ */ React.createElement("span", { className: "sub" }, answered.by, "'s answer"), /* @__PURE__ */ React.createElement("br", null), answered.answerText) : null, /* @__PURE__ */ React.createElement("div", { className: "row" }, toList));
				if (notice?.kind === "not_found") return /* @__PURE__ */ React.createElement("div", { className: "row" }, toList);
				if (entry?.error === "not_found") return /* @__PURE__ */ React.createElement("p", null, "This question was not found.");
				if (entry?.error === "forbidden") return /* @__PURE__ */ React.createElement("p", null, "You cannot see this question.");
				if (entry?.error === "offline") return null;
				if (entry?.error) return /* @__PURE__ */ React.createElement("p", null, "Atoll could not load this question.");
				return /* @__PURE__ */ React.createElement("p", { className: "sub" }, "Loading…");
			}
			const { decision } = detail;
			const head = (link = true) => /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "meta" }, decision.task.key ? /* @__PURE__ */ React.createElement("b", null, decision.task.key) : null, /* @__PURE__ */ React.createElement("span", null, "· ", askedByText(decision.askedBy)), link ? /* @__PURE__ */ React.createElement(Out, {
				url: decision.url,
				className: "lnk push"
			}, "Open in Atoll") : null), /* @__PURE__ */ React.createElement("h4", null, decision.title));
			if (send?.status === "sent") return /* @__PURE__ */ React.createElement(React.Fragment, null, head(), /* @__PURE__ */ React.createElement("div", {
				className: "note pre",
				role: "status"
			}, /* @__PURE__ */ React.createElement("b", { className: "ok" }, "✓ Answer sent"), /* @__PURE__ */ React.createElement("br", null), send.text), /* @__PURE__ */ React.createElement("div", { className: "row" }, toList));
			if (send && (send.status === "unknown" || send.again)) return /* @__PURE__ */ React.createElement(React.Fragment, null, head(), /* @__PURE__ */ React.createElement("div", {
				className: "note warn",
				role: "status"
			}, /* @__PURE__ */ React.createElement("b", null, "We do not know if your answer was sent."), " Atoll did not answer in time. Check before you send it again.", canAnswer(state) ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("br", null), /* @__PURE__ */ React.createElement("button", {
				type: "button",
				className: "btn sm",
				disabled: send.status === "sending" || state.phase !== "connected" || state.verifying || waiting,
				onClick: () => void session.checkAnswer(id)
			}, "Check again")) : null), /* @__PURE__ */ React.createElement("div", { className: "note pre" }, /* @__PURE__ */ React.createElement("span", { className: "sub" }, "Your answer"), /* @__PURE__ */ React.createElement("br", null), send.text));
			if (answered) return /* @__PURE__ */ React.createElement(React.Fragment, null, head(false), answered.answerText ? /* @__PURE__ */ React.createElement("div", { className: "note pre" }, /* @__PURE__ */ React.createElement("span", { className: "sub" }, answered.by, "'s answer"), /* @__PURE__ */ React.createElement("br", null), answered.answerText) : null, /* @__PURE__ */ React.createElement("div", { className: "row" }, toList, /* @__PURE__ */ React.createElement(Out, {
				url: decision.url,
				className: "lnk"
			}, "Open in Atoll")));
			if (detail.status === "closed" || detail.status === "cancelled") return /* @__PURE__ */ React.createElement(React.Fragment, null, head(), /* @__PURE__ */ React.createElement("div", { className: "row" }, toList));
			const body = detail.body || decision.summary;
			const over = notice && notice.kind !== "changed" && notice.kind !== "not_sent" && notice.kind !== "rejected";
			const form = answerable(detail) && canAnswer(state) && !over;
			const cannot = decision.type === "normal" && detail.status === "open" && (!canAnswer(state) || notice?.kind === "no_action");
			return /* @__PURE__ */ React.createElement(React.Fragment, null, head(form), body ? /* @__PURE__ */ React.createElement("p", { className: "pre" }, body) : null, detail.bodyTruncated || detail.hasPreview ? /* @__PURE__ */ React.createElement("div", { className: "note" }, "This question has more text or a preview in Atoll. ", /* @__PURE__ */ React.createElement(Out, {
				url: decision.url,
				className: "lnk"
			}, "Open in Atoll")) : null, form ? /* @__PURE__ */ React.createElement(Form, {
				id,
				entry,
				state
			}) : /* @__PURE__ */ React.createElement("div", { className: "row" }, /* @__PURE__ */ React.createElement(Out, {
				url: decision.url,
				className: "btn"
			}, "Open in Atoll"), decision.type === "approval" ? /* @__PURE__ */ React.createElement("span", { className: "xs sub" }, "You can approve only in Atoll.") : null, decision.type === "multi_select" ? /* @__PURE__ */ React.createElement("span", { className: "xs sub" }, "This question takes more than one choice.") : null, cannot ? /* @__PURE__ */ React.createElement("span", { className: "xs sub" }, "Your access code cannot answer questions.") : null));
		}
		const offline = state.phase === "offline" || entry?.error === "offline";
		return /* @__PURE__ */ React.createElement("div", { className: "stack" }, /* @__PURE__ */ React.createElement(Back, { onBack }), /* @__PURE__ */ React.createElement("div", { "aria-live": "polite" }, /* @__PURE__ */ React.createElement(NoticeNote, { entry })), offline ? /* @__PURE__ */ React.createElement(OfflineNote, { retry: () => void retry() }) : null, content());
	}
	function SettingsBody() {
		const state = useSession();
		const [asking, setAsking] = useState(false);
		const cancel = useRef(null);
		useEffect(() => {
			if (asking) cancel.current?.focus();
		}, [asking]);
		const offlineWithoutMe = (state.phase === "offline" || state.phase === "unavailable") && !state.me;
		if (!state.me && !offlineWithoutMe) return /* @__PURE__ */ React.createElement(ConnectBody, null);
		if (asking) return /* @__PURE__ */ React.createElement("div", {
			className: "stack",
			role: "group",
			"aria-label": "Disconnect Atoll?"
		}, /* @__PURE__ */ React.createElement("h4", null, "Disconnect Atoll?"), /* @__PURE__ */ React.createElement("p", null, "Buzz deletes your code from this computer and hides your decisions and task details. Task keys and links in messages stay as normal text. Nothing changes in Atoll."), /* @__PURE__ */ React.createElement("p", { className: "s sub" }, "The code still exists in Atoll. To cancel it everywhere, ", /* @__PURE__ */ React.createElement(Out, {
			url: manageCodesUrl,
			className: "lnk"
		}, "remove it in Atoll"), "."), /* @__PURE__ */ React.createElement("div", { "aria-live": "polite" }, state.disconnectFailed ? /* @__PURE__ */ React.createElement("div", { className: "note bad" }, "Buzz could not delete your code. You are still connected. Try again.") : null), /* @__PURE__ */ React.createElement("div", { className: "row" }, /* @__PURE__ */ React.createElement("button", {
			ref: cancel,
			type: "button",
			className: "btn push",
			disabled: state.disconnecting,
			onClick: () => setAsking(false)
		}, "Cancel"), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "btn danger",
			disabled: state.disconnecting,
			onClick: () => void session.disconnect()
		}, "Disconnect")));
		return /* @__PURE__ */ React.createElement("div", { className: "stack" }, /* @__PURE__ */ React.createElement("h3", null, "Atoll"), state.me ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", { className: "row" }, /* @__PURE__ */ React.createElement(Dot, { color: "#22a06b" }), /* @__PURE__ */ React.createElement("span", null, "Connected as ", /* @__PURE__ */ React.createElement("b", null, myName(state.me)))), /* @__PURE__ */ React.createElement("p", { className: "s sub" }, state.me.organization.name, ". Your changes show in Atoll under your name, with “via Buzz”."), /* @__PURE__ */ React.createElement("p", { className: "s sub" }, "Your code ends on ", longDate(state.me.expiresAt), ".")) : null, state.phase === "unavailable" && !state.me ? /* @__PURE__ */ React.createElement(UnavailableNote, null) : state.phase === "offline" ? /* @__PURE__ */ React.createElement(OfflineNote, null) : null, /* @__PURE__ */ React.createElement("div", { className: "row" }, /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "btn",
			onClick: () => setAsking(true)
		}, "Disconnect"), /* @__PURE__ */ React.createElement(Out, {
			url: manageCodesUrl,
			className: "lnk"
		}, "Manage codes in Atoll")));
	}
	function Gate({ children }) {
		const state = useSession();
		return state.me || state.phase === "offline" ? /* @__PURE__ */ React.createElement(React.Fragment, null, children) : /* @__PURE__ */ React.createElement(ConnectBody, null);
	}
	function AtollPage({ board }) {
		const state = useSession();
		useCheck();
		return /* @__PURE__ */ React.createElement(Root, null, /* @__PURE__ */ React.createElement(Gate, null, /* @__PURE__ */ React.createElement(PageBody, {
			key: state.epoch,
			board
		})));
	}
	/** `taskRef` is a task id, or "project-slug/number" of a link with its workspace in `org`. */
	function TaskView({ taskRef, org, onBack }) {
		useCheck();
		return /* @__PURE__ */ React.createElement(Root, null, /* @__PURE__ */ React.createElement(Gate, null, /* @__PURE__ */ React.createElement(TaskBody, {
			key: taskRef,
			taskRef,
			org,
			onBack
		})));
	}
	function DecisionView({ id, onBack }) {
		useCheck();
		return /* @__PURE__ */ React.createElement(Root, null, /* @__PURE__ */ React.createElement(Gate, null, /* @__PURE__ */ React.createElement(DecisionBody, {
			key: id,
			id,
			onBack
		})));
	}
	function ConnectView() {
		useCheck();
		return /* @__PURE__ */ React.createElement(Root, null, /* @__PURE__ */ React.createElement(ConnectBody, null));
	}
	function SettingsView() {
		const state = useSession();
		useCheck();
		return /* @__PURE__ */ React.createElement(Root, null, /* @__PURE__ */ React.createElement(SettingsBody, { key: state.epoch }));
	}
	function DisconnectedLinkCard() {
		return /* @__PURE__ */ React.createElement(Root, { kind: "inline" }, /* @__PURE__ */ React.createElement("div", { className: "card linkcard" }, /* @__PURE__ */ React.createElement("span", { className: "s sub" }, "Connect Atoll to see this task here."), /* @__PURE__ */ React.createElement("button", {
			type: "button",
			className: "btn sm push",
			onClick: (e) => {
				e.preventDefault();
				e.stopPropagation();
				connection.openSettings();
			}
		}, "Connect")));
	}
	return {
		AtollPage,
		TaskView,
		DecisionView,
		ConnectView,
		SettingsView,
		DisconnectedLinkCard
	};
}
// src/me/chips.tsx
var PRIORITY = [
	"Urgent",
	"High",
	"Medium",
	"Low"
];
var subtle = "var(--text-subtle, rgba(127,127,127,0.95))";
var border = "1px solid var(--border-standard, rgba(127,127,127,0.28))";
var surface = "var(--surface-panel, rgba(127,127,127,0.06))";
var KEY_RE = /\b([A-Z][A-Z0-9]{1,5})-(\d{1,7})\b/g;
var LINK_RE = /^https:\/\/(?:www\.)?atollhq\.com\/([^/?#]+)\/projects\/([^/?#]+)\/issues\/(\d{1,7})(?:[/?#].*)?$/;
/** A link names a workspace, a project and a number. Numbers repeat between workspaces. */
function parseLink(url) {
	const m = LINK_RE.exec(url);
	return m ? {
		org: m[1],
		slug: m[2],
		number: String(Number(m[3]))
	} : null;
}
var assigneeText = (task) => task.assignees.map((a) => a.name ?? "Someone").join(", ") || "Unassigned";
var prefixes = (state) => /* @__PURE__ */ new Set(["ATOLL", ...(state.projects.items ?? []).map((p) => p.keyPrefix)]);
function createChips(React, deps) {
	const { useEffect, useSyncExternalStore } = React;
	const { session, DisconnectedLinkCard } = deps;
	const now = deps.now ?? (() => Date.now());
	const useSession = () => useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
	/** A lookup that Atoll or the budget held back goes once more by itself, while on screen. */
	function useRetry(ref, retryAt) {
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
	/** With `onOpen` it is a button; without, the link around it opens it. */
	function TaskCard({ task, compact, onOpen }) {
		const style = {
			display: "block",
			textAlign: "left",
			color: "var(--text-standard, inherit)",
			border,
			borderRadius: 8,
			background: surface,
			padding: compact ? "8px 10px" : "10px 12px",
			fontFamily: "var(--font-sans)",
			maxWidth: compact ? void 0 : 520
		};
		const body = /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("span", { style: {
			display: "flex",
			alignItems: "center",
			gap: 6,
			fontSize: 12,
			color: subtle
		} }, /* @__PURE__ */ React.createElement("span", { style: { fontWeight: 600 } }, task.key), task.project && !compact ? /* @__PURE__ */ React.createElement("span", null, "· ", task.project.name) : null, /* @__PURE__ */ React.createElement("span", { style: {
			marginLeft: "auto",
			display: "inline-flex",
			alignItems: "center",
			gap: 5
		} }, /* @__PURE__ */ React.createElement(Dot, { color: task.statusColor }), task.statusLabel)), /* @__PURE__ */ React.createElement("span", { style: {
			fontSize: 14,
			fontWeight: 500,
			margin: "4px 0",
			lineHeight: 1.35,
			overflow: "hidden",
			display: "-webkit-box",
			WebkitLineClamp: compact ? 2 : 3,
			WebkitBoxOrient: "vertical"
		} }, task.title.trim()), /* @__PURE__ */ React.createElement("span", { style: {
			display: "flex",
			gap: 10,
			fontSize: 12,
			color: subtle,
			flexWrap: "wrap"
		} }, /* @__PURE__ */ React.createElement("span", null, assigneeText(task)), task.priority != null && task.priority < 3 ? /* @__PURE__ */ React.createElement("span", null, PRIORITY[task.priority]) : null, task.dueDate ? /* @__PURE__ */ React.createElement("span", null, "Due ", task.dueDate) : null, task.archived ? /* @__PURE__ */ React.createElement("span", null, "Archived") : null));
		return onOpen ? /* @__PURE__ */ React.createElement("button", {
			type: "button",
			title: task.title,
			onClick: onOpen,
			style: {
				...style,
				width: "100%",
				font: "inherit",
				fontFamily: "var(--font-sans)",
				cursor: "pointer"
			}
		}, body) : /* @__PURE__ */ React.createElement("div", {
			title: task.title,
			style
		}, body);
	}
	/**
	* Changes when other text would be a key: Buzz draws messages again when the renderer is
	* registered anew. Null until the connection and the project list are there.
	*/
	function keysVersion() {
		const state = session.snapshot();
		if (!state.me || !(state.projects.items || state.projects.failed)) return null;
		return `${state.epoch}:${[...prefixes(state)].sort().join()}`;
	}
	/** "EX-207" and "ATOLL-42" with a known prefix. Nothing while not connected. */
	function matchKeys(content) {
		const state = session.snapshot();
		if (!state.me) return [];
		const known = prefixes(state);
		const ranges = [];
		KEY_RE.lastIndex = 0;
		let m;
		while (m = KEY_RE.exec(content.text)) if (known.has(m[1])) ranges.push({
			start: m.index,
			end: m.index + m[0].length
		});
		return ranges;
	}
	function IssueChip({ text, open, canOpen }) {
		const state = useSession();
		const [prefix, digits] = text.split("-");
		const ref = prefix === "ATOLL" ? digits : text;
		const known = Boolean(state.me) && prefixes(state).has(prefix);
		const chip = state.chips[ref];
		useEffect(() => {
			if (known) session.lookup(ref);
		}, [
			ref,
			known,
			state.epoch,
			chip === void 0
		]);
		useRetry(known ? ref : void 0, chip?.retryAt);
		if (!known) return /* @__PURE__ */ React.createElement(React.Fragment, null, text);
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
		const task = chip?.task;
		const mismatch = task && (task.number !== Number(digits) || prefix !== "ATOLL" && task.key !== `${prefix}-${task.number}`);
		if (!task || mismatch) {
			const title = task === null || mismatch ? "No Atoll task with this key" : !chip || chip.loading ? "Loading…" : void 0;
			return /* @__PURE__ */ React.createElement("span", {
				style: base,
				title
			}, text);
		}
		const url = atollUrl(task.url);
		return /* @__PURE__ */ React.createElement("a", {
			href: url ?? void 0,
			target: "_blank",
			rel: "noreferrer",
			onClick: (e) => {
				if (url && canOpen(url) && open(url)) e.preventDefault();
			},
			style: base,
			title: `${task.title.trim()}\n${task.statusLabel} · ${assigneeText(task)}`
		}, /* @__PURE__ */ React.createElement(Dot, { color: task.statusColor }), /* @__PURE__ */ React.createElement("span", { style: { fontWeight: 600 } }, text), /* @__PURE__ */ React.createElement("span", { style: { color: subtle } }, task.statusLabel));
	}
	/** A link of another workspace stays a plain link. */
	function matchesLink(url) {
		const link = parseLink(url);
		const { me } = session.snapshot();
		return Boolean(link && (!me || me.organization.slug === link.org));
	}
	function LinkCard({ url }) {
		const state = useSession();
		const link = parseLink(url);
		const mine = Boolean(link && state.me && state.me.organization.slug === link.org);
		const chip = link ? state.chips[link.number] : void 0;
		useEffect(() => {
			if (state.phase === "not_connected") session.check();
		}, []);
		useEffect(() => {
			if (mine) session.lookup(link.number);
		}, [
			url,
			mine,
			state.epoch,
			chip === void 0
		]);
		useRetry(mine ? link.number : void 0, chip?.retryAt);
		if (!state.me) return state.phase === "not_connected" || state.phase === "access_removed" || state.phase === "no_read" ? /* @__PURE__ */ React.createElement(DisconnectedLinkCard, null) : /* @__PURE__ */ React.createElement(React.Fragment, null, url);
		if (!link || !mine) return /* @__PURE__ */ React.createElement(React.Fragment, null, url);
		const muted = {
			fontSize: 13,
			color: subtle
		};
		const task = chip?.task;
		if (task === null || task && (String(task.number) !== link.number || task.project?.slug !== link.slug)) return /* @__PURE__ */ React.createElement("div", { style: muted }, "Atoll task #", link.number, " was not found.");
		if (!task) return chip && !chip.loading ? /* @__PURE__ */ React.createElement(React.Fragment, null, url) : /* @__PURE__ */ React.createElement("div", { style: muted }, "Loading Atoll task #", link.number, "…");
		return /* @__PURE__ */ React.createElement(TaskCard, { task });
	}
	/** The task panel opens only for a connected person's own workspace. */
	function matchesPanel(url) {
		return Boolean(session.snapshot().me) && matchesLink(url);
	}
	return {
		Dot,
		TaskCard,
		keysVersion,
		matchKeys,
		IssueChip,
		matchesLink,
		LinkCard,
		matchesPanel
	};
}
// src/me/board.tsx
var PROJECT_KEY = "com.vmgdigital.atoll.boardProjectId";
var REFRESH_MS = 6e4;
var ownerOf = (me) => `${me.member.id}/${me.organization.id}/`;
function forgetProject() {
	try {
		globalThis.localStorage?.removeItem(PROJECT_KEY);
	} catch {}
}
/** The project this person chose, or "". Any other stored value is removed. */
function readProject(me) {
	try {
		const saved = globalThis.localStorage?.getItem(PROJECT_KEY);
		if (!saved) return "";
		if (saved.startsWith(ownerOf(me))) return saved.slice(ownerOf(me).length);
	} catch {
		return "";
	}
	forgetProject();
	return "";
}
function writeProject(me, id) {
	try {
		globalThis.localStorage?.setItem(PROJECT_KEY, ownerOf(me) + id);
	} catch {}
}
function createBoard(React, deps) {
	const { useEffect, useSyncExternalStore } = React;
	const { session } = deps;
	const { Dot, TaskCard } = deps.chips;
	session.onLeave(forgetProject);
	session.subscribe(() => {
		const { me } = session.snapshot();
		if (me) readProject(me);
	});
	return function Board({ open }) {
		const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
		const { board, search } = state;
		const projects = state.projects.items ?? [];
		const saved = state.me ? readProject(state.me) : "";
		const projectId = [board.projectId, saved].find((id) => projects.some((p) => p.id === id)) ?? projects[0]?.id;
		useEffect(() => {
			if (projectId) session.showBoard(projectId, board.closed);
		}, [
			projectId,
			board.closed,
			state.epoch
		]);
		useEffect(() => {
			const timer = setInterval(() => {
				if (document.visibilityState === "visible") session.loadBoard(true);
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
		const columns = board.statuses.filter((s) => board.closed || s.stage !== "done").map((s) => ({
			key: s.key,
			label: s.label,
			color: s.color
		}));
		const grouped = /* @__PURE__ */ new Map();
		for (const task of items) {
			if (!board.statuses.some((s) => s.key === task.status) && !columns.some((c) => c.key === task.status)) columns.push({
				key: task.status,
				label: task.statusLabel,
				color: task.statusColor
			});
			if (filter && !`${task.key} ${task.title} ${assigneeText(task)}`.toLowerCase().includes(filter)) continue;
			grouped.set(task.status, [...grouped.get(task.status) ?? [], task]);
		}
		for (const list of grouped.values()) list.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
		const control = {
			border,
			borderRadius: 6,
			background: "transparent",
			color: "inherit"
		};
		const projectUrl = board.project ? atollUrl(board.project.url) : null;
		const failed = /* @__PURE__ */ React.createElement("p", null, "Atoll could not load this list.");
		return /* @__PURE__ */ React.createElement("div", { style: {
			display: "flex",
			flexDirection: "column",
			gap: 12
		} }, /* @__PURE__ */ React.createElement("div", { style: {
			display: "flex",
			gap: 8,
			alignItems: "center",
			flexWrap: "wrap"
		} }, /* @__PURE__ */ React.createElement("select", {
			"aria-label": "Project",
			value: projectId ?? "",
			onChange: (e) => {
				const id = e.currentTarget.value;
				if (state.me) writeProject(state.me, id);
				session.pickBoard(id, board.closed);
			},
			style: {
				...control,
				padding: "4px 6px"
			}
		}, projects.map((p) => /* @__PURE__ */ React.createElement("option", {
			key: p.id,
			value: p.id
		}, p.name, " (", p.keyPrefix, ")"))), /* @__PURE__ */ React.createElement("input", {
			"aria-label": "Filter this board",
			value: board.filter,
			onChange: (e) => session.setFilter(e.currentTarget.value),
			placeholder: "Filter this board",
			style: {
				...control,
				padding: "4px 8px",
				minWidth: 160
			}
		}), /* @__PURE__ */ React.createElement("input", {
			"aria-label": "Search all Atoll tasks",
			value: board.query,
			maxLength: 200,
			onChange: (e) => session.setQuery(e.currentTarget.value),
			placeholder: "Search all Atoll tasks",
			style: {
				...control,
				padding: "4px 8px",
				minWidth: 200
			}
		}), /* @__PURE__ */ React.createElement("label", { style: {
			fontSize: 13,
			display: "inline-flex",
			gap: 4,
			alignItems: "center"
		} }, /* @__PURE__ */ React.createElement("input", {
			type: "checkbox",
			checked: board.closed,
			onChange: (e) => {
				if (projectId) session.pickBoard(projectId, e.currentTarget.checked);
			}
		}), " Show Done"), projectUrl ? /* @__PURE__ */ React.createElement("a", {
			href: projectUrl,
			target: "_blank",
			rel: "noreferrer",
			style: {
				fontSize: 13,
				marginLeft: "auto"
			}
		}, "Open in Atoll ↗") : null), state.projects.failed || board.failed ? failed : null, results ? /* @__PURE__ */ React.createElement("div", { style: {
			display: "grid",
			gap: 8,
			maxWidth: 640
		} }, results.failed ? failed : /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 13,
			color: subtle
		} }, results.items.length ? `${results.items.length} results` : "No results"), results.items?.map((task) => /* @__PURE__ */ React.createElement(TaskCard, {
			key: task.id,
			task,
			onOpen: () => open(task.id)
		}))) : /* @__PURE__ */ React.createElement("div", { style: {
			display: "flex",
			gap: 12,
			overflowX: "auto",
			alignItems: "flex-start"
		} }, board.loading && !board.items ? /* @__PURE__ */ React.createElement("div", { style: { color: subtle } }, "Loading board…") : null, board.items ? columns.map((c) => {
			const list = grouped.get(c.key) ?? [];
			return /* @__PURE__ */ React.createElement("div", {
				key: c.key,
				style: {
					width: 280,
					flex: "none",
					display: "flex",
					flexDirection: "column",
					gap: 8
				}
			}, /* @__PURE__ */ React.createElement("div", { style: {
				display: "flex",
				alignItems: "center",
				gap: 6,
				fontSize: 13,
				fontWeight: 600,
				padding: "4px 0"
			} }, /* @__PURE__ */ React.createElement(Dot, { color: c.color }), " ", c.label, /* @__PURE__ */ React.createElement("span", { style: {
				color: subtle,
				fontWeight: 400
			} }, list.length)), list.map((task) => /* @__PURE__ */ React.createElement(TaskCard, {
				key: task.id,
				task,
				compact: true,
				onOpen: () => open(task.id)
			})));
		}) : null), !results && board.items && board.total > board.items.length ? /* @__PURE__ */ React.createElement("div", { style: {
			fontSize: 12,
			color: subtle
		} }, "Shows the newest ", board.items.length, " of ", board.total, " tasks.") : null);
	};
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
/** Stored by earlier versions. Removed at start, never read. */
var OLD_KEYS = ["com.vmgdigital.atoll.proxyToken", "com.vmgdigital.atoll.lastProject"];
var ICON = "data:image/svg+xml;utf8," + encodeURIComponent("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"#7C83F7\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><rect x=\"3\" y=\"4\" width=\"5\" height=\"16\" rx=\"1.5\"/><rect x=\"10\" y=\"4\" width=\"5\" height=\"10\" rx=\"1.5\"/><rect x=\"17\" y=\"4\" width=\"4\" height=\"6\" rx=\"1.5\"/></svg>");
function apply(ctx) {
	const React = ctx.react;
	for (const key of OLD_KEYS) try {
		globalThis.localStorage?.removeItem(key);
	} catch {}
	const host = ctx.host;
	const connection = connectionFrom(React, host);
	const page = {
		id: "board",
		title: "Atoll",
		primary: true,
		layout: "workspace",
		icon: ICON
	};
	const card = {
		id: "atoll",
		title: "Atoll",
		personal: true
	};
	if (!connection) {
		const UnsupportedView = unsupportedView(React);
		ctx.settingsCards.register({
			...card,
			component: UnsupportedView
		});
		ctx.pages.register({
			...page,
			component: UnsupportedView
		});
		return;
	}
	const client = createAtollClient({ request: (input) => host.request(input) });
	const session = createSession({
		client,
		connection
	});
	const screens = createScreens(React, {
		session,
		client,
		connection,
		now: () => Date.now(),
		codesUrl: "https://atollhq.com/buzz/connect",
		manageCodesUrl: "https://atollhq.com/buzz/connect?view=codes"
	});
	const chips = createChips(React, {
		session,
		DisconnectedLinkCard: screens.DisconnectedLinkCard
	});
	const Board = createBoard(React, {
		session,
		chips
	});
	const board = (open) => /* @__PURE__ */ React.createElement(Board, { open });
	ctx.effect(() => () => session.dispose());
	ctx.effect(() => session.watch());
	ctx.effect(() => {
		let registration = null;
		let wanted = null;
		let pending = Promise.resolve();
		let stopped = false;
		const sync = () => {
			const next = stopped ? null : chips.keysVersion();
			if (next === wanted) return;
			wanted = next;
			pending = pending.then(async () => {
				const old = registration;
				registration = null;
				await old?.dispose();
				if (wanted !== next || next === null) return;
				registration = ctx.inject(["conversation"], (scope) => {
					scope.conversation.registerInline({
						id: "atoll-issue-key",
						title: "Atoll task keys",
						matches: chips.matchKeys,
						component: ({ text, open, canOpen }) => /* @__PURE__ */ React.createElement(chips.IssueChip, {
							text,
							open,
							canOpen
						})
					});
				});
			}).catch(() => {});
		};
		const stop = session.subscribe(sync);
		sync();
		return () => {
			stopped = true;
			stop();
			sync();
			return pending;
		};
	});
	ctx.conversation.registerLink({
		id: "atoll-issue-link",
		title: "Atoll task links",
		matches: chips.matchesLink,
		component: chips.LinkCard
	});
	function TaskPanel({ target }) {
		const link = parseLink(target);
		return link ? /* @__PURE__ */ React.createElement(screens.TaskView, {
			taskRef: `${link.slug}/${link.number}`,
			org: link.org
		}) : /* @__PURE__ */ React.createElement("section", null, "Not an Atoll task link.");
	}
	ctx.panels.register({
		id: "atoll-task",
		title: "Atoll task",
		matches: chips.matchesPanel,
		deferUntilShown: true,
		component: TaskPanel
	});
	ctx.settingsCards.register({
		...card,
		component: () => /* @__PURE__ */ React.createElement(screens.SettingsView, null)
	});
	ctx.pages.register({
		...page,
		component: () => /* @__PURE__ */ React.createElement(screens.AtollPage, { board })
	});
	session.check();
}
export { apply, inject };
