// 再生能源案場查詢頁（#cases）
//
//   搜尋框（案場名稱、憑證持有人、案場編號）＋能源別＋排序，一頁 50 個，可以翻頁。
//   案場有近一萬個，所以篩選、排序、分頁都在資料庫做（api_cases），網站一次只拿一頁。
//   「下載 CSV」會另外向資料庫拿「符合條件的全部案場」。
//
// 資料用 api_cases(...) 讀（見 supabase/migrations/029_green_market.sql）。

import { getCases } from "../api.js";
import { t, getLang } from "../i18n.js";
import { el, fmt } from "../util.js";
import { toCsv, cardFoot } from "../download.js";
import { trackEvent } from "../analytics.js";
import { crumbs } from "./category.js";
import { TREC_CERT_URL, TREC_DIRECT_URL, energyName, sortEnergies, mwh, csvNum, caseHref, proseCard } from "./greenmarket.js";

export const autoRefresh = false;
export const showFilters = false;

const PAGE = 50;
const state = { q: "", energy: null, sort: "issued", desc: true, offset: 0 };
let timer = null;

const params = () => ({ q: state.q.trim() || null, energy: state.energy, sort: state.sort, desc: state.desc, limit: PAGE, offset: state.offset });

export async function load() {
  return { cases: await getCases(params()) };
}

const yearsText = (a, b) => (a === b ? String(a) : `${a}–${b}`);

export function render(root, ctx, data) {
  const d = data.cases;
  const asOf = d.as_of || "";
  const cols = t("csCols");
  const sep = getLang() === "en" ? " · " : "　";
  // 條件改了：重新向資料庫拿這一頁，拿到後重畫
  const refetch = async () => {
    root.classList.add("stale");
    try { data.cases = await getCases(params()); render(root, ctx, data); }
    finally { root.classList.remove("stale"); }
  };

  const head = el("div", { className: "pagehead" }, [
    crumbs([[t("navOverview"), "#"], [t("navCases")]]),
    el("h2", { className: "pagetitle", textContent: t("csTitle") }),
    el("p", { className: "sub", textContent: t("csLead") + (asOf ? `${sep}${t("coAsOf", asOf)}` : "") }),
  ]);

  // ---- 篩選 ----
  const search = el("input", { type: "search", className: "datepick", placeholder: t("csSearch"), value: state.q });
  search.setAttribute("aria-label", t("csSearch"));
  search.style.minWidth = "280px";
  search.oninput = () => {
    state.q = search.value;
    state.offset = 0;
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const pos = search.selectionStart;
      await refetch();
      const s = root.querySelector("input[type=search]");
      if (s) { s.focus(); s.setSelectionRange(pos, pos); }
    }, 350);   // 打字停下來 0.35 秒才查，不要每打一個字就查一次
  };
  const energies = sortEnergies((d.energies || []).map((e) => e.energy));
  const count = Object.fromEntries((d.energies || []).map((e) => [e.energy, e.n]));
  const seg = el("div", { className: "seg", role: "group" }, [null, ...energies].map((e) => {
    const b = el("button", { type: "button", textContent: e == null ? t("csAll") : `${energyName(e)} ${fmt(count[e], 0)}`,
      onclick: () => { state.energy = e; state.offset = 0; refetch(); } });
    b.setAttribute("aria-pressed", String(state.energy === e));
    return b;
  }));
  const sortSel = el("select", { className: "datepick" }, Object.entries(t("csSorts")).map(([k, label]) => {
    const o = el("option", { value: k, textContent: label });
    o.selected = state.sort === k;
    return o;
  }));
  sortSel.setAttribute("aria-label", t("csSort"));
  sortSel.onchange = () => { state.sort = sortSel.value; state.desc = true; state.offset = 0; refetch(); };
  const controls = el("div", {}, [search, sortSel, seg]);
  controls.style.cssText = "display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin-bottom:12px";

  // ---- 表格 ----
  const rows = d.rows || [];
  const table = el("table", { className: "ranktable" }, [
    el("thead", {}, [el("tr", {}, [
      el("th", { className: "c sticky", textContent: cols.name }), el("th", { textContent: cols.id }), el("th", { className: "c", textContent: cols.holder }),
      el("th", { className: "c", textContent: cols.energy }), el("th", { textContent: cols.cap }), el("th", { textContent: cols.years }),
      el("th", { textContent: cols.issued }), el("th", { textContent: cols.remaining }), el("th", { textContent: cols.buyers }), el("th", { className: "c", textContent: cols.unit }),
    ])]),
    el("tbody", {}, rows.map((r) => el("tr", {}, [
      el("td", { className: "c sticky" }, [el("a", { href: caseHref(r.case_id), textContent: r.case_name || r.case_id })]),
      el("td", { textContent: r.case_id }), el("td", { className: "c", textContent: r.holder_name || "—" }),
      el("td", { className: "c", textContent: energyName(r.energy) }), el("td", { textContent: r.capacity_kw == null ? "—" : fmt(Number(r.capacity_kw), 1) }),
      el("td", { textContent: yearsText(r.first_year, r.last_year) }), el("td", { textContent: mwh(r.issued_mwh) }),
      el("td", { textContent: mwh(r.remaining_mwh) }), el("td", { textContent: fmt(r.buyers, 0) }),
      el("td", { className: "c" }, [r.unit_id ? el("a", { href: `#unit-${r.unit_id}`, textContent: t("csUnitLink") }) : ""]),
    ]))),
  ]);
  const a = rows.length ? state.offset + 1 : 0, b = state.offset + rows.length;
  const prev = el("button", { type: "button", className: "dl", textContent: "← " + t("csPrev"), disabled: state.offset === 0,
    onclick: () => { state.offset = Math.max(0, state.offset - PAGE); refetch(); } });
  const next = el("button", { type: "button", className: "dl", textContent: t("csNext") + " →", disabled: b >= d.total,
    onclick: () => { state.offset += PAGE; refetch(); } });
  const pager = el("div", {}, [prev, el("span", { className: "dim", textContent: t("csPage", fmt(a, 0), fmt(b, 0), fmt(d.total, 0)) }), next]);
  pager.style.cssText = "display:flex;gap:12px;align-items:center;margin:12px 0";

  // 下載：符合條件的全部案場（另外向資料庫拿）
  const dl = el("button", { type: "button", className: "dl", textContent: t("csDownloadAll") });
  dl.onclick = async () => {
    dl.disabled = true; dl.textContent = t("csDownloading");
    try {
      const all = await getCases({ ...params(), all: true });
      const csv = toCsv([
        [cols.id, cols.name, cols.holder, cols.energy, cols.cap, cols.years, cols.issued, cols.traded, cols.remaining, cols.buyers],
        ...(all.rows || []).map((r) => [r.case_id, r.case_name, r.holder_name, energyName(r.energy), csvNum(r.capacity_kw), yearsText(r.first_year, r.last_year),
          csvNum(r.issued_mwh), csvNum(r.traded_mwh), csvNum(r.remaining_mwh), r.buyers]),
      ]);
      const link = el("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" })), download: "taiwan-trec-plants.csv" });
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      trackEvent("download-taiwan-trec-plants");
    } finally { dl.disabled = false; dl.textContent = t("csDownloadAll"); }
  };

  const card = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("csFound", fmt(d.total, 0)) })]),
    el("div", { className: "scroll" }, [table]),
    pager,
    cardFoot([[t("mkSrcCert"), TREC_CERT_URL], [t("mkSrc"), TREC_DIRECT_URL]], asOf, dl),
  ]);

  root.replaceChildren(head, controls, card, proseCard(t("csMethodTitle"), t("csMethod")));
}
