// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  blobSource,
  bytesSource,
  readContainerDuration,
  withWebmDuration,
} from "@/lib/video-container";
import { presignObjectUrl } from "@/server/object-storage";
import {
  createUploadTicket,
  generateSignedPlaybackToken,
  readUploadTicket,
  saveVideoFile,
  streamVideoFile,
  verifySignedPlaybackToken,
} from "@/server/storage";
import { buildAvi, buildMp4, buildWebm } from "./helpers";

describe("reading the length of a video file", () => {
  it.each([
    ["MP4", buildMp4(135.5), 135.5],
    ["MOV", buildMp4(150, "qt  "), 150],
    ["AVI", buildAvi(140), 140],
    ["WebM with a duration", buildWebm(125, { withDuration: true }), 125],
    ["WebM from MediaRecorder, which has no duration", buildWebm(162), 162],
  ])("reads %s", async (_name, bytes, expected) => {
    expect(await readContainerDuration(bytesSource(bytes))).toBeCloseTo(expected, 1);
  });

  it("returns null for damaged files instead of guessing", async () => {
    const headerOnly = buildMp4(150).slice(0, 24);
    const noise = Uint8Array.from({ length: 5000 }, (_, i) => (i * 37) % 256);
    expect(await readContainerDuration(bytesSource(headerOnly))).toBeNull();
    expect(await readContainerDuration(bytesSource(noise))).toBeNull();
    expect(await readContainerDuration(bytesSource(new Uint8Array(0)))).toBeNull();
    expect(await readContainerDuration(bytesSource(buildWebm(150).slice(0, 60)))).toBeNull();
  });

  it("adds the missing duration to a recording without changing its media data", async () => {
    const original = buildWebm(150);
    const patched = await withWebmDuration(new Blob([original]), 149.5);
    expect(await readContainerDuration(blobSource(patched))).toBeCloseTo(149.5, 3);
    const tail = new Uint8Array(await patched.slice(-1000).arrayBuffer());
    expect(tail).toEqual(original.slice(-1000));
  });
});

describe("object storage signatures", () => {
  const variables = {
    S3_BUCKET: "videos-bucket",
    S3_ENDPOINT: "https://acct.r2.example.com",
    S3_REGION: "auto",
    S3_ACCESS_KEY_ID: "AKIDEXAMPLE",
    S3_SECRET_ACCESS_KEY: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
  };
  beforeEach(() => void Object.assign(process.env, variables));
  afterEach(() => {
    for (const name of Object.keys(variables)) delete process.env[name];
  });

  // Reference signatures were produced by @aws-sdk/s3-request-presigner for the same requests.
  const now = new Date("2026-12-16T10:20:30Z");
  const signatureOf = (url: string) => new URL(url).searchParams.get("X-Amz-Signature");

  it("matches the AWS SDK for a download with special characters in its name", () => {
    const url = presignObjectUrl("GET", "videos/vid-1 (a).mp4", {
      expiresInSec: 3600,
      now,
      query: {
        "X-Amz-Content-Sha256": "UNSIGNED-PAYLOAD",
        "response-content-type": "video/mp4",
        "x-amz-checksum-mode": "ENABLED",
        "x-id": "GetObject",
      },
    });
    expect(signatureOf(url)).toBe(
      "a612c1e24d47ab827b2bc29fd3d51b45da504b1ce70fd1eb04d638e5a8af0253",
    );
  });

  it("matches the AWS SDK for an upload limited to one size and type", () => {
    const url = presignObjectUrl("PUT", "videos/vid-1.mp4", {
      expiresInSec: 3600,
      now,
      headers: { "content-type": "video/mp4", "content-length": "12345" },
      query: { "X-Amz-Content-Sha256": "UNSIGNED-PAYLOAD", "x-id": "PutObject" },
    });
    expect(signatureOf(url)).toBe(
      "a955c4543fa5d82d83017451448d689afe6da7ea3c39de846fb498e9525a2fea",
    );
  });
});

describe("playback", () => {
  it("serves whole files, ranges and the end of a file", async () => {
    const data = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));
    await saveVideoFile("range-test.mp4", data);
    const read = async (range: string | null) => {
      const response = await streamVideoFile("range-test.mp4", "video/mp4", range);
      return {
        status: response.status,
        contentRange: response.headers.get("content-range"),
        body: Buffer.from(await response.arrayBuffer()),
      };
    };

    const whole = await read(null);
    expect(whole.status).toBe(200);
    expect(whole.body.equals(data)).toBe(true);

    const middle = await read("bytes=100-199");
    expect(middle.status).toBe(206);
    expect(middle.contentRange).toBe("bytes 100-199/1000");
    expect(middle.body.equals(data.subarray(100, 200))).toBe(true);

    // Players ask for the last bytes to find an MP4's index.
    const suffix = await read("bytes=-50");
    expect(suffix.contentRange).toBe("bytes 950-999/1000");
    expect(suffix.body.equals(data.subarray(950))).toBe(true);

    expect((await read("bytes=900-5000")).contentRange).toBe("bytes 900-999/1000");
    expect((await read("bytes=1000-")).status).toBe(416);
  });

  it("only accepts unmodified, unexpired tokens for the same video", () => {
    const token = generateSignedPlaybackToken("vid-1");
    expect(verifySignedPlaybackToken("vid-1", token)).toBe(true);
    expect(verifySignedPlaybackToken("vid-2", token)).toBe(false);
    expect(verifySignedPlaybackToken("vid-1", `9999999999.${token.split(".")[1]}`)).toBe(false);
    expect(verifySignedPlaybackToken("vid-1", generateSignedPlaybackToken("vid-1", -5))).toBe(
      false,
    );
    expect(verifySignedPlaybackToken("vid-1", null)).toBe(false);
  });

  it("ties an upload ticket to the student who requested it", () => {
    const ticket = createUploadTicket({
      userId: "student-1",
      storageKey: "vid-1.mp4",
      fileName: "a.mp4",
      mimeType: "video/mp4",
      sizeBytes: 10,
    });
    expect(readUploadTicket(ticket, "student-1")?.storageKey).toBe("vid-1.mp4");
    expect(readUploadTicket(ticket, "student-2")).toBeNull();
    expect(readUploadTicket(`${ticket}0`, "student-1")).toBeNull();
    expect(readUploadTicket("garbage", "student-1")).toBeNull();
  });
});
