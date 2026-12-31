// @vitest-environment jsdom
// apply(ctx) with a fake Buzz: what is registered, what is requested and what is removed.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apply, inject } from "./index";
import { createFakeServer } from "./me/fake-server";

const settle = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0)); });
const stored = new Map<string, string>();

beforeEach(() => {
  stored.clear();
  vi.stubGlobal("localStorage", {
    getItem: vi.fn((key: string) => stored.get(key) ?? null),
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function fakeContext(change: (host: any) => any = (host) => host) {
  const server = createFakeServer(React);
  const registered: Record<string, any[]> = { inline: [], link: [], panel: [], card: [], page: [] };
  const stops: (() => void)[] = [];
  const ctx = {
    react: React,
    host: change(server.host),
    conversation: { registerInline: (v: unknown) => registered.inline.push(v), registerLink: (v: unknown) => registered.link.push(v) },
    // A child scope: what it registered goes when it is disposed. Buzz refuses an id twice.
    inject: (deps: string[], callback: (scope: unknown) => void) => {
      expect(deps).toEqual(["conversation"]);
      const own: unknown[] = [];
      callback({
        conversation: {
          registerInline: (v: any) => {
            expect(registered.inline.map((other) => other.id)).not.toContain(v.id);
            own.push(v);
            registered.inline.push(v);
          },
        },
      });
      return { dispose: async () => { for (const v of own) registered.inline.splice(registered.inline.indexOf(v), 1); } };
    },
    panels: { register: (v: unknown) => registered.panel.push(v) },
    settingsCards: { register: (v: unknown) => registered.card.push(v) },
    pages: { register: (v: unknown) => registered.page.push(v) },
    effect: (start: () => () => void) => void stops.push(start()),
  };
  return { ...server, ctx: ctx as any, registered, stop: () => stops.forEach((stop) => stop()) };
}

describe("apply", () => {
  it("injects what it uses", () => {
    expect(inject).toEqual(["react", "pages", "conversation", "settingsCards", "host", "panels"]);
  });

  it("removes what earlier versions stored, and never reads it", async () => {
    stored.set("com.vmgdigital.atoll.proxyToken", "invented-old-token");
    stored.set("com.vmgdigital.atoll.lastProject", "website");
    const world = fakeContext();
    apply(world.ctx);
    await settle();
    expect([...stored.keys()]).toEqual([]);
    // The one value of this version that is read is the project of the Board tab.
    const read = vi.mocked(localStorage.getItem).mock.calls.map(([key]) => key);
    expect(read.filter((key) => key !== "com.vmgdigital.atoll.boardProjectId")).toEqual([]);
  });

  it("registers the same surfaces, and every request uses the slot", async () => {
    const world = fakeContext();
    apply(world.ctx);
    await settle();
    const ids = Object.fromEntries(Object.entries(world.registered).map(([kind, list]) => [kind, list.map((v) => v.id)]));
    expect(ids).toEqual({
      inline: ["atoll-issue-key"], link: ["atoll-issue-link"], panel: ["atoll-task"], card: ["atoll"], page: ["board"],
    });
    expect(world.control.calls.map((c) => c.route)).toContain("me");
    // The fake refuses a request without the slot, or one that Buzz would refuse.
    expect(world.control.violations).toEqual([]);

    const [inline] = world.registered.inline;
    expect(inline.matches({ text: "See EX-207 and UTF-8" })).toEqual([{ start: 4, end: 10 }]);
    const [link] = world.registered.link;
    const [panel] = world.registered.panel;
    const own = "https://atollhq.com/example/projects/website/issues/207";
    const other = "https://atollhq.com/second/projects/website/issues/207";
    expect([link.matches(own), link.matches(other), panel.matches(own), panel.matches(other)]).toEqual([true, false, true, false]);

    const Page = world.registered.page[0].component;
    render(<Page />);
    await settle();
    expect(screen.getByRole("tab", { name: "My decisions 3" })).toBeTruthy();
    const Panel = panel.component;
    cleanup();
    render(<Panel target={own} />);
    await settle();
    expect(screen.getByRole("heading", { name: "Write the text for the start page" })).toBeTruthy();
    // A link names the task by its number.
    expect(world.control.callsOf("task").at(-1)?.ref).toBe("207");
    expect(world.control.violations).toEqual([]);
  });

  it("sends nothing more when the plugin stops", async () => {
    const world = fakeContext();
    apply(world.ctx);
    await settle();
    const [inline] = world.registered.inline;
    world.stop();
    await settle();
    const calls = world.control.calls.length;
    const Page = world.registered.page[0].component;
    render(<Page />);
    await settle();
    expect(world.control.calls.length).toBe(calls);
    expect(inline.matches({ text: "EX-207" })).toEqual([]);
    expect(world.registered.inline).toEqual([]);
  });

  it("has the key renderer only while keys can be matched, and anew when they change", async () => {
    const world = fakeContext();
    world.control.code = "missing";
    apply(world.ctx);
    await settle();
    // Buzz draws messages again when a renderer comes or goes.
    expect(world.registered.inline).toEqual([]);
    const Card = world.registered.card[0].component;
    render(<Card />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Enter code" }));
    await settle();
    const [first] = world.registered.inline;
    expect(first.matches({ text: "EX-207 AB-1" })).toEqual([{ start: 0, end: 6 }]);

    // The same keys: the same renderer. A new prefix: a new one, so that messages are read again.
    cleanup();
    const Page = world.registered.page[0].component;
    render(<Page />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await settle();
    expect(world.registered.inline).toEqual([first]);
    world.control.projects[1].keyPrefix = "AB";
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await settle();
    const [second] = world.registered.inline;
    expect(second).not.toBe(first);
    expect(second.matches({ text: "EX-207 AB-1" })).toHaveLength(2);

    cleanup();
    render(<Card />);
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await settle();
    expect(world.registered.inline).toEqual([]);
    world.stop();
  });

  it("checks whose code it is when the window gets the focus, until it stops", async () => {
    const world = fakeContext();
    apply(world.ctx);
    await settle();
    const asked = () => world.control.callsOf("me").length;
    const [first] = world.registered.inline;
    world.control.person = "dana";
    const before = asked();
    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(asked()).toBeGreaterThan(before);
    expect(world.registered.inline).toHaveLength(1);
    expect(world.registered.inline[0]).not.toBe(first);
    world.stop();
    const after = asked();
    window.dispatchEvent(new Event("focus"));
    await settle();
    expect(asked()).toBe(after);
  });

  it.each([
    ["no secrets", (host: any) => ({ request: host.request })],
    ["no entry button", (host: any) => ({ request: host.request, secrets: { status: host.secrets.status, openSettings: host.secrets.openSettings } })],
    ["no clear", (host: any) => ({ request: host.request, secrets: { ...host.secrets, clear: undefined } })],
    ["outside the desktop app", (host: any) => ({
      request: host.request,
      secrets: { ...host.secrets, entryButton: () => { throw new Error("Saved credentials require an installed desktop plugin"); } },
    })],
  ])("requests nothing on a Buzz with %s", async (_name, change) => {
    const world = fakeContext(change);
    apply(world.ctx);
    await settle();
    expect(world.registered.page.map((v) => v.id)).toEqual(["board"]);
    expect(world.registered.card.map((v) => v.id)).toEqual(["atoll"]);
    expect([world.registered.inline, world.registered.link, world.registered.panel]).toEqual([[], [], []]);
    for (const { component: View } of [world.registered.page[0], world.registered.card[0]]) {
      render(<View />);
      await settle();
      expect(screen.getByRole("heading", { name: "Atoll" })).toBeTruthy();
      expect(document.body.textContent).toContain("Atoll needs Buzz 1.0.21 or newer, on a computer. Update Buzz, then open this page again.");
      expect(screen.queryByRole("button")).toBeNull();
      cleanup();
    }
    expect(world.control.calls).toEqual([]);
  });
});
