// A pretend Atoll server and Buzz host with invented data, for tests and the local preview only.
// The plugin build must never import this file. It follows the Atoll contract, and it refuses
// what Buzz would refuse for the credential slot of manifest.json.
import type * as ReactTypes from "react";
import type { HostResponse } from "@buzz/author";
import type { AtollHost, SlotRequest } from "./host";
import type { Action, Answers, ActorType, Priority } from "./types";

/** 29 December 2026, 10:42 local time. */
export const FAKE_NOW = new Date(2026, 11, 29, 10, 42).getTime();

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const ID = {
  robin: uuid(1), kim: uuid(2), scout: uuid(3), dana: uuid(4),
  example: uuid(10), second: uuid(11),
  website: uuid(20), newsletter: uuid(21), shop: uuid(22),
  task183: uuid(183), task190: uuid(190), task207: uuid(207), task211: uuid(211), task220: uuid(220), otherTask207: uuid(9207),
  task176: uuid(176), task198: uuid(198), task214: uuid(214), task230: uuid(230),
  d176: uuid(1176), d198: uuid(1198), d214: uuid(1214), d230: uuid(1230), d240: uuid(1240),
};

export type PersonName = "robin" | "kim" | "dana";

type Member = { id: string; name: string | null; type: ActorType; org: string };
type Org = { id: string; name: string; slug: string };
export type FakeProject = { id: string; org: string; name: string; slug: string; keyPrefix: string; canEdit: boolean; archived: boolean };
export type FakeStatus = { key: string; label: string; color: string | null; stage: string };
export type FakeTask = {
  id: string; org: string; number: number; title: string; projectId: string | null; status: string;
  priority: Priority | null; dueDate: string | null; assignees: string[]; canEdit: boolean; archived: boolean;
  version: number; createdAt: string; updatedAt: string; url?: string; description: string;
  descriptionTruncated: boolean; labels: string[]; subIssues: { total: number; done: number };
  comments: { id: string; author: string | null; createdAt: string; body: string; bodyTruncated: boolean }[];
};
export type FakeQuestion = {
  id: string; type: "choice" | "multi" | "yesno" | "approve" | "text"; label: string; help: string | null;
  required: boolean; comment: boolean; options: { value: string; label: string; recommended: boolean }[];
  maxLength: number | null;
};
export type FakeAsk = {
  id: string; for: string; taskId: string; title: string; summary: string; body: string;
  askedBy: { name: string | null; type: ActorType }; createdAt: string; url: string;
  type: "normal" | "approval" | "multi_select"; status: "open" | "answered" | "closed" | "cancelled";
  canAnswer: boolean; revision: number; bodyTruncated: boolean; hasPreview: boolean; questions: FakeQuestion[];
  answer?: { answeredBy: { name: string | null; type: ActorType }; answeredAt: string; answers: Answers; comment: string | null };
};

export type Route =
  | "me" | "projects" | "board" | "statuses" | "assignees" | "assigned" | "search" | "task" | "decisions" | "decision"
  | "updateTask" | "answer";

/**
 * offline and unknown: host.request rejects, before or after the request left. The others are answers:
 * access 401, no_action/wrong_owner/forbidden/needs_atoll 403, not_found 404, changed/answered/closed/
 * sub_issues/refused/reused 409, rejected/invalid 400, limited 429, busy and unavailable 503, server 500,
 * broken is a 200 that is not JSON.
 */
export type Failure =
  | "access" | "offline" | "unknown" | "no_action" | "wrong_owner" | "forbidden" | "needs_atoll" | "not_found"
  | "changed" | "answered" | "closed" | "sub_issues" | "refused" | "reused" | "rejected" | "invalid" | "limited"
  | "busy" | "unavailable" | "server" | "broken";

export type Call = { route: Route; method: string; path: string; query: URLSearchParams; body: any; ref: string };

const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
const version = (n: number) => n.toString(16).padStart(16, "0");

const STATUSES: FakeStatus[] = [
  { key: "todo", label: "To do", color: "#9ca3af", stage: "human" },
  { key: "in_progress", label: "In progress", color: "#3b82f6", stage: "agent" },
  { key: "review", label: "Review", color: "#f59e0b", stage: "human" },
  { key: "done", label: "Done", color: "#22a06b", stage: "done" },
];

function initialData() {
  const orgs: Org[] = [
    { id: ID.example, name: "Example Studio", slug: "example" },
    { id: ID.second, name: "Second Studio", slug: "second" },
  ];
  const members: Member[] = [
    { id: ID.robin, name: "Robin Vale", type: "human", org: ID.example },
    { id: ID.kim, name: "Kim Sand", type: "human", org: ID.example },
    { id: ID.scout, name: "Scout", type: "agent", org: ID.example },
    { id: ID.dana, name: "Dana Moss", type: "human", org: ID.second },
  ];
  const projects: FakeProject[] = [
    { id: ID.website, org: ID.example, name: "Website", slug: "website", keyPrefix: "EX", canEdit: true, archived: false },
    { id: ID.newsletter, org: ID.example, name: "Newsletter", slug: "newsletter", keyPrefix: "EX", canEdit: true, archived: false },
    { id: ID.shop, org: ID.second, name: "Website", slug: "website", keyPrefix: "EX", canEdit: true, archived: false },
  ];
  const task = (
    id: string, number: number, title: string, projectId: string, status: string, priority: Priority | null,
    dueDate: string | null, assignee: string, more: Partial<FakeTask> = {},
  ): FakeTask => ({
    id, org: ID.example, number, title, projectId, status, priority, dueDate, assignees: assignee ? [assignee] : [], canEdit: true,
    archived: false, version: 1, createdAt: at(1, 9, number % 60), updatedAt: at(28, 9), description: "",
    descriptionTruncated: false, labels: [], subIssues: { total: 0, done: 0 }, comments: [], ...more,
  });
  const tasks: FakeTask[] = [
    task(ID.task207, 207, "Write the text for the start page", ID.website, "in_progress", 1, "2026-12-26", ID.robin, {
      description: "One short headline, two sentences and one button. Use the words that customers use.",
      labels: ["Text"],
      subIssues: { total: 3, done: 1 },
      comments: [
        { id: uuid(301), author: "Kim Sand", createdAt: at(22, 14, 10), body: "The headline from the old page works well. Can we keep it?", bodyTruncated: false },
        { id: uuid(302), author: "Robin Vale", createdAt: at(22, 15, 2), body: "Yes. I will keep it.", bodyTruncated: false },
      ],
    }),
    task(ID.task211, 211, "Choose three photos for the January issue", ID.newsletter, "todo", 2, "2027-01-02", ID.robin),
    task(ID.task190, 190, "Check the contact form on a phone", ID.website, "review", 3, "2027-01-14", ID.robin),
    task(ID.task183, 183, "Collect old links that need a new address", ID.website, "todo", null, null, ID.robin),
    task(ID.task220, 220, "Clean up the newsletter address list", ID.newsletter, "todo", 2, "2027-01-05", ID.kim),
    // The tasks the asks are about.
    task(ID.task214, 214, "Build the summary email", ID.website, "in_progress", 2, null, ""),
    task(ID.task198, 198, "Update the price page", ID.website, "review", 2, null, ""),
    task(ID.task176, 176, "Send the first issue", ID.newsletter, "todo", 2, null, ""),
    task(ID.task230, 230, "Plan the first issue", ID.newsletter, "todo", 2, null, ""),
    // Numbers repeat between workspaces.
    task(ID.otherTask207, 207, "Order new business cards", ID.shop, "todo", 2, null, ID.dana, { org: ID.second }),
  ];
  const choice = (): FakeQuestion => ({
    id: "q1", type: "choice", label: "Choose one", help: null, required: true, comment: false, maxLength: null,
    options: [
      { value: "weekly", label: "Each Monday", recommended: true },
      { value: "daily", label: "Each day", recommended: false },
      { value: "manual", label: "Only when I ask for it", recommended: false },
      { value: "other", label: "Other: I'll describe my answer", recommended: false },
    ],
  });
  const scout = { name: "Scout", type: "agent" as const };
  const ask = (
    id: string, forMember: string, taskId: string, number: number, project: string, title: string, createdAt: string,
    type: FakeAsk["type"], body: string, questions: FakeQuestion[], org = "example",
  ): FakeAsk => ({
    id, for: forMember, taskId, title, summary: title, body, askedBy: scout, createdAt, type, status: "open",
    canAnswer: true, revision: 1, bodyTruncated: false, hasPreview: false, questions,
    url: `https://atollhq.com/${org}/projects/${project}/issues/${number}`,
  });
  const asks: FakeAsk[] = [
    ask(ID.d214, ID.robin, ID.task214, 214, "website", "How often should the summary email go out?",
      new Date(FAKE_NOW - 12 * 60_000).toISOString(), "normal",
      "The email lists finished tasks. I cannot build the schedule until I know how often it goes out.", [choice()]),
    ask(ID.d198, ID.robin, ID.task198, 198, "website", "Release the new price page?", at(28, 15), "approval",
      "The new price page is ready.", [{ ...choice(), type: "approve", label: "Release it?" }]),
    { ...ask(ID.d176, ID.robin, ID.task176, 176, "newsletter", "Which countries should get the first issue?", at(27, 9), "multi_select",
      "Pick all countries that should get it.", [{ ...choice(), type: "multi", label: "Countries" }]), askedBy: { name: "Kim Sand", type: "human" } },
    ask(ID.d230, ID.kim, ID.task230, 230, "newsletter", "Which day should the first issue go out?", at(28, 11), "normal",
      "The issue is ready.", [{ id: "q1", type: "text", label: "Your answer", help: null, required: true, comment: false, options: [], maxLength: null }]),
    ask(ID.d240, ID.dana, ID.otherTask207, 207, "website", "Which paper for the cards?", at(28, 12), "normal",
      "Two printers answered.", [choice()], "second"),
  ];
  return { orgs, members, projects, tasks, asks, statuses: STATUSES };
}

const ROUTES: [string, RegExp, Route, number?, number?][] = [
  ["GET", /^me$/, "me"],
  ["GET", /^projects$/, "projects", 50, 100],
  ["GET", /^projects\/([^/]+)\/board$/, "board", 50, 100],
  ["GET", /^projects\/([^/]+)\/statuses$/, "statuses", 100, 100],
  ["GET", /^projects\/([^/]+)\/assignees$/, "assignees", 100, 100],
  ["GET", /^tasks\/assigned$/, "assigned", 25, 100],
  ["GET", /^tasks\/search$/, "search", 25, 50],
  ["GET", /^tasks\/([^/]+)$/, "task"],
  ["GET", /^decisions$/, "decisions", 25, 50],
  ["GET", /^decisions\/([^/]+)$/, "decision"],
  ["PATCH", /^tasks\/([^/]+)$/, "updateTask"],
  ["POST", /^decisions\/([^/]+)\/answer$/, "answer"],
];

const BASE = "https://atollhq.com/api/chat/v1/";
const HEADERS = ["accept", "content-type", "idempotency-key"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^[A-Za-z0-9_-]{16,100}$/;

class Refusal {
  constructor(readonly status: number, readonly code: string, readonly more: object = {}, readonly headers: Record<string, string> = {}) {}
}
const refuse = (status: number, code: string, more?: object): never => {
  throw new Refusal(status, code, more);
};
const onlyKeys = (value: unknown, required: string[], optional: string[] = [], code = "invalid_request") => {
  if (!value || typeof value !== "object" || Array.isArray(value)) refuse(400, "invalid_request");
  const keys = Object.keys(value as object);
  if (required.some((k) => !keys.includes(k)) || keys.some((k) => !required.includes(k) && !optional.includes(k))) refuse(400, code);
};

export function createFakeServer(
  React: typeof ReactTypes,
  options: { code?: "saved" | "missing" | "unreadable"; now?: () => number } = {},
) {
  const now = options.now ?? (() => FAKE_NOW);
  const failures = new Map<Route | "*", { failure: Failure; times: number; applied: boolean; retryAfter?: string }>();
  const holds = new Map<Route, Promise<void>[]>();
  const repeats = new Map<string, { member: string; target: string; content: string; result: object; at: number }>();
  const used = new Map<string, number[]>();

  const control = {
    ...initialData(),
    /** What Buzz says about the saved code. */
    code: options.code ?? ("saved" as "saved" | "missing" | "unreadable"),
    /** Whose code is saved. Changing it is replacing the code in Buzz's settings. */
    person: "robin" as PersonName,
    /** The saved code has ended or was removed in Atoll. */
    ended: false,
    /** Buzz access is switched off in Atoll. */
    off: false,
    actions: ["read", "edit_tasks", "answer_asks"] as Action[],
    /** To move the same member into another workspace. */
    organizationId: null as string | null,
    entryResult: "saved" as "saved" | "cancelled" | "error",
    clearFails: false,
    statusFails: false,
    /** What the board says there is, for a preview of a board with more tasks than it sends. */
    boardTotal: null as number | null,
    clears: 0,
    openedSettings: 0,
    calls: [] as Call[],
    /** Requests that Buzz would refuse. Tests expect none. */
    violations: [] as string[],

    task: (number: number, org = ID.example) => control.tasks.find((t) => t.number === number && t.org === org)!,
    decision: (id: string) => control.asks.find((a) => a.id === id)!,
    callsOf: (route: Route) => control.calls.filter((c) => c.route === route),
    bodies: (route: Route) => control.callsOf(route).map((c) => c.body),
    /** Make calls fail. "applied": the write is done, then the failure is reported. */
    fail(route: Route | "*", failure: Failure, more: { times?: number; applied?: boolean; retryAfter?: string } = {}) {
      failures.set(route, { failure, times: more.times ?? 1, applied: more.applied ?? false, retryAfter: more.retryAfter });
    },
    recover: () => failures.clear(),
    /** The next call of this route waits. Its reply is fixed when the call is made. */
    hold(route: Route): () => void {
      let release!: () => void;
      const wait = new Promise<void>((resolve) => { release = resolve; });
      holds.set(route, [...(holds.get(route) ?? []), wait]);
      return release;
    },
  };

  const current = () => control.members.find((m) => m.id === ID[control.person])!;
  const orgOf = (member: Member) => control.orgs.find((o) => o.id === (control.organizationId ?? member.org))!;
  const memberOf = (id: string) => control.members.find((m) => m.id === id);
  const found = <T>(value: T | undefined): T => (value === undefined ? refuse(404, "not_found") : value);

  const projectsOf = (member: Member) => control.projects.filter((p) => p.org === member.org);
  const tasksOf = (member: Member) => control.tasks.filter((t) => t.org === member.org);
  const projectUrl = (project: FakeProject) => `https://atollhq.com/${control.orgs.find((o) => o.id === project.org)!.slug}/projects/${project.slug}`;
  const projectView = (p: FakeProject) =>
    ({ id: p.id, name: p.name, slug: p.slug, keyPrefix: p.keyPrefix, url: projectUrl(p), canEdit: p.canEdit && !p.archived });
  const person = (id: string) => {
    const m = memberOf(id);
    return { id, name: m?.name ?? null, type: m?.type ?? "human" };
  };
  const projectOf = (task: FakeTask) => control.projects.find((p) => p.id === task.projectId);
  const editable = (task: FakeTask) => task.canEdit && !task.archived && !projectOf(task)?.archived;

  function taskView(task: FakeTask) {
    const project = projectOf(task);
    const status = control.statuses.find((s) => s.key === task.status);
    return {
      id: task.id,
      number: task.number,
      key: `${project?.keyPrefix ?? "ATOLL"}-${task.number}`,
      title: task.title,
      url: task.url ?? `${project ? projectUrl(project) : "https://atollhq.com"}/issues/${task.number}`,
      project: project ? { id: project.id, name: project.name, slug: project.slug } : null,
      status: task.status,
      statusLabel: status?.label ?? task.status,
      statusColor: status?.color ?? null,
      priority: task.priority,
      dueDate: task.dueDate,
      assignees: task.assignees.slice(0, 50).map(person),
      assigneeCount: task.assignees.length,
      canEdit: editable(task),
      archived: task.archived,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
      version: version(task.version),
    };
  }

  function findTask(member: Member, ref: string): FakeTask {
    const own = tasksOf(member);
    if (UUID.test(ref)) return found(own.find((t) => t.id === ref));
    const key = /^(?:([A-Z][A-Z0-9]*)-|#)?(\d+)$/.exec(ref);
    if (!key) refuse(404, "not_found");
    const matching = own.filter((t) => t.number === Number(key![2])
      && (!key![1] || key![1] === "ATOLL" || projectOf(t)?.keyPrefix === key![1]));
    if (matching.length > 1) refuse(409, "ambiguous_task", { candidates: matching.map((t) => ({ id: t.id, title: t.title })) });
    return found(matching[0]);
  }

  const asksOf = (member: Member) => control.asks.filter((a) => tasksOf(member).some((t) => t.id === a.taskId));

  function askView(ask: FakeAsk) {
    const task = control.tasks.find((t) => t.id === ask.taskId)!;
    const project = projectOf(task);
    return {
      id: ask.id,
      revision: ask.revision,
      revisionId: `revision-${ask.id.slice(-4)}-${ask.revision}`,
      kind: "question",
      type: ask.type,
      title: ask.title,
      summary: ask.summary,
      task: { id: task.id, key: taskView(task).key, title: task.title },
      project: project ? { id: project.id, name: project.name, slug: project.slug } : null,
      askedBy: ask.askedBy,
      createdAt: ask.createdAt,
      url: ask.url,
    };
  }
  const askDetail = (ask: FakeAsk) => ({
    ...askView(ask),
    status: ask.status,
    canAnswer: ask.canAnswer && ask.status === "open",
    answeredBy: ask.answer?.answeredBy ?? null,
    answeredAt: ask.answer?.answeredAt ?? null,
    expiresAt: null,
    body: ask.body,
    bodyTruncated: ask.bodyTruncated,
    hasPreview: ask.hasPreview,
    generalComment: true,
    questions: ask.questions.map((q) => ({ ...q, min: null, max: null, multiline: null })),
  });

  function page(items: unknown[], key: string, query: URLSearchParams, fallback: number, max: number, more: object = {}) {
    const number = (name: string, preset: number) => {
      const raw = query.get(name);
      if (raw === null) return preset;
      return /^\d+$/.test(raw) ? Number(raw) : refuse(400, "invalid_request");
    };
    const limit = number("limit", fallback);
    const offset = number("offset", 0);
    if (limit < 1 || limit > max || offset > 10_000) refuse(400, "invalid_request");
    const next = offset + limit;
    return {
      ...more, [key]: items.slice(offset, next), total: items.length, limit, offset,
      nextOffset: next < items.length && next <= 10_000 ? next : null,
    };
  }

  function repeatOrRun(member: Member, key: unknown, target: string, content: unknown, run: () => object) {
    if (typeof key !== "string" || !KEY.test(key)) refuse(400, "invalid_request");
    const have = repeats.get(key as string);
    const text = JSON.stringify(content);
    if (have && now() - have.at < 24 * 3_600_000) {
      if (have.member !== member.id || have.target !== target || have.content !== text) refuse(409, "idempotency_key_reused");
      return { ...have.result, repeated: true };
    }
    const result = run();
    repeats.set(key as string, { member: member.id, target, content: text, result: structuredClone(result), at: now() });
    return { ...result, repeated: false };
  }

  function expectPerson(member: Member, expected: any) {
    onlyKeys(expected, ["memberId", "organizationId"]);
    if (expected.memberId !== member.id || expected.organizationId !== orgOf(member).id) refuse(403, "wrong_code_owner");
  }

  function updateTask(member: Member, id: string, body: any) {
    if (!UUID.test(id)) refuse(400, "invalid_request");
    if (!control.actions.includes("edit_tasks")) refuse(403, "action_not_allowed");
    onlyKeys(body, ["expected", "idempotencyKey", "version", "changes"]);
    expectPerson(member, body.expected);
    const task = found(tasksOf(member).find((t) => t.id === id));
    if (!editable(task)) refuse(403, "cannot_edit_task");
    const { changes } = body;
    onlyKeys(changes, [], ["status", "priority", "dueDate", "assigneeIds"], "field_not_allowed");
    if (!Object.keys(changes).length) refuse(400, "invalid_request");
    const content = { ...changes, ...(changes.assigneeIds ? { assigneeIds: [...changes.assigneeIds].sort() } : {}) };
    return repeatOrRun(member, body.idempotencyKey, id, content, () => {
      if (body.version !== version(task.version)) refuse(409, "task_changed");
      if ("status" in changes && !control.statuses.some((s) => s.key === changes.status)) refuse(400, "invalid_change");
      if ("priority" in changes && ![0, 1, 2, 3].includes(changes.priority)) refuse(400, "invalid_change");
      if (changes.dueDate !== undefined && changes.dueDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(changes.dueDate)) refuse(400, "invalid_change");
      const ids: string[] | undefined = changes.assigneeIds;
      if (ids && (ids.length > 50 || new Set(ids).size !== ids.length || ids.some((a) => memberOf(a)?.org !== member.org))) {
        refuse(400, "invalid_change");
      }
      if (changes.status === "done" && task.subIssues.done < task.subIssues.total) refuse(409, "open_sub_issues");
      if ("status" in changes) task.status = changes.status;
      if ("priority" in changes) task.priority = changes.priority;
      if ("dueDate" in changes) task.dueDate = changes.dueDate;
      if (ids) task.assignees = [...ids];
      task.version++;
      task.updatedAt = new Date(now()).toISOString();
      return {
        task: {
          id, status: task.status, priority: task.priority, dueDate: task.dueDate,
          assigneeIds: [...task.assignees].sort(), updatedAt: task.updatedAt, version: version(task.version),
        },
      };
    });
  }

  function answer(member: Member, id: string, body: any) {
    if (!control.actions.includes("answer_asks")) refuse(403, "action_not_allowed");
    onlyKeys(body, ["expected", "idempotencyKey", "revisionId", "answers"], ["comment"]);
    expectPerson(member, body.expected);
    const ask = found(asksOf(member).find((a) => a.id === id));
    if (!ask.canAnswer) refuse(403, "cannot_answer");
    if (ask.type === "approval") refuse(403, "approval_needs_atoll", { url: ask.url });
    if (ask.type === "multi_select") refuse(403, "question_needs_atoll", { url: ask.url });
    const comment: string | null = body.comment ?? null;
    const answers: Answers = body.answers;
    const content = { revisionId: body.revisionId, answers: Object.keys(answers).sort().map((q) => [q, answers[q]]), comment };
    return repeatOrRun(member, body.idempotencyKey, id, content, () => {
      const given = () => ({ askId: id, revisionId: askView(ask).revisionId, ...ask.answer });
      if (ask.status === "answered") {
        refuse(409, "already_answered", { url: ask.url, ...(control.actions.includes("read") ? { answer: given() } : {}) });
      }
      if (ask.status !== "open") refuse(409, "ask_closed");
      if (body.revisionId !== askView(ask).revisionId) refuse(409, "ask_changed");
      const entries = Object.entries(answers);
      if (!entries.length && !comment) refuse(400, "invalid_answer");
      for (const [questionId, entry] of entries) {
        onlyKeys(entry, [], ["value", "comment"]);
        const q = ask.questions.find((one) => one.id === questionId) ?? refuse(400, "invalid_answer");
        if ((entry.comment?.length ?? 0) > 2000) refuse(400, "invalid_request");
        if (q.type === "text") {
          if ((entry.value?.length ?? 0) > Math.min(4000, q.maxLength ?? 4000)) refuse(400, "invalid_request");
        } else if (entry.value !== undefined && !q.options.some((o) => o.value === entry.value)) {
          refuse(400, "invalid_answer");
        }
        if (entry.value === "other" && !entry.comment) refuse(400, "invalid_answer");
        if (entry.comment && entry.value !== "other" && !q.comment) refuse(400, "invalid_answer");
      }
      if (entries.length && ask.questions.some((q) => q.required && !answers[q.id]?.value)) refuse(400, "invalid_answer");
      ask.status = "answered";
      ask.answer = {
        answeredBy: { name: member.name, type: member.type },
        answeredAt: new Date(now()).toISOString(),
        answers: structuredClone(answers),
        comment,
      };
      return { answer: given() };
    });
  }

  function serve(route: Route, member: Member, id: string, query: URLSearchParams, body: any, sizes: [number, number]): object {
    const read = <T>(value: () => T): T => {
      if (!control.actions.includes("read")) refuse(403, "action_not_allowed");
      return value();
    };
    const list = (items: unknown[], key: string, more?: object) => page(items, key, query, ...sizes, more);
    const project = () => found(projectsOf(member).find((p) => p.id === id));
    switch (route) {
      case "me":
        return {
          provider: "buzz",
          member: { id: member.id, name: member.name },
          organization: orgOf(member),
          actions: [...control.actions],
          expiresAt: new Date(2027, 0, 28, 12).toISOString(),
        };
      case "projects":
        return read(() => list(projectsOf(member).filter((p) => !p.archived).map(projectView), "projects"));
      case "board":
        return read(() => {
          const own = project();
          const closed = query.get("closed");
          if (closed !== null && closed !== "true" && closed !== "false") refuse(400, "invalid_request");
          const tasks = tasksOf(member)
            .filter((t) => t.projectId === own.id && (own.archived || (!t.archived && (closed === "true" || t.status !== "done"))))
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
          const result = list(tasks.map(taskView), "tasks", { project: { ...projectView(own), archived: own.archived } });
          return { ...result, total: control.boardTotal ?? result.total };
        });
      case "statuses":
        return read(() => (project(), list(control.statuses, "statuses")));
      case "assignees":
        return read(() => {
          project();
          const people = control.members.filter((m) => m.org === member.org)
            .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
          return list(people.map((m) => person(m.id)), "assignees");
        });
      case "assigned":
        return read(() => list(
          tasksOf(member).filter((t) => t.status !== "done" && !t.archived && t.assignees.includes(member.id))
            .sort((a, b) => (a.priority ?? 9) - (b.priority ?? 9)).map(taskView),
          "tasks",
        ));
      case "search":
        return read(() => {
          const q = query.get("q")?.trim() ?? "";
          if (!q || q.length > 200) refuse(400, "invalid_request");
          const tasks = tasksOf(member).filter((t) => `${taskView(t).key} ${t.title}`.toLowerCase().includes(q.toLowerCase()));
          return list(tasks.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(taskView), "tasks");
        });
      case "task":
        return read(() => {
          const task = findTask(member, id);
          return {
            task: {
              ...taskView(task),
              description: task.description,
              descriptionTruncated: task.descriptionTruncated,
              labels: task.labels,
              parent: null,
              subIssues: task.subIssues,
              comments: task.comments.slice(-10).map((c) => ({
                id: c.id, author: c.author === null ? null : { name: c.author, type: "human" },
                createdAt: c.createdAt, body: c.body, bodyTruncated: c.bodyTruncated,
              })),
              commentCount: task.comments.length,
            },
          };
        });
      case "decisions":
        return read(() => list(
          asksOf(member).filter((a) => a.for === member.id && a.status === "open")
            .sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(askView),
          "decisions",
        ));
      case "decision":
        return read(() => ({ decision: askDetail(found(asksOf(member).find((a) => a.id === id))) }));
      case "updateTask":
        return updateTask(member, id, body);
      case "answer":
        return answer(member, id, body);
    }
  }

  function failureResponse(failure: Failure, route: Route, retryAfter?: string): HostResponse {
    const respond = (status: number, code: string, more: object = {}, headers: Record<string, string> = {}): HostResponse =>
      ({ status, headers, body: JSON.stringify({ error: "Invented error text", code, ...more }) });
    const ask = route === "answer";
    switch (failure) {
      case "offline": throw new Error("Host request failed; nothing was sent");
      case "unknown": throw new Error("Host request timed out; outcome unknown");
      case "access": return respond(401, "invalid_access_code");
      case "no_action": return respond(403, "action_not_allowed");
      case "wrong_owner": return respond(403, "wrong_code_owner");
      case "forbidden": return respond(403, ask ? "cannot_answer" : "cannot_edit_task");
      case "needs_atoll": return respond(403, "approval_needs_atoll", { url: "https://atollhq.com/example" });
      case "not_found": return respond(404, "not_found");
      case "changed": return respond(409, ask ? "ask_changed" : "task_changed");
      case "answered":
        return respond(409, "already_answered", {
          answer: {
            askId: ID.d214, revisionId: "revision-1214-1", answeredBy: { name: "Kim Sand", type: "human" },
            answeredAt: at(29, 10, 31), answers: { q1: { value: "daily" } }, comment: null,
          },
        });
      case "closed": return respond(409, "ask_closed");
      case "sub_issues": return respond(409, "open_sub_issues");
      case "refused": return respond(409, "change_refused");
      case "reused": return respond(409, "idempotency_key_reused");
      case "rejected": return respond(400, ask ? "invalid_answer" : "invalid_change");
      case "invalid": return respond(400, "invalid_request");
      case "limited": return respond(429, "rate_limited", {}, retryAfter === undefined ? {} : { "retry-after": retryAfter });
      case "busy": return respond(503, "rate_limit_check_failed");
      case "unavailable": return respond(503, "unavailable");
      case "server": return { status: 500, headers: {}, body: "" };
      case "broken": return { status: 200, headers: {}, body: "<html>not JSON</html>" };
    }
  }

  /** What Buzz itself refuses for this slot, before anything is sent. */
  function checkSlot({ url, method = "GET", headers = {}, secretSlot }: SlotRequest): URL {
    const problem = (why: string): never => {
      control.violations.push(`${method} ${url}: ${why}`);
      throw new Error(`${why}; nothing was sent`);
    };
    if (secretSlot !== "atoll-access") problem("no credential slot");
    if (!url.startsWith(BASE)) problem("other origin or path");
    if (/\/\.\.?(\/|$)|\/\/|;|%2f|%5c|%3b|#/i.test(url.slice("https://".length).split("?")[0])) problem("path not plain");
    if (!["GET", "POST", "PATCH"].includes(method)) problem("method not in the slot");
    const extra = Object.keys(headers).filter((h) => !HEADERS.includes(h.toLowerCase()));
    if (extra.length) problem(`header not allowed: ${extra.join(", ")}`);
    return new URL(url);
  }

  async function handle(input: SlotRequest): Promise<HostResponse> {
    const url = checkSlot(input);
    if (control.code !== "saved") throw new Error("No saved credential; nothing was sent");
    const method = input.method ?? "GET";
    const path = url.pathname.slice(new URL(BASE).pathname.length);
    const entry = ROUTES.find(([m, pattern]) => m === method && pattern.test(path));
    if (!entry) throw new Error("Unknown route; nothing was sent");
    const [, pattern, route, fallback = 0, max = 0] = entry;
    const id = decodeURIComponent(pattern.exec(path)![1] ?? "");
    const body = input.body === undefined ? undefined : JSON.parse(input.body);
    control.calls.push({ route, method, path, query: url.searchParams, body, ref: id });

    const key = failures.has(route) ? route : "*";
    const planned = failures.get(key);
    if (planned && --planned.times <= 0) failures.delete(key);
    const wait = holds.get(route)?.shift();

    let reply: () => HostResponse;
    try {
      const member = current();
      const run = (): HostResponse => {
        if (control.ended) refuse(401, "invalid_access_code");
        if (control.off) refuse(404, "not_found");
        const bucket = `${member.id} ${method === "GET" ? "read" : "write"}`;
        const recent = (used.get(bucket) ?? []).filter((time) => now() - time < 60_000);
        if (recent.length >= (method === "GET" ? 120 : 30)) throw new Refusal(429, "rate_limited", {}, { "retry-after": "60" });
        used.set(bucket, [...recent, now()]);
        for (const name of ["limit", "offset", "q", "closed"]) {
          if (url.searchParams.getAll(name).length > 1) refuse(400, "invalid_request");
        }
        const result = serve(route, member, id, url.searchParams, body, [fallback, max]);
        return { status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify(result) };
      };
      let response: HostResponse;
      if (planned) {
        if (planned.applied) run();
        response = failureResponse(planned.failure, route, planned.retryAfter);
      } else {
        response = run();
      }
      reply = () => response;
    } catch (error) {
      const response = error instanceof Refusal
        ? { status: error.status, headers: error.headers, body: JSON.stringify({ error: "Invented error text", code: error.code, ...error.more }) }
        : null;
      reply = response ? () => response : () => { throw error; };
    }
    await wait;
    return reply();
  }

  const slot = (id: string) => {
    if (id !== "atoll-access") throw new Error("This plugin doesn’t declare that credential");
  };
  const host: AtollHost & { secrets: Required<NonNullable<AtollHost["secrets"]>> } = {
    request: handle,
    secrets: {
      status: async (id) => {
        slot(id);
        if (control.statusFails) throw new Error("no status");
        return control.code;
      },
      entryButton: (id, { label, onResult }) => {
        slot(id);
        return React.createElement("button", {
          type: "button",
          onClick: () => {
            if (control.entryResult === "saved") {
              control.code = "saved";
              control.ended = false;
            }
            onResult({ outcome: control.entryResult });
          },
        }, label);
      },
      clear: async (id) => {
        slot(id);
        control.clears++;
        if (control.clearFails) throw new Error("clear failed");
        control.code = "missing";
      },
      openSettings: async (id) => {
        slot(id);
        control.openedSettings++;
      },
    },
  };

  return { host, control };
}

export type FakeServer = ReturnType<typeof createFakeServer>;
