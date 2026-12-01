# Running QuantDeck

Everything you need to start, build, and test the project locally.

## Prerequisites

| Tool | Version | Needed for |
| --- | --- | --- |
| Node.js | 18.18+ (tested on 22) | the app itself |
| npm | comes with Node | dependencies |
| Python 3 + numpy + pandas | 3.10+ (tested on 3.12) | engine unit tests only — **not** needed to run the app |
| Google Chrome | any recent | browser acceptance test only |
| Internet access | — | Pyodide CDN (first load) + Yahoo Finance history |

The app itself needs **no Python installed** — strategies run on Pyodide
(Python compiled to WebAssembly) downloaded by the browser.

## 1. Install

```bash
cd backtester
npm install
```

## 2. Development server

```bash
npm run dev
```

Open <http://localhost:3000>. The first load shows the boot screen while the
browser downloads the Pyodide runtime + numpy/pandas (~12 MB, one time — it's
cached by the browser afterwards). When the **▶ RUN** button appears, the
Python runtime is warm.

Quick smoke test: keep the default EMA Crossover strategy, leave NIFTY 50 /
`1d` / 5Y selected, press **▶ RUN** (or `Ctrl/Cmd+Enter`). You should get a
populated Overview tab and ~30 trades.

## 3. Production build

```bash
npm run build
npm run start            # serves on :3000
npm run start -- -p 3177 # ...or any other port
```

## 4. Tests

### Engine unit tests (CPython — fast, no browser)

```bash
# needs: pip install numpy pandas  (or system packages)
python3 scripts/test-engine.py
```

Expected output ends with `75 passed, 0 failed`. Covers: no-lookahead,
execution model, intrabar SL/TP worst-case, HTF lag-correctness, Zerodha
charges math, metrics fixtures, sizing/margin, square-off, trailing and
break-even stops, partial exits and exposure accounting, AST param extraction, and all 12 built-in
template on daily index-like bars with zero volume.

### Browser acceptance test (drives real Chrome)

```bash
npm install --no-save playwright-core    # one time
npm run build && npm run start -- -p 3177 &
node scripts/acceptance.mjs              # defaults to http://localhost:3177
```

Expected output ends with `ACCEPTANCE: PASSED`. It boots Pyodide, runs the
default strategy on real NIFTY data twice (cold + warm), and checks metrics,
trades, itemized charges, all chart tabs, the template gallery, and that the
browser console is clean. It also runs all built-in templates on NIFTY 50 daily
data. The script looks for Chrome at `/usr/bin/google-chrome` — edit
`executablePath` in `scripts/acceptance.mjs` if yours lives elsewhere.

## 5. Where your work is stored

Strategies, param overrides, run configs, charges profiles, assistant chats and
saved run summaries sync to MongoDB for the signed-in account. IndexedDB remains
the local cache and stores market candles on this device. Copy `.env.example` to
`.env.local`, set `MONGODB_URI` and optionally `MONGODB_DB`, then restart the
server. The first account can migrate existing local strategies and chats;
later accounts use their own private records. Create an account from the
QuantDeck sign-in screen. Keep the MongoDB URI server-side and never use a
`NEXT_PUBLIC_` prefix. Consequences:

- Clearing site data wipes your strategies → use the **↓ export** button in the
  strategy list (left rail) to keep `.py` backups; re-import via **+ → Import .py**.
- Sign in on another browser/profile to sync account data; candle caches remain
  local and are fetched again on that device.
- Candle data is cached by symbol and interval; the **Clear cache and refetch**
  button fetches fresh history from Yahoo Finance.
- Yahoo Finance is the only market-data source. This setup needs no Yahoo API
  key. The proxy uses Yahoo's chart endpoint, which may rate-limit or change.
  Yahoo intraday history is limited: 1-minute data is clamped to 6 days,
  5-minute and 15-minute data to 59 days, and 1-hour data to 729 days. Use
  daily candles for longer backtests. QuantDeck does not accept CSV data files.
- The **Tax & P&L** tab uses saved trades. Its rates default to zero and should
  be entered by the user; it is an estimate, not a tax filing or tax advice.
- **Robustness** runs a cancellable Monte Carlo reshuffle and a walk-forward
  check that tunes only on earlier bars and evaluates later bars.
- Open **Strategy Assistant** with the lower-right button. Copy `.env.example`
  to `.env.local`, add your Groq key as `GROQ_API_KEY`, then restart
  `npm run dev`. The Next.js server reads the key and proxies assistant
  requests; the browser never receives it. Chat syncs to the signed-in MongoDB
  account. QuantDeck accepts no CSV data files and never sends raw
  candles to AI. Strategy source and aggregate run metrics are optional context.
  Follow provider quotas and terms. Generated code is parsed and screened before
  it replaces the selected strategy; it never starts a backtest by itself.

## 6. Troubleshooting

| Symptom | Fix |
| --- | --- |
| Boot screen stuck at "Loading Python runtime…" | Pyodide CDN (`cdn.jsdelivr.net`) unreachable — check network/proxy/adblock, then reload. |
| Strategy Assistant unavailable | Check `GROQ_API_KEY`, GroqCloud quota/model access; restart Next.js after editing `.env.local`. |
| `Symbol 'X' not found` | Check the Yahoo Finance ticker format (for example, NSE stocks use `.NS`). |
| Range clamped toast on intraday | Yahoo intraday history has a short lookback window. Use `1d` for older history. |
| Port already in use | `npm run dev -- -p 3001` (or kill the stale `next-server` process). |
| Worker crashed toast | The app restarts the Python worker automatically; if it loops, hard-reload (Ctrl+Shift+R). |
| Strategy errors | The Console tab shows the Python traceback; the offending line is highlighted red in the editor. |

## See also

- [docs/strategy-format.md](strategy-format.md) — how to write strategy code
- In-app **Docs** tab — same reference + copyable example strategies
