import fs from "node:fs";
import path from "node:path";
import QRCode from "qrcode";

const url = process.argv[2];
if (!url || url === "--help" || url === "-h") {
  console.error("Usage: npm run qr -- https://your-app.vercel.app");
  process.exit(1);
}

let parsed;
try {
  parsed = new URL(url);
} catch {
  console.error("That is not a URL. Example: npm run qr -- https://your-app.vercel.app");
  process.exit(1);
}
if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
  console.error("The URL must start with https:// or http://");
  process.exit(1);
}

const out = path.resolve(process.cwd(), "talk-to-tuni.png");
await QRCode.toFile(out, parsed.toString(), {
  width: 800,
  margin: 2,
  color: { dark: "#1d1a17", light: "#ffffff" },
  errorCorrectionLevel: "M",
});
console.log(out);
