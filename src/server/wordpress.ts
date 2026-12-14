import type { VideoRecord } from "./types";

type WordPressPost = {
  id: number;
  link: string;
};

export type WordPressSyncResult = {
  synced: boolean;
  cmsEntryId?: string;
  cmsUrl?: string;
  reason?: string;
};

function getWordPressConfig(): { apiUrl: string; authorization: string; appUrl: string } | null {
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

  return {
    apiUrl: `${parsedUrl.origin}/wp-json/wp/v2/posts`,
    authorization: `Basic ${Buffer.from(`${username}:${appPassword.replace(/\s/g, "")}`).toString(
      "base64",
    )}`,
    appUrl: appUrl.replace(/\/$/, ""),
  };
}

async function wordpressFetch(
  url: string,
  authorization: string,
  init: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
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

function postContent(video: VideoRecord, appUrl: string): string {
  const playerUrl = appUrl ? `${appUrl}/videos/${encodeURIComponent(video.id)}` : "";
  return [
    `<p>Submission ID: ${escapeHtml(video.id)}</p>`,
    `<p>Student: ${escapeHtml(video.author.name)}</p>`,
    `<p>Student email: ${escapeHtml(video.author.email)}</p>`,
    `<p>Assignment: ${escapeHtml(video.assignmentTitle || video.category)}</p>`,
    `<p>Review status: ${escapeHtml(video.moderationStatus)}</p>`,
    video.reviewComments ? `<p>Reviewer comments: ${escapeHtml(video.reviewComments)}</p>` : "",
    video.rejectionReason ? `<p>Rejection reason: ${escapeHtml(video.rejectionReason)}</p>` : "",
    playerUrl
      ? `<p><a href="${escapeHtml(playerUrl)}">Open the authenticated video review page</a></p>`
      : "",
  ].join("\n");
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

export async function syncWordPressSubmission(video: VideoRecord): Promise<WordPressSyncResult> {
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

  const slug = `video-submission-${video.id}`.toLowerCase().replace(/[^a-z0-9-]/g, "-");
  const payload = {
    title: `Video submission ${video.id}`,
    slug,
    status: "private",
    content: postContent(video, config.appUrl),
    comment_status: "closed",
    ping_status: "closed",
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
    return { synced: true, cmsEntryId: String(post.id), cmsUrl: post.link };
  } catch (error) {
    return {
      synced: false,
      reason: error instanceof Error ? error.message : "WordPress submission sync failed.",
    };
  }
}
