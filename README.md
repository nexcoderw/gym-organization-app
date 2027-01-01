# NEXCODE Gym Manager

Organization-manager frontend foundation for the NEXCODE Gym platform. Next.js owns the manager UI
and explicit BFF adapters. NestJS owns authentication, organization/branch memberships, effective
permissions, entitlements and business policy. `gym-db` owns every Prisma schema and migration.

The first owner-portal slice provides fragment-only invitation handoff, purpose-scoped enrollment,
existing-owner authentication, atomic invitation acceptance, separate owner sessions, and a minimal
organization dashboard. The memberships workspace adds tenant-scoped plan listing, creation,
editing and soft archival with CSRF-protected same-origin BFF routes and optimistic concurrency.
The members workspace shows profiles, editable contact details, paginated plan history and
confirmation-based archival. New member creation is initiated from Payments, where it is combined
with plan registration and payment in a single backend transaction. Validation is inline and
command outcomes use toasts.

Member BFF operations are `GET/POST /api/members`, `GET/PATCH/DELETE /api/members/:memberId`,
and `GET /api/members/:memberId/subscriptions`. Mutations validate exact Origin and owner CSRF;
profile edits and archival forward the latest quoted `updatedAt` as `If-Match`. The BFF never
accepts an organization ID. Nest enforces live owner authorization and gym isolation. DELETE archives,
not erases: history and unique contact keys remain, and current/future registrations block archival.
Renewal and cancellation controls are not included in this frontend slice. Plan prices shown in
history are snapshots, not payment receipts or period-multiplied charges.
The browser talks only to same-origin BFF routes; it never receives the
upstream API origin or stores invitation/session tokens in Web Storage.

Membership plans, members and payments use tenant-scoped server-side status/date filters and ordering.
Members use numbered pagination with 20 profiles per page and a filtered total for direct first/last
page navigation. Other lists retain bounded cursor pagination. Member registration dates and payment
transaction dates can be filtered by inclusive Africa/Kigali calendar days. Search filters only rows
loaded in the manager; visit another page to search its members. Server-side filters and ordering apply
to the full matching gym dataset before each page is returned.

The Payments workspace lists gym-scoped ledger entries with status, method, membership-plan, date and
order filters, searches by member, receipt or provider reference, and opens read-only details. Selecting
multiple plans matches payments allocated to any selected plan, including archived plans.
Each amount includes a status label. Receipt details distinguish pending records from confirmed
payments and show the original amount plus each refund's status, amount and recorded date.
The existing-member picker uses the members route's default page size of 20 and follows its cursor.
The New payment form accepts a new or existing member, active plan, start date, duration, method,
provider reference when required and optional note. Nest calculates the inclusive end date and
snapshots the plan's full price. `POST /api/payments/registrations` validates exact Origin, owner
CSRF and a UUID `Idempotency-Key`; the browser cannot select a gym or set a payment amount. The
existing `GET/POST /api/payments` and `GET /api/payments/:paymentId` routes remain available, but
the new form uses the atomic registration route. Unchanged retries reuse the key and payment time.
Cash is confirmed immediately; external methods remain pending until verified. Void and refund
controls are not part of this frontend slice.

Before submission the form stores one UUIDv7 reference in session storage, partitioned by an
opaque digest of the current user and gym. The timestamp in the UUID restores the original
request time. No form values, receipt, session credential or provider details are persisted.
Blocked storage prevents submission. Closing the tab or clearing its storage can lose recovery.

After an interruption or same-tab reload, use **Check payment status**. The fixed
`POST /api/payments/registrations/status` route checks Origin, owner CSRF and the UUID body,
then calls `POST /api/v1/owner/payments/registrations/status` with the owner cookies.
Nest requires live gym access, payment read entitlement and matching recording user. A
validated receipt opens directly. If none is visible yet, check again or retry with the
original details. A reload requires re-entering those details. The same key and request time
are reused. Failed checks retain the reference and block submission. Deploy the API first.

The Reminders page lists memberships expiring within 14 days. An authorized gym owner can open an
editable, prefilled email for a member and explicitly submit one reminder per registration. The
fixed BFF route validates the subject and body, Origin and CSRF before forwarding to Nest. Nest
rechecks membership, tenant scope, recipient, opt-out, suppression and expiry, then queues exactly
the approved plain-text copy. A separate delivery worker sends queued manual emails through Resend;
the scheduler no longer creates automatic reminders. The upcoming list shows queued work; recent
activity distinguishes provider acceptance from inbox delivery. SMS is not enabled.

The report BFF exposes `GET /api/reports/payments/summary` and
`GET /api/reports/payments/pdf`. Both require `fromDate` and `toDate` as inclusive
Africa/Kigali calendar dates and forward only those dates to the fixed Nest owner-report endpoints.
Nest authorizes the live owner session and gym scope. The summary validates whole-RWF totals;
the PDF adapter checks the content type and signature, caps the response at 32 MiB, and returns a
safe attachment filename. Both responses are private and `no-store`. The report page accepts an
inclusive date range, server-renders validated payment totals, and offers a full, unpaginated PDF
download. An empty range makes no report request; an unavailable summary is never shown as zero.
The dashboard and report use Nest's totals. Gross includes settled payments before refunds.
Net subtracts all confirmed refunds linked to those payments, even when a refund occurs after
the selected period. Later refunds can therefore change the net total for an earlier period.

## Verified releases

Use Node.js 24.24.0 from `.nvmrc` in development, CI, the SSH session and production services.
Before rollout, confirm that the host matches the Ubuntu 24.04 x86_64 runner's native dependencies
and has Bash, tar and shasum. Protect the production environment and restrict deployments to main.

CI scans source and build output with Gitleaks, rejects high or critical npm advisories and tests
with isolated configuration. It packages the compiled output and locked dependencies once. The
deployment job downloads the run's artifact by ID. Both the runner and host check SHA-256 before
promotion. Keep runtime secrets on the host and SSH credentials in the production environment.

Set `GYM_API_BASE_URL` and `MANAGER_BASE_DOMAIN` on the service before startup. The example domain
used in CI is a placeholder for the build only.

## Local ports

| Service    | Port |
| ---------- | ---: |
| Nest API   | 3000 |
| Superadmin | 4000 |
| Manager    | 4001 |

## Human setup and verification

Use Node.js 24.24.0 and npm 10 or newer. Review `package.json` with the npm-generated
`package-lock.json`; commit them as consecutive single-file commits when their dependency data agrees.

```bash
cd /Users/dvniels/Desktop/projects/gym/app/manager
npm install
npm run format
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

Start the manager application only when local development is intended:

```bash
npm run dev
```

Then open `http://localhost:4001`. Invitation links use
`http://localhost:4001/invitations/accept#token=<opaque-token>` locally. The portal transfers the
fragment into a short-lived server challenge and removes it from the address bar. If the page is
closed or reloaded before that transfer succeeds, reopen the original email link; the cleaned URL
intentionally cannot reconstruct the secret. A temporary API outage can be retried from the same
open page because the token remains only in that page's memory. Agents do not execute these commands;
see `.agents/agent-workflow.md`.

Membership plan updates and archival use the latest `updatedAt` value as an `If-Match` precondition.
If another request changes a plan first, the manager asks the owner to reload rather than overwriting
newer data. The delete-shaped API action is intentionally presented as archival because historical
membership records remain in the database.

## Configuration boundary

The BFF adapters use server-only `GYM_API_BASE_URL` configuration. Local development uses the exact
`MANAGER_ORIGIN=http://localhost:4001`; production uses `MANAGER_BASE_DOMAIN=mucyora.rw` and accepts
only one-label organization hosts such as `soho.mucyora.rw`. The validated hostname is routing
context only—Nest still authorizes the authenticated membership for the matching stored slug.

Keep local values in `.env.development.local` and production values in `.env.production`. Do not use
`.env.local` for local URLs: Next loads it ahead of `.env.production` during `next build`, so an
`http://127.0.0.1:3000` API value would correctly fail the production HTTPS validation.

Real environment files remain ignored. Never expose the upstream API URL through `NEXT_PUBLIC_`, add
a database URL to this frontend, use a wildcard Origin value, or trust browser-selected
organization/branch context.

Production infrastructure must route `*.mucyora.rw` to this application with a matching wildcard
TLS certificate and preserve the original `Host` header. Wildcard DNS and TLS only deliver traffic;
the BFF still rejects reserved, nested and foreign hosts, and Nest still proves live organization
membership for the stored slug.

Rendered pages use a fresh Content Security Policy nonce per request so Next.js can hydrate without
allowing arbitrary inline scripts. Keep this policy in `src/proxy.ts`; a static `script-src 'self'`
header prevents the invitation client from starting and leaves the server-rendered loading state on
screen.

Dashboard revenue and report plan bars use SVG dimensions with CSS Module fills. Verify two
different nonzero values on direct loads and client navigation under the production policy.
Keep exact financial values in the accessible text alongside each chart.

## Request and error handling

JSON mutations require `application/json`. The server counts incoming bytes while reading and
cancels oversized requests at the 16 KiB limit, including streams without a length header.
Invalid JSON or UTF-8 returns 400, oversized bodies return 413 and other media types return 415.
Exact Origin and applicable CSRF checks remain mandatory. Private errors use `Cache-Control: no-store`.

The server reads up to 8 KiB for JSON conflicts and maps recognized API codes to local messages.
It discards other error bodies and uses status-based text. Only a UUID-shaped upstream request ID
may appear as a support reference. Never forward provider messages, exception details or headers.
The 64 KiB success JSON limit and separate PDF limit still apply. Run `npm test` from `app/manager`.

## Owner verification

Release with the owner MFA API and migrated DB. A password or invitation proof opens a
five-minute challenge. For first use, add the displayed setup key to a time-based authenticator
and enter its current six-digit code. Save the eight one-time recovery codes separately.
The Manager keeps challenge material in component memory. Reloading requires restarting.
For an unfinished invitation, reopen the original invitation link.

The fixed `/api/auth/mfa/verify` adapter validates the response and host-only cookie pair.
Only AAL2 sessions are accepted. Successful sign-in closes earlier owner sessions on all devices.
A saved recovery code starts authenticator replacement after password verification. Confirm the
replacement before continuing. A full report requires verification within five minutes.
If prompted, sign in again and reopen the report to retry the download.
