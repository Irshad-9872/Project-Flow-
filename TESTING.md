# Verification

Use Node 22.12+, Docker Compose v2, OpenSSL, and Chromium for the full suite:

```sh
npm ci
npm audit --audit-level=high
npm run test:stack
```

Set `TEST_BROWSER_PATH` if Chromium is not in `/usr/bin/chromium` or `/usr/bin/google-chrome`. The runner builds TypeScript/React, creates the isolated `projectflow-tests` Compose project on ports 15432/15433/18025/11025, starts fixture APIs on 18091–18093 and the app on 18081, then removes only those disposable volumes. Production tests also use 18082/18083. Do not run simultaneous copies with these ports/project names. It prints a temporary log directory at completion.

The suite covers real PostgreSQL persistence, concurrent IDs, rollback, issue lifecycle, workflow approvals and limits, dependencies, project/organization boundaries, teams, advanced automation, backlog/bulk updates, resources, authentication/MFA/tokens, SMTP delivery to Mailpit, signed billing/Postmark events, Bedrock proposal validation, OIDC PKCE, live updates, private-address webhook rejection, browser navigation/registration/Markdown, fresh least-privilege production startup, TLS secure cookies, and encrypted backup authentication/restoration.

Bedrock uses a local HTTP/2 Converse fixture; billing and OIDC use local contract fixtures. No paid inference, live checkout, external Postmark delivery or real SSO tenant is exercised. A production administrator must validate those services with the actual configured accounts. ClamAV signature updates/scanning, public HTTPS webhooks, DNS/TLS issuance, performance, accessibility, disaster recovery across hosts and independent security testing require deployment-environment checks.

`npm test` alone expects the services and environment already running; prefer the orchestrator. Tests create and mutate records. Never point them at a real application database.

The rc.2 regressions cover personal dashboard/worklog isolation between members sharing a project, owner-only draft editing/deletion, destination-week locking, reviewer entry details, return/resubmit/approve, and concurrent edit/submission serialization. To run only the timesheet checks while debugging:

```sh
npm run test:stack -- timesheets.test.mjs timesheets-browser.test.mjs
```

The large-suite fixtures clear rate-limit counters between these test files in the disposable test database. Application authentication limits remain enabled and unchanged.
