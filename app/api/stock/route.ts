import { NextRequest, NextResponse } from "next/server";

const allowedRanges = new Set(["1d", "5d", "14d", "21d", "1mo", "2mo", "3mo", "4mo", "6mo", "9mo", "ytd", "1y", "2y", "3y", "5y", "10y", "max"]);

const targetPointCounts: Record<string, number> = {
  "14d": 600,
  "21d": 750,
  "1mo": 900,
  "2mo": 1350,
  "3mo": 1688,
  "4mo": 2025,
  "6mo": 2532,
  "9mo": 3165,
  "ytd": 3200,
  "1y": 3798,
  "2y": 4200,
  "3y": 4400,
  "5y": 4800,
  "10y": 5200,
  "max": 6000,
};

function yahooParams(range: string) {
  if (range === "1d") return { range: "1d", interval: "5m" };
  if (range === "5d") return { range: "5d", interval: "5m" };
  if (range === "1mo") return { range: "1mo", interval: "5m" };
  if (["3mo", "6mo", "ytd", "1y"].includes(range)) return { range, interval: "1h" };
  if (["2y", "3y", "5y", "10y"].includes(range)) return { range, interval: "1d" };
  if (["14d", "21d", "2mo", "4mo", "9mo", "10y"].includes(range)) {
    const days: Record<string, number> = { "14d": 14, "21d": 21, "2mo": 61, "4mo": 122, "9mo": 274, "10y": 3653 };
    const period2 = Math.floor(Date.now() / 1000);
    const interval = ["14d", "21d"].includes(range) ? "5m" : "1h";
    return { period1: String(period2 - days[range] * 86400), period2: String(period2), interval };
  }
  return { range, interval: "1wk" };
}

function resamplePoints(points: Array<{ t: number; close: number }>, target: number) {
  if (points.length === target) return points;
  return Array.from({ length: target }, (_, index) => {
    const position = (index * (points.length - 1)) / (target - 1);
    const leftIndex = Math.floor(position);
    const rightIndex = Math.min(Math.ceil(position), points.length - 1);
    const mix = position - leftIndex;
    const left = points[leftIndex];
    const right = points[rightIndex];
    return {
      t: Math.round(left.t + (right.t - left.t) * mix),
      close: left.close + (right.close - left.close) * mix,
    };
  });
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
    const chartPoints = targetPointCounts[range]
      ? resamplePoints(points, targetPointCounts[range])
      : points;
    const meta = result.meta || {};
    return NextResponse.json({
      symbol: meta.symbol || symbol,
      name: meta.longName || meta.shortName || `${symbol} market price`,
      currency: meta.currency || "USD",
      exchange: meta.fullExchangeName || meta.exchangeName || "MARKET",
      points: chartPoints,
      live: true,
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to load market data." }, { status: 502 });
  }
}
