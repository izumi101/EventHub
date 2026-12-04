# EventHub — project documents

## Agent Entry

- Purpose: The course documents of the project: problem, aim, objectives, competitor analysis, SWOT, use-case, ER and architecture diagrams.
- Read when: Preparing a report or a defense, or explaining why the system exists and how it is built.
- Skip when: Working on a feature: the technical specifications are in `EventHub/docs/`.
- Canonical: Yes, for the course documents.
- Read next: [`diagrams/`](diagrams/), the [README](../../../README.md).

## Problem and users

Small and mid-size event organizers in Kazakhstan (concert halls, meetups, workshops, sports clubs) sell tickets through spreadsheets, messengers and paper lists, or through large ticket agencies that take a high commission and give little control. Attendees then pay by bank transfer and show a screenshot at the door, and organizers cannot see sales, check people in quickly or refund without manual work. Local payment habits (KZT, QR payments through banking apps) and three languages (Kazakh, Russian, English) are poorly covered by global self-service tools.

## Aim

Build a web platform where an organizer can publish an event, sell tickets in KZT by QR code or card and run check-in at the door, and an attendee can find the event and buy a ticket in their language.

## Objectives

1. An attendee can find an event, choose a ticket type or a seat on a live seat map and pay by Freedom Pay QR or card; the e-ticket with a QR code arrives by email.
2. An organizer can create an event with ticket types, a seat map and promo codes, and check tickets in by scanning the QR code with a phone.
3. An organizer sees sales on a dashboard (sales chart, ticket stock, attendance) and can download the analytics as an Excel report.
4. The whole interface and the emails work in Kazakh, Russian and English.
5. The system runs in production over HTTPS with two-factor authentication for organizers and administrators, least-privilege database roles and automated tests in CI.

## Competitor analysis

| Competitor | What they do well | Weak points | How we are different |
| --- | --- | --- | --- |
| [Ticketon.kz](https://ticketon.kz/) | The best-known ticket seller in Kazakhstan; large audience; concerts, cinema and theatre | An agency model: the organizer depends on the platform for listing, payouts and data; little self-service for small events | Self-service for any organizer: create an event, set ticket types and seats, see analytics and export it, check in by phone |
| [Eventbrite](https://www.eventbrite.com/) | Mature self-service ticketing, analytics, mobile check-in apps | No KZT QR payments through Kazakh banks; no Kazakh UI; fees in foreign currency | Freedom Pay QR in KZT, kk / ru / en interface and emails, prices and data kept in KZT |
| [Timepad](https://timepad.ru/) | Self-service registration and ticketing popular in the CIS, promotion tools | Focused on Russia: rubles, Russian-language market, payments through Russian providers | Built for Kazakhstan: KZT, local payment provider, Kazakh language, local deployment |

## SWOT

| Strengths | Weaknesses |
| --- | --- |
| Complete flow from event creation to check-in in one product; KZT QR payments; three languages; live seat map; analytics with Excel export; 2FA, least-privilege DB roles, automated tests and CI | Freedom Pay runs against an emulator until merchant credentials arrive; a small team; the production server is a single VM; no mobile apps yet |

| Opportunities | Threats |
| --- | --- |
| Many small organizers in Kazakhstan without a self-service tool; universities and student clubs; partnerships with venues; payouts and promoter (affiliate) sales | Large ticket agencies and global platforms entering with local payments; payment provider rules and fees; seasonality of events; fraud and chargebacks |

## Diagrams

| Diagram | Picture | Source |
| --- | --- | --- |
| Use cases (4 actors, 12 use cases) | [use-case-diagram.png](diagrams/use-case-diagram.png) | [use-case-diagram.mmd](diagrams/use-case-diagram.mmd) |
| Entity-relationship (11 core tables with PK / FK) | [er-diagram.png](diagrams/er-diagram.png) | [er-diagram.mmd](diagrams/er-diagram.mmd) |
| Architecture | [architecture.png](diagrams/architecture.png) | [architecture.mmd](diagrams/architecture.mmd) |

The sources are [Mermaid](https://mermaid.js.org/) text; GitHub renders them, and the pictures were rendered from them with Mermaid 11.4.1. The ER diagram shows the core tables; the full schema (49 tables in 7 PostgreSQL schemas) is in [`../DATABASE_SCHEMAS.md`](../DATABASE_SCHEMAS.md).

![Use-case diagram](diagrams/use-case-diagram.png)

![ER diagram](diagrams/er-diagram.png)

![Architecture](diagrams/architecture.png)
