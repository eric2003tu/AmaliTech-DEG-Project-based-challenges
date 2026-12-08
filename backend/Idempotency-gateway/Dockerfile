FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

# Every dependency ships as a prebuilt wheel for Python 3.11 (psycopg2-binary
# includes its own PostgreSQL client library), so no compiler or apt packages.
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY . /app

# Run as an unprivileged user, not root; it owns /app so SQLite can write dev.db there.
RUN useradd --create-home --uid 10001 appuser && chown -R appuser /app
USER appuser

EXPOSE 8000

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
