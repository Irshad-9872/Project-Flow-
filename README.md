# ProjectFlow 3.0 release candidate

ProjectFlow uses React 19 and TypeScript, Node.js 22/Express, and PostgreSQL 17. One Node service serves the frontend and API. Docker Compose supplies the database; production Compose adds Caddy HTTPS and encrypted backups.

This is a release candidate for staging and evaluation. It implements a broad set of the PRD, but does not yet cover every requirement. See [FEATURES.md](FEATURES.md) for implemented features and remaining work, [TESTING.md](TESTING.md) for verification, and [RUNBOOK.md](RUNBOOK.md) before deployment. No real Postmark, AWS, payment, or identity-provider credentials are included.

## Run locally

Requires Docker Engine/Desktop with Compose v2 and Node.js 22.12+ for setup:

```sh
node scripts/setup.mjs
docker compose up --build -d
```

Open http://localhost:8080. Username: `admin`. Read `BOOTSTRAP_ADMIN_PASSWORD` from your local `.env`; setup generates it and never prints it. The first login requires a password change. Local development sets `REGISTRATION_MODE=open` so teammates can also register new accounts directly from the **Create account** tab (12+ character password), and seeds the team accounts (`rohit`, `gagandeep`, `irshad`, `gaurav.chaurasia`, `gaurav.chauhan`, `nawaz`, `manish`, `aditya`, `rishi`) with password `ProjectFlow@26`. Production defaults to `invite`-only registration without seeded team accounts.

```sh
docker compose ps
docker compose logs --tail=100 app
npm run doctor
docker compose down
```

Stopping preserves records. `docker compose down -v` deletes volumes; do not use it to fix a password error on a database containing needed data. PostgreSQL initializes its password only on first creation. Changing `.env` later does not change the password in an existing database. See the non-destructive repair in RUNBOOK.md.

## Production Docker deployment

A hostname is needed when you choose your server. Generate a separate configuration:

```sh
node scripts/setup.mjs --production --domain projects.example.com --admin-email owner@example.com
docker compose --env-file .env.production -f compose.production.yaml build
docker compose --env-file .env.production -f compose.production.yaml up -d
```

Point DNS at the server and allow ports 80 and 443. Read `.env.production` locally, configure Postmark and other services as described in [PROVIDERS.md](PROVIDERS.md), and protect this file. Production requires HTTPS, a non-superuser database role, strong bootstrap credentials, password rotation and administrator MFA. Fresh production databases contain no demo records. Changing the bootstrap setting never resets an existing account.

Attachments require an antivirus service in production. Set `CLAMAV_HOST=antivirus` and add `--profile attachments` before `up`. The scanner requires about 2 GB additional memory; uploads are refused until it is available. Backups stay on the Docker host unless you configure off-site replication.

## Development

```sh
npm ci
node scripts/setup.mjs
docker compose -f compose.yaml -f compose.dev.yaml up -d db
```

Export `APP_ENV=development`, `APP_URL=http://localhost:3000`, `PGHOST=127.0.0.1`, `PGPORT=5432`, `PGUSER=projectflow`, `PGDATABASE=projectflow`, `PGPASSWORD` and `APP_ENCRYPTION_KEY` from your local configuration. Then run `npm run dev` and open http://localhost:3000. Node does not implicitly load `.env`; Compose reads it for interpolation. esbuild watches frontend assets; tsx watches the API. `npm run build` produces `build/`; `npm start` serves it.

## Verification

```sh
npm ci
npm audit --audit-level=high
npm run test:stack
```

The stack runner creates disposable PostgreSQL/Mailpit services, fixture providers, and test records; it does not use the application database. Browser checks run when Chromium is installed (`TEST_BROWSER_PATH` can select it). See TESTING.md for scope and limitations. The Dockerfile supports building on the deployment machine; no prebuilt image is required.

## Timesheets and approvals

The Timesheets page shows only the signed-in user's own entries and CSV export. Choose a week beginning Monday. Draft and returned weeks allow adding, editing, and deleting entries; submission locks the week. Managers and administrators use the separate **Timesheet approval queue** to inspect submitted entries/hours and approve or return them with notes. Reviewers see submissions across their organization; the app does not currently model individual reporting-manager relationships. Nobody can approve their own submission. Returned weeks become editable and can be resubmitted. Approved weeks remain locked.

Members and viewers have a personal overview based on their assignments. Administrators and managers retain the team overview. Shared project boards remain available according to project access.
