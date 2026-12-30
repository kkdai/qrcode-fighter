# QRCode Fighter

掃描 QRCode 生成專屬格鬥家、養成等級並進行 2.5D 平面對戰。

## 環境需求

- Node.js >= 22.18（原生執行 TypeScript，無需額外旗標）

## 安裝

```bash
npm install
```

## 常用指令

### 啟動應用程式與招式檢視器（Vite 開發伺服器）

```bash
npm run dev
```

- 主程式：`/`（支援相機 / 上傳圖片掃描 QRCode、收藏與養成、對 CPU 升級與本機雙人、自由 / 公平模式、手機觸控方向鍵與攻/跳/防；開發模式另提供文字輸入模擬掃碼）
- 招式檢視器：`/viewer.html`（選角色與配色，逐一播放全部 18 組動作）

### 產生與檢查角色 Sprite

```bash
npm run sprites
npm run check:sprites
```

### 建置前端（含 `index.html` 與 `viewer.html`）

```bash
npm run build
```

### 執行測試與型別檢查

```bash
npm test
npm run typecheck
```

### 生成格鬥家 CLI（M0）

```bash
GEN_SECRET="your-secret" npm run gen -- "任意文字"
GEN_SECRET="your-secret" npm run gen -- "任意文字" --level 15
```

若未設定 `GEN_SECRET`，會使用預設開發金鑰 `dev-only-secret` 並在 stderr 印出警告。
