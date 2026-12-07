# Google Cloud 轉交台電資料（設定手冊）

## 為什麼要這樣做

- 2026-11-27 17:29 起，台電的即時資料（`service.taipower.com.tw`）**擋掉國外的連線**。
  Supabase（東京）、GitHub（美國）都抓不到，台灣的瀏覽器可以。
- 2026-12-03 用 Google Cloud 台灣機房（`asia-east1`，彰化）測試：IP 在台灣，6 秒抓到 213 個機組。
- 所以改成：**Google Cloud 每 3 分鐘抓台電 → 轉交給 Supabase 的 `collect`**。
- 2026-12-07 起每次抓**兩個**台電檔案，內容一樣，但台電分開更新，偶爾其中一個會漏一次：
  - 開放資料檔 `service.taipower.com.tw/.../001.json`：來源記成 `gcp`
  - 官網「今日電力資訊」圖表檔 `www.taipower.com.tw/.../genary.json`：來源記成 `gcp-web`。
    格式不同，轉交程式會先轉成開放資料檔的格式。
    **目前關閉**（`gcp/relay/main.py` 的 `FETCH_WEBSITE = False`）：2026-12-07 實測，從國外（Supabase）和
    Google Cloud 台灣機房抓都是 403，換完整瀏覽器標頭也一樣，應該是擋雲端機房的 IP。
    開放資料檔漏更新的時間點，由 Supabase 的 `backfill` 每天自動從 kiang/taipower_data（台灣自架主機抓官網檔的公開存檔，只保留 90 天）補上（見 `docs/supabase-setup.md`）。
  - 同一個時間點只會存一次（先到的那份）。
  存資料庫、Healthchecks 報到、新機組通知信都還是 `collect` 在做，沒有改。

```
Cloud Scheduler（每 3 分鐘）
   ↓ 叫
taipower-relay（Google Cloud，台灣）── 抓 ──▶ 台電
   ↓ 送資料＋暗號（x-relay-token）
collect（Supabase Edge Function）── 存進資料庫、報到、寄新機組通知
```

- **暗號（RELAY_TOKEN）**：一串隨機密碼，同時存在 Google 的 Secret Manager 和 Supabase 的 Secrets。
  `collect` 只收暗號正確的資料，別人沒辦法送假資料進來。暗號**不能**寫在程式碼、repo 或聊天裡。
- Supabase 自己抓的排程（`collect-taipower`）改成**每小時**一次（`023_collect_hourly.sql`）：
  現在會失敗，但台電哪天解除封鎖，它會自己恢復。

## 相關檔案

| 檔案 | 用途 |
|---|---|
| `gcp/relay/main.py`、`gcp/relay/requirements.txt` | Google Cloud 上的轉交程式 |
| `supabase/functions/collect/index.ts` | 收轉交資料（檢查暗號）；沒帶暗號時照舊自己抓 |
| `supabase/migrations/023_collect_hourly.sql` | Supabase 自己抓的排程改成每小時 |

Google Cloud 專案：`tw-renewables-collector`，地區 `asia-east1`。

## 費用

- 每月約 1.4 萬次執行，都在 Google 的免費額度內（Cloud Run functions 每月 200 萬次、Cloud Scheduler 每個帳號 3 個排程免費）。
- Secret Manager 讀取次數可能稍微超過免費額度，最多每月約 NT$1。
- **試用期（90 天，約 2027-03 初）結束前要把帳號升級成付費帳號**，否則會停止。升級本身不收費。
- 預算警示 NT$100／月已設定。

---

## 設定步驟

順序很重要：先做 1～3（你自己做），再做 4（可以交給 Claude），最後做 5～6。

### 步驟 1：合併 PR

在 GitHub 合併這次的 PR，Google Cloud 才能從 repo 下載最新的程式。

### 步驟 2：產生暗號（你自己做，不要交給 Claude）

暗號只會在你的畫面上出現一次，Claude 不需要看到它。

1. 打開 https://console.cloud.google.com/ ，確認上方選的專案是 `tw-renewables-collector`，按右上角 **Cloud Shell** 圖示（`>_`）。
2. 貼上這段，按 Enter：

```bash
gcloud config set project tw-renewables-collector
gcloud services enable secretmanager.googleapis.com
openssl rand -hex 32 | tr -d '\n' > ~/relay-token.txt
gcloud secrets create relay-token --data-file="$HOME/relay-token.txt"
echo; echo "===== 暗號（複製下面這一行）====="; cat ~/relay-token.txt; echo; rm ~/relay-token.txt
```

3. 複製「暗號」下面那一行（64 個英文數字）。

> 如果出現 `already exists`：表示以前建過。要換新暗號的話，把第 4 行的 `create` 改成 `versions add`。

### 步驟 3：在 Supabase 設定暗號、更新 collect（你自己做）

1. Supabase → 左邊 **Edge Functions** → **Secrets** → 新增：名稱 `RELAY_TOKEN`，值貼上步驟 2 的暗號 → Save。
2. **Edge Functions** → 點 `collect` → **Code**：把內容全部刪掉，換成
   https://raw.githubusercontent.com/hsushengfan/taiwan-renewables/main/supabase/functions/collect/index.ts 的全部內容 → **Deploy**。

到這裡為止，什麼都不會壞：沒帶暗號的呼叫（Supabase 自己的排程）照舊運作。

### 步驟 4：部署 Google Cloud 轉交程式（可以交給 Claude）

**方法 A：交給 Claude。** 在 Cloud Shell 裝 Claude Code，讓它執行：

```bash
npm install -g @anthropic-ai/claude-code
```

```bash
claude
```

第一次會要你登入 Claude 帳號，照畫面指示做。進去之後，把下面「給 Claude 的指示」整段貼上。

**方法 B：自己貼。** 把「給 Claude 的指示」裡的指令區塊依序貼到 Cloud Shell。

#### 給 Claude 的指示（整段複製）

````text
請用繁體中文回覆我。我是程式新手。
你在 Google Cloud Shell 裡，請幫我部署「台電資料轉交程式」。背景說明在
https://github.com/hsushengfan/taiwan-renewables/blob/main/docs/gcp-relay-setup.md 。

規則：
- 只用 Google Cloud 專案 tw-renewables-collector、地區 asia-east1。
- 暗號已經存在 Secret Manager 的 relay-token。絕對不要讀出、印出或顯示它的內容
  （不要執行 gcloud secrets versions access）。
- 不要改 Supabase 的任何東西，也不要改 repo 的程式碼或推送任何東西到 GitHub。
- 遇到需要付費、升級帳號或開啟計費的提示，先停下來問我。
- 每一步執行完，用一兩句話告訴我結果。出錯的話，先解釋原因和你打算怎麼修，再修。

步驟：

1. 準備：
   PROJECT=tw-renewables-collector
   REGION=asia-east1
   gcloud config set project $PROJECT
   gcloud services enable cloudfunctions.googleapis.com run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com cloudscheduler.googleapis.com secretmanager.googleapis.com
   先確認 relay-token 存在：gcloud secrets describe relay-token（只看有沒有，不讀內容）。不存在就停下來告訴我。

2. 下載程式：
   git clone https://github.com/hsushengfan/taiwan-renewables.git ~/taiwan-renewables 2>/dev/null || git -C ~/taiwan-renewables pull
   確認 ~/taiwan-renewables/gcp/relay/main.py 存在。

3. 建立兩個服務帳號（已經存在就跳過）：
   gcloud iam service-accounts create taipower-relay --display-name="Runs taipower-relay"
   gcloud iam service-accounts create relay-scheduler --display-name="Calls taipower-relay every 3 minutes"
   讓 taipower-relay 可以讀暗號：
   gcloud secrets add-iam-policy-binding relay-token --member="serviceAccount:taipower-relay@$PROJECT.iam.gserviceaccount.com" --role="roles/secretmanager.secretAccessor"

4. 部署函式（anon key 是公開金鑰，從網站設定檔讀）：
   ANON=$(grep -o 'eyJ[^"]*' ~/taiwan-renewables/site/js/config.js)
   gcloud functions deploy taipower-relay --gen2 --region=$REGION --runtime=python312 \
     --source=$HOME/taiwan-renewables/gcp/relay --entry-point=relay --trigger-http --no-allow-unauthenticated \
     --timeout=120s --memory=256Mi --max-instances=1 \
     --service-account="taipower-relay@$PROJECT.iam.gserviceaccount.com" \
     --set-secrets="RELAY_TOKEN=relay-token:latest" \
     --set-env-vars="COLLECT_URL=https://xncisuhbbchycwvpedxd.supabase.co/functions/v1/collect,ANON_KEY=$ANON"
   gcloud functions add-invoker-policy-binding taipower-relay --region=$REGION --member="serviceAccount:relay-scheduler@$PROJECT.iam.gserviceaccount.com"
   URL=$(gcloud functions describe taipower-relay --gen2 --region=$REGION --format='value(serviceConfig.uri)')

5. 手動測一次：
   curl -s -X POST -H "Authorization: Bearer $(gcloud auth print-identity-token)" "$URL"
   成功的話會看到 "ok":true、data_time、rows_inserted。
   - 看到 "暗號不對"：請我檢查 Supabase Secrets 的 RELAY_TOKEN 是不是和步驟 2 的一樣，然後停下來。
   - 看到 "Google Cloud 抓台電失敗"：告訴我錯誤內容，然後停下來。
   - 其他錯誤：解釋給我聽。

6. 測試成功後，建立每 3 分鐘的排程（已經存在就改用 update）：
   gcloud scheduler jobs create http taipower-relay-every-3min --location=$REGION \
     --schedule="*/3 * * * *" --time-zone="Asia/Taipei" --uri="$URL" --http-method=POST \
     --oidc-service-account-email="relay-scheduler@$PROJECT.iam.gserviceaccount.com" --oidc-token-audience="$URL" \
     --attempt-deadline=180s
   gcloud scheduler jobs run taipower-relay-every-3min --location=$REGION
   等 1 分鐘後看紀錄：
   gcloud functions logs read taipower-relay --gen2 --region=$REGION --limit=10
   應該看到 supabase_status 200。

7. 最後用表格總結：建立了哪些東西、測試結果、每月預估費用（應該在免費額度內）。
   提醒我回到 Supabase 執行 023_collect_hourly.sql。
````

### 步驟 5：確認資料進來了

在 Supabase SQL Editor 執行：

```sql
select run_at, source, ok, data_time, rows_inserted, message
from collection_runs order by id desc limit 10;
```

應該看到 `source` 是 `gcp`、`ok` 是 true 的紀錄，大約每 3 分鐘一筆。Healthchecks.io 也會在 10～20 分鐘內變回綠色。

### 步驟 6：Supabase 自己抓的排程改成每小時

確認步驟 5 正常之後，在 SQL Editor 執行
https://raw.githubusercontent.com/hsushengfan/taiwan-renewables/main/supabase/migrations/023_collect_hourly.sql 。
最後一行的結果應該顯示 `5 * * * *`。

---

## 日常維護

- **暫停**：Google Cloud → Cloud Scheduler → `taipower-relay-every-3min` → 暫停（Pause）。
- **看紀錄**：Cloud Shell 執行 `gcloud functions logs read taipower-relay --gen2 --region=asia-east1 --limit=20`。
- **改了 `gcp/relay/main.py`**：在 Cloud Shell 執行下面這段（和步驟 4 的部署指令一樣）：

```bash
PROJECT=tw-renewables-collector
REGION=asia-east1
git -C ~/taiwan-renewables pull
ANON=$(grep -o 'eyJ[^"]*' ~/taiwan-renewables/site/js/config.js)
gcloud functions deploy taipower-relay --gen2 --region=$REGION --runtime=python312 \
  --source=$HOME/taiwan-renewables/gcp/relay --entry-point=relay --trigger-http --no-allow-unauthenticated \
  --timeout=120s --memory=256Mi --max-instances=1 \
  --service-account="taipower-relay@$PROJECT.iam.gserviceaccount.com" \
  --set-secrets="RELAY_TOKEN=relay-token:latest" \
  --set-env-vars="COLLECT_URL=https://xncisuhbbchycwvpedxd.supabase.co/functions/v1/collect,ANON_KEY=$ANON"
```

- **官網檔出現沒看過的機組類型**：`collection_runs` 會出現 `gcp-web` 失敗、訊息寫「沒看過的機組類型」。
  在 `gcp/relay/main.py` 的 `WEBSITE_TYPES` 加上對照，再重新部署。開放資料檔不受影響。
- **換暗號**：步驟 2（`create` 改 `versions add`）→ 步驟 3 第 1 點 → 重新部署函式（它只在啟動時讀暗號）。
- **台電解除封鎖**（`collection_runs` 又出現 `source = 'supabase'` 且 `ok = true`）：
  可以把 Supabase 排程改回每 3 分鐘（023 的說明），再暫停 Cloud Scheduler，就不用付 Google 的費用。
- **資料缺口**：2026-11-27 17:29 到轉交開始之間沒有資料，台電不提供歷史資料，補不回來。
