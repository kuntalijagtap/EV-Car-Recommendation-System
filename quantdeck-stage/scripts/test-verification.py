"""Focused checks for the non-executing strategy AST verifier."""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "public" / "py"))
import verification


SPEC = {
    "version": 1,
    "entry_conditions": [{"description": "Fast EMA crosses above slow EMA", "code": "crossover(self.fast, self.slow)"}],
    "exit_conditions": [{"description": "Fast EMA crosses below slow EMA", "code": "crossunder(self.fast, self.slow)"}],
    "indicators": [
        {"name": "ema", "variable": "fast", "parameters": {"source": "close", "period": 20}},
        {"name": "ema", "variable": "slow", "parameters": {"source": "close", "period": 50}},
    ],
    "risk_management": {"stop_loss": None, "take_profit": None, "trailing_stop": None, "break_even": None},
    "timeframe": "1d", "assumptions": [],
}

CODE = '''class Strategy(BaseStrategy):
    params = {"period": Param(20, min=2, max=100)}
    def init(self):
        self.fast = self.I(ema, self.data.close, self.p.period)
        self.slow = self.I(ema, self.data.close, 50)
    def next(self):
        if crossover(self.fast, self.slow):
            self.buy()
        if crossunder(self.fast, self.slow):
            self.position.close()
'''


def check(name, expected, actual):
    if expected != actual:
        raise AssertionError(f"{name}: expected {expected!r}, got {actual!r}")
    print("  ok", name)


def report(code=CODE, spec=SPEC):
    return json.loads(verification.verify_strategy(code, json.dumps(spec)))


def main():
    check("matching rules and EMA period produce a risk warning", "Warning", report()["status"])
    check("missing exit condition is detected", "Failed", report(CODE.replace("crossunder(self.fast, self.slow)", "crossunder(self.fast, 30)"))["status"])
    unused_signal = CODE.replace("        if crossover(self.fast, self.slow):\n            self.buy()", "        signal = crossover(self.fast, self.slow)\n        self.buy()")
    check("signal outside an if condition is not accepted", "Failed", report(unused_signal)["status"])
    signal_without_entry = CODE.replace("self.buy()", "self.position.close()")
    check("entry signal must lead to an entry order", "Failed", report(signal_without_entry)["status"])
    wrong_period = json.loads(json.dumps(SPEC)); wrong_period["indicators"][0]["parameters"]["period"] = 21
    check("indicator parameter mismatch fails", "Failed", report(spec=wrong_period)["status"])
    risk_spec = json.loads(json.dumps(SPEC)); risk_spec["risk_management"]["stop_loss"] = {"type": "percent", "value": 2}
    with_stop = CODE.replace("self.buy()", "self.buy(sl_pct=2)")
    check("specified stop-loss value passes", "Passed", report(with_stop, risk_spec)["status"])
    check("stop-loss value mismatch fails", "Failed", report(with_stop.replace("sl_pct=2", "sl_pct=1"), risk_spec)["status"])
    check("invalid Python syntax fails", "Failed", report("class Strategy(BaseStrategy):\n def next(:\n pass")["status"])
    unsafe = CODE.replace("self.buy()", "exec('bad')")
    check("dynamic execution is prohibited", "Failed", report(unsafe)["status"])
    imported = "import os\n" + CODE
    check("module imports are prohibited", "Failed", report(imported)["status"])
    looped = CODE.replace("        if crossover(self.fast, self.slow):", "        for i in range(2):\n            if crossover(self.fast, self.slow):")
    check("unsupported loops are detected", "Failed", report(looped)["status"])
    missing = CODE.replace("    def init(self):\n", "")
    check("required init method is checked", "Failed", report(missing)["status"])
    check("missing structured specification fails", "Failed", report(CODE, {})["status"])
    print("Strategy verification checks passed.")


if __name__ == "__main__":
    main()
