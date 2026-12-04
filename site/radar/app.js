/* 週轉雷達 2.0 UI. All numbers come from engine.js; the AI text is generated from those numbers only. */
(function () {
  'use strict';
  var E = window.RadarEngine, TW = window.TWSE_REVENUE, D = window.RadarDefaults;
  var $ = function (s) { return document.querySelector(s); }, $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var ROWS = TW.rows, byCode = {}; ROWS.forEach(function (r) { byCode[r.code] = r; });
  var MONTHS = ['12月', '1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月'];
  var PRESETS = { flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], grow: D.growth.slice(), dip: [0, -5, -10, -12, -10, -6, -2, 2, 5, 7, 8, 8], down: [0, -3, -6, -9, -12, -14, -16, -18, -19, -20, -20, -20] };
  var SHELF = [
    { star: true, name: '示範企業活儲', cat: '活存', rr: 1, rate: 0.6 },
    { star: true, name: '示範台幣貨幣市場基金', cat: '貨幣基金', rr: 1, rate: 1.4 },
    { star: false, name: '1–3 個月機動定存（可提前解約）', cat: '短期定存', rr: 1, rate: 1.5 },
    { star: true, name: '6–12 個月台幣定存', cat: '定存', rr: 1, rate: 1.7 },
    { star: false, name: '美元定存（支應進口料）', cat: '美元定存', rr: 2, rate: 3.8 },
    { star: true, name: '投資等級債券基金', cat: '債券基金', rr: 2, rate: 3.5 },
    { star: false, name: '高收益債券基金', cat: '債券基金', rr: 3, rate: 6.0 },
    { star: true, name: '台股主題 ETF', cat: '股票型', rr: 5, rate: 0 }
  ];
  var S = JSON.parse(JSON.stringify(D));
  S.answers = [1, 1, 1]; S.shelf = JSON.parse(JSON.stringify(SHELF)); S.seed = E.DEFAULT_PARAMS.seed; S.zeroVol = false;
  S.params = {}; Object.keys(E.DEFAULT_PARAMS).forEach(function (k) { if (k !== 'N' && k !== 'seed' && k !== 'zeroVol') S.params[k] = E.DEFAULT_PARAMS[k]; });
  var OUT = null;

  /* ---------------- helpers ---------------- */
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function fmt(n) { return Math.round(n).toLocaleString('zh-TW'); }
  function nt(n) { return 'NT$' + Math.round(n).toLocaleString('zh-TW'); }
  function pct(p) { return Math.round(p * 100) + '%'; }
  function badge(y) { var c = y < -20 ? 'r' : y < 0 ? 'y' : 'g', e = '<i class="dot"></i>'; return '<span class="badge ' + c + '">' + e + '年增 ' + (y > 0 ? '+' : '') + y.toFixed(1) + '%</span>'; }
  function riskIdx() { var s = S.answers[0] + S.answers[1] + S.answers[2]; return s <= 1 ? 0 : s <= 4 ? 1 : 2; }
  function countUp(el, to, suffix) {
    var from = +el.dataset.v || 0; el.dataset.v = to; var t0 = performance.now();
    function step(t) { var k = Math.min(1, (t - t0) / 600), v = from + (to - from) * (1 - Math.pow(1 - k, 3)); el.innerHTML = fmt(v) + (suffix || ''); if (k < 1) requestAnimationFrame(step); }
    requestAnimationFrame(step);
  }
  function input() {
    var p = Object.assign({}, S.params, { seed: +S.seed || 1, zeroVol: S.zeroVol, N: 1000 });
    return {
      company: S.company, usdPayable: +S.usdPayable || 0, risk: riskIdx(), growth: S.growth, events: S.events, params: p,
      buyers: S.buyers.map(function (b) { var r = byCode[b.code]; return { code: b.code, name: r.name, yoy: r.yoy, mom: r.mom, sales: +b.sales || 0, terms: +b.terms, ccy: b.ccy }; })
    };
  }
  var timer = null;
  function schedule() { clearTimeout(timer); timer = setTimeout(compute, 220); }

  /* ---------------- inputs: company ---------------- */
  $('#personaName').textContent = S.persona;
  $$('[data-co]').forEach(function (el) {
    el.value = S.company[el.dataset.co];
    el.addEventListener('input', function () { S.company[el.dataset.co] = +el.value || 0; collateral(); schedule(); });
  });
  $('#usdPayable').value = S.usdPayable;
  $('#usdPayable').addEventListener('input', function () { S.usdPayable = +this.value || 0; schedule(); });
  function collateral() { var c = S.company; $('#collateral').textContent = fmt(c.propValue * 0.7 - c.mortgage) + ' 萬（估值 7 成 − 房貸）'; }
  collateral();

  /* ---------------- buyers ---------------- */
  function drawBuyers() {
    $('#buyerList').innerHTML = S.buyers.map(function (b, i) {
      var r = byCode[b.code];
      return '<div class="buyer"><div class="bh"><b>' + esc(r.name) + '</b><small>' + r.code + ' · ' + esc(r.ind) + '</small>' + badge(r.yoy) +
        '<button class="x" data-delb="' + i + '" title="移除">×</button></div>' +
        '<div class="src" style="margin:3px 0 0">10 月營收 ' + fmt(r.rev) + ' 百萬 · 去年同月 ' + fmt(r.lastYear) + ' · 月增 ' + (r.mom > 0 ? '+' : '') + r.mom.toFixed(1) + '% · 累計年增 ' + (r.cumYoy > 0 ? '+' : '') + (+r.cumYoy).toFixed(1) + '%</div>' +
        '<div class="bf"><label>每月賣給它（萬）<input type="number" data-b="' + i + '" data-k="sales" value="' + b.sales + '"></label>' +
        '<label>票期<select data-b="' + i + '" data-k="terms">' + [60, 90, 120].map(function (t) { return '<option value="' + t + '"' + (+b.terms === t ? ' selected' : '') + '>月結 ' + t + ' 天</option>'; }).join('') + '</select></label>' +
        '<label>幣別<select data-b="' + i + '" data-k="ccy"><option' + (b.ccy === 'TWD' ? ' selected' : '') + '>TWD</option><option' + (b.ccy === 'USD' ? ' selected' : '') + '>USD</option></select></label></div></div>';
    }).join('');
  }
  $('#buyerList').addEventListener('input', function (ev) { var t = ev.target; if (t.dataset.b == null) return; S.buyers[+t.dataset.b][t.dataset.k] = t.dataset.k === 'ccy' ? t.value : +t.value; schedule(); });
  $('#buyerList').addEventListener('click', function (ev) { var d = ev.target.dataset.delb; if (d == null) return; if (S.buyers.length <= 1) return; S.buyers.splice(+d, 1); drawBuyers(); schedule(); });
  var sInput = $('#buyerSearch'), sList = $('#searchList');
  sInput.addEventListener('input', function () {
    var q = sInput.value.trim(); if (!q) { sList.classList.remove('on'); return; }
    var hits = ROWS.filter(function (r) { return r.name.indexOf(q) >= 0 || r.code.indexOf(q) === 0 || r.ind.indexOf(q) >= 0; }).slice(0, 12);
    sList.innerHTML = hits.length ? hits.map(function (r) { return '<div data-code="' + r.code + '"><b>' + esc(r.name) + '</b><small>' + r.code + ' · ' + esc(r.ind) + '</small>' + badge(r.yoy) + '</div>'; }).join('') : '<div><small>找不到，試試代號</small></div>';
    sList.classList.add('on');
  });
  sList.addEventListener('click', function (ev) {
    var el = ev.target.closest('[data-code]'); if (!el) return; addBuyer(el.dataset.code);
  });
  document.addEventListener('click', function (ev) { if (!ev.target.closest('.search')) sList.classList.remove('on'); });
  function addBuyer(code) {
    if (S.buyers.some(function (b) { return b.code === code; })) return;
    if (S.buyers.length >= 4) S.buyers.pop();
    S.buyers.push({ code: code, sales: 200, terms: 90, ccy: 'TWD' });
    sInput.value = ''; sList.classList.remove('on'); drawBuyers(); schedule();
  }

  /* ---------------- growth curve (drag) ---------------- */
  var GW = 340, GH = 150, GL = 30, GB = 20, YMIN = -30, YMAX = 40;
  function gx(i) { return GL + i * (GW - GL - 10) / 11; }
  function gy(v) { return 8 + (YMAX - v) / (YMAX - YMIN) * (GH - GB - 8); }
  function drawGrowth() {
    var h = '<defs><linearGradient id="gg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#14b8a6" stop-opacity=".35"/><stop offset="1" stop-color="#14b8a6" stop-opacity="0"/></linearGradient></defs>';
    [-20, 0, 20, 40].forEach(function (v) { h += '<line class="' + (v === 0 ? 'zero' : 'grid') + '" x1="' + GL + '" x2="' + (GW - 8) + '" y1="' + gy(v) + '" y2="' + gy(v) + '"/><text class="ax" x="' + (GL - 4) + '" y="' + (gy(v) + 3) + '" text-anchor="end">' + (v > 0 ? '+' : '') + v + '%</text>'; });
    MONTHS.forEach(function (m, i) { if (i % 2 === 0) h += '<text class="ax" x="' + gx(i) + '" y="' + (GH - 5) + '" text-anchor="middle">' + m + '</text>'; });
    var pts = S.growth.map(function (v, i) { return gx(i) + ',' + gy(v); }).join(' ');
    h += '<polygon class="area" points="' + gx(0) + ',' + gy(YMIN) + ' ' + pts + ' ' + gx(11) + ',' + gy(YMIN) + '"/>';
    h += '<polyline class="ln" points="' + pts + '"/>';
    S.growth.forEach(function (v, i) { h += '<circle class="knob" data-i="' + i + '" cx="' + gx(i) + '" cy="' + gy(v) + '" r="6"><title>' + MONTHS[i] + '：' + (v > 0 ? '+' : '') + v + '%</title></circle>'; });
    $('#growthSvg').innerHTML = h;
  }
  (function () {
    var svg = $('#growthSvg'), drag = -1;
    function toV(ev) { var r = svg.getBoundingClientRect(), y = (ev.clientY - r.top) / r.height * GH; return Math.max(YMIN, Math.min(YMAX, YMAX - (y - 8) / (GH - GB - 8) * (YMAX - YMIN))); }
    svg.addEventListener('pointerdown', function (ev) { if (ev.target.classList.contains('knob')) { drag = +ev.target.dataset.i; svg.setPointerCapture(ev.pointerId); } });
    svg.addEventListener('pointermove', function (ev) { if (drag < 0) return; S.growth[drag] = Math.round(toV(ev)); drawGrowth(); schedule(); });
    svg.addEventListener('pointerup', function () { drag = -1; });
  })();
  $$('[data-preset]').forEach(function (b) { b.addEventListener('click', function () { setPreset(b.dataset.preset); }); });
  function setPreset(k) { S.growth = PRESETS[k].slice(); $$('[data-preset]').forEach(function (x) { x.classList.toggle('on', x.dataset.preset === k); }); drawGrowth(); schedule(); }

  /* ---------------- events ---------------- */
  function drawEvents() {
    $('#eventRows').innerHTML = S.events.map(function (e, i) {
      var when = e.type === 'recurring'
        ? '<span class="when">每月<input type="number" min="1" max="28" data-e="' + i + '" data-k="day" value="' + e.day + '">日</span>'
        : '<input type="date" data-e="' + i + '" data-k="date" value="' + e.date + '" min="2026-12-07" max="2027-12-05">';
      return '<tr class="' + (e.kind === 'in' ? 'in' : '') + '"><td><input data-e="' + i + '" data-k="name" value="' + esc(e.name) + '"></td>' +
        '<td><input type="number" data-e="' + i + '" data-k="amt" value="' + e.amt + '"></td><td>' + when + '</td>' +
        '<td><button class="x" data-dele="' + i + '">×</button></td></tr>';
    }).join('');
  }
  $('#eventRows').addEventListener('input', function (ev) { var t = ev.target; if (t.dataset.e == null) return; var k = t.dataset.k; S.events[+t.dataset.e][k] = (k === 'amt' || k === 'day') ? +t.value : t.value; schedule(); });
  $('#eventRows').addEventListener('click', function (ev) { var d = ev.target.dataset.dele; if (d == null) return; S.events.splice(+d, 1); drawEvents(); schedule(); });
  $('#addRec').onclick = function () { S.events.push({ name: '新的每月支出', type: 'recurring', day: 10, amt: 20, kind: 'out' }); drawEvents(); schedule(); };
  $('#addOnce').onclick = function () { S.events.push({ name: '新的一次性支出', type: 'once', date: '2027-04-15', amt: 100, kind: 'out' }); drawEvents(); schedule(); };
  $('#addIn').onclick = function () { S.events.push({ name: '政府補助／出售舊機台', type: 'once', date: '2027-03-01', amt: 100, kind: 'in' }); drawEvents(); schedule(); };

  /* ---------------- risk ---------------- */
  function drawRisk() {
    $$('.seg').forEach(function (seg) { var q = +seg.dataset.q; $$('.seg[data-q="' + q + '"] button').forEach(function (b) { b.classList.toggle('on', +b.dataset.v === S.answers[q]); }); });
    var R = E.RISK[riskIdx()];
    $('#riskOut').innerHTML = '企業 KYC：<b>' + R.label + '型</b> · 可承作商品上限 <b>RR' + R.cap + '</b> · 預備水位加碼 ' + Math.round(R.margin * 100) + '% · 閒置資金最多 ' + Math.round(R.bondShare * 100) + '% 放債券基金';
  }
  $$('.seg button').forEach(function (b) { b.addEventListener('click', function () { S.answers[+b.parentNode.dataset.q] = +b.dataset.v; drawRisk(); schedule(); }); });

  /* ---------------- params ---------------- */
  var PLABEL = { delayBase: ['上市買方平均晚付', '天'], delaySd: ['晚付天數離散度', '天'], beta: ['營收每跌 10% 多晚付 β', '天'], elasticity: ['訂單對買方營收彈性', '倍'], orderSd: ['每月訂單波動', '比例'],
    defaultYoy: ['年增率低於此才考慮倒帳', '%'], defaultProb: ['嚴重衰退買方一年倒帳機率', '比例'], fxVol: ['美元一年波動', '比例'], costRatio: ['原料＋外包占營收', '比例'], costLagDays: ['原料付款天數', '天'] };
  function drawParams() {
    $('#paramRows').innerHTML = Object.keys(PLABEL).map(function (k) { return '<tr><td>' + PLABEL[k][0] + '</td><td><input type="number" step="any" data-p="' + k + '" value="' + S.params[k] + '"> ' + PLABEL[k][1] + '</td></tr>'; }).join('') +
      '<tr><td colspan="2" class="src">延遲 = max(0, 平均晚付 + β × max(0, −年增率/10) + 離散度 × 隨機)；訂單 = 1 + 彈性 × min(0, 年增率) + 波動。全部在 engine.js 可查。</td></tr>';
  }
  $('#paramRows').addEventListener('input', function (ev) { var k = ev.target.dataset.p; if (!k) return; S.params[k] = +ev.target.value; schedule(); });

  /* ---------------- compute & render ---------------- */
  function compute() {
    var inp = input();
    OUT = E.run(inp); OUT.inp = inp;
    render();
  }

  function buyerFx(b) {
    var P = OUT.res.params, st = Math.max(0, -b.yoy / 10);
    return { delay: P.delayBase + P.beta * st, cut: Math.max(0, -P.elasticity * Math.min(0, b.yoy)) };
  }

  function render() {
    var o = OUT, r = o.res, plan = o.plan, rem = o.rem, inp = o.inp;
    var gap = r.firstGap >= 0, worstBuyer = inp.buyers.slice().sort(function (a, b) { return a.yoy - b.yoy; })[0];
    var pay1 = r.payrolls[0];
    // ---- hero ----
    if (gap) {
      $('#headline').innerHTML = '照現在的放法，<span class="hl">' + r.weeks[r.firstGap].label + ' 那週起</span>活存有 1 成機率不夠付款，最壞缺 <span class="hl">' + fmt(-r.worstP10) + ' 萬</span>。' +
        (o.excel.firstGap < 0 ? '用 Excel 平均法完全看不到。' : 'Excel 平均法要到 ' + o.excel.weeks[o.excel.firstGap].label + ' 才看得到。');
      var toCash = plan.moves.filter(function (m) { return m.to === '活存'; }), toCashSum = toCash.reduce(function (s2, m) { return s2 + m.amt; }, 0);
      var best0 = rem.list[0] && rem.list[0].ok ? rem.list[0] : null;
      $('#subline').innerHTML = '<b>處方：</b>' + (toCash.length ? '把' + toCash.map(function (m) { return m.from + ' ' + fmt(m.amt); }).join('、') + ' 萬（共 ' + fmt(toCashSum) + ' 萬）搬回活存' : (plan.moves[0] ? '把' + plan.moves[0].from + ' ' + fmt(plan.moves[0].amt) + ' 萬搬到' + plan.moves[0].to : '水位調好')) +
        '，最高缺錢機率 ' + pct(r.maxPNeg) + ' → ' + pct(o.after.maxPNeg) + (best0 ? '；預備水位還差 ' + fmt(rem.gap) + ' 萬，用「' + best0.name + '」補，成本約 ' + nt(best0.cost) + '，再降到 ' + pct(best0.pAfter) + '。' : '，搬完就不用借錢。') +
        '<br><span class="why0">主因：' + esc(worstBuyer.name) + ' 10 月營收年增 ' + worstBuyer.yoy.toFixed(1) + '%（TWSE 真實公開資料）→ 模型推估晚付、砍單。</span>';
    } else {
      $('#headline').innerHTML = '<span class="ok">未來 52 週，就算壞情況（P10）也不會缺錢。</span>閒置 ' + fmt(plan.idle) + ' 萬可以去賺利息。';
      $('#subline').textContent = '處方：照下面三個水位配置，營運水位 ' + fmt(plan.op) + ' 萬放活存，其餘依風險偏好分配。';
    }
    var k = [
      { l: '缺口日（P10 首次 < 0）', v: gap ? r.weeks[r.firstGap].label : '無', raw: true, bad: gap, em: gap ? '第 ' + (r.firstGap + 1) + ' 週' : '52 週內' },
      { l: 'P10 最壞缺口（照現在放法）', v: gap ? -r.worstP10 : 0, u: ' 萬', bad: gap, em: gap ? '在 ' + r.weeks[r.worstWeek].label + ' 那週 · 照處方後 ' + (o.after.worstP10 < 0 ? '缺 ' + fmt(-o.after.worstP10) + ' 萬' : '不缺') : '' },
      { l: (pay1 ? pay1.date : '') + ' 發薪不足機率', v: pay1 ? Math.round(pay1.pShort * 100) : 0, u: '%', bad: pay1 && pay1.pShort > 0.1, good: pay1 && pay1.pShort <= 0.05, em: pay1 ? '薪資 ' + fmt(pay1.amt) + ' 萬' : '' },
      o.excelBlind ? { l: '比 Excel 提早發現', v: 'Excel 看不到', raw: true, good: true, em: 'Excel 平均法 52 週都說沒事' } :
      { l: '比 Excel 提早發現', v: o.earlierWeeks, u: ' 週', good: o.earlierWeeks > 0, em: o.excel.firstGap < 0 ? 'Excel 52 週都說沒事' : 'Excel 要到 ' + o.excel.weeks[o.excel.firstGap].label + ' 才看到' }
    ];
    $('#kpis').innerHTML = k.map(function (x, i) { return '<div class="kpi ' + (x.bad ? 'bad' : x.good ? 'good' : '') + '"><small>' + x.l + '</small><b id="kv' + i + '">' + (x.raw ? x.v : '') + '</b><em>' + x.em + '</em></div>'; }).join('');
    k.forEach(function (x, i) { if (!x.raw) countUp($('#kv' + i), x.v, '<u>' + x.u + '</u>'); });

    // ---- ① allocation ----
    var COL = { cash: ['活存', 'var(--c-cash)'], mmf: ['貨幣基金', 'var(--c-mmf)'], tdShort: ['短期定存', 'var(--c-tds)'], td: ['定存', 'var(--c-tdl)'], tdLong: ['6–12月定存', 'var(--c-tdl)'], usd: ['美元', 'var(--c-usd)'], bond: ['債券基金', 'var(--c-bond)'] };
    function bar(label, obj, keys) {
      var tot = keys.reduce(function (s, kk) { return s + (obj[kk] || 0); }, 0) || 1;
      return '<div class="abar"><span>' + label + '</span><div class="stack">' + keys.map(function (kk) { var v = obj[kk] || 0; return v > 0 ? '<div style="flex-grow:' + v + ';background:' + COL[kk][1] + '" title="' + COL[kk][0] + ' ' + fmt(v) + ' 萬">' + (v / tot > 0.09 ? COL[kk][0] + ' ' + fmt(v) : '') + '</div>' : ''; }).join('') + '</div><b>' + fmt(tot) + ' 萬</b></div>';
    }
    $('#allocBars').innerHTML = bar('現在', plan.cur, ['cash', 'mmf', 'td', 'usd', 'bond']) + bar('建議', plan.rec, ['cash', 'mmf', 'tdShort', 'tdLong', 'usd', 'bond']) +
      '<div class="akey">' + ['cash', 'mmf', 'tdShort', 'tdLong', 'usd', 'bond'].map(function (kk) { return '<span><i style="background:' + COL[kk][1] + '"></i>' + COL[kk][0] + '</span>'; }).join('') + '</div>';
    $('#nowHint').textContent = '可動用資金合計 ' + fmt(plan.liquid) + ' 萬';
    var cashMonths = plan.cur.cash / Math.max(1, plan.fixed);
    $('#diag').innerHTML = '<b>診斷：</b>' + (plan.cur.cash < plan.op
      ? '活存只有 ' + fmt(plan.cur.cash) + ' 萬（約 ' + cashMonths.toFixed(1) + ' 個月固定支出），但未來 3 個月壞情況要先墊 ' + fmt(r.need13P10) + ' 萬——錢放錯地方了：' + fmt(plan.cur.td + plan.cur.usd + plan.cur.mmf + plan.cur.bond) + ' 萬放在定存、美元、基金，活存太薄。'
      : '活存 ' + fmt(plan.cur.cash) + ' 萬已足夠營運，多出來的 ' + fmt(plan.cur.cash - plan.op) + ' 萬放活存只領 0.6%，可以去賺利息。') +
      (plan.short > 0 ? ' 而且全部可動用資金加起來仍比需要少 <b>' + fmt(plan.short) + ' 萬</b>，要靠 ③ 補。' : '');

    // ---- ② tiers ----
    var cap = plan.risk.cap;
    function prodsFor(cats, amt) {
      var list = S.shelf.filter(function (p) { return cats.indexOf(p.cat) >= 0; }).sort(function (a, b) { return b.star - a.star; });
      var ok = list.filter(function (p) { return p.rr <= cap; });
      return list.map(function (p) {
        var blk = p.rr > cap;
        return '<div class="prod' + (blk ? ' blk' : '') + '"><span>' + (p.star ? '<i class="star">主推</i>' : '') + (blk ? '<i class="blkm">擋</i>' : '') + esc(p.name) + ' <small>RR' + p.rr + '</small></span><b>' + (blk ? '超過 KYC 上限 RR' + cap : (typeof amt === 'object' ? (amt[p.cat] > 0 && ok.filter(function (z) { return z.cat === p.cat; })[0] === p ? fmt(amt[p.cat]) + ' 萬 · ' : '') : (p === ok[0] && amt > 0 ? fmt(amt) + ' 萬 · ' : '')) + p.rate + '%') + '</b></div>';
      }).join('');
    }
    var idleTot = plan.rec.tdLong + plan.rec.usd + plan.rec.bond;
    $('#tiers').innerHTML =
      '<div class="tier t1"><div class="tn">營運水位 → 活存</div><div class="tv" id="tv1"></div><div class="tw">未來 3 個月壞情況（P10）最多要先墊 ' + fmt(r.need13P10) + ' 萬，或至少 1 個月固定支出 ' + fmt(plan.fixed) + ' 萬，再加 1 成。</div><div class="prods">' + prodsFor(['活存'], plan.rec.cash) + '</div></div>' +
      '<div class="tier t2"><div class="tn">預備水位 → 貨幣基金／可解約定存</div><div class="tv" id="tv2"></div><div class="tw">' + (plan.short > 0 ? '<b style="color:#A23B32">目標 ' + fmt(plan.reserve) + ' 萬，目前只放得下 ' + fmt(plan.rec.mmf + plan.rec.tdShort) + ' 萬，差額見 ③。</b>' : '') + '一年內 P10 最深缺口超出營運水位的部分，加 ' + Math.round(plan.risk.margin * 100) + '% 安全邊際＋' + plan.risk.baseMonths + ' 個月固定支出。隨時可贖回。</div><div class="prods">' + prodsFor(['貨幣基金', '短期定存'], { '貨幣基金': plan.rec.mmf, '短期定存': plan.rec.tdShort }) + '</div></div>' +
      '<div class="tier t3"><div class="tn">閒置資金 → 賺利息</div><div class="tv" id="tv3"></div><div class="tw">' + (idleTot > 0 ? '一年內用不到的錢：6–12 個月定存' + (plan.rec.usd ? '、美元定存 ' + fmt(plan.rec.usd) + ' 萬（剛好付進口料）' : '') + (plan.rec.bond ? '、債券基金 ' + fmt(plan.rec.bond) + ' 萬' : '') + '。' : '目前沒有閒置資金——先把缺口補好再談投資。') + '</div><div class="prods">' + prodsFor(['定存', '美元定存', '債券基金', '股票型'], { '定存': plan.rec.tdLong, '美元定存': plan.rec.usd, '債券基金': plan.rec.bond }) + '</div></div>';
    countUp($('#tv1'), plan.rec.cash, '<u>萬</u>'); countUp($('#tv2'), plan.rec.mmf + plan.rec.tdShort, '<u>萬</u>'); countUp($('#tv3'), idleTot, '<u>萬</u>');
    var WHY = { '活存': '補足營運水位，' + (pay1 ? pay1.date + ' 發薪前到位' : '先保發薪'), '貨幣基金': '預備水位：T+1 可贖回，利率比活存高', '定存': '一年內用不到，鎖 6–12 個月定存', '美元存款': '支應每月美元進口料，免換匯來回損失', '債券基金': '風險偏好允許的範圍內提高收益' };
    $('#moves').innerHTML = plan.moves.length ? plan.moves.map(function (m) {
      return '<div class="move"><div class="mv">' + m.from + '<span class="arr">→</span>' + m.to + '</div><div class="why">' + WHY[m.to] + '</div><div class="amt">+' + fmt(m.amt) + ' 萬</div></div>';
    }).join('') : '<div class="empty">目前配置已經接近建議，不用搬。</div>';

    // ---- ③ remedies ----
    if (!rem.list.length) {
      $('#gapHint').textContent = '';
      $('#remedies').innerHTML = '<div class="empty"><i class="dot g"></i>P10 情境下 52 週都沒有缺口，不需要融資。若要擴產，可先用 RM 模式看可擔保餘值 ' + fmt(S.company.propValue * 0.7 - S.company.mortgage) + ' 萬。</div>';
    } else {
      $('#gapHint').textContent = '照 ② 搬完後重跑：剩餘 P10 缺口 ' + fmt(rem.residual) + ' 萬、預備水位差 ' + fmt(rem.short) + ' 萬 → 要補 ' + fmt(rem.gap) + ' 萬 · ' + E.md(rem.d0) + ' 起約 ' + rem.weeks + ' 週';
      var maxC = Math.max.apply(null, rem.list.map(function (x) { return x.cost; }));
      $('#remedies').innerHTML = rem.list.map(function (x, i) {
        var col = x.pAfter <= 0.1 ? 'var(--green)' : x.pAfter <= 0.3 ? 'var(--amber)' : 'var(--red)';
        return '<div class="rem' + (i === 0 && x.ok ? ' best' : '') + (x.feasible ? '' : ' no') + '"><div class="rk">' + (i + 1) + '</div>' +
          '<div class="rn"><b>' + x.name + (i === 0 && x.ok ? '<span class="tag">建議</span>' : '') + (!x.bank ? '<span class="tag red">對照</span>' : '') + (!x.feasible ? '<span class="tag gray">不夠補</span>' : '') + '</b><small>' + (x.bank ? '示範銀行可辦' : '非銀行') + '</small></div>' +
          '<div class="rd">' + esc(x.detail) + '</div>' +
          '<div class="rc"><b>' + nt(x.cost) + '</b><div class="pbar"><i style="width:' + (x.cost / maxC * 100) + '%;background:#9A9A93"></i></div><small>預估總成本</small></div>' +
          '<div class="rp">補完後最高缺錢機率<br><b style="color:' + col + '">' + pct(rem.pBefore) + ' → ' + pct(x.pAfter) + '</b></div></div>';
      }).join('') + '<p class="src">排序規則：先看「補完後缺錢機率 ≤ 20% 且金額夠」，再比 NT$ 成本；民間借貸只當對照。成本＝利息＋手續費（承購依模擬的實際收款日計息）。</p>';
    }

    // ---- ④ week strip ----
    var P = r.params;
    var strip = '';
    for (var w = 0; w < 13; w++) {
      var x = r.weeks[w], pn = x.pNeg, bg = pn < 0.02 ? '#FFFFFF' : pn < 0.1 ? '#F4F0DC' : pn < 0.3 ? '#F3E6D6' : '#F4E1DE';
      var evs = r.events.filter(function (e) { return Math.floor(e.day / 7) === w; });
      var recs = {};
      r.invoices.forEach(function (iv) { var b = inp.buyers[iv.bi], d = iv.due + buyerFx(b).delay; if (Math.floor(d / 7) === w) recs[b.name] = (recs[b.name] || 0) + iv.base * (iv.past ? 1 : (1 - buyerFx(b).cut / 100)); });
      strip += '<div class="wk" style="background:' + bg + '" title="P10 ' + fmt(x.p10) + ' / P50 ' + fmt(x.p50) + ' 萬"><div class="wd">' + x.label + '</div><div class="wp" style="color:' + (pn >= 0.1 ? '#A23B32' : '#2F6B4F') + '" title="照現在放法 → 照處方搬完後">' + pct(pn) + '<span class="wa">→' + pct(o.after.weeks[w].pNeg) + '</span></div>' +
        evs.map(function (e) { var nm = e.name.replace(/（.*）/, '').replace(/[＋、].*$/, ''); return '<div class="ev ' + (e.payroll ? 'pay' : e.amt > 0 ? 'inc' : '') + '" title="' + esc(e.name) + ' ' + fmt(Math.abs(e.amt)) + ' 萬">' + (e.payroll ? '薪 ' : e.tax ? '稅 ' : e.amt > 0 ? '＋' : '−') + esc(nm.slice(0, 4)) + ' ' + fmt(Math.abs(e.amt)) + '</div>'; }).join('') +
        Object.keys(recs).filter(function (n) { return recs[n] > 80; }).map(function (n) { return '<div class="ev inc" title="預計收到 ' + esc(n) + ' 貨款 ' + fmt(recs[n]) + ' 萬（期望值）">↓' + esc(n) + ' ' + fmt(recs[n]) + '</div>'; }).join('') + '</div>';
    }
    strip += '<div class="wk legendwk"><div class="wd">怎麼看</div><div class="ev pay">薪 發薪</div><div class="ev inc">↓ 預計收款</div><div class="ev">− 支出</div><div class="ev">44%→0% 缺錢機率</div></div>';
    $('#strip').innerHTML = strip;
    var todo = [];
    var mvTxt = plan.moves.slice(0, 3).map(function (m) { return m.from + ' ' + fmt(m.amt) + ' 萬 → ' + m.to; }).join('、');
    if (plan.moves[0]) todo.push('<b>' + E.md(7) + ' 前完成搬動：' + mvTxt + '</b>' + (pay1 ? '：' + pay1.date + ' 發薪現在有 ' + pct(pay1.pShort) + ' 機率不夠。' : '。'));
    if (rem.list[0] && rem.list[0].ok) todo.push('<b>' + E.md(Math.max(0, rem.d0 - 7)) + ' 前向示範銀行' + (rem.list[0].key === 'combo' ? '確認既有額度 ' + fmt(Math.max(0, S.company.creditLimit - S.company.creditUsed)) + ' 萬可動用，並申請短期週轉金 ' + fmt(rem.gap - Math.max(0, S.company.creditLimit - S.company.creditUsed)) + ' 萬' : '申請「' + rem.list[0].name + '」' + fmt(rem.gap) + ' 萬') + '</b>：成本約 ' + nt(rem.list[0].cost) + '，比民間借貸省 ' + nt((rem.list.filter(function (q) { return !q.bank; })[0] || { cost: 0 }).cost - rem.list[0].cost) + '。');
    else if (!gap) todo.push('<b>把閒置 ' + fmt(idleTot) + ' 萬轉 6–12 個月定存</b>：一年多領約 ' + nt(idleTot * 1e4 * (1.7 - 0.6) / 100) + ' 利息。');
    var fxw = buyerFx(worstBuyer);
    todo.push('<b>盯緊 ' + esc(worstBuyer.name) + '</b>（10 月年增 ' + worstBuyer.yoy.toFixed(1) + '%）：模型推估平均晚付 ' + Math.round(fxw.delay) + ' 天、訂單少 ' + Math.round(fxw.cut) + '%。12/10 前公告 11 月營收時 agent 會自動重算；可試著把票期談短或改用承購。');
    $('#todo').innerHTML = todo.slice(0, 3).map(function (t) { return '<li>' + t + '</li>'; }).join('');

    // ---- ⑤ evidence ----
    drawFan(r, o.excel);
    $('#signals').innerHTML = '<div class="src" style="margin:0 0 6px">買方訊號 → 模型參數（可在左側「模型假設」調整）</div>' + inp.buyers.map(function (b) {
      var f = buyerFx(b), raw = byCode[b.code];
      return '<div class="sig"><div class="sh"><b>' + esc(b.name) + '</b><small>' + b.code + '</small>' + badge(b.yoy) + '</div><div class="sm">10 月營收 ' + fmt(raw.rev) + ' 百萬（去年 ' + fmt(raw.lastYear) + '）。→ 平均晚付 <b>' + Math.round(f.delay) + ' 天</b>、訂單 <b>' + (f.cut > 0 ? '−' + Math.round(f.cut) + '%' : '不變') + '</b>' + (b.yoy < P.defaultYoy ? '、年倒帳機率 ' + (P.defaultProb * Math.min(3, (P.defaultYoy - b.yoy) / 10 + 1) * 100).toFixed(1) + '%' : '') + (b.ccy === 'USD' ? '、美元收款有匯率波動' : '') + '</div></div>';
    }).join('') + '<p class="src">資料：TWSE OpenAPI t187ap05_L，115 年 10 月，可至公開資訊觀測站核對。買賣關係為虛構。</p>';
    var exMin = Math.min.apply(null, o.excel.weeks.map(function (x) { return x.p50; }));
    $('#excelCmp').innerHTML = '<div><small>Excel 平均法（不考慮延遲、砍單）</small><b>' + (o.excel.firstGap < 0 ? '52 週都沒缺口' : o.excel.weeks[o.excel.firstGap].label + ' 才缺') + '</b><small>最低餘額 ' + fmt(exMin) + ' 萬</small></div>' +
      '<div class="hl"><small>本模型 P10（1,000 條情境）</small><b>' + (gap ? r.weeks[r.firstGap].label + ' 起缺' : '無缺口') + '</b><small>最低 ' + fmt(r.worstP10) + ' 萬 · 中位數最低 ' + fmt(Math.min.apply(null, r.weeks.map(function (x) { return x.p50; }))) + ' 萬</small></div>' +
      '<div class="win"><small>差別</small><b>' + (o.excelBlind ? 'Excel 完全看不到' : o.earlierWeeks > 0 ? '提早 ' + o.earlierWeeks + ' 週看到' : '兩者一致') + '</b><small>因為上市客戶營收下滑 → 晚付＋砍單，Excel 用的是「準時付、照常下單」</small></div>';
    if (rmOn()) drawShelf();
  }

  function drawFan(r, ex) {
    var Wd = 640, Hd = 260, L = 46, Rr = 10, T = 14, B = 26, n = r.weeks.length;
    var lo = Math.min(0, Math.min.apply(null, r.weeks.map(function (x) { return x.p10; })), Math.min.apply(null, ex.weeks.map(function (x) { return x.p50; })));
    var hi = Math.max.apply(null, r.weeks.map(function (x) { return x.p90; }).concat(ex.weeks.map(function (x) { return x.p50; })));
    var pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
    var X = function (i) { return L + i / (n - 1) * (Wd - L - Rr); }, Y = function (v) { return T + (hi - v) / (hi - lo) * (Hd - T - B); };
    var h = '', step = Math.pow(10, Math.floor(Math.log10((hi - lo) / 4))), st = Math.ceil((hi - lo) / 4 / step) * step;
    r.weeks.forEach(function (x, i) { if (x.p10 < 0) h += '<rect class="neg" x="' + (X(i) - (Wd - L) / n / 2) + '" y="' + T + '" width="' + ((Wd - L) / n) + '" height="' + (Hd - T - B) + '"/>'; });
    for (var v = Math.ceil(lo / st) * st; v <= hi; v += st) h += '<line class="grid" x1="' + L + '" x2="' + (Wd - Rr) + '" y1="' + Y(v) + '" y2="' + Y(v) + '"/><text class="ax" x="' + (L - 5) + '" y="' + (Y(v) + 3) + '" text-anchor="end">' + fmt(v) + '</text>';
    r.weeks.forEach(function (x, i) { if (i % 4 === 0) h += '<text class="ax" x="' + X(i) + '" y="' + (Hd - 8) + '" text-anchor="middle">' + x.label + '</text>'; });
    var up = r.weeks.map(function (x, i) { return X(i) + ',' + Y(x.p90); }).join(' '), dn = r.weeks.map(function (x, i) { return X(i) + ',' + Y(x.p10); }).reverse().join(' ');
    h += '<polygon class="band" points="' + up + ' ' + dn + '"/>';
    h += '<line class="zero" x1="' + L + '" x2="' + (Wd - Rr) + '" y1="' + Y(0) + '" y2="' + Y(0) + '"/>';
    h += '<polyline class="xl" points="' + ex.weeks.map(function (x, i) { return X(i) + ',' + Y(x.p50); }).join(' ') + '"/>';
    h += '<polyline class="p10" points="' + r.weeks.map(function (x, i) { return X(i) + ',' + Y(x.p10); }).join(' ') + '"/>';
    h += '<polyline class="p50" points="' + r.weeks.map(function (x, i) { return X(i) + ',' + Y(x.p50); }).join(' ') + '"/>';
    if (r.firstGap >= 0) {
      var gx2 = X(r.firstGap), wy = Y(r.worstP10);
      h += '<circle class="gapm" cx="' + gx2 + '" cy="' + Y(r.weeks[r.firstGap].p10) + '" r="5"/><text class="gapt" x="' + (gx2 + 8) + '" y="' + (Y(r.weeks[r.firstGap].p10) + 16) + '">缺口日 ' + r.weeks[r.firstGap].label + '</text>';
      h += '<circle class="gapm" cx="' + X(r.worstWeek) + '" cy="' + wy + '" r="4"/><text class="gapt" x="' + X(r.worstWeek) + '" y="' + (wy + 16) + '" text-anchor="middle">最壞 ' + fmt(r.worstP10) + ' 萬</text>';
    }
    h += '<text class="ax" x="' + L + '" y="10">活存餘額（萬）</text>';
    $('#fan').innerHTML = h;
  }

  /* ---------------- AI ---------------- */
  function facts() {
    var o = OUT, r = o.res, b = o.inp.buyers.slice().sort(function (a, c) { return a.yoy - c.yoy; })[0], best = o.rem.list[0];
    return {
      公司: 'DEMO-大里精密（虛構）', 缺口日: r.firstGap >= 0 ? r.weeks[r.firstGap].label : '無', P10最壞缺口萬: Math.round(-Math.min(0, r.worstP10)), 首次發薪日: r.payrolls[0] && r.payrolls[0].date,
      發薪不足機率: r.payrolls[0] ? pct(r.payrolls[0].pShort) : '', Excel提早週數: o.earlierWeeks, 最弱買方: b.name, 最弱買方年增率: b.yoy.toFixed(1) + '%',
      建議搬動: o.plan.moves.map(function (m) { return m.from + '→' + m.to + ' ' + m.amt + '萬'; }), 營運水位萬: o.plan.op, 預備水位萬: o.plan.reserve,
      建議融資: best ? best.name + ' ' + nt(best.cost) : '不需要', 補後缺錢機率: best ? pct(best.pAfter) : '', 搬動前缺錢機率: pct(r.maxPNeg), 搬動後缺錢機率: pct(o.after.maxPNeg)
    };
  }
  function mockText() {
    var f = facts();
    if (f.缺口日 === '無') return '老闆，好消息：就算客戶晚付、砍單的壞情況，未來一年也不會缺錢。建議營運水位 ' + f.營運水位萬 + ' 萬留活存、預備水位 ' + f.預備水位萬 + ' 萬放貨幣基金或可解約定存，其餘照第②區轉去賺利息。';
    return '老闆，簡單講：你最大的客戶之一「' + f.最弱買方 + '」10 月營收比去年少了 ' + f.最弱買方年增率.replace('-', '') + '（這是公開資料，可以查）。過去這種客戶常會晚付款、少下單，所以你的錢會比 Excel 算的晚進來。\n\n' +
      '結果是：' + f.缺口日 + ' 那週起，壞情況下活存會不夠，最多缺 ' + f.P10最壞缺口萬 + ' 萬；' + f.首次發薪日 + ' 發薪有 ' + f.發薪不足機率 + ' 機率付不出來。' + (OUT.excelBlind ? 'Excel 平均法完全看不到這件事。' : 'Excel 平均法要到 ' + OUT.excel.weeks[OUT.excel.firstGap].label + ' 才看得到，我們提早 ' + f.Excel提早週數 + ' 週發現。') + '\n\n' +
      '建議三步：①' + (f.建議搬動.length ? f.建議搬動.join('、') : '維持配置') + '，讓活存撐住營運水位 ' + f.營運水位萬 + ' 萬，最高缺錢機率 ' + f.搬動前缺錢機率 + ' → ' + f.搬動後缺錢機率 + '；② ' + (OUT.rem.list.length ? '預備水位不足的 ' + fmt(OUT.rem.gap) + ' 萬用「' + f.建議融資 + '」補，補完缺錢機率降到 ' + f.補後缺錢機率 : '不需要借錢') + '；③ 盯 ' + f.最弱買方 + ' 下個月的營收公告，我會自動重算。';
  }
  $('#aiBtn').onclick = async function () {
    var box = $('#aiOut'); box.textContent = '產生說明中…';
    var f = facts();
    var res = await LLM.chat({ system: '你是銀行的中小企業現金管理顧問。用台灣口語繁體中文，對工廠老闆說明。只能使用提供的 facts 中的數字，不可自行推算或新增任何數字。150 字內，分三段：發生什麼事、為什麼、先做什麼。',
      prompt: 'facts = ' + JSON.stringify(f), mock: mockText(), mockKey: 'radar2.explain.' + f.缺口日 + '.' + f.P10最壞缺口萬 + '.' + f.建議搬動.join('') + '.' + f.建議融資 });
    box.innerHTML = esc(res.text) + '<span class="srcl">來源：' + (res.source === 'mock' ? '離線範本（由上方數字自動產生）' : res.source) + ' · 數字皆來自模擬結果</span>';
  };

  /* ---------------- RM mode ---------------- */
  function rmOn() { return $('#rmMode').checked; }
  $('#rmMode').addEventListener('change', function () { $('#secRM').hidden = !rmOn(); if (rmOn()) { drawShelf(); $('#secRM').scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
  function drawShelf() {
    var cap = E.RISK[riskIdx()].cap;
    $('#shelfRows').innerHTML = S.shelf.map(function (p, i) {
      return '<tr><td><input type="checkbox" data-s="' + i + '" data-k="star"' + (p.star ? ' checked' : '') + ' style="width:auto"></td><td><input data-s="' + i + '" data-k="name" value="' + esc(p.name) + '"></td>' +
        '<td><select data-s="' + i + '" data-k="cat">' + ['活存', '貨幣基金', '短期定存', '定存', '美元定存', '債券基金', '股票型'].map(function (c) { return '<option' + (c === p.cat ? ' selected' : '') + '>' + c + '</option>'; }).join('') + '</select></td>' +
        '<td><input type="number" min="1" max="5" data-s="' + i + '" data-k="rr" value="' + p.rr + '" style="width:52px"></td><td><input type="number" step="0.1" data-s="' + i + '" data-k="rate" value="' + p.rate + '" style="width:64px"></td>' +
        '<td class="fit">' + (p.rr > cap ? '<span class="st bad"><i class="dot r"></i>超過企業 KYC 上限 RR' + cap + '，系統擋下</span>' : '<span class="st ok"><i class="dot g"></i>適合</span>') + '</td><td><button class="x" data-dels="' + i + '">×</button></td></tr>';
    }).join('');
  }
  $('#shelfRows').addEventListener('change', function (ev) { var t = ev.target; if (t.dataset.s == null) return; var p = S.shelf[+t.dataset.s], k = t.dataset.k; p[k] = k === 'star' ? t.checked : (k === 'rr' || k === 'rate') ? +t.value : t.value; render(); });
  $('#shelfRows').addEventListener('click', function (ev) { var d = ev.target.dataset.dels; if (d == null) return; S.shelf.splice(+d, 1); render(); drawShelf(); });
  $('#addProd').onclick = function () { S.shelf.push({ star: false, name: '新商品', cat: '定存', rr: 1, rate: 1.6 }); drawShelf(); render(); };
  function pack() {
    var o = OUT, r = o.res, c = S.company, best = o.rem.list[0];
    return '【授信前置包（草稿）】 示範銀行 · 由週轉雷達 2.0 自動產生 · ' + new Date().toLocaleDateString('zh-TW') + '\n' +
      '客戶：' + S.persona + '（虛構）\n申請類型：' + (best && best.ok ? (best.key === 'combo' ? '動用既有額度 ' + fmt(Math.max(0, c.creditLimit - c.creditUsed)) + ' 萬＋短期週轉金 ' + fmt(o.rem.gap - Math.max(0, c.creditLimit - c.creditUsed)) + ' 萬' : best.name + ' ' + fmt(o.rem.gap) + ' 萬') + '，' + E.md(o.rem.d0) + ' 起約 ' + o.rem.weeks + ' 週' : '目前無融資需求（例行檢視）') + '\n\n' +
      '一、資金需求依據（1,000 條情境，種子 ' + S.seed + '，可重現）\n  · 缺口日 ' + (r.firstGap >= 0 ? r.weeks[r.firstGap].label : '無') + '；P10 最壞缺口 ' + fmt(-Math.min(0, r.worstP10)) + ' 萬（' + r.weeks[r.worstWeek].label + '）\n' +
      r.payrolls.slice(0, 3).map(function (p) { return '  · ' + p.date + ' ' + p.name + ' ' + fmt(p.amt) + ' 萬，不足機率 ' + pct(p.pShort); }).join('\n') + '\n  · Excel 平均法：' + (o.excel.firstGap < 0 ? '52 週無缺口' : o.excel.weeks[o.excel.firstGap].label) + '（本模型提早 ' + o.earlierWeeks + ' 週）\n\n' +
      '二、應收帳款與買方訊號（上市公司營收＝TWSE t187ap05_L 115/10 真實資料；交易關係虛構）\n' +
      o.inp.buyers.map(function (b) { var raw = byCode[b.code]; return '  · ' + b.name + '（' + b.code + '）月銷 ' + b.sales + ' 萬，月結 ' + b.terms + ' 天，' + b.ccy + '；10 月營收 ' + fmt(raw.rev) + ' 百萬，年增 ' + b.yoy.toFixed(2) + '%、月增 ' + b.mom.toFixed(2) + '%'; }).join('\n') + '\n\n' +
      '三、方案比較（NT$ 成本，同一組隨機情境重跑）\n' + (o.rem.list.length ? o.rem.list.map(function (x, i) { return '  ' + (i + 1) + '. ' + x.name + '：' + nt(x.cost) + '，補後最高缺錢機率 ' + pct(x.pAfter) + (x.feasible ? '' : '（金額不足）'); }).join('\n') : '  無') + '\n\n' +
      '四、擔保與既有往來\n  · 廠房估值 ' + fmt(c.propValue) + ' 萬，房貸 ' + fmt(c.mortgage) + ' 萬，可擔保餘值約 ' + fmt(c.propValue * 0.7 - c.mortgage) + ' 萬\n  · 既有額度 ' + c.creditLimit + ' 萬，已動用 ' + c.creditUsed + ' 萬，利率 ' + c.creditRate + '%\n  · 存款：活存 ' + c.cash + '、定存 ' + c.td + '、貨幣基金 ' + c.mmf + '、美元 ' + c.usd + '（萬）\n\n' +
      '五、資金配置建議（企業 KYC：' + o.plan.risk.label + '型，上限 RR' + o.plan.risk.cap + '）\n' + (o.plan.moves.map(function (m) { return '  · ' + m.from + ' → ' + m.to + ' ' + m.amt + ' 萬'; }).join('\n') || '  · 維持') + '\n\n' +
      '六、待補文件：近 12 個月銀行對帳單、應收帳款明細（含發票號碼供重複融資檢查）、最近兩年 401 報表、' + (best && best.key === 'factor' ? '買方對帳確認書' : '擔保品鑑價') + '\n' +
      '※ 模擬試算，非授信決定；需經徵信與授信審查。';
  }
  function memo() {
    var o = OUT, f = facts();
    return '【RM 會談摘要】' + new Date().toLocaleDateString('zh-TW') + ' · ' + S.persona + '\n' +
      '1. 客戶關切：' + f.首次發薪日 + ' 發薪與年終獎金、設備頭期款的資金調度。\n' +
      '2. 我方發現：' + f.最弱買方 + ' 10 月營收年增 ' + f.最弱買方年增率 + '（公開資料），模型推估晚付＋砍單，缺口日 ' + f.缺口日 + '，P10 最壞缺 ' + f.P10最壞缺口萬 + ' 萬；' + (o.excel.firstGap < 0 ? 'Excel 平均法看不到。' : 'Excel 平均法到 ' + o.excel.weeks[o.excel.firstGap].label + ' 才看到（晚 ' + o.earlierWeeks + ' 週）。') + '\n' +
      '3. 配置建議：' + (f.建議搬動.join('；') || '維持') + '。營運水位 ' + f.營運水位萬 + ' 萬、預備水位 ' + f.預備水位萬 + ' 萬。\n' +
      '4. 融資建議：' + f.建議融資 + '，補後缺錢機率 ' + f.補後缺錢機率 + '。\n' +
      '5. 商品適合度：企業 KYC ' + o.plan.risk.label + '型，' + S.shelf.filter(function (p) { return p.rr > o.plan.risk.cap; }).map(function (p) { return p.name; }).join('、') + ' 超過上限未推薦。\n' +
      '6. 後續：12/10 前 11 月營收公告後自動重算；客戶同意後送徵信。';
  }
  $('#packBtn').onclick = function () { $('#packOut').textContent = pack(); };
  $('#memoBtn').onclick = function () { $('#packOut').textContent = memo(); };
  $('#copyBtn').onclick = function () { var t = $('#packOut').textContent; if (navigator.clipboard && t) navigator.clipboard.writeText(t); this.textContent = '已複製'; var b = this; setTimeout(function () { b.textContent = '複製'; }, 1200); };

  /* ---------------- verify ---------------- */
  $('#seed').value = S.seed;
  $('#seed').addEventListener('input', function () { S.seed = +this.value || 1; schedule(); });
  $('#zeroVol').addEventListener('change', function () { S.zeroVol = this.checked; schedule(); });
  $('#testBtn').onclick = function () { var t = E.selfTest(input()); $('#testOut').textContent = (t.ok ? '全部通過 [PASS]' : '有項目未通過 [FAIL]') + '\n' + t.text; };
  $('#csvBtn').onclick = function () {
    var r = OUT.res, ex = OUT.excel, lines = ['week,start,p10,p50,p90,prob_negative,excel_avg'];
    r.weeks.forEach(function (x, i) { lines.push([i + 1, E.ymd(i * 7), x.p10.toFixed(2), x.p50.toFixed(2), x.p90.toFixed(2), x.pNeg.toFixed(4), ex.weeks[i].p50.toFixed(2)].join(',')); });
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv' })); a.download = 'radar-52weeks-seed' + S.seed + '.csv'; a.click();
  };
  function drawRaw() {
    var m = TW.meta;
    $('#rawData').innerHTML = '<b>資料來源：</b>' + esc(m.source) + '<br>資料月份 ' + m.dataMonth.slice(0, 3) + ' 年 ' + m.dataMonth.slice(3) + ' 月 · 公告 ' + m.published + ' · 擷取 ' + m.fetched + ' · ' + m.count + ' 家 · 單位：' + esc(m.unit) + '<br>' + esc(m.verify) +
      '<table><tr><th>代號</th><th>公司</th><th>10 月營收</th><th>去年同月</th><th>月增%</th><th>年增%</th><th>累計年增%</th></tr>' +
      S.buyers.map(function (b) { var r = byCode[b.code]; return '<tr><td>' + r.code + '</td><td>' + esc(r.name) + '</td><td>' + fmt(r.rev) + '</td><td>' + fmt(r.lastYear) + '</td><td>' + r.mom + '</td><td>' + r.yoy + '</td><td>' + r.cumYoy + '</td></tr>'; }).join('') + '</table>';
  }

  /* ---------------- auto demo ---------------- */
  var demoRun = false;
  function cap(t, sub) { var c = $('#caption'); c.hidden = false; c.innerHTML = t + (sub ? '<small>' + sub + '</small>' : ''); }
  function spot(sel) { $$('.spot').forEach(function (e) { e.classList.remove('spot'); }); if (!sel) return; var el = $(sel); if (el) { el.classList.add('spot'); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }
  var wait = function (ms) { return new Promise(function (res) { setTimeout(res, ms); }); };
  async function demo() {
    if (demoRun) { demoRun = false; return; }
    demoRun = true; $('#demoBtn').textContent = '■ 停止示範';
    var wb = OUT.inp.buyers.slice().sort(function (a, b) { return a.yoy - b.yoy; })[0], base0 = OUT;
    var steps = [
      [null, '這是 DEMO-大里精密：35 人的 CNC 零件廠，客戶都是上市公司。', '虛構企業 · 上市公司營收為真實公開資料', function () { window.scrollTo({ top: 0, behavior: 'smooth' }); }],
      ['#hero', '先講結論：' + (OUT.res.firstGap >= 0 ? OUT.res.weeks[OUT.res.firstGap].label + ' 起活存可能不夠，' + (OUT.plan.moves.length ? '先搬 ' + fmt(OUT.plan.moves.reduce(function (t, m) { return t + m.amt; }, 0)) + ' 萬、' : '') + '缺錢機率 ' + pct(OUT.res.maxPNeg) + ' → ' + pct(OUT.after.maxPNeg) + '。' : '一年內不缺錢，閒錢照水位去賺利息。'), '上面一行是「發生什麼事」，下面一行是「怎麼做」'],
      ['#boxBuyers', '原因在這：' + wb.name + ' 10 月營收年增 ' + wb.yoy.toFixed(1) + '%——這是 TWSE 公開資料，評審可以去公開資訊觀測站查。', '● 紅：年增 < −20%　● 黃：< 0　● 綠：≥ 0'],
      ['#secNow', '① 你的錢現在在哪：' + (OUT.plan.cur.cash < OUT.plan.op ? '活存太薄，錢鎖在定存、美元和基金。' : '活存放太多，閒錢沒在賺利息。'), '現在 vs 建議，一眼看出差在哪'],
      ['#secTiers', '② 三個水位：營運水位放活存、預備水位放貨幣基金、閒置的才去賺利息。', '每個數字都來自 1,000 條情境的 P10'],
      ['#secGap', '③ 缺口怎麼補：同一把 NT$ 尺比較銀行方案，連民間借貸也列出來當對照。', '每個方案都重跑模擬，看補完後的缺錢機率'],
      ['#secWeeks', '④ 未來 13 週怎麼排：發薪、年終、備料哪一週最危險，下個月先做這 3 件事。', '紅色 = 那週錢不夠的機率高'],
      ['#secEvidence', '⑤ 證據：' + (OUT.excel.firstGap < 0 ? 'Excel 平均法（虛線）一路沒事' : 'Excel 平均法（虛線）要到 ' + OUT.excel.weeks[OUT.excel.firstGap].label + ' 才跌破 0') + '，模型的 P10（紅線）' + (OUT.res.firstGap >= 0 ? OUT.res.weeks[OUT.res.firstGap].label + ' 就跌破 0。' : '也沒跌破 0。'), '提早發現，才來得及低成本處理'],
      ['#boxGrowth', '試試看：如果景氣下滑、自己的營收往下走…', '拖曳曲線，右邊即時重算', function () { setPreset('down'); }],
      ['#hero', function () { var a = Math.round(-base0.res.worstP10), b = Math.round(-OUT.res.worstP10), mv = OUT.plan.moves.reduce(function (t, m) { return t + m.amt; }, 0);
        return '景氣下滑：最壞缺口 ' + fmt(a) + ' → ' + fmt(b) + ' 萬，處方改成搬 ' + fmt(mv) + ' 萬、融資 ' + fmt(OUT.rem.gap || 0) + ' 萬。' + (b < a ? '訂單少、原料也少買，短期現金反而鬆一點——但一年後營收變少。' : '');
      }, '每個輸入一改，整套配置和融資都重算', null, 5200],
      ['#boxGrowth', '換回「接大單成長」的情境。', '', function () { setPreset('grow'); }],
      ['#secAI', '白話說明給老闆聽——只能用上面算出來的數字，不會自己編。', 'LLM 不可用時，自動用由數字產生的範本', function () { $('#aiBtn').click(); }],
      ['#secRM', '切到 RM 模式：商品架有適合度檢查，超過 KYC 上限的商品直接被擋下。', '主推商品優先，不適合的不會出現在建議裡', function () { $('#rmMode').checked = true; $('#secRM').hidden = false; drawShelf(); }],
      ['#secRM', '一鍵產生授信前置包，RM 不用再一份份整理文件。', '', function () { $('#packBtn').click(); }],
      ['#secVerify', '最後，所有數字都能自己驗算：固定種子、零波動檢查、下載 CSV。', '', function () { $('#testBtn').click(); }],
      [null, '週轉雷達 2.0：用客戶的公開營收，提早看見缺口，告訴你錢該怎麼放。', '示範銀行 · 模擬試算，非投資或授信建議', function () { $('#rmMode').checked = false; $('#secRM').hidden = true; window.scrollTo({ top: 0, behavior: 'smooth' }); }]
    ];
    for (var i = 0; i < steps.length && demoRun; i++) {
      var s = steps[i]; if (s[3]) s[3](); await wait(s[3] ? 450 : 0);
      spot(s[0]); cap(typeof s[1] === 'function' ? s[1]() : s[1], s[2]); await wait(s[4] || 5200);
    }
    spot(null); $('#caption').hidden = true; demoRun = false; $('#demoBtn').textContent = '▶ 自動示範';
  }
  $('#demoBtn').onclick = demo;

  /* ---------------- init ---------------- */
  S.buyers.forEach(function (b) { if (!byCode[b.code]) throw new Error('buyer not in TWSE data: ' + b.code); });
  drawBuyers(); drawGrowth(); drawEvents(); drawRisk(); drawParams(); drawRaw(); $$('[data-preset="grow"]')[0].classList.add('on');
  var _rb = drawBuyers; drawBuyers = function () { _rb(); drawRaw(); };
  compute();
  window.Radar = { S: S, out: function () { return OUT; }, compute: compute };
})();
