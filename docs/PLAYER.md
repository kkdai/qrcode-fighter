# 掃碼、養成、帳號與次數（M3、M4）

## M3：掃碼與養成（本機）
- `src/gen` 改成瀏覽器與 Node 都能跑（用 @noble/hashes 做 SHA-256/HMAC，同步 API；既有 golden 值不得改變）。
- 掃描：相機（getUserMedia + jsQR；需 HTTPS 或 localhost）與上傳圖片兩種；另附「輸入文字」僅開發模式顯示。相機權限被拒、讀不到碼要有清楚提示。QR 原文只在裝置上雜湊，不儲存不上傳。
- 角色來源抽象成 `FighterSource` 介面（掃描 → 取得 OwnedFighter、列出收藏、刪除、結算經驗）。M3 實作本機版（localStorage，開發金鑰）。同一 QR 重掃回傳同一名角色。
- 畫面：首頁（收藏、掃描、對戰）、角色詳情（sprite、配色、三招與指令、素質、成長類型、經驗條）、出戰選擇。收藏是空的時引導先掃描。
- 對戰：用自己的角色打 CPU（CPU 角色隨機、同等級）。本機雙人從收藏各選一隻。「自由」用實際等級，「公平」雙方 Lv.15。
- 經驗：勝 100、敗 40、平 40；升級規則見 SPEC 第 4 節，可一次升多級，Lv.30 封頂。只有對 CPU 的對戰給經驗。結算畫面顯示經驗與升級前後素質。
- 手機可玩：直向顯示選單，對戰橫向，畫面上的方向鈕與攻/跳/防（支援多點觸控，雙擊方向可跑）。
- localStorage 資料有版本號；壞資料不可讓頁面掛掉。

## M4：帳號、掃描次數、伺服器
### 形態
`src/server`：單一 Node 服務（Node 內建 http 即可），同時提供 `dist/` 靜態檔與 `/api`。部署 Cloud Run（asia-east1），資料在 Firestore。`GEN_SECRET` 由環境（Secret Manager）提供，未設定時 production 模式拒絕啟動。儲存層是介面，有記憶體實作（測試、本機開發）與 Firestore 實作。

### 身分
`POST /api/players` 回傳 `{playerId, token}`；token 是 32 bytes 隨機值，伺服器只存其 SHA-256。之後用 `Authorization: Bearer`。客戶端存 localStorage。目前不做社群登入（清掉瀏覽器資料就失去帳號，畫面要告知）。不限制同一 IP 的註冊次數，也不儲存 IP。

### 次數帳本
依 SPEC 第 6 節：只增不改的 `ledger`，餘額由帳本加總（可另存快取欄位，但必須在同一交易更新）。signup +5（一次）；每日（UTC+8）第一次讀取或掃描時，若餘額 < 3 補到 3（idempotencyKey = `daily:<playerId>:<yyyy-mm-dd>`）。扣次與建立角色同一交易；`consume` 的 idempotencyKey = `scan:<playerId>:<qrHash>`。刪除角色後重掃同一 QR 不再扣次（帳本已有紀錄），角色回到 Lv.1。收藏上限 100。

### API
- `GET /api/me` → 餘額、收藏。
- `POST /api/scans {qrHash}` → `{fighter, charged, isNew, balance}`（`isNew` 表示這次新增了角色，與有沒有扣次無關，例如範例 QR）；餘額不足 402；格式錯 400。
- `DELETE /api/fighters/:id`
- `POST /api/matches {fighterId, mode, cpuSkillSupported?}` → `{matchId, seed, fighters, cpuSkill?}`（伺服器決定 CPU 對手、seed 與玩家目前的對手強度 `cpuSkill` 0..9，畫面顯示為 1–10（最強），不可由客戶端指定；舊前端未帶 `cpuSkillSupported: true` 時省略 `cpuSkill`、重播沿用舊版 10 且不更動強度；挑戰卡對戰套用目前強度但不更動強度）。
- `POST /api/matches/:id/result {inputs}` → 伺服器用同一份 `sim` 與該場 `cpuSkill` 重播玩家輸入（CPU 輸入由伺服器重算），以重播結果發經驗並在同一交易內依目前強度更新（勝 +1、敗 -1、平不變，夾在 0..9）；未分出勝負不給。同一場只結算一次（重送回同樣結果）。inputs 長度上限 5400+緩衝，body 大小有上限。同一玩家同時最多 3 場未結算，場次 10 分鐘過期。
- 本機雙人不經過伺服器、不給經驗。
- 錯誤回應一律 `{error: code}`，不外洩堆疊；log 不含 token、secret、qrHash 全值。

### 客戶端
`FighterSource` 換成伺服器版。本機版只保留給 `vite dev` 沒有後端時使用（production build 不含開發金鑰）。斷線時顯示錯誤並可重試，不可重複扣次。

### 驗收
- 併發對同一 QR 送 20 次只扣一次、只有一隻角色。
- 不同 QR 併發不會把餘額扣成負數。
- 偽造結算（亂填 inputs、重送、別人的 matchId）拿不到額外經驗。
- Firestore 實作用 emulator 跑同一套儲存層測試。
- 部署後在正式網址實測掃描、扣次、對戰結算。
