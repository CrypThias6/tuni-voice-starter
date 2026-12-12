import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

await esbuild.build({
  absWorkingDir: root,
  entryPoints: ["scripts/qr-lib.js"],
  bundle: true,
  format: "iife",
  platform: "browser",
  outfile: "vendor/qrcode.js",
  minify: true,
  legalComments: "inline",
});

const required = [
  "index.html",
  "app.css",
  "app.js",
  "mic-worklet.js",
  "qr.html",
  "qr.js",
  "favicon.svg",
  "PROMPT.md",
  "api/token.js",
  "lib/token.js",
  "vendor/qrcode.js",
  "vercel.json",
  ".env.example",
  "HANDOFF.md",
  "README.md",
];

let missing = false;
for (const file of required) {
  const full = path.join(root, file);
  if (!fs.existsSync(full) || fs.statSync(full).size === 0) {
    console.error(`missing ${file}`);
    missing = true;
  }
}
if (missing) process.exit(1);

const bundle = fs.readFileSync(path.join(root, "vendor/qrcode.js"), "utf8");
if (!bundle.includes("toCanvas") || !bundle.includes("QRCode")) {
  console.error("vendor/qrcode.js does not expose QRCode.toCanvas");
  process.exit(1);
}

const lint = spawnSync(process.execPath, ["scripts/lint.mjs"], {
  cwd: root,
  stdio: "inherit",
});
if (lint.status !== 0) process.exit(lint.status ?? 1);

console.log("build ok");
