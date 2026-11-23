# PRD coverage and release limits

This candidate implements the following usable modules:

| Area | Implemented |
| --- | --- |
| Identity | Login, invitation registration, password rotation/reset, email verification, TOTP MFA and recovery codes, session revocation, OIDC/PKCE, expiring personal API tokens |
| Administration | Organizations, scoped roles, account activation, invitations, teams, project team access, audit history, organization working hours/settings |
| Projects/issues | Templates, private/workspace visibility, project membership, atomic issue IDs, CRUD/clone, optimistic concurrency, parent hierarchy, dependency cycles, custom fields, checklists, watchers, Markdown, protected attachments |
| Planning | Board, ranked backlog, bulk updates/import, project sprints/carryover, releases, milestones, date-based Gantt and dependency critical path |
| Work/resources | Work logs, capacity, allocations, leave, holidays, submitted/approved timesheets with locking and no self approval |
| Reporting | Configurable dashboard widgets, basic velocity/effort/lead-time reports, safe query language, saved filters, CSV export |
| Automation | Event-driven rules with conditions, assign/priority/comment/transition actions, owner authorization, workflow gates, bounded execution and history |
| Workflow | Custom statuses/categories, transitions, required fields, minimum roles, approvals, WIP limits, workflow versions/restore |
| Notifications | Postmark delivery queue, SMTP fallback, assignment/watcher notifications, preferences, encrypted payloads, retry/dead-letter, authenticated delivery/bounce webhooks |
| AI | AWS Bedrock Converse proposals from scoped project records, JSON validation, explicit confirmation before single-use apply, configurable guardrails |
| Billing | Stripe and Razorpay hosted subscription checkout, configured plans/seats, signed/idempotent webhooks, payment history, management/cancellation |
| Integrations | OIDC, personal REST tokens, signed outgoing webhooks with SSRF defenses, session-scoped SSE updates |
| Operations | Non-root/read-only app image, HTTPS proxy, least-privilege DB, checksummed migrations, persistent rate limits, metrics, encrypted database/upload backup, health checks |

## Outstanding PRD requirements

These remain incomplete and must not be advertised as shipped:

- Full Jira parity, native GitHub/GitLab/SAP and other named connectors, marketplace/plugin SDK, SCIM, SAML, granular permission schemes and multi-organization account switching.
- Formula/lookup/dependent custom fields, advanced issue-type schemes, file versioning and S3/object-storage support.
- Complete historical burndown/burnup/CFD and financial/business-intelligence reporting. Legacy records cannot supply missing historical transitions.
- Scheduled automation, arbitrary external API actions, autonomous AI execution, comprehensive forecasting and every PRD AI scenario.
- Localization of the whole interface, full keyboard/screen-reader accessibility audit, formal security penetration testing, sustained production-scale and failover testing.
- Managed off-site backup replication, verified recovery on your actual hosting platform, HA database design and zero-downtime schema rollout.

## Practical limits

The workspace snapshot is capped at 5,000 issues/worklogs; AI context is capped at 100 authorized issue records. Bulk/import operations accept up to 100 issues. Comments/history expose cursor pagination (the detail panel initially shows up to 200). Organizations have one account membership each; usernames, emails and project keys are globally unique. The critical path uses calendar dates and requires complete date inputs. Uploads use a single shared Docker volume, so multi-host deployment needs storage changes.

Production deployment requires operator configuration, real-provider sandbox validation, restore drills and security review. Passing local tests establishes the tested behavior, not a guarantee of production readiness or full PRD completion.
