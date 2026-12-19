import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { getDefaultDataFilePath, readJsonFileSync, writeJsonFileSync } from "./json-persistence";

/**
 * Server-only AI Provider Integrations for Loom Studio Part 5.
 * All API keys remain strictly on the backend (process.env).
 */

export type AiProvidersStatus = {
  script: { configured: boolean; provider: "openai" | "gemini" | null; missingMessage?: string };
  voice: {
    configured: boolean;
    provider: "openai-tts" | "elevenlabs" | null;
    missingMessage?: string;
  };
  avatarVideo: { configured: boolean; provider: "heygen" | "did" | null; missingMessage?: string };
};

export type AvatarProfileRecord = {
  id: string;
  ownerId: string;
  organizationId?: string | undefined;
  name: string;
  category: "ready_made" | "custom_personal" | "authorized_resemblance" | "brand_presenter";
  attire: "formal" | "corporate" | "casual" | "traditional" | "custom";
  voiceId: string;
  consentGranted: boolean;
  consentVersion: string;
  consentedAt: string;
  previewBadgeColor: string;
};

export const READY_MADE_AVATARS: AvatarProfileRecord[] = [
  {
    id: "av-exec-1",
    ownerId: "system",
    name: "Aria — Executive Presenter",
    category: "ready_made",
    attire: "corporate",
    voiceId: "nova",
    consentGranted: true,
    consentVersion: "platform-licensed-v1",
    consentedAt: "2026-01-01T00:00:00Z",
    previewBadgeColor: "#10b981",
  },
  {
    id: "av-tech-2",
    ownerId: "system",
    name: "Liam — Product Specialist",
    category: "ready_made",
    attire: "casual",
    voiceId: "onyx",
    consentGranted: true,
    consentVersion: "platform-licensed-v1",
    consentedAt: "2026-01-01T00:00:00Z",
    previewBadgeColor: "#0ea5e9",
  },
  {
    id: "av-brand-3",
    ownerId: "system",
    name: "Meera — Brand Ambassador",
    category: "brand_presenter",
    attire: "traditional",
    voiceId: "shimmer",
    consentGranted: true,
    consentVersion: "platform-licensed-v1",
    consentedAt: "2026-01-01T00:00:00Z",
    previewBadgeColor: "#14b8a6",
  },
];

function getAvatarsDbPath(): string {
  return process.env["AVATARS_DATABASE_FILE"] || getDefaultDataFilePath("avatars-db.json");
}

function loadCustomAvatars(): AvatarProfileRecord[] {
  const parsed = readJsonFileSync(getAvatarsDbPath(), "avatars");
  return Array.isArray(parsed) ? (parsed as AvatarProfileRecord[]) : [];
}

function saveCustomAvatars(rows: AvatarProfileRecord[]): void {
  writeJsonFileSync(getAvatarsDbPath(), rows, "avatars");
}

export function listAvatarsForUser(userId: string, organizationId?: string): AvatarProfileRecord[] {
  const custom = loadCustomAvatars().filter(
    (a) => a.ownerId === userId || (organizationId && a.organizationId === organizationId),
  );
  return [...custom, ...READY_MADE_AVATARS];
}

export function createAuthorizedAvatar(input: {
  ownerId: string;
  organizationId?: string | undefined;
  name: string;
  category: AvatarProfileRecord["category"];
  attire: AvatarProfileRecord["attire"];
  voiceId: string;
  consentGranted: boolean;
  consentVersion?: string;
}): AvatarProfileRecord {
  if (!input.consentGranted) {
    throw new Error(
      "Explicit permission and likeness consent (consentGranted=true) is required before creating a personal or resemblance avatar.",
    );
  }
  const record: AvatarProfileRecord = {
    id: `av-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
    ownerId: input.ownerId,
    ...(input.organizationId ? { organizationId: input.organizationId } : {}),
    name: input.name.trim(),
    category: input.category,
    attire: input.attire,
    voiceId: input.voiceId || "nova",
    consentGranted: true,
    consentVersion: input.consentVersion || "v1.0-explicit-consent",
    consentedAt: new Date().toISOString(),
    previewBadgeColor: "#059669",
  };
  const existing = loadCustomAvatars();
  existing.unshift(record);
  saveCustomAvatars(existing);
  return record;
}

export function getAiProvidersStatus(): AiProvidersStatus {
  const openaiKey = (process.env["OPENAI_API_KEY"] || "").trim();
  const geminiKey = (process.env["GEMINI_API_KEY"] || "").trim();
  const elevenKey = (process.env["ELEVENLABS_API_KEY"] || "").trim();
  const heygenKey = (process.env["HEYGEN_API_KEY"] || "").trim();
  const didKey = (process.env["DID_API_KEY"] || "").trim();

  return {
    script: openaiKey
      ? { configured: true, provider: "openai" }
      : geminiKey
        ? { configured: true, provider: "gemini" }
        : {
            configured: false,
            provider: null,
            missingMessage:
              "Set OPENAI_API_KEY or GEMINI_API_KEY in .env on the server to enable AI script generation.",
          },
    voice: openaiKey
      ? { configured: true, provider: "openai-tts" }
      : elevenKey
        ? { configured: true, provider: "elevenlabs" }
        : {
            configured: false,
            provider: null,
            missingMessage:
              "Set OPENAI_API_KEY or ELEVENLABS_API_KEY in .env on the server to enable AI voice synthesis.",
          },
    avatarVideo: heygenKey
      ? { configured: true, provider: "heygen" }
      : didKey
        ? { configured: true, provider: "did" }
        : {
            configured: false,
            provider: null,
            missingMessage:
              "Set HEYGEN_API_KEY or DID_API_KEY in .env on the server for external AI avatar video generation (or render Product-to-Video directly using your uploaded images & voiceover).",
          },
  };
}

export async function generateAiScript(input: {
  productName: string;
  productDescription: string;
  productFeatures: string;
  targetAudience: string;
  durationSec: number;
  language: string;
}): Promise<
  | {
      configured: true;
      provider: "openai" | "gemini";
      script: string;
      scenes: Array<{ title: string; narration: string; durationSec: number }>;
    }
  | { configured: false; provider: null; missingMessage: string }
> {
  const status = getAiProvidersStatus();
  if (!status.script.configured || !status.script.provider) {
    return {
      configured: false,
      provider: null,
      missingMessage: status.script.missingMessage || "AI script provider not configured.",
    };
  }

  const prompt = `Write a concise ${input.durationSec}-second promotional video script in ${input.language} for:
Product: ${input.productName}
Description: ${input.productDescription}
Key Features: ${input.productFeatures}
Target Audience: ${input.targetAudience}
Return ONLY valid JSON: { "script": "full spoken script", "scenes": [{ "title": "Scene title", "narration": "spoken lines", "durationSec": 10 }] }`;

  if (status.script.provider === "openai") {
    const apiKey = process.env["OPENAI_API_KEY"]!.trim();
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: process.env["OPENAI_SCRIPT_MODEL"] || "gpt-4o-mini",
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "You are a concise product video scriptwriter." },
          { role: "user", content: prompt },
        ],
      }),
    });
    if (!res.ok) {
      throw new Error(`OpenAI script API error (${res.status})`);
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = json.choices?.[0]?.message?.content || "{}";
    const parsed = JSON.parse(content) as {
      script?: string;
      scenes?: Array<{ title: string; narration: string; durationSec: number }>;
    };
    return {
      configured: true,
      provider: "openai",
      script: parsed.script || content,
      scenes: Array.isArray(parsed.scenes) ? parsed.scenes : [],
    };
  }

  // Gemini provider
  const geminiKey = process.env["GEMINI_API_KEY"]!.trim();
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(
      geminiKey,
    )}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json" },
      }),
    },
  );
  if (!res.ok) {
    throw new Error(`Gemini script API error (${res.status})`);
  }
  const json = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const raw = json.candidates?.[0]?.content?.parts?.[0]?.text || "{}";
  const parsed = JSON.parse(raw) as {
    script?: string;
    scenes?: Array<{ title: string; narration: string; durationSec: number }>;
  };
  return {
    configured: true,
    provider: "gemini",
    script: parsed.script || raw,
    scenes: Array.isArray(parsed.scenes) ? parsed.scenes : [],
  };
}

export async function synthesizeAiVoice(input: {
  text: string;
  voiceId: string;
  language: string;
  style?: string;
}): Promise<
  | {
      configured: true;
      provider: "openai-tts" | "elevenlabs";
      mimeType: string;
      audioBase64: string;
    }
  | { configured: false; provider: null; missingMessage: string }
> {
  const status = getAiProvidersStatus();
  if (!status.voice.configured || !status.voice.provider) {
    return {
      configured: false,
      provider: null,
      missingMessage: status.voice.missingMessage || "AI voice provider not configured.",
    };
  }

  if (status.voice.provider === "openai-tts") {
    const apiKey = process.env["OPENAI_API_KEY"]!.trim();
    const res = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "tts-1",
        voice: input.voiceId || "nova",
        input: input.text,
      }),
    });
    if (!res.ok) throw new Error(`OpenAI TTS error (${res.status})`);
    const buf = Buffer.from(await res.arrayBuffer());
    return {
      configured: true,
      provider: "openai-tts",
      mimeType: "audio/mpeg",
      audioBase64: buf.toString("base64"),
    };
  }

  const elevenKey = process.env["ELEVENLABS_API_KEY"]!.trim();
  const voiceId = input.voiceId || "21m00Tcm4TlvDq8ikWAM";
  const res = await fetch(
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
    {
      method: "POST",
      headers: {
        "xi-api-key": elevenKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        text: input.text,
        model_id: "eleven_multilingual_v2",
      }),
    },
  );
  if (!res.ok) throw new Error(`ElevenLabs TTS error (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  return {
    configured: true,
    provider: "elevenlabs",
    mimeType: "audio/mpeg",
    audioBase64: buf.toString("base64"),
  };
}

export async function generateExternalAvatarVideo(input: {
  avatarId: string;
  script: string;
  voiceId: string;
  backgroundUrl?: string | undefined;
}): Promise<
  | { configured: true; provider: "heygen" | "did"; jobId: string; status: string }
  | { configured: false; provider: null; missingMessage: string }
> {
  const status = getAiProvidersStatus();
  if (!status.avatarVideo.configured || !status.avatarVideo.provider) {
    return {
      configured: false,
      provider: null,
      missingMessage:
        status.avatarVideo.missingMessage || "External AI avatar video provider not configured.",
    };
  }

  if (status.avatarVideo.provider === "heygen") {
    const key = process.env["HEYGEN_API_KEY"]!.trim();
    const res = await fetch("https://api.heygen.com/v2/video/generate", {
      method: "POST",
      headers: {
        "X-Api-Key": key,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        video_inputs: [
          {
            character: { type: "avatar", avatar_id: input.avatarId },
            voice: { type: "text", input_text: input.script, voice_id: input.voiceId },
          },
        ],
      }),
    });
    if (!res.ok) throw new Error(`HeyGen API error (${res.status})`);
    const data = (await res.json()) as { data?: { video_id?: string } };
    return {
      configured: true,
      provider: "heygen",
      jobId: data.data?.video_id || `heygen-${Date.now()}`,
      status: "processing",
    };
  }

  const didKey = process.env["DID_API_KEY"]!.trim();
  const res = await fetch("https://api.d-id.com/talks", {
    method: "POST",
    headers: {
      Authorization: `Basic ${didKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      script: { type: "text", input: input.script },
    }),
  });
  if (!res.ok) throw new Error(`D-ID API error (${res.status})`);
  const data = (await res.json()) as { id?: string };
  return {
    configured: true,
    provider: "did",
    jobId: data.id || `did-${Date.now()}`,
    status: "processing",
  };
}
