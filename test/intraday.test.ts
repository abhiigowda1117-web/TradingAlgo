import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { aggregate, breakout15Signal, camarilla, camarillaSignal, fibSignal, IntradayDesk, intradaySettings, orbSignal, type IntradaySignal } from '../src/trading/intraday';
import type { Candle } from '../src/types';
import { dailyGuard, readDailyRules, writeDailyRules, type DailyRules } from '../src/trading/dailyRules';

const TODAY = '2026-11-24'; // Tuesday
/** A 5-minute bar starting at `hhmm` IST on `date`. */
function bar(date: string, hhmm: string, o: number, h: number, l: number, c: number): Candle {
  const [hh, mm] = hhmm.split(':').map(Number) as [number, number];
  return { time: new Date(Date.parse(`${date}T00:00:00Z`) + ((hh * 60 + mm) - 330) * 60_000), open: o, high: h, low: l, close: c, volume: 1000 };
}
const sig = (x: IntradaySignal | string) => {
  if (typeof x === 'string') throw new Error(`expected a signal, got: ${x}`);
  return x;
};

// ---------------------------------------------------------------- 9:30 opening range
const range = [bar(TODAY, '09:15', 100, 102, 99, 101), bar(TODAY, '09:20', 101, 101.5, 98, 99), bar(TODAY, '09:25', 99, 101, 98.5, 100.5)];

describe('9:30 opening range breakout', () => {
  it('buys the retest of the 9:15-9:30 high after a breakout; stop below the retest candle; 1:2 target', () => {
    const bars = [...range, bar(TODAY, '09:30', 100.5, 103.5, 100.4, 103.2), bar(TODAY, '09:35', 102.2, 103.0, 101.95, 102.9)];
    const s = sig(orbSignal(bars, TODAY));
    expect(s.side).toBe('long');
    expect(s.entry).toBe(102.9);
    expect(s.stop).toBeCloseTo(101.95 * 0.999);
    expect(s.target).toBeCloseTo(102.9 + 2 * (102.9 - s.stop));
  });

  it('sells short the failed retest of the low after a breakdown', () => {
    const bars = [...range, bar(TODAY, '09:30', 98.5, 98.6, 96.5, 96.8), bar(TODAY, '09:35', 97.9, 98.05, 97.2, 97.4)];
    const s = sig(orbSignal(bars, TODAY));
    expect(s.side).toBe('short');
    expect(s.stop).toBeGreaterThan(98);
    expect(s.target).toBeLessThan(s.entry);
  });

  it('no trade without a retest, before 9:30, or in the middle of the range', () => {
    expect(orbSignal([...range, bar(TODAY, '09:30', 100.5, 103.5, 100.4, 103.2), bar(TODAY, '09:35', 103.2, 105, 103.1, 104.8)], TODAY)).toMatch(/no break-and-retest/);
    expect(orbSignal(range.slice(0, 2), TODAY)).toMatch(/not complete/);
    expect(orbSignal([...range, bar(TODAY, '09:30', 100, 101, 99, 100.2), bar(TODAY, '09:35', 100.2, 101, 99.5, 100.6)], TODAY)).toMatch(/no break-and-retest/);
  });
});

// ---------------------------------------------------------------- Camarilla
describe('Camarilla pivots + 20 EMA', () => {
  // Yesterday: high 110, low 90, close 100 -> S3 = 94.5, R3 = 105.5.
  const yesterday = Array.from({ length: 75 }, (_, i) => {
    const t = `${String(9 + Math.floor((15 + i * 5) / 60)).padStart(2, '0')}:${String((15 + i * 5) % 60).padStart(2, '0')}`;
    return bar('2026-11-23', t, 100, i === 10 ? 110 : 100.5, i === 20 ? 90 : 99.5, 100);
  });
  const quiet = (level: number) =>
    Array.from({ length: 16 }, (_, i) => {
      const m = 15 + i * 5;
      return bar(TODAY, `${String(9 + Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, level, level + 0.2, level - 0.2, level);
    });

  it('levels from the previous session', () => {
    expect(camarilla(110, 90, 100)).toEqual({ r3: 105.5, s3: 94.5, r4: 111, s4: 89 });
  });

  it('buys a strong green candle from S3 above the 20 EMA', () => {
    const bars = [...yesterday, ...quiet(95.6), bar(TODAY, '10:35', 94.6, 97.4, 94.3, 97.3)];
    const s = sig(camarillaSignal(bars, TODAY));
    expect(s).toMatchObject({ side: 'long', entry: 97.3 });
    expect(s.stop).toBeCloseTo(94.3 * 0.999);
    expect(s.reason).toMatch(/S3/);
  });

  it('sells short a strong red candle from R3 below the 20 EMA', () => {
    const bars = [...yesterday, ...quiet(104.6), bar(TODAY, '10:35', 105.4, 105.7, 102.7, 102.8)];
    expect(sig(camarillaSignal(bars, TODAY))).toMatchObject({ side: 'short', entry: 102.8 });
  });

  it('a weak candle at the level is not enough', () => {
    const bars = [...yesterday, ...quiet(95.6), bar(TODAY, '10:35', 95.0, 97.4, 94.3, 95.4)];
    expect(camarillaSignal(bars, TODAY)).toMatch(/no strong candle/);
  });
});

// ---------------------------------------------------------------- Fibonacci
/** 15-minute candles over several sessions, each split into three 5-minute bars. */
function fifteens(n: number, f: (i: number) => { o: number; h: number; l: number; c: number }) {
  const out: Candle[] = [];
  const days = ['2026-11-19', '2026-11-20', '2026-11-23', '2026-11-24'];
  for (let i = 0; i < n; i++) {
    const start = Date.parse(`${days[Math.floor(i / 25)]}T03:45:00Z`) + (i % 25) * 15 * 60_000;
    const { o, h, l, c } = f(i);
    out.push({ time: new Date(start), open: o, high: h, low: l, close: o, volume: 1 });
    out.push({ time: new Date(start + 5 * 60_000), open: o, high: h, low: l, close: (o + c) / 2, volume: 1 });
    out.push({ time: new Date(start + 10 * 60_000), open: (o + c) / 2, high: h, low: l, close: c, volume: 1 });
  }
  return out;
}
/** Uptrend to a swing high, pullback to the 50% level near the 20 EMA, then a green confirmation candle. */
function fibUp() {
  const N = 60;
  const close = (i: number) => (i < 40 ? 100 + i * 0.4 : i <= 49 ? 115.6 + (i - 40) * 0.5 : i <= 52 ? 120.1 - (i - 49) * 1.0 : 117.3);
  return fifteens(N, (i) => {
    if (i === N - 1) return { o: 117.2, h: 118.4, l: 117.0, c: 118.3 };
    const c = close(i);
    const o = i <= 49 ? c - 0.3 : i <= 52 ? c + 0.6 : c;
    return { o, h: Math.max(o, c) + 0.2, l: Math.min(o, c) - 0.2, c };
  });
}

describe('Fibonacci + 20 EMA (15-minute)', () => {
  const bars = fibUp();
  const now = new Date(bars.at(-1)!.time.getTime() + 5 * 60_000);

  it('15-minute candles are built from 5-minute ones', () => {
    const b = aggregate(bars, 15);
    expect(b).toHaveLength(60);
    expect(b.at(-1)).toMatchObject({ open: 117.2, high: 118.4, low: 117.0, close: 118.3 });
  });

  it('buys only once the price goes above the confirmation candle; stop below the swing low; 1:2 target', () => {
    expect(fibSignal(bars, 118.3, now)).toMatch(/waiting for the price to go above ₹118\.40/);
    const s = sig(fibSignal(bars, 118.6, now));
    expect(s).toMatchObject({ side: 'long', entry: 118.6, trigger: 118.4 });
    expect(s.stop).toBeLessThan(116);
    expect(s.target).toBeCloseTo(118.6 + 2 * (118.6 - s.stop));
  });

  it('ignores an unfinished 15-minute candle', () => {
    const early = new Date(bars.at(-1)!.time.getTime() + 2 * 60_000);
    expect(typeof fibSignal(bars.slice(0, -1), 118.6, early)).toBe('string');
  });

  it('sells short the mirror image (downtrend, bounce, red candle)', () => {
    const mirror = bars.map((c) => ({ ...c, open: 240 - c.open, close: 240 - c.close, high: 240 - c.low, low: 240 - c.high }));
    const s = sig(fibSignal(mirror, 240 - 118.6, now));
    expect(s.side).toBe('short');
    expect(s.stop).toBeGreaterThan(124);
  });
});

// ---------------------------------------------------------------- the desk
function desk(o: { now: string; bars?: Candle[]; ltp?: Record<string, number>; kill?: 'off' | 'halt' | 'flatten'; symbols?: string[]; cfg?: Parameters<typeof intradaySettings>[0]; nifty?: Candle[] | 'fail'; logs?: string[]; rules?: DailyRules; dayPnl?: number }) {
  const dir = mkdtempSync(join(tmpdir(), 'intraday-'));
  const booked: { amount: number; note: string }[] = [];
  const trades: Record<string, unknown>[] = [];
  const env = { now: new Date(o.now), ltp: o.ltp ?? {}, kill: o.kill ?? 'off', bars: o.bars ?? [], dayPnl: o.dayPnl ?? 0, rules: o.rules };
  const d = new IntradayDesk({
    cfg: intradaySettings(o.cfg),
    stateFile: join(dir, 'intraday.json'),
    now: () => env.now,
    holidays: [],
    symbols: () => o.symbols ?? ['ABC'],
    candles5m: async () => env.bars,
    ...(o.nifty
      ? {
          index5m: async () => {
            if (o.nifty === 'fail') throw new Error('Yahoo refused');
            return o.nifty as Candle[];
          },
        }
      : {}),
    ltp: async (s) => Object.fromEntries(s.filter((x) => env.ltp[x] !== undefined).map((x) => [x, env.ltp[x]!])),
    equity: async () => 500_000,
    book: (amount, note) => booked.push({ amount, note }),
    record: (t) => trades.push(t),
    killSwitch: () => env.kill,
    ...(o.rules ? { rules: () => env.rules!, dayPnl: async () => env.dayPnl } : {}),
    log: { info: (m) => o.logs?.push(m), warn: (m) => o.logs?.push(m) },
  });
  return { d, env, booked, trades };
}
/** Yesterday's last hour (normal volume), so the volume check has an average to compare with. */
const yesterdayHour = Array.from({ length: 12 }, (_, i) => {
  const m = 14 * 60 + 25 + i * 5; // 14:25 to 15:20
  return bar('2026-11-23', `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`, 100, 100.3, 99.7, 100);
});
const spike = (c: Candle, v = 3000) => ({ ...c, volume: v });
const orbBars = [...yesterdayHour, ...range, bar(TODAY, '09:30', 100.5, 103.5, 100.4, 103.2), spike(bar(TODAY, '09:35', 102.2, 103.0, 101.95, 102.9))];
const at = (hhmm: string) => new Date(Date.parse(`${TODAY}T00:00:00Z`) + (Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3)) - 330) * 60_000).toISOString();

describe('intraday desk (paper)', () => {
  it('opens a long trade on a signal, risking at most 1% of the account and within the 10% / 20% caps', async () => {
    const t = desk({ now: at('09:41'), bars: orbBars, ltp: { ABC: 102.9 } });
    await t.d.tick();
    const [p] = t.d.open();
    expect(p).toMatchObject({ symbol: 'ABC', strategy: 'orb930', side: 'long' });
    expect((p!.entry - p!.stop) * p!.qty).toBeLessThanOrEqual(500_000 * 0.01 + 1);
    expect(p!.entry * p!.qty).toBeLessThanOrEqual(500_000 * 0.1 + 1);
    expect(t.trades[0]).toMatchObject({ side: 'BUY', intraday: true, strategy: 'orb930' });
    expect(t.booked).toHaveLength(0);
  });

  it('closes at the 1:2 target and books the profit after charges; never re-enters the same setup that day', async () => {
    const t = desk({ now: at('09:41'), bars: orbBars, ltp: { ABC: 102.9 } });
    await t.d.tick();
    const p = t.d.open()[0]!;
    t.env.ltp.ABC = p.target + 0.5;
    t.env.now = new Date(at('10:02'));
    await t.d.tick();
    expect(t.d.open()).toHaveLength(0);
    expect(t.booked[0]!.amount).toBeGreaterThan(0);
    expect(t.trades.at(-1)).toMatchObject({ side: 'SELL', reason: 'target 1:2 reached' });
    t.env.now = new Date(at('10:16'));
    t.env.ltp.ABC = 102.9;
    await t.d.tick();
    expect(t.d.open()).toHaveLength(0); // orb930 already traded ABC today
  });

  it('a short trade that hits its stop-loss books a loss', async () => {
    const bars = [...yesterdayHour, ...range, bar(TODAY, '09:30', 98.5, 98.6, 96.5, 96.8), spike(bar(TODAY, '09:35', 97.9, 98.05, 97.2, 97.4))];
    const t = desk({ now: at('09:41'), bars, ltp: { ABC: 97.4 } });
    await t.d.tick();
    const p = t.d.open()[0]!;
    expect(p.side).toBe('short');
    expect(t.trades[0]).toMatchObject({ side: 'SHORT' });
    t.env.ltp.ABC = p.stop + 0.1;
    t.env.now = new Date(at('09:50'));
    await t.d.tick();
    expect(t.booked[0]!.amount).toBeLessThan(0);
    expect(t.trades.at(-1)).toMatchObject({ side: 'COVER', reason: 'stop-loss' });
  });

  it('squares off everything at 15:15 and takes no new trades after 15:00', async () => {
    const t = desk({ now: at('09:41'), bars: orbBars, ltp: { ABC: 102.9 } });
    await t.d.tick();
    t.env.now = new Date(at('15:15'));
    await t.d.tick();
    expect(t.d.open()).toHaveLength(0);
    expect(t.trades.at(-1)).toMatchObject({ reason: 'square-off 15:15 IST (intraday)' });
    const late = desk({ now: at('15:02'), bars: orbBars, ltp: { ABC: 102.9 } });
    await late.d.tick();
    expect(late.d.open()).toHaveLength(0);
  });

  it('kill switch: "pause" stops new trades, "sell everything" closes them', async () => {
    const paused = desk({ now: at('09:41'), bars: orbBars, ltp: { ABC: 102.9 }, kill: 'halt' });
    await paused.d.tick();
    expect(paused.d.open()).toHaveLength(0);
    const t = desk({ now: at('09:41'), bars: orbBars, ltp: { ABC: 102.9 } });
    await t.d.tick();
    t.env.kill = 'flatten';
    t.env.now = new Date(at('09:46'));
    await t.d.tick();
    expect(t.d.open()).toHaveLength(0);
  });

  it('respects the daily trade limit and can be switched off', async () => {
    const t = desk({ now: at('09:41'), bars: orbBars, ltp: { A1: 102.9, A2: 102.9, A3: 102.9 }, symbols: ['A1', 'A2', 'A3'], cfg: { maxTradesPerDay: 2 } });
    await t.d.tick();
    expect(t.d.open()).toHaveLength(2);
    const off = desk({ now: at('09:41'), bars: orbBars, ltp: { ABC: 102.9 }, cfg: { enabled: false } });
    await off.d.tick();
    expect(off.d.open()).toHaveLength(0);
  });

  it('never trades on weekends', async () => {
    const t = desk({ now: '2026-11-28T04:11:00Z', bars: orbBars, ltp: { ABC: 102.9 } }); // Saturday
    await t.d.tick();
    expect(t.d.open()).toHaveLength(0);
  });
});

/** NIFTY 50 5-minute candles over the last two sessions, rising or falling. */
function niftyTrend(dir: 'up' | 'down'): Candle[] {
  return Array.from({ length: 40 }, (_, i) => {
    const m = 15 + i * 5;
    const d = i < 30 ? '2026-11-23' : TODAY;
    const minutes = i < 30 ? 12 * 60 + m : 9 * 60 + 15 + (i - 30) * 5;
    const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
    const mm = String(minutes % 60).padStart(2, '0');
    const c = dir === 'up' ? 24_000 + i * 10 : 24_400 - i * 10;
    return bar(d, `${hh}:${mm}`, c, c + 5, c - 5, c);
  }).filter((c) => c.time.getTime() + 5 * 60_000 <= Date.parse(at('09:41')));
}

describe('intraday checks from the video: volume spike and market direction', () => {
  it('reports the volume of the signal candle', () => {
    expect(sig(orbSignal(orbBars, TODAY)).volume).toBeCloseTo(3);
  });

  it('skips a signal without a volume spike (needs 2x the recent average)', async () => {
    const logs: string[] = [];
    const quiet = [...orbBars.slice(0, -1), { ...orbBars.at(-1)!, volume: 1200 }];
    const t = desk({ now: at('09:41'), bars: quiet, ltp: { ABC: 102.9 }, logs });
    await t.d.tick();
    expect(t.d.open()).toHaveLength(0);
    expect(logs.join('\n')).toMatch(/SIGNAL ABC BUY .* skipped: 1\.\dx volume, needs 2x/);
    expect(logs.join('\n')).toMatch(/Intraday SCAN 1 companies .* 1 signal · 0 trades opened/);
  });

  it('buys only while the NIFTY 50 is rising, shorts only while it is falling', async () => {
    const up = desk({ now: at('09:41'), bars: orbBars, ltp: { ABC: 102.9 }, nifty: niftyTrend('up') });
    await up.d.tick();
    expect(up.d.open()).toHaveLength(1);
    const logs: string[] = [];
    const down = desk({ now: at('09:41'), bars: orbBars, ltp: { ABC: 102.9 }, nifty: niftyTrend('down'), logs });
    await down.d.tick();
    expect(down.d.open()).toHaveLength(0);
    expect(logs.join('\n')).toMatch(/skipped: the NIFTY 50 is falling today/);
  });

  it('if the NIFTY 50 cannot be loaded, no new trades that round', async () => {
    const logs: string[] = [];
    const t = desk({ now: at('09:41'), bars: orbBars, ltp: { ABC: 102.9 }, nifty: 'fail', logs });
    await t.d.tick();
    expect(t.d.open()).toHaveLength(0);
    expect(logs.join('\n')).toMatch(/NIFTY 50 direction could not be checked/);
  });

  it('both checks can be switched off in the settings', async () => {
    const quiet = [...orbBars.slice(0, -1), { ...orbBars.at(-1)!, volume: 1000 }];
    const t = desk({ now: at('09:41'), bars: quiet, ltp: { ABC: 102.9 }, nifty: niftyTrend('down'), cfg: { minVolumeRatio: 0, marketFilter: false } });
    await t.d.tick();
    expect(t.d.open()).toHaveLength(1);
  });
});

// ---------------------------------------------------------------- the video's 15-minute breakout
describe('15-minute breakout + volume (the video\'s 4 rules)', () => {
  const base = [...yesterdayHour, bar(TODAY, '09:15', 100, 100.6, 99.6, 100.2), bar(TODAY, '09:20', 100.2, 100.8, 99.9, 100.5), bar(TODAY, '09:25', 100.5, 100.9, 100.1, 100.4)];
  it('long when a candle closes above the last 15 minutes\' high on 2.5x volume; stop 1.5%, target +2.5%', () => {
    const s = sig(breakout15Signal([...base, spike(bar(TODAY, '09:30', 100.4, 101.4, 100.3, 101.3), 3000)], TODAY));
    expect(s.side).toBe('long');
    expect(s.entry).toBe(101.3);
    expect(s.stop).toBeCloseTo(101.3 * 0.985);
    expect(s.target).toBeCloseTo(101.3 * 1.025);
    expect(s.volume).toBeCloseTo(3);
    expect(s.reason).toMatch(/above the 15-minute high ₹100\.90/);
  });

  it('short when it closes below the 15-minute low on volume', () => {
    const s = sig(breakout15Signal([...base, spike(bar(TODAY, '09:30', 100.2, 100.3, 99.0, 99.1), 3000)], TODAY));
    expect(s).toMatchObject({ side: 'short' });
    expect(s.stop).toBeCloseTo(99.1 * 1.015);
  });

  it('no trade on a breakout without volume, or inside the range', () => {
    expect(breakout15Signal([...base, spike(bar(TODAY, '09:30', 100.4, 101.4, 100.3, 101.3), 2000)], TODAY)).toMatch(/without volume \(2\.0x, needs 2\.5x\)/);
    expect(breakout15Signal([...base, spike(bar(TODAY, '09:30', 100.4, 100.7, 100.3, 100.6), 5000)], TODAY)).toMatch(/inside the 15-minute range/);
  });

  it('the desk trades it with the NIFTY 50 check and closes at +2.5%', async () => {
    const bars = [...base, spike(bar(TODAY, '09:30', 100.4, 101.4, 100.3, 101.3), 3000)];
    const t = desk({ now: at('09:36'), bars, ltp: { ABC: 101.3 }, cfg: { strategies: { orb930: false, camarilla: false, fib20: false, brk15: true } } });
    await t.d.tick();
    const p = t.d.open()[0]!;
    expect(p).toMatchObject({ strategy: 'brk15', side: 'long' });
    t.env.ltp.ABC = p.target + 0.1;
    t.env.now = new Date(at('09:50'));
    await t.d.tick();
    expect(t.trades.at(-1)).toMatchObject({ reason: 'target +2.5% reached' });
  });
});

describe('daily rules: goal, loss stop, losses in a row', () => {
  const on = { orb930: true, camarilla: true, fib20: true, brk15: true };
  const rules = (x: Partial<DailyRules> = {}): DailyRules => ({ profitTarget: 1000, lossStop: 1000, maxLossStreak: 2, intraday: { ...on }, ...x });

  it('decides when to stop for the day', () => {
    expect(dailyGuard(rules(), 500, 0)).toBeUndefined();
    expect(dailyGuard(rules(), 1000, 0)?.kind).toBe('goal');
    expect(dailyGuard(rules(), -1000, 0)?.kind).toBe('loss');
    expect(dailyGuard(rules(), 0, 2)?.kind).toBe('streak');
    expect(dailyGuard(rules({ profitTarget: 0, lossStop: 0, maxLossStreak: 0 }), 99_999, 9)).toBeUndefined(); // all off
  });

  it('goal reached: no new trades, and an open trade in profit is protected at its entry price', async () => {
    const logs: string[] = [];
    const t = desk({ now: at('09:41'), bars: orbBars, ltp: { ABC: 102.9 }, rules: rules(), dayPnl: 0, logs });
    await t.d.tick();
    const p = t.d.open()[0]!;
    expect(p.stop).toBeLessThan(p.entry);
    t.env.dayPnl = 1200;
    t.env.now = new Date(at('09:46'));
    await t.d.tick();
    expect(t.d.open()[0]!.stop).toBe(p.entry);
    expect(logs.some((l) => l.includes("today's goal of ₹1,000 is reached"))).toBe(true);
    expect(logs.filter((l) => l.includes('goal')).length).toBeGreaterThan(0);
  });

  it('loss stop reached: no trades open', async () => {
    const logs: string[] = [];
    const t = desk({ now: at('09:41'), bars: orbBars, ltp: { ABC: 102.9 }, rules: rules(), dayPnl: -1500, logs });
    await t.d.tick();
    expect(t.d.open()).toHaveLength(0);
    expect(logs.some((l) => l.includes('loss stop'))).toBe(true);
  });

  it('after 2 losing trades in a row, no new trades that day', async () => {
    const bars = [...yesterdayHour, ...range, bar(TODAY, '09:30', 98.5, 98.6, 96.5, 96.8), spike(bar(TODAY, '09:35', 97.9, 98.05, 97.2, 97.4))];
    const logs: string[] = [];
    const t = desk({ now: at('09:41'), bars, ltp: { ABC: 97.4 }, symbols: ['ABC'], rules: rules({ maxLossStreak: 1 }), logs });
    await t.d.tick();
    const p = t.d.open()[0]!;
    t.env.ltp.ABC = p.stop + 0.1;
    t.env.now = new Date(at('09:50'));
    await t.d.tick(); // stopped out: 1 loss in a row
    expect(t.booked[0]!.amount).toBeLessThan(0);
    expect(t.d.open()).toHaveLength(0);
    const before = t.trades.length;
    t.env.now = new Date(at('09:56'));
    await t.d.tick();
    expect(t.trades.length).toBe(before);
    expect(logs.some((l) => l.includes('1 losing intraday trades in a row: no new intraday trades today'))).toBe(true);
  });

  it('a strategy switched off on the website does not trade', async () => {
    const t = desk({ now: at('09:41'), bars: orbBars, ltp: { ABC: 102.9 }, rules: rules({ intraday: { ...on, orb930: false } }) });
    await t.d.tick();
    expect(t.d.open().filter((p) => p.strategy === 'orb930')).toHaveLength(0);
  });

  it('saves changes from the website and refuses bad values', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'rules-')), 'daily-rules.json');
    const cur = readDailyRules(file, on);
    expect(cur).toMatchObject({ profitTarget: 1000, lossStop: 1000, maxLossStreak: 2 });
    const next = writeDailyRules(file, cur, { profitTarget: 1500, intraday: { brk15: false } }, 'abhi');
    expect(readDailyRules(file, on)).toMatchObject({ profitTarget: 1500, lossStop: 1000, intraday: { brk15: false, orb930: true }, changedBy: 'abhi' });
    expect(() => writeDailyRules(file, next, { lossStop: -5 }, 'abhi')).toThrow(/Daily loss stop/);
    expect(() => writeDailyRules(file, next, { maxLossStreak: 1.5 }, 'abhi')).toThrow(/whole number/);
    expect(() => writeDailyRules(file, next, { intraday: { magic: true } }, 'abhi')).toThrow(/Unknown intraday strategy/);
  });
});
