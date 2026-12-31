import { createRequire } from 'node:module';
import PDFDocument from 'pdfkit';
import { abbrNotes, expandAbbr } from './abbr';
import type { ResearchReport } from './research';
import { buildSop, cr, pc, rs, type Check, type PnlRow, type ProjectionInputs, type SopReport, type Tone } from './sop';

const require = createRequire(import.meta.url);
/** DejaVu Sans has the ₹ sign (the built-in PDF fonts do not). */
const FONT = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf');
const FONT_BOLD = require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans-Bold.ttf');

/**
 * Layout colours are deliberately quiet (navy, greys); colour is used only where it carries
 * meaning: the charts, and a small status dot.
 */
const INK = '#111827';
const BODY = '#374151';
const MUTED = '#6b7280';
const LINE = '#e5e7eb';
const HEAD_BG = '#f3f4f6';
const NAVY = '#1e3a5f';

/** Chart colours: one per series, used the same way in every chart. Estimates use the light shade. */
const CH = {
  revenue: '#2563eb',
  revenueE: '#93c5fd',
  ebitda: '#f59e0b',
  ebitdaE: '#fcd34d',
  pat: '#10b981',
  patE: '#6ee7b7',
  debt: '#ef4444',
  equity: '#6366f1',
  cash: '#14b8a6',
  peer: '#cbd5e1',
  negative: '#ef4444',
  price: '#8b5cf6',
  priceE: '#c4b5fd',
};
const DOT: Record<Tone, string> = { good: '#16a34a', ok: '#d97706', bad: '#dc2626', unknown: '#9ca3af' };
const WORD: Record<Tone, string> = { good: 'Good', ok: 'Fair', bad: 'Weak', unknown: 'N/A' };
const M = 48;

/** Report number: symbol + date, so the same company on the same day gets the same number. */
export const reportId = (r: { symbol: string; generatedAt: string }) => `AT-${r.symbol}-${r.generatedAt.slice(0, 10).replace(/-/g, '')}`;

const ist = (iso: string) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) + ' IST';
const fin = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

type Unit = 'cr' | 'pct' | 'rs' | 'x' | 'days';
const label = (v: number, u: Unit) =>
  u === 'cr' ? Math.round(v / 1e7).toLocaleString('en-IN') : u === 'pct' ? `${(v * 100).toFixed(1)}%` : u === 'rs' ? `₹${Math.round(v).toLocaleString('en-IN')}` : u === 'x' ? `${v.toFixed(1)}x` : `${Math.round(v)}`;

/**
 * Company research as a clean, professional PDF in the step-by-step format:
 * business model → P&L growth and margins → balance sheet → concalls → projection → valuation → risks.
 */
export function researchPdf(r: ResearchReport, preparedBy: string, inputs?: ProjectionInputs): Promise<Buffer> {
  return sopPdf(buildSop(r, inputs), preparedBy);
}

export function sopPdf(s: SopReport, preparedBy: string): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: M + 14, bottom: M + 10, left: M, right: M },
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
  /** Short forms already explained in the current section; reset at each new section. */
  let seen = new Set<string>();
  let explainOn = true;
  /** Add the meaning in brackets after the first use of each short form in this section. */
  const X = (t: string) => (explainOn && t ? expandAbbr(t, seen) : t);
  /** Contents entries: section number (null = unnumbered), title, page number. */
  const toc: { n: number | null; title: string; page: number }[] = [];

  const text = (t: string, o: { size?: number; bold?: boolean; color?: string; gap?: number } = {}) => {
    doc.font(o.bold ? 'B' : 'R').fontSize(o.size ?? 9.5).fillColor(o.color ?? BODY).text(X(t), M, doc.y, { width: W, lineGap: 2.5 });
    doc.moveDown(o.gap ?? 0.4);
  };
  const rule = (color = LINE, width = 0.6) => {
    doc.moveTo(M, doc.y).lineTo(M + W, doc.y).lineWidth(width).strokeColor(color).stroke();
  };
  /** New numbered section on a new page: navy title, short intro, thin rule. */
  const heading = (title: string, intro?: string, numbered = true, label = 'SUMMARY') => {
    if (numbered) section += 1;
    doc.addPage();
    seen = new Set();
    toc.push({ n: numbered ? section : null, title, page: doc.bufferedPageRange().count });
    doc.font('B').fontSize(9).fillColor(MUTED).text(numbered ? `SECTION ${section}` : label, M, doc.y, { characterSpacing: 1.2 });
    doc.font('B').fontSize(17).fillColor(NAVY).text(X(title), M, doc.y + 2, { width: W });
    if (intro) doc.font('R').fontSize(9.5).fillColor(MUTED).text(X(intro), M, doc.y + 3, { width: W, lineGap: 2 });
    doc.moveDown(0.6);
    rule(NAVY, 1);
    doc.moveDown(0.9);
  };
  const sub = (t: string) => {
    ensure(90); // keep the heading with what follows it
    doc.moveDown(0.4);
    doc.font('B').fontSize(10.5).fillColor(INK).text(X(t), M, doc.y, { width: W });
    doc.moveDown(0.4);
  };
  /** Plain note box: light grey, thin border. */
  const note = (title0: string, body: string | string[]) => {
    const title = X(title0);
    const lines = (Array.isArray(body) ? body : [body]).map(X);
    const bullet = lines.length > 1;
    doc.font('R').fontSize(9.2);
    const inner = W - 24 - (bullet ? 10 : 0);
    const h = 24 + lines.reduce((sum, l) => sum + doc.heightOfString(l, { width: inner, lineGap: 2 }) + 3, 0);
    ensure(h + 8);
    const y = doc.y;
    doc.rect(M, y, W, h).fillAndStroke('#f9fafb', LINE);
    doc.font('B').fontSize(9.3).fillColor(INK).text(title, M + 12, y + 8, { width: W - 24 });
    let ly = y + 23;
    for (const l of lines) {
      doc.font('R').fontSize(9.2).fillColor(BODY);
      if (bullet) doc.text('•', M + 12, ly);
      doc.text(l, M + 12 + (bullet ? 10 : 0), ly, { width: inner, lineGap: 2 });
      ly = doc.y + 3;
    }
    doc.y = y + h + 10;
  };
  const status = (t: Tone, x: number, y: number) => {
    doc.circle(x + 3.5, y + 5, 3.5).fill(DOT[t]);
    doc.font('R').fontSize(8.5).fillColor(BODY).text(WORD[t], x + 11, y, { lineBreak: false });
  };
  /** Checks as a plain list: name · value · status dot · explanation. */
  const checks = (cs: Check[]) => {
    const cx = [0, 132, 230, 282];
    const wExp = W - cx[3]!;
    doc.font('B').fontSize(8).fillColor(MUTED);
    const hy = doc.y;
    ensure(40);
    ['Measure', 'Value', 'Status', 'What it means'].forEach((h, i) => doc.text(h, M + cx[i]!, hy, { lineBreak: false }));
    doc.y = hy + 13;
    rule();
    for (const c0 of cs) {
      const c = { ...c0, label: X(c0.label), value: X(c0.value), explain: X(c0.explain) };
      doc.font('B').fontSize(9);
      const h1 = Math.max(doc.heightOfString(c.label, { width: 124 }), doc.heightOfString(c.value, { width: 92 }));
      doc.font('R').fontSize(8.6);
      const h2 = c.explain ? doc.heightOfString(c.explain, { width: wExp, lineGap: 1.5 }) : 0;
      const h = Math.max(h1, h2) + 12;
      ensure(h);
      const y = doc.y;
      doc.font('B').fontSize(9).fillColor(INK).text(c.label, M, y + 6, { width: 124 });
      doc.font('R').fontSize(9).fillColor(INK).text(c.value, M + cx[1]!, y + 6, { width: 92 });
      status(c.tone, M + cx[2]!, y + 6);
      doc.font('R').fontSize(8.6).fillColor(MUTED).text(c.explain, M + cx[3]!, y + 6, { width: wExp, lineGap: 1.5 });
      doc.y = y + h;
      rule();
    }
    doc.moveDown(0.8);
  };
  /** Table with a light grey header; repeats the header after a page break. */
  const table = (cols: { label: string; w: number; align?: 'left' | 'right' | 'center' }[], rows: string[][], o: { size?: number; boldRows?: number[]; mutedRows?: number[] } = {}) => {
    const size = o.size ?? 8.5;
    const total = cols.reduce((a, c) => a + c.w, 0);
    const widths = cols.map((c) => (c.w / total) * W);
    // Short forms in narrow column headers are explained in a line under the table; wide headers get brackets.
    const headNotes: string[] = [];
    cols = cols.map((c, i) => {
      if (!explainOn) return c;
      if (widths[i]! >= 150) return { ...c, label: X(c.label) };
      headNotes.push(...abbrNotes(c.label, seen));
      return c;
    });
    rows = rows.map((r) => r.map((c) => X(c)));
    const pad = 4.5;
    const rh = (cells: string[], header: boolean) =>
      Math.max(
        ...cells.map((c, i) => {
          doc.font(header || i === 0 ? 'B' : 'R').fontSize(size);
          return doc.heightOfString(c || ' ', { width: widths[i]! - 2 * pad });
        }),
      ) + 2 * pad;
    const drawHeader = () => {
      const cells = cols.map((c) => c.label);
      const h = rh(cells, true);
      const y = doc.y;
      doc.rect(M, y, W, h).fill(HEAD_BG);
      let x = M;
      cells.forEach((c, i) => {
        doc.font('B').fontSize(size).fillColor(INK).text(c, x + pad, y + pad, { width: widths[i]! - 2 * pad, align: cols[i]!.align ?? 'left' });
        x += widths[i]!;
      });
      doc.y = y + h;
    };
    ensure(rh(cols.map((c) => c.label), true) + (rows[0] ? rh(rows[0], false) : 0) + 4);
    drawHeader();
    rows.forEach((row, ri) => {
      const h = rh(row, false);
      if (doc.y + h > bottom()) {
        doc.addPage();
        drawHeader();
      }
      const y = doc.y;
      const muted = o.mutedRows?.includes(ri);
      const bold = o.boldRows?.includes(ri);
      let x = M;
      row.forEach((c, i) => {
        doc.font(i === 0 || bold ? 'B' : 'R').fontSize(size).fillColor(muted ? MUTED : INK).text(c || ' ', x + pad, y + pad, { width: widths[i]! - 2 * pad, align: cols[i]!.align ?? 'left' });
        x += widths[i]!;
      });
      doc.moveTo(M, y + h).lineTo(M + W, y + h).lineWidth(0.5).strokeColor(LINE).stroke();
      doc.y = y + h;
    });
    if (headNotes.length) {
      doc.moveDown(0.3);
      doc.font('R').fontSize(7.8).fillColor(MUTED).text(`Short forms: ${headNotes.join('  ·  ')}`, M, doc.y, { width: W, lineGap: 1.5 });
    }
    doc.moveDown(0.8);
  };

  // ------------------------------------------------------------- charts (the only colourful parts)
  const legend = (items0: { name: string; color: string; line?: boolean }[], y: number) => {
    const before = new Set(seen);
    let items = items0.map((it) => ({ ...it, name: X(it.name) }));
    doc.font('R').fontSize(8);
    if (items.reduce((a, it) => a + doc.widthOfString(it.name) + 32, 0) > W) {
      seen = before; // too wide with meanings: keep short names
      items = items0;
    }
    let lx = M;
    for (const it of items) {
      if (it.line) doc.moveTo(lx, y + 4.5).lineTo(lx + 12, y + 4.5).lineWidth(2).strokeColor(it.color).stroke();
      else doc.rect(lx, y, 9, 9).fill(it.color);
      doc.font('R').fontSize(8).fillColor(BODY).text(it.name, lx + (it.line ? 16 : 13), y, { lineBreak: false });
      lx += (it.line ? 16 : 13) + doc.widthOfString(it.name) + 16;
    }
  };
  const chartTitle = (t: string, unitNote?: string) => {
    doc.font('B').fontSize(9.5).fillColor(INK).text(X(t), M, doc.y, { continued: Boolean(unitNote) });
    if (unitNote) doc.font('R').fontSize(8).fillColor(MUTED).text(`   ${unitNote}`);
    doc.moveDown(0.3);
  };
  /** Grouped vertical bars. `colors` can differ per bar (e.g. light shade for estimates). */
  const bars = (title: string, labels: string[], series: { name: string; color: string; values: (number | null)[]; colors?: string[] }[], unit: Unit, o: { height?: number; extraLegend?: { name: string; color: string }[] } = {}) => {
    const all = series.flatMap((x) => x.values).filter(fin);
    if (!all.length || !labels.length) return;
    const h = o.height ?? 120;
    ensure(h + 64);
    chartTitle(title, unit === 'cr' ? 'Figures in ₹ crore' : undefined);
    const y0 = doc.y;
    legend([...series.map((x) => ({ name: x.name, color: x.color })), ...(o.extraLegend ?? [])], y0);
    const max = Math.max(...all, 0);
    const min = Math.min(...all, 0);
    const span = max - min || 1;
    const top = y0 + 24;
    const zero = top + (max / span) * h;
    // light grid
    for (let g = 0; g <= 4; g++) {
      const gy = top + (g / 4) * h;
      doc.moveTo(M, gy).lineTo(M + W, gy).lineWidth(0.3).strokeColor('#f1f5f9').stroke();
    }
    doc.moveTo(M, zero).lineTo(M + W, zero).lineWidth(0.7).strokeColor('#9ca3af').stroke();
    const group = W / labels.length;
    const bw = Math.min(30, (group - 16) / series.length);
    labels.forEach((l, i) => {
      const gx = M + i * group + (group - bw * series.length) / 2;
      series.forEach((sr, si) => {
        const v = sr.values[i];
        if (!fin(v)) return;
        const bh = Math.max((Math.abs(v) / span) * h, 0.8);
        const x = gx + si * bw;
        const y = v >= 0 ? zero - bh : zero;
        doc.rect(x + 1.5, y, bw - 3, bh).fill(v < 0 ? CH.negative : sr.colors?.[i] ?? sr.color);
        doc.font('R').fontSize(6.6).fillColor(BODY).text(label(v, unit), x - 8, v >= 0 ? y - 9 : y + bh + 2, { width: bw + 16, align: 'center', lineBreak: false });
      });
      doc.font('B').fontSize(7.8).fillColor(MUTED).text(l, M + i * group, top + h + (min < 0 ? 12 : 6), { width: group, align: 'center', lineBreak: false });
    });
    doc.y = top + h + (min < 0 ? 28 : 22);
    doc.moveDown(0.6);
  };
  /** Line chart for percentages (e.g. margins over time). */
  const lines = (title: string, labels: string[], series: { name: string; color: string; values: (number | null)[] }[]) => {
    const all = series.flatMap((x) => x.values).filter(fin);
    if (all.length < 2 || labels.length < 2) return;
    const h = 100;
    ensure(h + 60);
    chartTitle(title);
    const y0 = doc.y;
    legend(series.map((x) => ({ name: x.name, color: x.color, line: true })), y0);
    const max = Math.max(...all, 0) * 1.15 || 0.01;
    const min = Math.min(...all, 0);
    const span = max - min || 1;
    const top = y0 + 24;
    const left = M + 34;
    const width = W - 44;
    const padX = 26;
    for (let g = 0; g <= 4; g++) {
      const v = max - (g / 4) * span;
      const gy = top + (g / 4) * h;
      doc.moveTo(left, gy).lineTo(left + width, gy).lineWidth(0.3).strokeColor('#e5e7eb').stroke();
      doc.font('R').fontSize(6.8).fillColor(MUTED).text(`${(v * 100).toFixed(0)}%`, M, gy - 3.5, { width: 30, align: 'right', lineBreak: false });
    }
    const px = (i: number) => left + padX + (labels.length === 1 ? (width - 2 * padX) / 2 : (i / (labels.length - 1)) * (width - 2 * padX));
    const py = (v: number) => top + ((max - v) / span) * h;
    for (const sr of series) {
      const pts = sr.values.map((v, i) => (fin(v) ? ([px(i), py(v), v] as const) : null)).filter((p): p is readonly [number, number, number] => p !== null);
      if (!pts.length) continue;
      doc.moveTo(pts[0]![0], pts[0]![1]);
      for (const p of pts.slice(1)) doc.lineTo(p[0], p[1]);
      doc.lineWidth(2).strokeColor(sr.color).stroke();
      for (const p of pts) {
        doc.circle(p[0], p[1], 2.6).fill(sr.color);
        doc.font('R').fontSize(6.6).fillColor(BODY).text(`${(p[2] * 100).toFixed(1)}%`, p[0] - 20, p[1] - 11, { width: 40, align: 'center', lineBreak: false });
      }
    }
    labels.forEach((l, i) => doc.font('B').fontSize(7.8).fillColor(MUTED).text(l, px(i) - 30, top + h + 6, { width: 60, align: 'center', lineBreak: false }));
    doc.y = top + h + 22;
    doc.moveDown(0.6);
  };
  /** Horizontal bars, e.g. P/E against peers; the company itself is highlighted. */
  const hbars = (title: string, items: { label: string; value: number | null; highlight?: boolean; median?: boolean }[], unit: Unit) => {
    const rows = items.filter((i) => fin(i.value));
    if (rows.length < 2) return;
    const rowH = 18;
    ensure(rows.length * rowH + 40);
    chartTitle(title);
    const max = Math.max(...rows.map((r) => r.value!), 0) || 1;
    const lw = 110;
    const bwMax = W - lw - 50;
    for (const r of rows) {
      const y = doc.y;
      doc.font(r.highlight ? 'B' : 'R').fontSize(8.5).fillColor(INK).text(r.label, M, y + 3, { width: lw - 8, lineBreak: false });
      const bw = Math.max((Math.max(r.value!, 0) / max) * bwMax, 1);
      doc.rect(M + lw, y + 2, bw, rowH - 6).fill(r.highlight ? CH.revenue : r.median ? '#94a3b8' : CH.peer);
      doc.font(r.highlight ? 'B' : 'R').fontSize(8).fillColor(INK).text(label(r.value!, unit), M + lw + bw + 5, y + 3.5, { lineBreak: false });
      doc.y = y + rowH;
    }
    doc.moveDown(0.8);
  };

  /** Daily share price line with moving averages (many points, no point labels). */
  const priceChart = (title: string, series: { date: string; close: number; ema50: number | null; ema200: number | null }[], h = 130) => {
    if (series.length < 10) return;
    ensure(h + 60);
    chartTitle(title, 'Daily close, ₹');
    const y0 = doc.y;
    const ls = [
      { key: 'close' as const, name: 'Share price', color: CH.revenue, w: 1.6 },
      { key: 'ema50' as const, name: 'EMA 50', color: CH.ebitda, w: 1.1 },
      { key: 'ema200' as const, name: 'EMA 200', color: CH.price, w: 1.1 },
    ];
    legend(ls.map((l) => ({ name: l.name, color: l.color, line: true })), y0);
    const vals = series.flatMap((p) => [p.close, p.ema50, p.ema200]).filter(fin);
    const hi = Math.max(...vals);
    const lo = Math.min(...vals);
    const pad = (hi - lo) * 0.06 || hi * 0.05 || 1;
    const max = hi + pad;
    const min = Math.max(0, lo - pad);
    const top = y0 + 22;
    const left = M + 44;
    const width = W - 50;
    for (let g = 0; g <= 4; g++) {
      const v = max - (g / 4) * (max - min);
      const gy = top + (g / 4) * h;
      doc.moveTo(left, gy).lineTo(left + width, gy).lineWidth(0.3).strokeColor('#e5e7eb').stroke();
      doc.font('R').fontSize(6.8).fillColor(MUTED).text(`₹${Math.round(v).toLocaleString('en-IN')}`, M, gy - 3.5, { width: 40, align: 'right', lineBreak: false });
    }
    const px = (i: number) => left + (i / (series.length - 1)) * width;
    const py = (v: number) => top + ((max - v) / (max - min)) * h;
    for (const l of ls) {
      let started = false;
      series.forEach((p, i) => {
        const v = p[l.key];
        if (!fin(v)) return;
        if (!started) {
          doc.moveTo(px(i), py(v));
          started = true;
        } else doc.lineTo(px(i), py(v));
      });
      if (started) doc.lineWidth(l.w).strokeColor(l.color).stroke();
    }
    const ticks = 5;
    for (let t = 0; t <= ticks; t++) {
      const i = Math.round((t / ticks) * (series.length - 1));
      const d = new Date(`${series[i]!.date}T00:00:00Z`);
      const lbl = d.toLocaleString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' });
      doc.font('R').fontSize(7).fillColor(MUTED).text(lbl, px(i) - 25, top + h + 5, { width: 50, align: 'center', lineBreak: false });
    }
    doc.y = top + h + 20;
    doc.moveDown(0.6);
  };
  /** Two lists side by side (e.g. strengths and concerns). */
  const twoLists = (a: { title: string; items: string[] }, b: { title: string; items: string[] }) => {
    const cw = (W - 16) / 2;
    const measure = (items: string[]) => {
      doc.font('R').fontSize(8.8);
      return items.reduce((sum, t) => sum + doc.heightOfString(t, { width: cw - 22, lineGap: 1.5 }) + 4, 0);
    };
    const ia = a.items.length ? a.items.map(X) : ['None found by the automated checks.'];
    const ib = b.items.length ? b.items.map(X) : ['None found by the automated checks.'];
    const h = Math.max(measure(ia), measure(ib)) + 30;
    ensure(h + 8);
    const y = doc.y;
    [[a.title, ia, M], [b.title, ib, M + cw + 16]].forEach(([title, items, x]) => {
      const xx = x as number;
      doc.rect(xx, y, cw, h).fillAndStroke('#f9fafb', LINE);
      doc.font('B').fontSize(9.5).fillColor(INK).text(title as string, xx + 10, y + 8, { width: cw - 20 });
      let ly = y + 24;
      for (const t of items as string[]) {
        doc.font('R').fontSize(8.8).fillColor(BODY).text('•', xx + 10, ly);
        doc.text(t, xx + 20, ly, { width: cw - 30, lineGap: 1.5 });
        ly = doc.y + 4;
      }
    });
    doc.y = y + h + 10;
  };

  const pnlTable = (rows: PnlRow[], quarter: boolean) => {
    const g = (v: number | null | undefined) => (fin(v) ? `${v >= 0 ? '+' : '−'}${pc(Math.abs(v))}` : '–');
    const cols = [
      { label: quarter ? 'Quarter' : 'Year', w: 0.11 },
      { label: s.lender ? 'Income' : 'Revenue', w: 0.12, align: 'right' as const },
      { label: quarter ? 'QoQ' : 'YoY', w: 0.1, align: 'right' as const },
      ...(quarter ? [{ label: 'YoY', w: 0.1, align: 'right' as const }] : []),
      ...(s.lender ? [] : [
        { label: 'EBITDA', w: 0.11, align: 'right' as const },
        { label: 'EBITDA %', w: 0.1, align: 'right' as const },
      ]),
      { label: 'PAT', w: 0.11, align: 'right' as const },
      { label: 'PAT %', w: 0.09, align: 'right' as const },
      { label: quarter ? 'PAT YoY' : 'PAT growth', w: 0.1, align: 'right' as const },
    ];
    table(
      cols,
      rows.map((p) => [p.label, cr(p.revenue), g(p.revenueGrowth), ...(quarter ? [g(p.revenueYoY)] : []), ...(s.lender ? [] : [cr(p.ebitda), pc(p.ebitdaMargin)]), cr(p.pat), pc(p.patMargin), g(quarter ? p.patYoY : p.patGrowth)]),
      { size: 8.2 },
    );
  };

  // ======================= Cover =======================
  doc.font('B').fontSize(8.5).fillColor(MUTED).text('COMPANY RESEARCH REPORT', M, doc.y, { characterSpacing: 1.5 });
  doc.moveDown(0.4);
  doc.font('B').fontSize(24).fillColor(NAVY).text(s.name, { width: W });
  doc.font('R').fontSize(10.5).fillColor(BODY).text(`NSE: ${s.symbol}${s.sector ? `   |   ${s.sector}` : ''}${s.industry ? `   |   ${s.industry}` : ''}`, { width: W });
  doc.moveDown(0.5);
  doc.font('R').fontSize(8.5).fillColor(MUTED).text(`Report ${reportId(s)}   ·   ${ist(s.generatedAt)}   ·   Prepared by ${preparedBy}`, { width: W });
  doc.moveDown(0.8);
  rule(NAVY, 1.2);
  doc.moveDown(1);
  // Key figures: plain grid
  {
    const cw = W / 3;
    const labels = s.snapshot.map((c) => X(c.label));
    let y = doc.y;
    for (let r = 0; r < labels.length; r += 3) {
      doc.font('R').fontSize(8.5);
      const lh = Math.max(...labels.slice(r, r + 3).map((l) => doc.heightOfString(l, { width: cw - 12 })));
      s.snapshot.slice(r, r + 3).forEach((c, j) => {
        const x = M + j * cw;
        doc.font('R').fontSize(8.5).fillColor(MUTED).text(labels[r + j]!, x, y + 6, { width: cw - 12 });
        doc.font('B').fontSize(15).fillColor(INK).text(c.value, x, y + 8 + lh, { width: cw - 12 });
      });
      y += lh + 30;
    }
    doc.y = y + 4;
    rule();
    doc.moveDown(1);
  }
  if (s.technical) priceChart('Share price over the last year', s.technical.series, 105);
  sub('Key data');
  {
    const half = Math.ceil(s.keyData.length / 2);
    const rows = s.keyData.slice(0, half).map((kv, i) => [kv[0], kv[1], s.keyData[half + i]?.[0] ?? '', s.keyData[half + i]?.[1] ?? '']);
    table(
      [
        { label: 'Item', w: 0.22 },
        { label: 'Value', w: 0.28 },
        { label: 'Item', w: 0.22 },
        { label: 'Value', w: 0.28 },
      ],
      rows,
      { size: 8.4 },
    );
  }
  text('Approach: the same five steps for every company', { bold: true, size: 9.5, color: INK, gap: 0.2 });
  text('Business model  →  P&L growth and margins  →  Balance sheet  →  Concalls  →  Projection from guidance, followed by valuation, technicals and risks.', { size: 8.6, color: MUTED });

  // ======================= Contents (filled in at the end) =======================
  doc.addPage();
  const contentsPage = doc.bufferedPageRange().count - 1;

  // ======================= Investment summary =======================
  heading('Investment summary', 'The main findings of this report on one page. Each point is explained in the sections that follow.', false);
  sub('Verdict at a glance');
  checks(s.checklist);
  twoLists({ title: 'Key observations', items: s.thesis.strengths }, { title: 'Concerns and red flags', items: s.thesis.concerns });
  twoLists({ title: 'What would need to go right (bull case)', items: s.thesis.bull.slice(0, 4) }, { title: 'What could go wrong (bear case)', items: s.thesis.bear.slice(0, 4) });
  if (s.warnings.length) note('Data notes', s.warnings);

  // ======================= 1. Business model =======================
  const g = s.business.guide;
  heading('Business model', 'What do they sell, how is it made and sold, and who pays? Understand this before looking at any number.');
  sub('What the company says it does');
  text(s.business.description ?? 'Not Available. Read the latest annual report (NSE quote page → Annual Reports).');
  sub(`How a ${g.title.toLowerCase()} business works`);
  text('A general guide for this type of business, to help read the company’s own reports. Check the investor presentation for this company’s exact mix.', { size: 8.3, color: MUTED });
  table(
    [
      { label: 'Question', w: 0.25 },
      { label: 'In simple words', w: 0.75 },
    ],
    [
      ['What do they sell?', g.sells],
      ['How is it made?', g.makes],
      ['How is it sold?', g.sold],
      ['Who are the end customers?', g.customers],
      ['Asset-heavy or light?', `${s.business.assetType.label}. ${s.business.assetType.basis}`],
      ['How does it make money?', g.earns],
    ],
    { size: 8.8 },
  );
  if (g.extra?.length) note('Good to know', g.extra);
  note('Numbers that matter most for this business', g.watch);

  // ======================= 2. P&L =======================
  heading('P&L: growth and margins', 'Is the business growing quarter on quarter and year on year? Without growth there is no reason to invest.');
  note(`Verdict: ${s.pnl.growth.verdict}`, s.pnl.growth.reasons.length ? s.pnl.growth.reasons : ['Not enough figures.']);
  if (s.pnl.annual.length) {
    bars(
      s.lender ? 'Total income and net profit by year' : 'Revenue, EBITDA and net profit by year',
      s.pnl.annual.map((p) => p.label),
      [
        { name: s.lender ? 'Total income' : 'Revenue', color: CH.revenue, values: s.pnl.annual.map((p) => p.revenue) },
        ...(s.lender ? [] : [{ name: 'EBITDA', color: CH.ebitda, values: s.pnl.annual.map((p) => p.ebitda) }]),
        { name: 'PAT (net profit)', color: CH.pat, values: s.pnl.annual.map((p) => p.pat) },
      ],
      'cr',
    );
    lines(
      'Margins by year',
      s.pnl.annual.map((p) => p.label),
      [...(s.lender ? [] : [{ name: 'EBITDA margin', color: CH.ebitda, values: s.pnl.annual.map((p) => p.ebitdaMargin) }]), { name: 'PAT margin', color: CH.pat, values: s.pnl.annual.map((p) => p.patMargin) }],
    );
    sub('Year on year');
    pnlTable(s.pnl.annual, false);
  } else text('Annual figures: Not Available.', { color: MUTED });
  const q = s.pnl.quarterly.slice(-6);
  if (q.length) {
    bars('Revenue and net profit by quarter', q.map((p) => p.label), [
      { name: s.lender ? 'Total income' : 'Revenue', color: CH.revenue, values: q.map((p) => p.revenue) },
      { name: 'PAT (net profit)', color: CH.pat, values: q.map((p) => p.pat) },
    ], 'cr', { height: 100 });
    sub('Quarter on quarter');
    pnlTable(q, true);
  } else {
    sub('Quarter on quarter');
    text('Quarterly figures are Not Available from the free data feed. Check the latest results on NSE.', { color: MUTED });
  }
  sub('Margins: how much of each ₹100 is kept');
  checks(s.pnl.margins);
  if (s.lenderHealth) {
    sub('Bank health: margin, ROA and NPA');
    checks(s.lenderHealth);
  }

  // ======================= Return ratios and cash flow =======================
  heading('Return ratios and cash flow', 'How well the company uses its money, and whether its profit arrives as real cash.');
  if (s.returns.length) {
    lines(
      'Return ratios by year',
      s.returns.map((r) => r.period),
      [
        { name: 'ROE', color: CH.revenue, values: s.returns.map((r) => r.roe) },
        ...(s.lender ? [] : [{ name: 'ROCE', color: CH.ebitda, values: s.returns.map((r) => r.roce) }]),
        { name: 'ROA', color: CH.pat, values: s.returns.map((r) => r.roa) },
      ],
    );
    table(
      [
        { label: 'Year', w: 0.25 },
        { label: 'ROE (profit ÷ equity)', w: 0.25, align: 'right' },
        ...(s.lender ? [] : [{ label: 'ROCE (EBIT ÷ capital employed)', w: 0.25, align: 'right' as const }]),
        { label: 'ROA (profit ÷ assets)', w: 0.25, align: 'right' },
      ],
      s.returns.map((r) => [r.period, pc(r.roe), ...(s.lender ? [] : [pc(r.roce)]), pc(r.roa, 2)]),
    );
    text(s.lender ? 'For a lender, ROA of about 1% is decent and 1.5%+ is very good; ROE of 15%+ is good.' : 'ROE and ROCE of 15% or more, held steady over years, usually point to a good business with an edge over rivals.', { size: 8.6, color: MUTED });
  } else text('Return ratios: Not Available.', { color: MUTED });
  if (s.cashflow.length) {
    bars('Cash from operations, capex and free cash flow', s.cashflow.map((c) => c.period), [
      { name: 'Cash from operations', color: CH.revenue, values: s.cashflow.map((c) => c.ocf) },
      { name: 'Capex', color: CH.ebitda, values: s.cashflow.map((c) => c.capex) },
      { name: 'Free cash flow', color: CH.pat, values: s.cashflow.map((c) => c.fcf) },
    ], 'cr', { height: 105 });
    sub('Cash flow by year');
    table(
      [
        { label: 'Year', w: 0.2 },
        { label: 'Cash from operations', w: 0.22, align: 'right' },
        { label: 'Capex', w: 0.18, align: 'right' },
        { label: 'Free cash flow', w: 0.2, align: 'right' },
        { label: 'Cash ÷ profit', w: 0.2, align: 'right' },
      ],
      s.cashflow.map((c) => [c.period, cr(c.ocf), cr(c.capex), cr(c.fcf), fin(c.cashToProfit) ? `${c.cashToProfit.toFixed(2)}x` : 'Not Available']),
    );
    text('Cash ÷ profit of 0.8x or more means reported profit is turning into real cash. Negative free cash flow is normal while a company builds capacity, but it should not last for years.', { size: 8.6, color: MUTED });
  } else if (s.lender) text('Cash flow analysis is not meaningful for lenders: lending itself is the business.', { size: 8.6, color: MUTED });

  // ======================= 3. Balance sheet =======================
  heading('Balance sheet health', 'Debt, cash, receivables and the safety cushion. A growing company with a weak balance sheet can still fail.');
  const br = s.balance.rows;
  if (br.length) {
    bars(
      s.lender ? 'Borrowings and own money (equity) by year' : 'Debt, cash and equity by year',
      br.map((b) => b.period),
      [
        { name: s.lender ? 'Borrowings' : 'Total debt', color: CH.debt, values: br.map((b) => b.debt) },
        ...(s.lender ? [] : [{ name: 'Cash', color: CH.cash, values: br.map((b) => b.cash) }]),
        { name: 'Equity', color: CH.equity, values: br.map((b) => b.equity) },
      ],
      'cr',
      { height: 105 },
    );
  }
  text(s.lender ? 'For a lender, borrowed money is its raw material. Watch the safety cushion (equity), ROA and bad loans (NPA) rather than debt to equity.' : 'Low debt, cash in hand, customers who pay quickly and profit that turns into cash are signs of a healthy balance sheet.', { size: 9, color: MUTED });
  sub('Health checks');
  checks(s.balance.checks);
  if (br.length && s.lender) {
    sub('Balance sheet by year');
    table(
      [
        { label: 'Year', w: 0.14 },
        { label: 'Borrowings', w: 0.22, align: 'right' },
        { label: 'Equity (own money)', w: 0.22, align: 'right' },
        { label: 'Total assets', w: 0.22, align: 'right' },
        { label: 'Assets ÷ equity', w: 0.2, align: 'right' },
      ],
      br.map((b) => [b.period, cr(b.debt), cr(b.equity), cr(b.totalAssets), b.totalAssets !== null && b.equity ? `${(b.totalAssets / b.equity).toFixed(1)}x` : 'Not Available']),
    );
  } else if (br.length) {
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
      br.map((b) => [b.period, cr(b.debt), cr(b.equity), b.debtToEquity === null ? 'Not Available' : b.debtToEquity.toFixed(2), cr(b.cash), cr(b.receivables), b.receivableDays === null ? 'Not Available' : `${b.receivableDays.toFixed(0)}`, cr(b.totalAssets)]),
      { size: 7.9 },
    );
  }

  // ======================= 4. Concalls =======================
  heading('Concalls: what management plans', 'Read 3–4 quarters of concalls to understand management’s thinking and their 3–5 year vision, so there are no surprises later.');
  note('Questions to answer from the concalls', s.concall.questions);
  if (s.concall.notes) note('Your notes from the concalls', s.concall.notes.split(/\r?\n/).filter((l) => l.trim()));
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
    for (const d of s.concall.items.filter((x) => x.kind === 'transcript').slice(0, 4)) {
      sub(`Transcript of ${d.date}: what was said about plans and guidance`);
      if (d.quotes.length) {
        text('Copied word for word from the transcript (may include analysts’ questions). Read the full transcript for context.', { size: 8, color: MUTED });
        for (const qt of d.quotes) {
          doc.font('R').fontSize(9);
          const h = doc.heightOfString(`“${qt}”`, { width: W - 18, lineGap: 2 }) + 6;
          ensure(h + 4);
          const y = doc.y;
          doc.moveTo(M + 2, y).lineTo(M + 2, y + h - 3).lineWidth(1.5).strokeColor('#cbd5e1').stroke();
          doc.font('R').fontSize(9).fillColor(BODY).text(`“${qt}”`, M + 12, y, { width: W - 18, lineGap: 2 });
          doc.y = y + h + 3;
        }
      } else text(d.error ? `Could not read this transcript automatically (${d.error}). Open the link above.` : 'No sentences with numbers about plans were found. Open the link above.', { size: 8.5, color: MUTED });
    }
    if (s.concall.hints.length) note('Possible guidance numbers spotted (check them in the transcript)', s.concall.hints);
  } else {
    note('Where to find the concalls', [
      s.concall.status === 'unavailable' ? `Could not fetch them automatically (${s.concall.error ?? 'NSE blocked the request'}).` : s.concall.status === 'not_loaded' ? 'Concall filings were not loaded for this report (tick “Fresh data” and search again to load them).' : 'No concall filings were found on NSE in the last year.',
      `Open NSE corporate announcements: ${s.concall.link}`,
      'Search for "transcript" or "conference call". Many companies also post transcripts on their website (Investors section).',
    ]);
  }

  // ======================= 5. Projection =======================
  heading('Projection from guidance', 'Using management’s guidance, project the next two years, then the market cap and the share price. Every step is shown so it can be checked by hand.');
  const p = s.projection;
  if (!p.ok) note('Projection not possible', p.why ?? 'Not enough data.');
  else {
    note('Method', [p.method, p.basis]);
    const base = s.pnl.annual.at(-1);
    if (base) {
      const lbl = [`${base.label} (actual)`, ...p.years.map((y) => y.label)];
      const light = (dark: string, lightC: string) => [dark, ...p.years.map(() => lightC)];
      bars('Projected revenue and net profit', lbl, [
        { name: s.lender ? 'Total income' : 'Revenue', color: CH.revenue, colors: light(CH.revenue, CH.revenueE), values: [base.revenue, ...p.years.map((y) => y.revenue)] },
        ...(s.lender ? [] : [{ name: 'EBITDA', color: CH.ebitda, colors: light(CH.ebitda, CH.ebitdaE), values: [base.ebitda, ...p.years.map((y) => y.ebitda)] }]),
        { name: 'PAT', color: CH.pat, colors: light(CH.pat, CH.patE), values: [base.pat, ...p.years.map((y) => y.pat)] },
      ], 'cr', { height: 105, extraLegend: [{ name: 'Light shade = estimate', color: '#e5e7eb' }] });
    }
    sub('Assumptions');
    table(
      [
        { label: 'Assumption', w: 0.3 },
        { label: 'Value', w: 0.17, align: 'right' },
        { label: 'Where it comes from', w: 0.53 },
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
    table(
      [
        { label: 'Year', w: 0.15 },
        { label: 'Revenue', w: 0.15, align: 'right' },
        ...(s.lender ? [] : [{ label: 'EBITDA', w: 0.14, align: 'right' as const }]),
        { label: 'PAT', w: 0.14, align: 'right' },
        { label: 'EPS', w: 0.12, align: 'right' },
        { label: 'Market cap', w: 0.16, align: 'right' },
        { label: 'Share price', w: 0.14, align: 'right' },
      ],
      [
        ...(base ? [[`${base.label} (actual)`, cr(base.revenue), ...(s.lender ? [] : [cr(base.ebitda)]), cr(base.pat), rs(base.eps), cr(s.marketCap), rs(s.price)]] : []),
        ...p.years.map((y) => [y.label, cr(y.revenue), ...(s.lender ? [] : [cr(y.ebitda)]), cr(y.pat), rs(y.eps), cr(y.marketCap), rs(y.price)]),
      ],
      { size: 8.4, mutedRows: base ? [0] : [] },
    );
    if (fin(s.price) && p.years.some((y) => fin(y.price))) {
      bars('Share price: today and projected', ['Today', ...p.years.map((y) => y.label)], [
        { name: 'Share price', color: CH.price, colors: [CH.price, ...p.years.map(() => CH.priceE)], values: [s.price, ...p.years.map((y) => y.price)] },
      ], 'rs', { height: 85 });
    }
    if (p.upside !== null) {
      ensure(52);
      const y = doc.y;
      doc.rect(M, y, W, 44).fillAndStroke('#f9fafb', LINE);
      doc.font('R').fontSize(9).fillColor(BODY).text(`If the guidance comes true, the share price by ${p.years.at(-1)!.label} works out to`, M + 14, y + 8, { width: W - 28 });
      doc.font('B').fontSize(14).fillColor(NAVY).text(`${rs(p.years.at(-1)!.price)}   (${p.upside >= 0 ? '+' : '−'}${pc(Math.abs(p.upside))} vs ${rs(s.price)} today)`, M + 14, y + 22, { width: W - 28 });
      doc.y = y + 54;
    }
    note('Remember', [p.note, 'Do the projection by hand as well: if someone asks the EBITDA or PAT margin, you should know how the number came.']);
  }

  // ======================= 6. Valuation =======================
  heading('Valuation and peers', 'Is the price sensible compared with the profit and with similar companies, and how wide is the range of outcomes?');
  checks(s.valuation.checks);
  const sc = s.valuation.scenarios;
  if (sc.length) {
    const lastY = p.ok ? p.years.at(-1)!.label : '';
    bars(`Share price by ${lastY}: bear, base and bull cases`, ['Today', ...sc.map((x) => x.name)], [
      { name: 'Share price', color: CH.price, colors: [CH.price, CH.negative, CH.revenue, CH.pat], values: [s.price, ...sc.map((x) => x.price)] },
    ], 'rs', { height: 95 });
    sub('Scenarios');
    table(
      [
        { label: 'Case', w: 0.2 },
        { label: 'Revenue growth / year', w: 0.2, align: 'right' },
        { label: 'P/E', w: 0.16, align: 'right' },
        { label: `Share price ${lastY}`, w: 0.22, align: 'right' },
        { label: 'vs today', w: 0.22, align: 'right' },
      ],
      sc.map((x) => [x.name, pc(x.growth), `${x.pe.toFixed(1)}x`, rs(x.price), fin(x.upside) ? `${x.upside >= 0 ? '+' : '−'}${pc(Math.abs(x.upside))}` : 'Not Available']),
      { boldRows: [1] },
    );
    text('Bear case: growth 5 points lower and P/E 20% lower than the base case. Bull case: growth 5 points higher and P/E 20% higher.', { size: 8.4, color: MUTED });
  }
  const sens = s.valuation.sensitivity;
  if (sens) {
    sub(`Sensitivity: share price ${p.ok ? p.years.at(-1)!.label : ''} for different growth (rows) and P/E (columns)`);
    table(
      [{ label: 'Growth ↓ / P/E →', w: 0.2 }, ...sens.pes.map((pe, i) => ({ label: `${pe.toFixed(1)}x${i === 2 ? ' (base)' : ''}`, w: 0.16, align: 'right' as const }))],
      sens.growths.map((g, i) => [`${pc(g)}${i === 2 ? ' (base)' : ''}`, ...sens.prices[i]!.map((v) => rs(v))]),
      { boldRows: [2] },
    );
    text(`Today’s price: ${rs(s.price)}. Read across a row to see how much the valuation multiple matters, and down a column to see how much growth matters.`, { size: 8.4, color: MUTED });
  }
  const pr = s.valuation.peers;
  if (pr.rows.length > 1) {
    hbars('P/E compared with peers', [
      ...pr.rows.filter((r) => !r.error).map((r) => ({ label: r.symbol, value: r.pe, highlight: r.symbol === s.symbol })),
      ...(pr.medians ? [{ label: 'Peer median', value: pr.medians.pe, median: true }] : []),
    ], 'x');
    sub('Peer comparison');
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

  // ======================= Technical view =======================
  if (s.technical) {
    heading('Technical view', 'Where the share price stands today. This describes the current trend; it is not a prediction.');
    priceChart('Share price with 50-day and 200-day averages', s.technical.series, 150);
    note('Trend', s.technical.trend);
    sub('Indicators');
    table(
      [
        { label: 'Indicator', w: 0.35 },
        { label: 'Value', w: 0.65 },
      ],
      s.technical.rows,
    );
    const rets = s.technical.returns.filter((x) => fin(x.value));
    if (rets.length) bars('Share price return over time', rets.map((x) => x.label), [{ name: 'Return', color: CH.revenue, values: rets.map((x) => x.value) }], 'pct', { height: 85 });
    text(s.technical.dataNote, { size: 8, color: MUTED });
  }

  // ======================= Buffett checklist =======================
  if (s.buffett) {
    heading('Quality checklist (Warren Buffett’s tests)', 'The tests Warren Buffett applies to a business, checked against this company’s figures.');
    note(`Overall: ${s.buffett.verdict}`, [s.buffett.summary, s.buffett.score]);
    table(
      [
        { label: 'Question', w: 0.34 },
        { label: 'What the figures show', w: 0.52 },
        { label: 'Result', w: 0.14 },
      ],
      s.buffett.checks.map((c) => [c.question, c.reality, ({ meets: 'Meets', close: 'Close', fails: 'Fails', judgement: 'Judgement', notApplicable: 'Not applicable' } as Record<string, string>)[c.verdict] ?? c.verdict]),
      { size: 8 },
    );
  }

  // ======================= News and announcements =======================
  heading('News and corporate announcements', 'Recent official filings on NSE and news coverage. Filings are official; news headlines come from publishers.');
  sub('NSE announcements');
  if (s.announcements.length)
    table(
      [
        { label: 'Date', w: 0.14 },
        { label: 'Category', w: 0.18 },
        { label: 'Subject', w: 0.68 },
      ],
      s.announcements.map((a) => [a.date, a.category, a.subject]),
      { size: 8 },
    );
  else text(`Not Available automatically. Check NSE corporate announcements: ${s.concall.link}`, { size: 8.8, color: MUTED });
  sub('Latest news');
  if (s.news.length)
    table(
      [
        { label: 'Date', w: 0.14 },
        { label: 'Headline', w: 0.66 },
        { label: 'Source', w: 0.2 },
      ],
      s.news.map((n) => [n.date, n.title, n.source ?? '']),
      { size: 8 },
    );
  else text('No recent articles found.', { size: 8.8, color: MUTED });

  // ======================= 7. Risks =======================
  heading('Risks and red flags');
  note('Automated checks', s.risks.length ? s.risks : ['No red flags triggered by the automated checks (this does not mean there are none).']);
  note('Also check yourself', ['Promoter pledging and changes in promoter holding (NSE shareholding pattern)', 'Auditor remarks and related-party transactions (annual report)', 'Regulatory actions and pending cases', s.lender ? 'Rising bad loans (GNPA / NNPA) and how much of the book is unsecured' : 'Dependence on one customer, product or raw material']);

  // ======================= 8. Glossary + sources =======================
  explainOn = false; // the glossary and sources explain the words themselves
  heading('Words used in this report');
  table(
    [
      { label: 'Word', w: 0.22 },
      { label: 'Meaning', w: 0.78 },
    ],
    s.glossary.map(([a, b]) => [a, b]),
    { size: 8.2 },
  );
  heading('Sources and disclosures', 'Where every figure in this report comes from, and how to use it.', false, 'APPENDIX');
  sub('Data sources');
  for (const src of s.sources) text(`• ${src.name}${src.url ? ` (${src.url})` : ''}: retrieved ${ist(src.retrievedAt)}${src.asOf ? `, latest data ${src.asOf}` : ''}${src.note ? `. ${src.note}` : ''}`, { size: 8.4, gap: 0.25 });
  sub('About this report');
  for (const t of [
    'Reported figures come from the data sources as published. Calculated figures (margins, growth, ratios) are worked out from them, with the formula shown. Estimates (projections, scenarios, sensitivity) are built from the guidance entered and are labelled as such.',
    'Observations, verdicts and checklists come from fixed rules applied to the figures. They are not a recommendation to buy or sell, and not a price forecast.',
    'Figures marked “Not Available” were not in the data sources. Nothing has been filled in or guessed.',
    'Prices from free sources can be about 15 minutes late or end-of-day; they are not real-time.',
  ])
    text(`• ${t}`, { size: 8.8, gap: 0.3 });
  sub('Disclaimer');
  text(`${s.disclaimer} Always verify against the company’s official filings on NSE/BSE and consult a SEBI-registered adviser before investing.`, { size: 8.6, color: MUTED });

  // ---- Contents page.
  doc.switchToPage(contentsPage);
  doc.y = doc.page.margins.top;
  doc.font('B').fontSize(9).fillColor(MUTED).text('CONTENTS', M, doc.y, { characterSpacing: 1.2 });
  doc.font('B').fontSize(17).fillColor(NAVY).text('Contents', M, doc.y + 2);
  doc.moveDown(0.6);
  rule(NAVY, 1);
  doc.moveDown(1);
  for (const t of toc) {
    const y = doc.y;
    doc.font(t.n === null ? 'B' : 'R').fontSize(10.5).fillColor(INK).text(`${t.n === null ? '' : `${t.n}.  `}${t.title}`, M, y, { width: W - 60, lineBreak: false });
    const tw = doc.widthOfString(`${t.n === null ? '' : `${t.n}.  `}${t.title}`);
    doc.moveTo(M + tw + 6, y + 9).lineTo(M + W - 34, y + 9).dash(1, { space: 2.5 }).lineWidth(0.6).strokeColor('#9ca3af').stroke().undash();
    doc.font('R').fontSize(10.5).fillColor(INK).text(String(t.page), M + W - 30, y, { width: 30, align: 'right', lineBreak: false });
    doc.y = y + 22;
  }
  doc.moveDown(1.5);
  doc.font('R').fontSize(8.8).fillColor(MUTED).text('How to read this report: the five research steps come in order: business model (section 1), P&L and cash flow (2–3), balance sheet (4), concalls (5) and projection (6). Valuation, technicals, the quality checklist, news and risks follow. Figures marked “Not Available” were not in the data sources; nothing is estimated unless it says so.', M, doc.y, { width: W, lineGap: 2 });

  // ---- Header and footer on every page (cover page has no header).
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const keep = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font('R').fontSize(7.5).fillColor(MUTED);
    if (i > range.start) {
      doc.text(`${s.name} (NSE: ${s.symbol})`, M, 26, { width: W / 2, lineBreak: false });
      doc.text(reportId(s), M + W / 2, 26, { width: W / 2, align: 'right', lineBreak: false });
      doc.moveTo(M, 38).lineTo(M + W, 38).lineWidth(0.5).strokeColor(LINE).stroke();
    }
    doc.moveTo(M, doc.page.height - 36).lineTo(M + W, doc.page.height - 36).lineWidth(0.5).strokeColor(LINE).stroke();
    doc.text('AlgoTrade · Research only, not investment advice', M, doc.page.height - 28, { width: W / 2, lineBreak: false });
    doc.text(`Page ${i - range.start + 1} of ${range.count}`, M + W / 2, doc.page.height - 28, { width: W / 2, align: 'right', lineBreak: false });
    doc.page.margins.bottom = keep;
  }
  doc.end();
  return done;
}
