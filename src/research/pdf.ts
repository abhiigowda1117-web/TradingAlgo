import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import type { ResearchReport } from './research';
import { buildSop, cr, pc, rs, type Check, type PnlRow, type ProjectionInputs, type SopReport, type Tone } from './sop';

const require = createRequire(import.meta.url);
/** DejaVu Sans has the ₹ sign (the built-in PDF fonts do not). */
const FONT = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const FONT_BOLD = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf');

const INK = '#1f2937';
const MUTED = '#6b7280';
const LINE = '#e5e7eb';
const ZEBRA = '#f9fafb';
const TONE: Record<Tone, { fg: string; bg: string; tag: string }> = {
  good: { fg: '#15803d', bg: '#dcfce7', tag: 'Good' },
  ok: { fg: '#b45309', bg: '#fef3c7', tag: 'OK' },
  bad: { fg: '#b91c1c', bg: '#fee2e2', tag: 'Weak' },
  unknown: { fg: '#6b7280', bg: '#f3f4f6', tag: 'N/A' },
};
/** One colour per step so the report is easy to follow. */
const COLOR = {
  cover: '#1e3a8a',
  business: '#2563eb',
  pnl: '#059669',
  balance: '#7c3aed',
  concall: '#ea580c',
  projection: '#4f46e5',
  valuation: '#0891b2',
  risks: '#dc2626',
  glossary: '#475569',
};
const LIGHT: Record<string, string> = {
  '#2563eb': '#eff6ff',
  '#059669': '#ecfdf5',
  '#7c3aed': '#f5f3ff',
  '#ea580c': '#fff7ed',
  '#4f46e5': '#eef2ff',
  '#0891b2': '#ecfeff',
  '#dc2626': '#fef2f2',
  '#475569': '#f8fafc',
  '#1e3a8a': '#eff6ff',
};
const M = 44;

/** Report number: symbol + date, so the same company on the same day gets the same number. */
export const reportId = (r: { symbol: string; generatedAt: string }) => `AT-${r.symbol}-${r.generatedAt.slice(0, 10).replace(/-/g, '')}`;

const ist = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' IST';

/**
 * Company research as a colourful, beginner-friendly PDF in the step-by-step format:
 * business model → P&L growth and margins → balance sheet → concalls → projection → valuation → risks.
 */
export function researchPdf(r: ResearchReport, preparedBy: string, inputs?: ProjectionInputs): Promise<Buffer> {
  return sopPdf(buildSop(r, inputs), preparedBy);
}

export function sopPdf(s: SopReport, preparedBy: string): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: M + 16, bottom: M + 12, left: M, right: M },
    bufferPages: true,
    info: { Title: `Research report: ${s.name} (${s.symbol})`, Author: `AlgoTrade (${preparedBy})`, Subject: 'Company research report', Creator: 'AlgoTrade' },
  });
  doc.registerFont('R', FONT);
  doc.registerFont('B', FONT_BOLD);
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const W = doc.page.width - 2 * M;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const ensure = (h: number) => {
    if (doc.y + h > bottom()) doc.addPage();
  };
  let section = 0;
  let color = COLOR.business;

  const text = (t: string, o: { size?: number; bold?: boolean; color?: string; x?: number; width?: number; gap?: number } = {}) => {
    doc.font(o.bold ? 'B' : 'R').fontSize(o.size ?? 9.5).fillColor(o.color ?? INK).text(t, o.x ?? M, doc.y, { width: o.width ?? W, lineGap: 2 });
    doc.moveDown(o.gap ?? 0.35);
  };
  const heading = (title: string, c: string, subtitle?: string) => {
    section += 1;
    color = c;
    doc.addPage();
    const y = doc.y;
    doc.font('R').fontSize(9);
    const subH = subtitle ? doc.heightOfString(subtitle, { width: W - 56 }) : 0;
    const bandH = subtitle ? 34 + subH + 4 : 34;
    doc.roundedRect(M, y, W, bandH, 6).fill(c);
    doc.circle(M + 22, y + 17, 12).fill('#ffffff');
    doc.font('B').fontSize(12).fillColor(c).text(String(section), M + 10, y + 10, { width: 24, align: 'center' });
    doc.font('B').fontSize(15).fillColor('#ffffff').text(title, M + 44, y + 8, { width: W - 56 });
    if (subtitle) doc.font('R').fontSize(9).fillColor('#e0e7ff').text(subtitle, M + 44, y + 30, { width: W - 56 });
    doc.y = y + bandH + 12;
  };
  const sub = (t: string) => {
    ensure(90); // keep the heading with at least the first lines below it
    doc.moveDown(0.3);
    const y = doc.y;
    doc.rect(M, y + 1, 3, 13).fill(color);
    doc.font('B').fontSize(11).fillColor(color).text(t, M + 9, y, { width: W - 9 });
    doc.moveDown(0.35);
  };
  /** Light coloured box with a bold label, e.g. "In simple words". */
  const box = (label: string, body: string | string[], c = color) => {
    const lines = Array.isArray(body) ? body : [body];
    doc.font('R').fontSize(9.3);
    const inner = W - 24;
    const h = 22 + lines.reduce((sum, l) => sum + doc.heightOfString(l, { width: inner - 10, lineGap: 2 }) + 3, 0);
    ensure(h + 8);
    const y = doc.y;
    doc.roundedRect(M, y, W, h, 6).fill(LIGHT[c] ?? '#f8fafc');
    doc.rect(M, y, 4, h).fill(c);
    doc.font('B').fontSize(9.5).fillColor(c).text(label, M + 14, y + 7, { width: inner });
    let ly = y + 21;
    for (const l of lines) {
      doc.font('R').fontSize(9.3).fillColor(INK);
      if (lines.length > 1) doc.text('•', M + 14, ly);
      doc.text(l, M + (lines.length > 1 ? 24 : 14), ly, { width: inner - 10, lineGap: 2 });
      ly = doc.y + 3;
    }
    doc.y = y + h + 8;
  };
  const tag = (t: Tone, x: number, y: number) => {
    const s = TONE[t];
    doc.roundedRect(x, y, 40, 14, 7).fill(s.bg);
    doc.font('B').fontSize(7.5).fillColor(s.fg).text(s.tag, x, y + 3, { width: 40, align: 'center' });
  };
  /** Checks as rows: name, value, coloured tag, plain explanation. */
  const checks = (cs: Check[]) => {
    for (const c of cs) {
      doc.font('R').fontSize(8.6);
      doc.font('B').fontSize(9);
      const lh = Math.max(doc.heightOfString(c.label, { width: 122 }), doc.heightOfString(c.value, { width: 88 }));
      doc.font('R').fontSize(8.6);
      const eh = c.explain ? doc.heightOfString(c.explain, { width: W - 282, lineGap: 1.5 }) : 0;
      const h = Math.max(24, eh + 12, lh + 12);
      ensure(h + 2);
      const y = doc.y;
      doc.roundedRect(M, y, W, h, 4).fill(TONE[c.tone].bg === '#f3f4f6' ? '#fafafa' : '#ffffff').lineWidth(0.6).strokeColor(LINE).roundedRect(M, y, W, h, 4).stroke();
      doc.rect(M, y, 4, h).fill(TONE[c.tone].fg);
      doc.font('B').fontSize(9).fillColor(INK).text(c.label, M + 10, y + 6, { width: 122 });
      doc.font('B').fontSize(9).fillColor(c.tone === 'unknown' ? INK : TONE[c.tone].fg).text(c.value, M + 136, y + 6, { width: 88 });
      tag(c.tone, M + 228, y + 5);
      doc.font('R').fontSize(8.6).fillColor(MUTED).text(c.explain, M + 274, y + 6, { width: W - 282, lineGap: 1.5 });
      doc.y = y + h + 3;
    }
    doc.moveDown(0.3);
  };
  /** Table with a coloured header; repeats the header after a page break. */
  const table = (cols: { label: string; w: number; align?: 'left' | 'right' | 'center' }[], rows: string[][], o: { size?: number; tones?: (Tone | null)[][] } = {}) => {
    const size = o.size ?? 8.4;
    const widths = cols.map((c) => c.w * W);
    const pad = 4;
    const rh = (cells: string[], font: 'R' | 'B') =>
      Math.max(
        ...cells.map((c, i) => {
          doc.font(font === 'B' || i === 0 ? 'B' : 'R').fontSize(size); // first column is drawn bold
          return doc.heightOfString(c || ' ', { width: widths[i]! - 2 * pad });
        }),
      ) + 2 * pad;
    const drawHeader = () => {
      const cells = cols.map((c) => c.label);
      const h = rh(cells, 'B');
      const y = doc.y;
      doc.rect(M, y, W, h).fill(color);
      let x = M;
      cells.forEach((c, i) => {
        doc.font('B').fontSize(size).fillColor('#ffffff').text(c, x + pad, y + pad, { width: widths[i]! - 2 * pad, align: cols[i]!.align ?? 'left' });
        x += widths[i]!;
      });
      doc.y = y + h;
    };
    ensure(rh(cols.map((c) => c.label), 'B') + (rows[0] ? rh(rows[0], 'R') : 0) + 4);
    drawHeader();
    rows.forEach((row, ri) => {
      const h = rh(row, 'R');
      if (doc.y + h > bottom()) {
        doc.addPage();
        drawHeader();
      }
      const y = doc.y;
      if (ri % 2) doc.rect(M, y, W, h).fill(ZEBRA);
      let x = M;
      row.forEach((c, i) => {
        const t = o.tones?.[ri]?.[i];
        doc.font(i === 0 ? 'B' : 'R').fontSize(size).fillColor(t ? TONE[t].fg : INK).text(c || ' ', x + pad, y + pad, { width: widths[i]! - 2 * pad, align: cols[i]!.align ?? 'left' });
        x += widths[i]!;
      });
      doc.moveTo(M, y + h).lineTo(M + W, y + h).lineWidth(0.4).strokeColor(LINE).stroke();
      doc.y = y + h;
    });
    doc.moveDown(0.6);
  };
  /** Side-by-side bars for two series (e.g. revenue and profit) by period. */
  const bars = (labels: string[], series: { name: string; color: string; values: (number | null)[] }[]) => {
    const h = 130;
    ensure(h + 40);
    const y0 = doc.y;
    const all = series.flatMap((s) => s.values).filter((v): v is number => v !== null && Number.isFinite(v));
    if (!all.length) return;
    const max = Math.max(...all, 0);
    const min = Math.min(...all, 0);
    const span = max - min || 1;
    const top = y0 + 16;
    const zero = top + (max / span) * h;
    const group = W / labels.length;
    const bw = Math.min(26, (group - 14) / series.length);
    // legend
    let lx = M;
    for (const s of series) {
      doc.rect(lx, y0, 9, 9).fill(s.color);
      doc.font('R').fontSize(8).fillColor(INK).text(s.name, lx + 13, y0, { lineBreak: false });
      lx += 13 + doc.widthOfString(s.name) + 16;
    }
    doc.moveTo(M, zero).lineTo(M + W, zero).lineWidth(0.6).strokeColor('#9ca3af').stroke();
    labels.forEach((l, i) => {
      const gx = M + i * group + (group - bw * series.length) / 2;
      series.forEach((s, si) => {
        const v = s.values[i];
        if (v === null || v === undefined || !Number.isFinite(v)) return;
        const bh = (Math.abs(v) / span) * h;
        const x = gx + si * bw;
        const y = v >= 0 ? zero - bh : zero;
        doc.rect(x + 1, y, bw - 2, Math.max(bh, 0.5)).fill(v >= 0 ? s.color : TONE.bad.fg);
        doc.font('R').fontSize(6.3).fillColor(INK).text(`${Math.round(v / 1e7).toLocaleString('en-IN')}`, x - 6, v >= 0 ? y - 9 : y + bh + 1, { width: bw + 12, align: 'center', lineBreak: false });
      });
      doc.font('B').fontSize(7.5).fillColor(MUTED).text(l, M + i * group, top + h + 6, { width: group, align: 'center', lineBreak: false });
    });
    doc.y = top + h + 20;
    text('Figures in ₹ crore.', { size: 7.5, color: MUTED });
  };
  const growthCell = (v: number | null | undefined): [string, Tone | null] => (v === null || v === undefined || !Number.isFinite(v) ? ['–', null] : [`${v >= 0 ? '▲' : '▼'} ${pc(Math.abs(v))}`, v >= 0 ? 'good' : 'bad']);
  const pnlTable = (rows: PnlRow[], quarter: boolean) => {
    const cols = [
      { label: quarter ? 'Quarter' : 'Year', w: 0.11 },
      { label: 'Revenue', w: 0.12, align: 'right' as const },
      { label: quarter ? 'QoQ' : 'YoY growth', w: 0.11, align: 'right' as const },
      ...(quarter ? [{ label: 'YoY', w: 0.1, align: 'right' as const }] : []),
      ...(s.lender ? [] : [
        { label: 'EBITDA', w: 0.11, align: 'right' as const },
        { label: 'EBITDA margin', w: 0.1, align: 'right' as const },
      ]),
      { label: 'PAT', w: 0.11, align: 'right' as const },
      { label: 'PAT margin', w: 0.1, align: 'right' as const },
      { label: quarter ? 'PAT YoY' : 'PAT growth', w: 0.1, align: 'right' as const },
    ];
    const total = cols.reduce((a, c) => a + c.w, 0);
    cols.forEach((c) => (c.w = c.w / total));
    const tones: (Tone | null)[][] = [];
    const data = rows.map((p) => {
      const g1 = growthCell(p.revenueGrowth);
      const g2 = growthCell(p.revenueYoY);
      const g3 = growthCell(quarter ? p.patYoY : p.patGrowth);
      const row = [p.label, cr(p.revenue), g1[0], ...(quarter ? [g2[0]] : []), ...(s.lender ? [] : [cr(p.ebitda), pc(p.ebitdaMargin)]), cr(p.pat), pc(p.patMargin), g3[0]];
      const t: (Tone | null)[] = [null, null, g1[1], ...(quarter ? [g2[1]] : []), ...(s.lender ? [] : [null, null]), null, null, g3[1]];
      tones.push(t);
      return row;
    });
    table(cols, data, { tones, size: 8 });
  };

  // ======================= Cover =======================
  {
    const y = doc.y - 16;
    doc.roundedRect(M, y, W, 118, 10).fill(COLOR.cover);
    doc.font('B').fontSize(8.5).fillColor('#bfdbfe').text('ALGOTRADE · COMPANY RESEARCH REPORT', M + 18, y + 14, { characterSpacing: 1 });
    doc.font('B').fontSize(22).fillColor('#ffffff').text(s.name, M + 18, y + 30, { width: W - 36 });
    doc.font('R').fontSize(10.5).fillColor('#dbeafe').text(`NSE: ${s.symbol}${s.sector ? `  ·  ${s.sector}` : ''}${s.industry ? `  ·  ${s.industry}` : ''}`, M + 18, doc.y + 2, { width: W - 36 });
    doc.font('R').fontSize(8.5).fillColor('#bfdbfe').text(`Report ${reportId(s)}  ·  ${ist(s.generatedAt)}  ·  Prepared by ${preparedBy}`, M + 18, y + 96, { width: W - 36 });
    doc.y = y + 132;
  }
  // Snapshot cards (3 × 2)
  {
    const cw = (W - 20) / 3;
    const ch = 54;
    const y0 = doc.y;
    s.snapshot.forEach((c, i) => {
      const x = M + (i % 3) * (cw + 10);
      const y = y0 + Math.floor(i / 3) * (ch + 10);
      doc.roundedRect(x, y, cw, ch, 8).fill(TONE[c.tone].bg === '#f3f4f6' ? '#f1f5f9' : TONE[c.tone].bg);
      doc.font('R').fontSize(8.5).fillColor(MUTED).text(c.label, x + 12, y + 10, { width: cw - 24 });
      doc.font('B').fontSize(15).fillColor(c.tone === 'unknown' ? INK : TONE[c.tone].fg).text(c.value, x + 12, y + 25, { width: cw - 24 });
    });
    doc.y = y0 + 2 * (ch + 10) + 6;
  }
  // The five steps of the method
  {
    text('How this report works: the same 5 steps for every company', { bold: true, size: 10.5, color: COLOR.cover, gap: 0.5 });
    const steps: [string, string][] = [
      ['1 Business model', COLOR.business],
      ['2 P&L growth', COLOR.pnl],
      ['3 Balance sheet', COLOR.balance],
      ['4 Concalls', COLOR.concall],
      ['5 Projection', COLOR.projection],
    ];
    const sw = (W - 4 * 14) / 5;
    const y = doc.y;
    steps.forEach(([t, c], i) => {
      const x = M + i * (sw + 14);
      doc.roundedRect(x, y, sw, 26, 13).fill(c);
      doc.font('B').fontSize(8.3).fillColor('#ffffff').text(t, x, y + 8.5, { width: sw, align: 'center' });
      if (i < 4) doc.font('B').fontSize(11).fillColor('#9ca3af').text('›', x + sw + 3, y + 5, { width: 10 });
    });
    doc.y = y + 38;
  }
  color = COLOR.cover;
  sub('Verdict at a glance');
  checks(s.checklist);
  if (s.warnings.length) box('Data warnings', s.warnings, COLOR.risks);

  // ======================= 1. Business model =======================
  const g = s.business.guide;
  heading('Business model', COLOR.business, 'What do they sell, how is it made and sold, and who pays? Understand this before any number.');
  sub('What the company says it does');
  text(s.business.description ?? 'Not Available. Read the latest annual report (NSE quote page → Annual Reports).');
  sub(`How a ${g.title.toLowerCase()} business works`);
  text('A general guide for this type of business, to help you read the company’s own reports. Check the investor presentation for this company’s exact mix.', { size: 8.3, color: MUTED });
  table(
    [
      { label: 'Question', w: 0.24 },
      { label: 'In simple words', w: 0.76 },
    ],
    [
      ['What do they sell?', g.sells],
      ['How is it made? (raw material)', g.makes],
      ['How is it sold?', g.sold],
      ['Who are the end customers?', g.customers],
      ['Asset-heavy or light?', `${s.business.assetType.label}. ${s.business.assetType.basis}`],
      ['How does it make money?', g.earns],
    ],
    { size: 8.8 },
  );
  if (g.extra?.length) box('Good to know', g.extra);
  box('Numbers that matter most for this business', g.watch);
  if (s.business.officers.length) {
    sub('Key people');
    text(s.business.officers.slice(0, 6).join(' · '), { size: 9 });
  }

  // ======================= 2. P&L =======================
  heading('P&L: growth and margins', COLOR.pnl, 'Is the business growing quarter on quarter and year on year? No growth means no reason to invest.');
  box(s.pnl.growth.tone === 'good' ? 'Verdict: growing' : s.pnl.growth.tone === 'bad' ? 'Verdict: not growing' : s.pnl.growth.tone === 'ok' ? 'Verdict: mixed growth' : 'Verdict: not enough data', [s.pnl.growth.verdict, ...s.pnl.growth.reasons], s.pnl.growth.tone === 'good' ? TONE.good.fg : s.pnl.growth.tone === 'bad' ? TONE.bad.fg : COLOR.pnl);
  if (s.pnl.annual.length) {
    sub('Revenue and profit by year');
    bars(
      s.pnl.annual.map((p) => p.label),
      [
        { name: s.lender ? 'Total income' : 'Revenue', color: COLOR.business, values: s.pnl.annual.map((p) => p.revenue) },
        ...(s.lender ? [] : [{ name: 'EBITDA', color: '#f59e0b', values: s.pnl.annual.map((p) => p.ebitda) }]),
        { name: 'PAT (net profit)', color: COLOR.pnl, values: s.pnl.annual.map((p) => p.pat) },
      ],
    );
    sub('Year on year (annual)');
    pnlTable(s.pnl.annual, false);
  } else text('Annual figures: Not Available.', { color: MUTED });
  sub('Quarter on quarter (latest quarters)');
  if (s.pnl.quarterly.length) pnlTable(s.pnl.quarterly.slice(-6), true);
  else text('Quarterly figures: Not Available from the free data feed. Check the latest results on NSE.', { color: MUTED });
  sub('Margins: how much of each ₹100 is kept');
  checks(s.pnl.margins);
  if (s.lenderHealth) {
    sub('Bank health: margin, ROA and NPA');
    checks(s.lenderHealth);
  }

  // ======================= 3. Balance sheet =======================
  heading('Balance sheet health', COLOR.balance, 'Debt, cash, receivables and the safety cushion. A growing company with a weak balance sheet can still sink.');
  checks(s.balance.checks);
  if (s.balance.rows.length && s.lender) {
    sub('Balance sheet by year');
    table(
      [
        { label: 'Year', w: 0.14 },
        { label: 'Borrowings', w: 0.22, align: 'right' },
        { label: 'Equity (own money)', w: 0.22, align: 'right' },
        { label: 'Total assets', w: 0.22, align: 'right' },
        { label: 'Assets ÷ equity', w: 0.2, align: 'right' },
      ],
      s.balance.rows.map((b) => [b.period, cr(b.debt), cr(b.equity), cr(b.totalAssets), b.totalAssets !== null && b.equity ? `${(b.totalAssets / b.equity).toFixed(1)}x` : 'Not Available']),
    );
  } else if (s.balance.rows.length) {
    sub('Balance sheet by year');
    table(
      [
        { label: 'Year', w: 0.08 },
        { label: 'Total debt', w: 0.13, align: 'right' },
        { label: 'Equity', w: 0.13, align: 'right' },
        { label: 'Debt / equity', w: 0.11, align: 'right' },
        { label: 'Cash', w: 0.12, align: 'right' },
        { label: 'Receivables', w: 0.15, align: 'right' },
        { label: 'Receivable days', w: 0.14, align: 'right' },
        { label: 'Total assets', w: 0.14, align: 'right' },
      ],
      s.balance.rows.map((b) => [b.period, cr(b.debt), cr(b.equity), b.debtToEquity === null ? 'Not Available' : b.debtToEquity.toFixed(2), cr(b.cash), cr(b.receivables), b.receivableDays === null ? 'Not Available' : `${b.receivableDays.toFixed(0)}`, cr(b.totalAssets)]),
      { size: 7.9 },
    );
  }
  box('In simple words', s.lender ? 'For a lender, debt is its raw material. Watch the safety cushion (equity), ROA and bad loans (NPA) instead of debt to equity.' : 'Low debt, cash in hand, customers who pay quickly and profit turning into cash are signs of a healthy balance sheet.');

  // ======================= 4. Concalls =======================
  heading('Concalls: what management plans', COLOR.concall, 'Read 3–4 quarters of concalls to understand management’s thinking and their 3–5 year vision. No surprises later.');
  box('Questions to answer from the concalls', s.concall.questions);
  if (s.concall.notes) box('Your notes from the concalls', s.concall.notes.split(/\r?\n/).filter((l) => l.trim()), COLOR.concall);
  const withQuotes = s.concall.items.filter((d) => d.kind === 'transcript');
  if (s.concall.status === 'ok' && s.concall.items.length) {
    sub('Concall filings on NSE (latest first)');
    table(
      [
        { label: 'Date', w: 0.13 },
        { label: 'Type', w: 0.14 },
        { label: 'Filing', w: 0.73 },
      ],
      s.concall.items.slice(0, 10).map((d) => [d.date, d.kind[0]!.toUpperCase() + d.kind.slice(1), d.subject + (d.link ? `\n${d.link}` : '')]),
      { size: 7.8 },
    );
    for (const d of withQuotes.slice(0, 4)) {
      sub(`Transcript ${d.date}: sentences about plans and guidance`);
      if (d.quotes.length) {
        text('Copied word for word from the transcript (may include analysts’ questions). Read the full transcript for context.', { size: 8, color: MUTED });
        for (const q of d.quotes) {
          doc.font('R').fontSize(8.8);
          const h = doc.heightOfString(`“${q}”`, { width: W - 26, lineGap: 1.5 }) + 10;
          ensure(h + 4);
          const y = doc.y;
          doc.roundedRect(M, y, W, h, 4).fill('#fff7ed');
          doc.rect(M, y, 3, h).fill(COLOR.concall);
          doc.font('R').fontSize(8.8).fillColor(INK).text(`“${q}”`, M + 14, y + 5, { width: W - 26, lineGap: 1.5 });
          doc.y = y + h + 4;
        }
      } else text(d.error ? `Could not read this transcript automatically (${d.error}). Open the link above.` : 'No sentences with numbers about plans were found. Open the link above.', { size: 8.5, color: MUTED });
    }
    if (s.concall.hints.length) box('Possible guidance numbers spotted (check them in the transcript)', s.concall.hints, COLOR.concall);
  } else {
    box('Where to find the concalls', [
      s.concall.status === 'unavailable' ? `Could not fetch them automatically (${s.concall.error ?? 'NSE blocked the request'}).` : s.concall.status === 'not_loaded' ? 'Concall filings were not loaded for this report (tick “Fresh data” and search again to load them).' : 'No concall filings were found on NSE in the last year.',
      `Open NSE corporate announcements: ${s.concall.link}`,
      'Search for "transcript" or "conference call". Many companies also post transcripts on their website (Investors section).',
    ]);
  }

  // ======================= 5. Projection =======================
  heading('Projection from guidance', COLOR.projection, 'Using management’s guidance, project the next two years, then the market cap and share price. Every step is shown so you can do it by hand.');
  const p = s.projection;
  if (!p.ok) box('Projection not possible', p.why ?? 'Not enough data.');
  else {
    box('Method', [p.method, p.basis]);
    sub('Assumptions');
    table(
      [
        { label: 'Assumption', w: 0.3 },
        { label: 'Value', w: 0.18, align: 'right' },
        { label: 'Where it comes from', w: 0.52 },
      ],
      p.assumptions.map((a) => [a.label, a.value, a.explain]),
      { size: 8.4 },
    );
    sub(`Step by step (from ${p.baseLabel} actuals)`);
    table(
      [
        { label: 'Step', w: 0.3 },
        { label: 'Working', w: 0.46 },
        { label: 'Result', w: 0.24, align: 'right' },
      ],
      p.steps.map((st) => [st.label, st.working, st.value]),
      { size: 8.4 },
    );
    sub('Projected numbers');
    const base = s.pnl.annual.at(-1);
    table(
      [
        { label: 'Year', w: 0.14 },
        { label: 'Revenue', w: 0.15, align: 'right' },
        ...(s.lender ? [] : [{ label: 'EBITDA', w: 0.14, align: 'right' as const }]),
        { label: 'PAT', w: 0.14, align: 'right' },
        { label: 'EPS', w: 0.13, align: 'right' },
        { label: 'Market cap', w: 0.16, align: 'right' },
        { label: 'Share price', w: 0.14, align: 'right' },
      ],
      [
        ...(base ? [[`${base.label} (actual)`, cr(base.revenue), ...(s.lender ? [] : [cr(base.ebitda)]), cr(base.pat), rs(base.eps), cr(s.marketCap), rs(s.price)]] : []),
        ...p.years.map((y) => [y.label, cr(y.revenue), ...(s.lender ? [] : [cr(y.ebitda)]), cr(y.pat), rs(y.eps), cr(y.marketCap), rs(y.price)]),
      ],
      { size: 8.4 },
    );
    if (p.upside !== null) {
      const t: Tone = p.upside >= 0.25 ? 'good' : p.upside >= 0 ? 'ok' : 'bad';
      ensure(60);
      const y = doc.y;
      doc.roundedRect(M, y, W, 50, 8).fill(TONE[t].bg);
      doc.font('R').fontSize(9).fillColor(INK).text(`If the guidance comes true, the share price by ${p.years.at(-1)!.label} works out to`, M + 16, y + 9, { width: W - 32 });
      doc.font('B').fontSize(16).fillColor(TONE[t].fg).text(`${rs(p.years.at(-1)!.price)}  (${p.upside >= 0 ? '+' : ''}${pc(p.upside)} vs ${rs(s.price)} today)`, M + 16, y + 24, { width: W - 32 });
      doc.y = y + 60;
    }
    box('Remember', [p.note, 'Do the projection yourself as well: if someone asks your EBITDA or PAT margin, you should know how the number came.']);
  }

  // ======================= 6. Valuation =======================
  heading('Valuation and peers', COLOR.valuation, 'Is the price sensible compared with the profit and with similar companies?');
  checks(s.valuation.checks);
  const pr = s.valuation.peers;
  if (pr.rows.length > 1) {
    sub('Compared with peers');
    text(`Peers: ${pr.basis}.`, { size: 8, color: MUTED });
    const rows = pr.rows.map((r) => (r.error ? [r.symbol, 'Not Available', '', '', '', ''] : [r.symbol === s.symbol ? `${r.symbol} (this)` : r.symbol, cr(r.marketCap), pc(r.revenueGrowth), pc(r.netMargin), pc(r.roe), r.pe === null ? 'Not Available' : `${r.pe.toFixed(1)}x`]));
    if (pr.medians) rows.push(['Peer median', cr(pr.medians.marketCap), pc(pr.medians.revenueGrowth), pc(pr.medians.netMargin), pc(pr.medians.roe), pr.medians.pe === null ? 'Not Available' : `${pr.medians.pe.toFixed(1)}x`]);
    table(
      [
        { label: 'Company', w: 0.24 },
        { label: 'Market cap', w: 0.18, align: 'right' },
        { label: 'Revenue growth', w: 0.15, align: 'right' },
        { label: 'Net margin', w: 0.14, align: 'right' },
        { label: 'ROE', w: 0.13, align: 'right' },
        { label: 'P/E', w: 0.16, align: 'right' },
      ],
      rows,
    );
  } else text(`No peers set up for ${s.symbol}. Add them on the Company Research page (Peers box).`, { color: MUTED, size: 9 });

  // ======================= 7. Risks =======================
  heading('Risks and red flags', COLOR.risks);
  box('Automated checks', s.risks.length ? s.risks : ['No red flags triggered by the automated checks (this does not mean there are none).'], COLOR.risks);
  box('Also check yourself', ['Promoter pledging and changes in promoter holding (NSE shareholding pattern)', 'Auditor remarks and related-party transactions (annual report)', 'Regulatory actions and pending cases', s.lender ? 'Rising bad loans (GNPA / NNPA) and how much is unsecured' : 'Dependence on one customer, product or raw material'], COLOR.risks);

  // ======================= 8. Glossary + sources =======================
  heading('Words used in this report', COLOR.glossary);
  table(
    [
      { label: 'Word', w: 0.22 },
      { label: 'Meaning', w: 0.78 },
    ],
    s.glossary.map(([a, b]) => [a, b]),
    { size: 8.6 },
  );
  sub('Sources');
  for (const src of s.sources) text(`• ${src.name}${src.url ? ` (${src.url})` : ''}: retrieved ${ist(src.retrievedAt)}${src.asOf ? `, latest data ${src.asOf}` : ''}${src.note ? `. ${src.note}` : ''}`, { size: 8, gap: 0.2 });
  doc.moveDown(0.4);
  box('Disclaimer', [s.disclaimer, 'Projections are estimates built from the guidance you entered; they are not predictions or advice. Prices from free sources can be about 15 minutes late.'], COLOR.glossary);

  // ---- Header and footer on every page.
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const keep = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font('R').fontSize(7.5).fillColor(MUTED);
    doc.text(`AlgoTrade · ${s.name} (${s.symbol})`, M, 24, { width: W / 2, lineBreak: false });
    doc.text(reportId(s), M + W / 2, 24, { width: W / 2, align: 'right', lineBreak: false });
    doc.moveTo(M, 36).lineTo(M + W, 36).lineWidth(0.5).strokeColor(LINE).stroke();
    doc.text('Research only · not investment advice', M, doc.page.height - 28, { width: W / 2, lineBreak: false });
    doc.text(`Page ${i - range.start + 1} of ${range.count}`, M + W / 2, doc.page.height - 28, { width: W / 2, align: 'right', lineBreak: false });
    doc.page.margins.bottom = keep;
  }
  doc.end();
  return done;
}
