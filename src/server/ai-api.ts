import { getAuthenticatedUser } from "./auth";
import { recordActivityLog } from "./enterprise";
import { err, json, readJsonObject, tooManyRequests } from "./http";
import { checkSharedRateLimit } from "./security";
import {
  createAuthorizedAvatar,
  generateAiScript,
  generateExternalAvatarVideo,
  getAiProvidersStatus,
  listAvatarsForUser,
  synthesizeAiVoice,
  type AvatarProfileRecord,
} from "./ai-providers";

const FILLER_PATTERN = /\b(um+|uh+|like|you know|basically|actually|literally|sort of|kind of)\b/gi;

export function analyzeSpeechTranscript(text: string, durationSec = 30) {
  const cleaned = text.trim();
  const words = cleaned ? cleaned.split(/\s+/) : [];
  const matches = cleaned.match(FILLER_PATTERN) || [];
  const fillerCounts: Record<string, number> = {};
  for (const m of matches) {
    const key = m.toLowerCase();
    fillerCounts[key] = (fillerCounts[key] || 0) + 1;
  }
  const wpm = durationSec > 0 ? Math.round((words.length / durationSec) * 60) : 0;
  const cleanedScript = cleaned
    .replace(FILLER_PATTERN, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.!?])/g, "$1")
    .trim();

  const pacingAdvice =
    wpm === 0
      ? "Provide speech text to evaluate pacing."
      : wpm < 110
        ? `Current pace (~${wpm} WPM) is slow — increase energy slightly to 130–150 WPM.`
        : wpm > 165
          ? `Current pace (~${wpm} WPM) is fast — pause 0.4s between key points for clarity.`
          : `Optimal presenter pace (~${wpm} WPM).`;

  return {
    wordCount: words.length,
    fillerCount: matches.length,
    fillerBreakdown: fillerCounts,
    estimatedWpm: wpm,
    pacingAdvice,
    cleanedScript,
  };
}

export async function handleAiApiRequest(
  request: Request,
  url: URL,
  method: string,
): Promise<Response | null> {
  const pathname = url.pathname;
  if (!pathname.startsWith("/api/ai/")) return null;

  const user = getAuthenticatedUser(request);
  if (method === "POST") {
    // Each of these calls is billed by an outside provider.
    if (user.role === "student") return err("Forbidden: AI tools are not available.", 403);
    const limit = await checkSharedRateLimit(request, "ai_tools", 20, 60 * 60_000, user.id);
    if (!limit.allowed) {
      return tooManyRequests("AI usage limit reached. Please try later.", limit.retryAfterSec);
    }
  }

  if (pathname === "/api/ai/providers/status" && method === "GET") {
    return json(getAiProvidersStatus());
  }

  if (pathname === "/api/ai/avatars" && method === "GET") {
    return json({ avatars: listAvatarsForUser(user.id, user.organizationId) });
  }

  if (pathname === "/api/ai/avatars" && method === "POST") {
    if (user.role === "viewer") {
      return err("Forbidden: Viewers cannot create AI avatars.", 403);
    }
    const body = await readJsonObject(request);

    const name = typeof body["name"] === "string" ? body["name"].trim() : "";
    const category =
      body["category"] === "custom_personal" ||
      body["category"] === "authorized_resemblance" ||
      body["category"] === "brand_presenter"
        ? body["category"]
        : "custom_personal";
    const attire =
      body["attire"] === "formal" ||
      body["attire"] === "corporate" ||
      body["attire"] === "casual" ||
      body["attire"] === "traditional" ||
      body["attire"] === "custom"
        ? body["attire"]
        : "corporate";
    const consentGranted = body["consentGranted"] === true;

    if (!name) return err("Avatar name is required.", 400);
    if (!consentGranted) {
      return err(
        "Explicit permission and likeness consent (consentGranted: true) is required for personal or custom avatars.",
        403,
      );
    }

    const avatar: AvatarProfileRecord = createAuthorizedAvatar({
      ownerId: user.id,
      organizationId: user.organizationId,
      name,
      category,
      attire,
      voiceId: typeof body["voiceId"] === "string" ? body["voiceId"] : "nova",
      consentGranted,
      consentVersion:
        typeof body["consentVersion"] === "string" ? body["consentVersion"] : "v1.0-explicit",
    });

    recordActivityLog({
      userId: user.id,
      actorName: user.name,
      actorEmail: user.email,
      userCategory: user.userCategory || "direct_user",
      ...(user.organizationId ? { organizationId: user.organizationId } : {}),
      action: "avatar.created_with_consent",
      entityType: "AvatarProfiles",
      entityId: avatar.id,
      details: `Created authorized avatar "${avatar.name}" (${avatar.category}, ${avatar.attire})`,
    });

    return json({ success: true, avatar }, 201);
  }

  if (pathname === "/api/ai/script" && method === "POST") {
    const body = await readJsonObject(request);
    if (typeof body["productName"] !== "string" || !body["productName"].trim()) {
      return err("productName is required.", 400);
    }
    const res = await generateAiScript({
      productName: body["productName"].trim(),
      productDescription:
        typeof body["productDescription"] === "string" ? body["productDescription"] : "",
      productFeatures: typeof body["productFeatures"] === "string" ? body["productFeatures"] : "",
      targetAudience:
        typeof body["targetAudience"] === "string" ? body["targetAudience"] : "General",
      durationSec: typeof body["durationSec"] === "number" ? body["durationSec"] : 45,
      language: typeof body["language"] === "string" ? body["language"] : "English",
    });
    return json(res, res.configured ? 200 : 200);
  }

  if (pathname === "/api/ai/voice" && method === "POST") {
    const body = await readJsonObject(request);
    if (typeof body["text"] !== "string" || !body["text"].trim()) {
      return err("Script text is required for speech synthesis.", 400);
    }
    const res = await synthesizeAiVoice({
      text: body["text"].trim(),
      voiceId: typeof body["voiceId"] === "string" ? body["voiceId"] : "nova",
      language: typeof body["language"] === "string" ? body["language"] : "en",
      style: typeof body["style"] === "string" ? body["style"] : "professional",
    });
    return json(res, 200);
  }

  if (pathname === "/api/ai/avatar-video" && method === "POST") {
    const body = await readJsonObject(request);
    if (typeof body["script"] !== "string" || !body["script"].trim()) {
      return err("script is required.", 400);
    }
    const res = await generateExternalAvatarVideo({
      avatarId: typeof body["avatarId"] === "string" ? body["avatarId"] : "av-exec-1",
      script: body["script"].trim(),
      voiceId: typeof body["voiceId"] === "string" ? body["voiceId"] : "nova",
      backgroundUrl: typeof body["backgroundUrl"] === "string" ? body["backgroundUrl"] : undefined,
    });
    return json(res, 200);
  }

  if (pathname === "/api/ai/speech-analyze" && method === "POST") {
    const body = await readJsonObject(request);
    const text = typeof body["text"] === "string" ? body["text"] : "";
    const durationSec = typeof body["durationSec"] === "number" ? body["durationSec"] : 30;
    return json(analyzeSpeechTranscript(text, durationSec));
  }

  return err(`AI endpoint not found: ${method} ${pathname}`, 404);
}
