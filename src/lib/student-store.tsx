import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { apiFetch } from "./csrf-fetch";
import type { ScreeningAssignment } from "./assignments";
import { SCREENING_ASSIGNMENTS } from "./assignments";

export type StudentUser = {
  id: string;
  name: string;
  email: string;
  phone: string;
  year?: string;
  semester?: string;
  applicationNumber?: string;
  organization: string;
  designation: string;
  bio: string;
  avatarUrl: string;
  portalRole: "student";
};

export type StudentSubmissionStatus =
  | "Submitted"
  | "Pending Review"
  | "In Review"
  | "Approved"
  | "Rejected"
  | "Reupload Required"
  | "On Hold"
  | "Escalated";

export type StudentReviewHistoryEntry = {
  id: string;
  action: string;
  fromStatus: string;
  toStatus: string;
  actorName: string;
  comments?: string;
  createdAt: string;
};

export type StudentSubmission = {
  submissionId: string;
  videoId: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  studentPhone: string;
  applicationNumber: string;
  title: string;
  description: string;
  assignmentId?: string;
  assignmentTitle?: string;
  fileName: string;
  mimeType: string;
  uploadTimestamp: string;
  updatedAt: string;
  durationSec: number;
  fileSizeBytes: number;
  playbackUrl: string;
  cmsUrl?: string;
  cmsEntryId?: string;
  cmsSyncStatus: "pending" | "synced" | "failed" | "not_configured";
  cmsSyncError?: string;
  reviewStatus: StudentSubmissionStatus;
  reviewerName?: string;
  reviewDate?: string;
  comments?: string;
  rejectionReason?: string;
  resubmissionCount: number;
  reviewHistory: StudentReviewHistoryEntry[];
  transcript?: Array<{ text: string; startSec?: number; endSec?: number }>;
  speechAnalytics?: {
    clarityScore?: number;
    speakingPaceWpm?: number;
    confidenceScore?: number;
  };
};

export type StudentNotification = {
  id: string;
  eventType: string;
  title: string;
  message: string;
  submissionId?: string;
  cmsUrl?: string;
  linkUrl?: string;
  read: boolean;
  createdAt: string;
};

type RegisterInput = {
  name: string;
  email: string;
  phone: string;
  applicationNumber: string;
  password: string;
  confirmPassword: string;
  organization?: string | undefined;
  designation?: string | undefined;
};

type StudentActionResult = {
  ok: boolean;
  error?: string | undefined;
  fieldErrors?: Record<string, string> | undefined;
};

type QuickCheckInInput = {
  name: string;
  email: string;
  phone: string;
  year: string;
  semester: string;
};

type StudentStoreContextValue = {
  user: StudentUser | null;
  authReady: boolean;
  loadingData: boolean;
  submissions: StudentSubmission[];
  reuploadRequests: StudentSubmission[];
  assignments: ScreeningAssignment[];
  notifications: StudentNotification[];
  unreadCount: number;
  startSession: (input: QuickCheckInInput) => Promise<StudentActionResult>;
  login: (email: string, password: string) => Promise<{ ok: boolean; error?: string | undefined }>;
  demoLogin: () => Promise<{ ok: boolean; error?: string | undefined }>;
  register: (input: RegisterInput) => Promise<StudentActionResult>;
  logout: () => Promise<void>;
  updateProfile: (patch: {
    name?: string | undefined;
    phone?: string | undefined;
    year?: string | undefined;
    semester?: string | undefined;
    applicationNumber?: string | undefined;
    organization?: string | undefined;
    designation?: string | undefined;
    bio?: string | undefined;
  }) => Promise<StudentActionResult>;
  refreshSubmissions: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
  markNotificationRead: (id: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
};

const StudentStoreContext = createContext<StudentStoreContextValue | null>(null);

export function StudentStoreProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<StudentUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loadingData, setLoadingData] = useState(false);
  const [submissions, setSubmissions] = useState<StudentSubmission[]>([]);
  const [assignments, setAssignments] = useState<ScreeningAssignment[]>(SCREENING_ASSIGNMENTS);
  const [notifications, setNotifications] = useState<StudentNotification[]>([]);

  const refreshSubmissions = useCallback(async () => {
    try {
      const res = await fetch("/api/student/submissions", { credentials: "include" });
      if (!res.ok) return;
      const data = (await res.json()) as {
        submissions?: StudentSubmission[];
        assignments?: ScreeningAssignment[];
      };
      if (Array.isArray(data.submissions)) setSubmissions(data.submissions);
      if (Array.isArray(data.assignments) && data.assignments.length > 0) {
        setAssignments(data.assignments);
      }
    } catch {
      // keep previous list on transient error
    }
  }, []);

  const refreshNotifications = useCallback(async () => {
    try {
      const res = await fetch("/api/student/notifications", { credentials: "include" });
      if (!res.ok) return;
      const data = (await res.json()) as { notifications?: StudentNotification[] };
      if (Array.isArray(data.notifications)) {
        setNotifications(data.notifications);
      }
    } catch {
      // ignore transient error
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/student/auth/me", { credentials: "include" });
        if (!active) return;
        if (res.ok) {
          const data = (await res.json()) as {
            authenticated?: boolean;
            user?: StudentUser | null;
          };
          if (data.authenticated && data.user) {
            setUser(data.user);
          } else {
            setUser(null);
          }
        }
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setAuthReady(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!user) {
      setSubmissions([]);
      setNotifications([]);
      return;
    }

    setLoadingData(true);
    Promise.all([refreshSubmissions(), refreshNotifications()]).finally(() => {
      setLoadingData(false);
    });

    if (typeof EventSource === "undefined") return;
    const source = new EventSource("/api/notifications/stream", { withCredentials: true });
    const handleNotificationEvent = (event: MessageEvent) => {
      try {
        const payload = JSON.parse(event.data) as StudentNotification;
        setNotifications((prev) => {
          if (prev.some((n) => n.id === payload.id)) return prev;
          return [payload, ...prev];
        });
        toast.info(payload.title, {
          description: payload.message,
        });
        if (
          payload.eventType === "review_approved" ||
          payload.eventType === "review_rejected" ||
          payload.eventType === "reupload_required" ||
          payload.eventType === "review_on_hold" ||
          payload.eventType === "review_escalated" ||
          payload.eventType === "cms_link_generated"
        ) {
          void refreshSubmissions();
        }
      } catch {
        // ignore malformed event
      }
    };
    source.addEventListener("notification", handleNotificationEvent as EventListener);
    return () => {
      source.removeEventListener("notification", handleNotificationEvent as EventListener);
      source.close();
    };
  }, [user, refreshSubmissions, refreshNotifications]);

  const startSession = useCallback(async (input: QuickCheckInInput) => {
    try {
      const res = await apiFetch("/api/student/session/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        user?: StudentUser;
        error?: string;
        fieldErrors?: Record<string, string>;
      };
      if (!res.ok || !data.success || !data.user) {
        return {
          ok: false,
          error: data.error || "Could not start recording session.",
          ...(data.fieldErrors ? { fieldErrors: data.fieldErrors } : {}),
        };
      }
      setUser(data.user);
      return { ok: true };
    } catch {
      return { ok: false, error: "Network error while starting session." };
    }
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    try {
      const res = await apiFetch("/api/student/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        user?: StudentUser;
        error?: string;
      };
      if (!res.ok || !data.success || !data.user) {
        return { ok: false, error: data.error || "Sign in failed." };
      }
      setUser(data.user);
      return { ok: true };
    } catch {
      return { ok: false, error: "Network error while signing in." };
    }
  }, []);

  const demoLogin = useCallback(async () => {
    try {
      const res = await apiFetch("/api/student/auth/demo", { method: "POST" });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        user?: StudentUser;
        error?: string;
      };
      if (!res.ok || !data.success || !data.user) {
        return { ok: false, error: data.error || "Demo sign-in unavailable." };
      }
      setUser(data.user);
      return { ok: true };
    } catch {
      return { ok: false, error: "Network error during demo sign-in." };
    }
  }, []);

  const register = useCallback(async (input: RegisterInput) => {
    try {
      const res = await apiFetch("/api/student/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        user?: StudentUser;
        error?: string;
        fieldErrors?: Record<string, string>;
      };
      if (!res.ok || !data.success || !data.user) {
        return {
          ok: false,
          error: data.error || "Registration failed.",
          ...(data.fieldErrors ? { fieldErrors: data.fieldErrors } : {}),
        };
      }
      setUser(data.user);
      return { ok: true };
    } catch {
      return { ok: false, error: "Network error while registering account." };
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiFetch("/api/student/auth/logout", { method: "POST" });
    } finally {
      setUser(null);
      setSubmissions([]);
      setNotifications([]);
    }
  }, []);

  const updateProfile = useCallback(
    async (patch: {
      name?: string | undefined;
      phone?: string | undefined;
      year?: string | undefined;
      semester?: string | undefined;
      applicationNumber?: string | undefined;
      organization?: string | undefined;
      designation?: string | undefined;
      bio?: string | undefined;
    }) => {
      try {
        const res = await apiFetch("/api/student/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const data = (await res.json().catch(() => ({}))) as {
          success?: boolean;
          user?: StudentUser;
          error?: string;
          fieldErrors?: Record<string, string>;
        };
        if (!res.ok || !data.success || !data.user) {
          return {
            ok: false,
            error: data.error || "Could not update profile.",
            ...(data.fieldErrors ? { fieldErrors: data.fieldErrors } : {}),
          };
        }
        setUser(data.user);
        return { ok: true };
      } catch {
        return { ok: false, error: "Network error while updating profile." };
      }
    },
    [],
  );

  const markNotificationRead = useCallback(async (id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    await apiFetch(`/api/student/notifications/${encodeURIComponent(id)}/read`, {
      method: "POST",
    }).catch(() => {});
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    await apiFetch("/api/student/notifications/read-all", {
      method: "POST",
    }).catch(() => {});
  }, []);

  const reuploadRequests = useMemo(
    () => submissions.filter((s) => s.reviewStatus === "Reupload Required"),
    [submissions],
  );

  const unreadCount = useMemo(() => notifications.filter((n) => !n.read).length, [notifications]);

  const value = useMemo<StudentStoreContextValue>(
    () => ({
      user,
      authReady,
      loadingData,
      submissions,
      reuploadRequests,
      assignments,
      notifications,
      unreadCount,
      startSession,
      login,
      demoLogin,
      register,
      logout,
      updateProfile,
      refreshSubmissions,
      refreshNotifications,
      markNotificationRead,
      markAllNotificationsRead,
    }),
    [
      user,
      authReady,
      loadingData,
      submissions,
      reuploadRequests,
      assignments,
      notifications,
      unreadCount,
      startSession,
      login,
      demoLogin,
      register,
      logout,
      updateProfile,
      refreshSubmissions,
      refreshNotifications,
      markNotificationRead,
      markAllNotificationsRead,
    ],
  );

  return <StudentStoreContext.Provider value={value}>{children}</StudentStoreContext.Provider>;
}

export function useStudentStore() {
  const ctx = useContext(StudentStoreContext);
  if (!ctx) {
    throw new Error("useStudentStore must be used inside StudentStoreProvider.");
  }
  return ctx;
}
