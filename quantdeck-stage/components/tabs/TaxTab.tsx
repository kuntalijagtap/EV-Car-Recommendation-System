"use client";

import { useMemo, useState } from "react";
import { useStore } from "@/lib/store";
import { fINR } from "@/lib/format";

type Rates = { intraday: number; stcg: number; ltcg: number; fno: number; exemption: number };
const DEFAULT_RATES: Rates = { intraday: 0, stcg: 0, ltcg: 0, fno: 0, exemption: 0 };
function istDate(seconds: number) { return new Date((seconds + 19800) * 1000); }
function istDayKey(seconds: number) { const date = istDate(seconds); return `${date.getUTCFullYear()}-${date.getUTCMonth()}-${date.getUTCDate()}`; }
function fyLabel(date: Date) { const y = date.getUTCMonth() >= 3 ? date.getUTCFullYear() : date.getUTCFullYear() - 1; return `FY ${y}-${String(y + 1).slice(-2)}`; }

export default function TaxTab() {
  const strategies = useStore((state) => state.strategies);
  const [strategyId, setStrategyId] = useState("");
  const [fno, setFno] = useState(false);
  const [rates, setRates] = useState<Rates>(() => {
    if (typeof window === "undefined") return DEFAULT_RATES;
    try { return { ...DEFAULT_RATES, ...JSON.parse(localStorage.getItem("qd-tax-rates") ?? "{}") as Partial<Rates> }; } catch { return DEFAULT_RATES; }
  });
  const rows = strategies.map((strategy) => ({ strategy, trades: strategy.lastResult?.trades ?? [] })).filter(({ trades }) => trades.length);
  const selected = rows.find(({ strategy }) => strategy.id === strategyId) ?? rows[0];
  const years = [...new Set((selected?.trades ?? []).map((trade) => fyLabel(istDate(trade.exit_ts))))].sort().reverse();
  const [fy, setFy] = useState("");
  const activeFy = years.includes(fy) ? fy : years[0] ?? "";
  const summaries = useMemo(() => {
    const buckets = { intraday: 0, stcg: 0, ltcg: 0, fno: 0 };
    for (const trade of selected?.trades ?? []) {
      if (fyLabel(istDate(trade.exit_ts)) !== activeFy) continue;
      if (fno) buckets.fno += trade.net_pnl;
      else if (istDayKey(trade.entry_ts) === istDayKey(trade.exit_ts)) buckets.intraday += trade.net_pnl;
      else if (trade.exit_ts - trade.entry_ts > 365 * 86400) buckets.ltcg += trade.net_pnl;
      else buckets.stcg += trade.net_pnl;
    }
    return buckets;
  }, [selected, activeFy, fno]);
  const estimatedTax = Math.max(0, summaries.intraday) * rates.intraday / 100 + Math.max(0, summaries.stcg) * rates.stcg / 100 + Math.max(0, summaries.fno) * rates.fno / 100 + Math.max(0, summaries.ltcg - rates.exemption) * rates.ltcg / 100;
  const updateRate = (key: keyof Rates, value: number) => {
    const next = { ...rates, [key]: Math.max(0, value) };
    setRates(next);
    localStorage.setItem("qd-tax-rates", JSON.stringify(next));
  };
  const items: [keyof Rates, string, number][] = [["intraday", "Intraday rate %", summaries.intraday], ["stcg", "STCG rate %", summaries.stcg], ["ltcg", "LTCG rate %", summaries.ltcg], ["fno", "F&O rate %", summaries.fno], ["exemption", "LTCG exemption ₹", 0]];
  return <div className="h-full overflow-auto p-4 text-xs">
    <h2 className="text-sm font-semibold">Financial year P&amp;L and tax estimate</h2>
    <p className="mb-3 mt-1 max-w-3xl text-dim">Uses saved backtest trades and IST dates. Enter the rates and exemption that apply to you; defaults are zero and no tax rules are assumed. This is an editable estimate, not tax advice.</p>
    <div className="mb-4 flex flex-wrap gap-2">
      <select aria-label="Strategy" value={selected?.strategy.id ?? ""} onChange={(event) => { setStrategyId(event.target.value); setFy(""); }} className="border border-line bg-panel px-2 py-1.5 text-ink">{rows.map(({ strategy }) => <option key={strategy.id} value={strategy.id}>{strategy.name}</option>)}</select>
      <select aria-label="Financial year" value={activeFy} onChange={(event) => setFy(event.target.value)} className="border border-line bg-panel px-2 py-1.5 text-ink">{years.map((year) => <option key={year}>{year}</option>)}</select>
      <label className="flex items-center gap-2 px-2 text-dim"><input type="checkbox" checked={fno} onChange={(event) => setFno(event.target.checked)} />Treat this run as F&amp;O business income</label>
    </div>
    {!selected && <div className="rounded border border-dashed border-line p-5 text-dim">Run a strategy once to create trades for this report.</div>}
    {selected && <>
      <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-4">{Object.entries(summaries).map(([key, value]) => <div key={key} className="rounded border border-line bg-panel p-3"><div className="num text-sm">{fINR(value)}</div><div className="mt-1 capitalize text-dim">{key === "fno" ? "F&O business" : key}</div></div>)}</div>
      <div className="max-w-3xl overflow-hidden rounded border border-line"><table className="w-full text-left"><thead className="bg-panel text-dim"><tr><th className="p-2">Category / setting</th><th className="p-2">Net P&amp;L</th><th className="p-2">Editable rate / exemption</th></tr></thead><tbody>{items.map(([key, label, pnl]) => <tr key={key} className="border-t border-line"><td className="p-2">{label}</td><td className="num p-2">{key === "exemption" ? "—" : fINR(pnl)}</td><td className="p-2"><input aria-label={label} type="number" min="0" step="0.1" value={rates[key]} onChange={(event) => updateRate(key, Number(event.target.value))} className="w-32 border border-line bg-bg px-2 py-1 text-ink" /> {key === "exemption" ? "₹" : "%"}</td></tr>)}<tr className="border-t border-line font-medium"><td className="p-2">Estimated tax on positive net category P&amp;L</td><td className="num p-2 text-amber">{fINR(estimatedTax)}</td><td /></tr></tbody></table></div>
      <p className="mt-2 text-[10px] text-dim">Classification is approximate: same IST day = intraday; equity holding over 365 days = LTCG, otherwise STCG. F&amp;O classification is a user choice for the entire run. Verify classification and tax treatment with a qualified tax professional.</p>
    </>}
  </div>;
}
