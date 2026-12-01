import { blackScholes, type OptionLeg } from "./options";
import type {
  CandleBuffers, ChargeRow, OptionsBacktestConfig, OptionsBacktestResult, OptionsBacktestTrade,
} from "./worker-protocol";

const DAY = 86400;
const YEAR = 365 * DAY;
const IST = 19800;
const dateAtIST = (ts: number) => new Date((ts + IST) * 1000);
const dayKey = (d: Date) => `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}`;
function candleCloseTs(timestamp: number, interval: string): number {
  const date = dateAtIST(timestamp);
  if (interval === "1d") return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 10, 0) / 1000 - IST;
  const seconds = interval === "1m" ? 60 : interval === "5m" ? 300 : interval === "15m" ? 900 : interval === "1h" ? 3600 : 86400;
  return timestamp + seconds;
}

export function optionCharges(side: "buy" | "sell", qty: number, premium: number, rows: ChargeRow[]): Record<string, number> {
  const turnover = qty * premium;
  const items: Record<string, number> = {};
  const deferred: ChargeRow[] = [];
  for (const row of rows) {
    if (row.basis !== "both" && row.basis !== side) { items[row.name] = 0; continue; }
    if (row.type === "percent_of") { deferred.push(row); continue; }
    let amount = row.type === "percent" ? turnover * row.value / 100
      : row.type === "flat_per_order" ? row.value
        : row.type === "per_crore" ? turnover / 1e7 * row.value : 0;
    if (row.cap != null) amount = Math.min(amount, row.cap);
    items[row.name] = Math.round(amount * 10000) / 10000;
  }
  for (const row of deferred) {
    const base = (row.of ?? []).reduce((sum, name) => sum + (items[name] ?? 0), 0);
    items[row.name] = Math.round(base * row.value / 100 * 10000) / 10000;
  }
  return items;
}

export function optionExpiry(timestamp: number, cycle: "weekly" | "monthly", weekday: number): number {
  const date = dateAtIST(timestamp);
  const y = date.getUTCFullYear(), month = date.getUTCMonth(), dom = date.getUTCDate();
  if (cycle === "weekly") {
    const delta = (weekday - date.getUTCDay() + 7) % 7;
    let expiry = Date.UTC(y, month, dom + delta, 15, 30) / 1000 - IST;
    if (expiry <= timestamp) expiry += 7 * DAY;
    return expiry;
  }
  const last = new Date(Date.UTC(y, month + 1, 0));
  const back = (last.getUTCDay() - weekday + 7) % 7;
  let expiry = Date.UTC(y, month + 1, 0 - back, 15, 30) / 1000 - IST;
  if (expiry <= timestamp) {
    const nextLast = new Date(Date.UTC(y, month + 2, 0));
    const nextBack = (nextLast.getUTCDay() - weekday + 7) % 7;
    expiry = Date.UTC(y, month + 2, 0 - nextBack, 15, 30) / 1000 - IST;
  }
  return expiry;
}

function optionMark(kind: OptionLeg["kind"], spot: number, strike: number, expiryTs: number, now: number, iv: number, rate: number): number {
  if (kind === "stock") return spot;
  const years = Math.max(0, expiryTs - now) / YEAR;
  return blackScholes(spot, strike, years, iv, rate, kind).price;
}

function findCenterStrike(legs: OptionLeg[], spot: number, config: OptionsBacktestConfig, years: number): number {
  const step = Math.max(0.01, config.strikeStep);
  const atm = Math.round(spot / step) * step;
  if (config.strikeMethod === "atm") return atm;
  if (config.strikeMethod === "offset") return atm + config.strikeOffset * step;
  const anchor = legs.find((leg) => leg.kind !== "stock");
  if (!anchor) return atm;
  const anchorKind = anchor.kind as "call" | "put";
  let bestStrike = atm, bestScore = Number.POSITIVE_INFINITY;
  for (let offset = -80; offset <= 80; offset++) {
    const strike = atm + offset * step;
    if (strike <= 0) continue;
    const value = blackScholes(spot, strike, years, config.iv, config.riskFree, anchorKind);
    const score = config.strikeMethod === "delta" ? Math.abs(Math.abs(value.delta) - config.targetDelta) : Math.abs(value.price - config.targetPremium);
    if (score < bestScore) { bestScore = score; bestStrike = strike; }
  }
  return bestStrike;
}

interface OpenLeg {
  kind: OptionLeg["kind"];
  side: "buy" | "sell";
  strike: number;
  qty: number;
  entryPremium: number;
  entryCharges: Record<string, number>;
  open: boolean;
  bestPnl: number;
  exitPremium: number | null;
  grossPnl: number;
  charges: number;
  chargeBreakdown: Record<string, number>;
}

interface OpenTrade {
  entryTs: number;
  entrySpot: number;
  expiryTs: number;
  legs: OpenLeg[];
  realizedGross: number;
  charges: number;
  chargeBreakdown: Record<string, number>;
  peakNet: number;
  basis: number;
}

function sumItems(rows: Record<string, number>): number { return Object.values(rows).reduce((sum, value) => sum + value, 0); }
function mergeItems(target: Record<string, number>, source: Record<string, number>) {
  for (const [name, value] of Object.entries(source)) target[name] = (target[name] ?? 0) + value;
}

export async function runOptionsBacktest(
  buffers: CandleBuffers,
  templateLegs: OptionLeg[],
  config: OptionsBacktestConfig,
  isCancelled: () => boolean,
  onProgress: (done: number, total: number) => void,
): Promise<OptionsBacktestResult | null> {
  const n = buffers.ts.length;
  if (!n) throw new Error("No candles were loaded for the options backtest");
  if (!templateLegs.length) throw new Error("Add at least one option leg before running the backtest");
  const iv = Math.max(0.001, config.iv), rate = config.riskFree;
  const charges = config.charges;
  const tradeRows: OptionsBacktestTrade[] = [];
  const seriesTs = new Float64Array(n);
  const equity = new Float64Array(n);
  let position: OpenTrade | null = null;
  const getPosition = () => position;
  let realizedNet = 0;
  let openedEver = false;
  let lastEntryDay = "";
  const entryMinute = Number(config.entryTime.slice(0, 2)) * 60 + Number(config.entryTime.slice(3, 5));

  const startPosition = (timestamp: number, spot: number) => {
    const expiryTs = optionExpiry(timestamp, config.expiryCycle, config.expiryWeekday);
    const years = Math.max(0, expiryTs - timestamp) / YEAR;
    const center = findCenterStrike(templateLegs, spot, config, years);
    const offsets = templateLegs.map((leg) => Math.round((leg.strike / Math.max(config.referenceSpot, 0.01) - 1) * spot / Math.max(config.strikeStep, 0.01)));
    const openLegs: OpenLeg[] = templateLegs.map((leg, index) => {
      const strike = leg.kind === "stock" ? spot : Math.max(config.strikeStep, center + offsets[index] * config.strikeStep);
      const premium = optionMark(leg.kind, spot, strike, expiryTs, timestamp, iv, rate);
      const qty = Math.max(1, Math.round(leg.lots * leg.lotSize));
      const entryCharges = optionCharges(leg.side, qty, premium, charges);
      return { kind: leg.kind, side: leg.side, strike, qty, entryPremium: premium, entryCharges, open: true,
        bestPnl: 0, exitPremium: null, grossPnl: 0, charges: sumItems(entryCharges), chargeBreakdown: { ...entryCharges } };
    });
    const netPremium = openLegs.reduce((sum, leg) => sum + (leg.side === "sell" ? 1 : -1) * leg.entryPremium * leg.qty, 0);
    const margin = openLegs.reduce((sum, leg) => sum + (leg.side === "sell" && leg.kind !== "stock" ? Math.max(leg.strike * leg.qty * 0.2, leg.entryPremium * leg.qty) : 0), 0);
    position = { entryTs: timestamp, entrySpot: spot, expiryTs, legs: openLegs, realizedGross: 0,
      charges: openLegs.reduce((sum, leg) => sum + leg.charges, 0),
      chargeBreakdown: openLegs.reduce<Record<string, number>>((all, leg) => { mergeItems(all, leg.entryCharges); return all; }, {}),
      peakNet: 0, basis: Math.max(Math.abs(netPremium), margin, 1) };
    openedEver = true;
    lastEntryDay = dayKey(dateAtIST(timestamp));
  };

  const markedLegPnl = (leg: OpenLeg, spot: number, timestamp: number) => {
    const premium = optionMark(leg.kind, spot, leg.strike, position!.expiryTs, timestamp, iv, rate);
    return (leg.side === "buy" ? 1 : -1) * (premium - leg.entryPremium) * leg.qty;
  };

  const closeLeg = (leg: OpenLeg, spot: number, timestamp: number) => {
    const price = optionMark(leg.kind, spot, leg.strike, position!.expiryTs, timestamp, iv, rate);
    const gross = (leg.side === "buy" ? 1 : -1) * (price - leg.entryPremium) * leg.qty;
    const exitSide = leg.side === "buy" ? "sell" : "buy";
    const exitCharges = optionCharges(exitSide, leg.qty, price, charges);
    leg.open = false;
    leg.exitPremium = price;
    leg.grossPnl = gross;
    leg.charges += sumItems(exitCharges);
    mergeItems(leg.chargeBreakdown, exitCharges);
    position!.realizedGross += gross;
    position!.charges += sumItems(exitCharges);
    mergeItems(position!.chargeBreakdown, exitCharges);
  };

  const finishTrade = (timestamp: number, spot: number, exitReason: OptionsBacktestTrade["exitReason"]) => {
    const open = position;
    if (!open) return;
    for (const leg of open.legs) if (leg.open) closeLeg(leg, spot, timestamp);
    const grossPnl = open.legs.reduce((sum, leg) => sum + leg.grossPnl, 0);
    const chargesTotal = open.charges;
    const netPnl = grossPnl - chargesTotal;
    tradeRows.push({ entryTs: open.entryTs, exitTs: timestamp, entrySpot: open.entrySpot, exitSpot: spot, expiryTs: open.expiryTs,
      grossPnl, charges: chargesTotal, chargesBreakdown: { ...open.chargeBreakdown }, netPnl, exitReason,
      legs: open.legs.map((leg) => ({ type: leg.kind, side: leg.side, strike: leg.strike, qty: leg.qty, entryPremium: leg.entryPremium,
        exitPremium: leg.exitPremium ?? leg.entryPremium, grossPnl: leg.grossPnl, charges: leg.charges })) });
    realizedNet += netPnl;
    position = null;
  };

  for (let i = 0; i < n; i++) {
    if (isCancelled()) return null;
    const timestamp = buffers.ts[i];
    const closeTs = candleCloseTs(timestamp, config.interval);
    const date = dateAtIST(timestamp);
    const today = dayKey(date);
    const weekday = date.getUTCDay();
    const minute = date.getUTCHours() * 60 + date.getUTCMinutes();
    const daily = config.interval === "1d";
    if (!getPosition() && lastEntryDay !== today && weekday === config.entryWeekday && (daily || minute >= entryMinute)
        && (!openedEver || config.allowReentry)) {
      startPosition(timestamp, buffers.open[i]);
    }

    const activePosition = getPosition();
    if (activePosition) {
      for (const leg of activePosition.legs) {
        if (!leg.open) continue;
        const pnl = markedLegPnl(leg, buffers.close[i], closeTs);
        leg.bestPnl = Math.max(leg.bestPnl, pnl);
        const legBasis = Math.max(leg.entryPremium * leg.qty, 1);
        const stopped = config.perLegStopPct > 0 && pnl <= -legBasis * config.perLegStopPct / 100;
        const targeted = config.perLegTargetPct > 0 && pnl >= legBasis * config.perLegTargetPct / 100;
        const trailed = config.perLegTrailPct > 0 && leg.bestPnl > 0 && pnl <= leg.bestPnl - legBasis * config.perLegTrailPct / 100;
        if (stopped || targeted || trailed) closeLeg(leg, buffers.close[i], closeTs);
      }
      const openNet = activePosition.legs.reduce((sum, leg) => sum + (leg.open ? markedLegPnl(leg, buffers.close[i], closeTs) : 0), 0)
        + activePosition.realizedGross - activePosition.charges;
      activePosition.peakNet = Math.max(activePosition.peakNet, openNet);
      const combinedStop = config.combinedStopPct > 0 && openNet <= -activePosition.basis * config.combinedStopPct / 100;
      const combinedTarget = config.combinedTargetPct > 0 && openNet >= activePosition.basis * config.combinedTargetPct / 100;
      const combinedTrail = config.combinedTrailPct > 0 && activePosition.peakNet > 0 && openNet <= activePosition.peakNet - activePosition.basis * config.combinedTrailPct / 100;
      const beforeExpiry = config.exitBeforeExpiryDays > 0 && activePosition.expiryTs - closeTs <= config.exitBeforeExpiryDays * DAY && closeTs < activePosition.expiryTs;
      if (combinedStop) finishTrade(closeTs, buffers.close[i], "combined_stop");
      else if (combinedTarget) finishTrade(closeTs, buffers.close[i], "combined_target");
      else if (combinedTrail) finishTrade(closeTs, buffers.close[i], "combined_trail");
      else if (beforeExpiry) finishTrade(closeTs, buffers.close[i], "before_expiry");
      else if (closeTs >= activePosition.expiryTs) finishTrade(closeTs, buffers.close[i], "expiry");
      else if (activePosition.legs.every((leg) => !leg.open)) finishTrade(closeTs, buffers.close[i], "leg_exit");
    }

    seriesTs[i] = timestamp;
    const remainingPosition = getPosition();
    const openNet = remainingPosition
      ? remainingPosition.realizedGross + remainingPosition.legs.reduce((sum, leg) => sum + (leg.open ? markedLegPnl(leg, buffers.close[i], closeTs) : 0), 0) - remainingPosition.charges
      : 0;
    equity[i] = config.initialCapital + realizedNet + openNet;
    if (i % 250 === 249 || i === n - 1) {
      onProgress(i + 1, n);
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  if (getPosition()) {
    finishTrade(candleCloseTs(buffers.ts[n - 1], config.interval), buffers.close[n - 1], "end_of_data");
    equity[n - 1] = config.initialCapital + realizedNet;
  }
  const grossPnl = tradeRows.reduce((sum, trade) => sum + trade.grossPnl, 0);
  const totalCharges = tradeRows.reduce((sum, trade) => sum + trade.charges, 0);
  const netPnl = grossPnl - totalCharges;
  const wins = tradeRows.filter((trade) => trade.netPnl > 0).length;
  let peak = config.initialCapital, maxDrawdownPct = 0;
  for (const value of equity) { peak = Math.max(peak, value); if (peak > 0) maxDrawdownPct = Math.min(maxDrawdownPct, (value / peak - 1) * 100); }
  return {
    trades: tradeRows,
    ts: seriesTs,
    equity,
    metrics: { trades: tradeRows.length, wins, winRate: tradeRows.length ? wins / tradeRows.length * 100 : 0,
      grossPnl, charges: totalCharges, netPnl, returnPct: config.initialCapital ? netPnl / config.initialCapital * 100 : 0,
      maxDrawdownPct, finalEquity: config.initialCapital + netPnl },
  };
}
