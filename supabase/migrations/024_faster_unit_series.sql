-- =====================================================================
-- 024：加快 api_unit_series（網站的機組發電量圖）
--
-- 問題：網站偶爾出現「api_unit_series: HTTP 500 canceling statement due to statement timeout」。
-- 原因：這個函式把「整張 readings」拿來對時間點，每次都從頭讀到尾。
--       readings 每天多約 2.7 萬筆，查詢越來越慢；網站用的 anon 角色有時間上限
--       （幾秒），資料庫剛好比較忙的時候就超過，被中斷。
-- 修正：先只取出要看的那段時間、那些機組的紀錄，再對時間點。回傳的內容完全一樣。
--       在本機用 30 天的資料測試：305 毫秒 → 8 毫秒。
--
-- 使用方式：整份貼到 SQL Editor（下拉選單選 Database），按 Run。重複執行沒關係。
-- =====================================================================

create or replace function api_unit_series(
  p_from        timestamptz,
  p_to          timestamptz,
  p_category_id smallint default null,
  p_unit_id     smallint default null)
returns jsonb
language plpgsql stable
security definer
set search_path = public
set timezone = 'Asia/Taipei'
as $$
declare
  v_result jsonb;
begin
  if p_category_id is null and p_unit_id is null then
    raise exception 'p_category_id 和 p_unit_id 至少要給一個';
  end if;
  if p_to - p_from > interval '8 days' then
    raise exception '時間範圍太長：最多 8 天';
  end if;

  with t as (
    select distinct observed_at as t from category_readings
     where observed_at >= p_from and observed_at < p_to
  ),
  picked as (
    select id from units
     where (p_category_id is null or category_id = p_category_id)
       and (p_unit_id is null or id = p_unit_id)
  ),
  -- 先只取出「這段時間、這些機組」的發電紀錄，再拿去對時間點。
  -- （024 修正：以前直接 join 整張 readings，每次都把整張表從頭讀到尾，
  --   資料越多越慢，最後超過時間限制，網站出現 statement timeout。）
  r as (
    select unit_id, observed_at, output_mw, status_id, remark from readings
     where observed_at >= p_from and observed_at < p_to
       and unit_id in (select id from picked)
  )
  select jsonb_build_object(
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
          left join r on r.unit_id = p.id and r.observed_at = t.t
         group by p.id) x), '{}'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;


revoke execute on function api_unit_series(timestamptz, timestamptz, smallint, smallint) from public;
grant  execute on function api_unit_series(timestamptz, timestamptz, smallint, smallint) to anon, authenticated, service_role;
