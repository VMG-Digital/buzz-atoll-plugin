// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SCENARIOS } from "./fake";

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

async function open(hash: string) {
  window.location.hash = hash;
  document.body.innerHTML = '<div id="root"></div>';
  await act(async () => { await import("./preview"); });
  await settle();
  const [scenario, view] = screen.getAllByRole<HTMLSelectElement>("combobox");
  return { scenario, view };
}

const figure = (name: string) => screen.getByRole("figure", { name });

beforeEach(() => vi.resetModules());

describe("preview page", () => {
  it("shows every scenario in every single view", async () => {
    const { scenario, view } = await open("#single");
    expect(view.value).toBe("Atoll page");
    expect(screen.queryByRole("figure")).toBeNull();
    for (const name of [...view.options].map((o) => o.value).filter((v) => v !== "Gallery")) {
      fireEvent.change(view, { target: { value: name } });
      for (const { id } of SCENARIOS) {
        fireEvent.change(scenario, { target: { value: id } });
        await settle();
        expect(document.querySelector(".atoll-me")?.textContent, `${name}, ${id}`).toBeTruthy();
      }
    }
  });

  it("starts in the Gallery, with labelled 390 px frames as high as their content", async () => {
    const { scenario, view } = await open("");
    expect(view.value).toBe("Gallery");
    expect(scenario.disabled).toBe(true);
    const figures = screen.getAllByRole("figure");
    for (const { title } of SCENARIOS) {
      expect(figures.some((f) => f.getAttribute("aria-label")!.startsWith(`${title} · `)), title).toBe(true);
    }
    for (const one of figures) {
      expect(one.querySelector("figcaption")?.textContent).toBe(one.getAttribute("aria-label"));
      const frame = one.querySelector<HTMLElement>("figcaption + div")!;
      expect(frame.style.width).toBe("390px");
      expect(frame.style.height).toBe("");
    }
  });

  it("brings each frame to the state its label names", async () => {
    await open("");
    const shows: [string, string][] = [
      ["Connected · Atoll page", "How often should the summary email go out?"],
      ["Connected · Assigned to me", "Later or no date"],
      ["Connected · Task panel", "Changes save at once"],
      ["Connected · Decision", "Choose an answer first."],
      ["Connected · Decision, approval", "You can approve only in Atoll."],
      ["Connected · Decision, more than one choice", "This question takes more than one choice."],
      ["Connected · Settings, disconnect", "Disconnect Atoll?"],
      ["Not connected · Link card, not connected", "Connect Atoll to see this task here."],
      ["Code cannot be read · Atoll page", "Buzz cannot read your saved code."],
      ["Code wrong or ended · Atoll page", "Connect Atoll again"],
      ["Access removed during use · Atoll page", "Connect Atoll again"],
      ["Offline, with a list · Assigned to me", "This list is from"],
      ["Offline, no list · Atoll page", "Atoll does not answer."],
      ["Nothing to decide · Atoll page", "No decisions wait for you."],
      ["Change refused · Task panel", "You can read this task but not change it."],
      ["No answer to a write (once) · Task panel", "We do not know if this was saved."],
      ["No answer to a write (once) · Decision", "We do not know if your answer was sent."],
      ["Change not saved (once) · Task panel", "We checked in Atoll"],
      ["Question changed (once) · Decision", "This is the new version."],
      ["Already answered · Decision", "answered this question"],
      ["Disconnect fails · Settings", "Buzz could not delete your code."],
    ];
    await act(async () => {
      await waitFor(() => {
        for (const [name, words] of shows) expect(figure(name).textContent, name).toContain(words);
      }, { timeout: 4000 });
    });
    expect(within(figure("Connected · Assigned to me")).getByRole("tab", { selected: true }).textContent).toBe("Assigned to me 4");
    const readOnly = figure("Read only · Task panel");
    expect(within(readOnly).queryByRole("combobox")).toBeNull();
    expect(readOnly.textContent).toContain("Status In progress");
  });
});
