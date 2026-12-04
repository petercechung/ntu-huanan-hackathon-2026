/* =====================================================================
 * 引擎驗證：15 個手算情境（金標準）＋ 隨機家族樹性質測試 ＋ 工具測試
 * 瀏覽器與 Node 都能跑：node tests.js
 * ===================================================================== */
(function (global) {
  'use strict';
  const E = global.HeirEngine || (typeof require !== 'undefined' ? require('./engine.js') : null);
  const T = '2026-06-08';      // 被繼承人死亡日
  const BEFORE = '2025-09-20'; // 早於 T
  const AFTER = '2026-09-02';  // 晚於 T

  // 小工具：用簡短描述建立家族圖
  function fam(spec) {
    const persons = {};
    const add = (id, o) => (persons[id] = Object.assign({ id, label: id, renounced: {}, lostRight: [], birth: '1970-01-01' }, o || {}));
    add('D', { isDecedent: true, birth: '1950-01-01', death: T, fatherId: 'F', motherId: 'M', spouseId: spec.spouse ? 'S' : null, will: spec.will || false });
    add('F', { birth: '1920-01-01', death: spec.parents >= 1 ? null : '2000-01-01', fatherId: 'GF', motherId: 'GM' });
    add('M', { birth: '1922-01-01', death: spec.parents >= 2 ? null : '2001-01-01' });
    add('GF', { birth: '1890-01-01', death: spec.gp >= 1 ? null : '1980-01-01' });
    add('GM', { birth: '1892-01-01', death: spec.gp >= 2 ? null : '1981-01-01' });
    if (spec.spouse) add('S', { birth: '1952-01-01', spouseId: 'D', death: spec.spouseDeath || null, renounced: spec.spouseRen ? { D: {} } : {} });
    for (let i = 0; i < (spec.sib || 0); i++) add('B' + i, { fatherId: 'F', motherId: 'M', birth: '1955-01-01' });
    (spec.kids || []).forEach((k) => {
      add(k.id, Object.assign({ fatherId: 'D', motherId: spec.spouse ? 'S' : null, birth: '1975-01-01' }, k.o || {}));
      if (k.ren) persons[k.id].renounced.D = { filed: k.filed || null };
      if (k.lost) persons[k.id].lostRight.push('D');
      (k.kids || []).forEach((kk) => {
        add(kk.id, Object.assign({ fatherId: k.id, birth: '2005-01-01' }, kk.o || {}));
        if (kk.ren) persons[kk.id].renounced.D = {};
        (kk.kids || []).forEach((k3) => add(k3.id, Object.assign({ fatherId: kk.id, birth: '2020-01-01' }, k3.o || {})));
      });
    });
    return { persons, caseDate: '2026-12-04' };
  }

  const SCENARIOS = [
    { name: '配偶＋2 名子女', g: () => fam({ spouse: 1, kids: [{ id: 'A' }, { id: 'B' }] }), want: { S: '1/3', A: '1/3', B: '1/3' } },
    { name: '配偶＋父母（無子女）', g: () => fam({ spouse: 1, parents: 2 }), want: { S: '1/2', F: '1/4', M: '1/4' } },
    { name: '配偶＋3 名兄弟姊妹', g: () => fam({ spouse: 1, sib: 3 }), want: { S: '1/2', B0: '1/6', B1: '1/6', B2: '1/6' } },
    { name: '配偶＋祖父（第四順序）', g: () => fam({ spouse: 1, gp: 1 }), want: { S: '2/3', GF: '1/3' } },
    { name: '只有配偶', g: () => fam({ spouse: 1 }), want: { S: '1' } },
    { name: '無配偶，3 名子女', g: () => fam({ kids: [{ id: 'A' }, { id: 'B' }, { id: 'C' }] }), want: { A: '1/3', B: '1/3', C: '1/3' } },
    {
      name: 'Demo：長子先死（代位）＋長女拋棄', g: () => fam({ spouse: 1, kids: [
        { id: 'Son', o: { death: BEFORE, spouseId: 'W' }, kids: [{ id: 'G1', o: { motherId: 'W' } }, { id: 'G2', o: { motherId: 'W' } }] },
        { id: 'Dau', ren: 1, kids: [{ id: 'DK' }] }] }), extra: (g) => { g.persons.W = { id: 'W', label: 'W', birth: '1978-01-01', spouseId: 'Son', renounced: {}, lostRight: [] }; },
      want: { S: '1/2', G1: '1/4', G2: '1/4' },
    },
    {
      name: 'Demo 反事實：長子後死（再轉繼承）', g: () => fam({ spouse: 1, kids: [
        { id: 'Son', o: { death: AFTER, spouseId: 'W' }, kids: [{ id: 'G1', o: { motherId: 'W' } }, { id: 'G2', o: { motherId: 'W' } }] },
        { id: 'Dau', ren: 1, kids: [{ id: 'DK' }] }] }), extra: (g) => { g.persons.W = { id: 'W', label: 'W', birth: '1978-01-01', spouseId: 'Son', renounced: {}, lostRight: [] }; },
      want: { S: '1/2', W: '1/6', G1: '1/6', G2: '1/6' },
    },
    { name: '拋棄者的子女不代位', g: () => fam({ spouse: 1, kids: [{ id: 'A' }, { id: 'B', ren: 1, kids: [{ id: 'B1' }, { id: 'B2' }] }] }), want: { S: '1/2', A: '1/2' } },
    { name: '子女全部拋棄 → 次親等按人數（1176 V）', g: () => fam({ spouse: 1, kids: [{ id: 'B', ren: 1, kids: [{ id: 'B1' }, { id: 'B2' }] }, { id: 'C', ren: 1, kids: [{ id: 'C1' }] }] }), want: { S: '1/4', B1: '1/4', B2: '1/4', C1: '1/4' } },
    { name: '喪失繼承權 → 可代位（1145＋1140）', g: () => fam({ kids: [{ id: 'A' }, { id: 'L', lost: 1, kids: [{ id: 'L1' }, { id: 'L2' }] }] }), want: { A: '1/2', L1: '1/4', L2: '1/4' } },
    { name: '多層代位（依股）', g: () => fam({ kids: [{ id: 'A' }, { id: 'B', o: { death: '2010-01-01' }, kids: [{ id: 'B1' }, { id: 'B2', o: { death: '2015-01-01' }, kids: [{ id: 'B2a' }, { id: 'B2b' }] }] }] }), want: { A: '1/2', B1: '1/4', B2a: '1/8', B2b: '1/8' } },
    { name: '有遺囑 → 不計算，轉人工', g: () => fam({ spouse: 1, will: true, kids: [{ id: 'A' }] }), guard: 'WILL' },
    { name: '同日死亡 → 轉人工（民法 11）', g: () => fam({ spouse: 1, spouseDeath: T, kids: [{ id: 'A' }] }), guard: 'SIMULTANEOUS' },
    { name: '子女拋棄且無孫 → 第二順序', g: () => fam({ spouse: 1, parents: 2, kids: [{ id: 'A', ren: 1 }] }), want: { S: '1/2', F: '1/4', M: '1/4' } },
  ];

  function runScenarios() {
    return SCENARIOS.map((s) => {
      const g = s.g(); if (s.extra) s.extra(g);
      const r = E.computeEstate(g, 'D');
      let pass, got;
      if (s.guard) { pass = r.status === 'guarded' && r.guards.some((x) => x.code === s.guard); got = r.guards.map((x) => x.code).join(',') || '（無）'; }
      else {
        const m = {}; r.heirs.forEach((h) => (m[h.id] = h.share.toString()));
        got = Object.entries(m).map(([k, v]) => k + ' ' + v).join('、');
        pass = r.status === 'ok' && Object.keys(m).length === Object.keys(s.want).length && Object.entries(s.want).every(([k, v]) => m[k] === v);
      }
      const want = s.guard ? '轉人工：' + s.guard : Object.entries(s.want).map(([k, v]) => k + ' ' + v).join('、');
      return { name: s.name, pass, want, got };
    });
  }

  /* ---------- 隨機家族樹（可重現：mulberry32 種子） ---------- */
  function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function randomFamily(rnd) {
    const ri = (n) => Math.floor(rnd() * n);
    const pick = (arr) => arr[ri(arr.length)];
    const persons = {}; let n = 0;
    const add = (o) => { const id = 'P' + (n++); persons[id] = Object.assign({ id, label: id, renounced: {}, lostRight: [] }, o); return id; };
    const dates = { before: ['2001-03-01', '2015-07-01', '2024-01-01'], after: ['2026-07-01', '2026-08-15', '2026-10-15'] };
    const status = () => pick(['alive', 'alive', 'alive', 'before', 'after', 'ren', 'lost']);
    const apply = (id, st) => {
      const p = persons[id];
      if (st === 'before') p.death = pick(dates.before);
      if (st === 'after') p.death = pick(dates.after);
      if (st === 'ren') p.renounced.D = { filed: pick(['2026-07-20', '2026-10-30']) };
      if (st === 'lost') p.lostRight.push('D');
    };
    persons.D = { id: 'D', label: 'D', isDecedent: true, birth: '1945-01-01', death: T, renounced: {}, lostRight: [], will: false };
    const F = add({ birth: '1915-01-01', death: rnd() < 0.7 ? '1999-01-01' : null });
    const M = add({ birth: '1918-01-01', death: rnd() < 0.7 ? '2003-01-01' : null });
    persons.D.fatherId = F; persons.D.motherId = M;
    const GF = add({ birth: '1890-01-01', death: rnd() < 0.85 ? '1970-01-01' : null }); persons[F].fatherId = GF;
    for (let i = ri(4); i > 0; i--) apply(add({ birth: '1950-01-01', fatherId: F, motherId: M }), pick(['alive', 'before', 'after', 'ren']));
    if (rnd() < 0.7) { const s = add({ birth: '1948-01-01', spouseId: 'D' }); persons.D.spouseId = s; persons.D.motherIdOfKids = s; apply(s, pick(['alive', 'alive', 'after', 'ren', 'before'])); }
    const mkDesc = (parentId, depth, born) => {
      for (let i = ri(depth === 1 ? 5 : 4); i > 0; i--) {
        const id = add({ birth: born, fatherId: parentId });
        apply(id, depth === 1 ? status() : pick(['alive', 'alive', 'before', 'ren', 'after']));
        if (persons[id].death && persons[id].death < T && depth < 3) { /* 先死者才有意義的下一代 */ }
        if (rnd() < 0.5) { const sp = add({ birth: born, spouseId: id }); persons[id].spouseId = sp; persons[id].motherIdOfKids = sp; if (rnd() < 0.2) persons[sp].death = '2026-11-20'; }
        if (depth < 3) mkDesc(id, depth + 1, depth === 1 ? '2000-01-01' : '2019-01-01');
      }
    };
    mkDesc('D', 1, '1972-01-01');
    // 讓配偶成為子女的母親（若有）
    for (const p of Object.values(persons)) if (p.fatherId && persons[p.fatherId] && persons[p.fatherId].motherIdOfKids) p.motherId = persons[p.fatherId].motherIdOfKids;
    return { persons, caseDate: '2026-12-04' };
  }

  function sumShares(r) { return r.heirs.reduce((a, h) => a.add(h.share), new E.Frac(0)); }

  function runProperty(N, seed) {
    const rnd = mulberry32(seed || 20261204);
    const stats = { n: N, ok: 0, guarded: 0, failures: [], rep: 0, retr: 0, ren5: 0, ren: 0, order: [0, 0, 0, 0, 0, 0], persons: 0, ms: 0 };
    const t0 = (typeof performance !== 'undefined' ? performance : Date).now();
    for (let i = 0; i < N; i++) {
      const g = randomFamily(rnd);
      stats.persons += Object.keys(g.persons).length;
      let r;
      try { r = E.computeEstate(g, 'D'); } catch (e) { stats.failures.push({ i, why: '例外：' + e.message }); continue; }
      if (r.status !== 'ok') { stats.guarded++; continue; }
      stats.ok++; stats.order[r.order]++;
      if (r.represented.length) stats.rep++;
      if (r.retransferred.length) stats.retr++;
      if (r.rulesFired.has('ren5')) stats.ren5++;
      if (r.renounced.length) stats.ren++;
      const fail = (why) => stats.failures.push({ i, why });
      // 性質 1：應繼分總和恰為 1
      if (!sumShares(r).eq(new E.Frac(1))) fail('應繼分總和 ≠ 1：' + sumShares(r));
      // 性質 2：每份 > 0
      if (r.heirs.some((h) => h.share.n <= 0n)) fail('出現非正數應繼分');
      // 性質 3：拋棄者不直接取得本遺產
      if (r.heirs.some((h) => h.basis !== 'retransfer' && g.persons[h.id].renounced.D)) fail('拋棄者仍取得應繼分');
      // 性質 4：拋棄者的子女不會「代位」拋棄者（1140 不適用於拋棄）
      if (r.heirs.some((h) => h.basis === 'representation' && h.path.slice(0, -1).some((x) => g.persons[x].renounced.D))) fail('拋棄者被代位');
      // 性質 5：直接取得者在繼承開始時存活
      if (r.heirs.some((h) => h.basis !== 'retransfer' && (g.persons[h.id].death && g.persons[h.id].death <= T))) fail('已死亡者直接取得');
      // 性質 6：配偶應繼分符合 1144
      // 以「再轉前」的直接分配比較（配偶可能另經再轉繼承多取得一份）
      const sp = r.allocations.find((a) => a.basis === 'spouse');
      if (sp) {
        const others = r.allocations.filter((a) => a.basis !== 'spouse');
        let want;
        if (r.order === 1) { const stirpes = new Set(others.map((a) => a.path[0])); want = new E.Frac(1, stirpes.size + 1); }
        else if (r.order === 2 || r.order === 3) want = new E.Frac(1, 2);
        else if (r.order === 4) want = new E.Frac(2, 3);
        else want = new E.Frac(1);
        if (!sp.share.eq(want)) fail('配偶應繼分不符 1144：' + sp.share + ' vs ' + want);
      }
      // 性質 7：順序互斥——有第一順序時，父母／兄弟姊妹不得取得
      if (r.order === 1 && r.heirs.some((h) => h.basis === 'o2' || h.basis === 'o3' || h.basis === 'o4')) fail('順序混用');
    }
    stats.ms = Math.round(((typeof performance !== 'undefined' ? performance : Date).now() - t0) * 10) / 10;
    return stats;
  }

  function runUtils() {
    const out = [];
    const chk = (name, cond, detail) => out.push({ name, pass: !!cond, detail });
    chk('民國中文日期 → 西元', E.rocToISO('民國114年9月20日') === '2025-09-20', '民國114年9月20日 → ' + E.rocToISO('民國114年9月20日'));
    chk('國字日期 → 西元', E.rocToISO('中華民國一百十五年六月八日') === '2026-06-08', '中華民國一百十五年六月八日 → ' + E.rocToISO('中華民國一百十五年六月八日'));
    chk('斜線格式 → 西元', E.rocToISO('103/02/14') === '2014-02-14', '103/02/14 → ' + E.rocToISO('103/02/14'));
    chk('不存在的日期 → 拒絕', E.rocToISO('民國115年2月30日') === null, '民國115年2月30日 → null');
    const s = '請協助確認王大明（A1xxxxxx01）與繼承人B2xxxxxx07、居留證F8xxxxxx03之資料';
    const m = E.maskIDs(s);
    chk('遮罩：句中字號（不錨定）', !/A1xxxxxx01|B2xxxxxx07|F8xxxxxx03/.test(m), m);
    chk('遮罩：不誤遮一般數字', E.maskIDs('帳號 0012-3456789 金額 120000') === '帳號 0012-3456789 金額 120000', '帳號與金額保持不變');
    chk('示範用格式字號校驗碼刻意無效', !E.idChecksumValid('A100000000') && !E.idChecksumValid('A1xxxxxx01'), 'A100000000、A1xxxxxx01 皆非有效身分證號');
    chk('3 個月期間（月底）', E.addMonths('2026-11-30', 3) === '2027-02-28', '2026-11-30 + 3 個月 → ' + E.addMonths('2026-11-30', 3));
    return out;
  }

  const API = { runScenarios, runProperty, runUtils, SCENARIOS, randomFamily, mulberry32 };
  global.HeirTests = API;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
    if (require.main === module) {
      const sc = runScenarios();
      sc.forEach((x) => console.log((x.pass ? 'PASS ' : 'FAIL ') + x.name + ' | want ' + x.want + ' | got ' + x.got));
      const st = runProperty(500);
      console.log(JSON.stringify({ ...st, failures: st.failures.slice(0, 5) }, null, 1));
      runUtils().forEach((x) => console.log((x.pass ? 'PASS ' : 'FAIL ') + x.name + ' | ' + x.detail));
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
