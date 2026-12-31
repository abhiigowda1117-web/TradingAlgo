import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { EMPTY_INPUTS, sopQuery, type Check, type PnlRow, type SopInputs, type SopReport as Sop, type Tone } from '../lib/sopTypes';

const ok = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);
const cr = (v: number | null | undefined) => (ok(v) ? `₹${(v / 1e7).toLocaleString('en-IN', { maximumFractionDigits: Math.abs(v) < 1e11 ? 1 : 0 })} cr` : '—');
const pc = (v: number | null | undefined) => (ok(v) ? `${(v * 100).toFixed(1)}%` : '—');
const rs = (v: number | null | undefined) => (ok(v) ? `₹${v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '—');

const TONE: Record<Tone, { text: string; bg: string; bar: string; tag: string }> = {
  good: { text: 'text-emerald-300', bg: 'bg-emerald-500/15', bar: 'bg-emerald-400', tag: 'Good' },
  ok: { text: 'text-amber-300', bg: 'bg-amber-500/15', bar: 'bg-amber-400', tag: 'OK' },
  bad: { text: 'text-red-300', bg: 'bg-red-500/15', bar: 'bg-red-400', tag: 'Weak' },
  unknown: { text: 'text-slate-300', bg: 'bg-slate-500/15', bar: 'bg-slate-500', tag: 'N/A' },
};

/** One colour per step, the same as in the PDF. */
const STEPS = [
  { id: 'sop-business', n: 1, title: 'Business model', color: 'bg-blue-600', border: 'border-blue-500/40', hint: 'What do they sell, how is it made and sold, who pays?' },
  { id: 'sop-pnl', n: 2, title: 'P&L: growth and margins', color: 'bg-emerald-600', border: 'border-emerald-500/40', hint: 'Growing quarter on quarter and year on year? No growth, no investment.' },
  { id: 'sop-balance', n: 3, title: 'Balance sheet health', color: 'bg-violet-600', border: 'border-violet-500/40', hint: 'Debt, cash, receivables, safety cushion.' },
  { id: 'sop-concall', n: 4, title: 'Concalls: what management plans', color: 'bg-orange-600', border: 'border-orange-500/40', hint: 'Read 3–4 quarters to understand their 3–5 year vision.' },
  { id: 'sop-projection', n: 5, title: 'Projection from guidance', color: 'bg-indigo-600', border: 'border-indigo-500/40', hint: 'Guidance → next 2 years → market cap → share price.' },
] as const;

function Step({ i, children }: { i: number; children: ReactNode }) {
  const s = STEPS[i]!;
  return (
    <section id={s.id} className={`scroll-mt-16 rounded-2xl border ${s.border} bg-ink-850 p-4`}>
      <header className={`-mx-4 -mt-4 mb-4 flex items-center gap-3 rounded-t-2xl ${s.color} px-4 py-3`}>
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white text-sm font-bold text-slate-900">{s.n}</span>
        <div>
          <h3 className="font-semibold text-white">{s.title}</h3>
          <p className="text-xs text-white/80">{s.hint}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

function Checks({ items }: { items: Check[] }) {
  return (
    <ul className="space-y-2">
      {items.map((c) => (
        <li key={c.label} className="flex gap-3 rounded-lg border border-white/5 bg-ink-900 p-3">
          <span className={`w-1 shrink-0 rounded ${TONE[c.tone].bar}`} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-sm font-medium">{c.label}</span>
              <span className={`text-sm font-semibold ${c.tone === 'unknown' ? 'text-slate-200' : TONE[c.tone].text}`}>{c.value}</span>
              <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE[c.tone].bg} ${TONE[c.tone].text}`}>{TONE[c.tone].tag}</span>
            </div>
            {c.explain && <p className="mt-1 text-xs leading-relaxed text-slate-400">{c.explain}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}

const Growth = ({ v }: { v: number | null | undefined }) => (ok(v) ? <span className={v >= 0 ? 'text-up' : 'text-down'}>{v >= 0 ? '▲' : '▼'} {pc(Math.abs(v))}</span> : <span className="text-slate-500">–</span>);

function PnlTable({ rows, quarter, lender }: { rows: PnlRow[]; quarter: boolean; lender: boolean }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead className="text-xs text-slate-400">
          <tr className="border-b border-white/10">
            <th className="py-1.5 text-left">{quarter ? 'Quarter' : 'Year'}</th>
            <th className="text-right">{lender ? 'Income' : 'Revenue'}</th>
            <th className="text-right">{quarter ? 'QoQ' : 'YoY'}</th>
            {quarter && <th className="text-right">YoY</th>}
            {!lender && <th className="text-right">EBITDA</th>}
            {!lender && <th className="text-right">EBITDA margin</th>}
            <th className="text-right">PAT</th>
            <th className="text-right">PAT margin</th>
            <th className="text-right">{quarter ? 'PAT YoY' : 'PAT growth'}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.period} className="border-b border-white/5">
              <td className="py-1.5 font-medium">{p.label}</td>
              <td className="num text-right">{cr(p.revenue)}</td>
              <td className="num text-right"><Growth v={p.revenueGrowth} /></td>
              {quarter && <td className="num text-right"><Growth v={p.revenueYoY} /></td>}
              {!lender && <td className="num text-right">{cr(p.ebitda)}</td>}
              {!lender && <td className="num text-right">{pc(p.ebitdaMargin)}</td>}
              <td className="num text-right">{cr(p.pat)}</td>
              <td className="num text-right">{pc(p.patMargin)}</td>
              <td className="num text-right"><Growth v={quarter ? p.patYoY : p.patGrowth} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="text-slate-300">{label}</span>
      {children}
      {hint && <span className="mt-0.5 block text-[11px] text-slate-500">{hint}</span>}
    </label>
  );
}

/** Floating "Export PDF" button in the bottom-right corner; downloads the report with the current inputs. */
function ExportPdf({ query, symbol }: { query: string; symbol: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/research/pdf?${query}`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? `Download failed (HTTP ${res.status})`);
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? `${symbol}-research.pdf`;
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed bottom-5 right-5 z-40 flex flex-col items-end gap-2">
      {error && <p role="alert" className="max-w-xs rounded-lg bg-red-600 px-3 py-2 text-xs text-white shadow-lg">{error}</p>}
      <button
        type="button"
        onClick={() => void download()}
        disabled={busy}
        className="flex items-center gap-2 rounded-full bg-gradient-to-r from-indigo-500 to-blue-500 px-5 py-3 text-sm font-semibold text-white shadow-xl shadow-indigo-900/40 transition hover:brightness-110 disabled:opacity-70"
      >
        <span aria-hidden>📄</span>
        {busy ? 'Preparing PDF…' : 'Export PDF'}
      </button>
    </div>
  );
}

/**
 * The step-by-step research report (business model → P&L → balance sheet → concalls → projection),
 * with the projection calculator and the floating Export PDF button.
 */
export function SopReport({ q, peers, symbol }: { q: string; peers: string | null; symbol: string }) {
  const [inputs, setInputs] = useState<SopInputs>(EMPTY_INPUTS);
  const [sop, setSop] = useState<Sop | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const query = sopQuery(q, peers, inputs);

  useEffect(() => {
    setInputs(EMPTY_INPUTS);
    setSop(null);
  }, [symbol]);

  useEffect(() => {
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      api<Sop>(`/api/research/sop?${query}`)
        .then((s) => live && (setSop(s), setError(null)))
        .catch((e: Error) => live && setError(e.message))
        .finally(() => live && setLoading(false));
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [query]);

  const set = (k: keyof SopInputs) => (e: { target: { value: string } }) => setInputs((i) => ({ ...i, [k]: e.target.value }));

  if (!sop) return <div className="rounded-2xl border border-white/10 bg-ink-850 p-4 text-sm text-slate-400">{error ? <span className="text-down">{error}</span> : 'Preparing the step-by-step report…'}</div>;

  const g = sop.business.guide;
  const p = sop.projection;
  const growthPlaceholder = p.method.startsWith('Past growth') ? `blank = past ${p.assumptions[0]?.value ?? ''}` : 'e.g. 20';

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-indigo-500/30 bg-gradient-to-br from-indigo-950/60 to-ink-850 p-4">
        <h2 className="text-lg font-semibold">📑 Step-by-step research report</h2>
        <p className="mt-1 text-sm text-slate-400">The same 5 steps for every company, as a mentor would teach. Press <b>Export PDF</b> (bottom-right) to download it in this format.</p>
        <nav className="mt-3 flex flex-wrap gap-2" aria-label="Report steps">
          {STEPS.map((s) => (
            <a key={s.id} href={`#${s.id}`} className={`rounded-full ${s.color} px-3 py-1 text-xs font-semibold text-white hover:brightness-110`}>
              {s.n} {s.title.split(':')[0]}
            </a>
          ))}
        </nav>
        <h3 className="mt-4 text-sm font-semibold text-slate-200">Verdict at a glance</h3>
        <div className="mt-2">
          <Checks items={sop.checklist} />
        </div>
      </div>

      <Step i={0}>
        <p className="text-sm leading-relaxed text-slate-300">{sop.business.description ?? 'Company description Not Available.'}</p>
        <h4 className="mt-4 text-sm font-semibold text-blue-300">How a {g.title.toLowerCase()} business works</h4>
        <p className="text-xs text-slate-500">A general guide for this type of business. Check the investor presentation for this company’s exact mix.</p>
        <dl className="mt-2 grid gap-2 sm:grid-cols-2">
          {[
            ['What do they sell?', g.sells],
            ['How is it made? (raw material)', g.makes],
            ['How is it sold?', g.sold],
            ['Who are the end customers?', g.customers],
            ['Asset-heavy or light?', `${sop.business.assetType.label}. ${sop.business.assetType.basis}`],
            ['How does it make money?', g.earns],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg bg-blue-500/10 p-3">
              <dt className="text-xs font-semibold text-blue-300">{k}</dt>
              <dd className="mt-1 text-sm text-slate-200">{v}</dd>
            </div>
          ))}
        </dl>
        {g.extra?.map((x) => <p key={x} className="mt-2 rounded-lg border border-blue-500/20 p-3 text-sm text-slate-300">{x}</p>)}
        <h4 className="mt-4 text-sm font-semibold text-blue-300">Numbers that matter most for this business</h4>
        <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-slate-300">{g.watch.map((w) => <li key={w}>{w}</li>)}</ul>
      </Step>

      <Step i={1}>
        <div className={`rounded-lg p-3 ${TONE[sop.pnl.growth.tone].bg}`}>
          <p className={`font-semibold ${TONE[sop.pnl.growth.tone].text}`}>{sop.pnl.growth.verdict}</p>
          <ul className="mt-1 list-disc pl-5 text-sm text-slate-300">{sop.pnl.growth.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        </div>
        <h4 className="mt-4 text-sm font-semibold text-emerald-300">Year on year</h4>
        {sop.pnl.annual.length ? <PnlTable rows={sop.pnl.annual} quarter={false} lender={sop.lender} /> : <p className="text-sm text-slate-500">Not Available.</p>}
        <h4 className="mt-4 text-sm font-semibold text-emerald-300">Quarter on quarter</h4>
        {sop.pnl.quarterly.length ? <PnlTable rows={sop.pnl.quarterly.slice(-6)} quarter lender={sop.lender} /> : <p className="text-sm text-slate-500">Quarterly figures Not Available from the free data feed; check the latest results on NSE.</p>}
        <h4 className="mb-2 mt-4 text-sm font-semibold text-emerald-300">Margins: how much of each ₹100 is kept</h4>
        <Checks items={sop.pnl.margins} />
        {sop.lenderHealth && (
          <>
            <h4 className="mb-2 mt-4 text-sm font-semibold text-emerald-300">Bank health: margin, ROA and NPA</h4>
            <Checks items={sop.lenderHealth} />
          </>
        )}
      </Step>

      <Step i={2}>
        <Checks items={sop.balance.checks} />
      </Step>

      <Step i={3}>
        <div className="rounded-lg bg-orange-500/10 p-3">
          <p className="text-sm font-semibold text-orange-300">Questions to answer from the concalls</p>
          <ul className="mt-1 list-disc pl-5 text-sm text-slate-300">{sop.concall.questions.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>
        {sop.concall.items.length ? (
          <ul className="mt-3 space-y-3">
            {sop.concall.items.slice(0, 10).map((d) => (
              <li key={`${d.date}-${d.subject}`} className="rounded-lg border border-white/5 bg-ink-900 p-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="font-medium">{d.date}</span>
                  <span className="rounded-full bg-orange-500/15 px-2 py-0.5 text-[11px] font-semibold capitalize text-orange-300">{d.kind}</span>
                  {d.link && <a href={d.link} target="_blank" rel="noopener noreferrer" className="text-xs text-accent hover:underline">Open filing ↗</a>}
                </div>
                <p className="mt-1 text-xs text-slate-400">{d.subject}</p>
                {d.quotes.length > 0 && (
                  <div className="mt-2 space-y-1.5">
                    <p className="text-[11px] text-slate-500">Copied word for word from the transcript (may include analysts’ questions):</p>
                    {d.quotes.map((x) => <blockquote key={x} className="border-l-2 border-orange-400 pl-3 text-sm italic text-slate-200">“{x}”</blockquote>)}
                  </div>
                )}
                {d.error && <p className="mt-1 text-xs text-amber-300">Could not read automatically ({d.error}); open the filing.</p>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-slate-400">
            {sop.concall.status === 'unavailable' ? `Could not fetch concall filings automatically (${sop.concall.error}). ` : sop.concall.status === 'not_loaded' ? 'Concall filings were not loaded for this report (tick “Fresh data” and search again). ' : 'No concall filings found on NSE in the last year. '}
            {sop.concall.link && <a href={sop.concall.link} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">Open NSE announcements ↗</a>} and search “transcript”.
          </p>
        )}
        {sop.concall.hints.length > 0 && (
          <div className="mt-3 rounded-lg border border-orange-500/30 p-3 text-sm">
            <p className="font-semibold text-orange-300">Possible guidance numbers spotted (check them in the transcript)</p>
            <ul className="mt-1 list-disc pl-5 text-slate-300">{sop.concall.hints.map((h) => <li key={h}>{h}</li>)}</ul>
          </div>
        )}
        <Field label="Your notes from the concalls (printed in the PDF)" hint="E.g. Q1: guided 20% growth · Q2: 25 new centres by FY28 · Q3: margins to improve to 30%">
          <textarea className="input mt-1 min-h-24 w-full" maxLength={3000} value={inputs.notes} onChange={set('notes')} placeholder="Write what management said about the next 3–5 years…" />
        </Field>
      </Step>

      <Step i={4}>
        <p className="text-sm text-slate-400">Enter management’s guidance from the concall. Leave a box empty to use the default shown. Every step of the working is shown so you can check it by hand.</p>
        <div className="mt-3 flex gap-2" role="radiogroup" aria-label="Guidance type">
          {(
            [
              ['growth', 'They gave a growth %'],
              ['capacity', 'They gave units (centres, stores, plants…)'],
            ] as const
          ).map(([m, label]) => (
            <button key={m} type="button" role="radio" aria-checked={inputs.method === m} onClick={() => setInputs((i) => ({ ...i, method: m }))} className={`rounded-full px-3 py-1.5 text-xs font-semibold ${inputs.method === m ? 'bg-indigo-600 text-white' : 'bg-ink-900 text-slate-300 hover:bg-ink-700'}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {inputs.method === 'growth' ? (
            <Field label="Revenue growth per year (%)" hint={p.method.startsWith('Past growth') ? 'Empty: past growth is used' : undefined}>
              <input className="input mt-1 w-full" inputMode="decimal" value={inputs.growth} onChange={set('growth')} placeholder={growthPlaceholder} />
            </Field>
          ) : (
            <>
              <Field label="Units today">
                <input className="input mt-1 w-full" inputMode="numeric" value={inputs.unitsNow} onChange={set('unitsNow')} placeholder="e.g. 50" />
              </Field>
              <Field label="Units planned">
                <input className="input mt-1 w-full" inputMode="numeric" value={inputs.unitsLater} onChange={set('unitsLater')} placeholder="e.g. 75" />
              </Field>
              <Field label="In how many years">
                <input className="input mt-1 w-full" inputMode="numeric" value={inputs.unitYears} onChange={set('unitYears')} placeholder="2" />
              </Field>
              <Field label="Unit name">
                <input className="input mt-1 w-full" value={inputs.unitName} onChange={set('unitName')} placeholder="centres" maxLength={30} />
              </Field>
            </>
          )}
          {!sop.lender && (
            <Field label="EBITDA margin (%)" hint="Empty: same as last year">
              <input className="input mt-1 w-full" inputMode="decimal" value={inputs.ebitdaMargin} onChange={set('ebitdaMargin')} placeholder={p.assumptions.find((a) => a.label === 'EBITDA margin')?.value ?? ''} />
            </Field>
          )}
          <Field label="PAT margin (%)" hint="Empty: same as last year">
            <input className="input mt-1 w-full" inputMode="decimal" value={inputs.patMargin} onChange={set('patMargin')} placeholder={p.assumptions.find((a) => a.label === 'PAT margin')?.value ?? ''} />
          </Field>
          <Field label="P/E to value it at" hint="Empty: today’s P/E">
            <input className="input mt-1 w-full" inputMode="decimal" value={inputs.pe} onChange={set('pe')} placeholder={p.assumptions.find((a) => a.label === 'P/E used for value')?.value ?? ''} />
          </Field>
        </div>
        {error && <p role="alert" className="mt-2 text-sm text-down">{error}</p>}
        <div className={loading ? 'opacity-60 transition' : 'transition'}>
          {!p.ok ? (
            <p className="mt-3 rounded-lg bg-amber-500/10 p-3 text-sm text-amber-200">{p.why}</p>
          ) : (
            <>
              <p className="mt-3 rounded-lg bg-indigo-500/10 p-3 text-sm"><b className="text-indigo-300">{p.method}.</b> <span className="text-slate-300">{p.basis}</span></p>
              <h4 className="mt-4 text-sm font-semibold text-indigo-300">Step by step (from {p.baseLabel} actuals)</h4>
              <div className="overflow-x-auto">
                <table className="mt-1 w-full min-w-[520px] text-sm">
                  <tbody>
                    {p.steps.map((st) => (
                      <tr key={st.label} className="border-b border-white/5">
                        <td className="py-1.5 pr-3 font-medium">{st.label}</td>
                        <td className="py-1.5 pr-3 text-slate-400">{st.working}</td>
                        <td className="num py-1.5 text-right font-semibold">{st.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <h4 className="mt-4 text-sm font-semibold text-indigo-300">Projected numbers</h4>
              <div className="overflow-x-auto">
                <table className="mt-1 w-full min-w-[520px] text-sm">
                  <thead className="text-xs text-slate-400">
                    <tr className="border-b border-white/10">
                      <th className="py-1.5 text-left">Year</th>
                      <th className="text-right">Revenue</th>
                      {!sop.lender && <th className="text-right">EBITDA</th>}
                      <th className="text-right">PAT</th>
                      <th className="text-right">EPS</th>
                      <th className="text-right">Market cap</th>
                      <th className="text-right">Share price</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sop.pnl.annual.at(-1) && (
                      <tr className="border-b border-white/5 text-slate-400">
                        <td className="py-1.5">{sop.pnl.annual.at(-1)!.label} (actual)</td>
                        <td className="num text-right">{cr(sop.pnl.annual.at(-1)!.revenue)}</td>
                        {!sop.lender && <td className="num text-right">{cr(sop.pnl.annual.at(-1)!.ebitda)}</td>}
                        <td className="num text-right">{cr(sop.pnl.annual.at(-1)!.pat)}</td>
                        <td className="num text-right">{rs(sop.pnl.annual.at(-1)!.eps)}</td>
                        <td className="num text-right">{cr(sop.marketCap)}</td>
                        <td className="num text-right">{rs(sop.price)}</td>
                      </tr>
                    )}
                    {p.years.map((y) => (
                      <tr key={y.label} className="border-b border-white/5">
                        <td className="py-1.5 font-medium">{y.label}</td>
                        <td className="num text-right">{cr(y.revenue)}</td>
                        {!sop.lender && <td className="num text-right">{cr(y.ebitda)}</td>}
                        <td className="num text-right">{cr(y.pat)}</td>
                        <td className="num text-right">{rs(y.eps)}</td>
                        <td className="num text-right">{cr(y.marketCap)}</td>
                        <td className="num text-right font-semibold">{rs(y.price)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {ok(p.upside) && (
                <div className={`mt-4 rounded-xl p-4 ${TONE[p.upside >= 0.25 ? 'good' : p.upside >= 0 ? 'ok' : 'bad'].bg}`}>
                  <p className="text-sm text-slate-300">If the guidance comes true, the share price by {p.years.at(-1)!.label} works out to</p>
                  <p className={`mt-1 text-2xl font-bold ${TONE[p.upside >= 0.25 ? 'good' : p.upside >= 0 ? 'ok' : 'bad'].text}`}>
                    {rs(p.years.at(-1)!.price)} <span className="text-base font-semibold">({p.upside >= 0 ? '+' : ''}{pc(p.upside)} vs {rs(sop.price)} today)</span>
                  </p>
                </div>
              )}
              <p className="mt-3 text-xs text-slate-500">{p.note} Try the projection by hand too: you should be able to explain how each number came.</p>
            </>
          )}
        </div>
      </Step>

      <ExportPdf query={query} symbol={sop.symbol} />
    </div>
  );
}
