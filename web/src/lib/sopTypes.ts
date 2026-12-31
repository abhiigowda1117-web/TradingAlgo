/** Mirrors src/research/sop.ts (the step-by-step report the server builds). */
export type Tone = 'good' | 'ok' | 'bad' | 'unknown';

export interface Check {
  label: string;
  value: string;
  tone: Tone;
  explain: string;
}

export interface PnlRow {
  period: string;
  label: string;
  revenue: number | null;
  revenueGrowth: number | null;
  revenueYoY?: number | null;
  ebitda: number | null;
  ebitdaMargin: number | null;
  pat: number | null;
  patMargin: number | null;
  patGrowth: number | null;
  patYoY?: number | null;
  eps: number | null;
}

export interface ConcallDoc {
  date: string;
  subject: string;
  kind: 'transcript' | 'presentation' | 'audio' | 'intimation';
  link?: string;
  quotes: string[];
  error?: string;
}

export interface SopReport {
  symbol: string;
  name: string;
  price: number | null;
  marketCap: number | null;
  pe: number | null;
  lender: boolean;
  snapshot: Check[];
  business: {
    description: string | null;
    guide: { key: string; title: string; sells: string; makes: string; sold: string; customers: string; assets: string; earns: string; watch: string[]; extra?: string[] };
    assetType: { label: string; basis: string };
  };
  pnl: { annual: PnlRow[]; quarterly: PnlRow[]; growth: { tone: Tone; verdict: string; reasons: string[] }; margins: Check[] };
  lenderHealth: Check[] | null;
  balance: { checks: Check[] };
  concall: { status: 'ok' | 'unavailable' | 'not_loaded'; error?: string; items: ConcallDoc[]; hints: string[]; notes: string | null; questions: string[]; link: string };
  projection: {
    ok: boolean;
    why?: string;
    method: string;
    basis: string;
    assumptions: Check[];
    steps: { label: string; working: string; value: string }[];
    years: { label: string; revenue: number; ebitda: number | null; pat: number; eps: number | null; marketCap: number | null; price: number | null }[];
    upside: number | null;
    baseLabel: string;
    note: string;
  };
  valuation: { checks: Check[] };
  checklist: Check[];
}

/** What the user types for the projection and concall notes. Empty string = use the default. */
export interface SopInputs {
  method: 'growth' | 'capacity';
  growth: string;
  unitsNow: string;
  unitsLater: string;
  unitYears: string;
  unitName: string;
  ebitdaMargin: string;
  patMargin: string;
  pe: string;
  notes: string;
}

export const EMPTY_INPUTS: SopInputs = { method: 'growth', growth: '', unitsNow: '', unitsLater: '', unitYears: '2', unitName: '', ebitdaMargin: '', patMargin: '', pe: '', notes: '' };

/** Query string for /api/research/sop and /api/research/pdf. */
export function sopQuery(q: string, peers: string | null, i: SopInputs): string {
  const p = new URLSearchParams({ q });
  if (peers) p.set('peers', peers);
  p.set('method', i.method);
  const add = (k: string, v: string) => v.trim() && p.set(k, v.trim());
  if (i.method === 'growth') add('growth', i.growth);
  else {
    add('unitsNow', i.unitsNow);
    add('unitsLater', i.unitsLater);
    add('unitYears', i.unitYears);
    add('unitName', i.unitName);
  }
  add('ebitdaMargin', i.ebitdaMargin);
  add('patMargin', i.patMargin);
  add('pe', i.pe);
  add('notes', i.notes);
  return p.toString();
}
