export type VerificationStatus = "Passed" | "Warning" | "Failed";

export interface StrategyConditionSpec {
  description: string;
  /** Exact Python expression expected to occur in the strategy's next() method. */
  code: string;
}

export interface StrategyIndicatorSpec {
  name: string;
  variable: string;
  parameters: Record<string, string | number | boolean | null>;
}

export interface StrategySpecification {
  version: 1;
  entry_conditions: StrategyConditionSpec[];
  exit_conditions: StrategyConditionSpec[];
  indicators: StrategyIndicatorSpec[];
  risk_management: {
    stop_loss?: Record<string, unknown> | number | null;
    take_profit?: Record<string, unknown> | number | null;
    trailing_stop?: Record<string, unknown> | number | null;
    break_even?: Record<string, unknown> | number | null;
  };
  timeframe?: string | null;
  assumptions?: string[];
}

export interface VerificationIssue {
  severity: "error" | "warning" | "info";
  category: string;
  message: string;
  suggestion?: string;
  line?: number | null;
}

export interface VerificationReport {
  status: VerificationStatus;
  issues: VerificationIssue[];
}

/** Non-cryptographic stale-code marker; it detects edits, it is not a security credential. */
export function strategyCodeFingerprint(code: string): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < code.length; index++) {
    const unit = code.charCodeAt(index);
    first = Math.imul(first ^ unit, 0x01000193);
    second = Math.imul(second ^ (unit + index), 0x85ebca6b);
  }
  return `${code.length.toString(36)}-${(first >>> 0).toString(36)}-${(second >>> 0).toString(36)}`;
}

export function parseStrategySpecification(text: string): StrategySpecification | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== "object") return null;
    const value = parsed as Record<string, unknown>;
    if (value.version !== 1 || !Array.isArray(value.entry_conditions) || !Array.isArray(value.exit_conditions) || !Array.isArray(value.indicators)) return null;
    const isCondition = (item: unknown): item is StrategyConditionSpec => Boolean(item && typeof item === "object" && typeof (item as StrategyConditionSpec).description === "string" && typeof (item as StrategyConditionSpec).code === "string");
    const isIndicator = (item: unknown): item is StrategyIndicatorSpec => Boolean(item && typeof item === "object" && typeof (item as StrategyIndicatorSpec).name === "string" && typeof (item as StrategyIndicatorSpec).variable === "string" && (item as StrategyIndicatorSpec).parameters && typeof (item as StrategyIndicatorSpec).parameters === "object" && !Array.isArray((item as StrategyIndicatorSpec).parameters));
    if (!value.entry_conditions.every(isCondition) || !value.exit_conditions.every(isCondition) || !value.indicators.every(isIndicator)) return null;
    if (!value.risk_management || typeof value.risk_management !== "object" || Array.isArray(value.risk_management)) return null;
    return value as unknown as StrategySpecification;
  } catch { return null; }
}

export function failedVerification(message: string): VerificationReport {
  return { status: "Failed", issues: [{ severity: "error", category: "verification", message, suggestion: "Ask Groq to return a complete strategy and version 1 JSON specification, then verify it again." }] };
}
