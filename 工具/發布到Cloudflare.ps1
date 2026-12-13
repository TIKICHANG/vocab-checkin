# 把網頁版發布到 Cloudflare Pages（只上傳網站需要的檔案，不含 .git、工具、README）
# 用法：在「網頁版\工具」資料夾執行  .\發布到Cloudflare.ps1
# 第一次使用前要先登入：npx --yes wrangler@4 login
param(
  [string]$Project = 'vocab-checkin-k7q2xm'
)
$ErrorActionPreference = 'Stop'
$web = Split-Path -Parent $PSScriptRoot
$out = Join-Path $env:TEMP 'vocab-checkin-cf-deploy'
if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory $out | Out-Null
foreach ($f in 'index.html', 'app.js', 'backend.js', 'style.css', 'robots.txt') {
  Copy-Item (Join-Path $web $f) $out
}
Copy-Item (Join-Path $web 'data') $out -Recurse
# Cloudflare Pages 支援 _headers：整站加上不被搜尋引擎收錄、不洩漏來源網址
Set-Content (Join-Path $out '_headers') "/*`n  X-Robots-Tag: noindex, nofollow`n  Referrer-Policy: no-referrer`n" -Encoding ascii -NoNewline
# Wrangler 會把一般警告寫到錯誤輸出，這裡不能當成失敗
$ErrorActionPreference = 'Continue'
npx --yes wrangler@4 pages deploy $out --project-name $Project --branch main --commit-dirty=true
