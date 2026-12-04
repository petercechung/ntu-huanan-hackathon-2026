# 協作規則（不揪）

時間只到 17:20，規則越少越好，但這幾條請遵守：

1. **`main` 永遠可 Demo。** 不直接 push 到 main；開 branch → PR → 至少另一人看過（或 15 分鐘沒人回就自己 merge）。
2. **Branch 命名**：`<名字>/<任務>`，例如 `peter/proxy-bedrock`、`amy/pitch-slide`。
3. **一個 Issue 一件事**，標上負責人。開工前先在 Issue 留言「我做」，避免撞工。
4. **金鑰只放 `proxy/.env`**（已被 git 忽略）。看到任何 key 出現在 diff 裡，立刻停下來說。
5. **LLM 一律走 `proxy/`**（每秒 1 次的限制是全隊共用）。前端用 `site/shared/llm.js` 的 `LLM.chat()`，並一定附 `mock` 預錄回覆。
6. **每 2 小時同步一次**：在群組貼「完成 / 卡住 / 下一步」。
7. **16:30 凍結功能**，之後只修 bug、錄影、做簡報。

## 本機開發

```bash
npm run serve        # 前端：http://127.0.0.1:8771
npm run proxy        # LLM proxy：http://127.0.0.1:8787（沒設 AWS 會自動 mock）
npm run check        # 語法檢查 + 測試
```

## 讓隊友用你的 proxy（只有報名 Email 的人能登入 AWS）

```bash
# 在 proxy/.env 設 PROXY_TOKEN=<自己想一串>，然後
cloudflared tunnel --url http://127.0.0.1:8787
```
把印出的 `https://xxx.trycloudflare.com` 和 token 私訊給隊友，前端網址加上
`?proxy=https://xxx.trycloudflare.com&token=<token>` 即可（會記在瀏覽器裡）。
