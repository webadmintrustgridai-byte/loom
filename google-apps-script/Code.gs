/**
 * TRUSTGRID 5-Video Student Assessment & CMS Integration Engine (Google Apps Script v5)
 *
 * SETUP:
 * 1. Open your Google Sheet -> Extensions -> Apps Script -> paste this entire file.
 * 2. Project Settings -> Script Properties:
 *    - SPREADSHEET_ID: 1nDA8i1eymSQcFS2ewXINIHNjB-8DM7KBUmGu2AXKbQk
 *    - API_SHARED_SECRET: Strong random secret matching GOOGLE_SHEETS_WEBHOOK_SECRET in server `.env`
 *    - REVIEWER_EMAILS: Optional comma-separated extra emails (daily reports always include poojasri.trustgrid@gmail.com and bv@trustflow.in)
 *    - APPLICATION_BASE_URL: Your deployed web app origin (e.g. https://app.example.com)
 * 3. CLEAN EXISTING / REGISTERED USERS (one-click):
 *    - Select `removeRegisteredAndExistingUsers` from the toolbar dropdown and click Run
 *      to remove all registered & existing Student/Reviewer/legacy rows from `Users`
 *      while keeping `super_admin`.
 *    - Or select `removeAllUsersCompletely` to clear every user row (row 2+) in `Users`.
 *    - Or select `resetPortalForCleanTesting` to also clear test rows in Videos/Submissions/Logs.
 * 4. Run `authorizeRequiredServices()` once to create/update all 15 tabs, seed the 5 assessment topics, and authorize MailApp.
 * 5. Run `installDailyReportTrigger()` once to schedule the automated daily 6:00 PM status report email to poojasri.trustgrid@gmail.com and bv@trustflow.in.
 * 6. Run `sendDailyStatusReport()` manually anytime to send an immediate test daily report email.
 * 7. Deploy -> Manage deployments (or New deployment) -> Web app (Execute as: Me, Who has access: Anyone).
 * 8. Put the deployed `/exec` URL into server `.env` as GOOGLE_SHEETS_WEBHOOK_URL.
 *
 * SECURITY:
 * - Never stores password hashes in Google Sheets.
 * - Requires `apiSecret` in every POST JSON body (verified in constant time).
 * - Sanitizes cells against spreadsheet formula injection (=, +, -, @).
 */

const DEFAULT_DAILY_REPORT_RECIPIENTS = ["poojasri.trustgrid@gmail.com", "bv@trustflow.in"];

const SCHEMA = {
  Users: [
    "user_id",
    "full_name",
    "email",
    "phone",
    "year",
    "semester",
    "application_number",
    "organization",
    "designation",
    "role",
    "account_status",
    "created_at",
    "updated_at",
  ],
  Videos: [
    "video_id",
    "title",
    "description",
    "owner_id",
    "original_filename",
    "storage_key",
    "file_size",
    "mime_type",
    "duration",
    "category_id",
    "visibility",
    "status",
    "created_at",
    "author_name",
    "author_email",
    "author_phone",
    "application_number",
    "assignment_id",
    "assignment_title",
    "submission_method",
    "cms_url",
    "cms_entry_id",
    "cms_media_id",
    "cms_media_url",
    "cms_sync_status",
    "review_status",
    "reviewer_id",
    "review_date",
    "review_comments",
    "rejection_reason",
    "resubmission_count",
    "updated_at",
  ],
  Submissions: [
    "submission_id",
    "student_id",
    "student_name",
    "student_email",
    "student_phone",
    "year",
    "semester",
    "application_number",
    "video_id",
    "topic_id",
    "title",
    "submission_method",
    "file_name",
    "upload_timestamp",
    "duration_seconds",
    "file_size_bytes",
    "storage_path",
    "cms_url",
    "cms_entry_id",
    "cms_media_id",
    "cms_media_url",
    "cms_sync_status",
    "review_status",
    "reviewer_id",
    "review_date",
    "comments",
    "rejection_reason",
    "resubmission_count",
  ],
  AssessmentTopics: [
    "topic_id",
    "video_number",
    "topic_title",
    "focus_area",
    "topic_description",
    "guiding_questions",
    "minimum_duration",
    "maximum_duration",
    "display_order",
    "is_active",
  ],
  Reviews: [
    "review_id",
    "submission_id",
    "video_id",
    "reviewer_id",
    "reviewer_name",
    "status",
    "comments",
    "rejection_reason",
    "created_at",
    "updated_at",
  ],
  Notifications: [
    "notification_id",
    "user_id",
    "email",
    "event_type",
    "subject",
    "message",
    "submission_id",
    "cms_url",
    "status",
    "created_at",
  ],
  Categories: ["category_id", "category_name", "description", "created_at"],
  Tags: ["tag_id", "tag_name", "created_at"],
  VideoTags: ["video_id", "tag_id"],
  Channels: ["channel_id", "channel_name", "description", "owner_id", "visibility", "created_at"],
  Groups: ["group_id", "group_name", "description", "owner_id", "created_at"],
  Folders: ["folder_id", "folder_name", "parent_folder_id", "owner_id", "created_at"],
  VideoTranscripts: [
    "transcript_id",
    "video_id",
    "transcript_text",
    "language",
    "transcription_status",
    "created_at",
  ],
  ActivityLogs: [
    "log_id",
    "user_id",
    "action",
    "entity_type",
    "entity_id",
    "timestamp",
    "actor_name",
    "actor_email",
    "result",
    "ip_address",
    "details",
  ],
  DailyReports: [
    "report_id",
    "report_date",
    "generated_at",
    "triggered_by",
    "email_status",
    "total_submitted",
    "today_submitted",
    "approved",
    "rejected",
    "pending",
    "in_progress",
    "resubmission_requests",
    "completed_reviews",
    "avg_review_time_sec",
    "cms_upload_success",
    "cms_upload_failure",
    "cms_links_generated",
  ],
};

const DEFAULT_ASSESSMENT_TOPICS = [
  {
    topic_id: "assignment-1",
    video_number: 1,
    topic_title: "Personal Introduction & Core Strengths",
    focus_area: "First impression, self-awareness and foundational skills.",
    topic_description:
      "Introduce your educational background, key skills, a defining college moment, and how your strengths align with an entry-level role.",
    guiding_questions:
      "1. Background & Identity (60s) | 2. Defining Moment (60s) | 3. Why This Role (60s)",
    minimum_duration: 120,
    maximum_duration: 180,
    display_order: 1,
    is_active: true,
  },
  {
    topic_id: "assignment-2",
    video_number: 2,
    topic_title: "Technical / Academic Problem & Solution",
    focus_area: "Analytical thinking, execution and ownership.",
    topic_description:
      "Walk through a difficult academic project, technical bug, or resource crunch, your step-by-step action plan, and the final outcome and takeaway.",
    guiding_questions:
      "1. The Problem (45s) | 2. Your Action Plan (75s) | 3. Result & Takeaway (60s)",
    minimum_duration: 120,
    maximum_duration: 180,
    display_order: 2,
    is_active: true,
  },
  {
    topic_id: "assignment-3",
    video_number: 3,
    topic_title: "Personal / Team Adversity & Resilience",
    focus_area: "Emotional intelligence, adaptability and handling failure.",
    topic_description:
      "Share a setback such as a failure, tight deadline, or team conflict, how you managed stress and recovered, and what it taught you.",
    guiding_questions:
      "1. The Setback (45s) | 2. Overcoming the Hurdle (90s) | 3. Growth & Mindset (45s)",
    minimum_duration: 120,
    maximum_duration: 180,
    display_order: 3,
    is_active: true,
  },
  {
    topic_id: "assignment-4",
    video_number: 4,
    topic_title: "Long-Term Career Vision - 5, 10 & 20 Years",
    focus_area: "Ambition, realism and long-term alignment.",
    topic_description:
      "Outline your 5-year mastery goals, 10-year leadership and impact vision, and 20-year legacy and purpose.",
    guiding_questions:
      "1. 5-Year Vision Mastery (60s) | 2. 10-Year Leadership & Impact (60s) | 3. 20-Year Legacy & Purpose (60s)",
    minimum_duration: 120,
    maximum_duration: 180,
    display_order: 4,
    is_active: true,
  },
  {
    topic_id: "assignment-5",
    video_number: 5,
    topic_title: "Social Cause & Tech-Driven Impact",
    focus_area: "Empathy, innovative thinking and practical application of technology.",
    topic_description:
      "Identify a real-world societal issue, propose a practical tech solution (AI, mobile, IoT, or data analytics), and explain how to overcome implementation barriers.",
    guiding_questions:
      "1. Social Cause & Why It Matters (45s) | 2. Proposed Tech Solution (90s) | 3. Challenges & Implementation (45s)",
    minimum_duration: 120,
    maximum_duration: 180,
    display_order: 5,
    is_active: true,
  },
];

function getSpreadsheet() {
  const properties = PropertiesService.getScriptProperties();
  const spreadsheetId = properties.getProperty("SPREADSHEET_ID");
  if (spreadsheetId) return SpreadsheetApp.openById(spreadsheetId);
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) throw new Error("Set SPREADSHEET_ID in Script Properties.");
  return active;
}

function getOrCreateSheet(ss, tabName) {
  const headers = SCHEMA[tabName];
  if (!headers) throw new Error("Unsupported sheet: " + tabName);
  let sheet = ss.getSheetByName(tabName);
  if (!sheet) sheet = ss.insertSheet(tabName);

  if (sheet.getLastRow() === 0 && sheet.getLastColumn() === 0) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
    return sheet;
  }

  let existingHeaders = sheet
    .getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1))
    .getDisplayValues()[0];
  while (existingHeaders.length > 0 && !existingHeaders[existingHeaders.length - 1]) {
    existingHeaders.pop();
  }

  // Always strip obsolete password_hash column from Users if present
  if (tabName === "Users") {
    const obsoleteColumns = [];
    existingHeaders.forEach(function (header, index) {
      if (header === "password_hash") obsoleteColumns.push(index + 1);
    });
    obsoleteColumns.sort(function (a, b) {
      return b - a;
    });
    obsoleteColumns.forEach(function (column) {
      sheet.deleteColumn(column);
    });
    if (obsoleteColumns.length > 0) {
      existingHeaders = sheet
        .getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1))
        .getDisplayValues()[0];
      while (existingHeaders.length > 0 && !existingHeaders[existingHeaders.length - 1]) {
        existingHeaders.pop();
      }
    }
  }

  // Append any newly added headers safely without breaking existing data
  const missingHeaders = headers.filter(function (h) {
    return existingHeaders.indexOf(h) === -1;
  });
  if (missingHeaders.length > 0) {
    sheet
      .getRange(1, existingHeaders.length + 1, 1, missingHeaders.length)
      .setValues([missingHeaders]);
  }
  return sheet;
}

function getSheetHeaderOrder(sheet, tabName) {
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const row = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  while (row.length > 0 && !row[row.length - 1]) row.pop();
  return row.length > 0 ? row : SCHEMA[tabName];
}

function seedAssessmentTopics(ss) {
  const sheet = getOrCreateSheet(ss, "AssessmentTopics");
  DEFAULT_ASSESSMENT_TOPICS.forEach(function (topic) {
    upsertRow(sheet, "AssessmentTopics", "topic_id", topic);
  });
}

function initializeSheets() {
  const ss = getSpreadsheet();
  Object.keys(SCHEMA).forEach(function (tab) {
    getOrCreateSheet(ss, tab);
  });
  seedAssessmentTopics(ss);
  return Object.keys(SCHEMA);
}

function authorizeRequiredServices() {
  const tabs = initializeSheets();
  const quota = MailApp.getRemainingDailyQuota();
  Logger.log("Initialized tabs (" + tabs.length + "): " + tabs.join(", ") + " | Mail quota: " + quota);
  return { tabs: tabs, emailQuotaRemaining: quota };
}

/**
 * Removes ALL registered & existing non-super-admin users from the `Users` tab
 * (deletes Student, Reviewer, and legacy user rows while keeping `super_admin`).
 * Select and Run directly in Apps Script or invoke via webhook `action: "clear_non_admin_users"`.
 */
function removeRegisteredAndExistingUsers() {
  const ss = getSpreadsheet();
  const sheet = getOrCreateSheet(ss, "Users");
  const headers = getSheetHeaderOrder(sheet, "Users");
  const roleIdx = headers.indexOf("role");
  const values = sheet.getDataRange().getValues();

  let removedCount = 0;
  for (let r = values.length - 1; r >= 1; r--) {
    const roleVal = roleIdx >= 0 ? String(values[r][roleIdx] || "").trim().toLowerCase() : "";
    if (roleVal !== "super_admin") {
      if (sheet.getMaxRows() <= Math.max(sheet.getFrozenRows(), 1) + 1) {
        sheet.insertRowAfter(sheet.getMaxRows());
      }
      sheet.deleteRow(r + 1);
      removedCount++;
    }
  }

  const remainingCount = Math.max(0, sheet.getLastRow() - 1);
  Logger.log(
    "removeRegisteredAndExistingUsers: removed " +
      removedCount +
      " users; kept " +
      remainingCount +
      " super_admin rows.",
  );
  return { removedCount: removedCount, remainingCount: remainingCount };
}

/**
 * Removes EVERY data row in the `Users` tab (row 2 downward), leaving only the header row.
 */
function removeAllUsersCompletely() {
  const ss = getSpreadsheet();
  const sheet = getOrCreateSheet(ss, "Users");
  const rowCount = Math.max(0, sheet.getLastRow() - 1);
  if (rowCount > 0) {
    sheet.getRange(2, 1, rowCount, Math.max(sheet.getLastColumn(), 1)).clearContent();
  }
  Logger.log("removeAllUsersCompletely: cleared " + rowCount + " rows from Users.");
  return { removedCount: rowCount, remainingCount: 0 };
}

/**
 * Clears all registered/existing non-admin users AND test submissions/videos/reviews/logs
 * so you can verify a fresh end-to-end 5-video student flow from zero.
 */
function resetPortalForCleanTesting() {
  const ss = getSpreadsheet();
  const userResult = removeRegisteredAndExistingUsers();
  const tabsToClear = ["Videos", "Submissions", "Reviews", "Notifications", "ActivityLogs"];
  const cleared = {};

  tabsToClear.forEach(function (tabName) {
    const sheet = getOrCreateSheet(ss, tabName);
    const dataRows = Math.max(0, sheet.getLastRow() - 1);
    if (dataRows > 0) {
      sheet.getRange(2, 1, dataRows, Math.max(sheet.getLastColumn(), 1)).clearContent();
    }
    cleared[tabName] = dataRows;
  });

  Logger.log(
    "resetPortalForCleanTesting complete: " +
      JSON.stringify({ users: userResult, cleared: cleared }),
  );
  return { users: userResult, cleared: cleared };
}

function installDailyReportTrigger() {
  const existing = ScriptApp.getProjectTriggers();
  existing.forEach(function (trigger) {
    if (trigger.getHandlerFunction() === "sendDailyStatusReport") {
      ScriptApp.deleteTrigger(trigger);
    }
  });
  ScriptApp.newTrigger("sendDailyStatusReport").timeBased().everyDays(1).atHour(18).create();
  return "Daily report trigger scheduled for 6:00 PM daily.";
}

function safeCell(value) {
  if (value === undefined || value === null) return "";
  const text = String(value);
  return /^[\s]*[=+\-@]/.test(text) ? "'" + text : text;
}

function readAllRecords(sheet, tabName) {
  const headers = getSheetHeaderOrder(sheet, tabName);
  const values = sheet.getDataRange().getValues();
  const records = [];
  for (let r = 1; r < values.length; r++) {
    const rec = {};
    headers.forEach(function (header, idx) {
      const val = values[r][idx];
      rec[header] = val === undefined || val === null ? "" : String(val);
    });
    records.push(rec);
  }
  return records;
}

function upsertRow(sheet, tabName, idCol, obj) {
  const headers = getSheetHeaderOrder(sheet, tabName);
  const idIdx = headers.indexOf(idCol);
  if (idIdx < 0 || !obj[idCol]) throw new Error("Record identifier is required.");
  const values = sheet.getDataRange().getValues();
  const rowData = headers.map(function (header) {
    return safeCell(obj[header]);
  });

  for (let r = 1; r < values.length; r++) {
    if (String(values[r][idIdx]) === String(obj[idCol])) {
      sheet.getRange(r + 1, 1, 1, headers.length).setValues([rowData]);
      return;
    }
  }
  sheet.appendRow(rowData);
}

function deleteRowById(sheet, tabName, idCol, idVal) {
  const headers = getSheetHeaderOrder(sheet, tabName);
  const idIdx = headers.indexOf(idCol);
  if (idIdx < 0 || !idVal) throw new Error("Record identifier is required.");
  const values = sheet.getDataRange().getValues();
  for (let r = values.length - 1; r >= 1; r--) {
    if (String(values[r][idIdx]) === String(idVal)) sheet.deleteRow(r + 1);
  }
}

function findRowById(sheet, tabName, idCol, idVal) {
  const headers = getSheetHeaderOrder(sheet, tabName);
  const idIdx = headers.indexOf(idCol);
  if (idIdx < 0 || !idVal) return null;
  const values = sheet.getDataRange().getValues();
  for (let r = 1; r < values.length; r++) {
    if (String(values[r][idIdx]) === String(idVal)) {
      const record = {};
      headers.forEach(function (header, i) {
        record[header] = values[r][i] === undefined ? "" : String(values[r][i]);
      });
      return record;
    }
  }
  return null;
}

function escapeHtml(value) {
  return String(value || "").replace(/[&<>"']/g, function (char) {
    return {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[char];
  });
}

function getReviewerEmails() {
  const properties = PropertiesService.getScriptProperties();
  const configured = (properties.getProperty("REVIEWER_EMAILS") || "")
    .split(",")
    .map(function (email) {
      return email.trim().toLowerCase();
    })
    .filter(function (email) {
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    });
  return configured.length > 0 ? configured : DEFAULT_DAILY_REPORT_RECIPIENTS.slice();
}

function getDailyReportRecipients() {
  const properties = PropertiesService.getScriptProperties();
  const merged = DEFAULT_DAILY_REPORT_RECIPIENTS.concat(
    (properties.getProperty("REVIEWER_EMAILS") || "")
      .split(",")
      .map(function (email) {
        return email.trim().toLowerCase();
      }),
  ).filter(function (email) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
  });

  const seen = {};
  return merged.filter(function (email) {
    if (seen[email]) return false;
    seen[email] = true;
    return true;
  });
}

function saveNotification(notification) {
  const sheet = getOrCreateSheet(getSpreadsheet(), "Notifications");
  upsertRow(sheet, "Notifications", "notification_id", notification);
}

function sendNotificationEmail(
  recipient,
  eventType,
  subject,
  message,
  submissionId,
  cmsUrl,
  htmlOverride,
) {
  const notification = {
    notification_id: Utilities.getUuid(),
    user_id: "",
    email: recipient,
    event_type: eventType,
    subject: subject.replace(/[\r\n]+/g, " ").slice(0, 200),
    message: message,
    submission_id: submissionId || "",
    cms_url: cmsUrl || "",
    status: "failed",
    created_at: new Date().toISOString(),
  };
  try {
    if (MailApp.getRemainingDailyQuota() < 1) throw new Error("Email quota exhausted.");
    MailApp.sendEmail({
      to: recipient,
      subject: notification.subject,
      body: message,
      htmlBody: htmlOverride || "<p>" + escapeHtml(message).replace(/\n/g, "<br>") + "</p>",
    });
    notification.status = "sent";
  } catch (err) {
    saveNotification(notification);
    return { sent: false, error: String(err) };
  }
  saveNotification(notification);
  return { sent: true };
}

function notifyReviewers(video) {
  const recipients = getReviewerEmails();
  if (recipients.length === 0) return;

  const properties = PropertiesService.getScriptProperties();
  const dashboardUrl = properties.getProperty("APPLICATION_BASE_URL") || "";
  const timestamp = new Date().toISOString();
  const submissionId = video.video_id;
  const cmsUrl = video.cms_media_url || video.cms_url || "";
  const message = [
    "A new student assessment video submission is ready for review.",
    "Student: " + (video.author_name || "Not provided"),
    "Topic: " + (video.assignment_title || video.title || submissionId),
    "Submission Method: " + (video.submission_method || "recorded"),
    "Submission ID: " + submissionId,
    "Submitted: " + timestamp,
    "CMS Link: " + (cmsUrl || "Pending generation"),
    "Review Dashboard: " +
      (dashboardUrl
        ? dashboardUrl.replace(/\/$/, "") + "/admin/reviews/" + submissionId
        : "Open Super Admin Portal"),
  ].join("\n");
  recipients.forEach(function (recipient) {
    sendNotificationEmail(
      recipient,
      "new_submission",
      "New video submission: " + submissionId,
      message,
      submissionId,
      cmsUrl,
    );
  });
}

function notifyStudent(video) {
  const status = String(video.review_status || "").toLowerCase();
  const templates = {
    approved: ["review_approved", "Video submission approved"],
    rejected: ["review_rejected", "Video submission rejected"],
    "reupload required": ["reupload_required", "Action required: Re-upload your video"],
    "resubmission required": ["reupload_required", "Action required: Re-upload your video"],
  };
  const template = templates[status];
  if (!template || !video.author_email) return;

  const dashboardUrl =
    PropertiesService.getScriptProperties().getProperty("APPLICATION_BASE_URL") || "";
  const message = [
    "Your video submission review status has been updated.",
    "Submission ID: " + video.video_id,
    "Status: " + video.review_status,
    video.review_comments ? "Reviewer feedback: " + video.review_comments : "",
    video.rejection_reason ? "Reason: " + video.rejection_reason : "",
    "Student Portal: " +
      (dashboardUrl
        ? dashboardUrl.replace(/\/$/, "") + "/student/dashboard"
        : "Sign in to your Student Portal."),
  ]
    .filter(Boolean)
    .join("\n");
  sendNotificationEmail(
    video.author_email,
    template[0],
    template[1] + ": " + video.video_id,
    message,
    video.video_id,
    video.cms_media_url || video.cms_url || "",
  );
}

/**
 * Automated Daily Status Report generator & email dispatcher (callable manually or via time trigger).
 * Always delivers daily status reports to poojasri.trustgrid@gmail.com and bv@trustflow.in
 * (plus any additional REVIEWER_EMAILS configured in Script Properties).
 */
function sendDailyStatusReport() {
  const ss = getSpreadsheet();
  const subSheet = getOrCreateSheet(ss, "Submissions");
  const userSheet = getOrCreateSheet(ss, "Users");
  const rows = readAllRecords(subSheet, "Submissions");
  const users = readAllRecords(userSheet, "Users").filter(function (u) {
    return String(u.role || "").toLowerCase() !== "super_admin";
  });
  const todayStr = new Date().toISOString().slice(0, 10);

  let todayCount = 0;
  let approved = 0;
  let rejected = 0;
  let pending = 0;
  let inProgress = 0;
  let reupload = 0;
  let cmsLinks = 0;

  rows.forEach(function (r) {
    if (String(r.upload_timestamp || "").slice(0, 10) === todayStr) todayCount++;
    const st = String(r.review_status || "").toLowerCase();
    if (st === "approved") approved++;
    else if (st === "rejected") rejected++;
    else if (st === "in review") inProgress++;
    else if (st === "reupload required" || st === "resubmission required") reupload++;
    else pending++;
    if (r.cms_media_url || r.cms_url) cmsLinks++;
  });

  const report = {
    report_id: "rpt-" + todayStr + "-" + Utilities.getUuid().slice(0, 6),
    report_date: todayStr,
    generated_at: new Date().toISOString(),
    triggered_by: "apps_script_daily",
    email_status: "pending",
    total_submitted: rows.length,
    today_submitted: todayCount,
    approved: approved,
    rejected: rejected,
    pending: pending,
    in_progress: inProgress,
    resubmission_requests: reupload,
    completed_reviews: approved + rejected + reupload,
    avg_review_time_sec: 0,
    cms_upload_success: cmsLinks,
    cms_upload_failure: Math.max(0, rows.length - cmsLinks),
    cms_links_generated: cmsLinks,
  };

  const recipients = getDailyReportRecipients();
  const summaryBody = [
    "TRUSTGRID Daily Status Report (" + todayStr + ")",
    "Registered Students: " + users.length,
    "Total Submitted Videos: " + report.total_submitted + " (Today: " + report.today_submitted + ")",
    "Approved: " + report.approved,
    "Rejected: " + report.rejected,
    "Pending Review: " + report.pending,
    "In Review: " + report.in_progress,
    "Re-upload Requests: " + report.resubmission_requests,
    "Completed Reviews: " + report.completed_reviews,
    "CMS Videos Synced: " + report.cms_upload_success + " / Failed: " + report.cms_upload_failure,
  ].join("\n");

  const dashboardUrl =
    PropertiesService.getScriptProperties().getProperty("APPLICATION_BASE_URL") || "";
  const htmlBody = [
    "<div style='font-family:Segoe UI,Arial,sans-serif;max-width:640px;color:#0f172a'>",
    "<h2 style='margin-bottom:4px'>TRUSTGRID Daily Status Report (" + escapeHtml(todayStr) + ")</h2>",
    "<p style='color:#475569;margin-top:0'>Automated video assessment and CMS sync summary</p>",
    "<table style='width:100%;border-collapse:collapse;font-size:14px'>",
    "<tr><td style='padding:8px;border-bottom:1px solid #e2e8f0'><strong>Registered Students</strong></td><td style='padding:8px;border-bottom:1px solid #e2e8f0'>" +
      users.length +
      "</td></tr>",
    "<tr><td style='padding:8px;border-bottom:1px solid #e2e8f0'><strong>Total Submitted Videos</strong></td><td style='padding:8px;border-bottom:1px solid #e2e8f0'>" +
      report.total_submitted +
      " (Today: " +
      report.today_submitted +
      ")</td></tr>",
    "<tr><td style='padding:8px;border-bottom:1px solid #e2e8f0'><strong>Pending Review</strong></td><td style='padding:8px;border-bottom:1px solid #e2e8f0'>" +
      report.pending +
      "</td></tr>",
    "<tr><td style='padding:8px;border-bottom:1px solid #e2e8f0'><strong>In Review</strong></td><td style='padding:8px;border-bottom:1px solid #e2e8f0'>" +
      report.in_progress +
      "</td></tr>",
    "<tr><td style='padding:8px;border-bottom:1px solid #e2e8f0'><strong>Approved</strong></td><td style='padding:8px;border-bottom:1px solid #e2e8f0'>" +
      report.approved +
      "</td></tr>",
    "<tr><td style='padding:8px;border-bottom:1px solid #e2e8f0'><strong>Rejected</strong></td><td style='padding:8px;border-bottom:1px solid #e2e8f0'>" +
      report.rejected +
      "</td></tr>",
    "<tr><td style='padding:8px;border-bottom:1px solid #e2e8f0'><strong>Re-upload Requests</strong></td><td style='padding:8px;border-bottom:1px solid #e2e8f0'>" +
      report.resubmission_requests +
      "</td></tr>",
    "<tr><td style='padding:8px;border-bottom:1px solid #e2e8f0'><strong>CMS Videos Synced</strong></td><td style='padding:8px;border-bottom:1px solid #e2e8f0'>" +
      report.cms_upload_success +
      "</td></tr>",
    "</table>",
    dashboardUrl
      ? "<p style='margin-top:16px'><a href='" +
        escapeHtml(dashboardUrl.replace(/\/$/, "") + "/admin/reports") +
        "'>Open Super Admin Daily Reports</a></p>"
      : "",
    "</div>",
  ].join("");

  let sentAny = false;
  recipients.forEach(function (email) {
    const res = sendNotificationEmail(
      email,
      "daily_report",
      "TRUSTGRID Daily Status Report - " + todayStr,
      summaryBody,
      "",
      "",
      htmlBody,
    );
    if (res.sent) sentAny = true;
  });

  report.email_status = recipients.length === 0 ? "not_configured" : sentAny ? "sent" : "failed";
  const reportSheet = getOrCreateSheet(ss, "DailyReports");
  upsertRow(reportSheet, "DailyReports", "report_id", report);
  Logger.log("Daily report dispatched to " + recipients.join(", ") + " | status=" + report.email_status);
  return report;
}

function constantTimeEquals(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    difference |=
      (a.charCodeAt(i % (a.length || 1)) || 0) ^ (b.charCodeAt(i % (b.length || 1)) || 0);
  }
  return difference === 0;
}

function jsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

function doGet() {
  return jsonResponse({
    ok: true,
    service: "trustgrid-sheets-db",
    version: 5,
    dailyReportRecipients: getDailyReportRecipients(),
    tabs: Object.keys(SCHEMA),
  });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const raw = e && e.postData && e.postData.contents;
    if (!raw || raw.length > 2000000)
      return jsonResponse({ synced: false, error: "Invalid request." });
    const body = JSON.parse(raw);
    const expectedSecret = PropertiesService.getScriptProperties().getProperty("API_SHARED_SECRET");
    if (!expectedSecret || !constantTimeEquals(body.apiSecret, expectedSecret)) {
      return jsonResponse({ synced: false, error: "Unauthorized." });
    }

    const action = body.action;

    if (action === "bootstrap") {
      lock.waitLock(10000);
      const tabs = initializeSheets();
      return jsonResponse({ synced: true, tabs: tabs });
    }

    if (action === "daily_report") {
      lock.waitLock(10000);
      const report = sendDailyStatusReport();
      return jsonResponse({ synced: true, report: report });
    }

    if (action === "clear_non_admin_users") {
      lock.waitLock(10000);
      const res = removeRegisteredAndExistingUsers();
      return jsonResponse({
        synced: true,
        tab: "Users",
        removedCount: res.removedCount,
        remainingCount: res.remainingCount,
      });
    }

    if (action === "clear_all_users") {
      lock.waitLock(10000);
      const res = removeAllUsersCompletely();
      return jsonResponse({
        synced: true,
        tab: "Users",
        removedCount: res.removedCount,
        remainingCount: 0,
      });
    }

    if (body.entity === "EmailDispatch" && action === "send_email" && body.email) {
      const toList = Array.isArray(body.email.to) ? body.email.to : [body.email.to];
      let sentCount = 0;
      toList.forEach(function (recipient) {
        if (recipient) {
          const res = sendNotificationEmail(
            String(recipient),
            "relay_email",
            String(body.email.subject || "TRUSTGRID Notification"),
            String(body.email.textBody || ""),
            "",
            "",
            body.email.htmlBody ? String(body.email.htmlBody) : undefined,
          );
          if (res.sent) sentCount++;
        }
      });
      return jsonResponse({ synced: sentCount > 0, sent: sentCount > 0, sentCount: sentCount });
    }

    let tab;
    let record;
    let idColumn;

    if (body.entity === "user" && body.user) {
      const user = body.user;
      tab = "Users";
      idColumn = "user_id";
      record = {
        user_id: user.id,
        full_name: user.name,
        email: user.email,
        phone: user.phone || "",
        year: user.year || "",
        semester: user.semester || "",
        application_number: user.applicationNumber || "",
        organization: user.organization || "",
        designation: user.designation || "",
        role: user.role,
        account_status: user.accountStatus || "active",
        created_at: user.createdAt || new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
    } else if (body.entity === "video" && body.video) {
      const video = body.video;
      tab = "Videos";
      idColumn = "video_id";
      record = {
        video_id: video.id,
        title: video.title,
        description: video.description || "",
        owner_id: video.ownerId,
        author_name: video.authorName || "",
        author_email: video.authorEmail || "",
        author_phone: video.authorPhone || "",
        application_number: video.applicationNumber || "",
        original_filename: video.originalFilename || "",
        storage_key: video.storageKey || "",
        file_size: video.fileSize || 0,
        mime_type: video.mimeType || "",
        duration: video.durationSec || 0,
        category_id: video.category || "",
        visibility: video.visibility || "private",
        status: video.status || "Published",
        assignment_id: video.assignmentId || "",
        assignment_title: video.assignmentTitle || "",
        submission_method: video.submissionMethod || "recorded",
        cms_url: video.cmsUrl || "",
        cms_entry_id: video.cmsEntryId || "",
        cms_media_id: video.cmsMediaId || "",
        cms_media_url: video.cmsMediaUrl || "",
        cms_sync_status: video.cmsSyncStatus || "pending",
        review_status: video.reviewStatus || "Pending Review",
        reviewer_id: video.reviewerId || "",
        review_date: video.reviewDate || "",
        review_comments: video.reviewComments || "",
        rejection_reason: video.rejectionReason || "",
        resubmission_count: video.resubmissionCount || 0,
        created_at: video.createdAt || new Date().toISOString(),
        updated_at: video.updatedAt || new Date().toISOString(),
      };
    } else if (body.entity && SCHEMA[body.entity]) {
      tab = body.entity;
      record = body.record || {};
      idColumn = SCHEMA[tab][0];
    } else {
      return jsonResponse({ synced: false, error: "Unsupported entity." });
    }

    lock.waitLock(10000);
    const ss = getSpreadsheet();
    const sheet = getOrCreateSheet(ss, tab);

    // Read / Query support so Google Sheets functions as a true bidirectional DB
    if (action === "list" || action === "query") {
      let rows = readAllRecords(sheet, tab);
      if (body.filters && typeof body.filters === "object") {
        Object.keys(body.filters).forEach(function (k) {
          const expected = String(body.filters[k] || "").toLowerCase();
          if (expected) {
            rows = rows.filter(function (r) {
              return (
                String(r[k] || "")
                  .toLowerCase()
                  .indexOf(expected) !== -1
              );
            });
          }
        });
      }
      return jsonResponse({ synced: true, tab: tab, records: rows });
    }

    if (action === "get") {
      const idVal = body.id || (record && record[idColumn]);
      const found = findRowById(sheet, tab, idColumn, idVal);
      return jsonResponse({ synced: true, tab: tab, record: found });
    }

    if (
      action !== "delete" &&
      action !== "insert" &&
      action !== "update" &&
      action !== "register" &&
      action !== "update_profile" &&
      action !== "create" &&
      action !== "upload"
    ) {
      return jsonResponse({ synced: false, error: "Unsupported action." });
    }

    const previousVideo =
      body.entity === "video" && tab === "Videos"
        ? findRowById(sheet, "Videos", "video_id", record.video_id)
        : null;

    if (action === "delete") {
      if (record[idColumn]) {
        deleteRowById(sheet, tab, idColumn, record[idColumn]);
      }
      if (body.entity === "user" && record.email) {
        deleteRowById(sheet, "Users", "email", record.email);
      }
    } else {
      upsertRow(sheet, tab, idColumn, record);
    }

    if (body.entity === "video" && action === "delete") {
      deleteRowById(
        getOrCreateSheet(ss, "Submissions"),
        "Submissions",
        "submission_id",
        record.video_id,
      );
    }

    if (body.entity === "video" && (action === "upload" || action === "create" || action === "update")) {
      const video = body.video;
      const submission = {
        submission_id: record.video_id,
        student_id: record.owner_id,
        student_name: record.author_name,
        student_email: record.author_email,
        student_phone: video.authorPhone || "",
        year: video.year || "",
        semester: video.semester || "",
        application_number: video.applicationNumber || "",
        video_id: record.video_id,
        topic_id: video.assignmentId || "",
        title: record.title,
        submission_method: video.submissionMethod || "recorded",
        file_name: record.original_filename,
        upload_timestamp: record.created_at,
        duration_seconds: record.duration,
        file_size_bytes: record.file_size,
        storage_path: record.storage_key,
        cms_url: record.cms_url,
        cms_entry_id: video.cmsEntryId || "",
        cms_media_id: video.cmsMediaId || "",
        cms_media_url: video.cmsMediaUrl || "",
        cms_sync_status: video.cmsSyncStatus || "",
        review_status: record.review_status,
        reviewer_id: video.reviewerId || "",
        review_date: video.reviewDate || "",
        comments: video.reviewComments || "",
        rejection_reason: video.rejectionReason || "",
        resubmission_count: video.resubmissionCount || 0,
      };
      upsertRow(getOrCreateSheet(ss, "Submissions"), "Submissions", "submission_id", submission);
    }

    if (body.entity === "video" && action === "upload") notifyReviewers(record);
    if (
      body.entity === "video" &&
      action === "update" &&
      previousVideo &&
      previousVideo.review_status !== record.review_status
    ) {
      notifyStudent(record);
    }

    return jsonResponse({ synced: true, tab: tab });
  } catch (err) {
    return jsonResponse({ synced: false, error: "Request could not be processed: " + String(err) });
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}
