import { useMemo, useState } from 'react';
import { Card, Empty, ErrorBox, Loading, PageHeader } from '../components/ui';
import { inr, pct, tone } from '../lib/format';
import type { Trade } from '../lib/types';
import { useApi } from '../lib/useApi';
import { TradesTable } from './Dashboard';

/** Closed trades (a sell, or a short covered) carry the profit or loss. */
const isClose = (t: Trade) => t.pnl != null && (t.side === 'SELL' || t.side === 'COVER');

export function Trades() {
  const { data, error } = useApi<Trade[]>('/api/trades?limit=500');
  const [filter, setFilter] = useState('all');
  const summary = useMemo(() => {
    const by = new Map<string, { name: string; trades: number; closed: number; wins: number; pnl: number }>();
    for (const t of data ?? []) {
      const key = t.strategy ?? 'none';
      const row = by.get(key) ?? { name: t.strategyName ?? 'Not recorded', trades: 0, closed: 0, wins: 0, pnl: 0 };
      row.trades++;
      if (isClose(t)) {
        row.closed++;
        row.pnl += t.pnl!;
        if (t.pnl! > 0) row.wins++;
      }
      by.set(key, row);
    }
    return [...by.entries()].sort((a, b) => b[1].trades - a[1].trades);
  }, [data]);
  const shown = (data ?? []).filter((t) => filter === 'all' || (t.strategy ?? 'none') === filter);

  return (
    <>
      <PageHeader title="Trade History" description="Every paper fill recorded by the engine, newest first, with the strategy that took it." />
      {error && <ErrorBox message={error} />}
      {!data ? (
        <Loading />
      ) : data.length === 0 ? (
        <Card><Empty>No paper trades yet.</Empty></Card>
      ) : (
        <div className="space-y-4">
          <Card title="Results by strategy">
            <div className="overflow-x-auto">
              <table className="table">
                <thead><tr><th>Strategy</th><th className="num">Fills</th><th className="num">Closed trades</th><th className="num">Win rate</th><th className="num">Profit / loss</th><th /></tr></thead>
                <tbody>
                  {summary.map(([key, s]) => (
                    <tr key={key} className={filter === key ? 'bg-accent/5' : ''}>
                      <td className="font-medium">{s.name}</td>
                      <td className="num">{s.trades}</td>
                      <td className="num">{s.closed}</td>
                      <td className="num">{s.closed ? pct(s.wins / s.closed, 0) : '—'}</td>
                      <td className={`num font-semibold ${tone(s.pnl)}`}>{s.closed ? inr(s.pnl) : '—'}</td>
                      <td className="num">
                        <button type="button" className="text-xs text-accent hover:underline" onClick={() => setFilter(filter === key ? 'all' : key)}>
                          {filter === key ? 'Show all' : 'Show only these'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-slate-500">Profit / loss counts closed trades only (after the paper charges), from the last 500 fills. Sells recorded before sells carried a strategy take it from the earlier buy of the same stock.</p>
          </Card>
          <Card title={filter === 'all' ? 'All trades' : `Trades: ${summary.find(([k]) => k === filter)?.[1].name ?? filter}`}>
            <TradesTable trades={shown} />
          </Card>
        </div>
      )}
    </>
  );
}
