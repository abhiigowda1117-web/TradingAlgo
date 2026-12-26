import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadStudyConfig } from '../src/config';
import { loadUniverse, parseIndexCsv } from '../src/study/universe';

const csv = (n: number) => 'Company Name,Industry,Symbol,Series,ISIN Code\n' + Array.from({ length: n }, (_, i) => `Co ${i} Ltd.,Industry,SYM${i},EQ,INE${i}`).join('\n') + '\n';
const cache = () => join(mkdtempSync(join(tmpdir(), 'uni-')), 'universe.json');
const NOW = new Date('2026-12-26T03:00:00Z');

describe('trading universe: the official NIFTY 200 list', () => {
  it('reads the NSE Indices constituent file', () => {
    expect(parseIndexCsv('\uFEFFCompany Name,Industry,Symbol,Series,ISIN Code\r\nM&M Ltd.,Auto,M&M,EQ,X\r\nBad,Auto,bad sym!,EQ,Y\r\nOld,Auto,OLD,BE,Z\r\n')).toEqual(['M&M']);
    expect(() => parseIndexCsv('a,b\n1,2')).toThrow(/no Symbol column/);
  });

  it('downloads the list, saves it, and reuses it for a week', async () => {
    const file = cache();
    let calls = 0;
    const fetchText = async (url: string) => {
      calls++;
      expect(url).toMatch(/niftyindices\.com\/IndexConstituent\/ind_nifty200list\.csv$/);
      return csv(200);
    };
    const a = await loadUniverse({ index: 'NIFTY 200', fallback: ['X'], cacheFile: file, now: NOW, fetchText });
    expect(a.symbols).toHaveLength(200);
    expect(a.source).toMatch(/downloaded today/);
    const b = await loadUniverse({ index: 'NIFTY 200', fallback: ['X'], cacheFile: file, now: new Date('2027-01-01T03:00:00Z'), fetchText });
    expect(b.source).toMatch(/official list from 2026-12-26/);
    expect(calls).toBe(1);
    await loadUniverse({ index: 'NIFTY 200', fallback: ['X'], cacheFile: file, now: new Date('2027-01-03T03:00:00Z'), fetchText });
    expect(calls).toBe(2); // more than 7 days old: downloaded again
    expect(JSON.parse(readFileSync(file, 'utf8')).fetchedAt).toBe('2027-01-03T03:00:00.000Z');
  });

  it('if the download fails, uses the saved list, and without one the list in the settings', async () => {
    const fail = async () => {
      throw new Error('HTTP 403');
    };
    const file = cache();
    const none = await loadUniverse({ index: 'NIFTY 200', fallback: ['AAA', 'BBB'], cacheFile: file, now: NOW, fetchText: fail });
    expect(none).toEqual({ symbols: ['AAA', 'BBB'], source: expect.stringMatching(/2 companies in config\/study\.json \(NIFTY 200 download failed: HTTP 403\)/) });
    writeFileSync(file, JSON.stringify({ index: 'NIFTY 200', fetchedAt: '2026-11-01T00:00:00Z', symbols: ['OLD1', 'OLD2'] }));
    expect((await loadUniverse({ index: 'NIFTY 200', fallback: ['AAA'], cacheFile: file, now: NOW, fetchText: fail })).symbols).toEqual(['OLD1', 'OLD2']);
  });

  it('refuses a short or broken download instead of trading a partial list', async () => {
    const r = await loadUniverse({ index: 'NIFTY 200', fallback: ['AAA'], cacheFile: cache(), now: NOW, fetchText: async () => csv(40) });
    expect(r.symbols).toEqual(['AAA']);
    expect(r.source).toMatch(/only 40 companies/);
  });

  it('the shipped settings study the NIFTY 200, with all 200 companies as the backup list', () => {
    const c = loadStudyConfig();
    expect(c.universeIndex).toBe('NIFTY 200');
    expect(c.universe).toHaveLength(200);
    expect(new Set(c.universe).size).toBe(200);
    for (const s of ['RELIANCE', 'TCS', 'HDFCBANK', 'INFY', 'DMART']) expect(c.universe).toContain(s);
  });
});
