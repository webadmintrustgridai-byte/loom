import { createSessionToken } from "@/server/auth";

/** Request headers for a signed-in user, using the same signed token the app issues. */
export function asUser(userId: string): Record<string, string> {
  return { Authorization: `Bearer ${createSessionToken(userId, "test", "student")}` };
}

function box(type: string, ...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const size = 8 + parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(size);
  new DataView(out.buffer).setUint32(0, size);
  out.set(new TextEncoder().encode(type), 4);
  let offset = 8;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Smallest MP4 that states a duration, padded to a realistic size. */
export function buildMp4(durationSec: number, brand = "isom"): Uint8Array<ArrayBuffer> {
  const mvhd = new Uint8Array(100);
  const view = new DataView(mvhd.buffer);
  view.setUint32(12, 1000);
  view.setUint32(16, Math.round(durationSec * 1000));
  const ftyp = box("ftyp", new TextEncoder().encode(`${brand}\0\0\0\0${brand}`));
  return box("", ftyp, box("moov", box("mvhd", mvhd)), box("mdat", new Uint8Array(4096))).slice(8);
}

/** WebM shaped like a MediaRecorder file: unknown sizes and no duration in its header. */
export function buildWebm(durationSec: number, options: { withDuration?: boolean } = {}) {
  const bytes: number[] = [];
  const element = (id: number[], body: number[]) => {
    bytes.push(...id, 0x40 | (body.length >> 8), body.length & 0xff, ...body);
  };
  const uint = (value: number, length: number) =>
    Array.from({ length }, (_, i) => Math.floor(value / 256 ** (length - 1 - i)) % 256);
  const unknownSize = [0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff];

  element([0x1a, 0x45, 0xdf, 0xa3], [0x42, 0x82, 0x84, 0x77, 0x65, 0x62, 0x6d]);
  bytes.push(0x18, 0x53, 0x80, 0x67, ...unknownSize);
  const duration = new Uint8Array(8);
  new DataView(duration.buffer).setFloat64(0, durationSec * 1000);
  element(
    [0x15, 0x49, 0xa9, 0x66],
    [
      ...[0x2a, 0xd7, 0xb1, 0x83, ...uint(1_000_000, 3)],
      ...(options.withDuration ? [0x44, 0x89, 0x88, ...duration] : []),
    ],
  );
  for (const at of [0, Math.max(0, durationSec * 1000 - 500)]) {
    bytes.push(0x1f, 0x43, 0xb6, 0x75, ...unknownSize, 0xe7, 0x84, ...uint(at, 4));
    const frame = new Array<number>(600).fill(0);
    element([0xa3], [0x81, ...uint(0, 2), 0x80, ...frame]);
    element([0xa3], [0x81, ...uint(at === 0 ? 33 : 500, 2), 0x00, ...frame]);
  }
  return new Uint8Array(bytes);
}

export function buildAvi(durationSec: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(4096);
  const view = new DataView(out.buffer);
  const put = (offset: number, value: string) => out.set(new TextEncoder().encode(value), offset);
  put(0, "RIFF");
  put(8, "AVI LIST");
  put(20, "hdrlavih");
  view.setUint32(32, 40_000, true); // 25 frames per second
  view.setUint32(48, durationSec * 25, true);
  return out;
}

export function videoFile(bytes: Uint8Array<ArrayBuffer>, name: string, type: string): File {
  return new File([bytes], name, { type });
}
