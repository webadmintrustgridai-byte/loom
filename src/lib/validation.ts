/**
 * Shared Email, Form, and Video Validation Framework (Frontend + Backend)
 */

export const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$/;

export const ALLOWED_VIDEO_EXTENSIONS = [".mp4", ".mov", ".avi", ".webm"] as const;

export const ALLOWED_VIDEO_MIME_PREFIXES = [
  "video/mp4",
  "video/quicktime",
  "video/x-msvideo",
  "video/avi",
  "video/msvideo",
  "video/webm",
] as const;

export const MIN_VIDEO_FILE_SIZE_BYTES = 1024; // 1 KB
export const MAX_VIDEO_FILE_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB
export const MIN_VIDEO_DURATION_SEC = 1;
export const MAX_VIDEO_DURATION_SEC = 600; // 10 minutes general max (240s for 4-min assignments)

const DOMAIN_TYPO_MAP: Record<string, string> = {
  "gmial.com": "gmail.com",
  "gmal.com": "gmail.com",
  "gamil.com": "gmail.com",
  "gnail.com": "gmail.com",
  "gmaill.com": "gmail.com",
  "gmail.co": "gmail.com",
  "gmail.con": "gmail.com",
  "gmail.cpm": "gmail.com",
  "gmail.cm": "gmail.com",
  "gmail.om": "gmail.com",
  "gmai.com": "gmail.com",
  "yaho.com": "yahoo.com",
  "yahooo.com": "yahoo.com",
  "yhoo.com": "yahoo.com",
  "yahoo.con": "yahoo.com",
  "yahoo.co": "yahoo.com",
  "hotmal.com": "hotmail.com",
  "hotnail.com": "hotmail.com",
  "hotmai.com": "hotmail.com",
  "hotmail.con": "hotmail.com",
  "outlok.com": "outlook.com",
  "outllok.com": "outlook.com",
  "outloo.com": "outlook.com",
  "outlook.con": "outlook.com",
  "icloud.co": "icloud.com",
  "icloud.con": "icloud.com",
  "icoud.com": "icloud.com",
  "protonmal.com": "protonmail.com",
  "govenics.co": "govenics.com",
  "govenics.con": "govenics.com",
};

const KNOWN_DOMAINS = [
  "gmail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "icloud.com",
  "protonmail.com",
  "proton.me",
  "live.com",
  "edu.in",
  "ac.in",
  "govenics.com",
];

const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com",
  "tempmail.com",
  "10minutemail.com",
  "guerrillamail.com",
  "yopmail.com",
  "trashmail.com",
  "throwawaymail.com",
]);

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (__, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i]![j] = Math.min(dp[i - 1]![j]! + 1, dp[i]![j - 1]! + 1, dp[i - 1]![j - 1]! + cost);
    }
  }
  return dp[m]![n]!;
}

export type EmailValidationResult = {
  valid: boolean;
  normalized: string;
  error?: string | undefined;
  suggestion?: string | undefined;
  typoDetected?: boolean | undefined;
};

export function validateEmail(raw: string): EmailValidationResult {
  const normalized = (raw || "").trim().toLowerCase();
  if (!normalized) {
    return { valid: false, normalized, error: "Email address is required." };
  }
  if (normalized.length > 254) {
    return { valid: false, normalized, error: "Email address cannot exceed 254 characters." };
  }
  if (/\s/.test(normalized)) {
    return { valid: false, normalized, error: "Email address cannot contain spaces." };
  }
  if (!EMAIL_REGEX.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "Please enter a valid email address (for example, name@domain.com).",
    };
  }

  const [localPart, domain = ""] = normalized.split("@");
  if (
    !localPart ||
    localPart.length > 64 ||
    localPart.startsWith(".") ||
    localPart.endsWith(".") ||
    localPart.includes("..")
  ) {
    return {
      valid: false,
      normalized,
      error: "The part of the email address before the @ is not valid.",
    };
  }

  const labels = domain.split(".");
  const tld = labels[labels.length - 1] || "";
  if (labels.some((l) => !l || l.startsWith("-") || l.endsWith("-")) || tld.length < 2) {
    return {
      valid: false,
      normalized,
      error: "The part of the email address after the @ is not valid.",
    };
  }

  if (DISPOSABLE_DOMAINS.has(domain)) {
    return { valid: false, normalized, error: "Disposable email addresses are not permitted." };
  }

  // Direct typo lookup
  const mappedTypo = DOMAIN_TYPO_MAP[domain];
  if (mappedTypo) {
    return {
      valid: true,
      normalized,
      typoDetected: true,
      suggestion: `${localPart}@${mappedTypo}`,
    };
  }

  // Fuzzy typo check for common webmail providers
  if (!KNOWN_DOMAINS.includes(domain)) {
    for (const known of KNOWN_DOMAINS) {
      const dist = levenshtein(domain, known);
      if (dist > 0 && dist <= 2 && Math.abs(domain.length - known.length) <= 2) {
        return {
          valid: true,
          normalized,
          typoDetected: true,
          suggestion: `${localPart}@${known}`,
        };
      }
    }
  }

  return { valid: true, normalized };
}

export function normalizePhoneDigits(raw: string): string {
  const trimmed = (raw || "").trim();
  const digits = trimmed.replace(/\D/g, "");
  return trimmed.startsWith("+") ? `+${digits}` : digits;
}

/** Compares phone numbers by digits; "+91 98765 43210" and "9876543210" are the same number. */
export function isSamePhoneNumber(a: string, b: string): boolean {
  const left = (a || "").replace(/\D/g, "");
  const right = (b || "").replace(/\D/g, "");
  if (!left || !right) return false;
  if (left === right) return true;
  const [shorter, longer] = left.length < right.length ? [left, right] : [right, left];
  return shorter.length >= 10 && longer.length - shorter.length <= 3 && longer.endsWith(shorter);
}

export const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

export function validatePassword(password: string): { valid: boolean; error?: string } {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return {
      valid: false,
      error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters long.`,
    };
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return { valid: false, error: `Password cannot exceed ${MAX_PASSWORD_LENGTH} characters.` };
  }
  if (!password.trim()) return { valid: false, error: "Password cannot be only spaces." };
  return { valid: true };
}

export function validatePhone(raw: string): { valid: boolean; normalized: string; error?: string } {
  const normalized = (raw || "").trim().replace(/\s+/g, " ");
  if (!normalized) {
    return { valid: false, normalized, error: "Phone number is required." };
  }
  if (!/^\+?[\d\s().-]*$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "Use only digits, spaces, brackets, hyphens and a leading +.",
    };
  }
  const digits = normalized.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15 || normalized.length > 24) {
    return {
      valid: false,
      normalized,
      error: "Phone number must contain between 7 and 15 digits.",
    };
  }
  return { valid: true, normalized };
}

/** How every student password is made, as shown to the person it belongs to. */
export const PASSWORD_RULE =
  "the first 4 letters of the name in capitals, the last 4 digits of the phone number and the 2-digit birth day. Example: BALA861131.";

export function validateBirthDate(raw: string): { valid: boolean; error?: string } {
  const isPast = /^\d{4}-\d{2}-\d{2}$/.test(raw) && new Date(raw).getTime() < Date.now();
  return isPast ? { valid: true } : { valid: false, error: "Enter the date of birth." };
}

export function validateApplicationNumber(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = (raw || "").trim().toUpperCase();
  if (!normalized) {
    return { valid: false, normalized, error: "Application number is required." };
  }
  if (!/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(normalized)) {
    return {
      valid: false,
      normalized,
      error:
        "Application number must be 3 to 32 alphanumeric characters (letters, numbers, hyphens, or underscores).",
    };
  }
  return { valid: true, normalized };
}

export function validateFullName(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = (raw || "").normalize("NFC").trim().replace(/\s+/g, " ");
  if (!normalized) {
    return { valid: false, normalized, error: "Full name is required." };
  }
  if (normalized.length < 2 || normalized.length > 100) {
    return { valid: false, normalized, error: "Full name must be between 2 and 100 characters." };
  }
  // Letters of any script with their accents, plus the punctuation real names use.
  if (!/^[\p{L}\p{M}\d .,'’()/-]+$/u.test(normalized) || !/\p{L}/u.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: "Full name can only contain letters, numbers, spaces and . , ' ( ) / -",
    };
  }
  return { valid: true, normalized };
}

const PLAIN_LABEL = /^[\p{L}\p{M}\d .,()/-]+$/u;

export function validateAcademicYear(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = (raw || "").trim().replace(/\s+/g, " ");
  if (!normalized) {
    return { valid: false, normalized, error: "Academic year is required." };
  }
  if (normalized.length > 40) {
    return { valid: false, normalized, error: "Academic year cannot exceed 40 characters." };
  }
  if (!PLAIN_LABEL.test(normalized)) {
    return { valid: false, normalized, error: "Academic year contains invalid characters." };
  }
  return { valid: true, normalized };
}

export function validateSemester(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = (raw || "").trim().replace(/\s+/g, " ");
  if (!normalized) {
    return { valid: false, normalized, error: "Semester is required." };
  }
  if (normalized.length > 40) {
    return { valid: false, normalized, error: "Semester cannot exceed 40 characters." };
  }
  if (!PLAIN_LABEL.test(normalized)) {
    return { valid: false, normalized, error: "Semester contains invalid characters." };
  }
  return { valid: true, normalized };
}

export type StudentFormValidationResult = {
  valid: boolean;
  errors: Record<string, string>;
  emailSuggestion?: string | undefined;
};

export function validateStudentSubmissionFields(input: {
  name: string;
  email: string;
  phone: string;
  year?: string | undefined;
  semester?: string | undefined;
  applicationNumber?: string | undefined;
}): StudentFormValidationResult {
  const errors: Record<string, string> = {};
  const nameRes = validateFullName(input.name);
  if (!nameRes.valid && nameRes.error) errors["name"] = nameRes.error;

  const emailRes = validateEmail(input.email);
  if (!emailRes.valid && emailRes.error) errors["email"] = emailRes.error;

  const phoneRes = validatePhone(input.phone);
  if (!phoneRes.valid && phoneRes.error) errors["phone"] = phoneRes.error;

  if (input.year !== undefined) {
    const yearRes = validateAcademicYear(input.year);
    if (!yearRes.valid && yearRes.error) errors["year"] = yearRes.error;
  } else if (!input.applicationNumber?.trim()) {
    errors["year"] = "Academic year is required.";
  }

  if (input.semester !== undefined) {
    const semRes = validateSemester(input.semester);
    if (!semRes.valid && semRes.error) errors["semester"] = semRes.error;
  } else if (!input.applicationNumber?.trim()) {
    errors["semester"] = "Semester is required.";
  }

  if (input.applicationNumber?.trim()) {
    const appRes = validateApplicationNumber(input.applicationNumber);
    if (!appRes.valid && appRes.error) errors["applicationNumber"] = appRes.error;
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
    emailSuggestion: emailRes.suggestion,
  };
}

export function getExtensionFromFilename(filename: string): string {
  const idx = filename.lastIndexOf(".");
  return idx >= 0 ? filename.slice(idx).toLowerCase() : "";
}

export function isSupportedVideoFormat(filename: string, mimeType: string): boolean {
  const ext = getExtensionFromFilename(filename);
  const extAllowed = (ALLOWED_VIDEO_EXTENSIONS as readonly string[]).includes(ext);
  const normalizedMime = (mimeType || "").toLowerCase().split(";")[0]?.trim() || "";
  const mimeAllowed = (ALLOWED_VIDEO_MIME_PREFIXES as readonly string[]).includes(normalizedMime);
  if (normalizedMime && normalizedMime !== "application/octet-stream") {
    return mimeAllowed || extAllowed;
  }
  return extAllowed;
}

/**
 * Inspects container magic bytes to detect corrupted, misnamed, or non-video binary files.
 */
export function detectVideoMagicBytes(
  bytes: Uint8Array,
  filename: string,
  mimeType: string,
): { valid: boolean; detectedFormat?: string; error?: string } {
  if (!bytes || bytes.length < 12) {
    return {
      valid: false,
      error: "This file is too small or too damaged to be a video.",
    };
  }

  const ext = getExtensionFromFilename(filename);
  const mime = (mimeType || "").toLowerCase();

  // Reject plain text / HTML / executable / JSON files disguised as video
  if (bytes[0] === 0x3c && (bytes[1] === 0x21 || bytes[1] === 0x68 || bytes[1] === 0x73)) {
    return { valid: false, error: "This file is a web page, not a video." };
  }
  if (bytes[0] === 0x7b && bytes[1] === 0x22) {
    return { valid: false, error: "This file contains text, not a video." };
  }
  if (bytes[0] === 0x4d && bytes[1] === 0x5a) {
    return { valid: false, error: "This file is a program, not a video." };
  }

  // WebM / Matroska EBML header: 0x1A 0x45 0xDF 0xA3
  const isEbml = bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
  if (isEbml) {
    return { valid: true, detectedFormat: "webm" };
  }

  // ISO BMFF (MP4 / MOV): bytes 4..7 == 'ftyp' (or 'moov', 'mdat', 'wide', 'free' for MOV)
  const boxTag = String.fromCharCode(bytes[4]!, bytes[5]!, bytes[6]!, bytes[7]!);
  if (boxTag === "ftyp") {
    const brand = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!).toLowerCase();
    return { valid: true, detectedFormat: brand.startsWith("qt") ? "mov" : "mp4" };
  }
  if (boxTag === "moov" || boxTag === "mdat" || boxTag === "wide" || boxTag === "free") {
    return { valid: true, detectedFormat: "mov" };
  }

  // AVI: 'RIFF' at 0..3 and 'AVI ' at 8..11
  const riff = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  const avi = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!);
  if (riff === "RIFF" && avi === "AVI ") {
    return { valid: true, detectedFormat: "avi" };
  }

  const expectsKnownContainer =
    [".mp4", ".mov", ".avi", ".webm"].includes(ext) ||
    mime.includes("mp4") ||
    mime.includes("quicktime") ||
    mime.includes("avi") ||
    mime.includes("webm");

  if (expectsKnownContainer) {
    return {
      valid: false,
      error: "This file is damaged or is not really an MP4, MOV, AVI or WebM video.",
    };
  }

  return {
    valid: false,
    error: "Unsupported video format. Use MP4, MOV, AVI or WebM.",
  };
}

export type VideoValidationInput = {
  filename: string;
  mimeType: string;
  fileSize: number;
  durationSec?: number | undefined;
  minDurationSec?: number | undefined;
  maxDurationSec?: number | undefined;
  minFileSizeBytes?: number | undefined;
  maxFileSizeBytes?: number | undefined;
  headerBytes?: Uint8Array | undefined;
};

export function validateVideoSubmissionFile(input: VideoValidationInput): {
  valid: boolean;
  errors: Record<string, string>;
} {
  const errors: Record<string, string> = {};
  const minBytes = input.minFileSizeBytes ?? MIN_VIDEO_FILE_SIZE_BYTES;
  const maxBytes = input.maxFileSizeBytes ?? MAX_VIDEO_FILE_SIZE_BYTES;
  const minDur = input.minDurationSec ?? MIN_VIDEO_DURATION_SEC;
  const maxDur = input.maxDurationSec ?? MAX_VIDEO_DURATION_SEC;

  if (!input.filename || !input.fileSize) {
    errors["file"] = "A recorded or uploaded video file is required before submission.";
    return { valid: false, errors };
  }

  if (!isSupportedVideoFormat(input.filename, input.mimeType)) {
    errors["fileType"] =
      `Unsupported file format '${input.mimeType || getExtensionFromFilename(input.filename)}'. Supported formats are MP4, MOV, AVI and WebM.`;
  }

  if (input.fileSize < minBytes) {
    errors["fileSize"] =
      `Video file is too small (${input.fileSize} bytes). Minimum required size is ${Math.round(minBytes / 1024)} KB to ensure a valid recording.`;
  } else if (input.fileSize > maxBytes) {
    errors["fileSize"] =
      `Video file exceeds the maximum size limit of ${Math.round(maxBytes / (1024 * 1024))} MB.`;
  }

  if (input.durationSec !== undefined) {
    if (!Number.isFinite(input.durationSec) || input.durationSec < minDur) {
      errors["duration"] = `Video duration must be at least ${minDur} seconds.`;
    } else if (input.durationSec > maxDur) {
      errors["duration"] =
        `Video duration (${Math.round(input.durationSec)}s) exceeds the maximum allowed ${maxDur} seconds.`;
    }
  }

  if (input.headerBytes && !errors["fileType"]) {
    const magic = detectVideoMagicBytes(input.headerBytes, input.filename, input.mimeType);
    if (!magic.valid && magic.error) {
      errors["corrupted"] = magic.error;
    }
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}
