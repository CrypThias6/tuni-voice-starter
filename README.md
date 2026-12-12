# Tuni

Scan a QR code, tap once, and talk with Tuni. Tuni is a [Grok realtime voice](https://docs.grok.com/developers/model-capabilities/audio/ephemeral-tokens) assistant. You deploy this with your own xAI API key. There is no database.

Personality lives in `PROMPT.md`. The page is one big button: tap to talk, tap again to hang up.

## Deploy on Vercel

1. Push this repo to GitHub and import it at [vercel.com/new](https://vercel.com/new).
2. Framework preset: **Other**. Leave the build command empty. `vercel.json` already does this (`"buildCommand": ""`), which serves the site as static files plus one function.
3. Add an environment variable: `XAI_API_KEY` = your key from the [xAI console](https://console.x.ai/). Apply it to Production (and Preview, if you want).
4. Deploy. Open the site URL on a phone.
5. Open `https://<your-app>/qr`, then download or print the code. The title on that page is **Talk to Tuni**.

The key stays on the server. The browser only receives a short-lived client secret.

## Customise

Edit `PROMPT.md`, commit, and push. Vercel redeploys. If that file is empty, Tuni uses a one-line default.

Optional environment variables (see `.env.example`): `TUNI_NAME`, `TUNI_VOICE`, `DAILY_SESSION_LIMIT` (default 100), `MAX_SESSION_SECONDS` (default 300).

## Check it locally

```bash
npm install
npm test
npm run lint
npm run build
npm run dev
```

`npm run dev` reads a gitignored `.env` if you have one. Without a real key, `POST /api/token` returns 500 and says `XAI_API_KEY` is not set.

Print a PNG from the command line:

```bash
npm run qr -- https://your-app.vercel.app
```

A longer guide, written for an AI helper, is in `HANDOFF.md`.
