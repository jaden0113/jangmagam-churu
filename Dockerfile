# syntax=docker/dockerfile:1
# Stage 1: build the Next.js app (standalone output).
FROM node:22-bookworm-slim AS web
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# NEXT_PUBLIC_* values are baked in at build time. siteUrl() prefers the runtime SITE_URL anyway.
ARG NEXT_PUBLIC_SITE_URL=http://localhost:3847
ENV NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL}
RUN npm run build \
  && cp -a public .next/standalone/public \
  && mkdir -p .next/standalone/.next \
  && cp -a .next/static .next/standalone/.next/static

# Stage 2: runtime = Python 3.13 (numpy 2.5 needs >= 3.12) + Node + Korean font for the chart PNGs.
FROM python:3.13-slim-bookworm
RUN apt-get update \
  && apt-get install -y --no-install-recommends fonts-noto-cjk ca-certificates tzdata libstdc++6 \
  && rm -rf /var/lib/apt/lists/*
COPY --from=web /usr/local/bin/node /usr/local/bin/node

WORKDIR /app
COPY pipeline/requirements.txt pipeline/requirements.txt
RUN python -m venv /opt/venv \
  && /opt/venv/bin/pip install --no-cache-dir -r pipeline/requirements.txt
COPY pipeline pipeline
COPY --from=web /app/.next/standalone /app/standalone
# First-boot seed for the (initially empty) volume at /data.
COPY docker/seed-briefs /app/seed
COPY docker/entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh pipeline/run.sh

ENV TZ=Asia/Seoul \
    NODE_ENV=production \
    PYTHON_BIN=/opt/venv/bin/python \
    PIPELINE_ROOT=/app \
    DATA_DIR=/data \
    HOSTNAME=0.0.0.0 \
    PORT=3847 \
    NEXT_TELEMETRY_DISABLED=1
# Persistent data lives on a Railway Volume mounted at /data (the VOLUME keyword is not allowed on Railway).
EXPOSE 3847
ENTRYPOINT ["/entrypoint.sh"]
