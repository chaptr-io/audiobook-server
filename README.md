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
    init: true
    stop_grace_period: 30s
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "5"
        compress: "true"
    # Match your host folder's UID:GID (run `id -u` / `id -g` on Linux) so the container
    # can write to ./data, ./tmp, and ./audiobooks.
    user: "1000:1000"
    read_only: true
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    mem_limit: 4g
    pids_limit: 1024
    # Optional (16 GB+ RAM hosts): in-memory /tmp instead of ./tmp (comment out `- ./tmp:/tmp`
    # below and raise `mem_limit` to `8g`). Uses ~0 MB idle, up to ~2x book size (capped at 4g)
    # during metadata embedding/conversion, counted toward `mem_limit`.
    # tmpfs:
    #   - /tmp:rw,noexec,nosuid,size=4g
    ports:
      - "3000:3000"
    environment:
      TZ: America/Los_Angeles
      DOCKER_PROXY_URL: http://docker-proxy:2375
    volumes:
      # App database, covers, backups, and auto-generated secrets (keep on local disk):
      - ./data:/data
      # Disk-backed temp staging for metadata embedding/conversions
      - ./tmp:/tmp
      # Your audiobook library folder (replace ./audiobooks with your path):
      - ./audiobooks:/audiobooks
      - whisper_vulkan_models:/whisper-models

  # Restricted Docker proxy for starting/stopping local Whisper containers from Admin Settings.
  docker-proxy:
    image: tecnativa/docker-socket-proxy:latest
    restart: unless-stopped
    read_only: true
    tmpfs:
      - /run
      - /tmp
    mem_limit: 64m
    pids_limit: 64
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    environment:
      CONTAINERS: 1
      POST: 1
      ALLOW_START: 1
      ALLOW_STOP: 1
    volumes:
      - /var/run/docker.sock:/var/run/docker.sock:ro

  # Local Whisper (CPU) for Audio Intro Identification — starts automatically.
  whisper:
    image: ghcr.io/speaches-ai/speaches:latest-cpu
    restart: unless-stopped
    init: true
    mem_limit: 4g
    pids_limit: 256
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    environment:
      WHISPER__INFERENCE_DEVICE: cpu
      WHISPER__COMPUTE_TYPE: int8
    volumes:
      - whisper_cache:/home/ubuntu/.cache/huggingface

  # Optional NVIDIA GPU Whisper (CUDA): `docker compose --profile whisper-nvidia up -d`
  whisper-nvidia:
    profiles: ["whisper-nvidia"]
    image: ghcr.io/speaches-ai/speaches:latest-cuda
    restart: unless-stopped
    init: true
    mem_limit: 8g
    pids_limit: 512
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    deploy:
      resources:
        reservations:
          devices:
            - driver: nvidia
              count: 1
              capabilities: [gpu]
    environment:
      WHISPER__INFERENCE_DEVICE: cuda
      WHISPER__COMPUTE_TYPE: default
    volumes:
      - whisper_cache:/home/ubuntu/.cache/huggingface

  # Optional AMD / Intel GPU & iGPU Whisper (Vulkan): `docker compose --profile whisper-vulkan up -d`
  whisper-vulkan:
    profiles: ["whisper-vulkan"]
    image: ghcr.io/ggml-org/whisper.cpp:main-vulkan
    restart: unless-stopped
    init: true
    mem_limit: 6g
    pids_limit: 512
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
    devices:
      - /dev/dri:/dev/dri
    environment:
      WHISPER_VULKAN_MODEL: ${WHISPER_VULKAN_MODEL:-small}
    entrypoint: ["/bin/sh", "-ec"]
    command:
      - |
        chmod 0777 /models || true
        MODEL="$${WHISPER_VULKAN_MODEL:-small}"
        MODEL_FILE="/models/ggml-$${MODEL}.bin"
        if [ ! -f "$$MODEL_FILE" ]; then
          /usr/local/bin/download-ggml-model.sh "$$MODEL" /models
        fi
        exec whisper-server -m "$$MODEL_FILE" --host 0.0.0.0 --port 8000 --convert --split-on-word --inference-path /v1/audio/transcriptions
    volumes:
      - whisper_vulkan_models:/models

volumes:
  whisper_cache:
  whisper_vulkan_models:
```

2. Create the folders (so Linux sets your user ownership) and start the server:

```bash
mkdir -p data audiobooks tmp
docker compose up -d
# Optional GPU Whisper acceleration (then pick Compute Device in Admin -> Integrations):
# NVIDIA GPU (CUDA):       docker compose --profile whisper-nvidia up -d
# AMD / Intel GPU (Vulkan): docker compose --profile whisper-vulkan up -d
```

3. Open **http://localhost:3000** — the first user to register automatically becomes an **Admin**.

Or build directly from this repository:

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
./dev check                  # Smart diff check (versions + lint + knip + typecheck + tests; add --api|--web|--android, --build, --no-tests, or --base <ref>)
./dev check --all            # Run all checks across server, web, and Android
./dev ci                     # Pre-push local CI: check + Android release APK + prod Docker build & E2E (add --all or --no-e2e)
./dev lint [api|web|android|all] # Oxlint/Oxfmt & Android ktlint/Detekt/Lint
./dev knip [api|web|all]     # Knip dead-code & unused-dependency checks
./dev format [api|web|android|all] # Auto-format server/web (Oxfmt) & Android (Spotless/ktlint)
./dev test [api|web|android|android-instrumented|all]
./dev mutate <source> <test> [opts] # Isolated JS/TS mutation testing for server modules
./dev e2e                    # Playwright browser E2E smoke tests against prod Docker image
./dev typecheck [api|web|all]
./dev build [web|android|android-release|all]
./dev analyze [web]          # Generate web bundle treemap & Rolldown stats in web/.bundle-stats/
./dev gen-api-types [--check] # Generate (or verify) web/src/types/api.generated.ts from server OpenAPI
./dev pack --include "<globs>" # Pack a codebase slice + project rules via Repomix into tmp/repomix-output.xml
./dev restart [api|web|all]  # Restart running container(s)
./dev logs [api|web]         # Tail Docker container logs
./dev install-hooks          # Install repository git hooks
./dev check-versions         # Verify SemVer versions match changelogs
./dev bump-web --patch "Title" "Change 1"
./dev bump-android --patch "Title" "Change 1"
./dev audit-matches [--source inbox|library|all] [--limit 25] [--book <filter>] [--provider <name>] [--out report.json] [--diff base.json]
./dev capture-match --title "Title" [--author "Author"] [--narrator "Narrator"] [--slug name]
./dev help                   # Show full ./dev CLI help
```

## Environment Variables

All server configuration options are documented with defaults in [`.env.example`](.env.example):

- **Server & Logging:** `PORT` (`3000`), `WEB_PORT` (`5173`, dev only), `VITE_API_PROXY_TARGET` (dev Vite proxy target), `NODE_ENV` (`development`), `TZ`, `LOG_FORMAT` (`text` | `json`), `ENABLE_API_DOCS`, `ENABLE_ABS_COMPAT` (`true` — mounts an Audiobookshelf-compatible API at `/abs` for iOS/Android ABS clients like Plappa, ShelfPlayer, and Audiobookshelf)
- **Auth & Security:** `JWT_SECRET` (auto-generated if unset), `ALLOW_REGISTRATION` (`false`), `ACCESS_TOKEN_TTL_SEC` (`900`), `REFRESH_TOKEN_TTL_DAYS` (`30`), `REFRESH_GRACE_SEC` (`60`), `COOKIE_SECURE` (`auto` | `true` | `false`), `CORS_ORIGINS`, `TRUST_PROXY` (`false`; set `private`, proxy CIDR, or `cloudflare` when behind a reverse proxy), `PUBLIC_URL` (canonical external origin for OIDC/SSO callbacks)
- **Paths:** `DATA_DIR` (`/data`), `DATABASE_PATH`, `AUDIOBOOKS_DIR` (`/audiobooks`), `AUDIOBOOKS_HOST_DIR`, `INBOX_DIR`, `WEB_DIST_DIR`, `ANDROID_APK_PATH`
- **Scanner, Audio & Metadata:** `SCAN_CONCURRENCY` (`8`), `SCAN_WALK_CONCURRENCY` (`24`), `OPUS_ENCODE_WORKERS` (auto max `8`, manual max `32`), `GOOGLE_BOOKS_API_KEY`, `WHISPER_VULKAN_MODEL` (`small`). Optional **Audio Intro Identification** (Admin → Integrations) slices short intro/outro clips via `ffmpeg` and supports either the Gemini API, the opt-in local Whisper Docker containers (`--profile whisper` for CPU, `--profile whisper-nvidia` for NVIDIA CUDA, or `--profile whisper-vulkan` for AMD/Intel GPUs & iGPUs — or `./dev up --whisper|--whisper-nvidia|--whisper-vulkan` in dev), or any custom OpenAI-compatible `/v1/audio/transcriptions` endpoint.

## Project Layout

- `server/` — Bun + Hono REST API, Drizzle/SQLite schema & migrations, library scanner, organizer, inbox, batch jobs, Range streamer, and automated tests.
- `web/` — React 19 + Vite + Tailwind CSS v4 PWA web UI, persistent audio player, offline storage, and unit tests.
- `android/` — Kotlin + Jetpack Compose + Media3 Android client (offline playback, Android Auto, widgets, and JVM unit tests).
- `audiobooks/` — Default local directory mounted into `/audiobooks`.

## License

This project is licensed under the **[PolyForm Noncommercial License 1.0.0](LICENSE)** (see also [NOTICE](NOTICE)).

- **Permitted:** Free for personal, self-hosted, educational, charitable, and other noncommercial use, modification, and redistribution.
- **Not Permitted:** Commercial use, resale, or offering this software as a paid/commercial hosted service without separate written permission from `chaptr-io`.
