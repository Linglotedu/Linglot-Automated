# Easy setup and server-ready (plan, 2026-12-20)

The owner: "why is the setup so complicated. it is supposed to be easy to use and is supposed to be able to in the
future live on a server". Today a fresh install needs a Windows installer, a dashboard link carrying a secret token
(`?t=`), and settings spread over three pages (Zalo, Cài đặt groups, Cài đặt keys) before the bot does anything.

## Goals and how each is built

### 1. First-run setup page (`/thiet-lap`)

- While no control group is chosen, `/` sends the browser to `/thiet-lap`, one page with four numbered steps:
  1. Zalo: connected, or the QR code inline (refreshes every 5 s) with the "scan a new QR" button.
  2. Control group (required) and test group (optional), from the same safe list as Cài đặt (no family groups); then
     who is management (BQL), ticked from the control group's members.
  3. Alerts (optional): Telegram token and chat id, tested at once like on Cài đặt.
  4. Done: dashboard password (see 3) and a link to the status page.
- Every step shows its state (done, to do, skipped) in Vietnamese with English under it. Optional steps have
  "Bỏ qua / Skip". The first group choice needs no THAY DOI (nothing to protect yet); changing it later goes through
  Cài đặt as today. Cài đặt links back to `/thiet-lap` ("Mở lại trang thiết lập").
- Group validation is shared with Cài đặt (`applyGroups` in `pages/groups.ts`), so both refuse the same things.

### 2. Defaults that do not block first use

- Management-only features already start `auto`. The only blocker is that nobody holds a role: step 2 asks for the
  first BQL. `admins` (Tri's role) stays a readonly machine value and is not needed for daily use.

### 3. Login instead of the token link

- `data/config/admin-password`: scrypt (N=2^15, r=8, p=1, 16-byte salt, 32-byte key), JSON, mode 0600.
- Session cookie `lgl_session` = `<expiry>.<nonce>.<hmac>`, HMAC keyed by the admin token and the password hash, so
  changing the password signs every browser out, and a restart keeps people signed in. 30 days. `HttpOnly;
  SameSite=Strict; Path=/`, plus `Secure` when the request came over TLS or `X-Forwarded-Proto: https`.
- Unsigned page requests get the login page (status 401). Limits (final): one token bucket for password attempts
  (30 a minute, burst 10) and per-address exponential backoff (IPv6 by /64; a full table puts newcomers on one shared
  overflow entry); one alert an hour while the bucket is dry. CSRF is bound to the session; the sign-in forms use a
  separate pre-session value.
- Forgot password: `bot.mjs admin reset-password` writes a one-time code (10 base32 characters, SHA-256 only, 15
  minutes, single use) and prints it; "Quên mật khẩu?" takes it on a page that answers only on the machine itself.
  `bot.mjs admin set-password` (no echo, or stdin) sets one directly, for servers. Both work without the bot running.
- The token link keeps working, but only from the machine itself (loopback socket and loopback Host), so today's
  install is never locked out. Bearer API (command line, launcher) unchanged. CSRF unchanged.

### 4. Server-ready

- `machine.yaml` gains `adminHost` (default `127.0.0.1`) and `adminHosts` (names the page answers to on a server).
  Environment overrides: `LINGLOT_HOST`, `LINGLOT_ADMIN_HOST`, `LINGLOT_ADMIN_PORT`, `LINGLOT_ADMIN_HOSTS`.
- A non-loopback bind needs a password: without one the page binds 127.0.0.1 instead, logs why and raises an
  alert. `LINGLOT_ADMIN_PASSWORD` (or `_FILE`) sets the first password at start when none is stored.
- Container mode (`host: linux-docker`): the in-app updater is off (buttons replaced by "pull the new image";
  `/api/update` and `/api/rollback` answer 409). `/healthz` (no sign-in) answers 200 while the bot runs.
- Secrets on Linux: AES-256-GCM with a 32-byte key from `LINGLOT_SECRETS_KEY`, else `data/config/secrets.key`
  (made with mode 0600; wider modes are narrowed with a warning). Trade-off: a key file in the same volume only
  protects a secrets file copied alone; the env key keeps the key out of the volume but must not be lost. Old plain
  values are still read and are encrypted at their next save. `secrets.json`, `secrets.key`, `admin-password` and the
  reset code are never packed into backups (secrets travel only in move files, as before).
- `Dockerfile` (build stage runs `build-release.mjs --no-zip`; runtime `node:24-slim`, user `node`, volume `/data`,
  `HEALTHCHECK` on `/healthz`), `docker-compose.yml` example, `.dockerignore`.
- Updating on Docker: a new image tag (`docker compose pull && docker compose up -d`); the data volume carries over
  and migrations run at start.
- CI job `docker`: builds the image (no push) and runs `self-test` inside it on the sample data.

### 5. Docs

- Guides: "Cài đặt nhanh / Quick setup" in `huong-dan/cai-dat.md` and `guides/installation.md` (Windows and server).
- Architecture: one paragraph each for login, setup page, container mode in `docs/architecture.md`.
- Change notes: `kind: core` (login, setup page, server).

## Tests (lean)

- Login: good and bad password, rate limit, cookie flags, token link only from loopback, reset code once.
- Setup: no control group → `/` goes to `/thiet-lap`; group, BQL and skipping alerts; Cài đặt link.
- Container: bind refused without password, updater off, env overrides.
- Linux secrets: key file made 0600, wrong mode narrowed, env key, old plain values read.

## Deferred

- Multiple dashboard users and per-user passwords (one shared password for now).
- HTTPS termination inside the container (use a reverse proxy; the cookie gets `Secure` behind it).
