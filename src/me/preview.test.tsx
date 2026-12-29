// @vitest-environment jsdom
import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SCENARIOS } from "./fake";

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

describe("preview page", () => {
  it("shows every scenario in every view", async () => {
    document.body.innerHTML = '<div id="root"></div>';
    await act(async () => { await import("./preview"); });
    await settle();
    const [scenario, view] = screen.getAllByRole<HTMLSelectElement>("combobox");
    for (const name of [...view.options].map((o) => o.value)) {
      fireEvent.change(view, { target: { value: name } });
      for (const { id } of SCENARIOS) {
        fireEvent.change(scenario, { target: { value: id } });
        await settle();
        expect(document.querySelector(".atoll-me")?.textContent, `${name}, ${id}`).toBeTruthy();
      }
    }
  });
});
