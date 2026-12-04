/* 車手雷達 MuleRadar — 模擬資料（全部虛構，非真實銀行或個人資料）
 * 以 <script src> 載入，避免 file:// 下 fetch 失敗。
 * 情境日期 2026-12-02（三），通報收件時間 14:47。
 */
window.MR_DATA = (function () {
  var banks = {
    A: { id: 'A', code: 'D01', name: '示範銀行', short: '本行', en: 'Demo Bank', color: '#2453c7' },
    B: { id: 'B', code: 'D02', name: '同業乙銀行', short: '乙銀行', en: 'Peer Bank B', color: '#7a4cc2' },
    C: { id: 'C', code: 'D03', name: '同業丙銀行', short: '丙銀行', en: 'Peer Bank C', color: '#0f8a8a' }
  };

  // role 欄位只給「上帝視角（僅供展示）」與評估使用；各行的引擎不會讀取它。
  var accounts = [
    // ---- 示範銀行（本行）----
    { id: 'a1', bank: 'A', no: 'D01-0000-xxx-101', holder: '陳○明', idno: 'A1xxxxxxx', opened: '2026-11-20', phone: '0900-000-311', device: 'dev-7c1e-xx01', newPayees7d: 2, smallIn7d: 0, dormantDays: 0, opening: 3200, role: 'trail', x: 175, y: 170 },
    { id: 'a2', bank: 'A', no: 'D01-0000-xxx-117', holder: '黃○華', idno: 'F1xxxxxxx', opened: '2026-11-22', phone: '0900-000-352', device: 'dev-2b9d-xx02', newPayees7d: 3, smallIn7d: 4, dormantDays: 0, opening: 1200, role: 'sleeper', x: 85, y: 320 },
    { id: 'wa1', bank: 'A', no: 'D01-0000-xxx-126', holder: '林○妤', idno: 'B2xxxxxxx', opened: '2026-11-18', phone: '0900-000-318', device: 'dev-4e0a-xx03', newPayees7d: 3, smallIn7d: 0, dormantDays: 0, opening: 52000, role: 'watch', x: 255, y: 300, note: '新生開戶，設定學費與房租約定帳號' },
    { id: 'wa2', bank: 'A', no: 'D01-0000-xxx-133', holder: '吳○德', idno: 'C1xxxxxxx', opened: '2015-03-02', phone: '0900-000-341', device: 'dev-91c3-xx04', newPayees7d: 1, smallIn7d: 3, dormantDays: 420, opening: 8800, role: 'watch', x: 255, y: 400, note: '久未使用帳戶，近日恢復收款' },

    // ---- 同業乙銀行 ----
    { id: 'b1', bank: 'B', no: 'D02-0000-xxx-205', holder: '張○豪', idno: 'D1xxxxxxx', opened: '2025-06-10', phone: '0900-000-327', device: 'dev-5a77-xx11', newPayees7d: 1, smallIn7d: 0, dormantDays: 0, opening: 12500, role: 'trail', x: 420, y: 215 },
    { id: 'b3', bank: 'B', no: 'D02-0000-xxx-219', holder: '周○翔', idno: 'E1xxxxxxx', opened: '2026-11-12', phone: '0900-000-376', device: 'dev-c08f-xx12', newPayees7d: 3, smallIn7d: 1, dormantDays: 0, opening: 2000, role: 'trail', x: 570, y: 320 },
    { id: 'b2', bank: 'B', no: 'D02-0000-xxx-207', holder: '李○婷', idno: 'G2xxxxxxx', opened: '2026-11-14', phone: '0900-000-383', device: 'dev-7c1e-xx01', newPayees7d: 4, smallIn7d: 1, dormantDays: 0, opening: 600, role: 'sleeper', x: 380, y: 345 },
    { id: 'b4', bank: 'B', no: 'D02-0000-xxx-231', holder: '許○銘', idno: 'H1xxxxxxx', opened: '2012-08-30', phone: '0900-000-364', device: 'dev-1d6b-xx14', newPayees7d: 3, smallIn7d: 0, dormantDays: 300, opening: 450, role: 'sleeper', x: 520, y: 420 },
    { id: 'wb1', bank: 'B', no: 'D02-0000-xxx-244', holder: 'NGUYEN ○ AN', idno: 'Axxxxxxxx (居留證)', opened: '2026-11-08', phone: '0900-000-395', device: 'dev-e3a2-xx15', newPayees7d: 1, smallIn7d: 3, dormantDays: 0, opening: 21000, role: 'watch', x: 370, y: 440, migrant: true, note: '外籍移工；居留證 60 日內到期（僅供分析師參考，不計分）' },

    // ---- 同業丙銀行 ----
    { id: 'c1', bank: 'C', no: 'D03-0000-xxx-302', holder: '吳○傑', idno: 'J1xxxxxxx', opened: '2026-11-25', phone: '0900-000-352', device: 'dev-a9f0-xx21', newPayees7d: 2, smallIn7d: 0, dormantDays: 0, opening: 1000, role: 'trail', x: 735, y: 150 },
    { id: 'c2', bank: 'C', no: 'D03-0000-xxx-318', holder: '蔡○安', idno: 'K1xxxxxxx', opened: '2026-11-26', phone: '0900-000-364', device: 'dev-66b4-xx22', newPayees7d: 1, smallIn7d: 0, dormantDays: 0, opening: 8000, role: 'trail', x: 880, y: 290 },
    { id: 'c3', bank: 'C', no: 'D03-0000-xxx-325', holder: '鄭○宇', idno: 'L1xxxxxxx', opened: '2026-11-19', phone: '0900-000-327', device: 'dev-0f3c-xx23', newPayees7d: 1, smallIn7d: 3, dormantDays: 0, opening: 300, role: 'sleeper', x: 800, y: 350 },
    { id: 'wc1', bank: 'C', no: 'D03-0000-xxx-337', holder: '王○萱', idno: 'M2xxxxxxx', opened: '2026-11-21', phone: '0900-000-358', device: 'dev-b71e-xx24', newPayees7d: 4, smallIn7d: 0, dormantDays: 0, opening: 36000, role: 'watch', x: 890, y: 400, note: '小型網拍賣家新開戶，設定多個供應商約定帳號' },
    { id: 'wc2', bank: 'C', no: 'D03-0000-xxx-349', holder: '何○成', idno: 'N1xxxxxxx', opened: '2009-01-15', phone: '0900-000-369', device: 'dev-38d2-xx25', newPayees7d: 0, smallIn7d: 4, dormantDays: 260, opening: 4100, role: 'watch', x: 790, y: 440, note: '退休長輩帳戶，久未使用後收到多筆小額' }
  ];

  // 出金點（現金或資金離開銀行體系）與外部節點
  var sinks = [
    { id: 'atmA', bank: 'A', type: 'ATM', label: 'ATM 提領', x: 175, y: 505 },
    { id: 'atmB', bank: 'B', type: 'ATM', label: 'ATM 提領', x: 470, y: 505 },
    { id: 'ewB', bank: 'B', type: 'EPAY', label: '電子支付儲值', x: 610, y: 505 },
    { id: 'vaspC', bank: 'C', type: 'VASP', label: 'USDT 場外交易', x: 700, y: 505 },
    { id: 'atmC', bank: 'C', type: 'ATM', label: 'ATM 提領', x: 880, y: 505 }
  ];
  var externals = [
    { id: 'victim', bank: 'X', kind: 'victim', label: '被害人（他行）', holder: '林○○', x: 72, y: 108 },
    { id: 'ext', bank: 'X', kind: 'ext', label: '一般往來', x: 0, y: 0 }
  ];

  // 已發生交易（至 14:47 收件時）。from/to 為帳戶或出金點 id。
  var ledger = [
    { id: 't01', ts: '14:02', from: 'victim', to: 'a1', amount: 850000, ch: '跨行轉帳' },
    { id: 't02', ts: '14:05', from: 'ext', to: 'a1', amount: 1800, ch: '網購退款（無關款項）' },
    { id: 't03', ts: '14:09', from: 'a1', to: 'b1', amount: 400000, ch: '跨行轉帳' },
    { id: 't04', ts: '14:11', from: 'a1', to: 'c1', amount: 300000, ch: '跨行轉帳' },
    { id: 't05', ts: '14:16', from: 'a1', to: 'atmA', amount: 60000, ch: 'ATM 提領' },
    { id: 't06', ts: '14:20', from: 'b1', to: 'c2', amount: 250000, ch: '跨行轉帳' },
    { id: 't07', ts: '14:24', from: 'c1', to: 'vaspC', amount: 120000, ch: '轉入虛擬資產業者' },
    { id: 't08', ts: '14:26', from: 'c1', to: 'b3', amount: 150000, ch: '跨行轉帳' },
    { id: 't09', ts: '14:30', from: 'ext', to: 'c2', amount: 3500, ch: '一般轉入（無關款項）' },
    { id: 't10', ts: '14:33', from: 'b1', to: 'atmB', amount: 60000, ch: 'ATM 提領' },
    { id: 't11', ts: '14:41', from: 'b3', to: 'ewB', amount: 20000, ch: '電子支付儲值' },
    { id: 't12', ts: '11:20', from: 'ext', to: 'wa1', amount: 26000, ch: '家長匯入學費' },
    { id: 't13', ts: '10:05', from: 'ext', to: 'wb1', amount: 31000, ch: '薪資入帳' }
  ];

  // 集團「預定」的後續出金（僅模擬器使用，用來比較攔阻時間的影響；真實世界無法預知）
  var future = [
    { ts: '14:58', from: 'c2', to: 'atmC', amount: 60000 },
    { ts: '15:03', from: 'b1', to: 'vaspC', amount: 100000 },
    { ts: '15:10', from: 'b3', to: 'atmB', amount: 60000 },
    { ts: '15:12', from: 'b3', to: 'ewB', amount: 50000 },
    { ts: '15:35', from: 'c2', to: 'vaspC', amount: 150000 },
    { ts: '15:50', from: 'c1', to: 'atmC', amount: 30000 },
    { ts: '16:05', from: 'a1', to: 'atmA', amount: 60000 },
    { ts: '16:40', from: 'c2', to: 'atmC', amount: 40000 }
  ];

  return {
    scenario: {
      caseId: '165-DEMO-0001',
      date: '2026-12-02',
      now: '14:47',
      notice: { txId: 't01', to: 'a1', amount: 850000, ts: '14:02', victim: '林○○', source: '165 反詐騙諮詢專線／財金跨行通報（模擬）' },
      purpose: '詐欺案件追查（被害人報案）',
      setCap: 50
    },
    banks: banks,
    accounts: accounts,
    sinks: sinks,
    externals: externals,
    ledger: ledger,
    future: future
  };
})();
