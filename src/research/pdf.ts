import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import { fmt, NA } from './markdown';
import type { ResearchReport } from './research';
import type { Interpretation, Metric } from './types';

const require = createRequire(import.meta.url);
/** DejaVu Sans has the ₹ sign (the built-in PDF fonts do not). */
const FONT = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const FONT_BOLD = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf');

const C = { ink: '#111827', muted: '#6b7280', line: '#d1d5db', head: '#1e3a8a', band: '#eef2ff', zebra: '#f9fafb', up: '#15803d', down: '#b91c1c' };
const M = 48; // page margin (points)

type Doc = InstanceType<typeof PDFDocument>;

/** Report number: symbol + date, so the same company on the same day gets the same number. */
export const reportId = (r: ResearchReport) => `AT-${r.symbol}-${r.generatedAt.slice(0, 10).replace(/-/g, '')}`;

const ist = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' IST';

/**
 * Company research as a PDF in one fixed, numbered layout (the same sections in the same order for
 * every company), so reports can be filed and compared like an SOP document.
 */
export function researchPdf(r: ResearchReport, preparedBy: string): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: M + 18, bottom: M + 10, left: M, right: M },
    bufferPages: true,
    info: { Title: `Company Research Report: ${r.overview.name ?? r.symbol} (${r.symbol})`, Author: `AlgoTrade (${preparedBy})`, Subject: 'Company research report', Creator: 'AlgoTrade' },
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
  const o = r.overview;
  const f = r.fundamentals;
  const t = r.technicals;
  const a = r.assessment;
  const b = r.buffett;
  let section = 0;

  const ensure = (h: number) => {
    if (doc.y + h > doc.page.height - doc.page.margins.bottom) doc.addPage();
  };
  const para = (text: string, opts: { color?: string; size?: number; bold?: boolean } = {}) => {
    doc.font(opts.bold ? 'B' : 'R').fontSize(opts.size ?? 9.5).fillColor(opts.color ?? C.ink).text(text, M, doc.y, { width: W, lineGap: 2 });
    doc.moveDown(0.4);
  };
  const heading = (title: string) => {
    section += 1;
    ensure(60);
    doc.moveDown(0.6);
    const y = doc.y;
    doc.rect(M, y, W, 20).fill(C.band);
    doc.font('B').fontSize(11.5).fillColor(C.head).text(`${section}. ${title}`, M + 8, y + 4, { width: W - 16 });
    doc.y = y + 28;
  };
  const sub = (title: string) => {
    ensure(40);
    doc.moveDown(0.3);
    doc.font('B').fontSize(10).fillColor(C.ink).text(title, M, doc.y, { width: W });
    doc.moveDown(0.3);
  };
  const bullets = (items: (string | Interpretation)[]) => {
    if (!items.length) return para(NA, { color: C.muted });
    for (const it of items) {
      const text = typeof it === 'string' ? it : it.text;
      ensure(24);
      const y = doc.y;
      doc.font('R').fontSize(9.5).fillColor(C.ink).text('•', M + 4, y);
      doc.text(text, M + 16, y, { width: W - 16, lineGap: 2 });
      doc.moveDown(0.25);
    }
  };
  /** A table with fixed column widths (fractions of the page width); repeats the header after a page break. */
  const table = (cols: { label: string; w: number; align?: 'left' | 'right' }[], rows: string[][], opts: { size?: number } = {}) => {
    const size = opts.size ?? 8.5;
    const widths = cols.map((c) => c.w * W);
    const pad = 4;
    const rowHeight = (cells: string[], font: 'R' | 'B') => {
      doc.font(font).fontSize(size);
      return Math.max(...cells.map((c, i) => doc.heightOfString(c || ' ', { width: widths[i]! - 2 * pad }))) + 2 * pad;
    };
    const draw = (cells: string[], font: 'R' | 'B', fill?: string) => {
      const h = rowHeight(cells, font);
      if (doc.y + h > doc.page.height - doc.page.margins.bottom) {
        doc.addPage();
        if (font === 'R') draw(cols.map((c) => c.label), 'B', C.band);
      }
      const y = doc.y;
      if (fill) doc.rect(M, y, W, h).fill(fill);
      let x = M;
      cells.forEach((c, i) => {
        doc.font(font).fontSize(size).fillColor(font === 'B' ? C.head : C.ink).text(c || ' ', x + pad, y + pad, { width: widths[i]! - 2 * pad, align: cols[i]!.align ?? 'left' });
        x += widths[i]!;
      });
      doc.moveTo(M, y + h).lineTo(M + W, y + h).lineWidth(0.5).strokeColor(C.line).stroke();
      doc.y = y + h;
    };
    // Keep the header with at least the first row.
    ensure(rowHeight(cols.map((c) => c.label), 'B') + (rows[0] ? rowHeight(rows[0], 'R') : 0) + 4);
    draw(cols.map((c) => c.label), 'B', C.band);
    rows.forEach((row, i) => draw(row, 'R', i % 2 ? C.zebra : undefined));
    doc.moveDown(0.6);
  };
  const metricTable = (ms: Metric[]) =>
    table(
      [
        { label: 'Measure', w: 0.42 },
        { label: 'Value', w: 0.16, align: 'right' },
        { label: 'Type', w: 0.14 },
        { label: 'As of', w: 0.12 },
        { label: 'Note', w: 0.16 },
      ],
      ms.map((m) => [m.label, fmt(m.value, m.unit), m.kind === 'unavailable' ? NA : m.kind[0]!.toUpperCase() + m.kind.slice(1), m.asOf ?? '', m.note ?? '']),
    );
  const metric = (key: string) => [...f.metrics, ...f.growth].find((m) => m.key === key);
  const mv = (key: string) => {
    const m = metric(key);
    return m ? fmt(m.value, m.unit) : NA;
  };

  // ---- Title block
  doc.font('B').fontSize(9).fillColor(C.muted).text('ALGOTRADE · COMPANY RESEARCH REPORT', M, doc.y, { width: W, characterSpacing: 1 });
  doc.moveDown(0.3);
  doc.font('B').fontSize(20).fillColor(C.ink).text(o.name ?? r.symbol, { width: W });
  doc.font('R').fontSize(11).fillColor(C.muted).text(`NSE: ${r.symbol}${o.sector ? `  ·  ${o.sector}` : ''}${o.industry ? `  ·  ${o.industry}` : ''}`, { width: W });
  doc.moveDown(0.6);
  doc.moveTo(M, doc.y).lineTo(M + W, doc.y).lineWidth(1.5).strokeColor(C.head).stroke();
  doc.moveDown(0.4);

  heading('Report details');
  table(
    [
      { label: 'Item', w: 0.3 },
      { label: 'Details', w: 0.7 },
    ],
    [
      ['Report number', reportId(r)],
      ['Company', `${o.name ?? NA} (NSE: ${r.symbol})`],
      ['Report date', ist(r.generatedAt)],
      ['Prepared by', `${preparedBy} using AlgoTrade (automated research)`],
      ['Price used', `${fmt(o.price, 'INR/share')} (${o.priceTime ? ist(o.priceTime) : 'time unknown'}; ${o.priceNote})`],
      ['Data sources', r.sources.map((s) => s.name).join(', ') || NA],
      ['Purpose', 'Research and education. Not investment advice and not a recommendation to buy or sell.'],
    ],
  );
  if (r.warnings.length) {
    sub('Data warnings');
    bullets(r.warnings);
  }

  heading('Executive summary');
  table(
    [
      { label: 'Key figure', w: 0.5 },
      { label: 'Value', w: 0.5, align: 'right' },
    ],
    [
      ['Market capitalisation', mv('marketCap')],
      ['Revenue (trailing 12 months)', mv('revenueTtm')],
      ['P/E ratio', mv('pe')],
      ['Return on equity (ROE)', mv('roe')],
      ['Debt to equity', mv('debtToEquity')],
      ['Revenue growth (latest year)', mv('revenueGrowthAnnual')],
      ['Trend (technical)', t ? `${t.trend.trend}` : NA],
      ...(b ? [['Buffett checklist', `${b.verdict} (${b.score.met} met, ${b.score.close} close, ${b.score.failed} failed of ${b.score.measurable})`]] : []),
    ],
  );
  sub('In brief');
  bullets([...a.businessQuality.slice(0, 2), ...a.financialStrength.slice(0, 1), ...a.growth.slice(0, 1), ...a.risks.slice(0, 2)]);

  heading('Company overview');
  table(
    [
      { label: 'Item', w: 0.3 },
      { label: 'Details', w: 0.7 },
    ],
    [
      ['Sector', o.sector ?? NA],
      ['Industry', o.industry ?? NA],
      ['Exchange', o.exchange ?? NA],
      ['Website', o.website ?? NA],
      ['Employees', o.employees?.toLocaleString('en-IN') ?? NA],
      ['Key people', o.officers.length ? o.officers.map((x) => `${x.name}${x.title ? ` (${x.title})` : ''}`).join('; ') : NA],
    ],
  );
  sub('Business description');
  para(o.description ?? NA);
  sub('Products, services and segments');
  para(o.productsAndSegments || NA);

  heading('Fundamentals');
  metricTable(f.metrics);
  sub('Growth');
  metricTable(f.growth);

  heading('Financial statements');
  const fin = (rows: typeof f.annual) =>
    table(
      [
        { label: 'Period end', w: 0.13 },
        { label: 'Revenue', w: 0.13, align: 'right' },
        { label: 'Op. profit', w: 0.13, align: 'right' },
        { label: 'Net profit', w: 0.13, align: 'right' },
        { label: 'EPS', w: 0.1, align: 'right' },
        { label: 'Net margin', w: 0.11, align: 'right' },
        { label: 'Free cash flow', w: 0.14, align: 'right' },
        { label: 'Debt', w: 0.13, align: 'right' },
      ],
      rows.map((p) => [p.periodEnd, fmt(p.revenue, 'INR'), fmt(p.operatingIncome, 'INR'), fmt(p.netIncome, 'INR'), fmt(p.eps, 'INR/share'), fmt(p.netMargin, 'pct'), fmt(p.freeCashFlow, 'INR'), fmt(p.totalDebt, 'INR')]),
      { size: 7.8 },
    );
  sub('Annual (reported; margins calculated)');
  if (f.annual.length) fin(f.annual);
  else para(NA, { color: C.muted });
  sub('Quarterly (reported)');
  const q = f.quarterly.filter((p) => p.revenue !== null || p.netIncome !== null);
  if (q.length) fin(q);
  else para(NA, { color: C.muted });

  heading('Technical analysis');
  if (!t) para(NA, { color: C.muted });
  else {
    para(`${t.dataNote} Latest candle: ${t.lastDate ?? NA}.`, { color: C.muted, size: 8.5 });
    table(
      [
        { label: 'Indicator', w: 0.4 },
        { label: 'Value', w: 0.6 },
      ],
      [
        ['Close', fmt(t.lastClose, 'INR/share')],
        ['EMA 20 / 50 / 200', [t.ema20, t.ema50, t.ema200].map((x) => fmt(x, 'INR/share')).join(' / ')],
        ['RSI (14)', fmt(t.rsi14, 'ratio')],
        ['MACD / signal / histogram', [t.macd.line, t.macd.signal, t.macd.histogram].map((x) => fmt(x, 'ratio')).join(' / ')],
        ['52-week high / low', `${fmt(t.high52, 'INR/share')} / ${fmt(t.low52, 'INR/share')}`],
        ['Volume (20-day vs 50-day average)', t.volume.trend],
        ['Trend', `${t.trend.trend}: ${t.trend.reason}`],
        ...t.returns.map((x) => [`Return, ${x.label}`, fmt(x.value, 'pct')]),
        ['Support levels', t.supports.map((l) => fmt(l.price, 'INR/share')).join(', ') || NA],
        ['Resistance levels', t.resistances.map((l) => fmt(l.price, 'INR/share')).join(', ') || NA],
      ],
    );
  }

  heading("Warren Buffett's checklist");
  if (!b) para('Not available for this report.', { color: C.muted });
  else {
    para(b.summary);
    table(
      [
        { label: 'Question', w: 0.3 },
        { label: 'What Buffett wants', w: 0.28 },
        { label: 'What the figures show', w: 0.3 },
        { label: 'Result', w: 0.12 },
      ],
      b.checks.map((c) => [c.question, c.buffettWants, c.reality, c.verdict]),
      { size: 7.8 },
    );
    if (b.valuation.estimatedValue !== null) {
      para(`Estimated value (default assumptions): ${fmt(b.valuation.estimatedValue, 'INR')} against a market value of ${fmt(b.valuation.marketCap, 'INR')}${b.valuation.discountToValue !== null ? `; the price is ${fmt(Math.abs(b.valuation.discountToValue), 'pct')} ${b.valuation.discountToValue >= 0 ? 'below' : 'above'} that estimate` : ''}. This is an estimate, not a fact.`, { size: 9 });
    }
  }

  heading('News and announcements');
  sub('Official NSE announcements');
  if (r.announcements.status === 'ok' && r.announcements.items.length) bullets(r.announcements.items.slice(0, 10).map((x) => `${x.date} · ${x.category} · ${x.subject}`));
  else para(`${NA}${r.announcements.error ? ` (${r.announcements.error})` : ''}.`, { color: C.muted });
  sub('Latest news (publishers, not official)');
  if (r.news?.items.length) bullets(r.news.items.slice(0, 10).map((n) => `${n.date} · ${n.title}${n.source ? ` (${n.source})` : ''}`));
  else para('No recent articles found.', { color: C.muted });

  heading('Competitor comparison');
  para(`Peers: ${r.peers.basis}. ${r.peers.note}`, { color: C.muted, size: 8.5 });
  if (r.peers.rows.length > 1) {
    const rows = r.peers.rows.map((p) =>
      p.error ? [p.symbol, `${NA}`, '', '', '', '', ''] : [p.symbol === r.symbol ? `${p.symbol} (this)` : p.symbol, fmt(p.marketCap, 'INR'), fmt(p.revenueGrowth, 'pct'), fmt(p.netMargin, 'pct'), fmt(p.roe, 'pct'), fmt(p.debtToEquity, 'ratio'), fmt(p.pe, 'x')],
    );
    const m = r.peers.medians;
    if (m) rows.push(['Peer median', fmt(m.marketCap, 'INR'), fmt(m.revenueGrowth, 'pct'), fmt(m.netMargin, 'pct'), fmt(m.roe, 'pct'), fmt(m.debtToEquity, 'ratio'), fmt(m.pe, 'x')]);
    table(
      [
        { label: 'Company', w: 0.2 },
        { label: 'Market cap', w: 0.16, align: 'right' },
        { label: 'Revenue growth', w: 0.14, align: 'right' },
        { label: 'Net margin', w: 0.12, align: 'right' },
        { label: 'ROE', w: 0.12, align: 'right' },
        { label: 'Debt/equity', w: 0.13, align: 'right' },
        { label: 'P/E', w: 0.13, align: 'right' },
      ],
      rows,
    );
  } else para(NA, { color: C.muted });

  heading('Risks and red flags');
  bullets(a.risks);

  heading('Conclusion (rule-based reading of the figures)');
  para('Generated by fixed rules from the figures above. It is not a recommendation and not a forecast.', { color: C.muted, size: 8.5 });
  for (const [title, items] of [
    ['Business quality', a.businessQuality],
    ['Financial strength', a.financialStrength],
    ['Growth', a.growth],
    ['Valuation', a.valuation],
    ['Technical position (current state, not a prediction)', a.technical],
    ['What would need to go right (bullish case)', a.bullish],
    ['What could go wrong (bearish case)', a.bearish],
  ] as const) {
    sub(title);
    bullets(items);
  }

  heading('Sources and disclaimer');
  bullets(r.sources.map((s) => `${s.name}${s.url ? ` (${s.url})` : ''}: retrieved ${ist(s.retrievedAt)}${s.asOf ? `, latest data ${s.asOf}` : ''}${s.note ? `. ${s.note}` : ''}`));
  doc.moveDown(0.4);
  para(r.disclaimer, { color: C.muted, size: 8.5 });
  para('Figures marked Reported come from the data source as published; Calculated figures are worked out by AlgoTrade from them; Estimates are forecasts, not facts. Prices from free sources can be about 15 minutes late.', { color: C.muted, size: 8.5 });

  // ---- Header and footer on every page.
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font('R').fontSize(7.5).fillColor(C.muted);
    doc.text(`AlgoTrade · Company Research Report · ${r.symbol}`, M, 26, { width: W / 2, lineBreak: false });
    doc.text(reportId(r), M + W / 2, 26, { width: W / 2, align: 'right', lineBreak: false });
    doc.moveTo(M, 38).lineTo(M + W, 38).lineWidth(0.5).strokeColor(C.line).stroke();
    doc.text('Research only · not investment advice', M, doc.page.height - 30, { width: W / 2, lineBreak: false });
    doc.text(`Page ${i - range.start + 1} of ${range.count}`, M + W / 2, doc.page.height - 30, { width: W / 2, align: 'right', lineBreak: false });
    doc.page.margins.bottom = bottom;
  }
  doc.end();
  return done;
}
