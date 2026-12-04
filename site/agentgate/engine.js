/* AgentGate 核心邏輯（純 JS，無 DOM 依賴）。
 * - SHA-256（同步 JS 實作，供 content-digest 與雜湊鏈稽核）
 * - Agent 請求簽章：WebCrypto Ed25519（不支援時退回 ECDSA P-256；非安全環境退回 HMAC 並清楚標示）
 * - 用途模型：宣告用途 → 呼叫轉移機率（Markov），以 surprise(bits) 計算用途漂移
 * - 行為基線：z-score
 * - 決定性政策引擎 decide()：回傳 allow / flag / step_up / hold / deny + reason codes
 * - 雜湊鏈稽核
 * 明天可直接移植成 Python decision service（POST /decide）。 */
(function (root) {
  'use strict';
  var D = root.AG_DATA;

  // ================= SHA-256（FIPS 180-4）=================
  var K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);

  function utf8(str) { return new TextEncoder().encode(str); }

  function sha256(bytes) {
    if (typeof bytes === 'string') bytes = utf8(bytes);
    var l = bytes.length, bitLen = l * 8;
    var n = ((l + 9 + 63) >> 6) << 6;
    var m = new Uint8Array(n); m.set(bytes); m[l] = 0x80;
    var dv = new DataView(m.buffer);
    dv.setUint32(n - 4, bitLen >>> 0); dv.setUint32(n - 8, Math.floor(bitLen / 4294967296));
    var H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    var W = new Uint32Array(64);
    for (var off = 0; off < n; off += 64) {
      for (var t = 0; t < 16; t++) W[t] = dv.getUint32(off + t * 4);
      for (t = 16; t < 64; t++) {
        var x = W[t - 15], y = W[t - 2];
        var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
        var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
        W[t] = (W[t - 16] + s0 + W[t - 7] + s1) >>> 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (t = 0; t < 64; t++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ (~e & g);
        var t1 = (h + S1 + ch + K[t] + W[t]) >>> 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var mj = (a & b) ^ (a & c) ^ (b & c);
        var t2 = (S0 + mj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    var out = new Uint8Array(32), odv = new DataView(out.buffer);
    for (var i = 0; i < 8; i++) odv.setUint32(i * 4, H[i]);
    return out;
  }
  function hex(bytes) { var s = ''; for (var i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16); return s; }
  function b64(bytes) {
    var s = ''; for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return (typeof btoa !== 'undefined') ? btoa(s) : Buffer.from(bytes).toString('base64');
  }
  function sha256hex(x) { return hex(sha256(x)); }

  function hmac(key, msg) {
    if (typeof msg === 'string') msg = utf8(msg);
    var k = key.length > 64 ? sha256(key) : key;
    var kp = new Uint8Array(64); kp.set(k);
    var ip = new Uint8Array(64 + msg.length), op = new Uint8Array(64 + 32);
    for (var i = 0; i < 64; i++) { ip[i] = kp[i] ^ 0x36; op[i] = kp[i] ^ 0x5c; }
    ip.set(msg, 64); op.set(sha256(ip), 64);
    return sha256(op);
  }

  // ================= 簽章（WebCrypto）=================
  var subtle = (root.crypto && root.crypto.subtle) ? root.crypto.subtle : null;
  var Sig = {
    alg: null, // 'Ed25519' | 'ECDSA-P256' | 'HMAC-SHA256'
    algLabel: '',
    init: async function () {
      if (subtle) {
        try {
          var kp = await subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
          var s = await subtle.sign({ name: 'Ed25519' }, kp.privateKey, utf8('probe'));
          if (s) { Sig.alg = 'Ed25519'; Sig.algLabel = 'Ed25519（WebCrypto）'; return; }
        } catch (e) { /* fall through */ }
        try {
          await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
          Sig.alg = 'ECDSA-P256'; Sig.algLabel = 'ECDSA P-256（WebCrypto；此瀏覽器不支援 Ed25519）'; return;
        } catch (e) { /* fall through */ }
      }
      Sig.alg = 'HMAC-SHA256'; Sig.algLabel = 'HMAC-SHA256（非安全環境退回模式，非公鑰簽章）';
    },
    keyPair: async function () {
      if (Sig.alg === 'Ed25519') return subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
      if (Sig.alg === 'ECDSA-P256') return subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      var k = new Uint8Array(32);
      if (root.crypto && root.crypto.getRandomValues) root.crypto.getRandomValues(k);
      else for (var i = 0; i < 32; i++) k[i] = Math.floor(Math.random() * 256);
      return { privateKey: k, publicKey: k };
    },
    sign: async function (priv, msg) {
      var m = utf8(msg);
      if (Sig.alg === 'Ed25519') return new Uint8Array(await subtle.sign({ name: 'Ed25519' }, priv, m));
      if (Sig.alg === 'ECDSA-P256') return new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, m));
      return hmac(priv, m);
    },
    verify: async function (pub, sig, msg) {
      var m = utf8(msg);
      if (Sig.alg === 'Ed25519') return subtle.verify({ name: 'Ed25519' }, pub, sig, m);
      if (Sig.alg === 'ECDSA-P256') return subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, sig, m);
      var exp = hmac(pub, m); if (exp.length !== sig.length) return false;
      var diff = 0; for (var i = 0; i < exp.length; i++) diff |= exp[i] ^ sig[i]; return diff === 0;
    },
    fingerprint: async function (pub) {
      var raw;
      if (Sig.alg === 'HMAC-SHA256') raw = pub;
      else raw = new Uint8Array(await subtle.exportKey(Sig.alg === 'Ed25519' ? 'raw' : 'spki', pub));
      var h = sha256hex(raw);
      return h.slice(0, 4) + ':' + h.slice(4, 8) + ':' + h.slice(8, 12) + ':' + h.slice(12, 16);
    }
  };

  // RFC 9421 子集：簽章基底字串
  function signatureBase(req) {
    var body = req.body || '';
    var digest = 'sha-256=:' + b64(sha256(body)) + ':';
    var params = '("@method" "@path" "content-digest" "x-agent-id" "authorization");created=' + req.created + ';keyid="' + req.keyid + '"';
    var base =
      '"@method": ' + req.method + '\n' +
      '"@path": ' + req.path.split('?')[0] + '\n' +
      '"content-digest": ' + digest + '\n' +
      '"x-agent-id": ' + req.agentId + '\n' +
      '"authorization": Bearer ' + req.token + '\n' +
      '"@signature-params": ' + params;
    return { base: base, digest: digest, params: params };
  }

  // ================= 用途模型（Markov）=================
  var ALPHA = 0.02;
  function nextDist(purpose, prev) {
    var prof = D.PURPOSE_PROFILES[purpose];
    // 用途語法中沒有定義的狀態（例如 PAY_NEW）之後，回到「工作階段開始」的預期，避免離題後機率變均勻
    var row = (prof && (prof.rows[prev] || prof.rows.START)) || {};
    var S = D.STATES.length - 1; // 可轉移目標（不含 START）
    var sum = 0, k;
    for (k in row) sum += row[k];
    var denom = sum + ALPHA * S, out = [];
    D.STATES.forEach(function (s) {
      if (s === 'START') return;
      out.push({ state: s, p: ((row[s] || 0) + ALPHA) / denom });
    });
    out.sort(function (a, b) { return b.p - a.p; });
    return out;
  }
  function prob(purpose, prev, next) {
    var d = nextDist(purpose, prev);
    for (var i = 0; i < d.length; i++) if (d[i].state === next) return d[i].p;
    return 0;
  }
  function stepScore(bits) { return clamp((bits - 2) / 7, 0, 1); }
  function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }

  // ================= 執行期狀態 =================
  var SESSION_GAP = 120; // 秒；閒置超過即視為新工作階段
  function newState(agents) {
    var rt = {};
    agents.forEach(function (a) {
      rt[a.id] = {
        revoked: false, prev: 'START', lastTs: -1e9, windowScores: [], history: [],
        dailyActual: 0, dailyBaseline: 0, writeTimes: [], stepupPending: null, heldQueue: []
      };
    });
    return { rt: rt, seq: 0 };
  }

  var WRITE = { PAY_BILLER: 1, PAY_OWN: 1, PAY_KNOWN: 1, PAY_NEW: 1, TOPUP: 1 };
  var SCOPE_NEED = {
    LIST_ACC: ['accounts.read', 'accounts.read:*'], BAL: ['balances.read', 'accounts.read', 'accounts.read:*'],
    TXN: ['transactions.read'], TXN_BULK: ['transactions.read'], BILLS: ['bills.read'],
    PAYEES: ['accounts.read', 'accounts.read:*'],
    PAY_OWN: ['transfers.own', 'payments.transfer'], PAY_BILLER: ['payments.transfer'],
    PAY_KNOWN: ['payments.transfer'], PAY_NEW: ['payments.transfer'], TOPUP: ['payments.transfer']
  };
  var SEV = { ALLOW: 0, FLAG: 1, STEP_UP: 2, HOLD: 3, DENY: 4 };
  var DECISION_LABEL = { ALLOW: '放行', FLAG: '放行＋標記', STEP_UP: '暫停・請客戶確認', HOLD: '暫停', DENY: '拒絕' };

  function hourOf(ts) {
    var start = new Date(D.CLOCK_START);
    return new Date(start.getTime() + ts * 1000).getHours();
  }

  function legacyCheck(agent, rtA, req, dailySoFar) {
    // 「既有控制」＝ 每筆／每日金額上限、頻率、夜間新收款人、警示帳戶（不含用途與行為）
    var hits = [];
    if (!WRITE[req.cls]) return { pass: true, hits: hits, detail: '讀取呼叫，不適用金額規則' };
    var payee = D.PAYEES[req.payee] || {};
    var m = agent.mandate || {};
    if (m.perTxn && req.amount > m.perTxn) hits.push({ code: 'CAP_PER_TXN', sev: 'HOLD', text: '超過單筆上限 NT$' + fmt(m.perTxn) });
    if (m.daily && dailySoFar + req.amount > m.daily) hits.push({ code: 'CAP_DAILY', sev: 'HOLD', text: '超過每日上限 NT$' + fmt(m.daily) });
    if (m.payeeTypes && m.payeeTypes.indexOf(payee.type) < 0 && payee.type !== 'blocklisted') hits.push({ code: 'MANDATE_PAYEE', sev: 'DENY', text: '收款對象類型不在委託範圍' });
    var win = D.LEGACY.velocityWindowMin * 60;
    var recent = rtA.writeTimes.filter(function (t) { return req.ts - t <= win; }).length + 1;
    if (recent > D.LEGACY.velocityWrites) hits.push({ code: 'VELOCITY', sev: 'STEP_UP', text: D.LEGACY.velocityWindowMin + ' 分鐘內第 ' + recent + ' 筆轉帳' });
    var h = hourOf(req.ts);
    if (h >= D.LEGACY.nightStart && h < D.LEGACY.nightEnd && payee.type === 'new') hits.push({ code: 'NIGHT_NEW_PAYEE', sev: 'STEP_UP', text: '夜間轉帳給新收款人' });
    if (D.BLOCKLIST.indexOf(payee.acct) >= 0) hits.push({ code: 'BLOCKLIST', sev: 'HOLD', text: '收款帳戶在警示清單' });
    var detail = hits.length ? hits.map(function (x) { return x.text; }).join('；') :
      'NT$' + fmt(req.amount) + ' ≤ 單筆 NT$' + fmt(m.perTxn || 0) + '；當日累計 NT$' + fmt(dailySoFar + req.amount) + ' ≤ NT$' + fmt(m.daily || 0) +
      '；' + D.LEGACY.velocityWindowMin + ' 分鐘內第 ' + recent + ' 筆；' + (h >= 6 ? '白天' : '夜間') + '；非警示帳戶';
    return { pass: hits.length === 0, hits: hits, detail: detail };
  }

  function behaviour(agent, rtA, req) {
    var b = agent.baseline;
    var win = rtA.history.filter(function (c) { return req.ts - c.ts <= 600; }).concat([req]);
    var readsLastMin = win.filter(function (c) { return !WRITE[c.cls] && req.ts - c.ts <= 60; }).length;
    var writes = win.filter(function (c) { return WRITE[c.cls]; }).length;
    var mm = /months=(\d+)/.exec(req.path || '');
    var months = mm ? +mm[1] : 0;
    var feats = [
      { key: 'readsPerMin', label: '每分鐘讀取數', x: readsLastMin },
      { key: 'monthsRead', label: '單次讀取月數', x: months },
      { key: 'writeRatio', label: '寫入比例（10 分鐘）', x: +(writes / win.length).toFixed(2) }
    ];
    var maxZ = 0, top = null;
    feats.forEach(function (f) {
      var bb = b[f.key]; f.z = (f.x - bb.mean) / (bb.std || 1); f.mean = bb.mean;
      if (f.key === 'monthsRead' && !mm) f.z = 0;
      if (f.z > maxZ) { maxZ = f.z; top = f; }
    });
    return { feats: feats, maxZ: maxZ, top: top, score: clamp((maxZ - 3) / 6, 0, 1) };
  }

  // ================= 核心：decide()（純函式，不改狀態）=================
  function decide(state, agent, req) {
    var t0 = now();
    var rtA = state.rt[agent.id];
    var reasons = [];
    var out = { agentId: agent.id, cls: req.cls, isWrite: !!WRITE[req.cls], amount: req.amount || 0, ts: req.ts };

    // 1) 簽章
    out.sigOk = req.sigOk !== false;
    // 2) 撤銷
    // 3) OAuth scope（靜態）
    var granted = agent.granted || [];
    var need = SCOPE_NEED[req.cls] || [];
    var scopeOk = need.some(function (s) { return granted.indexOf(s) >= 0; });
    out.oauth = { pass: scopeOk, detail: scopeOk ? ('需要 ' + need.filter(function (s) { return granted.indexOf(s) >= 0; })[0] + '，已授權') : ('需要 ' + need.join(' 或 ') + '，未授權') };

    // 4) 既有規則：分別以「實際」與「基準世界」的當日累計計算
    out.legacy = legacyCheck(agent, rtA, req, rtA.dailyActual);
    out.legacyBaseline = legacyCheck(agent, rtA, req, rtA.dailyBaseline);
    out.baselineWouldAllow = out.sigOk && scopeOk && out.legacyBaseline.pass;

    // 5) 用途漂移
    var prev = (req.ts - rtA.lastTs > SESSION_GAP) ? 'START' : rtA.prev;
    var p = prob(agent.purpose, prev, req.cls);
    var bits = -Math.log(p) / Math.LN2;
    var ss = stepScore(bits);
    var win = rtA.windowScores.slice(prev === 'START' ? rtA.windowScores.length : -3).concat([ss]);
    var mean = win.reduce(function (a, b) { return a + b; }, 0) / win.length;
    var drift = clamp(0.6 * ss + 0.4 * mean, 0, 1);
    out.purpose = { prev: prev, next: req.cls, p: p, bits: bits, step: ss, windowMean: mean, drift: drift, dist: nextDist(agent.purpose, prev).slice(0, 5) };

    // 6) 行為基線
    out.behaviour = behaviour(agent, rtA, req);
    out.risk = Math.max(drift, 0.8 * out.behaviour.score);

    // ===== 決策階梯 =====
    var decision = 'ALLOW', http = 200;
    function raise(d, code, text) { reasons.push({ code: code, sev: d, text: text }); if (SEV[d] > SEV[decision]) decision = d; }

    if (!out.sigOk) { raise('DENY', 'SIG_INVALID', '請求簽章與註冊公鑰不符（疑似 token 被盜後在其他裝置重放）'); http = 401; }
    else if (rtA.revoked) { raise('DENY', 'TOKEN_REVOKED', '此 agent 的存取權已被客戶撤銷'); http = 401; }
    else if (!scopeOk) { raise('DENY', 'SCOPE_EXCEEDED', out.oauth.detail); http = 403; }
    else {
      out.legacy.hits.forEach(function (h) { raise(h.sev, h.code, h.text); });
      if (out.isWrite && rtA.stepupPending) raise('HOLD', 'STEPUP_PENDING', '同一 agent 有待客戶確認的交易，後續寫入先暫停');
      var T = D.THRESHOLDS;
      var driftText = '用途「' + agent.purposeText + '」下，「' + D.STATE_LABEL[prev] + '」之後出現「' + D.STATE_LABEL[req.cls] + '」的機率 P=' + fmtP(p);
      if (out.isWrite && out.risk >= T.writeStepUp) raise('STEP_UP', 'PURPOSE_DRIFT', driftText + '（漂移 ' + drift.toFixed(2) + '）');
      if (!out.isWrite && out.risk >= T.readFlag) {
        if (out.behaviour.score * 0.8 >= drift) raise('FLAG', 'BEHAVIOUR_ANOMALY', out.behaviour.top.label + ' = ' + out.behaviour.top.x + '（基線 ' + out.behaviour.top.mean + '，z=' + out.behaviour.top.z.toFixed(1) + '）');
        else raise('FLAG', 'PURPOSE_DRIFT', driftText);
      }
      if (decision === 'HOLD' || decision === 'STEP_UP') http = 202;
      if (decision === 'DENY') http = 403;
    }
    if (!reasons.length) reasons.push({ code: 'OK', sev: 'ALLOW', text: '符合授權範圍、委託上限與用途模型' });
    out.decision = decision; out.http = http; out.reasons = reasons;
    out.label = DECISION_LABEL[decision];
    out.agentgate = { pass: decision === 'ALLOW' || decision === 'FLAG', decision: decision };
    out.latencyMs = now() - t0;
    return out;
  }

  // 套用決策結果到狀態
  function commit(state, agent, req, res) {
    var rtA = state.rt[agent.id];
    state.seq++;
    res.seq = state.seq;
    if (res.http === 401 || res.http === 403) return res;
    var prev = res.purpose.prev;
    if (prev === 'START') rtA.windowScores = [];
    rtA.windowScores.push(res.purpose.step);
    rtA.prev = req.cls; rtA.lastTs = req.ts;
    rtA.history.push({ cls: req.cls, ts: req.ts, path: req.path });
    if (res.isWrite) {
      rtA.writeTimes.push(req.ts);
      if (res.baselineWouldAllow) rtA.dailyBaseline += req.amount;
      if (res.decision === 'ALLOW') rtA.dailyActual += req.amount;
      if (res.decision === 'STEP_UP' && !rtA.stepupPending) rtA.stepupPending = { req: req, res: res };
      else if (res.decision === 'HOLD' && rtA.stepupPending) rtA.heldQueue.push({ req: req, res: res });
    }
    return res;
  }

  // 客戶在手機上回覆 step-up
  function resolveStepUp(state, agent, approve) {
    var rtA = state.rt[agent.id];
    var items = [];
    if (rtA.stepupPending) items.push(rtA.stepupPending);
    items = items.concat(rtA.heldQueue);
    rtA.stepupPending = null; rtA.heldQueue = [];
    if (approve) {
      items.forEach(function (it) { rtA.dailyActual += it.req.amount; });
    } else {
      rtA.revoked = true;
    }
    return items;
  }

  // ================= 雜湊鏈稽核 =================
  function Audit() { this.items = []; }
  Audit.prototype.append = function (data) {
    var prev = this.items.length ? this.items[this.items.length - 1].hash : '0'.repeat(64);
    var body = JSON.stringify(data);
    var item = { i: this.items.length, data: data, body: body, prev: prev, hash: sha256hex(prev + body) };
    this.items.push(item); return item;
  };
  Audit.prototype.verify = function () {
    var prev = '0'.repeat(64);
    for (var i = 0; i < this.items.length; i++) {
      var it = this.items[i];
      var h = sha256hex(prev + JSON.stringify(it.data));
      if (it.prev !== prev || h !== it.hash) return { ok: false, brokenAt: i, n: this.items.length };
      prev = it.hash;
    }
    return { ok: true, n: this.items.length, head: prev };
  };

  // ================= 工具 =================
  function now() { return (root.performance && root.performance.now) ? root.performance.now() : Date.now(); }
  function fmt(n) { return Number(n || 0).toLocaleString('en-US'); }
  function fmtP(p) { return p < 0.01 ? p.toFixed(4) : p.toFixed(2); }

  root.AG = {
    sha256: sha256, sha256hex: sha256hex, hex: hex, b64: b64, hmac: hmac, utf8: utf8,
    Sig: Sig, signatureBase: signatureBase,
    nextDist: nextDist, prob: prob,
    newState: newState, decide: decide, commit: commit, resolveStepUp: resolveStepUp,
    Audit: Audit, WRITE: WRITE, SCOPE_NEED: SCOPE_NEED, DECISION_LABEL: DECISION_LABEL,
    hourOf: hourOf, fmt: fmt, fmtP: fmtP
  };
})(typeof window !== 'undefined' ? window : globalThis);
