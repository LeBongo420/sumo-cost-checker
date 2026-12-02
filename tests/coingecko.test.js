const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../src/coingecko.js");

const mem = () => { const m = new Map(); return { get: (k) => m.get(k) || null, set: (k, v) => m.set(k, v), m }; };
const ok = (body) => ({ status: 200, ok: true, json: async () => body });

test("key-free by default: public base URL and no key header", async () => {
  let seen;
  const c = G.makeClient({ fetchImpl: async (url, init) => { seen = { url, init }; return ok({ solana: { gbp: 55.5, usd: 72.3, gbp_24h_change: -1, usd_24h_change: -1.4, last_updated_at: 1796191580 } }); } });
  const p = await c.solPrice();
  assert.match(seen.url, /^https:\/\/api\.coingecko\.com\/api\/v3\/simple\/price\?/);
  assert.match(seen.url, /ids=solana/);
  assert.match(seen.url, /vs_currencies=gbp%2Cusd/);
  assert.equal(Object.keys(seen.init.headers).some((h) => /api-key/i.test(h)), false);
  assert.equal(p.gbp, 55.5);
  assert.equal(p.usd, 72.3);
  assert.equal(p.updatedAt, 1796191580000);
  assert.equal(c.usingKey, false);
});

test("a demo key goes in the demo header; a pro key uses the pro host and header", async () => {
  let a, b;
  const body = { solana: { gbp: 1, usd: 1 } };
  await G.makeClient({ key: "K1", keyType: "demo", fetchImpl: async (u, i) => { a = { u, i }; return ok(body); } }).solPrice();
  await G.makeClient({ key: "K2", keyType: "pro", fetchImpl: async (u, i) => { b = { u, i }; return ok(body); } }).solPrice();
  assert.equal(a.i.headers["x-cg-demo-api-key"], "K1");
  assert.match(a.u, /^https:\/\/api\.coingecko\.com/);
  assert.equal(b.i.headers["x-cg-pro-api-key"], "K2");
  assert.match(b.u, /^https:\/\/pro-api\.coingecko\.com/);
  assert.doesNotMatch(a.u + b.u, /K1|K2/); // never in the URL
});

test("the key never ends up in the cache", async () => {
  const cache = mem();
  const c = G.makeClient({ key: "SECRETKEY", cache, fetchImpl: async () => ok({ solana: { gbp: 1, usd: 1 } }) });
  await c.solPrice();
  assert.ok(cache.m.size > 0);
  assert.doesNotMatch(JSON.stringify([...cache.m]), /SECRETKEY/);
});

test("history returns [time, price] points", async () => {
  const c = G.makeClient({ fetchImpl: async (url) => { assert.match(url, /\/coins\/solana\/market_chart\?vs_currency=gbp&days=7/); return ok({ prices: [[1, 50], [2, 51]] }); } });
  const h = await c.solHistory("gbp", 7);
  assert.equal(h.points.length, 2);
});

test("history with too few points is an error", async () => {
  const c = G.makeClient({ fetchImpl: async () => ok({ prices: [] }) });
  await assert.rejects(() => c.solHistory("gbp", 7), /no price history/);
});

test("onchain SOL price comes from the wrapped SOL address", async () => {
  const c = G.makeClient({ fetchImpl: async (url) => {
    assert.match(url, /\/onchain\/simple\/networks\/solana\/token_price\/So1111/);
    return ok({ data: { attributes: { token_prices: { [G.WSOL]: "72.87" } } } });
  } });
  assert.equal((await c.solOnchainUsd()).usd, 72.87);
});

test("a rate limit gives a plain message and offers the last cached price", async () => {
  const cache = mem();
  let n = 0;
  const c = G.makeClient({ cache, fetchImpl: async () => (++n === 1 ? ok({ solana: { gbp: 50, usd: 60 } }) : { status: 429, ok: false, json: async () => ({}) }) });
  await c.solPrice();
  // expire the cache entry so the second call goes to the network
  for (const [k, v] of cache.m) cache.m.set(k, { t: v.t - 10 * 60_000, v: v.v });
  await assert.rejects(() => c.solPrice(), (e) => /rate limit/.test(e.message) && e.stale && e.stale.v.solana.gbp === 50);
});

test("a fresh cache entry avoids a second request", async () => {
  const cache = mem();
  let n = 0;
  const c = G.makeClient({ cache, fetchImpl: async () => { n++; return ok({ solana: { gbp: 50, usd: 60 } }); } });
  await c.solPrice();
  const again = await c.solPrice();
  assert.equal(n, 1);
  assert.equal(again.fromCache, true);
});

test("a price with missing numbers is rejected, not guessed", async () => {
  const c = G.makeClient({ fetchImpl: async () => ok({ solana: { gbp: 50 } }) });
  await assert.rejects(() => c.solPrice(), /no SOL price/);
});
