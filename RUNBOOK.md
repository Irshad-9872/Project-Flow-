# Deployment and recovery runbook

Use the production Compose file on a dedicated Docker host. This is a single-host candidate, not a highly available service. Before commercial launch, review FEATURES.md gaps and complete real-provider, security, load and recovery checks appropriate to your deployment.

## First deployment

1. Install Docker/Compose and Node 22.12+ for setup. Choose a domain and point DNS at the server. Allow inbound 80/443; keep database and application ports private.
2. Run the production setup command in README.md. Preserve `.env.production`, especially `APP_ENCRYPTION_KEY`, database passwords and `BACKUP_ENCRYPTION_PASSWORD`, in a separate secure recovery location. Losing the app key makes stored MFA secrets and queued encrypted jobs unreadable. Losing the backup password makes backups unrecoverable.
3. Configure Postmark, Bedrock, Stripe/Razorpay and OIDC using PROVIDERS.md. Build and start the production Compose project. Review app and proxy logs without sharing secrets.
4. Sign in as admin with the generated bootstrap password, rotate it, enroll an authenticator and save recovery codes securely. Invite a second administrator. Validate permissions using separate member/viewer accounts.
5. Verify invitations, assignment emails, MFA recovery, provider sandbox flows, webhook delivery, metrics and a full restore on a separate test database. Configure off-site backup copies and alerting.

Production Compose uses a different database volume from development. To migrate existing data, take and verify a backup, restore into the production database as the app role and migrate the uploads together. Do not point a public deployment at the development superuser database. Migrations run on startup under advisory locks and check stored checksums. Never edit a migration already applied to a real deployment.

## Database password mismatch (28P01)

Changing POSTGRES_PASSWORD in `.env` does not update an initialized PostgreSQL volume. Keep the existing database. For the development Compose database, run:

```sh
docker compose exec db psql -U projectflow -d projectflow
```

At the psql prompt enter `\password projectflow`, then enter the password from your local `.env` twice (input is hidden). Exit with `\q`, then:

```sh
docker compose up -d --force-recreate app
npm run doctor
```

On production, connect with `docker compose --env-file .env.production -f compose.production.yaml exec db psql -U postgres -d projectflow` and use the same interactive `\password projectflow`. Keep POSTGRES_PASSWORD synchronized with the app role, and DB_ADMIN_PASSWORD with the postgres role. Shell environment variables override Compose env-file values; remove stale shell overrides. DATABASE_URL is optional: Compose passes PGHOST/PGUSER/PGDATABASE/PGPASSWORD directly. Do not put localhost in a container's database URL; the service hostname is `db`.

## Backups

The backup service creates paired `.dump.enc` and `.uploads.tar.enc` files plus `last-success` under BACKUP_DIRECTORY (default ./backups), daily with 30-day local retention. It uses AES-256-GCM and a password-derived key, pg_dump custom format, and an advisory lock shared with attachment mutations. Monitor backup service health and `last-success`; an existing file alone does not establish that a recent backup succeeded. Replicate completed encrypted pairs off-site and keep encryption settings separately.

Force a backup using the same production Compose arguments:

```sh
docker compose --env-file .env.production -f compose.production.yaml run --rm backup --once
```

## Restore drill

Restore first onto a separate host/empty test database. Keep the matching timestamp pair together. Stop application writes before replacing live database/uploads. Preserve the old volumes until verification succeeds.

To decrypt within the backup image (outputs must not already exist):

```sh
docker compose --env-file .env.production -f compose.production.yaml run --rm backup --decrypt /backups/TIMESTAMP.dump.enc /backups/restore.dump
docker compose --env-file .env.production -f compose.production.yaml run --rm backup --decrypt /backups/TIMESTAMP.uploads.tar.enc /backups/restore.uploads.tar
```

The command exits unsuccessfully and deletes its plaintext output if authentication fails. Use PostgreSQL 17 pg_restore with `--exit-on-error` into a fresh database owned by projectflow; extract the uploads tar into an empty uploads volume and set ownership to the runtime node user (UID 1000). Keep APP_ENCRYPTION_KEY identical to the source deployment. Start the app and verify accounts, projects, comments, work logs, file download and MFA. Delete plaintext recovery files securely according to host/storage policy. Do not run restore against an occupied database without an approved recovery plan.

## Monitoring, updates and rollback

`/healthz` tests database reachability. `/metrics` requires Bearer METRICS_TOKEN. The optional observability profile starts local-only Prometheus/Grafana; provision dashboards, storage retention and external alerts for availability, job failures, disk space, backup age and provider errors. Never publish those ports directly without authentication/TLS.

Before an update, test a restored copy, record image digest and save database/uploads backups. Build/tag the candidate and check migration changes. Reverting the image alone may be incompatible after a schema change; recovery can require restoring the matching backup pair. Review Node/Postgres/base-image updates regularly. Logs contain request IDs and errors but should still be protected. Rotate provider credentials through the environment; encryption-key rotation needs a dedicated data-reencryption migration and is not an env-only operation.
