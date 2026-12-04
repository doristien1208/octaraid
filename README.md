# 八方討伐

FF14 風格的 3D 網頁團隊討伐戰，給同事在公司區網一起玩：輸入暱稱後建立房間或用邀請碼加入，在待機室選職業（2 坦 2 補 5 DPS 共 9 個職業，每職 10 個技能、全職業共用的疾走，加全隊共用的極限技）、從 9 個「副本 + 難度」中投票，出發後閃避並處理 Boss 機制，在狂暴前把王打倒。每房 1–8 人，數值以平常的 3–4 人為基準，任何一場最長 8 分鐘（絕本例外）。

企劃書：<https://claude.ai/code/artifact/dd4ddb06-eea7-4b00-b1e9-02e6bc31219c>

目前進度：v0.9.2：結算畫面列出每個人每次倒地是被哪一招打倒、超殺多少，另有分頁可看整場戰鬥紀錄；回到待機室後，聊天區的「戰鬥紀錄」頻道保留上一場的紀錄。特效第三階段：五個場地各有環境粒子與邊緣霧氣，跑步與落地會揚塵；各王的招牌招式與狂暴有蓄力與發動的演出；王受擊會閃白、血量低於 30% 開始冒煙掉屑（低於 10% 更多）、倒下時有崩解的演出，結算畫面等它演完才出現；暴擊數字會彈跳。絕本 P2、P3、P4 的王各有自己的登場演出：P2（3 秒）凍核躍上天空，熾核與凍核像隕石從兩側砸下，火柱、冰刺，衝擊相遇處升起蒸氣；P3（3 秒）時間倒轉，散開的齒輪與碎片倒飛回來組成王；P4（10 秒）是過場動畫，P3 的王升空、化成光、縮成一點後爆開，終式降下，期間隱藏 HUD、上下黑邊、鏡頭環繞。P2、P3 登場期間王不能打，也不算進該階段的時間；P4 過場期間整場戰鬥暫停（不受傷，冷卻、狀態、讀條都停住，不能移動與出招），結束後照原樣繼續。v0.9.1 特效第二階段（玩家技能）：9 個職業的每一招、疾走與三種極限技都有自己的特效，依職業主題（聖盾與光刃、裂地與血氣、日光與羽毛、星辰、氣勁與風、槍芒、箭雨、火焰、靈光與召喚靈）；詠唱時手上聚光、腳下有轉動的法陣，出手有刀光或帶拖尾的彈道，命中依暴擊、直擊、身位成功而不同；減傷是身上的淡色光罩、無敵是金色光罩、護盾是泡泡，持續傷害會顯示在敵人身上；玩家的範圍技在地面一律是藍色。設定新增「其他人的技能特效：全部／簡化／關閉」。v0.9.0 特效第一階段（特效引擎與王的招式）：預兆改成有流動紋路、亮邊與矮光牆的範圍，圓形會標出是王的落點、落石、王身邊的爆發還是水池；每個招式在判定瞬間依形狀與王的屬性（岩、冰、雷、火、水銀、聖光）炸開，塔、分攤、分散做對與做錯的畫面不同；機制狀態畫在角色與王身上；被打時鏡頭震動、畫面邊緣閃紅（設定裡可以關掉震動與閃光）。規則、數值與時間軸都沒變；玩家技能的特效在下一階段（v0.9.1）。特效全部用程式產生，離線練習的網址加 `vfx`（例如 `?sandbox&vfx&boss=1`）可以逐一播放。v0.8 絕本「時律機神殿」完整了：P1 水銀核心、轉場數字裁斷、P2 熾核與凍核、轉場時間停止、P3 時律機神、P4 時律機神・終式（只有「絕」一種難度，至少 4 人且要有 1 坦 1 補 2 DPS 才能選；每個階段各自狂暴，滅團從 P1 重來，整場約 11–13 分鐘）。v0.6 依試玩回饋重做四關 Hard（該躲的招打到就倒地、多個機制疊在一起處理）、新增第 9 個職業喚靈術士（召喚岩靈、炎靈與星龍，能復活隊友），第二個補師的血量權重改成 0.8。M4 完成——四個副本都有 Boss：崩岩巨像、霜冠魔女（連線、踩塔、地火、躲冰柱、冰鏡分身）、發條城塞 1F 守門機兵（八方雷射、計時炸彈、地板通電、旋轉光束、僚機）、2F 雙子機神（兩隻王的共鳴、失衡與合體、半場刀、衝撞、雙色分攤）。從 M4 起王會走向仇恨第一的人，坦克要把王拖到位置（崩岩巨像不動）；坦克仇恨 ×6。共用的機制引擎：時間軸、地面預兆、頭上標記、小怪、失誤懲罰與零失誤的極限技加成。戰鬥核心（M2）：8 個職業的技能、GCD、冷卻、詠唱與滑步、仇恨、傷害與減傷、護盾、死亡與復活、極限技、缺角補正與超越之力。角色用 CC0 的 KayKit 模型，技能圖示用 game-icons.net 的 CC BY 3.0 圖（出處見 [CREDITS.md](CREDITS.md)）。

## 環境

Node.js 24（與測試機相同，`.nvmrc` 記著確切版本）。用 nvm 的話，在專案資料夾執行 `nvm use` 會讀 `.nvmrc`。

```bash
npm install
```

## 本機試玩

```bash
npm run build
```

```bash
npm start
```

開 <http://localhost:3100>。同一台電腦開兩個分頁，就能當兩位玩家（每個分頁各自是一位玩家）；第一個分頁建立房間後，按「複製邀請連結」貼到第二個分頁。

離線練習（不用開房）：入口畫面按「離線練習」，選副本與難度、職業、人數（你以外由電腦擔任）與對手（副本的王、訓練木人或不還手的木人）再開打；選擇記在這台電腦，打完可以再打一次或換關卡。開發時也能直接用網址：<http://localhost:3100/?sandbox>

- `boss=0`–`4`：副本（0 崩岩巨像、1 霜冠魔女、2 發條城塞 1F、3 發條城塞 2F、4 時律機神殿〔絕本〕）
- `stage=0`–`5`：絕本從哪個階段開始（0 P1、1 數字裁斷、2 P2、3 時間停止、4 P3、5 P4；電腦隊友會補到 1 坦 1 補 2 DPS。從 P4 開始時沒有時之鑰，看不到未來視）
- `hard`：Hard 難度
- `n=1`–`8`：人數（其他職業由電腦隊友擔任，會自己走位、出招、補血與復活）
- `job=`：你的職業（guardian、berserker、priest、warden、brawler、lancer、ranger、sorcerer、summoner）
- `dummy`：打訓練木人，不打副本的 Boss
- `calm`：打不會攻擊的木人，用來量輸出
- `lb`：開戰時極限技量表就是滿的
- `skip=90`：前 90 秒由電腦代打你的角色，之後交給你（練後面的段落）
- `until=岩牢`：同上，代打到 Boss 開始詠唱這一招為止（招式名稱照讀條寫）
- `gallery`：9 個職業排成一排面向鏡頭，用來比對造型

操作：

| 動作 | 按鍵 |
| --- | --- |
| 移動 | W A S D、方向鍵（以鏡頭方向為準） |
| 轉鏡頭 / 縮放 | 滑鼠拖曳 / 滾輪；V 切換俯視 |
| 熱鍵列 12 格 | 1–9、0、-、Shift（兩排：下排 1–6、上排 7–Shift）；也能用滑鼠點。按住放基礎技能的那一格會一直接著打 |
| 技能配置 | 哪個技能放哪一格自己安排：待機室職業說明、離線練習選單、設定，或戰鬥中熱鍵列旁的「配置」。預設技能 1–10 在 1–0，疾走在 Shift |
| 極限技 | R（量表滿時） |
| 跳躍 | Space（只是動作，躲不了攻擊；起跳會打斷詠唱，同 FF14） |
| 選敵人 | Tab（再按換下一個，兩隻王時輪流）、點敵人 |
| 選隊友 | F1–F8、點隊伍清單或角色；Esc 取消目標 |
| 聊天 | Enter |

熱鍵格、極限技、跳躍、聊天、俯視等按鍵可在「設定」裡改：按到已經在用的鍵會提醒並互換，每個鍵也能用 × 清空。設定裡也能關掉「補師單體治療自動選人」。

## 開發

```bash
npm run dev
```

伺服器跑在 3100，畫面開 <http://localhost:5174>（Vite，改程式自動重新整理）。

```bash
npm test
```

```bash
npm run typecheck
```

## 部署到測試機

測試機是 Windows，遊戲放在它共享資料夾裡的 `octaraid/`，用 3100 埠，由 Game Hub 啟動與看管。測試機 IP 與共享資料夾路徑記在本機的 `CLAUDE.local.md`（不進 git）。

1. 打包：產出 `release/octaraid-server/`（`dist/`、`start-server.bat`、`open-firewall.bat`、`README-DEPLOY.txt`）與同名 zip

   ```bash
   npm run package
   ```

2. 第一次上線：建立共享資料夾的 `octaraid/`、複製進去、在 Game Hub 的 `hub.config.json` 加一筆設定並放縮圖、在測試機以系統管理員身分執行一次 `open-firewall.bat`（細節見 `deploy/README-DEPLOY.txt`）
3. 之後更新：在 `octaraid/` 放 `maintenance.txt`，等 hub 的 `/api/status` 顯示 `octaraid` 為 `maintenance`，再複製新版、刪掉 `maintenance.txt`

   ```bash
   ditto --norsrc --noextattr --noacl release/octaraid-server /Volumes/<共享資料夾>/octaraid
   ```

4. 同事開 `http://<測試機 IP>:3100`；`/healthz` 可看版本、房間數與線上人數

## 部署到 Render

repo 根目錄的 `render.yaml` 是 Render 的 Blueprint：Render 後台選 New → Blueprint，連這個 repo 就會建出一個 Web Service（新加坡、免費方案，`npm ci --include=dev && npm run build` 建置、`npm start` 啟動、`/healthz` 健康檢查，push 到 main 自動重新部署）。Node 版本照 `.nvmrc`，埠號由 Render 的 `PORT` 給。

- 房間存在伺服器記憶體裡，只能開一個實例；重新部署、重啟或休眠時房間會消失。伺服器收到 SIGTERM 時會先通知所有玩家再關閉。
- 免費方案 15 分鐘沒有流量就休眠，下一個人打開要等約 1 分鐘；要一直開著就把 `plan` 改成付費方案。
- WebSocket 有開 permessage-deflate 壓縮：戰鬥快照實測約縮到 1/6（4 人打 1 小時從約 0.5 GB 降到不到 0.1 GB）。
- 磁碟是暫時的，`logs/server.log` 不會留下來，紀錄看 Render 後台的 Logs。

## 調整數值

| 想改的東西 | 檔案 |
| --- | --- |
| 移動速度、倒數、結算時間、聊天限制、GCD、暴擊、仇恨倍率、復活與衰弱、LB 累積 | `shared/constants.ts` 的 `RULES` |
| 職業、技能的威力與效果、極限技（`fx` 與說明要一起改） | `shared/jobs.ts` |
| 增益與減益的數值 | `shared/status.ts` |
| Boss 的時間軸、招式、傷害與階段 | `shared/bosses/`（`colossus.ts`、`frostwitch.ts`、`gatekeeper.ts`、`twins.ts`） |
| 敵人的名稱、目標圈大小與移動速度 | `shared/bosses/foes.ts` |
| 機制怎麼判定（形狀、分攤、擊退、塔、連線、柱子、炸彈、雙王……） | `shared/sim/boss.ts`、`shared/sim/mech.ts` |
| 場地的柱子與地板格 | `shared/encounters.ts` 的 `arena` |
| 坦克仇恨倍率、王走路的距離 | `shared/constants.ts` 的 `RULES`（`enmityTank`、`bossReach`） |
| 失誤懲罰、零失誤的極限技加成 | `shared/constants.ts` 的 `RULES` |
| 訓練木人的普攻、死刑與全場 AoE | `shared/sim/practice.ts` |
| 副本、場地大小、目標時長、狂暴時間、Boss 血量 | `shared/encounters.ts` |
| 職能上限、Boss 血量權重（第二個補師算 0.8） | `shared/party.ts` |
| 預設按鍵 | `client/keys.ts` |
| 職業的配色、武器與動作 | `client/game/look.ts` |
| 技能圖示用哪張圖、方塊顏色（換圖要一併更新 CREDITS.md） | `client/skill-icons.ts`、`client/icons/` |
| 場地造型 | `client/game/arena.ts` |

改了數值就跑一次 `npm test`：`tests/colossus.test.ts`、`tests/m4.test.ts` 與 `tests/m7.test.ts` 讓電腦隊伍（看得懂預兆、會走位、會拖王）打四個副本的 Normal 與 Hard 以及絕本，檢查通關率與時間；`tests/mechanics.test.ts`、`tests/mechanics4.test.ts`、`tests/mechanics6.test.ts`、`tests/mechanics7.test.ts`、`tests/mechanics8.test.ts` 逐一檢查每種機制；`tests/balance.test.ts` 印出各職業打木人的每秒傷害。

## 專案結構

```text
shared/   規則常數、職業與技能、狀態、副本、投票、邀請碼、通訊協定、戰鬥模擬與電腦隊友（前後端共用）
server/   HTTP + WebSocket、房間、待機室與戰鬥迴圈
client/   介面、three.js 3D 畫面、角色造型與動作、特效、音效
client/public/models/   CC0 角色、武器與動作（來源見 CREDITS.md）
client/icons/   game-icons.net 的技能圖示 SVG 原檔（CC BY 3.0，作者見 CREDITS.md）
tests/    規則、戰鬥、平衡模擬、伺服器整合測試（Vitest）
deploy/   測試機用的 bat 與部署說明
scripts/  建置、打包、產生角色模型檔
```
