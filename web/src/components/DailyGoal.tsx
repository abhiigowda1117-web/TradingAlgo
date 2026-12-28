import { Link } from 'react-router';
import { signedInr, inr } from '../lib/format';
import type { DailyRules, IntradayView } from '../lib/types';
import { useApi } from '../lib/useApi';

/**
 * Today against the owner's daily rules: the goal, the loss stop and the losing streak, with what the
 * engine is doing about it.
 */
export function DailyGoal({ dayPnl }: { dayPnl: number | null | undefined }) {
  const { data: r } = useApi<DailyRules>('/api/rules', 30_000);
  const { data: it } = useApi<IntradayView>('/api/intraday', 15_000);
  if (!r) return null;
  const pnl = dayPnl ?? 0;
  const goal = r.profitTarget;
  const stop = r.lossStop;
  const status =
    it?.stoppedFor === 'goal' || (goal > 0 && pnl >= goal)
      ? { text: `Goal reached: profits locked, no new intraday trades today`, cls: 'border-up/40 bg-up/10 text-up' }
      : it?.stoppedFor === 'loss' || (stop > 0 && pnl <= -stop)
        ? { text: `Loss stop reached: no new intraday trades today`, cls: 'border-down/40 bg-down/10 text-down' }
        : it?.stoppedFor === 'streak'
          ? { text: `${it.lossStreak} losses in a row: no new intraday trades today`, cls: 'border-amber-400/40 bg-amber-400/10 text-amber-300' }
          : { text: 'Trading: looking for setups', cls: 'border-accent/40 bg-accent/10 text-accent' };
  // Bar from -loss stop (left) through 0 (middle) to +goal (right).
  const span = Math.max(goal, 1) + Math.max(stop, 1);
  const zero = (Math.max(stop, 1) / span) * 100;
  const at = Math.min(100, Math.max(0, zero + (pnl / span) * 100));
  return (
    <div className="rounded-xl border border-ink-700 bg-ink-900/80 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">Today's goal</div>
          <div className="text-sm text-slate-300">
            <b className={pnl > 0 ? 'text-up' : pnl < 0 ? 'text-down' : ''}>{dayPnl == null ? '—' : signedInr(pnl)}</b>
            {goal > 0 ? <> of <b>{inr(goal)}</b> goal</> : ' (no goal set)'}
            {goal > 0 && pnl > 0 && pnl < goal && <span className="text-slate-500"> · {inr(goal - pnl)} to go</span>}
          </div>
        </div>
        <span className={`rounded-full border px-2.5 py-1 text-xs font-medium ${status.cls}`}>{status.text}</span>
      </div>
      <div className="relative mt-3 h-2.5 rounded-full bg-ink-800">
        <div className="absolute inset-y-0 left-0 rounded-l-full bg-down/25" style={{ width: `${zero}%` }} />
        <div className="absolute inset-y-0 right-0 rounded-r-full bg-up/25" style={{ width: `${100 - zero}%` }} />
        <div className="absolute inset-y-[-3px] w-0.5 bg-slate-500" style={{ left: `${zero}%` }} />
        <div className={`absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ink-950 ${pnl >= 0 ? 'bg-up' : 'bg-down'}`} style={{ left: `${at}%` }} />
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-slate-500">
        <span>{stop > 0 ? `loss stop −${inr(stop)}` : 'no loss stop'}</span>
        <span>₹0</span>
        <span>{goal > 0 ? `goal +${inr(goal)}` : 'no goal'}</span>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">
        Intraday losses in a row today: <b className="text-slate-300">{it?.lossStreak ?? 0}</b>
        {r.maxLossStreak > 0 ? ` of ${r.maxLossStreak} allowed` : ''} · Intraday trades today: <b className="text-slate-300">{it?.tradesToday ?? 0}</b> ·{' '}
        <Link to="/risk" className="text-accent hover:underline">Change rules</Link>
      </p>
    </div>
  );
}
