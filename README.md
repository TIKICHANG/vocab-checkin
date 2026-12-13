# 每天學英文單字打卡・網頁版

這是 Python 本機版的**純網頁版本**：不需要安裝 Python，也不需要伺服器，
放到免費的 GitHub Pages 後，把網址傳給別人，用電腦或手機打開就能使用。

## 跟 Python 本機版的差別

| 項目 | Python 本機版（上一層資料夾） | 網頁版（這個資料夾） |
|---|---|---|
| 怎麼開 | 雙擊「啟動.bat」 | 打開網址 |
| 資料存哪裡 | 電腦上的 `data.db` | **每個人自己的瀏覽器**（IndexedDB） |
| 給別人用 | 不行 | 可以，每人各自一份紀錄，互不影響 |
| 連網補查 Cambridge | 有 | **沒有**（瀏覽器不允許網頁直接去抓別的網站） |
| 自己加單字 | 內建字庫查不到時會連網查 | 只查內建字庫，查不到就先存起來、顯示「查無」 |
| 下載單字包（網址） | 都可以 | 對方網站允許才行；不行時改用「選擇本機單字包檔案」 |

其他功能（學習設定、今日單字、換一組、蓋章打卡、小測驗、打卡月曆、
複習清單、單字本、單字包匯入、備份匯出／匯入）都一樣。

## 資料要注意的地方

- 紀錄存在**那一台裝置的那一個瀏覽器**裡。換手機／電腦或換瀏覽器，
  紀錄不會自動跟過去：先在「更新與備份」按「匯出備份」，再到新裝置「匯入備份」。
- 清除瀏覽器的網站資料（或用無痕模式）會讓紀錄消失，建議定期匯出備份。
- **Python 本機版匯出的備份檔可以直接匯入網頁版**，反過來也可以。

## 放到 GitHub Pages（免費）

GitHub 官方說明：
[建立 GitHub Pages 網站](https://docs.github.com/en/pages/getting-started-with-github-pages/creating-a-github-pages-site)、
[設定發布來源](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)、
[使用限制](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits)

1. 到 <https://github.com> 註冊帳號並登入。
2. 右上角「+」→「New repository」。
   - Repository name 例如 `vocab-checkin`（英文、不要空格）。
   - 選 **Public**（免費帳號的 GitHub Pages 只能用公開的 repository，
     也就是程式和字庫別人看得到；學習紀錄存在各自瀏覽器，不會上傳）。
   - 按「Create repository」。
3. 在新 repository 頁面按「uploading an existing file」（或「Add file」→「Upload files」），
   把**這個「網頁版」資料夾裡面的所有東西**拖進去：
   `index.html`、`app.js`、`backend.js`、`style.css`、`README.md`、`data` 資料夾
   （`工具` 資料夾可傳可不傳，網站用不到）。
   注意：要拖「資料夾裡面的檔案」，不是拖「網頁版」這個資料夾本身。
4. 按下方「Commit changes」。
5. 到 repository 的「Settings」→ 左邊「Pages」→「Build and deployment」：
   - Source 選「Deploy from a branch」
   - Branch 選「main」，資料夾選「/ (root)」，按「Save」。
6. 等 1～3 分鐘，重新整理 Pages 設定頁，上方會出現網址，例如
   `https://你的帳號.github.io/vocab-checkin/`。打開確認能用，就可以把網址傳給別人。

### 之後要更新網站

在 repository 頁面「Add file」→「Upload files」，把改過的檔案再拖一次，
同名檔案會被取代，「Commit changes」後幾分鐘網站就會更新。
使用者的學習紀錄不受影響。

## 目前的兩個網址

- GitHub Pages：<https://tikichang.github.io/vocab-checkin/>（儲存庫公開）
- Cloudflare Pages：<https://vocab-checkin-k7q2xm.pages.dev/>（沒有公開的儲存庫，比較不容易被找到）

兩個網址都加了「不被搜尋引擎收錄」的設定（網頁裡的 `noindex` 標記；
Cloudflare 另外由 `_headers` 送出 `X-Robots-Tag` 標頭）。
注意：兩個網址是不同網站，各自的學習紀錄不互通，要搬就用「匯出／匯入備份」。

## 更新 Cloudflare Pages

在 `工具` 資料夾用 PowerShell 執行：

```
.\發布到Cloudflare.ps1
```

腳本只會上傳網站需要的檔案（不含 `.git`、`工具`、`README.md`），
並自動加上防搜尋引擎的 `_headers`。第一次在新電腦使用前，先執行
`npx --yes wrangler@4 login --device --scopes account:read user:read pages:write`
登入 Cloudflare（畫面會給一組代碼，到瀏覽器輸入後按 Authorize）。

## 在自己電腦先試用

直接雙擊 `index.html` 用瀏覽器打開即可（字庫做成 `.js` 檔，不需要伺服器）。

## 字庫更新

字庫來自上一層的 `data\words_official.json` 與 `data\example_lexicon*.json`。
那邊有更新時，在 `工具` 資料夾執行：

```
python 產生字庫.py
```

會重新產生 `data\words.js` 與 `data\lexicon.js`，再把這兩個檔案上傳到 GitHub 即可。

## 單字包格式

與 Python 版相同，見上一層的 README.md「單字包格式」。
