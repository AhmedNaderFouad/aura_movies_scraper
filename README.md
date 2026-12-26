# Aura Movies Backend API

A modular Node.js and Express backend service configured for local development and serverless deployment on Vercel. It exposes a JSON API for provider discovery and stream resolution, a manifest endpoint, and a self-contained dark-theme public status page at `GET /`.

## Overview & Tech Stack

- **Runtime:** Node.js (CommonJS)
- **Framework:** Express 5
- **HTTP & Utilities:** Axios, Cloudscraper, CORS, dotenv
- **Metadata Integration:** TMDB API via centralized helper (`src/utils/tmdbKey.js` and `src/utils/tmdb.js`)
- **Deployment Target:** Vercel (`@vercel/node` via `vercel.json`)

## Features

- Express API with CORS enabled and JSON parsing.
- Public status dashboard at `GET /` displaying safe runtime info (service status, active provider count, uptime, UTC server time, and endpoint links) without exposing environment variables, tokens, or cookies.
- Provider registry endpoint at `GET /providers` listing currently active provider modules.
- Manifest endpoint at `GET /manifest.json`.
- Centralized environment variable loading via `dotenv` and `src/utils/tmdbKey.js`.
- Modular provider directory (`src/providers/`) with shared helpers (`src/utils/`).

## Project Structure

```text
aura_movies_scraper/
├── Assets/
│   ├── Logo-2.png
│   └── streamflix-1.png
├── aesdecryptor/              # Empty directory
├── src/
│   ├── providers/             # Provider modules (19 files; active subset registered in server.js)
│   │   ├── 67movies.js
│   │   ├── allwish.js
│   │   ├── castletv.js
│   │   ├── cinejoy.js
│   │   ├── dahmermovies.js
│   │   ├── fourkHDhub.js
│   │   ├── hdghartv.js
│   │   ├── icefy.js
│   │   ├── lamovie.js
│   │   ├── netmirror.js
│   │   ├── oneshows.js
│   │   ├── onetouchtv.js
│   │   ├── rezka.js
│   │   ├── showbox.js
│   │   ├── streamflix.js
│   │   ├── vaplayer.js
│   │   ├── vidlink.js
│   │   ├── vixsrc.js
│   │   └── zxcstreams.js
│   └── utils/                 # Shared helpers
│       ├── cinemetaEpisodes.js
│       ├── titleMatch.js
│       ├── tmdb.js
│       └── tmdbKey.js
├── .env.example               # Environment variable template (no real values)
├── .gitignore
├── LICENSE                    # GNU General Public License v3.0
├── manifest.json
├── package.json
├── package-lock.json
├── server.js                  # Express application entry point
└── vercel.json                # Vercel serverless routing configuration
```

## Prerequisites

- **Node.js** 18+ recommended (provides native `fetch` used in `src/utils/tmdb.js` and `src/utils/cinemetaEpisodes.js`)
- **npm** (bundled with Node.js)

## Local Installation & Setup

1. **Clone the repository:**
   ```bash
   git clone <repository-url>
   cd aura_movies_scraper
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Configure environment variables:**
   Copy `.env.example` to `.env` and fill in your own values:
   ```bash
   cp .env.example .env
   ```

4. **Start the server:**
   ```bash
   npm start
   ```
   By default, the server starts on `http://localhost:3000` (or the port specified in `PORT`).

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `TMDB_API_KEY` | Yes (for TMDB lookups) | `""` | API key loaded centrally via `src/utils/tmdbKey.js`. Use your own key in `.env`. |
| `SHOWBOX_COOKIE` | Optional | None | Optional session cookie used when a matching provider is enabled. |
| `FEBBOX_REGION` | Optional | `USA7` | Optional region setting for FebBox-backed configuration. |
| `PORT` | Optional | `3000` | HTTP port used when running locally. |

See [`.env.example`](.env.example) for a template with placeholder values only.

## API Endpoints

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/` | Public status dashboard (HTML). |
| `GET` | `/providers` | Returns JSON list of active registered providers. |
| `GET` | `/manifest.json` | Serves the project's `manifest.json` file. |
| `GET` | `/api/stream` | Primary query endpoint (accepts `tmdb_id`, `type`, `season`, `episode`, and optional `provider`). |
| `GET` | `/api/proxy-stream` | Stream proxy route accepting a `url` query parameter. |

## Deploying to Vercel

This project includes a [`vercel.json`](vercel.json) configuration that routes all incoming requests to `server.js` using `@vercel/node`:

```json
{
  "version": 2,
  "builds": [
    {
      "src": "server.js",
      "use": "@vercel/node"
    }
  ],
  "routes": [
    {
      "src": "/(.*)",
      "dest": "server.js"
    }
  ]
}
```

1. Push the repository to your Git provider and import it in the **Vercel Dashboard**.
2. Open **Project Settings → Environment Variables** and configure `TMDB_API_KEY` (and any optional variables you use such as `FEBBOX_REGION` or `SHOWBOX_COOKIE`).
3. Deploy the project. Vercel will build and serve `server.js` automatically.

## Security Notice

- **Never commit `.env`** or hardcode real API keys, tokens, or session cookies in source files. `.env` is ignored via `.gitignore`.
- **Rotate previously exposed keys:** If any API keys were previously committed or hardcoded in earlier revisions, revoke and regenerate them in your provider dashboard.
- **Public status endpoint:** Keep `GET /` limited to non-sensitive public metadata (service status, active count, uptime, server time, and endpoint links). Do not expose environment variable values or internal configuration on public routes.

## License

This project is licensed under the **GNU General Public License v3.0**. See the [LICENSE](LICENSE) file for the full text.
