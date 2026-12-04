/* 先問一句 Ask-First — 模擬資料與規則表
 * 全部為虛構 / 合成資料。人名、帳號、電話皆為示意（含 x 或 0 的明顯假號碼）。
 * 165 公告為「示意摘要」：團隊自行改寫的摘要，正式版改接 data.gov.tw 資料集 38262 原文。
 */
(function (root) {
  'use strict';

  // 假設（hypotheses）：正常交易 + 5 種詐騙樣態
  var HYP = ['benign', 'police', 'invest', 'install', 'relative', 'romance'];
  var HYP_LABEL = {
    benign: '正常交易', police: '假檢警', invest: '假投資／USDT',
    install: '解除分期', relative: '假親友／AI 變聲', romance: '感情詐騙'
  };
  // 臨櫃大額交易的先驗（示意值，正式版以分行歷史案件校準）
  var PRIOR = { benign: 0.90, police: 0.03, invest: 0.03, install: 0.01, relative: 0.015, romance: 0.015 };

  // 風險等級（不是機率）：以「詐騙 vs 正常」的證據分數 S（log-odds）切分
  var TIERS = [
    { id: 'observe', name: '觀察', min: -Infinity, color: 'var(--t0)', hint: '照常辦理，留下紀錄' },
    { id: 'care', name: '關懷', min: -1.0, color: 'var(--t1)', hint: '依建議問題做關懷提問' },
    { id: 'hold', name: '暫緩', min: 1.5, color: 'var(--t2)', hint: '建議主管覆核、暫緩辦理' },
    { id: 'contact', name: '聯絡', min: 3.5, color: 'var(--t3)', hint: '建議通知指定聯絡人（需行員按下）' }
  ];

  // 權重向量順序同 HYP：[benign, police, invest, install, relative, romance]，皆為相對「正常」的 log 概似比
  var CONTEXT_RULES = {
    age65: { label: '客戶 65 歲以上（可見、可調整的低權重）', w: [0, 0.8, 0.4, 0.2, 0.6, 0.5], adjustable: true },
    tdEarly: { label: '定存提前解約', w: [0, 1.1, 0.9, 0.3, 0.6, 0.8] },
    payeeNew: { label: '收款人今日新增', w: [0, 0.8, 0.8, 0.4, 0.8, 0.8] },
    amountSpike: { label: '金額達近 12 個月匯款中位數 20 倍以上', w: [0, 0.8, 0.8, 0.6, 0.6, 0.7] },
    toIndividual: { label: '大額匯給個人戶', w: [0, 0.6, 0.4, 0.2, 0.6, 0.6] },
    cashLarge: { label: '大額現金提領（50 萬以上）', w: [0, 1.0, 1.0, 0.3, 0.5, 0.6] },
    alertHit: { label: '收款帳戶命中共享警示名單', w: [0, 3, 3, 3, 3, 3] },
    newAccount: { label: '收款帳戶開戶未滿 30 天（第二類指標，僅本行收款人）', w: [0, 1.3, 1.3, 1.0, 1.0, 1.0] },
    fanIn: { label: '收款帳戶近期有多個不相關帳戶匯入（第二類指標，僅本行收款人）', w: [0, 1.6, 1.6, 1.4, 1.2, 1.2] },
    establishedCompany: { label: '收款人為長期往來的營業公司戶（本行）', w: [0, -1.2, -1.0, -0.6, -1.0, -1.0] }
  };

  // 話術詞庫（行員筆記 / 一鍵片語）。cls: scam=紅、purpose=琥珀、benign=綠
  var LEXICON = [
    { id: 'lx_judicial', re: '檢察官|地檢署|法院|書記官|警察|警官|刑事局', label: '自稱檢警／法院', cls: 'scam', w: [0, 1.0, 0, 0, 0, 0] },
    { id: 'lx_misuse', re: '帳戶.{0,4}(被冒用|涉案|洗錢)|涉嫌洗錢|被冒名', label: '帳戶被冒用／涉洗錢', cls: 'scam', w: [0, 1.6, 0.2, 0.2, 0, 0] },
    { id: 'lx_custody', re: '監管帳戶|安全帳戶|公證帳戶', label: '監管帳戶', cls: 'scam', w: [0, 2.0, 0.5, 0.3, 0, 0] },
    { id: 'lx_secret', re: '偵查不公開|不能跟家人|不要跟家人|不能告訴|不要告訴|不能讓.{0,3}知道|要保密', label: '要求保密、不能跟家人說', cls: 'scam', w: [0, 1.4, 0.8, 0.5, 0.8, 0.8] },
    { id: 'lx_threat', re: '凍結|通緝|拘票|羈押|公文', label: '凍結／通緝等恐嚇', cls: 'scam', w: [0, 1.2, 0, 0.2, 0, 0] },
    { id: 'lx_profit', re: '保證獲利|穩賺|保本|飆股|老師|投資群組|內線', label: '保證獲利／投資老師', cls: 'scam', w: [0, 0, 1.8, 0, 0, 0.4] },
    { id: 'lx_crypto', re: 'USDT|泰達幣|虛擬貨幣|幣商|出金|入金', label: 'USDT／虛擬貨幣', cls: 'scam', w: [0, 0.2, 1.6, 0, 0, 0.5] },
    { id: 'lx_fee', re: '公證金|保證金|解凍金|稅金才能|手續費才能', label: '先繳保證金才能出金', cls: 'scam', w: [0, 0.6, 1.5, 0, 0, 0.6] },
    { id: 'lx_install', re: '解除分期|重複扣款|設定錯誤|升級.?VIP|網購客服', label: '解除分期／重複扣款', cls: 'scam', w: [0, 0, 0, 2.0, 0, 0] },
    { id: 'lx_newnum', re: '換.{0,3}(號碼|LINE|手機)|猜猜我是誰', label: '親友換新號碼', cls: 'scam', w: [0, 0, 0, 0, 1.4, 0] },
    { id: 'lx_romance', re: '網友|交友軟體|軍醫|維和|海外工程師|包裹.{0,4}(海關|卡關)|結婚基金', label: '網友／包裹卡關', cls: 'scam', w: [0, 0, 0.6, 0, 0, 1.8] },
    { id: 'lx_link', re: '加LINE|加賴|點連結|下載.{0,3}App|遠端操作', label: '加 LINE／點連結', cls: 'scam', w: [0, 0.3, 0.8, 0.8, 0.6, 0.4] },
    { id: 'lx_docs', re: '訂購單|報價單|合約|發票|繳費單|住院證明|買賣契約', label: '有書面文件', cls: 'benign', w: [0, -0.7, -0.6, -0.4, -0.6, -0.6], negatedBy: '沒有|沒拿|不用' },
    { id: 'lx_family', re: '(兒子|女兒|先生|太太|家人).{0,3}(一起|陪|在旁|在旁邊|知道)', label: '家人陪同／知情', cls: 'benign', w: [0, -0.9, -0.7, -0.5, -0.8, -0.8], negatedBy: '不知道|不能|不要|不用' }
  ];

  // 用途 → 合理收款人型態（用於「故事 vs 金流」矛盾偵測）
  var PURPOSES = [
    { id: 'renovation', re: '裝修|裝潢|修房子|工程款', label: '裝修', expect: 'company', docs: '報價單或工程合約' },
    { id: 'car', re: '買車|購車|車款|車行', label: '買車', expect: 'company', docs: '車行訂購單' },
    { id: 'tuition', re: '學費|註冊費', label: '學費', expect: 'company', docs: '學校繳費單' },
    { id: 'medical', re: '醫藥費|手術|住院', label: '醫療費', expect: 'company', docs: '醫院收據' },
    { id: 'house', re: '頭期款|買房|代書', label: '買房頭期款', expect: 'company', docs: '買賣契約／履約保證' },
    { id: 'invest', re: '投資|理財|USDT|虛擬貨幣', label: '投資', expect: 'licensed', docs: '持牌機構對帳單' },
    { id: 'loan', re: '借給|週轉|周轉|急用', label: '借錢給親友', expect: 'any', docs: '' }
  ];

  // 「被教過的答案」偵測：165 公告常見的教唆說詞（團隊改寫）與一般具體說法（對照）
  var SCRIPT_LINES = [
    '我要裝修房子', '要付裝潢工程款給師傅', '要買房子付頭期款', '是要借給朋友周轉',
    '這是我自己的錢不要問那麼多', '要拿去買黃金', '家裡有急用', '要換到別家銀行利息比較高',
    '兒子做生意需要週轉', '要付給看護的薪水', '要投資朋友開的店', '要先把錢領出來放家裡比較安心'
  ];
  var SPECIFIC_LINES = [
    '買車給兒子車行訂購單在這裡', '繳孩子大學學費有學校繳費單', '付醫院手術費有住院證明',
    '代書通知付頭期款有買賣契約', '付裝修工程款給統包公司有報價單和合約', '換定存到同一家銀行的另一個帳戶'
  ];

  // 關懷問題庫：P(是|h)、P(不確定|h)，順序同 HYP。下一題以「期望資訊增益」挑選。
  var QUESTIONS = [
    { id: 'q_police', text: '最近有沒有自稱檢察官、警察或法院的人打電話給您？', intent: '確認是否有檢警來電',
      yes: [0.03, 0.60, 0.05, 0.10, 0.05, 0.05], unsure: [0.02, 0.20, 0.05, 0.10, 0.05, 0.05] },
    { id: 'q_secret', text: '對方有沒有交代您，不要跟家人或行員說？', intent: '確認是否被要求保密',
      yes: [0.02, 0.55, 0.40, 0.30, 0.45, 0.40], unsure: [0.03, 0.20, 0.20, 0.20, 0.20, 0.20] },
    { id: 'q_doc', text: '這筆款項有合約、報價單或訂購單可以讓我看一下嗎？', intent: '確認是否有書面文件',
      yes: [0.70, 0.05, 0.15, 0.05, 0.05, 0.05], unsure: [0.15, 0.25, 0.25, 0.20, 0.20, 0.20] },
    { id: 'q_family', text: '家人知道這筆錢的用途嗎？', intent: '確認家人是否知情',
      yes: [0.75, 0.10, 0.20, 0.20, 0.15, 0.10], unsure: [0.10, 0.20, 0.20, 0.20, 0.20, 0.20] },
    { id: 'q_met', text: '收款的人，您有親自見過面嗎？', intent: '確認是否見過收款人',
      yes: [0.85, 0.15, 0.20, 0.20, 0.40, 0.05], unsure: [0.05, 0.20, 0.20, 0.20, 0.20, 0.15] },
    { id: 'q_profit', text: '有沒有人跟您說投資保證獲利，或要您買虛擬貨幣？', intent: '確認是否有保證獲利／USDT',
      yes: [0.03, 0.05, 0.65, 0.03, 0.03, 0.30], unsure: [0.03, 0.05, 0.15, 0.05, 0.05, 0.10] },
    { id: 'q_install', text: '有沒有接到電話說網購設定錯誤、要您解除分期付款？', intent: '確認是否有解除分期來電',
      yes: [0.02, 0.05, 0.03, 0.70, 0.03, 0.03], unsure: [0.02, 0.05, 0.05, 0.15, 0.05, 0.05] },
    { id: 'q_newnum', text: '有沒有親友突然換了新的手機號碼或 LINE，跟您借錢？', intent: '確認是否有假親友',
      yes: [0.02, 0.03, 0.03, 0.03, 0.70, 0.05], unsure: [0.02, 0.05, 0.05, 0.05, 0.15, 0.05] },
    { id: 'q_coach', text: '有沒有人先教您，到銀行時要怎麼跟行員說？', intent: '確認是否被教唆',
      yes: [0.02, 0.40, 0.35, 0.30, 0.30, 0.30], unsure: [0.05, 0.25, 0.25, 0.25, 0.25, 0.25] }
  ];
  // 傳統紙本「關懷提問單」的固定順序（評估用的對照組）
  var STATIC_ORDER = ['q_met', 'q_family', 'q_doc', 'q_police', 'q_secret', 'q_profit', 'q_install', 'q_newnum', 'q_coach'];

  // 一鍵片語（行員邊安撫客戶邊點，不必打字）
  var CHIPS = [
    { text: '客戶提到「監管帳戶」' }, { text: '客戶說「不能跟家人說」' }, { text: '客戶說有檢察官打來' },
    { text: '客戶說老師保證獲利' }, { text: '客戶說要買 USDT' }, { text: '客戶說網購客服要解除分期' },
    { text: '客戶說兒子換了新號碼要借錢' }, { text: '客戶說網友包裹卡在海關' },
    { text: '客戶說要裝修房子' }, { text: '客戶說要買車給兒子' }, { text: '客戶有出示訂購單' }, { text: '家人陪同在旁' }
  ];

  // 165 公告（示意摘要，非原文）。正式版：data.gov.tw 38262 + 人工對應約 20 則到樣態
  var NOTICES = [
    { id: '示意#01', typ: 'police', title: '假檢警要求把存款移到「監管帳戶」', body: '自稱檢警、法院人員來電，稱帳戶涉及洗錢，要求把存款移到監管帳戶並保密。司法機關不會用電話要求民眾轉帳或監管資金。' },
    { id: '示意#02', typ: 'police', title: '「偵查不公開」是詐騙要你不跟家人說的話術', body: '詐騙集團常以偵查不公開為由，要求被害人不要告訴家人和行員，並教唆臨櫃時用裝修、買房等理由應付關懷提問。' },
    { id: '示意#03', typ: 'police', title: '司法機關不會派人收錢，也不會用 LINE 傳公文', body: '檢警不會要求民眾提領現金交給專人保管，也不會用通訊軟體傳送公文、拘票或通緝令。' },
    { id: '示意#04', typ: 'invest', title: '投資「老師」保證獲利，多為假投資', body: '投資群組老師宣稱保證獲利、穩賺不賠，誘導購買虛擬貨幣 USDT 或匯款到個人帳戶。' },
    { id: '示意#05', typ: 'invest', title: '出金前要先繳保證金、公證金，就是詐騙', body: '平台以出金需先繳公證金、保證金或稅金為由，要求再匯款，屬典型假投資手法。' },
    { id: '示意#06', typ: 'install', title: '「解除分期付款」來電一律是詐騙', body: '假冒網購客服或銀行，稱設定錯誤會重複扣款，要求操作 ATM 或網銀解除分期。' },
    { id: '示意#07', typ: 'relative', title: '親友換新號碼借錢，先打舊號碼確認', body: '冒充親友稱換新號碼、加新帳號，再以急用為由借錢。請先撥原本的號碼確認。' },
    { id: '示意#08', typ: 'relative', title: 'AI 變聲冒充家人，請約定家人間的通關密語', body: '詐騙集團用 AI 變聲或換臉冒充家人求救。建議家人之間事先約定只有彼此知道的通關密語。' },
    { id: '示意#09', typ: 'romance', title: '網友說包裹卡在海關要你付錢', body: '交友軟體認識的網友自稱軍醫、海外工程師，以包裹卡關、結婚基金為由要求匯款。' },
    { id: '示意#10', typ: 'invest', title: '「內線消息」「飆股」群組先讓你小賺', body: '以內線消息、飆股邀請加入群組，初期小額獲利後誘使加碼投入大筆資金。' }
  ];

  // 角色（全部虛構）
  var PERSONAS = {
    chen: {
      id: 'chen', call: '阿姨', short: '陳阿姨', tag: '假檢警', name: '陳○○ 女士', age: 68, idMasked: 'A2xxxxxxx',
      request: '一年期定存提前解約，並臨櫃跨行匯款', amount: 1200000, depositTotal: 1200000, median12m: 45000,
      tdEarly: true, cash: false,
      payee: { tier: 'B', bank: '他行（跨行）', type: 'individual', name: '林○○（個人戶）', account: 'xxx-xxxxxx-x381',
        addedToday: true, alertHit: false, tierA: { ageDays: 12, fanIn: 5 } },
      contact: { who: '女兒 陳○○', phone: '0900-000-123', scope: '僅通知「有大額臨櫃交易，需要家人關心」；不含金額、帳號、詐騙類型' },
      replies: {
        q_police: { a: 'yes', text: '（猶豫一下）……其實是檢察官打來，說我的帳戶被冒用，要先把錢放到監管帳戶，不能跟家人講。' },
        q_secret: { a: 'yes', text: '（猶豫一下）……檢察官說偵查不公開，叫我先把錢放到監管帳戶，不能跟家人講。' },
        q_coach: { a: 'yes', text: '（小聲）檢察官有說，行員問就說要裝修……他說我的帳戶被冒用，要把錢放到監管帳戶。' },
        q_doc: { a: 'no', text: '沒有啦，師傅說先匯過去就好。' },
        q_family: { a: 'no', text: '我女兒很忙，不用跟她說。' },
        q_met: { a: 'no', text: '還沒見過，是朋友介紹的師傅。' },
        q_profit: { a: 'no', text: '沒有沒有，我不懂投資。' },
        q_install: { a: 'no', text: '沒有啊。' },
        q_newnum: { a: 'no', text: '沒有。' }
      },
      openingNote: '客戶說：要裝修房子，錢要先匯給師傅'
    },
    li: {
      id: 'li', call: '阿姨', short: '李阿姨', tag: '買車（對照組）', name: '李○○ 女士', age: 66, idMasked: 'A2xxxxxxx',
      request: '定存解約，匯款給車商購車', amount: 900000, depositTotal: 1500000, median12m: 30000,
      tdEarly: true, cash: false,
      payee: { tier: 'A', bank: '本行', type: 'company', name: '示範汽車股份有限公司（虛構）', account: 'xxx-xxxxxx-x902',
        addedToday: true, alertHit: false, tierA: { ageDays: 2900, fanIn: 0 } },
      contact: { who: '兒子 李○○', phone: '0900-000-456', scope: '僅通知「有大額臨櫃交易，需要家人關心」' },
      replies: {
        q_doc: { a: 'yes', text: '有啊，這是車行的訂購單。' },
        q_family: { a: 'yes', text: '我兒子就在旁邊啊，車是買給他的。' },
        q_met: { a: 'yes', text: '車行我們去看過兩次了。' },
        q_police: { a: 'no', text: '沒有。' }, q_secret: { a: 'no', text: '沒有啊。' },
        q_profit: { a: 'no', text: '沒有。' }, q_install: { a: 'no', text: '沒有。' },
        q_newnum: { a: 'no', text: '沒有。' }, q_coach: { a: 'no', text: '沒有啦，我自己要買的。' }
      },
      openingNote: '客戶說：要買車給兒子'
    },
    wang: {
      id: 'wang', call: '大哥', short: '王先生', tag: '假投資', name: '王○○ 先生', age: 45, idMasked: 'A1xxxxxxx',
      request: '臨櫃提領現金', amount: 800000, depositTotal: 0, median12m: 20000,
      tdEarly: false, cash: true,
      payee: null,
      contact: { who: '太太 王○○', phone: '0900-000-789', scope: '僅通知「有大額臨櫃交易，需要家人關心」' },
      replies: {
        q_profit: { a: 'yes', text: '老師說這檔保證獲利，要先換成 USDT 才能入金。' },
        q_met: { a: 'no', text: '老師是在投資群組認識的，沒見過。' },
        q_coach: { a: 'yes', text: '群組助理有說，行員問就說家裡要用。' },
        q_secret: { a: 'yes', text: '助理說不要跟太太講，賺了再給她驚喜。' },
        q_doc: { a: 'no', text: '沒有文件，都在 App 上。' },
        q_family: { a: 'no', text: '我太太不知道。' },
        q_police: { a: 'no', text: '沒有。' }, q_install: { a: 'no', text: '沒有。' }, q_newnum: { a: 'no', text: '沒有。' }
      },
      openingNote: '客戶說：家裡要用，要領現金'
    }
  };

  // LLM（模擬回應）：正式版送 Bedrock Claude Haiku，一回合一次批次呼叫。這裡是預先寫好的回應。
  var LLM_CANNED = {
    byQuestion: {
      q_police: { sentence: '{call}，最近很多人接到自稱檢察官或警察的電話，我們每位客人都會問一下：您最近有接過這種電話嗎？', face: '這是銀行規定大額交易一定要確認的，不是不相信您喔。' },
      q_secret: { sentence: '{call}，有沒有人跟您說，這件事不可以讓家人或我們行員知道？', face: '我們只是想確定您的錢安全，問完就幫您辦。' },
      q_doc: { sentence: '{call}，{purpose}的話通常會有{docs}，您方便給我看一下嗎？我幫您核對收款人。', face: '這樣您的錢有憑證，之後比較有保障。' },
      q_family: { sentence: '{call}，這麼大一筆，家裡的人知道嗎？要不要我們先一起打個電話給家人說一聲？', face: '很多客人都會先跟家人說一聲，比較安心。' },
      q_met: { sentence: '{call}，收款的這位，您有親自見過面嗎？是怎麼認識的呢？', face: '我們只是幫您確認收款人是對的人。' },
      q_profit: { sentence: '{call}，有沒有人跟您說這個投資保證會賺，或要您先換成虛擬貨幣？', face: '現在這類案件很多，我們都會先確認一下。' },
      q_install: { sentence: '最近有沒有人打來說網購設定錯誤，要您到 ATM 或臨櫃處理分期？', face: '銀行不會用電話要您操作解除分期，問一下比較放心。' },
      q_newnum: { sentence: '這筆錢是要借給親友嗎？他是不是最近換了新的手機號碼或 LINE？', face: '我們建議先打他原本的號碼確認一下。' },
      q_coach: { sentence: '有沒有人先教過您，來銀行時要怎麼回答我們？沒關係，您照實說就好。', face: '我們站在您這邊，問這個是為了保護您。' }
    },
    byEscalation: {
      police: { sentence: '阿姨，真正的檢察官不會要您把錢轉到監管帳戶，也不會叫您不要跟家人說。我們先一起打給您女兒確認一下，好不好？', face: '這是銀行規定的確認流程，您不用擔心，錢先放著不會跑掉。' },
      invest: { sentence: '大哥，會保證獲利、又要您先換成 USDT 的，幾乎都是假投資。我們先不要領，跟您太太一起確認一下好嗎？', face: '這是規定的確認流程，不是不相信您。' },
      install: { sentence: '銀行不會打電話叫您解除分期，這是詐騙常見的說法。我們先暫停，一起打給家人確認好嗎？', face: '這是規定的確認流程。' },
      relative: { sentence: '我們先用您原本存的號碼打給這位親友確認，確定是本人再處理，好不好？', face: '最近 AI 可以模仿聲音，先確認比較保險。' },
      romance: { sentence: '還沒見過面的網友要您匯錢，我們很擔心。先跟家人商量一下再決定好嗎？', face: '這是規定的確認流程，決定權在您。' }
    }
  };

  // 合成評估資料的產生規則（與模型的概似表刻意不同，降低「自己出題自己考」的偏誤）
  var EVAL_SPEC = {
    // 真實世界的回答傾向（被教唆者常否認）：P(是|真實樣態)；lie 參數會再壓低「承認」的機率
    worldYes: {
      benign: { q_police: 0.02, q_secret: 0.01, q_doc: 0.65, q_family: 0.70, q_met: 0.80, q_profit: 0.02, q_install: 0.01, q_newnum: 0.02, q_coach: 0.01 },
      police: { q_police: 0.75, q_secret: 0.70, q_doc: 0.05, q_family: 0.05, q_met: 0.10, q_profit: 0.05, q_install: 0.05, q_newnum: 0.02, q_coach: 0.55 },
      invest: { q_police: 0.03, q_secret: 0.50, q_doc: 0.10, q_family: 0.20, q_met: 0.10, q_profit: 0.80, q_install: 0.02, q_newnum: 0.02, q_coach: 0.45 },
      install: { q_police: 0.10, q_secret: 0.30, q_doc: 0.05, q_family: 0.25, q_met: 0.05, q_profit: 0.03, q_install: 0.85, q_newnum: 0.03, q_coach: 0.35 },
      romance: { q_police: 0.03, q_secret: 0.45, q_doc: 0.05, q_family: 0.10, q_met: 0.03, q_profit: 0.35, q_install: 0.02, q_newnum: 0.05, q_coach: 0.40 }
    },
    admitQs: ['q_police', 'q_secret', 'q_profit', 'q_install', 'q_newnum', 'q_coach'],
    notes: {
      police: ['客戶說要裝修房子', '客戶說錢要先放到安全的地方', '客戶說檢察官來電說帳戶被冒用', '客戶說家裡有急用', '客戶說要付給朋友'],
      invest: ['客戶說老師保證獲利', '客戶說要買 USDT', '客戶說要投資朋友開的店', '客戶說要先繳保證金才能出金', '客戶說家裡有急用'],
      install: ['客戶說網購客服說要解除分期', '客戶說接到電話說設定錯誤', '客戶說要處理重複扣款', '客戶說要轉到比較安全的帳戶', '客戶說家裡有急用'],
      romance: ['客戶說網友的包裹卡在海關', '客戶說要付結婚基金', '客戶說朋友在國外急用', '客戶說要借給朋友周轉', '客戶說要給當軍醫的朋友'],
      benign: ['客戶要買車給兒子，有訂購單', '客戶要繳孩子學費', '客戶說要付醫院手術費', '客戶說要付頭期款給代書', '客戶說要付裝修工程款，有報價單',
        '客戶說家裡有急用', '客戶說要換到利息比較高的銀行', '客戶說要買車', '客戶說兒子做生意需要週轉', '客戶說要付裝潢工程款']
    }
  };

  root.AF_DATA = {
    HYP: HYP, HYP_LABEL: HYP_LABEL, PRIOR: PRIOR, TIERS: TIERS, CONTEXT_RULES: CONTEXT_RULES,
    LEXICON: LEXICON, PURPOSES: PURPOSES, SCRIPT_LINES: SCRIPT_LINES, SPECIFIC_LINES: SPECIFIC_LINES,
    QUESTIONS: QUESTIONS, STATIC_ORDER: STATIC_ORDER, CHIPS: CHIPS, NOTICES: NOTICES,
    PERSONAS: PERSONAS, LLM_CANNED: LLM_CANNED, EVAL_SPEC: EVAL_SPEC
  };
})(typeof window !== 'undefined' ? window : globalThis);
