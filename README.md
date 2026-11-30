# Suraksha Saathi

Suraksha Saathi is a mobile-first digital safety assistant. The Express server serves the single-page app and its PWA assets, as well as the Sarvam-backed chat, speech-to-text, and text-to-speech API routes.

## Run locally with Node.js

Use Node.js 20 or newer.

```powershell
npm ci
Copy-Item .env.example .env
```

Add your Sarvam key to `.env` as `SARVAM_API_KEY=...`, then start the app:

```powershell
npm start
```

Open <http://localhost:3000>. The app also starts without a key; `/health` remains available, while live AI routes return a clear configuration error and `/api/status` reports that live mode is unavailable.

## Run locally with Docker Compose

Docker Desktop with Docker Compose is required. If you want live AI, place `SARVAM_API_KEY` in the root `.env` file. Compose reads it for local use; the file is excluded from the build context and Git.

```powershell
Copy-Item .env.example .env
# Edit .env and set SARVAM_API_KEY if live AI is needed.
docker compose up --build
```

Open <http://localhost:3000>. Without a key, the app shell and health check still work. To stop the container:

```powershell
docker compose down
```

`HOST_PORT` can change the local host port without changing the app's container port, for example `$env:HOST_PORT=3001; docker compose up --build`.

## Prepare a Render Free web service (Docker)

No deployment is performed by these instructions.

1. Keep the repository private if it contains non-public project material, and push the project to your Git provider.
2. In Render, choose **New → Web Service**, connect the repository, and select the **Docker** runtime. Render builds from the root `Dockerfile`.
3. Set the service's **Health Check Path** to `/health`.
4. Add `SARVAM_API_KEY` in the Render Dashboard's environment settings. Do not put the key in source files, Docker build arguments, or the repository. The app can start without this variable, but live AI requests will return a configuration error.
5. Deploy only when you are ready. Render supplies `PORT`; the server binds to `0.0.0.0` on that port.

Render Free web services sleep after 15 minutes without inbound traffic and typically take about a minute to wake when a request arrives. The free service's filesystem is ephemeral, and this app's short-term conversation memory is in RAM, so it should not be treated as durable storage. See the [Render Free instance limits](https://render.com/docs/free) and [Render web service port binding](https://render.com/docs/web-services#port-binding).

## Secrets and user data

- Keep `.env` local. Commit only `.env.example`, which contains a placeholder.
- Do not commit API keys, credentials, signing keys, recordings, or uploaded audio. `.gitignore` and `.dockerignore` exclude these items.
- The Docker image copies only the app files and production dependencies; it does not copy `.env`, backups, logs, or recordings.
- Voice and chat requests are sent to Sarvam when live mode is configured. Conversation context is session-only and is not designed for persistent storage.
