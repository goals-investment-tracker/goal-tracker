// Goal Fund Tracker: UI. Pages render into #app from state S, which mirrors Firestore (or local test storage).
import * as C from './calc.js';
import * as store from './store.js';

const { DAY, YEAR, parse, iso, todayT, dim, fmtD, fmtM, ordinal, inr, inrFull, pct, signed, shortName, fundType, status, statusText } = C;
const DEFAULT_SETTINGS = { expectedReturns: {}, stampDuty: true, scenario: 'base', carryRate: 9, lastRefresh: null };
const MFAPI = 'https://api.mfapi.in/mf/';

/* ---------- state ---------- */
const S = {
  user: null, authKnown: false, loaded: new Set(), goals: [], holdings: [], lumps: [], overrides: {}, overrideDocs: [],
  settings: { ...DEFAULT_SETTINGS }, nav: {}, fundErr: {}, refreshing: false, syncErr: null, autoRefreshed: false
};
let CTX = null;
function ctx() {
  if (!CTX) CTX = { holdings: S.holdings, lumps: S.lumps, overrides: S.overrides, settings: S.settings, goals: S.goals, seriesOf, metaOf, now: todayT(), _hc: new Map() };
  return CTX;
}
function seriesOf(code) { const n = S.nav[String(code)]; return n ? n.series : []; }
function metaOf(code) { return S.nav[String(code)] || {}; }
const ready = () => store.COLLS.every(c => S.loaded.has(c));

/* ---------- utils ---------- */
const $ = s => document.querySelector(s);
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function toast(m) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = m; t.setAttribute('role', 'status'); document.body.appendChild(t); setTimeout(() => t.remove(), 1800); }
function strip(o) { const { id, ...rest } = o; return rest; }
function fundName(code) { const h = S.holdings.find(x => String(x.schemeCode) === String(code)); return (h && h.schemeName) || (S.nav[code] && S.nav[code].schemeName) || String(code); }
function isFDCode(code) { return String(code).startsWith('FD-'); }
function typeOf(code) { return isFDCode(code) ? 'Fixed deposit' : fundType(fundName(code), (S.nav[code] || {}).category); }
function expR(h) { return C.expectedReturn(h, ctx()); }
function baseReturn(code) { const r = S.settings.expectedReturns || {}; return r[code] != null ? +r[code] : C.defaultReturn(fundName(code), (S.nav[code] || {}).category); }
// Mutual fund scheme codes (these have NAVs). allCodes() also includes fixed deposits.
function codes() { return [...new Set(S.holdings.filter(h => !C.isFD(h)).map(h => String(h.schemeCode)))]; }
function allCodes() { return [...new Set(S.holdings.map(h => String(h.schemeCode)))]; }
const STALE_DAYS = 30;
function staleSince(code) { const n = S.nav[code]; if (!n || !n.latestDate) return null; return (todayT() - parse(n.latestDate)) / DAY > STALE_DAYS ? n.latestDate : null; }
function goalsSorted() { return S.goals.slice().sort((a, b) => (a.priority || 0) - (b.priority || 0)); }
function goalById(id) { return S.goals.find(g => g.id === id); }

// Write to the store and show "Saved" (or "saved on this device" when offline).
async function save(ops, msg) {
  let done = false;
  const timer = setTimeout(() => { if (!done) toast('Saved on this device. It will sync when you are online.'); }, 2500);
  try { await store.write(ops); done = true; clearTimeout(timer); if (msg !== false) toast(msg || 'Saved'); }
  catch (e) { done = true; clearTimeout(timer); toast('Could not save: ' + (e.message || e)); console.error(e); }
}
const setOp = (coll, obj) => ({ type: 'set', coll, id: obj.id, data: strip(obj) });
const delOp = (coll, id) => ({ type: 'del', coll, id });
const settingsOp = patch => ({ type: 'set', coll: 'settings', id: 'main', data: { ...S.settings, ...patch } });

/* ---------- data from store ---------- */
function onData(coll, docs) {
  if (coll === 'goals') S.goals = docs;
  else if (coll === 'holdings') S.holdings = docs;
  else if (coll === 'lumpsums') S.lumps = docs;
  else if (coll === 'overrides') { S.overrideDocs = docs; S.overrides = {}; docs.forEach(d => { S.overrides[C.overrideKey(d.holdingId, d.instalmentDate)] = d; }); }
  else if (coll === 'settings') { const m = docs.find(d => d.id === 'main'); S.settings = { ...DEFAULT_SETTINGS, ...(m ? strip(m) : {}) }; }
  else if (coll === 'navcache') {
    const next = {};
    docs.forEach(d => {
      const prev = S.nav[d.id];
      next[d.id] = prev && prev.fetchedAt === d.fetchedAt && prev.series ? prev : { ...d, series: C.decodeSeries(d.history) };
    });
    S.nav = next;
  }
  S.loaded.add(coll);
  scheduleRender();
  if (ready()) maybeAutoRefresh();
}
function onSyncError(coll, err) { S.syncErr = (err && err.code === 'permission-denied') ? 'Permission denied reading your data. Check that the Firestore security rules were published (Setup guide, Part A).' : 'Sync problem: ' + (err && err.message || err); scheduleRender(); }

/* ---------- NAV refresh ---------- */
async function fetchJSON(url, ms = 15000) {
  const c = new AbortController(); const tm = setTimeout(() => c.abort(), ms);
  try { const r = await fetch(url, { signal: c.signal }); if (!r.ok) throw new Error('HTTP ' + r.status); return await r.json(); }
  finally { clearTimeout(tm); }
}
async function fetchHistory(code) {
  try { return await fetchJSON(MFAPI + encodeURIComponent(code) + '/'); }
  catch (e) { await new Promise(r => setTimeout(r, 800)); return await fetchJSON(MFAPI + encodeURIComponent(code) + '/'); }
}
function totalValue() { CTX = null; return S.holdings.reduce((a, h) => a + C.computeHolding(h, ctx()).value, 0); }
function earliestDate(code) {
  let t = todayT() - 6 * YEAR;
  S.holdings.filter(h => String(h.schemeCode) === code).forEach(h => { const s = parse(h.sipStart); if (s && s < t) t = s; });
  S.lumps.filter(l => String(l.schemeCode) === code).forEach(l => { const s = parse(l.date); if (s && s < t) t = s; });
  return t - 15 * DAY;
}
async function refreshNavs(only) {
  const list = only || codes();
  if (!list.length) { if (!only) toast('Add a fund to a goal first.'); return; }
  if (!navigator.onLine) { toast('You are offline. Showing the last refreshed values.'); return; }
  if (S.refreshing && !only) return;
  const full = !only;
  if (full) { S.refreshing = true; scheduleRender(); }
    const queue = [...list]; const ops = []; let ok = 0, bad = 0;
  async function worker() {
    while (queue.length) {
      const code = queue.shift();
      try {
        const j = await fetchHistory(code);
        const ser = C.parseMfapiHistory(j);
        if (ser.length < 2) throw new Error('no NAV data');
        const from = earliestDate(code);
        let trimmed = ser.filter(p => p[0] >= from);
        if (trimmed.length < 30) trimmed = ser.slice(-60); // keep recent points even if the scheme stopped publishing long ago
        const last = ser[ser.length - 1];
        const doc = { schemeName: (j.meta && j.meta.scheme_name) || fundName(code), category: (j.meta && j.meta.scheme_category) || '', fundHouse: (j.meta && j.meta.fund_house) || '',
          latestNav: last[1], latestDate: iso(last[0]), fetchedAt: Date.now(), history: C.encodeSeries(trimmed) };
        S.nav[code] = { id: code, ...doc, series: trimmed };
        ops.push({ type: 'set', coll: 'navcache', id: code, data: doc });
        delete S.fundErr[code]; ok++;
      } catch (e) {
        S.fundErr[code] = e.name === 'AbortError' ? 'timed out' : (e.message || 'failed'); bad++;
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()]);
  if (full) {
    const after = totalValue(); const lr = S.settings.lastRefresh;
    ops.push(settingsOp({ lastRefresh: { at: Date.now(), value: after, prevAt: lr ? lr.at : null, prevValue: lr ? lr.value : null } }));
    S.refreshing = false;
  }
  await save(ops, false);
  if (full) toast(bad ? `NAVs updated for ${ok} fund${ok === 1 ? '' : 's'}. ${bad} failed, see Funds.` : `NAVs updated for ${ok} fund${ok === 1 ? '' : 's'}`);
  CTX = null; scheduleRender();
}
function maybeAutoRefresh() {
  if (S.autoRefreshed || !navigator.onLine || !S.holdings.length) return;
  S.autoRefreshed = true;
  const lr = S.settings.lastRefresh;
  const missing = codes().filter(c => !S.nav[c]);
  if (!lr || Date.now() - lr.at > 6 * 3600 * 1000) setTimeout(() => refreshNavs(), 300);
  else if (missing.length) setTimeout(() => refreshNavs(missing), 300);
}

/* ---------- rendering ---------- */
let renderQueued = false;
function scheduleRender() { if (renderQueued) return; renderQueued = true; requestAnimationFrame(() => { renderQueued = false; render(); }); }
let charts = []; let pendingCharts = [];
function css(v) { return getComputedStyle(document.documentElement).getPropertyValue(v).trim(); }
function chartOpts(yfmt) {
  const muted = css('--muted'), line = css('--line'), ink = css('--ink');
  return { responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
    plugins: { legend: { labels: { color: ink, boxWidth: 12 } }, tooltip: { callbacks: { label: c => `${c.dataset.label}: ${yfmt ? yfmt(c.parsed.y) : c.parsed.y}` } } },
    scales: { x: { ticks: { color: muted, maxRotation: 0, autoSkip: true, maxTicksLimit: 8 }, grid: { color: line } }, y: { ticks: { color: muted, callback: v => yfmt ? yfmt(v) : v }, grid: { color: line }, beginAtZero: false } } };
}
function addChart(id, cfg) { pendingCharts.push(() => { const el = document.getElementById(id); if (el && window.Chart) charts.push(new window.Chart(el, cfg)); }); }

const NAVS = [['overview', 'Overview', 'ti-layout-dashboard'], ['goals', 'Goals', 'ti-target-arrow'], ['funds', 'Funds', 'ti-chart-line'], ['transactions', 'Transactions', 'ti-list-details'], ['planner', 'Planner', 'ti-adjustments-horizontal'], ['data', 'Data', 'ti-database']];
function route() {
  const h = decodeURIComponent((location.hash || '#overview').slice(1));
  const i = h.indexOf('-');
  const page = i < 0 ? h : h.slice(0, i); const arg = i < 0 ? '' : h.slice(i + 1);
  return { page: page === 'ledger' ? 'transactions' : page, arg };
}
function shell(inner, active) {
  const nav = NAVS.map(([id, l, ic]) => `<a href="#${id}" class="${active === id ? 'on' : ''}" ${active === id ? 'aria-current="page"' : ''}><i class="ti ${ic}" aria-hidden="true"></i>${l}</a>`).join('');
  const tabs = NAVS.map(([id, l, ic]) => `<a href="#${id}" class="${active === id ? 'on' : ''}" ${active === id ? 'aria-current="page"' : ''}><i class="ti ${ic}" aria-hidden="true"></i>${l === 'Transactions' ? 'Ledger' : l}</a>`).join('');
  const banners = [
    store.mode === 'local' ? '<div class="banner local"><i class="ti ti-flask" aria-hidden="true"></i>Local test mode: Firebase is not set up yet (config.js), so data stays in this browser only.</div>' : '',
    !navigator.onLine ? '<div class="banner offline" role="status"><i class="ti ti-wifi-off" aria-hidden="true"></i>Offline, showing last refresh. Changes save on this device and sync later.</div>' : '',
    S.syncErr ? `<div class="banner err" role="alert"><i class="ti ti-alert-triangle" aria-hidden="true"></i>${esc(S.syncErr)}</div>` : ''
  ].join('');
  return `<div class="shell"><aside class="side"><div class="brand"><span class="mark"><i class="ti ti-target-arrow" aria-hidden="true"></i></span>Goal Fund Tracker</div><nav class="nav" aria-label="Main">${nav}</nav>
    <div class="foot"><span style="overflow-wrap:anywhere">${esc(S.user.email)}</span><button class="btn-sm" data-act="signout"><i class="ti ti-logout" aria-hidden="true"></i>Sign out</button></div></aside>
    <main class="main"><div class="wrap">${banners}${inner}
    <footer class="disc">Projections are estimates, not guaranteed. Not advice from a SEBI-registered investment adviser.</footer></div></main>
    <nav class="tabs" aria-label="Main">${tabs}</nav></div>`;
}
function refreshInfo() {
  const cs = codes(); if (!cs.length) return '';
  const dates = cs.map(c => S.nav[c] && S.nav[c].latestDate).filter(Boolean).sort();
  const lr = S.settings.lastRefresh;
  return `<span class="muted" style="font-size:.8rem">${dates.length ? 'NAVs as of ' + fmtD(parse(dates[dates.length - 1])) : 'NAVs not loaded yet'}${lr ? ' · refreshed ' + new Date(lr.at).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}</span>`;
}
function topbar(title, sub, extra) {
  return `<div class="topbar"><div class="left">${sub ? `<span class="eyebrow">${sub}</span>` : ''}<h1>${title}</h1>${refreshInfo()}</div><div class="actions">${extra || ''}<button class="btn-primary" data-act="refresh" ${S.refreshing ? 'disabled' : ''}><i class="ti ${S.refreshing ? 'ti-loader-2' : 'ti-refresh'}" aria-hidden="true"></i>${S.refreshing ? 'Refreshing…' : 'Refresh'}</button></div></div>`;
}

function render() {
  charts.forEach(c => c.destroy()); charts = []; pendingCharts = []; CTX = null;
  const app = $('#app');
  // keep focus and caret across re-renders (data can arrive from another device while typing)
  const ae = document.activeElement; const focusId = ae && app.contains(ae) && ae.id ? ae.id : null;
  let sel = null; try { if (focusId && ae.selectionStart != null) sel = [ae.selectionStart, ae.selectionEnd]; } catch (e) { }
  if (!S.authKnown) { app.innerHTML = '<div class="splash">Loading…</div>'; return; }
  if (!S.user) { app.innerHTML = loginView(); return; }
  if (!ready()) { app.innerHTML = '<div class="splash">Loading your data…</div>'; return; }
  const { page, arg } = route(); let html;
  if (!S.goals.length && page !== 'data') html = shell(emptyView(), page);
  else if (page === 'goals' && !arg) html = shell(goalsView(), 'goals');
  else if (page === 'goal') html = shell(goalView(arg), 'goals');
  else if (page === 'funds') html = shell(fundsView(), 'funds');
  else if (page === 'fund') html = shell(fundView(arg), 'funds');
  else if (page === 'transactions') html = shell(ledgerView(), 'transactions');
  else if (page === 'planner') html = shell(plannerView(), 'planner');
  else if (page === 'data') html = shell(dataView(), 'data');
  else html = shell(overviewView(), 'overview');
  app.innerHTML = html;
  if (focusId) { const el = document.getElementById(focusId); if (el) { el.focus(); try { if (sel) el.setSelectionRange(sel[0], sel[1]); } catch (e) { } } }
  requestAnimationFrame(() => pendingCharts.splice(0).forEach(fn => fn()));
}

/* ---------- views ---------- */
let loginMode = 'signin';
function loginView() {
  const t = { signin: ['Sign in', 'Sign in'], signup: ['Create account', 'Create account'], reset: ['Reset password', 'Send reset link'] }[loginMode];
  return `<div class="login"><div class="box"><div class="brand" style="padding:0"><span class="mark"><i class="ti ti-target-arrow" aria-hidden="true"></i></span>Goal Fund Tracker</div>
  <div><h1>${t[0]}</h1><p class="muted" style="margin:4px 0 0">Track every SIP against the goal it funds, with live NAVs.</p></div>
  ${store.mode === 'local' ? '<div class="banner local">Local test mode: Firebase is not set up yet, so any email works and data stays in this browser.</div>' : ''}
  <form id="loginForm" novalidate style="display:flex;flex-direction:column;gap:10px">
    <div class="field"><label for="lgEmail">Email</label><input id="lgEmail" type="email" autocomplete="email" placeholder="name@example.com"></div>
    ${loginMode !== 'reset' ? `<div class="field"><label for="lgPass">Password</label><input id="lgPass" type="password" autocomplete="${loginMode === 'signup' ? 'new-password' : 'current-password'}" placeholder="At least 8 characters"></div>` : ''}
    <div class="err" id="lgErr" role="alert"></div>
    <button class="btn-primary" type="submit" style="justify-content:center">${t[1]}</button>
    ${loginMode !== 'reset' ? '<button type="button" data-act="google" style="justify-content:center"><i class="ti ti-brand-google" aria-hidden="true"></i>Continue with Google</button>' : ''}
  </form>
  <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:.85rem">
    ${loginMode === 'signin' ? '<button class="link" data-act="login-mode" data-mode="signup">Create an account</button><button class="link" data-act="login-mode" data-mode="reset">Forgot password?</button>' : '<button class="link" data-act="login-mode" data-mode="signin">Back to sign in</button>'}
  </div></div></div>`;
}
function emptyView() {
  return `<div class="card empty"><i class="ti ti-target-arrow" style="font-size:40px;color:var(--accent)" aria-hidden="true"></i><h2>Set up your goals</h2>
  <p>Load your 8 goals (targets and dates only, no funds). You then add your own funds, SIPs and lump sums. Or start from scratch with your own goals.</p>
  <div class="actions" style="justify-content:center"><button class="btn-primary" data-act="seed-plan">Load my 8 goals</button><button data-act="goal-new"><i class="ti ti-plus" aria-hidden="true"></i>Start from scratch</button></div></div>`;
}
function navNote(c, code) {
  const st = code && staleSince(code);
  if (st) return `<span class="fund-err">This scheme stopped publishing NAVs on ${fmtD(parse(st))} (closed or merged). Remove it and add the current plan.</span>`;
  return c && c.navMissing ? `<span class="fund-err">NAV not loaded yet, shown at cost (${inr(c.atCost)}). Tap Refresh.</span>` : '';
}

function overviewView() {
  const cache = {}; const gs = goalsSorted().map(g => C.computeGoal(g, ctx(), cache));
  const inv = gs.reduce((a, x) => a + x.invested, 0), val = gs.reduce((a, x) => a + x.value, 0), sip = gs.reduce((a, x) => a + x.sip, 0);
  const flows = []; gs.forEach(x => x.rows.forEach(({ c }) => c.txns.filter(t => t.amount > 0).forEach(t => flows.push({ t: t.t, a: -t.amount }))));
  if (val > 0) flows.push({ t: todayT(), a: val });
  const xr = C.xirr(flows); const on = gs.filter(x => x.pct >= 1).length;
  const lr = S.settings.lastRefresh;
  const change = lr && lr.prevValue != null ? val - lr.prevValue : null;
  const bars = gs.map(x => {
    const w = Math.min(x.pct, 1.5) / 1.5 * 100, wn = Math.min(x.nowPct, 1.5) / 1.5 * 100, st = status(x.pct);
    return `<a class="bar-row" href="#goal-${x.g.id}"><div>${esc(x.g.name)}<small>${fmtM(x.g.goalDate)} · now ${inr(x.value)}</small></div>
    <div class="track" role="img" aria-label="Projected ${Math.round(x.pct * 100)}% of target"><div class="fill" style="width:${w}%;background:var(--${st})"></div><div class="fill now" style="width:${wn}%;background:var(--ink)"></div><div class="tmark"></div></div>
    <div class="res">${inr(x.projected)} of ${inr(x.target)} <span class="${x.gap >= 0 ? 'pos' : 'neg'}">(${signed(x.gap)})</span></div></a>`;
  }).join('');
  const withVal = gs.filter(x => x.value > 0);
  if (withVal.length) addChart('ovDonut', { type: 'doughnut', data: { labels: withVal.map(x => x.g.name), datasets: [{ data: withVal.map(x => Math.round(x.value)), borderColor: css('--surface'), backgroundColor: ['#0E6E64', '#3FB7A7', '#B86E08', '#E5A23E', '#5B7F95', '#8FB3C7', '#7A5C99', '#B79CD1', '#6C8F4E', '#C47B6A'] }] }, options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'right', labels: { color: css('--ink'), boxWidth: 12 } }, tooltip: { callbacks: { label: c => `${c.label}: ${inr(c.parsed)}` } } } } });
  const funds = allCodes().map(code => { const a = fundAgg(code); return { code, v: a.val, i: a.inv, x: a.xirr }; }).filter(x => x.i > 0).sort((a, b) => b.v - a.v);
  const fTot = funds.reduce((a, f) => ({ i: a.i + f.i, v: a.v + f.v }), { i: 0, v: 0 });
  const lines = S.holdings.filter(h => C.computeHolding(h, ctx()).invested > 0).length;
  return topbar('Overview', 'Good to see you') + `
  <section class="stats" aria-label="Summary">
    <div class="stat"><span class="eyebrow">Invested</span><span class="v">${inr(inv)}</span><span class="s">across ${lines} SIP line${lines === 1 ? '' : 's'}</span></div>
    <div class="stat"><span class="eyebrow">Current value</span><span class="v">${inr(val)}</span><span class="s change">${change == null ? 'at latest NAVs' : `<span class="${change >= 0 ? 'pos' : 'neg'}">${signed(change)}</span> since ${new Date(lr.prevAt || lr.at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}`}</span></div>
    <div class="stat"><span class="eyebrow">Gain</span><span class="v ${val - inv >= 0 ? 'pos' : 'neg'}">${signed(val - inv)}</span><span class="s">${inv ? pct(val / inv - 1) + ' absolute' : '–'}</span></div>
    <div class="stat"><span class="eyebrow">XIRR</span><span class="v">${pct(xr)}</span><span class="s">annualised, all goals</span></div>
    <div class="stat"><span class="eyebrow">Monthly SIP now</span><span class="v">${inr(sip)}</span><span class="s">${on} of ${gs.length} goals on track</span></div>
  </section>
  <section class="card"><div class="card-head"><h2>Goals at their target date</h2><div class="legend"><span><i class="sw" style="background:var(--good)"></i>Projected, on track</span><span><i class="sw" style="background:var(--warn)"></i>85 to 99%</span><span><i class="sw" style="background:var(--bad)"></i>Below 85%</span><span><i class="sw" style="background:var(--ink);opacity:.35"></i>Value today</span><span><i class="sw" style="background:var(--target)"></i>Target</span></div></div>${bars}
  <p class="muted" style="font-size:.76rem;margin:0">Projection = today's value grown at each fund's expected return plus remaining SIPs. Bars cap at 150% of target.</p></section>
  <div class="grid2">
    <section class="card"><h2>Value by goal</h2>${withVal.length ? '<div class="chart-box"><canvas id="ovDonut" aria-label="Current value split by goal"></canvas></div>' : '<p class="muted">Appears after your first instalment.</p>'}</section>
    <section class="card"><h2>Your funds</h2>${funds.length ? `<div class="table-wrap"><table><thead><tr><th>Fund</th><th>Invested</th><th>Value</th><th>Gain</th><th>XIRR</th></tr></thead><tbody>${funds.map(f => `<tr><td>${isFDCode(f.code) ? esc(fundName(f.code)) : `<a href="#fund-${f.code}">${esc(shortName(fundName(f.code)))}</a>`}<span class="sub">${typeOf(f.code)}</span></td><td class="num">${inr(f.i)}</td><td class="num">${inr(f.v)}</td><td class="num ${f.v - f.i >= 0 ? 'pos' : 'neg'}">${signed(f.v - f.i)}</td><td class="num">${pct(f.x)}</td></tr>`).join('')}</tbody>
    <tfoot><tr class="total"><td>Total</td><td class="num">${inr(fTot.i)}</td><td class="num">${inr(fTot.v)}</td><td class="num ${fTot.v - fTot.i >= 0 ? 'pos' : 'neg'}">${signed(fTot.v - fTot.i)}</td><td class="num">${pct(xr)}</td></tr></tfoot></table></div>`
      : `<div class="empty" style="padding:20px 8px"><p>${S.holdings.length ? 'No instalments yet. Values appear after your first SIP date.' : 'Add your first fund to a goal.'}</p>${S.holdings.length ? '' : '<a class="btn" href="#goals">Go to goals</a>'}</div>`}</section>
  </div>`;
}

function goalsView() {
  const cache = {};
  const cards = goalsSorted().map(g => {
    const x = C.computeGoal(g, ctx(), cache); const st = status(x.pct); const n = C.goalHoldings(g, ctx()).length;
    return `<a class="goal-card" href="#goal-${g.id}"><div class="card-head"><div><h3>${esc(g.name)}</h3><span class="muted" style="font-size:.78rem">${fmtM(g.goalDate)} · ${n} fund${n === 1 ? '' : 's'}</span></div><span class="chip ${st}">${statusText(x.pct)}</span></div>
    <div class="track"><div class="fill" style="width:${Math.min(x.pct, 1.5) / 1.5 * 100}%;background:var(--${st})"></div><div class="fill now" style="width:${Math.min(x.nowPct, 1.5) / 1.5 * 100}%;background:var(--ink)"></div><div class="tmark"></div></div>
    <div class="kv"><div><small>Value now</small><b>${inr(x.value)}</b></div><div><small>Projected</small><b>${inr(x.projected)}</b></div><div><small>Target</small><b>${inr(x.target)}</b></div>
    <div><small>Monthly SIP</small><b>${inr(x.sip)}</b></div><div><small>XIRR</small><b>${pct(x.xirr)}</b></div><div><small>${x.gap >= 0 ? 'Surplus' : 'Shortfall'}</small><b class="${x.gap >= 0 ? 'pos' : 'neg'}">${inr(Math.abs(x.gap))}</b></div></div></a>`;
  }).join('');
  return topbar('Goals', 'Each goal, the funds behind it, and where it will land', '<button data-act="goal-reorder"><i class="ti ti-arrows-sort" aria-hidden="true"></i>Reorder</button><button data-act="goal-new"><i class="ti ti-plus" aria-hidden="true"></i>Add goal</button>') + `<div class="goal-cards">${cards}</div>`;
}

function goalView(id) {
  const g = goalById(id);
  if (!g) return `<div class="card empty"><h2>Goal not found</h2><a class="btn" href="#goals">Back to goals</a></div>`;
  const x = C.computeGoal(g, ctx()); const st = status(x.pct); const now = todayT();
  const rows = x.rows.map(({ h, c }) => {
    const paused = C.isPaused(h); const ended = h.sipEnd && parse(h.sipEnd) < now; const future = parse(h.sipStart) > now; const lo = C.isLumpOnly(h);
    const stt = lo ? '<span class="chip neutral">Lump sum only</span>' : paused ? '<span class="chip warn">Paused</span>' : ended ? '<span class="chip neutral">Stopped</span>' : future ? `<span class="chip neutral">From ${fmtM(h.sipStart)}</span>` : '<span class="chip good">Active</span>';
    const lumps = S.lumps.filter(l => l.holdingId === h.id);
    const code = String(h.schemeCode); const fd = C.isFD(h);
    if (fd) return `<tr><td>${esc(h.schemeName)}<span class="sub">Fixed deposit · ${(+h.fdRate || 0).toFixed(2)}% ${esc(h.fdCompounding || 'quarterly')}${h.fdMaturity ? ' · matures ' + fmtD(parse(h.fdMaturity)) : ''}</span></td>
      <td class="num">–<span class="sub">FD</span></td><td class="num">${lumps.length}<span class="sub">deposit${lumps.length === 1 ? '' : 's'}</span></td>
      <td class="num">${inr(c.invested)}</td><td class="num">${inr(c.value)}<span class="sub">with interest</span></td>
      <td class="num ${c.gain >= 0 ? 'pos' : 'neg'}">${signed(c.gain)}<span class="sub">${c.invested ? pct(c.abs) : ''}</span></td><td class="num">${pct(c.xirr)}</td>
      <td><div class="actions" style="flex-wrap:nowrap"><button class="btn-sm" data-act="fd-edit" data-id="${h.id}"><i class="ti ti-pencil" aria-hidden="true"></i>Edit</button><button class="btn-sm" data-act="hold-manage" data-id="${h.id}"><i class="ti ti-dots" aria-hidden="true"></i>Manage</button></div></td></tr>`;
    return `<tr><td><a href="#fund-${code}">${esc(shortName(h.schemeName))}</a><span class="sub">${typeOf(code)} · ${(expR(h) * 100).toFixed(1)}% expected · ${stt}</span>${navNote(c, code)}</td>
      <td class="num">${lo ? '–<span class="sub">no SIP</span>' : `${inrFull(C.currentSip(h, now) || C.plannedAmount(h, Math.max(now, parse(h.sipStart))))}<span class="sub">on the ${ordinal(C.paramsAt(h, now).day)}${+h.stepUpPct ? ` · +${h.stepUpPct}%/yr` : ''}</span>`}</td>
      <td class="num">${c.count}${lumps.length ? `<span class="sub">+${lumps.length} lump sum${lumps.length > 1 ? 's' : ''}</span>` : ''}</td>
      <td class="num">${inr(c.invested)}</td><td class="num">${inr(c.value)}<span class="sub">${c.units.toFixed(3)} units</span></td>
      <td class="num ${c.gain >= 0 ? 'pos' : 'neg'}">${signed(c.gain)}<span class="sub">${c.invested ? pct(c.abs) : ''}</span></td><td class="num">${pct(c.xirr)}</td>
      <td><div class="actions" style="flex-wrap:nowrap"><button class="btn-sm" data-act="hold-edit" data-id="${h.id}" aria-label="Edit SIP for ${esc(shortName(h.schemeName))}"><i class="ti ti-pencil" aria-hidden="true"></i>Edit</button><button class="btn-sm" data-act="hold-manage" data-id="${h.id}" aria-label="More actions for ${esc(shortName(h.schemeName))}"><i class="ti ti-dots" aria-hidden="true"></i>Manage</button></div></td></tr>`;
  }).join('');
  const lumps = S.lumps.filter(l => x.rows.some(r => r.h.id === l.holdingId)).sort((a, b) => parse(a.date) - parse(b.date));
  const lumpRows = lumps.map(l => { const h = S.holdings.find(z => z.id === l.holdingId); return `<tr><td>${fmtD(parse(l.date))}<span class="sub">${esc(l.note || '')}</span></td><td>${esc(shortName(h ? h.schemeName : ''))}</td><td class="num">${inrFull(l.amount)}</td><td><div class="actions"><button class="btn-sm" data-act="lump-edit" data-id="${l.id}">Edit</button><button class="btn-sm btn-danger" data-act="lump-del" data-id="${l.id}" aria-label="Delete lump sum"><i class="ti ti-trash" aria-hidden="true"></i></button></div></td></tr>`; }).join('');
  // invested vs value over time
  const allTx = x.rows.flatMap(({ h, c }) => c.txns.map(t => ({ ...t, h, code: String(h.schemeCode) }))).filter(t => t.amount > 0).sort((a, b) => a.t - b.t);
  if (allTx.length) {
    const pts = []; const d = new Date(allTx[0].t); let y = d.getUTCFullYear(), m = d.getUTCMonth();
    for (let i = 0; i < 900; i++) {
      let t = Date.UTC(y, m, dim(y, m)); if (t > now) t = now; let inv = 0, val = 0; const units = {};
      allTx.forEach(tx => { if (tx.t <= t) { inv += tx.amount; if (tx.type === 'FD') val += C.fdValue(tx.h, tx.amount, tx.t, t); else if (tx.navMissing) val += tx.amount; else units[tx.code] = (units[tx.code] || 0) + (tx.units || 0); } });
      Object.entries(units).forEach(([code, u]) => { const nv = C.navAsOf(seriesOf(code), t) || C.navOn(seriesOf(code), t); if (nv) val += u * nv[1]; });
      pts.push({ t, inv, val }); if (t >= now) break; m++; if (m > 11) { m = 0; y++; }
    }
    addChart('gHist', { type: 'line', data: { labels: pts.map(p => new Date(p.t).toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' })), datasets: [{ label: 'Value', data: pts.map(p => Math.round(p.val)), borderColor: css('--accent'), backgroundColor: css('--accent') + '22', fill: true, tension: .2, pointRadius: 0, borderWidth: 2.5 }, { label: 'Invested', data: pts.map(p => Math.round(p.inv)), borderColor: css('--muted'), borderDash: [5, 4], pointRadius: 0, borderWidth: 1.5, stepped: true }] }, options: chartOpts(inr) });
  }
  { // projection
    const yrs = Math.max(1, Math.ceil((x.T - now) / YEAR)); const labels = [], proj = [];
    for (let k = 0; k <= yrs; k++) {
      const T = Math.min(x.T, now + k * YEAR); let v = 0;
      x.rows.forEach(({ h, c }) => { v += C.projectHolding(h, c.value, T, expR(h), now); });
      if (T >= x.T) v += x.carry;
      labels.push(new Date(T).getUTCFullYear()); proj.push(Math.round(v)); if (T >= x.T) break;
    }
    addChart('gProj', { type: 'line', data: { labels, datasets: [{ label: 'Projected', data: proj, borderColor: css('--accent'), backgroundColor: css('--accent') + '22', fill: true, tension: .25, pointRadius: 0, borderWidth: 2.5 }, { label: 'Target', data: proj.map(() => x.target), borderColor: css('--target'), borderDash: [6, 5], pointRadius: 0, borderWidth: 2 }] }, options: chartOpts(inr) });
  }
  const carryName = (goalById(g.carryFromGoalId) || {}).name || '';
  const adv = x.gap >= 0 ? `<div class="advice good">On track: projected ${inr(x.projected)} against ${inr(x.target)}, a surplus of ${inr(x.gap)}.${x.carry ? ` Includes ${inr(x.carry)} carried over from ${esc(carryName)}.` : ''}</div>`
    : `<div class="advice bad">Short by ${inr(-x.gap)}. Add about ${inrFull(x.needed)} a month from next month to close the gap${x.carry ? `, after ${inr(x.carry)} carried over from ${esc(carryName)}` : ''}.</div>`;
  return `<div><a href="#goals" class="btn btn-ghost btn-sm"><i class="ti ti-arrow-left" aria-hidden="true"></i>All goals</a></div>` +
    topbar(esc(g.name) + ` <span class="chip ${st}" style="vertical-align:middle">${statusText(x.pct)}</span>`, `Goal · ${fmtM(g.goalDate)} · ${Math.max(0, (x.T - now) / YEAR).toFixed(1)} years away`, `<button data-act="goal-edit" data-id="${g.id}"><i class="ti ti-pencil" aria-hidden="true"></i>Edit goal</button><button class="btn-danger" data-act="goal-del" data-id="${g.id}"><i class="ti ti-trash" aria-hidden="true"></i>Delete</button>`) + `
  <section class="stats"><div class="stat"><span class="eyebrow">Target</span><span class="v">${inr(x.target)}</span><span class="s">by ${fmtM(g.goalDate)}</span></div>
    <div class="stat"><span class="eyebrow">Value now</span><span class="v">${inr(x.value)}</span><span class="s">invested ${inr(x.invested)}</span></div>
    <div class="stat"><span class="eyebrow">Gain</span><span class="v ${x.gain >= 0 ? 'pos' : 'neg'}">${signed(x.gain)}</span><span class="s">XIRR ${pct(x.xirr)}</span></div>
    <div class="stat"><span class="eyebrow">Projected</span><span class="v">${inr(x.projected)}</span><span class="s">${Math.round(x.pct * 100)}% of target</span></div>
    <div class="stat"><span class="eyebrow">Monthly SIP</span><span class="v">${inr(x.sip)}</span><span class="s">SIPs from ${fmtM(g.sipStartDate)}${+g.stepUpPct ? ` · step-up ${g.stepUpPct}%` : ''}</span></div></section>
  ${adv}
  <section class="card"><div class="card-head"><div><h2>Funds in this goal</h2><span class="muted" style="font-size:.8rem">Total monthly SIP <b class="num" style="color:var(--ink)">${inrFull(x.sip)}</b> across ${x.rows.length} fund${x.rows.length === 1 ? '' : 's'}</span></div><button class="btn-primary" data-act="add-choice" data-goal="${g.id}"><i class="ti ti-plus" aria-hidden="true"></i>Add SIP or lump sum</button></div>
    ${rows ? `<div class="table-wrap"><table><thead><tr><th>Fund</th><th>SIP</th><th>Instalments</th><th>Invested</th><th>Value</th><th>Gain</th><th>XIRR</th><th></th></tr></thead><tbody>${rows}</tbody>
    <tfoot><tr><td>Total</td><td class="num">${inrFull(x.sip)}<span class="sub">a month</span></td><td class="num">${x.rows.reduce((a, r) => a + r.c.count, 0)}</td><td class="num">${inr(x.invested)}</td><td class="num">${inr(x.value)}</td><td class="num ${x.gain >= 0 ? 'pos' : 'neg'}">${signed(x.gain)}<span class="sub">${x.invested ? pct(x.value / x.invested - 1) : ''}</span></td><td class="num">${pct(x.xirr)}</td><td></td></tr></tfoot></table></div>` : '<p class="muted">No funds yet. Use "Add SIP or lump sum" to add your first fund to this goal.</p>'}</section>
  <div class="grid2"><section class="card"><h2>Invested vs value</h2>${allTx.length ? '<div class="chart-box"><canvas id="gHist" aria-label="Invested amount and value over time"></canvas></div>' : '<p class="muted">Appears after the first instalment.</p>'}</section>
    <section class="card"><h2>Projection to ${fmtM(g.goalDate)}</h2><div class="chart-box"><canvas id="gProj" aria-label="Projected corpus against target"></canvas></div></section></div>
  <section class="card"><div class="card-head"><h2>Lump sums</h2></div>${lumpRows ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th>Fund</th><th>Amount</th><th></th></tr></thead><tbody>${lumpRows}</tbody></table></div>` : '<p class="muted">None yet. Use "Add SIP or lump sum", or "Lump sum" on a fund row.</p>'}</section>
  ${g.notes ? `<p class="muted" style="margin:0">${esc(g.notes)}</p>` : ''}`;
}

function fundAgg(code, holdings) {
  const hs = holdings || S.holdings.filter(h => String(h.schemeCode) === String(code));
  let sip = 0, inv = 0, val = 0, units = 0; const flows = []; const goals = []; let navMissing = false; const now = todayT();
  hs.forEach(h => {
    const c = C.computeHolding(h, ctx()); sip += C.currentSip(h, now); inv += c.invested; val += c.value; units += c.units; navMissing = navMissing || c.navMissing;
    c.txns.filter(x => x.amount > 0).forEach(x => flows.push({ t: x.t, a: -x.amount }));
    const g = goalById(h.goalId); if (g && !goals.includes(g)) goals.push(g);
  });
  if (val > 0) flows.push({ t: now, a: val });
  return { sip, inv, val, gain: val - inv, units, xirr: C.xirr(flows), goals, navMissing };
}
function fundsView() {
  const cards = codes().map(code => {
    const a = fundAgg(code); const s = seriesOf(code); const lt = s.length ? s[s.length - 1] : null; const err = S.fundErr[code];
    return `<a class="goal-card" href="#fund-${code}"><div class="card-head"><div><h3>${esc(shortName(fundName(code)))}</h3><span class="muted" style="font-size:.78rem">${typeOf(code)}</span></div>${err ? `<span class="src demo">NAV error</span>` : lt ? '<span class="src live">Live NAV</span>' : '<span class="src demo">NAV pending</span>'}</div>
    <div><span class="eyebrow">Total monthly SIP</span><div class="fund-sip"><b>${inrFull(a.sip)}</b><span class="muted" style="font-size:.8rem">one SIP of this amount each month</span></div></div>
    <div class="goal-links">Goals: ${a.goals.map(g => esc(g.name)).join(' · ') || 'none'}</div>
    <div class="kv"><div><small>Value</small><b>${inr(a.val)}</b></div><div><small>Gain</small><b class="${a.gain >= 0 ? 'pos' : 'neg'}">${signed(a.gain)}</b></div><div><small>XIRR</small><b>${pct(a.xirr)}</b></div></div>
    ${err ? `<span class="fund-err">Last refresh failed (${esc(err)}). Showing the previous NAV.</span>` : ''}
    <div class="fine"><span>NAV <b>${lt ? '₹' + lt[1].toFixed(2) : '–'}</b></span><span>1Y <b>${pct(C.cagr(s, 1))}</b></span><span>3Y <b>${pct(C.cagr(s, 3))}</b></span><span>5Y <b>${pct(C.cagr(s, 5))}</b></span><span>Invested <b>${inr(a.inv)}</b></span></div></a>`;
  }).join('');
  return topbar('Funds', 'Every fund across your goals') + (cards ? `<div class="goal-cards">${cards}</div>` : `<div class="card empty"><i class="ti ti-chart-line" style="font-size:36px;color:var(--accent)" aria-hidden="true"></i><h2>No funds yet</h2><p>Add your first fund to a goal. Open a goal and choose "Add SIP or lump sum".</p><a class="btn btn-primary" href="#goals">Go to goals</a></div>`);
}
function fundView(code) {
  const hs = S.holdings.filter(h => String(h.schemeCode) === String(code));
  if (!hs.length) return `<div class="card empty"><h2>Fund not found</h2><a class="btn" href="#funds">Back to funds</a></div>`;
  const s = seriesOf(code); const lt = s.length ? s[s.length - 1] : null; const now = todayT();
  if (lt) {
    const from = lt[0] - 3 * YEAR; const pts = s.filter(p => p[0] >= from).filter((p, i, arr) => i % 3 === 0 || i === arr.length - 1);
    addChart('fNav', { type: 'line', data: { labels: pts.map(p => new Date(p[0]).toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' })), datasets: [{ label: 'NAV', data: pts.map(p => p[1]), borderColor: css('--accent'), backgroundColor: css('--accent') + '22', fill: true, pointRadius: 0, borderWidth: 2, tension: .1 }] }, options: chartOpts(v => '₹' + (+v).toFixed(2)) });
  }
  const rows = hs.map(h => { const c = C.computeHolding(h, ctx()); const g = goalById(h.goalId) || { id: '', name: '(no goal)' }; return `<tr><td><a href="#goal-${g.id}">${esc(g.name)}</a></td><td class="num">${C.isLumpOnly(h) ? '–' : inrFull(C.currentSip(h, now))}</td><td class="num">${c.count}</td><td class="num">${inr(c.invested)}</td><td class="num">${inr(c.value)}</td><td class="num ${c.gain >= 0 ? 'pos' : 'neg'}">${signed(c.gain)}</td><td class="num">${pct(c.xirr)}</td></tr>`; }).join('');
  const a = fundAgg(code); const count = hs.reduce((t, h) => t + C.computeHolding(h, ctx()).count, 0);
  return `<div><a href="#funds" class="btn btn-ghost btn-sm"><i class="ti ti-arrow-left" aria-hidden="true"></i>All funds</a></div>` + topbar(esc(shortName(fundName(code))), `${typeOf(code)} · AMFI code ${esc(code)}`) + `
  <p class="goal-links" style="margin:0">Goals linked: ${a.goals.map(g => `<a href="#goal-${g.id}">${esc(g.name)}</a>`).join(' · ')}</p>
  <section class="stats"><div class="stat" style="border-color:var(--accent)"><span class="eyebrow">Total monthly SIP</span><span class="v">${inrFull(a.sip)}</span><span class="s">one SIP each month, split across ${a.goals.length} goal${a.goals.length === 1 ? '' : 's'}</span></div>
  <div class="stat"><span class="eyebrow">Value</span><span class="v">${inr(a.val)}</span><span class="s">invested ${inr(a.inv)}</span></div>
  <div class="stat"><span class="eyebrow">Gain</span><span class="v ${a.gain >= 0 ? 'pos' : 'neg'}">${signed(a.gain)}</span><span class="s">${a.inv ? pct(a.val / a.inv - 1) + ' absolute' : '–'}</span></div>
  <div class="stat"><span class="eyebrow">XIRR</span><span class="v">${pct(a.xirr)}</span><span class="s">annualised</span></div></section>
  <div class="fine" style="border-top:none;padding-top:0"><span>Latest NAV <b>${lt ? '₹' + lt[1].toFixed(4) : '–'}</b>${lt ? ` (${fmtD(lt[0])})` : ''}</span><span>1Y <b>${pct(C.cagr(s, 1))}</b></span><span>3Y CAGR <b>${pct(C.cagr(s, 3))}</b></span><span>5Y CAGR <b>${pct(C.cagr(s, 5))}</b></span><span>Expected for projections <b>${(expR(hs[0]) * 100).toFixed(1)}%</b></span><span>Units <b>${a.units.toFixed(3)}</b></span></div>
  <section class="card"><h2>NAV, last 3 years</h2>${lt ? '<div class="chart-box"><canvas id="fNav" aria-label="NAV history"></canvas></div>' : '<p class="muted">NAV not loaded yet. Tap Refresh.</p>'}</section>
  <section class="card"><h2>Goals using this fund</h2><div class="table-wrap"><table><thead><tr><th>Goal</th><th>SIP now</th><th>Instalments</th><th>Invested</th><th>Value</th><th>Gain</th><th>XIRR</th></tr></thead><tbody>${rows}</tbody>
  <tfoot><tr><td>Total</td><td class="num">${inrFull(a.sip)}</td><td class="num">${count}</td><td class="num">${inr(a.inv)}</td><td class="num">${inr(a.val)}</td><td class="num ${a.gain >= 0 ? 'pos' : 'neg'}">${signed(a.gain)}</td><td class="num">${pct(a.xirr)}</td></tr></tfoot></table></div></section>`;
}

let ledgerFilter = { goal: '', fund: '', type: '' };
function ledgerRows() {
  const groups = {}; const lumps = [];
  S.holdings.forEach(h => {
    const g = goalById(h.goalId); if (!g) return; const code = String(h.schemeCode);
    C.computeHolding(h, ctx()).txns.forEach(t => {
      if (t.type !== 'SIP') { lumps.push({ ...t, code, parts: [{ g, amount: t.amount }] }); return; }
      const k = code + '|' + iso(t.t);
      const G = groups[k] || (groups[k] = { t: t.t, type: 'SIP', code, amount: 0, planned: 0, units: 0, nav: null, navDate: null, parts: [] });
      G.amount += t.amount; G.planned += t.planned; G.units += t.units || 0; if (t.nav) { G.nav = t.nav; G.navDate = t.navDate; }
      G.parts.push({ g, h, amount: t.amount, planned: t.planned, key: t.key, skipped: t.skipped, changed: t.changed, t: t.t });
    });
  });
  return [...Object.values(groups), ...lumps];
}
function ledgerView() {
  let rows = ledgerRows();
  rows = rows.filter(r => (!ledgerFilter.goal || r.parts.some(p => p.g.id === ledgerFilter.goal)) && (!ledgerFilter.fund || r.code === ledgerFilter.fund) && (!ledgerFilter.type || r.type === ledgerFilter.type)).sort((a, b) => b.t - a.t || a.code.localeCompare(b.code));
  const total = rows.reduce((a, r) => a + r.amount, 0);
  const body = rows.slice(0, 600).map(r => {
    const allSkip = r.type === 'SIP' && r.parts.every(p => p.skipped); const anyOv = r.type === 'SIP' && r.parts.some(p => p.skipped || p.changed);
    const keys = r.type === 'SIP' ? r.parts.map(p => p.key).join(',') : '';
    const split = r.parts.map(p => `${esc(p.g.name)} ${p.skipped ? 'skipped' : inrFull(p.amount)}`).join(' · ');
    return `<tr><td>${fmtD(r.t)}</td><td style="text-align:left">${esc(shortName(fundName(r.code)))}</td><td>${r.type}${allSkip ? ' <span class="chip neutral">Skipped</span>' : anyOv ? ' <span class="chip warn">Changed</span>' : ''}</td>
    <td class="num">${allSkip ? '<s>' + inrFull(r.planned) + '</s>' : inrFull(r.amount)}</td><td style="text-align:left;white-space:normal;min-width:180px"><span class="sub" style="font-size:.76rem">${split}</span></td>
    <td class="num">${r.nav ? '₹' + r.nav.toFixed(4) : '–'}${r.navDate && r.navDate !== r.t ? `<span class="sub">NAV of ${fmtD(r.navDate)}</span>` : ''}</td><td class="num">${r.units ? r.units.toFixed(4) : '–'}</td>
    <td>${r.type === 'SIP' ? `<div class="actions" style="flex-wrap:nowrap">${anyOv ? `<button class="btn-sm" data-act="ov-clear" data-keys="${keys}">Undo</button>` : `<button class="btn-sm" data-act="ov-skip" data-keys="${keys}">Mark skipped</button><button class="btn-sm" data-act="ov-amount" data-keys="${keys}" data-planned="${r.parts.map(p => Math.round(p.planned)).join(',')}" data-amt="${Math.round(r.amount)}">Change amount</button>`}</div>` : `<div class="actions"><button class="btn-sm" data-act="lump-edit" data-id="${r.lumpId}">Edit</button></div>`}</td></tr>`;
  }).join('');
  return topbar('Transactions', 'One SIP per fund per date, as it appears in your bank and fund statements') + `
  <section class="card"><div class="filters">
    <div class="field"><label for="lfGoal">Goal</label><select id="lfGoal" data-lf="goal"><option value="">All goals</option>${goalsSorted().map(g => `<option value="${g.id}" ${ledgerFilter.goal === g.id ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></div>
    <div class="field"><label for="lfFund">Fund</label><select id="lfFund" data-lf="fund"><option value="">All funds</option>${allCodes().map(f => `<option value="${f}" ${ledgerFilter.fund === f ? 'selected' : ''}>${esc(shortName(fundName(f)))}</option>`).join('')}</select></div>
    <div class="field"><label for="lfType">Type</label><select id="lfType" data-lf="type"><option value="">All</option><option ${ledgerFilter.type === 'SIP' ? 'selected' : ''}>SIP</option><option ${ledgerFilter.type === 'Lump sum' ? 'selected' : ''}>Lump sum</option><option ${ledgerFilter.type === 'FD' ? 'selected' : ''}>FD</option></select></div>
    <div class="stat" style="margin-left:auto"><span class="eyebrow">${rows.length} transactions</span><span class="v" style="font-size:1rem">${inrFull(total)}</span></div></div>
  ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Date</th><th style="text-align:left">Fund</th><th>Type</th><th>Amount</th><th style="text-align:left">Split across goals</th><th>NAV</th><th>Units</th><th></th></tr></thead><tbody>${body}</tbody></table></div>` : `<div class="empty" style="padding:20px 8px"><p>${S.holdings.length ? 'No transactions yet. They appear from each SIP\u2019s first date.' : 'Add your first fund to a goal. Transactions then appear from each SIP\u2019s first date.'}</p></div>`}
  <p class="muted" style="font-size:.76rem;margin:0">Each SIP row is the single amount debited for that fund on that date. The split shows how it is allocated to your goals for tracking. Changing an amount spreads the new total across goals in the same proportions. FD rows are deposits; their value includes interest. If a SIP date falls on a holiday, the next available NAV is used. Units include 0.005% stamp duty${S.settings.stampDuty === false ? ' (turned off)' : ''}.</p></section>`;
}

let planDraft = {};
function plannerView() {
  const cache = {}; const now = todayT();
  const rows = goalsSorted().map(g => {
    const x = C.computeGoal(g, ctx(), cache); const draft = planDraft[g.id] ?? Math.round(x.sip);
    const delta = draft - x.sip; const proj = x.projected + delta * x.unit; const gap = proj - x.target; const p = x.target ? proj / x.target : 0; const st = status(p);
    return `<tr><td><a href="#goal-${g.id}">${esc(g.name)}</a><span class="sub">${fmtM(g.goalDate)}</span></td><td class="num">${inrFull(x.sip)}</td>
      <td><input id="plan-${g.id}" type="number" min="0" step="500" value="${draft}" data-plan="${g.id}" aria-label="What-if monthly SIP for ${esc(g.name)}" style="width:110px"></td>
      <td class="num">${inr(proj)}</td><td class="num">${inr(x.target)}</td><td class="num ${gap >= 0 ? 'pos' : 'neg'}">${signed(gap)}</td><td><span class="chip ${st}">${Math.round(p * 100)}%</span></td>
      <td>${Math.round(delta) ? `<button class="btn-sm" data-act="plan-apply" data-id="${g.id}" data-amt="${draft}">Apply</button>` : ''}</td></tr>`;
  }).join('');
  const tot = S.goals.reduce((a, g) => a + (planDraft[g.id] ?? Math.round(C.computeGoal(g, ctx(), cache).sip)), 0);
  return topbar('Planner', 'Try different monthly SIPs before you change them') + `
  <section class="card"><div class="filters"><div class="field"><label for="scen">Return scenario</label><select id="scen" data-setting="scenario">${Object.entries(C.SCENARIOS).map(([k, v]) => `<option value="${k}" ${S.settings.scenario === k ? 'selected' : ''}>${v.label}${k === 'cautious' ? ' (equity −2%)' : k === 'optimistic' ? ' (equity +2%)' : ''}</option>`).join('')}</select></div>
    <div class="stat" style="margin-left:auto"><span class="eyebrow">What-if total SIP</span><span class="v" style="font-size:1rem">${inrFull(tot)} a month</span></div></div>
  <div class="table-wrap"><table><thead><tr><th>Goal</th><th>SIP now</th><th>What-if SIP</th><th>Projected</th><th>Target</th><th>Gap</th><th>Funded</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
  <p class="muted" style="font-size:.76rem;margin:0">Starts from live current values. The difference from today's SIP is added flat from next month at the goal's blended expected return. "Apply" spreads the new amount across the goal's active funds in their current proportions, effective next month.</p>
  <div class="actions" style="justify-content:flex-start"><button data-act="plan-reset">Reset what-if values</button></div></section>`;
}

function themePref() { try { return localStorage.getItem('gft-theme') || 'system'; } catch (e) { return 'system'; } }
function applyTheme() { const t = themePref(); if (t === 'system') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t); }
function dataView() {
  const cs = codes();
  return topbar('Data and settings', 'Backups, assumptions and account') + `
  <div class="grid2"><section class="card"><h2>Backup</h2><p class="muted" style="margin:0">Your data syncs to your account automatically. Also download a JSON backup once a month and keep it safe.</p>
    <div class="actions" style="justify-content:flex-start"><button data-act="export"><i class="ti ti-download" aria-hidden="true"></i>Export JSON</button><button data-act="export-csv"><i class="ti ti-file-spreadsheet" aria-hidden="true"></i>Export ledger CSV</button>
    <label class="btn" for="importFile" style="color:var(--ink);font-size:inherit"><i class="ti ti-upload" aria-hidden="true"></i>Import JSON</label><input id="importFile" type="file" accept="application/json,.json" hidden></div></section>
  <section class="card"><h2>Assumptions</h2><div class="form-grid">
    <div class="field"><label for="setScen">Return scenario</label><select id="setScen" data-setting="scenario">${Object.entries(C.SCENARIOS).map(([k, v]) => `<option value="${k}" ${S.settings.scenario === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select></div>
    <div class="field"><label for="setCarry">Carry-over growth, education to marriage (%)</label><input id="setCarry" type="number" step="0.5" value="${S.settings.carryRate}" data-setting="carryRate"></div>
    <div class="field"><label for="setTheme">Theme</label><select id="setTheme" data-theme-pref><option value="system" ${themePref() === 'system' ? 'selected' : ''}>Match device</option><option value="light" ${themePref() === 'light' ? 'selected' : ''}>Light</option><option value="dark" ${themePref() === 'dark' ? 'selected' : ''}>Dark</option></select></div>
    <div class="field full" style="flex-direction:row;gap:8px;align-items:center"><input id="setStamp" type="checkbox" ${S.settings.stampDuty !== false ? 'checked' : ''} data-setting="stampDuty"><label for="setStamp" style="font-size:.85rem;color:var(--ink)">Deduct 0.005% stamp duty on each purchase</label></div></div></section></div>
  <section class="card"><h2>Expected return per fund</h2><p class="muted" style="margin:0">Used only for projections. Actual values always come from NAVs. New funds default by type: arbitrage 7%, liquid 6.5%, index 11%, flexi cap 12%, mid and small cap 13%, international index 11%.</p>
    ${cs.length ? `<div class="table-wrap"><table><thead><tr><th>Fund</th><th>Type</th><th>Expected % a year</th></tr></thead><tbody>${cs.map(f => `<tr><td>${esc(shortName(fundName(f)))}</td><td>${typeOf(f)}</td><td><input id="ret-${f}" type="number" step="0.5" value="${baseReturn(f)}" data-ret="${f}" aria-label="Expected return for ${esc(shortName(fundName(f)))}" style="width:90px"></td></tr>`).join('')}</tbody></table></div>` : '<p class="muted" style="margin:0">Add your first fund to a goal to set its expected return here.</p>'}</section>
  <section class="card"><h2>Start over</h2><div class="actions" style="justify-content:flex-start"><button data-act="seed-plan">Load my 8 goals</button><button class="btn-danger" data-act="wipe">Clear all data</button><button data-act="signout"><i class="ti ti-logout" aria-hidden="true"></i>Sign out</button></div>
    <p class="muted" style="font-size:.76rem;margin:0">Signed in as ${esc(S.user.email)}${store.mode === 'local' ? ' (local test mode)' : ''}. "Load my 8 goals" loads goals only, never funds.</p></section>`;
}

/* ---------- dialogs ---------- */
let dlgSubmit = null;
function openDlg(title, body, { submitLabel = 'Save', danger = false, onSubmit, noFooter } = {}) {
  $('#dlgTitle').textContent = title; $('#dlgBody').innerHTML = body + '<div class="err" id="dlgErr" role="alert"></div>';
  $('#dlgFoot').innerHTML = noFooter ? '' : `<button type="button" id="dlgCancel">Cancel</button><button type="submit" class="${danger ? 'btn-danger' : 'btn-primary'}">${submitLabel}</button>`;
  dlgSubmit = onSubmit; const d = $('#dlg'); if (!d.open) d.showModal();
  const f = d.querySelector('.dlg-body input:not([type=hidden]),.dlg-body select,.dlg-body textarea'); if (f) f.focus();
  const c = $('#dlgCancel'); if (c) c.onclick = () => d.close();
}
function dlgErr(m) { $('#dlgErr').textContent = m; return false; }
function closeDlg() { const d = $('#dlg'); if (d.open) d.close(); }
function confirmDlg(title, msg, label, fn) { openDlg(title, `<p style="margin:0">${msg}</p>`, { submitLabel: label, danger: true, onSubmit: () => { fn(); return true; } }); }
function val(id) { const el = document.getElementById(id); return el ? el.value.trim() : ''; }

function goalForm(g) {
  g = g || { name: '', targetAmount: '', goalDate: '', sipStartDate: iso(todayT()).slice(0, 7), stepUpPct: 0, priority: S.goals.length + 1, notes: '', carryFromGoalId: '' };
  return `<div class="form-grid"><div class="field full"><label for="fgName">Goal name</label><input id="fgName" value="${esc(g.name)}" placeholder="Child 1 education"></div>
  <div class="field"><label for="fgTarget">Target amount (₹)</label><input id="fgTarget" type="number" min="1" step="1000" value="${g.targetAmount}"></div>
  <div class="field"><label for="fgDate">Goal date</label><input id="fgDate" type="month" value="${g.goalDate}"></div>
  <div class="field"><label for="fgStart">SIP start</label><input id="fgStart" type="month" value="${g.sipStartDate || ''}"></div>
  <div class="field"><label for="fgStep">Yearly step-up (%)</label><input id="fgStep" type="number" min="0" max="50" step="1" value="${g.stepUpPct}"></div>
  <div class="field"><label for="fgPri">Priority (1 = highest)</label><input id="fgPri" type="number" min="1" step="1" value="${g.priority}"></div>
  <div class="field"><label for="fgCarry">Add surplus from goal</label><select id="fgCarry"><option value="">None</option>${goalsSorted().filter(x => x.id !== g.id).map(x => `<option value="${x.id}" ${g.carryFromGoalId === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
  <div class="field full"><label for="fgNotes">Notes</label><textarea id="fgNotes" rows="2">${esc(g.notes)}</textarea></div></div>
  <p class="muted" style="font-size:.76rem;margin:0">SIP start and step-up here are the defaults for new funds you add to this goal.</p>`;
}
function readGoal() {
  const name = val('fgName'), targetAmount = +val('fgTarget'), goalDate = val('fgDate'), sipStartDate = val('fgStart');
  if (!name) return dlgErr('Enter a goal name.'); if (!(targetAmount > 0)) return dlgErr('Enter a target amount above zero.');
  if (!/^\d{4}-\d{2}$/.test(goalDate)) return dlgErr('Choose a goal date (month and year).'); if (!/^\d{4}-\d{2}$/.test(sipStartDate)) return dlgErr('Choose a SIP start month.');
  return { name, targetAmount, goalDate, sipStartDate, stepUpPct: +val('fgStep') || 0, priority: +val('fgPri') || 1, carryFromGoalId: val('fgCarry'), notes: val('fgNotes') };
}
function fundSearchField(h, hint) {
  return `<div class="field full"><label for="fhSearch">Fund</label><input id="fhSearch" value="${esc(h && h.schemeName ? shortName(h.schemeName) : '')}" placeholder="Search a fund, for example HDFC Flexi" autocomplete="off">
    <input type="hidden" id="fhFund" value="${esc(h ? h.schemeName || '' : '')}"><input type="hidden" id="fhCode" value="${esc(h ? h.schemeCode || '' : '')}">
    <div class="search-results" id="fhResults" hidden></div><span class="muted" style="font-size:.75rem" id="fhPicked">${h && h.schemeName ? 'Selected: ' + esc(h.schemeName) : esc(hint || 'Type at least 3 letters. Searches live AMFI data.')}</span></div>`;
}
function holdForm(h, goalId) {
  const g = goalById(h ? h.goalId : goalId);
  const start = g && g.sipStartDate ? (parse(g.sipStartDate + '-06') < todayT() ? iso(todayT() + 7 * DAY).slice(0, 7) : g.sipStartDate) + '-06' : iso(todayT()).slice(0, 7) + '-06';
  h = h || { schemeName: '', schemeCode: '', sipAmount: '', sipDay: 6, sipStart: start, sipEnd: '', stepUpPct: g ? g.stepUpPct : 0, plan: 'Direct' };
  return `<div class="form-grid">${fundSearchField(h)}
  <div class="field"><label for="fhAmt">Monthly SIP (₹)</label><input id="fhAmt" type="number" min="0" step="500" value="${h.sipAmount}"></div>
  <div class="field"><label for="fhDay">SIP day of month</label><input id="fhDay" type="number" min="1" max="28" step="1" value="${h.sipDay}"></div>
  <div class="field"><label for="fhStart">SIP start date</label><input id="fhStart" type="date" value="${h.sipStart}"></div>
  <div class="field"><label for="fhEnd">SIP end date (optional)</label><input id="fhEnd" type="date" value="${h.sipEnd || ''}"></div>
  <div class="field"><label for="fhStep">Yearly step-up (%)</label><input id="fhStep" type="number" min="0" max="50" step="1" value="${h.stepUpPct}"></div>
  <div class="field"><label for="fhPlan">Plan</label><select id="fhPlan"><option ${h.plan !== 'Regular' ? 'selected' : ''}>Direct</option><option ${h.plan === 'Regular' ? 'selected' : ''}>Regular</option></select></div></div>`;
}
let searchTimer = null, searchSeq = 0, pickInfo = {};
const OLD_RX = /z-old|\bupto\b|renamed|institutional|super inst|\bplan [abc]\b|matured|\bfmp\b|fixed maturity|\bseries\b|interval|closed|segregated/i;
function rankScheme(n) { return (/direct/i.test(n) ? 4 : 0) + (/growth/i.test(n) ? 2 : 0) - (OLD_RX.test(n) ? 20 : 0); }
// mfapi.in sometimes hangs on a query. Try the text as typed and with " fund" added, in parallel,
// each with a short timeout and one retry, and show whatever comes back first.
async function searchOnce(q) {
  const url = MFAPI + 'search?q=' + encodeURIComponent(q);
  try { return await fetchJSON(url, 6000); } catch (e) { return await fetchJSON(url, 8000); }
}
function wireFundSearch() {
  const inp = $('#fhSearch'); if (!inp) return;
  inp.addEventListener('input', () => {
    clearTimeout(searchTimer); const q = inp.value.trim(); const box = $('#fhResults');
    $('#fhFund').value = ''; $('#fhCode').value = ''; $('#fhPicked').textContent = 'Pick a fund from the list.';
    box.innerHTML = ''; box.hidden = true; // drop results of the previous text
    if (q.length < 3) return;
    if (!navigator.onLine) { $('#fhPicked').textContent = 'You are offline. Fund search needs an internet connection.'; return; }
    const seq = ++searchSeq;
    searchTimer = setTimeout(() => {
      $('#fhPicked').textContent = 'Searching…';
      if (/^\d{5,6}$/.test(q)) { // AMFI scheme code typed directly
        fetchJSON(MFAPI + q + '/latest/', 8000).then(j => { if (seq !== searchSeq) return; const n = j && j.meta && j.meta.scheme_name; if (n) { showResults([{ schemeCode: +q, schemeName: n }]); $('#fhPicked').textContent = 'Pick the fund from the list.'; } else $('#fhPicked').textContent = 'No scheme with that AMFI code.'; })
          .catch(() => { if (seq === searchSeq) $('#fhPicked').textContent = 'mfapi.in did not answer. Try again in a moment.'; });
        return;
      }
      const variants = [q]; if (!/\bfunds?\b/i.test(q)) variants.push(q + ' fund');
      const found = new Map(); let pending = variants.length, failed = 0;
      const update = () => {
        if (seq !== searchSeq) return;
        const list = [...found.values()].filter(x => !/idcw|dividend|bonus|payout|reinvest/i.test(x.schemeName))
          .sort((a, b) => rankScheme(b.schemeName) - rankScheme(a.schemeName) || a.schemeName.localeCompare(b.schemeName)).slice(0, 30);
        showResults(list);
        if (list.length) $('#fhPicked').textContent = pending ? 'Pick a fund from the list. Still searching…' : 'Pick a fund from the list. Look for "Direct Plan - Growth".';
        else if (!pending) $('#fhPicked').textContent = failed === variants.length ? 'mfapi.in (the free NAV service) did not answer in time. Wait a few seconds and type again, or add "fund", for example "sbi liquid fund".' : 'No growth plans found. Try different words, for example "sbi liquid fund", or type the 6-digit AMFI code.';
      };
      variants.forEach(v => searchOnce(v).then(res => { (Array.isArray(res) ? res : []).forEach(x => found.set(String(x.schemeCode), x)); })
        .catch(() => { failed++; }).finally(() => { pending--; update(); }));
    }, 350);
  });
}
function showResults(list) {
  const box = $('#fhResults'); if (!box) return; box.hidden = !list.length;
  box.innerHTML = list.map((x, i) => `<button type="button" data-pick="${i}">${esc(x.schemeName)} <span class="muted num" style="font-size:.72rem">${x.schemeCode}</span>${OLD_RX.test(x.schemeName) ? ' <span class="chip neutral">likely closed</span>' : ''}</button>`).join('');
  box.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => {
    const x = list[+b.dataset.pick]; const code = String(x.schemeCode);
    $('#fhFund').value = x.schemeName; $('#fhCode').value = code; $('#fhSearch').value = shortName(x.schemeName);
    box.hidden = true; const pl = $('#fhPlan'); if (pl) pl.value = C.planOf(x.schemeName);
    checkScheme(code, x.schemeName);
  });
}
// Confirm the picked scheme is still publishing NAVs, so closed or merged schemes can't be added by mistake.
function checkScheme(code, name) {
  const msg = $('#fhPicked'); pickInfo[code] = { state: 'checking' };
  msg.textContent = 'Selected: ' + name + '. Checking latest NAV…';
  fetchJSON(MFAPI + encodeURIComponent(code) + '/latest/', 8000).then(j => {
    const d = j && j.data && j.data[0]; if (!d) throw new Error('no data');
    const [dd, mm, yy] = d.date.split('-').map(Number); const t = Date.UTC(yy, mm - 1, dd);
    const stale = (todayT() - t) / DAY > STALE_DAYS;
    pickInfo[code] = { state: stale ? 'closed' : 'ok', date: t, nav: +d.nav, category: j.meta && j.meta.scheme_category };
    if ($('#fhCode') && $('#fhCode').value === code) {
      msg.innerHTML = stale ? `<span class="neg">This scheme stopped publishing NAVs on ${fmtD(t)}. It is closed or merged. Pick the current plan instead.</span>`
        : `Selected: ${esc(name)}. Latest NAV ₹${(+d.nav).toFixed(4)} on ${fmtD(t)}.`;
    }
  }).catch(() => { pickInfo[code] = { state: 'unknown' }; if ($('#fhCode') && $('#fhCode').value === code) msg.textContent = 'Selected: ' + name + '. Could not check the latest NAV right now; you can still save.'; });
}
function pickBlocked(code) { return pickInfo[code] && pickInfo[code].state === 'closed' ? 'This scheme is closed or merged (no NAV for over 30 days). Search again and pick the current plan.' : null; }
function readHold() {
  const schemeName = val('fhFund'), schemeCode = val('fhCode'), amt = +val('fhAmt'), day = +val('fhDay'), start = val('fhStart'), end = val('fhEnd');
  if (!schemeName || !schemeCode) return dlgErr('Search and pick a fund from the list.');
  if (pickBlocked(schemeCode)) return dlgErr(pickBlocked(schemeCode));
  if (!(amt >= 0) || val('fhAmt') === '') return dlgErr('Enter a monthly SIP amount.');
  if (!(day >= 1 && day <= 28) || !Number.isInteger(day)) return dlgErr('SIP day must be a whole number from 1 to 28.');
  if (!start) return dlgErr('Choose a SIP start date.'); if (end && parse(end) < parse(start)) return dlgErr('End date must be after the start date.');
  return { schemeName, schemeCode: String(schemeCode), sipAmount: amt, sipDay: day, sipStart: start, sipEnd: end, stepUpPct: +val('fhStep') || 0, plan: val('fhPlan') || C.planOf(schemeName) };
}
function fdForm(h, withDeposit) {
  h = h || { schemeName: '', fdRate: '', fdCompounding: 'quarterly', fdMaturity: '' };
  const opt = (v, l) => `<option value="${v}" ${ (h.fdCompounding || 'quarterly') === v ? 'selected' : ''}>${l}</option>`;
  return `<div class="form-grid"><div class="field full"><label for="fdName">Bank and FD name</label><input id="fdName" value="${esc(h.schemeName)}" placeholder="SBI FD, 2 years"></div>
  ${withDeposit ? `<div class="field"><label for="flAmt">Amount deposited (₹)</label><input id="flAmt" type="number" min="1" step="1000"></div><div class="field"><label for="flDate">Start date</label><input id="flDate" type="date" value="${iso(todayT())}"></div>` : ''}
  <div class="field"><label for="fdRate">Interest rate (% a year)</label><input id="fdRate" type="number" min="0" max="20" step="0.05" value="${h.fdRate}"></div>
  <div class="field"><label for="fdComp">Interest compounding</label><select id="fdComp">${opt('quarterly', 'Quarterly (most banks)')}${opt('monthly', 'Monthly')}${opt('halfyearly', 'Half-yearly')}${opt('yearly', 'Yearly')}${opt('simple', 'Simple interest (no compounding)')}</select></div>
  <div class="field"><label for="fdMat">Maturity date (optional)</label><input id="fdMat" type="date" value="${h.fdMaturity || ''}"></div>
  ${withDeposit ? '<div class="field full"><label for="flNote">Note (optional)</label><input id="flNote" placeholder="FD receipt or account nickname"></div>' : ''}</div>
  <p class="muted" style="font-size:.76rem;margin:0">Value = deposit plus interest earned so far, compounded as chosen. Interest stops at maturity. Projections grow it at this rate to the goal date, before tax. Do not enter account or receipt numbers.</p>`;
}
function readFD() {
  const name = val('fdName'), rate = +val('fdRate'), mat = val('fdMat');
  if (!name) return dlgErr('Enter a name for this FD, for example "SBI FD 2 years".');
  if (val('fdRate') === '' || !(rate >= 0 && rate <= 20)) return dlgErr('Enter the interest rate, for example 7.1.');
  return { schemeName: name, fdRate: rate, fdCompounding: val('fdComp') || 'quarterly', fdMaturity: mat };
}
function lumpForm(l, h) {
  return `<p class="muted" style="margin:0">${esc(shortName(h.schemeName))}</p><div class="form-grid"><div class="field"><label for="flDate">Date</label><input id="flDate" type="date" value="${l.date}"></div>
  <div class="field"><label for="flAmt">Amount (₹)</label><input id="flAmt" type="number" min="1" step="1000" value="${l.amount}"></div><div class="field full"><label for="flNote">Note (optional)</label><input id="flNote" value="${esc(l.note || '')}" placeholder="Annual bonus"></div></div>`;
}
function readLump() {
  const date = val('flDate'), amount = +val('flAmt');
  if (!date) return dlgErr('Choose a date.'); if (parse(date) > todayT()) return dlgErr('Use today or an earlier date.'); if (!(amount > 0)) return dlgErr('Enter an amount above zero.');
  return { date, amount, note: val('flNote') };
}
function findHolding(id) { return S.holdings.find(x => x.id === id); }
function afterNewFund(code) { if (!S.nav[code] && navigator.onLine) refreshNavs([code]); }
function holdingDeleteOps(h) {
  return [delOp('holdings', h.id), ...S.lumps.filter(l => l.holdingId === h.id).map(l => delOp('lumpsums', l.id)), ...S.overrideDocs.filter(o => o.holdingId === h.id).map(o => delOp('overrides', o.id))];
}
function download(name, text, type) { const b = new Blob([text], { type }); const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); toast('Downloaded ' + name); }
function wipeOps() {
  return [...S.goals.map(g => delOp('goals', g.id)), ...S.holdings.map(h => delOp('holdings', h.id)), ...S.lumps.map(l => delOp('lumpsums', l.id)), ...S.overrideDocs.map(o => delOp('overrides', o.id))];
}
function seedOps() {
  const ids = {}; C.SEED_GOALS.forEach(g => { ids[g.key] = store.newId(); });
  return C.SEED_GOALS.map((g, i) => ({ type: 'set', coll: 'goals', id: ids[g.key], data: { name: g.name, targetAmount: g.targetAmount, goalDate: g.goalDate, sipStartDate: g.sipStartDate, stepUpPct: g.stepUpPct, priority: i + 1, notes: g.notes, carryFromGoalId: g.carryKey ? ids[g.carryKey] : '', createdAt: Date.now() } }));
}
const keysOf = el => (el.dataset.keys || '').split(',').filter(Boolean);
function ovDocFromKey(k, data) { const [holdingId, instalmentDate] = k.split('|'); return { type: 'set', coll: 'overrides', id: holdingId + '_' + instalmentDate, data: { holdingId, instalmentDate, ...data } }; }

/* ---------- actions ---------- */
const ACT = {
  refresh: () => refreshNavs(),
  'login-mode': el => { loginMode = el.dataset.mode; render(); },
  signout: () => store.signOutUser(),
  google: async () => { try { await store.google(); } catch (e) { const er = $('#lgErr'); if (er) er.textContent = e.message; } },
  'seed-plan': () => {
    const go = async () => { await save([...wipeOps(), ...seedOps()], '8 goals loaded. Now add your funds, SIPs and lump sums.'); location.hash = '#goals'; };
    S.goals.length ? confirmDlg('Replace your data?', 'This deletes all your goals, funds, SIPs and lump sums, and loads the 8 goals only (no funds).', 'Replace', go) : go();
  },
  wipe: () => confirmDlg('Clear all data?', 'Every goal, fund, SIP, lump sum and instalment change is deleted from your account on all devices. Export a JSON backup first if you may need it.', 'Clear everything', () => save(wipeOps(), 'All data cleared')),
  'goal-new': () => openDlg('Add goal', goalForm(), { onSubmit: () => { const g = readGoal(); if (!g) return false; const id = store.newId(); save([{ type: 'set', coll: 'goals', id, data: { ...g, createdAt: Date.now() } }], 'Goal added'); location.hash = '#goal-' + id; return true; } }),
  'goal-edit': el => { const g = goalById(el.dataset.id); openDlg('Edit goal', goalForm(g), { onSubmit: () => { const v = readGoal(); if (!v) return false; save([setOp('goals', { ...g, ...v })]); return true; } }); },
  'goal-reorder': () => {
    let order = goalsSorted().map(g => g.id);
    const draw = () => { $('#reorderList').innerHTML = order.map((id, i) => `<li><span>${i + 1}. ${esc(goalById(id).name)}</span><button type="button" class="btn-sm" data-mv="${i}" data-d="-1" ${i === 0 ? 'disabled' : ''} aria-label="Move up"><i class="ti ti-arrow-up" aria-hidden="true"></i></button><button type="button" class="btn-sm" data-mv="${i}" data-d="1" ${i === order.length - 1 ? 'disabled' : ''} aria-label="Move down"><i class="ti ti-arrow-down" aria-hidden="true"></i></button></li>`).join('');
      $('#reorderList').querySelectorAll('[data-mv]').forEach(b => b.onclick = () => { const i = +b.dataset.mv, j = i + +b.dataset.d; [order[i], order[j]] = [order[j], order[i]]; draw(); }); };
    openDlg('Reorder goals', '<p class="muted" style="margin:0">Priority 1 is shown first.</p><ul class="reorder" id="reorderList"></ul>', { onSubmit: () => { save(order.map((id, i) => setOp('goals', { ...goalById(id), priority: i + 1 })), 'Order saved'); return true; } });
    draw();
  },
  'goal-del': el => {
    const g = goalById(el.dataset.id); const hs = C.goalHoldings(g, ctx()); const others = goalsSorted().filter(x => x.id !== g.id);
    openDlg('Delete goal', `<p style="margin:0">Delete <b>${esc(g.name)}</b>? It has ${hs.length} fund${hs.length === 1 ? '' : 's'}.</p>${hs.length ? `<div class="field"><label for="dgMove">What happens to its funds</label><select id="dgMove"><option value="">Delete them with the goal</option>${others.map(o => `<option value="${o.id}">Move them to ${esc(o.name)}</option>`).join('')}</select></div>` : ''}`,
      { submitLabel: 'Delete goal', danger: true, onSubmit: () => {
        const to = hs.length ? val('dgMove') : ''; const ops = [];
        if (to) hs.forEach(h => { ops.push(setOp('holdings', { ...h, goalId: to })); S.lumps.filter(l => l.holdingId === h.id).forEach(l => ops.push(setOp('lumpsums', { ...l, goalId: to }))); });
        else hs.forEach(h => ops.push(...holdingDeleteOps(h)));
        S.goals.filter(x => x.carryFromGoalId === g.id).forEach(x => ops.push(setOp('goals', { ...x, carryFromGoalId: '' })));
        ops.push(delOp('goals', g.id)); save(ops, 'Goal deleted'); location.hash = '#goals'; return true;
      } });
  },
  'hold-manage': el => {
    const h = findHolding(el.dataset.id);
    if (C.isFD(h)) {
      const bb = (act, icon, title, sub) => `<button type="button" data-act="${act}" data-id="${h.id}"><i class="ti ${icon}" aria-hidden="true"></i><b>${title}</b><span>${sub}</span></button>`;
      return openDlg(h.schemeName, `<div class="choice">${bb('fd-edit', 'ti-pencil', 'Edit FD', 'Name, interest rate, compounding, maturity.')}${bb('lump-new', 'ti-cash', 'Add another deposit', 'Same FD terms, new amount and date.')}${bb('hold-move', 'ti-arrow-move-right', 'Move to another goal', 'Moves with all its deposits.')}${bb('hold-del', 'ti-trash', 'Remove from goal', 'Deletes this FD and its deposits.')}</div><p class="muted" style="font-size:.76rem;margin:0">To change a deposit amount or date, use Edit in the Lump sums list below.</p>`, { noFooter: true });
    } const lo = C.isLumpOnly(h); const paused = C.isPaused(h); const ended = h.sipEnd && parse(h.sipEnd) < todayT();
    const b = (act, icon, title, sub, extra = '') => `<button type="button" data-act="${act}" data-id="${h.id}" ${extra}><i class="ti ${icon}" aria-hidden="true"></i><b>${title}</b><span>${sub}</span></button>`;
    openDlg(shortName(h.schemeName), `<div class="choice">
      ${b('hold-edit', 'ti-pencil', 'Edit SIP', 'Fund, amount, day, start, end, step-up. Rewrites history.')}
      ${lo ? '' : b('hold-change', 'ti-arrows-exchange', 'Change SIP from a date', 'New amount or day going forward only.')}
      ${b('lump-new', 'ti-cash', 'Add lump sum', 'One-time investment into this fund.')}
      ${lo ? '' : paused ? b('hold-resume', 'ti-player-play', 'Resume SIP', 'Start investing again from today.', 'data-close="1"') : b('hold-pause', 'ti-player-pause', 'Pause SIP', 'Skip instalments until you resume.', 'data-close="1"')}
      ${lo || ended ? '' : b('hold-stop', 'ti-player-stop', 'Stop SIP', 'End the SIP today. History stays.')}
      ${b('hold-move', 'ti-arrow-move-right', 'Move to another goal', 'Moves with all instalments and lump sums.')}
      ${b('hold-del', 'ti-trash', 'Remove from goal', 'Deletes this fund line and its history.')}
    </div>`, { noFooter: true });
  },
  'fd-edit': el => { const h = findHolding(el.dataset.id); openDlg('Edit fixed deposit', fdForm(h, false), { onSubmit: () => { const v = readFD(); if (!v) return false; save([setOp('holdings', { ...h, ...v })], 'FD saved'); return true; } }); },
  'add-fd': el => {
    const goalId = el.dataset.goal;
    openDlg('Add fixed deposit', fdForm(null, true), { submitLabel: 'Add FD', onSubmit: () => {
      const f = readFD(); if (!f) return false; const v = readLump(); if (!v) return false;
      if (f.fdMaturity && parse(f.fdMaturity) <= parse(v.date)) return dlgErr('Maturity date must be after the start date.');
      const id = store.newId(); const code = 'FD-' + id;
      save([setOp('holdings', { id, goalId, kind: 'fd', schemeCode: code, ...f, plan: '', sipAmount: 0, sipDay: 1, sipStart: v.date, sipEnd: '', stepUpPct: 0, active: true, sipChanges: [], pauses: [], createdAt: Date.now() }),
        { type: 'set', coll: 'lumpsums', id: store.newId(), data: { holdingId: id, goalId, schemeCode: code, ...v } }], 'FD added');
      return true;
    } });
  },
  'hold-edit': el => { const h = findHolding(el.dataset.id); if (C.isFD(h)) return ACT['fd-edit'](el); openDlg('Edit SIP', holdForm(h) + '<p class="muted" style="font-size:.76rem;margin:0">Editing here rewrites the whole SIP history. To change the amount only from a date onward, use "Change SIP".</p>', { onSubmit: () => { const v = readHold(); if (!v) return false; save([setOp('holdings', { ...h, ...v })]); afterNewFund(v.schemeCode); return true; } }); wireFundSearch(); },
  'hold-change': el => {
    const h = findHolding(el.dataset.id); const nm = new Date(todayT()); const next = iso(Date.UTC(nm.getUTCFullYear(), nm.getUTCMonth() + 1, 1)); const p = C.paramsAt(h, todayT());
    const hist = (h.sipChanges || []).map((c, i) => `<li>From ${fmtD(parse(c.effectiveFrom))}: ${inrFull(c.amount)} on the ${ordinal(+c.sipDay)} <button type="button" class="btn-sm btn-ghost btn-danger" data-rmchg="${i}">Remove</button></li>`).join('');
    openDlg('Change SIP from a date', `<p class="muted" style="margin:0">${esc(shortName(h.schemeName))}. Past instalments stay as they were.</p><div class="form-grid">
      <div class="field"><label for="fcFrom">Effective from</label><input id="fcFrom" type="date" value="${next}"></div><div class="field"><label for="fcAmt">New monthly SIP (₹)</label><input id="fcAmt" type="number" min="0" step="500" value="${Math.round(p.amount)}"></div>
      <div class="field"><label for="fcDay">SIP day of month</label><input id="fcDay" type="number" min="1" max="28" value="${p.day}"></div></div>${hist ? `<div><span class="eyebrow">Earlier changes</span><ul style="margin:6px 0 0;padding-left:18px">${hist}</ul></div>` : ''}`,
      { onSubmit: () => {
        const from = val('fcFrom'), amt = +val('fcAmt'), day = +val('fcDay');
        if (!from) return dlgErr('Choose the date the change starts.'); if (!(amt >= 0) || val('fcAmt') === '') return dlgErr('Enter the new amount.'); if (!(day >= 1 && day <= 28)) return dlgErr('SIP day must be between 1 and 28.');
        save([setOp('holdings', { ...h, sipChanges: [...(h.sipChanges || []), { effectiveFrom: from, amount: amt, sipDay: day }] })], 'SIP change saved'); return true;
      } });
    document.querySelectorAll('[data-rmchg]').forEach(b => b.onclick = () => { const ch = (h.sipChanges || []).slice(); ch.splice(+b.dataset.rmchg, 1); save([setOp('holdings', { ...h, sipChanges: ch })], 'Change removed'); closeDlg(); });
  },
  'hold-pause': el => { const h = findHolding(el.dataset.id); save([setOp('holdings', { ...h, active: false, pauses: [...(h.pauses || []), { from: iso(todayT()), to: null }] })], 'SIP paused'); },
  'hold-resume': el => { const h = findHolding(el.dataset.id); save([setOp('holdings', { ...h, active: true, pauses: (h.pauses || []).map(p => p.to ? p : { ...p, to: iso(todayT()) }) })], 'SIP resumed'); },
  'hold-stop': el => { const h = findHolding(el.dataset.id); confirmDlg('Stop this SIP?', `${esc(shortName(h.schemeName))} stops from today. Past instalments and value stay. You can remove the end date later in Edit.`, 'Stop SIP', () => save([setOp('holdings', { ...h, active: false, sipEnd: iso(todayT()) })], 'SIP stopped')); },
  'hold-move': el => {
    const h = findHolding(el.dataset.id); const others = goalsSorted().filter(x => x.id !== h.goalId);
    if (!others.length) return toast('Add another goal first.');
    openDlg('Move fund to another goal', `<p class="muted" style="margin:0">${esc(shortName(h.schemeName))} moves with all its instalments and lump sums.</p><div class="field"><label for="mvTo">Move to</label><select id="mvTo">${others.map(o => `<option value="${o.id}">${esc(o.name)}</option>`).join('')}</select></div>`,
      { submitLabel: 'Move', onSubmit: () => { const to = val('mvTo'); save([setOp('holdings', { ...h, goalId: to }), ...S.lumps.filter(l => l.holdingId === h.id).map(l => setOp('lumpsums', { ...l, goalId: to }))], 'Fund moved'); return true; } });
  },
  'hold-del': el => { const h = findHolding(el.dataset.id); confirmDlg('Remove fund from goal?', `Remove ${esc(shortName(h.schemeName))} and its lump sums from this goal? Its history is deleted. To keep history but stop investing, use Pause or Stop instead.`, 'Remove', () => save(holdingDeleteOps(h), 'Fund removed')); },
  'lump-new': el => { const h = findHolding(el.dataset.id); openDlg(C.isFD(h) ? 'Add deposit to this FD' : 'Add lump sum', lumpForm({ date: iso(todayT()), amount: '', note: '' }, h), { onSubmit: () => { const v = readLump(); if (!v) return false; save([{ type: 'set', coll: 'lumpsums', id: store.newId(), data: { holdingId: h.id, goalId: h.goalId, schemeCode: String(h.schemeCode), ...v } }], 'Lump sum added'); return true; } }); },
  'lump-edit': el => { const l = S.lumps.find(x => x.id === el.dataset.id); const h = findHolding(l.holdingId); openDlg('Edit lump sum', lumpForm(l, h), { onSubmit: () => { const v = readLump(); if (!v) return false; save([setOp('lumpsums', { ...l, ...v })]); return true; } }); },
  'lump-del': el => confirmDlg('Delete lump sum?', 'This removes it from the goal and the ledger.', 'Delete', () => save([delOp('lumpsums', el.dataset.id)], 'Lump sum deleted')),
  'ov-skip': el => save(keysOf(el).map(k => ovDocFromKey(k, { action: 'skip', amount: 0 })), 'Marked skipped'),
  'ov-clear': el => save(keysOf(el).map(k => { const [hid, d] = k.split('|'); return delOp('overrides', hid + '_' + d); }), 'Restored'),
  'ov-amount': el => {
    const keys = keysOf(el); const planned = (el.dataset.planned || '').split(',').map(Number);
    openDlg('Change this SIP instalment', `<div class="field"><label for="ovAmt">Total amount actually debited for this fund (₹)</label><input id="ovAmt" type="number" min="1" step="100" value="${el.dataset.amt}"></div>${keys.length > 1 ? '<p class="muted" style="font-size:.78rem;margin:0">The new total is split across your goals in the same proportions as the planned SIPs.</p>' : ''}`,
      { onSubmit: () => { const a = +val('ovAmt'); if (!(a > 0)) return dlgErr('Enter an amount above zero.'); const tot = planned.reduce((x, y) => x + y, 0); save(keys.map((k, i) => ovDocFromKey(k, { action: 'amount', amount: tot > 0 ? a * planned[i] / tot : a / keys.length }))); return true; } });
  },
  'add-choice': el => openDlg('Add to this goal', `<div class="choice"><button type="button" data-act="add-sip" data-goal="${el.dataset.goal}"><i class="ti ti-calendar-repeat" aria-hidden="true"></i><b>Monthly SIP</b><span>A fund with a recurring monthly amount, SIP day, start date and step-up.</span></button>
    <button type="button" data-act="add-lump" data-goal="${el.dataset.goal}"><i class="ti ti-cash" aria-hidden="true"></i><b>Lump sum</b><span>A one-time investment into a mutual fund: fund, amount and date.</span></button>
    <button type="button" data-act="add-fd" data-goal="${el.dataset.goal}"><i class="ti ti-building-bank" aria-hidden="true"></i><b>Fixed deposit</b><span>A bank or post office FD: amount, start date, interest rate and maturity.</span></button></div>`, { noFooter: true }),
  'add-sip': el => {
    const goalId = el.dataset.goal;
    openDlg('Add monthly SIP', holdForm(null, goalId), { submitLabel: 'Add SIP', onSubmit: () => {
      const v = readHold(); if (!v) return false; if (!(v.sipAmount > 0)) return dlgErr('Enter a monthly SIP above zero. For a one-time investment, choose Lump sum instead.');
      save([{ type: 'set', coll: 'holdings', id: store.newId(), data: { goalId, ...v, active: true, sipChanges: [], pauses: [], createdAt: Date.now() } }], 'SIP added'); afterNewFund(v.schemeCode); return true;
    } }); wireFundSearch();
  },
  'add-lump': el => {
    const goalId = el.dataset.goal; const g = goalById(goalId);
    const inGoal = [...new Set(C.goalHoldings(g, ctx()).map(h => shortName(h.schemeName)))].join(', ') || 'none';
    openDlg('Add lump sum', `<div class="form-grid">${fundSearchField(null, 'Funds already in this goal: ' + inGoal)}
      <div class="field"><label for="flAmt">Amount (₹)</label><input id="flAmt" type="number" min="1" step="1000"></div><div class="field"><label for="flDate">Date</label><input id="flDate" type="date" value="${iso(todayT())}"></div>
      <div class="field full"><label for="flNote">Note (optional)</label><input id="flNote" placeholder="Annual bonus"></div></div>`,
      { submitLabel: 'Add lump sum', onSubmit: () => {
        const name = val('fhFund'), code = val('fhCode'); if (!name || !code) return dlgErr('Search and pick a fund from the list.');
        if (pickBlocked(code)) return dlgErr(pickBlocked(code));
        const v = readLump(); if (!v) return false; const ops = [];
        let h = S.holdings.find(x => x.goalId === goalId && String(x.schemeCode) === String(code));
        if (!h) { h = { id: store.newId(), goalId, schemeCode: String(code), schemeName: name, plan: C.planOf(name), sipAmount: 0, sipDay: 6, sipStart: v.date, sipEnd: '', stepUpPct: 0, active: true, sipChanges: [], pauses: [], createdAt: Date.now() }; ops.push(setOp('holdings', h)); }
        ops.push({ type: 'set', coll: 'lumpsums', id: store.newId(), data: { holdingId: h.id, goalId, schemeCode: String(code), ...v } });
        save(ops, 'Lump sum added'); afterNewFund(String(code)); return true;
      } }); wireFundSearch();
  },
  'plan-apply': el => {
    const g = goalById(el.dataset.id); const target = +el.dataset.amt; const now = todayT();
    const hs = C.goalHoldings(g, ctx()).filter(h => !C.isPaused(h) && !(h.sipEnd && parse(h.sipEnd) < now) && !C.isLumpOnly(h));
    if (!hs.length) return toast('Add a SIP to this goal first.');
    const nm = new Date(now); const from = Date.UTC(nm.getUTCFullYear(), nm.getUTCMonth() + 1, 1);
    const cur = hs.map(h => C.plannedAmount(h, Math.max(from, parse(h.sipStart)))); const tot = cur.reduce((a, b) => a + b, 0);
    save(hs.map((h, i) => { const share = tot > 0 ? cur[i] / tot : 1 / hs.length; const p = C.paramsAt(h, from); return setOp('holdings', { ...h, sipChanges: [...(h.sipChanges || []), { effectiveFrom: iso(Math.max(from, parse(h.sipStart))), amount: Math.round(target * share / 100) * 100, sipDay: p.day }] }); }), 'New SIP applied from next month');
    delete planDraft[g.id];
  },
  'plan-reset': () => { planDraft = {}; render(); },
  export: () => {
    const data = { app: 'goal-fund-tracker', version: 1, exportedAt: new Date().toISOString(), goals: S.goals, holdings: S.holdings, lumpsums: S.lumps, overrides: S.overrideDocs, settings: S.settings };
    download('goal-fund-tracker-backup-' + iso(todayT()) + '.json', JSON.stringify(data, null, 2), 'application/json');
  },
  'export-csv': () => {
    const lines = [['Date', 'Goal', 'Fund', 'AMFI code', 'Type', 'Amount', 'NAV', 'NAV date', 'Units', 'Status']];
    S.holdings.forEach(h => { const g = goalById(h.goalId); if (!g) return; C.computeHolding(h, ctx()).txns.forEach(t => lines.push([iso(t.t), g.name, shortName(h.schemeName), h.schemeCode, t.type, Math.round(t.amount * 100) / 100, t.nav ? t.nav.toFixed(4) : '', t.navDate ? iso(t.navDate) : '', t.units ? t.units.toFixed(4) : '', t.skipped ? 'Skipped' : t.changed ? 'Changed' : ''])); });
    const body = [lines[0], ...lines.slice(1).sort((a, b) => a[0].localeCompare(b[0]))];
    download('goal-fund-ledger-' + iso(todayT()) + '.csv', '\ufeff' + body.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv');
  }
};

/* ---------- events ---------- */
document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (!el) return; const fn = ACT[el.dataset.act]; if (fn) { e.preventDefault(); if (el.dataset.close) closeDlg(); fn(el); } });
document.addEventListener('submit', async e => {
  if (e.target.id === 'loginForm') {
    e.preventDefault(); const em = $('#lgEmail').value.trim(); const pwEl = $('#lgPass'); const pw = pwEl ? pwEl.value : ''; const er = $('#lgErr'); er.textContent = '';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) { er.textContent = 'Enter a valid email address.'; return; }
    try {
      if (loginMode === 'reset') { await store.resetPassword(em); er.style.color = 'var(--good)'; er.textContent = 'If an account exists for this email, a reset link is on its way. Check your inbox and spam folder.'; return; }
      if (pw.length < 8) { er.textContent = 'Password needs at least 8 characters.'; return; }
      e.target.querySelector('[type=submit]').disabled = true;
      if (loginMode === 'signup') await store.signUp(em, pw); else await store.signIn(em, pw);
    } catch (err) { er.textContent = err.message; const b = e.target.querySelector('[type=submit]'); if (b) b.disabled = false; }
  } else if (e.target.id === 'dlgForm') {
    e.preventDefault(); if (!dlgSubmit) { closeDlg(); return; }
    const ok = dlgSubmit(); if (ok) closeDlg();
  }
});
$('#dlgClose').onclick = () => closeDlg();
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.lf != null) { ledgerFilter[t.dataset.lf] = t.value; render(); return; }
  if (t.hasAttribute('data-theme-pref')) { try { localStorage.setItem('gft-theme', t.value); } catch (er) { } applyTheme(); render(); return; }
  if (t.dataset.setting) { const k = t.dataset.setting; const v = t.type === 'checkbox' ? t.checked : (k === 'carryRate' ? +t.value : t.value); save([settingsOp({ [k]: v })]); return; }
  if (t.dataset.ret) { const n = +t.value; if (t.value !== '' && isFinite(n)) save([settingsOp({ expectedReturns: { ...(S.settings.expectedReturns || {}), [t.dataset.ret]: n } })]); return; }
  if (t.dataset.plan) { planDraft[t.dataset.plan] = Math.max(0, +t.value || 0); render(); return; }
  if (t.id === 'importFile' && t.files[0]) {
    const r = new FileReader();
    r.onload = () => {
      let p; try { p = JSON.parse(r.result); if (!Array.isArray(p.goals) || !Array.isArray(p.holdings)) throw new Error(); } catch (err) { toast('That file is not a Goal Fund Tracker backup'); return; }
      confirmDlg('Restore this backup?', `It has ${p.goals.length} goals and ${p.holdings.length} fund lines. Your current goals, funds, lump sums and instalment changes are replaced on all devices.`, 'Restore', () => {
        const ops = [...wipeOps()];
        p.goals.forEach(g => ops.push(setOp('goals', { ...g, id: g.id || store.newId() })));
        p.holdings.forEach(h => ops.push(setOp('holdings', { ...h, schemeCode: String(h.schemeCode) })));
        (p.lumpsums || p.lumps || []).forEach(l => ops.push(setOp('lumpsums', { ...l, id: l.id || store.newId() })));
        (p.overrides || []).forEach(o => { if (o.holdingId && o.instalmentDate) ops.push(setOp('overrides', { ...o, id: o.id || o.holdingId + '_' + o.instalmentDate })); });
        if (p.settings) ops.push({ type: 'set', coll: 'settings', id: 'main', data: { ...DEFAULT_SETTINGS, ...strip(p.settings) } });
        save(ops, 'Backup restored');
      });
    };
    r.readAsText(t.files[0]); t.value = '';
  }
});
window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
window.addEventListener('online', () => { scheduleRender(); });
window.addEventListener('offline', () => scheduleRender());
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => scheduleRender());

/* ---------- start ---------- */
applyTheme();
render();
store.onAuth(user => {
  const changed = (S.user && S.user.uid) !== (user && user.uid);
  S.user = user; S.authKnown = true;
  if (changed) {
    S.loaded = new Set(); S.goals = []; S.holdings = []; S.lumps = []; S.overrides = {}; S.overrideDocs = []; S.nav = {}; S.settings = { ...DEFAULT_SETTINGS }; S.autoRefreshed = false; S.syncErr = null;
    if (user) store.subscribe(user.uid, onData, onSyncError);
  }
  render();
}).catch(e => { $('#app').innerHTML = `<div class="splash"><div class="card" style="max-width:420px"><h2>Could not start</h2><p class="muted">${esc(e.message || e)}</p><p class="muted">Check your internet connection and the values in config.js, then reload.</p></div></div>`; });

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => { }));
}
