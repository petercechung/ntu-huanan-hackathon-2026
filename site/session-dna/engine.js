/* 不是你本人 · Session DNA 引擎（純前端、可在 Node 測試）
 * 全部為確定性統計與規則，沒有任何網路請求。
 *  - 每位客戶 90 天行為基線（登入時段直方圖、收款人重用、金額、操作節奏…）
 *  - 每個事件計算 log-likelihood ratio（盜用模型 vs 本人基線）
 *  - CUSUM 累積證據；門檻由 Wald SPRT 邊界 ln((1-β)/α) 推得
 *  - 三條管控線：今日管控（限額+新收款人規則+本機推播確認）、單一硬規則、Session DNA
 *  - 評估：合成 benign / 攻擊變體，計算誤擾率、首次介入筆數、發起金額
 *  - 跨受害者 campaign：收款人二部圖 union-find 連通元件
 */
(function (root) {
  'use strict';
  var SD = {};

  /* ---------- 亂數 ---------- */
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function gauss(r) { var u = 1 - r(), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  function pickW(r, w) { var s = 0, i; for (i = 0; i < w.length; i++) s += w[i]; var x = r() * s; for (i = 0; i < w.length; i++) { x -= w[i]; if (x <= 0) return i; } return w.length - 1; }
  function poisson(r, lam) { var L = Math.exp(-lam), k = 0, p = 1; do { k++; p *= r(); } while (p > L); return k - 1; }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
  function lnN(x, mu, sd) { var z = (x - mu) / sd; return -Math.log(sd) - 0.9189385 - 0.5 * z * z; }
  function median(a) { if (!a.length) return NaN; var b = a.slice().sort(function (x, y) { return x - y; }); var m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; }
  SD.rng = rng; SD.median = median;
  SD.ts = function (day, h, m, s) { return ((day * 24 + h) * 60 + m) * 60 + (s || 0); };
  SD.hourOf = function (t) { return Math.floor((t % 86400) / 3600); };
  SD.fmtTime = function (t) { var s = t % 86400; var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m; };

  /* ---------- 盜用（ATO）模型：依公開報導型態設定的先驗，可調 ---------- */
  var ATO = {
    hourW: [8, 10, 12, 10, 7, 4, 2, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 3, 5],
    secP: 0.5,            // 盜用 session 中出現安全設定降級
    secSecondP: 0.6,      // 已降級後再降一項
    secSecondNormP: 0.3,  // 本人換手機時常一次改多項
    accessP: 0.6,         // 提議訊號：無障礙服務/遠端控制
    addPayeeP: 0.8,       // 盜用 session 新增收款人
    newPayeeP: 0.75,      // 轉給從未出現的收款人
    ewalletP: 0.5,        // 電子支付儲值 / 禮券
    muleP: 0.5,           // 收款端第二類指標（新開戶 + 多方匯入）
    fastGapP: 0.6,        // 連續轉帳間隔 < 3 分鐘
    dwellFastP: 0.6,      // 提議訊號：確認頁停留 < 1 秒
    logAmtMu: Math.log(12000), logAmtSd: 0.35
  };
  (function () { var s = 0; ATO.hourW.forEach(function (w) { s += w; }); ATO.hourP = ATO.hourW.map(function (w) { return w / s; }); })();
  SD.ATO = ATO;

  /* ---------- 參數 ---------- */
  SD.defaultParams = function () {
    var alphaCool = 0.02, alphaHold = 0.001, beta = 0.05;
    return {
      k: 0.5,                 // CUSUM drift（每事件）
      clipLo: -2.5, clipHi: 3.5,
      alphaCool: alphaCool, alphaHold: alphaHold, beta: beta,
      hCool: Math.log((1 - beta) / alphaCool),
      hHold: Math.log((1 - beta) / alphaHold),
      halfLifeDays: 2,        // 跨 session 證據半衰期
      useProposed: true       // 是否使用提議訊號（Android 無障礙 / 操作節奏）
    };
  };

  /* ---------- 合成歷史 ---------- */
  var payeeSeq = 0;
  function genSession(p, r, day, pool, opt) {
    opt = opt || {};
    var hour = opt.hour != null ? opt.hour : pickW(r, p.hourW);
    var t = SD.ts(day, hour, Math.floor(r() * 60), Math.floor(r() * 60));
    var ev = [];
    var access = r() < p.access;
    ev.push({ t: t, type: 'login', access: access });
    t += 20 + Math.floor(r() * 60);
    if (r() < p.secChange) {
      var what = ['biometric_off', 'device_rebind', 'notify_change'][Math.floor(r() * 3)];
      ev.push({ t: t, type: 'sec_change', what: what }); t += 40 + Math.floor(r() * 120);
      if (r() < 0.3) { ev.push({ t: t, type: 'sec_change', what: 'notify_change' }); t += 60; }
    }
    var n = poisson(r, p.txPerSess);
    if (opt.forceTx && n === 0) n = 1;
    for (var i = 0; i < n; i++) {
      var payee, kind = 'person', amt;
      if (r() < p.newPayee || pool.length === 0) {
        payee = 'N' + (++payeeSeq); kind = r() < p.ewallet ? 'ewallet' : 'person';
        ev.push({ t: t, type: 'add_payee', payee: payee, kind: kind }); t += 30 + Math.floor(r() * 90);
        pool.push({ id: payee, kind: kind });
        amt = Math.exp(p.mu + p.sd * gauss(r));
      } else {
        var pp = pool[Math.min(pool.length - 1, Math.floor(Math.pow(r(), 1.6) * pool.length))];
        payee = pp.id; kind = pp.kind; amt = Math.exp(p.mu + p.sd * gauss(r));
      }
      amt = Math.max(100, Math.round(amt / 10) * 10);
      var dwell = r() < p.dwellFast ? 400 + Math.floor(r() * 500) : 1800 + Math.floor(r() * 6000);
      ev.push({ t: t, type: 'transfer', payee: payee, kind: kind, amount: amt, dwellMs: dwell });
      t += r() < p.fastGap ? 40 + Math.floor(r() * 120) : 200 + Math.floor(r() * 1400);
    }
    return { day: day, hour: hour, events: ev };
  }
  SD.genSession = genSession;

  SD.genHistory = function (p, seed, days) {
    var r = rng(seed), pool = [];
    var sessions = [];
    for (var d = 0; d < days; d++) {
      var k = poisson(r, p.sessPerDay);
      for (var j = 0; j < k; j++) sessions.push(genSession(p, r, d, pool));
      if (p.fixed) p.fixed.forEach(function (f) {
        if (f.dom && (d % 30) === f.dom) {
          var h = f.hour != null ? f.hour : pickW(r, p.hourW);
          var t0 = SD.ts(d, h, Math.floor(r() * 50), 0);
          sessions.push({ day: d, hour: h, events: [{ t: t0, type: 'login', access: false }, { t: t0 + 60, type: 'transfer', payee: f.id, kind: f.kind || 'person', amount: f.amount, dwellMs: 3000 }] });
        }
      });
    }
    return { sessions: sessions, pool: pool };
  };

  function rate(c, n, p0, m) { m = m || 40; return (c + m * p0) / (n + m); }

  SD.buildBaseline = function (hist) {
    var hc = new Array(24).fill(0), N = 0, sec = 0, acc = 0, adds = 0, nTx = 0, newTx = 0, ew = 0, gaps = 0, fast = 0, dwellF = 0;
    var logs = [], known = {}, payeeAmts = {};
    hist.sessions.forEach(function (s) {
      N++; hc[s.hour]++;
      var seenNew = {}, last = null, hadSec = false, hadAdd = false;
      s.events.forEach(function (e) {
        if (e.type === 'login' && e.access) acc++;
        if (e.type === 'sec_change') hadSec = true;
        if (e.type === 'add_payee') { hadAdd = true; seenNew[e.payee] = 1; }
        if (e.type === 'transfer') {
          nTx++; if (!known[e.payee]) newTx++;
          known[e.payee] = 1; (payeeAmts[e.payee] = payeeAmts[e.payee] || []).push(e.amount);
          if (e.kind !== 'person') ew++;
          logs.push(Math.log(e.amount));
          if (last != null) { gaps++; if (e.t - last < 180) fast++; }
          if (e.dwellMs < 1000) dwellF++;
          last = e.t;
        }
      });
      if (hadSec) sec++; if (hadAdd) adds++;
    });
    var mu = logs.reduce(function (a, b) { return a + b; }, 0) / Math.max(1, logs.length);
    var sd = Math.sqrt(logs.reduce(function (a, b) { return a + (b - mu) * (b - mu); }, 0) / Math.max(1, logs.length - 1));
    return {
      nSessions: N, nTx: nTx, hourCounts: hc,
      hourP: hc.map(function (c) { return (c + 0.5) / (N + 12); }),
      secRate: rate(sec, N, 0.006), accessRate: rate(acc, N, 0.02), addPayeeRate: rate(adds, N, 0.05),
      newPayeeRate: rate(newTx, nTx, 0.06), ewalletRate: rate(ew, nTx, 0.06),
      fastGapRate: rate(fast, gaps, 0.1), dwellFastRate: rate(dwellF, nTx, 0.04),
      logAmtMu: mu, logAmtSd: Math.max(0.5, sd || 1), known: known, payeeAmts: payeeAmts
    };
  };

  /* ---------- Session DNA：逐事件 LLR + CUSUM ---------- */
  SD.newState = function () { return { S: 0, lastT: null, recent: {}, pathS: [] }; };

  function feat(arr, code, label, llr, P, proposed) {
    llr = clamp(llr, P.clipLo, P.clipHi);
    arr.push({ code: code, label: label, llr: llr, proposed: !!proposed });
    return llr;
  }

  // payees: 情境中的收款人資訊 {id:{kind, mule:true|false|null}}
  SD.scoreSession = function (B, events, st, P, payees) {
    P = P || SD.defaultParams(); payees = payees || {};
    var out = [], sess = { untrusted: false, secAt: null, added: {}, newTransfers: 0, lastTx: null, nSec: 0 };
    var lvlMax = 0;
    events.forEach(function (e, idx) {
      if (e.type === 'login') {
        if (st.lastT != null) { var days = (e.t - st.lastT) / 86400; st.S *= Math.pow(0.5, Math.max(0, days) / P.halfLifeDays); }
        sess = { untrusted: false, secAt: null, added: {}, newTransfers: 0, lastTx: null, nSec: 0 };
        if (P.useProposed && e.access) sess.untrusted = true;
      }
      st.lastT = e.t;
      var f = [], h = SD.hourOf(e.t), pinfo = payees[e.payee] || {};
      if (e.type === 'login') {
        feat(f, 'HOUR', '登入時段 ' + SD.fmtTime(e.t) + '（本人此時段機率 ' + (B.hourP[h] * 100).toFixed(1) + '%）', Math.log(ATO.hourP[h] / B.hourP[h]), P);
        if (P.useProposed && e.access != null) {
          if (e.access) feat(f, 'ACCESS', '無障礙服務／遠端控制中（提議訊號）', Math.log(ATO.accessP / B.accessRate), P, true);
          else feat(f, 'ACCESS_OFF', '未偵測無障礙服務（提議訊號）', Math.log((1 - ATO.accessP) / (1 - B.accessRate)), P, true);
        }
      } else if (e.type === 'sec_change') {
        sess.nSec++;
        var nm = { biometric_off: '關閉指紋／臉部登入', device_rebind: '解除／重新綁定裝置', notify_change: '變更通知管道' }[e.what] || e.what;
        if (sess.nSec === 1) feat(f, 'SEC', '安全設定降級：' + nm, Math.log(ATO.secP / B.secRate), P);
        else feat(f, 'SEC2', '再次降級：' + nm, Math.log(ATO.secSecondP / ATO.secSecondNormP), P);
        sess.untrusted = true; sess.secAt = e.t;
      } else if (e.type === 'add_payee') {
        sess.added[e.payee] = 1;
        var nAdd = Object.keys(sess.added).length;
        if (nAdd === 1) feat(f, 'ADD', '新增收款人／綁定新電支帳戶', Math.log(ATO.addPayeeP / B.addPayeeRate), P);
        else feat(f, 'ADD_N', '同一 session 第 ' + nAdd + ' 個新收款人', Math.log(0.7 / 0.15), P);
      } else if (e.type === 'transfer') {
        var known = !!B.known[e.payee], recent = st.recent[e.payee];
        if (known) {
          feat(f, 'KNOWN', '收款人為常用對象', Math.log((1 - ATO.newPayeeP) / (1 - B.newPayeeRate)), P);
          var hist = B.payeeAmts[e.payee] || [], med = median(hist);
          if (hist.length && Math.abs(e.amount - med) / med < 0.2) feat(f, 'AMT_USUAL', '金額與該收款人歷史一致', Math.log(0.1 / 0.8), P);
          else feat(f, 'AMT', '金額 NT$' + e.amount.toLocaleString(), lnN(Math.log(e.amount), ATO.logAmtMu, ATO.logAmtSd) - lnN(Math.log(e.amount), B.logAmtMu, B.logAmtSd), P);
        } else {
          if (!sess.added[e.payee]) {
            if (recent) feat(f, 'RECENT', '收款人於 ' + Math.round((e.t - recent) / 3600) + ' 小時前才新增', 0.5 * Math.log(ATO.newPayeeP / B.newPayeeRate), P);
            else feat(f, 'NEW', '首次出現的收款人', Math.log(ATO.newPayeeP / B.newPayeeRate), P);
          }
          feat(f, 'AMT', '金額 NT$' + e.amount.toLocaleString() + '（本人中位數約 NT$' + Math.round(Math.exp(B.logAmtMu)).toLocaleString() + '）', lnN(Math.log(e.amount), ATO.logAmtMu, ATO.logAmtSd) - lnN(Math.log(e.amount), B.logAmtMu, B.logAmtSd), P);
        }
        if (e.kind === 'ewallet' || e.kind === 'giftcard') {
          feat(f, 'CASHOUT', (e.kind === 'ewallet' ? '電子支付儲值' : '禮券／電商購買') + (sess.newTransfers > 0 ? '（緊接新收款人轉帳：出金鏈）' : ''), Math.log(ATO.ewalletP / B.ewalletRate) + (sess.newTransfers > 0 ? 0.7 : 0), P);
        }
        if (pinfo.mule === true) feat(f, 'MULE', '收款端第二類指標：開戶 ' + pinfo.ageDays + ' 天、' + pinfo.fanIn + ' 個無關帳戶匯入', Math.log(ATO.muleP / 0.01), P);
        if (sess.lastTx != null) {
          var g = e.t - sess.lastTx;
          if (g < 180) feat(f, 'FAST', '距上一筆僅 ' + g + ' 秒', Math.log(ATO.fastGapP / B.fastGapRate), P);
          else feat(f, 'GAP', '距上一筆 ' + Math.round(g / 60) + ' 分鐘', Math.log((1 - ATO.fastGapP) / (1 - B.fastGapRate)), P);
        }
        if (P.useProposed && e.dwellMs != null && e.dwellMs < 1000) feat(f, 'DWELL', '確認頁僅停留 ' + (e.dwellMs / 1000).toFixed(1) + ' 秒（提議訊號）', Math.log(ATO.dwellFastP / B.dwellFastRate), P, true);
        if (!known) sess.newTransfers++;
        sess.lastTx = e.t;
      }
      var llr = f.reduce(function (a, x) { return a + x.llr; }, 0);
      if (e.type === 'push_reply' || e.type === 'view') llr = 0;
      st.S = Math.max(0, st.S + llr - P.k);
      // 政策：只在動用資金的事件決策
      var action = 'none';
      if (e.type === 'transfer') {
        var lvl = st.S >= P.hHold ? 2 : st.S >= P.hCool ? 1 : 0;
        // 護欄：本 session 已降級安全設定 → 新收款人至少冷卻
        if (lvl < 1 && sess.untrusted && !B.known[e.payee]) { lvl = 1; f.push({ code: 'GUARD', label: '護欄：安全設定降級後轉給新收款人 → 冷卻', llr: 0 }); }
        lvlMax = Math.max(lvlMax, lvl);
        action = lvlMax === 2 ? 'hold' : lvl === 1 ? 'cool' : 'allow';
      }
      out.push({ idx: idx, ev: e, feats: f, llr: llr, S: st.S, action: action, untrusted: sess.untrusted, confirm: action === 'cool' ? (sess.untrusted ? 'callback' : 'inapp') : null });
      if (e.type === 'transfer' && e.kind) { /* noop */ }
      if (e.type === 'add_payee') st.recent[e.payee] = e.t;
    });
    return out;
  };

  /* ---------- 管控線 A：今日管控（2FA + 綁定裝置 + 非約定限額 + 新收款人規則 + 本機推播確認） ---------- */
  SD.TODAY = { perTx: 30000, perDay: 100000, newPayeePerHour: 4, nightAmt: 50000, ewalletPerTx: 50000 };
  SD.runToday = function (B, events) {
    var C = SD.TODAY, out = [], adds = [], cum = 0, held = false, confirmed = {};
    events.forEach(function (e) {
      var r = { ev: e, action: 'none', notes: [] };
      if (held) { r.action = e.type === 'transfer' ? 'blocked' : 'none'; out.push(r); return; }
      if (e.type === 'login') r.notes.push('密碼 + OTP／生物辨識 ✓', '綁定裝置 ✓');
      if (e.type === 'add_payee') {
        if (e.kind !== 'person') { r.notes.push('綁定電支／電商帳戶（不計入新收款人規則）'); out.push(r); return; }
        adds.push(e.t); var n = adds.filter(function (t) { return e.t - t <= 3600; }).length;
        if (n >= C.newPayeePerHour) { r.action = 'hold'; held = true; r.notes.push('1 小時內新增 ' + n + ' 個收款人 ≥ ' + C.newPayeePerHour + ' → 暫停'); }
        else r.notes.push('新收款人 ' + n + '／' + C.newPayeePerHour + '（1 小時）✓');
      }
      if (e.type === 'transfer') {
        var h = SD.hourOf(e.t), isNon = e.kind === 'person' && !B.known[e.payee];
        if (h < 6 && e.amount >= C.nightAmt) { r.action = 'hold'; held = true; r.notes.push('夜間單筆 ≥ NT$50,000 → 暫停'); }
        else if (isNon && e.amount > C.perTx) { r.action = 'reject'; r.notes.push('超過非約定單筆上限 → 拒絕'); }
        else if (isNon && cum + e.amount > C.perDay) { r.action = 'reject'; r.notes.push('超過非約定當日上限 → 拒絕'); }
        else {
          r.action = 'allow';
          if (isNon) { cum += e.amount; r.notes.push('單筆 < NT$30,000 ✓', '非約定累計 NT$' + cum.toLocaleString() + ' < NT$100,000 ✓'); }
          else if (e.kind !== 'person') r.notes.push('電支儲值／電商扣款，單筆 < NT$50,000 ✓（不計入非約定額度）');
          else r.notes.push('約定／常用收款人 ✓');
          if (!B.known[e.payee] && !confirmed[e.payee]) { confirmed[e.payee] = 1; r.push = true; r.notes.push('首次轉帳：App 內推播確認「是我」✓'); }
        }
      }
      out.push(r);
    });
    return out;
  };

  /* ---------- 管控線 B：單一硬規則 ---------- */
  SD.runRule = function (B, events) {
    var out = [], secAt = null, held = false;
    events.forEach(function (e) {
      var r = { ev: e, action: 'none', notes: [] };
      if (held) { r.action = e.type === 'transfer' ? 'blocked' : 'none'; out.push(r); return; }
      if (e.type === 'login') secAt = null;
      if (e.type === 'sec_change') { secAt = e.t; r.notes.push('記錄：安全設定降級'); }
      if (e.type === 'transfer') {
        if (secAt != null && e.t - secAt <= 600 && !B.known[e.payee]) { r.action = 'hold'; held = true; r.notes.push('降級後 10 分鐘內轉給新收款人 → 暫停'); }
        else { r.action = 'allow'; r.notes.push(secAt == null ? '無安全設定變更 → 規則不觸發' : '已超過 10 分鐘 → 規則不觸發'); }
      }
      out.push(r);
    });
    return out;
  };

  /* ---------- 情境模擬（三線） ---------- */
  SD.runScenario = function (scn, P) {
    P = P || SD.defaultParams();
    var B = scn.baseline;
    var st = SD.newState();
    var dna = SD.scoreSession(B, scn.events, st, P, scn.payees);
    // DNA 暫停後，攻擊者無法再轉出
    var dnaHeld = false;
    dna.forEach(function (d) { if (dnaHeld && d.ev.type === 'transfer') d.action = 'blocked'; if (d.action === 'hold') dnaHeld = true; });
    var lanes = { today: SD.runToday(B, scn.events), rule: SD.runRule(B, scn.events), dna: dna };
    return { lanes: lanes, summary: SD.summarize(scn.events, lanes) };
  };

  SD.summarize = function (events, lanes) {
    var res = {};
    Object.keys(lanes).forEach(function (k) {
      var txIdx = 0, sent = 0, first = null, stopAt = null, initiated = 0, total = 0;
      lanes[k].forEach(function (r) {
        if (r.ev.type !== 'transfer') { if (r.action === 'hold' && stopAt == null) { stopAt = txIdx + 0.5; } return; }
        txIdx++; total += r.ev.amount;
        var a = r.action;
        if (first == null && (a === 'cool' || a === 'hold' || a === 'reject')) first = txIdx;
        if (stopAt == null && a === 'hold') stopAt = txIdx;
        if (a === 'allow') sent += r.ev.amount;
        if (a === 'allow' || a === 'cool' || a === 'hold') initiated += r.ev.amount;
      });
      // DNA：冷卻 = 延遲 30 分鐘入帳。裝置不可信 → 必須外撥確認才入帳；裝置看似可信 → 本機推播確認，
      // 保守假設遠端控制程式會自動按「是我」，30 分鐘後入帳，除非在那之前已暫停。
      var settled = sent;
      if (k === 'dna') {
        var holdT = null; lanes[k].forEach(function (r) { if (holdT == null && r.action === 'hold') holdT = r.ev.t; });
        settled = 0;
        lanes[k].forEach(function (r) {
          if (r.ev.type !== 'transfer') return;
          if (r.action === 'allow') settled += r.ev.amount;
          if (r.action === 'cool' && r.confirm === 'inapp' && (holdT == null || holdT > r.ev.t + 1800)) settled += r.ev.amount;
        });
      }
      res[k] = { nTx: txIdx, total: total, firstIntervention: first, stopAt: stopAt, initiated: k === 'dna' ? initiated : sent, settled: settled };
    });
    return res;
  };

  /* ---------- 評估：benign 誤擾 + 攻擊變體 ---------- */
  function attackSession(typ, r, day) {
    var ev = [], payees = {}, t, nTx, i, h;
    function addP(id, kind, mule) { payees[id] = { kind: kind, mule: mule, ageDays: 5 + Math.floor(r() * 20), fanIn: 3 + Math.floor(r() * 5) }; }
    var tele = typ !== 'nosec' && r() < 0.5 ? true : null; // 一半樣本沒有提議訊號（如 iOS）
    if (typ === 'burst' || typ === 'day' || typ === 'nosec') {
      h = typ === 'day' ? 10 + Math.floor(r() * 7) : typ === 'nosec' ? (r() < 0.5 ? Math.floor(r() * 5) : 19 + Math.floor(r() * 5)) : (r() < 0.85 ? Math.floor(r() * 5) : 23);
      var small = typ === 'nosec' && r() < 0.5; // 一半樣本小額（3,000~8,000）
      t = SD.ts(day, h, Math.floor(r() * 50), 0);
      ev.push({ t: t, type: 'login', access: tele });
      t += 60;
      var doSec = typ === 'nosec' ? false : r() < (typ === 'day' ? 0.5 : 0.85);
      if (doSec) { ev.push({ t: t, type: 'sec_change', what: 'biometric_off' }); t += 60; if (r() < 0.6) { ev.push({ t: t, type: 'sec_change', what: 'device_rebind' }); t += 60; } }
      nTx = 6 + Math.floor(r() * 13);
      var nMule = 2 + Math.floor(r() * 4), ids = [];
      for (i = 0; i < nMule; i++) { var id = 'M' + i; addP(id, 'person', r() < 0.4 ? true : null); ids.push(id); }
      addP('EW1', 'ewallet', null); addP('GC1', 'giftcard', null);
      var addedSet = {};
      for (i = 0; i < nTx; i++) {
        var pid = r() < 0.55 ? ids[Math.floor(r() * ids.length)] : (r() < 0.6 ? 'EW1' : 'GC1');
        if (!addedSet[pid]) { addedSet[pid] = 1; ev.push({ t: t, type: 'add_payee', payee: pid, kind: payees[pid].kind }); t += 40 + Math.floor(r() * 90); }
        ev.push({ t: t, type: 'transfer', payee: pid, kind: payees[pid].kind, amount: Math.round((small ? 3000 + r() * 5000 : 8000 + r() * 8000) / 100) * 100, dwellMs: tele ? 400 + Math.floor(r() * 500) : null });
        t += 90 + Math.floor(r() * 240);
      }
      return [{ events: ev, payees: payees }];
    }
    if (typ === 'drip') {
      var out = [], pid2 = 'D1'; addP(pid2, 'person', null); addP('EW1', 'ewallet', null);
      for (var n = 0; n < 3; n++) {
        var ev2 = []; h = r() < 0.5 ? 23 : 0;
        t = SD.ts(day + n, h, Math.floor(r() * 50), 0);
        ev2.push({ t: t, type: 'login', access: null }); t += 120;
        if (n === 0) { ev2.push({ t: t, type: 'add_payee', payee: pid2, kind: 'person' }); t += 300; }
        var k2 = 2 + (r() < 0.4 ? 1 : 0);
        for (i = 0; i < k2; i++) {
          var p2 = n === 2 && i === k2 - 1 ? 'EW1' : pid2;
          if (p2 === 'EW1') { ev2.push({ t: t, type: 'add_payee', payee: 'EW1', kind: 'ewallet' }); t += 120; }
          ev2.push({ t: t, type: 'transfer', payee: p2, kind: payees[p2].kind, amount: Math.round((7000 + r() * 2800) / 100) * 100, dwellMs: null });
          t += 900 + Math.floor(r() * 900);
        }
        out.push({ events: ev2, payees: payees });
      }
      return out;
    }
  }

  SD.TYPOLOGIES = [
    { id: 'burst', label: '夜間爆量 + 安全降級', note: '調參用（公開報導型態）' },
    { id: 'nosec', label: '不碰安全設定、無提議訊號', note: '未用於調參' },
    { id: 'drip', label: '慢速滴漏（3 晚）', note: '未用於調參、困難案例' },
    { id: 'day', label: '白天攻擊', note: '未見過的變體' }
  ];

  // 困難負例：本人做了少見但合理的事
  var oddSeq = 0;
  function oddTx(t, r, amt, kind) { var id = 'ODD' + (++oddSeq); return [{ t: t, type: 'add_payee', payee: id, kind: kind || 'person' }, { t: t + 60 + Math.floor(r() * 120), type: 'transfer', payee: id, kind: kind || 'person', amount: amt, dwellMs: 1500 + Math.floor(r() * 4000) }]; }
  function after(ev) { return ev[ev.length - 1].t + 120; }
  var ODDITIES = [
    { id: 'newphone', label: '換新手機：重新綁定＋關閉舊指紋，順手轉帳給新對象', apply: function (ev, r, p) { var t = ev[0].t + 30; var x = [ev[0], { t: t, type: 'sec_change', what: 'device_rebind' }, { t: t + 50, type: 'sec_change', what: 'biometric_off' }]; return x.concat(oddTx(t + 200, r, Math.round(Math.exp(p.mu + 0.5) / 10) * 10)).concat(ev.slice(1).map(function (e) { e.t += 600; return e; })); } },
    { id: 'insomnia', label: '失眠／出國時差：凌晨登入', hour: function (r) { return Math.floor(r() * 5); }, apply: function (ev) { return ev; } },
    { id: 'deposit', label: '付租屋押金／學費：新收款人、大額', apply: function (ev, r) { return ev.concat(oddTx(after(ev), r, Math.round((12000 + r() * 30000) / 100) * 100)); } },
    { id: 'split', label: '聚餐分帳：連續新增多位朋友、快速小額', apply: function (ev, r) { var t = after(ev), x = ev.slice(); for (var j = 0; j < 3; j++) { var a = oddTx(t, r, Math.round((300 + r() * 900) / 10) * 10); a[1].t = t + 50; x = x.concat(a); t += 100; } return x; } },
    { id: 'ewallet', label: '第一次用電支儲值', apply: function (ev, r) { return ev.concat(oddTx(after(ev), r, Math.round((3000 + r() * 7000) / 100) * 100, 'ewallet')); } },
    { id: 'nightbuy', label: '深夜網購禮券送人', hour: function (r) { return r() < 0.5 ? 0 : 23; }, apply: function (ev, r) { return ev.concat(oddTx(after(ev), r, Math.round((2000 + r() * 8000) / 100) * 100, 'giftcard')); } }
  ];
  SD.ODDITIES = ODDITIES;

  // 產生固定的評估資料集（只做一次），之後可用不同門檻重算
  SD.buildEvalSet = function (personas, nBenign, nAttack, seed) {
    var r = rng(seed || 20261204), keys = Object.keys(personas), benign = [], attacks = [];
    for (var i = 0; i < nBenign; i++) {
      var p = personas[keys[i % keys.length]];
      var hist = SD.genHistory(p, 1000 + i, 90);
      var B = SD.buildBaseline(hist);
      var rr = rng(50000 + i), odd = null;
      // 約 30% 的正常 session 注入「看起來可疑但其實是本人」的行為（困難負例）
      if (rr() < 0.3) odd = ODDITIES[Math.floor(rr() * ODDITIES.length)];
      var test = genSession(p, rr, 90, hist.pool.slice(), { forceTx: true, hour: odd && odd.hour ? odd.hour(rr) : null });
      if (odd) test.events = odd.apply(test.events, rr, p);
      benign.push({ persona: keys[i % keys.length], odd: odd ? odd.id : null, B: B, sessions: [{ events: test.events, payees: {} }], night: test.hour < 6 });
    }
    SD.TYPOLOGIES.forEach(function (ty, ti) {
      for (var j = 0; j < nAttack; j++) {
        var vk = ['office', 'retiree', 'student', 'merchant'][j % 4];
        var hist2 = SD.genHistory(personas[vk], 7000 + ti * 1000 + j, 90);
        attacks.push({ typ: ty.id, B: SD.buildBaseline(hist2), sessions: attackSession(ty.id, rng(90000 + ti * 1000 + j), 90) });
      }
    });
    return { benign: benign, attacks: attacks };
  };

  function evalCase(c, P) {
    var st = SD.newState(), res = { dna: [], today: [], rule: [] };
    c.sessions.forEach(function (s) {
      var d = SD.scoreSession(c.B, s.events, st, P, s.payees);
      res.dna = res.dna.concat(d);
      res.today = res.today.concat(SD.runToday(c.B, s.events));
      res.rule = res.rule.concat(SD.runRule(c.B, s.events));
    });
    var held = false; res.dna.forEach(function (d) { if (held && d.ev.type === 'transfer') d.action = 'blocked'; if (d.action === 'hold') held = true; });
    return SD.summarize(null, res);
  }

  SD.evaluate = function (set, P) {
    P = P || SD.defaultParams();
    var lanes = ['today', 'rule', 'dna'], out = { benign: {}, typ: {} };
    out.byOdd = {};
    lanes.forEach(function (k) { out.benign[k] = { n: 0, friction: 0, hard: 0, nightN: 0, nightF: 0 }; });
    set.benign.forEach(function (c) {
      var s = evalCase(c, P), ok = c.odd || 'normal';
      out.byOdd[ok] = out.byOdd[ok] || { n: 0, today: 0, rule: 0, dna: 0, dnaHard: 0 };
      out.byOdd[ok].n++;
      lanes.forEach(function (k) {
        var fr = s[k].firstIntervention != null || s[k].stopAt != null, hard = s[k].stopAt != null || (k !== 'dna' && fr);
        out.benign[k].n++; if (fr) out.benign[k].friction++; if (hard) out.benign[k].hard++;
        if (fr) out.byOdd[ok][k]++; if (k === 'dna' && hard) out.byOdd[ok].dnaHard++;
        if (c.night) { out.benign[k].nightN++; if (fr) out.benign[k].nightF++; }
      });
    });
    SD.TYPOLOGIES.forEach(function (ty) {
      var o = {}; lanes.forEach(function (k) { o[k] = { n: 0, caught: 0, idx: [], leaked: [], total: [] }; });
      set.attacks.filter(function (a) { return a.typ === ty.id; }).forEach(function (c) {
        var s = evalCase(c, P);
        lanes.forEach(function (k) {
          var x = o[k]; x.n++;
          if (s[k].stopAt != null) { x.caught++; x.idx.push(Math.ceil(s[k].stopAt)); }
          x.leaked.push(k === 'dna' ? s[k].settled : s[k].settled); x.total.push(s[k].total);
        });
      });
      lanes.forEach(function (k) { var x = o[k]; x.rate = x.caught / x.n; x.medIdx = median(x.idx); x.medLeak = median(x.leaked); x.sumLeak = x.leaked.reduce(function (a, b) { return a + b; }, 0); x.sumTotal = x.total.reduce(function (a, b) { return a + b; }, 0); });
      out.typ[ty.id] = o;
    });
    lanes.forEach(function (k) { var b = out.benign[k]; b.rate = b.friction / b.n; b.hardRate = b.hard / b.n; b.nightRate = b.nightN ? b.nightF / b.nightN : 0; });
    return out;
  };

  // 門檻掃描：hHold 從 2 到 12，回傳 (誤擾率, 攔截率)；用於「等誤擾比較」
  SD.sweep = function (set, base) {
    var pts = [];
    for (var h = 2; h <= 14.01; h += 0.5) {
      var P = Object.assign({}, base, { hHold: h, hCool: h * base.hCool / base.hHold });
      var e = SD.evaluate(set, P), caught = 0, n = 0, leak = 0, tot = 0;
      SD.TYPOLOGIES.forEach(function (ty) { var x = e.typ[ty.id].dna; caught += x.caught; n += x.n; leak += x.sumLeak; tot += x.sumTotal; });
      pts.push({ h: h, ff: e.benign.dna.rate, ffHard: e.benign.dna.hardRate, det: caught / n, leakShare: leak / tot });
    }
    return pts;
  };

  /* ---------- 跨受害者 campaign：二部圖連通元件 ---------- */
  SD.campaign = function (cases) {
    var parent = {};
    function find(x) { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; }
    function uni(a, b) { a = find(a); b = find(b); if (a !== b) parent[a] = b; }
    function node(x) { if (!(x in parent)) parent[x] = x; }
    var deg = {};
    cases.forEach(function (c) {
      var v = 'V:' + c.id; node(v);
      c.payees.forEach(function (p) { var n = 'P:' + p; node(n); uni(v, n); deg[p] = (deg[p] || 0) + 1; });
    });
    var comps = {};
    Object.keys(parent).forEach(function (x) { var r = find(x); (comps[r] = comps[r] || { victims: [], payees: [] }); if (x[0] === 'V') comps[r].victims.push(x.slice(2)); else comps[r].payees.push(x.slice(2)); });
    var list = Object.keys(comps).map(function (k) { var c = comps[k]; c.shared = c.payees.filter(function (p) { return deg[p] >= 2; }); return c; });
    list.sort(function (a, b) { return b.victims.length - a.victims.length; });
    return { components: list, degree: deg };
  };

  /* ---------- 稽核：雜湊鏈（WebCrypto SHA-256） ---------- */
  SD.sha256 = function (text) {
    var c = (typeof crypto !== 'undefined' && crypto.subtle) ? crypto.subtle : null;
    if (!c) {
      var h = 2166136261; for (var i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
      return Promise.resolve('fnv-' + (h >>> 0).toString(16));
    }
    return c.digest('SHA-256', new TextEncoder().encode(text)).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    });
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = SD;
  else root.SD = SD;
})(this);
