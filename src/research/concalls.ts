import { extractText, getDocumentProxy } from 'unpdf';
import { nseDate } from './nse';
import type { ConcallDoc } from './types';

type Fetch = typeof fetch;

const NSE = 'https://www.nseindia.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

const CONCALL = /transcript|con\.?\s?call|conference call|earnings call|analysts?\s*\/?\s*(institutional )?investors?\s*meet|investor presentation|earnings presentation|audio recording/i;

export function concallKind(text: string): ConcallDoc['kind'] {
  if (/transcript/i.test(text)) return 'transcript';
  if (/presentation/i.test(text)) return 'presentation';
  if (/audio|recording/i.test(text)) return 'audio';
  return 'intimation';
}

/** Picks the concall filings out of NSE announcement rows (newest first). */
export function pickConcalls(rows: unknown[]): Omit<ConcallDoc, 'quotes'>[] {
  return rows
    .map((r) => r as Record<string, unknown>)
    .map((r) => {
      const subject = String(r.desc ?? '').trim();
      const detail = String(r.attchmntText ?? '').trim();
      const text = `${subject} ${detail}`;
      return {
        date: nseDate(r.an_dt ?? r.sort_date),
        subject: detail ? `${subject}: ${detail.slice(0, 200)}` : subject,
        kind: concallKind(text),
        link: typeof r.attchmntFile === 'string' && r.attchmntFile.startsWith('http') ? r.attchmntFile : undefined,
        match: CONCALL.test(text),
      };
    })
    .filter((r) => r.match && r.subject)
    .map(({ match: _m, ...r }) => r)
    .sort((a, b) => b.date.localeCompare(a.date));
}

const FORWARD = /\b(guidance|guide|expect(s|ed|ing)?|target(s|ed|ing)?|plan(s|ned|ning)?|outlook|going forward|next (year|two years|three years|few years|quarter)|over the next|medium term|long term|fy\s?'?\d{2}|aim(s|ing)?|capex|will (grow|be|reach|add|open|invest|double)|growth of|we intend|vision|by (fy|20)\d{2}|in the coming)\b/i;
const NUMBER = /(\d+(\.\d+)?\s?(%|percent|per cent|crore|cr\b|bps|basis points|x\b|times|lakh)|₹\s?\d|rs\.?\s?\d|\b\d{2,4}\s+(stores|centres|centers|branches|outlets|plants|labs|hospitals|beds)\b)/i;

/**
 * Sentences from a concall transcript that talk about plans, guidance or targets with a number,
 * kept word for word (nothing rewritten). Analysts' questions can also match, so the caller
 * labels them as transcript sentences, not as management statements only.
 */
export function guidanceQuotes(text: string, max = 8): string[] {
  const clean = text.replace(/\s+/g, ' ');
  const sentences = clean.split(/(?<=[.?!])\s+(?=[A-Z"'(])/).map((s) => s.trim());
  const scored = sentences
    .map((s, i) => ({ s, i, score: (FORWARD.test(s) ? 2 : 0) + (NUMBER.test(s) ? 2 : 0) + (/\b(revenue|top ?line|sales|ebitda|margin|pat|profit|loan book|aum|advances|deposits|roa|npa|capacity|order book)\b/i.test(s) ? 1 : 0) }))
    .filter((x) => x.score >= 4 && x.s.length >= 40 && x.s.length <= 420 && !x.s.endsWith('?'));
  const seen = new Set<string>();
  return scored
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .filter((x) => !seen.has(x.s) && seen.add(x.s))
    .slice(0, max)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.s);
}

/** Growth guidance numbers spotted in quotes (e.g. "20% revenue growth"), offered to the user as hints only. */
export function guidanceHints(quotes: string[]): string[] {
  const hints: string[] = [];
  const re = /(\d{1,2}(\.\d)?)\s?(%|percent|per cent)[^.]{0,60}?\b(growth|grow|revenue|top ?line|sales|loan book|aum|advances|ebitda margin|margin)\b|\b(growth|grow|revenue|top ?line|sales|loan book|aum|advances|margin)\b[^.]{0,40}?(\d{1,2}(\.\d)?)\s?(%|percent|per cent)/gi;
  for (const q of quotes) for (const m of q.matchAll(re)) hints.push(m[0].trim());
  return [...new Set(hints)].slice(0, 6);
}

async function transcriptQuotes(link: string, fetchFn: Fetch, timeoutMs: number): Promise<string[]> {
  const res = await fetchFn(link, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`transcript download failed (HTTP ${res.status})`);
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length > 15_000_000) throw new Error('transcript file too large');
  const pdf = await getDocumentProxy(buf);
  const { text } = await extractText(pdf, { mergePages: true });
  return guidanceQuotes(text);
}

const ddmmyyyy = (d: Date) => `${String(d.getUTCDate()).padStart(2, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${d.getUTCFullYear()}`;

/**
 * Concall filings of the last ~13 months from NSE (unofficial website endpoint; may be blocked),
 * and, for the latest 4 transcripts, forward-looking sentences quoted from the PDF.
 */
export async function fetchConcalls(symbol: string, fetchFn: Fetch = fetch, now = new Date(), timeoutMs = 15_000): Promise<ConcallDoc[]> {
  const headers = { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', 'Accept-Language': 'en-US,en;q=0.9' };
  const page = `${NSE}/get-quotes/equity?symbol=${encodeURIComponent(symbol)}`;
  const home = await fetchFn(page, { headers, signal: AbortSignal.timeout(timeoutMs) });
  const cookies = (home.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
  const from = new Date(now.getTime() - 400 * 86_400_000);
  const url = `${NSE}/api/corporate-announcements?index=equities&symbol=${encodeURIComponent(symbol)}&from_date=${ddmmyyyy(from)}&to_date=${ddmmyyyy(now)}`;
  const res = await fetchFn(url, { headers: { ...headers, Cookie: cookies, Referer: page }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`NSE returned HTTP ${res.status}`);
  const json = (await res.json()) as unknown;
  const rows = Array.isArray(json) ? json : Array.isArray((json as { data?: unknown })?.data) ? (json as { data: unknown[] }).data : null;
  if (!rows) throw new Error('unexpected NSE response format');
  const docs: ConcallDoc[] = pickConcalls(rows).slice(0, 16).map((d) => ({ ...d, quotes: [] }));
  const transcripts = docs.filter((d) => d.kind === 'transcript' && d.link).slice(0, 4);
  await Promise.all(
    transcripts.map(async (d) => {
      try {
        d.quotes = await transcriptQuotes(d.link!, fetchFn, timeoutMs);
      } catch (e) {
        d.error = (e as Error).message;
      }
    }),
  );
  return docs;
}
