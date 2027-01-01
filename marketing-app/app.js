const KEY = 'promodesk-v1';
const TABLES = ['clients', 'ads', 'posts', 'leads'];
const blank = () => ({ clients: [], ads: [], posts: [], leads: [] });
const PLATFORMS = ['Instagram', 'Facebook', 'Google', 'YouTube', 'LinkedIn', 'WhatsApp', 'Email'];

const text = (key, label, extra = {}) => ({ key, label, type: 'text', ...extra });
const pick = (key, label, options) => ({ key, label, type: 'select', options });
const number = (key, label) => ({ key, label, type: 'number' });
const client = { key: 'clientId', label: 'Client', type: 'client', required: true };

const PAGES = {
  clients: { title: 'Clients', one: 'client', sub: 'Companies you promote.',
    fields: [text('name', 'Company name', { required: true }), text('industry', 'Industry'), text('contact', 'Contact person'),
      text('phone', 'Phone or email'), number('monthly', 'Monthly budget (₹)'), text('goal', 'Main goal', { wide: true })],
    columns: ['name', 'industry', 'contact', 'monthly', 'goal'] },
  ads: { title: 'Ad campaigns', one: 'ad', sub: 'Plan social media and search ads, then record how they perform.',
    fields: [text('name', 'Campaign name', { required: true }), client, pick('platform', 'Platform', PLATFORMS),
      pick('objective', 'Objective', ['Awareness', 'Website visits', 'Leads', 'Sales']),
      pick('status', 'Status', ['Draft', 'Waiting approval', 'Running', 'Paused', 'Finished']),
      number('budget', 'Budget (₹)'), text('start', 'Start date', { type: 'date' }), text('end', 'End date', { type: 'date' }),
      text('audience', 'Target audience (place, age, interests)', { wide: true }),
      text('headline', 'Ad headline', { wide: true }), text('body', 'Ad text', { type: 'textarea', wide: true }),
      text('cta', 'Button label'), number('spend', 'Amount spent (₹)'), number('impressions', 'Views (impressions)'),
      number('clicks', 'Clicks'), number('leads', 'Leads from this ad')],
    columns: ['name', 'clientId', 'platform', 'status', 'budget', 'spend', 'clicks', 'leads'] },
  posts: { title: 'Content calendar', one: 'post', sub: 'Posts in date order.',
    fields: [text('date', 'Publish date', { type: 'date', required: true }), client, pick('platform', 'Platform', PLATFORMS),
      pick('status', 'Status', ['Idea', 'Draft', 'Approved', 'Posted']), text('caption', 'Caption', { type: 'textarea', wide: true, required: true })],
    columns: ['date', 'clientId', 'platform', 'status', 'caption'], sort: 'date' },
  leads: { title: 'Leads', one: 'lead', sub: 'People who showed interest. Follow up and move them forward.',
    fields: [text('name', 'Name', { required: true }), client, text('phone', 'Phone or email'), pick('source', 'Source', PLATFORMS),
      pick('status', 'Status', ['New', 'Contacted', 'Interested', 'Won', 'Lost']), text('followUp', 'Follow up on', { type: 'date' }),
      text('notes', 'Notes', { type: 'textarea', wide: true })],
    columns: ['name', 'clientId', 'phone', 'source', 'status', 'followUp'] },
};

let db = load();
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const money = (v) => (v == null ? '–' : '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: 2 }));
const count = (v) => v.toLocaleString('en-IN');
const clientName = (id) => db.clients.find((c) => c.id === id)?.name ?? '–';

// Accept only the shape this app writes; ids must be strings.
function clean(data) {
  if (!data || !TABLES.every((t) => Array.isArray(data[t]) && data[t].every((r) => r && typeof r.id === 'string'))) return null;
  return Object.fromEntries(TABLES.map((t) => [t, data[t]]));
}
function load() {
  try { return clean(JSON.parse(localStorage.getItem(KEY))) ?? blank(); } catch { return blank(); }
}
function save() { localStorage.setItem(KEY, JSON.stringify(db)); }

function cell(field, value) {
  if (field.type === 'client') return esc(clientName(value));
  if (field.label.includes('₹')) return money(Logic.num(value));
  if (field.key === 'status') return `<span class="tag">${esc(value)}</span>`;
  const s = String(value ?? '');
  return esc(s.length > 60 ? s.slice(0, 57) + '…' : s) || '–';
}

const stats = (items) => `<div class="stats">${items.map(([k, v]) => `<div class="stat"><span>${k}</span><b>${v}</b></div>`).join('')}</div>`;
const table = (head, rows) => `<div class="panel"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;

function dashboard() {
  const t = Logic.totals(db.ads);
  const today = new Date().toLocaleDateString('en-CA');
  const due = db.leads.filter((l) => l.followUp && l.followUp <= today && !['Won', 'Lost'].includes(l.status));
  const empty = TABLES.every((n) => !db[n].length);
  return `<header><h1>Dashboard</h1>${empty ? '<button class="primary" data-sample>Load sample data</button>' : ''}</header>
    <p class="sub">Your agency at a glance.</p>
    ${stats([['Clients', db.clients.length], ['Running ads', db.ads.filter((a) => a.status === 'Running').length],
      ['Total ad spend', money(t.spend)], ['Leads from ads', count(t.leads)], ['Cost per lead', money(t.cpl)]])}
    <h2>Follow-ups due</h2>
    ${due.length ? table(['Name', 'Client', 'Contact', 'Due'], due.map((l) => `<tr><td>${esc(l.name)}</td><td>${esc(clientName(l.clientId))}</td><td>${esc(l.phone)}</td><td>${esc(l.followUp)}</td></tr>`)) : '<div class="empty">Nothing due.</div>'}`;
}

function reports() {
  const row = (name, ads) => {
    const t = Logic.totals(ads);
    return `<tr><td>${esc(name)}</td><td>${money(t.budget)}</td><td>${money(t.spend)}</td><td>${count(t.impressions)}</td><td>${count(t.clicks)}</td><td>${t.ctr == null ? '–' : t.ctr.toFixed(2) + '%'}</td><td>${money(t.cpc)}</td><td>${count(t.leads)}</td><td>${money(t.cpl)}</td></tr>`;
  };
  const head = ['Name', 'Budget', 'Spent', 'Views', 'Clicks', 'Click rate', 'Cost/click', 'Leads', 'Cost/lead'];
  const section = (title, rows) => `<h2>${title}</h2>${rows.length ? table(head, rows) : '<div class="empty">No ads yet.</div>'}`;
  return `<header><h1>Reports</h1><button data-print>Print or save PDF</button></header>
    <p class="sub">Share these results with your clients.</p>
    ${section('By client', db.clients.map((c) => row(c.name, db.ads.filter((a) => a.clientId === c.id))))}
    ${section('By platform', PLATFORMS.filter((p) => db.ads.some((a) => a.platform === p)).map((p) => row(p, db.ads.filter((a) => a.platform === p))))}`;
}

function listPage(name) {
  const page = PAGES[name];
  const columns = page.columns.map((k) => page.fields.find((f) => f.key === k));
  const rows = [...db[name]];
  if (page.sort) rows.sort((a, b) => String(a[page.sort]).localeCompare(String(b[page.sort])));
  return `<header><h1>${page.title}</h1><button class="primary" data-edit="">New ${page.one}</button></header>
    <p class="sub">${page.sub}</p>
    ${rows.length ? table([...columns.map((f) => f.label), ''], rows.map((r) => `<tr>${columns.map((f) => `<td>${cell(f, r[f.key])}</td>`).join('')}<td><button data-edit="${esc(r.id)}">Open</button></td></tr>`))
      : `<div class="empty">No ${page.one}s yet.</div>`}`;
}

const current = () => (location.hash.slice(1) in PAGES || location.hash === '#reports' ? location.hash.slice(1) : 'dashboard');

function render() {
  const name = current();
  const links = [['dashboard', 'Dashboard'], ...Object.entries(PAGES).map(([k, p]) => [k, p.title]), ['reports', 'Reports']];
  $('#nav').innerHTML = links.map(([k, t]) => `<a href="#${k}" class="${k === name ? 'active' : ''}">${t}</a>`).join('');
  $('#view').innerHTML = name === 'dashboard' ? dashboard() : name === 'reports' ? reports() : listPage(name);
}

function input(field, value) {
  const attrs = `name="${field.key}" ${field.required ? 'required' : ''}`;
  if (field.type === 'select' || field.type === 'client') {
    const options = field.type === 'client' ? db.clients.map((c) => [c.id, c.name]) : field.options.map((o) => [o, o]);
    return `<select ${attrs}>${options.map(([v, t]) => `<option value="${esc(v)}" ${v === value ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
  }
  if (field.type === 'textarea') return `<textarea ${attrs} rows="3">${esc(value)}</textarea>`;
  return `<input ${attrs} type="${field.type}" value="${esc(value)}" ${field.type === 'number' ? 'min="0" step="any"' : ''}>`;
}

function openForm(name, id) {
  const page = PAGES[name];
  if (page.fields.includes(client) && !db.clients.length) { alert('Add a client first.'); location.hash = 'clients'; return; }
  const record = db[name].find((r) => r.id === id) ?? {};
  const dialog = $('#dialog');
  dialog.innerHTML = `<form><h2>${id ? 'Edit' : 'New'} ${page.one}</h2>
    <div class="fields">${page.fields.map((f) => `<label class="${f.wide ? 'wide' : ''}">${f.label}${input(f, record[f.key])}</label>`).join('')}</div>
    ${name === 'ads' ? '<div class="preview" id="preview"></div>' : ''}
    <div class="actions">${id ? '<button type="button" id="delete">Delete</button>' : ''}<button type="button" id="cancel">Cancel</button><button class="primary">Save</button></div></form>`;
  const form = dialog.querySelector('form');
  const preview = () => {
    if (name !== 'ads') return;
    const v = Object.fromEntries(new FormData(form));
    $('#preview').innerHTML = `<small>Preview · ${esc(clientName(v.clientId))} · Sponsored on ${esc(v.platform)}</small><h3>${esc(v.headline || 'Your headline')}</h3><p>${esc(v.body || 'Your ad text')}</p><span class="tag">${esc(v.cta || 'Learn more')}</span>`;
  };
  form.addEventListener('input', preview);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    if (id) Object.assign(record, values); else db[name].push({ id: crypto.randomUUID(), ...values });
    save(); dialog.close(); render();
  });
  $('#cancel').onclick = () => dialog.close();
  if (id) $('#delete').onclick = () => {
    if (name === 'clients' && ['ads', 'posts', 'leads'].some((t) => db[t].some((r) => r.clientId === id))) return alert('This client still has ads, posts or leads. Delete those first.');
    if (!confirm(`Delete this ${page.one}?`)) return;
    db[name] = db[name].filter((r) => r.id !== id);
    save(); dialog.close(); render();
  };
  preview();
  dialog.showModal();
}

function loadSample() {
  const today = new Date().toLocaleDateString('en-CA');
  db = {
    clients: [{ id: 'c1', name: 'Sample Bakery', industry: 'Food', contact: 'Owner', phone: 'owner@example.com', monthly: '15000', goal: 'More weekend orders' }],
    ads: [{ id: 'a1', name: 'Festival cake offer', clientId: 'c1', platform: 'Instagram', objective: 'Leads', status: 'Running', budget: '5000', spend: '2400', impressions: '18000', clicks: '360', leads: '24', audience: 'Within 5 km, age 18-45', headline: 'Fresh festival cakes', body: 'Order today, collect tomorrow.', cta: 'Order now', start: today, end: '' }],
    posts: [{ id: 'p1', clientId: 'c1', date: today, platform: 'Instagram', status: 'Draft', caption: 'Weekend special: chocolate truffle cake.' }],
    leads: [{ id: 'l1', clientId: 'c1', name: 'Sample enquiry', phone: 'lead@example.com', source: 'Instagram', status: 'New', followUp: today, notes: '' }],
  };
  save(); render();
}

$('#view').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if ('edit' in b.dataset) openForm(current(), b.dataset.edit);
  if ('sample' in b.dataset) loadSample();
  if ('print' in b.dataset) print();
});
$('#export').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' }));
  a.download = 'promodesk-backup.json';
  a.click();
  URL.revokeObjectURL(a.href);
};
$('#import').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  let data = null;
  try { data = clean(JSON.parse(await file.text())); } catch { /* reported below */ }
  if (!data) return alert('That file is not a PromoDesk backup.');
  if (confirm('Replace everything in this browser with the backup?')) { db = data; save(); render(); }
};
addEventListener('hashchange', render);
render();
