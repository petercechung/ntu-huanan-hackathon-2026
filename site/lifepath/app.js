/* LifePath UI. State -> engine -> render. All demo data is fictional. */
(function () {
  'use strict';
  var E = window.LifeEngine;
  var $ = function (s) { return document.querySelector(s); };
  var fmt = function (v) { return Math.round(v).toLocaleString('zh-TW'); };
  var CLS_LABEL = { cash: '台幣現金／定存', bond: '債券', twEq: '台股', glEq: '全球股票', usd: '外幣（美元）', re: '房地產', ins: '年金險' };

  var CURVES = {
    steady: [[25, 100], [30, 130], [35, 160], [40, 185], [45, 205], [50, 215], [55, 220], [60, 220], [65, 220]],
    fast: [[25, 110], [30, 170], [35, 230], [40, 260], [45, 270], [50, 270], [55, 260], [60, 240], [65, 220]],
    flat: [[25, 100], [30, 112], [35, 124], [40, 136], [45, 146], [50, 154], [55, 160], [60, 162], [65, 162]],
    startup: [[25, 80], [30, 90], [35, 260], [40, 290], [45, 160], [50, 220], [55, 220], [60, 180], [65, 150]]
  };
  var EVENT_PRESETS = {
    car: { name: '換車', amt: 120, from: 40, to: 40, kind: 'out' },
    kid: { name: '小孩教育費', amt: 25, from: 36, to: 57, kind: 'out' },
    parents: { name: '孝親費', amt: 12, from: 32, to: 60, kind: 'out' },
    trip: { name: '每年旅遊', amt: 10, from: 32, to: 75, kind: 'out' },
    inherit: { name: '繼承收入', amt: 500, from: 60, to: 60, kind: 'in' },
    custom: { name: '自訂事件', amt: 50, from: 45, to: 45, kind: 'out' }
  };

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
  var last = {};

  /* ---------- inputs ---------- */
  function bindRange(id) {
    var el = $('#' + id), out = document.querySelector('output[data-for="' + id + '"]');
    el.value = S[id]; out.textContent = S[id];
    el.addEventListener('input', function () { S[id] = +el.value; out.textContent = el.value; schedule(); });
  }
  ['age', 'living', 'retireSpend', 'pension', 'retireAge'].forEach(bindRange);

  Object.keys(S.assets).forEach(function (k) {
    var el = $('#a_' + k); if (!el) return;
    el.value = S.assets[k];
    el.addEventListener('input', function () { S.assets[k] = +el.value || 0; schedule(); });
  });

  ['q1', 'q2', 'q3'].forEach(function (id, i) {
    var el = $('#' + id); el.value = S.q[i];
    el.addEventListener('change', function () { S.q[i] = +el.value; schedule(); });
  });

  $('#seed').value = S.seed; $('#seed').addEventListener('change', function () { S.seed = +this.value || 1; schedule(); });
  $('#paths').addEventListener('change', function () { S.paths = +this.value; schedule(); });
  $('#zeroVol').addEventListener('change', function () { S.zeroVol = this.checked; schedule(); });
  $('#infl').value = S.A.infl; $('#infl').addEventListener('input', function () { S.A.infl = +this.value || 0; schedule(); });
  $('#assumpRows').innerHTML = E.CLASSES.map(function (c) {
    return '<tr><td>' + CLS_LABEL[c] + '</td><td><input type="number" step="0.1" data-a="' + c + '" data-k="mu" value="' + S.A[c].mu + '"></td>' +
      '<td><input type="number" step="0.5" data-a="' + c + '" data-k="sd" value="' + S.A[c].sd + '"></td></tr>';
  }).join('');
  $('#assumpRows').addEventListener('input', function (e) {
    var t = e.target; if (!t.dataset.a) return; S.A[t.dataset.a][t.dataset.k] = +t.value || 0; schedule();
  });

  /* ---------- salary curve (drag) ---------- */
  var SW = 360, SH = 170, PADL = 34, PADB = 22, YMAX = 300;
  function sx(age) { return PADL + (age - 25) / 40 * (SW - PADL - 10); }
  function sy(v) { return 10 + (1 - v / YMAX) * (SH - PADB - 10); }
  function drawSalary() {
    var svg = $('#salarySvg'), pts = S.salaryPts, h = '';
    [0, 100, 200, 300].forEach(function (v) {
      h += '<line x1="' + PADL + '" x2="' + (SW - 10) + '" y1="' + sy(v) + '" y2="' + sy(v) + '" class="grid"/>' +
        '<text x="' + (PADL - 4) + '" y="' + (sy(v) + 3) + '" class="ax" text-anchor="end">' + v + '</text>';
    });
    pts.forEach(function (p) { h += '<text x="' + sx(p[0]) + '" y="' + (SH - 6) + '" class="ax" text-anchor="middle">' + p[0] + '</text>'; });
    h += '<line x1="' + sx(S.age) + '" x2="' + sx(S.age) + '" y1="8" y2="' + (SH - PADB) + '" class="now"/>';
    h += '<polyline class="sal" points="' + pts.map(function (p) { return sx(p[0]) + ',' + sy(p[1]); }).join(' ') + '"/>';
    pts.forEach(function (p, i) {
      h += '<circle class="knob" data-i="' + i + '" cx="' + sx(p[0]) + '" cy="' + sy(p[1]) + '" r="7"><title>' + p[0] + ' 歲：' + Math.round(p[1]) + ' 萬/年</title></circle>';
    });
    h += '<text x="' + (SW - 12) + '" y="18" class="ax" text-anchor="end">家庭年收入（萬）</text>';
    svg.innerHTML = h;
  }
  (function () {
    var svg = $('#salarySvg'), drag = -1;
    function toV(ev) {
      var r = svg.getBoundingClientRect(), y = (ev.clientY - r.top) / r.height * SH;
      return Math.max(0, Math.min(YMAX, (1 - (y - 10) / (SH - PADB - 10)) * YMAX));
    }
    svg.addEventListener('pointerdown', function (ev) {
      if (ev.target.classList.contains('knob')) { drag = +ev.target.dataset.i; svg.setPointerCapture(ev.pointerId); }
    });
    svg.addEventListener('pointermove', function (ev) {
      if (drag < 0) return; S.salaryPts[drag][1] = Math.round(toV(ev)); drawSalary(); schedule();
    });
    svg.addEventListener('pointerup', function () { drag = -1; });
  })();
  document.querySelectorAll('[data-curve]').forEach(function (b) {
    b.addEventListener('click', function () { S.salaryPts = CURVES[b.dataset.curve].map(function (p) { return p.slice(); }); drawSalary(); schedule(); });
  });

  /* ---------- events ---------- */
  function drawEvents() {
    $('#eventRows').innerHTML = S.events.map(function (e, i) {
      return '<tr class="' + (e.kind === 'in' ? 'in' : '') + '">' +
        '<td><input data-i="' + i + '" data-k="name" value="' + e.name.replace(/"/g, '&quot;') + '"></td>' +
        '<td><input type="number" data-i="' + i + '" data-k="amt" value="' + e.amt + '"></td>' +
        '<td><input type="number" data-i="' + i + '" data-k="from" value="' + e.from + '"></td>' +
        '<td><input type="number" data-i="' + i + '" data-k="to" value="' + e.to + '"></td>' +
        '<td><button class="x" data-del="' + i + '" title="刪除">×</button></td></tr>';
    }).join('');
  }
  $('#eventRows').addEventListener('input', function (ev) {
    var t = ev.target; if (t.dataset.i === undefined) return;
    var e = S.events[+t.dataset.i]; e[t.dataset.k] = t.dataset.k === 'name' ? t.value : (+t.value || 0); schedule();
  });
  $('#eventRows').addEventListener('click', function (ev) {
    if (ev.target.dataset.del === undefined) return; S.events.splice(+ev.target.dataset.del, 1); drawEvents(); schedule();
  });
  $('#eventPresets').addEventListener('click', function (ev) {
    var k = ev.target.dataset.ev; if (!k) return;
    S.events.push(Object.assign({}, EVENT_PRESETS[k])); drawEvents(); schedule();
  });

  /* ---------- compute ---------- */
  var timer = null;
  function schedule() { clearTimeout(timer); timer = setTimeout(run, 120); }

  function gradeFromQ() { var s = S.q[0] + S.q[1] + S.q[2]; return s <= 1 ? 0 : s <= 4 ? 1 : 2; }
  function suitable(p) { return p.rr <= E.GRADES[S.gradeIdx].rrMax; }

  function run() {
    S.gradeIdx = gradeFromQ();
    var g = E.GRADES[S.gradeIdx];
    $('#gradeLabel').textContent = g.label; $('#rrMax').textContent = 'RR' + g.rrMax;
    var t0 = performance.now();
    var tgt = E.simulate(S, S.retireAge, 'target', true);
    var cur = E.simulate(S, S.retireAge, 'current', true);
    var raT = E.retireAges(S, 'target'), raC = E.retireAges(S, 'current');
    last = { tgt: tgt, cur: cur, raT: raT, raC: raC, ms: Math.round(performance.now() - t0) };
    render();
  }

  function ageTxt(a) { return a === null ? '70+' : String(a); }

  function render() {
    var L = last;
    $('#kP50').textContent = ageTxt(L.raT.p50); $('#kP10').textContent = ageTxt(L.raT.p10);
    $('#kCurP50').textContent = ageTxt(L.raC.p50); $('#kCurP10').textContent = ageTxt(L.raC.p10);
    $('#kRetireAgeLbl').textContent = S.retireAge;
    $('#kSuccCur').textContent = Math.round(L.cur.success * 100) + '%';
    $('#kSucc').textContent = Math.round(L.tgt.success * 100) + '%';
    $('#kSucc').className = L.tgt.success >= 0.8 ? 'good' : L.tgt.success >= 0.5 ? 'warn' : 'bad';
    drawFan();
    drawAlloc();
    drawBuckets();
    drawShelf();
    annuityWhatIf();
    var d = L.tgt.depletion.length ? '；錢用完的路徑最早在 ' + Math.min.apply(null, L.tgt.depletion) + ' 歲' : '；1,000 條路徑都沒有把錢用完';
    $('#fanNote').textContent = S.paths + ' 條模擬路徑，種子 ' + S.seed + '，計算 ' + L.ms + ' ms' + d + '。房地產在現金不足時會被變現。';
  }

  function drawFan() {
    var t = last.tgt, c = last.cur, W = 680, H = 280, pl = 56, pr = 14, pt = 12, pb = 28;
    var maxV = Math.max.apply(null, t.p90.concat(c.p50)) * 1.05 || 1;
    var x = function (age) { return pl + (age - t.ages[0]) / (t.ages[t.ages.length - 1] - t.ages[0]) * (W - pl - pr); };
    var y = function (v) { return pt + (1 - v / maxV) * (H - pt - pb); };
    var h = '', step = maxV > 4000 ? 2000 : maxV > 2000 ? 1000 : maxV > 800 ? 500 : 200;
    for (var v = 0; v <= maxV; v += step) {
      h += '<line class="grid" x1="' + pl + '" x2="' + (W - pr) + '" y1="' + y(v) + '" y2="' + y(v) + '"/><text class="ax" x="' + (pl - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + fmt(v) + '</text>';
    }
    for (var a = Math.ceil(t.ages[0] / 10) * 10; a <= t.ages[t.ages.length - 1]; a += 10) {
      h += '<text class="ax" x="' + x(a) + '" y="' + (H - 8) + '" text-anchor="middle">' + a + ' 歲</text>';
    }
    var up = t.ages.map(function (a, i) { return x(a) + ',' + y(t.p90[i]); });
    var dn = t.ages.map(function (a, i) { return x(a) + ',' + y(t.p10[i]); }).reverse();
    h += '<polygon class="band" points="' + up.concat(dn).join(' ') + '"/>';
    h += '<polyline class="p10" points="' + t.ages.map(function (a, i) { return x(a) + ',' + y(t.p10[i]); }).join(' ') + '"/>';
    h += '<polyline class="cur" points="' + c.ages.map(function (a, i) { return x(a) + ',' + y(c.p50[i]); }).join(' ') + '"/>';
    h += '<polyline class="p50" points="' + t.ages.map(function (a, i) { return x(a) + ',' + y(t.p50[i]); }).join(' ') + '"/>';
    h += '<line class="ret" x1="' + x(S.retireAge) + '" x2="' + x(S.retireAge) + '" y1="' + pt + '" y2="' + (H - pb) + '"/><text class="retl" x="' + (x(S.retireAge) + 4) + '" y="' + (pt + 12) + '">退休 ' + S.retireAge + '</text>';
    var i65 = t.ages.indexOf(Math.min(95, Math.max(S.retireAge, t.ages[0])));
    if (i65 >= 0) h += '<text class="lbl" x="' + (x(t.ages[i65]) + 4) + '" y="' + (y(t.p50[i65]) - 6) + '">P50 ' + fmt(t.p50[i65]) + ' 萬</text>';
    h += '<text class="ax" x="' + pl + '" y="' + (pt - 2) + '">萬元</text>';
    $('#fan').innerHTML = h;
  }

  function pickProduct(cls) {
    var ok = S.products.filter(function (p) { return p.cls === cls && suitable(p); });
    var feat = ok.filter(function (p) { return p.featured; });
    return (feat[0] || ok[0] || null);
  }

  function drawAlloc() {
    var f = E.buildFlows(S, S.retireAge), L = E.liquid0(S);
    var tw = E.targetWeights(S, S.age, f.cashNeed[0], L), cw = E.currentWeights(S);
    $('#allocAge').textContent = '（' + S.age + ' 歲、' + E.GRADES[S.gradeIdx].label + '、可調整金融資產 ' + fmt(L) + ' 萬）';
    $('#allocRows').innerHTML = ['cash', 'bond', 'twEq', 'glEq', 'usd'].map(function (c) {
      var p = pickProduct(c), diff = (tw[c] - cw[c]) * L;
      return '<tr><td>' + CLS_LABEL[c] + '</td><td>' + Math.round(cw[c] * 100) + '%</td><td><b>' + Math.round(tw[c] * 100) + '%</b> <small class="' + (diff >= 0 ? 'up' : 'dn') + '">' + (diff >= 0 ? '+' : '') + fmt(diff) + ' 萬</small></td>' +
        '<td>' + (p ? p.name + (p.featured ? ' <span class="feat">主推</span>' : '') + ' <small>RR' + p.rr + '</small>' : '—') + '</td></tr>';
    }).join('');
  }

  function drawBuckets() {
    // What savings must cover: yearly shortfall (spending + events - income), in today's money, by horizon.
    var f = E.buildFlows(S, S.retireAge);
    var b = [{ k: '0–3 年', cls: 'cash', amt: S.living * 0.5, why: ['緊急預備金（半年生活費）'] },
      { k: '3–10 年', cls: 'bond', amt: 0, why: [] }, { k: '10 年以上', cls: 'glEq', amt: 0, why: [] }];
    for (var t = 0; t < f.T; t++) {
      var age = S.age + t, idx = t < 3 ? 0 : t < 10 ? 1 : 2, gap = Math.max(0, -f.net[t]) / f.I[t];
      if (gap <= 0) continue;
      b[idx].amt += gap;
      S.events.forEach(function (e) {
        if (e.kind !== 'in' && age >= e.from && age <= e.to && b[idx].why.indexOf(e.name) < 0) b[idx].why.push(e.name);
      });
      if (age >= S.retireAge && b[idx].why.indexOf('退休生活費') < 0) b[idx].why.push('退休生活費');
    }
    $('#bucketRows').innerHTML = b.map(function (x) {
      var p = pickProduct(x.cls);
      return '<tr><td><b>' + x.k + '</b><br><small>' + (p ? p.name : CLS_LABEL[x.cls]) + '</small></td><td>' + fmt(x.amt) + ' 萬</td><td>' + (x.why.join('、') || '收入足夠支應') + '</td></tr>';
    }).join('');
  }

  function drawShelf() {
    if ($('#advisorPanel').hidden) return;
    var g = E.GRADES[S.gradeIdx];
    $('#shelfRows').innerHTML = S.products.map(function (p, i) {
      var ok = suitable(p);
      return '<tr class="' + (ok ? '' : 'blocked') + '"><td><input type="checkbox" data-feat="' + i + '"' + (p.featured ? ' checked' : '') + '></td>' +
        '<td>' + p.name + '</td><td>' + CLS_LABEL[p.cls] + '</td><td>RR' + p.rr + '</td>' +
        '<td>' + (ok ? '✓ 適合' : '⛔ 超過客戶上限 RR' + g.rrMax + '，不會放進建議') + '</td>' +
        '<td><button class="x" data-pdel="' + i + '">×</button></td></tr>';
    }).join('');
  }
  $('#shelfRows').addEventListener('change', function (e) {
    var i = e.target.dataset.feat; if (i === undefined) return; S.products[+i].featured = e.target.checked; render();
  });
  $('#shelfRows').addEventListener('click', function (e) {
    var i = e.target.dataset.pdel; if (i === undefined) return; S.products.splice(+i, 1); render();
  });
  $('#np_add').addEventListener('click', function () {
    var n = $('#np_name').value.trim(); if (!n) return;
    S.products.push({ name: n, cls: $('#np_cls').value, rr: +$('#np_rr').value, featured: true });
    $('#np_name').value = ''; render();
  });
  $('#advisorMode').addEventListener('change', function () { $('#advisorPanel').hidden = !this.checked; render(); });

  /* ---------- insurance what-if ---------- */
  function annuityWhatIf() {
    if ($('#advisorPanel').hidden) return;
    var X = +$('#annX').value; $('#annXo').textContent = X;
    var ins = S.products.filter(function (p) { return p.cls === 'ins'; })[0];
    if (!ins || !suitable(ins)) { $('#annResult').textContent = '商品架上沒有適合此客戶的年金險。'; return; }
    var L = E.liquid0(S), use = Math.min(X, L);
    var P = JSON.parse(JSON.stringify(S));
    var scale = L > 0 ? (L - use) / L : 0;
    ['cash', 'bond', 'twEq', 'glEq', 'usd'].forEach(function (c) { P.assets[c] = S.assets[c] * scale; });
    var yrs = Math.max(0, 65 - S.age);
    P.assets.annuity = S.assets.annuity + use * Math.pow(1.0225, yrs) * 0.055;
    P.assets.annuityAge = 65;
    var ra = E.retireAges(P, 'target');
    $('#annResult').innerHTML = '把 ' + fmt(use) + ' 萬放進「' + ins.name + '」（示範假設：累積到 65 歲後每年領 5.5%，終身）→ 65 歲起每年多領 <b>' +
      fmt(P.assets.annuity - S.assets.annuity) + ' 萬</b>。退休年齡：P50 ' + ageTxt(last.raT.p50) + ' → <b>' + ageTxt(ra.p50) + '</b> 歲，P10（市場很差）' +
      ageTxt(last.raT.p10) + ' → <b>' + ageTxt(ra.p10) + '</b> 歲。';
  }
  $('#annX').addEventListener('input', annuityWhatIf);

  /* ---------- AI ---------- */
  function summaryData() {
    var L = last, g = E.GRADES[S.gradeIdx], f = E.buildFlows(S, S.retireAge);
    var tw = E.targetWeights(S, S.age, f.cashNeed[0], E.liquid0(S)), cw = E.currentWeights(S);
    return {
      客戶: { 年齡: S.age, 風險屬性: g.label, 生活費萬每年: S.living, 退休後生活費: S.retireSpend, 想退休年齡: S.retireAge },
      事件: S.events.map(function (e) { return e.name + ' ' + e.amt + '萬 ' + e.from + (e.to !== e.from ? '–' + e.to : '') + '歲' + (e.kind === 'in' ? '（收入）' : ''); }),
      退休年齡: { 建議配置P50: ageTxt(L.raT.p50), 建議配置P10: ageTxt(L.raT.p10), 現況P50: ageTxt(L.raC.p50), 現況P10: ageTxt(L.raC.p10) },
      想退休年齡成功率: { 現況: Math.round(L.cur.success * 100) + '%', 建議: Math.round(L.tgt.success * 100) + '%' },
      配置: ['cash', 'bond', 'twEq', 'glEq', 'usd'].map(function (c) { return CLS_LABEL[c] + ' ' + Math.round(cw[c] * 100) + '%→' + Math.round(tw[c] * 100) + '%'; })
    };
  }
  function templateExplain(d) {
    var r = d.退休年齡, gap = (parseInt(r.現況P50, 10) || 71) - (parseInt(r.建議配置P50, 10) || 71);
    return '以你 ' + d.客戶.年齡 + ' 歲、' + d.客戶.風險屬性 + '的條件：\n\n' +
      '• 照現在的配置，一般市場下大約 ' + r.現況P50 + ' 歲可以退休；調整成建議配置後提早到 ' + r.建議配置P50 + ' 歲' + (gap > 0 ? '（早 ' + gap + ' 年）' : '') + '。\n' +
      '• 如果市場表現落在十次裡最差的那一次（P10），建議配置下是 ' + r.建議配置P10 + ' 歲。這是比較保守、可以拿來做計畫的數字。\n' +
      '• 想在 ' + d.客戶.想退休年齡 + ' 歲退休：錢夠用到 95 歲的機率從 ' + d.想退休年齡成功率.現況 + ' 提高到 ' + d.想退休年齡成功率.建議 + '。\n' +
      '• 主要差別：' + d.配置.join('、') + '。3 年內要用的錢（' + d.事件.slice(0, 2).join('、') + '）先放在定存或貨幣基金，不受股市影響；10 年以上才會用到的錢放股票，讓時間幫你賺複利。\n\n' +
      '以上是模擬試算，不是投資建議；請和理專確認商品適合度後再調整。';
  }
  var SYS = '你是銀行理財顧問的 AI 助理，用繁體中文、台灣用語、親切白話地向客戶說明退休規劃試算。只能使用提供的數字，不可自行編造任何數字或報酬率；不推薦提供資料以外的商品；結尾提醒這是模擬試算、非投資建議，需經理專確認適合度。150–250 字。';
  $('#aiExplain').addEventListener('click', async function () {
    var d = summaryData(), out = $('#aiOut');
    out.textContent = 'AI 思考中…';
    var r = await LLM.chat({ system: SYS, prompt: '試算結果（JSON）：\n' + JSON.stringify(d), mock: templateExplain(d), mockKey: 'lifepath.explain', maxTokens: 600 });
    out.textContent = r.text;
    out.dataset.src = r.source;
  });
  $('#aiAskBtn').addEventListener('click', async function () {
    var q = $('#aiAsk').value.trim(); if (!q) return;
    var d = summaryData(), out = $('#aiOut');
    out.textContent = 'AI 思考中…';
    var mock = '這個問題可以直接在左邊調整看看：例如把「買房頭期款」的年齡往後移 3 年，或把退休後生活費拉低，右邊的退休年齡會立即重算。目前建議配置下一般市場約 ' +
      d.退休年齡.建議配置P50 + ' 歲、保守估計 ' + d.退休年齡.建議配置P10 + ' 歲可退休。（模擬試算，非投資建議）';
    var r = await LLM.chat({ system: SYS + ' 如果問題需要重新計算，請告訴客戶要調整左邊哪個欄位，不要自己估算新數字。', prompt: '目前試算：' + JSON.stringify(d) + '\n客戶問：' + q, mock: mock, mockKey: 'lifepath.ask', maxTokens: 500 });
    out.textContent = r.text;
  });
  $('#summaryBtn').addEventListener('click', function () {
    var d = summaryData(), o = $('#summaryOut');
    var feat = S.products.filter(function (p) { return p.featured; });
    o.hidden = false;
    o.textContent = '【會談摘要】' + '\n客戶：' + d.客戶.年齡 + ' 歲，' + d.客戶.風險屬性 + '（KYC 上限 RR' + E.GRADES[S.gradeIdx].rrMax + '）' +
      '\n未來事件：' + d.事件.join('；') +
      '\n退休年齡（建議配置）：P50 ' + d.退休年齡.建議配置P50 + ' 歲／P10 ' + d.退休年齡.建議配置P10 + ' 歲（現況 P50 ' + d.退休年齡.現況P50 + '）' +
      '\n配置調整：' + d.配置.join('、') +
      '\n主推商品適合度：' + (feat.map(function (p) { return p.name + (suitable(p) ? ' ✓' : ' ⛔ 不適合，未納入'); }).join('、') || '無') +
      '\n理專備註：' + ($('#notes').value || '（無）') +
      '\n試算參數：種子 ' + S.seed + '、' + S.paths + ' 路徑；模擬試算，非投資建議。';
  });

  /* ---------- verify ---------- */
  $('#selfTest').addEventListener('click', function () {
    var r = E.selfTest(S); $('#selfTestOut').textContent = r.text + '\n\n' + (r.ok ? '全部通過 ✓' : '有測試失敗 ✗');
  });
  $('#csvBtn').addEventListener('click', function () {
    var t = last.tgt, c = last.cur, rows = ['age,target_p10,target_p50,target_p90,current_p50'];
    t.ages.forEach(function (a, i) { rows.push([a, t.p10[i].toFixed(1), t.p50[i].toFixed(1), t.p90[i].toFixed(1), c.p50[i].toFixed(1)].join(',')); });
    var blob = new Blob([rows.join('\n')], { type: 'text/csv' }), u = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = u; a.download = 'lifepath_seed' + S.seed + '.csv'; a.click(); setTimeout(function () { URL.revokeObjectURL(u); }, 1000);
  });

  drawSalary(); drawEvents(); run();
  window.__lifepath = { S: S, last: function () { return last; } };
})();
