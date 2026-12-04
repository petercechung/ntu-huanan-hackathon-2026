/* =====================================================================
 * 繼承小幫手 Heir Engine（確定性規則引擎）
 * ---------------------------------------------------------------------
 * 這個檔案是「真的實作」：法定繼承人與應繼分完全由程式決定，LLM 不參與。
 * 涵蓋：民法 1138（順序）、1139（親等近者優先）、1140（代位繼承）、
 *       1141（同順序均分；代位依股）、1144（配偶應繼分）、1145（喪失繼承權→可代位）、
 *       1174（拋棄期間：自「知悉」起算，只提示、不判定效力）、
 *       1176 I–VI（拋棄後應繼分歸屬）、再轉繼承（繼承人於被繼承人死亡後、分割前死亡）、
 *       民法 11（同時死亡推定→轉人工）、遺囑/特留分（→轉人工）、
 *       未成年（民法 12：18 歲）與特別代理人（民法 106、1086 II）提示。
 * 分數一律以 BigInt 有理數運算，不用浮點數。
 * 可在瀏覽器（window.HeirEngine）與 Node（module.exports）執行。
 * ===================================================================== */
(function (global) {
  'use strict';

  /* ---------------- 有理數 ---------------- */
  function bgcd(a, b) {
    a = a < 0n ? -a : a; b = b < 0n ? -b : b;
    while (b) { const t = a % b; a = b; b = t; }
    return a;
  }
  class Frac {
    constructor(n, d) {
      n = BigInt(n); d = d === undefined ? 1n : BigInt(d);
      if (d === 0n) throw new Error('denominator 0');
      if (d < 0n) { n = -n; d = -d; }
      const g = bgcd(n, d) || 1n;
      this.n = n / g; this.d = d / g;
    }
    add(o) { return new Frac(this.n * o.d + o.n * this.d, this.d * o.d); }
    mul(o) { return new Frac(this.n * o.n, this.d * o.d); }
    div(o) { return new Frac(this.n * o.d, this.d * o.n); }
    eq(o) { return this.n === o.n && this.d === o.d; }
    isZero() { return this.n === 0n; }
    toString() { return this.d === 1n ? String(this.n) : this.n + '/' + this.d; }
    toNumber() { return Number(this.n) / Number(this.d); }
    static of(s) { const [a, b] = String(s).split('/'); return new Frac(BigInt(a), BigInt(b || 1)); }
  }
  const ZERO = new Frac(0), ONE = new Frac(1);

  /* ---------------- 日期工具（民國 ↔ 西元，純程式換算） ---------------- */
  const CN_DIGIT = { '〇': 0, '零': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
  function cnNum(s) {
    // 支援「一百一十四」「十二」「廿」等常見寫法；阿拉伯數字直接回傳
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    s = s.replace(/廿/g, '二十').replace(/卅/g, '三十');
    let total = 0, cur = 0;
    for (const ch of s) {
      if (ch in CN_DIGIT) cur = CN_DIGIT[ch];
      else if (ch === '十') { total += (cur || 1) * 10; cur = 0; }
      else if (ch === '百') { total += (cur || 1) * 100; cur = 0; }
      else return NaN;
    }
    return total + cur;
  }
  /** 將「民國114年9月20日」「114/09/20」「114.9.20」「中華民國一百十四年九月二十日」轉為 ISO 'YYYY-MM-DD'。失敗回傳 null。 */
  function rocToISO(raw) {
    if (raw === null || raw === undefined) return null;
    const s = String(raw).trim().replace(/\s+/g, '');
    if (!s) return null;
    let m = s.match(/^(?:中華)?(?:民國)?([0-9〇零一二三四五六七八九十百廿卅]+)年([0-9〇零一二三四五六七八九十廿卅]+)月([0-9〇零一二三四五六七八九十廿卅]+)日$/);
    if (!m) m = s.match(/^(?:民國)?(\d{2,3})[\/.\-](\d{1,2})[\/.\-](\d{1,2})$/);
    if (!m) return null;
    const y = cnNum(m[1]) + 1911, mo = cnNum(m[2]), d = cnNum(m[3]);
    if (!(y > 1911 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null;
    const dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCMonth() !== mo - 1) return null; // 2 月 30 日之類
    return dt.toISOString().slice(0, 10);
  }
  function isoToROC(iso) {
    if (!iso) return '';
    const [y, m, d] = iso.split('-').map(Number);
    return '民國' + (y - 1911) + '年' + m + '月' + d + '日';
  }
  function addMonths(iso, k) {
    const [y, m, d] = iso.split('-').map(Number);
    const target = new Date(Date.UTC(y, m - 1 + k, 1));
    const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
    target.setUTCDate(Math.min(d, last));
    return target.toISOString().slice(0, 10);
  }
  function ageAt(birthISO, atISO) {
    if (!birthISO) return null;
    const [by, bm, bd] = birthISO.split('-').map(Number);
    const [ay, am, ad] = atISO.split('-').map(Number);
    let a = ay - by;
    if (am < bm || (am === bm && ad < bd)) a--;
    return a;
  }

  /* ---------------- 身分證字號遮罩（送 LLM 前） ----------------
   * 不錨定在字串頭尾，才能抓到中文句子中的字號；涵蓋新式居留證（第二碼 8/9），
   * 以及本 prototype 的示範格式（後 8 碼可含 x）。 */
  const ID_RE = /(?<![A-Za-z0-9])[A-Z][12890][0-9xX]{8}(?![0-9xX])/g;
  function maskIDs(text) {
    return String(text).replace(ID_RE, (m) => m[0] + m[1] + '*******' + m[9]);
  }
  /** 台灣身分證校驗碼（用來「證明」示範字號刻意無效，不可能撞到真人） */
  function idChecksumValid(id) {
    if (!/^[A-Z][12]\d{8}$/.test(id)) return false;
    const codes = 'ABCDEFGHJKLMNPQRSTUVXYWZIO';
    const n = codes.indexOf(id[0]) + 10;
    let sum = Math.floor(n / 10) + (n % 10) * 9;
    for (let i = 1; i <= 8; i++) sum += Number(id[i]) * (9 - i);
    sum += Number(id[9]);
    return sum % 10 === 0;
  }

  /* ---------------- 圖（家族）工具 ---------------- */
  function G(graph) {
    const P = graph.persons;
    const byId = (id) => P[id];
    const all = Object.values(P);
    return {
      P, byId, all,
      childrenOf(id) { return all.filter((p) => p.fatherId === id || p.motherId === id).sort(byBirth); },
      parentsOf(id) { const p = P[id]; return [p.fatherId, p.motherId].filter((x) => x && P[x]).map((x) => P[x]); },
      siblingsOf(id) {
        const p = P[id]; const ps = [p.fatherId, p.motherId].filter(Boolean);
        return all.filter((q) => q.id !== id && ps.some((x) => q.fatherId === x || q.motherId === x)).sort(byBirth);
      },
      grandparentsOf(id) {
        const out = [];
        for (const par of this.parentsOf(id)) for (const gp of this.parentsOf(par.id)) if (!out.includes(gp)) out.push(gp);
        return out;
      },
    };
  }
  function byBirth(a, b) { return (a.birth || '').localeCompare(b.birth || '') || a.id.localeCompare(b.id); }

  const CITE = {
    o1: { art: '1138①', text: '第一順序：直系血親卑親屬' },
    o2: { art: '1138②', text: '第二順序：父母' },
    o3: { art: '1138③', text: '第三順序：兄弟姊妹' },
    o4: { art: '1138④', text: '第四順序：祖父母' },
    near: { art: '1139', text: '第一順序以親等近者為先' },
    rep: { art: '1140', text: '代位繼承：繼承人於繼承開始前死亡或喪失繼承權，由其直系血親卑親屬代位' },
    eq: { art: '1141', text: '同順序繼承人按人數平均繼承' },
    stirp: { art: '1141', text: '代位繼承人共同繼承被代位人之應繼分（依股分配）' },
    sp1: { art: '1144①', text: '配偶與第一順序同為繼承時，應繼分與他繼承人平均' },
    sp23: { art: '1144②③', text: '配偶與第二或第三順序同為繼承時，應繼分為二分之一' },
    sp4: { art: '1144④', text: '配偶與第四順序同為繼承時，應繼分為三分之二' },
    sp5: { art: '1144⑤', text: '無其他順序繼承人時，配偶應繼分為遺產全部' },
    lost: { art: '1145', text: '喪失繼承權（需法院判決或相關證明）' },
    ren1: { art: '1176 I', text: '拋棄者之應繼分歸屬於其他同為繼承之人（含配偶）' },
    ren5: { art: '1176 V', text: '第一順序親等近者均拋棄時，由次親等直系血親卑親屬繼承' },
    ren6: { art: '1176 VI', text: '先順序繼承人均拋棄時，由次順序繼承人繼承' },
    norep: { art: '1140', text: '拋棄繼承不發生代位繼承（1140 僅限死亡或喪失繼承權）' },
    retr: { art: '再轉繼承', text: '繼承人於被繼承人死亡後、遺產分割前死亡：其應繼分先歸入其本人遺產，再由其繼承人繼承（民法 1147、1148）' },
    sim: { art: '11', text: '二人以上同時遇難不能證明死亡先後時，推定同時死亡' },
    will: { art: '1187/1223', text: '有遺囑時須審查遺囑及特留分' },
    agree: { art: '1151', text: '遺產分割前為公同共有；實際給付依遺產分割協議書或全體繼承人共同指示' },
    k1174: { art: '1174 II', text: '拋棄應於「知悉其得繼承之時起三個月內」向法院為之' },
    minor: { art: '12', text: '滿十八歲為成年' },
    spAgent: { art: '106 / 1086 II', text: '法定代理人與未成年子女利益相反，或一人代理多名未成年人簽約時，應聲請法院選任特別代理人' },
    tax: { art: '遺贈稅法 §42', text: '未取得遺產稅完稅、免稅或同意移轉證明前，不得辦理遺產移轉' },
  };

  /* ---------------- 核心：計算單一遺產 ----------------
   * graph = { persons: { id: Person }, caseDate: 'YYYY-MM-DD' }
   * Person = { id, name, label, sex, birth, death, fatherId, motherId, spouseId,
   *            renounced: { [estateId]: { filed, known } }, lostRight: [estateId],
   *            will: true|false|'unknown', abroad, minor (覆寫), alsoNotHeirReason }
   */
  function computeEstate(graph, decId, depth) {
    depth = depth || 0;
    const g = G(graph);
    const D = g.byId(decId);
    const t = D.death;
    const res = {
      estate: decId, date: t, order: 0, status: 'ok', heirs: [], allocations: [],
      guards: [], flags: [], trace: [], rulesFired: new Set(), renounced: [], represented: [], retransferred: [],
    };
    const fire = (k) => res.rulesFired.add(k);
    const trace = (text, cite) => { res.trace.push({ text, cite: cite ? CITE[cite] : null, depth }); if (cite) fire(cite); };

    if (!t) { res.status = 'guarded'; res.guards.push({ code: 'NO_DEATH', text: '被繼承人死亡日期不明，無法判定。' }); return res; }
    if (depth > 6) { res.status = 'guarded'; res.guards.push({ code: 'DEPTH', text: '再轉繼承層數過多，請人工處理。' }); return res; }
    if (D.will === true) {
      res.status = 'guarded';
      res.guards.push({ code: 'WILL', text: '「' + nm(D) + '」留有遺囑：須審查遺囑內容與特留分，本引擎不自動計算，轉由專人處理。', cite: CITE.will });
      fire('will');
      return res;
    }
    if (D.will === 'unknown') res.flags.push({ code: 'WILL_UNKNOWN', level: 'info', text: '尚不確定「' + nm(D) + '」是否留有遺囑；若有遺囑，結果需改由專人審查。', cite: CITE.will });

    const renouncedOf = (p) => !!(p.renounced && p.renounced[decId]);
    const lostOf = (p) => !!(p.lostRight && p.lostRight.includes(decId));
    const bornBy = (p) => !p.birth || p.birth <= t;
    const simult = (p) => p.death && p.death === t;
    const aliveAt = (p) => bornBy(p) && (!p.death || p.death > t);
    const checkSim = (p) => {
      if (simult(p)) {
        res.status = 'guarded';
        res.guards.push({ code: 'SIMULTANEOUS', text: '「' + nm(p) + '」與「' + nm(D) + '」死亡日期相同，可能適用同時死亡推定（民法 11），請專人確認死亡先後。', cite: CITE.sim });
        fire('sim');
        return true;
      }
      return false;
    };

    /* ---- 配偶 ---- */
    let spouse = null;
    if (D.spouseId && g.byId(D.spouseId)) {
      const s = g.byId(D.spouseId);
      if (checkSim(s)) return res;
      if (!aliveAt(s)) trace('配偶「' + nm(s) + '」先於被繼承人死亡，非繼承人。');
      else if (renouncedOf(s)) { trace('配偶「' + nm(s) + '」已拋棄繼承，其應繼分歸屬其他同為繼承之人。', 'ren1'); res.renounced.push(s.id); }
      else spouse = s;
    }

    /* ---- 第一順序：以「股」（stirpes）表示 ---- */
    // 回傳該股的成員：[{ id, share: Frac (股內比例), path: [被代位人..., 本人] }]
    function stirpe(p, path) {
      if (checkSim(p)) throw GUARD;
      if (!bornBy(p)) return [];
      if (renouncedOf(p)) {
        res.renounced.push(p.id);
        const kids = g.childrenOf(p.id).filter(bornBy);
        trace('「' + nm(p) + '」已拋棄繼承：視為自始非繼承人' + (kids.length ? '，其子女「' + kids.map(nm).join('、') + '」不代位' : '') + '。', kids.length ? 'norep' : 'ren1');
        return [];
      }
      const predeceased = p.death && p.death < t;
      const lost = lostOf(p);
      if (predeceased || lost) {
        const kids = g.childrenOf(p.id).filter(bornBy);
        if (lost) { trace('「' + nm(p) + '」喪失繼承權（需法院判決等證明，行員複核）。', 'lost'); res.flags.push({ code: 'LOST', level: 'review', text: '「' + nm(p) + '」喪失繼承權：須提出法院判決或相關證明，請行員複核。', cite: CITE.lost }); }
        else trace('「' + nm(p) + '」於繼承開始前死亡（' + p.death + '）。');
        const subs = [];
        for (const k of kids) { const m = stirpe(k, path.concat(p.id)); if (m.length) subs.push(m); }
        if (!subs.length) { trace('「' + nm(p) + '」無可代位之直系血親卑親屬，此股消滅。'); return []; }
        res.represented.push(p.id);
        trace('由「' + nm(p) + '」之直系血親卑親屬「' + subs.map((s) => s.map((x) => nm(g.byId(x.id))).join('、')).join('／') + '」代位繼承其應繼分。', 'rep');
        if (subs.length > 1 || subs.some((s) => s.length > 1)) fire('stirp');
        const per = new Frac(1, subs.length);
        return subs.flatMap((s) => s.map((x) => ({ id: x.id, share: x.share.mul(per), path: x.path })));
      }
      return [{ id: p.id, share: ONE, path: path.concat(p.id) }];
    }
    const GUARD = { guard: true };

    let allocations = []; // { id, share, basis, cites[], path }
    try {
      const kids = g.childrenOf(decId).filter(bornBy);
      const stirpes = [];
      for (const c of kids) { const m = stirpe(c, []); if (m.length) stirpes.push({ head: c, members: m }); }

      if (stirpes.length) {
        res.order = 1;
        trace('有第一順序繼承人（直系血親卑親屬），共 ' + stirpes.length + ' 股' + (spouse ? '，與配偶共同繼承' : '') + '。', 'o1');
        const n = stirpes.length + (spouse ? 1 : 0);
        const per = new Frac(1, n);
        if (spouse) { allocations.push({ id: spouse.id, share: per, basis: 'spouse', cites: ['sp1'], path: [spouse.id] }); fire('sp1'); trace('配偶應繼分與每一股平均：1/' + n + '。', 'sp1'); }
        else fire('eq');
        for (const s of stirpes) for (const m of s.members) {
          const viaRep = m.path.length > 1;
          allocations.push({ id: m.id, share: per.mul(m.share), basis: viaRep ? 'representation' : 'child', cites: viaRep ? ['o1', 'rep', 'stirp'] : ['o1', spouse ? 'sp1' : 'eq'], path: m.path });
        }
        if (res.renounced.length) fire('ren1');
      } else {
        // 1176 V：第一順序親等近者均拋棄 → 次親等直系血親卑親屬
        const anyChildRenounced = kids.some(renouncedOf);
        let deg = 2, frontier = kids.slice(), found = [];
        while (anyChildRenounced && deg <= 4 && !found.length) {
          const next = frontier.flatMap((p) => g.childrenOf(p.id)).filter(bornBy);
          if (!next.length) break;
          for (const p of next) { if (checkSim(p)) throw GUARD; }
          found = next.filter((p) => aliveAt(p) && !renouncedOf(p));
          next.filter(renouncedOf).forEach((p) => res.renounced.push(p.id));
          frontier = next; deg++;
        }
        if (found.length) {
          res.order = 1;
          trace('第一順序親等近者均已拋棄，由次親等直系血親卑親屬「' + found.map(nm).join('、') + '」以本身地位繼承（按人數）。', 'ren5');
          res.flags.push({ code: '1176V', level: 'review', text: '適用民法 1176 V（次親等直系血親卑親屬繼承）；此類案件實務上常再有拋棄，請行員複核。', cite: CITE.ren5 });
          const n = found.length + (spouse ? 1 : 0); const per = new Frac(1, n);
          if (spouse) allocations.push({ id: spouse.id, share: per, basis: 'spouse', cites: ['sp1'], path: [spouse.id] });
          for (const p of found) allocations.push({ id: p.id, share: per, basis: 'degree', cites: ['ren5', 'eq'], path: [p.id] });
          fire('sp1'); fire('eq');
        } else {
          if (kids.length) trace('第一順序繼承人均已拋棄或無人可繼承。', kids.some(renouncedOf) ? 'ren6' : null);
          const tryOrder = (order, list, key, label) => {
            for (const p of list) if (checkSim(p)) throw GUARD;
            const ok = list.filter((p) => aliveAt(p) && !renouncedOf(p));
            list.filter(renouncedOf).forEach((p) => { if (!res.renounced.includes(p.id)) res.renounced.push(p.id); });
            if (!ok.length) return false;
            res.order = order;
            trace('由第' + '一二三四'[order - 1] + '順序（' + label + '）「' + ok.map(nm).join('、') + '」繼承' + (spouse ? '，與配偶共同繼承' : '') + '。', key);
            let rest = ONE;
            if (spouse) {
              const sp = order === 4 ? new Frac(2, 3) : new Frac(1, 2);
              const ck = order === 4 ? 'sp4' : 'sp23';
              allocations.push({ id: spouse.id, share: sp, basis: 'spouse', cites: [ck], path: [spouse.id] });
              trace('配偶應繼分 ' + sp + '。', ck);
              rest = ONE.add(new Frac(-sp.n, sp.d));
            }
            const per = rest.mul(new Frac(1, ok.length));
            for (const p of ok) allocations.push({ id: p.id, share: per, basis: key, cites: [key, 'eq'], path: [p.id] });
            fire('eq');
            return true;
          };
          const done = tryOrder(2, g.parentsOf(decId), 'o2', '父母') ||
            tryOrder(3, g.siblingsOf(decId), 'o3', '兄弟姊妹') ||
            tryOrder(4, g.grandparentsOf(decId), 'o4', '祖父母');
          if (!done) {
            if (spouse) { res.order = 5; allocations.push({ id: spouse.id, share: ONE, basis: 'spouse', cites: ['sp5'], path: [spouse.id] }); trace('無其他順序繼承人，配偶繼承全部。', 'sp5'); }
            else { res.status = 'guarded'; res.guards.push({ code: 'NO_HEIR', text: '查無可繼承之人（民法 1177 以下「無人承認繼承」），請專人處理。' }); return res; }
          }
          if (res.renounced.length) fire('ren6');
        }
      }
    } catch (e) {
      if (e === GUARD) return res;
      throw e;
    }

    res.allocations = allocations.map((a) => ({ ...a }));

    /* ---- 再轉繼承：繼承人於被繼承人死亡後死亡 ---- */
    const finalHeirs = [];
    for (const a of allocations) {
      const p = g.byId(a.id);
      if (p.death && p.death > t) {
        res.retransferred.push(p.id);
        trace('「' + nm(p) + '」於被繼承人死亡後（' + p.death + '）才過世：其應繼分 ' + a.share + ' 先歸入其本人遺產，再由其繼承人繼承。', 'retr');
        const sub = computeEstate(graph, p.id, depth + 1);
        sub.trace.forEach((x) => res.trace.push(x));
        sub.rulesFired.forEach((x) => res.rulesFired.add(x));
        sub.flags.forEach((x) => res.flags.push(x));
        if (sub.status !== 'ok') { res.status = 'guarded'; sub.guards.forEach((x) => res.guards.push(x)); return res; }
        for (const h of sub.heirs) {
          finalHeirs.push({ id: h.id, share: a.share.mul(h.share), basis: 'retransfer', via: [p.id].concat(h.via || []), cites: ['retr'].concat(h.cites), path: a.path, subBasis: h.basis });
        }
      } else {
        finalHeirs.push({ id: a.id, share: a.share, basis: a.basis, via: [], cites: a.cites, path: a.path });
      }
    }
    // 合併同一人（例如同時以兩種身分取得）
    const merged = new Map();
    for (const h of finalHeirs) {
      if (merged.has(h.id)) { const m = merged.get(h.id); m.share = m.share.add(h.share); m.cites = Array.from(new Set(m.cites.concat(h.cites))); m.multi = true; }
      else merged.set(h.id, { ...h });
    }
    res.heirs = Array.from(merged.values());

    /* ---- 提示（只在最上層產生，避免重複） ---- */
    if (depth === 0) addFlags(graph, g, D, res);
    return res;
  }

  function nm(p) { return p ? (p.name || p.label || p.id) : '?'; }

  function addFlags(graph, g, D, res) {
    const t = D.death;
    const caseDate = graph.caseDate || new Date().toISOString().slice(0, 10);
    // 1174：只提示「需確認知悉日」，不判定效力；以法院准予備查函為準
    for (const p of g.all) {
      const r = p.renounced && p.renounced[D.id];
      if (!r) continue;
      if (r.filed) {
        const limit = addMonths(t, 3);
        if (r.filed > limit) {
          let txt = '「' + nm(p) + '」拋棄繼承聲請日（' + r.filed + '）距被繼承人死亡逾 3 個月。三個月期間自「知悉其得繼承之時」起算（非死亡日），';
          if (r.known && r.filed <= addMonths(r.known, 3)) txt += '依所填知悉日（' + r.known + '）計算仍在期間內；';
          else txt += '請確認知悉日；';
          txt += '本行以法院准予備查函為準，請行員複核，不代為判斷效力。';
          res.flags.push({ code: '1174', level: 'review', text: txt, cite: CITE.k1174 });
        }
      }
    }
    // 未成年與特別代理人
    const isMinor = (p) => (p.minor !== undefined ? !!p.minor : (p.birth ? ageAt(p.birth, caseDate) < 18 : false));
    const heirIds = new Set(res.heirs.map((h) => h.id));
    const minors = res.heirs.map((h) => g.byId(h.id)).filter((p) => !p.death && isMinor(p));
    res.minors = minors.map((p) => p.id);
    const repMap = new Map();
    for (const m of minors) {
      const reps = g.parentsOf(m.id).filter((x) => !x.death);
      if (!reps.length) res.flags.push({ code: 'GUARDIAN', level: 'review', text: '未成年繼承人「' + nm(m) + '」父母均已不在，須由監護人代理（需法院或戶籍監護登記），請行員複核。', cite: CITE.minor });
      for (const r of reps) { if (!repMap.has(r.id)) repMap.set(r.id, []); repMap.get(r.id).push(m.id); }
    }
    res.specialAgent = [];
    for (const [rid, ms] of repMap) {
      const r = g.byId(rid);
      const reasons = [];
      if (heirIds.has(rid)) reasons.push('本人也是繼承人（利益相反）');
      if (ms.length >= 2) reasons.push('同時代理 ' + ms.length + ' 名未成年繼承人（雙方代理）');
      if (reasons.length) {
        res.specialAgent.push({ rep: rid, minors: ms, reasons });
        res.flags.push({ code: 'SPECIAL_AGENT', level: 'action', text: '若要簽「遺產分割協議書」：「' + nm(r) + '」' + reasons.join('，且') + '，不能單獨代理「' + ms.map((x) => nm(g.byId(x))).join('、') + '」，需向法院聲請選任特別代理人。', cite: CITE.spAgent });
      }
    }
    for (const h of res.heirs) {
      const p = g.byId(h.id);
      if (p.abroad) res.flags.push({ code: 'ABROAD', level: 'action', text: '「' + nm(p) + '」住在國外：授權書或印鑑相關文件需經我國駐外館處驗證。', cite: null });
    }
    res.flags.push({ code: 'AGREEMENT', level: 'info', text: '上列為「法定應繼分（參考）」。遺產分割前為全體繼承人公同共有，實際給付依遺產分割協議書或全體繼承人共同指示辦理。', cite: CITE.agree });
  }

  /* ---------------- 驗證抽取出的家族圖 ---------------- */
  function validateGraph(graph, decId) {
    const g = G(graph); const issues = [];
    const D = g.byId(decId);
    const roots = g.all.filter((p) => p.isDecedent);
    if (roots.length !== 1) issues.push({ ok: false, text: '被繼承人應恰好 1 位（目前 ' + roots.length + ' 位）' });
    else issues.push({ ok: true, text: '恰好 1 位被繼承人：' + nm(roots[0]) });
    if (!D || !D.death) issues.push({ ok: false, text: '被繼承人死亡日期缺漏或無法解析' });
    let datesOk = true;
    for (const p of g.all) {
      if (p.birth && p.death && p.death < p.birth) { datesOk = false; issues.push({ ok: false, text: nm(p) + '：死亡日早於出生日' }); }
      for (const par of g.parentsOf(p.id)) {
        if (p.birth && par.birth && p.birth <= par.birth) { datesOk = false; issues.push({ ok: false, text: nm(p) + '：出生日不晚於其父母 ' + nm(par) }); }
        if (p.birth && par.death && p.birth > addMonths(par.death, 10)) { datesOk = false; issues.push({ ok: false, text: nm(p) + '：出生於父母 ' + nm(par) + ' 死亡 10 個月之後' }); }
      }
    }
    if (datesOk) issues.push({ ok: true, text: '日期一致（死亡晚於出生、子女晚於父母出生）' });
    // 無循環
    let cyc = false;
    const seen = new Set(), stack = new Set();
    const dfs = (id) => { if (stack.has(id)) { cyc = true; return; } if (seen.has(id)) return; seen.add(id); stack.add(id); for (const par of g.parentsOf(id)) dfs(par.id); stack.delete(id); };
    g.all.forEach((p) => dfs(p.id));
    issues.push({ ok: !cyc, text: cyc ? '親子關係出現循環' : '親子關係無循環' });
    // 每個人都能連到被繼承人
    if (D) {
      const adj = new Map(g.all.map((p) => [p.id, new Set()]));
      for (const p of g.all) {
        for (const par of g.parentsOf(p.id)) { adj.get(p.id).add(par.id); adj.get(par.id).add(p.id); }
        if (p.spouseId && adj.has(p.spouseId)) { adj.get(p.id).add(p.spouseId); adj.get(p.spouseId).add(p.id); }
      }
      const vis = new Set([D.id]); const q = [D.id];
      while (q.length) { const x = q.shift(); for (const y of adj.get(x)) if (!vis.has(y)) { vis.add(y); q.push(y); } }
      const un = g.all.filter((p) => !vis.has(p.id));
      issues.push({ ok: !un.length, text: un.length ? '無法連結到被繼承人：' + un.map(nm).join('、') : '所有人員皆可連結到被繼承人' });
    }
    return issues;
  }

  /* ---------------- 文件清單（依案件動態產生） ---------------- */
  function buildChecklist(graph, decId, res) {
    const g = G(graph); const D = g.byId(decId); const items = [];
    const add = (key, title, why, cite, extra) => items.push(Object.assign({ key, title, why, cite: cite ? CITE[cite] : null }, extra || {}));
    add('death', '死亡證明書（或記載死亡之除戶謄本）', '證明繼承開始', null);
    add('dereg', '被繼承人除戶戶籍謄本', '確認被繼承人身分與親屬關係', null);
    add('heirReg', '全體繼承人現戶戶籍謄本', '確認每位繼承人身分與存活', null);
    add('tree', '繼承系統表（本服務可產生草稿，需繼承人簽名）', '列明繼承人與關係', null);
    add('tax', '遺產稅完稅／免稅／不計入遺產總額／同意移轉證明書', '未取得前銀行不得辦理移轉', 'tax');
    add('seal', '全體繼承人印鑑證明＋印鑑章（或依本行規定之替代方式）', '確認繼承人意思', null, { counter: true });
    add('ids', '全體繼承人身分證正本（臨櫃核驗）', '臨櫃確認本人', null, { counter: true });
    add('agreement', '遺產分割協議書（若不依法定應繼分辦理）', '實際給付依協議或共同指示', 'agree', { optional: true });
    if (!res || res.status !== 'ok') return items;
    for (const id of res.represented) add('rep_' + id, '被代位人「' + nm(g.byId(id)) + '」除戶謄本', '證明其先於被繼承人死亡（代位繼承）', 'rep');
    for (const id of res.retransferred) add('retr_' + id, '再轉被繼承人「' + nm(g.byId(id)) + '」除戶謄本＋其繼承人戶籍謄本', '再轉繼承需證明其死亡日與其繼承人', 'retr');
    for (const id of res.renounced) { const p = g.byId(id); if (p.renounced && p.renounced[decId]) add('court_' + id, '「' + nm(p) + '」之法院准予備查函（拋棄繼承）', '本行以法院函為準，不自行判斷拋棄效力', 'ren1'); }
    for (const sa of res.specialAgent || []) add('agent_' + sa.rep, '法院選任特別代理人之裁定（若簽遺產分割協議書）', '「' + nm(g.byId(sa.rep)) + '」' + sa.reasons.join('、'), 'spAgent');
    if ((res.minors || []).length) add('guardian', '未成年繼承人之法定代理人身分證明與戶籍謄本', '未成年人由法定代理人代為辦理', 'minor');
    for (const h of res.heirs) { const p = g.byId(h.id); if (p.abroad) add('abroad_' + p.id, '「' + nm(p) + '」授權書（經駐外館處驗證）', '住在國外之繼承人', null); }
    return items;
  }

  /* ---------------- 白話說明（模板，確定性；LLM 只能改寫語氣） ---------------- */
  function explain(graph, decId, res) {
    const g = G(graph); const D = g.byId(decId); const lines = [];
    if (res.status !== 'ok') { res.guards.forEach((x) => lines.push(x.text)); return lines; }
    const names = (ids) => ids.map((id) => nm(g.byId(id))).join('、');
    const ordName = ['', '直系血親卑親屬', '父母', '兄弟姊妹', '祖父母', '配偶'][res.order];
    lines.push('依民法第 1138 條，這次由' + (res.order === 5 ? '配偶單獨' : '「' + ordName + '」' + (res.heirs.some((h) => h.basis === 'spouse') ? '與配偶共同' : '')) + '繼承。');
    for (const id of res.represented) {
      const kids = res.heirs.filter((h) => h.path.includes(id)).map((h) => h.id);
      lines.push('「' + nm(g.byId(id)) + '」在被繼承人之前過世，依民法第 1140 條，由他的直系血親卑親屬「' + names(kids) + '」代位繼承他的那一份。');
    }
    for (const id of res.retransferred) {
      const hs = res.heirs.filter((h) => h.via[0] === id).map((h) => h.id);
      lines.push('「' + nm(g.byId(id)) + '」是在被繼承人「之後」才過世，所以不是代位：他的應繼分先成為他自己的遺產，再由他的繼承人「' + names(hs) + '」取得（再轉繼承）。');
    }
    const ren = res.renounced.filter((id) => { const p = g.byId(id); return p.renounced && p.renounced[decId]; });
    if (ren.length) {
      const kidsOfRen = ren.flatMap((id) => g.childrenOf(id).map((c) => c.id));
      lines.push('「' + names(ren) + '」已拋棄繼承；依民法第 1176 條，應繼分歸屬其他同為繼承之人（含配偶）' + (kidsOfRen.length && !res.rulesFired.has('ren5') ? '，而不是由其子女代位（民法 1140 只適用於死亡或喪失繼承權）' : '') + '。');
    }
    lines.push('法定應繼分（參考）：' + res.heirs.map((h) => nm(g.byId(h.id)) + ' ' + h.share).join('、') + '。');
    return lines;
  }

  /* ---------------- 家屬問卷 → 家族圖（零個資：只有稱謂） ---------------- */
  function graphFromQuestionnaire(q) {
    const persons = {};
    const caseDate = q.caseDate || '2026-12-04';
    const t = q.deathDate;
    const mk = (id, o) => (persons[id] = Object.assign({ id, renounced: {}, lostRight: [] }, o));
    const minorBirth = addMonths(caseDate, -12 * 12);
    const adultBirth = (yrs) => addMonths(t, -12 * yrs);
    mk('D', { label: '被繼承人', isDecedent: true, birth: adultBirth(75), death: t, will: q.will === 'yes' ? true : q.will === 'unknown' ? 'unknown' : false, fatherId: 'F', motherId: 'M0', spouseId: q.spouse !== 'none' ? 'S' : null, sex: 'M' });
    if (q.spouse !== 'none') {
      mk('S', { label: '配偶', birth: adultBirth(72), death: q.spouse === 'dead' ? q.spouseDeath || null : null, spouseId: 'D' });
      if (q.spouse === 'renounced') persons.S.renounced.D = { filed: null };
    }
    // 父母（為了連結兄弟姊妹與祖父母，未在世者以「已歿」節點存在）
    const parAlive = Number(q.parents || 0);
    mk('F', { label: '父', birth: adultBirth(100), death: parAlive >= 1 ? null : addMonths(t, -12 * 20), fatherId: 'GF', motherId: 'GM' });
    mk('M0', { label: '母', birth: adultBirth(98), death: parAlive >= 2 ? null : addMonths(t, -12 * 19) });
    const gpAlive = Number(q.grandparents || 0);
    mk('GF', { label: '祖父', birth: adultBirth(125), death: gpAlive >= 1 ? null : addMonths(t, -12 * 40) });
    mk('GM', { label: '祖母', birth: adultBirth(123), death: gpAlive >= 2 ? null : addMonths(t, -12 * 39) });
    for (let i = 0; i < Number(q.siblings || 0); i++) mk('B' + i, { label: '兄弟姊妹' + (i + 1), birth: adultBirth(70 - i * 2), fatherId: 'F', motherId: 'M0' });
    (q.children || []).forEach((c, i) => {
      const id = 'C' + i;
      mk(id, {
        label: c.label || '子女' + (i + 1), birth: c.minor ? minorBirth : adultBirth(45 - i * 3),
        death: c.dead ? c.deathDate : null, fatherId: 'D', motherId: q.spouse !== 'none' ? 'S' : null,
        minor: !!c.minor, abroad: !!c.abroad, spouseId: c.spouseAlive ? id + 'S' : null, sex: c.sex || null,
      });
      if (c.special === 'renounced') persons[id].renounced.D = { filed: c.filed || null, known: c.known || null };
      if (c.special === 'lost') persons[id].lostRight.push('D');
      if (c.spouseAlive) mk(id + 'S', { label: c.spouseLabel || (c.label || '子女') + '之配偶', birth: adultBirth(43 - i * 3), spouseId: id, inLaw: true });
      const nk = Number(c.kids || 0), nm_ = Number(c.kidsMinor || 0);
      for (let k = 0; k < nk; k++) {
        const isMinor = k >= nk - nm_;
        const kb = isMinor ? (minorBirth < t ? addMonths(minorBirth, k) : addMonths(t, -12 + k)) : addMonths(adultBirth(20), k);
        mk(id + 'K' + k, { label: (c.kidLabels && c.kidLabels[k]) || ((c.label || '子女') + '的孩子' + (nk > 1 ? (k + 1) : '')), birth: kb, minor: isMinor, fatherId: id, motherId: c.spouseAlive ? id + 'S' : null });
      }
    });
    return { persons, caseDate };
  }

  const API = { Frac, rocToISO, isoToROC, addMonths, ageAt, maskIDs, ID_RE, idChecksumValid, computeEstate, validateGraph, buildChecklist, explain, graphFromQuestionnaire, CITE, G, nm };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  global.HeirEngine = API;
})(typeof window !== 'undefined' ? window : globalThis);
