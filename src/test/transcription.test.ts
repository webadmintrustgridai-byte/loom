// @vitest-environment node

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

describe("Automatic Speech-to-Text Transcription", () => {
  let tempDir: string;
  let origEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    origEnv = { ...process.env };
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "loom-stt-test-"));
    process.env["DATABASE_FILE"] = path.join(tempDir, "videos-db.json");
    process.env["VIDEO_STORAGE_DIR"] = path.join(tempDir, "videos");
    delete process.env["OPENAI_API_KEY"];
    delete process.env["GROQ_API_KEY"];
    delete process.env["DEEPGRAM_API_KEY"];
    delete process.env["STT_PROVIDER"];
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = origEnv;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("reports awaiting configuration when no STT API key is set and never generates fake transcripts", async () => {
    const { handleApiRequest } = await import("../server/api");
    const { processTranscriptionJob, MISSING_STT_KEY_MESSAGE } =
      await import("../server/transcription");

    const statusRes = await handleApiRequest(
      new Request("http://localhost/api/transcription/status"),
    );
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as { configured: boolean; provider: string | null };
    expect(statusJson.configured).toBe(false);
    expect(statusJson.provider).toBeNull();

    const formData = new FormData();
    formData.append(
      "file",
      new Blob([Buffer.from("RIFF....WAVEfmt ")], { type: "video/webm" }),
      "demo.webm",
    );
    formData.append("title", "Unconfigured STT Test");
    formData.append("autoTranscribe", "false");

    const uploadRes = await handleApiRequest(
      new Request("http://localhost/api/videos/upload", {
        method: "POST",
        headers: { "x-user-id": "u-1" },
        body: formData,
      }),
    );
    expect(uploadRes.status).toBe(201);
    const uploadJson = (await uploadRes.json()) as { video: { id: string } };

    const jobResult = await processTranscriptionJob(uploadJson.video.id);
    expect(jobResult.status).toBe("Failed");
    expect(jobResult.segments).toEqual([]);
    expect(jobResult.error).toBe(MISSING_STT_KEY_MESSAGE);
  });

  it("protects private video transcripts from unauthorized users and allows owner retry with language", async () => {
    const { handleApiRequest } = await import("../server/api");

    const formData = new FormData();
    formData.append(
      "file",
      new Blob([Buffer.from("webm-binary-content")], { type: "video/webm" }),
      "private-note.webm",
    );
    formData.append("title", "Private Note");
    formData.append("visibility", "private");
    formData.append("language", "es");
    formData.append("autoTranscribe", "false");

    const uploadRes = await handleApiRequest(
      new Request("http://localhost/api/videos/upload", {
        method: "POST",
        headers: { "x-user-id": "u-owner-1" },
        body: formData,
      }),
    );
    expect(uploadRes.status).toBe(201);
    const uploadJson = (await uploadRes.json()) as {
      video: { id: string; transcriptionLanguage: string };
    };
    expect(uploadJson.video.transcriptionLanguage).toBe("es");

    // Another user cannot read private transcript
    const forbiddenRes = await handleApiRequest(
      new Request(`http://localhost/api/videos/${uploadJson.video.id}/transcript`, {
        headers: { "x-user-id": "u-other-user" },
      }),
    );
    expect(forbiddenRes.status).toBe(403);

    // Owner can read transcript status
    const ownerRes = await handleApiRequest(
      new Request(`http://localhost/api/videos/${uploadJson.video.id}/transcript`, {
        headers: { "x-user-id": "u-owner-1" },
      }),
    );
    expect(ownerRes.status).toBe(200);
    const ownerJson = (await ownerRes.json()) as {
      transcriptionStatus: string;
      transcriptionLanguage: string;
    };
    expect(ownerJson.transcriptionStatus).toBe("Not Started");
    expect(ownerJson.transcriptionLanguage).toBe("es");
  });

  it("processes speech-to-text response, saves segments, and handles videos without speech", async () => {
    process.env["OPENAI_API_KEY"] = "sk-test-server-only";
    const { handleApiRequest } = await import("../server/api");
    const { processTranscriptionJob } = await import("../server/transcription");

    const formData = new FormData();
    formData.append(
      "file",
      new Blob([Buffer.from("audio-bytes")], { type: "video/webm" }),
      "speech.webm",
    );
    formData.append("title", "Speech Video");
    formData.append("autoTranscribe", "false");

    const uploadRes = await handleApiRequest(
      new Request("http://localhost/api/videos/upload", {
        method: "POST",
        headers: { "x-user-id": "u-1" },
        body: formData,
      }),
    );
    const { video } = (await uploadRes.json()) as { video: { id: string } };

    // 1. Speech detected
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          language: "en",
          text: "Welcome to Loom Studio.",
          segments: [{ start: 1.2, text: "Welcome to Loom Studio.", no_speech_prob: 0.02 }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const speechResult = await processTranscriptionJob(video.id);
    expect(speechResult.status).toBe("Completed");
    expect(speechResult.noSpeech).toBe(false);
    expect(speechResult.segments).toEqual([{ time: 1, text: "Welcome to Loom Studio." }]);

    // 2. Silent / no-speech video
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          language: "en",
          text: "",
          segments: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    const silentResult = await processTranscriptionJob(video.id);
    expect(silentResult.status).toBe("Completed");
    expect(silentResult.noSpeech).toBe(true);
    expect(silentResult.segments).toEqual([]);
  });
});
