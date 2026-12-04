/* =====================================================================
 * 模擬資料（全部虛構）。人名為常見虛構姓名，身分證字號一律使用 x 遮蓋格式，
 * 且校驗碼刻意無效，不可能對應到真實人物。不含任何真實個資或真實銀行資料。
 * 用 <script src> 載入，雙擊 index.html（file://）也能運作。
 * ===================================================================== */
window.DEMO = (function () {
  'use strict';

  /* ---------- 家屬端：行前問卷（零個資，只有稱謂） ---------- */
  const FAMILY_Q = {
    caseDate: '2026-12-04',
    deathDate: '2026-06-08',
    will: 'no',
    spouse: 'alive',
    parents: 0, siblings: 2, grandparents: 0,
    agreement: false,
    children: [
      { label: '長子', sex: 'M', dead: true, deathDate: '2025-09-20', special: 'none', spouseAlive: true, spouseLabel: '長媳', kids: 2, kidsMinor: 2, kidLabels: ['長孫', '次孫'], minor: false, abroad: false },
      { label: '長女', sex: 'F', dead: false, deathDate: '', special: 'renounced', filed: '2026-08-20', known: '', spouseAlive: false, kids: 1, kidsMinor: 1, kidLabels: ['外孫女'], minor: false, abroad: false },
    ],
  };

  /* ---------- 臨櫃：掃描的合成文件（無任何官方印信、徽章或機關抬頭） ---------- */
  const DOCS = [
    {
      ref: 'D1', type: '死亡證明書', title: '死亡證明書（合成範例）', covers: ['death'],
      rows: [['姓名', '王大明'], ['身分證字號', 'A1xxxxxx01'], ['出生日期', '民國40年3月12日'], ['死亡日期', '民國115年6月8日'], ['死亡原因', '（範例略）']],
    },
    {
      ref: 'D2', type: '除戶戶籍謄本', title: '除戶戶籍謄本（合成範例）', covers: ['dereg'],
      head: '戶長：王大明',
      table: [['稱謂', '姓名', '出生', '記事'], ['戶長', '王大明', '民國40年3月12日', '民國115年6月8日死亡除戶'], ['配偶', '林美華', '民國43年7月2日', '']],
      note: '父母欄：王大明—父 王土、母 李阿春（皆已歿）',
    },
    {
      ref: 'D3', type: '戶籍謄本', title: '戶籍謄本（合成範例）', covers: ['heirReg', 'rep'],
      head: '戶長：陳雅婷',
      table: [['稱謂', '姓名', '出生', '記事'], ['戶長', '陳雅婷', '民國70年4月9日', ''], ['夫', '王志明', '民國66年1月15日', '民國114年9月20日死亡除戶；父 王大明 母 林美華'], ['長子', '王小安', '民國100年5月3日', '父 王志明 母 陳雅婷'], ['次子', '王小樂', '民國103年2月14日', '父 王志明 母 陳雅婷']],
      note: '稱謂是「相對於戶長」，不是相對於被繼承人——需由程式用父母欄連結。',
    },
    {
      ref: 'D4', type: '戶籍謄本', title: '戶籍謄本（合成範例）', covers: ['heirReg'],
      head: '戶長：張建宏',
      table: [['稱謂', '姓名', '出生', '記事'], ['戶長', '張建宏', '民國68年10月1日', ''], ['妻', '王淑芬', '民國69年11月30日', '父 王大明 母 林美華'], ['長女', '張小晴', '民國105年8月8日', '父 張建宏 母 王淑芬']],
    },
    {
      ref: 'D5', type: '遺產稅免稅證明書', title: '遺產稅免稅證明書（合成範例）', covers: ['tax'],
      rows: [['被繼承人', '王大明'], ['證明書編號', 'DEMO-TAX-0000-xxxx'], ['核發日期', '民國115年11月18日'], ['說明', '合成範例，非政府文書']],
    },
  ];

  /* ---------- 臨櫃：家屬事先申報（來自行前問卷，非文件） ---------- */
  const DECLARED = [
    { name: '王淑芬', kind: 'renounced', filed_roc: '民國115年8月20日', known_roc: '', note: '家屬申報已向法院聲明拋棄；法院准予備查函尚未提出' },
  ];

  /* ---------- LLM #1：文件抽取（行員端；模擬回應） ---------- */
  const EXTRACT_PROMPT = {
    system:
      '你是銀行臨櫃的文件抽取助手。你只負責「抽取」，不判斷任何法律效果，也不計算應繼分。\n' +
      '規則：\n' +
      '1. 日期一律保留文件上的「民國原文字串」，不要換算成西元。\n' +
      '2. 稱謂是相對於該戶戶長，請照抄，並另外抽出父、母、配偶姓名欄。\n' +
      '3. 看不清楚的欄位填 null，並在 uncertain 陣列說明，不要猜。\n' +
      '4. 只能呼叫 tool「record_persons」輸出，不要輸出其他文字。',
    user: '附件：5 張臨櫃掃描影像（D1 死亡證明書、D2 除戶謄本、D3 戶籍謄本、D4 戶籍謄本、D5 遺產稅免稅證明書）。請抽取所有人員。',
    tool_schema: {
      name: 'record_persons',
      input_schema: {
        type: 'object', required: ['documents', 'persons'],
        properties: {
          documents: { type: 'array', items: { type: 'object', properties: { doc_ref: { type: 'string' }, doc_type: { enum: ['死亡證明書', '除戶戶籍謄本', '戶籍謄本', '遺產稅免稅證明書', '法院准予備查函', '其他'] } } } },
          persons: {
            type: 'array', items: {
              type: 'object', required: ['name', 'doc_refs'],
              properties: {
                name: { type: 'string' }, id_no: { type: ['string', 'null'] }, relation_to_head: { type: ['string', 'null'] },
                birth_roc: { type: ['string', 'null'] }, death_roc: { type: ['string', 'null'] },
                father_name: { type: ['string', 'null'] }, mother_name: { type: ['string', 'null'] }, spouse_name: { type: ['string', 'null'] },
                doc_refs: { type: 'array', items: { type: 'string' } },
              },
            },
          },
          uncertain: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  };
  const EXTRACT_RESPONSE = {
    documents: [
      { doc_ref: 'D1', doc_type: '死亡證明書' }, { doc_ref: 'D2', doc_type: '除戶戶籍謄本' }, { doc_ref: 'D3', doc_type: '戶籍謄本' },
      { doc_ref: 'D4', doc_type: '戶籍謄本' }, { doc_ref: 'D5', doc_type: '遺產稅免稅證明書' },
    ],
    persons: [
      { name: '王大明', id_no: 'A1xxxxxx01', relation_to_head: '戶長', birth_roc: '民國40年3月12日', death_roc: '民國115年6月8日', father_name: '王土', mother_name: '李阿春', spouse_name: '林美華', doc_refs: ['D1', 'D2', 'D5'] },
      { name: '林美華', id_no: 'A2xxxxxx02', relation_to_head: '配偶', birth_roc: '民國43年7月2日', death_roc: null, father_name: null, mother_name: null, spouse_name: '王大明', doc_refs: ['D2'] },
      { name: '王志明', id_no: 'A1xxxxxx03', relation_to_head: '夫', birth_roc: '民國66年1月15日', death_roc: '民國114年9月20日', father_name: '王大明', mother_name: '林美華', spouse_name: '陳雅婷', doc_refs: ['D3'] },
      { name: '陳雅婷', id_no: 'A2xxxxxx04', relation_to_head: '戶長', birth_roc: '民國70年4月9日', death_roc: null, father_name: null, mother_name: null, spouse_name: '王志明', doc_refs: ['D3'] },
      { name: '王小安', id_no: 'A1xxxxxx05', relation_to_head: '長子', birth_roc: '民國100年5月3日', death_roc: null, father_name: '王志明', mother_name: '陳雅婷', spouse_name: null, doc_refs: ['D3'] },
      { name: '王小樂', id_no: 'A1xxxxxx06', relation_to_head: '次子', birth_roc: '民國103年2月14日', death_roc: null, father_name: '王志明', mother_name: '陳雅婷', spouse_name: null, doc_refs: ['D3'] },
      { name: '王淑芬', id_no: 'A2xxxxxx07', relation_to_head: '妻', birth_roc: '民國69年11月30日', death_roc: null, father_name: '王大明', mother_name: '林美華', spouse_name: '張建宏', doc_refs: ['D4'] },
      { name: '張建宏', id_no: 'A1xxxxxx08', relation_to_head: '戶長', birth_roc: '民國68年10月1日', death_roc: null, father_name: null, mother_name: null, spouse_name: '王淑芬', doc_refs: ['D4'] },
      { name: '張小晴', id_no: 'A2xxxxxx09', relation_to_head: '長女', birth_roc: '民國105年8月8日', death_roc: null, father_name: '張建宏', mother_name: '王淑芬', spouse_name: null, doc_refs: ['D4'] },
    ],
    uncertain: ['D2 父母欄之王土、李阿春僅記載姓名，無出生日期；已歿，不影響本案。'],
  };

  /* ---------- LLM #2：白話說明（只能改寫引擎結果；模擬回應） ---------- */
  const EXPLAIN_SYSTEM =
    '你是銀行的說明助手，對象是剛失去家人的家屬。請用溫和、簡短、白話的繁體中文改寫下方「引擎結果 JSON」。\n' +
    '硬性規則：不得新增、刪除或改變任何繼承人、分數、法條；不得提供稅務或投資建議；不得說任何拋棄繼承「無效」；\n' +
    '最後一句必須說明「實際給付依遺產分割協議書或全體繼承人共同指示辦理，最終由銀行人員審核」。';
  const EXPLAIN_RESPONSES = {
    representation:
      '林女士您好，先向您和家人致上慰問。我們依照您提供的文件，先幫您整理好王大明先生的繼承情形：\n\n' +
      '• 這次由配偶林美華女士，以及兩位孫子王小安、王小樂一起繼承。\n' +
      '• 長子王志明先生在父親之前過世，依民法第 1140 條，由他的兩個孩子「代位」繼承原本屬於他的那一份。\n' +
      '• 長女王淑芬女士已向法院拋棄繼承；依民法第 1176 條第 1 項，她的那一份歸給其他同為繼承之人（含配偶），不會轉給她的孩子。\n' +
      '• 所以法定應繼分（參考）是：林美華 1/2、王小安 1/4、王小樂 1/4。\n\n' +
      '還需要補兩樣東西：① 王淑芬女士的法院准予備查函；② 因為兩位孫子都未滿 18 歲、由媽媽陳雅婷女士一起代理，若要簽遺產分割協議書，需要向法院聲請選任特別代理人。\n\n' +
      '實際給付依遺產分割協議書或全體繼承人共同指示辦理，最終由銀行人員審核。',
    retransfer:
      '林女士您好，先向您和家人致上慰問。依照目前的文件，王志明先生是在父親「之後」才過世，所以情況和代位不同：\n\n' +
      '• 王志明先生先繼承了父親遺產中屬於他的一份，這一份再由他自己的繼承人——太太陳雅婷女士和兩位孩子——繼承（再轉繼承）。\n' +
      '• 長女王淑芬女士已拋棄繼承，依民法第 1176 條第 1 項，她的一份歸其他同為繼承之人（含配偶）。\n' +
      '• 法定應繼分（參考）：林美華 1/2、陳雅婷 1/6、王小安 1/6、王小樂 1/6。\n\n' +
      '陳雅婷女士本身也是繼承人，又要代理兩位未成年孩子，若簽遺產分割協議書，需要向法院聲請選任特別代理人。\n\n' +
      '實際給付依遺產分割協議書或全體繼承人共同指示辦理，最終由銀行人員審核。',
  };

  /* ---------- 常見誤解（非 LLM 實測；明天以 Bedrock 實測後再更新） ---------- */
  const MYTHS = [
    { myth: '女兒拋棄繼承，她那一份會給她的小孩。', truth: '不會。拋棄視為自始不是繼承人，不發生代位；應繼分歸其他同為繼承之人（含配偶）。', cite: '民法 1140、1176 I' },
    { myth: '兒子比父親晚幾個月過世，孫子一樣是「代位繼承」。', truth: '不是。兒子已經繼承，他的一份先歸入他的遺產，再由他的配偶與子女繼承（再轉繼承），媳婦也會成為繼承人。', cite: '再轉繼承（民法 1147、1148）' },
    { myth: '配偶一定拿一半。', truth: '不一定。與子女同為繼承時和每一股平均（例如 3 名子女時是 1/4）；與父母或兄弟姊妹同為繼承時才是 1/2；與祖父母時是 2/3。', cite: '民法 1144' },
    { myth: '媽媽可以幫兩個未成年孩子一起簽遺產分割協議書。', truth: '通常不行。一人同時代理多名未成年人，或本身也是繼承人，屬利益相反，須聲請法院選任特別代理人。', cite: '民法 106、1086 II' },
  ];

  const SLOTS = ['12/04（五）10:30', '12/07（一）14:00', '12/08（二）09:30'];

  return { FAMILY_Q, DOCS, DECLARED, EXTRACT_PROMPT, EXTRACT_RESPONSE, EXPLAIN_SYSTEM, EXPLAIN_RESPONSES, MYTHS, SLOTS, CASE_ID: 'DEMO-1204-001', DECEDENT_NAME: '王大明' };
})();
