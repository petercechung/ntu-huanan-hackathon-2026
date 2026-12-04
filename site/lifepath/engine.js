/* LifePath engine: deterministic, seeded Monte Carlo for household cash flows.
 * All money in 萬 TWD. Inputs in "today's money" are inflated each year; outputs are deflated back.
 * Works in the browser (window.LifeEngine) and in Node (module.exports) so it can be tested.
 */
(function (root) {
  'use strict';
  var CLASSES = ['cash', 'bond', 'twEq', 'glEq', 'usd', 're'];
  var CORR = [
    [1.0, 0.1, 0.0, 0.0, 0.0, 0.0],
    [0.1, 1.0, 0.0, 0.1, 0.1, 0.1],
    [0.0, 0.0, 1.0, 0.7, -0.2, 0.3],
    [0.0, 0.1, 0.7, 1.0, 0.2, 0.3],
    [0.0, 0.1, -0.2, 0.2, 1.0, 0.0],
    [0.0, 0.1, 0.3, 0.3, 0.0, 1.0]
  ];
  var GRADES = [
    { label: '保守型', rrMax: 2, eqBase: 0.25, eqFloor: 0.10, usd: 0.05 },
    { label: '穩健型', rrMax: 4, eqBase: 0.50, eqFloor: 0.25, usd: 0.10 },
    { label: '積極型', rrMax: 5, eqBase: 0.75, eqFloor: 0.35, usd: 0.10 }
  ];

  function cholesky(m) {
    var n = m.length, L = [];
    for (var i = 0; i < n; i++) { L.push(new Array(n).fill(0)); }
    for (i = 0; i < n; i++) {
      for (var j = 0; j <= i; j++) {
        var s = m[i][j];
        for (var k = 0; k < j; k++) s -= L[i][k] * L[j][k];
        L[i][j] = i === j ? Math.sqrt(Math.max(s, 1e-12)) : s / L[j][j];
      }
    }
    return L;
  }
  var CHOL = cholesky(CORR);

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var shockCache = { key: '', z: null };
  /** Correlated standard normal shocks, N paths x T years x 6 classes, cached per (seed, N, T). */
  function shocks(seed, N, T) {
    var key = seed + '|' + N + '|' + T;
    if (shockCache.key === key) return shockCache.z;
    var rnd = mulberry32(seed), z = new Float64Array(N * T * 6), e = new Array(6);
    for (var i = 0; i < N * T; i++) {
      for (var k = 0; k < 6; k += 2) {
        var u1 = Math.max(rnd(), 1e-12), u2 = rnd(), r = Math.sqrt(-2 * Math.log(u1));
        e[k] = r * Math.cos(2 * Math.PI * u2); e[k + 1] = r * Math.sin(2 * Math.PI * u2);
      }
      for (var a = 0; a < 6; a++) {
        var s = 0;
        for (var b = 0; b <= a; b++) s += CHOL[a][b] * e[b];
        z[i * 6 + a] = s;
      }
    }
    shockCache = { key: key, z: z };
    return z;
  }

  function salaryAt(pts, age) {
    if (age <= pts[0][0]) return pts[0][1];
    for (var i = 1; i < pts.length; i++) {
      if (age <= pts[i][0]) {
        var a = pts[i - 1], b = pts[i];
        return a[1] + (b[1] - a[1]) * (age - a[0]) / (b[0] - a[0]);
      }
    }
    return pts[pts.length - 1][1];
  }

  function grade(P) { return GRADES[P.gradeIdx]; }

  /** Deterministic yearly flows for a given retirement age (everything except market returns). */
  function buildFlows(P, R) {
    var T = P.endAge - P.age + 1, a = P.assets, infl = P.A.infl / 100;
    var f = { T: T, net: new Float64Array(T), reAdj: new Float64Array(T), I: new Float64Array(T),
      bal: new Float64Array(T), cv: new Float64Array(T), spend: new Float64Array(T), cashNeed: new Float64Array(T) };
    var out = new Float64Array(T + 2), cv = a.insCV;
    for (var t = 0; t < T; t++) {
      var age = P.age + t, I = Math.pow(1 + infl, t), work = age < R;
      var inc = work ? salaryAt(P.salaryPts, age) : 0;           // salary curve is nominal
      var pens = age >= 65 ? P.pension * 12 * I : 0;
      var spend = (work ? P.living : P.retireSpend) * I;
      var ev = 0;
      for (var i = 0; i < P.events.length; i++) {
        var e = P.events[i];
        if (age >= e.from && age <= e.to) ev += (e.kind === 'in' ? 1 : -1) * e.amt * (e.infl === false ? 1 : I);
      }
      var mort = a.reMortgage > 0 && age < a.payoffAge ? a.mortgagePay : 0;
      var rent = a.reValue > 0 ? a.rent * 12 * I : 0;
      var prem = age < a.premiumUntil ? a.premium : 0;
      var ann = age >= a.annuityAge ? a.annuity : 0;
      f.I[t] = I; f.spend[t] = spend;
      f.net[t] = inc + pens + rent + ann - spend - mort - prem + ev;
      f.reAdj[t] = -rent + mort;                                   // applied once the property has been sold
      f.bal[t] = a.reMortgage > 0 && a.payoffAge > P.age ? a.reMortgage * Math.max(0, (a.payoffAge - age) / (a.payoffAge - P.age)) : 0;
      f.cv[t] = cv; cv = cv * (1 + a.insRate / 100) + prem * 0.8;
      out[t] = Math.max(0, -f.net[t]);
    }
    for (t = 0; t < T; t++) f.cashNeed[t] = out[t + 1] + out[t + 2] + 0.5 * f.spend[t];
    return f;
  }

  function liquid0(P) { var a = P.assets; return a.cash + a.bond + a.twEq + a.glEq + a.usd; }

  function currentWeights(P) {
    var a = P.assets, L = liquid0(P);
    if (L <= 0) return { cash: 1, bond: 0, twEq: 0, glEq: 0, usd: 0 };
    return { cash: a.cash / L, bond: a.bond / L, twEq: a.twEq / L, glEq: a.glEq / L, usd: a.usd / L };
  }

  /** Recommended weights: cash bucket for the next 2 years of outflows, equity glide path by risk grade. */
  function targetWeights(P, age, cashNeed, W) {
    var g = grade(P);
    var eq = age <= 45 ? g.eqBase : Math.max(g.eqFloor, g.eqBase - 0.015 * (age - 45));
    var cash = W > 0 ? Math.min(0.6, Math.max(0.03, cashNeed / W)) : 0.03;
    var usd = g.usd, rest = Math.max(0, 1 - cash - usd);
    eq = Math.min(eq, rest);
    return { cash: cash, bond: rest - eq, twEq: eq * 0.35, glEq: eq * 0.65, usd: usd };
  }

  /**
   * Run the Monte Carlo. mode: 'target' (recommended allocation) or 'current'.
   * Returns success probability and, when collect=true, yearly P10/P50/P90 of real net worth.
   */
  function simulate(P, R, mode, collect) {
    var f = buildFlows(P, R), T = f.T, N = P.paths, Z = shocks(P.seed, N, T);
    var mu = [], sd = [];
    CLASSES.forEach(function (c) { mu.push(P.A[c].mu / 100); sd.push(P.zeroVol ? 0 : P.A[c].sd / 100); });
    var cw = currentWeights(P), fails = 0, W0 = liquid0(P);
    var nw = collect ? [] : null, depl = collect ? [] : null;
    if (collect) for (var t0 = 0; t0 < T; t0++) nw.push(new Float64Array(N));
    var r = new Array(6);
    for (var p = 0; p < N; p++) {
      var W = W0, V = P.assets.reValue, sold = V <= 0, failed = false;
      for (var t = 0; t < T; t++) {
        var o = (p * T + t) * 6;
        for (var k = 0; k < 6; k++) r[k] = Math.max(-0.95, mu[k] + sd[k] * Z[o + k]);
        var w = mode === 'target' ? targetWeights(P, P.age + t, f.cashNeed[t], W) : cw;
        var rp = w.cash * r[0] + w.bond * r[1] + w.twEq * r[2] + w.glEq * r[3] + w.usd * r[4];
        W = W * (1 + rp) + f.net[t] + (sold ? f.reAdj[t] : 0);
        if (!sold) V *= 1 + r[5];
        if (W < 0 && !sold) { W += Math.max(0, V - f.bal[t]) * 0.95; sold = true; V = 0; }  // sell the home if cash runs out
        if (W < 0) { if (!failed) { failed = true; fails++; if (collect) depl.push(P.age + t); } W = 0; }
        if (collect) nw[t][p] = (W + (sold ? 0 : Math.max(0, V - f.bal[t])) + f.cv[t]) / f.I[t];
      }
    }
    var res = { success: 1 - fails / N, R: R, mode: mode };
    if (collect) {
      res.ages = []; res.p10 = []; res.p50 = []; res.p90 = [];
      for (t = 0; t < T; t++) {
        var s = nw[t].slice().sort();
        res.ages.push(P.age + t);
        res.p10.push(s[Math.floor(0.1 * (N - 1))]); res.p50.push(s[Math.floor(0.5 * (N - 1))]); res.p90.push(s[Math.floor(0.9 * (N - 1))]);
      }
      res.depletion = depl;
    }
    return res;
  }

  /** Earliest retirement age whose success probability reaches each threshold (same seed for every age). */
  function retireAges(P, mode) {
    var out = { p50: null, p10: null, curve: [] };
    for (var R = P.age + 1; R <= 70; R++) {
      var s = simulate(P, R, mode, false).success;
      out.curve.push([R, s]);
      if (out.p50 === null && s >= 0.5) out.p50 = R;
      if (out.p10 === null && s >= 0.9) out.p10 = R;
    }
    return out;
  }

  /** Engine self-test against closed-form compound growth. */
  function selfTest(base) {
    var P = JSON.parse(JSON.stringify(base));
    P.age = 30; P.endAge = 40; P.zeroVol = true; P.A.infl = 0; P.A.cash.mu = 5; P.paths = 10;
    P.salaryPts = [[20, 0], [70, 0]]; P.living = 0; P.retireSpend = 0; P.pension = 0; P.events = [];
    P.assets = { cash: 100, bond: 0, twEq: 0, glEq: 0, usd: 0, reValue: 0, reMortgage: 0, mortgagePay: 0, payoffAge: 0, rent: 0,
      insCV: 0, insRate: 0, premium: 0, premiumUntil: 0, annuity: 0, annuityAge: 99 };
    var sim = simulate(P, 99, 'current', true);
    var got = sim.p50[sim.p50.length - 1], want = 100 * Math.pow(1.05, 11);
    var lines = ['測試 1：100 萬全放 5% 定存、無收支、無波動，30→40 歲共 11 年',
      '  引擎：' + got.toFixed(4) + ' 萬　公式 100×1.05^11：' + want.toFixed(4) + ' 萬　' + (Math.abs(got - want) < 1e-6 ? '✓ 一致' : '✗ 不一致')];
    P.living = 10;
    var sim2 = simulate(P, 99, 'current', true), want2 = 100;
    for (var i = 0; i < 11; i++) want2 = want2 * 1.05 - 10;
    var got2 = sim2.p50[sim2.p50.length - 1];
    lines.push('測試 2：同上，但每年花 10 萬（年底支出）',
      '  引擎：' + got2.toFixed(4) + ' 萬　逐年手算：' + want2.toFixed(4) + ' 萬　' + (Math.abs(got2 - want2) < 1e-6 ? '✓ 一致' : '✗ 不一致'));
    var a1 = simulate(base, base.retireAge, 'target', false).success, a2 = simulate(base, base.retireAge, 'target', false).success;
    lines.push('測試 3：同樣輸入＋種子 ' + base.seed + ' 跑兩次：' + (a1 * 100).toFixed(1) + '% / ' + (a2 * 100).toFixed(1) + '%　' + (a1 === a2 ? '✓ 可重現' : '✗'));
    return { ok: Math.abs(got - want) < 1e-6 && Math.abs(got2 - want2) < 1e-6 && a1 === a2, text: lines.join('\n') };
  }

  var api = { CLASSES: CLASSES, GRADES: GRADES, simulate: simulate, retireAges: retireAges, buildFlows: buildFlows,
    targetWeights: targetWeights, currentWeights: currentWeights, liquid0: liquid0, salaryAt: salaryAt, selfTest: selfTest };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.LifeEngine = api;
})(this);
