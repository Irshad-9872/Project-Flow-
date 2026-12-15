# Provider configuration

Put credentials only in the deployment environment or protected `.env.production`, never in source control or frontend code. Recreate app after editing settings. Provider modules remain unavailable when required configuration is absent.

## Postmark

Verify a sender/domain in Postmark, configure SPF/DKIM, then set `EMAIL_PROVIDER=postmark`, `EMAIL_FROM=ProjectFlow <notifications@example.com>`, `POSTMARK_SERVER_TOKEN` (server token, not account token) and `POSTMARK_MESSAGE_STREAM=outbound`.

Configure delivery, bounce, spam complaint and subscription-change webhooks at `https://YOUR_DOMAIN/api/v1/email/postmark/events`, using HTTP Basic authentication matching `POSTMARK_WEBHOOK_USERNAME` and `POSTMARK_WEBHOOK_PASSWORD`. Setup generates the webhook password. Require HTTPS. Never paste the authenticated URL into shared tickets.

Invite a test user and assign them a task. Check the administration mail queue and Postmark activity, then test a bounce. Assignment and watched-issue/comment updates are queued; users must have a verified email, notifications enabled, an active account and current project access. Durable retries do not guarantee exactly-once delivery if a provider accepts a request immediately before the connection fails. Monitor failed jobs. SMTP can be used separately for local development with Mailpit; do not send real customer messages through a test mailbox.

## AWS Bedrock gateway

Set `AWS_REGION` and `BEDROCK_MODEL_ID` to an authorized model or inference-profile ID supporting the Converse API. Prefer an IAM workload role with least-privilege `bedrock:InvokeModel` access to the selected model/profile. Otherwise supply `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and optional `AWS_SESSION_TOKEN` using your host's secret management.

Optional `BEDROCK_ENDPOINT_URL` selects an HTTPS Bedrock-compatible Converse gateway. Requests use the native AWS SDK/Converse protocol and AWS authentication; an OpenAI-compatible gateway is a different protocol and is not supported by this adapter. Configure the gateway's TLS trust and AWS authorization on the host. The default is the regional AWS endpoint. Optional `BEDROCK_GUARDRAIL_ID` and `BEDROCK_GUARDRAIL_VERSION` attach a guardrail.

Validate the chosen model in staging. Project data and the user's prompt are sent to the configured service. The UI displays a proposal; a user must confirm writable ticket proposals. Other analyses are advisory. Model access, quotas, costs, guardrail behavior and data-handling requirements are your deployment configuration; the local fixture does not establish live model compatibility.

## Stripe and Razorpay

Both providers are available. Configure only the accounts you intend to offer. Create recurring per-seat plans/prices for professional/business/enterprise tiers; the server looks up provider IDs and does not accept a client-supplied price.

Stripe: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_PROFESSIONAL`, `STRIPE_PRICE_BUSINESS`, `STRIPE_PRICE_ENTERPRISE`. Endpoint: `/api/v1/billing/webhook/stripe`. Subscribe to checkout.session.completed, customer.subscription.created/updated/deleted and invoice.paid/payment_failed. Enable the Stripe customer billing portal.

Razorpay: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_PLAN_PROFESSIONAL`, `RAZORPAY_PLAN_BUSINESS`, `RAZORPAY_PLAN_ENTERPRISE`. Endpoint: `/api/v1/billing/webhook/razorpay`. Subscribe to subscription.activated/charged/resumed/cancelled/halted/paused/completed. Default subscription cycle count is 120; change server configuration if needed.

Use sandbox keys first. Verify successful checkout, renewal, failure, cancellation, duplicate webhook and seat limits with each real provider. Signatures are mandatory. `BILLING_ENFORCE=false` permits workspace use without paid billing during evaluation; enable it only after verifying your plans and webhook flow. Full tax, refund, proration and accounting workflows remain managed in the provider dashboard.

## Microsoft Entra ID (MSAL) SSO

Single Sign-On uses `@azure/msal-node` with Authorization Code + PKCE alongside standard username/password login. Set `MSAL_CLIENT_ID`, `MSAL_TENANT_ID` (your Azure AD tenant ID, or `common` / `organizations`), and `MSAL_CLIENT_SECRET` (optional for public PKCE clients), plus optional `MSAL_ORGANIZATION_ID` (default `1`) and `MSAL_AUTO_PROVISION` (`true`/`false`, defaults to enabled when `REGISTRATION_MODE=open`). Register the exact Web redirect URI `http://localhost:8080/api/v1/auth/sso/callback` (or `https://YOUR_DOMAIN/api/v1/auth/sso/callback` in production). Existing workspace users whose email matches their Microsoft email are automatically linked on first SSO sign-in and can continue signing in with either Username/Password or **Sign in with SSO**. Legacy `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, and `OIDC_ISSUER_URL` environment variables also work as fallbacks. MFA remains enforced for administrators when enabled.

## Outgoing webhooks and REST

An organization admin can configure HTTPS webhooks in Integrations. Copy the signing secret when displayed and verify the HMAC over the received body. Private, loopback, metadata and redirected targets are rejected. Use a public staging endpoint to verify delivery and retries. Personal REST tokens are created in the API Tokens page, displayed once, expire and inherit the owner's organization/project permissions. Treat them as secrets.
