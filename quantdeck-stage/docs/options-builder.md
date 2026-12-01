# Options builder

The Options tab is a separate what-if workspace. It does not use stock backtest runs,
send orders, or load live option-chain data.

## Prices and Greeks

Modelled option premiums use Black–Scholes with a continuously compounded risk-free rate,
constant implied volatility, and calendar days divided by 365. The builder displays
delta and gamma per underlying unit, theta per calendar day, and vega per one implied-
volatility percentage point. Manual premiums are treated as the entry price; modelled
premiums are recalculated from the current underlying, volatility, and days to expiry.

## Payoff and margin

The expiry line shows intrinsic value less or plus each leg's entry premium. The target
date line estimates each unexpired leg with Black–Scholes. It is a scenario calculator,
not a forecast. Break-evens and bounded max profit/loss are interpolated from a finite
spot range; an unbounded call-side result is marked Unlimited. Approximate margin uses a
simple 20% of short-strike notional floor or premium value. It is not an exchange SPAN
calculation and excludes broker rules and transaction charges.

Lot-size presets are convenience defaults. Contract lots can change; each leg's lot size
is editable and should be checked against the contract being considered.

## Options backtest

The Options backtest subtab reads the selected index candles from the browser cache or
the Yahoo Finance proxy. It models premiums with the same Black–Scholes formula and
user-set constant IV. Entry weekday/time, weekly or monthly expiry weekday, strike step
and strike-selection method are configurable. On daily data, an entry uses that day's
open because time-of-day cannot be represented. On intraday data, entry uses the open of
the first bar at or after the selected time.

Per-leg and combined risk rules check modelled marks at candle close; 0 disables a rule.
Expiry and holiday dates are calendar-based and do not load the exchange holiday schedule.
The margin estimate is not SPAN. Charge rows are applied separately to each modelled
option leg on entry and exit using the selected options charge profile. Every result is
labelled as modelled and does not represent real option-chain prices.

## Options math checks

Compile and run the standalone pure-TypeScript checks from the project root:

```powershell
npx tsc scripts/test-options.ts lib/options.ts --target ES2020 --module commonjs --strict --skipLibCheck --outDir .options-test
node .options-test/scripts/test-options.js
npx tsc scripts/test-options-backtest.ts lib/options-backtest.ts lib/options.ts lib/worker-protocol.ts --target ES2020 --module commonjs --strict --skipLibCheck --outDir .options-test
node .options-test/scripts/test-options-backtest.js
```
