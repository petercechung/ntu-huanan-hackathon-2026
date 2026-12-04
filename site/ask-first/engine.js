/* 先問一句 Ask-First — 決定性核心邏輯（真的實作，不是假的）
 * 1. 證據累積：情境指標 + 詞庫 + 「被教過的答案」相似度 + 故事 vs 金流矛盾 + 提問回答 → 各樣態 log-odds
 * 2. 風險等級：S = log( Σ 詐騙樣態後驗 / 正常後驗 )，切成 觀察/關懷/暫緩/聯絡（不是機率）
 * 3. 下一題：對樣態後驗做「期望資訊增益」(Bayesian active questioning)
 * 4. 165 公告引用：字元 2-gram TF-IDF 檢索 + 樣態加權
 * 5. 個資遮蔽、1 RPS token bucket、HMAC 案件碼、SHA-256 雜湊鏈稽核紀錄
 */
(function (root) {
  'use strict';
  var D = root.AF_DATA;
  var HYP = D.HYP, NH = HYP.length;

  // ---------- 小工具 ----------
  function zeros() { var a = []; for (var i = 0; i < NH; i++) a.push(0); return a; }
  function addTo(a, b, k) { k = k == null ? 1 : k; for (var i = 0; i < NH; i++) a[i] += b[i] * k; return a; }
  function lse(arr) { var m = Math.max.apply(null, arr); var s = 0; arr.forEach(function (x) { s += Math.exp(x - m); }); return m + Math.log(s); }
  function round(x, d) { var p = Math.pow(10, d || 1); return Math.round(x * p) / p; }
  function fmtNT(n) { return 'NT$' + Math.round(n).toLocaleString('en-US'); }

  // ---------- 字元 n-gram TF-IDF ----------
  function clean(s) { return String(s).replace(/[\s，。、「」『』！？：；（）()\-—…,.!?:;"'“”]/g, ''); }
  function ngrams(s, n) {
    s = clean(s); var out = [];
    for (var k = 1; k <= n; k++) for (var i = 0; i + k <= s.length; i++) out.push(s.substr(i, k));
    return out;
  }
  function TfIdf(docs) {
    var self = this; this.df = {}; this.N = docs.length;
    docs.forEach(function (d) { var seen = {}; ngrams(d, 2).forEach(function (g) { if (!seen[g]) { seen[g] = 1; self.df[g] = (self.df[g] || 0) + 1; } }); });
    this.vecs = docs.map(function (d) { return self.vec(d); });
  }
  TfIdf.prototype.vec = function (s) {
    var tf = {}, self = this; ngrams(s, 2).forEach(function (g) { tf[g] = (tf[g] || 0) + 1; });
    var v = {}, norm = 0;
    Object.keys(tf).forEach(function (g) {
      var idf = Math.log((self.N + 1) / ((self.df[g] || 0) + 1)) + 1;
      var w = (1 + Math.log(tf[g])) * idf * (g.length === 1 ? 0.35 : 1); v[g] = w; norm += w * w;
    });
    norm = Math.sqrt(norm) || 1; Object.keys(v).forEach(function (g) { v[g] /= norm; }); return v;
  };
  TfIdf.cos = function (a, b) { var s = 0; Object.keys(a).forEach(function (g) { if (b[g]) s += a[g] * b[g]; }); return s; };

  var scriptIndex = new TfIdf(D.SCRIPT_LINES.concat(D.SPECIFIC_LINES));
  var noticeIndex = new TfIdf(D.NOTICES.map(function (n) { return n.title + n.body; }));

  // ---------- 個資遮蔽（送 LLM 前一律在本機處理） ----------
  function maskPII(text) {
    return String(text)
      .replace(/[A-Z][12]\d{8}/g, '[身分證已遮蔽]')
      .replace(/09\d{2}-?\d{3}-?\d{3}/g, '[手機已遮蔽]')
      .replace(/\d{3,4}-\d{3,8}-\d{2,8}|\d{10,16}/g, '[帳號已遮蔽]');
  }

  // ---------- 詞庫比對 ----------
  function lexHits(text) {
    var hits = [];
    D.LEXICON.forEach(function (r) {
      var re = new RegExp(r.re, 'g'), m;
      while ((m = re.exec(text))) {
        var before = text.slice(Math.max(0, m.index - 3), m.index);
        var negated = r.negatedBy ? new RegExp(r.negatedBy).test(m[0] + '|' + before) : false;
        hits.push({ rule: r, start: m.index, end: m.index + m[0].length, text: m[0], negated: negated });
        if (m[0].length === 0) re.lastIndex++;
      }
    });
    return hits;
  }
  function purposeOf(text) {
    var best = null;
    D.PURPOSES.forEach(function (p) {
      var m = new RegExp(p.re).exec(text);
      if (m && (!best || m.index < best.idx)) best = { p: p, idx: m.index, text: m[0] };
    });
    return best;
  }
  // 給 UI 標色用：回傳 [{text, cls}] 片段
  function highlight(text) {
    var marks = [];
    lexHits(text).forEach(function (h) { marks.push({ s: h.start, e: h.end, cls: h.negated ? 'neutral' : h.rule.cls }); });
    D.PURPOSES.forEach(function (p) { var re = new RegExp(p.re, 'g'), m; while ((m = re.exec(text))) marks.push({ s: m.index, e: m.index + m[0].length, cls: 'purpose' }); });
    marks.sort(function (a, b) { return a.s - b.s || b.e - a.e; });
    var out = [], pos = 0;
    marks.forEach(function (mk) { if (mk.s < pos) return; if (mk.s > pos) out.push({ text: text.slice(pos, mk.s) }); out.push({ text: text.slice(mk.s, mk.e), cls: mk.cls }); pos = mk.e; });
    if (pos < text.length) out.push({ text: text.slice(pos) });
    return out;
  }

  // ---------- 情境（交易前）指標 ----------
  function contextEvidence(p, opts) {
    var ev = [], R = D.CONTEXT_RULES;
    function add(id, k, detail) { ev.push({ id: id, source: '情境', label: R[id].label, detail: detail || '', w: R[id].w.map(function (x) { return x * (k == null ? 1 : k); }) }); }
    if (p.age >= 65 && opts.ageWeight > 0) add('age65', opts.ageWeight, '權重 ' + Math.round(opts.ageWeight * 100) + '%');
    if (p.tdEarly) add('tdEarly');
    var ratio = p.median12m ? p.amount / p.median12m : 0;
    if (ratio >= 20) add('amountSpike', 1, '約 ' + Math.round(ratio) + ' 倍');
    if (p.cash && p.amount >= 500000) add('cashLarge', 1, fmtNT(p.amount));
    var py = p.payee;
    if (py) {
      if (py.addedToday) add('payeeNew');
      if (py.type === 'individual' && p.amount >= 500000) add('toIndividual');
      if (py.alertHit) add('alertHit');
      var tier = opts.payeeTier || py.tier;
      if (tier === 'A' && py.tierA) {
        if (py.tierA.ageDays < 30) add('newAccount', 1, '開戶 ' + py.tierA.ageDays + ' 天');
        if (py.tierA.fanIn >= 3) add('fanIn', 1, py.tierA.fanIn + ' 個不相關帳戶');
        if (py.type === 'company' && py.tierA.ageDays > 365) add('establishedCompany', 1, '往來約 ' + Math.round(py.tierA.ageDays / 365) + ' 年');
      }
    }
    return ev;
  }

  // ---------- 「被教過的答案」 ----------
  function coachedScore(notes) {
    var best = { sim: 0, line: '', spec: 0, note: '' };
    notes.forEach(function (n) {
      var t = n.replace(/^客戶(說|提到)[：:]?/, '');
      var v = scriptIndex.vec(t), sims = scriptIndex.vecs.map(function (x) { return TfIdf.cos(v, x); });
      var ns = D.SCRIPT_LINES.length, sMax = 0, sLine = '', spMax = 0;
      for (var i = 0; i < sims.length; i++) { if (i < ns) { if (sims[i] > sMax) { sMax = sims[i]; sLine = D.SCRIPT_LINES[i]; } } else if (sims[i] > spMax) spMax = sims[i]; }
      if (sMax - spMax > best.sim - best.spec) best = { sim: sMax, line: sLine, spec: spMax, note: n };
    });
    best.fired = best.sim >= 0.40 && best.sim - best.spec >= 0.10;
    return best;
  }

  // ---------- 故事 vs 金流矛盾 ----------
  function contradictions(p, notesText, purpose, answers, opts) {
    var out = [], py = p.payee; if (!purpose) return out;
    var pl = purpose.p.label, tier = (opts.payeeTier || (py && py.tier));
    if (py && purpose.p.expect === 'company' && py.type === 'individual')
      out.push({ id: 'c_type', claim: '說要「' + pl + '」', fact: '收款人是個人戶，不是公司或行號', w: [0, 1.2, 1.0, 0.6, 0.8, 0.9] });
    if (p.depositTotal && p.amount >= 0.9 * p.depositTotal && purpose.p.id === 'renovation')
      out.push({ id: 'c_all', claim: '「' + pl + '」一次付清', fact: '金額等於整筆定存，且為平常匯款的 ' + Math.round(p.amount / p.median12m) + ' 倍', w: [0, 0.5, 0.5, 0.3, 0.4, 0.4] });
    if (py && tier === 'A' && py.tierA && py.tierA.ageDays < 30 && purpose.p.expect === 'company')
      out.push({ id: 'c_new', claim: '說是長期配合的「' + pl + '」對象', fact: '收款帳戶開戶僅 ' + py.tierA.ageDays + ' 天，且有 ' + py.tierA.fanIn + ' 個不相關帳戶匯入', w: [0, 0.8, 0.8, 0.5, 0.6, 0.6] });
    if (purpose.p.id === 'invest' && (!py || py.type === 'individual'))
      out.push({ id: 'c_inv', claim: '說是「投資」', fact: p.cash ? '要領大額現金，不是匯到持牌證券／投信' : '收款人是個人戶，不是持牌機構', w: [0, 0.3, 1.4, 0.2, 0.3, 0.8] });
    if (answers.q_doc === 'no' && purpose.p.docs)
      out.push({ id: 'c_doc', claim: '說要「' + pl + '」', fact: '拿不出' + purpose.p.docs, w: zeros(), counted: true });
    if (answers.q_family === 'no' && p.amount >= 500000)
      out.push({ id: 'c_fam', claim: '一次動用 ' + fmtNT(p.amount), fact: '家人不知道這筆錢的用途', w: zeros(), counted: true });
    return out;
  }
  function consistency(p, purpose, opts) {
    var py = p.payee; if (!purpose || !py) return null;
    var tier = opts.payeeTier || py.tier;
    if (purpose.p.expect === 'company' && py.type === 'company' && tier === 'A' && py.tierA && py.tierA.ageDays > 365)
      return { label: '用途「' + purpose.p.label + '」與收款人（長期營業公司戶）一致', w: [0, -0.3, -0.3, -0.2, -0.3, -0.3] };
    return null;
  }

  // ---------- 問題概似 ----------
  var QMAP = {}; D.QUESTIONS.forEach(function (q) { QMAP[q.id] = q; });
  function ansLik(q, a) {
    return HYP.map(function (h, i) {
      var y = q.yes[i], u = q.unsure[i];
      return a === 'yes' ? y : a === 'unsure' ? u : Math.max(0.01, 1 - y - u);
    });
  }
  function ansEvidence(qid, a) {
    var L = ansLik(QMAP[qid], a); return L.map(function (x) { return Math.log(x / L[0]); });
  }

  // ---------- 後驗、分數、等級 ----------
  var LOGPRIOR = HYP.map(function (h) { return Math.log(D.PRIOR[h]); });
  function scoreFromW(W) {
    var logs = LOGPRIOR.map(function (lp, i) { return lp + W[i]; });
    var Z = lse(logs), post = logs.map(function (x) { return Math.exp(x - Z); });
    var S = lse(logs.slice(1)) - logs[0];
    var L = logs.map(function (x) { return x - logs[0]; });
    return { logs: logs, post: post, S: S, L: L };
  }
  function tierOf(S) { var t = D.TIERS[0]; D.TIERS.forEach(function (x) { if (S >= x.min) t = x; }); return t; }
  function entropy(p) { var h = 0; p.forEach(function (x) { if (x > 1e-12) h -= x * Math.log2(x); }); return h; }

  // 目標變數：「詐騙 vs 正常」（決策要的就是這個），再加一小部分樣態資訊（讓行員知道是哪一種）
  var EIG_TYPO_WEIGHT = 0.15;
  function binH(post) { var ps = 1 - post[0]; return entropy([post[0], ps]); }
  function eigRank(W, asked) {
    var base = scoreFromW(W), H0b = binH(base.post), H0 = entropy(base.post), out = [];
    D.QUESTIONS.forEach(function (q) {
      if (asked.indexOf(q.id) >= 0) return;
      var expB = 0, expT = 0;
      ['yes', 'no', 'unsure'].forEach(function (a) {
        var lik = ansLik(q, a), pa = 0; for (var i = 0; i < NH; i++) pa += base.post[i] * lik[i];
        if (pa <= 0) return;
        var post = base.post.map(function (x, i) { return x * lik[i] / pa; });
        expB += pa * binH(post); expT += pa * entropy(post);
      });
      var igB = H0b - expB, igT = H0 - expT;
      out.push({ q: q, eig: igB + EIG_TYPO_WEIGHT * igT, igBin: igB, igTyp: igT });
    });
    out.sort(function (a, b) { return b.eig - a.eig; });
    return out;
  }

  // ---------- 主流程：評估一個臨櫃案件 ----------
  // state: { persona, notes:[str], answers:{qid:a}, asked:[qid], ageWeight, payeeTier }
  function assess(st) {
    var p = st.persona, opts = { ageWeight: st.ageWeight, payeeTier: st.payeeTier };
    var ev = contextEvidence(p, opts);
    var notesText = st.notes.join('｜');
    // 詞庫：同一規則只計一次
    var seen = {}, lexList = [];
    st.notes.forEach(function (n) {
      lexHits(n).forEach(function (h) {
        if (h.negated || seen[h.rule.id]) return; seen[h.rule.id] = 1;
        lexList.push(h);
        ev.push({ id: h.rule.id, source: '話術', label: h.rule.label, detail: '「' + h.text + '」', w: h.rule.w.slice() });
      });
    });
    var coached = coachedScore(st.notes);
    if (coached.fired) {
      var k = Math.min(1, coached.sim + 0.2);
      ev.push({ id: 'coached', source: '像被教過', label: '說法與 165 常見教唆說詞相似', detail: '相似度 ' + coached.sim.toFixed(2) + '（像「' + coached.line + '」）', w: [0, 1.0, 0.8, 0.5, 0.6, 0.7].map(function (x) { return x * k; }) });
    }
    var purpose = purposeOf(notesText);
    var contra = contradictions(p, notesText, purpose, st.answers, opts);
    contra.forEach(function (c) { if (!c.counted) ev.push({ id: c.id, source: '矛盾', label: c.claim + ' ↔ ' + c.fact, detail: '', w: c.w }); });
    var cons = consistency(p, purpose, opts);
    if (cons) ev.push({ id: 'consistent', source: '一致', label: cons.label, detail: '', w: cons.w });
    st.asked.forEach(function (qid) {
      var a = st.answers[qid]; if (!a) return;
      ev.push({ id: 'ans_' + qid, source: '提問', label: QMAP[qid].intent + '：' + ({ yes: '是', no: '否', unsure: '不確定／拒答' })[a], detail: '', w: ansEvidence(qid, a) });
    });

    var W = zeros(); ev.forEach(function (e) { addTo(W, e.w); });
    var sc = scoreFromW(W);
    // 各證據的「留一法」貢獻（拿掉它，S 會掉多少）
    ev.forEach(function (e) { var W2 = W.slice(); addTo(W2, e.w, -1); e.contrib = sc.S - scoreFromW(W2).S; });
    ev.sort(function (a, b) { return Math.abs(b.contrib) - Math.abs(a.contrib); });

    var tier = tierOf(sc.S);
    var answered = st.asked.filter(function (q) { return st.answers[q]; }).length;
    var decision = sc.S >= 3.5 ? 'contact' : (sc.S < -1.0 && answered >= 2 ? 'release' : null);
    var ranking = eigRank(W, st.asked);
    var next = decision ? null : (ranking[0] || null);

    // 主要樣態
    var top = 1; for (var i = 2; i < NH; i++) if (sc.L[i] > sc.L[top]) top = i;
    var topTyp = HYP[top];
    // 165 公告引用（TF-IDF + 樣態加權）；沒有話術證據時不硬引
    var cite = null;
    var scamSignals = ev.filter(function (e) { return (e.source === '話術' || e.source === '像被教過' || e.source === '矛盾') && e.contrib > 0; });
    if (scamSignals.length) {
      var q = notesText + scamSignals.map(function (e) { return e.label; }).join(''), qv = noticeIndex.vec(q);
      var best = -1, bi = -1;
      D.NOTICES.forEach(function (n, j) { var s = TfIdf.cos(qv, noticeIndex.vecs[j]) + (n.typ === topTyp ? 0.25 : 0); if (s > best) { best = s; bi = j; } });
      cite = { notice: D.NOTICES[bi], score: best };
    }
    return {
      evidence: ev, W: W, S: sc.S, L: sc.L, post: sc.post, tier: tier, decision: decision,
      ranking: ranking, next: next, topTyp: topTyp, purpose: purpose, contradictions: contra,
      consistency: cons, coached: coached, cite: cite, lexList: lexList, answered: answered
    };
  }

  // ---------- LLM（模擬）：prompt 組裝 + 預錄回應 ----------
  var SYSTEM_PROMPT = '你是銀行臨櫃「關懷提問」助理，只提供建議，不做決定。\n' +
    '請用台灣口語、溫和、不指控的語氣，產生行員可以直接說出口的一句話。\n' +
    '不得要求客戶提供任何個資；不得宣稱客戶一定被騙。\n' +
    '只輸出 JSON：{"sentence":..., "face_saving":..., "contradiction":..., "cite":...}';
  function buildPrompt(st, r) {
    var p = st.persona;
    var payload = {
      customer: { age_band: p.age >= 65 ? '65+' : '18-64', request: p.request, amount_band: p.amount >= 1000000 ? '100萬以上' : '50-100萬' },
      payee: p.payee ? { tier: st.payeeTier || p.payee.tier, type: p.payee.type === 'individual' ? '個人戶' : '公司戶', added_today: p.payee.addedToday, shared_alert_list: p.payee.alertHit ? '命中' : '未命中' } : '現金提領',
      teller_notes: st.notes.slice(-4).map(maskPII),
      fired_markers: r.evidence.filter(function (e) { return e.contrib > 0.05; }).slice(0, 6).map(function (e) { return e.label; }),
      risk_level: r.tier.name, top_typology: D.HYP_LABEL[r.topTyp],
      contradictions: r.contradictions.map(function (c) { return c.claim + ' ↔ ' + c.fact; }),
      next_question_intent: r.next ? r.next.q.intent : (r.decision === 'contact' ? '請客戶與家人確認、暫緩交易' : '可放行，致謝'),
      cite_candidate: r.cite ? r.cite.notice.id + ' ' + r.cite.notice.title : null
    };
    return { system: SYSTEM_PROMPT, user: JSON.stringify(payload, null, 2) };
  }
  function fill(s, st, r) {
    var pp = r.purpose ? r.purpose.p : null;
    return s.replace(/\{call\}/g, st.persona.call).replace(/\{purpose\}/g, pp ? pp.label : '這筆款項')
      .replace(/\{docs\}/g, pp && pp.docs ? pp.docs : '合約或單據');
  }
  function cannedResponse(st, r) {
    var C = D.LLM_CANNED, base;
    if (r.decision === 'contact') base = C.byEscalation[r.topTyp] || C.byEscalation.police;
    else if (r.decision === 'release') base = { sentence: '謝謝' + st.persona.call + '配合，資料都確認好了，我馬上幫您辦理。', face: '剛剛多問幾句是規定，辛苦您了。' };
    else if (r.next) base = C.byQuestion[r.next.q.id];
    else base = { sentence: '我們再確認一下細節。', face: '' };
    var c0 = r.contradictions.filter(function (c) { return !c.counted; })[0] || r.contradictions[0];
    return {
      sentence: fill(base.sentence, st, r), face_saving: base.face,
      contradiction: c0 ? c0.claim + '，但' + c0.fact + '。' : null,
      cite: r.cite ? r.cite.notice.id : null
    };
  }

  // ---------- 1 RPS token bucket（Bedrock 上限 1 req/s，留 5% 餘裕） ----------
  function TokenBucket(intervalMs) { this.interval = intervalMs || 1050; this.next = 0; }
  TokenBucket.prototype.take = function (now) { now = now || Date.now(); var wait = Math.max(0, this.next - now); this.next = Math.max(now, this.next) + this.interval; return wait; };

  // ---------- 密碼學：SHA-256 / HMAC（WebCrypto，無法使用時用純 JS 備援） ----------
  var enc = function (s) { return new TextEncoder().encode(s); };
  function hex(buf) { return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }
  var subtle = (root.crypto && root.crypto.subtle) || null;
  // 純 JS SHA-256（備援；file:// 在少數瀏覽器沒有 SubtleCrypto）
  function sha256js(bytes) {
    var K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
    var H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    var l = bytes.length, nb = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(nb); m.set(bytes); m[l] = 0x80;
    var bits = l * 8; for (var i = 0; i < 8; i++) m[nb - 1 - i] = (bits / Math.pow(2, 8 * i)) & 0xff;
    var w = new Array(64);
    for (var o = 0; o < nb; o += 64) {
      for (var t = 0; t < 16; t++) w[t] = (m[o + 4 * t] << 24) | (m[o + 4 * t + 1] << 16) | (m[o + 4 * t + 2] << 8) | m[o + 4 * t + 3];
      for (t = 16; t < 64; t++) {
        var x = w[t - 15], y = w[t - 2];
        var s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
        var s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
      }
      var a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (t = 0; t < 64; t++) {
        var S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        var ch = (e & f) ^ (~e & g), t1 = (h + S1 + ch + K[t] + w[t]) | 0;
        var S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        var mj = (a & b) ^ (a & c) ^ (b & c), t2 = (S0 + mj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
      H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
    }
    var out = new Uint8Array(32); for (i = 0; i < 8; i++) { out[4 * i] = H[i] >>> 24; out[4 * i + 1] = (H[i] >>> 16) & 255; out[4 * i + 2] = (H[i] >>> 8) & 255; out[4 * i + 3] = H[i] & 255; }
    return out;
  }
  function hmacjs(key, msg) {
    if (key.length > 64) key = sha256js(key);
    var k = new Uint8Array(64); k.set(key);
    var ip = new Uint8Array(64 + msg.length), op = new Uint8Array(64 + 32);
    for (var i = 0; i < 64; i++) { ip[i] = k[i] ^ 0x36; op[i] = k[i] ^ 0x5c; }
    ip.set(msg, 64); op.set(sha256js(ip), 64); return sha256js(op);
  }
  var cryptoMode = subtle ? 'WebCrypto SubtleCrypto' : '純 JS 備援';
  function sha256Hex(str) {
    if (subtle) return subtle.digest('SHA-256', enc(str)).then(hex).catch(function () { cryptoMode = '純 JS 備援'; return hex(sha256js(enc(str))); });
    return Promise.resolve(hex(sha256js(enc(str))));
  }
  function hmacBytes(keyBytes, msg) {
    if (subtle) return subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
      .then(function (k) { return subtle.sign('HMAC', k, enc(msg)); }).then(function (b) { return new Uint8Array(b); })
      .catch(function () { cryptoMode = '純 JS 備援'; return hmacjs(keyBytes, enc(msg)); });
    return Promise.resolve(hmacjs(keyBytes, enc(msg)));
  }
  // 案件碼：HMAC-SHA256(銀行金鑰, 案件ID) → RFC 4226 動態截斷 → 6 位數
  function caseCode(keyBytes, caseId) {
    return hmacBytes(keyBytes, caseId).then(function (h) {
      var o = h[h.length - 1] & 0x0f;
      var bin = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
      return ('000000' + (bin % 1000000)).slice(-6);
    });
  }

  // ---------- 雜湊鏈稽核紀錄 ----------
  function AuditLog() { this.entries = []; this.tail = Promise.resolve(); }
  // 依序計算雜湊：每筆的 prevHash 一定是上一筆算完的 hash
  AuditLog.prototype.append = function (actor, action, detail) {
    var self = this, e = { seq: this.entries.length + 1, ts: new Date().toISOString(), actor: actor, action: action, detail: detail || {} };
    this.entries.push(e);
    this.tail = this.tail.then(function () {
      var i = self.entries.indexOf(e);
      e.prevHash = i > 0 ? self.entries[i - 1].hash : '0'.repeat(64);
      return sha256Hex(canon(e)).then(function (h) { e.hash = h; return e; });
    });
    return this.tail;
  };
  function canon(e) { return JSON.stringify({ seq: e.seq, ts: e.ts, actor: e.actor, action: e.action, detail: e.detail, prevHash: e.prevHash }); }
  AuditLog.prototype.verify = function () {
    var self = this;
    return this.tail.then(function () { return self._verify(); });
  };
  AuditLog.prototype._verify = function () {
    var es = this.entries, i = 0, prev = '0'.repeat(64);
    function step() {
      if (i >= es.length) return Promise.resolve({ ok: true, n: es.length });
      var e = es[i];
      if (e.prevHash !== prev) return Promise.resolve({ ok: false, at: e.seq, why: 'prevHash 不連續' });
      return sha256Hex(canon(e)).then(function (h) {
        if (h !== e.hash) return { ok: false, at: e.seq, why: '內容被修改（雜湊不符）' };
        prev = e.hash; i++; return step();
      });
    }
    return step();
  };

  root.AF = {
    assess: assess, highlight: highlight, maskPII: maskPII, eigRank: eigRank, scoreFromW: scoreFromW, tierOf: tierOf,
    ansEvidence: ansEvidence, entropy: entropy, buildPrompt: buildPrompt, cannedResponse: cannedResponse,
    TokenBucket: TokenBucket, sha256Hex: sha256Hex, caseCode: caseCode, AuditLog: AuditLog, QMAP: QMAP,
    fmtNT: fmtNT, round: round, cryptoModeName: function () { return cryptoMode; }, _sha256js: sha256js, _hmacjs: hmacjs, _hex: hex
  };
})(typeof window !== 'undefined' ? window : globalThis);
