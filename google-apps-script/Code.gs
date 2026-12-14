// Deploy as a web app that executes as the spreadsheet owner.
// Store SPREADSHEET_ID and API_SHARED_SECRET in Apps Script project properties.
// Requests must include apiSecret in the JSON body; never put it in a URL.

const SCHEMA = {
  Users: [
    "user_id",
    "full_name",
    "email",
    "phone",
    "organization",
    "designation",
    "role",
    "created_at",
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
  if (!headers) throw new Error("Unsupported sheet.");
  let sheet = ss.getSheetByName(tabName);
  if (!sheet) sheet = ss.insertSheet(tabName);

  if (sheet.getLastRow() === 0 && sheet.getLastColumn() === 0) {
    sheet.appendRow(headers);
    return sheet;
  }

  let existingHeaders = sheet
    .getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1))
    .getDisplayValues()[0];
  while (existingHeaders.length > 0 && !existingHeaders[existingHeaders.length - 1]) {
    existingHeaders.pop();
  }

  if (tabName === "Users") {
    const obsoleteColumns = [];
    existingHeaders.forEach(function (header, index) {
      if (header === "password_hash") obsoleteColumns.push(index + 1);
    });
    obsoleteColumns.sort(function (a, b) { return b - a; });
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

  const prefixMatches = existingHeaders.every(function (header, index) {
    return headers[index] === header;
  });
  if (!prefixMatches || existingHeaders.length > headers.length) {
    throw new Error("Sheet schema mismatch in " + tabName + "; check its header row.");
  }
  if (existingHeaders.length < headers.length) {
    const missingHeaders = headers.slice(existingHeaders.length);
    sheet
      .getRange(1, existingHeaders.length + 1, 1, missingHeaders.length)
      .setValues([missingHeaders]);
  }
  return sheet;
}

function initializeSheets() {
  const ss = getSpreadsheet();
  Object.keys(SCHEMA).forEach(function (tab) {
    getOrCreateSheet(ss, tab);
  });
  return Object.keys(SCHEMA);
}

function authorizeRequiredServices() {
  initializeSheets();
  return MailApp.getRemainingDailyQuota();
}

function safeCell(value) {
  if (value === undefined || value === null) return "";
  const text = String(value);
  return /^[\s]*[=+\-@]/.test(text) ? "'" + text : text;
}

function upsertRow(sheet, headers, idCol, obj) {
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

function deleteRowById(sheet, headers, idCol, idVal) {
  const idIdx = headers.indexOf(idCol);
  if (idIdx < 0 || !idVal) throw new Error("Record identifier is required.");
  const values = sheet.getDataRange().getValues();
  for (let r = values.length - 1; r >= 1; r--) {
    if (String(values[r][idIdx]) === String(idVal)) sheet.deleteRow(r + 1);
  }
}

function findRowById(sheet, headers, idCol, idVal) {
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

function saveNotification(notification) {
  const sheet = getOrCreateSheet(getSpreadsheet(), "Notifications");
  upsertRow(sheet, SCHEMA.Notifications, "notification_id", notification);
}

function sendNotification(recipient, eventType, subject, message, submissionId, cmsUrl) {
  const notification = {
    notification_id: Utilities.getUuid(),
    user_id: "",
    email: recipient,
    event_type: eventType,
    subject: subject.replace(/[\r\n]+/g, " ").slice(0, 200),
    message: message,
    submission_id: submissionId,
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
      htmlBody: "<p>" + escapeHtml(message).replace(/\n/g, "<br>") + "</p>",
    });
    notification.status = "sent";
  } catch (err) {
    saveNotification(notification);
    throw new Error("Email notification could not be sent.");
  }
  saveNotification(notification);
}

function notifyReviewers(video) {
  const properties = PropertiesService.getScriptProperties();
  const recipients = (properties.getProperty("REVIEWER_EMAILS") || "")
    .split(",")
    .map(function (email) { return email.trim().toLowerCase(); })
    .filter(function (email) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email); });
  if (recipients.length === 0) throw new Error("Reviewer email recipients are not configured.");

  const dashboardUrl = properties.getProperty("APPLICATION_BASE_URL") || "";
  const timestamp = new Date().toISOString();
  const submissionId = video.video_id;
  const cmsUrl = video.cms_url || "";
  const message = [
    "A new student video submission is ready for review.",
    "Student: " + (video.author_name || "Not provided"),
    "Submission ID: " + submissionId,
    "Submitted: " + timestamp,
    "CMS link: " + (cmsUrl || "Not available"),
    "Review dashboard: " + (dashboardUrl ? dashboardUrl.replace(/\/$/, "") + "/admin/videos" : "Not configured"),
  ].join("\n");
  recipients.forEach(function (recipient) {
    sendNotification(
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
    "resubmission required": ["resubmission_required", "Please resubmit your video"],
  };
  const template = templates[status];
  if (!template || !video.author_email) return;

  const dashboardUrl = PropertiesService.getScriptProperties().getProperty("APPLICATION_BASE_URL") || "";
  const message = [
    "Your video submission review has been updated.",
    "Submission ID: " + video.video_id,
    "Status: " + video.review_status,
    video.review_comments ? "Reviewer comments: " + video.review_comments : "",
    video.rejection_reason ? "Reason: " + video.rejection_reason : "",
    "Submission: " + (dashboardUrl ? dashboardUrl.replace(/\/$/, "") + "/videos" : "Sign in to your student portal."),
  ].filter(Boolean).join("\n");
  sendNotification(
    video.author_email,
    template[0],
    template[1] + ": " + video.video_id,
    message,
    video.video_id,
    video.cms_url || "",
  );
}

function constantTimeEquals(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i++) {
    difference |= (a.charCodeAt(i % (a.length || 1)) || 0) ^
      (b.charCodeAt(i % (b.length || 1)) || 0);
  }
  return difference === 0;
}

function jsonResponse(data) {
  return ContentService.createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet() {
  return jsonResponse({ ok: true, service: "submission-sheets", version: 2 });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const raw = e && e.postData && e.postData.contents;
    if (!raw || raw.length > 1000000) return jsonResponse({ synced: false, error: "Invalid request." });
    const body = JSON.parse(raw);
    const expectedSecret = PropertiesService.getScriptProperties().getProperty("API_SHARED_SECRET");
    if (!expectedSecret || !constantTimeEquals(body.apiSecret, expectedSecret)) {
      return jsonResponse({ synced: false, error: "Unauthorized." });
    }

    const action = body.action;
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
        phone: user.phone,
        organization: user.organization,
        designation: user.designation,
        role: user.role,
        created_at: user.createdAt || new Date().toISOString(),
      };
    } else if (body.entity === "video" && body.video) {
      const video = body.video;
      tab = "Videos";
      idColumn = "video_id";
      record = {
        video_id: video.id,
        title: video.title,
        description: video.description,
        owner_id: video.ownerId,
        author_name: video.authorName,
        author_email: video.authorEmail,
        original_filename: video.originalFilename,
        storage_key: video.storageKey,
        file_size: video.fileSize,
        mime_type: video.mimeType,
        duration: video.durationSec,
        category_id: video.category,
        visibility: video.visibility,
        status: video.status,
        assignment_id: video.assignmentId,
        assignment_title: video.assignmentTitle,
        cms_url: video.cmsUrl,
        review_status: video.reviewStatus || "Pending",
        reviewer_id: video.reviewerId,
        review_date: video.reviewDate,
        review_comments: video.reviewComments,
        rejection_reason: video.rejectionReason,
        resubmission_count: video.resubmissionCount,
        created_at: video.createdAt,
        updated_at: video.updatedAt,
      };
    } else if (body.entity && SCHEMA[body.entity] && body.record) {
      tab = body.entity;
      record = body.record;
      idColumn = SCHEMA[tab][0];
    } else {
      return jsonResponse({ synced: false, error: "Unsupported entity." });
    }

    if (action !== "delete" && action !== "insert" && action !== "update" &&
        action !== "register" && action !== "update_profile" &&
        action !== "create" && action !== "upload") {
      return jsonResponse({ synced: false, error: "Unsupported action." });
    }

    lock.waitLock(10000);
    const ss = getSpreadsheet();
    const sheet = getOrCreateSheet(ss, tab);
    const previousVideo =
      body.entity === "video" && tab === "Videos"
        ? findRowById(sheet, SCHEMA.Videos, "video_id", record.video_id)
        : null;
    if (action === "delete") deleteRowById(sheet, SCHEMA[tab], idColumn, record[idColumn]);
    else upsertRow(sheet, SCHEMA[tab], idColumn, record);
    if (body.entity === "video" && action === "delete") {
      deleteRowById(
        getOrCreateSheet(ss, "Submissions"),
        SCHEMA.Submissions,
        "submission_id",
        record.video_id,
      );
    }
    if (body.entity === "video" && (action === "upload" || action === "create")) {
      const submission = {
        submission_id: record.video_id,
        student_id: record.owner_id,
        student_name: record.author_name,
        student_email: record.author_email,
        student_phone: "",
        application_number: "",
        video_id: record.video_id,
        file_name: record.original_filename,
        upload_timestamp: record.created_at,
        duration_seconds: record.duration,
        file_size_bytes: record.file_size,
        storage_path: record.storage_key,
        cms_url: record.cms_url,
        cms_entry_id: video.cmsEntryId,
        review_status: record.review_status,
        reviewer_id: "",
        review_date: "",
        comments: "",
        rejection_reason: "",
        resubmission_count: 0,
      };
      upsertRow(
        getOrCreateSheet(ss, "Submissions"),
        SCHEMA.Submissions,
        "submission_id",
        submission,
      );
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
    return jsonResponse({ synced: false, error: "Request could not be processed." });
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}
