# Atoll for Buzz

Use Atoll inside the Buzz desktop app, as yourself.

## What you need

- The Buzz **desktop** app, version **1.0.21** or newer. It does not work in the web app or on a phone.
- An Atoll account. Buzz access must be switched on in Atoll: while it is off, the Atoll page
  says "Buzz is not available yet".

## Install

1. Settings → Plugins → Add a plugin.
2. In "Git or GitHub repository", paste `VMG-Digital/buzz-atoll-plugin` and click Find.
3. Install, approve the access review, and enable the plugin.

## Connect

1. Open **Atoll** in Buzz and click **Create code in Atoll** (https://atollhq.com/buzz/connect).
2. Create a code and copy it. It is shown only once, and you must use it within 15 minutes.
3. Click **Enter code** and paste it in the private window that Buzz opens.

A code ends after 30 days at most. Atoll shows your codes at
https://atollhq.com/buzz/connect?view=codes, where you can also remove them.

## Disconnect

In Buzz: Settings → Atoll → **Disconnect**. Buzz deletes the code from this computer and hides your
decisions and task details. The code still exists in Atoll until you remove it there.

## What works in Buzz

- **My decisions**: the questions that wait for you. You can answer a question that has one
  choice per question, a yes or no, or a text.
- **Assigned to me**: your open tasks.
- **Task view**: description, labels, subtasks and the latest comments. You can change the
  status, assignees, priority and due date. A task also opens beside a conversation when you
  click its key, card or link.
- **Board**: one project's columns, a filter, "Show Done" and a search over all tasks.
- **Task keys** such as `EX-207` or `ATOLL-42` in messages show the status.
- **Links** to Atoll tasks of your workspace show as cards.

A change shows as saved only after Atoll confirms it. Atoll shows "via Buzz" beside your name.
The code needs the matching action: `read` for everything, `edit_tasks` to change tasks and
`answer_asks` to answer.

## What stays in Atoll

- Approvals and destructive actions.
- Questions that take more than one choice.
- Comments, titles, descriptions, labels, new tasks, moving, archiving and deleting.

## How the code is kept

Buzz holds the code in its credential store and adds it to requests to
`https://atollhq.com/api/chat/v1/` only. The plugin never receives, stores or logs it. Atoll
stores only a hash of it. Whoever has the code can act as you until it ends, so never give it
to an agent. On Linux and Windows, other programs that run as you can read Buzz's saved values.

## Develop

`manifest.json` and `plugin.js` at the repo root are what Buzz loads. The source is in `src/`:

- `src/index.tsx`: what the plugin registers in Buzz.
- `src/me/atoll.ts`: the client for Atoll's chat routes. `host.ts`: Buzz's credential slot.
- `src/me/session.ts`: the state rules. `screens.tsx`, `board.tsx`, `chips.tsx`: the views.
- `src/me/fake-server.ts`: a pretend Atoll and Buzz host with invented data, for tests and the
  preview. It is not part of `plugin.js`.

Needs Node 24 and pnpm.

```sh
pnpm install
pnpm check        # type check
pnpm test         # unit tests, on the fake server
pnpm build        # writes plugin.js; commit it with the source
pnpm preview:me   # local page with every state, on invented data
```

Do not change the credential slot in `manifest.json` without need: Buzz then forgets every
saved code.
