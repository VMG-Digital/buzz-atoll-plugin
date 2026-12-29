// The two things a real build has to supply. fake.ts implements both.
import type { ComponentType } from "react";
import type { Answer, Decision, DecisionDetail, Me, Task, TaskChange, TaskDetail } from "./types";

/**
 * Every method rejects with a ClientError. Each write takes an idempotency key:
 * after "unknown" the same request is sent again with the same key, and the
 * implementation must then report the outcome of the first one, not do it twice.
 */
export interface AtollClient {
  me(): Promise<Me>;
  decisions(): Promise<Decision[]>;
  decision(id: string): Promise<DecisionDetail>;
  assigned(): Promise<Task[]>;
  task(number: number): Promise<TaskDetail>;
  updateTask(number: number, change: TaskChange, key: string): Promise<void>;
  answer(id: string, revision: number, answers: Answer[], key: string): Promise<void>;
}

/** "error" may follow a save, so the caller checks status(). */
export type EntryResult = "saved" | "cancelled" | "error";

/** The person's access code. The real one wraps Buzz's host.secrets; the plugin never sees the code. */
export interface Connection {
  status(): Promise<"saved" | "missing" | "unreadable">;
  /** Buzz's own button: the person's click on it opens Buzz's private window. */
  EntryButton: ComponentType<{ label: string; onResult(result: EntryResult): void }>;
  clear(): Promise<void>;
  openSettings(): void;
}
