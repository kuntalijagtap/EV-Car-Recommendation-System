"use client";

import { useRef, useState } from "react";
import { useStore } from "@/lib/store";
import { fINR } from "@/lib/format";
import type { MonteCarloWorkerMessage } from "@/lib/worker-protocol";
import { backtestWorker, CancelledError } from "@/lib/worker-client";
import type { BacktestResult, OptimizationObjective } from "@/lib/worker-protocol";

type Result = { terminal: number[]; drawdowns: number[]; ruinProbability: number };
let sequence = 0;

export default function RobustnessTab() {
  const active = useStore((state) => state.active());
  const [simulations, setSimulations] = useState(1000);
  const [ruinPct, setRuinPct] = useState(50);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const trades = active?.lastResult?.trades ?? [];
  const paramSpecs = useStore((state) => state.paramSpecs);
  const [walkParam, setWalkParam] = useState("");
  const [folds, setFolds] = useState(3);
  const [walkObjective, setWalkObjective] = useState<OptimizationObjective>("net_pnl");
  const [walkProgress, setWalkProgress] = useState("");
  const [walkRows, setWalkRows] = useState<{ fold: number; inSample: string; outSample: string; parameter: string; trades: number; pnl: number; drawdown: number }[]>([]);
  const [walkError, setWalkError] = useState("");
  const run = () => {
    if (!trades.length) return;
    workerRef.current?.terminate();
    const worker = new Worker("/workers/monte-carlo.worker.js");
    workerRef.current = worker;
    const id = ++sequence;
    const returns = Float64Array.from(trades.slice(0, 2000), (trade) => trade.net_pnl);
    setError(null); setResult(null); setProgress({ done: 0, total: simulations });
    worker.onmessage = (event: MessageEvent<MonteCarloWorkerMessage>) => {
      const message = event.data;
      if (message.id !== id) return;
      if (message.type === "MONTE_CARLO_PROGRESS") setProgress({ done: message.completed, total: message.total });
      else if (message.type === "MONTE_CARLO_RESULT") {
        setResult({ terminal: [...message.terminal], drawdowns: [...message.drawdowns], ruinProbability: message.ruinCount / message.terminal.length * 100 });
        setProgress(null); worker.terminate(); workerRef.current = null;
      } else if (message.type === "MONTE_CARLO_ERROR") {
        setError(message.message); setProgress(null); worker.terminate(); workerRef.current = null;
      } else {
        setProgress(null); worker.terminate(); workerRef.current = null;
      }
    };
    worker.onerror = (event) => { setError(event.message || "Monte Carlo worker failed"); setProgress(null); worker.terminate(); workerRef.current = null; };
    worker.postMessage({ type: "RUN_MONTE_CARLO", id, returns, capital: active?.runConfig.capital ?? 1_000_000, simulations: Math.min(5000, Math.max(100, simulations)), ruinPct }, [returns.buffer]);
  };
  const cancel = () => { workerRef.current?.terminate(); workerRef.current = null; setProgress(null); };
  const percentile = (values: number[], p: number) => values.length ? [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor((values.length - 1) * p))] : 0;
  const runWalkForward = async () => {
    const state = useStore.getState();
    let slice = state.dataSlice;
    if (!slice || !state.active() || !state.paramSpecs.length) slice = await state.loadData();
    const strategy = useStore.getState().active();
    if (!strategy || !slice) { setWalkError("Load candle data before running walk-forward."); return; }
    const aiApprovalError = await useStore.getState().verifyAiApproval(strategy);
    if (aiApprovalError) { setWalkError(aiApprovalError); return; }
    const spec = useStore.getState().paramSpecs.find((item) => item.key === walkParam) ?? useStore.getState().paramSpecs.find((item) => item.min != null && item.max != null);
    if (!spec || spec.min == null || spec.max == null || spec.min === spec.max) { setWalkError("Choose a numeric strategy parameter with a min and max range."); return; }
    const points = 8;
    const vals = Array.from({ length: points }, (_, index) => {
      const v = spec.min! + (spec.max! - spec.min!) * index / (points - 1);
      return spec.type === "int" ? Math.round(v) : Number(v.toFixed(6));
    }).filter((value, index, array) => array.indexOf(value) === index);
    const base = slice.buffers;
    const count = base.ts.length;
    if (count < (folds + 1) * 30) { setWalkError("This data range is too short for the selected number of folds."); return; }
    setWalkError(""); setWalkRows([]);
    const block = Math.floor(count * 0.5 / folds);
    const rows: typeof walkRows = [];
    try {
      for (let fold = 0; fold < folds; fold++) {
        const testStart = Math.floor(count * 0.5) + fold * block;
        const testEnd = fold === folds - 1 ? count : Math.min(count, testStart + block);
        const cut = (start: number, end: number) => ({ ts: base.ts.slice(start, end), open: base.open.slice(start, end), high: base.high.slice(start, end), low: base.low.slice(start, end), close: base.close.slice(start, end), volume: base.volume.slice(start, end) });
        setWalkProgress(`Fold ${fold + 1}/${folds}: optimizing in-sample bars…`);
        const config = { ...strategy.runConfig, interval: slice.interval, charges: strategy.runConfig.chargesEnabled === false ? [] : strategy.runConfig.charges };
        const optimized = await backtestWorker.optimize(strategy.code, strategy.paramOverrides, config, cut(0, testStart), [{ key: spec.key, values: vals }], walkObjective);
        const best = optimized.rows[0];
        if (!best) throw new Error(`Fold ${fold + 1} produced no optimizer result`);
        setWalkProgress(`Fold ${fold + 1}/${folds}: evaluating unseen bars…`);
        const result: BacktestResult = await backtestWorker.run(strategy.code, { ...strategy.paramOverrides, ...best.params }, config, cut(testStart, testEnd));
        rows.push({ fold: fold + 1, inSample: `${new Date(base.ts[0] * 1000).toLocaleDateString()} – ${new Date(base.ts[testStart - 1] * 1000).toLocaleDateString()}`, outSample: `${new Date(base.ts[testStart] * 1000).toLocaleDateString()} – ${new Date(base.ts[testEnd - 1] * 1000).toLocaleDateString()}`, parameter: `${spec.label}: ${String(best.params[spec.key])}`, trades: result.metrics.total_trades, pnl: result.metrics.net_pnl, drawdown: result.metrics.max_dd_pct });
        setWalkRows([...rows]);
      }
    } catch (cause) {
      if (!(cause instanceof CancelledError)) setWalkError(cause instanceof Error ? cause.message : String(cause));
    } finally { setWalkProgress(""); }
  };
  return <div className="h-full overflow-auto p-4 text-xs">
    <h2 className="text-sm font-semibold">Trade-order Monte Carlo</h2>
    <p className="mb-3 mt-1 max-w-3xl text-dim">Randomly reshuffles the saved trade outcomes to show how trade order can change drawdowns. It does not create new market data or predict future returns.</p>
    <div className="mb-3 flex flex-wrap items-end gap-3">
      <label className="text-dim">Simulations<input aria-label="Simulation count" type="number" min="100" max="5000" step="100" value={simulations} onChange={(event) => setSimulations(Math.min(5000, Math.max(100, Number(event.target.value))))} className="mt-1 block w-28 border border-line bg-panel px-2 py-1.5 text-ink" /></label>
      <label className="text-dim">Ruin threshold (% of starting capital)<input aria-label="Ruin threshold" type="number" min="1" max="99" value={ruinPct} onChange={(event) => setRuinPct(Math.min(99, Math.max(1, Number(event.target.value))))} className="mt-1 block w-40 border border-line bg-panel px-2 py-1.5 text-ink" /></label>
      {!progress ? <button onClick={run} disabled={!trades.length} className="h-8 bg-accent px-3 font-medium text-canvas disabled:opacity-50">Run simulations</button> : <button onClick={cancel} className="h-8 border border-down px-3 text-down">Cancel</button>}
      {progress && <span className="num text-dim">{progress.done} / {progress.total}</span>}
    </div>
    {trades.length > 2000 && <p className="mb-3 text-amber">Using the first 2,000 saved trades to keep the simulation responsive.</p>}
    {!trades.length && <p className="rounded border border-dashed border-line p-4 text-dim">Run this strategy first; Monte Carlo uses its saved closed trades.</p>}
    {error && <p className="mb-3 text-down">{error}</p>}
    {result && <div className="grid max-w-4xl grid-cols-2 gap-2 md:grid-cols-4">{[
      ["Ending equity · 5th percentile", fINR(percentile(result.terminal, 0.05))], ["Ending equity · median", fINR(percentile(result.terminal, 0.5))], ["Ending equity · 95th percentile", fINR(percentile(result.terminal, 0.95))], ["Chance of threshold breach", `${result.ruinProbability.toFixed(1)}%`], ["Max drawdown · median", `${percentile(result.drawdowns, 0.5).toFixed(1)}%`], ["Max drawdown · 95th percentile", `${percentile(result.drawdowns, 0.95).toFixed(1)}%`],
    ].map(([label, value]) => <div key={label} className="rounded border border-line bg-panel p-3"><div className="num text-sm">{value}</div><div className="mt-1 text-dim">{label}</div></div>)}</div>}
    {result && <p className="mt-3 text-[10px] text-dim">Trade results are shuffled without replacement; fees are already included in saved net P&amp;L. Ruin means ending equity falls below your chosen threshold.</p>}
    <div className="my-5 border-t border-line pt-4">
      <h3 className="text-sm font-semibold">Walk-forward validation</h3>
      <p className="mb-3 mt-1 max-w-3xl text-dim">Each fold tunes one parameter using earlier bars only, then tests the chosen setting on the next unseen window. Results are out-of-sample simulations, not forecasts.</p>
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <label className="text-dim">Parameter<select aria-label="Walk-forward parameter" value={walkParam} onChange={(event) => setWalkParam(event.target.value)} className="mt-1 block border border-line bg-panel px-2 py-1.5 text-ink"><option value="">Choose numeric parameter</option>{paramSpecs.filter((spec) => spec.min != null && spec.max != null).map((spec) => <option key={spec.key} value={spec.key}>{spec.label}</option>)}</select></label>
        <label className="text-dim">Folds<select aria-label="Walk-forward folds" value={folds} onChange={(event) => setFolds(Number(event.target.value))} className="mt-1 block border border-line bg-panel px-2 py-1.5 text-ink"><option value={2}>2</option><option value={3}>3</option><option value={4}>4</option></select></label>
        <label className="text-dim">Tune for<select aria-label="Walk-forward objective" value={walkObjective} onChange={(event) => setWalkObjective(event.target.value as OptimizationObjective)} className="mt-1 block border border-line bg-panel px-2 py-1.5 text-ink"><option value="net_pnl">Net P&amp;L</option><option value="sharpe">Sharpe</option><option value="calmar">Calmar</option><option value="profit_factor">Profit factor</option></select></label>
        {!walkProgress ? <button onClick={() => void runWalkForward()} className="h-8 bg-accent px-3 font-medium text-canvas">Run walk-forward</button> : <button onClick={() => backtestWorker.cancel()} className="h-8 border border-down px-3 text-down">Cancel</button>}
        {walkProgress && <span className="text-dim">{walkProgress}</span>}
      </div>
      {walkError && <p className="mb-2 text-down">{walkError}</p>}
      {walkRows.length > 0 && <div className="overflow-auto"><table className="w-full text-left"><thead className="text-dim"><tr>{["Fold", "In-sample", "Unseen test window", "Chosen setting", "Trades", "Out-of-sample P&L", "Drawdown"].map((label) => <th key={label} className="p-2">{label}</th>)}</tr></thead><tbody>{walkRows.map((row) => <tr key={row.fold} className="border-t border-line"><td className="p-2">{row.fold}</td><td className="p-2">{row.inSample}</td><td className="p-2">{row.outSample}</td><td className="p-2">{row.parameter}</td><td className="p-2">{row.trades}</td><td className="num p-2">{fINR(row.pnl)}</td><td className="num p-2">{row.drawdown.toFixed(2)}%</td></tr>)}</tbody></table></div>}
    </div>
  </div>;
}
