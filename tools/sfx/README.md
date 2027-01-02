# 音效打包

`public/sfx/sfx.flac` 混自下列 CC0（公眾領域）錄音，每個來源的授權都在原頁核對過。CC0 不要求署名，這裡列出來源以示感謝。

| 來源 | 作者 | 用在 |
|---|---|---|
| [Footsteps, leather, cloth, armor](https://opengameart.org/content/footsteps-leather-cloth-armor)（OGA-BY 3.0／CC0 雙授權，採 CC0） | HaelDB | 三種鞋底的腳步 |
| [Fantozzi's Footsteps](https://opengameart.org/content/fantozzis-footsteps-grasssand-stone) | qubodup 上傳 | 石板地腳步、落地 |
| [Water Splash and sand footsteps](https://opengameart.org/content/water-splash-and-sand-footsteps) | Peludo | 積水、水系絕招 |
| [Medieval sound effects - Weapon Textures](https://opengameart.org/content/medieval-sound-effects-weapon-textures)（2 個 7z） | Ben Jaszczak、Brian Nelson | 刀、匕首、斧、矛的實錄揮動與弓箭發射 |
| [20 Sword Sound Effects](https://opengameart.org/content/20-sword-sound-effects-attacks-and-clashes) | StarNinjas | 劍身的金屬尾音與格擋 |
| [RPG Sound Pack](https://opengameart.org/content/rpg-sound-pack) | artisticdude | 拔刀聲、鎖甲、法術、木頭 |
| [Swishes Sound Pack](https://opengameart.org/content/swishes-sound-pack) | artisticdude | 拳腳揮動 |
| [50 RPG sound effects](https://opengameart.org/content/50-rpg-sound-effects) | Kenney | 刀刃命中、倒地 |

## 重新產生

把上列檔案下載並解壓到同一個資料夾（子資料夾不限），需要 `ffmpeg`：

```bash
node tools/sfx/build.mjs <素材資料夾>
```

配方都在 `build.mjs`。輸出是一個 FLAC（各瀏覽器都能解、沒有 MP3 的開頭延遲）加上 `sfx.json` 位置表。

## 人物語音（不在本 repo）

線上版另有 `public/sfx/voice.mp3` 與 `voice.json`，由 ElevenLabs SFX v3 免費方案產生，僅供非商業使用。條款不允許把產生的音效當獨立檔案散布，所以兩檔列在 `.gitignore`；缺檔時遊戲照常運作。

要自己產生：把 API key 存成檔案（需有 Sound Effects 權限），先看清單與點數，再加 `--run`：

```bash
node tools/sfx/eleven.mjs <輸出資料夾>
ELEVENLABS_KEY_FILE=<金鑰檔> node tools/sfx/eleven.mjs <輸出資料夾> --run
node tools/sfx/voices.mjs <輸出資料夾>
```

`voices.mjs` 的 `CUTS` 是依目前那批錄音手挑的切點，重新產生後要重挑。
