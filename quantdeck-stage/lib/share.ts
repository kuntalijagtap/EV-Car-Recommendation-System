import type { BacktestResult } from "./worker-protocol";
import type { StrategyRecord } from "./db";

const esc = (text: string) => text.replace(/[&<>\"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" })[char]!);
const inr = (value: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(value);

export function downloadTearsheet(strategy: StrategyRecord, result: BacktestResult, meta: { symbol: string; interval: string; ranAt: number }) {
  const m = result.metrics;
  const trades = result.trades.slice(0, 100).map((trade) => `<tr><td>${new Date(trade.entry_ts * 1000).toISOString()}</td><td>${new Date(trade.exit_ts * 1000).toISOString()}</td><td>${esc(trade.side)}</td><td>${trade.qty}</td><td>${inr(trade.net_pnl)}</td><td>${esc(trade.exit_reason)}</td></tr>`).join("");
  const monthly = result.monthly.map((row) => `<tr><td>${row.year}-${String(row.month).padStart(2, "0")}</td><td>${row.ret.toFixed(2)}%</td></tr>`).join("");
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(strategy.name)} — QuantDeck report</title><style>body{font:15px system-ui;max-width:1100px;margin:32px auto;padding:0 18px;color:#172033}h1{margin-bottom:4px}.meta,.note{color:#556}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}.card{border:1px solid #ccd2dd;border-radius:8px;padding:12px}.value{font-size:20px;font-weight:600}table{border-collapse:collapse;width:100%;margin:16px 0}th,td{border-bottom:1px solid #ddd;padding:7px;text-align:left;font-size:13px}th{background:#f4f5f7}</style></head><body><h1>${esc(strategy.name)}</h1><div class="meta">${esc(meta.symbol)} · ${esc(meta.interval)} · ${new Date(meta.ranAt).toLocaleString("en-IN")}</div><p class="note">Historical simulation only; not a promise of returns. This report was generated locally by QuantDeck.</p><div class="grid">${[["Net P&L",inr(m.net_pnl)],["Return",`${m.net_pnl_pct.toFixed(2)}%`],["CAGR",`${m.cagr.toFixed(2)}%`],["Max drawdown",`${m.max_dd_pct.toFixed(2)}%`],["Sharpe",m.sharpe.toFixed(2)],["Trades",String(m.total_trades)],["Win rate",`${m.win_rate.toFixed(1)}%`],["Charges",inr(m.total_charges)]].map(([label,value])=>`<div class="card"><div class="value">${esc(value)}</div><div>${esc(label)}</div></div>`).join("")}</div><h2>Monthly results</h2><table><thead><tr><th>Month</th><th>Return</th></tr></thead><tbody>${monthly}</tbody></table><h2>Trade sample (first 100)</h2><table><thead><tr><th>Entry (UTC)</th><th>Exit (UTC)</th><th>Side</th><th>Qty</th><th>Net P&amp;L</th><th>Exit</th></tr></thead><tbody>${trades}</tbody></table><p class="note">${result.trades.length} trades total; report shows at most 100. Strategy source and credentials are not included.</p></body></html>`;
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const link = document.createElement("a"); link.href = url; link.download = `${strategy.name.replace(/[^\w.-]+/g, "_")}-tearsheet.html`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function createStrategyShareLink(strategy: StrategyRecord) {
  if (/(api[_-]?key|secret|access[_-]?token)\s*[:=]\s*["'][^"']{8,}["']/i.test(strategy.code)) throw new Error("Remove credential-like text from the strategy code before sharing it.");
  const payload = { version: 1, name: strategy.name, code: strategy.code, paramOverrides: strategy.paramOverrides, runConfig: strategy.runConfig, dataConfig: { symbol: strategy.dataConfig.symbol, interval: strategy.dataConfig.interval, rangeDays: strategy.dataConfig.rangeDays, dateMode: strategy.dataConfig.dateMode, fromDate: strategy.dataConfig.fromDate, toDate: strategy.dataConfig.toDate } };
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte);
  const encoded = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${location.origin}${location.pathname}#qd=${encoded}`;
}
