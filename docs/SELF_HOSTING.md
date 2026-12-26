# Self-Hosting Guide

Deploy Advanced Audiobook Server on your own PC, NAS, or home server using Docker Compose with **zero `.env` configuration**.

## Prerequisites

- **Windows / macOS**: [Docker Desktop](https://www.docker.com/products/docker-desktop/)
- **Linux**: Docker Engine + Docker Compose plugin (`docker compose version`)
- **Local storage for `/data`**: Keep `./data` (SQLite database in WAL mode) on a **local filesystem** (ext4, XFS, APFS, ZFS, NTFS). Do **not** place `/data` on NFS or SMB network shares, which do not safely support SQLite WAL file locking. Your `/audiobooks` library folder can safely live on a NAS/SMB/NFS mount.

## Quick Start (3 Steps)

1. **Download [`compose.release.yml`](../compose.release.yml)** and save it as `compose.yml` in a new folder.
2. **Point to your audiobooks folder** by editing the volume lines in `compose.yml`:
   ```yaml
   volumes:
     - ./data:/data
     - ./tmp:/tmp
     - /path/to/your/audiobooks:/audiobooks
   ```
   - On Windows (Docker Desktop), you can use paths like `D:/Audiobooks:/audiobooks`.
   - On Linux, match `user: "1000:1000"` to your host UID:GID (`id -u` / `id -g`) so the container can write to `./data`, `./tmp`, and `/audiobooks`.
   - Optionally change `TZ` (e.g., `America/New_York`, `Europe/London`) or the host port (`"8080:3000"`).
3. **Create the local folders and start the server**:
   ```bash
   mkdir -p data audiobooks tmp
   docker compose up -d
   ```
   Then open **http://localhost:3000** (or `http://<your-server-ip>:3000` on your local network).

## First-Time Setup

1. Open the web UI and register your first account — the first registered user automatically becomes an **Admin**.
2. Go to **Admin → Libraries** to trigger your initial scan (your `/audiobooks` folder is added automatically as the default library).
3. Public registration is closed by default after the first admin user is created. To let others self-register, enable **Allow new user registration** in **Admin → Users** (or create accounts for them there directly).

## RAM, `/tmp` & Resource Sizing

Audiobook metadata embedding (`FFmpeg`/`Mutagen`) and audio conversion stage temporary copies in `/tmp` (up to ~2× a single book's file size during remuxing):

| Host RAM | Recommended `/tmp` Mode | `mem_limit` | `pids_limit` | Notes |
|---|---|---|---|---|
| **4–8 GB** (default) | Disk-backed (`./tmp:/tmp` or named volume `audiobook_tmp:/tmp`) | `4g` | `1024` | Safe for multi-GB M4B embedding without OOM kills. |
| **16 GB+** (optional) | In-memory `tmpfs` (`size=4g`) | `8g` | `1024` | Faster staging and auto-cleaned on restart; Linux counts `tmpfs` usage against `mem_limit`. |

> **Why `pids_limit: 1024`?** Bun + parallel FFmpeg audio/thumbnail workers spawn thread pools exceeding 256 threads even with single-threaded FFmpeg flags. Keep `pids_limit: 1024` (or higher).

## Optional Local Whisper (Audio Intro Identification)

Both [`compose.release.yml`](../compose.release.yml) and [`docker-compose.prod.yml`](../docker-compose.prod.yml) include an opt-in `whisper` container (`profiles: ["whisper"]`) for local, offline Audio Intro Identification:

```bash
docker compose --profile whisper up -d
```

Then in the web UI, open **Admin → Integrations → Audio Intro Identification**, choose **Local Whisper (Built-in Docker)**, and pick a Whisper model (e.g., `Systran/faster-whisper-small`). On first run, the server automatically downloads the selected model weights into the `whisper_cache` volume (~4 GB RAM recommended for the Whisper service).

## Reverse Proxy & HTTPS

When exposing the server over HTTPS behind a reverse proxy on the same host:

1. Bind the container port to loopback only so clients cannot bypass your proxy:
   ```yaml
   ports:
     - "127.0.0.1:3000:3000"
   ```
2. Set `TRUST_PROXY` and `PUBLIC_URL` in `environment:`:
   ```yaml
   environment:
     TRUST_PROXY: "loopback" # or "1", "private", "cloudflare", or exact proxy CIDRs
     PUBLIC_URL: "https://books.example.com"
     # Optional: only needed if you also access the same instance over a different origin (e.g. LAN IP)
     # CORS_ORIGINS: "https://books.example.com,http://192.168.1.50:3000"
   ```
3. Configure your proxy for **large uploads** (multi-GB audiobook & backup uploads) and **unbuffered SSE** (`/api/events`):

### Caddy (automatic HTTPS)

```caddyfile
books.example.com {
    reverse_proxy 127.0.0.1:3000 {
        # Flush Server-Sent Events immediately without buffering
        flush_interval -1
    }
}
```

### Nginx

```nginx
server {
    listen 443 ssl http2;
    server_name books.example.com;

    # Allow multi-GB audiobook & backup uploads
    client_max_body_size 10G;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host $host;

        # Stream uploads & Server-Sent Events (/api/events) without buffering
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
    }
}
```

### Traefik (Docker labels)

```yaml
labels:
  - "traefik.enable=true"
  - "traefik.http.routers.audiobooks.rule=Host(`books.example.com`)"
  - "traefik.http.routers.audiobooks.entrypoints=websecure"
  - "traefik.http.routers.audiobooks.tls.certresolver=letsencrypt"
  - "traefik.http.services.audiobooks.loadbalancer.server.port=3000"
  - "traefik.http.services.audiobooks.loadbalancer.responseforwarding.flushinterval=100ms"
```

### Cloudflare Tunnel / Proxy

Set `TRUST_PROXY: "cloudflare"` (or `"private"` when `cloudflared` runs on your Docker bridge network) and `PUBLIC_URL: "https://books.example.com"`. Note that Cloudflare's free/pro proxy enforces a 100 MB per-request upload cap and ~100s idle SSE timeout — the web client automatically handles brief SSE reconnects without triggering catalog reload storms, while multi-GB browser uploads should either be done on LAN or via an Inbox folder mount.

## Key Environment Variables

See [`.env.example`](../.env.example) for the complete list. Common production settings:

- **`JWT_SECRET`**: Auto-generated (256-bit random) on first startup and persisted to `/data/.jwt-secret` (`0600`). You only need to set this explicitly if managing secrets externally.
- **`COOKIE_SECURE`** (default `auto`): Automatically enables `Secure` cookies + HSTS over HTTPS or behind a trusted proxy sending `X-Forwarded-Proto: https`, while working over plain HTTP on localhost/LAN.
- **`TRUST_PROXY`** (default `false`): Accepts `false`, `true` (1 rightmost hop), hop count `1`–`10`, presets (`loopback`, `private`, `cloudflare`), or comma-separated CIDRs.
- **`PUBLIC_URL`**: Canonical external origin (e.g. `https://books.example.com`) used for OIDC/SSO callback URLs and HTTPS/Origin verification.
- **`CORS_ORIGINS`**: Defaults to empty in production (same-origin requests always work). Only add origins when using cross-origin clients or dual LAN + HTTPS access.
- **`INBOX_DIR`**: Optional folder for staged audiobook imports (e.g. `/audiobooks/_inbox`).
- **`ENABLE_ABS_COMPAT`** (default `true`): Exposes the Audiobookshelf-compatible API at `/abs` for iOS/Android ABS clients.
- **`OPUS_ENCODE_WORKERS`**: Parallel workers for chunked Opus conversion (default: auto based on CPU cores, max `8`; manual max `32`).
- **`LOG_FORMAT`** (default `text`): Set to `json` for structured JSON stdout logs (suitable for Loki, Vector, or Datadog).

## Updating & Rollback

### Routine Update

1. Create a quick backup first (via **Admin → Backups → Create Backup** or the manual `/data` backup below). Note: schema migrations also automatically write a pre-migration SQLite snapshot into `/data/backups/pre-migration/` before applying changes.
2. Pull and recreate the container:
   ```bash
   docker compose pull
   docker compose up -d
   ```

### Pinning & Rolling Back to a Specific Version

Every tagged release publishes SemVer tags (`:1.66.0`, `:1.66`) and every `main` build publishes an immutable commit tag (`:sha-<short-sha>`) alongside `:latest`. To pin or roll back:

1. Check the currently running image digest before upgrading (optional):
   ```bash
   docker inspect --format='{{index .RepoDigests 0}}' audiobook-server
   ```
2. If you need to roll back to an earlier release:
   - Edit `image:` in `compose.yml` to the previous tag (e.g., `ghcr.io/chaptr-io/audiobook-server:1.65.0` or `:sha-<commit>`).
   - **Important (database schema downgrade guard):** If the newer version applied a SQLite schema migration, the older binary will refuse to start against a newer schema instead of corrupting it. Restore your pre-upgrade backup (or copy the pre-migration snapshot from `./data/backups/pre-migration/` over `./data/audiobooks.sqlite` while the container is stopped, removing stale `-wal`/`-shm` files), then run `docker compose up -d`.

> **Note on `restart: unless-stopped`:** If you stop the container manually (`docker compose stop`), Docker will **not** restart it automatically on host reboot until you run `docker compose start` or `docker compose up -d`.

## Backing Up or Migrating `/data`

### Option A — Full Cold Backup (recommended for server migration)

Everything (SQLite database, listening progress, bookmarks, notes, user preferences, covers, and `.jwt-secret`) lives in `./data`. Because SQLite runs in WAL mode, **stop the container before copying `./data`** so the database checkpoints cleanly:

```bash
# 1. Stop the source container
docker compose stop

# 2. Archive the ./data folder
tar czf audiobook-data-backup.tar.gz -C data .

# 3. Start the source container again
docker compose start
```

To restore onto a new server:

```bash
mkdir -p data audiobooks tmp
tar xzf audiobook-data-backup.tar.gz -C data
docker compose up -d
```

### Option B — Web UI `.tar.gz` Backup & `.jwt-secret` Migration Note

Backups created in **Admin → Backups** intentionally exclude `.jwt-secret` (so downloading a backup archive does not leak signing keys). When restoring a Web UI backup onto a **brand-new host**:

- If you want encrypted secrets (OIDC/SSO client secrets, Audible/Hardcover/Gemini/AI tokens) to decrypt seamlessly on the new host, also copy `/data/.jwt-secret` (or set the same `JWT_SECRET` environment variable).
- If `.jwt-secret` is not copied, all users will simply sign in again, encrypted integration/SSO secrets must be re-entered in **Admin**, and if SSO-only mode (`disable_local_login`) was enabled, the server automatically re-enables local password login until a working SSO provider is configured so admins are never locked out.

## Troubleshooting

- **`EACCES: permission denied` on `/data`, `/tmp`, or `/audiobooks`**:
  Because `compose.release.yml` hardens the container with `cap_drop: [ALL]` (dropping `CAP_DAC_OVERRIDE`), setting `user: "0:0"` does **not** bypass file permissions on non-root-owned host folders. Instead, set `user: "<uid>:<gid>"` to match the owner of your host folders (check with `ls -ldn data tmp audiobooks`), or `chown -R 1000:1000 data tmp`.
- **`ENOSPC` during metadata embedding or conversion**:
  Your `/tmp` volume ran out of space. Verify `./tmp` (or `audiobook_tmp`) is on a disk with at least 2× the size of your largest audiobook, or switch from `tmpfs` to disk-backed `./tmp:/tmp`.
- **`403 Forbidden` (CSRF / Cross-site request blocked) behind a reverse proxy**:
  Ensure `TRUST_PROXY` is configured (`"loopback"`, `"private"`, `"1"`, etc.), your proxy forwards `X-Forwarded-Proto: https` and `Host` / `X-Forwarded-Host`, and `PUBLIC_URL` matches the exact external URL users open in their browser.
- **`413 Request Entity Too Large` on audiobook or backup upload**:
  Increase your reverse proxy's upload limit (e.g., `client_max_body_size 10G;` in Nginx) and disable request buffering (`proxy_request_buffering off;`).
