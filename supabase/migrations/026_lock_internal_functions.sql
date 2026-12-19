-- 026：收緊兩個內部函式的權限，不讓未登入的人（anon）呼叫
--
-- 為什麼要改：
--   Supabase 的安全檢查（Security Advisor）指出，下面兩個函式任何人都能呼叫：
--     1. readings_refresh_categories()：readings 有新資料時自動更新 category_readings 的「觸發器函式」（005 建的）
--     2. rls_auto_enable()：Supabase 建立專案時自動加的「新資料表自動開 RLS」函式（不是我們寫的，所以 repo 裡沒有它的原始碼）
--   這兩個都是 security definer（用擁有者的權限執行），只應該由資料庫自己在背後觸發，
--   網站從來不會呼叫它們（網站只呼叫 api_ 開頭的函式）。
--
-- 改了之後會怎樣：
--   - 觸發器照常運作：資料庫在觸發時不檢查「誰可以呼叫這個函式」，所以收集資料、更新 category_readings 都不受影響。
--   - 網站不受影響：網站沒有用到這兩個函式。
--   - 只是把「直接呼叫」的門關起來，和其他內部函式（ingest_snapshot、refresh_category_readings…）的做法一樣。

-- 1. 觸發器函式
revoke execute on function readings_refresh_categories() from public, anon, authenticated;

-- 2. Supabase 自動加的函式：不確定每個專案都有，所以先查有沒有、有才改（沒有就跳過，不會出錯）
do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'rls_auto_enable'
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f);
    raise notice '已收緊 %', f;
  end loop;
end;
$$;

-- 3. 檢查：列出 public 裡「anon 還能呼叫」的函式。
--    正常應該只剩 api_ 開頭的那幾個（網站用的）；如果出現別的，代表還有該收緊的。
select p.proname as 函式, pg_get_function_identity_arguments(p.oid) as 參數,
       p.prosecdef as security_definer
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and has_function_privilege('anon', p.oid, 'execute')
order by (p.proname like 'api\_%'), p.proname;
