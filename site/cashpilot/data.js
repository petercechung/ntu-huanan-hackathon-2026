/* 週轉雷達 Supplier Radar — 模擬資料（全部虛構）
 * - SME、客戶、發票、帳戶、人名、統編皆為虛構，前綴 DEMO-。
 * - 上市客戶的月營收序列為「示意資料」，形狀仿照 TWSE t187ap05_L 欄位；
 *   明天的正式版會以 TWSE OpenAPI + FinMind 歷史資料替換（見 README）。
 * - 利率為示意值；正式版以央行公開資料（Rate.csv、EG2BM01、EG45M01）替換。
 * 以 <script src> 載入，不用 fetch()，因此 file:// 也能開。
 */
(function (root) {
  'use strict';

  // ---------- 模擬時鐘 ----------
  // 上市公司須於次月 10 日前公告月營收；12/4 能看到的最新資料是「10 月營收」（11/10 前公告）。
  // 因此故事設定在 2026-11-10 08:00，agent 於公告日自動喚醒。
  var SIM = {
    today: '2026-11-10',
    clock: '2026-11-10 08:00',
    horizonDays: 91, // 13 週
    revenueMonthLatest: '2026-10',
    revenueMonthPrev: '2026-09',
    revenuePublished: '2026-11-10'
  };

  // ---------- 上市客戶月營收（示意，單位：新台幣億元）----------
  // 36 個月：2023-11 … 2026-10。索引 35 = 2026-10，34 = 2026-09。
  function months() {
    var out = [], y = 2023, m = 11;
    for (var i = 0; i < 36; i++) {
      out.push(y + '-' + (m < 10 ? '0' + m : m));
      m++; if (m > 12) { m = 1; y++; }
    }
    return out;
  }
  var ANCHORS = [
    { id: 'A', name: '上市客戶甲', sector: '電子零組件', badge: '虛構關係 · 示意營收',
      rev: [191.2,190.0,182.6,168.4,144.1,176.5,189.7,192.1,203.2,202.8,210.8,214.4,194.4,205.7,200.4,185.4,149.9,178.7,189.3,199.3,212.1,214.8,226.6,222.8,223.3,216.7,205.9,206.7,173.8,212.1,204.5,211.1,221.8,232.0,242.5,173.8] },
    { id: 'B', name: '上市客戶乙', sector: '汽車零組件', badge: '虛構關係 · 示意營收',
      rev: [100.4,95.4,95.1,92.5,75.9,93.4,96.2,93.8,101.6,107.9,100.7,108.4,105.5,99.7,102.0,92.6,77.4,98.8,100.7,105.0,110.1,109.1,111.8,109.4,112.1,104.3,103.1,92.8,81.7,98.7,106.7,99.8,105.0,113.1,120.9,120.5] },
    { id: 'C', name: '上市客戶丙', sector: '電子代工', badge: '示意營收',
      rev: [626.8,589.4,654.4,578.5,497.1,644.7,664.2,662.6,687.7,709.2,765.8,754.4,727.1,703.3,635.0,657.9,567.3,665.3,615.2,673.9,739.1,678.9,750.3,804.5,708.7,769.2,727.1,653.2,581.2,701.9,704.7,759.2,730.9,755.7,826.7,772.4] },
    { id: 'D', name: '上市客戶丁', sector: '零售通路', badge: '示意營收',
      rev: [56.0,56.5,56.3,49.5,42.1,51.8,53.0,54.5,58.7,56.5,61.7,59.1,57.8,57.8,57.5,52.7,45.3,53.7,55.0,57.4,58.2,60.1,62.4,62.9,61.9,59.4,60.5,53.5,45.8,54.6,56.4,59.6,59.7,62.1,66.3,60.6] },
    { id: 'E', name: '上市客戶戊', sector: '面板', badge: '示意營收',
      rev: [210.1,217.2,214.9,196.5,165.5,207.7,208.6,206.9,245.8,227.8,224.2,234.1,224.5,218.2,185.6,193.2,181.2,193.2,209.1,227.0,233.1,245.3,215.2,235.7,227.6,230.2,231.2,174.9,185.5,194.1,221.3,204.5,230.0,246.7,204.4,214.5] }
  ];

  // ---------- 主角 SME ----------
  var SME = {
    id: 'DEMO-0001',
    name: 'DEMO-大里精密股份有限公司',
    short: '大里精密',
    owner: '王小明（虛構）',
    taxId: 'DEMO-12xxxxx8',
    staff: 35,
    industry: 'CNC 精密零件',
    rm: '示範銀行 中小企業 RM 林小華（虛構）'
  };

  // 帳戶：本行帳戶由銀行自有資料取得；他行帳戶「現行」為客戶上傳對帳單解析，「未來」才是開放金融第二階段企業版。
  var ACCOUNTS = [
    { id: 'ACC-1', bank: '示範銀行 Demo Bank', type: '活期存款', no: '0000-xxx-xx1', bal: 730000, source: '本行自有資料' },
    { id: 'ACC-2', bank: '他行 A（虛構）', type: '活期存款', no: '0000-xxx-xx2', bal: 860000, source: '客戶上傳對帳單 PDF → 解析' },
    { id: 'ACC-3', bank: '他行 B（虛構）', type: '活期存款', no: '0000-xxx-xx3', bal: 310000, source: '客戶上傳對帳單 PDF → 解析' }
  ];
  var TIME_DEPOSIT = { id: 'TD-1', bank: '示範銀行 Demo Bank', amount: 1000000, rate: 0.0172, opened: '2026-04-01', termMonths: 12,
    earlyRate6m: 0.0145, earlyFactor: 0.8 };
  var SAFETY_BUFFER = 300000;

  // ---------- 客戶與付款行為 ----------
  // hist: 過去 18 張已付款發票「到期後實際延遲天數」——由合成程式產生（隱藏過程寫在 engine.js genHistory）。
  // 重點：過去 18 個月客戶甲的營收從未出現本次幅度的下滑，所以「延後幾天」無法由本公司資料估計，
  // 只能用一個「假設係數 β」，明天以上市公司真實 DPO / 應收帳款週轉天數資料校準。
  var CUSTOMERS = [
    { id: 'A', name: '上市客戶甲', sector: '電子零組件', anchor: 'A', terms: 90, histMean: 3, histSd: 3 },
    { id: 'B', name: '上市客戶乙', sector: '汽車零組件', anchor: 'B', terms: 60, histMean: 2, histSd: 2 },
    { id: 'C', name: 'DEMO-太平機械', sector: '工具機', anchor: null, terms: 30, histMean: 8, histSd: 5 },
    { id: 'D', name: 'DEMO-霧峰自動化', sector: '自動化設備', anchor: null, terms: 45, histMean: 5, histSd: 4 },
    { id: 'E', name: 'DEMO-烏日模具', sector: '模具', anchor: null, terms: 30, histMean: 18, histSd: 10 },
    { id: 'F', name: '零星客戶（現金/貨到付款）', sector: '其他', anchor: null, terms: 0, histMean: 0, histSd: 0 }
  ];

  // ---------- 未收應收帳款（B2B 電子發票格式，仿財政部電子發票整合服務平台下載欄位）----------
  // sellerTaxId / buyerTaxId 為虛構
  var RECEIVABLES = [
    { no: 'DEMO-1014', cust: 'A', issue: '2026-08-12', due: '2026-11-10', amt: 820000 },
    { no: 'DEMO-1018', cust: 'A', issue: '2026-09-10', due: '2026-12-09', amt: 760000 },
    { no: 'DEMO-1020', cust: 'A', issue: '2026-09-24', due: '2026-12-23', amt: 690000 },
    { no: 'DEMO-1023', cust: 'A', issue: '2026-10-02', due: '2026-12-31', amt: 540000 },
    { no: 'DEMO-1024', cust: 'A', issue: '2026-10-09', due: '2027-01-07', amt: 610000 },
    { no: 'DEMO-1025', cust: 'A', issue: '2026-10-16', due: '2027-01-14', amt: 480000 },
    { no: 'DEMO-1026', cust: 'A', issue: '2026-10-23', due: '2027-01-21', amt: 575000 },
    { no: 'DEMO-1027', cust: 'A', issue: '2026-10-30', due: '2027-01-28', amt: 505000 },
    { no: 'DEMO-1030', cust: 'A', issue: '2026-11-06', due: '2027-02-04', amt: 640000 },
    { no: 'DEMO-1016', cust: 'B', issue: '2026-09-26', due: '2026-11-25', amt: 455000 },
    { no: 'DEMO-1022', cust: 'B', issue: '2026-10-25', due: '2026-12-24', amt: 470000 },
    { no: 'DEMO-1029', cust: 'B', issue: '2026-11-05', due: '2027-01-04', amt: 440000 },
    { no: 'DEMO-1019', cust: 'C', issue: '2026-10-21', due: '2026-11-20', amt: 180000 },
    { no: 'DEMO-1031', cust: 'C', issue: '2026-11-08', due: '2026-12-08', amt: 175000 },
    { no: 'DEMO-1021', cust: 'D', issue: '2026-10-16', due: '2026-11-30', amt: 150000 },
    { no: 'DEMO-1028', cust: 'D', issue: '2026-11-02', due: '2026-12-17', amt: 160000 },
    { no: 'DEMO-1033', cust: 'D', issue: '2026-11-03', due: '2027-02-01', amt: 300000, note: '設備專案尾款' },
    { no: 'DEMO-1015', cust: 'E', issue: '2026-10-05', due: '2026-11-04', amt: 120000 },
    { no: 'DEMO-1032', cust: 'E', issue: '2026-11-09', due: '2026-12-09', amt: 118000 }
  ];
  // 13 週內「預計會新開立、且在期間內到期」的短票期客戶發票（以月為單位重複）
  var RECURRING_SALES = [
    { cust: 'B', label: '上市客戶乙 月結', day: 1, months: ['2026-12'], amt: 460000, termsDays: 60 },
    { cust: 'C', label: 'DEMO-太平機械 月結', day: 20, months: ['2026-11', '2026-12', '2027-01'], amt: 178000, termsDays: 30 },
    { cust: 'D', label: 'DEMO-霧峰自動化 月結', day: 28, months: ['2026-11', '2026-12'], amt: 155000, termsDays: 45 },
    { cust: 'E', label: 'DEMO-烏日模具 月結', day: 10, months: ['2026-12', '2027-01'], amt: 118000, termsDays: 30 }
  ];
  var COD_WEEKLY = { label: '零星客戶 貨到付款（每週五）', mean: 42000, sd: 12000 };

  // ---------- 固定支出 ----------
  // 薪資只以「總額」進入系統（個資法：不含個別員工資料）
  var PAYABLES = [
    { label: '薪資（35 人，總額）', kind: 'payroll', dates: ['2026-12-05', '2027-01-05', '2027-02-05'], amt: 1650000 },
    { label: '廠房租金', kind: 'rent', dates: ['2026-12-01', '2027-01-01', '2027-02-01'], amt: 180000 },
    { label: '營業稅（9–10 月）', kind: 'tax', dates: ['2026-11-16'], amt: 210000 },
    { label: '營業稅（11–12 月）', kind: 'tax', dates: ['2027-01-15'], amt: 236000 },
    { label: 'DEMO-大肚鋼材行 鋼材貨款', kind: 'supplier', dates: ['2026-11-25', '2026-12-25', '2027-01-25'], amt: 620000 },
    { label: 'DEMO-精工刀具 刀具貨款（供應商乙）', kind: 'supplier', dates: ['2026-11-20', '2026-12-20', '2027-01-20'], amt: 280000 },
    { label: '水電瓦斯', kind: 'utility', dates: ['2026-11-15', '2026-12-15', '2027-01-15'], amt: 95000 },
    { label: '年終獎金（春節前）', kind: 'bonus', dates: ['2027-01-29'], amt: 900000 }
  ];
  var MISC_WEEKLY = { label: '雜支（每週一）', mean: 45000, sd: 9000 };

  // 每個關鍵日期：在 UI 上標示
  var KEY_DATES = [
    { date: '2026-12-05', label: '12/5 發薪' },
    { date: '2027-01-05', label: '1/5 發薪' },
    { date: '2027-01-15', label: '1/15 營業稅' },
    { date: '2027-01-29', label: '1/29 年終' },
    { date: '2027-02-05', label: '2/5 發薪' }
  ];

  // ---------- 利率（示意值，明天換成央行公開資料）----------
  var RATES = {
    factoringAnnual: 0.030,      // 應收帳款承購 年利率（示意）
    factoringAdvance: 0.80,      // 預支成數
    factoringFeeRate: 0.0015,    // 手續費（占發票面額）
    lineAnnual: 0.035,           // 短期週轉金 年利率（示意，參考五大銀行平均放款利率）
    lineFee: 3000,               // 開辦費
    informalMonthly: 0.015,      // 民間借貸 月息（示意，參考央行 EG45M01 民間借貸利率）
    earlyPayDiscount: 0.02,      // 2/10 提前付款折扣
    earlyPayAcceptProb: 0.35,    // 客戶接受提前付款的機率（假設）
    note: '利率皆為示意值；正式版以中央銀行公開資料替換並標示資料日期'
  };

  // ---------- 重複融資登錄（模擬「共用承購登錄 / 聯徵式註記」）----------
  // 只存發票指紋（SHA-256），不存明細；DEMO-1025 已於他行 B 承購 → 必須被攔下。
  var PLEDGE_REGISTRY_SOURCE = [
    { no: 'DEMO-1025', pledgedAt: '他行 B（虛構）', date: '2026-10-28' },
    { no: 'DEMO-0871', pledgedAt: '他行 A（虛構）', date: '2026-06-02' }
  ];
  // 電子發票平台狀態（模擬）：全部有效
  var EINVOICE_STATUS = { 'DEMO-1023': '有效', 'DEMO-1024': '有效', 'DEMO-1025': '有效', 'DEMO-1026': '有效', 'DEMO-1027': '有效', 'DEMO-1030': '有效' };

  // ---------- RM 轄下 SME 客戶組合（虛構 50 家，由 engine 以固定亂數種子產生曝險）----------
  var SME_NAMES = ['大里精密','太平五金','霧峰模具','烏日塑膠','潭子電子','豐原機械','后里扣件','神岡鑄造','大雅包材','西屯電機',
    '南屯塗裝','北屯印刷','龍井鋼構','沙鹿紡織','梧棲物流','清水食品','大甲螺絲','外埔木業','大肚化工','東勢電線',
    '石岡零件','新社治具','和平彈簧','霧社光電','員林齒輪','鹿港鈑金','和美模具','彰濱金屬','溪湖油壓','田中軸承',
    '二林電鍍','北斗包裝','芳苑鋁擠','竹山陶瓷','草屯機電','南投電子','埔里線材','名間塑膠','斗六精工','虎尾汽配',
    '西螺沖壓','北港五金','麥寮化學','台西工具','土庫車業','褒忠紙器','元長泵浦','四湖光學','口湖冷凍','林內精機'];

  root.CPDATA = {
    SIM: SIM, months: months(), ANCHORS: ANCHORS, SME: SME, ACCOUNTS: ACCOUNTS, TIME_DEPOSIT: TIME_DEPOSIT,
    SAFETY_BUFFER: SAFETY_BUFFER, CUSTOMERS: CUSTOMERS, RECEIVABLES: RECEIVABLES, RECURRING_SALES: RECURRING_SALES,
    COD_WEEKLY: COD_WEEKLY, PAYABLES: PAYABLES, MISC_WEEKLY: MISC_WEEKLY, KEY_DATES: KEY_DATES, RATES: RATES,
    PLEDGE_REGISTRY_SOURCE: PLEDGE_REGISTRY_SOURCE, EINVOICE_STATUS: EINVOICE_STATUS, SME_NAMES: SME_NAMES
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.CPDATA;
})(typeof window !== 'undefined' ? window : globalThis);
