# Handoff: production roadmap status

Read this first when continuing the production-readiness work in a new session.

- **Branch:** work is merged into `main` (phase 0: PR #3, phase 1: PR #4 and the group-booking follow-up); a new branch per phase from `main`.
- **Full roadmap:** the owner keeps `PLAN.md` (private, Russian, 11 phases + 1Б). Ask for it if you need task-level detail.
- **Principle agreed with the owner:** everything at production level — no "minimal" variants.
- **Cross-team tests (2026-11-14):** 23 Playwright browser tests over every feature, an isolated test stack (`docker-compose.qa.yml`), database checks (`scripts/qa-db-checks.sh`) and the report with results, bugs and gaps: [`TEST_REPORT.md`](TEST_REPORT.md).
- **Redesign "Concept A" (2026-11-15, on `integration/phase-2-4`):** new top nav / tab bar, Discover (hero, filter bar, rails, 3:4 cards), event page, Onest font, light + dark themes from one token set. Plan and per-phase notes: [`REDESIGN_PLAN.md`](REDESIGN_PLAN.md); colour rules: [`DESIGN_TOKENS.md`](DESIGN_TOKENS.md). Backend additions: tier-aware `is_free` filter, `GET /favorites/ids/`.
- **Production deployment (2026-11-17, branch `deploy/production`):** one Azure VM with Docker Compose behind Caddy (automatic HTTPS, sslip.io first), demo payments through the emulator, Gmail SMTP, nightly backups. Runbook: [`DEPLOY.md`](DEPLOY.md). Note its data-residency warning (VM in India, KZ law wants KZ data in KZ).
- **i18n (phase 2):** the UI is translated into kk / ru / en with Transloco; see [`I18N.md`](I18N.md). Login, profile, auth service and 2FA files are still English-only (follow-up).

## Working rules

- Conventional Commits (`feat(api): …`, `fix(…)`, `style`, `refactor`, `build`, `ci`, `docs`).
- Pin third-party versions that are at least two weeks old; pin GitHub Actions by commit SHA with the tag in a comment.
- Don't open a PR unless the owner asks. Verify before every push (tests, lint, schema, build).
- Project code and docs in English (`AGENTS.md`); talk to the owner in Russian.

## Phase 0 — engineering foundation

| Step | Status | Commits |
|---|---|---|
| 0.1 daphne → gunicorn + uvicorn workers, no ignored CVEs | done | `3ac2e64` |
| 0.3 `/api/v1`, deprecated `/api/` alias, OpenAPI contract, generated TS types, CI checks, `API contract` workflow | done | `109a61c`, `0c179a8` |
| 0.2 repo tooling: ESLint + Prettier, pre-commit, gitleaks, PR title check, release-please, Renovate, SHA-pinned actions | done | `19fe845`, `f74feee`, then the 0.2 commits listed in `git log` (`build(frontend): add ESLint`, `style(frontend): format with prettier`, `ci: …`) |
| 0.4 feature flags (self-hosted Unleash, opt-in compose profile `flags`) | done | `feat(flags)`, `feat(frontend): feature flag service`, `docs: feature flags guide` — see `FEATURE_FLAGS.md` |

Phase 0 is complete.

## Phase 1 — payments (closed for the demo scope, 2026-11-12)

| Step | Status |
|---|---|
| ADR 0001 provider layer, Freedom Pay protocol spec | done |
| Provider-neutral ledger (`Payment` provider fields, `Refund`, `PaymentEvent`), state machine, `PaymentProvider` interface, mock + Stripe providers | done (Stripe provider not yet on the live path) |
| Freedom Pay emulator (`fpay-emulator/`, in compose) | done |
| Freedom Pay provider on the live single-ticket path for KZT events: checkout with QR (`pg_generate_qr`), signed result callback confirmed by `get_status3`, owner-only status endpoint, refunds through the outbox | done, demo mode against the emulator |
| Least-privilege PostgreSQL roles (`docs/DATABASE_ROLES.md`), SQL data checks (`manage.py run_sql_checks`), Kazakhstan demo data (`seed_demo_kz`) | done |
| Group bookings of KZT events through Freedom Pay with the same QR flow and refunds | done, demo mode against the emulator |

**Scope decision (owner, 2026-11-12):** the project has no Freedom Pay merchant account or API keys and no Stripe account yet, so phase 1 is closed with payments running against the emulator (KZT) and Stripe mock mode (other currencies). The following work waits for a real acquirer account and its documentation, and will be planned against the real API then:

- Stripe moved onto the provider layer, contract migration (drop the legacy `stripe_*` fields), full Stripe event set (`charge.refunded`, disputes, async failures);
- provider routing rules and circuit breaker, reconciliation job and daily provider statement matching;
- fiscal receipts (OFD), Kaspi, the items marked UNVERIFIED in `docs/payments/freedompay-protocol.md`;
- the open review findings (2026-11-11) on the legacy Stripe path, listed in `docs/reports/backend-payment-test-report.md`.

The defense demo script is `docs/DEMO.md`; test reports are in `docs/reports/`. Next per the roadmap: phase 1Б (commission, ledger, payouts, with 2FA from phase 4) and phase 2 (communications).

## Phase 2 — communications: notifications (branch `phase-2/notifications`, 2026-11-13)

| Step | Status |
|---|---|
| One notification service (`backend/notifications/`): in-app row + email job in the business transaction, per-type email preferences | done |
| HTML + plain-text emails, e-ticket with the ticket QR inline (cid), `send_email` with HTML, attachments and a safe header allow-list | done |
| Triggers: ticket purchased, free registration, payment failed, every refund (incl. automatic late/duplicate/mismatch Freedom Pay refunds), refund request + resolution, date/venue change, cancellation, waitlist offer, group booking confirmed/claimed, organizer messages | done |
| 24-hour reminders, idempotent (`SentReminder`), run by the worker every minute and by `manage.py send_event_reminders` | done |
| Preferences API `GET/PATCH /api/v1/auth/profile/notifications/` and page `/profile/notifications` | done |
| SMTP configuration for the demo (Mailtrap / Gmail app password / Brevo) | documented in `.env.example`; needs the owner's credentials |
| Follow-up (`phase-2/notifications-followup`, 2026-11-15): notifications in the user's language (en/ru/kk), one-click unsubscribe (RFC 8058) + `/unsubscribe` page, 2-hour reminder, review request email after the event | done |
| PDF ticket, web push, SMS | open (see `NOTIFICATIONS.md`) |

Details: `docs/NOTIFICATIONS.md`. The seed data (`seed_data`) creates one pending registration without a hold deadline, which `run_sql_checks` reports as `stale_holds` (pre-existing, not caused by notifications).

### Owner actions still required (GitHub settings, cannot be done from code)

1. **Settings → Actions → General → "Allow GitHub Actions to create and approve pull requests"** (release-please opens its release PR).
2. **Install the Renovate GitHub App** on the repository.
3. **Branch protection on `main`**: PR required; required checks (the check-run names GitHub shows): `backend`, `frontend`, `docker`, `e2e`, `search-image`, `api-changes`, `PR title`, `gitleaks`, `pre-commit`. Renovate runs with `platformAutomerge`, which merges immediately if no checks are required; without branch protection set `platformAutomerge` to `false` in `renovate.json`.
4. PRs opened with the default `GITHUB_TOKEN` (release PRs) do not trigger other workflows; to run required checks on them, give release-please a PAT or GitHub App token via its `token` input.
5. First release: the repo has no tags. Tag the baseline `v1.0.0` after merging to `main` (or set `bootstrap-sha` in `release-please-config.json`), otherwise the first release PR walks the whole history.
6. Locally, once per clone: `pre-commit install` (hooks: ruff, whitespace/EOF/yaml/json, gitleaks, ESLint, Prettier, Conventional Commits) and `npm ci` in `EventHub/frontend`.

### Notes for later phases

- Database tables live in one PostgreSQL schema per domain (`identity`, `events`, `bookings`, `payments`, `jobs`, `notifications`, `platform`; `public` keeps only extensions), moved automatically on `migrate`. A new Django app must be added to `APP_SCHEMAS` in `backend/common/db_schemas.py` (a test fails otherwise); layout, rollback and the DataGrip refresh tip are in `DATABASE_SCHEMAS.md`.
- `requirements*.lock` are updated by Renovate as plain pins (its `pip-compile` manager cannot read `uv pip compile --python-platform` headers); regenerate with the command in the lock header after changing `requirements.txt` by hand.
- The `GITLEAKS_VERSION` and SHA-256 in `.github/workflows/gitleaks.yml` are not tracked by Renovate; bump them together with the pre-commit hook revision.
- `.gitleaks.toml` allowlists exactly one false positive (`LinkedinIcon` in `footer/brand-icons.ts`); never allowlist a real secret, rotate it.
- ESLint runs typed linting (`strictTypeChecked`); `.git-blame-ignore-revs` lists the bulk-format commits.
- Feature flags are opt-in locally (`COMPOSE_PROFILES=flags`, `UNLEASH_ENABLED=1`); the default stack and the e2e job do not start Unleash. Every flag has a safe default in `featureflags/registry.py` and an owner and removal date.

## Phase 4.1 — two-factor authentication (branch `phase-4/2fa-frontend`, on top of `phase-4/two-factor-auth`; not merged)

Design: `docs/adr/0002-two-factor-authentication.md` (with Amendment 1, email codes).

| Step | Status |
|---|---|
| Backend: TOTP, passkeys (WebAuthn), recovery codes, challenge/enrollment tokens, step-up (`mfa_at` in the JWT), role enforcement, admin second step, `mfa_reset` | done (`8102315`) |
| Backend: email codes as a factor (login, enrollment, step-up), `MFA_EMAIL_ALLOWED_FOR_REQUIRED_ROLES` switch, passkey rename | done |
| SPA: sign-in second step (authenticator, email code with resend countdown, passkey via `@simplewebauthn/browser`, recovery code), guided enrollment with recovery codes shown once | done |
| SPA: step-up interceptor + "Confirm it's you" dialog (retry once), Profile → Security page (`/profile/security`) | done |
| E2E browser test signs the organizer in with a seeded TOTP secret (`DJANGO_SEED_MFA_TOTP_SECRET` / `E2E_MFA_TOTP_SECRET`) | done |

Open: production should set `MFA_EMAIL_ALLOWED_FOR_REQUIRED_ROLES=0` and a real `MFA_ENCRYPTION_KEY`; session/device management and new-device alerts (PLAN 4.1 next item); passkeys were tested by unit tests only (no WebAuthn authenticator in the automated runs). Demo steps: `docs/DEMO.md` section 6.

## Organizer dashboard rebuild (branch `feat/organizer-dashboard-fixes`, 2026-11-21)

Contract and behaviour: [`ORGANIZER_DASHBOARD.md`](ORGANIZER_DASHBOARD.md). Found on prod: an organizer with 16 events saw 12, a 500 at sign-in read as "wrong password", and "Duplicate", the activity feed and the trend were placeholders.

| Step | Status |
|---|---|
| Prod: Postgres connections leaked under ASGI (`CONN_MAX_AGE=60`); default is now 0 | done, deployed (PR #11) |
| SPA: one `errorMessage` helper picks the text by HTTP status (offline / 429 with Retry-After / 5xx / domain 4xx) in every form | done |
| API: `organizer/dashboard`, `organizer/events` (tabs, search, SQL sort, paging), `organizer/activity` (keyset cursor); clone copies check-in lists and indexes; `stats` check-in rate fixed; CORS exposes `Retry-After` | done |
| SPA: dashboard rebuilt (summary with a real trend, tabs in the URL, "Show more", real duplicate, activity feed, accessible menu, moderation queue paged); My Events and admin moderation paged; one event-status module | done |
| Tests: backend 700, frontend 482, browser e2e 27 / 27 including `dashboard.e2e.ts` | done |

Open: phase 2 of the dashboard (features list in the owner's notes): sales chart, payouts view, day-of-event live check-in, calendar view, attendee messaging by segment.

Dashboard batch A migration note (branch `feat/dashboard-batch-a`): `payments/0008_payment_paid_at` adds `Payment.paid_at` (index `payment_paid_at_idx`) and backfills completed / refunded / disputed payments (earliest processed `paid` `PaymentEvent`, else `created_at`); `bookings/0004_booking_confirmed_at` adds `Booking.confirmed_at` and backfills it (the booking payment's `paid_at`, else `created_at`). Both reverse cleanly (the data steps are no-ops). Release N (batch A) adds and fills the columns; code writes them. Release N+1, once N is deployed and no rollback below N is possible: re-run the backfill, then add CHECK `payment_paid_at_when_paid` (and the booking equivalent). There is no CHECK in N, and readers fall back to `created_at` for a paid row without the timestamp, so a code-only rollback to the previous release is safe. `organizer/sales` counts revenue on these timestamps.

Analytics report and charts (branch `feat/analytics-excel-report`, 2026-12-03): `GET events/{id}/analytics/export/?lang=en|ru|kk` returns the per-event analytics as an `.xlsx` with four sheets and native Excel charts (no 2FA step-up: no personal data); the analytics page adds an Excel export button, a tickets/revenue toggle with a table fallback, a ticket-mix donut and a capacity/attendance bar. Contract in [`ORGANIZER_DASHBOARD.md`](ORGANIZER_DASHBOARD.md#analytics-report-get-eventsidanalyticsexportlangenrukk). The PR needs the `breaking-api` label: `export-attendees/` now declares `.xlsx` instead of the `text/csv` it never returned.

Defense polish (2026-12-04): PR #23 made the dependency audits on `main` green and fixed the attendee Excel export on prod (blob downloads now open the 2FA step-up dialog); deployed frontend-only. Event photo gallery (branch `feat/event-gallery`): up to 6 photos per event (`EventImage`, WebP large + thumbnail, EXIF stripped), carousel on the event page, cover thumbnails on cards, photo manager in the event form, migration `events/0019_eventimage`; 296 free-licensed photos for the 76 demo events (`seed_event_photos`, credits in [`PHOTO_CREDITS.md`](PHOTO_CREDITS.md)). Contract: [`EVENT_GALLERY.md`](EVENT_GALLERY.md); seeding on prod: [`DEMO_DATA.md`](DEMO_DATA.md#event-photos). Known gap: `prod-backup.sh` dumps the database only, so uploaded media (gallery photos, avatars) are not backed up.

## Next phases (summary of PLAN.md)

1. Payments: `PaymentProvider` layer (move Stripe into it), Freedom Pay provider + protocol-compatible **emulator** (CI/demo), method selection by currency, reconciliation job, missing Stripe events. Freedom Pay test credentials are pending (owner wrote to them). `freedompay.kz` is blocked by the cloud session's network policy.
1Б. Platform commission + **double-entry ledger** + organizer payouts (agency model, IBAN profile with 2FA-protected changes, weekly payouts, bank registry export, agent reports). Note: today `Event.service_fee_percent` is set by organizers — the platform commission must be admin-controlled.
2. Buyer emails — done on `phase-2/notifications` and `phase-2/notifications-followup` (e-ticket with QR, cancellation, refunds, 24 h + 2 h reminders, review requests, preferences, one-click unsubscribe, emails in en/ru/kk; see `NOTIFICATIONS.md`); still open: ticket PDF, web push, SMS.
3. Legal & personal data (KZ law): offer, privacy policy, consents, data export/deletion, retention.
4. Security: TOTP + passkeys, tamper-evident audit log, SAST/DAST/Trivy/SBOM/cosign.
5. Infra: **Yandex Cloud kz1**, Terraform, Managed Kubernetes, Helm, Argo CD, canary (Argo Rollouts), preview envs, managed PostgreSQL (check pgvector), backups + restore tests, DR drills.
6. Observability: Prometheus stack, Loki, Tempo/OpenTelemetry, GlitchTip, SLOs (Sloth), runbooks, status page.
7. Load (k6) + chaos tests; 8. Product (i18n ru/kk/en, offline PWA scanner, Wallet); 9. Code quality; 10. Defense prep; 11. Product documentation (MkDocs, Diátaxis).

## Decisions already made (don't relitigate)

Transactional outbox in Postgres instead of Celery; no Kafka; Redis stays (channels, throttling, waiting room); uvicorn instead of daphne; API versioned under `/api/v1` with the committed `openapi.yaml` as the contract; Freedom Pay for KZT, Stripe for other currencies; Yandex Cloud kz1 for data residency.

## Verify locally

```bash
# Backend (PostgreSQL 16 + pgvector and Redis running)
cd EventHub/backend
export DJANGO_DEBUG=1
python manage.py test --noinput            # includes the schema drift test
ruff format --check . && ruff check .      # ruff==0.17.1
python manage.py makemigrations --check --dry-run
python manage.py spectacular --file openapi.yaml --validate --fail-on-warn   # after API changes

# Frontend
cd EventHub/frontend
npm run lint && npm run format:check
npm run api:types && npm test && npm run build
E2E_BASE_URL=http://localhost:4200 npx playwright test   # against `docker compose up`
```
