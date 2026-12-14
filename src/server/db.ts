import fs from "node:fs";
import path from "node:path";
import type { VideoRecord, CmsDashboardStats, VideoStatus, VideoModerationStatus } from "./types";
import { SAMPLE_VIDEOS } from "../lib/videos";
import { getFileMtimeMs, writeJsonFileSync } from "./json-persistence";

function getDbPath(): string {
  return process.env["DATABASE_FILE"] || path.join(process.cwd(), "data", "videos-db.json");
}

let memoryVideos: VideoRecord[] = [];
let loadedPath: string | null = null;
let loadedMtimeMs: number | null = null;

function ensureDataDir(): void {
  const dir = path.dirname(getDbPath());
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function normalizeStatus(status?: string | undefined): VideoStatus {
  if (!status) return "Published";
  const s = status.toLowerCase();
  if (s === "ready" || s === "published") return "Published";
  if (s === "processing") return "Processing";
  if (s === "flagged" || s === "needs review" || s === "needs_review") return "Needs Review";
  if (s === "failed") return "Failed";
  if (s === "rejected") return "Rejected";
  if (s === "draft") return "Draft";
  if (s === "uploading") return "Uploading";
  return "Published";
}

function normalizeModeration(status?: string | undefined): VideoModerationStatus {
  if (!status) return "Approved";
  const s = status.toLowerCase();
  if (s === "approved") return "Approved";
  if (s === "in review") return "In Review";
  if (s === "pending" || s === "needs review" || s === "flagged") return "Pending";
  if (s === "rejected") return "Rejected";
  if (s === "resubmission required" || s === "reupload required") return "Resubmission Required";
  if (s === "on hold" || s === "hold") return "On Hold";
  if (s === "escalated") return "Escalated";
  return "Approved";
}

function seedFromSampleVideos(): VideoRecord[] {
  return SAMPLE_VIDEOS.map((v, i) => {
    const status = normalizeStatus(v.status);
    const modStatus =
      status === "Needs Review" ? "Pending" : status === "Failed" ? "Rejected" : "Approved";
    return {
      id: v.id,
      title: v.title,
      description: v.description || "",
      ownerId: v.author?.id || "u-1",
      author: {
        id: v.author?.id || "u-1",
        name: v.author?.name || "Ruba",
        email: v.author?.email || "studio@trustgrid.ai",
        avatar: v.author?.avatar || "RU",
        role: v.author?.role || "creator",
      },
      originalFilename: `recording-${i + 1}.webm`,
      storageKey: `sample-${v.id}.webm`,
      fileSize: (v.durationSec || 60) * 240_000, // estimated sample size
      mimeType: v.mimeType || "video/webm",
      durationSec: v.durationSec || 60,
      thumbnailUrl: undefined,
      hue: v.hue || 268,
      createdAt: v.createdAt || new Date().toISOString(),
      updatedAt: v.createdAt || new Date().toISOString(),
      status,
      moderationStatus: modStatus,
      visibility: v.visibility || "public",
      views: v.views || 0,
      favorite: !!v.favorite,
      shared: !!v.shared,
      isSample: v.isSample ?? true,
      category: v.category || "General",
      tags: v.tags || [],
      chapters: v.chapters || [],
      transcript: v.transcript || [],
      transcriptionStatus: v.transcript && v.transcript.length > 0 ? "Completed" : "Not Started",
      transcriptionLanguage: "en",
      comments: v.comments || [],
    };
  });
}

function loadDb(): void {
  const dbPath = getDbPath();
  const currentMtime = getFileMtimeMs(dbPath);
  if (loadedPath === dbPath && loadedMtimeMs === currentMtime) return;
  ensureDataDir();

  try {
    if (fs.existsSync(dbPath)) {
      const raw = fs.readFileSync(dbPath, "utf-8");
      memoryVideos = JSON.parse(raw);
    } else {
      memoryVideos = seedFromSampleVideos();
      saveDb();
    }
  } catch (err) {
    console.error("Failed to load database file, fallback to seed data:", err);
    memoryVideos = seedFromSampleVideos();
  }
  loadedPath = dbPath;
  loadedMtimeMs = getFileMtimeMs(dbPath);
}

function saveDb(): void {
  const dbPath = getDbPath();
  loadedPath = dbPath;
  loadedMtimeMs = writeJsonFileSync(dbPath, memoryVideos, "videos database");
}

export function listVideos(filters?: {
  search?: string | undefined;
  status?: string | undefined;
  visibility?: string | undefined;
  authorId?: string | undefined;
  organizationId?: string | undefined;
}): VideoRecord[] {
  loadDb();
  let result = [...memoryVideos];

  if (filters?.search) {
    const q = filters.search.toLowerCase();
    result = result.filter(
      (v) =>
        v.title.toLowerCase().includes(q) ||
        v.description.toLowerCase().includes(q) ||
        v.author.name.toLowerCase().includes(q) ||
        v.id.toLowerCase().includes(q) ||
        v.tags.some((t) => t.toLowerCase().includes(q)),
    );
  }

  if (filters?.status && filters.status !== "all") {
    const target = filters.status.toLowerCase();
    result = result.filter((v) => v.status.toLowerCase() === target);
  }

  if (filters?.visibility && filters.visibility !== "all") {
    result = result.filter((v) => v.visibility === filters.visibility);
  }

  if (filters?.authorId) {
    result = result.filter((v) => v.ownerId === filters.authorId);
  }

  if (filters?.organizationId) {
    result = result.filter((v) => v.organizationId === filters.organizationId);
  }

  // Sort newest first
  return result.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export function getVideoById(id: string): VideoRecord | null {
  loadDb();
  return memoryVideos.find((v) => v.id === id) || null;
}

export function createVideo(video: VideoRecord): VideoRecord {
  loadDb();
  // Ensure uniqueness
  memoryVideos = memoryVideos.filter((v) => v.id !== video.id);
  memoryVideos.unshift(video);
  saveDb();
  return video;
}

export function updateVideo(id: string, updates: Partial<VideoRecord>): VideoRecord | null {
  loadDb();
  const index = memoryVideos.findIndex((v) => v.id === id);
  if (index === -1) return null;

  const existing = memoryVideos[index];
  if (!existing) return null;

  const updated: VideoRecord = {
    ...existing,
    ...updates,
    id: existing.id, // Immutable ID
    title: updates.title !== undefined ? updates.title : existing.title,
    ownerId: existing.ownerId, // Prevent client ownership tampering
    updatedAt: new Date().toISOString(),
  };
  if (updates.cmsSyncStatus === "synced" && updates.cmsSyncError === undefined) {
    delete updated.cmsSyncError;
  }

  memoryVideos[index] = updated;
  saveDb();
  return updated;
}

export function deleteVideo(id: string): boolean {
  loadDb();
  const beforeCount = memoryVideos.length;
  memoryVideos = memoryVideos.filter((v) => v.id !== id);
  const deleted = memoryVideos.length < beforeCount;
  if (deleted) {
    saveDb();
  }
  return deleted;
}

export function getCmsDashboardStats(videosOverride?: VideoRecord[]): CmsDashboardStats {
  loadDb();
  const source = videosOverride ?? memoryVideos;
  let totalViews = 0;
  let totalDurationSec = 0;
  let publishedVideos = 0;
  let processingVideos = 0;
  let needsReviewVideos = 0;
  let failedVideos = 0;
  let draftVideos = 0;
  let storageUsedBytes = 0;

  for (const v of source) {
    totalViews += v.views || 0;
    totalDurationSec += v.durationSec || 0;
    storageUsedBytes += v.fileSize || 0;

    switch (v.status) {
      case "Published":
        publishedVideos++;
        break;
      case "Processing":
        processingVideos++;
        break;
      case "Needs Review":
        needsReviewVideos++;
        break;
      case "Failed":
      case "Rejected":
        failedVideos++;
        break;
      case "Draft":
        draftVideos++;
        break;
      default:
        publishedVideos++;
    }
  }

  return {
    totalVideos: source.length,
    publishedVideos,
    processingVideos,
    needsReviewVideos,
    failedVideos,
    draftVideos,
    totalViews,
    totalDurationSec,
    totalDurationMinutes: Math.round(totalDurationSec / 60),
    storageUsedBytes,
  };
}
