import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { DailyGoal } from '../components/DailyGoal';
import { Badge, Card, ErrorBox, PageHeader } from '../components/ui';
import { api } from '../lib/api';
import { inr, pct, signedInr, tone } from '../lib/format';
import type { DailyRules, EngineStatus, EquityView, IntradayView, Settings, StrategiesView } from '../lib/types';
import { useApi } from '../lib/useApi';

interface Record_ {
  closed: number;
  wins: number;
  pnl: number;
}

/** Each strategy's closed paper trades, wins and profit or loss, from the trade log. */
function records(v: EquityView | null): Map<string, Record_> {
  const m = new Map<string, Record_>();
  for (const t of v?.trades ?? []) {
    if (t.pnl === null || !(t.side === 'SELL' || t.side === 'COVER') || !t.strategy) continue;
    const r = m.get(t.strategy) ?? { closed: 0, wins: 0, pnl: 0 };
    r.closed += 1;
    r.wins += t.pnl > 0 ? 1 : 0;
    r.pnl += t.pnl;
    m.set(t.strategy, r);
  }
  return m;
}

function Verdict({ r }: { r: Record_ | undefined }) {
  if (!r || r.closed === 0) return <Badge color="gray">No trades yet</Badge>;
  if (r.closed < 10) return <Badge color="gray">Too few trades to judge ({r.closed})</Badge>;
  if (r.pnl > 0) return <Badge color="green">Making money</Badge>;
  return <Badge color="red">Losing money: consider switching off</Badge>;
}

/** Risk page: the owner's daily rules, which strategies trade, and the fixed safety limits. */
export function Risk() {
  const rules = useApi<DailyRules>('/api/rules');
  const strategies = useApi<StrategiesView>('/api/strategies');
  const intraday = useApi<IntradayView>('/api/intraday', 30_000);
  const equity = useApi<EquityView>('/api/equity', 60_000);
  const settings = useApi<Settings>('/api/settings');
  const { data: e } = useApi<EngineStatus>('/api/engine/status', 30_000);
  const canControl = strategies.data?.canControl ?? false;
  const [form, setForm] = useState({ profitTarget: '', lossStop: '', maxLossStreak: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const rec = useMemo(() => records(equity.data), [equity.data]);

  useEffect(() => {
    if (rules.data) setForm({ profitTarget: String(rules.data.profitTarget), lossStop: String(rules.data.lossStop), maxLossStreak: String(rules.data.maxLossStreak) });
  }, [rules.data]);

  const save = async (change: Record<string, unknown>, done: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await api<DailyRules>('/api/control/rules', { method: 'POST', body: change });
      setMsg({ ok: true, text: done });
      await Promise.all([rules.reload(), intraday.reload()]);
    } catch (err) {
      setMsg({ ok: false, text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const active = strategies.data?.strategies.find((s) => s.id === strategies.data?.active.name);
  const r = rules.data;

  return (
    <div className="space-y-4">
      <PageHeader title="Risk Management" description="Your daily rules, which strategies may trade, and the safety limits the engine always applies." />
      {rules.error && <ErrorBox message={rules.error} />}

      <DailyGoal dayPnl={e?.dayPnl} />

      <Card title="Your daily rules">
        {!r ? (
          <p className="text-sm text-slate-500">Loading…</p>
        ) : (
          <form
            className="space-y-4"
            onSubmit={(ev) => {
              ev.preventDefault();
              void save({ profitTarget: Number(form.profitTarget), lossStop: Number(form.lossStop), maxLossStreak: Number(form.maxLossStreak) }, 'Saved. The engine uses the new rules at its next check (within a minute).');
            }}
          >
            <div className="grid gap-4 md:grid-cols-3">
              {(
                [
                  ['profitTarget', 'Daily goal (₹)', 'When today\'s profit reaches this, no new intraday trades start and open ones are protected at their entry price. 0 = off.'],
                  ['lossStop', 'Daily loss stop (₹)', 'When today\'s loss reaches this, no new intraday trades start today. 0 = off.'],
                  ['maxLossStreak', 'Stop after losses in a row', 'After this many losing intraday trades in a row, no new intraday trades today. 0 = off.'],
                ] as const
              ).map(([k, label, help]) => (
                <label key={k} className="block text-sm">
                  <span className="font-medium text-slate-200">{label}</span>
                  <input
                    className="input mt-1 w-full tabular-nums"
                    inputMode="numeric"
                    value={form[k]}
                    disabled={!canControl || busy}
                    onChange={(ev) => setForm({ ...form, [k]: ev.target.value.replace(/[^0-9]/g, '') })}
                  />
                  <span className="mt-1 block text-xs text-slate-500">{help}</span>
                </label>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button type="submit" className="btn" disabled={!canControl || busy}>Save rules</button>
              {!canControl && <span className="text-xs text-slate-500">View only: sign in as the owner to change rules.</span>}
              {r.changedBy && <span className="text-xs text-slate-500">Last changed by {r.changedBy}{r.changedAt ? ` on ${new Date(r.changedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}` : ''}</span>}
            </div>
            {msg && <p className={`text-sm ${msg.ok ? 'text-up' : 'text-down'}`}>{msg.text}</p>}
            <p className="rounded-lg border border-ink-700 bg-ink-850 p-3 text-xs text-slate-400">
              <b className="text-slate-200">Honest note:</b> these rules lock in good days and cut bad days short, but no strategy or rule can make every day profitable. Real markets have losing days; the aim is that winning days add up to more than losing days over months.
            </p>
          </form>
        )}
      </Card>

      <Card title="Strategies: who may trade">
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr><th>Strategy</th><th>Type</th><th className="num">Closed trades</th><th className="num">Win rate</th><th className="num">P&L</th><th>Paper record</th><th>Trading</th></tr>
            </thead>
            <tbody>
              {active && (
                <tr>
                  <td className="font-medium">{active.name}</td>
                  <td className="whitespace-nowrap text-xs text-slate-400">Daily · holds shares</td>
                  <Stats r={rec.get(active.id)} />
                  <td><Verdict r={rec.get(active.id)} /></td>
                  <td><Link to="/strategies" className="text-xs text-accent hover:underline">Active daily strategy · change</Link></td>
                </tr>
              )}
              {(intraday.data?.strategies ?? []).map((s) => (
                <tr key={s.id}>
                  <td className="font-medium">{s.name}</td>
                  <td className="whitespace-nowrap text-xs text-slate-400">Intraday · {s.timeframe}</td>
                  <Stats r={rec.get(s.id)} />
                  <td><Verdict r={rec.get(s.id)} /></td>
                  <td>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={s.on}
                      aria-label={`${s.name} ${s.on ? 'on' : 'off'}`}
                      disabled={!canControl || busy}
                      onClick={() => void save({ intraday: { [s.id]: !s.on } }, `${s.name} switched ${s.on ? 'off' : 'on'}.`)}
                      className={`relative h-6 w-11 rounded-full transition ${s.on ? 'bg-up' : 'bg-ink-700'} disabled:opacity-50`}
                    >
                      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition ${s.on ? 'left-[22px]' : 'left-0.5'}`} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-slate-500">Records are paper trades after charges. Judge a strategy after at least 10 to 20 closed trades; switch off the ones that keep losing.</p>
      </Card>

      <Card title="Safety limits (always on)">
        {!settings.data ? (
          <p className="text-sm text-slate-500">Loading…</p>
        ) : (
          <div className="grid gap-4 text-sm md:grid-cols-2">
            <ul className="space-y-1.5">
              <li>Risk per daily trade: <b>{pct(settings.data.risk.riskPerTrade)}</b> of the account (the most lost if the stop-loss is hit)</li>
              <li>Largest single holding: <b>{pct(settings.data.risk.maxPositionPct)}</b> of the account</li>
              <li>At most <b>{settings.data.risk.maxOpenPositions}</b> holdings, <b>{pct(settings.data.risk.maxTotalExposurePct)}</b> of the money invested</li>
              <li>Account-wide daily loss limit: <b>{pct(settings.data.risk.maxDailyLossPct)}</b> (no new buys of any kind that day)</li>
            </ul>
            <ul className="space-y-1.5">
              {intraday.data && (
                <>
                  <li>Intraday money: <b>{pct(intraday.data.settings.allocationPct, 0)}</b> of the account, <b>{pct(intraday.data.settings.riskPerTrade)}</b> risk per trade</li>
                  <li>At most <b>{intraday.data.settings.maxTradesPerDay}</b> intraday trades a day; none after <b>{intraday.data.settings.lastEntry}</b>; all closed by <b>{intraday.data.settings.squareOff}</b></li>
                </>
              )}
              <li>Every trade has a stop-loss from the moment it opens</li>
              <li>No leverage, no all-in bets: each trade risks a small, fixed share of the account</li>
              <li>Spare cash goes into the NIFTY 50 index fund (NIFTYBEES), keeping 2% as cash; it is sold first when a strategy needs money, and back to cash when the market is falling</li>
            </ul>
          </div>
        )}
        {e?.startCapital ? <p className="mt-3 text-xs text-slate-500">Paper account started with {inr(e.startCapital)}.</p> : null}
      </Card>
    </div>
  );
}

function Stats({ r }: { r: Record_ | undefined }) {
  return (
    <>
      <td className="num">{r?.closed ?? 0}</td>
      <td className="num">{r && r.closed ? pct(r.wins / r.closed, 0) : '—'}</td>
      <td className={`num whitespace-nowrap ${tone(r?.pnl)}`}>{r ? signedInr(r.pnl) : '—'}</td>
    </>
  );
}
