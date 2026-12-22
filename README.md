# 籌碼日報 PWA — 6446 藥華藥分點進出與每日籌碼分析

專為只使用 **GitHub 帳號（免租網頁空間）** 打造的手機版台股籌碼分析 PWA，預設追蹤 **6446 藥華藥**，可隨時新增其他上市台股代號。

## 主要功能

- **主力籌碼核心指標**：單日／近 5 日／近 10 日／近 20 日的主力買賣超、買賣家數差、Top 5 / Top 15 籌碼集中度、規則式籌碼健檢評分（0–100）。
- **分點進出排行與成本線**：買超／賣超前 15 大分點、加權買均價／賣均價與未實現損益、點擊分點可展開近 15 日進出明細與加入「關注分點」。
- **隔日沖與異常大量偵測**：內建常見隔日沖分點（凱基-台北、富邦-建國、美林、元大-土城永寧等）、外資與八大官股標記，自動偵測異常大量分點與隔日沖賣壓警訊。
- **連買囤貨分點榜**：自動計算多日連續買超天數與累積成本。
- **三大法人與融資融券**：由 GitHub Actions 每個交易日盤後自動從證交所免驗證碼公開 API 更新。
- **官方 CSV 一鍵匯入**：完整支援證交所 `https://bsr.twse.com.tw/bshtm/` 下載的 **Big5 / UTF-8 雙欄 CSV**（也相容 FinMind CSV），匯入後保存在手機 `IndexedDB` 並支援 JSON 換機備份。

---

## 只要 GitHub 帳號：3 分鐘免費上線步驟

### 1. 建立 GitHub Repository 並上傳本專案
1. 登入 GitHub，點右上角 **+ → New repository**（例如命名 `twse-chip-pwa`，設為 Public 以免費使用 GitHub Pages）。
2. 將本專案所有檔案推上 `main` 分支（包含 `.github/workflows/daily-update.yml`）。

### 2. 開啟 GitHub Pages（免費取得手機版網址）
1. 進入你的 Repo → **Settings** → 左側 **Pages**。
2. **Source** 選 **Deploy from a branch**，**Branch** 選 `main`、資料夾選 `/ (root)`，按 **Save**。
3. 等待約 1 分鐘，頁面頂部會出現你的專屬 HTTPS 網址：`https://<你的帳號>.github.io/<專案名稱>/`。

### 3. 開啟 GitHub Actions 每日自動抓資料
1. 進入 Repo → **Settings → Actions → General → Workflow permissions**，確認已勾選 **Read and write permissions** 並儲存。
2. 到 **Actions** 分頁 → 點 **Daily TWSE Chip Data Update** → 按 **Run workflow** 立即測試抓取最新 `6446` 股價、三大法人與融資融券資料。
3. 之後每個交易日台灣時間 18:30 與 21:30 會自動更新。

### 4. 加到手機主畫面（像原生 App 一樣用）
- **iPhone (Safari)**：開啟你的 GitHub Pages 網址 → 點底部「分享」→ 選「**加入主畫面**」。
- **Android (Chrome)**：開啟網址 → 點右上角「⋮」→ 選「**安裝應用程式**」或「加入主畫面」。

---

## 每日取得分點進出資料的 3 種方式

由於證交所 `https://bsr.twse.com.tw/bshtm/` 查詢每一檔股票皆要求手動輸入圖形驗證碼（CAPTCHA），本專案**不包含**自動破解驗證碼程式，改採以下合法方式：

1. **手機直接匯入（免費、最快）**：點 App 內「匯入」→「複製 6446 並前往證交所」→ 輸入驗證碼下載 CSV → 回到 App 選檔匯入。
2. **免費跨裝置同步（透過 GitHub）**：將下載的官方 CSV 上傳到 Repo 的 `imports/6446/2026-12-22.csv`（檔名含日期），GitHub Actions 會自動解析並合併到 `data/6446.json`，手機與電腦即時同步。
3. **全自動分點更新（選配第三方 API）**：若你擁有 FinMind Sponsor Token，到 Repo 的 **Settings → Secrets and variables → Actions** 新增 Secret `FINMIND_TOKEN`，每日排程即可自動同步分點進出。

## 新增其他追蹤股票

- **手機端即時追蹤**：到 App「自選」頁籤直接新增股票代號即可匯入 CSV 分析。
- **每日自動抓法人與資券**：編輯 `config/watchlist.json` 加入股票代號與名稱即可。
