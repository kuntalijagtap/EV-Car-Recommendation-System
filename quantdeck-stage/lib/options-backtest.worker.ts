import { runOptionsBacktest } from "./options-backtest";
import type { OptionsWorkerRequest, OptionsWorkerResponse } from "./worker-protocol";

type WorkerScope = {
  onmessage: ((event: MessageEvent<OptionsWorkerRequest>) => void) | null;
  postMessage: (message: OptionsWorkerResponse, transfer?: Transferable[]) => void;
};
const scope = self as unknown as WorkerScope;
let activeId = 0;
let cancelRequested = false;

scope.onmessage = (event) => {
  const message = event.data;
  if (message.type === "CANCEL_OPTIONS_BACKTEST") {
    if (message.id === activeId) cancelRequested = true;
    return;
  }
  activeId = message.id;
  cancelRequested = false;
  void runOptionsBacktest(message.buffers, message.legs, message.config, () => cancelRequested, (done, total) => {
    scope.postMessage({ type: "OPTIONS_PROGRESS", id: message.id, done, total });
  }).then((result) => {
    if (result === null) {
      scope.postMessage({ type: "OPTIONS_CANCELLED", id: message.id });
      return;
    }
    scope.postMessage({ type: "OPTIONS_RESULT", id: message.id, result }, [result.ts.buffer, result.equity.buffer]);
  }).catch((error: unknown) => {
    scope.postMessage({ type: "OPTIONS_ERROR", id: message.id, message: error instanceof Error ? error.message : String(error) });
  });
};
