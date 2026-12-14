export type VideoStatus =
  "Draft" | "Uploading" | "Processing" | "Needs Review" | "Published" | "Rejected" | "Failed";

export type VideoModerationStatus =
  | "Pending"
  | "In Review"
  | "Approved"
  | "Rejected"
  | "Resubmission Required"
  | "On Hold"
  | "Escalated";

export type TranscriptionStatus = "Not Started" | "Queued" | "Processing" | "Completed" | "Failed";

export type SpeechAnalyticsMetrics = {
  totalWords: number;
  totalSentences: number;
  avgWordsPerSentence: number;
  speakingDurationSec: number;
  wordsPerMinute: number;
  transcriptText: string;
  calculatedAt: string;
  disclaimer: string;
};

export type VideoVisibility = "public" | "unlisted" | "private";

export type UserCategory = "super_admin" | "organization" | "direct_user";

export type EnterpriseRole =
  "super_admin" | "org_admin" | "admin" | "creator" | "moderator" | "viewer";

export type OrganizationType = "company" | "college" | "university" | "firm";

export type VideoAuthor = {
  id: string;
  name: string;
  email: string;
  avatar?: string | undefined;
  role?: string | undefined;
  userCategory?: UserCategory | undefined;
  organizationId?: string | undefined;
  organizationName?: string | undefined;
};

export type VideoRecord = {
  id: string;
  title: string;
  description: string;
  ownerId: string;
  organizationId?: string | undefined;
  author: VideoAuthor;
  originalFilename: string;
  storageKey: string;
  fileSize: number;
  mimeType: string;
  durationSec: number;
  thumbnailUrl?: string | undefined;
  hue: number;
  createdAt: string;
  updatedAt: string;
  status: VideoStatus;
  moderationStatus: VideoModerationStatus;
  visibility: VideoVisibility;
  views: number;
  favorite: boolean;
  shared: boolean;
  isSample: boolean;
  category: string;
  assignmentId?: string | undefined;
  assignmentTitle?: string | undefined;
  cmsUrl?: string | undefined;
  cmsEntryId?: string | undefined;
  reviewerId?: string | undefined;
  reviewDate?: string | undefined;
  reviewComments?: string | undefined;
  rejectionReason?: string | undefined;
  resubmissionCount?: number | undefined;
  speechAnalytics?: SpeechAnalyticsMetrics | undefined;
  tags: string[];
  folderId?: string | undefined;
  channelIds?: string[] | undefined;
  groupIds?: string[] | undefined;
  chapters?: { time: number; title: string }[] | undefined;
  transcript?: { time: number; text: string }[] | undefined;
  transcriptionStatus?: TranscriptionStatus | undefined;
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

export type CmsDashboardStats = {
  totalVideos: number;
  publishedVideos: number;
  processingVideos: number;
  needsReviewVideos: number;
  failedVideos: number;
  draftVideos: number;
  totalViews: number;
  totalDurationSec: number;
  totalDurationMinutes: number;
  storageUsedBytes: number;
};
