# wormdrive

![wormdrive — Your tab is the drive. Share files until you close this tab.](public/og.png)

[![MIT license](https://img.shields.io/badge/license-MIT-e2b79e)](LICENSE)
![frontend](https://img.shields.io/badge/frontend-zero%20framework%20deps%3B%20lazy%20client%20viewers-afc6db)
![server](https://img.shields.io/badge/server-one%20dependency%20%28ws%29-afc6db)

Share files and folders from a browser tab. Your tab holds the files and answers
requests while the share is open. Recipients browse the folder, preview files
and see changes as you make them. Closing the sender tab ends access. People
keep any data they already received.

[Open wormdrive](https://wormdrive.app/) · [Run locally](#run-locally) ·
[Self-host with Node or Docker](SELF_HOSTING.md) · [How it works](#how-it-works)

## Share a folder

1. Choose files or a folder, drop them on the page, or paste files or text.
   Pasted text becomes a file you can review. To try both sides with generated
   files, open the four-dot menu and choose **Try a sample share**.
2. Review the list, set an optional timer and choose **Start sharing**.
3. Pick the access level, then copy the link or open its QR code. The browser
   generates the QR locally and offers the system share sheet where supported.
4. Keep the sender tab open. Select the file count to change the contents of
   the share. Open **Connection** to see each peer's permission, network path
   and traffic. A sent byte count cannot confirm a save on someone else's disk.

| Link | What the holder can do |
| --- | --- |
| Viewer | Browse the folder and preview supported files |
| Downloader (default) | Also save files and folders |
| Manager | Also end the share for everyone |

**Anyone with a link has its permissions.** A preview sends file bytes to the
receiver, sometimes ahead of a click. A viewer can keep those bytes.
Use **Disconnect** to close one connection. That person can reconnect with
the same link. Use **Replace link** in the QR panel to invalidate a link and
disconnect everyone using that permission level. Other levels stay active.

### Browse a live share

Use **Show new** to jump to changes, including files inside other folders.
Updates come from the sender changing the shared list. The app doesn't
watch the sender's filesystem.

| In Drive | Action |
| --- | --- |
| `/` | Search across the share |
| `↑` / `↓`, `Home` / `End` | Move between rows |
| `Enter`, `Backspace` | Open the selection or go up one folder |
| `Space` on a file | Open Quick Look. Press it again with the preview title focused to close |
| `←` / `→`, `Esc` | Change previews or close the preview |

The header has a single play/pause control when animation is available.
Use the corner brackets or press `H` to see the background alone. Tap or
press `Esc` to return. Motion starts paused with reduced motion enabled.
**Appearance** switches between copper and slate and the original colors.

## How it works

The Node service serves the frontend and coordinates connections over
[`/ws`](server/signaling.mjs). Rooms live in process memory. The sender
creates a room and generates an independent 128-bit random token per link
level. A link ends in `#r=<room>&t=<token>`. Browsers leave this fragment out
of the HTTP request. The app sends the room ID to signaling and presents the
token to the sender over the WebRTC data channel. The sender checks access
before serving requests or ending the share.

### Privacy and trust

- File data and folder listings travel over a [DTLS-protected WebRTC data
  channel](https://www.rfc-editor.org/rfc/rfc8827.html#section-4.3). A direct
  connection sends them between peers. If TURN is configured and selected, its
  relay forwards encrypted traffic. The signaling service handles connection
  metadata including room IDs, session descriptions and ICE candidates.
- Trust the site serving the JavaScript and the signaling service. Either
  could subvert a connection if compromised. A link grants access without
  verifying a person's identity. Share it privately, including the QR code.
  Other peers and connectivity services may learn your IP address.
- By default, browsers can contact Google's `stun:stun.l.google.com:19302`
  for address discovery. No TURN server is enabled by default. Some network
  pairs cannot connect directly. [Runtime ICE settings](SELF_HOSTING.md#configure-connectivity-at-runtime)
  can replace or disable STUN and add short-lived TURN credentials.
- [WebSocket admission](server/admission.mjs) checks the browser origin and
  limits connections and request rates. Room size, frame size and outgoing
  queues also have limits. The static server restricts scripts to its own
  origin and blocks plugins and embedding. Only fingerprinted assets receive
  immutable caching and can fall back to the previous build.

### What happens during a transfer

- **Connecting.** Setup has a 45-second deadline. A working data channel can
  survive a signaling interruption while the sender tries to register again.
  Sleep, closing a tab or changing networks can interrupt a transfer.
  **Keep awake** requests a screen wake lock where supported. Leave the
  sender visible for long transfers.
- **Folders.** A [manifest](src/protocol.ts) can hold up to 5,000 files
  within a 4 MiB metadata budget. Current peers exchange pages of at most
  48 KiB, respecting smaller negotiated limits. The receiver checks paths,
  sizes, types and page order before showing a new listing. Revisions
  distinguish replacements even when the name and size stay the same.
- **Saving.** A single file keeps its name. Multiple files become a
  [ZIP archive](src/zip.ts). Where a writable file picker is available,
  downloads stream to disk. The [sender](src/sender.ts) sends chunks of up
  to 64 KiB and waits for credit after an 8 MiB window. The [receiver](src/receiver.ts)
  checks file headers, chunks and final byte counts. Without a writable picker,
  the app checks a 64 MiB in-memory budget including ZIP overhead before
  starting the save. Split larger selections or use a browser with a writable picker.
- **Previews.** [File size limits](src/viewers/budget.ts) apply before a
  preview request. The limits are 8 MiB for text, code, documents and
  spreadsheets, 16 MiB for images, 32 MiB for PDFs and 64 MiB for media.
  Text display is capped at 1.5 MiB. PDF rendering uses one bounded canvas
  at a time. [Office previews](src/viewers/office.ts) use cancellable workers
  with a ten-second timeout and sandboxed frames containing only selected
  text and structure. Some complex files cannot be previewed. Treat downloaded
  files as untrusted.

## Run locally

Use the latest Node 22 or 24 patch release and npm for development. The
standalone signaling server requires Node 20 or newer.

```sh
npm ci
npm run dev
```

Visit the URL printed by Vite (normally <http://localhost:5173/>). The dev
server proxies `/ws` to port 8787. For a production build, see the
[self-hosting guide](SELF_HOSTING.md), including HTTPS, systemd, Docker,
connection settings and the frontend-only rollback procedure.

The client uses TypeScript and browser APIs. Viewers load on demand with
highlight.js, PDF.js, Mammoth and SheetJS. Check the pinned SheetJS tarball
in [package.json](package.json) when updating dependencies. QR generation
loads `uqr` on demand. The dev and build scripts copy fonts from the installed
Fontsource packages. The only server dependency is `ws`.

## Verify changes

```sh
npm run check
npm run build
npm run test:headers
node scripts/check-fonts.mjs
npm run test:e2e
```

[CI](.github/workflows/ci.yml) runs type checking, lint, unit and signaling
tests, the build, HTTP header checks and font checks on Linux, macOS and
Windows with Node 22 and 24. Linux also tests the production-only install.
The Linux Node 22 job checks the non-root container. A separate Linux job runs
the browser suite with real Chrome tabs. Locally, install Chrome or Chromium
and set `CHROME_PATH` if detection fails. The suite requires a built `dist/`
and tries up to three fresh runs. A missing browser fails the suite.

To update the social card, open [`/og.svg`](public/og.svg) from the built
site at 1200 × 630 and capture it at 1× after the font loads. The SVG uses
the site's background, orbit mark and font. Link previews use the standalone
[`og.png`](public/og.png).

[MIT](LICENSE) © Preston Neal
