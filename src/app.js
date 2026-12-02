// Page wiring for the $SUMO mining cost checker. Reads only; never signs or sends anything.
(function () {
  "use strict";
  const C = window.SumoCost, S = window.SumoChain, G = window.SumoGecko;
  const CFG = window.SUMO_CHECKER;
  const $ = (id) => document.getElementById(id);
  const params = new URLSearchParams(location.search);

  // ---- tiny cache (localStorage) so a refresh does not hammer the public APIs ----
  const cache = {
    get(k) { try { return JSON.parse(localStorage.getItem("sumo-cc:" + k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem("sumo-cc:" + k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } },
  };

  const state = { chain: null, fees: null, price: null, history: null, days: 7, wallet: null, onchainUsd: null };
  const rpc = S.makeRpc(CFG.rpc);
  const gecko = G.makeClient({ key: CFG.coingeckoKey, keyType: CFG.coingeckoKeyType, cache });

  function el(tag, attrs, text) {
    const e = document.createElement(tag);
    for (const k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  }
  function stat(label, value, sub) {
    const d = el("div");
    d.appendChild(el("dt", null, label));
    const dd = el("dd", null, value);
    if (sub) dd.appendChild(el("small", null, sub));
    d.appendChild(dd);
    return d;
  }
  function setMsg(id, text, kind) {
    const m = $(id);
    m.textContent = text || "";
    m.className = "msg" + (kind ? " " + kind : "");
  }
  const fmtInt = (n) => Number(n).toLocaleString("en-GB");
  const timeOf = (ms) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  function ago(unixSeconds) {
    if (!unixSeconds) return "unknown";
    const s = Math.max(0, Math.round(Date.now() / 1000 - unixSeconds));
    if (s < 90) return s + " seconds ago";
    if (s < 5400) return Math.round(s / 60) + " minutes ago";
    if (s < 172800) return Math.round(s / 3600) + " hours ago";
    return Math.round(s / 86400) + " days ago";
  }

  // ---- theme ----
  function applyTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    const b = $("theme");
    b.textContent = "Theme: " + t;
    b.setAttribute("aria-pressed", String(t === "dark"));
    try { localStorage.setItem("sumo-cc:theme", t); } catch (e) { /* ignore */ }
  }
  (function initTheme() {
    let t = params.get("theme");
    if (t !== "dark" && t !== "light") { try { t = localStorage.getItem("sumo-cc:theme"); } catch (e) { t = null; } }
    if (t !== "dark" && t !== "light") t = window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    applyTheme(t);
    $("theme").addEventListener("click", () => applyTheme(document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark"));
  })();

  // ---- the cost readout (section 2) ----
  function currentRate() {
    const v = Number($("rate").value);
    return Number.isFinite(v) && v >= 0 ? v : 0;
  }
  function render() {
    const feeInfo = C.attemptFee(state.fees ? state.fees.fees : []);
    const useful = state.chain ? C.usefulAttemptsPerHour(Number(state.chain.config.targetBlockTime)) : null;
    const rate = currentRate();
    const price = state.price ? { gbp: state.price.gbp, usd: state.price.usd } : null;
    const cost = C.costForRate(rate, feeInfo.lamports, price);
    const balanceSol = state.wallet ? C.lamportsToSol(state.wallet.lamports) : null;
    const runway = balanceSol != null ? C.runwayDays(balanceSol, cost.perDay.sol) : null;

    $("rate-hint").textContent = useful
      ? "The network targets one block every " + Number(state.chain.config.targetBlockTime) + " seconds, so about " + Math.floor(useful) + " attempts per hour is the most that can be useful."
      : "Loading the network's block time…";

    // verdict
    const v = C.verdict({ attemptsPerHour: rate, feeLamports: feeInfo.lamports, usefulPerHour: useful,
      balanceSol, runway, hasPrice: !!price });
    const box = $("verdict");
    box.setAttribute("data-level", v.level);
    box.querySelector(".icon").textContent = { go: "\u2714", caution: "\u25B2", stop: "\u2716" }[v.level];
    $("verdict-head").textContent = v.headline;
    const ul = $("verdict-reasons");
    ul.textContent = "";
    v.reasons.forEach((r) => ul.appendChild(el("li", null, r)));

    // table
    const body = $("cost-body");
    body.textContent = "";
    const rows = [["One attempt", cost.perAttempt], ["One hour", cost.perHour], ["One day (24 hours)", cost.perDay]];
    for (const [name, c] of rows) {
      const tr = el("tr");
      tr.appendChild(el("th", { scope: "row" }, name));
      tr.appendChild(el("td", null, C.solText(c.sol)));
      tr.appendChild(el("td", null, C.money(c.gbp, "\u00A3")));
      tr.appendChild(el("td", null, C.money(c.usd, "$")));
      body.appendChild(tr);
    }

    // plain readout
    const parts = [];
    parts.push("At " + fmtInt(rate) + " attempt" + (rate === 1 ? "" : "s") + " an hour you would send " + fmtInt(cost.attemptsPerDay) +
      " a day. Each one costs about " + C.solText(cost.perAttempt.sol) +
      (price ? " (" + C.money(cost.perAttempt.gbp, "\u00A3") + " or " + C.money(cost.perAttempt.usd, "$") + ")" : "") +
      (feeInfo.source === "recent" ? ", based on the median fee of the latest " + state.fees.fees.length + " submissions." : ", the standard 5,000 lamport fee, because recent fees could not be loaded."));
    parts.push("That is " + C.solText(cost.perDay.sol) + " a day" +
      (price ? " (" + C.money(cost.perDay.gbp, "\u00A3") + " or " + C.money(cost.perDay.usd, "$") + " if the SOL were real)" : "") + ".");
    if (state.chain) {
      const reward = S.sumoFromRaw(state.chain.config.nextReward);
      const fps = C.feePerSumo(feeInfo.lamports, reward);
      if (fps != null) parts.push("An accepted attempt currently mints " + fmtInt(reward) + " test SUMO, so the fee works out to " + C.solText(fps) + " per test SUMO.");
    }
    if (runway != null) parts.push("The " + C.solText(balanceSol) + " in the checked wallet would last about " + (runway >= 100 ? "100+" : runway.toFixed(1)) + " days at this rate.");
    parts.push("Test SUMO has no monetary value, so \u201Cworth it\u201D here means: cheap enough to run for fun on test SOL you get free.");
    $("readout").textContent = parts.join(" ");
  }

  // ---- section 3: network fees ----
  function renderNetwork() {
    const g = $("net-grid");
    g.textContent = "";
    if (!state.chain) return;
    const cfg = state.chain.config, f = state.fees;
    const feeInfo = C.attemptFee(f ? f.fees : []);
    const price = state.price;
    const feeSol = C.lamportsToSol(feeInfo.lamports);
    g.appendChild(stat("Typical fee per attempt", fmtInt(feeInfo.lamports) + " lamports",
      C.solText(feeSol) + (price ? " = " + C.money(feeSol * price.gbp, "\u00A3") + " / " + C.money(feeSol * price.usd, "$") : "")));
    if (f && f.fees.length) {
      g.appendChild(stat("Fee range, latest " + f.fees.length, fmtInt(Math.min.apply(null, f.fees)) + " to " + fmtInt(Math.max.apply(null, f.fees)) + " lamports"));
      const fs = C.failedShare(f.statuses);
      if (fs != null) g.appendChild(stat("Failed submissions", Math.round(fs * 100) + "%", "of the latest " + f.statuses.length + " (a failed one still pays the fee)"));
      const cu = C.median(f.cus);
      if (cu != null) g.appendChild(stat("Compute used (median)", fmtInt(Math.round(cu)) + " units"));
    }
    if (f && f.priorityMedian != null) g.appendChild(stat("Priority fee demand", f.priorityMedian > 0 ? fmtInt(f.priorityMedian) + " micro-lamports per unit" : "None right now", "Extra fee people pay to jump the queue"));
    g.appendChild(stat("Blocks mined so far", fmtInt(cfg.blocksMined), "Last block " + ago(Number(cfg.lastSolveTs))));
    g.appendChild(stat("Reward per block now", fmtInt(S.sumoFromRaw(cfg.nextReward)) + " test SUMO"));
    g.appendChild(stat("Target block time", Number(cfg.targetBlockTime) + " seconds"));
    g.appendChild(stat("Difficulty", cfg.difficultyBits.toFixed(1) + " bits", "Higher means more guesses per block"));
  }

  // ---- section 4: price + chart ----
  function chartSvg(points) {
    const W = 720, H = 230, L = 16, R = 16, T = 30, B = 44;
    const pts = C.downsample(points, 160);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
    const y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    const sx = (x) => L + ((x - x0) / (x1 - x0 || 1)) * (W - L - R);
    const sy = (y) => T + (1 - (y - y0) / (y1 - y0 || 1)) * (H - T - B);
    const d = pts.map((p, i) => (i ? "L" : "M") + sx(p[0]).toFixed(1) + " " + sy(p[1]).toFixed(1)).join(" ");
    const st = C.priceStats(points);
    const mk = (p, up) => {
      const x = sx(p[0]), y = sy(p[1]);
      const tri = up ? `${x - 7},${y - 3} ${x + 7},${y - 3} ${x},${y - 13}` : `${x - 7},${y + 3} ${x + 7},${y + 3} ${x},${y + 13}`;
      // Label sits beside the marker, on whichever side has room.
      const left = x > W / 2;
      const tx = left ? x - 14 : x + 14, ty = up ? y - 4 : y + 12;
      return `<polygon class="mk" points="${tri}"></polygon><text x="${tx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="${left ? "end" : "start"}">${up ? "High" : "Low"} \u00A3${p[1].toFixed(2)}</text>`;
    };
    const last = pts[pts.length - 1];
    return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" focusable="false" aria-hidden="true">` +
      `<line class="axis" x1="${L}" y1="${H - B}" x2="${W - R}" y2="${H - B}"></line>` +
      `<path class="line" d="${d}"></path>` +
      mk(st.max, true) + mk(st.min, false) +
      `<circle class="mk" cx="${sx(last[0]).toFixed(1)}" cy="${sy(last[1]).toFixed(1)}" r="5"></circle>` +
      `<text x="${L}" y="${H - 10}">${new Date(x0).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</text>` +
      `<text x="${W - R}" y="${H - 10}" text-anchor="end">Now \u00A3${last[1].toFixed(2)}</text></svg>`;
  }
  function renderPrice() {
    const g = $("price-grid");
    g.textContent = "";
    const p = state.price;
    if (p) {
      const arrow = (x) => (x > 0 ? "\u25B2 up " : x < 0 ? "\u25BC down " : "no change ") + Math.abs(x).toFixed(2) + "%";
      g.appendChild(stat("1 SOL in GBP", C.money(p.gbp, "\u00A3"), arrow(p.gbpChange24h) + " in 24 hours"));
      g.appendChild(stat("1 SOL in USD", C.money(p.usd, "$"), arrow(p.usdChange24h) + " in 24 hours"));
      if (state.onchainUsd) {
        const gap = C.gapPct(p.usd, state.onchainUsd.usd);
        g.appendChild(stat("Onchain (DEX) SOL price", C.money(state.onchainUsd.usd, "$"),
          gap == null ? "" : "Cross-check: " + (Math.abs(gap) < 1 ? "within 1% of the market price" : Math.abs(gap).toFixed(1) + "% " + (gap > 0 ? "above" : "below") + " the market price")));
      }
    }
    const h = state.history;
    const chart = $("chart"), cap = $("chart-summary"), body = $("hist-body");
    body.textContent = "";
    if (!h) { chart.textContent = ""; cap.textContent = ""; return; }
    chart.innerHTML = chartSvg(h.points); // built only from numbers we computed
    const st = C.priceStats(h.points);
    const dayLabel = state.days === 1 ? "24 hours" : state.days + " days";
    cap.textContent = "SOL in GBP over the last " + dayLabel + ": " + (st.changePct >= 0 ? "\u25B2 up " : "\u25BC down ") + Math.abs(st.changePct).toFixed(1) +
      "%. Low \u00A3" + st.min[1].toFixed(2) + ", high \u00A3" + st.max[1].toFixed(2) + " (a " + st.rangePct.toFixed(1) + "% swing). This is why the GBP cost of the same fee moves a little from day to day.";
    chart.setAttribute("aria-label", cap.textContent);
    C.downsample(h.points, Math.min(10, h.points.length)).forEach((pt) => {
      const tr = el("tr");
      tr.appendChild(el("td", null, new Date(pt[0]).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })));
      tr.appendChild(el("td", null, "\u00A3" + pt[1].toFixed(2)));
      body.appendChild(tr);
    });
  }

  // ---- loaders ----
  async function loadPrice() {
    try {
      state.price = await gecko.solPrice();
      setMsg("price-msg", "Price updated " + timeOf(state.price.updatedAt || state.price.fetchedAt) + (state.price.fromCache ? " (saved copy, under a minute old)" : "") + ". Data by CoinGecko API.", "ok");
    } catch (e) {
      if (e.stale) {
        const s = e.stale.v.solana;
        state.price = { gbp: s.gbp, usd: s.usd, gbpChange24h: s.gbp_24h_change, usdChange24h: s.usd_24h_change, fetchedAt: e.stale.t };
        setMsg("price-msg", e.message + " Showing the last known price from " + timeOf(e.stale.t) + ".", "err");
      } else {
        state.price = null;
        setMsg("price-msg", e.message + " GBP and USD figures are unavailable until it loads.", "err");
      }
    }
    try { state.onchainUsd = await gecko.solOnchainUsd(); } catch (e) { state.onchainUsd = null; }
    render(); renderNetwork(); renderPrice();
    loadHistory();
  }
  async function loadHistory() {
    try { state.history = await gecko.solHistory("gbp", state.days); }
    catch (e) { state.history = null; $("chart-summary").textContent = e.message + " The price history chart is unavailable."; }
    renderPrice();
  }
  async function loadChain() {
    try {
      state.chain = await S.loadChain(rpc, CFG);
      setMsg("net-msg", "Loading recent fees…");
      render(); renderNetwork();
      state.fees = await S.loadNetworkFees(rpc, CFG, 15, cache);
      const partial = state.fees.read < state.fees.sampled;
      setMsg("net-msg", "Fees read from " + state.fees.read + " of the latest " + state.fees.sampled + " submissions to the program" +
        (partial ? " (the public devnet RPC rate-limited the rest)" : "") + ". Public devnet RPC.", partial ? "" : "ok");
    } catch (e) {
      setMsg("net-msg", e.message + " Using the standard 5,000 lamport fee until it loads.", "err");
    }
    render(); renderNetwork();
  }

  // ---- wallet ----
  function showWallet(w) {
    state.wallet = w;
    $("wallet-out").hidden = false;
    $("wallet-title").textContent = "Wallet " + S.shortAddr(w.owner);
    const g = $("wallet-grid");
    g.textContent = "";
    g.appendChild(stat("Test SOL (devnet)", C.solText(C.lamportsToSol(w.lamports)), "Pays the fees. Free from the devnet faucet."));
    g.appendChild(stat("Test $SUMO balance", fmtInt(S.sumoFromRaw(w.sumoRaw)) + " SUMO", w.hasTokenAccount ? "No monetary value" : "No SUMO token account yet: this wallet has not mined"));
    g.appendChild(stat("Blocks found, recent", fmtInt(w.blocksFound), "Among the latest " + w.submissionsChecked + " transactions on its SUMO account"));
    g.appendChild(stat("SUMO from those blocks", fmtInt(S.sumoFromRaw(w.rewardRaw)) + " SUMO"));
    g.appendChild(stat("Fees it paid for those", C.solText(C.lamportsToSol(w.feesPaidLamports)),
      state.price && w.feesPaidLamports ? C.money(C.lamportsToSol(w.feesPaidLamports) * state.price.gbp, "\u00A3") + " if real" : ""));
    g.appendChild(stat("Last block found", w.lastFoundTime ? ago(w.lastFoundTime) : "none in the recent window"));
    $("wallet-note").textContent = "Only the most recent transactions are read, so older blocks are not counted. Blocks paid out to this wallet by someone else's miner are included." +
      (w.submissionsUnread ? " " + w.submissionsUnread + " transaction(s) could not be read (rate limit), so the counts may be a little low." : "");
    render();
  }
  async function checkWallet(addr, label) {
    const a = S.parseAddress(addr);
    if (!a) { setMsg("wallet-msg", "That does not look like a Solana address. It should be 32 to 44 letters and numbers.", "err"); return; }
    setMsg("wallet-msg", "Reading " + (label || S.shortAddr(a)) + " from devnet…");
    try {
      showWallet(await S.loadWallet(rpc, CFG, a, 20, cache));
      setMsg("wallet-msg", "Loaded " + (label || S.shortAddr(a)) + " from devnet.", "ok");
    } catch (e) { setMsg("wallet-msg", e.message, "err"); }
  }
  function walletProvider(kind) {
    if (kind === "phantom") return window.phantom && window.phantom.solana && window.phantom.solana.isPhantom ? window.phantom.solana : (window.solana && window.solana.isPhantom ? window.solana : null);
    return window.solflare && window.solflare.isSolflare ? window.solflare : null;
  }
  async function connect(kind) {
    const name = kind === "phantom" ? "Phantom" : "Solflare";
    const p = walletProvider(kind);
    if (!p) { setMsg("wallet-msg", name + " was not found in this browser. Install it, or paste an address instead.", "err"); return; }
    try {
      const r = await p.connect(); // shares the public address only; we never ask it to sign
      const pk = (r && r.publicKey ? r.publicKey : p.publicKey).toString();
      $("wallet").value = pk;
      await checkWallet(pk, name + " wallet " + S.shortAddr(pk));
      setMsg("wallet-msg", "Loaded your " + name + " wallet from devnet. Make sure " + name + " is set to Devnet if you plan to mine.", "ok");
    } catch (e) { setMsg("wallet-msg", name + " did not connect: " + (e && e.message ? e.message : "cancelled") + ".", "err"); }
  }

  // ---- events ----
  $("wallet-form").addEventListener("submit", (e) => { e.preventDefault(); checkWallet($("wallet").value); });
  $("connect-phantom").addEventListener("click", () => connect("phantom"));
  $("connect-solflare").addEventListener("click", () => connect("solflare"));
  $("use-latest").addEventListener("click", async () => {
    if (!state.chain) { setMsg("wallet-msg", "Still loading the network. Try again in a moment.", "err"); return; }
    const a = state.chain.config.lastMiner;
    await checkWallet(a, "the latest miner " + S.shortAddr(a));
  });
  const rate = $("rate"), slider = $("rate-slider");
  rate.addEventListener("input", () => { slider.value = Math.min(Number(rate.value) || 0, Number(slider.max)); render(); });
  slider.addEventListener("input", () => { rate.value = slider.value; render(); });
  document.querySelectorAll("[data-days]").forEach((b) => b.addEventListener("click", () => {
    state.days = Number(b.getAttribute("data-days"));
    document.querySelectorAll("[data-days]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    loadHistory();
  }));

  // ---- start ----
  (function init() {
    const r = Number(params.get("rate"));
    if (params.has("rate") && Number.isFinite(r) && r >= 0) { rate.value = r; slider.value = Math.min(r, Number(slider.max)); }
    const d = Number(params.get("days"));
    if ([1, 7, 30].includes(d)) {
      state.days = d;
      document.querySelectorAll("[data-days]").forEach((x) => x.setAttribute("aria-pressed", String(Number(x.getAttribute("data-days")) === d)));
    }
    $("foot-build").textContent = "Reads program " + S.shortAddr(CFG.programId) + " on " + CFG.network + (gecko.usingKey ? " \u00B7 CoinGecko key in use" : " \u00B7 CoinGecko key-free endpoints");
    render();
    const w = params.get("wallet");
    Promise.all([loadChain(), loadPrice()]).then(async () => {
      if (w) { $("wallet").value = w; await checkWallet(w); }
      else if (params.get("demo") === "latest" && state.chain) {
        const a = state.chain.config.lastMiner;
        await checkWallet(a, "the latest miner " + S.shortAddr(a));
      }
      document.documentElement.setAttribute("data-ready", "1");
    });
  })();
})();
