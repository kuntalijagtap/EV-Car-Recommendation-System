import { QUANTDECK_AI_SYSTEM } from "@/lib/ai-system";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Message = { role: "user" | "assistant"; content: string };
type RequestBody = { model: string; messages: Message[] };

const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 20;
const MAX_BODY_CHARS = 60_000;
const MAX_MESSAGES = 12;
const requestsByClient = new Map<string, number[]>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseBody(value: unknown): RequestBody | null {
  // Groq model IDs may be namespaced (e.g. openai/gpt-oss-20b).
  if (!isRecord(value) || typeof value.model !== "string" || !/^[A-Za-z0-9._:/-]{3,100}$/.test(value.model)) return null;
  if (!Array.isArray(value.messages) || value.messages.length < 1 || value.messages.length > MAX_MESSAGES) return null;
  let totalChars = 0;
  const messages: Message[] = [];
  for (const candidate of value.messages) {
    if (!isRecord(candidate) || (candidate.role !== "user" && candidate.role !== "assistant") || typeof candidate.content !== "string") return null;
    if (candidate.content.length > 20_000) return null;
    totalChars += candidate.content.length;
    messages.push({ role: candidate.role, content: candidate.content });
  }
  if (totalChars > 45_000) return null;
  return { model: value.model, messages };
}

function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin) return true;
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}

function withinRateLimit(request: Request) {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const client = forwarded || request.headers.get("x-real-ip") || "local";
  const now = Date.now();
  const recent = (requestsByClient.get(client) ?? []).filter((timestamp) => now - timestamp < WINDOW_MS);
  if (recent.length >= MAX_REQUESTS_PER_WINDOW) {
    requestsByClient.set(client, recent);
    return false;
  }
  recent.push(now);
  requestsByClient.set(client, recent);
  return true;
}

export function GET() {
  return Response.json({ configured: Boolean(process.env.GROQ_API_KEY?.trim()) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: { message: "Cross-origin requests are not allowed." } }, { status: 403 });
  if (!withinRateLimit(request)) return Response.json({ error: { message: "Too many assistant requests. Wait a minute and try again." } }, { status: 429 });
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) return Response.json({ error: { message: "Set GROQ_API_KEY in .env.local and restart the Next.js server." } }, { status: 503 });

  let rawBody: string;
  try { rawBody = await request.text(); } catch { return Response.json({ error: { message: "Could not read the assistant request." } }, { status: 400 }); }
  if (rawBody.length > MAX_BODY_CHARS) return Response.json({ error: { message: "Assistant request is too large." } }, { status: 413 });
  let parsed: unknown;
  try { parsed = JSON.parse(rawBody) as unknown; } catch { return Response.json({ error: { message: "Invalid JSON request." } }, { status: 400 }); }
  const body = parseBody(parsed);
  if (!body) return Response.json({ error: { message: "Invalid model or message list. Only short text conversations are accepted." } }, { status: 400 });

  const headers: Record<string, string> = { "content-type": "application/json", authorization: `Bearer ${apiKey}` };
  const model = process.env.GROQ_MODEL?.trim() || body.model || "openai/gpt-oss-20b";

  try {
    const upstream = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers,
      signal: request.signal,
      body: JSON.stringify({
        model,
        stream: true,
        max_tokens: 3000,
        messages: [{ role: "system", content: QUANTDECK_AI_SYSTEM }, ...body.messages],
      }),
      cache: "no-store",
    });
    const responseHeaders = new Headers({ "Cache-Control": "no-cache, no-transform" });
    const contentType = upstream.headers.get("content-type");
    if (contentType) responseHeaders.set("Content-Type", contentType);
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    return Response.json({ error: { message: "Could not reach Groq. Check the server network and try again." } }, { status: 502 });
  }
}
