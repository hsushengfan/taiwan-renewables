// 從 api_meta 的資料裡查東西：分類的顏色、狀態和備註的名稱、各分類最新的合計
import { name, getLang } from "./i18n.js";

// 分類的顏色：每個分類一個 CSS 變數（定義在 css/style.css 的 --c-xxx）。
//   再生能源用鮮明的顏色，火力和儲能用低彩度的灰色、大地色，讓綠電在圖上最顯眼。
//   相鄰兩層的顏色已經用配色檢查工具確認過：一般人和色盲的人都分得出來。
export const catColorVar = (cat) => `--c-${cat.code.replace(/_/g, "-")}`;
export const catColor = (cat) => `var(${catColorVar(cat)})`;
export const catHatch = () => false;   // 以前用斜線紋路區分同色系，新配色每類各有顏色，不再需要

// 堆疊圖由下往上的順序：再生能源貼著底線（最好讀出綠電總量），火力疊在上面
export const STACK_ORDER = [
  "wind_offshore", "wind_onshore", "solar", "hydro", "other_renewable",
  "storage", "other_thermal", "ipp_gas", "gas", "ipp_coal", "coal",
];
export const stackSort = (cats) => [...cats].sort((a, b) => STACK_ORDER.indexOf(a.code) - STACK_ORDER.indexOf(b.code));

export const categoryByCode = (meta, code) => meta.categories.find((c) => c.code === code);
export const categoryById = (meta, id) => meta.categories.find((c) => c.id === id);
export const unitById = (meta, id) => meta.units.find((u) => u.id === id);

// 狀態名稱，例如 1 → 「正常」
export function statusName(meta, id) {
  const s = meta.statuses.find((x) => x.id === id);
  return s ? name(s) : null;
}

// 備註原文：英文版有翻譯就用翻譯，沒有就顯示中文原文
export const remarkText = (meta, remark) => (getLang() === "en" && meta.remarks[remark]) || remark;

// 每個時間點的說明：有備註就顯示備註原文（例如「合約限制」），沒有備註就顯示狀態（例如「正常」）
export function statusLabels(meta, statuses, remarks = [], noData) {
  return statuses.map((s, i) => (s === 0 ? noData : remarks[i] ? remarkText(meta, remarks[i]) : statusName(meta, s)));
}

// 每個分類「最新一筆」的合計：發電量、有提供容量的機組的裝置容量、機組數
export function latestByCategory(meta) {
  const out = {};
  meta.categories.forEach((c) => { out[c.id] = { now: 0, cap: 0, units: 0, withCap: 0 }; });
  meta.units.forEach((u) => {
    const c = out[u.category_id];
    if (!c) return;
    c.now += u.output_mw || 0;
    c.units += 1;
    if (u.capacity_mw) { c.cap += u.capacity_mw; c.withCap += 1; }
  });
  return out;
}
