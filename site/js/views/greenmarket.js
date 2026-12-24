// 綠電市場頁（市場總覽、買家排名、買家小檔案、案場查詢、案場小檔案）共用的文字和小工具
//
// 資料都來自 T-REC（國家再生能源憑證中心）的公開資料，由 trec-sync 每月 15 日更新，
// 資料庫函式見 supabase/migrations/029_green_market.sql。

import { addText, t, getLang } from "../i18n.js";
import { el, cssVar, fmt } from "../util.js";

export const TREC_DIRECT_URL = "https://www.trec.org.tw/certification_trade_situation/direct_supply";
export const TREC_SELF_URL = "https://www.trec.org.tw/certification_trade_situation";
export const TREC_CERT_URL = "https://www.trec.org.tw/certification";

// 能源別的顏色（和網站其他頁面的能源顏色一致）
const ENERGY_COLOR = {
  "太陽能": "--c-solar", "風力能": "--c-wind-offshore", "風力": "--c-wind-offshore", "水力能": "--c-hydro",
  "生質能": "--c-other-renewable", "地熱能": "--c-storage", "海洋能": "--c-wind-onshore",
};
export const energyColor = (e) => cssVar(ENERGY_COLOR[e] || "--muted");
export const energyName = (e) => t("coEnergy", e);
// 能源別的固定順序：量大的在下面
export const ENERGY_ORDER = ["太陽能", "風力能", "水力能", "生質能", "地熱能", "海洋能", "其他能源", "其他"];
export const sortEnergies = (list) => [...new Set(list)].sort((a, b) => {
  const ia = ENERGY_ORDER.indexOf(a), ib = ENERGY_ORDER.indexOf(b);
  return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
});

// 轉供／直供的顏色
const TYPE_COLOR = { "轉供": "--g5", "併網型直供": "--g3", "獨立型直供": "--g1" };
export const typeColor = (p) => cssVar(TYPE_COLOR[p] || "--muted");
export const typeName = (p) => (getLang() === "en" ? ({ "轉供": "Wheeling", "併網型直供": "Grid-connected direct supply", "獨立型直供": "Off-grid direct supply" }[p] || p) : p);

export const mwh = (v) => (v == null ? "—" : fmt(Number(v), 0));
export const pctText = (v, d = 1) => (v == null ? "—" : `${(Number(v) * 100).toFixed(d)}%`);
export const csvNum = (v, d = 3) => (v == null || v === "" ? "" : Number(v).toFixed(d));
export const yearHead = (y, asOf) => t("coYearHead", y, asOf);
// 一年完整嗎？（今年的資料只到某個月）
export const fullYear = (y, asOf) => !(asOf && Number(asOf.slice(0, 4)) === y);
// 圖上空間小：公司名稱拿掉最後的「股份有限公司」「有限公司」
export const shortName = (n) => (n || "").replace(/(股份)?有限公司$/, "") || n;
export const buyerHref = (name) => `#buyer-${encodeURIComponent(name)}`;
export const caseHref = (id) => `#case-${id}`;

// 圖例：[[名稱, 顏色], ...]
export function legend(items) {
  return el("div", { className: "legend static" }, items.map(([label, color]) => {
    const k = el("i", { className: "k box" });
    k.style.setProperty("--c", color);
    return el("span", { className: "lg" }, [k, document.createTextNode(label)]);
  }));
}

// 一張統計卡：名稱、數字（可加單位）、說明
export function stat(label, value, unit, note, hl = false) {
  const v = el("div", { className: "v", textContent: value });
  v.style.fontSize = "24px";   // 數字常到 7、8 位數，用小一點的字、不換行
  v.style.whiteSpace = "nowrap";
  if (unit) v.append(el("small", { textContent: unit }));
  return el("div", { className: "stat" + (hl ? " hl" : "") }, [el("div", { className: "l", textContent: label }), v, note ? el("div", { className: "n", textContent: note }) : ""]);
}

// 標題下方的說明卡
export function proseCard(title, items, title2, items2) {
  const kids = [el("h3", { textContent: title }), el("ul", {}, items.map((s) => el("li", { textContent: s })))];
  if (title2) kids.push(el("h3", { textContent: title2 }), el("ul", {}, items2.map((s) => el("li", { textContent: s }))));
  return el("section", { className: "card prose" }, kids);
}

addText({
  navGroupGreen: "綠電市場（T-REC）",
  navMarket: "市場總覽",
  navBuyers: "綠電買家排名",
  navCases: "案場查詢",

  // ---- 市場總覽 ----
  mkTitle: "台灣綠電市場總覽",
  mkLead: "依 T-REC（國家再生能源憑證中心）公開資料：每年發放多少憑證、有多少綠電透過轉供或直供賣給企業、誰買得最多。1 張憑證＝1 MWh（1,000 度）。",
  mkStatIssued: (y) => `${y} 年發放憑證`,
  mkStatDirect: (y) => `${y} 年直轉供成交`,
  mkStatBuyers: (y) => `${y} 年買家（公司）`,
  mkStatTop1: (y) => `${y} 年最大買家占比`,
  mkYoY: (p) => `比前一年 ${p}`,
  mkYtd: (y, a) => `${y} 年至 ${Number(a.slice(5, 7))} 月：`,
  mkTop1Note: (n) => `${n}（以集團計）`,
  mkIssuedTitle: "每年發放的憑證，依能源別（MWh）",
  mkIssuedLabel: "每年發放憑證量依能源別的堆疊長條圖",
  mkTypeTitle: "每年直轉供成交量，依交易方式（MWh）",
  mkTypeLabel: "每年直轉供成交量依交易方式的堆疊長條圖",
  mkConcTitle: "買家集中度：最大買家、前 5 大、前 10 大的占比",
  mkConcLabel: "每年直轉供成交量中最大買家、前 5 大、前 10 大買家占比的折線圖",
  mkTop1: "最大買家", mkTop5: "前 5 大", mkTop10: "前 10 大",
  mkYearTable: "逐年數字",
  mkCols: { year: "年份", issued: "發放憑證 (MWh)", direct: "直轉供成交 (MWh)", self: "自用發電設備憑證成交 (MWh)", remaining: "尚未移轉 (MWh)", remainingPct: "尚未移轉比例", buyers: "買家（公司）", sellers: "出售單位", cases: "成交案場", top1: "最大買家", top1Share: "最大買家占比", top5: "前 5 大占比", top10: "前 10 大占比" },
  mkTopTitle: (y) => `${y} 前 10 大買家（以集團計，MWh）`,
  mkTopCols: { rank: "名次", name: "買家", mwh: "直轉供成交 (MWh)", share: "占當年成交" },
  mkMore: "看完整買家排名",
  mkSrc: "T-REC 直轉供憑證成交紀錄", mkSrcCert: "T-REC 已發放憑證", mkSrcSelf: "T-REC 自用發電設備憑證成交紀錄",
  mkMethodTitle: "這些數字怎麼來",
  mkMethod: [
    "發放憑證：T-REC 公布的每年發放總量，依案場的能源別加總。發放量＝直轉供成交＋自用發電設備憑證成交＋尚未移轉，每一年都和 T-REC 公布的總量對過帳。",
    "直轉供成交：用電戶透過轉供（經台電電網）或直供買綠電，綠電和憑證一起移轉。依 T-REC 的成交紀錄逐筆加總。",
    "自用發電設備憑證成交：工廠屋頂等自用發電設備把憑證單獨賣出（只買憑證、沒有買電）。",
    "買家集中度以「集團」計算：同一集團的公司合併（例如日月光半導體、矽品、台灣福雷合併為日月光投控），集團對照表的出處列在買家排名頁。",
    "每月 15 日自動更新，今年和去年會重抓（T-REC 會補發、補登）。",
  ],
  mkLimitsTitle: "看數字時要注意",
  mkLimits: [
    "這裡只有取得 T-REC 憑證的綠電。躉售給台電（FIT）的綠電沒有憑證，不在這裡；既有的大型離岸風場大多屬於這一類。",
    "今年的數字還沒結束；尚未移轉的比例通常會在隔年下降。",
    "買家是 T-REC 紀錄上的名稱，同一家公司的分公司、工廠已經併在一起；集團只合併有公開資料可以查證的關係。",
  ],

  // ---- 買家排名 ----
  byTitle: "綠電買家排名",
  byLead: "誰透過轉供、直供買了最多綠電：依 T-REC 直轉供憑證成交紀錄，以買家（用電戶）加總。",
  byTabs: { group: "依集團", company: "依公司" },
  bySearch: "搜尋買家",
  byChartTitle: (what) => `前 20 名：${what}（MWh）`,
  byChartCum: "累計直轉供成交量（依年份堆疊）",
  byChartYear: (y) => `${y}直轉供成交量`,
  byChartLabel: "買家直轉供成交量橫向長條圖",
  byTableTitle: (n, total) => `前 ${n} 名（共 ${total} 個買家，MWh）`,
  byTableFound: (n) => `符合的買家：${n} 個（MWh）`,
  byShowAll: (n) => `顯示全部 ${n} 個`,
  byShowLess: "只顯示前 50 名",
  byCols: { rank: "累計排名", now: "目前名次", name: "買家", group: "集團", cum: "累計直轉供", share: "占全市場", self: "另外單獨買的憑證", sellers: "向幾家買", cases: "來自幾個案場", energy: "能源別", members: "公司數" },
  bySortHint: "點「累計直轉供」或某一年的欄位標題可以排序，再點一次反過來。",
  byGroupsTitle: "集團對照表（有公開資料可查證的才合併）",
  byGroupsCols: { group: "集團", company: "公司", relation: "關係", source: "出處", checked: "查證日期" },
  byMethodTitle: "排名怎麼算",
  byMethod: [
    "依 T-REC 直轉供憑證成交紀錄，以買方加總 2020 年至今的成交量（綠電和憑證一起買）。",
    "同一家公司的分公司、工廠合併成一家，例如「京元電子股份有限公司竹南分公司」和「銅鑼分公司」合併為京元電子；也統一了少數名稱裡的特殊字元。T-REC 上 888 個買方名稱，整理後約 860 家公司。",
    "「依集團」再把同一集團的公司合併。只合併有公開資料可以查證的關係（年報、合併財報、公開資訊觀測站公告、金管會資料），對照表和出處列在本頁下方；其他公司的集團就是它自己。",
    "「另外單獨買的憑證」是向自用發電設備買的憑證（沒有買電），不算在排名裡。",
  ],
  byLimitsTitle: "看排名時要注意",
  byLimits: [
    "累計量對越早開始買的企業越有利，請同時看最近一年的數字。",
    "只包含有 T-REC 憑證的綠電；企業自己蓋的自用發電設備、還沒取得憑證的電量，都不在這裡。",
    "買方名稱以 T-REC 紀錄為準，英文介面也顯示中文名稱（T-REC 沒有提供英文名稱）。",
  ],

  // ---- 買家小檔案 ----
  bpBack: "綠電買家排名",
  bpGroupLine: (n) => `集團，共 ${n} 家公司`,
  bpInGroup: (g) => `屬於「${g}」集團`,
  bpStatCum: "累計直轉供成交",
  bpStatYear: (y) => `${y} 直轉供成交`,
  bpStatShare: (y) => `占 ${y} 全市場`,
  bpStatSellers: "向幾家買過",
  bpStatCases: "來自幾個案場",
  bpStatSelf: "另外單獨買的憑證",
  bpYearTitle: "每年買了多少綠電，依能源別（MWh）",
  bpYearLabel: "每年直轉供成交量依能源別的堆疊長條圖",
  bpYearCols: { year: "年份", direct: "直轉供成交 (MWh)", self: "單獨買的憑證 (MWh)", share: "占全市場", types: "轉供／直供" },
  bpMembers: "集團裡的公司",
  bpMembersCols: { name: "公司", direct: "累計直轉供 (MWh)", self: "單獨買的憑證 (MWh)", relation: "關係", source: "出處", raw: "T-REC 上的名稱" },
  bpSellers: "向誰買（出售單位）",
  bpSellersCols: { name: "出售單位", mwh: "累計 (MWh)", cases: "案場數", years: "年份", energy: "能源別" },
  bpCases: (n, shown, csv) => (n > shown ? `來自哪些案場（共 ${n} 個，顯示成交量最大的 ${shown} 個；CSV 有前 ${csv} 個）` : `來自哪些案場（共 ${n} 個）`),
  bpCasesCols: { id: "案場編號", name: "案場", owner: "業主", energy: "能源別", mwh: "累計 (MWh)", years: "年份" },
  bpRaw: "T-REC 上的原始名稱：",

  // ---- 案場查詢 ----
  csTitle: "再生能源案場查詢",
  csLead: "所有取得 T-REC 憑證的案場：裝置容量、每年發放多少憑證、賣給了誰。",
  csSearch: "搜尋案場名稱、憑證持有人或案場編號",
  csAll: "全部",
  csSort: "排序",
  csSorts: { issued: "累計發放量", capacity: "裝置容量", buyers: "買家數", last_year: "最近發放年份" },
  csFound: (n) => `符合 ${n} 個案場`,
  csPage: (a, b, n) => `第 ${a}–${b} 個，共 ${n} 個`,
  csPrev: "上一頁", csNext: "下一頁",
  csCols: { id: "編號", name: "案場", holder: "憑證持有人", energy: "能源別", cap: "裝置容量 (kW)", years: "發放年份", issued: "累計發放 (MWh)", traded: "已移轉 (MWh)", remaining: "尚未移轉 (MWh)", buyers: "買家數", unit: "即時發電" },
  csDownloadAll: "下載符合條件的全部案場 CSV",
  csDownloading: "準備中…",
  csUnitLink: "看即時發電",
  csMethodTitle: "資料怎麼來",
  csMethod: [
    "每個案場的名稱、持有人、能源別、裝置容量取 T-REC 最近一年的資料；累計量是 2020 年至今各年加總。",
    "「買家數」是這個案場的憑證透過直轉供賣給幾家公司（分公司已合併）。",
    "少數大型風場可以對到網站的機組頁，看即時發電量；只對名稱清楚相符的案場（台電的機組常把好幾個站合在一起，那種不對）。",
  ],

  // ---- 案場小檔案 ----
  cdBack: "案場查詢",
  cdLine: (id, e) => `T-REC 案場編號 ${id}　${e}`,
  cdInfo: { cap: "裝置容量", holder: "憑證持有人（最近一年）", owner: "業主（直轉供紀錄）", unit: "網站機組頁" },
  cdStatIssued: "累計發放憑證", cdStatTraded: "已移轉", cdStatBuyers: "買家",
  cdYearTitle: "每年發放與移轉（MWh）",
  cdYearLabel: "案場每年發放與移轉憑證量的折線圖",
  cdYearCols: { year: "年份", holder: "憑證持有人", cap: "裝置容量 (kW)", issued: "發放 (MWh)", traded: "已移轉 (MWh)", remaining: "尚未移轉 (MWh)" },
  cdIssued: "發放", cdTraded: "已移轉",
  cdTrades: "賣給了誰（直轉供成交紀錄）",
  cdTradesCols: { year: "年份", buyer: "買方", group: "集團", seller: "出售單位", type: "交易方式", mwh: "MWh" },
  cdNoTrades: "這個案場沒有直轉供成交紀錄（憑證可能留著自用，或單獨賣出）。",
}, {
  navGroupGreen: "Green power market (T-REC)",
  navMarket: "Market overview",
  navBuyers: "Green power buyers",
  navCases: "Plant search",

  mkTitle: "Taiwan green power market overview",
  mkLead: "From public T-REC (National Renewable Energy Certification Center) data: certificates issued each year, how much green electricity companies bought through wheeling or direct supply, and who bought the most. One certificate = 1 MWh.",
  mkStatIssued: (y) => `Certificates issued, ${y}`,
  mkStatDirect: (y) => `Direct-supply purchases, ${y}`,
  mkStatBuyers: (y) => `Buyers (companies), ${y}`,
  mkStatTop1: (y) => `Largest buyer's share, ${y}`,
  mkYoY: (p) => `${p} on the year before`,
  mkYtd: (y, a) => `${y} to ${["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][Number(a.slice(5, 7)) - 1]}: `,
  mkTop1Note: (n) => `${n} (by group)`,
  mkIssuedTitle: "Certificates issued each year, by energy source (MWh)",
  mkIssuedLabel: "Stacked bar chart of certificates issued each year by energy source",
  mkTypeTitle: "Direct-supply purchases each year, by delivery type (MWh)",
  mkTypeLabel: "Stacked bar chart of direct-supply purchases each year by delivery type",
  mkConcTitle: "Buyer concentration: share of the largest buyer, top 5 and top 10",
  mkConcLabel: "Line chart of the share of direct-supply purchases held by the largest, top 5 and top 10 buyers",
  mkTop1: "Largest buyer", mkTop5: "Top 5", mkTop10: "Top 10",
  mkYearTable: "Year by year",
  mkCols: { year: "Year", issued: "Certificates issued (MWh)", direct: "Direct-supply purchases (MWh)", self: "Certificate-only purchases from self-use plants (MWh)", remaining: "Not yet transferred (MWh)", remainingPct: "Share not transferred", buyers: "Buyers (companies)", sellers: "Sellers", cases: "Plants traded", top1: "Largest buyer", top1Share: "Largest buyer's share", top5: "Top 5 share", top10: "Top 10 share" },
  mkTopTitle: (y) => `Top 10 buyers, ${y} (by group, MWh)`,
  mkTopCols: { rank: "Rank", name: "Buyer", mwh: "Direct-supply purchases (MWh)", share: "Share of the year" },
  mkMore: "See all buyers",
  mkSrc: "T-REC direct-supply certificate transfers", mkSrcCert: "T-REC certificates issued", mkSrcSelf: "T-REC self-use plant certificate transfers",
  mkMethodTitle: "Where the numbers come from",
  mkMethod: [
    "Certificates issued: the yearly totals T-REC publishes, split by each plant's energy source. Issued = direct-supply transfers + self-use plant certificate transfers + not yet transferred; every year reconciles with T-REC's published totals.",
    "Direct-supply purchases: customers buy green electricity through wheeling (over Taipower's grid) or direct supply, and the certificates move with it. Summed row by row from T-REC's transfer records.",
    "Certificate-only purchases: self-use plants (such as factory rooftops) sell certificates on their own, without the electricity.",
    "Buyer concentration is measured by group: companies in the same group are combined (for example ASE, SPIL and ASE Test as ASE Technology Holding). The group list and its sources are on the buyers page.",
    "Updated automatically on the 15th of each month; this year and last year are re-fetched because T-REC adds late records.",
  ],
  mkLimitsTitle: "Things to keep in mind",
  mkLimits: [
    "Only green electricity with T-REC certificates is covered. Electricity sold to Taipower under feed-in tariffs has no certificates; most existing large offshore wind farms fall into this group.",
    "This year is not over yet; the share not transferred usually falls the following year.",
    "Buyers are named as in T-REC's records, with branches and plants of the same company combined; groups only combine relationships that can be checked in public filings.",
  ],

  byTitle: "Green power buyers",
  byLead: "Who bought the most green electricity through wheeling or direct supply, summed by buyer from T-REC's direct-supply transfer records.",
  byTabs: { group: "By group", company: "By company" },
  bySearch: "Search buyers",
  byChartTitle: (what) => `Top 20: ${what} (MWh)`,
  byChartCum: "total direct-supply purchases, stacked by year",
  byChartYear: (y) => `direct-supply purchases in ${y}`,
  byChartLabel: "Horizontal bar chart of direct-supply purchases by buyer",
  byTableTitle: (n, total) => `Top ${n} (of ${total} buyers, MWh)`,
  byTableFound: (n) => `Matching buyers: ${n} (MWh)`,
  byShowAll: (n) => `Show all ${n}`,
  byShowLess: "Show the top 50 only",
  byCols: { rank: "Overall rank", now: "Current order", name: "Buyer", group: "Group", cum: "Total direct supply", share: "Market share", self: "Certificate-only purchases", sellers: "Sellers", cases: "Plants", energy: "Energy", members: "Companies" },
  bySortHint: "Select the total or a year column heading to sort; select again to reverse.",
  byGroupsTitle: "Group list (only relationships that can be checked are combined)",
  byGroupsCols: { group: "Group", company: "Company", relation: "Relationship (Chinese)", source: "Source", checked: "Checked on" },
  byMethodTitle: "How the ranking works",
  byMethod: [
    "Direct-supply purchases (electricity and certificates together) from 2020 to date, summed by buyer from T-REC's records.",
    "Branches and plants of the same company are combined, and a few names written with unusual characters are normalised. T-REC's 888 buyer names become about 860 companies.",
    "\"By group\" also combines companies in the same group, only where the relationship can be checked in annual reports, consolidated financial statements, MOPS announcements or Financial Supervisory Commission data. The list and its sources are at the bottom of this page; any other company is its own group.",
    "Certificate-only purchases from self-use plants (no electricity) are shown separately and not counted in the ranking.",
  ],
  byLimitsTitle: "Things to keep in mind",
  byLimits: [
    "Totals favour companies that started buying earlier; look at the latest year too.",
    "Only electricity with T-REC certificates is covered; companies' own self-use plants and electricity without certificates are not.",
    "Buyer names are as recorded by T-REC and shown in Chinese, as T-REC publishes no English names.",
  ],

  bpBack: "Green power buyers",
  bpGroupLine: (n) => `Group of ${n} companies`,
  bpInGroup: (g) => `Part of the ${g} group`,
  bpStatCum: "Total direct-supply purchases",
  bpStatYear: (y) => `Direct-supply purchases, ${y}`,
  bpStatShare: (y) => `Share of the market, ${y}`,
  bpStatSellers: "Sellers bought from",
  bpStatCases: "Plants bought from",
  bpStatSelf: "Certificate-only purchases",
  bpYearTitle: "Green electricity bought each year, by energy source (MWh)",
  bpYearLabel: "Stacked bar chart of direct-supply purchases each year by energy source",
  bpYearCols: { year: "Year", direct: "Direct-supply purchases (MWh)", self: "Certificate-only (MWh)", share: "Market share", types: "Delivery type" },
  bpMembers: "Companies in the group",
  bpMembersCols: { name: "Company", direct: "Total direct supply (MWh)", self: "Certificate-only (MWh)", relation: "Relationship (Chinese)", source: "Source", raw: "Names in T-REC" },
  bpSellers: "Who it buys from (sellers)",
  bpSellersCols: { name: "Seller", mwh: "Total (MWh)", cases: "Plants", years: "Years", energy: "Energy" },
  bpCases: (n, shown, csv) => (n > shown ? `Plants it buys from (${n} in all; the largest ${shown} shown, ${csv} in the CSV)` : `Plants it buys from (${n} in all)`),
  bpCasesCols: { id: "Plant ID", name: "Plant", owner: "Owner", energy: "Energy", mwh: "Total (MWh)", years: "Years" },
  bpRaw: "Names as recorded by T-REC: ",

  csTitle: "Renewable plant search",
  csLead: "Every plant with T-REC certificates: capacity, certificates issued each year, and who bought them.",
  csSearch: "Search by plant name, certificate holder or plant ID",
  csAll: "All",
  csSort: "Sort by",
  csSorts: { issued: "Total issued", capacity: "Capacity", buyers: "Number of buyers", last_year: "Latest year issued" },
  csFound: (n) => `${n} plants found`,
  csPage: (a, b, n) => `${a}–${b} of ${n}`,
  csPrev: "Previous", csNext: "Next",
  csCols: { id: "ID", name: "Plant", holder: "Certificate holder", energy: "Energy", cap: "Capacity (kW)", years: "Years issued", issued: "Total issued (MWh)", traded: "Transferred (MWh)", remaining: "Not transferred (MWh)", buyers: "Buyers", unit: "Live output" },
  csDownloadAll: "Download all matching plants (CSV)",
  csDownloading: "Preparing…",
  csUnitLink: "Live output",
  csMethodTitle: "About the data",
  csMethod: [
    "Name, holder, energy source and capacity are from each plant's latest year in T-REC; totals add up every year from 2020.",
    "\"Buyers\" is how many companies (branches combined) bought this plant's certificates through direct supply.",
    "A few large wind farms link to the site's unit pages for live output; only plants whose names clearly match are linked.",
  ],

  cdBack: "Plant search",
  cdLine: (id, e) => `T-REC plant ID ${id} · ${e}`,
  cdInfo: { cap: "Capacity", holder: "Certificate holder (latest year)", owner: "Owner (direct-supply records)", unit: "Unit page on this site" },
  cdStatIssued: "Total certificates issued", cdStatTraded: "Transferred", cdStatBuyers: "Buyers",
  cdYearTitle: "Issued and transferred each year (MWh)",
  cdYearLabel: "Line chart of certificates issued and transferred each year for this plant",
  cdYearCols: { year: "Year", holder: "Certificate holder", cap: "Capacity (kW)", issued: "Issued (MWh)", traded: "Transferred (MWh)", remaining: "Not transferred (MWh)" },
  cdIssued: "Issued", cdTraded: "Transferred",
  cdTrades: "Who bought it (direct-supply records)",
  cdTradesCols: { year: "Year", buyer: "Buyer", group: "Group", seller: "Seller", type: "Delivery type", mwh: "MWh" },
  cdNoTrades: "This plant has no direct-supply transfer records (its certificates may be kept for own use or sold on their own).",
});
