import { describe, expect, it } from 'vitest';
import { loadTradingConfig } from '../src/config';
import { computeIndicators, entrySignal, exitSignal, STRATEGIES } from '../src/trading/strategy';
import type { Candle } from '../src/types';

const cfg = { ...loadTradingConfig().strategy, name: 'momentum' as const };
const day = (i: number) => new Date(Date.UTC(2025, 0, 1) + i * 86_400_000);
const c = (i: number, close: number, volume = 100_000, open = close * 0.995): Candle => ({ time: day(i), open, high: Math.max(open, close) * 1.005, low: Math.min(open, close) * 0.995, close, volume });

/** 280 days of steady rise, 20 quiet days just under the high, then `last`. */
function leader(last: (prev: number) => Candle) {
  const bars: Candle[] = [];
  let p = 100;
  for (let i = 0; i < 280; i++) bars.push(c(i, (p *= 1.003)));
  const top = p;
  for (let i = 280; i < 300; i++) bars.push(c(i, top * (0.97 + 0.01 * Math.sin(i))));
  bars.push(last(top));
  return bars;
}

describe('Momentum leaders (52-week high breakout)', () => {
  it('is listed with its rules and source', () => {
    const s = STRATEGIES.find((x) => x.id === 'momentum')!;
    expect(s.name).toMatch(/Momentum leaders/);
    expect(s.source).toMatch(/Nifty200 Momentum 30/);
  });

  it('buys a leader breaking out to a 20-day high on heavy volume; stop at most 8% under the price', () => {
    const bars = leader((top) => c(300, top * 1.02, 250_000));
    const ind = computeIndicators(bars, cfg);
    const d = entrySignal(bars, ind, bars.length - 1, cfg);
    expect(d.enter).toBe(true);
    if (d.enter) expect(d.stop).toBeGreaterThanOrEqual(bars.at(-1)!.close * 0.92 - 1e-9);
  });

  it('no buy without volume, or without a breakout', () => {
    const quiet = leader((top) => c(300, top * 1.02, 100_000));
    expect(entrySignal(quiet, computeIndicators(quiet, cfg), 300, cfg)).toMatchObject({ enter: false, reason: expect.stringMatching(/volume/) });
    const inside = leader((top) => c(300, top * 0.975, 300_000));
    expect(entrySignal(inside, computeIndicators(inside, cfg), 300, cfg)).toMatchObject({ enter: false, reason: expect.stringMatching(/breakout/) });
  });

  it('no buy in a falling stock', () => {
    const bars: Candle[] = [];
    let p = 300;
    for (let i = 0; i < 300; i++) bars.push(c(i, (p *= 0.998)));
    bars.push(c(300, p * 1.05, 400_000));
    expect(entrySignal(bars, computeIndicators(bars, cfg), 300, cfg)).toMatchObject({ enter: false, reason: expect.stringMatching(/uptrend/) });
  });

  it('the stop trails 12% under the highest close and never moves down; sells below the 50-day average', () => {
    const bars = leader((top) => c(300, top * 1.02, 250_000));
    const ind = computeIndicators(bars, cfg);
    const e = exitSignal(bars, ind, 300, { stop: 50, highestClose: bars[300]!.close * 1.1 }, cfg);
    expect(e).toMatchObject({ exit: false });
    if (!e.exit) expect(e.stop).toBeCloseTo(bars[300]!.close * 1.1 * 0.88);
    const crash = [...bars, c(301, bars[300]!.close * 0.8)];
    expect(exitSignal(crash, computeIndicators(crash, cfg), 301, { stop: 10, highestClose: 1 }, cfg)).toMatchObject({ exit: true, reason: expect.stringMatching(/50-day/) });
  });
});
