// =====================================================================
// Edge Function「collect」：抓一次台電即時資料，存進 Supabase
//
// 有兩種呼叫方式：
//   A. Google Cloud 轉交（主要，每 3 分鐘）：2026-11-27 起台電擋掉國外的連線，
//      Supabase 在東京抓不到，改由 Google Cloud 台灣機房（gcp/relay/）抓好資料後送過來。
//      送來的請求要帶 x-relay-token，內容要和 Secrets 裡的 RELAY_TOKEN 一樣，
//      否則拒收（避免別人送假資料進來）。
//      2026-12 起 Google 每次送兩份（台電的開放資料檔、官網圖表檔），用 x-relay-feed 分辨：
//      開放資料檔記成 'gcp'，官網圖表檔記成 'gcp-web'。同一個時間點只會存一次。
//   B. 自己抓（pg_cron 每小時一次）：台電哪天解除封鎖，這條路就會自己恢復。來源記成 'supabase'。
//
// 每次做的事：
//   1. 抓台電 JSON（失敗會再試 2 次）；轉交的話直接用送來的資料
//   2. 交給資料庫的 ingest_snapshot() 整理並存進 readings
//      （整理規則只寫在資料庫裡，見 supabase/migrations/001_schema.sql）
//   3. 原始 JSON 壓縮後存到 Storage 的 raw/2026-11-10/1140.json.gz
//      （和以前 data/raw 的路徑一樣；已經存過就略過）
//   4. 收到新的時間點時，向 Healthchecks.io 報到（警報用，見下方說明）
//   5. 收到新的時間點時，檢查有沒有新機組；有的話寄信通知（見下方說明）
//   6. 失敗的話在 collection_runs 記一筆
//
// SUPABASE_URL 和 SUPABASE_SERVICE_ROLE_KEY 是 Supabase 自動提供的，不用自己設定。
// HEALTHCHECK_URL 要自己在 Supabase 網站設定（Edge Functions → Secrets），
// 不寫在程式碼裡，因為這個 repo 是公開的：別人拿到這個網址就能假裝報到，讓警報失效。
// RESEND_API_KEY、NOTIFY_EMAIL 也是在 Secrets 設定（新機組通知信用，見 docs/supabase-setup.md）。
// RELAY_TOKEN 也是在 Secrets 設定（Google Cloud 轉交用的暗號，見 docs/gcp-relay-setup.md）。
// =====================================================================

import { createClient } from "jsr:@supabase/supabase-js@2";

const TAIPOWER_URL =
  "https://service.taipower.com.tw/data/opendata/apply/file/d006001/001.json";
const RETRIES = 2; // 失敗後再試幾次
const SOURCE = "supabase"; // 自己抓
const RELAY_SOURCES: Record<string, string> = { // Google Cloud 轉交（x-relay-feed → 來源名稱）
  opendata: "gcp", // 台電開放資料檔
  website: "gcp-web", // 台電官網圖表檔
};

const HEALTHCHECK_URL = Deno.env.get("HEALTHCHECK_URL");
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const NOTIFY_EMAIL = Deno.env.get("NOTIFY_EMAIL");
const RELAY_TOKEN = Deno.env.get("RELAY_TOKEN");
const SITE_URL = "https://hsushengfan.github.io/taiwan-renewables/";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

// 台電的檔案開頭有一個看不見的 BOM 字元，要先去掉才能解析 JSON。
function parseTaipower(text: string): { DateTime: string; aaData: unknown[] } {
  const raw = JSON.parse(text.replace(/^\uFEFF/, ""));
  if (typeof raw?.DateTime !== "string" || !Array.isArray(raw?.aaData)) {
    throw new Error("資料格式不對：沒有 DateTime 或 aaData");
  }
  return raw;
}

// 比對暗號。逐字比完才回答，不提早結束，避免別人從回應時間猜出暗號。
function sameToken(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// 抓台電資料（自己抓的路線）
async function fetchTaipower(): Promise<{ DateTime: string; aaData: unknown[] }> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= RETRIES; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 5000 * attempt)); // 等 5 秒、10 秒再試
    try {
      const resp = await fetch(TAIPOWER_URL, {
        headers: { "User-Agent": "Mozilla/5.0" },
        signal: AbortSignal.timeout(20_000),
      });
      if (!resp.ok) throw new Error(`台電回應 HTTP ${resp.status}`);
      return parseTaipower(await resp.text());
    } catch (e) {
      lastError = e;
    }
  }
  throw new Error(`抓台電資料失敗（試了 ${RETRIES + 1} 次）：${lastError}`);
}

// "2026-11-10T11:40:00" → "2026-11-10/1140.json.gz"
function rawPath(dateTime: string): string {
  const [day, time] = dateTime.split("T");
  return `${day}/${time.slice(0, 2)}${time.slice(3, 5)}.json.gz`;
}

async function gzip(text: string): Promise<Uint8Array> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// 原始檔存到 Storage。回傳一段說明文字（成功、已存在、或失敗原因）。
// 存原始檔失敗不算整次失敗：最重要的是資料庫有存到。
async function saveRaw(raw: { DateTime: string }): Promise<string> {
  const path = rawPath(raw.DateTime);
  const body = await gzip(JSON.stringify(raw));
  const { error } = await supabase.storage.from("raw").upload(path, body, {
    contentType: "application/gzip",
    upsert: false,
  });
  if (!error) return `原始檔已存 ${path}`;
  if (/exists|duplicate/i.test(error.message)) return "原始檔之前已存過";
  return `原始檔存檔失敗：${error.message}`;
}

// 向 Healthchecks.io 報到：「又收到一筆新資料了」。
// Healthchecks.io 那邊設定成「超過 40 分鐘沒報到就寄信」，所以只要收集停了
// （不管是程式壞了、Supabase 被暫停、還是台電沒更新），都會收到通知。
// 報到失敗不算整次失敗：最重要的是資料庫有存到。
async function pingHealthcheck(message: string): Promise<string> {
  if (!HEALTHCHECK_URL) return "沒有設定 HEALTHCHECK_URL，略過報到";
  try {
    const resp = await fetch(HEALTHCHECK_URL, {
      method: "POST",
      body: message,
      signal: AbortSignal.timeout(10_000),
    });
    return resp.ok ? "已向 Healthchecks.io 報到" : `報到失敗：HTTP ${resp.status}`;
  } catch (e) {
    return `報到失敗：${e}`;
  }
}

// ---------------------------------------------------------------------
// 新機組通知
//   台電出現沒看過的機組時，資料庫會自動把它加進 units（並給一個預設分類）。
//   這裡把「還沒通知過」的新機組整理成一封信寄給使用者，
//   寄成功才標記成已通知；寄失敗的話，下一個時間點會再試。
// ---------------------------------------------------------------------
type Notice = {
  id: number; type: string; name: string; category_zh: string | null; needs_category: string | null;
  capacity_mw: number | null; output_mw: number | null; remark: string | null; first_seen_at: string;
};

// 把文字放進 HTML 之前，先把 < > & " 換掉，避免奇怪的名稱破壞信件格式
const esc = (v: unknown) =>
  String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

function noticeEmail(units: Notice[]): { subject: string; html: string } {
  const decisions = units.filter((u) => u.needs_category);
  const subject = `[台灣電力網站] 發現 ${units.length} 個新機組` + (decisions.length ? "，需要你決定分類" : "");
  const cell = (v: unknown) => `<td style="padding:4px 8px;border-bottom:1px solid #ddd">${esc(v)}</td>`;
  const rows = units.map((u) => `<tr>
    <td style="padding:4px 8px;border-bottom:1px solid #ddd"><a href="${SITE_URL}#unit-${u.id}">${esc(u.name)}</a></td>
    ${cell(u.type)}${cell(u.category_zh ?? "（還沒歸類）")}${cell(u.capacity_mw ?? "—")}${cell(u.output_mw ?? "—")}
    ${cell(u.remark || "—")}${cell(u.first_seen_at.slice(0, 16).replace("T", " "))}</tr>`).join("");
  const asks = [
    ...decisions.map((u) => `<li><b>${esc(u.name)}</b>：${esc(u.needs_category)}</li>`),
    `<li><b>英文名稱</b>：上面 ${units.length} 個機組都還沒有英文名稱，英文版網站暫時顯示中文名稱。</li>`,
  ].join("");
  const html = `<div style="font-family:sans-serif;font-size:14px;line-height:1.6">
<p>台電的資料出現了 ${units.length} 個新機組。系統已經自動把它們加進資料庫，資料也開始收集了。</p>
<table style="border-collapse:collapse"><tr>${["機組", "台電類型", "自動歸類", "裝置容量 (MW)", "目前發電量 (MW)", "備註", "第一次出現"]
  .map((h) => `<th align="left" style="padding:4px 8px;border-bottom:2px solid #999">${h}</th>`).join("")}</tr>${rows}</table>
<h3>需要你決定</h3><ul>${asks}</ul>
<p><b>怎麼處理</b>：把這封信的內容貼給 Claude，告訴它每個機組的英文名稱和分類，Claude 會給你一段 SQL 在 Supabase 執行。</p>
<p style="color:#666">「還沒歸類」的機組，在決定分類之前不會出現在網站的各能源統計裡。</p>
</div>`;
  return { subject, html };
}

async function notifyNewUnits(): Promise<string> {
  const { data, error } = await supabase.rpc("pending_unit_notices");
  if (error) return `檢查新機組失敗：${error.message}`;
  const units = (data ?? []) as Notice[];
  if (!units.length) return "沒有新機組";
  if (!RESEND_API_KEY || !NOTIFY_EMAIL) return `發現 ${units.length} 個新機組，但沒有設定 RESEND_API_KEY 或 NOTIFY_EMAIL，還沒寄信`;

  const { subject, html } = noticeEmail(units);
  try {
    const resp = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: "Taiwan Power Site <onboarding@resend.dev>", to: [NOTIFY_EMAIL], subject, html }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!resp.ok) return `寄信失敗：HTTP ${resp.status} ${(await resp.text()).slice(0, 200)}`;
  } catch (e) {
    return `寄信失敗：${e}`;
  }
  const { error: markError } = await supabase.rpc("mark_units_notified", { ids: units.map((u) => u.id) });
  if (markError) return `信寄出了，但標記已通知失敗：${markError.message}`;
  return `已寄信通知 ${units.length} 個新機組`;
}

Deno.serve(async (req) => {
  // 有帶 x-relay-token 的，是 Google Cloud 轉交來的
  const token = req.headers.get("x-relay-token");
  const relayed = token !== null;
  if (relayed && !(RELAY_TOKEN && sameToken(token, RELAY_TOKEN))) {
    // 暗號不對：直接拒收，不記錄（避免別人灌假的失敗紀錄）
    return Response.json({ ok: false, error: "暗號不對" }, { status: 401 });
  }
  // 沒寫 x-relay-feed 的（舊版轉交程式）當作開放資料檔
  const source = relayed ? (RELAY_SOURCES[req.headers.get("x-relay-feed") ?? "opendata"] ?? "gcp-unknown") : SOURCE;

  try {
    let raw: { DateTime: string; aaData: unknown[] };
    if (relayed) {
      const body = await req.text();
      // Google Cloud 那邊抓台電失敗時，會送 {"relay_error": "原因"} 過來，這裡記成失敗
      if (body.startsWith("{\"relay_error\"")) {
        throw new Error(`Google Cloud 抓台電失敗：${JSON.parse(body).relay_error}`);
      }
      raw = parseTaipower(body);
    } else {
      raw = await fetchTaipower();
    }

    const { data, error } = await supabase.rpc("ingest_snapshot", { raw, source });
    if (error) throw new Error(`寫入資料庫失敗：${error.message}`);

    const rawNote = await saveRaw(raw);
    // 只有收到「新的」時間點才報到；同一個時間點重複抓到（rows_inserted 是 0）不算
    const healthcheck = data.rows_inserted > 0
      ? await pingHealthcheck(`${data.data_time} 新增 ${data.rows_inserted} 列`)
      : "不是新的時間點，不用報到";
    // 新機組只會出現在新的時間點，所以也只在這時候檢查
    const newUnits = data.rows_inserted > 0 ? await notifyNewUnits() : "不是新的時間點，不用檢查";
    const result = { ok: true, ...data, raw: rawNote, healthcheck, newUnits };
    console.log(JSON.stringify(result));
    return Response.json(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(message);
    await supabase.rpc("log_collection_failure", { source, message });
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
});
