# 專案規則

- **一律用繁體中文回覆使用者**（包括說明、總結、問題）。程式碼、指令、檔名維持原樣即可。使用者已多次要求，請不要切換成英文。

- **資料庫結構有改，就要同步更新 `docs/database.md`。**
  新增、刪除、修改資料表、欄位、view、函式或排程（`supabase/migrations/` 裡的任何變更），
  都要在同一次修改裡更新這份文件。
- 備註分類規則有兩份，要一起改：`capacity_factor.py` 的 `REMARK_RULES`
  和 `supabase/migrations/001_schema.sql` 的 `remark_rules`。
  改完執行 `python3 -m unittest tests/test_rules_match.py` 確認一致。
- 計算方法或假設有改，要同步更新 `docs/methodology.md`，以及網站的關於頁 `site/js/views/about.js`（中英文都要改）。
- 使用者是程式新手：文件和程式註解用簡單的中文說明理由。
- **收到新機組通知時**（使用者貼上通知信）：用一個新的 SQL 檔（`supabase/migrations/`）更新 `units.name_en`、
  需要時更新 `units.category_id`（離岸風場改成 11），然後 `select refresh_category_readings();`；
  同時更新 `docs/unit-names.md` 對照表。
  注意：資料庫只留最近 60 天的原始紀錄（`docs/archive.md`），改分類只會重算這 60 天；更舊的日子要先從備份檔匯回才能重算。
- **原始紀錄的備份**（`archive_readings.py`、`.github/workflows/archive.yml`）會刪資料庫裡的資料，修改前要先問使用者。
  手動補資料（backfill 的 `days`）不要超過 60 天。
- **網站的新功能都要能下載資料**：使用者希望每個圖表和表格都能下載成 CSV（所有頁面已經都有下載按鈕，用 `site/js/download.js` 的 `downloadButton`；之後新增的功能也要包含）。
- **PR 由 Claude 直接合併**：使用者希望不用自己按合併。開好 PR、檢查都通過後，直接用 `gh api` 合併，
  再確認「部署網站」成功。
- **SQL 由 Claude 直接執行**：`supabase/migrations/` 的新檔，用 Supabase 連接器（`apply_migration`）直接套用到資料庫，
  不用請使用者複製貼上。執行前先說明改了什麼、有什麼影響；刪除資料或難以復原的修改，要先問過使用者。執行後檢查結果並回報。
