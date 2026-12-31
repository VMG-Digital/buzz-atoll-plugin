// The parts of Buzz's host API that the vendored author types do not have yet.
import type * as ReactTypes from "react";
import type { HostRequest, HostResponse } from "@buzz/author";
import type { Connection, EntryResult } from "./client";

/** The credential slot of manifest.json. Buzz adds the code to requests that name it. */
export const SLOT = "atoll-access";

export type SlotRequest = HostRequest & { secretSlot: string };

export type HostSecrets = {
  status(slot: string): Promise<"saved" | "missing" | "unreadable">;
  entryButton(slot: string, options: { label: string; onResult(result: { outcome: EntryResult }): void }): ReactTypes.ReactElement;
  clear(slot: string): Promise<void>;
  openSettings(slot: string): Promise<void>;
};

export type AtollHost = {
  request(input: SlotRequest): Promise<HostResponse>;
  readonly secrets?: Partial<HostSecrets>;
};

/** Null when this Buzz cannot take a code: an older version, the web or a phone. */
export function connectionFrom(React: typeof ReactTypes, host: AtollHost): Connection | null {
  const secrets = () => host.secrets as HostSecrets;
  const button = (label: string, onResult: (result: EntryResult) => void) =>
    // Only the outcome is read; an error from Buzz is never shown.
    secrets().entryButton(SLOT, { label, onResult: (result) => onResult(result.outcome) });
  try {
    if (typeof host.secrets?.entryButton !== "function" || typeof host.secrets.clear !== "function") return null;
    // Buzz outside the desktop app has the methods, and they throw. Making a button opens nothing.
    button("Enter code", () => {});
  } catch {
    return null;
  }
  return {
    status: () => secrets().status(SLOT),
    EntryButton: ({ label, onResult }) => React.createElement(React.Fragment, null, button(label, onResult)),
    clear: () => secrets().clear(SLOT),
    openSettings: () => {
      try {
        void secrets().openSettings(SLOT).catch(() => {});
      } catch { /* The plugin is stopping. */ }
    },
  };
}
