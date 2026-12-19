import { fetchWithTimeout } from "./background";
import type { VideoRecord } from "./types";
import { findUserById, updateRegisteredUser, type SafeUserProfile } from "./users";

type WordPressMedia = {
  id: number;
  source_url: string;
  link?: string;
};

type WordPressPage = {
  id: number;
  link: string;
  slug?: string;
  status?: string;
  parent?: number;
  content?: { raw?: string; rendered?: string };
};

export type WordPressSyncResult = {
  synced: boolean;
  cmsEntryId?: string | undefined;
  cmsUrl?: string | undefined;
  cmsMediaId?: string | undefined;
  cmsMediaUrl?: string | undefined;
  reason?: string | undefined;
};

type WordPressConfig = {
  origin: string;
  apiUrl: string;
  pagesApiUrl: string;
  mediaApiUrl: string;
  meApiUrl: string;
  parentSlug: string;
  parentTitle: string;
  username: string;
  rawPassword: string;
  authorization: string;
  appUrl: string;
  uploadMedia: boolean;
  pageStatus: "publish" | "private";
  webhookUrl: string;
  webhookSecret: string;
};

function isSameWordPressOrigin(url: string | undefined, expectedOrigin: string): boolean {
  if (!url || !/^https?:\/\//i.test(url)) return false;
  try {
    return new URL(url).origin === expectedOrigin;
  } catch {
    return false;
  }
}

export function isVideoSyncedToCurrentWordPress(video: {
  cmsMediaId?: string | undefined;
  cmsMediaUrl?: string | undefined;
}): boolean {
  const rawUrl = process.env["CMS_WORDPRESS_URL"]?.trim();
  if (!video.cmsMediaId) return false;
  if (!rawUrl || !video.cmsMediaUrl) return true;
  try {
    return isSameWordPressOrigin(video.cmsMediaUrl, new URL(rawUrl).origin);
  } catch {
    return true;
  }
}

export function resolveWordPressPageStatus(): "publish" | "private" {
  const raw = process.env["CMS_WORDPRESS_PAGE_STATUS"]?.trim().toLowerCase();
  return raw === "private" ? "private" : "publish";
}

function getWordPressConfig(): WordPressConfig | null {
  const cmsUrl = process.env["CMS_WORDPRESS_URL"]?.trim();
  const username = process.env["CMS_WORDPRESS_USERNAME"]?.trim();
  const appPassword = process.env["CMS_WORDPRESS_APP_PASSWORD"]?.trim();
  if (!cmsUrl || !username || !appPassword) return null;

  const parsedUrl = new URL(cmsUrl);
  if (parsedUrl.protocol !== "https:") {
    throw new Error("CMS_WORDPRESS_URL must use HTTPS.");
  }

  const appUrl = process.env["APPLICATION_BASE_URL"]?.trim() || "";
  if (appUrl && new URL(appUrl).protocol !== "https:") {
    throw new Error("APPLICATION_BASE_URL must use HTTPS.");
  }

  const rawPostType = (process.env["CMS_WORDPRESS_POST_TYPE"]?.trim() || "posts").replace(
    /[^a-zA-Z0-9_-]/g,
    "",
  );
  const postType = rawPostType || "posts";
  const parentSlug =
    (process.env["CMS_PARENT_PAGE_SLUG"]?.trim() || "student-video-assessment")
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-") || "student-video-assessment";
  const parentTitle = process.env["CMS_PARENT_PAGE_TITLE"]?.trim() || "Student Video Assessment";

  return {
    origin: parsedUrl.origin,
    apiUrl: `${parsedUrl.origin}/wp-json/wp/v2/${postType}`,
    pagesApiUrl: `${parsedUrl.origin}/wp-json/wp/v2/pages`,
    mediaApiUrl: `${parsedUrl.origin}/wp-json/wp/v2/media`,
    meApiUrl: `${parsedUrl.origin}/wp-json/wp/v2/users/me`,
    parentSlug,
    parentTitle,
    username,
    rawPassword: appPassword,
    authorization: `Basic ${Buffer.from(`${username}:${appPassword.replace(/\s/g, "")}`).toString(
      "base64",
    )}`,
    appUrl: appUrl.replace(/\/$/, ""),
    uploadMedia: process.env["CMS_WORDPRESS_UPLOAD_MEDIA"] !== "false",
    pageStatus: resolveWordPressPageStatus(),
    webhookUrl: process.env["CMS_WEBHOOK_URL"]?.trim() || "",
    webhookSecret: process.env["CMS_WEBHOOK_SECRET"]?.trim() || "",
  };
}

type WordPressSessionAuth = {
  cookieHeader: string;
  nonce: string;
};

type SessionRef = {
  current: WordPressSessionAuth | null;
};

const REJECTED_CREDENTIALS_MSG =
  "WordPress CMS rejected the configured credentials. Verify the WordPress user credentials and generate an Application Password.";

async function authenticateWordPressSession(
  origin: string,
  username: string,
  password: string,
): Promise<{ session?: WordPressSessionAuth; error?: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const jar = new Map<string, string>();
    const collectCookies = (res: Response) => {
      const fn = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
      const list = typeof fn === "function" ? fn.call(res.headers) : [];
      for (const line of list) {
        const pair = line.split(";")[0] || "";
        const eqIdx = pair.indexOf("=");
        if (eqIdx > 0) {
          jar.set(pair.slice(0, eqIdx).trim(), pair.slice(eqIdx + 1).trim());
        }
      }
    };
    const buildCookieHeader = () =>
      Array.from(jar.entries())
        .map(([k, v]) => `${k}=${v}`)
        .join("; ");

    const pre = await fetch(`${origin}/wp-login.php`, {
      method: "GET",
      redirect: "manual",
      signal: controller.signal,
    }).catch(() => null);
    if (pre) collectCookies(pre);

    const form = new URLSearchParams({
      log: username,
      pwd: password,
      "wp-submit": "Log In",
      redirect_to: `${origin}/wp-admin/`,
      testcookie: "1",
    });

    const loginRes = await fetch(`${origin}/wp-login.php`, {
      method: "POST",
      redirect: "manual",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Cookie: buildCookieHeader() || "wordpress_test_cookie=WP%20Cookie%20check",
      },
      body: form.toString(),
    });
    collectCookies(loginRes);

    const loggedIn = Array.from(jar.keys()).some((k) => k.startsWith("wordpress_logged_in"));
    if (!loggedIn) {
      const html = await loginRes.text().catch(() => "");
      const errMatch = html.match(/<div[^>]*\bid=["']login_error["'][^>]*>([\s\S]*?)<\/div>/i);
      const cleanMsg = errMatch?.[1]
        ? errMatch[1]
            .replace(/<[^>]+>/g, " ")
            .replace(/Lost your password\?/gi, "")
            .replace(/\s+/g, " ")
            .trim()
        : `WordPress wp-login returned HTTP ${loginRes.status}`;
      return { error: cleanMsg };
    }

    const nonceRes = await fetch(`${origin}/wp-admin/admin-ajax.php?action=rest-nonce`, {
      method: "GET",
      signal: controller.signal,
      headers: { Cookie: buildCookieHeader() },
    });
    const nonce = (await nonceRes.text()).trim();
    if (!nonceRes.ok || !nonce || nonce === "0" || nonce === "-1") {
      return { error: "Could not obtain WordPress REST session nonce after login." };
    }

    return { session: { cookieHeader: buildCookieHeader(), nonce } };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : "WordPress cookie login failed.",
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function wordpressFetch(
  url: string,
  authorization: string,
  init: RequestInit,
  timeoutMs = 15_000,
  sessionAuth?: WordPressSessionAuth | null,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const authHeaders: Record<string, string> = sessionAuth
      ? { Cookie: sessionAuth.cookieHeader, "X-WP-Nonce": sessionAuth.nonce }
      : { Authorization: authorization };
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      redirect: "error",
      headers: {
        ...authHeaders,
        ...init.headers,
      },
    });
  } finally {
    clearTimeout(timeout);
  }
}

async function isAuthFailureResponse(response: Response): Promise<boolean> {
  if (response.status === 401 || response.status === 403) return true;
  if (response.status !== 400) return false;
  const errText = await response
    .clone()
    .text()
    .catch(() => "");
  return (
    errText.includes("rest_forbidden_status") ||
    errText.includes("rest_forbidden_context") ||
    errText.includes("rest_not_logged_in") ||
    errText.includes("Status is forbidden")
  );
}

async function wordpressRequest(
  config: WordPressConfig,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  sessionRef: SessionRef,
): Promise<{ response?: Response; errorReason?: string }> {
  let response = await wordpressFetch(
    url,
    config.authorization,
    init,
    timeoutMs,
    sessionRef.current,
  );
  if (!sessionRef.current && (await isAuthFailureResponse(response))) {
    const sessionRes = await authenticateWordPressSession(
      config.origin,
      config.username,
      config.rawPassword,
    );
    if (!sessionRes.session) {
      return { errorReason: REJECTED_CREDENTIALS_MSG };
    }
    sessionRef.current = sessionRes.session;
    response = await wordpressFetch(url, config.authorization, init, timeoutMs, sessionRef.current);
    if (await isAuthFailureResponse(response)) {
      return { errorReason: REJECTED_CREDENTIALS_MSG };
    }
  }
  return { response };
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => {
    const entities: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return entities[char] || char;
  });
}

function formatDurationLabel(seconds?: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return "Pending";
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function candidatePageSlug(candidateId: string): string {
  return (
    `student-${candidateId}`
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "") || "student-candidate"
  );
}

function assignmentSortOrder(assignmentId?: string, title?: string): number {
  const explicit = `${assignmentId || ""} ${title || ""}`.match(/(?:assignment|video)[-_ ]?(\d+)/i);
  if (explicit?.[1]) return Number(explicit[1]);
  const lower = `${title || ""}`.toLowerCase();
  if (lower.includes("personal introduction")) return 1;
  if (lower.includes("technical") || lower.includes("academic problem")) return 2;
  if (lower.includes("adversity") || lower.includes("resilience")) return 3;
  if (lower.includes("career vision")) return 4;
  if (lower.includes("social cause")) return 5;
  return 99;
}

const PROFILE_START = "<!-- trustgrid-student-profile:start -->";
const PROFILE_END = "<!-- trustgrid-student-profile:end -->";
const VIDEOS_HEADER_MARKER = "<!-- trustgrid-videos:header -->";
const ASSIGNMENTS_MARKER = "<!-- trustgrid-assignments:section -->";
const EVALUATION_MARKER = "<!-- trustgrid-evaluation:section -->";

function buildProfileSectionHtml(input: {
  candidateId: string;
  studentName: string;
  organization?: string | undefined;
  year?: string | undefined;
  semester?: string | undefined;
  registeredAt?: string | undefined;
  assessmentStatus: string;
}): string {
  const lines = [
    PROFILE_START,
    `<section class="trustgrid-student-profile" data-candidate-id="${escapeHtml(input.candidateId)}">`,
    `<h2>Student Profile</h2>`,
    `<ul>`,
    `<li><strong>Candidate ID:</strong> ${escapeHtml(input.candidateId)}</li>`,
    `<li><strong>Student Name:</strong> ${escapeHtml(input.studentName)}</li>`,
    input.organization &&
    input.organization !== "Student Portal" &&
    input.organization !== "Personal Workspace"
      ? `<li><strong>Institution / Department:</strong> ${escapeHtml(input.organization)}</li>`
      : "",
    input.year ? `<li><strong>Academic Year:</strong> ${escapeHtml(input.year)}</li>` : "",
    input.semester ? `<li><strong>Semester:</strong> ${escapeHtml(input.semester)}</li>` : "",
    input.registeredAt
      ? `<li><strong>Registration Date:</strong> ${escapeHtml(input.registeredAt.slice(0, 10))}</li>`
      : "",
    `<li><strong>Registration Status:</strong> Active</li>`,
    `<li><strong>Assessment Status:</strong> ${escapeHtml(input.assessmentStatus)}</li>`,
    `</ul>`,
    `</section>`,
    PROFILE_END,
  ].filter(Boolean);
  return lines.join("\n");
}

function videoMarkerStart(videoId: string): string {
  return `<!-- trustgrid-video-item:start:${videoId} -->`;
}

function videoMarkerEnd(videoId: string): string {
  return `<!-- trustgrid-video-item:end:${videoId} -->`;
}

function buildVideoItemHtml(
  video: VideoRecord,
  mediaInfo: WordPressMedia | null,
  appUrl: string,
): string {
  const order = assignmentSortOrder(video.assignmentId, video.assignmentTitle || video.title);
  const topicTitle = video.assignmentTitle || video.title;
  const heading =
    order >= 1 && order <= 5 && !/^video\s+\d+/i.test(topicTitle)
      ? `Video ${order} – ${topicTitle}`
      : topicTitle;
  const mediaUrl = mediaInfo?.source_url || video.cmsMediaUrl;
  const mediaId = mediaInfo ? String(mediaInfo.id) : video.cmsMediaId;
  const playerUrl = appUrl ? `${appUrl}/videos/${encodeURIComponent(video.id)}` : "";
  const reviewStatus = video.submissionStatus || video.moderationStatus || "Pending Review";
  const resubLabel =
    video.resubmissionCount && video.resubmissionCount > 0
      ? ` | <strong>Resubmission #${video.resubmissionCount}</strong>`
      : "";

  return [
    videoMarkerStart(video.id),
    `<section class="trustgrid-video-assessment" data-submission-id="${escapeHtml(video.id)}" data-assignment-id="${escapeHtml(video.assignmentId || "")}" data-assignment-order="${order}">`,
    `<h3>${escapeHtml(heading)}</h3>`,
    `<p><strong>Submitted:</strong> ${escapeHtml(video.createdAt)} | <strong>Duration:</strong> ${escapeHtml(formatDurationLabel(video.durationSec))} | <strong>Method:</strong> ${escapeHtml(video.submissionMethod || "recorded")}${resubLabel}</p>`,
    `<p><strong>Submission ID:</strong> ${escapeHtml(video.id)}${mediaId ? ` | <strong>CMS Media ID:</strong> ${escapeHtml(mediaId)}` : ""} | <strong>Review Status:</strong> ${escapeHtml(reviewStatus)}</p>`,
    mediaUrl
      ? `<figure class="wp-block-video"><video controls playsinline preload="metadata" style="width:100%;max-width:720px;border-radius:10px;background:#0f172a;" src="${escapeHtml(mediaUrl)}"></video><figcaption><a href="${escapeHtml(mediaUrl)}">Open submitted video</a></figcaption></figure>`
      : "",
    playerUrl
      ? `<p><a href="${escapeHtml(playerUrl)}">Open authorized assessment review</a></p>`
      : "",
    video.reviewComments
      ? `<p><strong>Reviewer Feedback:</strong> ${escapeHtml(video.reviewComments)}</p>`
      : "",
    `</section>`,
    videoMarkerEnd(video.id),
  ]
    .filter(Boolean)
    .join("\n");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractVideoBlocks(rawContent: string): Array<{
  id: string;
  order: number;
  html: string;
}> {
  const blocks: Array<{ id: string; order: number; html: string }> = [];
  const seenIds = new Set<string>();

  const markedRegex =
    /<!-- trustgrid-video-item:start:([^>\s]+) -->[\s\S]*?<!-- trustgrid-video-item:end:\1 -->/g;
  for (const match of rawContent.matchAll(markedRegex)) {
    const id = match[1];
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    const orderMatch = match[0].match(/data-assignment-order="(\d+)"/);
    const assignMatch = match[0].match(/data-assignment-id="([^"]*)"/);
    blocks.push({
      id,
      order: orderMatch?.[1] ? Number(orderMatch[1]) : assignmentSortOrder(assignMatch?.[1]),
      html: match[0],
    });
  }

  // Legacy c93240a section pattern (before comment wrappers existed)
  const legacyRegex = /<section\b[^>]*data-submission-id="([^"]+)"[^>]*>[\s\S]*?<\/section>/g;
  for (const match of rawContent.matchAll(legacyRegex)) {
    const id = match[1];
    if (!id || seenIds.has(id)) continue;
    seenIds.add(id);
    blocks.push({
      id,
      order: 99,
      html: `${videoMarkerStart(id)}\n${match[0]}\n${videoMarkerEnd(id)}`,
    });
  }

  return blocks;
}

function mergeStudentPageContent(
  existingRaw: string,
  profileHtml: string,
  newVideo?: { id: string; order: number; html: string },
): string {
  const existingBlocks = existingRaw ? extractVideoBlocks(existingRaw) : [];

  if (newVideo) {
    const idx = existingBlocks.findIndex((b) => b.id === newVideo.id);
    if (idx !== -1) {
      existingBlocks[idx] = newVideo;
    } else {
      existingBlocks.push(newVideo);
    }
  }

  existingBlocks.sort((a, b) => a.order - b.order);

  // Extract Assignments & Evaluation blocks if customized externally
  const assignmentsMatch = existingRaw.match(
    new RegExp(
      `${escapeRegExp(ASSIGNMENTS_MARKER)}[\\s\\S]*?(?=${escapeRegExp(EVALUATION_MARKER)}|$)`,
    ),
  );
  const evaluationMatch = existingRaw.match(
    new RegExp(`${escapeRegExp(EVALUATION_MARKER)}[\\s\\S]*$`),
  );

  const videoSectionLines = [1, 2, 3, 4, 5].map((num) => {
    const matchBlock = existingBlocks.find((b) => b.order === num);
    if (matchBlock) return matchBlock.html;
    return [
      `<section class="trustgrid-video-assessment trustgrid-video-pending" data-assignment-order="${num}">`,
      `<h3>Video ${num}</h3>`,
      `<p><strong>Status:</strong> Pending submission</p>`,
      `</section>`,
    ].join("\n");
  });
  const extraBlocks = existingBlocks.filter((b) => b.order < 1 || b.order > 5).map((b) => b.html);

  const videosSection = [
    VIDEOS_HEADER_MARKER,
    `<h2>Video Assessments (5 Assessment Slots)</h2>`,
    ...videoSectionLines,
    ...extraBlocks,
  ].join("\n");

  const assignmentsSection = assignmentsMatch
    ? assignmentsMatch[0].trim()
    : [
        ASSIGNMENTS_MARKER,
        `<section class="trustgrid-assignments">`,
        `<h2>Assignments &amp; Presentations</h2>`,
        `<p>Submitted assessment artifacts and presentations appear here.</p>`,
        `</section>`,
      ].join("\n");

  const evaluationSection = evaluationMatch
    ? evaluationMatch[0].trim()
    : [
        EVALUATION_MARKER,
        `<section class="trustgrid-evaluation">`,
        `<h2>Reviewer Evaluation Summary</h2>`,
        `<p>Restricted to authorized TRUSTGRID reviewers and administrators.</p>`,
        `</section>`,
      ].join("\n");

  return [profileHtml, videosSection, assignmentsSection, evaluationSection].join("\n\n");
}

async function ensureParentPage(
  config: WordPressConfig,
  sessionRef: SessionRef,
): Promise<{ parentPage?: WordPressPage; errorReason?: string }> {
  const lookup = await wordpressRequest(
    config,
    `${config.pagesApiUrl}?slug=${encodeURIComponent(config.parentSlug)}&status=any&context=edit&_fields=id,link,status`,
    { method: "GET" },
    15_000,
    sessionRef,
  );
  if (lookup.errorReason) return { errorReason: lookup.errorReason };
  if (!lookup.response?.ok) {
    return {
      errorReason: `WordPress parent page lookup failed with HTTP ${lookup.response?.status ?? 502}.`,
    };
  }

  const parentPages = (await lookup.response.json()) as WordPressPage[];
  if (Array.isArray(parentPages) && parentPages[0]) {
    const existingParent = parentPages[0];
    if (existingParent.status && existingParent.status !== config.pageStatus) {
      const upgraded = await wordpressRequest(
        config,
        `${config.pagesApiUrl}/${existingParent.id}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: config.pageStatus }),
        },
        15_000,
        sessionRef,
      );
      if (upgraded.response?.ok) {
        return { parentPage: (await upgraded.response.json()) as WordPressPage };
      }
    }
    return { parentPage: existingParent };
  }

  const created = await wordpressRequest(
    config,
    config.pagesApiUrl,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: config.parentTitle,
        slug: config.parentSlug,
        status: config.pageStatus,
        content: "<p>Dedicated per-candidate assessment workspace managed by TRUSTGRID.</p>",
        comment_status: "closed",
        ping_status: "closed",
      }),
    },
    15_000,
    sessionRef,
  );
  if (created.errorReason) return { errorReason: created.errorReason };
  if (!created.response?.ok) {
    return {
      errorReason: `WordPress parent page creation failed with HTTP ${created.response?.status ?? 502}.`,
    };
  }
  const parentPage = (await created.response.json()) as WordPressPage;
  return { parentPage };
}

async function readStudentPage(
  config: WordPressConfig,
  slug: string,
  storedPageId: string | undefined,
  sessionRef: SessionRef,
): Promise<{ page?: WordPressPage | null; errorReason?: string }> {
  const searchUrl = new URL(config.pagesApiUrl);
  searchUrl.searchParams.set("slug", slug);
  searchUrl.searchParams.set("status", "any");
  searchUrl.searchParams.set("context", "edit");
  searchUrl.searchParams.set("_fields", "id,link,slug,status,parent,content");

  const bySlug = await wordpressRequest(
    config,
    searchUrl.toString(),
    { method: "GET" },
    15_000,
    sessionRef,
  );
  if (bySlug.errorReason) return { errorReason: bySlug.errorReason };
  if (!bySlug.response?.ok) {
    return {
      errorReason: `WordPress page lookup failed with HTTP ${bySlug.response?.status ?? 502}.`,
    };
  }

  const pages = (await bySlug.response.json()) as WordPressPage[];
  if (Array.isArray(pages) && pages[0]) {
    return { page: pages[0] };
  }

  if (storedPageId && /^\d+$/.test(storedPageId.trim())) {
    const byId = await wordpressRequest(
      config,
      `${config.pagesApiUrl}/${storedPageId.trim()}?context=edit&_fields=id,link,slug,status,parent,content`,
      { method: "GET" },
      15_000,
      sessionRef,
    );
    if (byId.response?.ok) {
      const candidate = (await byId.response.json()) as WordPressPage | WordPressPage[];
      if (candidate && !Array.isArray(candidate) && typeof candidate.id === "number") {
        return { page: candidate };
      }
    }
  }

  return { page: null };
}

async function notifyCmsWebhook(
  webhookUrl: string,
  webhookSecret: string,
  payload: Record<string, unknown>,
): Promise<void> {
  if (!webhookUrl) return;
  try {
    await fetchWithTimeout(webhookUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(webhookSecret ? { "x-cms-webhook-secret": webhookSecret } : {}),
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-fatal outbound webhook notification
  }
}

export async function ensureStudentWordPressPage(
  user: Pick<
    SafeUserProfile,
    | "id"
    | "name"
    | "applicationNumber"
    | "organization"
    | "year"
    | "semester"
    | "createdAt"
    | "wordpressPageId"
    | "wordpressPageUrl"
  >,
  appOrigin?: string,
): Promise<WordPressSyncResult> {
  let config: WordPressConfig | null;
  try {
    config = getWordPressConfig();
  } catch (error) {
    return {
      synced: false,
      reason: error instanceof Error ? error.message : "Invalid WordPress configuration.",
    };
  }
  if (!config) {
    return { synced: false, reason: "WordPress application credentials are not configured." };
  }
  const effectiveConfig: WordPressConfig = appOrigin
    ? { ...config, appUrl: appOrigin.replace(/\/$/, "") }
    : config;

  const sessionRef: SessionRef = { current: null };
  try {
    const parentRes = await ensureParentPage(effectiveConfig, sessionRef);
    if (parentRes.errorReason || !parentRes.parentPage) {
      return { synced: false, reason: parentRes.errorReason || "Unable to resolve parent page." };
    }

    const candidateId = user.applicationNumber || user.id;
    const slug = candidatePageSlug(candidateId);
    const sameOriginPageId = isSameWordPressOrigin(user.wordpressPageUrl, effectiveConfig.origin)
      ? user.wordpressPageId
      : undefined;
    const pageLookup = await readStudentPage(
      effectiveConfig,
      slug,
      sameOriginPageId,
      sessionRef,
    );
    if (pageLookup.errorReason) {
      return { synced: false, reason: pageLookup.errorReason };
    }

    let studentPage = pageLookup.page || null;
    if (!studentPage) {
      const profileHtml = buildProfileSectionHtml({
        candidateId,
        studentName: user.name,
        organization: user.organization,
        year: user.year,
        semester: user.semester,
        registeredAt: user.createdAt,
        assessmentStatus: "Registered",
      });
      const initialContent = mergeStudentPageContent("", profileHtml);

      const created = await wordpressRequest(
        effectiveConfig,
        effectiveConfig.pagesApiUrl,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: `Student ${candidateId} – ${user.name}`,
            slug,
            status: effectiveConfig.pageStatus,
            parent: parentRes.parentPage.id,
            content: initialContent,
            comment_status: "closed",
            ping_status: "closed",
          }),
        },
        15_000,
        sessionRef,
      );
      if (created.errorReason) return { synced: false, reason: created.errorReason };
      if (!created.response?.ok) {
        return {
          synced: false,
          reason: `WordPress student page creation failed with HTTP ${created.response?.status ?? 502}.`,
        };
      }
      studentPage = (await created.response.json()) as WordPressPage;
    } else if (studentPage.status && studentPage.status !== effectiveConfig.pageStatus) {
      const upgraded = await wordpressRequest(
        effectiveConfig,
        `${effectiveConfig.pagesApiUrl}/${studentPage.id}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: effectiveConfig.pageStatus }),
        },
        15_000,
        sessionRef,
      );
      if (upgraded.response?.ok) {
        studentPage = (await upgraded.response.json()) as WordPressPage;
      }
    }

    if (!studentPage.id || !studentPage.link) {
      return { synced: false, reason: "WordPress returned an invalid student page record." };
    }

    updateRegisteredUser(user.id, {
      wordpressPageId: String(studentPage.id),
      wordpressPageUrl: studentPage.link,
      cmsSyncStatus: "synced",
    });

    return {
      synced: true,
      cmsEntryId: String(studentPage.id),
      cmsUrl: studentPage.link,
    };
  } catch (error) {
    return {
      synced: false,
      reason: error instanceof Error ? error.message : "WordPress student page sync failed.",
    };
  }
}

export async function syncWordPressSubmission(
  video: VideoRecord,
  options?: { fileBuffer?: Buffer | undefined },
): Promise<WordPressSyncResult> {
  let config: WordPressConfig | null;
  try {
    config = getWordPressConfig();
  } catch (error) {
    return {
      synced: false,
      reason: error instanceof Error ? error.message : "Invalid WordPress configuration.",
    };
  }
  if (!config) {
    return { synced: false, reason: "WordPress application credentials are not configured." };
  }

  const sameOriginMedia = isSameWordPressOrigin(video.cmsMediaUrl, config.origin);
  const effectiveMediaId = sameOriginMedia || !video.cmsMediaUrl ? video.cmsMediaId : undefined;
  const effectiveVideoForHtml: VideoRecord =
    sameOriginMedia || !video.cmsMediaUrl
      ? video
      : { ...video, cmsMediaId: undefined, cmsMediaUrl: undefined };

  const sessionRef: SessionRef = { current: null };
  let mediaInfo: WordPressMedia | null = null;
  // Report an uploaded file even when a later step fails, so a retry does not upload it again.
  const failed = (reason: string): WordPressSyncResult => ({
    synced: false,
    reason,
    ...(mediaInfo ? { cmsMediaId: String(mediaInfo.id), cmsMediaUrl: mediaInfo.source_url } : {}),
  });
  try {
    if (config.uploadMedia && options?.fileBuffer && !effectiveMediaId) {
      const safeFilename = (video.originalFilename || `${video.id}.webm`).replace(
        /[^a-zA-Z0-9._-]/g,
        "_",
      );
      const uploadTimeoutMs = 60_000 + options.fileBuffer.length / 500;
      let mediaUpload: { response?: Response; errorReason?: string } | null = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          mediaUpload = await wordpressRequest(
            config,
            config.mediaApiUrl,
            {
              method: "POST",
              headers: {
                "Content-Disposition": `attachment; filename="${safeFilename}"`,
                "Content-Type": video.mimeType || "video/webm",
              },
              body: new Uint8Array(options.fileBuffer),
            },
            uploadTimeoutMs,
            sessionRef,
          );
          if (
            mediaUpload.response &&
            mediaUpload.response.status < 500
          ) {
            break;
          }
        } catch (uploadErr) {
          if (attempt === 2) {
            throw uploadErr;
          }
        }
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 800));
        }
      }
      if (!mediaUpload) {
        return { synced: false, reason: "WordPress Media upload did not complete." };
      }
      if (mediaUpload.errorReason) {
        return { synced: false, reason: mediaUpload.errorReason };
      }
      if (!mediaUpload.response?.ok) {
        return {
          synced: false,
          reason: `WordPress Media upload failed with HTTP ${mediaUpload.response?.status ?? 502}.`,
        };
      }
      const parsedMedia = (await mediaUpload.response.json()) as WordPressMedia;
      if (!Number.isInteger(parsedMedia.id) || !parsedMedia.source_url) {
        return {
          synced: false,
          reason: "WordPress Media API returned an invalid response.",
        };
      }
      mediaInfo = parsedMedia;
    }

    const parentRes = await ensureParentPage(config, sessionRef);
    if (parentRes.errorReason || !parentRes.parentPage) {
      return failed(parentRes.errorReason || "WordPress parent page resolution failed.");
    }

    const profile = findUserById(video.ownerId);
    const candidateId = profile?.applicationNumber || video.applicationNumber || video.ownerId;
    const slug = candidatePageSlug(candidateId);
    const sameOriginPageId =
      profile && isSameWordPressOrigin(profile.wordpressPageUrl, config.origin)
        ? profile.wordpressPageId
        : undefined;
    const pageLookup = await readStudentPage(config, slug, sameOriginPageId, sessionRef);
    if (pageLookup.errorReason) return failed(pageLookup.errorReason);

    let studentPage = pageLookup.page || null;
    const existingRaw = studentPage
      ? studentPage.content?.raw || studentPage.content?.rendered || ""
      : "";
    const existingBlocks = existingRaw ? extractVideoBlocks(existingRaw) : [];
    const projectedCount = existingBlocks.some((b) => b.id === video.id)
      ? existingBlocks.length
      : existingBlocks.length + 1;

    const profileHtml = buildProfileSectionHtml({
      candidateId,
      studentName: profile?.name || video.author.name,
      organization: profile?.organization || video.author.organizationName,
      year: profile?.year || video.year || video.author.year,
      semester: profile?.semester || video.semester || video.author.semester,
      registeredAt: profile?.createdAt || video.createdAt,
      assessmentStatus:
        projectedCount >= 5
          ? `Completed (${projectedCount}/5 videos)`
          : `In Progress (${projectedCount}/5 videos)`,
    });
    const videoSectionHtml = buildVideoItemHtml(effectiveVideoForHtml, mediaInfo, config.appUrl);
    const nextContent = mergeStudentPageContent(existingRaw, profileHtml, {
      id: video.id,
      order: assignmentSortOrder(video.assignmentId, video.assignmentTitle || video.title),
      html: videoSectionHtml,
    });

    let pageId = studentPage?.id;
    let pageUrl = studentPage?.link;

    if (!studentPage) {
      const createPage = await wordpressRequest(
        config,
        config.pagesApiUrl,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: `Student ${candidateId} – ${profile?.name || video.author.name}`,
            slug,
            status: config.pageStatus,
            parent: parentRes.parentPage.id,
            content: nextContent,
            comment_status: "closed",
            ping_status: "closed",
          }),
        },
        15_000,
        sessionRef,
      );
      if (createPage.errorReason) return failed(createPage.errorReason);
      if (!createPage.response?.ok) {
        return failed(
          `WordPress student page creation failed with HTTP ${createPage.response?.status ?? 502}.`,
        );
      }
      studentPage = (await createPage.response.json()) as WordPressPage;
      pageId = studentPage.id;
      pageUrl = studentPage.link;
    } else if (nextContent !== existingRaw || (studentPage.status && studentPage.status !== config.pageStatus)) {
      const updatePage = await wordpressRequest(
        config,
        `${config.pagesApiUrl}/${studentPage.id}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            content: nextContent,
            status: config.pageStatus,
          }),
        },
        15_000,
        sessionRef,
      );
      if (updatePage.errorReason) return failed(updatePage.errorReason);
      if (!updatePage.response?.ok) {
        return failed(
          `WordPress student page update failed with HTTP ${updatePage.response?.status ?? 502}.`,
        );
      }
      studentPage = (await updatePage.response.json()) as WordPressPage;
      pageUrl = studentPage.link || pageUrl;
    }

    if (!pageId || !pageUrl) {
      return failed("WordPress returned an invalid student page record.");
    }

    if (profile) {
      updateRegisteredUser(profile.id, {
        wordpressPageId: String(pageId),
        wordpressPageUrl: pageUrl,
        cmsSyncStatus: "synced",
      });
    }

    const resolvedMediaId = mediaInfo ? String(mediaInfo.id) : effectiveMediaId;
    const resolvedMediaUrl = mediaInfo
      ? mediaInfo.source_url
      : sameOriginMedia
        ? video.cmsMediaUrl
        : undefined;

    await notifyCmsWebhook(config.webhookUrl, config.webhookSecret, {
      event: "cms.submission_synced",
      submissionId: video.id,
      cmsEntryId: String(pageId),
      cmsUrl: pageUrl,
      ...(resolvedMediaId ? { cmsMediaId: resolvedMediaId } : {}),
      ...(resolvedMediaUrl ? { cmsMediaUrl: resolvedMediaUrl } : {}),
      studentEmail: video.author.email,
      status: video.submissionStatus || video.moderationStatus,
    });

    return {
      synced: true,
      cmsEntryId: String(pageId),
      cmsUrl: pageUrl,
      ...(resolvedMediaId ? { cmsMediaId: resolvedMediaId } : {}),
      ...(resolvedMediaUrl ? { cmsMediaUrl: resolvedMediaUrl } : {}),
    };
  } catch (error) {
    return failed(error instanceof Error ? error.message : "WordPress submission sync failed.");
  }
}

export async function testWordPressConnection(): Promise<{
  configured: boolean;
  connected: boolean;
  cmsOrigin: string | null;
  postType: string;
  mediaUploadEnabled: boolean;
  authenticatedUser?: string | undefined;
  error?: string | undefined;
}> {
  const postType = process.env["CMS_WORDPRESS_POST_TYPE"]?.trim() || "posts";
  const mediaUploadEnabled = process.env["CMS_WORDPRESS_UPLOAD_MEDIA"] !== "false";

  let config: WordPressConfig | null;
  try {
    config = getWordPressConfig();
  } catch (error) {
    return {
      configured: false,
      connected: false,
      cmsOrigin: process.env["CMS_WORDPRESS_URL"]?.trim() || null,
      postType,
      mediaUploadEnabled,
      error: error instanceof Error ? error.message : "Invalid WordPress configuration.",
    };
  }

  if (!config) {
    return {
      configured: false,
      connected: false,
      cmsOrigin: process.env["CMS_WORDPRESS_URL"]?.trim() || null,
      postType,
      mediaUploadEnabled,
      error:
        "Configure CMS_WORDPRESS_URL, CMS_WORDPRESS_USERNAME, and CMS_WORDPRESS_APP_PASSWORD in server environment variables.",
    };
  }

  try {
    let res = await wordpressFetch(
      config.meApiUrl,
      config.authorization,
      { method: "GET" },
      10_000,
    );
    if (res.status === 401 || res.status === 403) {
      const sessionAttempt = await authenticateWordPressSession(
        config.origin,
        config.username,
        config.rawPassword,
      );
      if (sessionAttempt.session) {
        res = await wordpressFetch(
          config.meApiUrl,
          config.authorization,
          { method: "GET" },
          10_000,
          sessionAttempt.session,
        );
      } else if (sessionAttempt.error) {
        return {
          configured: true,
          connected: false,
          cmsOrigin: config.origin,
          postType,
          mediaUploadEnabled,
          error: `WordPress REST auth returned HTTP ${res.status} and wp-login failed: ${sessionAttempt.error}. Verify Application Password or reset password for '${config.username}' in WP Admin.`,
        };
      }
    }
    if (!res.ok) {
      return {
        configured: true,
        connected: false,
        cmsOrigin: config.origin,
        postType,
        mediaUploadEnabled,
        error: `WordPress REST authentication returned HTTP ${res.status}. Verify Application Password is enabled for '${config.username}'.`,
      };
    }
    const me = (await res.json()) as { name?: string; slug?: string };
    return {
      configured: true,
      connected: true,
      cmsOrigin: config.origin,
      postType,
      mediaUploadEnabled,
      authenticatedUser: me.name || me.slug || "Authenticated",
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      cmsOrigin: config.origin,
      postType,
      mediaUploadEnabled,
      error: err instanceof Error ? err.message : "Unable to reach WordPress REST API.",
    };
  }
}

export async function getWordPressParentPageInfo(): Promise<{
  cmsOrigin: string | null;
  parentPageId?: string | undefined;
  parentPageUrl?: string | undefined;
}> {
  let config: WordPressConfig | null = null;
  try {
    config = getWordPressConfig();
  } catch {
    config = null;
  }
  if (!config) {
    return { cmsOrigin: process.env["CMS_WORDPRESS_URL"]?.trim() || null };
  }
  const sessionRef: SessionRef = { current: null };
  const parentRes = await ensureParentPage(config, sessionRef).catch(() => null);
  return {
    cmsOrigin: config.origin,
    ...(parentRes?.parentPage?.id ? { parentPageId: String(parentRes.parentPage.id) } : {}),
    ...(parentRes?.parentPage?.link ? { parentPageUrl: parentRes.parentPage.link } : {}),
  };
}
