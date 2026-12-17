import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { evaluateBodyLanguageGuidance } from "../lib/product-video-compositor";
import { analyzeSpeechTranscript } from "../server/ai-api";
import { asUser } from "./helpers";

describe("Part 5: AI Video Generation, Consent, Speech & Body Language Augmentation", () => {
  let tempDir: string;
  let origEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    origEnv = { ...process.env };
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "loom-part5-test-"));
    process.env["AVATARS_DATABASE_FILE"] = path.join(tempDir, "avatars-db.json");
    process.env["ENTERPRISE_DATABASE_FILE"] = path.join(tempDir, "enterprise-db.json");
    delete process.env["OPENAI_API_KEY"];
    delete process.env["GEMINI_API_KEY"];
    delete process.env["ELEVENLABS_API_KEY"];
    delete process.env["HEYGEN_API_KEY"];
    delete process.env["DID_API_KEY"];
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = origEnv;
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("reports missing AI credentials honestly and never leaks API keys", async () => {
    const { handleApiRequest } = await import("../server/api");

    const statusRes = await handleApiRequest(
      new Request("http://localhost/api/ai/providers/status", { headers: asUser("u-1") }),
    );
    expect(statusRes.status).toBe(200);
    const status = (await statusRes.json()) as {
      script: { configured: boolean };
      voice: { configured: boolean };
      avatarVideo: { configured: boolean };
    };
    expect(status.script.configured).toBe(false);
    expect(status.voice.configured).toBe(false);
    expect(status.avatarVideo.configured).toBe(false);

    const scriptRes = await handleApiRequest(
      new Request("http://localhost/api/ai/script", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...asUser("u-1") },
        body: JSON.stringify({ productName: "Loom Pro", durationSec: 30, language: "English" }),
      }),
    );
    const scriptJson = (await scriptRes.json()) as { configured: boolean; missingMessage?: string };
    expect(scriptJson.configured).toBe(false);
    expect(scriptJson.missingMessage).toContain("OPENAI_API_KEY");
  });

  it("enforces explicit likeness consent for custom/resemblance avatars", async () => {
    const { handleApiRequest } = await import("../server/api");

    const deniedRes = await handleApiRequest(
      new Request("http://localhost/api/ai/avatars", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...asUser("u-1") },
        body: JSON.stringify({
          name: "Ruba Twin",
          category: "authorized_resemblance",
          attire: "corporate",
          consentGranted: false,
        }),
      }),
    );
    expect(deniedRes.status).toBe(403);

    const okRes = await handleApiRequest(
      new Request("http://localhost/api/ai/avatars", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...asUser("u-1") },
        body: JSON.stringify({
          name: "Ruba Twin",
          category: "authorized_resemblance",
          attire: "formal",
          consentGranted: true,
        }),
      }),
    );
    expect(okRes.status).toBe(201);
    const okJson = (await okRes.json()) as { avatar: { consentGranted: boolean; attire: string } };
    expect(okJson.avatar.consentGranted).toBe(true);
    expect(okJson.avatar.attire).toBe("formal");
  });

  it("detects filler words, computes pacing, and generates body language framing guidance", () => {
    const analysis = analyzeSpeechTranscript(
      "Um, welcome to Loom Studio, like, we basically built a great product.",
      10,
    );
    expect(analysis.fillerCount).toBe(3);
    expect(analysis.cleanedScript.toLowerCase()).not.toContain("basically");
    expect(analysis.estimatedWpm).toBeGreaterThan(0);

    const guidance = evaluateBodyLanguageGuidance("9:16", "center");
    expect(guidance.framingScore).toBeGreaterThan(85);
    expect(guidance.recommendedLayout).toContain("Vertical Spotlight");
  });
});
