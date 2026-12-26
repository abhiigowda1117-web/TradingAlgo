import { inr, istTime } from '../lib/format';
import { useApi } from '../lib/useApi';

interface Level {
  price: number;
  quantity: number;
  orders: number;
}
type Depth =
  | { available: false; symbol: string; reason: string }
  | { available: true; symbol: string; bids: Level[]; asks: Level[]; last: { price: number; quantity: number | null; time: string | null }; totalBuy: number | null; totalSell: number | null; at: string };

/** Live Desk: the 5 best bids and offers and the last trade (Zerodha Kite); explains what is needed otherwise. */
export function OrderBookPanel({ symbol }: { symbol: string | null }) {
  const { data, error } = useApi<Depth>(symbol ? `/api/depth?symbol=${encodeURIComponent(symbol)}` : '/api/depth?symbol=NIFTY', 5000);
  if (!symbol) return <p className="text-sm text-slate-500">Pick a stock.</p>;
  if (error) return <p className="text-sm text-down">{error}</p>;
  if (!data) return <p className="text-sm text-slate-500">Loading…</p>;
  if (!data.available)
    return (
      <div className="space-y-2 text-sm">
        <p className="text-slate-300">Order book and live trades are not available yet.</p>
        <p className="text-xs text-slate-500">{data.reason}</p>
        <p className="text-xs text-slate-500">With Kite connected, this panel shows the 5 best buy and sell orders, the buy/sell pressure and the last trade, refreshed every 5 seconds.</p>
      </div>
    );
  const max = Math.max(1, ...data.bids.map((l) => l.quantity), ...data.asks.map((l) => l.quantity));
  const row = (l: Level, side: 'bid' | 'ask') => (
    <div key={`${side}${l.price}`} className="relative grid grid-cols-3 px-1 py-0.5 text-[11px] tabular-nums">
      <div className={`absolute inset-y-0 right-0 ${side === 'bid' ? 'bg-up/15' : 'bg-down/15'}`} style={{ width: `${(l.quantity / max) * 100}%` }} />
      <span className={`relative ${side === 'bid' ? 'text-up' : 'text-down'}`}>{l.price.toFixed(2)}</span>
      <span className="relative text-right text-slate-300">{l.quantity.toLocaleString('en-IN')}</span>
      <span className="relative text-right text-slate-500">{l.orders}</span>
    </div>
  );
  const buy = data.totalBuy ?? 0;
  const sell = data.totalSell ?? 0;
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 px-1 text-[10px] uppercase text-slate-500"><span>Price</span><span className="text-right">Qty</span><span className="text-right">Orders</span></div>
      <div>{[...data.asks].reverse().map((l) => row(l, 'ask'))}</div>
      <div className="flex items-center justify-between border-y border-ink-800 px-1 py-1 text-sm">
        <span className="font-semibold tabular-nums">{inr(data.last.price, 2)}</span>
        <span className="text-[10px] text-slate-500">last trade{data.last.quantity ? ` ${data.last.quantity}` : ''}{data.last.time ? ` · ${istTime(data.last.time)}` : ''}</span>
      </div>
      <div>{data.bids.map((l) => row(l, 'bid'))}</div>
      {buy + sell > 0 && (
        <div>
          <div className="flex h-1.5 overflow-hidden rounded-full"><div className="bg-up" style={{ width: `${(buy / (buy + sell)) * 100}%` }} /><div className="flex-1 bg-down" /></div>
          <div className="mt-0.5 flex justify-between text-[10px] text-slate-500"><span>Buyers {Math.round((buy / (buy + sell)) * 100)}%</span><span>Sellers {Math.round((sell / (buy + sell)) * 100)}%</span></div>
        </div>
      )}
    </div>
  );
}
