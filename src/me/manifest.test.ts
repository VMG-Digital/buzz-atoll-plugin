// The manifest against the contract. A change of the slot makes Buzz forget the saved code.
import { describe, expect, it } from "vitest";
import raw from "../../manifest.json?raw";
import { SLOT } from "./host";

const manifest = JSON.parse(raw);

describe("manifest", () => {
  it("declares exactly the credential slot of the contract", () => {
    expect(manifest.host.secrets).toEqual([{
      id: "atoll-access",
      label: "Atoll access code",
      origins: ["https://atollhq.com"],
      header: "Authorization",
      scheme: "Bearer",
      methods: ["GET", "POST", "PATCH"],
      pathPrefixes: ["/api/chat/v1/"],
      requestHeaders: ["idempotency-key"],
    }]);
    expect(SLOT).toBe(manifest.host.secrets[0].id);
  });

  it("asks for Atoll only and for a Buzz that has credential slots", () => {
    expect(Object.keys(manifest.host)).toEqual(["networkOrigins", "secrets"]);
    expect(manifest.host.networkOrigins).toEqual(["https://atollhq.com"]);
    expect(manifest.minBuzzVersion).toBe("1.0.21");
    expect(manifest.id).toBe("com.vmgdigital.atoll");
  });
});
