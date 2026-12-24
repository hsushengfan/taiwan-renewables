// 用電大戶綠電義務試算器（#obligation）
//
// 依現行「一定契約容量以上之電力用戶應設置再生能源發電設備管理辦法」（112-10-17 修正）試算：
//   義務裝置容量 ＝ 前一年度平均契約容量 × 10%（契約容量 5,000 瓩以上才有義務）
//   提早完成折減：3 年內完成減 20%、4 年內完成減 10%；既有再生能源設備可折抵，最多 20%
//   四種履行方式：
//     1. 設置再生能源發電設備：裝置容量 ＝ 義務裝置容量
//     2. 購買再生能源電力及憑證：每年購買度數 ＝ 義務裝置容量 × 每瓩年售電量參數（依能源別，附件）
//     3. 設置儲能設備：容量 ＝ 義務裝置容量 × 2 小時
//     4. 繳納代金：每年 ＝ 未履行義務裝置容量 × 2,500 度/瓩 × 代金費率 4 元/度（110-03-15 經濟部公告）
//
// 成本只用官方數字（代金）；買綠電的價格由使用者自己輸入（市場價格沒有官方公開資料）。

import { addText, t, getLang } from "../i18n.js";
import { el, fmt } from "../util.js";
import { downloadButton, cardFoot } from "../download.js";
import { crumbs } from "./category.js";
import { stat, proseCard } from "./greenmarket.js";

export const autoRefresh = false;
export const showFilters = false;

const THRESHOLD_KW = 5000;
const RATIO = 0.10;
const FEE_KWH_PER_KW = 2500;
const FEE_RATE = 4;   // 元/度
// 附件：各再生能源類別之每瓩年售電量參數（度/瓩）
const PARAMS = { solar: 1250, onshore_small: 1750, onshore: 2500, offshore: 3750, hydro: 3900, bio: 5300, bio_ad: 6600, waste: 7200, geo: 6400 };
const SRC = {
  law: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=J0130095",
  params: "https://www.laws.taipei.gov.tw/lawatt/Law/A040100150008800-20231017-6000-001.pdf",
  fee: "https://gazette.nat.gov.tw/EG_FileManager/eguploadpub/eg027048/ch04/type3/gov31/num6/Eg.pdf",
  reo: "https://www.reo.org.tw/",
};
const DEFAULTS = { cap: 10000, existing: 0, early: "5", type: "solar", price: "" };
const state = { ...DEFAULTS };

export async function load() { return {}; }

export function compute(s) {
  const cap = Number(s.cap) || 0;
  const obliged = cap >= THRESHOLD_KW;
  const base = cap * RATIO;
  const earlyCut = s.early === "3" ? 0.2 : s.early === "4" ? 0.1 : 0;
  const existingCut = Math.min(Number(s.existing) || 0, base * 0.2);   // 既有設備折抵最多 20%
  const kw = obliged ? Math.max(0, base * (1 - earlyCut) - existingCut) : 0;
  const param = PARAMS[s.type];
  const buyKwh = kw * param;
  const feeYear = kw * FEE_KWH_PER_KW * FEE_RATE;
  const breakeven = (FEE_KWH_PER_KW * FEE_RATE) / param;   // 買綠電每度低於這個價格，就比繳代金便宜
  const price = s.price === "" ? null : Number(s.price);
  return { cap, obliged, base, earlyCut, existingCut, kw, param, buyKwh, storageKwh: kw * 2, feeYear, breakeven, buyCost: price == null ? null : buyKwh * price };
}

export function render(root) {
  const rerender = () => render(root);
  const L = t("obIn"), O = t("obOut");
  const r = compute(state);

  const head = el("div", { className: "pagehead" }, [
    crumbs([[t("navOverview"), "#"], [t("navObligation")]]),
    el("h2", { className: "pagetitle", textContent: t("obTitle") }),
    el("p", { className: "sub", textContent: t("obLead") }),
  ]);

  const field = (label, input, note) => el("label", { className: "dcfield" }, [el("span", { className: "l", textContent: label }), input, note ? el("span", { className: "n", textContent: note }) : ""]);
  const num = (key, step = "any") => {
    const i = el("input", { type: "number", step, min: 0, value: state[key], className: "datepick" });
    i.onchange = () => { state[key] = i.value === "" ? "" : Math.max(0, Number(i.value)); rerender(); };
    return i;
  };
  const sel = (key, opts) => {
    const s = el("select", { className: "datepick" }, Object.entries(opts).map(([k, label]) => { const o = el("option", { value: k, textContent: label }); o.selected = state[key] === k; return o; }));
    s.onchange = () => { state[key] = s.value; rerender(); };
    return s;
  };
  const inputs = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("obInputTitle") })]),
    el("div", { className: "dcgrid" }, [
      field(L.cap, num("cap", "1"), L.capNote),
      field(L.early, sel("early", L.earlyOpts), L.earlyNote),
      field(L.existing, num("existing", "1"), L.existingNote),
      field(L.type, sel("type", L.types), L.typeNote(fmt(PARAMS[state.type], 0))),
      field(L.price, num("price", "0.01"), L.priceNote),
    ]),
    el("button", { type: "button", className: "dl", textContent: t("dcReset"), onclick: () => { Object.assign(state, DEFAULTS); rerender(); } }),
  ]);

  const kids = [el("div", { className: "cardhead" }, [el("h2", { textContent: t("obOutTitle") })])];
  if (!r.obliged) {
    kids.push(el("p", { className: "note", textContent: O.notObliged(fmt(THRESHOLD_KW, 0)) }));
  } else {
    kids.push(el("div", { className: "stats" }, [
      stat(O.kw, fmt(r.kw, 0), O.kwUnit, O.kwNote(fmt(r.base, 0), (r.earlyCut * 100).toFixed(0), fmt(r.existingCut, 0)), true),
      stat(O.build, fmt(r.kw, 0), O.kwUnit, O.buildNote),
      stat(O.buy, fmt(r.buyKwh / 1e4, 1), O.wan, O.buyNote(fmt(r.buyKwh, 0), fmt(r.param, 0))),
      stat(O.storage, fmt(r.storageKwh, 0), "kWh", O.storageNote(fmt(r.kw, 0))),
      stat(O.fee, fmt(r.feeYear / 1e4, 0), O.wanYuan, O.feeNote),
      stat(O.breakeven, fmt(r.breakeven, 2), O.yuanPerKwh, O.breakevenNote(L.types[state.type])),
    ]));
    if (r.buyCost != null) kids.push(el("p", { className: "note", textContent: O.compare(r.buyCost, r.feeYear, r.buyCost < r.feeYear) }));
    kids.push(el("pre", { className: "note dcformula", textContent: O.formula(fmt(r.cap, 0), fmt(r.base, 0), fmt(r.kw, 0), fmt(r.feeYear, 0)) }));
  }
  const csv = () => [[O.csvItem, O.csvValue, O.csvUnit, O.csvSource],
    [L.cap, r.cap, "kW", ""], [O.csvObliged, r.obliged ? "Y" : "N", "", SRC.law],
    [O.csvBase, r.base.toFixed(1), "kW", SRC.law], [O.csvEarly, (r.earlyCut * 100).toFixed(0), "%", SRC.law], [O.csvExisting, r.existingCut.toFixed(1), "kW", SRC.law],
    [O.kw, r.kw.toFixed(1), "kW", ""], [O.buy, r.buyKwh.toFixed(0), O.kwh, SRC.params], [O.storage, r.storageKwh.toFixed(0), "kWh", SRC.law],
    [O.fee, r.feeYear.toFixed(0), O.yuan, SRC.fee], [O.breakeven, r.breakeven.toFixed(3), O.yuanPerKwh, ""],
    ...(r.buyCost != null ? [[O.csvBuyCost, r.buyCost.toFixed(0), O.yuan, O.csvUserPrice]] : [])];
  kids.push(cardFoot([[O.srcLaw, SRC.law], [O.srcParams, SRC.params], [O.srcFee, SRC.fee]], O.checked, downloadButton("taiwan-re-obligation-estimate.csv", csv)));
  const results = el("section", { className: "card" }, kids);

  // 各能源別的參數表
  const pc = t("obParamCols");
  const paramTable = el("section", { className: "card" }, [
    el("div", { className: "cardhead" }, [el("h2", { textContent: t("obParamTitle") })]),
    el("div", { className: "scroll" }, [el("table", { className: "ranktable" }, [
      el("thead", {}, [el("tr", {}, [el("th", { className: "c", textContent: pc.type }), el("th", { textContent: pc.param }), el("th", { textContent: pc.buy }), el("th", { textContent: pc.breakeven })])]),
      el("tbody", {}, Object.entries(PARAMS).map(([k, p]) => el("tr", {}, [
        el("td", { className: "c", textContent: L.types[k] }), el("td", { textContent: fmt(p, 0) }),
        el("td", { textContent: r.obliged ? fmt(r.kw * p, 0) : "—" }), el("td", { textContent: fmt((FEE_KWH_PER_KW * FEE_RATE) / p, 2) }),
      ]))),
    ])]),
    cardFoot([[O.srcParams, SRC.params]], "", downloadButton("taiwan-re-obligation-parameters.csv", () => [[pc.type, pc.param, pc.buy, pc.breakeven],
      ...Object.entries(PARAMS).map(([k, p]) => [L.types[k], p, r.obliged ? (r.kw * p).toFixed(0) : "", ((FEE_KWH_PER_KW * FEE_RATE) / p).toFixed(3)])])),
  ]);

  root.replaceChildren(head, inputs, results, paramTable, proseCard(t("obMethodTitle"), t("obMethod"), t("obLimitsTitle"), t("obLimits")));
}

addText({
  navObligation: "用電大戶綠電義務試算",
  obTitle: "用電大戶綠電義務試算器",
  obLead: "契約容量 5,000 瓩以上的用電戶，依《再生能源發展條例》要設置或購買一定比例的綠電。輸入契約容量，算出義務量，以及四種履行方式各需要多少：自建、買綠電和憑證、設儲能、繳代金。",
  obInputTitle: "輸入",
  obIn: {
    cap: "前一年度平均契約容量（瓩）", capNote: "和台電簽訂的經常契約容量，以日平均計算",
    early: "預計多久完成", earlyNote: "從接到通知那一年的 1 月 1 日起算；提早完成可以減少義務量",
    earlyOpts: { "3": "3 年內（減 20%）", "4": "4 年內（減 10%）", "5": "5 年內（不減）" },
    existing: "已經設置的再生能源（瓩）", existingNote: "既有設備可以折抵，最多折抵義務量的 20%（實際認定以主管機關為準）",
    type: "如果買綠電，買哪一種", typeNote: (p) => `每瓩年售電量參數：${p} 度/瓩`,
    types: { solar: "太陽光電", onshore_small: "陸域風力（不及 30 瓩）", onshore: "陸域風力（30 瓩以上）", offshore: "離岸風力", hydro: "小水力", bio: "生質能（無厭氧消化設備）", bio_ad: "生質能（有厭氧消化設備）", waste: "廢棄物發電", geo: "地熱" },
    price: "你的綠電報價（元/度，可不填）", priceNote: "含憑證的綠電價格；沒有官方公開的市場價格，請填你拿到的報價",
  },
  obOutTitle: "試算結果",
  obOut: {
    notObliged: (th) => `契約容量未達 ${th} 瓩，目前沒有義務。`,
    kw: "義務裝置容量", kwUnit: "瓩", kwNote: (b, e, x) => `契約容量 × 10% ＝ ${b} 瓩，提早完成減 ${e}%，既有設備折抵 ${x} 瓩`,
    build: "方式一：自建再生能源", buildNote: "設置這麼多瓩的再生能源發電設備",
    buy: "方式二：每年買綠電和憑證", wan: "萬度", buyNote: (k, p) => `${k} 度 ＝ 義務裝置容量 × ${p} 度/瓩`,
    storage: "方式三：設置儲能", storageNote: (k) => `${k} 瓩 × 最小供電時數 2 小時`,
    fee: "方式四：每年繳代金", wanYuan: "萬元／年", feeNote: "義務裝置容量 × 2,500 度/瓩 × 4 元/度",
    breakeven: "買綠電比繳代金便宜的價格", yuanPerKwh: "元/度", breakevenNote: (type) => `買${type}時，綠電報價低於這個價格，買綠電就比繳代金便宜`,
    compare: (buy, fee, cheaper) => `用你的報價：每年買綠電約 ${fmt(buy / 1e4, 0)} 萬元，繳代金約 ${fmt(fee / 1e4, 0)} 萬元，${cheaper ? "買綠電比較便宜" : "繳代金反而比較便宜"}。`,
    formula: (c, b, k, f) => `計算：${c} 瓩 × 10% ＝ ${b} 瓩 → 折減後 ${k} 瓩；代金 ＝ ${k} × 2,500 × 4 ＝ ${f} 元／年`,
    srcLaw: "管理辦法（全國法規資料庫）", srcParams: "每瓩年售電量參數（附件）", srcFee: "代金費率公告（行政院公報）",
    checked: "2026-12-24 查證",
    kwh: "度", yuan: "元",
    csvItem: "項目", csvValue: "數值", csvUnit: "單位", csvSource: "出處", csvObliged: "是否為義務用戶", csvBase: "折減前義務裝置容量",
    csvEarly: "提早完成折減", csvExisting: "既有設備折抵", csvBuyCost: "買綠電每年成本", csvUserPrice: "使用者輸入的報價",
  },
  obParamTitle: "各種綠電的每瓩年售電量參數，以及和代金打平的價格",
  obParamCols: { type: "能源別", param: "每瓩年售電量參數（度/瓩）", buy: "每年要買的度數", breakeven: "和代金打平的綠電價格（元/度）" },
  obMethodTitle: "依據哪些規定",
  obMethod: [
    "《一定契約容量以上之電力用戶應設置再生能源發電設備管理辦法》（民國 112 年 10 月 17 日修正）：契約容量 5,000 瓩以上的用戶，義務裝置容量為前一年度平均契約容量的 10%。",
    "接到通知那一年的 1 月 1 日起 5 年內，用設置再生能源、購買再生能源電力及憑證、設置儲能擇一或混合履行；3 年內完成義務量減 20%，4 年內完成減 10%；既有再生能源設備可以折抵，最多 20%。",
    "購買綠電：每年購買度數＝義務裝置容量 × 管理辦法附件的「每瓩年售電量參數」，例如太陽光電 1,250 度/瓩、離岸風力 3,750 度/瓩。",
    "設置儲能：容量＝義務裝置容量 × 最小供電時數 2 小時。",
    "繳納代金：每年＝未履行的義務裝置容量 × 2,500 度/瓩 × 代金費率。代金費率依經濟部民國 110 年 3 月 15 日經能字第 11004601110 號公告，為每度 4 元。",
    "「和代金打平的價格」＝ 2,500 × 4 ÷ 每瓩年售電量參數。因為買太陽光電要買的度數比代金計算用的 2,500 度少，所以太陽光電打平的價格比較高（每度 8 元）。",
  ],
  obLimitsTitle: "使用時要注意",
  obLimits: [
    "這是試算，不是法律意見；實際義務量以經濟部（能源署）的通知為準。關係企業可以申請合併計算，這裡沒有算進去。",
    "教育業、醫療保健及社會工作服務業、運輸業、政府機關、火力發電廠等排除適用。",
    "用電大戶的範圍每兩年檢討一次：2025 年 1 月公布維持 5,000 瓩門檻，下一次檢討預計 2026 年底公布、2027 年起適用。",
    "2026 年 9 月 23 日公布的《能源管理法》修正條文，另外要求新設或增設、達規定容量的用電戶設置自用發電設備或儲能設備；門檻和比例要等子法訂定，這裡還沒有納入。",
  ],
}, {
  navObligation: "Large user RE obligation",
  obTitle: "Large electricity user renewable obligation calculator",
  obLead: "Customers with a contract capacity of 5,000 kW or more must install or buy a share of renewable power under Taiwan's Renewable Energy Development Act. Enter your contract capacity to see the obligation and what each of the four ways to meet it requires: build, buy green power and certificates, install storage, or pay the fee.",
  obInputTitle: "Inputs",
  obIn: {
    cap: "Average contract capacity last year (kW)", capNote: "Regular contract capacity with Taipower, averaged by day",
    early: "Expected completion", earlyNote: "Counted from 1 January of the year you are notified; finishing early reduces the obligation",
    earlyOpts: { "3": "Within 3 years (−20%)", "4": "Within 4 years (−10%)", "5": "Within 5 years (no reduction)" },
    existing: "Renewable capacity already installed (kW)", existingNote: "Existing equipment can be credited, up to 20% of the obligation (subject to the authority's approval)",
    type: "If buying green power, which kind", typeNote: (p) => `Annual sales parameter: ${p} kWh/kW`,
    types: { solar: "Solar", onshore_small: "Onshore wind (under 30 kW)", onshore: "Onshore wind (30 kW and over)", offshore: "Offshore wind", hydro: "Small hydro", bio: "Biomass (no anaerobic digestion)", bio_ad: "Biomass (anaerobic digestion)", waste: "Waste-to-energy", geo: "Geothermal" },
    price: "Your green power quote (NT$/kWh, optional)", priceNote: "Price including certificates; there is no official market price, so use your own quote",
  },
  obOutTitle: "Results",
  obOut: {
    notObliged: (th) => `Contract capacity is below ${th} kW, so there is currently no obligation.`,
    kw: "Obligated capacity", kwUnit: "kW", kwNote: (b, e, x) => `contract capacity × 10% = ${b} kW, less ${e}% for early completion and ${x} kW for existing equipment`,
    build: "Option 1: build renewables", buildNote: "Install this much renewable capacity",
    buy: "Option 2: buy green power and certificates each year", wan: "×10,000 kWh", buyNote: (k, p) => `${k} kWh = obligated capacity × ${p} kWh/kW`,
    storage: "Option 3: install storage", storageNote: (k) => `${k} kW × 2 hours minimum duration`,
    fee: "Option 4: pay the fee each year", wanYuan: "×NT$10,000/yr", feeNote: "obligated capacity × 2,500 kWh/kW × NT$4/kWh",
    breakeven: "Price at which buying beats the fee", yuanPerKwh: "NT$/kWh", breakevenNote: (type) => `buying ${type.toLowerCase()} is cheaper than the fee below this price`,
    compare: (buy, fee, cheaper) => `With your quote: about NT$${fmt(buy, 0)} a year to buy green power versus NT$${fmt(fee, 0)} in fees; ${cheaper ? "buying is cheaper" : "the fee is cheaper"}.`,
    formula: (c, b, k, f) => `Calculation: ${c} kW × 10% = ${b} kW → ${k} kW after reductions; fee = ${k} × 2,500 × 4 = NT$${f} a year`,
    srcLaw: "Regulations (Laws & Regulations Database)", srcParams: "Annual sales parameters (annex)", srcFee: "Fee rate notice (Executive Yuan Gazette)",
    checked: "checked 2026-12-24",
    kwh: "kWh", yuan: "NT$",
    csvItem: "Item", csvValue: "Value", csvUnit: "Unit", csvSource: "Source", csvObliged: "Obligated user", csvBase: "Obligation before reductions",
    csvEarly: "Early completion reduction", csvExisting: "Existing equipment credit", csvBuyCost: "Annual cost of buying green power", csvUserPrice: "Price entered by user",
  },
  obParamTitle: "Annual sales parameters by source, and the price that matches the fee",
  obParamCols: { type: "Source", param: "Annual sales parameter (kWh/kW)", buy: "kWh to buy each year", breakeven: "Green power price equal to the fee (NT$/kWh)" },
  obMethodTitle: "Rules used",
  obMethod: [
    "Regulations for electricity users above a certain contract capacity to install renewable energy (amended 17 October 2023): users with 5,000 kW or more must cover 10% of last year's average contract capacity.",
    "Within five years from 1 January of the notice year, by installing renewables, buying renewable power and certificates, installing storage, or a mix; completing within three years cuts the obligation by 20%, within four years by 10%; existing renewables can be credited up to 20%.",
    "Buying: kWh per year = obligated capacity × the annex's annual sales parameter, for example 1,250 kWh/kW for solar and 3,750 kWh/kW for offshore wind.",
    "Storage: capacity = obligated capacity × 2 hours.",
    "Fee: per year = unmet obligated capacity × 2,500 kWh/kW × fee rate; the rate is NT$4/kWh under the Ministry of Economic Affairs notice of 15 March 2021 (No. 11004601110).",
    "Break-even price = 2,500 × 4 ÷ annual sales parameter. Solar needs fewer kWh than the 2,500 used for the fee, so its break-even price is higher (NT$8/kWh).",
  ],
  obLimitsTitle: "Things to keep in mind",
  obLimits: [
    "This is an estimate, not legal advice; the actual obligation is set by the Energy Administration's notice. Combined calculation for affiliated companies is not included.",
    "Education, health and social work, transport, government agencies and thermal power plants are excluded.",
    "The scope is reviewed every two years: in January 2025 the 5,000 kW threshold was kept; the next review is due at the end of 2026 and would apply from 2027.",
    "The Energy Management Act amendment promulgated on 23 September 2026 separately requires new or expanded users above a set capacity to install self-generation or storage; thresholds await implementing rules and are not included here.",
  ],
});
