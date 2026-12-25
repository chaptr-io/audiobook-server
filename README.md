# Advanced Audiobook Server

Self-hosted, API-first audiobook server with a **Bun + Hono + SQLite** backend, a **React + Vite + Tailwind** PWA web player, a native **Kotlin + Jetpack Compose + Media3** Android app, and **Audiobookshelf-compatible iOS client support** — 100% Dockerized.

## Key Features

- **Multi-User & Multi-Device Auth:** Role-based access control (`admin` / `user`), per-device sessions, Argon2id password hashing, dual Bearer + `HttpOnly` cookie auth, and refresh token rotation with a grace window for flaky mobile networks.
- **Smart Library Scanning & Organization:** Supports `.m4b`, `.m4a`, `.mp4`, `.mp3`, `.opus`, and `.ogg` (single or multi-file folders), embedded chapters & cover art, sidecar `metadata.json` sync, fingerprint-based move recovery, an **Inbox** import workflow, templated file organizer, and a soft-delete **Recycle Bin**.
- **Metadata & Matching:** Audible / Audnexus / external metadata matching (including series & missing-book tracking), author/narrator merging, and background metadata embedding (`FFmpeg` / `Mutagen`) with live SSE progress.
- **Cross-Device Playback & Offline Sync:** Authenticated HTTP `206` Range streaming, conflict-safe progress & delta sync, bookmarks, notes, playback history, loudness analysis, sleep timer, smart rewind, and offline downloads on both Web PWA and Android.
- **Android App:** Native ExoPlayer/Media3 playback, Android Auto browse tree, home-screen widgets, offline library, and in-app WebView integration.
- **iOS Client Support (Audiobookshelf API):** Built-in Audiobookshelf-compatible API at `/abs` (enabled by default via `ENABLE_ABS_COMPAT`), allowing you to connect iOS clients that support Audiobookshelf such as Plappa, ShelfPlayer, and the Audiobookshelf app.
- **Admin & Observability:** Listening stats, scheduled background tasks, activity history, structured logs, and OpenAPI 3.1 / Scalar docs.

## Quick Start (Docker Compose)

1. Create a `compose.yml` file (replace `./audiobooks` with the path to your audiobook folder):

```yaml
services:
  audiobook-server:
    image: ghcr.io/chaptr-io/audiobook-server:latest
    container_name: audiobook-server
    restart: unless-stopped
    # Match your host folder's UID:GID (run `id -u` / `id -g` on Linux, or use "0:0"
    # if the folder is owned by root, e.g., Dockge/Portainer) so the container can write to 
    # ./data and ./audiobooks.
    user: "1000:1000"
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    # /tmp Option 1 (default): Fast in-memory tmpfs (auto-cleaned on restart).
    # Metadata embedding with remux can temporarily hold 2x a book's size in /tmp,
    # so 8g safely covers audiobooks up to ~3-4 GB (only uses RAM while in use).
    # For larger books or lower-RAM hosts, comment this out and use Option 2 below.
    tmpfs:
      - /tmp:rw,noexec,nosuid,size=8g
    ports:
      - "3000:3000"
    environment:
      TZ: America/Los_Angeles
      # Set to "true" only when running behind a trusted reverse proxy (Caddy, Nginx,
      # Cloudflare Tunnel) so X-Forwarded-* headers are honored safely.
      TRUST_PROXY: "false"
    volumes:
      # App database, covers, backups, and auto-generated secrets:
      - ./data:/data
      # /tmp Option 2: Disk-backed /tmp (recommended for multi-GB audiobook metadata embedding).
      # Uncomment this line and comment out tmpfs above.
      # - ./tmp:/tmp
      # Your audiobook library folder (replace ./audiobooks with your path):
      - ./audiobooks:/audiobooks
```

2. Create the folders (so Linux sets your user ownership) and start the server:

```bash
mkdir -p data audiobooks
docker compose up -d
```

3. Open **http://localhost:3000** — the first user to register automatically becomes an **Admin**.

See [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md) for updating, backups, and reverse-proxy HTTPS setup, or build directly from this repository:

```bash
docker compose -f docker-compose.prod.yml up -d --build
```

## Development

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

## Development CLI (`./dev`)

All tooling runs inside Docker via `./dev` (using fast `docker compose exec -T` when containers are up):

```bash
./dev check                  # Smart diff check (versions + lint + typecheck + tests; add --build, --no-tests, or --base <ref>)
./dev check --all            # Run all checks across server, web, and Android
./dev ci                     # Pre-push local CI: check + Android release APK + prod Docker build & E2E (add --all or --no-e2e)
./dev lint [api|web|all]     # Oxlint & Oxfmt check
./dev format [api|web|all]   # Auto-format server/ and web/ with Oxfmt
./dev test [api|web|android|android-instrumented|all]
./dev e2e                    # Playwright browser E2E smoke tests against prod Docker image
./dev typecheck [api|web|all]
./dev build [web|android|android-release|all]
./dev restart [api|web|all]  # Restart running container(s)
./dev logs [api|web]         # Tail Docker container logs
./dev install-hooks          # Install repository git hooks
./dev check-versions         # Verify SemVer versions match changelogs
./dev bump-web --patch "Title" "Change 1"
./dev bump-android --patch "Title" "Change 1"
./dev audit-matches [--source inbox|library|all] [--limit 25] [--out report.json] [--diff base.json]
./dev capture-match --title "Title" [--author "Author"] [--narrator "Narrator"] [--slug name]
./dev help                   # Show full ./dev CLI help
```

## Environment Variables

All server configuration options are documented with defaults in [`.env.example`](.env.example):

- **Server & Logging:** `PORT` (`3000`), `WEB_PORT` (`5173`, dev only), `VITE_API_PROXY_TARGET` (dev Vite proxy target), `NODE_ENV` (`development`), `TZ`, `LOG_FORMAT` (`text` | `json`), `ENABLE_API_DOCS`, `ENABLE_ABS_COMPAT` (`true` — mounts an Audiobookshelf-compatible API at `/abs` for iOS/Android ABS clients like Plappa, ShelfPlayer, and Audiobookshelf)
- **Auth & Security:** `JWT_SECRET` (auto-generated if unset), `ALLOW_REGISTRATION` (`false`), `ACCESS_TOKEN_TTL_SEC` (`900`), `REFRESH_TOKEN_TTL_DAYS` (`30`), `REFRESH_GRACE_SEC` (`20`), `COOKIE_SECURE` (`auto` | `true` | `false`), `CORS_ORIGINS`, `TRUST_PROXY` (`false`), `PUBLIC_URL` (canonical external origin for OIDC/SSO callbacks)
- **Paths:** `DATA_DIR` (`/data`), `DATABASE_PATH`, `AUDIOBOOKS_DIR` (`/audiobooks`), `AUDIOBOOKS_HOST_DIR`, `INBOX_DIR`, `WEB_DIST_DIR`, `ANDROID_APK_PATH`
- **Scanner, Audio & Metadata:** `SCAN_CONCURRENCY` (`8`), `SCAN_WALK_CONCURRENCY` (`24`), `OPUS_ENCODE_WORKERS` (auto, max `32`), `GOOGLE_BOOKS_API_KEY`. Optional **Audio Intro Identification** (Admin → Integrations) slices short intro/outro clips via `ffmpeg` and supports either the Gemini API, the built-in local Whisper Docker container (`./dev up --whisper`), or any custom OpenAI-compatible `/v1/audio/transcriptions` endpoint.

## Project Layout

- `server/` — Bun + Hono REST API, Drizzle/SQLite schema & migrations, library scanner, organizer, inbox, batch jobs, Range streamer, and automated tests.
- `web/` — React 19 + Vite + Tailwind CSS v4 PWA web UI, persistent audio player, offline storage, and unit tests.
- `android/` — Kotlin + Jetpack Compose + Media3 Android client (offline playback, Android Auto, widgets, and JVM unit tests).
- `audiobooks/` — Default local directory mounted into `/audiobooks`.

## License

This project is licensed under the **[PolyForm Noncommercial License 1.0.0](LICENSE)** (see also [NOTICE](NOTICE)).

- **Permitted:** Free for personal, self-hosted, educational, charitable, and other noncommercial use, modification, and redistribution.
- **Not Permitted:** Commercial use, resale, or offering this software as a paid/commercial hosted service without separate written permission from `chaptr-io`.
