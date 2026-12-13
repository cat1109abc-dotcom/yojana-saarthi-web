# Yojana Saarthi: a live voice helpline for the Shahu Maharaj Merit Scholarship

A web app where anyone can open a link, press **Start call**, and talk live (in Hindi, English or Hinglish) to **Sahayak**, the AI helpline for the **Rajarshi Chhatrapati Shahu Maharaj Merit Scholarship for 11th & 12th standard** (scheme RCSM-1112, OBC, VJNT & SBC Welfare Department, Government of Maharashtra, applied through MahaDBT).

- **Voice agent:** Sarvam Samvaad (speech recognition, LLM, Bulbul TTS, real-time over WebSocket). The agent's persona, flows, knowledge base and tools live in Sarvam as `Yojana Saarthi`.
- **Web app:** plain HTML/CSS/JS with the official `sarvam-conv-ai-sdk` browser SDK. It's bundled with esbuild.
- **Backend:** a single dependency-free Node server (`server.js`). It serves the page and keeps your Sarvam API key private.

## How it works

```
Browser (mic + speaker)                Your server (server.js)            Sarvam
───────────────────────                ───────────────────────            ──────
Start call ──GET /api/sarvam/.../url──▶ checks agent ID + rate limits
                                        adds X-API-Key (from env) ──────▶ returns a signed,
                                       ◀──────────────── { url } ◀─────── single-use WebSocket URL
audio ◀════════════ WebSocket (16 kHz PCM, both ways) ═══════════════════▶ STT → agent → TTS
```

The browser SDK makes only one authenticated call: it fetches a short-lived signed WebSocket URL. The server answers that call and adds your key. Audio then streams directly between the browser and Sarvam, so the server stays tiny and free hosting is enough. **The API key never reaches the browser.**

The server only starts sessions for the configured agent, so nobody can use your key to run other agents. To protect your credits, it also limits calls per IP per hour and per day, and the page ends any call after `MAX_CALL_MINUTES`.

## Before you deploy

1. **Commit the agent in Sarvam.** The SDK runs only committed versions. If you've edited the agent since your last commit (for example, the editor shows "v3 · Draft"), commit it first, or pin a version with `SARVAM_AGENT_VERSION`.
2. **Create an API key** in Sarvam: Deploy with code → API keys → Generate API key. Copy it somewhere safe. You'll paste it into your host's environment settings, never into code.
3. **Check credits.** Calls are billed per minute from your Sarvam balance (new accounts get free credits).

## Run locally

```bash
npm install
cp .env.example .env        # then paste your key into .env
npm run dev                 # http://localhost:3000
```

Microphones work on `localhost` without HTTPS. Every deployed host below gives you HTTPS automatically.

## Deploy free: option A, Render (easiest)

1. Push this folder to a new GitHub repo. `.env` is git-ignored, so the key won't be pushed.
2. On render.com, sign in with GitHub. Choose **New → Blueprint** and pick the repo. Render reads `render.yaml`.
3. When asked, paste your key into **SARVAM_API_KEY**, then click **Apply**.
4. After the build finishes, open `https://<your-service>.onrender.com`. That's your public link.

The free plan sleeps after about 15 minutes idle, and the first visit after that takes 30–60 seconds to wake up. Open the link a minute before a demo.

Manual setup instead of the Blueprint: New → Web Service. Build command `npm install && npm run build`, start command `node server.js`, instance type Free. Add the same environment variables.

## Deploy free: option B, Hugging Face Spaces (Docker)

1. On huggingface.co, choose **New Space**, set **SDK: Docker**, use free CPU hardware, and make it Public.
2. Upload these files, or `git push` to the Space repo.
3. Go to Space **Settings → Variables and secrets**. Add a **secret** `SARVAM_API_KEY`. The agent IDs are already defaults in `server.js`.
4. The Space builds from the `Dockerfile` (port 7860). Share the URL `https://<user>-<space>.hf.space`.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `SARVAM_API_KEY` | — (required) | Server-side key. Keep it secret. |
| `SARVAM_ORG_ID` / `SARVAM_WORKSPACE_ID` / `SARVAM_APP_ID` | Yojana Saarthi's IDs | Which agent to run |
| `SARVAM_AGENT_VERSION` | latest committed | Pin a version, e.g. `3` |
| `MAX_CALLS_PER_IP_PER_HOUR` | 6 | Abuse / credit protection |
| `MAX_CALLS_PER_DAY` | 200 | Global daily cap |
| `MAX_CALL_MINUTES` | 8 | Page ends longer calls |
| `ALLOWED_ORIGINS` | (any) | e.g. `https://yojana-saarthi.onrender.com` |

## Troubleshooting

- **"has no committed version" / 404:** commit the agent in Sarvam, or check the IDs.
- **401/403:** the key is wrong, missing, or from another workspace. Check `/healthz`, which reports `keyConfigured`.
- **Mic blocked:** click the lock icon in the address bar → allow Microphone, then reload.
- **Choppy audio on slow networks:** raise `prebufferMs` in `src/app.js` (e.g. 1000) and rebuild.
- **Call logs:** in Sarvam's Log Analyser, search for user IDs starting with `web-`.

## Files

```
server.js          static server + signed-URL proxy + rate limits
src/app.js         call UI logic (Sarvam browser SDK)
public/index.html  page
public/styles.css  styles
Dockerfile         Hugging Face Spaces / any container host
render.yaml        Render blueprint
.env.example       local config template
```

This is an unofficial demo, not a Government of Maharashtra service.
