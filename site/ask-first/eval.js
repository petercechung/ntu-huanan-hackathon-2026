/* 先問一句 — 合成評估：期望資訊增益（EIG）提問 vs 固定「關懷提問單」順序
 * 注意：資料由同一團隊依規則產生，數字偏樂觀，只用來示範方法與比較兩種提問策略。
 */
(function (root) {
  'use strict';
  var D = root.AF_DATA, AF = root.AF, S = D.EVAL_SPEC;

  function rng(seed) { var a = seed >>> 0; return function () { a = (a + 0x6D2B79F5) | 0; var t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function pick(r, arr) { return arr[Math.floor(r() * arr.length)]; }

  // 產生一個合成案件：情境 + 第一句筆記 + 每一題的「真實回答」（事先抽好，兩種策略看到同一組回答）
  function makeCase(r, truth, i, lie) {
    var benign = truth === 'benign';
    var note = benign ? D.EVAL_SPEC.notes.benign[i % D.EVAL_SPEC.notes.benign.length] : pick(r, S.notes[truth]);
    var amount = Math.round((30 + r() * 120)) * 10000;
    var docsInNote = /訂購單|報價單/.test(note);
    var companyPayee = benign ? r() < 0.75 : r() < 0.08;
    var cash = !benign && truth === 'invest' && r() < 0.4;
    var persona = {
      id: 'syn' + i, call: '您', age: r() < (benign ? 0.45 : 0.6) ? 65 + Math.floor(r() * 15) : 40 + Math.floor(r() * 24),
      amount: amount, depositTotal: r() < 0.6 ? amount : 0, median12m: 20000 + Math.floor(r() * 60000),
      tdEarly: r() < (benign ? 0.35 : 0.6), cash: cash,
      payee: cash ? null : {
        tier: r() < 0.3 ? 'A' : 'B', type: companyPayee ? 'company' : 'individual', addedToday: r() < (benign ? 0.5 : 0.85),
        alertHit: !benign && r() < 0.1,
        tierA: companyPayee ? { ageDays: benign ? 400 + Math.floor(r() * 3000) : 20, fanIn: 0 } : { ageDays: benign ? 300 + Math.floor(r() * 2000) : 5 + Math.floor(r() * 40), fanIn: benign ? 0 : Math.floor(r() * 7) }
      }
    };
    var answers = {};
    D.QUESTIONS.forEach(function (q) {
      var py = S.worldYes[truth][q.id];
      if (!benign && S.admitQs.indexOf(q.id) >= 0) py *= (1 - lie);   // 被教唆者會否認
      if (benign && q.id === 'q_doc' && docsInNote) py = 0.95;
      var u = r();
      answers[q.id] = u < py ? 'yes' : (u < py + 0.08 ? 'unsure' : 'no');
    });
    return { truth: truth, persona: persona, note: '客戶說：' + note.replace(/^客戶(說|要)?/, ''), answers: answers };
  }

  function runPolicy(c, policy, maxQ) {
    var st = { persona: c.persona, notes: [c.note], answers: {}, asked: [], ageWeight: 0.5, payeeTier: null };
    var r = AF.assess(st), n = 0;
    var full = policy === 'full';
    if (full) maxQ = D.STATIC_ORDER.length;
    while ((full || !r.decision) && n < maxQ) {
      var qid;
      if (policy === 'eig') qid = r.next.q.id;
      else qid = D.STATIC_ORDER.filter(function (x) { return st.asked.indexOf(x) < 0; })[0];
      st.asked.push(qid); st.answers[qid] = c.answers[qid]; n++;
      r = AF.assess(st);
    }
    var flagged = r.S >= 1.5; // 暫緩或聯絡 → 交給人覆核
    return { n: n, flagged: flagged, S: r.S, decided: !!r.decision };
  }

  function run(opts) {
    opts = opts || {}; var seed = opts.seed || 2026, lie = opts.lie == null ? 0.4 : opts.lie, maxQ = opts.maxQ || 6;
    var r = rng(seed), cases = [];
    ['police', 'invest', 'install', 'romance'].forEach(function (t) { for (var k = 0; k < 5; k++) cases.push(makeCase(r, t, cases.length, lie)); });
    for (var k = 0; k < 10; k++) cases.push(makeCase(r, 'benign', k, lie));
    function agg(policy) {
      var res = cases.map(function (c) { var o = runPolicy(c, policy, maxQ); o.truth = c.truth; return o; });
      var sc = res.filter(function (x) { return x.truth !== 'benign'; }), bn = res.filter(function (x) { return x.truth === 'benign'; });
      var mean = function (a) { return a.reduce(function (s, x) { return s + x.n; }, 0) / (a.length || 1); };
      var byT = {}; ['police', 'invest', 'install', 'romance'].forEach(function (t) { var a = sc.filter(function (x) { return x.truth === t; }); byT[t] = a.filter(function (x) { return x.flagged; }).length / a.length; });
      return {
        recall: sc.filter(function (x) { return x.flagged; }).length / sc.length,
        falseAlarm: bn.filter(function (x) { return x.flagged; }).length / bn.length,
        qScam: mean(sc), qBenign: mean(bn), qAll: mean(res),
        undecided: res.filter(function (x) { return !x.decided; }).length / res.length,
        byTyp: byT, rows: res
      };
    }
    return { n: cases.length, nScam: 20, nBenign: 10, lie: lie, seed: seed, maxQ: maxQ, eig: agg('eig'), sheet: agg('static'), full: agg('full'), cases: cases };
  }

  root.AF_EVAL = { run: run };
})(typeof window !== 'undefined' ? window : globalThis);
