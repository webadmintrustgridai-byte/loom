/**
 * TRUSTGRID Google Sheets Database & Automation Engine (Google Apps Script)
 *
 * SETUP:
 * 1. Open your Google Sheet -> Extensions -> Apps Script -> paste this entire file.
 * 2. Project Settings -> Script Properties:
 *    - SPREADSHEET_ID: Your Google Spreadsheet ID (from its URL)
 *    - API_SHARED_SECRET: Strong random secret matching GOOGLE_SHEETS_WEBHOOK_SECRET
 *    - REVIEWER_EMAILS: Comma-separated reviewer & super admin emails
 *    - APPLICATION_BASE_URL: Your deployed app origin (e.g. https://app.example.com)
 * 3. Run `authorizeRequiredServices()` once to create all tabs and authorize MailApp.
 * 4. Optional: Run `installDailyReportTrigger()` once to automate daily 6:00 PM email summaries.
 * 5. Deploy -> New deployment -> Web app (Execute as: Me, Who has access: Anyone).
 * 6. Put the deployed `/exec` URL into server `.env` as GOOGLE_SHEETS_WEBHOOK_URL.
 *
 * SECURITY:
 * - Never stores password hashes in Google Sheets.
 * - Requires `apiSecret` in every POST JSON body (verified in constant time).
 * - Sanitizes cells against spreadsheet formula injection (=, +, -, @).
 */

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
    "assignment_id",
    "assignment_title",
    "cms_url",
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
    "file_name",
    "upload_timestamp",
    "duration_seconds",
    "file_size_bytes",
    "storage_path",
    "cms_url",
    "cms_entry_id",
    "review_status",
    "reviewer_id",
    "review_date",
    "comments",
    "rejection_reason",
    "resubmission_count",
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

function initializeSheets() {
  const ss = getSpreadsheet();
  Object.keys(SCHEMA).forEach(function (tab) {
    getOrCreateSheet(ss, tab);
  });
  return Object.keys(SCHEMA);
}

function authorizeRequiredServices() {
  const tabs = initializeSheets();
  const quota = MailApp.getRemainingDailyQuota();
  Logger.log("Initialized tabs: " + tabs.join(", ") + " | Mail quota: " + quota);
  return { tabs: tabs, emailQuotaRemaining: quota };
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
  return (properties.getProperty("REVIEWER_EMAILS") || "")
    .split(",")
    .map(function (email) {
      return email.trim().toLowerCase();
    })
    .filter(function (email) {
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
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
  const cmsUrl = video.cms_url || "";
  const message = [
    "A new student video submission is ready for review.",
    "Student: " + (video.author_name || "Not provided"),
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
        ? dashboardUrl.replace(/\/$/, "") + "/student/submissions"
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
    video.cms_url || "",
  );
}

/**
 * Automated Daily Status Report generator & email dispatcher (callable manually or via time trigger).
 */
function sendDailyStatusReport() {
  const ss = getSpreadsheet();
  const subSheet = getOrCreateSheet(ss, "Submissions");
  const rows = readAllRecords(subSheet, "Submissions");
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
    if (r.cms_url) cmsLinks++;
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

  const recipients = getReviewerEmails();
  const summaryBody = [
    "TRUSTGRID Daily Status Report (" + todayStr + ")",
    "Total Submitted: " + report.total_submitted + " (Today: " + report.today_submitted + ")",
    "Approved: " + report.approved,
    "Rejected: " + report.rejected,
    "Pending Review: " + report.pending,
    "In Review: " + report.in_progress,
    "Re-upload Requests: " + report.resubmission_requests,
    "CMS Links Generated: " + report.cms_links_generated,
  ].join("\n");

  let sentAny = false;
  recipients.forEach(function (email) {
    const res = sendNotificationEmail(
      email,
      "daily_report",
      "TRUSTGRID Daily Status Report — " + todayStr,
      summaryBody,
      "",
      "",
    );
    if (res.sent) sentAny = true;
  });

  report.email_status = recipients.length === 0 ? "not_configured" : sentAny ? "sent" : "failed";
  const reportSheet = getOrCreateSheet(ss, "DailyReports");
  upsertRow(reportSheet, "DailyReports", "report_id", report);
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
    version: 3,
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
        cms_url: video.cmsUrl || "",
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
      deleteRowById(sheet, tab, idColumn, record[idColumn]);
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

    if (body.entity === "video" && (action === "upload" || action === "create")) {
      const video = body.video;
      const submission = {
        submission_id: record.video_id,
        student_id: record.owner_id,
        student_name: record.author_name,
        student_email: record.author_email,
        student_phone: video.authorPhone || "",
        application_number: video.applicationNumber || "",
        video_id: record.video_id,
        file_name: record.original_filename,
        upload_timestamp: record.created_at,
        duration_seconds: record.duration,
        file_size_bytes: record.file_size,
        storage_path: record.storage_key,
        cms_url: record.cms_url,
        cms_entry_id: video.cmsEntryId || "",
        review_status: record.review_status,
        reviewer_id: "",
        review_date: "",
        comments: "",
        rejection_reason: "",
        resubmission_count: 0,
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
