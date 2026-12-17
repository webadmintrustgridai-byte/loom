import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { SCREENING_ASSIGNMENTS, type ScreeningAssignment } from "./assignments";
import { requestJson } from "./csrf-fetch";
import { useNotifications } from "./use-notifications";
import { useSession } from "./use-session";

export type StudentUser = {
  id: string;
  candidateId?: string;
  name: string;
  email: string;
  phone: string;
  year?: string;
  semester?: string;
  applicationNumber?: string;
  organization: string;
  designation: string;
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

export type ReviewHistoryItem = {
  id: string;
  action: string;
  previousStatus: string;
  newStatus: string;
  reviewerName: string;
  comments?: string;
  rejectionReason?: string;
  createdAt: string;
};

export type StudentSubmission = {
  submissionId: string;
  videoId: string;
  candidateId?: string;
  studentName: string;
  studentEmail: string;
  studentPhone: string;
  applicationNumber: string;
  title: string;
  description: string;
  assignmentId?: string;
  assignmentTitle?: string;
  submissionMethod?: "recorded" | "uploaded";
  fileName: string;
  mimeType: string;
  uploadTimestamp: string;
  updatedAt: string;
  durationSec: number;
  fileSizeBytes: number;
  playbackUrl: string;
  cmsMediaId?: string;
  cmsSyncStatus: "pending" | "synced" | "failed" | "not_configured";
  /** The student may send a new file for this topic. */
  canReplaceVideo: boolean;
  reviewStatus: StudentSubmissionStatus;
  reviewerName?: string;
  reviewDate?: string;
  comments?: string;
  rejectionReason?: string;
  resubmissionCount: number;
  reviewHistory: ReviewHistoryItem[];
  transcript?: Array<{ time: number; text: string }>;
};

/** A topic counts as done once its video has been delivered and confirmed. */
export function isDelivered(submission: StudentSubmission | undefined): boolean {
  return submission?.cmsSyncStatus === "synced" && Boolean(submission.cmsMediaId);
}

type RegisterInput = {
  name: string;
  email: string;
  phone: string;
  dateOfBirth: string;
};

type ProfileChanges = { name?: string; phone?: string };

function useStudentStoreValue() {
  const { user, setUser, ready, loadError, reload, signIn, signOut } =
    useSession<StudentUser>("/api/student/auth");
  const userId = user?.id;
  const [submissions, setSubmissions] = useState<StudentSubmission[]>([]);
  const [assignments, setAssignments] = useState<ScreeningAssignment[]>(SCREENING_ASSIGNMENTS);
  const [loadingData, setLoadingData] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);

  const refreshSubmissions = useCallback(async () => {
    const result = await requestJson<{
      submissions: StudentSubmission[];
      assignments: ScreeningAssignment[];
    }>("/api/student/submissions");
    if (result.ok) {
      setSubmissions(result.data.submissions);
      if (result.data.assignments.length > 0) setAssignments(result.data.assignments);
    }
    setDataError(result.ok ? null : result.error);
  }, []);

  const { notifications, unreadCount, markRead, markAllRead } = useNotifications(
    "/api/student",
    userId,
    () => void refreshSubmissions(),
  );

  useEffect(() => {
    setSubmissions([]);
    setDataError(null);
    if (!userId) return;
    setLoadingData(true);
    void refreshSubmissions().finally(() => setLoadingData(false));
  }, [refreshSubmissions, userId]);

  const login = useCallback(
    (email: string, password: string, code?: string) =>
      signIn("login", { email, password, ...(code ? { code } : {}) }),
    [signIn],
  );
  const register = useCallback((input: RegisterInput) => signIn("register", input), [signIn]);
  const verifySignup = useCallback(
    (code: string) =>
      requestJson<{
        verified: boolean;
        candidateId: string;
        email: string;
        generatedPassword: string;
        message: string;
      }>("/api/student/auth/verify-signup", {
        method: "POST",
        body: { code },
        isSignIn: true,
      }),
    [],
  );
  const resendSignupCode = useCallback(
    () =>
      requestJson<{ step: string; email: string; message: string }>(
        "/api/student/auth/resend-signup",
        {
          method: "POST",
          isSignIn: true,
        },
      ),
    [],
  );

  const updateProfile = useCallback(
    async (changes: ProfileChanges) => {
      const result = await requestJson<{ user: StudentUser }>("/api/student/profile", {
        method: "PATCH",
        body: changes,
      });
      if (result.ok) setUser(result.data.user);
      return result;
    },
    [setUser],
  );

  const reuploadRequests = useMemo(
    () => submissions.filter((s) => s.reviewStatus === "Reupload Required"),
    [submissions],
  );

  return useMemo(
    () => ({
      user,
      authReady: ready,
      authError: loadError,
      retryAuth: reload,
      loadingData,
      dataError,
      submissions,
      reuploadRequests,
      assignments,
      notifications,
      unreadCount,
      login,
      register,
      verifySignup,
      resendSignupCode,
      logout: signOut,
      updateProfile,
      refreshSubmissions,
      markNotificationRead: markRead,
      markAllNotificationsRead: markAllRead,
    }),
    [
      user,
      ready,
      loadError,
      reload,
      loadingData,
      dataError,
      submissions,
      reuploadRequests,
      assignments,
      notifications,
      unreadCount,
      login,
      register,
      verifySignup,
      resendSignupCode,
      signOut,
      updateProfile,
      refreshSubmissions,
      markRead,
      markAllRead,
    ],
  );
}

const StudentStoreContext = createContext<ReturnType<typeof useStudentStoreValue> | null>(null);

export function StudentStoreProvider({ children }: { children: ReactNode }) {
  return <StudentStoreContext value={useStudentStoreValue()}>{children}</StudentStoreContext>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useStudentStore() {
  const ctx = useContext(StudentStoreContext);
  if (!ctx) throw new Error("useStudentStore must be used inside StudentStoreProvider.");
  return ctx;
}
