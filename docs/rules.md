# 比賽規則與時程（2026 臺大 × 華南 金融科技黑客松）

> 隊伍：不揪。機密資訊（AWS Access Code、Kiro 兌換碼）**不放在 repo**，請看隊內私訊。

## 12/4（五）時程

| 時間 | 事項 |
|---|---|
| 12:30–13:30 | 報到、開幕（每隊至少 1 人到場，Luma QR Code）— 臺大水源校區 卓越研究大樓 1F 106 |
| 13:30–17:00 | Hybrid Building（現場或遠端） |
| **17:20** | **繳交截止**（主辦 12/4 更新，原為 17:30）— 繳交表單見主辦來信 |
| 16:50 | 餐點送達 |
| 17:30 | 現場公布簡報順序；之後 Live Demo 與評審（**全員到場**） |
| 19:30–20:00 | 頒獎、合照 |
| **21:00** | AWS 開發環境關閉並清除 — 之前務必備份 |

## 繳交項目

1. Demo 影片 ≤ 3 分鐘（Loom / YouTube，「知道連結者可檢視」）
2. GitHub repo 網址（**繳交前改成 public**，並確認沒有任何金鑰）
3. 一頁橫式簡報 PDF（現場 1 分鐘 Pitch）
4. 勾選賽道：AI Banking Agents / AI for Trust & Safety / Open Finance × AI

## AWS 與資料規範（違反可能取消資格）

- Amazon Bedrock **每秒 ≤ 1 個請求**（本 repo 的 `proxy/` 已強制限速）
- 只啟用需要的 Bedrock 模型；不用的撤銷
- 不得建立公開的 S3 / EC2 Security Group / RDS / EMR
- 只能用模擬資料：不得上傳個資、財務、交易、健康、付款資料或惡意程式
- 推 GitHub 前確認沒有 AWS Access Key / API Token / 密碼（用 `.env` + `.gitignore`）
- 主辦不提供華南內部資料或 API；作品不需部署在 AWS，評分看創意與實作
