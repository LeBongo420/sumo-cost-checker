// Takes the README screenshots with headless Chrome (needs Node 22+ and google-chrome).
// The page is served on 127.0.0.1 only, and Chrome's debug port is also 127.0.0.1 only,
// so nothing is reachable from outside this computer. Run: node scripts/screenshots.mjs
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = 8099, DEBUG = 9333;
const chromeBin = process.env.CHROME || "google-chrome";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// `clip` picks the part of the page to keep: "top" = from the top to the end of the cost
// readout; "price" = just the SOL price and history card.
const shots = [
  { name: "01-light-desktop", w: 1100, mobile: false, clip: "top", q: "demo=latest&rate=30&theme=light" },
  { name: "02-dark-desktop", w: 1100, mobile: false, clip: "top", q: "demo=latest&rate=30&theme=dark" },
  { name: "03-caution-too-fast-mobile", w: 430, mobile: true, clip: "top", q: "demo=latest&rate=200&theme=light" },
  { name: "04-price-history", w: 1100, mobile: false, clip: "price", q: "demo=latest&theme=light&days=30" },
];

mkdirSync(join(root, "screenshots"), { recursive: true });
const server = spawn("node", [join(root, "scripts", "serve.mjs"), String(SITE)], { stdio: "ignore" });
const profile = mkdtempSync(join(tmpdir(), "sumo-shot-"));
const chrome = spawn(chromeBin, ["--headless=new", "--no-sandbox", "--disable-gpu", "--hide-scrollbars",
  "--remote-debugging-address=127.0.0.1", `--remote-debugging-port=${DEBUG}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore" });
const cleanup = () => { chrome.kill(); server.kill(); try { rmSync(profile, { recursive: true, force: true }); } catch {} };
process.on("exit", cleanup);

async function targetWs() {
  for (let i = 0; i < 60; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${DEBUG}/json`)).json();
      const page = list.find((t) => t.type === "page");
      if (page) return page.webSocketDebuggerUrl;
    } catch {}
    await sleep(500);
  }
  throw new Error("Chrome did not start");
}

function cdp(url) {
  const ws = new WebSocket(url);
  let id = 0; const pending = new Map();
  ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } };
  const opened = new Promise((r) => (ws.onopen = r));
  const send = (method, params = {}) => new Promise((res, rej) => {
    const i = ++id; pending.set(i, (d) => (d.error ? rej(new Error(d.error.message)) : res(d.result)));
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  return { opened, send, close: () => ws.close() };
}

try {
  await sleep(1500);
  const c = cdp(await targetWs());
  await c.opened;
  await c.send("Page.enable");
  const only = process.argv[2]; // optional: e.g. 03 to retake one shot
  for (const s of shots.filter((x) => !only || x.name.startsWith(only))) {
    await c.send("Emulation.setDeviceMetricsOverride", { width: s.w, height: 900, deviceScaleFactor: 1, mobile: s.mobile });
    await c.send("Page.navigate", { url: `http://127.0.0.1:${SITE}/index.html?${s.q}` });
    let ready = false;
    for (let i = 0; i < 240 && !ready; i++) {   // up to 2 minutes of real time (RPC rate limits need patience)
      await sleep(500);
      const r = await c.send("Runtime.evaluate", { expression: "document.documentElement.getAttribute('data-ready')" });
      ready = r.result.value === "1";
    }
    if (!ready) console.log("warning: page not fully loaded for " + s.name);
    await sleep(800);
    const rect = (await c.send("Runtime.evaluate", { returnByValue: true, expression:
      `(() => { const sec = (id) => document.getElementById(id).closest('section').getBoundingClientRect();
        const full = document.documentElement.scrollHeight;
        if (${JSON.stringify(s.clip)} === 'price') { const r = sec('h-price'); return { x: 0, y: r.top + scrollY - 12, w: innerWidth, h: r.height + 24, full }; }
        const r = sec('h-worth'); return { x: 0, y: 0, w: innerWidth, h: r.bottom + scrollY + 12, full }; })()` })).result.value;
    await c.send("Emulation.setDeviceMetricsOverride", { width: s.w, height: rect.full, deviceScaleFactor: 1, mobile: s.mobile });
    await sleep(300);
    const shot = await c.send("Page.captureScreenshot", { format: "png", clip: { x: rect.x, y: rect.y, width: rect.w, height: rect.h, scale: 1 } });
    writeFileSync(join(root, "screenshots", s.name + ".png"), Buffer.from(shot.data, "base64"));
    console.log("wrote screenshots/" + s.name + ".png (" + rect.w + "x" + Math.round(rect.h) + ")");
  }
  c.close();
} finally { cleanup(); }
