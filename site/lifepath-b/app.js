/* LifePath B — 「AI 配置教練」. The engine (../lifepath/engine.js) is used as-is.
 * LPB below holds small deterministic UI helpers written for this page (NOT engine math):
 * goal earmarking, the monthly-saving formula, funded-by dates and the monthly split. All demo data is fictional. */
var LPB = (function () {
  'use strict';
  var CLS = ['cash', 'bond', 'twEq', 'glEq', 'usd'];
  /** [UI helper] Equity return used for long goals: engine's 35/65 TW/global split of the equity sleeve. */
  function eqMu(S) { return (0.35 * S.A.twEq.mu + 0.65 * S.A.glEq.mu) / 100; }
  /** [UI helper] Which bucket funds a goal n years away. */
  function bucketOf(n) { return n < 3 ? 'cash' : n < 10 ? 'bond' : 'mix'; }
  function bucketRate(S, b) { return b === 'cash' ? S.A.cash.mu / 100 : b === 'bond' ? S.A.bond.mu / 100 : 0.6 * eqMu(S) + 0.4 * S.A.bond.mu / 100; }
  function annuityFactor(r, n) { return Math.abs(r) < 1e-9 ? n : (Math.pow(1 + r, n) - 1) / r; }
  /** [UI helper] Required monthly saving (萬) to reach FV in n years at annual return r: FV / (((1+r)^n-1)/r) / 12. */
  function monthlySaving(FV, r, n) { if (FV <= 0) return 0; if (n <= 0) return FV / 12; return FV / annuityFactor(r, n) / 12; }
  /** [UI helper] Years until earmark e0 plus m 萬/month reaches A (today's money, inflated). null if > 60 years. */
  function fundedAfter(e0, m, r, A, infl) {
    for (var n = 1; n <= 60; n++) {
      if (e0 * Math.pow(1 + r, n) + m * 12 * annuityFactor(r, n) >= A * Math.pow(1 + infl, n) - 1e-9) return n;
    }
    return null;
  }

  /** [UI helper] Build the allocation plan from engine outputs. goalM = monthly amount to goals (null = auto). */
  function plan(S, E, goalM) {
    var f = E.buildFlows(S, S.retireAge), L = E.liquid0(S);
    var cw = E.currentWeights(S), tw = E.targetWeights(S, S.age, f.cashNeed[0], L);
    var cur = {}, tgt = {}, diff = {};
    CLS.forEach(function (c) { cur[c] = cw[c] * L; tgt[c] = tw[c] * L; diff[c] = tgt[c] - cur[c]; });
    var infl = S.A.infl / 100, emergency = Math.min(tgt.cash, 0.5 * S.living);
    var reserve = Math.max(0, tgt.cash - emergency);
    // Existing money already set aside by the recommended allocation: cash beyond the emergency fund for near goals,
    // the bond sleeve for 3–10-year goals. Long goals are funded monthly.
    // Order: own bucket first; a <3-year goal may also use the bond sleeve. Equity is only earmarked for 10+-year goals,
    // so a 3–10-year goal (e.g. the house down payment) never depends on stocks — the rest is saved monthly.
    var pool = { cash: reserve, bond: tgt.bond, eq: tgt.twEq + tgt.glEq };
    var SRC = { cash: ['cash', 'bond'], bond: ['bond'], mix: ['eq'] };
    var goals = S.events.map(function (e, i) { return { e: e, i: i }; }).filter(function (x) {
      return x.e.kind !== 'in' && x.e.from === x.e.to && x.e.from > S.age && x.e.amt > 0;
    }).sort(function (a, b) { return a.e.from - b.e.from; }).map(function (x) {
      var g = { idx: x.i, name: x.e.name, amt: x.e.amt, age: x.e.from, n: x.e.from - S.age };
      g.bucket = bucketOf(g.n); g.r = bucketRate(S, g.bucket);
      g.FV = g.amt * Math.pow(1 + infl, g.n);
      var pv = g.FV / Math.pow(1 + g.r, g.n);
      g.earmark = 0; g.src = {};
      SRC[g.bucket].forEach(function (k) { var take = Math.min(pool[k], pv - g.earmark); if (take > 1e-9) { g.src[k] = take; g.earmark += take; pool[k] -= take; } });
      g.FVrem = Math.max(0, g.FV - g.earmark * Math.pow(1 + g.r, g.n));
      g.req = monthlySaving(g.FVrem, g.r, g.n);
      return g;
    });
    var M = f.net[0] / 12, reqTotal = goals.reduce(function (s, g) { return s + g.req; }, 0);
    var G = goalM == null ? Math.max(0, Math.min(M, reqTotal)) : Math.max(0, Math.min(Math.max(M, 0), goalM));
    var left = G;
    goals.forEach(function (g) {
      g.m = Math.min(g.req, left); left -= g.m;
      g.onTime = g.m >= g.req - 1e-6;
      var n = g.req <= 1e-9 ? g.n : fundedAfter(g.earmark, g.m, g.r, g.amt, infl);
      g.fundAge = n == null ? null : S.age + Math.max(n, g.onTime ? g.n : n);
    });
    var spent = G - left, retireM = Math.max(0, M - spent);
    var inv = { bond: tw.bond, twEq: tw.twEq, glEq: tw.glEq, usd: tw.usd }, sw = tw.bond + tw.twEq + tw.glEq + tw.usd || 1;
    var retireSplit = {};
    Object.keys(inv).forEach(function (c) { retireSplit[c] = retireM * inv[c] / sw; });
    var recurring = S.events.filter(function (e) { return e.from !== e.to; });
    return { f: f, L: L, cw: cw, tw: tw, cur: cur, tgt: tgt, diff: diff, emergency: emergency, reserve: reserve, goals: goals,
      M: M, reqTotal: reqTotal, G: G, goalSpent: spent, retireM: retireM, retireSplit: retireSplit, recurring: recurring, eqMu: eqMu(S) };
  }

  return { CLS: CLS, bucketOf: bucketOf, bucketRate: bucketRate, annuityFactor: annuityFactor, monthlySaving: monthlySaving,
    fundedAfter: fundedAfter, plan: plan };
})();

if (typeof module !== 'undefined' && module.exports) { module.exports = LPB; } else { (function () {
  'use strict';
  var E = window.LifeEngine;
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var fmt = function (v) { return Math.round(v).toLocaleString('zh-TW'); };
  var f1 = function (v) { return (Math.round(v * 10) / 10).toFixed(1); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var LBL = { cash: '台幣定存', bond: '債券', twEq: '台股', glEq: '全球股票', usd: '外幣', re: '房地產', ins: '保險' };
  var COL = { cash: '#8C9BB5', bond: '#5B9DF0', twEq: '#F2A65A', glEq: '#2DD4BF', usd: '#E9C46A', re: '#A78BFA', ins: '#F472B6' };
  var BUCKET = { cash: { label: '近期金（定存／貨幣基金）', cls: 'cash' }, bond: { label: '中期金（債券基金）', cls: 'bond' }, mix: { label: '長期金（股債 60/40）', cls: 'glEq' } };
  var GOAL_ICON = function (n) { return /婚/.test(n) ? '💍' : /房|頭期/.test(n) ? '🏠' : /車/.test(n) ? '🚗' : /學|教育|小孩/.test(n) ? '🎓' : /旅/.test(n) ? '✈️' : '🎯'; };

  var CURVES = {
    steady: [[25, 100], [30, 130], [35, 160], [40, 185], [45, 205], [50, 215], [55, 220], [60, 220], [65, 220]],
    fast: [[25, 110], [30, 170], [35, 230], [40, 260], [45, 270], [50, 270], [55, 260], [60, 240], [65, 220]],
    flat: [[25, 100], [30, 112], [35, 124], [40, 136], [45, 146], [50, 154], [55, 160], [60, 162], [65, 162]],
    startup: [[25, 80], [30, 90], [35, 260], [40, 290], [45, 160], [50, 220], [55, 220], [60, 180], [65, 150]]
  };
  var EVENT_PRESETS = {
    car: { name: '換車', amt: 120, from: 40, to: 40, kind: 'out' },
    kid: { name: '小孩教育費', amt: 25, from: 36, to: 57, kind: 'out' },
    trip: { name: '每年旅遊', amt: 10, from: 32, to: 75, kind: 'out' },
    inherit: { name: '繼承收入', amt: 500, from: 60, to: 60, kind: 'in' },
    custom: { name: '自訂事件', amt: 50, from: 45, to: 45, kind: 'out' }
  };
  var KYC = [
    { q: '市場跌 20% 時你會？', a: ['全部賣掉', '先觀望', '加碼買進'] },
    { q: '投資經驗', a: ['只有存款', '基金／ETF 1–5 年', '股票 5 年以上'] },
    { q: '這筆錢多久不會用到？', a: ['3 年內', '3–10 年', '10 年以上'] }
  ];

  // Default persona — same as site/lifepath (fictional).
  var S = {
    age: 32, endAge: 95, retireAge: 60, living: 70, retireSpend: 60, pension: 3,
    salaryPts: CURVES.steady.map(function (p) { return p.slice(); }),
    events: [
      { name: '結婚', amt: 80, from: 34, to: 34, kind: 'out' },
      { name: '買房頭期款', amt: 300, from: 37, to: 37, kind: 'out' },
      { name: '房貸（買房後）', amt: 45, from: 37, to: 66, kind: 'out', infl: false },
      { name: '小孩教育費', amt: 25, from: 38, to: 59, kind: 'out' },
      { name: '孝親費', amt: 12, from: 32, to: 60, kind: 'out' }
    ],
    assets: { cash: 260, bond: 0, twEq: 70, glEq: 20, usd: 50, reValue: 0, reMortgage: 0, mortgagePay: 0, payoffAge: 0, rent: 0,
      insCV: 25, insRate: 2.25, premium: 6, premiumUntil: 45, annuity: 0, annuityAge: 65 },
    q: [1, 1, 1], gradeIdx: 1,
    A: { cash: { mu: 1.5, sd: 0.5 }, bond: { mu: 3.5, sd: 6 }, twEq: { mu: 7.5, sd: 20 }, glEq: { mu: 7, sd: 16 },
      usd: { mu: 2, sd: 6 }, re: { mu: 2.5, sd: 7 }, infl: 2 },
    seed: 20261204, paths: 1000, zeroVol: false,
    products: [
      { name: '台幣定存', cls: 'cash', rr: 1 },
      { name: '貨幣市場基金', cls: 'cash', rr: 1 },
      { name: '美元定存', cls: 'usd', rr: 2 },
      { name: '投資等級債券基金', cls: 'bond', rr: 2 },
      { name: '高收益債券基金', cls: 'bond', rr: 3 },
      { name: '台股市值型 ETF', cls: 'twEq', rr: 4 },
      { name: '全球股票 ETF', cls: 'glEq', rr: 4 },
      { name: 'AI 主題科技基金', cls: 'glEq', rr: 5, featured: true },
      { name: '利變型年金險（示範）', cls: 'ins', rr: 2, featured: true }
    ]
  };
  var goalM = null;           // monthly amount to goals set by dragging (null = auto)
  var P = null, X = null;     // plan + simulation results
  var step = 0, applied = false;

  function gradeFromQ() { var s = S.q[0] + S.q[1] + S.q[2]; return s <= 1 ? 0 : s <= 4 ? 1 : 2; }
  function grade() { return E.GRADES[S.gradeIdx]; }
  function suitable(p) { return p.rr <= grade().rrMax; }
  function pick(cls) {
    var ok = S.products.filter(function (p) { return p.cls === cls && suitable(p); });
    return ok.filter(function (p) { return p.featured; })[0] || ok[0] || null;
  }
  function pname(cls) { var p = pick(cls); return p ? p.name : LBL[cls] + '（架上無適合商品）'; }
  function ageTxt(a) { return a === null ? '70+' : String(a); }
  /** Monthly amount label for a goal: goals fully covered by existing assets read 「已備妥」 instead of 0.0. */
  function gm(g) { return g.req <= 1e-6 ? '已備妥' : f1(g.m) + ' 萬'; }
  /** When the retirement pot is tiny because a near goal takes the surplus, say when the money flows back. */
  function retireNote() {
    var g = P.goals.filter(function (x) { return x.m > 0.05; }).slice(-1)[0];
    return P.retireM < 1 && g ? g.age + ' 歲' + g.name + '存完後，這 ' + f1(g.m) + ' 萬/月轉回退休' : '';
  }

  /* ---------------- compute ---------------- */
  var timer = null;
  function schedule(keepSplit) { if (!keepSplit) goalM = null; clearTimeout(timer); timer = setTimeout(compute, 150); }
  function compute() {
    S.gradeIdx = gradeFromQ();
    var t0 = performance.now();
    P = LPB.plan(S, E, goalM);
    X = {
      tgt: E.simulate(S, S.retireAge, 'target', true), cur: E.simulate(S, S.retireAge, 'current', true),
      raT: E.retireAges(S, 'target'), raC: E.retireAges(S, 'current')
    };
    X.ms = Math.round(performance.now() - t0);
    renderAll();
  }
  function replan() { P = LPB.plan(S, E, goalM); renderAll(); }

  /* ---------------- tiny UI kit ---------------- */
  function countTo(el, to, dec) {
    if (!el) return;
    dec = dec || 0;
    var from = parseFloat(el.dataset.v || '0'); if (isNaN(from)) from = 0;
    el.dataset.v = to;
    if (typeof to !== 'number' || !isFinite(to)) { el.textContent = to; return; }
    var t0 = performance.now(), dur = 600;
    (function tick(now) {
      var k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3), v = from + (to - from) * e;
      el.textContent = dec ? v.toFixed(dec) : Math.round(v).toLocaleString('zh-TW');
      if (k < 1) requestAnimationFrame(tick);
    })(t0);
    // Fallback when rAF is paused (background tab / recording): make sure the final value lands.
    setTimeout(function () { if (+el.dataset.v === to) el.textContent = dec ? to.toFixed(dec) : Math.round(to).toLocaleString('zh-TW'); }, dur + 80);
  }
  function bar(el, amounts, keys) {
    var tot = keys.reduce(function (s, k) { return s + Math.max(0, amounts[k] || 0); }, 0) || 1;
    if (!el.children.length) el.innerHTML = keys.map(function (k) { return '<i data-k="' + k + '" style="background:' + COL[k] + '"></i>'; }).join('');
    keys.forEach(function (k) {
      var seg = el.querySelector('[data-k="' + k + '"]'), w = Math.max(0, amounts[k] || 0) / tot * 100;
      seg.style.width = w + '%'; seg.title = LBL[k] + ' ' + fmt(amounts[k] || 0) + ' 萬（' + Math.round(w) + '%）';
      seg.textContent = w >= 9 ? Math.round(w) + '%' : '';
    });
  }
  function donut(amounts, keys, center, sub) {
    var tot = keys.reduce(function (s, k) { return s + Math.max(0, amounts[k] || 0); }, 0) || 1, C = 2 * Math.PI * 46, off = 0, h = '';
    keys.forEach(function (k) {
      var v = Math.max(0, amounts[k] || 0); if (!v) return;
      var len = v / tot * C;
      h += '<circle r="46" cx="60" cy="60" fill="none" stroke="' + COL[k] + '" stroke-width="16" stroke-dasharray="' + Math.max(0, len - 1.5) + ' ' + (C - len + 1.5) + '" stroke-dashoffset="' + (-off) + '" transform="rotate(-90 60 60)"><title>' + LBL[k] + ' ' + fmt(v) + ' 萬</title></circle>';
      off += len;
    });
    return '<svg viewBox="0 0 120 120" class="donut">' + h + '<text x="60" y="58" text-anchor="middle" class="dn-v">' + center + '</text><text x="60" y="74" text-anchor="middle" class="dn-s">' + sub + '</text></svg>';
  }
  function legend(amounts, keys) {
    var tot = keys.reduce(function (s, k) { return s + Math.max(0, amounts[k] || 0); }, 0) || 1;
    return '<ul class="legend">' + keys.filter(function (k) { return amounts[k] > 0; }).map(function (k) {
      return '<li><i style="background:' + COL[k] + '"></i>' + LBL[k] + '<b>' + fmt(amounts[k]) + ' 萬</b><small>' + Math.round(amounts[k] / tot * 100) + '%</small></li>';
    }).join('') + '</ul>';
  }
  function toast(msg) { var t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(t._h); t._h = setTimeout(function () { t.hidden = true; }, 2600); }

  /* ---------------- coaching copy (generated from the real numbers) ---------------- */
  function problemLine() {
    var cw = P.cw, top = LPB.CLS.slice().sort(function (a, b) { return cw[b] - cw[a]; })[0], pct = Math.round(cw[top] * 100);
    var eq = cw.twEq + cw.glEq;
    if (top === 'cash' && cw.cash > 0.4) {
      var loss = (1 - Math.pow((1 + S.A.cash.mu / 100) / (1 + S.A.infl / 100), 10)) * 100;
      return '你有 <b>' + pct + '%</b> 的金融資產放在定存，利率約 ' + S.A.cash.mu + '%，<b>追不上 ' + S.A.infl + '% 的通膨</b>——放 10 年，購買力少掉約 ' + f1(loss) + '%，而且這筆錢幾乎沒在幫你準備退休。';
    }
    if (eq > 0.75) return '股票占了 <b>' + Math.round(eq * 100) + '%</b>，但你 3 年內就有大筆支出——如果剛好遇到股市大跌，可能被迫賠錢賣。';
    return '你的錢分散得還不錯，主要是比例和人生目標的時間點沒有對齊，下面幫你微調。';
  }
  function whyFor(c, d) {
    var g0 = P.goals.filter(function (g) { return g.bucket === 'cash'; }).map(function (g) { return g.name; });
    var g1 = P.goals.filter(function (g) { return g.bucket === 'bond'; }).map(function (g) { return g.name; });
    if (c === 'cash') return '只留「半年生活費 ' + fmt(P.emergency) + ' 萬」' + (P.reserve > 0.5 ? '＋「2 年內要付的 ' + fmt(P.reserve) + ' 萬」' + (g0.length ? '（' + g0.join('、') + '）' : '') : '') + '，多的放定存會被通膨吃掉。';
    if (c === 'bond') return (g1.length ? g1.join('、') + '是 3–10 年內要用的錢' : '3–10 年內要用的錢') + '：債券波動小、預期報酬 ' + S.A.bond.mu + '%，比定存好又不怕臨時大跌。';
    if (c === 'glEq') { var gp = pick('glEq'); return '10 年以上才用的退休金放股票，長期預期報酬約 ' + S.A.glEq.mu + '%，讓時間幫你複利' + (gp && gp.featured ? '（' + esc(gp.name) + ' 為主推商品，且在你的 RR' + grade().rrMax + ' 上限內）' : '，分散到全球市場') + '。'; }
    if (c === 'twEq') return '台股報酬高但集中在少數產業，控制在股票部位的 35% 左右。';
    if (c === 'usd') return d < 0 ? '外幣留 ' + Math.round(P.tw.usd * 100) + '% 分散匯率風險就夠了，多的報酬偏低（約 ' + S.A.usd.mu + '%）。' : '保留 ' + Math.round(P.tw.usd * 100) + '% 外幣，分散台幣匯率風險。';
    return '';
  }
  function moves() {
    var src = LPB.CLS.filter(function (c) { return P.diff[c] < -0.5; }), dst = LPB.CLS.filter(function (c) { return P.diff[c] > 0.5; });
    var out = [];
    src.forEach(function (c) {
      out.push({ dir: 'out', c: c, html: '<b>' + LBL[c] + ' ' + fmt(P.cur[c]) + ' 萬</b> → 留 <b>' + fmt(P.tgt[c]) + ' 萬</b>，移出 <b class="neg">' + fmt(-P.diff[c]) + ' 萬</b>', why: whyFor(c, P.diff[c]) });
    });
    dst.forEach(function (c) {
      var p = pick(c), eq = c === 'twEq' || c === 'glEq', alt = p ? null : pick('bond') || pick('cash');
      out.push({ dir: 'in', c: c, html: '<b class="pos">+' + fmt(P.diff[c]) + ' 萬</b> → ' + (p ? '<span class="prod">' + esc(p.name) + (p.featured ? '<em>主推</em>' : '') + '<small>RR' + p.rr + '</small></span>' :
          LBL[c] + '部位：架上沒有 RR' + grade().rrMax + ' 以內的商品' + (alt ? '，先放<span class="prod">' + esc(alt.name) + '<small>RR' + alt.rr + '</small></span>，請理專補上合適商品' : '')) +
        (eq ? '<small class="dca">分 12 個月，每月 ' + f1(P.diff[c] / 12) + ' 萬</small>' : ''), why: whyFor(c, P.diff[c]) });
    });
    return out;
  }
  function blockedLine() {
    var b = S.products.filter(function (p) { return !suitable(p) && p.cls !== 'ins'; });
    if (!b.length) return '';
    return '<div class="blocked">⛔ ' + b.map(function (p) { return esc(p.name) + '（RR' + p.rr + '）'; }).join('、') + ' 超過你的風險上限 RR' + grade().rrMax + '，即使是主推商品，教練也不會放進建議。</div>';
  }

  /* ---------------- chat steps ---------------- */
  var STEPS = [
    { // 0 intro
      chip: '好，開始看我的錢 →',
      build: function (el) {
        el.innerHTML = '<p>你好！我是示範銀行的 <b>AI 配置教練</b>。我不是要你猜行情，而是要一步步教你兩件事：</p>' +
          '<ol class="lead"><li><b>現有的錢要怎麼配</b>，每一筆移動都告訴你為什麼</li><li><b>每個月的薪水要怎麼分</b>，讓結婚、買房、退休都有專款</li></ol>' +
          '<div class="facts" data-u="facts"></div><p class="muted">資料不對？點右上角「✎ 我的資料」隨時修改，教練的建議會立刻重算。</p>';
      },
      update: function (el) {
        var inc = E.salaryAt(S.salaryPts, S.age), oneoff = P.goals.length, rec = P.recurring.length;
        el.querySelector('[data-u="facts"]').innerHTML =
          '<span><small>年齡</small><b>' + S.age + ' 歲</b></span><span><small>家庭年收入</small><b>' + fmt(inc) + ' 萬</b></span>' +
          '<span><small>生活費</small><b>' + fmt(S.living) + ' 萬/年</b></span><span><small>可調整金融資產</small><b>' + fmt(P.L) + ' 萬</b></span>' +
          '<span><small>人生目標／每年支出</small><b>' + oneoff + ' 個／' + rec + ' 項</b></span>';
      }
    },
    { // 1 where is your money
      chip: '了解，那該怎麼配？ →', title: '① 你的錢現在在哪',
      build: function (el) {
        el.innerHTML = '<h3>① 先看你的錢現在在哪</h3><div class="w-money"><div data-u="donut"></div><div data-u="legend"></div></div>' +
          '<div class="callout" data-u="problem"></div>' +
          '<p><b>教練問你：這些錢有哪些 3 年內要用？</b> 我從你的人生事件找到這些，金額或時間不對可以直接改：</p><div class="near" data-u="near"></div>';
        el.querySelector('[data-u="near"]').addEventListener('input', function (ev) {
          var t = ev.target; if (t.dataset.ev === undefined) return;
          var e = S.events[+t.dataset.ev]; var v = +t.value || 0;
          if (t.dataset.k === 'age') { e.from = v; e.to = v; } else e.amt = v;
          schedule();
        });
      },
      update: function (el) {
        var a = S.assets, amts = { cash: a.cash, bond: a.bond, twEq: a.twEq, glEq: a.glEq, usd: a.usd, re: a.reValue, ins: a.insCV };
        var keys = ['cash', 'bond', 'twEq', 'glEq', 'usd', 're', 'ins'], tot = keys.reduce(function (s, k) { return s + (amts[k] || 0); }, 0);
        el.querySelector('[data-u="donut"]').innerHTML = donut(amts, keys, fmt(tot), '總資產（萬）');
        el.querySelector('[data-u="legend"]').innerHTML = legend(amts, keys) + (a.reMortgage ? '<p class="muted">房貸餘額 ' + fmt(a.reMortgage) + ' 萬另計</p>' : '') +
          '<p class="muted">房地產、保險不在這次調整範圍；可調整的是金融資產 ' + fmt(P.L) + ' 萬。</p>';
        el.querySelector('[data-u="problem"]').innerHTML = '<span class="ic">!</span><div>' + problemLine() + '</div>';
        var near = el.querySelector('[data-u="near"]');
        if (document.activeElement && near.contains(document.activeElement)) return;
        var rows = S.events.map(function (e, i) { return { e: e, i: i }; }).filter(function (x) { return x.e.kind !== 'in' && x.e.from === x.e.to && x.e.from > S.age && x.e.from - S.age <= 5; });
        near.innerHTML = '<div class="nrow em"><span>🛟 緊急預備金（半年生活費）</span><b>' + fmt(P.emergency) + ' 萬</b><small>隨時</small></div>' +
          rows.map(function (x) {
            return '<div class="nrow"><span>' + GOAL_ICON(x.e.name) + ' ' + esc(x.e.name) + '</span><label><input type="number" data-ev="' + x.i + '" data-k="amt" value="' + x.e.amt + '"> 萬</label>' +
              '<label><input type="number" data-ev="' + x.i + '" data-k="age" value="' + x.e.from + '"> 歲</label><small>' + (x.e.from - S.age <= 2 ? '2 年內 → 留現金' : '3–5 年 → 放債券') + '</small></div>';
          }).join('') + '<p class="muted">每年固定的支出（' + P.recurring.map(function (e) { return esc(e.name); }).join('、') + '）由當年薪水支付，不必預先存。</p>';
      }
    },
    { // 2 recommended allocation
      chip: '每個月薪水怎麼分？ →', title: '② 建議怎麼配',
      build: function (el) {
        el.innerHTML = '<h3>② 建議怎麼配</h3><p>先確認三個問題，我才知道你能承受多大的波動（KYC）：</p><div class="kyc" data-u="kyc"></div>' +
          '<div class="grade" data-u="grade"></div>' +
          '<div class="cmp"><div><small>現在</small><div class="sbar" data-u="b0"></div></div><div><small>建議</small><div class="sbar" data-u="b1"></div></div></div>' +
          '<p><b>具體這樣搬：</b></p><ul class="moves" data-u="moves"></ul><div data-u="blocked"></div>';
        buildKyc(el.querySelector('[data-u="kyc"]'));
      },
      update: function (el) {
        syncKyc();
        el.querySelector('[data-u="grade"]').innerHTML = '你的風險屬性：<b>' + grade().label + '</b>，商品上限 <b>RR' + grade().rrMax + '</b>；30–45 歲股票部位約 ' + Math.round(grade().eqBase * 100) + '%（不含近期要用的錢）。';
        bar(el.querySelector('[data-u="b0"]'), P.cur, LPB.CLS); bar(el.querySelector('[data-u="b1"]'), P.tgt, LPB.CLS);
        el.querySelector('[data-u="moves"]').innerHTML = moves().map(function (m) {
          return '<li class="mv-' + m.dir + '"><i style="background:' + COL[m.c] + '"></i><div><div>' + m.html + '</div><small class="why">為什麼：' + m.why + '</small></div></li>';
        }).join('');
        el.querySelector('[data-u="blocked"]').innerHTML = blockedLine();
      }
    },
    { // 3 monthly split
      chip: '各個目標怎麼專款專用？ →', title: '③ 每個月薪水怎麼分',
      build: function (el) {
        el.innerHTML = '<h3>③ 每個月薪水怎麼分</h3><div class="surplus" data-u="sur"></div>' +
          '<p>規則很簡單：<b>近的目標先存</b>，剩下的全部給退休。拖曳中間的把手，看看少存一點會怎樣：</p>' +
          '<div class="split" data-u="split"><div class="sp-g"></div><div class="sp-r"></div><div class="sp-h" title="拖曳調整"></div></div>' +
          '<div class="sp-lbl" data-u="splbl"></div><div class="pots" data-u="pots"></div><div data-u="gap"></div>';
        var sp = el.querySelector('[data-u="split"]'), drag = false;
        function setFrom(ev) {
          var r = sp.getBoundingClientRect(), k = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
          goalM = k * Math.max(0, P.M); replan();
        }
        sp.addEventListener('pointerdown', function (ev) { drag = true; sp.setPointerCapture(ev.pointerId); setFrom(ev); });
        sp.addEventListener('pointermove', function (ev) { if (drag) setFrom(ev); });
        sp.addEventListener('pointerup', function () { drag = false; });
        el.addEventListener('click', function (ev) {
          var fx = ev.target.dataset.fix; if (!fx) return; applyFix(fx);
        });
      },
      update: function (el) {
        var f = P.f, inc = f.net[0] + f.spend[0];
        el.querySelector('[data-u="sur"]').innerHTML = '<div><small>今年每月可存</small><b class="big"><span data-c="M"></span><u>萬</u></b></div>' +
          '<div class="eq"><span>收入扣保費、孝親等固定支出 ' + ((Math.round(P.M * 10) + Math.round(f.spend[0] / 12 * 10)) / 10).toFixed(1) + '</span><span>− 生活費 ' + f1(f.spend[0] / 12) + '</span><span>＝ 結餘 ' + f1(P.M) + ' 萬/月</span></div>';
        countTo(el.querySelector('[data-c="M"]'), Math.round(P.M * 10) / 10, 1);
        var M = Math.max(0.0001, P.M), gk = Math.min(1, P.G / M) * 100;
        el.querySelector('.sp-g').style.width = gk + '%'; el.querySelector('.sp-r').style.width = (100 - gk) + '%';
        el.querySelector('.sp-h').style.left = gk + '%';
        el.querySelector('[data-u="splbl"]').innerHTML = '<span class="gold">人生目標 ' + f1(P.goalSpent) + ' 萬</span><span class="teal">退休 ' + f1(P.retireM) + ' 萬</span>';
        var rows = P.goals.map(function (g) {
          return '<div class="pot"><span>' + GOAL_ICON(g.name) + ' ' + esc(g.name) + '<small>' + g.age + ' 歲 · ' + BUCKET[g.bucket].label + '</small></span><b>' + gm(g) + '</b>' +
            '<em class="' + (g.onTime ? 'ok' : 'late') + '">' + (g.onTime ? '準時 ✓' : g.fundAge ? '延到 ' + g.fundAge + ' 歲' : '存不到') + '</em></div>';
        });
        var nextGoal = P.goals.filter(function (g) { return g.m > 0.05; }).slice(-1)[0];
        if (P.retireM < 0.5) rows.push('<div class="pot r"><span><i style="background:' + COL.glEq + '"></i>退休 · ' + esc(pname('glEq')) + '<small>' +
          (nextGoal ? nextGoal.age + ' 歲' + esc(nextGoal.name) + '存完後，這 ' + f1(nextGoal.m) + ' 萬就轉回退休' : '結餘增加後再加碼') + '</small></span><b>' + f1(P.retireM) + ' 萬</b><em></em></div>');
        else ['glEq', 'bond', 'twEq', 'usd'].forEach(function (c) {
          if (P.retireSplit[c] > 0.05) rows.push('<div class="pot r"><span><i style="background:' + COL[c] + '"></i>退休 · ' + esc(pname(c)) + '<small>定期定額，依建議比例</small></span><b>' + f1(P.retireSplit[c]) + ' 萬</b><em></em></div>');
        });
        el.querySelector('[data-u="pots"]').innerHTML = rows.join('');
        var gap = P.reqTotal - Math.max(0, P.M), big = P.goals.slice().sort(function (a, b) { return b.req - a.req; })[0];
        el.querySelector('[data-u="gap"]').innerHTML = P.M <= 0 ? '<div class="callout bad"><span class="ic">!</span><div>今年收入不夠支出，先不要加碼投資，優先檢查生活費與保費。</div></div>' :
          gap > 0.05 && big ? '<div class="callout"><span class="ic">!</span><div>照目前時程，人生目標每月要存 <b>' + f1(P.reqTotal) + ' 萬</b>，比結餘多 <b>' + f1(gap) + ' 萬</b>。教練建議三選一：' +
            '<div class="chips sm"><button data-fix="delay">「' + esc(big.name) + '」延後 1 年</button><button data-fix="cut">「' + esc(big.name) + '」預算降 10%</button><button data-fix="spend">每月生活費省 0.5 萬</button></div></div></div>' :
          (goalM != null ? '<p class="muted">已手動調整。<a href="#" data-fix="auto">恢復教練建議</a></p>' : '<div class="callout ok"><span class="ic">✓</span><div>目標都能準時存到，退休每月先投入 ' + f1(P.retireM) + ' 萬' + (retireNote() ? '；' + retireNote() : '') + '。</div></div>');
      }
    },
    { // 4 goal cards
      chip: '之後年紀大了要怎麼調？ →', title: '④ 人生目標專款專用',
      build: function (el) { el.innerHTML = '<h3>④ 每個人生目標都有自己的帳戶</h3><p>專款專用：每個目標放在「依時間決定」的商品裡，不會被別的支出挪用。</p><div class="goals" data-u="goals"></div>'; },
      update: function (el) {
        var cards = P.goals.map(function (g) {
          return '<div class="goal"><div class="g-top"><span class="g-ic">' + GOAL_ICON(g.name) + '</span><div><b>' + esc(g.name) + '</b><small>' + g.age + ' 歲（' + g.n + ' 年後）</small></div><strong>' + fmt(g.amt) + ' 萬</strong></div>' +
            '<div class="g-row"><span>放在</span><b>' + esc(pname(BUCKET[g.bucket].cls)) + '</b></div>' +
            '<div class="g-row"><span>現有資產先撥</span><b>' + fmt(g.earmark) + ' 萬<small>' + srcTxt(g) + '</small></b></div>' +
            '<div class="g-row"><span>每月再存</span><b>' + (g.req <= 1e-6 ? '不用再存' : f1(g.m) + ' 萬') + '</b></div>' +
            '<div class="g-row"><span>到時要準備</span><b>' + fmt(g.FV) + ' 萬<small>（含通膨）</small></b></div>' +
            '<div class="g-foot ' + (g.onTime ? 'ok' : 'late') + '">' + (g.onTime ? '✓ ' + g.age + ' 歲前存到' : g.fundAge ? '⚠ 要到 ' + g.fundAge + ' 歲才存到' : '⚠ 目前存不到') + '</div></div>';
        });
        cards.push('<div class="goal ret"><div class="g-top"><span class="g-ic">🌅</span><div><b>退休金</b><small>' + S.retireAge + ' 歲起，每年 ' + fmt(S.retireSpend) + ' 萬生活費</small></div></div>' +
          '<div class="g-row"><span>放在</span><b>全球股票＋債券（依年齡調整）</b></div><div class="g-row"><span>每月存</span><b>' + f1(P.retireM) + ' 萬</b></div>' +
          (retireNote() ? '<div class="g-row"><span>之後</span><b>' + esc(retireNote()) + '</b></div>' : '') +
          '<div class="g-foot ok">見第 ⑥ 步：照做幾歲可以退休</div></div>');
        el.querySelector('[data-u="goals"]').innerHTML = cards.join('');
      }
    },
    { // 5 glide path
      chip: '照做真的有用嗎？ →', title: '⑤ 隨年齡怎麼調',
      build: function (el) { el.innerHTML = '<h3>⑤ 隨年齡怎麼調</h3><p>越接近退休，股票越少、債券越多；快要用的錢永遠留現金。</p><div data-u="glide"></div><table class="tbl glide" data-u="gtbl"></table><div class="callout ok"><span class="ic">🎂</span><div><b>每年生日再平衡一次：</b>把漲多的賣一點、跌多的補一點，回到當年的建議比例。不用看盤，一年一次就好。</div></div>'; },
      update: function (el) {
        var G = glide();
        el.querySelector('[data-u="glide"]').innerHTML = glideSvg(G, 560, 150);
        var marks = [S.age, 45, 55, S.retireAge].filter(function (a, i, arr) { return a >= S.age && arr.indexOf(a) === i; }).sort(function (a, b) { return a - b; });
        el.querySelector('[data-u="gtbl"]').innerHTML = '<thead><tr><th>年齡</th><th>現金</th><th>債券</th><th>股票</th><th>外幣</th></tr></thead><tbody>' + marks.map(function (a) {
          var w = G.filter(function (g) { return g.age === a; })[0]; if (!w) return '';
          return '<tr><td>' + a + ' 歲' + (a === S.age ? '（現在）' : a === S.retireAge ? '（退休）' : '') + '</td><td>' + Math.round(w.cash * 100) + '%</td><td>' + Math.round(w.bond * 100) + '%</td><td><b>' + Math.round((w.twEq + w.glEq) * 100) + '%</b></td><td>' + Math.round(w.usd * 100) + '%</td></tr>';
        }).join('') + '</tbody>';
      }
    },
    { // 6 evidence
      chip: '幫我整理成處方 →', title: '⑥ 照做的結果',
      build: function (el) {
        el.innerHTML = '<h3>⑥ 照做的結果（證據）</h3><p>我用 ' + S.paths + ' 種市場情境模擬，比較「維持現狀」和「照建議配置」：</p><div class="ev" data-u="ev"></div><div data-u="fan"></div>' +
          '<label class="slider">想幾歲退休？<input type="range" min="45" max="70" data-u="ra"><output data-u="rao"></output></label><p class="muted" data-u="evn"></p>';
        el.querySelector('[data-u="ra"]').addEventListener('input', function () { S.retireAge = +this.value; $('#retireAge').value = S.retireAge; el.querySelector('[data-u="rao"]').textContent = this.value + ' 歲'; schedule(); });
      },
      update: function (el) {
        var gap = (X.raC.p50 || 71) - (X.raT.p50 || 71);
        el.querySelector('[data-u="ev"]').innerHTML =
          '<div class="evc"><small>維持現狀</small><b>' + ageTxt(X.raC.p50) + '<u>歲</u></b><span>一般情況可退休 · 保守 ' + ageTxt(X.raC.p10) + ' 歲</span></div>' +
          '<div class="arrow">→</div><div class="evc hi"><small>照建議配置</small><b>' + ageTxt(X.raT.p50) + '<u>歲</u></b><span>一般情況可退休 · 保守 ' + ageTxt(X.raT.p10) + ' 歲</span></div>' +
          '<div class="evc sm"><small>' + S.retireAge + ' 歲退休，錢夠用到 95 歲</small><b>' + Math.round(X.tgt.success * 100) + '<u>%</u></b><span>現狀 ' + Math.round(X.cur.success * 100) + '%</span></div>';
        el.querySelector('[data-u="fan"]').innerHTML = fanSvg(560, 170);
        var r = el.querySelector('[data-u="ra"]'); if (document.activeElement !== r) r.value = S.retireAge;
        el.querySelector('[data-u="rao"]').textContent = S.retireAge + ' 歲';
        el.querySelector('[data-u="evn"]').textContent = (gap > 0 ? '同樣的收入和花費，只是把錢放對地方，就能早 ' + gap + ' 年退休。' : '') + '「一般情況」＝一半的情境做得到（P50）；「保守」＝九成情境做得到（P10）。種子 ' + S.seed + '，計算 ' + X.ms + ' ms。';
      }
    },
    { // 7 finish
      chip: null, title: '處方完成',
      build: function (el) {
        el.innerHTML = '<h3>你的配置處方完成了 🎉</h3><div data-u="sum"></div><div class="row"><button class="primary" data-act="apply">套用這個配置</button><button class="ghost" data-act="print">🖨 列印摘要</button><button class="ghost" data-act="ai">🤖 請 AI 用白話再說一次</button></div>';
        el.addEventListener('click', function (ev) {
          var a = ev.target.dataset.act; if (a === 'apply') applyPlan(); else if (a === 'print') window.print(); else if (a === 'ai') aiExplain();
        });
      },
      update: function (el) {
        var mv = moves().filter(function (m) { return m.dir === 'in'; }).map(function (m) { return pname(m.c) + ' +' + fmt(P.diff[m.c]) + ' 萬'; });
        el.querySelector('[data-u="sum"]').innerHTML = '<ol class="lead">' +
          '<li>定存保留 <b>' + fmt(P.tgt.cash) + ' 萬</b>，其餘分 12 個月轉入：' + (mv.join('、') || '維持現狀') + '。</li>' +
          '<li>每月結餘 <b>' + f1(P.M) + ' 萬</b>：' + P.goals.map(function (g) { return esc(g.name) + ' ' + gm(g); }).concat(['退休 ' + f1(P.retireM) + ' 萬']).join('、') + (retireNote() ? '（' + esc(retireNote()) + '）' : '') + '。</li>' +
          '<li>每年生日再平衡一次，股票比例隨年齡慢慢降低。</li>' +
          '<li>照做：一般情況 <b>' + ageTxt(X.raT.p50) + ' 歲</b>可退休（現狀 ' + ageTxt(X.raC.p50) + ' 歲）。</li></ol>';
      }
    }
  ];

  function srcTxt(g) {
    var n = { cash: '定存', bond: '債券', eq: '股票' }, parts = Object.keys(g.src).filter(function (k) { return g.src[k] >= 0.5; });
    if (parts.length < 2 && !g.src.eq) return '';
    return parts.map(function (k) { return n[k] + ' ' + fmt(g.src[k]); }).join('＋') + (g.src.eq ? '<br>股票部分前 3 年轉債券' : '');
  }
  function glide() {
    var f = P.f, out = [], t = X.tgt;
    for (var a = S.age; a <= Math.min(S.endAge, 90); a++) {
      var i = a - S.age, W = Math.max(1, t.p50[i] * f.I[i]);
      var w = E.targetWeights(S, a, f.cashNeed[i], i === 0 ? P.L : W); w.age = a; out.push(w);
    }
    return out;
  }
  function glideSvg(G, W, H) {
    var pl = 30, pr = 8, pt = 8, pb = 20, x = function (a) { return pl + (a - G[0].age) / Math.max(1, G[G.length - 1].age - G[0].age) * (W - pl - pr); };
    var y = function (v) { return pt + (1 - v) * (H - pt - pb); };
    var layers = [['cash', function (w) { return w.cash; }], ['bond', function (w) { return w.bond; }], ['usd', function (w) { return w.usd; }], ['glEq', function (w) { return w.twEq + w.glEq; }]];
    var base = G.map(function () { return 0; }), h = '';
    layers.forEach(function (L) {
      var top = G.map(function (w, i) { return base[i] + L[1](w); });
      var pts = G.map(function (w, i) { return x(w.age) + ',' + y(top[i]); }).concat(G.map(function (w, i) { return x(w.age) + ',' + y(base[i]); }).reverse());
      h += '<polygon points="' + pts.join(' ') + '" fill="' + COL[L[0]] + '" opacity=".85"/>';
      base = top;
    });
    for (var a = Math.ceil(G[0].age / 10) * 10; a <= G[G.length - 1].age; a += 10) h += '<text class="ax" x="' + x(a) + '" y="' + (H - 5) + '" text-anchor="middle">' + a + '</text>';
    [0, 0.5, 1].forEach(function (v) { h += '<text class="ax" x="' + (pl - 4) + '" y="' + (y(v) + 3) + '" text-anchor="end">' + v * 100 + '%</text>'; });
    h += '<line class="ret" x1="' + x(S.retireAge) + '" x2="' + x(S.retireAge) + '" y1="' + pt + '" y2="' + (H - pb) + '"/>';
    h += '<g class="glg"><rect x="' + (W - 196) + '" y="' + (pt + 2) + '" width="188" height="16" rx="8"/>' + [['cash', '現金'], ['bond', '債券'], ['usd', '外幣'], ['glEq', '股票']].map(function (k, i) {
      return '<circle cx="' + (W - 184 + i * 46) + '" cy="' + (pt + 10) + '" r="4" fill="' + COL[k[0]] + '"/><text x="' + (W - 177 + i * 46) + '" y="' + (pt + 14) + '">' + k[1] + '</text>';
    }).join('') + '</g>';
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" class="chart">' + h + '</svg>';
  }
  function fanSvg(W, H, mini) {
    var t = X.tgt, c = X.cur, pl = mini ? 4 : 44, pr = 8, pt = 10, pb = mini ? 4 : 20;
    var maxV = Math.max.apply(null, t.p90.concat(c.p50)) * 1.05 || 1;
    var x = function (a) { return pl + (a - t.ages[0]) / (t.ages[t.ages.length - 1] - t.ages[0]) * (W - pl - pr); };
    var y = function (v) { return pt + (1 - v / maxV) * (H - pt - pb); };
    var line = function (arr, src) { return src.ages.map(function (a, i) { return x(a) + ',' + y(arr[i]); }).join(' '); };
    var h = '';
    if (!mini) {
      var step = maxV > 8000 ? 4000 : maxV > 4000 ? 2000 : maxV > 2000 ? 1000 : 500;
      for (var v = 0; v <= maxV; v += step) h += '<line class="grid" x1="' + pl + '" x2="' + (W - pr) + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text class="ax" x="' + (pl - 5) + '" y="' + (y(v) + 3) + '" text-anchor="end">' + fmt(v) + '</text>';
      for (var a = Math.ceil(t.ages[0] / 10) * 10; a <= t.ages[t.ages.length - 1]; a += 10) h += '<text class="ax" x="' + x(a) + '" y="' + (H - 5) + '" text-anchor="middle">' + a + ' 歲</text>';
    }
    h += '<polygon class="band" points="' + line(t.p90, t) + ' ' + t.ages.map(function (a, i) { return x(a) + ',' + y(t.p10[i]); }).reverse().join(' ') + '"/>';
    h += '<polyline class="cur" points="' + line(c.p50, c) + '"/><polyline class="p50" points="' + line(t.p50, t) + '"/>';
    h += '<line class="ret" x1="' + x(S.retireAge) + '" x2="' + x(S.retireAge) + '" y1="' + pt + '" y2="' + (H - pb) + '"/>';
    if (!mini) h += '<g class="glg"><rect x="' + (W - 250) + '" y="' + pt + '" width="242" height="16" rx="8"/><line x1="' + (W - 240) + '" x2="' + (W - 226) + '" y1="' + (pt + 8) + '" y2="' + (pt + 8) + '" class="p50"/><text x="' + (W - 222) + '" y="' + (pt + 12) + '">建議 P50</text>' +
      '<rect x="' + (W - 168) + '" y="' + (pt + 4) + '" width="14" height="8" class="band"/><text x="' + (W - 150) + '" y="' + (pt + 12) + '">P10–P90</text><line x1="' + (W - 96) + '" x2="' + (W - 82) + '" y1="' + (pt + 8) + '" y2="' + (pt + 8) + '" class="cur"/><text x="' + (W - 78) + '" y="' + (pt + 12) + '">現狀 P50</text></g>';
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" class="chart">' + h + '</svg>';
  }

  /* ---------------- KYC ---------------- */
  function buildKyc(box) {
    box.innerHTML = KYC.map(function (k, i) {
      return '<div class="seg-q"><small>' + k.q + '</small><div class="seg">' + k.a.map(function (a, j) { return '<button type="button" data-q="' + i + '" data-v="' + j + '">' + a + '</button>'; }).join('') + '</div></div>';
    }).join('');
    box.addEventListener('click', function (ev) {
      var b = ev.target; if (b.dataset.q === undefined) return;
      S.q[+b.dataset.q] = +b.dataset.v; syncKyc(); schedule();
    });
    syncKyc();
  }
  function syncKyc() {
    $$('.seg button').forEach(function (b) { b.classList.toggle('on', S.q[+b.dataset.q] === +b.dataset.v); });
  }

  /* ---------------- plan card ---------------- */
  var PLAN = [
    { t: '你的錢現在在哪', r: function () { return '<div class="sbar" data-pb="cur"></div><p class="pl-note">' + problemLine().replace(/，而且.*$/, '。') + '</p>'; }, after: function (s) { bar(s.querySelector('[data-pb="cur"]'), P.cur, LPB.CLS); } },
    { t: '建議怎麼配', r: function () {
      return '<div class="sbar" data-pb="tgt"></div><ul class="pl-moves">' + moves().map(function (m) { return '<li class="mv-' + m.dir + '">' + m.html.replace(/<small class="dca">.*?<\/small>/, '') + '</li>'; }).join('') + '</ul>';
    }, after: function (s) { bar(s.querySelector('[data-pb="tgt"]'), P.tgt, LPB.CLS); } },
    { t: '每個月薪水怎麼分', r: function () {
      return '<div class="pl-kv"><span>每月結餘</span><b>' + f1(P.M) + ' 萬</b></div>' + P.goals.map(function (g) { return '<div class="pl-kv"><span>' + GOAL_ICON(g.name) + ' ' + esc(g.name) + '</span><b class="gold">' + gm(g) + '</b></div>'; }).join('') +
        '<div class="pl-kv"><span>🌅 退休（定期定額）</span><b class="teal">' + f1(P.retireM) + ' 萬</b></div>' + (retireNote() ? '<p class="pl-note">' + esc(retireNote()) + '</p>' : '');
    } },
    { t: '人生目標專款專用', r: function () {
      return '<div class="pl-goals">' + P.goals.map(function (g) { return '<span class="' + (g.onTime ? 'ok' : 'late') + '">' + GOAL_ICON(g.name) + ' ' + esc(g.name) + ' ' + g.age + ' 歲 ' + (g.onTime ? '✓' : '⚠') + '</span>'; }).join('') + '</div>';
    } },
    { t: '隨年齡怎麼調', r: function () {
      var G = glide(), at = function (a) { var w = G.filter(function (g) { return g.age === a; })[0]; return w ? Math.round((w.twEq + w.glEq) * 100) + '%' : '—'; };
      return '<div class="pl-glide"><span>現在<b>' + at(S.age) + '</b></span><span>45 歲<b>' + at(45) + '</b></span><span>55 歲<b>' + at(55) + '</b></span><span>退休<b>' + at(S.retireAge) + '</b></span></div><p class="pl-note">股票比例 · 每年生日再平衡</p>';
    } },
    { t: '照做的結果', r: function () {
      return '<div class="pl-ev"><div><small>現狀</small><b>' + ageTxt(X.raC.p50) + '</b></div><span>→</span><div class="hi"><small>照做</small><b>' + ageTxt(X.raT.p50) + '</b></div><div class="fanmini">' + fanSvg(150, 50, true) + '</div></div><p class="pl-note">一般情況可退休年齡（P50）；保守 ' + ageTxt(X.raT.p10) + ' 歲；' + S.retireAge + ' 歲退休成功率 ' + Math.round(X.tgt.success * 100) + '%</p>';
    } }
  ];
  function renderPlan() {
    var body = $('#planBody');
    if (!body.children.length) body.innerHTML = PLAN.map(function (p, i) { return '<section class="ps" data-ps="' + i + '"><header><span class="num">' + '①②③④⑤⑥'[i] + '</span>' + p.t + '<span class="lock">第 ' + (i + 1) + ' 步解鎖</span></header><div class="ps-body"></div></section>'; }).join('');
    PLAN.forEach(function (p, i) {
      var s = body.querySelector('[data-ps="' + i + '"]'), open = step >= i + 1;
      var wasOpen = s.classList.contains('open');
      s.classList.toggle('open', open);
      if (open) {
        s.querySelector('.ps-body').innerHTML = p.r(); if (p.after) p.after(s);
        if (!wasOpen) { s.classList.add('flash'); s.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); setTimeout(function () { s.classList.remove('flash'); }, 1200); }
      }
    });
    var done = Math.min(6, step);
    $('#pgTxt').textContent = done + '/6';
    $('#pgRing').style.strokeDashoffset = (94.25 * (1 - done / 6)).toFixed(1);
    $('#planTitle').textContent = done >= 6 ? (applied ? '已套用的配置處方' : '處方完成，可以套用') : '跟著教練一步步完成';
    $('#applyBtn').disabled = done < 6 || applied; $('#applyBtn').textContent = applied ? '已套用 ✓' : '套用這個配置'; $('#printBtn').disabled = done < 6;
  }

  function renderPersona() {
    $('#persona').innerHTML = '<span class="av">32</span><div><b>示範客戶 · ' + S.age + ' 歲雙薪家庭</b><small>' + grade().label + ' · 金融資產 ' + fmt(P.L) + ' 萬（虛構）</small></div>';
  }
  function renderAll() {
    if (!P || !X) return;
    renderPersona();
    $$('.msg[data-step]').forEach(function (m) { var s = STEPS[+m.dataset.step]; if (s.update) s.update(m.querySelector('.bubble-body')); });
    renderPlan();
    drawShelf(); formulaOut();
  }

  /* ---------------- chat mechanics ---------------- */
  function addCoach(i) {
    var s = STEPS[i], m = document.createElement('div');
    m.className = 'msg coach'; m.dataset.step = i;
    m.innerHTML = '<div class="av">AI</div><div class="bubble"><div class="bubble-body"></div>' + (s.chip ? '<div class="chips next"><button class="chip" data-next="' + (i + 1) + '">' + s.chip + '</button></div>' : '') + '</div>';
    $('#thread').appendChild(m);
    s.build(m.querySelector('.bubble-body')); s.update(m.querySelector('.bubble-body'));
    setTimeout(function () { m.classList.add('in'); }, 30);
    return m;
  }
  function addUser(text) {
    var m = document.createElement('div'); m.className = 'msg user'; m.innerHTML = '<div class="bubble">' + esc(text) + '</div>';
    $('#thread').appendChild(m); setTimeout(function () { m.classList.add('in'); }, 30);
  }
  function addAI(text, src) {
    var m = document.createElement('div'); m.className = 'msg coach';
    m.innerHTML = '<div class="av">AI</div><div class="bubble"><div class="bubble-body ai-text"></div><small class="src">' + (src === 'mock' ? '離線示範回覆（依本頁真實數字產生）' : 'LLM · ' + esc(src || '')) + '</small></div>';
    m.querySelector('.ai-text').textContent = text;
    $('#thread').appendChild(m); setTimeout(function () { m.classList.add('in'); }, 30); scrollTo(m);
    return m;
  }
  function typing() {
    var m = document.createElement('div'); m.className = 'msg coach in typing'; m.innerHTML = '<div class="av">AI</div><div class="bubble"><span></span><span></span><span></span></div>';
    $('#thread').appendChild(m); scrollTo(m); return m;
  }
  function scrollTo(el) { var col = $('#thread'); col.scrollTo({ top: el.offsetTop - 16, behavior: 'smooth' }); }
  function goStep(i, cb) {
    if (i <= step || i >= STEPS.length) { if (cb) cb(); return; }
    var chip = STEPS[i - 1].chip; if (chip) addUser(chip.replace(' →', ''));
    $$('.msg[data-step="' + (i - 1) + '"] .chips.next').forEach(function (c) { c.remove(); });
    var t = typing();
    setTimeout(function () {
      t.remove(); step = i; var m = addCoach(i); renderPlan(); scrollTo(m); if (cb) cb();
    }, 650);
  }
  $('#thread').addEventListener('click', function (ev) { var n = ev.target.dataset.next; if (n !== undefined) goStep(+n); });

  function applyFix(fx) {
    var big = P.goals.slice().sort(function (a, b) { return b.req - a.req; })[0];
    if (fx === 'auto') { goalM = null; replan(); return; }
    if (fx === 'spend') { S.living = Math.max(0, S.living - 6); $('#living').value = S.living; toast('生活費調為 ' + S.living + ' 萬/年，重新計算'); }
    if (big && fx === 'delay') {
      var e = S.events[big.idx]; e.from += 1; e.to += 1;
      if (/房/.test(e.name)) S.events.forEach(function (o) { if (o !== e && /房貸/.test(o.name)) { o.from += 1; o.to += 1; } });
      toast('「' + e.name + '」延到 ' + e.from + ' 歲，重新計算');
    }
    if (big && fx === 'cut') { var e2 = S.events[big.idx]; e2.amt = Math.round(e2.amt * 0.9); toast('「' + e2.name + '」預算改為 ' + e2.amt + ' 萬'); }
    drawEvents(); schedule();
  }

  function applyPlan() {
    applied = true; $('#stamp').hidden = false; renderPlan();
    $('#applyBtn').disabled = true; $('#applyBtn').textContent = '已套用 ✓';
    toast('已建立配置處方（示範）：實際下單需由理專確認商品適合度與客戶簽署');
  }
  $('#applyBtn').addEventListener('click', applyPlan);
  $('#printBtn').addEventListener('click', function () { window.print(); });

  /* ---------------- AI ---------------- */
  function summaryData() {
    return {
      客戶: { 年齡: S.age, 風險屬性: grade().label, 生活費萬每年: S.living, 想退休年齡: S.retireAge },
      配置調整: LPB.CLS.map(function (c) { return LBL[c] + ' ' + fmt(P.cur[c]) + '→' + fmt(P.tgt[c]) + '萬'; }),
      建議商品: LPB.CLS.map(function (c) { return LBL[c] + '：' + pname(c); }),
      每月結餘萬: f1(P.M), 每月分配: P.goals.map(function (g) { return g.name + ' ' + gm(g).replace(' ', '') + '（' + g.age + '歲，' + (g.onTime ? '準時' : '會延後') + '）'; }).concat(['退休 ' + f1(P.retireM) + '萬']),
      退休年齡: { 建議P50: ageTxt(X.raT.p50), 建議P10: ageTxt(X.raT.p10), 現況P50: ageTxt(X.raC.p50), 現況P10: ageTxt(X.raC.p10) },
      想退休年齡成功率: { 現況: Math.round(X.cur.success * 100) + '%', 建議: Math.round(X.tgt.success * 100) + '%' }
    };
  }
  function mockExplain(d) {
    var mv = moves().filter(function (m) { return m.dir === 'in'; }).map(function (m) { return pname(m.c) + ' ' + fmt(P.diff[m.c]) + ' 萬'; });
    return '用一句話說：你的錢太多在定存睡覺，我們把它叫醒，但近期要用的錢一塊都不碰。\n\n' +
      '1. 定存留 ' + fmt(P.tgt.cash) + ' 萬：半年生活費當緊急預備金，加上 2 年內要付的錢。\n' +
      '2. 多出來的分 12 個月慢慢轉入' + (mv.length ? '：' + mv.join('、') : '') + '。分批進場，不用猜高低點。\n' +
      '3. 每月可存 ' + d.每月結餘萬 + ' 萬：' + d.每月分配.join('、') + '。近的目標先存，剩下給退休。\n' +
      '4. 照做的話，一般情況 ' + d.退休年齡.建議P50 + ' 歲可以退休（現在這樣是 ' + d.退休年齡.現況P50 + ' 歲）；就算市場很差，' + d.退休年齡.建議P10 + ' 歲也做得到。\n\n' +
      '以上是模擬試算，不是投資建議；實際申購前請和理專確認商品適合度。';
  }
  var SYS = '你是示範銀行的 AI 配置教練，用繁體中文、台灣用語、像好的理專一樣白話地教客戶怎麼配置資產、每月怎麼存。只能使用提供的數字，不可自行編造數字、報酬率或商品；結尾提醒這是模擬試算、非投資建議，需經理專確認適合度。200 字內。';
  async function aiExplain() {
    var d = summaryData(), t = typing();
    var r = await LLM.chat({ system: SYS, prompt: '客戶的配置處方（JSON）：\n' + JSON.stringify(d), mock: mockExplain(d), mockKey: 'lifepath-b.explain', maxTokens: 600 });
    t.remove(); addAI(r.text, r.source);
  }
  $('#composer').addEventListener('submit', async function (ev) {
    ev.preventDefault();
    var q = $('#ask').value.trim(); if (!q || !P) return;
    $('#ask').value = ''; addUser(q);
    var d = summaryData(), t = typing();
    var mock = /定存/.test(q) ? '因為定存利率約 ' + S.A.cash.mu + '%，低於通膨 ' + S.A.infl + '%，錢放越久購買力越少。不過近期要用的 ' + fmt(P.tgt.cash) + ' 萬我們還是留在定存，安全第一。（模擬試算，非投資建議）'
      : '好問題！你可以直接改「✎ 我的資料」裡的數字，或在第 ③ 步拖曳每月分配，處方會立即重算。目前照建議配置，一般情況 ' + d.退休年齡.建議P50 + ' 歲可退休，每月結餘 ' + d.每月結餘萬 + ' 萬。（模擬試算，非投資建議）';
    var r = await LLM.chat({ system: SYS + ' 若需要重新計算，請告訴客戶調整哪個欄位，不要自己估算新數字。', prompt: '目前處方：' + JSON.stringify(d) + '\n客戶問：' + q, mock: mock, mockKey: 'lifepath-b.ask', maxTokens: 500 });
    t.remove(); addAI(r.text, r.source);
  });

  /* ---------------- drawer: data ---------------- */
  function openDrawer(tab) {
    $('#drawer').classList.add('open'); $('#drawer').setAttribute('aria-hidden', 'false'); $('#scrim').hidden = false; showTab(tab || 'data');
  }
  function closeDrawer() { $('#drawer').classList.remove('open'); $('#drawer').setAttribute('aria-hidden', 'true'); $('#scrim').hidden = true; }
  function showTab(t) {
    $$('#tabs button').forEach(function (b) { b.classList.toggle('on', b.dataset.tab === t); });
    $$('.tab').forEach(function (p) { p.hidden = p.dataset.pane !== t; });
  }
  $('#openData').addEventListener('click', function () { openDrawer('data'); });
  $('#openVerify').addEventListener('click', function () { openDrawer('verify'); });
  $('#closeDrawer').addEventListener('click', closeDrawer); $('#scrim').addEventListener('click', closeDrawer);
  $('#tabs').addEventListener('click', function (ev) { if (ev.target.dataset.tab) showTab(ev.target.dataset.tab); });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Escape') closeDrawer(); });

  ['age', 'retireAge', 'living', 'retireSpend', 'pension'].forEach(function (id) {
    var el = $('#' + id); el.value = S[id];
    el.addEventListener('input', function () { S[id] = +el.value || 0; if (id === 'age') drawSalary(); schedule(); });
  });
  $('#infl').value = S.A.infl; $('#infl').addEventListener('input', function () { S.A.infl = +this.value || 0; schedule(); });
  $$('[data-asset]').forEach(function (el) {
    var k = el.dataset.asset; el.value = S.assets[k];
    el.addEventListener('input', function () { S.assets[k] = +el.value || 0; schedule(); });
  });
  buildKyc($('#kycDrawer'));

  var SW = 400, SH = 170, PADL = 34, PADB = 22, YMAX = 300;
  function sx(age) { return PADL + (age - 25) / 40 * (SW - PADL - 12); }
  function sy(v) { return 10 + (1 - v / YMAX) * (SH - PADB - 10); }
  function drawSalary() {
    var pts = S.salaryPts, h = '';
    [0, 100, 200, 300].forEach(function (v) { h += '<line x1="' + PADL + '" x2="' + (SW - 12) + '" y1="' + sy(v) + '" y2="' + sy(v) + '" class="grid"/><text x="' + (PADL - 5) + '" y="' + (sy(v) + 3) + '" class="ax" text-anchor="end">' + v + '</text>'; });
    pts.forEach(function (p) { h += '<text x="' + sx(p[0]) + '" y="' + (SH - 6) + '" class="ax" text-anchor="middle">' + p[0] + '</text>'; });
    h += '<line x1="' + sx(S.age) + '" x2="' + sx(S.age) + '" y1="8" y2="' + (SH - PADB) + '" class="ret"/>';
    var path = pts.map(function (p) { return sx(p[0]) + ',' + sy(p[1]); }).join(' ');
    h += '<polygon class="salfill" points="' + sx(pts[0][0]) + ',' + sy(0) + ' ' + path + ' ' + sx(pts[pts.length - 1][0]) + ',' + sy(0) + '"/><polyline class="sal" points="' + path + '"/>';
    pts.forEach(function (p, i) { h += '<circle class="knob" data-i="' + i + '" cx="' + sx(p[0]) + '" cy="' + sy(p[1]) + '" r="7"><title>' + p[0] + ' 歲：' + Math.round(p[1]) + ' 萬/年</title></circle>'; });
    h += '<text x="' + (SW - 14) + '" y="20" class="ax" text-anchor="end">家庭年收入（萬）</text>';
    $('#salarySvg').innerHTML = h;
  }
  (function () {
    var svg = $('#salarySvg'), drag = -1;
    function toV(ev) { var r = svg.getBoundingClientRect(), y = (ev.clientY - r.top) / r.height * SH; return Math.max(0, Math.min(YMAX, (1 - (y - 10) / (SH - PADB - 10)) * YMAX)); }
    svg.addEventListener('pointerdown', function (ev) { if (ev.target.classList.contains('knob')) { drag = +ev.target.dataset.i; svg.setPointerCapture(ev.pointerId); } });
    svg.addEventListener('pointermove', function (ev) { if (drag < 0) return; S.salaryPts[drag][1] = Math.round(toV(ev)); drawSalary(); schedule(); });
    svg.addEventListener('pointerup', function () { drag = -1; });
  })();
  $('#curvePresets').addEventListener('click', function (ev) { var c = ev.target.dataset.curve; if (!c) return; S.salaryPts = CURVES[c].map(function (p) { return p.slice(); }); drawSalary(); schedule(); });

  function drawEvents() {
    $('#eventRows').innerHTML = S.events.map(function (e, i) {
      return '<tr class="' + (e.kind === 'in' ? 'in' : '') + '"><td><input data-i="' + i + '" data-k="name" value="' + esc(e.name) + '"></td>' +
        '<td><input type="number" data-i="' + i + '" data-k="amt" value="' + e.amt + '"></td><td><input type="number" data-i="' + i + '" data-k="from" value="' + e.from + '"></td>' +
        '<td><input type="number" data-i="' + i + '" data-k="to" value="' + e.to + '"></td><td><button class="x" data-del="' + i + '" title="刪除">✕</button></td></tr>';
    }).join('');
  }
  $('#eventRows').addEventListener('input', function (ev) {
    var t = ev.target; if (t.dataset.i === undefined) return;
    var e = S.events[+t.dataset.i]; e[t.dataset.k] = t.dataset.k === 'name' ? t.value : (+t.value || 0); schedule();
  });
  $('#eventRows').addEventListener('click', function (ev) { if (ev.target.dataset.del === undefined) return; S.events.splice(+ev.target.dataset.del, 1); drawEvents(); schedule(); });
  $('#eventPresets').addEventListener('click', function (ev) { var k = ev.target.dataset.ev; if (!k) return; S.events.push(Object.assign({}, EVENT_PRESETS[k])); drawEvents(); schedule(); });

  /* ---------------- drawer: advisor ---------------- */
  function drawShelf() {
    $('#shelfRows').innerHTML = S.products.map(function (p, i) {
      var ok = suitable(p);
      return '<tr class="' + (ok ? '' : 'blockedrow') + '"><td><input type="checkbox" data-feat="' + i + '"' + (p.featured ? ' checked' : '') + '></td><td>' + esc(p.name) + '</td><td>' + LBL[p.cls] + '</td><td>RR' + p.rr + '</td>' +
        '<td>' + (ok ? '<span class="okc">✓ 適合</span>' : '<span class="noc">⛔ 超過上限 RR' + grade().rrMax + '，不會出現在建議</span>') + '</td><td><button class="x" data-pdel="' + i + '">✕</button></td></tr>';
    }).join('');
  }
  $('#shelfRows').addEventListener('change', function (e) { var i = e.target.dataset.feat; if (i === undefined) return; S.products[+i].featured = e.target.checked; replan(); });
  $('#shelfRows').addEventListener('click', function (e) { var i = e.target.dataset.pdel; if (i === undefined) return; S.products.splice(+i, 1); replan(); });
  $('#np_add').addEventListener('click', function () {
    var n = $('#np_name').value.trim(); if (!n) return;
    S.products.push({ name: n, cls: $('#np_cls').value, rr: +$('#np_rr').value, featured: true }); $('#np_name').value = ''; replan();
  });
  $('#advisorMode').addEventListener('change', function () {
    $('#tabAdvisor').hidden = !this.checked; document.body.classList.toggle('advisor', this.checked);
    if (this.checked) openDrawer('advisor'); else showTab('data');
  });
  $('#summaryBtn').addEventListener('click', function () {
    var d = summaryData(), o = $('#summaryOut'), feat = S.products.filter(function (p) { return p.featured; });
    o.hidden = false;
    o.textContent = '【會談摘要】\n客戶：' + S.age + ' 歲雙薪家庭（虛構），' + grade().label + '（KYC 上限 RR' + grade().rrMax + '）' +
      '\n配置調整：' + d.配置調整.join('、') + '\n建議商品：' + d.建議商品.join('、') +
      '\n每月分配（結餘 ' + d.每月結餘萬 + ' 萬）：' + d.每月分配.join('、') +
      '\n退休年齡：建議 P50 ' + d.退休年齡.建議P50 + '／P10 ' + d.退休年齡.建議P10 + '；現況 P50 ' + d.退休年齡.現況P50 +
      '\n主推商品適合度：' + (feat.map(function (p) { return p.name + (suitable(p) ? ' ✓' : ' ⛔ 不適合，未納入'); }).join('、') || '無') +
      '\n理專備註：' + ($('#notes').value || '（無）') + '\n種子 ' + S.seed + '、' + S.paths + ' 路徑；模擬試算，非投資建議。';
  });

  /* ---------------- drawer: verify ---------------- */
  $('#seed').value = S.seed; $('#seed').addEventListener('change', function () { S.seed = +this.value || 1; schedule(true); });
  $('#paths').addEventListener('change', function () { S.paths = +this.value; schedule(true); });
  $('#zeroVol').addEventListener('change', function () { S.zeroVol = this.checked; schedule(true); });
  $('#selfTest').addEventListener('click', function () { var r = E.selfTest(S); $('#selfTestOut').textContent = r.text + '\n\n' + (r.ok ? '全部通過 ✓' : '有測試失敗 ✗'); });
  $('#csvBtn').addEventListener('click', function () {
    var t = X.tgt, c = X.cur, rows = ['age,target_p10,target_p50,target_p90,current_p50'];
    t.ages.forEach(function (a, i) { rows.push([a, t.p10[i].toFixed(1), t.p50[i].toFixed(1), t.p90[i].toFixed(1), c.p50[i].toFixed(1)].join(',')); });
    var blob = new Blob([rows.join('\n')], { type: 'text/csv' }), u = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = u; a.download = 'lifepath_seed' + S.seed + '.csv'; a.click(); setTimeout(function () { URL.revokeObjectURL(u); }, 1000);
  });
  $('#assumpRows').innerHTML = E.CLASSES.map(function (c) {
    return '<tr><td>' + LBL[c] + '</td><td><input type="number" step="0.1" data-a="' + c + '" data-k="mu" value="' + S.A[c].mu + '"></td><td><input type="number" step="0.5" data-a="' + c + '" data-k="sd" value="' + S.A[c].sd + '"></td></tr>';
  }).join('');
  $('#assumpRows').addEventListener('input', function (e) { var t = e.target; if (!t.dataset.a) return; S.A[t.dataset.a][t.dataset.k] = +t.value || 0; schedule(); });
  function formulaOut() {
    var infl = S.A.infl / 100;
    $('#formulaOut').textContent = '今年每月結餘 = buildFlows(S, ' + S.retireAge + ').net[0] ÷ 12 = ' + P.f.net[0].toFixed(2) + ' ÷ 12 = ' + P.M.toFixed(3) + ' 萬\n' +
      P.goals.map(function (g) {
        var af = LPB.annuityFactor(g.r, g.n);
        return g.name + '：n=' + g.n + '，FV=' + g.amt + '×' + (1 + infl).toFixed(3) + '^' + g.n + '=' + g.FV.toFixed(2) + '，r=' + (g.r * 100).toFixed(2) + '%（' + BUCKET[g.bucket].label + '）\n' +
          '  E=' + g.earmark.toFixed(2) + ' → FV′=' + g.FV.toFixed(2) + '−' + g.earmark.toFixed(2) + '×' + (1 + g.r).toFixed(4) + '^' + g.n + '=' + g.FVrem.toFixed(2) +
          '\n  每月=' + g.FVrem.toFixed(2) + '÷' + af.toFixed(4) + '÷12=' + g.req.toFixed(3) + ' 萬';
      }).join('\n') + '\n退休每月 = 結餘 − 目標 = ' + P.retireM.toFixed(3) + ' 萬，依建議權重（債券／台股／全球股票／外幣）分配';
  }

  /* ---------------- auto demo (~60 s) ---------------- */
  var demo = null;
  function caption(t) { var c = $('#caption'); if (!t) { c.hidden = true; return; } c.innerHTML = t; c.hidden = false; c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop'); }
  function resetChat() { $('#thread').innerHTML = ''; step = 0; applied = false; $('#stamp').hidden = true; $('#planBody').innerHTML = ''; addCoach(0); renderPlan(); }
  function stopDemo() { if (!demo) return; demo.forEach(clearTimeout); demo = null; caption(null); $('#demoBtn').textContent = '▶ 自動示範'; document.body.classList.remove('demo'); }
  function runDemo() {
    if (demo) { stopDemo(); return; }
    closeDrawer(); goalM = null; resetChat(); renderAll();
    document.body.classList.add('demo'); $('#demoBtn').textContent = '■ 停止示範';
    var T = [
      [0, function () { caption('<b>AI 配置教練</b>：不是叫你猜行情，而是一步步教你<b>錢怎麼配、薪水怎麼分</b>'); }],
      [5000, function () { goStep(1); caption('① 先看錢在哪：<b>65% 在定存，追不上通膨</b>；3 年內要用的錢先找出來'); }],
      [13000, function () { goStep(2); caption('② 依 KYC 給出<b>具體搬法與金額</b>，每一步都有「為什麼」，超過風險等級的商品自動排除'); }],
      [22000, function () { goStep(3); caption('③ 每月結餘怎麼分：<b>近的目標先存</b>，其餘定期定額給退休'); }],
      [26500, function () { animateSplit(0.03); caption('拖曳少存一點 → 買房目標<b>會延後</b>，教練立刻提醒'); }],
      [30500, function () { goalM = null; replan(); }],
      [32000, function () { goStep(4); caption('④ 每個人生目標都有<b>專款專用</b>的帳戶與存到日期'); }],
      [39000, function () { goStep(5); caption('⑤ 隨年齡調整：股票比例慢慢降，<b>每年生日再平衡一次</b>'); }],
      [46000, function () { goStep(6); caption('⑥ 證據：同樣收入，只是把錢放對，<b>提早退休</b>'); }],
      [53000, function () { goStep(7); caption('右邊的<b>配置處方</b>已經完整：可套用、可列印、可交給理專'); }],
      [57500, function () { applyPlan(); }],
      [61000, function () { stopDemo(); }]
    ];
    demo = T.map(function (x) { return setTimeout(x[1], x[0]); });
  }
  function animateSplit(k) {
    var t0 = performance.now(), from = P.G, to = k * Math.max(0, P.M);
    (function tick(now) {
      var a = Math.min(1, (now - t0) / 1500), e = a < 0.5 ? 2 * a * a : 1 - Math.pow(-2 * a + 2, 2) / 2;
      goalM = from + (to - from) * e; replan(); if (a < 1 && demo) requestAnimationFrame(tick);
    })(t0);
  }
  $('#demoBtn').addEventListener('click', runDemo);

  /* ---------------- boot ---------------- */
  drawSalary(); drawEvents();
  S.gradeIdx = gradeFromQ(); P = LPB.plan(S, E, null);
  addCoach(0);
  compute();
  window.__lifepathB = { S: S, plan: function () { return P; }, sim: function () { return X; } };
})(); }
