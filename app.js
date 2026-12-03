'use strict';
/* ===== Categories ===== */
const CATS = {
  personal: [
    ['שכר דירה', '🏠'], ['בית וציוד', '🛋️'], ['חשבונות ומנויים', '📱'], ['ביטוחים', '🛡️'],
    ['סופר ואוכל', '🛒'], ['אוכל בחוץ ובילויים', '☕'], ['תחבורה יומית', '🚌'], ['טיולים וחופשות', '✈️'],
    ['ספורט', '🏀'], ['בריאות', '🩺'], ['טיפוח ופארם', '💈'], ['קניות', '🛍️'], ['מתנות', '🎁'], ['אחר', '•']
  ],
  business: [
    ['תוכנה ומנויים', '💻'], ['ביטוח מקצועי', '🛡️'], ['ציוד', '🏋️'], ['שיווק ואתר', '📣'],
    ['למידה והשתלמויות', '📚'], ['אירועים', '🎤'], ['בעלי מקצוע', '🧾'], ['נסיעות עסקיות', '🚆'], ['אחר', '•']
  ],
  income: [
    ['אימונים 1 על 1', '💪'], ['סדנאות', '👥'], ['תהליך עם חברות', '🏢'], ['משיכה מתיק המסחר', '📈'], ['אחר', '•']
  ]
};
const AREA_LABEL = { personal: 'אישי', business: 'עסקי', income: 'הכנסה' };
const AREA_COLOR = { personal: 'var(--personal)', business: 'var(--business)', income: 'var(--income)' };
const CURS = ['EUR', 'USD', 'ILS'];
const CUR_SYM = { EUR: '€', USD: '$', ILS: '₪' };
const FOOD_CAT = 'סופר ואוכל';
const KU_LIMIT = 25000;
const APP_VERSION = '4';
const MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const catIcon = (area, cat) => (CATS[area] || []).find(c => c[0] === cat)?.[1] || '•';

/* ===== State ===== */
const cfg = window.APP_CONFIG || {};
const sb = window.supabase && cfg.SUPABASE_ANON_KEY && !cfg.SUPABASE_ANON_KEY.startsWith('PASTE')
  ? window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY) : null;
const S = {
  user: null, tx: [], rec: [], acc: [], met: [], exp: [], set: { food_budget: 250, data: {} },
  fx: { USD: null, ILS: null, at: null }, spot: { XAU: null, XAG: null, at: null },
  view: 'home', dash: 'all', month: monthKey(new Date()), txFilter: 'all', q: '', loaded: false
};

/* ===== Helpers ===== */
function monthKey(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }
function todayStr() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
function shiftMonth(mk, n) { const [y, m] = mk.split('-').map(Number); return monthKey(new Date(y, m - 1 + n, 1)); }
function monthName(mk) { const [y, m] = mk.split('-').map(Number); return MONTHS[m - 1] + ' ' + y; }
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function toEUR(a, cur) {
  a = Number(a) || 0;
  if (!cur || cur === 'EUR') return a;
  const r = S.fx[cur];
  return r ? a / r : NaN;
}
function fmt(a, cur = 'EUR', dec = 0) {
  if (!isFinite(a)) return '—';
  return new Intl.NumberFormat('he-IL', { style: 'currency', currency: cur, maximumFractionDigits: dec, minimumFractionDigits: dec }).format(a);
}
function fmtAmt(a, cur) { const d = Math.abs(a % 1) > 0.001 ? 2 : 0; return fmt(a, cur, d); }
function sum(arr, f) { return arr.reduce((s, x) => s + (f(x) || 0), 0); }
function txEUR(t) { return toEUR(t.amount, t.currency); }
function toast(msg) { const el = document.getElementById('toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toast._t); toast._t = setTimeout(() => el.classList.remove('show'), 2400); }
function lsGet(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } }

/* ===== Data ===== */
async function fetchAll(table, order) {
  let out = [], from = 0;
  for (;;) {
    let q = sb.from(table).select('*').range(from, from + 999);
    if (order) q = q.order(order, { ascending: false });
    const { data, error } = await q;
    if (error) throw error;
    out = out.concat(data);
    if (data.length < 1000) break;
    from += 1000;
  }
  return out;
}
async function loadAll() {
  const [tx, rec, acc, met, exp, set] = await Promise.all([
    fetchAll('transactions', 'date'), fetchAll('recurring'), fetchAll('accounts'), fetchAll('metals'), fetchAll('expected'),
    sb.from('settings').select('*').maybeSingle()
  ]);
  S.tx = tx; S.rec = rec; S.acc = acc; S.met = met; S.exp = exp;
  if (set.data) S.set = set.data;
  else { const { data } = await sb.from('settings').insert({}).select().single(); if (data) S.set = data; }
  S.set.data = S.set.data || {};
  S.loaded = true;
}
async function saveSettings(patch) {
  Object.assign(S.set, patch);
  const { error } = await sb.from('settings').update({ food_budget: S.set.food_budget, data: S.set.data }).eq('user_id', S.user.id);
  if (error) toast('שגיאה בשמירה: ' + error.message);
}

/* Recurring: create due entries that don't exist yet */
function occurrences(r, until) {
  const out = [], start = r.start_date;
  const [sy, sm] = start.split('-').map(Number);
  const [uy, um] = until.split('-').map(Number);
  const pad = n => String(n).padStart(2, '0');
  if (r.freq === 'monthly') {
    for (let y = sy, m = sm; y < uy || (y === uy && m <= um); m === 12 ? (y++, m = 1) : m++) {
      const d = `${y}-${pad(m)}-${pad(r.day)}`;
      if (d >= start && d <= until) out.push(d);
    }
  } else {
    for (let y = sy; y <= uy; y++) {
      const d = `${y}-${pad(r.month || 1)}-${pad(r.day)}`;
      if (d >= start && d <= until) out.push(d);
    }
  }
  return out;
}
async function runRecurring() {
  const today = todayStr();
  const have = new Set(S.tx.filter(t => t.recurring_id).map(t => t.recurring_id + '|' + t.date));
  const rows = [];
  for (const r of S.rec.filter(r => r.active)) {
    for (const d of occurrences(r, today)) {
      if (!have.has(r.id + '|' + d)) rows.push({ date: d, area: r.area, category: r.category, description: r.description, amount: r.amount, currency: r.currency, recurring_id: r.id, source: 'recurring' });
    }
  }
  let added = 0;
  for (const row of rows) {
    const { data, error } = await sb.from('transactions').insert(row).select().single();
    if (!error && data) { S.tx.push(data); added++; }
  }
  if (added) { sortTx(); toast(`נוספו ${added} תשלומים קבועים`); }
}
function sortTx() { S.tx.sort((a, b) => b.date.localeCompare(a.date) || (b.created_at || '').localeCompare(a.created_at || '')); }

/* Rates & spot prices (cached 6h, manual override in settings) */
async function loadRates(force) {
  const c = lsGet('rates');
  if (c) { S.fx = c.fx; S.spot = c.spot; }
  const stale = !c || Date.now() - c.t > 6 * 3600e3;
  if (stale || force) {
    try {
      const r = await fetch('https://api.frankfurter.app/latest?from=EUR&to=USD,ILS').then(r => r.json());
      if (r.rates) S.fx = { USD: r.rates.USD, ILS: r.rates.ILS, at: r.date };
    } catch { }
    try {
      const [g, s] = await Promise.all(['XAU', 'XAG'].map(m => fetch('https://api.gold-api.com/price/' + m).then(r => r.json())));
      if (g.price && s.price) S.spot = { XAU: g.price, XAG: s.price, at: new Date().toISOString().slice(0, 10) };
    } catch { }
    lsSet('rates', { fx: S.fx, spot: S.spot, t: Date.now() });
  }
  const o = S.set.data?.override || {};
  if (o.USD) S.fx.USD = +o.USD;
  if (o.ILS) S.fx.ILS = +o.ILS;
  if (o.XAU) S.spot.XAU = +o.XAU;
  if (o.XAG) S.spot.XAG = +o.XAG;
}

/* ===== Calculations ===== */
const inMonth = (t, mk) => t.date.slice(0, 7) === mk;
const inYear = (t, y) => t.date.slice(0, 4) === String(y);
function metalValueEUR(m) {
  const usd = (m.metal === 'gold' ? S.spot.XAU : S.spot.XAG) * m.count * m.oz_each;
  return toEUR(usd, 'USD');
}
function netWorth() {
  const accounts = sum(S.acc, a => toEUR(a.balance, a.currency));
  const metals = sum(S.met, metalValueEUR);
  const bank = sum(S.acc.filter(a => a.kind !== 'trading'), a => toEUR(a.balance, a.currency));
  const trading = sum(S.acc.filter(a => a.kind === 'trading'), a => toEUR(a.balance, a.currency));
  return { total: accounts + metals, bank, trading, metals };
}
function expectedTotal() { return sum(S.exp.filter(e => !e.received), e => toEUR(e.amount, e.currency)); }
function byCategory(list) {
  const m = {};
  for (const t of list) m[t.category] = (m[t.category] || 0) + txEUR(t);
  return Object.entries(m).sort((a, b) => b[1] - a[1]);
}
function monthlyRecurringEUR(area) {
  return sum(S.rec.filter(r => r.active && r.area === area), r => toEUR(r.amount, r.currency) / (r.freq === 'yearly' ? 12 : 1));
}

/* ===== Render: shell ===== */
const app = document.getElementById('app');
function render() {
  if (!sb) return renderNoConfig();
  if (!S.user) return renderAuth();
  app.dataset.screen = '';
  if (!S.loaded) { app.innerHTML = '<div class="page"><div class="empty">טוען…</div></div>'; return; }
  const views = { home: renderHome, tx: renderTx, rec: renderRec, settings: renderSettings };
  app.innerHTML = `<div class="page">${views[S.view]()}</div>
    <button class="fab" data-act="add" aria-label="הוספה">+</button>
    <nav class="nav">
      ${[['home', '📊', 'בית'], ['tx', '📋', 'תנועות'], ['rec', '🔁', 'קבועות'], ['settings', '⚙️', 'הגדרות']]
        .map(([v, e, l]) => `<button class="${S.view === v ? 'on' : ''}" data-view="${v}"><span class="e">${e}</span>${l}</button>`).join('')}
    </nav>`;
}
function renderNoConfig() {
  app.innerHTML = `<div class="auth"><h1>חסר מפתח Supabase</h1><p class="muted">צריך להכניס את ה-anon key בקובץ config.js.</p></div>`;
}
function renderAuth() {
  const mode = S.authMode || 'login';
  // don't rebuild the form while the user may be typing in it
  if (app.dataset.screen === 'auth-' + mode && document.getElementById('authForm')) return;
  app.dataset.screen = 'auth-' + mode;
  app.innerHTML = `<div class="auth">
    <div style="text-align:center;margin-bottom:20px"><img src="icon.svg" width="64" height="64" alt=""><h1>הכסף שלי</h1><div class="small muted">גרסה ${APP_VERSION}</div></div>
    <form id="authForm" class="card">
      <div class="field"><label>אימייל</label><input class="input ltr" type="email" name="email" required autocomplete="email"></div>
      <div class="field"><label>סיסמה</label><input class="input ltr" type="password" name="password" required minlength="6" autocomplete="${mode === 'login' ? 'current-password' : 'new-password'}"></div>
      <button class="btn" type="submit">${mode === 'login' ? 'כניסה' : 'יצירת חשבון'}</button>
    </form>
    <button class="btn ghost" data-act="authmode">${mode === 'login' ? 'פעם ראשונה? יצירת חשבון' : 'יש לי חשבון, כניסה'}</button>
  </div>`;
}

/* ===== Home / dashboards ===== */
function renderHome() {
  const tabs = [['all', 'הכל'], ['personal', 'אישי'], ['business', 'עסקי'], ['invest', 'השקעות']];
  const body = { all: dashAll, personal: dashPersonal, business: dashBusiness, invest: dashInvest }[S.dash]();
  return `<div class="seg">${tabs.map(([k, l]) => `<button class="${S.dash === k ? 'on' : ''}" data-dash="${k}">${l}</button>`).join('')}</div>${body}`;
}
function monthBar() {
  return `<div class="monthbar"><button data-month="-1" aria-label="חודש קודם">›</button><span>${monthName(S.month)}</span><button data-month="1" aria-label="חודש הבא">‹</button></div>`;
}
function kuCard() {
  const y = Number(S.month.slice(0, 4));
  const cur = sum(S.tx.filter(t => t.area === 'income' && inYear(t, y)), txEUR);
  const prev = sum(S.tx.filter(t => t.area === 'income' && inYear(t, y - 1)), txEUR);
  const pct = Math.min(100, cur / KU_LIMIT * 100);
  let note = '';
  if (prev > KU_LIMIT) note = `<div class="note warn" style="margin-top:10px">הכנסות ${y - 1} עברו €25,000. כנראה שכבר לא Kleinunternehmer ב-${y}. כדאי לדבר עם Steuerberater.</div>`;
  else if (cur > KU_LIMIT) note = `<div class="note warn" style="margin-top:10px">עברת €25,000 ב-${y}. מ-${y + 1} כנראה תצטרך לגבות מע"מ (USt).</div>`;
  else if (pct >= 80) note = `<div class="note warn" style="margin-top:10px">אתה קרוב לתקרה. נשארו ${fmt(KU_LIMIT - cur)} לשנה הזו.</div>`;
  return `<div class="card"><div class="row"><span class="label">הכנסות העסק ${y} מול תקרת Kleinunternehmer</span></div>
    <div class="row" style="margin-top:6px"><b>${fmt(cur)}</b><span class="muted small">מתוך €25,000</span></div>
    <div class="bar"><i style="width:${pct}%;background:${pct >= 80 ? 'var(--warn)' : 'var(--income)'}"></i></div>${note}</div>`;
}
function foodCard() {
  const spent = sum(S.tx.filter(t => t.area === 'personal' && t.category === FOOD_CAT && inMonth(t, S.month)), txEUR);
  const b = Number(S.set.food_budget) || 0;
  if (!b) return '';
  const pct = Math.min(100, spent / b * 100);
  return `<div class="card"><div class="row"><span class="label">תקציב סופר ואוכל</span><span class="small ${spent > b ? 'neg' : 'muted'}">${fmt(spent)} / ${fmt(b)}</span></div>
    <div class="bar"><i style="width:${pct}%;background:${spent > b ? 'var(--neg)' : pct > 85 ? 'var(--warn)' : 'var(--accent)'}"></i></div></div>`;
}
function dashAll() {
  const nw = netWorth();
  const mtx = S.tx.filter(t => inMonth(t, S.month));
  const inc = sum(mtx.filter(t => t.area === 'income'), txEUR);
  const per = sum(mtx.filter(t => t.area === 'personal'), txEUR);
  const bus = sum(mtx.filter(t => t.area === 'business'), txEUR);
  const bal = inc - per - bus;
  const ex = expectedTotal();
  return `<div class="card"><div class="label">שווי נקי</div><div class="big">${fmt(nw.total)}</div>
      <div class="grid3 small" style="margin-top:10px">
        <div><div class="muted">בנק</div><b>${fmt(nw.bank)}</b></div>
        <div><div class="muted">מסחר</div><b>${fmt(nw.trading)}</b></div>
        <div><div class="muted">מתכות</div><b>${fmt(nw.metals)}</b></div>
      </div></div>
    ${monthBar()}
    <div class="grid3">
      <div class="card stat"><div class="label">הכנסות</div><div class="v pos">${fmt(inc)}</div></div>
      <div class="card stat"><div class="label">הוצאות</div><div class="v">${fmt(per + bus)}</div></div>
      <div class="card stat"><div class="label">מאזן</div><div class="v ${bal >= 0 ? 'pos' : 'neg'}">${fmt(bal)}</div></div>
    </div>
    <div class="card small"><div class="row"><span><span class="dot" style="background:var(--personal)"></span>אישי</span><b>${fmt(per)}</b></div>
      <div class="row" style="margin-top:6px"><span><span class="dot" style="background:var(--business)"></span>עסקי</span><b>${fmt(bus)}</b></div></div>
    ${foodCard()}
    ${kuCard()}
    ${ex ? `<div class="card"><div class="row"><span class="label">צפוי להתקבל (לא כלול בשווי)</span><b>${fmt(ex)}</b></div></div>` : ''}
    <h2>תנועות אחרונות</h2><div class="card list">${txItems(mtx.slice(0, 6)) || '<div class="empty">אין תנועות החודש</div>'}</div>`;
}
function catBreakdown(list, color) {
  const rows = byCategory(list);
  if (!rows.length) return '<div class="empty">אין נתונים</div>';
  const max = rows[0][1];
  const area = list[0]?.area;
  return rows.map(([c, v]) => `<div class="catrow"><div class="row"><span>${catIcon(area, c)} ${esc(c)}</span><b>${fmt(v)}</b></div>
    <div class="bar"><i style="width:${v / max * 100}%;background:${color}"></i></div></div>`).join('');
}
function trend(area, n = 6) {
  const months = Array.from({ length: n }, (_, i) => shiftMonth(S.month, i - n + 1));
  const vals = months.map(mk => sum(S.tx.filter(t => t.area === area && inMonth(t, mk)), txEUR));
  const max = Math.max(...vals, 1);
  return { months, vals, html: `<div class="cols">${months.map((mk, i) => `<div><span>${vals[i] ? Math.round(vals[i]) : ''}</span><b class="${mk === S.month ? 'cur' : ''}" style="height:${vals[i] / max * 80}%"></b><span>${MONTHS[Number(mk.slice(5)) - 1].slice(0, 3)}</span></div>`).join('')}</div>` };
}
function dashPersonal() {
  const mtx = S.tx.filter(t => t.area === 'personal' && inMonth(t, S.month));
  const total = sum(mtx, txEUR);
  const tr = trend('personal', 7);
  const prev = tr.vals.slice(0, 6).filter(v => v > 0);
  const avg = prev.length ? sum(prev, v => v) / prev.length : 0;
  return `${monthBar()}
    <div class="grid2">
      <div class="card stat"><div class="label">הוצאות החודש</div><div class="v">${fmt(total)}</div></div>
      <div class="card stat"><div class="label">ממוצע 6 חודשים</div><div class="v">${fmt(avg)}</div></div>
    </div>
    ${foodCard()}
    <div class="card"><div class="label">7 חודשים אחרונים</div>${tr.html}</div>
    <div class="card"><div class="row"><span class="label">קבועות בחודש</span><b>${fmt(monthlyRecurringEUR('personal'))}</b></div></div>
    <h2>לפי קטגוריה</h2><div class="card">${catBreakdown(mtx, 'var(--personal)')}</div>`;
}
function dashBusiness() {
  const y = Number(S.month.slice(0, 4));
  const yInc = S.tx.filter(t => t.area === 'income' && inYear(t, y));
  const yExp = S.tx.filter(t => t.area === 'business' && inYear(t, y));
  const mInc = yInc.filter(t => inMonth(t, S.month)), mExp = yExp.filter(t => inMonth(t, S.month));
  const i = sum(mInc, txEUR), e = sum(mExp, txEUR), yi = sum(yInc, txEUR), ye = sum(yExp, txEUR);
  return `${monthBar()}
    <div class="grid3">
      <div class="card stat"><div class="label">הכנסות</div><div class="v pos">${fmt(i)}</div></div>
      <div class="card stat"><div class="label">הוצאות</div><div class="v">${fmt(e)}</div></div>
      <div class="card stat"><div class="label">רווח</div><div class="v ${i - e >= 0 ? 'pos' : 'neg'}">${fmt(i - e)}</div></div>
    </div>
    <div class="card"><div class="label">מתחילת ${y}</div>
      <div class="grid3 small" style="margin-top:8px"><div><div class="muted">הכנסות</div><b class="pos">${fmt(yi)}</b></div>
      <div><div class="muted">הוצאות</div><b>${fmt(ye)}</b></div><div><div class="muted">רווח</div><b>${fmt(yi - ye)}</b></div></div></div>
    ${kuCard()}
    <div class="card"><div class="row"><span class="label">מנויים קבועים (ממוצע לחודש)</span><b>${fmt(monthlyRecurringEUR('business'))}</b></div></div>
    <h2>הכנסות לפי סוג (${MONTHS[Number(S.month.slice(5)) - 1]})</h2><div class="card">${catBreakdown(mInc, 'var(--income)')}</div>
    <h2>הוצאות לפי קטגוריה (${MONTHS[Number(S.month.slice(5)) - 1]})</h2><div class="card">${catBreakdown(mExp, 'var(--business)')}</div>`;
}
function dashInvest() {
  const nw = netWorth();
  const ex = S.exp;
  const spotOk = S.spot.XAU && S.spot.XAG;
  return `<div class="card"><div class="label">סה"כ נכסים</div><div class="big">${fmt(nw.total)}</div>
      <div class="small muted" style="margin-top:4px">שערים: $1 = ${S.fx.USD ? fmt(1 / S.fx.USD, 'EUR', 3) : '—'} · ₪1 = ${S.fx.ILS ? fmt(1 / S.fx.ILS, 'EUR', 3) : '—'}${S.fx.at ? ' · ' + S.fx.at : ''}</div></div>
    <h2>חשבונות <span class="small">(לחיצה לעדכון יתרה)</span></h2>
    <div class="card list">${S.acc.map(a => `<div class="item" data-edit-acc="${a.id}"><div class="ico">${a.kind === 'trading' ? '📈' : '🏦'}</div>
      <div class="main"><div class="t">${esc(a.name)}</div><div class="s">${a.updated_at ? 'עודכן ' + new Date(a.updated_at).toLocaleDateString('he-IL') : ''}</div></div>
      <div style="text-align:left"><div class="amt">${fmtAmt(+a.balance, a.currency)}</div>${a.currency !== 'EUR' ? `<div class="s ltr">${fmt(toEUR(a.balance, a.currency))}</div>` : ''}</div></div>`).join('') || '<div class="empty">אין חשבונות</div>'}
      <div style="padding-top:10px"><button class="btn ghost sm" data-act="add-acc">+ חשבון</button></div></div>
    <h2>מתכות</h2>
    <div class="card list">${S.met.map(m => `<div class="item" data-edit-met="${m.id}"><div class="ico">${m.metal === 'gold' ? '🥇' : '🥈'}</div>
      <div class="main"><div class="t">${esc(m.name || (m.metal === 'gold' ? 'זהב' : 'כסף'))}</div><div class="s">${m.count} × ${m.oz_each} oz</div></div>
      <div class="amt">${fmt(metalValueEUR(m))}</div></div>`).join('') || '<div class="empty">אין מתכות</div>'}
      <div class="small muted" style="padding-top:8px">${spotOk ? `ספוט: זהב ${fmt(S.spot.XAU, 'USD')} · כסף ${fmt(S.spot.XAG, 'USD', 2)} לאונקיה${S.spot.at ? ' · ' + S.spot.at : ''}` : 'אין מחיר ספוט. אפשר להזין ידנית בהגדרות.'}</div>
      <div style="padding-top:10px"><button class="btn ghost sm" data-act="add-met">+ מתכת</button></div></div>
    <h2>צפוי להתקבל</h2>
    <div class="card list">${ex.map(e => `<div class="item" data-edit-exp="${e.id}"><div class="ico">${e.received ? '✅' : '⏳'}</div>
      <div class="main"><div class="t">${esc(e.name)}</div><div class="s">${e.expected_date ? new Date(e.expected_date).toLocaleDateString('he-IL') : 'ללא תאריך'}${e.received ? ' · התקבל' : ''}</div></div>
      <div style="text-align:left"><div class="amt">${fmtAmt(+e.amount, e.currency)}</div>${e.currency !== 'EUR' ? `<div class="s ltr">${fmt(toEUR(e.amount, e.currency))}</div>` : ''}</div></div>`).join('') || '<div class="empty">אין</div>'}
      <div class="row" style="padding-top:10px"><button class="btn ghost sm" data-act="add-exp">+ צפוי</button><span class="small muted">סה"כ: <b>${fmt(expectedTotal())}</b></span></div></div>`;
}

/* ===== Transactions ===== */
function txItems(list) {
  return list.map(t => `<div class="item" data-edit-tx="${t.id}"><div class="ico">${catIcon(t.area, t.category)}</div>
    <div class="main"><div class="t">${esc(t.description || t.category)}</div>
    <div class="s"><span class="dot" style="background:${AREA_COLOR[t.area]}"></span>${esc(t.category)} · ${new Date(t.date).toLocaleDateString('he-IL', { day: 'numeric', month: 'numeric' })}${t.recurring_id ? ' · 🔁' : ''}</div></div>
    <div class="amt ${t.area === 'income' ? 'pos' : ''}">${t.area === 'income' ? '+' : '−'}${fmtAmt(+t.amount, t.currency)}</div></div>`).join('');
}
function renderTx() {
  const q = S.q.trim().toLowerCase();
  let list = S.tx;
  if (S.txFilter !== 'all') list = list.filter(t => t.area === S.txFilter);
  if (q) list = list.filter(t => (t.description + ' ' + t.category).toLowerCase().includes(q));
  const groups = {};
  for (const t of list.slice(0, 600)) (groups[t.date.slice(0, 7)] ||= []).push(t);
  const filters = [['all', 'הכל'], ['personal', 'אישי'], ['business', 'עסקי'], ['income', 'הכנסות']];
  return `<h1>תנועות</h1>
    <input class="input search" type="search" placeholder="חיפוש…" value="${esc(S.q)}" id="txSearch">
    <div class="chips" style="margin-bottom:8px">${filters.map(([k, l]) => `<button class="chip ${S.txFilter === k ? 'on' : ''}" data-txf="${k}">${l}</button>`).join('')}</div>
    <div id="txList">${txListHtml()}</div>`;
}
function txListHtml() {
  const q = S.q.trim().toLowerCase();
  let list = S.tx;
  if (S.txFilter !== 'all') list = list.filter(t => t.area === S.txFilter);
  if (q) list = list.filter(t => (t.description + ' ' + t.category).toLowerCase().includes(q));
  const groups = {};
  for (const t of list.slice(0, 600)) (groups[t.date.slice(0, 7)] ||= []).push(t);
  return `    ${Object.entries(groups).map(([mk, ts]) => {
      const out = sum(ts.filter(t => t.area !== 'income'), txEUR), inc = sum(ts.filter(t => t.area === 'income'), txEUR);
      return `<h2 class="row"><span>${monthName(mk)}</span><span class="small">${inc ? `<span class="pos">+${fmt(inc)}</span> · ` : ''}−${fmt(out)}</span></h2><div class="card list">${txItems(ts)}</div>`;
    }).join('') || '<div class="empty">אין תנועות</div>'}
    ${list.length > 600 ? '<div class="empty small">מוצגות 600 התנועות האחרונות. השתמש בחיפוש.</div>' : ''}`;
}

/* ===== Recurring ===== */
function renderRec() {
  const sec = (area, title) => {
    const list = S.rec.filter(r => r.area === area);
    if (!list.length) return '';
    return `<h2 class="row"><span>${title}</span><span class="small">${fmt(monthlyRecurringEUR(area))} לחודש</span></h2>
      <div class="card list">${list.map(r => `<div class="item" data-edit-rec="${r.id}" style="${r.active ? '' : 'opacity:.5'}"><div class="ico">${catIcon(r.area, r.category)}</div>
        <div class="main"><div class="t">${esc(r.description)}</div><div class="s">${r.freq === 'monthly' ? `כל חודש ב-${r.day}` : `כל שנה ב-${r.day}/${r.month}`}${r.active ? '' : ' · מושהה'}</div></div>
        <div class="amt">${fmtAmt(+r.amount, r.currency)}</div></div>`).join('')}</div>`;
  };
  return `<h1>תשלומים קבועים</h1><p class="muted small">נרשמים אוטומטית ביום שנקבע, כשאתה פותח את האפליקציה.</p>
    ${sec('personal', 'אישי')}${sec('business', 'עסקי')}${sec('income', 'הכנסות קבועות')}
    ${S.rec.length ? '' : '<div class="empty">אין תשלומים קבועים</div>'}
    <button class="btn ghost" data-act="add-rec" style="margin-top:8px">+ תשלום קבוע</button>`;
}

/* ===== Settings ===== */
function renderSettings() {
  const o = S.set.data?.override || {};
  return `<h1>הגדרות</h1>
    <div class="card"><div class="field"><label>תקציב חודשי לסופר ואוכל (€)</label><input class="input ltr" type="number" inputmode="decimal" id="foodBudget" value="${S.set.food_budget ?? ''}"></div>
      <button class="btn sm" data-act="save-budget">שמירה</button></div>
    <h2>שערים ומחירי ספוט</h2>
    <div class="card small">
      <div class="row"><span>1 € =</span><span class="ltr">${S.fx.USD ? S.fx.USD.toFixed(4) + ' $' : '—'} · ${S.fx.ILS ? S.fx.ILS.toFixed(4) + ' ₪' : '—'}</span></div>
      <div class="row" style="margin-top:4px"><span>זהב / כסף (אונקיה)</span><span class="ltr">${S.spot.XAU ? '$' + Math.round(S.spot.XAU) : '—'} / ${S.spot.XAG ? '$' + S.spot.XAG.toFixed(2) : '—'}</span></div>
      <button class="btn ghost sm" data-act="refresh-rates" style="margin-top:10px">רענון עכשיו</button>
      <p class="muted">מתעדכן אוטומטית כל 6 שעות. אם משהו לא נטען, אפשר לקבוע ידנית (ריק = אוטומטי):</p>
      <div class="grid2">
        <div class="field"><label>$ לאירו</label><input class="input ltr" id="ovUSD" inputmode="decimal" value="${o.USD || ''}"></div>
        <div class="field"><label>₪ לאירו</label><input class="input ltr" id="ovILS" inputmode="decimal" value="${o.ILS || ''}"></div>
        <div class="field"><label>זהב $/oz</label><input class="input ltr" id="ovXAU" inputmode="decimal" value="${o.XAU || ''}"></div>
        <div class="field"><label>כסף $/oz</label><input class="input ltr" id="ovXAG" inputmode="decimal" value="${o.XAG || ''}"></div>
      </div>
      <button class="btn sm" data-act="save-override">שמירה</button>
    </div>
    <h2>ייבוא וגיבוי</h2>
    <div class="card">
      <div class="field"><label>ייבוא קובץ Monefy (CSV), מ-2024 והלאה</label><input type="file" accept=".csv,text/csv" id="monefyFile"></div>
      <div class="field"><label>ייבוא קובץ גיבוי / נתוני פתיחה (JSON)</label><input type="file" accept=".json,application/json" id="jsonFile"></div>
      <div class="grid2"><button class="btn ghost sm" data-act="export-json">גיבוי (JSON)</button><button class="btn ghost sm" data-act="export-csv">ייצוא תנועות (CSV)</button></div>
    </div>
    <div class="card small muted">גרסה ${APP_VERSION} · מחובר כ-<span class="ltr">${esc(S.user.email)}</span> · ${S.tx.length} תנועות</div>
    <button class="btn danger" data-act="logout">התנתקות</button>`;
}

/* ===== Sheets (forms) ===== */
const sheetRoot = document.getElementById('sheet-root');
function openSheet(html, onMount) {
  sheetRoot.innerHTML = `<div class="backdrop" data-close="1"><div class="sheet"><div class="grab"></div>${html}</div></div>`;
  onMount && onMount(sheetRoot.querySelector('.sheet'));
}
function closeSheet() { sheetRoot.innerHTML = ''; }

function txSheet(t) {
  const st = t ? { ...t, amount: String(t.amount) } : { area: S.lastArea || 'personal', category: '', currency: 'EUR', date: todayStr(), description: '', amount: '' };
  const catButtons = () => CATS[st.area].map(([c, e]) => `<button type="button" class="catbtn ${st.category === c ? 'on' : ''}" data-cat="${esc(c)}"><span class="e">${e}</span>${esc(c)}</button>`).join('');
  const draw = () => {
    openSheet(`<h3>${t ? 'עריכת תנועה' : 'תנועה חדשה'}</h3>
      <div class="seg">${[['personal', 'אישי'], ['business', 'עסקי'], ['income', 'הכנסה']].map(([k, l]) => `<button type="button" class="${st.area === k ? 'on' : ''}" data-area="${k}">${l}</button>`).join('')}</div>
      <div class="card" style="padding:10px">
        <input class="amount-input" id="fAmount" inputmode="decimal" placeholder="0" value="${esc(st.amount)}">
        <div class="chips" style="justify-content:center">${CURS.map(c => `<button type="button" class="chip ${st.currency === c ? 'on' : ''}" data-cur="${c}">${CUR_SYM[c]} ${c}</button>`).join('')}</div>
      </div>
      <div class="catgrid" style="margin-bottom:14px">${catButtons()}</div>
      <div class="field"><label>תיאור</label><input class="input" id="fDesc" placeholder="על מה?" value="${esc(st.description)}"></div>
      <div class="field"><label>תאריך</label><input class="input" type="date" id="fDate" value="${st.date}"></div>
      <button class="btn" data-act="save-tx">שמירה</button>
      ${t ? '<button class="btn danger" data-act="del-tx" style="margin-top:8px">מחיקה</button>' : ''}`, sheet => {
      const keep = () => { st.amount = sheet.querySelector('#fAmount').value; st.description = sheet.querySelector('#fDesc').value; st.date = sheet.querySelector('#fDate').value; };
      sheet.onclick = async e => {
        const b = e.target.closest('button'); if (!b) return;
        // update in place (no re-render, no programmatic focus: iOS home-screen apps lose the keyboard otherwise)
        if (b.dataset.area) {
          if (st.area !== b.dataset.area) { st.area = b.dataset.area; st.category = ''; }
          sheet.querySelectorAll('[data-area]').forEach(x => x.classList.toggle('on', x.dataset.area === st.area));
          sheet.querySelector('.catgrid').innerHTML = catButtons();
        }
        else if (b.dataset.cur) { st.currency = b.dataset.cur; sheet.querySelectorAll('[data-cur]').forEach(x => x.classList.toggle('on', x.dataset.cur === st.currency)); }
        else if (b.dataset.cat) { st.category = b.dataset.cat; sheet.querySelectorAll('[data-cat]').forEach(x => x.classList.toggle('on', x.dataset.cat === st.category)); }
        else if (b.dataset.act === 'save-tx') {
          keep();
          const amount = parseFloat(String(st.amount).replace(',', '.'));
          if (!(amount > 0)) return toast('חסר סכום');
          if (!st.category) return toast('בחר קטגוריה');
          if (!st.description.trim()) return toast('חסר תיאור');
          const row = { date: st.date, area: st.area, category: st.category, description: st.description.trim(), amount, currency: st.currency };
          b.disabled = true;
          const res = t ? await sb.from('transactions').update(row).eq('id', t.id).select().single() : await sb.from('transactions').insert(row).select().single();
          if (res.error) { b.disabled = false; return toast('שגיאה: ' + res.error.message); }
          if (t) Object.assign(t, res.data); else S.tx.push(res.data);
          S.lastArea = st.area; sortTx(); closeSheet(); render(); toast('נשמר');
        } else if (b.dataset.act === 'del-tx') {
          if (!confirm('למחוק את התנועה?')) return;
          const { error } = await sb.from('transactions').delete().eq('id', t.id);
          if (error) return toast('שגיאה: ' + error.message);
          S.tx = S.tx.filter(x => x.id !== t.id); closeSheet(); render(); toast('נמחק');
        }
      };
    });
  };
  draw();
}

function recSheet(r) {
  const st = r ? { ...r } : { area: 'personal', category: '', description: '', amount: '', currency: 'EUR', freq: 'monthly', day: 1, month: 1, active: true, start_date: todayStr().slice(0, 8) + '01' };
  const draw = () => {
    openSheet(`<h3>${r ? 'עריכת תשלום קבוע' : 'תשלום קבוע חדש'}</h3>
      <div class="seg">${[['personal', 'אישי'], ['business', 'עסקי'], ['income', 'הכנסה']].map(([k, l]) => `<button type="button" class="${st.area === k ? 'on' : ''}" data-area="${k}">${l}</button>`).join('')}</div>
      <div class="field"><label>תיאור</label><input class="input" id="rDesc" value="${esc(st.description)}"></div>
      <div class="grid2"><div class="field"><label>סכום</label><input class="input ltr" id="rAmount" inputmode="decimal" value="${esc(st.amount)}"></div>
        <div class="field"><label>מטבע</label><select class="input" id="rCur">${CURS.map(c => `<option ${st.currency === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div></div>
      <div class="field"><label>קטגוריה</label><select class="input" id="rCat"><option value="">בחר…</option>${CATS[st.area].map(([c]) => `<option ${st.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div>
      <div class="seg">${[['monthly', 'חודשי'], ['yearly', 'שנתי']].map(([k, l]) => `<button type="button" class="${st.freq === k ? 'on' : ''}" data-freq="${k}">${l}</button>`).join('')}</div>
      <div class="grid2"><div class="field"><label>יום בחודש (1–28)</label><input class="input ltr" id="rDay" type="number" min="1" max="28" value="${st.day}"></div>
        ${st.freq === 'yearly' ? `<div class="field"><label>חודש</label><select class="input" id="rMonth">${MONTHS.map((m, i) => `<option value="${i + 1}" ${Number(st.month) === i + 1 ? 'selected' : ''}>${m}</option>`).join('')}</select></div>` : '<div></div>'}</div>
      <div class="field"><label>החל מתאריך</label><input class="input" type="date" id="rStart" value="${st.start_date}"></div>
      <div class="row field"><span>פעיל</span><button type="button" class="toggle ${st.active ? 'on' : ''}" data-toggle="1" aria-label="פעיל"></button></div>
      <button class="btn" data-act="save-rec">שמירה</button>
      ${r ? '<button class="btn danger" data-act="del-rec" style="margin-top:8px">מחיקה</button>' : ''}`, sheet => {
      const keep = () => {
        st.description = sheet.querySelector('#rDesc').value; st.amount = sheet.querySelector('#rAmount').value; st.currency = sheet.querySelector('#rCur').value;
        st.category = sheet.querySelector('#rCat').value; st.day = sheet.querySelector('#rDay').value; st.start_date = sheet.querySelector('#rStart').value;
        const m = sheet.querySelector('#rMonth'); if (m) st.month = m.value;
      };
      sheet.onclick = async e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.area) { keep(); if (st.area !== b.dataset.area) { st.area = b.dataset.area; st.category = ''; } draw(); }
        else if (b.dataset.freq) { keep(); st.freq = b.dataset.freq; draw(); }
        else if (b.dataset.toggle) { keep(); st.active = !st.active; draw(); }
        else if (b.dataset.act === 'save-rec') {
          keep();
          const amount = parseFloat(String(st.amount).replace(',', '.')), day = parseInt(st.day);
          if (!(amount > 0) || !st.category || !st.description.trim() || !(day >= 1 && day <= 28)) return toast('חסרים פרטים');
          const row = { area: st.area, category: st.category, description: st.description.trim(), amount, currency: st.currency, freq: st.freq, day, month: st.freq === 'yearly' ? Number(st.month) : null, start_date: st.start_date, active: st.active };
          const res = r ? await sb.from('recurring').update(row).eq('id', r.id).select().single() : await sb.from('recurring').insert(row).select().single();
          if (res.error) return toast('שגיאה: ' + res.error.message);
          if (r) Object.assign(r, res.data); else S.rec.push(res.data);
          closeSheet(); await runRecurring(); render(); toast('נשמר');
        } else if (b.dataset.act === 'del-rec') {
          if (!confirm('למחוק את התשלום הקבוע? (תנועות שכבר נרשמו יישארו)')) return;
          const { error } = await sb.from('recurring').delete().eq('id', r.id);
          if (error) return toast('שגיאה: ' + error.message);
          S.rec = S.rec.filter(x => x.id !== r.id); closeSheet(); render();
        }
      };
    });
  };
  draw();
}

function simpleSheet({ title, table, item, fields, listKey, defaults }) {
  const st = item ? { ...item } : { ...defaults };
  openSheet(`<h3>${title}</h3>
    ${fields.map(f => `<div class="field"><label>${f.label}</label>${f.type === 'select'
      ? `<select class="input" data-f="${f.key}">${f.options.map(([v, l]) => `<option value="${v}" ${String(st[f.key]) === String(v) ? 'selected' : ''}>${l}</option>`).join('')}</select>`
      : f.type === 'bool' ? `<select class="input" data-f="${f.key}"><option value="false" ${!st[f.key] ? 'selected' : ''}>לא</option><option value="true" ${st[f.key] ? 'selected' : ''}>כן</option></select>`
      : `<input class="input ${f.type === 'number' ? 'ltr' : ''}" data-f="${f.key}" type="${f.type === 'number' ? 'text' : f.type || 'text'}" ${f.type === 'number' ? 'inputmode="decimal"' : ''} value="${esc(st[f.key] ?? '')}">`}</div>`).join('')}
    <button class="btn" data-act="save">שמירה</button>
    ${item ? '<button class="btn danger" data-act="del" style="margin-top:8px">מחיקה</button>' : ''}`, sheet => {
    sheet.onclick = async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.act === 'save') {
        const row = {};
        for (const f of fields) {
          let v = sheet.querySelector(`[data-f="${f.key}"]`).value;
          if (f.type === 'number') { v = parseFloat(String(v).replace(',', '.')); if (!isFinite(v)) return toast('מספר לא תקין: ' + f.label); }
          if (f.type === 'bool') v = v === 'true';
          if (f.type === 'date' && !v) v = null;
          row[f.key] = v;
        }
        if (table === 'accounts') row.updated_at = new Date().toISOString();
        const res = item ? await sb.from(table).update(row).eq('id', item.id).select().single() : await sb.from(table).insert(row).select().single();
        if (res.error) return toast('שגיאה: ' + res.error.message);
        if (item) Object.assign(item, res.data); else S[listKey].push(res.data);
        closeSheet(); render(); toast('נשמר');
      } else if (b.dataset.act === 'del') {
        if (!confirm('למחוק?')) return;
        const { error } = await sb.from(table).delete().eq('id', item.id);
        if (error) return toast('שגיאה: ' + error.message);
        S[listKey] = S[listKey].filter(x => x.id !== item.id); closeSheet(); render();
      }
    };
  });
}
const curOpts = CURS.map(c => [c, c]);
const accSheet = a => simpleSheet({ title: a ? 'עדכון חשבון' : 'חשבון חדש', table: 'accounts', item: a, listKey: 'acc', defaults: { kind: 'bank', currency: 'EUR', balance: '' },
  fields: [{ key: 'name', label: 'שם' }, { key: 'balance', label: 'יתרה', type: 'number' }, { key: 'currency', label: 'מטבע', type: 'select', options: curOpts },
    { key: 'kind', label: 'סוג', type: 'select', options: [['bank', 'בנק'], ['trading', 'מסחר'], ['cash', 'מזומן'], ['other', 'אחר']] }] });
const metSheet = m => simpleSheet({ title: m ? 'עריכת מתכת' : 'מתכת חדשה', table: 'metals', item: m, listKey: 'met', defaults: { metal: 'silver', oz_each: 1, count: '' },
  fields: [{ key: 'metal', label: 'מתכת', type: 'select', options: [['gold', 'זהב'], ['silver', 'כסף']] }, { key: 'name', label: 'שם (למשל Philharmoniker)' },
    { key: 'count', label: 'כמות מטבעות', type: 'number' }, { key: 'oz_each', label: 'אונקיות למטבע', type: 'number' }] });
const expSheet = x => simpleSheet({ title: x ? 'עריכת צפוי' : 'הכנסה צפויה', table: 'expected', item: x, listKey: 'exp', defaults: { currency: 'EUR', received: false },
  fields: [{ key: 'name', label: 'שם' }, { key: 'amount', label: 'סכום', type: 'number' }, { key: 'currency', label: 'מטבע', type: 'select', options: curOpts },
    { key: 'expected_date', label: 'תאריך משוער', type: 'date' }, { key: 'received', label: 'התקבל?', type: 'bool' }] });

/* ===== Import / export ===== */
function parseCSV(text) {
  const rows = []; let row = [], f = '', q = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter(r => r.length > 1);
}
const has = (s, words) => words.some(w => s.includes(w));
function mapMonefy(cat, desc) {
  const d = desc.toLowerCase();
  const BUS = ['claude', 'קלוד', 'zoom', 'זום', 'chat gpt', 'chatgpt', 'wix', 'domain', 'workspace'];
  if (has(d, BUS)) return ['business', 'תוכנה ומנויים'];
  switch (cat) {
    case 'Food': return ['personal', FOOD_CAT];
    case 'Eating out': case 'Entertainment': return ['personal', 'אוכל בחוץ ובילויים'];
    case 'Toiletry': return ['personal', 'טיפוח ופארם'];
    case 'Health':
      if (has(d, ['ביטוח', 'insurance', 'care concept', 'feather'])) return ['personal', 'ביטוחים'];
      if (has(d, ['apotheke', 'בית מרקחת', 'pharm'])) return ['personal', 'טיפוח ופארם'];
      return ['personal', 'בריאות'];
    case 'Bills': case 'Communications':
      if (has(d, ['insurance', 'ביטוח', 'feather'])) return ['personal', 'ביטוחים'];
      return ['personal', 'חשבונות ומנויים'];
    case 'House': return has(d, ['rent', 'remt', 'שכר דירה']) || (!d.trim() && true) ? ['personal', has(d, ['rent', 'remt', 'שכר']) || !d.trim() ? 'שכר דירה' : 'בית וציוד'] : ['personal', 'בית וציוד'];
    case 'Transport':
      if (has(d, ['flight', 'טיסה', 'טיסות', 'train', 'רכבת', 'flix', 'prague', 'wien', 'vienna', 'וינה', 'פראג', 'airport', 'שדה', 'italy', 'איטליה', 'ryanair', 'wizz'])) return ['personal', 'טיולים וחופשות'];
      return ['personal', 'תחבורה יומית'];
    case 'Gifts':
      if (has(d, ['סקי', 'ski', 'חופשה', 'vacation', 'trip'])) return ['personal', 'טיולים וחופשות'];
      if (has(d, ['מתנה', 'gift', 'present', 'פרח', 'flower', 'birthday', 'יום הולדת'])) return ['personal', 'מתנות'];
      return ['personal', 'קניות'];
    case 'Clothes': return ['personal', 'קניות'];
    case 'Sports': return ['personal', 'ספורט'];
    default: return ['personal', 'אחר'];
  }
}
async function insertBatches(table, rows) {
  const out = [];
  for (let i = 0; i < rows.length; i += 400) {
    const { data, error } = await sb.from(table).insert(rows.slice(i, i + 400)).select();
    if (error) throw error;
    out.push(...data);
  }
  return out;
}
async function importMonefy(file) {
  const rows = parseCSV(await file.text());
  const head = rows.shift().map(h => h.trim().toLowerCase());
  const iD = head.indexOf('date'), iC = head.indexOf('category'), iA = head.indexOf('amount'), iDesc = head.indexOf('description');
  if (iD < 0 || iC < 0 || iA < 0) return toast('זה לא נראה כמו קובץ Monefy');
  if (S.tx.some(t => t.source === 'monefy') && !confirm('כבר ייבאת Monefy בעבר. לייבא שוב? (ייווצרו כפילויות)')) return;
  const out = [];
  for (const r of rows) {
    const [m, d, y] = r[iD].split('/').map(Number);
    if (!y || y < 2024) continue;
    const amt = parseFloat(r[iA]);
    if (!isFinite(amt) || amt === 0) continue;
    const desc = (r[iDesc] || '').trim();
    let area, category;
    if (amt > 0) { area = 'income'; category = 'אחר'; } else [area, category] = mapMonefy(r[iC].trim(), desc);
    out.push({ date: `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`, area, category, description: desc || category, amount: Math.abs(amt), currency: 'EUR', source: 'monefy' });
  }
  if (!confirm(`לייבא ${out.length} תנועות מ-2024 והלאה (ביורו)?`)) return;
  try { const data = await insertBatches('transactions', out); S.tx.push(...data); sortTx(); render(); toast(`יובאו ${data.length} תנועות`); }
  catch (e) { toast('שגיאה: ' + e.message); }
}
const strip = (o, extra = []) => { const c = { ...o }; for (const k of ['id', 'user_id', 'created_at', ...extra]) delete c[k]; return c; };
async function importJSON(file) {
  let j; try { j = JSON.parse(await file.text()); } catch { return toast('קובץ לא תקין'); }
  const counts = ['transactions', 'recurring', 'accounts', 'metals', 'expected'].map(k => `${(j[k] || []).length} ${k}`).join(', ');
  if (!confirm('לייבא: ' + counts + '?')) return;
  try {
    // recurring first, keep id mapping so transactions stay linked
    const idMap = {};
    for (const r of j.recurring || []) {
      const { data, error } = await sb.from('recurring').insert(strip(r)).select().single();
      if (error) throw error;
      if (r.id) idMap[r.id] = data.id;
      S.rec.push(data);
    }
    const tx = (j.transactions || []).map(t => ({ ...strip(t), recurring_id: t.recurring_id ? idMap[t.recurring_id] || null : null }));
    S.tx.push(...await insertBatches('transactions', tx));
    S.acc.push(...await insertBatches('accounts', (j.accounts || []).map(a => strip(a))));
    S.met.push(...await insertBatches('metals', (j.metals || []).map(a => strip(a))));
    S.exp.push(...await insertBatches('expected', (j.expected || []).map(a => strip(a))));
    if (j.settings) await saveSettings({ food_budget: j.settings.food_budget ?? S.set.food_budget, data: { ...S.set.data, ...(j.settings.data || {}) } });
    sortTx(); await loadRates(); await runRecurring(); render(); toast('הייבוא הושלם');
  } catch (e) { toast('שגיאה: ' + e.message); }
}
function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
function exportJSON() {
  download(`kesef-backup-${todayStr()}.json`, JSON.stringify({ version: 1, exported: new Date().toISOString(), transactions: S.tx, recurring: S.rec, accounts: S.acc, metals: S.met, expected: S.exp, settings: { food_budget: S.set.food_budget, data: S.set.data } }, null, 1), 'application/json');
}
function exportCSV() {
  const q = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [['date', 'area', 'category', 'description', 'amount', 'currency', 'amount_eur'].join(',')]
    .concat(S.tx.map(t => [t.date, AREA_LABEL[t.area], q(t.category), q(t.description), t.area === 'income' ? t.amount : -t.amount, t.currency, (t.area === 'income' ? 1 : -1) * Math.round(txEUR(t) * 100) / 100].join(',')));
  download(`kesef-transactions-${todayStr()}.csv`, '﻿' + lines.join('\n'), 'text/csv');
}

/* ===== Events ===== */
document.addEventListener('click', async e => {
  if (e.target.dataset?.close && e.target.classList.contains('backdrop')) return closeSheet();
  if (sheetRoot.contains(e.target)) return;
  const b = e.target.closest('button, .item'); if (!b) return;
  const d = b.dataset;
  if (d.view) { S.view = d.view; render(); scrollTo(0, 0); return; }
  if (d.dash) { S.dash = d.dash; render(); return; }
  if (d.month) { S.month = shiftMonth(S.month, Number(d.month)); render(); return; }
  if (d.txf) { S.txFilter = d.txf; render(); return; }
  if (d.editTx) return txSheet(S.tx.find(t => t.id === d.editTx));
  if (d.editRec) return recSheet(S.rec.find(t => t.id === d.editRec));
  if (d.editAcc) return accSheet(S.acc.find(t => t.id === d.editAcc));
  if (d.editMet) return metSheet(S.met.find(t => t.id === d.editMet));
  if (d.editExp) return expSheet(S.exp.find(t => t.id === d.editExp));
  switch (d.act) {
    case 'add': return txSheet();
    case 'add-rec': return recSheet();
    case 'add-acc': return accSheet();
    case 'add-met': return metSheet();
    case 'add-exp': return expSheet();
    case 'authmode': S.authMode = S.authMode === 'signup' ? 'login' : 'signup'; return render();
    case 'logout': await sb.auth.signOut(); location.reload(); return;
    case 'export-json': return exportJSON();
    case 'export-csv': return exportCSV();
    case 'refresh-rates': await loadRates(true); render(); toast('עודכן'); return;
    case 'save-budget': await saveSettings({ food_budget: parseFloat(document.getElementById('foodBudget').value) || 0 }); toast('נשמר'); return;
    case 'save-override': {
      const o = {}; for (const k of ['USD', 'ILS', 'XAU', 'XAG']) { const v = parseFloat(document.getElementById('ov' + k).value); if (v > 0) o[k] = v; }
      await saveSettings({ data: { ...S.set.data, override: o } }); await loadRates(true); render(); toast('נשמר'); return;
    }
  }
});
document.addEventListener('input', e => {
  if (e.target.id === 'txSearch') { S.q = e.target.value; document.getElementById('txList').innerHTML = txListHtml(); }
});
document.addEventListener('change', e => {
  if (e.target.id === 'monefyFile' && e.target.files[0]) importMonefy(e.target.files[0]);
  if (e.target.id === 'jsonFile' && e.target.files[0]) importJSON(e.target.files[0]);
});
document.addEventListener('submit', async e => {
  if (e.target.id !== 'authForm') return;
  e.preventDefault();
  const fd = new FormData(e.target), email = fd.get('email'), password = fd.get('password');
  const res = S.authMode === 'signup' ? await sb.auth.signUp({ email, password }) : await sb.auth.signInWithPassword({ email, password });
  if (res.error) return toast(res.error.message);
  if (S.authMode === 'signup' && !res.data.session) return toast('נשלח מייל אישור. אשר ואז היכנס.');
});

/* ===== Boot ===== */
async function start(user) {
  S.user = user; S.loaded = false; render();
  try { await loadAll(); } catch (e) { app.innerHTML = `<div class="page"><div class="card">שגיאה בטעינה: ${esc(e.message)}</div></div>`; return; }
  await loadRates();
  render();
  await runRecurring();
  render();
  loadRates().then(render);
}
if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistrations().then(rs => rs.forEach(r => r.unregister())).catch(() => { });
if (window.caches) caches.keys().then(ks => ks.forEach(k => caches.delete(k))).catch(() => { });
if (sb) {
  sb.auth.getSession().then(({ data }) => { if (data.session) start(data.session.user); else render(); });
  sb.auth.onAuthStateChange((ev, session) => { if (ev === 'SIGNED_IN' && session && (!S.user || S.user.id !== session.user.id)) start(session.user); });
} else render();
