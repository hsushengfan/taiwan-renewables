# =====================================================================
# Google Cloud 轉交程式「taipower-relay」
#
# 為什麼需要它：2026-11-27 起，台電的即時資料只讓台灣的連線抓，
# Supabase 在東京、GitHub 在美國都抓不到。這支程式放在 Google Cloud 的
# 台灣機房（asia-east1，彰化），每 3 分鐘由 Cloud Scheduler 叫一次：
#   1. 抓台電即時資料（失敗再試 2 次）
#   2. 原封不動送給 Supabase 的 collect 函式，由它存進資料庫、報到、寄新機組通知
#   3. 抓台電失敗的話，送 {"relay_error": "原因"} 給 collect，讓失敗也記在 collection_runs
#
# 需要的設定（部署時給，不寫在程式碼裡）：
#   RELAY_TOKEN：和 Supabase Secrets 裡的 RELAY_TOKEN 一樣的暗號（放在 Secret Manager）
#   COLLECT_URL：Supabase collect 函式的網址
#   ANON_KEY：Supabase 的 anon key（本來就是公開的金鑰，網站前端也有）
# 部署步驟見 docs/gcp-relay-setup.md。
# =====================================================================
import html
import json
import os
import re
import time
import urllib.request

import functions_framework

TAIPOWER_URL = "https://service.taipower.com.tw/data/opendata/apply/file/d006001/001.json"
WEBSITE_URL = "https://www.taipower.com.tw/d006/loadGraph/loadGraph/data/genary.json"
RETRIES = 2
FETCH_WEBSITE = False  # 官網檔目前擋雲端機房（見最上面的說明）

# 官網檔的機組類型寫法 → 開放資料檔的寫法（2026-12 逐列比對兩個檔案整理出來的）。
# 類型對不起來的話，資料庫會以為是新機組，所以遇到沒看過的類型就整份不送，並記成失敗，請人來看。
WEBSITE_TYPES = {
    "燃氣(LNG)": "燃氣",
    "民營電廠-燃氣(IPP-LNG)": "民營電廠-燃氣",
    "燃煤(Coal)": "燃煤",
    "民營電廠-燃煤(IPP-Coal)": "民營電廠-燃煤",
    "燃料油(Fuel Oil)": "燃料油",
    "汽電共生(Co-Gen)": "汽電共生",
    "水力(Hydro)": "水力",
    "風力(Wind)": "風力",
    "太陽能(Solar)": "太陽能",
    "其它再生能源(Other Renewable Energy)": "其它再生能源",
    "儲能(Energy Storage System)": "儲能",
    "儲能負載(Energy Storage System Load)": "儲能負載(Energy Storage System Load)",  # 開放資料檔就是這樣寫
}


def get_json(url, headers):
    """抓一個網址、解析成 JSON。失敗會等 5 秒、10 秒再試。"""
    last = None
    for attempt in range(RETRIES + 1):
        if attempt:
            time.sleep(5 * attempt)
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", **headers})
            with urllib.request.urlopen(req, timeout=20) as resp:
                return json.loads(resp.read().decode("utf-8-sig"))  # utf-8-sig 會順便去掉開頭的 BOM
        except Exception as e:  # 任何錯誤都再試
            last = e
    raise RuntimeError(f"試了 {RETRIES + 1} 次：{type(last).__name__}: {last}")


def fetch_opendata():
    """A. 開放資料檔：格式就是 collect 要的，直接用。"""
    data = get_json(TAIPOWER_URL, {})
    if "DateTime" not in data or "aaData" not in data:
        raise ValueError("資料格式不對：沒有 DateTime 或 aaData")
    return data


def fetch_website():
    """B. 官網圖表檔：轉成開放資料檔的格式。
    官網檔長這樣：{"": "2026-12-07 12:20", "aaData": [[類型(含 HTML), 子類, 名稱, 容量, 發電量, 比例, 備註, ""], ...]}
    """
    data = get_json(WEBSITE_URL, {
        "Referer": "https://www.taipower.com.tw/d006/loadGraph/loadGraph/genshx_.html",
        "X-Requested-With": "XMLHttpRequest",
    })
    when = data.get("")
    if not isinstance(when, str) or not re.fullmatch(r"\d{4}-\d\d-\d\d \d\d:\d\d", when) or not isinstance(data.get("aaData"), list):
        raise ValueError("官網檔格式不對：沒有時間或 aaData")
    rows = []
    for r in data["aaData"]:
        kind = re.sub(r"<[^>]+>", "", r[0]).strip()
        if kind not in WEBSITE_TYPES:
            raise ValueError(f"官網檔出現沒看過的機組類型「{kind}」，這次不送，請更新 WEBSITE_TYPES")
        rows.append({
            "機組類型": WEBSITE_TYPES[kind],
            "機組名稱": html.unescape(r[2]),  # 官網檔把 & 寫成 &amp;
            "裝置容量(MW)": r[3],
            "淨發電量(MW)": r[4],
            "淨發電量/裝置容量比(%)": r[5],
            "備註": r[6],
        })
    return {"DateTime": when.replace(" ", "T") + ":00", "aaData": rows}


def send_to_supabase(body: str, feed: str):
    """送給 Supabase 的 collect。回傳 (HTTP 狀態碼, 回應內容)。"""
    req = urllib.request.Request(
        os.environ["COLLECT_URL"],
        data=body.encode("utf-8"),
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + os.environ["ANON_KEY"],
            "x-relay-token": os.environ["RELAY_TOKEN"].strip(),
            "x-relay-feed": feed,  # collect 用它分辨來源：opendata → gcp，website → gcp-web
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return resp.status, resp.read().decode("utf-8", "replace")[:500]
    except urllib.error.HTTPError as e:  # 4xx、5xx 也把內容讀出來，方便查原因
        return e.code, e.read().decode("utf-8", "replace")[:500]


@functions_framework.http
def relay(request):
    results = {}
    # 先送開放資料檔，再送官網檔；兩個互不影響，一個失敗另一個照送
    feeds = [("opendata", fetch_opendata)] + ([("website", fetch_website)] if FETCH_WEBSITE else [])
    for feed, fetch in feeds:
        try:
            body = json.dumps(fetch(), ensure_ascii=False)
        except Exception as e:
            body = json.dumps({"relay_error": str(e)}, ensure_ascii=False)
        status, text = send_to_supabase(body, feed)
        results[feed] = {"supabase_status": status, "supabase_reply": text}
    print(json.dumps(results, ensure_ascii=False))
    # 全部成功才回 200；有一個失敗就回 500，Cloud Scheduler 的紀錄看得出來
    ok = all(r["supabase_status"] == 200 for r in results.values())
    return json.dumps(results, ensure_ascii=False), 200 if ok else 500, {"Content-Type": "application/json"}
