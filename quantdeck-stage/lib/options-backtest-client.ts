import type { CandleBuffers, OptionsBacktestConfig, OptionsBacktestResult, OptionsWorkerResponse } from "./worker-protocol";
import type { OptionLeg } from "./options";

export interface OptionsBacktestHandle {
  promise: Promise<OptionsBacktestResult>;
  cancel: () => void;
}

export function runOptionsBacktestInWorker(
  buffers: CandleBuffers,
  legs: OptionLeg[],
  config: OptionsBacktestConfig,
  onProgress: (done: number, total: number) => void,
): OptionsBacktestHandle {
  const worker = new Worker(new URL("./options-backtest.worker.ts", import.meta.url), { type: "module" });
  const id = Date.now() + Math.floor(Math.random() * 1000);
  const payloadBuffers: CandleBuffers = {
    ts: buffers.ts.slice(), open: buffers.open.slice(), high: buffers.high.slice(),
    low: buffers.low.slice(), close: buffers.close.slice(), volume: buffers.volume.slice(),
  };
  const promise = new Promise<OptionsBacktestResult>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<OptionsWorkerResponse>) => {
      const message = event.data;
      if (message.id !== id) return;
      if (message.type === "OPTIONS_PROGRESS") onProgress(message.done, message.total);
      else if (message.type === "OPTIONS_RESULT") { worker.terminate(); resolve(message.result); }
      else if (message.type === "OPTIONS_CANCELLED") { worker.terminate(); reject(new Error("Options backtest cancelled")); }
      else if (message.type === "OPTIONS_ERROR") { worker.terminate(); reject(new Error(message.message)); }
    };
    worker.onerror = (event) => { worker.terminate(); reject(new Error(event.message || "Options worker failed")); };
    worker.postMessage({ type: "RUN_OPTIONS_BACKTEST", id, buffers: payloadBuffers, legs, config },
      [payloadBuffers.ts.buffer, payloadBuffers.open.buffer, payloadBuffers.high.buffer, payloadBuffers.low.buffer, payloadBuffers.close.buffer, payloadBuffers.volume.buffer]);
  });
  return {
    promise,
    cancel: () => worker.postMessage({ type: "CANCEL_OPTIONS_BACKTEST", id }),
  };
}
