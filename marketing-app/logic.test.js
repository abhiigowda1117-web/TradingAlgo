const test = require('node:test');
const assert = require('node:assert');
const { totals } = require('./logic.js');

test('adds ads and works out rates', () => {
  const t = totals([{ spend: '100', clicks: '10', impressions: '1000', leads: '2' }, { spend: '50', clicks: '5', impressions: '500', leads: '1' }]);
  assert.deepStrictEqual([t.spend, t.ctr, t.cpc, t.cpl], [150, 1, 10, 50]);
});

test('has no rates without data and ignores bad values', () => {
  const t = totals([{ spend: '-5', clicks: 'abc' }]);
  assert.deepStrictEqual([t.spend, t.clicks, t.ctr, t.cpc, t.cpl], [0, 0, null, null, null]);
});
