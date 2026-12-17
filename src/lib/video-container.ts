/**
 * Reads the real length of a video from its container (MP4/MOV, WebM/MKV, AVI).
 *
 * The browser uses this for files it cannot decode, and the server uses it so that the
 * 2–3 minute rule does not depend on a duration typed into the upload request.
 */

export type ByteSource = {
  size: number;
  /** Returns up to `length` bytes starting at `start`; fewer at the end of the file. */
  read: (start: number, length: number) => Promise<Uint8Array>;
};

export function blobSource(blob: Blob): ByteSource {
  return {
    size: blob.size,
    read: async (start, length) =>
      new Uint8Array(await blob.slice(start, start + length).arrayBuffer()),
  };
}

export function bytesSource(bytes: Uint8Array): ByteSource {
  return {
    size: bytes.byteLength,
    read: async (start, length) => bytes.subarray(start, start + length),
  };
}

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function ascii(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4));
}

// ---------------------------------------------------------------------------
// MP4 / MOV
// ---------------------------------------------------------------------------

type Box = { type: string; start: number; bodyStart: number; end: number };

const MAX_METADATA_BYTES = 32 * 1024 * 1024;
const MAX_BOXES = 20_000;

async function* topLevelBoxes(source: ByteSource): AsyncGenerator<Box> {
  let offset = 0;
  for (let count = 0; count < MAX_BOXES && offset + 8 <= source.size; count++) {
    const header = await source.read(offset, 16);
    if (header.length < 8) return;
    let size = view(header).getUint32(0);
    let headerSize = 8;
    if (size === 1 && header.length >= 16) {
      size = Number(view(header).getBigUint64(8));
      headerSize = 16;
    } else if (size === 0) {
      size = source.size - offset;
    }
    if (size < headerSize) return;
    const end = Math.min(source.size, offset + size);
    yield { type: ascii(header, 4), start: offset, bodyStart: offset + headerSize, end };
    offset += size;
  }
}

function childBoxes(data: Uint8Array, start: number, end: number): Box[] {
  const boxes: Box[] = [];
  let offset = start;
  while (offset + 8 <= end && boxes.length < MAX_BOXES) {
    let size = view(data).getUint32(offset);
    let headerSize = 8;
    if (size === 1 && offset + 16 <= end) {
      size = Number(view(data).getBigUint64(offset + 8));
      headerSize = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < headerSize || offset + size > end) break;
    boxes.push({
      type: ascii(data, offset + 4),
      start: offset,
      bodyStart: offset + headerSize,
      end: offset + size,
    });
    offset += size;
  }
  return boxes;
}

function findBox(data: Uint8Array, boxes: Box[], ...types: string[]): Box | undefined {
  const [type, ...rest] = types;
  const box = boxes.find((candidate) => candidate.type === type);
  if (!box || rest.length === 0) return box;
  return findBox(data, childBoxes(data, box.bodyStart, box.end), ...rest);
}

/** Reads the timescale and duration of an mvhd or mdhd box. */
function readMediaHeader(data: Uint8Array, box: Box): { timescale: number; duration: number } {
  const body = view(data);
  const wide = data[box.bodyStart] === 1;
  const at = box.bodyStart + 4 + (wide ? 16 : 8);
  if (at + (wide ? 12 : 8) > box.end) return { timescale: 0, duration: 0 };
  const timescale = body.getUint32(at);
  const duration = wide ? Number(body.getBigUint64(at + 4)) : body.getUint32(at + 4);
  return { timescale, duration: !wide && duration === 0xffffffff ? 0 : duration };
}

/** Length of a fragmented MP4, whose header has no duration (recorded by browsers). */
async function readFragmentedDuration(
  source: ByteSource,
  moov: Uint8Array,
): Promise<number | null> {
  const tracks = new Map<number, { timescale: number; defaultDuration: number }>();
  const moovBoxes = childBoxes(moov, 0, moov.length);
  for (const trak of moovBoxes.filter((box) => box.type === "trak")) {
    const children = childBoxes(moov, trak.bodyStart, trak.end);
    const tkhd = findBox(moov, children, "tkhd");
    const mdhd = findBox(moov, children, "mdia", "mdhd");
    if (!tkhd || !mdhd) continue;
    const idAt = tkhd.bodyStart + (moov[tkhd.bodyStart] === 1 ? 20 : 12);
    if (idAt + 4 > tkhd.end) continue;
    const { timescale } = readMediaHeader(moov, mdhd);
    tracks.set(view(moov).getUint32(idAt), { timescale, defaultDuration: 0 });
  }
  const mvex = findBox(moov, moovBoxes, "mvex");
  for (const trex of mvex ? childBoxes(moov, mvex.bodyStart, mvex.end) : []) {
    if (trex.type !== "trex" || trex.bodyStart + 16 > trex.end) continue;
    const track = tracks.get(view(moov).getUint32(trex.bodyStart + 4));
    if (track) track.defaultDuration = view(moov).getUint32(trex.bodyStart + 12);
  }

  let longest = 0;
  for await (const box of topLevelBoxes(source)) {
    if (box.type !== "moof" || box.end - box.start > MAX_METADATA_BYTES) continue;
    const moof = await source.read(box.bodyStart, box.end - box.bodyStart);
    for (const traf of childBoxes(moof, 0, moof.length).filter((b) => b.type === "traf")) {
      const children = childBoxes(moof, traf.bodyStart, traf.end);
      const tfhd = findBox(moof, children, "tfhd");
      const tfdt = findBox(moof, children, "tfdt");
      if (!tfhd || !tfdt || tfhd.bodyStart + 8 > tfhd.end || tfdt.bodyStart + 8 > tfdt.end) {
        continue;
      }
      const body = view(moof);
      const track = tracks.get(body.getUint32(tfhd.bodyStart + 4));
      if (!track?.timescale) continue;

      const tfhdFlags = body.getUint32(tfhd.bodyStart) & 0xffffff;
      let sampleDuration = track.defaultDuration;
      const defaultAt = tfhd.bodyStart + 8 + (tfhdFlags & 0x1 ? 8 : 0) + (tfhdFlags & 0x2 ? 4 : 0);
      if (tfhdFlags & 0x8 && defaultAt + 4 <= tfhd.end) sampleDuration = body.getUint32(defaultAt);

      let end =
        moof[tfdt.bodyStart] === 1 && tfdt.bodyStart + 12 <= tfdt.end
          ? Number(body.getBigUint64(tfdt.bodyStart + 4))
          : body.getUint32(tfdt.bodyStart + 4);
      for (const trun of children.filter((b) => b.type === "trun")) {
        if (trun.bodyStart + 8 > trun.end) continue;
        const flags = body.getUint32(trun.bodyStart) & 0xffffff;
        const count = body.getUint32(trun.bodyStart + 4);
        if (!(flags & 0x100)) {
          end += count * sampleDuration;
          continue;
        }
        const entrySize = 4 * [0x100, 0x200, 0x400, 0x800].filter((f) => flags & f).length;
        let at = trun.bodyStart + 8 + (flags & 0x1 ? 4 : 0) + (flags & 0x4 ? 4 : 0);
        for (let i = 0; i < count && at + 4 <= trun.end; i++, at += entrySize) {
          end += body.getUint32(at);
        }
      }
      longest = Math.max(longest, end / track.timescale);
    }
  }
  return longest > 0 ? longest : null;
}

async function readMp4Duration(source: ByteSource): Promise<number | null> {
  for await (const box of topLevelBoxes(source)) {
    if (box.type !== "moov") continue;
    if (box.end - box.bodyStart > MAX_METADATA_BYTES) return null;
    const moov = await source.read(box.bodyStart, box.end - box.bodyStart);
    const mvhd = findBox(moov, childBoxes(moov, 0, moov.length), "mvhd");
    if (mvhd) {
      const { timescale, duration } = readMediaHeader(moov, mvhd);
      if (timescale > 0 && duration > 0) return duration / timescale;
    }
    return readFragmentedDuration(source, moov);
  }
  return null;
}

// ---------------------------------------------------------------------------
// WebM / Matroska
// ---------------------------------------------------------------------------

const EBML_SEGMENT = 0x18538067;
const EBML_INFO = 0x1549a966;
const EBML_TIMECODE_SCALE = 0x2ad7b1;
const EBML_DURATION = 0x4489;
const EBML_CLUSTER = 0x1f43b675;
const EBML_TIMECODE = 0xe7;
const EBML_SIMPLE_BLOCK = 0xa3;
const EBML_BLOCK_GROUP = 0xa0;
const EBML_BLOCK = 0xa1;
const DEFAULT_TIMECODE_SCALE = 1_000_000;

type Element = { id: number; start: number; bodyStart: number; size: number | null };

function readElement(data: Uint8Array, offset: number): Element | null {
  const first = data[offset];
  if (!first) return null;
  const idLength = Math.clz32(first) - 23;
  if (idLength > 4 || offset + idLength >= data.length) return null;
  let id = 0;
  for (let i = 0; i < idLength; i++) id = id * 256 + data[offset + i]!;

  const sizeAt = offset + idLength;
  const sizeFirst = data[sizeAt]!;
  if (!sizeFirst) return null;
  const sizeLength = Math.clz32(sizeFirst) - 23;
  if (sizeAt + sizeLength > data.length) return null;
  let size = sizeFirst & (0xff >> sizeLength);
  let unknown = size === 0xff >> sizeLength;
  for (let i = 1; i < sizeLength; i++) {
    const byte = data[sizeAt + i]!;
    size = size * 256 + byte;
    if (byte !== 0xff) unknown = false;
  }
  return { id, start: offset, bodyStart: sizeAt + sizeLength, size: unknown ? null : size };
}

function readUnsigned(data: Uint8Array, offset: number, length: number): number {
  let value = 0;
  for (let i = 0; i < length; i++) value = value * 256 + (data[offset + i] ?? 0);
  return value;
}

type WebmInfo = { scale: number; duration: number | null; info: Element };

function readWebmInfo(head: Uint8Array): WebmInfo | null {
  let offset = 0;
  for (let element = readElement(head, 0); element; element = readElement(head, offset)) {
    if (element.id === EBML_SEGMENT) {
      offset = element.bodyStart;
      continue;
    }
    if (element.id === EBML_CLUSTER || element.size === null) return null;
    if (element.id === EBML_INFO) {
      let scale = DEFAULT_TIMECODE_SCALE;
      let duration: number | null = null;
      const end = Math.min(head.length, element.bodyStart + element.size);
      let at = element.bodyStart;
      while (at < end) {
        const child = readElement(head, at);
        if (!child || child.size === null) break;
        if (child.id === EBML_TIMECODE_SCALE) {
          scale = readUnsigned(head, child.bodyStart, child.size) || DEFAULT_TIMECODE_SCALE;
        } else if (child.id === EBML_DURATION && child.bodyStart + child.size <= head.length) {
          if (child.size === 4) duration = view(head).getFloat32(child.bodyStart);
          if (child.size === 8) duration = view(head).getFloat64(child.bodyStart);
        }
        at = child.bodyStart + child.size;
      }
      return { scale, duration: duration && duration > 0 ? duration : null, info: element };
    }
    offset = element.bodyStart + element.size;
  }
  return null;
}

/** Highest block time in the last cluster found within `tail`, in timecode units. */
function readLastBlockTime(tail: Uint8Array): number | null {
  for (let at = tail.length - 5; at >= 0; at--) {
    if (tail[at] !== 0x1f || tail[at + 1] !== 0x43) continue;
    const cluster = readElement(tail, at);
    if (cluster?.id !== EBML_CLUSTER) continue;
    let base: number | null = null;
    let latest = 0;
    let offset = cluster.bodyStart;
    while (offset < tail.length) {
      const child = readElement(tail, offset);
      if (!child || child.size === null || child.id === EBML_CLUSTER) break;
      if (child.id === EBML_TIMECODE) base = readUnsigned(tail, child.bodyStart, child.size);
      let block: Element | null = child.id === EBML_SIMPLE_BLOCK ? child : null;
      if (child.id === EBML_BLOCK_GROUP) {
        const inner = readElement(tail, child.bodyStart);
        block = inner?.id === EBML_BLOCK ? inner : null;
      }
      if (block) {
        // Layout: track number (1–8 bytes), then a signed 16-bit time relative to the cluster.
        const trackLength = Math.clz32(tail[block.bodyStart] || 0xff) - 23;
        const timeAt = block.bodyStart + trackLength;
        if (timeAt + 2 <= tail.length) latest = Math.max(latest, view(tail).getInt16(timeAt));
      }
      offset = child.bodyStart + child.size;
    }
    if (base !== null) return base + latest;
  }
  return null;
}

const WEBM_HEAD_BYTES = 64 * 1024;

async function readWebmDuration(source: ByteSource): Promise<number | null> {
  const info = readWebmInfo(await source.read(0, WEBM_HEAD_BYTES));
  if (!info) return null;
  const toSeconds = (timecode: number) => (timecode * info.scale) / 1e9;
  if (info.duration !== null) return toSeconds(info.duration);

  // MediaRecorder never goes back to fill in the duration, so use the last recorded frame.
  for (let span = 1024 * 1024; ; span *= 4) {
    const length = Math.min(span, source.size);
    const last = readLastBlockTime(await source.read(source.size - length, length));
    if (last !== null) return last > 0 ? toSeconds(last) : null;
    if (length === source.size || span >= MAX_METADATA_BYTES) return null;
  }
}

/**
 * Adds the missing duration to a WebM made by MediaRecorder. Without it players show no length
 * and reviewers cannot seek. Returns the original blob when it is not such a file.
 */
export async function withWebmDuration(blob: Blob, durationSec: number): Promise<Blob> {
  const head = new Uint8Array(await blob.slice(0, WEBM_HEAD_BYTES).arrayBuffer());
  const parsed = readWebmInfo(head);
  if (!parsed || parsed.duration !== null || parsed.info.size === null || !(durationSec > 0)) {
    return blob;
  }
  const { info, scale } = parsed;
  const infoSize = info.size!;
  const bodyEnd = info.bodyStart + infoSize;

  const header = new Uint8Array(4 + 8);
  const headerView = view(header);
  headerView.setUint32(0, EBML_INFO);
  headerView.setBigUint64(4, BigInt(infoSize + 11) | (1n << 56n));
  const duration = new Uint8Array(3 + 8);
  duration.set([0x44, 0x89, 0x88]);
  view(duration).setFloat64(3, (durationSec * 1e9) / scale);

  return new Blob(
    [
      head.slice(0, info.start),
      header,
      head.slice(info.bodyStart, bodyEnd),
      duration,
      blob.slice(bodyEnd),
    ],
    { type: blob.type },
  );
}

// ---------------------------------------------------------------------------

async function readAviDuration(source: ByteSource): Promise<number | null> {
  const header = await source.read(0, 64);
  if (header.length < 52 || ascii(header, 24) !== "avih") return null;
  const microSecPerFrame = view(header).getUint32(32, true);
  const totalFrames = view(header).getUint32(48, true);
  const seconds = (microSecPerFrame * totalFrames) / 1e6;
  return seconds > 0 ? seconds : null;
}

/** Length of the video in seconds, or null when the file is damaged or not a known container. */
export async function readContainerDuration(source: ByteSource): Promise<number | null> {
  try {
    const head = await source.read(0, 12);
    if (head.length < 12) return null;
    let duration: number | null;
    if (view(head).getUint32(0) === 0x1a45dfa3) duration = await readWebmDuration(source);
    else if (ascii(head, 0) === "RIFF") duration = await readAviDuration(source);
    else duration = await readMp4Duration(source);
    return duration !== null && Number.isFinite(duration) && duration > 0 ? duration : null;
  } catch {
    return null;
  }
}
