/* 週轉雷達 2.0 engine — seeded, reproducible weekly cash Monte Carlo for an SME supplier.
 * All money in 萬 TWD. Week 0 starts 2026-12-07 (Mon); 52 weekly steps.
 * Browser: window.RadarEngine ; Node: module.exports (so judges can `node -e` it).
 */
(function (root) {
  'use strict';
  var DAY0 = Date.UTC(2026, 11, 7), H = 364, W = 52;

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function normal(rnd) {
    var u1 = Math.max(rnd(), 1e-12), u2 = rnd();
    return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  }
  function dayOf(y, m, d) { return Math.round((Date.UTC(y, m - 1, d) - DAY0) / 864e5); }
  function dayOfStr(s) { var p = String(s).split('-'); return dayOf(+p[0], +p[1], +p[2]); }
  function dateOf(day) { return new Date(DAY0 + day * 864e5); }
  function md(day) { var d = dateOf(day); return (d.getUTCMonth() + 1) + '/' + d.getUTCDate(); }
  function ymd(day) { var d = dateOf(day); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0'); }
  function endOfMonthDay(m) { // m = 0 → Dec 2026
    var y = 2026 + Math.floor((11 + m) / 12), mo = ((11 + m) % 12 + 12) % 12; // 0-based month
    return Math.round((Date.UTC(y, mo + 1, 0) - DAY0) / 864e5);
  }
  function wk(day) { return Math.max(0, Math.min(W - 1, Math.floor(day / 7))); }
  function q(sorted, p) { var i = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1)))); return sorted[i]; }

  var DEFAULT_PARAMS = {
    N: 1000, seed: 20261204,
    delayBase: 5,      // 天：上市買方平均晚付天數（經驗分布中心）
    delaySd: 8,        // 天：延遲的離散程度
    beta: 6,           // 天：營收年增率每下跌 10%，平均多晚付幾天
    elasticity: 0.8,   // 買方營收年減 X% → 給你的訂單平均減 elasticity·X%
    orderSd: 0.06,     // 每月訂單隨機波動（標準差）
    defaultYoy: -20,   // 年增率低於此值才考慮倒帳
    defaultProb: 0.03, // 嚴重衰退買方一年內倒帳機率（重大衰退才啟用）
    fxVol: 0.05,       // 美元匯率一年波動
    costRatio: 0.52,   // 原料＋外包占營收比例
    costLagDays: 30,   // 原料月結天數
    zeroVol: false
  };

  /** Build all cash-flow "templates" that don't depend on random draws. */
  function prepare(inp) {
    var P = Object.assign({}, DEFAULT_PARAMS, inp.params || {});
    var g = inp.growth || []; // 12 numbers: % vs today for month m (0 = Dec 2026)
    var invoices = [], costs = [], events = [];
    (inp.buyers || []).forEach(function (b, bi) {
      var lags = Math.ceil(b.terms / 30) + 1;
      for (var m = -lags; m < 12; m++) {
        var issue = endOfMonthDay(m), due = issue + b.terms;
        if (due < 0 || issue >= H) continue;
        var grow = m < 0 ? 1 : 1 + (g[m] || 0) / 100;
        invoices.push({ id: b.code + '-' + m, bi: bi, m: m, issue: issue, due: due, base: b.sales * grow, usd: b.ccy === 'USD', past: m < 0 });
      }
    });
    // raw-material / outsourcing payments follow your own production (sum of buyer orders)
    for (var m = -1; m < 12; m++) {
      var payDay = endOfMonthDay(m) + P.costLagDays;
      if (payDay < 0 || payDay >= H) continue;
      costs.push({ m: m, day: payDay, grow: m < 0 ? 1 : 1 + (g[m] || 0) / 100 });
    }
    (inp.events || []).forEach(function (e) {
      var amt = (e.kind === 'in' ? 1 : -1) * (+e.amt || 0);
      if (e.type === 'recurring') {
        for (var mm = 0; mm < 13; mm++) {
          var y = 2026 + Math.floor((11 + mm) / 12), mo = (11 + mm) % 12 + 1;
          var d = dayOf(y, mo, Math.min(+e.day || 1, 28));
          if (d >= 0 && d < H) events.push({ day: d, amt: amt, name: e.name, payroll: !!e.payroll, tax: !!e.tax });
        }
      } else {
        var d1 = dayOfStr(e.date);
        if (d1 >= 0 && d1 < H) events.push({ day: d1, amt: amt, name: e.name, payroll: !!e.payroll, tax: !!e.tax, once: true });
      }
    });
    return { P: P, invoices: invoices, costs: costs, events: events };
  }

  /** Core simulation. opt: remedies {autoDraw, loan:{amt,day,repay,rate}, inflow:{amt,day}, factor:{ids:{}, adv, rate, fee}} */
  function simulate(inp, opt) {
    opt = opt || {};
    var T = prepare(inp), P = T.P, N = P.zeroVol ? 1 : P.N, buyers = inp.buyers || [], co = inp.company || {};
    var nb = buyers.length, rnd = mulberry32(P.seed >>> 0);
    var bal = new Float64Array(N * W), interest = new Float64Array(N), factorCost = new Float64Array(N);
    var recvW = new Float64Array(W), payW = new Float64Array(W), defaults = 0;
    var avail = Math.max(0, (co.creditLimit || 0) - (co.creditUsed || 0));
    var stress = buyers.map(function (b) { return Math.max(0, -(b.yoy || 0) / 10); });
    for (var n = 0; n < N; n++) {
      var flow = new Float64Array(W);
      // ---- per-path draws (fixed order so every remedy sees the same random world) ----
      var zB = [], zO = [], defDay = [], zM = [];
      for (var b = 0; b < nb; b++) {
        zB.push(normal(rnd)); zO.push(normal(rnd));
        var u = rnd(), u2 = rnd(), severe = (buyers[b].yoy || 0) < P.defaultYoy;
        var pd = severe ? P.defaultProb * Math.min(3, (P.defaultYoy - buyers[b].yoy) / 10 + 1) : 0;
        defDay.push(!P.zeroVol && u < pd ? Math.floor(u2 * H) : Infinity);
        var row = []; for (var m = 0; m < 12; m++) row.push(normal(rnd)); zM.push(row);
      }
      var zFx = normal(rnd), zI = []; for (var i = 0; i < T.invoices.length; i++) zI.push(normal(rnd));
      if (P.zeroVol) { zB = zB.map(function () { return 0; }); zO = zO.map(function () { return 0; }); zFx = 0; zI = zI.map(function () { return 0; }); zM = zM.map(function (r) { return r.map(function () { return 0; }); }); }
      // order level per buyer per month (orders react from next month; this month half)
      var level = [];
      for (b = 0; b < nb; b++) {
        var cut = P.elasticity * Math.min(0, buyers[b].yoy || 0) / 100, row2 = [];
        for (m = 0; m < 12; m++) {
          var ramp = m === 0 ? 0.5 : 1;
          row2.push(Math.max(0, 1 + ramp * cut + P.orderSd * (0.6 * zO[b] + 0.8 * zM[b][m])));
        }
        level.push(row2);
      }
      // ---- receipts ----
      T.invoices.forEach(function (iv, k) {
        var amt = iv.base * (iv.past ? 1 : level[iv.bi][iv.m]);
        var delay = Math.max(0, P.delayBase + P.beta * stress[iv.bi] + P.delaySd * (0.7 * zB[iv.bi] + 0.7 * zI[k]));
        var day = Math.round(iv.due + delay);
        if (iv.usd) amt *= 1 + P.fxVol * Math.sqrt(Math.max(0, day) / 365) * zFx;
        var lost = day >= defDay[iv.bi];
        var f = opt.factor && opt.factor.ids[iv.id];
        if (f) {
          var advDay = Math.max(0, iv.issue), adv = opt.factor.adv * amt;
          flow[wk(advDay)] += adv;
          factorCost[n] += adv * (opt.factor.fee || 0) + adv * opt.factor.rate * Math.max(0, day - advDay) / 365;
          flow[wk(advDay)] -= adv * (opt.factor.fee || 0);
          if (!lost && day < H) flow[wk(day)] += amt - adv - adv * opt.factor.rate * Math.max(0, day - advDay) / 365;
          return;
        }
        if (lost) { if (n === 0 || P.zeroVol) {} return; }
        if (day < H) { flow[wk(day)] += amt; if (n < 200) recvW[wk(day)] += amt / Math.min(N, 200); }
      });
      for (b = 0; b < nb; b++) if (defDay[b] < H) { defaults++; break; }
      // ---- costs follow own production ----
      T.costs.forEach(function (c) {
        var prod = 0;
        for (var b2 = 0; b2 < nb; b2++) prod += buyers[b2].sales * c.grow * (c.m < 0 ? 1 : level[b2][c.m]);
        var a = P.costRatio * prod; flow[wk(c.day)] -= a; if (n < 200) payW[wk(c.day)] += a / Math.min(N, 200);
      });
      T.events.forEach(function (e) { flow[wk(e.day)] += e.amt; if (n < 200 && e.amt < 0) payW[wk(e.day)] += -e.amt / Math.min(N, 200); });
      if (opt.loan) { flow[wk(opt.loan.day)] += opt.loan.amt; if (opt.loan.repay < H) flow[wk(opt.loan.repay)] -= opt.loan.amt * (1 + opt.loan.rate * (opt.loan.repay - opt.loan.day) / 365); }
      if (opt.inflow) flow[wk(opt.inflow.day)] += opt.inflow.amt;
      // ---- roll balance ----
      var B = co.cash || 0, drawn = 0;
      for (var w = 0; w < W; w++) {
        B += flow[w];
        if (opt.autoDraw) {
          var it = drawn * (co.creditRate || 3) / 100 / 52; interest[n] += it; B -= it;
          if (B < 0) { var d = Math.min(avail - drawn, -B); drawn += d; B += d; }
          else if (drawn > 0) { var r = Math.min(drawn, B); drawn -= r; B -= r; }
        }
        bal[n * W + w] = B;
      }
    }
    // ---- statistics ----
    var weeks = [], col = new Float64Array(N);
    for (var w2 = 0; w2 < W; w2++) {
      var neg = 0;
      for (var n2 = 0; n2 < N; n2++) { col[n2] = bal[n2 * W + w2]; if (col[n2] < 0) neg++; }
      var s = Array.prototype.slice.call(col).sort(function (a, b) { return a - b; });
      weeks.push({ w: w2, label: md(w2 * 7), p10: q(s, 0.1), p50: q(s, 0.5), p90: q(s, 0.9), pNeg: neg / N, recv: recvW[w2], pay: payW[w2] });
    }
    var firstGap = -1, lastGap = -1, worst = Infinity, worstW = 0;
    weeks.forEach(function (x) { if (x.p10 < 0) { if (firstGap < 0) firstGap = x.w; lastGap = x.w; } if (x.p10 < worst) { worst = x.p10; worstW = x.w; } });
    var p50neg = -1; weeks.some(function (x) { if (x.p50 < 0) { p50neg = x.w; return true; } return false; });
    // min cumulative net flow over first 13 weeks (for 營運水位)
    var mins13 = [], mins52 = [];
    for (n = 0; n < N; n++) {
      var mn13 = 0, mn52 = 0;
      for (w = 0; w < W; w++) { var c2 = bal[n * W + w] - (co.cash || 0); if (w < 13) mn13 = Math.min(mn13, c2); mn52 = Math.min(mn52, c2); }
      mins13.push(mn13); mins52.push(mn52);
    }
    mins13.sort(function (a, b) { return a - b; }); mins52.sort(function (a, b) { return a - b; });
    var payrolls = T.events.filter(function (e) { return e.payroll && e.day < 13 * 7 * 4; }).map(function (e) {
      return { day: e.day, date: md(e.day), name: e.name, amt: -e.amt, pShort: weeks[wk(e.day)].pNeg };
    });
    var mean = function (arr) { var t = 0; for (var i2 = 0; i2 < arr.length; i2++) t += arr[i2]; return t / arr.length; };
    return {
      N: N, weeks: weeks, firstGap: firstGap, lastGap: lastGap, worstP10: worst, worstWeek: worstW,
      maxPNeg: Math.max.apply(null, weeks.map(function (x) { return x.pNeg; })),
      runwayWeeks: p50neg < 0 ? 52 : p50neg,
      need13P10: -q(mins13, 0.1), need52P10: -q(mins52, 0.1),
      payrolls: payrolls, events: T.events, invoices: T.invoices, defaultsShare: defaults / N,
      interestMean: mean(interest), factorCostMean: mean(factorCost), params: P
    };
  }

  /** "Excel 平均法": no delays, no order shocks, no FX/default — what a spreadsheet would show. */
  function excel(inp) {
    var p = Object.assign({}, DEFAULT_PARAMS, inp.params || {}, { zeroVol: true, delayBase: 0, delaySd: 0, beta: 0, elasticity: 0 });
    return simulate(Object.assign({}, inp, { params: p }));
  }

  /** Hand-computed cumulative sum (independent loop over a flat cash-flow list) for selfTest. */
  function handSum(inp) {
    var T = prepare(inp), co = inp.company, list = [];
    T.invoices.forEach(function (iv) { list.push([iv.due, iv.base]); });
    var prod = (inp.buyers || []).reduce(function (s, b) { return s + b.sales; }, 0);
    T.costs.forEach(function (c) { list.push([c.day, -T.P.costRatio * prod * c.grow]); });
    T.events.forEach(function (e) { list.push([e.day, e.amt]); });
    var out = [], B = co.cash;
    for (var w = 0; w < W; w++) {
      list.forEach(function (x) { if (x[0] < H && Math.max(0, Math.min(W - 1, Math.floor(x[0] / 7))) === w) B += x[1]; });
      out.push(B);
    }
    return out;
  }

  function selfTest(inp) {
    inp = inp || root.RadarDefaults || {};
    var lines = [], ok = true;
    var p0 = Object.assign({}, inp.params, { zeroVol: true, delayBase: 0, delaySd: 0, beta: 0, elasticity: 0, orderSd: 0 });
    var r0 = simulate(Object.assign({}, inp, { params: p0 })), hand = handSum(Object.assign({}, inp, { params: p0 }));
    var maxErr = 0; r0.weeks.forEach(function (x, i) { maxErr = Math.max(maxErr, Math.abs(x.p50 - hand[i])); });
    var t1 = maxErr < 1e-6; ok = ok && t1;
    lines.push((t1 ? '✅' : '❌') + ' 零波動＋零延遲：模擬 52 週餘額 = 手算累加（最大誤差 ' + maxErr.toExponential(1) + ' 萬）');
    var pa = Object.assign({}, inp.params, { N: 300 });
    var a = simulate(Object.assign({}, inp, { params: pa })), b = simulate(Object.assign({}, inp, { params: pa }));
    var same = a.weeks.every(function (x, i) { return x.p10 === b.weeks[i].p10 && x.p90 === b.weeks[i].p90; });
    ok = ok && same; lines.push((same ? '✅' : '❌') + ' 同一個種子跑兩次：P10/P90 完全相同');
    var hi = simulate(Object.assign({}, inp, { params: Object.assign({}, pa, { beta: 20 }) }));
    var mono = hi.worstP10 <= a.worstP10 + 1e-9; ok = ok && mono;
    lines.push((mono ? '✅' : '❌') + ' 延遲敏感度 β 調高 → 最壞缺口不會變小（' + Math.round(a.worstP10) + ' → ' + Math.round(hi.worstP10) + ' 萬）');
    return { ok: ok, text: lines.join('\n') };
  }

  /* ---------------- prescription ---------------- */
  var RISK = [
    { label: '保守', cap: 2, bondShare: 0, margin: 0.30, baseMonths: 1.0 },
    { label: '穩健', cap: 3, bondShare: 0.20, margin: 0.15, baseMonths: 0.5 },
    { label: '積極', cap: 4, bondShare: 0.35, margin: 0.05, baseMonths: 0.25 }
  ];

  function monthlyFixed(inp) {
    return (inp.events || []).filter(function (e) { return e.type === 'recurring' && e.kind !== 'in'; }).reduce(function (s, e) { return s + (+e.amt || 0); }, 0);
  }

  function remedies(inp, res, minAmt) {
    var co = inp.company, out = [];
    minAmt = minAmt || 0;
    if (res.firstGap < 0 && minAmt <= 0) return { gap: 0, list: [] };
    var fg = res.firstGap, lg = res.lastGap;
    if (fg < 0) { // 沒有 P10 缺口但預備水位不足：融資期間 = P10 餘額低於「預備水位差額」的那幾週
      res.weeks.forEach(function (x) { if (x.p10 < minAmt) { if (fg < 0) fg = x.w; lg = x.w; } });
      if (fg < 0) { fg = 2; lg = 24; }
    }
    res = Object.assign({}, res, { firstGap: fg, lastGap: lg, worstWeek: res.firstGap < 0 ? 12 : res.worstWeek });
    var G = Math.max(Math.ceil(-Math.min(0, res.worstP10) * 1.1 / 10) * 10, Math.ceil(minAmt / 10) * 10), d0 = Math.max(0, fg * 7 - 7), d1 = Math.min(H + 30, (lg + 3) * 7);
    var days = d1 - d0, weeks = Math.ceil(days / 7);
    var after = function (opt) { var r = simulate(inp, opt); return r; };
    // 1. 應收帳款承購：只挑夠用的發票（最早開立、買方最健康者優先）
    var cands = res.invoices.filter(function (iv) { return iv.issue <= res.firstGap * 7 + 14 && iv.due > res.firstGap * 7 + 14; })
      .sort(function (a, b) { return (b.due - a.due); });
    var ids = {}, sum = 0, picked = [];
    for (var i = 0; i < cands.length && sum * 0.8 < G; i++) { ids[cands[i].id] = 1; sum += cands[i].base; picked.push(cands[i]); }
    if (picked.length) {
      var rf = after({ factor: { ids: ids, adv: 0.8, rate: 0.032, fee: 0.002 } });
      out.push({ key: 'factor', name: '應收帳款承購', bank: true, cost: rf.factorCostMean * 1e4, pAfter: rf.maxPNeg,
        detail: '只賣 ' + picked.length + ' 張發票（' + picked.map(function (p) { return inp.buyers[p.bi].name + ' ' + md(Math.max(0, p.issue)); }).join('、') + '），面額 ' + Math.round(sum) + ' 萬，先拿 8 成；年利率 3.2%＋手續費 0.2%',
        feasible: sum * 0.8 >= G * 0.9 });
    }
    // 2. 短期週轉金
    var rl = after({ loan: { amt: G, day: d0, repay: d1, rate: 0.030 } });
    out.push({ key: 'loan', name: '短期週轉金', bank: true, cost: (G * 0.030 * days / 365 + G * 0.002) * 1e4, pAfter: rl.maxPNeg,
      detail: '借 ' + G + ' 萬，' + md(d0) + ' 撥款、' + (d1 < H ? md(d1) : '期滿') + ' 還款（約 ' + weeks + ' 週），年利率 3.0%＋開辦 0.2%', feasible: true });
    // 3. 動用既有額度
    var avail = Math.max(0, co.creditLimit - co.creditUsed), rc = after({ autoDraw: true });
    out.push({ key: 'credit', name: '動用既有額度', bank: true, cost: rc.interestMean * 1e4, pAfter: rc.maxPNeg,
      detail: '尚有 ' + avail + ' 萬未動用，缺錢時自動動用、有錢就還；年利率 ' + co.creditRate + '%' + (avail < G * 0.9 ? '（只夠 ' + avail + ' 萬，不足 ' + G + ' 萬）' : ''), feasible: avail >= G * 0.9 });
    // 3b. 組合：先用既有額度，不足部分再借短期週轉金
    if (avail > 0 && avail < G * 0.9) {
      var gap2 = G - avail, rcl = after({ autoDraw: true, loan: { amt: gap2, day: d0, repay: d1, rate: 0.030 } });
      out.push({ key: 'combo', name: '既有額度＋短期週轉金', bank: true, cost: rcl.interestMean * 1e4 + (gap2 * 0.030 * days / 365 + gap2 * 0.002) * 1e4, pAfter: rcl.maxPNeg,
        detail: '先用尚未動用的 ' + avail + ' 萬額度（缺錢才動用，年利率 ' + co.creditRate + '%），不足的 ' + gap2 + ' 萬申請短期週轉金（' + md(d0) + '–' + (d1 < H ? md(d1) : '期滿') + '，年利率 3.0%＋開辦 0.2%）', feasible: true });
    }
    // 4. 提前解約定存
    var tdAmt = Math.min(co.td, G), rt = tdAmt >= 1 ? after({ inflow: { amt: tdAmt, day: d0 } }) : null;
    if (rt) out.push({ key: 'td', name: '提前解約定存', bank: true, cost: (tdAmt * (co.tdRate / 100) * (days / 365) + tdAmt * (co.tdRate / 100) * 0.5 * 0.2) * 1e4, pAfter: rt.maxPNeg,
      detail: '解約 ' + Math.round(tdAmt) + ' 萬定存；損失期間利息＋打 8 折的違約息（年利率 ' + co.tdRate + '%）', feasible: co.td >= G * 0.9 });
    // 5. 民間借貸（對照組）
    var rp = after({ loan: { amt: G, day: d0, repay: d1, rate: 0.24 } });
    out.push({ key: 'private', name: '民間借貸（對照）', bank: false, cost: G * 0.24 * days / 365 * 1e4, pAfter: rp.maxPNeg,
      detail: '月息 2%（年化 24%）的常見行情，只作比較，不建議', feasible: true });
    out.forEach(function (o) { o.cost = Math.round(o.cost); });
    out.forEach(function (o) { o.ok = o.feasible && o.pAfter <= 0.2; });
    out.sort(function (a, b) { return (b.ok - a.ok) || (b.feasible - a.feasible) || ((a.bank ? 0 : 1) - (b.bank ? 0 : 1)) || (a.cost - b.cost); });
    return { gap: G, d0: d0, d1: d1, weeks: weeks, list: out, pBefore: res.maxPNeg, residual: Math.max(0, -res.worstP10), short: minAmt };
  }

  function prescribe(inp, res) {
    var co = inp.company, R = RISK[inp.risk == null ? 1 : inp.risk], fixed = monthlyFixed(inp);
    var cur = { cash: co.cash, mmf: co.mmf, td: co.td, usd: co.usd, bond: co.bond || 0 };
    var liquid = cur.cash + cur.mmf + cur.td + cur.usd + cur.bond;
    var op = Math.max(fixed, res.need13P10) * 1.1;
    var reserve = Math.max(0, res.need52P10 - res.need13P10) * (1 + R.margin) + fixed * R.baseMonths;
    op = Math.round(op / 10) * 10; reserve = Math.round(reserve / 10) * 10;
    var idle = Math.max(0, liquid - op - reserve), short = Math.max(0, op + reserve - liquid);
    var usdNeed = Math.min(idle * 0.4, (inp.usdPayable || 0) * 6);
    var bond = R.bondShare * Math.max(0, idle - usdNeed);
    var rec = {
      cash: Math.min(liquid, op),
      mmf: 0, tdShort: 0, tdLong: 0, usd: 0, bond: 0
    };
    var rem = Math.max(0, liquid - rec.cash);
    var resv = Math.min(rem, reserve); rec.mmf = Math.round(resv * 0.5); rec.tdShort = resv - rec.mmf; rem -= resv;
    rec.usd = Math.min(rem, usdNeed); rem -= rec.usd;
    rec.bond = Math.min(rem, bond); rem -= rec.bond;
    rec.tdLong = rem;
    Object.keys(rec).forEach(function (k) { rec[k] = Math.round(rec[k]); });
    // moves: current buckets → recommended buckets (定存 current maps to tdShort+tdLong)
    var from = { '活存': cur.cash, '貨幣基金': cur.mmf, '定存': cur.td, '美元存款': cur.usd, '債券基金': cur.bond };
    var to = { '活存': rec.cash, '貨幣基金': rec.mmf, '定存': rec.tdShort + rec.tdLong, '美元存款': rec.usd, '債券基金': rec.bond };
    var give = [], take = [];
    Object.keys(from).forEach(function (k) { var d = to[k] - from[k]; if (d < -0.5) give.push([k, -d]); else if (d > 0.5) take.push([k, d]); });
    var moves = [];
    give.forEach(function (gv) {
      take.forEach(function (tk) {
        var x = Math.min(gv[1], tk[1]); if (x < 1) return;
        moves.push({ from: gv[0], to: tk[0], amt: Math.round(x) }); gv[1] -= x; tk[1] -= x;
      });
    });
    moves.sort(function (a, b) { return b.amt - a.amt; });
    return { risk: R, fixed: fixed, liquid: liquid, op: op, reserve: reserve, idle: Math.round(idle), short: Math.round(short), cur: cur, rec: rec, moves: moves };
  }

  function run(inp) {
    var res = simulate(inp), ex = excel(inp), rx = prescribe(inp, res);
    // after re-arranging per the plan, simulate again: the remaining gap is what financing must cover
    // 預備水位（貨幣基金＋可解約短期定存）T+1 可動用，所以重跑時視同可付款的現金；長天期定存／美元／債券不算
    var co2 = Object.assign({}, inp.company, { cash: rx.rec.cash + rx.rec.mmf + rx.rec.tdShort, mmf: 0, td: rx.rec.tdLong, usd: rx.rec.usd, bond: rx.rec.bond });
    var inp2 = Object.assign({}, inp, { company: co2 }), res2 = simulate(inp2), rm = remedies(inp2, res2, rx.short);
    var exGap = ex.firstGap;
    return { res: res, after: res2, excel: ex, plan: rx, rem: rm, excelBlind: res.firstGap >= 0 && exGap < 0,
      earlierWeeks: res.firstGap < 0 ? 0 : (exGap < 0 ? 52 - res.firstGap : exGap - res.firstGap) };
  }

  var api = { simulate: simulate, excel: excel, prescribe: prescribe, remedies: remedies, run: run, selfTest: selfTest, handSum: handSum,
    DEFAULT_PARAMS: DEFAULT_PARAMS, RISK: RISK, md: md, ymd: ymd, dayOfStr: dayOfStr, W: W, mulberry32: mulberry32 };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.RadarEngine = api;
})(typeof window !== 'undefined' ? window : this);
