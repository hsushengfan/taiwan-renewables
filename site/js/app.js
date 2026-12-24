// 網站的主程式：決定現在要顯示哪一頁、讀資料、每 3 分鐘自動更新。
//
// 三種頁面，由網址最後的 # 決定（可以加書籤、可以分享）：
//   （沒有 #）              總覽頁            views/overview.js
//   #category-wind_offshore 能源類型頁        views/category.js
//   #unit-173               機組頁            views/unit.js
//   #about                  關於／計算方法    views/about.js
//   #price                  電價走勢          views/price.js
//   #wheeling               轉供費率          views/wheeling.js
//   #companies              業者排名          views/companies.js
//   #company-12             業者小檔案        views/company.js
//   #market                 綠電市場總覽      views/market.js
//   #buyers                 綠電買家排名      views/buyers.js
//   #buyer-台積電           買家小檔案        views/buyer.js
//   #cases                  案場查詢          views/cases.js
//   #case-9033              案場小檔案        views/case.js
//   #datacenter             資料中心用電估算器 views/datacenter.js
//   #tech                   綠電 vs 科技業用電 views/techpower.js
//   #grid                   電網可併網容量     views/grid.js
//   #obligation             用電大戶綠電義務試算 views/obligation.js
//
// 每一頁都有兩個函式：
//   load(ctx, ...)    向 Supabase 讀這一頁需要的資料
//   render(root, ...) 用讀到的資料畫出畫面（換語言、改視窗大小時只重畫，不重讀）

import { REFRESH_MS } from "./config.js";
import { getMeta, getCompanyRankings } from "./api.js";
import { t, getLang, setLang, name } from "./i18n.js";
import { $, el, fmt, taipeiIso } from "./util.js";
import { catColor, stackSort } from "./model.js";
import * as overview from "./views/overview.js";
import * as category from "./views/category.js";
import * as unit from "./views/unit.js";
import * as about from "./views/about.js";
import * as price from "./views/price.js";
import * as wheeling from "./views/wheeling.js";
import * as companies from "./views/companies.js";
import * as company from "./views/company.js";
import * as market from "./views/market.js";
import * as buyers from "./views/buyers.js";
import * as buyer from "./views/buyer.js";
import * as cases from "./views/cases.js";
import * as caseView from "./views/case.js";
import * as datacenter from "./views/datacenter.js";
import * as techpower from "./views/techpower.js";
import * as grid from "./views/grid.js";
import * as obligation from "./views/obligation.js";
import { initAnalytics, trackPage, trackEvent } from "./analytics.js";

// 時間範圍：往回看幾小時、用哪種粒度
//   30 天、1 年的點太多（4,320 個、52,560 個），改用每小時平均、每日平均，網站才讀得動、畫得快
const RANGES = {
  "24h": { hours: 24, bucket: "10min" },
  "7d": { hours: 24 * 7, bucket: "10min" },
  "30d": { hours: 24 * 30, bucket: "hour" },
  "1y": { hours: 24 * 365, bucket: "day" },
};
const BUCKET_STEP = { "10min": 600e3, hour: 3600e3, day: 86400e3 };
const TAIPEI_OFFSET = 8 * 3600e3;   // 台灣時間 = UTC + 8 小時，「一天」要從台灣的 00:00 算起

const state = { range: "24h", customStart: null, route: null, ctx: null, data: null, loadId: 0 };

// 任選七天：網址加上 ?start=2026-11-20，可以加書籤、分享
const ARCHIVE_AFTER_DAYS = 50;   // 開始日期比這個更早，機組的資料就從備份檔讀（資料庫只留 60 天）
{
  const start = new URLSearchParams(location.search).get("start");
  if (/^\d{4}-\d{2}-\d{2}$/.test(start || "")) Object.assign(state, { range: "custom", customStart: start });
}
function setStartParam(start) {
  const q = start ? `?start=${start}` : "";
  history.replaceState(null, "", location.pathname + q + location.hash);
}

// 網址的 # → 要顯示哪一頁
function parseRoute() {
  const h = decodeURIComponent(location.hash.slice(1));
  let m;
  if ((m = h.match(/^category-([a-z_]+)$/))) return { view: category, arg: m[1], key: h };
  if ((m = h.match(/^unit-(\d+)$/))) return { view: unit, arg: Number(m[1]), key: h };
  if (h === "about") return { view: about, arg: null, key: h };
  if (h === "price") return { view: price, arg: null, key: h };
  if (h === "wheeling") return { view: wheeling, arg: null, key: h };
  if (h === "companies") return { view: companies, arg: null, key: h };
  if ((m = h.match(/^company-(\d+)$/))) return { view: company, arg: Number(m[1]), key: h };
  if (h === "market") return { view: market, arg: null, key: h };
  if (h === "buyers") return { view: buyers, arg: null, key: h };
  if ((m = h.match(/^buyer-(.+)$/))) return { view: buyer, arg: m[1], key: h };
  if (h === "cases") return { view: cases, arg: null, key: h };
  if ((m = h.match(/^case-(\d+)$/))) return { view: caseView, arg: Number(m[1]), key: h };
  if (h === "datacenter") return { view: datacenter, arg: null, key: h };
  if (h === "tech") return { view: techpower, arg: null, key: h };
  if (h === "grid") return { view: grid, arg: null, key: h };
  if (h === "obligation") return { view: obligation, arg: null, key: h };
  // 看不懂的網址（例如打錯字）：回到總覽，並顯示提示，不要默默跳回去讓人以為壞掉了
  return { view: overview, arg: null, key: "", unknown: h !== "" };
}

// 有些頁面不需要時間範圍按鈕、也不用每 3 分鐘自動更新（關於頁、電價頁）。
// 頁面可以在自己的檔案裡寫 export const showFilters = false、autoRefresh = false。
const showsFilters = (view) => view !== about && view.showFilters !== false;
const refreshes = (view) => view !== about && view.autoRefresh !== false;

// =====================================================================
// 讀資料
// =====================================================================
// refresh：是不是「每 3 分鐘的自動更新」。自動更新時，如果台電還沒有新資料，就不重新下載，節省流量。
async function load({ refresh = false } = {}) {
  const id = ++state.loadId;           // 連續點很快時，只採用最後一次的結果
  const route = parseRoute();
  if (route.unknown) {
    showBanner(t("notFound"));
    history.replaceState(null, "", location.pathname);
  }
  if (refresh && state.route?.key !== route.key) refresh = false;
  if (refresh && !refreshes(route.view)) return;   // 這一頁不用自動更新
  const view = $("#view");
  view.classList.add("stale");         // 讀取中先把舊畫面變淡，不要整個清掉
  try {
    const meta = await getMeta();
    if (!meta.latest) throw new Error("no data");
    if (refresh && state.ctx && meta.latest === state.ctx.meta.latest) return;   // 沒有新資料，畫面不用變
    if (refresh && state.range === "custom") return;     // 任選的過去七天不會變，不用重新讀
    const latestMs = new Date(meta.latest).getTime();
    const ctx = state.range === "custom" ? customCtx(meta, latestMs) : rangeCtx(meta, latestMs);
    const data = await route.view.load(ctx, route.arg);
    if (id !== state.loadId) return;
    if (data === null) {               // 網址裡的分類或機組不存在
      showBanner(t("notFound"));
      history.replaceState(null, "", location.pathname);
      return load();
    }
    const changedPage = state.route?.key !== route.key;
    Object.assign(state, { route, ctx, data });
    if (!$("#banner").dataset.keep) $("#banner").hidden = true;
    delete $("#banner").dataset.keep;
    render();
    if (changedPage) window.scrollTo(0, 0);
    trackPage(document.title);       // 瀏覽人數統計（同一頁只記一次）
  } catch (err) {
    if (id !== state.loadId) return;
    console.error(err);
    showBanner(`${t("error")}：${err.message}`, true);
  } finally {
    if (id === state.loadId) view.classList.remove("stale");
  }
}

// 固定範圍（24 小時、7 天、30 天、1 年）：從最新一筆往回算
function rangeCtx(meta, latestMs) {
  const range = RANGES[state.range];
  const to = latestMs + 60e3;   // 包含最新一筆
  // 開始時間對齊到整點／台灣的 00:00，第一格才不會只有半小時、半天；
  // 也不早於第一筆資料（資料從 2026-11-13 開始，1 年的範圍前面會是空的）
  const step = BUCKET_STEP[range.bucket];
  let from = Math.floor((to - range.hours * 3600e3 + TAIPEI_OFFSET) / step) * step - TAIPEI_OFFSET;
  if (meta.earliest) from = Math.max(from, new Date(meta.earliest).getTime());
  return makeCtx(meta, from, to, to - 60e3, range.bucket);
}

// 任選七天：從選的日期 00:00 起算 7 天（台灣時間）。超過最新一筆的部分不算
function customCtx(meta, latestMs) {
  const first = meta.earliest.slice(0, 10), last = meta.latest.slice(0, 10);
  let start = state.customStart || defaultStart(meta);
  if (start < first) start = first;
  if (start > last) start = last;
  state.customStart = start;
  const from = new Date(`${start}T00:00:00+08:00`).getTime();
  const end = from + 7 * 86400e3;
  const to = Math.min(end, latestMs + 60e3);
  const ctx = makeCtx(meta, from, to, to === end ? end - 600e3 : to - 60e3, "10min");
  // 開始日期太舊，資料庫已經沒有機組的原始紀錄 → 機組資料從備份檔讀（見 js/archive.js）
  ctx.useArchive = from < latestMs - ARCHIVE_AFTER_DAYS * 86400e3;
  return ctx;
}
const defaultStart = (meta) => taipeiIso(new Date(meta.latest).getTime() - 13 * 86400e3).slice(0, 10);

function makeCtx(meta, from, to, lastMs, bucket) {
  return {
    meta, from, to, bucket, range: state.range, customStart: state.customStart,
    fromIso: new Date(from).toISOString(), toIso: new Date(to).toISOString(),
    fromLabel: taipeiIso(from).slice(5).replace("T", " "), toLabel: taipeiIso(lastMs).slice(5).replace("T", " "),
  };
}

function showBanner(message, withRetry = false) {
  const b = $("#banner");
  b.replaceChildren(el("span", { textContent: message }));
  if (withRetry) b.append(el("button", { type: "button", textContent: t("retry"), onclick: load }));
  else b.dataset.keep = "1";
  b.hidden = false;
}

// =====================================================================
// 畫面
// =====================================================================
function render() {
  document.documentElement.lang = getLang() === "en" ? "en" : "zh-Hant";
  document.querySelectorAll("[data-t]").forEach((e) => { e.textContent = t(e.dataset.t); });
  document.querySelectorAll("[data-lang]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.lang === getLang()));
  document.querySelectorAll("#ranges button").forEach((b) => b.setAttribute("aria-pressed", b.dataset.range === state.range));
  // 任選七天的日期欄位：只有選「自訂」時出現，可選的日期是有資料的日子
  const picker = $("#customStart");
  picker.hidden = state.range !== "custom";
  picker.setAttribute("aria-label", t("customStartLabel"));
  picker.title = t("customStartLabel");
  if (state.ctx) {
    picker.min = state.ctx.meta.earliest.slice(0, 10);
    picker.max = state.ctx.meta.latest.slice(0, 10);
    if (state.customStart) picker.value = state.customStart;
  }
  $("#filters").hidden = !!state.route && !showsFilters(state.route.view);   // 關於頁、電價頁不需要時間範圍
  $("#q").placeholder = t("searchPlaceholder");
  $("#q").setAttribute("aria-label", t("searchLabel"));
  markCurrent();
  if (!state.ctx) { document.title = t("title"); return; }
  const { meta } = state.ctx;
  $("#asof").textContent = `${meta.latest.slice(5, 10).replace("-", "/")} ${meta.latest.slice(11, 16)}`;
  $("#live").title = t("asof", `${meta.latest.slice(0, 10)} ${meta.latest.slice(11, 16)}`);
  renderNav(meta);
  state.route.view.render($("#view"), state.ctx, state.data);
  const h = $("#view .pagetitle");
  document.title = h ? `${h.firstChild?.nextSibling?.textContent || h.textContent} | ${t("title")}` : t("title");
}

// =====================================================================
// 左側選單：標出目前所在的頁面，列出各能源類型和目前的發電量
// =====================================================================
function markCurrent() {
  const h = decodeURIComponent(location.hash.slice(1));
  const key = h.startsWith("company-") ? "companies" : h.startsWith("buyer-") ? "buyers" : h.startsWith("case-") ? "cases" : h;
  document.querySelectorAll(".side a[data-route]").forEach((a) => {
    if (a.dataset.route === key) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
}

function renderNav(meta) {
  const sum = {};
  meta.units.forEach((u) => { sum[u.category_id] = (sum[u.category_id] || 0) + (u.output_mw || 0); });
  $("#navcats").replaceChildren(...stackSort(meta.categories).map((c) => {
    const dot = el("i"); dot.style.background = catColor(c);
    const a = el("a", { href: `#category-${c.code}` }, [dot, el("span", { textContent: name(c) }), el("span", { className: "mw", textContent: fmt(sum[c.id] || 0) })]);
    a.dataset.route = `category-${c.code}`;
    return a;
  }));
  markCurrent();
}

// =====================================================================
// 搜尋：機組、能源類型、業者（業者名單第一次搜尋時才讀）
// =====================================================================
let companiesList = null;
async function loadCompanies() {
  if (companiesList) return;
  companiesList = [];
  try {
    const d = await getCompanyRankings();
    const seen = new Set();
    [...(d.retailers || []), ...(d.generators || [])].forEach((c) => {
      if (seen.has(c.id)) return;
      seen.add(c.id);
      companiesList.push(c);
    });
    showResults();
  } catch { /* 讀不到業者就只搜機組和能源類型 */ }
}

let hits = [], sel = 0;
function showResults() {
  const q = $("#q"), box = $("#results"), s = q.value.trim().toLowerCase();
  if (!s || !state.ctx) { box.hidden = true; q.setAttribute("aria-expanded", "false"); return; }
  const meta = state.ctx.meta;
  const match = (...names) => names.some((n) => n && n.toLowerCase().includes(s));
  const catOf = (id) => meta.categories.find((c) => c.id === id);
  hits = [
    ...meta.categories.filter((c) => match(c.name_zh, c.name_en, c.code)).map((c) => ({ href: `#category-${c.code}`, title: name(c), sub: t("searchCategory"), color: catColor(c), v: "" })),
    ...meta.units.filter((u) => match(u.name_zh, u.name_en)).map((u) => {
      const c = catOf(u.category_id);
      return { href: `#unit-${u.id}`, title: name(u), sub: `${t("searchUnit")} · ${c ? name(c) : ""}`, color: c ? catColor(c) : "var(--muted)", v: u.output_mw == null ? "" : fmt(u.output_mw, 1) + " MW" };
    }),
    ...(companiesList || []).filter((c) => match(c.short_name_zh, c.name_zh, c.name_en)).map((c) => ({ href: `#company-${c.id}`, title: (getLang() === "en" && c.name_en) || c.short_name_zh, sub: t("searchCompany"), color: "var(--accent)", v: "" })),
  ].slice(0, 10);
  sel = 0;
  box.replaceChildren(...(hits.length ? hits.map((h, i) => {
    const dot = el("i"); dot.style.background = h.color;
    const a = el("a", { href: h.href, className: i === sel ? "on" : "", id: `res-${i}` }, [dot,
      el("span", {}, [document.createTextNode(h.title), el("br"), el("small", { textContent: h.sub })]), el("span", { className: "v", textContent: h.v })]);
    a.setAttribute("role", "option");
    a.onclick = () => closeSearch();
    return a;
  }) : [el("p", { textContent: t("searchNone", q.value.trim()) })]));
  box.hidden = false;
  q.setAttribute("aria-expanded", "true");
}
function closeSearch() { $("#q").value = ""; $("#results").hidden = true; $("#q").setAttribute("aria-expanded", "false"); $("#q").blur(); }
$("#q").addEventListener("focus", loadCompanies);
$("#q").addEventListener("input", showResults);
$("#q").addEventListener("keydown", (e) => {
  const items = [...$("#results").querySelectorAll("a")];
  if (e.key === "Escape") closeSearch();
  else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length) {
    e.preventDefault();
    sel = (sel + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
    items.forEach((a, i) => a.classList.toggle("on", i === sel));
    items[sel].scrollIntoView({ block: "nearest" });
  } else if (e.key === "Enter" && items[sel]) { e.preventDefault(); location.hash = items[sel].getAttribute("href"); closeSearch(); }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $("#q").focus(); }
});
document.addEventListener("click", (e) => { if (!e.target.closest(".search")) $("#results").hidden = true; });

// =====================================================================
// 手機：左上角的按鈕打開／關上選單；點選單裡的連結或選單外面就關上
// =====================================================================
const side = $("#side"), menuBtn = $("#menu");
const setMenu = (open) => { side.classList.toggle("open", open); menuBtn.setAttribute("aria-expanded", open); };
menuBtn.addEventListener("click", (e) => { e.stopPropagation(); setMenu(!side.classList.contains("open")); });
document.addEventListener("click", (e) => {
  if (side.classList.contains("open") && (!e.target.closest("#side") || e.target.closest("a"))) setMenu(false);
});

// =====================================================================
// 使用者的操作
// =====================================================================
document.querySelectorAll("[data-lang]").forEach((b) => { b.onclick = () => { setLang(b.dataset.lang); render(); trackEvent("lang-" + b.dataset.lang); }; });
document.querySelectorAll("#ranges button").forEach((b) => {
  b.onclick = () => {
    const r = b.dataset.range;
    if (!RANGES[r] && r !== "custom") return;
    state.range = r;
    if (r === "custom" && !state.customStart && state.ctx) state.customStart = defaultStart(state.ctx.meta);
    setStartParam(r === "custom" ? state.customStart : null);
    render(); load(); trackEvent("range-" + r);
  };
});
$("#customStart").addEventListener("change", (e) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) return;
  state.customStart = e.target.value;
  setStartParam(state.customStart);
  load();
});
window.addEventListener("hashchange", () => { markCurrent(); load(); });
let resizeTimer, lastWidth = innerWidth;
window.addEventListener("resize", () => {
  if (innerWidth === lastWidth) return;          // 手機捲動時網址列伸縮也會觸發 resize，寬度沒變就不重畫
  lastWidth = innerWidth;
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (state.ctx) render(); }, 150);
});
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => { if (state.ctx) render(); });

// =====================================================================
// 開始
// =====================================================================
initAnalytics();                                                            // 瀏覽人數統計（有設定代號才會啟動）
render();                                                                   // 先把介面文字放上去
load();                                                                     // 讀第一次資料
setInterval(() => { if (!document.hidden) load({ refresh: true }); }, REFRESH_MS);           // 之後每 3 分鐘檢查一次
document.addEventListener("visibilitychange", () => { if (!document.hidden) load({ refresh: true }); });   // 切回分頁時馬上檢查
