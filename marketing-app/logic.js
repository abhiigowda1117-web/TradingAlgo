// Pure calculations, shared by the app and the tests.
(function (root) {
  const num = (v) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
  const ratio = (a, b) => (b > 0 ? a / b : null);

  function totals(ads) {
    const t = { budget: 0, spend: 0, impressions: 0, clicks: 0, leads: 0 };
    for (const ad of ads) for (const k of Object.keys(t)) t[k] += num(ad[k]);
    t.ctr = ratio(t.clicks * 100, t.impressions); // percent of views that clicked
    t.cpc = ratio(t.spend, t.clicks);             // cost per click
    t.cpl = ratio(t.spend, t.leads);              // cost per lead
    return t;
  }

  const api = { num, totals };
  if (typeof module !== 'undefined') module.exports = api; else root.Logic = api;
})(this);
