// 綠電買家小檔案頁（#buyer-<集團或公司名稱>）
//
//   1. 統計卡：累計直轉供成交、最近一個完整年度的成交與占全市場比例、向幾家買、來自幾個案場、另外單獨買的憑證
//   2. 堆疊長條圖＋表格：每年買了多少，依能源別；轉供／直供
//   3. 集團裡的公司（集團才有），每一家都附上集團關係的出處
//   4. 向誰買（出售單位），連到業者小檔案
//   5. 來自哪些案場，連到案場小檔案
//
// 資料用 api_buyer(名稱) 讀（見 supabase/migrations/029_green_market.sql）。

import { getBuyer } from "../api.js";
import { t, getLang } from "../i18n.js";
import { el, fmt } from "../util.js";
import { stackedBars } from "../charts.js";
import { downloadButton, cardFoot } from "../download.js";
import { crumbs } from "./category.js";
import { groupLabel } from "./buyers.js";
import {
  TREC_DIRECT_URL, TREC_SELF_URL, energyColor, energyName, sortEnergies, typeName,
  mwh, pctText, csvNum, yearHead, fullYear, buyerHref, caseHref, legend, stat,
} from "./greenmarket.js";

export const autoRefresh = false;
export const showFilters = false;

export async function load(ctx, name) {
  const buyer = await getBuyer(name);
  return buyer ? { buyer } : null;
}

const yearsText = (a, b) => (a === b ? String(a) : `${a}–${b}`);

export function render(root, ctx, data) {
  const d = data.buyer;
  const asOf = d.as_of || "";
  const years = d.years || [];
  const yh = (y) => yearHead(y, asOf);
  const sep = getLang() === "en" ? ", " : "、";
  const title = d.is_group ? groupLabel(d.name, d.group_en) : d.name;
  const fileBase = `taiwan-green-power-buyer-${encodeURIComponent(d.name).slice(0, 60)}`;
  const byYear = Object.fromEntries((d.by_year || []).map((r) => [r.year, r]));
  const fulls = years.filter((y) => fullYear(y, asOf));
  const ly = fulls[fulls.length - 1];
  const cum = (d.by_year || []).reduce((a, r) => a + Number(r.direct_mwh || 0), 0);
  const selfCum = (d.by_year || []).reduce((a, r) => a + Number(r.self_mwh || 0), 0);
  const lyRow = byYear[ly] || {};

  const subLine = d.is_group ? t("bpGroupLine", d.members.length)
    : d.group && d.group !== d.name ? t("bpInGroup", groupLabel(d.group, d.group_en)) : "";
  const sub = el("p", { className: "sub" }, [document.createTextNode([subLine, asOf ? t("coAsOf", asOf) : ""].filter(Boolean).join(getLang() === "en" ? " · " : "　"))]);
  if (!d.is_group && d.group && d.group !== d.name) {
    sub.append(document.createTextNode(" "), el("a", { href: buyerHref(d.group), textContent: "→ " + groupLabel(d.group, d.group_en) }));
  }
  const head = el("div", { className: "pagehead" }, [
    crumbs([[t("navOverview"), "#"], [t("bpBack"), "#buyers"], [title]]),
    el("h2", { className: "pagetitle", textContent: title }),
    sub,
  ]);

  const stats = el("div", { className: "stats" }, [
    stat(t("bpStatCum"), mwh(cum), "MWh", "", true),
    stat(t("bpStatYear", ly), mwh(lyRow.direct_mwh), "MWh"),
    stat(t("bpStatShare", ly), lyRow.direct_mwh && lyRow.market_mwh ? pctText(Number(lyRow.direct_mwh) / Number(lyRow.market_mwh)) : "—"),
    stat(t("bpStatSellers"), fmt(d.sellers.length, 0)),
    stat(t("bpStatCases"), fmt(d.case_count, 0)),
    stat(t("bpStatSelf"), mwh(selfCum || null), selfCum ? "MWh" : ""),
  ]);

  // ---- 每年，依能源別 ----
  const energies = sortEnergies((d.by_year || []).flatMap((r) => Object.keys(r.by_energy || {})));
  const types = [...new Set((d.by_year || []).flatMap((r) => Object.keys(r.by_type || {})))];
  const eAt = (y, e) => (byYear[y]?.by_energy?.[e] != null ? Number(byYear[y].by_energy[e]) : null);
  const yearBox = el("div");
  const yc = t("bpYearCols");
  const typeText = (r) => types.filter((p) => r.by_type?.[p] != null).map((p) => `${typeName(p)} ${mwh(r.by_type[p])}`).join(sep);
  const yearTable = el("table", { className: "ranktable" }, [
    el("thead", {}, [el("tr", {}, [el("th", { className: "c sticky", textContent: yc.year }), ...energies.map((e) => el("th", { textContent: `${energyName(e)} (MWh)` })),
      el("th", { textContent: yc.direct }), el("th", { textContent: yc.share }), el("th", { textContent: yc.self }), el("th", { className: "c", textContent: yc.types })])]),
    el("tbody", {}, years.filter((y) => byYear[y]?.direct_mwh != null || byYear[y]?.self_mwh != null).map((y) => {
      const r = byYear[y];
      return el("tr", {}, [el("td", { className: "c sticky", textContent: yh(y) }), ...energies.map((e) => el("td", { textContent: mwh(eAt(y, e)), className: eAt(y, e) == null ? "dim" : "" })),
        el("td", { textContent: mwh(r.direct_mwh) }), el("td", { textContent: r.direct_mwh && r.market_mwh ? pctText(Number(r.direct_mwh) / Number(r.market_mwh)) : "—" }),
        el("td", { textContent: mwh(r.self_mwh), className: r.self_mwh ? "" : "dim" }), el("td", { className: "c", textContent: typeText(r) })]);
    })),
  ]);
  const yearCsv = () => [
    [yc.year, ...energies.map((e) => `${energyName(e)} (MWh)`), yc.direct, yc.share, yc.self, ...types.map((p) => `${typeName(p)} (MWh)`)],
    ...years.map((y) => {
      const r = byYear[y] || {};
      return [yh(y), ...energies.map((e) => csvNum(eAt(y, e))), csvNum(r.direct_mwh), r.direct_mwh && r.market_mwh ? csvNum(Number(r.direct_mwh) / Number(r.market_mwh), 6) : "",
        csvNum(r.self_mwh), ...types.map((p) => csvNum(r.by_type?.[p]))];
    }),
  ];
  const yearCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("bpYearTitle") })]),
    legend(energies.map((e) => [energyName(e), energyColor(e)])), yearBox,
    el("div", { className: "scroll" }, [yearTable]),
    cardFoot([[t("mkSrc"), TREC_DIRECT_URL], [t("mkSrcSelf"), TREC_SELF_URL]], asOf, downloadButton(`${fileBase}-by-year.csv`, yearCsv)),
  ]);

  // ---- 集團裡的公司／T-REC 上的原始名稱 ----
  const mc = t("bpMembersCols");
  let membersCard = "";
  if (d.is_group) {
    const membersCsv = () => [[mc.name, mc.direct, mc.self, mc.relation, mc.source, mc.raw],
      ...d.members.map((m) => [m.name, csvNum(m.direct_mwh), csvNum(m.self_mwh), m.relation || "", m.source_url || "", (m.raw_names || []).join(" / ")])];
    membersCard = el("section", { className: "card" }, [
      el("div", { className: "cardhead" }, [el("h2", { textContent: t("bpMembers") })]),
      el("div", { className: "scroll" }, [el("table", { className: "ranktable" }, [
        el("thead", {}, [el("tr", {}, [el("th", { className: "c sticky", textContent: mc.name }), el("th", { textContent: mc.direct }), el("th", { textContent: mc.self }), el("th", { className: "c", textContent: mc.relation }), el("th", { className: "c", textContent: mc.source })])]),
        el("tbody", {}, d.members.map((m) => el("tr", {}, [
          el("td", { className: "c sticky" }, [el("a", { href: buyerHref(m.name), textContent: m.name })]),
          el("td", { textContent: mwh(m.direct_mwh) }), el("td", { textContent: mwh(m.self_mwh), className: m.self_mwh ? "" : "dim" }),
          el("td", { className: "c", textContent: m.relation || "" }),
          el("td", { className: "c" }, [m.source_url ? el("a", { href: m.source_url, target: "_blank", rel: "noopener", textContent: new URL(m.source_url).hostname }) : "—"]),
        ]))),
      ])]),
      cardFoot([[t("mkSrc"), TREC_DIRECT_URL]], asOf, downloadButton(`${fileBase}-companies.csv`, membersCsv)),
    ]);
  }
  const raw = d.is_group ? [] : (d.members[0]?.raw_names || []);
  const rawNote = raw.length > 1 ? el("p", { className: "note", textContent: t("bpRaw") + raw.join(sep) }) : "";

  // ---- 向誰買 ----
  const sc = t("bpSellersCols");
  const sellersCsv = () => [[sc.name, sc.mwh, sc.cases, sc.years, sc.energy],
    ...d.sellers.map((s) => [s.seller_name, csvNum(s.mwh), s.cases, yearsText(s.first_year, s.last_year), (s.energies || []).map(energyName).join(" / ")])];
  const sellersCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("bpSellers") })]),
    el("div", { className: "scroll" }, [el("table", { className: "ranktable" }, [
      el("thead", {}, [el("tr", {}, [el("th", { className: "c sticky", textContent: sc.name }), el("th", { textContent: sc.mwh }), el("th", { textContent: sc.cases }), el("th", { textContent: sc.years }), el("th", { className: "c", textContent: sc.energy })])]),
      el("tbody", {}, d.sellers.slice(0, 100).map((s) => el("tr", {}, [
        el("td", { className: "c sticky" }, [s.company_id ? el("a", { href: `#company-${s.company_id}`, textContent: s.seller_name }) : document.createTextNode(s.seller_name)]),
        el("td", { textContent: mwh(s.mwh) }), el("td", { textContent: fmt(s.cases, 0) }), el("td", { textContent: yearsText(s.first_year, s.last_year) }),
        el("td", { className: "c", textContent: sortEnergies(s.energies || []).map(energyName).join(sep) }),
      ]))),
    ])]),
    cardFoot([[t("mkSrc"), TREC_DIRECT_URL]], asOf, downloadButton(`${fileBase}-sellers.csv`, sellersCsv)),
  ]);

  // ---- 來自哪些案場 ----
  const cc = t("bpCasesCols");
  const casesCsv = () => [[cc.id, cc.name, cc.owner, cc.energy, cc.mwh, cc.years],
    ...d.cases.map((c) => [c.case_id, c.case_name, c.owner || "", energyName(c.energy), csvNum(c.mwh), yearsText(c.first_year, c.last_year)])];
  const casesCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("bpCases", d.case_count, Math.min(50, d.cases.length), d.cases.length) })]),
    el("div", { className: "scroll" }, [el("table", { className: "ranktable" }, [
      el("thead", {}, [el("tr", {}, [el("th", { className: "c sticky", textContent: cc.name }), el("th", { textContent: cc.id }), el("th", { className: "c", textContent: cc.owner }), el("th", { className: "c", textContent: cc.energy }), el("th", { textContent: cc.mwh }), el("th", { textContent: cc.years })])]),
      el("tbody", {}, d.cases.slice(0, 50).map((c) => el("tr", {}, [
        el("td", { className: "c sticky" }, [el("a", { href: caseHref(c.case_id), textContent: c.case_name || c.case_id })]),
        el("td", { textContent: c.case_id }), el("td", { className: "c", textContent: c.owner || "—" }), el("td", { className: "c", textContent: energyName(c.energy) }),
        el("td", { textContent: mwh(c.mwh) }), el("td", { textContent: yearsText(c.first_year, c.last_year) }),
      ]))),
    ])]),
    cardFoot([[t("mkSrc"), TREC_DIRECT_URL]], asOf, downloadButton(`${fileBase}-plants.csv`, casesCsv)),
  ]);

  root.replaceChildren(head, stats, rawNote, yearCard, membersCard, sellersCard, casesCard);
  requestAnimationFrame(() => stackedBars(yearBox, {
    xs: years, label: t("bpYearLabel"), shares: true,
    format: (v) => (v >= 1e6 ? `${(v / 1e6).toFixed(2)}M` : v >= 1e4 ? `${fmt(v / 1e3, 0)}K` : fmt(v, 0)),
    layers: energies.map((e) => ({ label: energyName(e), color: energyColor(e), values: years.map((y) => eAt(y, e)) })),
    totals: years.map((y) => (byYear[y]?.direct_mwh == null ? null : Number(byYear[y].direct_mwh))),
  }));
}
