# Atoll for Buzz

Shows VMG's Atoll tasks inside the Buzz desktop app.

- **Board page**: pick a project, see its columns and task cards, filter, or search all tasks.
- **Task key chips**: keys such as `VC-6670` in any message (from people or agents) show a status dot and status. Hover for title and assignee; click to open in Atoll.
- **Link cards**: Atoll issue links (`https://atollhq.com/<org>/projects/<slug>/issues/<n>`) render as a card with title, status, assignee and priority.

The plugin talks only to `https://atoll-proxy.vmgautomation.com`, a read-only proxy on the VMG VPS that holds the Atoll API key. Each user pastes the shared proxy token once in **Settings → Atoll**. The token is stored on that device only.

## Install (test)

1. Download and unzip this folder.
2. In Buzz: **Settings → Plugins → Load from folder**, pick the folder, then install and enable it.
3. Open **Settings → Atoll**, paste the token, press **Save**. It should say "Connected".

## Build

```sh
pnpm install
pnpm build   # writes plugin.js
```

Private Atoll projects are hidden by the proxy.

## Install in Buzz

1. Settings → Plugins → Add a plugin.
2. In "Git or GitHub repository", paste `VMG-Digital/buzz-atoll-plugin` and click Find.
3. Install, approve the access review, and enable the plugin.
4. Settings → Atoll: paste your access token and press Save.

The plugin reads Atoll data only through the VMG read-only proxy (`atoll-proxy.vmgautomation.com`), which needs the token. No token is stored in this repository.

## Develop

`manifest.json` and `plugin.js` at the repo root are the built plugin that Buzz loads. Source is in `src/`. Build with `pnpm install && pnpm build`, then commit the rebuilt `plugin.js`.
