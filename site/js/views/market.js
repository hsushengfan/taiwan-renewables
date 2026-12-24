// 綠電市場總覽頁（#market）
//
//   1. 四張統計卡：最近一個完整年度的發放量、直轉供成交量、買家數、最大買家占比（今年到目前為止的數字放在說明）
//   2. 堆疊長條圖：每年發放的憑證，依能源別
//   3. 堆疊長條圖：每年直轉供成交量，依交易方式（轉供、併網型直供、獨立型直供）
//   4. 折線圖：買家集中度（最大買家、前 5 大、前 10 大的占比，以集團計）
//   5. 表格：逐年數字；某一年的前 10 大買家
//
// 資料用 api_market() 讀（見 supabase/migrations/029_green_market.sql）。

import { getMarket } from "../api.js";
import { t, getLang } from "../i18n.js";
import { el, cssVar, fmt } from "../util.js";
import { stackedBars, lineChart } from "../charts.js";
import { downloadButton, cardFoot } from "../download.js";
import { crumbs } from "./category.js";
import {
  TREC_DIRECT_URL, TREC_CERT_URL, TREC_SELF_URL, energyColor, energyName, sortEnergies, typeColor, typeName,
  mwh, pctText, csvNum, yearHead, fullYear, buyerHref, legend, stat, proseCard,
} from "./greenmarket.js";

export const autoRefresh = false;
export const showFilters = false;

let topYear = null;   // 前 10 大買家表格目前看哪一年

export async function load() {
  return { market: await getMarket() };
}

export function render(root, ctx, data) {
  const d = data.market;
  const asOf = d.as_of || "";
  const years = d.years || [];
  const rerender = () => render(root, ctx, data);
  const totals = Object.fromEntries((d.totals || []).map((r) => [r.year, r]));
  const part = Object.fromEntries((d.participants || []).map((r) => [r.year, r]));
  const conc = Object.fromEntries((d.concentration || []).map((r) => [r.year, r]));
  const yh = (y) => yearHead(y, asOf);
  // 最近一個完整年度（今年還沒結束，統計卡用去年）
  const fulls = years.filter((y) => fullYear(y, asOf));
  const ly = fulls[fulls.length - 1];
  const cy = years[years.length - 1];
  const hasYtd = cy !== ly;
  const yoy = (a, b) => (a != null && b ? (a / b - 1) : null);
  const yoyText = (a, b) => {
    const v = yoy(a, b);
    return v == null ? "" : t("mkYoY", `${v >= 0 ? "+" : ""}${(v * 100).toFixed(0)}%`);
  };
  const ytd = (v, f) => (hasYtd ? `${t("mkYtd", cy, asOf)}${f(v)}` : "");
  const sep = getLang() === "en" ? " · " : "　";

  const head = el("div", { className: "pagehead" }, [
    crumbs([[t("navOverview"), "#"], [t("navMarket")]]),
    el("h2", { className: "pagetitle", textContent: t("mkTitle") }),
    el("p", { className: "sub", textContent: t("mkLead") + (asOf ? `${sep}${t("coAsOf", asOf)}` : "") }),
  ]);

  // ---- 1. 統計卡 ----
  const T = (y) => totals[y] || {};
  const stats = el("div", { className: "stats" }, [
    stat(t("mkStatIssued", ly), mwh(T(ly).issued_mwh), "MWh",
      [yoyText(T(ly).issued_mwh, T(ly - 1).issued_mwh), ytd(T(cy).issued_mwh, (v) => `${mwh(v)} MWh`)].filter(Boolean).join(sep)),
    stat(t("mkStatDirect", ly), mwh(T(ly).direct_mwh), "MWh",
      [yoyText(T(ly).direct_mwh, T(ly - 1).direct_mwh), ytd(T(cy).direct_mwh, (v) => `${mwh(v)} MWh`)].filter(Boolean).join(sep)),
    stat(t("mkStatBuyers", ly), fmt(part[ly]?.buyers ?? null, 0), "",
      [yoyText(part[ly]?.buyers, part[ly - 1]?.buyers), ytd(part[cy]?.buyers, (v) => fmt(v, 0))].filter(Boolean).join(sep)),
    stat(t("mkStatTop1", ly), pctText(conc[ly]?.top1_share), "", conc[ly] ? t("mkTop1Note", conc[ly].top1_name) : "", true),
  ]);

  // ---- 2. 發放量依能源別 ----
  const energies = sortEnergies((d.issued_by_energy || []).map((r) => r.energy));
  const issuedAt = (y, e) => {
    const r = (d.issued_by_energy || []).find((x) => x.year === y && x.energy === e);
    return r ? Number(r.issued_mwh) : null;
  };
  const issuedBox = el("div");
  const issuedCsv = () => [
    [t("mkCols").year, ...energies.map((e) => `${energyName(e)} (MWh)`), t("mkCols").issued],
    ...years.map((y) => [yh(y), ...energies.map((e) => csvNum(issuedAt(y, e))), csvNum(T(y).issued_mwh)]),
  ];
  const issuedCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("mkIssuedTitle") })]),
    legend(energies.map((e) => [energyName(e), energyColor(e)])), issuedBox,
    cardFoot([[t("mkSrcCert"), TREC_CERT_URL]], asOf, downloadButton("taiwan-trec-issued-by-energy.csv", issuedCsv)),
  ]);

  // ---- 3. 直轉供依交易方式 ----
  const types = [...new Set((d.direct_by_type || []).map((r) => r.parallel_type))];
  const typeAt = (y, p) => {
    const r = (d.direct_by_type || []).find((x) => x.year === y && x.parallel_type === p);
    return r ? Number(r.mwh) : null;
  };
  const typeBox = el("div");
  const typeCsv = () => [
    [t("mkCols").year, ...types.map((p) => `${typeName(p)} (MWh)`), t("mkCols").direct],
    ...years.map((y) => [yh(y), ...types.map((p) => csvNum(typeAt(y, p))), csvNum(T(y).direct_mwh)]),
  ];
  const typeCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("mkTypeTitle") })]),
    legend(types.map((p) => [typeName(p), typeColor(p)])), typeBox,
    cardFoot([[t("mkSrc"), TREC_DIRECT_URL]], asOf, downloadButton("taiwan-trec-direct-supply-by-type.csv", typeCsv)),
  ]);

  // ---- 4. 集中度 ----
  const concBox = el("div");
  const concSeries = [
    ["top1_share", t("mkTop1"), cssVar("--g6")],
    ["top5_share", t("mkTop5"), cssVar("--g4")],
    ["top10_share", t("mkTop10"), cssVar("--g2")],
  ];
  const concCsv = () => [
    [t("mkCols").year, t("mkCols").top1, t("mkCols").top1Share, t("mkCols").top5, t("mkCols").top10],
    ...years.map((y) => [yh(y), conc[y]?.top1_name || "", csvNum(conc[y]?.top1_share, 4), csvNum(conc[y]?.top5_share, 4), csvNum(conc[y]?.top10_share, 4)]),
  ];
  const concCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("mkConcTitle") })]),
    legend(concSeries.map(([, l, c]) => [l, c])), concBox,
    cardFoot([[t("mkSrc"), TREC_DIRECT_URL]], asOf, downloadButton("taiwan-trec-buyer-concentration.csv", concCsv)),
  ]);

  // ---- 5. 逐年數字 ----
  const cols = t("mkCols");
  const yearRows = years.map((y) => {
    const r = T(y), p = part[y] || {};
    const remPct = r.issued_mwh ? Number(r.remaining_mwh) / Number(r.issued_mwh) : null;
    return { y, r, p, remPct, c: conc[y] || {} };
  });
  const yearTable = el("table", { className: "ranktable" }, [
    el("thead", {}, [el("tr", {}, [cols.year, cols.issued, cols.direct, cols.self, cols.remaining, cols.remainingPct, cols.buyers, cols.sellers, cols.cases, cols.top1Share]
      .map((h, i) => el("th", { className: i === 0 ? "c sticky" : "", textContent: h })))]),
    el("tbody", {}, yearRows.map(({ y, r, p, remPct, c }) => el("tr", {}, [
      el("td", { className: "c sticky", textContent: yh(y) }),
      el("td", { textContent: mwh(r.issued_mwh) }), el("td", { textContent: mwh(r.direct_mwh) }),
      el("td", { textContent: mwh(r.self_mwh) }), el("td", { textContent: mwh(r.remaining_mwh) }),
      el("td", { textContent: pctText(remPct) }), el("td", { textContent: fmt(p.buyers ?? null, 0) }),
      el("td", { textContent: fmt(p.sellers ?? null, 0) }), el("td", { textContent: fmt(p.cases ?? null, 0) }),
      el("td", { textContent: pctText(c.top1_share) }),
    ]))),
  ]);
  const yearCsv = () => [
    [cols.year, cols.issued, cols.direct, cols.self, cols.remaining, cols.remainingPct, cols.buyers, cols.sellers, cols.cases, cols.top1, cols.top1Share, cols.top5, cols.top10],
    ...yearRows.map(({ y, r, p, remPct, c }) => [yh(y), csvNum(r.issued_mwh), csvNum(r.direct_mwh), csvNum(r.self_mwh), csvNum(r.remaining_mwh),
      csvNum(remPct, 4), p.buyers ?? "", p.sellers ?? "", p.cases ?? "", c.top1_name || "", csvNum(c.top1_share, 4), csvNum(c.top5_share, 4), csvNum(c.top10_share, 4)]),
  ];
  const yearCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("mkYearTable") })]),
    el("div", { className: "scroll" }, [yearTable]),
    cardFoot([[t("mkSrcCert"), TREC_CERT_URL], [t("mkSrc"), TREC_DIRECT_URL], [t("mkSrcSelf"), TREC_SELF_URL]], asOf,
      downloadButton("taiwan-trec-market-by-year.csv", yearCsv)),
  ]);

  // ---- 6. 某一年的前 10 大買家 ----
  if (topYear == null || !years.includes(topYear)) topYear = ly;
  const seg = el("div", { className: "seg", role: "group" }, years.map((y) => {
    const b = el("button", { type: "button", textContent: String(y), onclick: () => { topYear = y; rerender(); } });
    b.setAttribute("aria-pressed", String(y === topYear));
    return b;
  }));
  const tops = (d.top_buyers || []).filter((r) => r.year === topYear);
  const tc = t("mkTopCols");
  const topTable = el("table", { className: "ranktable" }, [
    el("thead", {}, [el("tr", {}, [el("th", { textContent: tc.rank }), el("th", { className: "c sticky", textContent: tc.name }), el("th", { textContent: tc.mwh }), el("th", { textContent: tc.share })])]),
    el("tbody", {}, tops.map((r) => el("tr", {}, [
      el("td", { textContent: r.rank }),
      el("td", { className: "c sticky" }, [el("a", { href: buyerHref(r.name), textContent: r.name })]),
      el("td", { textContent: mwh(r.mwh) }), el("td", { textContent: pctText(r.share) }),
    ]))),
  ]);
  const topCsv = () => [[tc.rank, tc.name, tc.mwh, tc.share], ...tops.map((r) => [r.rank, r.name, csvNum(r.mwh), csvNum(r.share, 4)])];
  const topCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("mkTopTitle", yh(topYear)) })]),
    seg,
    el("div", { className: "scroll" }, [topTable]),
    el("p", { className: "note" }, [el("a", { href: "#buyers", textContent: t("mkMore") + " →" })]),
    cardFoot([[t("mkSrc"), TREC_DIRECT_URL]], asOf, downloadButton(`taiwan-trec-top10-buyers-${topYear}.csv`, topCsv)),
  ]);

  const explain = proseCard(t("mkMethodTitle"), t("mkMethod"), t("mkLimitsTitle"), t("mkLimits"));

  root.replaceChildren(head, stats, issuedCard, typeCard, concCard, topCard, yearCard, explain);
  requestAnimationFrame(() => {
    // 長條頂端的標籤空間小，用「百萬／千」簡寫（精確數字在下載的 CSV 和表格裡）
    const fmtM = (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `${fmt(v / 1e3, 0)}K` : fmt(v, 0));
    stackedBars(issuedBox, {
      xs: years, label: t("mkIssuedLabel"), format: fmtM, shares: true,
      layers: energies.map((e) => ({ label: energyName(e), color: energyColor(e), values: years.map((y) => issuedAt(y, e)) })),
      totals: years.map((y) => (T(y).issued_mwh == null ? null : Number(T(y).issued_mwh))),
    });
    stackedBars(typeBox, {
      xs: years, label: t("mkTypeLabel"), format: fmtM, shares: true,
      layers: types.map((p) => ({ label: typeName(p), color: typeColor(p), values: years.map((y) => typeAt(y, p)) })),
      totals: years.map((y) => (T(y).direct_mwh == null ? null : Number(T(y).direct_mwh))),
    });
    lineChart(concBox, {
      xs: years, label: t("mkConcLabel"),
      series: concSeries.map(([k, l, c]) => ({
        label: l, color: c, values: years.map((y) => (conc[y]?.[k] == null ? null : Number(conc[y][k]) * 100)),   // 縱軸用 %
        format: (v, i) => `${v.toFixed(1)}%` + (k === "top1_share" && conc[years[i]] ? (getLang() === "en" ? ` (${conc[years[i]].top1_name})` : `（${conc[years[i]].top1_name}）`) : ""),
        hollow: new Set(years.map((y, i) => (fullYear(y, asOf) ? -1 : i)).filter((i) => i >= 0)),
      })),
    });
  });
}
