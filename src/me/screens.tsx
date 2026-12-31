// The approved screens. React comes from the caller, as in ../index.tsx.
// Text from Atoll is only ever rendered as React text.
import type * as ReactTypes from "react";
import type { AtollClient, Connection } from "./client";
import { ago, clock, completeDate, dateTime, groupAssigned, listTime, longDate, shortDate, waitText } from "./format";
import {
  answerable,
  answersFor,
  canAnswer,
  canEdit,
  canEditField,
  COMMENT_LIMIT,
  lacksAction,
  taskOf,
  textLimit,
  withChange,
  type DecisionState,
  type Field,
  type Save,
  type Session,
  type SessionState,
} from "./session";
import { styles } from "./styles";
import type { Actor, Decision, Me, Person, Priority, Question, Task, TaskChange, TaskDetail } from "./types";

export type ScreenDeps = {
  session: Session;
  client: AtollClient;
  connection: Connection;
  /** The preview and tests open addresses themselves. Without it the link opens as Buzz opens links. */
  openUrl?(url: string): void;
  now(): number;
  /** Where a person creates an access code. */
  codesUrl?: string;
  /** Where a person sees and removes their codes. */
  manageCodesUrl?: string;
};

type Children = { children?: ReactTypes.ReactNode };
/** The board tab: a node, or a function that gets the way to open a task on this page. */
export type BoardSlot = ReactTypes.ReactNode | ((open: (taskRef: string) => void) => ReactTypes.ReactNode);

const LINK_ORIGINS = ["https://atollhq.com", "https://www.atollhq.com"];

/** The address to link and open, or null when it is not one of Atoll's own. */
export function atollUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return LINK_ORIGINS.includes(url.origin) && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

const PRIORITY = ["Urgent", "High", "Medium", "Low"];
const FIELD_NOUN: Record<Field, string> = { status: "status", assignee: "assignees", priority: "priority", due: "date" };
const nameOf = (person: { name: string | null }) => person.name ?? "Someone";
const myName = (me: Me) => me.member.name ?? "your Atoll account";
const askedByText = (actor: Actor) => `Asked by ${nameOf(actor)}${actor.type === "agent" ? " (agent)" : ""}`;
/** A status that says: not saved, with nothing to try here. */
const NOT_SAVED: Save["status"][] = ["no_action", "rejected", "sub_issues", "refused", "needs_atoll", "invalid"];

/** Shown when this Buzz cannot take a code: an older version, the web or a phone. */
export function unsupportedView(React: typeof ReactTypes) {
  return function UnsupportedView() {
    return (
      <div className="atoll-me page">
        <style>{styles}</style>
        <div className="stack">
          <h3>Atoll</h3>
          <div className="note warn"><b>Atoll needs Buzz 1.0.21 or newer, on a computer.</b> Update Buzz, then open this page again.</div>
        </div>
      </div>
    );
  };
}

export function createScreens(React: typeof ReactTypes, deps: ScreenDeps) {
  const { useState, useEffect, useId, useRef, useSyncExternalStore } = React;
  const { session, connection, now } = deps;
  const codesUrl = deps.codesUrl ?? "https://atollhq.com/buzz/connect";
  const manageCodesUrl = deps.manageCodesUrl ?? "https://atollhq.com/buzz/connect?view=codes";

  function useSession(): SessionState {
    return useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  }
  function useCheck() {
    useEffect(() => { void session.check(); }, []);
  }
  /** True until `until`; then the view draws again. */
  function useWait(until: number | null | undefined): boolean {
    const [, draw] = useState(0);
    const waiting = Boolean(until && now() < until);
    useEffect(() => {
      if (!waiting) return;
      let timer: ReturnType<typeof setTimeout>;
      // The clock is read each second: after sleep, one long timer would be late.
      const look = () => {
        const left = until! - now();
        if (left <= 0) draw((n) => n + 1);
        else timer = setTimeout(look, Math.min(left + 50, 1000));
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
  function Wait({ until }: { until: number }) {
    const [, draw] = useState(0);
    const left = Math.max(0, until - now());
    useEffect(() => {
      if (!left) return;
      const timer = setTimeout(() => draw((n) => n + 1), ((left - 1) % 1000) + 1);
      return () => clearTimeout(timer);
    });
    return <span aria-live="off">{waitText(left)}</span>;
  }

  // -------------------------------------------------------------------------
  // Small parts

  function Root({ children, kind = "page" }: Children & { kind?: "page" | "inline" }) {
    return (
      <div className={`atoll-me ${kind}`}>
        <style>{styles}</style>
        {children}
      </div>
    );
  }

  function Out({ url, className, children }: Children & { url: string; className: string }) {
    // An address can come with the data: only Atoll's own is shown or opened.
    const href = atollUrl(url);
    if (!href) return null;
    return (
      <a
        className={className}
        href={href}
        target="_blank"
        rel="noreferrer"
        onClick={deps.openUrl ? (e) => { e.preventDefault(); deps.openUrl!(href); } : undefined}
      >
        {children} ↗
      </a>
    );
  }

  function Dot({ color }: { color: string | null }) {
    return <span className="dot" aria-hidden="true" style={{ background: color || "#9CA3AF" }} />;
  }

  function Back({ onBack }: { onBack?: () => void }) {
    return onBack ? <div><button type="button" className="btn sm" onClick={onBack}>‹ Back</button></div> : null;
  }

  function OfflineNote({ since, retry }: { since?: number | null; retry?: () => void }) {
    const until = useSession().retryAt;
    const waiting = useWait(until);
    const from = since ? `This list is from ${listTime(since, now())}. ` : "";
    const again = (
      <button type="button" className="btn sm" disabled={waiting} onClick={retry ?? (() => void session.reload())}>Try again</button>
    );
    // Atoll asked to wait. Only the first sentence is announced: the rest counts down.
    if (until) {
      return (
        <div className="note warn">
          <b role="status">Atoll gets too many requests from you.</b>{" "}
          {from}
          {waiting ? <>Try again <Wait until={until} />.</> : null}
          <br />
          {again}
        </div>
      );
    }
    return (
      <div className="note warn" role="status">
        <b>Atoll does not answer.</b>{" "}
        {from}
        You cannot send answers or change tasks now.
        <br />
        {again}
      </div>
    );
  }

  /** Atoll has switched Buzz access off. */
  function UnavailableNote() {
    return (
      <div className="note warn" role="status">
        <b>Buzz is not available yet.</b> Atoll does not accept connections from Buzz now.
        <br />
        <button type="button" className="btn sm" onClick={() => void session.reload()}>Try again</button>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Connect

  function Entry({ label }: { label: string }) {
    const { EntryButton } = connection;
    return (
      <span className="entry">
        <EntryButton label={label} onResult={(result) => void session.entryResult(result)} />
      </span>
    );
  }

  function ConnectBody() {
    const state = useSession();
    if (state.phase === "checking") return <p className="sub" role="status">Checking your connection to Atoll…</p>;
    if (state.phase === "unavailable" && !state.me) return <div className="stack"><h3>Atoll</h3><UnavailableNote /></div>;
    if (state.phase === "offline" && !state.me) return <OfflineNote />;
    if (state.me) return <p>Connected as <b>{myName(state.me)}</b></p>;
    const failed = (
      <div aria-live="polite">
        {state.entryFailed ? <div className="note bad">Buzz could not save your code. Try again.</div> : null}
      </div>
    );
    if (state.phase === "access_removed" || state.phase === "no_read") {
      return (
        <div className="stack">
          <h3>Connect Atoll again</h3>
          {state.phase === "no_read" ? (
            <p>This access code does not let Buzz read your decisions and tasks. Create a new code.</p>
          ) : (
            <>
              <p>Atoll does not accept your access code. It was removed, has expired or is not correct.</p>
              <p className="s sub">Buzz hides your decisions and task details until you connect again.</p>
            </>
          )}
          {failed}
          <div className="row">
            <Entry label="Enter new code" />
            <Out url={codesUrl} className="btn">Create code in Atoll</Out>
          </div>
        </div>
      );
    }
    return (
      <div className="stack">
        <h3>Connect Atoll</h3>
        <p className="sub">See your decisions and tasks here, and act on them as yourself.</p>
        {state.codeUnreadable ? (
          <div className="note warn">
            Buzz cannot read your saved code. Enter it again.
            <br />
            <button type="button" className="btn sm" onClick={() => connection.openSettings()}>Open plugin settings</button>
          </div>
        ) : null}
        {failed}
        <ol className="steps">
          <li>
            <span className="n">1</span>
            <div>
              Create an access code in Atoll and copy it.
              <br />
              <Out url={codesUrl} className="btn">Create code in Atoll</Out>
            </div>
          </li>
          <li>
            <span className="n">2</span>
            <div>
              Paste the code in the private window that Buzz opens.
              <br />
              <Entry label="Enter code" />
            </div>
          </li>
        </ol>
        <p className="xs sub">
          The code lets Buzz read your decisions and tasks, change tasks and answer questions. It cannot approve anything.
          You can remove it in Atoll at any time.
        </p>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Lists

  function DecisionCard({ decision, state, open }: { decision: Decision; state: SessionState; open: () => void }) {
    const offline = state.phase === "offline";
    const asked = askedByText(decision.askedBy);
    return (
      <div className={offline ? "card old" : "card"}>
        <div className="meta">
          {decision.task.key ? <b>{decision.task.key}</b> : null}
          {decision.project ? <span>· {decision.project.name}</span> : null}
          <span className="push">{ago(decision.createdAt, now())}</span>
        </div>
        <div className="t">{decision.title}</div>
        <div className="meta">{decision.type === "approval" ? `Approval · ${asked}` : asked}</div>
        <div className="row acts">
          {decision.type === "normal" && canAnswer(state) ? (
            <button type="button" className="btn sm main" disabled={offline} onClick={open}>Answer</button>
          ) : (
            <Out url={decision.url} className="btn sm">Open in Atoll</Out>
          )}
          {decision.type === "approval" ? <span className="xs sub">You can approve only in Atoll.</span> : null}
          {decision.type === "multi_select" ? <span className="xs sub">This question takes more than one choice.</span> : null}
        </div>
      </div>
    );
  }

  function TaskCard({ task, old, open }: { task: Task; old: boolean; open: () => void }) {
    const late = groupAssigned([task], now()).late.length > 0;
    return (
      <button type="button" className={old ? "card old" : "card"} onClick={open}>
        <span className="meta">
          <b>{task.key}</b>
          {task.project ? <span>· {task.project.name}</span> : null}
          <span className="push row">
            <Dot color={task.statusColor} />
            {task.statusLabel}
          </span>
        </span>
        <span className="t">{task.title}</span>
        <span className="meta">
          {task.priority != null && task.priority < 3 ? <span>{PRIORITY[task.priority]}</span> : null}
          {task.dueDate
            ? <span className={late ? "late" : undefined}>Due {shortDate(task.dueDate, now())}</span>
            : <span>No due date</span>}
        </span>
      </button>
    );
  }

  type Tab = "decisions" | "assigned" | "board";
  type Open = { task: string } | { decision: string } | null;

  function PageBody({ board }: { board: BoardSlot }) {
    const state = useSession();
    const [tab, setTab] = useState<Tab>("decisions");
    const [open, setOpen] = useState<Open>(null);
    const uid = useId();
    const offline = state.phase === "offline";

    if (open && "task" in open) return <TaskBody taskRef={open.task} onBack={() => setOpen(null)} />;
    if (open) return <DecisionBody id={open.decision} onBack={() => setOpen(null)} />;

    const { decisions, assigned } = state;
    const count = (n: number | undefined) => (n ? ` ${n}` : "");
    const tabs: [Tab, string][] = [
      ["decisions", `My decisions${count(decisions.items ? decisions.total : undefined)}`],
      ["assigned", `Assigned to me${count(assigned.items ? assigned.total : undefined)}`],
      ["board", "Board"],
    ];
    const list = tab === "decisions" ? decisions : tab === "assigned" ? assigned : null;
    const neverLoaded = offline && !decisions.items && !assigned.items;

    function onKey(e: ReactTypes.KeyboardEvent<HTMLButtonElement>, index: number) {
      const next = e.key === "ArrowRight" ? index + 1 : e.key === "ArrowLeft" ? index - 1
        : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : null;
      if (next === null) return;
      e.preventDefault();
      const at = (next + tabs.length) % tabs.length;
      setTab(tabs[at][0]);
      e.currentTarget.parentElement?.querySelectorAll<HTMLElement>("[role=tab]")[at]?.focus();
    }

    function content() {
      if (offline && list && !list.items) return null;
      if (tab === "board") return typeof board === "function" ? board((task) => setOpen({ task })) : board;
      if (list?.failed) return <p>Atoll could not load this list.</p>;
      if (!list?.items) return <p className="sub">Loading…</p>;
      if (tab === "decisions") {
        if (!decisions.items!.length) return <p>No decisions wait for you.</p>;
        return (
          <div className="list">
            {decisions.items!.map((d) => <DecisionCard key={d.id} decision={d} state={state} open={() => setOpen({ decision: d.id })} />)}
          </div>
        );
      }
      if (!assigned.items!.length) return <p>No open tasks are assigned to you.</p>;
      const groups = groupAssigned(assigned.items!, now());
      const sections: [string, Task[]][] = [["Late", groups.late], ["Next 7 days", groups.week], ["Later or no date", groups.later]];
      return (
        <div className="list">
          {sections.filter(([, items]) => items.length).map(([title, items]) => (
            <React.Fragment key={title}>
              <h2 className="grp">{title} <span>{items.length}</span></h2>
              {items.map((t) => <TaskCard key={t.id} task={t} old={offline} open={() => setOpen({ task: t.id })} />)}
            </React.Fragment>
          ))}
        </div>
      );
    }

    return (
      <div className={tab === "board" ? "stack wide" : "stack"}>
        <div className="row">
          <h3>Atoll</h3>
          {offline ? null : (
            <button type="button" className="btn sm push" disabled={state.refreshing} onClick={() => void session.reload()}>Refresh</button>
          )}
        </div>
        {neverLoaded ? null : (
          <div className="tabs" role="tablist" aria-label="Atoll">
            {tabs.map(([key, label], i) => (
              <button
                key={key}
                type="button"
                role="tab"
                className="tab"
                id={`${uid}-${key}`}
                aria-selected={tab === key}
                aria-controls={`${uid}-panel`}
                tabIndex={tab === key ? 0 : -1}
                onClick={() => setTab(key)}
                onKeyDown={(e) => onKey(e, i)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {offline ? <OfflineNote since={list?.items ? list.loadedAt : null} /> : null}
        {neverLoaded ? null : <div role="tabpanel" id={`${uid}-panel`} aria-labelledby={`${uid}-${tab}`}>{content()}</div>}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Task

  /** Saves a whole date only: on blur or Enter when typed, at once from the picker. */
  function DueInput({ value, disabled, save }: { value: string; disabled: boolean; save: (date: string) => void }) {
    const [draft, setDraft] = useState<string | null>(null);
    const typing = useRef(false);
    function commit(next: string) {
      setDraft(null);
      typing.current = false;
      if (completeDate(next) && next !== value) save(next);
    }
    return (
      <input
        type="date"
        aria-label="Due date"
        value={draft ?? value}
        disabled={disabled}
        onPointerDown={() => { typing.current = false; }}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit(e.currentTarget.value);
          else if (e.key === "Escape") setDraft(null);
          else if (e.key !== "Tab") typing.current = true;
        }}
        onChange={(e) => {
          const next = e.currentTarget.value;
          if (!typing.current && completeDate(next)) commit(next);
          else setDraft(next);
        }}
        onBlur={(e) => commit(e.currentTarget.value)}
      />
    );
  }

  function valueText(detail: TaskDetail, field: Field, when: "still" | "now"): string {
    const { task } = detail;
    if (field === "status") return `the status is ${when} ${task.statusLabel}`;
    if (field === "priority") return task.priority == null ? `there is ${when} no priority` : `the priority is ${when} ${PRIORITY[task.priority]}`;
    if (field === "due") return task.dueDate ? `the date is ${when} ${shortDate(task.dueDate, now())}` : `there is ${when} no due date`;
    const names = task.assignees.map(nameOf).join(", ");
    return names ? `the ${FIELD_NOUN[field]} are ${when} ${names}` : `there is ${when} no assignee`;
  }
  const sentence = (text: string) => `${text[0].toUpperCase()}${text.slice(1)}.`;

  function retryText(detail: TaskDetail, field: Field, change: TaskChange): string {
    if (change.status !== undefined) return `Try ${detail.statuses.find((s) => s.key === change.status)?.label ?? change.status} again`;
    if (change.priority !== undefined) return `Try ${PRIORITY[change.priority]} again`;
    if (field === "due") return change.dueDate ? `Try ${shortDate(change.dueDate, now())} again` : "Try to clear the date again";
    return "Try again";
  }

  function Result({ taskRef, field, save, detail, blocked, editable }: { taskRef: string; field: Field; save?: Save; detail: TaskDetail; blocked: boolean; editable: boolean }) {
    const waiting = useWait(save?.retryAt);
    const refused = save && (save.status === "failed" || NOT_SAVED.includes(save.status));
    const notSaved = (more: string) => <div className="msg err"><b>Not saved.</b>{more}</div>;
    const checked = save?.checked ? ` We checked in Atoll: ${valueText(detail, field, "still")}.` : "";
    const open = <Out url={detail.task.url} className="btn sm">Open in Atoll</Out>;
    // Rules of Atoll that a person can only see to in Atoll.
    const inAtoll = save?.status === "sub_issues" ? " This task has open subtasks. Finish them in Atoll first."
      : save?.status === "refused" || save?.status === "rejected" ? " Atoll does not allow this change."
      : null;
    const retry = (change: TaskChange) => (
      <button type="button" className="btn sm" disabled={blocked || !editable || waiting} onClick={() => void session.retryTask(taskRef, field)}>
        {retryText(detail, field, change)}
      </button>
    );
    return (
      <div aria-live="polite">
        {save?.status === "saving" ? <div className="msg sub">Saving…</div> : null}
        {save?.status === "saved" ? <div className="msg ok">✓ Saved</div> : null}
        {save?.status === "unknown" ? (
          <>
            <div className="msg"><b>We do not know if this was saved.</b> Atoll did not answer in time.</div>
            {editable ? (
              <button type="button" className="btn sm" disabled={blocked || waiting} onClick={() => void session.checkTask(taskRef, field)}>Check again</button>
            ) : null}
          </>
        ) : null}
        {save?.status === "overtaken" ? (
          <>
            <div className="msg"><b>We do not know if your change was saved.</b> {sentence(valueText(detail, field, "now"))}</div>
            {retry(save.request.change)}
          </>
        ) : null}
        {refused && save.same ? notSaved(" The task already has this value.") : null}
        {refused && !save.same ? (
          <>
            {notSaved(inAtoll ?? checked)}
            {save.status === "failed" ? retry(save.request.change) : null}
            {inAtoll ? open : null}
          </>
        ) : null}
        {save?.status === "limited" ? (
          <>
            <div className="msg err">
              <b>Not saved.</b> Too many changes in a short time.
              {waiting ? <> Try again <Wait until={save.retryAt!} />.</> : null}
            </div>
            {retry(save.request.change)}
          </>
        ) : null}
        {save?.status === "forbidden" ? (
          <div className="msg err"><b>Not saved.</b> You can read this task but not change it. Ask a project admin for access.</div>
        ) : null}
      </div>
    );
  }

  function Fields({ taskRef, detail, state }: { taskRef: string; detail: TaskDetail; state: SessionState }) {
    const saves = taskOf(state, taskRef)!.saves;
    const editable = (field: Field) => canEditField(state, taskRef, field);
    const offline = state.phase !== "connected";
    const busy = Object.values(saves).some((s) => s.status === "saving");
    const blocked = offline || state.verifying || busy;
    const disabled = (field: Field) => blocked || saves[field]?.status === "unknown";
    // While a change is open, the field shows the chosen value.
    const shown = (field: Field) => {
      const save = saves[field];
      return save && (save.status === "saving" || save.status === "unknown") ? withChange(detail, save.request.change).task : detail.task;
    };
    const result = (field: Field) => (
      <Result taskRef={taskRef} field={field} save={saves[field]} detail={detail} blocked={blocked} editable={editable(field)} />
    );
    const change = (next: TaskChange) => void session.changeTask(taskRef, next);

    const status = shown("status");
    const assignees = shown("assignee").assignees;
    const ids = assignees.map((a) => a.id);
    const priority = shown("priority").priority;
    const due = shown("due").dueDate?.slice(0, 10) ?? "";
    // More people than Atoll sent: two names, the number of the others, and the way to them.
    const { assignees: sent, assigneeCount, url } = detail.task;
    const many = assigneeCount > sent.length;
    const named = sent.slice(0, 2);
    const personName = (p: Person) => `${nameOf(p)}${p.type === "agent" ? " (agent)" : ""}`;

    return (
      <dl className="fields">
        <dt>Status</dt>
        <dd>
          <Dot color={status.statusColor} />{" "}
          {editable("status") ? (
            <select aria-label="Status" value={status.status} disabled={disabled("status")} onChange={(e) => change({ status: e.currentTarget.value })}>
              {detail.statuses.some((s) => s.key === status.status) ? null : <option value={status.status}>{status.statusLabel}</option>}
              {detail.statuses.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
            </select>
          ) : status.statusLabel}
          {result("status")}
        </dd>
        <dt>Assignee</dt>
        <dd>
          {editable("assignee") ? (
            <div className="row">
              {assignees.map((a) => (
                <span className="pill" key={a.id}>
                  {nameOf(a)}
                  <button type="button" aria-label={`Remove ${nameOf(a)}`} disabled={disabled("assignee")}
                    onClick={() => change({ assigneeIds: ids.filter((id) => id !== a.id) })}>×</button>
                </span>
              ))}
              <select aria-label="Add assignee" value="" disabled={disabled("assignee")}
                onChange={(e) => { const id = e.currentTarget.value; if (id) change({ assigneeIds: [...ids, id] }); }}>
                <option value="">+ Add</option>
                {detail.members.filter((m) => !ids.includes(m.id)).map((m) => <option key={m.id} value={m.id}>{personName(m)}</option>)}
              </select>
            </div>
          ) : many ? (
            <>
              {named.map(nameOf).join(", ")} and {assigneeCount - named.length} more.{" "}
              <Out url={url} className="lnk">Change in Atoll</Out>
            </>
          ) : assignees.map(nameOf).join(", ") || "Unassigned"}
          {result("assignee")}
        </dd>
        <dt>Priority</dt>
        <dd>
          {editable("priority") ? (
            <select aria-label="Priority" value={priority == null ? "" : String(priority)} disabled={disabled("priority")}
              onChange={(e) => change({ priority: Number(e.currentTarget.value) as Priority })}>
              {priority == null ? <option value="" disabled>Not set</option> : null}
              {PRIORITY.map((label, i) => <option key={label} value={String(i)}>{label}</option>)}
            </select>
          ) : priority == null ? "Not set" : PRIORITY[priority]}
          {result("priority")}
        </dd>
        <dt>Due</dt>
        <dd>
          {editable("due") ? (
            <div className="row">
              <DueInput value={due} disabled={disabled("due")} save={(date) => change({ dueDate: date })} />
              {due ? <button type="button" className="btn sm" disabled={disabled("due")} onClick={() => change({ dueDate: null })}>Clear</button> : null}
            </div>
          ) : due ? shortDate(due, now()) : "No due date"}
          {result("due")}
        </dd>
        {detail.labels.length ? (<><dt>Labels</dt><dd>{detail.labels.join(", ")}</dd></>) : null}
        {detail.subtasks.total ? (<><dt>Subtasks</dt><dd>{detail.subtasks.done} of {detail.subtasks.total} done</dd></>) : null}
      </dl>
    );
  }

  function TaskBody({ taskRef, org, onBack }: { taskRef: string; org?: string; onBack?: () => void }) {
    const state = useSession();
    const entry = taskOf(state, taskRef);
    const connected = Boolean(state.me);
    // A link of another workspace: the same number there is another task.
    const foreign = Boolean(org !== undefined && state.me && state.me.organization.slug !== org);
    // The check starts first (this effect runs before the parent's), so the task loads after it.
    const open = () => { void session.check(); void session.openTask(taskRef); };
    useEffect(() => { if (connected && !foreign) open(); }, [taskRef, connected, foreign, state.epoch]);
    const retry = async () => { await session.reload(); await session.loadTask(taskRef); };
    const detail = entry?.detail;

    function content() {
      if (!connected) return null;
      if (foreign) return <p>This task was not found.</p>;
      if (!detail) {
        if (entry?.error === "not_found") return <p>This task was not found.</p>;
        if (entry?.error === "forbidden") return <p>You cannot see this task.</p>;
        if (entry?.error === "offline") return null;
        if (entry?.error) return <p>Atoll could not load this task.</p>;
        return <p className="sub">Loading…</p>;
      }
      const { task } = detail;
      return (
        <>
          <div className="meta">
            <b>{task.key}</b>
            {task.project ? <span>· {task.project.name}</span> : null}
            <span className="push row">
              <button type="button" className="btn sm" onClick={open}>Refresh</button>
              <Out url={task.url} className="lnk">Open in Atoll</Out>
            </span>
          </div>
          <h4>{task.title}</h4>
          <Fields taskRef={taskRef} detail={detail} state={state} />
          {canEdit(state, taskRef) ? (
            <p className="xs sub">Changes save at once, as {myName(state.me!)} via Buzz.</p>
          ) : !state.me!.actions.includes("edit_tasks") || lacksAction(entry!) ? (
            <p className="xs sub">
              Your access code cannot change tasks. <Out url={codesUrl} className="lnk">Create a new code in Atoll</Out>
            </p>
          ) : null}
          {detail.description || detail.descriptionTruncated ? (
            <div>
              <p className="xs sub">Description</p>
              <p className="s pre">{detail.description}</p>
              {detail.descriptionTruncated ? <p className="xs sub">This text is longer in Atoll.</p> : null}
            </div>
          ) : null}
          <div>
            <p className="xs sub">
              Comments ({detail.commentCount})
              {detail.commentCount > detail.comments.length ? ` · latest ${detail.comments.length}` : ""}
            </p>
            {detail.comments.map((c) => (
              <div className="sep" key={c.id}>
                <p className="xs sub"><b>{c.author ?? "Someone"}</b> · {dateTime(c.createdAt, now())}</p>
                <p className="s pre">{c.body}</p>
                {c.bodyTruncated ? <p className="xs sub">This text is longer in Atoll.</p> : null}
              </div>
            ))}
          </div>
        </>
      );
    }

    const offline = state.phase === "offline" || entry?.error === "offline";
    return (
      <div className="stack">
        <Back onBack={onBack} />
        {offline ? <OfflineNote retry={() => void retry()} /> : null}
        {content()}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Decision

  function QuestionFields({ id, question, entry, disabled, name }: { id: string; question: Question; entry: DecisionState; disabled: boolean; name: string }) {
    const text = entry.texts[question.id] ?? "";
    const helpId = useId();
    const textarea = (label: string, maxLength: number) => (
      <textarea aria-label={label} placeholder="Your answer" value={text} disabled={disabled} maxLength={maxLength}
        onChange={(e) => session.describe(id, question.id, e.currentTarget.value)} />
    );
    const about = (
      <>
        <legend>{question.label}{question.required ? "" : " (optional)"}</legend>
        {question.help ? <p className="s sub" id={helpId}>{question.help}</p> : null}
      </>
    );
    const described = question.help ? helpId : undefined;
    if (question.type === "text") {
      return (
        <fieldset className="ask" aria-describedby={described}>
          {about}
          {textarea(question.label, textLimit(question))}
        </fieldset>
      );
    }
    return (
      <fieldset className="ask" aria-describedby={described}>
        {about}
        {question.options.map((o) => {
          const checked = entry.picks[question.id] === o.value;
          return (
            <div className={checked ? "opt on" : "opt"} key={o.value}>
              <label>
                <input type="radio" name={name} checked={checked} disabled={disabled}
                  onChange={() => session.choose(id, question.id, o.value)} />
                <span>
                  {o.label}
                  {o.recommended ? <span className="rec">Recommended</span> : null}
                </span>
              </label>
              {checked && o.value === "other" ? textarea("Your answer", COMMENT_LIMIT) : null}
            </div>
          );
        })}
      </fieldset>
    );
  }

  function Form({ id, entry, state }: { id: string; entry: DecisionState; state: SessionState }) {
    const uid = useId();
    const sending = entry.send?.status === "sending";
    const offline = state.phase !== "connected";
    const questions = entry.detail!.questions;
    const ready = answersFor(entry) !== null;
    const nothing = !Object.keys(entry.picks).length && !Object.values(entry.texts).some((t) => t.trim());
    const unpicked = questions.some((q) => q.type !== "text" && !entry.picks[q.id] && (q.required || nothing));
    const waiting = useWait(entry.send?.retryAt);
    return (
      <>
        {questions.map((q) => (
          <QuestionFields key={q.id} id={id} question={q} entry={entry} disabled={sending} name={`${uid}-${q.id}`} />
        ))}
        <div className="row">
          <button type="button" className="btn main" disabled={!ready || sending || offline || state.verifying || entry.loading || waiting} onClick={() => void session.send(id)}>
            {sending ? "Sending…" : "Send answer"}
          </button>
          {ready ? null : <span className="hint">{unpicked ? "Choose an answer first." : "Describe your answer first."}</span>}
        </div>
        <p className="xs sub">Atoll saves the answer as {myName(state.me!)}, via Buzz. You cannot change it after you send it.</p>
      </>
    );
  }

  function NoticeNote({ entry }: { entry?: DecisionState }) {
    const notice = entry?.notice;
    const held = entry?.send?.status === "limited" ? entry.send.retryAt : undefined;
    const waiting = useWait(held);
    if (!notice) return null;
    if (notice.kind === "answered") {
      return (
        <div className="note warn">
          {notice.afterSend ? <><b>Your answer was not sent.</b>{" "}</> : null}
          {notice.by} answered this question{notice.at ? ` at ${clock(notice.at)}` : ""}.
        </div>
      );
    }
    if (notice.kind === "closed") {
      const more = "It does not need an answer any more.";
      return (
        <div className="note warn">
          {notice.afterSend
            ? <><b>Your answer was not sent.</b> This question is closed. {more}</>
            : <><b>This question is closed.</b> {more}</>}
        </div>
      );
    }
    if (notice.kind === "not_found" && notice.unsure) {
      return <div className="note warn"><b>We do not know if your answer was sent.</b> This question is not in Atoll any more.</div>;
    }
    const why = {
      changed: "The question changed after you opened it. This is the new version.",
      not_sent: held
        ? <>Too many changes in a short time.{waiting ? <> Try again <Wait until={held} />.</> : null} Your answer is still here.</>
        : "Atoll did not take it. Your choice is still here.",
      forbidden: "You cannot answer this question.",
      needs_atoll: "You cannot answer this question.",
      not_found: "This question is not in Atoll any more.",
      rejected: "Atoll does not accept it. Make it shorter, and remove passwords or keys. Your answer is still here.",
      invalid: "",
      no_action: "",
    }[notice.kind];
    return <div className="note warn"><b>Your answer was not sent.</b> {why}</div>;
  }

  function DecisionBody({ id, onBack }: { id: string; onBack?: () => void }) {
    const state = useSession();
    const entry = state.answers[id];
    const connected = Boolean(state.me);
    useEffect(() => { if (connected) { void session.check(); void session.openDecision(id); } }, [id, connected, state.epoch]);
    const retry = async () => { await session.reload(); await session.loadDecision(id); };
    const detail = entry?.detail;
    const send = entry?.send;
    const notice = entry?.notice;
    const waiting = useWait(send?.retryAt);
    const toList = onBack ? <button type="button" className="btn" onClick={onBack}>Back to My decisions</button> : null;

    function content() {
      if (!connected) return null;
      const answered = notice?.kind === "answered" ? notice : null;
      if (!detail) {
        if (answered) {
          return (
            <>
              {answered.answerText ? <div className="note pre"><span className="sub">{answered.by}'s answer</span><br />{answered.answerText}</div> : null}
              <div className="row">{toList}</div>
            </>
          );
        }
        // The notice above already says that it is gone.
        if (notice?.kind === "not_found") return <div className="row">{toList}</div>;
        if (entry?.error === "not_found") return <p>This question was not found.</p>;
        if (entry?.error === "forbidden") return <p>You cannot see this question.</p>;
        if (entry?.error === "offline") return null;
        if (entry?.error) return <p>Atoll could not load this question.</p>;
        return <p className="sub">Loading…</p>;
      }
      const { decision } = detail;
      const head = (link = true) => (
        <>
          <div className="meta">
            {decision.task.key ? <b>{decision.task.key}</b> : null}
            <span>· {askedByText(decision.askedBy)}</span>
            {link ? <Out url={decision.url} className="lnk push">Open in Atoll</Out> : null}
          </div>
          <h4>{decision.title}</h4>
        </>
      );
      if (send?.status === "sent") {
        return (
          <>
            {head()}
            <div className="note pre" role="status"><b className="ok">✓ Answer sent</b><br />{send.text}</div>
            <div className="row">{toList}</div>
          </>
        );
      }
      // A repeat of an unsettled answer stays in this view until Atoll has answered.
      if (send && (send.status === "unknown" || send.again)) {
        return (
          <>
            {head()}
            <div className="note warn" role="status">
              <b>We do not know if your answer was sent.</b> Atoll did not answer in time. Check before you send it again.
              {canAnswer(state) ? (
                <>
                  <br />
                  <button type="button" className="btn sm" disabled={send.status === "sending" || state.phase !== "connected" || state.verifying || waiting}
                    onClick={() => void session.checkAnswer(id)}>Check again</button>
                </>
              ) : null}
            </div>
            <div className="note pre"><span className="sub">Your answer</span><br />{send.text}</div>
          </>
        );
      }
      if (answered) {
        return (
          <>
            {head(false)}
            {answered.answerText ? <div className="note pre"><span className="sub">{answered.by}'s answer</span><br />{answered.answerText}</div> : null}
            <div className="row">{toList}<Out url={decision.url} className="lnk">Open in Atoll</Out></div>
          </>
        );
      }
      if (detail.status === "closed" || detail.status === "cancelled") {
        return (
          <>
            {head()}
            <div className="row">{toList}</div>
          </>
        );
      }
      const body = detail.body || decision.summary;
      // Only these notices leave the person something to send.
      const over = notice && notice.kind !== "changed" && notice.kind !== "not_sent" && notice.kind !== "rejected";
      const form = answerable(detail) && canAnswer(state) && !over;
      const cannot = decision.type === "normal" && detail.status === "open" && (!canAnswer(state) || notice?.kind === "no_action");
      return (
        <>
          {/* Without a form, the one "Open in Atoll" is the button below. */}
          {head(form)}
          {body ? <p className="pre">{body}</p> : null}
          {detail.bodyTruncated || detail.hasPreview ? (
            <div className="note">
              This question has more text or a preview in Atoll. <Out url={decision.url} className="lnk">Open in Atoll</Out>
            </div>
          ) : null}
          {form ? (
            <Form id={id} entry={entry} state={state} />
          ) : (
            <div className="row">
              <Out url={decision.url} className="btn">Open in Atoll</Out>
              {decision.type === "approval" ? <span className="xs sub">You can approve only in Atoll.</span> : null}
              {decision.type === "multi_select" ? <span className="xs sub">This question takes more than one choice.</span> : null}
              {cannot ? <span className="xs sub">Your access code cannot answer questions.</span> : null}
            </div>
          )}
        </>
      );
    }

    const offline = state.phase === "offline" || entry?.error === "offline";
    return (
      <div className="stack">
        <Back onBack={onBack} />
        <div aria-live="polite"><NoticeNote entry={entry} /></div>
        {offline ? <OfflineNote retry={() => void retry()} /> : null}
        {content()}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Settings

  function SettingsBody() {
    const state = useSession();
    const [asking, setAsking] = useState(false);
    const cancel = useRef<HTMLButtonElement | null>(null);
    useEffect(() => { if (asking) cancel.current?.focus(); }, [asking]);
    const offlineWithoutMe = (state.phase === "offline" || state.phase === "unavailable") && !state.me;
    if (!state.me && !offlineWithoutMe) return <ConnectBody />;

    if (asking) {
      return (
        <div className="stack" role="group" aria-label="Disconnect Atoll?">
          <h4>Disconnect Atoll?</h4>
          <p>
            Buzz deletes your code from this computer and hides your decisions and task details. Task keys and links in
            messages stay as normal text. Nothing changes in Atoll.
          </p>
          <p className="s sub">The code still exists in Atoll. To cancel it everywhere, <Out url={manageCodesUrl} className="lnk">remove it in Atoll</Out>.</p>
          <div aria-live="polite">
            {state.disconnectFailed ? <div className="note bad">Buzz could not delete your code. You are still connected. Try again.</div> : null}
          </div>
          <div className="row">
            <button ref={cancel} type="button" className="btn push" disabled={state.disconnecting} onClick={() => setAsking(false)}>Cancel</button>
            <button type="button" className="btn danger" disabled={state.disconnecting} onClick={() => void session.disconnect()}>Disconnect</button>
          </div>
        </div>
      );
    }
    return (
      <div className="stack">
        <h3>Atoll</h3>
        {state.me ? (
          <>
            <div className="row">
              <Dot color="#22a06b" />
              <span>Connected as <b>{myName(state.me)}</b></span>
            </div>
            <p className="s sub">{state.me.organization.name}. Your changes show in Atoll under your name, with “via Buzz”.</p>
            <p className="s sub">Your code ends on {longDate(state.me.expiresAt)}.</p>
          </>
        ) : null}
        {state.phase === "unavailable" && !state.me ? <UnavailableNote /> : state.phase === "offline" ? <OfflineNote /> : null}
        <div className="row">
          <button type="button" className="btn" onClick={() => setAsking(true)}>Disconnect</button>
          <Out url={manageCodesUrl} className="lnk">Manage codes in Atoll</Out>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // Public views. Without a connection they show no task data.

  function Gate({ children }: Children) {
    const state = useSession();
    return state.me || state.phase === "offline" ? <>{children}</> : <ConnectBody />;
  }

  function AtollPage({ board }: { board?: BoardSlot }) {
    const state = useSession();
    useCheck();
    return (
      <Root>
        <Gate><PageBody key={state.epoch} board={board} /></Gate>
      </Root>
    );
  }

  /** `taskRef` is a task id, or "project-slug/number" of a link with its workspace in `org`. */
  function TaskView({ taskRef, org, onBack }: { taskRef: string; org?: string; onBack?: () => void }) {
    useCheck();
    return (
      <Root>
        <Gate><TaskBody key={taskRef} taskRef={taskRef} org={org} onBack={onBack} /></Gate>
      </Root>
    );
  }

  function DecisionView({ id, onBack }: { id: string; onBack?: () => void }) {
    useCheck();
    return (
      <Root>
        <Gate><DecisionBody key={id} id={id} onBack={onBack} /></Gate>
      </Root>
    );
  }

  function ConnectView() {
    useCheck();
    return <Root><ConnectBody /></Root>;
  }

  function SettingsView() {
    const state = useSession();
    useCheck();
    return <Root><SettingsBody key={state.epoch} /></Root>;
  }

  function DisconnectedLinkCard() {
    return (
      <Root kind="inline">
        <div className="card linkcard">
          <span className="s sub">Connect Atoll to see this task here.</span>
          {/* The card sits inside Buzz's link: the click must not open that too. */}
          <button type="button" className="btn sm push" onClick={(e) => { e.preventDefault(); e.stopPropagation(); connection.openSettings(); }}>Connect</button>
        </div>
      </Root>
    );
  }

  return { AtollPage, TaskView, DecisionView, ConnectView, SettingsView, DisconnectedLinkCard };
}
