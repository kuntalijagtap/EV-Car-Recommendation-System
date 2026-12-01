import { blackScholes, initialPremium, legPnlAt, summarizePayoff, type OptionLeg } from "../lib/options";

let passed = 0;
function check(name: string, actual: number | boolean, expected: number | boolean, tolerance = 1e-4) {
  const ok = typeof expected === "boolean" ? actual === expected : typeof actual === "number" && Math.abs(actual - expected) <= tolerance;
  if (!ok) throw new Error(`${name}: expected ${expected}, received ${actual}`);
  passed++;
  console.log(`  ok  ${name}`);
}

const call = blackScholes(100, 100, 1, 0.2, 0.05, "call");
check("ATM call Black–Scholes price", call.price, 10.4506, 0.001);
check("ATM call delta", call.delta, 0.6368, 0.0002);
check("ATM call gamma", call.gamma, 0.01876, 0.00002);
check("ATM call vega per IV point", call.vega, 0.3752, 0.001);

const put = blackScholes(100, 100, 1, 0.2, 0.05, "put");
check("ATM put Black–Scholes price", put.price, 5.5735, 0.001);
check("ATM put delta", put.delta, -0.3632, 0.0002);
check("put-call parity", call.price - put.price, 100 - 100 * Math.exp(-0.05), 0.001);
check("expired call intrinsic value", blackScholes(110, 100, 0, 0.2, 0.05, "call").price, 10);
check("expired put intrinsic value", blackScholes(90, 100, 0, 0.2, 0.05, "put").price, 10);

const buyCall: OptionLeg = { id: "bc", side: "buy", kind: "call", strike: 100, expiryDays: 30, lots: 1, lotSize: 1, premium: 10, premiumMode: "manual" };
const sellCall: OptionLeg = { ...buyCall, id: "sc", side: "sell", strike: 110, premium: 4 };
check("manual premium is used as entry debit", initialPremium(buyCall, 100, 0.2, 0.05), 10);
check("expiry P&L includes entry premium", legPnlAt(buyCall, 120, 100, 30, 0.2, 0.05), 10);
const spread = summarizePayoff([buyCall, sellCall], 100, 0.2, 0.05);
check("bull call spread net debit", spread.netPremium, -6);
check("bull call spread max profit", spread.maxProfit ?? NaN, 4, 0.01);
check("bull call spread max loss", spread.maxLoss ?? NaN, 6, 0.01);
check("bull call spread breakeven", spread.breakevens[0] ?? NaN, 106, 0.1);

console.log(`\n${passed} options checks passed`);
