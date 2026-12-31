// What may and may not be in the built plugin that Buzz loads.
import { describe, expect, it } from "vitest";
import built from "../../plugin.js?raw";

describe("plugin build", () => {
  it("is one module that imports nothing", () => {
    expect(built.length).toBeGreaterThan(1000);
    expect(built).not.toMatch(/^\s*import[\s{*"']/m);
    expect(built).not.toMatch(/\bimport\s*\(|\brequire\s*\(/);
  });

  it("has no fake server and none of its data", () => {
    expect(built).not.toMatch(/fake-server|createFakeServer|FAKE_NOW|invented-|Robin Vale|Example Studio/);
  });

  it("has nothing of the proxy sign-in and names no other host", () => {
    const hosts = new Set([...built.matchAll(/https?:\/\/([\w.-]+)/g)].map((m) => m[1]));
    // The last one is the SVG namespace of the icon.
    expect([...hosts].sort()).toEqual(["atollhq.com", "www.atollhq.com", "www.w3.org"]);
    expect(built).not.toMatch(/prepareRemoteAgentAuthorization|\/v1\/auth|Authorization|schnorr/i);
  });

  it("names the old stored token only to remove it", () => {
    expect(built.match(/proxyToken/g)).toHaveLength(1);
    expect(built).not.toMatch(/getItem\((?:key|TOKEN)/);
  });

  it("writes nothing to the console", () => {
    expect(built).not.toMatch(/\bconsole\s*[.[]/);
  });

  it("puts no HTML from a string into the page", () => {
    expect(built).not.toMatch(/dangerouslySetInnerHTML|innerHTML/);
  });
});
