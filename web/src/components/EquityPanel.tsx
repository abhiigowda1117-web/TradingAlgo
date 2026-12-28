import { ColorType, createChart, type Time } from 'lightweight-charts';
import { useEffect, useMemo, useRef } from 'react';
import { inr, pct, signedInr } from '../lib/format';
import type { EquityView } from '../lib/types';
import { useApi } from '../lib/useApi';

const IST = 19_800;
const t = (iso: string) => (Math.floor(Date.parse(iso) / 1000) + IST) as Time;

/** Total P&L, stats and the account's growth curve with a dot for every closed trade (like a trading desk). */
export function EquityPanel({ liveEquity }: { liveEquity?: number | null }) {
  const { data: v } = useApi<EquityView>('/api/equity', 30_000);
  const box = useRef<HTMLDivElement>(null);
  const stats = useMemo(() => {
    if (!v) return null;
    const closed = v.trades.filter((x) => x.pnl !== null && (x.side === 'SELL' || x.side === 'COVER'));
    const wins = closed.filter((x) => x.pnl! > 0).length;
    const last = liveEquity ?? v.points.at(-1)?.equity ?? v.start;
    const pnl = last - v.start;
    const best = closed.reduce((m, x) => Math.max(m, x.pnl!), -Infinity);
    const peak = Math.max(v.start, ...v.points.map((p) => p.equity), last);
    return { closed: closed.length, wins, pnl, roi: pnl / v.start, last, best: Number.isFinite(best) ? best : null, peak, drawdown: peak > 0 ? 1 - last / peak : 0 };
  }, [v, liveEquity]);

  useEffect(() => {
    if (!v || !box.current) return;
    const c = createChart(box.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#8b95b3', fontSize: 10 },
      grid: { vertLines: { visible: false }, horzLines: { color: '#111526' } },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, timeVisible: true },
      localization: { priceFormatter: (x: number) => `₹${Math.round(x).toLocaleString('en-IN')}` },
      handleScroll: false,
      handleScale: false,
    });
    const s = c.addAreaSeries({ lineColor: '#22c55e', topColor: 'rgba(34,197,94,0.35)', bottomColor: 'rgba(34,197,94,0.02)', lineWidth: 2, priceLineVisible: false });
    const closed = v.trades.filter((x) => x.pnl !== null && (x.side === 'SELL' || x.side === 'COVER'));
    const seen = new Map<number, number>();
    if (v.points.length >= 2) for (const p of v.points) seen.set(t(p.time) as number, p.equity);
    else {
      // No recorded history yet: build the curve from the starting money plus each closed trade's result.
      let eq = v.start;
      if (closed.length) seen.set((t(closed[0]!.time) as number) - 60, eq);
      for (const x of closed) seen.set(t(x.time) as number, (eq += x.pnl!));
      for (const p of v.points) seen.set(t(p.time) as number, p.equity);
    }
    if (!seen.size) seen.set(Math.floor(Date.now() / 1000) + IST, v.start);
    const data = [...seen.entries()].sort((a, b) => a[0] - b[0]).map(([time, value]) => ({ time: time as Time, value }));
    s.setData(data);
    // One dot per curve point that had closed trades (their results added up), green for profit, red for loss.
    const times = data.map((d) => d.time as number);
    const byTime = new Map<number, number>();
    for (const x of closed) {
      const k = t(x.time) as number;
      const at = [...times].reverse().find((tt) => tt <= k);
      if (at !== undefined) byTime.set(at, (byTime.get(at) ?? 0) + x.pnl!);
    }
    const marks = [...byTime.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([time, pnl]) => ({ time: time as Time, position: 'aboveBar' as const, color: pnl >= 0 ? '#22c55e' : '#ef4444', shape: 'circle' as const, size: 0.6, text: `${pnl >= 0 ? '+' : ''}${Math.round(pnl)}` }));
    s.setMarkers(marks.length > 40 ? marks.map((m) => ({ ...m, text: '' })) : marks);
    c.timeScale().fitContent();
    return () => c.remove();
  }, [v]);

  return (
    <div className="grid gap-3 md:grid-cols-[minmax(0,15rem)_1fr]">
      <div>
        <div className="text-xs uppercase tracking-wide text-slate-500">Total P&L since the start</div>
        <div className={`text-3xl font-bold tabular-nums ${stats && stats.pnl < 0 ? 'text-down' : 'text-up'}`}>{stats ? signedInr(stats.pnl) : '—'}</div>
        <div className="text-xs text-slate-500">{stats && v ? `${inr(v.start)} → ${inr(stats.last)} · ${stats.roi >= 0 ? '+' : ''}${pct(stats.roi, 2)}` : ''}</div>
        <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
          <div><dt className="text-slate-500">Closed trades</dt><dd className="tabular-nums">{stats?.closed ?? '—'}</dd></div>
          <div><dt className="text-slate-500">Win rate</dt><dd className="tabular-nums">{stats && stats.closed ? pct(stats.wins / stats.closed, 0) : '—'}</dd></div>
          <div><dt className="text-slate-500">Best trade</dt><dd className="tabular-nums text-up">{stats?.best != null ? inr(stats.best) : '—'}</dd></div>
          <div><dt className="text-slate-500">Fall from peak</dt><dd className="tabular-nums text-down">{stats ? pct(-stats.drawdown, 1) : '—'}</dd></div>
        </dl>
        <p className="mt-2 text-[10px] text-slate-600">Paper money · since the account started · after charges</p>
      </div>
      <div ref={box} className="h-44 min-w-0" />
    </div>
  );
}
