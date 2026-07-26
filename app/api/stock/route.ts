import { NextRequest, NextResponse } from "next/server";

const allowedRanges = new Set(["1d", "5d", "14d", "21d", "1mo", "2mo", "3mo", "4mo", "6mo", "9mo", "ytd", "1y", "2y", "3y", "5y", "10y", "max"]);

function yahooParams(range: string) {
  if (range === "1d") return { range: "1d", interval: "5m" };
  if (range === "5d") return { range: "5d", interval: "5m" };
  if (["14d", "21d", "2mo", "4mo", "9mo", "10y"].includes(range)) {
    const days: Record<string, number> = { "14d": 14, "21d": 21, "2mo": 61, "4mo": 122, "9mo": 274, "10y": 3653 };
    const period2 = Math.floor(Date.now() / 1000);
    return { period1: String(period2 - days[range] * 86400), period2: String(period2), interval: range === "10y" ? "1wk" : "1d" };
  }
  const interval = ["5y", "max"].includes(range) ? "1wk" : ["2y", "3y"].includes(range) ? "1d" : "1d";
  return { range, interval };
}

async function fetchChart(symbol: string, range: string) {
  const params = new URLSearchParams({ ...yahooParams(range), events: "history" });
  const response = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?${params}`, {
    headers: { "User-Agent": "Mozilla/5.0" },
    next: { revalidate: range === "1d" || range === "5d" ? 300 : 3600 },
  });
  if (!response.ok) throw new Error("Market data service did not respond.");
  const payload = await response.json() as any;
  const result = payload?.chart?.result?.[0];
  if (!result) throw new Error(payload?.chart?.error?.description || "Symbol not found.");
  return result;
}

export async function GET(request: NextRequest) {
  const symbol = (request.nextUrl.searchParams.get("symbol") || "AAPL").trim().toUpperCase();
  const range = request.nextUrl.searchParams.get("range") || "1d";
  if (!/^[A-Z0-9.^=-]{1,12}$/.test(symbol)) {
    return NextResponse.json({ error: "Enter a valid stock symbol." }, { status: 400 });
  }
  if (!allowedRanges.has(range)) {
    return NextResponse.json({ error: "That time range is not supported." }, { status: 400 });
  }

  try {
    const result = await fetchChart(symbol, range);
    const latestResult = range === "1d" ? result : await fetchChart(symbol, "1d");
    const timestamps: number[] = result.timestamp || [];
    const closes: Array<number | null> = result.indicators?.quote?.[0]?.close || [];
    const points: Array<{ t: number; close: number }> = timestamps.flatMap((t, index) => {
      const close = closes[index];
      return typeof close === "number" && Number.isFinite(close) ? [{ t, close }] : [];
    });
    const latestTimestamps: number[] = latestResult.timestamp || [];
    const latestCloses: Array<number | null> = latestResult.indicators?.quote?.[0]?.close || [];
    const latestPoints: Array<{ t: number; close: number }> = latestTimestamps.flatMap((t, index) => {
      const close = latestCloses[index];
      return typeof close === "number" && Number.isFinite(close) ? [{ t, close }] : [];
    });
    if (points.length < 2) throw new Error("Not enough price history is available.");
    const latestPoint = latestPoints.at(-1);
    if (!latestPoint) throw new Error("The latest closing price is unavailable.");
    if (range !== "1d") {
      const finalPoint = points.at(-1)!;
      if (finalPoint.t >= latestPoint.t) {
        finalPoint.close = latestPoint.close;
      } else {
        points.push(latestPoint);
      }
    }
    const meta = result.meta || {};
    return NextResponse.json({
      symbol: meta.symbol || symbol,
      name: meta.longName || meta.shortName || `${symbol} market price`,
      currency: meta.currency || "USD",
      exchange: meta.fullExchangeName || meta.exchangeName || "MARKET",
      points,
      live: true,
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to load market data." }, { status: 502 });
  }
}
