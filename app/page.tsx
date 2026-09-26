"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";

type Point = { t: number; close: number; ma50?: number; ma200?: number };
type StockData = {
  symbol: string;
  name: string;
  currency: string;
  exchange: string;
  points: Point[];
  live: boolean;
  source?: string;
};

const periods = [
  ["1D", "1d"], ["1W", "5d"], ["2W", "14d"], ["3W", "21d"],
  ["1M", "1mo"], ["2M", "2mo"], ["3M", "3mo"], ["4M", "4mo"],
  ["6M", "6mo"], ["9M", "9mo"], ["YTD", "ytd"], ["1Y", "1y"],
  ["2Y", "2y"], ["3Y", "3y"], ["5Y", "5y"], ["10Y", "10y"], ["ALL", "max"],
] as const;

function money(value: number, currency = "USD") {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    minimumFractionDigits: value >= 1000 ? 0 : 2,
    maximumFractionDigits: value >= 1000 ? 0 : 2,
  }).format(value);
}

function dateLabel(timestamp: number, range: string) {
  const date = new Date(timestamp * 1000);
  if (range === "1d") {
    return date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  if (["5d", "14d", "21d", "1mo", "2mo", "3mo", "4mo"].includes(range)) {
    return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  }
  return date.toLocaleDateString("en-US", { month: "short", year: "2-digit" });
}

function Chart({ data, range }: { data: StockData; range: string }) {
  const width = 1100;
  const height = 430;
  const pad = { top: 28, right: 78, bottom: 42, left: 10 };
  const values = data.points.map((p) => p.close);
  const averageValues = data.points.flatMap((point) => [point.ma50, point.ma200].filter((value): value is number => typeof value === "number"));
  const scaleValues = [...values, ...averageValues];
  const min = Math.min(...scaleValues);
  const max = Math.max(...scaleValues);
  const spread = Math.max(max - min, max * 0.008);
  const low = min - spread * 0.12;
  const high = max + spread * 0.12;
  const x = (i: number) => pad.left + (i / Math.max(values.length - 1, 1)) * (width - pad.left - pad.right);
  const y = (v: number) => pad.top + ((high - v) / (high - low)) * (height - pad.top - pad.bottom);
  const path = data.points.map((p, i) => `${i ? "L" : "M"} ${x(i).toFixed(1)} ${y(p.close).toFixed(1)}`).join(" ");
  const averagePath = (key: "ma50" | "ma200") => data.points
    .map((point, index) => ({ value: point[key], index }))
    .filter((item): item is { value: number; index: number } => typeof item.value === "number")
    .map((item, index) => `${index ? "L" : "M"} ${x(item.index).toFixed(1)} ${y(item.value).toFixed(1)}`)
    .join(" ");
  const ma50Path = averagePath("ma50");
  const ma200Path = averagePath("ma200");
  const overlapTolerance = ((high - low) / (height - pad.top - pad.bottom)) * 1.25;
  const overlapPath = data.points
    .map((point, index) => ({ point, index }))
    .filter(({ point }) =>
      typeof point.ma50 === "number" &&
      typeof point.ma200 === "number" &&
      Math.abs(point.ma50 - point.ma200) <= overlapTolerance
    )
    .map(({ point, index }) => `M ${x(index).toFixed(1)} ${y((point.ma50! + point.ma200!) / 2).toFixed(1)} l 0.01 0`)
    .join(" ");
  const area = `${path} L ${x(data.points.length - 1)} ${height - pad.bottom} L ${x(0)} ${height - pad.bottom} Z`;
  const positive = values.at(-1)! >= values[0];
  const color = positive ? "#29d391" : "#ff6474";
  const yTicks = Array.from({ length: 5 }, (_, i) => low + ((high - low) * i) / 4);
  const xIndices = Array.from({ length: 5 }, (_, i) => Math.round(((data.points.length - 1) * i) / 4));

  return (
    <div className="chart-wrap" aria-label={`${data.symbol} price chart`}>
      <div className="chart-legend" aria-label="Chart series">
        <span className="price-key">PRICE</span>
        <span className="ma50-key">50 DAY MA</span>
        <span className="ma200-key">200 DAY MA</span>
        <span className="overlap-key">MA OVERLAP</span>
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${data.symbol} chart with ${data.points.length} price points`}>
        <defs>
          <linearGradient id="chart-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity=".25" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {yTicks.map((tick) => (
          <g key={tick}>
            <line x1={pad.left} x2={width - pad.right} y1={y(tick)} y2={y(tick)} className="grid-line" />
            <text x={width - pad.right + 14} y={y(tick) + 4} className="axis-label">{money(tick, data.currency)}</text>
          </g>
        ))}
        <line x1={pad.left} x2={width - pad.right} y1={height - pad.bottom} y2={height - pad.bottom} className="axis-line" />
        <line x1={width - pad.right} x2={width - pad.right} y1={pad.top} y2={height - pad.bottom} className="axis-line" />
        <path d={area} fill="url(#chart-fill)" />
        <path d={path} fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        {ma50Path && <path d={ma50Path} fill="none" stroke="#ffbd59" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />}
        {ma200Path && <path d={ma200Path} fill="none" stroke="#5aa7ff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />}
        {overlapPath && <path d={overlapPath} fill="none" stroke="#b76cff" strokeWidth="4.2" strokeLinecap="round" />}
        <circle cx={x(data.points.length - 1)} cy={y(values.at(-1)!)} r="5" fill={color} stroke="#101614" strokeWidth="3" />
        {xIndices.map((index) => (
          <text key={index} x={x(index)} y={height - 12} textAnchor={index === 0 ? "start" : index === data.points.length - 1 ? "end" : "middle"} className="axis-label">
            {dateLabel(data.points[index].t, range)}
          </text>
        ))}
      </svg>
    </div>
  );
}

export default function Home() {
  const [input, setInput] = useState("AAPL");
  const [symbol, setSymbol] = useState("AAPL");
  const [range, setRange] = useState("1d");
  const [data, setData] = useState<StockData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = async (nextSymbol = symbol, nextRange = range) => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(
        `/api/stock?symbol=${encodeURIComponent(nextSymbol)}&range=${nextRange}`,
        { method: "GET", headers: { Accept: "application/json" } },
      );
      const payload = await response.json() as StockData & { error?: string };
      if (!response.ok || payload.error) throw new Error(payload.error || "Unable to load this symbol.");
      setData(payload);
      setSymbol(nextSymbol);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load this symbol.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load("AAPL", "1d"); }, []);

  const stats = useMemo(() => {
    if (!data?.points.length) return null;
    const start = data.points[0].close;
    const last = data.points.at(-1)!.close;
    const change = last - start;
    return { last, change, pct: (change / start) * 100, high: Math.max(...data.points.map((p) => p.close)), low: Math.min(...data.points.map((p) => p.close)) };
  }, [data]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const clean = input.trim().toUpperCase();
    if (!clean) return;
    load(clean, range);
  };

  const selectRange = (nextRange: string) => {
    setRange(nextRange);
    load(symbol, nextRange);
  };

  return (
    <main>
      <header className="topbar">
        <a className="brand" href="#" aria-label="Line Market home">
          <span className="brand-mark"><i /><i /><i /></span>
          <span>LINE<span>MARKET</span></span>
        </a>
        <form onSubmit={submit} className="symbol-form">
          <label htmlFor="symbol">STOCK SYMBOL</label>
          <div>
            <input id="symbol" value={input} onChange={(e) => setInput(e.target.value.toUpperCase())} placeholder="AAPL" autoComplete="off" maxLength={12} />
            <button type="submit" disabled={loading}>DISPLAY</button>
          </div>
        </form>
        <div className="market-status"><span /> MARKET DATA</div>
      </header>

      <section className="workspace">
        <div className="range-row" aria-label="Chart time duration">
          <span>RANGE</span>
          <div className="range-buttons">
            {periods.map(([label, value]) => (
              <button key={value} className={range === value ? "active" : ""} onClick={() => selectRange(value)} disabled={loading}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <article className="stock-card">
          {error ? (
            <div className="error-state">
              <span>SYMBOL NOT FOUND</span>
              <h2>We couldn’t load “{symbol}”</h2>
              <p>{error}</p>
            </div>
          ) : data && stats ? (
            <>
              <div className="quote-head">
                <div>
                  <div className="eyebrow">{data.exchange} · {data.currency} · {data.source || (data.live ? "LIVE SOURCE" : "MARKET DATA")}</div>
                  <h1>{data.symbol}</h1>
                  <p>{data.name}</p>
                </div>
                <div className="quote">
                  <strong>{money(stats.last, data.currency)}</strong>
                  <span className={stats.change >= 0 ? "up" : "down"}>
                    {stats.change >= 0 ? "+" : ""}{money(stats.change, data.currency)} &nbsp; {stats.change >= 0 ? "+" : ""}{stats.pct.toFixed(2)}%
                  </span>
                </div>
              </div>
              {loading ? <div className="loading-chart"><span /></div> : <Chart data={data} range={range} />}
              <div className="stats">
                <div><span>PERIOD HIGH</span><strong>{money(stats.high, data.currency)}</strong></div>
                <div><span>PERIOD LOW</span><strong>{money(stats.low, data.currency)}</strong></div>
                <div><span>DATA POINTS</span><strong>{data.points.length}</strong></div>
                <div><span>LAST UPDATED</span><strong>{new Date(data.points.at(-1)!.t * 1000).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</strong></div>
              </div>
            </>
          ) : (
            <div className="loading-chart"><span /></div>
          )}
        </article>
        <footer><span>LINE MARKET / PRICE TERMINAL</span><span>Prices may be delayed. For informational purposes only.</span></footer>
      </section>
    </main>
  );
}
