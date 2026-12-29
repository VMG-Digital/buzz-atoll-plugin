import * as React from "react";
import { describe, expect, it } from "vitest";
import { createFake, FAKE_NOW } from "./fake";
import { completeDate, groupAssigned } from "./format";
import { canEdit, createSession } from "./session";
import type { Task, TaskChange } from "./types";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(options: Parameters<typeof createFake>[1] = {}) {
  const fake = createFake(React, options);
  let keys = 0;
  let time = FAKE_NOW;
  const session = createSession({
    client: fake.client,
    connection: fake.connection,
    now: () => time,
    newKey: () => `key-${++keys}`,
  });
  return { ...fake, session, state: session.snapshot, later: (ms: number) => { time += ms; } };
}

async function connected() {
  const world = setup();
  await world.session.check();
  await world.session.openTask(207);
  return world;
}

async function onDecision() {
  const world = await connected();
  await world.session.openDecision("d-214");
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

  it.each(["access", "forbidden"] as const)("shows access removed when the saved code is refused (%s)", async (kind) => {
    const world = setup({ code: "missing" });
    await world.session.check();
    world.control.code = "saved";
    world.control.fail("me", kind);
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
    ["task", (w) => w.session.openTask(207)],
    ["updateTask", (w) => w.session.changeTask(207, { priority: 0 })],
    ["decision", (w) => w.session.openDecision("d-198")],
    ["answer", (w) => { w.session.choose("d-214", "q1", { value: "daily" }); return w.session.send("d-214"); }],
  ];
  it.each(uses)("clears all data when %s reports lost access", async (method, use) => {
    const world = await onDecision();
    world.control.fail(method as never, "access");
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
    expect(world.state().tasks[207].detail).not.toBeNull();
  });

  it("drops a reply that arrives after disconnect", async () => {
    const world = await connected();
    const releaseList = world.control.hold("assigned");
    const releaseTask = world.control.hold("task");
    const releaseDecision = world.control.hold("decision");
    const pending = [world.session.reload(), world.session.openTask(207), world.session.openDecision("d-214")];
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
    const late = [world.session.openTask(211), world.session.reload()];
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
    expect(world.state().decisions.items?.map((d) => d.id)).toEqual(["d-230"]);
  });

  it("ignores a late lost-access error from the earlier connection", async () => {
    const world = await connected();
    world.control.fail("task", "access");
    const release = world.control.hold("task");
    const late = world.session.openTask(211);
    await flush();
    expect(world.control.callsOf("task")).toContainEqual([211]);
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
    expect(world.state().decisions.items?.map((d) => d.id)).toEqual(["d-230"]);
  });

  it("treats the same member in another organization as another person", async () => {
    const world = await onDecision();
    const me = world.client.me;
    world.client.me = async () => ({ ...(await me()), organization: { id: "o-other", name: "Other", slug: "other" } });
    await world.session.check();
    expect(world.state().me?.organization.id).toBe("o-other");
    expect(world.state().tasks).toEqual({});
    expect(world.state().answers).toEqual({});
  });

  it("keeps drafts and lists for the same person", async () => {
    const world = await onDecision();
    world.session.choose("d-214", "q1", { other: true });
    world.session.describe("d-214", "q1", "Each Friday");
    const before = world.state();
    const phases: string[] = [];
    world.session.subscribe(() => phases.push(world.state().phase));
    await world.session.check();
    const after = world.state();
    expect(world.control.callsOf("me")).toHaveLength(2);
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
    expect(canEdit(world.state(), 207)).toBe(false);
    await world.session.changeTask(207, { priority: 0 });
    world.session.choose("d-214", "q1", { value: "daily" });
    await world.session.send("d-214");
    expect(world.control.callsOf("updateTask")).toEqual([]);
    expect(world.control.callsOf("answer")).toEqual([]);
  });

  it.each(["access", "forbidden"] as const)("drops all data when the new code is refused (%s)", async (kind) => {
    const world = await onDecision();
    world.control.fail("me", kind);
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
    await world.session.changeTask(207, { priority: 0 });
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
    ["changeTask", "updateTask", async () => {}, (w) => w.session.changeTask(207, { priority: 0 })],
    ["checkTask", "updateTask",
      async (w) => { w.control.fail("updateTask", "unknown"); await w.session.changeTask(207, { priority: 0 }); },
      (w) => w.session.checkTask(207, "priority")],
    ["retryTask", "updateTask",
      async (w) => { w.control.fail("updateTask", "changed"); await w.session.changeTask(207, { priority: 0 }); },
      (w) => w.session.retryTask(207, "priority")],
    ["send", "answer",
      async (w) => { w.session.choose("d-214", "q1", { value: "daily" }); },
      (w) => w.session.send("d-214")],
    ["checkAnswer", "answer",
      async (w) => {
        w.session.choose("d-214", "q1", { value: "daily" });
        w.control.fail("answer", "unknown");
        await w.session.send("d-214");
      },
      (w) => w.session.checkAnswer("d-214")],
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
    await world.session.changeTask(207, { priority: 0 });
    expect(world.control.callsOf("updateTask")).toHaveLength(1);
  });

  it("loads an opened view only after the check has settled", async () => {
    const world = await connected();
    const release = world.control.hold("me");
    const checked = world.session.check();
    const opened = [world.session.openTask(211), world.session.openDecision("d-214")];
    await flush();
    expect(world.control.callsOf("task")).toEqual([[207]]);
    expect(world.control.callsOf("decision")).toEqual([]);
    release();
    await Promise.all([checked, ...opened]);
    expect(world.state().tasks[211].detail?.task.key).toBe("EX-211");
    expect(world.state().answers["d-214"].detail?.decision.id).toBe("d-214");
  });

  it("loads nothing for a view opened for the earlier person", async () => {
    const world = await connected();
    world.control.person = "kim";
    const checked = world.session.check();
    await Promise.all([checked, world.session.openTask(211), world.session.openDecision("d-214")]);
    expect(world.control.callsOf("task")).toEqual([[207]]);
    expect(world.control.callsOf("decision")).toEqual([]);
    expect(world.state().tasks).toEqual({});
    expect(world.state().answers).toEqual({});
  });

  it("keeps one check in flight", async () => {
    const world = await connected();
    await Promise.all([world.session.check(), world.session.check()]);
    expect(world.control.callsOf("me")).toHaveLength(2);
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
    world.session.choose("d-214", "q1", { value: "daily" });
    await world.session.send("d-214");
    await world.session.changeTask(207, { priority: 0 });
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
    ["assignee", { assigneeIds: ["m-robin", "m-kim"] }, { assignees: [{ id: "m-robin" }, { id: "m-kim" }] }],
    ["priority", { priority: 0 }, { priority: 0 }],
    ["due", { dueDate: "2027-01-02" }, { dueDate: "2027-01-02" }],
    ["due", { dueDate: null }, { dueDate: null }],
  ];
  it.each(changes)("saves %s once with only that field", async (field, change, result) => {
    const world = await connected();
    await Promise.all([world.session.changeTask(207, change), world.session.changeTask(207, change)]);
    expect(world.control.callsOf("updateTask")).toEqual([[207, change, "key-1"]]);
    expect(world.state().tasks[207].saves[field as "due"]?.status).toBe("saved");
    expect(world.state().tasks[207].detail?.task).toMatchObject(result);
  });

  it("does not send a value the task already has, or half a date", async () => {
    const world = await connected();
    await world.session.changeTask(207, { status: "in_progress" });
    await world.session.changeTask(207, { assigneeIds: ["m-robin"] });
    await world.session.changeTask(207, { dueDate: "0202-01-02" });
    await world.session.changeTask(207, { dueDate: "2027-02-30" });
    expect(world.control.callsOf("updateTask")).toEqual([]);
  });

  it("says saved only after Atoll confirms, and blocks the other fields", async () => {
    const world = await connected();
    const release = world.control.hold("updateTask");
    const saving = world.session.changeTask(207, { status: "review" });
    await flush();
    expect(world.state().tasks[207].saves.status?.status).toBe("saving");
    expect(world.state().tasks[207].detail?.task.status).toBe("in_progress");
    await world.session.changeTask(207, { priority: 0 });
    expect(world.control.callsOf("updateTask")).toHaveLength(1);
    release();
    await saving;
    expect(world.state().tasks[207].saves.status?.status).toBe("saved");
    expect(world.state().tasks[207].detail?.task.status).toBe("review");
  });

  it("repeats an unknown change with the same key", async () => {
    const world = await connected();
    world.control.fail("updateTask", "unknown", { applied: true });
    await world.session.changeTask(207, { dueDate: "2027-01-02" });
    expect(world.state().tasks[207].saves.due?.status).toBe("unknown");
    await world.session.changeTask(207, { dueDate: "2027-01-09" });
    await world.session.openTask(207);
    expect(world.state().tasks[207].saves.due?.status).toBe("unknown");
    await world.session.checkTask(207, "due");
    const sent = [207, { dueDate: "2027-01-02" }, "key-1"];
    expect(world.control.callsOf("updateTask")).toEqual([sent, sent]);
    expect(world.state().tasks[207].saves.due?.status).toBe("saved");
    expect(world.control.task(207).task.version).toBe(2);
  });

  it("keeps an unknown change unknown when the repeat finds Atoll offline", async () => {
    const world = await connected();
    world.control.fail("updateTask", "unknown");
    await world.session.changeTask(207, { priority: 0 });
    world.control.fail("updateTask", "offline");
    await world.session.checkTask(207, "priority");
    expect(world.state().phase).toBe("offline");
    expect(world.state().tasks[207].saves.priority).toMatchObject({ status: "unknown", key: "key-1" });
    await world.session.reload();
    await world.session.checkTask(207, "priority");
    expect(world.control.callsOf("updateTask").map((args) => args[2])).toEqual(["key-1", "key-1", "key-1"]);
    expect(world.state().tasks[207].saves.priority?.status).toBe("saved");
  });

  it("treats an unexpected error on a write as unknown", async () => {
    const world = await connected();
    world.client.updateTask = async () => { throw new TypeError("boom"); };
    await world.session.changeTask(207, { priority: 0 });
    expect(world.state().tasks[207].saves.priority?.status).toBe("unknown");
  });

  it("reads the task again after a definite failure, and retries with a new key", async () => {
    const world = await connected();
    world.control.fail("updateTask", "changed");
    await world.session.changeTask(207, { dueDate: "2027-01-02" });
    expect(world.state().tasks[207].saves.due).toMatchObject({ status: "failed", checked: true });
    expect(world.state().tasks[207].detail?.task.dueDate).toBe("2026-12-26");
    await world.session.retryTask(207, "due");
    expect(world.control.callsOf("updateTask").map((args) => args[2])).toEqual(["key-1", "key-2"]);
    expect(world.state().tasks[207].detail?.task.dueDate).toBe("2027-01-02");
  });

  it("does not claim to have checked when the task cannot be read", async () => {
    const world = await connected();
    world.control.fail("updateTask", "changed");
    world.control.fail("task", "not_found");
    await world.session.changeTask(207, { priority: 0 });
    expect(world.state().tasks[207].saves.priority).toMatchObject({ status: "failed", checked: false });
  });

  it("goes offline on a write Atoll did not take", async () => {
    const world = await connected();
    world.control.fail("updateTask", "offline");
    await world.session.changeTask(207, { priority: 0 });
    expect(world.state().phase).toBe("offline");
    expect(world.state().tasks[207].saves.priority).toMatchObject({ status: "failed", checked: false });
  });

  it("retries only the person's own assignee change", async () => {
    const world = await connected();
    world.control.fail("updateTask", "changed");
    world.control.task(207).task.assignees.push({ id: "m-scout", name: "Scout", type: "agent" });
    await world.session.changeTask(207, { assigneeIds: ["m-robin", "m-kim"] });
    await world.session.retryTask(207, "assignee");
    expect(world.control.callsOf("updateTask")[1][1]).toEqual({ assigneeIds: ["m-robin", "m-scout", "m-kim"] });
  });

  it("makes the task read only when Atoll refuses", async () => {
    const world = await connected();
    world.control.fail("updateTask", "forbidden");
    await world.session.changeTask(207, { priority: 0 });
    expect(world.state().tasks[207].saves.priority?.status).toBe("forbidden");
    expect(canEdit(world.state(), 207)).toBe(false);
    await world.session.changeTask(207, { status: "done" });
    expect(world.control.callsOf("updateTask")).toHaveLength(1);
  });

  it("never says saved for a change Atoll refused, even when the value matches", async () => {
    const world = await connected();
    world.control.fail("updateTask", "forbidden");
    world.control.task(207).task.priority = 0;
    await world.session.changeTask(207, { priority: 0 });
    expect(world.state().tasks[207].detail?.task.priority).toBe(0);
    expect(world.state().tasks[207].saves.priority?.status).toBe("forbidden");
  });

  it.each(["changed", "not_found"] as const)("keeps a refused change (%s) not saved when the value matches, with no retry", async (kind) => {
    const world = await connected();
    world.control.fail("updateTask", kind);
    world.control.task(207).task.priority = 0;
    await world.session.changeTask(207, { priority: 0 });
    expect(world.state().tasks[207].saves.priority).toMatchObject({ status: "failed", checked: true, same: true });
    await world.session.retryTask(207, "priority");
    expect(world.control.callsOf("updateTask")).toHaveLength(1);
  });

  it("does not check an unknown change again once edit permission is gone", async () => {
    const world = await connected();
    world.control.fail("updateTask", "unknown");
    await world.session.changeTask(207, { priority: 0 });
    world.control.actions = ["read"];
    await world.session.check();
    await world.session.checkTask(207, "priority");
    expect(world.control.callsOf("updateTask")).toHaveLength(1);
    expect(world.state().tasks[207].saves.priority?.status).toBe("unknown");
  });

  it.each(["action", "task"])("writes nothing without permission (%s)", async (missing) => {
    const world = setup();
    if (missing === "action") world.control.actions = ["read"];
    else world.control.task(207).canEdit = false;
    await world.session.check();
    await world.session.openTask(207);
    await world.session.changeTask(207, { priority: 0 });
    expect(canEdit(world.state(), 207)).toBe(false);
    expect(world.control.callsOf("updateTask")).toEqual([]);
  });
});

describe("decisions", () => {
  it("sends nothing until there is an answer", async () => {
    const world = await onDecision();
    expect(world.state().answers["d-214"].picks).toEqual({});
    await world.session.send("d-214");
    world.session.choose("d-214", "q1", { other: true });
    world.session.describe("d-214", "q1", "   \n ");
    await world.session.send("d-214");
    world.session.choose("d-214", "q1", { value: "not an option" });
    await world.session.send("d-214");
    expect(world.control.callsOf("answer")).toEqual([]);
  });

  it("trims the text of Other", async () => {
    const world = await onDecision();
    world.session.choose("d-214", "q1", { other: true });
    world.session.describe("d-214", "q1", "  Each Friday  ");
    await world.session.send("d-214");
    expect(world.control.callsOf("answer")).toEqual([["d-214", 1, [{ questionId: "q1", other: "Each Friday" }], "key-1"]]);
  });

  it("sends a text answer", async () => {
    const world = setup();
    world.control.person = "kim";
    await world.session.check();
    await world.session.openDecision("d-230");
    world.session.describe("d-230", "q1", " Monday ");
    await world.session.send("d-230");
    expect(world.control.callsOf("answer")[0][2]).toEqual([{ questionId: "q1", value: "Monday" }]);
  });

  it("sends once on a double click and shows sent only after confirm", async () => {
    const world = await onDecision();
    const release = world.control.hold("answer");
    world.session.choose("d-214", "q1", { value: "weekly" });
    const first = world.session.send("d-214");
    const second = world.session.send("d-214");
    await flush();
    expect(world.state().answers["d-214"].send?.status).toBe("sending");
    release();
    await Promise.all([first, second]);
    expect(world.control.callsOf("answer")).toHaveLength(1);
    expect(world.state().answers["d-214"].send).toMatchObject({ status: "sent", text: "Each Monday" });
    expect(world.state().decisions.items?.map((d) => d.id)).toEqual(["d-198", "d-176"]);
  });

  it("loads the new version and clears the choice when the question changed", async () => {
    const world = await onDecision();
    world.session.choose("d-214", "q1", { value: "weekly" });
    world.control.decision("d-214").decision.revision = 2;
    await world.session.send("d-214");
    const entry = world.state().answers["d-214"];
    expect(entry).toMatchObject({ send: null, picks: {}, texts: {}, notice: { kind: "changed" } });
    expect(entry.detail?.decision.revision).toBe(2);
  });

  it("clears the choice when a refresh finds a new version", async () => {
    const world = await onDecision();
    world.session.choose("d-214", "q1", { value: "weekly" });
    world.control.decision("d-214").decision.revision = 2;
    await world.session.loadDecision("d-214");
    expect(world.state().answers["d-214"]).toMatchObject({ picks: {}, notice: { kind: "changed" } });
  });

  it("shows who answered first", async () => {
    const world = await onDecision();
    world.session.choose("d-214", "q1", { value: "weekly" });
    world.control.fail("answer", "answered");
    await world.session.send("d-214");
    expect(world.state().answers["d-214"].notice).toMatchObject({
      kind: "answered", by: "Kim Sand", answerText: "Each day", afterSend: true,
    });
    await world.session.send("d-214");
    expect(world.control.callsOf("answer")).toHaveLength(1);
  });

  it("repeats an unknown answer with the same key", async () => {
    const world = await onDecision();
    world.session.choose("d-214", "q1", { value: "weekly" });
    world.control.fail("answer", "unknown", { applied: true });
    await world.session.send("d-214");
    expect(world.state().answers["d-214"].send?.status).toBe("unknown");
    world.session.choose("d-214", "q1", { value: "daily" });
    await world.session.openDecision("d-214");
    await world.session.send("d-214");
    world.control.fail("answer", "offline");
    await world.session.checkAnswer("d-214");
    expect(world.state().answers["d-214"].send?.status).toBe("unknown");
    await world.session.reload();
    await world.session.checkAnswer("d-214");
    const sent = ["d-214", 1, [{ questionId: "q1", value: "weekly" }], "key-1"];
    expect(world.control.callsOf("answer")).toEqual([sent, sent, sent]);
    expect(world.state().answers["d-214"].send?.status).toBe("sent");
  });

  it("does not send an unknown answer again once answer_asks is gone", async () => {
    const world = await onDecision();
    world.control.fail("answer", "unknown");
    world.session.choose("d-214", "q1", { value: "weekly" });
    await world.session.send("d-214");
    world.control.actions = ["read", "edit_tasks"];
    await world.session.check();
    await world.session.checkAnswer("d-214");
    expect(world.control.callsOf("answer")).toHaveLength(1);
    expect(world.state().answers["d-214"].send?.status).toBe("unknown");
  });

  it("keeps the choice when Atoll did not take the answer", async () => {
    const world = await onDecision();
    world.session.choose("d-214", "q1", { value: "weekly" });
    world.control.fail("answer", "offline");
    await world.session.send("d-214");
    expect(world.state().phase).toBe("offline");
    expect(world.state().answers["d-214"]).toMatchObject({ send: null, picks: { q1: { value: "weekly" } }, notice: { kind: "not_sent" } });
  });

  it.each(["d-198", "d-176"])("never sends an answer for %s", async (id) => {
    const world = await connected();
    await world.session.openDecision(id);
    await world.session.send(id);
    expect(world.control.callsOf("answer")).toEqual([]);
  });

  it("sends nothing without answer_asks", async () => {
    const world = setup();
    world.control.actions = ["read", "edit_tasks"];
    await world.session.check();
    await world.session.openDecision("d-214");
    world.session.choose("d-214", "q1", { value: "weekly" });
    await world.session.send("d-214");
    expect(world.control.callsOf("answer")).toEqual([]);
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
