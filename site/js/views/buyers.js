// 綠電買家排名頁（#buyers）
//
//   1. 分頁：依集團／依公司
//   2. 搜尋框：輸入名稱篩選
//   3. 橫向長條圖：前 20 名的累計直轉供成交量（依年份堆疊）；依某一年排序時只畫那一年
//   4. 表格：前 50 名（可以展開全部），每一年一欄、占全市場比例、另外單獨買的憑證、向幾家買、來自幾個案場、能源別
//   5. 集團對照表（每一列都有出處）、排名怎麼算、看排名時要注意
//
// 資料用 api_buyers() 讀（見 supabase/migrations/029_green_market.sql）。
// 資料庫給的是每一家「公司」；「集團」在這裡把同一集團的公司加起來
// （賣方家數、案場數不能直接相加，集團的這兩個數字由資料庫另外算好）。

import { getBuyers } from "../api.js";
import { t, getLang } from "../i18n.js";
import { el, cssVar, fmt } from "../util.js";
import { hbarChart } from "../charts.js";
import { downloadButton, cardFoot } from "../download.js";
import { crumbs } from "./category.js";
import { TREC_DIRECT_URL, TREC_SELF_URL, energyName, sortEnergies, mwh, pctText, csvNum, yearHead, buyerHref, legend, proseCard, shortName } from "./greenmarket.js";

export const autoRefresh = false;
export const showFilters = false;

const SHOWN = 50;
let tab = "group";
let query = "";
let showAll = false;
const sorts = { group: { key: "cum", dir: "desc" }, company: { key: "cum", dir: "desc" } };

export async function load() {
  return { buyers: await getBuyers() };
}

// 公司 → 集團：把同一集團的公司加起來
export function buildGroups(d) {
  const extra = Object.fromEntries((d.groups || []).map((g) => [g.grp, g]));
  const map = new Map();
  for (const c of d.companies || []) {
    const key = c.group || c.name;
    let g = map.get(key);
    if (!g) {
      g = { name: key, name_en: c.group_en || null, members: [], direct_mwh: 0, self_mwh: 0, by_year: {}, by_energy: {}, sellers: c.sellers, cases: c.cases, first_year: c.first_year };
      map.set(key, g);
    }
    g.members.push(c.name);
    g.direct_mwh += Number(c.direct_mwh || 0);
    g.self_mwh += Number(c.self_mwh || 0);
    for (const [y, v] of Object.entries(c.by_year || {})) g.by_year[y] = (g.by_year[y] || 0) + Number(v);
    for (const [e, v] of Object.entries(c.by_energy || {})) g.by_energy[e] = (g.by_energy[e] || 0) + Number(v);
    g.first_year = Math.min(g.first_year, c.first_year);
  }
  return [...map.values()].map((g) => {
    if (extra[g.name]) { g.sellers = extra[g.name].sellers; g.cases = extra[g.name].cases; }
    if (!g.direct_mwh) g.direct_mwh = null;
    if (!g.self_mwh) g.self_mwh = null;
    return g;
  });
}

// 排名（依累計直轉供，大到小；沒有直轉供、只單獨買憑證的排在最後、沒有名次）
function ranked(list) {
  const out = [...list].sort((a, b) => (Number(b.direct_mwh) || 0) - (Number(a.direct_mwh) || 0) || a.name.localeCompare(b.name));
  out.forEach((r, i) => { r.rank = r.direct_mwh ? i + 1 : null; });
  return out;
}

const yearVal = (r, y) => (r.by_year && r.by_year[String(y)] != null ? Number(r.by_year[String(y)]) : null);
const sortVal = (r, key) => (key === "cum" ? Number(r.direct_mwh) || null : yearVal(r, key));
function sorted(list, { key, dir }) {
  return [...list].sort((a, b) => {
    const va = sortVal(a, key), vb = sortVal(b, key);
    if (va == null && vb == null) return (a.rank ?? 1e9) - (b.rank ?? 1e9);
    if (va == null) return 1;
    if (vb == null) return -1;
    return (dir === "desc" ? vb - va : va - vb) || (a.rank ?? 1e9) - (b.rank ?? 1e9);
  });
}

// 集團的顯示名稱：英文介面有英文集團名稱就用英文
export const groupLabel = (name, en) => (getLang() === "en" && en) || name;

export function render(root, ctx, data) {
  const d = data.buyers;
  const asOf = d.as_of || "";
  const years = d.years || [];
  const rerender = () => render(root, ctx, data);
  const yh = (y) => yearHead(y, asOf);
  if (!data._groups) data._groups = ranked(buildGroups(d));
  if (!data._companies) data._companies = ranked((d.companies || []).map((c) => ({ ...c })));
  const all = tab === "group" ? data._groups : data._companies;
  const marketTotal = Object.values(d.direct_by_year || {}).reduce((a, v) => a + Number(v || 0), 0);
  const sort = sorts[tab];
  const q = query.trim().toLowerCase();
  const filtered = q ? all.filter((r) => r.name.toLowerCase().includes(q) || (r.name_en || "").toLowerCase().includes(q)
    || (r.group || "").toLowerCase().includes(q) || (r.members || []).some((m) => m.toLowerCase().includes(q))) : all;
  const rows = sorted(filtered, sort);
  const shown = showAll || q ? rows : rows.slice(0, SHOWN);
  const cols = t("byCols");
  const label = (r) => (tab === "group" ? groupLabel(r.name, r.name_en) : r.name);
  const energies = (r) => sortEnergies(Object.keys(r.by_energy || {})).map(energyName).join(getLang() === "en" ? ", " : "、");
  const sep = getLang() === "en" ? " · " : "　";

  const head = el("div", { className: "pagehead" }, [
    crumbs([[t("navOverview"), "#"], [t("navBuyers")]]),
    el("h2", { className: "pagetitle", textContent: t("byTitle") }),
    el("p", { className: "sub", textContent: t("byLead") + (asOf ? `${sep}${t("coAsOf", asOf)}` : "") }),
  ]);

  const tabs = el("div", { className: "seg", role: "tablist" }, ["group", "company"].map((k) => {
    const b = el("button", { type: "button", role: "tab", textContent: t("byTabs")[k], onclick: () => { tab = k; showAll = false; rerender(); } });
    b.setAttribute("aria-pressed", String(tab === k));
    b.setAttribute("aria-selected", String(tab === k));
    return b;
  }));
  const search = el("input", { type: "search", className: "datepick", placeholder: t("bySearch"), value: query });
  search.setAttribute("aria-label", t("bySearch"));
  search.style.minWidth = "220px";
  search.oninput = () => {
    query = search.value;
    const pos = search.selectionStart;
    rerender();
    const s = root.querySelector("input[type=search]");
    if (s) { s.focus(); s.setSelectionRange(pos, pos); }
  };
  const controls = el("div", { className: "filters" }, [tabs, search]);
  controls.style.cssText = "display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-bottom:12px";

  // ---- 長條圖：前 20 ----
  const top = rows.slice(0, 20);
  const byYear = sort.key !== "cum";
  const yearColor = (i, n) => `color-mix(in srgb, ${cssVar("--g4")} ${n <= 1 ? 100 : Math.round(12 + (88 * i) / (n - 1))}%, ${cssVar("--surface")})`;
  const layers = byYear ? [{ label: String(sort.key), color: cssVar("--g4") }] : years.map((y, i) => ({ label: yh(y), color: yearColor(i, years.length) }));
  const chartBox = el("div");
  const chartCsv = () => [
    [cols.name, ...(byYear ? [`${yh(sort.key)} (MWh)`] : [...years.map((y) => `${yh(y)} (MWh)`), `${cols.cum} (MWh)`])],
    ...top.map((r) => [r.name, ...(byYear ? [csvNum(yearVal(r, sort.key))] : [...years.map((y) => csvNum(yearVal(r, y))), csvNum(r.direct_mwh)])]),
  ];
  const chartCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("byChartTitle", byYear ? t("byChartYear", yh(sort.key)) : t("byChartCum")) })]),
    byYear ? "" : legend(layers.map((l) => [l.label, l.color])), chartBox,
    cardFoot([[t("mkSrc"), TREC_DIRECT_URL]], asOf, downloadButton(`taiwan-green-power-buyers-${tab}-top20.csv`, chartCsv)),
  ]);

  // ---- 表格 ----
  const sortButton = (key, text) => {
    const active = sort.key === key;
    const th = el("th", {}, [el("button", {
      type: "button", className: "thsort", textContent: text,
      onclick: () => { sorts[tab] = active ? { key, dir: sort.dir === "desc" ? "asc" : "desc" } : { key, dir: "desc" }; rerender(); },
    })]);
    th.setAttribute("aria-sort", active ? (sort.dir === "desc" ? "descending" : "ascending") : "none");
    return th;
  };
  const headRow = el("tr", {}, [
    el("th", { className: "c sticky", textContent: cols.name }),
    el("th", { textContent: cols.rank }),
    tab === "group" ? el("th", { textContent: cols.members }) : el("th", { className: "c", textContent: cols.group }),
    sortButton("cum", cols.cum), el("th", { textContent: cols.share }),
    ...years.map((y) => sortButton(y, yh(y))),
    el("th", { textContent: cols.self }), el("th", { textContent: cols.sellers }), el("th", { textContent: cols.cases }),
    el("th", { className: "c", textContent: cols.energy }),
  ]);
  const bodyRows = shown.map((r) => el("tr", {}, [
    el("td", { className: "c sticky" }, [el("a", { href: buyerHref(r.name), textContent: label(r) })]),
    el("td", { textContent: r.rank ?? "—" }),
    tab === "group" ? el("td", { textContent: r.members.length })
      : el("td", { className: "c" + (r.group && r.group !== r.name ? "" : " dim") }, [r.group && r.group !== r.name ? el("a", { href: buyerHref(r.group), textContent: groupLabel(r.group, r.group_en) }) : "—"]),
    el("td", { textContent: mwh(r.direct_mwh), className: sort.key === "cum" ? "sortcol" : "" }),
    el("td", { textContent: r.direct_mwh ? pctText(Number(r.direct_mwh) / marketTotal) : "—" }),
    ...years.map((y) => el("td", { textContent: mwh(yearVal(r, y)), className: (sort.key === y ? "sortcol " : "") + (yearVal(r, y) == null ? "dim" : "") })),
    el("td", { textContent: mwh(r.self_mwh), className: r.self_mwh ? "" : "dim" }),
    el("td", { textContent: fmt(r.sellers || null, 0) }), el("td", { textContent: fmt(r.cases || null, 0) }),
    el("td", { className: "c", textContent: energies(r) }),
  ]));
  const tableCsv = () => [
    [cols.rank, cols.name, ...(tab === "group" ? [getLang() === "en" ? "Group (English)" : "集團英文名稱", cols.members, getLang() === "en" ? "Companies in group" : "集團內公司"] : [cols.group]),
      `${cols.cum} (MWh)`, cols.share, ...years.map((y) => `${yh(y)} (MWh)`), `${cols.self} (MWh)`, cols.sellers, cols.cases, cols.energy],
    ...rows.map((r) => [r.rank ?? "", r.name, ...(tab === "group" ? [r.name_en || "", r.members.length, r.members.join(" / ")] : [r.group || ""]),
      csvNum(r.direct_mwh), r.direct_mwh ? csvNum(Number(r.direct_mwh) / marketTotal, 6) : "", ...years.map((y) => csvNum(yearVal(r, y))),
      csvNum(r.self_mwh), r.sellers ?? "", r.cases ?? "", energies(r)]),
  ];
  const moreBtn = rows.length > SHOWN && !q
    ? el("button", { type: "button", className: "dl", textContent: showAll ? t("byShowLess") : t("byShowAll", rows.length), onclick: () => { showAll = !showAll; rerender(); } })
    : "";
  const tableCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: q ? t("byTableFound", rows.length) : t("byTableTitle", shown.length, rows.length) })]),
    el("p", { className: "note", textContent: t("bySortHint") }),
    el("div", { className: "scroll" }, [el("table", { className: "ranktable" }, [el("thead", {}, [headRow]), el("tbody", {}, bodyRows)])]),
    moreBtn,
    cardFoot([[t("mkSrc"), TREC_DIRECT_URL], [t("mkSrcSelf"), TREC_SELF_URL]], asOf,
      downloadButton(`taiwan-green-power-buyers-${tab}-all.csv`, tableCsv)),
  ]);

  // ---- 集團對照表 ----
  const gc = t("byGroupsCols");
  const src = d.group_sources || [];
  const groupTable = el("table", { className: "ranktable" }, [
    el("thead", {}, [el("tr", {}, [gc.group, gc.company, gc.relation, gc.source, gc.checked].map((h, i) => el("th", { className: i < 3 ? "c" : "c", textContent: h })))]),
    el("tbody", {}, src.map((g) => el("tr", {}, [
      el("td", { className: "c" }, [el("a", { href: buyerHref(g.group_zh), textContent: groupLabel(g.group_zh, g.group_en) })]),
      el("td", { className: "c", textContent: g.company_key }),
      el("td", { className: "c", textContent: g.relation_zh || "" }),
      el("td", { className: "c" }, [el("a", { href: g.source_url, target: "_blank", rel: "noopener", textContent: new URL(g.source_url).hostname })]),
      el("td", { textContent: g.checked_on }),
    ]))),
  ]);
  const groupCsv = () => [[gc.group, getLang() === "en" ? "Group (English)" : "集團英文名稱", gc.company, gc.relation, gc.source, gc.checked],
    ...src.map((g) => [g.group_zh, g.group_en || "", g.company_key, g.relation_zh || "", g.source_url, g.checked_on])];
  const groupCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("byGroupsTitle") })]),
    el("div", { className: "scroll" }, [groupTable]),
    cardFoot([[getLang() === "en" ? "Compiled by hand from the sources listed" : "依表中出處人工整理", null]], "", downloadButton("taiwan-green-power-buyer-groups.csv", groupCsv)),
  ]);

  const explain = proseCard(t("byMethodTitle"), t("byMethod"), t("byLimitsTitle"), t("byLimits"));

  root.replaceChildren(head, controls, chartCard, tableCard, groupCard, explain);
  requestAnimationFrame(() => hbarChart(chartBox, {
    rows: top.map((r) => ({ label: shortName(label(r)), href: buyerHref(r.name), values: byYear ? [yearVal(r, sort.key)] : years.map((y) => yearVal(r, y)) })),
    layers, label: t("byChartLabel"), format: (v) => fmt(v, 0), title: (i) => top[i].name,
  }));
}
