/* 模擬資料：全部虛構。人名、帳號、電話、身分證號皆為明顯假資料。 */
(function (root) {
  'use strict';
  var SD = root.SD || (typeof require !== 'undefined' ? require('./engine.js') : null);
  var T = SD.ts;

  /* ---------- 族群（合成 90 天行為） ---------- */
  var PERSONAS = {
    office:   { label: '上班族',     hourW: [1, .5, .3, .2, .2, .3, 2, 5, 9, 7, 4, 4, 8, 7, 3, 3, 3, 4, 6, 9, 10, 9, 7, 3], sessPerDay: 1.1, txPerSess: 0.45, mu: Math.log(2500), sd: 0.9, newPayee: 0.035, secChange: 0.004, ewallet: 0.06, access: 0.01, fastGap: 0.08, dwellFast: 0.03 },
    night:    { label: '夜班工作者', hourW: [8, 9, 7, 4, 2, 1, 1, 1, 3, 4, 2, 1, 1, 2, 6, 8, 8, 6, 3, 1, 1, 1, 3, 6], sessPerDay: 1.0, txPerSess: 0.4, mu: Math.log(1800), sd: 0.9, newPayee: 0.03, secChange: 0.004, ewallet: 0.08, access: 0.01, fastGap: 0.08, dwellFast: 0.03 },
    retiree:  { label: '退休族',     hourW: [.2, .1, .1, .1, .3, 1, 4, 7, 9, 9, 7, 5, 3, 4, 6, 5, 4, 3, 2, 2, 1, .5, .3, .2], sessPerDay: 0.5, txPerSess: 0.5, mu: Math.log(4000), sd: 0.8, newPayee: 0.03, secChange: 0.003, ewallet: 0.02, access: 0.03, fastGap: 0.05, dwellFast: 0.02 },
    student:  { label: '學生',       hourW: [6, 4, 2, 1, .3, .2, .3, 1, 2, 3, 5, 7, 8, 6, 5, 5, 6, 7, 8, 9, 10, 10, 9, 8], sessPerDay: 1.3, txPerSess: 0.5, mu: Math.log(800), sd: 1.0, newPayee: 0.08, secChange: 0.006, ewallet: 0.2, access: 0.01, fastGap: 0.12, dwellFast: 0.05 },
    merchant: { label: '小商家',     hourW: [1, .5, .2, .2, .2, .5, 2, 4, 7, 9, 10, 9, 8, 9, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1.5], sessPerDay: 2.5, txPerSess: 1.4, mu: Math.log(9000), sd: 1.0, newPayee: 0.10, secChange: 0.005, ewallet: 0.05, access: 0.01, fastGap: 0.25, dwellFast: 0.05 }
  };

  /* ---------- 主角（虛構） ---------- */
  var wang = Object.assign({}, PERSONAS.office, { fixed: [{ id: 'MOM', amount: 5000, dom: 5, hour: 20 }, { id: 'CARD', amount: 12000, dom: 15, hour: 21 }] });
  var lin = Object.assign({}, PERSONAS.night, { fixed: [{ id: 'LANDLORD', amount: 18000, dom: 1, hour: 2 }] });
  var CUSTOMERS = {
    wang: { name: '王小明', age: 34, persona: '上班族', id: 'A1xxxxxxx', phone: '0900-000-xxx', trusted: '王媽媽（信任聯絡人，0900-000-xxx）', note: '上週點開一個假的「追劇 App」下載連結', baseline: SD.buildBaseline(SD.genHistory(wang, 11, 90)) },
    lin: { name: '林小芳', age: 29, persona: '夜班護理師', id: 'B2xxxxxxx', phone: '0900-000-xxx', trusted: '—', note: '每月 1 日下班後（約 02:30）轉房租給房東', baseline: SD.buildBaseline(SD.genHistory(lin, 23, 90)) }
  };

  /* ---------- 收款人（虛構帳號，xxx 遮罩） ---------- */
  var PAYEES = {
    M1: { name: '人頭帳戶 甲', acct: '999-0000-xxx-381', kind: 'person', mule: true, ageDays: 12, fanIn: 6 },
    M2: { name: '人頭帳戶 乙', acct: '999-0000-xxx-552', kind: 'person', mule: true, ageDays: 9, fanIn: 4 },
    M3: { name: '他行帳戶 丙', acct: '998-0000-xxx-117', kind: 'person', mule: null },
    M4: { name: '他行帳戶 丁', acct: '997-0000-xxx-640', kind: 'person', mule: null },
    M5: { name: '他行帳戶 戊', acct: '996-0000-xxx-903', kind: 'person', mule: null },
    D1: { name: '他行帳戶 己', acct: '995-0000-xxx-207', kind: 'person', mule: null },
    EW1: { name: '電子支付 A 儲值', acct: '電支帳戶 xxx-019', kind: 'ewallet', mule: null },
    EW2: { name: '電子支付 B 儲值', acct: '電支帳戶 xxx-774', kind: 'ewallet', mule: null },
    GC1: { name: '電商平台禮券', acct: '休眠電商帳戶 xxx-2015', kind: 'giftcard', mule: null },
    LANDLORD: { name: '房東 陳先生', acct: '999-0000-xxx-020', kind: 'person', mule: false }
  };

  function tx(t, p, amt, dwell) { return { t: t, type: 'transfer', payee: p, kind: PAYEES[p].kind, amount: amt, dwellMs: dwell }; }
  function add(t, p) { return { t: t, type: 'add_payee', payee: p, kind: PAYEES[p].kind }; }
  var D = 90;

  var SCENARIOS = [
    {
      id: 'A', short: 'A 夜間盜轉', title: '情境 A：清晨 17 筆盜轉（依公開報導型態重建）', customer: 'wang',
      desc: '王小明的手機被假追劇 App 植入遠端控制程式。凌晨 02:07 以本人手機、本人密碼與 OTP 登入，關閉指紋登入與裝置綁定後，把 17 筆小額拆到 3 個人頭帳戶、2 個電支儲值與禮券，每筆都低於限額。',
      events: [
        { t: T(D, 2, 7, 10), type: 'login', access: true },
        { t: T(D, 2, 8, 5), type: 'sec_change', what: 'biometric_off' },
        { t: T(D, 2, 8, 50), type: 'sec_change', what: 'device_rebind' },
        add(T(D, 2, 10, 20), 'M1'), add(T(D, 2, 11, 40), 'M2'),
        tx(T(D, 2, 12, 30), 'M1', 12000, 420), tx(T(D, 2, 14, 10), 'M2', 15000, 380),
        add(T(D, 2, 15, 30), 'EW1'), tx(T(D, 2, 17, 0), 'EW1', 10000, 410),
        tx(T(D, 2, 20, 0), 'M1', 14000, 390),
        add(T(D, 2, 21, 30), 'EW2'), tx(T(D, 2, 23, 0), 'EW2', 13000, 400),
        add(T(D, 2, 25, 30), 'M3'), tx(T(D, 2, 27, 0), 'M3', 12500, 450),
        tx(T(D, 2, 30, 0), 'EW1', 14500, 380),
        add(T(D, 2, 32, 30), 'GC1'), tx(T(D, 2, 34, 0), 'GC1', 18000, 420),
        tx(T(D, 2, 37, 0), 'EW2', 12000, 400), tx(T(D, 2, 41, 0), 'M2', 13500, 390),
        tx(T(D, 2, 44, 0), 'EW1', 11000, 410), tx(T(D, 2, 48, 0), 'GC1', 16000, 380),
        tx(T(D, 2, 51, 0), 'M3', 10000, 430), tx(T(D, 2, 54, 0), 'EW2', 14000, 400),
        tx(T(D, 2, 58, 0), 'GC1', 15500, 410), tx(T(D, 3, 1, 0), 'EW1', 12000, 390),
        tx(T(D, 3, 4, 0), 'EW2', 17000, 400)
      ]
    },
    {
      id: 'B', short: 'B 不碰設定', title: '情境 B：攻擊者學乖了：不關指紋、不改設定', customer: 'wang',
      desc: '同一位客戶、另一種手法。攻擊者不碰任何安全設定，而且這次沒有無障礙／操作節奏訊號（例如 iPhone）。單一硬規則完全不會觸發，只剩累積證據能抓。',
      events: [
        { t: T(D, 1, 35, 0), type: 'login', access: null },
        add(T(D, 1, 37, 0), 'M4'), tx(T(D, 1, 39, 0), 'M4', 8800, null),
        add(T(D, 1, 42, 0), 'EW1'), tx(T(D, 1, 44, 0), 'EW1', 9500, null),
        tx(T(D, 1, 49, 0), 'M4', 9200, null),
        add(T(D, 1, 53, 0), 'GC1'), tx(T(D, 1, 55, 0), 'GC1', 12000, null),
        tx(T(D, 2, 0, 0), 'EW1', 9800, null),
        add(T(D, 2, 6, 0), 'M5'), tx(T(D, 2, 8, 0), 'M5', 9000, null),
        tx(T(D, 2, 13, 0), 'EW1', 9600, null), tx(T(D, 2, 19, 0), 'GC1', 11000, null),
        tx(T(D, 2, 25, 0), 'M5', 8700, null), tx(T(D, 2, 31, 0), 'EW1', 9900, null)
      ]
    },
    {
      id: 'C', short: 'C 慢速滴漏', title: '情境 C：慢速滴漏：連續 3 晚、每筆不到 1 萬（困難案例）', customer: 'wang',
      desc: '攻擊者每晚只在 23 點後轉 2～3 筆、每筆低於 NT$10,000，第一晚新增的收款人第二晚就「不算新」了。這是我們抓得比較晚的案例，誠實呈現。',
      events: [
        { t: T(88, 23, 18, 0), type: 'login', access: null },
        add(T(88, 23, 20, 0), 'D1'), tx(T(88, 23, 26, 0), 'D1', 8600, null), tx(T(88, 23, 52, 0), 'D1', 9100, null),
        { t: T(89, 23, 47, 0), type: 'login', access: null },
        tx(T(89, 23, 50, 0), 'D1', 8900, null), tx(T(90, 0, 18, 0), 'D1', 9400, null),
        { t: T(90, 23, 35, 0), type: 'login', access: null },
        tx(T(90, 23, 38, 0), 'D1', 9300, null), add(T(90, 23, 40, 0), 'EW1'), tx(T(90, 23, 42, 0), 'EW1', 9700, null),
        tx(T(91, 0, 5, 0), 'D1', 9200, null)
      ]
    },
    {
      id: 'D', short: 'D 夜班護理師', title: '情境 D：夜班護理師 02:30 轉房租（正常交易）', customer: 'lin',
      desc: '林小芳下班後在凌晨 02:30 轉房租給房東，這是她每個月都在做的事。如果「凌晨就擋」，她會被每月騷擾一次。',
      events: [
        { t: T(D, 2, 30, 0), type: 'login', access: false },
        { t: T(D, 2, 31, 30), type: 'transfer', payee: 'LANDLORD', kind: 'person', amount: 18000, dwellMs: 3400 }
      ]
    }
  ];
  SCENARIOS.forEach(function (s) {
    s.baseline = CUSTOMERS[s.customer].baseline;
    s.payees = {}; Object.keys(PAYEES).forEach(function (k) { s.payees[k] = PAYEES[k]; });
  });

  /* ---------- 客戶訊息：原因碼 → 核定句型（不用 LLM 寫給客戶） ---------- */
  var TEMPLATES = {
    SEC: '您的帳戶在 {t} 關閉了「{what}」，隨後立即出現轉帳。',
    NEW: '收款帳戶是您第一次轉帳的對象。',
    CASHOUT: '款項流向電子支付儲值或禮券，這是常見的詐騙出金方式。',
    HOUR: '這次登入時段（{t}）與您平常的使用習慣不同。',
    FAST: '多筆轉帳在幾分鐘內連續發生。',
    MULE: '收款帳戶近期有可疑的資金匯入紀錄。',
    ADD_N: '同一次登入內新增了多個收款人。',
    ACCESS: '您的手機可能有程式正在遠端操作畫面。'
  };
  var CUSTOMER_FOOTER = '為保護您的存款，本行已暫停這幾筆交易，款項尚未入帳。我們將由客服專線 (02) 0000-0000 致電您登記的電話；您也可撥打 165 反詐騙專線。本行不會要求您提供密碼或 OTP。暫停會在確認後 30 分鐘內解除。';

  /* ---------- LLM（模擬回應）：只給分析師，不給客戶 ---------- */
  var LLM = {
    model: 'Bedrock · Claude Haiku（正式版）／本 prototype 為預先產生的模擬回應',
    system: '你是銀行詐欺營運中心的值班助理。只根據提供的事件時間軸與規則命中撰寫；不得推測未提供的事實；不得產生寫給客戶的文字；輸出 JSON。',
    user: function (caseObj) {
      return JSON.stringify({
        task: '產生 analyst_summary（120 字內）、call_script（外撥回電腳本，5 句內）、open_questions（最多 3 點）',
        customer_ref: 'CUST-DEMO-0001（已去識別化）',
        decision: caseObj.decision,
        cusum: caseObj.cusum,
        thresholds: caseObj.thresholds,
        top_reasons: caseObj.reasons,
        timeline: caseObj.timeline
      }, null, 2);
    },
    response: {
      analyst_summary: '02:07 以本人綁定手機登入（2FA 通過），1 分鐘內關閉指紋登入並解除裝置綁定，屬「裝置本身可能已被控制」型態。隨後新增 2 個收款人，第 1 筆轉給開戶僅 12 天、有 6 個無關帳戶匯入的帳戶。累積證據在第 1 筆轉帳時已超過暫停門檻，系統未採計本機推播確認，改為外撥回電與信任聯絡人確認。外撥無人接聽；信任聯絡人回覆「不是本人在操作」。',
      call_script: [
        '您好，這裡是示範銀行安全中心，我們不會詢問您的密碼或 OTP。',
        '今天凌晨 2 點 7 分，您的帳戶在您的手機上關閉了指紋登入並新增收款人，請問是您本人操作的嗎？',
        '請問您最近是否下載過非官方商店的 App，例如追劇或停車費繳費 App？',
        '這幾筆款項目前已暫停、尚未入帳。建議您先將手機關閉網路，我們會協助您重設網銀密碼。',
        '如需報案，可撥打 165；我們也會把收款帳戶提報為疑似人頭帳戶。'
      ],
      open_questions: [
        '手機是否安裝來路不明的 App（需客戶確認，系統無法得知）',
        '收款帳戶 丙 為他行帳戶，需經跨行通報確認是否為人頭',
        '是否有其他通路（ATM、臨櫃）同時異常'
      ]
    },
    responseB: {
      analyst_summary: '01:35 本人綁定手機登入，未變更任何安全設定，也沒有裝置端提議訊號。此時段為客戶 90 天內極少使用的時段。新增他行收款人後第 1 筆轉帳進入冷卻（本機推播確認），隨即綁定新電支帳戶並儲值，形成「新收款人 → 電支儲值」出金鏈，累積證據在第 2 筆超過暫停門檻。單一硬規則在此案不會觸發。',
      call_script: [
        '您好，這裡是示範銀行安全中心，我們不會詢問您的密碼或 OTP。',
        '今天凌晨 1 點 35 分，您的帳戶新增了收款人並儲值到一個新的電子支付帳戶，請問是您本人嗎？',
        '目前這幾筆款項已暫停、尚未入帳。',
        '請問您的手機最近是否安裝過非官方商店的 App？',
        '如果不是您本人，我們會協助您重設密碼，並提報收款帳戶。'
      ],
      open_questions: ['第 1 筆本機推播已被「確認」，需確認是否本人按下', '電支帳戶綁定時間與客戶手機狀態']
    },
    responseC: {
      analyst_summary: '連續三晚（23 點後）對同一個第一晚才新增的他行帳戶轉帳，每筆 NT$8,600～9,400，均低於非約定限額。單晚證據不足，跨 session 累積（半衰期 2 天）到第 3 晚第 5 筆超過暫停門檻；第 3 晚同時新增電支儲值。前 4 筆已入帳（共 NT$36,000），需追討。',
      call_script: [
        '您好，這裡是示範銀行安全中心，我們不會詢問您的密碼或 OTP。',
        '過去三個晚上，您的帳戶每晚都轉帳給同一個新的收款帳戶，請問您認識這個收款人嗎？',
        '今晚的轉帳已暫停、尚未入帳。',
        '如果不是您本人，我們會立即協助您通報並嘗試圈存已入帳的款項。'
      ],
      open_questions: ['前 4 筆已入帳，需啟動跨行圈存', '客戶是否知情（可能為詐騙話術引導，而非盜用）']
    }
  };

  /* ---------- Campaign：今晚被暫停的案件（虛構） ---------- */
  var CASES = [
    { id: '王小明', time: '02:12', payees: ['人頭 甲 ‑381', '人頭 乙 ‑552', '電支 A'], amount: 27000 },
    { id: '陳大文', time: '02:26', payees: ['人頭 甲 ‑381', '電支 A', '禮券 平台'], amount: 15500 },
    { id: '李小華', time: '02:41', payees: ['人頭 乙 ‑552', '人頭 庚 ‑806'], amount: 22000 },
    { id: '張美玲', time: '03:05', payees: ['人頭 庚 ‑806', '禮券 平台'], amount: 9800 },
    { id: '黃志明', time: '03:18', payees: ['人頭 甲 ‑381', '人頭 庚 ‑806', '電支 A'], amount: 31000 },
    { id: '吳淑芬', time: '01:52', payees: ['他行 辛 ‑415'], amount: 6000 },
    { id: '周建宏', time: '03:40', payees: ['電支 C'], amount: 4800 }
  ];
  // 今晚其他客戶新增過這些收款人（尚未轉帳）
  var RECENT_ADDS = [
    { cust: '客戶 DEMO-2291', payee: '人頭 庚 ‑806', time: '03:22' },
    { cust: '客戶 DEMO-4810', payee: '人頭 甲 ‑381', time: '03:31' }
  ];

  var DATA = { PERSONAS: PERSONAS, CUSTOMERS: CUSTOMERS, PAYEES: PAYEES, SCENARIOS: SCENARIOS, TEMPLATES: TEMPLATES, CUSTOMER_FOOTER: CUSTOMER_FOOTER, LLM: LLM, CASES: CASES, RECENT_ADDS: RECENT_ADDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = DATA;
  else root.SD_DATA = DATA;
})(this);
