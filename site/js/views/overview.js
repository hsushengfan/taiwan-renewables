// 總覽頁：一句話的重點、四個數字、各能源堆疊面積圖（再生能源在最下面）＋右側目前發電量排行、
//         能源類型表（點一列進入該類型的頁面）、再生能源業者排名前 5 名
import { getCategorySeries, getCompanyRankings } from "../api.js";
import { t, name, getLang } from "../i18n.js";
import { el, fmt, pct, mean, energyMwh as sumEnergy, hhmm, cssVar } from "../util.js";
import { stackedChart } from "../charts.js";
import { catColor, catColorVar, latestByCategory, stackSort } from "../model.js";
import { downloadButton, cardFoot } from "../download.js";
import { coName } from "./companies.js";

const hidden = new Set();   // 圖上被隱藏的分類（換頁回來時保留）

export async function load(ctx) {
  // 業者排名讀不到時，總覽頁其他部分照常顯示
  const [series, rankings] = await Promise.all([
    getCategorySeries(ctx.fromIso, ctx.toIso, ctx.bucket),
    getCompanyRankings().catch(() => null),
  ]);
  return { series, rankings };
}

export function render(root, ctx, data) {
  // 尖峰出現在什麼時候：24 小時寫「時:分」、7 天和 30 天寫「月-日 時:分」、1 年（每日平均）只寫「月-日」
  const peakWhen = (iso) => (series.bucket === "day" ? iso.slice(5, 10)
    : ctx.to - ctx.from > 36 * 3600e3 ? `${iso.slice(5, 10)} ${hhmm(iso)}` : hhmm(iso));
  const { meta } = ctx, { series, rankings } = data;
  const latest = latestByCategory(meta);
  const cats = stackSort(meta.categories);                       // 由下往上：再生能源在前
  const renCats = cats.filter((c) => c.is_renewable);
  const rangeLabel = t("range" + ctx.range);
  // 任選的過去七天：「現在」和「期間第一筆」差很多天，比較沒有意義，所以不顯示「比 X 前」
  const compare = ctx.range !== "custom";

  // ---- 目前（最新一筆）和期間第一筆的數字 ----
  const byCode = Object.fromEntries(meta.categories.map((c) => [c.code, Math.max(0, latest[c.id].now)]));
  const total = Object.values(byCode).reduce((s, v) => s + v, 0);
  const renewable = renCats.reduce((s, c) => s + byCode[c.code], 0);
  const share = total ? (renewable / total) * 100 : null;
  const firstVal = (c) => Math.max(0, series.series[c.id]?.output?.[0] || 0);
  const total0 = meta.categories.reduce((s, c) => s + firstVal(c), 0);
  const share0 = total0 ? (renCats.reduce((s, c) => s + firstVal(c), 0) / total0) * 100 : null;
  const solarId = meta.categories.find((c) => c.code === "solar").id;
  const solarOut = series.series[solarId]?.output || [];
  let solarPeak = 0, solarAt = null;
  solarOut.forEach((v, i) => { if ((v || 0) > solarPeak) { solarPeak = v; solarAt = series.times[i]; } });

  // ---- 一句話的重點 ----
  const renNow = renCats.map((c) => [c, byCode[c.code]]).sort((a, b) => b[1] - a[1]);
  const finding = el("div", { className: "finding" });
  if (share != null && renNow.length) {
    const h1 = el("h1", {}, [document.createTextNode(t("findA")), el("em", { textContent: share.toFixed(1) + "%" }),
      document.createTextNode(t("findB") + name(renNow[0][0]))]);
    finding.append(h1);
    if (compare && share0 != null && renNow[1]) {
      finding.append(el("p", { textContent: t("findSub", share >= share0, Math.abs(share - share0).toFixed(1), rangeLabel,
        name(renNow[0][0]), fmt(renNow[0][1]), name(renNow[1][0]), fmt(renNow[1][1])) }));
    }
  }

  // ---- 四個重點數字 ----
  const change = (v, unit, d = 0) => {
    const span = el("span", { className: v >= 0 ? "up" : "down" }, [el("b", { textContent: (v >= 0 ? "+" : "−") + fmt(Math.abs(v), d) + unit })]);
    const [before, after] = t("changeVs", "\u0000", rangeLabel).split("\u0000");
    return [document.createTextNode(before), span, document.createTextNode(after)];
  };
  const stats = statTiles([
    [t("statTotal"), fmt(total), "MW", compare && total0 ? change(total - total0, " MW") : t("statTotalNote", meta.units.length)],
    [t("statRenewable"), share == null ? "—" : share.toFixed(1), "%", compare && share0 != null && share != null ? change(share - share0, t("pp"), 1) : t("statRenewableNote", fmt(renewable)), "hl"],
    [t("statWind"), fmt(byCode.wind_offshore + byCode.wind_onshore), "MW", t("statWindNote", fmt(byCode.wind_offshore), fmt(byCode.wind_onshore))],
    [t("statSolar"), fmt(byCode.solar), "MW", byCode.solar < 1 && !solarPeak ? t("statSolarNight") : t("statSolarPeak", fmt(solarPeak)) + (solarAt ? (getLang() === "en" ? ` (${peakWhen(solarAt)})` : `（${peakWhen(solarAt)}）`) : "")],
  ]);

  // ---- 堆疊面積圖 ----
  const chartBox = el("div");
  const legend = el("div", { className: "legend" });
  legend.setAttribute("aria-label", t("legendLabel"));
  const shown = () => cats.filter((c) => !hidden.has(c.id));
  const drawChart = () => {
    const vis = shown();
    const layers = vis.map((c) => ({ label: name(c), color: cssVar(catColorVar(c)), hatch: false, values: series.series[c.id]?.output || [] }));
    const nRen = vis.filter((c) => c.is_renewable).length;
    stackedChart(chartBox, { times: series.times, bucket: series.bucket, from: ctx.from, layers,
      subtotal: nRen && nRen === renCats.length ? { count: nRen, label: t("renewTotal"), color: cssVar("--accent-ink") } : null });
  };
  const chip = (c) => {
    const sw = el("i");
    sw.style.backgroundColor = catColor(c);
    const b = el("button", { className: "chip", type: "button" }, [sw, document.createTextNode(name(c))]);
    b.setAttribute("aria-pressed", !hidden.has(c.id));
    b.onclick = () => {
      hidden.has(c.id) ? hidden.delete(c.id) : hidden.add(c.id);
      if (hidden.size === meta.categories.length) hidden.delete(c.id);   // 至少留一個
      drawLegend(); drawChart();
    };
    return b;
  };
  const drawLegend = () => {
    const line = el("span", { className: "grp" }, [el("i", { className: "line" })]);
    line.style.display = "inline-flex"; line.style.alignItems = "center"; line.style.gap = "6px";
    line.append(document.createTextNode(t("renewTotalKey")));
    legend.replaceChildren(
      el("span", { className: "grp", textContent: t("legendRenew") }), ...renCats.map(chip),
      el("span", { className: "grp", textContent: t("legendOther") }), ...cats.filter((c) => !c.is_renewable).map(chip),
      line);
  };
  const bucketLabel = t(series.bucket === "10min" ? "bucket10" : series.bucket === "hour" ? "bucketHour" : "bucketDay");
  const source = [t("footSource").replace(/^[^：:]*[：:]\s*/, ""), "https://data.gov.tw/dataset/8931"];
  const chartCsv = () => [
    [t("csvTime"), ...cats.map((c) => name(c) + " (MW)")],
    ...series.times.map((time, i) => [time.slice(0, 16).replace("T", " "), ...cats.map((c) => series.series[c.id]?.output?.[i] ?? "")]),
  ];
  const chartCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [
      el("div", { className: "ttl" }, [el("h2", { textContent: t("chartTitle") }),
        el("span", { className: "sub", textContent: t("chartSub", bucketLabel) + (getLang() === "en" ? "; " : "，") + t("chartStackNote") })])]),
    legend, chartBox,
    cardFoot([source], ctx.toLabel,
      downloadButton(`taiwan-power-by-source-${ctx.to - ctx.from > 36 * 3600e3 ? "7d" : "24h"}.csv`, chartCsv))]);

  // ---- 右側：目前發電量排行 ----
  const now = [...meta.categories].sort((a, b) => latest[b.id].now - latest[a.id].now);
  const maxNow = Math.max(1, ...now.map((c) => latest[c.id].now));
  const rankList = el("div", { className: "rank" }, now.map((c) => {
    const v = latest[c.id].now;
    const dot = el("i"); dot.style.background = catColor(c);
    const bar = el("i"); bar.style.width = Math.max(0, (v / maxNow) * 100) + "%"; bar.style.background = catColor(c);
    return el("a", { className: "it " + (c.is_renewable ? "ren" : "fos"), href: `#category-${c.code}` }, [
      dot, el("span", { className: "nm", textContent: name(c) }), el("span", { className: "track" }, [bar]),
      el("span", { className: "v" }, [document.createTextNode(fmt(v)), el("small", { textContent: total ? ((Math.max(0, v) / total) * 100).toFixed(1) + "%" : "" })])]);
  }));
  const rankCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("div", { className: "ttl" }, [el("h2", { textContent: t("rankTitle") }),
      el("span", { className: "sub", textContent: t("rankSub", hhmm(meta.latest)) })])]),
    rankList, el("p", { className: "note", textContent: t("rankNote") })]);

  // ---- 能源類型表 ----
  const shareTotal = Object.values(latest).reduce((s, c) => s + Math.max(0, c.now), 0);
  const tableData = now.map((c) => {
    const s = series.series[c.id] || { output: [], cf: [] }, L = latest[c.id];
    const sh = shareTotal ? Math.max(0, L.now) / shareTotal : 0;
    const energyMwh = sumEnergy(series.times, s.output, series.bucket, ctx.to - 60e3);
    return { c, L, sh, energy: energyMwh / t("energyUnit"), cf: mean(s.cf) };
  });
  const rows = tableData.map(({ c, L, sh, energy, cf }) => {
    const sw = el("i", { className: "sw" });
    sw.style.backgroundColor = catColor(c);
    const bar = el("i", { className: "bar" });
    bar.style.width = Math.max(2, sh * 120) + "px";
    bar.style.background = catColor(c);
    const href = `#category-${c.code}`;
    const tr = el("tr", { tabIndex: 0 }, [
      el("td", {}, [sw, el("a", { href, textContent: name(c) })]),
      el("td", { textContent: fmt(L.now) }),
      el("td", { className: "c" }, [bar, document.createTextNode((sh * 100).toFixed(1) + "%")]),
      el("td", { textContent: fmt(L.cap) }),
      el("td", { textContent: fmt(energy) }),
      el("td", { textContent: pct(cf) }),
      el("td", { textContent: L.units }),
    ]);
    tr.onclick = (e) => { if (e.target.tagName !== "A") location.hash = href; };
    tr.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); location.hash = href; } };
    return tr;
  });
  const heads = [t("colCategory"), t("colNow"), [t("colShare"), "c"], t("colCapacity"), t("colEnergy"), t("colCf"), t("colUnits")];
  const tableCsv = () => [
    heads.map((h) => (Array.isArray(h) ? h[0] : h)),
    ...tableData.map(({ c, L, sh, energy, cf }) => [name(c), L.now.toFixed(1), (sh * 100).toFixed(1) + "%", L.cap.toFixed(1), energy.toFixed(1), cf == null ? "" : (cf * 100).toFixed(1) + "%", L.units]),
  ];
  const catCard = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("div", { className: "ttl" }, [el("h2", { textContent: t("catTitle") }), el("span", { className: "sub", textContent: t("catHint") })])]),
    table(heads, rows),
    el("p", { className: "note", textContent: t("catNote") }),
    cardFoot([source], ctx.toLabel, downloadButton(`taiwan-power-sources-${ctx.to - ctx.from > 36 * 3600e3 ? "7d" : "24h"}.csv`, tableCsv))]);

  // ---- 再生能源業者排名前 5 名（詳細在業者排名頁） ----
  const kids = [finding, stats, el("div", { className: "row2" }, [chartCard, rankCard]), catCard];
  if (rankings && (rankings.retailers?.length || rankings.generators?.length)) {
    const top5 = (list) => {
      const L = [...(list || [])].sort((a, b) => Number(b.cum_mwh) - Number(a.cum_mwh)).slice(0, 5);
      const m = Math.max(1, ...L.map((x) => Number(x.cum_mwh)));
      return el("div", { className: "rank" }, L.map((x) => {
        const bar = el("i"); bar.style.width = (Number(x.cum_mwh) / m) * 100 + "%"; bar.style.background = "var(--accent)";
        return el("a", { className: "it", href: `#company-${x.id}` }, [el("span", { className: "nm", textContent: coName(x) }),
          el("span", { className: "track" }, [bar]), el("span", { className: "v", textContent: fmt(Number(x.cum_mwh)) })]);
      }));
    };
    kids.push(el("section", { className: "card" }, [
      el("div", { className: "cardhead" }, [el("div", { className: "ttl" }, [el("h2", { textContent: t("coTeaser") }),
        el("span", { className: "sub", textContent: rankings.as_of ? t("coTeaserAsOf", rankings.as_of) : "" })]),
        el("a", { className: "more", href: "#companies", textContent: t("coTeaserMore") })]),
      el("div", { className: "cos" }, [
        el("div", {}, [el("h3", { textContent: t("coTeaserRetail") }), top5(rankings.retailers)]),
        el("div", {}, [el("h3", { textContent: t("coTeaserGen") }), top5(rankings.generators)])])]));
  }

  root.replaceChildren(...kids);
  drawLegend();
  drawChart();
}

// ---- 這幾個小工具，類型頁和機組頁也會用到 ----

// 一排數字卡片：[[標題, 數字, 單位, 說明, 額外的 class], ...]
//   說明可以是文字，或一串元素（例如有顏色的增減數字）
export function statTiles(items) {
  return el("section", { className: "stats" }, items.map(([l, v, u, n, cls]) => el("div", { className: "stat" + (cls ? " " + cls : "") }, [
    el("div", { className: "l", textContent: l }),
    el("div", { className: "v" }, [document.createTextNode(v), el("small", { textContent: u })]),
    Array.isArray(n) ? el("div", { className: "n" }, n) : el("div", { className: "n", textContent: n })])));
}

// 表格：headers 可以是文字，或 [文字, 欄位的 class]
export function table(headers, rows, { id } = {}) {
  const ths = headers.map((h) => (Array.isArray(h) ? el("th", { textContent: h[0], className: h[1] }) : el("th", { textContent: h })));
  const tbl = el("table", id ? { id } : {}, [el("thead", {}, [el("tr", {}, ths)]), el("tbody", {}, rows)]);
  return el("div", { className: "scroll" }, [tbl]);
}
