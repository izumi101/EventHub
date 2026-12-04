# EventHub

| | |
| --- | --- |
| Course | INFT3107 Basics of Information Systems |
| Lecture time | Friday, 09:00–12:00 |
| Team number | 14 |
| Project name | EventHub — event ticketing and organizer platform |
| Live demo | <https://eventhubnow.tech/> |

## Team

| Student ID | GitHub username | Contribution |
| --- | --- | --- |
| 24B031934 | [izumi101](https://github.com/izumi101) | Team lead. Backend, frontend and database integration; payment layer with Freedom Pay QR; email notifications; production deployment; organizer dashboard and analytics; Excel analytics report; CI and code quality |
| 24B031945 | — | Payment QR integration; two-factor authentication by email, password reset and tickets (backend) |
| 24B031939 | — | Payment frontend and test report; two-factor authentication by email, password reset and tickets (frontend) |
| 24B032100 | — | Payment backend tests and test report; authentication tests; kk / ru / en languages |
| 24B030284 | — | API and PostgreSQL roles; SQL checks on real data |

Contributions follow the team's weekly task sheet. Commits and pull requests: [history](https://github.com/izumi101/EventHub/commits/main), [merged PRs](https://github.com/izumi101/EventHub/pulls?q=is%3Apr+is%3Amerged).

## What the system does

EventHub lets people find events and buy tickets, and lets organizers sell tickets and run the event day.

- **Attendees** search the catalog, pick a ticket type or a seat on a live seat map, pay by card or by QR code, and get an e-ticket with a QR code by email.
- **Organizers** create events, set ticket types, seat maps, promo codes and questions, see sales on a dashboard, download an Excel analytics report and check tickets in at the door with a phone camera.
- **Administrators** moderate events before they are published and manage the platform in the admin panel.

| Part | Technology |
| --- | --- |
| Backend | Python 3.12, Django 5.2, Django REST Framework, Channels (WebSocket), gunicorn + uvicorn |
| Frontend | Angular 21 (standalone components, signals), Tailwind CSS, Transloco (i18n) |
| Database | PostgreSQL 16 with pgvector; one schema per domain; least-privilege roles |
| Cache, realtime | Redis 7 |
| Payments | Freedom Pay (KZT, QR) through a provider layer, Stripe, a mock provider for development |
| Infrastructure | Docker Compose, nginx, Caddy (HTTPS in production), GitHub Actions CI |

## Repository layout

| End-term item | Where it is |
| --- | --- |
| Source code (`src`) | [`EventHub/backend/`](EventHub/backend/) (Django API), [`EventHub/frontend/`](EventHub/frontend/) (Angular SPA), [`EventHub/fpay-emulator/`](EventHub/fpay-emulator/) (payment gateway emulator) |
| Demo data (`seed`) | `seed_data` and `seed_demo_kz` commands in [`EventHub/backend/events/management/commands/`](EventHub/backend/events/management/commands/); data in [`demo_kz_data.py`](EventHub/backend/events/demo_kz_data.py) |
| Environment template | [`EventHub/.env.example`](EventHub/.env.example) (no real secrets) |
| Project documents | [`EventHub/docs/`](EventHub/docs/): aim, objectives, competitors, SWOT, use-case and ER diagrams in [`docs/project/`](EventHub/docs/project/) |
| AI use | [`AI_USAGE.md`](AI_USAGE.md) |
| API contract | [`EventHub/backend/openapi.yaml`](EventHub/backend/openapi.yaml), Swagger UI at `/api/v1/docs/` |

## How to run

You need Docker Desktop (or Docker Engine with Compose v2) and Git. The first build downloads PyTorch for semantic search and takes about 10 minutes.

```bash
git clone https://github.com/izumi101/EventHub.git
cd EventHub/EventHub
cp .env.example .env
docker compose up --build
```

`.env.example` is a development setup: debug mode, demo data and test payments, no real secrets. To build faster without semantic search, set `INSTALL_SEMANTIC_SEARCH=0` in `.env`.

| Address | What |
| --- | --- |
| <http://localhost:4200> | the web app |
| <http://localhost:8000/api/v1/docs/> | API documentation (Swagger UI) |
| <http://localhost:8000/admin/> | Django admin panel |
| <http://localhost:18080> | Freedom Pay emulator (test cards for QR payments) |

Demo accounts (created on the first start, local development only):

| Role | Login | Password |
| --- | --- | --- |
| Attendee | `attendee` | `password123` |
| Organizer | `organizer` | `password123` (sets up two-factor authentication at the first sign-in) |
| Administrator | `admin` | the value of `DJANGO_SEED_ADMIN_PASSWORD` in `.env`, or the password printed in the backend log at the first start |

More demo data (Kazakhstan events, buyers, payments, reviews): `docker compose exec backend python manage.py seed_demo_kz`.

Stop the stack with `docker compose down`; add `-v` to delete the database too.

### Tests

```bash
docker compose exec backend python manage.py test   # backend: 867 tests
cd frontend && npm ci && npm test                     # frontend: 688 unit tests
npx playwright install chromium && E2E_BASE_URL=http://localhost:4200 npx playwright test   # end-to-end
```

GitHub Actions runs the same checks, plus linters, OpenAPI drift and secret scanning, on every pull request.

## Demo components

| Component | Status | What is done |
| --- | --- | --- |
| 5+ functions | Works | Event catalog and event pages; ticket purchase with ticket types, promo codes and a live seat map; payments by card and by Freedom Pay QR, refunds; QR check-in at the door; organizer dashboard with a sales chart and an Excel analytics report; email notifications and reminders; two-factor authentication; waitlist and group bookings |
| Multi-language | Works | Kazakh, Russian and English UI (switcher in the header, 1,000+ keys); emails in the user's language |
| Search | Works | Keyword search over title, description and location with category, free, online, location and upcoming filters and sorting; semantic search on pgvector + sentence-transformers, falling back to keywords |
| Admin panel | Works | In-app admin dashboard (platform revenue, moderation queue for new events) and the Django admin for all data |

## Documentation

Feature specifications, runbooks and reports are in [`EventHub/docs/`](EventHub/docs/), for example [`DEPLOY.md`](EventHub/docs/DEPLOY.md), [`ORGANIZER_DASHBOARD.md`](EventHub/docs/ORGANIZER_DASHBOARD.md), [`NOTIFICATIONS.md`](EventHub/docs/NOTIFICATIONS.md), [`SECURITY_2FA.md`](EventHub/docs/SECURITY_2FA.md), [`DATABASE_SCHEMAS.md`](EventHub/docs/DATABASE_SCHEMAS.md) and [`TEST_REPORT.md`](EventHub/docs/TEST_REPORT.md).
