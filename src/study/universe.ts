import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/**
 * The companies the study (and so the engine) may trade: the official NIFTY 200 list from NSE Indices
 * (niftyindices.com), downloaded at most once a week and cached in data/universe.json. If the download
 * fails, the cached list is used, and without one the list saved in config/study.json.
 */

export const INDEX_CSV: Record<string, string> = {
  'NIFTY 50': 'https://www.niftyindices.com/IndexConstituent/ind_nifty50list.csv',
  'NIFTY 100': 'https://www.niftyindices.com/IndexConstituent/ind_nifty100list.csv',
  'NIFTY 200': 'https://www.niftyindices.com/IndexConstituent/ind_nifty200list.csv',
  'NIFTY 500': 'https://www.niftyindices.com/IndexConstituent/ind_nifty500list.csv',
};

const SYMBOL = /^[A-Z0-9&-]{1,20}$/;
const MAX_AGE_DAYS = 7;

/** NSE Indices constituent CSV ("Company Name,Industry,Symbol,Series,ISIN Code") -> symbols, in list order. */
export function parseIndexCsv(text: string): string[] {
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  const head = (lines[0] ?? '').split(',').map((h) => h.trim().toLowerCase());
  const sym = head.indexOf('symbol');
  const series = head.indexOf('series');
  if (sym < 0) throw new Error('not an index constituent list (no Symbol column)');
  const out: string[] = [];
  for (const line of lines.slice(1)) {
    const cells = line.split(',').map((c) => c.trim());
    const s = cells[sym]?.toUpperCase() ?? '';
    if (!SYMBOL.test(s) || (series >= 0 && cells[series] && cells[series] !== 'EQ')) continue;
    if (!out.includes(s)) out.push(s);
  }
  return out;
}

export interface UniverseResult {
  symbols: string[];
  source: string;
}

interface Cached {
  index: string;
  fetchedAt: string;
  symbols: string[];
}

export async function loadUniverse(o: {
  index?: string;
  fallback: string[];
  cacheFile: string;
  now?: Date;
  fetchText?: (url: string) => Promise<string>;
}): Promise<UniverseResult> {
  const now = o.now ?? new Date();
  if (!o.index) return { symbols: o.fallback, source: 'the list in config/study.json' };
  const url = INDEX_CSV[o.index];
  if (!url) throw new Error(`Unknown universeIndex "${o.index}"; use one of ${Object.keys(INDEX_CSV).join(', ')}`);
  let cached: Cached | undefined;
  try {
    if (existsSync(o.cacheFile)) cached = JSON.parse(readFileSync(o.cacheFile, 'utf8')) as Cached;
  } catch {
    cached = undefined;
  }
  if (cached && cached.index === o.index && cached.symbols.length) {
    const age = (now.getTime() - new Date(cached.fetchedAt).getTime()) / 86_400_000;
    if (age >= 0 && age < MAX_AGE_DAYS) return { symbols: cached.symbols, source: `${o.index} (official list from ${cached.fetchedAt.slice(0, 10)})` };
  }
  const fetchText =
    o.fetchText ??
    (async (u: string) => {
      const res = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', Accept: 'text/csv,*/*' }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.text();
    });
  try {
    const symbols = parseIndexCsv(await fetchText(url));
    const expected = Number(o.index.replace(/\D/g, '')) || 0;
    if (symbols.length < expected * 0.9) throw new Error(`only ${symbols.length} companies in the list`);
    mkdirSync(dirname(o.cacheFile), { recursive: true });
    writeFileSync(o.cacheFile, JSON.stringify({ index: o.index, fetchedAt: now.toISOString(), symbols } satisfies Cached));
    return { symbols, source: `${o.index} (official list downloaded today)` };
  } catch (e) {
    const why = (e as Error).message;
    if (cached && cached.index === o.index && cached.symbols.length) return { symbols: cached.symbols, source: `${o.index} (saved list from ${cached.fetchedAt.slice(0, 10)}; download failed: ${why})` };
    return { symbols: o.fallback, source: `the ${o.fallback.length} companies in config/study.json (${o.index} download failed: ${why})` };
  }
}
