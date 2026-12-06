# Audiobook Server

Self-hosted, API-first audiobook server with a **Bun + Hono + SQLite** backend, a **React + Vite + Tailwind** PWA web player, and a native **Kotlin + Jetpack Compose + Media3** Android app — 100% Dockerized.

## Key Features

- **Multi-User & Multi-Device Auth:** Role-based access control (`admin` / `user`), per-device sessions, Argon2id password hashing, dual Bearer + `HttpOnly` cookie auth, and refresh token rotation with a grace window for flaky mobile networks.
- **Smart Library Scanning & Organization:** Supports `.m4b`, `.m4a`, and `.mp3` (single or multi-file folders), embedded chapters & cover art, sidecar `metadata.json` sync, fingerprint-based move recovery, an **Inbox** import workflow, templated file organizer, and a soft-delete **Recycle Bin**.
- **Metadata & Matching:** Audible / Audnexus / external metadata matching (including series & missing-book tracking), author/narrator merging, and background metadata embedding (`FFmpeg` / `Mutagen`) with live SSE progress.
- **Cross-Device Playback & Offline Sync:** Authenticated HTTP `206` Range streaming, conflict-safe progress & delta sync, bookmarks, notes, playback history, loudness analysis, sleep timer, smart rewind, and offline downloads on both Web PWA and Android.
- **Android App:** Native ExoPlayer/Media3 playback, Android Auto browse tree, home-screen widgets, offline library, and in-app WebView integration.
- **Admin & Observability:** Listening stats, scheduled background tasks, activity history, structured logs, and OpenAPI 3.1 / Scalar docs.

## Quick Start (Development)

```bash
cp .env.example .env
# Set AUDIOBOOKS_HOST_DIR in .env to point to your audiobooks folder
./dev up
```

- **Web Player (dev):** `http://localhost:5173`
- **API Docs (Scalar):** `http://localhost:3000/api/docs`
- **OpenAPI 3.1 Spec:** `http://localhost:3000/api/openapi.json`
- **Health Check:** `http://localhost:3000/health`

To also start the Android build/test container:

```bash
./dev up --android
```

## Production Deployment

For the fastest zero-config deployment using the prebuilt image (`ghcr.io/chaptr-io/audiobook-server:latest`), see [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md) and [`compose.release.yml`](compose.release.yml) — no `.env` file or manual `JWT_SECRET` required.

To build and run directly from this repository (`Dockerfile` target `prod`, hardened read-only container):

```bash
# Optional: create .env to set AUDIOBOOKS_HOST_DIR or custom env vars
# JWT_SECRET is auto-generated in /data/.jwt-secret if omitted, and COOKIE_SECURE=auto detects HTTP vs HTTPS
docker compose -f docker-compose.prod.yml up -d --build
```

## Development CLI (`./dev`)

All tooling runs inside Docker via `./dev` (using fast `docker compose exec -T` when containers are up):

```bash
./dev check                  # Smart diff check (versions + lint + typecheck + tests + build)
./dev check --all            # Run all checks across server, web, and Android
./dev lint [api|web|all]     # Biome lint & format check
./dev format [api|web|all]   # Auto-format server/ and web/ with Biome
./dev test [api|web|android|all]
./dev e2e                    # Playwright browser E2E smoke tests against prod Docker image
./dev typecheck [api|web|all]
./dev build [web|android|all]
./dev restart [api|web|all]  # Restart running container(s)
./dev check-versions         # Verify SemVer versions match changelogs
./dev bump-web --patch "Title" "Change 1"
./dev bump-android --patch "Title" "Change 1"
```

## Project Layout

- `server/` — Bun + Hono REST API, Drizzle/SQLite schema & migrations, library scanner, organizer, inbox, batch jobs, Range streamer, and automated tests.
- `web/` — React 19 + Vite + Tailwind CSS v4 PWA web UI, persistent audio player, offline storage, and unit tests.
- `android/` — Kotlin + Jetpack Compose + Media3 Android client (offline playback, Android Auto, widgets, and JVM unit tests).
- `audiobooks/` — Default local directory mounted into `/audiobooks`.
