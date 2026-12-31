import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ActivityFeed } from '../components/Activity';
import { AccountStrip } from '../components/AccountStrip';
import { DailyGoal } from '../components/DailyGoal';
import { EquityPanel } from '../components/EquityPanel';
import { OrderBookPanel } from '../components/OrderBook';
import { StockChart, type ChartLevel, type ChartMarker } from '../components/StockChart';
import { Badge } from '../components/ui';
import { inr, istTime, tone } from '../lib/format';
import type { EngineStatus, EquityView, IntradayView, Watchlist } from '../lib/types';
import { useApi } from '../lib/useApi';

/** One row of the desk's position table: a daily holding or an intraday trade. */
interface DeskPosition {
  key: string;
  symbol: string;
  side: 'long' | 'short';
  kind: 'Daily' | 'Intraday';
  qty: number;
  entry: number;
  last: number | null;
  pnl: number | null;
  stop: number;
  target: number | null;
  strategy: string;
}

const Panel = ({ title, right, children, className = '' }: { title: React.ReactNode; right?: React.ReactNode; children: React.ReactNode; className?: string }) => (
  <section className={`min-w-0 rounded-xl border border-ink-700 bg-ink-900/80 ${className}`}>
    <header className="flex items-center justify-between gap-2 border-b border-ink-800 px-3 py-2">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-slate-300">{title}</h2>
      {right}
    </header>
    <div className="p-3">{children}</div>
  </section>
);

/**
 * The Live Desk: everything on one screen, laid out like a trading desk. Account P&L with the growth
 * curve, the selected stock's chart with the trade's entry, stop-loss and target, the order book, the
 * live activity log and the open positions.
 */
export function Desk() {
  const { data: e } = useApi<EngineStatus>('/api/engine/status', 15_000);
  const { data: it } = useApi<IntradayView>('/api/intraday', 15_000);
  const { data: wl } = useApi<Watchlist>('/api/watchlist', 300_000);
  const { data: eq } = useApi<EquityView>('/api/equity', 30_000);
  const [picked, setPicked] = useState<string | null>(null);
  const [tab, setTab] = useState<'positions' | 'orders' | 'history'>('positions');

  const positions: DeskPosition[] = useMemo(() => {
    const daily = (e?.positions ?? []).map((p) => {
      const risk = p.initialStop !== undefined ? p.entryPrice - p.initialStop : NaN;
      return {
        key: `d-${p.symbol}`,
        symbol: p.symbol,
        side: 'long' as const,
        kind: 'Daily' as const,
        qty: p.qty,
        entry: p.entryPrice,
        last: p.last,
        pnl: p.pnl,
        stop: p.protectedStop ?? p.stop,
        target: p.strategy === 'ema548' && risk > 0 ? p.entryPrice + 2 * risk : null,
        strategy: p.parking ? 'Spare cash · NIFTY 50 index fund' : p.manual ? 'Manual' : p.strategy === 'ema548' ? 'EMA 5/48 + RSI + MACD' : p.strategy === 'momentum' ? 'Momentum leaders' : p.strategy ? `${p.strategy} (now sold by EMA 5/48 rules)` : '—',
      };
    });
    const intraday = (it?.positions ?? []).map((p) => ({
      key: `i-${p.id}`,
      symbol: p.symbol,
      side: p.side,
      kind: 'Intraday' as const,
      qty: p.qty,
      entry: p.entry,
      last: p.last,
      pnl: p.pnl,
      stop: p.stop,
      target: p.target,
      strategy: it?.strategies.find((s) => s.id === p.strategy)?.name ?? p.strategy,
    }));
    return [...intraday, ...daily];
  }, [e, it]);

  const tabs = useMemo(() => {
    const seen = new Set<string>();
    const out: { symbol: string; label: string }[] = [];
    for (const p of positions) if (!seen.has(p.symbol)) seen.add(p.symbol), out.push({ symbol: p.symbol, label: p.kind === 'Intraday' ? (p.side === 'long' ? 'intraday long' : 'intraday short') : 'holding' });
    for (const w of wl?.entries ?? []) if (out.length < 8 && !seen.has(w.symbol)) seen.add(w.symbol), out.push({ symbol: w.symbol, label: 'watchlist' });
    return out;
  }, [positions, wl]);
  const symbol = picked && tabs.some((t) => t.symbol === picked) ? picked : tabs[0]?.symbol ?? null;
  const pos = positions.find((p) => p.symbol === symbol);
  const levels: ChartLevel[] = pos
    ? [
        { price: pos.entry, color: '#3db8ff', title: `${pos.side === 'long' ? 'LONG' : 'SHORT'} ${pos.qty}` },
        { price: pos.stop, color: '#ef4444', title: 'SL' },
        ...(pos.target ? [{ price: pos.target, color: '#22c55e', title: 'TP' }] : []),
      ]
    : [];
  const markers: ChartMarker[] = (eq?.trades ?? [])
    .filter((t) => t.symbol === symbol && t.price !== null)
    .slice(-30)
    .map((t) => ({ time: t.time, side: t.side === 'BUY' || t.side === 'COVER' ? 'buy' : 'sell', text: `${t.side}${t.pnl != null ? ` ${t.pnl >= 0 ? '+' : ''}${Math.round(t.pnl)}` : ''}` }));
  const running = Boolean(e?.heartbeat?.alive);
  const recent = (eq?.trades ?? []).slice(-12).reverse();

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold">Live Desk</h1>
          <p className="text-xs text-slate-500">Paper trading · prices delayed (Yahoo Finance) · {it?.strategies.filter((s) => s.on).length ?? 0} intraday strategies on + 1 daily strategy</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge color={running ? 'green' : 'red'}>{running ? 'Engine running' : 'Engine stopped'}</Badge>
          {e?.killSwitch && e.killSwitch !== 'off' && <Badge color="red">Kill switch: {e.killSwitch}</Badge>}
          {!running && <Link to="/engine" className="text-accent hover:underline">Start it →</Link>}
        </div>
      </div>

      <AccountStrip e={e} />
      <DailyGoal dayPnl={e?.dayPnl} />

      <div className="thin-scroll flex gap-2 overflow-x-auto pb-1">
        {tabs.length === 0 ? (
          <span className="text-xs text-slate-500">No holdings and no watchlist yet: refresh the watchlist on the Market Watchlist page.</span>
        ) : (
          tabs.map((t) => {
            const p = positions.find((x) => x.symbol === t.symbol);
            return (
              <button key={t.symbol} type="button" onClick={() => setPicked(t.symbol)} className={`shrink-0 rounded-lg border px-3 py-1.5 text-left text-xs ${t.symbol === symbol ? 'border-accent/60 bg-accent/10' : 'border-ink-700 hover:bg-ink-850'}`}>
                <div className="font-semibold">{t.symbol}</div>
                <div className="flex gap-2 text-[10px]">
                  <span className="text-slate-500">{t.label}</span>
                  {p?.pnl != null && <span className={tone(p.pnl)}>{p.pnl >= 0 ? '+' : ''}{Math.round(p.pnl)}</span>}
                </div>
              </button>
            );
          })
        )}
      </div>

      <Panel title="Account growth since the start" right={<Link to="/trades" className="text-xs text-accent hover:underline">Trade history</Link>}>
        <EquityPanel liveEquity={e?.equity ?? null} />
      </Panel>

      <Panel
        title={<span className="flex items-center gap-2">{symbol ?? 'Chart'} {pos && <Badge color={pos.side === 'long' ? 'green' : 'red'}>{pos.kind} {pos.side}</Badge>}</span>}
        right={<span className="flex items-center gap-1.5 text-[11px] text-slate-400"><span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />scanning · volume · levels · NIFTY</span>}
      >
        {symbol ? <StockChart key={symbol} symbol={symbol} interval="5m" levels={levels} markers={markers} /> : <p className="text-sm text-slate-500">Nothing to chart yet.</p>}
        {pos && (
          <p className="mt-2 text-xs text-slate-400">
            Entry <b className="text-slate-200">{inr(pos.entry, 2)}</b> · stop-loss <b className="text-down">{inr(pos.stop, 2)}</b>
            {pos.target && <> · target <b className="text-up">{inr(pos.target, 2)}</b></>} · {pos.strategy}
          </p>
        )}
      </Panel>

      <div className="grid gap-3 xl:grid-cols-2">
        <Panel title={`Order book · ${symbol ?? ''}`}>
          <OrderBookPanel symbol={symbol} />
        </Panel>
        <Panel title="Activity log">
          <ActivityFeed height={300} />
        </Panel>
      </div>

      <Panel
        title={
          <span className="flex gap-3">
            {(['positions', 'orders', 'history'] as const).map((k) => (
              <button key={k} type="button" onClick={() => setTab(k)} className={`uppercase ${tab === k ? 'text-accent' : 'text-slate-500 hover:text-slate-300'}`}>
                {k === 'positions' ? `Positions (${positions.length})` : k === 'orders' ? `Open orders (${e?.openOrders.length ?? 0})` : 'Recent trades'}
              </button>
            ))}
          </span>
        }
      >
        <div className="overflow-x-auto">
          {tab === 'positions' &&
            (positions.length === 0 ? (
              <p className="text-sm text-slate-500">No open positions.</p>
            ) : (
              <table className="table">
                <thead><tr><th>Stock</th><th>Side</th><th className="num">Qty</th><th className="num">Entry</th><th className="num">Last</th><th className="num">P&L</th><th className="num">SL / TP</th><th>Strategy</th></tr></thead>
                <tbody>
                  {positions.map((p) => (
                    <tr key={p.key} className={`cursor-pointer ${p.symbol === symbol ? 'bg-accent/5' : ''}`} onClick={() => setPicked(p.symbol)}>
                      <td className="font-medium">{p.symbol}</td>
                      <td><Badge color={p.side === 'long' ? 'green' : 'red'}>{p.kind} {p.side}</Badge></td>
                      <td className="num">{p.qty}</td>
                      <td className="num">{inr(p.entry, 2)}</td>
                      <td className="num">{p.last == null ? '—' : inr(p.last, 2)}</td>
                      <td className={`num ${tone(p.pnl)}`}>{p.pnl == null ? '—' : inr(p.pnl)}</td>
                      <td className="num text-xs"><span className="text-down">{inr(p.stop, 2)}</span>{p.target && <> / <span className="text-up">{inr(p.target, 2)}</span></>}</td>
                      <td className="text-xs text-slate-400">{p.strategy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          {tab === 'orders' &&
            (!e?.openOrders.length ? (
              <p className="text-sm text-slate-500">No open orders.</p>
            ) : (
              <table className="table">
                <thead><tr><th>Stock</th><th>Kind</th><th>Side</th><th className="num">Qty</th><th>Status</th></tr></thead>
                <tbody>{e.openOrders.map((o) => <tr key={o.id}><td>{o.symbol}</td><td>{o.kind === 'stop' ? 'stop-loss' : o.kind}</td><td>{o.side}</td><td className="num">{o.qty}</td><td className="text-xs text-slate-400">{o.status}</td></tr>)}</tbody>
              </table>
            ))}
          {tab === 'history' &&
            (recent.length === 0 ? (
              <p className="text-sm text-slate-500">No trades yet.</p>
            ) : (
              <table className="table">
                <thead><tr><th>Time</th><th>Stock</th><th>Side</th><th className="num">Price</th><th className="num">P&L</th><th>Strategy</th></tr></thead>
                <tbody>
                  {recent.map((t, i) => (
                    <tr key={`${t.time}-${i}`}>
                      <td className="whitespace-nowrap text-xs text-slate-400">{istTime(t.time)}</td>
                      <td>{t.symbol}</td>
                      <td className="text-xs">{t.side}</td>
                      <td className="num">{t.price == null ? '—' : inr(t.price, 2)}</td>
                      <td className={`num ${tone(t.pnl)}`}>{t.pnl == null ? '—' : inr(t.pnl)}</td>
                      <td className="text-xs text-slate-400">{t.strategyName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
        </div>
      </Panel>
    </div>
  );
}
