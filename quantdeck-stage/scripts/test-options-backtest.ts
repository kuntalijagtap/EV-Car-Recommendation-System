import { OPTION_TEMPLATES } from "../lib/options";
import { optionCharges, optionExpiry, runOptionsBacktest } from "../lib/options-backtest";
import type { CandleBuffers, OptionsBacktestConfig } from "../lib/worker-protocol";

let passed = 0;
function check(name: string, actual: number | boolean, expected: number | boolean, tolerance = 1e-4) {
  const ok = typeof expected === "boolean" ? actual === expected : typeof actual === "number" && Math.abs(actual - expected) <= tolerance;
  if (!ok) throw new Error(`${name}: expected ${expected}, received ${actual}`);
  passed++;
  console.log(`  ok  ${name}`);
}

const monday = Date.UTC(2026, 0, 5, 0, 0, 0) / 1000;
check("weekly expiry resolves to the next configured weekday", optionExpiry(monday, "weekly", 2), Date.UTC(2026, 0, 6, 10, 0, 0) / 1000);
check("monthly expiry resolves to the last configured weekday", optionExpiry(monday, "monthly", 2), Date.UTC(2026, 0, 27, 10, 0, 0) / 1000);

const rows = [{ name: "Brokerage", basis: "both" as const, type: "flat_per_order" as const, value: 20 }, { name: "GST", basis: "both" as const, type: "percent_of" as const, value: 18, of: ["Brokerage"] }];
const chargeItems = optionCharges("buy", 10, 100, rows);
check("option charges are itemized per leg", Object.keys(chargeItems).length === 2, true);
check("GST is computed from its charge base", chargeItems.GST, 3.6);

const leg = { id: "call", side: "buy" as const, kind: "call" as const, strike: 100, expiryDays: 1, lots: 1, lotSize: 1, premium: 0, premiumMode: "modelled" as const };
const buffers: CandleBuffers = {
  ts: new Float64Array([monday, monday + 2 * 86400]),
  open: new Float64Array([100, 100]), high: new Float64Array([103, 121]), low: new Float64Array([99, 99]),
  close: new Float64Array([102, 120]), volume: new Float64Array([1000, 1000]),
};
const config: OptionsBacktestConfig = {
  underlying: "TEST", interval: "1d", referenceSpot: 100, iv: 0.2, riskFree: 0, expiryCycle: "weekly", expiryWeekday: 2,
  entryWeekday: 1, entryTime: "09:20", strikeMethod: "atm", strikeStep: 10, strikeOffset: 0, targetDelta: 0.5, targetPremium: 10,
  perLegStopPct: 0, perLegTargetPct: 0, perLegTrailPct: 0, combinedStopPct: 0, combinedTargetPct: 0, combinedTrailPct: 0,
  exitBeforeExpiryDays: 0, allowReentry: false, initialCapital: 10000, charges: [],
};
async function main() {
const result = await runOptionsBacktest(buffers, [leg], config, () => false, () => undefined);
check("backtest produces one scheduled entry", result?.metrics.trades ?? 0, 1);
check("modeled option trade is settled from the underlying index price", result?.trades[0]?.grossPnl ?? 0, (120 - 100 - (result?.trades[0]?.legs[0]?.entryPremium ?? 0)), 1e-5);
check("entry is based on the candle open rather than its close", result?.trades[0]?.entrySpot ?? 0, 100);
check("expired legs close with an expiry reason", result?.trades[0]?.exitReason === "expiry", true);
check("index candle timestamps remain a typed equity series", result !== null && result.equity instanceof Float64Array, true);
check("all strategy templates provide option legs", OPTION_TEMPLATES.every((template) => template.build(100, 30, 1).length > 0), true);

const ruleBuffers: CandleBuffers = {
  ts: new Float64Array([monday, monday + 86400, monday + 2 * 86400]),
  open: new Float64Array([100, 100, 100]), high: new Float64Array([101, 101, 101]), low: new Float64Array([99, 79, 99]),
  close: new Float64Array([100, 80, 100]), volume: new Float64Array([1000, 1000, 1000]),
};
const perLegStop = await runOptionsBacktest(ruleBuffers, [leg], { ...config, expiryWeekday: 5, perLegStopPct: 50 }, () => false, () => undefined);
check("per-leg stop exits a losing modeled option before expiry", perLegStop?.trades[0]?.exitReason === "leg_exit", true);
const targetBars: CandleBuffers = { ...ruleBuffers, high: new Float64Array([101, 121, 121]), low: new Float64Array([99, 99, 99]), close: new Float64Array([100, 120, 120]) };
const combinedTarget = await runOptionsBacktest(targetBars, [leg], { ...config, expiryWeekday: 5, combinedTargetPct: 10 }, () => false, () => undefined);
check("combined target closes the full modeled position", combinedTarget?.trades[0]?.exitReason === "combined_target", true);

const longBuffers: CandleBuffers = {
  ts: Float64Array.from({ length: 600 }, (_, i) => monday + i * 86400),
  open: new Float64Array(600).fill(100), high: new Float64Array(600).fill(101), low: new Float64Array(600).fill(99),
  close: new Float64Array(600).fill(100), volume: new Float64Array(600).fill(1000),
};
let cancel = false;
const cancelled = await runOptionsBacktest(longBuffers, [leg], config, () => cancel, () => { cancel = true; });
check("long options backtest can be cancelled between chunks", cancelled === null, true);

console.log(`\n${passed} options backtest checks passed`);
}
void main().catch((error: unknown) => { console.error(error); process.exitCode = 1; });
