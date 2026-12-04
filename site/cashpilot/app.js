/* 週轉雷達 Supplier Radar — UI 與 Demo 模式 */
(function () {
  'use strict';
  var D = window.CPDATA, E = window.CP;
  var $ = function (id) { return document.getElementById(id); };
  var fmtNT = E.fmtNT, fmtWan = E.fmtWan, md = E.md, dayIdx = E.dayIdx;
  function pctS(x, dp) { var v = (Math.abs(x) * 100).toFixed(dp == null ? 1 : dp); return (x < 0 ? '−' : '+') + v + '%'; }
  function niceStep(raw) { var p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; }
  function hms(iso) { if (!iso) return ''; var d = new Date(iso); return d.toLocaleTimeString('zh-TW', { hour12: false }); }
  function scrollPhone(sel, off) { var p = $('phone'), el = sel ? p.querySelector(sel) : null; if (!el) return; var y = 0, n = el; while (n && n !== p) { y += n.offsetTop; n = n.offsetParent; } p.scrollTo({ top: Math.max(0, y - (off || 90)), behavior: 'smooth' }); }
  function pct0(x) { return Math.round(x * 100) + '%'; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  // ======================= 計算（全部在瀏覽器即時算）=======================
  var SIG = { before: {}, after: {} };
  D.ANCHORS.forEach(function (a) { SIG.before[a.id] = E.signal(a, 34); SIG.after[a.id] = E.signal(a, 35); });
  function zMap(w) { var o = {}; for (var k in SIG[w]) o[k] = SIG[w][k].z; return o; }
  var SIM = { before: E.simulate({ z: zMap('before') }), after: E.simulate({ z: zMap('after') }) };
  var EXCEL = E.excelBaseline();
  var FIRST = SIM.after.keys.filter(function (k) { return k.pNeg >= 0.5; })[0] || SIM.after.worstKey;
  var NAIVE = E.naiveAlertDay(SIM.after, FIRST.day);
  var PORT = { before: E.portfolio(zMap('before')), after: E.portfolio(zMap('after')) };
  var CANDIDATES = ['DEMO-1023', 'DEMO-1024', 'DEMO-1025', 'DEMO-1026', 'DEMO-1027', 'DEMO-1030'];
  var GUARD = null, RANK = null;
  function ensureRank() {
    if (RANK) return Promise.resolve(RANK);
    return E.duplicateGuard(CANDIDATES).then(function (g) {
      GUARD = g;
      RANK = E.rankOptions({ z: zMap('after'), eligible: g.filter(function (x) { return x.ok; }).map(function (x) { return x.no; }), need: SIM.after.needP90 });
      return RANK;
    });
  }
  var A_AR = D.RECEIVABLES.filter(function (r) { return r.cust === 'A'; });
  var A_AR_SUM = A_AR.reduce(function (s, r) { return s + r.amt; }, 0);
  var AR_SUM = D.RECEIVABLES.reduce(function (s, r) { return s + r.amt; }, 0);
  var HIST_A_MEAN = E.HISTORY.A.reduce(function (s, x) { return s + x; }, 0) / E.HISTORY.A.length;
  var PAYROLL = D.PAYABLES.filter(function (p) { return p.kind === 'payroll'; })[0];

  // y 軸範圍（所有圖共用，動畫才可比較）
  function yRange() {
    var lo = Infinity, hi = -Infinity;
    function scan(s) { for (var i = 0; i < s.p10.length; i++) { if (s.p10[i] < lo) lo = s.p10[i]; if (s.p90[i] > hi) hi = s.p90[i]; } }
    scan(SIM.before); scan(SIM.after);
    if (RANK) RANK.ranked.forEach(function (o) { scan(o.sim); });
    for (var i = 0; i < EXCEL.length; i++) { lo = Math.min(lo, EXCEL[i]); hi = Math.max(hi, EXCEL[i]); }
    lo = Math.floor((lo - 100000) / 500000) * 500000; hi = Math.ceil((hi + 100000) / 500000) * 500000;
    return [lo, hi];
  }
  function riskOf(s) { return s.pAnyNeg >= 0.2 ? 'bad' : (s.pAnyNeg >= 0.05 ? 'warn' : 'ok'); }
  var COL = { ok: '#059669', warn: '#d97706', bad: '#dc2626' };

  // ======================= 圖表（inline SVG）=======================
  function fanSVG(s, o) {
    o = o || {};
    var w = o.w || 640, h = o.h || 260, H = s.p50.length, yr = yRange(), y0 = yr[0], y1 = yr[1];
    var pL = 46, pR = 10, pT = o.compact ? 8 : 26, pB = 24;
    var X = function (d) { return pL + (w - pL - pR) * d / (H - 1); };
    var Y = function (v) { return pT + (h - pT - pB) * (1 - (v - y0) / (y1 - y0)); };
    var risk = o.risk || riskOf(s), c = COL[risk];
    var g = '<svg viewBox="0 0 ' + w + ' ' + h + '" width="100%" role="img" aria-label="13 週現金預測帶">';
    // grid
    var stepV = niceStep((y1 - y0) / (o.compact ? 3 : 6));
    for (var v = Math.ceil(y0 / stepV) * stepV; v <= y1 + 1; v += stepV) {
      g += '<line x1="' + pL + '" x2="' + (w - pR) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="' + (v === 0 ? '#94a3b8' : '#eef2f6') + '" stroke-width="' + (v === 0 ? 1.2 : 1) + '"/>';
      g += '<text x="' + (pL - 6) + '" y="' + (Y(v) + 4) + '" font-size="10.5" fill="#64748b" text-anchor="end">' + (v === 0 ? '0' : Math.round(v / 10000) + '萬') + '</text>';
    }
    // month ticks
    [0, dayIdx('2026-12-01'), dayIdx('2027-01-01'), dayIdx('2027-02-01')].forEach(function (d) {
      g += '<text x="' + X(d) + '" y="' + (h - 6) + '" font-size="10.5" fill="#64748b" text-anchor="' + (d === 0 ? 'start' : 'middle') + '">' + md(d) + '</text>';
    });
    // key dates
    if (!o.compact) D.KEY_DATES.forEach(function (k) {
      var d = dayIdx(k.date), lab = k.label.replace('發薪', '薪').replace('營業稅', '稅').split(' ');
      g += '<line x1="' + X(d) + '" x2="' + X(d) + '" y1="' + (pT - 4) + '" y2="' + (h - pB) + '" stroke="#cbd5e1" stroke-dasharray="2 3"/>';
      var last = k === D.KEY_DATES[D.KEY_DATES.length - 1];
      if (k.label.indexOf('發薪') >= 0) g += '<text x="' + X(d) + '" y="' + (pT - 8) + '" font-size="9.5" fill="#64748b" text-anchor="' + (last ? 'end' : 'middle') + '">' + lab[0] + ' ' + lab[1] + '</text>';
    });
    // buffer
    g += '<line x1="' + pL + '" x2="' + (w - pR) + '" y1="' + Y(s.buffer || D.SAFETY_BUFFER) + '" y2="' + Y(s.buffer || D.SAFETY_BUFFER) + '" stroke="#f59e0b" stroke-dasharray="5 4" stroke-width="1.2"/>';
    if (!o.compact) g += '<text x="' + (w - pR - 2) + '" y="' + (Y(D.SAFETY_BUFFER) - 4) + '" font-size="10" fill="#b45309" text-anchor="end">安全水位 ' + fmtWan(D.SAFETY_BUFFER) + '</text>';
    // band
    var top = '', bot = '';
    for (var i = 0; i < H; i++) { top += (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(s.p90[i]).toFixed(1); }
    for (i = H - 1; i >= 0; i--) { bot += 'L' + X(i).toFixed(1) + ' ' + Y(s.p10[i]).toFixed(1); }
    g += '<path d="' + top + bot + 'Z" fill="' + c + '" fill-opacity=".16"/>';
    var mid = ''; for (i = 0; i < H; i++) mid += (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(s.p50[i]).toFixed(1);
    g += '<path d="' + mid + '" fill="none" stroke="' + c + '" stroke-width="2.2"/>';
    // excel baseline
    if (o.excel) {
      var ex = ''; for (i = 0; i < H; i++) ex += (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(EXCEL[i]).toFixed(1);
      g += '<path d="' + ex + '" fill="none" stroke="#64748b" stroke-width="1.4" stroke-dasharray="6 4"/>';
      g += '<text x="' + X(H - 1) + '" y="' + (Y(EXCEL[H - 1]) - 6) + '" font-size="10" fill="#475569" text-anchor="end">Excel 試算</text>';
    }
    // marker
    if (o.mark && s.keys) {
      var k = s.keys.filter(function (x) { return x.day === o.mark; })[0];
      if (k && k.pNeg >= 0.2) {
        g += '<circle cx="' + X(k.day) + '" cy="' + Y(k.p50) + '" r="6" fill="#fff" stroke="' + COL.bad + '" stroke-width="2.5"/>';
        g += '<text x="' + (X(k.day) + 9) + '" y="' + (Y(k.p50) + 18) + '" font-size="12" font-weight="700" fill="' + COL.bad + '">' + pct0(k.pNeg) + ' 機率不足</text>';
      }
    }
    return g + '</svg>';
  }
  function legendHTML(excel) {
    return '<div class="small muted" style="display:flex;gap:12px;flex-wrap:wrap;margin-top:4px">' +
      '<span>━ 最可能走勢</span><span>▒ 10 次有 8 次落在色帶內</span><span style="color:#b45309">┅ 安全水位</span>' +
      (excel ? '<span>╌ Excel 試算（不看外部訊號）</span>' : '') + '</div>';
  }
  function mixSim(a, b, t) {
    var H = a.p50.length, o = { p10: new Float64Array(H), p50: new Float64Array(H), p90: new Float64Array(H), buffer: a.buffer, keys: t < 1 ? null : b.keys, pAnyNeg: t < 0.5 ? a.pAnyNeg : b.pAnyNeg };
    for (var i = 0; i < H; i++) { o.p10[i] = a.p10[i] + (b.p10[i] - a.p10[i]) * t; o.p50[i] = a.p50[i] + (b.p50[i] - a.p50[i]) * t; o.p90[i] = a.p90[i] + (b.p90[i] - a.p90[i]) * t; }
    return o;
  }
  function animateFan(id, from, to, opts, ms) {
    var el = $(id); if (!el) return;
    var t0 = performance.now(); ms = ms || 1600;
    function step(now) {
      var t = Math.min(1, (now - t0) / ms), e = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      var el2 = $(id); if (!el2) return;
      el2.innerHTML = fanSVG(mixSim(from, to, e), Object.assign({}, opts, { mark: t >= 1 ? opts.mark : null }));
      if (t < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  // ======================= LLM（模擬回應 + 真的數字驗證器）=======================
  var SYS_OWNER = '你是示範銀行「週轉雷達」的 SME 週轉助理。\n規則：\n1. 只能使用 facts 裡出現的數字與日期，不得推測、換算或新增任何數字。\n2. 用老闆聽得懂的繁體中文（台灣用語），3 句以內，不使用 P10/P90、Monte Carlo 等術語。\n3. 說明延後天數時必須註明「依模型假設」。\n4. 不得推銷特定商品；提到方案時須註明「試算，非授信要約」。\n5. 不得要求客戶點連結、提供密碼或轉帳。';
  var SYS_RM = '你是示範銀行中小企業 RM 的前置作業助理。\n規則：\n1. 只能使用 facts 中的數字；每個數字都要能對應到 facts 的 key（輸出後會被程式逐一比對）。\n2. 客戶自行提供的資料要標示「客戶提供、未經徵信」。\n3. 模型假設要明說是假設。\n4. 你不做授信決定，只整理資料給 RM 覆核。';
  function factsOwner() {
    var a = SIG.after.A, best = RANK ? RANK.ranked[0] : null;
    return { customer: '上市客戶甲', month: '10 月', yoy1: pctS(a.yoy1, 1), window: '近 3 個月', r3: pctS(a.r3, 1), r3Mean: pctS(a.mean, 1),
      shiftDays: Math.round(SIM.after.shift.A) + ' 天', keyDate: md(FIRST.day), keyLabel: '發薪日', pKey: pct0(FIRST.pNeg),
      bestOption: best ? best.name : '', bestCost: best ? fmtNT(best.cost) : '' };
  }
  function ownerLLM() {
    var f = factsOwner();
    var v1 = '上市客戶甲 10 月營收年減 22%；過去 18 個月同幅度下滑後，付款平均延後約 15 天，' + f.keyDate + ' 發薪日有 ' + f.pKey + ' 機率資金不足。';
    var v2 = f.customer + ' ' + f.month + '營收比去年同月少 ' + f.yoy1.replace('−', '') + '，' + f.window + '合計也' + (SIG.after.A.r3 < 0 ? '比去年少 ' + f.r3.replace('−', '') : '只成長 ' + f.r3) +
      '，明顯低於它過去兩年平均成長 ' + f.r3Mean.replace('+', '') + ' 的常態。依模型假設，它的付款可能延後約 ' + f.shiftDays + '，因此 ' + f.keyDate + ' 發薪日有 ' + f.pKey + ' 機率帳上不夠發薪。' +
      (f.bestOption ? '目前成本最低的解法是「' + f.bestOption + '」，預估成本 ' + f.bestCost + '（試算，非授信要約）。' : '');
    return { title: '老闆版說明', system: SYS_OWNER, facts: f, drafts: [{ text: v1, res: E.validateNumbers(v1, f) }, { text: v2, res: E.validateNumbers(v2, f) }] };
  }
  function factsRM() {
    var a = SIG.after.A, best = chosenOpt(), need = SIM.after.needP90;
    var bad = GUARD.filter(function (g) { return !g.ok; });
    return { company: D.SME.name, staff: D.SME.staff + ' 人', keyDate: md(FIRST.day), pKey: pct0(FIRST.pNeg), need: fmtNT(need),
      anchorShare: pct0(A_AR_SUM / AR_SUM), anchorAR: fmtNT(A_AR_SUM), r3: pctS(a.r3, 1), r3Mean: pctS(a.mean, 1), shiftDays: Math.round(SIM.after.shift.A) + ' 天',
      option: best.name, advance: fmtNT(best.amount), optCost: fmtNT(best.cost), pAfter: pct0(best.pAnyNeg), excluded: bad.map(function (b) { return b.no; }).join('、'),
      excludedAt: bad.map(function (b) { return b.pledged ? b.pledged.pledgedAt : ''; }).join('、'), payroll: fmtNT(PAYROLL.amt), horizon: '13 週', docs: '401 申報' };
  }
  function chosenOpt() { var id = (S.payload && S.payload.option) || S.chosen || RANK.ranked[0].id; return RANK.ranked.filter(function (o) { return o.id === id; })[0] || RANK.ranked[0]; }
  function rmLLM() {
    var f = factsRM(), isF = chosenOpt().id === 'factor';
    var t = f.company + '（CNC 精密零件，' + f.staff + '）。' + f.horizon + '現金預測顯示 ' + f.keyDate + ' 發薪日資金不足機率 ' + f.pKey + '，建議準備資金 ' + f.need + '（壞情況亦足夠）。' +
      '主因：最大客戶上市客戶甲佔應收帳款 ' + f.anchorShare + '（' + f.anchorAR + '），其近 3 個月營收年增 ' + f.r3 + '，低於常態 ' + f.r3Mean + '；付款延後 ' + f.shiftDays + ' 為模型假設，並非客戶甲的實際付款紀錄。' +
      '客戶選擇「' + f.option + '」，金額 ' + f.advance + '，預估成本 ' + f.optCost + '，套用後 ' + f.horizon + '內透支機率為 ' + f.pAfter + '。' + (isF ? '發票 ' + f.excluded + ' 已於' + f.excludedAt + '承購，已自動排除。' : '') +
      '以上為客戶提供、未經徵信之資料；仍需 401 申報、財報與聯徵資料完成徵信。';
    f.window = '近 3 個月';
    return { title: 'RM 前置包摘要', system: SYS_RM, facts: f, drafts: [{ text: t, res: E.validateNumbers(t, f) }] };
  }
  function qaLLM(q) {
    var f, t, title;
    if (q === 'td') {
      var o = RANK.ranked.filter(function (x) { return x.id === 'td'; })[0];
      f = { td: fmtNT(D.TIME_DEPOSIT.amount), need: fmtNT(SIM.after.needP90), lost: fmtNT(o.cost), keyDate: md(FIRST.day), pKeyAfter: pctS(o.pNegKey, 1).replace('+', ''), pAny: pct0(o.pAnyNeg), horizon: '13 週' };
      t = '定存只有 ' + f.td + '，低於建議準備的 ' + f.need + '。解約雖然只少拿 ' + f.lost + ' 利息、成本最低，但模擬顯示解約後 ' + f.horizon + '內仍有 ' + f.pAny + ' 機率透支（' + f.keyDate + ' 當天為 ' + f.pKeyAfter + '），單獨使用無法解決缺口；而且會用掉公司唯一的準備金。排序規則是先看「能否把透支機率壓到 10% 以下」再比成本，所以它排在後面。';
      f.rule = '10%'; title = 'RM 提問：為什麼不建議動用定存？';
    } else if (q === 'lag') {
      var a = SIG.after.A;
      f = { shiftDays: Math.round(SIM.after.shift.A) + ' 天', beta: E.MODEL.beta + ' 天', z: Math.abs(a.z).toFixed(1), theta: String(E.MODEL.theta), histMean: HIST_A_MEAN.toFixed(1) + ' 天', histN: E.HISTORY.A.length + ' 筆' };
      t = '延後 ' + f.shiftDays + ' 來自模型假設：β（' + f.beta + '）×（偏離 ' + f.z + ' 個標準差 − 門檻 ' + f.theta + '）。這家 SME 的 ' + f.histN + ' 歷史付款中，客戶甲平均只延後 ' + f.histMean + '，而且期間從未出現這種營收偏離，所以這個數字無法從 SME 自己的資料估出來；正式版會用上市公司公開財報的應付帳款週轉天數（DPO）校準 β。';
      title = 'RM 提問：客戶甲延後天數怎麼來的？';
    } else {
      f = { hours: '72 小時' };
      t = '撤回後，RM 主控台立即無法讀取新資料、也無法更新預測；護照原本最長 ' + f.hours + ' 也一併失效。若客戶已正式送件，銀行依授信檔案保存規定，保留「已用於審核」的那份摘要（唯讀），撤回動作本身也會寫入存取紀錄。';
      title = 'RM 提問：撤回後資料還在嗎？';
    }
    return { title: title, system: SYS_RM, facts: f, drafts: [{ text: t, res: E.validateNumbers(t, f) }] };
  }
  function llmBox(L, short) {
    var d = L.drafts[L.drafts.length - 1], rej = L.drafts.length > 1 && !L.drafts[0].res.ok;
    return '<div class="llm"><div class="llm-h"><span class="tag sim">LLM（模擬回應）</span>' +
      '<span class="tag ' + (d.res.ok ? 'ok' : 'bad') + '">數字驗證 ' + (d.res.ok ? '✓ ' + d.res.results.length + ' 個數字皆有出處' : '✗') + '</span></div>' +
      (rej ? '<div class="small" style="color:#991b1b;margin-bottom:4px">已退回第 1 版草稿：含「' + L.drafts[0].res.rejected.map(function (r) { return r.tok; }).join('、') + '」不在 facts 中</div>' : '') +
      '<div>' + esc(d.text) + '</div><button class="linkish" data-llm="' + short + '">查看 prompt 與驗證結果</button></div>';
  }
  var LLM_CACHE = {};
  function openLLM(key) {
    var L = key === 'owner' ? ownerLLM() : key === 'rm' ? rmLLM() : qaLLM(key.replace('qa-', ''));
    var h = '<div style="display:flex;justify-content:space-between;align-items:center"><h3 style="margin:0">' + esc(L.title) + '</h3><button class="btn ghost" id="mClose">關閉</button></div>' +
      '<p class="small muted">明天接 AWS Bedrock（Claude Haiku 級）。所有呼叫經過全域 token bucket（每 1.05 秒最多 1 次，符合 1 req/s 上限）與 prompt hash 快取；LLM 只拿到彙總後的 facts，不含任何個資。</p>' +
      '<div class="sec-title">System prompt</div><pre>' + esc(L.system) + '</pre>' +
      '<div class="sec-title">User（facts，結構化）</div><pre>' + esc(JSON.stringify(L.facts, null, 2)) + '</pre>';
    L.drafts.forEach(function (d, i) {
      h += '<div class="sec-title">回應 ' + (L.drafts.length > 1 ? '草稿 v' + (i + 1) : '') + ' — 驗證器：' + (d.res.ok ? '<span style="color:#059669">通過</span>' : '<span style="color:#dc2626">退回，要求重寫</span>') + '</div><pre>' + esc(d.text) + '</pre><div>' +
        d.res.results.map(function (r) { return '<span class="vtok ' + (r.ok ? '' : 'bad') + '" title="' + (r.fact ? 'facts.' + r.fact : '找不到出處') + '">' + esc(r.tok) + (r.ok ? ' ← ' + r.fact : ' ✗') + '</span>'; }).join('') + '</div>';
    });
    $('modalCard').innerHTML = h; $('modal').hidden = false;
    $('mClose').onclick = function () { $('modal').hidden = true; };
  }
  $('modal').addEventListener('click', function (e) { if (e.target.id === 'modal') $('modal').hidden = true; });

  // ======================= 狀態 =======================
  var S = { view: 'map', released: false, jobAnim: false, mapHL: false, notif: false, owner: 'home', anim: false, why: false,
    chosen: null, token: null, payload: null, rm: null, revoked: false, q: null, cite: null, signing: false, auditOk: null };
  function set(p) { Object.assign(S, p); render(); }

  // ======================= 畫面：RM 風險地圖 =======================
  function renderMap() {
    var w = S.released ? 'after' : 'before', rows = PORT.after.slice(0, 14);
    var me = PORT.after.filter(function (r) { return r.name === 'DEMO-' + '大里精密'; })[0];
    if (rows.indexOf(me) < 0) rows[rows.length - 1] = me;
    var cur = {}; PORT[w].forEach(function (r) { cur[r.id] = r; });
    var hit = PORT.after.filter(function (r) { return r.cells.A && r.cells.A.sev > 0; });
    var expA = hit.reduce(function (s, r) { return s + r.cells.A.exp; }, 0);
    var aA = SIG.after.A;
    var log = S.released ? [
      ['08:00:00', '排程觸發：每月 1–10 日 08:00 檢查上市公司月營收公告'],
      ['08:00:02', '讀取 TWSE OpenAPI t187ap05_L → 資料月份 2026-10（示意資料）'],
      ['08:00:03', '比對轄下 50 家 SME 的主要買方（本行授信資料＋客戶揭露）'],
      ['08:00:04', '上市客戶甲：10 月單月 ' + pctS(aA.yoy1) + '；近 3 月 ' + pctS(aA.r3) + '（常態 ' + pctS(aA.mean) + '）→ 訊號轉紅', 'red'],
      ['08:00:04', '上市客戶丁、戊：近 3 月略低於常態 → 黃色觀察'],
      ['08:00:05', '重算曝險：' + hit.length + ' 家 SME 對客戶甲有應收帳款，合計 ' + fmtWan(expA)],
      ['08:00:06', '對 DEMO-大里精密 跑 13 週現金模擬（' + SIM.after.N.toLocaleString() + ' 條路徑）→ ' + md(FIRST.day) + ' 不足機率 ' + pct0(FIRST.pNeg), 'red'],
      ['08:00:07', '推播老闆 App（不含連結、不要求任何操作）；建立 RM 待辦']
    ] : [['—', '等待今日排程。上次執行：10/12 08:00，資料月份 2026-09，全部正常。']];
    var h = '<div class="h1">RM 風險地圖：轄下 50 家 SME × 上市買方</div>' +
      '<p class="lead">每月上市公司公告營收時，agent 自動醒來重算。這一頁只用<b>本行既有資料＋公開營收</b>，不需要任何跨行 API —— 可以最先試辦（貸後管理、集中度風險）。</p>' +
      '<div class="grid g-map"><div class="card"><h3>排程 Agent · 月營收公告</h3><p class="sub">資料月份規則：上市公司須於次月 10 日前公告 → 12/4 能看到的最新是 10 月營收</p>' +
      '<div class="job-log">' + log.map(function (l, i) { return '<div style="animation-delay:' + (S.jobAnim ? i * 0.45 : 0) + 's"' + (l[2] ? ' class="red"' : '') + '><span class="ts">' + l[0] + '</span>  ' + esc(l[1]) + '</div>'; }).join('') + '</div>' +
      (S.released ? '<button class="btn block" id="goSme">開啟 DEMO-大里精密（老闆 ↔ RM）→</button>' : '<button class="btn block" id="runJob">▶ 執行今日排程（11/10 08:00）</button>') +
      '<div class="note">營收序列為<b>示意資料</b>（欄位仿 t187ap05_L）；明天以 TWSE OpenAPI＋FinMind 歷史資料替換，並在畫面標示資料日期。</div></div>' +
      '<div><div class="kpis">' +
      '<div class="kpi"><div class="k">訊號轉紅的上市買方</div><div class="v ' + (S.released ? 'bad' : '') + '">' + (S.released ? '1 家' : '0 家') + '</div><div class="small muted">' + (S.released ? '上市客戶甲（電子零組件）' : '全部在常態範圍') + '</div></div>' +
      '<div class="kpi"><div class="k">受影響 SME</div><div class="v ' + (S.released ? 'bad' : '') + '">' + (S.released ? hit.length + ' 家' : '—') + '</div><div class="small muted">對客戶甲有應收帳款</div></div>' +
      '<div class="kpi"><div class="k">對客戶甲應收曝險合計</div><div class="v">' + (S.released ? fmtWan(expA) : '—') + '</div><div class="small muted">本行 SME 客戶合計</div></div></div>' +
      '<div class="card"><h3>曝險熱圖</h3><p class="sub">格子＝SME 對該買方的應收帳款；顏色＝曝險 ×（買方營收偏離常態的程度）÷ SME 月支出。點擊粗體列進入該客戶。</p><div class="heat-scroll"><table class="heat"><thead><tr><th class="rowh">SME（虛構）</th>' +
      D.ANCHORS.map(function (a) {
        var s = SIG[w][a.id], sev = Math.max(0, -s.z - E.MODEL.theta), cls = sev > 1 ? 'bad' : sev > 0 ? 'warn' : '';
        var st = cls === 'bad' ? 'background:#fee2e2;color:#991b1b' : cls === 'warn' ? 'background:#fef3c7;color:#92400e' : 'background:#f1f5f9;color:#475569';
        return '<th' + (S.mapHL && a.id === 'A' ? ' class="hl"' : '') + '>' + a.name + '<div class="small muted" style="font-weight:400">' + a.sector + '</div><span class="sigchip" style="' + st + '">近3月 ' + pctS(s.r3) + '</span></th>';
      }).join('') + '<th>月支出</th></tr></thead><tbody>' +
      rows.map(function (r0) {
        var r = cur[r0.id], isMe = r.name === 'DEMO-大里精密';
        return '<tr class="' + (isMe ? 'me' : '') + '"' + (isMe ? ' id="rowMe"' : '') + '><td class="name' + (isMe && S.mapHL ? ' hl' : '') + '">' + r.name + '</td>' +
          D.ANCHORS.map(function (a) {
            var c = r.cells[a.id];
            if (!c) return '<td style="background:#f8fafc"></td>';
            var bg, fg = '#0f172a';
            if (c.sev >= 1) { var al = Math.min(0.85, 0.18 + c.score / 4); bg = 'rgba(220,38,38,' + al.toFixed(2) + ')'; if (al > .5) fg = '#fff'; }
            else if (c.sev > 0) { bg = 'rgba(217,119,6,' + Math.min(0.45, 0.15 + c.score / 3).toFixed(2) + ')'; }
            else bg = 'rgba(14,116,144,' + (0.07 + Math.min(0.22, c.exp / r.outflow / 8)).toFixed(2) + ')';
            return '<td style="background:' + bg + ';color:' + fg + '">' + Math.round(c.exp / 10000) + '萬</td>';
          }).join('') + '<td class="muted small">' + Math.round(r.outflow / 10000) + '萬</td></tr>';
      }).join('') + '</tbody></table></div><div class="small muted" style="margin-top:6px">顯示前 14 家（共 50 家）。SME 名稱、曝險皆為虛構；買方與 SME 的關係為虛構。</div></div></div></div>';
    $('view-map').innerHTML = h;
    var rb = $('runJob'); if (rb) rb.onclick = runJob;
    var gs = $('goSme'); if (gs) gs.onclick = function () { set({ view: 'split' }); };
    var rm = $('rowMe'); if (rm) rm.onclick = function () { set({ view: 'split' }); };
    S.jobAnim = false;
  }
  function runJob() {
    E.audit('agent', '排程觸發：讀取 2026-10 月營收公告（示意）');
    E.audit('agent', '13 週模擬 run#' + SIM.after.N + '-20261110 完成');
    set({ released: true, jobAnim: true, notif: true });
  }

  // ======================= 畫面：老闆手機 =======================
  function phStatus() { return '<div class="ph-status"><span>08:0' + (S.released ? '1' : '0') + '</span><span>5G ▮▮▮ 92%</span></div>'; }
  function phHead(t, back) { return '<div class="ph-head">' + (back ? '<button class="back" data-owner="' + back + '">‹</button>' : '') + '<h2>' + t + '</h2></div>'; }
  function curSim() { return S.released ? SIM.after : SIM.before; }
  function renderPhone() {
    var s = curSim(), risk = riskOf(s), h = phStatus();
    if (S.owner === 'home') {
      h += phHead('王老闆，早安') + '<div class="ph-body">' +
        '<div class="ph-card"><div class="small muted">三家銀行合計可用資金</div><div class="ph-big">' + fmtNT(E.startBalance()) + '</div>' +
        D.ACCOUNTS.map(function (a) { return '<div class="acc"><span>' + a.bank + '<span class="src">' + a.source + '</span></span><span class="num">' + fmtNT(a.bal) + '</span></div>'; }).join('') + '</div>' +
        '<div class="ph-card"><div style="display:flex;justify-content:space-between;align-items:center"><div class="small muted">未來 13 週現金</div>' +
        '<span class="status" style="color:' + COL[risk] + '"><span class="dot" style="background:' + COL[risk] + '"></span>' + (risk === 'ok' ? '安全' : '需要注意') + '</span></div>' +
        '<div id="fanMini">' + fanSVG(s, { w: 330, h: 120, compact: true }) + '</div>' +
        (S.released ? '<div class="small" style="color:#991b1b;font-weight:600">' + md(FIRST.day) + ' 發薪日有 ' + pct0(FIRST.pNeg) + ' 機率不夠發薪</div>' : '<div class="small muted">接下來 13 週，10 次模擬有 9 次以上都高於安全水位</div>') +
        '<button class="btn block" style="margin-top:8px" data-owner="forecast">查看 13 週預測</button></div>' +
        '<div class="ph-card"><div class="small muted" style="margin-bottom:4px">接下來的大額支出</div>' +
        [['12/5', '薪資（總額）', 1650000], ['1/5', '薪資（總額）', 1650000], ['1/15', '營業稅', 236000], ['1/29', '年終獎金', 900000]].map(function (x) {
          return '<div class="acc"><span>' + x[0] + '　' + x[1] + '</span><span class="num">' + fmtWan(x[2]) + '</span></div>';
        }).join('') + '</div>' +
        '<div class="note" style="margin-top:0">他行資料目前來自您上傳的對帳單（自動解析）；開放金融企業版上線後可改為授權同步。</div></div>';
    } else if (S.owner === 'forecast') {
      h += phHead('未來 13 週現金', 'home') + '<div class="ph-body"><div class="ph-card">' +
        '<div class="status" style="color:' + COL[risk] + '"><span class="dot" style="background:' + COL[risk] + '"></span>' + (S.released ? md(FIRST.day) + ' 發薪日：' + pct0(FIRST.pNeg) + ' 機率不足' : '13 週內都安全') + '</div>' +
        '<div id="fanOwner">' + fanSVG(S.anim ? SIM.before : s, { w: 340, h: 230, excel: true, mark: FIRST.day }) + '</div>' + legendHTML(true) + '</div>' +
        '<div class="ph-card"><div class="small muted" style="margin-bottom:4px">每個關鍵日「帳上不夠付」的機率</div>' +
        s.keys.map(function (k) { var c = k.pNeg >= .5 ? COL.bad : k.pNeg >= .1 ? COL.warn : COL.ok; return '<div class="keyrow"><span>' + k.label + '</span><div class="bar"><i style="width:' + Math.max(2, k.pNeg * 100) + '%;background:' + c + '"></i></div><b class="num" style="color:' + c + '">' + pct0(k.pNeg) + '</b></div>'; }).join('') + '</div>';
      if (S.released) {
        var lead = FIRST.day, minEx = Math.min.apply(null, Array.prototype.slice.call(EXCEL));
        h += '<div class="ph-card"><div class="compare"><div class="x">Excel 試算（看不到外部訊號）<b>' + (minEx > 0 ? '不會缺錢' : '會缺錢') + '</b><span class="small muted">餘額要到 ' + md(NAIVE) + ' 才跌破安全水位</span></div>' +
          '<div class="y">週轉雷達<b style="color:#991b1b">今天就預警</b><span class="small">提前 ' + lead + ' 天</span></div></div>' +
          '<button class="btn ghost block" style="margin-top:10px" id="whyBtn">' + (S.why ? '收起說明' : '為什麼？') + '</button>';
        if (S.why) {
          var a = SIG.after.A;
          h += '<div class="sig-tiles"><div>客戶甲 10 月<b>' + pctS(a.yoy1) + '</b>單月年增</div><div>近 3 個月<b>' + pctS(a.r3) + '</b>年增率</div><div>過去兩年常態<b>' + pctS(a.mean) + '</b>平均</div></div>' +
            llmBox(ownerLLM(), 'owner') +
            '<div class="note">延後天數是<b>模型假設</b>（尚未以真實資料校準），見「③ 模型與證據」。你的發票是模擬資料。</div>';
        }
        h += '</div><button class="btn block" data-owner="options">看解法與成本 →</button>';
      }
      h += '</div>';
    } else if (S.owner === 'options') {
      h += phHead('解法與成本', 'forecast') + '<div class="ph-body">';
      if (!RANK) { h += '<div class="ph-card"><div class="spinner"></div><div class="small muted" style="text-align:center">比較方案中（每個方案重跑 3,000 條模擬）…</div></div></div>'; }
      else {
        h += '<div class="ph-card" style="padding:12px"><div class="small muted">壞情況也夠用的準備金額</div><div class="ph-big" style="font-size:24px">' + fmtNT(SIM.after.needP90) + '</div><div class="small muted">讓 13 週內餘額不低於安全水位（10 次有 9 次夠）</div></div>' +
          '<div class="disc">以下為<b>試算</b>，非授信要約，實際條件需經審核。排序規則公開：先看能否把 13 週內透支機率壓到 10% 以下，再比 NT$ 成本；<b>規則不讀取「商品屬於哪家機構」</b>，非銀行方案一起排。</div>';
        RANK.ranked.forEach(function (o, i) {
          var tagKind = o.kind === 'bank' ? '<span class="tag brand">銀行商品</span>' : o.kind === 'nonbank' ? '<span class="tag">非銀行</span>' : '<span class="tag">自有資金</span>';
          h += '<div class="opt ' + (i === 0 ? 'top ' : '') + (S.chosen === o.id ? 'sel' : '') + '"><span class="rank">#' + o.rank + (i === 0 ? ' 成本最低且足夠' : '') + '</span>' +
            '<div class="nm">' + o.name + ' ' + tagKind + '</div>' +
            '<div class="row"><span>NT$ 成本</span><span class="cost">' + fmtNT(o.cost) + '</span></div>' +
            '<div class="row"><span>' + esc(o.costNote) + '</span></div>' +
            '<div class="row" style="margin-top:4px"><span>套用後 13 週內透支機率</span><b style="color:' + (o.pAnyNeg < .1 ? COL.ok : COL.bad) + '">' + pct0(o.pAnyNeg) + (o.covers ? '' : '（不足）') + '</b></div>';
          if (o.id === 'factor' && GUARD) {
            h += '<div class="guard"><div style="font-weight:600;color:var(--ink2)">重複融資檢查（發票指紋 SHA-256 比對承購登錄＋電子發票狀態）</div>' +
              GUARD.map(function (g) { return '<div><span>' + g.no + ' · ' + fmtWan(g.amt) + '</span>' + (g.ok ? '<span style="color:#059669">✓ 有效、未承購</span>' : '<span class="x">✗ 已於' + g.pledged.pledgedAt + '承購 → 排除</span>') + '</div>'; }).join('') +
              '<div class="muted">本方案只承購足夠的 ' + o.invoices.length + ' 張：' + o.invoices.join('、') + '</div></div>';
          }
          h += '<button class="btn ' + (S.chosen === o.id ? '' : 'ghost') + ' block" style="margin-top:8px" data-choose="' + o.id + '">' + (S.chosen === o.id ? '✓ 已選擇' : '選這個') + '</button></div>';
        });
        var inf = RANK.informal, best = RANK.ranked[0], mx = inf.cost;
        h += '<div class="ph-card"><div class="small muted">同樣金額，跟民間借貸比</div><div class="cmpbars">' +
          [[best.name.split('（')[0], best.cost, COL.ok], ['民間借貸（示意）', inf.cost, COL.bad]].map(function (x) {
            return '<div class="r"><span>' + x[0] + '</span><div class="bar" style="height:12px"><i style="width:' + Math.max(3, x[1] / mx * 100) + '%;background:' + x[2] + '"></i></div><b class="num">' + fmtNT(x[1]) + '</b></div>';
          }).join('') + '</div><div class="small muted">' + esc(inf.costNote) + '；差 ' + (inf.cost / best.cost).toFixed(1) + ' 倍</div></div>' +
          '<div class="opt info"><div class="nm">' + RANK.info.name + ' <span class="tag">僅供參考 · 不排序</span></div><div class="small muted">' + RANK.info.riskNote + '</div></div>';
        if (S.chosen) {
          var ch = RANK.ranked.filter(function (o) { return o.id === S.chosen; })[0];
          h += '<div class="ph-card"><div class="small muted">套用「' + ch.name.split('（')[0] + '」後重跑模擬</div><div id="fanApplied">' + fanSVG(ch.sim, { w: 330, h: 140, compact: true }) + '</div>' +
            '<div class="status" style="color:' + COL[riskOf(ch.sim)] + '"><span class="dot" style="background:' + COL[riskOf(ch.sim)] + '"></span>13 週內透支機率 ' + pct0(ch.sim.pAnyNeg) + '</div></div>' +
            '<button class="btn block" data-owner="consent">把資料分享給 RM 做申請前置評估 →</button>';
        }
        h += '</div>';
      }
    } else if (S.owner === 'consent') {
      h += phHead('資料護照（授權）', 'options') + '<div class="ph-body"><div class="ph-card">' +
        '<div class="small muted">分享對象</div><b>' + D.SME.rm + '</b>' +
        '<div class="small muted" style="margin-top:8px">用途</div><b>營運週轉金申請前置評估</b>' +
        '<div class="small muted" style="margin-top:8px">分享範圍</div><ul class="scope">' +
        '<li>✓ <span>現金流摘要（三家銀行合計、每週彙總）</span></li><li>✓ <span>客戶甲相關發票明細（承購所需）</span></li><li>✓ <span>13 週預測與所選方案</span></li><li>✓ <span>薪資：<b>僅總額</b></span></li>' +
        '<li>✗ <span class="no">個別員工薪資與個資</span></li><li>✗ <span class="no">他行逐筆交易明細</span></li></ul>' +
        '<div class="small muted">期限</div><b>72 小時後自動失效，可隨時撤回</b>' +
        '<div class="note">撤回後 RM 立即無法再讀取。若您已正式送件，銀行依授信檔案保存規定保留<b>已用於審核</b>的那份資料（唯讀），撤回會記錄在存取紀錄中。</div></div>' +
        (S.signing ? '<div class="ph-card sign-anim"><div class="spinner"></div><div>以工商憑證簽章中（模擬）…</div><div class="small muted">實作：WebCrypto ' + (E.hasSubtle ? 'Ed25519 / ECDSA' : 'HMAC 後備') + ' 簽章</div></div>'
          : '<button class="btn block" id="signBtn">以工商憑證簽章同意（模擬）</button><div class="small muted" style="text-align:center;margin-top:6px">實務上用工商憑證或企業網銀 FIDO；此處以瀏覽器 WebCrypto 真的簽一份 token</div>') + '</div>';
    } else if (S.owner === 'shared') {
      if (!S.revoked) {
        h += phHead('已分享給 RM', 'options') + '<div class="ph-body"><div class="ph-card" style="text-align:center"><div class="small muted">授權剩餘時間</div><div class="countdown cd">--:--:--</div><div class="small muted">對象：' + D.SME.rm + '</div></div>' +
          '<div class="ph-card"><div class="small muted">簽章 token（' + (S.rm && S.rm.alg ? S.rm.alg : '') + '）</div><div class="token">' + esc(S.token || '') + '</div></div>' +
          '<div class="ph-card"><div class="small muted">誰看過我的資料</div>' + auditHTML(true) + '</div>' +
          '<button class="btn danger block" id="revokeBtn">撤回授權</button></div>';
      } else {
        h += phHead('授權已撤回', 'home') + '<div class="ph-body"><div class="ph-card" style="text-align:center"><div><svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#0e7490" stroke-width="1.8" stroke-linecap="round"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg></div><b>RM 已無法讀取您的資料</b><div class="small muted" style="margin-top:6px">已用於本次評估的摘要依規定留存（唯讀）；撤回已寫入存取紀錄。</div></div>' +
          '<div class="ph-card"><div class="small muted">存取紀錄</div>' + auditHTML(true) + '</div><button class="btn ghost block" data-owner="consent">重新授權</button></div>';
      }
    }
    if (S.notif && S.released && S.owner === 'home') {
      h += '<div class="notif" id="notif"><div class="app"><span class="dot" style="background:#0e7490"></span>週轉雷達 · 示範銀行 App · 剛剛</div>' +
        '<div class="t">' + md(FIRST.day) + ' 發薪日有 ' + pct0(FIRST.pNeg) + ' 機率資金不足</div>' +
        '<div class="b">您的主要客戶「上市客戶甲」公告 10 月營收，近 3 個月明顯低於常態。請開啟 App 查看預測與解法。</div>' +
        '<div class="safe">本通知不含連結，也不會要求您提供密碼、驗證碼或轉帳。</div></div>';
    }
    $('phone').innerHTML = h;
    bindPhone();
    if (S.owner === 'forecast' && S.anim) { S.anim = false; animateFan('fanOwner', SIM.before, SIM.after, { w: 340, h: 230, excel: true, mark: FIRST.day }, 1800); }
  }
  function auditHTML(ownerView) {
    var list = E.AUDIT.slice().reverse();
    if (!list.length) return '<div class="small muted">尚無紀錄</div>';
    return '<div class="audit">' + list.map(function (e) {
      return '<div>' + hms(e.ts) + ' · ' + ({ agent: 'Agent', owner: '老闆', rm: 'RM', system: '系統' }[e.actor] || e.actor) + ' · ' + esc(e.action) + (ownerView ? '' : ' · <span class="muted">' + (e.hash ? e.hash.slice(0, 10) : '…') + '</span>') + '</div>';
    }).join('') + '</div>';
  }
  function bindPhone() {
    var root = $('phone');
    root.querySelectorAll('[data-owner]').forEach(function (b) { b.onclick = function () { gotoOwner(b.getAttribute('data-owner')); }; });
    root.querySelectorAll('[data-choose]').forEach(function (b) { b.onclick = function () { choose(b.getAttribute('data-choose')); }; });
    root.querySelectorAll('[data-llm]').forEach(function (b) { b.onclick = function () { openLLM(b.getAttribute('data-llm')); }; });
    var n = $('notif'); if (n) n.onclick = function () { set({ notif: false, owner: 'forecast', anim: true }); };
    var w = $('whyBtn'); if (w) w.onclick = function () { ensureRank().then(function () { set({ why: !S.why }); }); };
    var sb = $('signBtn'); if (sb) sb.onclick = function () { doSign(false); };
    var rb = $('revokeBtn'); if (rb) rb.onclick = doRevoke;
  }
  function gotoOwner(scr) {
    if (scr === 'options') { set({ owner: 'options' }); ensureRank().then(function () { render(); }); return; }
    set({ owner: scr, notif: false });
  }
  function choose(id) {
    E.audit('owner', '選擇方案：' + RANK.ranked.filter(function (o) { return o.id === id; })[0].name);
    set({ chosen: id });
  }
  function doSign(fast) {
    set({ signing: true, owner: 'consent' });
    var now = Math.floor(Date.now() / 1000);
    var payload = { iss: D.SME.id + ' 負責人（虛構）', sub: D.SME.id, aud: 'demo-bank:rm:DEMO-RM-07', purpose: '營運週轉金申請前置評估',
      scope: ['cashflow.summary', 'receivables.anchor_detail', 'forecast.13w', 'payroll.total'], excluded: ['payroll.per_employee', 'other_bank.transactions'],
      option: S.chosen || 'factor', iat: now, exp: now + 72 * 3600, jti: 'pp-' + Math.random().toString(36).slice(2, 10),
      retention: 'revocation stops future reads; data already relied on for a lodged application is retained read-only per credit-file rules' };
    return wait(fast ? 300 : 1100).then(function () { return E.signPassport(payload); }).then(function (tok) {
      E.audit('owner', '簽署資料護照 ' + payload.jti + '（4 項範圍，72 小時）');
      E.audit('rm', '讀取前置包（僅授權範圍）');
      S.token = tok; S.payload = payload; S.revoked = false; S.signing = false; S.owner = 'shared';
      return E.verifyPassport(tok);
    }).then(function (r) { set({ rm: r }); checkAudit(); });
  }
  function doRevoke() {
    if (!S.payload) return;
    E.revokePassport(S.payload.jti);
    E.audit('owner', '撤回資料護照 ' + S.payload.jti);
    E.audit('system', '保存已用於前置評估之摘要（唯讀，依授信檔案保存規定）');
    set({ revoked: true });
    checkAudit();
  }
  function checkAudit() { setTimeout(function () { E.verifyAudit().then(function (ok) { S.auditOk = ok; var el = $('auditOk'); if (el) el.innerHTML = ok ? '✓ 雜湊鏈驗證通過' : '✗ 鏈結斷裂'; }); }, 200); }

  // ======================= 畫面：RM 主控台 =======================
  function renderRM() {
    var st = S.rm, h = '<div class="rm-top"><span class="who">RM 主控台</span><span class="small muted">' + D.SME.rm + '</span><div class="chips">';
    if (st && st.ok) h += '<span class="tag ok">簽章驗證 ✓ ' + st.alg + '</span><span class="tag brand">範圍 ' + st.payload.scope.length + ' 項</span><span class="tag warn">剩餘 <b class="cd">--:--:--</b></span>';
    else if (st && st.reason === 'revoked') h += '<span class="tag bad">授權已撤回</span>';
    else h += '<span class="tag">無有效授權</span>';
    h += '</div></div><div class="rm-body">';
    if (!st) {
      h += '<div class="rm-empty"><div class="ic"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="1.6" stroke-linecap="round"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="11" r="2.2"/><path d="M5.8 16c.6-1.6 1.8-2.4 3.2-2.4s2.6.8 3.2 2.4M14 10h4M14 13h3"/></svg></div><b>目前沒有這位客戶的授權資料</b><div class="small" style="max-width:380px;margin-top:6px">客戶在 App 簽署資料護照後，這裡只會出現授權範圍內的資料；每 1 秒重新驗證簽章、期限與撤回清單。</div>' +
        (S.released ? '<div class="note" style="margin-top:18px;text-align:left">RM 待辦：DEMO-大里精密 對上市客戶甲曝險偏高（' + md(FIRST.day) + ' 不足機率 ' + pct0(FIRST.pNeg) + '）。已推播老闆 App，等待客戶決定是否分享。</div>' : '') + '</div>';
    } else if (st.ok || st.reason === 'revoked') {
      h += st.ok ? prepackHTML() : '<div style="height:700px"></div>';
      if (st.reason === 'revoked') {
        h += '<div class="revoked"><div class="revoked-card"><div><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#dc2626" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M6 6l12 12"/></svg></div><h3>授權已由客戶撤回</h3><div>無法再讀取新資料或更新預測 · 倒數已停止</div>' +
          '<div class="note" style="text-align:left">撤回時間 ' + hms(st.revokedAt) + '。已用於本次前置評估的摘要依授信檔案保存規定<b>留存（唯讀）</b>；撤回動作已寫入存取紀錄（<span id="auditOk">' + (S.auditOk ? '✓ 雜湊鏈驗證通過' : '驗證中…') + '</span>）。</div></div></div>';
      }
    } else {
      h += '<div class="rm-empty"><b>授權已失效（' + esc(st.reason) + '）</b></div>';
    }
    h += '</div>';
    $('rm').innerHTML = h;
    var root = $('rm');
    root.querySelectorAll('[data-cite]').forEach(function (b) { b.onclick = function () { set({ cite: S.cite === b.getAttribute('data-cite') ? null : b.getAttribute('data-cite') }); }; });
    root.querySelectorAll('[data-q]').forEach(function (b) { b.onclick = function () { var q = b.getAttribute('data-q'); if (S.q !== q) E.audit('rm', '提問：' + b.textContent); set({ q: S.q === q ? null : q }); }; });
    root.querySelectorAll('[data-llm]').forEach(function (b) { b.onclick = function () { openLLM(b.getAttribute('data-llm')); }; });
    tick();
  }
  function prepackHTML() {
    var a = SIG.after.A, best = RANK.ranked.filter(function (o) { return o.id === (S.payload.option || 'factor'); })[0] || RANK.ranked[0];
    function cite(k, label) { return '<button class="cite ' + (S.cite === k ? 'on' : '') + '" data-cite="' + k + '">↳ ' + label + '</button>'; }
    var h = '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><b style="font-size:17px">' + D.SME.name + ' · 營運週轉金 申請前置包</b><span class="tag sim">AI 草擬 · 需 RM 覆核</span><span class="tag">非授信決定</span></div>' +
      '<div class="tiles">' +
      '<div class="tile"><div class="k">最早高風險日</div><div class="v" style="color:#dc2626">' + md(FIRST.day) + ' 發薪 · ' + pct0(FIRST.pNeg) + '</div>' + cite('forecast', '13 週模擬') + '</div>' +
      '<div class="tile"><div class="k">建議準備資金（壞情況也夠）</div><div class="v">' + fmtNT(SIM.after.needP90) + '</div>' + cite('forecast', '13 週模擬') + '</div>' +
      '<div class="tile"><div class="k">客戶甲應收 / 佔全部應收</div><div class="v">' + fmtWan(A_AR_SUM) + ' / ' + pct0(A_AR_SUM / AR_SUM) + '</div>' + cite('arA', '發票 ' + A_AR.length + ' 張') + '</div>' +
      '<div class="tile"><div class="k">外部訊號：客戶甲近 3 月營收</div><div class="v">' + pctS(a.r3) + '<span class="small muted">（常態 ' + pctS(a.mean) + '）</span></div>' + cite('signal', 'TWSE t187ap05_L（示意）') + '</div>' +
      '<div class="tile"><div class="k">客戶選擇方案</div><div class="v" style="font-size:14px">' + best.name + '</div>' + cite(best.id === 'factor' ? 'guard' : 'forecast', best.id === 'factor' ? '重複融資檢查' : '方案模擬') + '</div>' +
      '<div class="tile"><div class="k">月薪資（僅總額）</div><div class="v">' + fmtNT(PAYROLL.amt) + '</div>' + cite('payroll', '薪資總額') + '</div></div>' +
      '<div id="fanRM">' + fanSVG(SIM.after, { w: 680, h: 230, mark: FIRST.day }) + '</div>' + legendHTML(false) +
      (RANK ? llmBox(rmLLM(), 'rm') : '') +
      '<div class="sec-title">常見追問（預先快取，非自由聊天）</div><div class="qa">' +
      [['td', '為什麼不建議動用定存？'], ['lag', '客戶甲延後天數怎麼來的？'], ['ret', '撤回後資料還在嗎？']].map(function (q) { return '<button data-q="' + q[0] + '" class="' + (S.q === q[0] ? 'on' : '') + '">' + q[1] + '</button>'; }).join('') + '</div>' +
      (S.q ? '<div class="answer">' + llmBox(qaLLM(S.q), 'qa-' + S.q) + '<div class="small muted" style="margin-top:4px">' + (S.q === 'td' ? cite('td', '定存 TD-1') + ' ' + cite('forecast', '方案模擬') : S.q === 'lag' ? cite('signal', '營收訊號') : cite('audit', '存取紀錄')) + '</div></div>' : '') +
      '<div class="sec-title">來源資料（點上方 ↳ 會標示）</div>' + sourceTable() +
      '<details><summary>存取紀錄（雜湊鏈）</summary>' + auditHTML(false) + '<div class="small" id="auditOk" style="margin-top:4px">' + (S.auditOk == null ? '驗證中…' : S.auditOk ? '✓ 雜湊鏈驗證通過' : '✗ 鏈結斷裂') + '</div></details>' +
      '<div class="note">未授權、不顯示：個別員工薪資、他行逐筆交易。這份前置包是客戶提供、未經徵信的資料；RM 仍需 401 申報、財報與聯徵資料。</div>';
    return h;
  }
  function sourceTable() {
    var rows = [];
    A_AR.forEach(function (r) {
      var g = GUARD && GUARD.filter(function (x) { return x.no === r.no; })[0];
      rows.push({ k: ['arA'].concat(g ? ['guard'] : []), a: '電子發票 ' + r.no, b: '上市客戶甲 · 開立 ' + r.issue + ' · 到期 ' + r.due, c: fmtNT(r.amt), d: g ? (g.ok ? '✓ 未承購' : '✗ 已於' + g.pledged.pledgedAt + '承購') : '' });
    });
    rows.push({ k: ['forecast'], a: '模擬 run#' + SIM.after.N + '-20261110', b: '輸入：起始餘額 ' + fmtNT(E.startBalance()) + '、' + D.RECEIVABLES.length + ' 張應收、' + D.PAYABLES.length + ' 類支出、β=' + E.MODEL.beta + '（假設）', c: SIM.after.N.toLocaleString() + ' 條路徑', d: '可重現（固定種子）' });
    rows.push({ k: ['signal'], a: 'TWSE t187ap05_L（示意）', b: '上市客戶甲 2026-10 營收；公告日 11/10', c: pctS(SIG.after.A.yoy1) + ' 單月', d: '公開資料' });
    rows.push({ k: ['payroll'], a: '薪資總額', b: '35 人合計，不含個別員工資料', c: fmtNT(PAYROLL.amt), d: '個資最小化' });
    rows.push({ k: ['td'], a: '定存 TD-1', b: '示範銀行 · 2026-04-01 起存 · 年利率 1.72%（示意）', c: fmtNT(D.TIME_DEPOSIT.amount), d: '本行資料' });
    rows.push({ k: ['audit'], a: '存取紀錄', b: '簽署、讀取、提問、撤回皆寫入雜湊鏈', c: E.AUDIT.length + ' 筆', d: '' });
    return '<table class="src-table"><thead><tr><th>來源</th><th>內容</th><th>數值</th><th>檢查</th></tr></thead><tbody>' +
      rows.map(function (r) { return '<tr class="' + (S.cite && r.k.indexOf(S.cite) >= 0 ? 'on' : '') + '"><td>' + r.a + '</td><td class="muted">' + r.b + '</td><td>' + r.c + '</td><td>' + r.d + '</td></tr>'; }).join('') + '</tbody></table>';
  }
  // 每秒：重新驗證護照（簽章、期限、撤回清單）＋更新倒數
  function tick() {
    if (!S.payload) return;
    var rem = Math.max(0, S.payload.exp * 1000 - Date.now()), hh = Math.floor(rem / 3600000), mm = Math.floor(rem % 3600000 / 60000), ss = Math.floor(rem % 60000 / 1000);
    var txt = (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm + ':' + (ss < 10 ? '0' : '') + ss;
    document.querySelectorAll('.cd').forEach(function (el) { el.textContent = txt; });
  }
  setInterval(function () {
    tick();
    if (!S.token) return;
    E.verifyPassport(S.token).then(function (r) {
      var prev = S.rm;
      if (!prev || prev.ok !== r.ok || prev.reason !== r.reason) { S.rm = r; renderRM(); }
    });
  }, 1000);

  // ======================= 畫面：模型與證據 =======================
  var SENS = null;
  function renderEvidence() {
    var a = SIG.after.A;
    if (!SENS) { SENS = []; for (var b = 0; b <= 16; b += 2) { var s = E.simulate({ z: zMap('after'), beta: b, paths: 2500 }); SENS.push({ b: b, p: s.keys.filter(function (k) { return k.day === FIRST.day; })[0].pNeg }); } }
    var minEx = Math.min.apply(null, Array.prototype.slice.call(EXCEL));
    var h = '<div class="h1">模型與證據：哪些是真的、哪些是假設</div><p class="lead">評審最可能問「延後 14 天是你自己寫進去的嗎？」——答案寫在這一頁，不藏。</p>' +
      '<div class="grid g2">' +
      '<div class="card"><h3>① 領先訊號：上市客戶甲 月營收 <span class="tag sim">示意資料</span></h3><p class="sub">單月年增率雜訊大（產品週期、高基期），所以用「近 3 個月滾動年增率」並跟它<b>自己過去 24 個月</b>比較。</p>' +
      revChart(a) +
      '<div class="sig-tiles"><div>10 月單月<b>' + pctS(a.yoy1) + '</b></div><div>近 3 月滾動<b>' + pctS(a.r3) + '</b></div><div>常態（平均 ± 標準差）<b>' + pctS(a.mean) + ' ± ' + (a.sd * 100).toFixed(1) + '%</b></div></div>' +
      '<div class="note">偏離程度 z = (' + pctS(a.r3) + ' − ' + pctS(a.mean) + ') ÷ ' + (a.sd * 100).toFixed(1) + '% = <b>' + a.z.toFixed(2) + '</b>。9 月時 z = ' + SIG.before.A.z.toFixed(2) + '（正常）。明天以 TWSE OpenAPI＋FinMind 真實序列取代。</div></div>' +
      '<div class="card"><h3>② 付款延遲模型 <span class="tag warn">β 是假設，不是發現</span></h3><p class="sub">每張發票的入帳日 = 到期日 + 該客戶歷史延遲（抽樣 18 筆）+ 訊號平移</p>' +
      '<div class="formula">平移天數 = β × max(0, −z − ' + E.MODEL.theta + ')\n       = ' + E.MODEL.beta + ' × (' + (-a.z).toFixed(2) + ' − ' + E.MODEL.theta + ') ≈ ' + Math.round(SIM.after.shift.A) + ' 天</div>' +
      '<div class="note" style="background:#fff7ed"><b>誠實聲明：</b>這家 SME 的 18 筆歷史付款中，客戶甲平均延後 ' + HIST_A_MEAN.toFixed(1) + ' 天，且期間營收從未出現這種偏離 → β <b>無法</b>從 SME 自己的資料估出來。若用合成資料去「學」β，就是循環論證。所以 β 先當假設，並把敏感度攤開給你看。</div>' +
      '<div class="slider"><span class="small">β</span><input type="range" min="0" max="16" step="1" value="' + E.MODEL.beta + '" id="betaR"><b id="betaV" class="num">' + E.MODEL.beta + ' 天/σ</b></div>' +
      '<div id="betaOut" class="small"></div>' + sensChart() + '<div class="small muted">此滑桿只影響本頁（每次重跑 5,000 條路徑；曲線用 2,500 條）。</div></div>' +
      '<div class="card"><h3>③ 明天補上的「非循環」證據</h3><p class="sub">用真實上市公司資料校準 β，而不是用我們自己產生的資料</p><ol class="plan">' +
      '<li>FinMind / TWSE：抓 30–50 家上市電子與非電子買方 36 個月月營收</li>' +
      '<li>MOPS 季報：算買方應付帳款週轉天數 DPO = 應付帳款 ÷ 營業成本 × 91</li>' +
      '<li>迴歸：下一季 ΔDPO ~ 本季營收偏離 z，報告係數、信賴區間、R²、n</li>' +
      '<li>以係數取代 β；投影片放這一張真實圖：「營收偏離 1σ → 買方 DPO 平均 +X 天（n 家）」</li>' +
      '<li>加入非電子買方（汽車零組件、零售），避免只對單一產業調參</li></ol>' +
      '<div class="note">若明天來不及：台上直接說「延遲是合成的、領先訊號是真實公開資料；有了銀行端收付資料，係數是估出來的，不是假設的」。</div></div>' +
      '<div class="card"><h3>④ 提前多久發現（合成資料上計算）</h3><p class="sub">同一份資料、三種做法</p>' +
      '<table class="src-table"><thead><tr><th>做法</th><th>看到 ' + md(FIRST.day) + ' 缺口的時間</th></tr></thead><tbody>' +
      '<tr><td>Excel 試算（到期日＋平均延遲）</td><td>' + (minEx > 0 ? '看不到（試算最低仍有 ' + fmtWan(minEx) + '）' : '看得到') + '</td></tr>' +
      '<tr><td>「餘額跌破安全水位」提醒</td><td>' + md(NAIVE) + (FIRST.day - NAIVE > 0 ? '（提前 ' + (FIRST.day - NAIVE) + ' 天）' : '（發薪當天才發現）') + '</td></tr>' +
      '<tr><td><b>週轉雷達</b>（營收公告日）</td><td><b>11/10（提前 ' + FIRST.day + ' 天）</b></td></tr></tbody></table>' +
      '<div class="note">這是合成資料上的展示數字；正式版以保留期回測報告「預測帶覆蓋率」與「提前天數」，放在 README，不放在 1 分鐘 pitch。</div></div>' +
      '<div class="card"><h3>⑤ 治理對照（金管會《金融業運用 AI 之核心原則與相關推動政策》精神）</h3><ul class="ctrl-list">' +
      '<li><b>人類把關：</b>授信決定只由 RM／授信人員做；AI 只整理前置包</li>' +
      '<li><b>可解釋：</b>前置包每個數字都可點回來源列；LLM 輸出經數字驗證器</li>' +
      '<li><b>模型風險：</b>β 標示為假設、附敏感度；正式版回測預測帶覆蓋率</li>' +
      '<li><b>隱私最小化：</b>護照限定範圍、72 小時、可撤回；薪資只給總額</li>' +
      '<li><b>委外/雲端邊界：</b>LLM 只看到彙總 facts，不含個資；決定性計算在本地</li>' +
      '<li><b>利益衝突：</b>方案排序規則不讀取「商品屬於哪家機構」，非銀行方案一起排</li></ul></div>' +
      '<div class="card"><h3>⑥ 已有前案（誠實列出）</h3><p class="sub">差異化不在「13 週現金預測」本身</p><ul class="ctrl-list">' +
      '<li>13 週預測與發票融資媒合：Agicap、Tesorio、Float、Fathom 等已有</li>' +
      '<li>買方付款延遲預測：HighRadius、Billtrust、Previse</li>' +
      '<li>同意式資料分享給放款方：UK Open Banking、Codat、Plaid 等</li>' +
      '<li><b>我們的差異：</b>把台灣特有、強制每月公告的上市公司營收，當成供應商收款的領先訊號；並以銀行 RM「組合曝險」視角先落地</li></ul></div>' +
      '</div>';
    $('view-evidence').innerHTML = h;
    var r = $('betaR');
    function upd() {
      var b = +r.value; $('betaV').textContent = b + ' 天/σ';
      var s = E.simulate({ z: zMap('after'), beta: b }), k = s.keys.filter(function (x) { return x.day === FIRST.day; })[0];
      $('betaOut').innerHTML = 'β = ' + b + ' → 客戶甲平均延後 <b>' + Math.round(s.shift.A) + ' 天</b> → ' + md(FIRST.day) + ' 不足機率 <b>' + pct0(k.pNeg) + '</b>，建議準備 <b>' + fmtNT(s.needP90) + '</b>';
    }
    var pend = false; r.oninput = function () { if (pend) return; pend = true; requestAnimationFrame(function () { pend = false; upd(); }); }; upd();
  }
  function revChart(a) {
    var w = 560, h = 200, pL = 40, pR = 8, pT = 10, pB = 24, s = a.series.slice(14), n = s.length, y0 = -0.25, y1 = 0.25;
    var X = function (i) { return pL + (w - pL - pR) * (i + 0.5) / n; }, Y = function (v) { return pT + (h - pT - pB) * (1 - (v - y0) / (y1 - y0)); };
    var g = '<svg viewBox="0 0 ' + w + ' ' + h + '" width="100%">';
    g += '<rect x="' + pL + '" y="' + Y(a.mean + a.sd) + '" width="' + (w - pL - pR) + '" height="' + (Y(a.mean - a.sd) - Y(a.mean + a.sd)) + '" fill="#0e7490" opacity=".08"/>';
    [-0.2, -0.1, 0, 0.1, 0.2].forEach(function (v) { g += '<line x1="' + pL + '" x2="' + (w - pR) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="' + (v === 0 ? '#94a3b8' : '#eef2f6') + '"/><text x="' + (pL - 5) + '" y="' + (Y(v) + 4) + '" font-size="10" fill="#64748b" text-anchor="end">' + Math.round(v * 100) + '%</text>'; });
    var bw = (w - pL - pR) / n * 0.6;
    s.forEach(function (p, i) { var v = Math.max(y0, p.yoy1); g += '<rect x="' + (X(i) - bw / 2) + '" y="' + Math.min(Y(v), Y(0)) + '" width="' + bw + '" height="' + Math.abs(Y(v) - Y(0)) + '" fill="' + (i === n - 1 ? '#dc2626' : '#cbd5e1') + '"/>'; if (i % 3 === 2) g += '<text x="' + X(i) + '" y="' + (h - 8) + '" font-size="9.5" fill="#64748b" text-anchor="middle">' + p.m.slice(2).replace('-', '/') + '</text>'; });
    var l = ''; s.forEach(function (p, i) { l += (i ? 'L' : 'M') + X(i) + ' ' + Y(p.r3); }); g += '<path d="' + l + '" fill="none" stroke="#0e7490" stroke-width="2.2"/>';
    g += '<circle cx="' + X(n - 1) + '" cy="' + Y(s[n - 1].r3) + '" r="4.5" fill="#fff" stroke="#dc2626" stroke-width="2.5"/>';
    return g + '</svg><div class="small muted" style="display:flex;gap:12px;flex-wrap:wrap"><span>▮ 單月年增率</span><span style="color:#0e7490">━ 近 3 月滾動年增率</span><span>▒ 常態範圍（±1 標準差）</span></div>';
  }
  function sensChart() {
    var w = 520, h = 150, pL = 36, pR = 10, pT = 10, pB = 22;
    var X = function (b) { return pL + (w - pL - pR) * b / 16; }, Y = function (p) { return pT + (h - pT - pB) * (1 - p); };
    var g = '<svg viewBox="0 0 ' + w + ' ' + h + '" width="100%">';
    [0, .5, 1].forEach(function (p) { g += '<line x1="' + pL + '" x2="' + (w - pR) + '" y1="' + Y(p) + '" y2="' + Y(p) + '" stroke="#eef2f6"/><text x="' + (pL - 4) + '" y="' + (Y(p) + 4) + '" font-size="10" fill="#64748b" text-anchor="end">' + p * 100 + '%</text>'; });
    var l = ''; SENS.forEach(function (s, i) { l += (i ? 'L' : 'M') + X(s.b) + ' ' + Y(s.p); g += '<text x="' + X(s.b) + '" y="' + (h - 6) + '" font-size="10" fill="#64748b" text-anchor="middle">' + s.b + '</text>'; });
    g += '<path d="' + l + '" fill="none" stroke="#0e7490" stroke-width="2"/>';
    SENS.forEach(function (s) { g += '<circle cx="' + X(s.b) + '" cy="' + Y(s.p) + '" r="3" fill="#0e7490"/>'; });
    g += '<line x1="' + X(E.MODEL.beta) + '" x2="' + X(E.MODEL.beta) + '" y1="' + pT + '" y2="' + (h - pB) + '" stroke="#f59e0b" stroke-dasharray="4 3"/>';
    return g + '</svg><div class="small muted">敏感度：β（橫軸）→ ' + md(FIRST.day) + ' 不足機率（縱軸）。β = 0 時代表「完全不理會訊號」。</div>';
  }

  // ======================= render =======================
  var evidenceBuilt = false;
  function render() {
    document.querySelectorAll('#tabs button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-view') === S.view); });
    ['map', 'split', 'evidence'].forEach(function (v) { $('view-' + v).classList.toggle('on', S.view === v); });
    $('clock').textContent = '模擬時間 ' + (S.released ? '2026-11-10 08:01' : '2026-11-10 07:59');
    if (S.view === 'map') renderMap();
    if (S.view === 'split') { renderPhone(); renderRM(); }
    if (S.view === 'evidence' && !evidenceBuilt) { renderEvidence(); evidenceBuilt = true; }
  }
  document.querySelectorAll('#tabs button').forEach(function (b) { b.onclick = function () { set({ view: b.getAttribute('data-view') }); }; });

  // ======================= Demo 模式 =======================
  var STEPS = [
    { t: '痛點：發薪前 3 天才發現缺錢', say: 'CNC 零件廠王老闆的最大客戶悄悄晚付款，他到發薪前幾天才發現，只好跟家人或民間借錢。銀行更晚才知道。', dur: 11000,
      go: function () { resetAll(); set({ view: 'map' }); showStory('intro'); } },
    { t: '11/10 08:00 營收公告日，agent 自己醒來', say: '上市公司每月 10 日前公告營收。排程 agent 讀取公告，比對轄下 50 家 SME 的買方，不需要任何人按按鈕。', dur: 12000,
      go: function () { hideStory(); resetAll(); E.audit('agent', '排程觸發：讀取 2026-10 月營收公告（示意）'); set({ view: 'map', released: true, jobAnim: true, notif: true }); } },
    { t: 'RM 一進辦公室就看到風險地圖', say: '上市客戶甲訊號轉紅。這張圖只用銀行自己的資料加公開營收，不需要跨行 API —— 最先能試辦的就是這一頁。', dur: 11000,
      go: function () { hideStory(); baseReleased(); set({ view: 'map', mapHL: true }); var r = $('rowMe'); if (r) r.scrollIntoView({ block: 'center', behavior: 'smooth' }); } },
    { t: '同一時間：老闆手機收到推播', say: '推播不含連結、不要求密碼或轉帳 —— 刻意避開詐騙簡訊的樣子。', dur: 9000,
      go: function () { baseReleased(); set({ view: 'split', owner: 'home', notif: true }); } },
    { t: '綠色的 13 週現金帶，在 1/5 轉紅', say: '', dur: 13000,
      go: function () { baseReleased(); set({ view: 'split', owner: 'forecast', notif: false, anim: true }); } },
    { t: '為什麼？每個數字都有出處', say: 'LLM 只負責講人話。第一版草稿寫了「過去 18 個月、延後 15 天」——這兩個數字不在 facts 裡，被驗證器退回。延後天數明確標成「模型假設」。', dur: 13000,
      go: function () { baseReleased(); return ensureRank().then(function () { set({ view: 'split', owner: 'forecast', why: true }); setTimeout(function () { scrollPhone('.sig-tiles', 60); }, 300); }); } },
    { t: '解法用同一把 NT$ 尺排序', say: '', dur: 13000,
      go: function () { baseReleased(); return ensureRank().then(function () { set({ view: 'split', owner: 'options', why: false }); $('phone').scrollTop = 0; }); } },
    { t: '重複融資檢查：DEMO-1025 已在他行承購', say: '承購前先用發票指紋比對承購登錄，攔下重複融資 —— 這是應收帳款融資最常見的詐欺。選定後重跑模擬，現金帶回到綠色。', dur: 13000,
      go: function () { baseReleased(); return ensureRank().then(function () { set({ view: 'split', owner: 'options', chosen: RANK.ranked[0].id }); setTimeout(function () { scrollPhone('.opt.sel .guard', 120); }, 300); DEMO.sub = setTimeout(function () { scrollPhone('#fanApplied', 60); }, 6500); }); } },
    { t: '一次簽章：資料護照', say: '老闆決定分享給 RM：限定範圍、72 小時、可撤回；薪資只給總額。實務用工商憑證，這裡用 WebCrypto 真的簽一份 token。', dur: 10000,
      go: function () { baseReleased(); return ensureRank().then(function () { set({ view: 'split', owner: 'consent', chosen: RANK.ranked[0].id }); $('phone').scrollTop = 0; }); } },
    { t: 'RM 主控台自動填好前置包', say: 'RM 端每秒驗證簽章、期限與撤回清單。前置包每個數字都能點回來源。', dur: 10000,
      go: function () { baseReleased(); return ensureRank().then(function () { S.chosen = RANK.ranked[0].id; return ensurePassport(); }).then(function () { set({ view: 'split', owner: 'shared', cite: null, q: null }); }); } },
    { t: '點一個數字 → 亮出來源發票', say: '「客戶甲應收 / 佔全部應收」一點，下面的 9 張電子發票就亮起來，包含被排除的那張。', dur: 10000,
      go: function () { baseReleased(); return ensureRank().then(ensurePassport).then(function () { set({ view: 'split', owner: 'shared', cite: 'arA', q: null }); var t = document.querySelector('.src-table tr.on'); if (t) t.scrollIntoView({ block: 'center', behavior: 'smooth' }); }); } },
    { t: 'RM 追問：為什麼不建議動用定存？', say: '預先快取的追問，不是自由聊天。答案裡的每個數字同樣經過驗證器。', dur: 11000,
      go: function () { baseReleased(); return ensureRank().then(ensurePassport).then(function () { set({ view: 'split', owner: 'shared', cite: 'td', q: 'td' }); var a = document.querySelector('#rm .answer'); if (a) a.scrollIntoView({ block: 'center', behavior: 'smooth' }); }); } },
    { t: '老闆撤回授權 → RM 畫面即時封鎖', say: '撤回後 RM 立刻讀不到；但已用於審核的資料依授信檔案保存規定唯讀留存，撤回本身寫入雜湊鏈存取紀錄。', dur: 13000,
      go: function () { baseReleased(); return ensureRank().then(ensurePassport).then(function () { set({ view: 'split', owner: 'shared', cite: null, q: null }); $('rm').scrollIntoView({ block: 'start', behavior: 'smooth' }); return wait(1800); }).then(function () { if (!S.revoked) doRevoke(); }); } },
    { t: '一句話', say: '您客戶的月營收公告，就是您的現金流預警。', dur: 14000,
      go: function () { showStory('outro'); } }
  ];
  STEPS[4].say = '營收公告一進來，同一批發票重新模擬 5,000 次：' + md(FIRST.day) + ' 發薪日有 ' + pct0(FIRST.pNeg) + ' 機率不夠發薪。Excel 試算（虛線）完全看不到 —— 我們提前 ' + FIRST.day + ' 天。';
  var DEMO = { on: false, i: 0, playing: true, timer: null };
  function resetAll() {
    S.released = false; S.notif = false; S.owner = 'home'; S.why = false; S.chosen = null; S.q = null; S.cite = null; S.mapHL = false; S.anim = false;
    if (S.payload && !S.revoked) E.revokePassport(S.payload.jti);
    S.token = null; S.payload = null; S.rm = null; S.revoked = false; S.signing = false;
    E.resetAudit();
  }
  function baseReleased() {
    if (!S.released) { E.audit('agent', '排程觸發：讀取 2026-10 月營收公告（示意）'); }
    S.released = true; S.mapHL = false; S.notif = false; S.why = false; S.anim = false;
  }
  function ensurePassport() {
    if (S.token && !S.revoked && S.rm && S.rm.ok) return Promise.resolve();
    S.revoked = false; S.rm = null;
    return doSign(true);
  }
  function showStory(which) {
    var o = $('overlay'), h;
    if (which === 'intro') {
      h = '<div class="story"><div class="small muted">2027 年 1 月 2 日 晚上 11:48（情境示意，對照組：沒有週轉雷達）</div><h2>「爸，1/5 的薪水我差 80 萬…」</h2>' +
        '<div class="chat"><div class="bubble me">爸，最大那家客戶這次晚付了，1/5 要發薪水，我還差 80 萬<span class="t">23:48</span></div><div class="bubble">怎麼現在才說？明天我去領定存…<span class="t">23:51</span></div><div class="bubble me">不然只能找民間的了<span class="t">23:52</span></div></div>' +
        '<p class="lead" style="margin:0">中小企業通常在發薪前幾天才發現缺錢；銀行看到風險的時間更晚。<br><b>如果在 11/10 —— 客戶公告營收的那一天 —— 就知道呢？</b></p>' +
        '<div style="margin-top:16px;display:flex;gap:8px"><button class="btn" id="storyNext">開始 ▶</button></div></div>';
    } else {
      var best = RANK ? RANK.ranked[0] : null;
      h = '<div class="story"><div class="small muted">週轉雷達 Supplier Radar · 示範銀行 Demo Bank</div><div class="big-quote">「您客戶的月營收公告，<br>就是您的現金流預警。」</div>' +
        '<ul class="ctrl-list"><li>提前 <b>' + FIRST.day + ' 天</b>看到 ' + md(FIRST.day) + ' 發薪缺口（合成資料上；Excel 試算看不到）</li>' +
        (best ? '<li>最低成本且足夠的解法 <b>' + fmtNT(best.cost) + '</b> vs 民間借貸 <b>' + fmtNT(RANK.informal.cost) + '</b>（示意利率）</li>' : '') +
        '<li>RM 收到每個數字都可追溯的前置包；客戶隨時可撤回</li>' +
        '<li>銀行端風險地圖只用本行資料＋公開營收 → 可最先試辦</li></ul>' +
        '<div class="note">誠實註記：SME 與發票為合成資料；營收序列為示意；付款延後係數 β 為假設，明天以上市公司 DPO 真實資料校準。</div>' +
        '<div style="margin-top:16px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn" id="storyFree">自由探索</button><button class="btn ghost" id="storyEv">看「模型與證據」</button><button class="btn ghost" id="storyAgain">重播 Demo</button></div></div>';
    }
    o.innerHTML = h; o.hidden = false;
    var n = $('storyNext'); if (n) n.onclick = function () { demoGo(DEMO.i + 1); };
    var f = $('storyFree'); if (f) f.onclick = function () { exitDemo(); };
    var e = $('storyEv'); if (e) e.onclick = function () { exitDemo(); set({ view: 'evidence' }); };
    var a = $('storyAgain'); if (a) a.onclick = function () { demoGo(0); };
  }
  function hideStory() { $('overlay').hidden = true; }
  function demoGo(i) {
    if (i < 0) i = 0;
    if (i >= STEPS.length) { pauseDemo(); return; }
    clearTimeout(DEMO.timer); clearTimeout(DEMO.sub); DEMO.i = i;
    var st = STEPS[i];
    if (i !== 0 && i !== STEPS.length - 1) hideStory();
    $('demoStep').textContent = (i + 1) + ' / ' + STEPS.length;
    $('demoTitle').textContent = st.t; $('demoSay').textContent = st.say;
    $('demoProg').style.width = ((i + 1) / STEPS.length * 100) + '%';
    window.scrollTo({ top: 0, behavior: 'smooth' });
    Promise.resolve(st.go()).then(function () {
      if (DEMO.playing && DEMO.on && DEMO.i === i) DEMO.timer = setTimeout(function () { if (DEMO.i === i) demoGo(i + 1); }, st.dur);
    });
  }
  function startDemo() { DEMO.on = true; DEMO.playing = true; $('demobar').hidden = false; $('demoPlay').textContent = '⏸'; demoGo(0); }
  function pauseDemo() { DEMO.playing = false; clearTimeout(DEMO.timer); $('demoPlay').textContent = '▶'; }
  function exitDemo() { DEMO.on = false; pauseDemo(); $('demobar').hidden = true; hideStory(); render(); }
  $('demoBtn').onclick = startDemo;
  $('demoNext').onclick = function () { clearTimeout(DEMO.timer); demoGo(DEMO.i + 1); };
  $('demoPrev').onclick = function () { clearTimeout(DEMO.timer); demoGo(DEMO.i - 1); };
  $('demoPlay').onclick = function () {
    if (DEMO.playing) pauseDemo();
    else { DEMO.playing = true; $('demoPlay').textContent = '⏸'; DEMO.timer = setTimeout(function () { demoGo(DEMO.i + 1); }, 1500); }
  };
  $('demoExit').onclick = exitDemo;
  document.addEventListener('keydown', function (e) {
    if (!DEMO.on) return;
    if (e.key === 'ArrowRight') $('demoNext').click();
    if (e.key === 'ArrowLeft') $('demoPrev').click();
    if (e.key === ' ') { e.preventDefault(); $('demoPlay').click(); }
    if (e.key === 'Escape') exitDemo();
  });

  // 背景先算好方案排序（不阻塞首屏）
  render();
  setTimeout(function () { ensureRank(); }, 300);
  window.__radar = { S: S, SIM: SIM, SIG: SIG, ensureRank: ensureRank, demoGo: demoGo };
})();
