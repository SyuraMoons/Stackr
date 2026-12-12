"use client";

import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type ISeriesApi,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSession } from "@/components/session";
import { gapPercent, snapToBar, tradeDate, type Bar, type LivePoint, type TradeMark } from "@/lib/chart";

type Mode = "daily" | "live";
const RANGES = [
  { label: "1M", days: 30 },
  { label: "3M", days: 91 },
  { label: "6M", days: 182 },
  { label: "1Y", days: 365 },
  { label: "5Y", days: 1826 },
] as const;

type Legend = { title: string; lines: string[] } | null;

function cssVar(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function usd(value: number | null | undefined): string {
  return value === null || value === undefined ? "–" : `$${value.toFixed(2)}`;
}

/** A TradingView-style chart: daily candles with volume, or the live published and pool price, with the agents' trades marked. */
export function StockChart({ symbol }: { symbol: string }) {
  const { session } = useSession();
  const signedIn = session !== null;
  const [mode, setMode] = useState<Mode>("daily");
  const [range, setRange] = useState<(typeof RANGES)[number]["label"]>("1Y");
  const [bars, setBars] = useState<Bar[] | null>(null);
  const [points, setPoints] = useState<LivePoint[] | null>(null);
  const [trades, setTrades] = useState<TradeMark[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [legend, setLegend] = useState<Legend>(null);
  const host = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);

  // Daily candles once, and live checks now and every minute while the tab is visible.
  useEffect(() => {
    let alive = true;
    fetch(`/api/market/candles?symbol=${encodeURIComponent(symbol)}`)
      .then((r) => r.json())
      .then((body) => {
        if (!alive) return;
        setBars(Array.isArray(body.candles) ? body.candles : []);
        if (body.error) setError(body.error);
      })
      .catch(() => alive && (setBars([]), setError("Daily prices could not be loaded.")));
    const loadLive = () =>
      fetch(`/api/market/series?symbol=${encodeURIComponent(symbol)}`)
        .then((r) => r.json())
        .then((body) => alive && setPoints(Array.isArray(body.points) ? body.points : []))
        .catch(() => alive && setPoints((old) => old ?? []));
    loadLive();
    const timer = setInterval(() => document.visibilityState === "visible" && loadLive(), 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [symbol]);

  // The owner's own trades, only when signed in.
  useEffect(() => {
    if (!signedIn) {
      setTrades([]);
      return;
    }
    let alive = true;
    Promise.all(
      (["gap", "research"] as const).map((agent) =>
        fetch(`/api/wallets/${agent}/fills?symbol=${encodeURIComponent(symbol)}`)
          .then((r) => (r.ok ? r.json() : { trades: [] }))
          .then((body) => (body.trades ?? []) as TradeMark[])
          .catch(() => [] as TradeMark[]),
      ),
    ).then((all) => alive && setTrades(all.flat()));
    return () => {
      alive = false;
    };
  }, [symbol, signedIn]);

  const liveCount = points?.length ?? 0;
  const ready = mode === "daily" ? bars !== null : points !== null;
  const empty = mode === "daily" ? ready && bars!.length === 0 : ready && liveCount < 2;

  const tradesKey = useMemo(() => JSON.stringify(trades), [trades]);

  useEffect(() => {
    const el = host.current;
    if (!el || !ready || empty) return;
    const text = cssVar("--color-text-soft", "#a3acbd");
    const border = cssVar("--color-border", "#2a3342");
    const buy = cssVar("--color-buy", "#7bd8a0");
    const sell = cssVar("--color-sell", "#f09090");
    const accent = cssVar("--color-accent", "#c9d4e8");
    const warn = cssVar("--color-warn", "#e6bd6a");

    const chart = createChart(el, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: "transparent" }, textColor: text, attributionLogo: true },
      grid: { vertLines: { color: border }, horzLines: { color: border } },
      rightPriceScale: { borderColor: border },
      timeScale: { borderColor: border, timeVisible: mode === "live", secondsVisible: false },
      crosshair: { mode: CrosshairMode.Normal },
    });
    chartRef.current = chart;
    let markerSeries: ISeriesApi<"Candlestick"> | ISeriesApi<"Line">;
    const marks: SeriesMarker<Time>[] = [];

    if (mode === "daily") {
      const candles = chart.addSeries(CandlestickSeries, {
        upColor: buy, downColor: sell, borderUpColor: buy, borderDownColor: sell, wickUpColor: buy, wickDownColor: sell,
      });
      candles.setData(bars!.map((b) => ({ time: b.time, open: b.open, high: b.high, low: b.low, close: b.close })));
      const volume = chart.addSeries(HistogramSeries, { priceFormat: { type: "volume" }, priceScaleId: "volume" });
      chart.priceScale("volume").applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
      volume.setData(bars!.map((b) => ({ time: b.time, value: b.volume, color: b.close >= b.open ? `${buy}66` : `${sell}66` })));
      markerSeries = candles;
      const dates = bars!.map((b) => b.time);
      for (const t of trades) {
        const date = snapToBar(tradeDate(t.time), dates);
        if (date) marks.push({ time: date, position: t.side === "buy" ? "belowBar" : "aboveBar", shape: t.side === "buy" ? "arrowUp" : "arrowDown", color: t.agent === "gap" ? accent : warn, text: `${t.agent} ${t.side}` });
      }
      const days = RANGES.find((r) => r.label === range)!.days;
      const last = bars![bars!.length - 1].time;
      const from = new Date(Date.parse(last) - days * 86_400_000).toISOString().slice(0, 10);
      chart.timeScale().setVisibleRange({ from: (dates.find((d) => d >= from) ?? dates[0]) as Time, to: last as Time });
      chart.subscribeCrosshairMove((param) => {
        const bar = param.time ? bars!.find((b) => b.time === param.time) : undefined;
        setLegend(bar ? { title: String(bar.time), lines: [`O ${usd(bar.open)}  H ${usd(bar.high)}  L ${usd(bar.low)}  C ${usd(bar.close)}`, `Volume ${Math.round(bar.volume).toLocaleString()}`] } : null);
      });
    } else {
      const published = chart.addSeries(LineSeries, { color: accent, lineWidth: 2, title: "Published" });
      const pool = chart.addSeries(LineSeries, { color: warn, lineWidth: 2, title: "Pool" });
      const pub = points!.filter((p) => p.published !== null).map((p) => ({ time: p.time as UTCTimestamp, value: p.published as number }));
      published.setData(pub);
      pool.setData(points!.filter((p) => p.pool !== null).map((p) => ({ time: p.time as UTCTimestamp, value: p.pool as number })));
      markerSeries = published;
      const times = pub.map((p) => p.time as number);
      for (const t of trades) {
        const near = times.filter((x) => x <= t.time).pop();
        if (near !== undefined) marks.push({ time: near as UTCTimestamp, position: t.side === "buy" ? "belowBar" : "aboveBar", shape: t.side === "buy" ? "arrowUp" : "arrowDown", color: t.agent === "gap" ? accent : warn, text: `${t.agent} ${t.side}` });
      }
      chart.timeScale().fitContent();
      chart.subscribeCrosshairMove((param) => {
        const point = param.time ? points!.find((p) => p.time === param.time) : undefined;
        setLegend(point ? { title: new Date(point.time * 1000).toLocaleString(), lines: [`Published ${usd(point.published)}  Pool ${usd(point.pool)}`, `Gap ${gapPercent(point.gapBps) ?? "–"}`] } : null);
      });
    }
    marks.sort((a, b) => String(a.time).localeCompare(String(b.time), undefined, { numeric: true }));
    createSeriesMarkers(markerSeries, marks);

    return () => {
      chart.remove();
      chartRef.current = null;
      setLegend(null);
    };
    // tradesKey stands in for trades so the chart only rebuilds when they change.
  }, [mode, range, ready, empty, bars, points, tradesKey]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section className="panel stock-chart" aria-label={`${symbol} price chart`}>
      <div className="panel-head stock-chart-head">
        <div className="segmented" role="group" aria-label="Chart type">
          {(["daily", "live"] as const).map((m) => (
            <button key={m} type="button" className={mode === m ? "seg-on" : undefined} aria-pressed={mode === m} onClick={() => setMode(m)}>
              {m === "daily" ? "Daily" : "Live"}
            </button>
          ))}
        </div>
        {mode === "daily" ? (
          <div className="segmented" role="group" aria-label="Range">
            {RANGES.map((r) => (
              <button key={r.label} type="button" className={range === r.label ? "seg-on" : undefined} aria-pressed={range === r.label} onClick={() => setRange(r.label)}>
                {r.label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <p className="soft stock-chart-note">
        {mode === "daily" ? "Daily prices of the underlying stock, adjusted for splits." : "The published price and the pool price, from each worker check."}
        {signedIn ? " Arrows mark your agents' trades." : ""}
      </p>
      <div className="stock-chart-body">
        {legend ? (
          <div className="stock-chart-legend num" aria-hidden="true">
            <strong>{legend.title}</strong>
            {legend.lines.map((line) => (
              <span key={line}>{line}</span>
            ))}
          </div>
        ) : null}
        {!ready ? (
          <p className="soft stock-chart-empty" role="status">Loading the chart…</p>
        ) : empty ? (
          <p className="soft stock-chart-empty" role="status">
            {mode === "daily" ? (error ?? "No daily prices stored for this stock yet.") : "Live prices start once the worker has run a few checks."}
          </p>
        ) : (
          <div ref={host} className="stock-chart-canvas" />
        )}
      </div>
      {error && mode === "daily" && !empty ? <p className="soft" role="note">{error}</p> : null}
    </section>
  );
}
