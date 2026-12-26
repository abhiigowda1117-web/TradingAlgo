import { useEffect, useRef, useState } from 'react';
import { istTime } from '../lib/format';
import type { ActivityEvent, ActivityTag } from '../lib/types';
import { useApi } from '../lib/useApi';

/** Colours of the desk-style tags (green: opened long / target, red: short / stop). */
const TAG: Record<ActivityTag, string> = {
  SCAN: 'text-slate-400',
  SIGNAL: 'text-amber-300',
  BUY: 'text-up',
  SHORT: 'text-down',
  SELL: 'text-amber-300',
  COVER: 'text-amber-300',
  TARGET: 'text-up',
  STOP: 'text-down',
  RISK: 'text-accent',
  WARN: 'text-amber-300',
  ERROR: 'text-down',
  INFO: 'text-slate-500',
};
const HIGHLIGHT: Partial<Record<ActivityTag, string>> = { TARGET: 'bg-up/10 ring-1 ring-up/30', STOP: 'bg-down/10 ring-1 ring-down/30' };

/** The live activity log, like a trading desk's: SCAN, SIGNAL, BUY, SHORT, TARGET, STOP... */
export function ActivityFeed({ height = 320, limit = 80 }: { height?: number; limit?: number }) {
  const { data, error } = useApi<ActivityEvent[]>('/api/activity', 5000);
  const [only, setOnly] = useState<'all' | 'trades'>('all');
  if (error) return <p className="text-sm text-down">{error}</p>;
  const rows = (data ?? []).filter((e) => only === 'all' || e.trade || e.tag === 'SIGNAL').slice(0, limit);
  return (
    <div>
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="flex items-center gap-1.5 text-slate-400"><span className="inline-block h-2 w-2 animate-pulse rounded-full bg-up" />live · refreshes every 5 s</span>
        <div className="flex gap-1">
          {(['all', 'trades'] as const).map((k) => (
            <button key={k} type="button" onClick={() => setOnly(k)} className={`rounded px-2 py-0.5 ${only === k ? 'bg-accent/20 text-accent' : 'text-slate-400 hover:text-slate-200'}`}>
              {k === 'all' ? 'Everything' : 'Signals & trades'}
            </button>
          ))}
        </div>
      </div>
      <div className="thin-scroll space-y-0.5 overflow-y-auto rounded-lg bg-black/40 p-2 font-mono text-[11px]" style={{ maxHeight: height }}>
        {!data ? (
          <p className="text-slate-500">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-slate-500">No activity yet. Start the engine: it scans from 9:30 IST on trading days.</p>
        ) : (
          rows.map((e, i) => (
            <div key={`${e.time}-${i}`} className={`flex gap-2 rounded px-1.5 py-0.5 ${HIGHLIGHT[e.tag] ?? ''}`}>
              <span className="shrink-0 text-slate-600">{istTime(e.time).replace(/^\d+ \w+, /, '')}</span>
              <span className={`w-14 shrink-0 font-semibold ${TAG[e.tag]}`}>{e.tag}</span>
              <span className="min-w-0 break-words text-slate-300">{e.intraday && <span className="mr-1 text-[10px] text-slate-500">[intraday]</span>}{e.text}</span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/**
 * Pop-up alerts on any page while the website is open: a toast for every new trade, and a phone/browser
 * notification when the owner allowed them.
 */
export function TradeAlerts() {
  const { data } = useApi<ActivityEvent[]>('/api/activity', 15_000);
  const seen = useRef<string | null>(null);
  const [toasts, setToasts] = useState<{ id: string; e: ActivityEvent }[]>([]);
  useEffect(() => {
    if (!data?.length) return;
    const newest = data[0]!.time;
    if (seen.current === null) {
      seen.current = newest; // don't replay old trades when the page opens
      return;
    }
    const fresh = data.filter((e) => e.time > seen.current! && e.trade).reverse();
    seen.current = newest;
    for (const e of fresh) {
      const id = `${e.time}-${e.text.slice(0, 20)}`;
      setToasts((t) => [...t.slice(-3), { id, e }]);
      setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 12_000);
      try {
        if ('Notification' in window && Notification.permission === 'granted') new Notification(`AlgoTrade · ${e.tag}`, { body: e.text.slice(0, 180), tag: id });
      } catch {
        /* notifications unavailable */
      }
    }
  }, [data]);
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed right-3 top-16 z-50 flex w-80 max-w-[calc(100vw-1.5rem)] flex-col gap-2">
      {toasts.map(({ id, e }) => (
        <div key={id} className={`pointer-events-auto rounded-lg border bg-ink-900/95 p-3 text-xs shadow-lg backdrop-blur ${e.tag === 'STOP' || e.tag === 'SHORT' ? 'border-down/40' : 'border-up/40'}`}>
          <div className={`mb-0.5 font-semibold ${TAG[e.tag]}`}>{e.intraday ? 'Intraday ' : ''}{e.tag}</div>
          <div className="text-slate-300">{e.text}</div>
        </div>
      ))}
    </div>
  );
}
