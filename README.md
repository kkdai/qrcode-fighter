# QRCode Fighter

掃描 QRCode 生成專屬格鬥家並進行 2.5D 平面對戰。

## 環境需求

- Node.js >= 22.18（原生執行 TypeScript，無需額外旗標）

## 安裝

```bash
npm install
```

## 常用指令

### 啟動戰鬥原型（Vite 開發伺服器）

```bash
npm run dev
```

開啟瀏覽器即可遊玩色塊版 1P vs CPU 或本機雙人對戰：
- **1P vs CPU**：方向鍵移動（左右雙擊跑步）、`J` 攻、`K` 跳、`L` 防
- **本機雙人**：1P `WASD` + `F`/`G`/`H`；2P 方向鍵 + `J`/`K`/`L`

### 建置前端

```bash
npm run build
```

### 執行測試

```bash
npm test
```

### 型別檢查

```bash
npm run typecheck
```

### 生成格鬥家 CLI（M0）

```bash
GEN_SECRET="your-secret" npm run gen -- "任意文字"
GEN_SECRET="your-secret" npm run gen -- "任意文字" --level 15
```

若未設定 `GEN_SECRET`，會使用預設開發金鑰 `dev-only-secret` 並在 stderr 印出警告。
