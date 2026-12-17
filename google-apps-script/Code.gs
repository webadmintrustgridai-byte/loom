/**
 * TRUSTGRID 5-Video Student Assessment & CMS Integration Engine (Google Apps Script v6)
 *
 * SETUP:
 * 1. Open your Google Sheet -> Extensions -> Apps Script -> paste this entire file.
 * 2. Project Settings -> Script Properties:
 *    - SPREADSHEET_ID: 1nDA8i1eymSQcFS2ewXINIHNjB-8DM7KBUmGu2AXKbQk
 *    - API_SHARED_SECRET: Strong random secret matching GOOGLE_SHEETS_WEBHOOK_SECRET in server `.env`
 *    - REVIEWER_EMAILS: Optional comma-separated extra emails (daily reports always include poojasri.trustgrid@gmail.com and bv@trustflow.in)
 *    - APPLICATION_BASE_URL: Your deployed web app origin (e.g. https://portal.govenics.com)
 * 3. CLEAN EXISTING / REGISTERED USERS (one-click):
 *    - Select `removeRegisteredAndExistingUsers` from the toolbar dropdown and click Run
 *      to remove all registered & existing Student/Reviewer/legacy rows from `Users`
 *      while keeping `super_admin`.
 *    - Or select `removeAllUsersCompletely` to clear every user row (row 2+) in `Users`.
 *    - Or select `resetPortalForCleanTesting` to also clear test rows in Videos/Submissions/VideoLinks/Logs.
 * 4. Run `authorizeRequiredServices()` once to create/update all 16 tabs (including `VideoLinks`), backfill existing video links, seed the 5 assessment topics, and authorize MailApp.
 * 5. Run `syncExistingVideoLinks()` anytime to backfill all video links into `VideoLinks`, `Submissions`, `Videos`, and `Users`.
 * 6. Run `installDailyReportTrigger()` once to schedule the automated daily 6:00 PM status report email to poojasri.trustgrid@gmail.com and bv@trustflow.in.
 * 7. Run `sendDailyStatusReport()` manually anytime to send an immediate test daily report email.
 * 8. Deploy -> Manage deployments (or New deployment) -> Web app (Execute as: Me, Who has access: Anyone).
 * 9. Put the deployed `/exec` URL into server `.env` as GOOGLE_SHEETS_WEBHOOK_URL.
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
    "completed_videos",
    "video_1_link",
    "video_2_link",
    "video_3_link",
    "video_4_link",
    "video_5_link",
    "all_video_links",
    "created_at",
    "updated_at",
    "wordpress_page_id",
    "wordpress_page_url",
    "candidate_id",
    "date_of_birth",
    "registration_date",
    "application_status",
    "last_updated",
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
    "video_link",
    "portal_video_url",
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
    "candidate_id",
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
    "video_link",
    "portal_video_url",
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
    "candidate_id",
  ],
  VideoLinks: [
    "video_id",
    "submission_id",
    "student_id",
    "student_name",
    "student_email",
    "student_phone",
    "topic_id",
    "video_number",
    "topic_title",
    "video_link",
    "cms_media_url",
    "cms_post_url",
    "portal_video_url",
    "admin_review_url",
    "cms_media_id",
    "cms_entry_id",
    "cms_sync_status",
    "submission_method",
    "duration_seconds",
    "review_status",
    "submitted_at",
    "updated_at",
    "candidate_id",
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
  syncExistingVideoLinksInternal(ss);
  return Object.keys(SCHEMA);
}

function authorizeRequiredServices() {
  const tabs = initializeSheets();
  const quota = MailApp.getRemainingDailyQuota();
  Logger.log(
    "Initialized tabs (" + tabs.length + "): " + tabs.join(", ") + " | Mail quota: " + quota,
  );
  return { tabs: tabs, emailQuotaRemaining: quota };
}

function isAbsoluteHttpUrl(value) {
  return /^https?:\/\//i.test(String(value || "").trim());
}

function getAppBaseUrl() {
  const raw = PropertiesService.getScriptProperties().getProperty("APPLICATION_BASE_URL") || "";
  const cleaned = String(raw).trim().replace(/\/$/, "");
  return isAbsoluteHttpUrl(cleaned) ? cleaned : "";
}

function extractTopicNumber(topicId, title) {
  const combined = String(topicId || "") + " " + String(title || "");
  const explicit = combined.match(/(?:assignment|video)[-_ ]?(\d+)/i);
  if (explicit && explicit[1]) return explicit[1];

  const lower = combined.toLowerCase();
  if (lower.indexOf("personal introduction") !== -1) return "1";
  if (lower.indexOf("technical") !== -1 || lower.indexOf("academic problem") !== -1) return "2";
  if (lower.indexOf("adversity") !== -1 || lower.indexOf("resilience") !== -1) return "3";
  if (lower.indexOf("career vision") !== -1) return "4";
  if (lower.indexOf("social cause") !== -1 || lower.indexOf("tech-driven") !== -1) return "5";
  return "";
}

function pickNonEmpty(primary, fallback) {
  const a = String(primary || "").trim();
  if (a) return a;
  return String(fallback || "").trim();
}

function resolveVideoLinks(source, existingRow) {
  const videoId = pickNonEmpty(
    source.video_id || source.submission_id || source.id,
    existingRow && (existingRow.video_id || existingRow.submission_id),
  );
  const cmsMediaUrl = pickNonEmpty(
    source.cms_media_url || source.cmsMediaUrl,
    existingRow && existingRow.cms_media_url,
  );
  const cmsEntryId = pickNonEmpty(
    source.cms_entry_id || source.cmsEntryId,
    existingRow && existingRow.cms_entry_id,
  );
  const cmsMediaId = pickNonEmpty(
    source.cms_media_id || source.cmsMediaId,
    existingRow && existingRow.cms_media_id,
  );
  const incomingCmsUrl = String(
    source.cms_post_url || source.cms_url || source.cmsUrl || "",
  ).trim();
  const existingCmsUrl = existingRow
    ? String(existingRow.cms_post_url || existingRow.cms_url || "").trim()
    : "";
  let cmsUrl = existingCmsUrl;
  if (isAbsoluteHttpUrl(incomingCmsUrl)) {
    cmsUrl = incomingCmsUrl;
  } else if (!isAbsoluteHttpUrl(existingCmsUrl)) {
    cmsUrl = incomingCmsUrl || existingCmsUrl;
  }

  const baseUrl = getAppBaseUrl();
  const rawPortal = String(source.portal_video_url || source.portalVideoUrl || "").trim();
  const existingPortal = existingRow ? String(existingRow.portal_video_url || "").trim() : "";
  let portalVideoUrl = existingPortal;
  if (isAbsoluteHttpUrl(rawPortal)) {
    portalVideoUrl = rawPortal;
  } else if (!isAbsoluteHttpUrl(existingPortal)) {
    portalVideoUrl =
      baseUrl && videoId
        ? baseUrl + "/videos/" + encodeURIComponent(videoId)
        : rawPortal || existingPortal || (videoId ? "/videos/" + encodeURIComponent(videoId) : "");
  }

  const rawAdmin = String(source.admin_review_url || source.adminReviewUrl || "").trim();
  const existingAdmin = existingRow ? String(existingRow.admin_review_url || "").trim() : "";
  let adminReviewUrl = existingAdmin;
  if (isAbsoluteHttpUrl(rawAdmin)) {
    adminReviewUrl = rawAdmin;
  } else if (!isAbsoluteHttpUrl(existingAdmin)) {
    adminReviewUrl =
      baseUrl && videoId
        ? baseUrl + "/admin/reviews/" + encodeURIComponent(videoId)
        : rawAdmin ||
          existingAdmin ||
          (videoId ? "/admin/reviews/" + encodeURIComponent(videoId) : "");
  }

  const incomingVideoLink = String(source.video_link || source.videoLink || "").trim();
  const existingVideoLink = existingRow ? String(existingRow.video_link || "").trim() : "";
  const videoLink =
    cmsMediaUrl ||
    (isAbsoluteHttpUrl(cmsUrl) ? cmsUrl : "") ||
    (isAbsoluteHttpUrl(incomingVideoLink) ? incomingVideoLink : "") ||
    (isAbsoluteHttpUrl(existingVideoLink) ? existingVideoLink : "") ||
    portalVideoUrl ||
    cmsUrl ||
    incomingVideoLink ||
    existingVideoLink;

  const incomingSyncStatus = String(source.cms_sync_status || source.cmsSyncStatus || "").trim();
  const existingSyncStatus = existingRow ? String(existingRow.cms_sync_status || "").trim() : "";
  const cmsSyncStatus =
    cmsMediaUrl && cmsMediaId
      ? "synced"
      : incomingSyncStatus === "synced" || existingSyncStatus === "synced"
        ? "synced"
        : incomingSyncStatus || existingSyncStatus || "pending";

  return {
    video_id: videoId,
    video_link: videoLink,
    cms_media_url: cmsMediaUrl,
    cms_url: cmsUrl,
    cms_entry_id: cmsEntryId,
    cms_media_id: cmsMediaId,
    cms_sync_status: cmsSyncStatus,
    portal_video_url: portalVideoUrl,
    admin_review_url: adminReviewUrl,
  };
}

function syncVideoLinksRow(ss, payload) {
  const linkSheet = getOrCreateSheet(ss, "VideoLinks");
  const existing = findRowById(linkSheet, "VideoLinks", "video_id", payload.video_id);
  const resolved = resolveVideoLinks(payload, existing);
  if (!resolved.video_id) return null;

  const topicId = pickNonEmpty(
    payload.topic_id || payload.assignment_id,
    existing && existing.topic_id,
  );
  const topicTitle = pickNonEmpty(
    payload.topic_title || payload.assignment_title || payload.title,
    existing && existing.topic_title,
  );
  const linkRecord = {
    video_id: resolved.video_id,
    submission_id: pickNonEmpty(
      payload.submission_id || resolved.video_id,
      existing && existing.submission_id,
    ),
    student_id: pickNonEmpty(
      payload.student_id || payload.owner_id,
      existing && existing.student_id,
    ),
    student_name: pickNonEmpty(
      payload.student_name || payload.author_name,
      existing && existing.student_name,
    ),
    student_email: pickNonEmpty(
      payload.student_email || payload.author_email,
      existing && existing.student_email,
    ),
    student_phone: pickNonEmpty(
      payload.student_phone || payload.author_phone,
      existing && existing.student_phone,
    ),
    topic_id: topicId,
    video_number:
      extractTopicNumber(topicId, topicTitle) || (existing ? existing.video_number : ""),
    topic_title: topicTitle,
    video_link: resolved.video_link,
    cms_media_url: resolved.cms_media_url,
    cms_post_url: resolved.cms_url,
    portal_video_url: resolved.portal_video_url,
    admin_review_url: resolved.admin_review_url,
    cms_media_id: resolved.cms_media_id,
    cms_entry_id: resolved.cms_entry_id,
    cms_sync_status: resolved.cms_sync_status,
    submission_method: pickNonEmpty(
      payload.submission_method,
      existing && existing.submission_method,
    ),
    duration_seconds:
      payload.duration_seconds !== undefined && payload.duration_seconds !== ""
        ? payload.duration_seconds
        : payload.duration !== undefined && payload.duration !== ""
          ? payload.duration
          : existing
            ? existing.duration_seconds
            : "",
    review_status: pickNonEmpty(payload.review_status, existing && existing.review_status),
    submitted_at: pickNonEmpty(
      payload.submitted_at || payload.upload_timestamp || payload.created_at,
      existing && existing.submitted_at,
    ),
    updated_at: new Date().toISOString(),
    candidate_id: pickNonEmpty(payload.candidate_id, existing && existing.candidate_id),
  };

  upsertRow(linkSheet, "VideoLinks", "video_id", linkRecord);
  return linkRecord;
}

function syncUserVideoLinks(ss, studentId, studentEmail) {
  const userSheet = getOrCreateSheet(ss, "Users");
  const normalizedId = String(studentId || "").trim();
  const normalizedEmail = String(studentEmail || "")
    .trim()
    .toLowerCase();
  if (!normalizedId && !normalizedEmail) return;

  const users = readAllRecords(userSheet, "Users");
  const matchedUser = users.filter(function (u) {
    return (
      (normalizedId && String(u.user_id || "").trim() === normalizedId) ||
      (normalizedEmail &&
        String(u.email || "")
          .trim()
          .toLowerCase() === normalizedEmail)
    );
  })[0];
  if (!matchedUser || !matchedUser.user_id) return;

  const linkSheet = getOrCreateSheet(ss, "VideoLinks");
  const allLinks = readAllRecords(linkSheet, "VideoLinks").filter(function (row) {
    const rowId = String(row.student_id || "").trim();
    const rowEmail = String(row.student_email || "")
      .trim()
      .toLowerCase();
    return (
      (normalizedId && rowId === normalizedId) ||
      (matchedUser.user_id && rowId === String(matchedUser.user_id).trim()) ||
      (normalizedEmail && rowEmail === normalizedEmail)
    );
  });

  allLinks.sort(function (a, b) {
    return String(a.submitted_at || a.updated_at || "").localeCompare(
      String(b.submitted_at || b.updated_at || ""),
    );
  });

  const slots = { 1: "", 2: "", 3: "", 4: "", 5: "" };
  const uniqueTopics = {};
  let latestCmsEntryId = String(matchedUser.wordpress_page_id || "").trim();
  let latestCmsPageUrl = String(matchedUser.wordpress_page_url || "").trim();

  allLinks.forEach(function (row) {
    const postUrl = String(row.cms_post_url || "").trim();
    const entryId = String(row.cms_entry_id || "").trim();
    if (isAbsoluteHttpUrl(postUrl)) latestCmsPageUrl = postUrl;
    if (entryId) latestCmsEntryId = entryId;

    const link = String(
      row.video_link || row.cms_media_url || row.cms_post_url || row.portal_video_url || "",
    ).trim();
    if (!link) return;
    const num = extractTopicNumber(row.topic_id, row.topic_title) || String(row.video_number || "");
    if (num && Object.prototype.hasOwnProperty.call(slots, num)) {
      slots[num] = link;
    }
    const dedupeKey = num || String(row.video_id || Object.keys(uniqueTopics).length + 1);
    const label = num ? "Video " + num : row.topic_title || row.video_id;
    uniqueTopics[dedupeKey] = label + ": " + link;
  });

  const sortedKeys = Object.keys(uniqueTopics).sort(function (a, b) {
    return String(a).localeCompare(String(b));
  });
  const listLines = sortedKeys.map(function (key) {
    return uniqueTopics[key];
  });

  const updatedUser = {};
  Object.keys(matchedUser).forEach(function (key) {
    updatedUser[key] = matchedUser[key];
  });
  updatedUser.completed_videos = Object.keys(uniqueTopics).length;
  updatedUser.video_1_link = slots["1"];
  updatedUser.video_2_link = slots["2"];
  updatedUser.video_3_link = slots["3"];
  updatedUser.video_4_link = slots["4"];
  updatedUser.video_5_link = slots["5"];
  updatedUser.all_video_links = listLines.join("\n");
  updatedUser.wordpress_page_id = latestCmsEntryId;
  updatedUser.wordpress_page_url = latestCmsPageUrl;
  updatedUser.updated_at = new Date().toISOString();

  upsertRow(userSheet, "Users", "user_id", updatedUser);
}

function syncExistingVideoLinksInternal(ss) {
  const videoSheet = getOrCreateSheet(ss, "Videos");
  const subSheet = getOrCreateSheet(ss, "Submissions");
  const videos = readAllRecords(videoSheet, "Videos");
  const submissions = readAllRecords(subSheet, "Submissions");

  const videoMap = {};
  videos.forEach(function (v) {
    if (v.video_id) videoMap[v.video_id] = v;
  });

  const seenIds = {};
  let syncedCount = 0;

  submissions.forEach(function (sub) {
    if (!sub.video_id) return;
    seenIds[sub.video_id] = true;
    const paired = videoMap[sub.video_id] || {};
    const merged = {
      video_id: sub.video_id,
      submission_id: sub.submission_id || sub.video_id,
      student_id: pickNonEmpty(sub.student_id, paired.owner_id),
      student_name: pickNonEmpty(sub.student_name, paired.author_name),
      student_email: pickNonEmpty(sub.student_email, paired.author_email),
      student_phone: pickNonEmpty(sub.student_phone, paired.author_phone),
      topic_id: pickNonEmpty(sub.topic_id, paired.assignment_id),
      topic_title: pickNonEmpty(paired.assignment_title, sub.title || paired.title),
      video_link: pickNonEmpty(sub.video_link, paired.video_link),
      portal_video_url: pickNonEmpty(sub.portal_video_url, paired.portal_video_url),
      cms_url: pickNonEmpty(sub.cms_url, paired.cms_url),
      cms_media_url: pickNonEmpty(sub.cms_media_url, paired.cms_media_url),
      cms_entry_id: pickNonEmpty(sub.cms_entry_id, paired.cms_entry_id),
      cms_media_id: pickNonEmpty(sub.cms_media_id, paired.cms_media_id),
      cms_sync_status: pickNonEmpty(sub.cms_sync_status, paired.cms_sync_status),
      submission_method: pickNonEmpty(sub.submission_method, paired.submission_method),
      duration_seconds: pickNonEmpty(sub.duration_seconds, paired.duration),
      review_status: pickNonEmpty(sub.review_status, paired.review_status),
      submitted_at: pickNonEmpty(sub.upload_timestamp, paired.created_at),
    };
    const linkRec = syncVideoLinksRow(ss, merged);
    if (linkRec) {
      syncedCount++;
      const nextSub = Object.assign({}, sub, {
        video_link: linkRec.video_link,
        portal_video_url: linkRec.portal_video_url,
        cms_url: linkRec.cms_post_url,
        cms_media_url: linkRec.cms_media_url,
      });
      upsertRow(subSheet, "Submissions", "submission_id", nextSub);
      if (videoMap[sub.video_id]) {
        const nextVid = Object.assign({}, videoMap[sub.video_id], {
          video_link: linkRec.video_link,
          portal_video_url: linkRec.portal_video_url,
          cms_url: linkRec.cms_post_url,
          cms_media_url: linkRec.cms_media_url,
        });
        upsertRow(videoSheet, "Videos", "video_id", nextVid);
      }
    }
  });

  videos.forEach(function (v) {
    if (!v.video_id || seenIds[v.video_id]) return;
    const linkRec = syncVideoLinksRow(ss, v);
    if (linkRec) {
      syncedCount++;
      const nextVid = Object.assign({}, v, {
        video_link: linkRec.video_link,
        portal_video_url: linkRec.portal_video_url,
        cms_url: linkRec.cms_post_url,
        cms_media_url: linkRec.cms_media_url,
      });
      upsertRow(videoSheet, "Videos", "video_id", nextVid);
    }
  });

  const userSheet = getOrCreateSheet(ss, "Users");
  const allUsers = readAllRecords(userSheet, "Users");
  allUsers.forEach(function (u) {
    syncUserVideoLinks(ss, u.user_id, u.email);
  });

  return syncedCount;
}

/**
 * One-click Apps Script utility: syncs all existing video links into `VideoLinks`,
 * backfills `video_link`/`portal_video_url` on `Videos` and `Submissions`,
 * and updates `video_1_link`..`video_5_link` and `all_video_links` in `Users`.
 */
function syncExistingVideoLinks() {
  const ss = getSpreadsheet();
  const count = syncExistingVideoLinksInternal(ss);
  Logger.log("syncExistingVideoLinks: synchronized " + count + " video link records.");
  return { syncedCount: count };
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
    const roleVal =
      roleIdx >= 0
        ? String(values[r][roleIdx] || "")
            .trim()
            .toLowerCase()
        : "";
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
  const tabsToClear = [
    "Videos",
    "Submissions",
    "VideoLinks",
    "Reviews",
    "Notifications",
    "ActivityLogs",
  ];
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
    (properties.getProperty("REVIEWER_EMAILS") || "").split(",").map(function (email) {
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

function formatDateInZone(isoString, tz) {
  const raw = String(isoString || "").trim();
  if (!raw) return "";
  const parsed = new Date(raw);
  if (isNaN(parsed.getTime())) return raw.slice(0, 10);
  return Utilities.formatDate(parsed, tz, "yyyy-MM-dd");
}

function formatSecondsDuration(totalSec) {
  const safe = Math.max(0, Math.round(Number(totalSec) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return mins + ":" + (secs < 10 ? "0" : "") + secs;
}

/**
 * Automated Daily Status Report generator & email dispatcher (callable manually or via time trigger).
 * Always delivers daily status reports to poojasri.trustgrid@gmail.com and bv@trustflow.in
 * (plus any additional REVIEWER_EMAILS configured in Script Properties).
 */
function sendDailyStatusReport() {
  const ss = getSpreadsheet();
  const tz = ss.getSpreadsheetTimeZone() || Session.getScriptTimeZone() || "Asia/Kolkata";
  const subSheet = getOrCreateSheet(ss, "Submissions");
  const userSheet = getOrCreateSheet(ss, "Users");
  const rows = readAllRecords(subSheet, "Submissions");
  const users = readAllRecords(userSheet, "Users").filter(function (u) {
    return String(u.role || "").toLowerCase() !== "super_admin";
  });
  const todayStr = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd");

  let todayCount = 0;
  let approved = 0;
  let rejected = 0;
  let pending = 0;
  let inProgress = 0;
  let reupload = 0;
  let cmsLinks = 0;
  let reviewDurationSum = 0;
  let reviewDurationCount = 0;
  const todaysLinks = [];

  rows.forEach(function (r) {
    const subDay = formatDateInZone(r.upload_timestamp, tz);
    if (subDay === todayStr) {
      todayCount++;
      const bestLink = r.video_link || r.cms_media_url || r.cms_url || r.portal_video_url || "";
      if (bestLink) {
        todaysLinks.push({
          student: r.student_name || r.student_email || "Student",
          title: r.title || r.topic_id || r.video_id,
          link: bestLink,
          status: r.review_status || "Pending Review",
        });
      }
    }
    const st = String(r.review_status || "").toLowerCase();
    if (st === "approved") approved++;
    else if (st === "rejected") rejected++;
    else if (st === "in review") inProgress++;
    else if (st === "reupload required" || st === "resubmission required") reupload++;
    else pending++;
    if (r.cms_media_url || r.cms_url) cmsLinks++;

    if (r.review_date && r.upload_timestamp) {
      const startMs = new Date(r.upload_timestamp).getTime();
      const endMs = new Date(r.review_date).getTime();
      if (!isNaN(startMs) && !isNaN(endMs) && endMs >= startMs) {
        reviewDurationSum += Math.round((endMs - startMs) / 1000);
        reviewDurationCount++;
      }
    }
  });

  const avgReviewTimeSec =
    reviewDurationCount > 0 ? Math.round(reviewDurationSum / reviewDurationCount) : 0;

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
    avg_review_time_sec: avgReviewTimeSec,
    cms_upload_success: cmsLinks,
    cms_upload_failure: Math.max(0, rows.length - cmsLinks),
    cms_links_generated: cmsLinks,
  };

  const recipients = getDailyReportRecipients();
  const summaryLines = [
    "TRUSTGRID Daily Status Report (" + todayStr + ")",
    "Registered Students: " + users.length,
    "Total Submitted Videos: " +
      report.total_submitted +
      " (Today: " +
      report.today_submitted +
      ")",
    "Approved: " + report.approved,
    "Rejected: " + report.rejected,
    "Pending Review: " + report.pending,
    "In Review: " + report.in_progress,
    "Re-upload Requests: " + report.resubmission_requests,
    "Completed Reviews: " + report.completed_reviews,
    "Average Review Turnaround: " + formatSecondsDuration(avgReviewTimeSec),
    "CMS Videos Synced: " + report.cms_upload_success + " / Failed: " + report.cms_upload_failure,
  ];
  if (users.length > 0) {
    summaryLines.push("", "Student WordPress Pages & Video Progress:");
    users.slice(0, 30).forEach(function (u) {
      summaryLines.push(
        "- " +
          (u.full_name || u.email) +
          " (" +
          (u.completed_videos || "0") +
          "/5)" +
          (u.wordpress_page_url ? " | Page: " + u.wordpress_page_url : ""),
      );
    });
  }
  const summaryBody = summaryLines.join("\n");

  const dashboardUrl =
    PropertiesService.getScriptProperties().getProperty("APPLICATION_BASE_URL") || "";
  const studentRowsHtml =
    users.length > 0
      ? "<h3 style='margin-top:20px;margin-bottom:8px;font-size:15px'>Student Progress &amp; WordPress Pages</h3>" +
        "<table style='width:100%;border-collapse:collapse;font-size:13px'>" +
        "<tr style='background:#f8fafc'><th style='text-align:left;padding:6px;border-bottom:1px solid #cbd5e1'>Student</th><th style='text-align:left;padding:6px;border-bottom:1px solid #cbd5e1'>Completed</th><th style='text-align:left;padding:6px;border-bottom:1px solid #cbd5e1'>CMS Page</th></tr>" +
        users
          .slice(0, 30)
          .map(function (u) {
            const pageLink = isAbsoluteHttpUrl(u.wordpress_page_url)
              ? "<a href='" + escapeHtml(u.wordpress_page_url) + "'>Open Student Page</a>"
              : "Pending";
            return (
              "<tr><td style='padding:6px;border-bottom:1px solid #e2e8f0'>" +
              escapeHtml(u.full_name || u.email) +
              "</td><td style='padding:6px;border-bottom:1px solid #e2e8f0'>" +
              escapeHtml(u.completed_videos || "0") +
              "/5</td><td style='padding:6px;border-bottom:1px solid #e2e8f0'>" +
              pageLink +
              "</td></tr>"
            );
          })
          .join("") +
        "</table>"
      : "";
  const todayLinksHtml =
    todaysLinks.length > 0
      ? "<h3 style='margin-top:20px;margin-bottom:8px;font-size:15px'>Today's Submitted Video Links (" +
        todaysLinks.length +
        ")</h3><ul style='font-size:13px;padding-left:18px'>" +
        todaysLinks
          .slice(0, 30)
          .map(function (item) {
            return (
              "<li><strong>" +
              escapeHtml(item.student) +
              "</strong> — " +
              escapeHtml(item.title) +
              " (" +
              escapeHtml(item.status) +
              "): <a href='" +
              escapeHtml(item.link) +
              "'>Watch / Inspect Video</a></li>"
            );
          })
          .join("") +
        "</ul>"
      : "";

  const htmlBody = [
    "<div style='font-family:Segoe UI,Arial,sans-serif;max-width:680px;color:#0f172a'>",
    "<h2 style='margin-bottom:4px'>TRUSTGRID Daily Status Report (" +
      escapeHtml(todayStr) +
      ")</h2>",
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
    "<tr><td style='padding:8px;border-bottom:1px solid #e2e8f0'><strong>Average Review Turnaround</strong></td><td style='padding:8px;border-bottom:1px solid #e2e8f0'>" +
      formatSecondsDuration(avgReviewTimeSec) +
      "</td></tr>",
    "<tr><td style='padding:8px;border-bottom:1px solid #e2e8f0'><strong>CMS Videos Synced</strong></td><td style='padding:8px;border-bottom:1px solid #e2e8f0'>" +
      report.cms_upload_success +
      "</td></tr>",
    "</table>",
    todayLinksHtml,
    studentRowsHtml,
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
  Logger.log(
    "Daily report dispatched to " + recipients.join(", ") + " | status=" + report.email_status,
  );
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
  const payload = Object.assign({}, data);
  if (payload.success === undefined && payload.synced !== undefined) {
    payload.success = Boolean(payload.synced);
  }
  if (payload.status === undefined) {
    payload.status = payload.success === false || payload.synced === false ? "error" : "success";
  }
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(
    ContentService.MimeType.JSON,
  );
}

function isValidCentralEmail(email) {
  return /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/.test(
    String(email || "").trim(),
  );
}

function isCentralHmacSigned(secret, request) {
  if (!secret || !request) return false;
  const time = Number(request.centralTs);
  const id = String(request.centralRequestId || "");
  const given = String(request.centralSignature || "");
  if (!time || !id || !given || Math.abs(Date.now() - time) > 10 * 60 * 1000) return false;
  const expected = Utilities.computeHmacSha256Signature(
    request.centralTs + "." + id + "." + String(request.action || ""),
    secret,
    Utilities.Charset.UTF_8,
  )
    .map(function (byte) {
      return ("0" + (byte & 255).toString(16)).slice(-2);
    })
    .join("");
  return constantTimeEquals(expected, given);
}

function findUserRowByIdentity(sheet, userId, candidateId, email) {
  const headers = getSheetHeaderOrder(sheet, "Users");
  const values = sheet.getDataRange().getValues();
  const userIdx = headers.indexOf("user_id");
  const candIdx = headers.indexOf("candidate_id");
  const emailIdx = headers.indexOf("email");
  const cleanEmail = String(email || "").trim().toLowerCase();
  for (let r = 1; r < values.length; r++) {
    const rowUser = userIdx >= 0 ? String(values[r][userIdx] || "").trim() : "";
    const rowCand = candIdx >= 0 ? String(values[r][candIdx] || "").trim() : "";
    const rowEmail = emailIdx >= 0 ? String(values[r][emailIdx] || "").trim().toLowerCase() : "";
    if (
      (candidateId && (rowCand === candidateId || rowUser === candidateId)) ||
      (userId && rowUser === userId) ||
      (cleanEmail && rowEmail === cleanEmail)
    ) {
      const record = {};
      headers.forEach(function (header, i) {
        record[header] = values[r][i] === undefined ? "" : String(values[r][i]);
      });
      return record;
    }
  }
  return null;
}

function mapLoomCandidateIds(ss, ids) {
  let updated = 0;
  const targets = [
    { tab: "Users", emailCol: "email", idCol: "candidate_id" },
    { tab: "Videos", emailCol: "author_email", idCol: "candidate_id" },
    { tab: "Submissions", emailCol: "student_email", idCol: "candidate_id" },
    { tab: "VideoLinks", emailCol: "student_email", idCol: "candidate_id" },
  ];
  targets.forEach(function (t) {
    const sheet = getOrCreateSheet(ss, t.tab);
    if (!sheet || sheet.getLastRow() < 2) return;
    const headers = getSheetHeaderOrder(sheet, t.tab);
    const emailIdx = headers.indexOf(t.emailCol) + 1;
    const idIdx = headers.indexOf(t.idCol) + 1;
    if (!emailIdx || !idIdx) return;
    const count = sheet.getLastRow() - 1;
    const emails = sheet.getRange(2, emailIdx, count, 1).getValues();
    const current = sheet.getRange(2, idIdx, count, 1).getValues();
    for (let i = 0; i < count; i++) {
      const email = String(emails[i][0] || "").trim().toLowerCase();
      const mapped = ids[email];
      if (mapped && String(current[i][0] || "") !== mapped) {
        sheet.getRange(i + 2, idIdx).setValue(safeCell(mapped));
        updated++;
      }
    }
  });
  return updated;
}

function doGet(e) {
  const params = (e && e.parameter) || {};
  const properties = PropertiesService.getScriptProperties();
  const centralSecret = properties.getProperty("CENTRAL_SYNC_SECRET") || "";
  if (params.action === "list" || params.action === "query" || params.action === "get") {
    if (!centralSecret || !isCentralHmacSigned(centralSecret, params)) {
      return jsonResponse({ synced: false, success: false, error: "UNAUTHORIZED", message: "Unauthorized." });
    }
  }
  return jsonResponse({
    ok: true,
    synced: true,
    service: "trustgrid-sheets-db",
    version: 7,
    dailyReportRecipients: getDailyReportRecipients(),
    tabs: Object.keys(SCHEMA),
  });
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const raw = e && e.postData && e.postData.contents;
    if (!raw || raw.length > 2000000)
      return jsonResponse({ synced: false, error: "INVALID_REQUEST", message: "Invalid request." });
    const body = JSON.parse(raw);
    const properties = PropertiesService.getScriptProperties();
    const expectedSecret = properties.getProperty("API_SHARED_SECRET") || "";
    const centralSecret = properties.getProperty("CENTRAL_SYNC_SECRET") || "";
    const secretOk = expectedSecret && constantTimeEquals(body.apiSecret, expectedSecret);
    const hmacOk = centralSecret && isCentralHmacSigned(centralSecret, body);
    if (!secretOk && !hmacOk) {
      return jsonResponse({ synced: false, error: "UNAUTHORIZED", message: "Unauthorized." });
    }

    const cache = CacheService.getScriptCache();
    const cacheKey = body.centralRequestId ? "central_" + String(body.centralRequestId) : "";
    if (cacheKey) {
      const cached = cache.get(cacheKey);
      if (cached) return ContentService.createTextOutput(cached).setMimeType(ContentService.MimeType.JSON);
    }

    const action = body.action;

    if (action === "mapCandidates") {
      lock.waitLock(10000);
      const updated = mapLoomCandidateIds(getSpreadsheet(), body.candidates || {});
      return jsonResponse({ synced: true, updated: updated });
    }

    if (action === "syncCandidate" || action === "registerCandidate") {
      const c = body.candidate || body.user || body;
      const email = String(c.email || "").trim().toLowerCase();
      const fullName = String(c.fullName || c.full_name || c.name || "").trim();
      const candidateId = String(c.candidateId || c.candidate_id || body.centralCandidateId || c.id || "").trim();
      if (!isValidCentralEmail(email)) {
        return jsonResponse({ synced: false, error: "INVALID_EMAIL", message: "Valid email is required." });
      }
      if (!fullName) {
        return jsonResponse({ synced: false, error: "INVALID_NAME", message: "Full name is required." });
      }
      lock.waitLock(10000);
      const ss = getSpreadsheet();
      const userSheet = getOrCreateSheet(ss, "Users");
      const existing = findUserRowByIdentity(userSheet, candidateId, candidateId, email);
      const nowIso = new Date().toISOString();
      const effectiveUserId = (existing && existing.user_id) || candidateId || ("usr_" + Utilities.getUuid().slice(0, 8));
      const userRecord = Object.assign({}, existing || {}, {
        user_id: effectiveUserId,
        candidate_id: candidateId || (existing && existing.candidate_id) || effectiveUserId,
        full_name: fullName,
        email: email,
        phone: String(c.mobileNumber || c.mobile_number || c.phone || (existing && existing.phone) || ""),
        date_of_birth: String(c.dateOfBirth || c.date_of_birth || (existing && existing.date_of_birth) || ""),
        registration_date: String(c.registrationDate || c.registration_date || (existing && existing.registration_date) || (existing && existing.created_at) || nowIso),
        role: (existing && existing.role) || "student",
        account_status: String(c.accountStatus || c.account_status || (existing && existing.account_status) || "active"),
        application_status: String(c.applicationStatus || c.application_status || (existing && existing.application_status) || "Registered"),
        created_at: (existing && existing.created_at) || nowIso,
        updated_at: nowIso,
        last_updated: String(c.lastUpdated || c.last_updated || nowIso),
      });
      upsertRow(userSheet, "Users", "user_id", userRecord);
      const out = jsonResponse({
        synced: true,
        tab: "Users",
        candidateId: userRecord.candidate_id,
        userId: effectiveUserId,
        operation: existing ? "UPDATED" : "CREATED",
      });
      if (cacheKey) cache.put(cacheKey, out.getContent(), 21600);
      return out;
    }

    if (action === "bootstrap") {
      lock.waitLock(10000);
      const tabs = initializeSheets();
      return jsonResponse({ synced: true, tabs: tabs });
    }

    if (action === "sync_video_links") {
      lock.waitLock(10000);
      const res = syncExistingVideoLinks();
      return jsonResponse({ synced: true, syncedCount: res.syncedCount });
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
    let resolvedVideoLinks = null;

    if (body.entity === "user" && body.user) {
      const user = body.user;
      if (user.email && !isValidCentralEmail(user.email)) {
        return jsonResponse({ synced: false, error: "INVALID_EMAIL", message: "Valid email is required." });
      }
      tab = "Users";
      idColumn = "user_id";
      const nowIso = new Date().toISOString();
      record = {
        user_id: user.id,
        candidate_id: user.candidateId || body.centralCandidateId || "",
        full_name: user.name,
        email: String(user.email || "").trim().toLowerCase(),
        phone: user.phone || "",
        date_of_birth: user.dateOfBirth || "",
        registration_date: user.registrationDate || user.createdAt || nowIso,
        year: user.year || "",
        semester: user.semester || "",
        application_number: user.applicationNumber || "",
        organization: user.organization || "",
        designation: user.designation || "",
        role: user.role,
        account_status: user.accountStatus || "active",
        application_status: user.applicationStatus || "Registered",
        completed_videos: user.completedVideos !== undefined ? user.completedVideos : "",
        video_1_link: user.video1Link || "",
        video_2_link: user.video2Link || "",
        video_3_link: user.video3Link || "",
        video_4_link: user.video4Link || "",
        video_5_link: user.video5Link || "",
        all_video_links: user.allVideoLinks || "",
        wordpress_page_id: user.wordpressPageId || "",
        wordpress_page_url: user.wordpressPageUrl || "",
        created_at: user.createdAt || nowIso,
        updated_at: nowIso,
        last_updated: user.lastUpdated || nowIso,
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
        video_link: video.videoLink || "",
        portal_video_url: video.portalVideoUrl || "",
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
        candidate_id: video.candidateId || "",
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
    const previousSubmission =
      tab === "Submissions"
        ? findRowById(
            sheet,
            "Submissions",
            "submission_id",
            record.submission_id || record.video_id,
          )
        : null;

    if (body.entity === "video" && action !== "delete") {
      resolvedVideoLinks = resolveVideoLinks(Object.assign({}, body.video, record), previousVideo);
      record.video_link = resolvedVideoLinks.video_link;
      record.portal_video_url = resolvedVideoLinks.portal_video_url;
      record.cms_url = resolvedVideoLinks.cms_url;
      record.cms_entry_id = resolvedVideoLinks.cms_entry_id;
      record.cms_media_id = resolvedVideoLinks.cms_media_id;
      record.cms_media_url = resolvedVideoLinks.cms_media_url;
      record.cms_sync_status = resolvedVideoLinks.cms_sync_status;
    } else if (tab === "Submissions" && action !== "delete") {
      resolvedVideoLinks = resolveVideoLinks(record, previousSubmission);
      record.video_link = resolvedVideoLinks.video_link;
      record.portal_video_url = resolvedVideoLinks.portal_video_url;
      record.cms_url = resolvedVideoLinks.cms_url;
      record.cms_entry_id = resolvedVideoLinks.cms_entry_id;
      record.cms_media_id = resolvedVideoLinks.cms_media_id;
      record.cms_media_url = resolvedVideoLinks.cms_media_url;
      record.cms_sync_status = resolvedVideoLinks.cms_sync_status;
    }

    if (action === "delete") {
      if (record[idColumn]) {
        deleteRowById(sheet, tab, idColumn, record[idColumn]);
      }
      if (body.entity === "user" && record.email) {
        deleteRowById(sheet, "Users", "email", record.email);
      }
    } else {
      if (body.entity === "user") {
        const existingUser = findUserRowByIdentity(
          sheet,
          record.user_id,
          record.candidate_id,
          record.email,
        );
        if (existingUser) {
          record.user_id = existingUser.user_id || record.user_id;
          record.candidate_id = record.candidate_id || existingUser.candidate_id || "";
          record.date_of_birth = record.date_of_birth || existingUser.date_of_birth || "";
          record.registration_date =
            existingUser.registration_date || record.registration_date || existingUser.created_at || "";
          record.application_status =
            record.application_status || existingUser.application_status || "Registered";
          record.completed_videos =
            record.completed_videos !== ""
              ? record.completed_videos
              : existingUser.completed_videos || "";
          record.video_1_link = record.video_1_link || existingUser.video_1_link || "";
          record.video_2_link = record.video_2_link || existingUser.video_2_link || "";
          record.video_3_link = record.video_3_link || existingUser.video_3_link || "";
          record.video_4_link = record.video_4_link || existingUser.video_4_link || "";
          record.video_5_link = record.video_5_link || existingUser.video_5_link || "";
          record.all_video_links = record.all_video_links || existingUser.all_video_links || "";
          record.wordpress_page_id =
            record.wordpress_page_id || existingUser.wordpress_page_id || "";
          record.wordpress_page_url =
            record.wordpress_page_url || existingUser.wordpress_page_url || "";
        }
      }
      upsertRow(sheet, tab, idColumn, record);
    }

    if ((body.entity === "video" || tab === "Submissions") && action === "delete") {
      const targetId = record.video_id || record.submission_id;
      if (targetId) {
        deleteRowById(
          getOrCreateSheet(ss, "Submissions"),
          "Submissions",
          "submission_id",
          targetId,
        );
        deleteRowById(getOrCreateSheet(ss, "VideoLinks"), "VideoLinks", "video_id", targetId);
      }
      syncUserVideoLinks(
        ss,
        record.owner_id || record.student_id,
        record.author_email || record.student_email,
      );
    }

    if (
      body.entity === "video" &&
      (action === "upload" || action === "create" || action === "update")
    ) {
      const video = body.video;
      const subSheet = getOrCreateSheet(ss, "Submissions");
      // One row per submission: use the app's submission ID, or the row that already has this video.
      const existingSub =
        findRowById(subSheet, "Submissions", "submission_id", video.submissionId || record.video_id) ||
        findRowById(subSheet, "Submissions", "video_id", record.video_id);
      const submissionId =
        video.submissionId || (existingSub && existingSub.submission_id) || record.video_id;
      const submission = {
        candidate_id: record.candidate_id || (existingSub && existingSub.candidate_id) || "",
        submission_id: submissionId,
        student_id: record.owner_id,
        student_name: record.author_name,
        student_email: record.author_email,
        student_phone: video.authorPhone || (existingSub && existingSub.student_phone) || "",
        year: video.year || (existingSub && existingSub.year) || "",
        semester: video.semester || (existingSub && existingSub.semester) || "",
        application_number:
          video.applicationNumber || (existingSub && existingSub.application_number) || "",
        video_id: record.video_id,
        topic_id: video.assignmentId || "",
        title: record.title,
        submission_method: video.submissionMethod || "recorded",
        file_name: record.original_filename,
        upload_timestamp: record.created_at,
        duration_seconds: record.duration,
        file_size_bytes: record.file_size,
        storage_path: record.storage_key,
        video_link: record.video_link,
        portal_video_url: record.portal_video_url,
        cms_url: record.cms_url,
        cms_entry_id: record.cms_entry_id,
        cms_media_id: record.cms_media_id,
        cms_media_url: record.cms_media_url,
        cms_sync_status: record.cms_sync_status,
        review_status: record.review_status,
        reviewer_id: video.reviewerId || "",
        review_date: video.reviewDate || "",
        comments: video.reviewComments || "",
        rejection_reason: video.rejectionReason || "",
        resubmission_count: video.resubmissionCount || 0,
      };
      upsertRow(subSheet, "Submissions", "submission_id", submission);

      if (submissionId !== record.video_id) {
        // Remove the duplicate row that earlier versions created under the video ID.
        deleteRowById(subSheet, "Submissions", "submission_id", record.video_id);
      }

      syncVideoLinksRow(ss, {
        video_id: record.video_id,
        submission_id: submissionId,
        candidate_id: record.candidate_id,
        student_id: record.owner_id,
        student_name: record.author_name,
        student_email: record.author_email,
        student_phone: record.author_phone,
        topic_id: video.assignmentId || "",
        topic_title: video.assignmentTitle || record.title,
        video_link: record.video_link,
        portal_video_url: resolvedVideoLinks
          ? resolvedVideoLinks.portal_video_url
          : record.portal_video_url,
        admin_review_url: resolvedVideoLinks ? resolvedVideoLinks.admin_review_url : "",
        cms_url: record.cms_url,
        cms_media_url: record.cms_media_url,
        cms_entry_id: record.cms_entry_id,
        cms_media_id: record.cms_media_id,
        cms_sync_status: record.cms_sync_status,
        submission_method: record.submission_method,
        duration_seconds: record.duration,
        review_status: record.review_status,
        submitted_at: record.created_at,
      });
      syncUserVideoLinks(ss, record.owner_id, record.author_email);
    } else if (tab === "Submissions" && action !== "delete") {
      syncVideoLinksRow(ss, record);
      const vidSheet = getOrCreateSheet(ss, "Videos");
      const existingVid = findRowById(
        vidSheet,
        "Videos",
        "video_id",
        record.video_id || record.submission_id,
      );
      if (existingVid) {
        upsertRow(
          vidSheet,
          "Videos",
          "video_id",
          Object.assign({}, existingVid, {
            video_link: record.video_link,
            portal_video_url: record.portal_video_url,
            cms_url: record.cms_url,
            cms_entry_id: record.cms_entry_id,
            cms_media_id: record.cms_media_id,
            cms_media_url: record.cms_media_url,
            cms_sync_status: record.cms_sync_status,
            review_status: pickNonEmpty(record.review_status, existingVid.review_status),
            updated_at: new Date().toISOString(),
          }),
        );
      }
      syncUserVideoLinks(ss, record.student_id, record.student_email);
    } else if (tab === "VideoLinks" && action !== "delete") {
      syncUserVideoLinks(ss, record.student_id, record.student_email);
    }

    const sendsOwnEmails = body.entity === "video" && body.video.suppressEmails === true;
    if (body.entity === "video" && action === "upload" && !sendsOwnEmails) notifyReviewers(record);
    if (
      !sendsOwnEmails &&
      body.entity === "video" &&
      action === "update" &&
      previousVideo &&
      previousVideo.review_status !== record.review_status
    ) {
      notifyStudent(record);
    }

    const output = jsonResponse({
      synced: true,
      tab: tab,
      ...(resolvedVideoLinks ? { videoLinks: resolvedVideoLinks } : {}),
    });
    if (cacheKey && output.getContent().length < 90000) {
      cache.put(cacheKey, output.getContent(), 21600);
    }
    return output;
  } catch (err) {
    return jsonResponse({ synced: false, error: "Request could not be processed: " + String(err) });
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}
