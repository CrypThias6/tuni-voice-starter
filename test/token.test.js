import assert from "node:assert/strict";
import { createServer } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  DEFAULT_INSTRUCTIONS,
  clampInt,
  createTokenHandler,
  extractSecret,
  instructionsFromMarkdown,
  takeSession,
} from "../lib/token.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const KEY = "unit-test-key-do-not-leak";

function mockFetch(payload, status = 200) {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    if (payload instanceof Error) throw payload;
    const body = typeof payload === "string" ? payload : JSON.stringify(payload);
    return new Response(body, {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  return { calls, fetchImpl };
}

async function withServer(handler, fn) {
  const server = createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch(() => {
      if (!res.writableEnded) {
        res.statusCode = 500;
        res.end("{}");
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("instructionsFromMarkdown uses the file, and an empty file falls back", () => {
  assert.equal(
    instructionsFromMarkdown("<!-- Put Tuni's instructions/personality here -->\n"),
    DEFAULT_INSTRUCTIONS,
  );
  assert.equal(instructionsFromMarkdown("  \n"), DEFAULT_INSTRUCTIONS);
  assert.equal(
    instructionsFromMarkdown("<!-- note -->\n\nSpeak like a gardener.\n"),
    "Speak like a gardener.",
  );
  assert.equal(
    instructionsFromMarkdown("", "Nana"),
    "You are Nana, a friendly voice assistant. Keep answers short.",
  );
});

test("the repo PROMPT.md is only the placeholder comment", () => {
  const text = fs.readFileSync(path.join(root, "PROMPT.md"), "utf8");
  assert.equal(instructionsFromMarkdown(text), DEFAULT_INSTRUCTIONS);
  assert.match(text, /Put Tuni's instructions\/personality here/);
});

test("extractSecret accepts the flat and nested xAI shapes", () => {
  assert.deepEqual(extractSecret({ value: "eph-1", expires_at: 9 }), {
    token: "eph-1",
    expires_at: 9,
  });
  assert.deepEqual(extractSecret({ client_secret: { value: "eph-2", expires_at: 4 } }), {
    token: "eph-2",
    expires_at: 4,
  });
  assert.equal(extractSecret({}), null);
});

test("takeSession resets on a new UTC day and stops at the limit", () => {
  const store = { day: "1999-01-01", count: 100 };
  assert.equal(takeSession(store, 100, new Date("2026-12-12T00:00:00Z")), true);
  assert.equal(store.count, 1);
  store.count = 100;
  assert.equal(takeSession(store, 100, new Date("2026-12-12T01:00:00Z")), false);
});

test("clampInt applies the documented bounds", () => {
  assert.equal(clampInt("", 300, 30, 3600), 300);
  assert.equal(clampInt("10", 300, 30, 3600), 30);
  assert.equal(clampInt("99999", 300, 30, 3600), 3600);
  assert.equal(clampInt("0", 100, 0, 100000), 0);
});

test("POST /api/token returns 500 when XAI_API_KEY is missing", async () => {
  const { calls, fetchImpl } = mockFetch({ value: "eph-123", expires_at: 1 });
  const handler = createTokenHandler({ env: {}, fetchImpl });
  await withServer(handler, async (base) => {
    const res = await fetch(`${base}/api/token`, { method: "POST" });
    const body = await res.json();
    assert.equal(res.status, 500);
    assert.match(body.error, /XAI_API_KEY is not set/);
    assert.equal(calls.length, 0);
  });
});

test("the example placeholder key is treated as missing", async () => {
  const { calls, fetchImpl } = mockFetch({ value: "eph-123", expires_at: 1 });
  const handler = createTokenHandler({
    env: { XAI_API_KEY: "xai-your-key-here" },
    fetchImpl,
  });
  await withServer(handler, async (base) => {
    const res = await fetch(`${base}/api/token`, { method: "POST" });
    assert.equal(res.status, 500);
    assert.equal(calls.length, 0);
  });
});

test("a mocked xAI response returns the secret and the empty-prompt fallback", async () => {
  const { calls, fetchImpl } = mockFetch({ value: "eph-123", expires_at: 1700000000 });
  const handler = createTokenHandler({
    env: { XAI_API_KEY: KEY },
    fetchImpl,
  });
  await withServer(handler, async (base) => {
    const res = await fetch(`${base}/api/token`, { method: "POST" });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.token, "eph-123");
    assert.equal(body.expires_at, 1700000000);
    assert.equal(body.model, "grok-voice-latest");
    assert.equal(body.voice, "eve");
    assert.equal(body.name, "Tuni");
    assert.equal(body.instructions, DEFAULT_INSTRUCTIONS);
    assert.equal(body.max_seconds, 300);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(JSON.stringify(body), new RegExp(KEY));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://api.x.ai/v1/realtime/client_secrets");
    assert.equal(calls[0].opts.headers.Authorization, `Bearer ${KEY}`);
    assert.equal(calls[0].opts.redirect, "error");
    assert.deepEqual(JSON.parse(calls[0].opts.body), { expires_after: { seconds: 300 } });
  });
});

test("PROMPT.md text is the session instructions and a custom name and voice pass through", async () => {
  const { calls, fetchImpl } = mockFetch({
    client_secret: { value: "eph-nested", expires_at: 42 },
  });
  const handler = createTokenHandler({
    env: {
      XAI_API_KEY: KEY,
      TUNI_NAME: "Nana",
      TUNI_VOICE: "rex",
      MAX_SESSION_SECONDS: "120",
      XAI_BASE_URL: "https://api.x.ai/v1/",
    },
    fetchImpl,
    readPrompt: () => "You are Nana. Talk about the garden.",
  });
  await withServer(handler, async (base) => {
    const res = await fetch(`${base}/api/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instructions: `leak ${KEY}` }),
    });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.equal(body.token, "eph-nested");
    assert.equal(body.voice, "rex");
    assert.equal(body.name, "Nana");
    assert.equal(body.instructions, "You are Nana. Talk about the garden.");
    assert.equal(body.max_seconds, 120);
    assert.equal(calls[0].url, "https://api.x.ai/v1/realtime/client_secrets");
    assert.deepEqual(JSON.parse(calls[0].opts.body), { expires_after: { seconds: 120 } });
    assert.doesNotMatch(JSON.stringify(body), new RegExp(KEY));
  });
});

test("an unsafe voice id falls back to eve", async () => {
  const { calls, fetchImpl } = mockFetch({ value: "eph-123", expires_at: 1 });
  const handler = createTokenHandler({
    env: { XAI_API_KEY: KEY, TUNI_VOICE: "eve; drop table" },
    fetchImpl,
    readPrompt: () => "Hello.",
  });
  await withServer(handler, async (base) => {
    const res = await fetch(`${base}/api/token`, { method: "POST" });
    const body = await res.json();
    assert.equal(body.voice, "eve");
    assert.equal(calls.length, 1);
  });
});

test("the daily limit stops before another xAI call", async () => {
  const { calls, fetchImpl } = mockFetch({ value: "eph-123", expires_at: 1 });
  const handler = createTokenHandler({
    env: { XAI_API_KEY: KEY, DAILY_SESSION_LIMIT: "2" },
    fetchImpl,
    readPrompt: () => "Hello.",
  });
  await withServer(handler, async (base) => {
    const codes = [];
    for (let i = 0; i < 3; i += 1) {
      const res = await fetch(`${base}/api/token`, { method: "POST" });
      codes.push(res.status);
    }
    assert.deepEqual(codes, [200, 200, 429]);
    assert.equal(calls.length, 2);
  });
});

test("a refused xAI key becomes 502 and does not echo the key", async () => {
  const { fetchImpl } = mockFetch({ error: { message: `bad ${KEY}` } }, 401);
  const handler = createTokenHandler({
    env: { XAI_API_KEY: KEY },
    fetchImpl,
    readPrompt: () => "Hello.",
  });
  await withServer(handler, async (base) => {
    const res = await fetch(`${base}/api/token`, { method: "POST" });
    const text = await res.text();
    assert.equal(res.status, 502);
    assert.match(text, /refused the API key/);
    assert.doesNotMatch(text, new RegExp(KEY));
  });
});

test("an unreachable xAI host becomes 502", async () => {
  const { fetchImpl } = mockFetch(new Error(`connect ${KEY}`));
  const handler = createTokenHandler({
    env: { XAI_API_KEY: KEY },
    fetchImpl,
    readPrompt: () => "Hello.",
  });
  await withServer(handler, async (base) => {
    const res = await fetch(`${base}/api/token`, { method: "POST" });
    const text = await res.text();
    assert.equal(res.status, 502);
    assert.match(text, /Could not reach xAI/);
    assert.doesNotMatch(text, new RegExp(KEY));
  });
});

test("an http API base is rejected before the key is sent", async () => {
  const { calls, fetchImpl } = mockFetch({ value: "eph-123", expires_at: 1 });
  const handler = createTokenHandler({
    env: { XAI_API_KEY: KEY, XAI_BASE_URL: "http://example.test/v1" },
    fetchImpl,
  });
  await withServer(handler, async (base) => {
    const res = await fetch(`${base}/api/token`, { method: "POST" });
    const body = await res.json();
    assert.equal(res.status, 500);
    assert.match(body.error, /https/);
    assert.equal(calls.length, 0);
  });
});

test("GET /api/token returns the name and does not mint a secret", async () => {
  const { calls, fetchImpl } = mockFetch({ value: "eph-123", expires_at: 1 });
  const handler = createTokenHandler({
    env: { TUNI_NAME: "Nana" },
    fetchImpl,
  });
  await withServer(handler, async (base) => {
    const res = await fetch(`${base}/api/token`);
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.deepEqual(body, { name: "Nana" });
    assert.equal(calls.length, 0);
  });
});

test("PUT is rejected", async () => {
  const handler = createTokenHandler({ env: { XAI_API_KEY: KEY } });
  await withServer(handler, async (base) => {
    const res = await fetch(`${base}/api/token`, { method: "PUT" });
    assert.equal(res.status, 405);
  });
});

test("a missing prompt file is a clear 500", async () => {
  const { calls, fetchImpl } = mockFetch({ value: "eph-123", expires_at: 1 });
  const handler = createTokenHandler({
    env: { XAI_API_KEY: KEY },
    fetchImpl,
    readPrompt() {
      const err = new Error("missing");
      err.code = "ENOENT";
      throw err;
    },
  });
  await withServer(handler, async (base) => {
    const res = await fetch(`${base}/api/token`, { method: "POST" });
    const body = await res.json();
    assert.equal(res.status, 500);
    assert.match(body.error, /PROMPT.md is missing/);
    assert.equal(calls.length, 0);
  });
});
