// 電網可併網容量頁（#grid）
//
//   台電不定期更新「161kV／69kV 變電所再生能源參考可併網容量表」（PDF），
//   這一頁把兩份表整理成可以搜尋、篩選、下載的表格，並依營業區處統計「還剩多少變電所有空間」。
//
//   資料：site/data/grid_capacity.json（scripts/build_grid_capacity.py 產生，台電更新 PDF 時重跑）
//
//   重要：各變電所的數字「不能相加」。
//     台電的表是假設「只有這一個併網點在開發」算出來的；相鄰的變電所共用上游線路，
//     一個用掉了，旁邊的就會變少（台電稱「互斥」）。所以圖上數的是「變電所座數」，不是 MW 總和。

import { addText, t, getLang } from "../i18n.js";
import { el, cssVar, fmt } from "../util.js";
import { hbarChart } from "../charts.js";
import { downloadButton, cardFoot } from "../download.js";
import { crumbs } from "./category.js";
import { legend, stat, proseCard } from "./greenmarket.js";

export const autoRefresh = false;
export const showFilters = false;

let cache = null;
const state = { kv: null, region: "", q: "", sort: "mw", all: false };
const PAGE = 50;   // 表格先顯示 50 列，按「顯示全部」再展開（下載的 CSV 一律是全部篩選結果）

export async function load() {
  if (!cache) cache = await fetch("data/grid_capacity.json").then((r) => r.json());
  return cache;
}

// 依剩餘容量分四級（座數用）
const BUCKETS = [
  { key: "b500", test: (r) => !r.full && r.mw >= 500, color: "--g6" },
  { key: "b100", test: (r) => !r.full && r.mw >= 100 && r.mw < 500, color: "--g4" },
  { key: "b1", test: (r) => !r.full && r.mw < 100, color: "--g2" },
  { key: "bFull", test: (r) => r.full, color: "--c-storage" },
];
const AREA_ORDER = ["N", "C", "S", "E"];

export function render(root, ctx, D) {
  const en = getLang() === "en";
  const R = D.regions;
  const regionName = (k) => (R[k] ? (en ? R[k].en : R[k].zh) : k);
  const typeName = (ty) => (t("grTypes")[ty] ? `${ty} ${t("grTypes")[ty]}` : ty);
  const mwText = (r) => (r.full ? t("grFull") : fmt(r.mw, 0));
  const all = D.rows;
  const regions = Object.keys(R).filter((k) => all.some((r) => r.region === k))
    .sort((a, b) => AREA_ORDER.indexOf(R[a].area) - AREA_ORDER.indexOf(R[b].area));

  const head = el("div", { className: "pagehead" }, [
    crumbs([[t("navOverview"), "#"], [t("navGrid")]]),
    el("h2", { className: "pagetitle", textContent: t("grTitle") }),
    el("p", { className: "sub", textContent: t("grLead", D.updated) }),
  ]);

  // ---- 統計 ----
  const n = (kv, f) => all.filter((r) => r.kv === kv && f(r)).length;
  const stats = el("div", { className: "stats" }, [
    stat(t("grStat161"), fmt(n(161, () => true), 0), t("grUnitSub"), t("grStatFull", n(161, (r) => r.full))),
    stat(t("grStat69"), fmt(n(69, () => true), 0), t("grUnitSub"), t("grStatFull", n(69, (r) => r.full))),
    stat(t("grStatBig"), fmt(n(161, (r) => !r.full && r.mw >= 500), 0), t("grUnitSub"), t("grStatBigNote")),
    stat(t("grStatUpdated"), D.updated, "", t("grStatUpdatedNote"), true),
  ]);

  // ---- 1. 各區處的變電所，依剩餘容量分級（座數）----
  const chartBox = el("div");
  const kvSeg = (onPick, cur) => el("div", { className: "seg", role: "group" }, [null, 161, 69].map((kv) => {
    const b = el("button", { type: "button", textContent: kv == null ? t("grAllKv") : `${kv}kV`, onclick: () => onPick(kv) });
    b.setAttribute("aria-pressed", String(cur === kv));
    return b;
  }));
  const chartRows = () => regions.map((k) => {
    const rs = all.filter((r) => r.region === k && (state.kv == null || r.kv === state.kv));
    return { key: k, label: regionName(k), values: BUCKETS.map((b) => rs.filter(b.test).length || null) };
  }).filter((r) => r.values.some((v) => v));
  const bucketLabels = BUCKETS.map((b) => t("grBuckets")[b.key]);
  const chartCsv = () => [[t("grCols").region, t("grCols").area, ...bucketLabels],
    ...chartRows().map((r) => [regionName(r.key), t("grAreas")[R[r.key].area], ...r.values.map((v) => v || 0)])];
  const chartCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("grChartTitle") }), kvSeg((kv) => { state.kv = kv; render(root, ctx, D); }, state.kv)]),
    legend(BUCKETS.map((b, i) => [bucketLabels[i], cssVar(b.color)])), chartBox,
    el("p", { className: "note", textContent: t("grChartNote") }),
    cardFoot([[t("grSrc"), D.source_url]], D.updated, downloadButton("taiwan-grid-capacity-by-region.csv", chartCsv)),
  ]);

  // ---- 2. 變電所查詢表 ----
  const q = state.q.trim();
  const shown = all.filter((r) => (state.kv == null || r.kv === state.kv) && (!state.region || r.region === state.region)
    && (!q || r.name.includes(q) || (r.upstream || "").includes(q) || regionName(r.region).includes(q)))
    .sort((a, b) => (state.sort === "mw" ? (b.mw ?? -1) - (a.mw ?? -1) : 0));
  const cols = t("grCols");
  const search = el("input", { type: "search", className: "datepick", placeholder: t("grSearch"), value: state.q });
  search.setAttribute("aria-label", t("grSearch"));
  search.oninput = () => {
    state.q = search.value;
    const pos = search.selectionStart;
    render(root, ctx, D);
    const s = root.querySelector("input[type=search]");
    if (s) { s.focus(); s.setSelectionRange(pos, pos); }
  };
  const regSel = el("select", { className: "datepick" }, [el("option", { value: "", textContent: t("grAllRegions") }),
    ...regions.map((k) => { const o = el("option", { value: k, textContent: regionName(k) }); o.selected = state.region === k; return o; })]);
  regSel.setAttribute("aria-label", cols.region);
  regSel.onchange = () => { state.region = regSel.value; render(root, ctx, D); };
  const sortSel = el("select", { className: "datepick" }, Object.entries(t("grSorts")).map(([k, label]) => {
    const o = el("option", { value: k, textContent: label }); o.selected = state.sort === k; return o;
  }));
  sortSel.setAttribute("aria-label", t("grSortLabel"));
  sortSel.onchange = () => { state.sort = sortSel.value; render(root, ctx, D); };
  const controls = el("div", {}, [search, regSel, sortSel, kvSeg((kv) => { state.kv = kv; render(root, ctx, D); }, state.kv)]);
  controls.style.cssText = "display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-bottom:12px";

  const remark = (r) => [r.shared ? t("grShared", r.shared) : "", r.full ? t("grFullNote") : ""].filter(Boolean).join(" ");
  const table = el("table", { className: "ranktable" }, [
    el("thead", {}, [el("tr", {}, [cols.name, cols.kv, cols.region, cols.type, cols.mw, cols.upstream, cols.note]
      .map((h, i) => el("th", { className: [0, 2, 3, 5, 6].includes(i) ? "c" : "", textContent: h })))]),
    el("tbody", {}, (state.all ? shown : shown.slice(0, PAGE)).map((r) => el("tr", {}, [
      el("td", { className: "c", textContent: r.name }), el("td", { textContent: `${r.kv}kV` }),
      el("td", { className: "c", textContent: regionName(r.region) }), el("td", { className: "c", textContent: typeName(r.type) }),
      el("td", { textContent: mwText(r) }), el("td", { className: "c", textContent: r.upstream || "—" }),
      el("td", { className: "c", textContent: remark(r) }),
    ]))),
  ]);
  const tableCsv = () => [[cols.name, cols.kv, cols.region, cols.area, cols.type, cols.mw, cols.full, cols.upstream, cols.note],
    ...shown.map((r) => [r.name, r.kv, regionName(r.region), t("grAreas")[R[r.region].area], typeName(r.type),
      r.full ? "" : r.mw, r.full ? "Y" : "", r.upstream || "", remark(r)])];
  const tableCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("grTableTitle") })]),
    controls,
    el("p", { className: "note", textContent: t("grShown", shown.length, all.length) }),
    el("div", { className: "scroll" }, [table]),
    shown.length > PAGE ? el("button", { type: "button", className: "dl", textContent: state.all ? t("grLess") : t("grMore", shown.length),
      onclick: () => { state.all = !state.all; render(root, ctx, D); } }) : "",
    cardFoot([[t("grSrc"), D.source_url]], D.updated, downloadButton("taiwan-grid-capacity-substations.csv", tableCsv)),
  ]);

  root.replaceChildren(head, stats, chartCard, tableCard, proseCard(t("grReadTitle"), t("grRead"), t("grLimitsTitle"), t("grLimits")));
  requestAnimationFrame(() => {
    const rows = chartRows();
    hbarChart(chartBox, { rows, label: t("grChartLabel"), format: (v) => t("grCount", v),
      layers: BUCKETS.map((b, i) => ({ label: bucketLabels[i], color: cssVar(b.color) })) });
  });
}

addText({
  navGrid: "電網可併網容量",
  grTitle: "變電所再生能源可併網容量",
  grLead: (u) => `台電公布的 161kV、69kV 變電所「參考可併網容量」：再生能源案場在哪裡還有空間併網。資料版本：台電檢討更新日期 ${u}。`,
  grUnitSub: "座",
  grStat161: "161kV 變電所",
  grStat69: "69kV 變電所",
  grStatFull: (k) => `其中 ${k} 座已核畢（沒有剩餘容量）`,
  grStatBig: "161kV 剩 500 MW 以上",
  grStatBigNote: "單一併網點的參考值，不能相加",
  grStatUpdated: "台電資料版本",
  grStatUpdatedNote: "台電 PDF 上的檢討更新日期",
  grAllKv: "全部",
  grChartTitle: "各營業區處的變電所，依剩餘可併網容量分級（座數）",
  grChartLabel: "各營業區處變電所依剩餘可併網容量分級的橫條圖",
  grChartNote: "圖上數的是變電所座數，不是容量加總：各變電所的數字是「只有這個點在開發」時的參考值，相鄰變電所會互相影響，加起來會高估。",
  grBuckets: { b500: "剩 500 MW 以上", b100: "剩 100–499 MW", b1: "剩不到 100 MW", bFull: "已核畢" },
  grCount: (v) => `${v} 座`,
  grSrc: "台電 115 年 161kV／69kV 變電所再生能源參考可併網容量表",
  grTableTitle: "變電所查詢",
  grSearch: "搜尋變電所、上游變電所或區處",
  grAllRegions: "全部區處",
  grSortLabel: "排序",
  grSorts: { mw: "依剩餘容量（大到小）", pdf: "依台電表格順序" },
  grShown: (a, b) => `符合條件 ${a} / ${b} 座變電所。`,
  grMore: (n) => `顯示全部 ${n} 座`,
  grLess: "只顯示前 50 座",
  grCols: { name: "變電所", kv: "電壓", region: "營業區處", area: "地區", type: "變電所種類", mw: "剩餘可併網量 (MW)", full: "已核畢", upstream: "上游一次變電所（69kV）", note: "備註" },
  grAreas: { N: "北部", C: "中部", S: "南部", E: "東部" },
  grTypes: { "E/S": "超高壓變電所", "P/S": "一次變電所", "D/S": "配電變電所", "S/S": "二次變電所", "S/Y": "開關場" },
  grFull: "已核畢",
  grFullNote: "已核畢：容量已核配完，台電建議評估併入上一層電壓或共同升壓站。",
  grShared: (k) => `與「${k}」等相鄰變電所共用一個合計數字（台電備註）。`,
  grReadTitle: "怎麼看",
  grRead: [
    "「剩餘可併網量」是台電估計的參考值：這個變電所還能接多少 MW 的再生能源，而且假設附近沒有其他案子同時開發。",
    "69kV 的案子還要看上游的 161kV 一次變電所（表上「上游一次變電所」欄）：上游沒有空間，下面的 69kV 也接不進去。",
    "「已核畢」表示容量已經核配給已申請的案子。台電在備註裡常建議改接上一層電壓（例如 161kV 側）或「共同升壓站」。",
    "要找大案場（數十 MW 以上）的併網點，先看 161kV；屋頂型或小型地面型案場，多半接 22.8kV 以下的配電系統，不在這兩份表裡。",
  ],
  grLimitsTitle: "看數字時要注意",
  grLimits: [
    "台電說明：本表只供再生能源「不考慮相鄰併網點互斥」下的開發參考；實際可併網容量隨受理的案件逐件扣減，還要做系統衝擊分析。",
    "儲能設備不適用這張表：台電檢討儲能併網的方式和這張表的假設不同。",
    "公告容量包含輸配電層級 N-0 的可併網容量；各轄區用電負載和設備容量不同，數字差異很大。",
    "彰化沿海幾座變電所已保留給經濟部列管的離岸風電區塊開發，所以顯示已核畢。",
    "部分變電所台電只給一個合計數字（例如嘉義、新營、路園一帶），表上每一座都列同一個數字，並在備註說明。",
    "本頁從台電 PDF 逐列整理；如有出入，以台電公告為準。案場要正式申請時，請向台電申請併網容量檢討。",
  ],
}, {
  navGrid: "Grid hosting capacity",
  grTitle: "Renewable hosting capacity at substations",
  grLead: (u) => `Taipower's published "reference hosting capacity" for renewables at 161 kV and 69 kV substations: where new projects can still connect. Taipower review date: ${u}.`,
  grUnitSub: "",
  grStat161: "161 kV substations",
  grStat69: "69 kV substations",
  grStatFull: (k) => `${k} fully allocated (no capacity left)`,
  grStatBig: "161 kV with 500 MW or more left",
  grStatBigNote: "Per-site reference values; do not add them up",
  grStatUpdated: "Taipower data version",
  grStatUpdatedNote: "Review date printed on Taipower's PDFs",
  grAllKv: "All",
  grChartTitle: "Substations by business district and remaining hosting capacity (count)",
  grChartLabel: "Horizontal bar chart of substations by district and capacity band",
  grChartNote: "The chart counts substations, not megawatts: each value assumes only that site is being developed. Neighbouring substations affect each other, so adding them up overstates capacity.",
  grBuckets: { b500: "500 MW or more", b100: "100–499 MW", b1: "Under 100 MW", bFull: "Fully allocated" },
  grCount: (v) => `${v}`,
  grSrc: "Taipower 2026 reference hosting capacity tables (161 kV / 69 kV)",
  grTableTitle: "Substation search",
  grSearch: "Search substation, upstream substation or district",
  grAllRegions: "All districts",
  grSortLabel: "Sort",
  grSorts: { mw: "By remaining capacity (high to low)", pdf: "Taipower table order" },
  grShown: (a, b) => `${a} of ${b} substations match.`,
  grMore: (n) => `Show all ${n}`,
  grLess: "Show first 50 only",
  grCols: { name: "Substation", kv: "Voltage", region: "Business district", area: "Area", type: "Type", mw: "Remaining capacity (MW)", full: "Fully allocated", upstream: "Upstream primary substation (69 kV)", note: "Notes" },
  grAreas: { N: "North", C: "Central", S: "South", E: "East" },
  grTypes: { "E/S": "Extra-high-voltage substation", "P/S": "Primary substation", "D/S": "Distribution substation", "S/S": "Secondary substation", "S/Y": "Switchyard" },
  grFull: "Full",
  grFullNote: "Fully allocated: Taipower suggests connecting at the next voltage level or via a shared step-up substation.",
  grShared: (k) => `Shares one combined figure with neighbouring substations around ${k} (Taipower note).`,
  grReadTitle: "How to read this",
  grRead: [
    "Remaining capacity is Taipower's reference estimate of how many MW of renewables a substation can still take, assuming no other project nearby is developed at the same time.",
    "A 69 kV project also depends on its upstream 161 kV primary substation (the “upstream” column): if the upstream substation is full, the 69 kV one cannot take more either.",
    "“Fully allocated” means the capacity has been assigned to existing applications. Taipower often suggests the next voltage level (e.g. the 161 kV side) or a shared step-up substation.",
    "For utility-scale projects (tens of MW or more) start with 161 kV. Rooftop and small ground-mounted projects usually connect at 22.8 kV or below, which these tables do not cover.",
  ],
  grLimitsTitle: "Things to keep in mind",
  grLimits: [
    "Taipower: the tables are for reference only and ignore mutual exclusivity between neighbouring connection points. Actual capacity is reduced case by case and requires a system impact study.",
    "Battery storage is not covered: Taipower assesses storage connections differently.",
    "Published values include N-0 hosting capacity at transmission and distribution level, and vary with local load and equipment.",
    "Several coastal Changhua substations are reserved for offshore wind zonal development managed by the Ministry of Economic Affairs, so they show as fully allocated.",
    "For some groups (e.g. around Chiayi, Xinying and Luyuan) Taipower gives one combined figure; every substation in the group shows that figure, with a note.",
    "Transcribed row by row from Taipower's PDFs; Taipower's publication prevails. Formal projects must apply to Taipower for a capacity review.",
  ],
});
