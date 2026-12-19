"""把舊的每 10 分鐘原始紀錄（readings）備份成檔案，再從資料庫刪掉。

為什麼：Supabase 免費方案的資料庫上限 500 MB，readings 每天多約 3.6 MB。
舊資料存成壓縮檔放在 GitHub（也會發布到網站，大家都能下載），資料庫只留最近 60 天。
說明見 docs/archive.md。

分兩個步驟，由 .github/workflows/archive.yml 每天執行：

  python3 archive_readings.py export   把「7 天前以前、還沒備份」的日子存成檔案
                                       （7 天：等補資料程式 backfill 把缺的點補完再存）
  （workflow 把檔案 commit、push 進 GitHub）
  python3 archive_readings.py delete   刪掉資料庫裡「60 天前以前、而且已經備份」的日子

檔案：
  site/data/readings/2026/2026-11-13.csv.gz   一天一個檔，台灣時間 00:00～23:50
  site/data/readings/index.json               每一天的筆數和檔案大小（網站和刪除步驟都看這份）
  site/data/units.csv                         機組代號對照表（unit_id → 名稱、分類）
  site/data/statuses.csv                      狀態代號對照表

需要的環境變數（GitHub 的 Settings → Secrets）：SUPABASE_URL、SUPABASE_SERVICE_KEY
本機測試：SUPABASE_URL=... SUPABASE_SERVICE_KEY=... python3 archive_readings.py export --dry-run
"""

import csv
import datetime as dt
import gzip
import io
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(ROOT, "site", "data")
READINGS_DIR = os.path.join(DATA_DIR, "readings")
INDEX_FILE = os.path.join(READINGS_DIR, "index.json")

TAIPEI = dt.timezone(dt.timedelta(hours=8))
SETTLE_DAYS = 7      # 幾天前的資料才備份（給補資料程式時間補完）
KEEP_DAYS = 60       # 資料庫保留最近幾天的原始紀錄（資料庫的 archive_delete_day 也有同樣的限制）
PAGE = 1000          # Supabase 一次最多回傳 1000 筆，要分頁讀
COLUMNS = ["time_taipei", "unit_id", "output_mw", "capacity_mw", "status_id", "remark"]


# ---------------------------------------------------------------------
# 連 Supabase（和 backup_collect.py 一樣的方式）
# ---------------------------------------------------------------------
def config():
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_KEY", "")
    if not url or not key:
        sys.exit("錯誤：沒有設定 SUPABASE_URL 或 SUPABASE_SERVICE_KEY（請到 GitHub 的 Settings → Secrets 設定）")
    return url, key


def request(path, method="GET", body=None):
    url, key = config()
    headers = {"apikey": key, "Content-Type": "application/json"}
    # 舊版的 service_role 金鑰（eyJ 開頭）要另外放在 Authorization；新版 sb_secret_ 金鑰只要 apikey
    if key.startswith("eyJ"):
        headers["Authorization"] = f"Bearer {key}"
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            return json.loads(resp.read() or "null")
    except urllib.error.HTTPError as e:
        sys.exit(f"錯誤：Supabase 回應 HTTP {e.code}：{e.read().decode(errors='replace')[:300]}")


def rpc(name, **params):
    return request(f"/rest/v1/rpc/{name}", "POST", params)


def select(table, query):
    return request(f"/rest/v1/{table}?{query}")


# ---------------------------------------------------------------------
# 小工具
# ---------------------------------------------------------------------
def today_taipei():
    return dt.datetime.now(TAIPEI).date()


def day_range(day):
    """某一天（台灣時間）的開始、結束時間，UTC 的 ISO 格式字串。"""
    start = dt.datetime.combine(day, dt.time(), TAIPEI)
    end = start + dt.timedelta(days=1)
    return start.astimezone(dt.timezone.utc).isoformat(), end.astimezone(dt.timezone.utc).isoformat()


def day_file(day):
    return os.path.join(READINGS_DIR, f"{day.year}", f"{day.isoformat()}.csv.gz")


def load_index():
    if os.path.exists(INDEX_FILE):
        with open(INDEX_FILE, encoding="utf-8") as f:
            return json.load(f)
    return {"note": "每 10 分鐘原始紀錄的備份。一天一個檔，欄位說明見 docs/archive.md", "days": {}}


def save_index(index):
    index["days"] = dict(sorted(index["days"].items()))
    with open(INDEX_FILE, "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, indent=1)
        f.write("\n")


def num(v):
    """數字寫成最短的樣子（742.0 → 742），空值寫空字串。"""
    if v is None:
        return ""
    return f"{v:g}" if isinstance(v, float) else str(v)


def taipei_text(iso):
    """資料庫的時間 → 台灣時間「2026-11-13 00:10」。"""
    return dt.datetime.fromisoformat(iso).astimezone(TAIPEI).strftime("%Y-%m-%d %H:%M")


def fetch_day(day):
    """讀出某一天全部的 readings，依時間、機組排序。"""
    start, end = day_range(day)
    q = urllib.parse.quote
    rows = []
    while True:
        page = select("readings",
                      f"select=observed_at,unit_id,output_mw,capacity_mw,status_id,remark"
                      f"&observed_at=gte.{q(start)}&observed_at=lt.{q(end)}"
                      f"&order=observed_at,unit_id&limit={PAGE}&offset={len(rows)}")
        rows.extend(page)
        if len(page) < PAGE:
            return rows


def write_day(day, rows):
    """存成 gzip 壓縮的 CSV。檔案內容只由資料決定（固定壓縮時間），重新存也會一模一樣。"""
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(COLUMNS)
    for r in rows:
        w.writerow([taipei_text(r["observed_at"]), r["unit_id"], num(r["output_mw"]), num(r["capacity_mw"]),
                    r["status_id"], r["remark"] or ""])
    path = day_file(day)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        with gzip.GzipFile(fileobj=f, mode="wb", mtime=0, filename="") as gz:
            gz.write(buf.getvalue().encode("utf-8"))
    return os.path.getsize(path)


def write_lookup_tables():
    """機組、狀態的代號對照表，讓下載的人看得懂 unit_id、status_id。"""
    units = select("units", "select=id,type,name,name_en,category_id&order=id")
    statuses = select("statuses", "select=id,name,name_en&order=id")
    for filename, rows, cols in [("units.csv", units, ["id", "type", "name", "name_en", "category_id"]),
                                 ("statuses.csv", statuses, ["id", "name", "name_en"])]:
        with open(os.path.join(DATA_DIR, filename), "w", encoding="utf-8", newline="") as f:
            w = csv.writer(f, lineterminator="\n")
            w.writerow(cols)
            for r in rows:
                w.writerow([num(r[c]) if isinstance(r[c], float) else ("" if r[c] is None else r[c]) for c in cols])


def first_day_in_db():
    rows = select("readings", "select=observed_at&order=observed_at&limit=1")
    return dt.datetime.fromisoformat(rows[0]["observed_at"]).astimezone(TAIPEI).date() if rows else None


# ---------------------------------------------------------------------
# 步驟一：備份
# ---------------------------------------------------------------------
def export(dry_run=False):
    index = load_index()
    first = first_day_in_db()
    if first is None:
        print("資料庫裡沒有 readings，不用備份")
        return
    last = today_taipei() - dt.timedelta(days=SETTLE_DAYS)
    day, saved = first, 0
    while day <= last:
        key = day.isoformat()
        if key not in index["days"]:
            rows = fetch_day(day)
            if rows:
                size = 0 if dry_run else write_day(day, rows)
                index["days"][key] = {"rows": len(rows), "bytes": size}
                saved += 1
                print(f"備份 {key}：{len(rows)} 筆，{size / 1024:.0f} KB")
        day += dt.timedelta(days=1)
    if dry_run:
        print(f"（試跑，沒有寫檔）會備份 {saved} 天")
        return
    write_lookup_tables()
    save_index(index)
    print(f"完成：這次備份 {saved} 天，總共 {len(index['days'])} 天")


# ---------------------------------------------------------------------
# 步驟二：刪除（要在備份檔已經 push 進 GitHub 之後才執行）
# ---------------------------------------------------------------------
def delete(dry_run=False):
    index = load_index()
    cutoff = today_taipei() - dt.timedelta(days=KEEP_DAYS)
    first = first_day_in_db()
    if first is None or first > cutoff:
        print(f"資料庫裡沒有 {cutoff} 以前的原始紀錄，不用刪")
        return
    day, deleted, problems, changed = first, 0, [], False
    while day <= cutoff:
        key = day.isoformat()
        info = index["days"].get(key)
        if info is None or not os.path.exists(day_file(day)):
            problems.append(f"{key} 還沒有備份檔，不刪")
        elif dry_run:
            print(f"（試跑）會刪 {key}：{info['rows']} 筆")
        else:
            n = rpc("archive_delete_day", p_day=key, p_expected=info["rows"])
            if n == -1:
                # 備份之後資料又變了（例如手動補了資料）：把這天從清單拿掉，下次重新備份後再刪
                problems.append(f"{key} 資料庫的筆數和備份檔（{info['rows']} 筆）不一樣，不刪；下次會重新備份")
                del index["days"][key]
                changed = True
            elif n:
                deleted += n
                print(f"刪除 {key}：{n} 筆")
        day += dt.timedelta(days=1)
    print(f"完成：這次刪除 {deleted} 筆")
    if changed:
        save_index(index)
    if problems:
        # 有問題的日子不刪，並讓 workflow 顯示失敗，GitHub 會寄信通知
        print("需要檢查：\n  " + "\n  ".join(problems))
        sys.exit(1)


if __name__ == "__main__":
    step = sys.argv[1] if len(sys.argv) > 1 else ""
    dry = "--dry-run" in sys.argv
    if step == "export":
        export(dry)
    elif step == "delete":
        delete(dry)
    else:
        sys.exit("用法：python3 archive_readings.py export|delete [--dry-run]")
