# ProjectFlow 3.0.0-rc.2

Timesheet ownership and approval bug-fix release, 18 November 2026.

- Personal timesheets, hour totals and CSV exports show only the signed-in user's entries. Shared project access no longer exposes other people's individual worklogs through the workspace snapshot.
- Members/viewers have a personal dashboard with their own assignments, counts, projects and logged time. Managers/admins retain the team dashboard.
- A separate organization manager/admin approval queue lists submitted weeks, owners and totals. Reviewers can inspect the actual entries and add notes before approval or returning the sheet. Self approval is blocked.
- Owners can edit dates, hours and descriptions or delete entries in draft/returned weeks. Submitted and approved weeks are locked server-side; moving an entry into a locked week is also rejected.
- Submission and edits serialize using the same owner lock. Empty weeks cannot be submitted; duplicate submission returns a conflict. Returned weeks can be corrected and resubmitted.

This update requires no new database migration. Preserve your existing `.env`, encryption key, Compose project name and database/uploads volumes. Replace source files in the existing project folder, then rebuild the app:

```sh
docker compose up -d --build app
docker compose logs --tail=30 app
```

For production, use your existing `--env-file .env.production -f compose.production.yaml` arguments. Do not run `down -v`. No changes were made directly to your Windows files or Docker database.

Provider configuration and the outstanding original PRD scope are unchanged; see FEATURES.md, PROVIDERS.md and RUNBOOK.md. This remains a release candidate.

Verification: TypeScript checks and the production frontend build passed. The complete isolated suite passed **71 tests, zero failures and zero skips**, including the member/manager browser approval cycle and concurrent edit/submission regression. No new dependencies were added. The Dockerfile is unchanged; rebuild from this source to apply the fix to your local container.
