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
  "2y": 5690,
  "3y": 7120,
  "5y": 9490,
};

function yahooParams(range: string) {
  if (range === "1d") return { range: "1d", interval: "5m" };
  if (range === "5d") return { range: "5d", interval: "5m" };
  if (range === "1mo") return { range: "1mo", interval: "5m" };
  if (range === "max") return { period1: "0", period2: String(Math.floor(Date.now() / 1000)), interval: "1d" };
  if (["3mo", "6mo", "ytd", "1y"].includes(range)) return { range, interval: "1h" };
  if (["2y", "3y", "5y", "10y"].includes(range)) return { range, interval: "1d" };
  if (["14d", "21d", "2mo", "4mo", "9mo"].includes(range)) {
    const days: Record<string, number> = { "14d": 14, "21d": 21, "2mo": 61, "4mo": 122, "9mo": 274 };
    const period2 = Math.floor(Date.now() / 1000);
    const interval = ["14d", "21d"].includes(range) ? "5m" : "1h";
    return { period1: String(period2 - days[range] * 86400), period2: String(period2), interval };
  }
  return { range, interval: "1wk" };
}

type ChartPoint = { t: number; close: number; ma50?: number; ma200?: number };
type DailyBar = { t: number; open: number; high: number; low: number; median: number; close: number };

function resamplePoints(points: ChartPoint[], target: number) {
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

function dailyBars(result: any): DailyBar[] {
  const timestamps: number[] = result.timestamp || [];
  const quote = result.indicators?.quote?.[0] || {};
  const samples = timestamps.flatMap((t, index) => {
    const values = [quote.open?.[index], quote.high?.[index], quote.low?.[index], quote.close?.[index]];
    if (!values.every((value) => typeof value === "number" && Number.isFinite(value))) return [];
    const [open, high, low, close] = values as number[];
    return [{ t, open, high, low, close }];
  });
  const grouped = new Map<string, typeof samples>();
  for (const sample of samples) {
    const day = new Date(sample.t * 1000).toISOString().slice(0, 10);
    grouped.set(day, [...(grouped.get(day) || []), sample]);
  }
  return [...grouped.values()].map((day) => {
    const open = day[0].open;
    const high = Math.max(...day.map((sample) => sample.high));
    const low = Math.min(...day.map((sample) => sample.low));
    const close = day.at(-1)!.close;
    const ordered = [open, high, low, close].sort((a, b) => a - b);
    return { t: day.at(-1)!.t, open, high, low, median: (ordered[1] + ordered[2]) / 2, close };
  });
}

function latestDailyBar(result: any): DailyBar | null {
  const timestamps: number[] = result.timestamp || [];
  const quote = result.indicators?.quote?.[0] || {};
  const samples = timestamps.flatMap((t, index) => {
    const open = quote.open?.[index];
    const high = quote.high?.[index];
    const low = quote.low?.[index];
    const close = quote.close?.[index];
    return [open, high, low, close].every((value) => typeof value === "number" && Number.isFinite(value))
      ? [{ t, open, high, low, close }]
      : [];
  });
  if (!samples.length) return null;
  const open = samples[0].open;
  const high = Math.max(...samples.map((sample) => sample.high));
  const low = Math.min(...samples.map((sample) => sample.low));
  const close = samples.at(-1)!.close;
  const ordered = [open, high, low, close].sort((a, b) => a - b);
  return { t: samples.at(-1)!.t, open, high, low, median: (ordered[1] + ordered[2]) / 2, close };
}

function mergeLatestBar(bars: DailyBar[], latest: DailyBar) {
  const merged = [...bars];
  const last = merged.at(-1);
  const sameDay = last && new Date(last.t * 1000).toISOString().slice(0, 10) === new Date(latest.t * 1000).toISOString().slice(0, 10);
  if (sameDay) merged[merged.length - 1] = latest;
  else if (!last || latest.t > last.t) merged.push(latest);
  return merged;
}

function movingAverageSeries(bars: DailyBar[]) {
  let sum50 = 0;
  let sum200 = 0;
  return bars.map((bar, index) => {
    sum50 += bar.close;
    sum200 += bar.close;
    if (index >= 50) sum50 -= bars[index - 50].close;
    if (index >= 200) sum200 -= bars[index - 200].close;
    return {
      t: bar.t,
      ma50: sum50 / Math.min(index + 1, 50),
      ma200: sum200 / Math.min(index + 1, 200),
    };
  });
}

function addMovingAverages(points: ChartPoint[], series: ReturnType<typeof movingAverageSeries>) {
  let seriesIndex = 0;
  return points.map((point) => {
    while (seriesIndex + 1 < series.length && series[seriesIndex + 1].t <= point.t) seriesIndex += 1;
    const average = series[seriesIndex];
    return average && average.t <= point.t
      ? { ...point, ma50: average.ma50, ma200: average.ma200 }
      : point;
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
    const resultRequest = fetchChart(symbol, range);
    const historyRequest = range === "max" ? resultRequest : fetchChart(symbol, "max");
    const [result, latestResult, historyResult] = await Promise.all([
      resultRequest,
      fetchChart(symbol, "1d"),
      historyRequest,
    ]);
    const timestamps: number[] = result.timestamp || [];
    const closes: Array<number | null> = result.indicators?.quote?.[0]?.close || [];
    const points: ChartPoint[] = timestamps.flatMap((t, index) => {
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
    const currentDailyBar = latestDailyBar(latestResult);
    if (!currentDailyBar) throw new Error("The latest daily prices are unavailable.");
    const averageBars = mergeLatestBar(dailyBars(historyResult), currentDailyBar);
    const averageSeries = movingAverageSeries(averageBars);
    let chartPoints: ChartPoint[];
    if (range === "10y" || range === "max") {
      const bars = mergeLatestBar(dailyBars(result), currentDailyBar);
      chartPoints = bars.flatMap((bar) => [
        { t: bar.t, close: bar.open },
        { t: bar.t + 1, close: bar.high },
        { t: bar.t + 2, close: bar.low },
        { t: bar.t + 3, close: bar.median },
        { t: bar.t + 4, close: bar.close },
      ]);
    } else {
      chartPoints = targetPointCounts[range]
        ? resamplePoints(points, targetPointCounts[range])
        : points;
    }
    chartPoints = addMovingAverages(chartPoints, averageSeries);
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
