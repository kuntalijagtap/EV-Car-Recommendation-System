"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { storage, type AiChatRecord, type AiSettingsRecord, type StrategyRecord } from "@/lib/db";
import { useStore } from "@/lib/store";
import { TEMPLATES } from "@/lib/example-strategies";
import type { StrategyTemplate } from "@/lib/example-strategies";
import { getAiProvider, type AiTurn } from "@/lib/ai-provider";
import { backtestWorker } from "@/lib/worker-client";
import { STRATEGY_API } from "@/lib/docs";
import type { RunConfig } from "@/lib/worker-protocol";
import { QUANTDECK_AI_SYSTEM } from "@/lib/ai-system";
import { failedVerification, parseStrategySpecification, strategyCodeFingerprint, type StrategySpecification, type VerificationReport } from "@/lib/strategy-verification";
import Markdown from "./Markdown";

const INITIAL_MODEL = "openai/gpt-oss-20b";
const MAX_PROMPT_CHARS = 3000;
const MAX_CODE_CONTEXT = 12000;

type ActionId = "chat" | "explain" | "fix" | "review" | "improve" | "metric" | "build" | "start";
type PendingProposal = { code: string; note: string; specification: StrategySpecification | null; report: VerificationReport; targetStrategyId: string | null } | null;
type SettingProposal = { params: { key: string; value: number | string | boolean }[]; config: { key: "capital" | "slippage_value" | "margin_multiplier" | "risk_free"; value: number }[] };
type CostEstimate = { inputTokens: number; outputTokens: number; usd: number };

function assistantMessage(strategy: StrategyRecord | null, action: ActionId, metric: string, error: string) {
  const name = strategy?.name ?? "the active strategy";
  switch (action) {
    case "chat": return "";
    case "explain": return `Explain the purpose, entry/exit rules, parameters, and main limitations of ${name}.`;
    case "fix": {
      const paramHint = /\bParam\b/.test(error)
        ? "This specific TypeError means a Param declaration object was passed to an indicator. In init(), pass its runtime value such as self.p.fast_ema or self.p.slow_ema to self.I(...), never the Param object or the class params dictionary. Correct every indicator argument that has this bug."
        : "";
      return `FIX THE CURRENT STRATEGY USING THE INCLUDED SOURCE CODE AND ERROR. First state the exact cause in 1-3 short sentences. Then return the ENTIRE corrected strategy as exactly one fenced Python code block. The code block must include the complete class declaration, params, init(), and next() methods as needed; preserve the strategy's original intent and parameters unless the error requires a change. Do not return a patch, diff, isolated function, changed lines, pseudocode, ellipses, or shortened example. Use only the documented QuantDeck API, with no imports or restricted Python built-ins. Read parameter values from self.p.<parameter_name>; Param(...) is a declaration and must not be passed to an indicator. ${paramHint} Make the code syntactically complete and compatible with BaseStrategy so the Validate & Replace Selected Strategy Code button can use it. Error: ${error || "No run error is currently selected; use the included validation error if present."}`;
    }
    case "review": return `Review the included backtest summary. Check sample size, charges as a share of gross profit, drawdown compared with return, exposure, concentration in a few winning trades, intraday history limits, and overfitting after parameter tuning. Explain uncertainty plainly.`;
    case "improve": return `Suggest a few testable improvements to ${name}. Explain tradeoffs and overfitting risks. Do not change anything. If you propose code, show it as a complete Python code block. If you recommend specific parameter or basic run settings, also put only valid recommendations in <quantdeck_changes>{"params":{"param_name":number},"config":{"capital":number,"slippage_value":number,"margin_multiplier":number,"risk_free":number}}</quantdeck_changes>. Omit the marker if you are not proposing changes.`;
    case "metric": return `Explain the ${metric} metric in simple language, what affects it, and what it does not tell me.`;
    case "build": return "Build a new QuantDeck strategy from my idea below. Return a complete Python strategy in one fenced code block and explain each parameter.";
    case "start": return `I am getting started with QuantDeck. Recommend exactly one template from this list for my goal, then describe a learning path. Put its exact name inside <recommended_template>NAME</recommended_template> so I can choose to add it as a new strategy. Template names and descriptions: ${TEMPLATES.map((item) => `${item.name}: ${item.description}`).join(" | ")}. Do not send market data.`;
  }
}

function compactRunSummary(strategy: StrategyRecord | null): string | null {
  const saved = strategy?.lastResult;
  if (!strategy || !saved) return null;
  const metrics = saved.metrics;
  const positivePnl = saved.trades.reduce((sum, trade) => sum + Math.max(0, trade.net_pnl), 0);
  const topFivePnl = saved.trades.map((trade) => Math.max(0, trade.net_pnl)).sort((a, b) => b - a).slice(0, 5).reduce((sum, value) => sum + value, 0);
  const summary = {
    strategyName: strategy.name,
    symbol: saved.symbol,
    interval: saved.interval,
    dateRange: "dates omitted",
    metrics: {
      tradeCount: metrics.total_trades,
      netPnl: metrics.net_pnl,
      netReturnPct: metrics.net_pnl_pct,
      grossPnl: metrics.gross_pnl,
      charges: metrics.total_charges,
      chargesPctOfGross: metrics.charges_pct_of_gross,
      maxDrawdownPct: metrics.max_dd_pct,
      sharpe: metrics.sharpe,
      winRatePct: metrics.win_rate,
      exposurePct: metrics.exposure_pct,
      profitFactor: metrics.profit_factor,
    },
    concentration: { topFiveWinnersShareOfPositiveNetPnlPct: positivePnl > 0 ? topFivePnl / positivePnl * 100 : 0 },
    warnings: saved.warnings.slice(0, 5).map((warning) => warning.slice(0, 180)),
    reviewChecks: [
      metrics.total_trades < 30 ? "small sample: fewer than 30 closed trades" : "trade count included for sample-size review",
      "compare chargesPctOfGross with grossPnl",
      "compare maxDrawdownPct with netReturnPct",
      "review exposurePct and concentration in the top five profitable trades",
      saved.interval !== "1d" ? "intraday history limits can make conclusions less reliable" : "daily candles do not show intraday execution details",
      "after optimizer tuning, treat in-sample results as overfit risk and seek untouched data",
    ],
  };
  return JSON.stringify(summary);
}

function extractCodeProposal(text: string): PendingProposal {
  const blocks = [...text.matchAll(/```(?:python|py)?\s*\n([\s\S]*?)```/gi)];
  const code = blocks.map((block) => block[1].trim()).find((block) =>
    block.length >= 40 && block.length <= 50_000 && /class\s+\w+\s*\(\s*BaseStrategy\s*\)/.test(block),
  );
  if (!code) return null;
  return { code, note: "Review the code and verification report. It is not loaded or run until you approve it.", specification: null, report: failedVerification("Waiting for strategy specification."), targetStrategyId: null };
}

function extractStrategySpecification(text: string): StrategySpecification | null {
  const marker = text.match(/<strategy_spec>([\s\S]*?)<\/strategy_spec>/i);
  return marker ? parseStrategySpecification(marker[1].trim()) : null;
}

function restrictedPythonFeature(code: string): string | null {
  // Check Python constructs, not ordinary words. In particular, `open` is a
  // supported market-data field (`self.data.open`) and must not be rejected.
  const importMatch = code.match(/^\s*(import\s+[^\n]+|from\s+[^\n]+\s+import\s+[^\n]+)/m);
  if (importMatch) return `module import on line ${code.slice(0, importMatch.index).split("\n").length}: ${importMatch[1].trim()}`;
  const builtinMatch = code.match(/(^|[^\w.])(exec|eval|open|compile|__import__|globals|locals|setattr|getattr|delattr)\s*\(/m);
  if (builtinMatch) {
    const start = (builtinMatch.index ?? 0) + builtinMatch[1].length;
    return `restricted function call '${builtinMatch[2]}()' on line ${code.slice(0, start).split("\n").length}`;
  }
  const privateMatch = code.match(/\.__[A-Za-z0-9_]+|__builtins__/i);
  if (privateMatch) return `private Python attribute '${privateMatch[0]}' on line ${code.slice(0, privateMatch.index).split("\n").length}`;
  return null;
}

function extractSettingProposal(text: string, strategy: StrategyRecord | null): SettingProposal | null {
  const match = text.match(/<quantdeck_changes>([\s\S]*?)<\/quantdeck_changes>/i);
  if (!match || !strategy) return null;
  try {
    const parsed: unknown = JSON.parse(match[1]);
    if (!parsed || typeof parsed !== "object") return null;
    const record = parsed as Record<string, unknown>;
    const rawParams = record.params && typeof record.params === "object" ? record.params as Record<string, unknown> : {};
    const params: SettingProposal["params"] = [];
    for (const [key, value] of Object.entries(rawParams)) {
      const spec = strategy.paramSpecs.find((item) => item.key === key);
      if (!spec || !(typeof value === "number" || typeof value === "string" || typeof value === "boolean")) continue;
      if (spec.type === "bool" && typeof value !== "boolean") continue;
      if (["choice", "str"].includes(spec.type) && typeof value !== "string") continue;
      if (["int", "float"].includes(spec.type) && (typeof value !== "number" || !Number.isFinite(value))) continue;
      if (spec.type === "int" && typeof value === "number" && !Number.isInteger(value)) continue;
      if (typeof value === "number" && ((spec.min != null && value < spec.min) || (spec.max != null && value > spec.max))) continue;
      if (spec.type === "choice" && (typeof value !== "string" || !spec.choices?.includes(value))) continue;
      params.push({ key, value });
    }
    const rawConfig = record.config && typeof record.config === "object" ? record.config as Record<string, unknown> : {};
    const config: SettingProposal["config"] = [];
    const allowed = ["capital", "slippage_value", "margin_multiplier", "risk_free"] as const;
    for (const key of allowed) {
      const value = rawConfig[key];
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      if (key === "capital" && value < 1000) continue;
      if (key === "slippage_value" && value < 0) continue;
      if (key === "margin_multiplier" && value < 1) continue;
      if (key === "risk_free" && (value < -0.5 || value > 1)) continue;
      config.push({ key, value });
    }
    return params.length || config.length ? { params, config } : null;
  } catch { return null; }
}

function redactCredentialText(value: string) {
  return value
    .replace(/\b(sk-ant-[A-Za-z0-9_-]{12,}|sk-[A-Za-z0-9_-]{20,})\b/g, "[REDACTED KEY]")
    .replace(/((?:api[_-]?key|secret|access[_-]?token|password)\s*[:=]\s*["'])([^"']+)(["'])/gi, "$1[REDACTED]$3");
}

function friendlyError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (/failed to fetch|network/i.test(message)) return "Could not reach the local QuantDeck AI endpoint. Check the server and network, then retry.";
  if (/cancel/i.test(message)) return "Response stopped. You can send another message when ready.";
  return message;
}

export default function AICopilot() {
  const active = useStore((state) => state.active());
  const activeId = useStore((state) => state.activeId);
  const runError = useStore((state) => state.runError);
  const createStrategy = useStore((state) => state.createStrategy);
  const pushConsole = useStore((state) => state.pushConsole);
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState<AiSettingsRecord | null>(null);
  const [serverKeyReady, setServerKeyReady] = useState(false);
  const [inputRate, setInputRate] = useState(0);
  const [outputRate, setOutputRate] = useState(0);
  const [messages, setMessages] = useState<AiChatRecord[]>([]);
  const [draft, setDraft] = useState("");
  const [includeCode, setIncludeCode] = useState(false);
  const [uploadedStrategy, setUploadedStrategy] = useState<{ name: string; code: string } | null>(null);
  const [includeSummary, setIncludeSummary] = useState(false);
  const [metric, setMetric] = useState("Sharpe ratio");
  const [experience, setExperience] = useState("New to trading");
  const [goal, setGoal] = useState("Learn how strategies work");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copiedCode, setCopiedCode] = useState(false);
  const [validatingProposal, setValidatingProposal] = useState(false);
  const [cost, setCost] = useState<CostEstimate | null>(null);
  const [proposal, setProposal] = useState<PendingProposal>(null);
  const [settingProposal, setSettingProposal] = useState<SettingProposal | null>(null);
  const [suggestedTemplate, setSuggestedTemplate] = useState<StrategyTemplate | null>(null);
  const [action, setAction] = useState<ActionId>("chat");
  const [loadErr, setLoadErr] = useState("");
  const messageEnd = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const partialRef = useRef("");
  const latestMessages = useRef<AiChatRecord[]>([]);
  const autoSendAfterQuickAction = useRef(false);
  const fixSourceRef = useRef<{ code: string; error: string }>({ code: "", error: "" });

  useEffect(() => { latestMessages.current = messages; }, [messages]);

  useEffect(() => {
    let alive = true;
    void storage.getAiSettings().then((saved) => {
      if (!alive) return;
      setSettings(saved ?? null);
      setInputRate(saved?.inputUsdPerMillion ?? 0);
      setOutputRate(saved?.outputUsdPerMillion ?? 0);
    }).catch((cause: unknown) => { if (alive) setLoadErr(cause instanceof Error ? cause.message : "Could not read AI settings from browser storage."); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true;
    void fetch("/api/ai/messages", { cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error("Could not check server AI key status.");
      const value: unknown = await response.json();
      if (alive && value && typeof value === "object" && "configured" in value && typeof value.configured === "boolean") setServerKeyReady(value.configured);
    }).catch((cause: unknown) => { if (alive) setLoadErr(cause instanceof Error ? cause.message : "Could not check server AI key status."); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    let alive = true;
    abortRef.current?.abort();
    setProposal(null); setSettingProposal(null); setSuggestedTemplate(null);
    const chatOwnerId = activeId ?? "general-chat";
    void storage.listAiChat(chatOwnerId).then((history) => { if (alive) setMessages(history); }).catch((cause: unknown) => { if (alive) setLoadErr(cause instanceof Error ? cause.message : "Could not read chat history."); });
    return () => { alive = false; };
  }, [activeId]);

  useEffect(() => { messageEnd.current?.scrollIntoView({ block: "end" }); }, [messages, busy, open]);

  const openAction = useCallback((requested: ActionId) => {
    if (requested === "fix") {
      const state = useStore.getState();
      fixSourceRef.current = {
        code: proposal?.code ?? uploadedStrategy?.code ?? state.active()?.code ?? "",
        error: error || state.runError?.message || "",
      };
    }
    setOpen(true); setAction(requested); setError(""); setProposal(null); setSettingProposal(null); setSuggestedTemplate(null);
    setIncludeCode(requested === "explain" || requested === "fix" || requested === "improve");
    setIncludeSummary(requested === "review");
    autoSendAfterQuickAction.current = true;
    const prompt = assistantMessage(useStore.getState().active(), requested, metric, useStore.getState().runError?.message ?? "");
    setDraft("");
    window.setTimeout(() => setDraft(prompt), 0);
  }, [active, error, metric, proposal, uploadedStrategy]);

  useEffect(() => {
    const listener = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (detail === "fix") openAction("fix");
    };
    window.addEventListener("qd:ai-action", listener);
    return () => window.removeEventListener("qd:ai-action", listener);
  }, [openAction]);

  const estimate = useMemo(() => {
    const contextChars = (includeCode && active ? Math.min(active.code.length, MAX_CODE_CONTEXT) : 0) + (includeSummary ? (compactRunSummary(active)?.length ?? 0) : 0);
    const characters = draft.length + contextChars + messages.slice(-8).reduce((sum, message) => sum + Math.min(message.content.length, 2500), 0) + QUANTDECK_AI_SYSTEM.length;
    const inputTokens = Math.ceil(characters / 4);
    const outputTokens = 3000;
    const usd = (inputTokens * inputRate + outputTokens * outputRate) / 1_000_000;
    return { inputTokens, outputTokens, usd };
  }, [active, draft, includeCode, includeSummary, inputRate, messages, outputRate]);

  const send = async () => {
    if (busy) return;
    if (!serverKeyReady) { setError("Add GROQ_API_KEY to .env.local, then restart the Next.js server."); return; }
    const userText = draft.trim();
    if (!userText) return;
    if (userText.length > MAX_PROMPT_CHARS) { setError(`Keep each message under ${MAX_PROMPT_CHARS.toLocaleString()} characters. CSV files and raw candle uploads are not supported.`); return; }
    const chatOwnerId = activeId ?? "general-chat";
    const contextParts: string[] = [];
    const sourceCode = action === "fix" && fixSourceRef.current.code
      ? fixSourceRef.current.code
      : uploadedStrategy?.code ?? active?.code;
    if (includeCode && sourceCode) {
      const code = redactCredentialText(sourceCode.slice(0, MAX_CODE_CONTEXT));
      contextParts.push(`<strategy_source_untrusted>${code}${sourceCode.length > code.length ? "\n[Source truncated for this request]" : ""}</strategy_source_untrusted>`);
    }
    if (includeSummary) {
      const summary = compactRunSummary(active);
      if (summary) contextParts.push(`<compact_run_summary_untrusted>${summary}</compact_run_summary_untrusted>`);
    }
    if (action === "fix" && runError) contextParts.push(`<run_error_untrusted>${redactCredentialText(`${runError.message.slice(0, 1000)}\n${runError.traceback.slice(0, 2500)}`)}</run_error_untrusted>`);
    if (action === "fix" && fixSourceRef.current.error && fixSourceRef.current.error !== runError?.message) {
      contextParts.push(`<validation_error_untrusted>${redactCredentialText(fixSourceRef.current.error.slice(0, 2500))}</validation_error_untrusted>`);
    }
    if (action === "start") contextParts.push(`<getting_started_profile>${experience}; goal: ${goal}</getting_started_profile>`);
    const apiReference = STRATEGY_API.map((item) => `${item.signature}: ${item.description}`).join("\n");
    contextParts.push(`<quantdeck_api_reference>${apiReference}</quantdeck_api_reference>`);
    const requestText = contextParts.length ? `${userText}\n\nOptional context selected in QuantDeck (no CSV attachments or raw candles):\n${contextParts.join("\n")}` : userText;
    const userRecord: AiChatRecord = { id: crypto.randomUUID(), strategyId: chatOwnerId, role: "user", content: userText, createdAt: Date.now() };
    const priorTurns: AiTurn[] = latestMessages.current.slice(-8).map(({ role, content }) => ({ role, content: content.slice(0, 2500) }));
    const streamTurns: AiTurn[] = [...priorTurns, { role: "user", content: requestText }];
    const callInputTokens = Math.ceil((QUANTDECK_AI_SYSTEM.length + streamTurns.reduce((sum, turn) => sum + turn.content.length, 0)) / 4);
    const callEstimate: CostEstimate = { inputTokens: callInputTokens, outputTokens: 3000, usd: (callInputTokens * inputRate + 3000 * outputRate) / 1_000_000 };
    const provider = getAiProvider(settings?.provider ?? "groq");
    const controller = new AbortController(); abortRef.current = controller; partialRef.current = "";
    setBusy(true); setError(""); setProposal(null); setSettingProposal(null); setCost(callEstimate); setDraft(""); setMessages((current) => [...current, userRecord]);
    await storage.putAiChat(userRecord).catch(() => undefined);
    const assistantRecord: AiChatRecord = { id: crypto.randomUUID(), strategyId: chatOwnerId, role: "assistant", content: "", createdAt: Date.now() };
    setMessages((current) => [...current, assistantRecord]);
    try {
      const usage = await provider.send({
        model: settings?.model || INITIAL_MODEL, messages: streamTurns, signal: controller.signal,
        onText: (text) => {
          partialRef.current += text;
          setMessages((current) => current.map((message) => message.id === assistantRecord.id ? { ...message, content: partialRef.current } : message));
        },
      });
      const reply = partialRef.current.trim();
      let proposalValue = extractCodeProposal(reply);
      const specification = extractStrategySpecification(reply);
      if (proposalValue) {
        proposalValue = { ...proposalValue, targetStrategyId: activeId };
        if (!specification) {
          proposalValue = { ...proposalValue, specification: null, report: failedVerification("Groq did not return a valid version 1 <strategy_spec> JSON block.") };
        } else {
          const report = await backtestWorker.verifyStrategy(proposalValue.code, JSON.stringify(specification));
          proposalValue = { ...proposalValue, specification, report };
        }
      }
      setProposal(proposalValue);
      setSettingProposal(extractSettingProposal(reply, active));
      if (action === "start") {
        const recommendedName = reply.match(/<recommended_template>\s*(.*?)\s*<\/recommended_template>/i)?.[1]?.toLowerCase();
        const recommendation = TEMPLATES.find((template) => template.name.toLowerCase() === recommendedName);
        setSuggestedTemplate(recommendation ?? null);
      }
      const rulesMarker = reply.match(/<strategy_rules>([\s\S]*?)<\/strategy_rules>/i);
      let rulesSummary = "";
      if (rulesMarker) {
        try {
          const rules = JSON.parse(rulesMarker[1]) as Record<string, unknown>;
          rulesSummary = `\n\n**Structured strategy rules**\n\n${Object.entries(rules).map(([key, value]) => `- **${key}:** ${typeof value === "string" ? value : JSON.stringify(value)}`).join("\n")}`;
        } catch { /* leave malformed rule JSON out of the display; Python still requires review */ }
      }
      const specificationSummary = specification
        ? `\n\n**Strategy specification received:** ${specification.entry_conditions.length} entry condition(s), ${specification.exit_conditions.length} exit condition(s), ${specification.indicators.length} indicator(s). The code verification report is shown below.`
        : "";
      const displayReply = reply.replace(/<strategy_spec>[\s\S]*?<\/strategy_spec>/gi, "").replace(/<strategy_rules>[\s\S]*?<\/strategy_rules>/gi, "").replace(/<quantdeck_changes>[\s\S]*?<\/quantdeck_changes>/gi, "\n[Suggested settings are shown for review below.]\n").replace(/<recommended_template>[\s\S]*?<\/recommended_template>/gi, "").trim() + rulesSummary + specificationSummary;
      const updatedRecord = { ...assistantRecord, content: displayReply || "The provider returned an empty answer." };
      setMessages((current) => current.map((message) => message.id === assistantRecord.id ? updatedRecord : message));
      await storage.putAiChat(updatedRecord);
      const roughInputTokens = usage.inputTokens || estimate.inputTokens;
      const roughOutputTokens = usage.outputTokens || Math.ceil(reply.length / 4);
      setCost({ inputTokens: roughInputTokens, outputTokens: roughOutputTokens, usd: (roughInputTokens * inputRate + roughOutputTokens * outputRate) / 1_000_000 });
    } catch (cause) {
      const message = friendlyError(cause);
      setError(message);
      if (partialRef.current) {
        const interrupted = { ...assistantRecord, content: `${partialRef.current}\n\n[Response interrupted]` };
        setMessages((current) => current.map((item) => item.id === assistantRecord.id ? interrupted : item));
        await storage.putAiChat(interrupted).catch(() => undefined);
      } else {
        setMessages((current) => current.filter((item) => item.id !== assistantRecord.id));
      }
    } finally { setBusy(false); abortRef.current = null; }
  };

  useEffect(() => {
    if (!autoSendAfterQuickAction.current || !draft.trim() || busy) return;
    autoSendAfterQuickAction.current = false;
    void send();
    // Quick actions send only after the user explicitly clicks their button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, busy]);

  const clearHistory = async () => {
    await storage.clearAiChat(activeId ?? "general-chat"); setMessages([]); setProposal(null); setCost(null);
  };

  const loadProposal = async () => {
    if (!proposal) return;
    const restrictedFeature = restrictedPythonFeature(proposal.code);
    if (restrictedFeature) {
      setError(`Validation found ${restrictedFeature}. Remove this construct and use the documented QuantDeck API, then click Fix run error for a complete corrected strategy.`);
      return;
    }
    if (!/class\s+\w+\s*\(\s*BaseStrategy\s*\)/.test(proposal.code)) {
      setError("The code must define a class that extends BaseStrategy.");
      return;
    }
    setValidatingProposal(true);
    try {
      if (!proposal.specification) throw new Error("A valid strategy specification is required before code can be approved.");
      const report = await backtestWorker.verifyStrategy(proposal.code, JSON.stringify(proposal.specification));
      setProposal({ ...proposal, report });
      if (report.status === "Failed") {
        setError("Verification failed. This strategy is blocked from loading. Review the issues below and ask Groq to correct this same strategy.");
        return;
      }
      await backtestWorker.extractParams(proposal.code); // Parses with Python AST; it does not execute the strategy.
      const state = useStore.getState();
      const current = state.active();
      if (!current) throw new Error("Select the strategy you want to update before loading this fix.");
      if (current.id !== proposal.targetStrategyId) throw new Error("The selected strategy changed while this proposal was open. Select its original strategy and request verification again.");
      state.approveAiCode(proposal.code, proposal.specification, report);
      await useStore.getState().persistActive();
      await useStore.getState().extractParams();
      const loaded = useStore.getState().active();
      if (!loaded || loaded.code !== proposal.code) throw new Error("QuantDeck could not update the selected strategy code.");
      pushConsole({ ts: Date.now(), level: report.status === "Warning" ? "warn" : "info", msg: `AI strategy ${report.status.toLowerCase()}: reviewed code approved and loaded into '${loaded.name}'. No backtest was started.` });
      useStore.getState().toast("success", `Updated '${loaded.name}' with the validated strategy code`);
      setProposal(null);
      setError("");
      setOpen(false);
    } catch (cause) {
      setError(`Generated Python did not pass syntax validation: ${cause instanceof Error ? cause.message : String(cause)}`);
    } finally { setValidatingProposal(false); }
  };

  const verifyEditedAiStrategy = async () => {
    const current = useStore.getState().active();
    if (!current?.aiApproval) return;
    setValidatingProposal(true);
    setError("");
    try {
      const report = await backtestWorker.verifyStrategy(current.code, JSON.stringify(current.aiApproval.specification));
      setProposal({ code: current.code, note: "Edited AI code must pass verification and receive your approval before it can run.", specification: current.aiApproval.specification, report, targetStrategyId: current.id });
    } catch (cause) {
      setError(`Could not verify the edited strategy: ${cause instanceof Error ? cause.message : String(cause)}`);
    } finally { setValidatingProposal(false); }
  };

  const requestProposalCorrection = () => {
    if (!proposal) return;
    const issueText = proposal.report.issues.filter((issue) => issue.severity !== "info")
      .map((issue) => `- ${issue.message}${issue.suggestion ? ` Suggested correction: ${issue.suggestion}` : ""}`).join("\n");
    const specification = proposal.specification ? JSON.stringify(proposal.specification, null, 2) : "Missing or invalid; regenerate a valid version 1 specification.";
    setUploadedStrategy({ name: "Unapproved strategy proposal", code: proposal.code });
    setIncludeCode(true);
    setAction("build");
    setDraft(`Correct the CURRENT strategy code included in context to resolve every verification issue below. Preserve its existing trading idea, entry/exit intent, indicator choices and risk rules; do not create a different strategy. Return the complete corrected Python strategy and an updated <strategy_spec> JSON block that exactly describes that code. Do not claim the correction is verified; QuantDeck will verify it again.\n\nCurrent specification:\n${specification}\n\nVerification issues:\n${issueText || "No detailed issue was provided."}`);
    setError("");
    // Send the correction immediately; do not leave the user with a prepared
    // prompt that requires them to press Send a second time.
    autoSendAfterQuickAction.current = true;
  };

  const acceptTemplate = () => {
    if (!suggestedTemplate) return;
    createStrategy(suggestedTemplate.name, suggestedTemplate.code);
    setSuggestedTemplate(null);
  };

  const acceptSettings = () => {
    if (!settingProposal) return;
    const state = useStore.getState();
    for (const item of settingProposal.params) state.setParamOverride(item.key, item.value);
    const config: Partial<RunConfig> = {};
    for (const item of settingProposal.config) config[item.key] = item.value;
    if (Object.keys(config).length) state.updateRunConfig(config);
    setSettingProposal(null);
  };

  const copyProposalCode = async () => {
    if (!proposal) return;
    try {
      await navigator.clipboard.writeText(proposal.code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      setError("Clipboard access was blocked. Select the generated code and copy it manually.");
    }
  };
  return <>
    {!open && <button onClick={() => setOpen(true)} className="fixed bottom-5 right-5 z-[80] flex h-11 items-center gap-2 rounded-full border border-accent/70 bg-panel px-4 text-[12px] font-semibold text-accent shadow-xl hover:bg-panel2" aria-label="Open Strategy Assistant">✦ Strategy Assistant</button>}
    {open && <aside className="fixed inset-y-2 right-2 z-[90] flex w-[min(440px,calc(100vw-16px))] flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-2xl" aria-label="Strategy Assistant panel">
      <header className="flex items-center justify-between border-b border-line px-4 py-3"><div><h2 className="text-sm font-semibold">✦ Strategy Assistant</h2><p className="text-[10px] text-dim">Suggestions only · no CSV or candle uploads</p></div><div className="flex gap-2"><button onClick={() => void clearHistory()} disabled={!activeId || busy} className="text-[10px] text-dim hover:text-ink">Clear chat</button><button onClick={() => { abortRef.current?.abort(); setOpen(false); }} aria-label="Close Strategy Assistant" className="px-1 text-lg text-dim hover:text-ink">×</button></div></header>
      <div className="border-b border-line px-3 py-2">
        <div className="mb-1 text-[10px] uppercase tracking-wide text-faint">Quick actions · click to run</div>
        <div className="flex flex-wrap gap-1">{([
          ["chat", "General chat"],
          ["explain", "Explain strategy"], ["review", "Review results"], ["improve", "Suggest improvements"], ["metric", "Explain a metric"], ["build", "Build from an idea"], ["start", "Getting started"],
        ] as [ActionId, string][]).map(([id, label]) => <button key={id} onClick={() => openAction(id)} disabled={busy || (id === "fix" && !runError && !error)} className="rounded border border-line px-2 py-1 text-[10px] text-dim hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-40">{label}</button>)}</div>
      </div>
      {active?.aiApproval && strategyCodeFingerprint(active.code) !== active.aiApproval.codeFingerprint && <div className="border-b border-amber/30 bg-amber/5 px-3 py-2"><p className="mb-1 text-[10px] text-amber">This AI strategy’s code changed after approval. Backtesting is blocked until you verify and approve the edited code.</p><button onClick={() => void verifyEditedAiStrategy()} disabled={validatingProposal} className="h-7 border border-amber/50 px-3 text-[10px] text-amber disabled:opacity-50">{validatingProposal ? "Verifying…" : "Verify current editor code"}</button></div>}
      <div className="border-b border-line px-3 py-2">
        <div className="mb-1 text-[10px] text-faint">What this request can include</div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-dim">
          <label className="flex items-center gap-1"><input type="checkbox" checked={includeCode} onChange={(event) => setIncludeCode(event.target.checked)} />Strategy source</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={includeSummary} onChange={(event) => setIncludeSummary(event.target.checked)} />Compact result summary</label>
          <span className="text-up">CSV and raw candles: never sent</span>
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
        {loadErr && <p className="rounded border border-down/40 bg-down/10 p-2 text-[11px] text-down">{loadErr}</p>}
        {messages.length === 0 && <div className="rounded border border-dashed border-line p-4 text-[11px] leading-relaxed text-dim">Click a quick action to run it, or type a question and press Enter. This chat is saved in this browser for <span className="text-ink">{active?.name ?? "General chat"}</span>. Python file upload is optional; CSV and market-candle rows are not sent.</div>}
        {messages.map((message) => <article key={message.id} className={`rounded-lg p-2.5 ${message.role === "user" ? "ml-7 border border-line bg-panel2" : "mr-2 border border-accent/20 bg-bg"}`}><div className="mb-1 text-[9px] uppercase tracking-wide text-faint">{message.role === "user" ? "You" : "Strategy Assistant"}</div><div className="max-w-none break-words text-[11px] leading-relaxed"><Markdown source={message.content} /></div></article>)}
        {proposal && <section aria-label="Verification and strategy proposal" aria-live="polite" className="rounded-lg border-2 border-accent/60 bg-panel2 p-3 shadow-lg">
          <div className="flex items-center justify-between gap-2"><div><h3 className="text-xs font-bold text-accent">Verification report · AI proposal not applied</h3><span className={`mt-1 inline-flex rounded border px-2 py-0.5 text-[9px] font-semibold ${proposal.report.status === "Passed" ? "border-up/40 bg-up/10 text-up" : proposal.report.status === "Warning" ? "border-amber/40 bg-amber/10 text-amber" : "border-down/40 bg-down/10 text-down"}`}>Status: {proposal.report.status}</span></div><button onClick={() => void copyProposalCode()} className="h-7 shrink-0 border border-line px-2 text-[10px] text-dim hover:border-accent hover:text-accent">{copiedCode ? "Copied ✓" : "Copy code"}</button></div>
          <p className="my-2 text-[10px] text-dim">The assistant only inspected this code. It has not been loaded or run. Review the rules, report, and complete code below.</p>
          {proposal.specification && <div className="mb-2 rounded border border-line bg-bg p-2 text-[10px] text-dim"><b className="text-ink">Entry:</b> {proposal.specification.entry_conditions.map((item) => item.description).join("; ") || "none"}<br /><b className="text-ink">Exit:</b> {proposal.specification.exit_conditions.map((item) => item.description).join("; ") || "none"}<br /><b className="text-ink">Indicators:</b> {proposal.specification.indicators.map((item) => `${item.name}(${Object.entries(item.parameters).map(([key, value]) => `${key}=${value}`).join(", ")})`).join("; ") || "none"}</div>}
          <div className="mb-2 space-y-1">{proposal.report.issues.map((issue, index) => <div key={`${issue.category}-${index}`} className={`rounded border p-2 text-[10px] ${issue.severity === "error" ? "border-down/30 text-down" : issue.severity === "warning" ? "border-amber/30 text-amber" : "border-up/20 text-dim"}`}><b>{issue.category}:</b> {issue.message}{issue.line ? ` (line ${issue.line})` : ""}{issue.suggestion && <div className="mt-0.5 text-dim">Suggested correction: {issue.suggestion}</div>}</div>)}</div>
          <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded border border-accent/30 bg-bg p-2 font-mono text-[9px] text-ink">{proposal.code}</pre>
          <div className="mt-2 flex flex-wrap gap-2">{proposal.report.status !== "Failed" && proposal.specification && <button onClick={() => void loadProposal()} disabled={validatingProposal} className="h-9 bg-accent px-3 text-[11px] font-semibold text-canvas disabled:opacity-50">{validatingProposal ? "Rechecking…" : proposal.report.status === "Warning" ? "Review warning & approve code" : "Approve & load into editor"}</button>}{proposal.report.status === "Failed" && <button onClick={requestProposalCorrection} disabled={busy} className="h-9 border border-amber/60 bg-amber/10 px-3 text-[11px] font-semibold text-amber disabled:opacity-50">{busy ? "Asking Groq to correct…" : "Ask Groq to correct this strategy"}</button>}<button onClick={() => setProposal(null)} className="h-9 border border-line px-3 text-[10px] text-dim">Dismiss</button></div>
        </section>}
        {settingProposal && <section className="rounded-lg border border-accent/50 bg-panel2 p-3"><h3 className="text-[11px] font-semibold text-accent">Review parameter and run-setting suggestions</h3><ul className="my-2 space-y-1 text-[10px] text-ink">{settingProposal.params.map((item) => <li key={`p-${item.key}`}>Parameter <code>{item.key}</code> → <strong>{String(item.value)}</strong></li>)}{settingProposal.config.map((item) => <li key={`c-${item.key}`}>Run setting <code>{item.key}</code> → <strong>{item.value}</strong></li>)}</ul><div className="flex gap-2"><button onClick={acceptSettings} className="h-7 bg-accent px-3 text-[10px] font-medium text-canvas">Accept these settings</button><button onClick={() => setSettingProposal(null)} className="h-7 border border-line px-3 text-[10px] text-dim">Reject</button></div></section>}
        {suggestedTemplate && <section className="rounded-lg border border-accent/50 bg-panel2 p-3"><h3 className="text-[11px] font-semibold text-accent">Suggested starting template: {suggestedTemplate.name}</h3><p className="my-1 text-[10px] text-dim">{suggestedTemplate.description}</p><button onClick={acceptTemplate} className="mt-1 h-7 bg-accent px-3 text-[10px] font-medium text-canvas">Add this as a new strategy</button><button onClick={() => setSuggestedTemplate(null)} className="ml-2 h-7 border border-line px-3 text-[10px] text-dim">Dismiss</button></section>}
        <div ref={messageEnd} />
      </div>
      <div className="border-t border-line p-3">
        {action === "metric" && <label className="mb-2 flex items-center gap-2 text-[10px] text-dim">Metric<select value={metric} onChange={(event) => { setMetric(event.target.value); setDraft(assistantMessage(active, "metric", event.target.value, "")); }} className="border border-line bg-panel px-2 py-1 text-ink">{["Net P&L", "CAGR", "Sharpe ratio", "Sortino ratio", "Calmar ratio", "Maximum drawdown", "Profit factor", "Win rate", "Exposure", "Charges / gross P&L"].map((item) => <option key={item}>{item}</option>)}</select></label>}
        {action === "start" && <div className="mb-2 grid grid-cols-2 gap-2"><label className="text-[10px] text-dim">Experience<select value={experience} onChange={(event) => setExperience(event.target.value)} className="mt-1 block w-full border border-line bg-panel px-2 py-1 text-ink"><option>New to trading</option><option>Some trading experience</option><option>Experienced strategy builder</option></select></label><label className="text-[10px] text-dim">Goal<select value={goal} onChange={(event) => setGoal(event.target.value)} className="mt-1 block w-full border border-line bg-panel px-2 py-1 text-ink"><option>Learn how strategies work</option><option>Explore trend following</option><option>Explore mean reversion</option><option>Build an idea into a strategy</option></select></label></div>}
        <input type="file" accept=".py,text/x-python,text/plain" className="hidden" id="qd-ai-python-upload" onChange={async (event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (!file) return; if (!file.name.toLowerCase().endsWith(".py") || file.size > 100_000) { setError("Choose a Python strategy file (.py) smaller than 100 KB."); return; } try { const code = await file.text(); setUploadedStrategy({ name: file.name, code }); setIncludeCode(true); setError(""); } catch { setError("Could not read that Python file."); } }} />
        <div className="mb-1 flex items-center gap-2"><label htmlFor="qd-ai-python-upload" className="cursor-pointer rounded border border-line px-2 py-1 text-[10px] text-dim hover:border-accent hover:text-accent">Upload existing .py (optional)</label>{uploadedStrategy && <span className="min-w-0 truncate text-[10px] text-accent">{uploadedStrategy.name}<button type="button" onClick={() => setUploadedStrategy(null)} className="ml-1 text-faint hover:text-ink" aria-label="Remove uploaded Python strategy">×</button></span>}<span className="text-[9px] text-faint">Upload only if you want the assistant to modify or explain existing code.</span></div>
        <textarea value={draft} onChange={(event) => setDraft(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void send(); } }} maxLength={MAX_PROMPT_CHARS} rows={3} placeholder="Ask a question or describe a strategy idea…" aria-label="Message the strategy assistant" className="w-full resize-y border border-line bg-bg px-2.5 py-2 text-[11px] text-ink placeholder:text-faint focus:border-accent" />
        <div className="mt-1 flex items-center justify-between gap-2"><span className="text-[9px] text-faint">Enter to send · Shift+Enter for a new line<br />Approx. {estimate.inputTokens.toLocaleString()} input + {estimate.outputTokens.toLocaleString()} output tokens{cost ? ` · ${inputRate > 0 || outputRate > 0 ? `last call ≈ $${cost.usd.toFixed(5)}` : "last call cost unavailable (rates unset)"}` : estimate.usd > 0 ? ` · estimate ≈ $${estimate.usd.toFixed(5)}` : " · add provider rates for cost estimate"}</span><div className="flex gap-1">{busy && <button onClick={() => abortRef.current?.abort()} className="h-9 border border-down px-3 text-[11px] font-medium text-down">Stop</button>}<button onClick={() => void send()} disabled={busy || !draft.trim()} className="h-9 min-w-20 bg-accent px-4 text-[12px] font-bold text-canvas shadow disabled:opacity-50">{busy ? "Thinking…" : "Send"}</button></div></div>
        {error && <p className="mt-2 text-[10px] text-down">{error}</p>}
        <p className="mt-2 text-[9px] text-faint">AI suggestions can be wrong. Backtests are historical simulations, not a promise of returns. The assistant cannot run a backtest or edit a strategy without your approval.</p>
      </div>
    </aside>}
  </>;
}
