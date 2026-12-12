# Handoff: Tuni voice starter

This is a tiny public voice page. A person scans a QR code, the page opens, they tap one round button, and they talk live with an assistant named Tuni. Speech goes to xAI Grok realtime voice (speech-to-speech). There is no account, no database, and no long-lived API key in the browser.

Papa deploys it on Vercel with his own `XAI_API_KEY`, then changes `PROMPT.md` (and optionally the name, voice, and limits) so Tuni sounds like his bot.

This repo is the blank starter. Put what Tuni knows in `PROMPT.md`, not in the page.

## How it works

```
Phone camera
    |  scans the QR (the deployed site URL)
    v
Browser page  /
    |  person taps the round button  (the tap is required; otherwise
    |  Safari and Chrome will not open the microphone or play audio)
    |-- AudioContext + getUserMedia, started in that same tap
    |-- POST /api/token
    v
Vercel function  api/token.js
    |  reads PROMPT.md at request time
    |  reads XAI_API_KEY, TUNI_NAME, TUNI_VOICE, limits from the environment
    |  best-effort daily counter in memory
    |  POST https://api.x.ai/v1/realtime/client_secrets
    |     Authorization: Bearer <XAI_API_KEY>
    |     {"expires_after":{"seconds": <MAX_SESSION_SECONDS>}}
    v
xAI returns { value, expires_at }   (a short-lived client secret)
    |
    v
Browser
    |  opens wss://api.x.ai/v1/realtime?model=grok-voice-latest
    |  WebSocket subprotocol: xai-client-secret.<secret>
    |  sends session.update:
    |     voice, instructions (from PROMPT.md),
    |     turn_detection server_vad,
    |     PCM 24 kHz in and out,
    |     input transcription model grok-transcribe
    |  mic worklet -> input_audio_buffer.append (base64 PCM16)
    |  response.output_audio.delta -> speakers
    |  captions from the transcript events
    v
Hang up: tap the button again, leave the page, or the page timer
(MAX_SESSION_SECONDS, default 5 minutes).
```

The browser never sees `XAI_API_KEY`. It does see the session instructions, because it has to send them in `session.update`. The ephemeral-token endpoint used here only accepts `expires_after` (not a pre-bound session). Treat `PROMPT.md` as public. Do not put secrets, passwords, or private notes in it.

Official references:

- Ephemeral tokens: https://docs.grok.com/developers/model-capabilities/audio/ephemeral-tokens
- Voice API: https://docs.grok.com/developers/rest-api-reference/inference/voice

## File map

| Path | Role |
| --- | --- |
| `index.html` | The one voice page. |
| `app.css` | Warm, mobile-first layout. Shared with the QR page. |
| `app.js` | Mic, WebSocket, playback, captions, button states. |
| `mic-worklet.js` | Resamples the mic to 24 kHz PCM16 in ~100 ms chunks. |
| `qr.html`, `qr.js` | Printable QR page. Title is "Talk to Tuni". Download PNG. |
| `vendor/qrcode.js` | Browser build of the MIT `qrcode` package. Produced by `npm run build`. Commit it; Vercel does not run the build. |
| `api/token.js` | Vercel function entry. Re-exports the handler. |
| `lib/token.js` | Key check, prompt load, daily cap, xAI `client_secrets` call. |
| `PROMPT.md` | Tuni's instructions. Read on every token request. Ship it nearly empty. |
| `.env.example` | Placeholder names only. Copy to `.env` for local dev. |
| `vercel.json` | Framework Other, empty build command, `includeFiles` so the function can read `PROMPT.md`. |
| `scripts/dev.mjs` | Local static server + the token route. Loads `.env` without printing it. |
| `scripts/qr.mjs` | Writes `talk-to-tuni.png` for a URL you pass in. |
| `scripts/lint.mjs` | `node --check` on the project JavaScript. |
| `scripts/build.mjs` | Rebuilds `vendor/qrcode.js`, then lints, then checks required files. |
| `test/token.test.js` | Token endpoint with a mocked xAI call. |
| `test/page.test.js` | The page has the button, states, and no API key. |

## Deploy on Vercel

1. Push the repo to GitHub (the branch that should go live; usually `main` after this PR merges).
2. Go to https://vercel.com/new and import the repository.
3. Framework preset: **Other**.
   `vercel.json` sets `"framework": null` and `"buildCommand": ""`. The empty build command matters: it tells Vercel to serve the files as they are, plus `api/token.js` as a function. Do not switch this to Next.js or add a build command that expects a `public/` or `dist/` folder. If the dashboard shows a build command, clear it.
4. Environment variables. Add `XAI_API_KEY` for Production. Use a real key from https://console.x.ai/ . Do not paste the placeholder `xai-your-key-here`; the server treats that exact string as "not set".
5. Deploy. Wait until the deployment is Ready. Open the `*.vercel.app` URL.
6. On a phone, over https, tap the button, allow the microphone, and talk. Use headphones so the mic does not hear the speaker and Tuni starts answering herself.
7. Open `https://<your-app>/qr`. The heading is **Talk to Tuni**. Download the PNG or print the page. The code points at whatever origin you are on. To force an address, open `/qr?url=https://<your-app>/`.

A custom domain is a Vercel setting. After it works, open `/qr` on that domain and print a new code. Old codes keep pointing at the old host.

Local check, from the repo root:

```bash
npm install
cp .env.example .env
# put a real key in .env if you want a live conversation; otherwise leave it
npm test
npm run lint
npm run build
npm run dev
```

Then open http://127.0.0.1:3000 . `npm run dev` is the local stand-in for Vercel. It is not what production runs.

Without a key, `POST /api/token` returns HTTP 500 and JSON `{"error":"XAI_API_KEY is not set. ..."}`. With a mocked upstream, the same handler returns the secret. Those are covered by `npm test`.

## Edit PROMPT.md

The file in git is one HTML comment:

```html
<!-- Put Tuni's instructions/personality here -->
```

The server strips HTML comments and surrounding whitespace. If nothing is left, the instructions are exactly:

`You are Tuni, a friendly voice assistant. Keep answers short.`

If `TUNI_NAME` is something other than `Tuni` and the file is still empty, the fallback uses that name instead (`You are Nana, a friendly voice assistant. Keep answers short.`).

When the file has real text, that text is sent as the instructions unchanged. The server does not append extra rules. Write for speech:

- Short spoken sentences.
- No markdown, lists, or URLs (they sound bad out loud).
- The name you want spoken, if it is not already obvious.
- Facts the assistant is allowed to say. Anything in this file can be read by anyone who calls `POST /api/token`, and on Vercel the file is also a public URL (`/PROMPT.md`), because the static host serves the repo files.

Saving the file in git and pushing redeploys Vercel, which is when production picks up the new text. The function reads the file on each request from the deployed copy (`vercel.json` `includeFiles` puts `PROMPT.md` in the function bundle). There is no separate admin screen.

## Change the name or the voice

Set environment variables, then redeploy (or redeploy is automatic if you change them in the Vercel dashboard and choose Redeploy).

| Variable | Default | Effect |
| --- | --- | --- |
| `TUNI_NAME` | `Tuni` | Button label, page title, caption name, and the empty-prompt fallback. Max 40 characters. The button text is `Tap to talk to <name>`. |
| `TUNI_VOICE` | `eve` | Sent as `session.voice`. Built-in ids: `ara`, `eve`, `leo`, `rex`, `sal`. A custom voice id also works if it matches `[A-Za-z0-9_-]{1,64}`. Anything else falls back to `eve`. |

`GET /api/token` returns `{ "name": "..." }` only, so the idle page can label itself. It does not mint a session and does not return the prompt.

The visible name on a cold load is the "Tuni" baked into `index.html` until that GET returns. Changing the name in the environment is enough; you do not have to edit the HTML.

## Limits

| Variable | Default | Range |
| --- | --- | --- |
| `DAILY_SESSION_LIMIT` | `100` | 0–100000. `0` refuses new sessions (429). |
| `MAX_SESSION_SECONDS` | `300` | 30–3600. This is both the client-secret lifetime and the page's hang-up timer. |

The page starts the hang-up timer when the WebSocket opens. Tapping the button again, or leaving the page, hangs up sooner.

**The daily cap is best-effort, not a hard global lock.** The counter lives in the function's memory (`lib/token.js`, `takeSession`). On Vercel each warm instance has its own counter, a cold start resets it, and a redeploy resets it. The real number of sessions in a UTC day can be higher than `DAILY_SESSION_LIMIT` when several instances are running. It still stops a single warm instance from minting without bound, which is the useful brake for a public QR. UTC day, not the viewer's local midnight.

Failed xAI calls still consume a slot, so a wrong key can burn the counter. Redeploy to reset it. There is no database to clear.

A modified client that steals a minted secret could ignore the page timer. The secret itself expires after `MAX_SESSION_SECONDS`, so it cannot be used to open a new socket after that. An already-open xAI socket may outlive a polite client; the page timer is what ends a normal visit. xAI's own session ceiling is much longer than 5 minutes. Do not raise `MAX_SESSION_SECONDS` on a public QR unless you mean to pay for longer calls.

The token route ignores any JSON body. A caller cannot supply their own instructions.

## Make the QR

- Browser: open `/qr` on the deployed site. Title: **Talk to Tuni**. Button: **Download PNG** (`talk-to-tuni.png`). Print the page; the download button hides in print.
- Optional address: `/qr?url=https://example.com/` encodes that URL instead of the current origin. Only `http:` and `https:` are accepted.
- Command line, after `npm install`:

```bash
npm run qr -- https://your-app.vercel.app
```

Writes `talk-to-tuni.png` in the current directory (gitignored).

The drawing library is [`qrcode`](https://github.com/soldair/node-qrcode) (MIT). `npm run build` bundles the browser build to `vendor/qrcode.js`. Commit that file when it changes. Production does not run the build.

## Button states

`idle`, `connecting`, `listening`, `thinking`, `speaking`, `error`.

- Idle and error show a waveform icon. The label under the button is `Tap to talk to <name>`, or the error in red.
- Connecting, listening, thinking, and speaking show four animated bars and hang up on tap. Listening is slower, speaking is faster, connecting and thinking are slower and slightly dimmed. `prefers-reduced-motion` freezes the bars.
- Thinking is the pause after the person stops talking, before audio comes back. The status line says `Thinking…`.
- A second tap within 400 ms is ignored so a double-tap does not immediately hang up.
- Microphone permission is requested in the tap handler, before any `await`. If the person blocks it, the status tells them to allow the microphone in the browser site settings and tap again.
- Live captions are the last few turns (you / Tuni). They are optional in the sense that speech still works if transcription events never arrive.

## Tests, lint, build

```bash
npm test
npm run lint
npm run build
```

`npm test` uses Node's built-in test runner. It does not call xAI. It checks:

- missing key and the placeholder key → 500, and xAI is not called
- a mocked 200 from xAI → the secret, model, voice, default instructions, 300 second expiry
- custom prompt, name, and voice
- the API key is not in the JSON
- daily limit → 429 and no further upstream call
- upstream 401 and network failure → 502 without the key
- the page HTML/JS contain the button and do not contain `XAI_API_KEY`

`npm run lint` is `node --check` (syntax). `npm run build` refreshes `vendor/qrcode.js` and runs the lint.

GitHub Actions (`.github/workflows/check.yml`) runs all three on push and pull request.

## Ideas for extending

Keep the trust boundary: secrets and the xAI key stay in `api/`, the browser only gets a short-lived secret.

- Fill in `PROMPT.md` with the real personality and the facts Tuni may say. Mention "speak in short sentences" and "use the language the person is speaking" if you want that.
- Swap `TUNI_VOICE`.
- Have Tuni speak first: after `session.update`, send `response.create`. That spends a little of the session on a greeting.
- Add a server-side tool such as `web_search` inside `session.update` if the xAI account allows it. Built-in server tools run on xAI's side. A custom `function` tool must be answered by the browser (`function_call_output`, then `response.create`). Do not put private credentials in the browser to do that; add another serverless route.
- Replace the in-memory counter with a shared store if the QR gets busy enough that per-instance caps are too loose. That is a new dependency, not a requirement of this starter.
- Per-IP limits, if you add them, belong in the token function. Still expect them to be fuzzy on serverless unless the store is shared.
- A custom domain, then a new printed QR.
- Do not point this page at a text-chat cascade (speech-to-text, then a chat model, then text-to-speech). The live path is one WebSocket.

## What not to break

- Do not put `XAI_API_KEY` in `app.js`, `index.html`, or any `VITE_` / `NEXT_PUBLIC_` variable. Vercel environment variables are server-side unless a framework inlines them. This project has no frontend framework, which is why the key stays safe.
- Do not log the client secret or the API key. The function logs only the prompt length, voice, session length, and upstream HTTP status.
- Do not follow redirects on the xAI call (`redirect: "error"`). That avoids sending the key to another host.
- `POST /api/token` sends `Cache-Control: no-store`.
- The mic graph connects through a zero gain node so the mic is not played back into the speaker.
- One `AudioContext` per session, created in the tap. Playback is scheduled with a ~150 ms lead so chunks meet. On `input_audio_buffer.speech_started`, queued audio is stopped (barge-in).
