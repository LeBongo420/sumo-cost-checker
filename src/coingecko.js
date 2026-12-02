// CoinGecko API client. Core data for the cost checker: the live SOL price in GBP and USD,
// SOL price history, and an onchain (DEX) SOL price as a cross-check.
// Uses the public key-free endpoints by default. An optional key is read from config.local.js
// (gitignored) and sent as a header. Data by CoinGecko API: https://www.coingecko.com/en/api
(function (root) {
  "use strict";

  const WSOL = "So11111111111111111111111111111111111111112"; // wrapped SOL, used by onchain endpoints
  const PUBLIC_BASE = "https://api.coingecko.com/api/v3";
  const PRO_BASE = "https://pro-api.coingecko.com/api/v3";

  function makeClient(opts) {
    const o = Object.assign({ key: "", keyType: "demo", fetchImpl: (typeof fetch !== "undefined" ? fetch.bind(globalThis) : null),
      cache: null, ttlMs: 60_000 }, opts || {});
    const pro = !!o.key && o.keyType === "pro";
    const base = pro ? PRO_BASE : PUBLIC_BASE;
    const headers = { Accept: "application/json" };
    if (o.key) headers[pro ? "x-cg-pro-api-key" : "x-cg-demo-api-key"] = o.key;

    async function get(path, params, ttlMs) {
      const qs = new URLSearchParams(params || {}).toString();
      const url = base + path + (qs ? "?" + qs : "");
      const cacheKey = "cg:" + path + "?" + qs; // never includes the key
      const ttl = ttlMs == null ? o.ttlMs : ttlMs;
      if (o.cache) {
        const hit = o.cache.get(cacheKey);
        if (hit && Date.now() - hit.t < ttl) return Object.assign({}, hit.v, { fromCache: true, fetchedAt: hit.t });
      }
      let r;
      try { r = await o.fetchImpl(url, { headers }); }
      catch (e) { throw withStale(new Error("Could not reach CoinGecko API."), o.cache, cacheKey); }
      if (r.status === 429) throw withStale(new Error("CoinGecko API rate limit reached. Try again in a minute."), o.cache, cacheKey);
      if (!r.ok) throw withStale(new Error("CoinGecko API error " + r.status + "."), o.cache, cacheKey);
      const v = await r.json();
      const t = Date.now();
      if (o.cache) o.cache.set(cacheKey, { t, v });
      return Object.assign({}, v, { fromCache: false, fetchedAt: t });
    }

    return {
      usingKey: !!o.key, base,
      // Live SOL price in GBP and USD, with the 24 hour change.
      async solPrice() {
        const j = await get("/simple/price", { ids: "solana", vs_currencies: "gbp,usd", include_24hr_change: "true", include_last_updated_at: "true" }, 30_000);
        const s = j.solana;
        if (!s || !Number.isFinite(s.gbp) || !Number.isFinite(s.usd)) throw new Error("CoinGecko API returned no SOL price.");
        return { gbp: s.gbp, usd: s.usd, gbpChange24h: s.gbp_24h_change, usdChange24h: s.usd_24h_change,
          updatedAt: s.last_updated_at ? s.last_updated_at * 1000 : j.fetchedAt, fetchedAt: j.fetchedAt, fromCache: j.fromCache };
      },
      // SOL price history in a currency over `days` days: [[timeMs, price], ...]
      async solHistory(currency, days) {
        const j = await get("/coins/solana/market_chart", { vs_currency: currency, days: String(days) }, 5 * 60_000);
        if (!Array.isArray(j.prices) || j.prices.length < 2) throw new Error("CoinGecko API returned no price history.");
        return { points: j.prices, fromCache: j.fromCache, fetchedAt: j.fetchedAt };
      },
      // Onchain (DEX) price of wrapped SOL in USD, to cross-check the market price.
      async solOnchainUsd() {
        const j = await get("/onchain/simple/networks/solana/token_price/" + WSOL, {}, 30_000);
        const p = j && j.data && j.data.attributes && j.data.attributes.token_prices && j.data.attributes.token_prices[WSOL];
        const n = Number(p);
        if (!Number.isFinite(n)) throw new Error("CoinGecko API returned no onchain SOL price.");
        return { usd: n, fromCache: j.fromCache };
      },
    };
  }

  // On failure, expose the last cached value (if any) so the page can say "last known price".
  function withStale(err, cache, key) {
    if (cache) { const hit = cache.get(key); if (hit) err.stale = { t: hit.t, v: hit.v }; }
    return err;
  }

  const api = { makeClient, WSOL, PUBLIC_BASE, PRO_BASE };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SumoGecko = api;
})(typeof self !== "undefined" ? self : this);
