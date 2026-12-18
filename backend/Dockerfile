FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PYTHONPATH=/factory/backend

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg libsndfile1 build-essential curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /factory/backend
COPY backend/requirements.txt /factory/backend/requirements.txt
RUN pip install --no-cache-dir -r /factory/backend/requirements.txt

COPY backend /factory/backend
EXPOSE 8000
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
