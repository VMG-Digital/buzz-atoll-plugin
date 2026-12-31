// Shapes of "use Atoll as yourself", after the parsers in atoll.ts. All text from Atoll is plain text.

export type Action = "read" | "edit_tasks" | "answer_asks";

export type Me = {
  member: { id: string; name: string | null };
  organization: { id: string; name: string; slug: string };
  actions: Action[];
  expiresAt: string;
};

export type ActorType = "human" | "agent" | "integration";
export type Person = { id: string; name: string | null; type: ActorType };
export type Actor = { name: string | null; type: ActorType };

/** A list as far as it was loaded; `total` is all that the person can see. */
export type Page<T> = { items: T[]; total: number };

export type ProjectRef = { id: string; name: string; slug: string };
export type Project = ProjectRef & { keyPrefix: string; url: string };
export type BoardProject = Project & { archived: boolean };

/** 0 urgent, 1 high, 2 medium, 3 low. */
export type Priority = 0 | 1 | 2 | 3;

export type Task = {
  id: string;
  number: number;
  key: string;
  title: string;
  url: string;
  project: ProjectRef | null;
  status: string;
  statusLabel: string;
  statusColor: string | null;
  priority: Priority | null;
  /** YYYY-MM-DD */
  dueDate: string | null;
  /** At most 50; `assigneeCount` says how many there are. */
  assignees: Person[];
  assigneeCount: number;
  canEdit: boolean;
  archived: boolean;
  updatedAt: string;
  /** Opaque: only compared for equality. */
  version: string;
};

export type Status = { key: string; label: string; color: string | null; stage: string };
export type Comment = { id: string; author: string | null; createdAt: string; body: string; bodyTruncated: boolean };

export type TaskDetail = {
  task: Task;
  description: string;
  descriptionTruncated: boolean;
  labels: string[];
  subtasks: { total: number; done: number };
  comments: Comment[];
  commentCount: number;
  /** Empty when the task has no project or the person may not edit it. */
  statuses: Status[];
  members: Person[];
};

/** Exactly one field per change. */
export type TaskChange =
  | { status: string; assigneeIds?: never; priority?: never; dueDate?: never }
  | { assigneeIds: string[]; status?: never; priority?: never; dueDate?: never }
  | { priority: Priority; status?: never; assigneeIds?: never; dueDate?: never }
  | { dueDate: string | null; status?: never; assigneeIds?: never; priority?: never };

export type Decision = {
  id: string;
  revisionId: string;
  /** Only "normal" can be answered here. */
  type: "normal" | "approval" | "multi_select";
  title: string;
  summary: string;
  task: { id: string; key: string | null; title: string };
  project: ProjectRef | null;
  askedBy: Actor;
  createdAt: string;
  url: string;
};

export type Option = { value: string; label: string; recommended: boolean };

export type Question = {
  id: string;
  /** "unsupported": only Atoll can answer it. */
  type: "choice" | "yesno" | "text" | "unsupported";
  label: string;
  help: string | null;
  required: boolean;
  options: Option[];
  maxLength: number | null;
};

export type DecisionDetail = {
  decision: Decision;
  status: "open" | "answered" | "closed" | "cancelled";
  canAnswer: boolean;
  answeredBy: Actor | null;
  answeredAt: string | null;
  body: string;
  bodyTruncated: boolean;
  hasPreview: boolean;
  questions: Question[];
};

/** Whom the screen showed when the person decided. Atoll refuses another. */
export type Expected = { memberId: string; organizationId: string };

/** A write as it is kept, so that a repeat is the same request. */
export type TaskRequest = { expected: Expected; taskId: string; version: string; change: TaskChange; key: string };
export type TaskResult = { version: string; repeated: boolean };

export type AnswerValue = { value: string; comment?: string };
export type Answers = Record<string, AnswerValue>;
export type AnswerRequest = { expected: Expected; askId: string; revisionId: string; answers: Answers; key: string };

/** The answer an ask already has. */
export type GivenAnswer = { by: string | null; at: string; answers: Answers; comment: string | null };

/**
 * access: the code is not accepted (401).
 * offline: Atoll did not take the request. A write that fails like this was NOT done.
 * limited (429): not done; nothing may be sent before `retryAt`.
 * no_action: the code does not have this action. wrong_owner: the code is another person's.
 * forbidden, not_found, changed, closed, sub_issues, refused, needs_atoll, rejected (the value is
 * not allowed), invalid (an error in the plugin): definitely not done.
 * answered: the question already has an answer.
 * unknown: a write may or may not have been done.
 */
export type ClientErrorKind =
  | "access" | "offline" | "limited" | "no_action" | "wrong_owner" | "forbidden" | "not_found" | "changed"
  | "answered" | "closed" | "sub_issues" | "refused" | "needs_atoll" | "rejected" | "invalid" | "unknown";

export class ClientError extends Error {
  readonly kind: ClientErrorKind;
  /** Set for "limited". */
  readonly retryAt?: number;
  /** Set for "answered" when the code may read it. */
  readonly answer?: GivenAnswer;

  constructor(kind: ClientErrorKind, more: { retryAt?: number; answer?: GivenAnswer } = {}) {
    super(`Atoll request failed: ${kind}`);
    this.name = "ClientError";
    this.kind = kind;
    this.retryAt = more.retryAt;
    this.answer = more.answer;
  }
}
