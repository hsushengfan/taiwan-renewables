-- =====================================================================
-- 025：每天自動從 kiang/taipower_data 補台電漏更新的時間點（Edge Function backfill）
--
-- 為什麼：台電的開放資料檔偶爾會漏更新一次（整個 10 分鐘沒有資料）。
-- kiang/taipower_data 的公開存檔常常有這些時間點，但只保留 90 天，所以每天自動補。
-- 補到資料會寄信通知（沒補到不寄）。說明見 supabase/functions/backfill/index.ts。
--
-- 做了什麼：新增排程 backfill-daily，每天台灣時間 04:37 呼叫 Edge Function backfill。
--   pg_cron 的時間是 UTC，比台灣慢 8 小時：台灣 04:37 ＝ UTC 前一天 20:37。
--   網址和金鑰沿用 002 存在 Vault 的 project_url、anon_key（不用重新設定）。
--
-- 使用方式：
--   1. 先部署 Edge Function backfill（見 docs/supabase-setup.md 的「自動補漏掉的時間點」）。
--   2. 整份貼到 SQL Editor（下拉選單選 Database），按 Run。重複執行沒關係：同名的排程會被覆蓋。
-- =====================================================================

select cron.schedule(
  'backfill-daily',
  '37 20 * * *',
  $$
  select net.http_post(
    url     := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url')
               || '/functions/v1/backfill',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'Authorization', 'Bearer ' ||
                   (select decrypted_secret from vault.decrypted_secrets where name = 'anon_key')),
    body    := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
  $$
);

-- 檢查：應該看到 backfill-daily（37 20 * * *）
select jobname as 排程名稱, schedule as 時間_UTC, active as 啟用 from cron.job where jobname = 'backfill-daily';
