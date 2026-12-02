# Demo script (3 minutes)

Target: **3:00 or just under**. Record the browser window at about 1280 x 720, light theme first.

**Before you press record**

- Open the page at `http://127.0.0.1:8099/index.html` (start it with `node scripts/serve.mjs`).
- Have a devnet wallet address ready on the clipboard, or plan to press "Try the latest miner".
- Wait until sections 3 and 4 have finished loading (the fee cards and the chart are filled in).
- Close other tabs. Zoom to about 110% so text is easy to read.
- Never show a key, `.env` or `config.local.js` on screen.

---

## 0:00 to 0:20: The problem

**Say:** "$SUMO is a test token you mine on your own PC on Solana devnet. Each time your PC finds a winning solution, it sends it to the network and pays a tiny fee. People ask: what does that actually cost, and is it worth leaving running today? This page answers that in plain English, using live data from the CoinGecko API."

**Do:** Show the top of the page. Point at the two notices: "Devnet only" and "Test $SUMO has no monetary value".

## 0:20 to 0:50: Your wallet

**Say:** "I paste a devnet wallet address, or connect Phantom or Solflare. Connecting only shares the public address. This page never signs anything."

**Do:** Click into the address box, paste the address, press **Check wallet**. (Alternative: press **Try the latest miner**.) Point at the wallet cards as they fill in: test SOL, test SUMO balance, blocks found recently, SUMO from those blocks, fees paid.

**Say:** "That is read live from the Sumo Frog program on Solana devnet: the SOL that pays the fees, the test SUMO balance, and the blocks this wallet found."

## 0:50 to 1:40: Is it worth running today?

**Say:** "Here is the main question. I choose how many attempts per hour I would run."

**Do:** Scroll to section 2. Type 30 into **Attempts per hour**. Point at the GO verdict and the cost table.

**Say:** "One attempt costs about five thousand lamports, which is 0.000005 SOL. At 30 an hour that is 0.0036 SOL a day. CoinGecko's live SOL price turns that into pounds and dollars: about twenty pence a day, if the SOL were real. It is not real; this is devnet, so I pay nothing. The wallet's test SOL would last about a month at this rate."

**Do:** Read the plain-English paragraph under the table. Then drag the slider up to 200.

**Say:** "If I turn it up to 200 an hour, the page switches to CAUTION. The network only takes one block a minute, so about 60 attempts an hour is the most that can be useful. Extra attempts mostly arrive late and still pay the fee."

**Do:** Point at the CAUTION label, the triangle, and the dashed border.

**Say:** "The verdict has words, a symbol and a border style, so it does not depend on colour. I am colour blind, so that was a must."

## 1:40 to 2:20: Where the numbers come from

**Say:** "These come from real transactions, not a guess."

**Do:** Scroll to section 3. Point at "Typical fee per attempt", the fee range, "Failed submissions" and "Priority fee demand".

**Say:** "The fee is the median of the latest submissions to the program. It also shows how many recent submissions failed, because a failed one still pays the fee, whether anyone is paying extra to jump the queue, the block time, the difficulty and the reward."

## 2:20 to 2:50: CoinGecko data

**Say:** "CoinGecko API powers the money side."

**Do:** Scroll to section 4. Point at the GBP and USD price cards and the "Onchain SOL price" cross-check. Click **30 days**. Point at the chart's High and Low labels and read the summary line underneath.

**Say:** "Live SOL price in pounds and dollars, plus the 24 hour move. An onchain DEX price as a cross-check. And price history, so you can see why the same fee costs a little more or less in pounds from one week to the next. It all uses CoinGecko's public key-free endpoints, with caching, and a last-known-price fallback if the API is busy."

## 2:50 to 3:00: Close

**Say:** "It is a static page with no server and no keys, it only reads devnet, and the code is open with tests for the cost maths. Data by CoinGecko API. Test SUMO has no monetary value. Thanks for watching."

**Do:** Scroll to the footer so "Data by CoinGecko API" is on screen. Stop recording.

---

## If something goes wrong while recording

- **Fee cards say "rate-limited":** the public devnet RPC is busy. Wait 30 seconds and reload. Confirmed transactions are cached, so the second load is faster.
- **Price says "unavailable":** CoinGecko's key-free endpoint is rate-limited. Wait a minute and reload, or add a free key (see README, Setup, step 5).
- **Phantom does not connect:** just paste the address instead.
