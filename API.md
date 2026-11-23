# REST API v1

Base path `/api/v1`. JSON errors use `{ "error": "message", ... }`. Validation is 400, authentication 401, authorization 403, missing resources 404, concurrency conflicts 409, rate limits 429. Requests have a response request ID for log correlation. Browser writes must originate from APP_URL. Workspace access requires a session cookie or an appropriately scoped Bearer personal token; account/security actions require an interactive session. Organization and project access are enforced server-side.

| Area | Routes |
| --- | --- |
| Identity | `/auth/login`, `/auth/register`, `/auth/me`, `/auth/logout`, `/auth/password`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/mfa/*`, `/auth/sso/*` |
| Snapshot | `GET /state`; issue/worklog limit metadata included |
| Issues | `GET /issues?project=&status=&assignee=&q=&limit=&offset=`, `POST /issues`, `GET/PATCH/DELETE /issues/:id`, `POST /issues/:id/clone` |
| Collaboration | `/issues/:id/comments`, `/issues/:id/history`, `/issues/:id/checklist`, `/issues/:id/watch`, `/issues/:id/attachments` |
| Clients | `POST /clients` (name), `PATCH /projects/:id/client` (clientId). The state endpoint includes visible clients and project client IDs. New projects require a clientId from the same organization. |
| Projects | `POST /projects`, `/projects/:id/members`, `/projects/:id/workflow`, `/projects/:id/fields`, `/issues/:id/links`, `/projects/:id/timeline`, `/issues/:id/reorder` |
| Planning | `/sprints`, `/sprints/:id/start`, `/sprints/:id/complete`, `/releases`, `/worklogs`, `/timesheets`, `/capacity`, `/allocations`, `/leave`, `/holidays` |
| Organization | `/organization`, `/teams`, `/admin/users`, `/admin/invites`, `/admin/audit`, `/admin/mail`, `/admin/organizations` |
| Extensions | `/automations`, `/search`, `/dashboards`, `/projects/:id/reports`, `/ai/status`, `/ai/propose`, `/ai/:id/apply`, `/integrations/*`, `/account/*`, `/billing/*` |
| Streaming | `GET /events` with browser session; workspace_changed invalidation events |
| Operations | `GET /healthz` outside API prefix, `GET /metrics` with deployment metrics token |

The TypeScript route schemas in `server/` define exact request bodies and authorization. Tests provide executable examples. This is a route overview, not a complete OpenAPI specification; do not generate clients from this table alone.

Issue creation example (assignee must be a real authorized member ID):

```json
{"project":"WEB","title":"Improve navigation","description":"Acceptance criteria…","type":"Story","status":"To do","priority":"High","assignee":6,"points":3,"due":"2026-12-01","sprintId":null}
```

`PATCH /issues/:id` accepts partial fields and optional `expectedVersion` to prevent overwriting a concurrent change. Status names and required custom fields depend on the project's published workflow. Dates use YYYY-MM-DD. IDs cannot be changed. Assignee IDs come from the scoped workspace snapshot. Work logs cannot exceed 24 hours per member/day and are locked by submitted/approved timesheets.

Comments/history support `?before=ID` cursor pagination (100 items). The detail snapshot initially caps them at 200. Issue list pages cap at 200. Bulk/import accepts at most 100 issues. Tokens have read/write scopes and an expiry; never put a token in a URL. Provider webhooks use their own signature or Basic authentication as specified in PROVIDERS.md.

## Timesheet ownership (rc.2)

`GET /state` returns only the signed-in user's individual worklogs. Shared issue total-hours and authorized project reports remain team aggregates. `PATCH /worklogs/:id` accepts partial `date`, `hours`, `description`; `DELETE /worklogs/:id` removes an entry. Both require ownership, current project write access, and unlocked source/destination weeks; daily totals cannot exceed 24 hours.

`GET /timesheets/week/:week` returns personal entries with client, project, task, billable status and a revision. `PUT /timesheets/week/:week` takes that revision and changed cells. Each cell identifies the client, project, task (issue ID) and day (0 for Monday through 6 for Sunday). Zero hours clears the cell. New cells require the project's current client. Updates apply together and reject stale revisions or locked weeks.

`GET /timesheets` lists your submissions. `GET /timesheets?scope=review` is the organization manager/admin queue of other users' submitted weeks. `GET /timesheets/:id` returns authorized entries and totals for review. `POST /timesheets` submits a nonempty Monday-based week; repeat submission of a locked week returns 409. `PATCH /timesheets/:id` accepts `approved` or `rejected` plus notes and prevents self approval. Submission and entry edits share a database advisory lock. Returned (`rejected`) weeks can be edited and resubmitted.
