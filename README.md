# Atoll for Buzz

Shows VMG's Atoll tasks inside the Buzz desktop app.

- **Board page**: pick a project, see its columns and task cards, filter, or search all tasks.
- **Task key chips**: keys such as `VC-6670` in any message (from people or agents) show a status dot and status. Hover for title and assignee; click to open in Atoll.
- **Link cards**: Atoll issue links (`https://atollhq.com/<org>/projects/<slug>/issues/<n>`) render as a card with title, status, assignee and priority.
- **Task panel**: click a chip, card or Atoll link to open the task beside the conversation: status, assignee, priority, due date, labels, description and recent comments. You can change status, assignees, priority and due date there; each change is saved to Atoll with a comment "Changed by <your Buzz name> via Buzz" (edits go through VMG's shared Atoll key).

## Install in Buzz

1. Settings → Plugins → Add a plugin.
2. In "Git or GitHub repository", paste `VMG-Digital/buzz-atoll-plugin` and click Find.
3. Install, approve the access review, and enable the plugin.

That's it. The plugin signs in with your Buzz account by itself. Settings → Atoll shows
"Signed in with your Buzz account" when it works.

## How sign-in works

The plugin talks only to `https://atoll-proxy.vmgautomation.com`, a read-only proxy on the VMG
VPS that holds the Atoll API key. No key or token is stored in this repository or on your device.

1. The plugin makes a temporary key in memory and asks Buzz for a signed proof that your Buzz
   account vouches for it (NIP-OA, `host.prepareRemoteAgentAuthorization`).
2. The proxy sends a one-time challenge; the temporary key signs it.
3. The proxy checks both signatures and that your account is a member of the VMG Buzz
   community, then gives the plugin a session for a few hours.

Leaving the VMG Buzz community removes access within about a minute.
An access token (Settings → Atoll → Advanced) still works for admins during the switch.

Private Atoll projects are hidden by the proxy.

## Develop

`manifest.json` and `plugin.js` at the repo root are the built plugin that Buzz loads. Source is
in `src/` (`src/schnorr.ts` is a small BIP-340 signer, because a Buzz plugin must be one file with
no imports). Build with `pnpm install && pnpm build`, then commit the rebuilt `plugin.js`.
