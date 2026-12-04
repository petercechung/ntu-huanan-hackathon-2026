/* 週轉雷達 Supplier Radar — 決定性核心邏輯（真的有實作，不是假畫面）
 *  1. 領先訊號：上市客戶 3 個月滾動營收年增率，相對自身過去 24 個月的偏離（z 分數）
 *  2. 付款延遲模型：每客戶的歷史延遲（bootstrap）＋ 訊號造成的平移（β 為「假設值」，待校準）
 *  3. Monte Carlo：N 條路徑 × 91 天現金餘額 → 分位數帶、各關鍵日資金不足機率、所需金額
 *  4. 方案排序：同一把 NT$ 成本尺，銀行與非銀行方案一起排，不偏好本行商品
 *  5. 重複融資檢查：發票指紋 SHA-256 比對承購登錄
 *  6. LLM 數字驗證器：LLM 輸出的每個數字都必須來自 facts
 *  7. 資料護照：簽章（WebCrypto Ed25519 → ECDSA P-256 → HMAC 後備）、72 小時到期、可撤回
 *  8. 稽核紀錄：雜湊鏈
 * 可在瀏覽器與 Node（>=19）執行：node -e "require('./engine.js')"
 */
(function (root) {
  'use strict';
  var D = root.CPDATA || (typeof require !== 'undefined' ? require('./data.js') : null);

  // ---------------- 亂數 ----------------
  function mulberry32(a) {
    return function () {
      a |= 0; a = a + 0x6D2B79F5 | 0;
      var t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }
  function normal(rng) {
    var u = 0, v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  // ---------------- 日期 ----------------
  var DAY = 86400000;
  var T0 = Date.UTC(2026, 10, 10); // 2026-11-10 = day 0
  function dayIdx(iso) { var p = iso.split('-'); return Math.round((Date.UTC(+p[0], +p[1] - 1, +p[2]) - T0) / DAY); }
  function isoOf(i) { var d = new Date(T0 + i * DAY); return d.toISOString().slice(0, 10); }
  function md(i) { var d = new Date(T0 + i * DAY); return (d.getUTCMonth() + 1) + '/' + d.getUTCDate(); }
  function weekday(i) { return new Date(T0 + i * DAY).getUTCDay(); }

  // ---------------- 1. 領先訊號 ----------------
  function r3(rev, t) {
    if (t < 14) return null;
    var a = rev[t] + rev[t - 1] + rev[t - 2], b = rev[t - 12] + rev[t - 13] + rev[t - 14];
    return a / b - 1;
  }
  function signal(anchor, endIdx) {
    var rev = anchor.rev, hist = [];
    for (var t = Math.max(14, endIdx - 24); t < endIdx; t++) hist.push(r3(rev, t));
    var mean = hist.reduce(function (s, x) { return s + x; }, 0) / hist.length;
    var sd = Math.sqrt(hist.reduce(function (s, x) { return s + (x - mean) * (x - mean); }, 0) / (hist.length - 1));
    var cur = r3(rev, endIdx);
    return {
      anchor: anchor.id, month: D.months[endIdx],
      yoy1: rev[endIdx] / rev[endIdx - 12] - 1, // 單月年增率（雜訊大，只顯示不使用）
      r3: cur, mean: mean, sd: sd, z: (cur - mean) / sd, n: hist.length,
      series: rev.map(function (_, i) { return { m: D.months[i], rev: rev[i], yoy1: i >= 12 ? rev[i] / rev[i - 12] - 1 : null, r3: r3(rev, i) }; })
    };
  }
  var MODEL = { beta: 8, theta: 1.0, shockSd: 0.35 }; // β：每 1σ 偏離 → 平均延後天數（假設值，待以真實 DPO 校準）
  function delayShift(z, beta, theta) {
    beta = beta == null ? MODEL.beta : beta; theta = theta == null ? MODEL.theta : theta;
    return beta * Math.max(0, -z - theta);
  }

  // ---------------- 2. 歷史付款延遲（合成資料的隱藏過程，公開寫在這裡）----------------
  function genHistory(seed) {
    var rng = mulberry32(seed || 1811), out = {};
    D.CUSTOMERS.forEach(function (c) {
      var arr = [];
      for (var i = 0; i < 18; i++) arr.push(Math.max(-3, Math.round(c.histMean + c.histSd * normal(rng))));
      out[c.id] = arr;
    });
    return out;
  }
  var HISTORY = genHistory();

  // ---------------- 3. Monte Carlo ----------------
  function buildFlows() {
    var fixed = []; // 決定性支出
    D.PAYABLES.forEach(function (p) { p.dates.forEach(function (d) { fixed.push({ day: dayIdx(d), amt: -p.amt, label: p.label, kind: p.kind }); }); });
    var recv = D.RECEIVABLES.map(function (r) { return { no: r.no, cust: r.cust, amt: r.amt, due: dayIdx(r.due), issue: r.issue, dueIso: r.due }; });
    D.RECURRING_SALES.forEach(function (s) {
      s.months.forEach(function (m, k) {
        var issue = dayIdx(m + '-' + (s.day < 10 ? '0' + s.day : s.day));
        recv.push({ no: 'FCST-' + s.cust + (k + 1), cust: s.cust, amt: s.amt, due: issue + s.termsDays, forecast: true });
      });
    });
    return { fixed: fixed, recv: recv };
  }
  var FLOWS = buildFlows();
  function startBalance() { return D.ACCOUNTS.reduce(function (s, a) { return s + a.bal; }, 0); }

  function pct(sorted, q) { var i = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1)))); return sorted[i]; }

  /* cfg: { z: {A: zA, ...}, beta, paths, seed, opt: {factor:{nos:[...]}, line:{amt}, td:true, nudge:true} } */
  function simulate(cfg) {
    var H = D.SIM.horizonDays, N = cfg.paths || 5000, rng = mulberry32(cfg.seed || 20261110);
    var buffer = D.SAFETY_BUFFER, B0 = startBalance();
    var beta = cfg.beta == null ? MODEL.beta : cfg.beta;
    var shift = {}; D.CUSTOMERS.forEach(function (c) { shift[c.id] = c.anchor && cfg.z && cfg.z[c.anchor] != null ? delayShift(cfg.z[c.anchor], beta) : 0; });
    var opt = cfg.opt || {}, R = D.RATES;
    var factorSet = {}; (opt.factor ? opt.factor.nos : []).forEach(function (n) { factorSet[n] = true; });
    var factorFace = 0; FLOWS.recv.forEach(function (r) { if (factorSet[r.no]) factorFace += r.amt; });
    var advance = Math.round(factorFace * R.factoringAdvance), factorFee = Math.round(factorFace * R.factoringFeeRate);

    var base = new Float64Array(H);
    FLOWS.fixed.forEach(function (f) { if (f.day >= 0 && f.day < H) base[f.day] += f.amt; });
    if (opt.factor && factorFace > 0) base[3] += advance - factorFee;
    if (opt.line) base[2] += opt.line.amt - R.lineFee;
    var tdProceeds = 0;
    if (opt.td) { tdProceeds = D.TIME_DEPOSIT.amount + tdEarlyInterest(); base[2] += tdProceeds; }

    var bal = new Float64Array(N * H), payDays = {}, factorInterest = 0, nudgeHits = 0;
    FLOWS.recv.forEach(function (r) { payDays[r.no] = new Float64Array(N); });
    var flow = new Float64Array(H);
    for (var p = 0; p < N; p++) {
      flow.set(base);
      // 客戶甲的平移：同一條路徑內所有發票共用（買方政策是共同衝擊）
      var common = {}; for (var cid in shift) common[cid] = shift[cid] * Math.exp(cfg.shockSd != null ? cfg.shockSd * normal(rng) : MODEL.shockSd * normal(rng));
      var nudged = opt.nudge && rng() < R.earlyPayAcceptProb; if (nudged) nudgeHits++;
      for (var k = 0; k < FLOWS.recv.length; k++) {
        var r = FLOWS.recv[k];
        var h = HISTORY[r.cust]; var d0 = h[Math.floor(rng() * h.length)];
        var pd = Math.round(r.due + d0 + common[r.cust]);
        if (pd < 1) pd = 1 + Math.floor(rng() * 3); // 已逾期 → 近日入帳
        var amt = r.amt;
        if (nudged && (r.no === 'DEMO-1023' || r.no === 'DEMO-1024')) { pd = 14; amt = r.amt * (1 - R.earlyPayDiscount); }
        payDays[r.no][p] = pd;
        if (factorSet[r.no]) {
          var adv = r.amt * R.factoringAdvance, intr = adv * R.factoringAnnual * Math.max(0, pd - 3) / 365;
          factorInterest += intr / N;
          if (pd < H) flow[pd] += r.amt - adv - intr; // 尾款扣息後入帳
          continue;
        }
        if (pd < H) flow[pd] += amt;
      }
      // 貨到付款（每週五）與雜支（每週一）
      for (var d = 0; d < H; d++) {
        var wd = weekday(d);
        if (wd === 5) flow[d] += Math.max(0, D.COD_WEEKLY.mean + D.COD_WEEKLY.sd * normal(rng));
        if (wd === 1) flow[d] -= Math.max(0, D.MISC_WEEKLY.mean + D.MISC_WEEKLY.sd * normal(rng));
      }
      var b = B0, off = p * H;
      for (d = 0; d < H; d++) { b += flow[d]; bal[off + d] = b; }
    }
    // 分位數
    var p10 = new Float64Array(H), p50 = new Float64Array(H), p90 = new Float64Array(H), pNeg = new Float64Array(H), pBuf = new Float64Array(H);
    var col = new Float64Array(N);
    for (d = 0; d < H; d++) {
      var neg = 0, bb = 0;
      for (p = 0; p < N; p++) { var v = bal[p * H + d]; col[p] = v; if (v < 0) neg++; if (v < buffer) bb++; }
      col.sort(); p10[d] = pct(col, 0.1); p50[d] = pct(col, 0.5); p90[d] = pct(col, 0.9);
      pNeg[d] = neg / N; pBuf[d] = bb / N;
    }
    // 所需金額：讓餘額不低於安全水位所需的資金，取 90 分位（壞情況也夠）
    var need = new Float64Array(N), anyNeg = 0;
    for (p = 0; p < N; p++) {
      var mn = Infinity; for (d = 0; d < H; d++) { var x = bal[p * H + d]; if (x < mn) mn = x; }
      need[p] = Math.max(0, buffer - mn); if (mn < 0) anyNeg++;
    }
    need.sort();
    var keys = D.KEY_DATES.map(function (k) { var i = dayIdx(k.date); return { date: k.date, label: k.label, day: i, pNeg: pNeg[i], pBuf: pBuf[i], p50: p50[i], p10: p10[i] }; });
    var medPay = {}; for (var no in payDays) { var arr = Array.prototype.slice.call(payDays[no]).sort(function (a, b) { return a - b; }); medPay[no] = arr[Math.floor(arr.length / 2)]; }
    var firstRisk = -1; for (d = 0; d < H; d++) if (pNeg[d] >= 0.5) { firstRisk = d; break; }
    var worstKey = keys.reduce(function (a, k) { return k.pNeg > a.pNeg ? k : a; }, keys[0]);
    return {
      N: N, H: H, B0: B0, buffer: buffer, p10: p10, p50: p50, p90: p90, pNeg: pNeg, pBuf: pBuf, keys: keys, worstKey: worstKey,
      needP90: pct(need, 0.9), needP50: pct(need, 0.5), pAnyNeg: anyNeg / N, firstRiskDay: firstRisk, medPay: medPay, shift: shift,
      factor: { face: factorFace, advance: advance, fee: factorFee, interest: factorInterest }, tdProceeds: tdProceeds, nudgeRate: nudgeHits / N
    };
  }

  // Excel 基準：每張發票都在「到期日＋歷史平均延遲」入帳，不看任何外部訊號，單一條線
  function excelBaseline() {
    var H = D.SIM.horizonDays, flow = new Float64Array(H), out = new Float64Array(H);
    FLOWS.fixed.forEach(function (f) { if (f.day >= 0 && f.day < H) flow[f.day] += f.amt; });
    FLOWS.recv.forEach(function (r) {
      var h = HISTORY[r.cust], m = h.reduce(function (s, x) { return s + x; }, 0) / h.length;
      var pd = Math.max(1, Math.round(r.due + m)); if (pd < H) flow[pd] += r.amt;
    });
    for (var d = 0; d < H; d++) { if (weekday(d) === 5) flow[d] += D.COD_WEEKLY.mean; if (weekday(d) === 1) flow[d] -= D.MISC_WEEKLY.mean; }
    var b = startBalance(); for (d = 0; d < H; d++) { b += flow[d]; out[d] = b; }
    return out;
  }

  // 傳統做法何時才會發現：餘額「實際」跌破安全水位那天（用模擬中位數路徑近似）
  function naiveAlertDay(sim, keyDay) {
    for (var d = 0; d <= keyDay; d++) if (sim.p50[d] < sim.buffer) return d;
    return keyDay;
  }

  // ---------------- 4. 方案成本與排序 ----------------
  function tdElapsedDays(at) { return dayIdx(isoOf(at || 2)) - dayIdx(D.TIME_DEPOSIT.opened); }
  function tdEarlyInterest() {
    var td = D.TIME_DEPOSIT, days = tdElapsedDays(2);
    return Math.round(td.amount * td.earlyRate6m * td.earlyFactor * days / 365);
  }
  function tdLostInterest() {
    var td = D.TIME_DEPOSIT, days = tdElapsedDays(2);
    return Math.round(td.amount * td.rate * days / 365) - tdEarlyInterest();
  }

  function rankOptions(ctx) {
    // ctx: { z, eligible:[nos], need, baseSim }
    var R = D.RATES, need = ctx.need, z = ctx.z, key = dayIdx('2027-01-05');
    var eligible = ctx.eligible, opts = [];
    var paths = 3000;
    function run(opt) { return simulate({ z: z, paths: paths, seed: 77, opt: opt }); }
    // (a) 應收帳款承購（只用通過重複融資檢查的發票）
    // 只承購「足以覆蓋所需金額」的發票：由最晚到期的開始挑（最可能滑出 13 週的錢，最需要提前拿到）
    var pool = eligible.map(function (n) { return D.RECEIVABLES.filter(function (r) { return r.no === n; })[0]; })
      .sort(function (a, b) { return a.due > b.due ? -1 : 1; });
    var pick = [], face = 0;
    for (var i = 0; i < pool.length && face * R.factoringAdvance < need; i++) { pick.push(pool[i].no); face += pool[i].amt; }
    var sF = run({ factor: { nos: pick } });
    var lastPay = Math.max.apply(null, pick.map(function (n) { return sF.medPay[n] || 60; }));
    var faceF = sF.factor.face;
    opts.push({ id: 'factor', kind: 'bank', name: '應收帳款承購（客戶甲 ' + pick.length + ' 張發票）', invoices: pick, amount: sF.factor.advance,
      cost: Math.round(sF.factor.fee + sF.factor.interest), costNote: '手續費 ' + fmtNT(sF.factor.fee) + ' ＋ 預估利息 ' + fmtNT(Math.round(sF.factor.interest)) + '（依模擬的實際付款日計息）',
      sim: sF, risk: '低', riskNote: '以客戶甲應收帳款為還款來源；已排除已承購發票', detail: '預支發票面額 ' + Math.round(R.factoringAdvance * 100) + '%：' + fmtNT(faceF) + ' × ' + R.factoringAdvance + ' = ' + fmtNT(sF.factor.advance) });
    // (b) 短期週轉金
    var lineAmt = Math.ceil(need / 100000) * 100000, hold = Math.max(30, lastPay - 2);
    var sL = run({ line: { amt: lineAmt } });
    opts.push({ id: 'line', kind: 'bank', name: '動用短期週轉金額度', amount: lineAmt,
      cost: Math.round(R.lineFee + lineAmt * R.lineAnnual * hold / 365), costNote: '開辦費 ' + fmtNT(R.lineFee) + ' ＋ 利息 ' + hold + ' 天', sim: sL, risk: '中', riskNote: '佔用授信額度；需另行審核', detail: '借 ' + fmtNT(lineAmt) + '，預計於客戶甲付款後償還' });
    // (c) 定存解約
    var sT = run({ td: true });
    opts.push({ id: 'td', kind: 'self', name: '解約示範銀行定存', amount: D.TIME_DEPOSIT.amount,
      cost: tdLostInterest(), costNote: '少拿的利息（未滿期按 6 個月利率 8 折計）', sim: sT, risk: '中', riskNote: '金額不足以覆蓋缺口；並失去公司唯一準備金', detail: '定存 ' + fmtNT(D.TIME_DEPOSIT.amount) + '，已存 ' + tdElapsedDays(2) + ' 天' });
    // (d) 非銀行：禮貌催收＋提前付款折扣
    var sN = run({ nudge: true });
    var nudgeFace = 540000 + 610000;
    opts.push({ id: 'nudge', kind: 'nonbank', name: '向客戶甲提出 2% 提前付款折扣（DEMO-1023、1024）', amount: nudgeFace,
      cost: Math.round(nudgeFace * R.earlyPayDiscount * R.earlyPayAcceptProb), costNote: '期望成本＝折扣 ' + fmtNT(Math.round(nudgeFace * R.earlyPayDiscount)) + ' × 接受機率 ' + Math.round(R.earlyPayAcceptProb * 100) + '%（假設）', sim: sN, risk: '高（可能無效）', riskNote: '客戶不一定接受；不佔用授信', detail: '非銀行方案，與本行商品用同一把成本尺排序' });
    // (e) 參考基準：民間借貸
    var months = hold / 30;
    var informal = { id: 'informal', kind: 'benchmark', name: '對照：民間借貸 / 向親友週轉', amount: lineAmt,
      cost: Math.round(lineAmt * R.informalMonthly * months), costNote: '月息 ' + (R.informalMonthly * 100).toFixed(1) + '% × ' + months.toFixed(1) + ' 個月（示意）', risk: '高', riskNote: '不列入建議，只作比較' };
    // (f) 僅供參考：延後付款給供應商乙 → 不排序
    var info = { id: 'delay', kind: 'info', name: '延後支付供應商乙貨款', cost: null, risk: '—', riskNote: '可能違反合約、傷害供應關係；系統不建議、不排序，僅提醒您與供應商溝通' };

    opts.forEach(function (o) {
      var k = o.sim.keys.filter(function (x) { return x.day === key; })[0];
      o.pNegKey = k.pNeg; o.pAnyNeg = o.sim.pAnyNeg; o.covers = o.amount >= need && o.sim.pAnyNeg < 0.1;
    });
    // 排序規則（公開、可稽核）：先看「能否讓 13 週內透支機率 < 10%」，再看 NT$ 成本；不看商品是不是本行的
    opts.sort(function (a, b) { if (a.covers !== b.covers) return a.covers ? -1 : 1; return a.cost - b.cost; });
    opts.forEach(function (o, i) { o.rank = i + 1; });
    return { ranked: opts, informal: informal, info: info, need: need, hold: hold, rule: '排序規則：① 能否把 13 週內透支機率壓到 10% 以下 ② NT$ 成本由低到高。規則不讀取「商品所屬機構」欄位。' };
  }

  // ---------------- 5. SHA-256（WebCrypto，非安全環境時用純 JS 後備）----------------
  function utf8(s) { return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s) : Buffer.from(s, 'utf8'); }
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }
  var subtle = (typeof crypto !== 'undefined' && crypto.subtle) ? crypto.subtle : null;
  function sha256js(bytes) {
    var K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    var H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    var l = bytes.length, withPad = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(withPad);
    m.set(bytes); m[l] = 0x80; var bits = l * 8; for (var i = 0; i < 4; i++) m[withPad - 1 - i] = (bits >>> (8 * i)) & 0xff;
    var w = new Uint32Array(64);
    for (var o = 0; o < withPad; o += 64) {
      for (i = 0; i < 16; i++) w[i] = (m[o + 4 * i] << 24) | (m[o + 4 * i + 1] << 16) | (m[o + 4 * i + 2] << 8) | m[o + 4 * i + 3];
      for (i = 16; i < 64; i++) {
        var s0 = ((w[i-15] >>> 7) | (w[i-15] << 25)) ^ ((w[i-15] >>> 18) | (w[i-15] << 14)) ^ (w[i-15] >>> 3);
        var s1 = ((w[i-2] >>> 17) | (w[i-2] << 15)) ^ ((w[i-2] >>> 19) | (w[i-2] << 13)) ^ (w[i-2] >>> 10);
        w[i] = (w[i-16] + s0 + w[i-7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (i = 0; i < 64; i++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var out = new Uint8Array(32); for (i = 0; i < 8; i++) { out[4*i] = H[i] >>> 24; out[4*i+1] = (H[i] >>> 16) & 255; out[4*i+2] = (H[i] >>> 8) & 255; out[4*i+3] = H[i] & 255; }
    return out;
  }
  function sha256Hex(str) {
    var bytes = utf8(str);
    if (subtle) return subtle.digest('SHA-256', bytes).then(hex);
    return Promise.resolve(hex(sha256js(bytes)));
  }

  // ---------------- 5b. 重複融資檢查 ----------------
  var SELLER = 'DEMO-12xxxxx8', BUYER = { A: 'DEMO-87xxxxx1', B: 'DEMO-53xxxxx4' };
  function invoiceFingerprint(inv) { return sha256Hex([SELLER, BUYER[inv.cust] || 'DEMO-00xxxxx0', inv.no, inv.amt, inv.issue].join('|')); }
  var REGISTRY = null; // Map fingerprint -> {pledgedAt, date}
  function buildRegistry() {
    if (REGISTRY) return Promise.resolve(REGISTRY);
    var map = {};
    return Promise.all(D.PLEDGE_REGISTRY_SOURCE.map(function (s) {
      var inv = D.RECEIVABLES.filter(function (r) { return r.no === s.no; })[0] || { no: s.no, cust: 'A', amt: 312000, issue: '2026-03-02' };
      return invoiceFingerprint(inv).then(function (fp) { map[fp] = s; });
    })).then(function () { REGISTRY = map; return map; });
  }
  function duplicateGuard(nos) {
    return buildRegistry().then(function (reg) {
      return Promise.all(nos.map(function (no) {
        var inv = D.RECEIVABLES.filter(function (r) { return r.no === no; })[0];
        return invoiceFingerprint(inv).then(function (fp) {
          var hit = reg[fp], status = D.EINVOICE_STATUS[no] || '查無';
          return { no: no, amt: inv.amt, due: inv.due, fp: fp, einvoice: status, pledged: hit || null, ok: !hit && status === '有效' };
        });
      }));
    });
  }

  // ---------------- 6. LLM 數字驗證器 ----------------
  // 把文字中的日期（m/d）與數字（含千分位、小數、萬/億/%）抽出，逐一比對 facts 允許清單
  function extractTokens(text) {
    var toks = [], t = String(text);
    t = t.replace(/(\d{1,2})\/(\d{1,2})/g, function (_, a, b) { toks.push({ kind: 'date', raw: a + '/' + b, norm: (+a) + '/' + (+b) }); return ' '; });
    t = t.replace(/DEMO-\d+/g, function (s) { toks.push({ kind: 'id', raw: s, norm: s }); return ' '; });
    var re = /(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?/g, m;
    while ((m = re.exec(t))) { var raw = m[0]; toks.push({ kind: 'num', raw: raw, norm: String(parseFloat(raw.replace(/,/g, ''))) }); }
    return toks;
  }
  function allowedFromFacts(facts) {
    var set = {};
    Object.keys(facts).forEach(function (k) { extractTokens(String(facts[k])).forEach(function (tk) { set[tk.kind + ':' + tk.norm] = k; }); });
    return set;
  }
  function validateNumbers(text, facts) {
    var allow = allowedFromFacts(facts), toks = extractTokens(text);
    var results = toks.map(function (tk) { var src = allow[tk.kind + ':' + tk.norm]; return { tok: tk.raw, kind: tk.kind, ok: !!src, fact: src || null }; });
    return { ok: results.every(function (r) { return r.ok; }), results: results, rejected: results.filter(function (r) { return !r.ok; }) };
  }

  // ---------------- 7. 資料護照（簽章、到期、撤回）----------------
  function b64u(bytes) {
    var s = ''; var u = new Uint8Array(bytes); for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    var b = typeof btoa !== 'undefined' ? btoa(s) : Buffer.from(s, 'binary').toString('base64');
    return b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64uStr(str) { return b64u(utf8(str)); }
  function b64uDecode(s) {
    s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '=';
    var bin = typeof atob !== 'undefined' ? atob(s) : Buffer.from(s, 'base64').toString('binary');
    var u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u;
  }
  function utf8Decode(u) { return typeof TextDecoder !== 'undefined' ? new TextDecoder().decode(u) : Buffer.from(u).toString('utf8'); }
  var KEYS = null;
  function genKeys() {
    if (KEYS) return Promise.resolve(KEYS);
    if (!subtle) {
      // 非安全環境（例如用區網 IP 開啟）：以 HMAC-SHA256（純 JS）示意，UI 會標明
      var secret = 'demo-hmac-' + Math.random().toString(36).slice(2);
      KEYS = { alg: 'HS256（後備）', hmac: secret };
      return Promise.resolve(KEYS);
    }
    return subtle.generateKey({ name: 'Ed25519' }, false, ['sign', 'verify']).then(function (k) {
      KEYS = { alg: 'EdDSA', pair: k, params: { name: 'Ed25519' } }; return KEYS;
    }).catch(function () {
      return subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']).then(function (k) {
        KEYS = { alg: 'ES256', pair: k, params: { name: 'ECDSA', hash: 'SHA-256' } }; return KEYS;
      });
    });
  }
  function hmacJs(key, msg) {
    var bk = utf8(key); if (bk.length > 64) bk = sha256js(bk);
    var k = new Uint8Array(64); k.set(bk);
    var ipad = new Uint8Array(64), opad = new Uint8Array(64);
    for (var i = 0; i < 64; i++) { ipad[i] = k[i] ^ 0x36; opad[i] = k[i] ^ 0x5c; }
    var m = utf8(msg), inner = new Uint8Array(64 + m.length); inner.set(ipad); inner.set(m, 64);
    var ih = sha256js(inner), outer = new Uint8Array(96); outer.set(opad); outer.set(ih, 64);
    return sha256js(outer);
  }
  function signPassport(payload) {
    return genKeys().then(function (K) {
      var header = { alg: K.alg, typ: 'JWT', kid: 'owner-' + D.SME.id };
      var input = b64uStr(JSON.stringify(header)) + '.' + b64uStr(JSON.stringify(payload));
      if (K.hmac) return input + '.' + b64u(hmacJs(K.hmac, input));
      return subtle.sign(K.params, K.pair.privateKey, utf8(input)).then(function (sig) { return input + '.' + b64u(sig); });
    });
  }
  var REVOKED = {};
  function verifyPassport(token, nowMs) {
    var parts = String(token || '').split('.');
    if (parts.length !== 3) return Promise.resolve({ ok: false, reason: '格式錯誤' });
    var payload; try { payload = JSON.parse(utf8Decode(b64uDecode(parts[1]))); } catch (e) { return Promise.resolve({ ok: false, reason: '無法解析' }); }
    var input = parts[0] + '.' + parts[1];
    var sigCheck = KEYS.hmac ? Promise.resolve(b64u(hmacJs(KEYS.hmac, input)) === parts[2])
      : subtle.verify(KEYS.params, KEYS.pair.publicKey, b64uDecode(parts[2]), utf8(input));
    return sigCheck.then(function (sigOk) {
      if (!sigOk) return { ok: false, reason: '簽章不符', payload: payload };
      if (REVOKED[payload.jti]) return { ok: false, reason: 'revoked', payload: payload, revokedAt: REVOKED[payload.jti] };
      if ((nowMs || Date.now()) > payload.exp * 1000) return { ok: false, reason: 'expired', payload: payload };
      return { ok: true, payload: payload, alg: KEYS.alg };
    });
  }
  function revokePassport(jti) { REVOKED[jti] = new Date().toISOString(); }

  // ---------------- 8. 稽核紀錄（雜湊鏈）----------------
  var AUDIT = [], AQ = Promise.resolve(), ZERO = new Array(65).join('0');
  // 依序計算雜湊：每筆的 prev 一定是前一筆「已算好」的 hash（避免非同步競態）
  function audit(actor, action, detail) {
    var entry = { ts: new Date().toISOString(), actor: actor, action: action, detail: detail || '', prev: null, hash: null };
    AUDIT.push(entry);
    AQ = AQ.then(function () {
      var i = AUDIT.indexOf(entry); if (i < 0) return;
      entry.prev = i > 0 ? AUDIT[i - 1].hash : ZERO;
      return sha256Hex(entry.prev + JSON.stringify([entry.ts, actor, action, entry.detail])).then(function (h) { entry.hash = h; });
    });
    return AQ.then(function () { return entry; });
  }
  function verifyAudit() {
    return AQ.then(function () {
      var chain = Promise.resolve(true), prev = ZERO;
      AUDIT.forEach(function (e) {
        chain = chain.then(function (ok) {
          if (!ok || e.prev !== prev) return false;
          return sha256Hex(prev + JSON.stringify([e.ts, e.actor, e.action, e.detail])).then(function (h) { prev = e.hash; return h === e.hash; });
        });
      });
      return chain;
    });
  }
  function resetAudit() { AUDIT.length = 0; }

  // ---------------- RM 組合曝險熱圖 ----------------
  function portfolio(zByAnchor) {
    var rng = mulberry32(4242), rows = [];
    D.SME_NAMES.forEach(function (nm, i) {
      var outflow = Math.round((1.2 + rng() * 4.8) * 1e6 / 1e4) * 1e4, exp = {};
      if (i === 0) {
        exp = { A: D.RECEIVABLES.filter(function (r) { return r.cust === 'A'; }).reduce(function (s, r) { return s + r.amt; }, 0),
                B: D.RECEIVABLES.filter(function (r) { return r.cust === 'B'; }).reduce(function (s, r) { return s + r.amt; }, 0) };
        outflow = 2795000;
      } else {
        var k = 1 + Math.floor(rng() * 3), ids = ['A', 'B', 'C', 'D', 'E'];
        for (var j = 0; j < k; j++) { var a = ids[Math.floor(rng() * ids.length)]; exp[a] = (exp[a] || 0) + Math.round((0.3 + rng() * 2.4) * outflow / 1e4) * 1e4; }
      }
      var cells = {}, score = 0;
      Object.keys(exp).forEach(function (a) {
        var sev = Math.max(0, -(zByAnchor[a] || 0) - MODEL.theta);
        var s = exp[a] / outflow * sev; cells[a] = { exp: exp[a], sev: sev, score: s }; score += s;
      });
      rows.push({ id: 'DEMO-' + ('000' + (i + 1)).slice(-4), name: 'DEMO-' + nm, outflow: outflow, cells: cells, score: score });
    });
    rows.sort(function (a, b) { return b.score - a.score || (b.cells.A ? b.cells.A.exp : 0) - (a.cells.A ? a.cells.A.exp : 0); });
    return rows;
  }

  // ---------------- 格式 ----------------
  function fmtNT(n) { n = Math.round(n); return 'NT$' + n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  function fmtWan(n) { var w = n / 10000; return (Math.abs(w) >= 100 ? Math.round(w) : Math.round(w * 10) / 10) + ' 萬'; }
  function fmtPct(x, dp) { return (x * 100).toFixed(dp == null ? 0 : dp) + '%'; }

  var CP = {
    D: D, MODEL: MODEL, HISTORY: HISTORY, FLOWS: FLOWS, mulberry32: mulberry32, normal: normal,
    dayIdx: dayIdx, isoOf: isoOf, md: md, weekday: weekday, startBalance: startBalance,
    signal: signal, r3: r3, delayShift: delayShift, simulate: simulate, excelBaseline: excelBaseline, naiveAlertDay: naiveAlertDay,
    rankOptions: rankOptions, tdLostInterest: tdLostInterest, tdEarlyInterest: tdEarlyInterest, tdElapsedDays: tdElapsedDays,
    sha256Hex: sha256Hex, sha256js: sha256js, hasSubtle: !!subtle, duplicateGuard: duplicateGuard,
    extractTokens: extractTokens, validateNumbers: validateNumbers,
    genKeys: genKeys, signPassport: signPassport, verifyPassport: verifyPassport, revokePassport: revokePassport,
    audit: audit, AUDIT: AUDIT, verifyAudit: verifyAudit, resetAudit: resetAudit, portfolio: portfolio,
    fmtNT: fmtNT, fmtWan: fmtWan, fmtPct: fmtPct
  };
  root.CP = CP;
  if (typeof module !== 'undefined' && module.exports) module.exports = CP;
})(typeof window !== 'undefined' ? window : globalThis);
