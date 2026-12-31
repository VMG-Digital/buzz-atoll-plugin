// Atoll in Buzz: a person uses Atoll as themselves, with an access code that Buzz holds.
import type { Context } from "@buzz/author";
import { createAtollClient } from "./me/atoll";
import { createBoard } from "./me/board";
import { createChips, parseLink } from "./me/chips";
import { connectionFrom, type AtollHost } from "./me/host";
import { createScreens, unsupportedView } from "./me/screens";
import { createSession } from "./me/session";

export const inject = ["react", "pages", "conversation", "settingsCards", "host", "panels"];

/** Stored by earlier versions. Removed at start, never read. */
const OLD_KEYS = ["com.vmgdigital.atoll.proxyToken", "com.vmgdigital.atoll.lastProject"];

const ICON =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#7C83F7" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="10" rx="1.5"/><rect x="17" y="4" width="4" height="6" rx="1.5"/></svg>',
  );

export function apply(ctx: Context) {
  const React = ctx.react;
  for (const key of OLD_KEYS) {
    try { globalThis.localStorage?.removeItem(key); } catch { /* No storage, nothing stored. */ }
  }

  const host = ctx.host as unknown as AtollHost;
  const connection = connectionFrom(React, host);
  const page = { id: "board", title: "Atoll", primary: true, layout: "workspace" as const, icon: ICON };
  const card = { id: "atoll", title: "Atoll", personal: true };

  if (!connection) {
    // Without a way to hold a code, nothing is ever requested.
    const UnsupportedView = unsupportedView(React);
    ctx.settingsCards.register({ ...card, component: UnsupportedView });
    ctx.pages.register({ ...page, component: UnsupportedView });
    return;
  }

  const client = createAtollClient({ request: (input) => host.request(input) });
  const session = createSession({ client, connection });
  const screens = createScreens(React, {
    session,
    client,
    connection,
    now: () => Date.now(),
    codesUrl: "https://atollhq.com/buzz/connect",
    manageCodesUrl: "https://atollhq.com/buzz/connect?view=codes",
  });
  const chips = createChips(React, { session, DisconnectedLinkCard: screens.DisconnectedLinkCard });
  const Board = createBoard(React, { session, chips });
  const board = (open: (taskRef: string) => void) => <Board open={open} />;

  ctx.effect(() => () => session.dispose());
  ctx.effect(() => session.watch());

  // Buzz draws the messages on screen again when a renderer comes or goes. So the key renderer is
  // there only while keys can be matched, and anew when the known keys change.
  ctx.effect(() => {
    let registration: ReturnType<typeof ctx.inject> | null = null;
    let wanted: string | null = null;
    let pending = Promise.resolve();
    let stopped = false;
    const sync = () => {
      const next = stopped ? null : chips.keysVersion();
      if (next === wanted) return;
      wanted = next;
      pending = pending.then(async () => {
        const old = registration;
        registration = null;
        await old?.dispose();
        if (wanted !== next || next === null) return;
        registration = ctx.inject(["conversation"], (scope) => {
          scope.conversation.registerInline({
            id: "atoll-issue-key",
            title: "Atoll task keys",
            matches: chips.matchKeys,
            component: ({ text, open, canOpen }) => <chips.IssueChip text={text} open={open} canOpen={canOpen} />,
          });
        });
      }).catch(() => {});
    };
    const stop = session.subscribe(sync);
    sync();
    return () => {
      stopped = true;
      stop();
      sync();
      return pending;
    };
  });

  ctx.conversation.registerLink({
    id: "atoll-issue-link",
    title: "Atoll task links",
    matches: chips.matchesLink,
    component: chips.LinkCard,
  });

  // The task panel opens beside the conversation when a chip, card or Atoll link is clicked.
  function TaskPanel({ target }: { target: string }) {
    const link = parseLink(target);
    return link
      ? <screens.TaskView taskRef={`${link.slug}/${link.number}`} org={link.org} />
      : <section>Not an Atoll task link.</section>;
  }
  ctx.panels.register({
    id: "atoll-task",
    title: "Atoll task",
    matches: chips.matchesPanel,
    deferUntilShown: true,
    component: TaskPanel,
  });

  ctx.settingsCards.register({ ...card, component: () => <screens.SettingsView /> });
  ctx.pages.register({ ...page, component: () => <screens.AtollPage board={board} /> });

  // Chips and cards need the connection before any Atoll view is opened.
  void session.check();
}
