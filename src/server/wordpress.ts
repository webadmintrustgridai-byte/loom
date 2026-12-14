import type { VideoRecord } from "./types";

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
  mediaApiUrl: string;
  meApiUrl: string;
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
    mediaApiUrl: `${parsedUrl.origin}/wp-json/wp/v2/media`,
    meApiUrl: `${parsedUrl.origin}/wp-json/wp/v2/users/me`,
    authorization: `Basic ${Buffer.from(`${username}:${appPassword.replace(/\s/g, "")}`).toString(
      "base64",
    )}`,
    appUrl: appUrl.replace(/\/$/, ""),
    uploadMedia: process.env["CMS_WORDPRESS_UPLOAD_MEDIA"] === "true",
    webhookUrl: process.env["CMS_WEBHOOK_URL"]?.trim() || "",
    webhookSecret: process.env["CMS_WEBHOOK_SECRET"]?.trim() || "",
  };
}

async function wordpressFetch(
  url: string,
  authorization: string,
  init: RequestInit,
  timeoutMs = 15_000,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      redirect: "error",
      headers: {
        Authorization: authorization,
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
    video.applicationNumber
      ? `<p>Application number: ${escapeHtml(video.applicationNumber)}</p>`
      : "",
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
): Promise<WordPressPost | null> {
  const searchUrl = new URL(apiUrl);
  searchUrl.searchParams.set("slug", slug);
  searchUrl.searchParams.set("status", "private");
  searchUrl.searchParams.set("_fields", "id,link");
  const response = await wordpressFetch(searchUrl.toString(), authorization, { method: "GET" });
  if (!response.ok) {
    throw new Error(`WordPress lookup failed with HTTP ${response.status}.`);
  }
  const posts = (await response.json()) as WordPressPost[];
  return posts[0] || null;
}

export async function uploadMediaToWordPress(
  mediaApiUrl: string,
  authorization: string,
  video: VideoRecord,
  fileBuffer: Buffer,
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

  let mediaInfo: WordPressMedia | null = null;
  if (config.uploadMedia && options?.fileBuffer && !video.cmsMediaId) {
    try {
      mediaInfo = await uploadMediaToWordPress(
        config.mediaApiUrl,
        config.authorization,
        video,
        options.fileBuffer,
      );
    } catch (err) {
      return {
        synced: false,
        reason: err instanceof Error ? err.message : "WordPress media upload failed.",
      };
    }
  }

  const slug = `video-submission-${video.id}`.toLowerCase().replace(/[^a-z0-9-]/g, "-");
  const payload = {
    title: `Video submission ${video.id}`,
    slug,
    status: "private",
    content: postContent(
      video,
      config.appUrl,
      mediaInfo ? { id: mediaInfo.id, sourceUrl: mediaInfo.source_url } : undefined,
    ),
    comment_status: "closed",
    ping_status: "closed",
    ...(mediaInfo ? { featured_media: mediaInfo.id } : {}),
  };

  try {
    const existing = video.cmsEntryId
      ? { id: Number(video.cmsEntryId), link: video.cmsUrl || "" }
      : await readPost(config.apiUrl, config.authorization, slug);
    const endpoint = existing ? `${config.apiUrl}/${existing.id}` : config.apiUrl;
    const response = await wordpressFetch(endpoint, config.authorization, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      return {
        synced: false,
        reason: `WordPress submission sync failed with HTTP ${response.status}.`,
      };
    }

    const post = (await response.json()) as WordPressPost;
    if (!Number.isInteger(post.id) || !post.link) {
      return { synced: false, reason: "WordPress returned an invalid submission record." };
    }

    await notifyCmsWebhook(config.webhookUrl, config.webhookSecret, {
      event: "cms.submission_synced",
      submissionId: video.id,
      cmsEntryId: String(post.id),
      cmsUrl: post.link,
      ...(mediaInfo ? { cmsMediaId: String(mediaInfo.id), cmsMediaUrl: mediaInfo.source_url } : {}),
      studentEmail: video.author.email,
      status: video.submissionStatus || video.moderationStatus,
    });

    return {
      synced: true,
      cmsEntryId: String(post.id),
      cmsUrl: post.link,
      ...(mediaInfo ? { cmsMediaId: String(mediaInfo.id), cmsMediaUrl: mediaInfo.source_url } : {}),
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
  const mediaUploadEnabled = process.env["CMS_WORDPRESS_UPLOAD_MEDIA"] === "true";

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
    const res = await wordpressFetch(
      config.meApiUrl,
      config.authorization,
      { method: "GET" },
      10_000,
    );
    if (!res.ok) {
      return {
        configured: true,
        connected: false,
        cmsOrigin: config.origin,
        postType,
        mediaUploadEnabled,
        error: `WordPress REST authentication returned HTTP ${res.status}. Verify Application Password is enabled for this WordPress user.`,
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
