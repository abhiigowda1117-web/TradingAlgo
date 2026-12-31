import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';
import { describe, expect, it } from 'vitest';
import { concallKind, fetchConcalls, guidanceHints, guidanceQuotes, pickConcalls } from '../src/research/concalls';
import { industryGuide } from '../src/research/industryGuide';
import { reportId, researchPdf } from '../src/research/pdf';
import { buildSop, fyLabel, parseProjectionInputs } from '../src/research/sop';
import { bankReport, diagReport, SAMPLE_CONCALLS } from './sopFixtures';

const CR = 1e7;

function pdfText(pdf: Buffer): string | null {
  const file = join(mkdtempSync(join(tmpdir(), 'sop-')), 'r.pdf');
  writeFileSync(file, pdf);
  if (process.env.SAMPLE_PDF_DIR) writeFileSync(join(process.env.SAMPLE_PDF_DIR, `${Date.now()}-${pdf.length}.pdf`), pdf);
  try {
    return execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' });
  } catch {
    return null; // pdftotext not installed
  }
}

describe('industry guide (business model in plain words)', () => {
  it('matches the industry and explains it; small finance banks get the loan-mix note', () => {
    expect(industryGuide('Healthcare', 'Diagnostics & Research').key).toBe('diagnostics');
    expect(industryGuide('Technology', 'Information Technology Services').key).toBe('it');
    expect(industryGuide('Financial Services', 'Credit Services').key).toBe('nbfc');
    const sfb = industryGuide('Financial Services', 'Banks - Regional', 'Equitas Small Finance Bank Limited');
    expect(sfb.key).toBe('bank');
    expect(sfb.extra!.join(' ')).toMatch(/microfinance/);
    expect(industryGuide('Financial Services', 'Banks - Regional', 'HDFC Bank Limited').extra!.join(' ')).not.toMatch(/Small finance banks/);
    expect(industryGuide(null, 'Something New').key).toBe('general');
  });
});

describe('step-by-step report (SOP)', () => {
  it('labels Indian financial years and quarters', () => {
    expect(fyLabel('2025-03-31')).toBe('FY25');
    expect(fyLabel('2025-06-30', true)).toBe('Q1 FY26');
    expect(fyLabel('2025-12-31', true)).toBe('Q3 FY26');
    expect(fyLabel('2026-03-31', true)).toBe('Q4 FY26');
  });

  it('P&L: year-on-year and quarter-on-quarter growth, EBITDA and PAT margins, growth verdict', async () => {
    const s = buildSop(await diagReport());
    expect(s.pnl.annual.map((r) => r.label)).toEqual(['FY22', 'FY23', 'FY24', 'FY25']);
    const fy25 = s.pnl.annual.at(-1)!;
    expect(fy25.revenueGrowth).toBeCloseTo(225 / 195 - 1, 6);
    expect(fy25.ebitdaMargin).toBeCloseTo(0.28, 6);
    expect(fy25.patMargin).toBeCloseTo(0.12, 6);
    const q = s.pnl.quarterly.at(-1)!; // Q2 FY27 (Sep 2026): 67 vs 63 (QoQ) and vs 55 (Sep 2025, YoY)
    expect(q.label).toBe('Q2 FY27');
    expect(q.revenueGrowth).toBeCloseTo(67 / 63 - 1, 6);
    expect(q.revenueYoY).toBeCloseTo(67 / 55 - 1, 6);
    expect(s.pnl.quarterly[0]!.revenueYoY).toBeNull();
    expect(s.pnl.growth.tone).toBe('good');
    expect(s.business.guide.key).toBe('diagnostics');
    expect(s.business.assetType.label).toBe('Asset-heavy'); // capex 12% of sales
  });

  it('balance sheet: debt to equity, net cash, receivable days, current ratio', async () => {
    const s = buildSop(await diagReport());
    const c = Object.fromEntries(s.balance.checks.map((x) => [x.label, x]));
    expect(c['Debt to equity']!.value).toBe((30 / 325).toFixed(2));
    expect(c['Debt to equity']!.tone).toBe('good');
    expect(c['Net debt (debt − cash)']!.value).toBe('Net cash ₹15 cr');
    expect(c['Receivable days']!.value).toBe('20 days');
    expect(c['Current ratio']!.value).toBe('2.00');
  });

  it('projection from growth guidance: every step matches the hand calculation', async () => {
    const s = buildSop(await diagReport(), { method: 'growth', growthPct: 20 });
    const p = s.projection;
    expect(p.ok).toBe(true);
    // FY26E: 225 × 1.2 = 270 cr; PAT 12% = 32.4 cr; EPS = 32.4 cr / 5.2 cr shares = ₹6.23; × P/E 55 = ₹342.69
    expect(p.years[0]).toMatchObject({ label: 'FY26E' });
    expect(p.years[0]!.revenue / CR).toBeCloseTo(270, 6);
    expect(p.years[0]!.ebitda! / CR).toBeCloseTo(75.6, 6);
    expect(p.years[0]!.pat / CR).toBeCloseTo(32.4, 6);
    expect(p.years[0]!.eps).toBeCloseTo(6.2308, 3);
    expect(p.years[0]!.price).toBeCloseTo(342.69, 1);
    expect(p.years[0]!.marketCap! / CR).toBeCloseTo(32.4 * 55, 6);
    // FY27E: 324 cr revenue, PAT 38.88 cr, price ₹411.23 → +37.1% vs ₹300
    expect(p.years[1]!.revenue / CR).toBeCloseTo(324, 6);
    expect(p.years[1]!.price).toBeCloseTo(411.23, 1);
    expect(p.upside).toBeCloseTo(411.23 / 300 - 1, 3);
    expect(p.steps.map((x) => x.label)).toEqual(['Revenue FY26E', 'EBITDA FY26E', 'PAT (net profit) FY26E', 'EPS FY26E', 'Market cap FY26E', 'Share price FY26E', 'Change vs today’s price by FY27E']);
    expect(p.steps[0]!.working).toBe('₹225 cr × (1 + 20.0%)');
    expect(p.steps[0]!.value).toBe('₹270 cr');
  });

  it('projection from capacity guidance: 50 → 75 centres in 2 years means 1.5× revenue', async () => {
    const s = buildSop(await diagReport(), { method: 'capacity', unitsNow: 50, unitsLater: 75, unitYears: 2, unitName: 'centres' });
    const p = s.projection;
    expect(p.method).toBe('Capacity guidance: 50 → 75 centres in 2 years');
    expect(p.years[1]!.revenue / CR).toBeCloseTo(225 * 1.5, 6);
    expect(p.steps[0]).toMatchObject({ label: 'Revenue per unit today', value: '₹4.5 cr' });
    expect(p.steps[1]).toMatchObject({ label: 'Revenue when 75 centres run', working: '₹4.5 cr × 75', value: '₹337.5 cr' });
    expect(p.steps[2]!.value).toBe(`${((Math.sqrt(1.5) - 1) * 100).toFixed(1)}%`);
  });

  it('projection with your own margins and P/E, and without guidance (past growth, clearly labelled)', async () => {
    const r = await diagReport();
    const own = buildSop(r, { method: 'growth', growthPct: 10, patMarginPct: 15, targetPe: 40 }).projection;
    expect(own.years[0]!.pat / CR).toBeCloseTo(225 * 1.1 * 0.15, 6);
    expect(own.years[0]!.price).toBeCloseTo(((225 * 1.1 * 0.15 * CR) / 5.2e7) * 40, 6);
    const none = buildSop(r).projection;
    expect(none.method).toMatch(/Past growth/);
    expect(none.basis).toMatch(/No guidance was entered/);
    expect(none.years[0]!.revenue / CR).toBeCloseTo(225 * (225 / 150) ** (1 / 3), 1); // CAGR uses exact days between statement dates
  });

  it('banks: margin (NII ÷ assets), ROA, NPA marked Not Available (never made up), no EBITDA', async () => {
    const s = buildSop(await bankReport());
    expect(s.lender).toBe(true);
    expect(s.business.guide.extra!.join(' ')).toMatch(/microfinance/);
    const h = Object.fromEntries(s.lenderHealth!.map((x) => [x.label, x]));
    // FY25: NII 2,500 cr; average assets (40,000 + 35,000) / 2 = 37,500 cr → 6.67%; ROA 600 / 37,500 = 1.60%
    expect(h['Margin = NII ÷ average total assets']!.value).toBe('6.67%');
    expect(h['ROA (return on assets)']!.value).toBe('1.60%');
    expect(h['ROA (return on assets)']!.tone).toBe('good');
    expect(h['GNPA / NNPA']!.value).toBe('Not Available');
    expect(s.pnl.annual.every((r) => r.ebitda === null)).toBe(true);
    expect(s.projection.note).toMatch(/price-to-book/);
  });

  it('concalls: notes and quotes flow into the report; guidance numbers are offered as hints', async () => {
    const s = buildSop(await diagReport(async () => SAMPLE_CONCALLS), { method: 'growth', notes: 'Q1: 20% growth guided\nQ4: 75 centres by FY28' });
    expect(s.concall.status).toBe('ok');
    expect(s.concall.items).toHaveLength(2);
    expect(s.concall.hints.join(' ')).toMatch(/20% for FY27|revenue growth of about 20%/);
    expect(s.concall.notes).toBe('Q1: 20% growth guided\nQ4: 75 centres by FY28');
    expect(s.checklist[4]!.value).toBe('Notes added');
  });

  it('checks the projection inputs', () => {
    const q = (s: string) => parseProjectionInputs(new URLSearchParams(s));
    expect(q('growth=20&pe=30')).toMatchObject({ method: 'growth', growthPct: 20, targetPe: 30 });
    expect(q('method=capacity&unitsNow=50&unitsLater=75&unitYears=2&unitName=centres')).toMatchObject({ method: 'capacity', unitsNow: 50, unitsLater: 75 });
    expect(() => q('growth=abc')).toThrow(/Growth %/);
    expect(() => q('growth=500')).toThrow(/Growth %/);
    expect(() => q('pe=0')).toThrow(/P\/E/);
    expect(() => q('unitName=<script>')).toThrow(/Unit name/);
    expect(() => q(`notes=${'a'.repeat(3001)}`)).toThrow(/3,000/);
  });
});

describe('concall transcripts', () => {
  it('finds concall filings among NSE announcements', () => {
    const rows = [
      { an_dt: '12-Aug-2026 10:00:00', desc: 'Analysts/Institutional Investor Meet/Con. Call Updates', attchmntText: 'Transcript of the earnings conference call', attchmntFile: 'https://nsearchives.nseindia.com/a.pdf' },
      { an_dt: '01-Aug-2026 10:00:00', desc: 'Outcome of Board Meeting', attchmntText: 'Dividend' },
      { an_dt: '05-Aug-2026 10:00:00', desc: 'Investor Presentation', attchmntFile: 'https://nsearchives.nseindia.com/b.pdf' },
    ];
    const c = pickConcalls(rows);
    expect(c.map((x) => [x.date, x.kind])).toEqual([
      ['2026-08-12', 'transcript'],
      ['2026-08-05', 'presentation'],
    ]);
    expect(concallKind('Audio recording of the call')).toBe('audio');
  });

  it('keeps forward-looking sentences with numbers word for word, skips questions and chatter', () => {
    const text =
      'Good morning everyone and welcome to the call. Our revenue grew 18% this quarter on strong volumes. ' +
      'Going forward, we expect revenue growth of 20% to 22% in FY27. Can you tell us what margin you expect next year? ' +
      'We plan to add 25 centres over the next two years with a capex of ₹210 crore. Thank you all for joining.';
    const q = guidanceQuotes(text);
    expect(q).toEqual(['Going forward, we expect revenue growth of 20% to 22% in FY27.', 'We plan to add 25 centres over the next two years with a capex of ₹210 crore.']);
    expect(guidanceHints(q)[0]).toMatch(/revenue growth of 20%/);
  });

  it('downloads the transcript PDF and quotes it (end to end with a fake NSE)', async () => {
    const transcript = await new Promise<Buffer>((resolve) => {
      const d = new PDFDocument();
      const parts: Buffer[] = [];
      d.on('data', (c: Buffer) => parts.push(c));
      d.on('end', () => resolve(Buffer.concat(parts)));
      d.text('Welcome to the Q1 FY27 earnings call. We expect revenue growth of about 20% for FY27, driven by new centres. Thank you.');
      d.end();
    });
    const urls: string[] = [];
    const fake = (async (url: string) => {
      urls.push(url);
      if (url.includes('/api/corporate-announcements'))
        return new Response(JSON.stringify([{ an_dt: '12-Aug-2026 10:00:00', desc: 'Con. Call Updates', attchmntText: 'Transcript of the earnings call', attchmntFile: 'https://nsearchives.nseindia.com/t.pdf' }]), { status: 200 });
      if (url.endsWith('t.pdf')) return new Response(transcript, { status: 200 });
      return new Response('ok', { status: 200, headers: { 'set-cookie': 'nsit=abc; Path=/' } });
    }) as typeof fetch;
    const docs = await fetchConcalls('DIAGCO', fake, new Date('2026-11-02T00:00:00Z'));
    expect(urls[1]).toMatch(/from_date=28-09-2025&to_date=02-11-2026/);
    expect(docs).toHaveLength(1);
    expect(docs[0]!.quotes).toEqual(['We expect revenue growth of about 20% for FY27, driven by new centres.']);
  });

  it('a transcript that cannot be read is reported, not hidden', async () => {
    const fake = (async (url: string) =>
      url.includes('/api/') ? new Response(JSON.stringify([{ an_dt: '12-Aug-2026', desc: 'Transcript of call', attchmntFile: 'https://nsearchives.nseindia.com/t.pdf' }])) : url.endsWith('t.pdf') ? new Response('nope', { status: 404 }) : new Response('ok')) as typeof fetch;
    const docs = await fetchConcalls('DIAGCO', fake);
    expect(docs[0]!.error).toMatch(/HTTP 404/);
  });
});

describe('PDF report in the step-by-step format', () => {
  it('has the cover, the 8 numbered steps in order, the projection workings and page numbers', async () => {
    const r = await diagReport(async () => SAMPLE_CONCALLS);
    const pdf = await researchPdf(r, 'abhi', { method: 'growth', growthPct: 20, notes: 'Management guided 20% growth for FY27.' });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    const text = pdfText(pdf);
    if (text === null) return;
    const order = [
      'Key data',
      'Contents Investment summary 3 1. Business model',
      'Investment summary The main findings',
      'Verdict at a glance',
      'Business model What do they sell',
      'P&L (profit and loss): growth and margins Is the business growing',
      'Return ratios and cash flow How well',
      'Balance sheet health Debt, cash',
      'Concalls: what management plans Read 3–4 quarters',
      'Projection from guidance Using management',
      'Valuation and peers Is the price sensible',
      'Sensitivity',
      'Technical view Where the share price',
      'Quality checklist (Warren Buffett’s tests)',
      'News and corporate announcements Recent',
      'Risks and red flags',
      'Words used in this report',
      'Sources and disclosures Where every figure',
    ];
    let at = -1;
    for (const s of order) {
      const i = text.replace(/\s+/g, ' ').indexOf(s, at + 1);
      expect(i, s).toBeGreaterThan(at);
      at = i;
    }
    const flat = text.replace(/\s+/g, ' ');
    expect(flat).toContain('How a diagnostics (pathology labs and radiology) business works');
    expect(flat).toContain('₹225 cr × (1 + 20.0%)');
    expect(flat).toContain('₹411.23');
    expect(flat).toContain('Management guided 20% growth for FY27.');
    expect(flat).toContain('We plan to take our centres from 50 to 75');
    expect(flat).toContain(reportId(r));
    expect(flat).toMatch(/Page 1 of \d+/);
    const pages = Number(/Page 1 of (\d+)/.exec(flat)![1]);
    expect(pages).toBeGreaterThanOrEqual(15);
    expect(pages).toBeLessThanOrEqual(20);
  });

  it('bank report shows margin, ROA and NPA, and no EBITDA column', async () => {
    const text = pdfText(await researchPdf(await bankReport(), 'abhi'));
    if (text === null) return;
    const flat = text.replace(/\s+/g, ' ');
    expect(flat).toContain('Bank health: margin, ROA (return on assets) and NPA');
    expect(flat).toContain('GNPA / NNPA');
    expect(flat).toContain('Small finance banks');
    expect(flat).not.toContain('EBITDA margin Not');
  });
});
