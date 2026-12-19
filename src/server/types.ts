export type VideoStatus =
  "Draft" | "Uploading" | "Processing" | "Needs Review" | "Published" | "Rejected" | "Failed";

export type VideoModerationStatus =
  | "Pending"
  | "In Review"
  | "Approved"
  | "Rejected"
  | "Resubmission Required"
  | "Reupload Required"
  | "On Hold"
  | "Escalated";

export type SubmissionWorkflowStatus =
  | "Submitted"
  | "Pending Review"
  | "In Review"
  | "Approved"
  | "Reupload Required"
  | "Rejected"
  | "On Hold"
  | "Escalated";

export type CmsSyncStatus = "pending" | "synced" | "failed" | "not_configured";

export type PortalRole = "student" | "reviewer" | "super_admin";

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

export type UserCategory = "super_admin" | "reviewer" | "organization" | "direct_user" | "student";

export type EnterpriseRole =
  | "super_admin"
  | "reviewer"
  | "student"
  | "org_admin"
  | "admin"
  | "creator"
  | "moderator"
  | "viewer";

export type OrganizationType = "company" | "college" | "university" | "firm";

export type VideoAuthor = {
  id: string;
  candidateId?: string | undefined;
  name: string;
  email: string;
  phone?: string | undefined;
  year?: string | undefined;
  semester?: string | undefined;
  applicationNumber?: string | undefined;
  avatar?: string | undefined;
  role?: string | undefined;
  userCategory?: UserCategory | undefined;
  organizationId?: string | undefined;
  organizationName?: string | undefined;
};

export type VideoRecord = {
  id: string;
  candidateId?: string | undefined;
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
  submissionStatus?: SubmissionWorkflowStatus | undefined;
  visibility: VideoVisibility;
  views: number;
  favorite: boolean;
  shared: boolean;
  isSample: boolean;
  category: string;
  assignmentId?: string | undefined;
  assignmentTitle?: string | undefined;
  submissionMethod?: "recorded" | "uploaded" | undefined;
  applicationNumber?: string | undefined;
  studentPhone?: string | undefined;
  year?: string | undefined;
  semester?: string | undefined;
  videoUrl?: string | undefined;
  cmsUrl?: string | undefined;
  cmsEntryId?: string | undefined;
  cmsMediaId?: string | undefined;
  cmsMediaUrl?: string | undefined;
  cmsSyncStatus?: CmsSyncStatus | undefined;
  cmsSyncError?: string | undefined;
  cmsSyncedAt?: string | undefined;
  reviewerId?: string | undefined;
  reviewerName?: string | undefined;
  reviewDate?: string | undefined;
  reviewStartedAt?: string | undefined;
  reviewComments?: string | undefined;
  rejectionReason?: string | undefined;
  internalNotes?: string | undefined;
  resubmissionCount?: number | undefined;
  /** Set when the student replaced this video; it is kept for reference only. */
  supersededBy?: string | undefined;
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

export type ReviewHistoryEntry = {
  id: string;
  submissionId: string;
  videoId: string;
  reviewerId: string;
  reviewerName: string;
  reviewerRole: string;
  action:
    | "approve"
    | "reject"
    | "request_reupload"
    | "hold"
    | "escalate"
    | "start_review"
    | "note"
    | "resubmit";
  previousStatus: SubmissionWorkflowStatus;
  newStatus: SubmissionWorkflowStatus;
  comments?: string | undefined;
  rejectionReason?: string | undefined;
  internalNote?: string | undefined;
  createdAt: string;
};

export type SubmissionRecord = {
  submissionId: string;
  videoId: string;
  studentId: string;
  candidateId?: string | undefined;
  studentName: string;
  studentEmail: string;
  studentPhone: string;
  year?: string | undefined;
  semester?: string | undefined;
  applicationNumber: string;
  assignmentId?: string | undefined;
  assignmentTitle?: string | undefined;
  submissionMethod?: "recorded" | "uploaded" | undefined;
  title: string;
  description: string;
  fileName: string;
  mimeType: string;
  durationSec: number;
  fileSizeBytes: number;
  storagePath: string;
  uploadTimestamp: string;
  updatedAt: string;
  videoUrl?: string | undefined;
  cmsUrl: string;
  cmsEntryId?: string | undefined;
  cmsMediaId?: string | undefined;
  cmsMediaUrl?: string | undefined;
  cmsSyncStatus: CmsSyncStatus;
  cmsSyncError?: string | undefined;
  cmsSyncedAt?: string | undefined;
  reviewStatus: SubmissionWorkflowStatus;
  reviewerId?: string | undefined;
  reviewerName?: string | undefined;
  reviewStartedAt?: string | undefined;
  reviewDate?: string | undefined;
  reviewDurationSec?: number | undefined;
  comments?: string | undefined;
  rejectionReason?: string | undefined;
  internalNotes?: {
    id: string;
    authorId: string;
    authorName: string;
    text: string;
    createdAt: string;
  }[];
  resubmissionCount: number;
  reviewHistory: ReviewHistoryEntry[];
};

export type NotificationChannel = "dashboard" | "notification_center" | "email" | "realtime";

export type NotificationEventType =
  | "new_submission"
  | "cms_link_generated"
  | "cms_sync_failed"
  | "review_approved"
  | "review_rejected"
  | "reupload_required"
  | "review_on_hold"
  | "review_escalated"
  | "assessment_completed"
  | "daily_report";

export type NotificationRecord = {
  id: string;
  recipientUserId?: string | undefined;
  recipientEmail?: string | undefined;
  targetRoles: PortalRole[];
  eventType: NotificationEventType;
  title: string;
  message: string;
  submissionId?: string | undefined;
  videoId?: string | undefined;
  studentName?: string | undefined;
  cmsUrl?: string | undefined;
  dashboardLink?: string | undefined;
  emailStatus?: "sent" | "queued" | "failed" | "not_configured" | undefined;
  emailError?: string | undefined;
  channels: NotificationChannel[];
  readBy: string[];
  createdAt: string;
};

export type AuditLogRecord = {
  id: string;
  userId: string;
  userName: string;
  userEmail: string;
  userRole: string;
  timestamp: string;
  ipAddress: string;
  action: string;
  result: "success" | "failure" | "denied";
  entityType: string;
  entityId: string;
  details: string;
};

export type DailyStatusReport = {
  id: string;
  reportDate: string; // YYYY-MM-DD
  generatedAt: string;
  triggeredBy: "scheduler" | "manual";
  recipients: string[];
  emailDeliveryStatus: "sent" | "queued" | "failed" | "not_configured";
  emailError?: string | undefined;
  submissionMetrics: {
    totalSubmitted: number;
    todaySubmitted: number;
    approved: number;
    rejected: number;
    pending: number;
    inProgress: number;
    resubmissionRequests: number;
    onHold: number;
    escalated: number;
  };
  reviewMetrics: {
    completedReviews: number;
    averageReviewTimeSec: number;
    approvalRatePct: number;
    rejectionRatePct: number;
    reviewerPerformance: Array<{
      reviewerId: string;
      reviewerName: string;
      reviewsCompleted: number;
      approvedCount: number;
      rejectedCount: number;
      reuploadRequestedCount: number;
      avgReviewTimeSec: number;
    }>;
  };
  cmsMetrics: {
    cmsUploadSuccess: number;
    cmsUploadFailure: number;
    cmsLinksGenerated: number;
    failedSynchronization: number;
  };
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
