// @vitest-environment jsdom
// Chips, link cards, the board and the views that the new rules add.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAtollClient } from "./atoll";
import { createBoard } from "./board";
import { createChips } from "./chips";
import { createFakeServer, FAKE_NOW, ID } from "./fake-server";
import { waitText } from "./format";
import { connectionFrom } from "./host";
import { createScreens, unsupportedView } from "./screens";
import { createSession } from "./session";

const settle = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0)); });
const click = async (element: Element) => { fireEvent.click(element); await settle(); };
const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>("button", { name });
/** What the screen says, without the style sheets. */
const text = () => {
  const copy = document.body.cloneNode(true) as Element;
  for (const style of copy.querySelectorAll("style")) style.remove();
  return copy.textContent!.replace(/\s+/g, " ");
};

const worlds: { violations: string[] }[] = [];
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  globalThis.localStorage?.clear?.();
  for (const world of worlds.splice(0)) expect(world.violations).toEqual([]);
});

function setup(options: { code?: "saved" | "missing" } = {}) {
  let time = FAKE_NOW;
  const server = createFakeServer(React, { ...options, now: () => time });
  const client = createAtollClient({ request: server.host.request, now: () => time });
  const connection = connectionFrom(React, server.host)!;
  const session = createSession({ client, connection, now: () => time });
  const screens = createScreens(React, { session, client, connection, now: () => time });
  const chips = createChips(React, { session, DisconnectedLinkCard: screens.DisconnectedLinkCard, now: () => time });
  const Board = createBoard(React, { session, chips });
  worlds.push(server.control);
  const page = <screens.AtollPage board={(open) => <Board open={open} />} />;
  return { ...server, session, screens, chips, Board, page, later: (ms: number) => { time += ms; } };
}
type World = ReturnType<typeof setup>;

const opener = { open: () => false, canOpen: () => false };
const link = (org: string, project: string, number: number) => `https://atollhq.com/${org}/projects/${project}/issues/${number}`;

async function show(element: React.ReactElement) {
  const view = render(element);
  await settle();
  return view;
}
async function connectedWorld() {
  const world = setup();
  await act(() => world.session.check());
  return world;
}
async function board(world?: World) {
  const w = world ?? await connectedWorld();
  await show(w.page);
  await click(screen.getByRole("tab", { name: "Board" }));
  return w;
}

describe("chips", () => {
  it("match known prefixes only, and nothing while not connected", async () => {
    const world = setup({ code: "missing" });
    await act(() => world.session.check());
    expect(world.chips.matchKeys({ text: "EX-207 ATOLL-42" })).toEqual([]);
    world.control.code = "saved";
    await act(() => world.session.entryResult("saved"));
    expect(world.chips.matchKeys({ text: "EX-207 AB-1 ATOLL-42" })).toEqual([{ start: 0, end: 6 }, { start: 12, end: 20 }]);
  });

  it("show the status, and only the plain key after a disconnect", async () => {
    const world = await connectedWorld();
    await show(<><world.chips.IssueChip text="EX-207" {...opener} />, <world.chips.IssueChip text="ATOLL-207" {...opener} /></>);
    expect(text()).toBe("EX-207In progress, ATOLL-207In progress");
    expect(screen.getAllByRole("link")[0].getAttribute("title")).toBe("Write the text for the start page\nIn progress · Robin Vale");
    await act(() => world.session.disconnect());
    expect(text()).toBe("EX-207, ATOLL-207");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("open the panel when Buzz can, and the browser otherwise", async () => {
    const world = await connectedWorld();
    const open = vi.fn(() => true);
    await show(<world.chips.IssueChip text="EX-207" open={open} canOpen={() => true} />);
    const chip = screen.getByRole("link");
    expect(chip.getAttribute("target")).toBe("_blank");
    expect(fireEvent.click(chip)).toBe(false);
    expect(open).toHaveBeenCalledWith(link("example", "website", 207));
  });

  it("say when there is no task, and do not link a foreign address", async () => {
    const world = await connectedWorld();
    world.control.task(207).url = "javascript:alert(1)";
    await show(<><world.chips.IssueChip text="EX-999" {...opener} /><world.chips.IssueChip text="EX-207" {...opener} /></>);
    expect(screen.getByTitle("No Atoll task with this key").textContent).toBe("EX-999");
    // Without an address the anchor is no link.
    expect(document.querySelector("a")!.getAttribute("href")).toBeNull();
  });
});

describe("link cards", () => {
  it("show a task of the person's own workspace", async () => {
    const world = await connectedWorld();
    await show(<world.chips.LinkCard url={link("example", "website", 207)} />);
    expect(text()).toBe("EX-207· WebsiteIn progressWrite the text for the start pageRobin ValeHighDue 2026-12-26");
    // Buzz puts the card inside its own link.
    expect(document.querySelector("a")).toBeNull();
  });

  it("stay a plain link for another workspace, without any request", async () => {
    const world = await connectedWorld();
    const calls = world.control.calls.length;
    const url = link("second", "website", 207);
    expect(world.chips.matchesLink(url)).toBe(false);
    await show(<world.chips.LinkCard url={url} />);
    expect(text()).toBe(url);
    expect(world.control.calls.length).toBe(calls);
  });

  it("do not show a task of another project with the same number", async () => {
    const world = await connectedWorld();
    await show(<world.chips.LinkCard url={link("example", "newsletter", 207)} />);
    expect(text()).toBe("Atoll task #207 was not found.");
  });

  it("ask a person who is not connected to connect, without opening the link too", async () => {
    const world = setup({ code: "missing" });
    await act(() => world.session.check());
    const outer = vi.fn();
    await show(<a href="#x" onClick={outer}><world.chips.LinkCard url={link("example", "website", 207)} /></a>);
    expect(text()).toBe("Connect Atoll to see this task here.Connect");
    await click(button("Connect"));
    expect(world.control.openedSettings).toBe(1);
    expect(outer).not.toHaveBeenCalled();
    expect(world.chips.matchesPanel(link("example", "website", 207))).toBe(false);
    expect(world.control.calls).toEqual([]);
  });

  it("drop the task of a person whose code was replaced by one of another workspace", async () => {
    const world = await connectedWorld();
    await show(<world.chips.LinkCard url={link("example", "website", 207)} />);
    world.control.person = "dana";
    await act(() => world.session.check());
    await settle();
    expect(text()).toBe(link("example", "website", 207));
  });
});

describe("the panel of a link", () => {
  it("shows the task, and nothing for another workspace", async () => {
    const world = await connectedWorld();
    await show(<world.screens.TaskView taskRef="website/207" org="example" />);
    expect(screen.getByRole("heading", { name: "Write the text for the start page" })).toBeTruthy();
    cleanup();
    const reads = world.control.callsOf("task").length;
    await show(<world.screens.TaskView taskRef="website/207" org="second" />);
    expect(text()).toContain("This task was not found.");
    expect(world.control.callsOf("task").length).toBe(reads);
  });
});

describe("the board", () => {
  it("shows the columns of the project, with Done on demand", async () => {
    const world = await board();
    expect(screen.getByLabelText<HTMLSelectElement>("Project").value).toBe(ID.website);
    expect(text()).toContain("To do1");
    expect(text()).toContain("In progress2");
    expect(text()).not.toContain("Done0");
    expect(screen.getByRole("link", { name: "Open in Atoll ↗" }).getAttribute("href")).toBe("https://atollhq.com/example/projects/website");
    await click(screen.getByRole("checkbox", { name: "Show Done" }));
    expect(text()).toContain("Done0");
    expect(world.control.callsOf("board").at(-1)?.query.get("closed")).toBe("true");
  });

  it("opens a task on the page, with a way back to the same filter", async () => {
    await board();
    fireEvent.change(screen.getByLabelText("Filter this board"), { target: { value: "start page" } });
    expect(text()).not.toContain("Check the contact form");
    await click(button(/EX-207/));
    expect(screen.getByRole("heading", { name: "Write the text for the start page" })).toBeTruthy();
    await click(button("‹ Back"));
    expect(screen.getByLabelText<HTMLInputElement>("Filter this board").value).toBe("start page");
    expect(screen.getByRole("tab", { name: "Board" }).getAttribute("aria-selected")).toBe("true");
  });

  it("remembers the project by its id", async () => {
    await board();
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: ID.newsletter } });
    await settle();
    expect(text()).toContain("Choose three photos");
    cleanup();
    await board();
    expect(screen.getByLabelText<HTMLSelectElement>("Project").value).toBe(ID.newsletter);
  });

  it("gives a status without a column its own, and says when it shows only the newest", async () => {
    const world = await connectedWorld();
    const [first] = world.control.tasks;
    for (let i = 0; i < 510; i++) world.control.tasks.push({ ...first, id: `00000000-0000-4000-9000-${String(i).padStart(12, "0")}`, assignees: [] });
    world.control.task(207).status = "waiting";
    await board(world);
    expect(text()).toContain("waiting1");
    expect(text()).toContain("Shows the newest 500 of 515 tasks.");
  });

  it("searches all tasks after a pause, and opens a result", async () => {
    await board();
    const search = screen.getByLabelText<HTMLInputElement>("Search all Atoll tasks");
    expect(search.maxLength).toBe(200);
    fireEvent.change(search, { target: { value: "photos" } });
    await act(() => new Promise((resolve) => setTimeout(resolve, 350)));
    await settle();
    expect(text()).toContain("1 results");
    await click(button(/EX-211/));
    expect(screen.getByRole("heading", { name: "Choose three photos for the January issue" })).toBeTruthy();
  });

  it("refreshes each minute only while it is on screen, and with the header button", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const world = await board();
    const count = () => world.control.callsOf("board").length;
    const first = count();
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await settle();
    expect(count()).toBe(first);
    visibility.mockReturnValue("visible");
    await act(async () => { vi.advanceTimersByTime(60_000); });
    await settle();
    expect(count()).toBe(first + 1);
    await click(button("Refresh"));
    expect(count()).toBe(first + 2);
    visibility.mockRestore();
  });

  it("shows markup from Atoll as text, and no address in a colour", async () => {
    const world = await connectedWorld();
    world.control.task(207).title = '<img src=x onerror="alert(1)">';
    world.control.statuses[1].color = "url(https://example.com/x.png)";
    await board(world);
    await show(<world.chips.IssueChip text="EX-207" {...opener} />);
    expect(text()).toContain('<img src=x onerror="alert(1)">');
    expect(document.querySelector("img")).toBeNull();
    expect(document.body.innerHTML).not.toContain("url(");
  });

  it("holds nothing of an earlier person in the page", async () => {
    const world = await board();
    fireEvent.change(screen.getByLabelText("Filter this board"), { target: { value: "start" } });
    await show(<><world.chips.IssueChip text="EX-207" {...opener} /><world.chips.LinkCard url={link("example", "website", 207)} /></>);
    expect(text()).toContain("Write the text for the start page");
    world.control.person = "dana";
    await act(() => world.session.reload());
    await settle();
    expect(text()).not.toContain("Write the text");
    expect(text()).not.toContain("Robin Vale");
    expect(text()).not.toContain("Kim Sand");
    for (const element of document.querySelectorAll("[title]")) expect(element.getAttribute("title")).not.toMatch(/Write the text|Robin/);
    // The same number in the new workspace is another task.
    await click(screen.getByRole("tab", { name: "Board" }));
    expect(text()).toContain("Order new business cards");
  });
});

describe("the saved project", () => {
  const KEY = "com.vmgdigital.atoll.boardProjectId";
  const saved = () => globalThis.localStorage.getItem(KEY);
  const of = (member: string) => `${member}/${ID.example}/${ID.newsletter}`;
  const own = of(ID.robin);

  /** Connected, with a chosen project and no board on screen. */
  async function chosen() {
    globalThis.localStorage.setItem(KEY, own);
    const world = await connectedWorld();
    await act(() => world.session.openTask(ID.task207));
    expect(saved()).toBe(own);
    return world;
  }

  it("is stored with the person, and used again after a restart", async () => {
    await board();
    fireEvent.change(screen.getByLabelText("Project"), { target: { value: ID.newsletter } });
    await settle();
    expect(saved()).toBe(own);
    cleanup();
    await board();
    expect(screen.getByLabelText<HTMLSelectElement>("Project").value).toBe(ID.newsletter);
    expect(saved()).toBe(own);
  });

  it.each([
    ["another person", of(ID.kim)],
    ["another workspace", `${ID.robin}/${ID.second}/${ID.newsletter}`],
    ["the old form", ID.newsletter],
  ])("is removed and not used when it is of %s", async (_name, value) => {
    globalThis.localStorage.setItem(KEY, value);
    await board();
    expect(screen.getByLabelText<HTMLSelectElement>("Project").value).toBe(ID.website);
    expect(saved()).toBeNull();
  });

  it.each([
    ["disconnect", (w: World) => w.session.disconnect()],
    ["access removed", (w: World) => { w.control.ended = true; return w.session.reload(); }],
    ["no code", (w: World) => { w.control.code = "missing"; return w.session.check(); }],
    ["a code without read", (w: World) => { w.control.actions = []; return w.session.check(); }],
    ["another person's code", (w: World) => { w.control.person = "kim"; return w.session.check(); }],
    ["a write refused for another person, then offline", (w: World) => {
      w.control.person = "kim";
      w.control.fail("me", "offline");
      return w.session.changeTask(ID.task207, { priority: 0 });
    }],
    ["another person's code, then offline", (w: World) => {
      w.control.person = "kim";
      const release = w.control.hold("me");
      const checked = w.session.check();
      return settle().then(() => { w.control.fail("me", "offline"); release(); return checked; });
    }],
  ] as const)("is removed on %s, without a board on screen", async (_name, leave) => {
    const world = await chosen();
    await act(async () => { await leave(world); });
    await settle();
    expect(saved()).toBeNull();
  });

  it.each([
    ["offline", (w: World) => { w.control.fail("me", "offline"); return w.session.check(); }],
    ["Buzz access switched off", (w: World) => { w.control.off = true; return w.session.reload(); }],
    ["a stop of the plugin", async (w: World) => w.session.dispose()],
  ] as const)("stays on %s", async (_name, run) => {
    const world = await chosen();
    await act(async () => { await run(world); });
    await settle();
    expect(saved()).toBe(own);
  });

  it("stays when Buzz cannot say at the start whether there is a code", async () => {
    globalThis.localStorage.setItem(KEY, own);
    const world = setup();
    world.control.statusFails = true;
    await act(() => world.session.check());
    expect(saved()).toBe(own);
  });
});

describe("null names", () => {
  it("shows others as Someone and the person as their Atoll account", async () => {
    const world = setup();
    for (const member of world.control.members) member.name = null;
    world.control.task(207).comments[0].author = null;
    world.control.decision(ID.d214).askedBy = { name: null, type: "agent" };
    await show(<world.screens.TaskView taskRef={ID.task207} />);
    expect(text()).toContain("Changes save at once, as your Atoll account via Buzz.");
    expect(text()).toContain("Someone · 22 Dec");
    expect(button("Remove Someone")).toBeTruthy();
    cleanup();
    await show(<world.screens.DecisionView id={ID.d214} />);
    expect(text()).toContain("Asked by Someone (agent)");
    expect(text()).toContain("Atoll saves the answer as your Atoll account, via Buzz.");
    cleanup();
    await show(<world.screens.SettingsView />);
    expect(text()).toContain("Connected as your Atoll account");
  });
});

const whole = () => new Promise((resolve) => setTimeout(resolve, 1_100));
const inAtoll = () => screen.getAllByRole("link", { name: "Open in Atoll ↗" });
const priority = async (value: string) => {
  fireEvent.change(screen.getByLabelText("Priority"), { target: { value } });
  await settle();
};
async function task(world: World = setup()) {
  await show(<world.screens.TaskView taskRef={ID.task207} />);
  return world;
}
async function ask(world: World = setup(), onBack?: () => void) {
  await show(<world.screens.DecisionView id={ID.d214} onBack={onBack} />);
  return world;
}
async function sendWeekly() {
  await click(screen.getByRole("radio", { name: /Each Monday/ }));
  await click(button("Send answer"));
}

describe("the wait in words", () => {
  it.each([
    [1, "in 1 second"], [1_000, "in 1 second"], [1_001, "in 2 seconds"], [20_000, "in 20 seconds"],
    [90_000, "in 90 seconds"], [91_000, "in 2 minutes"], [180_000, "in 3 minutes"],
  ])("%i ms", (ms, words) => expect(waitText(ms)).toBe(words));
});

describe("connection messages", () => {
  const off = "Buzz is not available yet. Atoll does not accept connections from Buzz now.";

  it("feature off: page, settings and panel, with no task data", async () => {
    const world = setup();
    world.control.off = true;
    await show(world.page);
    expect(text()).toBe(`Atoll${off}Try again`);
    cleanup();
    await task(world);
    expect(text()).toBe(`Atoll${off}Try again`);
    cleanup();
    await show(<world.screens.SettingsView />);
    expect(text()).toContain(off);
    expect(button("Disconnect")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Manage codes in Atoll ↗" }).getAttribute("href")).toBe("https://atollhq.com/buzz/connect?view=codes");
    world.control.off = false;
    await click(button("Try again"));
    expect(text()).toContain("Connected as Robin Vale");
  });

  it("older Buzz: the message and nothing to press", async () => {
    const View = unsupportedView(React);
    await show(<View />);
    expect(text()).toBe("AtollAtoll needs Buzz 1.0.21 or newer, on a computer. Update Buzz, then open this page again.");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("too many reads: the list stays, the seconds count down and are not announced", async () => {
    const world = await connectedWorld();
    await show(world.page);
    world.control.fail("me", "limited", { retryAfter: "20" });
    await click(button("Refresh"));
    expect(text()).toContain("Atoll gets too many requests from you. This list is from 10:42. Try again in 20 seconds.");
    expect(text()).toContain("How often should the summary email go out?");
    expect(text()).not.toContain("Atoll does not answer.");
    expect(button("Try again").disabled).toBe(true);
    const seconds = screen.getByText("in 20 seconds");
    expect(seconds.getAttribute("aria-live")).toBe("off");
    expect(seconds.closest('[role="status"], [aria-live="polite"]')).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Atoll gets too many requests from you.");
    world.later(19_000);
    await act(whole);
    expect(text()).toContain("Try again in 1 second.");
    expect(button("Try again").disabled).toBe(true);
    world.later(1_000);
    await act(whole);
    expect(text()).not.toContain("Try again in");
    expect(button("Try again").disabled).toBe(false);
    await click(button("Try again"));
    expect(text()).not.toContain("too many requests");
  });

  it("too many reads before anything was read: no list time, long waits in minutes", async () => {
    const world = setup();
    world.control.fail("me", "limited", { retryAfter: "180" });
    await show(world.page);
    expect(text()).toBe("AtollAtoll gets too many requests from you. Try again in 3 minutes.Try again");
  });

  it("a later failure without a wait is offline again", async () => {
    const world = await connectedWorld();
    await show(world.page);
    world.control.fail("me", "limited", { retryAfter: "20" });
    await click(button("Refresh"));
    world.later(20_000);
    world.control.fail("me", "offline");
    await act(() => world.session.reload());
    await settle();
    expect(text()).toContain("Atoll does not answer.");
    expect(text()).not.toContain("too many requests");
  });

  it("no read action: connect again, with its own words", async () => {
    const world = setup();
    world.control.actions = ["edit_tasks"];
    await show(world.page);
    expect(screen.getByRole("heading", { name: "Connect Atoll again" })).toBeTruthy();
    expect(text()).toBe(
      "Connect Atoll againThis access code does not let Buzz read your decisions and tasks. Create a new code.Enter new codeCreate code in Atoll ↗",
    );
    expect(screen.getByRole("link", { name: "Create code in Atoll ↗" }).getAttribute("href")).toBe("https://atollhq.com/buzz/connect");
  });
});

describe("a change that is not saved", () => {
  const cannot = "Your access code cannot change tasks. Create a new code in Atoll ↗";
  const createCode = () => screen.getByRole("link", { name: "Create a new code in Atoll ↗" }).getAttribute("href");

  it("a code without edit_tasks: the fields are text", async () => {
    const world = setup();
    world.control.actions = ["read"];
    await task(world);
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(text()).toContain(cannot);
    expect(createCode()).toBe("https://atollhq.com/buzz/connect");
  });

  it("does not blame the code for a task the person may not edit", async () => {
    const world = setup();
    world.control.task(207).canEdit = false;
    await task(world);
    expect(text()).not.toContain("Your access code");
  });

  it("no_action on save: the fields turn into text, also when /me has not said so", async () => {
    const world = await task();
    world.control.fail("updateTask", "no_action");
    await priority("0");
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(text()).toContain(cannot);
    expect(text()).toContain("Not saved.");
    await click(button("Refresh"));
    expect(screen.getByLabelText("Priority")).toBeTruthy();
    expect(text()).not.toContain("Your access code");
  });

  it.each([
    ["sub_issues", "Not saved. This task has open subtasks. Finish them in Atoll first."],
    ["refused", "Not saved. Atoll does not allow this change."],
    ["rejected", "Not saved. Atoll does not allow this change."],
  ] as const)("%s: the rule and the way to Atoll, with no retry", async (failure, words) => {
    const world = await task();
    world.control.fail("updateTask", failure);
    await priority("0");
    expect(text()).toContain(words);
    expect(text()).not.toContain("✓ Saved");
    expect(inAtoll().map((a) => [a.className, a.getAttribute("href")])).toEqual([
      ["lnk", "https://atollhq.com/example/projects/website/issues/207"],
      ["btn sm", "https://atollhq.com/example/projects/website/issues/207"],
    ]);
    expect(screen.queryByRole("button", { name: /^Try/ })).toBeNull();
  });

  it("too many changes: the same change again after the wait", async () => {
    const world = await task();
    world.control.fail("updateTask", "limited", { retryAfter: "2" });
    await priority("0");
    expect(text()).toContain("Not saved. Too many changes in a short time. Try again in 2 seconds.");
    expect(screen.getByText("in 2 seconds").getAttribute("aria-live")).toBe("off");
    expect(button("Try Urgent again").disabled).toBe(true);
    world.later(2_000);
    await act(() => new Promise((resolve) => setTimeout(resolve, 2_200)));
    expect(text()).toContain("Not saved. Too many changes in a short time.");
    expect(text()).not.toContain("Try again in");
    await click(button("Try Urgent again"));
    expect(text()).toContain("✓ Saved");
    const [first, second] = world.control.bodies("updateTask");
    expect(second).toEqual(first);
  });

  it("overtaken: says what the field is now, and a new try is a new request", async () => {
    const world = setup();
    world.control.task(207).subIssues = { total: 0, done: 0 };
    await task(world);
    world.control.fail("updateTask", "unknown");
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "done" } });
    await settle();
    world.control.task(207).status = "review";
    await click(button("Check again"));
    expect(text()).toContain("We do not know if your change was saved. The status is now Review.");
    expect(screen.queryByRole("button", { name: "Check again" })).toBeNull();
    expect(screen.getByLabelText<HTMLSelectElement>("Status")).toMatchObject({ value: "review", disabled: false });
    await click(button("Try Done again"));
    expect(text()).toContain("✓ Saved");
    const [first, second] = world.control.bodies("updateTask");
    expect(second.changes).toEqual(first.changes);
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
  });

  type Change = (world: World) => Promise<unknown>;
  it.each<[string, Change, (world: World) => void, string]>([
    ["priority", (w) => w.session.changeTask(ID.task207, { priority: 0 }), (w) => { w.control.task(207).priority = 3; }, "The priority is now Low."],
    ["no priority", (w) => w.session.changeTask(ID.task207, { priority: 0 }), (w) => { w.control.task(207).priority = null; }, "There is now no priority."],
    ["date", (w) => w.session.changeTask(ID.task207, { dueDate: "2027-01-02" }), (w) => { w.control.task(207).dueDate = "2027-01-05"; }, "The date is now 5 Jan."],
    ["no date", (w) => w.session.changeTask(ID.task207, { dueDate: "2027-01-02" }), (w) => { w.control.task(207).dueDate = null; }, "There is now no due date."],
    ["assignees", (w) => w.session.changeTask(ID.task207, { assigneeIds: [] }), (w) => { w.control.task(207).assignees = [ID.kim]; }, "The assignees are now Kim Sand."],
  ])("overtaken %s", async (_name, change, meanwhile, words) => {
    const world = await task();
    world.control.fail("updateTask", "unknown");
    await act(async () => { await change(world); });
    meanwhile(world);
    await click(button("Check again"));
    expect(text()).toContain(`We do not know if your change was saved. ${words}`);
  });
});

describe("a question", () => {
  const closed = "This question is closed. It does not need an answer any more.";

  it.each(["closed", "cancelled"] as const)("%s in Atoll: says so, with the way back", async (status) => {
    const world = setup();
    world.control.decision(ID.d214).status = status;
    const back = vi.fn();
    await ask(world, back);
    expect(text()).toContain(closed);
    expect(text()).not.toContain("Your answer was not sent.");
    expect(text()).not.toContain("The email lists finished tasks");
    expect(screen.queryByRole("radio")).toBeNull();
    expect(inAtoll()).toHaveLength(1);
    await click(button("Back to My decisions"));
    expect(back).toHaveBeenCalled();
  });

  it("closed while the person answered: not sent, and closed", async () => {
    const world = await ask(setup(), () => {});
    world.control.decision(ID.d214).status = "closed";
    await sendWeekly();
    expect(text()).toContain(`Your answer was not sent. ${closed}`);
    expect(button("Back to My decisions")).toBeTruthy();
  });

  it("a code without answer_asks says so beside Open in Atoll", async () => {
    const world = setup();
    world.control.actions = ["read"];
    await ask(world);
    expect(text()).toContain("Open in Atoll ↗Your access code cannot answer questions.");
    cleanup();
    await show(<world.screens.DecisionView id={ID.d198} />);
    expect(text()).not.toContain("cannot answer questions");
  });

  it("no_action on an answer says why there is no form", async () => {
    const world = await ask();
    world.control.fail("answer", "no_action");
    await sendWeekly();
    expect(text()).toContain("Your answer was not sent.");
    expect(text()).toContain("Your access code cannot answer questions.");
  });

  it("rejected: the answer stays", async () => {
    const world = await ask();
    world.control.fail("answer", "rejected");
    await sendWeekly();
    expect(text()).toContain("Your answer was not sent. Atoll does not accept it. Make it shorter, and remove passwords or keys. Your answer is still here.");
    expect(screen.getByRole<HTMLInputElement>("radio", { name: /Each Monday/ }).checked).toBe(true);
    expect(button("Send answer").disabled).toBe(false);
  });

  it("limited: the answer stays and can go after the wait", async () => {
    const world = await ask();
    world.control.fail("answer", "limited", { retryAfter: "2" });
    await sendWeekly();
    expect(text()).toContain("Your answer was not sent. Too many changes in a short time. Try again in 2 seconds. Your answer is still here.");
    expect(screen.getByText("in 2 seconds").getAttribute("aria-live")).toBe("off");
    expect(screen.getByRole<HTMLInputElement>("radio", { name: /Each Monday/ }).checked).toBe(true);
    expect(button("Send answer").disabled).toBe(true);
    world.later(2_000);
    await act(() => new Promise((resolve) => setTimeout(resolve, 2_200)));
    expect(text()).toContain("Your answer was not sent. Too many changes in a short time. Your answer is still here.");
    await click(button("Send answer"));
    expect(text()).toContain("✓ Answer sent");
  });

  it.each(["bodyTruncated", "hasPreview"] as const)("%s: there is more in Atoll", async (flag) => {
    const world = setup();
    world.control.decision(ID.d214)[flag] = true;
    await ask(world);
    expect(text()).toContain("This question has more text or a preview in Atoll. Open in Atoll ↗");
    expect(inAtoll()).toHaveLength(2);
    expect(button("Send answer")).toBeTruthy();
  });

  it("shows the help below the question, and says which is optional", async () => {
    const world = setup();
    const help = "For example, a day when no email may go out.";
    world.control.decision(ID.d214).questions.push({
      id: "q2", type: "text", label: "Anything else?", help, required: false, comment: false, options: [], maxLength: null,
    });
    await ask(world);
    const [first, second] = screen.getAllByRole("group");
    expect(first.querySelector("legend")!.textContent).toBe("Choose one");
    expect([...second.children].map((c) => c.tagName)).toEqual(["LEGEND", "P", "TEXTAREA"]);
    expect(second.querySelector("legend")!.textContent).toBe("Anything else? (optional)");
    expect(document.getElementById(second.getAttribute("aria-describedby")!)!.textContent).toBe(help);
    expect(screen.getByRole("textbox", { name: "Anything else?" }).getAttribute("placeholder")).toBe("Your answer");
  });
});

describe("long values", () => {
  it("names two of too many assignees and links the rest", async () => {
    const world = setup();
    world.control.task(207).assignees = [ID.robin, ...Array.from({ length: 59 }, () => ID.kim)];
    await task(world);
    expect(text()).toContain("AssigneeRobin Vale, Kim Sand and 58 more. Change in Atoll ↗");
    expect(screen.getByRole("link", { name: "Change in Atoll ↗" }).getAttribute("href"))
      .toBe("https://atollhq.com/example/projects/website/issues/207");
  });

  it("says when a description or a comment is cut", async () => {
    const world = setup();
    await task(world);
    expect(text()).not.toContain("This text is longer in Atoll.");
    cleanup();
    const other = setup();
    other.control.task(207).descriptionTruncated = true;
    other.control.task(207).comments[1].bodyTruncated = true;
    await task(other);
    expect(text()).toContain("Use the words that customers use.This text is longer in Atoll.");
    expect(text()).toContain("Yes. I will keep it.This text is longer in Atoll.");
    expect(text().match(/This text is longer in Atoll\./g)).toHaveLength(2);
  });
});

describe("a code replaced in Buzz's settings", () => {
  const earlier = /Write the text|Robin Vale|Kim Sand|Example Studio|Check the contact form|summary email/;
  const comeBack = async () => {
    await act(async () => { window.dispatchEvent(new Event("focus")); });
    await settle();
  };

  async function everywhere() {
    const world = await connectedWorld();
    const stop = world.session.watch();
    await show(world.page);
    await click(screen.getByRole("tab", { name: "Board" }));
    await show(
      <>
        <world.chips.IssueChip text="EX-207" {...opener} />
        <world.chips.LinkCard url={link("example", "website", 207)} />
        <world.screens.TaskView taskRef="website/207" org="example" />
      </>,
    );
    return { world, stop };
  }

  it("leaves nothing of the first person once the window has the focus again", async () => {
    const { world, stop } = await everywhere();
    expect(document.body.innerHTML).toMatch(earlier);
    world.control.person = "dana";
    await comeBack();
    expect(document.body.innerHTML).not.toMatch(earlier);
    expect(text()).toContain("This task was not found.");
    await click(screen.getByRole("tab", { name: "Board" }));
    expect(text()).toContain("Order new business cards");
    expect(document.body.innerHTML).not.toMatch(earlier);
    stop();
  });

  it("is also noticed when the document is visible again", async () => {
    const { world, stop } = await everywhere();
    world.control.person = "dana";
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect(document.body.innerHTML).not.toMatch(earlier);
    stop();
  });

  it("asks each minute while visible, not right after /me answered, and not after the end", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    const world = await connectedWorld();
    world.session.watch();
    const asked = () => world.control.callsOf("me").length;
    const minute = async () => {
      await act(async () => { vi.advanceTimersByTime(60_000); });
      await settle();
    };
    const first = asked();
    world.later(29_000);
    await minute();
    expect(asked()).toBe(first);
    world.later(1_000);
    await minute();
    expect(asked()).toBe(first + 1);
    world.later(60_000);
    visibility.mockReturnValue("hidden");
    await minute();
    await comeBack();
    expect(asked()).toBe(first + 1);
    visibility.mockReturnValue("visible");
    world.session.dispose();
    await minute();
    await comeBack();
    expect(asked()).toBe(first + 1);
    visibility.mockRestore();
  });

  it.each(["offline", "unknown", "server", "busy", "limited"] as const)("an automatic check that fails (%s) changes nothing", async (failure) => {
    const world = await connectedWorld();
    world.session.watch();
    await task(world);
    world.control.fail("me", failure);
    await comeBack();
    expect(world.session.snapshot().phase).toBe("connected");
    expect(text()).not.toContain("Atoll does not answer.");
    expect(text()).not.toContain("too many requests");
    expect(screen.getByLabelText<HTMLSelectElement>("Priority").disabled).toBe(false);
    world.session.dispose();
  });

  it("does not disable the controls while it runs", async () => {
    const world = await connectedWorld();
    world.session.watch();
    await task(world);
    const release = world.control.hold("me");
    await comeBack();
    expect(world.session.snapshot().verifying).toBe(false);
    expect(screen.getByLabelText<HTMLSelectElement>("Priority").disabled).toBe(false);
    release();
    await settle();
    world.session.dispose();
  });

  it.each([["robin", 1], ["dana", 0]] as const)("a change waits for the running check (%s)", async (person, sent) => {
    const world = await connectedWorld();
    world.session.watch();
    await task(world);
    world.control.person = person;
    const release = world.control.hold("me");
    await comeBack();
    await priority("0");
    expect(world.control.callsOf("updateTask")).toHaveLength(0);
    expect(text()).toContain("Saving…");
    release();
    await settle();
    expect(world.control.callsOf("updateTask")).toHaveLength(sent);
    world.session.dispose();
  });

  it.each([["robin", 1], ["dana", 0]] as const)("an answer waits for the running check (%s)", async (person, sent) => {
    const world = await connectedWorld();
    world.session.watch();
    await ask(world);
    await click(screen.getByRole("radio", { name: /Each Monday/ }));
    world.control.person = person;
    const release = world.control.hold("me");
    await comeBack();
    await click(button(/Send answer|Sending/));
    expect(world.control.callsOf("answer")).toHaveLength(0);
    release();
    await settle();
    expect(world.control.callsOf("answer")).toHaveLength(sent);
    world.session.dispose();
  });
});

describe("a held back lookup", () => {
  const wait = () => act(() => new Promise((resolve) => setTimeout(resolve, 1_200)));
  const lookups = (world: World) => world.control.callsOf("task").length;

  async function held(route: "task" | "me", times = 1) {
    const world = await connectedWorld();
    world.control.fail(route, "limited", { retryAfter: "1", times });
    await show(<world.chips.IssueChip text="EX-207" {...opener} />);
    expect(text()).toBe("EX-207");
    return world;
  }

  it.each(["task", "me"] as const)("tries again by itself after its time (429 on %s)", async (route) => {
    const world = await held(route);
    world.later(1_000);
    await wait();
    await settle();
    expect(text()).toBe("EX-207In progress");
  });

  it("tries only once", async () => {
    const world = await held("task", 5);
    world.later(1_000);
    await wait();
    world.later(1_000);
    await wait();
    expect(lookups(world)).toBe(2);
    expect(text()).toBe("EX-207");
  });

  it("tries only once also with the same key twice", async () => {
    const world = await connectedWorld();
    world.control.fail("task", "limited", { retryAfter: "1", times: 5 });
    await show(<><world.chips.IssueChip text="EX-207" {...opener} /><world.chips.IssueChip text="EX-207" {...opener} /></>);
    world.later(1_000);
    await wait();
    world.later(1_000);
    await wait();
    expect(lookups(world)).toBe(2);
  });

  it("waits until the document is visible", async () => {
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const world = await held("task");
    world.later(1_000);
    await wait();
    expect(lookups(world)).toBe(1);
    visibility.mockReturnValue("visible");
    await act(async () => { document.dispatchEvent(new Event("visibilitychange")); });
    await settle();
    expect(lookups(world)).toBe(2);
    expect(text()).toBe("EX-207In progress");
    visibility.mockRestore();
  });

  it("stops when the chip leaves the screen", async () => {
    const world = await held("task");
    cleanup();
    world.later(1_000);
    await wait();
    expect(lookups(world)).toBe(1);
  });

  it("also for a link card", async () => {
    const world = await connectedWorld();
    world.control.fail("task", "limited", { retryAfter: "1" });
    await show(<world.chips.LinkCard url={link("example", "website", 207)} />);
    world.later(1_000);
    await wait();
    await settle();
    expect(text()).toContain("Write the text for the start page");
  });
});

describe("other views", () => {
  it("a task without a project or with too many assignees shows text", async () => {
    const world = setup();
    world.control.task(207).projectId = null;
    await show(<world.screens.TaskView taskRef={ID.task207} />);
    expect(screen.queryByLabelText("Status")).toBeNull();
    expect(screen.queryByLabelText("Add assignee")).toBeNull();
    expect(screen.getByLabelText("Priority")).toBeTruthy();
    cleanup();
    world.control.task(207).projectId = ID.website;
    world.control.task(207).assignees = Array.from({ length: 51 }, () => ID.kim);
    await show(<world.screens.TaskView taskRef={ID.task207} />);
    expect(screen.getByLabelText("Status")).toBeTruthy();
    expect(screen.queryByLabelText("Add assignee")).toBeNull();
  });

  it.each([
    ["approval", ID.d198, "You can approve only in Atoll."],
    ["a closed ask", ID.d214, ""],
  ])("%s opened directly has only Open in Atoll", async (name, id, hint) => {
    const world = setup();
    if (name === "a closed ask") world.control.decision(ID.d214).status = "closed";
    await show(<world.screens.DecisionView id={id} />);
    expect(screen.getAllByRole("link", { name: "Open in Atoll ↗" })).toHaveLength(1);
    expect(screen.queryByRole("radio")).toBeNull();
    expect(text()).toContain(hint);
    expect(text()).not.toContain("Your answer was not sent.");
  });

  it("an ask answered before it was opened says who", async () => {
    const world = setup();
    const ask = world.control.decision(ID.d214);
    ask.status = "answered";
    ask.answer = { answeredBy: { name: "Kim Sand", type: "human" }, answeredAt: new Date(2026, 11, 29, 9, 5).toISOString(), answers: {}, comment: null };
    await show(<world.screens.DecisionView id={ID.d214} />);
    expect(text()).toContain("Kim Sand answered this question at 09:05.");
    expect(screen.queryByRole("radio")).toBeNull();
  });
});
