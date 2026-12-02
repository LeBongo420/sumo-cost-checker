// Repo hygiene: no keys, no addresses of private servers, no banned words, devnet only.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.join(__dirname, "..");
function walk(dir, out = []) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    if ([".git", "node_modules", "screenshots", ".tmp"].includes(f.name)) continue;
    const p = path.join(dir, f.name);
    if (f.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const files = walk(root).filter((f) => !/\.(png|jpg|ico)$/.test(f) && !/config\.local\.js$|[\\/]\.env$/.test(f));
const rel = (f) => path.relative(root, f);

test("no IPv4 addresses anywhere in the repo", () => {
  const re = /\b(?:\d{1,3}\.){3}\d{1,3}\b/;
  assert.deepEqual(files.filter((f) => re.test(fs.readFileSync(f, "utf8").replace(/127\.0\.0\.1/g, "localhost"))).map(rel), []); // loopback is this computer, not a server
});

test("the word nonce never appears (it is called a guess #)", () => {
  assert.deepEqual(files.filter((f) => /nonce/i.test(fs.readFileSync(f, "utf8")) && !/hygiene\.test\.js$/.test(f)).map(rel), []);
});

test("no API keys, tokens or secrets are committed", () => {
  const re = /(api[-_]?key\s*[:=]\s*["'][A-Za-z0-9_-]{12,}|CG-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_|-----BEGIN|api-key=[A-Za-z0-9-]{8,}|seed phrase)/i;
  assert.deepEqual(files.filter((f) => !/hygiene\.test\.js$/.test(f) && re.test(fs.readFileSync(f, "utf8"))).map(rel), []);
});

test(".gitignore protects .env and config.local.js; .env.example holds no key", () => {
  const gi = fs.readFileSync(path.join(root, ".gitignore"), "utf8");
  assert.match(gi, /^\.env$/m);
  assert.match(gi, /^config\.local\.js$/m);
  const ex = fs.readFileSync(path.join(root, ".env.example"), "utf8");
  assert.match(ex, /^COINGECKO_API_KEY=$/m);
});

test("devnet only: no mainnet RPC URL in the source", () => {
  const src = files.filter((f) => /src[\\/].*\.js$|index\.html$/.test(f));
  assert.deepEqual(src.filter((f) => /api\.mainnet|mainnet-beta/i.test(fs.readFileSync(f, "utf8"))).map(rel), []);
});

test("the page carries the required notices and credit", () => {
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  assert.match(html, /Data by <a [^>]*>CoinGecko API<\/a>/);
  assert.match(html, /Test \$SUMO has no monetary value/);
  assert.match(html, /Devnet only/);
});

test("the page script never calls a signing or sending method", () => {
  const src = fs.readFileSync(path.join(root, "src", "app.js"), "utf8");
  assert.doesNotMatch(src, /signAndSend|signTransaction|signMessage|sendTransaction|requestAirdrop/);
});
