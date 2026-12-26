import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classify, readActivity } from '../src/server/services/activity';

describe('live activity feed', () => {
  it('tags each engine event like a trading desk log', () => {
    const t = (level: string, msg: string) => classify(level, msg);
    expect(t('INFO', 'Intraday SCAN 20 companies · NIFTY rising · 1 signal · 1 trade opened')).toMatchObject({ tag: 'SCAN', intraday: true });
    expect(t('INFO', 'Intraday SIGNAL SBIN SHORT (Camarilla pivots + 20 EMA): 3.1x volume, NIFTY falling')).toMatchObject({ tag: 'SIGNAL' });
    expect(t('INFO', 'Intraday SHORT SBIN 20 @ ₹800.00, stop ₹804.00, target ₹792.00 (Camarilla pivots + 20 EMA: R3)')).toMatchObject({ tag: 'SHORT', trade: true, text: expect.stringMatching(/^SHORT SBIN/) });
    expect(t('INFO', 'Intraday COVER SBIN 20 @ ₹792.00 (target 1:2 reached); P&L ₹150 after charges [Camarilla]')).toMatchObject({ tag: 'TARGET', trade: true });
    expect(t('INFO', 'Intraday SELL ABC 10 @ ₹98.00 (stop-loss); P&L ₹-40 after charges [9:30]')).toMatchObject({ tag: 'STOP', trade: true });
    expect(t('INFO', 'BUY INFY 3 @ ~₹1500.00, stop ₹1470.00 (ema548: ...)')).toMatchObject({ tag: 'BUY', trade: false }); // the order; the fill is the trade
    expect(t('INFO', 'BUY FILL INFY 3 @ ₹1500.20 (now 3 @ ₹1500.20, stop ₹1470.00) [E1]')).toMatchObject({ tag: 'BUY', trade: true });
    expect(t('INFO', 'SELL FILL ITC 10 @ ₹410.00: target 1:2 reached')).toMatchObject({ tag: 'TARGET', trade: true });
    expect(t('INFO', 'Daily check done (EMA 5/48 + RSI + MACD): 20 of 20 watchlist stocks checked, 2 bought.')).toMatchObject({ tag: 'SCAN' });
    expect(t('WARN', 'No new buys today: the NIFTY 50 (24000) is below its 200-day average')).toMatchObject({ tag: 'RISK' });
    expect(t('INFO', 'Trail ITC desired stop ₹395.00 -> ₹398.00')).toMatchObject({ tag: 'RISK' });
    expect(t('WARN', 'Intraday: ABC data unavailable (timeout)')).toMatchObject({ tag: 'WARN' });
    expect(t('ERROR', 'Tick failed: boom')).toMatchObject({ tag: 'ERROR' });
  });

  it('reads the latest events newest first and ignores other lines', () => {
    const dir = mkdtempSync(join(tmpdir(), 'act-'));
    const file = join(dir, 'engine.log');
    writeFileSync(file, ['2026-12-24T04:10:00.000Z INFO  Intraday SCAN 20 companies · NIFTY rising · 0 signals · 0 trades opened', 'garbage line', '2026-12-24T04:15:00.000Z INFO  Intraday SHORT SBIN 20 @ ₹800.00, stop ₹804.00, target ₹792.00 (x)'].join('\n') + '\n');
    const a = readActivity(file);
    expect(a.map((x) => x.tag)).toEqual(['SHORT', 'SCAN']);
    expect(a[0]!.time).toBe('2026-12-24T04:15:00.000Z');
  });
});
