# Celery 🥬

[![CI](https://github.com/galcohen7/celery/actions/workflows/ci.yml/badge.svg)](https://github.com/galcohen7/celery/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Prisma-4169E1?logo=postgresql&logoColor=white)
![Claude API](https://img.shields.io/badge/AI-Claude%20API-D97757)

**A personal salary journal and expense tracker.** Mark the days you worked on a calendar and your pay is calculated from your employer's actual pay rules. Log expenses and they categorize themselves. Upload a payslip or a bank statement, and an LLM reads it while deterministic code checks it against what you logged.

**Live:** [celery-app-g0w2.onrender.com](https://celery-app-g0w2.onrender.com). It's on Render's free tier, so the first request after idle takes 30–60 s to wake up.

> The UI is in Hebrew and the payroll and tax rules are Israeli. [עברית ←](README.he.md)

The name is a pun: *celery* ↔ *salary*.

---

## Architecture

```mermaid
flowchart LR
    B["Browser<br/>single-file client"] -- "REST + JWT" --> S

    subgraph S["Express API (Render)"]
        direction TB
        M["security middleware<br/>helmet · CSP · rate limit · zod"] --> R["routes → controllers"]
        R --> SV["services<br/>salary · tax · reconcile · backup"]
        R --> AI["ai/client<br/>single Claude API wrapper"]
    end

    SV -- Prisma --> DB[("Neon<br/>serverless Postgres")]
    AI -- "structured output<br/>(JSON schema)" --> C["Claude API"]
```

A classic MVC backend: `routes` map URLs, `controllers` handle HTTP, and `services` hold the business logic as plain, testable functions. The client is served from the same origin as the API, so no CORS is needed in production.

---

## Engineering highlights

**"The AI extracts, the code compares."** The LLM has exactly one job: read numbers off a document into a JSON schema that the API enforces. If a field is missing it comes back `null`, never a guess, and fields it can't read are listed explicitly. Every comparison against the journal (hours, gross pay, matching bank lines to expenses) is a pure function, so results are reproducible, unit-tested and free to rerun. Bank lines go through a deterministic matcher first (exact amount, ±3 days); only the leftovers would need a model.

**Money is integers.** Amounts are stored in agorot (1/100 ₪) as `Int`, never as floats, so sums can't drift (`0.1 + 0.2 !== 0.3`).

**One source of truth for pay.** The minute-by-minute pay engine (`services/salary.js`) is served unchanged to the browser at `/salary.js`. Client previews and server-side saves can't disagree. A regression test loads the served file in a VM and compares the two.

**Privacy by design.** Payslips and bank statements contain ID and account numbers. Uploads go to `multer.memoryStorage()` and are analyzed in memory: no code path writes a raw document to disk or to the database. Only the numbers the user confirms are saved.

**Atomic full backup.** `GET /api/backup` exports everything (jobs, work days, expenses, tax profile, payslips, bank lines) as versioned JSON. Database IDs are replaced by file-local refs. Restore validates the file with zod, including cross-references and uniqueness, then replaces the user's data inside a single transaction: either all of it lands, or nothing changes.

**Safe schema changes.** Deploys run `prisma db push` without `--accept-data-loss`, so a schema change that would drop a column with data fails the build instead of deleting it.

---

## Security

| Threat | Mitigation |
|---|---|
| XSS | Strict CSP: `script-src` allows only the SHA-256 hash of the app's own inline script (computed at startup, no `unsafe-inline`). Injected scripts don't run. |
| Clickjacking | `frame-ancestors 'none'` |
| Cross-site API calls | CORS denies all foreign origins by default; extra origins are allow-listed via `CORS_ORIGINS` |
| Password guessing | Rate limits: login 10 per 15 min per IP; register 5/h; password reset 5 per 15 min |
| AI cost abuse | Document analysis limited to 20/h **per user**, checked before the upload is even buffered |
| Malformed input | zod schemas at the edge: wrong types return 400, not a 500 from deep inside Prisma. Unknown fields are stripped |
| Stolen DB | Passwords hashed with bcrypt (cost 12, 72-byte cap enforced). Reset codes stored as SHA-256 hashes, single-use, 30 min TTL |
| User enumeration | Password reset always returns the same response, whether or not the email exists |
| IDOR | Every query is scoped by the authenticated `userId`; updates use `updateMany({ id, userId })` |
| Vulnerable dependencies | CI fails on any high or critical `npm audit` finding in production deps |

---

## Tech stack

| Layer | |
|---|---|
| Server | Node.js 20+, Express (MVC), Prisma ORM |
| Database | PostgreSQL on [Neon](https://neon.tech) (cloud), SQLite (local dev) |
| Auth | JWT (7-day), bcrypt |
| Validation and security | zod, helmet, express-rate-limit |
| AI | Claude API (`@anthropic-ai/sdk`) with structured JSON output |
| Email | Brevo (password reset) |
| Client | One HTML file, vanilla JS, no build step |
| CI/CD | GitHub Actions (tests on Node 20 and 22, Prisma validate, `npm audit`); Render deploys `main` |
| Tests | `node:test`, 88 tests, no database or network needed |

---

## Run locally

No Postgres needed: the setup script derives a SQLite copy of the schema.

```bash
npm install
npm run setup:local   # once: local SQLite DB + .env with a random JWT_SECRET
npm run dev           # http://localhost:4000
```

To analyze documents, add `ANTHROPIC_API_KEY` to `.env`. Without it everything else still works, and `/api/documents` returns 503 with an explanation.

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Locally `file:./dev.db`; in the cloud, Neon's **direct** (non-pooled) connection string |
| `JWT_SECRET` | yes | Long random string for signing tokens |
| `ANTHROPIC_API_KEY` | no | Needed only for payslip and statement analysis |
| `BREVO_API_KEY`, `MAIL_FROM` | in production | Sending password-reset email |
| `APP_URL` | no | Public URL, used for the reset link in the email |
| `CORS_ORIGINS` | no | Comma-separated extra origins allowed to call the API. Empty means same-origin only |
| `PORT` | no | Default 4000 |
| `NODE_ENV` | no | `production` enables proxy trust, HTTPS upgrade, and hides the dev reset code |

### Run with Docker

Runs the server against a real PostgreSQL in a second container, the same database engine as production:

```bash
docker compose up --build   # http://localhost:4000
```

To analyze documents, set `ANTHROPIC_API_KEY` in your shell first. `docker compose down -v` stops everything and deletes the local database.

Deployment walkthrough (Render + Neon): [DEPLOY.md](DEPLOY.md).

---

## Tests

```bash
npm test
```

They cover the pay engine, the tax engine, bank-statement reconciliation, payslip month resolution, password rules, backup export, validation and restore (against a recording fake transaction), and the security layer: the CSP hash matches the served script, foreign origins are denied, bad JSON returns 400, and the 11th login attempt returns 429.

CI (GitHub Actions) runs the tests on Node 20 and 22, audits production dependencies, and builds the Docker image and checks that the containerized server answers its health check.

---

## API overview

All routes are under `/api`. Everything except register, login and password reset requires `Authorization: Bearer <token>`. Errors are `{ "error": "..." }`.

| Area | Endpoints |
|---|---|
| Auth `/auth` | `POST /register`, `POST /login`, `GET /me`, `POST /forgot-password`, `POST /reset-password` |
| Jobs `/jobs` | `GET /`, `POST /`, `PUT /:id`, `POST /:id/activate`, `DELETE /:id` (archives if it has work days), `POST /preview` |
| Work days `/workdays` | `GET /?jobId=`, `POST /` (upsert; the server computes pay unless `salary` is given), `DELETE /:date` |
| Expenses `/expenses` | `GET /`, `POST /`, `PUT /:id`, `DELETE /:id`, `GET /categories`, `POST /suggest-category` |
| Documents `/documents` | `GET /status`, `POST /payslip` (multipart), `POST /payslip/confirm`, `GET /payslips`, `POST /statement`, `POST /statement/confirm` |
| Tax `/tax` | `GET\|PUT /profile`, `POST /calculate`, `GET /rates`, `GET /entitlements`, `POST /suggest-points` |
| Leave `/leave` | `GET /balance` |
| Backup `/backup` | `GET /` (full export), `POST /restore` (replaces all data, transactional) |

The analysis endpoints return a **draft** only; nothing is saved until `confirm`.

---

## Project structure

```
prisma/schema.prisma          data model (User, Job, WorkDay, Expense, TaxProfile,
                              PayslipAnalysis, StatementLine, PasswordResetToken)
public/index.html             client (HTML + vanilla JS, no build)
src/
  app.js, server.js           Express app and entry point
  middleware/
    auth.js                   JWT verification → req.userId
    security.js               helmet + CSP hashes, CORS policy, rate limiters
    validate.js               zod body validation
    upload.js                 in-memory uploads, 20 MB cap
  validation/schemas.js       request schemas
  routes/  controllers/       HTTP layer
  services/
    salary.js                 pay engine (shared with the browser)
    tax/                      tax engine + yearly rates as JSON
    reconcile.js              bank lines ↔ expenses (deterministic)
    payslipCompare.js         payslip ↔ journal (deterministic)
    backup.js                 export, file schema, transactional restore
    ai/                       Claude API wrapper, payslip and statement extraction
scripts/                      local DB setup, one-off data migrations
test/                         node:test suites
.github/workflows/ci.yml      CI pipeline
```

---

## Known limitations

- **Single instance.** Rate-limit counters live in process memory. That's correct on one instance (the current setup); scaling out would need a shared store such as Redis.
- **Tax engine covers 2026 only** and doesn't model the pension tax credit (section 45A). It's a sanity check, not tax advice.
- **Reset emails come from a personal address** through Brevo (no custom domain yet), so they may land in spam.
- **The client is one ~2,000-line HTML file.** It works, but a component-based rewrite (React + TypeScript) is the next big step.

## Docs

- [spec.md](spec.md): the full specification and design decisions (Hebrew)
- [STATUS.md](STATUS.md): what's built, what's next
- [DEPLOY.md](DEPLOY.md): deploying to Render + Neon
