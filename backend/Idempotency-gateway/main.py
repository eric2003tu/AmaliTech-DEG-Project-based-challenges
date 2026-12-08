import os
import time
import json
import hashlib
import asyncio
import logging
import sys
from uuid import uuid4
from datetime import datetime, timezone, timedelta


from fastapi import FastAPI, Request, Header, HTTPException
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field


from sqlalchemy import (
   create_engine, Column, Integer, Text, String, JSON, TIMESTAMP, func
)
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker, declarative_base


# Database to use: a local SQLite file by default, PostgreSQL when DATABASE_URL is set.
DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./dev.db")


# Connection to the database (SQLite needs check_same_thread=False for multiple threads).
engine = create_engine(DATABASE_URL, connect_args={
                      "check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {})
# Opens a new database session; each request uses its own.
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)
# Parent class of the database tables (models).
Base = declarative_base()




class IdempotencyRecord(Base):
   """One row per Idempotency-Key: request hash, status, saved response and expiry date."""
   __tablename__ = "idempotency_records"
   id = Column(Integer, primary_key=True, index=True)
   idempotency_key = Column(Text, unique=True, nullable=False, index=True)
   payload_hash = Column(Text, nullable=False)
   status = Column(String(32), nullable=False)
   response_body = Column(JSON, nullable=True)
   response_status = Column(Integer, nullable=True)
   created_at = Column(TIMESTAMP(timezone=True), server_default=func.now())
   updated_at = Column(TIMESTAMP(timezone=True),
                       server_default=func.now(), onupdate=func.now())
   expires_at = Column(TIMESTAMP(timezone=True), nullable=True)




def canonical_json(obj: dict) -> str:
   """Turn a dict into fixed JSON text (sorted keys, no spaces) so field order doesn't matter."""
   return json.dumps(obj, sort_keys=True, separators=(',', ':'))




def payload_hash_of(obj: dict) -> str:
   """SHA-256 fingerprint of a request body, to tell whether a retry is the same payment."""
   canonical = canonical_json(obj)
   return hashlib.sha256(canonical.encode('utf-8')).hexdigest()




# The web application: serves the API, and Swagger UI at /docs.
app = FastAPI(title="Idempotency Gateway",
             version="0.1.0", openapi_url="/openapi.json")




class PaymentRequest(BaseModel):
   """Body of POST /process-payment: amount, currency and optional details."""
   amount: int = Field(..., example=100)
   currency: str = Field("GHS", example="GHS")
   metadata: dict | None = Field(None, example={"order_id": "abc-123"})




class PaymentResponse(BaseModel):
   """Response of a successful payment: status message and transaction id."""
   status: str
   id: str




def _swagger_url() -> str:
    """Build the Swagger UI address printed at startup from PUBLIC_URL, or --host and --port."""
    public_url = os.getenv("PUBLIC_URL")
    if public_url:
        return public_url.rstrip("/") + app.docs_url
    options = {"--host": os.getenv("UVICORN_HOST", "127.0.0.1"),
               "--port": os.getenv("UVICORN_PORT", "8000")}
    args = sys.argv[1:]
    for i, arg in enumerate(args):
        name, _, value = arg.partition("=")
        if name in options:
            if not value and i + 1 < len(args):
                value = args[i + 1]
            options[name] = value or options[name]
    host = options["--host"]
    if host in ("0.0.0.0", "::"):
        host = "127.0.0.1"  # listening on every interface: reachable locally here
    return f"http://{host}:{options['--port']}{app.docs_url}"


@app.on_event("startup")
async def on_startup():
    """At startup: create the table, start the cleanup task and print the Swagger URL."""
    Base.metadata.create_all(bind=engine)
    # start background cleanup task
    asyncio.create_task(_cleanup_expired_task())
    logging.getLogger("uvicorn.error").info(
        "Server documentation (Swagger UI) is running on %s", _swagger_url())


# How many days an idempotency record is kept (default 30).
IDEMPOTENCY_TTL_DAYS = int(os.getenv("IDEMPOTENCY_TTL_DAYS", "30"))
# How often expired records are deleted, in seconds (default once a day).
CLEANUP_INTERVAL_SECONDS = int(os.getenv("CLEANUP_INTERVAL_SECONDS", "86400"))


async def _cleanup_expired_task():
    """Delete expired records every CLEANUP_INTERVAL_SECONDS (the Developer's Choice)."""
    while True:
        try:
            session = SessionLocal()
            now = datetime.now(timezone.utc)
            session.query(IdempotencyRecord).filter(IdempotencyRecord.expires_at != None).filter(IdempotencyRecord.expires_at < now).delete(synchronize_session=False)
            session.commit()
        except Exception:
            pass
        finally:
            try:
                session.close()
            except Exception:
                pass
        await asyncio.sleep(CLEANUP_INTERVAL_SECONDS)




@app.post(
   "/process-payment",
   response_model=PaymentResponse,
   status_code=201,
   summary="Process Payment",
)
async def process_payment(
   payload: PaymentRequest, idempotency_key: str = Header(..., alias="Idempotency-Key")
):
   """Charge once per Idempotency-Key: retries get the saved response, another body gets 409."""
   if not idempotency_key:
       raise HTTPException(
           status_code=400, detail="Missing Idempotency-Key header")


   phash = payload_hash_of(payload.dict())


   session = SessionLocal()
   try:
       # Try to create the idempotency record as processing
       rec = IdempotencyRecord(
           idempotency_key=idempotency_key,
           payload_hash=phash,
           status='processing',
           expires_at=(datetime.now(timezone.utc) + timedelta(days=IDEMPOTENCY_TTL_DAYS)),
       )
       session.add(rec)
       session.commit()


       # Simulate payment processing
       time.sleep(2)
       txn_id = str(uuid4())
       response_body = {
           "status": f"Charged {payload.amount} {payload.currency}", "id": txn_id}
       response_status = 201


       # Persist response
       rec.response_body = response_body
       rec.response_status = response_status
       rec.status = 'completed'
       rec.updated_at = datetime.now(timezone.utc)
       session.add(rec)
       session.commit()


       return JSONResponse(status_code=response_status, content=response_body)


   except IntegrityError:
       session.rollback()
       existing = session.query(IdempotencyRecord).filter_by(
           idempotency_key=idempotency_key).one_or_none()
       if not existing:
           raise HTTPException(
               status_code=500, detail="Unexpected idempotency error")


       if existing.payload_hash != phash:
           raise HTTPException(
               status_code=409, detail="Idempotency key already used for a different request body.")


       # If still processing, wait for completion (in-flight check)
       wait_seconds = 10
       poll_interval = 0.1
       waited = 0.0
       while existing.status == 'processing' and waited < wait_seconds:
           time.sleep(poll_interval)
           waited += poll_interval
           session.refresh(existing)


       if existing.status == 'processing':
           raise HTTPException(
               status_code=500, detail="Timeout waiting for in-flight request to complete")


       # Return stored response
       headers = {"X-Cache-Hit": "true"}
       return JSONResponse(status_code=existing.response_status or 200, content=existing.response_body or {}, headers=headers)
   finally:
       session.close()


if __name__ == "__main__":
    # `python main.py` starts the server on http://127.0.0.1:8000 with auto-reload.
    import uvicorn

    # Run from this file's folder so dev.db is created here, wherever the command is typed.
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    uvicorn.run(
        "main:app",
        host=os.getenv("UVICORN_HOST", "127.0.0.1"),
        port=int(os.getenv("UVICORN_PORT", "8000")),
        reload=True,
    )



