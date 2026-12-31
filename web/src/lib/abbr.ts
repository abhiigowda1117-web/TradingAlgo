/**
 * Short forms used in the research report and their meaning in plain words.
 * The first time a short form appears (per section), the report writes the
 * meaning in brackets after it, e.g. "PAT (profit after tax)".
 *
 * Keep in step with src/research/abbr.ts (a test checks both lists match).
 */
export const ABBR: [string, string][] = [
  ['EBITDA', 'operating profit before interest, tax and depreciation'],
  ['EBIT', 'operating profit before interest and tax'],
  ['PAT', 'profit after tax'],
  ['P/E', 'price-to-earnings ratio'],
  ['P/B', 'price-to-book ratio'],
  ['PEG', 'P/E divided by profit growth'],
  ['EV', 'enterprise value'],
  ['EPS', 'earnings per share'],
  ['ROCE', 'return on capital employed'],
  ['ROE', 'return on equity'],
  ['ROA', 'return on assets'],
  ['CAGR', 'average yearly growth rate'],
  ['QoQ', 'quarter on quarter'],
  ['YoY', 'year on year'],
  ['NII', 'net interest income'],
  ['NIM', 'net interest margin'],
  ['GNPA', 'gross non-performing assets, i.e. bad loans'],
  ['NNPA', 'net non-performing assets, after provisions'],
  ['NPA', 'non-performing assets, i.e. bad loans'],
  ['FCF', 'free cash flow'],
  ['Capex', 'capital expenditure on plant, equipment and new capacity'],
  ['D/E', 'debt-to-equity'],
  ['EMA', 'exponential moving average'],
  ['RSI', 'relative strength index'],
  ['MACD', 'moving average convergence divergence'],
  ['P&L', 'profit and loss'],
];

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/&]/g, '\\$&');
// EMA and similar may be followed by a period length ("EMA 50", "EMA 20 / 50 / 200"); the meaning goes after it.
const RULES = ABBR.map(([k, v]) => ({ k, v, re: new RegExp(`(?<![A-Za-z0-9/&])${esc(k)}(?: \\d+(?: / \\d+)*)?(?![A-Za-z0-9/&])`, 'g') }));

/** Bracket depth (open "(" not yet closed) at position i. */
function depthAt(s: string, i: number): number {
  let d = 0;
  for (let j = 0; j < i; j++) {
    if (s[j] === '(') d++;
    else if (s[j] === ')' && d > 0) d--;
  }
  return d;
}

/**
 * Write the meaning in brackets after the first occurrence of each short form.
 * Short forms in `seen` are left alone (already explained nearby) and new ones are added to it.
 * A short form already followed by a bracket, or sitting inside one, is left alone.
 */
export function expandAbbr(text: string, seen: Set<string> = new Set()): string {
  if (!text) return text;
  let out = text;
  for (const r of RULES) {
    if (seen.has(r.k)) continue;
    r.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = r.re.exec(out))) {
      const end = m.index + m[0].length;
      if (depthAt(out, m.index) > 0) continue;
      seen.add(r.k);
      if (/^\s*\(/.test(out.slice(end))) break; // explained already
      out = `${out.slice(0, end)} (${r.v})${out.slice(end)}`;
      break;
    }
  }
  return out;
}

/** Short forms in `text` not yet in `seen`, as "PAT = profit after tax" (adds them to `seen`). */
export function abbrNotes(text: string, seen: Set<string>): string[] {
  const notes: string[] = [];
  for (const r of RULES) {
    if (seen.has(r.k)) continue;
    r.re.lastIndex = 0;
    if (r.re.test(text)) {
      seen.add(r.k);
      notes.push(`${r.k} = ${r.v}`);
    }
  }
  return notes;
}
