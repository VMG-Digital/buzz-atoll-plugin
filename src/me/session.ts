// All state rules of "use Atoll as yourself". No React here, and nothing is logged.
import type { AtollClient, Connection, EntryResult } from "./client";
import { completeDate } from "./format";
import {
  ClientError,
  type Answer,
  type ClientErrorKind,
  type Decision,
  type DecisionDetail,
  type Me,
  type Task,
  type TaskChange,
  type TaskDetail,
} from "./types";

export type Phase = "checking" | "not_connected" | "connected" | "access_removed" | "offline";

export type ListState<T> = { items: T[] | null; loadedAt: number | null; loading: boolean; failed: boolean };

export type Field = "status" | "assignee" | "priority" | "due";

export type Save = {
  status: "saving" | "saved" | "unknown" | "failed" | "forbidden";
  change: TaskChange;
  key: string;
  /** Assignees when the change was made, to redo only the person's own add or remove. */
  before: string[];
  /** After a failure: the task was read again from Atoll. */
  checked: boolean;
  /** Failed, but the task already has the wanted value: nothing to try again. */
  same?: boolean;
};

export type TaskState = {
  detail: TaskDetail | null;
  loading: boolean;
  error: ClientErrorKind | null;
  /** Atoll refused a change. */
  readOnly: boolean;
  saves: Partial<Record<Field, Save>>;
};

export type Choice = { value: string } | { other: true };

export type Sending = {
  status: "sending" | "unknown" | "sent";
  /** A repeat of an answer whose outcome is not known. */
  again: boolean;
  answers: Answer[];
  revision: number;
  key: string;
  text: string;
};

export type Notice =
  | { kind: "changed" | "not_sent" | "forbidden" | "not_found" }
  | { kind: "answered"; by: string; at: string; answerText: string; afterSend: boolean };

export type DecisionState = {
  detail: DecisionDetail | null;
  loading: boolean;
  error: ClientErrorKind | null;
  picks: Record<string, Choice>;
  texts: Record<string, string>;
  send: Sending | null;
  notice: Notice | null;
};

export type SessionState = {
  phase: Phase;
  /** Changes each time all data is dropped. */
  epoch: number;
  me: Me | null;
  decisions: ListState<Decision>;
  assigned: ListState<Task>;
  tasks: Record<number, TaskState>;
  answers: Record<string, DecisionState>;
  refreshing: boolean;
  /** A check asks whose code Buzz has now. No write starts meanwhile. */
  verifying: boolean;
  codeUnreadable: boolean;
  entryFailed: boolean;
  disconnecting: boolean;
  disconnectFailed: boolean;
};

const emptyList = <T>(): ListState<T> => ({ items: null, loadedAt: null, loading: false, failed: false });
const emptyTask: TaskState = { detail: null, loading: false, error: null, readOnly: false, saves: {} };
const emptyDecision: DecisionState = { detail: null, loading: false, error: null, picks: {}, texts: {}, send: null, notice: null };

const emptyData = () => ({
  me: null,
  decisions: emptyList<Decision>(),
  assigned: emptyList<Task>(),
  tasks: {},
  answers: {},
  refreshing: false,
  verifying: false,
  codeUnreadable: false,
  entryFailed: false,
  disconnecting: false,
  disconnectFailed: false,
});

const samePerson = (a: Me, b: Me) => a.member.id === b.member.id && a.organization.id === b.organization.id;

const kindOf = (error: unknown): ClientErrorKind => (error instanceof ClientError ? error.kind : "unknown");

export function fieldOf(change: TaskChange): Field {
  if (change.status !== undefined) return "status";
  if (change.assigneeIds !== undefined) return "assignee";
  if (change.priority !== undefined) return "priority";
  return "due";
}

function validChange(change: TaskChange): boolean {
  if (Object.values(change).filter((v) => v !== undefined).length !== 1) return false;
  return change.dueDate === undefined || change.dueDate === null || completeDate(change.dueDate);
}

/** True when the task already has the wanted value. */
function matches(detail: TaskDetail, change: TaskChange): boolean {
  const { task } = detail;
  if (change.status !== undefined) return task.status === change.status;
  if (change.priority !== undefined) return task.priority === change.priority;
  if (change.dueDate !== undefined) return (task.dueDate?.slice(0, 10) ?? null) === change.dueDate;
  const ids = task.assignees.map((a) => a.id);
  return ids.length === change.assigneeIds.length && change.assigneeIds.every((id) => ids.includes(id));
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
    next = { assignees: change.assigneeIds.map((id) => known.find((p) => p.id === id) ?? { id, name: "Someone", type: "human" }) };
  } else if (change.priority !== undefined) {
    next = { priority: change.priority };
  } else {
    next = { dueDate: change.dueDate };
  }
  return { ...detail, task: { ...task, ...next } };
}

/** The answers to send, or null until every question has one. */
export function answersFor(state: DecisionState): Answer[] | null {
  const questions = state.detail?.questions ?? [];
  if (!questions.length) return null;
  const answers: Answer[] = [];
  for (const q of questions) {
    const text = state.texts[q.id]?.trim() ?? "";
    if (q.type === "text") {
      if (!text) return null;
      answers.push({ questionId: q.id, value: text });
      continue;
    }
    if (q.type !== "choice") return null;
    const pick = state.picks[q.id];
    if (!pick) return null;
    if ("other" in pick) {
      if (!text) return null;
      answers.push({ questionId: q.id, other: text });
    } else {
      if (!q.options.some((o) => o.value === pick.value)) return null;
      answers.push({ questionId: q.id, value: pick.value });
    }
  }
  return answers;
}

function answerText(detail: DecisionDetail, answers: Answer[]): string {
  return answers
    .map((answer) => {
      const question = detail.questions.find((q) => q.id === answer.questionId)!;
      const text = "other" in answer
        ? answer.other
        : question.type === "choice" ? question.options.find((o) => o.value === answer.value)!.label : answer.value;
      return detail.questions.length > 1 ? `${question.label}: ${text}` : text;
    })
    .join("\n");
}

export const canAnswer = (state: SessionState) => state.me?.actions.includes("answer_asks") ?? false;

export function canEdit(state: SessionState, number: number): boolean {
  const task = state.tasks[number];
  return Boolean(state.me?.actions.includes("edit_tasks") && task?.detail?.canEdit && !task.readOnly);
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

  function set(patch: Partial<SessionState>) {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) listener();
  }
  const setTask = (number: number, patch: Partial<TaskState>) =>
    set({ tasks: { ...state.tasks, [number]: { ...(state.tasks[number] ?? emptyTask), ...patch } } });
  const setSave = (number: number, field: Field, save: Save) =>
    setTask(number, { saves: { ...state.tasks[number]?.saves, [field]: save } });
  const setDecision = (id: string, patch: Partial<DecisionState>) =>
    set({ answers: { ...state.answers, [id]: { ...(state.answers[id] ?? emptyDecision), ...patch } } });

  function dropAll(phase: Phase) {
    generation++;
    set({ ...emptyData(), phase, epoch: generation });
  }

  function goOffline() {
    if (state.phase === "connected") set({ phase: "offline" });
  }

  /** Common handling of a failed call of the current generation. */
  function failed(error: unknown): ClientErrorKind {
    const kind = kindOf(error);
    if (kind === "access") dropAll("access_removed");
    else if (kind === "offline") goOffline();
    return kind;
  }

  /** A failed read. No answer at all counts as offline. */
  function readFailed(error: unknown): ClientErrorKind {
    const kind = failed(error);
    if (kind !== "unknown") return kind;
    goOffline();
    return "offline";
  }

  // -------------------------------------------------------------------------
  // Connection

  async function connect(): Promise<void> {
    const removed = state.phase === "access_removed";
    dropAll(removed ? "access_removed" : "checking");
    const gen = generation;
    connecting = gen;
    let me: Me;
    try {
      me = await client.me();
    } catch (error) {
      if (gen !== generation) return;
      connecting = -1;
      const kind = kindOf(error);
      set({ phase: kind === "access" || kind === "forbidden" ? "access_removed" : "offline" });
      return;
    }
    if (gen !== generation) return;
    connecting = -1;
    set({ me, phase: "connected" });
    await Promise.all([loadDecisions(), loadAssigned()]);
  }

  /** The code can be replaced in Buzz's settings at any time: ask whose it is now. */
  async function verify(had: Me): Promise<void> {
    const gen = generation;
    let me: Me;
    try {
      me = await client.me();
    } catch (error) {
      if (gen !== generation) return;
      const kind = readFailed(error);
      if (kind === "forbidden") dropAll("access_removed");
      else if (kind !== "access") goOffline();
      return;
    }
    if (gen !== generation) return;
    // Another person's code: nothing of the earlier one may stay.
    if (!samePerson(me, had)) return connect();
    set({ me });
  }

  /** Ask Buzz whether there is a code. Views call this when they open. */
  function check(): Promise<void> {
    checking ??= (async () => {
      const gen = generation;
      // Set before the first wait, so no write slips in.
      if (state.me) set({ verifying: true });
      let status: "saved" | "missing" | "unreadable" | null = null;
      try { status = await connection.status(); } catch { /* not known */ }
      if (gen !== generation) return;
      if (status === null) {
        if (state.phase === "checking" && connecting !== generation) set({ phase: "not_connected" });
        return;
      }
      if (status !== "saved") {
        const unreadable = status === "unreadable";
        if (state.phase !== "not_connected") dropAll("not_connected");
        if (state.codeUnreadable !== unreadable) set({ codeUnreadable: unreadable });
        return;
      }
      if (state.me) return verify(state.me);
      if (state.phase === "offline" || connecting === generation) return;
      await connect();
    })().finally(() => {
      checking = null;
      if (state.verifying) set({ verifying: false });
    });
    return checking;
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
    if (state.refreshing) return;
    if (!state.me) {
      if (state.phase === "offline") await connect();
      return;
    }
    const gen = generation;
    set({ refreshing: true });
    let me: Me;
    try {
      me = await client.me();
    } catch (error) {
      if (gen !== generation) return;
      if (readFailed(error) === "forbidden") dropAll("access_removed");
      if (gen === generation) set({ refreshing: false });
      return;
    }
    if (gen !== generation) return;
    // Another person's code: nothing of the earlier one may stay.
    if (!samePerson(me, state.me)) return connect();
    set({ me });
    const answered = await Promise.all([loadDecisions(), loadAssigned()]);
    if (gen !== generation) return;
    set({ refreshing: false, ...(answered.every(Boolean) ? { phase: "connected" as const } : { phase: "offline" as const }) });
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
    dropAll("not_connected");
  }

  // -------------------------------------------------------------------------
  // Lists. Both return false when Atoll did not answer.

  async function loadDecisions(): Promise<boolean> {
    const current = startRead("decisions");
    set({ decisions: { ...state.decisions, loading: true } });
    try {
      const items = await client.decisions();
      if (!current()) return true;
      set({ decisions: { items, loadedAt: now(), loading: false, failed: false } });
      return true;
    } catch (error) {
      if (!current()) return true;
      const kind = readFailed(error);
      if (kind === "access") return false;
      set({ decisions: kind === "offline" ? { ...state.decisions, loading: false } : { ...emptyList<Decision>(), failed: true } });
      return kind !== "offline";
    }
  }

  async function loadAssigned(): Promise<boolean> {
    const current = startRead("assigned");
    set({ assigned: { ...state.assigned, loading: true } });
    try {
      const items = await client.assigned();
      if (!current()) return true;
      set({ assigned: { items, loadedAt: now(), loading: false, failed: false } });
      return true;
    } catch (error) {
      if (!current()) return true;
      const kind = readFailed(error);
      if (kind === "access") return false;
      set({ assigned: kind === "offline" ? { ...state.assigned, loading: false } : { ...emptyList<Task>(), failed: true } });
      return kind !== "offline";
    }
  }

  // -------------------------------------------------------------------------
  // Tasks

  async function loadTask(number: number): Promise<TaskDetail | null> {
    if (!state.me) return null;
    const current = startRead(`task:${number}`);
    setTask(number, { loading: true, error: null });
    try {
      const detail = await client.task(number);
      if (!current()) return null;
      setTask(number, { detail, loading: false });
      return detail;
    } catch (error) {
      if (!current()) return null;
      const kind = readFailed(error);
      if (kind === "access") return null;
      const gone = kind === "forbidden" || kind === "not_found";
      setTask(number, { loading: false, error: kind, ...(gone ? { detail: null } : {}) });
      return null;
    }
  }

  /** Open or refresh a task. Old results go; what is not settled stays. */
  async function openTask(number: number): Promise<void> {
    const gen = generation;
    if (checking) await checking;
    if (gen !== generation) return;
    const saves = Object.fromEntries(
      Object.entries(state.tasks[number]?.saves ?? {}).filter(([, s]) => s.status === "saving" || s.status === "unknown"),
    );
    if (state.tasks[number]) setTask(number, { saves });
    await loadTask(number);
  }

  async function write(number: number, field: Field, save: Save, again: boolean): Promise<void> {
    const gen = generation;
    setSave(number, field, { ...save, status: "saving", checked: false });
    try {
      await client.updateTask(number, save.change, save.key);
    } catch (error) {
      if (gen !== generation) return;
      const kind = failed(error);
      if (kind === "access") return;
      // A repeat that gets no real answer says nothing about the first try.
      if (kind === "unknown" || (again && kind === "offline")) return setSave(number, field, { ...save, status: "unknown" });
      if (kind === "forbidden") {
        setTask(number, { readOnly: true });
        setSave(number, field, { ...save, status: "forbidden" });
      } else {
        setSave(number, field, { ...save, status: "failed", checked: false });
      }
      if (kind === "offline") return;
      const detail = await loadTask(number);
      const after = state.tasks[number]?.saves[field];
      if (gen !== generation || !detail || after?.key !== save.key || after.status === "saving") return;
      // Atoll refused this write: a matching value does not make it saved.
      setSave(number, field, { ...after, checked: true, same: matches(detail, save.change) });
      return;
    }
    if (gen !== generation) return;
    const detail = state.tasks[number]?.detail;
    if (detail) setTask(number, { detail: withChange(detail, save.change) });
    setSave(number, field, { ...save, status: "saved" });
    await Promise.all([loadTask(number), loadAssigned()]);
  }

  const mayWrite = (number: number) =>
    state.phase === "connected" &&
    !state.verifying &&
    canEdit(state, number) &&
    !Object.values(state.tasks[number]?.saves ?? {}).some((s) => s.status === "saving");

  async function changeTask(number: number, change: TaskChange): Promise<void> {
    const detail = state.tasks[number]?.detail;
    if (!detail || !mayWrite(number) || !validChange(change) || matches(detail, change)) return;
    const field = fieldOf(change);
    if (state.tasks[number].saves[field]?.status === "unknown") return;
    const before = detail.task.assignees.map((a) => a.id);
    await write(number, field, { status: "saving", change, key: newKey(), before, checked: false }, false);
  }

  /** After "unknown": the same request with the same key. */
  async function checkTask(number: number, field: Field): Promise<void> {
    const save = state.tasks[number]?.saves[field];
    if (save?.status !== "unknown" || !mayWrite(number)) return;
    await write(number, field, save, true);
  }

  /** After a definite failure: a new request with a new key. */
  async function retryTask(number: number, field: Field): Promise<void> {
    const save = state.tasks[number]?.saves[field];
    const detail = state.tasks[number]?.detail;
    if (save?.status !== "failed" || save.same || !detail || !mayWrite(number)) return;
    let { change, before } = save;
    if (change.assigneeIds !== undefined) {
      const wanted = change.assigneeIds;
      const removed = before.filter((id) => !wanted.includes(id));
      const added = wanted.filter((id) => !before.includes(id));
      before = detail.task.assignees.map((a) => a.id);
      const kept = before.filter((id) => !removed.includes(id));
      change = { assigneeIds: [...kept, ...added.filter((id) => !kept.includes(id))] };
    }
    await write(number, field, { ...save, change, before, key: newKey() }, false);
  }

  // -------------------------------------------------------------------------
  // Decisions

  async function loadDecision(id: string): Promise<void> {
    const have = state.answers[id];
    if (!state.me || have?.send || have?.notice?.kind === "answered") return;
    const current = startRead(`decision:${id}`);
    setDecision(id, { loading: true, error: null });
    try {
      const detail = await client.decision(id);
      if (!current()) return;
      const old = state.answers[id];
      const moved = old.detail && old.detail.decision.revision !== detail.decision.revision;
      const drafted = Object.keys(old.picks).length || Object.values(old.texts).some(Boolean);
      setDecision(id, {
        detail,
        loading: false,
        ...(moved ? { picks: {}, texts: {} } : {}),
        ...(moved && drafted ? { notice: { kind: "changed" as const } } : {}),
      });
    } catch (error) {
      if (!current()) return;
      const kind = readFailed(error);
      if (kind === "access") return;
      if (kind === "answered") {
        const { by = "Someone", at = "", answerText: text = "" } = error as ClientError;
        setDecision(id, { loading: false, notice: { kind: "answered", by, at, answerText: text, afterSend: false } });
      } else {
        setDecision(id, { loading: false, error: kind, ...(kind === "offline" ? {} : { detail: null }) });
      }
    }
  }

  async function openDecision(id: string): Promise<void> {
    const gen = generation;
    if (checking) await checking;
    if (gen !== generation) return;
    const have = state.answers[id];
    if (have?.notice && have.notice.kind !== "answered" && !have.send) setDecision(id, { notice: null });
    await loadDecision(id);
  }

  const draftable = (id: string) => {
    const d = state.answers[id];
    return d?.detail && !d.send ? d : null;
  };

  function choose(id: string, questionId: string, choice: Choice): void {
    const d = draftable(id);
    if (d) setDecision(id, { picks: { ...d.picks, [questionId]: choice } });
  }

  function describe(id: string, questionId: string, text: string): void {
    const d = draftable(id);
    if (d) setDecision(id, { texts: { ...d.texts, [questionId]: text } });
  }

  const dropFromList = (id: string) => {
    const { items } = state.decisions;
    if (items) set({ decisions: { ...state.decisions, items: items.filter((d) => d.id !== id) } });
  };

  async function post(id: string, sending: Sending, again: boolean): Promise<void> {
    const gen = generation;
    setDecision(id, { send: { ...sending, status: "sending", again }, notice: null });
    try {
      await client.answer(id, sending.revision, sending.answers, sending.key);
    } catch (error) {
      if (gen !== generation) return;
      const kind = failed(error);
      if (kind === "access") return;
      if (kind === "unknown" || (again && kind === "offline")) return setDecision(id, { send: { ...sending, status: "unknown" } });
      if (kind === "offline") return setDecision(id, { send: null, notice: { kind: "not_sent" } });
      if (kind === "changed") {
        setDecision(id, { send: null, detail: null, picks: {}, texts: {}, notice: { kind: "changed" } });
        await Promise.all([loadDecision(id), loadDecisions()]);
        return;
      }
      if (kind === "answered") {
        const { by = "Someone", at = "", answerText: text = "" } = error as ClientError;
        setDecision(id, { send: null, notice: { kind: "answered", by, at, answerText: text, afterSend: true } });
      } else {
        setDecision(id, { send: null, notice: { kind: kind === "forbidden" ? "forbidden" : "not_found" } });
      }
      dropFromList(id);
      await loadDecisions();
      return;
    }
    if (gen !== generation) return;
    setDecision(id, { send: { ...sending, status: "sent" } });
    dropFromList(id);
    await loadDecisions();
  }

  async function send(id: string): Promise<void> {
    const d = draftable(id);
    if (!d?.detail || d.loading || state.phase !== "connected" || state.verifying || !canAnswer(state)) return;
    if (d.detail.decision.mode !== "answer" || (d.notice && d.notice.kind !== "changed" && d.notice.kind !== "not_sent")) return;
    const answers = answersFor(d);
    if (!answers) return;
    const { revision } = d.detail.decision;
    await post(id, { status: "sending", again: false, answers, revision, key: newKey(), text: answerText(d.detail, answers) }, false);
  }

  async function checkAnswer(id: string): Promise<void> {
    const sending = state.answers[id]?.send;
    if (sending?.status !== "unknown" || state.phase !== "connected" || state.verifying || !canAnswer(state)) return;
    await post(id, sending, true);
  }

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    snapshot: () => state,
    check,
    entryResult,
    reload,
    disconnect,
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
