export type AiProvider = "groq";
export interface AiTurn { role: "user" | "assistant"; content: string }
export interface AiProviderRequest {
  model: string;
  messages: AiTurn[];
  signal: AbortSignal;
  onText: (text: string) => void;
}
export interface AiProviderResult { inputTokens: number; outputTokens: number }
export interface AiProviderAdapter {
  id: AiProvider;
  label: string;
  send(request: AiProviderRequest): Promise<AiProviderResult>;
}

type GroqEvent = { choices?: { delta?: { content?: string }; finish_reason?: string | null }[]; usage?: { prompt_tokens?: number; completion_tokens?: number }; error?: { message?: string } };

function statusMessage(status: number, detail: string) {
  if (status === 401 || status === 403) return `${detail || "Groq rejected the API key."} Check that GROQ_API_KEY is an active GroqCloud key.`;
  if (status === 429) return `${detail || "Groq quota or rate limit reached."} Check your GroqCloud account limits and model availability.`;
  if (status === 400) return `Groq rejected the request: ${detail || "check the model name and request settings"}`;
  if (status === 503) return detail || "The server API key is not configured. Add it to .env.local and restart Next.js.";
  if (status === 413) return "Assistant request is too large. Shorten the prompt or turn off optional context.";
  if (status === 502) return "The app server could not reach Groq. Check the server network.";
  if (status >= 500) return `${detail || "Groq is temporarily unavailable."} Try again shortly.`;
  return `Groq request failed (HTTP ${status}).`;
}

const groqAdapter: AiProviderAdapter = {
  id: "groq",
  label: "Groq",
  async send({ model, messages, signal, onText }) {
    const response = await fetch("/api/ai/messages", {
      method: "POST",
      signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model, messages: messages.slice(-12) }),
    });
    if (!response.ok) {
      let detail = "";
      try {
        const body: unknown = await response.json();
        if (body && typeof body === "object" && "error" in body) {
          const error = body.error;
          if (error && typeof error === "object" && "message" in error && typeof error.message === "string") detail = error.message.slice(0, 300);
        }
      } catch { /* response may have no JSON body */ }
      throw new Error(statusMessage(response.status, detail));
    }
    if (!response.body) throw new Error("Groq returned an empty stream. Check your network and try again.");
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let inputTokens = 0;
    let outputTokens = 0;
    const parseEvent = (block: string) => {
      const data = block.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trim()).join("\n");
      if (!data || data === "[DONE]") return;
      let event: GroqEvent;
      try { event = JSON.parse(data) as GroqEvent; } catch { return; }
      if (event.error) throw new Error(event.error.message ?? "Groq stopped the response stream.");
      inputTokens = event.usage?.prompt_tokens ?? inputTokens;
      outputTokens = event.usage?.completion_tokens ?? outputTokens;
      const content = event.choices?.[0]?.delta?.content;
      if (typeof content === "string") onText(content);
    };
    try {
      while (true) {
        const chunk = await reader.read();
        buffer += decoder.decode(chunk.value, { stream: !chunk.done });
        const blocks = buffer.split(/\r?\n\r?\n/);
        buffer = blocks.pop() ?? "";
        for (const block of blocks) parseEvent(block);
        if (chunk.done) break;
      }
      if (buffer.trim()) parseEvent(buffer);
    } catch (error) {
      await reader.cancel().catch(() => undefined);
      if (signal.aborted) throw new Error("Response cancelled.");
      throw error;
    }
    return { inputTokens, outputTokens };
  },
};

const providers: Record<AiProvider, AiProviderAdapter> = { groq: groqAdapter };
export function getAiProvider(id: AiProvider) { return providers[id]; }
