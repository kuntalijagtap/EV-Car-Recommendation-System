/* Monte Carlo trade-order reshuffle worker. Keep message names/types aligned with worker-protocol.ts. */
let cancelled = new Set();
self.onmessage = async (event) => {
  const message = event.data;
  if (message.type === "CANCEL_MONTE_CARLO") { cancelled.add(message.id); return; }
  if (message.type !== "RUN_MONTE_CARLO") return;
  const { id, returns, capital, simulations, ruinPct } = message;
  try {
    const sample = returns.slice(0, 2000);
    if (!sample.length) throw new Error("At least one closed trade is required");
    const order = new Int32Array(sample.length);
    const terminal = new Float64Array(simulations);
    const drawdowns = new Float64Array(simulations);
    let ruinCount = 0;
    for (let run = 0; run < simulations; run++) {
      for (let i = 0; i < order.length; i++) order[i] = i;
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        const temp = order[i]; order[i] = order[j]; order[j] = temp;
      }
      let equity = capital, peak = capital, maxDd = 0;
      for (let i = 0; i < order.length; i++) {
        equity += sample[order[i]];
        peak = Math.max(peak, equity);
        maxDd = Math.max(maxDd, peak > 0 ? (peak - equity) / peak * 100 : 100);
      }
      terminal[run] = equity;
      drawdowns[run] = maxDd;
      if (equity <= capital * ruinPct / 100) ruinCount++;
      if (run % 10 === 9) {
        self.postMessage({ type: "MONTE_CARLO_PROGRESS", id, completed: run + 1, total: simulations });
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (cancelled.has(id)) { cancelled.delete(id); self.postMessage({ type: "MONTE_CARLO_CANCELLED", id }); return; }
      }
    }
    self.postMessage({ type: "MONTE_CARLO_RESULT", id, terminal, drawdowns, ruinCount }, [terminal.buffer, drawdowns.buffer]);
  } catch (error) {
    self.postMessage({ type: "MONTE_CARLO_ERROR", id, message: error instanceof Error ? error.message : String(error) });
  }
};
