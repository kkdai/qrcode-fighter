# 戰鬥規格（M1）

## 模擬
- `src/sim` 是純函式：`createMatch(config) -> MatchState`、`step(state, [inputA, inputB]) -> MatchState`、`hashState(state) -> string`。不 import DOM、node:*、Date、Math.random；只能從 `src/gen` import 型別與成長純函式（不可把 node:crypto 帶進瀏覽器 bundle）。
- 60 tick/秒。座標為整數，1px = 100 單位。x∈[0,80000]，z∈[0,20000]，y≥0（高度）。
- MatchState 可 JSON 序列化；需要亂數時用 state 內的整數 PRNG。
- Input 是按鍵「按住」狀態的位元欄：left,right,up,down,attack,jump,defend。邊緣偵測（剛按下、雙擊）由 sim 用前一 tick 輸入判斷。

## 角色狀態機
用資料表定義每個動作（總 tick、有效 tick 區間、攻擊框、power、效果、可接續的動作），不要散落的布林旗標。

| 動作 | 觸發 | tick（起手/有效/收招） | power | 效果 |
|---|---|---|---|---|
| idle / walk | 無 / 方向 | — | — | 走速 x 300、z 200 單位/tick |
| run | 左右雙擊（12 tick 內） | — | — | x 600；反方向停止 |
| jab1, jab2 | 攻（收招中再按接下一段） | 4/3/8 | 40 | 硬直 18 |
| jab3 | jab2 接攻 | 8/4/18 | 70 | 擊倒 |
| runAttack | 跑中攻 | 6/6/20 | 90 | 擊倒 |
| jump | 跳 | 依重力 | — | 初速 y 900，重力 45/tick² |
| airAttack | 空中攻 | 4/落地前/落地收招 8 | 70 | 擊倒，每次跳躍一次 |
| defend | 按住防（地面） | 起手 3 | — | 只擋正面，傷害取 1/5，不倒地 |
| hurt | 受擊 | 硬直 | — | 不能行動 |
| fall → down → getup | 擊倒 | down 45，getup 20 | — | 倒地與起身期間無敵 |
| ko | HP 0 | — | — | 結束 |

- 命中：水平距離在攻擊框內（前方 7000，跳攻 8000）且 |Δz| ≤ 1500 且高度重疊（身高 8000）。同一次出招對同一目標只命中一次。雙方同 tick 互中則都受傷（結果與 A/B 順序無關）。
- 防無限連：受害者仍在 hurt 時再次被命中算連續受擊；連續第 3 下（不論招式）必定擊倒。離開 hurt 就歸零。防禦成功不計。
- 「一次出招」（含它的所有分段與飛行物）只算 1 次連續受擊；分段招式要能打完整套。
- 同 tick 多重命中：傷害全部結算，只要其中任一為擊倒，結果就是擊倒；已倒地或 KO 者不被後續命中改回 hurt。
- 同 tick 雙方互抓：互相抵消，雙方回 idle、位置不變。
- 勝負確定時清掉所有飛行物與陷阱。
- teleport 只在出現的那一個 tick 判定。
- 多段的 lunge 不衝過對手（停在對手前方約 3000）。
- 同 tick 互中：雙方的「已命中」先標記，再套用傷害，A/B 鏡射時整個 state 也要鏡射一致。
- 勝負確定後，勝負與 HP 不再改變，但還在空中的角色要繼續受重力落地（敗者躺地）；全部落地後 step 回傳原 state。
- 傷害 `max(1, floor(power*atk/def))`；防禦時 `max(1, floor(傷害/5))`。
- 回合 90 秒（5400 tick）。時間到比 `hp/maxHp`（用交叉相乘，不用浮點），相同為平手。雙方同 tick 歸零為平手。
- 絕招（M2／單招模式）：`MatchConfig.singleSpecial = true` 時每名角色僅能使用 `signatureSlot` 那 1 招，以 `防+攻`（方向可有可無）發動；缺省為 `false` 以相容舊場次 3 招重播。

## CPU
`src/sim/ai.ts`：`cpuInput(state, side, skill = MAX_CPU_SKILL) -> Input`（玩家對戰進度上限 `MAX_PLAYER_CPU_SKILL = 9`，畫面顯示為強度 1–10（最強）；`MAX_CPU_SKILL = 10` 僅保留給舊場次與舊分頁重播），只讀 state，結果可重現。
- 強度 0..9 由資料表（`CPU_SKILL_TABLE`）控制：開場不攻擊緩衝（graceTicks）、出手間隔與機率、連段上限（0–2 級只出 jab1、3–5 級到 jab2、6 級以上三段）、特技與跳攻解鎖、防禦機率與低血／起身讓步；不攻擊時會在攻擊距離外緣徘徊觀察。
- 強度 10 與舊版行為逐 tick 完全一致，僅供缺 `cpuSkill` 的舊場次與舊分頁重播相容，不出現在新前端介面。
- 可用 `npm run balance:cpu`（`tools/cpu-balance.ts`）以 novice／casual／idle 三種模擬玩家量測各級勝率與出手頻率。

## 客戶端（色塊版）
- Vite + Canvas。`npm run dev`、`npm run build`。
- 色塊角色（依配色上色、顯示面向與目前動作名稱）、影子、HP 條、倒數、勝負與重新開始。
- 模式：對 CPU、本機雙人。1P：方向鍵移動，J 攻、K 跳、L 防。雙人時 1P 改用 WASD + F/G/H，2P 用方向鍵 + J/K/L。
- 固定步長迴圈（累加器），畫面更新率不影響模擬速度。失焦時清除按住的鍵。
- M1 用兩組寫死的 Fighter 與可選等級；M3 才接掃碼。

## 驗收
- 同一組輸入序列重播兩次，最終 hash 相同；有一筆寫死的 golden hash。
- A/B 交換並鏡射輸入，結果鏡射一致。
- CPU 對 CPU 跑 100 場都在時限內結束。
- 瀏覽器實際打完一場並可重新開始。
