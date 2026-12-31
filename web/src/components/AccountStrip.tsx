import { inr, pct, signedInr, tone } from '../lib/format';
import type { EngineStatus } from '../lib/types';

const Tile = ({ label, value, sub, cls = '' }: { label: string; value: string; sub: string; cls?: string }) => (
  <div className="rounded-xl border border-ink-700 bg-ink-900/80 px-4 py-3">
    <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">{label}</div>
    <div className={`mt-1 text-2xl font-bold tabular-nums ${cls}`}>{value}</div>
    <div className="mt-0.5 text-xs text-slate-500">{sub}</div>
  </div>
);

function investedText(e: EngineStatus): string {
  const stocks = e.positions.filter((p) => !p.parking);
  const fund = e.positions.find((p) => p.parking);
  const parts = [`${stocks.length} ${stocks.length === 1 ? 'stock' : 'stocks'}`];
  if (fund) parts.push(`${fund.value != null ? inr(fund.value) : 'some'} in the NIFTY 50 fund`);
  return `${parts.join(' + ')}${e.investedPct != null ? ` (${pct(e.investedPct, 0)})` : ''}${e.cash != null ? ` · ${inr(e.cash)} cash` : ''}`;
}

/**
 * The same four account numbers on every page, with plain labels: what the account is worth, today's
 * profit or loss, the profit or loss since the account started, and what is invested.
 */
export function AccountStrip({ e }: { e: EngineStatus | null | undefined }) {
  const start = e?.startCapital ?? null;
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Account value" value={e?.equity == null ? '—' : inr(e.equity)} sub={start ? `started with ${inr(start)}` : 'cash + shares'} />
        <Tile label="Today's P&L" value={e?.dayPnl == null ? '—' : signedInr(e.dayPnl)} cls={tone(e?.dayPnl)} sub="only today, since 9:15" />
        <Tile
          label="Total P&L"
          value={e?.totalPnl == null ? '—' : signedInr(e.totalPnl)}
          cls={tone(e?.totalPnl)}
          sub={e?.totalPnl != null && start ? `${e.totalPnl >= 0 ? '+' : ''}${pct(e.totalPnl / start, 2)} since the start` : 'all days since the start'}
        />
        <Tile
          label="Invested"
          value={e?.equity != null && e.cash != null ? inr(Math.max(0, e.equity - e.cash)) : '—'}
          sub={e ? investedText(e) : ''}
        />
      </div>
      <p className="px-1 text-[11px] text-slate-500">
        Paper money · prices about 15 minutes late. <b className="text-slate-400">Today's P&L</b> counts only today; <b className="text-slate-400">Total P&L</b> adds up every day since the account started.
      </p>
    </div>
  );
}
