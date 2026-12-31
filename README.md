# paseo-dev-previews

A [Paseo](https://paseo.sh) (`>=0.23.0`) plugin that surfaces live preview URLs, service health, logs, and stack controls for Git worktrees directly inside Paseo on **mobile, web, and desktop**.

## Features

- **1-tap mobile & desktop access**:
  - **Composer pill** above each agent chat opens a responsive bottom sheet (mobile) / popover (desktop) with all preview links for the active worktree.
  - **Workspace row badges** in the sidebar show live status (`Preview` / `Starting` / `Degraded` / `Stopped`), preview slug, or active service count (`6/6`).
  - **Workspace header button** gives quick access even while browsing Terminal or Files tabs.
  - **Dev Previews overview screen** (via sidebar footer or Command Center) lists all active and configured worktrees with one-tap workspace navigation and Hub shortcut.
  - **Command Center & `/preview` slash command**: `/preview`, `/preview hub`, `/preview all`.
- **Two discovery modes (or both merged)**:
  - **Preview Router JSON endpoint**: point to any local or private reverse-proxy router returning `{ hubUrl, previews[] }` (e.g. a Tailscale + Caddy wildcard preview router).
  - **Zero-config local fallback**: inspects Paseo workspace directories for `.dev/stack.json` and `process-compose` REST ports (`processComposePort`), working out of the box on localhost with no router required.
- **Live service health, logs & controls**:
  - Displays `process-compose` services (ready/running/failed, uptime, restarts).
  - 1-tap **Restart / Start** per service and inline **Logs** viewer (ANSI-cleaned).
  - 1-tap **Start / Stop stack** via Paseo workspace scripts (`paseo.json` `dev:up` / `dev:down`) with configurable fallback commands.
  - Open links in the system browser, copy URLs with toast confirmation, or open inside Paseo's built-in browser on Desktop (Electron).
- **Highly configurable & bilingual (EN / FR)**:
  - Toggle every UI surface independently, switch badge formats, customize scripts/commands, test your router URL live, and set an optional local personal reminder note.
- **Zero N+1 & clean permissions**:
  - Shared TanStack Query cache on the client + 2 s server-side coalescing cache.
  - Explicit RPC permissions (`workspace.read` for discovery/logs, `workspace.write` for stack/service controls) and path verification.

## Router JSON Contract (Optional)

If you use a local preview router (e.g. Caddy + wildcard DNS + Tailscale), expose a `GET` JSON endpoint:

```json
{
  "version": 1,
  "hubUrl": "https://hub.example.dev",
  "previews": [
    {
      "id": "main",
      "slug": "main",
      "path": "/path/to/repo",
      "branch": "main",
      "isPrimary": true,
      "portOffset": 0,
      "processComposePort": 9090,
      "status": "running",
      "primaryUrl": "https://main.example.dev",
      "links": [
        { "id": "web", "label": "Web", "url": "https://main.example.dev", "localUrl": "http://localhost:5173", "up": true, "primary": true },
        { "id": "api", "label": "API", "url": "https://api-main.example.dev/swagger", "localUrl": "http://localhost:8080", "up": true, "primary": false }
      ],
      "services": []
    }
  ]
}
```

## Installation

From Paseo (**Settings → Host → Plugins → Add plugin**) or via CLI (requires Paseo `>=0.23.0`):

```bash
paseo plugin install github:GautierT/paseo-dev-previews
```

Then open **Settings → Host → Plugins → Dev Previews** to optionally configure your preview router URL and customize which UI surfaces are shown.

## Development & Tests

```bash
npm install
npm run typecheck
npm test
paseo plugin install /absolute/path/to/paseo-dev-previews
paseo plugin reload dev-previews
paseo plugin logs dev-previews
```

## License

MIT
