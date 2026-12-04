/* =====================================================================
 * 家族繼承樹（純 SVG、無外部套件）
 * 以 id 為鍵保留節點，版面改變時節點平滑移動、線條淡出再淡入。
 * ===================================================================== */
(function (global) {
  'use strict';
  const E = global.HeirEngine;
  const NW = 168, NH = 86, HG = 22, VG = 66, PAD = 26;
  const NS = 'http://www.w3.org/2000/svg';

  const COLORS = ['#2f5d62', '#4f8a8b', '#b7791f', '#7a6c9b', '#a3485a', '#5f7d4a', '#8a6d4f', '#3f6f9b'];

  function textW(s, size) { let w = 0; for (const ch of String(s)) w += ch.charCodeAt(0) > 255 ? size : size * 0.58; return w; }
  function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  function fitText(s, size, max) { s = String(s); if (textW(s, size) <= max) return s; while (s.length > 1 && textW(s + '…', size) > max) s = s.slice(0, -1); return s + '…'; }

  /* ---------- 由引擎結果產生「要顯示什麼」 ---------- */
  function model(graph, res, decId) {
    const g = E.G(graph);
    const D = g.byId(decId);
    const t = D.death;
    const heir = new Map((res && res.status === 'ok' ? res.heirs : []).map((h) => [h.id, h]));
    const alloc = new Map((res && res.allocations ? res.allocations : []).map((a) => [a.id, a]));
    const minors = new Set((res && res.minors) || []);
    const reps = new Map(); ((res && res.specialAgent) || []).forEach((s) => reps.set(s.rep, s));
    const nodes = new Map(); const edges = [];
    const nm = (p) => p.name || p.label || p.id;

    function info(p) {
      const h = heir.get(p.id);
      const chips = []; let kind, sub, share = '';
      const caseDate = graph.caseDate;
      const isMinor = p.minor !== undefined ? p.minor : (p.birth && caseDate ? E.ageAt(p.birth, caseDate) < 18 : false);
      if (p.id === decId) { kind = 'dec'; sub = '歿 ' + (p.death || '?'); if (nm(p) !== '被繼承人') chips.push({ t: '被繼承人', c: 'gray' }); }
      else if (h) {
        kind = h.basis === 'retransfer' ? 'heirR' : 'heir';
        share = h.share.toString();
        const map = { spouse: '配偶', child: '子女', representation: '代位繼承', retransfer: '再轉繼承', degree: '次親等（1176 V）', o2: '父母', o3: '兄弟姊妹', o4: '祖父母' };
        sub = map[h.basis] || '繼承人';
        if (h.multi) sub += '（多重身分）';
        if (h.basis === 'representation') chips.push({ t: '§1140 代位', c: 'teal' });
        else if (h.basis === 'retransfer') chips.push({ t: '再轉', c: 'amber' });
        else if (h.basis === 'spouse') chips.push({ t: '§1144', c: 'teal' });
        else chips.push({ t: '§1138', c: 'teal' });
        if (isMinor && !p.death) chips.push({ t: '未成年', c: 'rose' });
        if (p.abroad) chips.push({ t: '國外', c: 'gray' });
      } else if (p.renounced && p.renounced[decId]) {
        kind = 'ren'; sub = '已拋棄繼承'; chips.push({ t: '§1176', c: 'gray' });
      } else if (p.death && (p.death <= t || p.id !== decId)) {
        kind = 'dead';
        const rel = !t ? '' : p.death < t ? '較早' : p.death > t ? '較晚' : '同日';
        sub = '歿 ' + p.death + ' · ' + rel;
        const a = alloc.get(p.id);
        if (a && p.death > t) { share = a.share.toString(); chips.push({ t: '應繼分轉出', c: 'amber' }); }
        else if ((res && res.represented || []).includes(p.id)) chips.push({ t: '被代位', c: 'teal' });
      } else {
        kind = 'none';
        const par = g.parentsOf(p.id);
        if (par.some((x) => x.renounced && x.renounced[decId])) sub = '父／母拋棄，不代位';
        else if (reps.has(p.id)) sub = '未成年人之法定代理人';
        else if (p.inLaw || (p.spouseId && p.spouseId !== decId)) sub = '非繼承人';
        else sub = '非繼承人';
        if (reps.has(p.id)) chips.push({ t: '需特別代理人', c: 'rose' });
        if (isMinor) chips.push({ t: '未成年', c: 'gray' });
      }
      if (h && reps.has(p.id)) chips.push({ t: '需特別代理人', c: 'rose' });
      return { id: p.id, title: nm(p), kind, sub, share, chips };
    }

    const showSpouse = (p, isRoot) => {
      if (!p.spouseId) return null;
      const s = g.byId(p.spouseId);
      if (!s || s.spouseId !== p.id) return null;
      if (isRoot) return s;
      if (heir.has(s.id) || (p.death && !s.death) || reps.has(s.id)) return s;
      return null;
    };
    const kidsOf = (p) => g.childrenOf(p.id).filter((k) => !t || !k.birth || k.birth <= (p.id === decId ? t : '9999'));

    // 寬度
    const wCache = new Map();
    function unitW(p, depth, isRoot) {
      const sp = showSpouse(p, isRoot);
      const own = sp ? NW * 2 + HG : NW;
      let kw = 0;
      if (depth < 3) { const ks = kidsOf(p); ks.forEach((k, i) => { kw += unitW(k, depth + 1, false) + (i ? HG : 0); }); }
      const w = Math.max(own, kw);
      wCache.set(p.id, w);
      return w;
    }
    function place(p, x0, depth, isRoot) {
      const w = wCache.get(p.id);
      const sp = showSpouse(p, isRoot);
      const cx = x0 + w / 2;
      const y = depth * (NH + VG);
      let px, sx;
      if (sp) { px = cx - HG / 2 - NW; sx = cx + HG / 2; nodes.set(sp.id, Object.assign(info(sp), { x: sx, y })); }
      else px = cx - NW / 2;
      nodes.set(p.id, Object.assign(info(p), { x: px, y }));
      if (sp) {
        const h = heir.get(sp.id);
        edges.push({ type: 'marry', cls: h && h.basis === 'retransfer' && h.via[0] === p.id ? 'retr' : 'plain', x1: px + NW, y1: y + NH / 2, x2: sx, y2: y + NH / 2 });
      }
      if (depth >= 3) return;
      const ks = kidsOf(p);
      if (!ks.length) return;
      let kw = 0; ks.forEach((k, i) => { kw += wCache.get(k.id) + (i ? HG : 0); });
      let x = x0 + (w - kw) / 2;
      const fromX = sp ? cx : px + NW / 2;
      const fromY = sp ? y + NH / 2 : y + NH;
      for (const k of ks) {
        place(k, x, depth + 1, false);
        const kn = nodes.get(k.id);
        const h = heir.get(k.id);
        let cls = 'plain', label = '';
        if (h && h.basis === 'representation' && h.path.includes(p.id)) { cls = 'rep'; label = '代位'; }
        else if (h && h.basis === 'retransfer' && h.via[0] === p.id) { cls = 'retr'; label = '再轉'; }
        else if (p.renounced && p.renounced[decId] && !h) { cls = 'norep'; label = '不代位'; }
        edges.push({ type: 'child', cls, label, x1: fromX, y1: fromY, x2: kn.x + NW / 2, y2: kn.y, my: y + NH + VG / 2 });
        x += wCache.get(k.id) + HG;
      }
    }
    unitW(D, 0, true);
    place(D, 0, 0, true);

    // 第二～四順序：在世的父母、兄弟姊妹、祖父母
    if (res && res.status === 'ok' && res.order >= 2 && res.order <= 4) {
      const dn = nodes.get(decId);
      const parents = g.parentsOf(decId).filter((p) => !p.death || heir.has(p.id));
      const sibs = g.siblingsOf(decId).filter((p) => !p.death || heir.has(p.id));
      const gps = g.grandparentsOf(decId).filter((p) => !p.death || heir.has(p.id));
      sibs.forEach((s, i) => {
        const x = dn.x - (i + 1) * (NW + HG); nodes.set(s.id, Object.assign(info(s), { x, y: 0 }));
        edges.push({ type: 'child', cls: heir.has(s.id) ? 'plain' : 'plain', x1: dn.x - (NW + HG) / 2 + NW / 2 - (sibs.length - 1) * (NW + HG) / 2, y1: -VG / 2, x2: x + NW / 2, y2: 0, my: -VG / 2, sib: true });
      });
      const pRow = -(NH + VG);
      const all = parents.length ? parents : [];
      all.forEach((p, i) => { const x = dn.x - (all.length - 1) * (NW + HG) / 2 + i * (NW + HG); nodes.set(p.id, Object.assign(info(p), { x, y: pRow })); edges.push({ type: 'child', cls: 'plain', x1: x + NW / 2, y1: pRow + NH, x2: dn.x + NW / 2, y2: 0, my: pRow + NH + VG / 2 }); });
      gps.forEach((p, i) => { const x = dn.x + i * (NW + HG); nodes.set(p.id, Object.assign(info(p), { x, y: pRow * 2 })); });
    }
    return { nodes, edges };
  }

  /* ---------- SVG ---------- */
  function nodeSVG(n) {
    const st = {
      dec: { fill: '#2f5d62', stroke: '#2f5d62', t1: '#ffffff', t2: '#d6e4e2', dash: '' },
      heir: { fill: '#ffffff', stroke: '#2f5d62', t1: '#1f2a2e', t2: '#4a565b', dash: '' },
      heirR: { fill: '#fffaf0', stroke: '#b7791f', t1: '#1f2a2e', t2: '#7a5112', dash: '' },
      ren: { fill: '#eeeae2', stroke: '#b9b2a4', t1: '#8a8478', t2: '#8a8478', dash: '' },
      dead: { fill: '#eef0f0', stroke: '#8a9599', t1: '#5d686c', t2: '#6f7a7e', dash: '5 4' },
      none: { fill: '#faf9f6', stroke: '#d6d1c6', t1: '#6f7a7e', t2: '#8b9396', dash: '4 4' },
    }[n.kind];
    const sw = n.kind === 'heir' || n.kind === 'heirR' ? 2.2 : 1.2;
    let s = '<rect class="box" x="0" y="0" width="' + NW + '" height="' + NH + '" rx="11" fill="' + st.fill + '" stroke="' + st.stroke + '" stroke-width="' + sw + '"' + (st.dash ? ' stroke-dasharray="' + st.dash + '"' : '') + '/>';
    const maxTitle = n.share ? NW - 24 - textW(n.share, 20) - 6 : NW - 24;
    const title = fitText(n.title, 14.5, maxTitle);
    s += '<text x="12" y="24" font-size="14.5" font-weight="700" fill="' + st.t1 + '">' + esc(title) + '</text>';
    if (n.kind === 'ren') s += '<line x1="11" y1="19" x2="' + (13 + textW(title, 14.5)) + '" y2="19" stroke="#8a8478" stroke-width="1.4"/>';
    s += '<text x="12" y="44" font-size="11.5" fill="' + st.t2 + '">' + esc(fitText(n.sub, 11.5, NW - 22)) + '</text>';
    if (n.share) s += '<text x="' + (NW - 11) + '" y="27" font-size="' + (n.kind === 'dead' ? 15 : 20) + '" font-weight="800" text-anchor="end" fill="' + (n.kind === 'dead' ? '#b7791f' : n.kind === 'heirR' ? '#b7791f' : '#2f5d62') + '">' + esc(n.share) + '</text>';
    let cx = 10;
    const pal = { teal: ['#e3eeec', '#2f5d62'], amber: ['#fbf1df', '#9a6416'], rose: ['#f7e6e9', '#a3485a'], gray: ['#ebe8e1', '#5d686c'] };
    for (const c of n.chips) {
      const w = textW(c.t, 10.5) + 12;
      if (cx + w > NW - 6) break;
      const [bg, fg] = pal[c.c] || pal.gray;
      s += '<rect x="' + cx + '" y="' + (NH - 27) + '" width="' + w + '" height="17" rx="5" fill="' + bg + '"/><text x="' + (cx + 6) + '" y="' + (NH - 14.5) + '" font-size="10.5" font-weight="600" fill="' + fg + '">' + esc(c.t) + '</text>';
      cx += w + 5;
    }
    return s;
  }

  function edgeSVG(e) {
    const col = { plain: '#9aa5a8', rep: '#4f8a8b', retr: '#b7791f', norep: '#c9c2b4' }[e.cls];
    const dash = { plain: '', rep: '7 5', retr: '2 4', norep: '3 4' }[e.cls];
    const w = e.cls === 'plain' || e.cls === 'norep' ? 1.4 : 2.4;
    let d;
    if (e.type === 'marry') d = 'M' + e.x1 + ' ' + e.y1 + ' H' + e.x2;
    else d = 'M' + e.x1 + ' ' + e.y1 + ' V' + e.my + ' H' + e.x2 + ' V' + e.y2;
    let s = '<path d="' + d + '" fill="none" stroke="' + col + '" stroke-width="' + w + '"' + (dash ? ' stroke-dasharray="' + dash + '" stroke-linecap="round"' : '') + '/>';
    if (e.label) {
      const lw = textW(e.label, 11) + 12; const lx = e.x2 - lw / 2; const ly = e.y2 - 24;
      const bg = { rep: '#e3eeec', retr: '#fbf1df', norep: '#f1eee7' }[e.cls] || '#fff';
      s += '<rect x="' + lx + '" y="' + ly + '" width="' + lw + '" height="17" rx="8" fill="' + bg + '" stroke="' + col + '" stroke-width=".8"/><text x="' + e.x2 + '" y="' + (ly + 12.5) + '" font-size="11" font-weight="700" text-anchor="middle" fill="' + (e.cls === 'norep' ? '#8a8478' : col) + '">' + esc(e.label) + '</text>';
    }
    return s;
  }

  function TreeView(svg) {
    svg.innerHTML = '';
    const gEdges = document.createElementNS(NS, 'g'); gEdges.setAttribute('class', 'edges');
    const gNodes = document.createElementNS(NS, 'g'); gNodes.setAttribute('class', 'nodes');
    svg.appendChild(gEdges); svg.appendChild(gNodes);
    svg.style.fontFamily = 'inherit';
    const els = new Map();
    let vb = null, vbAnim = 0, edgeTimer = 0, first = true;

    function setVB(target) {
      if (!vb || first) { vb = target; svg.setAttribute('viewBox', target.join(' ')); return; }
      const from = vb.slice(); const t0 = performance.now(); const dur = 750;
      cancelAnimationFrame(vbAnim);
      const step = (now) => {
        const k = Math.min(1, (now - t0) / dur); const e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        vb = from.map((v, i) => v + (target[i] - v) * e);
        svg.setAttribute('viewBox', vb.join(' '));
        if (k < 1) vbAnim = requestAnimationFrame(step);
      };
      vbAnim = requestAnimationFrame(step);
    }

    return {
      render(graph, res, decId) {
        const m = model(graph, res, decId || 'D');
        let moved = false;
        const seen = new Set();
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const n of m.nodes.values()) {
          seen.add(n.id);
          minX = Math.min(minX, n.x); minY = Math.min(minY, n.y); maxX = Math.max(maxX, n.x + NW); maxY = Math.max(maxY, n.y + NH);
          let el = els.get(n.id);
          const html = nodeSVG(n);
          if (!el) {
            el = document.createElementNS(NS, 'g'); el.setAttribute('class', 'tnode');
            el.style.transform = 'translate(' + n.x + 'px,' + n.y + 'px)';
            el.style.opacity = first ? '1' : '0';
            el.innerHTML = html; el._html = html; el._share = n.share; el._x = n.x; el._y = n.y;
            gNodes.appendChild(el); els.set(n.id, el);
            if (!first) requestAnimationFrame(() => requestAnimationFrame(() => { el.style.opacity = '1'; }));
            moved = true;
          } else {
            if (el._x !== n.x || el._y !== n.y) { moved = true; el._x = n.x; el._y = n.y; el.style.transform = 'translate(' + n.x + 'px,' + n.y + 'px)'; }
            if (el._html !== html) {
              el.innerHTML = html; el._html = html;
              if (el._share !== n.share) { el.classList.remove('pulse'); void el.getBoundingClientRect(); el.classList.add('pulse'); }
              el._share = n.share;
            }
            el.style.opacity = '1';
          }
        }
        for (const [id, el] of els) if (!seen.has(id)) { el.remove(); els.delete(id); moved = true; }
        const ehtml = m.edges.map(edgeSVG).join('');
        clearTimeout(edgeTimer);
        if (moved && !first) {
          gEdges.style.opacity = '0';
          edgeTimer = setTimeout(() => { gEdges.innerHTML = ehtml; gEdges.style.opacity = '1'; }, 720);
        } else { gEdges.innerHTML = ehtml; gEdges.style.opacity = '1'; }
        if (!isFinite(minX)) { minX = 0; minY = 0; maxX = NW; maxY = NH; }
        const w = Math.max(maxX - minX + PAD * 2, 560), h = maxY - minY + PAD * 2 + 6;
        const cx = (minX + maxX) / 2;
        setVB([cx - w / 2, minY - PAD - 6, w, h]);
        first = false;
      },
      model,
    };
  }

  global.TreeView = TreeView;
  global.TreeColors = COLORS;
})(window);
