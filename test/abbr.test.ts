import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { abbrNotes, expandAbbr } from '../src/research/abbr';

describe('short forms explained in brackets', () => {
  it('adds the meaning after the first use only', () => {
    const seen = new Set<string>();
    expect(expandAbbr('PAT margin', seen)).toBe('PAT (profit after tax) margin');
    expect(expandAbbr('PAT grew', seen)).toBe('PAT grew');
    expect(expandAbbr('P/E and P/B')).toBe('P/E (price-to-earnings ratio) and P/B (price-to-book ratio)');
    expect(expandAbbr('EV / EBITDA')).toBe('EV (enterprise value) / EBITDA (operating profit before interest, tax and depreciation)');
  });
  it('keeps period lengths together and leaves explained or bracketed ones alone', () => {
    expect(expandAbbr('EMA 20 / 50 / 200')).toBe('EMA 20 / 50 / 200 (exponential moving average)');
    expect(expandAbbr('ROA (return on assets)')).toBe('ROA (return on assets)');
    expect(expandAbbr('PEG = P/E ÷ profit growth %')).toBe('PEG (P/E divided by profit growth) = P/E (price-to-earnings ratio) ÷ profit growth %');
    expect(expandAbbr('Margin (NII ÷ assets)')).toBe('Margin (NII ÷ assets)');
  });
  it('does not touch longer words or other short forms that contain one', () => {
    expect(expandAbbr('EBITDA')).not.toContain('before interest and tax)');
    expect(expandAbbr('GNPA')).toBe('GNPA (gross non-performing assets, i.e. bad loans)');
    expect(expandAbbr('LEVEL PATH REPAT')).toBe('LEVEL PATH REPAT');
  });
  it('lists short forms in table headers once', () => {
    const seen = new Set<string>();
    expect(abbrNotes('EBITDA %', seen)).toEqual(['EBITDA = operating profit before interest, tax and depreciation']);
    expect(abbrNotes('EBITDA', seen)).toEqual([]);
  });
  it('website copy matches', () => {
    const list = (p: string) => readFileSync(p, 'utf8').split('export const ABBR')[1]!.split('];')[0];
    expect(list('web/src/lib/abbr.ts')).toBe(list('src/research/abbr.ts'));
  });
});
