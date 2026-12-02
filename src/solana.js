// Read-only Solana DEVNET access for the $SUMO mining cost checker. No libraries, no signing.
// It only ever calls read methods (getAccountInfo, getBalance, getTransaction, ...).
(function (root) {
  "use strict";

  const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const SUMO_DECIMALS = 9;
  // First 8 bytes of sha256("event:BlockMined"): marks the program's block-found event in the logs.
  const BLOCK_MINED_DISC = [223, 121, 105, 131, 1, 213, 5, 241];

  function b58encode(bytes) {
    let n = 0n;
    for (const b of bytes) n = n * 256n + BigInt(b);
    let s = "";
    while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
    for (const b of bytes) { if (b === 0) s = "1" + s; else break; }
    return s;
  }
  function b58decode(str) {
    let n = 0n;
    for (const c of str) {
      const i = B58.indexOf(c);
      if (i < 0) throw new Error("not base58");
      n = n * 58n + BigInt(i);
    }
    const out = [];
    while (n > 0n) { out.unshift(Number(n % 256n)); n /= 256n; }
    for (const c of str) { if (c === "1") out.unshift(0); else break; }
    return new Uint8Array(out);
  }
  function b64bytes(b64) {
    if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(b64, "base64"));
    return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  }

  // A Solana address is 32 bytes of base58. Returns the trimmed address or null.
  function parseAddress(text) {
    const s = String(text || "").trim();
    if (s.length < 32 || s.length > 44) return null;
    try { return b58decode(s).length === 32 ? s : null; } catch (e) { return null; }
  }
  function shortAddr(a) { return a ? a.slice(0, 4) + "\u2026" + a.slice(-4) : ""; }

  // Devnet only: refuse any RPC URL that looks like mainnet.
  function assertDevnetUrl(url) {
    const u = String(url || "");
    if (!/^https?:\/\//.test(u)) throw new Error("RPC URL must start with http(s)://");
    if (/mainnet/i.test(u)) throw new Error("This tool is devnet only. Refusing a mainnet RPC URL.");
    return u;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Minimal JSON-RPC client with retry on rate limits and a small concurrency cap.
  function makeRpc(url, opts) {
    const o = Object.assign({ fetchImpl: (typeof fetch !== "undefined" ? fetch.bind(globalThis) : null),
      retries: 5, concurrency: 2, baseDelayMs: 600, onCall: null }, opts || {});
    assertDevnetUrl(url);
    let active = 0;
    const queue = [];
    const next = () => {
      while (active < o.concurrency && queue.length) {
        const job = queue.shift();
        active++;
        job().finally(() => { active--; next(); });
      }
    };
    const schedule = (fn) => new Promise((resolve, reject) => {
      queue.push(() => fn().then(resolve, reject));
      next();
    });
    async function once(method, params) {
      const r = await o.fetchImpl(url, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      if (r.status === 429) { const e = new Error("rate limited"); e.retry = true; throw e; }
      if (!r.ok) { const e = new Error("RPC HTTP " + r.status); e.retry = r.status >= 500; throw e; }
      const j = await r.json();
      if (j.error) {
        const e = new Error(method + ": " + j.error.message);
        e.retry = /too many|rate|busy|try again/i.test(j.error.message);
        throw e;
      }
      return j.result;
    }
    async function call(method, params) {
      if (o.onCall) o.onCall(method);
      let lastErr;
      for (let i = 0; i <= o.retries; i++) {
        try { return await once(method, params); }
        catch (e) {
          lastErr = e;
          const retry = e.retry || e instanceof TypeError; // TypeError = network failure
          if (!retry || i === o.retries) break;
          await sleep(o.baseDelayMs * Math.pow(2, i));
        }
      }
      throw lastErr;
    }
    return { call: (m, p) => schedule(() => call(m, p)), url };
  }

  // ---- program accounts ----
  function decodeConfig(d) {
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    let o = 8; // Anchor account tag
    const pk = () => { const s = b58encode(d.slice(o, o + 32)); o += 32; return s; };
    const u64 = () => { const x = v.getBigUint64(o, true); o += 8; return x; };
    const i64 = () => { const x = v.getBigInt64(o, true); o += 8; return x; };
    const authority = pk(), mint = pk(); o += 2; // bump, mint_bump
    const challenge = d.slice(o, o + 32); o += 32;
    const c = { authority, mint, challenge, target: u64(), initialReward: u64(), halvingInterval: u64(),
      retargetInterval: u64(), targetBlockTime: i64(), maxSupply: u64(), blocksMined: u64(),
      totalMinted: u64(), epochStartTs: i64(), lastSolveTs: i64() };
    c.lastMiner = pk(); c.lastReward = u64();
    const era = c.halvingInterval > 0n ? c.blocksMined / c.halvingInterval : 64n;
    c.nextReward = era >= 64n ? 0n : c.initialReward >> era;
    if (c.nextReward > c.maxSupply - c.totalMinted) c.nextReward = c.maxSupply - c.totalMinted;
    c.difficultyBits = 64 - Math.log2(Number(c.target) + 1);
    return c;
  }

  // The program logs "Program data: <base64>" for each block found. Layout after the 8 byte tag:
  // block u64, miner pubkey, guess # u64, reward u64, total minted u64, target u64, time i64.
  function decodeBlockMined(bytes) {
    if (bytes.length < 88) return null;
    for (let i = 0; i < 8; i++) if (bytes[i] !== BLOCK_MINED_DISC[i]) return null;
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return {
      block: v.getBigUint64(8, true),
      miner: b58encode(bytes.slice(16, 48)),
      guess: v.getBigUint64(48, true),
      reward: v.getBigUint64(56, true),
      totalMinted: v.getBigUint64(64, true),
      target: v.getBigUint64(72, true),
      time: Number(v.getBigInt64(80, true)),
    };
  }
  function blockMinedFromLogs(logs) {
    const out = [];
    for (const line of logs || []) {
      const m = /^Program data: (\S+)$/.exec(line);
      if (!m) continue;
      let bytes;
      try { bytes = b64bytes(m[1]); } catch (e) { continue; }
      const ev = decodeBlockMined(bytes);
      if (ev) out.push(ev);
    }
    return out;
  }

  // Run async fn over items with the RPC client's own concurrency cap doing the throttling.
  async function mapAll(items, fn) { return Promise.all(items.map((x) => fn(x).catch(() => null))); }

  // A confirmed transaction never changes, so keep a small summary of it (fee, compute used,
  // payer and the program's event lines) in an optional store. That keeps repeat visits light on
  // the public RPC. Same shape the loaders below expect.
  async function getTx(rpc, signature, store) {
    const key = "tx:" + signature;
    if (store) { const hit = store.get(key); if (hit) return hit; }
    const t = await rpc.call("getTransaction", [signature, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 0 }]);
    if (!t || !t.meta) return null;
    const lite = {
      meta: { fee: t.meta.fee, computeUnitsConsumed: t.meta.computeUnitsConsumed,
        logMessages: (t.meta.logMessages || []).filter((l) => l.startsWith("Program data: ")) },
      transaction: { message: { accountKeys: [t.transaction.message.accountKeys[0]] } },
    };
    if (store) store.set(key, lite);
    return lite;
  }

  async function loadChain(rpc, cfg) {
    const info = await rpc.call("getAccountInfo", [cfg.config, { encoding: "base64", commitment: "confirmed" }]);
    if (!info.value) throw new Error("Sumo Frog config account not found on this network.");
    const c = decodeConfig(b64bytes(info.value.data[0]));
    const slot = info.context && info.context.slot;
    return { config: c, slot };
  }

  // Recent fees actually paid by submissions to the program (successful and failed).
  async function loadNetworkFees(rpc, cfg, limit, store) {
    const n = limit || 20;
    const sigs = await rpc.call("getSignaturesForAddress", [cfg.config, { limit: n, commitment: "confirmed" }]);
    const txs = await mapAll(sigs, (s) => getTx(rpc, s.signature, store));
    const fees = [], cus = [], statuses = [];
    sigs.forEach((s, i) => {
      const t = txs[i];
      statuses.push(!s.err);
      if (t && t.meta) {
        fees.push(t.meta.fee);
        if (Number.isFinite(t.meta.computeUnitsConsumed)) cus.push(t.meta.computeUnitsConsumed);
      }
    });
    let priorityMedian = null;
    try {
      const pf = await rpc.call("getRecentPrioritizationFees", [[cfg.config]]);
      const nz = pf.map((x) => x.prioritizationFee).filter((x) => x > 0).sort((a, b) => a - b);
      priorityMedian = nz.length ? nz[Math.floor(nz.length / 2)] : 0;
    } catch (e) { priorityMedian = null; }
    const newest = sigs.find((s) => s.blockTime);
    return { fees, cus, statuses, priorityMedian, sampled: sigs.length, read: fees.length,
      newestBlockTime: newest ? newest.blockTime : null };
  }

  // A wallet's devnet SOL, test SUMO, and blocks it found in its most recent transactions.
  async function loadWallet(rpc, cfg, owner, limit, store) {
    const n = limit || 25;
    const bal = await rpc.call("getBalance", [owner, { commitment: "confirmed" }]);
    const accs = await rpc.call("getTokenAccountsByOwner", [owner, { mint: cfg.mint }, { encoding: "jsonParsed", commitment: "confirmed" }]);
    let sumoRaw = 0n, tokenAccount = null;
    for (const a of accs.value) {
      sumoRaw += BigInt(a.account.data.parsed.info.tokenAmount.amount);
      tokenAccount = tokenAccount || a.pubkey;
    }
    const res = { owner, lamports: BigInt(bal.value), sumoRaw, hasTokenAccount: !!tokenAccount,
      blocksFound: 0, rewardRaw: 0n, feesPaidLamports: 0, submissionsChecked: 0, submissionsUnread: 0, lastFoundTime: null };
    if (tokenAccount) {
      const sigs = await rpc.call("getSignaturesForAddress", [tokenAccount, { limit: n, commitment: "confirmed" }]);
      const txs = await mapAll(sigs.filter((s) => !s.err), (s) => getTx(rpc, s.signature, store));
      for (const t of txs) {
        if (!t || !t.meta) { res.submissionsUnread++; continue; }
        res.submissionsChecked++;
        for (const ev of blockMinedFromLogs(t.meta.logMessages)) {
          if (ev.miner !== owner) continue;
          res.blocksFound++;
          res.rewardRaw += ev.reward;
          if (!res.lastFoundTime || ev.time > res.lastFoundTime) res.lastFoundTime = ev.time;
          if (t.transaction.message.accountKeys[0] === owner) res.feesPaidLamports += t.meta.fee;
        }
      }
    }
    return res;
  }

  const sumoFromRaw = (raw) => Number(raw) / Math.pow(10, SUMO_DECIMALS);

  const api = { b58encode, b58decode, b64bytes, parseAddress, shortAddr, assertDevnetUrl, makeRpc,
    decodeConfig, decodeBlockMined, blockMinedFromLogs, loadChain, loadNetworkFees, loadWallet,
    sumoFromRaw, BLOCK_MINED_DISC, SUMO_DECIMALS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SumoChain = api;
})(typeof self !== "undefined" ? self : this);
