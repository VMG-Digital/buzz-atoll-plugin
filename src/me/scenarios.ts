// States for the preview and its tests, on the fake server. Not part of the plugin.
import { ID, type FakeServer } from "./fake-server";
import type { Session } from "./session";

const FOREVER = Number.POSITIVE_INFINITY;

/** `after` runs once the first connection is made. */
export const SCENARIOS: {
  id: string;
  title: string;
  code?: "missing" | "unreadable";
  setup?: (server: FakeServer) => void;
  after?: (server: FakeServer, session: Session) => Promise<void>;
}[] = [
  { id: "connected", title: "Connected" },
  { id: "not_connected", title: "Not connected", code: "missing" },
  { id: "unreadable", title: "Code cannot be read", code: "unreadable" },
  { id: "wrong_code", title: "Code wrong or ended", setup: (f) => { f.control.ended = true; } },
  { id: "access_removed", title: "Access removed during use", after: async (f, s) => { f.control.ended = true; await s.reload(); } },
  { id: "offline", title: "Offline, with a list", after: async (f, s) => { f.control.fail("*", "offline", { times: FOREVER }); await s.reload(); } },
  { id: "offline_first", title: "Offline, no list", setup: (f) => f.control.fail("*", "offline", { times: FOREVER }) },
  { id: "nothing", title: "Nothing to decide", setup: (f) => { f.control.asks = []; } },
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
  { id: "unavailable", title: "Buzz access off in Atoll", setup: (f) => { f.control.off = true; } },
  { id: "old_buzz", title: "Buzz too old" },
  { id: "limited", title: "Too many requests", after: async (f, s) => { f.control.fail("me", "limited", { retryAfter: "20" }); await s.reload(); } },
  { id: "no_read", title: "Code cannot read tasks", setup: (f) => { f.control.actions = ["edit_tasks"]; } },
  // The person's actions are read with edit_tasks; Atoll refuses it at the change.
  { id: "no_action", title: "Code loses the right to change", after: async (f) => { f.control.actions = ["read", "answer_asks"]; } },
  { id: "overtaken", title: "Someone changed the same field", setup: (f) => f.control.fail("updateTask", "unknown") },
  { id: "sub_issues", title: "Open subtasks" },
  { id: "refused", title: "Another rule of Atoll", setup: (f) => f.control.fail("updateTask", "refused") },
  { id: "rejected", title: "Value not allowed", setup: (f) => f.control.fail("updateTask", "rejected") },
  { id: "save_limited", title: "Too many changes", setup: (f) => f.control.fail("updateTask", "limited", { retryAfter: "20" }) },
  { id: "closed", title: "Question closed", setup: (f) => { f.control.decision(ID.d214).status = "closed"; } },
  { id: "answer_rejected", title: "Answer not accepted", setup: (f) => f.control.fail("answer", "rejected") },
  { id: "answer_limited", title: "Too many answers", setup: (f) => f.control.fail("answer", "limited", { retryAfter: "20" }) },
  {
    id: "more", title: "More in Atoll, with help",
    setup: (f) => {
      const ask = f.control.decision(ID.d214);
      ask.bodyTruncated = true;
      ask.questions.push({
        id: "q2", type: "text", label: "Anything else?", help: "For example, a day when no email may go out.", required: false,
        comment: false, options: [], maxLength: null,
      });
    },
  },
  {
    id: "long", title: "Long texts, many people",
    setup: (f) => {
      const task = f.control.task(207);
      task.assignees = [ID.robin, ...Array.from({ length: 59 }, () => ID.kim)];
      task.descriptionTruncated = true;
      task.comments[0].bodyTruncated = true;
    },
  },
  { id: "many_tasks", title: "Board with many tasks", setup: (f) => { f.control.boardTotal = 812; } },
];
