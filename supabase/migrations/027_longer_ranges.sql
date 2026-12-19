-- =====================================================================
-- 027：網站開放「30 天」和「1 年」的時間範圍
--
-- 為什麼要改資料庫：
--   以前網站最長只看 7 天，每個機組都用每 10 分鐘的原始紀錄。
--   30 天、1 年如果也用 10 分鐘的紀錄，資料量太大（1 年 × 52 個機組 ≈ 270 萬筆），
--   網站讀不動、也會超過資料庫的時間限制。所以改成：
--     總覽頁、能源類型頁的大圖：30 天用每小時平均、1 年用每日平均（api_category_series 本來就支援）
--     機組表、機組頁：30 天和 1 年都用每日平均（直接讀已經算好的 daily_unit_stats）
--   機組不用每小時：每小時平均要從 readings 讀出分散在硬碟各處的紀錄，
--   一個機組 30 天就要 2 秒以上，52 個機組要 4 秒以上，超過網站的 3 秒限制；
--   每日平均讀已經算好的表，52 個機組 1 年也只要約 0.2 秒。
--
-- 這份檔案做四件事：
--   1. daily_unit_stats 多兩個欄位：當天最常見的狀態、最常見的備註
--      （機組表的狀態色帶在「1 年」時一天畫一格，需要知道那天主要是什麼狀態）
--   2. refresh_daily_stats 順便算這兩個欄位，並把已經有的每一天重算一次
--   3. api_unit_series 多一個參數 p_bucket（'10min' 或 'day'），舊的呼叫方式照常可用
--   4. api_daily 查一整個分類時，最多天數從 62 天放寬到 370 天
--
-- 不會刪除任何原始資料。daily_unit_stats 本來就是「算出來、可以隨時重算」的表。
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. daily_unit_stats 新增兩個欄位
-- ---------------------------------------------------------------------
alter table daily_unit_stats add column if not exists main_status_id smallint;   -- 當天最常見的狀態（對應 statuses.id）
alter table daily_unit_stats add column if not exists main_remark    text;       -- 當天最常見的備註（沒有備註是空字串）


-- ---------------------------------------------------------------------
-- 2. refresh_daily_stats：和 004 一樣，只多算上面兩個欄位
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
         mode() within group (order by d.status_id),             -- 出現最多次的狀態
         mode() within group (order by coalesce(d.remark, ''))   -- 出現最多次的備註
    from day_rows d
    left join flagged_counts f on f.unit_id = d.unit_id
   group by d.unit_id, f.remarks;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke execute on function refresh_daily_stats(date) from public, anon, authenticated;
grant  execute on function refresh_daily_stats(date) to service_role;

-- 把目前已經有資料的每一天重算一次，補上新欄位
select refresh_daily_stats(d)
  from (select distinct (observed_at at time zone 'Asia/Taipei')::date as d from readings) days
 order by d;


-- ---------------------------------------------------------------------
-- 3. api_unit_series(開始, 結束, 分類, 機組, 粒度)
--    粒度：'10min'（最多 8 天，和以前一樣）
--          'day'  （最多 367 天，讀 daily_unit_stats）
--    時間點和 api_category_series 用同一套切法，所以分類圖和機組表的時間會對齊。
-- ---------------------------------------------------------------------
drop function if exists api_unit_series(timestamptz, timestamptz, smallint, smallint);

create or replace function api_unit_series(
  p_from        timestamptz,
  p_to          timestamptz,
  p_category_id smallint default null,
  p_unit_id     smallint default null,
  p_bucket      text default '10min')
returns jsonb
language plpgsql stable
security definer
set search_path = public
set timezone = 'Asia/Taipei'
as $$
declare
  v_max interval := case p_bucket when '10min' then interval '8 days'
                                  when 'day'   then interval '367 days' end;
  v_result jsonb;
begin
  if p_category_id is null and p_unit_id is null then
    raise exception 'p_category_id 和 p_unit_id 至少要給一個';
  end if;
  if v_max is null then
    raise exception 'p_bucket 必須是 10min 或 day';
  end if;
  if p_to - p_from > v_max then
    raise exception '時間範圍太長：% 最多 %', p_bucket, v_max;
  end if;

  -- 用 execute 執行：每次都依實際的參數規劃查詢，資料庫才知道只要跑其中一段（10 分鐘／每天），
  -- 不用為兩段都準備。
  execute $q$
  with t as (
      select distinct case $5 when '10min' then observed_at
                                    else              date_trunc('day', observed_at) end as t
        from category_readings
       where observed_at >= $1 and observed_at < $2
    ),
    picked as (
      select id from units
       where ($3 is null or category_id = $3)
         and ($4 is null or id = $4)
    ),
    -- 每 10 分鐘：原始紀錄（和 024 一樣，先只取這段時間、這些機組）
    -- 每天：直接讀 daily_unit_stats（平均發電量 = 當天發電量 ÷ 24 小時）
    r as (
      select unit_id, observed_at as t, output_mw::float8 as output_mw, status_id, coalesce(remark, '') as remark
        from readings
       where $5 = '10min'
         and observed_at >= $1 and observed_at < $2
         and unit_id in (select id from picked)
      union all
      select unit_id, day::timestamptz,
             round((generation_kwh / 24000)::numeric, 2)::float8,
             main_status_id, coalesce(main_remark, '')
        from daily_unit_stats
       where $5 = 'day'
         and day >= $1::date and day < $2::date + 1
         and day::timestamptz < $2
         and unit_id in (select id from picked)
    )
    select jsonb_build_object(
      'bucket', $5,
      'times', coalesce((select jsonb_agg(t order by t) from t), '[]'::jsonb),
      'units', coalesce((
        select jsonb_object_agg(unit_id, s) from (
          select p.id as unit_id,
                 jsonb_build_object(
                   'output', jsonb_agg(r.output_mw order by t.t),
                   'status', jsonb_agg(coalesce(r.status_id, 0) order by t.t),
                   'remark', jsonb_agg(coalesce(r.remark, '') order by t.t)) as s
            from picked p
           cross join t
            left join r on r.unit_id = p.id and r.t = t.t
           group by p.id) x), '{}'::jsonb)
    )
  $q$ into v_result using p_from, p_to, p_category_id, p_unit_id, p_bucket;
  return v_result;
end;
$$;

revoke execute on function api_unit_series(timestamptz, timestamptz, smallint, smallint, text) from public;
grant  execute on function api_unit_series(timestamptz, timestamptz, smallint, smallint, text) to anon, authenticated, service_role;


-- ---------------------------------------------------------------------
-- 4. api_daily：查一整個分類時，最多 370 天（以前 62 天）
--    52 個機組 × 370 天 ≈ 1.9 萬筆，網站讀得動。指定單一機組時仍是最多 5 年。
-- ---------------------------------------------------------------------
create or replace function api_daily(
  p_from        date,
  p_to          date,
  p_category_id smallint default null,
  p_unit_id     smallint default null)
returns jsonb
language plpgsql stable
security definer
set search_path = public
set timezone = 'Asia/Taipei'
as $$
begin
  if p_to - p_from > (case when p_unit_id is null then 370 else 1830 end) then
    raise exception '日期範圍太長';
  end if;

  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'day', d.day, 'unit_id', d.unit_id,
             'generation_kwh', round(d.generation_kwh::numeric),
             'capacity_factor', round(d.capacity_factor::numeric, 4),
             'capacity_mw', d.capacity_mw,
             'intervals_present', d.intervals_present,
             'flagged_remarks', d.flagged_remarks) order by d.day, d.unit_id)
      from daily_unit_stats d
      join units u on u.id = d.unit_id
     where d.day >= p_from and d.day <= p_to
       and (p_category_id is null or u.category_id = p_category_id)
       and (p_unit_id is null or d.unit_id = p_unit_id)), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------
-- 檢查：今天的 daily_unit_stats 有沒有算出新欄位
-- ---------------------------------------------------------------------
select day, count(*) as 機組數, count(main_status_id) as 有主要狀態
  from daily_unit_stats group by day order by day desc limit 3;
