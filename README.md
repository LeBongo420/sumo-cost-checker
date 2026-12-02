# $SUMO Mining Cost Checker

A small static web page that answers one plain question: **what does it cost to mine test $SUMO, and is it worth running today?**

It reads the Sumo Frog proof-of-work program on **Solana devnet**, takes live network fees, and converts them to **GBP and USD using the CoinGecko API**. You paste a devnet wallet address (or connect Phantom or Solflare) and pick how many attempts per hour you would run. It shows your test balance and mined stats, the cost per attempt, per hour and per day, and a clear GO / CAUTION / STOP readout.

Built for the **Long Tail** hackathon (CoinGecko API x Superteam, 1 to 15 Dec 2026), **Consumer Apps** track.

**Live demo:** <https://lebongo420.github.io/sumo-cost-checker/>  
**Source:** <https://github.com/LeBongo420/sumo-cost-checker>

> **Devnet only. Test $SUMO has no monetary value.** Devnet SOL is free from the faucet, so nobody pays anything real. The GBP and USD figures show what the same fees *would* cost if the SOL were real, at today's price. Nothing here is advice, an offer, or a financial promotion. Nothing on this page can sign or send a transaction.

Data by [CoinGecko API](https://www.coingecko.com/en/api).

![Light theme](screenshots/01-light-desktop.png)

## What's new since 1 Dec (all of it)

This is a **new, separate project, started on 2 Dec 2026**. Every file in this repo was written during the hackathon window (1 to 15 Dec). The repo has no history before it.

The Sumo Frog program, the Windows miner and the project website are **existing work from before 1 Dec** and live in a different repository ([LeBongo420/sumofrog](https://github.com/LeBongo420/sumofrog)). This repo does **not** change them, copy their code, or deploy anything. It only reads the already-deployed devnet program.

Everything new:

- **Cost checker page** (`index.html`, `styles.css`, `src/app.js`): one static page, no build step, no server, no libraries.
- **Cost maths** (`src/cost.js`): cost per attempt, per hour and per day in SOL, GBP and USD; fee per test SUMO; how many days a wallet's SOL lasts; the useful attempts-per-hour limit from the network's block time; the GO / CAUTION / STOP verdict; price statistics for the chart.
- **Devnet reader** (`src/solana.js`): a tiny JSON-RPC client written from scratch (base58, retry on rate limits, devnet-only guard), a decoder for the program's config account, a decoder for the program's block-found event, a wallet loader (SOL, test SUMO, recent blocks found, fees paid), and a recent-fees sampler.
- **CoinGecko client** (`src/coingecko.js`): live SOL price in GBP and USD, SOL price history, and an onchain (DEX) price cross-check, with caching, a "last known price" fallback and optional key support.
- **Wallet input**: paste an address, connect Phantom or Solflare (public address only), or press "Try the latest miner".
- **Price chart**: a hand-drawn SVG line chart for 1, 7 or 30 days, with High and Low labelled in words, a written summary and a data table.
- **Accessible design**: strong contrast in light and dark themes, a theme switch, and status shown with words and shapes, never colour alone (the author is colour blind).
- **Tests** (`tests/`): 51 tests covering the cost maths, the decoders, the RPC client, the CoinGecko client and repo hygiene.
- **Scripts** (`scripts/`): a localhost-only static server, a `.env` to `config.local.js` generator, and a headless-Chrome screenshot script.
- **Docs**: this README and `DEMO_SCRIPT.md` (a 3 minute demo script).

## How CoinGecko API is used

CoinGecko data is the core of the page. It turns the SOL fee into money, shows how that money value has moved, and checks itself against a second price. It uses the **public, key-free endpoints by default**, so the page works with no key at all.

| Endpoint | What it gives | Where it shows |
| --- | --- | --- |
| `GET /api/v3/simple/price?ids=solana&vs_currencies=gbp,usd&include_24hr_change=true` | Live SOL price in GBP and USD, plus the 24 hour change | Section 2 cost table and readout, section 3 fee cards, section 4 price cards |
| `GET /api/v3/coins/solana/market_chart?vs_currency=gbp&days=1\|7\|30` | SOL price history in GBP | Section 4 chart, the written summary, and the data table |
| `GET /api/v3/onchain/simple/networks/solana/token_price/<wrapped SOL>` | Onchain (DEX) SOL price in USD | Section 4 "Onchain SOL price" card, a cross-check against the market price |

How it affects the answer: the verdict, the cost table and the plain-English readout all use the live price. If CoinGecko cannot be reached, the page says so, shows the **last known price** with its time if it has one, and downgrades the verdict to CAUTION. It never invents a price.

Good-neighbour behaviour: responses are cached in the browser for 30 to 300 seconds, so refreshing does not hammer the free endpoints. The key (if any) is never put in a URL or in the cache.

**Optional key.** If the key-free endpoints are rate-limited for you, add a free CoinGecko Demo or Analyst key (see Setup). The page then sends it in the `x-cg-demo-api-key` or `x-cg-pro-api-key` header. A key is never needed to run the project, and **no key is in this repo**.

Attribution: "Data by CoinGecko API" is shown in the page header of section 4, the footer, and here, linking to <https://www.coingecko.com/en/api>.

## How Solana is used

Everything is read from **Solana devnet** with plain JSON-RPC (`https://api.devnet.solana.com` by default). The code refuses any RPC URL that looks like mainnet.

- **The Sumo Frog program** (`6h1PqXArg2Ap1CJdR1hXXWhqSrzkeboqi5cx1y44NvTW`) is a proof-of-work token program. The page reads its **config account** with `getAccountInfo` and decodes it by hand: block count, target block time, difficulty, current reward, last miner and last block time.
- **Real fees from real transactions.** `getSignaturesForAddress` on the config account lists the latest submissions, and `getTransaction` gives the fee actually paid, the compute used, and whether it failed. The median of those is "the cost of one attempt". `getRecentPrioritizationFees` shows whether anyone is paying extra to jump the queue.
- **Wallet data.** `getBalance` gives test SOL. `getTokenAccountsByOwner` (filtered by the SUMO mint) gives the test SUMO balance. The wallet's SUMO account history is read, and the program's **block-found event** (an Anchor event in the transaction logs) is decoded to count the blocks the wallet found and the fees it paid for them.
- **Wallet connect.** Phantom or Solflare can be connected to fill in the address. The page only reads the public address from the wallet. It never asks the wallet to sign anything, and the code contains no signing or sending calls (a test checks this).
- **Block time drives advice.** The network targets one block per challenge, so about `3600 / target block time` attempts per hour are useful. Above that, the page warns that extra attempts are likely to arrive late.

A "guess #" is a number the miner tries on your own PC; guesses are free. An **attempt** in this page means one winning solution sent to the network, which is the only thing that pays a fee.

## How the cost and the readout are worked out

- Cost of one attempt = the **median fee** of the latest submissions to the program (falls back to the standard 5,000 lamports, shown clearly, if fees cannot be loaded).
- Per hour = per attempt x attempts per hour. Per day = per hour x 24. 1 SOL = 1,000,000,000 lamports.
- GBP and USD = SOL cost x CoinGecko's live SOL price.
- Days of runway = the wallet's test SOL / SOL cost per day.
- Fee per test SUMO = fee / SUMO minted by one accepted block.
- Verdict rules:
  - **STOP**: attempts per hour is 0, or the wallet's SOL would run out in under 1 day.
  - **CAUTION**: fees are more than 3x the normal 5,000 lamports; or the rate is above the useful rate; or the wallet's SOL lasts under 7 days; or the CoinGecko price could not be loaded.
  - **GO**: none of the above.
  - Each level has its own word, symbol (check, triangle, cross) and border style, so it reads without colour.

## Setup

You need [Node.js](https://nodejs.org) 18 or newer (22 or newer for the screenshot script) and a browser. There is nothing to install: no packages.

1. Get the code and open a terminal in the folder.
2. Run the tests: `npm test` (all 51 should pass).
3. Or just open the [live demo](https://lebongo420.github.io/sumo-cost-checker/). To run it on your own computer instead: `node scripts/serve.mjs` then open <http://127.0.0.1:8099/index.html>. The local server only listens on your own computer.
   - You can also open `index.html` directly in a browser. Phantom and Solflare connect best when the page is served as above.
4. Paste a devnet wallet address and press **Check wallet**, or press **Try the latest miner**.
5. Optional: use your own CoinGecko key or RPC.
   1. Copy `.env.example` to `.env` and fill in `COINGECKO_API_KEY` (leave it blank to stay key-free).
   2. Run `node scripts/make-config.mjs`. It writes `config.local.js`, which is gitignored.
   3. Reload the page. The footer says whether a key is in use. The key itself is never printed.
6. Optional: retake the screenshots with `node scripts/screenshots.mjs` (needs Google Chrome).

URL options for demos: `?wallet=<address>`, `?demo=latest`, `?rate=30`, `?days=1|7|30`, `?theme=light|dark`.

### .env.example

```
COINGECKO_API_KEY=            # optional, leave blank for key-free
COINGECKO_KEY_TYPE=demo       # "demo" or "pro"
SOLANA_DEVNET_RPC=https://api.devnet.solana.com
```

See [`.env.example`](.env.example). Never commit `.env` or `config.local.js`; both are in `.gitignore`.

## Tests

`npm test` runs 51 tests with Node's built-in test runner (no dependencies). They cover:

- the cost maths (conversion, rate scaling, zero and negative rates, missing price, runway, fee per SUMO, price statistics, verdict levels and their order, number formatting);
- the on-chain decoders (base58, the config account, halving and supply cap, the block-found event and its tag, event lookup in logs);
- the RPC client (retry on rate limits, give up cleanly, mainnet refusal, read-only methods only, transaction cache);
- the wallet loader against a fake RPC;
- the CoinGecko client (key-free by default, key headers, key never cached, stale fallback, bad data rejected);
- repo hygiene (no IP addresses, no keys, `.env` ignored, devnet only, required notices and credit present, no signing calls).

## Screenshots

| Light | Dark |
| --- | --- |
| ![Light](screenshots/01-light-desktop.png) | ![Dark](screenshots/02-dark-desktop.png) |

| CAUTION at 200 attempts an hour (mobile) | SOL price history, 30 days |
| --- | --- |
| ![Mobile caution](screenshots/03-caution-too-fast-mobile.png) | ![Price history](screenshots/04-price-history.png) |

Screenshots show real devnet and CoinGecko data from the day they were taken, with wallet addresses shortened.

## Limits

- Only a wallet's most recent transactions are read, so older blocks are not counted. The page says so.
- The public devnet RPC rate-limits. The page retries, caches confirmed transactions, and says when it could read only some of them.
- Test SUMO has no price, so there is no GBP value for the SUMO itself, only for the fees.
- Devnet can be reset by Solana at any time.

## Files

```
index.html  styles.css          the page
src/cost.js                     cost maths (pure, tested)
src/solana.js                   devnet reader and decoders (tested)
src/coingecko.js                CoinGecko API client (tested)
src/app.js                      page wiring
src/config.js                   public defaults (no keys)
scripts/                        local server, config generator, screenshots
tests/                          51 tests
DEMO_SCRIPT.md                  3 minute demo script
```
