// The state rules of the Atoll contracts, against the fake server.
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { createAtollClient } from "./atoll";
import { createFakeServer, FAKE_NOW, ID, type Failure } from "./fake-server";
import { connectionFrom } from "./host";
import { answersFor, canEditField, createSession, taskOf } from "./session";
import { ClientError } from "./types";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => { for (let i = 0; i < 20; i++) await flush(); };
const HOUR = 3_600_000;
const KEY = (n: number) => `invented-repeat-key-${n}`;
const T = ID.task207;

const worlds: { violations: string[] }[] = [];
afterEach(() => {
  for (const world of worlds.splice(0)) expect(world.violations).toEqual([]);
});

function setup() {
  let keys = 0;
  let time = FAKE_NOW;
  const server = createFakeServer(React, { now: () => time });
  const client = createAtollClient({ request: server.host.request, now: () => time });
  const connection = connectionFrom(React, server.host)!;
  const session = createSession({ client, connection, now: () => time, newKey: () => KEY(++keys) });
  worlds.push(server.control);
  return { ...server, client, session, state: session.snapshot, later: (ms: number) => { time += ms; } };
}
type World = ReturnType<typeof setup>;

async function connected() {
  const world = setup();
  await world.session.check();
  await world.session.openTask(T);
  return world;
}
async function onDecision() {
  const world = await connected();
  await world.session.openDecision(ID.d214);
  return world;
}

const saveOf = (world: World, field: "status" | "assignee" | "priority" | "due" = "priority") => taskOf(world.state(), T)?.saves[field];
const keysSent = (world: World, route: "updateTask" | "answer" = "updateTask") => world.control.bodies(route).map((b) => b.idempotencyKey);
const answerEntry = (world: World) => world.state().answers[ID.d214];
function expectNoData(world: World) {
  const state = world.state();
  expect(state.me).toBeNull();
  expect([state.decisions.items, state.assigned.items, state.projects.items, state.board.items, state.search.items]).toEqual([null, null, null, null, null]);
  expect([state.tasks, state.answers, state.chips, state.aliases]).toEqual([{}, {}, {}, {}]);
}

/** Everything a session can hold, loaded as Robin. */
async function loaded() {
  const world = await onDecision();
  await world.session.showBoard(ID.website, false);
  await world.session.search("page");
  world.session.lookup("207");
  await world.session.openTask("website/207");
  await settle();
  return world;
}

describe("a code that cannot read", () => {
  it("connects nowhere and loads nothing", async () => {
    const world = setup();
    world.control.actions = ["edit_tasks"];
    await world.session.check();
    expect(world.state().phase).toBe("no_read");
    expectNoData(world);
    expect(world.control.calls.map((c) => c.route)).toEqual(["me"]);
  });

  it("drops the data when the action goes away during use", async () => {
    const world = await loaded();
    world.control.actions = [];
    await world.session.reload();
    expect(world.state().phase).toBe("no_read");
    expectNoData(world);
  });

  it("drops the data when a read says the action is gone", async () => {
    const world = await loaded();
    world.control.fail("task", "no_action");
    await world.session.openTask(T);
    expect(world.state().phase).toBe("no_read");
    expectNoData(world);
  });
});

describe("an ended code", () => {
  it.each([
    ["/me", (w: World) => w.session.reload()],
    ["a read", (w: World) => w.session.showBoard(ID.newsletter, false)],
    ["a task change", (w: World) => w.session.changeTask(T, { priority: 0 })],
    ["an answer", (w: World) => { w.session.choose(ID.d214, "q1", "daily"); return w.session.send(ID.d214); }],
  ])("drops all data on %s", async (_name, use) => {
    const world = await loaded();
    world.control.ended = true;
    await use(world);
    await settle();
    expect(world.state().phase).toBe("access_removed");
    expectNoData(world);
  });
});

describe("Buzz access switched off", () => {
  it("at the start: unavailable until a reload finds it on", async () => {
    const world = setup();
    world.control.off = true;
    await world.session.check();
    expect(world.state().phase).toBe("unavailable");
    expectNoData(world);
    world.control.off = false;
    await world.session.reload();
    expect(world.state().phase).toBe("connected");
  });

  it.each([
    ["a list", (w: World) => w.session.reload()],
    ["a task", (w: World) => w.session.openTask(ID.task211)],
    ["a decision", (w: World) => w.session.openDecision(ID.d198)],
    ["a task change", (w: World) => w.session.changeTask(T, { priority: 0 })],
    ["an answer", (w: World) => { w.session.choose(ID.d214, "q1", "daily"); return w.session.send(ID.d214); }],
    ["the board", (w: World) => w.session.showBoard(ID.newsletter, false)],
    ["a search", (w: World) => w.session.search("list")],
  ])("during use: %s asks /me and drops all data", async (_name, use) => {
    const world = await loaded();
    world.control.off = true;
    await use(world);
    await settle();
    expect(world.state().phase).toBe("unavailable");
    expectNoData(world);
  });

  it("a background lookup asks nothing more", async () => {
    const world = await connected();
    world.control.off = true;
    const before = world.control.calls.length;
    world.session.lookup("211");
    await settle();
    expect(world.control.calls.length).toBe(before + 1);
    expect(world.state().phase).toBe("connected");
  });

  it("a 404 for one thing only means that it is gone", async () => {
    const world = await onDecision();
    world.control.fail("task", "not_found");
    await world.session.openTask(ID.task211);
    expect(taskOf(world.state(), ID.task211)).toMatchObject({ detail: null, error: "not_found" });
    world.control.fail("updateTask", "not_found");
    world.control.tasks = world.control.tasks.filter((t) => t.id !== T);
    await world.session.changeTask(T, { priority: 0 });
    expect(taskOf(world.state(), T)).toMatchObject({ detail: null, error: "not_found" });
    expect(world.state().phase).toBe("connected");
  });
});

describe("a repeated task change", () => {
  it("has one effect, and is saved only after the 200", async () => {
    const world = await connected();
    world.control.fail("updateTask", "unknown", { applied: true });
    await world.session.changeTask(T, { priority: 0 });
    const release = world.control.hold("updateTask");
    const checked = world.session.checkTask(T, "priority");
    await settle();
    expect(saveOf(world)?.status).toBe("saving");
    release();
    await checked;
    expect(saveOf(world)?.status).toBe("saved");
    expect(world.control.task(207).version).toBe(2);
    const [first, second] = world.control.bodies("updateTask");
    // The same request, with the version that was just read.
    expect(second).toEqual({ ...first, version: "0000000000000002" });
    expect(taskOf(world.state(), T)?.detail?.task.version).toBe("0000000000000002");
  });

  it("is not sent when the field has a third value, and a new try has a new key", async () => {
    const world = await connected();
    world.control.fail("updateTask", "unknown");
    await world.session.changeTask(T, { priority: 0 });
    world.control.task(207).priority = 3;
    world.control.task(207).version++;
    await world.session.checkTask(T, "priority");
    expect(saveOf(world)?.status).toBe("overtaken");
    expect(keysSent(world)).toEqual([KEY(1)]);
    await world.session.changeTask(T, { priority: 0 });
    expect(keysSent(world)).toEqual([KEY(1), KEY(2)]);
    expect(saveOf(world)?.status).toBe("saved");
  });

  it("is sent with the new version when something else changed", async () => {
    const world = await connected();
    world.control.fail("updateTask", "unknown");
    await world.session.changeTask(T, { priority: 0 });
    world.control.task(207).status = "review";
    world.control.task(207).version++;
    await world.session.checkTask(T, "priority");
    expect(saveOf(world)?.status).toBe("saved");
    expect(world.control.bodies("updateTask")[1]).toMatchObject({ idempotencyKey: KEY(1), version: "0000000000000002" });
  });

  it("compares assignees as sets", async () => {
    const world = await connected();
    world.control.task(207).assignees = [ID.robin, ID.kim];
    await world.session.openTask(T);
    world.control.fail("updateTask", "unknown");
    await world.session.changeTask(T, { assigneeIds: [ID.robin] });
    world.control.task(207).assignees = [ID.kim, ID.robin];
    await world.session.checkTask(T, "assignee");
    expect(saveOf(world, "assignee")?.status).toBe("saved");
    expect(keysSent(world)).toEqual([KEY(1), KEY(1)]);
  });

  it("stays unknown when the repeat is refused without saying what happened", async () => {
    for (const failure of ["forbidden", "not_found", "busy", "limited", "unknown"] as Failure[]) {
      const world = await connected();
      world.control.fail("updateTask", "unknown", { applied: true });
      await world.session.changeTask(T, { priority: 0 });
      world.control.fail("updateTask", failure);
      await world.session.checkTask(T, "priority");
      expect(saveOf(world)?.status, failure).toBe("unknown");
    }
  });

  it("is never sent after 23 hours: the task is read again", async () => {
    const world = await connected();
    world.control.fail("updateTask", "unknown");
    await world.session.changeTask(T, { priority: 0 });
    world.later(23 * HOUR);
    const reads = world.control.callsOf("task").length;
    await world.session.checkTask(T, "priority");
    expect(keysSent(world)).toEqual([KEY(1)]);
    expect(saveOf(world)).toBeUndefined();
    expect(world.control.callsOf("task").length).toBe(reads + 1);
  });
});

describe("a refused task change", () => {
  it.each([
    ["sub_issues", "sub_issues"], ["refused", "refused"], ["rejected", "rejected"], ["reused", "invalid"], ["invalid", "invalid"],
  ] as const)("%s: says %s, reads the task and offers no retry", async (failure, status) => {
    const world = await connected();
    world.control.fail("updateTask", failure);
    const reads = world.control.callsOf("task").length;
    await world.session.changeTask(T, { priority: 0 });
    expect(saveOf(world)).toMatchObject({ status, checked: true });
    expect(world.control.callsOf("task").length).toBe(reads + 1);
    await world.session.retryTask(T, "priority");
    await world.session.checkTask(T, "priority");
    expect(keysSent(world)).toEqual([KEY(1)]);
  });

  it("a done status with open sub-issues comes from the rules of Atoll", async () => {
    const world = await connected();
    await world.session.changeTask(T, { status: "done" });
    expect(saveOf(world, "status")?.status).toBe("sub_issues");
    expect(taskOf(world.state(), T)?.detail?.task.status).toBe("in_progress");
  });

  it("without the action: asks /me again, and the fields are text", async () => {
    const world = await connected();
    world.control.actions = ["read"];
    await world.session.changeTask(T, { priority: 0 });
    await settle();
    expect(saveOf(world)?.status).toBe("no_action");
    expect(world.state().me?.actions).toEqual(["read"]);
    expect(canEditField(world.state(), T, "priority")).toBe(false);
  });

  it("is offline when Atoll could not count it: nothing changed", async () => {
    const world = await connected();
    world.control.fail("updateTask", "busy");
    await world.session.changeTask(T, { priority: 0 });
    expect(world.state().phase).toBe("offline");
    expect(saveOf(world)?.status).toBe("failed");
  });
});

describe("rate limits", () => {
  it("on a read: old data stays, and Try again waits", async () => {
    const world = await connected();
    world.control.fail("me", "limited", { retryAfter: "30" });
    await world.session.reload();
    expect(world.state()).toMatchObject({ phase: "offline", retryAt: FAKE_NOW + 30_000 });
    expect(world.state().assigned.items).toHaveLength(4);
    const calls = world.control.calls.length;
    await world.session.reload();
    expect(world.control.calls.length).toBe(calls);
    world.later(30_000);
    await world.session.reload();
    expect(world.state()).toMatchObject({ phase: "connected", retryAt: null });
  });

  it("on a task change: the same request with the same key, not before its time", async () => {
    const world = await connected();
    world.control.fail("updateTask", "limited", { retryAfter: "30" });
    await world.session.changeTask(T, { priority: 0 });
    expect(saveOf(world)).toMatchObject({ status: "limited", retryAt: FAKE_NOW + 30_000 });
    expect(world.state().phase).toBe("connected");
    await world.session.retryTask(T, "priority");
    await world.session.openTask(T);
    expect(world.control.bodies("updateTask")).toHaveLength(1);
    world.later(30_000);
    await world.session.retryTask(T, "priority");
    const [first, second] = world.control.bodies("updateTask");
    expect(second).toEqual(first);
    expect(saveOf(world)?.status).toBe("saved");
  });

  it("on a repeat of an unknown change: it stays unknown", async () => {
    const world = await connected();
    world.control.fail("updateTask", "unknown", { applied: true });
    await world.session.changeTask(T, { priority: 0 });
    world.control.fail("updateTask", "limited", { retryAfter: "30" });
    await world.session.checkTask(T, "priority");
    expect(saveOf(world)).toMatchObject({ status: "unknown", retryAt: FAKE_NOW + 30_000 });
    await world.session.checkTask(T, "priority");
    expect(keysSent(world)).toEqual([KEY(1), KEY(1)]);
    world.later(30_000);
    await world.session.checkTask(T, "priority");
    expect(saveOf(world)?.status).toBe("saved");
    expect(keysSent(world)).toEqual([KEY(1), KEY(1), KEY(1)]);
  });

  it("on an answer: the same request with the same key, and a new one for another choice", async () => {
    for (const changedChoice of [false, true]) {
      const world = await onDecision();
      world.control.fail("answer", "limited", { retryAfter: "30" });
      world.session.choose(ID.d214, "q1", "daily");
      await world.session.send(ID.d214);
      expect(answerEntry(world)).toMatchObject({ send: { status: "limited" }, notice: { kind: "not_sent" } });
      await world.session.send(ID.d214);
      expect(world.control.bodies("answer")).toHaveLength(1);
      world.later(30_000);
      if (changedChoice) world.session.choose(ID.d214, "q1", "weekly");
      await world.session.send(ID.d214);
      expect(keysSent(world, "answer")).toEqual([KEY(1), KEY(changedChoice ? 2 : 1)]);
      expect(answerEntry(world).send?.status).toBe("sent");
    }
  });

  it("comes from the server after 30 writes a minute", async () => {
    const world = await connected();
    for (let i = 0; i < 30; i++) {
      await world.client.updateTask({
        expected: { memberId: ID.robin, organizationId: ID.example }, taskId: T, change: { priority: i % 2 ? 1 : 0 },
        version: world.control.task(207).version.toString(16).padStart(16, "0"), key: KEY(100 + i),
      });
    }
    await world.session.openTask(T);
    await world.session.changeTask(T, { priority: 0 });
    expect(saveOf(world)).toMatchObject({ status: "limited", retryAt: FAKE_NOW + 60_000 });
  });
});

describe("answers", () => {
  it("shows the current answer in option labels when another came first", async () => {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "weekly");
    world.control.decision(ID.d214).status = "answered";
    world.control.decision(ID.d214).answer = {
      answeredBy: { name: null, type: "human" }, answeredAt: new Date(FAKE_NOW).toISOString(),
      answers: { q1: { value: "daily" } }, comment: "After the holidays.",
    };
    await world.session.send(ID.d214);
    expect(answerEntry(world).notice).toMatchObject({ kind: "answered", by: "Someone", answerText: "Each day\nAfter the holidays.", afterSend: true });
  });

  it("says that someone answered also when Atoll gives no answer", async () => {
    const world = await onDecision();
    world.client.answer = async () => { throw new ClientError("answered"); };
    world.session.choose(ID.d214, "q1", "weekly");
    await world.session.send(ID.d214);
    expect(answerEntry(world).notice).toMatchObject({ kind: "answered", by: "Someone", at: "", answerText: "" });
  });

  it("reads a closed ask again and offers no form", async () => {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "weekly");
    world.control.decision(ID.d214).status = "cancelled";
    await world.session.send(ID.d214);
    expect(answerEntry(world)).toMatchObject({ send: null, notice: { kind: "closed", afterSend: true }, detail: { status: "cancelled" } });
  });

  it("keeps the input when Atoll does not allow the answer, and uses a new key then", async () => {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "weekly");
    world.control.fail("answer", "rejected");
    await world.session.send(ID.d214);
    expect(answerEntry(world)).toMatchObject({ send: null, picks: { q1: "weekly" }, notice: { kind: "rejected" } });
    await world.session.send(ID.d214);
    expect(keysSent(world, "answer")).toEqual([KEY(1), KEY(2)]);
  });

  it.each(["forbidden", "needs_atoll", "no_action", "invalid", "reused"] as const)("does not send again after %s", async (failure) => {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "weekly");
    world.control.fail("answer", failure);
    await world.session.send(ID.d214);
    await settle();
    await world.session.send(ID.d214);
    await world.session.checkAnswer(ID.d214);
    expect(world.control.bodies("answer")).toHaveLength(1);
    expect(answerEntry(world).send).toBeNull();
  });

  it("repeats an unknown answer with the same revision, without reading first", async () => {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "weekly");
    world.control.fail("answer", "unknown", { applied: true });
    await world.session.send(ID.d214);
    world.control.decision(ID.d214).revision = 2;
    const reads = world.control.callsOf("decision").length;
    await world.session.checkAnswer(ID.d214);
    expect(world.control.callsOf("decision").length).toBe(reads);
    const [first, second] = world.control.bodies("answer");
    expect(second).toEqual(first);
    expect(answerEntry(world).send?.status).toBe("sent");
  });

  it("is never sent after 23 hours: the ask is read again", async () => {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "weekly");
    world.control.fail("answer", "unknown");
    await world.session.send(ID.d214);
    world.later(23 * HOUR);
    await world.session.checkAnswer(ID.d214);
    expect(world.control.bodies("answer")).toHaveLength(1);
    expect(answerEntry(world)).toMatchObject({ send: null, detail: { status: "open" } });
  });

  it.each([
    ["the person may not answer", (w: World) => { w.control.decision(ID.d214).canAnswer = false; }],
    ["a question type is not known", (w: World) => { w.control.decision(ID.d214).questions[0].type = "multi"; }],
    ["the ask is closed", (w: World) => { w.control.decision(ID.d214).status = "closed"; }],
  ])("sends nothing when %s", async (_name, arrange) => {
    const world = await connected();
    arrange(world);
    await world.session.openDecision(ID.d214);
    world.session.choose(ID.d214, "q1", "weekly");
    await world.session.send(ID.d214);
    expect(world.control.bodies("answer")).toEqual([]);
  });

  it("leaves out an optional question, needs one answer, and keeps to the limits", async () => {
    const world = await connected();
    const [choice] = world.control.decision(ID.d214).questions;
    world.control.decision(ID.d214).questions = [
      { ...choice, required: false },
      { id: "q2", type: "text", label: "Why?", help: null, required: false, comment: false, options: [], maxLength: 10 },
      { id: "q3", type: "yesno", label: "Now?", help: null, required: false, comment: false, maxLength: null, options: [{ value: "yes", label: "Yes", recommended: false }] },
    ];
    await world.session.openDecision(ID.d214);
    expect(answersFor(answerEntry(world))).toBeNull();
    world.session.describe(ID.d214, "q2", "x".repeat(11));
    expect(answersFor(answerEntry(world))).toBeNull();
    world.session.describe(ID.d214, "q2", " short ");
    expect(answersFor(answerEntry(world))).toEqual({ q2: { value: "short" } });
    world.session.choose(ID.d214, "q1", "other");
    world.session.describe(ID.d214, "q1", "x".repeat(2001));
    expect(answersFor(answerEntry(world))).toBeNull();
    world.session.describe(ID.d214, "q1", "x".repeat(2000));
    world.session.choose(ID.d214, "q3", "yes");
    await world.session.send(ID.d214);
    expect(world.control.bodies("answer")[0].answers).toEqual({
      q1: { value: "other", comment: "x".repeat(2000) }, q2: { value: "short" }, q3: { value: "yes" },
    });
    expect(answerEntry(world).send?.status).toBe("sent");
  });
});

describe("another person or workspace", () => {
  it("before a task change: Atoll refuses, all is dropped and nothing is sent as the new person", async () => {
    const world = await loaded();
    world.control.person = "dana";
    await world.session.changeTask(T, { priority: 0 });
    await settle();
    expect(world.control.bodies("updateTask")).toHaveLength(1);
    expect(world.control.bodies("updateTask")[0].expected).toEqual({ memberId: ID.robin, organizationId: ID.example });
    expect(world.control.task(207).priority).toBe(1);
    expect(world.state().me?.member.name).toBe("Dana Moss");
    expect([world.state().tasks, world.state().answers, world.state().chips]).toEqual([{}, {}, {}]);
    expect(world.state().decisions.items?.map((d) => d.id)).toEqual([ID.d240]);
  });

  it("before an answer: the same", async () => {
    const world = await loaded();
    world.session.choose(ID.d214, "q1", "daily");
    world.control.person = "dana";
    await world.session.send(ID.d214);
    await settle();
    expect(world.control.bodies("answer")).toHaveLength(1);
    expect(world.control.decision(ID.d214).status).toBe("open");
    expect(world.state().answers).toEqual({});
  });

  it("before a repeat: /me is asked first, and nothing is sent", async () => {
    const world = await onDecision();
    world.control.fail("updateTask", "unknown");
    await world.session.changeTask(T, { priority: 0 });
    world.session.choose(ID.d214, "q1", "daily");
    world.control.fail("answer", "unknown");
    await world.session.send(ID.d214);
    world.control.person = "kim";
    await world.session.checkTask(T, "priority");
    await world.session.checkAnswer(ID.d214);
    expect([keysSent(world).length, keysSent(world, "answer").length]).toEqual([1, 1]);
    expect(world.state().me?.member.name).toBe("Kim Sand");
  });

  it.each([
    ["the lists", "assigned", (w: World) => w.session.reload()],
    ["a task", "task", (w: World) => w.session.openTask(ID.task211)],
    ["a decision", "decision", (w: World) => w.session.openDecision(ID.d198)],
    ["the board", "board", (w: World) => w.session.showBoard(ID.newsletter, false)],
    ["a search", "search", (w: World) => w.session.search("list")],
    ["a chip", "task", async (w: World) => w.session.lookup("211")],
  ] as const)("while %s load: nothing of either reply stays", async (_name, route, use) => {
    const world = await loaded();
    const release = world.control.hold(route);
    const used = use(world);
    await settle();
    world.control.person = "dana";
    release();
    await used;
    await settle();
    expect(world.state().me?.member.name).toBe("Dana Moss");
    const state = world.state();
    expect([state.tasks, state.answers, state.chips, state.aliases]).toEqual([{}, {}, {}, {}]);
    expect([state.board.items, state.search.items]).toEqual([null, null]);
    const lists = JSON.stringify([state.decisions.items, state.assigned.items, state.projects.items]);
    for (const earlier of [ID.website, ID.newsletter, ID.d214, ID.task211, ID.task220]) expect(lists).not.toContain(earlier);
  });

  it.each([
    ["disconnect", (w: World) => w.session.disconnect()],
    ["a removed code", async (w: World) => { w.control.code = "missing"; await w.session.check(); }],
    ["an ended code", async (w: World) => { w.control.ended = true; await w.session.reload(); }],
  ])("chips, board and search go with %s, and a late reply stays out", async (_name, end) => {
    const world = await loaded();
    const releases = [world.control.hold("board"), world.control.hold("task"), world.control.hold("search")];
    const late = [world.session.showBoard(ID.newsletter, false), world.session.search("list")];
    world.session.lookup("211");
    await settle();
    await end(world);
    releases.forEach((release) => release());
    await Promise.all(late);
    await settle();
    expectNoData(world);
  });
});

describe("a task with limits", () => {
  it("without a project: status and assignee are text, priority and due date can change", async () => {
    const world = setup();
    world.control.task(207).projectId = null;
    await world.session.check();
    await world.session.openTask(T);
    expect((["status", "assignee", "priority", "due"] as const).map((f) => canEditField(world.state(), T, f))).toEqual([false, false, true, true]);
    await world.session.changeTask(T, { status: "review" });
    await world.session.changeTask(T, { assigneeIds: [] });
    expect(world.control.bodies("updateTask")).toEqual([]);
    await world.session.changeTask(T, { priority: 0 });
    expect(saveOf(world)?.status).toBe("saved");
  });

  it("with more than 50 assignees: no new assignee list is sent", async () => {
    const world = setup();
    const many = Array.from({ length: 51 }, (_, i) => `00000000-0000-4000-9000-${String(i).padStart(12, "0")}`);
    world.control.task(207).assignees = many;
    await world.session.check();
    await world.session.openTask(T);
    expect(canEditField(world.state(), T, "assignee")).toBe(false);
    await world.session.changeTask(T, { assigneeIds: many.slice(0, 2) });
    expect(world.control.bodies("updateTask")).toEqual([]);
  });

  it("archived: everything is text", async () => {
    const world = setup();
    world.control.task(207).archived = true;
    await world.session.check();
    await world.session.openTask(T);
    await world.session.changeTask(T, { priority: 0 });
    expect(world.control.bodies("updateTask")).toEqual([]);
  });
});

describe("a task from a link", () => {
  it("is read by its number and then kept under its id", async () => {
    const world = await connected();
    await world.session.openTask("website/207");
    expect(world.state().aliases).toEqual({ "website/207": T });
    expect(Object.keys(world.state().tasks)).toEqual([T]);
    await world.session.changeTask("website/207", { priority: 0 });
    expect(taskOf(world.state(), T)?.saves.priority?.status).toBe("saved");
  });

  it("is not found when the number belongs to another project", async () => {
    const world = await connected();
    await world.session.openTask("newsletter/207");
    expect(taskOf(world.state(), "newsletter/207")).toMatchObject({ detail: null, error: "not_found" });
  });
});

describe("chips", () => {
  it("asks for one task once, at most four at a time, and keeps it for a minute", async () => {
    const world = await connected();
    const releases = Array.from({ length: 4 }, () => world.control.hold("task"));
    const before = world.control.callsOf("task").length;
    for (const ref of ["207", "207", "211", "190", "183", "220", "214"]) world.session.lookup(ref);
    await settle();
    expect(world.control.callsOf("task").length - before).toBe(4);
    releases.forEach((release) => release());
    await settle();
    expect(world.control.callsOf("task").length - before).toBe(6);
    expect(world.state().chips["207"].task?.title).toBe("Write the text for the start page");
    world.later(59_000);
    world.session.lookup("207");
    await settle();
    expect(world.control.callsOf("task").length - before).toBe(6);
    world.later(1_000);
    world.session.lookup("207");
    await settle();
    expect(world.control.callsOf("task").length - before).toBe(7);
  });

  it("knows a task that does not exist, and never changes the phase", async () => {
    const world = await connected();
    world.session.lookup("999");
    world.control.fail("task", "unavailable");
    world.session.lookup("211");
    await settle();
    expect(world.state().phase).toBe("connected");
    expect([world.state().chips["999"].task, world.state().chips["211"].task]).toEqual([null, undefined]);
  });
});

describe("a stopped plugin", () => {
  it("drops everything and sends nothing more", async () => {
    const world = await loaded();
    world.session.dispose();
    const calls = world.control.calls.length;
    await world.session.check();
    await world.session.reload();
    await world.session.entryResult("saved");
    world.session.lookup("211");
    await world.session.changeTask(T, { priority: 0 });
    await settle();
    expect(world.control.calls.length).toBe(calls);
    expectNoData(world);
  });
});
