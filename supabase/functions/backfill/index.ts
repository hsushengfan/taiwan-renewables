// =====================================================================
// Edge Function「backfill」：從 kiang/taipower_data 自動補台電漏更新的時間點
//
// 為什麼需要：台電的開放資料檔（collect 抓的那個）偶爾會漏更新一次，例如 12/7 00:30、12:20，
// 整個 10 分鐘都沒出現。kiang/taipower_data 是公開的存檔，用台灣自架的主機抓台電「官網圖表檔」，
// 常常有這些時間點（官網檔擋雲端機房，我們自己抓不到，見 docs/gcp-relay-setup.md）。
// kiang 的存檔只保留 90 天，所以每天自動補，不要拖。
//
// 會被 pg_cron 每天台灣時間 04:37 呼叫一次（排程見 supabase/migrations/025_backfill_schedule.sql）。每次做的事：
//   1. 找出「最近 3 天、到 1 小時前為止」readings 裡缺的 10 分鐘時間點
//      （3 天：kiang 偶爾晚一點才上傳，沒補到的隔天再試；1 小時前：最新的可能還在路上）
//   2. 到 kiang 的存檔看那天有哪些時間點（list.json），有的就下載
//   3. 轉成台電開放資料檔的格式，交給 ingest_snapshot() 存進資料庫（來源記成 'kiang'），原始檔存到 Storage
//   4. 重算那幾天的每日彙總
//   5. 有補到資料就寄信通知（沒補到就不寄）
//
// 需要的設定：和 collect 共用 RESEND_API_KEY、NOTIFY_EMAIL（Edge Functions → Secrets），不用另外設定。
// 手動執行時可以指定天數，例如補最近 30 天：{"days": 30}（最多 85 天，kiang 只留 90 天）。
// =====================================================================

import { createClient } from "jsr:@supabase/supabase-js@2";

const KIANG = "https://raw.githubusercontent.com/kiang/taipower_data/master/docs/genary";
const SOURCE = "kiang";
const DEFAULT_DAYS = 3;
const MAX_FILES = 60; // 一次最多補 60 個時間點（避免執行太久被中斷），剩下的隔天繼續
const SITE_URL = "https://hsushengfan.github.io/taiwan-renewables/";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const NOTIFY_EMAIL = Deno.env.get("NOTIFY_EMAIL");

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

// 官網檔的機組類型寫法 → 開放資料檔的寫法（和 gcp/relay/main.py 的 WEBSITE_TYPES 一樣）。
// 對不起來的話，資料庫會以為是新機組，所以遇到沒看過的類型就不補那個時間點，寫在通知信裡。
const WEBSITE_TYPES: Record<string, string> = {
  "燃氣(LNG)": "燃氣",
  "民營電廠-燃氣(IPP-LNG)": "民營電廠-燃氣",
  "燃煤(Coal)": "燃煤",
  "民營電廠-燃煤(IPP-Coal)": "民營電廠-燃煤",
  "燃料油(Fuel Oil)": "燃料油",
  "汽電共生(Co-Gen)": "汽電共生",
  "水力(Hydro)": "水力",
  "風力(Wind)": "風力",
  "太陽能(Solar)": "太陽能",
  "其它再生能源(Other Renewable Energy)": "其它再生能源",
  "儲能(Energy Storage System)": "儲能",
  "儲能負載(Energy Storage System Load)": "儲能負載(Energy Storage System Load)", // 開放資料檔就是這樣寫
};

const TEN_MIN = 10 * 60 * 1000;
const TW = 8 * 60 * 60 * 1000; // 台灣時間 = UTC + 8 小時

// 時間 → 台灣時間的各個部分。例：{ day: "2026-12-07", ymd: "20261207", hhmmss: "122000", hhmm: "1220", label: "2026-12-07 12:20" }
function tw(ms: number) {
  const s = new Date(ms + TW).toISOString(); // 加 8 小時後用 UTC 的寫法，就是台灣時間
  const day = s.slice(0, 10), hm = s.slice(11, 16);
  return { day, ymd: day.replaceAll("-", ""), hhmmss: hm.replace(":", "") + "00", hhmm: hm.replace(":", ""), label: `${day} ${hm}` };
}

// 官網檔把 & 寫成 &amp; 之類，換回原來的字
const unescapeHtml = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" }[e as string]!));
const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

async function getJson(url: string): Promise<unknown | null> {
  const resp = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (resp.status === 404) return null; // kiang 沒有這個檔
  if (!resp.ok) throw new Error(`下載 kiang 存檔失敗：HTTP ${resp.status}（${url}）`);
  return JSON.parse((await resp.text()).replace(/^﻿/, ""));
}

// kiang 的檔案（官網圖表檔格式）→ 台電開放資料檔格式
// 官網檔長這樣：{"": "2026-12-07 12:20", "aaData": [[類型(含 HTML), 子類, 名稱, 容量, 發電量, 比例, 備註, ""], ...]}
function convert(k: Record<string, unknown>, expectLabel: string) {
  const when = k[""];
  if (when !== expectLabel) throw new Error(`檔案裡的時間是 ${when}，不是 ${expectLabel}`);
  if (!Array.isArray(k.aaData)) throw new Error("沒有 aaData");
  const aaData = (k.aaData as string[][]).map((r) => {
    const kind = r[0].replace(/<[^>]+>/g, "").trim();
    if (!(kind in WEBSITE_TYPES)) throw new Error(`沒看過的機組類型「${kind}」，請更新 WEBSITE_TYPES`);
    return {
      "機組類型": WEBSITE_TYPES[kind],
      "機組名稱": unescapeHtml(r[2]),
      "裝置容量(MW)": r[3],
      "淨發電量(MW)": r[4],
      "淨發電量/裝置容量比(%)": r[5],
      "備註": r[6],
    };
  });
  return { DateTime: expectLabel.replace(" ", "T") + ":00", aaData };
}

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function sendEmail(subject: string, html: string): Promise<string> {
  if (!RESEND_API_KEY || !NOTIFY_EMAIL) return "沒有設定 RESEND_API_KEY 或 NOTIFY_EMAIL，沒有寄信";
  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: "Taiwan Power Site <onboarding@resend.dev>", to: [NOTIFY_EMAIL], subject, html }),
      signal: AbortSignal.timeout(15_000),
    });
    return resp.ok ? "已寄信" : `寄信失敗：HTTP ${resp.status}`;
  } catch (e) {
    return `寄信失敗：${e}`;
  }
}

async function run(days: number) {
  // 1. 找缺的時間點：用機組 1 的紀錄當代表（每個時間點每個機組都有一筆，看一個機組就夠，查起來最快）
  const end = Math.floor((Date.now() - 60 * 60 * 1000) / TEN_MIN) * TEN_MIN;
  const start = Math.floor((Date.now() - days * 24 * 60 * 60 * 1000) / TEN_MIN) * TEN_MIN;
  // Supabase 一次最多回 1000 筆，所以分批讀（1 天 144 筆，3 天一批就夠；手動指定很多天時才會分批）
  const haveSet = new Set<number>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("readings").select("observed_at")
      .eq("unit_id", 1).gte("observed_at", new Date(start).toISOString()).lte("observed_at", new Date(end).toISOString())
      .order("observed_at").range(from, from + 999);
    if (error) throw new Error(`讀取 readings 失敗：${error.message}`);
    for (const r of data ?? []) haveSet.add(new Date(r.observed_at).getTime());
    if (!data || data.length < 1000) break;
  }
  // 資料庫最早的資料之前不用補（例如手動指定很多天的時候）
  const first = Math.min(...haveSet);
  const missing: number[] = [];
  for (let t = Math.max(start, first); t <= end; t += TEN_MIN) if (!haveSet.has(t)) missing.push(t);

  // 2～3. 到 kiang 找、轉換、存進資料庫
  const filled: string[] = [], notInKiang: string[] = [], problems: string[] = [];
  const lists = new Map<string, Set<string> | null>();
  for (const t of missing) {
    const p = tw(t);
    if (filled.length >= MAX_FILES) { problems.push(`${p.label}：這次已補 ${MAX_FILES} 個，留到下次`); continue; }
    try {
      if (!lists.has(p.ymd)) {
        const list = await getJson(`${KIANG}/${p.ymd.slice(0, 4)}/${p.ymd}/list.json`);
        lists.set(p.ymd, Array.isArray(list) ? new Set(list.map(String)) : null);
      }
      if (!lists.get(p.ymd)?.has(p.hhmmss)) { notInKiang.push(p.label); continue; }
      const k = await getJson(`${KIANG}/${p.ymd.slice(0, 4)}/${p.ymd}/${p.hhmmss}.json`);
      if (!k) { notInKiang.push(p.label); continue; }
      const raw = convert(k as Record<string, unknown>, p.label);
      const { data, error } = await supabase.rpc("ingest_snapshot", { raw, source: SOURCE });
      if (error) throw new Error(`寫入資料庫失敗：${error.message}`);
      // 原始檔存到 Storage（和 collect 一樣的位置）；存不了不算失敗
      await supabase.storage.from("raw").upload(`${p.day}/${p.hhmm}.json.gz`, await gzip(JSON.stringify(raw)),
        { contentType: "application/gzip", upsert: false });
      if (data.rows_inserted > 0) filled.push(p.label);
    } catch (e) {
      problems.push(`${p.label}：${e instanceof Error ? e.message : e}`);
    }
  }

  // 4. 重算補到資料的那幾天的每日彙總（每小時的排程只會重算今天和昨天）
  for (const day of new Set(filled.map((l) => l.slice(0, 10)))) {
    const { error } = await supabase.rpc("refresh_daily_stats", { p_day: day });
    if (error) problems.push(`重算 ${day} 每日彙總失敗：${error.message}`);
  }

  // 5. 有補到資料（或出了問題）才寄信
  let mail = "沒有補到資料，不用寄信";
  if (filled.length || problems.length) {
    const li = (xs: string[]) => xs.length ? `<ul>${xs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "<p>（無）</p>";
    mail = await sendEmail(
      `[台灣電力網站] 自動補了 ${filled.length} 個時間點的資料` + (problems.length ? "（有問題要看）" : ""),
      `<div style="font-family:sans-serif;font-size:14px;line-height:1.6">
<p>台電開放資料檔漏更新的時間點，已經從 kiang/taipower_data 的公開存檔補進資料庫（收集紀錄的來源是 <code>kiang</code>）。</p>
<h3>補上的時間點（台灣時間）</h3>${li(filled)}
<h3>kiang 也沒有的時間點</h3>${li(notInKiang)}<p style="color:#666">通常是台電那時候兩個檔案都沒更新，沒辦法補。</p>
${problems.length ? `<h3>有問題</h3>${li(problems)}<p>把這封信貼給 Claude 處理。</p>` : ""}
<p><a href="${SITE_URL}">打開網站</a></p></div>`);
  }
  const result = { checked_from: tw(start).label, checked_to: tw(end).label, missing: missing.length, filled, notInKiang, problems, mail };
  console.log(JSON.stringify(result));
  return result;
}

Deno.serve(async (req) => {
  // 只接受 POST（排程和後台的 Test 按鈕都是 POST）
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  let days = DEFAULT_DAYS;
  try {
    const body = await req.json();
    if (Number.isInteger(body?.days)) days = Math.min(Math.max(body.days, 1), 85);
  } catch { /* 沒有 body 就用預設的 3 天 */ }
  try {
    return Response.json({ ok: true, ...(await run(days)) });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(message);
    const mail = await sendEmail("[台灣電力網站] 自動補資料失敗", `<p>${esc(message)}</p><p>把這封信貼給 Claude 處理。</p>`);
    return Response.json({ ok: false, error: message, mail }, { status: 500 });
  }
});
