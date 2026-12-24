"""把台電「電力營業用戶依行業別售電量」整理成網站用的小檔案 site/data/tech_power.json。

資料來源：台灣電力公司公用售電業之電力營業用戶（依行業別）售電量
  https://data.gov.tw/dataset/31966 （ZIP，每年一個 CSV，單位：度，每年更新一次）

用法（下載 ZIP 後）：
  python3 scripts/build_tech_power.py 下載的檔案.zip

只留下「綠電 vs 科技業用電」頁需要的行業（行業標準分類第 10 版）：
  26 電子零組件製造業（再分 261 半導體、262 被動元件、263 印刷電路板、264 光電材料及元件、269 其他）
  27 電腦、電子產品及光學製品製造業
  63 資訊服務業（含資料處理、主機及網站代管，也就是資料中心）
以及全部電力營業用戶的合計，方便比較。單位換成 MWh（1 MWh = 1,000 度）。
"""
import csv, io, json, re, sys, zipfile
from collections import defaultdict
from pathlib import Path

KEEP = {"26": "電子零組件製造業", "27": "電腦、電子產品及光學製品製造業", "63": "資訊服務業"}
SUB26 = {"261": "半導體製造業", "262": "被動電子元件製造業", "263": "印刷電路板製造業", "264": "光電材料及元件製造業", "269": "其他電子零組件製造業"}


def main(zip_path):
    monthly = defaultdict(float)   # (代碼, "YYYY-MM") → MWh
    with zipfile.ZipFile(zip_path) as z:
        for name in z.namelist():
            m = re.search(r"(\d{4})\.csv$", name)
            if not m or "schema" in name:
                continue
            year = m.group(1)
            text = z.read(name).decode("utf-8-sig")
            for row in csv.DictReader(io.StringIO(text)):
                kwh = float(row["售電量"] or 0)
                ym = f"{year}-{int(row['月份']):02d}"
                monthly[("all", ym)] += kwh / 1000
                mid = (row["行業別中類"] or "").strip()[:2]
                sub = (row["行業別小類"] or "").strip()[:3]
                if mid in KEEP:
                    monthly[(mid, ym)] += kwh / 1000
                if mid == "26" and sub in SUB26:
                    monthly[(sub, ym)] += kwh / 1000
    months = sorted({ym for _, ym in monthly})
    codes = ["all", *KEEP, *SUB26]
    out = {
        "source": "台灣電力公司公用售電業之電力營業用戶（依行業別）售電量",
        "source_url": "https://data.gov.tw/dataset/31966",
        "unit": "MWh",
        "names": {"all": "全部電力營業用戶", **KEEP, **SUB26},
        "months": months,
        "monthly": {c: [round(monthly.get((c, ym), 0), 3) for ym in months] for c in codes},
    }
    years = sorted({ym[:4] for ym in months})
    out["years"] = [int(y) for y in years]
    out["annual"] = {c: [round(sum(monthly.get((c, ym), 0) for ym in months if ym.startswith(y)), 3) for y in years] for c in codes}
    dest = Path(__file__).resolve().parent.parent / "site/data/tech_power.json"
    dest.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")))
    print(f"寫入 {dest}：{months[0]}～{months[-1]}，{len(months)} 個月")
    for c in ["all", "26", "261", "27", "63"]:
        print(c, out["names"][c], [round(v / 1e5, 1) for v in out["annual"][c]], "億度")


if __name__ == "__main__":
    main(sys.argv[1])
