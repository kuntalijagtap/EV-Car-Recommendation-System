"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CHARGES_PRESETS } from "@/lib/charges-presets";
import { getData, type DataSlice } from "@/lib/data-service";
import { resolveDateRange, useStore } from "@/lib/store";
import { runOptionsBacktestInWorker, type OptionsBacktestHandle } from "@/lib/options-backtest-client";
import type { OptionsBacktestConfig, OptionsBacktestResult } from "@/lib/worker-protocol";
import {
  blackScholes, initialPremium, legPnlAt, LOT_SIZE_PRESETS, OPTION_TEMPLATES,
  summarizePayoff, type OptionKind, type OptionLeg, type OptionSide, type PremiumMode,
} from "@/lib/options";

const uid = () => Math.random().toString(36).slice(2, 9);
const plusDays = (n: number) => { const d = new Date(); d.setDate(d.getDate() + Math.max(0, n)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const dateDays = (date: string) => Math.max(0, Math.ceil((new Date(`${date}T00:00:00`).getTime() - new Date(new Date().toDateString()).getTime()) / 86400000));
const fmt = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const INDEX_SYMBOLS: Record<string, string> = { NIFTY: "^NSEI", BANKNIFTY: "^NSEBANK", FINNIFTY: "NIFTY_FIN_SERVICE.NS", SENSEX: "^BSESN" };

function makeLeg(kind: OptionKind, side: OptionSide, strike: number, days: number, lotSize: number, lots = 1, mode: PremiumMode = "modelled"): OptionLeg {
  return { id: uid(), kind, side, strike, expiryDays: days, lotSize, lots, premium: 0, premiumMode: mode };
}

export default function OptionsTab() {
  const [view, setView] = useState<"builder" | "backtest">("builder");
  const [symbol, setSymbol] = useState("NIFTY");
  const [lotSize, setLotSize] = useState<number>(LOT_SIZE_PRESETS[0].lotSize);
  const [spot, setSpot] = useState(24000);
  const [iv, setIv] = useState(20);
  const [rate, setRate] = useState(6.5);
  const [targetDays, setTargetDays] = useState(15);
  const [defaultExpiry, setDefaultExpiry] = useState(30);
  const [legs, setLegs] = useState<OptionLeg[]>(() => [makeLeg("call", "buy", 24000, 30, 65), makeLeg("put", "buy", 24000, 30, 65)]);
  const [newKind, setNewKind] = useState<OptionKind>("call");
  const [newSide, setNewSide] = useState<OptionSide>("buy");
  const [newPremiumMode, setNewPremiumMode] = useState<PremiumMode>("modelled");
  const ivDecimal = Math.max(0.01, iv) / 100;
  const rateDecimal = rate / 100;
  const dteMax = Math.max(1, ...legs.map((item) => item.expiryDays));
  const summary = useMemo(() => summarizePayoff(legs, spot, ivDecimal, rateDecimal), [legs, spot, ivDecimal, rateDecimal]);
  const chart = useMemo(() => {
    const maxStrike = Math.max(spot, ...legs.map((item) => item.strike));
    const minStrike = Math.min(spot, ...legs.map((item) => item.strike));
    const xMin = Math.max(0, minStrike * 0.75);
    const xMax = maxStrike * 1.25;
    const points = Array.from({ length: 161 }, (_, i) => xMin + (xMax - xMin) * i / 160);
    const expiry = Math.max(...legs.map((item) => item.expiryDays), 0);
    const expiryValues = points.map((x) => legs.reduce((sum, leg) => sum + legPnlAt(leg, x, spot, expiry, ivDecimal, rateDecimal), 0));
    const targetValues = points.map((x) => legs.reduce((sum, leg) => sum + legPnlAt(leg, x, spot, targetDays, ivDecimal, rateDecimal), 0));
    const values = [...expiryValues, ...targetValues, 0];
    const yMin = Math.min(...values), yMax = Math.max(...values), yRange = Math.max(1, yMax - yMin);
    const map = (arr: number[]) => arr.map((y, i) => `${(i / 160) * 1000},${10 + (yMax - y) / yRange * 240}`).join(" ");
    return { points, expiry: map(expiryValues), target: map(targetValues), zero: 10 + yMax / yRange * 240, yMin, yMax };
  }, [legs, spot, targetDays, ivDecimal, rateDecimal]);

  const updateLeg = (id: string, patch: Partial<OptionLeg>) => setLegs((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  const addLeg = () => setLegs((current) => [...current, makeLeg(newKind, newSide, Math.round(spot / 100) * 100, defaultExpiry, lotSize, 1, newPremiumMode)]);
  const loadTemplate = (templateId: string) => {
    const template = OPTION_TEMPLATES.find((item) => item.id === templateId);
    if (!template) return;
    setLegs(template.build(spot, defaultExpiry, lotSize).map((item) => ({ ...item, id: uid() })));
    setTargetDays(Math.min(targetDays, defaultExpiry));
  };
  const setIndex = (value: string) => {
    const preset = LOT_SIZE_PRESETS.find((item) => item.symbol === value);
    if (!preset) return;
    setSymbol(value);
    setLotSize(preset.lotSize);
    setLegs((current) => current.map((item) => ({ ...item, lotSize: preset.lotSize })));
  };

  return <div className="h-full overflow-auto bg-bg p-3 text-[11px]">
    <div className="mb-3 flex items-center gap-1 border-b border-line pb-2" role="tablist" aria-label="Options workspace">
      {([["builder", "Strategy builder"], ["backtest", "Options backtest"]] as const).map(([id, label]) => <button key={id} onClick={() => setView(id)} role="tab" aria-selected={view === id} className={`rounded px-3 py-1.5 ${view === id ? "bg-panel2 text-accent" : "text-dim hover:text-ink"}`}>{label}</button>)}
    </div>
    {view === "backtest" ? <OptionsBacktestPanel legs={legs} referenceSpot={spot} iv={iv} rate={rate} symbol={symbol} setSymbol={setIndex} /> : <>
    <div className="mb-3 flex flex-wrap items-end gap-2 rounded-lg border border-line bg-panel p-3">
      <label className="grid gap-1 text-dim">Underlying<select value={symbol} onChange={(e) => setIndex(e.target.value)} className="h-7 border border-line bg-panel2 px-2 text-ink">{LOT_SIZE_PRESETS.map((item) => <option key={item.symbol} value={item.symbol}>{item.label} · {item.symbol}</option>)}</select></label>
      <label className="grid gap-1 text-dim">Spot<input type="number" min={0.01} value={spot} onChange={(e) => setSpot(Math.max(0.01, Number(e.target.value) || 0.01))} className="h-7 w-24 border border-line bg-panel2 px-2 text-right text-ink" /></label>
      <label className="grid gap-1 text-dim">Lot size · editable<input type="number" min={1} value={lotSize} onChange={(e) => { const value = Math.max(1, Number(e.target.value) || 1); setLotSize(value); setLegs((current) => current.map((item) => ({ ...item, lotSize: value }))); }} className="h-7 w-24 border border-line bg-panel2 px-2 text-right text-ink" /></label>
      <label className="grid gap-1 text-dim">IV %<input type="number" min={0.1} max={500} step={0.5} value={iv} onChange={(e) => setIv(Math.max(0.1, Number(e.target.value) || 0.1))} className="h-7 w-20 border border-line bg-panel2 px-2 text-right text-ink" /></label>
      <label className="grid gap-1 text-dim">Rate %<input type="number" min={0} max={100} step={0.1} value={rate} onChange={(e) => setRate(Math.max(0, Number(e.target.value) || 0))} className="h-7 w-20 border border-line bg-panel2 px-2 text-right text-ink" /></label>
      <label className="grid gap-1 text-dim">Default expiry (days)<input type="number" min={0} value={defaultExpiry} onChange={(e) => setDefaultExpiry(Math.max(0, Number(e.target.value) || 0))} className="h-7 w-24 border border-line bg-panel2 px-2 text-right text-ink" /></label>
    </div>

    <div className="mb-3 flex flex-wrap gap-1.5">{OPTION_TEMPLATES.map((template) => <button key={template.id} title={template.description} onClick={() => loadTemplate(template.id)} className="rounded border border-line bg-panel px-2.5 py-1.5 text-dim hover:border-accent/60 hover:text-ink">{template.name}</button>)}</div>

    <div className="mb-3 overflow-x-auto rounded-lg border border-line bg-panel">
      <table className="w-full min-w-[1000px] text-left"><thead className="bg-panel2 text-[10px] uppercase tracking-wide text-dim"><tr>{["Action", "Type", "Strike", "Expiry", "Lots", "Units / lot", "Premium mode", "Premium ₹", "Δ", "Γ", "Θ / day", "Vega / 1%", ""].map((item) => <th key={item} className="px-2 py-2 font-medium">{item}</th>)}</tr></thead>
        <tbody>{legs.map((item) => {
          const price = initialPremium(item, spot, ivDecimal, rateDecimal);
          const greeks = item.kind === "stock" ? null : blackScholes(spot, item.strike, item.expiryDays / 365, ivDecimal, rateDecimal, item.kind);
          return <tr key={item.id} className="border-t border-line/80">
            <td className="px-2 py-1.5"><select value={item.side} onChange={(e) => updateLeg(item.id, { side: e.target.value as OptionSide })} className="h-7 border border-line bg-panel2 px-1 text-ink"><option value="buy">Buy</option><option value="sell">Sell</option></select></td>
            <td className="px-2 py-1.5"><select value={item.kind} onChange={(e) => updateLeg(item.id, { kind: e.target.value as OptionKind })} className="h-7 border border-line bg-panel2 px-1 text-ink"><option value="call">CE</option><option value="put">PE</option><option value="stock">Underlying</option></select></td>
            <td className="px-2 py-1.5"><input type="number" min={0} value={item.strike} disabled={item.kind === "stock"} onChange={(e) => updateLeg(item.id, { strike: Math.max(0, Number(e.target.value) || 0) })} className="h-7 w-20 border border-line bg-panel2 px-2 text-right text-ink disabled:opacity-40" /></td>
            <td className="px-2 py-1.5"><input type="date" min={plusDays(0)} value={plusDays(item.expiryDays)} onChange={(e) => updateLeg(item.id, { expiryDays: dateDays(e.target.value) })} className="h-7 border border-line bg-panel2 px-1 text-ink [color-scheme:dark]" /></td>
            <td className="px-2 py-1.5"><input type="number" min={1} value={item.lots} onChange={(e) => updateLeg(item.id, { lots: Math.max(1, Number(e.target.value) || 1) })} className="h-7 w-14 border border-line bg-panel2 px-1 text-right text-ink" /></td>
            <td className="px-2 py-1.5"><input type="number" min={1} value={item.lotSize} onChange={(e) => updateLeg(item.id, { lotSize: Math.max(1, Number(e.target.value) || 1) })} className="h-7 w-16 border border-line bg-panel2 px-1 text-right text-ink" /></td>
            <td className="px-2 py-1.5"><select value={item.premiumMode} onChange={(e) => updateLeg(item.id, { premiumMode: e.target.value as PremiumMode })} className="h-7 border border-line bg-panel2 px-1 text-ink"><option value="modelled">Modelled</option><option value="manual">Manual</option></select></td>
            <td className="px-2 py-1.5">{item.premiumMode === "manual" ? <input type="number" min={0} value={item.premium} onChange={(e) => updateLeg(item.id, { premium: Math.max(0, Number(e.target.value) || 0) })} className="h-7 w-20 border border-line bg-panel2 px-1 text-right text-ink" /> : <span className="num">{price.toFixed(2)}</span>}</td>
            <td className="num px-2 py-1.5 text-dim">{greeks?.delta.toFixed(3) ?? "—"}</td><td className="num px-2 py-1.5 text-dim">{greeks?.gamma.toFixed(5) ?? "—"}</td><td className="num px-2 py-1.5 text-dim">{greeks?.theta.toFixed(3) ?? "—"}</td><td className="num px-2 py-1.5 text-dim">{greeks?.vega.toFixed(3) ?? "—"}</td>
            <td className="px-2 py-1.5"><button onClick={() => setLegs((current) => current.filter((leg) => leg.id !== item.id))} title="Remove leg" className="text-dim hover:text-down">×</button></td>
          </tr>;
        })}</tbody>
      </table>
      <div className="flex flex-wrap items-center gap-2 border-t border-line p-2">
        <select value={newSide} onChange={(e) => setNewSide(e.target.value as OptionSide)} className="h-7 border border-line bg-panel2 px-2"><option value="buy">Buy</option><option value="sell">Sell</option></select>
        <select value={newKind} onChange={(e) => setNewKind(e.target.value as OptionKind)} className="h-7 border border-line bg-panel2 px-2"><option value="call">CE</option><option value="put">PE</option><option value="stock">Underlying</option></select>
        <select value={newPremiumMode} onChange={(e) => setNewPremiumMode(e.target.value as PremiumMode)} className="h-7 border border-line bg-panel2 px-2"><option value="modelled">Modelled premium</option><option value="manual">Manual premium</option></select>
        <button onClick={addLeg} className="h-7 rounded bg-accent px-3 font-semibold text-canvas">+ Add leg</button>
      </div>
    </div>

    <div className="grid gap-3 xl:grid-cols-[minmax(400px,1.5fr)_minmax(300px,0.8fr)]">
      <section className="rounded-lg border border-line bg-panel p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-3"><div className="font-medium">Payoff what-if</div><div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-dim">
          <label className="flex items-center gap-2">Spot <input type="range" min={Math.max(1, Math.round(spot * 0.75))} max={Math.round(spot * 1.25)} step={Math.max(1, Math.round(spot / 500))} value={spot} onChange={(e) => setSpot(Number(e.target.value))} /><span className="num w-20 text-right">{spot.toLocaleString("en-IN")}</span></label>
          <label className="flex items-center gap-2">IV <input type="range" min={1} max={100} value={iv} onChange={(e) => setIv(Number(e.target.value))} /><span className="num w-12 text-right">{iv}%</span></label>
          <label className="flex items-center gap-2">Target DTE <input type="range" min={0} max={dteMax} value={Math.min(targetDays, dteMax)} onChange={(e) => setTargetDays(Number(e.target.value))} /><span className="num w-10 text-right">{Math.min(targetDays, dteMax)}d</span></label>
        </div></div>
        <div className="mb-1 flex gap-4 text-[10px]"><span className="text-accent">— At expiry</span><span className="text-cyan">— At target date (modelled)</span></div>
        <svg viewBox="0 0 1000 270" preserveAspectRatio="none" className="h-56 w-full rounded border border-line bg-bg"><line x1="0" x2="1000" y1={chart.zero} y2={chart.zero} stroke="#64748b" strokeDasharray="4 5" /><polyline points={chart.expiry} fill="none" stroke="#d9a441" strokeWidth="3" vectorEffect="non-scaling-stroke" /><polyline points={chart.target} fill="none" stroke="#7fb2e5" strokeWidth="3" vectorEffect="non-scaling-stroke" /></svg>
        <div className="mt-1 flex justify-between text-[10px] text-dim"><span>{fmt(chart.yMin)}</span><span>Underlying price at expiry / target</span><span>{fmt(chart.yMax)}</span></div>
      </section>
      <section className="rounded-lg border border-line bg-panel p-3">
        <h3 className="mb-2 font-medium">Strategy summary</h3>
        <div className="grid grid-cols-2 gap-2">
          {[ ["Net premium", fmt(summary.netPremium)], ["Max profit", summary.maxProfit === null ? "Unlimited*" : fmt(summary.maxProfit)], ["Max loss", summary.maxLoss === null ? "Unlimited*" : fmt(summary.maxLoss)], ["Approx. margin", fmt(summary.approximateMargin)] ].map(([label, value]) => <div key={label} className="rounded bg-panel2 p-2"><div className="text-[10px] text-dim">{label}</div><div className="num mt-1 text-sm font-semibold">{value}</div></div>)}
        </div>
        <div className="mt-3"><div className="text-[10px] text-dim">Expiry breakevens · approximate</div><div className="mt-1 flex flex-wrap gap-1.5">{summary.breakevens.length ? summary.breakevens.map((value) => <span key={value.toFixed(2)} className="rounded bg-panel2 px-2 py-1 num">{fmt(value)}</span>) : <span className="text-dim">No breakeven in chart range</span>}</div></div>
        <p className="mt-3 border-t border-line pt-2 text-[10px] leading-relaxed text-dim">Premiums marked modelled use Black–Scholes, not live option quotes. Greeks are per unit (theta per day; vega per 1 IV point). Approximate margin is a rough estimate and excludes broker-specific SPAN, exposure, and charges. Lot sizes are editable; confirm the contract’s actual lot size before use.</p>
      </section>
    </div>
    </>}
  </div>;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
function OptionsBacktestPanel({ legs, referenceSpot, iv, rate, symbol, setSymbol }: { legs: OptionLeg[]; referenceSpot: number; iv: number; rate: number; symbol: string; setSymbol: (symbol: string) => void }) {
  const active = useStore((state) => state.active());
  const customProfiles = useStore((state) => state.customProfiles);
  const [cycle, setCycle] = useState<"weekly" | "monthly">("weekly");
  const [expiryWeekday, setExpiryWeekday] = useState(2);
  const [entryWeekday, setEntryWeekday] = useState(1);
  const [entryTime, setEntryTime] = useState("09:20");
  const [strikeMethod, setStrikeMethod] = useState<OptionsBacktestConfig["strikeMethod"]>("atm");
  const [strikeStep, setStrikeStep] = useState(50);
  const [strikeOffset, setStrikeOffset] = useState(0);
  const [targetDelta, setTargetDelta] = useState(0.5);
  const [targetPremium, setTargetPremium] = useState(100);
  const [perLegStopPct, setPerLegStopPct] = useState(0);
  const [perLegTargetPct, setPerLegTargetPct] = useState(0);
  const [perLegTrailPct, setPerLegTrailPct] = useState(0);
  const [combinedStopPct, setCombinedStopPct] = useState(0);
  const [combinedTargetPct, setCombinedTargetPct] = useState(0);
  const [combinedTrailPct, setCombinedTrailPct] = useState(0);
  const [exitBeforeExpiryDays, setExitBeforeExpiryDays] = useState(0);
  const [allowReentry, setAllowReentry] = useState(false);
  const [initialCapital, setInitialCapital] = useState(1000000);
  const [chargeProfileId, setChargeProfileId] = useState("options");
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<OptionsBacktestResult | null>(null);
  const [dataMeta, setDataMeta] = useState<DataSlice | null>(null);
  const handleRef = useRef<OptionsBacktestHandle | null>(null);
  const cancelDuringLoad = useRef(false);
  useEffect(() => () => handleRef.current?.cancel(), []);
  const charges = customProfiles.find((profile) => profile.id === chargeProfileId)?.rows
    ?? CHARGES_PRESETS.find((profile) => profile.id === chargeProfileId)?.rows
    ?? CHARGES_PRESETS.find((profile) => profile.id === "options")!.rows;

  const cancel = () => {
    cancelDuringLoad.current = true;
    handleRef.current?.cancel();
  };
  const start = async () => {
    if (!active || running) return;
    setRunning(true); setProgress(null); setError(null); setResult(null); setDataMeta(null); cancelDuringLoad.current = false;
    try {
      const dataConfig = active.dataConfig;
      const { from, to } = resolveDateRange(dataConfig);
      const indexSymbol = INDEX_SYMBOLS[symbol] ?? "^NSEI";
      const slice = await getData(indexSymbol, dataConfig.interval, from, to);
      if (cancelDuringLoad.current) { setRunning(false); return; }
      setDataMeta(slice);
      const config: OptionsBacktestConfig = {
        underlying: symbol, interval: slice.interval, referenceSpot, iv: Math.max(0.1, iv) / 100, riskFree: rate / 100,
        expiryCycle: cycle, expiryWeekday, entryWeekday, entryTime, strikeMethod, strikeStep: Math.max(0.01, strikeStep),
        strikeOffset, targetDelta, targetPremium, perLegStopPct, perLegTargetPct, perLegTrailPct, combinedStopPct,
        combinedTargetPct, combinedTrailPct, exitBeforeExpiryDays, allowReentry, initialCapital: Math.max(1, initialCapital), charges,
      };
      const handle = runOptionsBacktestInWorker(slice.buffers, legs, config, (done, total) => setProgress({ done, total }));
      handleRef.current = handle;
      const value = await handle.promise;
      setResult(value);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      if (!message.toLowerCase().includes("cancel")) setError(message);
    } finally {
      handleRef.current = null; setProgress(null); setRunning(false);
    }
  };

  const curve = useMemo(() => {
    if (!result?.equity.length) return "";
    const stride = Math.max(1, Math.ceil(result.equity.length / 1000));
    const values = Array.from(result.equity).filter((_, index) => index % stride === 0 || index === result.equity.length - 1);
    const lo = Math.min(...values), hi = Math.max(...values), span = Math.max(1, hi - lo);
    return values.map((value, i) => `${i / Math.max(1, values.length - 1) * 1000},${10 + (hi - value) / span * 220}`).join(" ");
  }, [result]);
  const fmtDate = (ts: number) => new Date((ts + 19800) * 1000).toISOString().slice(0, 16).replace("T", " ");
  return <div className="space-y-3">
    <div className="rounded border border-amber/40 bg-amber/5 p-2 text-[11px] text-amber"><b>Modelled prices · not real market data.</b> Option premiums are generated from index candles with constant user-set IV and Black–Scholes. Exit rules trigger on candle closes; this is not an execution simulation with option-chain prices.</div>
    <div className="grid gap-3 xl:grid-cols-2">
      <section className="space-y-2 rounded-lg border border-line bg-panel p-3">
        <h3 className="font-semibold">Contract and entry</h3>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
          <label className="grid gap-1 text-dim">Index<select value={symbol} onChange={(e) => setSymbol(e.target.value)} className="h-7 border border-line bg-panel2 px-2 text-ink">{LOT_SIZE_PRESETS.filter((preset) => preset.symbol in INDEX_SYMBOLS).map((preset) => <option key={preset.symbol} value={preset.symbol}>{preset.label}</option>)}</select></label>
          <label className="grid gap-1 text-dim">Expiry cycle<select value={cycle} onChange={(e) => setCycle(e.target.value as "weekly" | "monthly")} className="h-7 border border-line bg-panel2 px-2 text-ink"><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label>
          <label className="grid gap-1 text-dim">Expiry weekday<select value={expiryWeekday} onChange={(e) => setExpiryWeekday(Number(e.target.value))} className="h-7 border border-line bg-panel2 px-2 text-ink">{WEEKDAYS.map((day, index) => <option key={day} value={index}>{day}</option>)}</select></label>
          <label className="grid gap-1 text-dim">Entry weekday<select value={entryWeekday} onChange={(e) => setEntryWeekday(Number(e.target.value))} className="h-7 border border-line bg-panel2 px-2 text-ink">{WEEKDAYS.slice(1, 6).map((day) => <option key={day} value={WEEKDAYS.indexOf(day)}>{day}</option>)}</select></label>
          <label className="grid gap-1 text-dim">Entry time (IST)<input type="time" value={entryTime} onChange={(e) => setEntryTime(e.target.value)} className="h-7 border border-line bg-panel2 px-2 text-ink [color-scheme:dark]" /></label>
          <label className="grid gap-1 text-dim">Strike selection<select value={strikeMethod} onChange={(e) => setStrikeMethod(e.target.value as OptionsBacktestConfig["strikeMethod"])} className="h-7 border border-line bg-panel2 px-2 text-ink"><option value="atm">ATM (keep leg offsets)</option><option value="offset">ATM ± N</option><option value="delta">By absolute delta</option><option value="premium">By premium</option></select></label>
          <label className="grid gap-1 text-dim">Strike step<input type="number" min={0.01} value={strikeStep} onChange={(e) => setStrikeStep(Math.max(0.01, Number(e.target.value) || 1))} className="h-7 border border-line bg-panel2 px-2 text-ink" /></label>
          {strikeMethod === "offset" && <label className="grid gap-1 text-dim">ATM offset (steps)<input type="number" value={strikeOffset} onChange={(e) => setStrikeOffset(Number(e.target.value) || 0)} className="h-7 border border-line bg-panel2 px-2 text-ink" /></label>}
          {strikeMethod === "delta" && <label className="grid gap-1 text-dim">Target |delta|<input type="number" min={0.01} max={1} step={0.05} value={targetDelta} onChange={(e) => setTargetDelta(Math.min(1, Math.max(0.01, Number(e.target.value) || 0.5)))} className="h-7 border border-line bg-panel2 px-2 text-ink" /></label>}
          {strikeMethod === "premium" && <label className="grid gap-1 text-dim">Target premium ₹<input type="number" min={0.01} value={targetPremium} onChange={(e) => setTargetPremium(Math.max(0.01, Number(e.target.value) || 1))} className="h-7 border border-line bg-panel2 px-2 text-ink" /></label>}
          <label className="grid gap-1 text-dim">Capital ₹<input type="number" min={1} value={initialCapital} onChange={(e) => setInitialCapital(Math.max(1, Number(e.target.value) || 1))} className="h-7 border border-line bg-panel2 px-2 text-ink" /></label>
          <label className="grid gap-1 text-dim">Charges profile<select value={chargeProfileId} onChange={(e) => setChargeProfileId(e.target.value)} className="h-7 border border-line bg-panel2 px-2 text-ink">{CHARGES_PRESETS.filter((profile) => profile.id === "options" || profile.id === "zero").map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}{customProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select></label>
        </div>
        {active?.dataConfig.interval === "1d" && <p className="text-[10px] text-amber">Daily candles are used: time-of-day cannot be represented, so entries use that day’s open. Choose an intraday interval in the main toolbar for time-specific entries.</p>}
      </section>
      <section className="space-y-2 rounded-lg border border-line bg-panel p-3">
        <h3 className="font-semibold">Risk and exits</h3>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
          <label className="grid gap-1 text-dim">Per-leg stop %<input type="number" min={0} value={perLegStopPct} onChange={(e) => setPerLegStopPct(Math.max(0, Number(e.target.value) || 0))} className="h-7 border border-line bg-panel2 px-2 text-ink" title="0 disables this rule" /></label>
          <label className="grid gap-1 text-dim">Per-leg target %<input type="number" min={0} value={perLegTargetPct} onChange={(e) => setPerLegTargetPct(Math.max(0, Number(e.target.value) || 0))} className="h-7 border border-line bg-panel2 px-2 text-ink" /></label>
          <label className="grid gap-1 text-dim">Per-leg trailing %<input type="number" min={0} value={perLegTrailPct} onChange={(e) => setPerLegTrailPct(Math.max(0, Number(e.target.value) || 0))} className="h-7 border border-line bg-panel2 px-2 text-ink" /></label>
          <label className="grid gap-1 text-dim">Combined stop %<input type="number" min={0} value={combinedStopPct} onChange={(e) => setCombinedStopPct(Math.max(0, Number(e.target.value) || 0))} className="h-7 border border-line bg-panel2 px-2 text-ink" title="Percentage of net debit or approximate margin basis" /></label>
          <label className="grid gap-1 text-dim">Combined target %<input type="number" min={0} value={combinedTargetPct} onChange={(e) => setCombinedTargetPct(Math.max(0, Number(e.target.value) || 0))} className="h-7 border border-line bg-panel2 px-2 text-ink" /></label>
          <label className="grid gap-1 text-dim">Combined trailing %<input type="number" min={0} value={combinedTrailPct} onChange={(e) => setCombinedTrailPct(Math.max(0, Number(e.target.value) || 0))} className="h-7 border border-line bg-panel2 px-2 text-ink" /></label>
          <label className="grid gap-1 text-dim">Exit before expiry (days)<input type="number" min={0} value={exitBeforeExpiryDays} onChange={(e) => setExitBeforeExpiryDays(Math.max(0, Number(e.target.value) || 0))} className="h-7 border border-line bg-panel2 px-2 text-ink" /></label>
          <label className="flex items-center gap-2 self-end pb-1 text-dim"><input type="checkbox" checked={allowReentry} onChange={(e) => setAllowReentry(e.target.checked)} />Allow re-entry on later entry days</label>
        </div>
        <p className="text-[10px] text-dim">Per-leg thresholds are percentages of each leg’s entry premium value. Combined thresholds use the larger of net premium and approximate short-option margin. Set a value to 0 to disable that rule. All stop/target checks use bar-close model marks.</p>
      </section>
    </div>

    <div className="flex flex-wrap items-center gap-3 rounded border border-line bg-panel p-2">
      {!running ? <button onClick={() => void start()} disabled={!legs.length} className="rounded bg-accent px-4 py-2 font-semibold text-canvas disabled:opacity-50">Run options backtest</button> : <button onClick={cancel} className="rounded border border-down/50 px-4 py-2 text-down">Cancel run</button>}
      {running && <span className="text-dim">{progress ? `${progress.done.toLocaleString("en-IN")} / ${progress.total.toLocaleString("en-IN")} bars` : "Loading index candles…"}</span>}
      {dataMeta && <span className="text-dim">{dataMeta.symbol} · {dataMeta.interval} · {dataMeta.count.toLocaleString("en-IN")} candles{dataMeta.clamped ? ` · history limited to ${dataMeta.clampedToDays} days` : ""}</span>}
      {error && <span className="text-down">{error}</span>}
    </div>
    {result && <section className="space-y-3 rounded-lg border border-line bg-panel p-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold">Modelled options backtest results</h3><p className="text-[10px] text-amber">Modelled prices, not real option market data. Charge estimates use the selected profile.</p></div><div className="flex flex-wrap gap-2">{[["Net P&L", fmt(result.metrics.netPnl)], ["Gross P&L", fmt(result.metrics.grossPnl)], ["Charges", fmt(result.metrics.charges)], ["Win rate", `${result.metrics.winRate.toFixed(1)}%`], ["Max DD", `${result.metrics.maxDrawdownPct.toFixed(2)}%`], ["Trades", String(result.metrics.trades)]].map(([label, value]) => <div key={label} className="rounded bg-panel2 px-2 py-1.5"><div className="text-[9px] text-dim">{label}</div><b className="num">{value}</b></div>)}</div></div>
      <svg viewBox="0 0 1000 240" preserveAspectRatio="none" className="h-40 w-full rounded border border-line bg-bg"><polyline points={curve} fill="none" stroke="#d9a441" strokeWidth="3" vectorEffect="non-scaling-stroke" /></svg>
      <div className="max-h-64 overflow-auto rounded border border-line"><table className="w-full min-w-[780px] text-left"><thead className="sticky top-0 bg-panel2 text-[10px] text-dim"><tr>{["Entry", "Exit", "Expiry", "Entry spot", "Exit spot", "Gross", "Charges", "Net", "Exit reason", "Leg detail"].map((label) => <th key={label} className="px-2 py-2">{label}</th>)}</tr></thead><tbody>{result.trades.map((trade, index) => <tr key={`${trade.entryTs}-${index}`} className="border-t border-line/70"><td className="px-2 py-1.5">{fmtDate(trade.entryTs)}</td><td className="px-2 py-1.5">{fmtDate(trade.exitTs)}</td><td className="px-2 py-1.5">{fmtDate(trade.expiryTs)}</td><td className="num px-2 py-1.5">{trade.entrySpot.toFixed(2)}</td><td className="num px-2 py-1.5">{trade.exitSpot.toFixed(2)}</td><td className="num px-2 py-1.5">{fmt(trade.grossPnl)}</td><td className="num px-2 py-1.5">{fmt(trade.charges)}</td><td className={`num px-2 py-1.5 ${trade.netPnl >= 0 ? "text-up" : "text-down"}`}>{fmt(trade.netPnl)}</td><td className="px-2 py-1.5 text-dim">{trade.exitReason.replaceAll("_", " ")}</td><td className="px-2 py-1.5"><details><summary className="cursor-pointer text-cyan">{trade.legs.length} legs · charges</summary><div className="mt-1 space-y-1">{trade.legs.map((leg, i) => <div key={i} className="whitespace-nowrap text-[10px] text-dim">{leg.side} {leg.type} {leg.strike.toFixed(0)} · {leg.qty} units · {fmt(leg.grossPnl)} · {fmt(leg.charges)}</div>)}{Object.entries(trade.chargesBreakdown).map(([name, amount]) => <div key={name} className="text-[10px] text-dim">{name}: {fmt(amount)}</div>)}</div></details></td></tr>)}</tbody></table>{!result.trades.length && <p className="p-4 text-center text-dim">No entries matched the selected weekday and range.</p>}</div>
    </section>}
  </div>;
}
