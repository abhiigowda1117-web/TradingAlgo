import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { dashboardTrades } from '../src/server/services/dashboard';

function files(lines: Record<string, unknown>[]) {
  const dir = mkdtempSync(join(tmpdir(), 'th-'));
  const trades = join(dir, 'trades.jsonl');
  writeFileSync(trades, lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  return { trades } as never;
}

describe('trade history shows the strategy of every trade', () => {
  it('names current, intraday, manual and removed strategies; older sells inherit the buy\'s strategy', () => {
    const t = dashboardTrades(
      files([
        { time: '2026-11-20T09:40:00Z', symbol: 'ITC', side: 'BUY', qty: 10, price: 400, strategy: 'buyHold' },
        { time: '2026-11-21T09:40:00Z', symbol: 'TCS', side: 'BUY', qty: 5, price: 3000, manual: true },
        { time: '2026-11-25T09:40:00Z', symbol: 'ITC', side: 'SELL', qty: 10, price: 410, pnl: 100 }, // older format: no strategy
        { time: '2026-11-26T04:10:00Z', symbol: 'SBIN', side: 'SHORT', qty: 20, price: 800, strategy: 'camarilla', intraday: true },
        { time: '2026-11-26T05:10:00Z', symbol: 'SBIN', side: 'COVER', qty: 20, price: 790, pnl: 200, strategy: 'camarilla', intraday: true },
        { time: '2026-11-26T09:40:00Z', symbol: 'INFY', side: 'BUY', qty: 3, price: 1500, strategy: 'ema548' },
        { time: '2026-11-27T09:40:00Z', symbol: 'TCS', side: 'SELL', qty: 5, price: 2900, pnl: -500 },
      ]),
      50,
    );
    const by = (sym: string, side: string) => t.find((x) => x.symbol === sym && x.side === side)!;
    expect(t[0]!.symbol).toBe('TCS'); // newest first
    expect(by('ITC', 'BUY').strategyName).toBe('Buy right, sit tight (removed)');
    expect(by('ITC', 'SELL')).toMatchObject({ strategy: 'buyHold', strategyName: 'Buy right, sit tight (removed)' });
    expect(by('SBIN', 'SHORT')).toMatchObject({ strategyName: 'Camarilla pivots + 20 EMA', intraday: true });
    expect(by('INFY', 'BUY').strategyName).toBe('EMA 5/48 + RSI + MACD');
    expect(by('TCS', 'SELL')).toMatchObject({ strategy: 'manual', strategyName: 'Manual (website)' });
  });
});
