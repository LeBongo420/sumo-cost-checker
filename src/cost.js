// Pure cost maths for the $SUMO mining cost checker. No network, no DOM, so it is easy to test.
// Everything here is DEVNET. Test $SUMO and devnet SOL have no monetary value; the GBP and USD
// figures show what the same fees WOULD cost if the SOL were real, at CoinGecko's live price.
(function (root) {
  "use strict";

  const LAMPORTS_PER_SOL = 1_000_000_000;
  const BASE_FEE_LAMPORTS = 5000; // one signature on Solana
  const HOURS_PER_DAY = 24;
  const SECONDS_PER_HOUR = 3600;

  function lamportsToSol(lamports) {
    return Number(lamports) / LAMPORTS_PER_SOL;
  }

  function median(values) {
    const v = values.filter((x) => Number.isFinite(x)).slice().sort((a, b) => a - b);
    if (!v.length) return null;
    const mid = Math.floor(v.length / 2);
    return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
  }

  // Cost of ONE attempt (one submitted solution transaction), from recent fees paid on the program.
  // Falls back to the standard 5,000 lamport fee when no recent data is available.
  function attemptFee(recentFeesLamports) {
    const m = median(recentFeesLamports || []);
    if (m === null) return { lamports: BASE_FEE_LAMPORTS, source: "default" };
    return { lamports: m, source: "recent" };
  }

  // Share (0..1) of recent submissions that failed on chain (for example a stale challenge).
  function failedShare(statuses) {
    if (!statuses || !statuses.length) return null;
    const failed = statuses.filter((s) => s === false).length;
    return failed / statuses.length;
  }

  // Convert a SOL amount using CoinGecko prices: { gbp, usd }.
  function convert(sol, price) {
    return {
      sol,
      gbp: price && Number.isFinite(price.gbp) ? sol * price.gbp : null,
      usd: price && Number.isFinite(price.usd) ? sol * price.usd : null,
    };
  }

  // The network only accepts one block per challenge, so the useful number of attempts per hour
  // is about 3600 / target block time. More than that mostly lands on an old challenge.
  function usefulAttemptsPerHour(targetBlockTimeSeconds) {
    if (!Number.isFinite(targetBlockTimeSeconds) || targetBlockTimeSeconds <= 0) return null;
    return SECONDS_PER_HOUR / targetBlockTimeSeconds;
  }

  // Cost for a chosen rate of attempts per hour.
  function costForRate(attemptsPerHour, feeLamports, price) {
    const rate = Number(attemptsPerHour);
    if (!Number.isFinite(rate) || rate < 0) throw new RangeError("attempts per hour must be 0 or more");
    const perAttemptSol = lamportsToSol(feeLamports);
    const perHourSol = perAttemptSol * rate;
    const perDaySol = perHourSol * HOURS_PER_DAY;
    return {
      attemptsPerHour: rate,
      attemptsPerDay: rate * HOURS_PER_DAY,
      perAttempt: convert(perAttemptSol, price),
      perHour: convert(perHourSol, price),
      perDay: convert(perDaySol, price),
    };
  }

  // How many days a SOL balance lasts at a given daily cost. null when the cost is zero.
  function runwayDays(balanceSol, perDaySol) {
    if (!Number.isFinite(balanceSol) || !Number.isFinite(perDaySol)) return null;
    if (perDaySol <= 0) return null;
    return balanceSol / perDaySol;
  }

  // Fee (in SOL) per 1 test SUMO, if the attempt is accepted. rewardSumo is in whole SUMO.
  function feePerSumo(feeLamports, rewardSumo) {
    if (!Number.isFinite(rewardSumo) || rewardSumo <= 0) return null;
    return lamportsToSol(feeLamports) / rewardSumo;
  }

  // Price history helpers. points = [[timeMs, price], ...]
  function priceStats(points) {
    const p = (points || []).filter((x) => Array.isArray(x) && Number.isFinite(x[1]));
    if (p.length < 2) return null;
    let min = p[0], max = p[0];
    for (const x of p) {
      if (x[1] < min[1]) min = x;
      if (x[1] > max[1]) max = x;
    }
    const first = p[0], last = p[p.length - 1];
    return {
      first, last, min, max,
      changePct: ((last[1] - first[1]) / first[1]) * 100,
      rangePct: ((max[1] - min[1]) / min[1]) * 100,
      count: p.length,
    };
  }

  // Keep at most `n` points, evenly spaced, always keeping the first and last.
  function downsample(points, n) {
    const p = points || [];
    if (p.length <= n || n < 2) return p.slice();
    const out = [];
    for (let i = 0; i < n; i++) out.push(p[Math.round((i * (p.length - 1)) / (n - 1))]);
    return out;
  }

  // Compare two prices; returns the gap in percent (positive when b is above a).
  function gapPct(a, b) {
    if (!Number.isFinite(a) || !Number.isFinite(b) || a === 0) return null;
    return ((b - a) / a) * 100;
  }

  // Plain verdict. Level is also shown as words and a shape (never colour alone).
  //   go      = fine to run today
  //   caution = run, but watch one thing
  //   stop    = not today
  // Thresholds (documented in the README):
  //   fees more than 3x the base fee            -> caution
  //   chosen rate above the useful rate         -> caution
  //   wallet SOL lasts under 7 days             -> caution; under 1 day -> stop
  //   no price available                        -> caution (cannot convert to GBP/USD)
  //   rate is 0                                 -> stop (nothing is running)
  function verdict(input) {
    const reasons = [];
    let level = "go";
    const bump = (to) => {
      const order = { go: 0, caution: 1, stop: 2 };
      if (order[to] > order[level]) level = to;
    };
    const { attemptsPerHour, feeLamports, usefulPerHour, balanceSol, runway, hasPrice } = input;

    if (!Number.isFinite(attemptsPerHour) || attemptsPerHour <= 0) {
      bump("stop");
      reasons.push("Attempts per hour is 0, so nothing would run.");
    }
    if (Number.isFinite(feeLamports) && feeLamports > 3 * BASE_FEE_LAMPORTS) {
      bump("caution");
      reasons.push("Fees are more than 3 times the normal 5,000 lamports, so it costs more than usual today.");
    }
    if (Number.isFinite(usefulPerHour) && Number.isFinite(attemptsPerHour) && attemptsPerHour > usefulPerHour) {
      bump("caution");
      reasons.push(
        "Your rate is above about " + Math.floor(usefulPerHour) +
        " attempts per hour. The network only takes one block per challenge, so extra attempts are likely to be too late."
      );
    }
    if (Number.isFinite(balanceSol) && Number.isFinite(runway)) {
      if (runway < 1) {
        bump("stop");
        reasons.push("The test SOL in this wallet would run out in under a day at this rate. Get more from the devnet faucet first.");
      } else if (runway < 7) {
        bump("caution");
        reasons.push("The test SOL in this wallet lasts about " + runway.toFixed(1) + " days at this rate.");
      }
    }
    if (!hasPrice) {
      bump("caution");
      reasons.push("The CoinGecko price could not be loaded, so GBP and USD figures are missing.");
    }
    if (level === "go" && !reasons.length) reasons.push("Fees are normal and your rate is within what the network can use.");

    const headline = {
      go: "GO: worth running today",
      caution: "CAUTION: worth running, with one thing to watch",
      stop: "STOP: not worth running today as set",
    }[level];
    return { level, headline, reasons };
  }

  // ---- formatting ----
  function trimZeros(text) {
    return text.indexOf(".") >= 0 ? text.replace(/0+$/, "").replace(/\.$/, "") : text;
  }
  function sig(value, digits) {
    if (!Number.isFinite(value)) return "n/a";
    if (value === 0) return "0";
    const d = digits || 3;
    const mag = Math.floor(Math.log10(Math.abs(value)));
    const dp = Math.max(0, d - 1 - mag);
    return trimZeros(value.toFixed(Math.min(dp, 12)));
  }
  function money(value, symbol) {
    if (!Number.isFinite(value)) return "n/a";
    if (value >= 0.1) return symbol + value.toFixed(2);
    return symbol + sig(value, 3);
  }
  function solText(value) {
    if (!Number.isFinite(value)) return "n/a";
    return sig(value, 4) + " SOL";
  }

  const api = {
    LAMPORTS_PER_SOL, BASE_FEE_LAMPORTS,
    lamportsToSol, median, attemptFee, failedShare, convert, usefulAttemptsPerHour,
    costForRate, runwayDays, feePerSumo, priceStats, downsample, gapPct, verdict,
    sig, money, solText,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.SumoCost = api;
})(typeof self !== "undefined" ? self : this);
