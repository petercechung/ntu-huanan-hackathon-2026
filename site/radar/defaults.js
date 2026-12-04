/* Default fictional persona: DEMO-大里精密（CNC 零件，35 人）. All company/transaction data are fictional.
 * Buyer revenue figures come from twse-revenue.js (real TWSE data) at runtime. */
(function (root) {
  var D = {
    persona: 'DEMO-大里精密股份有限公司（CNC 精密零件，35 人，台中大里）',
    company: { cash: 520, td: 350, tdRate: 1.7, mmf: 120, usd: 180, bond: 0,
      propValue: 4500, mortgage: 1800, creditLimit: 500, creditUsed: 200, creditRate: 3.1 },
    usdPayable: 40,
    buyers: [
      { code: '2392', sales: 520, terms: 120, ccy: 'USD' },
      { code: '1319', sales: 380, terms: 90, ccy: 'TWD' },
      { code: '2049', sales: 300, terms: 60, ccy: 'TWD' }
    ],
    growth: [0, 2, 4, 6, 8, 10, 11, 12, 13, 14, 15, 15],
    events: [
      { name: '薪資（35 人）', type: 'recurring', day: 5, amt: 195, kind: 'out', payroll: true },
      { name: '勞健保＋勞退', type: 'recurring', day: 25, amt: 38, kind: 'out' },
      { name: '廠房貸款本息', type: 'recurring', day: 20, amt: 26, kind: 'out' },
      { name: '水電、刀具、雜支', type: 'recurring', day: 15, amt: 70, kind: 'out' },
      { name: '年終獎金（1.5 個月）', type: 'once', date: '2027-01-22', amt: 290, kind: 'out', payroll: true },
      { name: '大訂單備料', type: 'once', date: '2027-02-10', amt: 320, kind: 'out' },
      { name: '五軸 CNC 設備頭期款', type: 'once', date: '2027-03-15', amt: 600, kind: 'out' },
      { name: '營所稅結算申報', type: 'once', date: '2027-05-31', amt: 140, kind: 'out', tax: true }
    ],
    risk: 1,
    params: {}
  };
  if (typeof module === 'object' && module.exports) module.exports = D; else root.RadarDefaults = D;
})(typeof window !== 'undefined' ? window : this);
