# Google Sheets Database & Apps Script Deployment Guide

This application uses **Google Sheets + Google Apps Script** as its synchronized cloud metadata database and automated email/reporting engine.

## 1. Create or Open Your Google Spreadsheet

1. Open Google Sheets and copy the **Spreadsheet ID** from the URL:
   `https://docs.google.com/spreadsheets/d/<SPREADSHEET_ID>/edit`
2. Click **Extensions → Apps Script**.
3. Replace the default editor contents with [`Code.gs`](./Code.gs).

## 2. Configure Script Properties

In Apps Script, open **Project Settings (gear icon) → Script Properties** and add:

| Property               | Value                                                                                                                                                                                                                        |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SPREADSHEET_ID`       | Your Google Spreadsheet ID                                                                                                                                                                                                   |
| `API_SHARED_SECRET`    | A long random secret (e.g., 48+ chars) matching `GOOGLE_SHEETS_WEBHOOK_SECRET` in your server `.env`                                                                                                                         |
| `REVIEWER_EMAILS`      | Optional extra comma-separated Reviewer/Admin email addresses. Automated daily status reports always include `poojasri.trustgrid@gmail.com` and `bv@trustflow.in` (merged & deduplicated with any valid addresses set here). |
| `APPLICATION_BASE_URL` | Public HTTPS URL of your deployed web app (e.g., `https://portal.govenics.com`)                                                                                                                                              |

## 3. Clean Existing / Registered Users & Initialize Tabs

1. To remove all previously registered and existing Student/Reviewer rows from `Users` while keeping your Super Admin row (`poojasri@trustgrid.ai`), select **`removeRegisteredAndExistingUsers`** and click **Run** (or **`resetPortalForCleanTesting`** to also clear test `Videos`, `Submissions`, `Reviews`, `Notifications`, and `ActivityLogs` rows).
2. In the Apps Script editor toolbar, select **`authorizeRequiredServices`** and click **Run**.
3. Grant Spreadsheet and Mail permissions when prompted. This automatically creates/updates all **16 database tabs** (including `VideoLinks` for every student's playable/CMS/portal URLs and `AssessmentTopics` seeded with the 5 assessment topics), and backfills video links across `VideoLinks`, `Submissions`, `Videos`, and `Users`:
   `Users`, `Videos`, `Submissions`, `VideoLinks`, `AssessmentTopics`, `Reviews`, `Notifications`, `Categories`, `Tags`, `VideoTags`, `Channels`, `Groups`, `Folders`, `VideoTranscripts`, `ActivityLogs`, `DailyReports`.
4. To backfill or refresh links for already-submitted videos at any time, run **`syncExistingVideoLinks`** (or click **Bootstrap / Sync Schema Tabs** in `/admin/cms`).
5. Select **`installDailyReportTrigger`** and click **Run** to schedule the automated daily status report email at 6:00 PM every day to `poojasri.trustgrid@gmail.com` and `bv@trustflow.in` (you can also run **`sendDailyStatusReport`** once directly to test immediate email delivery).

## 4. Deploy as Web App

1. Click **Deploy → New deployment**.
2. Select type: **Web app**.
3. Set **Execute as**: `Me`.
4. Set **Who has access**: `Anyone` (protected by `API_SHARED_SECRET` verified in constant time on every POST request).
5. Copy the resulting `/exec` Web App URL.

## 5. Connect the Server Environment

In your server `.env` (never commit `.env` to Git):

```env
GOOGLE_SHEETS_SPREADSHEET_ID=<your-spreadsheet-id>
GOOGLE_SHEETS_WEBHOOK_URL=https://script.google.com/macros/s/<deployment-id>/exec
GOOGLE_SHEETS_WEBHOOK_SECRET=<same-secret-as-API_SHARED_SECRET>
```

Optionally, for direct Service Account read/write via Google Sheets v4 API as well:

```env
GOOGLE_SERVICE_ACCOUNT_EMAIL=<service-account>@<project>.iam.gserviceaccount.com
GOOGLE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
```
