# Self-host wormdrive

## Run the production build locally

Use the latest patch release of Node 22 or 24 and npm, matching [CI](.github/workflows/ci.yml).
The server alone accepts Node 20 or newer. From the repository root in a POSIX shell, run

```sh
npm ci
npm run build
WORMDRIVE_BIND=127.0.0.1 WORMDRIVE_STUN=off npm start
```

Open <http://127.0.0.1:8787/> on this computer. Share a small file and open its
link in a second tab. Keep the sender tab open. With STUN off, some browsers cannot connect even
locally. Try Chrome or use the STUN settings below.

One Node process serves `dist/`
and handles WebSocket signaling at `/ws`. A response of `ok` from
[/healthz](http://127.0.0.1:8787/healthz) checks the process alone.

### Check a production-only install

After building, run the Linux CI smoke checks in a temporary directory. This
keeps the development dependencies in your checkout intact. Use a clean shell
without production origin or proxy settings.

```sh
(
  set -eu
  stage=$(mktemp -d)
  trap 'rm -rf "$stage"' EXIT
  cp -R dist server scripts package.json package-lock.json "$stage/"
  cd "$stage"
  export WORMDRIVE_BIND=127.0.0.1
  npm ci --omit=dev --omit=optional --no-audit --no-fund
  npm ls --omit=dev --omit=optional
  npm test
  npm run test:headers
)
```

Only the checks need `scripts/`. The deployed app uses the built files,
`server/`, the package files and the installed runtime dependency `ws`.

## Run the same build in Docker

After `npm ci` and `npm run build` on the host, run

```sh
docker build -t wormdrive .
docker run --rm -p 127.0.0.1:8787:8787 -e WORMDRIVE_STUN=off wormdrive
```

The [image](Dockerfile) uses the existing `dist/` and runs Node as the
unprivileged `node` user. Rebuild the frontend before rebuilding the image.
Use a current Docker Engine (28.0.0 or newer) with default bridge networking
to restrict the published port to the host. On older engines, other machines
on the same network segment may reach it even with the loopback mapping.
See [Docker's port publishing warning](https://docs.docker.com/engine/network/port-publishing/#publishing-ports).

For an HTTPS proxy outside the container, set `WORMDRIVE_ORIGIN` to the public
origin. A Docker bridge address is outside the loopback trust boundary, so
forwarded addresses are ignored and clients behind a single proxy can share
a quota. The systemd instructions below assume a native installation.

## Deploy behind Caddy

On the build machine, install Make, rsync and an SSH client. Replace both
example values with your own before generating the local Makefile.

```sh
./configure --host root@192.0.2.10 --domain files.example.com
```

Use `--port` and `--app-dir` if your installation differs from `8787` and
`/opt/wormdrive`. Check the generated target before deploying.

**Fresh, dedicated Debian or Ubuntu host** — Review [the bootstrap script](deploy/provision.sh)
before running `make provision` once. It runs as root, installs packages including
Caddy, installs Node 22 if the existing version is below 20, creates the service
account and directory, and enables the systemd unit. It also replaces the Caddyfile
and service unit, changes swap and journal settings, and enables UFW with rules for
OpenSSH and TCP ports 80 and 443. Check your SSH port first. Point DNS for the
domain and its `www` redirect at the host. Run `make deploy` to install and start the app.

**Existing installation** — Use `make deploy` directly with the existing host,
port and directory. [The deploy target](Makefile.in) builds locally, syncs
`dist.staging/`, updates `server/` and the package files in place, and runs
the production-only `npm ci` above on the host. It moves the previous frontend to
`dist.old/`, moves the staged frontend into place, updates ownership, restarts
wormdrive and polls the local health endpoint. It leaves systemd and Caddy
configuration unchanged. Check `make status`, `make logs` and a real share over HTTPS.

**Rollback** — With `dist.old/` available, `make rollback` restores that frontend
once, restarts the service and checks health. Server code and dependencies stay
at the latest deployment. Redeploy a known-good revision to restore those too.

### Existing systemd units

The supplied Caddy configuration terminates HTTPS and forwards the whole site,
including `/ws`, to `127.0.0.1:8787`. Keep the backend port private. Without
`WORMDRIVE_BIND`, Node can listen on all interfaces.

Older units still work when a loopback proxy preserves `Host` and sends
`X-Forwarded-Proto: https`. [WebSocket admission](server/admission.mjs) then
matches the browser origin against the HTTPS host, ignores forwarded client
addresses and shares one bounded quota pool across proxy users.

For this same-host setup, a one-time override is recommended. Fresh provisioning
already supplies these settings. On an older host, use `systemctl edit wormdrive`
and set the exact public origin without a path or trailing slash.

```ini
[Service]
Environment=WORMDRIVE_BIND=127.0.0.1
Environment=WORMDRIVE_ORIGIN=https://files.example.com
Environment=WORMDRIVE_TRUST_PROXY=1
```

Run `systemctl daemon-reload` and `systemctl restart wormdrive`. Enable proxy
trust only for a controlled loopback proxy that supplies the actual client IP
as the last `X-Forwarded-For` entry. That address determines per-client quotas.

## Configure connectivity at runtime

Set these variables on the signaling service and restart it. [Connection settings](server/ice.mjs)
reach both browsers through `joined` and `peer` signaling messages after room
admission. There is no credential endpoint at `/ice`.

- Leave both STUN and TURN unset to use the browser app's default
  `stun:stun.l.google.com:19302`. Set `WORMDRIVE_STUN=off` to disable STUN or
  supply one address such as `WORMDRIVE_STUN=stun:stun.example.com:3478`.
- For restrictive networks, configure a separate TURN server with allocation
  and bandwidth quotas. Set `WORMDRIVE_TURN=turns:turn.example.com:5349` and
  provide the matching Coturn REST shared secret as `WORMDRIVE_TURN_SECRET`
  through a protected service environment file. Keep it out of the frontend
  and repository. With TURN configured, specify STUN explicitly if desired.
- Each eligible join gets separate one-hour HMAC credentials for the two peers.
  Issuance budgets refill at 48 joins per minute per joining source and 120
  per minute per process. When a budget runs out, the join proceeds without TURN.
