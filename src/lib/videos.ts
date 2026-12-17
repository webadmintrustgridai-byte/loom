export type Video = {
  id: string;
  title: string;
  description?: string | undefined;
  durationSec: number;
  createdAt: string; // ISO
  favorite: boolean;
  shared: boolean;
  /** true for clearly-labelled preview data with no real media file */
  isSample: boolean;
  /** object URL of a real local recording (session only) */
  blobUrl?: string | undefined;
  mimeType?: string | undefined;
  hue: number;
  views?: number | undefined;
  visibility?: ("public" | "unlisted" | "private") | undefined;
  tags?: string[] | undefined;
  category?: string | undefined;
  assignmentId?: string | undefined;
  assignmentTitle?: string | undefined;
  cmsUrl?: string | undefined;
  speechAnalytics?:
    | {
        totalWords: number;
        totalSentences: number;
        avgWordsPerSentence: number;
        speakingDurationSec: number;
        wordsPerMinute: number;
        transcriptText: string;
        calculatedAt: string;
        disclaimer: string;
      }
    | undefined;
  folderId?: string | undefined;
  channelIds?: string[] | undefined;
  groupIds?: string[] | undefined;
  author?:
    | {
        id: string;
        name: string;
        email: string;
        avatar?: string | undefined;
        role?: string | undefined;
      }
    | undefined;
  ownerId?: string | undefined;
  organizationId?: string | undefined;
  originalFilename?: string | undefined;
  storageKey?: string | undefined;
  fileSize?: number | undefined;
  thumbnailUrl?: string | undefined;
  playbackUrl?: string | undefined;
  moderationStatus?: ("Pending" | "Approved" | "Rejected" | "Escalated") | undefined;
  status?:
    | "Draft"
    | "Uploading"
    | "Processing"
    | "Needs Review"
    | "Published"
    | "Rejected"
    | "Failed"
    | "ready"
    | "processing"
    | "flagged"
    | "failed"
    | undefined;
  chapters?: { time: number; title: string }[] | undefined;
  transcript?: { time: number; text: string }[] | undefined;
  transcriptionStatus?:
    "Not Started" | "Queued" | "Processing" | "Completed" | "Failed" | undefined;
  transcriptionLanguage?: string | undefined;
  transcriptionError?: string | undefined;
  transcriptionProvider?: string | undefined;
  transcriptionNoSpeech?: boolean | undefined;
  transcriptionUpdatedAt?: string | undefined;
  comments?:
    | {
        id: string;
        author: string;
        avatar?: string | undefined;
        text: string;
        createdAt: string;
        timestamp?: number | undefined;
      }[]
    | undefined;
};

export type UserRole = "super_admin" | "org_admin" | "admin" | "creator" | "moderator" | "viewer";

export type UserCategory = "super_admin" | "organization" | "direct_user";

export type OrganizationType = "company" | "college" | "university" | "firm";

export type UserProfile = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  userCategory?: UserCategory | undefined;
  organizationId?: string | undefined;
  accountStatus?: "active" | "suspended" | undefined;
  phone?: string | undefined;
  organization?: string | undefined;
  designation?: string | undefined;
  title?: string | undefined;
  avatar?: string | undefined;
  bio?: string | undefined;
  timezone?: string | undefined;
};

export type NotificationItem = {
  id: string;
  title: string;
  message: string;
  type: "video" | "comment" | "system" | "moderation";
  read: boolean;
  createdAt: string;
  link?: string;
};

export type ModerationReport = {
  id: string;
  videoId: string;
  videoTitle: string;
  creatorName: string;
  reporter: string;
  reason: "copyright" | "inappropriate" | "spam" | "harassment" | "other";
  severity: "low" | "medium" | "high";
  status: "pending" | "approved" | "rejected" | "escalated";
  flaggedAt: string;
  notes?: string | undefined;
  thumbnailHue: number;
  flaggedTimestampSec: number;
  excerpt: string;
};

export type UserManagementItem = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: "active" | "suspended" | "pending";
  joinedAt: string;
  videosCount: number;
  lastActive: string;
};

export type ProcessingJob = {
  id: string;
  videoId: string;
  videoTitle: string;
  stage:
    | "Ingesting"
    | "Transcoding 1080p"
    | "Transcoding 720p"
    | "Whisper Transcription"
    | "AI Moderation Scan";
  type: "transcode" | "whisper_stt" | "thumbnail" | "moderation_ai";
  status: "queued" | "processing" | "completed" | "failed";
  progress: number;
  duration: string;
  workerNode: string;
  createdAt: string;
  error?: string | undefined;
};

export type AuditLogItem = {
  id: string;
  actor: string;
  actorEmail: string;
  action: string;
  target: string;
  ip: string;
  severity: "info" | "warning" | "critical";
  timestamp: string;
  details?: string | undefined;
};

export type RolePermission = {
  id: string;
  category: "Videos" | "Recording Studio" | "Collaboration & Portal" | "Moderation & System";
  name: string;
  description: string;
  admin: boolean;
  creator: boolean;
  moderator: boolean;
  viewer: boolean;
};

const day = 86_400_000;
const now = Date.now();

/** SAMPLE DATA — for UI preview only. These entries have no media files. */
export const SAMPLE_VIDEOS: Video[] = [
  {
    id: "sample-1",
    title: "Q3 product roadmap walkthrough",
    description:
      "A deep dive into our core product initiatives for Q3, including workspace analytics and improved team sharing.",
    durationSec: 312,
    createdAt: new Date(now - day * 0.2).toISOString(),
    favorite: true,
    shared: true,
    isSample: true,
    hue: 268,
    views: 1420,
    visibility: "public",
    category: "Product Walkthroughs",
    tags: ["Product", "Roadmap", "Q3", "Planning"],
    author: {
      id: "u-1",
      name: "TRUSTGRID Studio",
      email: "studio@trustgrid.ai",
      role: "Product Lead",
    },
    status: "ready",
    chapters: [
      { time: 0, title: "Overview & Objectives" },
      { time: 75, title: "Feature Highlights" },
      { time: 180, title: "Release Timeline" },
      { time: 260, title: "Q&A and Next Steps" },
    ],
    transcript: [
      {
        time: 0,
        text: "Welcome everyone! Today I want to walk you through our planned roadmap for the upcoming quarter.",
      },
      {
        time: 35,
        text: "First, our main focus is making team video async communication seamless and blazing fast.",
      },
      {
        time: 75,
        text: "Let's take a look at the feature highlights on slide four, specifically the new studio recorder.",
      },
      {
        time: 125,
        text: "Notice how the canvas compositing works directly inside the browser with zero lag.",
      },
      {
        time: 180,
        text: "Our target rollout begins next month for beta testers, followed by a general release.",
      },
      {
        time: 260,
        text: "Please leave your comments and feedback directly in the timeline below. Thanks for watching!",
      },
    ],
    comments: [
      {
        id: "c-1",
        author: "Sarah Connor",
        avatar: "SC",
        text: "Great roadmap breakdown! Love the new player scrubber.",
        createdAt: "2 hours ago",
        timestamp: 82,
      },
      {
        id: "c-2",
        author: "David Miller",
        avatar: "DM",
        text: "When will the API for webhooks be ready for test?",
        createdAt: "4 hours ago",
        timestamp: 190,
      },
    ],
  },
  {
    id: "sample-2",
    title: "Bug repro: checkout button modal flicker",
    description:
      "Screen capture demonstrating the race condition when double clicking the complete purchase button.",
    durationSec: 74,
    createdAt: new Date(now - day * 1).toISOString(),
    favorite: false,
    shared: false,
    isSample: true,
    hue: 295,
    views: 89,
    visibility: "unlisted",
    category: "Bug Reports",
    tags: ["Engineering", "Bug", "Frontend", "Checkout"],
    author: { id: "u-2", name: "Elena Rostova", email: "elena@example.com", role: "QA Engineer" },
    status: "ready",
    chapters: [
      { time: 0, title: "Steps to Reproduce" },
      { time: 30, title: "Console Log Inspection" },
      { time: 55, title: "Expected vs Actual Behavior" },
    ],
    transcript: [
      {
        time: 0,
        text: "Quick recording to show the intermittent flicker on the checkout submit button.",
      },
      {
        time: 25,
        text: "If we throttle network to 3G and click twice quickly, notice the dialog closes and reopens.",
      },
      {
        time: 50,
        text: "Here is the error log in DevTools showing the duplicate mutation request.",
      },
    ],
    comments: [
      {
        id: "c-3",
        author: "Marcus Vance",
        avatar: "MV",
        text: "I can take this ticket! Looks like a debounce is missing.",
        createdAt: "1 day ago",
        timestamp: 40,
      },
    ],
  },
  {
    id: "sample-3",
    title: "Onboarding flow feedback & UX polish",
    description: "Detailed feedback on the new signup onboarding wizard for first-time creators.",
    durationSec: 185,
    createdAt: new Date(now - day * 3).toISOString(),
    favorite: false,
    shared: true,
    isSample: true,
    hue: 230,
    views: 520,
    visibility: "public",
    category: "Design Reviews",
    tags: ["Design", "UX", "Onboarding", "Critique"],
    author: { id: "u-3", name: "Jessica Alba", email: "jessica@example.com", role: "Design Lead" },
    status: "ready",
    chapters: [
      { time: 0, title: "Introduction & Current Flow" },
      { time: 60, title: "Friction Points Identified" },
      { time: 130, title: "Proposed Solutions" },
    ],
    transcript: [
      {
        time: 0,
        text: "Hey team, reviewing the new 3-step onboarding flow before we push to production.",
      },
      {
        time: 45,
        text: "The permission prompt for microphone access feels a bit sudden without prior context.",
      },
      {
        time: 95,
        text: "I recommend adding an educational primer card explaining why we need camera permissions.",
      },
    ],
    comments: [],
  },
  {
    id: "sample-4",
    title: "Design review — settings page & permissions",
    description:
      "Walkthrough of the settings page layout changes and RBAC permissions matrix design.",
    durationSec: 428,
    createdAt: new Date(now - day * 6).toISOString(),
    favorite: true,
    shared: false,
    isSample: true,
    hue: 200,
    views: 890,
    visibility: "private",
    category: "Design Reviews",
    tags: ["Settings", "RBAC", "Design"],
    author: {
      id: "u-1",
      name: "TRUSTGRID Studio",
      email: "studio@trustgrid.ai",
      role: "Product Lead",
    },
    status: "ready",
    chapters: [
      { time: 0, title: "Settings Architecture" },
      { time: 120, title: "Permission Matrices" },
      { time: 280, title: "Security & Audit Controls" },
    ],
    transcript: [
      {
        time: 0,
        text: "Walking through the newly designed settings tabs and role-based permissions table.",
      },
      {
        time: 80,
        text: "Each role now clearly defines its capabilities across recording, collaboration and moderation.",
      },
    ],
    comments: [],
  },
  {
    id: "sample-5",
    title: "Weekly company-wide update: milestones & metrics",
    description:
      "All-hands async weekly recap on subscriber growth, platform uptime, and top community videos.",
    durationSec: 241,
    createdAt: new Date(now - day * 12).toISOString(),
    favorite: false,
    shared: false,
    isSample: true,
    hue: 320,
    views: 3100,
    visibility: "public",
    category: "Company Updates",
    tags: ["All-Hands", "Company", "Metrics", "Weekly"],
    author: { id: "u-4", name: "Sophia Reynolds", email: "sophia@example.com", role: "Executive" },
    status: "ready",
    chapters: [
      { time: 0, title: "Key Milestones This Week" },
      { time: 90, title: "Platform Reliability & Scale" },
      { time: 180, title: "Shoutouts & Celebrations" },
    ],
    transcript: [
      {
        time: 0,
        text: "Happy Friday everyone! Here is our weekly digest on platform milestones and engagement.",
      },
      {
        time: 70,
        text: "We crossed 100,000 recorded video minutes this week with zero dropped frames reported.",
      },
      {
        time: 160,
        text: "Big shoutout to the engineering team for launching the new high-performance audio engine!",
      },
    ],
    comments: [
      {
        id: "c-4",
        author: "TRUSTGRID Studio",
        avatar: "TG",
        text: "Awesome metrics! Kudos to the team.",
        createdAt: "2 days ago",
        timestamp: 120,
      },
    ],
  },
];

export const SAMPLE_NOTIFICATIONS: NotificationItem[] = [
  {
    id: "notif-1",
    title: "New comment on your video",
    message:
      "Sarah Connor commented on 'Q3 product roadmap walkthrough': 'Great roadmap breakdown! Love the new player scrubber.'",
    type: "comment",
    read: false,
    createdAt: "10 minutes ago",
    link: "/videos/sample-1",
  },
  {
    id: "notif-2",
    title: "Video processing completed",
    message:
      "Your video 'Design review — settings page' is fully transcoded (1080p) and ready to share.",
    type: "video",
    read: false,
    createdAt: "1 hour ago",
    link: "/videos/sample-4",
  },
  {
    id: "notif-3",
    title: "Moderation review required",
    message:
      "A video was reported for potential copyright audio. 1 item waiting in moderator queue.",
    type: "moderation",
    read: false,
    createdAt: "3 hours ago",
    link: "/admin/moderation",
  },
  {
    id: "notif-4",
    title: "System maintenance completed",
    message: "Transcoder worker nodes upgraded to engine v2.4. Processing speed increased by 30%.",
    type: "system",
    read: true,
    createdAt: "1 day ago",
  },
  {
    id: "notif-5",
    title: "Welcome to TRUSTGRID",
    message:
      "Explore the recording studio, submit screening assignments, and track review updates.",
    type: "system",
    read: true,
    createdAt: "3 days ago",
  },
];

export const SAMPLE_MODERATION_REPORTS: ModerationReport[] = [
  {
    id: "mod-101",
    videoId: "sample-2",
    videoTitle: "Bug repro: checkout button modal flicker",
    creatorName: "Elena Rostova",
    reporter: "automated-scanner@system",
    reason: "inappropriate",
    severity: "low",
    status: "pending",
    flaggedAt: "2 hours ago",
    notes: "Automated scan flagged potential test card numbers visible on screen.",
    thumbnailHue: 295,
    flaggedTimestampSec: 28,
    excerpt:
      "Screen capture shows placeholder mock test data: 4111-XXXX-XXXX-1111 (synthetic test number).",
  },
  {
    id: "mod-102",
    videoId: "sample-1",
    videoTitle: "Q3 product roadmap walkthrough",
    creatorName: "TRUSTGRID Studio",
    reporter: "user-feedback@external.io",
    reason: "copyright",
    severity: "medium",
    status: "pending",
    flaggedAt: "5 hours ago",
    notes: "Background audio contains 15 seconds of commercial soundtrack snippet.",
    thumbnailHue: 268,
    flaggedTimestampSec: 145,
    excerpt: "Identified match: 'Lo-Fi Chill Beat #42' during slide transition background audio.",
  },
  {
    id: "mod-103",
    videoId: "sample-3",
    videoTitle: "Onboarding flow feedback & UX polish",
    creatorName: "Jessica Alba",
    reporter: "community-flag@system",
    reason: "spam",
    severity: "low",
    status: "approved",
    flaggedAt: "1 day ago",
    notes: "Reported as promotional spam. Reviewed and cleared: valid product critique.",
    thumbnailHue: 230,
    flaggedTimestampSec: 0,
    excerpt: "User reported video as external promotional material. False positive.",
  },
  {
    id: "mod-104",
    videoId: "sample-5",
    videoTitle: "Weekly company-wide update: milestones & metrics",
    creatorName: "Sophia Reynolds",
    reporter: "security-audit@internal",
    reason: "other",
    severity: "high",
    status: "rejected",
    flaggedAt: "3 days ago",
    notes: "Contained unreleased financial projection chart. Removed from public access.",
    thumbnailHue: 320,
    flaggedTimestampSec: 110,
    excerpt:
      "Slide 8 revealed internal quarterly ARR targets before official quarterly disclosure.",
  },
];

export const SAMPLE_USERS: UserManagementItem[] = [
  {
    id: "u-1",
    name: "Ruba",
    email: "studio@trustgrid.ai",
    role: "admin",
    status: "active",
    joinedAt: "Jan 12, 2026",
    videosCount: 24,
    lastActive: "Just now",
  },
  {
    id: "u-2",
    name: "Elena Rostova",
    email: "elena@example.com",
    role: "creator",
    status: "active",
    joinedAt: "Feb 03, 2026",
    videosCount: 15,
    lastActive: "2 hours ago",
  },
  {
    id: "u-3",
    name: "Marcus Vance",
    email: "marcus@example.com",
    role: "moderator",
    status: "active",
    joinedAt: "Feb 18, 2026",
    videosCount: 8,
    lastActive: "35 mins ago",
  },
  {
    id: "u-4",
    name: "Sarah Connor",
    email: "sarah@example.com",
    role: "creator",
    status: "active",
    joinedAt: "Mar 01, 2026",
    videosCount: 19,
    lastActive: "Yesterday",
  },
  {
    id: "u-5",
    name: "Liam O'Connor",
    email: "liam@example.com",
    role: "viewer",
    status: "pending",
    joinedAt: "Mar 14, 2026",
    videosCount: 0,
    lastActive: "3 days ago",
  },
  {
    id: "u-6",
    name: "Dmitri Volkov",
    email: "dmitri@example.com",
    role: "viewer",
    status: "suspended",
    joinedAt: "Dec 20, 2025",
    videosCount: 3,
    lastActive: "2 weeks ago",
  },
];

export const SAMPLE_PROCESSING_JOBS: ProcessingJob[] = [
  {
    id: "job-801",
    videoId: "rec-1729801",
    videoTitle: "Client demo walkthrough — Project GreenNext",
    stage: "Transcoding 1080p",
    type: "transcode",
    status: "processing",
    progress: 74,
    duration: "1m 12s",
    workerNode: "worker-gpu-us-east-4a",
    createdAt: "2 mins ago",
  },
  {
    id: "job-802",
    videoId: "rec-1729802",
    videoTitle: "Sprint retrospective summary & action items",
    stage: "Whisper Transcription",
    type: "whisper_stt",
    status: "processing",
    progress: 42,
    duration: "45s",
    workerNode: "worker-ai-us-east-1b",
    createdAt: "4 mins ago",
  },
  {
    id: "job-803",
    videoId: "sample-1",
    videoTitle: "Q3 product roadmap walkthrough",
    stage: "AI Moderation Scan",
    type: "moderation_ai",
    status: "completed",
    progress: 100,
    duration: "28s",
    workerNode: "worker-sec-us-east-2c",
    createdAt: "25 mins ago",
  },
  {
    id: "job-804",
    videoId: "sample-3",
    videoTitle: "Onboarding flow feedback & UX polish",
    stage: "Transcoding 720p",
    type: "transcode",
    status: "completed",
    progress: 100,
    duration: "1m 05s",
    workerNode: "worker-gpu-us-east-3b",
    createdAt: "1 hour ago",
  },
  {
    id: "job-805",
    videoId: "rec-legacy-99",
    videoTitle: "Raw screen capture archive export",
    stage: "Transcoding 1080p",
    type: "transcode",
    status: "failed",
    progress: 88,
    duration: "3m 40s",
    workerNode: "worker-gpu-us-east-1a",
    createdAt: "3 hours ago",
    error:
      "FFmpeg exit code 1: Corrupt MOOV atom detected at byte offset 4819200. Container unrecoverable.",
  },
];

export const SAMPLE_AUDIT_LOGS: AuditLogItem[] = [
  {
    id: "log-501",
    actor: "TRUSTGRID Studio",
    actorEmail: "studio@trustgrid.ai",
    action: "user.login",
    target: "Session Auth (Web)",
    ip: "192.168.1.104 (San Francisco, US)",
    severity: "info",
    timestamp: "Oct 24, 2026, 20:45:12",
    details: "Successful 2FA passwordless session initialization.",
  },
  {
    id: "log-502",
    actor: "Marcus Vance",
    actorEmail: "marcus@example.com",
    action: "moderation.video_approved",
    target: "Video: sample-3",
    ip: "10.0.4.15 (Seattle, US)",
    severity: "info",
    timestamp: "Oct 24, 2026, 19:12:05",
    details: "Cleared flagged spam report. False positive flag dismissed.",
  },
  {
    id: "log-503",
    actor: "TRUSTGRID Studio",
    actorEmail: "studio@trustgrid.ai",
    action: "user.role_changed",
    target: "User: Sarah Connor (Viewer -> Creator)",
    ip: "192.168.1.104 (San Francisco, US)",
    severity: "warning",
    timestamp: "Oct 24, 2026, 17:30:44",
    details: "Elevated role permissions for sarah@example.com to Creator.",
  },
  {
    id: "log-504",
    actor: "Security System",
    actorEmail: "system@loomstudio.internal",
    action: "auth.failed_attempt",
    target: "Account: dmitri@example.com",
    ip: "185.220.101.5 (Frankfurt, DE)",
    severity: "critical",
    timestamp: "Oct 24, 2026, 14:02:18",
    details: "5 consecutive failed password attempts detected. Account temporarily suspended.",
  },
  {
    id: "log-505",
    actor: "Elena Rostova",
    actorEmail: "elena@example.com",
    action: "video.deleted",
    target: "Video: Bug repro ticket #404",
    ip: "172.16.8.20 (Austin, US)",
    severity: "info",
    timestamp: "Oct 24, 2026, 11:22:30",
    details: "User initiated permanent deletion of recording.",
  },
];

export const SAMPLE_ROLE_PERMISSIONS: RolePermission[] = [
  {
    id: "p-1",
    category: "Videos",
    name: "Record and Upload Videos",
    description: "Access the recording studio and upload new video files.",
    admin: true,
    creator: true,
    moderator: false,
    viewer: false,
  },
  {
    id: "p-2",
    category: "Videos",
    name: "Edit Own Video Metadata",
    description: "Modify title, description, tags, and visibility for videos you created.",
    admin: true,
    creator: true,
    moderator: false,
    viewer: false,
  },
  {
    id: "p-3",
    category: "Videos",
    name: "Delete Any Video",
    description: "Permanently take down or delete videos belonging to any user.",
    admin: true,
    creator: false,
    moderator: true,
    viewer: false,
  },
  {
    id: "p-4",
    category: "Recording Studio",
    name: "Picture-in-Picture Webcam Compositing",
    description: "Render live floating camera bubble directly into the final recording output.",
    admin: true,
    creator: true,
    moderator: false,
    viewer: false,
  },
  {
    id: "p-5",
    category: "Recording Studio",
    name: "Unlimited Duration Recording",
    description: "Record sessions exceeding standard 15-minute free tier limits.",
    admin: true,
    creator: true,
    moderator: false,
    viewer: false,
  },
  {
    id: "p-6",
    category: "Collaboration & Portal",
    name: "Watch Public and Shared Videos",
    description: "Browse the Video Portal and watch shared async video messages.",
    admin: true,
    creator: true,
    moderator: true,
    viewer: true,
  },
  {
    id: "p-7",
    category: "Collaboration & Portal",
    name: "Post Comments and Reactions",
    description: "Leave timestamped comments and emoji reactions on videos.",
    admin: true,
    creator: true,
    moderator: true,
    viewer: true,
  },
  {
    id: "p-8",
    category: "Moderation & System",
    name: "Access Moderator Review Queue",
    description: "Inspect reported videos, view flagged transcripts, and issue takedowns.",
    admin: true,
    creator: false,
    moderator: true,
    viewer: false,
  },
  {
    id: "p-9",
    category: "Moderation & System",
    name: "Manage User Roles and Status",
    description: "Invite users, change role permissions, and suspend accounts.",
    admin: true,
    creator: false,
    moderator: false,
    viewer: false,
  },
  {
    id: "p-10",
    category: "Moderation & System",
    name: "Inspect System Processing Jobs & Logs",
    description: "Monitor transcoding queues, Whisper transcription nodes, and retry failed jobs.",
    admin: true,
    creator: false,
    moderator: false,
    viewer: false,
  },
  {
    id: "p-11",
    category: "Moderation & System",
    name: "View Security Audit Logs",
    description: "Access compliance audit trails and export CSV logs.",
    admin: true,
    creator: false,
    moderator: true,
    viewer: false,
  },
];

export function formatDuration(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** Elapsed time in words, for spans such as a review that took two days. */
export function formatElapsed(sec: number) {
  const minutes = Math.round(sec / 60);
  if (sec < 60) return `${Math.round(sec)} sec`;
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} h ${minutes % 60} min` : `${hours} h`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"}${hours % 24 ? ` ${hours % 24} h` : ""}`;
}

export function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

export function formatFileSize(bytes: number) {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 10 || idx === 0 ? Math.round(val) : val.toFixed(1)} ${units[idx]}`;
}

export type SortKey = "newest" | "oldest" | "title" | "duration" | "views";

export function filterAndSort(videos: Video[], query: string, sort: SortKey) {
  const q = query.trim().toLowerCase();
  const list = q
    ? videos.filter(
        (v) =>
          v.title.toLowerCase().includes(q) ||
          (v.description && v.description.toLowerCase().includes(q)) ||
          (v.tags && v.tags.some((t) => t.toLowerCase().includes(q))),
      )
    : [...videos];
  list.sort((a, b) => {
    if (sort === "newest") return b.createdAt.localeCompare(a.createdAt);
    if (sort === "oldest") return a.createdAt.localeCompare(b.createdAt);
    if (sort === "title") return a.title.localeCompare(b.title);
    if (sort === "duration") return b.durationSec - a.durationSec;
    if (sort === "views") return (b.views ?? 0) - (a.views ?? 0);
    return 0;
  });
  return list;
}
