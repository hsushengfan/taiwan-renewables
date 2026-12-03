-- =====================================================================
-- 023：Supabase 自己抓台電的排程，從每 3 分鐘改成每小時一次
--
-- 為什麼：2026-11-27 起台電擋掉國外的連線，Supabase（東京）抓不到，
-- 每 3 分鐘失敗一次只會塞滿失敗紀錄。現在改由 Google Cloud 台灣機房
-- 每 3 分鐘抓好再轉交給 collect（見 gcp/relay/、docs/gcp-relay-setup.md）。
--
-- 為什麼不整個關掉：留著每小時試一次，哪天台電解除封鎖，
-- collection_runs 會出現 source = 'supabase' 而且 ok = true 的紀錄，我們就知道了。
--
-- 想改回每 3 分鐘：把下面的 '5 * * * *' 換成 '*/3 * * * *' 再執行一次。
-- 使用方式：整份貼到 SQL Editor（下拉選單選 Database），按 Run。重複執行沒關係。
-- =====================================================================

select cron.alter_job(
  job_id   := (select jobid from cron.job where jobname = 'collect-taipower'),
  schedule := '5 * * * *'   -- 每小時的第 5 分鐘（UTC 和台灣時間的分鐘一樣）
);

-- 確認：schedule 應該顯示 5 * * * *
select jobname, schedule, active from cron.job where jobname = 'collect-taipower';
