# 特技與美術規格（M2）

## 出招
地面上按住防（在 defend 狀態，或同一 tick 按下），再「剛按下」攻：同時按著前方 → 第 1 招、上 → 第 2 招、下 → 第 3 招（依 `moves` 由小到大）。前方以目前面向判定。冷卻中則忽略。受擊、倒地、空中不可出招。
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
欄位：kind｜起手/有效/收招｜power｜效果｜參數｜冷卻秒

### forge 鍛哥
0 鐵砧拳｜melee｜12/4/18｜110｜down｜range 8000｜4
1 火星濺射｜projectile｜10/1/20｜25｜hit｜speed 700,count 3,interval 4,life 25,zHalf 2500｜4
2 風箱衝撞｜lunge｜10/18/20｜90｜down｜speed 800｜5
3 淬火波｜projectile｜18/1/24｜80｜down｜speed 500,count 1,life 90,zHalf 2000｜6
4 大槌落｜area｜24/4/26｜140｜down｜offset 6000,rx 5000,rz 3000｜8
5 百鍊連打｜melee｜8/36/18｜22｜hit｜range 7500,hits 5｜6
### chime 風鈴
0 迴旋踢｜area｜8/10/16｜70｜down｜offset 0,rx 7500,rz 2500｜4
1 急件衝刺｜lunge｜6/20/16｜70｜down｜speed 1100｜5
2 紙箱飛擲｜projectile｜14/1/18｜65｜stun 30｜speed 650,count 1,life 60,zHalf 1800｜4
3 鈴風刃｜projectile｜12/1/20｜40｜hit｜speed 900,count 2,interval 10,life 60,zHalf 1500｜5
4 二段跳踢｜lunge｜8/24/14｜40｜hit｜speed 600,hits 2,hop vy 700｜5
5 限時連踢｜melee｜6/40/22｜18｜hit｜range 7500,hits 6｜7
### ember 炭叔
0 炭火彈｜projectile｜14/1/18｜70｜down｜speed 600,count 1,life 90,zHalf 1800｜3
1 竹籤連射｜projectile｜10/1/24｜22｜hit｜speed 1000,count 4,interval 6,life 50,zHalf 1200｜5
2 油鍋潑灑｜trap｜16/1/18｜60｜stun 40｜offset 9000,arm 20,life 300,rx 3000,rz 2000｜7
3 熱浪扇｜area｜10/6/18｜50｜push 12000｜offset 6000,rx 6000,rz 3500｜5
4 鐵板盾｜shield｜8/1/8｜0｜—｜duration 120,reduce 30｜9
5 爆米香｜area｜30/4/20｜120｜down｜offset 12000,rx 4000,rz 3000｜8
### volt 閃閃
0 電弧掌｜melee｜8/4/16｜60｜stun 36｜range 7500｜4
1 線圈陷阱｜trap｜18/1/16｜50｜stun 60｜offset 7000,arm 30,life 420,rx 2500,rz 2000｜8
2 跳電瞬移｜teleport｜10/4/16｜50｜hit｜distance 20000,range 6000｜5
3 高壓波｜projectile｜22/1/22｜90｜down｜speed 1200,count 1,life 40,zHalf 1500｜6
4 絕緣護罩｜shield｜6/1/10｜0｜—｜duration 90,reduce 20｜9
5 雷擊落｜area｜36/4/20｜130｜down｜offset 18000,rx 3500,rz 2500｜8
### moss 青禾
0 藤鞭｜melee｜12/6/18｜65｜hit｜range 14000｜3
1 種子彈｜projectile｜10/1/18｜20｜hit｜speed 800,count 3,interval 8,life 50,zHalf 1500｜4
2 破土根｜area｜28/6/18｜100｜down｜offset 15000,rx 3000,rz 2500｜6
3 花粉霧｜area｜14/12/20｜30｜stun 45｜offset 7000,rx 6000,rz 4000｜7
4 修枝斬｜lunge｜12/10/20｜95｜down｜speed 700｜5
5 回春｜heal｜30/1/20｜0｜—｜pct 15,uses 2｜10
### tide 深藍
0 錨鍊鉤｜grab｜16/4/28｜70｜down｜range 16000,pull｜6
1 氣泡牢｜projectile｜18/1/20｜30｜stun 60｜speed 350,count 1,life 120,zHalf 2500｜8
2 浪頭撞｜lunge｜12/16/22｜85｜down｜speed 800｜5
3 深潛突襲｜teleport｜24/4/20｜90｜down｜distance 24000,range 7000,invincible during startup｜8
4 水壓炮｜projectile｜20/1/26｜100｜down｜speed 1000,count 1,life 50,zHalf 1800｜7
5 漩渦摔｜grab｜8/4/30｜130｜down｜range 6500｜7

## 美術（tools/spritegen）
- 原創像素角色，由程式依「骨架姿勢資料 + 角色部件」繪製；不得使用或描摹任何既有遊戲素材。
- 角色每格 160×160，腳底錨點 (80,148)，面向右；左向由客戶端鏡射。畫面上以 0.83 倍繪製。
- 每角色有清楚可辨的剪影：鍛哥（壯、皮圍裙、鐵槌）、風鈴（瘦高、郵差包、鈴鐺）、炭叔（圓胖、頭巾、扇子與竹籤）、閃閃（工帽、線圈背包）、青禾（草帽、園藝剪、藤）、深藍（潛水鏡、氣瓶、錨鍊）。
- 動作：12 共通（idle, walk, run, jump, punch(三段), runAttack, airAttack, defend, hurt, fall(含倒地), getup, ko）+ 6 特技，共 18 組 × 6 = 108 組，每組自己的逐格圖；特技的起手、有效、收招姿勢要分得出來。飛行物與陷阱另有小圖。
- 輸出：`public/sprites/<code>.png`（固定索引色：髮、主衣、副衣、點綴各一組明暗鍵色，膚色與輪廓固定）與 `<code>.json`（動作→格位置、每格持續、錨點）。客戶端在載入時把鍵色換成 12 組配色之一。
- `npm run sprites` 重新產生，輸出可重現（同輸入同 bytes）。PNG 用 node:zlib 寫，不加影像套件。
- `npm run check:sprites`：缺任何一組或有全透明格就失敗。
- 招式檢視頁 `viewer.html`：選角色與配色，逐一播放全部動作。

## 客戶端
色塊換成 sprite；開始畫面可選雙方角色、配色、三招與等級（M3 改由掃碼提供）。HUD 顯示三招指令與冷卻。CPU 會使用特技。
