"""Static verification for AI-generated QuantDeck strategies.

This module only parses source with ``ast``. It never compiles or executes the
strategy being inspected. Keep the supported syntax deliberately narrow.
"""

import ast
import json


INDICATORS = {
    "ema": ["source", "period"], "sma": ["source", "period"], "wma": ["source", "period"],
    "rsi": ["source", "period"], "macd": ["source", "fast", "slow", "signal"],
    "atr": ["high", "low", "close", "period"],
    "supertrend": ["high", "low", "close", "period", "multiplier"],
    "vwap": ["high", "low", "close", "volume", "session"],
    "bollinger": ["source", "period", "deviations"],
    "stoch": ["high", "low", "close", "period", "smooth"],
    "adx": ["high", "low", "close", "period"],
    "donchian": ["high", "low", "period"],
    "highest": ["source", "period"], "lowest": ["source", "period"],
}
SAFE_CALLS = {
    "Param", "crossover", "crossunder", "len", "abs", "min", "max", "round",
    "int", "float", "bool", "str", "range", "enumerate", "sum", "any", "all",
    "math.isnan", "math.isfinite", "math.floor", "math.ceil",
    "np.isnan", "np.isfinite", "np.where", "np.maximum", "np.minimum",
} | set(INDICATORS)
SAFE_METHODS = {"self.I", "self.buy", "self.sell", "self.cancel_all", "self.log", "self.position.close", "self.resample"}
DANGEROUS_CALLS = {
    "exec", "eval", "open", "compile", "__import__", "globals", "locals", "vars",
    "getattr", "setattr", "delattr", "input", "breakpoint",
}
BLOCKED_NODES = (ast.Import, ast.ImportFrom, ast.Global, ast.Nonlocal, ast.With, ast.AsyncWith,
                 ast.AsyncFunctionDef, ast.Await, ast.Yield, ast.YieldFrom, ast.Try, ast.Raise,
                 ast.For, ast.AsyncFor, ast.While, ast.Delete, ast.Assert, ast.ListComp,
                 ast.SetComp, ast.DictComp, ast.GeneratorExp, ast.Lambda)
PARAMETER_ALIASES = {"period": ("period", "n", "length", "window"), "multiplier": ("multiplier", "mult", "k"),
                     "deviations": ("deviations", "k"), "smooth": ("smooth", "d")}


def _issue(items, severity, category, message, suggestion=None, line=None):
    item = {"severity": severity, "category": category, "message": message}
    if suggestion:
        item["suggestion"] = suggestion
    if line is not None:
        item["line"] = line
    items.append(item)


def _dotted(node):
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        parent = _dotted(node.value)
        return (parent + "." if parent else "") + node.attr
    return ""


def _literal(node, param_defaults):
    try:
        return ast.literal_eval(node)
    except (ValueError, TypeError):
        if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Attribute):
            if _dotted(node.value) == "self.p":
                return param_defaults.get(node.attr, _UNKNOWN)
        return _UNKNOWN


_UNKNOWN = object()


def _params_from_class(strategy_class):
    defaults = {}
    for statement in strategy_class.body:
        if not isinstance(statement, ast.Assign) or len(statement.targets) != 1:
            continue
        if not isinstance(statement.targets[0], ast.Name) or statement.targets[0].id != "params":
            continue
        if not isinstance(statement.value, ast.Dict):
            continue
        for key_node, value_node in zip(statement.value.keys, statement.value.values):
            if not isinstance(key_node, ast.Constant) or not isinstance(key_node.value, str):
                continue
            if not isinstance(value_node, ast.Call) or _dotted(value_node.func) != "Param":
                continue
            if value_node.args:
                defaults[key_node.value] = _literal(value_node.args[0], {})
    return defaults


def _condition_present(expression, next_method, rule_kind):
    try:
        required = ast.parse(expression, mode="eval").body
    except SyntaxError:
        return False, "The condition expression in the JSON specification is not valid Python."
    fingerprint = ast.dump(required, include_attributes=False)
    for branch in (node for node in ast.walk(next_method) if isinstance(node, ast.If)):
        if not any(ast.dump(node, include_attributes=False) == fingerprint for node in ast.walk(branch.test)):
            continue
        calls = {_dotted(node.func) for node in ast.walk(ast.Module(body=branch.body, type_ignores=[])) if isinstance(node, ast.Call)}
        if rule_kind == "entry" and calls.intersection({"self.buy", "self.sell"}):
            return True, None
        if rule_kind == "exit" and calls.intersection({"self.position.close", "self.buy", "self.sell"}):
            return True, None
    return False, None


def _parameter_value(call, parameter_name, signature, defaults):
    aliases = PARAMETER_ALIASES.get(parameter_name, (parameter_name,))
    keyword_value = next((kw.value for kw in call.keywords if kw.arg in aliases), None)
    if keyword_value is not None:
        return _literal(keyword_value, defaults)
    positions = [signature.index(alias) for alias in aliases if alias in signature]
    # call.args[0] is the indicator function; source arguments follow it.
    for position in positions:
        argument_index = position + 1  # call.args[0] is the indicator function
        if argument_index < len(call.args):
            return _literal(call.args[argument_index], defaults)
    return _UNKNOWN


def _parameter_node(call, parameter_name, signature):
    aliases = PARAMETER_ALIASES.get(parameter_name, (parameter_name,))
    keyword_value = next((kw.value for kw in call.keywords if kw.arg in aliases), None)
    if keyword_value is not None:
        return keyword_value
    positions = [signature.index(alias) for alias in aliases if alias in signature]
    for position in positions:
        argument_index = position + 1
        if argument_index < len(call.args):
            return call.args[argument_index]
    return None


def verify_strategy(code, specification_json):
    """Return a JSON report with status Passed, Warning, or Failed."""
    issues = []
    try:
        specification = json.loads(specification_json) if isinstance(specification_json, str) else specification_json
    except (ValueError, TypeError):
        specification = None
    if not isinstance(specification, dict) or specification.get("version") != 1:
        _issue(issues, "error", "specification", "A valid strategy specification (version 1) is required.",
               "Ask Groq to return a complete <strategy_spec> JSON block with version 1.")
        return json.dumps({"status": "Failed", "issues": issues})

    try:
        tree = ast.parse(code)
    except (SyntaxError, ValueError, TypeError) as error:
        _issue(issues, "error", "syntax", "Python syntax is invalid: " + str(error),
               "Ask Groq to correct the syntax while preserving the strategy rules.", getattr(error, "lineno", None))
        return json.dumps({"status": "Failed", "issues": issues})

    for node in ast.walk(tree):
        if isinstance(node, BLOCKED_NODES):
            _issue(issues, "error", "unsupported operation", "Unsupported Python operation: " + type(node).__name__ + ".",
                   "Use only synchronous strategy methods and the documented QuantDeck API.", getattr(node, "lineno", None))
        if isinstance(node, ast.Attribute) and node.attr.startswith("_"):
            _issue(issues, "error", "prohibited operation", "Private or dunder attribute access is prohibited: " + node.attr + ".",
                   "Remove private attribute access and use documented strategy fields.", getattr(node, "lineno", None))
        if isinstance(node, ast.Name) and node.id.startswith("__"):
            _issue(issues, "error", "prohibited operation", "Dunder name access is prohibited: " + node.id + ".",
                   "Remove Python internals and use documented strategy fields.", getattr(node, "lineno", None))
        if isinstance(node, ast.Call):
            name = _dotted(node.func)
            if name in DANGEROUS_CALLS or name.startswith("builtins."):
                _issue(issues, "error", "prohibited operation", "Prohibited Python call detected: " + name + ".",
                       "Remove dynamic execution, file access, and reflection calls.", getattr(node, "lineno", None))
            elif name not in SAFE_CALLS and name not in SAFE_METHODS:
                _issue(issues, "error", "unsupported operation", "Call is outside the verified QuantDeck subset: " + (name or "dynamic call") + ".",
                       "Use only documented indicators, Param, and strategy order methods.", getattr(node, "lineno", None))

    classes = [node for node in tree.body if isinstance(node, ast.ClassDef)
               and any(_dotted(base) == "BaseStrategy" for base in node.bases)]
    for statement in tree.body:
        is_docstring = isinstance(statement, ast.Expr) and isinstance(statement.value, ast.Constant) and isinstance(statement.value.value, str)
        if not isinstance(statement, ast.ClassDef) and not is_docstring:
            _issue(issues, "error", "unsupported operation", "Only a BaseStrategy class and an optional module docstring are allowed at file scope.",
                   "Move strategy logic into init() or next() and remove module-level statements.", getattr(statement, "lineno", None))
        elif isinstance(statement, ast.ClassDef) and statement not in classes:
            _issue(issues, "error", "unsupported operation", "Additional classes outside the strategy class are not supported.",
                   "Keep the Python file limited to one BaseStrategy subclass.", getattr(statement, "lineno", None))
    if len(classes) != 1:
        _issue(issues, "error", "strategy structure", "The code must define exactly one direct BaseStrategy subclass.",
               "Keep one class that inherits from BaseStrategy.")
        strategy_class = classes[-1] if classes else None
    else:
        strategy_class = classes[0]

    methods = {node.name: node for node in strategy_class.body if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))} if strategy_class else {}
    if "__init__" in methods:
        _issue(issues, "error", "strategy structure", "Overriding __init__() is not supported by the QuantDeck engine.",
               "Initialize strategy state in init() instead.", getattr(methods["__init__"], "lineno", None))
    if strategy_class:
        for statement in strategy_class.body:
            is_class_docstring = isinstance(statement, ast.Expr) and isinstance(statement.value, ast.Constant) and isinstance(statement.value.value, str)
            is_params = isinstance(statement, ast.Assign) and len(statement.targets) == 1 and isinstance(statement.targets[0], ast.Name) and statement.targets[0].id == "params"
            if not isinstance(statement, (ast.FunctionDef, ast.AsyncFunctionDef)) and not is_class_docstring and not is_params:
                _issue(issues, "error", "unsupported operation", "Only strategy methods and a literal params dictionary are allowed in the strategy class.",
                       "Move executable logic into init() or next().", getattr(statement, "lineno", None))
    for required in ("init", "next"):
        if required not in methods:
            _issue(issues, "error", "strategy structure", "Required strategy method " + required + "() is missing.",
                   "Define both init() and next() on the BaseStrategy class.")

    defaults = _params_from_class(strategy_class) if strategy_class else {}
    next_method = methods.get("next")
    for group in ("entry_conditions", "exit_conditions"):
        conditions = specification.get(group)
        label = "entry" if group == "entry_conditions" else "exit"
        if not isinstance(conditions, list) or not conditions:
            _issue(issues, "error", "strategy rules", "The specification has no " + label + " conditions.",
                   "Specify at least one " + label + " condition or explicitly describe why it is not applicable.")
            continue
        for condition in conditions:
            if not isinstance(condition, dict) or not isinstance(condition.get("code"), str) or not condition["code"].strip():
                _issue(issues, "error", "strategy rules", "A specified " + label + " condition is missing its code expression.",
                       "Return each condition with a description and a Python code expression.")
                continue
            if next_method is None:
                continue
            present, error = _condition_present(condition["code"], next_method, label)
            if error:
                _issue(issues, "error", "strategy rules", error, "Return a valid condition expression matching next().")
            elif not present:
                _issue(issues, "error", "strategy rules", "Missing " + label + " rule: " + str(condition.get("description") or condition["code"]),
                       "Update next() so it contains this exact condition expression.")

    indicator_calls = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and _dotted(node.func) == "self.I" and node.args:
            name = _dotted(node.args[0])
            if name in INDICATORS:
                indicator_calls.append((name, node))
    for indicator in specification.get("indicators", []) if isinstance(specification.get("indicators"), list) else []:
        if not isinstance(indicator, dict) or not isinstance(indicator.get("name"), str):
            _issue(issues, "error", "indicator", "An indicator entry in the specification is malformed.",
                   "Use indicator objects with name and parameters fields.")
            continue
        name = indicator["name"].lower()
        matches = [call for found, call in indicator_calls if found == name]
        if not matches:
            _issue(issues, "error", "indicator", "Required indicator is missing: " + name + ".",
                   "Register it with self.I(" + name + ", ...) in init().")
            continue
        variable = indicator.get("variable")
        if not isinstance(variable, str) or not variable:
            _issue(issues, "error", "strategy variables", "Indicator " + name + " is missing its required variable name in the specification.",
                   "Include the self.<name> variable assigned by init().")
        else:
            variable_matches = []
            for node in ast.walk(methods.get("init", ast.Module(body=[], type_ignores=[]))):
                if not isinstance(node, ast.Assign) or not any(
                    isinstance(target, ast.Attribute) and _dotted(target) == "self." + variable for target in node.targets
                ):
                    continue
                if isinstance(node.value, ast.Call) and _dotted(node.value.func) == "self.I" and node.value.args and _dotted(node.value.args[0]) == name:
                    variable_matches.append(node.value)
            if not variable_matches:
                _issue(issues, "error", "strategy variables", "Required indicator variable self." + str(variable) + " is missing or is not initialized with " + name + ".",
                       "Assign self." + str(variable) + " = self.I(" + name + ", ...) in init().")
            else:
                matches = variable_matches
        expected = indicator.get("parameters", {})
        if not isinstance(expected, dict):
            _issue(issues, "error", "indicator", "Parameters for " + name + " must be a JSON object.",
                   "Return named indicator parameters in the strategy specification.")
            continue
        signature = INDICATORS[name]
        for parameter_name, expected_value in expected.items():
            if parameter_name in ("source", "high", "low", "close", "volume", "session"):
                wanted = "self.data." + expected_value if expected_value in ("open", "high", "low", "close", "volume", "session") else expected_value
                if not any(_dotted(_parameter_node(call, parameter_name, signature)) == wanted for call in matches):
                    _issue(issues, "error", "indicator parameters", "Indicator " + name + " does not use the specified " + parameter_name + "=" + str(expected_value) + ".",
                           "Use the specified self.data field in its self.I(" + name + ", ...) call.")
                continue
            aliases = PARAMETER_ALIASES.get(parameter_name, (parameter_name,))
            actual_values = [_parameter_value(call, parameter_name, signature, defaults) for call in matches]
            if not any(value is not _UNKNOWN and value == expected_value for value in actual_values):
                _issue(issues, "error", "indicator parameters",
                       "Indicator " + name + " does not use the specified " + parameter_name + "=" + str(expected_value) + ".",
                       "Update its self.I(" + name + ", ...) call or the matching Param default.")

    risk = specification.get("risk_management", {})
    if not isinstance(risk, dict):
        _issue(issues, "error", "risk management", "risk_management must be a JSON object.",
               "Return stop_loss, take_profit, trailing_stop, and break_even fields.")
        risk = {}
    order_calls = [node for node in ast.walk(tree) if isinstance(node, ast.Call) and _dotted(node.func) in ("self.buy", "self.sell")]
    for key, accepted in (("stop_loss", {"sl", "sl_pct"}), ("take_profit", {"tp", "tp_pct"}),
                          ("trailing_stop", {"trail_pct", "trail_atr"}), ("break_even", {"break_even_at_pct"})):
        rule = risk.get(key)
        if rule is None:
            continue
        if isinstance(rule, dict):
            rule_type = str(rule.get("type", "")).lower()
            if key == "stop_loss" and rule_type in ("percent", "percentage", "pct"):
                accepted = {"sl_pct"}
            elif key == "stop_loss" and rule_type in ("price", "absolute"):
                accepted = {"sl"}
            elif key == "take_profit" and rule_type in ("percent", "percentage", "pct"):
                accepted = {"tp_pct"}
            elif key == "take_profit" and rule_type in ("price", "absolute"):
                accepted = {"tp"}
            elif key == "trailing_stop" and rule_type in ("percent", "percentage", "pct"):
                accepted = {"trail_pct"}
            elif key == "trailing_stop" and rule_type in ("atr", "atr_multiple"):
                accepted = {"trail_atr"}
        matching_keywords = [(call, kw) for call in order_calls for kw in call.keywords if kw.arg in accepted]
        if not matching_keywords:
            _issue(issues, "error", "risk management", "Specified " + key.replace("_", " ") + " is missing from buy()/sell().",
                   "Pass the corresponding risk option to self.buy() or self.sell().")
        elif isinstance(rule, dict) and isinstance(rule.get("value"), (int, float)):
            actuals = [_literal(kw.value, defaults) for _, kw in matching_keywords]
            if not any(value is not _UNKNOWN and value == rule["value"] for value in actuals):
                _issue(issues, "error", "risk management", "The " + key.replace("_", " ") + " value does not match the requested value " + str(rule["value"]) + ".",
                       "Set the matching buy()/sell() risk argument or Param default to the specified value.")

    if not any(risk.get(key) is not None for key in ("stop_loss", "take_profit", "trailing_stop", "break_even")):
        _issue(issues, "warning", "risk management", "The strategy specification does not include an explicit stop, target, trailing, or break-even rule.",
               "Review whether you want to add a risk limit before approving this strategy.")

    status = "Failed" if any(item["severity"] == "error" for item in issues) else "Warning" if issues else "Passed"
    if not issues:
        _issue(issues, "info", "verification", "The code syntax, required methods, specified rules, indicators, and requested risk controls passed static checks.")
    return json.dumps({"status": status, "issues": issues})
