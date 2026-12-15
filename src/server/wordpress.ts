import type { VideoRecord } from "./types";
import { findUserById, updateRegisteredUser } from "./users";

type WordPressPost = {
  id: number;
  link: string;
};

type WordPressMedia = {
  id: number;
  source_url: string;
  link?: string;
};

export type WordPressSyncResult = {
  synced: boolean;
  cmsEntryId?: string | undefined;
  cmsUrl?: string | undefined;
  cmsMediaId?: string | undefined;
  cmsMediaUrl?: string | undefined;
  reason?: string | undefined;
};

function getWordPressConfig(): {
  origin: string;
  apiUrl: string;
  pagesApiUrl: string;
  mediaApiUrl: string;
  meApiUrl: string;
  username: string;
  rawPassword: string;
  authorization: string;
  appUrl: string;
  uploadMedia: boolean;
  webhookUrl: string;
  webhookSecret: string;
} | null {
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

  return {
    origin: parsedUrl.origin,
    apiUrl: `${parsedUrl.origin}/wp-json/wp/v2/${postType}`,
    pagesApiUrl: `${parsedUrl.origin}/wp-json/wp/v2/pages`,
    mediaApiUrl: `${parsedUrl.origin}/wp-json/wp/v2/media`,
    meApiUrl: `${parsedUrl.origin}/wp-json/wp/v2/users/me`,
    username,
    rawPassword: appPassword,
    authorization: `Basic ${Buffer.from(`${username}:${appPassword.replace(/\s/g, "")}`).toString(
      "base64",
    )}`,
    appUrl: appUrl.replace(/\/$/, ""),
    uploadMedia: process.env["CMS_WORDPRESS_UPLOAD_MEDIA"] !== "false",
    webhookUrl: process.env["CMS_WEBHOOK_URL"]?.trim() || "",
    webhookSecret: process.env["CMS_WEBHOOK_SECRET"]?.trim() || "",
  };
}

type WordPressSessionAuth = {
  cookieHeader: string;
  nonce: string;
};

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

function postContent(
  video: VideoRecord,
  appUrl: string,
  mediaInfo?: { id?: number; sourceUrl?: string },
): string {
  const playerUrl = appUrl ? `${appUrl}/videos/${encodeURIComponent(video.id)}` : "";
  return [
    `<p>Submission ID: ${escapeHtml(video.id)}</p>`,
    `<p>Student: ${escapeHtml(video.author.name)}</p>`,
    `<p>Student email: ${escapeHtml(video.author.email)}</p>`,
    video.year ? `<p>Year: ${escapeHtml(video.year)}</p>` : "",
    video.semester ? `<p>Semester: ${escapeHtml(video.semester)}</p>` : "",
    video.applicationNumber ? `<p>Reference ID: ${escapeHtml(video.applicationNumber)}</p>` : "",
    `<p>Assignment: ${escapeHtml(video.assignmentTitle || video.category)}</p>`,
    `<p>Review status: ${escapeHtml(video.submissionStatus || video.moderationStatus)}</p>`,
    video.reviewComments ? `<p>Reviewer comments: ${escapeHtml(video.reviewComments)}</p>` : "",
    video.rejectionReason ? `<p>Rejection reason: ${escapeHtml(video.rejectionReason)}</p>` : "",
    mediaInfo?.sourceUrl
      ? `<p><a href="${escapeHtml(mediaInfo.sourceUrl)}">CMS Media Video Asset</a></p>`
      : "",
    playerUrl
      ? `<p><a href="${escapeHtml(playerUrl)}">Open the authenticated video review page</a></p>`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

async function readPost(
  apiUrl: string,
  authorization: string,
  slug: string,
  sessionAuth?: WordPressSessionAuth | null,
): Promise<{ post: WordPressPost | null; unauthorized?: boolean }> {
  const searchUrl = new URL(apiUrl);
  searchUrl.searchParams.set("slug", slug);
  searchUrl.searchParams.set("status", "private");
  searchUrl.searchParams.set("_fields", "id,link");
  const response = await wordpressFetch(
    searchUrl.toString(),
    authorization,
    { method: "GET" },
    15_000,
    sessionAuth,
  );
  if ((response.status === 401 || response.status === 403) && !sessionAuth) {
    return { post: null, unauthorized: true };
  }
  if (response.status === 400 && !sessionAuth) {
    const errText = await response.text().catch(() => "");
    if (
      errText.includes("rest_forbidden_status") ||
      errText.includes("rest_not_logged_in") ||
      errText.includes("Status is forbidden")
    ) {
      return { post: null, unauthorized: true };
    }
    throw new Error(`WordPress lookup failed with HTTP 400.`);
  }
  if (!response.ok) {
    throw new Error(`WordPress lookup failed with HTTP ${response.status}.`);
  }
  const posts = (await response.json()) as WordPressPost[];
  return { post: posts[0] || null };
}

type WordPressPage = {
  id: number;
  link: string;
  content?: { raw?: string; rendered?: string };
};

async function readPage(
  pagesApiUrl: string,
  authorization: string,
  slug: string,
  sessionAuth?: WordPressSessionAuth | null,
): Promise<WordPressPage | null> {
  const searchUrl = new URL(pagesApiUrl);
  searchUrl.searchParams.set("slug", slug);
  searchUrl.searchParams.set("status", "private");
  searchUrl.searchParams.set("_fields", "id,link,content");
  const response = await wordpressFetch(
    searchUrl.toString(),
    authorization,
    { method: "GET" },
    15_000,
    sessionAuth,
  );
  if (!response.ok) {
    throw new Error(`WordPress page lookup failed with HTTP ${response.status}.`);
  }
  const pages = (await response.json()) as WordPressPage[];
  return pages[0] || null;
}

function candidateSlug(video: VideoRecord): string {
  const candidateId = video.applicationNumber || video.ownerId;
  return `student-${candidateId}`.toLowerCase().replace(/[^a-z0-9-]/g, "-");
}

function candidatePageContent(
  video: VideoRecord,
  mediaInfo: WordPressMedia | null,
  appUrl: string,
): string {
  const candidateId = escapeHtml(video.applicationNumber || video.ownerId);
  const studentName = escapeHtml(video.author.name);
  const mediaUrl = mediaInfo?.source_url || video.cmsMediaUrl;
  const playerUrl = appUrl ? `${appUrl}/videos/${encodeURIComponent(video.id)}` : "";
  const submissionMarker = `data-submission-id="${escapeHtml(video.id)}"`;
  return [
    `<h2>Student Profile</h2>`,
    `<ul>`,
    `<li><strong>Candidate ID:</strong> ${candidateId}</li>`,
    `<li><strong>Student name:</strong> ${studentName}</li>`,
    `<li><strong>Registration status:</strong> Active</li>`,
    `<li><strong>Assessment status:</strong> In Progress</li>`,
    `</ul>`,
    `<h2>Video Assessments</h2>`,
    `<section ${submissionMarker}>`,
    `<h3>${escapeHtml(video.assignmentTitle || video.title)}</h3>`,
    `<p>Submitted: ${escapeHtml(video.createdAt)}</p>`,
    `<p>Submission ID: ${escapeHtml(video.id)}</p>`,
    mediaUrl ? `<p><a href="${escapeHtml(mediaUrl)}">Open submitted video</a></p>` : "",
    playerUrl
      ? `<p><a href="${escapeHtml(playerUrl)}">Open authorized assessment review</a></p>`
      : "",
    `</section>`,
  ]
    .filter(Boolean)
    .join("\n");
}

export async function uploadMediaToWordPress(
  mediaApiUrl: string,
  authorization: string,
  video: VideoRecord,
  fileBuffer: Buffer,
  sessionAuth?: WordPressSessionAuth | null,
): Promise<WordPressMedia | null> {
  const safeFilename = (video.originalFilename || `${video.id}.webm`).replace(
    /[^a-zA-Z0-9._-]/g,
    "_",
  );
  const response = await wordpressFetch(
    mediaApiUrl,
    authorization,
    {
      method: "POST",
      headers: {
        "Content-Disposition": `attachment; filename="${safeFilename}"`,
        "Content-Type": video.mimeType || "video/webm",
      },
      body: new Uint8Array(fileBuffer),
    },
    60_000,
    sessionAuth,
  );
  if (!response.ok) {
    throw new Error(`WordPress Media upload failed with HTTP ${response.status}.`);
  }
  const media = (await response.json()) as WordPressMedia;
  if (!Number.isInteger(media.id) || !media.source_url) {
    throw new Error("WordPress Media API returned an invalid response.");
  }
  return media;
}

async function notifyCmsWebhook(
  webhookUrl: string,
  webhookSecret: string,
  payload: Record<string, unknown>,
): Promise<void> {
  if (!webhookUrl) return;
  try {
    await fetch(webhookUrl, {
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

export async function syncWordPressSubmission(
  video: VideoRecord,
  options?: { fileBuffer?: Buffer | undefined },
): Promise<WordPressSyncResult> {
  let config: ReturnType<typeof getWordPressConfig>;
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

  try {
    let mediaInfo: WordPressMedia | null = null;
    let sessionAuth: WordPressSessionAuth | null = null;

    if (config.uploadMedia && options?.fileBuffer && !video.cmsMediaId) {
      try {
        mediaInfo = await uploadMediaToWordPress(
          config.mediaApiUrl,
          config.authorization,
          video,
          options.fileBuffer,
          sessionAuth,
        );
      } catch (err) {
        return {
          synced: false,
          reason: err instanceof Error ? err.message : "WordPress media upload failed.",
        };
      }
    }

    let pagesResponse = await wordpressFetch(
      `${config.pagesApiUrl}?slug=student-video-assessment&status=private&_fields=id,link`,
      config.authorization,
      { method: "GET" },
      15_000,
      sessionAuth,
    );
    if (pagesResponse.status === 400) {
      const errorBody = await pagesResponse.text().catch(() => "");
      if (
        errorBody.includes("rest_forbidden_status") ||
        errorBody.includes("Status is forbidden")
      ) {
        return {
          synced: false,
          reason:
            "WordPress CMS rejected the configured credentials. Verify the WordPress user credentials and generate an Application Password.",
        };
      }
    }
    if ((pagesResponse.status === 401 || pagesResponse.status === 403) && !sessionAuth) {
      const sessionRes = await authenticateWordPressSession(
        config.origin,
        config.username,
        config.rawPassword,
      );
      if (!sessionRes.session) {
        return {
          synced: false,
          reason:
            "WordPress CMS rejected the configured credentials. Verify the WordPress user credentials and generate an Application Password.",
        };
      }
      sessionAuth = sessionRes.session;
      pagesResponse = await wordpressFetch(
        `${config.pagesApiUrl}?slug=student-video-assessment&status=private&_fields=id,link`,
        config.authorization,
        { method: "GET" },
        15_000,
        sessionAuth,
      );
    }
    if (!pagesResponse.ok) {
      return { synced: false, reason: `WordPress parent page lookup failed with HTTP ${pagesResponse.status}.` };
    }
    const parentPages = (await pagesResponse.json()) as WordPressPage[];
    let parentPage = parentPages[0] || null;
    if (!parentPage) {
      const createParent = await wordpressFetch(
        config.pagesApiUrl,
        config.authorization,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: "Student Video Assessment",
            slug: "student-video-assessment",
            status: "private",
            comment_status: "closed",
            ping_status: "closed",
          }),
        },
        15_000,
        sessionAuth,
      );
      if (!createParent.ok) {
        return { synced: false, reason: `WordPress parent page creation failed with HTTP ${createParent.status}.` };
      }
      parentPage = (await createParent.json()) as WordPressPage;
    }

    const profile = findUserById(video.ownerId);
    const candidateId = video.applicationNumber || profile?.applicationNumber || video.ownerId;
    const slug = candidateSlug({ ...video, applicationNumber: candidateId });
    let studentPage = await readPage(config.pagesApiUrl, config.authorization, slug, sessionAuth);
    let pageId = studentPage?.id;
    let pageUrl = studentPage?.link;

    if (!studentPage) {
      const createPage = await wordpressFetch(
        config.pagesApiUrl,
        config.authorization,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: `Student ${candidateId} – ${video.author.name}`,
            slug,
            status: "private",
            parent: parentPage.id,
            content: candidatePageContent(video, mediaInfo, config.appUrl),
            comment_status: "closed",
            ping_status: "closed",
          }),
        },
        15_000,
        sessionAuth,
      );
      if (!createPage.ok) {
        return { synced: false, reason: `WordPress student page creation failed with HTTP ${createPage.status}.` };
      }
      studentPage = (await createPage.json()) as WordPressPage;
      pageId = studentPage.id;
      pageUrl = studentPage.link;
    } else {
      const marker = `data-submission-id="${video.id}"`;
      const existingRaw = studentPage.content?.raw || "";
      if (!existingRaw.includes(marker)) {
        const updatedContent = `${existingRaw}\n${candidatePageContent(video, mediaInfo, config.appUrl)}`;
        const updatePage = await wordpressFetch(
          `${config.pagesApiUrl}/${studentPage.id}`,
          config.authorization,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ content: updatedContent }),
          },
          15_000,
          sessionAuth,
        );
        if (!updatePage.ok) {
          return { synced: false, reason: `WordPress student page update failed with HTTP ${updatePage.status}.` };
        }
        studentPage = (await updatePage.json()) as WordPressPage;
        pageUrl = studentPage.link || pageUrl;
      }
    }

    if (!pageId || !pageUrl) {
      return { synced: false, reason: "WordPress returned an invalid student page record." };
    }

    if (profile) {
      updateRegisteredUser(profile.id, {
        applicationNumber: candidateId,
        wordpressPageId: String(pageId),
        wordpressPageUrl: pageUrl,
        cmsSyncStatus: "synced",
      });
    }

    const resolvedMediaId = mediaInfo ? String(mediaInfo.id) : video.cmsMediaId;
    const resolvedMediaUrl = mediaInfo ? mediaInfo.source_url : video.cmsMediaUrl;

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
    return {
      synced: false,
      reason: error instanceof Error ? error.message : "WordPress submission sync failed.",
    };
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

  let config: ReturnType<typeof getWordPressConfig>;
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
