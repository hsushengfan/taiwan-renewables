// 資料中心用電估算器（#datacenter）
//
// 輸入 IT 負載（MW）或 GPU 伺服器台數，算出：
//   平均用電、每年用電量、占台灣全年用電的比例、沒有綠電時的排碳量、
//   要買多少綠電（＝多少張 T-REC）、需要多少 MW 的太陽光電或風力。
//
// 公式（全部寫在頁面上，讓使用者可以自己驗算）：
//   IT 尖峰負載 (MW) ＝ 直接輸入，或 伺服器台數 × 每台最大功率 (kW) ÷ 1000
//   設施平均負載 (MW) ＝ IT 尖峰負載 × 平均使用率 × PUE
//   每年用電量 (MWh) ＝ 設施平均負載 × 8,760 小時
//   排碳量 (公噸 CO2e) ＝ 每年用電量 × 電力排碳係數（公斤/度 ＝ 公噸/MWh）
//   需要的綠電 (MWh) ＝ 每年用電量 × 綠電目標比例；1 張 T-REC ＝ 1 MWh
//   需要的太陽光電 (MW) ＝ 需要的綠電 ÷ (容量因數 × 8,760)
//
// 預設值的出處列在 SOURCES；使用者都可以改。只有「全國直轉供成交量」是向資料庫即時讀的（api_market）。

import { getMarket } from "../api.js";
import { addText, t, getLang } from "../i18n.js";
import { el, fmt } from "../util.js";
import { downloadButton, cardFoot } from "../download.js";
import { crumbs } from "./category.js";
import { stat, proseCard } from "./greenmarket.js";

export const autoRefresh = false;
export const showFilters = false;

const HOURS = 8760;
// 伺服器：NVIDIA 官方規格的「系統最大功率」
const SERVERS = {
  dgx_h100: { kw: 10.2, url: "https://docs.nvidia.com/dgx/dgxh100-user-guide/introduction-to-dgxh100.html" },
  dgx_b200: { kw: 14.3, url: "https://docs.nvidia.com/dgx/dgxb200-user-guide/introduction-to-dgxb200.html" },
  custom: { kw: 10, url: null },
};
// 預設值（2026-12-24 查證）
const DEFAULTS = {
  mode: "mw", itMw: 50, server: "dgx_b200", servers: 1000, customKw: 10,
  util: 70,          // 假設：平均功率 ÷ 最大功率
  pue: 1.52,         // Uptime Institute Global Data Center Survey 2026 全球平均
  ef: 0.466,         // 能源署 114 年度產業電力排碳係數（公斤 CO2e/度）
  re: 100,           // 綠電目標（%）
  cfSolar: 13.3,     // 能源署統計 2023–2025 太陽光電平均容量因數
  cfWind: 34.3,      // 能源署統計 2023–2025 風力（陸域＋離岸）平均容量因數
};
const TW_2025_TWH = 283.01;   // 114 年全國用電量 2,830.1 億度（114 年度全國電力資源供需報告，圖 2-1）

const SOURCES = {
  pue: "https://intelligence.uptimeinstitute.com/pdf-download/node/156402",   // UII Update 518（2026-08）：2026 年調查平均 PUE 1.52
  ef: "https://www.moea.gov.tw/MNS/populace/SDGs/SDGs.aspx?menu_id=44734",
  efNews: "https://technews.tw/?p=1565723",
  cfCap: "https://data.gov.tw/dataset/16480",
  cfGen: "https://data.gov.tw/dataset/16481",
  tw: "https://www.moeaea.gov.tw/ECW/populace/content/ContentDesc.aspx?menu_id=27046",   // 114 年度全國電力資源供需報告
  trec: "https://www.trec.org.tw/",
};

const state = { ...DEFAULTS };

export async function load() {
  let market = null;
  try { market = await getMarket(); } catch { /* 讀不到就不顯示和全國成交量的比較 */ }
  return { market };
}

export function compute(s) {
  const itMw = s.mode === "mw" ? Number(s.itMw) : (Number(s.servers) * (s.server === "custom" ? Number(s.customKw) : SERVERS[s.server].kw)) / 1000;
  const avgMw = itMw * (Number(s.util) / 100) * Number(s.pue);
  const mwhYear = avgMw * HOURS;
  const tco2 = mwhYear * Number(s.ef);
  const reMwh = mwhYear * (Number(s.re) / 100);
  return {
    itMw, avgMw, mwhYear, tco2, reMwh, trec: Math.ceil(reMwh),
    solarMw: reMwh / ((Number(s.cfSolar) / 100) * HOURS),
    windMw: reMwh / ((Number(s.cfWind) / 100) * HOURS),
    twShare: mwhYear / (TW_2025_TWH * 1e6),
  };
}

export function render(root, ctx, data) {
  const rerender = () => render(root, ctx, data);
  const L = t("dcInputs");
  const r = compute(state);
  const market = data.market;
  const lastFull = market ? (market.totals || []).filter((x) => !(market.as_of && Number(market.as_of.slice(0, 4)) === x.year)).pop() : null;

  const head = el("div", { className: "pagehead" }, [
    crumbs([[t("navOverview"), "#"], [t("navDatacenter")]]),
    el("h2", { className: "pagetitle", textContent: t("dcTitle") }),
    el("p", { className: "sub", textContent: t("dcLead") }),
  ]);

  // ---- 輸入 ----
  const field = (label, input, note) => el("label", { className: "dcfield" }, [el("span", { className: "l", textContent: label }), input, note ? el("span", { className: "n", textContent: note }) : ""]);
  const num = (key, step = "any", min = 0) => {
    const i = el("input", { type: "number", step, min, value: state[key], className: "datepick" });
    i.onchange = () => { const v = Number(i.value); if (Number.isFinite(v) && v >= 0) { state[key] = v; rerender(); } };
    return i;
  };
  const modeSeg = el("div", { className: "seg", role: "group" }, ["mw", "gpu"].map((m) => {
    const b = el("button", { type: "button", textContent: L.modes[m], onclick: () => { state.mode = m; rerender(); } });
    b.setAttribute("aria-pressed", String(state.mode === m));
    return b;
  }));
  const serverSel = el("select", { className: "datepick" }, Object.keys(SERVERS).map((k) => {
    const o = el("option", { value: k, textContent: L.serverNames[k] });
    o.selected = state.server === k;
    return o;
  }));
  serverSel.onchange = () => { state.server = serverSel.value; rerender(); };
  const loadFields = state.mode === "mw"
    ? [field(L.itMw, num("itMw"), L.itMwNote)]
    : [field(L.server, serverSel, state.server === "custom" ? "" : L.serverNote(SERVERS[state.server].kw)),
      ...(state.server === "custom" ? [field(L.customKw, num("customKw"))] : []),
      field(L.serverCount, num("servers", "1"), L.itFromServers(fmt(r.itMw, 1)))];
  const reset = el("button", { type: "button", className: "dl", textContent: t("dcReset"), onclick: () => { Object.assign(state, DEFAULTS); rerender(); } });
  const inputs = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("dcInputTitle") })]),
    modeSeg,
    el("div", { className: "dcgrid" }, [
      ...loadFields,
      field(L.util, num("util", "1"), L.utilNote),
      field(L.pue, num("pue", "0.01", 1), L.pueNote),
      field(L.re, num("re", "1"), L.reNote),
      field(L.ef, num("ef", "0.001"), L.efNote),
      field(L.cfSolar, num("cfSolar", "0.1"), L.cfNote),
      field(L.cfWind, num("cfWind", "0.1"), L.cfNote),
    ]),
    reset,
  ]);

  // ---- 結果 ----
  const O = t("dcOut");
  const marketShare = lastFull && lastFull.direct_mwh ? r.reMwh / Number(lastFull.direct_mwh) : null;
  const stats = el("div", { className: "stats" }, [
    stat(O.avgMw, fmt(r.avgMw, 1), "MW", O.avgMwNote(fmt(r.itMw, 1))),
    stat(O.year, fmt(r.mwhYear / 1000, 1), "GWh", O.yearNote(fmt(r.mwhYear / 1e5, 2), (r.twShare * 100).toFixed(2)), true),
    stat(O.co2, fmt(r.tco2, 0), O.tonnes, O.co2Note(state.ef)),
    stat(O.re, fmt(r.reMwh, 0), "MWh", O.reNote(fmt(r.trec, 0))),
    stat(O.solar, fmt(r.solarMw, 0), "MW", O.solarNote(state.cfSolar)),
    stat(O.wind, fmt(r.windMw, 0), "MW", O.windNote(state.cfWind)),
  ]);
  const compare = marketShare != null
    ? el("p", { className: "note", textContent: O.market(lastFull.year, fmt(Number(lastFull.direct_mwh) / 1e6, 2), (marketShare * 100).toFixed(1)) }) : "";

  const csv = () => [
    [O.csvItem, O.csvValue, O.csvUnit, O.csvSource],
    [L.modes[state.mode], state.mode === "mw" ? state.itMw : `${state.servers} × ${state.server === "custom" ? state.customKw : SERVERS[state.server].kw} kW`, "", state.mode === "gpu" && state.server !== "custom" ? SERVERS[state.server].url : ""],
    [O.csvIt, r.itMw.toFixed(3), "MW", ""],
    [L.util, state.util, "%", O.csvAssumption],
    [L.pue, state.pue, "", SOURCES.pue],
    [L.ef, state.ef, "kgCO2e/kWh", SOURCES.ef],
    [L.re, state.re, "%", ""],
    [L.cfSolar, state.cfSolar, "%", SOURCES.cfGen],
    [L.cfWind, state.cfWind, "%", SOURCES.cfGen],
    [O.avgMw, r.avgMw.toFixed(3), "MW", ""],
    [O.year, r.mwhYear.toFixed(0), "MWh", ""],
    [O.twCsv, (r.twShare * 100).toFixed(3), "%", SOURCES.tw],
    [O.co2, r.tco2.toFixed(0), "tCO2e", ""],
    [O.re, r.reMwh.toFixed(0), "MWh", ""],
    [O.trecCsv, r.trec, "", SOURCES.trec],
    [O.solar, r.solarMw.toFixed(1), "MW", ""],
    [O.wind, r.windMw.toFixed(1), "MW", ""],
  ];
  const results = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("dcOutTitle") })]),
    stats, compare,
    el("pre", { className: "note dcformula", textContent: O.formula(fmt(r.itMw, 2), state.util, state.pue, fmt(r.avgMw, 2), fmt(r.mwhYear, 0)) }),
    cardFoot([[O.srcNvidia, SERVERS.dgx_b200.url], [O.srcPue, SOURCES.pue], [O.srcEf, SOURCES.ef], [O.srcCf, SOURCES.cfGen], [O.srcTw, SOURCES.tw]], "",
      downloadButton("taiwan-datacenter-electricity-estimate.csv", csv)),
  ]);

  root.replaceChildren(head, inputs, results, proseCard(t("dcMethodTitle"), t("dcMethod"), t("dcLimitsTitle"), t("dcLimits")));
}

addText({
  navGroupTools: "試算工具",
  navDatacenter: "資料中心用電估算器",
  dcTitle: "資料中心用電估算器",
  dcLead: "輸入資料中心的 IT 負載或 GPU 伺服器數量，估算每年用電量、排碳量，以及要用綠電的話需要買多少綠電、相當於多少太陽光電或風力的裝置容量。所有預設值都附出處，也都可以自己改。",
  dcInputTitle: "輸入",
  dcReset: "回到預設值",
  dcInputs: {
    modes: { mw: "直接輸入 IT 負載", gpu: "用 GPU 伺服器數量推算" },
    itMw: "IT 尖峰負載（MW）", itMwNote: "伺服器、儲存、網路設備的最大用電，不含冷卻",
    server: "伺服器型號",
    serverNames: { dgx_h100: "NVIDIA DGX H100（8 顆 GPU）", dgx_b200: "NVIDIA DGX B200（8 顆 GPU）", custom: "自訂每台功率" },
    serverNote: (kw) => `NVIDIA 官方規格：每台最大 ${kw} kW`,
    customKw: "每台最大功率（kW）",
    serverCount: "伺服器台數", itFromServers: (mw) => `＝ IT 尖峰負載 ${mw} MW`,
    util: "平均使用率（%）", utilNote: "假設：一整年的平均功率 ÷ 最大功率，依實際運轉調整",
    pue: "PUE（電力使用效率）", pueNote: "預設 1.52：Uptime Institute 2026 年調查的全球平均；大型新資料中心通常更低",
    re: "綠電目標（%）", reNote: "例如 RE100 是 100%",
    ef: "電力排碳係數（公斤 CO2e/度）", efNote: "預設 0.466：能源署 114 年度產業電力排碳係數（公用售電業整體為 0.467）",
    cfSolar: "太陽光電容量因數（%）", cfWind: "風力容量因數（%）",
    cfNote: "預設：能源署統計 2023–2025 年的全國平均",
  },
  dcOutTitle: "結果",
  dcOut: {
    avgMw: "設施平均用電", avgMwNote: (it) => `IT 尖峰 ${it} MW × 使用率 × PUE`,
    year: "每年用電量", yearNote: (yi, pct) => `${yi} 億度，約占台灣 114 年全國用電的 ${pct}%`,
    co2: "沒有綠電時的排碳量", tonnes: "公噸 CO2e/年", co2Note: (ef) => `用電量 × ${ef} 公斤/度`,
    re: "需要的綠電", reNote: (n) => `＝ ${n} 張 T-REC（1 張＝1 MWh）`,
    solar: "如果全用太陽光電", solarNote: (cf) => `需要的裝置容量，容量因數 ${cf}%`,
    wind: "如果全用風力", windNote: (cf) => `需要的裝置容量，容量因數 ${cf}%`,
    market: (y, twh, pct) => `比較：${y} 年全台灣透過轉供、直供成交的綠電約 ${twh} TWh（T-REC），這個資料中心需要的綠電約是它的 ${pct}%。`,
    formula: (it, u, p, avg, mwh) => `計算：${it} MW × ${u}% × PUE ${p} ＝ ${avg} MW（平均）× 8,760 小時 ＝ ${mwh} MWh／年`,
    srcNvidia: "NVIDIA DGX 規格", srcPue: "Uptime Institute PUE 調查", srcEf: "經濟部電力排碳係數", srcCf: "能源署發電量與裝置容量統計", srcTw: "能源署電力供需報告",
    csvItem: "項目", csvValue: "數值", csvUnit: "單位", csvSource: "出處", csvAssumption: "假設",
    csvIt: "IT 尖峰負載", twCsv: "占台灣 114 年全國用電", trecCsv: "T-REC 張數",
  },
  dcMethodTitle: "怎麼算、預設值從哪裡來",
  dcMethod: [
    "設施平均用電 ＝ IT 尖峰負載 × 平均使用率 × PUE；每年用電量 ＝ 平均用電 × 8,760 小時。PUE 是整個資料中心的用電 ÷ IT 設備的用電，包含冷卻、配電損失。",
    "GPU 伺服器的功率用 NVIDIA 官方規格的系統最大功率：DGX H100 每台 10.2 kW、DGX B200 每台 14.3 kW（各 8 顆 GPU，含 CPU、記憶體、網路）。實際平均用電比最大功率低，所以要乘上平均使用率；70% 是本站的假設，請依實際狀況調整。",
    "PUE 預設 1.52，是 Uptime Institute 2026 年全球資料中心調查的平均值；依規模加權的平均是 1.36。",
    "電力排碳係數預設用能源署公布的 114 年度「產業電力排碳係數」0.466 公斤 CO2e/度，這是企業做溫室氣體盤查時使用的係數；台電系統整體（公用售電業）是 0.467。",
    "容量因數用能源署公開的全國發電量和裝置容量（政府資料開放平台）計算：每年發電量 ÷（年初與年底裝置容量的平均 × 8,760），再取 2023–2025 年平均。太陽光電約 13.3%、風力（陸域加離岸）約 34.3%。",
    "台灣全年用電用 114 年度全國電力資源供需報告的 2,830.1 億度。",
  ],
  dcLimitsTitle: "使用時要注意",
  dcLimits: [
    "這是粗估：實際用電要看伺服器型號、工作負載、冷卻方式和當地氣候。",
    "「需要多少 MW 的太陽光電或風力」只算每年的總電量，沒有考慮每個小時的供需是否對得上；要做到 24 小時都用綠電，需要的容量會更多，也需要儲能。",
    "離岸風場的容量因數通常比陸域高，這裡用的是陸域加離岸的全國平均。",
  ],
}, {
  navGroupTools: "Calculators",
  navDatacenter: "Data centre electricity estimator",
  dcTitle: "Data centre electricity estimator",
  dcLead: "Enter a data centre's IT load or number of GPU servers to estimate annual electricity use, emissions, and how much green power it would need, in certificates and in solar or wind capacity. Every default has a source and can be changed.",
  dcInputTitle: "Inputs",
  dcReset: "Reset to defaults",
  dcInputs: {
    modes: { mw: "Enter IT load", gpu: "From number of GPU servers" },
    itMw: "Peak IT load (MW)", itMwNote: "Maximum power of servers, storage and network, excluding cooling",
    server: "Server model",
    serverNames: { dgx_h100: "NVIDIA DGX H100 (8 GPUs)", dgx_b200: "NVIDIA DGX B200 (8 GPUs)", custom: "Custom power per server" },
    serverNote: (kw) => `NVIDIA specification: ${kw} kW maximum per system`,
    customKw: "Maximum power per server (kW)",
    serverCount: "Number of servers", itFromServers: (mw) => `= peak IT load of ${mw} MW`,
    util: "Average utilisation (%)", utilNote: "Assumption: average power over a year ÷ maximum power; adjust to your operations",
    pue: "PUE (power usage effectiveness)", pueNote: "Default 1.52: global average in Uptime Institute's 2026 survey; large new facilities are usually lower",
    re: "Green power target (%)", reNote: "For example, 100% for RE100",
    ef: "Grid emission factor (kg CO2e/kWh)", efNote: "Default 0.466: Energy Administration's 2025 industrial emission factor (0.467 for the utility as a whole)",
    cfSolar: "Solar capacity factor (%)", cfWind: "Wind capacity factor (%)",
    cfNote: "Default: national average for 2023–2025 from Energy Administration statistics",
  },
  dcOutTitle: "Results",
  dcOut: {
    avgMw: "Average facility load", avgMwNote: (it) => `${it} MW peak IT × utilisation × PUE`,
    year: "Annual electricity use", yearNote: (yi, pct) => `about ${pct}% of Taiwan's 2025 electricity consumption`,
    co2: "Emissions without green power", tonnes: "t CO2e/yr", co2Note: (ef) => `electricity × ${ef} kg/kWh`,
    re: "Green power needed", reNote: (n) => `= ${n} T-RECs (1 certificate = 1 MWh)`,
    solar: "If all from solar", solarNote: (cf) => `capacity needed at a ${cf}% capacity factor`,
    wind: "If all from wind", windNote: (cf) => `capacity needed at a ${cf}% capacity factor`,
    market: (y, twh, pct) => `For comparison: about ${twh} TWh of green electricity was bought through wheeling and direct supply across Taiwan in ${y} (T-REC); this data centre would need about ${pct}% of that.`,
    formula: (it, u, p, avg, mwh) => `Calculation: ${it} MW × ${u}% × PUE ${p} = ${avg} MW average × 8,760 hours = ${mwh} MWh a year`,
    srcNvidia: "NVIDIA DGX specifications", srcPue: "Uptime Institute PUE survey", srcEf: "MOEA grid emission factor", srcCf: "Energy Administration generation and capacity statistics", srcTw: "Energy Administration supply and demand report",
    csvItem: "Item", csvValue: "Value", csvUnit: "Unit", csvSource: "Source", csvAssumption: "Assumption",
    csvIt: "Peak IT load", twCsv: "Share of Taiwan's 2025 consumption", trecCsv: "Number of T-RECs",
  },
  dcMethodTitle: "How it works and where the defaults come from",
  dcMethod: [
    "Average facility load = peak IT load × average utilisation × PUE; annual electricity = average load × 8,760 hours. PUE is total facility power ÷ IT power, covering cooling and distribution losses.",
    "GPU servers use NVIDIA's published maximum system power: 10.2 kW for a DGX H100 and 14.3 kW for a DGX B200 (8 GPUs each, including CPUs, memory and networking). Average power is lower than maximum, hence the utilisation factor; 70% is this site's assumption, so adjust it to your case.",
    "Default PUE 1.52 is the global average in Uptime Institute's 2026 data centre survey; the capacity-weighted average is 1.36.",
    "The default emission factor is the Energy Administration's 2025 industrial electricity emission factor of 0.466 kg CO2e/kWh, used by companies for greenhouse gas inventories; the utility-wide figure is 0.467.",
    "Capacity factors come from the Energy Administration's national generation and capacity data on the government open data platform: annual generation ÷ (average of start- and end-of-year capacity × 8,760), averaged over 2023–2025. About 13.3% for solar and 34.3% for wind (onshore and offshore).",
    "Taiwan's annual consumption is 283.0 TWh, from the 2025 national power supply and demand report.",
  ],
  dcLimitsTitle: "Things to keep in mind",
  dcLimits: [
    "This is a rough estimate: actual use depends on server models, workloads, cooling and local climate.",
    "The solar and wind capacity only matches the annual total, not hour by hour. Matching every hour (24/7 green power) needs more capacity and storage.",
    "Offshore wind usually has a higher capacity factor than onshore; the default is the national average of both.",
  ],
});
