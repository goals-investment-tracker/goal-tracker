// Calculation tests. Run in the browser via test.html, or with: node js/run-tests.mjs
import * as C from './calc.js';

const D = C.parse;
const near = (a, b, tol) => Math.abs(a - b) <= tol;

// Fake NAV series with a value for every calendar day, growing at exactly `rate` a year.
function growthSeries(from, to, rate, start = 100) {
  const out = []; const t0 = D(from);
  for (let t = t0; t <= D(to); t += C.DAY) out.push([t, start * Math.pow(1 + rate, (t - t0) / C.YEAR)]);
  return out;
}
function flatSeries(from, to, nav = 100) { const out = []; for (let t = D(from); t <= D(to); t += C.DAY) out.push([t, nav]); return out; }
function mkCtx({ holdings, lumps = [], overrides = {}, series, stampDuty = true, now, goals = [], settings = {} }) {
  return { holdings, lumps, overrides, goals, settings: { stampDuty, scenario: 'base', carryRate: 9, expectedReturns: {}, ...settings },
    seriesOf: code => series[code] || [], metaOf: () => ({}), now, _hc: new Map() };
}
const H = (id, code, amt, extra = {}) => ({ id, goalId: 'g1', schemeCode: code, schemeName: 'Test ' + code + ' Index Fund - Direct Plan - Growth', sipAmount: amt, sipDay: 6, sipStart: '2025-01-06', sipEnd: '', stepUpPct: 0, sipChanges: [], pauses: [], ...extra });

export function runTests() {
  const results = [];
  const test = (name, fn) => { try { const r = fn(); results.push({ name, pass: r === true || (r && r.pass), detail: r && r.detail ? r.detail : '' }); } catch (e) { results.push({ name, pass: false, detail: String(e && e.stack || e) }); } };
  const asOf = D('2027-02-12');
  const holdings = [H('a', 'A', 10000), H('b', 'B', 5000), H('c', 'C', 8000)];
  const lumps = [{ id: 'l1', holdingId: 'a', goalId: 'g1', schemeCode: 'A', date: '2025-03-03', amount: 50000 }];

  // ---- Brief test case ----
  test('Instalment count = 26 per fund (6 Jan 2025 to 6 Feb 2027)', () => {
    const ctx = mkCtx({ holdings, lumps, series: { A: flatSeries('2025-01-01', '2027-02-12'), B: flatSeries('2025-01-01', '2027-02-12'), C: flatSeries('2025-01-01', '2027-02-12') }, now: asOf });
    const counts = holdings.map(h => C.computeHolding(h, ctx, asOf).count);
    return { pass: counts.every(c => c === 26), detail: 'counts ' + counts.join(', ') };
  });
  test('Units at a fixed NAV of ₹100 with 0.005% stamp duty', () => {
    const ctx = mkCtx({ holdings, lumps, series: { A: flatSeries('2025-01-01', '2027-02-12'), B: flatSeries('2025-01-01', '2027-02-12'), C: flatSeries('2025-01-01', '2027-02-12') }, now: asOf });
    const u = holdings.map(h => C.computeHolding(h, ctx, asOf).units);
    // Hand: A = (26 x 10,000 + 50,000) x 0.99995 / 100 = 3,099.845; B = 130,000 x 0.99995 / 100 = 1,299.935; C = 208,000 x 0.99995 / 100 = 2,079.896
    const exp = [3099.845, 1299.935, 2079.896];
    return { pass: u.every((x, i) => near(x, exp[i], 0.0005)), detail: 'units ' + u.map(x => x.toFixed(4)).join(', ') + ' expected ' + exp.join(', ') };
  });
  test('Invested totals: ₹3,10,000 / ₹1,30,000 / ₹2,08,000', () => {
    const ctx = mkCtx({ holdings, lumps, series: { A: flatSeries('2025-01-01', '2027-02-12'), B: flatSeries('2025-01-01', '2027-02-12'), C: flatSeries('2025-01-01', '2027-02-12') }, now: asOf });
    const inv = holdings.map(h => C.computeHolding(h, ctx, asOf).invested);
    return { pass: inv[0] === 310000 && inv[1] === 130000 && inv[2] === 208000, detail: inv.join(', ') };
  });
  const gSeries = { A: growthSeries('2025-01-01', '2027-02-12', 0.12), B: growthSeries('2025-01-01', '2027-02-12', 0.12, 50), C: growthSeries('2025-01-01', '2027-02-12', 0.12, 20) };
  test('XIRR = 12.000% when NAV grows exactly 12% a year (stamp duty off)', () => {
    const ctx = mkCtx({ holdings, lumps, series: gSeries, now: asOf, stampDuty: false });
    const x = holdings.map(h => C.computeHolding(h, ctx, asOf).xirr);
    return { pass: x.every(v => near(v, 0.12, 1e-6)), detail: x.map(v => (v * 100).toFixed(5) + '%').join(', ') };
  });
  test('Value and XIRR with stamp duty match the hand calculation', () => {
    const ctx = mkCtx({ holdings, lumps, series: gSeries, now: asOf });
    const c = C.computeHolding(holdings[0], ctx, asOf);
    // Hand: value = 0.99995 x Σ amount x 1.12^((12 Feb 2027 − date)/365.25)
    let hand = 0; for (const t of c.txns) hand += t.amount * 0.99995 * Math.pow(1.12, (asOf - t.t) / C.YEAR);
    const npv = c.flows.reduce((s, f) => s + f.a / Math.pow(1 + c.xirr, (f.t - c.flows[0].t) / C.YEAR), 0);
    return { pass: near(c.value, hand, 0.01) && c.xirr < 0.12 && c.xirr > 0.1199 && Math.abs(npv) < 0.01, detail: `value ${c.value.toFixed(2)} vs hand ${hand.toFixed(2)}, XIRR ${(c.xirr * 100).toFixed(4)}%, NPV at XIRR ${npv.toFixed(5)}` };
  });
  test('Portfolio XIRR across the three funds = 12.000% (stamp duty off)', () => {
    const ctx = mkCtx({ holdings, lumps, series: gSeries, now: asOf, stampDuty: false });
    const flows = []; let val = 0;
    holdings.forEach(h => { const c = C.computeHolding(h, ctx, asOf); val += c.value; c.txns.forEach(t => flows.push({ t: t.t, a: -t.amount })); });
    flows.push({ t: asOf, a: val });
    const x = C.xirr(flows);
    return { pass: near(x, 0.12, 1e-6), detail: (x * 100).toFixed(5) + '%' };
  });
  // ---- Rules ----
  test('Holiday or weekend uses the next available NAV', () => {
    const s = [[D('2025-12-05'), 10], [D('2025-12-08'), 11]]; // 6 and 7 Dec 2025 are a weekend
    const nv = C.navOn(s, D('2025-12-06'));
    return { pass: nv[1] === 11 && nv[0] === D('2025-12-08'), detail: 'got ' + nv[1] };
  });
  test('Valuation uses the last NAV on or before the date', () => {
    const s = [[D('2025-12-05'), 10], [D('2025-12-08'), 11]];
    return C.navAsOf(s, D('2025-12-07'))[1] === 10 && C.navAsOf(s, D('2025-12-01')) === null;
  });
  test('Step-up 10% applies every 12 months from SIP start', () => {
    const h = H('s', 'A', 10000, { stepUpPct: 10 });
    return near(C.plannedAmount(h, D('2025-12-06')), 10000, 1e-9) && near(C.plannedAmount(h, D('2026-01-06')), 11000, 1e-9) && near(C.plannedAmount(h, D('2027-01-06')), 12100, 1e-6);
  });
  test('"Change from date" leaves earlier instalments unchanged', () => {
    const h = H('ch', 'A', 10000, { sipChanges: [{ effectiveFrom: '2025-07-01', amount: 20000, sipDay: 10 }] });
    const ctx = mkCtx({ holdings: [h], series: { A: flatSeries('2025-01-01', '2025-12-31') }, now: D('2025-08-31') });
    const tx = C.computeHolding(h, ctx).txns;
    const jun = tx.find(t => C.iso(t.t) === '2025-06-06'); const jul = tx.find(t => C.iso(t.t) === '2025-07-10');
    return { pass: jun.amount === 10000 && jul.amount === 20000 && tx.length === 8, detail: `Jun ${jun.amount}, Jul ${jul && jul.amount}, count ${tx.length}` };
  });
  test('Skip and changed-amount overrides', () => {
    const h = H('o', 'A', 10000);
    const ov = { [C.overrideKey('o', '2025-02-06')]: { action: 'skip' }, [C.overrideKey('o', '2025-03-06')]: { action: 'amount', amount: 4000 } };
    const ctx = mkCtx({ holdings: [h], overrides: ov, series: { A: flatSeries('2025-01-01', '2025-12-31') }, now: D('2025-03-31') });
    const c = C.computeHolding(h, ctx);
    return { pass: c.count === 2 && c.invested === 14000, detail: `count ${c.count}, invested ${c.invested}` };
  });
  test('Paused months are not invested', () => {
    const h = H('p', 'A', 10000, { pauses: [{ from: '2025-03-01', to: '2025-05-01' }] });
    const ctx = mkCtx({ holdings: [h], series: { A: flatSeries('2025-01-01', '2025-12-31') }, now: D('2025-06-30') });
    return C.computeHolding(h, ctx).count === 4;
  });
  test('SIP end date stops instalments', () => {
    const h = H('e', 'A', 10000, { sipEnd: '2025-04-30' });
    const ctx = mkCtx({ holdings: [h], series: { A: flatSeries('2025-01-01', '2025-12-31') }, now: D('2025-12-31') });
    return C.computeHolding(h, ctx).count === 4;
  });
  test('XIRR shows n/a under 30 days', () => C.xirr([{ t: D('2025-01-01'), a: -100 }, { t: D('2025-01-20'), a: 101 }]) === null && C.pct(null) === 'n/a');
  test('Indian number format', () => {
    const a = [C.inr(2920000), C.inr(85000000), C.inr(45678), C.inrFull(1234567), C.inr(-150000)];
    return { pass: a[0] === '₹29.20 L' && a[1] === '₹8.50 Cr' && a[2] === '₹45,678' && a[3] === '₹12,34,567' && a[4] === '−₹1.50 L', detail: a.join(' | ') };
  });
  test('Projection: extra monthly SIP needed closes the gap', () => {
    const now = D('2026-12-29');
    const g = { id: 'g1', name: 'T', targetAmount: 5000000, goalDate: '2036-12' };
    const h = H('x', 'A', 10000, { sipStart: '2027-01-06' });
    const ctx = mkCtx({ holdings: [h], goals: [g], series: { A: flatSeries('2020-01-01', '2026-12-28') }, now, settings: { expectedReturns: { A: 12 } } });
    const x = C.computeGoal(g, ctx);
    const h2 = H('y', 'A', x.needed, { sipStart: '2027-01-06' });
    const ctx2 = mkCtx({ holdings: [h, h2], goals: [g], series: { A: flatSeries('2020-01-01', '2026-12-28') }, now, settings: { expectedReturns: { A: 12 } } });
    const x2 = C.computeGoal(g, ctx2);
    return { pass: x.gap < 0 && near(x2.projected, g.targetAmount, 1), detail: `needed ${C.inrFull(x.needed)}/month, projected after ${C.inrFull(x2.projected)} vs target ${C.inrFull(g.targetAmount)}` };
  });
  test('Projection of a ₹10,000 SIP for 12 months at 12%', () => {
    const now = D('2026-12-29'); const T = D('2027-12-31');
    const h = H('z', 'A', 10000, { sipStart: '2027-01-06' });
    const fv = C.projectHolding(h, 0, T, 0.12, now);
    let hand = 0; for (let m = 0; m < 12; m++) { const t = Date.UTC(2027, m, 6); hand += 10000 * Math.pow(1.12, (T - t) / C.YEAR); }
    return { pass: near(fv, hand, 1e-6), detail: `${fv.toFixed(2)} vs hand ${hand.toFixed(2)}` };
  });
  test('Marriage goal carries the education surplus, grown at the carry rate', () => {
    const now = D('2026-12-29');
    const edu = { id: 'e', name: 'Edu', targetAmount: 100000, goalDate: '2030-06' };
    const mar = { id: 'm', name: 'Mar', targetAmount: 100000, goalDate: '2035-06', carryFromGoalId: 'e' };
    const h = { ...H('h', 'A', 0), goalId: 'e', sipStart: '2026-01-06' };
    const lumpsE = [{ id: 'l', holdingId: 'h', goalId: 'e', schemeCode: 'A', date: '2026-01-06', amount: 200000 }];
    const ctx = mkCtx({ holdings: [h], lumps: lumpsE, goals: [edu, mar], series: { A: flatSeries('2025-01-01', '2026-12-28') }, now, stampDuty: false, settings: { expectedReturns: { A: 8 } } });
    const e = C.computeGoal(edu, ctx); const m = C.computeGoal(mar, ctx);
    const yrs = (C.goalEnd('2035-06') - C.goalEnd('2030-06')) / C.YEAR;
    const hand = (e.projected - 100000) * Math.pow(1.09, yrs);
    return { pass: near(m.carry, hand, 0.01) && m.carry > 0, detail: `carry ${C.inrFull(m.carry)} vs hand ${C.inrFull(hand)}` };
  });
  test('NAV history encode/decode round trip', () => {
    const s = [[D('2025-01-01'), 12.3456], [D('2025-01-02'), 12.5], [D('2025-01-06'), 13]];
    const back = C.decodeSeries(C.encodeSeries(s));
    return back.length === 3 && back.every((p, i) => p[0] === s[i][0] && p[1] === s[i][1]);
  });
  test('mfapi history parsing (newest first, dd-mm-yyyy)', () => {
    const s = C.parseMfapiHistory({ data: [{ date: '24-12-2026', nav: '95.64310' }, { date: '23-12-2026', nav: '95.1' }] });
    return s.length === 2 && s[0][0] === D('2026-12-23') && s[1][1] === 95.6431;
  });
  test('Default expected return by fund type', () => {
    const r = [C.defaultReturn('Kotak Arbitrage Fund - Direct Plan - Growth'), C.defaultReturn('Axis Liquid Fund - Direct Plan - Growth'), C.defaultReturn('UTI Nifty 50 Index Fund - Direct Plan - Growth'), C.defaultReturn('HDFC Flexi Cap Fund - Direct Plan - Growth'), C.defaultReturn('HSBC Midcap Fund - Direct Plan - Growth'), C.defaultReturn('Invesco India Smallcap Fund - Direct Plan - Growth'), C.defaultReturn('Motilal Oswal S&P 500 Index Fund - Direct Plan - Growth')];
    return { pass: r.join(',') === '7,6.5,11,12,13,13,11', detail: r.join(', ') };
  });
  test('Lump sum with no NAV yet is shown at cost, not ₹0', () => {
    const h = H('nc', 'Z', 0);
    const ctx = mkCtx({ holdings: [h], lumps: [{ id: 'l', holdingId: 'nc', goalId: 'g1', schemeCode: 'Z', date: '2026-12-31', amount: 150000 }], series: {}, now: D('2026-12-31') });
    const c = C.computeHolding(h, ctx);
    return { pass: c.value === 150000 && c.gain === 0 && c.navMissing, detail: `value ${c.value}, gain ${c.gain}` };
  });
  test('Lump sum dated after the last NAV uses the last NAV', () => {
    const h = H('ln', 'A', 0);
    const ctx = mkCtx({ holdings: [h], lumps: [{ id: 'l', holdingId: 'ln', goalId: 'g1', schemeCode: 'A', date: '2026-12-31', amount: 100000 }], series: { A: flatSeries('2026-12-01', '2026-12-29', 50) }, now: D('2026-12-31'), stampDuty: false });
    const c = C.computeHolding(h, ctx);
    return { pass: near(c.value, 100000, 1e-6) && near(c.units, 2000, 1e-9), detail: `units ${c.units}, value ${c.value}` };
  });
  test('FD: ₹1,00,000 at 7% quarterly for exactly 1 year = ₹1,07,186', () => {
    const h = { id: 'fd', goalId: 'g1', kind: 'fd', schemeCode: 'FD-fd', schemeName: 'SBI FD', fdRate: 7, fdCompounding: 'quarterly', sipAmount: 0, sipStart: '2025-01-01' };
    const asOf = D('2025-01-01') + C.YEAR;
    const ctx = mkCtx({ holdings: [h], lumps: [{ id: 'l', holdingId: 'fd', goalId: 'g1', schemeCode: 'FD-fd', date: '2025-01-01', amount: 100000 }], series: {}, now: asOf });
    const c = C.computeHolding(h, ctx);
    const hand = 100000 * Math.pow(1 + 0.07 / 4, 4); // 1,07,185.90
    return { pass: near(c.value, hand, 0.01) && near(c.xirr, Math.pow(1.0175, 4) - 1, 1e-6), detail: `value ${c.value.toFixed(2)} vs hand ${hand.toFixed(2)}, XIRR ${(c.xirr * 100).toFixed(3)}%` };
  });
  test('FD: interest stops at maturity; simple interest option', () => {
    const h = { id: 'fd2', kind: 'fd', fdRate: 8, fdCompounding: 'simple', fdMaturity: '2026-01-01' };
    const v = C.fdValue(h, 100000, D('2025-01-01'), D('2027-06-01'));
    const hand = 100000 * (1 + 0.08 * ((D('2026-01-01') - D('2025-01-01')) / C.YEAR));
    return { pass: near(v, hand, 0.01), detail: `${v.toFixed(2)} vs ${hand.toFixed(2)}` };
  });
  test('FD projection grows at its effective annual rate', () => {
    const h = { kind: 'fd', fdRate: 7, fdCompounding: 'quarterly' };
    return near(C.expectedReturn(h, { settings: { scenario: 'optimistic' } }), Math.pow(1.0175, 4) - 1, 1e-12);
  });
  test('Seed has exactly 8 goals and no funds', () => C.SEED_GOALS.length === 8 && C.SEED_GOALS.every(g => !('schemeCode' in g) && !('sipAmount' in g)));
  return results;
}
