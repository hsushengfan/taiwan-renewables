// 綠電 vs 科技業用電頁（#tech）
//
//   科技業每年用多少電（台電行業別售電量），又買了多少綠電（T-REC 直轉供，依證交所產業別），
//   綠電大約占科技業用電的幾成。
//
//   用電：site/data/tech_power.json（scripts/build_tech_power.py 從台電開放資料整理，每年更新一次）
//   綠電：api_tech_green()（supabase/migrations/030_buyer_industry.sql，每月隨 T-REC 更新）
//
//   「科技製造業」的定義：
//     用電端：行業標準分類 26 電子零組件製造業＋27 電腦、電子產品及光學製品製造業
//     綠電端：證交所產業別 24 半導體、25 電腦及週邊設備、26 光電、28 電子零組件、31 其他電子
//   綠電占比（估算）＝ 科技製造業買的綠電 ÷（台電賣給科技製造業的電＋科技製造業買的綠電）
//   因為轉供、直供的綠電不是台電賣的，不在台電售電量裡（見頁面上的說明）。

import { getTechGreen } from "../api.js";
import { addText, t, getLang } from "../i18n.js";
import { el, cssVar, fmt } from "../util.js";
import { stackedBars, lineChart } from "../charts.js";
import { downloadButton, cardFoot } from "../download.js";
import { crumbs } from "./category.js";
import { groupLabel } from "./buyers.js";
import { TREC_DIRECT_URL, mwh, pctText, csvNum, yearHead, fullYear, buyerHref, legend, stat, proseCard } from "./greenmarket.js";

export const autoRefresh = false;
export const showFilters = false;

const TECH = ["24", "25", "26", "28", "31"];          // 科技製造業（證交所產業別）
const OTHER_TECH = ["27", "29", "30", "36"];          // 其他電子科技相關（通信網路、電子通路、資訊服務、數位雲端）
const MOPS_URL = "https://mopsfin.twse.com.tw/opendata/t187ap03_L.csv";
let power = null;

export async function load() {
  if (!power) power = await fetch("data/tech_power.json").then((r) => r.json());
  return { power, green: await getTechGreen() };
}

export function render(root, ctx, data) {
  const P = data.power, G = data.green;
  const asOf = G.as_of || "";
  const yh = (y) => yearHead(y, asOf);
  const ind = t("tpInd");
  const sep = getLang() === "en" ? " · " : "　";
  const gAt = (y, codes) => (G.by_industry || []).filter((r) => r.year === y && codes.includes(r.industry_code)).reduce((a, r) => a + Number(r.mwh), 0);
  const pYears = P.years;
  const pAt = (code, y) => { const i = pYears.indexOf(y); return i < 0 ? null : P.annual[code][i]; };
  const techSales = (y) => (pAt("26", y) == null ? null : pAt("26", y) + pAt("27", y));
  // 兩邊都有完整一年資料的年份
  const both = pYears.filter((y) => (G.years || []).includes(y) && fullYear(y, asOf));
  const ly = both[both.length - 1];
  const share = (y) => { const s = techSales(y), g = gAt(y, TECH); return s == null ? null : g / (s + g); };
  const growth = (code, y) => (pAt(code, y - 1) ? pAt(code, y) / pAt(code, y - 1) - 1 : null);
  const pct0 = (v) => (v == null ? "" : `${v >= 0 ? "+" : ""}${(v * 100).toFixed(0)}%`);
  // MWh → 中文用億度（1 億度 = 10 萬 MWh），英文用 TWh
  const yi = (mwhV) => (getLang() === "en" ? fmt(mwhV / 1e6, 2) : fmt(mwhV / 1e5, 1));

  const head = el("div", { className: "pagehead" }, [
    crumbs([[t("navOverview"), "#"], [t("navTech")]]),
    el("h2", { className: "pagetitle", textContent: t("tpTitle") }),
    el("p", { className: "sub", textContent: t("tpLead") + (asOf ? `${sep}${t("coAsOf", asOf)}` : "") }),
  ]);

  const stats = el("div", { className: "stats" }, [
    stat(t("tpStatSales", ly), yi(techSales(ly)), t("tpYi"), t("tpYoY", pct0(techSales(ly) / techSales(ly - 1) - 1))),
    stat(t("tpStatSemi", ly), yi(pAt("261", ly)), t("tpYi"), t("tpYoY", pct0(growth("261", ly)))),
    stat(t("tpStatGreen", ly), yi(gAt(ly, TECH)), t("tpYi"), t("tpGreenNote")),
    stat(t("tpStatShare", ly), pctText(share(ly)), "", t("tpShareNote"), true),
    stat(t("tpStatDc", ly), yi(pAt("63", ly)), t("tpYi"), t("tpYoY", pct0(growth("63", ly)))),
  ]);

  // ---- 1. 科技業用電（台電售電量）----
  const salesLayers = [
    ["261", cssVar("--g6")], ["262", cssVar("--g5")], ["263", cssVar("--g4")], ["264", cssVar("--g3")], ["269", cssVar("--g2")],
    ["27", cssVar("--c-solar")], ["63", cssVar("--c-other-renewable")],
  ];
  const salesBox = el("div");
  const salesCsv = () => [[t("tpCols").year, ...salesLayers.map(([c]) => `${c} ${P.names[c]} (MWh)`), `${P.names.all} (MWh)`],
    ...pYears.map((y) => [y, ...salesLayers.map(([c]) => csvNum(pAt(c, y))), csvNum(pAt("all", y))])];
  const monthlyCsv = () => [[t("tpCols").month, ...["all", "26", "261", "262", "263", "264", "269", "27", "63"].map((c) => `${c} ${P.names[c]} (MWh)`)],
    ...P.months.map((m, i) => [m, ...["all", "26", "261", "262", "263", "264", "269", "27", "63"].map((c) => csvNum(P.monthly[c][i]))])];
  const salesCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("tpSalesTitle") })]),
    legend(salesLayers.map(([c, col]) => [`${c} ${getLang() === "en" ? ind[c] || P.names[c] : P.names[c]}`, col])), salesBox,
    cardFoot([[t("tpSrcSales"), P.source_url]], String(pYears[pYears.length - 1]),
      [downloadButton("taiwan-tech-industry-electricity-annual.csv", salesCsv), downloadButton("taiwan-tech-industry-electricity-monthly.csv", monthlyCsv, t("tpMonthlyCsv"))]),
  ]);

  // ---- 2. 科技業買的綠電（依證交所產業別）----
  const gYears = G.years || [];
  const greenLayers = [["24", cssVar("--g6")], ["26", cssVar("--g4")], ["28", cssVar("--g3")], ["25", cssVar("--g2")], ["31", cssVar("--g1")], ["27", cssVar("--c-solar")]];
  const greenBox = el("div");
  const greenCsv = () => [[t("tpCols").year, ...greenLayers.map(([c]) => `${c} ${ind[c]} (MWh)`), ...["29", "30", "36"].map((c) => `${c} ${ind[c]} (MWh)`), t("tpCols").unclassified],
    ...gYears.map((y) => [yh(y), ...greenLayers.map(([c]) => csvNum(gAt(y, [c]))), ...["29", "30", "36"].map((c) => csvNum(gAt(y, [c]))),
      csvNum((G.by_industry || []).filter((r) => r.year === y && r.industry_code == null).reduce((a, r) => a + Number(r.mwh), 0))])];
  const greenCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("tpGreenTitle") })]),
    legend(greenLayers.map(([c, col]) => [`${ind[c]}`, col])), greenBox,
    el("p", { className: "note", textContent: t("tpClassified", G.classified.companies, G.classified.total, G.classified.by_group) }),
    cardFoot([[t("mkSrc"), TREC_DIRECT_URL], [t("tpSrcMops"), MOPS_URL]], asOf, downloadButton("taiwan-green-power-by-industry.csv", greenCsv)),
  ]);

  // ---- 3. 綠電占比 ----
  const shareBox = el("div");
  const cols = t("tpCols");
  const shareRows = pYears.filter((y) => gYears.includes(y));
  const shareTable = el("table", { className: "ranktable" }, [
    el("thead", {}, [el("tr", {}, [cols.year, cols.sales, cols.green, cols.share].map((h, i) => el("th", { className: i ? "" : "c", textContent: h })))]),
    el("tbody", {}, shareRows.map((y) => el("tr", {}, [
      el("td", { className: "c", textContent: String(y) }), el("td", { textContent: mwh(techSales(y)) }),
      el("td", { textContent: mwh(gAt(y, TECH)) }), el("td", { textContent: pctText(share(y)) }),
    ]))),
  ]);
  const shareCsv = () => [[cols.year, cols.sales, cols.green, cols.share], ...shareRows.map((y) => [y, csvNum(techSales(y)), csvNum(gAt(y, TECH)), csvNum(share(y), 6)])];
  const shareCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("tpShareTitle") })]),
    shareBox,
    el("div", { className: "scroll" }, [shareTable]),
    el("p", { className: "note", textContent: t("tpShareFormula") }),
    cardFoot([[t("tpSrcSales"), P.source_url], [t("mkSrc"), TREC_DIRECT_URL]], "", downloadButton("taiwan-tech-green-share.csv", shareCsv)),
  ]);

  // ---- 4. 科技製造業前 15 大買家 ----
  const tops = (G.top_tech || []).filter((r) => r.year === ly);
  const tc = t("tpTopCols");
  const topCsv = () => [[tc.rank, tc.name, tc.ind, tc.mwh, tc.share], ...tops.map((r) => [r.rk, r.name, ind[r.industry_code], csvNum(r.mwh), csvNum(Number(r.mwh) / gAt(ly, TECH), 6)])];
  const topCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("tpTopTitle", ly) })]),
    el("div", { className: "scroll" }, [el("table", { className: "ranktable" }, [
      el("thead", {}, [el("tr", {}, [tc.rank, tc.name, tc.ind, tc.mwh, tc.share].map((h, i) => el("th", { className: i === 1 || i === 2 ? "c" : "", textContent: h })))]),
      el("tbody", {}, tops.map((r) => el("tr", {}, [
        el("td", { textContent: r.rk }),
        el("td", { className: "c" }, [el("a", { href: buyerHref(r.name), textContent: groupLabel(r.name, null) })]),
        el("td", { className: "c", textContent: ind[r.industry_code] }), el("td", { textContent: mwh(r.mwh) }),
        el("td", { textContent: pctText(Number(r.mwh) / gAt(ly, TECH)) }),
      ]))),
    ])]),
    cardFoot([[t("mkSrc"), TREC_DIRECT_URL]], asOf, downloadButton(`taiwan-tech-top15-green-buyers-${ly}.csv`, topCsv)),
  ]);

  root.replaceChildren(head, stats, shareCard, salesCard, greenCard, topCard, proseCard(t("tpMethodTitle"), t("tpMethod"), t("tpLimitsTitle"), t("tpLimits")));
  requestAnimationFrame(() => {
    // 圖的縱軸直接用億度（英文用 TWh），和標題的單位一致
    const en = getLang() === "en", k = en ? 1e6 : 1e5;
    const sc = (v) => (v == null ? null : v / k);
    const fm = (v) => (en ? `${fmt(v, 2)} TWh` : `${fmt(v, 1)}億度`);
    stackedBars(salesBox, { xs: pYears, label: t("tpSalesLabel"), format: fm, shares: true,
      layers: salesLayers.map(([c, col]) => ({ label: en ? ind[c] || P.names[c] : P.names[c], color: col, values: pYears.map((y) => sc(pAt(c, y))) })),
      totals: pYears.map((y) => sc(salesLayers.reduce((a, [c]) => a + pAt(c, y), 0))) });
    stackedBars(greenBox, { xs: gYears, label: t("tpGreenLabel"), format: fm, shares: true,
      layers: greenLayers.map(([c, col]) => ({ label: ind[c], color: col, values: gYears.map((y) => sc(gAt(y, [c]) || null)) })),
      totals: gYears.map((y) => sc(gAt(y, greenLayers.map(([c]) => c)))) });
    lineChart(shareBox, { xs: shareRows, label: t("tpShareLabel"),
      series: [{ label: t("tpStatShare", ""), color: cssVar("--g5"), values: shareRows.map((y) => share(y) * 100), format: (v) => `${v.toFixed(1)}%` }] });
  });
}

addText({
  navTech: "綠電 vs 科技業用電",
  tpTitle: "科技業用電與綠電",
  tpLead: "台灣的科技製造業每年用多少電、透過轉供或直供買了多少綠電，綠電大約占幾成。用電來自台電的行業別售電量，綠電來自 T-REC 直轉供紀錄。",
  tpYi: "億度",
  tpYoY: (p) => (p ? `比前一年 ${p}` : ""),
  tpStatSales: (y) => `${y} 年台電賣給科技製造業的電`,
  tpStatSemi: (y) => `其中半導體製造業（${y}）`,
  tpStatGreen: (y) => `${y} 年科技製造業買的綠電`,
  tpGreenNote: "上市櫃科技公司的直轉供量（T-REC）",
  tpStatShare: (y) => (y ? `${y} 年綠電占比（估算）` : "綠電占比（估算）"),
  tpShareNote: "綠電 ÷（台電售電＋綠電）",
  tpStatDc: (y) => `資訊服務業（含資料中心）用電，${y}`,
  tpInd: {
    "24": "半導體業", "25": "電腦及週邊設備業", "26": "光電業", "27": "通信網路業", "28": "電子零組件業", "29": "電子通路業", "30": "資訊服務業", "31": "其他電子業", "36": "數位雲端業",
    "261": "半導體製造業", "262": "被動電子元件製造業", "263": "印刷電路板製造業", "264": "光電材料及元件製造業", "269": "其他電子零組件製造業",
    "63": "資訊服務業（行業分類）",
  },
  tpSalesTitle: "台電賣給科技業的電，依行業（億度）",
  tpSalesLabel: "台電賣給科技業的電依行業別的堆疊長條圖",
  tpSrcSales: "台電電力營業用戶行業別售電量",
  tpMonthlyCsv: "下載每月 CSV",
  tpGreenTitle: "電子科技公司買的綠電，依證交所產業別（億度）",
  tpGreenLabel: "電子科技公司每年直轉供綠電依產業別的堆疊長條圖",
  tpClassified: (n, total, g) => `T-REC 上的 ${total} 家買家公司裡，${n} 家對到電子科技類上市櫃公司（其中 ${g} 家是未上市的集團子公司，用集團上市公司的產業別）。其他買家（未上市櫃、外商在台子公司、非電子產業）不在這張圖裡。`,
  tpSrcMops: "公開資訊觀測站上市櫃公司基本資料",
  tpShareTitle: "綠電占科技製造業用電的比例（估算）",
  tpShareLabel: "綠電占科技製造業用電比例的折線圖",
  tpShareFormula: "估算方式：科技製造業買的綠電 ÷（台電賣給行業 26、27 的電＋科技製造業買的綠電）。轉供、直供的綠電由售電業或發電業提供，不算在台電的售電量裡，所以分母要加回來。",
  tpCols: { year: "年份", month: "月份", sales: "台電賣給科技製造業 (MWh)", green: "科技製造業買的綠電 (MWh)", share: "綠電占比（估算）", unclassified: "未分類買家 (MWh)" },
  tpTopTitle: (y) => `${y} 年科技製造業前 15 大綠電買家（以集團計）`,
  tpTopCols: { rank: "名次", name: "買家", ind: "產業別", mwh: "直轉供 (MWh)", share: "占科技製造業綠電" },
  tpMethodTitle: "怎麼算",
  tpMethod: [
    "用電：台電「電力營業用戶依行業別售電量」（政府資料開放平台），依主計總處行業標準分類第 10 版。科技製造業＝26 電子零組件製造業（含 261 半導體）＋27 電腦、電子產品及光學製品製造業。另外列出 63 資訊服務業，資料中心屬於這一類。",
    "綠電：T-REC 直轉供成交紀錄，依買家加總。買家的產業別用公開資訊觀測站「上市、上櫃公司基本資料」的證交所產業別，公司全名完全相同才對上；集團裡未上市的子公司（例如日月光半導體、矽品、乾坤）用集團上市公司的產業別。",
    "科技製造業的綠電＝證交所產業別 24 半導體、25 電腦及週邊設備、26 光電、28 電子零組件、31 其他電子；27 通信網路業（電信公司）不算在內，另外列在圖上。",
    "綠電占比＝科技製造業買的綠電 ÷（台電售電量＋綠電），是估算值。",
  ],
  tpLimitsTitle: "看數字時要注意",
  tpLimits: [
    "兩邊的分類不完全一樣：台電依用電戶申報的行業別，證交所依公司的主要業務。例如電腦組裝廠在證交所是「電腦及週邊設備業」，在行業分類可能是 27 或其他類別。",
    "只算得到上市櫃公司。未上市櫃公司、外商在台子公司（例如台灣美光）沒有證交所產業別，所以不在綠電這一邊，占比會偏低。",
    "台電售電量只有電力營業用戶（高壓、特高壓），不含自用發電設備自己發的電。",
    "台電的行業別資料一年更新一次（目前到 2025 年）；綠電每月更新。",
  ],
}, {
  navTech: "Green power vs tech industry",
  tpTitle: "Tech industry electricity and green power",
  tpLead: "How much electricity Taiwan's tech manufacturers use each year, how much green power they buy through wheeling or direct supply, and roughly what share that is. Electricity use is from Taipower's sales by industry; green power is from T-REC direct-supply records.",
  tpYi: "TWh",
  tpYoY: (p) => (p ? `${p} on the year before` : ""),
  tpStatSales: (y) => `Taipower sales to tech manufacturing, ${y}`,
  tpStatSemi: (y) => `of which semiconductors (${y})`,
  tpStatGreen: (y) => `Green power bought by tech manufacturers, ${y}`,
  tpGreenNote: "Direct-supply purchases by listed tech companies (T-REC)",
  tpStatShare: (y) => (y ? `Green power share, ${y} (estimate)` : "Green power share (estimate)"),
  tpShareNote: "green ÷ (Taipower sales + green)",
  tpStatDc: (y) => `Information services (incl. data centres), ${y}`,
  tpInd: {
    "24": "Semiconductors", "25": "Computers and peripherals", "26": "Optoelectronics", "27": "Communications and networking", "28": "Electronic components", "29": "Electronics distribution", "30": "Information services", "31": "Other electronics", "36": "Digital and cloud",
    "261": "Semiconductor manufacturing", "262": "Passive components", "263": "Printed circuit boards", "264": "Optoelectronic materials and components", "269": "Other electronic components",
    "63": "Information services (industry class)",
  },
  tpSalesTitle: "Taipower sales to the tech industry, by industry (TWh)",
  tpSalesLabel: "Stacked bar chart of Taipower sales to the tech industry by industry",
  tpSrcSales: "Taipower sales to power customers by industry",
  tpMonthlyCsv: "Download monthly CSV",
  tpGreenTitle: "Green power bought by electronics companies, by stock exchange sector (TWh)",
  tpGreenLabel: "Stacked bar chart of direct-supply green power bought by electronics companies by sector",
  tpClassified: (n, total, g) => `Of ${total} buyer companies in T-REC, ${n} match listed electronics and tech companies (${g} of them unlisted group subsidiaries given their listed parent's sector). Other buyers (unlisted, foreign subsidiaries, non-electronics) are not in this chart.`,
  tpSrcMops: "MOPS basic data of listed companies",
  tpShareTitle: "Green power as a share of tech manufacturing electricity (estimate)",
  tpShareLabel: "Line chart of green power as a share of tech manufacturing electricity",
  tpShareFormula: "Estimate: green power bought by tech manufacturers ÷ (Taipower sales to industries 26 and 27 + that green power). Wheeled and directly supplied green power is not sold by Taipower, so it is added back to the denominator.",
  tpCols: { year: "Year", month: "Month", sales: "Taipower sales to tech manufacturing (MWh)", green: "Green power bought by tech manufacturers (MWh)", share: "Green power share (estimate)", unclassified: "Unclassified buyers (MWh)" },
  tpTopTitle: (y) => `Top 15 green power buyers in tech manufacturing, ${y} (by group)`,
  tpTopCols: { rank: "Rank", name: "Buyer", ind: "Sector", mwh: "Direct supply (MWh)", share: "Share of tech manufacturing green power" },
  tpMethodTitle: "How it is calculated",
  tpMethod: [
    "Electricity: Taipower's sales to power customers by industry (government open data platform), using the 10th revision of the national industry classification. Tech manufacturing = 26 electronic components (incl. 261 semiconductors) + 27 computers, electronic and optical products. Industry 63 information services, which includes data centres, is shown separately.",
    "Green power: T-REC direct-supply records summed by buyer. Buyers are matched to the stock exchange sector in MOPS listed-company data by exact full company name; unlisted subsidiaries in a group (such as ASE, SPIL and Cyntec) take their listed parent's sector.",
    "Tech manufacturing green power = sectors 24 semiconductors, 25 computers and peripherals, 26 optoelectronics, 28 electronic components and 31 other electronics. Sector 27 (telecom companies) is shown separately and not counted.",
    "Share = tech manufacturing green power ÷ (Taipower sales + green power); an estimate.",
  ],
  tpLimitsTitle: "Things to keep in mind",
  tpLimits: [
    "The two classifications differ: Taipower uses the industry each customer declares, while the stock exchange uses a company's main business.",
    "Only listed companies can be classified. Unlisted companies and foreign subsidiaries (such as Micron's Taiwan entities) have no exchange sector, so the share is understated.",
    "Taipower's figures cover power (high-voltage) customers only and exclude self-generation.",
    "Taipower's industry data is updated once a year (currently to 2025); green power is updated monthly.",
  ],
});
