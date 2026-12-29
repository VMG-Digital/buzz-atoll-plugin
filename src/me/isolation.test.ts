// The new screens are not part of the plugin yet, and the fake never may be.
import { describe, expect, it } from "vitest";
import built from "../../plugin.js?raw";
import source from "../index.tsx?raw";

describe("plugin build", () => {
  it.each([["plugin.js", built], ["src/index.tsx", source]])("%s does not contain or import me/fake", (_name, code) => {
    expect(code.length).toBeGreaterThan(1000);
    expect(code).not.toMatch(/me\/fake/);
    expect(code).not.toMatch(/["']\.{1,2}\/(?:[\w.-]+\/)*me\//);
    expect(code).not.toMatch(/createFake|FAKE_NOW|Robin Vale/);
  });
});
