-- =====================================================================
-- 028：讓舊的每 10 分鐘原始紀錄可以「備份到 GitHub 後再從資料庫刪掉」
--
-- 為什麼：資料庫免費方案上限 500 MB，readings 每天多約 3.6 MB，2027 年 3 月左右會滿。
-- 做法（方案 B）：
--   - 每天由 GitHub Actions（.github/workflows/archive.yml、archive_readings.py）
--     把 7 天前以前、還沒備份的日子，一天存成一個壓縮檔：site/data/readings/年/日期.csv.gz
--   - 確認檔案已經存進 GitHub 之後，才刪掉資料庫裡 60 天前以前的 readings。
--   - category_readings（各能源每 10 分鐘加總）和 daily_unit_stats（每日彙總）**全部保留**，
--     網站的圖表、30 天、1 年都照常可用。
--
-- 這份檔案做三件事：
--   1. archive_delete_day(日期, 應有筆數)：刪掉某一天的 readings。
--      資料庫裡的筆數要和備份檔一樣才刪，不一樣就不刪（代表備份之後資料又變了，要重新備份）。
--   2. refresh_category_readings：只重算資料庫裡還有原始紀錄的時間，
--      不然「select refresh_category_readings();」會把已刪掉原始紀錄的日子的加總也清空。
--   3. refresh_daily_stats：那一天已經沒有原始紀錄時，什麼都不做（保留原本的每日彙總）。
--
-- 這份檔案本身不刪任何資料。
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. archive_delete_day：備份完成後刪掉某一天（台灣時間）的 readings
--    只給 service_role（GitHub Actions 用的 secret 金鑰）呼叫。
--    回傳刪了幾筆；筆數對不上時回傳 -1，不刪。
-- ---------------------------------------------------------------------
create or replace function archive_delete_day(p_day date, p_expected bigint)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_start timestamptz := p_day::timestamp at time zone 'Asia/Taipei';
  v_end   timestamptz := (p_day + 1)::timestamp at time zone 'Asia/Taipei';
  v_count bigint;
begin
  -- 安全限制：只能刪 60 天前以前的日子，最近的資料一定留在資料庫
  if p_day > (now() at time zone 'Asia/Taipei')::date - 60 then
    raise exception '% 還不到 60 天，不能刪', p_day;
  end if;

  select count(*) into v_count from readings where observed_at >= v_start and observed_at < v_end;
  if v_count = 0 then
    return 0;                       -- 已經刪過了
  end if;
  if v_count <> p_expected then
    return -1;                      -- 和備份檔的筆數不一樣：不刪，等下次重新備份
  end if;

  delete from readings where observed_at >= v_start and observed_at < v_end;
  return v_count;
end;
$$;
revoke execute on function archive_delete_day(date, bigint) from public, anon, authenticated;
grant  execute on function archive_delete_day(date, bigint) to service_role;


-- ---------------------------------------------------------------------
-- 2. refresh_category_readings：開始時間不早於資料庫裡第一筆原始紀錄
--    （其餘和 005 一樣）
-- ---------------------------------------------------------------------
create or replace function refresh_category_readings(
  p_from timestamptz default '-infinity',
  p_to   timestamptz default 'infinity')
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count int;
  v_first timestamptz := (select min(observed_at) from readings);
begin
  if v_first is null then
    return 0;                       -- 資料庫裡沒有原始紀錄，不要清掉任何加總
  end if;
  -- 舊的日子原始紀錄已經備份到 GitHub、從資料庫刪掉了，那些日子的加總要保留
  p_from := greatest(p_from, v_first);

  delete from category_readings where observed_at >= p_from and observed_at <= p_to;

  insert into category_readings (observed_at, category_id, output_mw, capacity_mw, capacity_factor, unit_count)
  select e.observed_at,
         u.category_id,
         sum(coalesce(e.output_mw, 0)),
         sum(e.capacity_mw),
         sum(e.capacity_factor * e.capacity_mw) filter (where e.capacity_factor is not null)
           / nullif(sum(e.capacity_mw) filter (where e.capacity_factor is not null), 0),
         count(*)
    from readings_evaluated e
    join units u on u.id = e.unit_id
   where e.observed_at >= p_from and e.observed_at <= p_to
     and u.category_id is not null
   group by e.observed_at, u.category_id;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function refresh_category_readings(timestamptz, timestamptz) from public, anon, authenticated;
grant  execute on function refresh_category_readings(timestamptz, timestamptz) to service_role;


-- ---------------------------------------------------------------------
-- 3. refresh_daily_stats：那一天沒有原始紀錄時不動（其餘和 027 一樣）
-- ---------------------------------------------------------------------
create or replace function refresh_daily_stats(p_day date)
returns int
language plpgsql
set search_path = public
as $$
declare
  v_start timestamptz := p_day::timestamp at time zone 'Asia/Taipei';
  v_end   timestamptz := (p_day + 1)::timestamp at time zone 'Asia/Taipei';
  v_count int;
begin
  -- 原始紀錄已經備份、刪掉的日子：保留原本的每日彙總，不要清空
  if not exists (select 1 from readings where observed_at >= v_start and observed_at < v_end) then
    return 0;
  end if;

  delete from daily_unit_stats where day = p_day;

  with day_rows as (
    select * from readings_evaluated
     where observed_at >= v_start and observed_at < v_end
  ),
  flagged_counts as (
    select unit_id, jsonb_object_agg(remark, n) as remarks
      from (select unit_id, remark, count(*) as n
              from day_rows where flagged
             group by unit_id, remark) x
     group by unit_id
  )
  insert into daily_unit_stats
        (day, unit_id, generation_kwh, capacity_factor, capacity_mw,
         intervals_present, intervals_valid, completeness, flagged_remarks,
         main_status_id, main_remark)
  select p_day,
         d.unit_id,
         avg(d.output_mw::float8) * 24 * 1000,
         avg(d.capacity_factor),
         (array_agg(d.capacity_mw order by d.observed_at desc))[1],
         count(*),
         count(d.capacity_factor),
         count(*) / 144.0,
         coalesce(f.remarks, '{}'::jsonb),
         mode() within group (order by d.status_id),
         mode() within group (order by coalesce(d.remark, ''))
    from day_rows d
    left join flagged_counts f on f.unit_id = d.unit_id
   group by d.unit_id, f.remarks;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function refresh_daily_stats(date) from public, anon, authenticated;
grant  execute on function refresh_daily_stats(date) to service_role;
