import { describe, expect, it } from 'vitest';
import { saveWatchlist } from '../src/study/watchlist';
import { Engine } from '../src/trading/engine';
import type { Candle } from '../src/types';
import { at, entryCandles, fixture, watchlist } from './engineFixture';

const DAY2 = '2026-10-30T09:45:00Z'; // Friday 15:15 IST

/** NIFTY 50 closes: rising (healthy market) or falling below its 200-day average. */
function nifty(dir: 'up' | 'down', lastDay: string): Candle[] {
  const last = at(`${lastDay}T03:45:00Z`).getTime();
  return Array.from({ length: 400 }, (_, i) => {
    const close = dir === 'up' ? 20_000 + i * 10 : i < 380 ? 20_000 + i * 10 : 23_800 - (i - 379) * 400;
    return { time: new Date(last - (399 - i) * 86_400_000), open: close, high: close, low: close, close, volume: 1 };
  });
}

function setup(dir: 'up' | 'down' = 'up') {
  const f = fixture();
  f.market.candles.NIFTYBEES = entryCandles();
  f.market.ltp.NIFTYBEES = f.market.candles.NIFTYBEES.at(-1)!.close;
  const index = { dir };
  const engine = () => new Engine({ broker: f.broker, market: f.market, cfg: f.cfg, paths: f.paths, now: () => f.clock, wait: async () => {}, index: async () => nifty(index.dir, f.clock.toISOString().slice(0, 10)) });
  return { f, engine, index };
}

describe('spare cash in the NIFTY 50 index fund', () => {
  it('after the daily buys, the money no strategy uses goes into NIFTYBEES, keeping 2% cash; the fund gets a stop-loss', async () => {
    const { f, engine } = setup();
    const e = engine();
    expect(await e.tick()).toBe('ok');
    expect(e.state.positions.SYN).toBeDefined();
    const fund = e.state.positions.NIFTYBEES!;
    expect(fund).toMatchObject({ parking: true, protection: 'confirmed' });
    expect(fund.stop).toBeCloseTo(fund.entryPrice * 0.9, 0);
    const { equity, cash } = await e.equity();
    expect(cash / equity).toBeGreaterThan(0.015);
    expect(cash / equity).toBeLessThan(0.03);
    expect(f.trades().find((t) => t.symbol === 'NIFTYBEES')).toMatchObject({ side: 'BUY', strategy: 'parking', parking: true });
  });

  it('a new strategy buy is paid for by selling just enough of the fund; the rest stays protected', async () => {
    const { f, engine } = setup();
    const e = engine();
    await e.tick();
    const fundQty = e.state.positions.NIFTYBEES!.qty;
    // Next day: a signal on another company.
    f.clock = at(DAY2);
    for (const s of ['SYN', 'OTHER', 'NIFTYBEES']) f.market.candles[s] = entryCandles('2026-10-30');
    saveWatchlist(f.paths.watchlist, watchlist(['OTHER'], '2026-10-30T02:00:00Z'));
    const e2 = engine();
    expect(await e2.tick()).toBe('ok');
    expect(e2.state.positions.OTHER?.qty).toBeGreaterThan(0);
    const fund = e2.state.positions.NIFTYBEES!;
    expect(fund.qty).toBeLessThan(fundQty);
    expect(fund.qty).toBeGreaterThan(0);
    expect(fund.protection).toBe('confirmed');
    expect(f.trades().some((t) => t.symbol === 'NIFTYBEES' && t.side === 'SELL' && String(t.reason).includes('spare cash used: cash for buying OTHER'))).toBe(true);
    expect(await f.workingStops('NIFTYBEES')).toHaveLength(1);
  });

  it('when the market turns down (NIFTY 50 below its 200-day average), the fund is sold back to cash', async () => {
    const { f, engine, index } = setup();
    const e = engine();
    await e.tick();
    expect(e.state.positions.NIFTYBEES).toBeDefined();
    f.clock = at(DAY2);
    for (const s of ['SYN', 'OTHER', 'NIFTYBEES']) f.market.candles[s] = entryCandles('2026-10-30');
    index.dir = 'down';
    const e2 = engine();
    await e2.tick();
    expect(e2.state.positions.NIFTYBEES).toBeUndefined();
    expect(f.trades().at(-1)).toMatchObject({ symbol: 'NIFTYBEES', side: 'SELL', reason: expect.stringMatching(/market is falling/) });
  });

  it('the fund does not count as a stock holding (limit of open positions) and can be switched off', async () => {
    const { f } = setup();
    const off = new Engine({ broker: f.broker, market: f.market, cfg: { ...f.cfg, parking: { enabled: false } }, paths: f.paths, now: () => f.clock, wait: async () => {} });
    await off.tick();
    expect(off.state.positions.NIFTYBEES).toBeUndefined();
  });
});
