/* 車手雷達 MuleRadar — 核心邏輯（真的有實作，不是動畫）
 *  1. 逐跳追蹤：每家銀行只在「自己的帳本」上跑時序追蹤（pro-rata 汙染比例、金額守恆），
 *     只把「下一跳帳號＋金額」透過可稽核訊息匯流排往下傳。
 *  2. 指標評分：每個分數都拆成指標清單；居留身分／國籍不計分。
 *  3. 盲比對 PSI：ECDH（P-256）雙方盲化的私密集合交集，WebCrypto SubtleCrypto 實作，
 *     不支援時退回純 BigInt 實作。
 *  4. 攔阻模擬與合成資料整體評估。
 */
(function () {
  'use strict';
  var MR = (window.MR = window.MR || {});
  function D() { return window.MR_DATA; }

  // ---------- 小工具 ----------
  MR.toMin = function (s) { var p = s.split(':'); return (+p[0]) * 60 + (+p[1]); };
  MR.fmtMin = function (m) { m = Math.round(m); return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
  MR.ntd = function (n) { return 'NT$' + Math.round(n).toLocaleString('en-US'); };
  MR.wan = function (n) { var v = n / 10000; return (Math.abs(v - Math.round(v)) < 0.05 ? Math.round(v) : v.toFixed(1)) + ' 萬'; };
  var enc = new TextEncoder();
  MR.byteLen = function (obj) { return enc.encode(typeof obj === 'string' ? obj : JSON.stringify(obj)).length; };

  var _idx = null;
  MR.idx = function () {
    if (_idx) return _idx;
    var d = D(), nodes = {};
    d.accounts.forEach(function (a) { nodes[a.id] = Object.assign({ kind: 'acct' }, a); });
    d.sinks.forEach(function (s) { nodes[s.id] = Object.assign({ kind: 'sink' }, s); });
    d.externals.forEach(function (e) { nodes[e.id] = Object.assign({}, e); });
    d.ledger.forEach(function (t) { t.min = MR.toMin(t.ts); });
    d.future.forEach(function (t) { t.min = MR.toMin(t.ts); });
    d.scenario.nowMin = MR.toMin(d.scenario.now);
    _idx = { nodes: nodes };
    return _idx;
  };
  MR.node = function (id) { return MR.idx().nodes[id]; };
  MR.bankOf = function (id) { var n = MR.node(id); return n ? n.bank : null; };

  function daysBetween(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 86400000); }

  // ---------- 1. 逐跳追蹤 ----------
  var MIN_TRACE = 1000; // 汙染金額低於 NT$1,000 不再追

  // 單一銀行在自己帳本上的時序追蹤。seedTaint: {txId: 汙染金額}，由上一跳銀行告知。
  function localTrace(bank, seedTaint, nowMin) {
    var d = D();
    function own(id) { var n = MR.node(id); return n && n.kind === 'acct' && n.bank === bank; }
    var st = {};
    d.accounts.forEach(function (a) { if (a.bank === bank) st[a.id] = { bal: a.opening || 0, taint: 0, recv: 0 }; });
    var txs = d.ledger.filter(function (t) { return (own(t.from) || own(t.to)) && t.min <= nowMin; })
      .sort(function (x, y) { return x.min - y.min; });
    var forwards = [], cashouts = [], edgeTaint = {};
    txs.forEach(function (t) {
      var carried = 0;
      if (own(t.from)) {
        var s = st[t.from];
        var share = s.bal > 0 ? Math.min(1, s.taint / s.bal) : 0; // pro-rata：轉出款按汙染比例帶走
        carried = Math.min(s.taint, t.amount * share);
        s.taint -= carried; s.bal -= t.amount;
      } else if (seedTaint[t.id] != null) {
        carried = seedTaint[t.id];
      }
      if (own(t.to)) { st[t.to].bal += t.amount; st[t.to].taint += carried; st[t.to].recv += carried; }
      if (carried >= MIN_TRACE) {
        edgeTaint[t.id] = carried;
        if (own(t.from) && !own(t.to)) {
          var dest = MR.node(t.to);
          if (dest.kind === 'sink') cashouts.push({ txId: t.id, from: t.from, to: t.to, ts: t.ts, amount: t.amount, taint: carried });
          else if (dest.kind === 'acct') forwards.push({ txId: t.id, from: t.from, to: t.to, toBank: dest.bank, ts: t.ts, amount: t.amount, taint: carried });
        }
      }
    });
    var trail = Object.keys(st).filter(function (id) { return st[id].recv >= MIN_TRACE; });
    var holdable = trail.reduce(function (s, id) { return s + st[id].taint; }, 0);
    var cashedOut = cashouts.reduce(function (s, c) { return s + c.taint; }, 0);
    return { bank: bank, st: st, forwards: forwards, cashouts: cashouts, edgeTaint: edgeTaint, trail: trail, holdable: holdable, cashedOut: cashedOut };
  }
  MR.localTrace = localTrace;

  function mkMsg(from, to, type, payload, via, extra) {
    var m = { from: from, to: to, type: type, payload: payload, via: via || 'direct', bytes: MR.byteLen(payload) };
    return Object.assign(m, extra || {});
  }

  // 跨行接力：每家只跑自己的帳本，只傳下一跳。回傳逐步事件，讓 UI 可以照順序播放。
  MR.traceCase = function (opts) {
    opts = opts || {};
    var d = D(); MR.idx();
    var now = d.scenario.nowMin, sc = d.scenario, via = opts.via || 'direct';
    var seeds = { A: {}, B: {}, C: {} };
    var origin = MR.bankOf(sc.notice.to);
    seeds[origin][sc.notice.txId] = sc.notice.amount;
    var steps = [], results = {}, rounds = { A: 0, B: 0, C: 0 }, sent = {};
    steps.push({ type: 'msg', msg: mkMsg('165', origin, 'CASE_NOTICE', { case_id: sc.caseId, to_account: MR.node(sc.notice.to).no, amount: sc.notice.amount, ts: sc.notice.ts }, 'direct') });
    var queue = [origin], guard = 0;
    while (queue.length && guard++ < 30) {
      var bank = queue.shift();
      rounds[bank]++;
      var r = localTrace(bank, seeds[bank], now);
      results[bank] = r;
      steps.push({ type: 'local', bank: bank, round: rounds[bank], result: r });
      r.forwards.forEach(function (f) {
        var prev = sent[f.txId];
        if (prev != null && Math.abs(prev - f.taint) < 1) return;
        sent[f.txId] = f.taint;
        seeds[f.toBank][f.txId] = f.taint;
        var payload = { case_id: sc.caseId, tx_ref: f.txId, to_account: MR.node(f.to).no, ts: f.ts, amount: f.amount, tainted_amount: Math.round(f.taint) };
        steps.push({ type: 'msg', msg: mkMsg(bank, f.toBank, 'TRACE_FORWARD', payload, via, { toAcct: f.to, fromAcct: f.from, txId: f.txId }) });
        if (queue.indexOf(f.toBank) < 0) queue.push(f.toBank);
      });
    }
    // 各行只回報「彙總」給發起行（不含他行帳號明細）
    Object.keys(results).forEach(function (b) {
      if (b === origin) return;
      var r = results[b];
      var payload = { case_id: sc.caseId, bank: d.banks[b].code, trail_accounts: r.trail.length, holdable: Math.round(r.holdable), cashed_out: Math.round(r.cashedOut), action: '已列衍生管制候選，待本行分析師核准' };
      steps.push({ type: 'msg', msg: mkMsg(b, origin, 'CASE_STATUS', payload, via) });
    });
    var edgeTaint = {}, taintNow = {}, balNow = {}, trail = [], holdable = 0, cashedOut = 0, cashouts = [];
    Object.keys(results).forEach(function (b) {
      var r = results[b];
      Object.assign(edgeTaint, r.edgeTaint);
      r.trail.forEach(function (id) { trail.push(id); taintNow[id] = r.st[id].taint; balNow[id] = r.st[id].bal; });
      holdable += r.holdable; cashedOut += r.cashedOut;
      cashouts = cashouts.concat(r.cashouts);
    });
    return { origin: origin, steps: steps, results: results, edgeTaint: edgeTaint, taintNow: taintNow, balNow: balNow, trail: trail, holdable: holdable, cashedOut: cashedOut, cashouts: cashouts, rounds: rounds };
  };

  // ---------- 2. 指標評分 ----------
  // 指標名稱為「類別示意」，正式版須逐條核對主管機關公告之疑似不法／異常帳戶指標文字。
  MR.INDICATORS = [
    { id: 'I1', name: '新開戶即有異常往來', rule: '開戶 ≤ 30 天', pts: 20, scope: '本行' },
    { id: 'I2', name: '短期內頻繁新增約定轉入帳號', rule: '7 日內新增 ≥ 3 個', pts: 15, scope: '本行' },
    { id: 'I3', name: '大額入帳後短時間內轉出', rule: '單筆 ≥ 5 萬，60 分鐘內轉出 ≥ 80%', pts: 30, scope: '本行' },
    { id: 'I4', name: '密集提領或轉往虛擬資產／電子支付', rule: '24 小時內 ≥ NT$50,000', pts: 10, scope: '本行' },
    { id: 'I5', name: '久未往來帳戶突然活躍', rule: '靜止 ≥ 180 天後恢復', pts: 20, scope: '本行' },
    { id: 'I6', name: '多筆小額試水入帳', rule: '7 日內 ≤ NT$100 入帳 ≥ 3 筆', pts: 10, scope: '本行' },
    { id: 'I7', name: '與他行案件帳戶共用手機或裝置', rule: '盲比對命中（最多 +30）', pts: 30, scope: '跨行' }
  ];
  MR.THRESH = { watch: 30, alert: 60 };

  MR.score = function (id, opts) {
    opts = opts || {};
    var d = D(); MR.idx();
    var a = MR.node(id), now = opts.nowMin != null ? opts.nowMin : d.scenario.nowMin;
    var age = daysBetween(a.opened, d.scenario.date);
    var inflows = d.ledger.filter(function (t) { return t.to === id && t.min <= now && t.amount >= 50000; });
    var i3 = null;
    inflows.forEach(function (t) {
      var out = d.ledger.filter(function (o) { return o.from === id && o.min > t.min && o.min <= t.min + 60 && o.min <= now; })
        .reduce(function (s, o) { return s + o.amount; }, 0);
      var ratio = out / t.amount;
      if (ratio >= 0.8 && (!i3 || ratio > i3.ratio)) i3 = { ratio: ratio, inAmt: t.amount, ts: t.ts, out: out };
    });
    var cash = d.ledger.filter(function (t) { return t.from === id && t.min <= now && t.min >= now - 1440 && MR.node(t.to).kind === 'sink'; })
      .reduce(function (s, t) { return s + t.amount; }, 0);
    var hit = opts.psiHit || null;
    var items = [
      { id: 'I1', hit: age <= 30, ev: '開戶 ' + age + ' 天' },
      { id: 'I2', hit: a.newPayees7d >= 3, ev: '7 日內新增 ' + a.newPayees7d + ' 個' },
      { id: 'I3', hit: !!i3, ev: i3 ? (i3.ts + ' 入帳 ' + MR.wan(i3.inAmt) + '，60 分內轉出 ' + Math.round(i3.ratio * 100) + '%') : '未觀察到' },
      { id: 'I4', hit: cash >= 50000, ev: cash ? ('24h 出金 ' + MR.ntd(cash)) : '無' },
      { id: 'I5', hit: a.dormantDays >= 180, ev: a.dormantDays ? ('靜止 ' + a.dormantDays + ' 天') : '否' },
      { id: 'I6', hit: a.smallIn7d >= 3, ev: a.smallIn7d + ' 筆' },
      { id: 'I7', hit: !!hit, ev: hit ? hit : '未比對／未命中' }
    ].map(function (it) {
      var ind = MR.INDICATORS.filter(function (x) { return x.id === it.id; })[0];
      return Object.assign({}, ind, it, { got: it.hit ? ind.pts : 0 });
    });
    var local = items.filter(function (i) { return i.scope === '本行'; }).reduce(function (s, i) { return s + i.got; }, 0);
    var cross = items.filter(function (i) { return i.scope === '跨行'; }).reduce(function (s, i) { return s + i.got; }, 0);
    return { id: id, score: local + cross, local: local, cross: cross, items: items, age: age,
      context: a.migrant ? a.note : null };
  };

  // ---------- 3. 盲比對 PSI（ECDH on P-256） ----------
  var P = BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
  var B = BigInt('0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604b');
  var N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
  function mod(a) { a %= P; return a < 0n ? a + P : a; }
  function modpow(b, e, m) { var r = 1n; b %= m; while (e > 0n) { if (e & 1n) r = r * b % m; b = b * b % m; e >>= 1n; } return r; }
  var SQRT_E = (P + 1n) / 4n; // P ≡ 3 (mod 4)
  function rhs(x) { return mod(x * x * x - 3n * x + B); }
  function liftX(x) { var r = rhs(x), y = modpow(r, SQRT_E, P); if (y * y % P !== r) throw new Error('not on curve'); return { x: x, y: y }; }
  function b2big(u8) { var h = ''; for (var i = 0; i < u8.length; i++) h += u8[i].toString(16).padStart(2, '0'); return BigInt('0x' + h); }
  function big2b(x, len) { var h = x.toString(16).padStart(len * 2, '0'), u = new Uint8Array(len); for (var i = 0; i < len; i++) u[i] = parseInt(h.substr(i * 2, 2), 16); return u; }
  MR.hex = function (x) { return x.toString(16).padStart(64, '0'); };

  var subtle = (window.crypto && window.crypto.subtle) ? window.crypto.subtle : null;
  MR.cryptoMode = subtle ? 'WebCrypto' : 'BigInt';

  async function sha256(str) {
    if (subtle) return new Uint8Array(await subtle.digest('SHA-256', enc.encode(str)));
    throw new Error('no sha');
  }
  // try-and-increment hash-to-curve（原型用；正式版改 RFC 9380 hash_to_curve）
  async function hashToPoint(item, dst) {
    for (var ctr = 0; ctr < 256; ctr++) {
      var x = mod(b2big(await sha256(dst + '|' + ctr + '|' + item)));
      var r = rhs(x), y = modpow(r, SQRT_E, P);
      if (y * y % P === r) return { x: x, y: y };
    }
    throw new Error('hash_to_point failed');
  }
  // BigInt 後備：仿射座標純量乘法
  function inv(a) { return modpow(mod(a), P - 2n, P); }
  function pdbl(A) { if (!A || A.y === 0n) return null; var l = mod((3n * A.x * A.x - 3n) * inv(2n * A.y)); var x = mod(l * l - 2n * A.x); return { x: x, y: mod(l * (A.x - x) - A.y) }; }
  function padd(A, Bp) {
    if (!A) return Bp; if (!Bp) return A;
    if (A.x === Bp.x) { return mod(A.y + Bp.y) === 0n ? null : pdbl(A); }
    var l = mod((Bp.y - A.y) * inv(Bp.x - A.x)); var x = mod(l * l - A.x - Bp.x);
    return { x: x, y: mod(l * (A.x - x) - A.y) };
  }
  function pmul(k, A) { var R = null, Q = A; while (k > 0n) { if (k & 1n) R = padd(R, Q); Q = pdbl(Q); k >>= 1n; } return R; }

  // 一把「盲化金鑰」：blind(point) 回傳 x(k·point)。x 座標與 y 的正負無關，所以 k1·k2 可交換。
  MR.Blinder = function () {};
  MR.Blinder.prototype.init = async function () {
    if (subtle && !MR._forceBigInt) {
      try {
        this.kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
        this.mode = 'WebCrypto';
        return this;
      } catch (e) { /* fall through */ }
    }
    var r = new Uint8Array(32); window.crypto.getRandomValues(r);
    this.k = (b2big(r) % (N - 1n)) + 1n; this.mode = 'BigInt';
    return this;
  };
  MR.Blinder.prototype.blind = async function (pt) {
    if (this.mode === 'WebCrypto') {
      var raw = new Uint8Array(65); raw[0] = 4; raw.set(big2b(pt.x, 32), 1); raw.set(big2b(pt.y, 32), 33);
      var pub = await subtle.importKey('raw', raw, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
      var bits = await subtle.deriveBits({ name: 'ECDH', public: pub }, this.kp.privateKey, 256);
      return b2big(new Uint8Array(bits));
    }
    return pmul(this.k, pt).x;
  };

  MR.normId = function (s) {
    s = String(s).trim().toLowerCase();
    if (!s) return '';
    if (/^[0-9\- ]+$/.test(s)) return 'phone:' + s.replace(/[^0-9]/g, '');
    if (s.indexOf('dev-') === 0) return 'device:' + s;
    return 'id:' + s;
  };

  function shuffle(arr) {
    var a = arr.slice(), r = new Uint32Array(a.length);
    window.crypto.getRandomValues(r);
    for (var i = a.length - 1; i > 0; i--) { var j = r[i] % (i + 1); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }

  /* 半誠實雙方 DH-PSI。接收方 R 得知「自己集合中哪些項目也在 S 集合中」，S 只得知 |R|。
   * 閘門（在任何密碼運算之前）：集合上限、案號綁定、用途。
   * opts: {caseId, purpose, cap, pairId, onMsg(msg)} ; R/S: {bank, items:[{label, value}]}
   */
  MR.runPSI = async function (R, S, opts) {
    var cap = opts.cap || 50;
    if (!opts.caseId || !opts.purpose) return { refused: true, reason: '缺少案號或用途，閘門拒絕' };
    if (R.items.length > cap || S.items.length > cap)
      return { refused: true, reason: '集合大小 ' + Math.max(R.items.length, S.items.length) + ' 超過每次查詢上限 ' + cap + '（防字典列舉）' };
    var dst = 'MuleRadar-PSI-v1|' + opts.caseId + '|' + (opts.pairId || (R.bank + '<-' + S.bank));
    var alpha = await new MR.Blinder().init(), beta = await new MR.Blinder().init();
    var log = [], bytes = 0;
    function emit(from, to, type, values, note) {
      var b = values.length * 32; bytes += b;
      var m = { from: from, to: to, type: type, n: values.length, bytes: b, hex: values.map(MR.hex), note: note };
      log.push(m); if (opts.onMsg) opts.onMsg(m);
    }
    // R：H(r)^α，依原順序送出
    var rPts = [];
    for (var i = 0; i < R.items.length; i++) rPts.push(await hashToPoint(MR.normId(R.items[i].value), dst));
    var X = [];
    for (i = 0; i < rPts.length; i++) X.push(await alpha.blind(rPts[i]));
    emit(R.bank, S.bank, 'PSI_BLIND_QUERY', X, '查詢方盲化點 H(r)^α');
    // S：(H(r)^α)^β 原順序回傳；H(s)^β 打亂後送出
    var Y = [];
    for (i = 0; i < X.length; i++) Y.push(await beta.blind(liftX(X[i])));
    emit(S.bank, R.bank, 'PSI_REBLIND', Y, '對方再盲化 H(r)^αβ（保持順序）');
    var Z = [];
    var sItems = shuffle(S.items);
    for (i = 0; i < sItems.length; i++) Z.push(await beta.blind(await hashToPoint(MR.normId(sItems[i].value), dst)));
    emit(S.bank, R.bank, 'PSI_PEER_SET', Z, '對方集合盲化點 H(s)^β（已打亂）');
    // R：(H(s)^β)^α，比對
    var W = {};
    for (i = 0; i < Z.length; i++) W[(await alpha.blind(liftX(Z[i]))).toString(16)] = true;
    var matches = [];
    for (i = 0; i < Y.length; i++) if (W[Y[i].toString(16)]) matches.push(R.items[i]);
    return { refused: false, matches: matches, log: log, bytes: bytes, mode: alpha.mode, rSize: R.items.length, sSize: S.items.length, dst: dst };
  };

  // ---------- 4a. 攔阻時間模擬 ----------
  // freeze: {A: 分鐘, B: 分鐘, C: 分鐘}（凍結生效時間）。回傳最終可攔回金額與時間曲線。
  MR.simulateRace = function (trace, freeze, endMin) {
    var d = D(); MR.idx();
    var now = d.scenario.nowMin; endMin = endMin || MR.toMin('17:00');
    var st = {};
    trace.trail.forEach(function (id) { st[id] = { bal: trace.balNow[id], taint: trace.taintNow[id] }; });
    var total = function () { return Object.keys(st).reduce(function (s, k) { return s + st[k].taint; }, 0); };
    var curve = [{ t: now, v: total() }], blocked = [], happened = [];
    d.future.slice().sort(function (a, b) { return a.min - b.min; }).forEach(function (e) {
      if (!st[e.from] || e.min > endMin) return;
      var bank = MR.bankOf(e.from);
      if (e.min >= freeze[bank]) { blocked.push(e); return; }
      var s = st[e.from], amt = Math.min(e.amount, s.bal);
      if (amt <= 0) return;
      var c = s.bal > 0 ? amt * Math.min(1, s.taint / s.bal) : 0;
      s.taint -= c; s.bal -= amt;
      happened.push(Object.assign({ taint: c }, e));
      curve.push({ t: e.min, v: total() });
    });
    curve.push({ t: endMin, v: total() });
    return { recoverable: total(), curve: curve, blocked: blocked, happened: happened };
  };

  // ---------- 4b. 合成資料整體評估 ----------
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  MR.syntheticEval = function (p) {
    p = Object.assign({ seed: 20261204, rings: 30, bgPerBank: 20000, pLink: 0.6, manualDelay: 90, radarDelay: 4 }, p || {});
    var rnd = mulberry32(p.seed), T = MR.THRESH.alert;
    function localScore(pr) {
      return (rnd() < pr.newAcct ? 20 : 0) + (rnd() < pr.payees ? 15 : 0) + (rnd() < pr.small ? 10 : 0) + (rnd() < pr.dormant ? 20 : 0) + (rnd() < (pr.pass || 0) ? 30 : 0);
    }
    var sleeperPr = { newAcct: 0.55, payees: 0.5, small: 0.4, dormant: 0.15, pass: 0.03 };
    var bgPr = { newAcct: 0.12, payees: 0.10, small: 0.08, dormant: 0.06, pass: 0.01 };
    var sl = { n: 0, single: 0, joint: 0 }, recM = 0, recR = 0, ringRows = [];
    for (var r = 0; r < p.rings; r++) {
      var nS = 2 + Math.floor(rnd() * 4), s1 = 0, s2 = 0;
      for (var k = 0; k < nS; k++) {
        var ls = localScore(sleeperPr), link = rnd() < p.pLink;
        sl.n++; if (ls >= T) { sl.single++; s1++; } if (ls + (link ? 30 : 0) >= T) { sl.joint++; s2++; }
      }
      // 金流：通報時仍在網內比例 1.0，之後出金事件 ~ 指數分布間隔
      var t = 0, events = [];
      while (t < 240) { t += -Math.log(1 - rnd()) * 28; var frac = 0.15 + rnd() * 0.3; events.push({ t: t, frac: frac }); }
      var at = function (freezeT) { var v = 1; events.forEach(function (e) { if (e.t < freezeT) v *= (1 - e.frac); }); return v; };
      var m = at(p.manualDelay), rr = at(p.radarDelay);
      recM += m; recR += rr;
      ringRows.push({ ring: r + 1, sleepers: nS, single: s1, joint: s2, recManual: m, recRadar: rr });
    }
    var bg = { all: { n: 0, s: 0, j: 0 }, mig: { n: 0, s: 0, j: 0 }, non: { n: 0, s: 0, j: 0 } };
    for (var i = 0; i < p.bgPerBank * 3; i++) {
      var mig = rnd() < 0.1;
      var ls2 = localScore(bgPr);
      // 無辜帳戶也可能與案件帳戶共用門號（家庭／宿舍共用、二手門號），移工族群機率設得較高以壓力測試
      var shared = rnd() < (mig ? 0.02 : 0.004);
      var g = mig ? bg.mig : bg.non;
      [g, bg.all].forEach(function (x) { x.n++; if (ls2 >= T) x.s++; if (ls2 + (shared ? 30 : 0) >= T) x.j++; });
    }
    return { params: p, sleepers: sl, bg: bg, recManual: recM / p.rings, recRadar: recR / p.rings, rings: ringRows };
  };
})();
