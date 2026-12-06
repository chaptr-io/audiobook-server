# Audiobook Server

Self-hosted, API-first audiobook server built with **Bun**, **Hono**, **Zod OpenAPI**, **SQLite (`bun:sqlite` + Drizzle ORM)**, **FFmpeg/FFprobe**, and a **React + Vite + Tailwind CSS** web player — 100% Dockerized.

## Quick Start (100% Docker)

```bash
cp .env.example .env
# Set AUDIOBOOKS_HOST_DIR in .env to point to your audiobooks folder
docker compose up --build
```

- **Web Player (dev):** `http://localhost:5173`
- **API Docs (Scalar):** `http://localhost:3000/api/docs`
- **OpenAPI 3.1 Spec:** `http://localhost:3000/api/openapi.json`
- **Health Check:** `http://localhost:3000/health`

In production (`docker build --target prod -t audiobook-server:prod .`), the built React web app is bundled into the single container and served directly by Hono on port `3000`.

## Running Tests & Typecheck in Docker

```bash
# Server automated API tests (generates .mp3/.m4b/.m4a fixtures on the fly via ffmpeg)
docker compose run --rm api bun test

# TypeScript typechecks
docker compose run --rm api bun run typecheck
docker compose run --rm web bun run typecheck

# Production build check (web + server in a single image)
docker build --target prod -t audiobook-server:prod .
```

## Project Layout

- `server/` — Bun + Hono REST API, SQLite/Drizzle migrations, library scanner (with optional `metadata.json` & `cover.jpg`/`cover.png` sidecars), HTTP 206 Range streamer, and automated tests.
- `web/` — React + Vite + Tailwind CSS web UI & persistent audio player.
- `audiobooks/` — Default local directory mounted into `/audiobooks`.
