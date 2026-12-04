# 不揪 · 2026 臺大 × 華南 金融科技黑客松

> **主提案：[LifePath 人生現金流 Agent](site/lifepath/)：幾歲可以退休？**（提案說明：[`docs/proposal.md`](docs/proposal.md)）
> `site/` 另有 6 個早期候選 prototype，僅供參考。
> 所有資料皆為模擬資料，介面中的「示範銀行」為虛構，非任何真實銀行系統。

## 6 個候選 prototype

每個都打開按「▶ Demo 模式」，會自動播 2–3 分鐘的情境。

| # | 題目 | 賽道 | 資料夾 |
|---|---|---|---|
| 1 | 先問一句 Ask-First：臨櫃關懷 copilot | Trust & Safety | [`site/ask-first`](site/ask-first) |
| 2 | 繼承小幫手：一次到行的繼承辦理 agent | AI Banking Agents | [`site/inheritance`](site/inheritance) |
| 3 | 不是你本人 Session DNA：登入後行為守門員 | Trust & Safety | [`site/session-dna`](site/session-dna) |
| 4 | 週轉雷達 CashPilot：SME 現金缺口預警 | Banking Agents / Open Finance | [`site/cashpilot`](site/cashpilot) |
| 5 | 車手雷達 MuleRadar：PSI 跨行聯防 | Trust & Safety | [`site/muleradar`](site/muleradar) |
| 6 | AgentGate：第三方 AI agent 的開放 API 信任層 | Open Finance × AI | [`site/agentgate`](site/agentgate) |

選題依據：7 個主題的研究、10 個候選的評審分數、前三名 red-team（研究筆記留在隊內，不放進公開 repo）。

## 快速開始

```bash
git clone https://github.com/petercechung/ntu-huanan-hackathon-2026.git
cd ntu-huanan-hackathon-2026
npm run serve     # 前端 http://127.0.0.1:8771
npm run proxy     # LLM proxy http://127.0.0.1:8787（沒有 AWS 憑證時自動用模擬回應）
npm run check     # 語法檢查 + 測試
```

不需要 `npm install`；proxy 只用 Python 標準函式庫，接真的 Bedrock 時才需要 `pip install -r proxy/requirements.txt`。

## 架構

```
瀏覽器（site/，Cloudflare 靜態網站）
   │  LLM.chat({system, prompt, mock})        site/shared/llm.js
   ▼
proxy/server.py（報名 Email 持有人的電腦；隊友經 cloudflared tunnel 連入）
   │  全隊共用：每秒 ≤ 1 次、快取、失敗自動改用模擬回應
   ▼
Amazon Bedrock（AWS Workshop Studio 沙盒，12/4 21:00 清除）
```

- **為什麼要 proxy**：比賽規定 Bedrock 每秒最多 1 個請求，而且只有一人能登入 AWS。集中一個出口才能確實限速，Demo 時 AWS 出問題也會自動改用模擬回應，不會卡住。
- **接上 Bedrock**：登入 Workshop Studio → 取得臨時 CLI 憑證 → 貼到 `proxy/.env`（參考 `proxy/.env.example`）→ `python3 proxy/list_models.py` 確認可用的模型 ID → 重開 proxy，`/health` 會顯示 `mode: bedrock`。

## 規則與時程

見 [`docs/rules.md`](docs/rules.md)。**繳交截止 12/4 17:20**。協作方式見 [`CONTRIBUTING.md`](CONTRIBUTING.md)。

## 安全

- 金鑰只放 `proxy/.env`（已加入 `.gitignore`）。repo 繳交前會改成 public，所以任何 commit 都不能含金鑰。
- 不使用任何真實個資；所有姓名、帳號、電話都是虛構的。
