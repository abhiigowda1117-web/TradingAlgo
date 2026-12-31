import { guidanceHints } from './concalls';
import { industryGuide, isLender, type IndustryGuide } from './industryGuide';
import type { ResearchReport } from './research';
import type { ConcallDoc, StatementPeriod } from './types';

/**
 * The research report in the mentor's step-by-step order:
 * 1 business model → 2 P&L growth and margins → 3 balance sheet → 4 concalls (management's plan)
 * → 5 projection from guidance → valuation, risks and a final checklist.
 * Every figure is reported or calculated from reported figures (formula shown); projections are
 * labelled estimates built from the guidance the user enters.
 */

export type Tone = 'good' | 'ok' | 'bad' | 'unknown';

export interface ProjectionInputs {
  /** 'growth': management gives a growth %; 'capacity': management gives units now → units later. */
  method: 'growth' | 'capacity';
  growthPct?: number;
  unitsNow?: number;
  unitsLater?: number;
  unitYears?: number;
  unitName?: string;
  ebitdaMarginPct?: number;
  patMarginPct?: number;
  targetPe?: number;
  notes?: string;
}

export interface PnlRow {
  period: string;
  label: string;
  revenue: number | null;
  revenueGrowth: number | null;
  /** Quarterly only: growth vs the same quarter last year. */
  revenueYoY?: number | null;
  ebitda: number | null;
  ebitdaMargin: number | null;
  pat: number | null;
  patMargin: number | null;
  patGrowth: number | null;
  patYoY?: number | null;
  eps: number | null;
}

export interface Check {
  label: string;
  value: string;
  tone: Tone;
  explain: string;
}

export interface ProjectionStep {
  label: string;
  working: string;
  value: string;
}

export interface ProjectionYear {
  label: string;
  revenue: number;
  ebitda: number | null;
  pat: number;
  eps: number | null;
  marketCap: number | null;
  price: number | null;
}

export interface SopReport {
  symbol: string;
  name: string;
  generatedAt: string;
  sector: string | null;
  industry: string | null;
  price: number | null;
  priceTime: string | null;
  marketCap: number | null;
  pe: number | null;
  lender: boolean;
  snapshot: Check[];
  business: { description: string | null; guide: IndustryGuide; assetType: { label: string; basis: string }; officers: string[] };
  pnl: { annual: PnlRow[]; quarterly: PnlRow[]; growth: { tone: Tone; verdict: string; reasons: string[] }; margins: Check[] };
  lenderHealth: Check[] | null;
  balance: { rows: { period: string; debt: number | null; equity: number | null; debtToEquity: number | null; cash: number | null; receivables: number | null; receivableDays: number | null; totalAssets: number | null }[]; checks: Check[] };
  concall: { status: 'ok' | 'unavailable' | 'not_loaded'; error?: string; items: ConcallDoc[]; hints: string[]; notes: string | null; questions: string[]; link: string };
  projection: {
    ok: boolean;
    why?: string;
    method: string;
    basis: string;
    assumptions: Check[];
    steps: ProjectionStep[];
    years: ProjectionYear[];
    upside: number | null;
    baseLabel: string;
    note: string;
    /** The few numbers the projection is built from (for scenarios and the sensitivity table). */
    model?: { baseRevenue: number; growth: number; patMargin: number; shares: number | null; pe: number | null };
  };
  valuation: {
    peers: ResearchReport['peers'];
    checks: Check[];
    /** Bear / base / bull: growth ±5 points and P/E ±20% around the projection. */
    scenarios: { name: string; growth: number; pe: number; price: number | null; upside: number | null }[];
    /** Share price in the last projected year for different growth rates (rows) and P/E (columns). */
    sensitivity: { growths: number[]; pes: number[]; prices: (number | null)[][] } | null;
  };
  keyData: [string, string][];
  thesis: { strengths: string[]; concerns: string[]; bull: string[]; bear: string[] };
  returns: { period: string; roe: number | null; roa: number | null; roce: number | null }[];
  cashflow: { period: string; ocf: number | null; capex: number | null; fcf: number | null; cashToProfit: number | null }[];
  technical: {
    dataNote: string;
    series: { date: string; close: number; ema50: number | null; ema200: number | null }[];
    rows: [string, string][];
    returns: { label: string; value: number | null }[];
    trend: string;
  } | null;
  buffett: { verdict: string; summary: string; score: string; checks: { question: string; reality: string; verdict: string }[]; strengths: string[]; weaknesses: string[] } | null;
  news: { date: string; title: string; source: string | null }[];
  announcements: { date: string; category: string; subject: string }[];
  risks: string[];
  checklist: Check[];
  glossary: [string, string][];
  sources: ResearchReport['sources'];
  warnings: string[];
  disclaimer: string;
}

const ok = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
const div = (a: number | null | undefined, b: number | null | undefined) => (ok(a) && ok(b) && b !== 0 ? a / b : null);
const growth = (now: number | null | undefined, before: number | null | undefined) => (ok(now) && ok(before) && before > 0 ? now / before - 1 : null);

export const cr = (v: number | null | undefined) => (ok(v) ? `₹${(v / 1e7).toLocaleString('en-IN', { maximumFractionDigits: Math.abs(v) < 1e11 ? 1 : 0 })} cr` : 'Not Available');
export const pc = (v: number | null | undefined, d = 1) => (ok(v) ? `${(v * 100).toFixed(d)}%` : 'Not Available');
export const rs = (v: number | null | undefined) => (ok(v) ? `₹${v.toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}` : 'Not Available');
const x = (v: number | null | undefined) => (ok(v) ? `${v.toFixed(1)}x` : 'Not Available');

/** "2025-03-31" → "FY25"; quarters → "Q4 FY25" (Indian financial year April–March). */
export function fyLabel(periodEnd: string, quarter = false): string {
  const [y, m] = periodEnd.split('-').map(Number) as [number, number];
  const fy = m >= 4 ? y + 1 : y;
  const fyS = `FY${String(fy).slice(2)}`;
  if (!quarter) return fyS;
  const q = m >= 4 && m <= 6 ? 1 : m >= 7 && m <= 9 ? 2 : m >= 10 ? 3 : 4;
  return `Q${q} ${fyS}`;
}

const ebitdaOf = (p: StatementPeriod) => (ok(p.ebitda) ? p.ebitda : ok(p.operatingIncome) && ok(p.depreciation) ? p.operatingIncome + p.depreciation : null);

function pnlRows(periods: StatementPeriod[], quarter: boolean, lender: boolean): PnlRow[] {
  const rows = periods.filter((p) => ok(p.revenue) || ok(p.netIncome));
  return rows.map((p, i) => {
    const prev = rows[i - 1];
    const yearAgo = quarter ? rows.find((r) => r.periodEnd.slice(5) === p.periodEnd.slice(5) && Number(r.periodEnd.slice(0, 4)) === Number(p.periodEnd.slice(0, 4)) - 1) : undefined;
    const ebitda = lender ? null : ebitdaOf(p);
    return {
      period: p.periodEnd,
      label: fyLabel(p.periodEnd, quarter),
      revenue: p.revenue,
      revenueGrowth: prev ? growth(p.revenue, prev.revenue) : null,
      ...(quarter ? { revenueYoY: yearAgo ? growth(p.revenue, yearAgo.revenue) : null, patYoY: yearAgo ? growth(p.netIncome, yearAgo.netIncome) : null } : {}),
      ebitda,
      ebitdaMargin: div(ebitda, p.revenue),
      pat: p.netIncome,
      patMargin: div(p.netIncome, p.revenue),
      patGrowth: prev ? growth(p.netIncome, prev.netIncome) : null,
      eps: p.eps,
    };
  });
}

function growthVerdict(annual: PnlRow[], quarterly: PnlRow[]): SopReport['pnl']['growth'] {
  const reasons: string[] = [];
  const last = annual.at(-1);
  const yoy = last?.revenueGrowth ?? null;
  const patYoy = last?.patGrowth ?? null;
  const first = annual.find((r) => ok(r.revenue));
  const years = annual.length - 1 - (first ? annual.indexOf(first) : 0);
  const cagr = first && last && years >= 2 && ok(first.revenue) && ok(last.revenue) && first.revenue > 0 ? (last.revenue / first.revenue) ** (1 / years) - 1 : null;
  const q = quarterly.at(-1);
  if (ok(yoy)) reasons.push(`Revenue ${yoy >= 0 ? 'grew' : 'fell'} ${pc(Math.abs(yoy))} in ${last!.label} vs the year before.`);
  if (ok(patYoy)) reasons.push(`Net profit (PAT) ${patYoy >= 0 ? 'grew' : 'fell'} ${pc(Math.abs(patYoy))} in ${last!.label}.`);
  if (ok(cagr)) reasons.push(`Over ${years} years revenue grew ${pc(cagr)} a year on average (CAGR).`);
  if (q && ok(q.revenueYoY)) reasons.push(`Latest quarter (${q.label}): revenue ${q.revenueYoY >= 0 ? 'up' : 'down'} ${pc(Math.abs(q.revenueYoY))} vs the same quarter last year${ok(q.revenueGrowth) ? ` and ${q.revenueGrowth >= 0 ? 'up' : 'down'} ${pc(Math.abs(q.revenueGrowth))} vs the previous quarter` : ''}.`);
  const signals = [yoy, patYoy, cagr, q?.revenueYoY ?? null].filter(ok);
  if (!signals.length) return { tone: 'unknown', verdict: 'Not enough figures to judge growth.', reasons };
  const strong = signals.filter((s) => s >= 0.1).length;
  const negative = signals.filter((s) => s < 0).length;
  if (negative === 0 && strong >= Math.ceil(signals.length / 2)) return { tone: 'good', verdict: 'Growing: sales and profit are rising.', reasons };
  if (negative >= Math.ceil(signals.length / 2)) return { tone: 'bad', verdict: 'Not growing: by the mentor’s rule, a business without growth is not worth investing in now.', reasons };
  return { tone: 'ok', verdict: 'Mixed: some growth, but not strong or not steady.', reasons };
}

function marginChecks(annual: PnlRow[], lender: boolean): Check[] {
  const last = annual.at(-1);
  const prev = annual.at(-2);
  if (!last) return [];
  const out: Check[] = [];
  if (!lender) {
    const m = last.ebitdaMargin;
    out.push({
      label: 'EBITDA margin',
      value: pc(m),
      tone: !ok(m) ? 'unknown' : m >= 0.2 ? 'good' : m >= 0.1 ? 'ok' : 'bad',
      explain: `Of every ₹100 of sales, about ₹${ok(m) ? (m * 100).toFixed(0) : '?'} is left after running costs (before interest, depreciation and tax).${ok(m) && ok(prev?.ebitdaMargin) ? ` Last year: ${pc(prev!.ebitdaMargin)} (${m >= prev!.ebitdaMargin! ? 'improving' : 'falling'}).` : ''}`,
    });
  }
  const p = last.patMargin;
  out.push({
    label: 'PAT margin',
    value: pc(p),
    tone: !ok(p) ? 'unknown' : p >= (lender ? 0.15 : 0.1) ? 'good' : p > 0 ? 'ok' : 'bad',
    explain: `Of every ₹100 of ${lender ? 'income' : 'sales'}, about ₹${ok(p) ? (p * 100).toFixed(0) : '?'} is final profit for shareholders after all costs, interest and tax.${ok(p) && ok(prev?.patMargin) ? ` Last year: ${pc(prev!.patMargin)} (${p >= prev!.patMargin! ? 'improving' : 'falling'}).` : ''}`,
  });
  return out;
}

function lenderChecks(r: ResearchReport): Check[] {
  const a = r.fundamentals.annual;
  const last = a.at(-1);
  const prev = a.at(-2);
  const avgAssets = ok(last?.totalAssets) ? (ok(prev?.totalAssets) ? (last!.totalAssets! + prev!.totalAssets!) / 2 : last!.totalAssets!) : null;
  const nii = ok(last?.netInterestIncome) ? last!.netInterestIncome! : ok(last?.interestIncome) && ok(last?.interestExpense) ? last!.interestIncome! - Math.abs(last!.interestExpense!) : null;
  const nim = div(nii, avgAssets);
  const roa = div(last?.netIncome, avgAssets);
  const roe = r.fundamentals.metrics.find((m) => m.key === 'roe')?.value ?? null;
  return [
    {
      label: 'Margin = NII ÷ average total assets',
      value: pc(nim, 2),
      tone: !ok(nim) ? 'unknown' : nim >= 0.05 ? 'good' : nim >= 0.03 ? 'ok' : 'bad',
      explain: `Net interest income (interest earned − interest paid${ok(nii) ? ` = ${cr(nii)}` : ''}) as a share of average total assets. Close to the NIM the bank reports (which uses earning assets). Small finance banks often run 6–9%; big banks 3–4%.`,
    },
    {
      label: 'ROA (return on assets)',
      value: pc(roa, 2),
      tone: !ok(roa) ? 'unknown' : roa >= 0.015 ? 'good' : roa >= 0.009 ? 'ok' : 'bad',
      explain: 'Net profit ÷ average total assets. For a bank about 1% is decent and 1.5%+ is very good.',
    },
    {
      label: 'ROE (return on equity)',
      value: pc(roe),
      tone: !ok(roe) ? 'unknown' : roe >= 0.15 ? 'good' : roe >= 0.1 ? 'ok' : 'bad',
      explain: 'Net profit ÷ shareholders’ money. 15%+ is good for a lender.',
    },
    {
      label: 'GNPA / NNPA',
      value: 'Not Available',
      tone: 'unknown',
      explain: 'Not in the free data feed. Take it from the latest quarterly results or investor presentation (NSE announcements). Lower is better; rising NPA is a warning sign.',
    },
  ];
}

function balance(r: ResearchReport, lender: boolean): SopReport['balance'] {
  const rows = r.fundamentals.annual
    .filter((p) => ok(p.totalAssets) || ok(p.equity) || ok(p.totalDebt))
    .map((p) => ({
      period: fyLabel(p.periodEnd),
      debt: p.totalDebt,
      equity: p.equity,
      debtToEquity: div(p.totalDebt, p.equity),
      cash: p.cash ?? null,
      receivables: p.receivables ?? null,
      receivableDays: ok(p.receivables) && ok(p.revenue) && p.revenue > 0 ? (p.receivables / p.revenue) * 365 : null,
      totalAssets: p.totalAssets,
    }));
  const last = rows.at(-1);
  const prev = rows.at(-2);
  const lastP = r.fundamentals.annual.at(-1);
  const checks: Check[] = [];
  if (!last) return { rows, checks };
  if (lender) {
    const lev = div(last.totalAssets, last.equity);
    checks.push({ label: 'Leverage (total assets ÷ equity)', value: x(lev), tone: !ok(lev) ? 'unknown' : lev <= 10 ? 'good' : lev <= 14 ? 'ok' : 'bad', explain: 'For lenders, borrowing is the business. This shows how many rupees of assets sit on each rupee of shareholders’ money; lower means a thicker safety cushion.' });
  } else {
    const de = last.debtToEquity;
    checks.push({ label: 'Debt to equity', value: ok(de) ? de.toFixed(2) : 'Not Available', tone: !ok(de) ? 'unknown' : de <= 0.5 ? 'good' : de <= 1 ? 'ok' : 'bad', explain: 'Borrowed money ÷ shareholders’ money. Below 0.5 is comfortable; above 1 means the company depends a lot on loans.' });
    const net = ok(last.debt) && ok(last.cash) ? last.debt - last.cash : null;
    checks.push({ label: 'Net debt (debt − cash)', value: ok(net) ? (net <= 0 ? `Net cash ${cr(-net)}` : cr(net)) : 'Not Available', tone: !ok(net) ? 'unknown' : net <= 0 ? 'good' : 'ok', explain: 'Negative net debt (net cash) means it could repay all loans from its cash today.' });
    const rd = last.receivableDays;
    checks.push({
      label: 'Receivable days',
      value: ok(rd) ? `${rd.toFixed(0)} days` : 'Not Available',
      tone: !ok(rd) ? 'unknown' : rd <= 60 ? 'good' : rd <= 120 ? 'ok' : 'bad',
      explain: `How long customers take to pay (receivables ÷ sales × 365).${ok(rd) && ok(prev?.receivableDays) ? ` Last year ${prev!.receivableDays!.toFixed(0)} days (${rd <= prev!.receivableDays! ? 'better' : 'worse'}).` : ''} Rising days can mean sales on easy credit or customers who struggle to pay.`,
    });
    const cr_ = div(lastP?.currentAssets, lastP?.currentLiabilities);
    checks.push({ label: 'Current ratio', value: ok(cr_) ? cr_.toFixed(2) : 'Not Available', tone: !ok(cr_) ? 'unknown' : cr_ >= 1.5 ? 'good' : cr_ >= 1 ? 'ok' : 'bad', explain: 'Short-term assets ÷ short-term bills. Above 1 means it can pay bills due within a year.' });
  }
  const ocf = lastP?.operatingCashFlow;
  if (!lender) checks.push({ label: 'Cash from operations vs profit', value: ok(ocf) && ok(lastP?.netIncome) && lastP!.netIncome! > 0 ? `${(ocf / lastP!.netIncome!).toFixed(2)}x` : 'Not Available', tone: !ok(ocf) || !ok(lastP?.netIncome) || lastP!.netIncome! <= 0 ? 'unknown' : ocf / lastP!.netIncome! >= 0.8 ? 'good' : ocf > 0 ? 'ok' : 'bad', explain: 'Is profit coming in as real cash? 0.8x or more is healthy.' });
  const eqG = growth(last.equity, prev?.equity);
  checks.push({ label: 'Shareholders’ equity growth', value: pc(eqG), tone: !ok(eqG) ? 'unknown' : eqG >= 0.1 ? 'good' : eqG >= 0 ? 'ok' : 'bad', explain: 'Equity grows when the company keeps profits; shrinking equity means losses or large payouts.' });
  return { rows, checks };
}

function assetType(r: ResearchReport, guide: IndustryGuide): { label: string; basis: string } {
  if (isLender(guide)) return { label: 'Financial (money is the raw material)', basis: 'Lenders hold loans, not factories.' };
  const a = r.fundamentals.annual.slice(-3);
  const capexShare = a.map((p) => div(ok(p.capex) ? Math.abs(p.capex) : null, p.revenue)).filter(ok);
  const ppeShare = div(a.at(-1)?.netPPE, a.at(-1)?.totalAssets);
  const avgCapex = capexShare.length ? capexShare.reduce((s, v) => s + v, 0) / capexShare.length : null;
  if (!ok(avgCapex) && !ok(ppeShare)) return { label: 'Not Available', basis: guide.assets };
  const heavy = (ok(avgCapex) && avgCapex >= 0.1) || (ok(ppeShare) && ppeShare >= 0.4);
  const light = (!ok(avgCapex) || avgCapex < 0.05) && (!ok(ppeShare) || ppeShare < 0.2);
  return {
    label: heavy ? 'Asset-heavy' : light ? 'Asset-light' : 'In between',
    basis: [ok(avgCapex) ? `capex is ${pc(avgCapex)} of sales (3-year average)` : '', ok(ppeShare) ? `plant and machinery are ${pc(ppeShare)} of total assets` : ''].filter(Boolean).join('; ') + '. Asset-heavy businesses must keep investing to grow; asset-light ones can grow with less money.',
  };
}

function project(r: ResearchReport, inp: ProjectionInputs, lender: boolean, pe: number | null, price: number | null, marketCap: number | null): SopReport['projection'] {
  const empty = (why: string): SopReport['projection'] => ({ ok: false, why, method: '', basis: '', assumptions: [], steps: [], years: [], upside: null, baseLabel: '', note: '' });
  const base = [...r.fundamentals.annual].reverse().find((p) => ok(p.revenue) && ok(p.netIncome));
  if (!base) return empty('No full year of revenue and profit to start from.');
  const baseLabel = fyLabel(base.periodEnd);
  const baseFy = Number(baseLabel.slice(2));
  const ebitdaBase = lender ? null : ebitdaOf(base);
  const ebitdaM = lender ? null : ok(inp.ebitdaMarginPct) ? inp.ebitdaMarginPct / 100 : div(ebitdaBase, base.revenue);
  const patM = ok(inp.patMarginPct) ? inp.patMarginPct / 100 : div(base.netIncome, base.revenue)!;
  const shares = ok(base.shares) && base.shares > 0 ? base.shares : ok(base.eps) && base.eps !== 0 ? base.netIncome! / base.eps : ok(marketCap) && ok(price) && price > 0 ? marketCap / price : null;
  const targetPe = ok(inp.targetPe) ? inp.targetPe : pe;

  let g: number;
  let method: string;
  let basis: string;
  const steps: ProjectionStep[] = [];
  if (inp.method === 'capacity' && ok(inp.unitsNow) && ok(inp.unitsLater) && inp.unitsNow > 0) {
    const yrs = ok(inp.unitYears) && inp.unitYears > 0 ? inp.unitYears : 2;
    const unit = inp.unitName?.trim() || 'units';
    const ratio = inp.unitsLater / inp.unitsNow;
    g = ratio ** (1 / yrs) - 1;
    method = `Capacity guidance: ${inp.unitsNow} → ${inp.unitsLater} ${unit} in ${yrs} year${yrs === 1 ? '' : 's'}`;
    basis = 'Management guidance entered by you (from the concall). Assumes each new unit earns like the existing ones.';
    steps.push({ label: 'Revenue per unit today', working: `${cr(base.revenue)} ÷ ${inp.unitsNow} ${unit}`, value: cr(base.revenue! / inp.unitsNow) });
    steps.push({ label: `Revenue when ${inp.unitsLater} ${unit} run`, working: `${cr(base.revenue! / inp.unitsNow)} × ${inp.unitsLater}`, value: cr(base.revenue! * ratio) });
    steps.push({ label: 'Yearly growth this means', working: `(${inp.unitsLater} ÷ ${inp.unitsNow})^(1/${yrs}) − 1`, value: pc(g) });
  } else if (ok(inp.growthPct)) {
    g = inp.growthPct / 100;
    method = `Growth guidance: revenue grows ${inp.growthPct}% a year`;
    basis = 'Management guidance entered by you (from the concall).';
  } else {
    const cagr = r.fundamentals.growth.find((m) => m.key === 'revenueCagr')?.value ?? r.fundamentals.growth.find((m) => m.key === 'revenueGrowthAnnual')?.value ?? null;
    if (!ok(cagr)) return empty('No guidance entered and no past growth to use. Enter management’s guidance from the concall.');
    g = Math.max(-0.2, Math.min(0.4, cagr));
    method = `Past growth: revenue grows ${pc(g)} a year (no guidance entered)`;
    basis = 'No guidance was entered, so the past revenue growth rate (CAGR) is used as a stand-in. Replace it with management’s guidance from the concall.';
  }

  const assumptions: Check[] = [
    { label: 'Revenue growth per year', value: pc(g), tone: 'unknown', explain: basis },
    ...(lender ? [] : [{ label: 'EBITDA margin', value: pc(ebitdaM), tone: 'unknown' as Tone, explain: ok(inp.ebitdaMarginPct) ? 'Entered by you.' : `Same as ${baseLabel}.` }]),
    { label: 'PAT margin', value: pc(patM), tone: 'unknown', explain: ok(inp.patMarginPct) ? 'Entered by you.' : `Same as ${baseLabel}.` },
    { label: 'Shares', value: ok(shares) ? `${(shares / 1e7).toFixed(2)} crore` : 'Not Available', tone: 'unknown', explain: 'Assumed unchanged (no new shares issued).' },
    { label: 'P/E used for value', value: x(targetPe), tone: 'unknown', explain: ok(inp.targetPe) ? 'Entered by you.' : 'Today’s P/E (assumes the market keeps paying the same multiple).' },
  ];

  const years: ProjectionYear[] = [];
  let rev = base.revenue!;
  for (let i = 1; i <= 2; i++) {
    const label = `FY${String(baseFy + i).padStart(2, '0')}E`;
    const prevRev = rev;
    rev = prevRev * (1 + g);
    const ebitda = ok(ebitdaM) ? rev * ebitdaM : null;
    const pat = rev * patM;
    const eps = ok(shares) ? pat / shares : null;
    const mcap = ok(targetPe) && targetPe > 0 ? pat * targetPe : null;
    const px = ok(eps) && ok(targetPe) && targetPe > 0 ? eps * targetPe : null;
    years.push({ label, revenue: rev, ebitda, pat, eps, marketCap: mcap, price: px });
    if (i === 1) {
      steps.push({ label: `Revenue ${label}`, working: `${cr(prevRev)} × (1 + ${pc(g)})`, value: cr(rev) });
      if (ok(ebitda)) steps.push({ label: `EBITDA ${label}`, working: `${cr(rev)} × ${pc(ebitdaM)} EBITDA margin`, value: cr(ebitda) });
      steps.push({ label: `PAT (net profit) ${label}`, working: `${cr(rev)} × ${pc(patM)} PAT margin`, value: cr(pat) });
      if (ok(eps)) steps.push({ label: `EPS ${label}`, working: `${cr(pat)} ÷ ${(shares! / 1e7).toFixed(2)} crore shares`, value: rs(eps) });
      if (ok(mcap)) steps.push({ label: `Market cap ${label}`, working: `${cr(pat)} PAT × ${x(targetPe)} P/E`, value: cr(mcap) });
      if (ok(px)) steps.push({ label: `Share price ${label}`, working: `${rs(eps)} EPS × ${x(targetPe)} P/E`, value: rs(px) });
    }
  }
  const last = years.at(-1)!;
  const upside = ok(last.price) && ok(price) && price > 0 ? last.price / price - 1 : null;
  if (ok(upside)) steps.push({ label: `Change vs today’s price by ${last.label}`, working: `${rs(last.price)} ÷ ${rs(price)} − 1`, value: pc(upside) });
  return {
    ok: true,
    method,
    basis,
    assumptions,
    steps,
    years,
    upside,
    baseLabel,
    model: { baseRevenue: base.revenue!, growth: g, patMargin: patM, shares, pe: targetPe },
    note: `Estimates, not facts or a prediction. They hold only if the guidance and margins hold and the market pays the same P/E.${lender ? ' For banks, analysts usually project the loan book and value on price-to-book; this simple sales × margin method is a rough guide.' : ''}`,
  };
}

/** Share price after `years` years for a growth rate and P/E, from the projection model. */
function priceAt(m: NonNullable<SopReport['projection']['model']>, growth: number, pe: number, years = 2): number | null {
  if (!ok(m.shares) || m.shares <= 0 || !(pe > 0)) return null;
  const pat = m.baseRevenue * (1 + growth) ** years * m.patMargin;
  return (pat / m.shares) * pe;
}

function valuationExtras(p: SopReport['projection'], price: number | null): Pick<SopReport['valuation'], 'scenarios' | 'sensitivity'> {
  const m = p.model;
  if (!p.ok || !m || !ok(m.pe) || !ok(m.shares)) return { scenarios: [], sensitivity: null };
  const up = (px: number | null) => (ok(px) && ok(price) && price > 0 ? px / price - 1 : null);
  const scen = [
    { name: 'Bear case', growth: m.growth - 0.05, pe: m.pe * 0.8 },
    { name: 'Base case', growth: m.growth, pe: m.pe },
    { name: 'Bull case', growth: m.growth + 0.05, pe: m.pe * 1.2 },
  ].map((x) => {
    const px = priceAt(m, x.growth, x.pe);
    return { ...x, price: px, upside: up(px) };
  });
  const growths = [-0.1, -0.05, 0, 0.05, 0.1].map((d) => m.growth + d);
  const pes = [0.7, 0.85, 1, 1.15, 1.3].map((k) => m.pe! * k);
  return { scenarios: scen, sensitivity: { growths, pes, prices: growths.map((g) => pes.map((pe) => priceAt(m, g, pe))) } };
}

const QUESTIONS = [
  'What does management plan for the next 3–5 years (their vision)?',
  'Did they give revenue / profit growth guidance? Did they meet last year’s guidance?',
  'Capex: how much will they invest, where, and when will it start earning?',
  'What do they expect for margins (EBITDA / PAT) and why?',
  'What problems or risks did they admit (demand, competition, costs, bad loans)?',
  'What did analysts keep asking about across quarters?',
];

export function buildSop(r: ResearchReport, inp: ProjectionInputs = { method: 'growth' }): SopReport {
  const guide = industryGuide(r.overview.sector, r.overview.industry, r.overview.name);
  const lender = isLender(guide);
  const metric = (k: string) => [...r.fundamentals.metrics, ...r.fundamentals.growth].find((m) => m.key === k)?.value ?? null;
  const pe = metric('pe');
  const marketCap = metric('marketCap');
  const price = r.overview.price;
  const annual = pnlRows(r.fundamentals.annual, false, lender);
  const quarterly = pnlRows(r.fundamentals.quarterly, true, lender);
  const g = growthVerdict(annual, quarterly);
  const margins = marginChecks(annual, lender);
  const lenderHealth = lender ? lenderChecks(r) : null;
  const bal = balance(r, lender);
  const proj = project(r, inp, lender, pe, price, marketCap);
  const items = r.concalls?.items ?? [];
  const peers = r.peers;
  const medPe = peers.medians?.pe ?? null;

  const valuation: Check[] = [
    { label: 'P/E = price ÷ EPS', value: x(pe), tone: !ok(pe) ? 'unknown' : ok(medPe) ? (pe <= medPe ? 'good' : pe <= medPe * 1.3 ? 'ok' : 'bad') : 'unknown', explain: `How many years of today’s profit you pay for.${ok(medPe) ? ` Peer median: ${x(medPe)}.` : ''} Higher P/E needs faster growth to be worth it.` },
    { label: 'P/B = price ÷ book value per share', value: x(metric('pb')), tone: 'unknown', explain: 'Mainly used for banks and lenders.' },
  ];
  const peg = ok(pe) && proj.ok && proj.years.length ? (() => {
    const gr = growth(proj.years[0]!.pat, r.fundamentals.annual.at(-1)?.netIncome);
    return ok(gr) && gr > 0 ? pe / (gr * 100) : null;
  })() : null;
  if (ok(peg)) valuation.push({ label: 'PEG = P/E ÷ profit growth %', value: peg.toFixed(2), tone: peg <= 1 ? 'good' : peg <= 2 ? 'ok' : 'bad', explain: 'Below 1 often means growth is not fully priced in; above 2 means expensive for its growth.' });

  const health = [...bal.checks, ...(lenderHealth ?? [])].filter((c) => c.tone !== 'unknown');
  const badHealth = health.filter((c) => c.tone === 'bad').length;
  const marginTone: Tone = margins.some((m) => m.tone === 'bad') ? 'bad' : margins.every((m) => m.tone === 'good') ? 'good' : margins.length ? 'ok' : 'unknown';
  const checklist: Check[] = [
    { label: '1. Do I understand the business?', value: guide.title, tone: r.overview.description ? 'ok' : 'unknown', explain: 'Read section 1; if you cannot explain what they sell and who pays in two lines, do not invest yet.' },
    { label: '2. Is it growing (QoQ and YoY)?', value: g.tone === 'good' ? 'Yes' : g.tone === 'bad' ? 'No' : g.tone === 'ok' ? 'Partly' : 'Unknown', tone: g.tone, explain: g.verdict },
    { label: '3. Are margins healthy?', value: margins.map((m) => `${m.label.split(' (')[0]} ${m.value}`).join(' · ') || 'Not Available', tone: marginTone, explain: 'Stable or rising margins show pricing power and cost control.' },
    { label: '4. Is the balance sheet healthy?', value: health.length ? (badHealth ? `${badHealth} warning${badHealth > 1 ? 's' : ''}` : 'Yes') : 'Unknown', tone: !health.length ? 'unknown' : badHealth === 0 ? 'good' : badHealth === 1 ? 'ok' : 'bad', explain: 'Debt, receivables, cash and (for lenders) ROA and leverage, from section 3.' },
    { label: '5. What does management plan?', value: inp.notes?.trim() ? 'Notes added' : items.some((d) => d.quotes.length) ? 'Quotes found' : 'Read the concalls', tone: inp.notes?.trim() ? 'good' : 'unknown', explain: 'Read 3–4 quarters of concalls (section 4) and write down the guidance.' },
    { label: '6. Is the price sensible for the growth?', value: ok(proj.upside) ? `${pc(proj.upside)} by ${proj.years.at(-1)!.label}` : 'Not Available', tone: !ok(proj.upside) ? 'unknown' : proj.upside >= 0.25 ? 'good' : proj.upside >= 0 ? 'ok' : 'bad', explain: 'From the projection in section 5; only as good as the guidance behind it.' },
  ];

  const snapshot: Check[] = [
    { label: 'Share price', value: rs(price), tone: 'unknown', explain: r.overview.priceNote },
    { label: 'Market cap', value: cr(marketCap), tone: 'unknown', explain: 'Value of all shares.' },
    { label: 'P/E', value: x(pe), tone: valuation[0]!.tone, explain: 'Price ÷ earnings per share.' },
    { label: lender ? 'Income growth' : 'Revenue growth', value: pc(annual.at(-1)?.revenueGrowth), tone: g.tone, explain: `${annual.at(-1)?.label ?? ''} vs the year before.` },
    { label: lender ? 'ROA' : 'EBITDA margin', value: lender ? lenderHealth![1]!.value : margins[0]?.value ?? 'Not Available', tone: lender ? lenderHealth![1]!.tone : margins[0]?.tone ?? 'unknown', explain: '' },
    { label: 'PAT margin', value: margins.at(-1)?.value ?? 'Not Available', tone: margins.at(-1)?.tone ?? 'unknown', explain: '' },
  ];

  return {
    symbol: r.symbol,
    name: r.overview.name ?? r.symbol,
    generatedAt: r.generatedAt,
    sector: r.overview.sector,
    industry: r.overview.industry,
    price,
    priceTime: r.overview.priceTime,
    marketCap,
    pe,
    lender,
    snapshot,
    business: { description: r.overview.description, guide, assetType: assetType(r, guide), officers: r.overview.officers.map((o) => `${o.name}${o.title ? ` (${o.title})` : ''}`) },
    pnl: { annual, quarterly, growth: g, margins },
    lenderHealth,
    balance: bal,
    concall: {
      status: r.concalls ? r.concalls.status : 'not_loaded',
      error: r.concalls?.error,
      items,
      hints: guidanceHints(items.flatMap((d) => d.quotes)),
      notes: inp.notes?.trim() || null,
      questions: QUESTIONS,
      link: r.announcements.links[1]?.url ?? '',
    },
    projection: proj,
    valuation: { peers, checks: valuation, ...valuationExtras(proj, price) },
    risks: r.assessment.risks.map((i) => i.text),
    checklist,
    keyData: [
      ['NSE symbol', r.symbol],
      ['Sector / industry', [r.overview.sector, r.overview.industry].filter(Boolean).join(' / ') || 'Not Available'],
      ['Share price', `${rs(price)}${r.overview.priceTime ? ` (${r.overview.priceTime.slice(0, 10)})` : ''}`],
      ['52-week high / low', r.technicals ? `${rs(r.technicals.high52)} / ${rs(r.technicals.low52)}` : 'Not Available'],
      ['Market cap', cr(marketCap)],
      ['Shares outstanding', ok(proj.model?.shares) ? `${(proj.model!.shares! / 1e7).toFixed(2)} crore` : 'Not Available'],
      ['P/E, last 12 months', x(pe)],
      ['P/B', x(metric('pb'))],
      ['EV / EBITDA', x(metric('evEbitda'))],
      ['Dividend yield', pc(metric('dividendYield'))],
      ['Beta', ok(metric('beta')) ? metric('beta')!.toFixed(2) : 'Not Available'],
      ['1-year return', pc(r.technicals?.returns.find((t) => /1 ?y/i.test(t.label))?.value ?? null)],
    ],
    thesis: {
      strengths: [...r.assessment.businessQuality, ...r.assessment.financialStrength, ...r.assessment.growth].map((i) => i.text).filter((t) => !/insufficient data/i.test(t)).slice(0, 6),
      concerns: r.assessment.risks.map((i) => i.text).slice(0, 6),
      bull: r.assessment.bullish.map((i) => i.text),
      bear: r.assessment.bearish.map((i) => i.text),
    },
    returns: r.fundamentals.annual
      .filter((p) => ok(p.netIncome))
      .map((p) => ({
        period: fyLabel(p.periodEnd),
        roe: div(p.netIncome, p.equity),
        roa: div(p.netIncome, p.totalAssets),
        roce: lender ? null : div(ok(p.ebit) ? p.ebit : p.operatingIncome, ok(p.totalAssets) && ok(p.currentLiabilities) ? p.totalAssets - p.currentLiabilities : null),
      })),
    cashflow: lender
      ? []
      : r.fundamentals.annual
          .filter((p) => ok(p.operatingCashFlow) || ok(p.freeCashFlow))
          .map((p) => {
            const capex = ok(p.capex) ? Math.abs(p.capex) : null;
            const fcf = ok(p.freeCashFlow) ? p.freeCashFlow : ok(p.operatingCashFlow) && ok(capex) ? p.operatingCashFlow - capex : null;
            return { period: fyLabel(p.periodEnd), ocf: p.operatingCashFlow, capex, fcf, cashToProfit: ok(p.netIncome) && p.netIncome > 0 ? div(p.operatingCashFlow, p.netIncome) : null };
          }),
    technical: r.technicals
      ? {
          dataNote: r.technicals.dataNote,
          series: r.technicals.series.filter((_, i, a) => i % 2 === 0 || i === a.length - 1).map((p) => ({ date: p.date, close: p.close, ema50: p.ema50, ema200: p.ema200 })),
          rows: [
            ['Last close', `${rs(r.technicals.lastClose)} (${r.technicals.lastDate ?? 'date unknown'})`],
            ['EMA 20 / 50 / 200', [r.technicals.ema20, r.technicals.ema50, r.technicals.ema200].map(rs).join(' / ')],
            ['RSI, 14-day', ok(r.technicals.rsi14) ? `${r.technicals.rsi14.toFixed(1)} (${r.technicals.rsi14 >= 70 ? 'overbought zone' : r.technicals.rsi14 <= 30 ? 'oversold zone' : 'neutral'})` : 'Not Available'],
            ['MACD', r.technicals.macd.state],
            ['52-week high / low', `${rs(r.technicals.high52)} / ${rs(r.technicals.low52)}`],
            ['Volume (20-day vs 50-day)', r.technicals.volume.trend],
            ['Support levels', r.technicals.supports.slice(0, 3).map((l) => rs(l.price)).join(', ') || 'Not Available'],
            ['Resistance levels', r.technicals.resistances.slice(0, 3).map((l) => rs(l.price)).join(', ') || 'Not Available'],
          ],
          returns: r.technicals.returns,
          trend: `${r.technicals.trend.trend}: ${r.technicals.trend.reason}`,
        }
      : null,
    buffett: r.buffett
      ? {
          verdict: r.buffett.verdict,
          summary: r.buffett.summary,
          score: `${r.buffett.score.met} met · ${r.buffett.score.close} close · ${r.buffett.score.failed} failed (of ${r.buffett.score.measurable} measurable) · ${r.buffett.score.judgement} need judgement`,
          checks: r.buffett.checks.map((c) => ({ question: c.question, reality: c.reality, verdict: c.verdict })),
          strengths: r.buffett.strengths,
          weaknesses: r.buffett.weaknesses,
        }
      : null,
    news: (r.news?.items ?? []).slice(0, 10).map((n) => ({ date: n.date, title: n.title, source: n.source ?? null })),
    announcements: r.announcements.items.slice(0, 12).map((a) => ({ date: a.date, category: a.category, subject: a.subject })),
    glossary: [
      ['Revenue (top line)', 'Total money from sales in a period.'],
      ['EBITDA', 'Earnings before interest, tax, depreciation and amortisation: profit from running the business, before financing and accounting charges.'],
      ['PAT (bottom line)', 'Profit after tax: what is finally left for shareholders.'],
      ['Margin', 'Profit as a % of revenue. EBITDA margin = EBITDA ÷ revenue; PAT margin = PAT ÷ revenue.'],
      ['YoY / QoQ', 'Year on year (vs the same period last year) / quarter on quarter (vs the previous quarter).'],
      ['CAGR', 'Average yearly growth rate over several years.'],
      ['EPS', 'Earnings per share = PAT ÷ number of shares.'],
      ['P/E', 'Share price ÷ EPS: how many years of profit you pay for.'],
      ['Market cap', 'Share price × number of shares: the value of the whole company.'],
      ['Debt to equity', 'Borrowed money ÷ shareholders’ money.'],
      ['Receivable days', 'Average days customers take to pay.'],
      ['NIM', 'Net interest margin: interest earned − interest paid, as a % of loans or assets (banks).'],
      ['ROA / ROE', 'Profit ÷ total assets / profit ÷ shareholders’ money.'],
      ['GNPA / NNPA', 'Gross / net non-performing assets: loans not being repaid (banks).'],
      ['Concall', 'Conference call after results where management explains numbers and plans, and analysts ask questions.'],
      ['Guidance', 'Management’s own target for growth, margins or expansion.'],
      ['ROCE', 'Return on capital employed: operating profit (EBIT) ÷ (total assets − current liabilities).'],
      ['Free cash flow (FCF)', 'Cash from operations minus capital spending (capex): cash the business really generates.'],
      ['Scenario (bear / base / bull)', 'The same projection with weaker or stronger growth and valuation, to see the range of outcomes.'],
      ['Sensitivity table', 'Share price for different growth and P/E assumptions, to see which assumption matters most.'],
      ['EMA', 'Exponential moving average of the share price; EMA 200 shows the long-term trend.'],
      ['FY25 / FY26E', 'Financial year April 2024 – March 2025; the “E” means estimated (a projection, not reported).'],
      ['RSI', 'Relative strength index (0–100); above 70 is often called overbought, below 30 oversold.'],
    ],
    sources: r.sources,
    warnings: r.warnings,
    disclaimer: r.disclaimer,
  };
}

const num = (v: string | null, lo: number, hi: number, name: string): number | undefined => {
  if (v === null || v.trim() === '') return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`${name} must be a number from ${lo} to ${hi}`);
  return n;
};

/** Reads and checks projection inputs from a query string. Throws a plain-language error on bad input. */
export function parseProjectionInputs(q: URLSearchParams): ProjectionInputs {
  const method = q.get('method') === 'capacity' ? 'capacity' : 'growth';
  const unitName = (q.get('unitName') ?? '').trim();
  if (unitName && !/^[\p{L}\p{N} .&/-]{1,30}$/u.test(unitName)) throw new Error('Unit name: up to 30 letters or digits (e.g. centres, stores, branches)');
  const notes = (q.get('notes') ?? '').trim();
  if (notes.length > 3000) throw new Error('Notes must be at most 3,000 characters');
  return {
    method,
    growthPct: num(q.get('growth'), -50, 200, 'Growth %'),
    unitsNow: num(q.get('unitsNow'), 1, 1e7, 'Units today'),
    unitsLater: num(q.get('unitsLater'), 1, 1e7, 'Units later'),
    unitYears: num(q.get('unitYears'), 1, 10, 'Years'),
    unitName: unitName || undefined,
    ebitdaMarginPct: num(q.get('ebitdaMargin'), -100, 100, 'EBITDA margin %'),
    patMarginPct: num(q.get('patMargin'), -100, 100, 'PAT margin %'),
    targetPe: num(q.get('pe'), 1, 300, 'P/E'),
    notes: notes || undefined,
  };
}
