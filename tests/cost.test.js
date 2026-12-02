const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../src/cost.js");

const close = (a, b, eps = 1e-12) => assert.ok(Math.abs(a - b) <= eps, `${a} is not close to ${b}`);

test("lamports convert to SOL", () => {
  assert.equal(C.lamportsToSol(5000), 0.000005);
  assert.equal(C.lamportsToSol(1_000_000_000), 1);
  assert.equal(C.lamportsToSol(0), 0);
});

test("median handles odd, even, empty and junk", () => {
  assert.equal(C.median([5, 1, 3]), 3);
  assert.equal(C.median([1, 2, 3, 4]), 2.5);
  assert.equal(C.median([]), null);
  assert.equal(C.median([NaN, 7, undefined]), 7);
});

test("attempt fee uses recent median, or the 5,000 lamport default", () => {
  assert.deepEqual(C.attemptFee([5000, 5000, 7000]), { lamports: 5000, source: "recent" });
  assert.deepEqual(C.attemptFee([]), { lamports: 5000, source: "default" });
  assert.deepEqual(C.attemptFee(null), { lamports: 5000, source: "default" });
});

test("failed share", () => {
  assert.equal(C.failedShare([true, true, false, true]), 0.25);
  assert.equal(C.failedShare([]), null);
  assert.equal(C.failedShare([true, true]), 0);
});

test("cost for a rate: per attempt, hour and day in SOL, GBP and USD", () => {
  const price = { gbp: 50, usd: 70 };
  const c = C.costForRate(30, 5000, price);
  close(c.perAttempt.sol, 0.000005);
  close(c.perHour.sol, 0.00015);
  close(c.perDay.sol, 0.0036);
  close(c.perAttempt.gbp, 0.00025);
  close(c.perDay.gbp, 0.18);
  close(c.perDay.usd, 0.252);
  assert.equal(c.attemptsPerDay, 720);
});

test("cost scales linearly with rate and with fee", () => {
  const price = { gbp: 55.55, usd: 72.3 };
  const a = C.costForRate(10, 5000, price).perDay.sol;
  const b = C.costForRate(20, 5000, price).perDay.sol;
  const d = C.costForRate(10, 10000, price).perDay.sol;
  close(b, a * 2);
  close(d, a * 2);
});

test("rate 0 costs nothing; a negative rate is rejected", () => {
  const c = C.costForRate(0, 5000, { gbp: 50, usd: 70 });
  assert.equal(c.perDay.sol, 0);
  assert.equal(c.perDay.gbp, 0);
  assert.throws(() => C.costForRate(-1, 5000, null), RangeError);
  assert.throws(() => C.costForRate("abc", 5000, null), RangeError);
});

test("missing price leaves GBP and USD null, not zero", () => {
  const c = C.costForRate(30, 5000, null);
  assert.equal(c.perDay.gbp, null);
  assert.equal(c.perDay.usd, null);
  assert.ok(c.perDay.sol > 0);
});

test("useful attempts per hour comes from the block time", () => {
  assert.equal(C.usefulAttemptsPerHour(60), 60);
  assert.equal(C.usefulAttemptsPerHour(30), 120);
  assert.equal(C.usefulAttemptsPerHour(0), null);
  assert.equal(C.usefulAttemptsPerHour(NaN), null);
});

test("runway days", () => {
  close(C.runwayDays(0.1, 0.0036), 27.777777777777779, 1e-9);
  assert.equal(C.runwayDays(0.1, 0), null);
  assert.equal(C.runwayDays(NaN, 1), null);
});

test("fee per SUMO", () => {
  close(C.feePerSumo(5000, 20), 0.00000025);
  assert.equal(C.feePerSumo(5000, 0), null);
});

test("price stats and downsample", () => {
  const pts = [[1, 50], [2, 55], [3, 45], [4, 60]];
  const s = C.priceStats(pts);
  assert.equal(s.min[1], 45);
  assert.equal(s.max[1], 60);
  close(s.changePct, 20);
  close(s.rangePct, (15 / 45) * 100, 1e-9);
  assert.equal(C.priceStats([[1, 1]]), null);
  const many = Array.from({ length: 100 }, (_, i) => [i, i]);
  const d = C.downsample(many, 10);
  assert.equal(d.length, 10);
  assert.deepEqual(d[0], [0, 0]);
  assert.deepEqual(d[9], [99, 99]);
  assert.equal(C.downsample(many, 500).length, 100);
});

test("gap between two prices", () => {
  close(C.gapPct(100, 101), 1);
  assert.equal(C.gapPct(0, 1), null);
});

const base = { attemptsPerHour: 30, feeLamports: 5000, usefulPerHour: 60, balanceSol: 1, runway: 277, hasPrice: true };

test("verdict: GO when fees are normal, rate is useful and SOL lasts", () => {
  const v = C.verdict(base);
  assert.equal(v.level, "go");
  assert.match(v.headline, /^GO/);
});

test("verdict: CAUTION for high fees, too-fast rate, short runway or missing price", () => {
  assert.equal(C.verdict({ ...base, feeLamports: 20000 }).level, "caution");
  assert.equal(C.verdict({ ...base, attemptsPerHour: 200 }).level, "caution");
  assert.equal(C.verdict({ ...base, runway: 3 }).level, "caution");
  assert.equal(C.verdict({ ...base, hasPrice: false }).level, "caution");
});

test("verdict: STOP when nothing runs or the SOL runs out inside a day", () => {
  assert.equal(C.verdict({ ...base, attemptsPerHour: 0 }).level, "stop");
  assert.equal(C.verdict({ ...base, runway: 0.4 }).level, "stop");
});

test("verdict: the worst level wins and every reason is listed", () => {
  const v = C.verdict({ ...base, feeLamports: 20000, attemptsPerHour: 200, runway: 0.4 });
  assert.equal(v.level, "stop");
  assert.equal(v.reasons.length, 3);
});

test("verdict with no wallet still works", () => {
  const v = C.verdict({ ...base, balanceSol: null, runway: null });
  assert.equal(v.level, "go");
});

test("number formatting", () => {
  assert.equal(C.solText(0.000005), "0.000005 SOL");
  assert.equal(C.solText(0.0036), "0.0036 SOL");
  assert.equal(C.money(0.2, "£"), "£0.20");
  assert.equal(C.money(12.3456, "£"), "£12.35");
  assert.equal(C.money(0.000278, "£"), "£0.000278");
  assert.equal(C.money(NaN, "£"), "n/a");
  assert.equal(C.sig(0, 3), "0");
});
