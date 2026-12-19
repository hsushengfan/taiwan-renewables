# 原始紀錄的備份（方案 B）

## 為什麼要備份

Supabase 免費方案的資料庫上限是 500 MB。每 10 分鐘的原始紀錄（`readings`）每天多約 3.6 MB，
2026-12 時已經 132 MB，照這個速度 2027 年 3 月左右會滿。

所以：

- **資料庫只留最近 60 天的原始紀錄**。
- 更舊的，**一天存成一個壓縮檔放在這個 repo**，跟著網站發布，任何人都能下載。
- 各能源每 10 分鐘的加總（`category_readings`）和每日彙總（`daily_unit_stats`）**全部留在資料庫**，
  所以網站的圖表、30 天、1 年都不受影響。

每 10 分鐘的資料**一筆都不會丟掉**，只是舊的換到 GitHub 存放。

## 檔案放在哪裡

| 檔案 | 內容 |
|---|---|
| `site/data/readings/2026/2026-11-13.csv.gz` | 某一天（台灣時間 00:00～23:50）全部機組的每 10 分鐘紀錄，gzip 壓縮的 CSV，約 100～150 KB |
| `site/data/readings/index.json` | 已經備份的日子：每一天幾筆、檔案多大。網站的下載清單和刪除步驟都看這份 |
| `site/data/units.csv` | 機組代號對照表（`id`、台電類型、名稱、英文名稱、網站分類） |
| `site/data/statuses.csv` | 狀態代號對照表 |

網站上的下載位置：關於頁最下面的「下載完整的每 10 分鐘資料」。
網址例如 `https://hsushengfan.github.io/taiwan-renewables/data/readings/2026/2026-11-13.csv.gz`。

CSV 的欄位：

| 欄位 | 意思 |
|---|---|
| `time_taipei` | 時間（台灣時間），例如 `2026-11-13 00:10` |
| `unit_id` | 機組代號，對照 `units.csv` |
| `output_mw` | 淨發電量（MW）。台電顯示「N/A」時是空的 |
| `capacity_mw` | 裝置容量（MW）。台電顯示「-」時是空的 |
| `status_id` | 狀態代號，對照 `statuses.csv`（備份當時的分類） |
| `remark` | 台電的備註原文 |

## 怎麼運作

GitHub Actions 的 `.github/workflows/archive.yml` 每天台灣時間 05:23 執行 `archive_readings.py`
（在補資料程式 backfill 04:37 之後）：

1. **備份**：7 天前以前、還沒備份的日子，存成檔案。等 7 天是為了讓補資料程式先把缺的點補完。
2. **存進 GitHub**：commit、push 到 main，再重新部署網站，新檔案就能下載。
3. **刪除**：資料庫裡 60 天前以前、而且已經備份的日子，呼叫資料庫的 `archive_delete_day` 刪掉。
   - 一定在第 2 步 push 成功後才做；push 失敗，這一步不會執行。
   - 資料庫的筆數要和備份檔一樣才刪。不一樣（代表備份後資料又變了），就不刪，
     把那一天從清單拿掉，下次重新備份再刪。這時 workflow 會顯示失敗，GitHub 會寄信通知。
   - 資料庫那邊也限制只能刪 60 天前以前的日子（`028_archive_old_readings.sql`）。

需要 GitHub repo 的 **Settings → Secrets and variables → Actions** 裡有：

- `SUPABASE_URL`：Supabase 專案網址
- `SUPABASE_SERVICE_KEY`：Supabase 的 secret 金鑰（**不能公開**，只放在 GitHub Secrets）

第一次執行建議在 Actions 分頁選「備份舊的原始紀錄」→ Run workflow，勾選「只備份、不刪資料庫」，
先檢查檔案沒問題。

## 要注意的限制

- **改機組分類、改備註分類規則**：只會影響資料庫裡還有原始紀錄的最近 60 天。
  更舊的日子，各能源加總和每日彙總維持原本算好的數字（資料庫的重算函式會自動跳過這些日子，不會把它們清空）。
  如果真的需要重算舊日子，要先把備份檔匯回 `readings`。
- **手動補資料**（Edge Function `backfill` 帶 `{"days": N}`）：N 不要超過 60，
  不然會把已刪掉的日子補回一部分，造成那一天的資料和備份檔不一致。
- **備份檔裡的 `status_id`** 是備份當時的分類。之後改分類規則，用 `remark`（原文）重新分類即可。

## 網站怎麼用備份檔（任選七天）

網站的「任選七天」開始日期在 50 天前以前時，機組表、機組頁會改讀備份檔（`site/js/archive.js`）：
下載那 7 天的 `.csv.gz`（約 1 MB），在瀏覽器裡解壓縮（`DecompressionStream("gzip")`），
整理成和資料庫 `api_unit_series` 一樣的格式。實測同一週從資料庫和從備份檔讀，下載的 CSV 完全一樣。
