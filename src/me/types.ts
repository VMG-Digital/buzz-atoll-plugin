// Shapes of "use Atoll as yourself". All text from Atoll is plain text.

export type Action = "read" | "edit_tasks" | "answer_asks";

export type Me = {
  member: { id: string; name: string };
  organization: { id: string; name: string; slug: string };
  actions: Action[];
  expiresAt: string;
};

export type Person = { id: string; name: string; type: "human" | "agent" };

/** 0 urgent, 1 high, 2 medium, 3 low. */
export type Priority = 0 | 1 | 2 | 3;

export type Task = {
  id: string;
  number: number;
  key: string;
  title: string;
  url: string;
  project: { name: string };
  status: string;
  statusLabel: string;
  statusColor: string | null;
  priority: Priority | null;
  /** YYYY-MM-DD */
  dueDate: string | null;
  assignees: Person[];
  updatedAt: string;
  version: number;
};

export type Status = { key: string; label: string; color: string | null };
export type Comment = { id: string; author: string; createdAt: string; body: string };

export type TaskDetail = {
  task: Task;
  description: string;
  labels: string[];
  subtasks: { total: number; done: number };
  comments: Comment[];
  commentCount: number;
  statuses: Status[];
  members: Person[];
  canEdit: boolean;
};

/** Exactly one field per change. */
export type TaskChange =
  | { status: string; assigneeIds?: never; priority?: never; dueDate?: never }
  | { assigneeIds: string[]; status?: never; priority?: never; dueDate?: never }
  | { priority: Priority; status?: never; assigneeIds?: never; dueDate?: never }
  | { dueDate: string | null; status?: never; assigneeIds?: never; priority?: never };

export type Decision = {
  id: string;
  revision: number;
  title: string;
  summary: string;
  taskKey: string;
  projectName: string;
  askedBy: { name: string; type: "human" | "agent" };
  createdAt: string;
  url: string;
  mode: "answer" | "open_approval" | "open_multi";
};

export type Option = { value: string; label: string; description?: string; recommended?: boolean };

export type Question =
  | { id: string; type: "choice"; label: string; options: Option[] }
  | { id: string; type: "text"; label: string };

export type DecisionDetail = { decision: Decision; body: string; questions: Question[] };

export type Answer = { questionId: string; value: string } | { questionId: string; other: string };

/**
 * access: the code is not accepted (401).
 * offline: Atoll did not take the request (503, 429, or a network error before it was sent).
 *   A write that fails like this was NOT done.
 * forbidden (403), not_found, changed: definitely not done.
 * answered: the question already has an answer.
 * unknown: a write may or may not have been done.
 */
export type ClientErrorKind = "access" | "offline" | "forbidden" | "not_found" | "changed" | "answered" | "unknown";

export class ClientError extends Error {
  readonly kind: ClientErrorKind;
  /** Set for "answered". */
  readonly by?: string;
  readonly at?: string;
  readonly answerText?: string;

  constructor(kind: ClientErrorKind, answered?: { by: string; at: string; answerText: string }) {
    super(`Atoll request failed: ${kind}`);
    this.name = "ClientError";
    this.kind = kind;
    this.by = answered?.by;
    this.at = answered?.at;
    this.answerText = answered?.answerText;
  }
}
