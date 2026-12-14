import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from "react";
import {
  SAMPLE_VIDEOS,
  SAMPLE_NOTIFICATIONS,
  SAMPLE_MODERATION_REPORTS,
  SAMPLE_USERS,
  SAMPLE_PROCESSING_JOBS,
  SAMPLE_AUDIT_LOGS,
  SAMPLE_ROLE_PERMISSIONS,
  type Video,
  type UserProfile,
  type UserRole,
  type NotificationItem,
  type ModerationReport,
  type UserManagementItem,
  type ProcessingJob,
  type AuditLogItem,
  type RolePermission,
} from "./videos";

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

export type UploadVideoOptions = {
  title: string;
  description?: string;
  category?: string;
  durationSec?: number;
  visibility?: "public" | "unlisted" | "private";
  status?: string;
  filename?: string;
  language?: string;
  assignmentId?: string;
  assignmentTitle?: string;
};

export type RegisterPayload = {
  name: string;
  email: string;
  phone: string;
  organization: string;
  designation: string;
  password: string;
  confirmPassword: string;
  role: UserRole;
  accountCategory?: "direct_user" | "organization" | undefined;
};

export type AuthActionResult = {
  success: boolean;
  user?: UserProfile | undefined;
  error?: string | undefined;
  sheetsSynced?: boolean | undefined;
};

export type VideoStore = {
  // Video collection
  videos: Video[];
  loading: boolean;
  error: string | null;
  stats: CmsDashboardStats | null;
  refreshVideos: () => Promise<void>;
  addVideo: (v: Video) => Promise<Video | void>;
  uploadVideoFile: (
    file: File | Blob,
    options: UploadVideoOptions,
    onProgress?: (percent: number) => void,
  ) => Promise<Video>;
  updateVideo: (id: string, partial: Partial<Video>) => Promise<Video | void>;
  rename: (id: string, title: string) => Promise<void>;
  toggleFavorite: (id: string) => void;
  remove: (id: string) => Promise<boolean>;
  addComment: (videoId: string, text: string, timestamp?: number) => void;

  // Active user, auth session & profile management
  user: UserProfile | null;
  authLoading: boolean;
  setUser: (u: UserProfile | null) => void;
  registerUser: (payload: RegisterPayload) => Promise<AuthActionResult>;
  loginUser: (email: string, password: string) => Promise<AuthActionResult>;
  demoLogin: (role: UserRole, email: string, name: string) => Promise<void>;
  logoutUser: () => Promise<void>;
  updateProfile: (partial: Partial<UserProfile>) => Promise<AuthActionResult>;

  // Notifications
  notifications: NotificationItem[];
  markNotificationRead: (id: string) => void;
  clearNotifications: () => void;

  // Moderator queue
  moderationReports: ModerationReport[];
  updateModerationStatus: (id: string, status: ModerationReport["status"], notes?: string) => void;

  // User management
  usersList: UserManagementItem[];
  updateUserRole: (userId: string, role: UserRole) => void;
  toggleUserStatus: (userId: string) => void;
  addUser: (newUser: { name: string; email: string; role: UserRole }) => void;

  // Processing jobs
  processingJobs: ProcessingJob[];
  retryJob: (id: string) => void;
  cancelJob: (id: string) => void;

  // Audit logs & reports
  auditLogs: AuditLogItem[];
  addAuditLog: (entry: Omit<AuditLogItem, "id" | "timestamp">) => void;

  // Role permissions
  permissions: RolePermission[];
  togglePermission: (permId: string, role: UserRole) => void;
};

const VideoStoreContext = createContext<VideoStore | null>(null);

export function VideoStoreProvider({ children }: { children: ReactNode }) {
  const [videos, setVideos] = useState<Video[]>(SAMPLE_VIDEOS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [stats, setStats] = useState<CmsDashboardStats | null>(null);

  const [user, setUser] = useState<UserProfile | null>(null);
  const [authLoading, setAuthLoading] = useState(true);

  const [notifications, setNotifications] = useState<NotificationItem[]>(SAMPLE_NOTIFICATIONS);
  const [moderationReports, setModerationReports] =
    useState<ModerationReport[]>(SAMPLE_MODERATION_REPORTS);
  const [usersList, setUsersList] = useState<UserManagementItem[]>(SAMPLE_USERS);
  const [processingJobs, setProcessingJobs] = useState<ProcessingJob[]>(SAMPLE_PROCESSING_JOBS);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>(SAMPLE_AUDIT_LOGS);
  const [permissions, setPermissions] = useState<RolePermission[]>(SAMPLE_ROLE_PERMISSIONS);

  // Fetch videos and stats from the backend
  const refreshVideos = useCallback(async () => {
    try {
      setError(null);
      const res = await fetch("/api/videos", {
        headers: {
          Authorization: `Bearer ${user?.id || "u-1"}`,
        },
      });

      if (!res.ok) {
        throw new Error(`Failed to fetch videos: HTTP ${res.status}`);
      }

      const data = await res.json();
      if (data && Array.isArray(data.videos)) {
        setVideos(data.videos);
      }
      if (data && data.stats) {
        setStats(data.stats);
      }
    } catch (err) {
      console.warn("Backend videos fetch error (using cache):", err);
      setError(err instanceof Error ? err.message : "Failed to load videos from server");
    } finally {
      setLoading(false);
    }
  }, [user?.id]);

  useEffect(() => {
    refreshVideos();
  }, [refreshVideos]);

  // Restore authenticated session from HttpOnly cookie on mount
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch("/api/auth/me", { credentials: "include" });
        if (!res.ok) return;
        const data = (await res.json()) as { authenticated?: boolean; user?: UserProfile | null };
        if (active && data.authenticated && data.user) {
          setUser(data.user);
        }
      } catch {
        // Keep current session fallback if offline
      } finally {
        if (active) setAuthLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  /**
   * Upload video file directly to the backend storage with real byte progress tracking.
   */
  const uploadVideoFile = useCallback(
    async (
      file: File | Blob,
      options: UploadVideoOptions,
      onProgress?: (percent: number) => void,
    ): Promise<Video> => {
      return new Promise<Video>((resolve, reject) => {
        const formData = new FormData();
        const filename =
          options.filename ||
          (file instanceof File
            ? file.name
            : `recording-${Date.now()}.${file.type.includes("mp4") ? "mp4" : "webm"}`);

        formData.append("file", file, filename);
        formData.append("title", options.title.trim());
        if (options.description) formData.append("description", options.description.trim());
        if (options.category) formData.append("category", options.category);
        if (options.durationSec) formData.append("durationSec", String(options.durationSec));
        if (options.visibility) formData.append("visibility", options.visibility);
        if (options.status) formData.append("status", options.status);
        if (options.language) formData.append("language", options.language);
        if (options.assignmentId) formData.append("assignmentId", options.assignmentId);
        if (options.assignmentTitle) formData.append("assignmentTitle", options.assignmentTitle);

        const xhr = new XMLHttpRequest();
        xhr.open("POST", "/api/videos/upload", true);
        xhr.setRequestHeader("Authorization", `Bearer ${user?.id || "u-1"}`);
        xhr.setRequestHeader("x-user-id", user?.id || "u-1");

        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            const percentComplete = Math.round((event.loaded / event.total) * 100);
            onProgress?.(percentComplete);
          }
        };

        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              const res = JSON.parse(xhr.responseText);
              if (res.success && res.video) {
                const uploadedVideo: Video = {
                  ...res.video,
                  playbackUrl: res.playbackUrl,
                };
                setVideos((prev) => [
                  uploadedVideo,
                  ...prev.filter((v) => v.id !== uploadedVideo.id),
                ]);
                refreshVideos(); // background refresh stats
                addAuditLog({
                  actor: user?.name || "Ruba",
                  actorEmail: user?.email || "alex@example.com",
                  action: "video.uploaded",
                  target: `Video: ${uploadedVideo.title} (${uploadedVideo.id})`,
                  ip: "127.0.0.1",
                  severity: "info",
                  details: `File size: ${Math.round((uploadedVideo.fileSize || 0) / 1024)} KB, Status: ${uploadedVideo.status}`,
                });
                resolve(uploadedVideo);
              } else {
                reject(new Error(res.error || "Failed to parse upload response"));
              }
            } catch (err) {
              reject(new Error("Invalid response from server"));
            }
          } else {
            let errorMsg = `Upload failed with status ${xhr.status}`;
            try {
              const errPayload = JSON.parse(xhr.responseText);
              if (errPayload.error) errorMsg = errPayload.error;
            } catch {
              // fallback to status
            }
            reject(new Error(errorMsg));
          }
        };

        xhr.onerror = () => {
          reject(
            new Error(
              "Network connection error during upload. Please check your network and retry.",
            ),
          );
        };

        xhr.send(formData);
      });
    },
    [user, refreshVideos],
  );

  const addVideo = async (v: Video) => {
    setVideos((vs) => [v, ...vs.filter((item) => item.id !== v.id)]);
    try {
      const res = await fetch("/api/videos", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user?.id || "u-1"}`,
        },
        body: JSON.stringify(v),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.video) {
          setVideos((vs) =>
            vs.map((item) => (item.id === v.id ? { ...item, ...data.video } : item)),
          );
        }
        refreshVideos();
      }
    } catch (err) {
      console.warn("Backend video save error:", err);
    }
  };

  const update = (id: string, fn: (v: Video) => Video) =>
    setVideos((vs) => vs.map((v) => (v.id === id ? fn(v) : v)));

  const updateVideo = async (id: string, partial: Partial<Video>) => {
    update(id, (v) => ({ ...v, ...partial }));
    try {
      const res = await fetch(`/api/videos/${id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user?.id || "u-1"}`,
        },
        body: JSON.stringify(partial),
      });
      if (res.ok) {
        refreshVideos();
      }
    } catch (err) {
      console.warn("Failed to patch video on backend:", err);
    }
  };

  const rename = async (id: string, title: string) => {
    await updateVideo(id, { title });
  };

  const remove = async (id: string) => {
    const target = videos.find((v) => v.id === id);
    if (target?.blobUrl) URL.revokeObjectURL(target.blobUrl);
    setVideos((vs) => vs.filter((v) => v.id !== id));

    try {
      const res = await fetch(`/api/videos/${id}`, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${user?.id || "u-1"}`,
        },
      });
      if (res.ok) {
        refreshVideos();
        addAuditLog({
          actor: user?.name || "Ruba",
          actorEmail: user?.email || "alex@example.com",
          action: "video.deleted",
          target: `Video ID: ${id}`,
          ip: "127.0.0.1",
          severity: "warning",
          details: `Video deleted from storage and metadata catalog.`,
        });
        return true;
      }
      return false;
    } catch (err) {
      console.warn("Failed to delete video on backend:", err);
      return false;
    }
  };

  const toggleFavorite = (id: string) => {
    const video = videos.find((v) => v.id === id);
    if (video) {
      updateVideo(id, { favorite: !video.favorite });
    }
  };

  const addComment = (videoId: string, text: string, timestamp?: number) => {
    const newComment = {
      id: `c-${Date.now()}`,
      author: user?.name || "Guest User",
      avatar: (user?.name || "GU").slice(0, 2).toUpperCase(),
      text,
      createdAt: "Just now",
      ...(timestamp !== undefined ? { timestamp } : {}),
    };
    update(videoId, (v) => ({
      ...v,
      comments: [newComment, ...(v.comments || [])],
    }));
  };

  const markNotificationRead = (id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
  };

  const clearNotifications = () => {
    setNotifications([]);
  };

  const updateModerationStatus = (
    id: string,
    status: ModerationReport["status"],
    notes?: string,
  ) => {
    setModerationReports((prev) =>
      prev.map((r) => {
        if (r.id === id) {
          const updated: ModerationReport = {
            ...r,
            status,
          };
          if (notes) {
            updated.notes = notes;
          }
          return updated;
        }
        return r;
      }),
    );
    addAuditLog({
      actor: user?.name || "Moderator",
      actorEmail: user?.email || "mod@loomstudio.internal",
      action: `moderation.${status}`,
      target: `Report ${id}`,
      ip: "127.0.0.1",
      severity: status === "rejected" ? "warning" : "info",
      details: notes || `Moderator marked report as ${status}.`,
    });
  };

  const updateUserRole = (userId: string, role: UserRole) => {
    setUsersList((prev) => prev.map((u) => (u.id === userId ? { ...u, role } : u)));
    addAuditLog({
      actor: user?.name || "Admin",
      actorEmail: user?.email || "admin@loomstudio.internal",
      action: "user.role_updated",
      target: `User ID: ${userId} -> ${role}`,
      ip: "127.0.0.1",
      severity: "warning",
      details: `Administrative role override to ${role}.`,
    });
  };

  const toggleUserStatus = (userId: string) => {
    setUsersList((prev) =>
      prev.map((u) =>
        u.id === userId
          ? {
              ...u,
              status: u.status === "active" ? "suspended" : "active",
            }
          : u,
      ),
    );
  };

  const addUser = (newUser: { name: string; email: string; role: UserRole }) => {
    const item: UserManagementItem = {
      id: `u-${Date.now()}`,
      name: newUser.name,
      email: newUser.email,
      role: newUser.role,
      status: "active",
      joinedAt: "Today",
      videosCount: 0,
      lastActive: "Just now",
    };
    setUsersList((prev) => [item, ...prev]);
    addAuditLog({
      actor: user?.name || "Admin",
      actorEmail: user?.email || "admin@loomstudio.internal",
      action: "user.invited",
      target: newUser.email,
      ip: "127.0.0.1",
      severity: "info",
      details: `Invited new user with role: ${newUser.role}.`,
    });
  };

  const retryJob = (id: string) => {
    setProcessingJobs((prev) =>
      prev.map((j) => {
        if (j.id === id) {
          const { error: _err, ...rest } = j;
          return {
            ...rest,
            status: "processing" as const,
            progress: 10,
            createdAt: "Just now",
          };
        }
        return j;
      }),
    );
  };

  const cancelJob = (id: string) => {
    setProcessingJobs((prev) =>
      prev.map((j) =>
        j.id === id
          ? {
              ...j,
              status: "failed",
              error: "Cancelled by administrator.",
            }
          : j,
      ),
    );
  };

  const addAuditLog = (entry: Omit<AuditLogItem, "id" | "timestamp">) => {
    const newLog: AuditLogItem = {
      id: `log-${Date.now()}`,
      timestamp: new Date().toLocaleString(),
      ...entry,
    };
    setAuditLogs((prev) => [newLog, ...prev]);
  };

  const togglePermission = (permId: string, role: UserRole) => {
    setPermissions((prev) =>
      prev.map((p) =>
        p.id === permId
          ? {
              ...p,
              [role]: !p[role],
            }
          : p,
      ),
    );
  };

  const registerUser = async (payload: RegisterPayload): Promise<AuthActionResult> => {
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as AuthActionResult;
      if (!res.ok || !data.success || !data.user) {
        return { success: false, error: data.error || "Registration failed." };
      }
      setUser(data.user);
      addAuditLog({
        actor: data.user.name,
        actorEmail: data.user.email,
        action: "user.registered",
        target: `Account: ${data.user.email}`,
        ip: "127.0.0.1",
        severity: "info",
        details: `Organization: ${data.user.organization || "N/A"} | Designation: ${data.user.designation || "N/A"}`,
      });
      return { success: true, user: data.user, sheetsSynced: data.sheetsSynced };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : "Network error during registration.",
      };
    }
  };

  const loginUser = async (email: string, password: string): Promise<AuthActionResult> => {
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as AuthActionResult;
      if (!res.ok || !data.success || !data.user) {
        return { success: false, error: data.error || "Invalid email or password." };
      }
      setUser(data.user);
      return { success: true, user: data.user };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : "Network error during login.",
      };
    }
  };

  const demoLogin = async (role: UserRole, email: string, name: string): Promise<void> => {
    const demoIds: Record<UserRole, string> = {
      admin: "u-1",
      creator: "u-2",
      moderator: "u-3",
      viewer: "u-4",
    };
    const designationMap: Record<UserRole, string> = {
      admin: "Platform Administrator",
      creator: "Video Creator",
      moderator: "Content Moderator",
      viewer: "Workspace Viewer",
    };
    setUser({
      id: demoIds[role],
      name,
      email,
      role,
      organization: "TRUSTGRID Workspace",
      designation: designationMap[role],
      title: designationMap[role],
    });
    try {
      await fetch("/api/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ role }),
      });
    } catch {
      // Ignore network error for demo mode
    }
  };

  const logoutUser = async (): Promise<void> => {
    try {
      await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
    } catch {
      // Ignore network error
    }
    setUser(null);
  };

  const updateProfile = async (partial: Partial<UserProfile>): Promise<AuthActionResult> => {
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${user?.id || "u-1"}`,
        },
        credentials: "include",
        body: JSON.stringify(partial),
      });
      const data = (await res.json()) as AuthActionResult;
      if (!res.ok || !data.success || !data.user) {
        return { success: false, error: data.error || "Failed to update profile." };
      }
      setUser((prev) => (prev ? { ...prev, ...data.user } : data.user!));
      addAuditLog({
        actor: data.user.name,
        actorEmail: data.user.email,
        action: "user.profile_updated",
        target: `Profile: ${data.user.email}`,
        ip: "127.0.0.1",
        severity: "info",
        details: `Updated profile details${data.sheetsSynced ? " (synced to Google Sheets)" : ""}.`,
      });
      return { success: true, user: data.user, sheetsSynced: data.sheetsSynced };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : "Network error updating profile.",
      };
    }
  };

  return (
    <VideoStoreContext.Provider
      value={{
        videos,
        loading,
        error,
        stats,
        refreshVideos,
        addVideo,
        uploadVideoFile,
        updateVideo,
        rename,
        toggleFavorite,
        remove,
        addComment,
        user,
        authLoading,
        setUser,
        registerUser,
        loginUser,
        demoLogin,
        logoutUser,
        updateProfile,
        notifications,
        markNotificationRead,
        clearNotifications,
        moderationReports,
        updateModerationStatus,
        usersList,
        updateUserRole,
        toggleUserStatus,
        addUser,
        processingJobs,
        retryJob,
        cancelJob,
        auditLogs,
        addAuditLog,
        permissions,
        togglePermission,
      }}
    >
      {children}
    </VideoStoreContext.Provider>
  );
}

export function useVideos() {
  const c = useContext(VideoStoreContext);
  if (!c) throw new Error("useVideos must be used inside VideoStoreProvider");
  return c;
}
