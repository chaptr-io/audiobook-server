# Self-Hosting Guide

Deploy Audiobook Server on your own PC, NAS, or home server using Docker Compose with **zero `.env` configuration**.

## Prerequisites

- **Windows / macOS**: [Docker Desktop](https://www.docker.com/products/docker-desktop/)
- **Linux**: Docker Engine + Docker Compose plugin (`docker compose version`)

## Quick Start (3 Steps)

1. **Download [`compose.release.yml`](../compose.release.yml)** and save it as `compose.yml` in a new folder.
2. **Point to your audiobooks folder** by editing the volume line in `compose.yml`:
   ```yaml
   volumes:
     - audiobook_data:/data
     - /path/to/your/audiobooks:/audiobooks
   ```
   - On Windows (Docker Desktop), you can use paths like `D:/Audiobooks:/audiobooks`.
   - Optionally change `TZ` (e.g., `America/New_York`, `Europe/London`) or the host port (`"8080:3000"`).
3. **Start the server**:
   ```bash
   docker compose up -d
   ```
   Then open **http://localhost:3000** (or `http://<your-server-ip>:3000` on your local network).

## First-Time Setup

1. Open the web UI and register your first account — the first registered user automatically becomes an **Admin**.
2. Go to **Admin → Libraries** to trigger your initial scan (your `/audiobooks` folder is added automatically as the default library).
3. Public registration is closed by default after the first admin user is created. To let others self-register, enable **Allow new user registration** in **Admin → Users** (or create accounts for them there directly).

## Security & HTTPS

- **`JWT_SECRET`**: Automatically generated (256-bit random) on first startup and persisted to `/data/.jwt-secret` (`0600`). You never need to create one manually, though you can override it via `JWT_SECRET` in `environment:` if desired.
- **`COOKIE_SECURE: auto`**: Automatically uses regular cookies over plain HTTP (so `http://localhost:3000` and LAN IPs work out of the box) and enables `Secure` cookies + HSTS automatically when accessed over HTTPS or behind a TLS reverse proxy (Caddy, Nginx, Traefik, Cloudflare Tunnel) sending `X-Forwarded-Proto: https`.

## Updating

```bash
docker compose pull
docker compose up -d
```

Your database, listening progress, covers, and secrets stay safely inside the `audiobook_data` volume.

## Backing Up or Migrating `/data`

Everything (SQLite database, reading/listening status, bookmarks, notes, user preferences, covers, and `.jwt-secret`) lives in `/data`.

Because SQLite runs in WAL mode, **stop the container before copying `/data`** so the database checkpoints cleanly into a single `audiobooks.sqlite` file:

```bash
# 1. Stop the source container
docker compose stop

# 2. Export the named volume to a tarball
docker run --rm \
  -v audiobook_data:/data:ro \
  -v "$(pwd)":/backup \
  alpine tar czf /backup/audiobook-data-backup.tar.gz -C /data .

# 3. Start the source container again
docker compose start
```

To restore onto a new server:

```bash
docker compose up --no-start
docker run --rm \
  -v audiobook_data:/data \
  -v "$(pwd)":/backup:ro \
  alpine tar xzf /backup/audiobook-data-backup.tar.gz -C /data
docker compose up -d
```

> **Tip**: Check your actual Docker volume name with `docker volume ls | grep audiobook_data` (Docker Compose prefixes volume names with the project folder name, e.g., `audiobook-server_audiobook_data`).
