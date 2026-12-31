// The client against the fake server: what it sends and how it reads every kind of answer.
import type { HostResponse } from "@buzz/author";
import * as React from "react";
import { describe, expect, it } from "vitest";
import { BACKGROUND_LIMIT, createAtollClient } from "./atoll";
import type { AtollClient } from "./client";
import { createFakeServer, FAKE_NOW, ID, type Failure } from "./fake-server";
import type { SlotRequest } from "./host";
import type { ClientErrorKind } from "./types";

function world() {
  let time = FAKE_NOW;
  const server = createFakeServer(React, { now: () => time });
  const sent: SlotRequest[] = [];
  const client = createAtollClient({
    request: (input) => { sent.push(input); return server.host.request(input); },
    now: () => time,
  });
  return { ...server, client, sent, later: (ms: number) => { time += ms; } };
}

/** A client whose host gives these answers, one after the other, and then the last one again. */
function answering(...answers: (Partial<HostResponse> & { json?: unknown } | Error)[]) {
  const sent: SlotRequest[] = [];
  const client = createAtollClient({
    request: async (input) => {
      sent.push(input);
      const next = answers.length > 1 ? answers.shift()! : answers[0];
      if (next instanceof Error) throw next;
      return { status: next.status ?? 200, headers: next.headers ?? {}, body: next.body ?? JSON.stringify(next.json ?? {}) };
    },
    now: () => FAKE_NOW,
  });
  return { client, sent };
}

const EXPECTED = { memberId: ID.robin, organizationId: ID.example };
const change = (client: AtollClient) => client.updateTask({
  expected: EXPECTED, taskId: ID.task207, version: "0000000000000001", change: { priority: 0 }, key: "invented-repeat-key-1",
});
const reply = (client: AtollClient) => client.answer({
  expected: EXPECTED, askId: ID.d214, revisionId: "revision-1214-1", answers: { q1: { value: "daily" } }, key: "invented-repeat-key-2",
});
const kind = (promise: Promise<unknown>) => promise.then(() => "ok", (error) => error.kind as ClientErrorKind);

const rawTask = (more: object = {}) => ({
  id: ID.task207, number: 207, key: "EX-207", title: "T", url: "https://atollhq.com/example/projects/website/issues/207",
  project: null, status: "todo", statusLabel: "To do", statusColor: null, priority: null, dueDate: null, assignees: [],
  assigneeCount: 0, canEdit: true, archived: false, createdAt: "2026-12-01T09:00:00Z", updatedAt: "2026-12-01T09:00:00Z",
  version: "v1", ...more,
});
const list = (key: string, items: unknown[], more: object = {}) =>
  ({ json: { [key]: items, total: items.length, limit: 100, offset: 0, nextOffset: null, ...more } });

describe("requests", () => {
  it("name the slot and set no header but Accept and Content-Type", async () => {
    const { client, sent, control } = world();
    await client.me();
    await client.task(ID.task207);
    await client.search("page & more");
    await change(client);
    await reply(client);
    for (const request of sent) {
      expect(request.url.startsWith("https://atollhq.com/api/chat/v1/")).toBe(true);
      expect(request).toMatchObject({ secretSlot: "atoll-access", timeoutMs: 20_000 });
      expect(Object.keys(request.headers!)).toEqual(request.body ? ["Accept", "Content-Type"] : ["Accept"]);
    }
    expect(control.violations).toEqual([]);
    expect(control.callsOf("search")[0].query.get("q")).toBe("page & more");
  });

  it("send exactly the contract bodies", async () => {
    const { client, control } = world();
    await change(client);
    await reply(client);
    expect(control.bodies("updateTask")).toEqual([
      { expected: EXPECTED, idempotencyKey: "invented-repeat-key-1", version: "0000000000000001", changes: { priority: 0 } },
    ]);
    expect(control.bodies("answer")).toEqual([
      { expected: EXPECTED, idempotencyKey: "invented-repeat-key-2", revisionId: "revision-1214-1", answers: { q1: { value: "daily" } } },
    ]);
  });

  it("put only UUIDs, keys and numbers into a path", async () => {
    const { client, sent } = world();
    for (const bad of ["", "..", "../me", "ap-1", "AP-12345678", "12345678", "AP-1/x", "#12", "d-214"]) {
      expect(await kind(client.task(bad)), bad).toBe("not_found");
    }
    expect(await kind(client.decision("../me"))).toBe("not_found");
    expect(await kind(client.statuses("website"))).toBe("not_found");
    expect(await kind(client.board("a/b", false))).toBe("not_found");
    expect(await kind(client.updateTask({ expected: EXPECTED, taskId: "EX-207", version: "1", change: { priority: 0 }, key: "k" }))).toBe("not_found");
    expect(sent).toEqual([]);
    for (const good of ["EX-207", "207", ID.task207]) expect((await client.task(good)).task.id).toBe(ID.task207);
  });
});

describe("errors", () => {
  const table: [Failure, ClientErrorKind, ClientErrorKind][] = [
    ["access", "access", "access"],
    ["offline", "offline", "offline"],
    ["unknown", "offline", "unknown"],
    ["no_action", "no_action", "no_action"],
    ["wrong_owner", "wrong_owner", "wrong_owner"],
    ["forbidden", "forbidden", "forbidden"],
    ["needs_atoll", "needs_atoll", "needs_atoll"],
    ["not_found", "not_found", "not_found"],
    ["changed", "changed", "changed"],
    ["answered", "answered", "answered"],
    ["closed", "closed", "closed"],
    ["sub_issues", "sub_issues", "sub_issues"],
    ["refused", "refused", "refused"],
    ["reused", "invalid", "invalid"],
    ["rejected", "rejected", "rejected"],
    ["invalid", "invalid", "invalid"],
    ["limited", "limited", "limited"],
    ["busy", "offline", "offline"],
    ["unavailable", "offline", "unknown"],
    ["server", "offline", "unknown"],
    ["broken", "offline", "unknown"],
  ];
  it.each(table)("%s: a read is %s, a write is %s", async (failure, read, write) => {
    const first = world();
    first.control.fail("me", failure);
    expect(await kind(first.client.me())).toBe(read);
    const second = world();
    second.control.fail("updateTask", failure);
    expect(await kind(change(second.client))).toBe(write);
  });

  it.each([
    [{ status: 302 }, "offline", "unknown"],
    [{ status: 201 }, "offline", "unknown"],
    [{ status: 502, body: "<html>" }, "offline", "unknown"],
    [{ status: 503, json: { code: "something_new" } }, "offline", "unknown"],
    [{ status: 409, json: { code: "ambiguous_task" } }, "not_found", "not_found"],
    [{ status: 403, json: { code: "something_new" } }, "invalid", "invalid"],
    [{ status: 418 }, "invalid", "invalid"],
    [new Error("Host request failed; outcome unknown"), "offline", "unknown"],
    [new Error("Plugins or Buzz changed while the request ran, so its response was discarded; outcome unknown"), "offline", "unknown"],
    [new Error("No saved value; nothing was sent"), "offline", "offline"],
  ] as const)("answer %o", async (answer, read, write) => {
    expect(await kind(answering(answer).client.me())).toBe(read);
    expect(await kind(change(answering(answer).client))).toBe(write);
  });

  it("carry no text from Atoll or Buzz", async () => {
    for (const answer of [{ status: 400, json: { code: "invalid_request", error: "SECRET TEXT" } }, new Error("SECRET TEXT")]) {
      const error = await answering(answer).client.me().catch((e) => e);
      expect(error.message).toMatch(/^Atoll request failed: \w+$/);
      expect(JSON.stringify(error)).not.toContain("SECRET");
    }
  });

  it("read the current answer of an already answered ask, when Atoll gives one", async () => {
    const { client, control } = world();
    control.fail("answer", "answered");
    const error = await reply(client).catch((e) => e);
    expect(error.answer).toMatchObject({ by: "Kim Sand", answers: { q1: { value: "daily" } } });
    const without = await reply(answering({ status: 409, json: { code: "already_answered", url: "https://atollhq.com/x" } }).client).catch((e) => e);
    expect(without).toMatchObject({ kind: "answered", answer: undefined });
  });
});

describe("rate limits", () => {
  it.each([
    ["30", 30_000],
    [new Date(FAKE_NOW + 120_000).toUTCString(), 120_000],
    [undefined, 60_000],
    ["soon", 60_000],
    ["-5", 60_000],
    ["1.5", 60_000],
    ["0", 1_000],
    ["99999", 900_000],
    [new Date(FAKE_NOW - 120_000).toUTCString(), 1_000],
  ])("waits for Retry-After %s", async (header, wait) => {
    const { client, control } = world();
    control.fail("me", "limited", { retryAfter: header });
    expect(await client.me().catch((e) => e.retryAt)).toBe(FAKE_NOW + wait);
  });

  it("sends no read before the time, and keeps writes apart", async () => {
    const { client, control, sent, later } = world();
    control.fail("me", "limited", { retryAfter: "30" });
    expect(await kind(client.me())).toBe("limited");
    expect(await kind(client.decisions())).toBe("limited");
    expect(sent).toHaveLength(1);
    await change(client);
    expect(sent).toHaveLength(2);
    later(30_000);
    await client.me();
    expect(sent).toHaveLength(3);
  });

  it("sends no write before the time, and keeps reads apart", async () => {
    const { client, control, sent } = world();
    control.fail("updateTask", "limited", { retryAfter: "30" });
    expect(await kind(change(client))).toBe("limited");
    expect(await kind(reply(client))).toBe("limited");
    await client.me();
    expect(sent).toHaveLength(2);
  });

  it("gives background reads a budget of their own", async () => {
    const { client, sent, later } = world();
    for (let i = 0; i < BACKGROUND_LIMIT; i++) await client.lookup("207");
    expect(await kind(client.lookup("207"))).toBe("limited");
    expect(await kind(client.me({ background: true }))).toBe("limited");
    expect(sent).toHaveLength(BACKGROUND_LIMIT);
    await client.me();
    expect(sent).toHaveLength(BACKGROUND_LIMIT + 1);
    later(60_000);
    await client.lookup("207");
    expect(sent).toHaveLength(BACKGROUND_LIMIT + 2);
  });
});

describe("reading answers", () => {
  it("follows the pages of a long list", async () => {
    const { client, control } = world();
    const [first] = control.projects;
    for (let i = 0; i < 230; i++) control.projects.push({ ...first, id: `00000000-0000-4000-9000-${String(i).padStart(12, "0")}`, name: `P${i}` });
    const projects = await client.projects();
    expect(projects.items).toHaveLength(232);
    expect(projects.total).toBe(232);
    expect(control.callsOf("projects").map((c) => [c.query.get("limit"), c.query.get("offset")]))
      .toEqual([["100", "0"], ["100", "100"], ["100", "200"]]);
  });

  it("stops after five pages and keeps the total", async () => {
    const { client, control } = world();
    const [first] = control.tasks;
    for (let i = 0; i < 600; i++) control.tasks.push({ ...first, id: `00000000-0000-4000-9000-${String(i).padStart(12, "0")}` });
    const assigned = await client.assigned();
    expect(assigned.items).toHaveLength(500);
    expect(assigned.total).toBe(604);
    expect(control.callsOf("assigned")).toHaveLength(5);
  });

  it("drops an item that two pages both have", async () => {
    const { client } = answering(
      list("tasks", [rawTask()], { total: 2, nextOffset: 1 }),
      list("tasks", [rawTask()], { total: 2 }),
    );
    expect(await client.assigned()).toMatchObject({ items: [{ id: ID.task207 }], total: 2 });
  });

  it("keeps only a colour as a colour", async () => {
    for (const [given, kept] of [
      ["#abc", "#abc"], ["#AABBCC", "#AABBCC"], ["#aabbccdd", "#aabbccdd"],
      ["url(https://example.com/x.png)", null], ["red", null], ["#abcd", null], [7, null], [null, null],
    ]) {
      const { client } = answering(list("tasks", [rawTask({ statusColor: given })]));
      expect((await client.assigned()).items[0].statusColor, String(given)).toBe(kept);
    }
  });

  it("drops fields it does not use and takes names that are null", async () => {
    const { client } = answering(list("tasks", [rawTask({ secret: "x", assignees: [{ id: ID.kim, name: null, type: "human" }], assigneeCount: 1 })]));
    const [task] = (await client.assigned()).items;
    expect(task).not.toHaveProperty("secret");
    expect(task.assignees).toEqual([{ id: ID.kim, name: null, type: "human" }]);
  });

  it.each([
    [list("tasks", [rawTask({ priority: 9 })])],
    [list("tasks", [rawTask({ assignees: null })])],
    [list("tasks", [rawTask({ version: 3 })])],
    [{ json: { tasks: "none", total: 0, nextOffset: null } }],
    [{ body: "not JSON" }],
  ])("treats the wrong shape %o of a read as no answer", async (answer) => {
    expect(await kind(answering(answer).client.assigned())).toBe("offline");
  });

  // The success replies of the contract, with every field.
  const changed = (more: object = {}) => ({
    id: ID.task207, status: "todo", priority: 0, dueDate: null, assigneeIds: [ID.robin],
    updatedAt: "2027-01-10T08:30:00+00:00", version: "v2", ...more,
  });
  const stored = (more: object = {}) => ({
    askId: ID.d214, revisionId: "revision-1214-1", answeredBy: { name: "Robin Vale", type: "human" },
    answeredAt: "2027-01-10T08:30:00+00:00", answers: { q1: { value: "daily" } }, comment: null, ...more,
  });
  const taskReply = (task: object, more: object = { repeated: false }) => change(answering({ json: { task, ...more } }).client);
  const askReply = (answer: object, more: object = { repeated: false }) => reply(answering({ json: { answer, ...more } }).client);

  it("takes a complete success reply of a write, with what may be null", async () => {
    expect(await taskReply(changed({ priority: null }), { repeated: true })).toEqual({ version: "v2", repeated: true });
    expect(await kind(askReply(stored({ answeredBy: { name: null, type: "human" } })))).toBe("ok");
  });

  it("does not take the answer of another task, ask or revision for a write", async () => {
    expect(await kind(taskReply(changed({ id: ID.task211 })))).toBe("unknown");
    expect(await kind(askReply(stored({ askId: ID.d198 })))).toBe("unknown");
    expect(await kind(askReply(stored({ revisionId: "revision-1214-2" })))).toBe("unknown");
    expect(await kind(change(answering({ json: {} }).client))).toBe("unknown");
  });

  it.each(["id", "status", "priority", "dueDate", "assigneeIds", "updatedAt", "version"])("is unknown when a change reply has no %s", async (field) => {
    expect(await kind(taskReply(changed({ [field]: undefined })))).toBe("unknown");
  });

  it.each(["askId", "revisionId", "answeredBy", "answeredAt", "answers", "comment"])("is unknown when an answer reply has no %s", async (field) => {
    expect(await kind(askReply(stored({ [field]: undefined })))).toBe("unknown");
  });

  it.each([
    ["no name of who answered", { answeredBy: { type: "human" } }],
    ["no type of who answered", { answeredBy: { name: null } }],
    ["an empty answer entry", { answers: { q1: {} } }],
    ["an entry with a null value and no comment", { answers: { q1: { value: null } } }],
  ])("is unknown when an answer reply has %s", async (_name, more) => {
    expect(await kind(askReply(stored(more)))).toBe("unknown");
  });

  it("takes an answer entry with only a comment, and a short answer in already_answered", async () => {
    expect(await kind(askReply(stored({ answers: { q1: { comment: "Later." } } })))).toBe("ok");
    const short = { status: 409, json: { code: "already_answered", answer: { answeredBy: { type: "human" }, answeredAt: "2027-01-10T08:30:00+00:00", answers: { q1: {} } } } };
    await expect(reply(answering(short).client)).rejects.toMatchObject({ kind: "answered", answer: { by: null, comment: null } });
  });

  it("is unknown when a write reply has a wrong value or does not say whether it was a repeat", async () => {
    expect(await kind(taskReply(changed({ priority: 9 })))).toBe("unknown");
    expect(await kind(taskReply(changed({ assigneeIds: [1] })))).toBe("unknown");
    expect(await kind(askReply(stored({ answers: { q1: "daily" } })))).toBe("unknown");
    expect(await kind(taskReply(changed(), {}))).toBe("unknown");
    expect(await kind(askReply(stored(), {}))).toBe("unknown");
  });

  it("loads the statuses and assignees only for a task the person can edit", async () => {
    const { client, control } = world();
    const full = await client.task(ID.task207);
    expect(full.statuses.map((s) => s.key)).toEqual(["todo", "in_progress", "review", "done"]);
    expect(full.members.map((m) => m.name)).toEqual(["Kim Sand", "Robin Vale", "Scout"]);
    control.task(207).canEdit = false;
    expect((await client.task(ID.task207)).statuses).toEqual([]);
    control.task(207).canEdit = true;
    control.task(207).projectId = null;
    expect((await client.task(ID.task207)).members).toEqual([]);
    expect(control.callsOf("statuses")).toHaveLength(1);
    expect(control.callsOf("assignees")).toHaveLength(1);
  });

  it("fails the task read when one of those lists fails", async () => {
    const { client, control } = world();
    control.fail("assignees", "unavailable");
    expect(await kind(client.task(ID.task207))).toBe("offline");
  });
});
