// All state rules of "use Atoll as yourself". No React here, and nothing is logged.
import type { AtollClient, Connection, EntryResult } from "./client";
import { completeDate } from "./format";
import {
  ClientError,
  type AnswerRequest,
  type Answers,
  type BoardProject,
  type ClientErrorKind,
  type Decision,
  type DecisionDetail,
  type Expected,
  type Me,
  type Page,
  type Project,
  type Status,
  type Task,
  type TaskChange,
  type TaskDetail,
  type TaskRequest,
} from "./types";

/** A repeat key works for 24 hours. Older than this, a request is never sent again. */
const KEY_LIFE = 23 * 3_600_000;
const CHIP_LIFE = 60_000;
const CHIP_LIMIT = 500;
/** While connected and on screen, whose code Buzz has is asked this often. */
const CHECK_EVERY = 60_000;
/** Not by the timer when /me answered this short a time ago. */
const CHECK_FRESH = 30_000;
const LOOKUPS_AT_ONCE = 4;

export type Phase =
  | "checking" | "not_connected" | "connected" | "access_removed" | "offline"
  /** /me answers 404: Buzz access is switched off in Atoll. */
  | "unavailable"
  /** The code has no read action. */
  | "no_read";

export type ListState<T> = { items: T[] | null; total: number; loadedAt: number | null; loading: boolean; failed: boolean };

export type Field = "status" | "assignee" | "priority" | "due";

type Value = string | number | null | string[];

export type Save = {
  /**
   * unknown: it may or may not be saved. overtaken: unknown, and the field now has another value,
   * so the request is not sent again. limited: not sent; the same request can go after `retryAt`.
   * Every other status but saving and saved means: not saved.
   */
  status:
    | "saving" | "saved" | "unknown" | "overtaken" | "limited" | "failed" | "forbidden" | "no_action"
    | "rejected" | "sub_issues" | "refused" | "needs_atoll" | "invalid";
  /** Kept as it is, so that a repeat is the same request. */
  request: TaskRequest;
  /** The value of the field when the change was made. */
  before: Value;
  at: number;
  /** After a failure: the task was read again from Atoll. */
  checked: boolean;
  /** Failed, but the task already has the wanted value: nothing to try again. */
  same?: boolean;
  retryAt?: number;
};

export type TaskState = {
  detail: TaskDetail | null;
  loading: boolean;
  error: ClientErrorKind | null;
  /** Atoll refused a change. */
  readOnly: boolean;
  saves: Partial<Record<Field, Save>>;
};

export type Sending = {
  status: "sending" | "unknown" | "sent" | "limited";
  /** A repeat of an answer whose outcome is not known. */
  again: boolean;
  request: AnswerRequest;
  text: string;
  at: number;
  retryAt?: number;
};

export type Notice =
  | { kind: "changed" | "not_sent" | "forbidden" | "needs_atoll" | "rejected" | "invalid" | "no_action" }
  /** `unsure`: a repeat got this, so the first try may have stored the answer. */
  | { kind: "not_found"; unsure?: boolean }
  | { kind: "closed"; afterSend: boolean }
  | { kind: "answered"; by: string; at: string; answerText: string; afterSend: boolean };

export type DecisionState = {
  detail: DecisionDetail | null;
  loading: boolean;
  error: ClientErrorKind | null;
  /** The chosen option value of each question. */
  picks: Record<string, string>;
  texts: Record<string, string>;
  send: Sending | null;
  notice: Notice | null;
};

/**
 * One task of a chip or a link card. `task` is null when Atoll has none. `retryAt`: the lookup
 * was held back and can go again then.
 */
export type Chip = { at: number; loading: boolean; task: Task | null | undefined; retryAt?: number };

export type BoardState = {
  projectId: string | null;
  /** Show Done. */
  closed: boolean;
  filter: string;
  /** What is typed in "Search all Atoll tasks". */
  query: string;
  project: BoardProject | null;
  statuses: Status[];
  items: Task[] | null;
  total: number;
  loading: boolean;
  failed: boolean;
};

export type SearchState = { query: string; items: Task[] | null; failed: boolean };

export type SessionState = {
  phase: Phase;
  /** Changes each time all data is dropped. */
  epoch: number;
  me: Me | null;
  /** Atoll asked to wait: no Try again before this. */
  retryAt: number | null;
  decisions: ListState<Decision>;
  assigned: ListState<Task>;
  projects: ListState<Project>;
  /** By task id; by "project-slug/number" until a link's task is read. */
  tasks: Record<string, TaskState>;
  /** "project-slug/number" of a link to the task id. */
  aliases: Record<string, string>;
  answers: Record<string, DecisionState>;
  /** By the reference that was looked up: a key or a number. */
  chips: Record<string, Chip>;
  board: BoardState;
  search: SearchState;
  refreshing: boolean;
  /** A check asks whose code Buzz has now. No write starts meanwhile. */
  verifying: boolean;
  codeUnreadable: boolean;
  entryFailed: boolean;
  disconnecting: boolean;
  disconnectFailed: boolean;
};

const emptyList = <T>(): ListState<T> => ({ items: null, total: 0, loadedAt: null, loading: false, failed: false });
const emptyTask: TaskState = { detail: null, loading: false, error: null, readOnly: false, saves: {} };
const emptyDecision: DecisionState = { detail: null, loading: false, error: null, picks: {}, texts: {}, send: null, notice: null };
const emptyBoard: BoardState = {
  projectId: null, closed: false, filter: "", query: "", project: null, statuses: [], items: null, total: 0,
  loading: false, failed: false,
};

const emptyData = () => ({
  me: null,
  retryAt: null,
  decisions: emptyList<Decision>(),
  assigned: emptyList<Task>(),
  projects: emptyList<Project>(),
  tasks: {},
  aliases: {},
  answers: {},
  chips: {},
  board: emptyBoard,
  search: { query: "", items: null, failed: false },
  refreshing: false,
  verifying: false,
  codeUnreadable: false,
  entryFailed: false,
  disconnecting: false,
  disconnectFailed: false,
});

const samePerson = (a: Me, b: Me) => a.member.id === b.member.id && a.organization.id === b.organization.id;
const expectedOf = (me: Me): Expected => ({ memberId: me.member.id, organizationId: me.organization.id });
const mayRead = (me: Me) => me.actions.includes("read");

const kindOf = (error: unknown): ClientErrorKind => (error instanceof ClientError ? error.kind : "unknown");
const retryAtOf = (error: unknown) => (error instanceof ClientError ? error.retryAt : undefined);

/** A link's task reference: "project-slug/number". Any other reference is a task id. */
const linkOf = (ref: string) => {
  const m = /^(.+)\/(\d+)$/.exec(ref);
  return m ? { slug: m[1], number: m[2] } : null;
};

/** Whether a task reference, a task id or a link's, names this task. */
const names = (ref: string, task: Task) => {
  const link = linkOf(ref);
  return link ? String(task.number) === link.number && task.project?.slug === link.slug : task.id === ref;
};

export function fieldOf(change: TaskChange): Field {
  if (change.status !== undefined) return "status";
  if (change.assigneeIds !== undefined) return "assignee";
  if (change.priority !== undefined) return "priority";
  return "due";
}

function validChange(change: TaskChange): boolean {
  if (Object.values(change).filter((v) => v !== undefined).length !== 1) return false;
  if (change.assigneeIds !== undefined) {
    return change.assigneeIds.length <= 50 && new Set(change.assigneeIds).size === change.assigneeIds.length;
  }
  return change.dueDate === undefined || change.dueDate === null || completeDate(change.dueDate);
}

function valueOf({ task }: TaskDetail, field: Field): Value {
  if (field === "status") return task.status;
  if (field === "priority") return task.priority;
  if (field === "due") return task.dueDate?.slice(0, 10) ?? null;
  // With more assignees than were read, the list is not comparable: it equals nothing.
  return task.assigneeCount > task.assignees.length ? null : task.assignees.map((a) => a.id);
}

/** Assignees compare as sets. */
function sameValue(a: Value, b: Value): boolean {
  if (!Array.isArray(a) || !Array.isArray(b)) return a === b;
  return a.length === b.length && a.every((id) => b.includes(id));
}

/** True when the task already has the wanted value. */
function matches(detail: TaskDetail, change: TaskChange): boolean {
  const wanted = change.status ?? change.assigneeIds ?? change.priority ?? change.dueDate ?? null;
  return sameValue(valueOf(detail, fieldOf(change)), wanted);
}

/** The task with a change in it. Also used to show the chosen value while it saves. */
export function withChange(detail: TaskDetail, change: TaskChange): TaskDetail {
  const { task } = detail;
  let next: Partial<Task>;
  if (change.status !== undefined) {
    const status = detail.statuses.find((s) => s.key === change.status);
    next = { status: change.status, statusLabel: status?.label ?? change.status, statusColor: status?.color ?? null };
  } else if (change.assigneeIds !== undefined) {
    const known = [...task.assignees, ...detail.members];
    next = {
      assignees: change.assigneeIds.map((id) => known.find((p) => p.id === id) ?? { id, name: null, type: "human" }),
      assigneeCount: change.assigneeIds.length,
    };
  } else if (change.priority !== undefined) {
    next = { priority: change.priority };
  } else {
    next = { dueDate: change.dueDate };
  }
  return { ...detail, task: { ...task, ...next } };
}

/** Whether this ask can be answered in Buzz at all. The code also needs `answer_asks`. */
export function answerable(detail: DecisionDetail): boolean {
  return detail.decision.type === "normal" && detail.status === "open" && detail.canAnswer && detail.questions.length > 0
    && detail.questions.every((q) => q.type === "text" || (q.type !== "unsupported" && q.options.length > 0));
}

export const textLimit = (question: { maxLength: number | null }) => Math.min(4000, question.maxLength ?? 4000);
export const COMMENT_LIMIT = 2000;

/** The answers to send, or null until there is one for every required question and at least one. */
export function answersFor(state: DecisionState): Answers | null {
  if (!state.detail || !answerable(state.detail)) return null;
  const answers: Answers = {};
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
    } else if (!q.options.some((o) => o.value === pick)) {
      return null;
    } else if (pick === "other") {
      if (!text || text.length > COMMENT_LIMIT) return null;
      answers[q.id] = { value: pick, comment: text };
    } else {
      answers[q.id] = { value: pick };
    }
  }
  return Object.keys(answers).length ? answers : null;
}

/** An answer in words: option labels, not option values. */
function answerText(detail: DecisionDetail, answers: Answers, comment: string | null = null): string {
  const lines = detail.questions.flatMap((question) => {
    const answer = answers[question.id];
    if (!answer) return [];
    const option = question.type === "text" ? undefined : question.options.find((o) => o.value === answer.value);
    let text = option?.label ?? answer.value;
    if (answer.comment) text = answer.value === "other" ? answer.comment : `${text}\n${answer.comment}`;
    return [detail.questions.length > 1 ? `${question.label}: ${text}` : text];
  });
  return [...lines, ...(comment ? [comment] : [])].join("\n");
}

export const canAnswer = (state: SessionState) => state.me?.actions.includes("answer_asks") ?? false;

export const taskOf = (state: SessionState, ref: string): TaskState | undefined => state.tasks[state.aliases[ref] ?? ref];

/** Atoll said that the code cannot make this change. Opening the task again forgets it. */
export const lacksAction = (entry: TaskState) => Object.values(entry.saves).some((s) => s.status === "no_action");

/** Whether the person can change anything on this task here. */
export function canEdit(state: SessionState, ref: string): boolean {
  const entry = taskOf(state, ref);
  const task = entry?.detail?.task;
  return Boolean(
    state.me?.actions.includes("edit_tasks") && task?.canEdit && !task.archived && !entry!.readOnly && !lacksAction(entry!),
  );
}

export function canEditField(state: SessionState, ref: string, field: Field): boolean {
  if (!canEdit(state, ref)) return false;
  const { task, statuses } = taskOf(state, ref)!.detail!;
  if (field === "status") return Boolean(task.project && statuses.length);
  // More assignees than were read: a new list would remove the others.
  if (field === "assignee") return Boolean(task.project) && task.assigneeCount <= task.assignees.length;
  return true;
}

export type Session = ReturnType<typeof createSession>;

export function createSession(deps: {
  client: AtollClient;
  connection: Connection;
  now?: () => number;
  newKey?: () => string;
}) {
  const { client, connection } = deps;
  const now = deps.now ?? (() => Date.now());
  const newKey = deps.newKey ?? (() => globalThis.crypto.randomUUID());

  let state: SessionState = { phase: "checking", epoch: 0, ...emptyData() };
  const listeners = new Set<() => void>();
  const leaving = new Set<() => void>();
  let stopped = false;

  // A reply belongs to the generation it started in. A new one begins on every
  // disconnect, lost access and new connection, so no reply crosses over.
  let generation = 0;
  let connecting = -1;
  let checking: Promise<void> | null = null;
  // Only the newest read of the same thing counts.
  let sequence = 0;
  const latest = new Map<string, number>();
  const startRead = (name: string) => {
    const mine = ++sequence;
    latest.set(name, mine);
    const gen = generation;
    return () => gen === generation && latest.get(name) === mine;
  };

  // What Atoll stopped showing, by task reference and by ask id, with `sequence` at that moment.
  // A read that began before it can still bring it: that is not stored. A later read may.
  const forgottenTasks = new Map<string, number>();
  const forgottenAsks = new Map<string, number>();
  const taskForgotten = (task: Task, since: number) =>
    [...forgottenTasks].some(([ref, at]) => at > since && names(ref, task));
  const askForgotten = (ask: Decision, since: number) => (forgottenAsks.get(ask.id) ?? 0) > since;
  /** A page without what was forgotten after its read began. */
  function stillShown<T>(page: Page<T>, forgotten: (item: T, since: number) => boolean, since: number) {
    const items = page.items.filter((item) => !forgotten(item, since));
    return { items, total: page.total - (page.items.length - items.length) };
  }

  /** The person is gone from here: not for offline, Atoll switched off or a stopped plugin. */
  function left() {
    for (const listener of [...leaving]) listener();
  }

  function set(patch: Partial<SessionState>) {
    if (stopped) return;
    if (patch.phase === "access_removed" || patch.phase === "no_read") left();
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
  }
  const setTask = (ref: string, patch: Partial<TaskState>) => {
    const key = state.aliases[ref] ?? ref;
    set({ tasks: { ...state.tasks, [key]: { ...(state.tasks[key] ?? emptyTask), ...patch } } });
  };
  const saveOf = (ref: string, field: Field) => taskOf(state, ref)?.saves[field];
  const setSave = (ref: string, field: Field, save: Save | undefined) => {
    const saves = { ...taskOf(state, ref)?.saves, [field]: save };
    if (!save) delete saves[field];
    setTask(ref, { saves });
  };
  const setDecision = (id: string, patch: Partial<DecisionState>) =>
    set({ answers: { ...state.answers, [id]: { ...(state.answers[id] ?? emptyDecision), ...patch } } });
  const setBoard = (patch: Partial<BoardState>) => set({ board: { ...state.board, ...patch } });

  function dropAll(phase: Phase) {
    generation++;
    forgottenTasks.clear();
    forgottenAsks.clear();
    set({ ...emptyData(), phase, epoch: generation });
  }

  /** `retryAt` in the state is only there while, or since, Atoll asked to wait. */
  function goOffline(retryAt?: number) {
    if (state.phase !== "connected" && state.phase !== "offline") return;
    const until = Math.max(state.retryAt ?? 0, retryAt ?? 0);
    set({ phase: "offline", retryAt: retryAt || until > now() ? until : null });
  }

  /**
   * Common handling of a failed read of the current generation. No answer at all counts as
   * offline. A background read never changes the phase for that.
   */
  function readFailed(error: unknown, background = false): ClientErrorKind {
    const kind = kindOf(error);
    if (kind === "access") dropAll("access_removed");
    else if (kind === "no_action") dropAll("no_read");
    else if (!background) {
      if (kind === "limited") goOffline(retryAtOf(error));
      else if (kind === "offline" || kind === "unknown") goOffline();
    }
    return kind === "unknown" || kind === "limited" ? "offline" : kind;
  }

  // -------------------------------------------------------------------------
  // Connection

  async function connect(): Promise<void> {
    if (stopped) return;
    const kept = state.phase === "access_removed" || state.phase === "no_read" || state.phase === "unavailable";
    dropAll(kept ? state.phase : "checking");
    const gen = generation;
    connecting = gen;
    let me: Me;
    try {
      me = await client.me();
    } catch (error) {
      if (gen !== generation) return;
      connecting = -1;
      const kind = kindOf(error);
      set({
        phase: kind === "access" ? "access_removed" : kind === "no_action" ? "no_read" : kind === "not_found" ? "unavailable" : "offline",
        retryAt: retryAtOf(error) ?? null,
      });
      return;
    }
    if (gen !== generation) return;
    connecting = -1;
    answeredAt = now();
    if (!mayRead(me)) return set({ phase: "no_read" });
    set({ me, phase: "connected" });
    await Promise.all([loadDecisions(), loadAssigned(), loadProjects()]);
  }

  /** When /me last answered, and until when it was last held back. */
  let answeredAt = 0;
  let heldUntil = 0;

  /**
   * Whose code Buzz has now: it can be replaced in Buzz's settings at any time. `quiet`: a
   * failure does not turn the page to offline.
   */
  async function askWho(had: Me, background: boolean, quiet = background): Promise<"same" | "other" | "failed"> {
    const gen = generation;
    let me: Me;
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
    // Another person's code: nothing of the earlier one may stay.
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

  let asking: Promise<boolean> = Promise.resolve(true);
  let next: Promise<boolean> | null = null;
  let nextForPerson = false;
  /**
   * A read carries no expected person. Before its result is shown, /me says whether the code is
   * still this person's. One /me serves all reads that arrive before it is sent.
   */
  function confirm(background = false): Promise<boolean> {
    nextForPerson ||= !background;
    if (!next) {
      next = asking.then(async () => {
        const quiet = !nextForPerson;
        nextForPerson = false;
        next = null;
        if (!state.me) return false;
        const who = await askWho(state.me, quiet);
        if (who === "other") void connect();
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
  function check(quiet = false): Promise<void> {
    if (stopped) return Promise.resolve();
    checking ??= (async () => {
      const gen = generation;
      // Set before the first wait, so no write slips in.
      if (state.me && !quiet) set({ verifying: true });
      let status: "saved" | "missing" | "unreadable" | null = null;
      try { status = await connection.status(); } catch { /* not known */ }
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
        if ((await askWho(state.me, false, quiet)) === "other") await connect();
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
  function watch(): () => void {
    unwatch();
    if (stopped || typeof document === "undefined" || typeof window === "undefined") return () => {};
    const look = () => {
      if (state.me && document.visibilityState === "visible") void check(true);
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
  async function stillHere(): Promise<boolean> {
    const gen = generation;
    await check();
    return gen === generation;
  }

  async function entryResult(result: EntryResult): Promise<void> {
    if (result === "cancelled") return;
    if (result === "error") {
      const gen = generation;
      let saved = false;
      try { saved = (await connection.status()) === "saved"; } catch { /* not known */ }
      if (gen !== generation) return;
      if (!saved) return set({ entryFailed: true });
    }
    await connect();
  }

  /** Refresh and Try again. */
  async function reload(): Promise<void> {
    if (state.refreshing || (state.retryAt && now() < state.retryAt)) return;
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
      state.search.query ? search(state.search.query) : true,
    ]);
    if (gen !== generation) return;
    set({ refreshing: false, ...(answered.every(Boolean) ? { phase: "connected", retryAt: null } : { phase: "offline" }) });
  }

  async function disconnect(): Promise<void> {
    if (state.disconnecting) return;
    set({ disconnecting: true, disconnectFailed: false });
    try {
      await connection.clear();
    } catch {
      set({ disconnecting: false, disconnectFailed: true });
      return;
    }
    left();
    dropAll("not_connected");
  }

  // -------------------------------------------------------------------------
  // Lists. Each returns false when Atoll did not answer.

  async function loadList<K extends "decisions" | "assigned" | "projects">(
    name: K,
    read: () => Promise<Page<NonNullable<SessionState[K]["items"]>[number]>>,
    forgotten: (item: NonNullable<SessionState[K]["items"]>[number], since: number) => boolean = () => false,
  ): Promise<boolean> {
    if (!state.me) return true;
    const current = startRead(name);
    const began = sequence;
    const put = (patch: Partial<ListState<unknown>>) => set({ [name]: { ...state[name], ...patch } });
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
      put({ ...stillShown(page, forgotten, began), loadedAt: now(), loading: false, failed: false });
      return true;
    } catch (error) {
      if (!current()) return true;
      const kind = readFailed(error);
      if (!current()) return false;
      if (kind === "not_found") {
        await confirm();
        if (!current()) return true;
      }
      put(kind === "offline" ? { loading: false } : { ...emptyList<unknown>(), failed: true });
      return kind !== "offline";
    }
  }

  const loadDecisions = () => loadList("decisions", () => client.decisions(), askForgotten);
  const loadAssigned = () => loadList("assigned", () => client.assigned(), taskForgotten);
  const loadProjects = () => loadList("projects", () => client.projects());

  // -------------------------------------------------------------------------
  // Board and search

  async function loadBoard(background = false): Promise<boolean> {
    const { projectId, closed } = state.board;
    if (!state.me || !projectId) return true;
    const current = startRead("board");
    const began = sequence;
    setBoard({ loading: true });
    try {
      const [statuses, page] = await Promise.all([
        client.statuses(projectId, { background }),
        client.board(projectId, closed, { background }),
      ]);
      if (!current()) return true;
      const same = await confirm(background);
      if (!current()) return true;
      if (!same) {
        setBoard({ loading: false });
        return false;
      }
      const shown = stillShown(page, taskForgotten, began);
      setBoard({ statuses, project: page.project, ...shown, loading: false, failed: false });
      return true;
    } catch (error) {
      if (!current()) return true;
      const kind = readFailed(error, background);
      if (!current()) return false;
      if (kind === "not_found" && !background) {
        await confirm();
        if (!current()) return true;
      }
      setBoard(kind === "offline"
        ? { loading: false }
        : { project: null, statuses: [], items: null, total: 0, loading: false, failed: true });
      return kind !== "offline";
    }
  }

  /** Which project and whether with Done. The board view then loads it. */
  function pickBoard(projectId: string, closed: boolean): void {
    if (!state.me || (state.board.projectId === projectId && state.board.closed === closed)) return;
    startRead("board"); // A reply for the earlier choice is stale.
    setBoard({ projectId, closed, project: null, statuses: [], items: null, total: 0, loading: false, failed: false });
  }

  async function showBoard(projectId: string, closed: boolean): Promise<void> {
    pickBoard(projectId, closed);
    await loadBoard();
  }

  const setFilter = (filter: string) => setBoard({ filter });
  const setQuery = (query: string) => setBoard({ query });

  async function search(query: string): Promise<boolean> {
    const current = startRead("search");
    const began = sequence;
    if (!state.me || !query) {
      set({ search: { query: "", items: null, failed: false } });
      return true;
    }
    set({ search: { query, items: state.search.query === query ? state.search.items : null, failed: false } });
    try {
      const page = await client.search(query);
      if (!current()) return true;
      const same = await confirm();
      if (!current()) return true;
      if (same) set({ search: { query, items: stillShown(page, taskForgotten, began).items, failed: false } });
      else set({ search: { ...state.search, failed: !state.search.items } });
      return same;
    } catch (error) {
      if (!current()) return true;
      const kind = readFailed(error);
      if (!current()) return false;
      if (kind === "not_found") {
        await confirm();
        if (!current()) return true;
      }
      set({ search: kind === "offline" && state.search.items ? state.search : { query, items: null, failed: true } });
      return kind !== "offline";
    }
  }

  // -------------------------------------------------------------------------
  // Chips and link cards: background lookups, a few at a time

  let looking = 0;
  const waiting: (() => void)[] = [];
  async function inTurn(run: () => Promise<void>) {
    if (looking < LOOKUPS_AT_ONCE) looking++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      await run();
    } finally {
      const turn = waiting.shift();
      if (turn) turn();
      else looking--;
    }
  }

  function setChip(ref: string, chip: Chip) {
    const chips = { ...state.chips, [ref]: chip };
    const refs = Object.keys(chips);
    if (refs.length > CHIP_LIMIT) delete chips[refs[0]];
    set({ chips });
  }

  /** `again`: the one automatic try after a held back lookup. If that is held back too, it stays. */
  function lookup(ref: string, again = false): void {
    if (!state.me) return;
    const have = state.chips[ref];
    // A lookup that was held back can go again from its time, before the cache runs out.
    const due = Boolean(have?.retryAt && now() >= have.retryAt);
    if (again ? !due || have!.loading : have && (have.loading || (!due && now() - have.at < CHIP_LIFE))) return;
    const gen = generation;
    const began = sequence;
    setChip(ref, { at: now(), loading: true, task: have?.task });
    void inTurn(async () => {
      if (gen !== generation) return;
      // What the chip had may have been forgotten while this lookup waited for its turn.
      let task: Task | null | undefined = have?.task && taskForgotten(have.task, began) ? undefined : have?.task;
      const sent = sequence;
      let retryAt: number | undefined;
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
      // Forgotten while the reply was on its way: the chip goes, and a later lookup asks again.
      if (task && taskForgotten(task, sent)) {
        const chips = { ...state.chips };
        delete chips[ref];
        return set({ chips });
      }
      setChip(ref, { at: now(), loading: false, task, ...(retryAt && !again ? { retryAt } : {}) });
    });
  }

  // -------------------------------------------------------------------------
  // Tasks

  /** Atoll does not show the task: nothing of it stays in a list, a chip or an opened task. */
  function forgetTask(ref: string) {
    forgottenTasks.set(ref, ++sequence);
    const other = (task: Task) => !names(ref, task);
    const { assigned, board, search, chips, tasks } = state;
    const mine = assigned.items?.filter(other) ?? null;
    const onBoard = board.items?.filter(other) ?? null;
    set({
      assigned: { ...assigned, items: mine, total: assigned.total - ((assigned.items?.length ?? 0) - (mine?.length ?? 0)) },
      board: { ...board, items: onBoard, total: board.total - ((board.items?.length ?? 0) - (onBoard?.length ?? 0)) },
      search: { ...search, items: search.items?.filter(other) ?? null },
      chips: Object.fromEntries(Object.entries(chips).filter(([, { task }]) => !task || other(task))),
      // A link that was never read may name a task that was opened by its id.
      tasks: Object.fromEntries(Object.entries(tasks).map(([key, entry]) =>
        [key, !entry.detail || other(entry.detail.task) ? entry : { ...entry, detail: null, error: "not_found" as const }])),
    });
  }

  async function loadTask(ref: string): Promise<TaskDetail | null> {
    if (!state.me) return null;
    const link = linkOf(ref);
    const key = state.aliases[ref] ?? ref;
    const current = startRead(`task:${key}`);
    const began = sequence;
    setTask(key, { loading: true, error: null });
    try {
      const detail = await client.task(link && key === ref ? link.number : key);
      if (!current()) return null;
      // Numbers repeat between workspaces and projects: the link must name this very task.
      if (link && (String(detail.task.number) !== link.number || detail.task.project?.slug !== link.slug)) {
        throw new ClientError("not_found");
      }
      const same = await confirm();
      if (!current()) return null;
      if (!same) {
        setTask(key, { loading: false, error: "offline" });
        return null;
      }
      // Atoll stopped showing it while this read was on its way.
      if (taskForgotten(detail.task, began)) {
        setTask(key, { detail: null, loading: false, error: "not_found" });
        return null;
      }
      const { id } = detail.task;
      if (id !== key) {
        const tasks = { ...state.tasks, [id]: state.tasks[id] ?? emptyTask };
        delete tasks[key];
        set({ tasks, aliases: { ...state.aliases, [ref]: id } });
      }
      setTask(id, { detail, loading: false, error: null });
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
      const gone = kind === "forbidden" || kind === "not_found";
      setTask(key, { loading: false, error: kind, ...(gone ? { detail: null } : {}) });
      return null;
    }
  }

  /** Open or refresh a task. Old results go; what is not settled stays. */
  async function openTask(ref: string): Promise<void> {
    const gen = generation;
    if (checking) await checking;
    if (gen !== generation) return;
    const entry = taskOf(state, ref);
    if (entry) {
      const saves = Object.fromEntries(
        Object.entries(entry.saves).filter(([, s]) => s.status === "saving" || s.status === "unknown" || s.status === "limited"),
      );
      setTask(ref, { saves });
    }
    await loadTask(ref);
  }

  async function write(ref: string, field: Field, save: Save, again: boolean): Promise<void> {
    const gen = generation;
    const { request } = save;
    setSave(ref, field, { ...save, status: "saving", checked: false, retryAt: undefined });
    // A check of whose code this is may run: the write goes after it, if the person is the same.
    if (checking) {
      await checking;
      if (gen !== generation) return;
    }
    let repeated: boolean;
    let version: string;
    try {
      ({ repeated, version } = await client.updateTask(request));
    } catch (error) {
      if (gen !== generation) return;
      const kind = kindOf(error);
      if (kind === "access") return dropAll("access_removed");
      // Never send it as the new person.
      if (kind === "wrong_owner") {
        left();
        return connect();
      }
      if (kind === "limited") {
        return setSave(ref, field, { ...save, status: again ? "unknown" : "limited", retryAt: retryAtOf(error) });
      }
      if (kind === "offline") goOffline();
      if (kind === "forbidden") setTask(ref, { readOnly: true });
      // A repeat that is refused or not taken says nothing about the first try.
      const unsettled = kind === "unknown"
        || (again && (kind === "offline" || kind === "forbidden" || kind === "no_action" || kind === "not_found"));
      const status: Save["status"] = unsettled ? "unknown"
        : kind === "offline" || kind === "changed" || kind === "not_found" ? "failed"
        : kind === "forbidden" || kind === "no_action" || kind === "rejected" || kind === "sub_issues"
          || kind === "refused" || kind === "needs_atoll" ? kind
        : "invalid";
      setSave(ref, field, { ...save, status, checked: false });
      if (kind === "no_action" || kind === "not_found") {
        await confirm();
        if (gen !== generation) return;
      }
      if (kind === "not_found") {
        // The person cannot see the task: nothing of it stays, also when the read below fails.
        forgetTask(request.taskId);
      }
      if (kind === "offline" || kind === "unknown") return;
      const detail = await loadTask(ref);
      const after = saveOf(ref, field);
      if (gen !== generation || !detail || after?.request.key !== request.key || after.status === "saving") return;
      // Atoll refused this write: a matching value does not make it saved.
      setSave(ref, field, { ...after, checked: true, same: matches(detail, request.change) });
      return;
    }
    if (gen !== generation) return;
    const detail = taskOf(state, ref)?.detail;
    // After "repeated" the task may have moved on: only the read below says what it is now.
    if (detail && !repeated) {
      const next = withChange(detail, request.change);
      setTask(ref, { detail: { ...next, task: { ...next.task, version } } });
    }
    setSave(ref, field, { ...save, status: "saved" });
    const chips = Object.entries(state.chips).filter(([, chip]) => chip.task?.id !== request.taskId);
    set({ chips: Object.fromEntries(chips) });
    await Promise.all([
      loadTask(ref),
      loadAssigned(),
      state.board.items ? loadBoard() : true,
      state.search.query ? search(state.search.query) : true,
    ]);
  }

  const mayWrite = (ref: string, field: Field) =>
    state.phase === "connected" &&
    !state.verifying &&
    canEditField(state, ref, field) &&
    !Object.values(taskOf(state, ref)?.saves ?? {}).some((s) => s.status === "saving");

  function newSave(me: Me, detail: TaskDetail, change: TaskChange): Save {
    const request = { expected: expectedOf(me), taskId: detail.task.id, version: detail.task.version, change, key: newKey() };
    return { status: "saving", request, before: valueOf(detail, fieldOf(change)), at: now(), checked: false };
  }

  async function changeTask(ref: string, change: TaskChange): Promise<void> {
    const detail = taskOf(state, ref)?.detail;
    const field = fieldOf(change);
    if (!state.me || !detail || !mayWrite(ref, field) || !validChange(change) || matches(detail, change)) return;
    if (saveOf(ref, field)?.status === "unknown") return;
    await write(ref, field, newSave(state.me, detail, change), false);
  }

  /** After "unknown", by a click: read the task, then send the same request with the same key. */
  async function checkTask(ref: string, field: Field): Promise<void> {
    let save = saveOf(ref, field);
    if (save?.status !== "unknown" || state.verifying || now() < (save.retryAt ?? 0)) return;
    if (!(await stillHere())) return;
    save = saveOf(ref, field);
    if (save?.status !== "unknown") return;
    if (now() - save.at >= KEY_LIFE) {
      setSave(ref, field, undefined);
      await loadTask(ref);
      return;
    }
    if (!mayWrite(ref, field)) return;
    const detail = await loadTask(ref);
    save = saveOf(ref, field);
    if (!detail || save?.status !== "unknown" || !mayWrite(ref, field)) return;
    // A third value: someone else decided after the person did.
    if (!sameValue(valueOf(detail, field), save.before) && !matches(detail, save.request.change)) {
      setSave(ref, field, { ...save, status: "overtaken" });
      return;
    }
    await write(ref, field, { ...save, request: { ...save.request, version: detail.task.version } }, true);
  }

  /** After "limited": the same request. After a failure or "overtaken": a new one with a new key. */
  async function retryTask(ref: string, field: Field): Promise<void> {
    let save = saveOf(ref, field);
    if (save?.status === "limited") {
      if (state.verifying || now() < (save.retryAt ?? 0) || !(await stillHere())) return;
      save = saveOf(ref, field);
      if (save?.status === "limited" && mayWrite(ref, field)) await write(ref, field, save, false);
      return;
    }
    const detail = taskOf(state, ref)?.detail;
    if ((save?.status !== "failed" && save?.status !== "overtaken") || save.same) return;
    if (!state.me || !detail || !mayWrite(ref, field)) return;
    let { change } = save.request;
    if (change.assigneeIds !== undefined) {
      // Redo only the person's own add or remove.
      const before = Array.isArray(save.before) ? save.before : [];
      const wanted = change.assigneeIds;
      const removed = before.filter((id) => !wanted.includes(id));
      const added = wanted.filter((id) => !before.includes(id));
      const kept = detail.task.assignees.map((a) => a.id).filter((id) => !removed.includes(id));
      change = { assigneeIds: [...kept, ...added.filter((id) => !kept.includes(id))] };
    }
    await write(ref, field, newSave(state.me, detail, change), false);
  }

  // -------------------------------------------------------------------------
  // Decisions

  async function loadDecision(id: string): Promise<void> {
    const have = state.answers[id];
    if (!state.me || (have?.send && have.send.status !== "limited") || have?.notice?.kind === "answered") return;
    const current = startRead(`decision:${id}`);
    setDecision(id, { loading: true, error: null });
    try {
      const detail = await client.decision(id);
      if (!current()) return;
      const same = await confirm();
      if (!current()) return;
      if (!same) return setDecision(id, { loading: false, error: "offline" });
      const old = state.answers[id];
      const moved = old.detail && old.detail.decision.revisionId !== detail.decision.revisionId;
      const drafted = Object.keys(old.picks).length || Object.values(old.texts).some(Boolean);
      // Atoll shows the ask: a notice that it is gone is over.
      let notice = old.notice?.kind === "not_found" ? null : old.notice;
      if (detail.status === "answered") {
        notice = { kind: "answered", by: detail.answeredBy?.name ?? "Someone", at: detail.answeredAt ?? "", answerText: "", afterSend: false };
      } else if (detail.status !== "open") {
        notice = notice?.kind === "closed" ? notice : { kind: "closed", afterSend: false };
      } else if (moved && drafted) {
        notice = { kind: "changed" };
      }
      setDecision(id, {
        detail,
        loading: false,
        notice,
        ...(moved ? { picks: {}, texts: {} } : {}),
        ...(detail.status !== "open" ? { send: null } : {}),
      });
    } catch (error) {
      if (!current()) return;
      const kind = readFailed(error);
      if (!current()) return;
      if (kind === "not_found") {
        await confirm();
        if (!current()) return;
        const { notice, send } = state.answers[id];
        // "Your answer was not sent" only when an answer of the person was waiting.
        const waited = send || notice?.kind === "not_sent" || notice?.kind === "rejected";
        forgetAsk(id);
        return setDecision(id, {
          ...emptyDecision,
          error: kind,
          notice: waited ? { kind } : notice?.kind === "changed" ? null : notice,
        });
      }
      setDecision(id, { loading: false, error: kind, ...(kind === "offline" ? {} : { detail: null }) });
    }
  }

  async function openDecision(id: string): Promise<void> {
    const gen = generation;
    if (checking) await checking;
    if (gen !== generation) return;
    const have = state.answers[id];
    // Not the doubt about an answer: only a read that shows the ask again ends that.
    const unsure = have?.notice?.kind === "not_found" && have.notice.unsure;
    if (have?.notice && have.notice.kind !== "answered" && !unsure && !have.send) setDecision(id, { notice: null });
    await loadDecision(id);
  }

  const draftable = (id: string) => {
    const d = state.answers[id];
    return d?.detail && (!d.send || d.send.status === "limited") ? d : null;
  };

  function choose(id: string, questionId: string, value: string): void {
    const d = draftable(id);
    if (d) setDecision(id, { picks: { ...d.picks, [questionId]: value } });
  }

  function describe(id: string, questionId: string, text: string): void {
    const d = draftable(id);
    if (d) setDecision(id, { texts: { ...d.texts, [questionId]: text } });
  }

  const dropFromList = (id: string) => {
    const { items, total } = state.decisions;
    if (items?.some((d) => d.id === id)) {
      set({ decisions: { ...state.decisions, items: items.filter((d) => d.id !== id), total: total - 1 } });
    }
  };

  const forgetAsk = (id: string) => {
    forgottenAsks.set(id, ++sequence);
    dropFromList(id);
  };

  async function post(id: string, sending: Sending, again: boolean): Promise<void> {
    const gen = generation;
    setDecision(id, { send: { ...sending, status: "sending", again, retryAt: undefined }, notice: null });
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
      // Never send it as the new person.
      if (kind === "wrong_owner") {
        left();
        return connect();
      }
      if (kind === "limited") {
        const retryAt = retryAtOf(error);
        if (again) return setDecision(id, { send: { ...sending, status: "unknown", retryAt } });
        return setDecision(id, { send: { ...sending, status: "limited", retryAt }, notice: { kind: "not_sent" } });
      }
      if (kind === "not_found") {
        // The person cannot see the ask: nothing of it stays, also after a repeat.
        await confirm();
        if (gen !== generation) return;
        startRead(`decision:${id}`); // A read on its way must not bring it back.
        setDecision(id, { ...emptyDecision, notice: again ? { kind, unsure: true } : { kind } });
        forgetAsk(id);
        await loadDecisions();
        return;
      }
      if (kind === "offline") goOffline();
      // A repeat that is refused or not taken says nothing about the first try. A stored answer
      // gets 200, so only a refusal of the answer itself (changed, answered, closed, rejected) does.
      const unsettled = kind === "unknown" || (again
        && (kind === "offline" || kind === "forbidden" || kind === "needs_atoll" || kind === "no_action" || kind === "invalid"));
      if (unsettled) {
        setDecision(id, { send: { ...sending, status: "unknown" } });
        if (kind === "no_action") await confirm();
        return;
      }
      if (kind === "offline") return setDecision(id, { send: null, notice: { kind: "not_sent" } });
      if (kind === "changed") {
        setDecision(id, { send: null, detail: null, picks: {}, texts: {}, notice: { kind: "changed" } });
        await Promise.all([loadDecision(id), loadDecisions()]);
        return;
      }
      if (kind === "answered") {
        const answer = (error as ClientError).answer;
        const detail = state.answers[id]?.detail;
        setDecision(id, {
          send: null,
          notice: {
            kind: "answered",
            by: answer?.by ?? "Someone",
            at: answer?.at ?? "",
            answerText: answer && detail ? answerText(detail, answer.answers, answer.comment) : "",
            afterSend: true,
          },
        });
        dropFromList(id);
        await loadDecisions();
        return;
      }
      if (kind === "closed") {
        setDecision(id, { send: null, notice: { kind: "closed", afterSend: true } });
        dropFromList(id);
        await Promise.all([loadDecision(id), loadDecisions()]);
        return;
      }
      if (kind === "rejected") return setDecision(id, { send: null, notice: { kind: "rejected" } });
      if (kind !== "forbidden" && kind !== "needs_atoll" && kind !== "no_action") {
        return setDecision(id, { send: null, notice: { kind: "invalid" } });
      }
      setDecision(id, { send: null, notice: { kind } });
      if (kind === "no_action") {
        await confirm();
        if (gen !== generation) return;
      }
      if (kind === "forbidden") dropFromList(id);
      await Promise.all([kind === "forbidden" || kind === "needs_atoll" ? loadDecision(id) : null, loadDecisions()]);
      return;
    }
    if (gen !== generation) return;
    setDecision(id, { send: { ...sending, status: "sent" } });
    dropFromList(id);
    await loadDecisions();
  }

  const maySend = () => state.phase === "connected" && !state.verifying && canAnswer(state);

  async function send(id: string): Promise<void> {
    let d = draftable(id);
    if (d?.send) {
      // Held back by Atoll: not before its time, and first ask whose code this is.
      if (now() < (d.send.retryAt ?? 0) || state.verifying || !(await stillHere())) return;
      d = draftable(id);
    }
    if (!d?.detail || !state.me || d.loading || !maySend()) return;
    if (d.notice && d.notice.kind !== "changed" && d.notice.kind !== "not_sent" && d.notice.kind !== "rejected") return;
    const answers = answersFor(d);
    if (!answers) return;
    const { revisionId } = d.detail.decision;
    const held = d.send?.request;
    // The same answer to the same version is the same request; anything else is a new one.
    const sending: Sending = held && held.revisionId === revisionId && JSON.stringify(held.answers) === JSON.stringify(answers)
      ? d.send!
      : {
        status: "sending",
        again: false,
        request: { expected: expectedOf(state.me), askId: id, revisionId, answers, key: newKey() },
        text: answerText(d.detail, answers),
        at: now(),
      };
    await post(id, sending, false);
  }

  /** After "unknown", by a click: the same request with the same key, without reading first. */
  async function checkAnswer(id: string): Promise<void> {
    let sending = state.answers[id]?.send;
    if (sending?.status !== "unknown" || state.verifying || now() < (sending.retryAt ?? 0)) return;
    if (!(await stillHere())) return;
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
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot: () => state,
    /** Called when nothing that was kept for this person may stay. */
    onLeave(listener: () => void) {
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
    checkAnswer,
  };
}
