import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const YAHOO_HOSTS = [
  "https://query1.finance.yahoo.com/v8/finance/chart/",
  "https://query2.finance.yahoo.com/v8/finance/chart/",
];
const VALID_INTERVALS = new Set(["1m", "5m", "15m", "1h", "1d"]);

type YahooResponse = {
  chart?: {
    error?: { code?: string; description?: string } | null;
    result?: Array<{
      timestamp?: number[];
      meta?: { currency?: string | null };
      indicators?: { quote?: Array<{ open?: Array<number | null>; high?: Array<number | null>; low?: Array<number | null>; close?: Array<number | null>; volume?: Array<number | null> }> };
    }>;
  };
};

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const symbol = params.get("symbol")?.trim();
  const interval = params.get("interval") ?? "1d";
  if (!symbol) return NextResponse.json({ error: "Missing 'symbol' parameter." }, { status: 400 });
  if (!VALID_INTERVALS.has(interval)) return NextResponse.json({ error: `Unsupported interval '${interval}'.` }, { status: 400 });

  const query = new URLSearchParams({ interval, includePrePost: "false", events: "div,splits" });
  const period1 = Number(params.get("period1"));
  const period2 = Number(params.get("period2"));
  if (Number.isFinite(period1) && Number.isFinite(period2) && period1 < period2) {
    query.set("period1", String(Math.floor(period1)));
    query.set("period2", String(Math.ceil(period2)));
  } else {
    query.set("range", params.get("range") ?? "1y");
  }

  try {
    let upstream: Response | null = null;
    for (const host of YAHOO_HOSTS) {
      try {
        upstream = await fetch(`${host}${encodeURIComponent(symbol)}?${query}`, {
          headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json" },
          cache: "no-store",
        });
      } catch {
        upstream = null;
        continue;
      }
      if (upstream.status !== 429) break;
    }
    if (!upstream) return NextResponse.json({ error: "Could not reach Yahoo Finance." }, { status: 502 });
    if (upstream.status === 429) return NextResponse.json({ error: "Yahoo Finance rate limit reached. Wait a minute and retry." }, { status: 429 });

    let body: YahooResponse;
    try { body = await upstream.json() as YahooResponse; }
    catch { return NextResponse.json({ error: "Yahoo Finance returned an invalid response." }, { status: 502 }); }

    const providerError = body.chart?.error;
    if (!upstream.ok || providerError) {
      const description = providerError?.description ?? `Yahoo Finance request failed (HTTP ${upstream.status}).`;
      const notFound = providerError?.code === "Not Found" || upstream.status === 404;
      return NextResponse.json({ error: notFound ? `Symbol '${symbol}' was not found on Yahoo Finance.` : description }, { status: notFound ? 404 : 502 });
    }

    const result = body.chart?.result?.[0];
    const quote = result?.indicators?.quote?.[0];
    if (!result?.timestamp?.length || !quote) return NextResponse.json({ error: `Yahoo Finance returned no ${interval} candles for '${symbol}' in this date range.` }, { status: 404 });

    const out = { symbol, interval, currency: result.meta?.currency ?? null, timestamps: [] as number[], open: [] as number[], high: [] as number[], low: [] as number[], close: [] as number[], volume: [] as number[] };
    for (let i = 0; i < result.timestamp.length; i++) {
      const values = [quote.open?.[i], quote.high?.[i], quote.low?.[i], quote.close?.[i]];
      if (values.some((value) => value == null || !Number.isFinite(value))) continue;
      out.timestamps.push(result.timestamp[i]);
      out.open.push(values[0]!);
      out.high.push(values[1]!);
      out.low.push(values[2]!);
      out.close.push(values[3]!);
      out.volume.push(quote.volume?.[i] ?? 0);
    }
    if (!out.timestamps.length) return NextResponse.json({ error: `Yahoo Finance returned no usable candles for '${symbol}'.` }, { status: 404 });
    return NextResponse.json(out, { headers: { "Cache-Control": "public, max-age=60, stale-while-revalidate=300" } });
  } catch {
    return NextResponse.json({ error: "Could not reach Yahoo Finance. Check your connection and try again." }, { status: 502 });
  }
}
