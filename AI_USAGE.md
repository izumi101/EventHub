# AI usage

This file lists the AI tools used in EventHub, what they were used for, and what we checked or changed ourselves. It matches section 7 of the group report.

## Tools

| AI tool | Who used it | How |
| --- | --- | --- |
| Claude Code (Anthropic) | 24B031934 | An agent in the terminal and IDE that reads the repository, edits files, runs commands and tests. Used across the whole project, with every change reviewed and tested before it was committed. |

## What AI was used for, and what we checked or changed

| Area | What the AI produced | What we checked or changed |
| --- | --- | --- |
| Code review of the first version | A list of payment, ticketing and auth bugs and fixes (PR #1) | Reproduced each bug, checked every fix with tests; rejected fixes that changed business rules (an organizer cannot buy tickets to their own event; attendees cannot cancel confirmed bookings) |
| Payments (Freedom Pay, provider layer) | Draft provider interface, state machine, emulator, QR checkout (PR #4, #6) | Wrote the ADR and the protocol spec first and checked the code against them; tests for webhook signatures, refund limits and invoice access; tried the QR flow with the emulator's test cards |
| Two-factor auth, notifications, i18n | Implementation drafts and tests (PR #7, #10) | Ran the full backend and browser test suites; reviewed the Kazakh and Russian strings |
| Deployment | Compose overlay, Caddy config, bootstrap / deploy / backup scripts (PR #13) | Ran the deployment on the VM, checked HTTPS, backups and health checks; diagnosed the production sign-in outage (database connection leak, PR #11) from server logs |
| Organizer dashboard and analytics | API endpoints, Angular components, Excel report (PR #15, #17, #19, #20) | Checked numbers against the database, opened the Excel file in Microsoft Excel and fixed chart layout issues, checked the pages on a phone and in dark mode, ran 867 backend, 688 frontend and 32 end-to-end tests |
| Demo data | A generator of realistic Kazakhstan demo data (PR #17) | Checked that the generated sales match the analytics, that no real personal data is used and that passwords are random and never committed |
| Documentation | README, docs, diagrams | Checked every command and every field name in the ER diagram against the code |

## Rules we followed

- No secret is written by AI into the repository: real values live only in `.env` files on the machines that need them; `.env.example` has placeholders.
- Nothing is merged without passing CI: linters, backend and frontend tests, end-to-end tests, OpenAPI drift check, secret scanning.
- AI output that we could not explain was not merged.
