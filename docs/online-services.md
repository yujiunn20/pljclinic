# 線上服務入口

- 前台：`/online-services`；首頁快捷入口、選單與首頁推薦。
- 後台：`/admin/online-services`；新增、修改、排序、上下架、刪除、首頁推薦、新分頁。
- SQLite 自動新增 online_services 表；第一次遷移建立兩個未上架草稿，不會在重啟時重建已刪除的項目。
- 將減重個案登入的公開 HTTPS 網址（weight_web 的 /login）與疫苗服務（/flu）各自填入後台並上架。不要填入 LAN 或 Tailscale 位址。未驗證實際部署網址，因此預設不填網址。
- 不需修改 weight_web 或搬移病患資料。上下架僅控制官網連結可見性，不會改變實際服務的開放或預約狀態。

## 更新及管理登入

先備份本機 data/clinic.db（及 SQLite sidecars，應先停止程式）及 public/images 等院內媒體，特別是從媒體移出 Git 前的版本更新時。

在 Windows CMD（專案資料夾）：
```bat
git pull origin main
copy .env.example .env
notepad .env
```

若 .env 已存在，不要覆蓋，直接編輯。設定 CLINIC_ADMIN_PASSWORD（允許短密碼，但建議使用至少 12 字元且未在其他網站使用的密碼），並設定 CLINIC_SESSION_SECRET（可用上方範例生成命令）。帳號預設 admin。未設定有效密碼時前台仍可啟動，後台拒絕登入。舊 Session 會失效。執行 start_clinic.bat（Node 20.6+），或以 node --env-file=.env app.js 啟動。若以工作排程器啟動，應指向該批次檔。

後台限直接 LAN / localhost / Tailscale 連線；拒絕含轉送標頭的請求，不再信任 X-Forwarded-For。Cloudflare Tunnel 額外建議在入口阻擋 /admin 和 /admin/*，並確認外網均得到拒絕。此更新未修改 weight_web 的外部存取判斷，應另行檢查。

## 驗證

`node --test scripts/verify-online-services.mjs`；並在本機測試新增、上下架、編輯、排序、首頁推薦、刪除及外網拒絕後台。
