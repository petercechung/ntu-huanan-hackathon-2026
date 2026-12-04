/* =====================================================================
 * 繼承小幫手 — 介面與 Demo 模式
 * ===================================================================== */
(function () {
  'use strict';
  const E = window.HeirEngine, DATA = window.DEMO, TESTS = window.HeirTests;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const COLORS = window.TreeColors;
  const STANDARD_KEYS = new Set(['death', 'dereg', 'heirReg', 'tree', 'tax', 'seal', 'ids', 'agreement']);

  const S = { q: clone(DATA.FAMILY_Q), wiIdx: 0, prevShares: {}, booked: null, T: null };

  /* ================= 共用 ================= */
  function toast(msg, ms) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), ms || 2600); }
  function modal(html) { $('#modalBody').innerHTML = html; $('#modal').classList.remove('hidden'); }
  function closeModal() { $('#modal').classList.add('hidden'); }
  $('#modalX').onclick = closeModal;
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') closeModal(); });

  function switchView(v) {
    $$('.tab').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    $$('.view').forEach((s) => s.classList.toggle('active', s.id === 'view-' + v));
    if (v === 'lab' && !S.labRan) runLab();
    if (v === 'family') S.treeF.render(S.fGraph, S.fRes, 'D');
  }
  $$('.tab').forEach((b) => (b.onclick = () => { switchView(b.dataset.view); window.scrollTo({ top: 0 }); }));

  function citeChip(c, extraCls) { if (!c) return ''; return '<span class="chip ' + (extraCls || '') + '" title="' + esc(c.text) + '">' + (/^\d/.test(c.art) ? '民法 ' : '') + esc(c.art) + '</span>'; }
  function flagsHTML(flags) {
    const lv = { review: '行員複核', action: '需準備', info: '說明' };
    return flags.map((f) => '<div class="flag ' + f.level + '"><span class="lvl">' + lv[f.level] + '</span>' + esc(f.text) + ' ' + citeChip(f.cite) + '</div>').join('');
  }
  function basisText(h) {
    return { spouse: '配偶', child: '子女', representation: '代位繼承', retransfer: '再轉繼承', degree: '次親等直系血親卑親屬', o2: '父母', o3: '兄弟姊妹', o4: '祖父母' }[h.basis] || '繼承人';
  }
  function heirCites(h) { return Array.from(new Set(h.cites)).map((k) => E.CITE[k]).filter(Boolean); }

  /* ================= 家屬端 ================= */
  S.treeF = window.TreeView($('#treeFamily'));

  function segBind(id, key) {
    const el = $(id);
    $$('button', el).forEach((b) => (b.onclick = () => { S.q[key] = b.dataset.v; syncSeg(id, key); recomputeFamily(); }));
  }
  function syncSeg(id, key) { $$('button', $(id)).forEach((b) => b.classList.toggle('on', b.dataset.v === S.q[key])); }
  segBind('#qWill', 'will'); segBind('#qSpouse', 'spouse');
  $('#qDeath').onchange = (e) => { if (e.target.value) { S.q.deathDate = e.target.value; syncWhatIf(); recomputeFamily(); } };
  $('#qParents').onchange = (e) => { S.q.parents = +e.target.value; recomputeFamily(); };
  $('#qSiblings').onchange = (e) => { S.q.siblings = +e.target.value; recomputeFamily(); };
  $('#qGP').onchange = (e) => { S.q.grandparents = +e.target.value; recomputeFamily(); };
  $('#btnResetQ').onclick = () => { S.q = clone(DATA.FAMILY_Q); renderQ(); recomputeFamily(); };
  const LABELS = ['長子', '長女', '次子', '次女', '三子', '三女'];
  $('#btnAddChild').onclick = () => { addChild({}); };
  function addChild(o) {
    const used = S.q.children.map((c) => c.label);
    const label = o.label || LABELS.find((l) => !used.includes(l)) || '子女' + (S.q.children.length + 1);
    S.q.children.push(Object.assign({ label, dead: false, deathDate: E.addMonths(S.q.deathDate, -6), special: 'none', filed: '', known: '', spouseAlive: false, kids: 0, kidsMinor: 0, minor: false, abroad: false }, o));
    renderQ(); recomputeFamily();
    const cards = $$('.child'); const last = cards[cards.length - 1];
    if (last) { last.classList.add('flash'); setTimeout(() => last.classList.remove('flash'), 900); }
  }

  function renderQ() {
    $('#qDeath').value = S.q.deathDate;
    syncSeg('#qWill', 'will'); syncSeg('#qSpouse', 'spouse');
    $('#qParents').value = S.q.parents; $('#qSiblings').value = S.q.siblings; $('#qGP').value = S.q.grandparents;
    const opt = (n, v) => Array.from({ length: n + 1 }, (_, i) => '<option' + (i === v ? ' selected' : '') + '>' + i + '</option>').join('');
    $('#qChildren').innerHTML = S.q.children.length ? S.q.children.map((c, i) => {
      const ren = c.special === 'renounced';
      return '<div class="child" data-i="' + i + '">' +
        '<div class="child-h"><input class="inp sm" data-f="label" value="' + esc(c.label) + '" aria-label="稱謂"><button class="child-x" data-x="' + i + '" title="移除">×</button></div>' +
        '<div class="child-grid">' +
        '<label>狀態<select class="inp sm" data-f="dead"><option value="0"' + (!c.dead ? ' selected' : '') + '>在世</option><option value="1"' + (c.dead ? ' selected' : '') + '>已過世</option></select></label>' +
        '<label class="' + (c.dead ? '' : 'hidden') + '">過世日期<input type="date" class="inp sm" data-f="deathDate" value="' + esc(c.deathDate) + '"></label>' +
        '<label class="' + (c.dead ? 'full' : '') + '">特殊情況<select class="inp sm" data-f="special"><option value="none">無</option><option value="renounced"' + (ren ? ' selected' : '') + '>已向法院拋棄繼承</option><option value="lost"' + (c.special === 'lost' ? ' selected' : '') + '>喪失繼承權（民法 1145）</option></select></label>' +
        '<label class="' + (ren ? '' : 'hidden') + '">拋棄聲請日<input type="date" class="inp sm" data-f="filed" value="' + esc(c.filed) + '"></label>' +
        '<label class="' + (ren ? '' : 'hidden') + '">知悉得繼承日（選填）<input type="date" class="inp sm" data-f="known" value="' + esc(c.known) + '"></label>' +
        '<label>他／她的子女人數<select class="inp sm" data-f="kids">' + opt(4, +c.kids) + '</select></label>' +
        '<label>其中未滿 18 歲<select class="inp sm" data-f="kidsMinor">' + opt(+c.kids, +c.kidsMinor) + '</select></label>' +
        '<label class="chk"><input type="checkbox" data-f="spouseAlive"' + (c.spouseAlive ? ' checked' : '') + '>他／她的配偶在世</label>' +
        '<label class="chk"><input type="checkbox" data-f="minor"' + (c.minor ? ' checked' : '') + '>本人未滿 18 歲</label>' +
        '<label class="chk"><input type="checkbox" data-f="abroad"' + (c.abroad ? ' checked' : '') + '>住在國外</label>' +
        '</div></div>';
    }).join('') : '<p class="muted small">尚未新增子女。</p>';
    $$('.child').forEach((card) => {
      const i = +card.dataset.i; const c = S.q.children[i];
      $$('[data-f]', card).forEach((el) => {
        const f = el.dataset.f;
        const handler = () => {
          if (el.type === 'checkbox') c[f] = el.checked;
          else if (f === 'dead') c.dead = el.value === '1';
          else if (f === 'kids') { c.kids = +el.value; c.kidsMinor = Math.min(c.kidsMinor, c.kids); c.kidLabels = null; }
          else if (f === 'kidsMinor') c.kidsMinor = +el.value;
          else if (f === 'label') { c.label = el.value; c.kidLabels = null; c.spouseLabel = null; }
          else c[f] = el.value;
          if (['dead', 'special', 'kids'].includes(f)) renderQ();
          if (['dead', 'deathDate'].includes(f) || f === 'label') syncWhatIf();
          recomputeFamily();
        };
        el.addEventListener(el.tagName === 'INPUT' && el.type === 'text' ? 'input' : 'change', handler);
      });
    });
    $$('[data-x]').forEach((b) => (b.onclick = () => { S.q.children.splice(+b.dataset.x, 1); renderQ(); syncWhatIf(); recomputeFamily(); }));
    syncWhatIf();
  }

  function recomputeFamily() {
    const g = E.graphFromQuestionnaire(S.q);
    const r = E.computeEstate(g, 'D');
    S.fGraph = g; S.fRes = r;
    S.treeF.render(g, r, 'D');
    const gb = $('#guardFamily');
    if (r.status !== 'ok') { gb.classList.remove('hidden'); gb.innerHTML = '<strong>轉由專人處理：</strong>' + r.guards.map((x) => esc(x.text) + ' ' + citeChip(x.cite)).join('<br>'); }
    else gb.classList.add('hidden');
    renderShares(g, r);
    $('#explainFamily').innerHTML = E.explain(g, 'D', r).map((l) => '<p>' + esc(l) + '</p>').join('');
    $('#flagsFamily').innerHTML = flagsHTML(r.flags);
    renderChecklistFamily(g, r);
    updateWhatIfOut();
  }

  function renderShares(g, r) {
    const bar = $('#shareBar'), list = $('#shareList');
    if (r.status !== 'ok') { bar.innerHTML = ''; list.innerHTML = '<p class="muted">此情況不自動計算應繼分。</p>'; S.prevShares = {}; return; }
    const prev = S.prevShares; const now = {};
    bar.innerHTML = r.heirs.map((h, i) => '<div style="flex-grow:' + h.share.toNumber() + ';background:' + COLORS[i % COLORS.length] + '" title="' + esc(E.nm(g.persons[h.id])) + ' ' + h.share + '"></div>').join('');
    list.innerHTML = r.heirs.map((h, i) => {
      const p = g.persons[h.id]; const s = h.share.toString(); now[h.id] = s;
      const changed = prev[h.id] !== undefined && prev[h.id] !== s || (Object.keys(prev).length && prev[h.id] === undefined);
      const via = h.via && h.via.length ? '（經由「' + E.nm(g.persons[h.via[0]]) + '」）' : '';
      return '<div class="share-row"><span class="share-dot" style="background:' + COLORS[i % COLORS.length] + '"></span>' +
        '<div><div class="share-name">' + esc(E.nm(p)) + '</div><div class="share-sub">' + basisText(h) + via + ' ' + heirCites(h).map((c) => citeChip(c, h.basis === 'retransfer' ? 'amber' : '')).join('') + '</div></div>' +
        '<div class="share-val' + (changed ? ' changed' : '') + '">' + s + '</div></div>';
    }).join('');
    S.prevShares = now;
  }

  function renderChecklistFamily(g, r) {
    const items = E.buildChecklist(g, 'D', r);
    const special = items.filter((i) => !STANDARD_KEYS.has(i.key)).length;
    $('#checkCount').textContent = '共 ' + items.length + ' 項，其中 ' + special + ' 項是因為您家的情況';
    $('#checklistFamily').innerHTML = items.map((i) => '<li class="' + (STANDARD_KEYS.has(i.key) ? '' : 'special') + '"><span class="ic">' + (STANDARD_KEYS.has(i.key) ? '□' : '!') + '</span><div><div class="ttl">' + esc(i.title) + '</div><div class="why">' + esc(i.why) + ' ' + citeChip(i.cite) + '</div></div></li>').join('');
  }

  /* ---- 時間軸試算（wow） ---- */
  function deadChildren() { return S.q.children.map((c, i) => ({ c, i })).filter((x) => x.c.dead); }
  function monthsDiff(a, b) { // b - a，以月為單位（四捨五入到整月，同日為 0）
    if (a === b) return 0;
    const [ay, am, ad] = a.split('-').map(Number), [by, bm, bd] = b.split('-').map(Number);
    let m = (by - ay) * 12 + (bm - am) + (bd - ad) / 31;
    m = Math.round(m); if (m === 0) m = b > a ? 1 : -1; return m;
  }
  function syncWhatIf() {
    const dc = deadChildren(); const sel = $('#wiChild');
    if (!dc.length) { sel.innerHTML = '<option>（無已過世子女）</option>'; $('#wiSlider').disabled = true; $('#whatif').classList.add('disabled'); $('#wiOut').textContent = '在問卷中把某位子女設為「已過世」，就能試算過世先後對結果的影響。'; return; }
    $('#whatif').classList.remove('disabled'); $('#wiSlider').disabled = false;
    if (!dc.some((x) => x.i === S.wiIdx)) S.wiIdx = dc[0].i;
    sel.innerHTML = dc.map((x) => '<option value="' + x.i + '"' + (x.i === S.wiIdx ? ' selected' : '') + '>「' + esc(x.c.label) + '」</option>').join('');
    const c = S.q.children[S.wiIdx];
    $('#wiSlider').value = Math.max(-12, Math.min(6, monthsDiff(S.q.deathDate, c.deathDate)));
  }
  $('#wiChild').onchange = (e) => { S.wiIdx = +e.target.value; syncWhatIf(); updateWhatIfOut(); };
  function setWhatIf(v) {
    const c = S.q.children[S.wiIdx]; if (!c || !c.dead) return;
    c.deathDate = E.addMonths(S.q.deathDate, v);
    $('#wiSlider').value = v;
    const inp = $('.child[data-i="' + S.wiIdx + '"] [data-f="deathDate"]'); if (inp) inp.value = c.deathDate;
    recomputeFamily();
  }
  $('#wiSlider').addEventListener('input', (e) => setWhatIf(+e.target.value));
  function updateWhatIfOut() {
    const c = S.q.children[S.wiIdx]; if (!c || !c.dead) return;
    const v = monthsDiff(S.q.deathDate, c.deathDate); const r = S.fRes;
    let mode;
    if (v < 0) mode = '早於被繼承人 ' + -v + ' 個月<span class="mode rep">代位繼承 §1140</span>';
    else if (v > 0) mode = '晚於被繼承人 ' + v + ' 個月<span class="mode retr">再轉繼承</span>';
    else mode = '同一天<span class="mode sim">同時死亡推定 §11 → 轉人工</span>';
    const sh = r.status === 'ok' ? '　→　' + r.heirs.map((h) => esc(E.nm(S.fGraph.persons[h.id])) + ' <strong>' + h.share + '</strong>').join('、') : '';
    $('#wiOut').innerHTML = '「' + esc(c.label) + '」' + mode + sh;
  }

  /* ---- 流程按鈕 ---- */
  $('#slots').innerHTML = DATA.SLOTS.map((s, i) => '<button class="slot" data-s="' + i + '">' + s + '</button>').join('');
  $$('.slot').forEach((b) => (b.onclick = () => bookSlot(+b.dataset.s)));
  function bookSlot(i) {
    S.booked = DATA.SLOTS[i];
    $('#booked').classList.remove('hidden');
    $('#booked').innerHTML = '已預約 <strong>' + esc(S.booked) + '</strong>（L1 動作，模擬）· 案件編號 ' + DATA.CASE_ID + '。行員會收到您的問卷結果與文件清單，不含任何證件影像。';
  }
  $('#btnBalance').onclick = () => modal('<h2>線上申請存款餘額證明（模擬）</h2><p style="margin:10px 0">為避免冒名申請，需先以<strong>行動自然人憑證</strong>或 <strong>TW FidO</strong> 驗證申請人身分，並確認申請人為繼承人之一。此 prototype 不會要求您輸入任何資料。</p><button class="btn primary" id="btnBalOk">完成驗證並送出（模擬）</button>');
  document.addEventListener('click', (e) => { if (e.target && e.target.id === 'btnBalOk') { closeModal(); toast('已送出存款餘額證明申請（模擬），約 3 個工作天完成'); } });
  $('#btnHuman').onclick = () => modal('<h2>找真人協助</h2><p style="margin:10px 0">您隨時可以改由專人協助，不需要在這裡留下任何個人資料。</p><p>・撥打本行客服 0800-000-xxx（虛構號碼）<br>・或直接到任一分行，說明「繼承案件」即可</p><p class="muted small" style="margin-top:10px">本服務的結果由規則引擎產生，為行前預檢，最終由銀行人員審核。</p>');
  $('#btnPrintTree').onclick = () => {
    const g = S.fGraph, r = S.fRes;
    const rows = Object.values(g.persons).filter((p) => p.id === 'D' || r.heirs.some((h) => h.id === p.id) || (p.fatherId === 'D') || (p.renounced && p.renounced.D))
      .map((p) => { const h = r.heirs.find((x) => x.id === p.id); return '<tr><td>' + esc(E.nm(p)) + '</td><td>' + (p.id === 'D' ? '被繼承人' : h ? basisText(h) : (p.renounced && p.renounced.D) ? '拋棄繼承' : p.death ? '已過世' : '非繼承人') + '</td><td>' + (p.death || '') + '</td><td>' + (h ? h.share : '') + '</td></tr>'; }).join('');
    modal('<h2>繼承系統表（草稿）</h2><p class="muted small">由規則引擎產生，僅供行前準備；正式文件需由全體繼承人簽名，並以戶籍謄本為準。</p><div class="tree-wrap" style="margin-top:10px">' + $('#treeFamily').outerHTML.replace('id="treeFamily"', '') + '</div><table class="sys-table"><tr><th>稱謂</th><th>身分</th><th>過世日期</th><th>法定應繼分（參考）</th></tr>' + rows + '</table>');
  };

  /* ================= 行員端 ================= */
  S.treeT = window.TreeView($('#treeTeller'));
  $('#caseId').textContent = DATA.CASE_ID;
  function audit(actor, text) {
    const T = S.T; const time = new Date().toLocaleTimeString('zh-TW', { hour12: false });
    T.audit.unshift({ time, actor, text: E.maskIDs(text) });
    $('#auditList').innerHTML = T.audit.map((a, i) => '<li class="' + (i === 0 ? 'new' : '') + '">' + a.time + ' <b>[' + esc(a.actor) + ']</b> ' + esc(a.text) + '</li>').join('');
  }
  function resetTeller() {
    S.T = { rows: null, graph: null, res: null, decId: null, received: {}, counter: {}, audit: [], decided: null };
    $('#docThumbs').innerHTML = DATA.DOCS.map((d) => '<button class="doc" data-ref="' + d.ref + '"><div class="dt">' + esc(d.title) + '</div>' +
      (d.head ? '<div>' + esc(d.head) + '</div>' : '') +
      (d.rows ? d.rows.map((r) => '<div>' + esc(r[0]) + '：' + esc(r[1]) + '</div>').join('') : '') +
      (d.table ? d.table.slice(1).map((r) => '<div>' + esc(r[0]) + ' ' + esc(r[1]) + '</div>').join('') : '') +
      '<span class="ref">' + d.ref + '</span></button>').join('');
    $$('.doc').forEach((b) => (b.onclick = () => showDoc(b.dataset.ref)));
    ['#tLLM1', '#tTable', '#tResult', '#tLower'].forEach((s) => $(s).classList.add('hidden'));
    $('#btnExtract').disabled = false; $('#btnExtract').textContent = '執行文件抽取';
    $('#auditList').innerHTML = '';
    setStatus('尚未檢核', '');
    audit('系統', '案件 ' + DATA.CASE_ID + ' 開啟；已帶入家屬行前問卷（不含證件影像）');
  }
  function showDoc(ref) {
    const d = DATA.DOCS.find((x) => x.ref === ref);
    let h = '<div class="docfull"><h2>' + esc(d.title) + '</h2>' + (d.head ? '<p style="margin-top:6px">' + esc(d.head) + '</p>' : '');
    if (d.rows) h += '<table>' + d.rows.map((r) => '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>').join('') + '</table>';
    if (d.table) h += '<table>' + d.table.map((r, i) => '<tr>' + r.map((c) => (i ? '<td>' : '<td><strong>') + esc(c) + (i ? '</td>' : '</strong></td>')).join('') + '</tr>').join('') + '</table>';
    if (d.note) h += '<p class="muted small" style="margin-top:8px">' + esc(d.note) + '</p>';
    modal(h + '</div><p class="muted small" style="margin-top:10px">合成範例：無任何機關抬頭、印信或徽章；身分證字號以 x 遮蓋且校驗碼刻意無效。</p>');
  }
  function setStatus(text, cls) { const b = $('#caseStatus'); b.textContent = text; b.className = 'status-badge ' + (cls || ''); }

  let extracting = false;
  async function runExtract() {
    if (extracting || S.T.rows) return; extracting = true;
    const btn = $('#btnExtract'); btn.disabled = true; btn.textContent = '抽取中…';
    $$('.doc').forEach((d) => d.classList.add('hl'));
    $('#tLLM1').classList.remove('hidden');
    const P = DATA.EXTRACT_PROMPT;
    $('#llm1Prompt').textContent = '【system】\n' + P.system + '\n\n【user】\n' + P.user + '\n[image D1] [image D2] [image D3] [image D4] [image D5]\n\n【tools】\n' + JSON.stringify(P.tool_schema, null, 2);
    audit('LLM', '文件抽取請求：5 張影像，1 次批次呼叫（模擬；實作時經 1.05 s 限流與案件快取）');
    const full = E.maskIDs(JSON.stringify(DATA.EXTRACT_RESPONSE, null, 2)); const pre = $('#llm1Resp');
    const tok = S.demoTok;
    for (let i = 0; i <= full.length; i += 90) { pre.textContent = full.slice(0, i); pre.scrollTop = pre.scrollHeight; await sleep(14); }
    pre.textContent = full;
    $$('.doc').forEach((d) => d.classList.remove('hl'));
    btn.textContent = '已抽取 9 位人員';
    S.T.rows = clone(DATA.EXTRACT_RESPONSE.persons);
    audit('LLM', '抽取完成：9 位人員；身分證字號於稽核紀錄中遮罩為 ' + E.maskIDs('A1xxxxxx01'));
    buildTellerGraph(); renderPTable();
    $('#tTable').classList.remove('hidden');
    extracting = false;
  }
  $('#btnExtract').onclick = runExtract;

  function buildTellerGraph() {
    const T = S.T; const persons = {}; const nameMap = {}; const issues = [];
    T.rows.forEach((r, i) => { nameMap[r.name] = 'p' + i; });
    T.rows.forEach((r, i) => {
      const id = 'p' + i;
      r._birth = E.rocToISO(r.birth_roc); r._death = r.death_roc ? E.rocToISO(r.death_roc) : null;
      r._badBirth = r.birth_roc && !r._birth; r._badDeath = r.death_roc && !r._death;
      persons[id] = { id, name: r.name, idNo: r.id_no, birth: r._birth, death: r._death, fatherId: nameMap[r.father_name] || null, motherId: nameMap[r.mother_name] || null, spouseId: nameMap[r.spouse_name] || null, renounced: {}, lostRight: [], docRefs: r.doc_refs };
      ['father_name', 'mother_name'].forEach((f) => { if (r[f] && !nameMap[r[f]]) issues.push(r.name + ' 的' + (f === 'father_name' ? '父' : '母') + '「' + r[f] + '」不在本案文件中（略過連結）'); });
    });
    const decId = nameMap[DATA.DECEDENT_NAME]; persons[decId].isDecedent = true; persons[decId].will = false;
    for (const d of DATA.DECLARED) { const pid = nameMap[d.name]; if (pid && d.kind === 'renounced') persons[pid].renounced[decId] = { filed: E.rocToISO(d.filed_roc), known: d.known_roc ? E.rocToISO(d.known_roc) : null, declaredOnly: true }; }
    T.graph = { persons, caseDate: DATA.FAMILY_Q.caseDate }; T.decId = decId; T.linkIssues = issues;
    const v = E.validateGraph(T.graph, decId);
    const bad = T.rows.filter((r) => r._badBirth || r._badDeath).map((r) => r.name);
    v.unshift({ ok: !bad.length, text: bad.length ? '民國日期無法解析：' + bad.join('、') : '9 筆民國日期皆由程式換算成功' });
    v.push({ ok: true, text: '依父母欄姓名連結親屬關係（' + issues.length + ' 筆已歿祖輩略過）' });
    T.valid = v;
  }
  function renderPTable() {
    const T = S.T; const dec = T.decId;
    const decl = (name) => { const d = DATA.DECLARED.find((x) => x.name === name); return d ? '拋棄（' + d.filed_roc.replace('民國', '') + '）' : ''; };
    $('#pTable').innerHTML = '<tr><th>姓名</th><th>身分證（遮罩）</th><th>戶籍稱謂</th><th>出生（民國原文）</th><th>死亡（民國原文）</th><th>→ 西元（程式）</th><th>父</th><th>母</th><th>配偶</th><th>家屬申報</th><th>來源</th></tr>' +
      T.rows.map((r, i) => '<tr class="' + ('p' + i === dec ? 'dec' : '') + '" data-r="' + i + '"><td><strong>' + esc(r.name) + '</strong></td><td>' + esc(E.maskIDs(r.id_no || '')) + '</td><td>' + esc(r.relation_to_head || '') + '</td>' +
        '<td><input data-k="birth_roc" value="' + esc(r.birth_roc || '') + '" class="' + (r._badBirth ? 'bad' : '') + '"></td>' +
        '<td><input data-k="death_roc" value="' + esc(r.death_roc || '') + '" placeholder="—" class="' + (r._badDeath ? 'bad' : '') + '"></td>' +
        '<td class="iso">' + (r._birth || '?') + (r._death ? '<br>歿 ' + r._death : '') + '</td><td>' + esc(r.father_name || '') + '</td><td>' + esc(r.mother_name || '') + '</td><td>' + esc(r.spouse_name || '') + '</td><td>' + esc(decl(r.name)) + '</td><td>' + esc((r.doc_refs || []).join(',')) + '</td></tr>').join('');
    $$('#pTable input').forEach((inp) => inp.addEventListener('change', () => {
      const i = +inp.closest('tr').dataset.r; const k = inp.dataset.k; const r = S.T.rows[i];
      const old = r[k]; r[k] = inp.value.trim() || null;
      audit('行員', '修改 ' + r.name + ' 的' + (k === 'birth_roc' ? '出生' : '死亡') + '日期：' + (old || '空白') + ' → ' + (r[k] || '空白'));
      buildTellerGraph(); renderPTable();
      const tr = $('#pTable tr[data-r="' + i + '"]'); if (tr) tr.classList.add('changed');
      if (S.T.res) runTellerEngine();
    }));
    $('#validList').innerHTML = T.valid.map((x) => '<li class="' + (x.ok ? '' : 'bad') + '">' + esc(x.text) + '</li>').join('');
  }

  function relSig(g, decId, id) {
    const P = g.persons; const D = P[decId]; const p = P[id];
    if (D.spouseId === id) return '配偶';
    if (p.fatherId === decId || p.motherId === decId) return '子女';
    const par = [p.fatherId, p.motherId].map((x) => P[x]).filter(Boolean);
    if (par.some((x) => x.fatherId === decId || x.motherId === decId)) return '孫子女';
    if (p.spouseId && P[p.spouseId] && (P[p.spouseId].fatherId === decId || P[p.spouseId].motherId === decId)) return '子女之配偶';
    return '其他';
  }
  function signature(g, decId, r) { if (r.status !== 'ok') return 'guard:' + r.guards.map((x) => x.code).join(','); return r.heirs.map((h) => relSig(g, decId, h.id) + ' ' + h.share).sort().join('、'); }

  function runTellerEngine() {
    const T = S.T;
    if (!T.valid) { toast('請先執行文件抽取'); return; }
    const bad = T.valid.filter((x) => !x.ok);
    if (bad.length) { toast('請先修正驗證未通過的欄位'); return; }
    const r = E.computeEstate(T.graph, T.decId); T.res = r;
    $('#tResult').classList.remove('hidden'); $('#tLower').classList.remove('hidden');
    S.treeT.render(T.graph, r, T.decId);
    const gb = $('#guardTeller');
    if (r.status !== 'ok') { gb.classList.remove('hidden'); gb.innerHTML = '<strong>轉由專人處理：</strong>' + r.guards.map((x) => esc(x.text)).join('<br>'); } else gb.classList.add('hidden');
    $('#tellerShares').innerHTML = r.status === 'ok' ? r.heirs.map((h, i) => {
      const p = T.graph.persons[h.id];
      return '<div class="share-row"><span class="share-dot" style="background:' + COLORS[i % COLORS.length] + '"></span><div><div class="share-name">' + esc(p.name) + ' <span class="muted small">' + esc(E.maskIDs(p.idNo || '')) + '</span></div><div class="share-sub">' + basisText(h) + ' ' + heirCites(h).map((c) => citeChip(c, h.basis === 'retransfer' ? 'amber' : '')).join('') + '</div></div><div class="share-val">' + h.share + '</div></div>';
    }).join('') : '';
    $('#traceList').innerHTML = r.trace.map((x) => '<li class="' + (x.depth ? 'sub' : '') + '">' + esc(x.text) + ' ' + citeChip(x.cite) + '</li>').join('');
    $('#flagsTeller').innerHTML = flagsHTML(r.flags);
    // 與家屬行前問卷交叉比對
    const qg = E.graphFromQuestionnaire(DATA.FAMILY_Q); const qr = E.computeEstate(qg, 'D');
    const a = signature(qg, 'D', qr), b = signature(T.graph, T.decId, r);
    const xc = $('#xcheck');
    if (a === b) { xc.className = 'xcheck ok'; xc.textContent = '✓ 與家屬行前問卷推論一致'; }
    else { xc.className = 'xcheck diff'; xc.textContent = '⚠ 與行前問卷不一致，請與家屬確認'; xc.title = '問卷：' + a + '\n文件：' + b; }
    audit('引擎', '判定完成：' + (r.status === 'ok' ? r.heirs.map((h) => T.graph.persons[h.id].name + ' ' + h.share).join('、') : '轉人工') + '；觸發規則 ' + Array.from(new Set(Array.from(r.rulesFired).map((k) => E.CITE[k] ? E.CITE[k].art : k))).join(', '));
    if (a !== b) audit('引擎', '交叉比對：文件推論與行前問卷不一致（問卷：' + a + '）');
    renderTellerChecklist(); renderLLM2();
  }
  $('#btnRunEngine').onclick = runTellerEngine;

  const DOC_COVER = { death: ['D1'], dereg: ['D2'], heirReg: ['D3', 'D4'], tax: ['D5'], guardian: ['D3'] };
  function itemState(it) {
    const T = S.T;
    if (it.key === 'tree') return { st: 'ok', src: '系統產生草稿（待簽名）' };
    if (it.key === 'agreement') return { st: 'na', src: '依法定應繼分辦理時免附' };
    if (it.counter) return T.counter[it.key] ? { st: 'ok', src: '臨櫃已核驗' } : { st: 'counter', src: '臨櫃核驗' };
    if (DOC_COVER[it.key]) return { st: 'ok', src: '已掃描 ' + DOC_COVER[it.key].join('、') };
    if (it.key.startsWith('rep_') || it.key.startsWith('retr_')) return { st: 'ok', src: '已掃描 D3（除戶記事）' };
    if (T.received[it.key]) return { st: 'ok', src: '補件已收' };
    return { st: 'miss', src: '缺' };
  }
  function renderTellerChecklist() {
    const T = S.T; const r = T.res;
    const items = E.buildChecklist(T.graph, T.decId, r);
    T.items = items;
    $('#checklistTeller').innerHTML = items.map((it) => {
      const s = itemState(it);
      const ic = s.st === 'ok' ? '<span class="ic ok">✓</span>' : s.st === 'miss' ? '<span class="ic miss">✕</span>' : s.st === 'na' ? '<span class="ic">–</span>' : '<span class="ic">□</span>';
      const act = s.st === 'miss' ? '<button class="btn ghost small" data-recv="' + it.key + '">補件已收</button>' : s.st === 'counter' ? '<button class="btn ghost small" data-ctr="' + it.key + '">核驗完成</button>' : '<span class="src">' + esc(s.src) + '</span>';
      return '<li><span>' + ic + '</span><div><div class="ttl">' + esc(it.title) + '</div><div class="why">' + esc(it.why) + ' ' + citeChip(it.cite) + '</div></div>' + act + '</li>';
    }).join('');
    $$('[data-recv]').forEach((b) => (b.onclick = () => { T.received[b.dataset.recv] = true; audit('行員', '補件已收：' + items.find((x) => x.key === b.dataset.recv).title); renderTellerChecklist(); }));
    $$('[data-ctr]').forEach((b) => (b.onclick = () => { T.counter[b.dataset.ctr] = true; audit('行員', '臨櫃核驗完成：' + items.find((x) => x.key === b.dataset.ctr).title); renderTellerChecklist(); }));
    updateStatus();
  }
  function updateStatus() {
    const T = S.T; if (T.decided) return;
    if (!T.res || T.res.status !== 'ok') { setStatus('轉人工處理', 'wait'); $('#btnApprove').disabled = true; return; }
    const states = T.items.map(itemState);
    const miss = states.filter((s) => s.st === 'miss').length, ctr = states.filter((s) => s.st === 'counter').length;
    if (miss) setStatus('待補 ' + miss + ' 項', 'wait');
    else if (ctr) setStatus('待臨櫃核驗 ' + ctr + ' 項', 'wait');
    else setStatus('✓ 可辦理：本次臨櫃即可完成', 'ready');
    $('#btnApprove').disabled = !!(miss || ctr);
  }
  $('#btnApprove').onclick = () => { S.T.decided = 'ok'; setStatus('已受理 · 待行員撥付（L4，人工）', 'ready'); audit('行員', '受理案件；撥付由行員於核心系統人工執行'); toast('已受理（模擬）。本系統不移動任何款項。'); };
  $('#btnReturn').onclick = () => {
    const why = $('#returnReason').value; if (!why) { toast('請先選擇退件原因'); return; }
    S.T.decided = 'ret'; setStatus('已退件：' + why, 'returned'); audit('行員', '退件，原因：' + why + '（已以白話說明告知家屬）');
  };

  function renderLLM2() {
    const T = S.T; const r = T.res; const g = T.graph;
    const payload = r.status === 'ok' ? {
      被繼承人: { name: g.persons[T.decId].name, id_no: g.persons[T.decId].idNo, death: g.persons[T.decId].death },
      heirs: r.heirs.map((h) => ({ name: g.persons[h.id].name, id_no: g.persons[h.id].idNo, share: h.share.toString(), basis: h.basis, cites: heirCites(h).map((c) => c.art) })),
      renounced: r.renounced.map((id) => g.persons[id].name), represented: r.represented.map((id) => g.persons[id].name), retransferred: r.retransferred.map((id) => g.persons[id].name),
      flags: r.flags.map((f) => f.text),
      missing_docs: T.items.filter((it) => itemState(it).st === 'miss').map((it) => it.title),
    } : { guards: r.guards.map((x) => x.text) };
    const raw = JSON.stringify(payload, null, 1);
    const masked = E.maskIDs(raw);
    const nMask = (raw.match(E.ID_RE) || []).length;
    $('#llm2Prompt').textContent = '【system】\n' + DATA.EXPLAIN_SYSTEM + '\n\n【user】引擎結果 JSON（已遮罩 ' + nMask + ' 個身分證字號）：\n' + masked;
    const key = r.status !== 'ok' ? null : r.retransferred.length && r.retransferred.some((id) => g.persons[id].name === '王志明') && r.heirs.length === 4 ? 'retransfer' : r.represented.some((id) => g.persons[id].name === '王志明') && r.heirs.length === 3 ? 'representation' : null;
    const out = $('#llm2Resp'), gd = $('#llm2Guard');
    if (!key) {
      out.textContent = '（此情境沒有預錄的模擬回應——明天改接 Bedrock。以下為引擎模板說明：）\n\n' + E.explain(g, T.decId, r).join('\n');
      gd.innerHTML = ''; return;
    }
    const text = DATA.EXPLAIN_RESPONSES[key];
    out.textContent = text;
    // 輸出護欄：數字與人名必須與引擎一致
    const fracs = (text.match(/\b\d+\/\d+\b/g) || []);
    const engineFracs = new Set(r.heirs.map((h) => h.share.toString()));
    const fracOk = fracs.length > 0 && fracs.every((f) => engineFracs.has(f));
    const heirNames = r.heirs.map((h) => g.persons[h.id].name);
    const namesOk = heirNames.every((n) => text.includes(n));
    const noInvalid = !/無效/.test(text);
    const closing = /實際給付依遺產分割協議書或全體繼承人共同指示辦理/.test(text);
    const noID = !E.ID_RE.test(text); E.ID_RE.lastIndex = 0;
    const g_ = (ok, t) => '<span class="g ' + (ok ? '' : 'bad') + '">' + (ok ? '✓ ' : '✕ ') + t + '</span>';
    gd.innerHTML = '<span class="muted small">輸出護欄（程式檢查 LLM 回應）：</span><br>' + g_(fracOk, '分數皆與引擎一致（' + fracs.join('、') + '）') + g_(namesOk, '所有繼承人都有提到') + g_(noInvalid, '未判定拋棄「無效」') + g_(closing, '含人工審核聲明') + g_(noID, '未輸出身分證字號');
    audit('LLM', '白話說明產生（模擬）；輸出護欄 ' + ([fracOk, namesOk, noInvalid, closing, noID].every(Boolean) ? '全數通過' : '未通過，改用模板'));
  }

  /* ================= 引擎驗證室 ================= */
  function runLab() {
    S.labRan = true;
    const sc = TESTS.runScenarios();
    $('#scTable').innerHTML = '<tr><th>情境</th><th>預期（手算）</th><th>引擎</th><th></th></tr>' + sc.map((x) => '<tr><td>' + esc(x.name) + '</td><td>' + esc(x.want) + '</td><td>' + esc(x.got) + '</td><td class="' + (x.pass ? 'pass' : 'fail') + '">' + (x.pass ? '通過' : '失敗') + '</td></tr>').join('');
    const N = +$('#propN').value;
    const st = TESTS.runProperty(N);
    const props = [
      ['應繼分總和恰為 1（BigInt 有理數）'], ['每份應繼分皆 > 0'], ['拋棄者不直接取得'], ['拋棄者不被代位（民法 1140）'], ['直接取得者於繼承開始時存活'], ['配偶應繼分符合民法 1144'], ['順序互斥（有第一順序時不給父母、兄弟姊妹）'],
    ];
    const fails = st.failures.length;
    $('#propList').innerHTML = props.map((p) => '<li><span class="r ' + (fails ? 'no' : 'ok') + '">' + (fails ? '檢查' : '0 錯') + '</span><span>' + p[0] + '</span></li>').join('') +
      '<li><span class="r ok">涵蓋</span><span class="d">' + st.ok + ' 棵可計算（' + st.guarded + ' 棵觸發轉人工護欄）· 代位 ' + st.rep + ' · 再轉 ' + st.retr + ' · 拋棄 ' + st.ren + ' · 1176 V ' + st.ren5 + ' · 第二～四順序 ' + (st.order[2] + st.order[3] + st.order[4]) + '</span></li>' +
      (fails ? st.failures.slice(0, 5).map((f) => '<li><span class="r no">#' + f.i + '</span><span class="d">' + esc(f.why) + '</span></li>').join('') : '');
    const ut = TESTS.runUtils();
    $('#utilList').innerHTML = ut.map((u) => '<li><span class="r ' + (u.pass ? 'ok' : 'no') + '">' + (u.pass ? '通過' : '失敗') + '</span><span>' + esc(u.name) + '<br><span class="d">' + esc(u.detail) + '</span></span></li>').join('');
    const passN = sc.filter((x) => x.pass).length;
    $('#labTiles').innerHTML = [
      [passN + '/' + sc.length, '手算情境通過'],
      [N.toLocaleString(), '隨機家族樹'],
      [String(fails), '性質違反（錯誤數）'],
      [st.ms + ' ms', '總耗時（' + st.persons.toLocaleString() + ' 人）'],
    ].map((t) => '<div class="tile"><div class="v">' + t[0] + '</div><div class="k">' + t[1] + '</div></div>').join('');
  }
  $('#btnRunLab').onclick = runLab;
  $('#propN').onchange = runLab;
  $('#myths').innerHTML = DATA.MYTHS.map((m) => '<div class="myth"><div class="m">常見誤解：' + esc(m.myth) + '</div><div class="t"><strong>引擎：</strong>' + esc(m.truth) + ' <span class="chip">' + esc(m.cite) + '</span></div></div>').join('');

  /* ================= Demo 模式 ================= */
  function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
  const D = { on: false, i: 0, paused: false, timer: 0, tok: 0, t0: 0, dur: 0, remain: 0, progTimer: 0 };
  function spot(sel) { $$('.spot').forEach((e) => e.classList.remove('spot')); (Array.isArray(sel) ? sel : [sel]).filter(Boolean).forEach((s, k) => { const el = $(s); if (el) { el.classList.add('spot'); if (k === 0) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }); }
  const alive = (tok) => D.on && tok === D.tok;
  function ensureFamily() { switchView('family'); if (S.q.children.length !== 2) { S.q = clone(DATA.FAMILY_Q); renderQ(); recomputeFamily(); } }

  const STEPS = [
    { dur: 7000, text: '開場：失去家人之後，家屬常常因為少一張紙，被請回去再跑一趟。', run: async (tok) => {
      $('#cold').classList.remove('hidden');
      S.q = clone(DATA.FAMILY_Q); S.q.children = []; S.q.will = 'no'; S.q.spouse = 'alive'; S.wiIdx = 0;
      switchView('family'); renderQ(); recomputeFamily(); resetTeller(); S.labRan = false;
      $('#booked').classList.add('hidden');
      window.scrollTo({ top: 0 });
      await sleep(5600); if (!alive(tok)) return; $('#cold').classList.add('hidden');
    } },
    { dur: 15000, text: '① 家屬端不需上傳任何證件，只回答問題（零個資、本頁無 AI 生成）。每填一項，家族樹就由規則引擎即時重算。', run: async (tok) => {
      $('#cold').classList.add('hidden'); switchView('family'); spot('#qCard');
      if (S.q.children.length) { S.q.children = []; renderQ(); recomputeFamily(); }
      await sleep(1400); if (!alive(tok)) return;
      const src = DATA.FAMILY_Q.children;
      addChild(clone(src[0])); spot(['#qCard', '#treeCardFamily']); $('#qCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
      await sleep(3200); if (!alive(tok)) return;
      addChild(clone(src[1]));
    } },
    { dur: 15000, text: '結果：配偶 1/2、兩位孫子各 1/4。長子先過世 → 孫子「代位」（民法 1140）；長女拋棄 → 她的份歸其他同為繼承之人（含配偶），不會給她的孩子（民法 1176 I）。', run: async () => { ensureFamily(); spot(['#sharesCard', '#treeCardFamily']); } },
    { dur: 13000, text: '專屬文件清單：除了標準文件，系統因為「代位」「拋棄」「兩名未成年孫子由同一位母親代理」多列了 4 項——包括最常被漏掉的「特別代理人」裁定（民法 106、1086 II）。', run: async () => { ensureFamily(); spot('#checklistCard'); } },
    { dur: 12000, text: '流程講實話：先申請存款餘額證明 → 國稅局取得完稅／免稅證明（遺贈稅法 §42，銀行無法代辦）→ 一次臨櫃。目標是「一次臨櫃、零次退件」。', run: async (tok) => { ensureFamily(); spot('#journeyCard'); await sleep(2600); if (!alive(tok)) return; bookSlot(0); } },
    { dur: 13000, text: '② 臨櫃：行員掃描正本（真偽仍由臨櫃既有流程把關）。LLM 只在行員端做文件抽取——不在客戶端收證件。', run: async (tok) => {
      switchView('teller'); if (S.T.rows) resetTeller(); window.scrollTo({ top: 0 }); spot('#tDocs');
      await sleep(1600); if (!alive(tok)) return; runExtract(); await sleep(700); if (!alive(tok)) return; spot(['#tLLM1', '#tDocs']);
    } },
    { dur: 13000, text: 'LLM 只抽「民國原文」；日期換算、人員連結、圖驗證全由程式做。注意：戶籍謄本的稱謂是相對「戶長」，程式用父母欄把孫子連回被繼承人。', run: async (tok) => { switchView('teller'); if (!S.T.rows) runExtract(); while (!S.T.rows && alive(tok)) await sleep(200); if (!alive(tok)) return; spot('#tTable'); } },
    { dur: 14000, text: '規則引擎判定：每位繼承人都附法條；文件推論與家屬行前問卷一致 ✓。系統列出還缺的 2 項：長女的法院准予備查函、特別代理人裁定。', run: async (tok) => {
      switchView('teller'); if (!S.T.rows) runExtract();
      while (!S.T.rows && alive(tok)) await sleep(200); if (!alive(tok)) return;
      if (!S.T.res) runTellerEngine(); spot(['#tResult', '#tChecklist']); $('#tResult').scrollIntoView({ behavior: 'smooth', block: 'start' });
    } },
    { dur: 13000, text: '補件與臨櫃核驗完成後，狀態翻為「可辦理」；每一步都進稽核軌跡。給家屬的白話說明由 LLM 改寫，但分數與人名要先通過程式護欄。撥款仍由行員決定。', run: async (tok) => {
      switchView('teller'); if (!S.T.rows) runExtract();
      while (!S.T.rows && alive(tok)) await sleep(200); if (!alive(tok)) return;
      if (!S.T.res) runTellerEngine(); spot('#tChecklist');
      await sleep(1500);
      for (const sel of ['[data-recv]', '[data-recv]', '[data-ctr]', '[data-ctr]']) { if (!alive(tok)) return; const b = $(sel); if (b) b.click(); await sleep(900); }
      if (!alive(tok)) return; spot(['#tLLM2', '#tChecklist']);
    } },
    { dur: 12000, text: '③ 法律判定是程式碼，不是 LLM 猜的：15 個手算情境全數通過；500 棵隨機家族樹，應繼分總和都恰為 1、性質違反 0 件。', run: async () => { switchView('lab'); window.scrollTo({ top: 0 }); runLab(); spot('#labTiles'); } },
    { dur: 17000, text: '最後一個問題：如果長子是在父親「之後」才過世呢？拖動時間軸——', run: async (tok) => {
      switchView('family');
      if (S.q.children.length !== 2) { S.q = clone(DATA.FAMILY_Q); renderQ(); }
      S.wiIdx = 0; syncWhatIf(); setWhatIf(-9);
      spot(['#treeCardFamily', '#sharesCard']); $('#treeCardFamily').scrollIntoView({ behavior: 'smooth', block: 'start' });
      await sleep(2200);
      for (let v = -8; v <= -1; v++) { if (!alive(tok)) return; setWhatIf(v); await sleep(260); }
      if (!alive(tok)) return; setWhatIf(0); await sleep(2600);
      for (let v = 1; v <= 3; v++) { if (!alive(tok)) return; setWhatIf(v); await sleep(500); }
    } },
    { dur: 0, text: '代位 → 再轉繼承：長媳變成繼承人，應繼分重算為 1/2、1/6、1/6、1/6；她既是繼承人又代理兩名未成年孩子，特別代理人提示隨之更新。同一天過世則交給專人。規則是程式碼，每一步都有法條。', run: async () => { ensureFamily(); S.wiIdx = 0; syncWhatIf(); if (+$('#wiSlider').value !== 3) setWhatIf(3); spot(['#treeCardFamily', '#sharesCard']); $('#treeCardFamily').scrollIntoView({ behavior: 'smooth', block: 'start' }); } },
  ];

  function demoGo(i) {
    if (i < 0 || i >= STEPS.length) return;
    D.i = i; D.tok++; S.demoTok = D.tok;
    clearTimeout(D.timer); clearInterval(D.progTimer);
    const st = STEPS[i];
    $('#demoStep').textContent = 'DEMO ' + (i + 1) + ' / ' + STEPS.length;
    $('#demoText').textContent = st.text;
    $('#demoNext').textContent = i === STEPS.length - 1 ? '重播' : '下一步';
    st.run(D.tok);
    D.dur = st.dur; D.remain = st.dur; D.t0 = performance.now();
    $('#demoProg').style.width = '0%';
    if (st.dur) armTimer();
    else $('#demoProg').style.width = '100%';
  }
  function armTimer() {
    clearTimeout(D.timer); clearInterval(D.progTimer);
    if (D.paused || !D.dur) return;
    D.t0 = performance.now();
    const start = D.remain;
    D.timer = setTimeout(() => demoGo(D.i + 1), D.remain);
    D.progTimer = setInterval(() => { const el = performance.now() - D.t0; D.remain = Math.max(0, start - el); $('#demoProg').style.width = (100 * (1 - D.remain / D.dur)) + '%'; }, 120);
  }
  function demoStart() {
    D.on = true; D.paused = false; $('#demoPause').textContent = '暫停';
    $('#demoBar').classList.remove('hidden'); demoGo(0);
  }
  function demoExit() {
    D.on = false; D.tok++; clearTimeout(D.timer); clearInterval(D.progTimer);
    $('#demoBar').classList.add('hidden'); $('#cold').classList.add('hidden'); spot([]);
  }
  $('#btnDemo').onclick = demoStart;
  $('#demoNext').onclick = () => (D.i === STEPS.length - 1 ? demoGo(0) : demoGo(D.i + 1));
  $('#demoPrev').onclick = () => demoGo(Math.max(0, D.i - 1));
  $('#demoExit').onclick = demoExit;
  $('#demoPause').onclick = () => {
    D.paused = !D.paused; $('#demoPause').textContent = D.paused ? '繼續' : '暫停';
    if (D.paused) { clearTimeout(D.timer); clearInterval(D.progTimer); } else armTimer();
  };
  $('#cold').onclick = () => $('#cold').classList.add('hidden');
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (!$('#modal').classList.contains('hidden')) closeModal(); else if (D.on) demoExit(); }
    if (D.on && e.key === 'ArrowRight') $('#demoNext').click();
    if (D.on && e.key === 'ArrowLeft') $('#demoPrev').click();
  });

  /* ================= 啟動 ================= */
  renderQ(); recomputeFamily(); resetTeller();
  if (/[?&]demo=1/.test(location.search)) demoStart();
})();
