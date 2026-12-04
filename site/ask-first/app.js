/* 先問一句 Ask-First — UI 與 Demo 模式 */
(function () {
  'use strict';
  var D = window.AF_DATA, AF = window.AF, HYP = D.HYP;
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function signed(x) { if (x > 9.9) return '> +9.9'; if (x < -9.9) return '< −9.9'; return (x >= 0 ? '+' : '−') + Math.abs(x).toFixed(1); }
  function nowT() { var d = new Date(); return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2) + ':' + ('0' + d.getSeconds()).slice(-2); }

  // ---------- 狀態 ----------
  var bankKey = new Uint8Array(32);
  (window.crypto && window.crypto.getRandomValues) ? window.crypto.getRandomValues(bankKey) : bankKey.forEach(function (_, i) { bankKey[i] = Math.floor(Math.random() * 256); });
  var audit = new AF.AuditLog(), bucket = new AF.TokenBucket(1050);
  var llm = { cache: {}, calls: 0, hits: 0, waited: 0, lastKey: '' };
  var openCases = {};          // caseId -> {persona, ts}
  var protectedTotal = 0;
  var st, R, cs;               // st: 案件狀態；R: 評估結果；cs: 案件流程狀態
  var personaOrder = ['chen', 'li', 'wang'];

  function log(actor, action, detail) { return audit.append(actor, action, detail).then(function () { renderAudit(); }); }
  function newCase(pid) {
    st = { persona: D.PERSONAS[pid], notes: [], noteTimes: [], answers: {}, asked: [], ageWeight: +$('#ageW').value / 100, payeeTier: $('#tierSel').value || null };
    cs = { held: false, notified: false, caseId: null, code: null, verified: false, paused: false, released: false, phoneStage: 'idle' };
    llm.lastKey = '';
    log('系統', '開啟關懷案件', { persona: st.persona.short, request: st.persona.request, amount: st.persona.amount });
    setPhone('idle');
    update();
  }

  function addNote(text) {
    text = String(text).trim(); if (!text) return;
    st.notes.push(text); st.noteTimes.push(nowT());
    log('行員', '新增筆記', { note: AF.maskPII(text) });
    update();
  }
  function answer(qid, a, replyText) {
    if (st.asked.indexOf(qid) < 0) st.asked.push(qid);
    st.answers[qid] = a;
    if (replyText) { st.notes.push('客戶說：' + replyText); st.noteTimes.push(nowT()); }
    log('行員', '記錄回答', { q: AF.QMAP[qid].intent, a: a });
    update();
  }
  function answerWithReply() {
    if (!R.next) return;
    var q = R.next.q, rep = st.persona.replies[q.id] || { a: 'no', text: '沒有。' };
    answer(q.id, rep.a, rep.text);
  }

  // ---------- 主繪製 ----------
  function update() {
    R = AF.assess(st);
    renderPersonaSeg(); renderCustomer(); renderPayee(); renderContext(); renderContact();
    renderNotes(); renderNext(); renderLLM(); renderRisk(); renderContra(); renderWhy(); renderCite(); renderActions();
    renderAudit();
  }

  function renderPersonaSeg() {
    $('#personaSeg').innerHTML = personaOrder.map(function (id) {
      var p = D.PERSONAS[id];
      return '<button data-p="' + id + '" class="' + (st.persona.id === id ? 'active' : '') + '">' + esc(p.short) + '<small>' + esc(p.tag) + '</small></button>';
    }).join('');
  }
  function renderCustomer() {
    var p = st.persona;
    $('#cardCustomer').innerHTML =
      '<h3>客戶與交易 <span class="muted">' + esc(p.idMasked) + '</span></h3>' +
      '<div class="who"><div class="avatar">' + esc(p.short.charAt(0)) + '</div><div><b>' + esc(p.name) + '</b><small>' + p.age + ' 歲 · 示範銀行 板橋分行（虛構）</small></div></div>' +
      '<div class="muted">' + esc(p.request) + '</div>' +
      '<div class="amount">' + AF.fmtNT(p.amount) + '</div>' +
      '<dl class="kv"><dt>近 12 月匯款中位數</dt><dd>' + AF.fmtNT(p.median12m) + '</dd>' +
      (p.depositTotal ? '<dt>解約定存本金</dt><dd>' + AF.fmtNT(p.depositTotal) + '</dd>' : '') + '</dl>';
  }
  function renderPayee() {
    var p = st.persona, py = p.payee, el = $('#cardPayee');
    if (!py) { el.innerHTML = '<h3>收款人</h3><div class="muted">現金提領，無收款帳戶。銀行看不到錢的下一站——只能靠對話。</div>'; return; }
    var tier = st.payeeTier || py.tier;
    var rows = '<dt>收款行</dt><dd>' + esc(py.bank) + '</dd><dt>戶名</dt><dd>' + esc(py.name) + '</dd><dt>帳號</dt><dd>' + esc(py.account) + '</dd>' +
      '<dt>今日新增收款人</dt><dd>' + (py.addedToday ? '是' : '否') + '</dd>' +
      '<dt>共享警示名單</dt><dd>' + (py.alertHit ? '<span class="badge bad">命中</span>' : '<span class="badge">未命中</span>') + '</dd>';
    if (tier === 'A' && py.tierA) rows += '<dt>開戶天數</dt><dd>' + py.tierA.ageDays + ' 天</dd><dt>不相關帳戶匯入</dt><dd>' + py.tierA.fanIn + ' 個</dd>';
    el.innerHTML = '<h3>收款人 <span class="badge ' + (tier === 'A' ? 'tierA">Tier A 本行' : 'tierB">Tier B 跨行') + '</span></h3><dl class="kv">' + rows + '</dl>' +
      '<div class="payee-note">' + (tier === 'A' ? '本行收款人：可看到開戶天數、匯入來源等第二類指標。' : '跨行收款人：銀行只看得到共享警示名單。名單未命中 ≠ 安全，接下來要靠對話。') +
      (st.payeeTier && st.payeeTier !== py.tier ? '<br><b>（目前為假設情境，非此角色實際資料層級）</b>' : '') + '</div>';
  }
  function renderContext() {
    var ctx = R.evidence.filter(function (e) { return e.source === '情境'; });
    var html = ctx.map(function (e) {
      return '<li><span>' + esc(e.label) + (e.detail ? ' <span class="muted">' + esc(e.detail) + '</span>' : '') + '</span><span class="pts ' + (e.contrib < 0 ? 'neg' : '') + '">' + signed(e.contrib) + '</span></li>';
    }).join('');
    var py = st.persona.payee;
    if (py && (st.payeeTier || py.tier) === 'B' && !py.alertHit) html += '<li class="info"><span>共享警示名單未命中（不加分，也不減分）</span><span class="pts">±0</span></li>';
    if (st.persona.age >= 65 && st.ageWeight === 0) html += '<li class="info"><span>年齡權重已調為 0%</span><span class="pts">±0</span></li>';
    $('#ctxList').innerHTML = html || '<li class="info"><span>無</span><span class="pts">—</span></li>';
  }
  function renderContact() {
    var c = st.persona.contact;
    $('#cardContact').innerHTML = '<h3>指定聯絡人 <span class="muted">客戶事先同意</span></h3>' +
      '<div class="contact-line"><b>' + esc(c.who) + '</b>　' + esc(c.phone) + '</div><div class="contact-line muted" style="margin-top:4px">通知範圍：' + esc(c.scope) + '</div>';
  }
  function hlHTML(text) {
    return AF.highlight(text).map(function (seg) { return seg.cls ? '<mark class="' + seg.cls + '">' + esc(seg.text) + '</mark>' : esc(seg.text); }).join('');
  }
  function renderNotes() {
    var el = $('#notes');
    el.innerHTML = st.notes.length ? st.notes.map(function (n, i) { return '<li><span class="t">' + st.noteTimes[i] + '</span><span>' + hlHTML(n) + '</span></li>'; }).join('')
      : '<li class="empty">還沒有筆記。點下方片語或輸入客戶說的話；系統會即時標出話術、用途與矛盾。</li>';
    el.scrollTop = el.scrollHeight;
  }
  function renderNext() {
    var el = $('#cardNext');
    if (R.decision === 'release') {
      el.innerHTML = '<h3>下一步</h3><div class="decision release">✓ 已問 ' + R.answered + ' 題，證據指向正常交易，可放行</div>' +
        '<div class="reply-hint">風險等級降到「觀察」，且已達最低提問數（2 題）。決定權在行員。</div>'; return;
    }
    if (R.decision === 'contact') {
      el.innerHTML = '<h3>下一步</h3><div class="decision contact">⚠ 證據已足夠：建議暫緩，並請客戶與家人確認</div>' +
        '<div class="reply-hint">不再追問細節，避免客戶覺得被審問。改用右側「建議說法」，由行員決定是否通知指定聯絡人。</div>'; return;
    }
    if (!R.next) { el.innerHTML = '<h3>下一步</h3><div class="muted">題庫已問完，請行員依現有證據判斷。</div>'; return; }
    var q = R.next.q, top = R.ranking.slice(0, 3), mx = top[0].eig || 1;
    var rep = st.persona.replies[q.id];
    el.innerHTML = '<h3>下一題 <span class="muted">期望資訊增益最高（不是照表念）</span></h3>' +
      '<div class="q">' + esc(q.text) + '</div>' +
      '<div class="eig">' + top.map(function (x, i) {
        return '<div class="eig-row ' + (i === 0 ? 'first' : '') + '"><span>' + esc(x.q.intent) + '</span><span class="bar"><i style="width:' + Math.max(4, x.eig / mx * 100) + '%"></i></span><span>' + x.eig.toFixed(2) + '</span></div>';
      }).join('') + '<div class="typo-cap">單位：bits（對「詐騙 vs 正常」的資訊增益，加 15% 樣態資訊）</div></div>' +
      '<div class="answers"><button class="btn ghost" data-a="yes">是</button><button class="btn ghost" data-a="no">否</button><button class="btn ghost" data-a="unsure">不確定／拒答</button></div>' +
      (rep ? '<div class="reply-hint">角色劇本回覆：「' + esc(rep.text) + '」<button class="btn sm" id="btnReply">帶入</button></div>' : '');
  }

  function renderLLM() {
    var resp = AF.cannedResponse(st, R), prm = AF.buildPrompt(st, R);
    var key = st.persona.id + ':' + st.notes.length + ':' + (R.decision || (R.next && R.next.q.id));
    if (key !== llm.lastKey) {
      llm.lastKey = key;
      if (llm.cache[key]) llm.hits++;
      else { llm.cache[key] = 1; llm.calls++; llm.waited = bucket.take(); }
    }
    $('#llmBody').innerHTML = '<div class="say">' + esc(resp.sentence) + '</div>' +
      (resp.face_saving ? '<div class="face"><b>給行員的台階：</b>' + esc(resp.face_saving) + '</div>' : '') +
      (resp.contradiction ? '<div class="face"><b>矛盾一句話：</b>' + esc(resp.contradiction) + '</div>' : '');
    $('#promptBox').innerHTML = '<span class="k">// system</span>\n' + esc(prm.system) + '\n\n<span class="k">// user（個資已在本機遮蔽）</span>\n' + esc(prm.user) +
      '\n\n<span class="k">// 模擬回應（明天改接 Bedrock Claude Haiku）</span>\n' + esc(JSON.stringify(resp, null, 2));
    $('#llmMeta').textContent = '每回合 1 次批次呼叫 · 1.05 秒 token bucket（最近一次需排隊 ' + llm.waited + ' ms）· 模擬呼叫 ' + llm.calls + ' 次、快取命中 ' + llm.hits + ' 次 · 本頁 0 次真實連網';
  }

  // 半圓儀表：S 從 −4 到 +8
  var SMIN = -4, SMAX = 8;
  function ang(S) { var t = (Math.max(SMIN, Math.min(SMAX, S)) - SMIN) / (SMAX - SMIN); return 180 - t * 180; }
  function arcPath(a0, a1, r) {
    var cx = 120, cy = 120, p = function (a) { var rad = a * Math.PI / 180; return [cx + r * Math.cos(rad), cy - r * Math.sin(rad)]; };
    var s = p(a0), e = p(a1); return 'M' + s[0].toFixed(1) + ' ' + s[1].toFixed(1) + ' A' + r + ' ' + r + ' 0 0 1 ' + e[0].toFixed(1) + ' ' + e[1].toFixed(1);
  }
  function initGauge() {
    var b = [SMIN, -1, 1.5, 3.5, SMAX], cols = ['var(--t0)', 'var(--t1)', 'var(--t2)', 'var(--t3)'], names = ['觀察', '關懷', '暫緩', '聯絡'], svg = '';
    for (var i = 0; i < 4; i++) {
      svg += '<path d="' + arcPath(ang(b[i]) - 0.8, ang(b[i + 1]) + 0.8, 96) + '" stroke="' + cols[i] + '" stroke-width="18" fill="none" opacity=".9"/>';
      var mid = (ang(b[i]) + ang(b[i + 1])) / 2, rad = mid * Math.PI / 180;
      svg += '<text x="' + (120 + 72 * Math.cos(rad)).toFixed(1) + '" y="' + (124 - 72 * Math.sin(rad)).toFixed(1) + '" font-size="10.5" text-anchor="middle" fill="#6b7684" font-weight="700">' + names[i] + '</text>';
    }
    svg += '<g id="needle" style="transform-origin:120px 120px;transition:transform .9s cubic-bezier(.2,.9,.2,1)"><path d="M120 116 L206 120 L120 124 Z" fill="#14202e"/></g><circle cx="120" cy="120" r="8" fill="#14202e"/><circle cx="120" cy="120" r="3" fill="#fff"/>';
    $('#gauge').innerHTML = svg;
  }
  function renderRisk() {
    $('#needle').style.transform = 'rotate(' + (-ang(R.S)) + 'deg)';
    $('#tierLine').innerHTML = '<div class="tier-name" style="color:' + R.tier.color + '">' + R.tier.name + '</div><div class="tier-hint">' + esc(R.tier.hint) + '</div>' +
      '<div class="score-chip">證據分數 S = ' + signed(R.S) + '（log-odds，等級門檻 −1 / 1.5 / 3.5）</div>';
    var rows = HYP.slice(1).map(function (h, j) { return { h: h, L: R.L[j + 1] }; });
    $('#typoBars').innerHTML = rows.map(function (x) {
      var w = Math.max(3, Math.min(100, (x.L + 4) / 12 * 100)), t = AF.tierOf(x.L);
      return '<div class="typo-row ' + (x.h === R.topTyp && R.S > -1 ? 'top' : '') + '"><span>' + esc(D.HYP_LABEL[x.h]) + '</span><span class="bar"><i style="width:' + w + '%;background:' + t.color + '"></i></span><span>' + signed(x.L) + '</span></div>';
    }).join('') + '<div class="typo-cap">各樣態相對「正常交易」的證據分數；未校準，不是機率。</div>';
  }
  function renderContra() {
    var el = $('#cardContra'), cs2 = R.contradictions, html = '<h3>故事 vs 金流 <span class="muted">客戶說的用途 ↔ 銀行看到的資料</span></h3>';
    if (cs2.length) html += cs2.map(function (c) {
      return '<div class="contra-item"><span class="claim strike">' + esc(c.claim) + '</span>' + (c.counted ? ' <small>（已計入提問）</small>' : '') + '<span class="fact">' + esc(c.fact) + '</span></div>';
    }).join('');
    else if (R.consistency) html += '<div class="consist">✓ ' + esc(R.consistency.label) + '</div>';
    else html += '<div class="empty-state">' + (R.purpose ? '說明的用途「' + esc(R.purpose.p.label) + '」目前與收款資料沒有矛盾。' : '客戶說明用途後，系統會對照收款人型態、金額與開戶資料。') + '</div>';
    if (R.coached.fired) html += '<div class="coach">「像被教過的答案」：「' + esc(R.coached.note.replace(/^客戶(說|提到)[：:]?/, '')) + '」與 165 常見教唆說詞「' + esc(R.coached.line) + '」相似度 ' + R.coached.sim.toFixed(2) + '（字元 n-gram TF-IDF）</div>';
    el.innerHTML = html;
  }
  function renderWhy() {
    var ev = R.evidence.filter(function (e) { return Math.abs(e.contrib) >= 0.05; }).slice(0, 9);
    $('#whyList').innerHTML = ev.map(function (e) {
      return '<li><span class="src s-' + e.source + '">' + e.source + '</span><span>' + esc(e.label) + (e.detail ? ' <span class="d">' + esc(e.detail) + '</span>' : '') + '</span><span class="c ' + (e.contrib < 0 ? 'neg' : '') + '">' + signed(e.contrib) + '</span></li>';
    }).join('') || '<li><span></span><span class="muted">尚無證據</span><span></span></li>';
  }
  function renderCite() {
    var el = $('#cardCite');
    if (!R.cite) { el.innerHTML = '<h3>165 依據</h3><div class="empty-state">出現話術或矛盾時，系統會附上對應的 165 公告，讓行員有憑據可說。</div>'; return; }
    var n = R.cite.notice;
    el.innerHTML = '<h3>165 依據 <span class="muted">TF-IDF 檢索 + 樣態對應</span></h3><div class="cite"><small>165 公告 ' + esc(n.id) + '（示意摘要；正式版引用 data.gov.tw 38262 原文）</small><b>' + esc(n.title) + '</b><p>' + esc(n.body) + '</p></div>';
  }
  function renderActions() {
    var el = $('#cardActions'), t = R.tier.id, canHold = t === 'hold' || t === 'contact';
    var html = '<h3>行員決定 <span class="muted">AI 不會自己按</span></h3>';
    if (cs.released) html += '<div class="status-line ok">✓ 行員已放行，紀錄已寫入稽核</div>';
    if (cs.held) html += '<div class="status-line">已暫緩辦理，主管覆核中（依詐防條例／異常交易管理辦法）</div>';
    if (cs.notified) html += '<div class="status-line">已通知 ' + esc(st.persona.contact.who) + '。案件碼 <b>' + cs.code + '</b>（家屬須自行撥打官方客服報碼）</div>';
    if (cs.verified) html += '<div class="status-line ok">✓ 家屬已透過官方客服驗證案件碼，正在與客戶通話</div>';
    if (cs.paused) html += '<div class="status-line ok">✓ 客戶決定暫緩交易，改天與家人一起再來</div>';
    if (!cs.released && !cs.paused) {
      if (!cs.held) html += '<button class="btn warn big" id="btnHold" ' + (canHold ? '' : 'disabled') + '>請主管覆核・暫緩辦理</button>';
      if (!cs.notified) html += '<button class="btn danger big" id="btnNotify" ' + (canHold ? '' : 'disabled') + '>通知指定聯絡人</button>';
      if (cs.verified) html += '<button class="btn ok big" id="btnPause">客戶決定暫緩交易</button>';
      if (!cs.notified) html += '<button class="btn ghost big" id="btnRelease">行員放行</button>';
      if (!canHold && !cs.notified) html += '<div class="hint">風險等級達「暫緩」才開放通知；任何時候都由行員決定。</div>';
    }
    html += '<div class="protected"><small>本場模擬已保住的金額</small><div class="n" id="protN">' + AF.fmtNT(protectedTotal) + '</div><small>模擬數字，非實際成效</small></div>';
    el.innerHTML = html;
  }

  // ---------- 動作 ----------
  function doHold() { cs.held = true; log('行員', '暫緩辦理・主管覆核', { tier: R.tier.name, S: AF.round(R.S, 2) }); update(); }
  function doRelease() {
    if ((R.tier.id === 'hold' || R.tier.id === 'contact') && !window.confirm('目前風險等級為「' + R.tier.name + '」，確定要放行嗎？（會寫入稽核紀錄）')) return;
    cs.released = true; log('行員', '放行', { tier: R.tier.name, questions: R.answered }); update();
  }
  function familyMessage(code) {
    return '【示範銀行】您好，您是 ' + esc(st.persona.name) + ' 登記的指定聯絡人。她目前在本行臨櫃辦理一筆大額交易，行員希望家人協助關心。<br><br>' +
      '請您<b>自行</b>撥打本行官方客服 <b>0800-000-000</b>（請以官網或存摺上的號碼為準），並報上案件碼：<br><span class="code">' + (code || '______') + '</span><br>或直接打電話給您的家人。' +
      '<span class="nolink">本訊息不含任何連結，也不會要求您提供密碼或匯款。</span>';
  }
  function openNotifyModal() {
    var c = st.persona.contact;
    $('#modalCard').innerHTML = '<h3>通知指定聯絡人？</h3><div class="scope">對象：<b>' + esc(c.who) + '</b>（' + esc(c.phone) + '）<br>通知範圍（依同意書）：' + esc(c.scope) + '</div>' +
      '<div class="msg-preview">' + familyMessage(null).replace(/<span class="code">______<\/span>/, '<span class="code">（送出時產生）</span>') + '</div>' +
      '<div class="scope muted">訊息不含金額、帳號、詐騙類型與通關密語。這個決定由行員做出，會寫入稽核紀錄。</div>' +
      '<div class="modal-actions"><button class="btn ghost" id="mCancel">取消</button><button class="btn danger" id="mOk">確認通知</button></div>';
    $('#modal').hidden = false;
    return new Promise(function (res) {
      $('#mCancel').onclick = function () { $('#modal').hidden = true; res(false); };
      $('#mOk').onclick = function () { $('#modal').hidden = true; doNotify().then(function () { res(true); }); };
    });
  }
  function doNotify() {
    var caseId = 'CASE-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '-' + st.persona.id.toUpperCase() + '-' + Math.floor(Math.random() * 1e6);
    return AF.caseCode(bankKey, caseId).then(function (code) {
      openCases[caseId] = { persona: st.persona.id };
      cs.notified = true; cs.caseId = caseId; cs.code = code;
      log('行員', '通知指定聯絡人', { to: st.persona.contact.who, scope: '大額臨櫃交易需關心', caseCode: code, tier: R.tier.name, why: R.evidence.slice(0, 3).map(function (e) { return e.label; }) });
      update(); setPhone('message'); buzz();
    });
  }
  // 官方客服端：重算所有開啟中案件的 HMAC，比對案件碼
  function verifyCode(code) {
    var ids = Object.keys(openCases);
    return Promise.all(ids.map(function (id) { return AF.caseCode(bankKey, id); })).then(function (codes) {
      var i = codes.indexOf(String(code).trim());
      return i >= 0 ? ids[i] : null;
    });
  }
  function doPause() {
    cs.paused = true; protectedTotal += st.persona.amount;
    log('客戶', '決定暫緩交易', { amount: st.persona.amount });
    update(); countUp();
  }
  function countUp() {
    var el = $('#protN'); if (!el) return; var target = protectedTotal, start = Math.max(0, target - st.persona.amount), t0 = performance.now();
    (function f(t) { var k = Math.min(1, (t - t0) / 1400), v = start + (target - start) * (1 - Math.pow(1 - k, 3)); var e2 = $('#protN'); if (e2) e2.textContent = AF.fmtNT(v); if (k < 1) requestAnimationFrame(f); })(t0);
  }

  // ---------- 家屬手機 ----------
  function buzz() {
    var ph = $('#phone'); ph.classList.add('show'); ph.setAttribute('aria-hidden', 'false');
    ph.classList.remove('buzz'); void ph.offsetWidth; ph.classList.add('buzz');
    try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate([180, 90, 180]); } catch (e) { }
    try {
      var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      var ac = buzz.ac || (buzz.ac = new AC()), t = ac.currentTime;
      [0, 0.18].forEach(function (d) { var o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = 880; g.gain.setValueAtTime(0.0001, t + d); g.gain.exponentialRampToValueAtTime(0.15, t + d + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.14); o.connect(g); g.connect(ac.destination); o.start(t + d); o.stop(t + d + 0.16); });
    } catch (e) { }
  }
  function setPhone(stage) {
    cs && (cs.phoneStage = stage);
    var body = $('#phoneBody');
    if (stage === 'idle') { body.innerHTML = '<div class="phone-idle">這是 ' + esc(st ? st.persona.contact.who : '家屬') + ' 的手機。<br>行員按下「通知指定聯絡人」後，訊息會出現在這裡。</div>'; return; }
    var msg = '<div class="push"><b>示範銀行</b>　現在<br>您登記的家人正在臨櫃辦理大額交易，請自行撥打官方客服確認。</div>' +
      '<div class="bubble">' + familyMessage(cs.code) + '</div>' +
      '<div class="family-tip">💬 打給家人時，用你們<b>自己約定的通關密語</b>確認是本人。銀行不知道、也不會傳送這組密語。</div>';
    if (stage === 'message') { body.innerHTML = msg + '<button class="btn" id="phDial">我自己撥打官方客服</button>'; return; }
    if (stage === 'dial' || stage === 'verified' || stage === 'bad') {
      body.innerHTML = msg + '<div class="dial"><div class="muted" style="text-align:center;font-size:12px">撥號中（自行輸入的官方號碼）</div><div class="num">0800-000-000</div>' +
        '<div class="muted" style="font-size:12px;margin-bottom:4px">語音：請輸入 6 位數案件碼</div><input id="phCode" inputmode="numeric" maxlength="6" placeholder="••••••">' +
        '<button class="btn" id="phVerify" style="margin-top:8px">送出驗證</button><div class="res" id="phRes"></div>' +
        '<div style="text-align:center;margin-top:6px"><button class="link" id="phFake" style="margin:0">試試偽造的案件碼</button></div></div>';
      body.scrollTop = body.scrollHeight;
    }
  }
  function phoneVerify(code) {
    var res = $('#phRes');
    return verifyCode(code).then(function (id) {
      if (id && id === cs.caseId) {
        res.className = 'res ok'; res.textContent = '✓ 案件碼有效：示範銀行 板橋分行（虛構）臨櫃案件。正在為您轉接臨櫃行員。';
        cs.verified = true; log('家屬', '官方客服驗證案件碼成功', { caseCode: code }); update();
      } else {
        res.className = 'res bad'; res.textContent = '✕ 查無此案件碼。若有人以銀行名義給您其他號碼或連結，請直接撥 165。';
        log('官方客服', '案件碼驗證失敗', { tried: String(code).slice(0, 6) });
      }
      $('#phRes').scrollIntoView({ block: 'nearest' });
    });
  }

  // ---------- 稽核紀錄 ----------
  function renderAudit(badSeq) {
    var tb = $('#auditBody'); if (!tb) return;
    tb.innerHTML = audit.entries.slice().reverse().map(function (e) {
      return '<tr class="' + (badSeq === e.seq ? 'bad' : '') + '"><td>' + e.seq + '</td><td>' + esc(e.ts.slice(11, 19)) + '</td><td>' + esc(e.actor) + '</td><td>' + esc(e.action) + '</td><td><code>' + esc(JSON.stringify(e.detail)) + '</code></td><td><code>' + esc((e.hash || '…').slice(0, 12)) + '</code></td></tr>';
    }).join('');
  }
  function verifyAudit() {
    return audit.verify().then(function (r) {
      $('#verifyResult').innerHTML = r.ok ? '<span class="ok">✓ 雜湊鏈完整：' + r.n + ' 筆紀錄皆未被修改（' + AF.cryptoModeName() + '）</span>'
        : '<span class="bad">✕ 第 ' + r.at + ' 筆驗證失敗：' + r.why + '</span>';
      renderAudit(r.ok ? null : r.at); return r;
    });
  }

  // ---------- 評估 ----------
  var lastEval = null;
  function barChart(svgSel, items, fmt, max) {
    var svg = $(svgSel), h = 200, rowH = 52, x0 = 150, w = 240;
    svg.innerHTML = items.map(function (it, i) {
      var y = 18 + i * rowH, bw = Math.max(2, it.v / max * w);
      return '<text x="0" y="' + (y + 15) + '" font-size="12.5" fill="#3b4757">' + it.label + '</text>' +
        '<text x="0" y="' + (y + 31) + '" font-size="11" fill="#6b7684">' + (it.sub || '') + '</text>' +
        '<rect x="' + x0 + '" y="' + (y + 4) + '" width="' + w + '" height="22" rx="6" fill="#f0f2f5"/>' +
        '<rect x="' + x0 + '" y="' + (y + 4) + '" width="' + bw.toFixed(1) + '" height="22" rx="6" fill="' + it.color + '"><animate attributeName="width" from="0" to="' + bw.toFixed(1) + '" dur=".6s"/></rect>' +
        '<text x="' + (x0 + Math.min(bw, w) + 6 > x0 + w - 40 ? x0 + bw - 6 : x0 + bw + 6) + '" y="' + (y + 20) + '" font-size="12.5" font-weight="700" fill="' + (x0 + bw + 6 > x0 + w - 40 ? '#fff' : '#14202e') + '" text-anchor="' + (x0 + bw + 6 > x0 + w - 40 ? 'end' : 'start') + '">' + fmt(it.v) + '</text>';
    }).join('');
    svg.setAttribute('viewBox', '0 0 400 ' + (18 + items.length * rowH));
  }
  function runEval(seed) {
    var lie = +$('#lieR').value / 100;
    var E = window.AF_EVAL.run({ seed: seed || (lastEval ? lastEval.seed : 2026), lie: lie });
    lastEval = E;
    var P = [{ k: 'full', label: '照表念完整張', sub: '現行提問單 9 題', color: '#a7b0bb' }, { k: 'sheet', label: '固定順序＋停止規則', sub: '消融對照', color: '#6f8fb8' }, { k: 'eig', label: 'EIG＋停止規則', sub: '先問一句', color: '#0e7c74' }];
    barChart('#chartQ', P.map(function (p) { return { label: p.label, sub: p.sub, color: p.color, v: E[p.k].qAll }; }), function (v) { return v.toFixed(1) + ' 題'; }, 9);
    barChart('#chartR', P.map(function (p) { return { label: p.label, sub: p.sub, color: p.color, v: E[p.k].recall * 100 }; }), function (v) { return Math.round(v) + '%'; }, 100);
    barChart('#chartF', P.map(function (p) { return { label: p.label, sub: p.sub, color: p.color, v: E[p.k].falseAlarm * 100 }; }), function (v) { return Math.round(v) + '%'; }, 100);
    var e = E.eig, s = E.sheet, f = E.full, d = e.qAll - s.qAll;
    $('#evalText').innerHTML =
      '<p><b>停止規則是主要的省時來源：</b>平均題數從 9 題降到 ' + e.qAll.toFixed(1) + ' 題（EIG），偵測率 ' + Math.round(f.recall * 100) + '% → ' + Math.round(e.recall * 100) + '%、誤報 ' + Math.round(f.falseAlarm * 100) + '% → ' + Math.round(e.falseAlarm * 100) + '%。</p>' +
      '<p><b>EIG vs 固定順序：</b>' + (Math.abs(d) < 0.05 ? '平均題數幾乎相同' : '平均差 ' + (d > 0 ? '+' : '−') + Math.abs(d).toFixed(1) + ' 題') + '。在這組合成資料上<b>看不出 EIG 明顯較好</b>；它的好處是遇到不同樣態會自動換題（例：陳阿姨說完「裝修」後，第 1 題就問檢警來電）。</p>' +
      '<p>EIG 各樣態偵測率：假檢警 ' + Math.round(e.byTyp.police * 100) + '%、假投資 ' + Math.round(e.byTyp.invest * 100) + '%、解除分期 ' + Math.round(e.byTyp.install * 100) + '%、感情 ' + Math.round(e.byTyp.romance * 100) + '%。</p>' +
      '<p class="muted">seed ' + E.seed + ' · 被教唆否認比例 ' + Math.round(E.lie * 100) + '% · 停止規則：S ≥ 3.5 聯絡；S < −1 且至少 2 題才放行；最多 6 題。</p>';
  }

  // ---------- 事件 ----------
  function bind() {
    $$('.tab').forEach(function (b) { b.addEventListener('click', function () { showView(b.dataset.view); }); });
    $('#personaSeg').addEventListener('click', function (e) { var b = e.target.closest('button[data-p]'); if (!b) return; if (demo.on) stopDemo(); newCase(b.dataset.p); });
    $('#chips').innerHTML = D.CHIPS.map(function (c) { return '<button class="chip">' + esc(c.text) + '</button>'; }).join('');
    $('#chips').addEventListener('click', function (e) { var b = e.target.closest('.chip'); if (b) addNote(b.textContent); });
    $('#noteForm').addEventListener('submit', function (e) { e.preventDefault(); addNote($('#noteInput').value); $('#noteInput').value = ''; });
    $('#cardNext').addEventListener('click', function (e) {
      var b = e.target.closest('[data-a]'); if (b && R.next) { answer(R.next.q.id, b.dataset.a); return; }
      if (e.target.id === 'btnReply') answerWithReply();
    });
    $('#cardActions').addEventListener('click', function (e) {
      var id = e.target.id;
      if (id === 'btnHold') doHold(); else if (id === 'btnNotify') openNotifyModal(); else if (id === 'btnRelease') doRelease(); else if (id === 'btnPause') doPause();
    });
    $('#btnPrompt').addEventListener('click', function () { var pb = $('#promptBox'); pb.hidden = !pb.hidden; this.textContent = pb.hidden ? '看送出的 prompt ▾' : '收起 prompt ▴'; });
    $('#ageW').addEventListener('input', function () { $('#ageWv').textContent = this.value + '%'; st.ageWeight = +this.value / 100; update(); });
    $('#tierSel').addEventListener('change', function () { st.payeeTier = this.value || null; update(); });
    $('#btnReset').addEventListener('click', function () { newCase(st.persona.id); });
    $('#btnPhone').addEventListener('click', function () { var ph = $('#phone'); ph.classList.toggle('show'); });
    $('#phoneClose').addEventListener('click', function () { $('#phone').classList.remove('show'); });
    $('#phoneBody').addEventListener('click', function (e) {
      if (e.target.id === 'phDial') { setPhone('dial'); log('家屬', '自行撥打官方客服', {}); }
      if (e.target.id === 'phVerify') phoneVerify($('#phCode').value);
      if (e.target.id === 'phFake') { $('#phCode').value = String((+cs.code + 137) % 1000000).padStart(6, '0'); phoneVerify($('#phCode').value); }
    });
    $('#btnVerify').addEventListener('click', verifyAudit);
    $('#btnTamper').addEventListener('click', function () {
      if (audit.entries.length < 2) return; var e = audit.entries[1]; e.detail = Object.assign({}, e.detail, { tampered: '有人偷偷改了這筆' }); verifyAudit();
    });
    $('#btnExport').addEventListener('click', function () {
      var blob = new Blob([JSON.stringify(audit.entries, null, 2)], { type: 'application/json' }), a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'ask-first-audit.json'; document.body.appendChild(a); a.click(); a.remove();
    });
    $('#lieR').addEventListener('input', function () { $('#lieV').textContent = this.value + '%'; runEval(); });
    $('#btnReseed').addEventListener('click', function () { runEval(Math.floor(Math.random() * 1e6)); });
    $('#btnDemo').addEventListener('click', function () { demo.on ? stopDemo() : startDemo(); });
    $('#demoNext').addEventListener('click', function () { goStep(demo.i + 1); });
    $('#demoPrev').addEventListener('click', function () { goStep(Math.max(0, demo.i - 1)); });
    $('#demoPause').addEventListener('click', function () { demo.paused = !demo.paused; this.textContent = demo.paused ? '▶ 繼續' : '⏸ 暫停'; if (!demo.paused) scheduleAuto(); else clearAuto(); });
    $('#demoExit').addEventListener('click', stopDemo);
    document.addEventListener('keydown', function (e) {
      if (!demo.on || /INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
      if (e.key === 'ArrowRight') goStep(demo.i + 1); if (e.key === 'ArrowLeft') goStep(Math.max(0, demo.i - 1)); if (e.key === 'Escape') stopDemo();
    });
  }
  function showView(v) {
    $$('.tab').forEach(function (b) { b.classList.toggle('active', b.dataset.view === v); });
    $$('.view').forEach(function (s) { s.classList.toggle('active', s.id === 'view-' + v); });
    if (v === 'eval') runEval(); if (v === 'audit') verifyAudit();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  // ---------- Demo 模式 ----------
  var demo = { on: false, i: 0, doneI: -1, paused: false, timer: null, gen: 0, t0: 0, dur: 0, progTimer: null };
  function spot(sels) {
    $$('.spot').forEach(function (el) { el.classList.remove('spot'); });
    (sels || []).forEach(function (s, k) { var el = $(s); if (el) { el.classList.add('spot'); if (k === 0 && s !== '#phone') el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } });
  }
  function alive(g) { return demo.on && demo.gen === g; }
  function typeNote(text, g, fast) {
    if (fast) { addNote(text); return Promise.resolve(); }
    var inp = $('#noteInput'), i = 0; inp.value = '';
    return new Promise(function (res) {
      (function tick() { if (!alive(g)) return res(); inp.value = text.slice(0, ++i); if (i < text.length) setTimeout(tick, 45); else setTimeout(function () { if (alive(g)) { inp.value = ''; addNote(text); } res(); }, 250); })();
    });
  }
  function titleCard(html) { var tc = $('#titleCard'); if (!html) { tc.hidden = true; return; } tc.innerHTML = '<div class="tc">' + html + '</div>'; tc.hidden = false; }
  function closePhone() { $('#phone').classList.remove('show', 'buzz'); }

  var STEPS = [
    { title: '先問一句 Ask-First', cap: '臨櫃關懷 Copilot：讓每一位行員，都問得出那一句對的問題。', dur: 7000,
      act: function () { titleCard('<h1>先問一句 <span>Ask-First</span></h1><p>交易監控看得到錢；<b>先問一句聽得到故事</b>，並找出故事和錢對不上的地方。</p><p class="muted" style="font-size:14px">以下是 2 位虛構客戶在「示範銀行」臨櫃的情境 · 全部為模擬資料</p>'); return Promise.resolve(); } },
    { title: '先看一位一般客戶：李阿姨', cap: '66 歲，定存解約 90 萬買車。年齡與大額只讓系統「留意」（關懷），不會直接判定可疑；年齡權重看得到、也可調整。', dur: 9000, spot: ['#cardRisk', '#cardContext'],
      act: function () { titleCard(null); closePhone(); newCase('li'); return Promise.resolve(); } },
    { title: '她說要買車給兒子', cap: '用途「買車」和收款人（本行長期營業的車商公司戶）一致。系統挑出最有鑑別力的一題，行員點一下就記錄回答。', dur: 10000, spot: ['#cardContra', '#cardNext'],
      act: function (fast, g) { addNote(st.persona.openingNote); if (fast) { answerWithReply(); return Promise.resolve(); } return sleep(3500).then(function () { if (alive(g)) answerWithReply(); }); } },
    { title: '2 題就放行——不亂叫', cap: '第 2 題確認後，風險降到「觀察」。對照組不會被當成詐騙，行員也不用得罪客人。', dur: 9000, spot: ['#cardNext', '#cardRisk'],
      act: function (fast, g) { answerWithReply(); if (fast) { doRelease(); return Promise.resolve(); } return sleep(3000).then(function () { if (alive(g)) doRelease(); }); } },
    { title: '換陳阿姨：68 歲，NT$120 萬', cap: '一年期定存提前解約，跨行匯給「今天才新增」的個人戶。跨行收款人只看得到共享警示名單——這次沒命中。目前是「關懷」。', dur: 11000, spot: ['#cardPayee', '#cardRisk'],
      act: function () { closePhone(); newCase('chen'); return Promise.resolve(); } },
    { title: '她說：要裝修房子', cap: '這句話和 165 公告常見的教唆說詞高度相似；而且「裝修」卻匯給個人戶、一次付清整筆定存——故事和金流對不上。等級升到「暫緩」。', dur: 14000, spot: ['#cardContra', '#cardRisk'],
      act: function (fast, g) { return typeNote(st.persona.openingNote, g, fast); } },
    { title: '下一題不是照表念', cap: '系統用「期望資訊增益」挑出最能分辨情境的一題：問檢警來電。LLM 只負責把它說得溫和、不指控（右側為模擬回應與實際會送出的 prompt）。', dur: 13000, spot: ['#cardNext', '#cardLLM'],
      act: function (fast) { if (!fast) { var pb = $('#promptBox'); pb.hidden = false; $('#btnPrompt').textContent = '收起 prompt ▴'; } return Promise.resolve(); } },
    { title: '「檢察官說……不能跟家人講」', cap: '她說出關鍵話術：監管帳戶、帳戶被冒用、不能跟家人說。關鍵字變紅，假檢警證據跳升，附上對應的 165 公告。等級：聯絡。', dur: 14000, spot: ['#cardNotes', '#cardRisk'],
      act: function (fast, g) {
        $('#promptBox').hidden = true; $('#btnPrompt').textContent = '看送出的 prompt ▾';
        if (!R.next) return Promise.resolve();
        var q = R.next.q, rep = st.persona.replies[q.id] || { a: 'no', text: '沒有。' };
        if (fast) { answer(q.id, rep.a, rep.text); return Promise.resolve(); }
        var text = '客戶說：' + rep.text, inp = $('#noteInput'), i = 0;
        return new Promise(function (res) { (function tick() { if (!alive(g)) return res(); inp.value = text.slice(0, ++i); if (i < text.length) setTimeout(tick, 32); else setTimeout(function () { if (alive(g)) { inp.value = ''; answer(q.id, rep.a, rep.text); } res(); }, 250); })(); });
      } },
    { title: 'AI 只建議，按下去的是行員', cap: '建議說法：「真正的檢察官不會要您把錢轉到監管帳戶……我們先一起打給您女兒確認」，還附上一句給行員的台階。每項證據都看得到貢獻多少。', dur: 11000, spot: ['#cardLLM', '#cardWhy'],
      act: function () { return Promise.resolve(); } },
    { title: '行員按下：通知指定聯絡人', cap: '注意訊息內容：沒有連結、沒有金額、沒有通關密語——因為詐騙集團才會傳連結。只請家屬自行撥官方客服、報 6 位數案件碼。', dur: 14000, spot: ['#cardActions', '#phone'],
      act: function (fast, g) {
        if (fast) return doNotify();
        var pr = openNotifyModal();
        return sleep(4500).then(function () { if (alive(g) && !$('#modal').hidden) { $('#mOk').click(); return pr; } });
      } },
    { title: '女兒自己撥官方客服、報案件碼', cap: '案件碼由 HMAC-SHA256 以銀行金鑰產生，官方客服重算即可驗證；偽造的碼驗不過。家人之間再用自己約定的通關密語確認是本人。', dur: 12000, spot: ['#phone'],
      act: function (fast, g) {
        var ready = cs.code ? Promise.resolve() : doNotify();   // 若上一步被跳過，先補發通知，避免 cs.code 為 null
        return ready.then(function () {
        if (!alive(g) && !fast) return;
        $('#phone').classList.add('show'); setPhone('dial');
        if (fast) { $('#phCode').value = cs.code; return phoneVerify(cs.code); }
        return sleep(1500).then(function () {
          if (!alive(g)) return; var inp = $('#phCode'), i = 0;
          return new Promise(function (res) { (function tick() { if (!alive(g)) return res(); inp.value = cs.code.slice(0, ++i); if (i < 6) setTimeout(tick, 180); else setTimeout(function () { if (alive(g)) phoneVerify(cs.code).then(res); else res(); }, 400); })(); });
        });
        });
      } },
    { title: 'NT$1,200,000 保住了（模擬）', cap: '女兒確認後，陳阿姨自己決定暫緩交易。所有步驟寫入 SHA-256 雜湊鏈稽核紀錄，警方與主管機關可調閱。', dur: 11000, spot: ['#cardActions'],
      act: function () { doPause(); return verifyAudit(); } },
    { title: '先問一句', cap: '可以自由操作：切換角色、點片語、回答問題、調整年齡權重或收款人層級，或看評估與稽核紀錄。', dur: 0,
      act: function () {
        var E = window.AF_EVAL.run({ seed: 2026, lie: 0.4 });
        titleCard('<p class="muted" style="font-size:14px;margin:0">本場模擬已保住</p><div class="big-n">' + AF.fmtNT(protectedTotal) + '</div>' +
          '<h1 style="font-size:28px;margin-top:6px">讓每一位行員，都問得出那一句對的問題</h1>' +
          '<div class="stats"><div><b>' + E.eig.qAll.toFixed(1) + ' 題</b>平均提問（照表念 9 題）</div><div><b>' + Math.round(E.eig.recall * 100) + '%</b>偵測率（合成 20 案）</div><div><b>' + Math.round(E.eig.falseAlarm * 100) + '%</b>誤報率（合成 10 案）</div><div><b>0</b>次連結、金額或密語外送</div></div>' +
          '<p class="muted" style="font-size:12.5px;margin-top:10px">評估數字為合成資料、同一團隊產生，僅示範方法</p>' +
          '<div class="tc-actions"><button class="btn demo" id="tcFree">自由探索</button><button class="btn ghost" id="tcEval">看評估</button><button class="btn ghost" id="tcAudit">看稽核紀錄</button><button class="btn ghost" id="tcAgain">再看一次</button></div>');
        $('#tcFree').onclick = function () { stopDemo(); }; $('#tcEval').onclick = function () { stopDemo(); showView('eval'); };
        $('#tcAudit').onclick = function () { stopDemo(); showView('audit'); }; $('#tcAgain').onclick = function () { goStep(0); };
        return Promise.resolve();
      } }
  ];

  function clearAuto() { clearTimeout(demo.timer); clearInterval(demo.progTimer); }
  function scheduleAuto() {
    clearAuto(); var s = STEPS[demo.i]; if (!s.dur || demo.paused) return;
    var left = Math.max(0, demo.dur - (Date.now() - demo.t0));
    demo.timer = setTimeout(function () { goStep(demo.i + 1); }, left);
    demo.progTimer = setInterval(function () { var k = Math.min(1, (Date.now() - demo.t0) / demo.dur); $('#demoProg').style.width = ((demo.i + k) / (STEPS.length - 1) * 100) + '%'; }, 120);
  }
  function startDemo() {
    $('#ageW').value = 50; $('#ageWv').textContent = '50%'; $('#tierSel').value = '';
    demo.on = true; demo.paused = false; protectedTotal = 0;
    showView('cockpit'); $('#demoBar').hidden = false; $('#btnDemo').textContent = '■ 結束 Demo';
    $('#demoPause').textContent = '⏸ 暫停';
    try { var AC = window.AudioContext || window.webkitAudioContext; if (AC && !buzz.ac) buzz.ac = new AC(); } catch (e) { }
    goStep(0);
  }
  function stopDemo() {
    demo.on = false; demo.gen++; clearAuto(); $('#demoBar').hidden = true; titleCard(null); spot([]);
    $('#btnDemo').textContent = '▶ Demo 模式'; $('#modal').hidden = true;
  }
  function goStep(i) {
    if (i >= STEPS.length) return;
    var g = ++demo.gen; clearAuto(); $('#modal').hidden = true;
    var replay = Promise.resolve();
    if (i !== demo.i + 1 || !demo.on || demo.doneI !== demo.i) {
      // 跳步或倒退：從頭快速重播，確保狀態一致（全部走真的邏輯）
      protectedTotal = 0; titleCard(null);
      for (var k = 0; k < i; k++) (function (k) { replay = replay.then(function () { if (alive(g)) return STEPS[k].act(true, g); }); })(k);
    }
    demo.i = i;
    var s = STEPS[i];
    $('#demoStep').textContent = (i + 1) + ' / ' + STEPS.length; $('#demoTitle').textContent = s.title; $('#demoCap').textContent = s.cap;
    $('#demoNext').disabled = i >= STEPS.length - 1; $('#demoProg').style.width = (i / (STEPS.length - 1) * 100) + '%';
    replay.then(function () {
      if (!alive(g)) return;
      var p = Promise.resolve(s.act(false, g)).then(function () { if (alive(g)) demo.doneI = i; });
      setTimeout(function () { if (alive(g)) spot(s.spot); }, 350);
      demo.t0 = Date.now(); demo.dur = s.dur; scheduleAuto();
      return p;
    });
  }

  // ---------- 啟動 ----------
  initGauge(); bind(); newCase('chen');
  window.AF_DEMO = { start: startDemo, go: function (i) { if (!demo.on) startDemo(); demo.i = -5; goStep(i); }, stop: stopDemo };
  if (/[?&]demo=1/.test(location.search)) startDemo();
})();
