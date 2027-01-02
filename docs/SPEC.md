# QRCode Fighter 規格（v0.1）

掃 QRCode 得到一名格鬥家，培養等級，和別人對戰。暫定名稱，可改。

## 1. 原則
- 全部原創：角色、名稱、美術、招式、關卡、音樂。不使用 LF2 或任何卡普空的素材。
- 不沿用 s911415/html5-lf2 的程式碼（GPLv3，且原碼依賴 DOM 與 Math.random，無法做權威伺服器對戰）。只參考「2.5D 平面亂鬥」類型。
- 同一個 QR 永遠生出同一名角色（外觀、配色、招式、素質、成長）。
- 生成與戰鬥邏輯只用整數運算與指定的亂數來源，結果可重現。

## 2. 生成規則
客戶端只送出 `qrHash = sha256hex(QR 原始位元組)`（UTF-8 QR 即其 UTF-8 bytes，不 trim，不上傳原文）。
伺服器計算 `seed = HMAC-SHA256(GEN_SECRET, "qrf:v1:" + qrHash)`。GEN_SECRET 只在伺服器，避免玩家離線窮舉好角色。
把 seed 32 bytes 切成 8 個 big-endian uint32 `w0..w7`。

| 欄位 | 公式 |
|---|---|
| 角色 | `w0 % 6` |
| 配色 | `w1 % 12` |
| 招式 | `w2 % 20` 決定底層 3 招組合，並以 `signatureSlot = moves[(hp+atk+def)%3]` 取出該 QR 唯一的專屬絕招 |
| HP | `800 + w3 % 401` |
| ATK | `80 + w4 % 41` |
| DEF | `80 + w5 % 41` |
| 成長 | `w6 % 6` |
| 保留 | `w7` |

素質預算平衡：`s = hp + atk*10 + def*10`。若 `s > 3150`，三項各取 `floor(v*3150/s)`；若 `s < 2850`，三項各取 `ceil(v*2850/s)`。平衡後恆有 `2850 <= s <= 3150`（單項可略超出上表範圍）。規則版本字串 `v1`；改公式要升版，已擁有的角色存結果快照不重算。

## 3. 角色（6 名原創）
| id | 代號 | 名稱 | 定位 | 招式池（slot 0–5） |
|---|---|---|---|---|
| 0 | forge | 鐵衛（重甲騎士） | 重拳 | 破甲重斬、火星濺射、盾肩衝撞、烈焰波、天墜斬、百鍊連斬 |
| 1 | chime | 嵐葉（精靈遊俠） | 快踢 | 迴旋踢、疾風突刺、飛刃、風刃、二段跳踢、亂舞雙刃 |
| 2 | ember | 緋羽（弓箭手） | 投射 | 火焰箭、連珠箭、鐵蒺藜、迴弓掃、護身架勢、箭雨 |
| 3 | volt | 曜獅（獅族祭司） | 控制 | 日輪掌、聖印陷阱、瞬光、曜光波、曜日護盾、天雷落 |
| 4 | moss | 青禾（德魯伊） | 中距 | 藤鞭、種子彈、破土根、花粉霧、橡杖斬、回春 |
| 5 | tide | 深藍（海民勇士） | 抓投 | 錨鍊鉤、氣泡牢、浪頭撞、深潛突襲、水壓炮、漩渦摔 |

每名角色有 12 組配色（依遮罩圖 R/G/B 通道對應主衣、副衣、髮色做保留明暗的混色替換，膚色與金屬皮革維持原色）。

### 招式
- 共通動作：待機、走、跑、跳、三段拳、跑攻、空攻、防禦、受擊、倒地、起身、敗北。
- 絕招：每名角色 6 招池，每個 QR 以 `signatureSlot(fighter)` 固定對應其中 1 招專屬絕招，指令為單鍵絕招（觸控絕招鍵／鍵盤 `U`、`R`）或 `防+攻`（方向可有可無）。底層 `moves` 三元組維持不變以相容既有資料。
- 每個動作（6 × (12 共通 + 6 特技) = 108 組）皆為 Blender 算圖的真人比例逐格圖集（`public/sprites/<code>.webp`、`<code>.mask.webp`、`<code>.json`），以 `tools/charforge/pack.mjs` 打包、`npm run check:sprites` 檢查。

## 4. 等級與成長
等級 1–30。升下一級所需經驗 `100 + 20*(L-1)`。勝 100、敗 40。

`stat(L) = base + floor(base * bonus% * progress(L) / 100000)`，`progress` 為千分比（0–1000）。

| id | 成長 | HP% | ATK% | DEF% | 曲線 |
|---|---|---|---|---|---|
| 0 | 均衡 | 60 | 60 | 60 | linear |
| 1 | 攻勢 | 45 | 90 | 45 | linear |
| 2 | 鐵壁 | 45 | 45 | 90 | linear |
| 3 | 巨體 | 90 | 45 | 45 | linear |
| 4 | 早熟 | 60 | 60 | 60 | early |
| 5 | 大器晚成 | 65 | 65 | 65 | late |

- linear：`floor((L-1)*1000/29)`
- early：L≤15 為 `floor((L-1)*700/14)`，否則 `700 + floor((L-15)*300/15)`
- late：L≤15 為 `floor((L-1)*300/14)`，否則 `300 + floor((L-15)*700/15)`

## 5. 戰鬥
- 2.5D 平面（x、縱深 z、高度 y），固定 60 tick，定點整數。
- 操作：方向、攻、跳、防。雙擊方向為跑。
- 傷害 `max(1, floor(power * atk / def))`；防禦時取 1/5。HP 歸零敗北，回合 90 秒，時間到比剩餘 HP 比例。
- 模式：1v1 對 CPU、本機雙人、線上 1v1。
- 對戰分「自由」（用實際等級）與「公平」（雙方固定 Lv.15，成長曲線仍生效）。

## 6. 掃描次數與收費基準
- 只有「生成一名你還沒擁有的角色」扣 1 次。重掃已擁有的 QR、解析失敗、伺服器錯誤都不扣。
- 註冊送 5 次，每日（UTC+8 00:00）補到至少 3 次。數值為預設，可調。
- 帳本為只增不改：`{id, playerId, type: signup|daily|consume|purchase|refund, delta, idempotencyKey, createdAt}`，餘額 = delta 加總。扣次與建立角色在同一個交易。
- 上線收費前：付費抽隨機角色屬轉蛋，需公示各項機率、處理未成年消費與退費。

## 7. 資料形狀
```ts
type Fighter = {
  ruleVersion: 'v1';
  characterId: 0|1|2|3|4|5;
  paletteId: number;            // 0..11
  moves: [number, number, number]; // 遞增、不重複，0..5
  base: { hp: number; atk: number; def: number };
  growthId: 0|1|2|3|4|5;
};
type OwnedFighter = Fighter & { id: string; playerId: string; qrHash: string; level: number; xp: number };
```

## 8. 架構
TypeScript。`src/gen`（生成與成長，純函式）、`src/sim`（戰鬥模擬，純函式）、`src/client`（Vite + Canvas + 相機掃碼）、`src/server`（Cloud Run + Firestore）、`tools/charforge`。
線上對戰由伺服器跑同一份 `sim`，客戶端只送輸入。

## 9. 待決定
- 正式美術來源（繪師或圖像生成）。
- 金流供應商與價格。
- 正式遊戲名稱。

已決定：程式碼與美術以 MIT 授權開源。
