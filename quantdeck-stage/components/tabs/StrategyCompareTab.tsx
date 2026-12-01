"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { storage, type RunHistoryRecord, type StrategyRecord } from "@/lib/db";
import { fINR } from "@/lib/format";

const COLORS = ["#d9a441", "#60a5fa", "#4ade80", "#f472b6"];
type StrategyRuns = { strategy: StrategyRecord; runs: RunHistoryRecord[] };
type ComparisonRun = {
  id: string;
  strategyId: string;
  strategyName: string;
  symbol: string;
  interval: string;
  ranAt: number;
  metrics: RunHistoryRecord["metrics"];
  equity: number[] | null;
};

export default function StrategyCompareTab() {
  const [strategies, setStrategies] = useState<StrategyRecord[]>([]);
  const [runs, setRuns] = useState<RunHistoryRecord[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [runChoice, setRunChoice] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [strategyRows, runRows] = await Promise.all([storage.listStrategies(), storage.listRunHistory()]);
      const historyByStrategy = new Map<string, RunHistoryRecord[]>();
      for (const run of runRows) historyByStrategy.set(run.strategyId, [...(historyByStrategy.get(run.strategyId) ?? []), run]);
      const choices = Object.fromEntries([...historyByStrategy].map(([id, items]) => [id, items[0].id]));
      const available = strategyRows.filter((strategy) => (historyByStrategy.get(strategy.id)?.length ?? 0) > 0 || strategy.lastResult !== null);
      setStrategies(strategyRows);
      setRuns(runRows);
      setRunChoice(choices);
      setSelected((current) => {
        const stillAvailable = current.filter((id) => available.some((strategy) => strategy.id === id)).slice(0, 4);
        return stillAvailable.length ? stillAvailable : available.slice(0, 2).map((strategy) => strategy.id);
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const groups = useMemo<StrategyRuns[]>(() => strategies.map((strategy) => ({
    strategy,
    runs: runs.filter((run) => run.strategyId === strategy.id).sort((a, b) => b.ranAt - a.ranAt),
  })), [runs, strategies]);

  const chosen = useMemo(() => selected.map((id): ComparisonRun | undefined => {
    const group = groups.find((item) => item.strategy.id === id);
    if (!group) return undefined;
    const run = group.runs.find((item) => item.id === runChoice[id]) ?? group.runs[0];
    if (run) return { ...run, equity: run.equity };
    const saved = group.strategy.lastResult;
    if (!saved) return undefined;
    return {
      id: `saved-${group.strategy.id}`,
      strategyId: group.strategy.id,
      strategyName: group.strategy.name,
      symbol: saved.symbol,
      interval: saved.interval,
      ranAt: saved.ranAt,
      metrics: saved.metrics,
      equity: null,
    };
  }).filter((run): run is ComparisonRun => run !== undefined), [groups, runChoice, selected]);

  const curves = useMemo(() => {
    const data = chosen.flatMap((run, colorIndex) => run.equity?.length
      ? [{ run, colorIndex, values: run.equity.map((value) => (value / (run.equity?.[0] || 1) - 1) * 100) }]
      : []);
    const all = data.flatMap((item) => item.values);
    const low = Math.min(0, ...all), high = Math.max(0, ...all), span = Math.max(0.01, high - low);
    return {
      low,
      high,
      span,
      data: data.map((item) => ({
        ...item,
        points: item.values.map((value, i) => `${(i / Math.max(1, item.values.length - 1)) * 1000},${260 - ((value - low) / span) * 240}`).join(" "),
      })),
    };
  }, [chosen]);
  const toggle = (strategyId: string, checked: boolean) => {
    setSelected((current) => checked
      ? current.length < 4 ? [...current, strategyId] : current
      : current.filter((id) => id !== strategyId));
  };
  const zeroY = 260 - ((0 - curves.low) / curves.span) * 240;
  const metrics: [string, (run: ComparisonRun) => string][] = [
    ["Net P&L", (run) => fINR(run.metrics.net_pnl)],
    ["Return", (run) => `${run.metrics.net_pnl_pct.toFixed(2)}%`],
    ["Sharpe", (run) => run.metrics.sharpe.toFixed(2)],
    ["Max drawdown", (run) => `${run.metrics.max_dd_pct.toFixed(2)}%`],
    ["Trades", (run) => String(run.metrics.total_trades)],
    ["Win rate", (run) => `${run.metrics.win_rate.toFixed(1)}%`],
    ["Charges", (run) => fINR(run.metrics.total_charges)],
  ];

  return <div className="flex h-full flex-col overflow-auto p-4 text-xs">
    <div className="mb-3 flex items-center justify-between gap-3">
      <div><h2 className="text-sm font-semibold">Strategy comparison</h2><p className="mt-1 text-dim">Choose 2–4 strategies. Each needs a saved backtest result; select an earlier run when available.</p></div>
      <button onClick={() => void refresh()} className="shrink-0 border border-line px-3 py-1.5 text-dim hover:text-ink">Refresh runs</button>
    </div>
    <div className="grid min-h-0 grid-cols-1 gap-4 xl:grid-cols-[minmax(280px,0.8fr)_minmax(400px,1.2fr)]">
      <div className="max-h-[440px] overflow-auto rounded border border-line">
        {strategies.map((strategy) => {
          const group = groups.find((item) => item.strategy.id === strategy.id);
          const history = group?.runs ?? [];
          const latest = history[0];
          const saved = strategy.lastResult;
          const available = !!latest || !!saved;
          const checked = selected.includes(strategy.id);
          const metricsRow = latest?.metrics ?? saved?.metrics;
          const symbol = latest?.symbol ?? saved?.symbol;
          const interval = latest?.interval ?? saved?.interval;
          return <div key={strategy.id} className="flex items-center gap-2 border-b border-line px-3 py-2 hover:bg-panel2">
            <input type="checkbox" aria-label={`Compare ${strategy.name}`} checked={checked} disabled={!available || (!checked && selected.length >= 4)} onChange={(e) => toggle(strategy.id, e.target.checked)} />
            <span className="min-w-0 flex-1"><span className="block truncate font-medium">{strategy.name}</span>{metricsRow && symbol && interval
              ? <span className="text-[10px] text-dim">{symbol} · {interval} · {metricsRow.total_trades} trades · {fINR(metricsRow.net_pnl)}</span>
              : <span className="text-[10px] text-amber">Run this strategy once to enable comparison</span>}</span>
            {history.length > 1 && <select aria-label={`Choose saved run for ${strategy.name}`} value={runChoice[strategy.id] ?? latest.id} onChange={(e) => setRunChoice((current) => ({ ...current, [strategy.id]: e.target.value }))} className="max-w-36 border border-line bg-panel2 px-1.5 py-1 text-[10px] text-ink">{history.map((run) => <option key={run.id} value={run.id}>{new Date(run.ranAt).toLocaleString()} · {run.symbol}</option>)}</select>}
          </div>;
        })}
        {loading && <p className="p-4 text-dim">Loading strategies and saved runs…</p>}
        {error && <p className="p-4 text-down">Could not load comparison data: {error}</p>}
        {!loading && !error && !strategies.length && <p className="p-4 text-dim">Create strategies in the left rail first.</p>}
      </div>
      <div className="min-w-0">
        {chosen.length >= 2 ? <>
          {curves.data.length > 0 ? <>
            <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1">{curves.data.map(({ run, colorIndex }) => <span key={run.id} style={{ color: COLORS[colorIndex] }}>{run.strategyName} · {run.symbol}</span>)}</div>
            <svg viewBox="0 0 1000 280" preserveAspectRatio="none" className="h-56 w-full rounded border border-line bg-panel"><line x1="0" x2="1000" y1={zeroY} y2={zeroY} stroke="#64748b" strokeDasharray="5 5" />{curves.data.map(({ run, points, colorIndex }) => <polyline key={run.id} points={points} fill="none" stroke={COLORS[colorIndex]} strokeWidth="3" vectorEffect="non-scaling-stroke" />)}</svg>
            <p className="mt-1 text-[10px] text-dim">Equity curves are normalized to percentage return across each run’s bar sequence.</p>
          </> : <div className="rounded border border-dashed border-line p-4 text-center text-dim">These saved results have metrics but no stored equity curves. Run the strategies again to record curves.</div>}
          <div className="mt-3 overflow-auto"><table className="w-full text-left"><thead className="text-dim"><tr><th className="py-1">Metric</th>{chosen.map((run, index) => <th key={run.id} style={{ color: COLORS[index] }} className="py-1">{run.strategyName} · {run.symbol}</th>)}</tr></thead><tbody>{metrics.map(([label, format]) => <tr key={label} className="border-t border-line"><td className="py-1.5 text-dim">{label}</td>{chosen.map((run) => <td key={run.id} className="num py-1.5">{format(run)}</td>)}</tr>)}</tbody></table></div>
        </> : <div className="flex h-full min-h-48 items-center justify-center rounded border border-dashed border-line p-5 text-center text-dim">Select at least two strategies with saved results. Strategies without a saved run are listed but disabled until you run them.</div>}
      </div>
    </div>
  </div>;
}
