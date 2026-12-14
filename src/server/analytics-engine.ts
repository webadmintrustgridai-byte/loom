import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { canViewVideo } from "./auth";
import { getVideoById } from "./db";
import { isSuperAdmin, recordActivityLog } from "./enterprise";
import type { VideoAuthor, VideoRecord } from "./types";

const FILLER_REGEX = /\b(um+|uh+|like|you know|basically|actually|literally|sort of|kind of)\b/gi;
const STOP_WORDS = new Set([
  "the",
  "and",
  "for",
  "that",
  "this",
  "with",
  "you",
  "are",
  "was",
  "were",
  "have",
  "has",
  "had",
  "from",
  "they",
  "will",
  "would",
  "can",
  "could",
  "our",
  "your",
  "into",
  "about",
  "what",
  "when",
  "where",
  "which",
  "who",
  "how",
  "all",
  "not",
  "but",
  "just",
  "more",
  "some",
]);

export type SpeechAnalyticsMeasured = {
  dataSource: "measured";
  hasTranscript: boolean;
  speakingDurationSec: number;
  wordCount: number;
  averageWpm: number;
  speakingSpeedLabel: "Not Measured" | "Slow" | "Balanced" | "Fast";
  pauseCount: number;
  fillerWordCount: number;
  fillerBreakdown: Record<string, number>;
  language: string;
  clarityScore: number | null;
  pronunciationFeedback: string[];
  keywords: string[];
  topics: string[];
  transcript: Array<{ time: number; text: string }>;
};

export type EmotionFeedbackSection = {
  ethicalDisclaimer: string;
  selectedTone: string; // self-reported
  selfReportedMood: string; // self-reported
  audienceFeedback: string; // user-controlled / self-reported
  measuredDeliveryIndicators: {
    paceStability: string;
    pauseRhythm: string;
  };
  recommendations: string[]; // coaching suggestions
};

export type PsychometricAssessmentSection = {
  ethicalDisclaimer: string;
  communicationPreference: "visual-structured" | "storytelling" | "data-driven" | "conversational";
  learningPreference: "visual" | "auditory" | "reading-writing" | "kinesthetic";
  confidenceRatings: {
    openingClarity: number;
    voiceSteady: number;
    audienceEngagement: number;
    handlingQuestions: number;
  };
  confidenceScorePct: number;
  userNotes: string;
  personalDevelopmentSuggestions: string[];
};

export type BodyLanguageGuidanceSection = {
  ethicalDisclaimer: string;
  dataSource: "measured" | "self_reported";
  cameraFraming: string;
  postureVisibility: string;
  gestureFrequency: string;
  headPositioning: string;
  movementWithinFramePct: number | null;
  presentationPositioning: string;
  coachingSuggestions: string[];
};

export type AnalyticsReportRecord = {
  id: string;
  videoId: string;
  videoTitle: string;
  ownerId: string;
  organizationId?: string | undefined;
  createdAt: string;
  speech: SpeechAnalyticsMeasured;
  emotionFeedback: EmotionFeedbackSection;
  psychometric: PsychometricAssessmentSection;
  bodyLanguage: BodyLanguageGuidanceSection;
};

function getAnalyticsDbPath(): string {
  return (
    process.env["ANALYTICS_REPORTS_FILE"] ||
    path.join(process.cwd(), "data", "analytics-reports-db.json")
  );
}

function loadReports(): AnalyticsReportRecord[] {
  try {
    const file = getAnalyticsDbPath();
    if (!fs.existsSync(file)) return [];
    const parsed = JSON.parse(fs.readFileSync(file, "utf-8"));
    return Array.isArray(parsed) ? (parsed as AnalyticsReportRecord[]) : [];
  } catch {
    return [];
  }
}

function saveReports(reports: AnalyticsReportRecord[]): void {
  const file = getAnalyticsDbPath();
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.tmp.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(reports, null, 2), "utf-8");
  fs.renameSync(tmp, file);
}

export function computeSpeechAnalytics(video: VideoRecord): SpeechAnalyticsMeasured {
  const transcript = Array.isArray(video.transcript) ? video.transcript : [];
  const language = video.transcriptionLanguage || "en";

  if (transcript.length === 0) {
    return {
      dataSource: "measured",
      hasTranscript: false,
      speakingDurationSec: 0,
      wordCount: 0,
      averageWpm: 0,
      speakingSpeedLabel: "Not Measured",
      pauseCount: 0,
      fillerWordCount: 0,
      fillerBreakdown: {},
      language,
      clarityScore: null,
      pronunciationFeedback: [
        "No transcript available yet. Run Speech-to-Text on this video to generate measured speech metrics.",
      ],
      keywords: [],
      topics: [],
      transcript: [],
    };
  }

  const fullText = transcript
    .map((s) => s.text)
    .join(" ")
    .trim();
  const words = fullText ? fullText.split(/\s+/) : [];
  const wordCount = words.length;

  // Estimate speaking duration from segment timestamps & video duration
  const firstTime = transcript[0]?.time ?? 0;
  const lastTime = transcript[transcript.length - 1]?.time ?? firstTime;
  const estimatedLastSegDur = Math.max(
    2,
    Math.round((transcript[transcript.length - 1]?.text.split(/\s+/).length || 5) / 2.3),
  );
  const rawSpan = lastTime - firstTime + estimatedLastSegDur;
  const speakingDurationSec = Math.max(
    1,
    video.durationSec > 0 ? Math.min(video.durationSec, rawSpan) : rawSpan,
  );

  const averageWpm = Math.round((wordCount / speakingDurationSec) * 60);
  const speakingSpeedLabel: SpeechAnalyticsMeasured["speakingSpeedLabel"] =
    averageWpm < 110 ? "Slow" : averageWpm > 165 ? "Fast" : "Balanced";

  // Pause detection: gaps >= 2 seconds between transcript segments beyond expected reading time
  let pauseCount = 0;
  for (let i = 1; i < transcript.length; i++) {
    const prev = transcript[i - 1]!;
    const curr = transcript[i]!;
    const prevWords = prev.text.trim().split(/\s+/).length;
    const expectedSec = Math.max(1, prevWords / 2.5);
    const gap = curr.time - (prev.time + expectedSec);
    if (gap >= 1.8) {
      pauseCount++;
    }
  }

  // Filler word detection
  const fillerMatches = fullText.match(FILLER_REGEX) || [];
  const fillerBreakdown: Record<string, number> = {};
  for (const m of fillerMatches) {
    const k = m.toLowerCase();
    fillerBreakdown[k] = (fillerBreakdown[k] || 0) + 1;
  }

  // Keyword & Topic extraction via token frequency
  const freq = new Map<string, number>();
  for (const rawWord of words) {
    const clean = rawWord.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (clean.length < 4 || STOP_WORDS.has(clean)) continue;
    freq.set(clean, (freq.get(clean) || 0) + 1);
  }
  const sortedTokens = Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([word]) => word);
  const keywords = sortedTokens.slice(0, 8);
  const topics = sortedTokens.slice(0, 3).map((t) => t.charAt(0).toUpperCase() + t.slice(1));

  // Clarity & Pronunciation indicators
  const fillerPenalty = Math.min(30, fillerMatches.length * 4);
  const pacePenalty = averageWpm > 175 || (averageWpm > 0 && averageWpm < 95) ? 15 : 0;
  const clarityScore = Math.max(40, Math.min(100, 96 - fillerPenalty - pacePenalty));

  const pronunciationFeedback: string[] = [];
  if (averageWpm > 170) {
    pronunciationFeedback.push(
      `Speaking speed (${averageWpm} WPM) is rapid; slow slightly on technical terms for crisp articulation.`,
    );
  } else if (averageWpm < 105) {
    pronunciationFeedback.push(
      `Speaking speed (${averageWpm} WPM) is measured/slow; maintain steady vocal projection between phrases.`,
    );
  } else {
    pronunciationFeedback.push(
      `Measured speaking pace (${averageWpm} WPM) supports clear articulation.`,
    );
  }
  if (fillerMatches.length > 0) {
    pronunciationFeedback.push(
      `Detected ${fillerMatches.length} filler word(s); replace them with silent 0.5s pauses.`,
    );
  }

  return {
    dataSource: "measured",
    hasTranscript: true,
    speakingDurationSec,
    wordCount,
    averageWpm,
    speakingSpeedLabel,
    pauseCount,
    fillerWordCount: fillerMatches.length,
    fillerBreakdown,
    language,
    clarityScore,
    pronunciationFeedback,
    keywords,
    topics,
    transcript,
  };
}

export function createAnalyticsReport(
  videoId: string,
  user: VideoAuthor,
  input: {
    selectedTone?: string;
    selfReportedMood?: string;
    audienceFeedback?: string;
    communicationPreference?: PsychometricAssessmentSection["communicationPreference"];
    learningPreference?: PsychometricAssessmentSection["learningPreference"];
    confidenceRatings?: Partial<PsychometricAssessmentSection["confidenceRatings"]>;
    userNotes?: string;
    bodyMetrics?: {
      dataSource?: "measured" | "self_reported";
      cameraFraming?: string;
      postureVisibility?: string;
      gestureFrequency?: string;
      headPositioning?: string;
      movementWithinFramePct?: number | null;
      presentationPositioning?: string;
    };
  },
): AnalyticsReportRecord {
  const video = getVideoById(videoId);
  if (!video) throw new Error("Video not found.");
  if (!canViewVideo(user, video)) {
    throw new Error("FORBIDDEN: You do not have permission to analyze this video.");
  }

  const speech = computeSpeechAnalytics(video);

  const selectedTone = (input.selectedTone || "confident").trim();
  const selfReportedMood = (input.selfReportedMood || "focused").trim();
  const audienceFeedback = (input.audienceFeedback || "").trim();

  const emotionFeedback: EmotionFeedbackSection = {
    ethicalDisclaimer:
      "Transparent presentation feedback based on user-selected tone, self-reported mood, and measured speech cadence. Voice and video indicators do not reveal internal emotional or psychological states.",
    selectedTone,
    selfReportedMood,
    audienceFeedback,
    measuredDeliveryIndicators: {
      paceStability: speech.hasTranscript
        ? `${speech.averageWpm} WPM (${speech.speakingSpeedLabel})`
        : "Awaiting transcript",
      pauseRhythm: speech.hasTranscript
        ? `${speech.pauseCount} deliberate pause(s) detected`
        : "Awaiting transcript",
    },
    recommendations: [
      `Target tone "${selectedTone}": reinforce key takeaways with a 0.5s pause before transitions.`,
      speech.fillerWordCount > 2
        ? "Reduce filler words by completing sentences cleanly before moving to the next slide."
        : "Keep your current concise phrasing and clear vocal transitions.",
    ],
  };

  const clampRating = (n: unknown) =>
    Math.max(1, Math.min(5, typeof n === "number" && Number.isFinite(n) ? Math.round(n) : 3));
  const ratings = {
    openingClarity: clampRating(input.confidenceRatings?.openingClarity),
    voiceSteady: clampRating(input.confidenceRatings?.voiceSteady),
    audienceEngagement: clampRating(input.confidenceRatings?.audienceEngagement),
    handlingQuestions: clampRating(input.confidenceRatings?.handlingQuestions),
  };
  const avgRating =
    (ratings.openingClarity +
      ratings.voiceSteady +
      ratings.audienceEngagement +
      ratings.handlingQuestions) /
    4;
  const confidenceScorePct = Math.round((avgRating / 5) * 100);
  const commPref = input.communicationPreference || "visual-structured";
  const learnPref = input.learningPreference || "visual";

  const psychometric: PsychometricAssessmentSection = {
    ethicalDisclaimer:
      "Structured communication & learning self-assessment for personal coaching only. Does not diagnose psychological or mental health conditions.",
    communicationPreference: commPref,
    learningPreference: learnPref,
    confidenceRatings: ratings,
    confidenceScorePct,
    userNotes: (input.userNotes || "").trim(),
    personalDevelopmentSuggestions: [
      `Communication style (${commPref}): pair ${commPref === "data-driven" ? "clear metric callouts" : "structured 3-part story arcs"} with visual slides.`,
      ratings.openingClarity <= 3
        ? "Practice your first 15-second hook using the Floating Teleprompter before recording."
        : "Strong opening clarity; focus next on summarizing action items at the end.",
    ],
  };

  const bm = input.bodyMetrics || {};
  const movementPct =
    typeof bm.movementWithinFramePct === "number" ? bm.movementWithinFramePct : null;

  const bodyLanguage: BodyLanguageGuidanceSection = {
    ethicalDisclaimer:
      "Practical camera framing and presentation positioning guidance only. Does not infer personality, honesty, or psychological traits from body movements.",
    dataSource: bm.dataSource || (movementPct !== null ? "measured" : "self_reported"),
    cameraFraming: bm.cameraFraming || "Balanced eye-level framing",
    postureVisibility: bm.postureVisibility || "Upper body & shoulders visible",
    gestureFrequency: bm.gestureFrequency || "Moderate hand gestures",
    headPositioning: bm.headPositioning || "Centered with 10–15% headroom",
    movementWithinFramePct: movementPct,
    presentationPositioning: bm.presentationPositioning || "Centered / Rule of Thirds",
    coachingSuggestions: [
      "Keep eyes aligned with the top third of the frame and lens at eye height.",
      movementPct !== null && movementPct > 18
        ? "High frame motion detected — anchor posture slightly for steadier viewer focus."
        : "Keep natural hand gestures inside the chest-to-shoulder zone.",
    ],
  };

  const report: AnalyticsReportRecord = {
    id: `anl-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
    videoId: video.id,
    videoTitle: video.title,
    ownerId: user.id,
    ...(video.organizationId || user.organizationId
      ? { organizationId: video.organizationId || user.organizationId }
      : {}),
    createdAt: new Date().toISOString(),
    speech,
    emotionFeedback,
    psychometric,
    bodyLanguage,
  };

  const existing = loadReports();
  existing.unshift(report);
  saveReports(existing);

  recordActivityLog({
    userId: user.id,
    actorName: user.name,
    actorEmail: user.email,
    userCategory: user.userCategory || "direct_user",
    ...(report.organizationId ? { organizationId: report.organizationId } : {}),
    action: "analytics.report_generated",
    entityType: "AnalyticsReports",
    entityId: report.id,
    details: `Generated speech, presentation & self-assessment report for "${video.title}"`,
  });

  return report;
}

export function canAccessAnalyticsReport(
  user: VideoAuthor,
  report: AnalyticsReportRecord,
): boolean {
  if (isSuperAdmin(user)) return true;
  if (report.ownerId === user.id) return true;
  if (
    report.organizationId &&
    user.organizationId === report.organizationId &&
    (user.role === "org_admin" || user.role === "admin")
  ) {
    return true;
  }
  return false;
}

export function listScopedAnalyticsReports(user: VideoAuthor): AnalyticsReportRecord[] {
  return loadReports().filter((r) => canAccessAnalyticsReport(user, r));
}

export function getAnalyticsReportById(reportId: string): AnalyticsReportRecord | null {
  return loadReports().find((r) => r.id === reportId) || null;
}

export function deleteAnalyticsReport(reportId: string, user: VideoAuthor): boolean {
  const reports = loadReports();
  const target = reports.find((r) => r.id === reportId);
  if (!target) return false;
  if (!isSuperAdmin(user) && target.ownerId !== user.id) {
    throw new Error("FORBIDDEN");
  }
  saveReports(reports.filter((r) => r.id !== reportId));
  return true;
}

export function formatAnalyticsReportCsv(report: AnalyticsReportRecord): string {
  const rows = [
    ["Field", "Data Source", "Value"],
    ["Report ID", "system", report.id],
    ["Video Title", "measured", report.videoTitle],
    ["Speaking Duration (sec)", "measured", String(report.speech.speakingDurationSec)],
    ["Word Count", "measured", String(report.speech.wordCount)],
    ["Average WPM", "measured", String(report.speech.averageWpm)],
    ["Pause Count", "measured", String(report.speech.pauseCount)],
    ["Filler Word Count", "measured", String(report.speech.fillerWordCount)],
    ["Language", "measured", report.speech.language],
    ["Clarity Score", "measured", String(report.speech.clarityScore ?? "N/A")],
    ["Selected Presentation Tone", "self_reported", report.emotionFeedback.selectedTone],
    ["Self-Reported Mood", "self_reported", report.emotionFeedback.selfReportedMood],
    [
      "Confidence Self-Assessment (%)",
      "self_reported",
      String(report.psychometric.confidenceScorePct),
    ],
    ["Communication Preference", "self_reported", report.psychometric.communicationPreference],
    ["Learning Preference", "self_reported", report.psychometric.learningPreference],
    ["Camera Framing", report.bodyLanguage.dataSource, report.bodyLanguage.cameraFraming],
  ];
  return rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(",")).join("\n");
}
