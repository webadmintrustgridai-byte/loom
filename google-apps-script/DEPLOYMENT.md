# DeepMind – Video Assessment Apps Script Deployment

[`Code.gs`](./Code.gs) (v11) synchronizes candidate details, all 5 video links and statuses, completed topics, live analytics, review feedback, and public WordPress 5-video candidate pages in Google Sheets.

## Setup Steps (Google Account: `webadmin.trustgrid.ai@gmail.com`)

1. Open the DeepMind Google Sheet (`1nDA8i1eymSQcFS2ewXINIHNjB-8DM7KBUmGu2AXKbQk`) -> **Extensions -> Apps Script**.
2. Paste the full contents of [`Code.gs`](./Code.gs) and **Save**.
3. Open **Project Settings -> Script Properties** and verify:

   | Property | Value |
   | --- | --- |
   | `API_SHARED_SECRET` | Exact value of `GOOGLE_SHEETS_WEBHOOK_SECRET` in DeepMind Vercel env / `.env` |
   | `CMS_WORDPRESS_USERNAME` | Same value as DeepMind app |
   | `CMS_WORDPRESS_APP_PASSWORD` | Same value as DeepMind app |
   | `SPREADSHEET_ID` | Optional override if cloning to a new spreadsheet |
   | `REVIEWER_EMAILS` | Optional comma-separated extra recipients for daily report |

4. Select **`setupDeepMind`** (or `setupLoom`) at the top and click **Run** to create/upgrade columns, start the 5-minute sync trigger, publish any private WordPress pages, and refresh `Analytics`.
5. Click **Deploy -> Manage deployments -> Edit (pencil) -> Version: New version -> Deploy** (Execute as: *Me*, Who has access: *Anyone*).
6. After deploying the new version, click **Sync All Users & 5 Videos to Sheet** inside **DeepMind Admin -> CMS & Google Sheets** (or **SuperAdmin -> DeepMind**) to backfill every existing candidate and video row immediately.

## Tabs Populated Automatically

- **Users**: Candidate name, email, phone, DOB, `assessment_taken`, `completion_status`, `completed_videos`, `completed_topics`, approved/pending/rejected counts, `video_1_link..video_5_link`, `video_1_status..video_5_status`, `wordpress_page_url`, and `portal_student_page_url`.
- **VideoLinks**: Every video with clickable WordPress media link, DeepMind player link, review status, duration, and IP address.
- **Submissions**, **Videos**, **Reviews**, **ActivityLogs**, **Analytics**: Real-time submission lifecycle, review feedback, audit trail, and summary counts.
