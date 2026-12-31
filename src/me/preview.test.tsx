// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SCENARIOS } from "./scenarios";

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
      ["Buzz access off in Atoll · Atoll page", "Buzz is not available yet."],
      ["Buzz access off in Atoll · Settings", "Buzz is not available yet."],
      ["Buzz access off in Atoll · Task panel", "Buzz is not available yet."],
      ["Buzz too old · Older Buzz", "Atoll needs Buzz 1.0.21 or newer, on a computer."],
      ["Too many requests · Atoll page", "Atoll gets too many requests from you. This list is from 10:42. Try again in 20 seconds."],
      ["Too many requests · Assigned to me", "Try again in 20 seconds."],
      ["Code cannot read tasks · Atoll page", "This access code does not let Buzz read your decisions and tasks."],
      ["Read only · Task panel", "Your access code cannot change tasks."],
      ["Read only · Decision", "Your access code cannot answer questions."],
      ["Code loses the right to change · Task panel", "Your access code cannot change tasks."],
      ["Someone changed the same field · Task panel", "The status is now Review.Try Done again"],
      ["Open subtasks · Task panel", "This task has open subtasks. Finish them in Atoll first."],
      ["Another rule of Atoll · Task panel", "Atoll does not allow this change."],
      ["Value not allowed · Task panel", "Atoll does not allow this change."],
      ["Too many changes · Task panel", "Too many changes in a short time. Try again in 20 seconds."],
      ["Question closed · Decision", "Back to My decisions"],
      ["Answer not accepted · Decision", "Make it shorter, and remove passwords or keys."],
      ["Too many answers · Decision", "Too many changes in a short time. Try again in 20 seconds. Your answer is still here."],
      ["More in Atoll, with help · Decision", "This question has more text or a preview in Atoll."],
      ["More in Atoll, with help · Decision", "Anything else? (optional)For example, a day when no email may go out."],
      ["Long texts, many people · Task panel", "Robin Vale, Kim Sand and 58 more. Change in Atoll"],
      ["Long texts, many people · Task panel", "This text is longer in Atoll."],
      ["Board with many tasks · Board", "of 812 tasks."],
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
