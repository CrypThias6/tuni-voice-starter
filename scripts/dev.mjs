import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createTokenHandler } from "../lib/token.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
loadEnv(path.join(root, ".env"));

const port = Number(process.env.PORT || 3000);
const tokenHandler = createTokenHandler();
const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".txt": "text/plain; charset=utf-8",
  ".ico": "image/x-icon",
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", "http://127.0.0.1");
  if (url.pathname === "/api/token") {
    Promise.resolve(tokenHandler(req, res)).catch((err) => {
      console.error(err && err.name ? err.name : "token handler error");
      if (!res.writableEnded) {
        res.statusCode = 500;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ error: "Voice is unavailable right now." }));
      }
    });
    return;
  }

  let pathname = decodeURIComponent(url.pathname);
  if (pathname === "/qr") pathname = "/qr.html";
  if (pathname === "/") pathname = "/index.html";
  if (pathname.includes("\0") || pathname.split("/").some((part) => part.startsWith("."))) {
    res.statusCode = 404;
    res.end("Not found");
    return;
  }

  const filePath = path.resolve(root, `.${pathname}`);
  const relative = path.relative(root, filePath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    res.statusCode = 404;
    res.end("Not found");
    return;
  }
  const ext = path.extname(filePath);
  if (!types[ext]) {
    res.statusCode = 404;
    res.end("Not found");
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.statusCode = 404;
      res.end("Not found");
      return;
    }
    res.statusCode = 200;
    res.setHeader("Content-Type", types[ext]);
    res.setHeader("Cache-Control", "no-store");
    res.end(data);
  });
});

server.listen(port, "127.0.0.1", () => {
  const key = String(process.env.XAI_API_KEY || "").trim();
  console.log(`Tuni listening on http://127.0.0.1:${port}`);
  if (!key || key === "xai-your-key-here") {
    console.log("XAI_API_KEY is not set. POST /api/token will return 500 until you add it.");
  }
});

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, "utf8");
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
