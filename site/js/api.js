// 向 Supabase 讀資料。網站只會呼叫 api_ 開頭的函式（說明見 docs/database.md 第 7 節）。
import { SUPABASE_URL, ANON_KEY } from "./config.js";

async function rpc(name, params = {}) {
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers: {
      apikey: ANON_KEY,
      Authorization: `Bearer ${ANON_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(params),
  });
  if (!resp.ok) {
    let detail = "";
    try { detail = (await resp.json()).message || ""; } catch { /* 不是 JSON 就算了 */ }
    throw new Error(`${name}: HTTP ${resp.status} ${detail}`);
  }
  return resp.json();
}

// 分類、狀態、備註的中英文，全部機組和最新一筆的數字
export const getMeta = () => rpc("api_meta");

// 各分類的發電量與容量因數。bucket: "10min" | "hour" | "day"
export const getCategorySeries = (from, to, bucket) =>
  rpc("api_category_series", { p_from: from, p_to: to, p_bucket: bucket });

// 每個機組的發電量、狀態和備註。
// 給 categoryId：這個分類的全部機組；給 unitId：只有這個機組。
// bucket："10min"（原始紀錄，最多 8 天）或 "day"（每日平均和當天最常見的狀態，最多 367 天）
export const getUnitSeries = (from, to, { categoryId = null, unitId = null, bucket = "10min" }) =>
  rpc("api_unit_series", { p_from: from, p_to: to, p_category_id: categoryId, p_unit_id: unitId, p_bucket: bucket });

// 每日彙總（發電量、容量因數、資料完整度）。給 categoryId 或 unitId，用法同上。
export const getDaily = (fromDay, toDay, { categoryId = null, unitId = null }) =>
  rpc("api_daily", { p_from: fromDay, p_to: toDay, p_category_id: categoryId, p_unit_id: unitId });

// 電價走勢頁：平均單價、售電成本、調價時間軸、應有單價（人工整理的資料，未稅）
export const getPrice = () => rpc("api_price");

// 轉供費率頁：輸配電業各項費率（未稅）
export const getWheeling = () => rpc("api_wheeling");

// 業者排名頁：售電業、發電業前 20 名（T-REC 資料，每月更新）
export const getCompanyRankings = () => rpc("api_company_rankings");

// 業者小檔案頁：一家業者的逐年數字、案場、報告（找不到是 null）
export const getCompany = (id) => rpc("api_company", { p_id: id });

// 綠電市場頁（T-REC 買方資料，每月更新，見 supabase/migrations/029_green_market.sql）
// 買家排名：每一家公司（含集團）的逐年直轉供量
export const getBuyers = () => rpc("api_buyers");
// 買家小檔案：集團名稱或公司名稱（找不到是 null）
export const getBuyer = (name) => rpc("api_buyer", { p_name: name });
// 市場總覽：全市場逐年的發放量、成交量、集中度
export const getMarket = () => rpc("api_market");
// 案場查詢：關鍵字、能源別、排序、分頁（all = true 時一次拿全部，下載 CSV 用）
export const getCases = ({ q = null, energy = null, sort = "issued", desc = true, limit = 50, offset = 0, all = false } = {}) =>
  rpc("api_cases", { p_q: q, p_energy: energy, p_sort: sort, p_desc: desc, p_limit: limit, p_offset: offset, p_all: all });
// 案場小檔案（找不到是 null）
export const getCase = (id) => rpc("api_case", { p_id: id });
// 綠電 vs 科技業用電頁：每年直轉供量依證交所產業別、科技業前 15 大買家（030）
export const getTechGreen = () => rpc("api_tech_green");
