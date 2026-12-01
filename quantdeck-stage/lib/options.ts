export type OptionKind = "call" | "put" | "stock";
export type OptionSide = "buy" | "sell";
export type PremiumMode = "manual" | "modelled";

export interface OptionLeg {
  id: string;
  side: OptionSide;
  kind: OptionKind;
  strike: number;
  expiryDays: number;
  lots: number;
  lotSize: number;
  premium: number;
  premiumMode: PremiumMode;
}

export interface Greeks {
  price: number;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
}

const INV_SQRT_2PI = 1 / Math.sqrt(2 * Math.PI);
function pdf(x: number): number { return INV_SQRT_2PI * Math.exp(-0.5 * x * x); }

// Abramowitz & Stegun 7.1.26 approximation; max absolute error is below 1.5e-7.
function cdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const z = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return 0.5 * (1 + sign * erf);
}

/** Black–Scholes value and Greeks. Theta is per calendar day; vega is per 1 IV point. */
export function blackScholes(spot: number, strike: number, years: number, iv: number, rate: number, kind: "call" | "put"): Greeks {
  const s = Math.max(0, spot);
  const k = Math.max(0.000001, strike);
  if (years <= 0 || iv <= 0 || s <= 0) {
    const intrinsic = kind === "call" ? Math.max(s - k, 0) : Math.max(k - s, 0);
    const delta = kind === "call" ? (s > k ? 1 : s < k ? 0 : 0.5) : (s < k ? -1 : s > k ? 0 : -0.5);
    return { price: intrinsic, delta, gamma: 0, theta: 0, vega: 0 };
  }
  const rootT = Math.sqrt(years);
  const d1 = (Math.log(s / k) + (rate + 0.5 * iv * iv) * years) / (iv * rootT);
  const d2 = d1 - iv * rootT;
  const disc = Math.exp(-rate * years);
  const gamma = pdf(d1) / (s * iv * rootT);
  const vega = s * pdf(d1) * rootT / 100;
  if (kind === "call") {
    return {
      price: s * cdf(d1) - k * disc * cdf(d2),
      delta: cdf(d1),
      gamma,
      theta: (-s * pdf(d1) * iv / (2 * rootT) - rate * k * disc * cdf(d2)) / 365,
      vega,
    };
  }
  return {
    price: k * disc * cdf(-d2) - s * cdf(-d1),
    delta: cdf(d1) - 1,
    gamma,
    theta: (-s * pdf(d1) * iv / (2 * rootT) + rate * k * disc * cdf(-d2)) / 365,
    vega,
  };
}

export function initialPremium(leg: OptionLeg, spot: number, iv: number, rate: number): number {
  if (leg.premiumMode === "manual") return Math.max(0, leg.premium);
  if (leg.kind === "stock") return spot;
  return blackScholes(spot, leg.strike, Math.max(0, leg.expiryDays) / 365, iv, rate, leg.kind).price;
}

export function legPnlAt(leg: OptionLeg, spot: number, entrySpot: number, targetDays: number, iv: number, rate: number): number {
  const entry = initialPremium(leg, entrySpot, iv, rate);
  const remaining = Math.max(0, leg.expiryDays - targetDays);
  const mark = leg.kind === "stock"
    ? spot
    : remaining === 0
      ? (leg.kind === "call" ? Math.max(spot - leg.strike, 0) : Math.max(leg.strike - spot, 0))
      : blackScholes(spot, leg.strike, remaining / 365, iv, rate, leg.kind).price;
  const side = leg.side === "buy" ? 1 : -1;
  return side * (mark - entry) * leg.lots * leg.lotSize;
}

export function strategyPnl(legs: OptionLeg[], spot: number, entrySpot: number, targetDays: number, iv: number, rate: number): number {
  return legs.reduce((sum, leg) => sum + legPnlAt(leg, spot, entrySpot, targetDays, iv, rate), 0);
}

export interface OptionTemplate { id: string; name: string; description: string; build: (spot: number, expiryDays: number, lotSize: number) => Omit<OptionLeg, "id">[] }
const leg = (side: OptionSide, kind: OptionKind, strike: number, expiryDays: number, lotSize: number, lots = 1): Omit<OptionLeg, "id"> => ({ side, kind, strike, expiryDays, lots, lotSize, premium: 0, premiumMode: "modelled" });
export const OPTION_TEMPLATES: OptionTemplate[] = [
  { id: "straddle", name: "Long straddle", description: "Buy an at-the-money call and put for a large move either way.", build: (s, d, l) => [leg("buy", "call", s, d, l), leg("buy", "put", s, d, l)] },
  { id: "strangle", name: "Long strangle", description: "Buy an out-of-the-money call and put; lower debit, wider breakevens.", build: (s, d, l) => [leg("buy", "call", s * 1.03, d, l), leg("buy", "put", s * 0.97, d, l)] },
  { id: "bull-call", name: "Bull call spread", description: "Buy a call and sell a higher-strike call for a defined-risk bullish view.", build: (s, d, l) => [leg("buy", "call", s, d, l), leg("sell", "call", s * 1.05, d, l)] },
  { id: "bear-put", name: "Bear put spread", description: "Buy a put and sell a lower-strike put for a defined-risk bearish view.", build: (s, d, l) => [leg("buy", "put", s, d, l), leg("sell", "put", s * 0.95, d, l)] },
  { id: "iron-condor", name: "Iron condor", description: "Sell an inner call and put, with farther wings limiting risk.", build: (s, d, l) => [leg("sell", "call", s * 1.05, d, l), leg("buy", "call", s * 1.1, d, l), leg("sell", "put", s * 0.95, d, l), leg("buy", "put", s * 0.9, d, l)] },
  { id: "butterfly", name: "Call butterfly", description: "Buy lower and upper calls and sell two middle calls.", build: (s, d, l) => [leg("buy", "call", s * 0.95, d, l), leg("sell", "call", s, d, l, 2), leg("buy", "call", s * 1.05, d, l)] },
  { id: "covered-call", name: "Covered call", description: "Hold one underlying lot and sell one at-the-money call.", build: (s, d, l) => [leg("buy", "stock", s, d, l), leg("sell", "call", s, d, l)] },
];

export function summarizePayoff(legs: OptionLeg[], spot: number, iv: number, rate: number): { netPremium: number; maxProfit: number | null; maxLoss: number | null; breakevens: number[]; approximateMargin: number } {
  const netPremium = legs.reduce((sum, item) => sum + (item.side === "sell" ? 1 : -1) * initialPremium(item, spot, iv, rate) * item.lots * item.lotSize, 0);
  const maxSpot = Math.max(spot * 2, ...legs.map((item) => item.strike * 2));
  const range = Array.from({ length: 401 }, (_, i) => maxSpot * i / 400);
  const expiry = Math.max(...legs.map((item) => item.expiryDays), 0);
  const pnl = range.map((price) => strategyPnl(legs, price, spot, expiry, iv, rate));
  const breakevens: number[] = [];
  for (let i = 1; i < pnl.length; i++) {
    if ((pnl[i - 1] <= 0 && pnl[i] > 0) || (pnl[i - 1] >= 0 && pnl[i] < 0)) {
      const portion = Math.abs(pnl[i - 1]) / (Math.abs(pnl[i - 1]) + Math.abs(pnl[i]));
      breakevens.push(range[i - 1] + (range[i] - range[i - 1]) * portion);
    }
  }
  const upperSlope = legs.reduce((sum, item) => {
    const signedQty = (item.side === "buy" ? 1 : -1) * item.lots * item.lotSize;
    return sum + (item.kind === "stock" || item.kind === "call" ? signedQty : 0);
  }, 0);
  const maxProfit = upperSlope > 0 ? null : Math.max(...pnl);
  const maxLoss = upperSlope < 0 ? null : Math.max(0, -Math.min(...pnl));
  const approximateMargin = legs.reduce((sum, item) => sum + (item.side === "sell" && item.kind !== "stock" ? Math.max(item.strike * item.lotSize * item.lots * 0.2, initialPremium(item, spot, iv, rate) * item.lotSize * item.lots) : 0), 0);
  return { netPremium, maxProfit, maxLoss, breakevens, approximateMargin };
}
export { LOT_SIZE_PRESETS } from "./charges-presets";

