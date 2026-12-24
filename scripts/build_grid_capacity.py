"""把台電「115年 161kV／69kV 轄區剩餘可併網量」整理成網站用的 JSON。

來源：台電「再生能源併網專區 > 可併網容量查詢」兩份 PDF（檢討更新日期 115.1）
  https://www.taipower.com.tw/2289/2406/2420/2423/11983/normalPost
scripts/data/grid_capacity_115.txt 是從 PDF 逐列抄出的文字（一列一個變電所：
區處|變電所種類|名稱|剩餘可併網量 MW，F 代表「已核畢」= 沒有剩餘容量）。
69kV 的列會記下它上游的一次變電所（P/S），因為 69kV 能併多少，也受上游限制。

台電每次更新 PDF 時：重新抄一份 txt，改下面的 UPDATED，再執行
  python3 scripts/build_grid_capacity.py
"""
import json, pathlib

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "scripts/data/grid_capacity_115.txt"
OUT = ROOT / "site/data/grid_capacity.json"
UPDATED = "2026-01"  # PDF 上的「檢討更新日期 115.1」

# 台電各區營業處全名（PDF 上用簡稱）
REGION = {
    "北市": ("台北市區營業處", "Taipei City"), "北北": ("北北區營業處", "North Taipei"),
    "北南": ("北南區營業處", "South Taipei"), "北西": ("北西區營業處", "West Taipei"),
    "基隆": ("基隆區營業處", "Keelung"), "宜蘭": ("宜蘭區營業處", "Yilan"),
    "桃園": ("桃園區營業處", "Taoyuan"), "新竹": ("新竹區營業處", "Hsinchu"),
    "苗栗": ("苗栗區營業處", "Miaoli"), "台中": ("台中區營業處", "Taichung"),
    "南投": ("南投區營業處", "Nantou"), "彰化": ("彰化區營業處", "Changhua"),
    "雲林": ("雲林區營業處", "Yunlin"), "嘉義": ("嘉義區營業處", "Chiayi"),
    "新營": ("新營區營業處", "Xinying"), "台南": ("台南區營業處", "Tainan"),
    "高雄": ("高雄區營業處", "Kaohsiung"), "鳳山": ("鳳山區營業處", "Fengshan"),
    "屏東": ("屏東區營業處", "Pingtung"), "花蓮": ("花蓮區營業處", "Hualien"),
    "台東": ("台東區營業處", "Taitung"), "澎湖": ("澎湖區營業處", "Penghu"),
}
# 台電電業年報：以濁水溪為界分北、中、南、東
AREA = {**{k: "N" for k in ["北市", "北北", "北南", "北西", "基隆", "宜蘭", "桃園", "新竹"]},
        **{k: "C" for k in ["苗栗", "台中", "南投", "彰化"]},
        **{k: "S" for k in ["雲林", "嘉義", "新營", "台南", "高雄", "鳳山", "屏東", "澎湖"]},
        **{k: "E" for k in ["花蓮", "台東"]}}

# PDF 備註：幾個變電所「合計」只剩一個數字，不能各自相加（161kV）
SHARED161 = {
    "嘉義": ["嘉義", "糠榔", "太鐵", "北回", "仁愛"],
    "新營": ["新營", "下營", "柳營"],
    "路園": ["路園", "岡山", "嘉峰", "保定", "竹嶺", "北嶺", "岡工"],
    "芳興": ["芳興", "大城"],      # 芳興 R/S 與大城 D/S 合計約 220 MW
}
# 69kV：口湖、東北合計約 18 MW
SHARED69 = {"口湖": ["口湖", "東北"]}
# 澎湖輸電級系統（161 及 69kV）總計約 70 MW：兩個電壓的澎湖列共用同一個數字
PENGHU = "澎湖"

def main():
    rows, kv, group = [], None, None
    for line in SRC.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line in ("161", "69"):
            kv = int(line); group = None; continue
        reg, typ, name, mw = line.split("|")
        if kv == 69 and typ == "P/S":
            group = name
        rows.append({"kv": kv, "region": reg, "type": typ, "name": name,
                     "mw": None if mw == "F" else int(mw), "full": mw == "F",
                     "upstream": group if kv == 69 else None})
    for kvv, shared in ((161, SHARED161), (69, SHARED69)):
        for key, names in shared.items():
            for r in rows:
                if r["kv"] == kvv and r["name"] in names:
                    r["shared"] = key
    for r in rows:
        if r["region"] == PENGHU:
            r["shared"] = "澎湖"
    out = {
        "updated": UPDATED,
        "source_url": "https://www.taipower.com.tw/2289/2406/2420/2423/11983/normalPost",
        "source": "台灣電力公司「115年161kV轄區剩餘可併網量」「115年69kV轄區剩餘可併網量」",
        "regions": {k: {"zh": v[0], "en": v[1], "area": AREA[k]} for k, v in REGION.items()},
        "rows": rows,
    }
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(len(rows), "rows ->", OUT)

if __name__ == "__main__":
    main()
