const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const S = require("../src/solana.js");

// A made-up but valid 32 byte key (all 7s), used only inside tests.
const KEY_BYTES = new Uint8Array(32).fill(7);
const KEY = S.b58encode(KEY_BYTES);

test("base58 round trip, including leading zero bytes", () => {
  const b = new Uint8Array([0, 0, 1, 2, 3, 255]);
  assert.deepEqual([...S.b58decode(S.b58encode(b))], [...b]);
  assert.equal(S.b58encode(new Uint8Array([0])), "1");
});

test("address parsing accepts 32 byte keys only", () => {
  assert.equal(S.parseAddress("  " + KEY + " "), KEY);
  assert.equal(S.parseAddress("not an address"), null);
  assert.equal(S.parseAddress(""), null);
  assert.equal(S.parseAddress("1111111111111111111111111111111"), null); // 31 bytes
  assert.equal(S.parseAddress("0OIl" + KEY.slice(4)), null); // characters not in base58
  assert.equal(S.shortAddr(KEY), KEY.slice(0, 4) + "\u2026" + KEY.slice(-4));
});

test("the event tag matches sha256('event:BlockMined')", () => {
  const h = crypto.createHash("sha256").update("event:BlockMined").digest().subarray(0, 8);
  assert.deepEqual([...h], S.BLOCK_MINED_DISC);
});

function eventBytes(o) {
  const b = new Uint8Array(88);
  const v = new DataView(b.buffer);
  b.set(S.BLOCK_MINED_DISC, 0);
  v.setBigUint64(8, BigInt(o.block), true);
  b.set(o.minerBytes, 16);
  v.setBigUint64(48, BigInt(o.guess), true);
  v.setBigUint64(56, BigInt(o.reward), true);
  v.setBigUint64(64, BigInt(o.totalMinted), true);
  v.setBigUint64(72, BigInt(o.target), true);
  v.setBigInt64(80, BigInt(o.time), true);
  return b;
}
const ev = { block: 78, minerBytes: KEY_BYTES, guess: 123456789, reward: 20_000_000_000, totalMinted: 660_000_000_000, target: 5_000_000_000_000, time: 1795171542 };

test("decodes a block-found event", () => {
  const d = S.decodeBlockMined(eventBytes(ev));
  assert.equal(d.block, 78n);
  assert.equal(d.miner, KEY);
  assert.equal(d.guess, 123456789n);
  assert.equal(d.reward, 20_000_000_000n);
  assert.equal(S.sumoFromRaw(d.reward), 20);
  assert.equal(d.time, 1795171542);
});

test("ignores events with the wrong tag or too few bytes", () => {
  const bad = eventBytes(ev); bad[0] ^= 1;
  assert.equal(S.decodeBlockMined(bad), null);
  assert.equal(S.decodeBlockMined(new Uint8Array(10)), null);
});

test("finds block-found events inside transaction logs", () => {
  const b64 = Buffer.from(eventBytes(ev)).toString("base64");
  const logs = ["Program X invoke [1]", "Program log: Instruction: Mine", "Program data: " + b64, "Program data: AAAA", "Program X success"];
  const found = S.blockMinedFromLogs(logs);
  assert.equal(found.length, 1);
  assert.equal(found[0].miner, KEY);
  assert.deepEqual(S.blockMinedFromLogs(null), []);
});

function configBytes(c) {
  const b = new Uint8Array(8 + 32 + 32 + 2 + 32 + 8 * 4 + 8 + 8 * 6 + 32 + 8);
  const v = new DataView(b.buffer);
  let o = 8;
  b.set(new Uint8Array(32).fill(1), o); o += 32;
  b.set(new Uint8Array(32).fill(2), o); o += 32;
  o += 2;
  b.set(new Uint8Array(32).fill(3), o); o += 32;
  const u = (x) => { v.setBigUint64(o, BigInt(x), true); o += 8; };
  const i = (x) => { v.setBigInt64(o, BigInt(x), true); o += 8; };
  u(c.target); u(c.initialReward); u(c.halvingInterval); u(c.retargetInterval); i(c.targetBlockTime);
  u(c.maxSupply); u(c.blocksMined); u(c.totalMinted); i(1); i(c.lastSolveTs);
  b.set(KEY_BYTES, o); o += 32;
  u(c.lastReward);
  return b;
}
const cfg = { target: 2n ** 38n, initialReward: 20_000_000_000n, halvingInterval: 100, retargetInterval: 10, targetBlockTime: 60, maxSupply: 21_000_000_000_000_000n, blocksMined: 78, totalMinted: 660_000_000_000n, lastSolveTs: 1795171542, lastReward: 20_000_000_000n };

test("decodes the program config account", () => {
  const c = S.decodeConfig(configBytes(cfg));
  assert.equal(c.blocksMined, 78n);
  assert.equal(c.targetBlockTime, 60n);
  assert.equal(c.lastMiner, KEY);
  assert.equal(c.nextReward, 20_000_000_000n);
  assert.ok(Math.abs(c.difficultyBits - 26) < 0.001);
});

test("reward halves after each halving interval", () => {
  assert.equal(S.decodeConfig(configBytes({ ...cfg, blocksMined: 100 })).nextReward, 10_000_000_000n);
  assert.equal(S.decodeConfig(configBytes({ ...cfg, blocksMined: 250 })).nextReward, 5_000_000_000n);
});

test("reward is capped by the supply left", () => {
  const c = S.decodeConfig(configBytes({ ...cfg, totalMinted: cfg.maxSupply - 5n }));
  assert.equal(c.nextReward, 5n);
});

test("refuses mainnet RPC URLs and non-URLs", () => {
  assert.throws(() => S.assertDevnetUrl("https://api.mainnet-beta.solana.com"), /devnet only/);
  assert.throws(() => S.assertDevnetUrl("ftp://x"), /http/);
  assert.equal(S.assertDevnetUrl("https://api.devnet.solana.com"), "https://api.devnet.solana.com");
  assert.throws(() => S.makeRpc("https://api.mainnet-beta.solana.com"), /devnet only/);
});

test("the RPC client retries a rate limit and then succeeds", async () => {
  let n = 0;
  const fetchImpl = async () => {
    n++;
    if (n < 3) return { status: 429, ok: false, json: async () => ({}) };
    return { status: 200, ok: true, json: async () => ({ result: 42 }) };
  };
  const rpc = S.makeRpc("https://api.devnet.solana.com", { fetchImpl, baseDelayMs: 1 });
  assert.equal(await rpc.call("getSlot", []), 42);
  assert.equal(n, 3);
});

test("the RPC client gives up after its retries and reports the error", async () => {
  const fetchImpl = async () => ({ status: 429, ok: false, json: async () => ({}) });
  const rpc = S.makeRpc("https://api.devnet.solana.com", { fetchImpl, baseDelayMs: 1, retries: 2 });
  await assert.rejects(() => rpc.call("getSlot", []), /rate limited/);
});

test("only read methods are used", () => {
  const src = require("node:fs").readFileSync(require.resolve("../src/solana.js"), "utf8");
  assert.doesNotMatch(src, /sendTransaction|signTransaction|signMessage|requestAirdrop/);
});

test("wallet loader reads balance, SUMO and recent blocks from a fake RPC", async () => {
  const b64 = Buffer.from(eventBytes(ev)).toString("base64");
  const calls = [];
  const fake = { call: async (m, p) => {
    calls.push(m);
    if (m === "getBalance") return { value: 98_000_000 };
    if (m === "getTokenAccountsByOwner") return { value: [{ pubkey: "TokAcct", account: { data: { parsed: { info: { tokenAmount: { amount: "660000000000" } } } } } }] };
    if (m === "getSignaturesForAddress") return [{ signature: "s1", err: null }, { signature: "s2", err: null }, { signature: "s3", err: { x: 1 } }];
    if (m === "getTransaction") {
      if (p[0] === "s2") throw new Error("boom");
      return { meta: { fee: 5000, logMessages: ["Program data: " + b64] }, transaction: { message: { accountKeys: [KEY] } } };
    }
    throw new Error("unexpected " + m);
  } };
  const w = await S.loadWallet(fake, { mint: "M" }, KEY, 10);
  assert.equal(w.lamports, 98_000_000n);
  assert.equal(S.sumoFromRaw(w.sumoRaw), 660);
  assert.equal(w.blocksFound, 1);
  assert.equal(S.sumoFromRaw(w.rewardRaw), 20);
  assert.equal(w.feesPaidLamports, 5000);
  assert.equal(w.submissionsUnread, 1);
  assert.ok(calls.every((c) => ["getBalance", "getTokenAccountsByOwner", "getSignaturesForAddress", "getTransaction"].includes(c)));
});

test("a wallet with no SUMO account loads with zeros", async () => {
  const fake = { call: async (m) => (m === "getBalance" ? { value: 0 } : { value: [] }) };
  const w = await S.loadWallet(fake, { mint: "M" }, KEY, 10);
  assert.equal(w.hasTokenAccount, false);
  assert.equal(w.sumoRaw, 0n);
  assert.equal(w.blocksFound, 0);
});

test("confirmed transactions are cached by signature, so a repeat visit makes no new requests", async () => {
  const b64 = Buffer.from(eventBytes(ev)).toString("base64");
  let txCalls = 0;
  const fake = { call: async (m) => {
    if (m === "getBalance") return { value: 1 };
    if (m === "getTokenAccountsByOwner") return { value: [{ pubkey: "T", account: { data: { parsed: { info: { tokenAmount: { amount: "0" } } } } } }] };
    if (m === "getSignaturesForAddress") return [{ signature: "s1", err: null }];
    if (m === "getTransaction") { txCalls++; return { meta: { fee: 5000, logMessages: ["noise", "Program data: " + b64] }, transaction: { message: { accountKeys: [KEY, "x"] } } }; }
  } };
  const m = new Map();
  const store = { get: (k) => m.get(k) || null, set: (k, v) => m.set(k, v) };
  const a = await S.loadWallet(fake, { mint: "M" }, KEY, 5, store);
  const b = await S.loadWallet(fake, { mint: "M" }, KEY, 5, store);
  assert.equal(txCalls, 1);
  assert.equal(a.blocksFound, 1);
  assert.equal(b.blocksFound, 1);
  assert.doesNotMatch(JSON.stringify([...m]), /noise/);
});
