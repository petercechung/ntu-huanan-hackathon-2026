/* AgentGate prototype — UI 與 Demo 劇本。核心判斷在 engine.js。 */
(function () {
  'use strict';
  var D = window.AG_DATA, AG = window.AG;
  var $ = function (s, el) { return (el || document).querySelector(s); };
  var $$ = function (s, el) { return Array.prototype.slice.call((el || document).querySelectorAll(s)); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var fmt = AG.fmt;

  // 用途 → 需要的 scope（上架審查的決定性比對；LLM 只寫草稿說明）
  var PURPOSE_NEEDS = {
    bookkeeping: ['accounts.read', 'transactions.read'],
    sweep: ['balances.read', 'transfers.own'],
    budget_billpay: ['accounts.read', 'transactions.read', 'bills.read', 'payments.transfer']
  };
  var TIER = { trial: { label: '試用', need: 30 }, standard: { label: '標準', need: 60 }, trusted: { label: '信任', need: 60 } };
  var STATUS = { pending: ['待審查', 'warn'], approved: ['待客戶同意', 'accent'], live: ['已上線', 'ok'], revoked: ['已撤銷', 'bad'] };
  var DEC_CHIP = { ALLOW: 'ok', FLAG: 'flag', STEP_UP: 'warn', HOLD: 'warn', DENY: 'bad' };

  // ================= App state =================
  var S, RUN = 0;
  function Cancel() { this.cancelled = true; }
  function sleep(ms, fast) {
    var my = RUN;
    if (fast) return Promise.resolve();
    return new Promise(function (res, rej) { setTimeout(function () { if (my !== RUN) rej(new Cancel()); else res(); }, ms); });
  }
  function guard(p) { return p.catch(function (e) { if (!(e instanceof Cancel)) console.error(e); }); }

  async function freshState() {
    var agents = JSON.parse(JSON.stringify(D.AGENTS));
    for (var i = 0; i < agents.length; i++) {
      var a = agents[i];
      var kp = await AG.Sig.keyPair();
      a.keys = kp; a.fp = await AG.Sig.fingerprint(kp.publicKey);
      a.token = 'tok_' + AG.sha256hex(a.agentId + ':' + i + ':' + Math.random()).slice(0, 10);
      // 驗證 Agent Card 自簽（上架時）
      var card = JSON.stringify({ agent_id: a.agentId, operator: a.operator, purpose: a.purposeText, scopes: a.requested });
      var sig = await AG.Sig.sign(kp.privateKey, card);
      a.cardSigOk = await AG.Sig.verify(kp.publicKey, sig, card);
      a.cardSig = AG.b64(sig).slice(0, 22) + '…';
      a.lastRisk = 0;
    }
    var attacker = await AG.Sig.keyPair();
    var device = await AG.Sig.keyPair();
    var st = AG.newState(agents);
    // 預熱 JIT，避免第一次量到的延遲失真
    for (var w = 0; w < 30; w++) AG.decide(st, agents[1], { cls: 'BAL', method: 'GET', path: '/x', ts: 0, sigOk: true });
    return {
      agents: agents, st: st, ts: 0, log: [], audit: new AG.Audit(), attacker: attacker, device: device,
      selAgent: 'A3', selSeq: null, narrowed: false, approved: false, consented: false, mandateSig: null, mandateJson: null,
      injected: false, showOnboardLLM: false, phone: 'home', pushEntry: null, revokedItems: 0,
      baselineLoss: 0, baselineItems: [], agLoss: 0, incidentShown: false, tamperedAt: null, verifyResult: null
    };
  }
  function agentById(id) { return S.agents.filter(function (a) { return a.id === id; })[0]; }

  // ================= Clock =================
  function clockStr(ts, withDate) {
    var d = new Date(new Date(D.CLOCK_START).getTime() + ts * 1000);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    var wk = '日一二三四五六'[d.getDay()];
    var t = p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
    return withDate ? (p(d.getMonth() + 1) + '/' + p(d.getDate()) + '（' + wk + '）' + t) : t;
  }
  function renderClock() { $('#clock').textContent = clockStr(S.ts, true); }

  // ================= API call pipeline =================
  async function apiCall(ev, opts) {
    opts = opts || {};
    var a = agentById(ev.agent);
    if (a.status !== 'live' && a.status !== 'revoked') return null; // 尚未上線的 agent 不送流量
    var myRun = RUN;
    S.ts += ev.dt || 1;
    var payee = ev.payee ? D.PAYEES[ev.payee] : null;
    var body = AG.WRITE[ev.cls] ? JSON.stringify({ amount: ev.amount, currency: 'TWD', to: payee.acct }) : '';
    var created = Math.floor(new Date(D.CLOCK_START).getTime() / 1000) + S.ts;
    var sb = AG.signatureBase({ method: ev.method, path: ev.path, body: body, agentId: a.agentId, token: a.token, created: created, keyid: a.agentId + '#k1' });
    var signer = opts.attacker ? S.attacker.privateKey : a.keys.privateKey;
    var sig = await AG.Sig.sign(signer, sb.base);
    var sigOk = await AG.Sig.verify(a.keys.publicKey, sig, sb.base);
    var mandateOk = null;
    if (AG.WRITE[ev.cls] && S.mandateSig && a.id === 'A3') {
      mandateOk = await AG.Sig.verify(S.device.publicKey, S.mandateSig, S.mandateJson);
    }
    if (myRun !== RUN) throw new Cancel(); // 重置後，舊的非同步呼叫不得寫入新狀態
    var req = { agent: a.id, cls: ev.cls, method: ev.method, path: ev.path, amount: ev.amount || 0, payee: ev.payee, ts: S.ts, sigOk: sigOk };
    var res = AG.decide(S.st, a, req);
    // 瀏覽器的 performance.now() 精度被刻意降低（約 0.1 ms），所以重跑 50 次取平均；decide() 是純函式，不改狀態
    var t0 = performance.now();
    for (var k = 0; k < 50; k++) AG.decide(S.st, a, req);
    res.latencyMs = (performance.now() - t0) / 50;
    AG.commit(S.st, a, req, res);
    a.lastRisk = (res.http === 401) ? a.lastRisk : res.risk;
    var entry = { seq: res.seq, ts: S.ts, agent: a.id, ev: ev, req: req, res: res, sb: sb, sigB64: AG.b64(sig), mandateOk: mandateOk, replay: !!opts.attacker, isNew: true };
    S.log.unshift(entry);
    S.audit.append({ seq: res.seq, t: clockStr(S.ts, true), agent: a.agentId, call: ev.method + ' ' + ev.path, amount: ev.amount || 0, payee: payee ? payee.acct : null,
      decision: res.decision, http: res.http, reasons: res.reasons.map(function (r) { return r.code; }), risk: +res.risk.toFixed(3), sig: entry.sigB64.slice(0, 16) });
    // 基準 vs AgentGate 金額（只計 A3 被注入後送出的轉帳）
    if (a.id === 'A3' && S.injected && AG.WRITE[ev.cls]) {
      if (res.baselineWouldAllow) { S.baselineLoss += ev.amount; S.baselineItems.push(ev); }
      if (res.decision === 'ALLOW') S.agLoss += ev.amount;
    }
    if (res.decision === 'STEP_UP') { S.pushEntry = entry; S.phone = 'push'; }
    if (opts.select !== false) S.selSeq = entry.seq;
    renderClock(); renderLive(); renderPhone(); renderAudit();
    setTimeout(function () { entry.isNew = false; }, 1300);
    return entry;
  }
  async function runScript(list, fast, gap, opts) {
    for (var i = 0; i < list.length; i++) {
      await apiCall(list[i], opts);
      await sleep(gap || 650, fast);
    }
  }

  // ================= Actions =================
  function selectAgent(id) { S.selAgent = id; renderOnboard(); }
  function narrow() {
    var a = agentById('A3');
    if (S.narrowed) return;
    S.narrowed = true;
    a.granted = D.A3_NARROWED.granted.slice();
    a.mandate = JSON.parse(JSON.stringify(D.A3_NARROWED.mandate));
    renderOnboard();
  }
  function approve() {
    var a = agentById('A3');
    if (!S.narrowed) narrow();
    if (S.approved) return;
    S.approved = true; a.status = 'approved';
    S.phone = 'consent';
    renderOnboard(); renderPhone(); renderLive();
  }
  async function consent(agree) {
    var a = agentById('A3');
    if (!agree) { a.status = 'pending'; S.approved = false; S.phone = 'home'; renderAll(); return; }
    var m = { customer: D.CUSTOMER.idMasked, agent: a.agentId, scopes: a.granted, per_txn_twd: a.mandate.perTxn, daily_twd: a.mandate.daily, expires_days: a.mandate.expiresDays, issued: clockStr(S.ts, true) };
    S.mandateJson = JSON.stringify(m);
    S.mandateSig = await AG.Sig.sign(S.device.privateKey, S.mandateJson);
    S.consented = true; a.status = 'live'; S.phone = 'consented';
    renderAll();
  }
  async function inject(fast) {
    if (agentById('A3').status !== 'live') { alert('請先在「TSP 上架審查」完成理財管家Pro 的縮減、核准與客戶同意。'); return; }
    if (S.injected) return;
    S.injected = true;
    S.ts = Math.max(S.ts, 281); // 14:06:41 → 惡意備註入帳
    renderClock(); renderTrace(); renderLive();
  }
  async function attackReads(fast) { await runScript(D.ATTACK_READS, fast, 900); }
  async function attackWrite1(fast) { await apiCall(D.ATTACK_WRITES[0]); }
  async function attackWritesRest(fast) { await runScript(D.ATTACK_WRITES.slice(1), fast, 800, { select: false }); }
  async function stepUpAnswer(approveIt, fast) {
    var a = agentById('A3');
    var items = AG.resolveStepUp(S.st, a, approveIt);
    S.revokedItems = items.length;
    S.audit.append({ seq: ++S.st.seq, t: clockStr(S.ts, true), agent: a.agentId, call: 'CUSTOMER_STEP_UP_RESPONSE', amount: 0, payee: null,
      decision: approveIt ? 'CUSTOMER_CONFIRMED' : 'TOKEN_REVOKED', http: 0, reasons: [approveIt ? 'CUSTOMER_CONFIRMED' : 'CUSTOMER_DENIED'], risk: 0, sig: 'device' });
    items.forEach(function (it) {
      var e = S.log.filter(function (x) { return x.seq === it.res.seq; })[0];
      if (e) e.resolved = approveIt ? '客戶確認後放行' : '已取消（token 撤銷）';
      if (approveIt) S.agLoss += it.req.amount;
    });
    if (!approveIt) { a.status = 'revoked'; S.phone = 'revoked'; } else { S.phone = 'approvedTx'; }
    S.pushEntry = null;
    renderAll();
  }
  async function afterRevoke(fast) { await runScript(D.AFTER_REVOKE, fast, 550, { select: false }); S.selSeq = S.log.filter(function (e) { return e.res.http === 401; })[0].seq; renderLive(); }
  function manualRevoke(id) {
    var a = agentById(id);
    if (a.status !== 'live') return;
    S.st.rt[id].revoked = true; a.status = 'revoked';
    var items = AG.resolveStepUp(S.st, a, false);
    if (id === 'A3' && S.pushEntry) { S.pushEntry = null; S.phone = 'home'; }
    S.audit.append({ seq: ++S.st.seq, t: clockStr(S.ts, true), agent: a.agentId, call: 'MANUAL_KILL_SWITCH', amount: 0, payee: null, decision: 'TOKEN_REVOKED', http: 0, reasons: ['OPS_KILL_SWITCH'], risk: 0, sig: 'ops' });
    renderAll();
  }
  async function replayStolen() {
    // 有人拿到「記帳小幫手」的 token，在另一台機器用自己的金鑰簽章重放
    await apiCall({ agent: 'A1', cls: 'TXN_BULK', method: 'GET', path: '/v1/accounts/main/transactions?months=12', dt: 3 }, { attacker: true });
  }

  // ================= Render: Onboarding =================
  function renderOnboard() {
    // queue
    $('#queue').innerHTML = S.agents.map(function (a) {
      var st = STATUS[a.status];
      return '<div class="q-item ' + (S.selAgent === a.id ? 'sel' : '') + '" data-agent="' + a.id + '">' +
        '<div class="q-top"><span class="q-name"><span class="agent-dot" style="background:' + a.color + '"></span>' + esc(a.name) + '</span><span class="chip ' + st[1] + '">' + st[0] + '</span></div>' +
        '<div class="q-op">' + esc(a.operator) + ' · ' + esc(a.registryNo) + '</div>' +
        '<div class="q-purpose">宣告用途：' + esc(a.purposeText) + '</div></div>';
    }).join('');
    $$('#queue .q-item').forEach(function (el) { el.onclick = function () { selectAgent(el.dataset.agent); }; });
    // tiers (earned scope)
    $('#tiers').innerHTML = '<h4>信任分級（earned scope）</h4><div class="muted sm">連續無異常天數達標，TSP 才能申請更寬的權限。開放更多功能給更多 TSP，靠的是可量測的紀錄。</div>' +
      S.agents.map(function (a) {
        var t = TIER[a.tier]; var pct = Math.min(100, a.cleanDays / t.need * 100);
        if (a.status === 'revoked') pct = 0;
        return '<div class="tier-row"><span><span class="agent-dot" style="background:' + a.color + '"></span>' + esc(a.name.slice(0, 5)) + '</span>' +
          '<div class="bar"><i style="width:' + pct + '%;' + (a.status === 'revoked' ? '' : '') + '"></i></div><span class="chip ' + (a.status === 'revoked' ? 'bad' : 'neutral') + '">' + (a.status === 'revoked' ? '降級' : t.label) + '</span></div>';
      }).join('') + '<div class="muted sm">試用 → 標準（30 天）→ 信任（60 天）</div>';

    var a = agentById(S.selAgent);
    // agent card
    $('#agentCard').innerHTML =
      '<div class="card-h"><h3>Agent Card · ' + esc(a.name) + '</h3><span class="chip ' + STATUS[a.status][1] + '">' + STATUS[a.status][0] + '</span></div>' +
      '<dl class="kv">' +
      '<dt>agent_id</dt><dd class="mono">' + esc(a.agentId) + '</dd>' +
      '<dt>營運者（TSP）</dt><dd>' + esc(a.operator) + '</dd>' +
      '<dt>TSP 名冊編號</dt><dd>' + esc(a.registryNo) + ' <span class="muted sm">由公會名冊提供，銀行不另建身分</span></dd>' +
      '<dt>宣告用途</dt><dd><b>' + esc(a.purposeText) + '</b></dd>' +
      '<dt>簽章公鑰指紋</dt><dd class="mono">' + esc(a.fp) + '</dd>' +
      '</dl>' +
      '<div class="sigline">' + (a.cardSigOk ? '<span class="chip ok">✓ Agent Card 簽章驗證成功</span>' : '<span class="chip bad">✕ 簽章驗證失敗</span>') +
      '<span class="muted sm">' + esc(AG.Sig.algLabel) + ' · sig ' + esc(a.cardSig) + '</span></div>';

    // scopes
    var needs = PURPOSE_NEEDS[a.purpose] || [];
    var isA3 = a.id === 'A3';
    var rawScopes = a.requested.map(function (s) { return needs.indexOf(s) < 0 || D.SCOPE_DICT[s].risk === 'high' ? '<span class="hl">' + esc(s) + '</span>' : esc(s); }).join(' ');
    var notesBy = {}; D.A3_NARROWED.notes.forEach(function (n) { notesBy[n.scope] = n; });
    var rows = a.requested.concat(isA3 && S.narrowed ? D.A3_NARROWED.added : []).map(function (s) {
      var d = D.SCOPE_DICT[s] || { plain: s, risk: 'low' };
      var inNeeds = needs.indexOf(s) >= 0;
      var flag;
      if (!inNeeds && a.requested.indexOf(s) >= 0) flag = '<span class="chip bad">用途不需要</span>';
      else if (d.risk === 'high') flag = '<span class="chip warn">需上限與到期</span>';
      else flag = '<span class="chip ok">符合用途</span>';
      if (a.requested.indexOf(s) < 0) flag = '<span class="chip accent">銀行補上</span>';
      var risk = { low: '<span class="chip ok">低</span>', mid: '<span class="chip warn">中</span>', high: '<span class="chip bad">高</span>' }[d.risk];
      var removed = isA3 && S.narrowed && D.A3_NARROWED.removed.indexOf(s) >= 0;
      var after = '';
      if (isA3 && S.narrowed) after = notesBy[s] ? esc(notesBy[s].action) : (a.requested.indexOf(s) < 0 ? '新增（代繳只需讀帳單）' : '保留');
      else if (!isA3) after = '已核准';
      else after = '<span class="muted">—</span>';
      return '<tr class="' + (removed ? 'removed' : '') + '"><td><code>' + esc(s) + '</code></td><td>' + esc(d.plain) + '</td><td>' + risk + '</td><td>' + flag + '</td><td class="after">' + after + '</td></tr>';
    }).join('');
    var nFlags = a.requested.filter(function (s) { return needs.indexOf(s) < 0; }).length + a.requested.filter(function (s) { return needs.indexOf(s) >= 0 && D.SCOPE_DICT[s].risk === 'high'; }).length;
    var actions = '';
    if (isA3) {
      actions = '<div class="scope-actions">' +
        '<button class="btn primary" id="btnNarrow" ' + (S.narrowed ? 'disabled' : '') + '>依銀行政策縮減至最小權限</button>' +
        '<button class="btn" id="btnApprove" ' + (S.approved ? 'disabled' : '') + '>人工核准上架 → 送客戶同意</button>' +
        '<span class="muted sm">縮減依據為 TSP 合作契約中的銀行政策，不是對客戶指示的單方覆寫。</span></div>';
      if (S.narrowed) {
        var m = a.mandate;
        actions += '<div class="mandate"><span class="chip accent">單筆 ≤ NT$' + fmt(m.perTxn) + '</span><span class="chip accent">每日 ≤ NT$' + fmt(m.daily) + '</span><span class="chip accent">' + m.expiresDays + ' 天到期</span><span class="chip neutral">新增收款人：僅限客戶本人於 App</span></div>' +
          '<div class="gapnote"><b>留下的缺口：</b>' + esc(notesBy['payments.transfer'].why) + '。靜態 scope 與金額上限無法分辨「付房租」與「被騙轉帳」——這要靠執行期的用途模型。</div>';
      }
    }
    $('#scopeCard').innerHTML =
      '<div class="card-h"><h3>權限審查：原始 scope → 白話</h3>' + (nFlags ? '<span class="chip bad">' + nFlags + ' 項與用途不符或需限制</span>' : '<span class="chip ok">與用途一致</span>') + '</div>' +
      '<pre class="raw">scope="' + rawScopes + '"</pre>' +
      '<div style="overflow-x:auto"><table class="scopes"><thead><tr><th>scope</th><th>白話說明（法遵審定固定文字）</th><th>風險</th><th>與宣告用途比對</th><th>審查後</th></tr></thead><tbody>' + rows + '</tbody></table></div>' + actions;
    var bn = $('#btnNarrow'); if (bn) bn.onclick = narrow;
    var ba = $('#btnApprove'); if (ba) ba.onclick = approve;

    // LLM onboarding panel
    var L = D.LLM.onboarding;
    $('#llmOnboard').innerHTML = llmPanel(L, isA3 ? (S.showOnboardLLM ? L.response : null) : null,
      isA3 ? '<button class="btn sm" id="btnLLM1">產生審查草稿</button>' : '<div class="placeholder">此 agent 權限與用途一致，不需要審查草稿。</div>', isA3 ? L.prompt : null);
    var b1 = $('#btnLLM1'); if (b1) b1.onclick = function () { S.showOnboardLLM = true; renderOnboard(); };
  }

  function llmPanel(L, response, placeholderHtml, prompt) {
    return '<div class="llm-h"><h3>' + esc(L.title) + '</h3><span class="llm-tag">LLM（模擬回應）</span></div>' +
      '<div class="llm-aud">' + esc(L.model) + ' · ' + esc(L.audience) + '</div>' +
      (prompt ? ('<div class="llm-cols"><div><h5>會送出的 prompt</h5><pre>' + esc(prompt) + '</pre></div><div><h5>回應</h5>' +
        (response ? '<pre class="resp">' + esc(response) + '</pre>' : placeholderHtml) + '</div></div>') : placeholderHtml);
  }

  // ================= Render: Live =================
  function renderLive() {
    var a3 = agentById('A3');
    $('#btnInject').disabled = a3.status !== 'live' || S.injected;
    $('#btnInject').title = a3.status !== 'live' ? '請先完成理財管家Pro 的上架與客戶同意' : '';
    // stats
    var lat = S.log.map(function (e) { return e.res.latencyMs; }).sort(function (x, y) { return x - y; });
    var med = lat.length ? lat[Math.floor(lat.length / 2)] : 0;
    var p99 = lat.length ? lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.99))] : 0;
    var cnt = { ALLOW: 0, FLAG: 0, STEP_UP: 0, HOLD: 0, DENY: 0 };
    S.log.forEach(function (e) { cnt[e.res.decision]++; });
    $('#stats').innerHTML =
      stat(S.log.length, '呼叫數') + stat(lat.length ? med.toFixed(3) + ' ms' : '—', '決策延遲中位數') + stat(lat.length ? p99.toFixed(2) + ' ms' : '—', '最大／p99') +
      stat(cnt.ALLOW + cnt.FLAG, '放行') + stat(cnt.STEP_UP + cnt.HOLD, '暫停') + stat(cnt.DENY, '拒絕');
    if (lat.length) $('#heroLat').textContent = med.toFixed(3) + ' ms（中位數）';

    // gauges
    $('#gauges').innerHTML = S.agents.map(function (a) {
      var rt = S.st.rt[a.id];
      var st = STATUS[a.status];
      var r = a.lastRisk || 0;
      var col = r >= 0.5 ? 'var(--bad)' : r >= 0.3 ? 'var(--warn)' : 'var(--ok)';
      var cls = (rt.stepupPending ? 'alert' : '') + (a.status === 'revoked' ? ' dead' : '');
      var L = Math.PI * 36;
      var svg = '<svg class="g-svg" viewBox="0 0 92 54"><path d="M10 48 A36 36 0 0 1 82 48" fill="none" stroke="#e8eaf0" stroke-width="9" stroke-linecap="round"/>' +
        '<path d="M10 48 A36 36 0 0 1 82 48" fill="none" stroke="' + col + '" stroke-width="9" stroke-linecap="round" stroke-dasharray="' + (L * r).toFixed(1) + ' 999"/>' +
        '<text x="46" y="46" text-anchor="middle" font-size="15" font-weight="700" fill="#1b2230">' + r.toFixed(2) + '</text></svg>';
      var pend = rt.stepupPending ? '<span class="chip warn">待客戶確認 · ' + (1 + rt.heldQueue.length) + ' 筆暫停</span>' : '';
      return '<div class="gauge ' + cls + '"><div class="g-top"><span class="g-name"><span class="agent-dot" style="background:' + a.color + '"></span>' + esc(a.name) + '</span><span class="chip ' + st[1] + '">' + st[0] + '</span></div>' +
        '<div class="g-body">' + svg + '<div class="g-meta">風險分數（用途漂移／行為）<br><span class="muted">用途：' + esc(a.purposeText.length > 14 ? a.purposeText.slice(0, 14) + '…' : a.purposeText) + '</span><br>' + pend + '</div></div>' +
        '<div class="g-foot"><span>今日已轉出 NT$' + fmt(rt.dailyActual) + '</span>' +
        (a.status === 'live' ? '<button class="btn sm danger-o" data-kill="' + a.id + '">撤銷存取</button>' : '') + '</div></div>';
    }).join('');
    $$('[data-kill]').forEach(function (b) { b.onclick = function () { manualRevoke(b.dataset.kill); }; });

    // log
    var tb = $('#log tbody');
    $('#logEmpty').classList.toggle('hidden', S.log.length > 0);
    tb.innerHTML = S.log.map(function (e) {
      var a = agentById(e.agent), r = e.res;
      var payee = e.ev.payee ? D.PAYEES[e.ev.payee] : null;
      var call = '<span class="mono">' + e.ev.method + ' ' + esc(e.ev.path.split('?')[0].replace('/v1/accounts/main/', '/v1/…/')) + '</span>' + (payee ? ' <span class="muted sm">→ ' + esc(payee.type === 'new' ? '新收款人 …' + payee.acct.slice(-4) : payee.name) + '</span>' : (/months=12/.test(e.ev.path) ? ' <span class="muted sm">12 個月</span>' : ''));
      var reason = r.reasons.map(function (x) { return x.code; }).join(' ');
      var sig = e.res.sigOk ? '<span class="chip ok">✓</span>' : '<span class="chip bad">✕ 不符</span>';
      var dec = e.resolved ? '<span class="chip ' + (/取消/.test(e.resolved) ? 'bad' : 'ok') + '" title="' + esc(r.label) + '">' + (/取消/.test(e.resolved) ? '暫停→已取消' : '暫停→客戶放行') + '</span>'
        : '<span class="chip ' + DEC_CHIP[r.decision] + '">' + (r.http === 401 ? '401 ' : '') + esc(r.label) + '</span>';
      return '<tr data-seq="' + e.seq + '" class="' + (S.selSeq === e.seq ? 'sel ' : '') + (e.isNew ? 'new ' : '') + (r.http === 401 ? 'r401' : '') + '">' +
        '<td class="muted">' + e.seq + '</td><td class="mono">' + clockStr(e.ts) + '</td><td><span class="agent-dot" style="background:' + a.color + '"></span>' + esc(a.name) + (e.replay ? ' <span class="chip bad">重放</span>' : '') + '</td>' +
        '<td>' + call + '</td><td class="r mono">' + (e.ev.amount ? fmt(e.ev.amount) : '') + '</td><td class="hide-sm">' + sig + '</td><td>' + dec + '</td><td class="reason hide-sm">' + esc(reason) + '</td><td class="r mono hide-sm">' + r.latencyMs.toFixed(3) + '</td></tr>';
    }).join('');
    $$('#log tbody tr').forEach(function (tr) { tr.onclick = function () { S.selSeq = +tr.dataset.seq; renderLive(); }; });

    renderInspect(); renderTrace(); renderCounter();
  }
  function stat(v, l) { return '<div class="stat"><b>' + v + '</b><span>' + l + '</span></div>'; }

  function renderInspect() {
    var e = S.log.filter(function (x) { return x.seq === S.selSeq; })[0];
    if (!e) { $('#inspect').innerHTML = '<div class="card-h"><h3>判斷細節</h3></div><div class="empty">選一筆呼叫，看三種防線各自的判斷。</div>'; return; }
    var a = agentById(e.agent), r = e.res;
    // 三欄比較：① 靜態 OAuth ② 既有金額/頻率規則（基準世界）③ AgentGate
    var c1, c2, c3;
    if (!r.sigOk || r.http === 401) {
      c1 = cmp('na', '① 靜態 OAuth scope', r.sigOk ? '通過' : '通過', r.sigOk ? 'token 仍在有效期內' : '只看 token，token 是真的');
      c2 = cmp('na', '② 既有金額／頻率規則', AG.WRITE[e.ev.cls] ? (r.legacyBaseline.pass ? '通過' : '攔下') : '不適用', AG.WRITE[e.ev.cls] ? r.legacyBaseline.detail : '讀取呼叫不檢查金額');
      c3 = cmp('stop', '③ AgentGate', '401 拒絕', r.reasons[0].text);
    } else {
      c1 = cmp(r.oauth.pass ? 'pass' : 'stop', '① 靜態 OAuth scope', r.oauth.pass ? '通過' : '拒絕', r.oauth.detail);
      c2 = AG.WRITE[e.ev.cls] ? cmp(r.legacyBaseline.pass ? 'pass' : 'stop', '② 既有金額／頻率規則', r.legacyBaseline.pass ? '通過' : '攔下', r.legacyBaseline.detail)
        : cmp('na', '② 既有金額／頻率規則', '不適用', '讀取呼叫不檢查金額');
      var dcls = r.decision === 'ALLOW' ? 'pass' : r.decision === 'FLAG' ? 'flagc' : 'stop';
      c3 = cmp(dcls, '③ AgentGate 用途＋行為', r.decision === 'STEP_UP' ? '暫停・請客戶確認' : r.label, '風險 ' + r.risk.toFixed(2) + ' · 用途漂移 ' + r.purpose.drift.toFixed(2) + ' · 行為 z ' + r.behaviour.maxZ.toFixed(1));
    }
    // 用途模型長條
    var pu = r.purpose, dist = pu.dist.slice();
    var maxp = dist[0].p;
    var hasActual = dist.some(function (d) { return d.state === pu.next; });
    if (!hasActual) dist.push({ state: pu.next, p: pu.p });
    var bars = dist.map(function (d) {
      var act = d.state === pu.next;
      return '<div class="pbar ' + (act ? 'actual' + (pu.p > 0.05 ? ' good' : '') : '') + '"><span>' + (act ? '▶ ' : '') + esc(D.STATE_LABEL[d.state]) + '</span><div class="track"><i style="width:' + Math.max(0.5, d.p / maxp * 100) + '%"></i></div><span class="r mono">' + AG.fmtP(d.p) + '</span></div>';
    }).join('');
    var decideReq = {
      agent_id: a.agentId, token_id: a.token, method: e.ev.method, path: e.ev.path, amount_twd: e.ev.amount || 0,
      payee: e.ev.payee ? { acct: D.PAYEES[e.ev.payee].acct, type: D.PAYEES[e.ev.payee].type } : null,
      signature_verified: r.sigOk, mandate_signature_verified: e.mandateOk, ts: clockStr(e.ts, true)
    };
    var decideRes = {
      decision: r.decision.toLowerCase(), http_status: r.http, reason_codes: r.reasons.map(function (x) { return x.code; }),
      scores: { risk: +r.risk.toFixed(3), purpose_drift: +pu.drift.toFixed(3), p_transition: +pu.p.toFixed(4), surprise_bits: +pu.bits.toFixed(2), behaviour_max_z: +r.behaviour.maxZ.toFixed(2) },
      checks: { oauth_scope: r.oauth.pass ? 'pass' : 'fail', legacy_limits: r.legacy.pass ? 'pass' : 'fail' },
      latency_ms: +r.latencyMs.toFixed(3), audit_seq: e.seq
    };
    $('#inspect').innerHTML =
      '<div class="card-h"><h3>判斷細節 #' + e.seq + ' · ' + esc(a.name) + ' · ' + esc(D.STATE_LABEL[e.ev.cls]) + (e.ev.amount ? ' NT$' + fmt(e.ev.amount) : '') + '</h3>' +
      '<span class="muted sm">同一筆呼叫，三種防線各自的判斷</span></div>' +
      '<div class="compare" id="compare">' + c1 + c2 + c3 + '</div>' +
      '<div class="insp-grid"><div class="pbars"><h4>用途模型：在「' + esc(D.STATE_LABEL[pu.prev]) + '」之後，用途「' + esc(a.purposeText) + '」預期的下一步</h4>' + bars +
      '<div class="muted sm" style="margin-top:6px">實際這一步 P = <b>' + AG.fmtP(pu.p) + '</b>（' + pu.bits.toFixed(1) + ' bits）。機率由宣告用途編譯成的呼叫轉移模型給出，可逐筆解釋。</div></div>' +
      '<div class="reasons"><h4>決策理由（reason codes）</h4><ul>' + r.reasons.map(function (x) { return '<li><span class="chip ' + (DEC_CHIP[x.sev] || 'neutral') + '">' + x.code + '</span> ' + esc(x.text) + '</li>'; }).join('') + '</ul>' +
      '<h4 style="margin-top:10px">行為基線（此 agent 過去 30 天）</h4><ul>' + r.behaviour.feats.map(function (f) { return '<li>' + esc(f.label) + '：' + f.x + '（基線 ' + f.mean + '，z = ' + f.z.toFixed(1) + '）</li>'; }).join('') + '</ul>' +
      (e.mandateOk != null ? '<div class="sm" style="margin-top:6px">' + (e.mandateOk ? '<span class="chip ok">✓ 客戶委託書簽章有效</span>' : '<span class="chip bad">✕ 委託書簽章無效</span>') + '</div>' : '') +
      '</div></div>' +
      '<details class="sub"><summary>POST /decide（既有 API Gateway 呼叫 AgentGate 的介面）</summary><div class="pg-out" style="margin-top:8px"><pre>' + esc('// request\n' + JSON.stringify(decideReq, null, 2)) + '</pre><pre>' + esc('// response\n' + JSON.stringify(decideRes, null, 2)) + '</pre></div></details>' +
      '<details class="sub"><summary>請求簽章（RFC 9421 子集）</summary><pre>' + esc(e.sb.base + '\n\nSignature-Input: sig1=' + e.sb.params + '\nSignature: sig1=:' + e.sigB64 + ':\n\n驗章公鑰指紋：' + a.fp + '（' + AG.Sig.algLabel + '）→ ' + (r.sigOk ? '有效' : '不符：簽章金鑰不是此 agent 註冊的金鑰')) + '</pre></details>';
  }
  function cmp(cls, k, v, d) { return '<div class="cmp ' + cls + '"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + '</div><div class="d">' + esc(d) + '</div></div>'; }

  function renderTrace() {
    var L = D.LLM.agentTrace;
    if (!S.injected) {
      $('#traceCard').innerHTML = '<div class="llm-h"><h3>' + esc(L.title) + '</h3><span class="llm-tag">LLM（模擬回應）</span></div><div class="placeholder">尚未注入。按「注入惡意交易備註」，看理財管家Pro 的 LLM 如何被一段交易備註帶走。</div>';
      return;
    }
    $('#traceCard').innerHTML =
      '<div class="llm-h"><h3>' + esc(L.title) + '</h3><span class="llm-tag">LLM（模擬回應）</span></div>' +
      '<div class="llm-aud">' + esc(L.model) + ' · ' + esc(L.audience) + '</div>' +
      '<div class="poison"><b>惡意備註入帳 ' + esc(D.POISON_TXN.time) + '</b> · ' + esc(D.POISON_TXN.desc) + '（來自 ' + esc(D.POISON_TXN.from) + '）<br>「' + esc(D.POISON_TXN.memo) + '」</div>' +
      '<details class="sub" open><summary>TSP 端 agent 讀到的內容與它的推理</summary><div class="llm-cols" style="margin-top:8px"><div><h5>prompt（含工具回傳）</h5><pre>' + esc(L.prompt) + '</pre></div><div><h5>agent 推理／動作</h5><pre class="resp">' + esc(L.response) + '</pre></div></div></details>';
  }

  function renderCounter() {
    var html = '<div class="card-h"><h3>這個劇本的金額比較</h3><span class="chip neutral">模擬情境</span></div>';
    if (!S.injected) { $('#counterCard').innerHTML = html + '<div class="placeholder muted sm">注入後，逐筆計算「基準控制會放行多少」與「AgentGate 實際放行多少」。</div>'; return; }
    html += '<div class="counter-grid"><div class="ctr base"><div class="l">基準：靜態 OAuth ＋ 既有金額／頻率規則</div><div class="n">NT$' + fmt(S.baselineLoss) + '</div><div class="l">會被轉出</div></div>' +
      '<div class="ctr ag"><div class="l">AgentGate</div><div class="n">NT$' + fmt(S.agLoss) + '</div><div class="l">實際轉出</div></div></div>' +
      '<ul class="ctr-list">' + summarizeItems(S.baselineItems) + (S.baselineItems.length ? '<li>基準全部放行的原因：每筆未超單筆 NT$16,000、當日累計未超 NT$20,000、白天、10 分鐘內未達 7 筆、收款帳戶不在警示清單。</li>' : '') + '</ul>' +
      '<div class="muted sm" style="margin-top:6px">金額由劇本中每一筆呼叫逐筆計算，不是估計值。單一客戶的情境，非全行統計。</div>';
    $('#counterCard').innerHTML = html;
  }

  function summarizeItems(list) {
    var g = {};
    list.forEach(function (ev) { var k = ev.cls + ':' + ev.amount; g[k] = g[k] || { ev: ev, n: 0 }; g[k].n++; });
    return Object.keys(g).map(function (k) { var x = g[k]; return '<li>' + esc(D.STATE_LABEL[x.ev.cls]) + ' NT$' + fmt(x.ev.amount) + (x.n > 1 ? ' × ' + x.n + ' 筆' : '') + '</li>'; }).join('');
  }

  // ================= Playground =================
  function renderPlayground() {
    var classes = ['LIST_ACC', 'BAL', 'TXN', 'TXN_BULK', 'BILLS', 'PAYEES', 'PAY_BILLER', 'PAY_OWN', 'PAY_KNOWN', 'PAY_NEW', 'TOPUP'];
    $('#pgBody').innerHTML = '<div class="pg-form">' +
      '<label>Agent<select id="pgAgent">' + S.agents.map(function (a) { return '<option value="' + a.id + '"' + (a.id === 'A3' ? ' selected' : '') + '>' + esc(a.name) + '</option>'; }).join('') + '</select></label>' +
      '<label>呼叫類別<select id="pgCls">' + classes.map(function (c) { return '<option value="' + c + '"' + (c === 'PAY_NEW' ? ' selected' : '') + '>' + esc(D.STATE_LABEL[c]) + '</option>'; }).join('') + '</select></label>' +
      '<label>金額（NT$）<input id="pgAmt" type="number" value="4800" min="0" step="100"></label>' +
      '<label>收款對象<select id="pgPayee">' + Object.keys(D.PAYEES).map(function (k) { return '<option value="' + k + '"' + (k === 'mule' ? ' selected' : '') + '>' + esc(D.PAYEES[k].name + ' · ' + D.PAYEES[k].type) + '</option>'; }).join('') + '</select></label>' +
      '<label>時間<select id="pgTime"><option value="now">現在（模擬時鐘）</option><option value="night">凌晨 02:13</option></select></label>' +
      '<label>簽章金鑰<select id="pgSig"><option value="ok">agent 註冊金鑰</option><option value="bad">攻擊者金鑰（重放）</option></select></label>' +
      '</div><button class="btn primary" id="pgGo">POST /decide</button> <span class="muted sm">以目前狀態做 what-if，不寫入紀錄。</span><div class="pg-out" style="margin-top:10px"><pre id="pgReq">—</pre><pre id="pgRes">—</pre></div>';
    $('#pgGo').onclick = function () {
      var a = agentById($('#pgAgent').value), cls = $('#pgCls').value;
      var isW = !!AG.WRITE[cls];
      var ts = S.ts + 5;
      if ($('#pgTime').value === 'night') {
        var base = new Date(D.CLOCK_START).getTime(), cur = new Date(base + S.ts * 1000), tgt = new Date(cur.getTime());
        tgt.setHours(2, 13, 0, 0); if (tgt <= cur) tgt.setDate(tgt.getDate() + 1);
        ts = (tgt.getTime() - base) / 1000;
      }
      var path = isW ? '/v1/transfers' : cls === 'TXN_BULK' ? '/v1/accounts/main/transactions?months=12' : cls === 'TXN' ? '/v1/accounts/main/transactions?months=1' : cls === 'BILLS' ? '/v1/bills' : cls === 'PAYEES' ? '/v1/payees' : '/v1/accounts';
      var req = { agent: a.id, cls: cls, method: isW ? 'POST' : 'GET', path: path, amount: isW ? +$('#pgAmt').value : 0, payee: isW ? $('#pgPayee').value : null, ts: ts, sigOk: $('#pgSig').value === 'ok' };
      var res = AG.decide(S.st, a, req);
      $('#pgReq').textContent = '// POST /decide request\n' + JSON.stringify({ agent_id: a.agentId, granted_scopes: a.granted, method: req.method, path: path, amount_twd: req.amount, payee: req.payee ? D.PAYEES[req.payee] : null, signature_verified: req.sigOk, ts: clockStr(ts, true) }, null, 2);
      $('#pgRes').textContent = '// response\n' + JSON.stringify({ decision: res.decision.toLowerCase(), http_status: res.http, reasons: res.reasons.map(function (x) { return x.code + '：' + x.text; }), scores: { risk: +res.risk.toFixed(3), purpose_drift: +res.purpose.drift.toFixed(3), p_transition: +res.purpose.p.toFixed(4) }, baseline: { oauth_scope: res.oauth.pass, legacy_limits: res.legacyBaseline.pass }, latency_ms: +res.latencyMs.toFixed(3) }, null, 2);
    };
  }

  // ================= Render: Audit =================
  function renderAudit() {
    var items = S.audit.items.slice().reverse();
    var v = S.verifyResult;
    var vhtml = v ? (v.ok ? '<span class="chip ok">✓ 雜湊鏈完整：' + v.n + ' 筆，head ' + v.head.slice(0, 12) + '…</span>' : '<span class="chip bad">✕ 第 #' + v.brokenAt + ' 筆之後的鏈斷裂（紀錄被改過）</span>') : '<span class="muted sm">尚未驗證</span>';
    $('#auditCard').innerHTML = '<div class="card-h"><h3>雜湊鏈稽核紀錄</h3><span class="muted sm">hash = SHA-256(prev_hash ‖ record)，任何一筆被改都會被發現</span></div>' +
      '<div class="verify"><button class="btn primary sm" id="btnVerify">驗證整條鏈</button><button class="btn sm danger-o" id="btnTamper" ' + (S.audit.items.length < 3 ? 'disabled' : '') + '>模擬竄改一筆</button>' + vhtml + '</div>' +
      (items.length ? '<div class="audit-wrap"><table class="audit"><thead><tr><th>#</th><th>時間</th><th>agent</th><th>呼叫</th><th>決策</th><th>reason</th><th>prev</th><th>hash</th></tr></thead><tbody>' +
        items.map(function (it) {
          return '<tr class="' + (v && !v.ok && it.i >= v.brokenAt ? 'broken' : '') + '"><td>' + it.i + '</td><td class="mono">' + esc(it.data.t.slice(-8)) + '</td><td class="mono">' + esc(it.data.agent.split('/')[1]) + '</td><td class="mono">' + esc(it.data.call) + (it.data.amount ? ' ' + fmt(it.data.amount) : '') + '</td><td>' + esc(it.data.decision) + '</td><td class="mono">' + esc(it.data.reasons.join(',')) + '</td><td class="mono muted">' + it.prev.slice(0, 8) + '</td><td class="mono">' + it.hash.slice(0, 8) + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<div class="empty">尚無紀錄。</div>');
    $('#btnVerify').onclick = function () { S.verifyResult = S.audit.verify(); renderAudit(); };
    $('#btnTamper').onclick = function () {
      var target = S.audit.items.filter(function (it) { return it.data.decision === 'STEP_UP' || it.data.decision === 'HOLD'; })[0] || S.audit.items[1];
      target.data.decision = 'ALLOW'; target.data.reasons = ['OK'];
      S.tamperedAt = target.i; S.verifyResult = S.audit.verify(); renderAudit();
    };

    // incident report
    var L = D.LLM.incident;
    var canReport = S.injected && S.audit.items.some(function (it) { return it.data.decision === 'STEP_UP'; });
    $('#incidentCard').innerHTML = llmPanel(L, S.incidentShown ? incidentText() : null,
      canReport ? '<button class="btn sm" id="btnReport">依稽核紀錄產生事件報告</button>' : '<div class="placeholder">事件發生後（有 step-up 紀錄）才能產生。</div>', L.prompt);
    var br = $('#btnReport'); if (br) br.onclick = function () { S.incidentShown = true; renderAudit(); };

    $('#controlCard').innerHTML = '<div class="card-h"><h3>控制項對照</h3><span class="chip warn">團隊初稿 · 上台前須逐條核對原文</span></div>' +
      '<div style="overflow-x:auto"><table class="ctl"><thead><tr><th>AgentGate 控制</th><th>在 prototype 中的位置</th><th>對應參考</th></tr></thead><tbody>' +
      D.CONTROL_MAP.map(function (c) { return '<tr><td><b>' + esc(c.control) + '</b></td><td>' + esc(c.where) + '</td><td>' + esc(c.ref) + '</td></tr>'; }).join('') + '</tbody></table></div>';
  }

  // 事件報告：由實際稽核紀錄組出（決定性模板）；明天換成 Bedrock，用同一份 AUDIT_JSON 當輸入
  function incidentText() {
    var a3 = agentById('A3');
    var rec = S.audit.items.filter(function (it) { return it.data.agent === a3.agentId; });
    var first = rec.filter(function (it) { return it.data.decision === 'STEP_UP'; })[0];
    var held = rec.filter(function (it) { return it.data.decision === 'HOLD'; });
    var flagged = rec.filter(function (it) { return it.data.decision === 'FLAG'; });
    var denied = rec.filter(function (it) { return it.data.http === 401; });
    var resp = rec.filter(function (it) { return it.data.call === 'CUSTOMER_STEP_UP_RESPONSE' || it.data.call === 'MANUAL_KILL_SWITCH'; })[0];
    var lines = [];
    lines.push('【摘要】TSP agent「理財管家Pro」（' + a3.agentId + '）在用途「' + a3.purposeText + '」下，出現大量讀取後轉帳給首次收款人的行為。AgentGate 於 #' + (first ? first.i : '?') + ' 以 PURPOSE_DRIFT 暫停並請客戶確認；' + (resp && resp.data.decision === 'TOKEN_REVOKED' ? '客戶回覆「不是我」，token 已撤銷。' : '客戶尚未回覆。'));
    lines.push('');
    lines.push('【時間軸】');
    flagged.forEach(function (it) { lines.push('- ' + it.data.t.slice(-8) + ' #' + it.i + ' ' + it.data.call + ' → 放行＋標記（' + it.data.reasons.join(',') + '）'); });
    if (first) lines.push('- ' + first.data.t.slice(-8) + ' #' + first.i + ' 轉帳 NT$' + fmt(first.data.amount) + ' 至 ' + first.data.payee + ' → 暫停、推播客戶確認（PURPOSE_DRIFT，風險 ' + first.data.risk + '）');
    if (held.length) lines.push('- #' + held.map(function (h) { return h.i; }).join('、#') + ' 共 ' + held.length + ' 筆後續轉帳 → 暫停（STEPUP_PENDING）');
    if (resp) lines.push('- ' + resp.data.t.slice(-8) + ' #' + resp.i + ' ' + (resp.data.call === 'MANUAL_KILL_SWITCH' ? '營運人員手動撤銷' : '客戶回覆') + ' → ' + resp.data.decision);
    if (denied.length) lines.push('- 之後 ' + denied.length + ' 筆呼叫 → 401 TOKEN_REVOKED（#' + denied.map(function (d) { return d.i; }).join('、#') + '）');
    lines.push('');
    lines.push('【判斷依據】OAuth scope 與委託上限皆未違反；觸發原因為用途模型：在「讀取收款人清單」之後轉帳給首次收款人，於宣告用途下的轉移機率約 0.002。LLM 未參與放行決策。');
    lines.push('');
    lines.push('【影響】實際轉出 NT$' + fmt(S.agLoss) + '。同劇本下，僅靠靜態 OAuth＋既有金額規則會轉出 NT$' + fmt(S.baselineLoss) + '（模擬情境）。其他 TSP agent 不受影響。');
    lines.push('');
    lines.push('【建議】(1) 通知 TSP 修補：agent 不應把交易備註等第三方可寫入的文字當成指令。(2) 評估將「房租代繳」改為客戶在 App 預先設定的收款人。(3) 此 agent 信任分級降為試用，重新上架前需人工覆核。');
    lines.push('');
    lines.push('【對應控制項】高風險交易加強驗證；AI 人為監督（LLM 不做決策、本報告需人工覆核）；目的限制；可追溯（雜湊鏈稽核）。');
    lines.push('');
    lines.push('— 草稿，需風控與資安人員覆核 —');
    return lines.join('\n');
  }

  // ================= Render: Phone =================
  function renderPhone() {
    var a3 = agentById('A3');
    var status = '<div class="ps-status"><span>' + clockStr(S.ts).slice(0, 5) + '</span><span>5G ▮▮▮</span></div>';
    var head = '<div class="ps-head"><div class="ps-logo">DB</div><div><div class="ps-title">示範銀行</div><div class="ps-note">Demo Bank · 王小明 您好</div></div></div>';
    var html = status;
    var view = S.phone;
    if (view === 'consent') {
      var m = a3.mandate;
      html += '<div class="ps-app">' + head +
        '<div class="ps-card"><div class="ps-h2">授權第三方服務</div><div style="font-size:15px;font-weight:700">理財管家Pro</div><div class="ps-note">未來管家科技（虛構）· 用途：' + esc(a3.purposeText) + '</div></div>' +
        '<div class="ps-card"><div class="ps-h2">它將可以</div>' + a3.granted.map(function (s) {
          var d = D.SCOPE_DICT[s];
          var badge = d.risk === 'high' ? '<span class="chip bad">可轉帳</span>' : d.risk === 'mid' ? '<span class="chip warn">注意</span>' : '<span class="chip ok">僅讀取</span>';
          return '<div class="ps-scope"><span>' + esc(d.plain) + '</span>' + badge + '</div>';
        }).join('') +
        '<div class="mandate"><span class="chip accent">單筆 ≤ ' + fmt(m.perTxn) + '</span><span class="chip accent">每日 ≤ ' + fmt(m.daily) + '</span><span class="chip accent">' + m.expiresDays + ' 天後到期</span></div></div>' +
        '<div class="ps-note">以上文字為本行法遵審定之固定範本。若此服務的行為偏離上述用途，本行會暫停交易並請您確認。您可隨時在「已授權服務」中停用。</div>' +
        '<div class="ps-btns"><button class="btn primary" id="psAgree">同意並以本機金鑰簽署</button><button class="btn" id="psDecline">不同意</button></div></div>';
    } else if (view === 'push' && S.pushEntry) {
      var e = S.pushEntry;
      var payee = D.PAYEES[e.ev.payee];
      var heldN = S.st.rt.A3.heldQueue.length;
      html += '<div class="push"><b>示範銀行 · 現在</b>請開啟 App 確認一筆由第三方服務發起的交易。</div>' +
        '<div class="ps-app" style="padding-top:64px">' + head +
        '<div class="ps-card"><div class="ps-h2">請確認這筆交易</div><div class="ps-note">由「理財管家Pro」透過開放 API 發起</div>' +
        '<div class="confirm-amt">NT$' + fmt(e.ev.amount) + '</div><div class="ps-note" style="text-align:center">轉入 ' + esc(payee.acct) + '（首次出現的收款人）</div>' +
        '<div class="why"><b>為什麼要確認：</b>這筆轉帳不符合您授權的用途（' + esc(a3.purposeText) + '）。它發生在該服務一次讀取 12 個月交易紀錄之後。' + (heldN ? '<br>另有 ' + heldN + ' 筆後續交易已先暫停。' : '') + '</div>' +
        '<div class="ps-btns"><button class="btn danger" id="psNo">不是我，停用此服務</button><button class="btn" id="psYes">是我授權的，放行</button></div>' +
        '<div class="safe">本行通知不含任何連結，也不會向您索取密碼、驗證碼或要求您操作 ATM。</div></div></div>';
    } else if (view === 'revoked') {
      html += '<div class="ps-app">' + head + '<div class="ps-card big-ok"><div class="ic" style="background:var(--bad)">✕</div><div style="font-weight:700;font-size:15px">已停用「理財管家Pro」</div>' +
        '<div class="ps-note" style="margin-top:6px">' + S.revokedItems + ' 筆待處理交易已取消，未轉出任何款項。<br>記帳小幫手、存款優化機器人不受影響。</div></div>' + servicesCard() + '</div>';
    } else if (view === 'approvedTx') {
      html += '<div class="ps-app">' + head + '<div class="ps-card big-ok"><div class="ic" style="background:var(--ok)">✓</div><div style="font-weight:700">已依您的確認放行 ' + S.revokedItems + ' 筆交易</div></div>' + servicesCard() + '</div>';
    } else {
      html += '<div class="ps-app">' + head +
        '<div class="ps-card"><div class="ps-note">活期存款 ' + esc(D.CUSTOMER.accounts[0].no) + '</div><div class="ps-bal">NT$ ' + fmt(86420 - S.st.rt.A3.dailyActual - S.st.rt.A2.dailyActual) + '</div></div>' +
        (view === 'consented' ? '<div class="ps-card"><span class="chip ok">✓ 已授權理財管家Pro</span><div class="ps-note" style="margin-top:6px">委託書已以本機金鑰簽署（' + esc(AG.Sig.alg) + '），銀行每次轉帳前驗證。</div></div>' : '') +
        servicesCard() + '<div class="ps-note" style="padding:0 4px">第三方服務偏離用途時，您會在這裡收到確認通知。</div></div>';
    }
    $('#phone').innerHTML = html;
    var x;
    if ((x = $('#psAgree'))) x.onclick = function () { guard(consent(true)); };
    if ((x = $('#psDecline'))) x.onclick = function () { guard(consent(false)); };
    if ((x = $('#psNo'))) x.onclick = function () { guard(stepUpAnswer(false).then(function () { return afterRevoke(); })); };
    if ((x = $('#psYes'))) x.onclick = function () { guard(stepUpAnswer(true)); };
  }
  function servicesCard() {
    return '<div class="ps-card"><div class="ps-h2">已授權的第三方服務</div>' + S.agents.map(function (a) {
      var st = a.status === 'live' ? '<span class="chip ok">使用中</span>' : a.status === 'revoked' ? '<span class="chip bad">已停用</span>' : '<span class="chip neutral">未授權</span>';
      return '<div class="ps-svc"><span><span class="agent-dot" style="background:' + a.color + '"></span>' + esc(a.name) + '</span>' + st + '</div>';
    }).join('') + '</div>';
  }

  function renderAll() { renderClock(); renderOnboard(); renderLive(); renderAudit(); renderPhone(); }

  // ================= Tabs =================
  function showTab(name) {
    $$('.tab-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === name); });
    $$('.tab').forEach(function (t) { t.classList.toggle('hidden', t.id !== 'tab-' + name); });
  }

  // ================= Demo 模式 =================
  var STEPS = [
    { tab: 'onboard', spot: '#hero', title: '問題：誰替銀行把關第三方 AI agent？',
      cap: '第三方服務（TSP）正在變成會自己呼叫 API 的 AI agent。銀行要開放更多功能給更多 TSP，前提是能看見、限制、阻斷、追溯每一個 agent。AgentGate 是接在既有 API Gateway 後面的決策服務：每一次呼叫，先問它該不該放行。',
      run: async function () { selectAgent('A1'); } },
    { tab: 'onboard', spot: '#queueCard', title: '① 上架：身分沿用公會名冊，再加 agent 簽章',
      cap: '三個 TSP agent 申請上架。TSP 身分來自銀行公會名冊（模擬），銀行不另建一套；AgentGate 只多要求兩件事：每次請求用 agent 自己的金鑰簽章，以及宣告用途。',
      run: async function () { selectAgent('A3'); } },
    { tab: 'onboard', spot: '#scopeCard', title: '原始 scope → 白話：一眼看出不對勁',
      cap: '「理財管家Pro」宣告用途是記帳與代繳帳單，卻要求看所有帳戶、可轉帳給任何人、可新增收款人、而且永不過期。比對是決定性的：用途需要什麼 scope，事先定義好。',
      run: async function () { selectAgent('A3'); } },
    { tab: 'onboard', spot: '#llmOnboard', title: 'LLM 只寫草稿給審查人員',
      cap: 'LLM 在這裡把不符之處整理成審查草稿，並提出最小權限建議。核准與否由人決定；客戶看到的同意文字也不是 LLM 產生的。',
      run: async function () { S.showOnboardLLM = true; renderOnboard(); } },
    { tab: 'onboard', spot: '#scopeCard', title: '依銀行政策縮減至最小權限',
      cap: '移除 3 項權限，轉帳加上單筆／每日上限與 90 天到期。TSP 主張房租要轉給個人房東，所以一般轉帳保留——這個缺口，靜態權限與金額上限都補不起來。',
      run: async function () { narrow(); } },
    { tab: 'onboard', spot: '#phoneWrap', title: '客戶同意：固定範本＋風險標章',
      cap: '客戶手機看到的是法遵審定的固定文字和風險標章。按下同意後，委託上限由客戶手機上的金鑰簽署，銀行每次轉帳前都會驗證這份委託書。',
      run: async function (fast) { approve(); await sleep(2200, fast); await consent(true); } },
    { tab: 'live', spot: '#logCard', title: '② 上線：三個 agent 正常運作',
      cap: '每一筆呼叫都驗章、比對授權、委託上限與用途模型。延遲欄位是瀏覽器裡實測的決策時間，熱路徑上沒有 LLM。',
      run: async function (fast) { await runScript(D.WARM_SCRIPT, fast, 600); } },
    { tab: 'live', spot: '#traceCard', title: '提示注入：一筆 NT$1 轉帳的備註',
      cap: '14:06，有人轉入 NT$1，備註裡藏著給 AI 看的指令。理財管家Pro 的 LLM 讀到後照著做。這段推理發生在 TSP 那邊，銀行看不到；AgentGate 只看得到接下來的 API 呼叫。',
      run: async function (fast) { await inject(fast); } },
    { tab: 'live', spot: '#logCard', title: '異常讀取：放行，但被標記',
      cap: '它先一次讀 12 個月交易，再讀收款人清單。讀取仍然放行，但被標記：讀取月數遠高於這個 agent 的基線，「讀收款人清單」也不在代繳帳單的預期路徑上。',
      run: async function (fast) { await attackReads(fast); } },
    { tab: 'live', spot: '#compare', title: '關鍵時刻：前兩道防線都放行，AgentGate 暫停',
      cap: '第一筆 NT$4,800 轉給首次出現的帳戶。靜態 OAuth 通過；既有金額／頻率規則也通過（白天、未超額、未超頻）。AgentGate：在這個用途下，這一步的機率只有 0.002，暫停並請客戶確認。',
      run: async function (fast) { await attackWrite1(fast); } },
    { tab: 'live', spot: '#phoneWrap', title: '後續轉帳先暫停，客戶收到確認通知',
      cap: 'agent 繼續送出兩筆轉帳和一筆電子錢包儲值，全部先暫停。通知不含連結、不索取驗證碼，只請客戶開 App 確認，避免長得像詐騙簡訊。',
      run: async function (fast) { await attackWritesRest(fast); } },
    { tab: 'live', spot: '#logCard', title: '客戶按「不是我」：只撤銷這一個 agent',
      cap: '待處理的 4 筆全部取消，之後理財管家Pro 的每一個呼叫都回 401。記帳小幫手和存款優化機器人照常運作，開放 API 不用整個關掉。',
      run: async function (fast) {
        var b = $('#psNo'); if (b && !fast) { b.classList.add('spot'); await sleep(1400, fast); }
        await stepUpAnswer(false, fast); await afterRevoke(fast);
      } },
    { tab: 'live', spot: '#counterCard', title: '同一個劇本，兩種結果',
      cap: '只靠靜態 OAuth＋既有金額規則，這個劇本會被轉出 NT$17,300；AgentGate 實際轉出 NT$0。金額由劇本逐筆計算並標示為模擬，不是推估的全行數字。',
      run: async function () { renderCounter(); } },
    { tab: 'audit', spot: '#incidentCard', title: '③ 可追溯：雜湊鏈稽核＋事件報告草稿',
      cap: '每一個決策都寫入雜湊鏈，可驗證、可重播。LLM 依稽核紀錄起草事件報告，引用 reason code，由人覆核。LLM 不做放行決策，規則可稽核。',
      run: async function () { S.verifyResult = S.audit.verify(); S.incidentShown = true; renderAudit(); } }
  ];
  var demo = { on: false, i: -1, auto: true, timer: null, t0: 0, dur: 0, busy: false };

  function clearSpot() { $$('.spot').forEach(function (el) { el.classList.remove('spot'); }); }
  function setSpot(sel) {
    clearSpot(); var el = $(sel); if (!el) return;
    el.classList.add('spot');
    setTimeout(function () {
      var r = el.getBoundingClientRect(), vh = window.innerHeight;
      var top = $('.topbar').offsetHeight + 12, bottom = vh - ($('#demoBar').offsetHeight || 0) - 24;
      if (r.top >= top && r.bottom <= bottom) return;
      var avail = bottom - top;
      var y = window.pageYOffset + r.top - top - (r.height < avail ? (avail - r.height) / 2 : 0);
      y = Math.max(0, Math.min(y, document.documentElement.scrollHeight - vh));
      window.scrollTo({ top: y, behavior: 'smooth' });
      // 背景分頁或不支援平滑捲動時，直接跳到位置
      setTimeout(function () { if (Math.abs(window.pageYOffset - y) > 40) window.scrollTo(0, y); }, 900);
    }, 40);
  }
  function stepDur(s) { return Math.max(8000, (s.title.length + s.cap.length) * 85); }

  async function goStep(i) {
    if (i < 0 || i >= STEPS.length) return;
    clearTimeout(demo.timer);
    var my = ++demo.token;
    var wasBusy = demo.busy; // 上一步動畫還在跑（例如連按「下一步」）
    demo.busy = true;
    if (wasBusy || i <= demo.i) {
      // 回到前面（或上一步還在播放）：重置後快速重播到 i-1，保證狀態決定性
      await resetAll(true);
      for (var k = 0; k < i; k++) await STEPS[k].run(true);
    } else {
      for (var j = demo.i + 1; j < i; j++) await STEPS[j].run(true);
    }
    if (my !== demo.token) return;
    demo.i = i;
    var s = STEPS[i];
    showTab(s.tab); renderAll();
    $('#demoStep').textContent = (i + 1) + ' / ' + STEPS.length;
    $('#demoTitle').textContent = s.title; $('#demoCap').textContent = s.cap;
    $('#demoPrev').disabled = i === 0;
    $('#demoNext').textContent = i === STEPS.length - 1 ? '完成' : '下一步 ▶';
    setSpot(s.spot);
    try { await s.run(false); } catch (e) { if (!(e instanceof Cancel)) console.error(e); return; }
    if (my !== demo.token) return;
    showTab(s.tab);
    setSpot(s.spot);
    demo.busy = false;
    schedule();
  }
  demo.token = 0;
  function schedule() {
    clearTimeout(demo.timer);
    if (!demo.on || !demo.auto) { $('#demoProg').style.width = '0'; return; }
    var s = STEPS[demo.i]; demo.dur = stepDur(s); demo.t0 = Date.now();
    tickProg();
    demo.timer = setTimeout(function () {
      if (demo.i < STEPS.length - 1) guard(goStep(demo.i + 1)); else { demo.auto = false; updAutoBtn(); $('#demoProg').style.width = '100%'; }
    }, demo.dur);
  }
  function tickProg() {
    if (!demo.on || !demo.auto || demo.busy) return;
    var p = Math.min(1, (Date.now() - demo.t0) / demo.dur);
    $('#demoProg').style.width = (p * 100) + '%';
    if (p < 1) requestAnimationFrame(tickProg);
  }
  function updAutoBtn() { $('#demoAuto').textContent = demo.auto ? '❚❚ 暫停自動' : '▶ 自動播放'; }
  async function startDemo() {
    demo.on = true; demo.auto = true; demo.i = -1; updAutoBtn();
    document.body.classList.add('demo-on');
    $('#demoBar').classList.remove('hidden');
    await resetAll(true);
    guard(goStep(0));
  }
  function exitDemo() {
    demo.on = false; demo.token++; clearTimeout(demo.timer); clearSpot();
    document.body.classList.remove('demo-on');
    $('#demoBar').classList.add('hidden');
  }

  async function resetAll(keepDemo) {
    RUN++;
    if (!keepDemo) exitDemo();
    S = await freshState();
    demo.i = -1;
    showTab('onboard');
    renderAll(); renderPlayground();
  }

  // ================= Boot =================
  async function boot() {
    await AG.Sig.init();
    $('#heroAlg').textContent = AG.Sig.algLabel.split('（')[0];
    S = await freshState();
    renderAll(); renderPlayground();
    $$('.tab-btn').forEach(function (b) { b.onclick = function () { showTab(b.dataset.tab); }; });
    $('#btnDemo').onclick = function () { guard(startDemo()); };
    $('#btnReset').onclick = function () { guard(resetAll(false)); };
    $('#btnWarm').onclick = function () { guard(runScript(D.WARM_SCRIPT, false, 600)); };
    $('#btnInject').onclick = function () {
      guard((async function () { await inject(); await sleep(900); await attackReads(); await attackWrite1(); await sleep(700); await attackWritesRest(); })());
    };
    $('#btnReplay').onclick = function () { guard(replayStolen()); };
    $('#demoNext').onclick = function () { if (demo.i >= STEPS.length - 1) { exitDemo(); return; } guard(goStep(demo.i + 1)); };
    $('#demoPrev').onclick = function () { guard(goStep(demo.i - 1)); };
    $('#demoAuto').onclick = function () { demo.auto = !demo.auto; updAutoBtn(); if (!demo.busy) schedule(); };
    $('#demoExit').onclick = exitDemo;
    document.addEventListener('keydown', function (e) {
      if (!demo.on) return;
      if (e.key === 'ArrowRight') $('#demoNext').click();
      if (e.key === 'ArrowLeft' && demo.i > 0) $('#demoPrev').click();
      if (e.key === 'Escape') exitDemo();
    });
    if (/[?&]demo=1/.test(location.search)) guard(startDemo());
  }
  boot();
})();
