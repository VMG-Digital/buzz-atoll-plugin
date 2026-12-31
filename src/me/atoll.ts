// The real AtollClient over Buzz's host.request. Nothing is logged, and no text of an error
// from Atoll or Buzz leaves this file.
import type { HostResponse } from "@buzz/author";
import type { AtollClient, ReadOptions } from "./client";
import { SLOT, type SlotRequest } from "./host";
import {
  ClientError, type Action, type ActorType, type Answers, type BoardProject, type Decision, type DecisionDetail,
  type GivenAnswer, type Me, type Page, type Person, type Priority, type Project, type ProjectRef, type Question,
  type Status, type Task, type TaskDetail,
} from "./types";

const BASE = "https://atollhq.com/api/chat/v1";
const MAX_PAGES = 5;
/** Chips, link cards and the automatic board refresh: at most this many a rolling minute. */
export const BACKGROUND_LIMIT = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TASK_REF = /^(?:[A-Z][A-Z0-9]*-\d{1,7}|\d{1,7})$/;
const COLOR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

// ---------------------------------------------------------------------------
// Parsers. Each checks the types that are used and drops every other field.

class WrongShape extends Error {}
function wrong(): never {
  throw new WrongShape();
}
type Parse<T> = (value: unknown) => T;

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : wrong();
const str: Parse<string> = (value) => (typeof value === "string" ? value : wrong());
const bool: Parse<boolean> = (value) => (typeof value === "boolean" ? value : wrong());
const int: Parse<number> = (value) => (Number.isInteger(value) && (value as number) >= 0 ? (value as number) : wrong());
const optional = <T>(parse: Parse<T>): Parse<T | null> => (value) => (value === null || value === undefined ? null : parse(value));
/** For a key that Atoll always sends: null is a value, a missing key is not. */
const nullable = <T>(parse: Parse<T>): Parse<T | null> => (value) => (value === null ? null : parse(value));
const list = <T>(parse: Parse<T>): Parse<T[]> => (value) => (Array.isArray(value) ? value.map(parse) : wrong());

/** It goes into a style, where anything else (a url(...)) could load a remote address. */
const color = (value: unknown) => (typeof value === "string" && COLOR.test(value) ? value : null);
const actorType = (value: unknown): ActorType => {
  const type = str(value);
  return type === "agent" || type === "integration" ? type : "human";
};
const name = optional(str);
const actor = (value: unknown) => {
  const v = record(value);
  return { name: name(v.name), type: actorType(v.type) };
};
const person: Parse<Person> = (value) => ({ id: str(record(value).id), ...actor(value) });

const projectRef: Parse<ProjectRef> = (value) => {
  const v = record(value);
  return { id: str(v.id), name: str(v.name), slug: str(v.slug) };
};
const project: Parse<Project> = (value) => {
  const v = record(value);
  return { ...projectRef(v), keyPrefix: str(v.keyPrefix), url: str(v.url) };
};
const boardProject: Parse<BoardProject> = (value) => ({ ...project(value), archived: bool(record(value).archived) });

const status: Parse<Status> = (value) => {
  const v = record(value);
  return { key: str(v.key), label: str(v.label), color: color(v.color), stage: str(v.stage) };
};

const priorityValue: Parse<Priority> = (value) =>
  value === 0 || value === 1 || value === 2 || value === 3 ? value : wrong();
const priority = optional(priorityValue);

const task: Parse<Task> = (value) => {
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
    version: str(v.version),
  };
};

const taskDetail = (value: unknown): TaskDetail => {
  const v = record(value);
  const subIssues = record(v.subIssues);
  return {
    task: task(v),
    description: optional(str)(v.description) ?? "",
    descriptionTruncated: bool(v.descriptionTruncated),
    labels: list(str)(v.labels),
    subtasks: { total: int(subIssues.total), done: int(subIssues.done) },
    comments: list((raw) => {
      const c = record(raw);
      return {
        id: str(c.id),
        author: c.author === null ? null : name(record(c.author).name),
        createdAt: str(c.createdAt),
        body: str(c.body),
        bodyTruncated: bool(c.bodyTruncated),
      };
    })(v.comments),
    commentCount: int(v.commentCount),
    statuses: [],
    members: [],
  };
};

const decision: Parse<Decision> = (value) => {
  const v = record(value);
  const about = record(v.task);
  const type = str(v.type);
  return {
    id: str(v.id),
    revisionId: str(v.revisionId),
    // A type this version does not know is treated like an approval: Atoll only.
    type: type === "normal" || type === "multi_select" ? type : "approval",
    title: str(v.title),
    summary: optional(str)(v.summary) ?? "",
    task: { id: str(about.id), key: optional(str)(about.key), title: str(about.title) },
    project: optional(projectRef)(v.project),
    askedBy: actor(v.askedBy),
    createdAt: str(v.createdAt),
    url: str(v.url),
  };
};

const question: Parse<Question> = (value) => {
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
      return { value: str(o.value), label: str(o.label), recommended: o.recommended === true };
    })(v.options),
    maxLength: optional(int)(v.maxLength),
  };
};

const decisionDetail = (value: unknown): DecisionDetail => {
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
    questions: list(question)(v.questions),
  };
};

const me: Parse<Me> = (value) => {
  const v = record(value);
  const member = record(v.member);
  const organization = record(v.organization);
  return {
    member: { id: str(member.id), name: name(member.name) },
    organization: { id: str(organization.id), name: str(organization.name), slug: str(organization.slug) },
    actions: list(str)(v.actions).filter((a): a is Action => a === "read" || a === "edit_tasks" || a === "answer_asks"),
    expiresAt: str(v.expiresAt),
  };
};

/** The task of a change reply has only these fields. Only the version is used. */
const changedTask = (value: unknown) => {
  const v = record(value);
  str(v.status);
  nullable(priorityValue)(v.priority);
  nullable(str)(v.dueDate);
  list(str)(v.assigneeIds);
  str(v.updatedAt);
  return { id: str(v.id), version: str(v.version) };
};

const givenAnswer: Parse<GivenAnswer> = (value) => {
  const v = record(value);
  const answers: Answers = {};
  for (const [id, raw] of Object.entries(record(v.answers))) {
    const entry = record(raw);
    const comment = optional(str)(entry.comment);
    answers[id] = { value: optional(str)(entry.value) ?? "", ...(comment ? { comment } : {}) };
  }
  return { by: actor(v.answeredBy).name, at: str(v.answeredAt), answers, comment: optional(str)(v.comment) };
};

/** The answer in the reply of a write, which is complete: the one of `already_answered` may not be. */
const storedAnswer = (v: Record<string, unknown>) => {
  givenAnswer(v);
  const by = record(v.answeredBy);
  nullable(str)(by.name);
  nullable(str)(v.comment);
  for (const raw of Object.values(record(v.answers))) {
    const entry = record(raw);
    if (typeof entry.value !== "string" && typeof entry.comment !== "string") wrong();
  }
};

// ---------------------------------------------------------------------------
// Errors

function retryAfter(headers: Readonly<Record<string, string>>, now: number): number {
  const value = Object.entries(headers).find(([key]) => key.toLowerCase() === "retry-after")?.[1]?.trim() ?? "";
  // Seconds, or an HTTP date, which starts with a day name.
  const wait = /^\d+$/.test(value) ? Number(value) * 1000 : /^[A-Za-z]{3}/.test(value) ? Date.parse(value) - now : NaN;
  return now + Math.min(Math.max(Number.isNaN(wait) ? 60_000 : wait, 1000), 15 * 60_000);
}

function errorOf(response: HostResponse, write: boolean, now: number): ClientError {
  let body: Record<string, unknown> = {};
  try { body = record(JSON.parse(response.body)); } catch { /* No code. */ }
  const code = typeof body.code === "string" ? body.code : "";
  const { status: http } = response;
  const as = (kind: ClientError["kind"]) => new ClientError(kind);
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
      let answer: GivenAnswer | undefined;
      try { answer = givenAnswer(body.answer); } catch { /* The code may not read it. */ }
      return new ClientError("answered", { answer });
    }
    return as("invalid");
  }
  if (http === 400) return as(code === "invalid_change" || code === "invalid_answer" ? "rejected" : "invalid");
  if (http > 400 && http < 500) return as("invalid");
  if (http === 503 && code === "rate_limit_check_failed") return as("offline");
  return as(write ? "unknown" : "offline");
}

// ---------------------------------------------------------------------------

export function createAtollClient(deps: {
  request(input: SlotRequest): Promise<HostResponse>;
  now?: () => number;
}): AtollClient {
  const now = deps.now ?? (() => Date.now());
  /** After a 429 nothing of that kind is sent until this time. */
  const blocked = { read: 0, write: 0 };
  let background: number[] = [];

  async function call<T>(
    method: "GET" | "PATCH" | "POST",
    path: string,
    parse: Parse<T>,
    options: ReadOptions & { body?: unknown } = {},
  ): Promise<T> {
    const write = method !== "GET";
    const limit = write ? "write" : "read";
    if (now() < blocked[limit]) throw new ClientError("limited", { retryAt: blocked[limit] });
    if (options.background) {
      background = background.filter((at) => now() - at < 60_000);
      if (background.length >= BACKGROUND_LIMIT) throw new ClientError("limited", { retryAt: background[0] + 60_000 });
      background.push(now());
    }
    let response: HostResponse;
    try {
      response = await deps.request({
        url: `${BASE}${path}`,
        method,
        headers: options.body === undefined
          ? { Accept: "application/json" }
          : { Accept: "application/json", "Content-Type": "application/json" },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        secretSlot: SLOT,
        timeoutMs: 20_000,
      });
    } catch (error) {
      const unsent = error instanceof Error && error.message.endsWith("nothing was sent");
      throw new ClientError(write && !unsent ? "unknown" : "offline");
    }
    if (response.status !== 200) {
      const error = errorOf(response, write, now());
      if (error.kind === "limited") blocked[limit] = Math.max(blocked[limit], error.retryAt!);
      throw error;
    }
    try {
      return parse(JSON.parse(response.body));
    } catch {
      throw new ClientError(write ? "unknown" : "offline");
    }
  }

  /** Follows nextOffset for a few pages. A list can change between two of them. */
  async function pages<T extends object, E = Record<string, never>>(
    path: string,
    key: string,
    limit: number,
    parse: Parse<T>,
    id: (item: T) => string,
    options: ReadOptions = {},
    query = "",
    extra: Parse<E> = () => ({}) as E,
  ): Promise<Page<T> & E> {
    const items = new Map<string, T>();
    let offset = 0;
    let total = 0;
    let more = {} as E;
    for (let page = 0; page < MAX_PAGES; page++) {
      const data = await call("GET", `${path}?${query}limit=${limit}&offset=${offset}`, (value) => {
        const v = record(value);
        return { items: list(parse)(v[key]), total: int(v.total), next: optional(int)(v.nextOffset), extra: extra(v) };
      }, options);
      for (const item of data.items) items.set(id(item), item);
      total = data.total;
      more = data.extra;
      if (data.next === null || data.next <= offset) break;
      offset = data.next;
    }
    return { ...more, items: [...items.values()], total: Math.max(total, items.size) };
  }

  /** Only a UUID goes into a path as an id. */
  const uuid = (value: string) => {
    if (!UUID.test(value)) throw new ClientError("not_found");
    return value;
  };
  const taskRef = (value: string) => {
    if (!UUID.test(value) && !TASK_REF.test(value)) throw new ClientError("not_found");
    return encodeURIComponent(value);
  };
  const byId = (item: { id: string }) => item.id;
  const one = (ref: string, options?: ReadOptions) =>
    call("GET", `/tasks/${taskRef(ref)}`, (value) => taskDetail(record(value).task), options);
  const statuses = async (projectId: string, options?: ReadOptions) =>
    (await pages(`/projects/${uuid(projectId)}/statuses`, "statuses", 100, status, (s) => s.key, options)).items;

  return {
    me: async (options) => call("GET", "/me", me, options),
    decisions: async () => pages("/decisions", "decisions", 50, decision, byId),
    decision: async (askId) =>
      call("GET", `/decisions/${uuid(askId)}`, (value) => {
        const detail = decisionDetail(record(value).decision);
        return detail.decision.id === askId ? detail : wrong();
      }),
    assigned: async () => pages("/tasks/assigned", "tasks", 100, task, byId),
    async task(ref) {
      const detail = await one(ref);
      if (UUID.test(ref) && detail.task.id !== ref) throw new ClientError("offline");
      const { project: inProject, canEdit } = detail.task;
      if (!inProject || !canEdit) return detail;
      const [own, members] = await Promise.all([
        statuses(inProject.id),
        pages(`/projects/${uuid(inProject.id)}/assignees`, "assignees", 100, person, byId),
      ]);
      return { ...detail, statuses: own, members: members.items };
    },
    lookup: async (ref) => (await one(ref, { background: true })).task,
    projects: async (options) => pages("/projects", "projects", 100, project, byId, options),
    board: async (projectId, closed, options) =>
      pages(`/projects/${uuid(projectId)}/board`, "tasks", 100, task, byId, options, `closed=${closed}&`, (value) => ({
        project: boardProject(record(value).project),
      })),
    statuses: async (projectId, options) => statuses(projectId, options),
    search: async (query) => pages("/tasks/search", "tasks", 50, task, byId, {}, `q=${encodeURIComponent(query)}&`),
    updateTask: async ({ expected, taskId, version, change, key }) =>
      call("PATCH", `/tasks/${uuid(taskId)}`, (value) => {
        const v = record(value);
        const changed = changedTask(v.task);
        if (changed.id !== taskId) wrong();
        return { version: changed.version, repeated: bool(v.repeated) };
      }, { body: { expected, idempotencyKey: key, version, changes: change } }),
    answer: async ({ expected, askId, revisionId, answers, key }) =>
      call("POST", `/decisions/${uuid(askId)}/answer`, (value) => {
        const v = record(value);
        const stored = record(v.answer);
        if (stored.askId !== askId || stored.revisionId !== revisionId) wrong();
        storedAnswer(stored);
        bool(v.repeated);
      }, { body: { expected, idempotencyKey: key, revisionId, answers } }),
  };
}
