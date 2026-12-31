import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { createAtollClient } from "./atoll";
import { createFakeServer, FAKE_NOW, ID, type Route } from "./fake-server";
import { completeDate, groupAssigned } from "./format";
import { connectionFrom } from "./host";
import { canEdit, createSession, taskOf } from "./session";
import type { Task, TaskChange } from "./types";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => { for (let i = 0; i < 20; i++) await flush(); };

const KEY = (n: number) => `invented-repeat-key-${n}`;

function setup(options: { code?: "saved" | "missing" | "unreadable" } = {}) {
  let keys = 0;
  let time = FAKE_NOW;
  const server = createFakeServer(React, { ...options, now: () => time });
  const client = createAtollClient({ request: server.host.request, now: () => time });
  const connection = connectionFrom(React, server.host)!;
  const session = createSession({ client, connection, now: () => time, newKey: () => KEY(++keys) });
  worlds.push(server.control);
  return { ...server, client, connection, session, state: session.snapshot, later: (ms: number) => { time += ms; } };
}

// Buzz would have refused any request listed here.
const worlds: { violations: string[] }[] = [];
afterEach(() => {
  for (const world of worlds.splice(0)) expect(world.violations).toEqual([]);
});

/** What was sent: task changes as [task id, changes, key], answers as [ask id, answers, key]. */
const changesSent = (world: World) =>
  world.control.callsOf("updateTask").map((c) => [c.ref, c.body.changes, c.body.idempotencyKey]);
const answersSent = (world: World) =>
  world.control.callsOf("answer").map((c) => [c.ref, c.body.answers, c.body.idempotencyKey]);
const reads = (world: World, route: Route) => world.control.callsOf(route).map((c) => c.ref);

async function connected() {
  const world = setup();
  await world.session.check();
  await world.session.openTask(ID.task207);
  return world;
}

async function onDecision() {
  const world = await connected();
  await world.session.openDecision(ID.d214);
  return world;
}

type World = ReturnType<typeof setup>;

/** Nothing of the person is left in the store. */
function expectNoData(world: World) {
  const state = world.state();
  expect(state.me).toBeNull();
  expect(state.decisions.items).toBeNull();
  expect(state.assigned.items).toBeNull();
  expect(state.tasks).toEqual({});
  expect(state.answers).toEqual({});
}

describe("connection", () => {
  it("without a code is not connected and reads nothing", async () => {
    const world = setup({ code: "missing" });
    await world.session.check();
    expect(world.state().phase).toBe("not_connected");
    expect(world.control.calls).toEqual([]);
  });

  it("marks a code Buzz cannot read", async () => {
    const world = setup({ code: "unreadable" });
    await world.session.check();
    expect(world.state()).toMatchObject({ phase: "not_connected", codeUnreadable: true });
  });

  it("is not connected when Buzz cannot say", async () => {
    const world = setup();
    world.control.statusFails = true;
    await world.session.check();
    expect(world.state().phase).toBe("not_connected");
  });

  it("connects only after me() succeeds", async () => {
    const world = setup({ code: "missing" });
    await world.session.check();
    const release = world.control.hold("me");
    world.control.code = "saved";
    const entry = world.session.entryResult("saved");
    expect(world.control.callsOf("me")).toHaveLength(1);
    expect(world.state().phase).toBe("checking");
    release();
    await entry;
    expect(world.state()).toMatchObject({ phase: "connected", me: { member: { name: "Robin Vale" } } });
    expect(world.state().decisions.items).toHaveLength(3);
    expect(world.state().assigned.items).toHaveLength(4);
  });

  it("shows access removed when the saved code is refused", async () => {
    const world = setup({ code: "missing" });
    await world.session.check();
    world.control.code = "saved";
    world.control.fail("me", "access");
    await world.session.entryResult("saved");
    expect(world.state().phase).toBe("access_removed");
    expectNoData(world);
  });

  it("stays offline, not connected, when me() gets no answer", async () => {
    const world = setup();
    world.control.fail("me", "offline");
    await world.session.check();
    expect(world.state().phase).toBe("offline");
    expectNoData(world);
    await world.session.reload();
    expect(world.state().phase).toBe("connected");
  });

  it("changes nothing when entry is cancelled", async () => {
    const world = setup({ code: "missing" });
    await world.session.check();
    const before = world.state();
    await world.session.entryResult("cancelled");
    expect(world.state()).toBe(before);
    expect(world.control.calls).toEqual([]);
  });

  it("checks the status after an entry error", async () => {
    const world = setup({ code: "missing" });
    await world.session.check();
    await world.session.entryResult("error");
    expect(world.state()).toMatchObject({ phase: "not_connected", entryFailed: true });
    world.control.code = "saved";
    await world.session.entryResult("error");
    expect(world.state()).toMatchObject({ phase: "connected", entryFailed: false });
  });

  it("picks up a code saved in Buzz's plugin settings", async () => {
    const world = setup({ code: "missing" });
    await world.session.check();
    world.control.code = "saved";
    await world.session.check();
    expect(world.state().phase).toBe("connected");
  });

  it("drops the data when the code is gone", async () => {
    const world = await connected();
    world.control.code = "missing";
    await world.session.check();
    expect(world.state().phase).toBe("not_connected");
    expectNoData(world);
  });

  const uses: [string, (w: World) => Promise<unknown>][] = [
    ["me", (w) => w.session.reload()],
    ["decisions", (w) => w.session.reload()],
    ["assigned", (w) => w.session.reload()],
    ["task", (w) => w.session.openTask(ID.task207)],
    ["updateTask", (w) => w.session.changeTask(ID.task207, { priority: 0 })],
    ["decision", (w) => w.session.openDecision(ID.d198)],
    ["answer", (w) => { w.session.choose(ID.d214, "q1", "daily"); return w.session.send(ID.d214); }],
  ];
  it.each(uses)("clears all data when %s reports lost access", async (method, use) => {
    const world = await onDecision();
    world.control.fail(method as Route, "access");
    await use(world);
    await flush();
    expect(world.state().phase).toBe("access_removed");
    expectNoData(world);
  });

  it("disconnects: clears the code, then drops all data", async () => {
    const world = await onDecision();
    await world.session.disconnect();
    expect(world.control.clears).toBe(1);
    expect(world.state().phase).toBe("not_connected");
    expectNoData(world);
  });

  it("stays connected and says so when disconnect fails", async () => {
    const world = await onDecision();
    world.control.clearFails = true;
    await world.session.disconnect();
    expect(world.state()).toMatchObject({ phase: "connected", disconnectFailed: true, disconnecting: false });
    expect(world.state().assigned.items).toHaveLength(4);
    expect(world.state().tasks[ID.task207].detail).not.toBeNull();
  });

  it("drops a reply that arrives after disconnect", async () => {
    const world = await connected();
    const releaseList = world.control.hold("assigned");
    const releaseTask = world.control.hold("task");
    const releaseDecision = world.control.hold("decision");
    const pending = [world.session.reload(), world.session.openTask(ID.task207), world.session.openDecision(ID.d214)];
    await flush();
    await world.session.disconnect();
    releaseList();
    releaseTask();
    releaseDecision();
    await Promise.all(pending);
    expect(world.state().phase).toBe("not_connected");
    expectNoData(world);
  });

  it("never shows one person's late reply to the next person", async () => {
    const world = await connected();
    const releaseTask = world.control.hold("task");
    const releaseList = world.control.hold("assigned");
    const late = [world.session.openTask(ID.task211), world.session.reload()];
    await flush();
    world.control.person = "kim";
    await world.session.entryResult("saved");
    releaseTask();
    releaseList();
    await Promise.all(late);
    expect(world.state().me?.member.name).toBe("Kim Sand");
    expect(world.state().tasks).toEqual({});
    expect(world.state().assigned.items?.map((t) => t.key)).toEqual(["EX-220"]);
  });

  it("drops everything when a refresh finds another person", async () => {
    const world = await onDecision();
    world.control.person = "kim";
    await world.session.reload();
    expect(world.state().me?.member.name).toBe("Kim Sand");
    expect(world.state().tasks).toEqual({});
    expect(world.state().answers).toEqual({});
    expect(world.state().decisions.items?.map((d) => d.id)).toEqual([ID.d230]);
  });

  it("ignores a late lost-access error from the earlier connection", async () => {
    const world = await connected();
    world.control.fail("task", "access");
    const release = world.control.hold("task");
    const late = world.session.openTask(ID.task211);
    await flush();
    expect(reads(world, "task")).toContain(ID.task211);
    await world.session.entryResult("saved");
    release();
    await late;
    expect(world.state().phase).toBe("connected");
  });
});

describe("a code replaced in Buzz's settings", () => {
  it("drops the earlier person's data when a view checks, without an entry result", async () => {
    const world = await onDecision();
    const { epoch } = world.state();
    world.control.person = "kim";
    await world.session.check();
    expect(world.state()).toMatchObject({ phase: "connected", me: { member: { name: "Kim Sand" } } });
    expect(world.state().epoch).toBeGreaterThan(epoch);
    expect(world.state().tasks).toEqual({});
    expect(world.state().answers).toEqual({});
    expect(world.state().assigned.items?.map((t) => t.key)).toEqual(["EX-220"]);
    expect(world.state().decisions.items?.map((d) => d.id)).toEqual([ID.d230]);
  });

  it("treats the same member in another organization as another person", async () => {
    const world = await onDecision();
    world.control.organizationId = ID.second;
    await world.session.check();
    expect(world.state().me?.organization.id).toBe(ID.second);
    expect(world.state().tasks).toEqual({});
    expect(world.state().answers).toEqual({});
  });

  it("keeps drafts and lists for the same person", async () => {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "other");
    world.session.describe(ID.d214, "q1", "Each Friday");
    const before = world.state();
    const meBefore = world.control.callsOf("me").length;
    const phases: string[] = [];
    world.session.subscribe(() => phases.push(world.state().phase));
    await world.session.check();
    const after = world.state();
    expect(world.control.callsOf("me").length).toBe(meBefore + 1);
    expect(after.epoch).toBe(before.epoch);
    expect(after.tasks).toBe(before.tasks);
    expect(after.answers).toBe(before.answers);
    expect(after.decisions).toBe(before.decisions);
    expect(after.assigned).toBe(before.assigned);
    expect(new Set(phases)).toEqual(new Set(["connected"]));
  });

  it("takes a removed permission into use", async () => {
    const world = await onDecision();
    world.control.actions = ["read"];
    await world.session.check();
    expect(world.state().me?.actions).toEqual(["read"]);
    expect(canEdit(world.state(), ID.task207)).toBe(false);
    await world.session.changeTask(ID.task207, { priority: 0 });
    world.session.choose(ID.d214, "q1", "daily");
    await world.session.send(ID.d214);
    expect(world.control.callsOf("updateTask")).toEqual([]);
    expect(world.control.callsOf("answer")).toEqual([]);
  });

  it("drops all data when the new code is refused", async () => {
    const world = await onDecision();
    world.control.fail("me", "access");
    await world.session.check();
    expect(world.state().phase).toBe("access_removed");
    expectNoData(world);
  });

  it.each(["offline", "unknown"] as const)("goes offline and blocks writes when me() gets no answer (%s)", async (kind) => {
    const world = await onDecision();
    world.control.fail("me", kind);
    await world.session.check();
    expect(world.state().phase).toBe("offline");
    expect(world.state().assigned.items).toHaveLength(4);
    await world.session.changeTask(ID.task207, { priority: 0 });
    expect(world.control.callsOf("updateTask")).toEqual([]);
  });

  it("also checks while offline", async () => {
    const world = await onDecision();
    world.control.fail("assigned", "offline");
    await world.session.reload();
    expect(world.state().phase).toBe("offline");
    world.control.person = "kim";
    await world.session.check();
    expect(world.state().me?.member.name).toBe("Kim Sand");
    expect(world.state().tasks).toEqual({});
  });

  const writes: [string, "updateTask" | "answer", (w: World) => Promise<void>, (w: World) => Promise<unknown>][] = [
    ["changeTask", "updateTask", async () => {}, (w) => w.session.changeTask(ID.task207, { priority: 0 })],
    ["checkTask", "updateTask",
      async (w) => { w.control.fail("updateTask", "unknown"); await w.session.changeTask(ID.task207, { priority: 0 }); },
      (w) => w.session.checkTask(ID.task207, "priority")],
    ["retryTask", "updateTask",
      async (w) => { w.control.fail("updateTask", "changed"); await w.session.changeTask(ID.task207, { priority: 0 }); },
      (w) => w.session.retryTask(ID.task207, "priority")],
    ["send", "answer",
      async (w) => { w.session.choose(ID.d214, "q1", "daily"); },
      (w) => w.session.send(ID.d214)],
    ["checkAnswer", "answer",
      async (w) => {
        w.session.choose(ID.d214, "q1", "daily");
        w.control.fail("answer", "unknown");
        await w.session.send(ID.d214);
      },
      (w) => w.session.checkAnswer(ID.d214)],
  ];
  it.each(writes)("does not start %s while the check runs", async (_name, method, prepare, run) => {
    const world = await onDecision();
    await prepare(world);
    const calls = world.control.callsOf(method).length;
    const release = world.control.hold("me");
    world.control.person = "kim";
    const checked = world.session.check();
    await run(world); // Buzz has not yet said that there is a code.
    await flush();
    await run(world); // Atoll has not yet said whose it is.
    expect(world.control.callsOf(method)).toHaveLength(calls);
    release();
    await checked;
    expect(world.control.callsOf(method)).toHaveLength(calls);
  });

  it("allows writes again after the check", async () => {
    const world = await onDecision();
    await world.session.check();
    await world.session.changeTask(ID.task207, { priority: 0 });
    expect(world.control.callsOf("updateTask")).toHaveLength(1);
  });

  it("loads an opened view only after the check has settled", async () => {
    const world = await connected();
    const release = world.control.hold("me");
    const checked = world.session.check();
    const opened = [world.session.openTask(ID.task211), world.session.openDecision(ID.d214)];
    await flush();
    expect(reads(world, "task")).toEqual([ID.task207]);
    expect(world.control.callsOf("decision")).toEqual([]);
    release();
    await Promise.all([checked, ...opened]);
    expect(world.state().tasks[ID.task211].detail?.task.key).toBe("EX-211");
    expect(world.state().answers[ID.d214].detail?.decision.id).toBe(ID.d214);
  });

  it("loads nothing for a view opened for the earlier person", async () => {
    const world = await connected();
    world.control.person = "kim";
    const checked = world.session.check();
    await Promise.all([checked, world.session.openTask(ID.task211), world.session.openDecision(ID.d214)]);
    expect(reads(world, "task")).toEqual([ID.task207]);
    expect(world.control.callsOf("decision")).toEqual([]);
    expect(world.state().tasks).toEqual({});
    expect(world.state().answers).toEqual({});
  });

  it("keeps one check in flight", async () => {
    const world = await connected();
    const before = world.control.callsOf("me").length;
    await Promise.all([world.session.check(), world.session.check()]);
    expect(world.control.callsOf("me")).toHaveLength(before + 1);
  });

  it("drops the reply of a check that a disconnect overtook", async () => {
    const world = await connected();
    const release = world.control.hold("me");
    const checked = world.session.check();
    await flush();
    await world.session.disconnect();
    release();
    await checked;
    expect(world.state().phase).toBe("not_connected");
    expectNoData(world);
  });
});

describe("offline", () => {
  async function offline() {
    const world = await onDecision();
    const loadedAt = world.state().assigned.loadedAt;
    world.later(60_000);
    world.control.fail("*", "offline", { times: Number.POSITIVE_INFINITY });
    await world.session.reload();
    return { ...world, loadedAt };
  }

  it("keeps the lists with their time and blocks writes", async () => {
    const world = await offline();
    expect(world.state().phase).toBe("offline");
    expect(world.state().decisions.items).toHaveLength(3);
    expect(world.state().assigned.items).toHaveLength(4);
    expect(world.state().assigned.loadedAt).toBe(world.loadedAt);
    world.session.choose(ID.d214, "q1", "daily");
    await world.session.send(ID.d214);
    await world.session.changeTask(ID.task207, { priority: 0 });
    expect(world.control.callsOf("answer")).toEqual([]);
    expect(world.control.callsOf("updateTask")).toEqual([]);
  });

  it("is connected again after Try again", async () => {
    const world = await offline();
    world.control.recover();
    await world.session.reload();
    expect(world.state().phase).toBe("connected");
    expect(world.state().assigned.loadedAt).toBe(FAKE_NOW + 60_000);
  });

  it("stays offline while one list does not answer", async () => {
    const world = await offline();
    world.control.recover();
    world.control.fail("assigned", "offline");
    await world.session.reload();
    expect(world.state().phase).toBe("offline");
  });
});

describe("task changes", () => {
  const changes: [string, TaskChange, object][] = [
    ["status", { status: "review" }, { status: "review", statusLabel: "Review" }],
    ["assignee", { assigneeIds: [ID.robin, ID.kim] }, { assignees: [{ id: ID.robin }, { id: ID.kim }] }],
    ["priority", { priority: 0 }, { priority: 0 }],
    ["due", { dueDate: "2027-01-02" }, { dueDate: "2027-01-02" }],
    ["due", { dueDate: null }, { dueDate: null }],
  ];
  it.each(changes)("saves %s once with only that field", async (field, change, result) => {
    const world = await connected();
    await Promise.all([world.session.changeTask(ID.task207, change), world.session.changeTask(ID.task207, change)]);
    expect(changesSent(world)).toEqual([[ID.task207, change, KEY(1)]]);
    expect(world.state().tasks[ID.task207].saves[field as "due"]?.status).toBe("saved");
    expect(world.state().tasks[ID.task207].detail?.task).toMatchObject(result);
  });

  it("does not send a value the task already has, or half a date", async () => {
    const world = await connected();
    await world.session.changeTask(ID.task207, { status: "in_progress" });
    await world.session.changeTask(ID.task207, { assigneeIds: [ID.robin] });
    await world.session.changeTask(ID.task207, { dueDate: "0202-01-02" });
    await world.session.changeTask(ID.task207, { dueDate: "2027-02-30" });
    expect(world.control.callsOf("updateTask")).toEqual([]);
  });

  it("says saved only after Atoll confirms, and blocks the other fields", async () => {
    const world = await connected();
    const release = world.control.hold("updateTask");
    const saving = world.session.changeTask(ID.task207, { status: "review" });
    await flush();
    expect(world.state().tasks[ID.task207].saves.status?.status).toBe("saving");
    expect(world.state().tasks[ID.task207].detail?.task.status).toBe("in_progress");
    await world.session.changeTask(ID.task207, { priority: 0 });
    expect(world.control.callsOf("updateTask")).toHaveLength(1);
    release();
    await saving;
    expect(world.state().tasks[ID.task207].saves.status?.status).toBe("saved");
    expect(world.state().tasks[ID.task207].detail?.task.status).toBe("review");
  });

  it("repeats an unknown change with the same key", async () => {
    const world = await connected();
    world.control.fail("updateTask", "unknown", { applied: true });
    await world.session.changeTask(ID.task207, { dueDate: "2027-01-02" });
    expect(world.state().tasks[ID.task207].saves.due?.status).toBe("unknown");
    await world.session.changeTask(ID.task207, { dueDate: "2027-01-09" });
    await world.session.openTask(ID.task207);
    expect(world.state().tasks[ID.task207].saves.due?.status).toBe("unknown");
    await world.session.checkTask(ID.task207, "due");
    const sent = [ID.task207, { dueDate: "2027-01-02" }, KEY(1)];
    expect(changesSent(world)).toEqual([sent, sent]);
    expect(world.state().tasks[ID.task207].saves.due?.status).toBe("saved");
    expect(world.control.task(207).version).toBe(2);
  });

  it("keeps an unknown change unknown when the repeat finds Atoll offline", async () => {
    const world = await connected();
    world.control.fail("updateTask", "unknown");
    await world.session.changeTask(ID.task207, { priority: 0 });
    world.control.fail("updateTask", "offline");
    await world.session.checkTask(ID.task207, "priority");
    expect(world.state().phase).toBe("offline");
    expect(world.state().tasks[ID.task207].saves.priority).toMatchObject({ status: "unknown", request: { key: KEY(1) } });
    await world.session.reload();
    await world.session.checkTask(ID.task207, "priority");
    expect(changesSent(world).map((args) => args[2])).toEqual([KEY(1), KEY(1), KEY(1)]);
    expect(world.state().tasks[ID.task207].saves.priority?.status).toBe("saved");
  });

  it("treats an unexpected error on a write as unknown", async () => {
    const world = await connected();
    world.client.updateTask = async () => { throw new TypeError("boom"); };
    await world.session.changeTask(ID.task207, { priority: 0 });
    expect(world.state().tasks[ID.task207].saves.priority?.status).toBe("unknown");
  });

  it("reads the task again after a definite failure, and retries with a new key", async () => {
    const world = await connected();
    world.control.fail("updateTask", "changed");
    await world.session.changeTask(ID.task207, { dueDate: "2027-01-02" });
    expect(world.state().tasks[ID.task207].saves.due).toMatchObject({ status: "failed", checked: true });
    expect(world.state().tasks[ID.task207].detail?.task.dueDate).toBe("2026-12-26");
    await world.session.retryTask(ID.task207, "due");
    expect(changesSent(world).map((args) => args[2])).toEqual([KEY(1), KEY(2)]);
    expect(world.state().tasks[ID.task207].detail?.task.dueDate).toBe("2027-01-02");
  });

  it("does not claim to have checked when the task cannot be read", async () => {
    const world = await connected();
    world.control.fail("updateTask", "changed");
    world.control.fail("task", "not_found");
    await world.session.changeTask(ID.task207, { priority: 0 });
    expect(world.state().tasks[ID.task207].saves.priority).toMatchObject({ status: "failed", checked: false });
  });

  it("goes offline on a write Atoll did not take", async () => {
    const world = await connected();
    world.control.fail("updateTask", "offline");
    await world.session.changeTask(ID.task207, { priority: 0 });
    expect(world.state().phase).toBe("offline");
    expect(world.state().tasks[ID.task207].saves.priority).toMatchObject({ status: "failed", checked: false });
  });

  it("retries only the person's own assignee change", async () => {
    const world = await connected();
    world.control.fail("updateTask", "changed");
    world.control.task(207).assignees.push(ID.scout);
    await world.session.changeTask(ID.task207, { assigneeIds: [ID.robin, ID.kim] });
    await world.session.retryTask(ID.task207, "assignee");
    expect(changesSent(world)[1][1]).toEqual({ assigneeIds: [ID.robin, ID.scout, ID.kim] });
  });

  it("makes the task read only when Atoll refuses", async () => {
    const world = await connected();
    world.control.fail("updateTask", "forbidden");
    await world.session.changeTask(ID.task207, { priority: 0 });
    expect(world.state().tasks[ID.task207].saves.priority?.status).toBe("forbidden");
    expect(canEdit(world.state(), ID.task207)).toBe(false);
    await world.session.changeTask(ID.task207, { status: "done" });
    expect(world.control.callsOf("updateTask")).toHaveLength(1);
  });

  it("never says saved for a change Atoll refused, even when the value matches", async () => {
    const world = await connected();
    world.control.fail("updateTask", "forbidden");
    world.control.task(207).priority = 0;
    await world.session.changeTask(ID.task207, { priority: 0 });
    expect(world.state().tasks[ID.task207].detail?.task.priority).toBe(0);
    expect(world.state().tasks[ID.task207].saves.priority?.status).toBe("forbidden");
  });

  it.each(["changed", "not_found"] as const)("keeps a refused change (%s) not saved when the value matches, with no retry", async (kind) => {
    const world = await connected();
    world.control.fail("updateTask", kind);
    world.control.task(207).priority = 0;
    await world.session.changeTask(ID.task207, { priority: 0 });
    expect(world.state().tasks[ID.task207].saves.priority).toMatchObject({ status: "failed", checked: true, same: true });
    await world.session.retryTask(ID.task207, "priority");
    expect(world.control.callsOf("updateTask")).toHaveLength(1);
  });

  it("does not check an unknown change again once edit permission is gone", async () => {
    const world = await connected();
    world.control.fail("updateTask", "unknown");
    await world.session.changeTask(ID.task207, { priority: 0 });
    world.control.actions = ["read"];
    await world.session.check();
    await world.session.checkTask(ID.task207, "priority");
    expect(world.control.callsOf("updateTask")).toHaveLength(1);
    expect(world.state().tasks[ID.task207].saves.priority?.status).toBe("unknown");
  });

  it.each(["action", "task"])("writes nothing without permission (%s)", async (missing) => {
    const world = setup();
    if (missing === "action") world.control.actions = ["read"];
    else world.control.task(207).canEdit = false;
    await world.session.check();
    await world.session.openTask(ID.task207);
    await world.session.changeTask(ID.task207, { priority: 0 });
    expect(canEdit(world.state(), ID.task207)).toBe(false);
    expect(world.control.callsOf("updateTask")).toEqual([]);
  });
});

describe("decisions", () => {
  it("sends nothing until there is an answer", async () => {
    const world = await onDecision();
    expect(world.state().answers[ID.d214].picks).toEqual({});
    await world.session.send(ID.d214);
    world.session.choose(ID.d214, "q1", "other");
    world.session.describe(ID.d214, "q1", "   \n ");
    await world.session.send(ID.d214);
    world.session.choose(ID.d214, "q1", "not an option");
    await world.session.send(ID.d214);
    expect(world.control.callsOf("answer")).toEqual([]);
  });

  it("trims the text of Other", async () => {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "other");
    world.session.describe(ID.d214, "q1", "  Each Friday  ");
    await world.session.send(ID.d214);
    expect(answersSent(world)).toEqual([[ID.d214, { q1: { value: "other", comment: "Each Friday" } }, KEY(1)]]);
  });

  it("sends a text answer", async () => {
    const world = setup();
    world.control.person = "kim";
    await world.session.check();
    await world.session.openDecision(ID.d230);
    world.session.describe(ID.d230, "q1", " Monday ");
    await world.session.send(ID.d230);
    expect(answersSent(world)[0][1]).toEqual({ q1: { value: "Monday" } });
  });

  it("sends once on a double click and shows sent only after confirm", async () => {
    const world = await onDecision();
    const release = world.control.hold("answer");
    world.session.choose(ID.d214, "q1", "weekly");
    const first = world.session.send(ID.d214);
    const second = world.session.send(ID.d214);
    await flush();
    expect(world.state().answers[ID.d214].send?.status).toBe("sending");
    release();
    await Promise.all([first, second]);
    expect(world.control.callsOf("answer")).toHaveLength(1);
    expect(world.state().answers[ID.d214].send).toMatchObject({ status: "sent", text: "Each Monday" });
    expect(world.state().decisions.items?.map((d) => d.id)).toEqual([ID.d176, ID.d198]);
  });

  it("loads the new version and clears the choice when the question changed", async () => {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "weekly");
    world.control.decision(ID.d214).revision = 2;
    await world.session.send(ID.d214);
    const entry = world.state().answers[ID.d214];
    expect(entry).toMatchObject({ send: null, picks: {}, texts: {}, notice: { kind: "changed" } });
    expect(entry.detail?.decision.revisionId).toMatch(/-2$/);
  });

  it("clears the choice when a refresh finds a new version", async () => {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "weekly");
    world.control.decision(ID.d214).revision = 2;
    await world.session.loadDecision(ID.d214);
    expect(world.state().answers[ID.d214]).toMatchObject({ picks: {}, notice: { kind: "changed" } });
  });

  it("shows who answered first", async () => {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "weekly");
    world.control.fail("answer", "answered");
    await world.session.send(ID.d214);
    expect(world.state().answers[ID.d214].notice).toMatchObject({
      kind: "answered", by: "Kim Sand", answerText: "Each day", afterSend: true,
    });
    await world.session.send(ID.d214);
    expect(world.control.callsOf("answer")).toHaveLength(1);
  });

  it("repeats an unknown answer with the same key", async () => {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "weekly");
    world.control.fail("answer", "unknown", { applied: true });
    await world.session.send(ID.d214);
    expect(world.state().answers[ID.d214].send?.status).toBe("unknown");
    world.session.choose(ID.d214, "q1", "daily");
    await world.session.openDecision(ID.d214);
    await world.session.send(ID.d214);
    world.control.fail("answer", "offline");
    await world.session.checkAnswer(ID.d214);
    expect(world.state().answers[ID.d214].send?.status).toBe("unknown");
    await world.session.reload();
    await world.session.checkAnswer(ID.d214);
    const sent = [ID.d214, { q1: { value: "weekly" } }, KEY(1)];
    expect(answersSent(world)).toEqual([sent, sent, sent]);
    expect(world.state().answers[ID.d214].send?.status).toBe("sent");
  });

  it("does not send an unknown answer again once answer_asks is gone", async () => {
    const world = await onDecision();
    world.control.fail("answer", "unknown");
    world.session.choose(ID.d214, "q1", "weekly");
    await world.session.send(ID.d214);
    world.control.actions = ["read", "edit_tasks"];
    await world.session.check();
    await world.session.checkAnswer(ID.d214);
    expect(world.control.callsOf("answer")).toHaveLength(1);
    expect(world.state().answers[ID.d214].send?.status).toBe("unknown");
  });

  it("keeps the choice when Atoll did not take the answer", async () => {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "weekly");
    world.control.fail("answer", "offline");
    await world.session.send(ID.d214);
    expect(world.state().phase).toBe("offline");
    expect(world.state().answers[ID.d214]).toMatchObject({ send: null, picks: { q1: "weekly" }, notice: { kind: "not_sent" } });
  });

  it.each([ID.d198, ID.d176])("never sends an answer for %s", async (id) => {
    const world = await connected();
    await world.session.openDecision(id);
    await world.session.send(id);
    expect(world.control.callsOf("answer")).toEqual([]);
  });

  it("sends nothing without answer_asks", async () => {
    const world = setup();
    world.control.actions = ["read", "edit_tasks"];
    await world.session.check();
    await world.session.openDecision(ID.d214);
    world.session.choose(ID.d214, "q1", "weekly");
    await world.session.send(ID.d214);
    expect(world.control.callsOf("answer")).toEqual([]);
  });
});

/** As if Atoll no longer showed the ask to this person. */
const removeAsk = (world: World, id: string) =>
  world.control.asks.splice(world.control.asks.findIndex((ask) => ask.id === id), 1);

const gone = { detail: null, loading: false, picks: {}, texts: {}, send: null };

describe("an ask or a task that Atoll no longer shows", () => {
  async function drafted() {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "other");
    world.session.describe(ID.d214, "q1", "Each Friday");
    return world;
  }
  const listed = (world: World) => world.state().decisions.items?.map((ask) => ask.id);

  it("leaves nothing of the ask when the answer gets 404", async () => {
    const world = await drafted();
    removeAsk(world, ID.d214);
    await world.session.send(ID.d214);
    expect(world.state().answers[ID.d214]).toEqual({ ...gone, error: null, notice: { kind: "not_found" } });
    expect(listed(world)).toEqual([ID.d176, ID.d198]);
    await world.session.openDecision(ID.d214);
    expect(world.state().answers[ID.d214]).toEqual({ ...gone, error: "not_found", notice: null });
  });

  it("leaves nothing of the ask when a repeat gets 404", async () => {
    const world = await drafted();
    world.control.fail("answer", "unknown");
    await world.session.send(ID.d214);
    removeAsk(world, ID.d214);
    await world.session.checkAnswer(ID.d214);
    expect(world.control.callsOf("answer")).toHaveLength(2);
    expect(world.state().answers[ID.d214]).toEqual({ ...gone, error: null, notice: { kind: "not_found", unsure: true } });
    expect(listed(world)).toEqual([ID.d176, ID.d198]);
  });

  it("drops the content also when /me does not answer after the 404", async () => {
    const world = await drafted();
    removeAsk(world, ID.d214);
    world.control.fail("me", "offline");
    await world.session.send(ID.d214);
    expect(world.state().phase).toBe("offline");
    expect(world.state().answers[ID.d214]).toMatchObject({ ...gone, notice: { kind: "not_found" } });
  });

  it("leaves no draft and no title when reading the ask gets 404", async () => {
    const world = await drafted();
    removeAsk(world, ID.d214);
    await world.session.loadDecision(ID.d214);
    expect(world.state().answers[ID.d214]).toEqual({ ...gone, error: "not_found", notice: null });
    expect(listed(world)).toEqual([ID.d176, ID.d198]);
    expect(world.state().decisions.total).toBe(2);
  });

  it("drops an answer that was held back, and says that it was not sent", async () => {
    const world = await drafted();
    world.control.fail("answer", "limited", { retryAfter: "1" });
    await world.session.send(ID.d214);
    removeAsk(world, ID.d214);
    await world.session.loadDecision(ID.d214);
    expect(world.state().answers[ID.d214]).toEqual({ ...gone, error: "not_found", notice: { kind: "not_found" } });
  });

  it("leaves no title in a list and no chip when reading the task gets 404", async () => {
    const world = await connected();
    await world.session.showBoard(ID.website, false);
    await world.session.search("start page");
    world.session.lookup("207");
    await settle();
    const { assigned, board } = world.state();
    expect(world.state().chips["207"].task?.id).toBe(ID.task207);
    world.control.tasks = world.control.tasks.filter((task) => task.id !== ID.task207);
    await world.session.loadTask(ID.task207);
    const state = world.state();
    expect(taskOf(state, ID.task207)).toMatchObject({ detail: null, error: "not_found" });
    expect(state.assigned.total).toBe(assigned.total - 1);
    expect(state.board.total).toBe(board.total - 1);
    expect(state.search.items).toEqual([]);
    expect(state.chips).toEqual({});
    expect(JSON.stringify(state)).not.toContain("Write the text for the start page");
  });

  it("leaves nothing of the task when a change gets 404 and the next read no answer", async () => {
    const world = await connected();
    await world.session.openTask(ID.task207);
    world.control.fail("updateTask", "not_found");
    world.control.fail("task", "offline");
    await world.session.changeTask(ID.task207, { priority: 0 });
    expect(taskOf(world.state(), ID.task207)).toMatchObject({ detail: null, error: "offline" });
    expect(JSON.stringify(world.state())).not.toContain("Write the text for the start page");
  });

  it("drops the chip of a link that was never read", async () => {
    const world = await connected();
    world.session.lookup("207");
    await settle();
    world.control.fail("task", "not_found");
    await world.session.loadTask("website/207");
    expect(world.state().chips).toEqual({});
  });
});

/** A task by title and in every list, and as the chip "207". */
const TITLE = "Write the text for the start page";
async function everywhere() {
  const world = await connected();
  await world.session.showBoard(ID.website, false);
  await world.session.search("start page");
  world.session.lookup("207");
  await settle();
  return world;
}
const removeTask = (world: World) => {
  world.control.tasks = world.control.tasks.filter((task) => task.id !== ID.task207);
};
const has207 = (items: { id: string }[] | null) => Boolean(items?.some((item) => item.id === ID.task207));

describe("a link's first 404", () => {
  it("takes the task out of every list, the chip and the task opened by its id", async () => {
    const world = await everywhere();
    const { assigned, board } = world.state();
    // Another project with the same number: not this task.
    await world.session.loadTask("newsletter/207");
    expect(has207(world.state().assigned.items)).toBe(true);
    removeTask(world);
    await world.session.loadTask("website/207");
    const state = world.state();
    expect(taskOf(state, "website/207")?.error).toBe("not_found");
    expect(taskOf(state, ID.task207)).toMatchObject({ detail: null, loading: false, error: "not_found" });
    expect([state.assigned.items, state.board.items, state.search.items].map(has207)).toEqual([false, false, false]);
    expect([state.assigned.total, state.board.total]).toEqual([assigned.total - 1, board.total - 1]);
    expect(state.chips).toEqual({});
    expect(JSON.stringify(state)).not.toContain(TITLE);
  });
});

describe("a read that began before Atoll stopped showing something", () => {
  const lists = [
    ["assigned", (world: World) => world.session.reload()],
    ["board", (world: World) => world.session.loadBoard()],
    ["search", (world: World) => world.session.search("start page")],
  ] as const;

  it.each(lists.flatMap(([route, read]) => [ID.task207, "website/207"].map((ref) => [route, ref, read] as const)))(
    "does not bring the task back into %s (404 for %s); a later read may", async (route, ref, read) => {
      const world = await everywhere();
      const before = world.state()[route];
      const [...tasks] = world.control.tasks;
      const release = world.control.hold(route);
      const reading = read(world);
      await settle();
      removeTask(world);
      await world.session.loadTask(ref);
      release();
      await reading;
      const after = world.state()[route];
      expect(has207(after.items)).toBe(false);
      if ("total" in after && "total" in before) expect([after.total, after.loading]).toEqual([before.total - 1, false]);
      expect(JSON.stringify(world.state())).not.toContain(TITLE);

      world.control.tasks = tasks;
      await read(world);
      expect(has207(world.state()[route].items)).toBe(true);
    });

  it("does not leave a first board read loading", async () => {
    const world = await connected();
    const release = world.control.hold("board");
    const reading = world.session.showBoard(ID.website, false);
    await settle();
    removeTask(world);
    await world.session.loadTask(ID.task207);
    release();
    await reading;
    const { board } = world.state();
    expect(board.loading).toBe(false);
    expect(has207(board.items)).toBe(false);
    expect(board.total).toBe(board.items!.length);
  });

  it("does not bring the task back as a chip, and the next lookup asks again", async () => {
    const world = await connected();
    const release = world.control.hold("task");
    world.session.lookup("207");
    await settle();
    removeTask(world);
    await world.session.loadTask(ID.task207);
    release();
    await settle();
    expect(world.state().chips).toEqual({});
    world.session.lookup("207");
    await settle();
    expect(world.state().chips["207"]).toMatchObject({ loading: false, task: null });
  });

  it("does not take a chip reply that waits for /me", async () => {
    const world = await connected();
    const chip = world.control.hold("task");
    world.session.lookup("207");
    await settle();
    removeTask(world);
    const me = world.control.hold("me");
    const reading = world.session.loadTask(ID.task207);
    await settle();
    chip();
    await settle();
    expect(world.state().chips["207"].loading).toBe(true);
    me();
    await reading;
    await settle();
    expect(world.state().chips).toEqual({});
  });

  it("does not keep the earlier task of a chip when its refresh gets no answer", async () => {
    const world = await connected();
    world.session.lookup("207");
    await settle();
    world.later(61_000);
    const release = world.control.hold("task");
    world.control.fail("task", "offline");
    world.session.lookup("207");
    await settle();
    removeTask(world);
    await world.session.loadTask(ID.task207);
    release();
    await settle();
    expect(world.state().chips).toEqual({});
  });

  it("does not store a task read under the id when its link gets 404", async () => {
    const world = await connected();
    const release = world.control.hold("task");
    const reading = world.session.loadTask(ID.task207);
    await settle();
    removeTask(world);
    await world.session.loadTask("website/207");
    release();
    expect(await reading).toBeNull();
    expect(taskOf(world.state(), ID.task207)).toMatchObject({ detail: null, loading: false, error: "not_found" });
    expect(JSON.stringify(world.state())).not.toContain(TITLE);
  });

  it("does not bring an ask back into the decisions", async () => {
    const world = await onDecision();
    const release = world.control.hold("decisions");
    const reading = world.session.reload();
    await settle();
    removeAsk(world, ID.d214);
    await world.session.loadDecision(ID.d214);
    release();
    await reading;
    const { decisions } = world.state();
    expect(decisions.items?.map((ask) => ask.id)).toEqual([ID.d176, ID.d198]);
    expect(decisions).toMatchObject({ total: 2, loading: false });
  });

  it("starts no read of an ask while its answer is on the way, so none brings it back", async () => {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "daily");
    removeAsk(world, ID.d214);
    const release = world.control.hold("answer");
    const sending = world.session.send(ID.d214);
    await settle();
    const reads = world.control.callsOf("decision").length;
    await world.session.openDecision(ID.d214);
    expect(world.control.callsOf("decision")).toHaveLength(reads);
    release();
    await sending;
    expect(world.state().answers[ID.d214]).toEqual({ ...gone, error: null, notice: { kind: "not_found" } });
  });
});

describe("an answer whose outcome is not known", () => {
  const unsure = { kind: "not_found", unsure: true };

  async function lost() {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "daily");
    world.control.fail("answer", "unknown", { applied: true });
    await world.session.send(ID.d214);
    return world;
  }

  it("is never called not sent after a repeat 404, also when the ask is opened again", async () => {
    const world = await lost();
    world.control.fail("answer", "not_found");
    await world.session.checkAnswer(ID.d214);
    expect(world.control.decision(ID.d214).status).toBe("answered");
    expect(world.state().answers[ID.d214]).toEqual({ ...gone, error: null, notice: unsure });

    const [ask] = world.control.asks.filter((one) => one.id === ID.d214);
    removeAsk(world, ID.d214);
    await world.session.openDecision(ID.d214);
    expect(world.state().answers[ID.d214]).toEqual({ ...gone, error: "not_found", notice: unsure });
    await world.session.loadDecision(ID.d214);
    expect(world.state().answers[ID.d214].notice).toEqual(unsure);

    // Atoll shows it again: its real state.
    world.control.asks.unshift(ask);
    await world.session.openDecision(ID.d214);
    expect(world.state().answers[ID.d214]).toMatchObject({ detail: { status: "answered" }, notice: { kind: "answered", afterSend: false } });
  });

  it("shows an ask that is open again with no notice", async () => {
    const world = await onDecision();
    world.session.choose(ID.d214, "q1", "daily");
    world.control.fail("answer", "unknown");
    await world.session.send(ID.d214);
    world.control.fail("answer", "not_found");
    await world.session.checkAnswer(ID.d214);
    await world.session.openDecision(ID.d214);
    expect(world.state().answers[ID.d214]).toMatchObject({ detail: { status: "open" }, send: null, notice: null });
  });

  it("stays in doubt after a held back repeat and then a 404", async () => {
    const world = await lost();
    world.control.fail("answer", "limited", { retryAfter: "1" });
    await world.session.checkAnswer(ID.d214);
    expect(world.state().answers[ID.d214].send?.status).toBe("unknown");
    world.later(2_000);
    removeAsk(world, ID.d214);
    await world.session.checkAnswer(ID.d214);
    expect(world.state().answers[ID.d214].notice).toEqual(unsure);
  });

  it.each(["forbidden", "needs_atoll", "no_action", "invalid", "offline", "busy", "server"] as const)(
    "stays unknown when the repeat gets %s", async (failure) => {
      const world = await lost();
      world.control.fail("answer", failure);
      await world.session.checkAnswer(ID.d214);
      await settle();
      expect(world.control.callsOf("answer")).toHaveLength(2);
      if (failure !== "no_action") expect(world.state().answers[ID.d214].send?.status).toBe("unknown");
      expect(world.state().answers[ID.d214].notice).toBeNull();
    });
});

describe("a saved change", () => {
  it("is shown by the open search", async () => {
    const world = await connected();
    await world.session.search("start page");
    await world.session.changeTask(ID.task207, { priority: 0 });
    expect(world.state().search).toMatchObject({ query: "start page", items: [{ id: ID.task207, priority: 0 }] });
  });
});

describe("a success reply that is not complete", () => {
  /** The first write reaches Atoll, but its reply loses a field. */
  async function cut(route: "updateTask" | "answer", damage?: (body: any) => void) {
    const server = createFakeServer(React, { now: () => FAKE_NOW });
    let first = true;
    const client = createAtollClient({
      request: async (input) => {
        const response = await server.host.request(input);
        if (input.method === "GET" || !first) return response;
        first = false;
        const body = JSON.parse(response.body);
        if (damage) damage(body);
        else delete (route === "answer" ? body : body.task)[route === "answer" ? "repeated" : "status"];
        return { ...response, body: JSON.stringify(body) };
      },
      now: () => FAKE_NOW,
    });
    const session = createSession({
      client, connection: connectionFrom(React, server.host)!, now: () => FAKE_NOW, newKey: () => KEY(1),
    });
    worlds.push(server.control);
    await session.check();
    if (route === "answer") await session.openDecision(ID.d214);
    else await session.openTask(ID.task207);
    return { ...server, session };
  }

  it("keeps an answer unknown, and Check again sends the same request", async () => {
    const { session, control } = await cut("answer");
    session.choose(ID.d214, "q1", "daily");
    await session.send(ID.d214);
    expect(session.snapshot().answers[ID.d214].send?.status).toBe("unknown");
    await session.checkAnswer(ID.d214);
    const [one, two] = control.bodies("answer");
    expect(two).toEqual(one);
    expect(session.snapshot().answers[ID.d214].send?.status).toBe("sent");
  });

  it("does not call an answer sent without its nullable keys and with an empty entry", async () => {
    const { session } = await cut("answer", (body) => {
      delete body.answer.comment;
      delete body.answer.answeredBy.name;
      body.answer.answers.q1 = {};
    });
    session.choose(ID.d214, "q1", "daily");
    await session.send(ID.d214);
    expect(session.snapshot().answers[ID.d214].send?.status).toBe("unknown");
  });

  it("does not call a change saved without priority and due date", async () => {
    const { session } = await cut("updateTask", (body) => {
      delete body.task.priority;
      delete body.task.dueDate;
    });
    await session.changeTask(ID.task207, { priority: 0 });
    expect(taskOf(session.snapshot(), ID.task207)?.saves.priority?.status).toBe("unknown");
  });

  it("keeps a task change unknown, and Check again sends it with the same key", async () => {
    const { session, control } = await cut("updateTask");
    await session.changeTask(ID.task207, { priority: 0 });
    expect(taskOf(session.snapshot(), ID.task207)?.saves.priority?.status).toBe("unknown");
    await session.checkTask(ID.task207, "priority");
    expect(control.bodies("updateTask").map((body) => body.idempotencyKey)).toEqual([KEY(1), KEY(1)]);
    expect(taskOf(session.snapshot(), ID.task207)?.saves.priority?.status).toBe("saved");
  });
});

describe("dates", () => {
  const due = (dueDate: string | null) => ({ key: dueDate ?? "none", dueDate }) as Task;
  const tasks = [null, "2027-01-06", "2027-01-05", "2026-12-28", "2026-12-29"].map(due);

  it.each([[0, 1], [23, 59]])("groups by local calendar date at %i:%i", (hour, minute) => {
    const groups = groupAssigned(tasks, new Date(2026, 11, 29, hour, minute).getTime());
    expect(groups.late.map((t) => t.key)).toEqual(["2026-12-28"]);
    expect(groups.week.map((t) => t.key)).toEqual(["2026-12-29", "2027-01-05"]);
    expect(groups.later.map((t) => t.key)).toEqual(["2027-01-06", "none"]);
  });

  it("knows a whole date from a half-typed one", () => {
    expect(completeDate("2027-01-02")).toBe(true);
    for (const value of ["", "0002-01-02", "0202-01-02", "2027-02-30", "2027-1-2", "20270-01-02"]) {
      expect(completeDate(value), value).toBe(false);
    }
  });
});
