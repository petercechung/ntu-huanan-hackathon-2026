/* LifePath — Design A「配置處方箋」. State -> engine (../lifepath/engine.js, unchanged) -> plan text.
 * All demo data is fictional. Money unit: 萬 TWD.
 * Helpers marked [HELPER] are small deterministic UI-side calculations (not part of the engine).
 */
(function () {
  'use strict';
  var E = window.LifeEngine;
  var $ = function (s) { return document.querySelector(s); };
  var YEAR = 2026;
  var LIQ = ['cash', 'bond', 'twEq', 'glEq', 'usd'];
  var CLS = { cash: '台幣存款', bond: '債券', twEq: '台股', glEq: '全球股票', usd: '外幣（美元）', re: '房地產淨值', ins: '保單價值' };
  var COL = { cash: '#c9d2d5', bond: '#8fc6bc', twEq: '#2f8f86', glEq: '#0f4c4f', usd: '#6f8d9a', re: '#c8b48c', ins: '#e6d6b0' };
  var GOALCOL = ['#e8892f', '#d9a441', '#b8835a', '#c76b4a', '#9c7b3c'];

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
  var KYCQ = [
    { q: '市場跌 20% 時你會？', o: ['全部賣掉', '先觀望', '加碼買進'] },
    { q: '投資經驗', o: ['只有存款', '基金/ETF 1–5 年', '股票 5 年以上'] },
    { q: '這筆錢多久不會用到？', o: ['3 年內', '3–10 年', '10 年以上'] }
  ];

  /* Default persona (fictional) — same as site/lifepath/app.js */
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
  var R = {};            // latest results
  var prevNums = {};     // for changed-number highlight

  /* ---------- formatting ---------- */
  function f0(v) { return Math.round(v).toLocaleString('zh-TW'); }
  function f1(v) { return (Math.round(v * 10) / 10).toLocaleString('zh-TW', { minimumFractionDigits: 1, maximumFractionDigits: 1 }); }
  function pct(v) { return Math.round(v * 100) + '%'; }
  function ageTxt(a) { return a === null ? '70+' : String(a); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  /** Number span that animates (count-up) and flashes when its value changes. */
  function N(key, v, dec, pre) {
    return '<span class="n" data-k="' + key + '" data-v="' + v + '" data-d="' + (dec || 0) + '" data-p="' + (pre || '') + '">' + (pre || '') + (dec ? f1(v) : f0(v)) + '</span>';
  }
  function animateNums(root) {
    (root || document).querySelectorAll('.n[data-k]').forEach(function (el) {
      var k = el.dataset.k, v = +el.dataset.v, d = +el.dataset.d, p = el.dataset.p, old = prevNums[k];
      prevNums[k] = v;
      if (old === undefined || Math.abs(old - v) < (d ? 0.05 : 0.5)) return;
      el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
      var t0 = performance.now(), dur = 550, fin = p + (d ? f1(v) : f0(v));
      (function step(t) {
        if (el.dataset.v !== String(v)) return;   // superseded by a newer render
        var x = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - x, 3), cur = old + (v - old) * e;
        el.textContent = x < 1 ? p + (d ? f1(cur) : f0(cur)) : fin;
        if (x < 1) requestAnimationFrame(step);
      })(t0);
      setTimeout(function () { el.textContent = fin; }, dur + 80);   // guarantee the final value even if rAF is throttled
    });
  }

  /* ---------- inputs ---------- */
  function bindRange(id) {
    var el = $('#' + id), out = document.querySelector('output[data-for="' + id + '"]');
    el.value = S[id]; out.textContent = S[id];
    el.addEventListener('input', function () { S[id] = +el.value; out.textContent = el.value; schedule(); });
  }
  ['age', 'living', 'retireSpend', 'pension', 'retireAge'].forEach(bindRange);
  function syncRanges() {
    ['age', 'living', 'retireSpend', 'pension', 'retireAge'].forEach(function (id) {
      $('#' + id).value = S[id]; document.querySelector('output[data-for="' + id + '"]').textContent = S[id];
    });
  }
  Object.keys(S.assets).forEach(function (k) {
    var el = $('#a_' + k); if (!el) return;
    el.value = S.assets[k];
    el.addEventListener('input', function () { S.assets[k] = +el.value || 0; schedule(); });
  });

  function drawKyc() {
    $('#kyc').innerHTML = KYCQ.map(function (k, i) {
      return '<div class="kq"><p>' + k.q + '</p><div class="seg">' + k.o.map(function (o, j) {
        return '<button data-q="' + i + '" data-v="' + j + '" class="' + (S.q[i] === j ? 'on' : '') + '">' + o + '</button>';
      }).join('') + '</div></div>';
    }).join('');
  }
  $('#kyc').addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    S.q[+b.dataset.q] = +b.dataset.v; drawKyc(); schedule();
  });

  /* salary curve (drag) */
  var SW = 300, SH = 150, PADL = 30, PADB = 20, YMAX = 300;
  function sx(age) { return PADL + (age - 25) / 40 * (SW - PADL - 10); }
  function sy(v) { return 10 + (1 - v / YMAX) * (SH - PADB - 10); }
  function drawSalary() {
    var pts = S.salaryPts, h = '';
    [0, 100, 200, 300].forEach(function (v) {
      h += '<line x1="' + PADL + '" x2="' + (SW - 10) + '" y1="' + sy(v) + '" y2="' + sy(v) + '" class="grid"/><text x="' + (PADL - 4) + '" y="' + (sy(v) + 3) + '" class="ax" text-anchor="end">' + v + '</text>';
    });
    pts.forEach(function (p, i) { if (i % 2 === 0) h += '<text x="' + sx(p[0]) + '" y="' + (SH - 5) + '" class="ax" text-anchor="middle">' + p[0] + '</text>'; });
    var line = pts.map(function (p) { return sx(p[0]) + ',' + sy(p[1]); }).join(' ');
    h += '<polygon class="area" points="' + sx(pts[0][0]) + ',' + sy(0) + ' ' + line + ' ' + sx(pts[pts.length - 1][0]) + ',' + sy(0) + '"/>';
    h += '<line x1="' + sx(S.age) + '" x2="' + sx(S.age) + '" y1="8" y2="' + (SH - PADB) + '" class="now"/>';
    h += '<polyline class="sal" points="' + line + '"/>';
    pts.forEach(function (p, i) { h += '<circle class="knob" data-i="' + i + '" cx="' + sx(p[0]) + '" cy="' + sy(p[1]) + '" r="6"><title>' + p[0] + ' 歲：' + Math.round(p[1]) + ' 萬/年</title></circle>'; });
    h += '<text x="' + (SW - 12) + '" y="16" class="ax" text-anchor="end">家庭年收入（萬）</text>';
    $('#salarySvg').innerHTML = h;
  }
  (function () {
    var svg = $('#salarySvg'), drag = -1;
    function toV(ev) { var r = svg.getBoundingClientRect(), y = (ev.clientY - r.top) / r.height * SH; return Math.max(0, Math.min(YMAX, (1 - (y - 10) / (SH - PADB - 10)) * YMAX)); }
    svg.addEventListener('pointerdown', function (ev) { if (ev.target.classList.contains('knob')) { drag = +ev.target.dataset.i; svg.setPointerCapture(ev.pointerId); } });
    svg.addEventListener('pointermove', function (ev) { if (drag < 0) return; S.salaryPts[drag][1] = Math.round(toV(ev)); drawSalary(); schedule(); });
    svg.addEventListener('pointerup', function () { drag = -1; });
  })();
  $('#curveChips').addEventListener('click', function (e) {
    var k = e.target.dataset.curve; if (!k) return; S.salaryPts = CURVES[k].map(function (p) { return p.slice(); }); drawSalary(); schedule();
  });

  /* events */
  function drawEvents() {
    $('#eventList').innerHTML = S.events.map(function (e, i) {
      return '<div class="ev ' + (e.kind === 'in' ? 'in' : '') + '">' +
        '<input data-i="' + i + '" data-k="name" value="' + esc(e.name) + '">' +
        '<input type="number" data-i="' + i + '" data-k="amt" value="' + e.amt + '" title="金額（萬）">' +
        '<input type="number" data-i="' + i + '" data-k="from" value="' + e.from + '" title="起始年齡">' +
        '<span class="dash">–</span><input type="number" data-i="' + i + '" data-k="to" value="' + e.to + '" title="結束年齡">' +
        '<button class="x" data-del="' + i + '" title="刪除">×</button>' +
        '<span class="tag">' + (e.from === e.to ? '一次性 · ' + e.from + ' 歲' : '每年 · ' + e.from + '–' + e.to + ' 歲') + ' · ' + e.amt + ' 萬' + (e.kind === 'in' ? '（收入）' : '') + '</span></div>';
    }).join('');
  }
  $('#eventList').addEventListener('input', function (ev) {
    var t = ev.target; if (t.dataset.i === undefined) return;
    var e = S.events[+t.dataset.i], k = t.dataset.k, wasOnce = e.from === e.to;
    e[k] = k === 'name' ? t.value : (+t.value || 0);
    // moving the age of a one-off event moves the whole event (otherwise from > to would silently drop it)
    if (k === 'from' && (wasOnce || e.to < e.from)) { e.to = e.from; var ti = t.parentNode.querySelector('[data-k="to"]'); if (ti) ti.value = e.to; }
    var tag = t.parentNode.querySelector('.tag');
    if (tag) tag.textContent = (e.from === e.to ? '一次性 · ' + e.from + ' 歲' : '每年 · ' + e.from + '–' + e.to + ' 歲') + ' · ' + e.amt + ' 萬' + (e.kind === 'in' ? '（收入）' : '');
    schedule();
  });
  $('#eventList').addEventListener('click', function (ev) { if (ev.target.dataset.del === undefined) return; S.events.splice(+ev.target.dataset.del, 1); drawEvents(); schedule(); });
  $('#eventPresets').addEventListener('click', function (ev) { var k = ev.target.dataset.ev; if (!k) return; S.events.push(Object.assign({}, EVENT_PRESETS[k])); drawEvents(); schedule(); });

  /* verify inputs */
  $('#seed').value = S.seed; $('#seed').addEventListener('change', function () { S.seed = +this.value || 1; schedule(); });
  $('#paths').addEventListener('change', function () { S.paths = +this.value; schedule(); });
  $('#zeroVol').addEventListener('change', function () { S.zeroVol = this.checked; schedule(); });

  /* ---------- helpers (UI-side, deterministic) ---------- */
  function gradeFromQ() { var s = S.q[0] + S.q[1] + S.q[2]; return s <= 1 ? 0 : s <= 4 ? 1 : 2; }
  function suitable(p) { return p.rr <= E.GRADES[S.gradeIdx].rrMax; }
  function pickProduct(cls) {
    var ok = S.products.filter(function (p) { return p.cls === cls && suitable(p); });
    return ok.filter(function (p) { return p.featured; })[0] || ok[0] || null;
  }
  function blockedFor(cls) { return S.products.filter(function (p) { return p.cls === cls && !suitable(p); }); }
  function prodChip(cls) {
    var p = pickProduct(cls);
    if (!p) return '<span class="prod blk">⛔ 架上沒有 RR≤' + E.GRADES[S.gradeIdx].rrMax + ' 的' + CLS[cls] + '商品，請理專另選</span>';
    return '<span class="prod">建議商品：' + esc(p.name) + ' · RR' + p.rr + (p.featured ? ' <i class="feat">主推</i>' : '') + '</span>';
  }

  /* [HELPER] expected annual return of a goal bucket, from the S.A assumptions.
   * cash if n<3, bond if n<10, otherwise 60/40 equity/bond (equity = 35% 台股 + 65% 全球, same split as the engine). */
  function bucketOf(n) {
    var mu = function (c) { return S.A[c].mu / 100; };
    if (n < 3) return { key: 'cash', label: '現金桶（定存/貨幣基金）', r: mu('cash') };
    if (n < 10) return { key: 'bond', label: '債券桶', r: mu('bond') };
    var eq = 0.35 * mu('twEq') + 0.65 * mu('glEq');
    return { key: 'mix', label: '股債 60/40', r: 0.6 * eq + 0.4 * mu('bond') };
  }
  /* [HELPER] annuity factor: value after n yearly deposits of 1 at rate r. */
  function annF(r, n) { return Math.abs(r) < 1e-9 ? n : (Math.pow(1 + r, n) - 1) / r; }
  /* [HELPER] Goal plan. For each future one-off expense:
   *   FV = A·(1+infl)^n ; earmark existing money P0 from the recommended holding of the goal's bucket;
   *   monthly = (FV − P0·(1+r)^n) / annF(r,n) / 12. */
  function goalPlan(events, pools) {
    var infl = S.A.infl / 100, cashPool = pools.cash, bondPool = pools.bond;
    var goals = events.filter(function (e) { return e.kind !== 'in' && e.from === e.to && e.from > S.age && e.amt > 0; })
      .slice().sort(function (a, b) { return a.from - b.from; });
    return goals.map(function (e) {
      var n = e.from - S.age, b = bucketOf(n), FV = e.amt * Math.pow(1 + infl, n), g = Math.pow(1 + b.r, n), P0 = 0;
      if (b.key === 'cash') { P0 = Math.min(cashPool, FV / g); cashPool -= P0; }
      if (b.key === 'bond') { P0 = Math.min(bondPool, FV / g); bondPool -= P0; }
      var gap = Math.max(0, FV - P0 * g), monthly = gap > 1e-6 ? gap / annF(b.r, n) / 12 : 0;
      return { ev: e, name: e.name, amt: e.amt, age: e.from, n: n, bucket: b, FV: FV, P0: P0, gap: gap, monthly: monthly };
    });
  }
  function allocateSurplus(goals, surplus) {
    var left = Math.max(0, surplus);
    goals.forEach(function (g) {
      g.alloc = Math.min(g.monthly, left); left -= g.alloc;
      var have = g.P0 * Math.pow(1 + g.bucket.r, g.n) + g.alloc * 12 * annF(g.bucket.r, g.n);
      g.funded = g.FV > 0 ? Math.min(1, have / g.FV) : 1;
    });
    return left;
  }

  /* [HELPER] largest-remainder rounding: round each value to `step` so the rounded parts add up exactly
   * to the rounded total (so the moves / monthly split shown on screen always sum to the total shown). */
  function roundParts(vals, step) {
    var tot = vals.reduce(function (s, v) { return s + v; }, 0), want = Math.round(tot / step);
    var fl = vals.map(function (v) { return Math.floor(v / step); }), diff = want - fl.reduce(function (s, v) { return s + v; }, 0);
    var order = vals.map(function (v, i) { return i; }).sort(function (a, b) { return (vals[b] / step - fl[b]) - (vals[a] / step - fl[a]); });
    for (var k = 0; k < order.length && diff > 0; k++, diff--) fl[order[k]]++;
    return fl.map(function (v) { return Math.round(v * step * 1e6) / 1e6; });
  }

  /* ---------- compute ---------- */
  var timer = null;
  function schedule() { clearTimeout(timer); timer = setTimeout(run, 150); }

  function run() {
    S.gradeIdx = gradeFromQ();
    var t0 = performance.now();
    var f = E.buildFlows(S, S.retireAge), L = E.liquid0(S);
    var tw = E.targetWeights(S, S.age, f.cashNeed[0], L), cw = E.currentWeights(S);
    var tgt = E.simulate(S, S.retireAge, 'target', true), cur = E.simulate(S, S.retireAge, 'current', true);
    var raT = E.retireAges(S, 'target'), raC = E.retireAges(S, 'current');
    var emergency = Math.min(tw.cash * L, S.living * 0.5);
    var pools = { cash: Math.max(0, tw.cash * L - emergency), bond: tw.bond * L };
    var goals = goalPlan(S.events, pools);
    var surplus = f.net[0] / 12;
    var retireMonthly = allocateSurplus(goals, surplus);
    // [HELPER] when the last near goal is paid, how much can go to retirement each month (that year's net flow, today's money)
    var after = null;
    if (goals.length && retireMonthly < 0.05) {
      var ga = goals[goals.length - 1].age + 1, ti = ga - S.age;
      if (ti < f.T && ga < S.retireAge) {
        var sum = 0, cnt = 0;
        for (var tt = ti; tt < Math.min(f.T, S.retireAge - S.age); tt++) { sum += f.net[tt] / f.I[tt]; cnt++; }
        after = { age: ga, to: S.retireAge - 1, m: Math.max(0, sum / Math.max(1, cnt) / 12) };
      }
    }
    R = { f: f, L: L, tw: tw, cw: cw, tgt: tgt, cur: cur, raT: raT, raC: raC, emergency: emergency, pools: pools,
      goals: goals, surplus: surplus, retireMonthly: retireMonthly, after: after, ms: Math.round(performance.now() - t0) };
    render();
  }

  /* ---------- render ---------- */
  function render() {
    var g = E.GRADES[S.gradeIdx];
    $('#gradeLabel').textContent = g.label; $('#rrMax').textContent = 'RR' + g.rrMax + ' 以下商品';
    renderNow(); renderMoves(); renderMonthly(); renderGoals(); renderGlide(); renderEvidence(); renderHero();
    renderShelf(); renderVerify();
    animateNums(document);
  }

  function moveList() {
    var L = R.L, out = [];
    LIQ.forEach(function (c) { out.push({ c: c, from: R.cw[c] * L, to: R.tw[c] * L, d: (R.tw[c] - R.cw[c]) * L }); });
    // displayed (rounded, 萬) amounts: sources and destinations both add up to the same released total
    var src = out.filter(function (m) { return m.d < 0; }), dst = out.filter(function (m) { return m.d > 0; });
    var rs = roundParts(src.map(function (m) { return -m.d; }), 1), rd = roundParts(dst.map(function (m) { return m.d; }), 1);
    var ts = rs.reduce(function (a, b) { return a + b; }, 0), td = rd.reduce(function (a, b) { return a + b; }, 0);
    if (rd.length && ts !== td) { var big = rd.indexOf(Math.max.apply(null, rd)); rd[big] += ts - td; }
    out.forEach(function (m) { m.r = 0; });
    src.forEach(function (m, i) { m.r = -rs[i]; }); dst.forEach(function (m, i) { m.r = rd[i]; });
    out.forEach(function (m) { m.fr = Math.round(m.from); m.tr = m.fr + m.r; });
    out.released = ts;
    return out;
  }

  function renderHero() {
    var mv = moveList(), cash = mv[0], outAmt = mv.released, eqIn = 0;
    mv.forEach(function (m) { if ((m.c === 'twEq' || m.c === 'glEq') && m.r > 0) eqIn += m.r; });
    var gap = (R.raC.p50 || 71) - (R.raT.p50 || 71);
    $('#heroDate').textContent = YEAR + ' 年 12 月';
    $('#heroWho').textContent = S.age + ' 歲 · 雙薪家庭';
    $('#heroGrade').textContent = E.GRADES[S.gradeIdx].label + ' · RR' + E.GRADES[S.gradeIdx].rrMax;
    var lede = R.L <= 0 ? '你還沒有可投資的金融資產。處方從<b>每月薪水</b>開始：先存近期人生目標，其餘照建議比例存退休金。'
      : R.cw.cash > 0.4
      ? '你的錢大多躺在定存，安全但追不上通膨。處方很簡單：<b>留足近兩年要用的錢，其餘照年限分到債券與股票</b>；每月薪水' + (R.goals.length ? '先存' + R.goals.slice(0, 2).map(function (x) { return x.name.replace('頭期款', ''); }).join('、') + '，再存退休。' : '照建議比例存退休金。')
      : '你的配置方向大致正確，只需要小幅調整比例，並把每月結餘照目標分好帳戶。';
    $('#heroLede').innerHTML = lede;
    var goalM = R.goals.reduce(function (s, x) { return s + x.alloc; }, 0), goalNames = R.goals.filter(function (x) { return x.alloc > 0.005; }).map(function (x) { return x.name.replace('頭期款', ''); });
    var splitTxt = R.surplus <= 0 ? '今年入不敷出，先調整支出'
      : R.retireMonthly >= 0.05 ? (goalNames.length ? '目標 ' + f1(goalM) + ' 萬＋退休 ' + f1(R.retireMonthly) + ' 萬' : '全部照建議比例存退休金')
      : '先全數存' + goalNames.slice(0, 2).join('、') + (R.after ? '；' + R.after.age + ' 歲起每月 ' + f1(R.after.m) + ' 萬存退休' : '');
    $('#heroRx').innerHTML =
      '<div class="rxi"><small>① 重新配置</small><b>' + N('h-move', outAmt) + ' <em>萬</em></b><span>' + (R.L <= 0 ? '尚無金融資產，從每月結餘開始' : outAmt < 1 ? '目前配置已接近建議值' : eqIn > 0 ? '轉往債券與股票，股票分 12 個月進場' : '在各類資產間調整') + '</span></div>' +
      '<div class="rxi"><small>② 每月薪水分配</small><b>' + N('h-sur', Math.max(0, R.surplus), 1) + ' <em>萬/月</em></b><span>' + splitTxt + '</span></div>' +
      '<div class="rxi"><small>③ 照做的結果（P50）</small><b>' + ageTxt(R.raC.p50) + ' → <em>' + (R.raT.p50 === null ? '70+' : N('h-ret', R.raT.p50)) + '</em> 歲</b><span>' + (gap > 0 ? '比維持現況早 ' + gap + ' 年可以退休' : '退休年齡與現況相近') + '</span></div>';
  }

  function renderNow() {
    var a = S.assets, parts = [
      { c: 'cash', v: a.cash }, { c: 'bond', v: a.bond }, { c: 'twEq', v: a.twEq }, { c: 'glEq', v: a.glEq }, { c: 'usd', v: a.usd },
      { c: 're', v: Math.max(0, a.reValue - a.reMortgage) }, { c: 'ins', v: a.insCV }];
    var tot = parts.reduce(function (s, p) { return s + p.v; }, 0) || 1, C = 2 * Math.PI * 78, off = 0, h = '<circle cx="100" cy="100" r="78" fill="none" stroke="#eef2f2" stroke-width="26"/>';
    parts.forEach(function (p) {
      var len = p.v / tot * C; if (len <= 0) return;
      h += '<circle cx="100" cy="100" r="78" fill="none" stroke="' + COL[p.c] + '" stroke-width="26" stroke-dasharray="' + Math.max(0, len - 1.5) + ' ' + (C - len + 1.5) + '" stroke-dashoffset="' + (-off) + '"/>';
      off += len;
    });
    $('#donut').innerHTML = h;
    $('#totalAssets').innerHTML = N('tot', tot);
    $('#nowList').innerHTML = parts.map(function (p) {
      return '<div class="li"><i style="background:' + COL[p.c] + '"></i><span>' + CLS[p.c] + '</span><b>' + N('now-' + p.c, p.v) + '</b><small>' + pct(p.v / tot) + '</small></div>';
    }).join('');
    // the problem, in one sentence
    var cw = R.cw, eqNow = cw.twEq + cw.glEq, eqT = R.tw.twEq + R.tw.glEq, infl = S.A.infl, cmu = S.A.cash.mu, msg;
    if (R.L <= 0) {
      msg = '目前沒有可調整的金融資產，處方會從<b>每月薪水的分配</b>開始（見 ③）。';
    } else if (cw.cash > 0.4) {
      msg = '你的金融資產有 <b>' + pct(cw.cash) + ' 放在台幣存款</b>（' + f0(S.assets.cash) + ' 萬）。定存利率約 ' + cmu + '%、通膨 ' + infl + '%，' +
        (cmu < infl ? '<b>每年實質縮水約 ' + f1(infl - cmu) + '%</b>；' : '') + '而其中大部分是 10 年後才會用到的錢，不需要放在定存。';
    } else if (eqNow > eqT + 0.15) {
      msg = '股票占金融資產 <b>' + pct(eqNow) + '</b>，高於' + E.GRADES[S.gradeIdx].label + '建議的 ' + pct(eqT) + '；若近幾年要用的錢也在股市，遇到股災可能被迫賠售。';
    } else {
      msg = '配置大致合理：股票 ' + pct(eqNow) + '、現金 ' + pct(cw.cash) + '，只需微調比例並把每月結餘照目標分帳。';
    }
    $('#problem').innerHTML = '<b>問題在哪：</b>' + msg;
  }

  function stackRow(label, w) {
    return '<div class="brow"><span>' + label + '</span><div class="stack">' + LIQ.map(function (c) {
      var v = w[c]; return '<div class="' + c + '" style="flex-basis:' + (v * 100) + '%" title="' + CLS[c] + ' ' + pct(v) + '">' + (v >= 0.07 ? CLS[c].replace('（美元）', '') + ' ' + pct(v) : '') + '</div>';
    }).join('') + '</div></div>';
  }
  var WHY = {
    cash: function () { return '近兩年要用的錢不進股市，市場怎麼跌都不影響結婚等計畫。'; },
    bond: function () {
      var gs = R.goals.filter(function (x) { return x.bucket.key === 'bond'; }).map(function (x) { return x.name + '（' + x.age + ' 歲）'; });
      return gs.length ? '專款給 3–10 年內要用的錢：' + gs.join('、') + '。債券波動比股票小，到期前不怕碰上股災。' : '降低整體波動；股災時有子彈可以再平衡。';
    },
    twEq: function () { return '與全球股票 35:65 搭配，保留台股成長、但不把雞蛋放在同一個籃子。'; },
    glEq: function () { return '10 年以上才會用到的退休金放股票，分散全球、讓時間與複利幫你工作。'; },
    usd: function () { return '外幣維持約 ' + pct(R.tw.usd) + ' 做匯率分散即可，多的部分轉去長期資產。'; }
  };
  var ICON = { cash: '🏦', bond: '🛡', twEq: '📈', glEq: '🌏', usd: '💵' };

  function renderMoves() {
    $('#allocBars').innerHTML = stackRow('現在', R.cw) + stackRow('建議', R.tw);
    var mv = moveList(), h = '', srcs = mv.filter(function (m) { return m.r < 0; }), dsts = mv.filter(function (m) { return m.r > 0; });
    var cashM = mv[0];
    if (cashM.r < 0) {
      var near = S.events.filter(function (e) { return e.kind !== 'in' && e.from === e.to && e.from > S.age && e.from <= S.age + 2; }).map(function (e) { return e.name; });
      h += '<div class="mv fadein"><div class="ic" style="background:' + COL.cash + '">' + ICON.cash + '</div><div><h4>台幣存款 ' + N('mv-cf', cashM.fr) + ' 萬 → 只留 ' + N('mv-ct', cashM.tr) + ' 萬</h4>' +
        '<p class="why">其中 ' + f0(R.emergency) + ' 萬是半年生活費的緊急預備金' + (cashM.tr - Math.round(R.emergency) >= 1 ? '，' + f0(cashM.tr - Math.round(R.emergency)) + ' 萬留給' + (near.length ? near.join('、') + '等' : '') + '兩年內的支出' : '') + '。</p>' + prodChip('cash') + '</div>' +
        '<div class="amt dn">' + N('mv-cd', cashM.r, 0, '') + ' 萬</div></div>';
    }
    srcs.filter(function (m) { return m.c !== 'cash'; }).forEach(function (m) {
      h += '<div class="mv fadein"><div class="ic" style="background:' + COL[m.c] + '">' + ICON[m.c] + '</div><div><h4>' + CLS[m.c] + ' ' + f0(m.fr) + ' 萬 → ' + f0(m.tr) + ' 萬</h4><p class="why">' + WHY[m.c]() + '</p></div><div class="amt dn">' + N('mv-d-' + m.c, m.r) + ' 萬</div></div>';
    });
    if (dsts.length) {
      var tot = mv.released;
      h += '<div class="dca">↓ 釋出的 <b>' + N('mv-tot', tot) + ' 萬</b> 這樣放' + (dsts.some(function (m) { return m.c === 'twEq' || m.c === 'glEq'; }) ? '：股票部分<b>分 12 個月定期定額</b>轉入，避免一次買在高點' : '') + '</div>';
      dsts.forEach(function (m) {
        var dca = (m.c === 'twEq' || m.c === 'glEq') ? '<small style="display:block;color:var(--mute);font-size:12px;font-weight:500">每月 ' + f1(m.r / 12) + ' 萬 × 12</small>' : '';
        h += '<div class="mv sub fadein"><div class="ic" style="background:' + COL[m.c] + '">' + ICON[m.c] + '</div><div><h4>' + CLS[m.c] + ' ' + f0(m.fr) + ' → ' + f0(m.tr) + ' 萬（' + pct(R.tw[m.c]) + '）</h4><p class="why">' + WHY[m.c]() + '</p>' + prodChip(m.c) + '</div><div class="amt up">' + N('mv-d-' + m.c, m.r, 0, '+') + ' 萬' + dca + '</div></div>';
      });
    }
    var keep = mv.filter(function (m) { return m.r === 0 && m.from >= 0.5; });
    if (keep.length && (srcs.length || dsts.length)) h += '<div class="keep">維持不動：' + keep.map(function (m) { return CLS[m.c] + ' ' + f0(m.fr) + ' 萬（已在建議比例 ' + pct(R.tw[m.c]) + '）'; }).join('、') + '</div>';
    if (!srcs.length && !dsts.length) h = R.L <= 0 ? '<div class="ok">目前還沒有金融資產可以重新配置；請從 ③ 每月薪水分配開始累積，之後每年生日照 ⑤ 的比例再平衡。</div>' : '<div class="ok">目前配置已接近建議值，不需要移動。</div>';
    $('#moves').innerHTML = h;
  }

  function retireSplit() {
    var w = R.tw, s = w.bond + w.twEq + w.glEq + w.usd || 1;
    return ['glEq', 'twEq', 'bond', 'usd'].map(function (c) { return { c: c, w: w[c] / s, m: R.retireMonthly * w[c] / s }; }).filter(function (x) { return x.w > 0.005; });
  }

  function renderMonthly() {
    var sur = R.surplus;
    $('#surplus').innerHTML = N('sur', Math.max(0, sur), 1);
    var pots = R.goals.filter(function (x) { return x.monthly > 0; }).map(function (x, i) { return { name: x.name, m: x.alloc, col: GOALCOL[i % GOALCOL.length], g: x }; });
    var rs = retireSplit();
    if (R.retireMonthly >= 0.05) rs.forEach(function (x) { pots.push({ name: '退休金 · ' + CLS[x.c].replace('（美元）', ''), m: x.m, col: COL[x.c], r: x }); });
    var rp = roundParts(pots.map(function (p) { return Math.max(0, p.m); }), 0.1);
    pots.forEach(function (p, i) { p.m = rp[i]; });
    pots = pots.filter(function (p) { return p.m >= 0.05; }); rp = pots.map(function (p) { return p.m; });
    var tot = Math.max(sur, 0.0001);
    $('#potBar').innerHTML = pots.map(function (p) { return '<div style="flex-basis:' + Math.max(0, p.m / tot * 100) + '%;background:' + p.col + '">' + (p.m / tot > 0.1 ? f1(p.m) : '') + '</div>'; }).join('');
    $('#potLegend').innerHTML = pots.filter(function (p) { return p.m > 0.005; }).map(function (p) { return '<span><i style="background:' + p.col + '"></i>' + esc(p.name) + '</span>'; }).join('');
    var rows = pots.map(function (p, i) {
      var sub, prod;
      if (p.g) { sub = p.g.age + ' 歲要用 · ' + p.g.bucket.label + (p.g.alloc + 1e-6 < p.g.monthly ? ' · <span style="color:var(--warn)">需要 ' + f1(p.g.monthly) + ' 萬</span>' : ''); prod = pickProduct(p.g.bucket.key === 'mix' ? 'glEq' : p.g.bucket.key); }
      else { sub = '長期 · 建議比例 ' + pct(p.r.w); prod = pickProduct(p.r.c); }
      return '<div class="pr"><span class="k" style="background:' + p.col + '">' + (i + 1) + '</span><div>' + esc(p.name) + '<small>' + sub + '</small></div><div class="m">' + N('pot-' + i, p.m, 1) + ' 萬</div><div class="pd">' + (prod ? esc(prod.name) : '—') + '</div></div>';
    });
    if (pots.length) rows.push('<div class="pr tot"><span></span><div>合計（＝今年每月結餘）</div><div class="m">' + f1(rp.reduce(function (a, b) { return a + b; }, 0)) + ' 萬</div><div class="pd"></div></div>');
    if (R.after) rows.push('<div class="later-h">' + R.after.age + ' 歲付清近期目標之後</div><div class="pr later"><span class="k" style="background:' + COL.glEq + '">→</span><div>退休金<small>' + R.after.age + '–' + R.after.to + ' 歲平均每月結餘（今天的錢）· 照建議比例投入</small></div><div class="m">' + N('pot-after', R.after.m, 1) + ' 萬</div><div class="pd">' + (pickProduct('glEq') ? esc(pickProduct('glEq').name) : '—') + '</div></div>');
    if (sur <= 0) rows = ['<div class="fix"><b class="t">今年入不敷出 ' + f1(-sur) + ' 萬/月。</b>先檢視生活費或延後大額支出，再談投資。</div>'];
    $('#potRows').innerHTML = rows.join('');
    // shortfall coaching
    var short = R.goals.filter(function (x) { return x.alloc + 1e-6 < x.monthly; });
    if (sur > 0 && short.length) {
      var need = R.goals.reduce(function (s, x) { return s + x.monthly; }, 0), g0 = short[short.length - 1];
      var fx = fixFor(g0);
      $('#fixBox').innerHTML = '<div class="fix"><b class="t">⚠ 近期目標每月需要 ' + f1(need) + ' 萬，比今年結餘多 ' + f1(need - sur) + ' 萬。</b>退休金先暫停，三個做法擇一：<ul>' +
        (fx.delay ? '<li>把「' + esc(g0.name) + '」延後 <b>' + fx.delay + ' 年</b>（' + (g0.age + fx.delay) + ' 歲），現在的結餘就夠存</li>' : '') +
        (fx.amt !== null ? '<li>把「' + esc(g0.name) + '」金額降到約 <b>' + f0(fx.amt) + ' 萬</b></li>' : '') +
        '<li>維持原計畫：之後加薪的部分優先補這個帳戶（模擬已計入薪資成長，見 ⑥）</li></ul></div>';
    } else if (sur > 0) {
      $('#fixBox').innerHTML = '<div class="ok">✓ 近期目標都存得到，每月還有 <b>' + f1(R.retireMonthly) + ' 萬</b> 照建議比例存退休金。</div>';
    } else $('#fixBox').innerHTML = '';
  }
  /* [HELPER] coaching: smallest delay (years) or largest amount that makes all goals fit this year's surplus. */
  function fixFor(goal) {
    function fits(evs) { var gs = goalPlan(evs, R.pools); return gs.reduce(function (s, x) { return s + x.monthly; }, 0) <= R.surplus + 1e-6; }
    var res = { delay: null, amt: null };
    for (var k = 1; k <= 10; k++) {
      var evs = S.events.map(function (e) { return e === goal.ev ? Object.assign({}, e, { from: e.from + k, to: e.to + k }) : e; });
      if (fits(evs)) { res.delay = k; break; }
    }
    var lo = 0, hi = goal.amt;
    for (var i = 0; i < 30; i++) {
      var mid = (lo + hi) / 2, ev2 = S.events.map(function (e) { return e === goal.ev ? Object.assign({}, e, { amt: mid }) : e; });
      if (fits(ev2)) lo = mid; else hi = mid;
    }
    if (lo > 1) res.amt = Math.floor(lo / 5) * 5;
    return res;
  }

  function renderGoals() {
    var h = R.goals.map(function (g, i) {
      var warn = g.funded < 0.995, prod = pickProduct(g.bucket.key === 'mix' ? 'glEq' : g.bucket.key);
      return '<div class="gc fadein ' + (warn ? 'warn' : '') + '"><div class="gh"><h4>' + esc(g.name) + '</h4><span class="when">' + g.age + ' 歲 · ' + (YEAR + g.n) + ' 年</span></div>' +
        '<div class="ga">' + N('g-amt-' + i, g.FV) + '<small>萬（今天的 ' + f0(g.amt) + ' 萬＋通膨）</small></div>' +
        '<dl><dt>放在</dt><dd>' + g.bucket.label + '</dd><dt>商品</dt><dd>' + (prod ? esc(prod.name) : '—') + '</dd>' +
        '<dt>現有資產先撥</dt><dd>' + N('g-p0-' + i, g.P0) + ' 萬</dd><dt>每月存</dt><dd><b>' + N('g-m-' + i, g.alloc, 1) + ' 萬</b>' + (warn ? ' / 需 ' + f1(g.monthly) : '') + '</dd></dl>' +
        '<div class="prog"><div style="width:' + (g.funded * 100) + '%"></div></div>' +
        '<div class="st">' + (warn ? '⚠ 照目前結餘只能存到 ' + pct(g.funded) : '✓ ' + g.age + ' 歲前存滿') + '</div></div>';
    });
    var rs = R.retireMonthly, ra = R.raT.p50;
    h.push('<div class="gc retire fadein"><div class="gh"><h4>退休金</h4><span class="when">' + ageTxt(ra) + ' 歲起（P50）</span></div>' +
      '<div class="ga">' + N('g-ret', R.after ? R.after.m : rs, 1) + '<small>萬／月' + (R.after ? '（' + R.after.age + '–' + R.after.to + ' 歲平均）' : '') + '</small></div><dl><dt>放在</dt><dd>建議配置（股 ' + pct(R.tw.twEq + R.tw.glEq) + '）</dd>' +
      '<dt>商品</dt><dd>' + (pickProduct('glEq') ? esc(pickProduct('glEq').name) : '—') + '</dd><dt>退休後生活費</dt><dd>' + S.retireSpend + ' 萬/年</dd><dt>勞保＋勞退</dt><dd>' + S.pension + ' 萬/月 · 65 歲起</dd></dl>' +
      '<div class="prog"><div style="width:' + (R.tgt.success * 100) + '%"></div></div><div class="st">想 ' + S.retireAge + ' 歲退休：成功率 ' + pct(R.tgt.success) + '</div></div>');
    $('#goals').innerHTML = h.join('');
    var rec = S.events.filter(function (e) { return e.from !== e.to; }).map(function (e) { return e.name + '（' + e.from + '–' + e.to + ' 歲' + (e.kind === 'in' ? '，收入' : '') + '）'; });
    $('#recurNote').textContent = rec.length ? '每年固定發生的收支：' + rec.join('、') + '，由當年收入支付，已計入每月結餘與退休模擬，不另外開帳戶。' : '';
  }

  function renderGlide() {
    var f = R.f, t = R.tgt, ages = [], ws = [], maxA = Math.min(S.endAge, Math.max(S.retireAge + 15, 80));
    for (var a = S.age; a <= maxA; a++) {
      var i = a - S.age, W = i === 0 ? R.L : t.p50[i] * f.I[i];   // future liquid wealth approximated by P50 path (nominal)
      ages.push(a); ws.push(E.targetWeights(S, a, f.cashNeed[i], W));
    }
    var Wd = 460, H = 190, pl = 30, pr = 8, pt = 10, pb = 22;
    var x = function (a) { return pl + (a - S.age) / Math.max(1, maxA - S.age) * (Wd - pl - pr); }, y = function (v) { return pt + (1 - v) * (H - pt - pb); };
    var order = ['glEq', 'twEq', 'usd', 'bond', 'cash'], h = '';
    [0, 0.25, 0.5, 0.75, 1].forEach(function (v) { h += '<line class="grid" x1="' + pl + '" x2="' + (Wd - pr) + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text class="ax" x="' + (pl - 4) + '" y="' + (y(v) + 3) + '" text-anchor="end">' + (v * 100) + '%</text>'; });
    var base = ages.map(function () { return 0; });
    order.forEach(function (c) {
      var top = ws.map(function (w, i) { return base[i] + w[c]; });
      var pts = ages.map(function (a, i) { return x(a) + ',' + y(top[i]); }).concat(ages.slice().reverse().map(function (a, j) { var i = ages.length - 1 - j; return x(a) + ',' + y(base[i]); }));
      h += '<polygon fill="' + COL[c] + '" points="' + pts.join(' ') + '"><title>' + CLS[c] + '</title></polygon>';
      base = top;
    });
    for (var aa = Math.ceil(S.age / 10) * 10; aa <= maxA; aa += 10) h += '<text class="ax" x="' + x(aa) + '" y="' + (H - 6) + '" text-anchor="middle">' + aa + '</text>';
    h += '<line class="now" x1="' + x(S.retireAge) + '" x2="' + x(S.retireAge) + '" y1="' + pt + '" y2="' + (H - pb) + '"/><text class="lbl" x="' + (x(S.retireAge) + 3) + '" y="' + (pt + 10) + '" fill="#e8892f">退休 ' + S.retireAge + '</text>';
    $('#glide').innerHTML = h;
    $('#glideLegend').innerHTML = order.slice().reverse().map(function (c) { return '<span><i style="background:' + COL[c] + '"></i>' + CLS[c].replace('（美元）', '') + '</span>'; }).join('') +
      '<span class="gnote">現金比例＝未來兩年要付的大額支出（如頭期款）＋半年生活費</span>';
    var marks = [S.age, 45, 55, S.retireAge].filter(function (a, i, arr) { return a >= S.age && a <= maxA && arr.indexOf(a) === i; }).sort(function (p, q) { return p - q; });
    $('#glideRows').innerHTML = marks.map(function (a) {
      var w = ws[a - S.age], lab = a === S.age ? '現在 ' + a : a === S.retireAge ? '退休 ' + a : a + ' 歲';
      return '<tr><td>' + lab + '</td><td class="eq">' + N('gl-e' + a, (w.twEq + w.glEq) * 100) + '%</td><td>' + pct(w.bond) + '</td><td>' + pct(w.cash) + '</td><td>' + pct(w.usd) + '</td></tr>';
    }).join('');
  }

  function renderEvidence() {
    var t = R.tgt, c = R.cur;
    $('#kT50').innerHTML = R.raT.p50 === null ? '70+' : N('kT50', R.raT.p50);
    $('#kT10').innerHTML = R.raT.p10 === null ? '70+' : N('kT10', R.raT.p10);
    $('#kC').textContent = ageTxt(R.raC.p50) + ' ／ ' + ageTxt(R.raC.p10);
    $('#kSuccLbl').textContent = '想 ' + S.retireAge + ' 歲退休，錢夠用到 ' + S.endAge + ' 歲的機率';
    $('#kSucc').innerHTML = N('kSucc', t.success * 100) + '%';
    $('#kSuccCur').textContent = '現況 ' + pct(c.success);
    $('#pathsN').textContent = f0(S.paths);
    var W = 440, H = 200, pl = 44, pr = 8, pt = 14, pb = 22;
    var maxV = Math.max.apply(null, t.p90.concat(c.p50)) * 1.05 || 1;
    var x = function (a) { return pl + (a - t.ages[0]) / (t.ages[t.ages.length - 1] - t.ages[0]) * (W - pl - pr); }, y = function (v) { return pt + (1 - v / maxV) * (H - pt - pb); };
    var step = maxV > 8000 ? 4000 : maxV > 4000 ? 2000 : maxV > 2000 ? 1000 : maxV > 800 ? 500 : 200, h = '';
    for (var v = 0; v <= maxV; v += step) h += '<line class="grid" x1="' + pl + '" x2="' + (W - pr) + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text class="ax" x="' + (pl - 4) + '" y="' + (y(v) + 3) + '" text-anchor="end">' + f0(v) + '</text>';
    for (var a = Math.ceil(t.ages[0] / 10) * 10; a <= t.ages[t.ages.length - 1]; a += 10) h += '<text class="ax" x="' + x(a) + '" y="' + (H - 6) + '" text-anchor="middle">' + a + '</text>';
    var up = t.ages.map(function (a, i) { return x(a) + ',' + y(t.p90[i]); }), dn = t.ages.map(function (a, i) { return x(a) + ',' + y(t.p10[i]); }).reverse();
    h += '<polygon class="band" points="' + up.concat(dn).join(' ') + '"/>';
    h += '<polyline class="p10" points="' + t.ages.map(function (a, i) { return x(a) + ',' + y(t.p10[i]); }).join(' ') + '"/>';
    h += '<polyline class="cur" points="' + c.ages.map(function (a, i) { return x(a) + ',' + y(c.p50[i]); }).join(' ') + '"/>';
    h += '<polyline class="p50" points="' + t.ages.map(function (a, i) { return x(a) + ',' + y(t.p50[i]); }).join(' ') + '"/>';
    h += '<line class="ret" x1="' + x(S.retireAge) + '" x2="' + x(S.retireAge) + '" y1="' + pt + '" y2="' + (H - pb) + '"/><text class="retl" x="' + (x(S.retireAge) + 3) + '" y="' + (H - pb - 4) + '">退休 ' + S.retireAge + '</text>';
    h += '<text class="lg" x="' + (W - pr) + '" y="' + (pt + 2) + '" text-anchor="end">— 照處方 P50　- - 維持現況　▒ P10–P90（萬，今天的錢）</text>';
    $('#fan').innerHTML = h;
    var d = t.depletion.length ? '錢用完的情境最早在 ' + Math.min.apply(null, t.depletion) + ' 歲' : '所有情境都沒有把錢用完';
    $('#fanNote').textContent = '種子 ' + S.seed + ' · ' + f0(S.paths) + ' 條路徑 · 計算 ' + R.ms + ' ms · ' + d + (S.zeroVol ? ' · 零波動模式' : '') + '。';
  }

  /* ---------- advisor ---------- */
  function renderShelf() {
    if ($('#s-adv').hidden) return;
    var g = E.GRADES[S.gradeIdx];
    $('#shelfRows').innerHTML = S.products.map(function (p, i) {
      var ok = suitable(p), used = ok && LIQ.indexOf(p.cls) >= 0 && pickProduct(p.cls) === p;
      return '<tr class="' + (ok ? '' : 'blocked') + '"><td><input type="checkbox" data-feat="' + i + '"' + (p.featured ? ' checked' : '') + '></td><td>' + esc(p.name) + (used ? ' <span class="feat" style="background:var(--teal2)">已放入處方</span>' : '') + '</td><td>' + CLS[p.cls] + '</td><td>RR' + p.rr + '</td>' +
        '<td class="why">' + (ok ? (p.cls === 'ins' ? '✓ 適合 · 保障型商品，另案討論（不計入投資配置）' : '✓ 適合') : '⛔ 超過客戶上限 RR' + g.rrMax + '（' + g.label + '），不放入建議') + '</td><td><button class="x" data-pdel="' + i + '">×</button></td></tr>';
    }).join('');
  }
  $('#shelfRows').addEventListener('change', function (e) { var i = e.target.dataset.feat; if (i === undefined) return; S.products[+i].featured = e.target.checked; render(); });
  $('#shelfRows').addEventListener('click', function (e) { var i = e.target.dataset.pdel; if (i === undefined) return; S.products.splice(+i, 1); render(); });
  $('#np_add').addEventListener('click', function () {
    var n = $('#np_name').value.trim(); if (!n) return;
    S.products.push({ name: n, cls: $('#np_cls').value, rr: +$('#np_rr').value, featured: true }); $('#np_name').value = ''; render();
  });
  function setAdvisor(on) { $('#advisorMode').checked = on; $('#s-adv').hidden = !on; render(); }
  $('#advisorMode').addEventListener('change', function () { setAdvisor(this.checked); });

  /* ---------- plan as data (for AI + summary) ---------- */
  function planData() {
    var g = E.GRADES[S.gradeIdx];
    return {
      客戶: { 年齡: S.age, 風險屬性: g.label, KYC上限: 'RR' + g.rrMax, 生活費萬每年: S.living, 退休後生活費: S.retireSpend, 想退休年齡: S.retireAge },
      問題: $('#problem').textContent.replace('問題在哪：', ''),
      配置調整: moveList().filter(function (m) { return m.r !== 0; }).map(function (m) {
        var p = pickProduct(m.c); return CLS[m.c] + ' ' + f0(m.fr) + '→' + f0(m.tr) + '萬（' + (m.r > 0 ? '+' : '') + f0(m.r) + '）' + (m.r > 0 && p ? '，商品：' + p.name : '');
      }),
      每月結餘萬: +f1(R.surplus),
      目標帳戶: R.goals.map(function (x) { return x.name + ' ' + x.age + '歲：' + x.bucket.label + '，先撥' + f0(x.P0) + '萬，每月' + f1(x.alloc) + '萬' + (x.funded < 0.995 ? '（需' + f1(x.monthly) + '萬，可存到' + pct(x.funded) + '）' : '，可存滿'); }),
      退休金每月萬: +f1(R.retireMonthly),
      退休金說明: R.retireMonthly >= 0.05 ? '今年起每月 ' + f1(R.retireMonthly) + ' 萬照建議比例存退休金'
        : R.after ? '近期目標存完前退休金先暫停；' + R.after.age + ' 歲起每月約 ' + f1(R.after.m) + ' 萬（今天的錢）照建議比例存退休金' : '今年結餘全數用於近期目標',
      退休年齡: { 照處方P50: ageTxt(R.raT.p50), 照處方P10: ageTxt(R.raT.p10), 現況P50: ageTxt(R.raC.p50), 現況P10: ageTxt(R.raC.p10) },
      想退休年齡成功率: { 照處方: pct(R.tgt.success), 現況: pct(R.cur.success) }
    };
  }
  function mockExplain(d) {
    var r = d.退休年齡;
    return '以你 ' + d.客戶.年齡 + ' 歲、' + d.客戶.風險屬性 + '的條件，我建議這樣安排：\n\n' +
      '1. 先處理錢放哪裡：' + d.問題 + '\n   具體做法：' + (d.配置調整.join('；') || '維持現有配置') + '。股票部分分 12 個月慢慢買進。\n\n' +
      '2. 每月薪水怎麼分：今年每月約可存 ' + d.每月結餘萬 + ' 萬。' + (d.目標帳戶.length ? '先存近期目標——' + d.目標帳戶.join('；') + '。' : '') + d.退休金說明 + '。\n\n' +
      '3. 每年生日再平衡一次，越接近退休股票比重越低。\n\n' +
      '照這樣做，一般市場下約 ' + r.照處方P50 + ' 歲可以退休（維持現況約 ' + r.現況P50 + ' 歲）；就算市場很差，' + r.照處方P10 + ' 歲也大致可行。\n\n' +
      '以上為模擬試算，非投資建議；商品請由理專確認適合度後再執行。';
  }
  var SYS = '你是銀行理財顧問的 AI 助理，用繁體中文、台灣用語、親切白話地向客戶說明「資產配置處方」：錢要怎麼移、每月薪水怎麼分、為什麼。只能使用提供的數字，不可自行編造任何數字或報酬率；不推薦提供資料以外的商品；結尾提醒這是模擬試算、非投資建議，需經理專確認適合度。200–300 字。';
  $('#aiExplain').addEventListener('click', async function () {
    var d = planData(), out = $('#aiOut'); out.removeAttribute('data-src'); out.textContent = 'AI 整理中…';
    var r = await LLM.chat({ system: SYS, prompt: '資產配置處方（JSON）：\n' + JSON.stringify(d), mock: mockExplain(d), mockKey: 'lifepath-a.explain', maxTokens: 700 });
    out.textContent = r.text; out.dataset.src = r.source === 'mock' ? '離線範本（由上方實際數字產生）' : r.source;
  });
  $('#aiAskBtn').addEventListener('click', async function () {
    var q = $('#aiAsk').value.trim(); if (!q) return;
    var d = planData(), out = $('#aiOut'); out.removeAttribute('data-src'); out.textContent = 'AI 整理中…';
    var mock = '這個問題可以直接在左邊「我的資料」調整：例如把買房的年齡往後移，處方的每月分配、目標帳戶和退休年齡都會立即重算。目前照處方，一般市場約 ' +
      d.退休年齡.照處方P50 + ' 歲、保守估計 ' + d.退休年齡.照處方P10 + ' 歲可退休。（模擬試算，非投資建議）';
    var r = await LLM.chat({ system: SYS + ' 如果問題需要重新計算，請告訴客戶要調整左邊哪個欄位，不要自己估算新數字。', prompt: '目前處方：' + JSON.stringify(d) + '\n客戶問：' + q, mock: mock, mockKey: 'lifepath-a.ask', maxTokens: 500 });
    out.textContent = r.text; out.dataset.src = r.source === 'mock' ? '離線範本' : r.source;
  });
  $('#summaryBtn').addEventListener('click', function () {
    var d = planData(), feat = S.products.filter(function (p) { return p.featured; }), o = $('#summaryOut');
    o.hidden = false;
    o.textContent = '【會談摘要】示範銀行 · ' + YEAR + '\n客戶：' + d.客戶.年齡 + ' 歲，' + d.客戶.風險屬性 + '（KYC 上限 ' + d.客戶.KYC上限 + '）' +
      '\n問題：' + d.問題 + '\n配置調整：' + d.配置調整.join('；') + '\n每月結餘 ' + d.每月結餘萬 + ' 萬：' + d.目標帳戶.join('；') + '；' + d.退休金說明 +
      '\n退休年齡：照處方 P50 ' + d.退休年齡.照處方P50 + '／P10 ' + d.退休年齡.照處方P10 + '（現況 P50 ' + d.退休年齡.現況P50 + '）' +
      '\n主推商品適合度：' + (feat.map(function (p) { return p.name + (suitable(p) ? ' ✓ 適合' : ' ⛔ 超過 RR 上限，未納入'); }).join('、') || '無') +
      '\n理專備註：' + ($('#notes').value || '（無）') + '\n試算參數：種子 ' + S.seed + '、' + S.paths + ' 路徑。模擬試算，非投資建議；客戶資料為虛構。';
  });

  /* ---------- verify ---------- */
  function renderVerify() {
    var g = R.goals[0], lines = ['每月結餘 = buildFlows(S, ' + S.retireAge + ').net[0] ÷ 12 = ' + f1(R.f.net[0]) + ' ÷ 12 = ' + f1(R.surplus) + ' 萬/月',
      '目標每月要存（[HELPER] 介面端公式，非引擎）：',
      '  n = 目標年齡 − 現在年齡；FV = A × (1+通膨)^n',
      '  r = 現金 ' + S.A.cash.mu + '%（n<3）｜債券 ' + S.A.bond.mu + '%（n<10）｜股債 60/40 = ' + f1(bucketOf(10).r * 100) + '%（其他）',
      '  P0 = 現有資產先撥（取自建議配置的現金桶扣緊急預備金／債券桶）',
      '  每月 = (FV − P0×(1+r)^n) ÷ [((1+r)^n − 1) ÷ r] ÷ 12'];
    if (g) {
      var fac = annF(g.bucket.r, g.n);
      lines.push('', '例：' + g.name + '　A=' + g.amt + '，n=' + g.n + '，FV=' + g.amt + '×' + (1 + S.A.infl / 100).toFixed(2) + '^' + g.n + '=' + g.FV.toFixed(2) +
        '，r=' + (g.bucket.r * 100).toFixed(2) + '%，P0=' + g.P0.toFixed(2),
        '  每月 = (' + g.FV.toFixed(2) + ' − ' + g.P0.toFixed(2) + '×' + Math.pow(1 + g.bucket.r, g.n).toFixed(4) + ') ÷ ' + fac.toFixed(4) + ' ÷ 12 = ' + g.monthly.toFixed(3) + ' 萬');
    }
    lines.push('', '建議配置 = targetWeights(S, ' + S.age + ', cashNeed=' + f1(R.f.cashNeed[0]) + ', W=' + f0(R.L) + ')：' + LIQ.map(function (c) { return c + ' ' + (R.tw[c] * 100).toFixed(1) + '%'; }).join('、'));
    $('#formula').textContent = lines.join('\n');
    $('#fA').textContent = LIQ.concat(['re']).map(function (c) { return CLS[c].replace('（美元）', '').replace('淨值', '') + ' ' + S.A[c].mu + '%±' + S.A[c].sd; }).join('、') + '；通膨 ' + S.A.infl + '%';
  }
  $('#selfTest').addEventListener('click', function () { var r = E.selfTest(S), o = $('#selfTestOut'); o.hidden = false; o.textContent = r.text + '\n\n' + (r.ok ? '全部通過 ✓' : '有測試失敗 ✗'); });
  $('#csvBtn').addEventListener('click', function () {
    var t = R.tgt, c = R.cur, rows = ['age,target_p10,target_p50,target_p90,current_p50'];
    t.ages.forEach(function (a, i) { rows.push([a, t.p10[i].toFixed(1), t.p50[i].toFixed(1), t.p90[i].toFixed(1), c.p50[i].toFixed(1)].join(',')); });
    var blob = new Blob([rows.join('\n')], { type: 'text/csv' }), u = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = u; a.download = 'lifepath_seed' + S.seed + '.csv'; a.click(); setTimeout(function () { URL.revokeObjectURL(u); }, 1000);
  });

  /* ---------- auto demo (~60 s) ---------- */
  var demo = { on: false, timers: [] };
  function focusSec(id) {
    document.querySelectorAll('.card.focus').forEach(function (c) { c.classList.remove('focus'); });
    var el = $(id); if (!el) return; el.classList.add('focus');
    var top = Math.max(0, el.getBoundingClientRect().top + window.scrollY - 74); window.scrollTo({ top: top, behavior: 'smooth' });
    demo.timers.push(setTimeout(function () {   // fallback if smooth scrolling was throttled
      var t2 = Math.max(0, el.getBoundingClientRect().top + window.scrollY - 74);
      if (Math.abs(window.scrollY - t2) > 40) window.scrollTo({ top: t2, behavior: 'instant' });
    }, 1200));
  }
  function cap(step, text) { $('#caption').hidden = false; $('#capStep').textContent = step; $('#capText').innerHTML = text; }
  function stopDemo() {
    demo.timers.forEach(clearTimeout); demo.timers = []; demo.on = false;
    $('#caption').hidden = true; $('#demoBtn').textContent = '▶ 自動示範';
    document.querySelectorAll('.card.focus').forEach(function (c) { c.classList.remove('focus'); });
    if (demo.restore) { demo.restore(); demo.restore = null; }
  }
  function startDemo() {
    if (demo.on) { stopDemo(); return; }
    demo.on = true; $('#demoBtn').textContent = '■ 停止示範';
    var house = S.events.filter(function (e) { return /房.*頭期|頭期/.test(e.name); })[0], hFrom = house && house.from, wasAdv = $('#advisorMode').checked;
    demo.restore = function () { if (house) { house.from = house.to = hFrom; drawEvents(); } setAdvisor(wasAdv); schedule(); };
    var d = planData(), mv = d.配置調整, steps = [
      [0, '#s-hero', '開場', 'LifePath 直接開出一張<b>資產配置處方</b>：錢要從哪裡移到哪裡、每月薪水怎麼分、每一步為什麼。'],
      [6, '#s1', '① 現況', '先看清楚家當。' + $('#problem').textContent.replace('問題在哪：', '').slice(0, 60) + '…'],
      [13, '#s2', '② 怎麼配', '具體到金額與商品：' + (mv.slice(0, 2).join('；') || '維持現有配置') + '。每一筆都附「為什麼」，商品已依 KYC 篩選。'],
      [22, '#s3', '③ 每月分配', '今年每月可存 <b>' + d.每月結餘萬 + ' 萬</b>：先存結婚、買房等近期目標，剩下照建議比例存退休金；存不夠會直接告訴你怎麼調。'],
      [30, '#s4', '④ 專款專用', '每個人生目標一個帳戶：放在哪個桶、現有資產先撥多少、每月存多少、哪一年存滿。'],
      [37, '#s5', '⑤ 隨年齡調整', '越接近退休股票越少；每年生日再平衡一次就好，不用天天看盤。'],
      [43, '#s6', '⑥ 證據', '照處方做，一般市場 <b>' + d.退休年齡.照處方P50 + ' 歲</b>可退休（現況 ' + d.退休年齡.現況P50 + ' 歲）；市場很差也約 ' + d.退休年齡.照處方P10 + ' 歲。模擬只是證據，不是主角。'],
      [50, '#s3', '即時重算', house ? '客戶說：「買房想晚兩年。」把頭期款從 ' + hFrom + ' 歲改成 ' + (hFrom + 2) + ' 歲——處方立刻重算，數字以橘色標出。' : '改任何一個輸入，處方立刻重算。'],
      [57, '#s-adv', '理專模式', '理專模式：主推商品優先放入處方，超過客戶 RR 上限的商品自動排除並寫明原因，一鍵產生會談摘要。'],
      [63, '#s-verify', '可驗算', '所有數字可重現：固定種子、零波動檢查、引擎自我測試與每月存款公式都攤開給你看。'],
      [69, null, '', '']
    ];
    steps.forEach(function (s, i) {
      demo.timers.push(setTimeout(function () {
        if (i === steps.length - 1) { stopDemo(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
        if (s[1] === '#s-adv') setAdvisor(true);
        if (s[2] === '即時重算' && house) { demo.timers.push(setTimeout(function () { house.from = house.to = hFrom + 2; drawEvents(); run(); }, 1500)); }
        if (s[2] === '可驗算') { $('#selfTest').click(); }
        focusSec(s[1]); cap(s[2], s[3]);
      }, s[0] * 1000));
    });
  }
  $('#demoBtn').addEventListener('click', startDemo);
  $('#capStop').addEventListener('click', stopDemo);

  drawKyc(); drawSalary(); drawEvents(); syncRanges(); run();
  window.__lifepathA = { S: S, R: function () { return R; }, goalPlan: goalPlan, annF: annF, bucketOf: bucketOf };
})();
