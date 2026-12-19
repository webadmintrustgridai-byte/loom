import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { getVideoById, updateVideo } from "./db";
import { runInBackground } from "./background";
import { videoFileExists, withLocalVideoFile } from "./storage";
import { generateUniqueId, syncTranscriptToGoogleSheets } from "./sheets";
import type { SpeechAnalyticsMetrics, TranscriptionStatus } from "./types";

const execFileAsync = promisify(execFile);

export type SttProvider = "openai" | "groq" | "deepgram";

export type TranscriptSegment = {
  time: number;
  text: string;
};

export const SUPPORTED_TRANSCRIPTION_LANGUAGES = [
  { code: "auto", label: "Auto-detect" },
  { code: "en", label: "English" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "pt", label: "Portuguese" },
  { code: "it", label: "Italian" },
  { code: "nl", label: "Dutch" },
  { code: "hi", label: "Hindi" },
  { code: "ja", label: "Japanese" },
  { code: "ko", label: "Korean" },
  { code: "zh", label: "Chinese" },
  { code: "ar", label: "Arabic" },
] as const;

export const MISSING_STT_KEY_MESSAGE =
  "Speech-to-text API key is not configured on the server. Set OPENAI_API_KEY, GROQ_API_KEY, or DEEPGRAM_API_KEY in .env to enable automatic transcription.";

const activeJobs = new Set<string>();

export function getDefaultTranscriptionLanguage(): string {
  return (process.env["STT_DEFAULT_LANGUAGE"] || "en").trim().toLowerCase() || "en";
}

export function getSttProviderConfig(): {
  configured: boolean;
  provider: SttProvider | null;
  apiKey: string | null;
} {
  const preferred = (process.env["STT_PROVIDER"] || "").trim().toLowerCase() as SttProvider | "";
  const openaiKey = process.env["OPENAI_API_KEY"]?.trim() || "";
  const groqKey = process.env["GROQ_API_KEY"]?.trim() || "";
  const deepgramKey = process.env["DEEPGRAM_API_KEY"]?.trim() || "";

  if (preferred === "openai" && openaiKey) {
    return { configured: true, provider: "openai", apiKey: openaiKey };
  }
  if (preferred === "groq" && groqKey) {
    return { configured: true, provider: "groq", apiKey: groqKey };
  }
  if (preferred === "deepgram" && deepgramKey) {
    return { configured: true, provider: "deepgram", apiKey: deepgramKey };
  }

  if (openaiKey) return { configured: true, provider: "openai", apiKey: openaiKey };
  if (groqKey) return { configured: true, provider: "groq", apiKey: groqKey };
  if (deepgramKey) return { configured: true, provider: "deepgram", apiKey: deepgramKey };

  return { configured: false, provider: null, apiKey: null };
}

export const SPEECH_ANALYTICS_DISCLAIMER =
  "Speech analytics measure word count, sentence length, speaking duration, and words per minute from the extracted transcript. They do not determine personality, honesty, or authenticity.";

/**
 * Computes exact Module 6 Speech Analytics from transcript segments and speaking duration.
 * - Average Words Per Sentence = Total Words / Total Sentences
 * - Words Per Minute = Total Words / Speaking Duration in Minutes
 */
export function calculateSpeechAnalytics(
  segments: TranscriptSegment[],
  durationSec: number,
): SpeechAnalyticsMetrics {
  const transcriptText = segments
    .map((s) => s.text.trim())
    .filter(Boolean)
    .join(" ")
    .trim();

  const words = transcriptText ? transcriptText.split(/\s+/).filter(Boolean) : [];
  const totalWords = words.length;

  let totalSentences = 0;
  if (transcriptText) {
    const sentenceMatches = transcriptText
      .split(/[.!?]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    totalSentences = sentenceMatches.length > 0 ? sentenceMatches.length : 1;
  }

  const avgWordsPerSentence =
    totalSentences > 0 ? Number((totalWords / totalSentences).toFixed(2)) : 0;

  const lastSegmentSec =
    segments.length > 0 ? Math.max(...segments.map((s) => Number(s.time) || 0)) : 0;
  const speakingDurationSec =
    durationSec > 0 ? durationSec : lastSegmentSec > 0 ? lastSegmentSec : 0;

  const durationMinutes = speakingDurationSec / 60;
  const wordsPerMinute =
    durationMinutes > 0 && totalWords > 0 ? Number((totalWords / durationMinutes).toFixed(2)) : 0;

  return {
    totalWords,
    totalSentences,
    avgWordsPerSentence,
    speakingDurationSec: Number(speakingDurationSec.toFixed(2)),
    wordsPerMinute,
    transcriptText,
    calculatedAt: new Date().toISOString(),
    disclaimer: SPEECH_ANALYTICS_DISCLAIMER,
  };
}

function formatTranscriptTextForSheet(segments: TranscriptSegment[], noSpeech: boolean): string {
  if (noSpeech && segments.length === 0) {
    return "[No audible speech detected]";
  }
  return segments
    .map((s) => {
      const mins = Math.floor(s.time / 60);
      const secs = Math.floor(s.time % 60);
      return `[${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}] ${s.text}`;
    })
    .join("\n");
}

async function extractAudioForTranscription(
  videoPath: string,
  originalFilename: string,
  mimeType: string,
): Promise<{
  buffer: Buffer;
  filename: string;
  mimeType: string;
  cleanup: () => Promise<void>;
}> {
  const ffmpegBin = process.env["FFMPEG_PATH"]?.trim() || "ffmpeg";
  const tempAudioPath = path.join(
    os.tmpdir(),
    `loom-stt-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.mp3`,
  );

  try {
    await execFileAsync(
      ffmpegBin,
      ["-y", "-i", videoPath, "-vn", "-ac", "1", "-ar", "16000", "-b:a", "64k", tempAudioPath],
      { timeout: 120_000 },
    );
    const buffer = await fs.promises.readFile(tempAudioPath);
    if (buffer.length > 0) {
      return {
        buffer,
        filename: `${path.parse(originalFilename).name || "audio"}.mp3`,
        mimeType: "audio/mpeg",
        cleanup: async () => {
          await fs.promises.unlink(tempAudioPath).catch(() => undefined);
        },
      };
    }
  } catch {
    // ffmpeg is optional; Whisper & Deepgram natively accept .webm, .mp4, .wav, .m4a, etc.
    await fs.promises.unlink(tempAudioPath).catch(() => undefined);
  }

  const buffer = await fs.promises.readFile(videoPath);
  return {
    buffer,
    filename: originalFilename || "recording.webm",
    mimeType: mimeType || "video/webm",
    cleanup: async () => undefined,
  };
}

type WhisperVerboseResponse = {
  text?: string;
  language?: string;
  segments?: Array<{
    start?: number;
    text?: string;
    no_speech_prob?: number;
  }>;
};

function parseWhisperResponse(data: WhisperVerboseResponse): {
  segments: TranscriptSegment[];
  detectedLanguage?: string;
  noSpeech: boolean;
} {
  const rawSegments = Array.isArray(data.segments) ? data.segments : [];
  const segments: TranscriptSegment[] = [];

  for (const seg of rawSegments) {
    const text = (seg.text || "").trim();
    if (!text) continue;
    // Filter hallucinated filler when Whisper itself flags very high no_speech_prob with tiny text
    if (typeof seg.no_speech_prob === "number" && seg.no_speech_prob > 0.9 && text.length < 24) {
      continue;
    }
    segments.push({
      time: Math.max(0, Math.round(seg.start ?? 0)),
      text,
    });
  }

  if (segments.length === 0 && typeof data.text === "string" && data.text.trim()) {
    segments.push({ time: 0, text: data.text.trim() });
  }

  return {
    segments,
    ...(data.language ? { detectedLanguage: data.language } : {}),
    noSpeech: segments.length === 0,
  };
}

async function transcribeWithOpenAiCompatible(
  endpoint: string,
  model: string,
  apiKey: string,
  buffer: Buffer,
  filename: string,
  mimeType: string,
  language: string,
): Promise<{
  segments: TranscriptSegment[];
  detectedLanguage?: string;
  noSpeech: boolean;
}> {
  const form = new FormData();
  const blob = new Blob([new Uint8Array(buffer)], { type: mimeType });
  form.append("file", blob, filename);
  form.append("model", model);
  form.append("response_format", "verbose_json");
  form.append("timestamp_granularities[]", "segment");
  if (language && language !== "auto") {
    form.append("language", language);
  }

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
    body: form,
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`STT provider HTTP ${res.status}: ${errBody.slice(0, 280) || res.statusText}`);
  }

  const data = (await res.json()) as WhisperVerboseResponse;
  return parseWhisperResponse(data);
}

type DeepgramResponse = {
  results?: {
    channels?: Array<{
      detected_language?: string;
      alternatives?: Array<{
        transcript?: string;
        paragraphs?: {
          paragraphs?: Array<{
            start?: number;
            sentences?: Array<{ text?: string; start?: number }>;
          }>;
        };
      }>;
    }>;
    utterances?: Array<{
      start?: number;
      transcript?: string;
    }>;
  };
};

async function transcribeWithDeepgram(
  apiKey: string,
  buffer: Buffer,
  mimeType: string,
  language: string,
): Promise<{
  segments: TranscriptSegment[];
  detectedLanguage?: string;
  noSpeech: boolean;
}> {
  const params = new URLSearchParams({
    model: "nova-2",
    smart_format: "true",
    punctuate: "true",
    utterances: "true",
  });
  if (language && language !== "auto") {
    params.set("language", language);
  } else {
    params.set("detect_language", "true");
  }

  const res = await fetch(`https://api.deepgram.com/v1/listen?${params.toString()}`, {
    method: "POST",
    headers: {
      Authorization: `Token ${apiKey}`,
      "Content-Type": mimeType || "video/webm",
    },
    body: new Uint8Array(buffer),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`Deepgram HTTP ${res.status}: ${errBody.slice(0, 280) || res.statusText}`);
  }

  const data = (await res.json()) as DeepgramResponse;
  const utterances = data.results?.utterances || [];
  const channel = data.results?.channels?.[0];
  const alt = channel?.alternatives?.[0];
  const segments: TranscriptSegment[] = [];

  for (const u of utterances) {
    const text = (u.transcript || "").trim();
    if (text) {
      segments.push({ time: Math.max(0, Math.round(u.start ?? 0)), text });
    }
  }

  if (segments.length === 0 && alt?.transcript?.trim()) {
    segments.push({ time: 0, text: alt.transcript.trim() });
  }

  return {
    segments,
    ...(channel?.detected_language ? { detectedLanguage: channel.detected_language } : {}),
    noSpeech: segments.length === 0,
  };
}

/**
 * Executes a real speech-to-text transcription job for a stored video.
 * Updates status in DB and syncs transcript & status to Google Sheets.
 */
export async function processTranscriptionJob(videoId: string): Promise<{
  status: TranscriptionStatus;
  segments: TranscriptSegment[];
  noSpeech: boolean;
  error?: string;
}> {
  const video = getVideoById(videoId);
  if (!video) {
    return { status: "Failed", segments: [], noSpeech: false, error: "Video not found" };
  }

  const language = video.transcriptionLanguage || getDefaultTranscriptionLanguage();
  const transcriptId = generateUniqueId("tr");

  if (activeJobs.has(videoId)) {
    return {
      status: video.transcriptionStatus || "Processing",
      segments: video.transcript || [],
      noSpeech: !!video.transcriptionNoSpeech,
    };
  }

  activeJobs.add(videoId);
  const nowIso = new Date().toISOString();

  try {
    updateVideo(videoId, {
      transcriptionStatus: "Processing",
      transcriptionLanguage: language,
      transcriptionError: undefined,
      transcriptionUpdatedAt: nowIso,
    });

    await syncTranscriptToGoogleSheets("processing", {
      transcriptId,
      videoId,
      userId: video.ownerId,
      transcriptText: "",
      language,
      transcriptionStatus: "Processing",
      createdAt: nowIso,
    });

    const stt = getSttProviderConfig();
    if (!stt.configured || !stt.provider || !stt.apiKey) {
      updateVideo(videoId, {
        transcriptionStatus: "Failed",
        transcriptionError: MISSING_STT_KEY_MESSAGE,
        transcriptionUpdatedAt: new Date().toISOString(),
      });
      await syncTranscriptToGoogleSheets("failed", {
        transcriptId,
        videoId,
        userId: video.ownerId,
        transcriptText: "",
        language,
        transcriptionStatus: "Failed",
        createdAt: nowIso,
      });
      return {
        status: "Failed",
        segments: [],
        noSpeech: false,
        error: MISSING_STT_KEY_MESSAGE,
      };
    }

    if (video.isSample || !(await videoFileExists(video.storageKey))) {
      const msg = "No stored media binary found for this video.";
      updateVideo(videoId, {
        transcriptionStatus: "Failed",
        transcriptionError: msg,
        transcriptionUpdatedAt: new Date().toISOString(),
      });
      await syncTranscriptToGoogleSheets("failed", {
        transcriptId,
        videoId,
        userId: video.ownerId,
        transcriptText: "",
        language,
        transcriptionStatus: "Failed",
        createdAt: nowIso,
      });
      return { status: "Failed", segments: [], noSpeech: false, error: msg };
    }

    const audio = await withLocalVideoFile(video.storageKey, (videoPath) =>
      extractAudioForTranscription(videoPath, video.originalFilename, video.mimeType),
    );

    try {
      let result: {
        segments: TranscriptSegment[];
        detectedLanguage?: string;
        noSpeech: boolean;
      };

      if (stt.provider === "openai") {
        result = await transcribeWithOpenAiCompatible(
          "https://api.openai.com/v1/audio/transcriptions",
          "whisper-1",
          stt.apiKey,
          audio.buffer,
          audio.filename,
          audio.mimeType,
          language,
        );
      } else if (stt.provider === "groq") {
        result = await transcribeWithOpenAiCompatible(
          "https://api.groq.com/openai/v1/audio/transcriptions",
          "whisper-large-v3-turbo",
          stt.apiKey,
          audio.buffer,
          audio.filename,
          audio.mimeType,
          language,
        );
      } else {
        result = await transcribeWithDeepgram(stt.apiKey, audio.buffer, audio.mimeType, language);
      }

      const finalLanguage =
        language === "auto" && result.detectedLanguage ? result.detectedLanguage : language;
      const completedAt = new Date().toISOString();
      const speechAnalytics = calculateSpeechAnalytics(result.segments, video.durationSec || 0);

      updateVideo(videoId, {
        transcript: result.segments,
        transcriptionStatus: "Completed",
        transcriptionLanguage: finalLanguage,
        transcriptionProvider: stt.provider,
        transcriptionNoSpeech: result.noSpeech,
        transcriptionError: undefined,
        transcriptionUpdatedAt: completedAt,
        speechAnalytics,
      });

      await syncTranscriptToGoogleSheets("completed", {
        transcriptId,
        videoId,
        userId: video.ownerId,
        transcriptText: formatTranscriptTextForSheet(result.segments, result.noSpeech),
        language: finalLanguage,
        transcriptionStatus: "Completed",
        createdAt: completedAt,
      });

      return {
        status: "Completed",
        segments: result.segments,
        noSpeech: result.noSpeech,
      };
    } finally {
      await audio.cleanup();
    }
  } catch (err) {
    // Provider responses can contain account details, so they go to the log, not to the student.
    console.error(`[transcription] ${videoId} failed:`, err);
    const message = "Speech-to-text transcription failed. Please try again.";
    const failedAt = new Date().toISOString();
    updateVideo(videoId, {
      transcriptionStatus: "Failed",
      transcriptionError: message,
      transcriptionUpdatedAt: failedAt,
    });
    await syncTranscriptToGoogleSheets("failed", {
      transcriptId,
      videoId,
      userId: video.ownerId,
      transcriptText: "",
      language,
      transcriptionStatus: "Failed",
      createdAt: failedAt,
    });
    return { status: "Failed", segments: [], noSpeech: false, error: message };
  } finally {
    activeJobs.delete(videoId);
  }
}

/**
 * Enqueues a non-blocking background transcription job for the given video.
 */
export function enqueueTranscriptionJob(
  videoId: string,
  options?: { language?: string | undefined },
): { queued: boolean; status: TranscriptionStatus } {
  const video = getVideoById(videoId);
  if (!video) {
    return { queued: false, status: "Failed" };
  }

  const language =
    options?.language?.trim() || video.transcriptionLanguage || getDefaultTranscriptionLanguage();
  const nowIso = new Date().toISOString();

  updateVideo(videoId, {
    transcriptionStatus: "Queued",
    transcriptionLanguage: language,
    transcriptionError: undefined,
    transcriptionNoSpeech: false,
    transcriptionUpdatedAt: nowIso,
  });

  runInBackground("transcription", async () => {
    await syncTranscriptToGoogleSheets("queued", {
      transcriptId: generateUniqueId("tr"),
      videoId,
      userId: video.ownerId,
      transcriptText: "",
      language,
      transcriptionStatus: "Queued",
      createdAt: nowIso,
    });
    await processTranscriptionJob(videoId);
  });

  return { queued: true, status: "Queued" };
}
