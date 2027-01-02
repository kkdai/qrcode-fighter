# 特技與美術規格（M2）

## 出招
單招絕招模式（`singleSpecial: true`，現行對戰預設）：每個 QR 只帶 `signatureSlot(fighter)` 那 1 招絕招；地面上按單鍵絕招（觸控絕招鈕／鍵盤 `U`、`R`）或「防＋攻」（方向可有可無）即可發動。舊場次重播（`singleSpecial: false`）維持原有 3 招指令（`防+前/上/下+攻`）。冷卻中則忽略。受擊、倒地、空中不可出招。
起手與收招期間可被打斷（受擊即中斷，冷卻照算）。防禦中的格擋、連續受擊、擊倒規則與 COMBAT.md 相同。

## 行為種類（資料驅動，每招只是一列資料）
| kind | 行為 |
|---|---|
| melee | 前方攻擊框。參數 range、hits（多段，均分於有效區間，每段各命中一次） |
| projectile | 有效區間開始時生成飛行物。參數 speed、count、interval、life、zHalf；命中或出界消失；可被防禦 |
| lunge | 有效區間內自身以 speed 前衝（或前躍），碰到即命中一次 |
| area | 以自身（或 offset 處）為中心的範圍，x 半徑 rx、z 半徑 rz，前後都打 |
| trap | 在 offset 處放置，arm 後 life 內對手進入即觸發一次；每人同時最多 1 個 |
| grab | 近身抓取，無視防禦；命中後對手被固定至投出 |
| teleport | 移到前方 distance（夾在場內），出現時判定一次 |
| shield | 持續 duration 內受到的傷害減為 reduce%，且不硬直不倒地（抓取仍有效） |
| heal | 回復 maxHp 的 pct%（整數、不超過上限），整場最多 uses 次 |

效果欄：hit = 硬直 18；down = 擊倒；stun N = 硬直 N（仍受「第 3 下擊倒」限制）；push N = 水平推離 N 單位。
傷害沿用 `max(1, floor(power*atk/def))`；防禦取 1/5。時間單位 tick（60/秒），距離單位 1px=100。

## 36 招（slot 依 registry 順序）
絕招稀有度分為三級，每角色剛好 **1 招精英（約 3%）／2 招稀有（合計約 22%）／3 招普通（合計約 75%）**：
- **鐵衛**：精英 `0 破甲重斬`｜稀有 `4 天墜斬、5 百鍊連斬`｜普通 `1, 2, 3`
- **嵐葉**：精英 `5 亂舞雙刃`｜稀有 `0 迴旋踢、1 疾風突刺`｜普通 `2, 3, 4`
- **緋羽**：精英 `4 護身架勢`｜稀有 `1 連珠箭、3 迴弓掃`｜普通 `0, 2, 5`
- **曜獅**：精英 `0 日輪掌`｜稀有 `3 曜光波、4 曜日護盾`｜普通 `1, 2, 5`
- **青禾**：精英 `4 橡杖斬`｜稀有 `0 藤鞭、5 回春`｜普通 `1, 2, 3`
- **深藍**：精英 `5 漩渦摔`｜稀有 `0 錨鍊鉤、2 浪頭撞`｜普通 `1, 3, 4`

欄位：kind｜起手/有效/收招｜power｜效果｜參數｜冷卻秒（招式平衡第 2 版強化了 `2/5 箭雨`、`3/5 天雷落`、`4/2 破土根`、`4/4 橡杖斬`；舊數值以 rev 1 覆寫表保留供規則 1、2 舊場次重播）

### forge 鐵衛（重甲騎士）
0 破甲重斬｜melee｜12/4/18｜110｜down｜range 8000｜4
1 火星濺射｜projectile｜10/1/20｜25｜hit｜speed 700,count 3,interval 4,life 25,zHalf 2500｜4
2 盾肩衝撞｜lunge｜10/18/20｜90｜down｜speed 800｜5
3 烈焰波｜projectile｜18/1/24｜80｜down｜speed 500,count 1,life 90,zHalf 2000｜6
4 天墜斬｜area｜24/4/26｜140｜down｜offset 6000,rx 5000,rz 3000｜8
5 百鍊連斬｜melee｜8/36/18｜22｜hit｜range 7500,hits 5｜6
### chime 嵐葉（精靈遊俠）
0 迴旋踢｜area｜8/10/16｜70｜down｜offset 0,rx 7500,rz 2500｜4
1 疾風突刺｜lunge｜6/20/16｜70｜down｜speed 1100｜5
2 飛刃｜projectile｜14/1/18｜65｜stun 30｜speed 650,count 1,life 60,zHalf 1800｜4
3 風刃｜projectile｜12/1/20｜40｜hit｜speed 900,count 2,interval 10,life 60,zHalf 1500｜5
4 二段跳踢｜lunge｜8/24/14｜40｜hit｜speed 600,hits 2,hop vy 700｜5
5 亂舞雙刃｜melee｜6/40/22｜18｜hit｜range 7500,hits 6｜7
### ember 緋羽（弓箭手）
0 火焰箭｜projectile｜14/1/18｜70｜down｜speed 600,count 1,life 90,zHalf 1800｜3
1 連珠箭｜projectile｜10/1/24｜22｜hit｜speed 1000,count 4,interval 6,life 50,zHalf 1200｜5
2 鐵蒺藜｜trap｜16/1/18｜60｜stun 40｜offset 9000,arm 20,life 300,rx 3000,rz 2000｜7
3 迴弓掃｜area｜10/6/18｜50｜push 12000｜offset 6000,rx 6000,rz 3500｜5
4 護身架勢｜shield｜8/1/8｜0｜—｜duration 120,reduce 30｜9
5 箭雨｜area｜22/4/20｜120｜down｜offset 10000,rx 6000,rz 3000｜8
### volt 曜獅（獅族祭司）
0 日輪掌｜melee｜8/4/16｜60｜stun 36｜range 7500｜4
1 聖印陷阱｜trap｜18/1/16｜50｜stun 60｜offset 7000,arm 30,life 420,rx 2500,rz 2000｜8
2 瞬光｜teleport｜10/4/16｜50｜hit｜distance 20000,range 6000｜5
3 曜光波｜projectile｜22/1/22｜90｜down｜speed 1200,count 1,life 40,zHalf 1500｜6
4 曜日護盾｜shield｜6/1/10｜0｜—｜duration 90,reduce 20｜9
5 天雷落｜area｜24/4/20｜130｜down｜offset 12000,rx 7000,rz 2500｜8
### moss 青禾（德魯伊）
0 藤鞭｜melee｜12/6/18｜65｜hit｜range 14000｜3
1 種子彈｜projectile｜10/1/18｜20｜hit｜speed 800,count 3,interval 8,life 50,zHalf 1500｜4
2 破土根｜area｜20/6/18｜100｜down｜offset 10500,rx 5500,rz 2500｜6
3 花粉霧｜area｜14/12/20｜30｜stun 45｜offset 7000,rx 6000,rz 4000｜7
4 橡杖斬｜lunge｜8/10/20｜115｜down｜speed 800｜4
5 回春｜heal｜30/1/20｜0｜—｜pct 15,uses 2｜10
### tide 深藍（海民勇士）
0 錨鍊鉤｜grab｜16/4/28｜70｜down｜range 16000,pull｜6
1 氣泡牢｜projectile｜18/1/20｜30｜stun 60｜speed 350,count 1,life 120,zHalf 2500｜8
2 浪頭撞｜lunge｜12/16/22｜85｜down｜speed 800｜5
3 深潛突襲｜teleport｜24/4/20｜90｜down｜distance 24000,range 7000,invincible during startup｜8
4 水壓炮｜projectile｜20/1/26｜100｜down｜speed 1000,count 1,life 50,zHalf 1800｜7
5 漩渦摔｜grab｜8/4/30｜130｜down｜range 6500｜7

## 美術（tools/charforge）
- 寫實比例原創角色，由 Blender 算圖輸出；不得使用或描摹任何既有遊戲素材。
- 每格經自動裁切並於 JSON 記錄每格 `anchor:[x,y]`（腳底相對該格左上角），面向右；左向由客戶端鏡射，畫面上依 `renderScale` 平滑縮放繪製。
- 每角色有清楚可辨的剪影：鐵衛（重甲騎士、大劍與盾）、嵐葉（精靈遊俠、雙刃）、緋羽（弓箭手、長弓與箭袋）、曜獅（獅族祭司、日輪法器）、青禾（德魯伊、橡木法杖與藤蔓）、深藍（海民勇士、錨鍊與海甲）。
- 動作：12 共通（idle 6 格、walk 8 格、run 8 格、jump 2 格、punch 6 格、runAttack 3 格、airAttack 3 格、defend 2 格、hurt 2 格、fall 3 格、getup 2 格、ko 2 格）+ 6 特技（各 3 格），共 18 組 × 6 = 108 組。飛行物與陷阱另有 `effects.webp`（96×96 一格）。
- 輸出：`public/sprites/<code>.webp`（彩色圖集）、`<code>.mask.webp`（換色遮罩：R=primary、G=secondary、B=hair）與 `<code>.json`（含 `regionLuma`、動作→裁切格與錨點）。客戶端載入時依亮度保留公式混合 12 組配色，完成後釋放遮罩。
- `npm run check:sprites`（`node tools/charforge/check.ts`）：驗證六角色 18 動作格數、矩形在圖內、anchor 合理、webp 尺寸與 JSON 一致、單角色三檔合計小於 1.2MB。
- 招式檢視頁 `viewer.html`：選角色與配色，逐一播放全部動作。

## 客戶端
色塊換成寫實 sprite；收藏卡、角色詳情、掃描結果與對戰 HUD 顯示角色專屬絕招（名稱、類型、圖示與冷卻）。CPU 會依強度與模式使用絕招。
