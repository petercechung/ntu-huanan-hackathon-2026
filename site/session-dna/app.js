/* 不是你本人 · UI 與 Demo 模式（vanilla JS，無外部依賴、無網路請求） */
(function () {
  'use strict';
  var D = window.SD_DATA;
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
  var nt = function (n) { return 'NT$' + Math.round(n).toLocaleString('en-US'); };
  var esc = function (s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

  var state = { tab: 'race', scnId: 'A', speed: 1 };

  /* ================= Tabs ================= */
  function showTab(t) {
    state.tab = t;
    $$('#tabs button').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === t); });
    $$('.tab').forEach(function (s) { s.classList.toggle('active', s.id === 'tab-' + t); });
    if (t === 'case') renderCase();
    if (t === 'eval') renderEval();
    if (t === 'campaign') renderCampaign();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  $$('#tabs button').forEach(function (b) { b.onclick = function () { showTab(b.dataset.tab); }; });

  /* ================= Race ================= */
  var LANES = [
    { k: 'today', name: '今日管控', rules: '2FA＋綁定裝置＋非約定單筆 3 萬／日累計 10 萬＋1 小時新增 ≥4 個收款人暫停＋夜間單筆 ≥5 萬暫停＋首次轉帳 App 推播確認' },
    { k: 'rule', name: '單一硬規則', rules: '「安全設定降級後 10 分鐘內轉給新收款人 → 暫停」' },
    { k: 'dna', name: '不是你本人', rules: 'Session DNA：每個事件算 LLR、CUSUM 累積；裝置不可信時不問本機' }
  ];
  var R = { tok: 0, i: 0, playing: false };

  function payeeOf(id) { return D.PAYEES[id] || { name: id, acct: '' }; }
  var SEC_NAME = { biometric_off: '關閉指紋／臉部登入', device_rebind: '解除裝置綁定', notify_change: '變更通知管道' };
  function evDesc(e) {
    if (e.type === 'login') return '登入（密碼＋OTP／生物辨識通過）' + (e.access ? '・無障礙服務啟用中' : '');
    if (e.type === 'sec_change') return SEC_NAME[e.what] || e.what;
    if (e.type === 'add_payee') return '新增收款人：' + payeeOf(e.payee).name;
    if (e.type === 'transfer') return '轉帳 ' + nt(e.amount) + ' → ' + payeeOf(e.payee).name;
    return e.type;
  }
  function isAttack() { return R.scn && R.scn.id !== 'D'; }
  function cust() { return D.CUSTOMERS[R.scn.customer]; }

  function loadScenario(id) {
    R.gen = (R.gen || 0) + 1; R.tok++; R.playing = false; updatePlayBtn();
    state.scnId = id;
    R.scn = D.SCENARIOS.filter(function (s) { return s.id === id; })[0];
    R.P = Object.assign(SD.defaultParams(), { useProposed: $('#propToggle').checked });
    R.res = SD.runScenario(R.scn, R.P);
    R.n = R.scn.events.length; R.i = 0;
    R.txIdx = []; R.scn.events.forEach(function (e, j) { if (e.type === 'transfer') R.txIdx.push(j); });
    R.holdIdx = null; R.res.lanes.dna.forEach(function (d, j) { if (R.holdIdx == null && d.action === 'hold') R.holdIdx = j; });
    R.pushDone = false; R.cbDone = false; R.contact = 'idle'; R.sec = {};
    $$('#scnChips .chip').forEach(function (c) { c.classList.toggle('active', c.dataset.id === id); });
    var c = cust();
    $('#scnDesc').innerHTML = '<b>' + esc(R.scn.title) + '</b>　' + esc(R.scn.desc) + '　<span class="muted">客戶：' + esc(c.name) + '（' + c.persona + '，' + c.id + '）</span>';
    $('#phoneLabel').textContent = c.name + '的手機' + (isAttack() ? '（已被遠端控制）' : '');
    $('#gap').classList.add('hidden');
    $('#feed').innerHTML = '<div class="muted small">按「▶ 播放」或「下一事件」開始。</div>';
    $('#callback').innerHTML = '外撥回電：尚未觸發';
    renderPhone(null); renderContact(); renderRace();
  }

  function laneAmounts(k, upto) {
    var rows = R.res.lanes[k], now = upto > 0 ? R.scn.events[upto - 1].t : 0, settled = 0, pending = 0, holdT = null;
    for (var j = 0; j < upto; j++) if (holdT == null && rows[j].action === 'hold') holdT = rows[j].ev.t;
    for (j = 0; j < upto; j++) {
      var r = rows[j]; if (r.ev.type !== 'transfer') continue;
      if (r.action === 'allow') settled += r.ev.amount;
      else if (k === 'dna' && r.action === 'cool' && r.confirm === 'inapp' && (holdT == null || holdT > r.ev.t + 1800) && now >= r.ev.t + 1800) settled += r.ev.amount;
      else if (k === 'dna' && (r.action === 'cool' || r.action === 'hold')) pending += r.ev.amount;
    }
    if (upto >= R.n && k === 'dna') { settled = R.res.summary.dna.settled; }
    return { settled: settled, pending: Math.max(0, pending - (upto >= R.n ? 0 : 0)) };
  }

  function laneNote(k, j) {
    var r = R.res.lanes[k][j]; if (!r) return '';
    if (k === 'dna') {
      var S = r.S.toFixed(2), P = R.P;
      if (r.action === 'hold' && j === R.holdIdx) return '<b>S = ' + S + ' ≥ 暫停門檻 ' + P.hHold.toFixed(2) + ' → 暫停交易</b>' + (r.untrusted ? '；裝置不可信：<b>不問本機</b>，外撥回電＋信任聯絡人' : '；外撥回電確認');
      if (r.action === 'blocked') return '已暫停：攻擊者無法再轉出（S = ' + S + '）';
      if (r.action === 'cool') return 'S = ' + S + ' ≥ 冷卻門檻 ' + P.hCool.toFixed(2) + ' → 延遲 30 分入帳；確認方式：' + (r.confirm === 'callback' ? '<b>外撥回電</b>（裝置不可信）' : '本機推播（裝置看似可信）');
      if (r.action === 'allow') return 'S = ' + S + ' 低於門檻 → 放行';
      return '<span class="why">S = ' + S + '（證據累積中，只在動用資金時決策）</span>';
    }
    if (r.action === 'blocked') return '<span class="why">已暫停</span>';
    return r.notes.length ? esc(r.notes.join('、')) : '';
  }

  function renderRace() {
    var html = '', i = R.i, attack = isAttack();
    LANES.forEach(function (L) {
      var rows = R.res.lanes[L.k], chips = '', held = null, cool = false;
      R.txIdx.forEach(function (j, n) {
        var cls = 'tx';
        if (j < i) {
          var a = rows[j].action; cls += ' ' + a; if (a === 'allow' && !attack) cls += ' good';
          if (a === 'hold' && held == null) held = n + 1; if (a === 'cool') cool = true;
        }
        if (j === i - 1) cls += ' now';
        chips += '<div class="' + cls + '" title="' + esc(evDesc(R.scn.events[j])) + '">' + (n + 1) + '</div>';
      });
      for (var j = 0; j < i; j++) if (rows[j].action === 'hold' && held == null) held = '新增收款人時';
      var am = laneAmounts(L.k, i);
      var badge = held != null ? '<span class="badge hold">已暫停（第 ' + held + ' 筆）</span>' : cool ? '<span class="badge cool">冷卻中</span>' : '<span class="badge ' + (attack ? 'run' : 'ok') + '">' + (L.k === 'dna' ? '監看中' : '放行中') + '</span>';
      var amtCls = attack ? (am.settled > 0 ? 'bad' : 'good') : 'good';
      var lastJ = i - 1, note = lastJ >= 0 ? laneNote(L.k, lastJ) : '';
      html += '<div class="lane ' + L.k + '"><div><div class="lane-name">' + L.name + '</div><div class="lane-rules">' + esc(L.rules) + '</div></div>' +
        '<div class="track">' + chips + '</div>' +
        '<div class="lane-stat"><div class="amt ' + amtCls + '">' + nt(am.settled) + '</div><div class="lbl">' + (attack ? '已被轉出（入帳）' : '正常入帳') + (L.k === 'dna' && am.pending && attack ? '・攔在途中 ' + nt(am.pending) : '') + '</div>' + badge + '</div>' +
        '<div class="lane-note">' + note + '</div></div>';
    });
    $('#lanes').innerHTML = html;
    var e = i > 0 ? R.scn.events[i - 1] : R.scn.events[0];
    $('#clock').textContent = SD.fmtTime(e.t);
    var day0 = R.scn.events[0].t / 86400 | 0, dd = (e.t / 86400 | 0) - day0;
    $('#clockNote').textContent = (R.scn.id === 'C' ? '第 ' + (countLogins(i) || 1) + ' 晚・' : '') + '事件驅動時間跳轉：只在有事件時前進' + (dd > 0 && R.scn.id !== 'C' ? '（+' + dd + ' 天）' : '');
    drawChart();
  }
  function countLogins(i) { var c = 0; for (var j = 0; j < i; j++) if (R.scn.events[j].type === 'login') c++; return c; }

  function drawChart() {
    var svg = $('#chart'), W = 660, H = 190, L = 34, Rr = 10, T = 10, Bt = 22, P = R.P;
    var ymax = P.hHold * 1.8, n = R.n, rows = R.res.lanes.dna;
    var x = function (j) { return L + (n <= 1 ? 0 : j * (W - L - Rr) / (n - 1)); };
    var y = function (v) { return T + (H - T - Bt) * (1 - Math.min(v, ymax) / ymax); };
    var s = '';
    [0, P.hCool, P.hHold, ymax].forEach(function (v, k) { if (k === 3) return; s += '<line x1="' + L + '" x2="' + (W - Rr) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="' + (k === 0 ? '#e5e7eb' : k === 1 ? '#b45309' : '#b42318') + '" stroke-dasharray="' + (k ? '5 4' : '') + '" stroke-width="1"/>'; });
    s += '<text x="' + (L - 4) + '" y="' + (y(P.hCool) + 4) + '" font-size="10" text-anchor="end" fill="#b45309">' + P.hCool.toFixed(1) + '</text>';
    s += '<text x="' + (L - 4) + '" y="' + (y(P.hHold) + 4) + '" font-size="10" text-anchor="end" fill="#b42318">' + P.hHold.toFixed(1) + '</text>';
    s += '<text x="' + (W - Rr) + '" y="' + (y(P.hCool) - 4) + '" font-size="10" text-anchor="end" fill="#b45309">冷卻門檻 ln((1−β)/α), α=0.02</text>';
    s += '<text x="' + (W - Rr) + '" y="' + (y(P.hHold) - 4) + '" font-size="10" text-anchor="end" fill="#b42318">暫停門檻 α=0.001</text>';
    var pts = [];
    for (var j = 0; j < R.i; j++) pts.push(x(j).toFixed(1) + ',' + y(rows[j].S).toFixed(1));
    if (pts.length) s += '<polyline points="' + pts.join(' ') + '" fill="none" stroke="#2f55c8" stroke-width="2.2" stroke-linejoin="round"/>';
    for (j = 0; j < R.i; j++) {
      var r = rows[j], ev = r.ev, col = '#2f55c8', rad = 3;
      if (ev.type === 'transfer') { rad = 4.5; col = r.action === 'hold' ? '#b42318' : r.action === 'cool' ? '#b45309' : r.action === 'blocked' ? '#9ca3af' : '#1f2937'; }
      if (ev.type === 'sec_change') col = '#b42318';
      s += '<circle cx="' + x(j) + '" cy="' + y(r.S) + '" r="' + rad + '" fill="' + col + '"/>';
      if (r.S > ymax && (j === R.i - 1)) s += '<text x="' + Math.min(x(j), W - 60) + '" y="' + (T + 10) + '" font-size="10" fill="#2f55c8">↑ S=' + r.S.toFixed(1) + '</text>';
      if (ev.type === 'sec_change' && (j === 0 || rows[j - 1].ev.type !== 'sec_change')) s += '<text x="' + (x(j) + 5) + '" y="' + (y(Math.min(r.S, ymax)) + 14) + '" font-size="10" fill="#b42318">' + (SEC_NAME[ev.what] || '') + '</text>';
      if (ev.type === 'login' && j > 0) s += '<line x1="' + x(j) + '" x2="' + x(j) + '" y1="' + T + '" y2="' + (H - Bt) + '" stroke="#d1d5db" stroke-dasharray="2 3"/><text x="' + (x(j) + 3) + '" y="' + (H - Bt - 4) + '" font-size="9.5" fill="#6b7280">新 session（證據半衰期 2 天）</text>';
    }
    // x 軸時間標籤
    [0, Math.floor((n - 1) / 2), n - 1].forEach(function (j) { s += '<text x="' + x(j) + '" y="' + (H - 6) + '" font-size="10" fill="#6b7280" text-anchor="' + (j === 0 ? 'start' : j === n - 1 ? 'end' : 'middle') + '">' + SD.fmtTime(R.scn.events[j].t) + '</text>'; });
    svg.innerHTML = s;
    $('#chartLegend').textContent = 'S = max(0, S + ΣLLR − k)，k = ' + P.k;
  }

  /* ---------- phone ---------- */
  function sbar(t) { return '<div class="sbar"><span>' + (t != null ? SD.fmtTime(t) : '') + '</span><span>5G ▮▮▮</span></div>'; }
  function renderPhone(j, opts) {
    opts = opts || {};
    var el = $('#phone'), attack = isAttack(), rc = attack ? '<div class="rc">遠端控制中（攻擊者視角・模擬）</div>' : '';
    if (j == null) { el.innerHTML = '<div class="lock"><div class="big">' + SD.fmtTime(R.scn.events[0].t) + '</div><div>' + (attack ? '螢幕關閉・本人熟睡中' : '下班回到家') + '</div></div>'; return; }
    var e = R.scn.events[j], body = '', head = '示範銀行+';
    if (e.type === 'login') { body = '<div class="row"><span>登入成功</span><b style="color:#15803d">✓</b></div><div class="row"><span>驗證：密碼＋OTP／生物辨識</span><b style="color:#15803d">✓</b></div><div class="row"><span>裝置：本人綁定手機</span><b style="color:#15803d">✓</b></div><div class="row"><span>活期存款</span><span class="mono">NT$ 3xx,xxx</span></div>'; }
    else if (e.type === 'sec_change') {
      head = '設定 › 帳戶安全';
      body = ['biometric_off', 'device_rebind', 'notify_change'].map(function (w) { return '<div class="row"><span>' + { biometric_off: '指紋／臉部登入', device_rebind: '裝置綁定', notify_change: '交易通知（簡訊）' }[w] + '</span><span class="toggle' + (R.sec[w] ? ' off' : '') + '"></span></div>'; }).join('');
    } else if (e.type === 'add_payee') { var p = payeeOf(e.payee); head = '新增收款人'; body = '<div class="row"><span>' + esc(p.name) + '</span></div><div class="row"><span class="mono">' + esc(p.acct) + '</span></div><div class="row"><span>加入常用收款人</span><b style="color:#15803d">✓</b></div>'; }
    else if (e.type === 'transfer') { var q = payeeOf(e.payee); head = e.kind === 'person' ? '轉帳' : e.kind === 'ewallet' ? '電子支付儲值' : '電商付款'; body = '<div class="row"><span>轉入</span><span>' + esc(q.name) + '</span></div><div class="row"><span class="mono" style="font-size:11px">' + esc(q.acct) + '</span></div><div class="row"><span>金額</span><b class="mono">' + nt(e.amount) + '</b></div><div class="row"><span>確認頁停留</span><span class="mono">' + (e.dwellMs ? (e.dwellMs / 1000).toFixed(1) + ' 秒' : '—') + '</span></div>'; }
    var push = opts.push ? '<div class="push" id="pushCard"><div class="pt">示範銀行+ 安全確認</div>首次轉帳給新收款人 ' + esc(payeeOf(e.payee).name) + '，是您本人操作嗎？<div class="pb"><span class="no">不是我</span><span class="yes" id="pushYes">是我</span></div></div>' : '';
    var stamp = opts.stamp ? '<div class="stamp">' + opts.stamp + '</div>' : '';
    el.classList.toggle('att', attack);
    el.innerHTML = sbar(e.t) + '<div class="app-h">' + head + '</div>' + push + '<div class="app-b">' + body + '</div>' + stamp + rc;
  }
  function ghostTap() {
    return new Promise(function (res) {
      var scr = $('#phone'), yes = $('#pushYes'); if (!yes) return res();
      var g = document.createElement('div'); g.className = 'ghost'; g.style.left = '80%'; g.style.top = '75%';
      var lab = document.createElement('div'); lab.className = 'ghost-label'; lab.textContent = '惡意程式自動點擊'; lab.style.left = '30%'; lab.style.top = '82%';
      scr.appendChild(g); scr.appendChild(lab);
      var sr = scr.getBoundingClientRect(), yr = yes.getBoundingClientRect();
      setTimeout(function () { g.style.left = (yr.left - sr.left + yr.width / 2 - 11) + 'px'; g.style.top = (yr.top - sr.top + yr.height / 2 - 11) + 'px'; lab.style.top = (yr.bottom - sr.top + 8) + 'px'; lab.style.left = (yr.left - sr.left - 30) + 'px'; }, 60);
      setTimeout(function () { g.classList.add('tap'); yes.style.outline = '3px solid #b42318'; }, 900);
      setTimeout(res, 1500);
    });
  }

  function renderContact() {
    var el = $('#contact'), c = cust(), wrap = $('#contactWrap');
    if (!isAttack()) { el.innerHTML = '<div class="lock"><div class="big">—</div><div style="text-align:center;padding:0 12px">正常交易：不打擾任何人</div></div>'; return; }
    var t = R.i > 0 ? R.scn.events[R.i - 1].t : R.scn.events[0].t;
    if (R.contact === 'idle') { el.innerHTML = '<div class="lock"><div class="big">' + SD.fmtTime(t) + '</div><div>王媽媽的手機・待機</div></div>'; return; }
    if (R.contact === 'ring') {
      el.innerHTML = '<div class="call"><div class="note">來電・示範銀行 安全中心（模擬）</div><div class="who">信任聯絡人確認</div><div class="msg">王媽媽您好，您是 <b>' + esc(c.name) + '</b> 事先約定的信任聯絡人。他的帳戶有交易待確認，<b>已先暫停、款項未入帳</b>。請問您能聯絡到他，確認現在是他本人在操作嗎？</div><div class="note">不揭露金額與收款人・客戶事先同意</div><div class="acts"><button class="y" id="cYes">是他本人</button><button class="n" id="cNo">不是／聯絡不到</button></div></div>';
      $('#cYes').onclick = function () { answerContact(true); }; $('#cNo').onclick = function () { answerContact(false); };
      return;
    }
    el.innerHTML = '<div class="call"><div class="who">已回覆</div><div class="msg">' + (R.contact === 'no' ? '「不是他，他在睡覺，電話也沒接。」<br><br>→ 維持暫停，案件送分析師（需人工按下）。' : '「是他本人。」<br><br>→ 分析師可外撥本人二次確認後解除。') + '</div><div class="note">回覆已寫入稽核紀錄（雜湊鏈）</div></div>';
  }
  function answerContact(yes) {
    R.contact = yes ? 'yes' : 'no'; renderContact();
    $('#callback').innerHTML = '信任聯絡人回覆：<b>' + (yes ? '是本人' : '不是本人／聯絡不到') + '</b> → ' + (yes ? '待分析師外撥本人確認' : '維持暫停，送分析師');
    audit('信任聯絡人', yes ? '回覆：是本人' : '回覆：不是本人／聯絡不到');
  }
  function startCallback(cool) {
    var c = cust(), gen = R.gen;
    $('#callback').innerHTML = '外撥回電 ' + c.phone + '：撥號中…';
    setTimeout(function () {
      if (gen !== R.gen || !isAttack()) return;
      $('#callback').innerHTML = '外撥回電 ' + c.phone + '：<b>無人接聽</b>（深夜，本人可能在睡覺）' + (cool ? '→ 款項維持未入帳' : '→ 改撥信任聯絡人');
      if (!cool && R.contact === 'idle') { R.contact = 'ring'; renderContact(); }
    }, 1400 / state.speed);
  }

  /* ---------- feed ---------- */
  function pushFeed(j) {
    var r = R.res.lanes.dna[j], e = r.ev;
    var feats = r.feats.slice().sort(function (a, b) { return Math.abs(b.llr) - Math.abs(a.llr); }).map(function (f) {
      var cls = f.llr > 0.05 ? 'pos' : f.llr < -0.05 ? 'neg' : '';
      return '<span class="f ' + cls + '">' + esc(f.label) + (f.code !== 'GUARD' ? '<span class="v">' + (f.llr >= 0 ? '+' : '') + f.llr.toFixed(1) + '</span>' : '') + (f.proposed ? '<span class="tagp">提議</span>' : '') + '</span>';
    }).join('');
    var act = r.action === 'hold' ? '<span class="badge hold">暫停</span>' : r.action === 'cool' ? '<span class="badge cool">冷卻</span>' : r.action === 'blocked' ? '<span class="badge run">已暫停</span>' : '';
    var div = document.createElement('div'); div.className = 'ev';
    div.innerHTML = '<div class="ev-h"><span><span class="t">' + SD.fmtTime(e.t) + '</span>' + esc(evDesc(e)) + ' ' + act + '</span><span class="s">ΣLLR ' + (r.llr >= 0 ? '+' : '') + r.llr.toFixed(1) + '・S ' + r.S.toFixed(1) + '</span></div><div class="feats">' + feats + '</div>';
    var feed = $('#feed'); if (feed.querySelector('.muted.small')) feed.innerHTML = '';
    $$('.ev', feed).forEach(function (x) { x.classList.add('old'); });
    feed.insertBefore(div, feed.firstChild);
    while (feed.children.length > 7) feed.removeChild(feed.lastChild);
  }

  /* ---------- step / play ---------- */
  async function stepOnce(tok) {
    var j = R.i, e = R.scn.events[j]; if (!e) return 0;
    if (e.type === 'sec_change') R.sec[e.what] = true;
    R.i++;
    var today = R.res.lanes.today[j], dna = R.res.lanes.dna[j], extra = 0;
    var firstPush = today.push && isAttack() && !R.pushDone;
    var isHold = j === R.holdIdx;
    var stamp = isHold && dna.untrusted ? 'Session DNA：此裝置在本 session 已被降級／遠端控制，本機的「是我」不採計 → 暫停交易，改外撥回電' : null;
    renderPhone(j, { push: firstPush, stamp: firstPush ? null : stamp });
    renderRace(); pushFeed(j);
    if (firstPush) {
      R.pushDone = true;
      await sleep(700 / state.speed); if (tok !== R.tok) return 0;
      await ghostTap(); if (tok !== R.tok) return 0;
      renderPhone(j, { push: false, stamp: stamp || ('今日管控：本機推播已確認「是我」→ 放行' + (dna.action === 'cool' ? '；Session DNA：冷卻 30 分' : '')) });
      extra += 900;
    }
    if (isHold) { startCallback(false); extra += 1600; }
    else if (dna.action === 'cool' && dna.confirm === 'callback' && !R.cbDone) { R.cbDone = true; startCallback(true); }
    if (R.i >= R.n) finish();
    return extra;
  }
  function baseDelay() {
    if (!isAttack()) return 1300;
    return (R.holdIdx != null && R.i > R.holdIdx) ? 420 : 1000;
  }
  function play(untilFn) {
    var tok = ++R.tok; R.playing = true; updatePlayBtn();
    return new Promise(function (resolve) {
      (async function loop() {
        while (tok === R.tok && R.i < R.n) {
          var extra = await stepOnce(tok);
          if (tok !== R.tok) return resolve('cancel');
          if (untilFn && untilFn()) { R.playing = false; updatePlayBtn(); return resolve('until'); }
          if (R.i >= R.n) break;
          await sleep((baseDelay() + extra) / state.speed);
        }
        if (tok === R.tok) { R.playing = false; updatePlayBtn(); }
        resolve(R.i >= R.n ? 'end' : 'cancel');
      })();
    });
  }
  function pause() { R.tok++; R.playing = false; updatePlayBtn(); }
  function fastForward() {
    R.tok++; R.playing = false;
    for (var j = R.i; j < R.n; j++) { var e = R.scn.events[j]; if (e.type === 'sec_change') R.sec[e.what] = true; }
    R.i = R.n; R.pushDone = true;
    if (isAttack() && R.holdIdx != null && R.contact === 'idle') { R.contact = 'no'; $('#callback').innerHTML = '外撥回電 ' + cust().phone + '：<b>無人接聽</b> → 信任聯絡人回覆：<b>不是本人／聯絡不到</b>'; }
    renderRace(); renderPhone(R.n - 1); renderContact(); finish(); updatePlayBtn();
  }
  function updatePlayBtn() { $('#playBtn').textContent = R.playing ? '❚❚ 暫停' : (R.i >= R.n ? '↺ 重播' : '▶ 播放'); }

  function finish() {
    var s = R.res.summary, g = $('#gap'), attack = isAttack();
    function cell(k, label, hl) {
      var x = s[k], stop = x.stopAt != null ? '第 ' + Math.ceil(x.stopAt) + ' 筆暫停' : '整段未攔下';
      var d = attack ? stop + (k === 'dna' && x.initiated > x.settled ? '・另 ' + nt(x.initiated - x.settled) + ' 攔在途中（未入帳）' : '') : (x.firstIntervention == null ? '0 摩擦・直接入帳' : '有摩擦');
      return '<div class="gap-cell' + (hl ? ' hl' : '') + '"><div class="l">' + label + '</div><div class="n ' + (attack ? (x.settled > 0 ? 'bad' : 'good') : 'good') + '">' + nt(x.settled) + '</div><div class="d">' + (attack ? '被轉出（入帳）・' : '') + d + '</div></div>';
    }
    var tag = { A: '我們從不問那支被控制的手機。', B: '攻擊者不碰設定，單一規則就瞎了；累積證據沒有。', C: '誠實揭露：慢速滴漏抓得晚，但仍比今日管控少流失 ' + nt(s.today.settled - s.dna.settled) + '。', D: '凌晨不等於可疑：本人的老習慣，0 摩擦。' }[R.scn.id];
    g.innerHTML = '<button class="btn close" id="gapClose">關閉</button><h3>' + esc(R.scn.title) + '・共 ' + s.dna.nTx + ' 筆、' + nt(s.dna.total) + '（合成資料）</h3><div class="gap-row">' + cell('today', '今日管控') + cell('rule', '單一硬規則') + cell('dna', '不是你本人', true) + '</div><div class="tagline">' + tag + '</div>' + matrix();
    g.classList.remove('hidden');
    $('#gapClose').onclick = function () { g.classList.add('hidden'); };
    updatePlayBtn();
  }

  // 四個情境 × 三條線的入帳金額（全部即時重算）
  function matrix() {
    var P = Object.assign(SD.defaultParams(), { useProposed: $('#propToggle').checked });
    var rows = D.SCENARIOS.map(function (sc) {
      var s = SD.runScenario(sc, P).summary, att = sc.id !== 'D';
      function c(k) { var x = s[k]; return '<td class="' + (k === 'dna' ? 'dna' : '') + '"><span style="color:' + (att ? (x.settled > 0 ? 'var(--bad)' : 'var(--ok)') : 'var(--ok)') + '">' + (att ? nt(x.settled) : (x.firstIntervention == null ? '0 摩擦' : '有摩擦')) + '</span>' + (att ? '<div class="small muted">' + (x.stopAt != null ? '第 ' + Math.ceil(x.stopAt) + ' 筆暫停' : '未攔下') + '</div>' : '') + '</td>'; }
      return '<tr' + (sc.id === R.scn.id ? ' style="background:#fafafa"' : '') + '><td>' + esc(sc.short) + '</td>' + c('today') + c('rule') + c('dna') + '</tr>';
    }).join('');
    return '<div style="margin-top:16px"><div class="small muted" style="margin-bottom:4px">四個情境一起看：被轉出（入帳）金額</div><table><tr><th>情境</th><th>今日管控</th><th>單一硬規則</th><th>不是你本人</th></tr>' + rows + '</table></div>';
  }

  // controls
  $('#scnChips').innerHTML = D.SCENARIOS.map(function (s) { return '<button class="chip" data-id="' + s.id + '">' + s.short + '</button>'; }).join('');
  $$('#scnChips .chip').forEach(function (c) { c.onclick = function () { loadScenario(c.dataset.id); }; });
  $('#playBtn').onclick = function () { if (R.playing) pause(); else { if (R.i >= R.n) loadScenario(state.scnId); play(); } };
  $('#stepBtn').onclick = function () { pause(); if (R.i < R.n) stepOnce(R.tok); updatePlayBtn(); };
  $('#resetBtn').onclick = function () { loadScenario(state.scnId); };
  $('#speedSel').onchange = function () { state.speed = +this.value; };
  $('#propToggle').onchange = function () { loadScenario(state.scnId); };

  /* ================= Audit（WebCrypto 雜湊鏈） ================= */
  var AUDIT = [], auditQ = Promise.resolve();
  function audit(actor, action) {
    auditQ = auditQ.then(function () {
      var prev = AUDIT.length ? AUDIT[AUDIT.length - 1].hash : 'GENESIS';
      var rec = { ts: new Date().toISOString().slice(11, 19), actor: actor, action: action, prev: prev };
      return SD.sha256(JSON.stringify(rec)).then(function (h) { rec.hash = h; AUDIT.push(rec); if (state.tab === 'case') renderAudit(); });
    });
    return auditQ;
  }
  function renderAudit() {
    var el = $('#auditLog'); if (!el) return;
    el.innerHTML = AUDIT.length ? AUDIT.slice().reverse().map(function (a) { return '<div>' + a.ts + '　' + esc(a.actor) + '：' + esc(a.action) + '<br><span class="muted">hash ' + a.hash.slice(0, 16) + '… ← prev ' + a.prev.slice(0, 10) + '…</span></div>'; }).join('') : '<div class="muted">尚無紀錄</div>';
  }

  /* ================= Case ================= */
  var caseState = { status: 'hold', llrTab: 'resp' };
  function caseScenario() {
    var sid = (R.res && R.holdIdx != null) ? state.scnId : 'A';
    var scn = D.SCENARIOS.filter(function (s) { return s.id === sid; })[0];
    var P = Object.assign(SD.defaultParams(), { useProposed: $('#propToggle').checked });
    return { scn: scn, P: P, res: SD.runScenario(scn, P) };
  }
  function buildReasons(dna, holdIdx) {
    var best = {};
    dna.forEach(function (r, j) {
      if (holdIdx != null && j > holdIdx) return;
      r.feats.forEach(function (f) { if (f.llr > 0.8 && (!best[f.code] || best[f.code].llr < f.llr)) best[f.code] = { code: f.code, label: f.label, llr: f.llr, j: j, t: r.ev.t, ev: r.ev, proposed: f.proposed }; });
    });
    return Object.keys(best).map(function (k) { return best[k]; }).sort(function (a, b) { return b.llr - a.llr; }).slice(0, 6);
  }
  function renderCase() {
    var C = caseScenario(), scn = C.scn, dna = C.res.lanes.dna, c = D.CUSTOMERS[scn.customer];
    var holdIdx = null; dna.forEach(function (d, j) { if (holdIdx == null && d.action === 'hold') holdIdx = j; });
    var hold = dna[holdIdx], txn = 0; for (var j = 0; j <= holdIdx; j++) if (dna[j].ev.type === 'transfer') txn++;
    var reasons = buildReasons(dna, holdIdx);
    // 客戶訊息（範本）
    var seen = {}, sentences = [];
    reasons.concat(buildReasons(dna, null)).forEach(function (r) {
      var key = r.code === 'SEC2' ? 'SEC' : r.code, tpl = D.TEMPLATES[key]; if (!tpl || seen[key]) return; seen[key] = 1;
      sentences.push('<li><span class="code">' + r.code + '</span>' + esc(tpl.replace('{t}', SD.fmtTime(r.t)).replace('{what}', (SEC_NAME[r.ev.what] || '').replace('關閉', ''))) + '</li>');
    });
    var timeline = dna.slice(0, Math.min(dna.length, holdIdx + 4)).map(function (r, j) {
      var w = Math.min(50, Math.abs(r.llr) * 5), bar = r.llr >= 0 ? '<i class="p" style="width:' + w + '%"></i>' : '<i class="n" style="width:' + w + '%;left:' + (50 - w) + '%"></i>';
      var act = r.action === 'hold' ? '<span class="act hold">暫停</span>' : r.action === 'cool' ? '<span class="act cool">冷卻</span>' : r.action === 'blocked' ? '<span class="act blocked">已攔</span>' : '';
      return '<li data-j="' + j + '"><span class="t">' + SD.fmtTime(r.ev.t) + '</span><span>' + esc(evDesc(r.ev)) + act + '</span><span><div class="bar">' + bar + '</div><div class="mono small muted" style="text-align:right">S ' + r.S.toFixed(1) + '</div></span></li>';
    }).join('');
    var caseObj = {
      decision: '暫停交易（待分析師）', cusum: +hold.S.toFixed(2), thresholds: { cool: +C.P.hCool.toFixed(2), hold: +C.P.hHold.toFixed(2) },
      reasons: reasons.map(function (r) { return { code: r.code, time: SD.fmtTime(r.t), llr: +r.llr.toFixed(2), detail: r.label }; }),
      timeline: dna.slice(0, holdIdx + 1).map(function (r) { var e = r.ev; return { time: SD.fmtTime(e.t), event: e.type, payee: e.payee ? payeeOf(e.payee).name : undefined, amount: e.amount, llr: +r.llr.toFixed(2) }; })
    };
    var resp = scn.id === 'B' ? D.LLM.responseB : scn.id === 'C' ? D.LLM.responseC : D.LLM.response;
    var prompt = 'SYSTEM:\n' + D.LLM.system + '\n\nUSER:\n' + D.LLM.user(caseObj);
    var statusHtml = caseState.status === 'hold' ? '<span class="status-big hold">暫停中・待分析師決定</span>' : caseState.status === 'confirmed' ? '<span class="status-big conf">已確認盜用・維持暫停・收款端已提報</span>' : '<span class="status-big ok">已解除暫停（本人確認）</span>';
    var settled = C.res.summary.dna.settled, initiated = C.res.summary.dna.initiated;
    $('#caseBody').innerHTML =
      '<div class="card" style="margin-bottom:14px"><div class="case-head">' +
      '<div class="kv">案件<b class="mono">CASE-DEMO-04' + (scn.id.charCodeAt(0) - 53) + '</b></div><div class="kv">客戶<b>' + c.name + '（' + c.id + '）</b></div><div class="kv">情境<b>' + esc(scn.short) + '</b></div>' +
      '<div class="kv">觸發<b>' + SD.fmtTime(hold.ev.t) + '・第 ' + txn + ' 筆</b></div><div class="kv">S / 門檻<b class="mono">' + hold.S.toFixed(1) + ' / ' + C.P.hHold.toFixed(2) + '</b></div><div class="kv">已入帳／攔在途中<b class="mono">' + nt(settled) + ' / ' + nt(initiated - settled) + '</b></div>' +
      '<div id="caseStatus">' + statusHtml + '</div></div>' +
      '<div class="small muted">暫停依《詐欺犯罪危害防制條例》之疑似詐欺交易暫停機制與電子銀行契約約定（細節待法遵確認）；本人確認後 30 分鐘內解除，並告知暫停原因。收款端另走疑似人頭帳戶提報（第二類指標）；警示帳戶由警方通報後設定，<b>不會</b>凍結受害者自己的帳戶。</div></div>' +
      (scn.id !== state.scnId ? '<div class="card small" style="margin-bottom:14px">目前賽跑情境沒有暫停案件，這裡顯示情境 A 的案件。</div>' : '') +
      '<div class="case-grid"><div>' +
      '<div class="card"><h3>理由（點一下＝跳到時間軸事件）</h3><ul class="reasons" id="reasonList">' + reasons.map(function (r) { return '<li data-j="' + r.j + '"><span><span class="code">' + r.code + '</span>' + esc(r.label) + (r.proposed ? '<span class="tagp">提議訊號</span>' : '') + '</span><span class="lnk">' + SD.fmtTime(r.t) + '・+' + r.llr.toFixed(1) + '</span></li>'; }).join('') + '</ul>' +
      '<h3 style="margin-top:16px">時間軸（LLR：紅＝像盜用、綠＝像本人）</h3><ul class="tl" id="caseTl">' + timeline + '</ul></div>' +
      '<div class="card" style="margin-top:14px"><div class="label-row" style="margin-top:0"><h3 style="margin:0">給客戶的訊息</h3><span class="pill tpl">核定範本・由原因碼組成・非 LLM</span></div><div class="msg-box"><b>示範銀行 Demo Bank 安全通知</b><ul style="margin:6px 0;padding-left:18px">' + sentences.join('') + '</ul>' + esc(D.CUSTOMER_FOOTER) + '</div><div class="note">只在 App 內與簡訊通知中心顯示，不含任何連結（避免與詐騙簡訊長得一樣）。</div></div>' +
      '</div><div>' +
      '<div class="card llm"><div class="label-row" style="margin-top:0"><h3 style="margin:0">Fraud-Ops Copilot</h3><span class="pill llm">LLM（模擬回應）</span></div><div class="small muted">' + esc(D.LLM.model) + '。每次暫停只呼叫 1 次（1 req/s token bucket＋快取），Demo 永不等待 LLM。正式上線改地端／台灣區模型，客戶 PII 不出行。</div>' +
      '<div class="llm-tabs"><button data-v="resp" class="' + (caseState.llrTab === 'resp' ? 'active' : '') + '">回應</button><button data-v="prompt" class="' + (caseState.llrTab === 'prompt' ? 'active' : '') + '">實際送出的 Prompt</button></div>' +
      '<div id="llmView"></div></div>' +
      '<div class="card" style="margin-top:14px"><h3>分析師決定（系統不會自動解除或結案）</h3><div class="actions"><button class="btn danger" id="aConfirm">確認盜用：維持暫停、提報收款端</button><button class="btn ok" id="aRelease">本人確認：解除暫停</button><button class="btn" id="aCall">再次外撥</button></div>' +
      '<div class="small muted" style="margin-top:8px">稽核紀錄：每筆以 SHA-256 串成雜湊鏈（WebCrypto），竄改任一筆都會讓後面的 hash 對不上。</div><div class="audit" id="auditLog"></div></div>' +
      '</div></div>';
    function llmView() {
      $('#llmView').innerHTML = caseState.llrTab === 'prompt' ? '<pre>' + esc(prompt) + '</pre>' :
        '<div class="msg-box" style="background:#fff"><b>分析師摘要</b><p style="margin:4px 0 10px">' + esc(resp.analyst_summary) + '</p><b>外撥腳本</b><ol style="margin:4px 0 10px;padding-left:18px">' + resp.call_script.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ol><b>待釐清</b><ul style="margin:4px 0;padding-left:18px">' + resp.open_questions.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul></div>';
    }
    llmView();
    $$('.llm-tabs button').forEach(function (b) { b.onclick = function () { caseState.llrTab = b.dataset.v; $$('.llm-tabs button').forEach(function (x) { x.classList.toggle('active', x === b); }); llmView(); }; });
    $$('#reasonList li').forEach(function (li) { li.onclick = function () { flashTl(+li.dataset.j); }; });
    $('#aConfirm').onclick = function () { caseState.status = 'confirmed'; renderCase(); audit('分析師 A-07', '確認盜用，維持暫停；提報收款端疑似人頭帳戶'); };
    $('#aRelease').onclick = function () { caseState.status = 'released'; renderCase(); audit('分析師 A-07', '本人確認，解除暫停（SLA 30 分內）'); };
    $('#aCall').onclick = function () { audit('分析師 A-07', '再次外撥 ' + c.phone); };
    if (!caseState.seeded) { caseState.seeded = true; audit('SYSTEM', '暫停交易 S=' + hold.S.toFixed(2) + ' ≥ ' + C.P.hHold.toFixed(2)); audit('SYSTEM', '外撥回電 ' + c.phone + '：無人接聽'); }
    renderAudit();
  }
  function flashTl(j) {
    var li = $('#caseTl li[data-j="' + j + '"]'); if (!li) return;
    $$('#caseTl li').forEach(function (x) { x.classList.remove('flash'); });
    li.classList.add('flash'); li.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /* ================= Eval ================= */
  var EV = { set: null, P: null, res: null, sweep: null };
  function renderEval() {
    if (!EV.set) {
      setTimeout(function () {
        EV.set = SD.buildEvalSet(D.PERSONAS, 400, 60, 1);
        EV.P = SD.defaultParams(); EV.res = SD.evaluate(EV.set, EV.P);
        drawEval();
        setTimeout(function () { EV.sweep = SD.sweep(EV.set, SD.defaultParams()); drawSweep(); }, 50);
      }, 30);
      return;
    }
    drawEval(); drawSweep();
  }
  function pct(x) { return isNaN(x) ? '—' : (x * 100).toFixed(x < 0.1 && x > 0 ? 1 : 0) + '%'; }
  function drawEval() {
    var e = EV.res, P = EV.P, lanes = ['today', 'rule', 'dna'], names = { today: '今日管控', rule: '單一硬規則', dna: '不是你本人' };
    var tot = { n: 0, c: 0 }; SD.TYPOLOGIES.forEach(function (t) { tot.n += e.typ[t.id].dna.n; tot.c += e.typ[t.id].dna.caught; });
    var leak = {}; lanes.forEach(function (k) { var l = 0, s = 0; SD.TYPOLOGIES.forEach(function (t) { l += e.typ[t.id][k].sumLeak; s += e.typ[t.id][k].sumTotal; }); leak[k] = l / s; });
    var rows = SD.TYPOLOGIES.map(function (t) {
      return '<tr><td><b>' + t.label + '</b><div class="small muted">' + t.note + '</div></td>' + lanes.map(function (k) {
        var x = e.typ[t.id][k];
        return '<td class="' + (k === 'dna' ? 'dna' : '') + '">' + pct(x.rate) + '<div class="small muted">' + (isNaN(x.medIdx) ? '—' : '第 ' + x.medIdx + ' 筆') + '・流失 ' + pct(x.sumLeak / x.sumTotal) + '</div></td>';
      }).join('') + '</tr>';
    }).join('');
    var fr = lanes.map(function (k) { var b = e.benign[k]; return '<tr><td>' + names[k] + '</td><td>' + pct(b.hardRate) + '</td><td>' + (k === 'dna' ? pct(b.rate - b.hardRate) : '—') + '</td><td>' + pct(b.nightRate) + '</td></tr>'; }).join('');
    var odd = Object.keys(e.byOdd).map(function (k) {
      var o = e.byOdd[k], lab = k === 'normal' ? '一般正常使用' : (SD.ODDITIES.filter(function (x) { return x.id === k; })[0] || {}).label;
      return '<tr><td>' + esc(lab) + '</td><td>' + o.n + '</td><td>' + o.today + '</td><td>' + o.rule + '</td><td>' + (o.dna - o.dnaHard) + '</td><td>' + o.dnaHard + '</td></tr>';
    }).join('');
    if (!$('#hSlider')) {
      $('#evalBody').innerHTML = '<div id="evKpis"></div><div class="eval-grid"><div id="evLeft"></div><div>' +
        '<div class="card"><h3>門檻取捨（等誤擾比較）</h3><div class="slider-row"><span>暫停門檻 h</span><input type="range" id="hSlider" min="3" max="14" step="0.5" value="' + P.hHold.toFixed(1) + '"><b class="mono" id="hVal">' + P.hHold.toFixed(2) + '</b></div>' +
        '<div class="small muted">預設 h = ln((1−β)/α)，α = 0.001、β = 0.05（Wald SPRT 邊界）。冷卻門檻按比例調整。拖動即時重算全部 640 個 session。</div>' +
        '<svg id="sweep" viewBox="0 0 420 260"></svg><div class="note" id="sweepNote">掃描門檻中…</div></div>' +
        '<div class="card" style="margin-top:14px;background:#fffdf5"><h3>誠實揭露</h3><ul style="margin:0;padding-left:18px;font-size:13px"><li>全部是合成資料、自己出題自己評分，用來比較設計，<b>不是</b>實際效能宣稱。</li><li>攻擊參數依公開報導型態設定；真實攻擊者會針對偵測器調整。</li><li>慢速滴漏中位數要到第 5 筆左右才暫停，仍有流失。</li><li>正式評估：Phase 0 用 3 個月內部 session log 做影子模式回測。</li></ul></div>' +
        '</div></div>';
      var sl = $('#hSlider'), tmr = null;
      sl.oninput = function () {
        $('#hVal').textContent = (+sl.value).toFixed(2);
        clearTimeout(tmr); tmr = setTimeout(function () {
          var base = SD.defaultParams(); EV.P = Object.assign({}, base, { hHold: +sl.value, hCool: +sl.value * base.hCool / base.hHold });
          EV.res = SD.evaluate(EV.set, EV.P); drawEval();
        }, 60);
      };
    }
    $('#evKpis').innerHTML =
      '<div class="kpis"><div class="kpi"><div class="n">' + e.benign.dna.n + '</div><div class="l">正常 session（含困難負例）</div></div><div class="kpi"><div class="n">' + tot.n + '</div><div class="l">攻擊變體（4 類 × 60）</div></div>' +
      '<div class="kpi"><div class="n">' + pct(e.benign.dna.hardRate) + ' / ' + pct(e.benign.today.hardRate) + '</div><div class="l">硬性誤擾：不是你本人 / 今日管控</div></div><div class="kpi"><div class="n">' + pct(leak.dna) + ' / ' + pct(leak.today) + '</div><div class="l">攻擊金額流失比例：不是你本人 / 今日管控</div></div></div>';
    $('#evLeft').innerHTML =
      '<div class="card"><h3>攔截率・中位數暫停於第幾筆・流失比例</h3><div class="table-wrap"><table><tr><th>攻擊類型</th><th>今日管控</th><th>單一硬規則</th><th>不是你本人</th></tr>' + rows + '</table></div>' +
      '<div class="note">「流失」= 已入帳金額 ÷ 攻擊總金額。冷卻中且以本機確認的款項，保守假設會被惡意程式自動確認、30 分鐘後入帳。</div></div>' +
      '<div class="card" style="margin-top:14px"><h3>誤擾（正常客戶被打擾）</h3><div class="table-wrap"><table><tr><th>管控線</th><th>硬性（暫停／拒絕）</th><th>軟性（冷卻 30 分＋確認）</th><th>凌晨 session 任一摩擦</th></tr>' + fr + '</table></div>' +
      '<h3 style="margin-top:14px">困難負例：誰在打擾本人？（件數）</h3><div class="table-wrap"><table><tr><th>本人的行為</th><th>n</th><th>今日</th><th>單一規則</th><th>DNA 冷卻</th><th>DNA 暫停</th></tr>' + odd + '</table></div>' +
      '<div class="note">單一硬規則會把每一位「換新手機順手轉帳」的本人直接暫停；Session DNA 對他們只做冷卻＋外撥。軟性誤擾偏高是目前最大的代價，Pilot 會先只做「評分不處置」量測。</div></div>';
    drawSweep();
  }
  function drawSweep() {
    var svg = $('#sweep'); if (!svg) return;
    if (!EV.sweep) return;
    var W = 420, H = 260, L = 44, Rr = 12, T = 14, B = 36, xmax = 0.15;
    var x = function (v) { return L + (W - L - Rr) * Math.min(v, xmax) / xmax; }, y = function (v) { return T + (H - T - B) * (1 - v); };
    var s = '';
    [0, .25, .5, .75, 1].forEach(function (v) { s += '<line x1="' + L + '" x2="' + (W - Rr) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="#eef0f3"/><text x="' + (L - 6) + '" y="' + (y(v) + 4) + '" font-size="10" text-anchor="end" fill="#6b7280">' + v * 100 + '%</text>'; });
    [0, .05, .1, .15].forEach(function (v) { s += '<text x="' + x(v) + '" y="' + (H - B + 16) + '" font-size="10" text-anchor="middle" fill="#6b7280">' + v * 100 + '%</text>'; });
    s += '<text x="' + ((L + W) / 2) + '" y="' + (H - 4) + '" font-size="11" text-anchor="middle" fill="#374151">硬性誤擾率（正常 session 被暫停／拒絕）</text>';
    s += '<text x="12" y="' + ((T + H - B) / 2) + '" font-size="11" text-anchor="middle" fill="#374151" transform="rotate(-90 12 ' + ((T + H - B) / 2) + ')">攻擊攔截率</text>';
    var pts = EV.sweep.map(function (p) { return x(p.ffHard).toFixed(1) + ',' + y(p.det).toFixed(1); });
    s += '<polyline points="' + pts.join(' ') + '" fill="none" stroke="#2f55c8" stroke-width="2"/>';
    EV.sweep.forEach(function (p) { s += '<circle cx="' + x(p.ffHard) + '" cy="' + y(p.det) + '" r="2.5" fill="#2f55c8"/>'; });
    var e = EV.res, lanes = { today: '#1f2937', rule: '#b45309' }, names = { today: '今日管控', rule: '單一硬規則' };
    Object.keys(lanes).forEach(function (k) {
      var c = 0, n = 0; SD.TYPOLOGIES.forEach(function (t) { c += e.typ[t.id][k].caught; n += e.typ[t.id][k].n; });
      var px = x(e.benign[k].hardRate), py = y(c / n);
      s += '<rect x="' + (px - 5) + '" y="' + (py - 5) + '" width="10" height="10" fill="' + lanes[k] + '"/><text x="' + (px + 8) + '" y="' + (py + 4) + '" font-size="11" fill="' + lanes[k] + '">' + names[k] + '</text>';
    });
    var cur = 0, nn = 0; SD.TYPOLOGIES.forEach(function (t) { cur += e.typ[t.id].dna.caught; nn += e.typ[t.id].dna.n; });
    var cx = x(e.benign.dna.hardRate), cy = y(cur / nn);
    s += '<circle cx="' + cx + '" cy="' + cy + '" r="7" fill="none" stroke="#2f55c8" stroke-width="2.5"/><text x="' + (cx + 10) + '" y="' + (cy + 16) + '" font-size="11" font-weight="700" fill="#2f55c8">目前門檻</text>';
    var tf = e.benign.today.hardRate; s += '<line x1="' + x(tf) + '" x2="' + x(tf) + '" y1="' + T + '" y2="' + (H - B) + '" stroke="#1f2937" stroke-dasharray="3 3"/>';
    svg.innerHTML = s;
    var eq = EV.sweep.filter(function (p) { return p.ffHard <= tf; })[0];
    $('#sweepNote').innerHTML = '虛線 = 今日管控的硬性誤擾率 ' + pct(tf) + '。在<b>相同或更低</b>的硬性誤擾下（h ≥ ' + (eq ? eq.h : '—') + '），Session DNA 攔截率 ' + (eq ? pct(eq.det) : '—') + '，今日管控 ' + pct((function () { var c = 0, n = 0; SD.TYPOLOGIES.forEach(function (t) { c += e.typ[t.id].today.caught; n += e.typ[t.id].today.n; }); return c / n; })()) + '。';
  }

  /* ================= Campaign ================= */
  function renderCampaign() {
    var res = SD.campaign(D.CASES), comps = res.components, deg = res.degree;
    var big = comps[0], svg = $('#graph'), s = '';
    var victims = [], payees = [];
    comps.forEach(function (c, ci) { c.victims.forEach(function (v) { victims.push({ id: v, ci: ci }); }); c.payees.sort(function (a, b) { return deg[b] - deg[a]; }).forEach(function (p) { payees.push({ id: p, ci: ci }); }); });
    var vy = {}, py = {}, gap = 400 / Math.max(victims.length, payees.length);
    victims.forEach(function (v, i) { vy[v.id] = 30 + i * (400 / victims.length) + 10; });
    payees.forEach(function (p, i) { py[p.id] = 30 + i * (400 / payees.length) + 10; });
    var X1 = 150, X2 = 470;
    D.CASES.forEach(function (c) {
      var inBig = big.victims.indexOf(c.id) >= 0;
      c.payees.forEach(function (p) { s += '<line x1="' + X1 + '" y1="' + vy[c.id] + '" x2="' + X2 + '" y2="' + py[p] + '" stroke="' + (inBig ? (deg[p] >= 2 ? '#b42318' : '#93a4d8') : '#d1d5db') + '" stroke-width="' + (inBig && deg[p] >= 2 ? 1.8 : 1.2) + '" opacity=".8"/>'; });
    });
    var caseMap = {}; D.CASES.forEach(function (c) { caseMap[c.id] = c; });
    victims.forEach(function (v) {
      var inBig = v.ci === 0, c = caseMap[v.id];
      s += '<circle cx="' + X1 + '" cy="' + vy[v.id] + '" r="9" fill="' + (inBig ? '#2f55c8' : '#9ca3af') + '"/><text x="' + (X1 - 16) + '" y="' + (vy[v.id] + 4) + '" font-size="12" text-anchor="end" fill="#111827">' + esc(v.id) + '</text><text x="' + (X1 - 16) + '" y="' + (vy[v.id] + 17) + '" font-size="10" text-anchor="end" fill="#6b7280">' + c.time + '・' + nt(c.amount) + '</text>';
    });
    payees.forEach(function (p) {
      var shared = deg[p.id] >= 2, inBig = p.ci === 0;
      s += '<rect x="' + (X2 - 8) + '" y="' + (py[p.id] - 8) + '" width="16" height="16" rx="3" fill="' + (shared && inBig ? '#b42318' : inBig ? '#c7d2f0' : '#e5e7eb') + '"/><text x="' + (X2 + 16) + '" y="' + (py[p.id] + 4) + '" font-size="12" fill="#111827">' + esc(p.id) + (shared ? '  ×' + deg[p.id] : '') + '</text>';
    });
    s += '<text x="' + X1 + '" y="16" font-size="11" text-anchor="middle" fill="#6b7280" font-weight="700">今晚被暫停的客戶</text><text x="' + X2 + '" y="16" font-size="11" text-anchor="middle" fill="#6b7280" font-weight="700">收款端／出金管道</text>';
    svg.innerHTML = s;
    var shared = big.shared;
    var pre = D.RECENT_ADDS.filter(function (r) { return shared.indexOf(r.payee) >= 0; });
    var amt = big.victims.reduce(function (a, v) { return a + caseMap[v].amount; }, 0);
    $('#campSide').innerHTML = '<div class="kpis" style="grid-template-columns:1fr 1fr"><div class="kpi"><div class="n">' + big.victims.length + ' → 1</div><div class="l">位受害者 → 個 campaign</div></div><div class="kpi"><div class="n">' + shared.length + '</div><div class="l">個共用收款端／出金管道</div></div></div>' +
      '<p class="small muted" style="margin-top:0">共 ' + D.CASES.length + ' 件暫停案件，分成 ' + comps.length + ' 個連通元件；其餘 ' + (D.CASES.length - big.victims.length) + ' 件與此 campaign 無共用收款端（灰色），不會被誤併。此 campaign 攔在途中合計 ' + nt(amt) + '。</p>' +
      '<h3>建議動作（皆需分析師確認）</h3><ul class="rec">' +
      '<li><b>1. 提報疑似人頭帳戶（第二類指標）</b>' + shared.filter(function (p) { return p.indexOf('人頭') === 0; }).map(esc).join('、') + '：多位無關客戶在同一晚首次轉入。走疑似人頭帳戶通報與跨行聯防流程；警示帳戶由警方通報後設定。</li>' +
      '<li><b>2. 全行預先冷卻</b>任何客戶轉給上述收款端，一律先冷卻 30 分＋外撥確認。</li>' +
      '<li><b>3. 提前保護 ' + pre.length + ' 位尚未受害的客戶</b>' + pre.map(function (r) { return esc(r.cust) + '（' + r.time + ' 新增 ' + esc(r.payee) + '）'; }).join('、') + ' → 主動外撥提醒。</li>' +
      '<li><b>4. 出金管道</b>' + shared.filter(function (p) { return p.indexOf('人頭') !== 0; }).map(esc).join('、') + '：通知對應電支／電商業者協查（依既有聯防窗口）。</li></ul>' +
      '<div class="note">演算法：受害者–收款端二部圖，union-find 求連通元件；度數 ≥ 2 的收款端為「共用」。正式版加上時間窗與跨行通報資料。</div>';
  }

  /* ================= About ================= */
  function renderAbout() {
    var P = SD.defaultParams();
    $('#aboutBody').innerHTML =
      '<div class="card wide"><h2>一句話</h2><p style="font-size:16px;margin:4px 0 0">2FA 證明的是手機，不是人。「不是你本人」把登入後的整段操作當成一個序列來累積證據，在盜轉的第 1～2 筆就暫停，而且<b>從不向那支可能被控制的手機要確認</b>。定位是介於登入 2FA 與銀行既有交易風控模型之間的 session 層，把分數餵給既有模型，不取代它。</p></div>' +
      '<div class="card"><h3>演算法（全部在瀏覽器裡真的算）</h3><div class="formula">LLR(e) = Σ<sub>特徵</sub> clip( ln P(特徵 | 盜用) − ln P(特徵 | 本人 90 天基線), ' + P.clipLo + ', ' + P.clipHi + ' )<br>S<sub>t</sub> = max(0, S<sub>t−1</sub> + LLR(e<sub>t</sub>) − k)，k = ' + P.k + '<br>跨 session：S ← S · 0.5<sup>Δ天 / ' + P.halfLifeDays + '</sup><br>冷卻門檻 = ln((1−β)/α) = ' + P.hCool.toFixed(2) + '（α=0.02, β=0.05）<br>暫停門檻 = ' + P.hHold.toFixed(2) + '（α=0.001）</div>' +
      '<ul class="small" style="margin-top:8px"><li>本人基線：登入時段直方圖（Laplace 平滑）、收款人重用、每位收款人的金額歷史、整體金額 log-normal、連續轉帳間隔、安全設定變更率（與全體先驗收縮混合）。</li><li>盜用模型：依公開報導型態設定的先驗（深夜、新收款人、小額拆單、電支／禮券出金），可調。</li><li>護欄：同一 session 內安全設定降級後轉給新收款人 → 至少冷卻。</li><li>只在動用資金的事件做處置決策；其他事件只累積證據。</li></ul></div>' +
      '<div class="card"><h3>處置等級（不是凍結客戶）</h3><table><tr><th>等級</th><th>動作</th></tr><tr><td>放行</td><td>S 低於冷卻門檻</td></tr><tr><td>冷卻</td><td>延遲 30 分入帳＋確認。裝置可信 → App 內確認；<b>裝置不可信（本 session 降級安全設定或遠端控制訊號）→ 只用外撥回電，不問本機</b></td></tr><tr><td>暫停交易</td><td>暫停轉出＋外撥回電＋信任聯絡人（客戶事先約定，只告知「有交易待確認」）＋送分析師。解除需分析師按下，確認後 30 分內解除。法源：詐欺犯罪危害防制條例之暫停機制與電子銀行契約（待法遵確認）</td></tr><tr><td>收款端</td><td>疑似人頭帳戶提報（第二類指標）。警示帳戶由警方通報後設定，與受害者帳戶無關</td></tr></table></div>' +
      '<div class="card"><h3>訊號來源與狀態</h3><table><tr><th>訊號</th><th>狀態</th></tr><tr><td>登入時段、安全設定變更、新增收款人、轉帳金額／收款人／間隔</td><td>網銀／App 既有交易與設定紀錄</td></tr><tr><td>收款端第二類指標（新開戶、多方匯入）</td><td>本行帳戶或跨行通報資料；他行帳戶常拿不到</td></tr><tr><td>無障礙服務／遠端控制、螢幕疊加、通話中</td><td><span class="pill prop">提議訊號</span> 主要在 Android 可行；iOS 多半拿不到。可在賽跑頁關閉看影響</td></tr><tr><td>確認頁停留時間（操作節奏）</td><td><span class="pill prop">提議訊號</span> App 內計時，兩平台可行</td></tr></table><p class="small muted">行為分析需符合個資法之特定目的與告知；提議訊號需在 App 隱私權告知中列明並取得同意。</p></div>' +
      '<div class="card"><h3>對照金管會《金融業運用 AI 指引》六大原則</h3><table><tr><td>治理與問責</td><td>暫停與解除都由分析師按下；雜湊鏈稽核紀錄</td></tr><tr><td>公平與以人為本</td><td>夜班護理師 0 摩擦；困難負例誤擾逐項公開</td></tr><tr><td>隱私與客戶權益</td><td>客戶訊息用核定範本；LLM 不碰 PII；信任聯絡人不揭露金額</td></tr><tr><td>穩健與安全</td><td>確定性統計、本機 &lt; 50 ms；LLM 掛掉不影響處置</td></tr><tr><td>透明與可解釋</td><td>每一句理由都連回事件與 LLR 數值</td></tr><tr><td>永續發展</td><td>每次暫停只呼叫 1 次小模型</td></tr></table><p class="small muted">原則名稱依指引公開版本整理，簡報前再核對原文。</p></div>' +
      '<div class="card"><h3>既有做法，以及我們多做了什麼</h3><ul class="small"><li><b>國際廠商</b>：BioCatch、Feedzai／Revelock、ThreatFabric、Cleafy 已在做登入後行為與遠端控制偵測。我們不宣稱這個類別是新的。</li><li><b>國內銀行</b>：已有螢幕分享偵測、轉帳暫停鎖、信任裝置管理、僅限 App 的驗證通知等措施。</li><li><b>我們多的</b>：(1) 台灣出金鏈語意（人頭 → 電支儲值 → 禮券）；(2) 跨受害者 campaign 連結與全行預先冷卻；(3) 「裝置不可信就不問本機」的處置設計；(4) 以 time-to-stop、流失金額、等誤擾比較來報告，而不是 AUC。</li></ul></div>' +
      '<div class="card"><h3>Pilot 計畫（銀行買的是 pilot，不是平台）</h3><table><tr><th>階段</th><th>做什麼</th><th>KPI</th></tr><tr><td>Phase 0</td><td>3 個月內部 session log 影子模式回測</td><td>偵測提前量、可避免流失金額</td></tr><tr><td>Phase 1</td><td>只評分＋分析師告警，不自動處置</td><td>誤擾率、每案分析師分鐘數</td></tr><tr><td>Phase 2</td><td>只對新收款人啟用冷卻</td><td>流失金額、客訴數</td></tr></table></div>';
  }

  /* ================= Demo 模式 ================= */
  var DM = { on: false, i: 0, tok: 0, paused: false, timer: null };
  function spot(sel) { $$('.spot').forEach(function (x) { x.classList.remove('spot'); }); if (sel) { var el = $(sel); if (el) { el.classList.add('spot'); el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } } }
  function firstTxIdx() { return R.txIdx[0]; }
  function userSpeed() { return +$('#speedSel').value || 1; }
  var STEPS = [
    { title: '開場', text: '凌晨兩點，王小明在睡覺。他的手機在「自己」轉帳：密碼 ✓、OTP ✓、本人綁定手機 ✓。2FA 證明的是手機，不是人。', dur: 7000,
      enter: async function () { showTab('race'); $('#propToggle').checked = true; loadScenario('A'); spot('.context'); } },
    { title: '情境 A・登入後 1 分鐘', text: '本人手機登入、2FA 全過。接著關閉指紋登入、解除裝置綁定、新增兩個收款人。藍線是累積證據 S：每個事件都把它往上推，已經超過暫停門檻。', dur: 2500,
      enter: async function (tok) { showTab('race'); loadScenario('A'); spot('#raceMain'); await play(function () { return R.i >= firstTxIdx(); }); } },
    { title: '第 1 筆轉帳：業界的本機確認被惡意程式按掉', text: '今日管控對新收款人跳出 App 推播確認，惡意程式自動按下「是我」，放行。Session DNA 判定這支手機在本 session 已被降級，本機回覆一律不採計，直接暫停交易並外撥。', dur: 8500,
      enter: async function (tok) { spot('#phone'); if (R.scn.id !== 'A' || R.i !== firstTxIdx()) { loadScenario('A'); await play(function () { return R.i >= firstTxIdx(); }); if (tok !== DM.tok) return; } await play(function () { return R.i > firstTxIdx(); }); } },
    { title: '第二通道：信任聯絡人', text: '外撥本人無人接聽（凌晨，本人在睡覺），改問客戶事先約定的信任聯絡人。不揭露金額與收款人，只問「現在是不是他本人」。我們從不問那支被控制的手機。', dur: 7500,
      enter: async function (tok) {
        spot('#contactWrap');
        if (R.scn.id !== 'A' || R.i <= firstTxIdx()) { loadScenario('A'); await play(function () { return R.i > firstTxIdx(); }); if (tok !== DM.tok) return; }
        await sleep(1700); if (tok !== DM.tok) return;
        if (R.contact !== 'ring') { R.contact = 'ring'; renderContact(); }
        await sleep(2200); if (tok !== DM.tok) return;
        var b = $('#cNo'); if (b) b.click();
      } },
    { title: '今日管控被拆單繞過', text: '每筆都低於非約定單筆 3 萬、累計不到 10 萬；只新增 3 個人頭（門檻是 4），其餘走電支儲值與禮券。不是規則不存在，是規則被拆單繞過。', dur: 6500,
      enter: async function (tok) { spot('#lanes'); if (R.scn.id !== 'A') { loadScenario('A'); } state.speed = 2.2; await play(); if (tok === DM.tok) state.speed = userSpeed(); } },
    { title: '分析師案件卡', text: '每一句理由都連回時間軸上的事件與 LLR 數值。給客戶的訊息是核定範本、由原因碼組成；LLM 只寫給分析師的摘要與外撥腳本（標示「模擬回應」，可看實際 Prompt）。暫停與解除都要分析師按。', dur: 10000,
      enter: async function (tok) { state.scnId = 'A'; showTab('case'); spot('#reasonList'); await sleep(2500); if (tok !== DM.tok) return; var li = $('#reasonList li'); if (li) li.click(); await sleep(3000); if (tok !== DM.tok) return; spot('.llm'); } },
    { title: '情境 B・攻擊者學乖了：不碰設定', text: '這次不關指紋、不改設定，也沒有 Android 提議訊號。單一硬規則 0 次觸發；深夜 + 新收款人 + 電支出金鏈一點一點累積，第 2 筆暫停。這就是為什麼要統計，而不只是一條 if。', dur: 6000,
      enter: async function (tok) { showTab('race'); loadScenario('B'); spot('#raceMain'); state.speed = 1.6; await play(); if (tok === DM.tok) state.speed = userSpeed(); } },
    { title: '情境 C・誠實揭露：慢速滴漏', text: '連續 3 晚、每筆不到 1 萬。單晚證據不夠，跨 session 累積到第 3 晚第 5 筆才暫停，前 4 筆已流失。比今日管控少流失，但不是零。', dur: 6500,
      enter: async function (tok) { showTab('race'); loadScenario('C'); spot('#raceMain'); state.speed = 1.8; await play(); if (tok === DM.tok) state.speed = userSpeed(); } },
    { title: '情境 D・夜班護理師 02:30 轉房租', text: '凌晨不等於可疑。林小芳每月這個時間轉同樣金額給同一個房東，證據是負的：0 摩擦、不打擾任何人。', dur: 6000,
      enter: async function (tok) { showTab('race'); loadScenario('D'); spot('#raceMain'); await play(); } },
    { title: '評估：等誤擾比較（合成資料）', text: '400 個正常 session（含 30% 困難負例）× 240 個攻擊變體，在瀏覽器即時重算。在與今日管控相同的硬性誤擾下比較攔截率；冷卻造成的軟性誤擾也公開列出。', dur: 9500,
      enter: async function (tok) { showTab('eval'); await sleep(600); spot('#sweep'); } },
    { title: '跨案件 Campaign', text: '今晚 5 位受害者共用 3 個人頭帳戶與 2 個出金管道：是同一批人。提報疑似人頭帳戶、全行預先冷卻，另外 2 位今晚剛新增這些收款人的客戶被提前保護。', dur: 9000,
      enter: async function (tok) { showTab('campaign'); spot('#campSide'); } },
    { title: '結尾', text: '今日管控：17 筆全數入帳。不是你本人：第 1 筆就暫停、0 元入帳。2FA 證明手機，不證明人；而我們從不問那支被控制的手機。', dur: 12000,
      enter: async function (tok) { showTab('race'); loadScenario('A'); fastForward(); spot('#gap'); } }
  ];
  function demoRender() {
    var s = STEPS[DM.i];
    $('#demoStep').innerHTML = '<b>Demo ' + (DM.i + 1) + ' / ' + STEPS.length + '</b>・' + esc(s.title) + (DM.paused ? '（已暫停自動前進）' : '');
    $('#demoText').textContent = s.text;
    $('#demoProg').style.width = ((DM.i + 1) / STEPS.length * 100) + '%';
    $('#dPause').textContent = DM.paused ? '▶ 繼續' : '❚❚ 暫停';
  }
  async function demoGo(i) {
    if (i < 0) i = 0;
    if (i >= STEPS.length) { demoGo(STEPS.length - 1); return; }
    clearTimeout(DM.timer); var tok = ++DM.tok; DM.i = i; state.speed = userSpeed(); demoRender();
    await STEPS[i].enter(tok);
    if (tok !== DM.tok) return;
    schedule(tok);
  }
  function schedule(tok) {
    clearTimeout(DM.timer);
    if (DM.paused || DM.i >= STEPS.length - 1) return;
    DM.timer = setTimeout(function () { if (tok === DM.tok && !DM.paused) demoGo(DM.i + 1); }, STEPS[DM.i].dur);
  }
  function demoStart() { DM.on = true; DM.paused = false; document.body.classList.add('demo-on'); $('#demoBar').classList.remove('hidden'); caseState.status = 'hold'; demoGo(0); }
  function demoStop() { DM.on = false; DM.tok++; clearTimeout(DM.timer); state.speed = userSpeed(); document.body.classList.remove('demo-on'); $('#demoBar').classList.add('hidden'); spot(null); }
  $('#demoBtn').onclick = demoStart;
  $('#dNext').onclick = function () { pause(); demoGo(DM.i + 1); };
  $('#dPrev').onclick = function () { pause(); demoGo(DM.i - 1); };
  $('#dPause').onclick = function () { DM.paused = !DM.paused; demoRender(); if (!DM.paused) schedule(DM.tok); else clearTimeout(DM.timer); };
  $('#dExit').onclick = demoStop;
  document.addEventListener('keydown', function (e) { if (!DM.on) return; if (e.key === 'ArrowRight') $('#dNext').click(); if (e.key === 'ArrowLeft') $('#dPrev').click(); if (e.key === 'Escape') demoStop(); });

  /* init */
  renderAbout();
  loadScenario('A');
  if (/[?&]demo=1/.test(location.search)) demoStart();
})();
