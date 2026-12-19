/**
 * TRUSTGRID DeepMind – Video Assessment (formerly Loom)
 * Google Apps Script Database, Clean Tab Reset, Live Pull Capture & Real-Time Webhook Sync (v13).
 *
 * ONE-CLICK RESET & CAPTURE SETUP
 * 1. Open Google Sheet (1nDA8i1eymSQcFS2ewXINIHNjB-8DM7KBUmGu2AXKbQk) -> Extensions -> Apps Script.
 * 2. Paste this entire file -> Save.
 * 3. Project Settings (gear icon) -> Script Properties -> add:
 *      API_SHARED_SECRET          = exact value of GOOGLE_SHEETS_WEBHOOK_SECRET in DeepMind/.env & Vercel
 *      SPREADSHEET_ID             = 1nDA8i1eymSQcFS2ewXINIHNjB-8DM7KBUmGu2AXKbQk (already defaulted below)
 *      CMS_WORDPRESS_USERNAME     = (optional) same value as DeepMind app
 *      CMS_WORDPRESS_APP_PASSWORD = (optional) same value as DeepMind app
 *    (Or use the "TRUSTGRID DeepMind -> Set API Shared Secret" menu inside Google Sheets.)
 * 4. Choose `clearAndSyncFromDeepMind` (or `setupDeepMind`) in the top toolbar -> Run -> Allow permissions.
 *    -> Deletes all old/stale tabs, builds clean styled DeepMind tabs, and captures all users,
 *       5 video links & statuses, submissions, reviews, activity logs, and analytics from DeepMind!
 * 5. Deploy -> Manage deployments -> Edit (pencil) -> Version: New version -> Deploy.
 *    Make sure the `/exec` URL matches GOOGLE_SHEETS_WEBHOOK_URL in DeepMind & SuperAdmin.
 *
 * RUNNABLE FUNCTIONS
 *   clearAndSyncFromDeepMind   Clears ALL tabs/sheets, rebuilds clean tabs, and pulls live data from DeepMind.
 *   captureFromDeepMindOnly    Pulls latest live data from DeepMind into existing tabs without wiping first.
 *   clearAllTabsAndReset       Wipes ALL tabs and recreates clean empty DeepMind tabs (no double-run needed).
 *   setupDeepMind              Initializes tabs, triggers, and captures live data from DeepMind.
 */

const SPREADSHEET_ID = "1nDA8i1eymSQcFS2ewXINIHNjB-8DM7KBUmGu2AXKbQk";
const DEEPMIND_APP_URL = "https://deepmind-trustgrid-ai.vercel.app";
const WORDPRESS_URL = "https://intercms.govenics.com";
const DAILY_REPORT_EMAILS = ["poojasri.trustgrid@gmail.com", "bv@trustflow.in"];

const TOPIC_DEFINITIONS = [
  { number: 1, id: "assignment-1", shortTitle: "Personal Intro", title: "Personal Introduction & Core Strengths" },
  { number: 2, id: "assignment-2", shortTitle: "Problem & Solution", title: "Technical / Academic Problem & Solution" },
  { number: 3, id: "assignment-3", shortTitle: "Adversity & Resilience", title: "Personal / Team Adversity & Resilience" },
  { number: 4, id: "assignment-4", shortTitle: "Career Vision", title: "Long-Term Career Vision – 5, 10 & 20 Years" },
  { number: 5, id: "assignment-5", shortTitle: "Social Impact", title: "Social Cause & Tech-Driven Impact" },
];

const TABS = {
  Users: [
    "user_id",
    "candidate_id",
    "full_name",
    "email",
    "phone",
    "date_of_birth",
    "year",
    "semester",
    "application_number",
    "role",
    "account_status",
    "application_status",
    "registration_date",
    "assessment_taken",
    "completion_status",
    "completed_videos",
    "completed_topics",
    "approved_videos",
    "pending_videos",
    "rejected_videos",
    "resubmission_videos",
    "video_1_link",
    "video_1_status",
    "video_2_link",
    "video_2_status",
    "video_3_link",
    "video_3_status",
    "video_4_link",
    "video_4_status",
    "video_5_link",
    "video_5_status",
    "all_video_links",
    "wordpress_page_id",
    "wordpress_page_url",
    "portal_student_page_url",
    "ip_address",
    "last_activity_at",
    "updated_at",
  ],
  VideoLinks: [
    "video_id",
    "submission_id",
    "student_id",
    "candidate_id",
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
    "submission_method",
    "duration_seconds",
    "review_status",
    "reviewer_id",
    "review_date",
    "review_comments",
    "rejection_reason",
    "resubmission_count",
    "ip_address",
    "submitted_at",
    "updated_at",
  ],
  Submissions: [
    "submission_id",
    "student_id",
    "candidate_id",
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
    "duration_seconds",
    "file_size_bytes",
    "video_link",
    "portal_video_url",
    "cms_url",
    "cms_media_url",
    "cms_sync_status",
    "review_status",
    "reviewer_id",
    "review_date",
    "comments",
    "rejection_reason",
    "resubmission_count",
    "upload_timestamp",
  ],
  Videos: [
    "video_id",
    "owner_id",
    "candidate_id",
    "author_name",
    "author_email",
    "author_phone",
    "application_number",
    "assignment_id",
    "assignment_title",
    "title",
    "submission_method",
    "duration",
    "video_link",
    "portal_video_url",
    "cms_url",
    "cms_media_url",
    "cms_sync_status",
    "review_status",
    "reviewer_id",
    "review_date",
    "review_comments",
    "rejection_reason",
    "resubmission_count",
    "created_at",
    "updated_at",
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
  ActivityLogs: [
    "log_id",
    "timestamp",
    "user_id",
    "actor_name",
    "actor_email",
    "action",
    "result",
    "ip_address",
    "entity_type",
    "entity_id",
    "details",
  ],
  Analytics: ["metric", "value", "updated_at"],
};

// Keep identical to DeepMind src/server/wordpress.ts
const WP_PARENT_SLUG = "student-video-assessment";
const WP_VIDEOS_MARKER = "<!-- trustgrid-videos:header -->";
const WP_ASSIGNMENTS_MARKER = "<!-- trustgrid-assignments:section -->";
const WP_EVALUATION_MARKER = "<!-- trustgrid-evaluation:section -->";

const PAGE_WAITING = "WP_PAGE_WAITING_";
const ANALYTICS_WAITING = "ANALYTICS_WAITING";

/* ------------------------------------------------------------------ top-level runnable actions */

/**
 * WIPES EVERY TAB & STALE SHEET, rebuilds the 7 clean DeepMind tabs, and pulls all live data
 * (users, 5 video links & statuses, submissions, reviews, activity logs, analytics) from DeepMind.
 */
function clearAndSyncFromDeepMind() {
  const secret = requirePrimarySecret_();
  const exported = pullFromDeepMind_(secret);
  const ss = openSheet_();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let stats;
  try {
    clearAllTabsAndReset_(ss);
    stats = handleBulkSync_(ss, exported);
    refreshAnalytics_(ss);
  } finally {
    lock.releaseLock();
  }

  ensureFiveMinuteTrigger_();
  trySyncPendingPages_(ss);

  const msg =
    "Reset all tabs & captured from DeepMind: " +
    stats.usersSynced +
    " users, " +
    stats.videosSynced +
    " videos, " +
    stats.submissionsSynced +
    " submissions, " +
    stats.reviewsSynced +
    " reviews, " +
    stats.activitySynced +
    " activity logs.";
  Logger.log(msg);
  return msg;
}

/** Pulls latest live data from DeepMind into existing tabs without deleting custom columns/tabs. */
function captureFromDeepMindOnly() {
  const secret = requirePrimarySecret_();
  const ss = openSheet_();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    Object.keys(TABS).forEach((name) => getTab_(ss, name));
    const exported = pullFromDeepMind_(secret);
    const stats = handleBulkSync_(ss, exported);
    refreshAnalytics_(ss);
    const msg =
      "Captured from DeepMind: " +
      stats.usersSynced +
      " users, " +
      stats.videosSynced +
      " videos, " +
      stats.submissionsSynced +
      " submissions, " +
      stats.reviewsSynced +
      " reviews.";
    Logger.log(msg);
    return msg;
  } finally {
    lock.releaseLock();
  }
}

/** Deletes ALL existing tabs/sheets (including stale/old tabs) and creates clean formatted DeepMind tabs. */
function clearAllTabsAndReset() {
  const ss = openSheet_();
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    clearAllTabsAndReset_(ss);
    refreshAnalytics_(ss);
    Logger.log("All tabs and sheets cleared and reset to clean DeepMind schema.");
    return "All tabs cleared and reset cleanly.";
  } finally {
    lock.releaseLock();
  }
}

/** Backwards-compatible name for clearing all sheets cleanly in a single run. */
function clearAllData() {
  return clearAllTabsAndReset();
}

/** Initializes tabs, installs the 5-minute trigger, and captures all live DeepMind records. */
function setupDeepMind() {
  return clearAndSyncFromDeepMind();
}

/** Adds a helper menu inside Google Sheets for setting Script Properties and running syncs. */
function onOpen() {
  try {
    SpreadsheetApp.getUi()
      .createMenu("TRUSTGRID DeepMind")
      .addItem("1. Set API Shared Secret", "setApiSharedSecret")
      .addItem("2. Clear & Sync All From DeepMind", "setupDeepMind")
      .addItem("3. Capture Latest Without Clearing", "captureFromDeepMindOnly")
      .addToUi();
  } catch (e) {
    Logger.log("onOpen skipped outside spreadsheet UI: " + e);
  }
}

/** Interactive prompt (from Google Sheets menu) to save API_SHARED_SECRET in Script Properties. */
function setApiSharedSecret() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt(
    "Set TRUSTGRID DeepMind API_SHARED_SECRET",
    "Paste the exact GOOGLE_SHEETS_WEBHOOK_SECRET from DeepMind:",
    ui.ButtonSet.OK_CANCEL,
  );
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const val = String(res.getResponseText() || "").trim();
  if (!val) {
    ui.alert("Secret cannot be empty.");
    return;
  }
  PropertiesService.getScriptProperties().setProperty("API_SHARED_SECRET", val);
  ui.alert("Saved API_SHARED_SECRET. Now run '2. Clear & Sync All From DeepMind'.");
}

/** Backwards-compatible alias for setupDeepMind. */
function setupLoom() {
  return clearAndSyncFromDeepMind();
}

/** Background 5-minute refresh for WordPress pages & analytics. */
function updatePagesAndAnalytics() {
  const waiting = PropertiesService.getScriptProperties().getProperties();
  const pageKeys = Object.keys(waiting).filter((key) => key.indexOf(PAGE_WAITING) === 0);
  if (pageKeys.length === 0 && !waiting[ANALYTICS_WAITING]) return "Nothing has changed.";

  const cache = CacheService.getScriptCache();
  if (cache.get("DEEPMIND_UPDATE_RUNNING")) return "An update is already running.";
  cache.put("DEEPMIND_UPDATE_RUNNING", "1", 360);
  try {
    const ss = openSheet_();
    refreshAnalytics_(ss);
    finishMark_(ANALYTICS_WAITING, waiting[ANALYTICS_WAITING]);
    const summary = pageKeys.length > 0 ? trySyncPendingPages_(ss) : "No page needed a change.";
    Logger.log(summary);
    return summary;
  } finally {
    cache.remove("DEEPMIND_UPDATE_RUNNING");
  }
}

function sendDailyStatusReport() {
  const extra = PropertiesService.getScriptProperties().getProperty("REVIEWER_EMAILS") || "";
  return sendEmails_({
    to: DAILY_REPORT_EMAILS.concat(extra.toLowerCase().split(",")),
    subject: "TRUSTGRID DeepMind Daily Status Report",
    textBody: refreshAnalytics_(openSheet_())
      .map((metric) => metric[0] + ": " + metric[1])
      .join("\n"),
  });
}

/* --------------------------------------------------------------- DeepMind live pull & tab reset */

function appBaseUrl_() {
  const custom = PropertiesService.getScriptProperties().getProperty("DEEPMIND_APP_URL");
  return String(custom || DEEPMIND_APP_URL)
    .trim()
    .replace(/\/$/, "");
}

function pullFromDeepMind_(secret) {
  const url = appBaseUrl_() + "/api/admin/cms/sheets-export";
  const res = UrlFetchApp.fetch(url, {
    method: "get",
    headers: { "x-webhook-secret": secret },
    muteHttpExceptions: true,
  });
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code < 200 || code > 299) {
    throw new Error(
      "DeepMind export failed (HTTP " +
        code +
        "). Ensure DeepMind is deployed and API_SHARED_SECRET matches GOOGLE_SHEETS_WEBHOOK_SECRET. Response: " +
        text.slice(0, 300),
    );
  }
  const json = JSON.parse(text);
  if (!json || !Array.isArray(json.users)) {
    throw new Error("Unexpected response from DeepMind /api/admin/cms/sheets-export.");
  }
  return json;
}

function clearAllTabsAndReset_(ss) {
  // Google Sheets requires at least one sheet in the workbook at all times.
  const tmpName = "__deepmind_reset_tmp__";
  let tmp = ss.getSheetByName(tmpName);
  if (tmp) ss.deleteSheet(tmp);
  tmp = ss.insertSheet(tmpName);

  ss.getSheets().forEach((sheet) => {
    if (sheet.getName() !== tmpName) {
      ss.deleteSheet(sheet);
    }
  });

  Object.keys(TABS).forEach((name) => {
    createCleanTab_(ss, name);
  });

  ss.deleteSheet(tmp);

  const props = PropertiesService.getScriptProperties();
  Object.keys(props.getProperties())
    .filter((k) => k.indexOf(PAGE_WAITING) === 0 || k === ANALYTICS_WAITING)
    .forEach((k) => props.deleteProperty(k));

  SpreadsheetApp.flush();
}

function createCleanTab_(ss, name) {
  const headers = TABS[name];
  const sheet = ss.insertSheet(name);
  if (sheet.getMaxColumns() < headers.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  } else if (sheet.getMaxColumns() > headers.length) {
    sheet.deleteColumns(headers.length + 1, sheet.getMaxColumns() - headers.length);
  }
  const headerRange = sheet.getRange(1, 1, 1, headers.length);
  headerRange
    .setValues([headers])
    .setFontWeight("bold")
    .setBackground("#0f172a")
    .setFontColor("#ffffff");
  sheet.setFrozenRows(1);
  return sheet;
}

function ensureFiveMinuteTrigger_() {
  ScriptApp.getProjectTriggers()
    .filter((trigger) => trigger.getHandlerFunction() !== "sendDailyStatusReport")
    .forEach((trigger) => ScriptApp.deleteTrigger(trigger));
  ScriptApp.newTrigger("updatePagesAndAnalytics").timeBased().everyMinutes(5).create();
}

/* --------------------------------------------------------------- HTTP webhook handlers */

function doGet() {
  return reply_({
    synced: true,
    service: "trustgrid-deepmind",
    version: 13,
    tabs: Object.keys(TABS),
  });
}

function getConfiguredSecrets_() {
  const props = PropertiesService.getScriptProperties();
  return [
    props.getProperty("API_SHARED_SECRET"),
    props.getProperty("GOOGLE_SHEETS_WEBHOOK_SECRET"),
    props.getProperty("CENTRAL_SYNC_SECRET"),
  ]
    .map((s) => String(s || "").trim())
    .filter(Boolean);
}

function requirePrimarySecret_() {
  const secrets = getConfiguredSecrets_();
  if (secrets.length === 0) {
    throw new Error(
      "Missing API_SHARED_SECRET in Project Settings -> Script Properties (must match GOOGLE_SHEETS_WEBHOOK_SECRET in DeepMind). Open Project Settings (gear icon) -> Script Properties -> Add script property 'API_SHARED_SECRET', or use Sheet menu 'TRUSTGRID DeepMind -> 1. Set API Shared Secret'.",
    );
  }
  return secrets[0];
}

function isAuthorizedBody_(body) {
  const provided = String(body.apiSecret || body.secret || body.apiKey || "").trim();
  if (!provided) return false;
  return getConfiguredSecrets_().some((secret) => sameText_(provided, secret));
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const body = JSON.parse(e.postData.contents);
    if (!isAuthorizedBody_(body)) {
      return reply_({ synced: false, error: "UNAUTHORIZED" });
    }

    const entity = String(body.entity || "");
    const action = String(body.action || "");
    if (entity === "EmailDispatch") return reply_(sendEmails_(body.email || {}));

    lock.waitLock(25000);
    const ss = openSheet_();

    if (action === "bootstrap") {
      Object.keys(TABS).forEach((name) => getTab_(ss, name));
      refreshAnalytics_(ss);
      return reply_({ synced: true, version: 13, tabs: Object.keys(TABS) });
    }
    if (action === "clear_all_tabs") {
      clearAllTabsAndReset_(ss);
      refreshAnalytics_(ss);
      return reply_({ synced: true, version: 13, cleared: true, tabs: Object.keys(TABS) });
    }
    if (action === "list") {
      const tab = ss.getSheetByName(entity);
      const records = tab ? readRows_(tab) : [];
      return reply_({ synced: true, tab: entity, records: records });
    }

    let answer = { synced: true, version: 13 };
    if (action === "clear_non_admin_users") {
      answer = Object.assign(answer, clearNonAdminUsers_(ss));
    } else if (
      entity === "bulk" &&
      (action === "bulk_sync" || action === "reset_and_sync")
    ) {
      if (body.clearFirst === true || action === "reset_and_sync") {
        clearAllTabsAndReset_(ss);
      } else {
        Object.keys(TABS).forEach((name) => getTab_(ss, name));
      }
      answer = Object.assign(answer, handleBulkSync_(ss, body));
    } else if (entity === "user" && body.user) {
      if (action === "delete") deleteUser_(ss, body.user);
      else saveUser_(ss, body.user);
    } else if (entity === "video" && body.video) {
      if (action === "delete") deleteVideo_(ss, body.video);
      else {
        saveVideoRecord_(ss, body.video);
        saveVideo_(ss, videoFromApp_(body.video));
      }
    } else if (entity === "Videos" && body.record && action !== "delete") {
      saveVideoRecord_(ss, body.record);
      saveVideo_(ss, videoFromSubmission_(body.record));
    } else if (entity === "Submissions" && body.record && action !== "delete") {
      saveSubmissionRow_(ss, body.record);
      saveVideo_(ss, videoFromSubmission_(body.record));
    } else if (entity === "Reviews" && body.record && action !== "delete") {
      saveReviewRow_(ss, body.record);
    } else if (entity === "ActivityLogs" && body.record && action !== "delete") {
      saveActivity_(ss, body.record);
    } else {
      return reply_({ synced: true, skipped: true });
    }

    refreshAnalytics_(ss);
    return reply_(answer);
  } catch (err) {
    return reply_({ synced: false, error: "Request could not be processed: " + err });
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function handleBulkSync_(ss, body) {
  const users = Array.isArray(body.users) ? body.users : [];
  const videos = Array.isArray(body.videos) ? body.videos : [];
  const submissions = Array.isArray(body.submissions) ? body.submissions : [];
  const reviews = Array.isArray(body.reviews) ? body.reviews : [];
  const activityLogs = Array.isArray(body.activityLogs) ? body.activityLogs : [];

  const userRecords = users.map(mapAppUserToRow_);
  upsertBatch_(getTab_(ss, "Users"), ["user_id", "candidate_id", "email"], userRecords);
  userRecords.forEach((u) => {
    if (isStudent_(u) && !u.wordpress_page_id) markPage_(u.user_id);
  });

  const rawVideoRecords = videos.map(mapAppVideoToRecord_);
  upsertBatch_(getTab_(ss, "Videos"), ["video_id"], rawVideoRecords);

  const linkRecords = videos.map((v) => enrichVideoLink_(videoFromApp_(v)));
  const subLinkRecords = submissions.map((s) => enrichVideoLink_(videoFromSubmission_(s)));
  upsertBatch_(getTab_(ss, "VideoLinks"), ["video_id"], linkRecords.concat(subLinkRecords));

  const subRecords = submissions.map((s) =>
    Object.assign({}, s, { submission_id: String(s.submission_id || s.submissionId || s.video_id || "") }),
  );
  upsertBatch_(getTab_(ss, "Submissions"), ["submission_id"], subRecords);

  const revRecords = reviews.map((r) =>
    Object.assign({}, r, { review_id: String(r.review_id || r.id || "") }),
  );
  upsertBatch_(getTab_(ss, "Reviews"), ["review_id"], revRecords);

  const actRecords = activityLogs.map((l) =>
    Object.assign({}, l, { log_id: String(l.log_id || l.id || "") }),
  );
  upsertBatch_(getTab_(ss, "ActivityLogs"), ["log_id"], actRecords);

  return {
    usersSynced: users.length,
    videosSynced: videos.length,
    submissionsSynced: submissions.length,
    reviewsSynced: reviews.length,
    activitySynced: activityLogs.length,
  };
}

function reply_(data) {
  return ContentService.createTextOutput(
    JSON.stringify(Object.assign({ success: data.synced }, data)),
  ).setMimeType(ContentService.MimeType.JSON);
}

function sameText_(given, expected) {
  let difference = given.length ^ expected.length;
  for (let i = 0; i < expected.length; i++) {
    difference |= (given.charCodeAt(i) || 0) ^ expected.charCodeAt(i);
  }
  return difference === 0;
}

function sendEmails_(email) {
  const recipients = []
    .concat(email.to || [])
    .map((address) => String(address).trim())
    .filter(
      (address, i, all) =>
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address) && all.indexOf(address) === i,
    );
  const text = String(email.textBody || "");
  let sentCount = 0;
  let error = recipients.length > 0 ? "" : "No valid email address.";
  recipients.forEach((address) => {
    try {
      MailApp.sendEmail({
        to: address,
        subject: String(email.subject || "TRUSTGRID DeepMind Notification").replace(/[\r\n]+/g, " "),
        body: text,
        htmlBody: email.htmlBody || "<p>" + escapeHtml_(text).replace(/\n/g, "<br>") + "</p>",
      });
      sentCount++;
    } catch (err) {
      error = String(err);
    }
  });
  const result = { synced: sentCount > 0, sent: sentCount > 0, sentCount: sentCount };
  return error ? Object.assign(result, { error: error }) : result;
}

/* ------------------------------------------------------------------------- row mapping */

function mapAppUserToRow_(user) {
  const id = String(user.user_id || user.id || "");
  return {
    user_id: id,
    candidate_id: user.candidate_id || user.candidateId || "",
    full_name: user.full_name || user.name || "",
    email: cleanEmail_(user.email),
    phone: user.phone || "",
    date_of_birth: user.date_of_birth || user.dateOfBirth || "",
    year: user.year || "",
    semester: user.semester || "",
    application_number: user.application_number || user.applicationNumber || "",
    role: user.role || "student",
    account_status: user.account_status || user.accountStatus || "active",
    application_status: user.application_status || user.applicationStatus || "Registered",
    registration_date: user.registration_date || user.registrationDate || user.created_at || user.createdAt || "",
    assessment_taken: user.assessment_taken || user.assessmentTaken || "",
    completion_status: user.completion_status || user.completionStatus || "",
    completed_videos: user.completed_videos !== undefined ? user.completed_videos : user.completedVideos,
    completed_topics: user.completed_topics || user.completedTopics || "",
    approved_videos: user.approved_videos !== undefined ? user.approved_videos : user.approvedVideos,
    pending_videos: user.pending_videos !== undefined ? user.pending_videos : user.pendingVideos,
    rejected_videos: user.rejected_videos !== undefined ? user.rejected_videos : user.rejectedVideos,
    resubmission_videos:
      user.resubmission_videos !== undefined ? user.resubmission_videos : user.resubmissionVideos,
    video_1_link: user.video_1_link || user.video1Link || "",
    video_1_status: user.video_1_status || user.video1Status || "",
    video_2_link: user.video_2_link || user.video2Link || "",
    video_2_status: user.video_2_status || user.video2Status || "",
    video_3_link: user.video_3_link || user.video3Link || "",
    video_3_status: user.video_3_status || user.video3Status || "",
    video_4_link: user.video_4_link || user.video4Link || "",
    video_4_status: user.video_4_status || user.video4Status || "",
    video_5_link: user.video_5_link || user.video5Link || "",
    video_5_status: user.video_5_status || user.video5Status || "",
    all_video_links: user.all_video_links || user.allVideoLinks || "",
    wordpress_page_id: user.wordpress_page_id || user.wordpressPageId || "",
    wordpress_page_url: user.wordpress_page_url || user.wordpressPageUrl || "",
    portal_student_page_url:
      user.portal_student_page_url ||
      user.portalStudentPageUrl ||
      (id ? appBaseUrl_() + "/students/" + encodeURIComponent(id) : ""),
    updated_at: new Date().toISOString(),
  };
}

function saveUser_(ss, user) {
  const sheet = getTab_(ss, "Users");
  const rows = readRows_(sheet);
  const index = findUser_(rows, [user.user_id || user.id, user.candidate_id || user.candidateId], user.email);
  const mapped = mapAppUserToRow_(user);
  saveRow_(sheet, index, mapped);
  if (isStudent_(mapped) && !mapped.wordpress_page_id && !(rows[index] || {}).wordpress_page_id) {
    markPage_(mapped.user_id);
  }
}

function deleteUser_(ss, user) {
  deleteRows_(
    getTab_(ss, "Users"),
    (row) => findUser_([row], [user.user_id || user.id, user.candidate_id || user.candidateId], user.email) === 0,
  );
}

function clearNonAdminUsers_(ss) {
  const sheet = getTab_(ss, "Users");
  const removed = deleteRows_(sheet, (row) => String(row.role || "").toLowerCase() !== "super_admin");
  return { removedCount: removed, remainingCount: readRows_(sheet).length };
}

function findUser_(rows, ids, email) {
  const wanted = ids.filter(Boolean).map(String);
  const address = cleanEmail_(email);
  return rows.findIndex(
    (row) =>
      (row.user_id && wanted.indexOf(row.user_id) !== -1) ||
      (row.candidate_id && wanted.indexOf(row.candidate_id) !== -1) ||
      (address && cleanEmail_(row.email) === address),
  );
}

function isStudent_(user) {
  return Boolean(user.user_id) && !/admin|reviewer|moderator/i.test(String(user.role || ""));
}

/* ----------------------------------------------------------------------------- video & submission helpers */

function mapAppVideoToRecord_(video) {
  return {
    video_id: String(video.id || video.video_id || ""),
    owner_id: video.ownerId || video.owner_id || "",
    candidate_id: video.candidateId || video.candidate_id || "",
    author_name: video.authorName || video.author_name || "",
    author_email: cleanEmail_(video.authorEmail || video.author_email),
    author_phone: video.authorPhone || video.author_phone || "",
    application_number: video.applicationNumber || video.application_number || "",
    assignment_id: video.assignmentId || video.assignment_id || "",
    assignment_title: video.assignmentTitle || video.assignment_title || "",
    title: video.title || "",
    submission_method: video.submissionMethod || video.submission_method || "",
    duration: video.durationSec !== undefined ? video.durationSec : video.duration,
    video_link: video.videoLink || video.video_link || "",
    portal_video_url:
      video.portalVideoUrl || video.portal_video_url || video.videoUrl || video.playbackUrl || "",
    cms_url: video.cmsUrl || video.cms_url || "",
    cms_media_url: video.cmsMediaUrl || video.cms_media_url || "",
    cms_sync_status: video.cmsSyncStatus || video.cms_sync_status || "",
    review_status: video.reviewStatus || video.review_status || "",
    reviewer_id: video.reviewerId || video.reviewer_id || "",
    review_date: video.reviewDate || video.review_date || "",
    review_comments: video.reviewComments || video.review_comments || "",
    rejection_reason: video.rejectionReason || video.rejection_reason || "",
    resubmission_count:
      video.resubmissionCount !== undefined ? video.resubmissionCount : video.resubmission_count,
    created_at: video.createdAt || video.created_at || "",
    updated_at: video.updatedAt || new Date().toISOString(),
  };
}

function videoFromApp_(video) {
  return {
    video_id: video.id || video.video_id,
    submission_id: video.submissionId || video.submission_id || video.id || video.video_id,
    student_id: video.ownerId || video.owner_id,
    candidate_id: video.candidateId || video.candidate_id,
    student_name: video.authorName || video.author_name,
    student_email: video.authorEmail || video.author_email,
    student_phone: video.authorPhone || video.author_phone,
    topic_id: video.assignmentId || video.assignment_id,
    topic_title: video.assignmentTitle || video.assignment_title || video.title,
    video_link: video.videoLink || video.video_link,
    cms_media_url: video.cmsMediaUrl || video.cms_media_url,
    cms_post_url: video.cmsUrl || video.cms_url,
    portal_video_url:
      video.portalVideoUrl || video.portal_video_url || video.videoUrl || video.playbackUrl,
    admin_review_url: video.adminReviewUrl || video.admin_review_url,
    submission_method: video.submissionMethod || video.submission_method,
    duration_seconds: video.durationSec !== undefined ? video.durationSec : video.duration_seconds,
    review_status: video.reviewStatus || video.review_status,
    reviewer_id: video.reviewerId || video.reviewer_id,
    review_date: video.reviewDate || video.review_date,
    review_comments: video.reviewComments || video.review_comments,
    rejection_reason: video.rejectionReason || video.rejection_reason,
    resubmission_count: video.resubmissionCount,
    submitted_at: video.createdAt || video.submitted_at,
  };
}

function videoFromSubmission_(record) {
  return Object.assign({}, record, {
    video_id: record.video_id || record.videoId,
    submission_id: record.submission_id || record.submissionId || record.video_id || record.videoId,
    topic_id: record.topic_id || record.assignmentId,
    topic_title: record.topic_title || record.title || record.assignmentTitle,
    cms_post_url: record.cms_url || record.cms_post_url,
    submitted_at: record.upload_timestamp || record.created_at || record.submitted_at,
  });
}

function enrichVideoLink_(video) {
  const saved = Object.assign({}, video, {
    video_id: String(video.video_id || ""),
    submission_id: String(video.submission_id || video.video_id || ""),
    video_number: videoNumber_(video.topic_id, video.topic_title),
    updated_at: new Date().toISOString(),
  });
  saved.video_link = bestVideoLink_(saved);
  return saved;
}

function saveVideoRecord_(ss, video) {
  const mapped = mapAppVideoToRecord_(video);
  if (!mapped.video_id) return;
  const sheet = getTab_(ss, "Videos");
  const rows = readRows_(sheet);
  const index = rows.findIndex((row) => row.video_id === mapped.video_id);
  saveRow_(sheet, index, mapped);
}

function saveSubmissionRow_(ss, sub) {
  const id = String(sub.submission_id || sub.submissionId || sub.video_id || "");
  if (!id) return;
  const sheet = getTab_(ss, "Submissions");
  const rows = readRows_(sheet);
  const index = rows.findIndex((row) => row.submission_id === id);
  saveRow_(sheet, index, Object.assign({}, sub, { submission_id: id }));
}

function saveReviewRow_(ss, rev) {
  const id = String(rev.review_id || rev.id || "");
  if (!id) return;
  const sheet = getTab_(ss, "Reviews");
  const rows = readRows_(sheet);
  const index = rows.findIndex((row) => row.review_id === id);
  saveRow_(sheet, index, Object.assign({}, rev, { review_id: id }));
}

function saveVideo_(ss, video) {
  if (!video.video_id) return;
  const sheet = getTab_(ss, "VideoLinks");
  const rows = readRows_(sheet);
  const index = rows.findIndex((row) => row.video_id === String(video.video_id));
  const existing = rows[index] || {};
  const webUrl = (name) => (isWebUrl_(video[name]) ? video[name] : existing[name]);

  const saved = Object.assign({}, video, {
    submission_id: video.submission_id || existing.submission_id || video.video_id,
    video_number: videoNumber_(
      video.topic_id || existing.topic_id,
      video.topic_title || existing.topic_title,
    ),
    video_link: webUrl("video_link"),
    cms_media_url: webUrl("cms_media_url"),
    cms_post_url: webUrl("cms_post_url"),
    portal_video_url: webUrl("portal_video_url"),
    admin_review_url: webUrl("admin_review_url"),
    updated_at: new Date().toISOString(),
  });
  saved.video_link = bestVideoLink_(saved);
  saveRow_(sheet, index, saved);
  markPageOfVideo_(ss, saved);
}

function deleteVideo_(ss, video) {
  const id = String(video.id || video.video_id || "");
  deleteRows_(getTab_(ss, "VideoLinks"), (row) => row.video_id === id);
  deleteRows_(getTab_(ss, "Videos"), (row) => row.video_id === id);
  markPageOfVideo_(ss, videoFromApp_(video), id);
}

function markPageOfVideo_(ss, video, deletedVideoId) {
  const users = readRows_(getTab_(ss, "Users"));
  const owner =
    users[findUser_(users, [video.student_id, video.candidate_id], video.student_email)];
  if (owner && isStudent_(owner)) markPage_(owner.user_id, deletedVideoId);
}

function bestVideoLink_(video) {
  return (
    [
      video.cms_media_url,
      video.video_link,
      video.portal_video_url,
      video.video_id ? appBaseUrl_() + "/videos/" + encodeURIComponent(video.video_id) : "",
    ].find(
      (url) =>
        isWebUrl_(url) &&
        url !== video.cms_post_url &&
        url.indexOf("/" + WP_PARENT_SLUG + "/") === -1,
    ) || ""
  );
}

function videoNumber_(topicId, title) {
  const text = (String(topicId || "") + " " + String(title || "")).toLowerCase();
  const written = text.match(/(?:assignment|video)[-_ ]?([1-5])\b/);
  if (written) return Number(written[1]);
  const topics = [
    /personal introduction|personal intro/,
    /technical|academic problem|problem & solution/,
    /adversity|resilience/,
    /career vision/,
    /social cause|tech-driven|social impact/,
  ];
  return topics.findIndex((topic) => topic.test(text)) + 1 || "";
}

function currentVideos_(rows) {
  const sorted = rows
    .filter((row) => row.video_id)
    .sort((a, b) => String(a.submitted_at || "").localeCompare(String(b.submitted_at || "")));
  const newest = {};
  sorted.forEach((row) => {
    newest[row.submission_id || row.video_id] = row.video_id;
  });
  return sorted.filter((row) => newest[row.submission_id || row.video_id] === row.video_id);
}

function videosOf_(student, rows) {
  return rows.filter(
    (row) => findUser_([student], [row.student_id, row.candidate_id], row.student_email) === 0,
  );
}

/* ---------------------------------------------------------- activity, IP address, analytics */

function saveActivity_(ss, record) {
  const id = String(record.log_id || record.id || "");
  if (!id) return;
  const sheet = getTab_(ss, "ActivityLogs");
  const column = headersOf_(sheet).indexOf("log_id") + 1;
  const count = sheet.getLastRow() - 1;
  const ids = count > 0 ? sheet.getRange(2, column, count, 1).getValues() : [];
  if (!ids.some((row) => String(row[0]) === id)) {
    saveRow_(sheet, -1, Object.assign({}, record, { log_id: id }));
  }
}

/** Immediately reconciles Users (5 video links, statuses, completed topics, completion status), VideoLinks IPs, and Analytics tab. */
function refreshAnalytics_(ss) {
  const userSheet = getTab_(ss, "Users");
  const videoSheet = getTab_(ss, "VideoLinks");
  const users = readRows_(userSheet);
  const videos = readRows_(videoSheet);
  const students = users.filter(isStudent_);
  const current = currentVideos_(videos);
  const activity = readRows_(getTab_(ss, "ActivityLogs"))
    .filter((log) => !log.result || log.result === "success")
    .sort((a, b) => String(a.timestamp || "").localeCompare(String(b.timestamp || "")));

  const timeZone = ss.getSpreadsheetTimeZone();
  const day = (value) => {
    const date = new Date(value);
    return isNaN(date.getTime()) ? "" : Utilities.formatDate(date, timeZone, "yyyy-MM-dd");
  };
  const today = day(new Date());

  const uploadAddress = {};
  activity
    .filter((log) => /^(submission\.(created|resubmitted)|video\.upload)/.test(String(log.action)))
    .forEach((log) => {
      uploadAddress[log.entity_id] = knownAddress_(log.ip_address);
    });
  videos.forEach((video) => {
    video.ip_address =
      video.ip_address || uploadAddress[video.video_id] || uploadAddress[video.submission_id];
  });

  const studentByKey = {};
  students.forEach((student) => {
    [student.user_id, student.candidate_id, cleanEmail_(student.email)]
      .filter(Boolean)
      .forEach((key) => {
        studentByKey[key] = student;
      });
  });
  const activeToday = {};
  const addresses = {};
  activity.forEach((log) => {
    const student = studentByKey[log.user_id] || studentByKey[cleanEmail_(log.actor_email)];
    if (!student) return;
    const address = knownAddress_(log.ip_address);
    if (address) {
      student.ip_address = address;
      addresses[address] = true;
    }
    student.last_activity_at = log.timestamp;
    if (day(log.timestamp) === today) activeToday[student.user_id] = true;
  });

  users.forEach((u) => {
    if (!isStudent_(u)) return;
    const bySlot = {};
    videosOf_(u, current).forEach((video) => {
      const n = Number(video.video_number) || videoNumber_(video.topic_id, video.topic_title);
      if (n >= 1 && n <= 5) bySlot[n] = video;
    });

    const completedTopics = [];
    const linkLines = [];
    let completedCount = 0;
    let approved = 0;
    let pending = 0;
    let rejected = 0;
    let resubmit = 0;

    TOPIC_DEFINITIONS.forEach((topic) => {
      const vid = bySlot[topic.number];
      if (!vid) {
        if (!u["video_" + topic.number + "_status"]) {
          u["video_" + topic.number + "_status"] = "Not Submitted";
        }
        return;
      }
      const link = bestVideoLink_(vid);
      const status = vid.review_status || "Submitted";
      u["video_" + topic.number + "_link"] = link;
      u["video_" + topic.number + "_status"] = status;
      completedCount++;
      completedTopics.push(topic.number + ". " + topic.shortTitle);
      linkLines.push("Video " + topic.number + " (" + topic.shortTitle + ") [" + status + "]: " + link);

      if (/^approved$/i.test(status)) approved++;
      else if (/^rejected$/i.test(status)) rejected++;
      else if (/^(reupload|resubmission) required$/i.test(status)) resubmit++;
      else pending++;
    });

    if (completedCount > 0 || !u.completed_videos) {
      u.completed_videos = completedCount;
      u.assessment_taken = completedCount > 0 ? "Yes" : "No";
      u.completion_status =
        completedCount >= 5
          ? "Completed (5/5)"
          : completedCount > 0
            ? "In Progress (" + completedCount + "/5)"
            : "Not Started (0/5)";
      u.completed_topics = completedTopics.join(", ");
      u.approved_videos = approved;
      u.pending_videos = pending;
      u.rejected_videos = rejected;
      u.resubmission_videos = resubmit;
      u.all_video_links = linkLines.join("\n");
    }
    if (!u.portal_student_page_url && u.user_id) {
      u.portal_student_page_url = appBaseUrl_() + "/students/" + encodeURIComponent(u.user_id);
    }
  });

  writeColumns_(userSheet, users, [
    "assessment_taken",
    "completion_status",
    "completed_videos",
    "completed_topics",
    "approved_videos",
    "pending_videos",
    "rejected_videos",
    "resubmission_videos",
    "video_1_link",
    "video_1_status",
    "video_2_link",
    "video_2_status",
    "video_3_link",
    "video_3_status",
    "video_4_link",
    "video_4_status",
    "video_5_link",
    "video_5_status",
    "all_video_links",
    "portal_student_page_url",
    "ip_address",
    "last_activity_at",
  ]);
  writeColumns_(videoSheet, videos, ["ip_address"]);

  const studentsWith = (test) => students.filter(test).length;
  const videosWith = (test) => current.filter(test).length;
  const approvedTotal = videosWith((video) => /^approved$/i.test(video.review_status));
  const rejectedTotal = videosWith((video) => /^rejected$/i.test(video.review_status));
  const againTotal = videosWith((v) => /^(reupload|resubmission) required$/i.test(v.review_status));
  const seconds = current.reduce((sum, video) => sum + (Number(video.duration_seconds) || 0), 0);
  const metrics = [
    ["Registered candidates", students.length],
    ["Candidates who took assessment (1+ video)", studentsWith((s) => Number(s.completed_videos) > 0)],
    ["Candidates completed all 5 videos", studentsWith((s) => Number(s.completed_videos) >= 5)],
    [
      "Candidates in progress (1-4 videos)",
      studentsWith((s) => Number(s.completed_videos) > 0 && Number(s.completed_videos) < 5),
    ],
    ["Candidates not started (0 videos)", studentsWith((s) => Number(s.completed_videos) === 0)],
    ["Candidates active today", Object.keys(activeToday).length],
    ["Candidates with WordPress 5-video page", studentsWith((s) => isWebUrl_(s.wordpress_page_url))],
    ["Unique candidate IP addresses", Object.keys(addresses).length],
    ["Total videos submitted", current.length],
    ["Videos submitted today", videosWith((video) => day(video.submitted_at) === today)],
    ["Videos approved", approvedTotal],
    ["Videos rejected", rejectedTotal],
    ["Videos needing reupload", againTotal],
    ["Videos pending review", current.length - approvedTotal - rejectedTotal - againTotal],
    ["Average video duration (seconds)", Math.round(seconds / (current.length || 1))],
  ].concat(
    [1, 2, 3, 4, 5].map((n) => [
      "Candidates completed Video " + n + " (" + TOPIC_DEFINITIONS[n - 1].shortTitle + ")",
      studentsWith((s) => Boolean(s["video_" + n + "_link"])),
    ]),
  );

  const now = new Date().toISOString();
  const analyticsSheet = getTab_(ss, "Analytics");
  if (analyticsSheet.getLastRow() > 1) {
    analyticsSheet.getRange(2, 1, analyticsSheet.getLastRow() - 1, 3).clearContent();
  }
  analyticsSheet
    .getRange(2, 1, metrics.length, 3)
    .setValues(metrics.map((metric) => metric.concat(safeCell_(now))));
  SpreadsheetApp.flush();
  return metrics;
}

function knownAddress_(address) {
  return address === "127.0.0.1" ? "" : address;
}

/* ------------------------------------------------- WordPress: public per-student 5-video page */

function trySyncPendingPages_(ss) {
  const props = PropertiesService.getScriptProperties();
  const wpUser = String(props.getProperty("CMS_WORDPRESS_USERNAME") || "").trim();
  const wpPass = String(props.getProperty("CMS_WORDPRESS_APP_PASSWORD") || "").trim();
  if (!wpUser || !wpPass) {
    return "WordPress Script Properties omitted; skipped optional WP page push.";
  }
  const waiting = props.getProperties();
  const pageKeys = Object.keys(waiting).filter((key) => key.indexOf(PAGE_WAITING) === 0);
  if (pageKeys.length === 0) return "No pending WP pages.";
  return updatePages_(ss, pageKeys, waiting);
}

function updatePages_(ss, pageKeys, waiting) {
  const stopAt = Date.now() + 3.5 * 60 * 1000;
  const wordpress = wordPressLogin_();
  const parentId = parentPageId_(wordpress);
  const users = readRows_(getTab_(ss, "Users"));
  const videos = readRows_(getTab_(ss, "VideoLinks"));
  let ready = 0;
  let failed = 0;
  let next = 0;

  for (; next < pageKeys.length && Date.now() < stopAt; next++) {
    const key = pageKeys[next];
    const userId = key.slice(PAGE_WAITING.length);
    const student = users.find((user) => user.user_id === userId && isStudent_(user));
    try {
      if (student) {
        const deletedIds = String(waiting[key] || "").split(",").slice(1);
        savePageLink_(ss, student, syncPage_(wordpress, parentId, student, videos, deletedIds));
        ready++;
      }
      finishMark_(key, waiting[key]);
    } catch (err) {
      if (err.loginRefused) throw err;
      failed++;
      Logger.log("Page not updated for user " + userId + ": " + err);
    }
  }
  return (
    "Pages ready: " +
    ready +
    ". Failed: " +
    failed +
    ". Left: " +
    (pageKeys.length - next) +
    "."
  );
}

function markPage_(userId, deletedVideoId) {
  const properties = PropertiesService.getScriptProperties();
  const key = PAGE_WAITING + userId;
  const deletedIds = String(properties.getProperty(key) || "")
    .split(",")
    .slice(1);
  if (deletedVideoId) deletedIds.push(deletedVideoId);
  properties.setProperty(key, [Date.now()].concat(deletedIds).join(","));
}

function markAnalytics_() {
  PropertiesService.getScriptProperties().setProperty(ANALYTICS_WAITING, String(Date.now()));
}

function finishMark_(key, value) {
  const properties = PropertiesService.getScriptProperties();
  if (value && properties.getProperty(key) === value) properties.deleteProperty(key);
}

function wordPressLogin_() {
  const properties = PropertiesService.getScriptProperties();
  const name = String(properties.getProperty("CMS_WORDPRESS_USERNAME") || "").trim();
  const password = String(properties.getProperty("CMS_WORDPRESS_APP_PASSWORD") || "");
  const login = name + ":" + password.replace(/\s/g, "");
  return {
    pages: WORDPRESS_URL + "/wp-json/wp/v2/pages",
    authorization: "Basic " + Utilities.base64Encode(login, Utilities.Charset.UTF_8),
  };
}

function callWordPress_(wordpress, method, path, body) {
  const options = {
    method: method,
    headers: { Authorization: wordpress.authorization },
    muteHttpExceptions: true,
  };
  if (body) {
    options.contentType = "application/json";
    options.payload = JSON.stringify(body);
  }
  const response = UrlFetchApp.fetch(wordpress.pages + path, options);
  const status = response.getResponseCode();
  if (status === 404) return null;
  if (status === 401 || status === 403) {
    const refused = new Error(
      "WordPress refused the login. Check CMS_WORDPRESS_USERNAME and " +
        "CMS_WORDPRESS_APP_PASSWORD in Script Properties.",
    );
    refused.loginRefused = true;
    throw refused;
  }
  if (status < 200 || status > 299) throw new Error("WordPress answered with HTTP " + status + ".");
  return JSON.parse(response.getContentText());
}

function parentPageId_(wordpress) {
  const found = callWordPress_(
    wordpress,
    "get",
    "?slug=" + WP_PARENT_SLUG + "&status=any&context=edit&_fields=id,status",
  );
  if (found && found[0]) {
    if (found[0].status !== "publish") {
      callWordPress_(wordpress, "post", "/" + found[0].id, { status: "publish" });
    }
    return found[0].id;
  }
  const created = callWordPress_(wordpress, "post", "", {
    title: "Student Video Assessment",
    slug: WP_PARENT_SLUG,
    status: "publish",
    content: "<p>Dedicated per-candidate assessment workspace managed by TRUSTGRID DeepMind.</p>",
    comment_status: "closed",
    ping_status: "closed",
  });
  if (!created || !created.id) throw new Error("WordPress did not create the main page.");
  return created.id;
}

function syncPage_(wordpress, parentId, student, allVideos, deletedIds) {
  const rows = videosOf_(student, allVideos);
  const current = currentVideos_(rows);
  const goneIds = rows
    .filter((row) => current.indexOf(row) === -1)
    .map((row) => row.video_id)
    .concat(deletedIds);

  let page = findPage_(wordpress, parentId, student);
  if (page) {
    const before = (page.content && page.content.raw) || "";
    const content = pageContent_(before, current, goneIds);
    const needsPublish = page.status !== "publish";
    if (content !== before || needsPublish) {
      page = callWordPress_(wordpress, "post", "/" + page.id, {
        status: "publish",
        content: content,
      });
    }
  } else {
    const id = student.application_number || student.candidate_id || student.user_id;
    page = callWordPress_(wordpress, "post", "", {
      title: "Student " + id + " – " + (student.full_name || "Candidate"),
      slug: pageSlug_(id),
      status: "publish",
      parent: parentId,
      content: pageContent_(newPageContent_(student, id), current, goneIds),
      comment_status: "closed",
      ping_status: "closed",
    });
  }
  if (!page || !page.id || !page.link) throw new Error("WordPress did not save the page.");
  return page;
}

function findPage_(wordpress, parentId, student) {
  const fields = "context=edit&_fields=id,link,slug,status,content";
  const savedId = student.wordpress_page_id;
  if (/^\d+$/.test(savedId) && savedId !== String(parentId)) {
    const saved = callWordPress_(wordpress, "get", "/" + savedId + "?" + fields);
    if (saved && saved.id && saved.status !== "trash") return saved;
  }
  const slugs = [student.application_number, student.candidate_id, student.user_id]
    .filter(Boolean)
    .map(pageSlug_);
  const pages =
    callWordPress_(wordpress, "get", "?slug=" + slugs.join("%2C") + "&status=any&" + fields) || [];
  return pages.sort((a, b) => slugs.indexOf(a.slug) - slugs.indexOf(b.slug))[0];
}

function pageSlug_(id) {
  return ("student-" + id)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/-$/, "");
}

function newPageContent_(student, id) {
  const item = (label, value) =>
    value ? "<li><strong>" + label + ":</strong> " + escapeHtml_(value) + "</li>" : "";
  return [
    "<!-- trustgrid-student-profile:start -->",
    '<section class="trustgrid-student-profile" data-candidate-id="' + escapeHtml_(id) + '">',
    "<h2>Candidate Profile</h2>",
    "<ul>",
    item("Candidate ID", id),
    item("Candidate Name", student.full_name),
    item("Academic Year", student.year),
    item("Semester", student.semester),
    item("Registration Date", String(student.registration_date || "").slice(0, 10)),
    item("Registration Status", "Active"),
    item("Assessment Status", "Registered"),
    "</ul>",
    "</section>",
    "<!-- trustgrid-student-profile:end -->",
  ]
    .filter(Boolean)
    .join("\n");
}

function pageContent_(content, videos, goneIds) {
  const blocks = [];
  const pattern =
    /<!-- trustgrid-video-item:start:([^>\s]+) -->[\s\S]*?<!-- trustgrid-video-item:end:\1 -->/g;
  let match;
  while ((match = pattern.exec(content)) !== null) {
    const order = match[0].match(/data-assignment-order="(\d+)"/);
    if (goneIds.indexOf(match[1]) === -1) {
      blocks.push({ id: match[1], order: order ? Number(order[1]) : 99, html: match[0] });
    }
  }
  videos.forEach((video) => {
    const order = Number(video.video_number) || 99;
    const onPage = blocks.find((block) => block.id === video.video_id);
    const html = videoBlock_(video, order, onPage ? onPage.html : "");
    if (onPage) Object.assign(onPage, { order: order, html: html });
    else blocks.push({ id: video.video_id, order: order, html: html });
  });
  blocks.sort((a, b) => a.order - b.order);

  const slotSections = TOPIC_DEFINITIONS.map((topic) => {
    const matching = blocks.filter((block) => block.order === topic.number);
    if (matching.length > 0) return matching.map((b) => b.html).join("\n");
    return (
      '<section class="trustgrid-video-assessment trustgrid-video-pending" data-assignment-order="' +
      topic.number +
      '"><h3>Video ' +
      topic.number +
      " – " +
      escapeHtml_(topic.title) +
      '</h3><p><strong>Status:</strong> Not Submitted Yet</p></section>'
    );
  });
  const extras = blocks.filter((b) => b.order > 5).map((b) => b.html);

  const section = [WP_VIDEOS_MARKER, "<h2>Five-Video Assessment</h2>"]
    .concat(slotSections)
    .concat(extras)
    .join("\n");
  const completedCount = TOPIC_DEFINITIONS.filter((t) =>
    blocks.some((b) => b.order === t.number),
  ).length;
  const status =
    completedCount === 0
      ? "Registered"
      : (completedCount >= 5 ? "Completed" : "In Progress") + " (" + completedCount + "/5 videos)";

  const start = content.indexOf(WP_VIDEOS_MARKER);
  const following = [WP_ASSIGNMENTS_MARKER, WP_EVALUATION_MARKER]
    .map((marker) => content.indexOf(marker, Math.max(start, 0)))
    .filter((index) => index !== -1);
  const end = Math.min.apply(null, following.concat(content.length));
  const head = content
    .slice(0, start === -1 ? end : start)
    .trim()
    .replace(/(<li><strong>Assessment Status:<\/strong> )[^<]*/, "$1" + status);
  return [head, section, content.slice(end).trim()].filter(Boolean).join("\n\n");
}

function videoBlock_(video, order, onPageHtml) {
  const title = video.topic_title || "Video";
  const heading =
    order <= 5 && !/^video\s+\d+/i.test(title) ? "Video " + order + " – " + title : title;
  const status =
    "<strong>Review Status:</strong> " + escapeHtml_(video.review_status || "Pending Review");

  const onPageFile = (onPageHtml.match(/<video\b[^>]*\ssrc="([^"]+)"/) || [])[1];
  const file = escapeHtml_(video.cms_media_url) || onPageFile;
  const link = file || escapeHtml_(bestVideoLink_(video));

  if (onPageHtml.indexOf(status) !== -1 && onPageHtml.indexOf(link) !== -1) return onPageHtml;

  const seconds = Math.round(Number(video.duration_seconds) || 0);
  const length = Math.floor(seconds / 60) + ":" + ("0" + (seconds % 60)).slice(-2);
  return [
    "<!-- trustgrid-video-item:start:" + video.video_id + " -->",
    '<section class="trustgrid-video-assessment" data-submission-id="' +
      escapeHtml_(video.video_id) +
      '" data-assignment-id="' +
      escapeHtml_(video.topic_id) +
      '" data-assignment-order="' +
      order +
      '">',
    "<h3>" + escapeHtml_(heading) + "</h3>",
    "<p><strong>Submitted:</strong> " +
      escapeHtml_(video.submitted_at) +
      " | <strong>Duration:</strong> " +
      (seconds > 0 ? length : "Pending") +
      " | " +
      status +
      "</p>",
    file
      ? '<figure class="wp-block-video"><video controls playsinline preload="metadata" ' +
        'style="width:100%;max-width:720px;border-radius:10px;background:#0f172a;" src="' +
        file +
        '"></video></figure>'
      : "",
    '<p><strong>Video link:</strong> <a href="' + link + '">' + link + "</a></p>",
    "</section>",
    "<!-- trustgrid-video-item:end:" + video.video_id + " -->",
  ]
    .filter(Boolean)
    .join("\n");
}

function savePageLink_(ss, student, page) {
  const id = String(page.id);
  if (student.wordpress_page_id === id && student.wordpress_page_url === page.link) return;
  const sheet = getTab_(ss, "Users");
  const index = readRows_(sheet).findIndex((row) => row.user_id === student.user_id);
  if (index === -1) return;
  saveRow_(sheet, index, { wordpress_page_id: id, wordpress_page_url: page.link });
  SpreadsheetApp.flush();
}

/* ------------------------------------------------------------------------------ fast batch & sheet tools */

function openSheet_() {
  const id = PropertiesService.getScriptProperties().getProperty("SPREADSHEET_ID");
  return SpreadsheetApp.openById(id || SPREADSHEET_ID);
}

function getTab_(ss, name) {
  const existing = ss.getSheetByName(name);
  if (!existing) return createCleanTab_(ss, name);
  const headers = headersOf_(existing);
  const missing = TABS[name].filter((header) => headers.indexOf(header) === -1);
  if (missing.length > 0) {
    const extraColumns = headers.length + missing.length - existing.getMaxColumns();
    if (extraColumns > 0) existing.insertColumnsAfter(existing.getMaxColumns(), extraColumns);
    existing
      .getRange(1, headers.length + 1, 1, missing.length)
      .setValues([missing])
      .setFontWeight("bold")
      .setBackground("#0f172a")
      .setFontColor("#ffffff");
    existing.setFrozenRows(1);
  }
  return existing;
}

function headersOf_(sheet) {
  const headers = sheet
    .getRange(1, 1, 1, Math.max(sheet.getLastColumn(), 1))
    .getDisplayValues()[0];
  while (headers.length > 0 && !headers[headers.length - 1]) headers.pop();
  return headers;
}

function readRows_(sheet) {
  const headers = headersOf_(sheet);
  if (sheet.getLastRow() < 2) return [];
  const timeZone = sheet.getParent().getSpreadsheetTimeZone();
  const asText = (value) =>
    Object.prototype.toString.call(value) === "[object Date]"
      ? Utilities.formatDate(value, timeZone, "yyyy-MM-dd'T'HH:mm:ss").replace("T00:00:00", "")
      : String(value === undefined || value === null ? "" : value);
  return sheet
    .getDataRange()
    .getValues()
    .slice(1)
    .map((values) => {
      const row = {};
      headers.forEach((header, i) => {
        row[header] = asText(values[i]);
      });
      return row;
    });
}

function upsertBatch_(sheet, idColumns, records) {
  if (!records || records.length === 0) return;
  const headers = headersOf_(sheet);
  const existing = readRows_(sheet);
  const merged = existing.slice();

  records.forEach((incoming) => {
    const idx = merged.findIndex((row) =>
      idColumns.some((col) => {
        const a = String(row[col] || "").trim().toLowerCase();
        const b = String(incoming[col] || "").trim().toLowerCase();
        return Boolean(a && b && a === b);
      }),
    );
    if (idx === -1) {
      merged.push(incoming);
    } else {
      const current = merged[idx];
      const next = Object.assign({}, current);
      Object.keys(incoming).forEach((k) => {
        const v = incoming[k];
        if (v !== undefined && v !== null && v !== "") next[k] = v;
      });
      merged[idx] = next;
    }
  });

  if (merged.length === 0) return;
  const matrix = merged.map((row) => headers.map((h) => safeCell_(row[h])));
  if (sheet.getLastRow() > 1) {
    sheet.getRange(2, 1, sheet.getLastRow() - 1, headers.length).clearContent();
  }
  sheet.getRange(2, 1, matrix.length, headers.length).setValues(matrix);
}

function saveRow_(sheet, index, record) {
  const headers = headersOf_(sheet);
  const range = index === -1 ? null : sheet.getRange(index + 2, 1, 1, headers.length);
  const before = range ? range.getValues()[0] : [];
  const values = headers.map((header, i) => {
    const value = record[header];
    return safeCell_(value === undefined || value === null || value === "" ? before[i] : value);
  });
  if (range) range.setValues([values]);
  else sheet.appendRow(values);
}

function writeColumns_(sheet, rows, names) {
  if (rows.length === 0) return;
  const headers = headersOf_(sheet);
  names.forEach((name) => {
    const colIndex = headers.indexOf(name);
    if (colIndex === -1) return;
    sheet
      .getRange(2, colIndex + 1, rows.length, 1)
      .setValues(rows.map((row) => [safeCell_(row[name])]));
  });
}

function deleteRows_(sheet, test) {
  const rows = readRows_(sheet);
  let removed = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (!test(rows[i])) continue;
    if (sheet.getMaxRows() <= 2) sheet.insertRowAfter(sheet.getMaxRows());
    sheet.deleteRow(i + 2);
    removed++;
  }
  return removed;
}

function safeCell_(value) {
  if (value === undefined || value === null) return "";
  return typeof value === "string" && /^\s*[=+\-@\d]/.test(value) ? "'" + value : value;
}

function cleanEmail_(email) {
  return String(email || "")
    .trim()
    .toLowerCase();
}

function isWebUrl_(value) {
  return /^https?:\/\//i.test(String(value || ""));
}

function escapeHtml_(value) {
  return String(value || "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char],
  );
}
