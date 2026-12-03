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
import json
import os
import time
import urllib.request

import functions_framework

TAIPOWER_URL = "https://service.taipower.com.tw/data/opendata/apply/file/d006001/001.json"
RETRIES = 2


def fetch_taipower():
    """抓台電資料，回傳文字。失敗會等 5 秒、10 秒再試。"""
    last = None
    for attempt in range(RETRIES + 1):
        if attempt:
            time.sleep(5 * attempt)
        try:
            req = urllib.request.Request(TAIPOWER_URL, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req, timeout=20) as resp:
                text = resp.read().decode("utf-8-sig")  # utf-8-sig 會順便去掉開頭的 BOM
            data = json.loads(text)
            if "DateTime" not in data or "aaData" not in data:
                raise ValueError("資料格式不對：沒有 DateTime 或 aaData")
            return text
        except Exception as e:  # 任何錯誤都再試
            last = e
    raise RuntimeError(f"試了 {RETRIES + 1} 次：{type(last).__name__}: {last}")


def send_to_supabase(body: str):
    """送給 Supabase 的 collect。回傳 (HTTP 狀態碼, 回應內容)。"""
    req = urllib.request.Request(
        os.environ["COLLECT_URL"],
        data=body.encode("utf-8"),
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Authorization": "Bearer " + os.environ["ANON_KEY"],
            "x-relay-token": os.environ["RELAY_TOKEN"].strip(),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            return resp.status, resp.read().decode("utf-8", "replace")[:500]
    except urllib.error.HTTPError as e:  # 4xx、5xx 也把內容讀出來，方便查原因
        return e.code, e.read().decode("utf-8", "replace")[:500]


@functions_framework.http
def relay(request):
    try:
        body = fetch_taipower()
    except Exception as e:
        body = json.dumps({"relay_error": str(e)}, ensure_ascii=False)
    status, text = send_to_supabase(body)
    print(json.dumps({"supabase_status": status, "supabase_reply": text}, ensure_ascii=False))
    # 回傳 Supabase 的狀態碼：Cloud Scheduler 的紀錄看得出這次成功或失敗
    return text, status if status < 600 else 500, {"Content-Type": "application/json"}
