import { describe, expect, it } from 'vitest';
import { PriceService } from '../src/server/services/prices';

describe('order book from Zerodha Kite', () => {
  const yahoo = { quotes: async () => [], chart: async () => [] } as never;
  it('without Kite: not available, with the reason', async () => {
    const r = await new PriceService(yahoo, null).depth('INFY');
    expect(r).toMatchObject({ available: false, reason: expect.stringMatching(/Zerodha Kite/) });
  });

  it('with Kite: the 5 best bids and offers, the last trade and the buy/sell totals', async () => {
    const kite = {
      quote: async (i: string[]) => ({
        [i[0]!]: {
          instrument_token: 1,
          last_price: 1500.5,
          last_quantity: 10,
          last_trade_time: '2026-12-24 10:15:00',
          buy_quantity: 60000,
          sell_quantity: 40000,
          depth: { buy: [{ price: 1500.4, quantity: 120, orders: 3 }, { price: 1500.3, quantity: 0, orders: 0 }], sell: [{ price: 1500.6, quantity: 80, orders: 2 }] },
        },
      }),
    } as never;
    const r = await new PriceService(yahoo, kite).depth('INFY');
    expect(r).toMatchObject({ available: true, bids: [{ price: 1500.4, quantity: 120, orders: 3 }], asks: [{ price: 1500.6 }], last: { price: 1500.5, quantity: 10 }, totalBuy: 60000, totalSell: 40000 });
  });

  it('a Kite error is shown, not hidden', async () => {
    const kite = { quote: async () => { throw new Error('Incorrect api_key or access_token'); } } as never;
    expect(await new PriceService(yahoo, kite).depth('INFY')).toMatchObject({ available: false, reason: 'Zerodha Kite: Incorrect api_key or access_token' });
  });
});
