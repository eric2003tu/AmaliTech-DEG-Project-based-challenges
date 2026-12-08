# Idempotency Gateway — The "Pay-Once" Protocol

A payment API for **FinSafe Transactions Ltd.** that processes every payment **exactly once**, however many times a client retries it.

When a shop's server times out, it retries the payment request. Without protection, both requests are processed and the customer is charged twice. This gateway enforces the `Idempotency-Key` contract: the first request with a key is processed and its response saved; every later request with the same key gets the saved response back immediately, without being charged again. That includes a duplicate that arrives while the first request is still being processed.

Built with **Python**, **FastAPI** (automatic Swagger docs and request validation) and **SQLAlchemy** (SQLite by default, PostgreSQL in production).

---

## Contents

1. [Architecture](#1-architecture)
2. [Setup](#2-setup)
3. [API documentation](#3-api-documentation)
4. [Design decisions](#4-design-decisions)
5. [Developer's Choice: key expiry and automatic cleanup](#5-developers-choice-idempotency-key-expiry-and-automatic-cleanup)
6. [How the requirements are met](#6-how-the-requirements-are-met)
7. [Project structure](#7-project-structure)

---

## 1. Architecture

### Request flow

Every `POST /process-payment` goes through this flow before any payment is processed:

```mermaid
flowchart TD
    A["POST /process-payment"] --> B{"Idempotency-Key header and body valid?"}
    B -- "No" --> R422["422 Unprocessable Entity"]
    B -- "Yes" --> C["Hash the body: SHA-256 of canonical JSON"]
    C --> D{"INSERT the key with status processing"}
    D -- "Inserted, new key" --> E["Simulate the payment (2 seconds)"]
    E --> F["Save the response and status code, status completed"]
    F --> R201["201 Created, Charged 100 GHS"]
    D -- "Key already exists" --> G{"Same body hash?"}
    G -- "No" --> R409["409 Conflict, key used for a different body"]
    G -- "Yes" --> H{"Status of the key?"}
    H -- "completed" --> K["Replay the saved response with X-Cache-Hit true"]
    H -- "processing" --> W["Re-read the key every 100 ms, up to 10 s"]
    W -- "completed" --> K
    W -- "still processing after 10 s" --> R500["500 Timeout waiting for the first request"]
```

### Two identical requests at the same time (the "in-flight" case)

```mermaid
sequenceDiagram
    autonumber
    participant A as Client A (first request)
    participant B as Client B (duplicate)
    participant G as Gateway (FastAPI)
    participant DB as Database

    A->>G: POST /process-payment, key K, 100 GHS
    G->>DB: INSERT key K with status processing
    DB-->>G: inserted, so K belongs to request A
    Note over G: simulating the payment (2 s)
    B->>G: POST /process-payment, key K, 100 GHS
    G->>DB: INSERT key K
    DB-->>G: unique constraint violation, K exists
    G->>DB: read K, same hash, still processing
    loop every 100 ms until K is completed
        G->>DB: re-read K
    end
    G->>DB: UPDATE K to completed and save the response
    G-->>A: 201 Created, Charged 100 GHS
    DB-->>G: K is completed
    G-->>B: same 201 and same body, X-Cache-Hit true
```

### Data model

One table, `idempotency_records`, created automatically when the server starts:

| Column | Type | Meaning |
| --- | --- | --- |
| `id` | integer, primary key | |
| `idempotency_key` | text, **unique**, not null | The client's `Idempotency-Key`. The unique constraint is what lets only one request claim a key. |
| `payload_hash` | text, not null | SHA-256 of the canonical request body |
| `status` | varchar(32), not null | `processing` or `completed` |
| `response_body` | JSON | The response to replay |
| `response_status` | integer | The status code to replay |
| `created_at`, `updated_at` | timestamp with time zone | |
| `expires_at` | timestamp with time zone | When the record may be deleted (see the Developer's Choice) |

---

## 2. Setup

### Quick start

Run either command from the `backend/Idempotency-gateway` folder, then open **http://localhost:8000/docs**.

**With Docker Compose** (API + PostgreSQL; only Docker is needed, see [Docker Compose](#docker-compose-api--postgresql)):

```bash
docker compose up --build
```

**With Python** (bash on Windows, such as Git Bash; once the virtual environment is set up as shown below):

```bash
source .venv/Scripts/activate
python main.py
```

**Requirements for running with Python:** Git and **Python 3.10 or 3.11**. The pinned PostgreSQL driver (`psycopg2-binary==2.9.6`) has no builds for newer Python versions. No database setup is needed: the server uses a local SQLite file by default.

### Windows (Git Bash)

```bash
git clone https://github.com/eric2003tu/AmaliTech-DEG-Project-based-challenges.git
cd AmaliTech-DEG-Project-based-challenges/backend/Idempotency-gateway
py -3.11 -m venv .venv
source .venv/Scripts/activate
pip install -r requirements.txt
python main.py
```

### Windows (PowerShell)

```powershell
git clone https://github.com/eric2003tu/AmaliTech-DEG-Project-based-challenges.git
cd AmaliTech-DEG-Project-based-challenges\backend\Idempotency-gateway
py -3.11 -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
.venv\Scripts\python main.py
```

### Linux / macOS

```bash
git clone https://github.com/eric2003tu/AmaliTech-DEG-Project-based-challenges.git
cd AmaliTech-DEG-Project-based-challenges/backend/Idempotency-gateway
python3.11 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python main.py
```

`python main.py` starts Uvicorn on port 8000 with auto-reload. Shorter still: activate the virtual environment once per terminal (`.venv\Scripts\activate` in PowerShell, `source .venv/Scripts/activate` in Git Bash on Windows, `source .venv/bin/activate` on Linux / macOS), then start the server with:

```
python main.py
```

When the server is up, the console shows where the documentation is:

```
INFO:     Uvicorn running on http://127.0.0.1:8000 (Press CTRL+C to quit)
INFO:     Server documentation (Swagger UI) is running on http://127.0.0.1:8000/docs
INFO:     Application startup complete.
```

Open **http://127.0.0.1:8000/docs** to try the API from the browser. To use another port, set `UVICORN_PORT` first (`$env:UVICORN_PORT = "8080"` in PowerShell, `export UVICORN_PORT=8080` on Linux / macOS), or start Uvicorn directly: `python -m uvicorn main:app --reload --port 8080`.

### Configuration

Settings are read from environment variables. Set them in the terminal **before** starting the server (a `.env` file is not read):

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATABASE_URL` | `sqlite:///./dev.db` | Database connection. The SQLite file is created in the folder you start the server from. |
| `IDEMPOTENCY_TTL_DAYS` | `30` | How long an idempotency record is kept |
| `CLEANUP_INTERVAL_SECONDS` | `86400` (24 h) | How often expired records are deleted |

To use PostgreSQL instead of SQLite:

```powershell
# Windows (PowerShell)
$env:DATABASE_URL = "postgresql://user:password@localhost:5432/idempotency_db"
```

```bash
# Linux / macOS
export DATABASE_URL="postgresql://user:password@localhost:5432/idempotency_db"
```

The table is created automatically at startup.

### Docker Compose (API + PostgreSQL)

One command starts the API and its own PostgreSQL database. It needs Docker Desktop (Windows, macOS) or Docker Engine with the Compose plugin (Linux).

From the root of the repository:

```bash
cd backend/Idempotency-gateway
docker compose up --build
```

The console shows the logs of both containers. When the API is ready, it prints where to open the documentation:

```
api-1  | INFO:     Server documentation (Swagger UI) is running on http://localhost:8000/docs
api-1  | INFO:     Application startup complete.
api-1  | INFO:     Uvicorn running on http://0.0.0.0:8000 (Press CTRL+C to quit)
```

Open **http://localhost:8000/docs**. (`0.0.0.0` is the address inside the container; from your machine, use `localhost`.) To run in the background instead, add `-d`, then follow the API's logs with `docker compose logs -f api`.

| Service | What it runs |
| --- | --- |
| `db` | PostgreSQL 17. Data is kept in the `pgdata` volume, so payments and keys survive restarts. A health check reports when it accepts connections. |
| `api` | The gateway, built from the `Dockerfile` and run as a non-root user. It starts only once the database is healthy, has its own health check, and restarts automatically if it stops. |

Settings can be overridden in the shell or in a `.env` file next to `docker-compose.yml`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `API_PORT` | `8000` | Port on your machine for the API |
| `POSTGRES_USER` / `POSTGRES_PASSWORD` / `POSTGRES_DB` | `gateway` / `gateway` / `idempotency` | Database credentials and name. Change the password outside local development. |
| `IDEMPOTENCY_TTL_DAYS`, `CLEANUP_INTERVAL_SECONDS` | `30`, `86400` | As in [Configuration](#configuration) |

To stop: `docker compose down`. To also delete the database: `docker compose down -v`.

---

## 3. API documentation

### Endpoints

| Method | Route | Purpose |
| --- | --- | --- |
| `POST` | `/process-payment` | Process a payment once per `Idempotency-Key` |
| `GET` | `/docs` | Swagger UI: interactive documentation |
| `GET` | `/redoc` | ReDoc documentation |
| `GET` | `/openapi.json` | OpenAPI schema |

### `POST /process-payment`

**Headers**

| Header | Required | Notes |
| --- | --- | --- |
| `Content-Type: application/json` | yes | |
| `Idempotency-Key` | yes | Any unique string, e.g. a UUID. Use a new key for each payment, and **the same key for every retry** of that payment. |

**Body**

| Field | Type | Required | Notes |
| --- | --- | --- | --- |
| `amount` | integer | yes | e.g. `100` |
| `currency` | string | no | Defaults to `"GHS"` |
| `metadata` | object | no | e.g. `{"order_id": "abc-123"}` |

All three fields are part of the request hash: the same key with any different value is rejected.

**Responses**

| Status | When | Body |
| --- | --- | --- |
| `201 Created` | First request with this key: the payment is processed (about 2 s) | `{"status": "Charged 100 GHS", "id": "<transaction id>"}` |
| `201 Created` + `X-Cache-Hit: true` | Same key and same body: the saved response is replayed, nothing is processed again | Exactly the first response's body |
| `409 Conflict` | Same key, different body | `{"detail": "Idempotency key already used for a different request body."}` |
| `422 Unprocessable Entity` | Missing `Idempotency-Key` header, or an invalid body | FastAPI validation error |
| `500 Internal Server Error` | A duplicate waited 10 s and the first request had still not finished, or an unexpected error | `{"detail": "..."}` |

### Example requests

The examples use `curl` (Linux, macOS, Git Bash). In PowerShell, use `curl.exe` and escape the inner quotes: `-d '{\"amount\": 100, \"currency\": \"GHS\"}'`.

**1. First payment** (takes about 2 seconds)

```bash
curl -i -X POST http://127.0.0.1:8000/process-payment \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-1001" \
  -d '{"amount": 100, "currency": "GHS"}'
```

```http
HTTP/1.1 201 Created
content-type: application/json

{"status":"Charged 100 GHS","id":"84523c4e-dfb6-4697-b7a8-45b7a2b371ee"}
```

**2. Retry with the same key and body** (instant, no second charge)

Field order doesn't matter: `{"currency": "GHS", "amount": 100}` is the same payment. The response came back in 7 ms, with the same `id`:

```http
HTTP/1.1 201 Created
x-cache-hit: true
content-type: application/json

{"status":"Charged 100 GHS","id":"84523c4e-dfb6-4697-b7a8-45b7a2b371ee"}
```

**3. Same key, different amount** (rejected)

```bash
curl -i -X POST http://127.0.0.1:8000/process-payment \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-1001" \
  -d '{"amount": 500, "currency": "GHS"}'
```

```http
HTTP/1.1 409 Conflict
content-type: application/json

{"detail":"Idempotency key already used for a different request body."}
```

**4. Two identical requests at the same time** (one payment, two identical answers)

```bash
for i in 1 2; do
  curl -s -i -X POST http://127.0.0.1:8000/process-payment \
    -H "Content-Type: application/json" \
    -H "Idempotency-Key: order-1002" \
    -d '{"amount": 50, "currency": "USD"}' &
done; wait
```

Both return `201 Created` after about 2 seconds with the same body, `{"status":"Charged 50 USD","id":"9671f935-..."}`. The duplicate also carries `x-cache-hit: true`. The payment was processed once.

**5. Missing `Idempotency-Key`**

```bash
curl -i -X POST http://127.0.0.1:8000/process-payment \
  -H "Content-Type: application/json" \
  -d '{"amount": 100, "currency": "GHS"}'
```

```http
HTTP/1.1 422 Unprocessable Entity
content-type: application/json

{"detail":[{"loc":["header","Idempotency-Key"],"msg":"field required","type":"value_error.missing"}]}
```

---

## 4. Design decisions

**The database decides who gets a key.** A request claims its key by inserting a row with `status = processing`. The `idempotency_key` column is unique, so when two requests arrive together, exactly one insert succeeds. The other gets a unique-constraint error and reads the existing row instead. There is no check-then-insert gap, so there is no race condition, and no locks are needed.

**"Same request" means the same body hash.** The body is converted to canonical JSON (keys sorted, no whitespace) and hashed with SHA-256. A retry that sends the same fields in a different order is recognised as the same payment. Any changed value (100 → 500) changes the hash, and the request is rejected. Only the hash is stored, not the request itself.

**The response is saved with its status code.** A replay returns the stored status code and body unchanged: same `id`, same message. `X-Cache-Hit: true` marks every replayed response.

**Duplicates wait instead of failing.** A duplicate that finds the key still `processing` re-reads the row every 100 ms and returns the first request's result as soon as it is saved. It never answers `409`, which is the bonus story. It gives up after 10 seconds, so a request whose first attempt never finishes can't hang forever.

**`409 Conflict` for a reused key.** The brief allows `409` or `422`. FastAPI already uses `422` for invalid requests (such as a missing header), so `409` keeps "key reused for a different payment" distinct from "bad request".

**`201 Created`.** A successful payment creates a transaction, identified by its `id`.

**SQLite by default, PostgreSQL in production.** With no configuration, the server uses a local SQLite file and starts immediately, with no database to install. Setting `DATABASE_URL` switches to PostgreSQL. Records then survive restarts, and several server instances share one view of every key. SQLAlchemy makes the switch a single setting.

**One file.** The service is small, so the model, hashing, endpoint and cleanup task live in `main.py`, which can be read top to bottom.

**Known limitations and next steps**

- The 2-second simulation uses `time.sleep`, which blocks the server process while it runs. With one process, other requests wait for it. Run several processes (`--workers 4`) or switch to `asyncio.sleep` with async database access.
- If processing fails after the key is claimed, the record stays `processing`. Retries then wait 10 seconds and get `500` until the record expires. Deleting the record when processing fails would let the client retry at once.
- An expired record is replayed until the cleanup task deletes it. The lookup could also check `expires_at`.

---

## 5. Developer's Choice: idempotency key expiry and automatic cleanup

**What it does**

- Every record gets an expiry date when it is created: `expires_at = now + IDEMPOTENCY_TTL_DAYS` (30 days by default).
- A background task starts with the server and deletes expired records every `CLEANUP_INTERVAL_SECONDS` (once a day by default).
- Both values can be changed with environment variables, without touching the code.

**Why it matters for a payment company**

- **Bounded storage.** Without expiry, every payment ever made leaves a row, with its full response, in the table forever. The table, its index and the backups grow with every transaction, and lookups slow down.
- **Data minimisation.** Saved responses contain payment details. Financial regulators and privacy rules expect data to be kept only as long as it is needed.
- **No loss of safety.** Retries happen within seconds or minutes of the original request, so a key never needs to live forever. A 30-day window covers every realistic retry with a wide margin.

**The trade-off:** a request repeated after the window is treated as a new payment. Clients must create a new key for each payment and reuse it only for retries, which is the contract of the `Idempotency-Key` header anyway.

**Where:** the `expires_at` column of `IdempotencyRecord`, `_cleanup_expired_task()`, and `on_startup()` in `main.py`.

---

## 6. How the requirements are met

| Requirement | How |
| --- | --- |
| **Story 1:** `POST /process-payment` with an `Idempotency-Key` header and a JSON body | The endpoint requires the header and validates the body (`amount`, `currency`, `metadata`) |
| **Story 1:** simulated processing, `200`/`201` | 2-second delay, then `201 Created` |
| **Story 1:** response includes `"Charged 100 GHS"` | `{"status": "Charged 100 GHS", "id": "..."}` |
| **Story 2:** same key and payload are not processed again | The key's row exists, so the saved response is returned without the 2-second processing |
| **Story 2:** exact same body and status code | Both are stored with the key and returned unchanged |
| **Story 2:** `X-Cache-Hit: true` | Set on every replayed response |
| **Story 3:** same key, different body is rejected | `409 Conflict`, `"Idempotency key already used for a different request body."` |
| **Bonus:** request B doesn't start a new process | Its insert fails on the unique key, so it never processes |
| **Bonus:** request B doesn't return `409` | It waits for request A instead |
| **Bonus:** request B waits for and returns A's result | It re-reads the key until it is completed, then replays A's response |
| **Developer's Choice** | Key expiry and automatic cleanup ([section 5](#5-developers-choice-idempotency-key-expiry-and-automatic-cleanup)) |

---

## 7. Project structure

```
backend/Idempotency-gateway/
├── main.py                       # the whole service: data model, hashing, endpoint, cleanup task
├── requirements.txt              # pinned Python dependencies
├── Dockerfile                    # container image: Python 3.11, Uvicorn on port 8000, non-root user
├── docker-compose.yml            # API + PostgreSQL: docker compose up --build
├── .dockerignore
├── .gitignore
├── .github/workflows/ci-cd.yml   # CI/CD workflow: tests, image build, deployment
└── README.md
```
