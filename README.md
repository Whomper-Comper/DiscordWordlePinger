# DiscordWordlePinger

An ARM-compatible Discord bot with persistent daily timezone-aware ping schedules. Users configure their own timezone and daily times via `/setup`, and server admins set the target ping channel via `/channel`.

## Features

- **Slash Commands**:
  - `/channel target:<#channel>` *(Manage Server permission required)* — Sets the channel where daily pings are sent.
  - `/setup timezone:<tz> times:<HH:MM, ...>` — Configures your timezone (e.g. `UTC+4`, `UTC-5:30`, `America/New_York`) with autocomplete and one or more 24-hour daily ping times (e.g. `14:00, 18:00`).
  - `/schedules [scope]` — Views your saved timezone, daily times, and ping status (or a server-wide summary).
  - `/stop [times]` — Removes specific ping time(s) or stops all of your daily pings.
- **Persistent Across Restarts**: Stored in SQLite (`node:sqlite` in WAL mode) with per-day delivery tracking (`last_sent_local_date`) so restarts never lose schedules or double-ping.
- **Overlap Batching**: Individual user pings that trigger at the same minute are batched into **at most 3 user mentions per message**.
- **ARM Compatible**: Pure-JS dependencies (`discord.js`, `dotenv`) + Node.js built-in `node:sqlite` — zero native C/C++ builds required on `linux/arm64` (Raspberry Pi 4/5, Oracle Ampere) or `linux/arm/v7` (32-bit Raspberry Pi).

## Discord Bot Setup

1. Go to the [Discord Developer Portal](https://discord.com/developers/applications) and create a new application.
2. Under **Bot**, create a bot and copy its **Token** (`DISCORD_TOKEN`).
3. Under **General Information**, copy the **Application ID** (`CLIENT_ID`).
4. Under **OAuth2 → URL Generator**, select scopes `bot` and `applications.commands`, and permissions `View Channel` + `Send Messages` (+ `Send Messages in Threads` if using threads), then invite the bot to your server.
5. Copy `.env.example` to `.env` and fill in `DISCORD_TOKEN` and `CLIENT_ID`.

## Running on ARM / Raspberry Pi (Docker — Recommended)

```bash
cp .env.example .env
# Edit .env with DISCORD_TOKEN and CLIENT_ID
docker compose up -d --build
```

Multi-architecture build with `docker buildx`:

```bash
docker buildx build --platform linux/amd64,linux/arm64,linux/arm/v7 -t discord-wordle-pinger .
```

The `./data` directory is mounted at `/app/data` so schedules persist across container rebuilds and reboots.

## Running Natively (Node.js >= 22.13)

```bash
npm install
cp .env.example .env
# Edit .env with DISCORD_TOKEN and CLIENT_ID
npm start
```

## Running Tests

```bash
npm test
```
