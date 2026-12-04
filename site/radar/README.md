# 週轉雷達 2.0 · 中小企業現金配置 Agent（Prototype）

模擬試算，非投資或授信建議；企業與交易資料皆為虛構（DEMO-大里精密）；上市公司營收為真實公開資料（TWSE OpenAPI t187ap05_L，115 年 10 月，`twse-revenue.js`）。示範銀行，非任何真實銀行系統。

- 打開：`index.html`（同層的 `../shared/llm.js` 用於 AI 白話說明；proxy 不在時自動用由數字產生的範本）
- 檔案：`engine.js`（UMD，Node 可 require）、`defaults.js`（虛構 persona）、`app.js`、`style.css`、`twse-revenue.js`（真實資料，勿改）
- 驗算（Node）：
```
node -e "global.window={};require('./twse-revenue.js');const R=window.TWSE_REVENUE.rows;delete global.window;
const E=require('./engine.js'),D=require('./defaults.js');
D.buyers=D.buyers.map(b=>{const r=R.find(x=>x.code===b.code);return Object.assign({},b,{name:r.name,yoy:r.yoy,mom:r.mom})});
console.log(E.selfTest(D).text);const o=E.run(D);console.log(o.res.firstGap,o.res.worstP10,o.plan.moves,o.rem.list[0])"
```
- 模型：每週 52 步 × 1,000 條路徑（mulberry32 固定種子）。收款日 = 到期日 + max(0, 平均晚付 + β·max(0,−年增率/10) + 離散度·Z)；訂單 = 1 + 彈性·min(0,年增率) + 波動；嚴重衰退（年增率 < −20%）才有小機率倒帳；美元應收有匯率波動；原料成本跟著產量走。所有參數在畫面左側「模型假設」可改。
- 處方：營運水位 = max(1 個月固定支出, 未來 13 週 P10 最大淨流出) × 1.1 → 活存；預備水位 = 一年 P10 最深缺口超出部分 × (1+風險邊際) + 固定支出 × 月數 → 貨幣基金／可解約定存；剩下 = 閒置 → 6–12 月定存／美元定存（有美元應付時）／債券基金（風險允許時）。照建議搬完後再模擬一次（預備水位的貨幣基金／可解約定存視為 T+1 可動用），剩下的 P10 缺口或預備水位不足額（取大者）才用融資補；方案：既有額度＋短期週轉金組合（額度不夠時）、短期週轉金、應收帳款承購、動用既有額度、提前解約定存、民間借貸（對照），每個方案都用同一組隨機情境重跑，以「補後最高缺錢機率 ≤ 20% 且金額夠」優先、再比 NT$ 成本排序。
