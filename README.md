# QRCode Fighter

線上版（試玩）：<https://qrcode-fighter-7kgjeae4ka-de.a.run.app>。部署：`scripts/deploy.sh <PROJECT_ID>`。

掃描 QRCode 生成專屬格鬥家、養成等級並進行 2.5D 平面對戰。

- 同一個 QRCode 永遠生出同一名角色（6 名原創角色、12 組配色、每名 6 招池中對應 1 招專屬絕招）。
- 絕招分為三級稀有度：**精英約 3%**（鐵衛「破甲重斬」、嵐葉「亂舞雙刃」、緋羽「護身架勢」、曜獅「日輪掌」、青禾「橡杖斬」、深藍「漩渦摔」）、**稀有約 22%**、**普通約 75%**。
- 打 CPU 賺經驗升級；同一台裝置可雙人對打。
- 挑戰卡分享給朋友挑戰；搬家碼把角色移到另一台裝置。
- 目前沒有線上連線對戰與收費。

玩法說明：<https://qrcode-fighter-7kgjeae4ka-de.a.run.app/guide.html>。規格在 `docs/`。

## 環境需求

- Node.js >= 22.18（原生執行 TypeScript，無需額外旗標）

## 安裝

```bash
npm install
```

## 本機一鍵啟動（M4 伺服器 + 前端）

```bash
npm start
```

此指令會先執行 `vite build` 建置前端 `dist/`，再啟動 Node 伺服器（預設 `http://localhost:8080`，記憶體儲存層，使用開發金鑰）。

### 開發模式（熱更新）

開啟兩個終端：
```bash
npm run server   # 後端 API（預設 :8080）
npm run dev      # Vite 開發伺服器（自動 proxy /api 到 :8080）
```

> 若無後端僅想在開發模式下測試本機 localStorage，可於 `vite dev` 開啟 `/?local=1`。正式建置（`dist/`）不含開發金鑰。

### 環境變數（伺服器）

- `PORT`：監聽埠（預設 `8080`）
- `NODE_ENV`：`production` 時強制要求設定 `GEN_SECRET`，未設會拒絕啟動
- `GEN_SECRET`：角色生成 HMAC 金鑰（正式環境由 Secret Manager 注入）
- `STORE_BACKEND`：`memory` 或 `firestore`（設定 `FIRESTORE_EMULATOR_HOST` 或 `NODE_ENV=production` 時預設使用 `firestore`）

### Docker 建置

```bash
docker build -t qrcode-fighter .
docker run -p 8080:8080 -e GEN_SECRET="your-secret" -e STORE_BACKEND=memory qrcode-fighter
```

## 測試、檢查與其他指令

```bash
npm test                  # 執行全部單元與整合測試（含 M4 API 與 Store 合約測試）
npm run typecheck         # TypeScript 型別檢查
npm run sprites           # 重新產生角色與特效 sprite
npm run check:sprites     # 檢查 sprite 缺圖、透明格、裁切與差異度
npm run build             # 建置 dist/（含 index.html 與 viewer.html）
GEN_SECRET="s" npm run gen -- "任意文字" --level 15  # M0 CLI
```

### Firestore Emulator 測試

設定 `FIRESTORE_EMULATOR_HOST`（例如 `127.0.0.1:8088`）後執行 `npm test`，會自動以 FirestoreStore 跑同一套儲存層合約測試；未設定時該組測試自動略過。

## 授權

程式碼與角色圖以 [MIT](LICENSE) 授權釋出；基礎音效檔混自 CC0 素材，來源見 `tools/sfx/README.md`。

線上版的人物語音與部分專屬武器聲音由 [ElevenLabs](https://elevenlabs.io) 免費方案產生，僅供非商業使用；相關音檔（`public/sfx/voice.mp3`、`public/sfx/voice.json`）不收錄於本 repo，也不屬於 MIT 授權範圍。未包含語音檔時，遊戲與建置皆會正常運作並自動以 CC0 與合成音效發聲。

想做這個遊戲的起點是 [html5-lf2](https://github.com/s911415/html5-lf2)，但本專案是重新撰寫的，沒有使用它的程式碼，也沒有使用《小朋友齊打交 2》的角色、圖片或音效。
