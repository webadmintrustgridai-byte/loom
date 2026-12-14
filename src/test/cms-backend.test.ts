import { describe, expect, it } from "vitest";
import {
  generateSignedPlaybackToken,
  verifySignedPlaybackToken,
  MAX_VIDEO_FILE_SIZE,
  ALLOWED_MIME_TYPES,
} from "@/server/storage";
import { canEditVideo, canDeleteVideo, canViewVideo } from "@/server/auth";
import {
  listVideos,
  getVideoById,
  createVideo,
  updateVideo,
  deleteVideo,
  getCmsDashboardStats,
} from "@/server/db";
import type { VideoRecord } from "@/server/types";

describe("CMS Storage & Security", () => {
  it("generates and verifies valid HMAC signed playback tokens", () => {
    const videoId = "test-video-123";
    const token = generateSignedPlaybackToken(videoId, 3600);
    expect(typeof token).toBe("string");
    expect(token).toContain(".");

    const isValid = verifySignedPlaybackToken(videoId, token);
    expect(isValid).toBe(true);

    const isInvalidVideo = verifySignedPlaybackToken("different-video-id", token);
    expect(isInvalidVideo).toBe(false);

    const isTampered = verifySignedPlaybackToken(videoId, `${token}tampered`);
    expect(isTampered).toBe(false);
  });

  it("enforces allowed video MIME types and file size limits", () => {
    expect(ALLOWED_MIME_TYPES.has("video/webm")).toBe(true);
    expect(ALLOWED_MIME_TYPES.has("video/mp4")).toBe(true);
    expect(ALLOWED_MIME_TYPES.has("application/pdf")).toBe(false);
    expect(MAX_VIDEO_FILE_SIZE).toBeGreaterThan(100 * 1024 * 1024);
  });

  it("enforces ownership and administrative authorization policies", () => {
    const adminUser = { id: "u-1", name: "Alex Admin", email: "admin@example.com", role: "admin" };
    const creatorUser = {
      id: "u-2",
      name: "Sarah Creator",
      email: "sarah@example.com",
      role: "creator",
    };
    const strangerUser = {
      id: "u-99",
      name: "Stranger",
      email: "other@example.com",
      role: "creator",
    };

    const sampleVideo: VideoRecord = {
      id: "vid-test-policy",
      title: "Secret Strategy",
      description: "Confidential roadmap",
      ownerId: "u-2",
      author: creatorUser,
      originalFilename: "secret.mp4",
      storageKey: "secret.mp4",
      fileSize: 1024,
      mimeType: "video/mp4",
      durationSec: 60,
      hue: 200,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status: "Published",
      moderationStatus: "Approved",
      visibility: "private",
      views: 0,
      favorite: false,
      shared: false,
      isSample: false,
      category: "Internal",
      tags: ["Strategy"],
    };

    // Owner can edit and delete
    expect(canEditVideo(creatorUser, sampleVideo)).toBe(true);
    expect(canDeleteVideo(creatorUser, sampleVideo)).toBe(true);

    // Admin can edit and delete
    expect(canEditVideo(adminUser, sampleVideo)).toBe(true);
    expect(canDeleteVideo(adminUser, sampleVideo)).toBe(true);

    // Stranger cannot edit or delete
    expect(canEditVideo(strangerUser, sampleVideo)).toBe(false);
    expect(canDeleteVideo(strangerUser, sampleVideo)).toBe(false);

    // Private video viewing permissions
    expect(canViewVideo(creatorUser, sampleVideo)).toBe(true);
    expect(canViewVideo(adminUser, sampleVideo)).toBe(true);
    expect(canViewVideo(strangerUser, sampleVideo)).toBe(false);
    expect(canViewVideo(null, sampleVideo)).toBe(false);
  });
});

describe("CMS Database Engine & Metrics", () => {
  it("creates, retrieves, updates, and deletes video records", () => {
    const testId = `unit-${Date.now()}`;
    const newVideo: VideoRecord = {
      id: testId,
      title: "Unit Test Video",
      description: "Testing CRUD operations",
      ownerId: "u-1",
      author: { id: "u-1", name: "Alex Morgan", email: "alex@example.com", role: "admin" },
      originalFilename: "test.webm",
      storageKey: "test.webm",
      fileSize: 5000,
      mimeType: "video/webm",
      durationSec: 120,
      hue: 180,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      status: "Published",
      moderationStatus: "Approved",
      visibility: "public",
      views: 10,
      favorite: false,
      shared: true,
      isSample: false,
      category: "Test",
      tags: ["Unit"],
    };

    createVideo(newVideo);
    const retrieved = getVideoById(testId);
    expect(retrieved).not.toBeNull();
    expect(retrieved?.title).toBe("Unit Test Video");

    updateVideo(testId, { title: "Updated Unit Test Video", views: 25 });
    const afterUpdate = getVideoById(testId);
    expect(afterUpdate?.title).toBe("Updated Unit Test Video");
    expect(afterUpdate?.views).toBe(25);

    const deleted = deleteVideo(testId);
    expect(deleted).toBe(true);
    expect(getVideoById(testId)).toBeNull();
  });

  it("calculates accurate CMS dashboard status statistics", () => {
    const stats = getCmsDashboardStats();
    expect(stats.totalVideos).toBeGreaterThan(0);
    expect(stats.publishedVideos).toBeGreaterThanOrEqual(0);
    expect(stats.processingVideos).toBeGreaterThanOrEqual(0);
    expect(stats.needsReviewVideos).toBeGreaterThanOrEqual(0);
    expect(stats.failedVideos).toBeGreaterThanOrEqual(0);
    expect(stats.totalDurationMinutes).toBeGreaterThanOrEqual(0);
  });
});
