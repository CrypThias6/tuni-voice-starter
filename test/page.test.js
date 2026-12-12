import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function read(name) {
  return fs.readFileSync(path.join(root, name), "utf8");
}

test("the voice page has one big talk button and the live states", () => {
  const html = read("index.html");
  const css = read("app.css");
  const js = read("app.js");
  assert.match(html, /Tap to talk to Tuni/);
  assert.match(html, /id="talk"/);
  assert.match(html, /role="status"/);
  for (const state of ["idle", "connecting", "listening", "speaking", "error"]) {
    assert.match(js, new RegExp(state));
  }
  assert.match(js, /thinking/);
  assert.match(js, /Hang up/);
  assert.match(js, /xai-client-secret/);
  assert.match(js, /grok-transcribe/);
  assert.match(js, /input_audio_buffer\.append/);
  assert.ok(js.indexOf("class Voice") < js.indexOf("new Voice"));
  assert.match(css, /prefers-reduced-motion/);
  assert.doesNotMatch(`${html}\n${js}\n${css}`, /XAI_API_KEY/);
});

test("the QR page is titled Talk to Tuni and can download a PNG", () => {
  const html = read("qr.html");
  const js = read("qr.js");
  assert.match(html, /<h1>Talk to Tuni<\/h1>/);
  assert.match(html, /id="code"/);
  assert.match(html, /id="download"/);
  assert.match(js, /talk-to-tuni\.png/);
  assert.match(js, /toDataURL/);
});

test("the browser sources do not contain a long-lived key", () => {
  const blob = ["app.js", "qr.js", "mic-worklet.js", "index.html", "qr.html"]
    .map(read)
    .join("\n");
  assert.doesNotMatch(blob, /xai-[A-Za-z0-9]{20,}/);
  assert.doesNotMatch(blob, /Bearer /);
});
