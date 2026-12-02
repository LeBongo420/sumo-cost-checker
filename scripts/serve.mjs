// Tiny static file server, bound to 127.0.0.1 ONLY (this computer). Run: node scripts/serve.mjs [port]
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join, normalize, extname } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.argv[2]) || 8099;
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".json": "application/json" };
const blocked = /(^|\/)(\.env|\.git|node_modules|tests|scripts)(\/|$)/;

createServer(async (req, res) => {
  try {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (p.endsWith("/")) p += "index.html";
    p = normalize(p).replace(/^(\.\.[/\\])+/, "");
    if (blocked.test(p)) { res.writeHead(403); return res.end("blocked"); }
    const data = await readFile(join(root, p));
    res.writeHead(200, { "Content-Type": types[extname(p)] || "application/octet-stream", "Cache-Control": "no-store" });
    res.end(data);
  } catch (e) { res.writeHead(404); res.end("not found"); }
}).listen(port, "127.0.0.1", () => console.log("Serving on http://127.0.0.1:" + port + " (this computer only)"));
