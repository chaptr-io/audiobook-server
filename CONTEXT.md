We are starting a new audiobook server project from scratch in `/home/twl/dev/audiobook-server` (currently empty). Here is what we have already decided and set up:

### Project Requirements
- Self-hosted audiobook server running in Docker (media library mounted read-write so the server can read/write sidecar `metadata.json` and `cover.jpg`/`cover.png` alongside book folders).
- **User accounts & roles:**
  - Register, login, logout, and session management (`GET /auth/sessions`, `DELETE /auth/sessions/:id`).
  - `role` (`admin` | `user`): the first registered user automatically becomes `admin` (can trigger library scans and manage users); subsequent registration is controlled by an `ALLOW_REGISTRATION` env toggle.
  - Password hashing via Bun's built-in `Bun.password.hash()` (Argon2id).
- **Seamless concurrent Web + Mobile (iOS/Android) sessions:**
  - Per-device sessions table (`sessions`: `id`, `user_id`, `refresh_token_hash`, `device_name`, `last_used_at`, `expires_at`, `revoked_at`) so web and phone stay signed in simultaneously and logout only revokes the current device.
  - Dual-transport auth on the same API: `Authorization: Bearer <accessToken>` + JSON refresh tokens for mobile; `HttpOnly; SameSite=Lax; Secure` cookies for web (so `<audio>` and `<img>` covers authenticate cleanly without expiring query-string tokens). Auth middleware accepts Bearer first, then cookie.
  - Refresh token rotation with a short grace window (15–30s) so concurrent requests on flaky mobile networks don't accidentally invalidate sessions.
- **Cross-device playback & offline sync:**
  - Per-user progress keyed by `track_id` (plus `position_sec`, `is_finished`, `client_updated_at`, `server_updated_at`).
  - Conflict-safe `PUT /books/:id/progress` using last-write-wins (with clock-skew clamping): stale offline updates don't overwrite newer progress and instead return `{ applied: false, progress: <latest_server_state> }`.
  - Delta sync endpoint `GET /progress?since=<iso_timestamp>` for instant web/phone catch-up on app open, tab focus, or reconnect.
- **Audio formats & library scanning:**
  - Supports `.mp3` (single or multi-file folders), `.m4b` (including embedded chapters & cover art), and `.m4a`.
  - Flexible folder layout: supports both single standalone audio files and nested book folders (e.g. `Author/Book/01.mp3`, `Author/Series/Book/...`).
  - Multi-file track ordering by embedded `disc`/`track` tags with natural filename sort fallback (`2.mp3` before `10.mp3`).
  - **Stable IDs & safe re-scans:**
    - Generated UUID/ULID primary keys for `books` and `tracks` (never derived from paths). Each track stores `relative_path`, `size_bytes`, `mtime_ms`, and a fast partial `fingerprint` (SHA-256 of `size_bytes` + first/middle/last 64KB).
    - 3-step re-scan match order: (1) exact `relative_path` (skip `ffprobe` if `size_bytes` + `mtime_ms` unchanged; re-probe in place keeping IDs if modified), (2) moved/renamed file recovery via `fingerprint` matching unmatched/missing tracks (updating `relative_path` while preserving progress), (3) insert new book/track.
    - Bounded `ffprobe`/`ffmpeg` concurrency, single-flight scan lock, and per-book SQLite transactions.
    - Soft-delete via `missing_at` (never auto-purge; explicit admin prune endpoint) plus an empty-mount / missing-root guardrail that aborts marking items missing if the media directory is unreadable or unexpectedly empty (unless `force=true`).
  - Cover art extraction from embedded tags with fallback to external folder images (`cover.jpg`, `folder.jpg`, etc.), cached as resized JPEG/WebP in `/data`.
- **API-first design:**
  - Auto-generated OpenAPI spec + Scalar docs UI.
  - Authenticated HTTP `206 Partial Content` Range streaming (`HEAD`, `Accept-Ranges: bytes`, `ETag`/`Last-Modified`, `416` handling; `audio/mp4` for `.m4b`/`.m4a`, `audio/mpeg` for `.mp3`).
  - Per-track resumable download endpoints (Range-capable with `Content-Disposition: attachment`).
  - `GET /health` endpoint for Docker `HEALTHCHECK` and configurable CORS / trusted proxy support.

### Chosen Tech Stack
- **API Server:** Bun + Hono + Zod (`@hono/zod-openapi` + Scalar/OpenAPI docs).
- **Database:** `bun:sqlite` (`WAL` mode + `PRAGMA foreign_keys = ON`, `busy_timeout = 5000`, `synchronous = NORMAL`) + Drizzle ORM.
- **Audio & Metadata:** `ffprobe`/`ffmpeg` (bundled in Docker—preferring static binaries in a multi-stage build to keep the image small—invoked via `Bun.spawn`) + custom authenticated Range streaming using `Bun.file().slice()`.
- **Web Frontend (Phase 2):** React + Vite + Tailwind CSS (built to static files and served by Hono in production; Vite proxies `/api` in dev for seamless cookie auth). Optional SSE (`GET /events`) for real-time cross-tab/cross-device progress updates.
- **100% Docker workflow:** No local Bun or FFmpeg installed. Use `oven/bun:1-slim` + static `ffmpeg`/`ffprobe`, Docker Compose for dev (`bun --watch`, `bun test`) with named volumes for `node_modules` and `/data` (SQLite + cover cache), and optionally a `.devcontainer/devcontainer.json` for IDE IntelliSense. Automated tests generate tiny valid `.mp3`/`.m4b` fixtures (with chapters & cover art) on the fly via `ffmpeg`.

### Environment Already Ready
- WSL 2 (`Ubuntu 26.04.1 LTS`, `systemd=true`), Windows IDE connected via WSL.
- Native Docker Engine `29.1.3`, `docker compose` `2.40.3`, and `docker buildx` `0.30.1` are installed, running, and accessible to user `twl` without `sudo`.

### Build Plan
- Structure the repo for both `server/` and `web/` from day 1 (plus `git` init, `.gitignore`, `.env.example`).
- **Start with Phase 1 (Core API MVP only):**
  1. Docker / Compose / Dev Container setup (`bun --watch` + `bun test` in Docker)
  2. SQLite/Drizzle schema & migrations
  3. Multi-device Auth & Sessions (register with first-user admin + `ALLOW_REGISTRATION`, login, dual Bearer/cookie support, refresh rotation with grace window, logout/sessions)
  4. Library scanner (flexible folder layout, `ffprobe`/`ffmpeg` for `.mp3`/`.m4b`/`.m4a`, chapters, cover extraction + caching, stable IDs/fingerprints, incremental safe re-scans with single-flight lock & soft-delete, admin scan/prune endpoints)
  5. Authenticated HTTP Range streaming, per-track downloads, and conflict-safe progress/delta sync endpoints
  6. OpenAPI docs UI, `/health`, and automated API tests (with generated `ffmpeg` audio fixtures)
- **Phase 2 (later):** Web UI & player (with automatic session refresh before playback resume & optional SSE live sync).
