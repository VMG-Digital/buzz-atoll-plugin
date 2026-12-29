// A pretend Atoll with invented data, for tests and the local preview only.
// The plugin build must never import this file.
import type * as ReactTypes from "react";
import type { AtollClient, Connection, EntryResult } from "./client";
import { withChange, type Session } from "./session";
import { ClientError, type Action, type ClientErrorKind, type DecisionDetail, type Me, type Person, type Status, type TaskDetail } from "./types";

/** 29 December 2026, 10:42 local time. */
export const FAKE_NOW = new Date(2026, 11, 29, 10, 42).getTime();

export type Method = keyof AtollClient;
export type PersonName = "robin" | "kim";

const PEOPLE: Record<string, Person> = {
  robin: { id: "m-robin", name: "Robin Vale", type: "human" },
  kim: { id: "m-kim", name: "Kim Sand", type: "human" },
  scout: { id: "m-scout", name: "Scout", type: "agent" },
};

const STATUSES: Status[] = [
  { key: "todo", label: "To do", color: "#9ca3af" },
  { key: "in_progress", label: "In progress", color: "#3b82f6" },
  { key: "review", label: "Review", color: "#f59e0b" },
  { key: "done", label: "Done", color: "#22a06b" },
];

const issueUrl = (project: string, number: number) => `https://atollhq.com/example/projects/${project.toLowerCase()}/issues/${number}`;
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();

function task(
  number: number,
  title: string,
  project: string,
  statusKey: string,
  priority: 0 | 1 | 2 | 3 | null,
  dueDate: string | null,
  assignee: Person,
  more: Partial<TaskDetail> = {},
): TaskDetail {
  const status = STATUSES.find((s) => s.key === statusKey)!;
  return {
    task: {
      id: `t-${number}`, number, key: `EX-${number}`, title, url: issueUrl(project, number), project: { name: project },
      status: status.key, statusLabel: status.label, statusColor: status.color, priority, dueDate,
      assignees: [assignee], updatedAt: at(28, 9), version: 1,
    },
    description: "", labels: [], subtasks: { total: 0, done: 0 }, comments: [], commentCount: 0,
    statuses: STATUSES, members: [PEOPLE.robin, PEOPLE.kim, PEOPLE.scout], canEdit: true,
    ...more,
  };
}

function initialTasks(): TaskDetail[] {
  return [
    task(207, "Write the text for the start page", "Website", "in_progress", 1, "2026-12-26", PEOPLE.robin, {
      description: "One short headline, two sentences and one button. Use the words that customers use.",
      labels: ["Text"],
      subtasks: { total: 3, done: 1 },
      comments: [
        { id: "c1", author: "Kim Sand", createdAt: at(22, 14, 10), body: "The headline from the old page works well. Can we keep it?" },
        { id: "c2", author: "Robin Vale", createdAt: at(22, 15, 2), body: "Yes. I will keep it." },
      ],
      commentCount: 2,
    }),
    task(211, "Choose three photos for the January issue", "Newsletter", "todo", 2, "2027-01-02", PEOPLE.robin),
    task(190, "Check the contact form on a phone", "Website", "review", 3, "2027-01-14", PEOPLE.robin),
    task(183, "Collect old links that need a new address", "Website", "todo", null, null, PEOPLE.robin),
    task(220, "Clean up the newsletter address list", "Newsletter", "todo", 2, "2027-01-05", PEOPLE.kim),
  ];
}

type FakeDecision = DecisionDetail & { for: string };

function decisionOf(
  forPerson: Person,
  number: number,
  project: string,
  title: string,
  askedBy: Person,
  createdAt: string,
  mode: "answer" | "open_approval" | "open_multi",
  body: string,
  questions: DecisionDetail["questions"] = [],
): FakeDecision {
  return {
    for: forPerson.id,
    decision: {
      id: `d-${number}`, revision: 1, title, summary: title, taskKey: `EX-${number}`, projectName: project,
      askedBy: { name: askedBy.name, type: askedBy.type }, createdAt, url: issueUrl(project, number), mode,
    },
    body,
    questions,
  };
}

function initialDecisions(): FakeDecision[] {
  return [
    decisionOf(PEOPLE.robin, 214, "Website", "How often should the summary email go out?", PEOPLE.scout,
      new Date(FAKE_NOW - 12 * 60_000).toISOString(), "answer",
      "The email lists finished tasks. I cannot build the schedule until I know how often it goes out.",
      [{
        id: "q1", type: "choice", label: "Choose one",
        options: [
          { value: "weekly", label: "Each Monday", description: "One email a week, with the last seven days.", recommended: true },
          { value: "daily", label: "Each day", description: "Shorter emails, but seven a week." },
          { value: "manual", label: "Only when I ask for it" },
        ],
      }]),
    decisionOf(PEOPLE.robin, 198, "Website", "Release the new price page?", PEOPLE.scout, at(28, 15), "open_approval",
      "The new price page is ready."),
    decisionOf(PEOPLE.robin, 176, "Newsletter", "Which countries should get the first issue?", PEOPLE.kim, at(27, 9), "open_multi",
      "Pick all countries that should get it."),
    decisionOf(PEOPLE.kim, 230, "Newsletter", "Which day should the first issue go out?", PEOPLE.scout, at(28, 11), "answer",
      "The issue is ready.", [{ id: "q1", type: "text", label: "Your answer" }]),
  ];
}

type Failure = { kind: ClientErrorKind; times: number; applied: boolean };

export function createFake(React: typeof ReactTypes, options: { code?: "saved" | "missing" | "unreadable" } = {}) {
  const failures = new Map<Method | "*", Failure>();
  const holds = new Map<Method, Promise<void>[]>();
  const done = new Set<string>();
  const answered = new Set<string>();

  const control = {
    code: options.code ?? ("saved" as "saved" | "missing" | "unreadable"),
    person: "robin" as PersonName,
    actions: ["read", "edit_tasks", "answer_asks"] as Action[],
    entryResult: "saved" as EntryResult,
    clearFails: false,
    statusFails: false,
    clears: 0,
    openedSettings: 0,
    calls: [] as { method: Method; args: unknown[] }[],
    tasks: initialTasks(),
    decisions: initialDecisions(),

    task: (number: number) => control.tasks.find((t) => t.task.number === number)!,
    decision: (id: string) => control.decisions.find((d) => d.decision.id === id)!,
    callsOf: (method: Method) => control.calls.filter((c) => c.method === method).map((c) => c.args),

    /** Make calls fail. "applied": the write is done, then the error is reported. */
    fail(method: Method | "*", kind: ClientErrorKind, more: { times?: number; applied?: boolean } = {}) {
      failures.set(method, { kind, times: more.times ?? 1, applied: more.applied ?? false });
    },
    recover: () => failures.clear(),
    /** The next call of this method waits. Its reply is fixed when the call is made. */
    hold(method: Method): () => void {
      let release!: () => void;
      const wait = new Promise<void>((resolve) => { release = resolve; });
      holds.set(method, [...(holds.get(method) ?? []), wait]);
      return release;
    },
  };

  function me(): Me {
    const person = PEOPLE[control.person];
    return {
      member: { id: person.id, name: person.name },
      organization: { id: "o-example", name: "Example Studio", slug: "example" },
      actions: [...control.actions],
      expiresAt: new Date(2027, 0, 28, 12).toISOString(),
    };
  }

  function answeredError() {
    return new ClientError("answered", { by: "Kim Sand", at: at(29, 10, 31), answerText: "Each day" });
  }

  async function run<T>(method: Method, args: unknown[], effect: () => T): Promise<T> {
    control.calls.push({ method, args: structuredClone(args) });
    const key = failures.has(method) ? method : "*";
    const failure = failures.get(key);
    if (failure && --failure.times <= 0) failures.delete(key);
    const wait = holds.get(method)?.shift();
    let reply: () => T;
    try {
      if (control.code !== "saved") throw new ClientError("access");
      if (failure) {
        if (failure.applied) effect();
        throw failure.kind === "answered" ? answeredError() : new ClientError(failure.kind);
      }
      const value = structuredClone(effect());
      reply = () => value;
    } catch (error) {
      reply = () => { throw error; };
    }
    await wait;
    return reply();
  }

  const open = () => control.decisions.filter((d) => d.for === PEOPLE[control.person].id && !answered.has(d.decision.id));

  function find<T>(value: T | undefined): T {
    if (value === undefined) throw new ClientError("not_found");
    return value;
  }

  const client: AtollClient = {
    me: () => run("me", [], me),
    decisions: () => run("decisions", [], () => open().map((d) => d.decision)),
    decision: (id) => run("decision", [id], () => {
      if (answered.has(id)) throw answeredError();
      const { for: _, ...detail } = find(control.decision(id));
      return detail;
    }),
    assigned: () => run("assigned", [], () =>
      control.tasks
        .filter((t) => t.task.status !== "done" && t.task.assignees.some((a) => a.id === PEOPLE[control.person].id))
        .map((t) => t.task)),
    task: (number) => run("task", [number], () => find(control.task(number))),
    updateTask: (number, change, key) => run("updateTask", [number, change, key], () => {
      if (done.has(key)) return;
      const detail = find(control.task(number));
      if (!detail.canEdit || !control.actions.includes("edit_tasks")) throw new ClientError("forbidden");
      const next = withChange(detail, change);
      next.task.version++;
      control.tasks = control.tasks.map((t) => (t === detail ? next : t));
      done.add(key);
    }),
    answer: (id, revision, answers, key) => run("answer", [id, revision, answers, key], () => {
      if (done.has(key)) return;
      const detail = find(control.decision(id));
      if (!control.actions.includes("answer_asks")) throw new ClientError("forbidden");
      if (answered.has(id)) throw answeredError();
      if (detail.decision.revision !== revision) throw new ClientError("changed");
      answered.add(id);
      done.add(key);
    }),
  };

  const connection: Connection = {
    status: async () => {
      if (control.statusFails) throw new Error("no status");
      return control.code;
    },
    EntryButton: ({ label, onResult }) =>
      React.createElement("button", {
        type: "button",
        onClick: () => {
          if (control.entryResult === "saved") control.code = "saved";
          onResult(control.entryResult);
        },
      }, label),
    clear: async () => {
      control.clears++;
      if (control.clearFails) throw new Error("clear failed");
      control.code = "missing";
    },
    openSettings: () => { control.openedSettings++; },
  };

  return { client, connection, control };
}

export type Fake = ReturnType<typeof createFake>;

const FOREVER = Number.POSITIVE_INFINITY;

/** States for the preview. `after` runs once the first connection is made. */
export const SCENARIOS: {
  id: string;
  title: string;
  code?: "missing" | "unreadable";
  setup?: (fake: Fake) => void;
  after?: (fake: Fake, session: Session) => Promise<void>;
}[] = [
  { id: "connected", title: "Connected" },
  { id: "not_connected", title: "Not connected", code: "missing" },
  { id: "unreadable", title: "Code cannot be read", code: "unreadable" },
  { id: "wrong_code", title: "Code wrong or ended", setup: (f) => f.control.fail("me", "access", { times: FOREVER }) },
  { id: "access_removed", title: "Access removed during use", after: async (f, s) => { f.control.fail("*", "access"); await s.reload(); } },
  { id: "offline", title: "Offline, with a list", after: async (f, s) => { f.control.fail("*", "offline", { times: FOREVER }); await s.reload(); } },
  { id: "offline_first", title: "Offline, no list", setup: (f) => f.control.fail("*", "offline", { times: FOREVER }) },
  { id: "nothing", title: "Nothing to decide", setup: (f) => { f.control.decisions = []; } },
  { id: "read_only", title: "Read only", setup: (f) => { f.control.actions = ["read"]; } },
  { id: "forbidden", title: "Change refused", setup: (f) => f.control.fail("updateTask", "forbidden", { times: FOREVER }) },
  {
    id: "unknown", title: "No answer to a write (once)",
    setup: (f) => {
      f.control.fail("updateTask", "unknown", { applied: true });
      f.control.fail("answer", "unknown", { applied: true });
    },
  },
  { id: "not_saved", title: "Change not saved (once)", setup: (f) => f.control.fail("updateTask", "changed") },
  { id: "changed", title: "Question changed (once)", setup: (f) => f.control.fail("answer", "changed") },
  { id: "answered", title: "Already answered", setup: (f) => f.control.fail("answer", "answered") },
  { id: "disconnect_fails", title: "Disconnect fails", setup: (f) => { f.control.clearFails = true; } },
];
