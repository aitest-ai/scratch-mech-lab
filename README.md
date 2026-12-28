# Scratch 機甲研究所（scratch-mech-lab）

國小高年級用的 3D 機甲程式對戰平台。學生在內嵌的 Scratch 編輯器裡，用「機甲」積木加上「如果」、變數寫出每回合的戰術；先打訓練場的電腦機甲解鎖零件，再上傳機甲和全校同學 PVP，參加老師舉辦的雙敗淘汰賽（直播觀戰、頒獎典禮）。賽事機制沿用 Python 機甲研究所。

可容納約 150 位學生同時使用：PVP 的配對、對戰和積分都由伺服器計算，網頁只負責播放（固定亂數種子，同一場重播結果一樣）；試跑、練習盃和老師主持的賽事在瀏覽器計算。

## 架構

- `public/`：網頁（Vercel 靜態託管，建置時會建好 Scratch 編輯器放到 `public/editor`）
  - `js/engine.js`：積木編譯、直譯器、對戰規則、電腦機甲（瀏覽器與 Node 共用）
  - `js/scratch.js`：內嵌 Scratch 編輯器、機甲擴充積木、只留下需要的積木分類
  - `js/main.js`：學生端（機庫、寫程式、試跑、PVP、正式賽事、頒獎）
  - `js/teacher.js`：教師後台（學生總覽、個別歷程與每一版積木、淘汰賽主控台、成績、班級名單、帳號）
  - `projects/starter.json`：學生的起始作品（`node tools/make-starter.mjs` 產生）
- `worker/`：API（Cloudflare Worker + D1），`/api/*` 由 Vercel 轉過去
- 帳號：系統管理員（`admin`，密碼在 Worker 的 `ADMIN_PASSWORD`）建立老師帳號；老師在後台「學生帳號」開學生的帳號密碼（可批次產生、列印帳號卡），學生用帳號密碼登入。

## 對戰規則

場地 0～10 格，生命 12，能量 2（最多 6）。每回合兩台同時決定動作：前進、後退、揮劍（距離 1，傷害 3）、雷射（距離 6 內，傷害 2，耗 2 能量）、護盾（耗 1 能量，擋下攻擊，擋揮劍反彈 1）、充能（+2 能量，這回合被打多受 1）。每 6 回合出現能量球（+3，兩台同時碰到都加）。三戰兩勝，一局最多 30 回合。

每局勝負：先看生命，多的贏；一樣（包含同時倒下）就比跑了幾塊積木，少的贏；再一樣是平手。淘汰賽平手會重賽，最多 3 次，還是平手就抽籤（`playoff`）。規則不能因為誰是挑戰方而不同。

數值都在 `engine.js` 的 `RULES`。

## 本機開發

```bash
bash scripts/build-editor.sh                     # 建置編輯器（約 5～10 分鐘）
cd worker && npx wrangler d1 execute scratch-mech-lab --local --file=schema.sql && npx wrangler dev --port 8787
node scripts/dev.mjs 8620                        # 另一個終端機：網頁＋轉 API
```

## 授權與來源

- 內嵌的 Scratch 編輯器來自 [scratchfoundation/scratch-editor](https://github.com/scratchfoundation/scratch-editor)（AGPL-3.0），不修改上游原始碼，固定 commit 見 `scripts/build-editor.sh`。本專案也以 AGPL-3.0 公開。
- Scratch 名稱與標誌是 Scratch Foundation 的商標，本專案不使用、也不以此背書。
- 機甲為原創 Blender 模型；場景材質取自 Godot TPS Demo（Juan Linietsky、Fernando Miguel Calabró，CC-BY 3.0）。
