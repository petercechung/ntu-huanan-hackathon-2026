/* 車手雷達 MuleRadar — UI、視角知識模型、Demo 模式 */
(function () {
  'use strict';
  var MR = window.MR, D = window.MR_DATA;
  MR.idx();
  var $ = function (s) { return document.querySelector(s); };
  var BANKS = ['A', 'B', 'C'];
  var LANE = { A: [0, 320], B: [320, 640], C: [640, 960] };
  var BUS_Y = 66;
  var NOW = D.scenario.nowMin;
  var FULL = MR.traceCase(); // 只用於「上帝視角」與評估比較
  var RING = D.accounts.filter(function (a) { return a.role !== 'watch'; });
  var ALONE = RING.filter(function (a) { return MR.score(a.id).local >= MR.THRESH.alert; });
  var SLEEPERS = RING.length - FULL.trail.length;
  var MAN90 = MR.simulateRace(FULL, { A: NOW + 8, B: NOW + 90, C: NOW + 90 }).recoverable;
  var STEPS = [
    { id: 'intake', n: '1', label: '收件' },
    { id: 'trace', n: '2', label: '逐跳追蹤' },
    { id: 'psi', n: '3', label: '盲比對找同夥' },
    { id: 'flag', n: '4', label: '核准與通報草稿' },
    { id: 'eval', n: '5', label: '整體成效與公平性' },
    { id: 'lab', n: '◆', label: 'PSI 實驗室', extra: true }
  ];
  var S;
  function fresh() {
    return { step: 'intake', viewer: 'A', tracedBanks: {}, traceDone: false, traceRunning: false, trace: null,
      bus: [], psi: null, psiRunning: false, psiLog: [], approved: { A: false, B: false, C: false }, via: 'direct',
      delay: 90, llm: false, audit: [], bytes: 0, points: 0, clock: NOW, pLink: 0.6, seed: 20261204, lab: null, flashKpi: false };
  }
  S = fresh();
  S.audit.push({ t: NOW, lv: 'L1', who: '示範銀行', what: '收到 165／財金跨行通報 ' + D.scenario.caseId + '，建立案件' });

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function bankName(b) { return b === '165' ? '165／財金通報' : D.banks[b].name; }
  function bankShort(b) { return b === '165' ? '165' : D.banks[b].short; }
  function laneMid(b) { return b === '165' ? 16 : (LANE[b][0] + LANE[b][1]) / 2; }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function pct(a, b) { return Math.round(a / b * 100); }

  // ---------- 知識模型：誰知道什麼 ----------
  function isTrail(id) { return S.trace && S.trace.trail.indexOf(id) >= 0 && S.tracedBanks[MR.bankOf(id)]; }
  function psiHit(id) { return S.psi && S.psi.hits[id]; }
  function watchList(bank) {
    return D.accounts.filter(function (a) {
      if (a.bank !== bank) return false;
      if (S.trace && S.trace.trail.indexOf(a.id) >= 0) return false;
      return MR.score(a.id).local >= MR.THRESH.watch;
    }).map(function (a) { return a.id; });
  }
  function ringEdges() { return D.ledger.filter(function (t) { return FULL.edgeTaint[t.id] != null; }); }
  function edgeRevealed(t) {
    var fb = MR.bankOf(t.from);
    if (t.from === 'victim') return !!S.tracedBanks.A;
    return !!S.tracedBanks[fb];
  }

  function model(v) {
    var nodes = {}, edges = [], laneNotes = {}, links = [];
    var god = v === 'GOD';
    function addNode(id, extra) { if (!nodes[id]) nodes[id] = Object.assign({ id: id }, MR.node(id), extra || {}); }
    ringEdges().forEach(function (t) {
      var rev = edgeRevealed(t);
      var involves = MR.bankOf(t.from) === v || MR.bankOf(t.to) === v;
      var show = god || (involves && S.tracedBanks[v]) || (t.id === D.scenario.notice.txId && v === 'A');
      if (!show) return;
      edges.push({ t: t, dim: god && !rev, taint: FULL.edgeTaint[t.id] });
      addNode(t.from); addNode(t.to);
    });
    if (god) {
      D.accounts.forEach(function (a) { addNode(a.id); });
      D.sinks.forEach(function (s) { addNode(s.id); });
      addNode('victim');
      if (S.psi) {
        S.psi.pairs.forEach(function (p) { links.push(p); });
      }
    } else {
      D.accounts.forEach(function (a) {
        if (a.bank !== v) return;
        if (isTrail(a.id) || watchList(v).indexOf(a.id) >= 0) addNode(a.id);
      });
      BANKS.forEach(function (b) {
        if (b === v) return;
        var st = S.bus.filter(function (m) { return m.type === 'CASE_STATUS' && m.from === b && m.to === v; })[0];
        laneNotes[b] = st ? st.payload : null;
      });
    }
    Object.keys(nodes).forEach(function (id) { nodes[id].st = nodeState(nodes[id], v); });
    return { nodes: nodes, edges: edges, laneNotes: laneNotes, links: links, god: god };
  }

  function nodeState(n, v) {
    var god = v === 'GOD';
    if (n.kind === 'victim') return 'victim';
    if (n.kind === 'sink') return 'sink';
    var own = god || n.bank === v;
    if (!own) return 'foreign';
    if (isTrail(n.id)) return S.approved[n.bank] ? 'trail-frozen' : 'trail';
    if (psiHit(n.id)) return S.approved[n.bank] ? 'hit-frozen' : 'hit';
    if (god && n.role === 'trail') return 'pending';
    if (god && n.role === 'sleeper') return 'sleeper';
    if (n.id === D.scenario.notice.to) return 'notice';
    return 'watch';
  }

  // ---------- 圖 ----------
  var ST = {
    trail: { fill: '#fff1e3', stroke: '#d0612b', w: 2.5 },
    'trail-frozen': { fill: '#fff1e3', stroke: '#1b2330', w: 3 },
    hit: { fill: '#fde3e3', stroke: '#d23f3f', w: 3 },
    'hit-frozen': { fill: '#fde3e3', stroke: '#1b2330', w: 3 },
    notice: { fill: '#fff1e3', stroke: '#d0612b', w: 2.5 },
    watch: { fill: '#ffffff', stroke: '#a9b3c4', w: 1.6 },
    sleeper: { fill: '#f6f0ff', stroke: '#7a4cc2', w: 1.8, dash: '4 3' },
    pending: { fill: '#f4f6f9', stroke: '#b9c1cf', w: 1.6, dash: '4 3' },
    foreign: { fill: '#ffffff', stroke: '#8792a6', w: 1.6, dash: '3 3' }
  };

  function curve(a, b, bend, lt) {
    var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, dx = b.x - a.x, dy = b.y - a.y, len = Math.sqrt(dx * dx + dy * dy) || 1;
    var cx = mx - dy / len * bend, cy = my + dx / len * bend, t = lt == null ? 0.5 : lt, u = 1 - t;
    return { d: 'M' + a.x + ',' + a.y + ' Q' + cx + ',' + cy + ' ' + b.x + ',' + b.y, lx: u * u * a.x + 2 * u * t * cx + t * t * b.x, ly: u * u * a.y + 2 * u * t * cy + t * t * b.y };
  }
  function shorten(a, b, ra, rb) {
    var dx = b.x - a.x, dy = b.y - a.y, l = Math.sqrt(dx * dx + dy * dy) || 1;
    return [{ x: a.x + dx / l * ra, y: a.y + dy / l * ra }, { x: b.x - dx / l * rb, y: b.y - dy / l * rb }];
  }
  function radius(n) { return n.kind === 'sink' ? 26 : n.kind === 'victim' ? 42 : 17; }

  function renderGraph() {
    var v = S.viewer, M = model(v), h = [];
    h.push('<defs><marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth="11" markerHeight="11" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#d0612b"/></marker>' +
      '<marker id="arrD" viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth="11" markerHeight="11" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#c9d0db"/></marker>' +
      '<marker id="arrC" viewBox="0 0 10 10" refX="8" refY="5" markerUnits="userSpaceOnUse" markerWidth="11" markerHeight="11" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#c97c0c"/></marker></defs>');
    // lanes
    BANKS.forEach(function (b, i) {
      var x0 = LANE[b][0], bk = D.banks[b];
      var active = M.god || b === v;
      h.push('<rect x="' + x0 + '" y="0" width="320" height="560" fill="' + (active ? (i % 2 ? '#f7f9fc' : '#fbfcfe') : '#f1f3f7') + '"/>');
      if (i) h.push('<line x1="' + x0 + '" y1="0" x2="' + x0 + '" y2="560" stroke="#dfe4ec" stroke-width="1.5" stroke-dasharray="6 5"/>');
      h.push('<rect x="' + (x0 + 10) + '" y="10" width="300" height="34" rx="8" fill="#fff" stroke="' + bk.color + '" stroke-opacity=".35"/>');
      h.push('<circle cx="' + (x0 + 26) + '" cy="27" r="5" fill="' + bk.color + '"/>');
      h.push('<text x="' + (x0 + 38) + '" y="31" class="lane-h" fill="' + bk.color + '">' + esc(bk.name) + (b === 'A' ? '（本行）' : '') + '</text>');
      h.push('<text x="' + (x0 + 300) + '" y="31" class="lane-s" text-anchor="end">' + bk.code + ' · ' + (S.tracedBanks[b] ? '已追蹤' : '待命') + '</text>');
    });
    // bus
    h.push('<line x1="0" y1="' + BUS_Y + '" x2="960" y2="' + BUS_Y + '" stroke="#c9d3e6" stroke-width="2" stroke-dasharray="2 4"/>');
    h.push('<text x="954" y="' + (BUS_Y - 5) + '" class="lane-s" text-anchor="end">可稽核訊息匯流排' + (S.via === 'fisc' ? '（經財金中繼）' : '（銀行直連）') + '</text>');
    if (S.via === 'fisc') h.push('<rect x="452" y="' + (BUS_Y - 9) + '" width="56" height="18" rx="9" fill="#101828"/><text x="480" y="' + (BUS_Y + 4) + '" font-size="10" fill="#fff" text-anchor="middle">財金中繼</text>');
    // lane notes (bank view, other lanes)
    if (!M.god) {
      BANKS.forEach(function (b) {
        if (b === v) return;
        var x0 = LANE[b][0], p = M.laneNotes[b];
        var y = 410;
        h.push('<g class="sum-box"><rect x="' + (x0 + 30) + '" y="' + (y - 34) + '" width="260" height="' + (p ? 92 : 56) + '" rx="10" fill="#fff" stroke="#dfe4ec"/>');
        h.push('<text x="' + (x0 + 160) + '" y="' + (y - 12) + '" text-anchor="middle" fill="#8792a6" font-size="12">' + esc(D.banks[b].short) + '內部帳本 · ' + (v === 'A' ? '本行' : D.banks[v].short) + '不可見</text>');
        if (p) {
          h.push('<text x="' + (x0 + 160) + '" y="' + (y + 10) + '" text-anchor="middle" fill="#1d8f62" font-size="12" font-weight="700">收到回報（僅彙總）</text>');
          h.push('<text x="' + (x0 + 160) + '" y="' + (y + 28) + '" text-anchor="middle" fill="#465266" font-size="11.5">追蹤 ' + p.trail_accounts + ' 帳戶 · 可圈存 ' + MR.ntd(p.holdable) + '</text>');
          h.push('<text x="' + (x0 + 160) + '" y="' + (y + 46) + '" text-anchor="middle" fill="#465266" font-size="11.5">已流出 ' + MR.ntd(p.cashed_out) + '</text>');
        } else {
          h.push('<text x="' + (x0 + 160) + '" y="' + (y + 8) + '" text-anchor="middle" fill="#b0b8c6" font-size="11">（只看得到轉帳電文上的對方帳號）</text>');
        }
        h.push('</g>');
      });
    } else {
      h.push('<rect x="250" y="530" width="460" height="22" rx="11" fill="#2b2140"/><text x="480" y="545" text-anchor="middle" class="god-banner" fill="#fff">上帝視角（僅供展示）：真實環境中沒有任何一方看得到這張圖</text>');
    }
    // edges
    var nodes = M.nodes;
    M.edges.forEach(function (e) {
      var a = nodes[e.t.from], b = nodes[e.t.to];
      if (!a || !b) return;
      var sinkEdge = b.kind === 'sink';
      var pts = shorten(a, b, radius(a) + 2, radius(b) + 6);
      var ddx = pts[1].x - pts[0].x, ddy = pts[1].y - pts[0].y, len = Math.sqrt(ddx * ddx + ddy * ddy);
      var c = curve(pts[0], pts[1], Math.abs(ddx) < 40 || e.t.from === 'victim' ? 0 : -(ddx > 0 ? 1 : -1) * 0.08 * len, sinkEdge ? 0.55 : 0.42);
      var w = 1.2 + 4.5 * Math.sqrt(e.taint / 850000);
      var col = e.dim ? '#c9d0db' : sinkEdge ? '#c97c0c' : '#d0612b';
      h.push('<path d="' + c.d + '" fill="none" stroke="' + col + '" stroke-width="' + w.toFixed(1) + '" stroke-linecap="round"' + (sinkEdge ? ' stroke-dasharray="6 4"' : '') + ' marker-end="url(#' + (e.dim ? 'arrD' : sinkEdge ? 'arrC' : 'arr') + ')" opacity="' + (e.dim ? .8 : .9) + '"/>');
      if (!e.dim) {
        var lbl = e.t.ts + ' · ' + MR.wan(e.taint);
        var lw = lbl.length * 6.2 + 8;
        h.push('<rect x="' + (c.lx - lw / 2) + '" y="' + (c.ly - 9) + '" width="' + lw + '" height="16" rx="4" class="e-bg" opacity=".92"/>');
        h.push('<text x="' + c.lx + '" y="' + (c.ly + 3) + '" text-anchor="middle" class="e-label">' + lbl + '</text>');
      }
    });
    // psi links (god only)
    M.links.forEach(function (p) {
      var a = nodes[p.acct], b = nodes[p.peer];
      if (!a || !b) return;
      var c = curve(a, b, -40, 0.16);
      h.push('<path d="' + c.d + '" fill="none" stroke="#d23f3f" stroke-width="1.6" stroke-dasharray="3 4" opacity=".75"/>');
      h.push('<rect x="' + (c.lx - 30) + '" y="' + (c.ly - 9) + '" width="60" height="16" rx="8" fill="#d23f3f"/><text x="' + c.lx + '" y="' + (c.ly + 3) + '" text-anchor="middle" font-size="10" fill="#fff" font-weight="700">' + esc(p.kind) + '</text>');
    });
    // nodes
    Object.keys(nodes).forEach(function (id) {
      var n = nodes[id];
      if (n.kind === 'ext') return;
      if (n.kind === 'sink') {
        h.push('<g><rect x="' + (n.x - 46) + '" y="' + (n.y - 13) + '" width="92" height="26" rx="13" fill="#fdf4e4" stroke="#e7b864"/>' +
          '<text x="' + n.x + '" y="' + (n.y + 4) + '" text-anchor="middle" font-size="11" fill="#8a5508" font-weight="700">' + esc(n.label) + '</text></g>');
        return;
      }
      if (n.kind === 'victim') {
        h.push('<g><rect x="' + (n.x - 54) + '" y="' + (n.y - 17) + '" width="108" height="34" rx="8" fill="#fff" stroke="#8792a6"/>' +
          '<text x="' + n.x + '" y="' + (n.y - 1) + '" text-anchor="middle" font-size="11" font-weight="700" fill="#18202c">被害人 ' + esc(n.holder) + '</text>' +
          '<text x="' + n.x + '" y="' + (n.y + 11) + '" text-anchor="middle" font-size="9.5" fill="#8792a6">他行客戶 · 14:02 匯出</text></g>');
        return;
      }
      var s = ST[n.st] || ST.watch, r = 17;
      var g = '<g>';
      if (n.st === 'hit') g += '<circle cx="' + n.x + '" cy="' + n.y + '" r="18" fill="none" stroke="#d23f3f" stroke-width="2" class="pulse"/>';
      g += '<circle cx="' + n.x + '" cy="' + n.y + '" r="' + r + '" fill="' + s.fill + '" stroke="' + s.stroke + '" stroke-width="' + s.w + '"' + (s.dash ? ' stroke-dasharray="' + s.dash + '"' : '') + '/>';
      var glyph = n.st === 'foreign' ? '?' : (n.st.indexOf('frozen') >= 0 ? '鎖' : (n.st === 'trail' || n.st === 'notice') ? '$' : n.st === 'hit' ? '!' : n.st === 'sleeper' ? '…' : '');
      if (n.st === 'watch' || n.st === 'pending') glyph = String(MR.score(n.id).local);
      g += '<text x="' + n.x + '" y="' + (n.y + 4) + '" text-anchor="middle" font-size="' + (glyph.length > 1 ? 10.5 : 12) + '" font-weight="800" fill="' + s.stroke + '">' + glyph + '</text>';
      var label = n.st === 'foreign' ? D.banks[n.bank].short + '帳戶' : n.holder;
      var sub = n.st === 'foreign' ? '…' + n.no.slice(-3) + '（電文可見）' :
        n.st === 'hit' || n.st === 'hit-frozen' ? (n.st === 'hit' ? '命中：' : '已預先設控 · ') + psiHit(n.id).kind :
        n.st === 'sleeper' ? '同夥（尚未被發現）' :
        n.st === 'pending' ? '金流帳戶（未追蹤）' :
        n.st === 'trail-frozen' ? '已圈存 ' + MR.wan(S.trace.taintNow[n.id]) :
        n.st === 'trail' ? '網內 ' + MR.wan(S.trace.taintNow[n.id]) :
        n.st === 'notice' ? '收款帳戶 · 待追蹤' : '觀察名單 · 未達門檻';
      g += '<text x="' + n.x + '" y="' + (n.y + r + 14) + '" text-anchor="middle" class="n-label">' + esc(label) + '</text>';
      g += '<text x="' + n.x + '" y="' + (n.y + r + 26) + '" text-anchor="middle" class="n-sub"' + (n.st.indexOf('hit') === 0 ? ' fill="#d23f3f" style="fill:#d23f3f;font-weight:700"' : '') + '>' + esc(sub) + '</text>';
      g += '</g>';
      h.push(g);
    });
    h.push('<g id="fly"></g>');
    $('#graph').innerHTML = h.join('');

    var who = v === 'GOD' ? '上帝視角' : D.banks[v].name;
    $('#stageTitle').textContent = '案件 ' + D.scenario.caseId + ' · ' + who;
    $('#stageSub').textContent = v === 'GOD'
      ? '把三家銀行的資料攤在一起只為了讓你看懂；系統實際上每家只看得到自己那一欄。'
      : '只顯示 ' + D.banks[v].name + ' 自己的帳戶、自己的交易，以及透過匯流排收到的訊息。其他欄位是灰的，因為真的不知道。';
    renderLegend(v);
  }

  function renderLegend(v) {
    var items = [
      ['#d0612b', '#fff1e3', '金流帳戶（可圈存）'],
      ['#a9b3c4', '#fff', '觀察名單（數字＝本行分數）'],
      ['#d23f3f', '#fde3e3', '盲比對命中'],
      ['#1b2330', '#fff1e3', '已核准圈存／設控']
    ];
    if (v === 'GOD') items.push(['#7a4cc2', '#f6f0ff', '同夥（無人知道）']);
    else items.push(['#8792a6', '#fff', '他行帳戶（僅電文帳號）']);
    $('#legend').innerHTML = items.map(function (i) { return '<span><i style="border-color:' + i[0] + ';background:' + i[1] + '"></i>' + i[2] + '</span>'; }).join('') +
      '<span><i style="border-color:#c97c0c;background:#fdf4e4;border-radius:3px"></i>出金點（已流出）</span><span class="muted">線寬＝汙染金額 · 標籤＝時間・金額</span>';
  }

  // 飛行訊息動畫
  function fly(from, to, color, label, fast) {
    if (fast) return Promise.resolve();
    var g = document.getElementById('fly');
    if (!g) return Promise.resolve();
    var x0 = laneMid(from), x1 = laneMid(to), viaF = S.via === 'fisc' && from !== '165';
    var ns = 'http://www.w3.org/2000/svg';
    var c = document.createElementNS(ns, 'circle'); c.setAttribute('r', 7); c.setAttribute('fill', color); c.setAttribute('stroke', '#fff'); c.setAttribute('stroke-width', 2);
    var t = document.createElementNS(ns, 'text'); t.setAttribute('font-size', 10); t.setAttribute('font-weight', 700); t.setAttribute('fill', color); t.setAttribute('text-anchor', 'middle'); t.textContent = label;
    g.appendChild(c); g.appendChild(t);
    var dur = 750, st = performance.now();
    return new Promise(function (res) {
      var finished = false;
      function done() { if (finished) return; finished = true; c.remove(); t.remove(); res(); }
      setTimeout(done, dur + 150); // 背景分頁 rAF 暫停時的保險
      function f(now) {
        var k = Math.min(1, (now - st) / dur), e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        var x = x0 + (x1 - x0) * e, y = BUS_Y - Math.sin(Math.PI * e) * (viaF ? 8 : 22);
        if (viaF) { x = k < .5 ? x0 + (480 - x0) * (e * 2 > 1 ? 1 : e * 2) : 480 + (x1 - 480) * Math.max(0, e * 2 - 1); }
        c.setAttribute('cx', x); c.setAttribute('cy', y); t.setAttribute('x', x); t.setAttribute('y', y - 11);
        if (k < 1 && !finished) requestAnimationFrame(f); else done();
      }
      requestAnimationFrame(f);
    });
  }

  // ---------- KPI ----------
  function renderKpis() {
    var tr = S.trace, done = S.traceDone;
    var found = (done ? S.trace.trail.length : 0) + (S.psi ? Object.keys(S.psi.hits).length : 0);
    var prevented = S.psi ? Object.keys(S.psi.hits).filter(function (id) { return S.approved[MR.bankOf(id)]; }).length : 0;
    var frozen = BANKS.every(function (b) { return S.approved[b]; });
    var h = '';
    h += '<div class="kpi hero' + (S.flashKpi ? ' flash' : '') + '"><div class="k">' + (frozen ? '已圈存（攔回）' : '仍在網內・可圈存') + '</div><div class="v' + (done ? '' : ' dim') + '">' + (done ? MR.ntd(tr.holdable) : '—') + '</div><div class="s">' +
      (done ? '占被害金額 ' + pct(tr.holdable, D.scenario.notice.amount) + '%　已流出 ' + MR.ntd(tr.cashedOut) : '按「逐跳追蹤」後計算') + '</div></div>';
    h += '<div class="kpi"><div class="k">已找出的車手帳戶</div><div class="v' + (found ? '' : ' dim') + '">' + (found || '—') + '</div><div class="s">' +
      (done ? '金流 ' + tr.trail.length + ' · 盲比對 ' + (S.psi ? Object.keys(S.psi.hits).length : '—') + '　<span class="muted">（單行規則只抓到 ' + ALONE.length + '）</span>' : '單行規則只抓到 ' + ALONE.length + ' 個') + '</div></div>';
    h += '<div class="kpi' + (prevented ? ' good' : '') + '"><div class="k">預先設控（擋下一位被害人）</div><div class="v' + (prevented ? '' : ' dim') + '">' + (prevented || '—') + '</div><div class="s">尚未用過的同夥帳戶 · 需分析師核准</div></div>';
    h += '<div class="kpi"><div class="k">非交集資料揭露</div><div class="v' + (S.psi ? '' : ' dim') + '">' + (S.psi ? '0 筆' : '—') + '</div><div class="s">匯流排 ' + (S.bytes / 1024).toFixed(1) + ' KB · ' + S.points + ' 個盲化點</div></div>';
    $('#kpis').innerHTML = h;
    S.flashKpi = false;
    $('#clock').textContent = MR.fmtMin(S.clock);
  }

  // ---------- 步驟列與視角 ----------
  function renderSteps() {
    var order = STEPS.map(function (s) { return s.id; });
    var cur = order.indexOf(S.step);
    $('#steps').innerHTML = STEPS.map(function (s, i) {
      var done = !s.extra && i < cur && cur < 5;
      return '<button class="step' + (s.id === S.step ? ' on' : '') + (done ? ' done' : '') + (s.extra ? ' extra' : '') + '" data-step="' + s.id + '"><span class="n">' + (done ? '✓' : s.n) + '</span>' + s.label + '</button>';
    }).join('');
  }
  function renderViewer() {
    var opts = [['A', '示範銀行（本行）'], ['B', '乙銀行'], ['C', '丙銀行'], ['GOD', '上帝視角']];
    $('#viewer').innerHTML = opts.map(function (o) {
      var dot = o[0] === 'GOD' ? '' : '<span class="dot" style="background:' + D.banks[o[0]].color + '"></span>';
      return '<button class="' + (S.viewer === o[0] ? 'on ' : '') + (o[0] === 'GOD' ? 'god' : '') + '" data-viewer="' + o[0] + '">' + dot + o[1] + '</button>';
    }).join('');
  }

  // ---------- 側欄 ----------
  function msgHtml(m) {
    var cls = m.type.indexOf('PSI') === 0 ? ' psi' : m.type === 'CASE_STATUS' ? ' agg' : '';
    var body = m.hex ? '<div class="hexline">' + m.hex.slice(0, 2).map(function (x) { return x.slice(0, 32) + '…'; }).join('<br>') + (m.hex.length > 2 ? '<br>…共 ' + m.hex.length + ' 個 32-byte 點' : '') + '</div>' + (m.note ? '<div class="muted">' + esc(m.note) + '</div>' : '')
      : '<div class="p mono">' + esc(JSON.stringify(m.payload)) + '</div>';
    var route = bankShort(m.from) + ' → ' + (m.via === 'fisc' && m.from !== '165' ? '財金中繼 → ' : '') + bankShort(m.to);
    return '<div class="msg' + cls + '"><div class="h"><span>' + m.type + '　<span class="muted" style="font-weight:500">' + route + '</span></span><span class="b">' + m.bytes + ' B</span></div>' + body + '</div>';
  }
  function busFor(v) {
    return S.bus.filter(function (m) { return v === 'GOD' || m.from === v || m.to === v; });
  }
  function auditHtml() {
    return '<div class="audit">' + S.audit.slice().reverse().map(function (a) {
      return '<div><span class="mono">' + MR.fmtMin(a.t) + '</span><span class="lv ' + a.lv + '">' + a.lv + '</span><span>' + esc(a.who) + '：' + esc(a.what) + '</span></div>';
    }).join('') + '</div>';
  }
  function indCard(id, opts) {
    opts = opts || {};
    var a = MR.node(id), sc = MR.score(id, { psiHit: psiHit(id) ? psiHit(id).evidence : null });
    var hit = sc.score >= MR.THRESH.alert;
    var h = '<div class="acct' + (opts.hl ? ' hit' : '') + '"><div class="acct-h"><div><b>' + esc(a.holder) + '</b> <span class="muted small mono">' + a.no + '</span><div class="small muted">' + D.banks[a.bank].name + ' · 開戶 ' + sc.age + ' 天</div></div>' +
      '<div class="score" style="color:' + (hit ? '#d23f3f' : '#465266') + '">' + sc.score + '<small> / 門檻 ' + MR.THRESH.alert + '</small></div></div>';
    h += '<div class="bar"><div style="width:' + Math.min(100, sc.score) + '%;background:' + (hit ? '#d23f3f' : '#a9b3c4') + '"></div></div>';
    h += '<div class="ind">' + sc.items.filter(function (i) { return opts.all || i.hit; }).map(function (i) {
      return '<span class="ck ' + (i.hit ? 'y' : 'n') + '">' + (i.hit ? '✓' : '·') + '</span><span' + (i.scope === '跨行' ? ' class="x"' : '') + '>' + esc(i.name) + (i.scope === '跨行' ? ' <span class="tag violet">跨行</span>' : '') + '</span><span class="pt">+' + i.got + '</span><span class="ev">' + esc(i.rule) + '｜' + esc(i.ev) + '</span>';
    }).join('') + '</div>';
    if (sc.context) h += '<div class="ctx">分析師參考（不計分）：' + esc(sc.context) + '</div>';
    return h + '</div>';
  }

  function sideIntake() {
    var n = D.scenario.notice, a = MR.node(n.to), sc = MR.score(n.to);
    var h = '<div class="card panel notice"><h3>新通報 <span class="tag red">已過 ' + (NOW - MR.toMin(n.ts)) + ' 分鐘</span></h3>' +
      '<dl class="kv"><dt>來源</dt><dd>' + esc(n.source) + '</dd><dt>案號</dt><dd class="mono">' + D.scenario.caseId + '</dd><dt>被害人</dt><dd>' + n.victim + '（他行客戶）</dd>' +
      '<dt>轉帳時間</dt><dd>' + D.scenario.date + ' ' + n.ts + '</dd><dt>金額</dt><dd style="color:#d23f3f;font-size:16px">' + MR.ntd(n.amount) + '</dd>' +
      '<dt>收款帳戶</dt><dd class="mono">' + a.no + '<br><span style="font-family:inherit">' + a.holder + '（本行）</span></dd><dt>收件時間</dt><dd>' + D.scenario.now + '</dd></dl></div>';
    h += '<div class="card panel"><h3>本行現在知道的 <small>只用本行資料</small></h3>' + indCard(n.to, { hl: true }) +
      '<p class="small">本行看得到錢已經轉去兩家同業和 ATM，但<b>下一跳之後</b>在別家銀行的帳本裡。</p>' +
      '<button class="btn btn-primary btn-block" data-act="go-trace">開始逐跳追蹤 →</button>' +
      '<div class="callout">定位：與既有財金跨行通報／攔阻機制、165 通報管道<b>互補</b>。車手雷達接在通報之後，把「下一跳在哪、還剩多少」在幾秒內算出來，並補上這些管道沒有處理的「手機／裝置比對」。</div></div>';
    return h;
  }

  function raceChart() {
    var tr = S.trace;
    var radar = MR.simulateRace(tr, { A: NOW + 4, B: NOW + 4, C: NOW + 4 });
    var man = MR.simulateRace(tr, { A: NOW + 8, B: NOW + S.delay, C: NOW + S.delay });
    var t0 = NOW, t1 = MR.toMin('17:00'), W = 360, H = 150, pl = 34, pr = 8, pt = 10, pb = 22;
    var maxV = tr.holdable;
    function X(t) { return pl + (t - t0) / (t1 - t0) * (W - pl - pr); }
    function Y(v) { return pt + (1 - v / maxV) * (H - pt - pb); }
    function path(c) { var d = ''; c.forEach(function (p, i) { var prev = c[i - 1]; d += (i ? ' L' + X(p.t).toFixed(1) + ',' + Y(prev.v).toFixed(1) + ' L' : 'M') + X(p.t).toFixed(1) + ',' + Y(p.v).toFixed(1); }); return d; }
    var g = '<svg class="chart-svg" viewBox="0 0 ' + W + ' ' + H + '">';
    [0, .5, 1].forEach(function (k) { g += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + Y(maxV * k) + '" y2="' + Y(maxV * k) + '" stroke="#eef1f6"/><text x="' + (pl - 4) + '" y="' + (Y(maxV * k) + 3) + '" font-size="9" fill="#8792a6" text-anchor="end">' + Math.round(maxV * k / 10000) + '萬</text>'; });
    ['14:47', '15:30', '16:15', '17:00'].forEach(function (s) { var t = MR.toMin(s); g += '<text x="' + X(t) + '" y="' + (H - 6) + '" font-size="9" fill="#8792a6" text-anchor="middle">' + s + '</text>'; });
    g += '<line x1="' + X(NOW + S.delay) + '" x2="' + X(NOW + S.delay) + '" y1="' + pt + '" y2="' + (H - pb) + '" stroke="#c97c0c" stroke-dasharray="3 3"/>';
    g += '<path d="' + path(man.curve) + '" fill="none" stroke="#c97c0c" stroke-width="2.2"/>';
    g += '<path d="' + path(radar.curve) + '" fill="none" stroke="#2453c7" stroke-width="2.6"/>';
    g += '</svg>';
    return { svg: g, radar: radar, man: man };
  }

  function raceBody() {
    var rc = raceChart();
    return rc.svg +
      '<div class="row small" style="justify-content:space-between"><span><b style="color:#2453c7">━ 車手雷達</b> 通報後 4 分鐘全部圈存</span><b style="color:#2453c7">' + MR.ntd(rc.radar.recoverable) + '</b></div>' +
      '<div class="row small" style="justify-content:space-between"><span><b style="color:#c97c0c">━ 逐行人工聯繫</b> 本行 8 分鐘、同業 ' + S.delay + ' 分鐘（假設）</span><b style="color:#c97c0c">' + MR.ntd(rc.man.recoverable) + '</b></div>';
  }

  function sideTrace() {
    var v = S.viewer, h = '<div class="card panel"><h3>逐跳追蹤 <small>時序追蹤 ＋ 汙染金額守恆</small></h3>' +
      '<p class="small">每家銀行只在<b>自己的帳本</b>上跑時序追蹤（只追入帳<b>之後</b>的轉出，混入的無關款項按比例稀釋）。往下一家只傳 <span class="mono">帳號、時間、金額、汙染金額</span>——這些欄位原本就在跨行轉帳電文裡。</p>' +
      '<div class="seg" data-seg="via"><button data-via="direct" class="' + (S.via === 'direct' ? 'on' : '') + '"' + (S.traceRunning || S.traceDone ? ' disabled' : '') + '>銀行間直連</button><button data-via="fisc" class="' + (S.via === 'fisc' ? 'on' : '') + '"' + (S.traceRunning || S.traceDone ? ' disabled' : '') + '>經財金中繼（半誠實中繼）</button></div>';
    if (!S.traceDone) h += '<button class="btn btn-primary btn-block" data-act="run-trace"' + (S.traceRunning ? ' disabled' : '') + '>' + (S.traceRunning ? '追蹤中…' : '▶ 執行逐跳追蹤') + '</button>';
    else h += '<div class="callout ok">完成：3 家銀行、' + S.bus.filter(function (m) { return m.type !== 'CASE_NOTICE'; }).length + ' 則訊息、乙銀行跑了 ' + S.trace.rounds.B + ' 輪（丙銀行又把錢轉回乙）。</div>';
    h += '</div>';
    // per bank
    h += '<div class="card panel"><h3>各行追蹤結果 <small>以「' + (v === 'GOD' ? '上帝視角' : D.banks[v].short) + '」能看到的為準</small></h3><table class="t"><tr><th>銀行</th><th class="num">帳戶</th><th class="num">可圈存</th><th class="num">已流出</th></tr>';
    BANKS.forEach(function (b) {
      var r = S.trace && S.tracedBanks[b] ? S.trace.results[b] : null, row;
      var st = S.bus.filter(function (m) { return m.type === 'CASE_STATUS' && m.from === b && m.to === v; })[0];
      if (r && (v === 'GOD' || v === b)) row = [r.trail.length, MR.ntd(r.holdable), MR.ntd(r.cashedOut)];
      else if (st) row = [st.payload.trail_accounts, MR.ntd(st.payload.holdable), MR.ntd(st.payload.cashed_out) + ' <span class="tag green">彙總</span>'];
      else row = ['—', '<span class="muted">不可見</span>', '—'];
      h += '<tr><td><span style="color:' + D.banks[b].color + ';font-weight:700">' + D.banks[b].short + '</span></td><td class="num">' + row[0] + '</td><td class="num">' + row[1] + '</td><td class="num">' + row[2] + '</td></tr>';
    });
    h += '</table></div>';
    if (S.traceDone) {
      h += '<div class="card panel" id="racePanel"><h3>出金倒數：差幾分鐘差多少錢 <small>模擬</small></h3><div id="raceBody">' + raceBody() + '</div>' +
        '<input class="range" type="range" min="10" max="240" step="5" value="' + S.delay + '" data-input="delay" aria-label="人工聯繫延遲">' +
        '<div class="note">拖曳調整「同業人工聯繫所需時間」。這是<b>可調假設</b>，不是實測值；後續出金時間表是模擬集團的預定行為。目的是讓「時間＝錢」可被看見，不宣稱實際效益。</div></div>';
    }
    h += '<div class="card panel"><h3>匯流排紀錄 <small>' + (v === 'GOD' ? '全部' : '只列 ' + D.banks[v].short + ' 收發的') + '</small></h3><div class="log">' + (busFor(v).slice().reverse().map(msgHtml).join('') || '<div class="muted small">尚無訊息</div>') + '</div></div>';
    return h;
  }

  function sidePsi() {
    var v = S.viewer, banks = v === 'GOD' ? BANKS : [v];
    var h = '<div class="card panel"><h3>各行單獨評分 <small>只用本行資料</small></h3>';
    if (!S.traceDone) h += '<div class="callout warn">請先完成第 2 步「逐跳追蹤」，才知道本案的金流帳戶。</div>';
    h += '<table class="t"><tr><th>帳戶</th><th>類別</th><th class="num">本行分數</th></tr>';
    banks.forEach(function (b) {
      var ids = (S.trace ? S.trace.trail.filter(function (id) { return MR.bankOf(id) === b; }) : []).concat(watchList(b));
      ids.forEach(function (id) {
        var a = MR.node(id), sc = MR.score(id), trail = S.trace && S.trace.trail.indexOf(id) >= 0;
        h += '<tr><td><span style="color:' + D.banks[b].color + ';font-weight:700">' + D.banks[b].short + '</span> ' + esc(a.holder) + '</td><td>' + (trail ? '<span class="tag amber">本案金流</span>' : '<span class="tag">觀察名單</span>') + '</td><td class="num"><b style="color:' + (sc.local >= 60 ? '#d23f3f' : '#465266') + '">' + sc.local + '</b></td></tr>';
      });
    });
    h += '</table>';
    if (v === 'GOD') {
      var ring = D.accounts.filter(function (a) { return a.role !== 'watch'; });
      var alone = ring.filter(function (a) { return MR.score(a.id).local >= MR.THRESH.alert; });
      h += '<div class="callout warn">集團共 ' + ring.length + ' 個帳戶，各行單獨用規則只抓到 <b>' + alone.length + ' 個</b>（' + alone.map(function (a) { return a.holder; }).join('、') + '）。4 個還沒用過的同夥帳戶都在 30–45 分，躲在觀察名單裡，跟無辜帳戶分不開。</div>';
    }
    h += '</div>';
    h += '<div class="card panel"><h3>盲比對（PSI） <small>ECDH · P-256 · ' + MR.cryptoMode + '</small></h3>' +
      '<p class="small"><b>比對的是什麼：</b>我方觀察名單帳戶的<b>手機號碼、裝置指紋</b> vs. 對方本案金流帳戶的手機、裝置指紋。三家兩兩、雙向共 6 次。帳號本身不需要比對——下一跳帳號本來就在轉帳電文裡。</p>' +
      '<p class="small"><b>保證：</b>數學上，每家只知道「自己哪幾筆跟對方重疊」，對方其他資料一個字都看不到。</p>' +
      '<div class="note"><b>查詢閘門（先於任何密碼運算）</b><br>案號綁定 <span class="mono">' + D.scenario.caseId + '</span>（雜湊網域分隔，防跨案重放）· 用途「' + D.scenario.purpose + '」· 每次集合上限 ' + D.scenario.setCap + ' 筆（防止送整個門號空間做字典列舉）· 每案每對銀行一次 · 全部寫入 L2 稽核。</div>';
    if (!S.psi) h += '<button class="btn btn-primary btn-block" style="margin-top:10px" data-act="run-psi"' + (!S.traceDone || S.psiRunning ? ' disabled' : '') + '>' + (S.psiRunning ? '盲化與比對中…' : '▶ 執行盲比對') + '</button>';
    h += '</div>';
    if (S.psi) {
      h += '<div class="card panel"><h3>' + (v === 'GOD' ? '每家各自得知了什麼' : D.banks[v].short + '得知了什麼') + '</h3>';
      banks.forEach(function (b) {
        var hits = Object.keys(S.psi.hits).filter(function (id) { return MR.bankOf(id) === b; });
        var sent = S.psi.runs.filter(function (r) { return r.R === b; }).reduce(function (s, r) { return s + r.rSize; }, 0);
        h += '<div class="learn ' + (b === 'B' ? 'B' : 'A') + '" style="margin-top:6px"><b style="color:' + D.banks[b].color + '">' + D.banks[b].name + '</b><br>';
        h += hits.map(function (id) { var x = S.psi.hits[id]; return '・自己的 <b>' + esc(MR.node(id).holder) + '</b> 的' + x.kind.replace('共用', '') + '與 <b>' + D.banks[x.peerBank].name + '</b> 某個案件帳戶相同'; }).join('<br>') || '・無命中';
        h += '<br><span class="muted">・本行送出 ' + sent + ' 個盲化識別碼，未命中的 ' + (sent - hits.length) + ' 筆：對方無法得知是什麼。對方只知道集合大小。</span></div>';
      });
      h += '<div class="callout ok">非交集資料揭露 <b>0 筆</b>　·　共 ' + S.points + ' 個盲化點、' + (S.psi.bytes / 1024).toFixed(1) + ' KB　·　加密模式 ' + S.psi.mode + '</div></div>';
      h += '<div class="card panel"><h3>實際傳輸的盲化點 <small>每個都是 32-byte</small></h3><div class="log">' + S.psiLog.filter(function (m) { return v === 'GOD' || m.from === v || m.to === v; }).slice(-12).reverse().map(msgHtml).join('') + '</div><p class="small muted">想自己輸入電話試試？到右上角「PSI 實驗室」。</p></div>';
    } else if (S.psiLog.length) {
      h += '<div class="card panel"><h3>傳輸中…</h3><div class="log">' + S.psiLog.slice(-6).reverse().map(msgHtml).join('') + '</div></div>';
    }
    return h;
  }

  function sideFlag() {
    var v = S.viewer, banks = v === 'GOD' ? BANKS : [v], h = '';
    if (!S.psi) h += '<div class="card panel"><div class="callout warn">請先完成第 3 步「盲比對」。</div></div>';
    banks.forEach(function (b) {
      var trail = S.trace ? S.trace.trail.filter(function (id) { return MR.bankOf(id) === b; }) : [];
      var hits = S.psi ? Object.keys(S.psi.hits).filter(function (id) { return MR.bankOf(id) === b; }) : [];
      h += '<div class="card panel"><h3><span style="color:' + D.banks[b].color + '">' + D.banks[b].name + '</span><small>由該行分析師核准</small></h3>';
      if (trail.length) {
        h += '<div class="small"><b>本案金流帳戶 → 圈存／衍生管制</b></div><table class="t">' + trail.map(function (id) {
          return '<tr><td>' + esc(MR.node(id).holder) + ' <span class="mono muted">' + MR.node(id).no.slice(-7) + '</span></td><td class="num">' + MR.ntd(S.trace.taintNow[id]) + '</td></tr>';
        }).join('') + '</table>';
      }
      if (hits.length) {
        h += '<div class="small" style="margin-top:8px"><b>盲比對命中 → 預先設控建議</b></div>' + hits.map(function (id) { return indCard(id, { hl: true }); }).join('');
      }
      h += '<button class="btn ' + (S.approved[b] ? 'btn-ok' : 'btn-danger') + ' btn-block" style="margin-top:10px" data-act="approve" data-bank="' + b + '"' + (S.approved[b] || !S.psi ? ' disabled' : '') + '>' +
        (S.approved[b] ? '✓ 已核准（' + (trail.length + hits.length) + ' 個帳戶）' : '核准：圈存 ' + trail.length + ' ＋ 預先設控 ' + hits.length) + '</button></div>';
    });
    h += '<div class="card panel"><h3>為什麼這樣評分</h3><ul class="clean small">' +
      '<li>跨行命中最多 <b>+30</b>，門檻 60：單靠「共用手機」不可能被設控，一定要有本行行為指標。</li>' +
      '<li>居留身分、國籍、居留證到期日<b>不進入分數</b>，只顯示給分析師當背景。</li>' +
      '<li>指標名稱為類別示意，正式版逐條對照主管機關公告文字。</li></ul></div>';
    // LLM
    var allApproved = BANKS.every(function (b) { return S.approved[b]; }) || S.approved.A;
    h += '<div class="card panel llm" id="llmPanel"><div class="lbl">LLM（模擬回應）· 明日改接 Amazon Bedrock · 本案 1 次呼叫（≤ 1 req/s）</div><h3 style="margin-top:4px">預警通報草稿（示範銀行）</h3>';
    if (!S.llm) h += '<button class="btn btn-primary btn-block" data-act="llm"' + (allApproved ? '' : ' disabled') + '>產生通報草稿</button><p class="small muted">' + (allApproved ? '' : '本行核准後才能產生。') + '助理只做這一件事：把已確認的結果寫成草稿，不做任何處置。</p>';
    else {
      var pr = buildPrompt();
      h += '<details><summary>實際送出的 prompt（' + pr.length + ' 字元，只含本行可見資料）</summary><pre class="prompt">' + esc(pr) + '</pre></details>';
      h += '<div class="report">' + esc(buildReport()) + '</div><div class="row" style="margin-top:8px"><button class="btn btn-ghost btn-sm" disabled>編輯</button><button class="btn btn-ghost btn-sm" disabled>送出（需主管覆核）</button></div>';
    }
    h += '</div>';
    h += '<div class="card panel"><h3>稽核紀錄 <small>L1 查看 · L2 跨行查詢 · L3 設控</small></h3>' + auditHtml() + '</div>';
    return h;
  }

  function aKnows() {
    var tr = S.trace, st = S.bus.filter(function (m) { return m.type === 'CASE_STATUS' && m.to === 'A'; }).map(function (m) { return m.payload; });
    var own = tr.results.A;
    return {
      case_id: D.scenario.caseId,
      notice: { victim_transfer_ts: D.scenario.notice.ts, amount: D.scenario.notice.amount, to_account: MR.node('a1').no, received_at: D.scenario.now },
      own_trace: {
        accounts: own.trail.map(function (id) { var sc = MR.score(id); return { account: MR.node(id).no, holder_masked: MR.node(id).holder, tainted_remaining: Math.round(own.st[id].taint), indicators_hit: sc.items.filter(function (i) { return i.hit; }).map(function (i) { return i.name; }) }; }),
        forwarded: own.forwards.map(function (f) { return { to_bank: D.banks[f.toBank].code, to_account: MR.node(f.to).no, ts: f.ts, tainted_amount: Math.round(f.taint) }; }),
        cashouts: own.cashouts.map(function (c) { return { channel: MR.node(c.to).label, ts: c.ts, tainted_amount: Math.round(c.taint) }; })
      },
      peer_status: st,
      psi_hits_own: Object.keys(S.psi.hits).filter(function (id) { return MR.bankOf(id) === 'A'; }).map(function (id) { var x = S.psi.hits[id]; return { account: MR.node(id).no, match: x.kind, peer_bank: D.banks[x.peerBank].code, score_after: MR.score(id, { psiHit: x.evidence }).score }; }),
      analyst_approval: S.approved.A ? 'approved' : 'pending',
      totals: { holdable_all_banks: Math.round(S.trace.holdable), cashed_out_all_banks: Math.round(S.trace.cashedOut) }
    };
  }
  function buildPrompt() {
    return '[system]\n你是示範銀行反詐中心的調查助理。只能根據下方 JSON 撰寫，不得臆測或補充 JSON 以外的事實；不得建議任何未經分析師核准的處置。' +
      '輸出繁體中文「預警通報草稿」，段落固定為：一、案件摘要 二、金流追蹤結果 三、跨行盲比對結果 四、已核准措施 五、限制與待確認事項。金額用 NT$ 千分位。\n\n[user]\n' +
      JSON.stringify(aKnows(), null, 1);
  }
  function buildReport() {
    var k = aKnows(), n = D.scenario.notice, own = k.own_trace;
    var peers = k.peer_status.map(function (p) { return '　・' + p.bank + '：追蹤 ' + p.trail_accounts + ' 帳戶，可圈存 ' + MR.ntd(p.holdable) + '，已流出 ' + MR.ntd(p.cashed_out); }).join('\n');
    var hits = k.psi_hits_own.map(function (x) { return '　・' + x.account + '：' + x.match + '（對象：' + x.peer_bank + ' 案件帳戶），綜合分數 ' + x.score_after + '，已核准預先設控'; }).join('\n') || '　・無';
    return '【預警通報草稿】案號 ' + k.case_id + '\n\n' +
      '一、案件摘要\n被害人於 ' + D.scenario.date + ' ' + n.ts + ' 匯出 ' + MR.ntd(n.amount) + ' 至本行帳戶 ' + k.notice.to_account + '（陳○明），本行於 ' + D.scenario.now + ' 收件。該帳戶開戶 ' + MR.score('a1').age + ' 天，命中「' + own.accounts[0].indicators_hit.join('」「') + '」。\n\n' +
      '二、金流追蹤結果\n本行帳戶於收款後 14 分鐘內轉出：\n' + own.forwarded.map(function (f) { return '　・' + f.ts + ' 轉至 ' + f.to_bank + ' ' + f.to_account + '，汙染金額 ' + MR.ntd(f.tainted_amount); }).join('\n') + '\n' +
      own.cashouts.map(function (c) { return '　・' + c.ts + ' ' + c.channel + '，汙染金額 ' + MR.ntd(c.tainted_amount); }).join('\n') + '\n本行帳戶尚餘可圈存 ' + MR.ntd(own.accounts[0].tainted_remaining) + '。\n同業回報（僅彙總）：\n' + peers + '\n三行合計仍在網內 ' + MR.ntd(k.totals.holdable_all_banks) + '（約被害金額 ' + pct(k.totals.holdable_all_banks, n.amount) + '%）。\n\n' +
      '三、跨行盲比對結果\n本行觀察名單經盲比對（僅揭露交集）命中：\n' + hits + '\n\n' +
      '四、已核准措施\n本行分析師已核准：本案金流帳戶圈存，及上列帳戶預先設控。同業帳戶由各該行自行核准處理。\n\n' +
      '五、限制與待確認事項\n１．汙染金額以比例法估算，實際圈存以帳戶餘額為準。\n２．盲比對命中代表「共用手機／裝置」，不等同參與犯罪；請於 24 小時內完成人工覆核，並保留客戶申訴管道。\n３．同業帳戶明細未取得，如需調閱請依法定程序另行申請。\n\n（本草稿由 AI 產生，經分析師確認後方可送出）';
  }

  function renderSide() {
    var f = { intake: sideIntake, trace: sideTrace, psi: sidePsi, flag: sideFlag }[S.step];
    if (f) $('#side').innerHTML = f();
  }

  // ---------- 頁面：成效與公平性 ----------
  function barRow(label, v, max, color, txt) {
    return '<div style="margin:6px 0"><div class="row small" style="justify-content:space-between"><span>' + label + '</span><b>' + txt + '</b></div><div class="bar" style="height:12px"><div style="width:' + Math.max(1, v / max * 100) + '%;background:' + color + '"></div></div></div>';
  }
  function pageEval() {
    var ev = MR.syntheticEval({ pLink: S.pLink, seed: S.seed, manualDelay: S.delay });
    var sl = ev.sleepers, bg = ev.bg;
    function per10k(x, k) { return (x[k] / x.n * 10000).toFixed(1); }
    var ring = D.accounts.filter(function (a) { return a.role !== 'watch'; });
    var alone = ring.filter(function (a) { return MR.score(a.id).local >= MR.THRESH.alert; }).length;
    var h = '<h2>整體成效與公平性</h2><p class="lead">不只挑一個成功案例。以下用同一套規則、同一個門檻，在 <b>' + ev.params.rings + ' 個合成車手集團</b>與 <b>' + bg.all.n.toLocaleString() + ' 個合成一般帳戶</b>上重算（種子固定，可重現；參數可調）。<b>全部為合成資料，用來檢查流程與方向，不代表實際成效。</b></p>';
    h += '<div class="row" style="margin-bottom:12px"><label class="small">跨行共用手機／裝置的比例 p = <b>' + S.pLink.toFixed(2) + '</b></label><input type="range" min="0" max="1" step="0.05" value="' + S.pLink + '" data-input="plink" style="width:200px">' +
      '<label class="small">人工聯繫延遲 <b>' + S.delay + '</b> 分</label><input type="range" min="10" max="240" step="5" value="' + S.delay + '" data-input="delay2" style="width:160px">' +
      '<label class="small">種子</label><input type="number" value="' + S.seed + '" data-input="seed"></div>';
    h += '<div class="page-grid">';
    h += '<div class="card panel"><h3>同夥帳戶（尚未使用）偵測率 <small>門檻 60</small></h3>' +
      barRow('各行單獨（只用本行資料）', sl.single, sl.n, '#a9b3c4', sl.single + ' / ' + sl.n + '（' + pct(sl.single, sl.n) + '%）') +
      barRow('盲比對聯防', sl.joint, sl.n, '#2453c7', sl.joint + ' / ' + sl.n + '（' + pct(sl.joint, sl.n) + '%）') +
      '<div class="note">p 拉到 0（集團不共用手機／裝置）時，聯防就沒有優勢——這是刻意保留的誠實結果：效果取決於車手集團共用門號／裝置的程度，需用真實資料驗證。</div></div>';
    h += '<div class="card panel"><h3>平均可攔回比例 <small>出金時間為隨機模擬</small></h3>' +
      barRow('逐行人工聯繫（同業 ' + S.delay + ' 分）', ev.recManual, 1, '#c97c0c', Math.round(ev.recManual * 100) + '%') +
      barRow('車手雷達（4 分鐘）', ev.recRadar, 1, '#2453c7', Math.round(ev.recRadar * 100) + '%') +
      '<div class="note">模型：通報後出金事件間隔 ~ 指數分布（平均 28 分），每次帶走 15–45% 餘額。延遲是假設值，請用實際作業時間替換。</div></div>';
    h += '<div class="card panel"><h3>公平性：一般帳戶被誤設控率 <small>每萬戶</small></h3><table class="t"><tr><th>族群</th><th class="num">帳戶數</th><th class="num">單行</th><th class="num">聯防</th></tr>' +
      ['all', 'mig', 'non'].map(function (k) { var nm = { all: '全部', mig: '外籍移工（合成）', non: '其他' }[k]; return '<tr><td>' + nm + '</td><td class="num">' + bg[k].n.toLocaleString() + '</td><td class="num">' + per10k(bg[k], 's') + '</td><td class="num">' + per10k(bg[k], 'j') + '</td></tr>'; }).join('') + '</table>' +
      (+per10k(bg.mig, 'j') > +per10k(bg.mig, 's') + 0.5 ?
        '<div class="callout warn"><b>發現風險：</b>聯防後外籍移工誤報由每萬 ' + per10k(bg.mig, 's') + ' 升到 ' + per10k(bg.mig, 'j') + '，其他族群 ' + per10k(bg.non, 's') + ' → ' + per10k(bg.non, 'j') + '。原因是共用門號（宿舍、二手門號）在這個族群較常見。</div>' : '') +
      '<div class="note">壓力測試：生成器刻意讓移工族群「與案件帳戶共用門號」的機率高 5 倍。緩解設計：居留身分不計分；跨行命中最多 +30、必須有本行行為指標才達門檻；命中帳戶一律人工覆核；設控前說明理由並提供快速解除管道。正式上線前須用真實資料分組檢驗。</div></div>';
    h += '<div class="card panel"><h3>本案（示範情境）</h3><table class="t">' +
      '<tr><td>集團帳戶</td><td class="num"><b>' + ring.length + '</b></td></tr>' +
      '<tr><td>各行單獨規則抓到</td><td class="num">' + alone + ' / ' + ring.length + '</td></tr>' +
      '<tr><td>逐跳追蹤找到（本案金流）</td><td class="num">' + FULL.trail.length + '</td></tr>' +
      '<tr><td>盲比對再找到（尚未使用）</td><td class="num">' + (ring.length - FULL.trail.length) + '</td></tr>' +
      '<tr><td>收件時仍在網內</td><td class="num">' + MR.ntd(FULL.holdable) + '</td></tr></table>' +
      '<div class="note">示範情境是手寫的單一集團，用來說故事；上面三張卡才是整體檢查。前人做過的事：BIS Project Aurora（2023）已證明跨機構網路視角能大幅提升偵測，我們做的是把它變成「每一件 165 案件、調查當下、依法可稽核」的工作流程。</div></div>';
    h += '</div>';
    $('#pageView').innerHTML = h;
  }

  // ---------- 頁面：PSI 實驗室 ----------
  function pageLab() {
    var L = S.lab || { a: '0900-000-311\ndev-7c1e-xx01\n0900-000-352', b: '0900-000-383\ndev-7c1e-xx01\n0900-000-395\n0900-000-777', cap: 50, res: null, busy: false };
    S.lab = L;
    var h = '<h2>PSI 實驗室：自己輸入看看</h2><p class="lead">左邊是示範銀行的集合，右邊是乙銀行的集合（電話或 <span class="mono">dev-</span> 開頭的裝置指紋，一行一筆）。按下執行後，瀏覽器真的用 ' + MR.cryptoMode + ' 做 ECDH（P-256）雙方盲化：你會看到實際傳輸的 32-byte 點，以及<b>每一方各自得知的內容</b>。試著在乙銀行加一支只有它有的電話——示範銀行永遠看不到。</p>';
    h += '<div class="page-grid"><div class="card panel"><h3><span style="color:#2453c7">示範銀行（查詢方）</span><small>得知交集</small></h3><textarea data-input="labA">' + esc(L.a) + '</textarea></div>' +
      '<div class="card panel"><h3><span style="color:#7a4cc2">乙銀行（回應方）</span><small>只得知集合大小</small></h3><textarea data-input="labB">' + esc(L.b) + '</textarea></div></div>';
    h += '<div class="row" style="margin:12px 0"><button class="btn btn-primary" data-act="lab-run"' + (L.busy ? ' disabled' : '') + '>▶ 執行盲比對</button>' +
      '<label class="small">每次集合上限</label><input type="number" value="' + L.cap + '" data-input="labCap">' +
      '<button class="btn btn-ghost" data-act="lab-enum">模擬攻擊：乙銀行送 10,000 支電話來列舉</button></div>';
    if (L.res) {
      var r = L.res;
      if (r.refused) h += '<div class="card panel"><div class="callout warn"><b>閘門拒絕：</b>' + esc(r.reason) + '。沒有任何密碼運算被執行，拒絕事件已寫入 L2 稽核。</div></div>';
      else {
        h += '<div class="page-grid"><div class="card panel"><h3>每一方得知</h3>' +
          '<div class="learn A"><b>示範銀行</b>：交集 ' + r.matches.length + ' 筆 → ' + (r.matches.map(function (m) { return '<span class="mono">' + esc(m.value) + '</span>'; }).join('、') || '無') + '；以及乙銀行集合大小 = ' + r.sSize + '。</div>' +
          '<div class="learn B" style="margin-top:8px"><b>乙銀行</b>：示範銀行集合大小 = ' + r.rSize + '。其他一無所知（也不知道交集）。</div>' +
          '<div class="callout ok">傳輸 ' + r.bytes + ' bytes（' + (r.rSize * 2 + r.sSize) + ' 個點）· 模式 ' + r.mode + ' · 網域分隔 <span class="mono">' + esc(r.dst) + '</span></div>' +
          '<div class="note"><b>威脅模型：</b>半誠實（honest-but-curious）銀行。門號空間只有約 10^8，惡意方若能送任意大的集合就能列舉，所以安全性同時仰賴：每次集合上限、案號綁定、用途登記、頻率限制與事後稽核——不是只靠密碼學。</div></div>' +
          '<div class="card panel"><h3>實際傳輸</h3><div class="log" style="max-height:340px">' + r.log.map(function (m) {
            return '<div class="msg psi"><div class="h"><span>' + m.type + '　<span class="muted" style="font-weight:500">' + bankShort(m.from) + ' → ' + bankShort(m.to) + '</span></span><span class="b">' + m.bytes + ' B</span></div><div class="hexline">' + m.hex.map(function (x) { return x; }).join('<br>') + '</div><div class="muted">' + esc(m.note) + '</div></div>';
          }).join('') + '</div></div></div>';
      }
    }
    $('#pageView').innerHTML = h;
  }

  // ---------- 主渲染 ----------
  function render() {
    renderSteps();
    var page = S.step === 'eval' || S.step === 'lab';
    $('#caseView').classList.toggle('hidden', page);
    $('#pageView').classList.toggle('hidden', !page);
    if (page) { if (S.step === 'eval') pageEval(); else pageLab(); renderKpis(); return; }
    renderViewer(); renderKpis(); renderGraph(); renderSide();
  }

  // ---------- 動作 ----------
  async function runTrace(fast) {
    if (S.traceRunning || S.traceDone) return;
    S.traceRunning = true; S.step = 'trace';
    S.trace = MR.traceCase({ via: S.via });
    render();
    for (var i = 0; i < S.trace.steps.length; i++) {
      var st = S.trace.steps[i];
      if (st.type === 'msg') {
        var m = st.msg;
        if (m.type === 'CASE_NOTICE') { S.bus.push(m); S.bytes += m.bytes; continue; }
        await fly(m.from, m.to, m.type === 'CASE_STATUS' ? '#1d8f62' : '#d0612b', m.type === 'CASE_STATUS' ? '彙總' : MR.wan(m.payload.tainted_amount), fast);
        S.bus.push(m); S.bytes += m.bytes;
        if (m.type === 'TRACE_FORWARD') S.audit.push({ t: NOW + 1, lv: 'L2', who: D.banks[m.from].short, what: '依案號轉送下一跳 ' + m.payload.to_account + '（' + MR.ntd(m.payload.tainted_amount) + '）' });
      } else {
        S.tracedBanks[st.bank] = st.round;
        S.audit.push({ t: NOW + 1, lv: 'L1', who: D.banks[st.bank].short, what: '本行帳本時序追蹤（第 ' + st.round + ' 輪）：' + st.result.trail.length + ' 帳戶' });
      }
      render();
      if (!fast) await sleep(260);
    }
    S.traceRunning = false; S.traceDone = true; S.clock = NOW + 1; S.flashKpi = !fast;
    render();
  }

  async function runPsi(fast) {
    if (S.psiRunning || S.psi || !S.traceDone) return;
    S.psiRunning = true; render();
    var hits = {}, runs = [], pairs = [], bytes = 0, mode = '';
    var idsOf = function (id) { var a = MR.node(id); return [{ label: id + ':phone', value: a.phone, acct: id, kind: '共用手機' }, { label: id + ':device', value: a.device, acct: id, kind: '共用裝置' }]; };
    for (var i = 0; i < BANKS.length; i++) for (var j = 0; j < BANKS.length; j++) {
      var Rb = BANKS[i], Sb = BANKS[j];
      if (Rb === Sb) continue;
      var Ritems = [].concat.apply([], watchList(Rb).map(idsOf));
      var Sitems = [].concat.apply([], S.trace.trail.filter(function (id) { return MR.bankOf(id) === Sb; }).map(idsOf));
      if (!Ritems.length || !Sitems.length) continue;
      S.audit.push({ t: NOW + 2, lv: 'L2', who: D.banks[Rb].short, what: '盲比對查詢 ' + D.banks[Sb].short + '：案號 ' + D.scenario.caseId + '，集合 ' + Ritems.length + ' ≤ ' + D.scenario.setCap });
      var res = await MR.runPSI({ bank: Rb, items: Ritems }, { bank: Sb, items: Sitems }, {
        caseId: D.scenario.caseId, purpose: D.scenario.purpose, cap: D.scenario.setCap, pairId: Rb + '<-' + Sb,
        onMsg: function (m) { S.psiLog.push(m); S.points += m.n; S.bytes += m.bytes; }
      });
      mode = res.mode; bytes += res.bytes;
      runs.push({ R: Rb, S: Sb, rSize: Ritems.length, sSize: Sitems.length, matches: res.matches.length });
      res.matches.forEach(function (m) {
        // 上帝視角才算得出「對到哪個帳戶」，僅供畫圖
        var peer = Sitems.filter(function (s) { return MR.normId(s.value) === MR.normId(m.value); })[0];
        hits[m.acct] = { kind: m.kind, peerBank: Sb, evidence: m.kind + '：與' + D.banks[Sb].name + '案件帳戶相符（案號 ' + D.scenario.caseId + '）' };
        if (peer) pairs.push({ acct: m.acct, peer: peer.acct, kind: m.kind });
      });
      if (!fast) { await fly(Rb, Sb, '#7a4cc2', '盲化點', false); renderSide(); renderKpis(); await fly(Sb, Rb, '#7a4cc2', '盲化點', false); }
    }
    S.psi = { hits: hits, runs: runs, pairs: pairs, bytes: bytes, mode: mode };
    Object.keys(hits).forEach(function (id) { S.audit.push({ t: NOW + 2, lv: 'L2', who: D.banks[MR.bankOf(id)].short, what: '命中 ' + MR.node(id).holder + '（' + hits[id].kind + '）→ 分數 ' + MR.score(id, { psiHit: 'x' }).score }); });
    S.psiRunning = false; S.clock = NOW + 2; S.flashKpi = !fast;
    render();
  }

  function approve(b) {
    if (S.approved[b] || !S.psi) return;
    S.approved[b] = true;
    var n = S.trace.trail.filter(function (id) { return MR.bankOf(id) === b; }).length;
    var m = Object.keys(S.psi.hits).filter(function (id) { return MR.bankOf(id) === b; }).length;
    S.audit.push({ t: NOW + 4, lv: 'L3', who: D.banks[b].short + '分析師', what: '核准圈存 ' + n + ' 帳戶、預先設控 ' + m + ' 帳戶' });
    S.clock = NOW + 4;
    render();
  }

  // ---------- 事件 ----------
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-step],[data-viewer],[data-act],[data-via]');
    if (!t) return;
    if (t.dataset.step) { S.step = t.dataset.step; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    if (t.dataset.viewer) { S.viewer = t.dataset.viewer; render(); return; }
    if (t.dataset.via) { if (!S.traceRunning && !S.traceDone) { S.via = t.dataset.via; render(); } return; }
    var act = t.dataset.act;
    if (act === 'go-trace') { S.step = 'trace'; render(); runTrace(false); }
    else if (act === 'run-trace') runTrace(false);
    else if (act === 'run-psi') runPsi(false);
    else if (act === 'approve') approve(t.dataset.bank);
    else if (act === 'llm') { S.llm = true; S.audit.push({ t: NOW + 5, lv: 'L1', who: '調查助理', what: '產生通報草稿（LLM 1 次呼叫，模擬）' }); render(); }
    else if (act === 'lab-run' || act === 'lab-enum') labRun(act === 'lab-enum');
    else if (act === 'finale-close') { $('#finale').classList.add('hidden'); }
    else if (act === 'finale-replay') { $('#finale').classList.add('hidden'); startDemo(); }
  });
  document.addEventListener('input', function (e) {
    var k = e.target.dataset && e.target.dataset.input;
    if (!k) return;
    if (k === 'delay') { S.delay = +e.target.value; var rb = $('#raceBody'); if (rb) rb.innerHTML = raceBody(); }
    else if (k === 'labA') S.lab.a = e.target.value;
    else if (k === 'labB') S.lab.b = e.target.value;
    else if (k === 'labCap') S.lab.cap = +e.target.value || 50;
  });
  document.addEventListener('change', function (e) {
    var k = e.target.dataset && e.target.dataset.input;
    if (k === 'delay2') { S.delay = +e.target.value; pageEval(); }
    else if (k === 'plink') { S.pLink = +e.target.value; pageEval(); }
    else if (k === 'seed') { S.seed = +e.target.value || 1; pageEval(); }
  });
  async function labRun(enumAttack) {
    var L = S.lab; if (L.busy) return;
    var lines = function (s) { return s.split('\n').map(function (x) { return x.trim(); }).filter(Boolean).map(function (x) { return { value: x, label: x }; }); };
    var A = lines(L.a), Bset = lines(L.b);
    if (enumAttack) { Bset = []; for (var i = 0; i < 10000; i++) Bset.push({ value: '0900-' + String(i).padStart(6, '0'), label: '' }); A = Bset; }
    L.busy = true; pageLab();
    try {
      L.res = await MR.runPSI({ bank: 'A', items: A }, { bank: 'B', items: Bset }, { caseId: D.scenario.caseId, purpose: '實驗室', cap: L.cap, pairId: 'lab' });
    } catch (err) { L.res = { refused: true, reason: '執行錯誤：' + err.message }; }
    if (L.res && L.res.refused) S.audit.push({ t: S.clock, lv: 'L2', who: enumAttack ? '乙銀行' : '示範銀行', what: '盲比對查詢遭閘門拒絕：' + L.res.reason });
    L.busy = false; pageLab();
  }

  // ---------- Demo 模式 ----------
  var SCRIPT = [
    { t: '0:00 · 收件', x: '14:47，示範銀行反詐中心收到 165／財金跨行通報：被害人 14:02 匯出 NT$850,000 到本行帳戶「陳○明」。已經過了 45 分鐘，錢正在被提走。', a: function () { S.step = 'intake'; S.viewer = 'A'; }, spot: '#side' },
    { t: '本行的視角', x: '本行只看得到第一跳：這個帳戶開戶 12 天、錢進來 14 分鐘內就轉出 89%。但轉去哪家、之後又去哪，在別家銀行的帳本裡。', a: function () { S.viewer = 'A'; }, spot: '.stage' },
    { t: '逐跳追蹤', x: '按下「逐跳追蹤」：每家銀行只在自己的帳本上追，只把「下一跳帳號＋金額」往下傳——這些欄位本來就在跨行轉帳電文裡，不需要交出額外的客戶資料。', a: async function (f) { S.step = 'trace'; S.viewer = 'A'; render(); await runTrace(f); }, spot: '.stage', dur: 10500 },
    { t: '乙銀行的視角', x: '切到乙銀行：它只看到自己的兩個帳戶，以及轉帳電文上的對方帳號。它不知道被害人是誰，也看不到丙銀行內部。', a: function () { S.viewer = 'B'; }, spot: '.stage' },
    { t: '上帝視角（僅供展示）', x: '把三家攤在一起只是為了讓你看懂：5 個金流帳戶、4 個出金點，仍有約 ' + MR.wan(FULL.holdable) + '留在網內可以圈存。真實環境中沒有任何一方看得到這張圖。', a: function () { S.viewer = 'GOD'; }, spot: '#kpis' },
    { t: '時間就是錢', x: '如果同業要靠人工逐行聯繫（假設 90 分鐘），只攔得回約 ' + MR.wan(MAN90) + '；車手雷達 4 分鐘內完成，可攔回約 ' + MR.wan(FULL.holdable) + '。延遲是可調假設，不是實測。', a: function () { S.viewer = 'A'; S.delay = 90; }, spot: '#racePanel', dur: 10000 },
    { t: '還有同夥', x: '但這只是這一案用過的帳戶。同一集團還有「還沒用過」的帳戶在等下一位被害人。各行單獨用規則評分：9 個集團帳戶只抓到 2 個，其他都躲在觀察名單裡。', a: function () { S.step = 'psi'; S.viewer = 'GOD'; }, spot: '#side' },
    { t: '盲比對', x: '各行把觀察名單的手機、裝置指紋做 ECDH 盲化，只交換亂數點——右邊是瀏覽器真正算出來的 32-byte 值。先過閘門：案號綁定、用途、每次最多 50 筆。', a: async function (f) { S.viewer = 'GOD'; render(); await runPsi(f); }, spot: '#side', dur: 10000 },
    { t: '乙銀行得知了什麼', x: '乙銀行只得知一件事：自己的「李○婷」和某個同業案件帳戶用同一台裝置。乙銀行其他客戶的資料，沒有任何一筆離開乙銀行。', a: function () { S.viewer = 'B'; }, spot: '.stage' },
    { t: '整個集團浮現', x: '三家合起來：9 個集團帳戶全部浮現——5 個本案金流帳戶 ＋ 4 個尚未動用的同夥。非交集資料揭露：0 筆。', a: function () { S.viewer = 'GOD'; S.flashKpi = true; }, spot: '#kpis', dur: 10000 },
    { t: '可解釋', x: '每個命中都拆成指標清單。跨行命中最多 +30，單靠「共用手機」到不了門檻 60，一定要有本行行為指標；居留身分不計分。', a: function () { S.step = 'flag'; S.viewer = 'B'; }, spot: '#side' },
    { t: '人來決定', x: '各行分析師各自按下核准：5 個金流帳戶圈存、4 個同夥帳戶預先設控。設控這一步一定由人決定。', a: function () { S.viewer = 'GOD'; render(); BANKS.forEach(approve); }, spot: '#kpis' },
    { t: '通報草稿', x: 'LLM 只做一件事：把本行看得到的結果寫成預警通報草稿，分析師修改後送出。prompt 裡只有本行可見的資料，明天改接 Bedrock，全案 1 次呼叫。', a: function () { S.viewer = 'A'; S.llm = true; render(); var p = $('#llmPanel'); if (p) p.scrollIntoView({ behavior: 'smooth', block: 'center' }); }, spot: '#llmPanel', dur: 10000 },
    { t: '不是挑一個成功案例', x: '同一套規則在 30 個合成集團上重算：同夥偵測率、可攔回比例，以及移工族群的誤報率檢查。全部是合成資料，誠實標示。', a: function () { S.step = 'eval'; window.scrollTo({ top: 0 }); }, spot: '#pageView' },
    { t: '結尾', x: '三家銀行各自只看到 1–2 個車手；不交出客戶名單、只揭露交集，幾秒內找出整個集團，還有約 ' + MR.wan(FULL.holdable) + '可攔回。', a: function () { S.step = 'flag'; S.viewer = 'GOD'; render(); showFinale(); }, spot: null, dur: 12000 }
  ];
  var demo = { on: false, i: 0, auto: true, timer: null, t0: 0, dur: 0, raf: null, busy: false, started: false, pending: null };

  function showFinale() {
    var tr = S.trace || FULL;
    $('#finale').innerHTML = '<div class="finale-card"><div class="small muted">車手雷達 MuleRadar · 案件 ' + D.scenario.caseId + '</div>' +
      '<div class="big">' + MR.ntd(tr.holdable) + '</div><div class="small" style="color:#2453c7;font-weight:700">通報後 4 分鐘內，仍在網內、可圈存（占被害金額 ' + pct(tr.holdable, D.scenario.notice.amount) + '%）</div>' +
      '<h2>三家銀行各自只看到 1–2 個車手；<br>不交出客戶名單、只揭露交集，幾秒內找出整個集團。</h2>' +
      '<div class="finale-grid"><div><b>' + ALONE.length + ' → ' + RING.length + '</b><span>單行規則 vs. 聯防找到的集團帳戶</span></div><div><b>0 筆</b><span>非交集資料揭露（' + S.points + ' 個盲化點）</span></div><div><b>' + SLEEPERS + ' 個</b><span>尚未動用的同夥，已預先設控（人工核准）</span></div></div>' +
      '<p class="small muted">全部為模擬資料；攔回金額依假設之出金時間表模擬。前人研究：BIS Project Aurora 已證明跨機構視角的價值，我們把它做成每一件 165 案件都能用的流程。</p>' +
      '<div class="row" style="justify-content:flex-end"><button class="btn btn-ghost" data-act="finale-replay">重播 Demo</button><button class="btn btn-primary" data-act="finale-close">自由探索</button></div></div>';
    $('#finale').classList.remove('hidden');
  }

  function clearSpot() { document.querySelectorAll('.spot').forEach(function (e) { e.classList.remove('spot'); }); }
  async function playStep(i, fast) {
    var s = SCRIPT[i];
    await s.a(fast);
    render();
  }
  async function gotoStep(i) {
    if (demo.busy) { demo.pending = i; return; }
    demo.busy = true;
    clearTimeout(demo.timer); cancelAnimationFrame(demo.raf);
    $('#finale').classList.add('hidden');
    var k;
    if (i <= demo.i || i === 0 || !demo.started) {
      // 重建狀態到 i-1（快速模式，不播動畫）
      S = fresh(); S.audit.push({ t: NOW, lv: 'L1', who: '示範銀行', what: '收到 165／財金跨行通報 ' + D.scenario.caseId + '，建立案件' });
      for (k = 0; k < i; k++) await playStep(k, true);
    } else {
      for (k = demo.i + 1; k < i; k++) await playStep(k, true);
    }
    demo.started = true;
    demo.i = i;
    $('#demoCount').textContent = (i + 1) + ' / ' + SCRIPT.length;
    $('#demoTitle').textContent = SCRIPT[i].t;
    $('#demoText').textContent = SCRIPT[i].x;
    $('#demoProg').style.width = '0%';
    $('#demoPrev').disabled = i === 0;
    $('#demoNext').textContent = i === SCRIPT.length - 1 ? '完成' : '下一步';
    await playStep(i, false);
    clearSpot();
    var sp = SCRIPT[i].spot && document.querySelector(SCRIPT[i].spot);
    if (sp) { sp.classList.add('spot'); if (SCRIPT[i].spot !== '#llmPanel') sp.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
    demo.busy = false;
    if (demo.pending != null) { var p = demo.pending; demo.pending = null; if (p !== demo.i) return gotoStep(p); }
    if (demo.auto && demo.on) schedule();
  }
  function schedule() {
    var dur = SCRIPT[demo.i].dur || 9000;
    demo.t0 = performance.now(); demo.dur = dur;
    function tick(now) {
      var k = Math.min(1, (now - demo.t0) / demo.dur);
      $('#demoProg').style.width = (k * 100) + '%';
      if (k < 1) demo.raf = requestAnimationFrame(tick);
    }
    demo.raf = requestAnimationFrame(tick);
    demo.timer = setTimeout(function () { if (demo.i < SCRIPT.length - 1) gotoStep(demo.i + 1); }, dur);
  }
  function startDemo() {
    demo.on = true; demo.auto = true; demo.i = 0; demo.started = false; demo.pending = null;
    document.body.classList.add('demo-on');
    $('#demoBar').classList.remove('hidden');
    $('#demoAuto').textContent = '暫停';
    window.scrollTo({ top: 0 });
    gotoStep(0);
  }
  function stopDemo() {
    demo.on = false; clearTimeout(demo.timer); cancelAnimationFrame(demo.raf); clearSpot();
    document.body.classList.remove('demo-on');
    $('#demoBar').classList.add('hidden');
  }
  $('#demoBtn').addEventListener('click', startDemo);
  $('#demoExit').addEventListener('click', stopDemo);
  $('#demoNext').addEventListener('click', function () { if (demo.i < SCRIPT.length - 1) gotoStep(demo.i + 1); else stopDemo(); });
  $('#demoPrev').addEventListener('click', function () { if (demo.i > 0) gotoStep(demo.i - 1); });
  $('#demoAuto').addEventListener('click', function () {
    demo.auto = !demo.auto;
    $('#demoAuto').textContent = demo.auto ? '暫停' : '自動播放';
    if (demo.auto) schedule(); else { clearTimeout(demo.timer); cancelAnimationFrame(demo.raf); }
  });
  document.addEventListener('keydown', function (e) {
    if (!demo.on || /TEXTAREA|INPUT/.test(document.activeElement.tagName)) return;
    if (e.key === 'ArrowRight') $('#demoNext').click();
    else if (e.key === 'ArrowLeft') $('#demoPrev').click();
    else if (e.key === 'Escape') stopDemo();
    else if (e.key === ' ') { e.preventDefault(); $('#demoAuto').click(); }
  });

  render();
  var dm = /[?&#]demo(?:=(\d+))?/.exec(location.href);
  if (dm) {
    startDemo();
    if (dm[1]) { demo.auto = false; $('#demoAuto').textContent = '自動播放'; gotoStep(Math.min(SCRIPT.length - 1, Math.max(0, +dm[1] - 1))); }
  }
  window.MR_APP = { state: function () { return S; }, startDemo: startDemo, gotoStep: gotoStep };
})();
