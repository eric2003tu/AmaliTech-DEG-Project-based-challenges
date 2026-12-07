# Idempotency Gateway: the "Pay-Once" Protocol

Solution to the AmaliTech DEG backend challenge **Idempotency-Gateway**: a payment API that charges every payment exactly once, however many times a client retries it.

The project, with its architecture diagrams, setup instructions, API documentation, design decisions and Developer's Choice, is in **[`backend/Idempotency-gateway`](backend/Idempotency-gateway/README.md)**.

## Quick start

```bash
cd backend/Idempotency-gateway
npm install
cp .env.example .env   # set DATABASE_URL to a PostgreSQL database
npm start              # Swagger UI at http://localhost:3000/docs
```
