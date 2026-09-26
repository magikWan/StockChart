import { NextRequest, NextResponse } from "next/server";

const allowedRanges = new Set(["1d", "5d", "14d", "21d", "1mo", "2mo", "3mo", "4mo", "6mo", "9mo", "ytd", "1y", "2y", "3y", "5y", "10y", "max"]);

const targetPointCounts: Record<string, number> = {
  "5d": 300, "14d": 600, "21d": 750, "1mo": 900, "2mo": 1350,
  "3mo": 1688, "4mo": 2025, "6mo": 2532, "9mo": 3165, "ytd": 3200,
  "1y": 3798, "2y": 5690, "3y": 7120, "5y": 9490,
};

const rangeDays: Record<string, number> = {
  "1d": 5, "5d": 10, "14d": 14, "21d": 21, "1mo": 31, "2mo": 62,
  "3mo": 93, "4mo": 124, "6mo": 186, "9mo": 279, "1y": 366,
  "2y": 732, "3y": 1098, "5y": 1830, "10y": 3660,
};

type AlpacaBar = { t: string; o: number; h: number; l: number; c: number };
type ChartPoint = { t: number; close: number; ma50?: number; ma200?: number };
type DailyBar = { t: number; open: number; high: number; low: number; median: number; close: number };

function credentials() {
  const key = process.env.ALPACA_API_KEY_ID;
  const secret = process.env.ALPACA_API_SECRET_KEY;
  if (!key || !secret) throw new Error("Alpaca market-data credentials are not configured.");
  return { key, secret };
}

function timeframeFor(range: string) {
  if (["1d", "5d", "14d", "21d", "1mo"].includes(range)) return "1Min";
  if (["2mo", "3mo", "4mo", "6mo", "9mo", "ytd", "1y"].includes(range)) return "5Min";
  if (["2y", "3y"].includes(range)) return "15Min";
  if (range === "5y") return "30Min";
  return "1Day";
}

function rangeStart(range: string, end: Date) {
  if (range === "max") return new Date("2016-01-01T00:00:00.000Z");
  if (range === "ytd") return new Date(Date.UTC(end.getUTCFullYear(), 0, 1));
  return new Date(end.getTime() - (rangeDays[range] || 5) * 86400000);
}

async function alpacaFetch(path: string, params: Record<string, string>) {
  const { key, secret } = credentials();
  const query = new URLSearchParams(params);
  const response = await fetch(`https://data.alpaca.markets${path}?${query}`, {
    headers: {
      "APCA-API-KEY-ID": key,
      "APCA-API-SECRET-KEY": secret,
      "Accept": "application/json",
    },
    cache: "no-store",
  });
  const payload = await response.json() as any;
  if (!response.ok) throw new Error(payload?.message || "Alpaca market data did not respond.");
  return payload;
}

async function fetchBars(symbol: string, timeframe: string, start: Date, end: Date) {
  const bars: AlpacaBar[] = [];
  let pageToken = "";
  do {
    const payload = await alpacaFetch(`/v2/stocks/${encodeURIComponent(symbol)}/bars`, {
      timeframe,
      start: start.toISOString(),
      end: end.toISOString(),
      feed: "sip",
      adjustment: "all",
      sort: "asc",
      limit: "10000",
      ...(pageToken ? { page_token: pageToken } : {}),
    });
    bars.push(...(payload.bars || []));
    pageToken = payload.next_page_token || "";
  } while (pageToken);
  const validBars = bars.filter((bar) => [bar.o, bar.h, bar.l, bar.c].every(Number.isFinite));
  return timeframe === "1Day" ? validBars : validBars.filter(isRegularSession);
}

async function fetchAsset(symbol: string) {
  const { key, secret } = credentials();
  const response = await fetch(`https://paper-api.alpaca.markets/v2/assets/${encodeURIComponent(symbol)}`, {
    headers: {
      "APCA-API-KEY-ID": key,
      "APCA-API-SECRET-KEY": secret,
      "Accept": "application/json",
    },
    cache: "no-store",
  });
  return response.ok ? await response.json() as any : null;
}

function toTimestamp(value: string) {
  return Math.floor(new Date(value).getTime() / 1000);
}

function isRegularSession(bar: AlpacaBar) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(bar.t));
  const value = (type: string) => parts.find((part) => part.type === type)?.value || "";
  const weekday = value("weekday");
  const minutes = Number(value("hour")) * 60 + Number(value("minute"));
  return !["Sat", "Sun"].includes(weekday) && minutes >= 570 && minutes < 960;
}

function dailyBars(bars: AlpacaBar[]): DailyBar[] {
  return bars.map((bar) => {
    const ordered = [bar.o, bar.h, bar.l, bar.c].sort((a, b) => a - b);
    return {
      t: toTimestamp(bar.t), open: bar.o, high: bar.h, low: bar.l,
      median: (ordered[1] + ordered[2]) / 2, close: bar.c,
    };
  });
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

function selectRealPoints(points: ChartPoint[], target?: number) {
  if (!target || points.length <= target) return points;
  return Array.from({ length: target }, (_, index) =>
    points[Math.round((index * (points.length - 1)) / (target - 1))]
  );
}

function mostRecentSession(points: ChartPoint[]) {
  const last = points.at(-1);
  if (!last) return points;
  const date = new Date(last.t * 1000).toISOString().slice(0, 10);
  return points.filter((point) => new Date(point.t * 1000).toISOString().slice(0, 10) === date);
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
    // Alpaca Basic permits consolidated SIP history when the end is at least 15 minutes old.
    const end = new Date(Date.now() - 16 * 60000);
    const start = rangeStart(range, end);
    const historyStart = new Date("2016-01-01T00:00:00.000Z");
    const [rangeBars, historyBars, asset] = await Promise.all([
      fetchBars(symbol, timeframeFor(range), start, end),
      fetchBars(symbol, "1Day", historyStart, end),
      fetchAsset(symbol),
    ]);
    if (!rangeBars.length) throw new Error("No Alpaca market data is available for this symbol and range.");
    if (!historyBars.length) throw new Error("Daily history is unavailable for the moving averages.");

    let chartPoints: ChartPoint[];
    if (range === "10y" || range === "max") {
      chartPoints = dailyBars(rangeBars).flatMap((bar) => [
        { t: bar.t, close: bar.open },
        { t: bar.t + 1, close: bar.high },
        { t: bar.t + 2, close: bar.low },
        { t: bar.t + 3, close: bar.median },
        { t: bar.t + 4, close: bar.close },
      ]);
    } else {
      const realPoints = rangeBars.map((bar) => ({ t: toTimestamp(bar.t), close: bar.c }));
      chartPoints = range === "1d"
        ? mostRecentSession(realPoints)
        : selectRealPoints(realPoints, targetPointCounts[range]);
    }

    chartPoints = addMovingAverages(chartPoints, movingAverageSeries(dailyBars(historyBars)));
    return NextResponse.json({
      symbol,
      name: asset?.name || `${symbol} market price`,
      currency: "USD",
      exchange: asset?.exchange || "US MARKET",
      points: chartPoints,
      live: false,
      source: "Alpaca SIP · 15-minute delayed",
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to load market data." }, { status: 502 });
  }
}

// Keep the read-only lookup available to clients that submit the same URL as a POST.
export const POST = GET;
