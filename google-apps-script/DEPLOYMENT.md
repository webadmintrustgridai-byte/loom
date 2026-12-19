# DeepMind – Video Assessment Apps Script Setup (v12)

[`Code.gs`](./Code.gs) resets legacy tabs/sheets, captures all live candidate & video data directly from DeepMind (`https://deepmind-trustgrid-ai.vercel.app`), and maintains real-time updates via webhook.

## Quick Setup (Clear Old Tabs + Capture Everything from DeepMind)

1. Open the DeepMind Google Sheet (`1nDA8i1eymSQcFS2ewXINIHNjB-8DM7KBUmGu2AXKbQk`) -> **Extensions -> Apps Script**.
2. Select all code in `Code.gs`, replace it with the full contents of [`Code.gs`](./Code.gs), and click **Save**.
3. Open **Project Settings (gear icon) -> Script Properties** and verify:

   | Property | Value |
   | --- | --- |
   | `API_SHARED_SECRET` | Exact value of `GOOGLE_SHEETS_WEBHOOK_SECRET` in DeepMind Vercel env / `.env` |
   | `CMS_WORDPRESS_USERNAME` | (Optional) Same value as DeepMind app |
   | `CMS_WORDPRESS_APP_PASSWORD` | (Optional) Same value as DeepMind app |

4. In the top toolbar dropdown, select **`clearAndSyncFromDeepMind`** and click **Run** (approve permissions when prompted).
   - Automatically deletes ALL old/stale tabs (`Sheet1`, old `Categories`, `Notifications`, `AssessmentTopics`, etc.)
   - Recreates clean formatted tabs (`Users`, `VideoLinks`, `Submissions`, `Videos`, `Reviews`, `ActivityLogs`, `Analytics`)
   - Pulls every registered student, all 5 video links & per-video statuses, assessment completion metrics, submissions, reviews, and activity logs directly from DeepMind!
5. Click **Deploy -> Manage deployments -> Edit (pencil) -> Version: New version -> Deploy** (Execute as: *Me*, Who has access: *Anyone*) so live webhooks from DeepMind write in real time.

## Other Functions

- **`captureFromDeepMindOnly`**: Pulls latest data from DeepMind without clearing tabs first.
- **`clearAllTabsAndReset`**: Deletes every tab/sheet and creates fresh empty formatted DeepMind tabs in one run.
- Inside DeepMind Web Admin (`/admin/cms`), you can also trigger **Sync All Users & 5 Videos to Sheet** or **Reset Sheet Tabs & Re-Capture All**.
