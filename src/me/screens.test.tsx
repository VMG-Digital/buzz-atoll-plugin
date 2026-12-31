// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import * as React from "react";
import { afterEach, describe, expect, it } from "vitest";
import { createAtollClient } from "./atoll";
import { createFakeServer, FAKE_NOW, ID } from "./fake-server";
import { connectionFrom } from "./host";
import { SCENARIOS } from "./scenarios";
import { createScreens } from "./screens";
import { createSession } from "./session";
import { styles } from "./styles";

const KEY = (n: number) => `invented-repeat-key-${n}`;
// Buzz would have refused any request listed here.
const worlds: { violations: string[] }[] = [];

afterEach(() => {
  cleanup();
  for (const world of worlds.splice(0)) expect(world.violations).toEqual([]);
});

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const changes = (world: World) => world.control.bodies("updateTask").map((body) => body.changes);
const writeKeys = (world: World, route: "updateTask" | "answer") => world.control.bodies(route).map((body) => body.idempotencyKey);

function setup(options: { code?: "saved" | "missing" | "unreadable" } = {}) {
  const server = createFakeServer(React, options);
  const client = createAtollClient({ request: server.host.request, now: () => FAKE_NOW });
  const connection = connectionFrom(React, server.host)!;
  let keys = 0;
  const session = createSession({ client, connection, now: () => FAKE_NOW, newKey: () => KEY(++keys) });
  const opened: string[] = [];
  const screens = createScreens(React, {
    session,
    client,
    connection,
    openUrl: (url) => { opened.push(url); },
    now: () => FAKE_NOW,
  });
  worlds.push(server.control);
  return { ...server, client, connection, session, screens, opened };
}

type World = ReturnType<typeof setup>;

async function show(element: React.ReactElement) {
  const view = render(element);
  await settle();
  return view;
}

const click = async (element: Element) => { fireEvent.click(element); await settle(); };
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
const field = <T extends HTMLElement = HTMLSelectElement>(name: string) => screen.getByLabelText<T>(name);
const radio = (name: RegExp) => screen.getByRole<HTMLInputElement>("radio", { name });
/** What the screen says, without the style sheet. */
const text = () => {
  const root = document.querySelector(".atoll-me")!.cloneNode(true) as Element;
  for (const style of root.querySelectorAll("style")) style.remove();
  return root.textContent!.replace(/\s+/g, " ");
};

async function page(world: World = setup()) {
  await show(<world.screens.AtollPage board={<p>The board</p>} />);
  return world;
}
async function taskView(world: World = setup()) {
  await show(<world.screens.TaskView taskRef={ID.task207} />);
  return world;
}
async function question(world: World = setup()) {
  await show(<world.screens.DecisionView id={ID.d214} />);
  return world;
}

describe("connect", () => {
  it("shows the connect steps and no task data", async () => {
    const world = await page(setup({ code: "missing" }));
    expect(screen.getByRole("heading", { name: "Connect Atoll" })).toBeTruthy();
    expect(text()).toContain("Create an access code in Atoll and copy it.");
    expect(text()).toContain("Paste the code in the private window that Buzz opens.");
    expect(text()).toContain("It cannot approve anything.");
    expect(screen.getByRole("link", { name: "Create code in Atoll ↗" })).toBeTruthy();
    expect(screen.queryByRole("tab")).toBeNull();
    expect(world.control.calls).toEqual([]);
  });

  it("connects after the code is entered", async () => {
    const world = await page(setup({ code: "missing" }));
    await click(button("Enter code"));
    expect(screen.getByRole("tab", { name: "My decisions 3" })).toBeTruthy();
    // One /me to connect, one to confirm whose lists were read.
    expect(world.control.callsOf("me")).toHaveLength(2);
  });

  it("stays on the screen when entry is cancelled", async () => {
    const world = setup({ code: "missing" });
    world.control.entryResult = "cancelled";
    await page(world);
    await click(button("Enter code"));
    expect(button("Enter code")).toBeTruthy();
    expect(world.control.calls).toEqual([]);
  });

  it("offers a new code when the saved one is wrong", async () => {
    const world = setup({ code: "missing" });
    world.control.fail("me", "access");
    await page(world);
    await click(button("Enter code"));
    expect(screen.getByRole("heading", { name: "Connect Atoll again" })).toBeTruthy();
    expect(text()).toContain("Atoll does not accept your access code. It was removed, has expired or is not correct.");
    await click(button("Enter new code"));
    expect(screen.getByRole("tab", { name: "My decisions 3" })).toBeTruthy();
  });

  it("hides everything when access is removed during use", async () => {
    const world = await page();
    world.control.fail("*", "access");
    await click(button("Refresh"));
    expect(screen.getByRole("heading", { name: "Connect Atoll again" })).toBeTruthy();
    expect(text()).not.toContain("EX-214");
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("shows the link card of a person who is not connected", async () => {
    const world = setup({ code: "missing" });
    await show(<world.screens.DisconnectedLinkCard />);
    expect(text()).toContain("Connect Atoll to see this task here.");
    await click(button("Connect"));
    expect(world.control.openedSettings).toBe(1);
  });
});

describe("settings", () => {
  async function settings(world = setup()) {
    await show(<world.screens.SettingsView />);
    return world;
  }

  it("shows who is connected and asks before it disconnects", async () => {
    const world = await settings();
    expect(text()).toContain("Connected as Robin Vale");
    expect(text()).toContain("Example Studio. Your changes show in Atoll under your name, with “via Buzz”.");
    expect(text()).toContain("Your code ends on 28 Jan 2027.");
    await click(button("Disconnect"));
    expect(screen.getByRole("heading", { name: "Disconnect Atoll?" })).toBeTruthy();
    expect(text()).toContain("Buzz deletes your code from this computer and hides your decisions and task details.");
    await click(button("Cancel"));
    expect(world.control.clears).toBe(0);
    await click(button("Disconnect"));
    await click(button("Disconnect"));
    expect(world.control.clears).toBe(1);
    expect(screen.getByRole("heading", { name: "Connect Atoll" })).toBeTruthy();
    expect(text()).not.toContain("Robin Vale");
  });

  it("says when disconnect fails", async () => {
    const world = setup();
    world.control.clearFails = true;
    await settings(world);
    await click(button("Disconnect"));
    await click(button("Disconnect"));
    expect(text()).toContain("Buzz could not delete your code. You are still connected.");
    expect(world.session.snapshot().phase).toBe("connected");
  });
});

describe("Atoll page", () => {
  it("lists decisions: answer, approval and more than one choice", async () => {
    const world = await page();
    expect(text()).toContain("EX-214· Website12 min ago");
    expect(text()).toContain("Approval · Asked by Scout (agent)");
    expect(text()).toContain("Yesterday");
    expect(text()).toContain("2 days ago");
    expect(text()).toContain("You can approve only in Atoll.");
    expect(text()).toContain("This question takes more than one choice.");
    expect(screen.getAllByRole("button", { name: "Answer" })).toHaveLength(1);
    const links = screen.getAllByRole("link", { name: "Open in Atoll ↗" });
    expect(links).toHaveLength(2);
    await click(links[1]);
    expect(world.opened).toEqual(["https://atollhq.com/example/projects/website/issues/198"]);
  });

  it("says when there is nothing to decide", async () => {
    const world = setup();
    world.control.asks = [];
    await page(world);
    expect(text()).toContain("No decisions wait for you.");
    expect(screen.getByRole("tab", { name: "My decisions" })).toBeTruthy();
  });

  it("moves between tabs with the arrow keys", async () => {
    await page();
    const first = screen.getByRole("tab", { name: "My decisions 3" });
    fireEvent.keyDown(first, { key: "ArrowRight" });
    const second = screen.getByRole("tab", { name: "Assigned to me 4" });
    expect(second.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(second);
    expect(first.getAttribute("tabindex")).toBe("-1");
    fireEvent.keyDown(second, { key: "End" });
    expect(text()).toContain("The board");
    fireEvent.keyDown(screen.getByRole("tab", { name: "Board" }), { key: "ArrowRight" });
    expect(first.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe(first.id);
  });

  it("groups assigned tasks and opens one with a way back", async () => {
    await page();
    await click(screen.getByRole("tab", { name: "Assigned to me 4" }));
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Late 1", "Next 7 days 1", "Later or no date 2"]);
    expect(text()).toContain("HighDue 26 Dec");
    expect(text()).toContain("MediumDue 2 Jan");
    expect(text()).toContain("No due date");
    await click(button(/EX-207/));
    expect(screen.getByRole("heading", { name: "Write the text for the start page" })).toBeTruthy();
    await click(button("‹ Back"));
    expect(screen.getByRole("tab", { name: "Assigned to me 4" }).getAttribute("aria-selected")).toBe("true");
  });

  it("keeps the old list when Atoll is offline and blocks answers", async () => {
    const world = await page();
    world.control.fail("*", "offline", { times: Number.POSITIVE_INFINITY });
    await click(button("Refresh"));
    expect(text()).toContain("Atoll does not answer. This list is from 10:42. You cannot send answers or change tasks now.");
    expect(text()).toContain("EX-214");
    expect(button("Answer").disabled).toBe(true);
    expect(screen.queryByRole("button", { name: "Refresh" })).toBeNull();
    world.control.recover();
    await click(button("Try again"));
    expect(text()).not.toContain("Atoll does not answer");
    expect(button("Answer").disabled).toBe(false);
  });

  it("shows only the message when there never was a list", async () => {
    const world = setup();
    world.control.fail("*", "offline", { times: Number.POSITIVE_INFINITY });
    await page(world);
    expect(text()).toContain("Atoll does not answer.");
    expect(text()).not.toContain("This list is from");
    expect(screen.queryByRole("tab")).toBeNull();
    expect(text()).not.toContain("Loading");
    world.control.recover();
    await click(button("Try again"));
    expect(screen.getByRole("tab", { name: "My decisions 3" })).toBeTruthy();
  });

  it("gives only Open in Atoll without answer_asks", async () => {
    const world = setup();
    world.control.actions = ["read"];
    await page(world);
    expect(screen.queryByRole("button", { name: "Answer" })).toBeNull();
    expect(screen.getAllByRole("link", { name: "Open in Atoll ↗" })).toHaveLength(3);
    cleanup();
    await question(world);
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull();
    expect(screen.getAllByRole("link", { name: "Open in Atoll ↗" }).length).toBeGreaterThan(0);
  });
});

describe("task", () => {
  it("shows the task with its fields", async () => {
    await taskView();
    expect(field("Status").value).toBe("in_progress");
    expect(field("Priority").value).toBe("1");
    expect(field<HTMLInputElement>("Due date").value).toBe("2026-12-26");
    expect(text()).toContain("Subtasks1 of 3 done");
    expect(text()).toContain("Changes save at once, as Robin Vale via Buzz.");
    expect(text()).toContain("Comments (2)");
    expect(text()).toContain("Kim Sand · 22 Dec, 14:10");
  });

  it("saves status, assignees, priority and a cleared date", async () => {
    const world = await taskView();
    fireEvent.change(field("Status"), { target: { value: "review" } });
    await settle();
    fireEvent.change(field("Add assignee"), { target: { value: ID.kim } });
    await settle();
    await click(button("Remove Robin Vale"));
    fireEvent.change(field("Priority"), { target: { value: "0" } });
    await settle();
    await click(button("Clear"));
    expect(changes(world)).toEqual([
      { status: "review" },
      { assigneeIds: [ID.robin, ID.kim] },
      { assigneeIds: [ID.kim] },
      { priority: 0 },
      { dueDate: null },
    ]);
  });

  it("says Saving, then Saved only after Atoll confirms", async () => {
    const world = await taskView();
    const release = world.control.hold("updateTask");
    fireEvent.change(field("Status"), { target: { value: "review" } });
    await settle();
    expect(text()).toContain("Saving…");
    expect(text()).not.toContain("✓ Saved");
    expect(field("Status").value).toBe("review");
    for (const name of ["Status", "Add assignee", "Priority", "Due date"]) expect(field(name).disabled, name).toBe(true);
    release();
    await settle();
    expect(text()).toContain("✓ Saved");
    expect(text()).not.toContain("Saving…");
    expect(field("Priority").disabled).toBe(false);
    expect(screen.getByText("✓ Saved").closest("[aria-live=polite]")).toBeTruthy();
  });

  it("does not save a half-typed date, and saves it on blur", async () => {
    const world = await taskView();
    const due = field<HTMLInputElement>("Due date");
    fireEvent.keyDown(due, { key: "2" });
    fireEvent.change(due, { target: { value: "0002-01-02" } });
    fireEvent.change(due, { target: { value: "2027-01-02" } });
    await settle();
    expect(world.control.callsOf("updateTask")).toEqual([]);
    fireEvent.blur(due);
    await settle();
    expect(changes(world)).toEqual([{ dueDate: "2027-01-02" }]);
    expect(writeKeys(world, "updateTask")).toEqual([KEY(1)]);
  });

  it("saves a typed date on Enter, and a picked date at once", async () => {
    const world = await taskView();
    const due = field<HTMLInputElement>("Due date");
    fireEvent.keyDown(due, { key: "3" });
    fireEvent.change(due, { target: { value: "2027-01-03" } });
    fireEvent.keyDown(due, { key: "Enter" });
    await settle();
    fireEvent.pointerDown(due);
    fireEvent.change(due, { target: { value: "2027-01-09" } });
    await settle();
    expect(changes(world)).toEqual([{ dueDate: "2027-01-03" }, { dueDate: "2027-01-09" }]);
  });

  it("goes back to the Atoll date when an unfinished date is left", async () => {
    const world = await taskView();
    const due = field<HTMLInputElement>("Due date");
    fireEvent.keyDown(due, { key: "0" });
    fireEvent.change(due, { target: { value: "0202-01-02" } });
    fireEvent.blur(due);
    await settle();
    expect(due.value).toBe("2026-12-26");
    expect(world.control.callsOf("updateTask")).toEqual([]);
  });

  it("offers Check again with the same key when the outcome is unknown", async () => {
    const world = await taskView();
    world.control.fail("updateTask", "unknown", { applied: true });
    fireEvent.pointerDown(field("Due date"));
    fireEvent.change(field("Due date"), { target: { value: "2027-01-02" } });
    await settle();
    expect(text()).toContain("We do not know if this was saved. Atoll did not answer in time.");
    expect(field<HTMLInputElement>("Due date").value).toBe("2027-01-02");
    expect(field("Due date").disabled).toBe(true);
    await click(button("Check again"));
    expect(writeKeys(world, "updateTask")).toEqual([KEY(1), KEY(1)]);
    expect(text()).toContain("✓ Saved");
  });

  it("shows the Atoll value after a failure and retries with a new key", async () => {
    const world = await taskView();
    world.control.fail("updateTask", "changed");
    fireEvent.pointerDown(field("Due date"));
    fireEvent.change(field("Due date"), { target: { value: "2027-01-02" } });
    await settle();
    expect(text()).toContain("Not saved. We checked in Atoll: the date is still 26 Dec.");
    expect(field<HTMLInputElement>("Due date").value).toBe("2026-12-26");
    await click(button("Try 2 Jan again"));
    expect(writeKeys(world, "updateTask")).toEqual([KEY(1), KEY(2)]);
  });

  it("turns the fields into text when Atoll refuses", async () => {
    const world = await taskView();
    world.control.fail("updateTask", "forbidden");
    fireEvent.change(field("Priority"), { target: { value: "0" } });
    await settle();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(text()).toContain("PriorityHighNot saved. You can read this task but not change it. Ask a project admin for access.");
    expect(text()).not.toContain("Changes save at once");
  });

  async function pickDue(world: World, kind: "changed" | "forbidden") {
    world.control.fail("updateTask", kind);
    world.control.task(207).dueDate = "2027-01-02";
    fireEvent.pointerDown(field("Due date"));
    fireEvent.change(field("Due date"), { target: { value: "2027-01-02" } });
    await settle();
  }

  it("says not saved, with no retry, when the task already has the value", async () => {
    const world = await taskView();
    await pickDue(world, "changed");
    expect(text()).toContain("Not saved. The task already has this value.");
    expect(text()).not.toContain("✓ Saved");
    expect(screen.queryByRole("button", { name: /^Try/ })).toBeNull();
  });

  it("keeps the refusal message when a refused change already has the value", async () => {
    const world = await taskView();
    await pickDue(world, "forbidden");
    expect(text()).toContain("Not saved. You can read this task but not change it.");
    expect(text()).not.toContain("✓ Saved");
  });

  it("drops Check again for an unknown change once edit permission is gone", async () => {
    const world = await taskView();
    world.control.fail("updateTask", "unknown");
    fireEvent.change(field("Priority"), { target: { value: "0" } });
    await settle();
    world.control.actions = ["read"];
    await click(button("Refresh"));
    expect(text()).toContain("PriorityUrgentWe do not know if this was saved.");
    expect(screen.getByRole("link", { name: "Open in Atoll ↗" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
  });

  it.each(["action", "task"])("shows text only without permission (%s)", async (missing) => {
    const world = setup();
    if (missing === "action") world.control.actions = ["read"];
    else world.control.task(207).canEdit = false;
    await taskView(world);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByLabelText("Due date")).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    expect(text()).toContain("Status In progress");
    expect(text()).toContain("PriorityHigh");
    expect(text()).toContain("Due26 Dec");
  });

  it("shows only the message when offline before it connected", async () => {
    const world = setup();
    world.control.fail("*", "offline");
    await taskView(world);
    expect(text()).toContain("Atoll does not answer.");
    expect(text()).not.toContain("Loading");
    await click(button("Try again"));
    expect(screen.getByRole("heading", { name: "Write the text for the start page" })).toBeTruthy();
  });
});

describe("decision", () => {
  it("preselects nothing and marks the recommended option", async () => {
    await question();
    expect(screen.getAllByRole<HTMLInputElement>("radio").map((r) => r.checked)).toEqual([false, false, false, false]);
    expect(radio(/Each Monday.*Recommended/)).toBeTruthy();
    expect(screen.getAllByText("Recommended")).toHaveLength(1);
    expect(screen.getByRole("group", { name: "Choose one" })).toBeTruthy();
    expect(button("Send answer").disabled).toBe(true);
    expect(text()).toContain("Choose an answer first.");
    expect(text()).toContain("Atoll saves the answer as Robin Vale, via Buzz. You cannot change it after you send it.");
  });

  it("needs words for Other, not only spaces", async () => {
    await question();
    await click(radio(/Other/));
    expect(button("Send answer").disabled).toBe(true);
    fireEvent.change(screen.getByRole("textbox", { name: "Your answer" }), { target: { value: "    " } });
    expect(button("Send answer").disabled).toBe(true);
    expect(text()).toContain("Describe your answer first.");
    fireEvent.change(screen.getByRole("textbox", { name: "Your answer" }), { target: { value: "Each Friday" } });
    expect(button("Send answer").disabled).toBe(false);
  });

  it("sends once on a double click and shows sent after confirm", async () => {
    const world = await question();
    const release = world.control.hold("answer");
    await click(radio(/Each Monday/));
    const send = button("Send answer");
    fireEvent.click(send);
    fireEvent.click(send);
    await settle();
    expect(button("Sending…").disabled).toBe(true);
    expect(text()).not.toContain("Answer sent");
    release();
    await settle();
    expect(world.control.callsOf("answer")).toHaveLength(1);
    expect(text()).toContain("✓ Answer sentEach Monday");
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("goes back to the list after it is sent", async () => {
    await page();
    await click(button("Answer"));
    await click(radio(/Each day/));
    await click(button("Send answer"));
    await click(button("Back to My decisions"));
    expect(screen.getByRole("tab", { name: "My decisions 2" })).toBeTruthy();
  });

  it("shows the new version with nothing selected when it changed", async () => {
    const world = await question();
    await click(radio(/Each Monday/));
    world.control.decision(ID.d214).revision = 2;
    await click(button("Send answer"));
    expect(text()).toContain("Your answer was not sent. The question changed after you opened it. This is the new version.");
    expect(screen.getAllByRole<HTMLInputElement>("radio").some((r) => r.checked)).toBe(false);
    expect(button("Send answer").disabled).toBe(true);
  });

  it("shows who answered, when and what", async () => {
    const world = await question();
    await click(radio(/Each Monday/));
    world.control.fail("answer", "answered");
    await click(button("Send answer"));
    expect(text()).toContain("Your answer was not sent. Kim Sand answered this question at 10:31.");
    expect(text()).toContain("Kim Sand's answerEach day");
    expect(screen.queryByRole("radio")).toBeNull();
  });

  it("takes a question that is gone off the screen, with the way back", async () => {
    const world = await page();
    await click(button("Answer"));
    await click(radio(/Each day/));
    world.control.asks.splice(world.control.asks.findIndex((ask) => ask.id === ID.d214), 1);
    await click(button("Send answer"));
    expect(text()).toContain("Your answer was not sent. This question is not in Atoll any more.");
    expect(text()).not.toMatch(/How often|summary email|Each day|Loading…|was not found/);
    expect(screen.queryByRole("radio")).toBeNull();
    await click(button("Back to My decisions"));
    expect(screen.getByRole("tab", { name: "My decisions 2" })).toBeTruthy();

    cleanup();
    await show(<world.screens.DecisionView id={ID.d214} />);
    expect(text()).toContain("This question was not found.");
    expect(text()).not.toContain("not in Atoll any more");
  });

  it("does not say not sent when the check finds the question gone", async () => {
    const world = await question();
    world.control.fail("answer", "unknown", { applied: true });
    await click(radio(/Each Monday/));
    await click(button("Send answer"));
    world.control.asks.splice(world.control.asks.findIndex((ask) => ask.id === ID.d214), 1);
    await click(button("Check again"));
    const doubt = "We do not know if your answer was sent. This question is not in Atoll any more.";
    expect(text()).toContain(doubt);
    expect(text()).not.toMatch(/was not sent|How often|Each Monday|Loading…/);
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();

    cleanup();
    await show(<world.screens.DecisionView id={ID.d214} />);
    expect(text()).toContain(doubt);
    expect(text()).not.toMatch(/was not sent|was not found/);
  });

  it("keeps the answer when the outcome is unknown, and checks with the same key", async () => {
    const world = await question();
    world.control.fail("answer", "unknown", { applied: true });
    await click(radio(/Each Monday/));
    await click(button("Send answer"));
    expect(text()).toContain("We do not know if your answer was sent. Atoll did not answer in time. Check before you send it again.");
    expect(text()).toContain("Your answerEach Monday");
    expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull();
    await click(button("Check again"));
    expect(writeKeys(world, "answer")).toEqual([KEY(1), KEY(1)]);
    expect(text()).toContain("✓ Answer sent");
  });

  it("drops Check again for an unknown answer once answer_asks is gone", async () => {
    const world = await question();
    world.control.fail("answer", "unknown");
    await click(radio(/Each Monday/));
    await click(button("Send answer"));
    world.control.actions = ["read"];
    await act(async () => { await world.session.check(); });
    expect(text()).toContain("We do not know if your answer was sent.");
    expect(text()).toContain("Your answerEach Monday");
    expect(screen.getByRole("link", { name: "Open in Atoll ↗" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
  });

  it.each([[ID.d198, "You can approve only in Atoll."], [ID.d176, "This question takes more than one choice."]])(
    "has no answer form for %s, also when opened directly",
    async (id, hint) => {
      const world = setup();
      // Even with questions in the reply, these stay without a form.
      world.control.decision(id).questions = world.control.decision(ID.d214).questions;
      await show(<world.screens.DecisionView id={id} />);
      expect(text()).toContain(hint);
      expect(screen.getByRole("link", { name: "Open in Atoll ↗" })).toBeTruthy();
      expect(screen.queryByRole("radio")).toBeNull();
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(screen.queryByRole("button", { name: "Send answer" })).toBeNull();
    },
  );
});

describe("a code replaced in Buzz's settings", () => {
  it("shows only the new person's task list when a task is opened", async () => {
    const world = await page();
    await click(screen.getByRole("tab", { name: "Assigned to me 4" }));
    world.control.person = "kim";
    await click(button(/EX-207/));
    expect(screen.getByRole("tab", { name: "Assigned to me 1" })).toBeTruthy();
    expect(text()).not.toContain("Write the text for the start page");
    expect(world.control.callsOf("task")).toEqual([]);
  });

  it("shows a task view as the new person", async () => {
    const world = await taskView();
    cleanup();
    world.control.person = "kim";
    await taskView(world);
    expect(text()).toContain("Changes save at once, as Kim Sand via Buzz.");
  });

  it("disables writes while it checks, and does not blank the screen", async () => {
    const world = await taskView();
    cleanup();
    const release = world.control.hold("me");
    await taskView(world);
    expect(screen.getByRole("heading", { name: "Write the text for the start page" })).toBeTruthy();
    for (const name of ["Status", "Add assignee", "Priority", "Due date"]) expect(field(name).disabled, name).toBe(true);
    expect(world.control.callsOf("task")).toHaveLength(1);
    release();
    await settle();
    expect(field("Status").disabled).toBe(false);
    expect(world.control.callsOf("task")).toHaveLength(2);
  });

  it("disables Send answer while it checks", async () => {
    const world = await question();
    await click(radio(/Each Monday/));
    const release = world.control.hold("me");
    await act(async () => { void world.session.check(); });
    expect(button("Send answer").disabled).toBe(true);
    release();
    await settle();
    expect(button("Send answer").disabled).toBe(false);
    expect(radio(/Each Monday/).checked).toBe(true);
  });
});

describe("text from Atoll", () => {
  const BAD = '<img src=x onerror="alert(1)">';

  it("shows markup in a task as text", async () => {
    const world = setup();
    const detail = world.control.task(207);
    detail.title = `${BAD} title`;
    detail.description = `${BAD} description`;
    detail.labels = [`${BAD} label`];
    detail.comments[0].body = `${BAD} comment`;
    detail.comments[0].author = `${BAD} author`;
    await taskView(world);
    for (const part of ["title", "description", "label", "comment", "author"]) expect(text()).toContain(`${BAD} ${part}`);
    expect(document.querySelector("img")).toBeNull();
  });

  it("shows markup in a decision as text", async () => {
    const world = setup();
    const detail = world.control.decision(ID.d214);
    detail.title = `${BAD} title`;
    detail.body = `${BAD} body`;
    detail.questions[0].options[0].label = `${BAD} option`;
    await question(world);
    for (const part of ["title", "body", "option"]) expect(text()).toContain(`${BAD} ${part}`);
    expect(document.querySelector("img")).toBeNull();
  });

  it("does not link an address that is not https", async () => {
    const world = setup();
    world.control.decision(ID.d198).url = "javascript:alert(1)";
    await page(world);
    for (const link of within(document.body).getAllByRole("link")) expect(link.getAttribute("href")).toMatch(/^https:/);
    expect(screen.getAllByRole("link", { name: "Open in Atoll ↗" })).toHaveLength(1);
  });
});

describe("links", () => {
  const bad = [
    ["another host", "https://example.com/issues/198"],
    ["a longer host", "https://atollhq.com.example.com/issues/198"],
    ["a user before the host", "https://someone@atollhq.com/issues/198"],
    ["a host used as user name", "https://atollhq.com@example.com/issues/198"],
    ["a password", "https://:secret@atollhq.com/issues/198"],
    ["another port", "https://atollhq.com:8443/issues/198"],
    ["another subdomain", "https://files.atollhq.com/issues/198"],
    ["http", "http://atollhq.com/issues/198"],
    ["javascript", "javascript:alert(1)"],
    ["nothing", ""],
    ["no scheme", "atollhq.com/issues/198"],
  ];
  const atollLinks = () => screen.queryAllByRole("link", { name: "Open in Atoll ↗" });

  it.each(bad)("shows no link for %s", async (_name, url) => {
    const world = setup();
    world.control.decision(ID.d198).url = url;
    world.control.task(207).url = url;
    await page(world);
    expect(atollLinks()).toHaveLength(1); // only d-176 is left
    cleanup();
    await taskView(world);
    expect(atollLinks()).toHaveLength(0);
  });

  it("opens an address at www.atollhq.com", async () => {
    const world = setup();
    world.control.task(207).url = "https://www.atollhq.com/issues/207";
    await taskView(world);
    await click(atollLinks()[0]);
    expect(world.opened).toEqual(["https://www.atollhq.com/issues/207"]);
  });

  it("checks the address for access codes too", async () => {
    const world = setup({ code: "missing" });
    const screens = createScreens(React, {
      session: world.session,
      client: world.client,
      connection: world.connection,
      openUrl: () => {},
      now: () => FAKE_NOW,
      codesUrl: "https://example.com/codes",
    });
    await show(<screens.ConnectView />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("styles", () => {
  it("keeps every selector under .atoll-me", () => {
    const selectors = styles
      .replace(/@media[^{]+\{/g, "")
      .split("}")
      .map((rule) => rule.split("{")[0].trim())
      .filter(Boolean);
    expect(selectors.length).toBeGreaterThan(40);
    for (const group of selectors) {
      for (const selector of group.split(",")) expect(selector.trim()).toMatch(/^\.atoll-me(?![\w-])/);
    }
  });
});

describe("preview scenarios", () => {
  it.each(SCENARIOS)("renders $id", async (scenario) => {
    const world = setup({ code: scenario.code });
    scenario.setup?.(world);
    await page(world);
    await act(async () => { await scenario.after?.(world, world.session); });
    await waitFor(() => expect(text()).toContain("Atoll"));
  });
});
