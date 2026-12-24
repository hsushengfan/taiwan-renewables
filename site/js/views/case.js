// 案場小檔案頁（#case-<T-REC 案場編號>）
//
//   1. 基本資料：裝置容量、能源別、憑證持有人、業主、網站機組頁（有對應的才有）
//   2. 統計卡：累計發放、已移轉、買家數
//   3. 折線圖＋表格：每年發放與移轉
//   4. 賣給了誰：直轉供成交紀錄（買方連到買家小檔案，出售單位連到業者小檔案）
//
// 資料用 api_case(編號) 讀（見 supabase/migrations/029_green_market.sql）。

import { getCase } from "../api.js";
import { t, getLang } from "../i18n.js";
import { el, cssVar, fmt } from "../util.js";
import { lineChart } from "../charts.js";
import { downloadButton, cardFoot } from "../download.js";
import { crumbs } from "./category.js";
import { groupLabel } from "./buyers.js";
import { TREC_CERT_URL, TREC_DIRECT_URL, energyName, typeName, mwh, csvNum, buyerHref, legend, stat } from "./greenmarket.js";

export const autoRefresh = false;
export const showFilters = false;

export async function load(ctx, id) {
  const c = await getCase(id);
  return c ? { c } : null;
}

export function render(root, ctx, data) {
  const d = data.c;
  const asOf = d.as_of || "";
  const certs = d.certs || [];
  const trades = d.trades || [];
  const years = certs.map((r) => r.year);
  const yh = (y) => t("coYearHead", y, asOf);
  const sum = (k) => certs.reduce((a, r) => a + Number(r[k] || 0), 0);
  const buyers = new Set(trades.map((r) => r.company));
  const info = t("cdInfo");

  const head = el("div", { className: "pagehead" }, [
    crumbs([[t("navOverview"), "#"], [t("cdBack"), "#cases"], [d.case_name || String(d.case_id)]]),
    el("h2", { className: "pagetitle", textContent: d.case_name || String(d.case_id) }),
    el("p", { className: "sub", textContent: t("cdLine", d.case_id, energyName(d.energy)) + (asOf ? `${getLang() === "en" ? " · " : "　"}${t("coAsOf", asOf)}` : "") }),
  ]);

  const row = (label, value) => [el("dt", { textContent: label }), el("dd", {}, [value])];
  const dl = el("dl", { className: "doclinks" }, [
    ...row(info.cap, document.createTextNode(d.capacity_kw == null ? "—" : `${fmt(Number(d.capacity_kw), 1)} kW${getLang() === "en" ? " (" : "（"}${fmt(Number(d.capacity_kw) / 1000, 2)} MW${getLang() === "en" ? ")" : "）"}`)),
    ...row(info.holder, document.createTextNode(d.holder_name || "—")),
    ...row(info.owner, document.createTextNode(d.owner || "—")),
    ...(d.unit ? row(info.unit, el("span", {}, [el("a", { href: `#unit-${d.unit.id}`, textContent: (getLang() === "en" && d.unit.name_en) || d.unit.name_zh }), el("span", { className: "dim", textContent: `（${d.unit.note}）` })])) : []),
  ]);
  dl.style.cssText = "display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;margin:0";
  const infoCard = el("section", { className: "card" }, [dl]);

  const stats = el("div", { className: "stats" }, [
    stat(t("cdStatIssued"), mwh(sum("issued_mwh")), "MWh", "", true),
    stat(t("cdStatTraded"), mwh(sum("traded_mwh")), "MWh"),
    stat(t("cdStatBuyers"), fmt(buyers.size, 0)),
  ]);

  // ---- 每年 ----
  const yc = t("cdYearCols");
  const yearBox = el("div");
  const yearCsv = () => [[yc.year, yc.holder, yc.cap, yc.issued, yc.traded, yc.remaining],
    ...certs.map((r) => [yh(r.year), r.holder_name, csvNum(r.capacity_kw), csvNum(r.issued_mwh), csvNum(r.traded_mwh), csvNum(r.remaining_mwh)])];
  const yearCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("cdYearTitle") })]),
    years.length > 2 ? legend([[t("cdIssued"), cssVar("--g5")], [t("cdTraded"), cssVar("--g2")]]) : "",
    years.length > 2 ? yearBox : "",
    el("div", { className: "scroll" }, [el("table", { className: "ranktable" }, [
      el("thead", {}, [el("tr", {}, [yc.year, yc.holder, yc.cap, yc.issued, yc.traded, yc.remaining].map((h, i) => el("th", { className: i < 2 ? "c" : "", textContent: h })))]),
      el("tbody", {}, certs.map((r) => el("tr", {}, [
        el("td", { className: "c", textContent: yh(r.year) }), el("td", { className: "c", textContent: r.holder_name }),
        el("td", { textContent: r.capacity_kw == null ? "—" : fmt(Number(r.capacity_kw), 1) }),
        el("td", { textContent: mwh(r.issued_mwh) }), el("td", { textContent: mwh(r.traded_mwh) }), el("td", { textContent: mwh(r.remaining_mwh) }),
      ]))),
    ])]),
    cardFoot([[t("mkSrcCert"), TREC_CERT_URL]], asOf, downloadButton(`taiwan-trec-plant-${d.case_id}-by-year.csv`, yearCsv)),
  ]);

  // ---- 賣給了誰 ----
  const tc = t("cdTradesCols");
  const tradesCsv = () => [[tc.year, tc.buyer, getLang() === "en" ? "Buyer (as recorded)" : "買方（T-REC 原始名稱）", tc.group, tc.seller, tc.type, tc.mwh],
    ...trades.map((r) => [r.year, r.company, r.buyer_name, r.grp !== r.company ? r.grp : "", r.seller_name, typeName(r.parallel_type || ""), csvNum(r.mwh)])];
  const tradesCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("cdTrades") })]),
    trades.length ? el("div", { className: "scroll" }, [el("table", { className: "ranktable" }, [
      el("thead", {}, [el("tr", {}, [tc.year, tc.buyer, tc.group, tc.seller, tc.type, tc.mwh].map((h, i) => el("th", { className: i >= 1 && i <= 4 ? "c" : "", textContent: h })))]),
      el("tbody", {}, trades.map((r) => el("tr", {}, [
        el("td", { textContent: yh(r.year) }),
        el("td", { className: "c" }, [el("a", { href: buyerHref(r.company), textContent: r.company })]),
        el("td", { className: "c" }, [r.grp !== r.company ? el("a", { href: buyerHref(r.grp), textContent: groupLabel(r.grp, null) }) : el("span", { className: "dim", textContent: "—" })]),
        el("td", { className: "c" }, [r.seller_id ? el("a", { href: `#company-${r.seller_id}`, textContent: r.seller_name }) : document.createTextNode(r.seller_name)]),
        el("td", { className: "c", textContent: typeName(r.parallel_type || "—") }),
        el("td", { textContent: mwh(r.mwh) }),
      ]))),
    ])]) : el("p", { className: "note", textContent: t("cdNoTrades") }),
    cardFoot([[t("mkSrc"), TREC_DIRECT_URL]], asOf, downloadButton(`taiwan-trec-plant-${d.case_id}-buyers.csv`, tradesCsv)),
  ]);

  root.replaceChildren(head, infoCard, stats, yearCard, tradesCard);
  if (years.length > 2) requestAnimationFrame(() => lineChart(yearBox, {
    xs: years, label: t("cdYearLabel"),
    series: [
      { label: t("cdIssued"), color: cssVar("--g5"), values: certs.map((r) => Number(r.issued_mwh)), format: (v) => `${fmt(v, 0)} MWh` },
      { label: t("cdTraded"), color: cssVar("--g2"), values: certs.map((r) => Number(r.traded_mwh)), format: (v) => `${fmt(v, 0)} MWh` },
    ],
  }));
}
