# Meterbook

**Offline-first PWA for utility meter reading and billing** (water, adaptable to electricity or
gas). Meter readers walk their route with a phone and no signal; readings are validated on-device,
anomalies are flagged for supervisors, and the billing office issues tiered bills and records
payments once data syncs.

## Features

* **Route-based field app** - readers download only their route(s), see progress, filter
  to-do/done, and capture readings with a large numeric input. Previous index, average
  consumption and the estimated bill are shown live.
* **Robust consumption maths** - dial rollover detection (e.g. 99 950 → 00 030 = 80 m³ on a
  5-digit dial) vs genuine negative reads; **no-access** visits produce an estimated reading from
  the 6-period average.
* **Anomaly engine** - `NEGATIVE`, `ROLLOVER`, `ZERO`, `HIGH` (> 3× average), `LOW` (< 20 %);
  readings that need review are blocked from billing until a supervisor **accepts** them or
  requests a **re-read** (which re-opens the meter on the reader's route).
* **Increasing-block tariffs** per customer category with fixed and minimum charges, priced by the
  same `priceConsumption()` on device and server.
* **Billing run** - one bill per service point per period with sequential bill numbers, 15-day
  due date, arrears carried forward (old bills marked `CARRIED`) and automatic use of account
  credit.
* **Payments** - cash / bank / mobile-money receipts allocated oldest-bill-first; overpayments
  become account credit.
* **Reports** - route progress per period, aged debt buckets (0-30 / 31-60 / 61-90 / 90+).
* Account holders are **placeholders** (`ACCOUNT_HOLDER_010001`); no names, addresses or phone
  numbers - service points are identified by account and meter numbers only.

## Roles & commands

| Command | Role | Rules |
| --- | --- | --- |
| `reading.capture` | `READER` | route in device scope, point active, one reading per period (re-read allowed), not billed |
| `reading.review` | `SUPERVISOR` | only `PENDING` readings |
| `billing.run` | `BILLING` | only unbilled, accepted / clean readings; tariff per category |
| `payment.record` | `CASHIER` | allocation oldest-first, excess to credit |

## Data model (MariaDB)

`tariffs` (JSON blocks), `reading_routes`, `service_points` (unique account & meter no.),
`meter_readings` (unique point + period, anomalies JSON, review status), `bills` (unique point +
period, JSON line items), `payments` (JSON allocations).

## Sync scope

`X-Sync-Scope` = one or more **route codes** (`ROUTE_01`). Office staff can list several routes.

## Tech stack

| Layer | Choice |
| --- | --- |
| Language | TypeScript (strict) end to end |
| Web client | React 18, React Router, Vite, `vite-plugin-pwa` (Workbox) |
| Offline store | IndexedDB via Dexie (`dexie-react-hooks` live queries) |
| API | Node.js 20+, Express, Zod validation |
| Database | MariaDB 10.6+ (InnoDB, utf8mb4) via the official `mariadb` connector |
| Tests | Vitest (pure domain logic in `packages/shared`) |
| Tooling | npm workspaces, `tsx` for dev, `tsup` for server builds. **No Docker required.** |

## Offline-first sync model

```
 ┌──────────── Browser / PWA ─────────────┐          ┌──────────── API (Express) ────────────┐
 │ React UI ──reads──▶ IndexedDB (Dexie)  │          │ POST /api/sync/push                    │
 │    │                     ▲             │  push    │   for each command (in order):         │
 │    └─ command ─▶ outbox ─┼─────────────┼────────▶ │   • idempotency check (mutationId)     │
 │       (+ optimistic row) │             │          │   • Zod validation + domain rules      │
 │                          │  pull       │          │   • write rows in ONE transaction      │
 │       change log ────────┴─────────────┼◀──────── │   • append snapshots to change log     │
 └────────────────────────────────────────┘          │ GET /api/sync/pull?since=<seq>         │
                                                     └──────────────── MariaDB ───────────────┘
```

* **Commands, not row diffs.** The client queues intent (`entity.op` + payload) in an outbox. The
  server is the source of truth and re-validates every command against current state, so
  business invariants hold even when devices were offline for days.
* **Exactly-once.** Every command carries a client-generated UUID `mutationId`; replays return the
  stored result (`sync_mutations` table), so flaky networks never double-post.
* **Optimistic UI.** Screens write a provisional row flagged `_pending` in the same Dexie
  transaction as the outbox entry. The authoritative snapshot from the change log replaces it.
* **Rejections are visible.** A command that breaks a rule is marked `rejected`/`conflict` and shown
  on the **Sync** screen where the operator can retry or discard it (discard removes the
  optimistic row).
* **Partitioned pull.** Change-log rows carry an optional `scope` (see below); a device only
  pulls the partitions listed in its `X-Sync-Scope` header.
* **Resilient loop.** Sync runs on start, on `online`/`visibilitychange`, every 15 s, with
  exponential backoff (max 5 min) on failure. The service worker precaches the app shell and
  never caches `/api` traffic.

## Getting started (no Docker)

Prerequisites: **Node.js ≥ 20.11** and a local or remote **MariaDB ≥ 10.6** server.

```bash
# 1. install all workspaces
npm install

# 2. configure the API (replace every CAPITALISED placeholder)
cp apps/server/.env.example apps/server/.env

# 3. create the database (if needed) and apply migrations
npm run db:migrate

# 4. load demo reference data (placeholders only, no real data)
npm run db:seed

# 5. start API (http://localhost:4000) + web app (http://localhost:5173)
npm run dev
```

The MariaDB user configured in `.env` needs `CREATE`, `ALTER`, `INDEX`, `SELECT`, `INSERT`,
`UPDATE`, `DELETE` on the `meterbook` schema (plus `CREATE` on the server the first time, if the
migrator should create the database for you).

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | API with hot reload (`tsx watch`) + Vite dev server with `/api` proxy |
| `npm run build` | Bundles the API to `apps/server/dist` and the PWA to `apps/web/dist` |
| `npm run typecheck` | `tsc --noEmit` in every workspace |
| `npm test` | Vitest unit tests for the domain rules |
| `npm run db:migrate` | Applies `apps/server/migrations/*.sql` in order (checksummed) |
| `npm run db:seed` | Inserts placeholder reference data and publishes it to the change log |

Production: `npm run build`, then `node apps/server/dist/index.js` behind your reverse proxy,
and serve `apps/web/dist` as static files (with `/api` proxied to the Node process).

## Identity & security

This repository intentionally contains **no passwords, API keys, tokens or personal data**.

* The API expects to run **behind an identity-aware gateway** (OIDC proxy, mTLS, etc.) that
  verifies the user and injects `X-Actor-Id`, `X-Actor-Roles` and `X-Sync-Scope` from trusted
  claims. The web app's *Settings* screen lets you set these values for local development only.
* Records reference people and places by opaque codes (e.g. `OPERATOR_001`, `CUSTOMER_REF`).
  Any field that could hold personal data in a real deployment is represented by a
  CAPITALISED placeholder such as `ORG_NAME`, `CONTACT_PHONE` or `SITE_ADDRESS`.
* All configuration lives in `apps/server/.env` (git-ignored); `.env.example` only holds
  placeholders.
* Helmet security headers, strict CORS allow-list, 1 MB JSON body limit, parameterised SQL
  everywhere, and an append-only command log (`sync_mutations`) that doubles as an audit trail.

## Repository layout

```
.
├── apps/
│   ├── server/                 # Express API
│   │   ├── migrations/         # Versioned MariaDB DDL (001_sync_core.sql, 002_*.sql…)
│   │   └── src/
│   │       ├── db/             # pool, migrator, seed
│   │       ├── domain/         # command handlers (business rules, transactions)
│   │       ├── http/           # request context, error mapping
│   │       ├── routes/         # read-only/report endpoints
│   │       └── sync/           # push/pull engine + command registry
│   └── web/                    # React PWA
│       └── src/
│           ├── db/             # Dexie schema (local mirror + outbox)
│           ├── sync/           # sync manager, session headers
│           ├── pages/          # screens
│           └── components/
├── packages/
│   └── shared/                 # Zod schemas + pure domain logic used by both sides (unit-tested)
├── .github/workflows/ci.yml    # typecheck, test, build
└── LICENSE                     # MIT
```

## License

[MIT](./LICENSE) © 2026 benikalonga. Free to use, copy, modify, merge, publish, distribute, sublicense and sell, for any purpose, provided the copyright and licence notice are kept.
