// What the session and the screens need. atoll.ts and host.ts implement them.
import type { ComponentType } from "react";
import type {
  AnswerRequest, BoardProject, Decision, DecisionDetail, Me, Page, Project, Status, Task, TaskDetail, TaskRequest, TaskResult,
} from "./types";

/** A background read has its own budget, so it cannot use up the person's limit. */
export type ReadOptions = { background?: boolean };

/**
 * Every method rejects with a ClientError. Each write takes its repeat key in the
 * request: after "unknown" the same request is sent again with the same key.
 */
export interface AtollClient {
  me(options?: ReadOptions): Promise<Me>;
  decisions(): Promise<Page<Decision>>;
  decision(id: string): Promise<DecisionDetail>;
  assigned(): Promise<Page<Task>>;
  /** A task by UUID, key or number, with the statuses and assignees it can have. */
  task(ref: string): Promise<TaskDetail>;
  /** One task for a chip or a link card. Always a background read. */
  lookup(ref: string): Promise<Task>;
  projects(options?: ReadOptions): Promise<Page<Project>>;
  board(projectId: string, closed: boolean, options?: ReadOptions): Promise<Page<Task> & { project: BoardProject }>;
  statuses(projectId: string, options?: ReadOptions): Promise<Status[]>;
  search(query: string): Promise<Page<Task>>;
  updateTask(request: TaskRequest): Promise<TaskResult>;
  answer(request: AnswerRequest): Promise<void>;
}

/** "error" may follow a save, so the caller checks status(). */
export type EntryResult = "saved" | "cancelled" | "error";

/** The person's access code, held by Buzz. The plugin never sees it. */
export interface Connection {
  status(): Promise<"saved" | "missing" | "unreadable">;
  /** Buzz's own button: the person's click on it opens Buzz's private window. */
  EntryButton: ComponentType<{ label: string; onResult(result: EntryResult): void }>;
  clear(): Promise<void>;
  openSettings(): void;
}
