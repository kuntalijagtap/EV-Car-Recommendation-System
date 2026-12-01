# QuantDeck

Professional strategy backtesting that runs **entirely in the browser**. Python
strategies (backtesting.py-style API) execute inside a Web Worker via Pyodide
on real Yahoo Finance history, with first-class Indian charges
and taxes. Next.js server routes proxy data and AI APIs without exposing keys.

The workspace includes a searchable gallery of ready-to-edit strategy templates,
a cancellable parameter optimizer (up to 500 grid combinations), and trailing,
break-even, and partial-exit controls in the Python strategy API. Optimizer
results are historical simulations and can overfit; they are not a promise of
returns.

The standalone Options workspace supports multi-leg templates, Black–Scholes
prices and Greeks, manual or modelled premiums, payoff scenarios, and editable
index lot sizes. Options calculations are separate from equity backtests and do
not use live option-chain quotes. The Options backtest subtab runs a cancellable,
worker-based historical simulation using modelled premiums from index candles.

The Data tab uses Yahoo Finance for historical candles and latest bars. No API
key is required for the current Yahoo chart proxy. Yahoo intraday history is
limited by interval, so longer tests should use daily bars. The app does not
fall back to another provider and does not accept CSV data files.
Tax & P&L provides an editable financial-year estimate
from saved trades. Overview exports a standalone HTML tearsheet, and the
strategy list can copy a link containing strategy code and settings. Robustness
offers a cancellable Monte Carlo trade-order reshuffle and expanding-window
walk-forward check. These are historical analyses, not forecasts.

The Strategy Assistant is optional and uses a Groq key configured in the
server-side `.env.local` file. The Groq key is never sent to the browser. The app
does not accept CSV files or send raw candles to AI. Strategy source and compact
result summaries are included only when selected. AI strategy code is paired
with a structured rule specification and checked by a separate Python AST
verifier in Pyodide. The assistant displays missing rules, indicator or
parameter mismatches, and unsafe Python; failed code cannot be approved. A user
must review and approve the proposal before it replaces the selected strategy,
and edits made later must be reverified before that AI strategy can run. For local setup, copy `.env.example`
to `.env.local`, add `GROQ_API_KEY`, then restart Next.js. Yahoo market data
does not require a key in this setup.

## Run

```bash
npm install
npm run dev        # http://localhost:3000
```

First load downloads the Pyodide runtime (+numpy/pandas, ~12 MB) from CDN once;
it stays warm for all subsequent runs.

Full setup, test and troubleshooting guide: [docs/running.md](docs/running.md).
How to write strategies: [docs/strategy-format.md](docs/strategy-format.md)
(also rendered in-app under the Docs tab).

## Tests

```bash
python3 scripts/test-engine.py        # engine unit tests (plain CPython)
python scripts/test-verification.py  # AI strategy static verification tests
npx tsc scripts/test-options.ts lib/options.ts --target ES2020 --module commonjs --strict --skipLibCheck --outDir .options-test
node .options-test/scripts/test-options.js
npm run build && npm run start -- -p 3177
node scripts/acceptance.mjs           # browser acceptance test (needs Chrome)
```

The engine test suite covers: no-lookahead, next-open execution, intrabar SL/TP
worst-case (SL first), HTF resample lag-correctness, Zerodha charges math
against hand-computed examples, metrics fixtures, sizing/margin rules, intraday
square-off, trailing and break-even stops, partial exits, and AST param
extraction. It also runs every gallery strategy on daily index-like data with
zero volume. Browser acceptance runs each template on real NIFTY 50 daily data.

## Architecture

```
Main thread   UI (Next.js 15, Tailwind, Monaco, lightweight-charts)
              Zustand store ←→ Dexie (IndexedDB cache) ↔ MongoDB (signed-in account data)
                 │ typed postMessage (lib/worker-protocol.ts)
Web worker    public/workers/backtest.worker.js
              Pyodide + numpy/pandas + public/py/engine.py + verification.py
Server        app/api/data/yahoo/route.ts — Yahoo Finance proxy + normalization
```

- Candle data moves to the worker as `Float64Array` buffers, never JSON.
- `engine.py` runs identically under CPython and Pyodide; all backtest
  semantics (fills at next open, intrabar SL/TP, charges per leg, metrics)
  live there.
- Strategy `params` are AST-extracted without executing user code; the params
  panel passes overrides at run time.
- Cancellation: chunked execution (4000 bars/chunk) yields to the worker event
  loop; `setInterruptBuffer` is used when cross-origin isolation is available.

## Key files

| Path | What |
| --- | --- |
| `public/py/engine.py` | Backtest engine: BaseStrategy, indicators, broker, charges, metrics |
| `public/py/verification.py` | Non-executing AST checks for AI strategy syntax, rules, indicators, risk controls, and unsafe operations |
| `scripts/test-verification.py` | Focused CPython tests for the AI strategy verifier |
| `scripts/test-engine.py` | CPython engine test suite |
| `public/workers/backtest.worker.js` | Pyodide worker (kept out of the bundler on purpose) |
| `lib/worker-protocol.ts` | Typed message protocol (keep in sync with the worker) |
| `lib/store.ts` | App state: strategies, runs, data, console |
| `lib/charges-presets.ts` | Indian charge profiles (delivery/intraday/futures/options) |
| `components/charts/` | lightweight-charts: candles+markers, equity, drawdown |
