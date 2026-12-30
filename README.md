# QRCode Fighter

掃描 QRCode 生成專屬格鬥家的核心模組（M0）。

## 環境需求

- Node.js >= 22.18（原生執行 TypeScript，無需額外旗標）

## 安裝

```bash
npm install
```

## 常用指令

### 執行測試

```bash
npm test
```

### 型別檢查

```bash
npm run typecheck
```

### 生成格鬥家 CLI

```bash
GEN_SECRET="your-secret" npm run gen -- "任意文字"
GEN_SECRET="your-secret" npm run gen -- "任意文字" --level 15
```

若未設定 `GEN_SECRET`，會使用預設開發金鑰 `dev-only-secret` 並在 stderr 印出警告。
