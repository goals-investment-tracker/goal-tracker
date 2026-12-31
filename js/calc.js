// Pure calculation and formatting functions. No DOM, no network, no storage.
// Unit tested by test.html (and by node js/run-tests.mjs).

export const DAY = 86400000;
export const YEAR = 365.25 * DAY;

/* ---------- dates ---------- */
export function parse(s) {
  if (!s) return null;
  const p = String(s).split('-').map(Number);
  return Date.UTC(p[0], (p[1] || 1) - 1, p[2] || 1);
}
export function iso(t) {
  const d = new Date(t);
  return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
}
export function todayT(now = new Date()) {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
}
export function dim(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }
export function monthsBetween(a, b) {
  const A = new Date(a), B = new Date(b);
  return (B.getUTCFullYear() - A.getUTCFullYear()) * 12 + (B.getUTCMonth() - A.getUTCMonth()) - (B.getUTCDate() < A.getUTCDate() ? 1 : 0);
}
// Goal date "YYYY-MM" means the end of that month.
export function goalEnd(goalDate) {
  const [y, m] = String(goalDate).split('-').map(Number);
  return Date.UTC(y, m - 1, dim(y, m - 1));
}
export function fmtD(t) { return new Date(t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }); }
export function fmtM(s) {
  if (!s) return '–';
  const t = parse(s.length === 7 ? s + '-01' : s);
  return new Date(t).toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}
export function ordinal(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }

/* ---------- number formats (Indian) ---------- */
export function inr(n) {
  if (n == null || isNaN(n)) return '–';
  const s = n < 0 ? '−' : ''; n = Math.abs(n);
  if (n >= 1e7) return s + '₹' + (n / 1e7).toFixed(2) + ' Cr';
  if (n >= 1e5) return s + '₹' + (n / 1e5).toFixed(2) + ' L';
  return s + '₹' + Math.round(n).toLocaleString('en-IN');
}
export function inrFull(n) {
  if (n == null || isNaN(n)) return '–';
  return (n < 0 ? '−' : '') + '₹' + Math.round(Math.abs(n)).toLocaleString('en-IN');
}
export function pct(x, d = 1) {
  if (x == null || !isFinite(x)) return 'n/a';
  return (x >= 0 ? '' : '−') + Math.abs(x * 100).toFixed(d) + '%';
}
export function signed(n) { if (n == null || isNaN(n)) return '–'; return (n >= 0 ? '+' : '') + inr(n); }

/* ---------- funds ---------- */
export function shortName(name) {
  return String(name || '')
    .replace(/\s*-\s*(Direct|Regular)\s*Plan.*$/i, '')
    .replace(/\s*-\s*(Direct|Regular)\b.*$/i, '')
    .replace(/\s*-\s*Growth.*$/i, '')
    .replace(/ Fund$/i, '');
}
export function planOf(name) { return /regular/i.test(name || '') ? 'Regular' : 'Direct'; }

export const TYPE_RETURNS = {
  'Arbitrage': 7, 'Liquid': 6.5, 'Debt': 7, 'Index': 11, 'International index': 11,
  'Flexi cap': 12, 'Large cap': 11.5, 'Mid cap': 13, 'Small cap': 13, 'Hybrid': 9, 'Equity': 12
};
export function fundType(name, category) {
  const n = ((name || '') + ' ' + (category || '')).toLowerCase();
  if (n.includes('arbitrage')) return 'Arbitrage';
  if (n.includes('liquid') || n.includes('overnight') || n.includes('money market')) return 'Liquid';
  if (/s&p|nasdaq|international|global|\bus\b|u\.s\.|world|fang|developed|china|japan|taiwan/.test(n)) return 'International index';
  if (n.includes('small')) return 'Small cap';
  if (n.includes('mid')) return 'Mid cap';
  if (n.includes('flexi') || n.includes('multi cap') || n.includes('multicap')) return 'Flexi cap';
  if (n.includes('index') || n.includes('nifty') || n.includes('sensex') || n.includes('etf')) return 'Index';
  if (n.includes('large')) return 'Large cap';
  if (n.includes('hybrid') || n.includes('balanced') || n.includes('asset allocation')) return 'Hybrid';
  if (/debt|bond|gilt|duration|credit|corporate|banking and psu|income/.test(n)) return 'Debt';
  return 'Equity';
}
export function defaultReturn(name, category) { return TYPE_RETURNS[fundType(name, category)]; }
export const SCENARIOS = {
  cautious: { eq: -2, debt: -0.5, label: 'Cautious' },
  base: { eq: 0, debt: 0, label: 'Base' },
  optimistic: { eq: 2, debt: 0.5, label: 'Optimistic' }
};
// Returns a decimal (0.12 = 12%). Equity-like returns (>= 10%) move by eq, others by debt.
export function applyScenario(basePct, scenario) {
  const sc = SCENARIOS[scenario] || SCENARIOS.base;
  return (basePct >= 10 ? basePct + sc.eq : basePct + sc.debt) / 100;
}

/* ---------- NAV series: [[t, nav], ...] ascending ---------- */
export function parseMfapiHistory(json) {
  return ((json && json.data) || []).map(d => {
    const [dd, mm, yy] = String(d.date).split('-').map(Number);
    return [Date.UTC(yy, mm - 1, dd), parseFloat(d.nav)];
  }).filter(x => isFinite(x[0]) && isFinite(x[1]) && x[1] > 0).sort((a, b) => a[0] - b[0]);
}
// NAV used for a purchase on date t: that day's NAV or the next available one.
// If t is after the last published NAV, the last one is used (NAVs publish the next working day).
export function navOn(s, t) {
  if (!s || !s.length) return null;
  if (t > s[s.length - 1][0]) return s[s.length - 1];
  let lo = 0, hi = s.length - 1;
  while (lo < hi) { const m = (lo + hi) >> 1; if (s[m][0] < t) lo = m + 1; else hi = m; }
  return s[lo];
}
// Last NAV on or before t (used for valuation).
export function navAsOf(s, t) {
  if (!s || !s.length || t < s[0][0]) return null;
  let lo = 0, hi = s.length - 1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s[m][0] <= t) lo = m; else hi = m - 1; }
  return s[lo];
}
// Compact text encoding for Firestore (nested arrays are not allowed there).
export function encodeSeries(s) {
  let prev = 0; const out = [];
  for (const [t, v] of s) { const d = Math.round(t / DAY); out.push((d - prev) + ':' + v); prev = d; }
  return out.join(';');
}
export function decodeSeries(str) {
  if (!str) return [];
  let d = 0; const out = [];
  for (const part of str.split(';')) { const [a, b] = part.split(':'); d += +a; out.push([d * DAY, +b]); }
  return out;
}
export function cagr(s, years, asOf) {
  if (!s || s.length < 2) return null;
  const lt = asOf ? navAsOf(s, asOf) : s[s.length - 1];
  if (!lt) return null;
  const target = lt[0] - years * YEAR;
  const past = navOn(s, target);
  if (!past || past[0] > target + 10 * DAY || past[0] >= lt[0]) return null;
  return Math.pow(lt[1] / past[1], 1 / years) - 1;
}

/* ---------- SIP schedule ---------- */
export function paramsAt(h, t) {
  let p = { amount: +h.sipAmount || 0, day: +h.sipDay || 1, from: parse(h.sipStart) };
  const ch = (h.sipChanges || []).slice().sort((a, b) => parse(a.effectiveFrom) - parse(b.effectiveFrom));
  for (const c of ch) if (parse(c.effectiveFrom) <= t) p = { amount: +c.amount || 0, day: +(c.sipDay || p.day), from: parse(c.effectiveFrom) };
  return p;
}
export function inPause(h, t) { return (h.pauses || []).some(p => t >= parse(p.from) && (!p.to || t < parse(p.to))); }
export function isPaused(h) { return (h.pauses || []).some(p => !p.to); }
// Step-up multiplies the amount every 12 months from the SIP start (or from the last change).
export function plannedAmount(h, t) {
  const p = paramsAt(h, t);
  const yrs = Math.max(0, Math.floor(monthsBetween(p.from, t) / 12));
  return p.amount * Math.pow(1 + (+h.stepUpPct || 0) / 100, yrs);
}
export function schedule(h, until) {
  const out = []; const st = parse(h.sipStart); if (!st) return out;
  const end = h.sipEnd ? Math.min(parse(h.sipEnd), until) : until;
  const d = new Date(st); let y = d.getUTCFullYear(), m = d.getUTCMonth();
  for (let i = 0; i < 900; i++) {
    const p = paramsAt(h, Date.UTC(y, m, dim(y, m)));
    const t = Date.UTC(y, m, Math.min(p.day, dim(y, m)));
    if (t > end) break;
    if (t >= st && !inPause(h, t)) out.push(t);
    m++; if (m > 11) { m = 0; y++; }
  }
  return out;
}
export function isLumpOnly(h) { return !(+h.sipAmount > 0) && !(h.sipChanges || []).some(c => +c.amount > 0); }
export function currentSip(h, now) {
  if (h.sipEnd && parse(h.sipEnd) < now) return 0;
  if (inPause(h, now) || isPaused(h)) return 0;
  if (parse(h.sipStart) > now) return 0;
  return plannedAmount(h, now);
}
export function overrideKey(holdingId, t) { return holdingId + '|' + (typeof t === 'number' ? iso(t) : t); }

/* ---------- XIRR: Newton-Raphson with bisection fallback ---------- */
export function xirr(f) {
  if (!f || f.length < 2) return null;
  f = f.slice().sort((a, b) => a.t - b.t);
  const t0 = f[0].t;
  if ((f[f.length - 1].t - t0) < 30 * DAY) return null;
  if (!f.some(x => x.a > 0) || !f.some(x => x.a < 0)) return null;
  const npv = r => f.reduce((s, x) => s + x.a / Math.pow(1 + r, (x.t - t0) / YEAR), 0);
  const d = r => f.reduce((s, x) => s - ((x.t - t0) / YEAR) * x.a / Math.pow(1 + r, (x.t - t0) / YEAR + 1), 0);
  let r = 0.1;
  for (let i = 0; i < 60; i++) {
    const v = npv(r), dv = d(r);
    if (!isFinite(v) || !isFinite(dv) || dv === 0) break;
    const nr = r - v / dv;
    if (nr <= -0.99 || !isFinite(nr)) break;
    if (Math.abs(nr - r) < 1e-9) return nr;
    r = nr;
  }
  let lo = -0.99, hi = 10;
  if (npv(lo) * npv(hi) > 0) return null;
  for (let i = 0; i < 200; i++) { const m = (lo + hi) / 2; if (npv(lo) * npv(m) <= 0) hi = m; else lo = m; }
  return (lo + hi) / 2;
}

/* ---------- model helpers ----------
 ctx = { holdings, lumps, overrides (map key->{action,amount}), settings, goals,
         seriesOf(code) -> series, metaOf(code) -> {category}, now (UTC ms) } */
/* ---------- fixed deposits ---------- */
export const FD_COMPOUNDING = { quarterly: 4, monthly: 12, halfyearly: 2, yearly: 1, simple: 0 };
export function isFD(h) { return !!h && h.kind === 'fd'; }
// Effective annual rate (decimal) of an FD, used for projections.
export function fdEffectiveRate(h) {
  const r = (+h.fdRate || 0) / 100; const n = FD_COMPOUNDING[h.fdCompounding || 'quarterly'];
  return n ? Math.pow(1 + r / n, n) - 1 : r;
}
// Value of one deposit on date `asOf`. Interest stops at maturity (if set).
export function fdValue(h, amount, start, asOf) {
  const end = h.fdMaturity ? Math.min(parse(h.fdMaturity), asOf) : asOf;
  const yrs = Math.max(0, (end - start) / YEAR);
  const r = (+h.fdRate || 0) / 100; const n = FD_COMPOUNDING[h.fdCompounding || 'quarterly'];
  return n ? amount * Math.pow(1 + r / n, n * yrs) : amount * (1 + r * yrs);
}

export function expectedReturn(h, ctx) {
  if (isFD(h)) return fdEffectiveRate(h);
  const code = String(h.schemeCode);
  const base = ctx.settings && ctx.settings.expectedReturns && ctx.settings.expectedReturns[code] != null
    ? +ctx.settings.expectedReturns[code]
    : defaultReturn(h.schemeName, (ctx.metaOf && ctx.metaOf(code) || {}).category);
  return applyScenario(base, ctx.settings && ctx.settings.scenario);
}

export function computeHolding(h, ctx, asOf) {
  asOf = asOf || ctx.now;
  const cacheKey = h.id + '@' + asOf;
  if (ctx._hc && ctx._hc.has(cacheKey)) return ctx._hc.get(cacheKey);
  if (isFD(h)) {
    const txns = []; let value = 0;
    for (const l of (ctx.lumps || []).filter(l => l.holdingId === h.id)) {
      const t = parse(l.date); if (t > asOf) continue;
      const v = fdValue(h, +l.amount, t, asOf); value += v;
      txns.push({ t, type: 'FD', amount: +l.amount, nav: null, navDate: null, units: 0, value: v, lumpId: l.id, note: l.note });
    }
    txns.sort((a, b) => a.t - b.t);
    const invested = txns.reduce((a, x) => a + x.amount, 0);
    const flows = txns.map(x => ({ t: x.t, a: -x.amount })); if (value > 0) flows.push({ t: asOf, a: value });
    const res = { txns, invested, units: 0, value, gain: value - invested, abs: invested ? value / invested - 1 : null, xirr: xirr(flows), flows, count: 0, nav: null, navMissing: false, atCost: 0 };
    if (ctx._hc) ctx._hc.set(cacheKey, res);
    return res;
  }
  const s = ctx.seriesOf(String(h.schemeCode)) || [];
  const sd = (ctx.settings && ctx.settings.stampDuty === false) ? 1 : 0.99995;
  const ov = ctx.overrides || {};
  const txns = [];
  for (const t of schedule(h, asOf)) {
    const key = overrideKey(h.id, t); const o = ov[key]; const planned = plannedAmount(h, t);
    if (o && o.action === 'skip') { txns.push({ t, type: 'SIP', amount: 0, planned, skipped: true, key }); continue; }
    if (!o && !(planned > 0)) continue;
    const amt = o && o.action === 'amount' ? +o.amount : planned;
    const nv = navOn(s, t);
    txns.push({ t, type: 'SIP', amount: amt, planned, nav: nv ? nv[1] : null, navDate: nv ? nv[0] : null, units: nv ? amt * sd / nv[1] : 0, changed: !!o, key, navMissing: !nv });
  }
  for (const l of (ctx.lumps || []).filter(l => l.holdingId === h.id)) {
    const t = parse(l.date); if (t > asOf) continue;
    const nv = navOn(s, t);
    txns.push({ t, type: 'Lump sum', amount: +l.amount, nav: nv ? nv[1] : null, navDate: nv ? nv[0] : null, units: nv ? +l.amount * sd / nv[1] : 0, lumpId: l.id, note: l.note, navMissing: !nv });
  }
  txns.sort((a, b) => a.t - b.t);
  const lt = navAsOf(s, asOf) || (s.length ? s[s.length - 1] : null);
  const invested = txns.reduce((a, x) => a + x.amount, 0);
  const units = txns.reduce((a, x) => a + (x.units || 0), 0);
  // Purchases with no NAV to price them (NAV not loaded yet) are shown at cost, so value never drops to zero.
  const atCost = txns.filter(x => x.navMissing).reduce((a, x) => a + x.amount, 0);
  const value = (lt ? units * lt[1] : 0) + atCost;
  const flows = txns.filter(x => x.amount > 0).map(x => ({ t: x.t, a: -x.amount }));
  if (value > 0) flows.push({ t: asOf, a: value });
  const res = {
    txns, invested, units, value, gain: value - invested, abs: invested ? value / invested - 1 : null,
    xirr: xirr(flows), flows, count: txns.filter(x => x.type === 'SIP' && !x.skipped).length,
    nav: lt, navMissing: txns.some(x => x.navMissing) || (!lt && txns.length > 0), atCost
  };
  if (ctx._hc) ctx._hc.set(cacheKey, res);
  return res;
}

// Value at T: today's value grown at r, plus remaining SIPs (with step-up) each grown to T.
export function projectHolding(h, value, T, r, now) {
  let fv = value * Math.pow(1 + r, Math.max(0, (T - now) / YEAR));
  if (isPaused(h)) return fv;
  const st = parse(h.sipStart); if (!st) return fv;
  const d = new Date(Math.max(now + DAY, st)); let y = d.getUTCFullYear(), m = d.getUTCMonth();
  const end = h.sipEnd ? Math.min(parse(h.sipEnd), T) : T;
  for (let i = 0; i < 900; i++) {
    const p = paramsAt(h, Date.UTC(y, m, dim(y, m)));
    const t = Date.UTC(y, m, Math.min(p.day, dim(y, m)));
    if (t > end) break;
    if (t > now && t >= st) fv += plannedAmount(h, t) * Math.pow(1 + r, (T - t) / YEAR);
    m++; if (m > 11) { m = 0; y++; }
  }
  return fv;
}
// Future value at T of ₹1 a month invested on the given day from next month. Projection is linear in SIP,
// so extra SIP needed = shortfall / unitFactor.
export function unitFactor(now, T, r, day = 6) {
  let unit = 0; const d = new Date(now); let y = d.getUTCFullYear(), m = d.getUTCMonth() + 1; if (m > 11) { m = 0; y++; }
  for (let i = 0; i < 900; i++) { const t = Date.UTC(y, m, Math.min(day, dim(y, m))); if (t > T) break; unit += Math.pow(1 + r, (T - t) / YEAR); m++; if (m > 11) { m = 0; y++; } }
  return unit;
}

export function goalHoldings(g, ctx) { return ctx.holdings.filter(h => h.goalId === g.id); }

export function computeGoal(g, ctx, cache) {
  cache = cache || {};
  if (cache[g.id]) return cache[g.id];
  cache[g.id] = { pending: true };
  const now = ctx.now; const hs = goalHoldings(g, ctx); const T = goalEnd(g.goalDate);
  const rows = hs.map(h => ({ h, c: computeHolding(h, ctx) }));
  let invested = 0, value = 0, proj = 0, sip = 0; const flows = [];
  rows.forEach(({ h, c }) => {
    invested += c.invested; value += c.value; proj += projectHolding(h, c.value, T, expectedReturn(h, ctx), now); sip += currentSip(h, now);
    c.txns.filter(x => x.amount > 0).forEach(x => flows.push({ t: x.t, a: -x.amount }));
  });
  flows.sort((a, b) => a.t - b.t); if (value > 0) flows.push({ t: now, a: value });
  let carry = 0;
  if (g.carryFromGoalId) {
    const src = ctx.goals.find(x => x.id === g.carryFromGoalId);
    if (src && src.id !== g.id && !(cache[src.id] && cache[src.id].pending)) {
      const sc = computeGoal(src, ctx, cache);
      const sur = sc.projected - (+src.targetAmount || 0);
      const rate = (ctx.settings && ctx.settings.carryRate != null ? +ctx.settings.carryRate : 9) / 100;
      if (sur > 0) carry = sur * Math.pow(1 + rate, Math.max(0, (T - goalEnd(src.goalDate)) / YEAR));
    }
  }
  const projected = proj + carry; const target = +g.targetAmount || 0; const gap = projected - target;
  const wr = sip > 0 ? rows.reduce((a, { h }) => a + currentSip(h, now) * expectedReturn(h, ctx), 0) / sip
    : (rows.length ? rows.reduce((a, { h }) => a + expectedReturn(h, ctx), 0) / rows.length : 0.11);
  const unit = unitFactor(now, T, wr);
  const res = {
    g, rows, invested, value, gain: value - invested, xirr: xirr(flows), flows, projected, carry, target, gap,
    pct: target ? projected / target : 0, nowPct: target ? value / target : 0, sip, wr, unit,
    needed: unit > 0 ? Math.max(0, -gap / unit) : null, T
  };
  cache[g.id] = res;
  return res;
}
export function status(p) { return p >= 1 ? 'good' : p >= 0.85 ? 'warn' : 'bad'; }
export function statusText(p) { return p >= 1 ? 'On track' : p >= 0.85 ? 'Slightly short' : 'Short'; }

/* ---------- seed: the 8 goals only ---------- */
export const SEED_GOALS = [
  { key: 'home', name: 'Home down payment', targetAmount: 2920000, goalDate: '2029-11', sipStartDate: '2026-12', stepUpPct: 0, notes: 'Your 70% share of the 15% down payment plus stamp duty, with prices rising 5% a year.' },
  { key: 'emerg', name: 'Emergency fund', targetAmount: 500000, goalDate: '2028-05', sipStartDate: '2026-12', stepUpPct: 0, notes: 'Six months of your expenses.' },
  { key: 'vac', name: 'Vacations (yearly)', targetAmount: 90000, goalDate: '2027-11', sipStartDate: '2026-12', stepUpPct: 0, notes: 'One year of vacation budget. Repeats every year.' },
  { key: 'c1e', name: 'Child 1 education', targetAmount: 10800000, goalDate: '2045-06', sipStartDate: '2026-12', stepUpPct: 10, notes: '₹30L in today’s money at 9% education inflation, your 70% share.' },
  { key: 'c2e', name: 'Child 2 education', targetAmount: 15200000, goalDate: '2049-06', sipStartDate: '2026-12', stepUpPct: 10, notes: '₹30L in today’s money at 9% education inflation, your 70% share.' },
  { key: 'c1m', name: 'Child 1 marriage', targetAmount: 7200000, goalDate: '2054-06', sipStartDate: '2030-01', stepUpPct: 10, carryKey: 'c1e', notes: '₹20L in today’s money at 6% inflation, your 70% share.' },
  { key: 'c2m', name: 'Child 2 marriage', targetAmount: 9000000, goalDate: '2058-06', sipStartDate: '2030-01', stepUpPct: 10, carryKey: 'c2e', notes: '₹20L in today’s money at 6% inflation, your 70% share.' },
  { key: 'ret', name: 'Retirement', targetAmount: 85000000, goalDate: '2054-12', sipStartDate: '2026-12', stepUpPct: 10, notes: '₹60k a month in today’s money, lasting 30 years after age 60.' }
];
