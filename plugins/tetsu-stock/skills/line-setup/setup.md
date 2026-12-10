# LINE 設定與試跑

## LINE 身分與資料

1. 到 [LINE Official Account Manager](https://manager.line.biz/) 建立自己的 LINE 官方帳號。在「設定 → Messaging API」啟用，由學員選自己的 Provider。
2. 到 [LINE Developers Console](https://developers.line.biz/console/) 選同一個 Messaging API channel。在 **Messaging API** 頁籤取得 Channel access token。在 **Basic settings** 下方找 **Your user ID**。如果沒有顯示，先依 [官方指引](https://developers.line.biz/en/docs/messaging-api/getting-user-ids/) 把 Business ID 連到個人 LINE。
3. 用 **Messaging API** 頁籤的 QR Code，從手機把自己的官方帳號加好友。

## 安裝觸發器

1. 確認學員的 GitHub 帳號與私人 repo。建 repo 和 push 前說明即將變更的擁有者和 repo。預設建議名稱 tetsu-line-daily。
2. 在該 repo 的 **Settings → Secrets and variables → Actions → New repository secret** 建立兩項。
   - LINE_CHANNEL_ACCESS_TOKEN 是 Messaging API 的 Channel access token。
   - LINE_RECIPIENT_ID 是 Basic settings 的 Your user ID，以 U 開頭。
3. 把同目錄的 learner-line-report.yml 存成學生私有 repo 內的 .github/workflows/daily.yml，提交到預設分支。先檢查 Actions 已允許執行該共用工作流程。觸發器使用課程公開 repo 的 main，信任該發布來源的更新；若學員要自行審閱每次更新，可用經審閱的 commit SHA 鎖定工作流程。學員的 Secrets 只在其執行工作中使用。
4. 打開 repo 的 Actions，選台股 LINE 盤後日報（個人），按 Run workflow，先選 preview。它不傳訊息，會在工作紀錄顯示預覽。
5. 學員同意送測試後改選 test。自己用手機確認收到「這是 LINE 設定的測試訊息」。如果 API 受理但沒有收到，重新核對官方帳號好友關係及同一 Provider 的 Your user ID。失敗時先看 Actions，避免直接重建帳號或發行金鑰。

## 盤後時段

第一次檢查是工作日台北 18:23，後續 19:23、20:23 補跑。程式要求當日加權正式收盤日期、櫃買指數、可用 VIX 與當日 USD/TWD，資料不齊就等待下一次。休市沒有當日正式收盤就跳過。同一交易日接受過的 LINE 推播會去重。推播 API 有用量上限，依自己的 LINE 方案查看用量。

- [建立 Messaging API 官方帳號](https://developers.line.biz/en/docs/messaging-api/getting-started/)
- [LINE 推播與重試金鑰](https://developers.line.biz/en/docs/messaging-api/retrying-api-request/)
- [GitHub Actions 排程](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule)
