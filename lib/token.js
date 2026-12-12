/**
 * Mints a short-lived xAI realtime client secret.
 * XAI_API_KEY stays on the server. The browser receives the secret, the
 * voice name, and the session instructions it must send after connecting.
 * Docs: https://docs.grok.com/developers/model-capabilities/audio/ephemeral-tokens
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const VOICE_MODEL = "grok-voice-latest";
export const DEFAULT_NAME = "Tuni";
export const DEFAULT_VOICE = "eve";
export const DEFAULT_INSTRUCTIONS =
  "You are Tuni, a friendly voice assistant. Keep answers short.";
export const DEFAULT_BASE_URL = "https://api.x.ai/v1";
export const PLACEHOLDER_KEY = "xai-your-key-here";

const KEY_MISSING =
  "XAI_API_KEY is not set. Add it to the server environment (on Vercel: Project Settings, Environment Variables) and redeploy.";

export function resolvePromptPath() {
  const besidePackage = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "..",
    "PROMPT.md",
  );
  const candidates = [besidePackage, path.join(process.cwd(), "PROMPT.md")];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return besidePackage;
}

export function readPromptFile(filePath = resolvePromptPath()) {
  return fs.readFileSync(filePath, "utf8");
}

export function cleanName(value) {
  const name = String(value ?? "")
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
  return name || DEFAULT_NAME;
}

export function cleanVoice(value) {
  const voice = String(value ?? "").trim();
  if (/^[A-Za-z0-9_-]{1,64}$/.test(voice)) return voice;
  return DEFAULT_VOICE;
}

export function clampInt(value, fallback, min, max) {
  if (value === undefined || value === null || String(value).trim() === "") {
    return fallback;
  }
  const n = Number(String(value).trim());
  if (!Number.isFinite(n)) return fallback;
  const i = Math.trunc(n);
  if (i < min) return min;
  if (i > max) return max;
  return i;
}

export function defaultInstructions(name) {
  if (name === DEFAULT_NAME) return DEFAULT_INSTRUCTIONS;
  return `You are ${name}, a friendly voice assistant. Keep answers short.`;
}

export function instructionsFromMarkdown(text, name = DEFAULT_NAME) {
  const stripped = String(text ?? "")
    .replace(/^\uFEFF/, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim();
  if (!stripped) return defaultInstructions(name);
  return stripped;
}

export function apiBaseUrl(value) {
  const raw = String(value || DEFAULT_BASE_URL).trim().replace(/\/+$/, "");
  let url;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  return raw;
}

export function extractSecret(body) {
  if (!body || typeof body !== "object") return null;
  let token = body.value;
  let expires = body.expires_at;
  const nested = body.client_secret;
  if (typeof token !== "string" && nested && typeof nested === "object") {
    token = nested.value;
    if (expires == null) expires = nested.expires_at;
  }
  if (typeof token !== "string" || token.length === 0) return null;
  return { token, expires_at: expires ?? null };
}

/** UTC day bucket. In-memory only: one counter per warm server instance. */
export function takeSession(store, limit, now) {
  const day = now.toISOString().slice(0, 10);
  if (store.day !== day) {
    store.day = day;
    store.count = 0;
  }
  if (store.count >= limit) return false;
  store.count += 1;
  return true;
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(payload);
}

export function createTokenHandler(overrides = {}) {
  const store = overrides.store || { day: "", count: 0 };

  return async function tokenHandler(req, res) {
    const env = overrides.env || process.env;
    const fetchImpl = overrides.fetchImpl || globalThis.fetch;
    const readPrompt = overrides.readPrompt || readPromptFile;
    const now = overrides.now || (() => new Date());
    const method = req.method || "GET";

    if (method === "GET") {
      sendJson(res, 200, { name: cleanName(env.TUNI_NAME) });
      return;
    }
    if (method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      sendJson(res, 405, { error: "Method not allowed." });
      return;
    }

    const length = Number(req.headers["content-length"] || 0);
    if (Number.isFinite(length) && length > 2048) {
      sendJson(res, 413, { error: "Request is too large." });
      return;
    }

    const key = String(env.XAI_API_KEY || "").trim();
    if (!key || key === PLACEHOLDER_KEY) {
      sendJson(res, 500, { error: KEY_MISSING });
      return;
    }

    const name = cleanName(env.TUNI_NAME);
    const voice = cleanVoice(env.TUNI_VOICE);
    const limit = clampInt(env.DAILY_SESSION_LIMIT, 100, 0, 100000);
    const maxSeconds = clampInt(env.MAX_SESSION_SECONDS, 300, 30, 3600);
    const base = apiBaseUrl(env.XAI_BASE_URL);
    if (!base) {
      sendJson(res, 500, { error: "XAI_BASE_URL must be an https URL." });
      return;
    }

    let rawPrompt = "";
    try {
      rawPrompt = readPrompt();
    } catch (err) {
      const missing = err && err.code === "ENOENT";
      sendJson(res, 500, {
        error: missing
          ? "PROMPT.md is missing on the server. Add it at the project root and redeploy."
          : "PROMPT.md could not be read.",
      });
      return;
    }
    const instructions = instructionsFromMarkdown(rawPrompt, name);

    if (!takeSession(store, limit, now())) {
      sendJson(res, 429, {
        error: "Today's session limit has been reached. Try again tomorrow.",
      });
      return;
    }

    const endpoint = `${base}/realtime/client_secrets`;
    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        redirect: "error",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ expires_after: { seconds: maxSeconds } }),
        signal: AbortSignal.timeout(10000),
      });
    } catch (err) {
      const message = redact(err && err.message ? err.message : "request failed", key);
      console.error(`xAI client_secrets request failed: ${message}`);
      sendJson(res, 502, {
        error: "Could not reach xAI to start a voice session. Try again in a moment.",
      });
      return;
    }

    if (!response.ok) {
      console.error(`xAI client_secrets failed: HTTP ${response.status}`);
      if (response.status === 401 || response.status === 403) {
        sendJson(res, 502, {
          error: "xAI refused the API key. Check XAI_API_KEY and try again.",
        });
        return;
      }
      sendJson(res, 502, {
        error: `xAI voice setup failed (HTTP ${response.status}). Try again in a moment.`,
      });
      return;
    }

    let upstream;
    try {
      upstream = await response.json();
    } catch {
      sendJson(res, 502, { error: "xAI returned an unreadable voice token." });
      return;
    }
    const secret = extractSecret(upstream);
    if (!secret) {
      sendJson(res, 502, { error: "xAI did not return a voice token." });
      return;
    }

    const usedDefault = instructions === defaultInstructions(name);
    console.log(
      `Tuni prompt: ${usedDefault ? "default" : "PROMPT.md"} (${instructions.length} chars), voice ${voice}, ${maxSeconds}s`,
    );

    sendJson(res, 200, {
      token: secret.token,
      expires_at: secret.expires_at,
      model: VOICE_MODEL,
      voice,
      name,
      instructions,
      max_seconds: maxSeconds,
    });
  };
}

function redact(text, key) {
  if (!key) return String(text).slice(0, 200);
  return String(text).split(key).join("[redacted]").slice(0, 200);
}

export const tokenHandler = createTokenHandler();
