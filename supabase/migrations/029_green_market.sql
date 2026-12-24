-- 029：綠電市場頁（買家排名、市場總覽、案場查詢）
--
-- 為什麼要做：
--   網站原本只從「賣方」看 T-REC（業者排名頁）。trec_direct_supply 裡其實也存了每一筆的買方，
--   但網站沒有用到。企業、媒體最常問的是「誰在買綠電、跟誰買、買多少」，所以新增三種頁面：
--     #buyers  買家排名（集團／公司）     #buyer-<名稱>  買家小檔案
--     #market  市場總覽（全市場逐年趨勢）
--     #cases   案場查詢（全部 T-REC 案場）  #case-<編號>  案場小檔案
--
-- 做了什麼：
--   1. trec_company_key(名稱)：把買方名稱整理成「公司」：
--        - 統一字元（NFKC）：T-REC 有些名稱用了長得像「工」的康熙部首字元，例如「矽品精密⼯業」
--        - 分公司、工廠併回母公司：「京元電子股份有限公司竹南分公司」→「京元電子股份有限公司」
--      888 個買方名稱 → 約 866 家公司（2026-12 的資料）。
--   2. trec_buyer_groups：人工整理的「集團」對照表（只收有公開資料可查證、而且買方名單裡有兩家以上的集團）。
--      每一列都要有出處網址和查證日期。沒有列在表裡的公司，集團就是它自己。
--   3. trec_case_units：T-REC 案場對到網站機組頁（只收名稱清楚對得上的大型風場）。
--   4. 給網站讀的函式：api_buyers()、api_buyer(名稱)、api_market()、api_cases(...)、api_case(編號)。
--      全部即時從 T-REC 資料表算（每月 15 日 trec-sync 更新後自動反映），不需要另外排程。
--
-- 不會影響：trec-sync 的抓取與驗算、業者排名頁、其他頁面。只新增，不修改、不刪除任何資料。

-- ---------------------------------------------------------------------
-- 1. 買方名稱 → 公司
-- ---------------------------------------------------------------------
create or replace function trec_company_key(p_name text)
returns text
language sql immutable
set search_path = public
as $$
  select regexp_replace(btrim(normalize(coalesce(p_name, ''), NFKC)),
                        '^(.*?有限公司)(.+(分公司|分廠|廠|營業處|事業部))$', '\1');
$$;

-- ---------------------------------------------------------------------
-- 2. 集團對照表（人工整理，出處見 source_url）
-- ---------------------------------------------------------------------
create table if not exists trec_buyer_groups (
  company_key  text primary key,      -- trec_company_key() 整理後的公司名稱
  group_zh     text not null,         -- 集團名稱（中文）
  group_en     text,                  -- 集團名稱（英文）
  relation_zh  text,                  -- 和集團的關係，例如「日月光半導體持股 100% 的子公司」
  source_url   text not null,         -- 出處（年報、合併財報、公開資訊觀測站公告、金管會資料）
  checked_on   date not null          -- 查證日期
);
alter table trec_buyer_groups enable row level security;
revoke all on trec_buyer_groups from anon, authenticated;

insert into trec_buyer_groups (company_key, group_zh, group_en, relation_zh, source_url, checked_on) values
  ('台灣積體電路製造股份有限公司', '台積電', 'TSMC', '母公司', 'https://investor.tsmc.com/static/annualReports/2024/chinese/pdf/2024_tsmc_ar_c_ch8.pdf', '2026-12-24'),
  ('采鈺科技股份有限公司', '台積電', 'TSMC', '台積公司持股約 67% 的子公司（2024 年報關係企業資料）', 'https://investor.tsmc.com/static/annualReports/2024/chinese/pdf/2024_tsmc_ar_c_ch8.pdf', '2026-12-24'),
  ('日月光半導體製造股份有限公司', '日月光投控', 'ASE Technology Holding', '日月光投控的子公司', 'https://tw.finance.yahoo.com/quote/3711.TW/announcement', '2026-12-24'),
  ('矽品精密工業股份有限公司', '日月光投控', 'ASE Technology Holding', '日月光投控的子公司（公開資訊觀測站「代子公司矽品精密工業」公告）', 'https://tw.finance.yahoo.com/quote/3711.TW/announcement', '2026-12-24'),
  ('台灣福雷電子股份有限公司', '日月光投控', 'ASE Technology Holding', '日月光半導體直接持股 100% 的子公司（公開資訊觀測站公告）', 'https://today.line.me/tw/v3/article/qoKwGlG', '2026-12-24'),
  ('台達電子工業股份有限公司', '台達電', 'Delta Electronics', '母公司', 'https://filecenter.deltaww.com/ir/download/financial_report/Q42024_chi_Consolidated%20Financial%20Report.pdf', '2026-12-24'),
  ('乾坤科技股份有限公司', '台達電', 'Delta Electronics', '台達電持股 100% 的子公司（113 年度合併財報）', 'https://filecenter.deltaww.com/ir/download/financial_report/Q42024_chi_Consolidated%20Financial%20Report.pdf', '2026-12-24'),
  ('晶睿通訊股份有限公司', '台達電', 'Delta Electronics', '台達電持股 56.75% 的子公司（113 年度合併財報）', 'https://filecenter.deltaww.com/ir/download/financial_report/Q42024_chi_Consolidated%20Financial%20Report.pdf', '2026-12-24'),
  ('台灣大哥大股份有限公司', '台灣大哥大', 'Taiwan Mobile', '母公司', 'https://tw.stock.yahoo.com/news/%E5%85%AC%E5%91%8A-%E5%8F%B0%E7%81%A3%E5%A4%A7%E5%8F%96%E5%BE%97%E5%8F%B0%E7%81%A3%E5%9B%BA%E7%B6%B2-%E8%82%A1-%E5%85%AC%E5%8F%B8-%E7%AD%86%E4%BD%BF%E7%94%A8%E6%AC%8A%E8%B3%87%E7%94%A2-084636096.html', '2026-12-24'),
  ('台灣固網股份有限公司', '台灣大哥大', 'Taiwan Mobile', '台灣大哥大的子公司（公開資訊觀測站公告）', 'https://tw.stock.yahoo.com/news/%E5%85%AC%E5%91%8A-%E5%8F%B0%E7%81%A3%E5%A4%A7%E5%8F%96%E5%BE%97%E5%8F%B0%E7%81%A3%E5%9B%BA%E7%B6%B2-%E8%82%A1-%E5%85%AC%E5%8F%B8-%E7%AD%86%E4%BD%BF%E7%94%A8%E6%AC%8A%E8%B3%87%E7%94%A2-084636096.html', '2026-12-24'),
  ('中國鋼鐵股份有限公司', '中鋼', 'China Steel', '母公司', 'https://tw.stock.yahoo.com/quote/2002.TW/announcement', '2026-12-24'),
  ('中龍鋼鐵股份有限公司', '中鋼', 'China Steel', '中鋼的子公司（公開資訊觀測站「代子公司中龍鋼鐵」公告）', 'https://tw.stock.yahoo.com/quote/2002.TW/announcement', '2026-12-24'),
  ('中鴻鋼鐵股份有限公司', '中鋼', 'China Steel', '中鋼的子公司（中鋼公司沿革）', 'https://www.nstock.tw/%E4%B8%AD%E9%8B%BC%E5%81%9A%E4%BB%80%E9%BA%BC.html', '2026-12-24'),
  ('中聯資源股份有限公司', '中鋼', 'China Steel', '中鋼的子公司（中鋼公司沿革）', 'https://www.nstock.tw/%E4%B8%AD%E9%8B%BC%E5%81%9A%E4%BB%80%E9%BA%BC.html', '2026-12-24'),
  ('國泰人壽保險股份有限公司', '國泰金控', 'Cathay Financial Holdings', '國泰金控的子公司（金管會金控公司設立情形表）', 'https://www.fsc.gov.tw/ch/home.jsp?id=562&parentpath=0%2C8%2C561', '2026-12-24'),
  ('國泰世華商業銀行股份有限公司', '國泰金控', 'Cathay Financial Holdings', '國泰金控的子公司（金管會金控公司設立情形表）', 'https://www.fsc.gov.tw/ch/home.jsp?id=562&parentpath=0%2C8%2C561', '2026-12-24'),
  ('台北富邦商業銀行股份有限公司', '富邦金控', 'Fubon Financial Holdings', '富邦金控的子公司（金管會金控公司設立情形表）', 'https://www.fsc.gov.tw/ch/home.jsp?id=562&parentpath=0%2C8%2C561', '2026-12-24'),
  ('富邦人壽保險股份有限公司', '富邦金控', 'Fubon Financial Holdings', '富邦金控的子公司（金管會金控公司設立情形表）', 'https://www.fsc.gov.tw/ch/home.jsp?id=562&parentpath=0%2C8%2C561', '2026-12-24'),
  ('凱基證券股份有限公司', '凱基金控', 'KGI Financial Holding', '凱基金控的子公司（金管會金控公司設立情形表）', 'https://www.fsc.gov.tw/ch/home.jsp?id=562&parentpath=0%2C8%2C561', '2026-12-24'),
  ('凱基人壽保險股份有限公司', '凱基金控', 'KGI Financial Holding', '凱基金控的子公司（金管會金控公司設立情形表）', 'https://www.fsc.gov.tw/ch/home.jsp?id=562&parentpath=0%2C8%2C561', '2026-12-24')
on conflict (company_key) do update
  set group_zh = excluded.group_zh, group_en = excluded.group_en, relation_zh = excluded.relation_zh,
      source_url = excluded.source_url, checked_on = excluded.checked_on;

-- ---------------------------------------------------------------------
-- 3. 案場 → 網站機組頁（只收名稱清楚對得上的；台電的機組常把好幾個站合在一起，那種不對）
-- ---------------------------------------------------------------------
create table if not exists trec_case_units (
  case_id  int primary key,           -- T-REC 案場編號
  unit_id  int not null references units(id),
  note_zh  text                       -- 對應依據
);
alter table trec_case_units enable row level security;
revoke all on trec_case_units from anon, authenticated;

insert into trec_case_units (case_id, unit_id, note_zh) values
  (9033, 176, '大彰化西北離岸風場＝台電機組「沃四風」（Greater Changhua 4）'),
  (385,  185, '台電離岸風力第一期＝台電機組「離岸一期」'),
  (161,  188, '鹿威彰濱風場＝台電機組「鹿威彰濱」'),
  (389,  167, '創維風場＝台電機組「創維風」'),
  (158,  182, '台汽電大鵬風力發電廠＝台電機組「苗栗大鵬」'),
  (883,  172, '新源風場＝台電機組「新源崙背」'),
  (9081, 183, '觀園風力發電站＝台電機組「觀園」'),
  (9080, 169, '四湖風力發電站＝台電機組「四湖」'),
  (9061, 168, '台中港風力發電站＝台電機組「台中港」')
on conflict (case_id) do update set unit_id = excluded.unit_id, note_zh = excluded.note_zh;

-- ---------------------------------------------------------------------
-- 4. 每一筆買賣（直轉供＋自用發電設備的憑證），加上整理後的公司和集團
--    kind：'direct' 直轉供（綠電和憑證一起買）｜'self' 自用發電設備的憑證（只買憑證）
-- ---------------------------------------------------------------------
create or replace view trec_buyer_trades as
  select 'direct'::text as kind, d.year, d.buyer_name, trec_company_key(d.buyer_name) as company,
         d.seller_name, d.case_id, d.case_name, d.owner, d.energy, d.parallel_type, d.power_mwh
    from trec_direct_supply d
  union all
  select 'self', s.year, s.buyer_name, trec_company_key(s.buyer_name),
         s.seller_name, null, s.case_name, null, s.energy, null, s.power_mwh
    from trec_self_use_trades s;
revoke all on trec_buyer_trades from anon, authenticated;

create or replace view trec_buyer_trades_g as
  select t.*, coalesce(g.group_zh, t.company) as grp, g.group_en
    from trec_buyer_trades t left join trec_buyer_groups g on g.company_key = t.company;
revoke all on trec_buyer_trades_g from anon, authenticated;

-- ---------------------------------------------------------------------
-- 5. api_buyers()：買家排名頁
--   companies：每一家公司（含集團名稱）逐年的直轉供量、自用憑證量、能源別
--   groups：兩家以上公司的集團（賣方家數、案場數要去重複，只能在資料庫算）
-- ---------------------------------------------------------------------
create or replace function api_buyers()
returns jsonb
language sql stable
security definer
set search_path = public
as $$
  with t as (select * from trec_buyer_trades_g),
  co as (
    select company, max(grp) as grp, max(group_en) as group_en,
           round(sum(power_mwh) filter (where kind = 'direct'), 3) as direct_mwh,
           round(sum(power_mwh) filter (where kind = 'self'), 3) as self_mwh,
           count(distinct seller_name) filter (where kind = 'direct') as sellers,
           count(distinct case_id) filter (where kind = 'direct') as cases,
           min(year) as first_year
      from t group by company
  ),
  co_year as (
    select company, jsonb_object_agg(year, mwh) as by_year
      from (select company, year, round(sum(power_mwh), 3) as mwh from t where kind = 'direct' group by 1, 2) x
     group by company
  ),
  co_energy as (
    select company, jsonb_object_agg(energy, mwh) as by_energy
      from (select company, coalesce(energy, '其他') as energy, round(sum(power_mwh), 3) as mwh from t where kind = 'direct' group by 1, 2) x
     group by company
  ),
  gr as (
    select grp, count(distinct company) as members,
           count(distinct seller_name) filter (where kind = 'direct') as sellers,
           count(distinct case_id) filter (where kind = 'direct') as cases
      from t group by grp having count(distinct company) > 1
  )
  select jsonb_build_object(
    'as_of', (select as_of from trec_year_totals order by year desc limit 1),
    'years', coalesce((select jsonb_agg(year order by year) from trec_year_totals), '[]'::jsonb),
    'direct_by_year', coalesce((select jsonb_object_agg(year, direct_published) from trec_year_totals), '{}'::jsonb),
    'companies', coalesce((select jsonb_agg(jsonb_build_object(
        'name', co.company, 'group', co.grp, 'group_en', co.group_en,
        'direct_mwh', co.direct_mwh, 'self_mwh', co.self_mwh, 'sellers', co.sellers, 'cases', co.cases,
        'first_year', co.first_year, 'by_year', coalesce(y.by_year, '{}'::jsonb), 'by_energy', coalesce(e.by_energy, '{}'::jsonb))
        order by co.direct_mwh desc nulls last, co.company)
        from co left join co_year y using (company) left join co_energy e using (company)), '[]'::jsonb),
    'groups', coalesce((select jsonb_agg(to_jsonb(gr)) from gr), '[]'::jsonb),
    'group_sources', coalesce((select jsonb_agg(to_jsonb(g) order by g.group_zh, g.company_key) from trec_buyer_groups g), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------
-- 6. api_buyer(名稱)：一個買家（集團名稱或公司名稱）的小檔案；找不到是 null
-- ---------------------------------------------------------------------
create or replace function api_buyer(p_name text)
returns jsonb
language sql stable
security definer
set search_path = public
as $$
  with t as (select * from trec_buyer_trades_g where grp = p_name or company = p_name),
  d as (select * from t where kind = 'direct')
  select case when not exists (select 1 from t) then null else jsonb_build_object(
    'as_of', (select as_of from trec_year_totals order by year desc limit 1),
    'years', coalesce((select jsonb_agg(year order by year) from trec_year_totals), '[]'::jsonb),
    'name', p_name,
    'is_group', exists (select 1 from trec_buyer_groups where group_zh = p_name),
    'group', (select max(grp) from t),
    'group_en', (select max(group_en) from t),
    'members', coalesce((select jsonb_agg(x order by x.direct_mwh desc nulls last) from (
        select t.company as name, round(sum(power_mwh) filter (where kind = 'direct'), 3) as direct_mwh,
               round(sum(power_mwh) filter (where kind = 'self'), 3) as self_mwh,
               (select relation_zh from trec_buyer_groups g where g.company_key = t.company) as relation,
               (select source_url from trec_buyer_groups g where g.company_key = t.company) as source_url,
               (select jsonb_agg(distinct buyer_name) from t t2 where t2.company = t.company) as raw_names
          from t group by t.company) x), '[]'::jsonb),
    'by_year', coalesce((select jsonb_agg(x order by x.year) from (
        select y.year,
               (select round(sum(power_mwh), 3) from d where d.year = y.year) as direct_mwh,
               (select round(sum(power_mwh), 3) from t where t.kind = 'self' and t.year = y.year) as self_mwh,
               (select jsonb_object_agg(e, mwh) from (select coalesce(energy, '其他') as e, round(sum(power_mwh), 3) as mwh from d where d.year = y.year group by 1) z) as by_energy,
               (select jsonb_object_agg(p, mwh) from (select coalesce(parallel_type, '—') as p, round(sum(power_mwh), 3) as mwh from d where d.year = y.year group by 1) z) as by_type,
               y.direct_published as market_mwh
          from trec_year_totals y) x), '[]'::jsonb),
    'sellers', coalesce((select jsonb_agg(x order by x.mwh desc) from (
        select d.seller_name, (select id from companies c where c.name_zh = d.seller_name and c.role in ('retailer', 'generator')) as company_id,
               round(sum(power_mwh), 3) as mwh, count(distinct case_id) as cases, min(year) as first_year, max(year) as last_year,
               (select jsonb_agg(distinct coalesce(energy, '其他')) from d d2 where d2.seller_name = d.seller_name) as energies
          from d group by d.seller_name) x), '[]'::jsonb),
    'cases', coalesce((select jsonb_agg(x order by x.mwh desc) from (
        select d.case_id, max(d.case_name) as case_name, max(d.owner) as owner, max(d.energy) as energy,
               round(sum(power_mwh), 3) as mwh, min(year) as first_year, max(year) as last_year
          from d group by d.case_id order by sum(power_mwh) desc limit 200) x), '[]'::jsonb),
    'case_count', (select count(distinct case_id) from d)
  ) end;
$$;

-- ---------------------------------------------------------------------
-- 7. api_market()：市場總覽頁
-- ---------------------------------------------------------------------
create or replace function api_market()
returns jsonb
language sql stable
security definer
set search_path = public
as $$
  with g as (
    select year, grp, sum(power_mwh) as mwh from trec_buyer_trades_g where kind = 'direct' group by year, grp
  ),
  ranked as (
    select year, grp, mwh, row_number() over (partition by year order by mwh desc) as rk,
           sum(mwh) over (partition by year) as total
      from g
  ),
  cum as (
    select grp, sum(mwh) as mwh, row_number() over (order by sum(mwh) desc) as rk, sum(sum(mwh)) over () as total
      from g group by grp
  )
  select jsonb_build_object(
    'as_of', (select as_of from trec_year_totals order by year desc limit 1),
    'years', coalesce((select jsonb_agg(year order by year) from trec_year_totals), '[]'::jsonb),
    'totals', coalesce((select jsonb_agg(jsonb_build_object(
        'year', year, 'as_of', as_of, 'issued_mwh', cert_published, 'direct_mwh', direct_published,
        'self_mwh', self_published, 'remaining_mwh', remaining_sum) order by year) from trec_year_totals), '[]'::jsonb),
    'issued_by_energy', coalesce((select jsonb_agg(x order by x.year, x.issued_mwh desc) from (
        select year, coalesce(energy, '其他') as energy, count(*) as cases, round(sum(capacity_kw)) as capacity_kw, round(sum(issued_mwh), 3) as issued_mwh
          from trec_certificates group by 1, 2) x), '[]'::jsonb),
    'direct_by_type', coalesce((select jsonb_agg(x order by x.year, x.mwh desc) from (
        select year, coalesce(parallel_type, '—') as parallel_type, round(sum(power_mwh), 3) as mwh, count(*) as rows
          from trec_direct_supply group by 1, 2) x), '[]'::jsonb),
    'direct_by_energy', coalesce((select jsonb_agg(x order by x.year, x.mwh desc) from (
        select year, coalesce(energy, '其他') as energy, round(sum(power_mwh), 3) as mwh
          from trec_direct_supply group by 1, 2) x), '[]'::jsonb),
    'participants', coalesce((select jsonb_agg(x order by x.year) from (
        select year,
               count(distinct trec_company_key(buyer_name)) as buyers,
               count(distinct seller_name) as sellers,
               count(distinct case_id) as cases
          from trec_direct_supply group by year) x), '[]'::jsonb),
    'concentration', coalesce((select jsonb_agg(x order by x.year) from (
        select year,
               max(grp) filter (where rk = 1) as top1_name,
               round(sum(mwh) filter (where rk = 1) / max(total), 4) as top1_share,
               round(sum(mwh) filter (where rk <= 5) / max(total), 4) as top5_share,
               round(sum(mwh) filter (where rk <= 10) / max(total), 4) as top10_share,
               count(*) as groups
          from ranked group by year) x), '[]'::jsonb),
    'concentration_cum', (select jsonb_build_object(
        'top1_name', max(grp) filter (where rk = 1),
        'top1_share', round(sum(mwh) filter (where rk = 1) / max(total), 4),
        'top5_share', round(sum(mwh) filter (where rk <= 5) / max(total), 4),
        'top10_share', round(sum(mwh) filter (where rk <= 10) / max(total), 4),
        'groups', count(*)) from cum),
    'top_buyers', coalesce((select jsonb_agg(jsonb_build_object('year', year, 'name', grp, 'mwh', round(mwh, 3), 'share', round(mwh / total, 4), 'rank', rk) order by year, rk)
        from ranked where rk <= 10), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------
-- 8. api_cases(...)：案場查詢頁（在資料庫裡篩選、排序、分頁，網站一次只拿一頁）
--   p_q：案場名稱或憑證持有人的關鍵字｜p_energy：能源別（null＝全部）
--   p_sort：issued | capacity | buyers | last_year｜p_desc：大到小｜p_limit、p_offset：分頁
--   p_all：true 時不分頁（下載 CSV 用）
-- ---------------------------------------------------------------------
create or replace function api_cases(p_q text default null, p_energy text default null, p_sort text default 'issued',
                                     p_desc boolean default true, p_limit int default 50, p_offset int default 0, p_all boolean default false)
returns jsonb
language sql stable
security definer
set search_path = public
as $$
  with latest as (
    select distinct on (case_id) case_id, case_name, holder_name, energy, capacity_kw, year as last_year
      from trec_certificates order by case_id, year desc
  ),
  sums as (
    select case_id, min(year) as first_year, round(sum(issued_mwh), 3) as issued_mwh,
           round(sum(traded_mwh), 3) as traded_mwh, round(sum(remaining_mwh), 3) as remaining_mwh
      from trec_certificates group by case_id
  ),
  buyers as (
    select case_id, count(distinct trec_company_key(buyer_name)) as buyers
      from trec_direct_supply group by case_id
  ),
  c as (
    select l.case_id, l.case_name, l.holder_name, coalesce(l.energy, '其他') as energy, l.capacity_kw, s.first_year, l.last_year,
           s.issued_mwh, s.traded_mwh, s.remaining_mwh, coalesce(b.buyers, 0) as buyers, u.unit_id
      from latest l join sums s using (case_id) left join buyers b using (case_id) left join trec_case_units u using (case_id)
     where (p_energy is null or coalesce(l.energy, '其他') = p_energy)
       and (p_q is null or p_q = '' or l.case_name ilike '%' || p_q || '%' or l.holder_name ilike '%' || p_q || '%'
            or l.case_id::text = p_q)
  ),
  o as (
    select c.*, row_number() over (order by
        case when p_desc then case p_sort when 'capacity' then capacity_kw when 'buyers' then buyers when 'last_year' then last_year else issued_mwh end end desc nulls last,
        case when not p_desc then case p_sort when 'capacity' then capacity_kw when 'buyers' then buyers when 'last_year' then last_year else issued_mwh end end asc nulls last,
        case_id) as rn
      from c
  )
  select jsonb_build_object(
    'as_of', (select as_of from trec_year_totals order by year desc limit 1),
    'total', (select count(*) from c),
    'energies', (select jsonb_agg(x order by x.n desc) from (select coalesce(energy, '其他') as energy, count(distinct case_id) as n from trec_certificates group by 1) x),
    'rows', coalesce((select jsonb_agg(to_jsonb(o) - 'rn' order by rn) from o
        where p_all or (rn > greatest(p_offset, 0) and rn <= greatest(p_offset, 0) + least(greatest(p_limit, 1), 200))), '[]'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------
-- 9. api_case(編號)：一個案場的小檔案；找不到是 null
-- ---------------------------------------------------------------------
create or replace function api_case(p_id int)
returns jsonb
language sql stable
security definer
set search_path = public
as $$
  select case when not exists (select 1 from trec_certificates where case_id = p_id)
                and not exists (select 1 from trec_direct_supply where case_id = p_id) then null else jsonb_build_object(
    'as_of', (select as_of from trec_year_totals order by year desc limit 1),
    'case_id', p_id,
    'case_name', coalesce((select case_name from trec_certificates where case_id = p_id order by year desc limit 1),
                          (select case_name from trec_direct_supply where case_id = p_id order by year desc limit 1)),
    'energy', coalesce((select energy from trec_certificates where case_id = p_id order by year desc limit 1),
                       (select energy from trec_direct_supply where case_id = p_id order by year desc limit 1)),
    'capacity_kw', (select capacity_kw from trec_certificates where case_id = p_id order by year desc limit 1),
    'holder_name', (select holder_name from trec_certificates where case_id = p_id order by year desc limit 1),
    'owner', (select owner from trec_direct_supply where case_id = p_id and owner is not null order by year desc limit 1),
    'unit', (select jsonb_build_object('id', u.id, 'name_zh', u.name, 'name_en', u.name_en, 'note', m.note_zh)
               from trec_case_units m join units u on u.id = m.unit_id where m.case_id = p_id),
    'certs', coalesce((select jsonb_agg(jsonb_build_object('year', year, 'holder_name', holder_name, 'capacity_kw', capacity_kw,
        'issued_mwh', issued_mwh, 'traded_mwh', traded_mwh, 'remaining_mwh', remaining_mwh) order by year)
        from trec_certificates where case_id = p_id), '[]'::jsonb),
    'trades', coalesce((select jsonb_agg(x order by x.year desc, x.mwh desc) from (
        select t.year, t.buyer_name, t.company, t.grp, t.seller_name,
               (select id from companies c where c.name_zh = t.seller_name and c.role in ('retailer', 'generator')) as seller_id,
               t.parallel_type, round(t.power_mwh, 3) as mwh
          from trec_buyer_trades_g t where t.kind = 'direct' and t.case_id = p_id) x), '[]'::jsonb)
  ) end;
$$;

revoke execute on function api_buyers() from public;
revoke execute on function api_buyer(text) from public;
revoke execute on function api_market() from public;
revoke execute on function api_cases(text, text, text, boolean, int, int, boolean) from public;
revoke execute on function api_case(int) from public;
revoke execute on function trec_company_key(text) from public, anon, authenticated;
grant  execute on function api_buyers() to anon, authenticated, service_role;
grant  execute on function api_buyer(text) to anon, authenticated, service_role;
grant  execute on function api_market() to anon, authenticated, service_role;
grant  execute on function api_cases(text, text, text, boolean, int, int, boolean) to anon, authenticated, service_role;
grant  execute on function api_case(int) to anon, authenticated, service_role;

-- 檢查：買方名稱幾個、整理後幾家公司、幾個集團
select (select count(distinct buyer_name) from trec_direct_supply) as 買方名稱,
       (select count(distinct trec_company_key(buyer_name)) from trec_direct_supply) as 公司,
       (select count(distinct group_zh) from trec_buyer_groups) as 集團;
