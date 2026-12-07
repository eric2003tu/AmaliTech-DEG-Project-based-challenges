# Idempotency Gateway: the "Pay-Once" Protocol

A payment API for **FinSafe Transactions Ltd.** that charges every payment **exactly once**, however many times a client retries it.

When a shop's server times out and retries `POST /process-payment`, the retry carries the same `Idempotency-Key`. The gateway recognises it and returns the saved result instead of charging the customer again. That includes a retry that arrives while the first request is still processing, even on another server instance.

Built with **NestJS 12** (TypeScript), **PostgreSQL** through **Prisma ORM 7**, validated **DTOs**, a **controller / service** split per feature, and **Swagger** docs.

---

## Contents

1. [Architecture](#1-architecture)
2. [Setup](#2-setup)
3. [API documentation](#3-api-documentation)
4. [Design decisions](#4-design-decisions)
5. [Developer's Choice: key expiry](#5-developers-choice-idempotency-key-expiry)
6. [Testing](#6-testing)
7. [Project structure](#7-project-structure)

---

## 1. Architecture

### Request flow

Every request to `POST /process-payment` goes through this decision flow before any money moves:

```mermaid
flowchart TD
    A["POST /process-payment"] --> B{"Idempotency-Key<br/>header valid?"}
    B -- No --> R400["400 Bad Request"]
    B -- Yes --> C["Fingerprint the request<br/>SHA-256 of method + path + canonical JSON body"]
    C --> D{"Claim the key in PostgreSQL<br/>one atomic INSERT"}

    D -- "Claimed: new or expired key" --> F["Validate body, charge payment (~2 s),<br/>insert the payment row"]
    F -- Success --> G["Save the response, status COMPLETED<br/>(kept for 24 h)"]
    G --> R201["201 Created<br/>X-Cache-Hit: false"]
    F -- Failure --> H["Release the key<br/>so it can be retried"]
    H --> RERR["Error response (400 / 500)"]

    D -- "Taken" --> I{"Same<br/>fingerprint?"}
    I -- No --> R422["422 Unprocessable Entity<br/>key already used for a different request body"]
    I -- Yes --> J{"Key status?"}
    J -- COMPLETED --> K["Replay the saved response<br/>201, X-Cache-Hit: true"]
    J -- PROCESSING --> L["Check again every 100 ms<br/>until the first request finishes"]
    L -- "Finished" --> K
    L -- "Released: it failed" --> D
    L -- "Still running after 30 s" --> R409["409 Conflict"]
```

### Two identical requests at the same time (the "in-flight" case)

The only state the instances share is the database, so this works the same when A and B reach different instances behind a load balancer.

```mermaid
sequenceDiagram
    autonumber
    participant A as Client A (first request)
    participant B as Client B (retry)
    participant S as Idempotency layer
    participant DB as PostgreSQL
    participant P as PaymentsService

    A->>S: POST /process-payment (key K, 100 GHS)
    S->>DB: INSERT key K, status PROCESSING
    DB-->>S: inserted, so K belongs to A
    S->>P: process(100 GHS)
    Note over P: charging (~2 s)

    B->>S: POST /process-payment (key K, 100 GHS)
    S->>DB: INSERT key K
    DB-->>S: conflict, K is taken
    loop every 100 ms
        S->>DB: read K
        DB-->>S: PROCESSING, same fingerprint
    end

    P->>DB: INSERT payment row
    P-->>S: Charged 100 GHS
    S->>DB: save K as COMPLETED with the response (expires in 24 h)
    S-->>A: 201 + body, X-Cache-Hit: false

    S->>DB: read K
    DB-->>S: COMPLETED + saved response
    S-->>B: same 201 + same body, X-Cache-Hit: true
```

### Components

| Component | Responsibility |
| --- | --- |
| `PaymentsController` | HTTP only: route, DTO validation, Swagger docs. |
| `PaymentsService` | Charges the payment (simulated 2 s delay) and records it in `payments`. **Knows nothing about idempotency.** |
| `@Idempotent()` | Decorator that puts the idempotency layer in front of a route and documents the header in Swagger. |
| `IdempotencyInterceptor` | HTTP side of idempotency: reads and validates the `Idempotency-Key` header, fingerprints the request, sets `X-Cache-Hit`. |
| `IdempotencyService` | The rules: process once, replay, wait for in-flight requests, reject key reuse, release keys on failure. |
| `IdempotencyStore` | The storage contract (an abstract class), so the rules never touch the database directly. |
| `PrismaIdempotencyStore` | Implements it on PostgreSQL: atomic claim, expiry, background sweep. |
| `PrismaService` | The app's single Prisma client, and so its single connection pool. |
| `IdempotencyKeysController` | `GET /idempotency-keys/{key}`: tells a client what the gateway knows about a key. |
| `HealthController` | `GET /health` (liveness) and `GET /ready` (readiness: the database answers). |
| `SimulationsController` | `POST /simulations/duplicate-payments`: sends duplicates of a payment through the gateway and reports what happened. |

### Data model

Defined in [`prisma/schema.prisma`](prisma/schema.prisma), created by the migrations in `prisma/migrations/`.

**`idempotency_keys`**: one row per key.

| Column | Type | Notes |
| --- | --- | --- |
| `key` | `varchar(255)` | Primary key: it makes a key claimable only once |
| `fingerprint` | `varchar(64)` | SHA-256 of the request (hex) |
| `status` | `PROCESSING` / `COMPLETED` | |
| `response_status_code` | `integer` | Set on completion |
| `response_body` | `json` | Set on completion; `json`, not `jsonb`, to keep the body exactly as sent |
| `created_at`, `completed_at` | `timestamptz` | |
| `expires_at` | `timestamptz` | Set on completion; indexed for the expiry sweep |

**`payments`**: one row per charge.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `varchar(40)` | `txn_` + UUID, returned as `transactionId` |
| `amount` | `numeric(14,2)` | Exact decimal, never a float |
| `currency` | `char(3)` | ISO 4217 code |
| `created_at` | `timestamptz` | Returned as `processedAt` |

---

## 2. Setup

**Requirements:** Node.js 22 or newer, npm 10 or newer, and a PostgreSQL database: local, or hosted such as Neon. Tested with PostgreSQL 17 and 18.

```bash
git clone https://github.com/eric2003tu/AmaliTech-DEG-Project-based-challenges.git
cd AmaliTech-DEG-Project-based-challenges
npm install                 # also generates the Prisma client
cp .env.example .env        # then put your database in DATABASE_URL
npm start                   # applies pending migrations, then starts the server
```

The server listens on **http://localhost:3000**, and the interactive Swagger UI is at **http://localhost:3000/docs** (OpenAPI JSON at `/docs-json`).

For a production-style run: `npm run build`, then `npm run db:migrate` as a release step, then `npm run start:prod`.

### Configuration

Set variables in `.env` (gitignored) or in the environment, which takes precedence. Values are validated at startup, and the app connects to the database at startup too: a missing `DATABASE_URL` or an unreachable database stops it with a clear message.

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | **required** | PostgreSQL connection string, e.g. `postgresql://postgres:password@localhost:5432/idempotency_gateway` |
| `DATABASE_URL_UNPOOLED` | optional | Direct connection for migrations. Set it when `DATABASE_URL` goes through a connection pooler (Neon's `-pooler` host, PgBouncer) |
| `PORT` | `3000` | HTTP port |
| `PAYMENT_PROCESSING_DELAY_MS` | `2000` | Simulated time to charge a payment |
| `IDEMPOTENCY_KEY_TTL_SECONDS` | `86400` (24 h) | How long a completed key is remembered |

### Database scripts

| Script | What it does |
| --- | --- |
| `npm run db:migrate` | Applies pending migrations (`prisma migrate deploy`). `npm start` runs it first. |
| `npm run db:migrate:dev` | Creates a new migration after a change to `prisma/schema.prisma`. |
| `npm run db:generate` | Regenerates the Prisma client. `npm install` runs it. |
| `npm run db:studio` | Opens Prisma Studio to browse the tables. |

---

## 3. API documentation

Every endpoint is documented in Swagger at **`/docs`**, where it can be tried from the browser.

**All endpoints are public.** None needs a login, token or API key. Any website may also call them from the browser: CORS allows every origin, accepts the `Idempotency-Key` header, and exposes `X-Cache-Hit` so browser code can read it.

| Method | Route | Purpose |
| --- | --- | --- |
| `POST` | `/process-payment` | Charge a payment exactly once per `Idempotency-Key` (required by the brief) |
| `GET` | `/idempotency-keys/{key}` | Look up a key: unused, still processing, or completed |
| `GET` | `/health` | Liveness check |
| `GET` | `/ready` | Readiness check: the database answers |
| `POST` | `/simulations/duplicate-payments` | Test duplicates: send one payment several times at once and get a report |
| `GET` | `/docs`, `/docs-json` | Swagger UI and the OpenAPI document |

### `POST /process-payment`

Charges a payment once per `Idempotency-Key`.

**Headers**

| Header | Required | Notes |
| --- | --- | --- |
| `Content-Type: application/json` | yes | |
| `Idempotency-Key` | yes | 1-255 visible ASCII characters. Use a new UUID per payment attempt and **reuse it for every retry** of that attempt. |

**Body**

| Field | Type | Rules |
| --- | --- | --- |
| `amount` | number | Greater than 0, at most 2 decimal places |
| `currency` | string | 3-letter uppercase ISO 4217 code, e.g. `GHS` |

Unknown fields are rejected.

**Responses**

| Status | When | `X-Cache-Hit` |
| --- | --- | --- |
| `201 Created` | First request: the payment was charged | `false` |
| `201 Created` | Retry (or concurrent duplicate): the saved response, replayed | `true` |
| `400 Bad Request` | Missing or malformed `Idempotency-Key`, or an invalid body | |
| `422 Unprocessable Entity` | The key was already used with a different body | |
| `409 Conflict` | Only if the first request with this key is still processing after 30 s, e.g. because its server stopped | |

### Examples

**1. First payment** (takes about 2 s)

```bash
curl -i -X POST http://localhost:3000/process-payment \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-1001" \
  -d '{"amount": 100, "currency": "GHS"}'
```

```http
HTTP/1.1 201 Created
X-Cache-Hit: false

{
  "transactionId": "txn_ae8eec1f-11ab-44ab-a101-10fb2d37d2c0",
  "status": "succeeded",
  "message": "Charged 100 GHS",
  "amount": 100,
  "currency": "GHS",
  "processedAt": "2026-12-07T12:37:06.265Z"
}
```

**2. Retry with the same key and body** (no second charge, no 2 s delay)

Run the same command again. The saved response comes back at once (two database round trips), with the **same `transactionId`** and status code:

```http
HTTP/1.1 201 Created
X-Cache-Hit: true

{ "transactionId": "txn_ae8eec1f-11ab-44ab-a101-10fb2d37d2c0", "message": "Charged 100 GHS", ... }
```

**3. Same key, different amount** (rejected)

```bash
curl -i -X POST http://localhost:3000/process-payment \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-1001" \
  -d '{"amount": 500, "currency": "GHS"}'
```

```http
HTTP/1.1 422 Unprocessable Entity

{
  "statusCode": 422,
  "message": "Idempotency key already used for a different request body.",
  "error": "Unprocessable Entity"
}
```

**4. Two identical requests at the same time** (one charge, two identical answers)

```bash
for i in 1 2; do
  curl -s -i -X POST http://localhost:3000/process-payment \
    -H "Content-Type: application/json" \
    -H "Idempotency-Key: order-1002" \
    -d '{"amount": 50, "currency": "USD"}' &
done; wait
```

Both answer `201` with the same `transactionId`: one with `X-Cache-Hit: false`, the other with `X-Cache-Hit: true`. The server log shows a single `Charging 50 USD`, and `payments` gets a single row. The same holds when the two requests go to two different instances.

**5. Missing key**

```bash
curl -i -X POST http://localhost:3000/process-payment \
  -H "Content-Type: application/json" \
  -d '{"amount": 100, "currency": "GHS"}'
```

```http
HTTP/1.1 400 Bad Request

{ "statusCode": 400, "message": "Idempotency-Key header is required.", "error": "Bad Request" }
```

### `GET /idempotency-keys/{key}`

Tells a client what the gateway knows about a key, for example after a timeout, to decide whether to retry. It returns metadata only, **never the saved response body**: to get that, retry the original request with the same key and body. URL-encode the key if it contains characters such as `/`, `?` or `#`.

| Status | Meaning |
| --- | --- |
| `200 OK` | The key is known. `status` is `processing` (first request still running) or `completed` (its response will be replayed) |
| `404 Not Found` | The gateway holds nothing for this key: it was never used, its request failed (failed requests release the key), or it expired |

| Field | Description |
| --- | --- |
| `key` | The key looked up |
| `status` | `processing` or `completed` |
| `createdAt` | When the first request with this key arrived |
| `completedAt` | When processing finished (`null` while processing) |
| `expiresAt` | When the key will be forgotten (`null` while processing: in-flight keys never expire) |
| `responseStatusCode` | Status code a retry will receive (`null` while processing) |

**6. Look up a key during and after processing**

```bash
curl -i http://localhost:3000/idempotency-keys/order-1001
```

While the first request is still being charged:

```http
HTTP/1.1 200 OK

{
  "key": "order-1001",
  "status": "processing",
  "createdAt": "2026-12-07T16:04:19.374Z",
  "completedAt": null,
  "expiresAt": null,
  "responseStatusCode": null
}
```

Once it has finished:

```http
HTTP/1.1 200 OK

{
  "key": "order-1001",
  "status": "completed",
  "createdAt": "2026-12-07T16:04:19.374Z",
  "completedAt": "2026-12-07T16:04:21.387Z",
  "expiresAt": "2026-12-08T16:04:21.387Z",
  "responseStatusCode": 201
}
```

**7. Unknown or expired key**

```bash
curl -i http://localhost:3000/idempotency-keys/order-9999
```

```http
HTTP/1.1 404 Not Found

{ "statusCode": 404, "message": "No request has used this Idempotency-Key, or it has expired.", "error": "Not Found" }
```

### `POST /simulations/duplicate-payments`

Tests the idempotency layer from Swagger UI or `curl`. Swagger UI sends one request at a time, so it can't show what happens when duplicates arrive together. This endpoint sends `copies` identical requests (same `Idempotency-Key`, same body) to `POST /process-payment` over HTTP, exactly as a retrying client would, and reports every answer.

**Body**

| Field | Type | Default | Rules |
| --- | --- | --- | --- |
| `amount` | number | required | As for `POST /process-payment` |
| `currency` | string | required | As for `POST /process-payment` |
| `copies` | integer | `5` | 2 to 20: how many identical requests to send |
| `intervalMs` | integer | `0` | 0 to 5000: milliseconds between two sends. `0` sends every copy at once |
| `idempotencyKey` | string | a new `sim-…` key | Reuse a key from an earlier test to see it replayed, or send it with another amount to see `422` |

**Report** (`200 OK`)

| Field | Meaning |
| --- | --- |
| `requests` | Copies sent |
| `charged` | Copies that ran the payment (`X-Cache-Hit: false`) |
| `replayed` | Copies answered with the saved response (`X-Cache-Hit: true`) |
| `failed` | Copies answered with an error, such as `422` |
| `transactionIds` | Distinct transactions in the answers |
| `noDoubleCharge` | `true` when at most one copy was charged and every answer carries the same transaction |
| `responses` | Each answer: status, `cacheHit`, `transactionId`, error message, time taken |

The charge is real: it is recorded in `payments` like any other.

**8. Five duplicates at the same time**

```bash
curl -X POST http://localhost:3000/simulations/duplicate-payments \
  -H "Content-Type: application/json" \
  -d '{"amount": 100, "currency": "GHS", "copies": 5}'
```

```json
{
  "idempotencyKey": "sim-1e4440f8-9ba1-4dbb-96e8-2f9fba5ae570",
  "requests": 5,
  "charged": 1,
  "replayed": 4,
  "failed": 0,
  "transactionIds": ["txn_44f31d57-039e-4cb4-831c-eb2d2d5d2c2e"],
  "noDoubleCharge": true,
  "durationMs": 2185,
  "responses": [
    { "request": 1, "statusCode": 201, "cacheHit": false, "transactionId": "txn_44f31d57-039e-4cb4-831c-eb2d2d5d2c2e", "error": null, "durationMs": 2109 },
    { "request": 2, "statusCode": 201, "cacheHit": true, "transactionId": "txn_44f31d57-039e-4cb4-831c-eb2d2d5d2c2e", "error": null, "durationMs": 2153 },
    { "request": 3, "statusCode": 201, "cacheHit": true, "transactionId": "txn_44f31d57-039e-4cb4-831c-eb2d2d5d2c2e", "error": null, "durationMs": 2152 },
    { "request": 4, "statusCode": 201, "cacheHit": true, "transactionId": "txn_44f31d57-039e-4cb4-831c-eb2d2d5d2c2e", "error": null, "durationMs": 2153 },
    { "request": 5, "statusCode": 201, "cacheHit": true, "transactionId": "txn_44f31d57-039e-4cb4-831c-eb2d2d5d2c2e", "error": null, "durationMs": 2155 }
  ]
}
```

One copy was charged. The other four arrived while it was processing, waited for it, and got the same transaction.

**9. Duplicates spread over time** (`"copies": 4, "intervalMs": 800`)

| Copy | Sent at | Answer | `cacheHit` | Took |
| --- | --- | --- | --- | --- |
| 1 | 0 ms | `201`, charged | `false` | 2022 ms |
| 2 | 800 ms | `201`, waited for copy 1 | `true` | 1318 ms |
| 3 | 1600 ms | `201`, waited for copy 1 | `true` | 454 ms |
| 4 | 2400 ms | `201`, copy 1 already finished | `true` | 14 ms |

Report: `"charged": 1, "replayed": 3, "noDoubleCharge": true`.

**10. A key reused for another amount** (`"amount": 500` with the key from example 8)

Every copy gets `422` with `"Idempotency key already used for a different request body."`, and the report shows `"charged": 0, "failed": 3, "noDoubleCharge": true`.

### `GET /health` and `GET /ready`

`/health` answers `200` while the process is up. It checks nothing else, because restarting the gateway would not fix the database. `/ready` answers `200` when the database answers too, and `503` when it doesn't: a load balancer should send traffic only to ready instances.

```bash
curl -i http://localhost:3000/health
curl -i http://localhost:3000/ready
```

```http
HTTP/1.1 200 OK

{ "status": "ok", "uptimeSeconds": 3 }
```

```http
HTTP/1.1 200 OK

{ "status": "ok", "database": "up" }
```

### Documentation endpoints

| Route | Content |
| --- | --- |
| `GET /docs` | Swagger UI: try every request from the browser |
| `GET /docs-json` | OpenAPI 3 document |

---

## 4. Design decisions

**Idempotency is a reusable layer, not payment code.** `PaymentsService` only charges payments. Exactly-once behaviour comes from `@Idempotent()` on the route, which applies `IdempotencyInterceptor`. An interceptor wraps the whole handler, including body validation, so it can replay a saved response without calling the handler at all. A future `POST /refunds` becomes idempotent with one decorator.

**"Same request" means the same fingerprint.** The interceptor hashes the HTTP method, the path and the body as *canonical* JSON (keys sorted) with SHA-256. Consequences:

- `{"amount":100,"currency":"GHS"}` and `{"currency":"GHS","amount":100}` are the same payment, so the retry is replayed.
- Changing any value (100 → 500) changes the fingerprint, so the request is rejected with `422`.
- A key is bound to one endpoint: reusing it on another route is a different request.
- Only the hash is kept, never the request payload.

**PostgreSQL is the single source of truth.** Keys, saved responses and payments live in PostgreSQL, accessed through Prisma ORM 7 (typed queries, versioned migrations) and its `pg` driver adapter. A retry is therefore recognised after a restart or a deploy, and on whichever instance it reaches. All idempotency storage sits behind the `IdempotencyStore` contract: the service's rules never touch Prisma, and their unit tests run against an in-memory fake.

**No race conditions: the primary key decides.** Claiming a key is one atomic SQL statement, `INSERT … ON CONFLICT (key) DO UPDATE … WHERE <the old record has expired>`. It inserts a new key, takes over an expired one, or changes nothing if the key is in use. Of any number of concurrent requests for one key, on any number of instances, exactly one gets it. This is tested with five simultaneous claims, and was checked by hand with two server instances. This statement is raw SQL because Prisma's `upsert` can't make the update conditional; every other query uses Prisma's typed API.

**Duplicates wait by checking again.** A duplicate that finds the key `PROCESSING` reads it again every 100 ms until the first request completes, then replays its response. That is the bonus story: request B neither starts a second charge nor gets a `409`. Checking the row works across instances and through connection poolers such as Neon's or PgBouncer, where PostgreSQL's `LISTEN`/`NOTIFY` doesn't. A duplicate waits at most 30 s. If the first request is still running then, for example because its server died mid-payment, the duplicate gets `409 Conflict` instead of waiting forever.

**Only successful responses are saved.** If processing fails (a validation error, or a crash in the payment provider), the key is released, so the client can retry with the same key. A duplicate that was waiting on the failed request then claims the key and processes the payment itself: exactly what its retry would have done a moment later. This matches the brief: replay "the first *successful* request".

**`422` for key reuse, `409` only for a stuck key.** The IETF draft standard for the `Idempotency-Key` header uses `422` for "key reused with a different payload" and `409` for "a request with this key is still being processed". The bonus story forbids answering an ordinary duplicate with `409`, so `409` is reserved for the abnormal 30 s case. The `422` message is exactly the one the brief specifies.

**A replay is identical to the original.** The saved record holds the status code and the body, and a replay returns both unchanged: same `transactionId`, same `processedAt`. The body is stored as `json`, not `jsonb`, because `jsonb` reorders object keys. The replayed JSON is therefore the same text, key order included, and a test checks it. `X-Cache-Hit` is sent on every response (`true` or `false`), so clients never have to infer it from a missing header.

**The duplicate test goes through HTTP.** `POST /simulations/duplicate-payments` calls the gateway's own `POST /process-payment` over HTTP instead of calling the services directly. Its report therefore covers the whole path a real client takes: header validation, the interceptor, `X-Cache-Hit`, the database. Each run makes one real charge, recorded like any other.

**Public endpoints, open CORS.** Every endpoint can be called without credentials, from anywhere, including from a website in the browser. CORS allows every origin (`*`). That is safe here because the API uses no cookies or other credentials, so a foreign website gains nothing it couldn't get with `curl`. For a real payment processor, the next step would be an API key per merchant, rate limiting, and idempotency keys scoped to each merchant so two merchants can't collide on a key.

**The key-status endpoint never returns the saved body.** Knowing a key is not proof that the caller made the payment, and the saved response holds payment details. `GET /idempotency-keys/{key}` therefore returns only the state, timestamps and status code. The full response goes only to a caller who repeats the original request, with the same key *and* the same body.

**`201 Created`.** A successful charge creates a row in `payments`, and its primary key is the `transactionId`.

**Strict input validation.** A payment API should refuse anything ambiguous instead of guessing. `amount` must be a positive number with at most 2 decimals (the string `"100"` is rejected), and it is stored as an exact `numeric`. `currency` must be an uppercase ISO 4217 code. Unknown fields are rejected, not silently dropped.

**Fails fast, migrates on start.** Configuration is validated at startup (`@nestjs/config` with class-validator), and `PrismaService` runs `SELECT 1` at startup, so a wrong `DATABASE_URL` stops the app at boot, not at the first payment. `npm start` applies pending migrations first, so a fresh clone runs with one command. In production, run `npm run db:migrate` as a separate release step instead. Migrations use `DATABASE_URL_UNPOOLED` when it is set, because a connection pooler breaks the advisory lock Prisma Migrate takes.

**Known limitation: the charge and the saved response are two writes.** If the process dies after inserting the payment but before marking the key `COMPLETED`, the key stays `PROCESSING`. Retries then get `409` after 30 s, never a second charge, and the `payments` table shows what happened. The complete fix is to write the payment and the key's response in one database transaction. That means letting the payment code join the idempotency layer's transaction, which this version avoids to keep the two decoupled.

---

## 5. Developer's Choice: Idempotency-key expiry

**What:** completed idempotency keys are remembered for a limited window (`IDEMPOTENCY_KEY_TTL_SECONDS`, **24 hours** by default) and then forgotten:

- When a request completes, its row gets `expires_at`.
- An expired key is treated as never seen: lookups ignore it, and a new request with that key takes over the row in the same atomic claim.
- A background sweep deletes expired rows every 60 s, using the index on `expires_at`.
- Keys that are still in flight never expire.
- A client can see when a key expires in the `expiresAt` field of `GET /idempotency-keys/{key}`.

**Why it matters for a payment company:** without expiry, every payment ever processed leaves a row in `idempotency_keys`, with its full response. The table grows with every transaction forever: more storage, bigger indexes, slower backups, and payment details kept longer than they are needed. Retries happen within seconds or minutes of the original request, so keeping keys forever adds no safety. A fixed window bounds the table and still covers every realistic retry. Stripe uses the same 24-hour window, so merchants integrating with FinSafe meet behaviour they already know.

**The trade-off, documented for clients:** a request repeated *after* the window is processed as a new payment. Clients must generate a new key per payment attempt and only reuse it for retries, which is the contract of the `Idempotency-Key` header anyway.

**Where:** `src/idempotency/prisma-idempotency.store.ts` (`claim`, `find`, `evictExpired`), tested against PostgreSQL in `test/prisma-idempotency.store.e2e-spec.ts`.

---

## 6. Testing

```bash
npm test           # unit tests: no database needed
npm run test:e2e   # end-to-end and database tests: need DATABASE_URL (applies migrations first)
npm run lint
```

The e2e tests run the real app against the database in `DATABASE_URL`, so point it at a development database. They create rows with random keys and never delete or change anything else.

| Suite | Covers |
| --- | --- |
| `request-fingerprint.spec.ts` | Key order doesn't matter; any changed value or endpoint does |
| `idempotency.service.spec.ts` | The rules, with an in-memory store: process once then replay; 422 on reuse (also mid-flight); a concurrent duplicate waits and shares one result; a failure frees the key, and a waiting duplicate takes over; 409 after 30 s; key status |
| `test/prisma-idempotency.store.e2e-spec.ts` | Against PostgreSQL: exactly one of five concurrent claims wins; a saved response comes back as the same JSON text; release frees only in-flight keys; an expired key counts as unused and can be claimed again; the sweep deletes only expired rows |
| `test/payments.e2e-spec.ts` | Every user story over HTTP: `201` + `Charged 100 GHS`, replay with `X-Cache-Hit: true` and one charge, `422` message, concurrent duplicates, missing key, invalid body |
| `test/idempotency-keys.e2e-spec.ts` | `404` for an unused key; a key reported as `processing`, then `completed`, without the saved body; URL-encoded keys |
| `test/health.e2e-spec.ts` | `GET /health` and `GET /ready` answer `200` |
| `test/simulations.e2e-spec.ts` | Five copies at once: one charge, four replays; copies spread over time; a reused key replayed to every copy; a reused key with another amount rejected; invalid settings |
| `environment.spec.ts` | Defaults; text values converted; out-of-range values and a missing `DATABASE_URL` rejected |
| `test/public-access.e2e-spec.ts` | Every endpoint answers with no credentials and allows any origin; browsers may send `Idempotency-Key` and read `X-Cache-Hit` |
| `test/swagger.e2e-spec.ts` | The OpenAPI document lists every endpoint; Swagger UI is served |

The e2e suite sets the processing delay to 300 ms so it runs in seconds. The unit tests use fake timers, so nothing waits for real time.

---

## 7. Project structure

```
prisma/
├── schema.prisma                   # tables: idempotency_keys, payments
└── migrations/                     # SQL migrations, applied by npm start
prisma.config.ts                    # Prisma CLI: schema, migrations, database URL
src/
├── main.ts                         # bootstrap: validation, Swagger, port from config
├── app.module.ts                   # root module: config, payments, health, simulations
├── app.setup.ts                    # global ValidationPipe, Swagger setup
├── config/
│   └── environment.ts              # env variables, defaults, startup validation
├── prisma/
│   ├── prisma.module.ts
│   └── prisma.service.ts           # the single Prisma client (connection pool)
├── generated/prisma/               # Prisma client, generated by npm install (gitignored)
├── payments/
│   ├── payments.module.ts
│   ├── payments.controller.ts      # POST /process-payment
│   ├── payments.service.ts         # charges and records the payment
│   └── dto/
│       ├── process-payment.dto.ts  # request body + validation rules
│       └── payment-response.dto.ts # response shape
├── idempotency/
│   ├── idempotency.module.ts
│   ├── idempotent.decorator.ts     # @Idempotent()
│   ├── idempotency.interceptor.ts  # header, fingerprint, X-Cache-Hit
│   ├── idempotency.service.ts      # exactly-once rules, key status
│   ├── idempotency.store.ts        # storage contract
│   ├── prisma-idempotency.store.ts # PostgreSQL storage + expiry (Developer's Choice)
│   ├── idempotency-keys.controller.ts # GET /idempotency-keys/{key}
│   ├── idempotency-record.ts       # record types
│   ├── idempotency.constants.ts    # header names, error messages
│   ├── request-fingerprint.ts      # SHA-256 of canonical request
│   └── dto/
│       └── idempotency-key-status.dto.ts # key status response shape
├── health/
│   ├── health.module.ts
│   ├── health.controller.ts        # GET /health, GET /ready
│   ├── health.service.ts           # database check
│   └── dto/
│       ├── health-response.dto.ts
│       └── readiness-response.dto.ts
└── simulations/
    ├── simulations.module.ts
    ├── simulations.controller.ts   # POST /simulations/duplicate-payments
    ├── simulations.service.ts      # sends the copies, builds the report
    └── dto/
        ├── simulate-duplicate-payments.dto.ts
        └── duplicate-payments-report.dto.ts
test/
├── create-test-app.ts              # boots the app like main.ts, on a random port
├── payments.e2e-spec.ts
├── idempotency-keys.e2e-spec.ts
├── prisma-idempotency.store.e2e-spec.ts
├── health.e2e-spec.ts
├── simulations.e2e-spec.ts
├── public-access.e2e-spec.ts
└── swagger.e2e-spec.ts
```
