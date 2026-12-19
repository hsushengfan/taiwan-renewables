// 從備份檔讀舊的每 10 分鐘原始紀錄（任選七天用）
//
// 資料庫只留最近 60 天的原始紀錄（說明見 docs/archive.md）。更舊的日子，
// 每天一個壓縮檔放在網站上：data/readings/2026/2026-11-13.csv.gz。
// 這裡把需要的那幾天下載下來、在瀏覽器裡解壓縮，整理成和 api_unit_series 一樣的格式，
// 這樣能源類型頁、機組頁不用知道資料是從資料庫還是從檔案來的。

import { getUnitSeries } from "./api.js";
import { taipeiDay } from "./util.js";

const cache = new Map();   // 同一天的檔案只下載一次

// 下載並解壓縮某一天的檔案，回傳 CSV 文字（沒有這一天的檔案就是空字串）
async function dayText(day) {
  if (!cache.has(day)) {
    cache.set(day, (async () => {
      const resp = await fetch(`data/readings/${day.slice(0, 4)}/${day}.csv.gz`);
      if (!resp.ok) return "";
      const bytes = new Uint8Array(await resp.arrayBuffer());
      // 有些伺服器會自動幫忙解壓縮；開頭不是 gzip 的記號（1f 8b）就直接當文字
      if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
      return new Response(stream).text();
    })().catch((err) => { cache.delete(day); throw err; }));
  }
  return cache.get(day);
}

// 拆一行 CSV（備註裡可能有逗號，這時會用雙引號包起來）
function splitCsv(line) {
  const out = [];
  let cur = "", quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

// 期間內的每一天（台灣時間），例如 ["2026-11-13", "2026-11-14", …]
function daysBetween(fromMs, toMs) {
  const days = [];
  for (let t = fromMs; t < toMs; t += 86400e3) days.push(taipeiDay(new Date(t)));
  return days;
}

// 從備份檔整理出 { bucket, times, units: { 機組代號: { output, status, remark } } }
async function archiveUnitSeries(ctx, unitIds) {
  const want = new Set(unitIds);
  const texts = await Promise.all(daysBetween(ctx.from, ctx.to).map(dayText));
  const byTime = new Map();   // 時間 → { 機組代號: [發電量, 狀態, 備註] }
  texts.forEach((text) => {
    text.split("\n").slice(1).forEach((line) => {
      if (!line) return;
      const [time, unit, output, , status, remark] = splitCsv(line);
      const id = Number(unit);
      if (!want.has(id)) return;
      const iso = `${time.replace(" ", "T")}:00+08:00`;   // 和資料庫給的時間格式一樣
      const ms = new Date(iso).getTime();
      if (ms < ctx.from || ms >= ctx.to) return;
      if (!byTime.has(iso)) byTime.set(iso, {});
      byTime.get(iso)[id] = [output === "" ? null : Number(output), Number(status), remark];
    });
  });
  const times = [...byTime.keys()].sort();
  const units = {};
  unitIds.forEach((id) => {
    const rows = times.map((iso) => byTime.get(iso)[id]);
    units[id] = {
      output: rows.map((r) => (r ? r[0] : null)),
      status: rows.map((r) => (r ? r[1] : 0)),      // 0 = 那個時間點沒有資料
      remark: rows.map((r) => (r ? r[2] : "")),
    };
  });
  return { bucket: "10min", times, units, fromArchive: true };
}

// 能源類型頁、機組頁用這個讀機組資料：
//   任選七天、而且日期太舊（資料庫已經沒有）→ 讀備份檔；其他 → 讀資料庫
export function unitSeries(ctx, { categoryId = null, unitId = null, bucket = "10min" }) {
  if (ctx.useArchive && bucket === "10min") {
    const ids = unitId != null ? [unitId] : ctx.meta.units.filter((u) => u.category_id === categoryId).map((u) => u.id);
    return archiveUnitSeries(ctx, ids);
  }
  return getUnitSeries(ctx.fromIso, ctx.toIso, { categoryId, unitId, bucket });
}
